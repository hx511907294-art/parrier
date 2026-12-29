package web

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"

	"parrier/internal/launch"
	"parrier/internal/proxy"
)

// Main is the `parrier web` subcommand.
func Main(args []string, version string) int {
	fs := flag.NewFlagSet("parrier web", flag.ContinueOnError)
	addr := fs.String("addr", "127.0.0.1:8787", "address to listen on")
	targets := fs.String("targets", "targets", "folder with the app files offered as targets")
	fs.Usage = func() {
		fmt.Fprintln(os.Stderr, "usage: parrier web [flags] [status | reset-password]\n\n  status          say whether a password is set, or show the setup code\n  reset-password  forget the password and show a new setup code")
		fs.PrintDefaults()
	}
	if err := fs.Parse(args); err != nil {
		return 1
	}
	o := Options{
		ProvidersPath: launch.DefaultProvidersPath(), ProxyPath: proxy.DefaultPath(),
		RunsDir: launch.RunsRootDefault(), TargetsDir: *targets, Version: version, CloudflaredBin: "cloudflared", MaxRuns: 2,
	}
	o.StateDir = filepath.Join(filepath.Dir(o.ProvidersPath), "web")
	if v := strings.TrimSpace(os.Getenv("PARRIER_WEB_MAX_RUNS")); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 1 {
			fmt.Fprintln(os.Stderr, "parrier web: PARRIER_WEB_MAX_RUNS must be a whole number above zero")
			return 1
		}
		o.MaxRuns = n
	}
	r := Remote{AllowedHosts: strings.Split(os.Getenv("PARRIER_WEB_ALLOWED_HOSTS"), ",")}
	if err := r.normalize(); err != nil {
		fmt.Fprintln(os.Stderr, "parrier web: PARRIER_WEB_ALLOWED_HOSTS:", err)
		return 1
	}
	o.AllowedHosts = r.AllowedHosts

	a := newAuth(o.StateDir)
	switch cmd := fs.Arg(0); cmd {
	case "", "status":
	case "reset-password":
		if err := a.reset(); err != nil {
			fmt.Fprintln(os.Stderr, "parrier web:", err)
			return 1
		}
	default:
		fs.Usage()
		return 1
	}
	if _, ok, err := a.load(); err != nil {
		fmt.Fprintln(os.Stderr, "parrier web:", err)
		return 1
	} else if !ok {
		code, err := a.setupCode()
		if err != nil {
			fmt.Fprintln(os.Stderr, "parrier web:", err)
			return 1
		}
		fmt.Println("no password yet: open the dashboard at localhost on this machine and set one with this setup code:", code)
	} else if fs.Arg(0) != "" {
		fmt.Println("a password is set")
	}
	if fs.Arg(0) != "" {
		return 0
	}

	ln, err := net.Listen("tcp", *addr)
	if err != nil {
		fmt.Fprintln(os.Stderr, "parrier web:", err)
		return 1
	}
	o.Origin = "http://127.0.0.1:" + strconv.Itoa(ln.Addr().(*net.TCPAddr).Port)
	s, err := New(o)
	if err != nil {
		fmt.Fprintln(os.Stderr, "parrier web:", err)
		return 1
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	srv := &http.Server{Handler: s, ReadHeaderTimeout: 10 * time.Second, ReadTimeout: 30 * time.Second, WriteTimeout: 2 * time.Minute, IdleTimeout: 2 * time.Minute, MaxHeaderBytes: 32 << 10}
	go func() {
		<-ctx.Done()
		end, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		if srv.Shutdown(end) != nil {
			_ = srv.Close() // long polls do not hold the exit
		}
	}()
	finished := make(chan struct{})
	go func() { s.Run(ctx); close(finished) }()
	fmt.Println("dashboard listening on", ln.Addr())
	err = srv.Serve(ln)
	stop()
	<-finished
	if err != nil && !errors.Is(err, http.ErrServerClosed) {
		fmt.Fprintln(os.Stderr, "parrier web:", err)
		return 1
	}
	return 0
}

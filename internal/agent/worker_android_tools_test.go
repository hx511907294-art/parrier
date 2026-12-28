package agent

import (
	"context"
	"testing"

	"parrier/internal/sandbox/sandboxtest"
	"parrier/internal/tools"
)

func workerToolNames(t *testing.T, deps workerFactoryDeps) map[string]bool {
	t.Helper()
	ws, err := tools.NewWorkspace(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	cfg := workerToolConfig(deps, "exploit")
	cfg.Workspace, cfg.Executor = ws, sandboxtest.LocalRunner{Dir: ws.Root}
	built, err := tools.Build(cfg)
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]bool{}
	for _, tl := range built {
		info, err := tl.Info(context.Background())
		if err != nil {
			t.Fatal(err)
		}
		got[info.Name] = true
	}
	return got
}

func TestWorkerAndroidTools(t *testing.T) {
	android := []string{
		"frida_spawn_hook", "frida_enumerate", "frida_search", "frida_api_doc", "frida_get_script",
		"pull_apk", "hermes_decompile", "setup_android_proxy",
	}
	got := workerToolNames(t, workerFactoryDeps{
		targetType: "android_app_dynamic", dynamicAndroid: true, dynamicPackage: "com.example", hermesAvailable: true,
	})
	for _, n := range android {
		if !got[n] {
			t.Errorf("android worker missing %s", n)
		}
	}
	got = workerToolNames(t, workerFactoryDeps{targetType: "web_application"})
	for _, n := range android {
		if got[n] {
			t.Errorf("web worker has %s", n)
		}
	}
}

func TestWaitWorkersWithNothingRunning(t *testing.T) {
	wait, err := NewWaitWorkersTool(NewWorkerRegistry(trivialFactory(t), 10, 4, 3), nil)
	if err != nil {
		t.Fatal(err)
	}
	got, err := wait.InvokableRun(context.Background(), "{}")
	if err != nil {
		t.Fatal(err)
	}
	if got != "no workers running" {
		t.Fatalf("empty roster: %q", got)
	}
}

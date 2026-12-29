"use client";

import { Badge, Banner, Button, LinkProvider, Sidebar, Toasty, TooltipProvider, useKumoToastManager, useSidebar, type LinkComponentProps } from "@cloudflare/kumo";
import { Bell, Circle, GearSix, ListBullets, MagnifyingGlass, Monitor, Moon, Plus, SignOut, Sun, WarningCircle } from "@phosphor-icons/react";
import NextLink from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { createContext, forwardRef, Suspense, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, ApiError, errorText, isLive, LOGGED_OUT, runPage, type Notice, type Run } from "@/lib/api";
import { getTheme, setTheme, type Theme } from "@/lib/theme";
import { AuthScreen } from "./auth";
import { Mark } from "./mark";
import { Palette } from "./palette";
import { stateText } from "./ui";

type Live = { runs?: Run[]; max: number; notices: Notice[]; error: string; refresh: () => void };
const LiveContext = createContext<Live>({ max: 0, notices: [], error: "", refresh() {} });
export const useLive = () => useContext(LiveContext);

/** Kumo's links go through the Next router; files and other sites do not. */
const AppLink = forwardRef<HTMLAnchorElement, LinkComponentProps>(function AppLink({ href = "", to: _, ...p }, ref) {
  return /^\/(?!api\/)/.test(href) ? <NextLink ref={ref} href={href} {...p} /> : <a ref={ref} href={href} {...p} />;
});

const nav = [
  { href: "/", label: "Runs", icon: ListBullets },
  { href: "/notifications", label: "Notifications", icon: Bell },
  { href: "/settings", label: "Settings", icon: GearSix },
];

export function Shell({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<{ setup: boolean; authed: boolean; version?: string }>();
  const [error, setError] = useState("");

  const load = useCallback(() => {
    api<{ setup: boolean; authed: boolean; version?: string }>("GET", "/session").then(
      (s) => {
        setSession(s);
        setError("");
      },
      (e) => setError(errorText(e)),
    );
  }, []);
  useEffect(() => {
    load();
    const out = () => setSession({ setup: false, authed: false });
    window.addEventListener(LOGGED_OUT, out);
    return () => window.removeEventListener(LOGGED_OUT, out);
  }, [load]);

  if (!session)
    return (
      <main className="grid min-h-[100dvh] place-content-center justify-items-center gap-4 p-6 text-center">
        <Mark className="h-10" />
        {error && (
          <>
            <p role="alert">{error}</p>
            <Button onClick={load}>Try again</Button>
          </>
        )}
      </main>
    );
  if (!session.authed) return <AuthScreen setup={session.setup} onDone={load} />;
  return (
    <LinkProvider component={AppLink}>
      <TooltipProvider>
        <Toasty>
          <App version={session.version}>{children}</App>
        </Toasty>
      </TooltipProvider>
    </LinkProvider>
  );
}

function App({ children, version }: { children: ReactNode; version?: string }) {
  const [data, setData] = useState<{ runs?: Run[]; max: number }>({ max: 0 });
  const [notices, setNotices] = useState<Notice[]>();
  const [error, setError] = useState("");
  const [round, setRound] = useState(0);
  const [searching, setSearching] = useState(false);
  const path = usePathname();

  // One poll feeds every page. It stops while the tab is hidden.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const stop = new AbortController();
    const tick = async () => {
      if (!document.hidden)
        try {
          const [runs, n] = await Promise.all([
            api<{ runs: Run[]; max: number }>("GET", "/runs", undefined, stop.signal),
            api<{ items: Notice[] }>("GET", "/notifications", undefined, stop.signal),
          ]);
          setData(runs);
          setNotices(n.items);
          setError("");
        } catch (e) {
          if (stop.signal.aborted || (e instanceof ApiError && e.status === 401)) return;
          setError(errorText(e));
        }
      if (!stop.signal.aborted) timer = setTimeout(tick, 1500);
    };
    tick();
    return () => {
      stop.abort();
      clearTimeout(timer);
    };
  }, [round]);

  const refresh = useCallback(() => setRound((r) => r + 1), []);
  const live = useMemo(() => ({ ...data, notices: notices ?? [], error, refresh }), [data, notices, error, refresh]);
  const waiting = data.runs?.reduce((n, r) => n + r.pending.length, 0) ?? 0;
  useToasts(notices);
  useRead(path, refresh, notices);

  useEffect(() => {
    const base = nav.find((n) => n.href === path)?.label ?? (path === "/new" ? "New run" : "Run");
    document.title = `${waiting ? `(${waiting}) ` : ""}${base} | Parrier`;
  }, [path, waiting]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearching((s) => !s);
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);

  return (
    <LiveContext.Provider value={live}>
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-20 focus:bg-kumo-base focus:p-3">
        Skip to content
      </a>
      <Sidebar.Provider className="min-h-[100dvh]">
        <Side version={version} onSearch={() => setSearching(true)} />
        <div className="flex min-w-0 flex-1 flex-col">
          <TopBar onSearch={() => setSearching(true)} />
          <main id="main" className="min-w-0 flex-1">
            {error && (
              <div role="alert" className="p-4 pb-0 md:px-8">
                <Banner variant="error" icon={<WarningCircle weight="fill" />} title={error} description="Showing the last known state." />
              </div>
            )}
            {children}
          </main>
        </div>
      </Sidebar.Provider>
      <Palette open={searching} onOpenChange={setSearching} />
    </LiveContext.Provider>
  );
}

/** Announces what happened since the page was opened, unless its run is already on screen. */
function useToasts(notices?: Notice[]) {
  const toasts = useKumoToastManager();
  const router = useRouter();
  const last = useRef<number>(undefined);
  useEffect(() => {
    if (!notices) return;
    const newest = Math.max(0, ...notices.map((n) => n.id));
    const since = last.current;
    last.current = Math.max(newest, since ?? 0);
    if (since === undefined) return;
    const here = location.pathname === "/run" ? new URLSearchParams(location.search).get("name") : undefined;
    for (const n of notices.filter((x) => x.id > since && !x.read && x.run !== here).slice(0, 3))
      toasts.add({
        title: n.title,
        description: n.detail,
        variant: n.kind === "died" ? "error" : n.kind === "finished" ? "success" : "warning",
        actions: [{ children: "Open run", size: "sm", onClick: () => router.push(runPage(n.run)) }],
      });
  }, [notices, router, toasts]);
}

const none: Notice[] = [];
/** What is on screen is read: the whole list, or the notices of the open run. */
function useRead(path: string, refresh: () => void, notices = none) {
  useEffect(() => {
    if (document.hidden) return;
    const run = path === "/notifications" ? "" : path === "/run" ? new URLSearchParams(location.search).get("name") : null;
    if (run === null || !notices.some((n) => !n.read && (!run || n.run === run))) return;
    api("POST", "/notifications/read", { run }).then(refresh, () => {}); // the next poll tries again
  }, [path, notices, refresh]);
}

function TopBar({ onSearch }: { onSearch: () => void }) {
  return (
    <div className="no-print sticky top-0 z-10 flex items-center gap-1 border-b border-kumo-hairline bg-kumo-canvas px-3 py-2 md:hidden">
      <Sidebar.Trigger />
      <NextLink href="/" className="mr-auto flex items-center gap-2 rounded-md px-1 text-lg font-semibold">
        <Mark className="h-6" /> parrier
      </NextLink>
      <Button variant="ghost" shape="square" icon={MagnifyingGlass} aria-label="Search" onClick={onSearch} />
    </div>
  );
}

function Side({ version, onSearch }: { version?: string; onSearch: () => void }) {
  const { notices } = useLive();
  const { state, isMobile, setOpenMobile } = useSidebar();
  const path = usePathname();
  const router = useRouter();
  const unread = notices.filter((n) => !n.read).length;
  const slim = state === "collapsed" && !isMobile;
  return (
    <Sidebar className="no-print md:sticky md:top-0 md:h-[100dvh] md:self-start" onClick={(e) => (e.target as Element).closest("a") && setOpenMobile(false)}>
      <Sidebar.Header>
        <NextLink href="/" aria-label="Parrier, all runs" className="flex items-center gap-2.5 rounded-md text-lg font-semibold">
          <Mark className="h-6 shrink-0" />
          {!slim && "parrier"}
        </NextLink>
      </Sidebar.Header>
      <Sidebar.Content>
        <Sidebar.Group>
          <Sidebar.Menu>
            <Sidebar.MenuButton icon={Plus} tooltip="New run" active={path === "/new"} href="/new">
              New run
            </Sidebar.MenuButton>
            <Sidebar.MenuButton
              icon={MagnifyingGlass}
              tooltip="Search"
              onClick={() => {
                setOpenMobile(false);
                onSearch();
              }}
            >
              Search
              <kbd className="ml-auto font-mono text-[12px] text-kumo-subtle">Ctrl K</kbd>
            </Sidebar.MenuButton>
          </Sidebar.Menu>
        </Sidebar.Group>
        <Sidebar.Group>
          <Sidebar.Menu>
            {nav.map(({ href, label, icon }) => (
              <Sidebar.MenuButton key={href} icon={icon} tooltip={label} href={href} active={path === href}>
                {label}
                {href === "/notifications" && unread > 0 && (
                  <Badge variant="red" className="ml-auto">
                    {unread}
                    <span className="sr-only"> unread</span>
                  </Badge>
                )}
              </Sidebar.MenuButton>
            ))}
          </Sidebar.Menu>
        </Sidebar.Group>
        <Suspense>
          <LiveRuns />
        </Suspense>
      </Sidebar.Content>
      {/* Kumo fixes the footer at one row and clips the rest; collapsed, the buttons stack. */}
      <Sidebar.Footer className={slim ? "h-auto py-2" : ""}>
        <div className={`flex w-full items-center gap-1 ${slim ? "flex-col-reverse" : ""}`}>
          {!isMobile && <Sidebar.Trigger />}
          <ThemeButton />
          <Button
            variant="ghost"
            shape="square"
            icon={SignOut}
            aria-label="Log out"
            title="Log out"
            onClick={() =>
              api("POST", "/logout", {}).finally(() => {
                router.push("/");
                window.dispatchEvent(new Event(LOGGED_OUT));
              })
            }
          />
          {!slim && <span className="ml-auto px-2 text-[13px] text-kumo-subtle">{version}</span>}
        </div>
      </Sidebar.Footer>
    </Sidebar>
  );
}

const dots: Partial<Record<Run["state"], string>> = { running: "text-kumo-success", waiting: "text-kumo-warning", paused: "text-kumo-warning" };

/** Runs in progress, one click away from every page. */
function LiveRuns() {
  const { runs } = useLive();
  const path = usePathname();
  const name = useSearchParams().get("name");
  const live = runs?.filter((r) => isLive(r) || r.state === "queued") ?? [];
  if (!live.length) return null;
  return (
    <Sidebar.Group>
      <Sidebar.GroupLabel>In progress</Sidebar.GroupLabel>
      <Sidebar.Menu>
        {live.map((r) => (
          <Sidebar.MenuButton
            key={r.name}
            href={runPage(r.name)}
            active={path === "/run" && name === r.name}
            tooltip={`${r.target || r.name}: ${stateText(r.state)}`}
            icon={<Circle weight={r.state === "queued" ? "regular" : "fill"} className={`scale-60 ${dots[r.state] ?? "text-kumo-subtle"}`} />}
          >
            <span className="truncate">{(r.target || r.name).replace(/^https?:\/\//, "")}</span>
            {r.pending.length > 0 && (
              <Badge variant="orange" className="ml-auto">
                {r.pending.length}
                <span className="sr-only"> waiting for you</span>
              </Badge>
            )}
          </Sidebar.MenuButton>
        ))}
      </Sidebar.Menu>
    </Sidebar.Group>
  );
}

const themes: Record<Theme, { next: Theme; icon: typeof Sun; label: string }> = {
  system: { next: "light", icon: Monitor, label: "Theme: system" },
  light: { next: "dark", icon: Sun, label: "Theme: light" },
  dark: { next: "system", icon: Moon, label: "Theme: dark" },
};
function ThemeButton() {
  const [theme, set] = useState(getTheme);
  const { next, icon, label } = themes[theme] ?? themes.system;
  return (
    <Button
      variant="ghost"
      shape="square"
      icon={icon}
      aria-label={label}
      title={label}
      onClick={() => {
        setTheme(next);
        set(next);
      }}
    />
  );
}

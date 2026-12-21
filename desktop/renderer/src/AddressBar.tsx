// The Address bar connect screen (workshop Option 2, WS.addressBar). One large input;
// focus opens grouped suggestions; This computer and the Recent tiles stay below it.
// Suggestion groups: This computer, On your network, On Tailscale, Saved. The two found
// groups hold only servers confirmed with FSF's hello; empty groups are hidden.
import { Ellipsis, LoaderCircle, RotateCw, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { DiscoveredServer, LocalState, ServerInfo, ShellState, SshServerStatus } from "../../shared/types.ts";
import { api } from "./api.ts";
import { Dot, lastUsedLabel, localPill, Rich } from "./parts.tsx";
import { NO_KEYRING_LINE, PasswordStep } from "./PasswordStep.tsx";

export type ConfirmRequest =
  | { kind: "forget" | "remove-rail" | "remove-saved" | "npx" | "repair"; id: string }
  /** Stop FSF on this computer (`then: "start"`: Restart FSF); `working`: the server said agents are. */
  | { kind: "stop-local"; id: string; working?: number; then?: "start" }
  /** Update an npx FSF on this computer by restarting it; asked only when agents are working. */
  | { kind: "update-local"; id: string; working: number }
  /** An ssh server needs FSF installed there: install it, or skip (App answers over IPC). */
  | { kind: "ssh-install"; id: string }
  /** Online after a password sign-in: set up key sign-in (App sends it over IPC). Declined, it is not asked again here. */
  | { kind: "ssh-key"; id: string };

type Props = {
  st: ShellState;
  compact: boolean;
  title: string;
  sub: string;
  /** Bumped by the rail's + button: open the suggestions and focus the field. */
  openSignal: number;
  /** Mounted by +: start with the suggestions open and the field focused. */
  autoOpen: boolean;
  onConfirm: (c: ConfirmRequest) => void;
  /** Stop on "This computer": whoever started it (App asks first when this app didn't). */
  onStopLocal: () => void;
};

type Item =
  | { kind: "typed"; text: string }
  | { kind: "local" }
  | { kind: "found"; d: DiscoveredServer }
  | { kind: "server"; v: ServerInfo }
  /** A Host name in ~/.ssh/config: connects over SSH. */
  | { kind: "alias"; name: string };

const versionLabel = (v: string) => (v ? ` · ${/^\d/.test(v) ? "v" : ""}${v}` : "");

const ICON = { className: "i", strokeWidth: 1.5 } as const;

/** One real button per row, tile or suggestion: Start FSF, Connect, Open or Retry (ghost). */
function localAction(local: LocalState, connected: boolean): { label: string; disabled: boolean } {
  if (local.status === "checking") return { label: "Checking…", disabled: true };
  if (local.status === "starting") return { label: "Starting…", disabled: true };
  if (local.status === "running") return { label: connected ? "Open" : "Connect", disabled: false };
  if (local.status === "missing") return { label: "Run with npx…", disabled: false };
  return { label: "Start FSF", disabled: false };
}

function serverAction(v: ServerInfo): { label: string; retry: boolean } {
  // An unattended reconnect refused for a credential: Sign in starts an interactive run (nothing retries alone).
  if (v.sshStatus?.signIn) return { label: "Sign in", retry: true };
  if (v.status === "offline" && !v.certChanged) return { label: "Retry", retry: true };
  return { label: v.connected ? "Open" : "Connect", retry: false };
}

export function AddressBar({ st, compact, title, sub, openSignal, autoOpen, onConfirm, onStopLocal }: Props) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(autoOpen);
  const [hl, setHl] = useState(-1);
  const [tmenu, setTmenu] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const local = st.local;
  const localServer = st.servers.find((s) => s.isLocal);
  const localConnected = Boolean(localServer?.connected);
  // Output opens by itself when a start begins or fails; the person can close it. A choice
  // made after that wins until the next start or failure.
  const [outputOpen, setOutputOpen] = useState<boolean | null>(null);
  const [outputStatus, setOutputStatus] = useState(local.status);
  if (outputStatus !== local.status) {
    setOutputStatus(local.status);
    if (local.status === "starting" || local.status === "failed") setOutputOpen(true);
  }
  const showOutput = local.log.length > 0 && (outputOpen ?? false);
  const saved = st.servers.filter((s) => !s.isLocal);
  // The ssh server being connected (not yet up, not failed): its one-line progress shows here.
  const sshNow = st.servers.find((s) => s.sshStatus && ["connecting", "installing", "starting", "reconnecting"].includes(s.sshStatus.state));
  const sshFailed = st.servers.find((s) => s.sshStatus?.state === "error" && s.sshStatus.error);

  // The + button: open the suggestions and focus the field, on mount (autoOpen) or when
  // + is pressed again while this screen is showing (openSignal changes).
  const [seenSignal, setSeenSignal] = useState(openSignal);
  if (openSignal !== seenSignal) {
    setSeenSignal(openSignal);
    setOpen(true);
    setHl(-1);
  }
  const [focusTick, setFocusTick] = useState(autoOpen ? 1 : 0);
  const refocus = () => setFocusTick((n) => n + 1);
  const lastSignal = useRef(openSignal);
  useEffect(() => {
    if (openSignal === lastSignal.current) return;
    lastSignal.current = openSignal;
    inputRef.current?.focus();
  }, [openSignal]);
  useEffect(() => {
    if (focusTick) inputRef.current?.focus();
  }, [focusTick]);

  // Close the suggestions and the tile menu on a click elsewhere.
  useEffect(() => {
    if (!open && !tmenu) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (tmenu && !t?.closest("[data-menu], [data-menu-trigger]")) setTmenu(null);
      if (open && !t?.closest(".ab-bar")) {
        setOpen(false);
        setHl(-1);
      }
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape" && tmenu) {
        const id = tmenu;
        setTmenu(null);
        document.querySelector<HTMLElement>(`[data-fk="more-${id}"]`)?.focus();
      }
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, tmenu]);

  const q = text.trim().toLowerCase();
  const { groups, flat } = useMemo(() => {
    const match = (name: string, display: string) => !q || name.toLowerCase().includes(q) || display.toLowerCase().includes(q);
    const g: { title: string; items: Item[] }[] = [];
    if (match("This computer", local.display)) g.push({ title: "This computer", items: [{ kind: "local" }] });
    for (const [title, list] of [["On your network", st.discovery.network], ["On Tailscale", st.discovery.tailscale]] as const) {
      const items = list.filter((d) => match(d.name, d.display)).map((d): Item => ({ kind: "found", d }));
      if (items.length) g.push({ title, items });
    }
    const savedItems = saved.filter((v) => match(v.name, v.display)).map((v): Item => ({ kind: "server", v }));
    if (savedItems.length) g.push({ title: "Saved", items: savedItems });
    const aliasItems = st.sshAliases.filter((n) => match(n, n)).map((name): Item => ({ kind: "alias", name }));
    if (aliasItems.length) g.push({ title: "In ~/.ssh/config", items: aliasItems });
    const f: Item[] = [];
    if (q) f.push({ kind: "typed", text: text.trim() });
    for (const x of g) f.push(...x.items);
    return { groups: g, flat: f };
  }, [q, text, local.display, saved, st.discovery, st.sshAliases]);

  async function submit(raw: string) {
    if (busy) return;
    // The main process reads the text (parseConnect: SSH for user@host and ~/.ssh/config names, else an address).
    const typed = raw.trim();
    setOpen(false);
    setHl(-1);
    setError(null);
    setBusy(typed);
    const res = await api.connectAddress(raw);
    setBusy(null);
    if (res.ok || res.kind === "password") {
      setText("");
      return;
    }
    setError(res.message);
    refocus();
  }

  function goLocal() {
    if (local.status === "running") return void api.open("local");
    if (local.status === "missing") return onConfirm({ kind: "npx", id: "local" });
    if (local.status === "stopped" || local.status === "failed") void api.startLocal(false);
  }

  function goServer(v: ServerInfo) {
    setTmenu(null);
    if (v.status === "offline" && !v.certChanged) return void api.retry(v.id);
    void api.open(v.id);
  }

  function pick(item: Item | undefined) {
    if (!item) return;
    if (item.kind === "typed") return void submit(item.text);
    // Starting FSF from the list keeps the list open, so its progress stays in view.
    if (item.kind === "local") {
      if (local.status !== "running") return goLocal();
      setOpen(false);
      return goLocal();
    }
    setOpen(false);
    if (item.kind === "found") return void submit(item.d.origin);
    if (item.kind === "alias") return void submit(item.name);
    goServer(item.v);
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setOpen(true);
      const n = flat.length;
      setHl((cur) => (n ? (cur + (e.key === "ArrowDown" ? 1 : -1) + n) % n : -1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const item = flat[hl];
      setHl(-1);
      if (item && item.kind !== "typed") return pick(item);
      void submit(text);
    } else if (e.key === "Escape" && open) {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      setHl(-1);
    }
  }

  const suggestion = (item: Item, i: number) => {
    const isHl = i === hl;
    if (item.kind === "typed")
      return (
        <div
          key="typed"
          className={`m-mi ${isHl ? "is-hl" : ""}`}
          role="option"
          aria-selected={isHl}
          data-act="addr-submit"
          onClick={() => void submit(item.text)}
        >
          <span className="grow trunc">
            Connect to <b>{item.text}</b>
          </span>
          <kbd>Enter</kbd>
          <button
            type="button"
            className="btn-xs btn-ghost"
            tabIndex={-1}
            onClick={(e) => {
              e.stopPropagation();
              void submit(item.text);
            }}
          >
            Connect
          </button>
        </div>
      );
    if (item.kind === "local") {
      const a = localAction(local, localConnected);
      return (
        <div
          key="local"
          className={`m-mi ${isHl ? "is-hl" : ""}`}
          role="option"
          aria-selected={isHl}
          aria-disabled={a.disabled || undefined}
          data-act="sg"
          onClick={() => !a.disabled && pick(item)}
        >
          <Dot s={local.status === "running" ? "running" : local.status === "starting" ? "starting" : "stopped"} />
          <span className="grow">
            <span className="trunc">This computer</span>
            <span className="sub">
              {local.display} · {localStatusText(local)}
            </span>
          </span>
          <button
            type="button"
            className="btn-xs btn-ghost"
            tabIndex={-1}
            disabled={a.disabled}
            onClick={(e) => {
              e.stopPropagation();
              pick(item);
            }}
          >
            {a.label}
          </button>
        </div>
      );
    }
    if (item.kind === "found") {
      const d = item.d;
      return (
        <div
          key={d.origin}
          className={`m-mi ${isHl ? "is-hl" : ""}`}
          role="option"
          aria-selected={isHl}
          data-act="sg"
          data-found={d.origin}
          onClick={() => pick(item)}
        >
          <Dot s="online" />
          <span className="grow">
            <span className="trunc">{d.name}</span>
            <span className="sub">
              {d.display}
              {versionLabel(d.version)}
            </span>
          </span>
          <button
            type="button"
            className="btn-xs btn-ghost"
            tabIndex={-1}
            onClick={(e) => {
              e.stopPropagation();
              pick(item);
            }}
          >
            Connect
          </button>
        </div>
      );
    }
    if (item.kind === "alias") {
      return (
        <div
          key={`alias-${item.name}`}
          className={`m-mi ${isHl ? "is-hl" : ""}`}
          role="option"
          aria-selected={isHl}
          data-act="sg"
          data-alias={item.name}
          onClick={() => pick(item)}
        >
          <Dot s="stopped" />
          <span className="grow">
            <span className="trunc">{item.name}</span>
            <span className="sub">SSH · ~/.ssh/config</span>
          </span>
          <button
            type="button"
            className="btn-xs btn-ghost"
            tabIndex={-1}
            onClick={(e) => {
              e.stopPropagation();
              pick(item);
            }}
          >
            Connect
          </button>
        </div>
      );
    }
    const v = item.v;
    const a = serverAction(v);
    return (
      <div
        key={v.id}
        className={`m-mi ${isHl ? "is-hl" : ""}`}
        role="option"
        aria-selected={isHl}
        data-act="sg"
        onClick={() => pick(item)}
      >
        <Dot s={v.certChanged ? "failed" : a.retry ? "offline" : v.connected ? "online" : "stopped"} />
        <span className="grow">
          <span className="trunc">{v.name}</span>
          <span className="sub">
            {v.display}
            {a.retry ? " · Offline" : v.connected ? " · Connected" : ""}
          </span>
        </span>
        <button
          type="button"
          className="btn-xs btn-ghost"
          tabIndex={-1}
          onClick={(e) => {
            e.stopPropagation();
            pick(item);
          }}
        >
          {a.retry && <RotateCw {...ICON} />}
          {a.label}
        </button>
      </div>
    );
  };

  let index = q ? 1 : 0;
  const dropdown = open && (
    <div className="m-menu ab-drop" role="listbox" id="ab-list" data-menu data-role="suggestions" aria-label="Servers">
      {q && suggestion(flat[0] as Item, 0)}
      {groups.map((g) => (
        <div key={g.title} role="group" aria-label={g.title}>
          <div className="m-mh">{g.title}</div>
          {g.items.map((item) => suggestion(item, index++))}
        </div>
      ))}
      {!q && !groups.length && <div className="m-mh">Nothing matches.</div>}
    </div>
  );

  const recent = [...saved]
    .sort((a, b) => (b.lastUsed ?? "").localeCompare(a.lastUsed ?? "") || a.order - b.order)
    .slice(0, 6);
  const la = localAction(local, localConnected);

  return (
    <div className="screen">
      <div className={`ab-wrap ${compact ? "is-compact" : ""}`}>
        <div className="lede-block">
          <h1>{title}</h1>
          <p>{sub}</p>
        </div>
        <div className="ab-bar" ref={barRef}>
          <span className="ab-ico">
            <Search {...ICON} />
          </span>
          <input
            ref={inputRef}
            className="input is-lg"
            type="text"
            data-fk="addr"
            value={text}
            role="combobox"
            aria-expanded={Boolean(open)}
            aria-controls="ab-list"
            aria-autocomplete="list"
            aria-label="Server address or name"
            aria-invalid={error ? true : undefined}
            placeholder="Address, host:port, https URL, or a server name"
            autoComplete="off"
            spellCheck={false}
            readOnly={Boolean(busy)}
            onChange={(e) => {
              setText(e.target.value);
              setError(null);
              setOpen(true);
              setHl(-1);
            }}
            onFocus={() => setOpen(true)}
            onClick={() => setOpen(true)}
            onKeyDown={onKeyDown}
          />
          {dropdown}
        </div>
        {busy ? (
          <div className="addr-msg" role="status">
            <LoaderCircle className="i spin" strokeWidth={1.5} />
            Connecting to {busy}…
          </div>
        ) : sshNow ? (
          <div className="addr-msg" role="status" data-role="ssh-progress">
            <LoaderCircle className="i spin" strokeWidth={1.5} />
            {sshNow.name}: {sshProgressText(sshNow.sshStatus)}
          </div>
        ) : sshFailed?.sshStatus?.error ? (
          <div className="addr-msg is-err" role="alert" data-role="ssh-error">
            <span>
              <Rich text={sshFailed.sshStatus.error.message} />
              {sshFailed.sshStatus.error.detail && <span className="addr-error-detail"> {sshFailed.sshStatus.error.detail}</span>}
            </span>
            <button type="button" className="btn-sm btn-quiet" onClick={() => void api.retry(sshFailed.id)}>
              {sshFailed.sshStatus.signIn ? "Sign in" : "Retry"}
            </button>
          </div>
        ) : error ? (
          <div className="addr-msg is-err" role="alert" data-role="addr-error">
            <span>
              <Rich text={error} />
            </span>
          </div>
        ) : (
          <div className="addr-msg">An IP address, host:port or an https URL. A sign-in link works too.</div>
        )}
        {st.prompt && <PasswordStep key={st.prompt.id} prompt={st.prompt} keyringWarning={st.keyring.warning} />}
        {st.keyring.warning && !st.prompt && (
          <p className="note keyring-note" data-role="keyring-warning">
            {NO_KEYRING_LINE}
          </p>
        )}

        <section aria-label="This computer">
          <div className="group-head">
            <h2>This computer</h2>
          </div>
          <div className="panel" data-srv="local">
            <div className="srv">
              <div className="min0">
                <div className="srv-name">
                  <span className="trunc">This computer</span>
                </div>
                <div className="srv-sub">
                  <span className="addr">{local.display}</span>
                  {localSubline(local) && <span>{localSubline(local)}</span>}
                </div>
              </div>
              <div className="srv-st">{localPill(local)}</div>
              <div className="srv-act">
                {local.status === "running" && (
                  <button type="button" className="btn-sm btn-ghost" data-role="local-stop" onClick={onStopLocal}>
                    Stop
                  </button>
                )}
                {local.log.length > 0 && (
                  <button
                    type="button"
                    className="btn-sm btn-ghost"
                    data-role="local-output"
                    aria-expanded={showOutput}
                    aria-controls="local-output"
                    onClick={() => setOutputOpen(!showOutput)}
                  >
                    Output
                  </button>
                )}
                <button type="button" className="btn-sm btn-ghost" disabled={la.disabled} onClick={goLocal}>
                  {la.label}
                </button>
              </div>
            </div>
            {(local.error || showOutput) && (
              <div className="srv-more">
                {local.error && (
                  <p className="err" role="alert" data-role="local-error">
                    <Rich text={local.error} />
                  </p>
                )}
                {showOutput && (
                  <>
                    {local.logFrom === "earlier" && (
                      <p className="note">
                        {local.status === "running"
                          ? "Output from the FSF server that FSF Desktop last started. It may not be the one running now."
                          : "Output from the last time FSF Desktop started FSF."}
                      </p>
                    )}
                    <OutputView id="local-output" lines={local.log} />
                  </>
                )}
              </div>
            )}
          </div>
        </section>

        {recent.length > 0 && (
          <section aria-label="Recent servers">
            <div className="group-head">
              <h2>Recent</h2>
              <span>
                {recent.length} server{recent.length === 1 ? "" : "s"}
              </span>
            </div>
            <div className="ab-tiles">
              {recent.map((v) => {
                const a = serverAction(v);
                const note = v.certChanged ? "Certificate changed" : a.retry ? "Offline" : v.connected ? "Connected" : lastUsedLabel(v.lastUsed);
                return (
                  <div className="ab-tilewrap has-more" data-srv={v.id} key={v.id}>
                    <button type="button" className="ab-tile" data-fk={`tile-${v.id}`} onClick={() => goServer(v)}>
                      <Dot s={v.certChanged ? "failed" : a.retry ? "offline" : v.connected ? "online" : "stopped"} />
                      <span className="tile-text">
                        <span className="trunc tile-name">{v.name}</span>
                        <span className="note trunc">
                          {v.display} · {note}
                        </span>
                      </span>
                    </button>
                    <span className="ab-tact">
                      <button type="button" className="btn-sm btn-ghost" onClick={() => goServer(v)}>
                        {a.retry && <RotateCw {...ICON} />}
                        {a.label}
                      </button>
                      <button
                        type="button"
                        className="icon-btn is-sm"
                        data-menu-trigger
                        data-fk={`more-${v.id}`}
                        aria-haspopup="menu"
                        aria-expanded={tmenu === v.id}
                        aria-label={`Manage ${v.name}`}
                        onClick={() => setTmenu(tmenu === v.id ? null : v.id)}
                      >
                        <Ellipsis {...ICON} />
                      </button>
                    </span>
                    {tmenu === v.id && (
                      <TileMenu
                        v={v}
                        onPick={(kind) => {
                          setTmenu(null);
                          onConfirm({ kind, id: v.id });
                        }}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

function TileMenu({ v, onPick }: { v: ServerInfo; onPick: (kind: "forget" | "remove-saved") => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus(), []);
  return (
    <div ref={ref} className="m-menu ab-menu" role="menu" data-menu aria-label={`Manage ${v.name}`} onKeyDown={menuKeys}>
      <button type="button" className="m-mi" role="menuitem" onClick={() => onPick("forget")}>
        Forget this device
      </button>
      <button type="button" className="m-mi" role="menuitem" onClick={() => onPick("remove-saved")}>
        Remove from saved
      </button>
    </div>
  );
}

/** Arrow keys move between a menu's items. */
export function menuKeys(e: KeyboardEvent<HTMLElement>) {
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
  e.preventDefault();
  const items = [...e.currentTarget.querySelectorAll<HTMLElement>("[role=menuitem]")];
  const i = items.indexOf(document.activeElement as HTMLElement);
  const next =
    e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : (i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
  items[next]?.focus();
}

/** FSF's output: selectable, wrapped, scrolls; stays at the end unless the person scrolled up. */
function OutputView({ id, lines }: { id: string; lines: string[] }) {
  const ref = useRef<HTMLPreElement>(null);
  const pinned = useRef(true);
  useEffect(() => {
    const el = ref.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [lines]);
  return (
    <pre
      id={id}
      ref={ref}
      className="deck deck-output"
      role="region"
      aria-label="Output from FSF"
      tabIndex={0}
      data-role="local-output-view"
      onScroll={(e) => {
        const el = e.currentTarget;
        pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 8;
      }}
    >
      {lines.map((l, i) => (
        <div key={i}>{l}</div>
      ))}
    </pre>
  );
}

/** One line of an ssh server's progress, in FSF Desktop's words. */
function sshProgressText(s: SshServerStatus | null): string {
  if (!s) return "";
  if (s.ask) return "Waiting for your sign-in";
  if (s.state === "installing") return s.install ? "Waiting for your answer about installing FSF" : "Installing FSF…";
  if (s.state === "starting") return "Starting FSF…";
  if (s.state === "reconnecting") return "Connection dropped. Reconnecting…";
  return "Connecting…";
}

function localStatusText(local: LocalState): string {
  return (
    {
      checking: "Checking…",
      stopped: "Not running",
      starting: "Starting…",
      running: "Running",
      missing: "Not installed",
      failed: "Didn't start",
    } as const
  )[local.status];
}

function localSubline(local: LocalState): string {
  if (local.status === "running" && local.owned) return "Started here. It keeps running when you quit FSF Desktop, so agents can finish.";
  if (local.status === "running") return "Already running";
  if (local.status === "starting")
    return `Starting with ${local.via === "npx" ? "npx" : "fsf"}. It keeps running when you quit FSF Desktop.`;
  return "";
}

// The shell: title bar, Server rail (workshop Option 6) and the main area, which shows
// either the Address bar connect screen (Home and +) or the active server. The server's
// own FSF is a WebContentsView the main process lays over the `.stage` element.
//
// A WebContentsView always draws above this page, so when a shell menu, tooltip or
// dialog has to draw over the server area, the shell swaps the view for a still image
// of it (`snapshot`) until the overlay closes.
import { Ellipsis, House, Info, LoaderCircle, Monitor, Plus } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { ServerInfo, ShellState } from "../../shared/types.ts";
import { AboutPanel } from "./AboutPanel.tsx";
import { AddressBar, menuKeys, type ConfirmRequest } from "./AddressBar.tsx";
import { api } from "./api.ts";
import { DESKTOP_NAME, DESKTOP_SHORT_NAME } from "../../shared/product-name.ts";
import { ConfirmDialog, Rich, serverDot, serverStateText, Dot, type ConfirmSpec } from "./parts.tsx";
import { SshAskDialog } from "./SshAskDialog.tsx";
import { sshForgetText, sshRemoveText } from "./sshRemoveText.ts";

const ICON = { className: "i", strokeWidth: 1.5 } as const;
const TIP_DWELL_MS = 350;
const TOAST_MS = 4000;

type RailMenu = { id: string; from: "rail" | "bar" };

function useTheme() {
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => (document.documentElement.dataset["theme"] = mq.matches ? "dark" : "light");
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, []);
}

/** Windows draws its caption buttons over our title bar; give them our token colours. */
function useWindowsCaptionColors(platform: string | undefined) {
  useEffect(() => {
    if (platform !== "win32") return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const send = () => {
      const probe = document.querySelector<HTMLElement>(".tb");
      if (!probe) return;
      const cs = getComputedStyle(probe);
      api.setTitleBarColors({ color: toRgb(cs.backgroundColor), symbolColor: toRgb(cs.color) });
    };
    const t = setTimeout(send, 0);
    mq.addEventListener("change", send);
    return () => {
      clearTimeout(t);
      mq.removeEventListener("change", send);
    };
  }, [platform]);
}

function toRgb(color: string): string {
  const c = document.createElement("canvas");
  c.width = c.height = 1;
  const ctx = c.getContext("2d");
  if (!ctx) return "rgb(0, 0, 0)";
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return `rgb(${r}, ${g}, ${b})`;
}

export function App() {
  useTheme();
  const [st, setSt] = useState<ShellState | null>(null);
  const [smenu, setSmenu] = useState<RailMenu | null>(null);
  const [about, setAbout] = useState(false);
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  /** Servers whose key sign-in offer was declined in this run of the app. */
  const [keyDeclined, setKeyDeclined] = useState<ReadonlySet<string>>(() => new Set());
  const [tip, setTip] = useState<string | null>(null);
  const [openSignal, setOpenSignal] = useState(0);
  const [addMode, setAddMode] = useState(false);
  const [snap, setSnap] = useState<string | null>(null);
  const tipTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    void api.getState().then((s) => alive && setSt(s));
    const off = api.onState(setSt);
    return () => {
      alive = false;
      off();
    };
  }, []);
  useWindowsCaptionColors(st?.platform);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), TOAST_MS);
    return () => clearTimeout(t);
  }, [toast]);

  const active = st?.active ? (st.servers.find((s) => s.id === st.active) ?? null) : null;
  const rail = (st?.servers ?? []).filter((s) => s.onRail).sort((a, b) => a.order - b.order);
  // An ssh server that asks whether to install FSF there opens the same confirm as the others, until answered.
  const installId = st?.servers.find((s) => s.sshStatus?.install)?.id ?? null;
  // A sign-in prompt blocks an ssh connection until it is answered, so it is shown before other confirms.
  const askServer = st?.servers.find((s) => s.sshStatus?.ask) ?? null;
  const askPrompt = askServer?.sshStatus?.ask ?? null;
  // Online after a password sign-in with no key yet: offer key sign-in once (a decline is remembered for this run).
  const keyOfferId = st?.servers.find((s) => s.sshStatus?.keyOffer && !keyDeclined.has(s.id))?.id ?? null;
  const keyOffer: ConfirmRequest | null = keyOfferId ? { kind: "ssh-key", id: keyOfferId } : null;
  const dialog: ConfirmRequest | null = askPrompt ? null : (confirm ?? (installId ? { kind: "ssh-install", id: installId } : keyOffer));

  /* ---- the server area: report its rect, cover it while a shell overlay is open ---- */
  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const send = () => {
      const r = el.getBoundingClientRect();
      api.setViewport({ x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) });
    };
    send();
    const ro = new ResizeObserver(send);
    ro.observe(el);
    window.addEventListener("resize", send);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", send);
    };
  }, [active?.id]);

  const needsCover = Boolean(active) && Boolean(smenu || about || dialog || askPrompt || (tip && tip !== ""));
  useEffect(() => {
    let cancelled = false;
    if (!needsCover) {
      api.setViewHidden(false);
      const t = requestAnimationFrame(() => setSnap(null));
      return () => cancelAnimationFrame(t);
    }
    void api.snapshot().then((url) => {
      if (cancelled) return;
      if (!url) return api.setViewHidden(true);
      const img = new Image();
      img.onload = () => {
        if (cancelled) return;
        setSnap(url);
        requestAnimationFrame(() => !cancelled && api.setViewHidden(true));
      };
      img.src = url;
    });
    return () => {
      cancelled = true;
    };
  }, [needsCover, active?.id]);

  /* ---- tooltips: hover (after a short dwell over a server) or keyboard focus ---- */
  const showTip = useCallback(
    (key: string, immediate: boolean) => {
      if (tipTimer.current) clearTimeout(tipTimer.current);
      if (immediate || !active) setTip(key);
      else tipTimer.current = setTimeout(() => setTip(key), TIP_DWELL_MS);
    },
    [active],
  );
  const hideTip = useCallback(() => {
    if (tipTimer.current) clearTimeout(tipTimer.current);
    setTip(null);
  }, []);
  // Only a pointer that really moved shows a tooltip; a rail item sliding under a still
  // pointer (a server was just added) reports no movement and must not cover the server.
  const tipProps = (key: string) => ({
    onPointerMove: (e: { movementX: number; movementY: number }) => {
      if (tip === key || (e.movementX === 0 && e.movementY === 0)) return;
      showTip(key, false);
    },
    onPointerLeave: hideTip,
    onPointerDown: hideTip,
    onFocus: (e: { currentTarget: HTMLElement }) => e.currentTarget.matches(":focus-visible") && showTip(key, true),
    onBlur: hideTip,
  });

  /* ---- menus and Escape ---- */
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (!t?.closest("[data-menu], [data-menu-trigger]")) {
        if (smenu) setSmenu(null);
        if (about) setAbout(false);
      }
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (askPrompt) return void api.sshAskAnswer(askPrompt.promptId, askPrompt.kind === "hostkey" ? "no" : null);
      if (confirm) return setConfirm(null);
      if (installId) return void api.sshAnswer(installId, false);
      if (keyOfferId) return setKeyDeclined((d) => new Set(d).add(keyOfferId));
      if (about) {
        setAbout(false);
        document.querySelector<HTMLElement>('[data-fk="about"]')?.focus();
        return;
      }
      if (smenu) {
        setSmenu(null);
        const key = smenu.from === "bar" ? "bar-more" : `rail-${smenu.id}`;
        document.querySelector<HTMLElement>(`[data-fk="${key}"]`)?.focus();
      }
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey);
    };
  }, [smenu, about, confirm, installId, askPrompt, keyOfferId]);

  if (!st) return <div className="shell" />;
  const byId = (id: string) => st.servers.find((s) => s.id === id);

  /* ---- actions ---- */
  const goHome = () => {
    setSmenu(null);
    setAddMode(false);
    void api.home();
  };
  const goAdd = () => {
    setSmenu(null);
    setAddMode(true);
    setOpenSignal((n) => n + 1);
    void api.home();
  };
  const selectServer = (v: ServerInfo) => {
    setSmenu(null);
    hideTip();
    if (v.status === "offline" && !v.certChanged) return void api.retry(v.id);
    void api.open(v.id);
  };
  const disconnect = (v: ServerInfo) => {
    setSmenu(null);
    void api.disconnect(v.id).then(() => setToast(`Disconnected from ${v.name}. Select it on the rail to reconnect.`));
  };
  const openMenu = (id: string, from: "rail" | "bar") => {
    hideTip();
    setAbout(false);
    setSmenu((m) => (m && m.id === id && m.from === from ? null : { id, from }));
  };

  const confirmSpec = (c: ConfirmRequest): ConfirmSpec => {
    const name = byId(c.id)?.name ?? "this server";
    switch (c.kind) {
      case "ssh-install": {
        const ask = byId(c.id)?.sshStatus?.install;
        return { title: ask?.title ?? "Install FSF?", body: ask?.body ?? "", ok: "Install", danger: false };
      }
      case "ssh-key":
        return {
          title: `Set up key sign-in for ${name}?`,
          body: `FSF Desktop makes a key on this computer: ed25519, with no passphrase, so the 0600 key file in its 0700 folder is the credential. It adds the public key to ~/.ssh/authorized_keys on ${name} over this connection, and later connects use the key instead of a password. Setup uses ssh-keygen, which FSF Desktop has not verified on Windows, so it may fail there. To revoke it, remove that line from authorized_keys on ${name} by hand. Forget deletes the key files and the saved password for this address on this computer.`,
          ok: "Set up",
          danger: false,
        };
      case "forget":
        if (byId(c.id)?.sshServer) return sshForgetText(name, byId(c.id)?.sshKeyLine ?? null);
        return byId(c.id)?.paired
          ? {
              title: `Forget this device for ${name}?`,
              body: `FSF Desktop asks ${name} to remove this device, if it can reach it, then deletes this computer's device key and the certificate it pinned. To use ${name} again you'll need its FSF password.`,
              ok: "Forget",
              danger: true,
            }
          : {
              title: `Forget this device for ${name}?`,
              body: `FSF Desktop signs out of ${name} on this computer and clears what it stored for it. Next time, sign in with that server's sign-in link again. The server itself is not changed.`,
              ok: "Forget",
              danger: true,
            };
      case "repair":
        return {
          title: `Forget this device and pair ${name} again?`,
          body: `${name}'s certificate is not the one this device paired with, so FSF Desktop can't ask it to remove this device. This deletes the device key and the pinned certificate here, then asks for the FSF password. Only continue if you expected the certificate to change.`,
          ok: "Forget and pair again",
          danger: true,
        };
      case "remove-saved":
        if (byId(c.id)?.sshServer) return sshRemoveText(name, `Remove ${name} from saved servers?`);
        return {
          title: `Remove ${name} from saved servers?`,
          body: byId(c.id)?.paired
            ? "This only changes this computer's list and signs out here. This device stays listed in that server's Settings → Devices until you remove it there; use Forget this device first to remove it. You can add the server again by address."
            : "This only changes this computer's list and signs out here. The server is not changed, and you can add it again by address.",
          ok: "Remove",
          danger: true,
        };
      case "remove-rail":
        if (byId(c.id)?.sshServer) return sshRemoveText(name, `Remove ${name} from the rail?`);
        return {
          title: `Remove ${name} from the rail?`,
          body: "This disconnects from the server. Agents on it keep running.",
          ok: "Remove",
          danger: true,
        };
      case "npx":
        return {
          title: "Run FSF with npx?",
          body: `\`fsf\` isn't installed on this computer. FSF Desktop can run \`npx -y @dezignerdrugz/first-steps-forward@latest --port ${st.local.port}\`, which downloads FSF from npm first. It keeps running when you quit FSF Desktop, so agents can finish.`,
          ok: "Run with npx",
          danger: false,
        };
      case "stop-local":
      case "update-local": {
        const [verb, doing] = c.kind === "update-local" ? ["Update", "Updating"] : c.then === "start" ? ["Restart", "Restarting"] : ["Stop", "Stopping"];
        if (c.working !== undefined)
          return {
            title: `${c.working} agent${c.working === 1 ? " is" : "s are"} working`,
            body: `${doing} FSF on this computer now stops ${c.working === 1 ? "it" : "them"} mid-task.`,
            ok: `${verb} anyway`,
            danger: true,
          };
        return {
          title: `${verb} FSF on this computer?`,
          body: "Agents that are working will stop.",
          ok: `${verb} FSF`,
          danger: true,
        };
      }
    }
  };
  /** Stop on "This computer" (and Restart FSF): agents working asks again before forcing. */
  const stopLocal = async ({ force = false, then }: { force?: boolean; then?: "start" } = {}) => {
    const via = st.local.via;
    const res = await api.stopLocal(force);
    if (res.ok) {
      if (then === "start") void api.startLocal(via === "npx");
      return;
    }
    if (res.kind === "busy") return setConfirm({ kind: "stop-local", id: "local", working: res.working, ...(then ? { then } : {}) });
    setToast(res.message.replace(/`/g, ""));
  };
  /** Update FSF on a server; an npx FSF on this computer is restarted, so working agents ask first. */
  const updateServer = async (id: string, force = false) => {
    const res = await api.updateServer(id, force);
    if (res && !res.ok && res.kind === "busy") setConfirm({ kind: "update-local", id, working: res.working });
  };
  /** The Stop button and Restart FSF: one started here stops at once; any other asks first. */
  const requestStopLocal = (then?: "start") => {
    if (st.local.owned) return void stopLocal(then ? { then } : {});
    setConfirm({ kind: "stop-local", id: "local", ...(then ? { then } : {}) });
  };
  const runConfirm = async (c: ConfirmRequest) => {
    setConfirm(null);
    const name = byId(c.id)?.name ?? "the server";
    if (c.kind === "ssh-install") return void api.sshAnswer(c.id, true);
    if (c.kind === "ssh-key") {
      // Asked once per attempt: a failure is shown as a toast, not as the offer again.
      setKeyDeclined((d) => new Set(d).add(c.id));
      const res = await api.sshKeySetup(c.id);
      return setToast(res.ok ? `Key sign-in is set up for ${name}. Later connects use the key.` : res.message);
    }
    if (c.kind === "npx") return void api.startLocal(true);
    if (c.kind === "stop-local") return void stopLocal({ force: c.working !== undefined, ...(c.then ? { then: c.then } : {}) });
    if (c.kind === "update-local") return void updateServer(c.id, true);
    if (c.kind === "repair") {
      setAddMode(true);
      const res = await api.forgetAndPair(c.id);
      if (!res.ok && res.kind !== "password") setToast(res.message.replace(/`/g, ""));
      return;
    }
    if (c.kind === "forget") {
      const res = await api.forget(c.id);
      if (byId(c.id)?.sshServer) return setToast(`Forgot ${name} on this computer.`);
      if (!res.paired) return setToast(`Forgot this device for ${name}. Sign in with its link next time.`);
      const how = {
        removed: " It was also removed from the server.",
        unreachable: " The server couldn't be reached, so remove this device in Settings → Devices on that computer.",
        changed: " Its certificate isn't the pinned one, so it wasn't asked to remove this device. Remove it in Settings → Devices.",
        refused: " The server didn't remove it; remove this device in Settings → Devices on that computer.",
        "n/a": "",
      }[res.server];
      return setToast(`Forgot this device for ${name}.${how}`);
    }
    if (c.kind === "remove-saved") {
      await api.removeSaved(c.id);
      return setToast(`Removed ${name} from saved servers.`);
    }
    await api.removeFromRail(c.id);
    setToast(`Removed ${name} from the rail.`);
  };

  const serverMenu = (id: string, from: "rail" | "bar") => {
    const v = byId(id);
    if (!v) return null;
    return (
      <ServerMenu
        v={v}
        from={from}
        onDisconnect={() => disconnect(v)}
        onUpdate={() => {
          setSmenu(null);
          setAbout(true);
          void updateServer(v.id);
        }}
        onConfirm={(kind) => {
          setSmenu(null);
          setConfirm({ kind, id });
        }}
      />
    );
  };

  const onRailKey = (e: KeyboardEvent<HTMLElement>) => {
    const nav = (e.target as HTMLElement).closest<HTMLElement>(".o6-nav");
    if (!nav) return;
    const id = nav.dataset["railId"];
    if (id && (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey))) {
      e.preventDefault();
      openMenu(id, "rail");
      return;
    }
    if (["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) {
      e.preventDefault();
      const all = [...e.currentTarget.querySelectorAll<HTMLElement>(".o6-nav")];
      const i = all.indexOf(nav);
      const next =
        e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : (i + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length;
      all[next]?.focus();
    }
  };

  const homeActive = !active;
  const hasServers = rail.length > 0;
  const titleText = active ? `${active.name} · ${DESKTOP_SHORT_NAME}` : DESKTOP_NAME;

  let stageBody: ReactNode = null;
  if (active) {
    if (snap) stageBody = <img className="stage-snap" src={snap} alt="" />;
    else if (active.certChanged)
      stageBody = (
        <div className="reconn-card is-warn" role="alert" data-role="cert-changed">
          <h3>This isn't the server you paired with</h3>
          <p className="note">
            Its certificate changed. FSF Desktop didn't open {active.name} and sent it nothing, not even the device key. If you
            changed the certificate yourself, forget this device and pair again with the FSF password.
          </p>
          <div className="row">
            <button type="button" className="btn-sm btn-danger" onClick={() => setConfirm({ kind: "repair", id: active.id })}>
              Forget and pair again
            </button>
            <button type="button" className="btn-sm btn-quiet" onClick={goHome}>
              Cancel
            </button>
          </div>
        </div>
      );
    else if (active.status === "offline")
      stageBody = (
        <div className="reconn-card" role="alert" data-role="offline">
          <h3>Can't reach {active.name}</h3>
          <p className="note">
            <Rich text={active.error ?? `${active.display} isn't answering.`} />
          </p>
          {active.sshStatus?.error?.detail && (
            <p className="note" data-role="ssh-detail">
              {active.sshStatus.error.detail}
            </p>
          )}
          <div className="row">
            <button type="button" className="btn-sm btn-quiet" onClick={() => void api.retry(active.id)}>
              {active.sshStatus?.signIn ? "Sign in" : "Retry now"}
            </button>
          </div>
        </div>
      );
    else if (!active.live || active.status === "loading")
      stageBody = (
        <div className="stage-wait note" role="status">
          <LoaderCircle className="i spin" strokeWidth={1.5} />
          Connecting to {active.display}…
        </div>
      );
  }

  return (
    <div className="shell" data-platform={st.platform}>
      <div className="shell-content" inert={dialog || askPrompt ? true : undefined}>
        <div className="tb">
          <div className="tb-start" />
          <div className="tb-mid">
            {toast && active ? (
              <span className="tb-toast" role="status">
                {toast}
              </span>
            ) : (
              <span className="tb-title">{titleText}</span>
            )}
          </div>
          <div className="tb-end">
            <span className="bar-more">
              <button
                type="button"
                className="icon-btn is-sm"
                data-menu-trigger
                data-fk="about"
                aria-haspopup="true"
                aria-expanded={about}
                aria-label="About and updates"
                onClick={() => {
                  setSmenu(null);
                  hideTip();
                  setAbout((v) => !v);
                }}
              >
                <Info {...ICON} />
              </button>
              {about && (
                <AboutPanel
                  update={st.update}
                  servers={st.servers}
                  local={st.local}
                  onUpdate={(id) => void updateServer(id)}
                  onRestartLocal={() => requestStopLocal("start")}
                />
              )}
            </span>
            {active && (
              <span className="bar-more">
                <button
                  type="button"
                  className="icon-btn is-sm"
                  data-menu-trigger
                  data-fk="bar-more"
                  aria-haspopup="menu"
                  aria-expanded={smenu?.from === "bar"}
                  aria-label={`${active.name} menu`}
                  onClick={() => openMenu(active.id, "bar")}
                >
                  <Ellipsis {...ICON} />
                </button>
                {smenu?.from === "bar" && serverMenu(active.id, "bar")}
              </span>
            )}
          </div>
        </div>
        <div className="win-body">
          <nav className="o6-rail" aria-label="Servers" onKeyDown={onRailKey}>
            <button
              type="button"
              className={`o6-home o6-nav ${homeActive && !addMode ? "is-active" : ""}`}
              data-fk="home"
              aria-label="Home: connect screen"
              aria-current={homeActive && !addMode ? "page" : undefined}
              onClick={goHome}
              {...tipProps("home")}
            >
              <House {...ICON} />
              {tip === "home" && (
                <span className="o6-tip" role="tooltip">
                  Home
                </span>
              )}
            </button>
            <span className="o6-sep" />
            {rail.map((v) => {
              const isActive = st.active === v.id;
              const state = serverStateText(v);
              return (
                <div className="o6-itemwrap" key={v.id}>
                  <button
                    type="button"
                    className="o6-item o6-nav"
                    data-rail-id={v.id}
                    data-fk={`rail-${v.id}`}
                    aria-label={`${v.name}: ${state}${v.attention > 0 ? `. ${v.attention} waiting for you` : ""}${v.update?.phase === "needs-you" ? ". Update needs you" : v.update?.available ? `. Update available: ${v.update.available}` : ""}`}
                    aria-current={isActive ? "page" : undefined}
                    aria-haspopup="menu"
                    onClick={() => selectServer(v)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      openMenu(v.id, "rail");
                    }}
                    {...tipProps(v.id)}
                  >
                    <span className={`mg ${isActive ? "is-active" : ""} ${v.connected ? "" : "is-off"}`} aria-hidden="true">
                      {v.isLocal ? <Monitor {...ICON} /> : v.monogram}
                      <Dot s={serverDot(v)} />
                      {v.update?.phase === "needs-you" ? (
                        <span className="mg-upd is-needs" data-role="update-needs-you" />
                      ) : (
                        v.update?.available && v.update.phase === "idle" && <span className="mg-upd" data-role="update-available" />
                      )}
                      {v.attention > 0 && (
                        <span className="mg-badge" data-role="attention">
                          {v.attention}
                        </span>
                      )}
                    </span>
                    {tip === v.id && (
                      <span className="o6-tip" role="tooltip">
                        <b>{v.name}</b>
                        <span>{state}</span>
                        {v.update?.phase === "needs-you" ? (
                          <span data-role="tip-update">Update needs you</span>
                        ) : (
                          v.update?.available && <span data-role="tip-update">Update available: {v.update.available}</span>
                        )}
                      </span>
                    )}
                  </button>
                  {smenu?.from === "rail" && smenu.id === v.id && serverMenu(v.id, "rail")}
                </div>
              );
            })}
            <button
              type="button"
              className="o6-item o6-nav o6-add"
              data-fk="rail-add"
              aria-label="Add a server"
              aria-current={homeActive && addMode ? "true" : undefined}
              onClick={goAdd}
              {...tipProps("add")}
            >
              <span className="mg">
                <Plus {...ICON} />
              </span>
              {tip === "add" && (
                <span className="o6-tip" role="tooltip">
                  Add a server
                </span>
              )}
            </button>
          </nav>
          <div className="o6-main">
            {homeActive ? (
              <AddressBar
                st={st}
                compact={hasServers}
                title={hasServers ? "Add a server" : "Where to?"}
                sub={
                  hasServers
                    ? "Connect another FSF server. Servers you've connected stay on the rail."
                    : "Type an address, or start FSF on this computer."
                }
                openSignal={openSignal}
                autoOpen={addMode}
                onStopLocal={() => requestStopLocal()}
                onConfirm={(c) => setConfirm(c)}
              />
            ) : (
              <div className="stage" ref={stageRef} data-role="stage">
                {stageBody}
              </div>
            )}
          </div>
        </div>
        {toast && !active && (
          <div className="toast" role="status">
            {toast}
          </div>
        )}
      </div>
      {askServer && askPrompt && <SshAskDialog key={askPrompt.promptId} name={askServer.name} ask={askPrompt} />}
      {dialog && (
        <ConfirmDialog
          spec={confirmSpec(dialog)}
          onCancel={() => {
            // Cancel on the install question is "skip": the ssh session is waiting for that answer.
            if (dialog.kind === "ssh-install") void api.sshAnswer(dialog.id, false);
            if (dialog.kind === "ssh-key") setKeyDeclined((d) => new Set(d).add(dialog.id));
            setConfirm(null);
          }}
          onOk={() => void runConfirm(dialog)}
        />
      )}
    </div>
  );
}

function ServerMenu({
  v,
  from,
  onDisconnect,
  onUpdate,
  onConfirm,
}: {
  v: ServerInfo;
  from: "rail" | "bar";
  onDisconnect: () => void;
  onUpdate: () => void;
  onConfirm: (kind: "forget" | "remove-rail") => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus(), []);
  return (
    <div
      ref={ref}
      className={`m-menu o6-menu ${from === "bar" ? "is-bar" : ""}`}
      role="menu"
      data-menu
      data-role="server-menu"
      aria-label={`${v.name} menu`}
      onKeyDown={menuKeys}
    >
      {v.connected && (
        <button type="button" className="m-mi" role="menuitem" onClick={onDisconnect}>
          Disconnect
        </button>
      )}
      {v.connected && v.update?.available && (v.update.phase === "idle" || v.update.phase === "failed") && (
        <button type="button" className="m-mi" role="menuitem" data-role="menu-update" onClick={onUpdate}>
          Update FSF on {v.name}
        </button>
      )}
      {!v.isLocal && (
        <button type="button" className="m-mi" role="menuitem" onClick={() => onConfirm("forget")}>
          Forget this device
        </button>
      )}
      <button type="button" className="m-mi" role="menuitem" onClick={() => onConfirm("remove-rail")}>
        Remove from rail
      </button>
    </div>
  );
}

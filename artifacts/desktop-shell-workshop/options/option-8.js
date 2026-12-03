/* Option 8: Windows. One OS window per server on a mock desktop, plus a small launcher window. */
(function () {
  const P = WS.parts;
  const esc = WS.esc;
  const POS = { local: [2, 4], home: [20, 13], flex: [11, 22] };
  const init = (s) => {
    s.ui.mode = "servers";
    s.ui.top = 3;
    s.ui.wins = { local: { open: true, z: 1 }, home: { open: true, z: 3 }, flex: { open: false, z: 0 } };
    s.ui.focus = "home";
  };
  function openWin(app, id) {
    const u = app.s.ui;
    u.wins[id] = { open: true, z: ++u.top };
    u.focus = id;
    u.mode = "servers";
  }
  function launcherBody(app) {
    const s = app.s;
    const u = s.ui;
    if (u.mode === "connect") {
      return `<div class="o8-lhead"><button type="button" class="btn-xs btn-quiet" data-act="launch-back" data-fk="launch-back">${P.icons.arrowLeft}Servers</button></div>${P.launcher(app, { compact: true, title: "Add a server", sub: "Connect another ADE. It opens in its own window." })}`;
    }
    return `<div class="o8-list" data-role="launcher-list"><div class="lede-block"><h1>Servers</h1><p>Each server opens in its own window.</p></div>
      <div class="panel">${s.sessions.map((id) => {
        const v = s.servers[id];
        const w = u.wins[id] || { open: false };
        const rec = v.status === "reconnecting";
        const state = rec ? "Reconnecting…" : v.attn > 0 ? "Needs you" : w.open ? (u.focus === id ? "Open, in front" : "Open") : "Not open";
        return `<div class="rowwrap" data-srv="${id}"><div class="srv">${P.dot(rec ? "reconnecting" : v.status)}<div style="min-width:0"><div class="srv-name"><span class="trunc">${esc(v.name)}</span>${v.attn > 0 && !rec ? P.badge(v.attn, v.isNew) : ""}</div><div class="srv-sub"><span>${state}</span></div></div>
          <div class="srv-act">${w.open ? `<button type="button" class="btn-xs btn-quiet" data-act="win-close" data-arg="${id}" aria-label="Close ${esc(v.name)} window">Close</button>` : ""}<button type="button" class="btn-xs btn-quiet" data-act="switch" data-arg="${id}" data-fk="open-${id}">${w.open ? "Focus" : "Open"}</button></div></div></div>`;
      }).join("")}</div>
      <button type="button" class="btn-sm btn-quiet" data-act="launch-add" data-fk="launch-add" style="justify-self:start">${P.icons.plus}Add a server</button></div>`;
  }
  function win(app, id) {
    const s = app.s;
    const u = s.ui;
    const w = u.wins[id];
    const v = s.servers[id];
    const [x, y] = POS[id] || [14, 16];
    const focus = u.focus === id;
    const rec = v.status === "reconnecting";
    return `<section class="o8-win ${focus ? "is-focus" : ""}" data-win="${id}" style="left:${x}%;top:${y}%;z-index:${w.z}" aria-label="${esc(v.name)} window">
      ${P.titleBar(app, { idle: !focus, center: true, closeAct: "win-close", closeArg: id, mid: `<span class="tb-title" style="display:flex;align-items:center;gap:var(--space-2)">${P.dot(rec ? "reconnecting" : v.status)}${esc(v.name)}${rec ? " · Reconnecting…" : ""} · ADE${v.attn > 0 && !rec ? P.badge(v.attn, v.isNew) : ""}</span>` })}
      <div class="win-body">${P.adeView(app, id)}</div></section>`;
  }
  WS.defineOption({
    id: 8,
    part: "B",
    name: "Windows",
    tradeoff: "Each server gets the OS's own window management, so you can tile or put one on another monitor, but attention is spread across windows and the launcher.",
    desktop: true,
    notes: [
      "<b>One window per server</b>, titled with the server name. The window title carries the dot and any attention badge.",
      "<b>The launcher window</b> lists connected servers. Open or Focus brings that server's window to the front, opening it if needed; Close closes only the window.",
      "<b>Add a server</b> turns the launcher into the connect screen; connecting opens the new server's window.",
      "<b>Linux with no decorations</b> has no title-bar buttons, so the launcher's Close button is the way to close a window.",
      "<b>Reconnecting</b> shows in the window title and as a card over that window; the launcher row shows it too.",
    ],
    init,
    afterInit() {},
    view(app) {
      const s = app.s;
      const u = s.ui;
      const wins = s.sessions.filter((id) => u.wins[id]?.open).map((id) => win(app, id)).join("");
      const launcher = `<section class="o8-win o8-launch ${u.focus === "launcher" ? "is-focus" : ""}" data-win="launcher" style="z-index:${u.wins.launcher?.z ?? 2}" aria-label="ADE Desktop launcher">${P.titleBar(app, { center: true, idle: u.focus !== "launcher", mid: `<span class="tb-title">ADE Desktop</span>` })}<div class="win-body">${launcherBody(app)}</div></section>`;
      return `<div class="o8-desk"><div class="o8-desk-label mono">Mock desktop</div>${wins}${launcher}</div>`;
    },
    act(act, arg, app) {
      const s = app.s;
      const u = s.ui;
      if (act === "win-close") { u.wins[arg].open = false; if (u.focus === arg) u.focus = s.sessions.find((x) => u.wins[x].open) || "launcher"; app.render(); return true; }
      if (act === "launch-add") { u.mode = "connect"; app.core("home"); app.focus("addr"); app.render(); return true; }
      if (act === "launch-back") { u.mode = "servers"; app.s.conn = null; app.render(); return true; }
      return false;
    },
    onSwitch(app, id) { openWin(app, id); },
    onConnected(app, id) { openWin(app, id); },
    onHome(app) { app.s.ui.mode = "connect"; },
    mousedown(e, app) {
      const w = e.target.closest?.("[data-win]");
      if (!w) return;
      const u = app.s.ui;
      const id = w.dataset.win;
      if (u.focus === id) return;
      u.focus = id;
      const z = ++u.top;
      (u.wins[id] ||= { open: true }).z = z;
      w.style.zIndex = z;
      app.host.querySelectorAll("[data-win]").forEach((n) => n.classList.toggle("is-focus", n === w));
      app.host.querySelectorAll(".wc-mac").forEach((n) => n.classList.toggle("is-idle", n.closest("[data-win]") !== w));
    },
    css: `
      .opt-8 { background: var(--surface-muted); }
      .opt-8 .o8-desk { position: relative; flex: 1; min-height: 0; overflow: hidden; }
      .opt-8 .o8-desk-label { position: absolute; left: var(--space-4); bottom: var(--space-3); }
      .opt-8 .o8-win { position: absolute; display: flex; flex-direction: column; width: 52%; height: 74%; overflow: hidden; border-radius: var(--radius-panel); background: var(--background); border: var(--border-width-hairline) solid var(--border-strong); box-shadow: var(--shadow-raised); }
      .opt-8 .o8-win.is-focus { box-shadow: var(--shadow-floating); }
      .opt-8[data-chrome="linux"] .o8-win { border-width: var(--border-width-thick); border-radius: var(--radius-control); }
      .opt-8[data-chrome="linux"] .o8-win.is-focus { border-color: var(--accent); }
      .opt-8 .o8-win .tb { border-radius: 0; }
      .opt-8 .o8-launch { left: 73.5%; top: 6%; width: 25%; height: 66%; }
      .opt-8 .o8-list { display: grid; gap: var(--space-4); align-content: start; padding: var(--space-4); }
      .opt-8 .o8-lhead { padding: var(--space-2) var(--space-3) 0; }
      .opt-8 .o8-launch .launch { padding: var(--space-3) var(--space-4) var(--space-6); }
      .opt-8 .o8-launch .srv { grid-template-columns: auto minmax(0, 1fr); row-gap: var(--space-2); }
      .opt-8 .o8-launch .srv-act { grid-column: 2; }
      .opt-8 .o8-launch .lede-block h1 { font-size: var(--text-lg); }
    `,
  });
})();

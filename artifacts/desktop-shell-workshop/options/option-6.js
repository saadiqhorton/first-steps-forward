/* Option 6: Server rail. A narrow left rail of monograms; Home on top; ADE fills the rest.
 * Home and + open Option 2's connect screen (WS.addressBar), the same code, inside the window. */
(function () {
  const P = WS.parts;
  const esc = WS.esc;
  const AB = () => WS.addressBar;
  const stateText = (v, connected) => (!connected ? "Disconnected. Select to reconnect." : v.status === "reconnecting" ? "Reconnecting…" : v.attn > 0 ? "An agent is waiting for you" : v.status === "offline" ? "Offline" : "Connected");
  function menu(app, id, from) {
    const s = app.s;
    const v = s.servers[id];
    const connected = s.sessions.includes(id);
    const items = [];
    if (connected) items.push(`<button type="button" class="m-mi" role="menuitem" data-act="rail-disc" data-arg="${id}" data-fk="smenu-first">Disconnect</button>`);
    if (id !== "local" && s.remembered.has(id)) items.push(`<button type="button" class="m-mi" role="menuitem" data-act="confirm-open" data-arg="forget:${id}">Forget this device</button>`);
    items.push(`<button type="button" class="m-mi" role="menuitem" data-act="confirm-open" data-arg="remove-rail:${id}" ${items.length ? "" : 'data-fk="smenu-first"'}>Remove from rail</button>`);
    return `<div class="m-menu o6-menu ${from === "bar" ? "is-bar" : ""}" role="menu" data-menu data-role="server-menu" aria-label="${esc(v.name)} menu">${items.join("")}</div>`;
  }
  WS.defineOption({
    id: 6,
    part: "B",
    name: "Server rail",
    tradeoff: "The rail scales to many servers and keeps attention dots glanceable, but monograms need hover to read and it costs a column of width.",
    notes: [
      "<b>Home and +</b> open the address-bar connect screen from Option 2, inside the window. Connecting there adds the server to the rail and switches to it.",
      "<b>Each monogram</b> switches server; the active one is outlined in amber. <b>Hover or focus</b> shows its name and state. Arrow keys move along the rail, Enter opens.",
      "<b>Status dot</b> bottom right (teal online, grey disconnected, amber pulsing reconnecting); <b>attention</b> is the amber count top right, and it clears when you answer the waiting agent.",
      "<b>Right-click a monogram</b> (or the … in the title bar, or the Menu key) for Disconnect, Forget this device and Remove from rail. The last two ask first.",
      "<b>Reconnecting</b> shows on the rail dot and as a card over that server's ADE, with Retry now.",
    ],
    init(s) { s.ui.rail = ["local", "home", "flex"]; },
    view(app) {
      const s = app.s;
      const u = s.ui;
      const homeActive = s.view === "connect";
      const sm = u.smenu;
      const rail = `<nav class="o6-rail" aria-label="Servers">
        <button type="button" class="o6-home o6-nav ${homeActive ? "is-active" : ""}" data-act="home" data-fk="home" aria-label="Home: connect screen" aria-current="${homeActive}">${P.icons.house}<span class="o6-tip" role="tooltip">Home</span></button>
        <span class="o6-sep"></span>
        ${u.rail.map((id) => {
          const v = s.servers[id];
          if (!v) return "";
          const connected = s.sessions.includes(id);
          return `<div class="o6-itemwrap"><button type="button" class="o6-item o6-nav" data-act="rail" data-arg="${id}" data-rail-id="${id}" data-fk="rail-${id}" aria-label="${esc(v.name)}: ${stateText(v, connected)}" aria-current="${s.view === id}" aria-haspopup="menu">${P.monogram(app, id, { active: s.view === id, off: !connected })}<span class="o6-tip" role="tooltip"><b>${esc(v.name)}</b><span>${stateText(v, connected)}</span></span></button>${sm && sm.id === id && sm.from === "rail" ? menu(app, id, "rail") : ""}</div>`;
        }).join("")}
        <button type="button" class="o6-item o6-nav o6-add" data-act="rail-add" data-fk="rail-add" aria-label="Add a server" ${homeActive && u.open ? 'aria-current="true"' : ""}><span class="mg">${P.icons.plus}</span><span class="o6-tip" role="tooltip">Add a server</span></button>
      </nav>`;
      const cur = s.servers[s.view];
      const body = homeActive ? AB().render(app, { compact: true, title: "Add a server", sub: "Connect another ADE. Servers you've connected stay on the rail." }) : P.adeView(app, s.view);
      const more = !homeActive && cur ? `<span style="position:relative;display:inline-flex"><button type="button" class="icon-btn is-sm" data-act="smenu" data-arg="${s.view}|bar" data-menu-trigger data-fk="bar-more" aria-haspopup="menu" aria-expanded="${!!(sm && sm.from === "bar")}" aria-label="${esc(cur.name)} menu">${P.icons.more}</button>${sm && sm.from === "bar" ? menu(app, s.view, "bar") : ""}</span>` : "";
      return `${P.titleBar(app, { center: true, mid: `<span class="tb-title">${homeActive ? "ADE Desktop" : `${esc(cur.name)} · ADE Desktop`}</span>`, end: more })}<div class="win-body o6-body">${rail}<div class="o6-main">${body}</div></div>`;
    },
    act(act, arg, app) {
      const s = app.s;
      const u = s.ui;
      if (act === "rail") {
        u.smenu = null;
        if (s.sessions.includes(arg)) return app.core("switch", arg), true;
        s.view = "connect";
        AB().reset(app);
        app.core("connect", arg);
        return true;
      }
      if (act === "rail-add") { u.smenu = null; s.view = "connect"; u.open = true; u.hl = -1; app.focus("addr"); app.render(); return true; }
      if (act === "home") { u.smenu = null; s.view = "connect"; AB().reset(app); app.render(); return true; }
      if (act === "smenu") { const [id, from] = arg.split("|"); u.smenu = u.smenu && u.smenu.id === id && u.smenu.from === from ? null : { id, from }; if (u.smenu) app.focus("smenu-first"); app.render(); return true; }
      if (act === "rail-disc") { const v = s.servers[arg]; u.smenu = null; app.core("disconnect", arg); app.toast(`Disconnected from ${v.name}. Select it on the rail to reconnect.`); app.render(); return true; }
      return AB().act(act, arg, app);
    },
    keydown(e, app) {
      const s = app.s;
      const nav = e.target.closest?.(".o6-nav");
      if (nav) {
        if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) {
          const id = nav.dataset.railId;
          if (id) { e.preventDefault(); s.ui.smenu = { id, from: "rail" }; app.focus("smenu-first"); app.render(); return true; }
        }
        if (["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) {
          e.preventDefault();
          const all = [...app.host.querySelectorAll(".o6-nav")];
          const i = all.indexOf(nav);
          const next = e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : (i + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length;
          all[next].focus();
          return true;
        }
      }
      return s.view === "connect" ? AB().keydown(e, app) : false;
    },
    contextmenu(e, app) {
      const id = e.target.closest?.("[data-rail-id]")?.dataset.railId;
      if (!id) return false;
      app.s.ui.smenu = { id, from: "rail" };
      app.focus("smenu-first");
      return true;
    },
    onInput: (n, v, app) => AB().onInput(n, v, app),
    focusin: (e, app) => app.s.view === "connect" && AB().focusin(e, app),
    dismiss(app, e) {
      let changed = false;
      if (app.s.ui.smenu) { app.s.ui.smenu = null; changed = true; }
      return AB().dismiss(app, e) || changed;
    },
    escape(app) {
      const sm = app.s.ui.smenu;
      if (sm) { app.s.ui.smenu = null; app.focus(sm.from === "bar" ? "bar-more" : `rail-${sm.id}`); return true; }
      return AB().escape(app);
    },
    onConnected(app, id) {
      const u = app.s.ui;
      if (!u.rail.includes(id)) u.rail.push(id);
      u.smenu = null;
      AB().reset(app);
    },
    onSwitch(app) { app.s.ui.smenu = null; AB().reset(app); },
    onDisconnect() {},
    css: WS.addressBar.css + `
      .opt-6 .o6-body { flex-direction: row; }
      .opt-6 .o6-main { flex: 1; min-width: 0; display: flex; flex-direction: column; }
      .opt-6 .o6-rail { display: flex; flex-direction: column; align-items: center; gap: var(--space-3); flex: none; width: var(--space-16); padding: var(--space-3) 0; background: var(--surface-muted); border-right: var(--border-width-hairline) solid var(--border); z-index: var(--z-raised); overflow: visible; }
      .opt-6 .o6-itemwrap { position: relative; }
      .opt-6 .o6-home, .opt-6 .o6-item { position: relative; display: grid; place-items: center; width: var(--space-10); height: var(--space-10); border-radius: var(--radius-lg); }
      .opt-6 .o6-home { color: var(--text-secondary); }
      .opt-6 .o6-home:hover { background: color-mix(in oklab, var(--foreground) 8%, transparent); color: var(--foreground); }
      .opt-6 .o6-home.is-active { background: var(--background); color: var(--foreground); box-shadow: inset 0 0 0 var(--border-width-thick) var(--accent); }
      .opt-6 .o6-sep { width: var(--space-6); height: var(--border-width-hairline); background: var(--border-strong); }
      .opt-6 .o6-item .mg { background: var(--surface); }
      .opt-6 .o6-item .mg.is-active { background: var(--background); }
      .opt-6 .o6-item .mg.is-off { opacity: var(--opacity-disabled); }
      .opt-6 .o6-item:hover .mg:not(.is-active) { background: var(--background); }
      .opt-6 .o6-add .mg { background: transparent; color: var(--text-muted); box-shadow: inset 0 0 0 var(--border-width-hairline) var(--border-strong); }
      .opt-6 .o6-tip { position: absolute; left: calc(100% + var(--space-2)); top: 50%; transform: translateY(-50%); z-index: var(--z-dropdown); display: none; gap: var(--space-1); white-space: nowrap; padding: var(--space-1) var(--space-2); border-radius: var(--radius-sm); background: var(--deck); color: var(--deck-foreground); font-size: var(--text-xs); line-height: 1.35; pointer-events: none; }
      .opt-6 .o6-tip b { display: block; font-weight: var(--font-weight-medium); }
      .opt-6 .o6-tip span { display: block; opacity: 0.8; }
      .opt-6 .o6-home:hover .o6-tip, .opt-6 .o6-item:hover .o6-tip, .opt-6 .o6-home:focus-visible .o6-tip, .opt-6 .o6-item:focus-visible .o6-tip { display: block; }
      .opt-6 .o6-menu { left: calc(100% + var(--space-2)); top: 0; min-width: 12rem; }
      .opt-6 .o6-menu.is-bar { left: auto; right: 0; top: calc(100% + var(--space-1)); }
    `,
  });
})();

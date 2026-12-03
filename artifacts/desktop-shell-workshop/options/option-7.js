/* Option 7: Switcher. One server at a time. A pill in the title bar opens a quick-switch menu (also Ctrl+K). */
(function () {
  const P = WS.parts;
  const esc = WS.esc;
  const close = (app, focusPill) => {
    app.s.ui.menu = false; app.s.ui.q = ""; app.s.ui.hl = 0;
    if (focusPill) app.focus("pill");
  };
  const open = (app) => { app.s.ui.menu = true; app.s.ui.q = ""; app.s.ui.hl = 0; app.focus("q"); };
  WS.defineOption({
    id: 7,
    part: "B",
    name: "Switcher",
    tradeoff: "The window stays calm and ADE gets all the width, but other servers are out of sight until you open the menu, so attention relies on one small badge.",
    notes: [
      "<b>The pill</b> in the title bar names the current server and carries an amber count when an agent is waiting on another one.",
      "<b>Click the pill or press Ctrl+K</b> for the quick-switch menu. Type to filter, arrows to move, Enter to switch, Esc to close and return to the pill.",
      "<b>Each menu row</b> shows state: &ldquo;An agent is waiting for you&rdquo; with a badge, &ldquo;Reconnecting…&rdquo;, or its address.",
      "<b>Add a server…</b> is the last row and opens the connect screen.",
      "<b>Reconnecting</b> shows on the pill dot and as a card over that server's ADE.",
    ],
    thumb(s) { s.ui = { menu: true, hl: 1, q: "" }; },
    view(app) {
      const s = app.s;
      const body = s.view === "connect" ? P.launcher(app, { compact: true, title: "Add a server", sub: "Connect another ADE. Servers you've connected stay in the switcher." }) : P.adeView(app, s.view);
      const mid = `<div style="position:relative">${P.pill(app)}${s.ui.menu ? P.quickMenu(app) : ""}</div>`;
      return `${P.titleBar(app, { start: mid, end: `<span class="note" style="display:flex;align-items:center;gap:var(--space-1)"><kbd>Ctrl</kbd><kbd>K</kbd></span>` })}<div class="win-body">${body}</div>`;
    },
    act(act, arg, app) {
      const s = app.s;
      if (act === "menu-toggle") { s.ui.menu ? close(app, true) : open(app); app.render(); return true; }
      if (act === "menu-add") { close(app); app.core("home"); return true; }
      if (act === "menu-pick") {
        const items = P.quickItems(app);
        const hl = Math.min(s.ui.hl || 0, items.length);
        if (hl === items.length) { close(app); app.core("home"); return true; }
        const v = items[hl];
        if (v) { close(app); app.core("switch", v.id); }
        return true;
      }
      return false;
    },
    onSwitch(app) { close(app); },
    onInput(name, val, app) {
      if (name === "q") { app.s.ui.q = val; app.s.ui.hl = 0; app.render(); }
    },
    keydown(e, app) {
      const s = app.s;
      if (!s.ui.menu) return false;
      const n = P.quickItems(app).length + 1;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        s.ui.hl = ((s.ui.hl || 0) + (e.key === "ArrowDown" ? 1 : -1) + n) % n;
        app.render();
        return true;
      }
      return false;
    },
    hotkey(e, app) {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "k") return false;
      const s = app.s;
      if (s.ui.menu) close(app, true); else open(app);
      return true;
    },
    dismiss(app) { if (!app.s.ui.menu) return false; close(app); return true; },
    escape(app) { if (!app.s.ui.menu) return false; close(app, true); return true; },
    css: `
      .opt-7 .tb-start { flex: 1; }
    `,
  });
})();

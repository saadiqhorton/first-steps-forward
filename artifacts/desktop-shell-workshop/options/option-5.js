/* Option 5: Server tabs. A tab strip in the title bar, one tab per server. */
(function () {
  const P = WS.parts;
  const esc = WS.esc;
  const PAL = { local: "pal-amber", home: "pal-teal", flex: "pal-amber-deep", studio: "pal-teal-deep" };
  // Server tabs reuse the TopBar project-tab recipe (.ptab + .pmono) and the RightPaneTabs close button.
  function tabs(app) {
    const s = app.s;
    const items = s.sessions.map((id) => {
      const v = s.servers[id];
      const active = s.view === id;
      const rec = v.status === "reconnecting";
      const attn = v.attn > 0 && !rec;
      const glyph = id === "local" ? P.icons.monitor : esc(v.name.charAt(0).toUpperCase());
      return `<div class="o5-tab" data-srv="${id}"><button type="button" class="ptab ${active ? "is-active" : ""}" role="tab" aria-selected="${active}" data-act="switch" data-arg="${id}" data-fk="tab-${id}" title="${esc(v.name)}${rec ? " — reconnecting" : attn ? " — an agent is waiting for you" : ""}"><span class="pmono ${PAL[id] || "pal-ink"}" aria-hidden="true">${glyph}</span><span class="trunc" style="max-width:18ch">${esc(v.name)}</span>${rec ? '<span class="note">Reconnecting…</span>' : ""}${rec ? '<span class="m-dot" data-s="reconnecting" aria-hidden="true"></span>' : ""}${attn ? P.badge(v.attn, v.isNew) : ""}</button><button type="button" class="o5-x" data-act="disconnect" data-arg="${id}" aria-label="Close ${esc(v.name)} tab" tabindex="-1">${P.icons.x}</button></div>`;
    });
    const connectTab = s.view === "connect" ? `<button type="button" class="ptab is-active" role="tab" aria-selected="true" data-act="noop">New server</button>` : "";
    return `<div class="o5-strip" role="tablist" aria-label="Servers">${items.join("")}${connectTab}<button type="button" class="icon-btn" data-act="home" data-fk="add" aria-label="Add a server">${P.icons.plus}</button></div>`;
  }
  WS.defineOption({
    id: 5,
    part: "B",
    name: "Server tabs",
    tradeoff: "Every server and its state is visible at once, like browser tabs, but names compete for room in the title bar as the count grows.",
    notes: [
      "<b>One tab per server</b> in the title bar. The active tab joins the ADE below it; the tab's dot is the connection state.",
      "<b>Attention</b> is an amber count badge on the tab, so a waiting agent on home-server shows while you work elsewhere.",
      "<b>Plus</b> opens the connect screen in a New server tab; connecting there adds the server as a tab and switches to it.",
      "<b>Reconnecting</b> shows on the tab (pulsing dot and the words) and as a card over that server's ADE; other tabs stay usable.",
      "<b>Close</b> on a tab disconnects from that server only.",
    ],
    view(app) {
      const s = app.s;
      const body = s.view === "connect" ? WS.parts.launcher(app, { compact: true, title: "Add a server", sub: "Connect another ADE. Servers you've connected stay in their tabs." }) : P.adeView(app, s.view);
      return `${P.titleBar(app, { mid: tabs(app) })}<div class="win-body">${body}</div>`;
    },
    css: `
      .opt-5 .o5-strip { display: flex; align-items: center; gap: var(--space-1); min-width: 0; overflow: hidden; }
      .opt-5 .o5-tab { display: flex; align-items: center; min-width: 0; flex: none; }
      .opt-5 .o5-tab .ptab { padding-right: var(--space-1); }
      .opt-5 .o5-x { display: grid; place-items: center; flex: none; width: var(--space-5); height: var(--space-5); margin-inline: calc(var(--space-1) * -0.5) var(--space-1); border-radius: var(--radius-xs); color: var(--text-muted); transition: background-color var(--duration-fast) var(--ease-standard), color var(--duration-fast) var(--ease-standard); }
      .opt-5 .o5-x:hover { background: color-mix(in oklab, var(--foreground) 4%, transparent); color: var(--foreground); }
      .opt-5 .o5-x svg { width: 0.875rem; height: 0.875rem; }
    `,
  });
})();

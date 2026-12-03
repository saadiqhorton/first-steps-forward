/* Option 2: Address bar. A large input; focusing it opens grouped suggestions.
 * The screen lives in WS.addressBar so Option 6 (Server rail) hosts the same code. */
(function () {
  const P = WS.parts;
  const esc = WS.esc;
  const RANK = { "Just now": 0, Today: 1, Yesterday: 2, "2 days ago": 3, "Last week": 4, "Not used yet": 5 };
  const isOpen = (app, id) => app.opt.part === "B" && app.s.sessions.includes(id);
  const titles = { local: "This computer", network: "On your network", tailscale: "On Tailscale", saved: "Saved" };

  function groups(app) {
    const s = app.s;
    const q = (s.addr.text || "").trim().toLowerCase();
    const all = Object.values(s.servers).filter((v) => v.group !== "typed");
    const match = (v) => !q || v.name.toLowerCase().includes(q) || v.addr.toLowerCase().includes(q);
    const g = ["local", "network", "tailscale", "saved"].map((k) => ({ key: k, title: titles[k], items: all.filter((v) => v.group === k && match(v)) })).filter((x) => x.items.length);
    const flat = [];
    if (q) flat.push({ typed: true, text: s.addr.text.trim() });
    for (const x of g) for (const v of x.items) flat.push({ id: v.id });
    return { g, flat };
  }
  // One real button per row or tile: Start ADE, Connect, Open or Retry. ADE Button variant="ghost":
  // reads as text at rest, pointer + highlight on hover (src/components/arc/button/button.module.css).
  function actionButton(app, v, primary, act, size) {
    const c = app.s.conn;
    const sz = size === "sm" ? "btn-sm" : "btn-xs";
    const fk = `${act}-btn-${v.id}`;
    const tab = act === "sg" ? ' tabindex="-1"' : ""; // suggestions are driven by the arrow keys
    if (c && c.id === v.id) return `<button type="button" class="${sz} btn-ghost" disabled${tab}>${c.step === "password" ? "Needs password" : "Connecting…"}</button>`;
    if (v.id === "local" && v.status === "starting") return `<button type="button" class="${sz} btn-ghost" disabled${tab}>Starting…</button>`;
    if (v.status === "checking") return `<button type="button" class="${sz} btn-ghost" disabled${tab}>Checking…</button>`;
    const start = v.id === "local" && v.status === "stopped";
    const label = isOpen(app, v.id) ? "Open" : v.status === "offline" ? "Retry" : start ? "Start ADE" : "Connect";
    const icon = v.status === "offline" && !isOpen(app, v.id) ? P.icons.refresh : "";
    return `<button type="button" class="${sz} btn-ghost" data-act="${act}" data-arg="${v.id}" data-fk="${fk}"${tab}>${icon}${label}</button>`;
  }
  function suggestion(app, v, i, hl) {
    const sub = [esc(v.addr), `ADE ${v.ver}`];
    if (v.id === "local") sub.push(P.statusLabel(v));
    else if (v.status === "offline") sub.push("Offline");
    else if (v.agents > 0) sub.push(P.agentsLabel(v));
    const c = app.s.conn;
    const busy = (c && c.id === v.id) || v.status === "checking" || (v.id === "local" && v.status === "starting");
    return `<div class="m-mi ${i === hl ? "is-hl" : ""}" role="option" ${busy ? 'aria-disabled="true"' : ""} aria-selected="${i === hl}" data-act="sg" data-arg="${v.id}" data-sg="${i}">${P.dot(v.status)}<span class="grow"><span class="trunc">${esc(v.name)}</span><span class="sub" style="display:block;font-size:var(--text-xs);color:var(--text-muted)">${sub.join(" · ")}</span></span>${actionButton(app, v, i === hl, "sg", "xs")}</div>`;
  }
  function dropdown(app) {
    const s = app.s;
    const { g, flat } = groups(app);
    const hl = s.ui.hl ?? -1;
    let i = 0;
    const typed = flat[0]?.typed ? `<div class="m-mi ${hl === 0 ? "is-hl" : ""}" role="option" aria-selected="${hl === 0}" data-act="addr-submit" data-sg="0"><span class="grow">Connect to <b>${esc(flat[0].text)}</b></span><kbd>Enter</kbd><button type="button" class="btn-xs btn-ghost" data-act="addr-submit" tabindex="-1">Connect</button></div>` : "";
    if (typed) i = 1;
    const body = g.map((x) => `<div class="m-mh">${x.title}</div>${x.items.map((v) => suggestion(app, v, i++, hl)).join("")}`).join("");
    return `<div class="m-menu ab-drop" role="listbox" id="ab-list" data-menu data-role="suggestions" aria-label="Servers">${typed}${body || (typed ? "" : '<div class="m-mh">Nothing matches.</div>')}</div>`;
  }
  function tile(app, v) {
    const s = app.s;
    const c = s.conn;
    const open = isOpen(app, v.id);
    const note = c && c.id === v.id ? (c.step === "password" ? "Needs password" : "Connecting…") : v.status === "offline" ? v.note || "Offline" : open ? "Connected" : v.lastUsed;
    const manage = v.id !== "local" && (s.remembered.has(v.id) || v.group === "saved");
    const menu = s.ui.tmenu === v.id ? `<div class="m-menu ab-menu" role="menu" data-menu aria-label="Manage ${esc(v.name)}">${s.remembered.has(v.id) ? `<button type="button" class="m-mi" role="menuitem" data-act="confirm-open" data-arg="forget:${v.id}">Forget this device</button>` : ""}${v.group === "saved" ? `<button type="button" class="m-mi" role="menuitem" data-act="confirm-open" data-arg="remove-saved:${v.id}">Remove from saved</button>` : ""}</div>` : "";
    // the tile body and its action are siblings, so no button sits inside another
    return `<div class="ab-tilewrap ${manage ? "has-more" : ""}" data-srv="${v.id}"><button type="button" class="ab-tile" data-act="tile" data-arg="${v.id}" data-fk="tile-${v.id}" ${c && c.id === v.id ? "disabled" : ""}>${P.dot(v.status)}<span style="min-width:0;flex:1"><span class="trunc" style="display:block;font-weight:var(--font-weight-medium)">${esc(v.name)}</span><span class="note trunc" style="display:block">${esc(note)}</span></span></button><span class="ab-tact">${actionButton(app, v, false, "tile", "sm")}${manage ? `<button type="button" class="icon-btn is-sm" data-act="tmenu" data-arg="${v.id}" data-menu-trigger data-fk="more-${v.id}" aria-haspopup="menu" aria-expanded="${s.ui.tmenu === v.id}" aria-label="Manage ${esc(v.name)}">${P.icons.more}</button>` : ""}</span>${menu}</div>`;
  }
  function go(app, id, via) {
    const s = app.s;
    const v = s.servers[id];
    if (isOpen(app, id)) return app.core("switch", id);
    if (via === "sg" && id === "local" && v.status === "stopped") { app.core("start-local"); s.ui.open = true; return; }
    app.core(v.status === "offline" ? "retry" : "connect", id);
  }

  const AB = (WS.addressBar = {
    render(app, o = {}) {
      const s = app.s;
      const c = s.conn;
      const showForm = c && (c.step === "password" || c.viaPw);
      const open = s.ui.open && !showForm;
      const tiles = Object.values(s.servers).filter((v) => v.id !== "local" && v.group !== "typed").sort((a, b) => (RANK[a.lastUsed] ?? 9) - (RANK[b.lastUsed] ?? 9)).slice(0, 6);
      return `<div class="screen" data-keep-scroll="ab"><div class="ab-wrap ${o.compact ? "is-compact" : ""}">
        <div class="lede-block"><h1>${esc(o.title || "Where to?")}</h1><p>${esc(o.sub || "Type an address, or pick from what ADE found.")}</p></div>
        <div class="ab-bar">
          <span class="ab-ico">${P.icons.search}</span>
          <input class="input is-lg" type="text" data-fk="addr" data-input="addr" data-enter="addr-enter" value="${esc(s.addr.text)}" role="combobox" aria-expanded="${open}" aria-controls="ab-list" aria-label="Server address or name" placeholder="Address, host:port, https URL, or a server name" autocomplete="off" spellcheck="false" ${s.addr.busy ? "readonly" : ""} ${s.addr.error ? 'aria-invalid="true"' : ""}>
          ${open ? dropdown(app) : ""}
        </div>
        ${P.addrMsg(app)}
        ${showForm ? `<div class="panel" data-role="pw-card">${P.passwordForm(app)}</div>` : ""}
        <section aria-label="This computer"><div class="group-head"><h2>This computer</h2></div><div class="panel">${P.row(app, "local", { inlineForm: false, primary: true })}</div></section>
        <section aria-label="Recent servers"><div class="group-head"><h2>Recent</h2><span>${tiles.length} servers</span></div><div class="ab-tiles">${tiles.map((v) => tile(app, v)).join("")}</div></section>
      </div></div>`;
    },
    keydown(e, app) {
      const s = app.s;
      if (!e.target.matches?.('[data-fk="addr"]')) return false;
      const { flat } = groups(app);
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        s.ui.open = true;
        const n = flat.length;
        const cur = s.ui.hl ?? -1;
        s.ui.hl = n ? (cur + (e.key === "ArrowDown" ? 1 : -1) + n) % n : -1;
        app.render();
        return true;
      }
      return false;
    },
    onInput(name, val, app) {
      if (name === "addr") { app.s.ui.open = true; app.s.ui.hl = -1; app.render(); }
    },
    focusin(e, app) {
      if (e.target.matches?.('[data-fk="addr"]') && !app.s.ui.open && !app.s.conn) { app.s.ui.open = true; return true; }
      return false;
    },
    act(act, arg, app) {
      const s = app.s;
      if (act === "addr-enter") {
        const { flat } = groups(app);
        const pick = flat[s.ui.hl ?? -1];
        s.ui.open = false;
        if (pick && !pick.typed) { s.ui.hl = -1; go(app, pick.id, "enter"); return true; }
        app.core("addr-submit");
        return true;
      }
      if (act === "sg") { s.ui.hl = -1; const keep = arg === "local" && s.servers.local.status === "stopped"; if (!keep) s.ui.open = false; go(app, arg, "sg"); return true; }
      if (act === "tile") { s.ui.tmenu = null; go(app, arg, "tile"); return true; }
      if (act === "tmenu") { s.ui.tmenu = s.ui.tmenu === arg ? null : arg; app.render(); return true; }
      if (act === "addr-submit") { s.ui.open = false; app.core("addr-submit"); return true; }
      return false;
    },
    dismiss(app, e) {
      const s = app.s;
      let changed = false;
      if (s.ui.tmenu) { s.ui.tmenu = null; changed = true; }
      if (s.ui.open && !e.target.closest(".ab-bar")) { s.ui.open = false; s.ui.hl = -1; changed = true; }
      return changed;
    },
    escape(app) {
      const s = app.s;
      if (s.ui.tmenu) { s.ui.tmenu = null; return true; }
      if (s.ui.open) { s.ui.open = false; s.ui.hl = -1; return true; }
      return false;
    },
    reset(app) { Object.assign(app.s.ui, { open: false, hl: -1, tmenu: null }); },
    css: `
      .mock .ab-wrap { width: min(100%, 46rem); margin: 0 auto; padding: calc(var(--space-16) * 1.25) var(--space-4) var(--space-12); display: grid; gap: var(--space-5); align-content: start; }
      .mock .ab-wrap.is-compact { padding-top: var(--space-10); }
      .mock .ab-wrap .lede-block { text-align: center; }
      .mock .ab-wrap .lede-block h1 { font-size: var(--text-2xl); }
      .mock .ab-bar { position: relative; }
      .mock .ab-bar .input { padding-left: var(--space-12); box-shadow: var(--shadow-resting); }
      .mock .ab-ico { position: absolute; left: var(--space-4); top: 0; height: var(--control-height-lg); display: grid; place-items: center; color: var(--text-muted); pointer-events: none; }
      .mock .ab-drop { top: calc(100% + var(--space-2)); left: 0; right: 0; padding: var(--space-2); max-height: 26rem; overflow: auto; }
      .mock .ab-wrap .addr-msg { justify-content: center; }
      .mock .ab-tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(20rem, 1fr)); gap: var(--space-3); }
      .mock .ab-tilewrap { position: relative; display: flex; }
      .mock .ab-tile { display: flex; align-items: center; gap: var(--space-3); flex: 1; min-width: 0; min-height: 3.25rem; padding: var(--space-2) var(--space-3); padding-right: 10rem; border-radius: var(--radius-panel); background: var(--surface); border: var(--border-width-hairline) solid var(--border); transition: background-color var(--duration-fast) var(--ease-standard); }
      .mock .ab-tile:hover { background: var(--surface-muted); }
      .mock .ab-tact { position: absolute; right: var(--space-2); top: 50%; transform: translateY(-50%); display: flex; align-items: center; gap: var(--space-1); }
      .mock .ab-drop .m-mi .btn-xs { margin-left: var(--space-2); }
      .mock .ab-menu { right: 0; top: calc(50% + 1.25rem); min-width: 12rem; }
    `,
  });

  WS.defineOption({
    id: 2,
    part: "A",
    name: "Address bar",
    tradeoff: "Fastest for someone who knows where they're going, and the screen stays almost empty, but nothing is discoverable until you focus the field.",
    notes: [
      "<b>Focus the field</b> (click or Tab) to open grouped suggestions: This computer, On your network, On Tailscale, Saved. Typing filters them.",
      "<b>Arrow keys</b> move through the list, <b>Enter</b> connects the highlighted row or the typed address, <b>Esc</b> closes it.",
      "<b>The first row while typing</b> is always &ldquo;Connect to…&rdquo;, so an IP or https URL needs no special mode.",
      "<b>This computer</b> keeps Start ADE, Stop and Connect in view; <b>recent tiles</b> are the shortcut for servers you used last.",
      "<b>The … on a tile</b> forgets a remembered device or removes a saved server, each with an in-page confirm.",
      "<b>Password step</b> replaces the list with a card under the bar, with show/hide, Remember this device, Cancel and Connect.",
    ],
    thumb(s) { s.ui.open = true; s.servers.local.status = "running"; },
    connect: (app) => AB.render(app),
    keydown: AB.keydown,
    onInput: AB.onInput,
    focusin: AB.focusin,
    act: AB.act,
    dismiss: AB.dismiss,
    escape: AB.escape,
    onConnected: AB.reset,
    onBack: AB.reset,
    css: AB.css,
  });
})();

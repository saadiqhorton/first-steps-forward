/* ADE Desktop shell workshop: sample data, the shared connect/session engine,
 * shared mock parts, and the comparison shell. Options live in options/*.js and
 * call WS.defineOption().
 *
 * Everything here is a local simulation. No control reaches ADE, a network,
 * a keychain or the file system.
 */
(function () {
  "use strict";

  // Real lucide paths (generated into icons.js from lucide-react, the package ADE uses), 1.5 stroke.
  const lucide = (name) =>
    `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${window.LUCIDE[name]
      .map(([tag, attrs]) => `<${tag} ${Object.entries(attrs).map(([k, v]) => `${k}="${v}"`).join(" ")}/>`)
      .join("")}</svg>`;
  const icons = {};
  for (const [k, n] of Object.entries({ plus: "plus", x: "x", minus: "minus", square: "square", chevronDown: "chevron-down", arrowLeft: "arrow-left", search: "search", loader: "loader-circle", lock: "lock", check: "check", refresh: "rotate-cw", inbox: "inbox", chat: "message-circle", house: "house", monitor: "monitor", server: "server", settings: "settings", sun: "sun", moon: "moon", activity: "activity", diff: "file-diff", globe: "globe", terminal: "square-terminal", branch: "git-branch", at: "at-sign", paperclip: "paperclip", arrowUp: "arrow-up", panelRight: "panel-right", panelBottom: "panel-bottom", eye: "eye", eyeOff: "eye-off", more: "ellipsis" })) icons[k] = lucide(n);
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const rich = (s) => esc(s).replace(/`([^`]+)`/g, "<code>$1</code>");

  /* ------------------------------------------------------------------ */
  /* Sample data, identical for every option                             */
  /* ------------------------------------------------------------------ */
  const APP_VER = "0.1.17";
  const PASSWORD = "harbor";
  const DATA = {
    local: { id: "local", name: "This computer", addr: "localhost:3100", ver: "0.1.17", group: "local", agents: 0, lastUsed: "Today" },
    home: { id: "home", name: "home-server", addr: "192.168.1.40:3100", ver: "0.1.17", group: "network", agents: 2, lastUsed: "Yesterday" },
    flex: { id: "flex", name: "FLEXTOP", addr: "192.168.1.52:3100", ver: "0.1.16", group: "network", agents: 0, lastUsed: "Not used yet" },
    studio: { id: "studio", name: "studio-mac", addr: "studio-mac.tail-net.ts.net", ver: "0.1.17", group: "tailscale", agents: 0, lastUsed: "Last week" },
    work: { id: "work", name: "work-vm", addr: "10.0.0.12:3100", ver: "0.1.17", group: "saved", agents: 0, lastUsed: "2 days ago", offline: true },
  };
  const GROUPS = [
    { key: "local", title: "This computer" },
    { key: "network", title: "On your network" },
    { key: "tailscale", title: "On Tailscale" },
    { key: "saved", title: "Saved" },
  ];
  // The server's own ADE web UI, simplified from the live shell. Each server differs so switching is visible.
  const ADE = {
    local: { projects: [["first-steps-forward", 0], ["ade-notes", 1]], luna: "working", agent: ["OpenAI Codex", "Codex"], started: "12m ago", branch: "main",
      convs: [["Fix terminal poll on rail collapse", "Codex", "Dec 1", "working"], ["Tidy adapter tests", "Claude", "Nov 30", "ready"], ["Update the README", "Pi", "Nov 28", "complete"]],
      crit: "The poll stops when the right rail collapses.", reply: ["It was never cleared when the rail collapsed. I added a cleanup to the effect and a regression test.", "Typecheck and lint pass. Running the tests now."],
      activity: ["Read src/components/ade/HostTerminalPane.tsx", "Edited shouldPollTerminal.mjs", "Ran npm run typecheck"] },
    home: { projects: [["media-stack", 1], ["backups", 2]], agent: ["Claude Code", "Claude"], started: "41m ago", branch: "main",
      convs: [["Clear unused Docker images", "Claude", "Dec 2", "working"], ["Rotate nightly backups", "Codex", "Dec 1", "ready"], ["Renew TLS certificates", "Pi", "Nov 27", "complete"]],
      crit: "Free at least 3 GB without touching running containers.", reply: ["I found 14 unused images, about 3.2 GB."],
      ask: { q: "Run `docker image prune -a` on home-server?", yes: "Approve", no: "Not now" }, done: "Approved. Removing 14 images.",
      activity: ["Ran docker images --filter dangling=false", "Listed 14 unused images (3.2 GB)", "Waiting for your approval"] },
    flex: { projects: [["windows-port", 3], ["installer", 0]], agent: ["OpenAI Codex", "Codex"], started: "2h ago", branch: "win-paths",
      convs: [["Fix path separators in the installer", "Codex", "Dec 2", "working"], ["Smoke test the NSIS build", "Claude", "Dec 1", "ready"], ["Document Windows setup", "Pi", "Nov 29", "complete"]],
      crit: "The installer builds from a path with spaces.", reply: ["Paths now go through one helper. The rebuild needs a clean output folder."],
      ask: { q: "Delete the stale folder `dist\\win-unpacked`?", yes: "Approve", no: "Not now" }, done: "Approved. Cleaning the folder.",
      activity: ["Edited scripts/pack.mjs", "Ran node --test scripts", "Rebuild needs a clean dist folder"] },
    studio: { projects: [["design-system", 4]], agent: ["Claude Code", "Claude"], started: "1d ago", branch: "tokens",
      convs: [["Audit spacing tokens", "Claude", "Nov 29", "working"], ["Rename colour roles", "Codex", "Nov 26", "ready"], ["Export the icon set", "Pi", "Nov 20", "complete"]],
      crit: "No component uses raw pixel spacing.", reply: ["Found 6 components with raw pixel values. Listing them now."],
      activity: ["Searched src/components for px values", "Listed 6 components", "Drafting the token map"] },
    work: { projects: [["ops-scripts", 5]], agent: ["Pi", "Pi"], started: "3d ago", branch: "main",
      convs: [["Prune old build caches", "Pi", "Nov 30", "ready"], ["Document the deploy script", "Claude", "Nov 22", "complete"], ["Rotate access keys", "Codex", "Nov 18", "complete"]],
      crit: "Caches under 30 days are kept.", reply: ["Older caches are removed. Newer ones are untouched."],
      activity: ["Listed 212 cache directories", "Removed 87 older than 30 days", "Left 125 in place"] },
    typed: { projects: [["sample-project", 0]], agent: ["OpenAI Codex", "Codex"], started: "just now", branch: "main",
      convs: [["Set up the project", "Codex", "Dec 2", "ready"], ["Review the first plan", "Claude", "Dec 2", "complete"], ["Try a small change", "Pi", "Dec 2", "complete"]],
      crit: "The project builds.", reply: ["It is a small sample project. Nothing is running yet."],
      activity: ["Opened the project", "Read package.json", "No tasks running"] },
  };

  const registry = new Map();
  const ordered = () => [...registry.values()].sort((a, b) => a.id - b.id);
  const WS = (window.WS = { defineOption: (o) => registry.set(o.id, o), parts: {}, icons, esc, rich, DATA, APP_VER, PASSWORD, start: null });
  const P = WS.parts;
  P.icons = icons;
  P.esc = esc;
  P.rich = rich;

  /* ------------------------------------------------------------------ */
  /* Small helpers over state                                            */
  /* ------------------------------------------------------------------ */
  const statusLabel = (v) => ({ stopped: "Not running", starting: "Starting…", running: "Running", online: "Online", offline: "Offline", checking: "Checking…", reconnecting: "Reconnecting…" })[v.status] || v.status;
  const agentsLabel = (v) => (v.status === "offline" || v.status === "stopped" || v.status === "starting" ? "None" : v.agents > 0 ? `${v.agents} agent${v.agents > 1 ? "s" : ""} running` : "Idle");
  const behind = (v) => v.ver !== APP_VER;
  const live = (s) => Object.values(s.servers);
  const isUp = (v) => v.status === "running" || v.status === "online";
  const initial = (v) => (v.id === "local" ? "" : v.name.charAt(0).toUpperCase());
  P.statusLabel = statusLabel;
  P.agentsLabel = agentsLabel;
  P.byId = (app, id) => app.s.servers[id];

  /* ------------------------------------------------------------------ */
  /* Shared parts                                                        */
  /* ------------------------------------------------------------------ */
  P.dot = (st, extra = "") => `<span class="m-dot ${extra}" data-s="${st}" aria-hidden="true"></span>`;
  P.badge = (n, isNew) => `<span class="m-badge ${isNew ? "is-new" : ""}" aria-label="${n} waiting for you">${n}</span>`;
  P.needsTag = () => P.sp("needs", "Needs you");

  P.titleBar = function (app, o = {}) {
    const chrome = app.s.chrome;
    const close = o.closeAct ? `data-act="${o.closeAct}" data-arg="${o.closeArg || ""}"` : 'data-act="wc" data-arg="close"';
    const mac = chrome === "mac" ? `<div class="wc-mac ${o.idle ? "is-idle" : ""}"><button type="button" data-w="close" ${close} aria-label="Close window (mock)" tabindex="-1"></button><button type="button" data-w="min" data-act="wc" data-arg="min" aria-label="Minimise (mock)" tabindex="-1"></button><button type="button" data-w="max" data-act="wc" data-arg="max" aria-label="Zoom (mock)" tabindex="-1"></button></div>` : "";
    const win = chrome === "win" ? `<div class="wc-win"><button type="button" data-w="min" data-act="wc" data-arg="min" aria-label="Minimise (mock)" tabindex="-1">${icons.minus}</button><button type="button" data-w="max" data-act="wc" data-arg="max" aria-label="Maximise (mock)" tabindex="-1">${icons.square}</button><button type="button" data-w="close" ${close} aria-label="Close window (mock)" tabindex="-1">${icons.x}</button></div>` : "";
    return `<div class="tb" data-chrome-bar="${chrome}">${mac}<div class="tb-start">${o.start || ""}</div><div class="tb-mid ${o.center ? "is-center" : ""}">${o.mid || ""}</div><div class="tb-end">${o.end || ""}</div>${win}</div>`;
  };

  // ADE StatusPill recipe (src/components/ade/StatusPill.tsx): dot + label, text-xs font-medium.
  const PILL = { working: ["c-teal", "pulse"], ok: ["c-teal", ""], ready: ["c-teal-deep", ""], complete: ["c-dim", "teal"], stopped: ["c-dim", "dim"], needs: ["c-amber", "amber"], recon: ["c-amber", "amber pulse"], blocked: ["c-danger", "danger"] };
  P.sp = (kind, label, size = "sm") => {
    const [c, d] = PILL[kind];
    const dot = d.includes("amber") ? "bg-amber" : d.includes("dim") ? "bg-dim" : d.includes("danger") ? "bg-danger" : "bg-teal";
    return `<span class="sp ${c} ${size === "md" ? "is-md" : ""}" role="status"><i class="${dot} ${d.includes("pulse") || kind === "working" ? "pulse" : ""}" aria-hidden="true"></i>${esc(label)}</span>`;
  };
  P.srvStatus = function (app, v, size) {
    const s = app.s;
    if (app.opt.part === "B" && s.sessions.includes(v.id) && v.attn > 0 && v.status !== "reconnecting") return P.sp("needs", "Needs you", size);
    const map = { stopped: ["stopped", "Not running"], starting: ["working", "Starting…"], running: ["ok", "Running"], online: ["ok", "Online"], offline: ["stopped", "Offline"], checking: ["working", "Checking…"], reconnecting: ["recon", "Reconnecting…"] }[v.status];
    return P.sp(map[0], map[1], size);
  };

  // The server's own ADE web UI: top bar, section tabs, conversations rail, session, right pane.
  const PALETTE = ["pal-amber", "pal-teal", "pal-ink", "pal-amber-deep", "pal-teal-deep", "pal-danger"];
  const ALT = [["Review open issues", "Claude", "Nov 29", "ready"], ["Update the changelog", "Pi", "Nov 25", "complete"]];
  const MODELS = ["OpenAI Codex", "Claude Code", "Pi"];
  const PLACEHOLDER = {
    files: { h: "Files", rows: ["src/components/ade/TopBar.tsx", "src/components/ade/Shell.tsx", "src/styles.css", "package.json"], note: "Project files open in the editor here." },
    workflows: { h: "Workflows", rows: ["Design Workshop", "Explain this codebase", "Plan the next feature"], note: "Start a task from a saved workflow." },
    skills: { h: "Skills", rows: ["design-review", "release-notes", "token-audit"], note: "Skills this project's agents can use." },
    processes: { h: "Processes", rows: [], note: "No processes running for this project." },
  };
  const mkConv = ([t, a, d, st], extra = {}) => ({ t, a, d, st, unread: false, crit: "The change works as described.", started: "yesterday", reply: ["Finished. The change is ready for you to review."], msgs: [], ...extra });
  function adeState(app, id) {
    const s = app.s;
    s.ade ||= {};
    if (!s.ade[id]) {
      const d = ADE[id] || ADE.typed;
      const first = d.convs.map((c, i) => mkConv(c, i === 0 ? { crit: d.crit, started: d.started, reply: [...d.reply] } : { unread: i === 1 }));
      s.ade[id] = { proj: 0, nav: null, sec: "conversations", filter: "all", q: "", conv: 0, completed: true, rtab: "activity", rp: true, draft: "", attach: false, model: d.agent[0], pm: false, mm: false, convs: [first, ALT.map((c) => mkConv(c))] };
    }
    return s.ade[id];
  }
  P.adeState = adeState;
  const PILLKEY = { working: "working", ready: "ready", complete: "complete", stopped: "stopped" };
  const PILLTXT = { working: "Working", ready: "Ready to review", complete: "Complete", stopped: "Stopped" };

  // The server's own ADE web UI, interactive: top bar, section tabs, conversations rail, session, right pane.
  P.adeView = function (app, id, o = {}) {
    const s = app.s;
    const v = s.servers[id];
    const d = ADE[id] || ADE.typed;
    const a = adeState(app, id);
    const ar = (x) => `${id}|${x}`;
    const attn = v.attn > 0;
    const list = a.convs[Math.min(a.proj, a.convs.length - 1)];
    const isNeeds = (i) => attn && a.proj === 0 && i === 0;
    const proj = d.projects[Math.min(a.proj, d.projects.length - 1)];
    const luna = d.luna === "working" ? '<span class="topbar-assistant-dot working" aria-label="Luna is working"></span>' : "";
    const ptabs = d.projects.map(([n, pi], i) => `<button type="button" class="ptab ${a.nav === null && i === a.proj ? "is-active" : ""}" ${a.nav === null && i === a.proj ? 'aria-current="page"' : ""} data-act="ade-proj" data-arg="${ar(i)}" data-fk="proj-${id}-${i}"><span class="pmono ${PALETTE[pi]}" aria-hidden="true">${esc(n.charAt(0).toUpperCase())}</span><span class="trunc" style="max-width:18ch">${esc(n)}</span>${i === 0 && d.convs[0][3] === "working" && !attn ? '<span class="busy-dot" aria-label="Working"></span>' : ""}</button>`).join("");
    const pmenu = a.pm ? `<div class="m-menu" role="menu" data-menu style="right:0;top:calc(100% + var(--space-1));min-width:12rem">${d.projects.map(([n], i) => `<button type="button" class="m-mi" role="menuitem" data-act="ade-proj" data-arg="${ar(i)}">${esc(n)}</button>`).join("")}<div class="m-sep"></div><button type="button" class="m-mi" role="menuitem" data-act="ade-addproj" data-arg="${ar("")}">Add project…</button></div>` : "";
    const link = (k, ic, label, extra = "") => `<button type="button" class="topbar-workspace-link ${a.nav === k ? "active" : ""}" ${a.nav === k ? 'aria-current="page"' : ""} data-act="ade-nav" data-arg="${ar(k)}" data-fk="nav-${id}-${k}">${ic} ${label}${extra}</button>`;
    const top = `<header class="topbar"><button type="button" class="heading-display ade-word" ${a.nav === null && a.sec === "conversations" && a.proj === 0 && a.conv === 0 ? 'aria-current="page"' : ""} data-act="ade-home" data-arg="${ar("")}" aria-label="ADE home">ADE</button>
      <nav class="topbar-nav" aria-label="Workspace">${link("inbox", icons.inbox, "Inbox")}${link("luna", icons.chat, "Luna", luna)}</nav>
      <div class="ptabs">${ptabs}<button type="button" class="icon-btn" data-act="ade-addproj" data-arg="${ar("")}" aria-label="Add project">${icons.plus}</button></div>
      <div class="topbar-right"><span style="position:relative;display:inline-flex"><button type="button" class="pmenu" data-act="ade-pm" data-arg="${ar("")}" data-menu-trigger data-fk="pm-${id}" aria-haspopup="menu" aria-expanded="${a.pm}" aria-label="Projects menu">Projects ${icons.chevronDown.replace('class="i"', 'class="i sm"')}</button>${pmenu}</span><button type="button" class="icon-btn" data-act="ade-settings" data-arg="${ar("")}" aria-label="Agents settings" title="Opens in the server's own ADE">${icons.settings}</button><button type="button" class="icon-btn" data-act="ade-theme" data-arg="${ar("")}" aria-label="Switch to ${s.theme === "dark" ? "light" : "dark"} theme">${s.theme === "dark" ? icons.moon : icons.sun}</button></div></header>`;
    const secs = [["conversations", "Conversations"], ["files", "Files"], ["workflows", "Workflows"], ["skills", "Skills"], ["processes", "Processes"]];
    const nNeeds = list.filter((c, i) => isNeeds(i)).length;
    const sectabs = a.nav ? "" : `<nav class="sectabs" aria-label="Project sections">${secs.map(([k, l]) => `<button type="button" class="sectab ${a.sec === k ? "is-active" : ""}" ${a.sec === k ? 'aria-current="page"' : ""} data-act="ade-sec" data-arg="${ar(k)}" data-fk="sec-${id}-${k}">${l}${k === "conversations" && nNeeds ? `<span class="sectab-n">${nNeeds}</span>` : ""}</button>`).join("")}</nav>`;

    let body;
    if (a.nav === "inbox" || a.nav === "luna" || (!a.nav && a.sec !== "conversations")) {
      let h, inner;
      if (a.nav === "inbox") {
        h = "Inbox";
        inner = attn && d.ask ? `<div class="card-panel ade-item"><div>${P.sp("needs", "Needs you")}<p style="margin-top:var(--space-1)">${rich(d.ask.q)}</p><p class="note">${esc(d.convs[0][0])} · ${esc(d.projects[0][0])}</p></div><button type="button" class="btn-sm btn-quiet" data-act="ade-open-wait" data-arg="${ar("")}">Open conversation</button></div>` : `<p class="note">Nothing needs you right now.</p>`;
      } else if (a.nav === "luna") {
        h = "Luna";
        inner = `<div class="card-panel msg"><div class="label-section">Luna</div>Ask about any project on ${esc(v.name)}. Luna can look across them.</div>`;
      } else {
        const ph = PLACEHOLDER[a.sec];
        h = ph.h;
        inner = `${ph.rows.length ? `<ul class="ade-rows">${ph.rows.map((r) => `<li class="mono">${esc(r)}</li>`).join("")}</ul>` : ""}<p class="note">${ph.note}</p>`;
      }
      body = `<div class="ade-page"><div class="ade-page-in"><h2 class="heading-display" style="font-size:var(--text-xl)">${h}</h2>${inner}</div></div>`;
    } else {
      const visible = list.map((c, i) => ({ c, i })).filter(({ c, i }) => {
        if (!a.completed && c.st === "complete") return false;
        if (a.q.trim() && !c.t.toLowerCase().includes(a.q.trim().toLowerCase())) return false;
        if (a.filter === "needs") return isNeeds(i);
        if (a.filter === "working") return c.st === "working" && !isNeeds(i);
        if (a.filter === "unread") return c.unread;
        return true;
      });
      const nWork = list.filter((c, i) => c.st === "working" && !isNeeds(i)).length;
      const rows = visible.map(({ c, i }) => `<button type="button" class="crow ${a.conv === i ? "is-active" : ""}" ${a.conv === i ? 'aria-current="true"' : ""} data-act="ade-conv" data-arg="${ar(i)}" data-fk="conv-${id}-${i}"><p class="crow-t">${c.unread ? '<span class="unread-dot" aria-label="Unread"></span>' : ""}${esc(c.t)}</p><div class="crow-m"><span class="crow-a">${c.a} · ${c.d}</span>${isNeeds(i) ? P.sp("needs", "Needs you") : P.sp(PILLKEY[c.st], PILLTXT[c.st])}</div></button>`).join("");
      const fb = (k, label, n) => `<button type="button" class="seg-b" aria-pressed="${a.filter === k}" data-act="ade-filter" data-arg="${ar(k)}" data-fk="flt-${id}-${k}">${label}${n ? ` <span class="tnum">${n}</span>` : ""}</button>`;
      const rail = `<aside class="crail" aria-label="Conversations">
        <div class="crail-h"><h2>Conversations</h2><button type="button" class="icon-btn" data-act="ade-new" data-arg="${ar("")}" ${a.conv === -1 && a.nav === null && a.sec === "conversations" ? 'aria-current="true"' : ""} aria-label="New conversation">${icons.plus}</button></div>
        <div class="crail-s"><input class="input is-sm" type="search" placeholder="Search conversations" aria-label="Search conversations" data-fk="ade-q" data-input="ade-q" value="${esc(a.q)}"></div>
        <div class="crail-f"><div class="seg"><div class="seg-track" role="group" aria-label="Filters">${fb("all", "All", 0)}${fb("needs", "Needs you", nNeeds)}${fb("working", "Working", nWork)}${fb("unread", "Unread", list.filter((c) => c.unread).length)}</div></div></div>
        <div class="crail-l">${rows || '<p class="note" style="padding:var(--space-6) var(--space-3);text-align:center">No conversations match.</p>'}</div>
        <div class="crail-foot"><span>${visible.length} conversation${visible.length === 1 ? "" : "s"}</span><label><input type="checkbox" ${a.completed ? "checked" : ""} data-act="ade-completed" data-arg="${ar("")}" data-fk="completed-${id}">Show completed</label></div></aside>`;

      const c = a.conv >= 0 ? list[a.conv] || list[0] : null;
      const needs = c && isNeeds(a.conv);
      const done = c && c.st === "complete";
      let sessionTop = "";
      let thread = "";
      if (c) {
        const stKind = needs ? "needs" : PILLKEY[c.st];
        const btn = c.st === "complete" ? ["ade-reopen", "Reopen"] : c.st === "working" ? ["ade-stop", "Stop"] : ["ade-complete", "Mark complete"];
        sessionTop = `<header class="sess-h"><div class="sess-h1"><span class="label-mono">${esc(proj[0])}</span><span class="label-mono">/ task</span><span class="sess-when">started ${c.started} · ${a.model === "Claude Code" ? "Claude" : a.model === "Pi" ? "Pi" : "Codex"}</span>${a.rp ? "" : `<button type="button" class="icon-btn" data-act="ade-rp" data-arg="${ar("")}" aria-label="Show right panel">${icons.panelRight}</button>`}</div>
          <h1 class="sess-title">${esc(c.t)}</h1><p class="sess-crit"><strong>Done when:</strong> ${esc(c.crit)}</p>
          <div class="sess-h2">${P.sp(stKind, needs ? "Needs you" : PILLTXT[c.st], "md")}<span class="sess-agent">${esc(a.model)} · agent default</span><span class="sess-btns"><button type="button" class="btn-sm btn-quiet" data-act="${btn[0]}" data-arg="${ar("")}" data-fk="sess-btn">${btn[1]}</button></span></div></header>`;
        const agent = a.model === "Claude Code" ? "Claude" : a.model === "Pi" ? "Pi" : "Codex";
        const first = a.proj === 0 && a.conv === 0 && d.ask;
        let ask = "";
        if (first && attn) ask = `<div class="card-panel ask" data-role="ask"><div class="label-section">${esc(d.agent[1])}</div>${P.sp("needs", "Needs you")}<div>${rich(d.ask.q)}</div><div class="ask-row"><button type="button" class="btn-sm btn-amber" data-act="approve" data-arg="${id}" data-fk="approve-${id}">${d.ask.yes}</button><button type="button" class="btn-sm btn-quiet" data-act="deny" data-arg="${id}" data-fk="deny-${id}">${d.ask.no}</button></div></div>`;
        else if (first && v.approved) ask = `<div class="card-panel msg"><div class="label-section">${esc(d.agent[1])}</div>${esc(d.done)}</div>`;
        else if (first && v.declined) ask = `<div class="card-panel msg"><div class="label-section">${esc(d.agent[1])}</div>Okay. I'll leave it as it is.</div>`;
        thread = `${c.reply.map((t) => `<div class="card-panel msg"><div class="label-section">${esc(d.agent[1])}</div>${esc(t)}</div>`).join("")}${ask}${c.msgs.map((m) => (m.role === "user" ? `<div class="msg-row"><div class="msg-user">${esc(m.text)}</div></div>` : `<div class="card-panel msg"><div class="label-section">${esc(agent)}</div>${esc(m.text)}</div>`)).join("")}${c.st === "working" && !needs ? `<div class="sess-run"><span class="busy-dot"></span>Working…</div>` : ""}`;
      } else {
        sessionTop = `<header class="sess-h"><div class="sess-h1"><span class="label-mono">${esc(proj[0])}</span><span class="label-mono">/ new</span>${a.rp ? "" : `<span class="sess-when"><button type="button" class="icon-btn" data-act="ade-rp" data-arg="${ar("")}" aria-label="Show right panel">${icons.panelRight}</button></span>`}</div><h1 class="sess-title" style="font-size:var(--text-xl)">What are you working on?</h1><p class="sess-crit">Describe a change and an agent gets started.</p></header>`;
      }
      const mm = a.mm ? `<div class="m-menu" role="menu" data-menu style="left:0;bottom:calc(100% + var(--space-1))">${MODELS.map((m, i) => `<button type="button" class="m-mi" role="menuitem" data-act="ade-model" data-arg="${ar(i)}" ${m === a.model ? 'aria-current="true"' : ""}>${esc(m)}${m === a.model ? `<span style="margin-left:auto">${icons.check}</span>` : ""}</button>`).join("")}</div>` : "";
      const sess = `<main class="sess">${sessionTop}<div class="sess-thread">${thread}</div>
        <div class="sess-comp"><div class="card-panel comp">${a.attach ? `<div class="comp-att"><span class="att">mock-notes.txt<button type="button" class="att-x" data-act="ade-attach" data-arg="${ar("")}" aria-label="Remove attachment">${icons.x}</button></span></div>` : ""}
          <input class="comp-in" type="text" data-fk="ade-draft" data-input="ade-draft" data-enter="ade-send" data-arg="${ar("")}" value="${esc(a.draft)}" placeholder="${done ? "Reopen the session to continue" : c ? "Reply to continue" : "Describe a change"}" aria-label="Message" ${done ? "readonly" : ""} autocomplete="off">
          <div class="comp-f"><span style="position:relative;display:inline-flex;min-width:0;max-width:55%"><button type="button" class="btn-quiet comp-chip" data-act="ade-mm" data-arg="${ar("")}" data-menu-trigger data-fk="chip-${id}" aria-haspopup="menu" aria-expanded="${a.mm}"><span class="comp-t">${esc(a.model)}</span><span class="comp-m">Default model · Default</span></button>${mm}</span><span class="comp-br">${icons.branch}<span class="trunc">${esc(d.branch)}</span></span><span class="comp-sp"></span>
            <button type="button" class="comp-tool" data-act="ade-slash" data-arg="${ar("")}" aria-label="Commands" ${done ? "disabled" : ""}><span class="mono-slash" aria-hidden="true">/</span></button><button type="button" class="comp-tool" data-act="ade-at" data-arg="${ar("")}" aria-label="Mention" ${done ? "disabled" : ""}>${icons.at}</button><button type="button" class="comp-tool" data-act="ade-attach" data-arg="${ar("")}" aria-label="Attach a file" aria-pressed="${a.attach}" ${done ? "disabled" : ""}>${icons.paperclip}</button>
            <button type="button" class="btn-amber comp-send" data-act="ade-send" data-arg="${ar("")}" data-fk="send-${id}" aria-label="Send" ${done || !a.draft.trim() ? "disabled" : ""}>${icons.arrowUp}</button></div></div></div></main>`;

      const tabsR = [["activity", "Activity", icons.activity], ["diff", "Diff", icons.diff], ["computer", "Browser", icons.globe], ["terminal", "Terminal", icons.terminal], ["processes", "Processes", icons.server]];
      const rpBody = {
        activity: `<ul class="rp-list">${d.activity.map((t) => `<li><span class="rp-dot"></span><span class="mono">${esc(t)}</span></li>`).join("")}</ul>`,
        diff: `<div class="rp-list"><div class="rp-row"><span>Working tree diff</span><span class="mono">+0 / −0</span></div><p class="note">No changes yet.</p></div>`,
        computer: `<div class="rp-list"><div class="deck rp-deck"><div>${esc(proj[0])} · local browser</div><div>No browser open.</div></div><p class="note">The task stays beside the browser. When the agent opens the app, it appears here.</p></div>`,
        terminal: `<div class="rp-list"><div class="deck rp-deck"><div>[user@${esc(v.id === "local" ? "this-computer" : v.name.toLowerCase())} ${esc(proj[0])}]$</div></div></div>`,
        processes: `<div class="rp-list"><p class="note">No processes running.</p></div>`,
      }[a.rtab];
      const right = a.rp ? `<aside class="rpane" aria-label="Right panel"><div class="rp-tabs" role="tablist" aria-label="Right panel">${tabsR.map(([k, l, ic]) => `<button type="button" class="rp-tab ${a.rtab === k ? "is-active" : ""}" role="tab" aria-selected="${a.rtab === k}" data-act="ade-rtab" data-arg="${ar(k)}" data-fk="rt-${id}-${k}">${ic}<span class="rp-l">${l}</span>${a.rtab === k ? '<span class="rp-u"></span>' : ""}</button>`).join("")}<span class="comp-sp"></span><button type="button" class="icon-btn" data-act="ade-rp" data-arg="${ar("")}" aria-label="Hide right panel">${icons.panelRight}</button></div>
        <div class="rp-head"><div><h2>${tabsR.find((x) => x[0] === a.rtab)[1] === "Browser" ? "Agent browser" : tabsR.find((x) => x[0] === a.rtab)[1]}</h2><p>${esc(proj[0])}</p></div></div>${rpBody}</aside>` : "";
      body = `<div class="ade-body ${a.rp ? "" : "no-rp"}">${rail}${sess}${right}</div>`;
    }
    const note = behind(v) ? `<div class="ver-note" data-role="ver-note">${esc(v.name)} runs ADE ${v.ver}; this app is ${APP_VER}. Everything still works, and some newer features may be missing.</div>` : "";
    const rec =
      v.status === "reconnecting"
        ? `<div class="reconn" role="alert" data-role="reconnecting"><div class="reconn-card"><h3>${icons.loader.replace('class="i"', 'class="i spin"')}Reconnecting to ${esc(v.name)}…</h3><p class="note">Lost the connection ${v.attempt > 1 ? `${(v.attempt - 1) * 2} seconds ago` : "just now"}. Trying again every 2 seconds${v.attempt ? ` (attempt ${v.attempt})` : ""}. Agents on that machine keep running.</p><div class="row"><button type="button" class="btn-sm btn-quiet" data-act="retry-now" data-arg="${id}" data-fk="retry-now-${id}" ${s.reconnBusy === id ? "disabled" : ""}>${s.reconnBusy === id ? "Trying now…" : "Retry now"}</button>${o.reconnExtra || ""}</div></div></div>`
        : "";
    return `<div class="ade" data-role="ade" data-server="${id}">${note}${top}${sectabs}${body}${rec}</div>`;
  };

  // Mock ADE actions (arg is "serverId|value").
  P.adeAct = function (app, act, arg) {
    const s = app.s;
    const [id, val] = String(arg || "").split("|");
    const v = s.servers[id];
    if (!v) return false;
    const a = adeState(app, id);
    const list = a.convs[Math.min(a.proj, a.convs.length - 1)];
    const cur = () => (a.conv >= 0 ? list[a.conv] || list[0] : null);
    switch (act) {
      case "ade-home": Object.assign(a, { nav: null, sec: "conversations", proj: 0, conv: 0 }); break;
      case "ade-nav": a.nav = val; a.pm = false; break;
      case "ade-proj": Object.assign(a, { nav: null, sec: "conversations", proj: +val, conv: 0, pm: false }); break;
      case "ade-pm": a.pm = !a.pm; a.mm = false; break;
      case "ade-addproj": a.pm = false; app.toast(`Adding a project opens in ${v.name}'s own ADE.`); break;
      case "ade-settings": app.toast(`Agent settings open in ${v.name}'s own ADE.`); break;
      case "ade-theme": document.querySelector(`#view-option [data-ctl='theme'] button[data-v='${s.theme === "dark" ? "light" : "dark"}']`)?.click(); return true;
      case "ade-sec": a.nav = null; a.sec = val; break;
      case "ade-filter": a.filter = val; break;
      case "ade-conv": a.conv = +val; if (list[+val]) list[+val].unread = false; break;
      case "ade-new": a.conv = -1; a.nav = null; a.sec = "conversations"; app.focus("ade-draft"); break;
      case "ade-completed": a.completed = !a.completed; break;
      case "ade-stop": if (cur()) cur().st = "stopped"; break;
      case "ade-complete": if (cur()) cur().st = "complete"; break;
      case "ade-reopen": if (cur()) cur().st = "ready"; break;
      case "ade-rtab": a.rtab = val; break;
      case "ade-rp": a.rp = !a.rp; break;
      case "ade-open-wait": Object.assign(a, { nav: null, sec: "conversations", proj: 0, conv: 0 }); break;
      case "ade-mm": a.mm = !a.mm; a.pm = false; break;
      case "ade-model": a.model = MODELS[+val]; a.mm = false; break;
      case "ade-slash": if (!a.draft.startsWith("/")) a.draft = `/${a.draft}`; app.focus("ade-draft"); break;
      case "ade-at": a.draft += (a.draft && !a.draft.endsWith(" ") ? " " : "") + "@"; app.focus("ade-draft"); break;
      case "ade-attach": a.attach = !a.attach; break;
      case "ade-send": {
        const text = a.draft.trim();
        if (!text) return true;
        const msg = { role: "user", text: a.attach ? `${text} (mock-notes.txt attached)` : text };
        let c = cur();
        if (!c) {
          c = mkConv([text.length > 44 ? `${text.slice(0, 43)}…` : text, a.model === "Claude Code" ? "Claude" : a.model === "Pi" ? "Pi" : "Codex", "Dec 2", "working"], { reply: [], started: "just now", crit: "The change works as described." });
          list.unshift(c);
          a.conv = 0;
        }
        c.msgs.push(msg);
        if (c.st !== "complete") c.st = "working";
        a.draft = ""; a.attach = false;
        app.focus("ade-draft");
        app.later(900, () => { c.msgs.push({ role: "agent", text: "Got it. This is a mock reply; nothing was sent to an agent." }); if (c.st === "working" && !(a.proj === 0 && list[0] === c && v.attn > 0)) c.st = "ready"; app.render(); });
        break;
      }
      default: return false;
    }
    app.render();
    return true;
  };
  P.adeInput = function (app, name, value, el) {
    const id = el.closest("[data-server]")?.dataset.server;
    if (!id || !app.s.servers[id]) return;
    const a = adeState(app, id);
    if (name === "ade-q") a.q = value;
    else if (name === "ade-draft") a.draft = value;
    app.render();
  };
  P.closeAdeMenus = (app) => {
    let changed = false;
    for (const a of Object.values(app.s.ade || {})) if (a.pm || a.mm) { a.pm = a.mm = false; changed = true; }
    return changed;
  };

  // In-page confirm for destructive actions (Dialog recipe, danger Button variant).
  P.confirm = function (app) {
    const c = app.s.ui.confirm;
    if (!c) return "";
    const v = app.s.servers[c.id];
    const name = v ? v.name : "this server";
    const t = {
      forget: [`Forget this device for ${name}?`, "You'll be asked for the ADE password the next time you connect. The server itself is not changed.", "Forget"],
      "remove-saved": [`Remove ${name} from saved servers?`, "This only changes this computer's list. The server is not changed, and you can add it again by address.", "Remove"],
      "remove-rail": [`Remove ${name} from the rail?`, "This disconnects from the server. Agents on it keep running.", "Remove"],
    }[c.kind];
    return `<div class="m-scrim" data-role="confirm"><div class="dlg" role="alertdialog" aria-modal="true" aria-labelledby="cf-t"><div class="dlg-head"><h2 id="cf-t" class="dlg-title">${esc(t[0])}</h2><p class="dlg-desc">${esc(t[1])}</p></div><div class="dlg-foot"><button type="button" class="btn-sm btn-quiet" data-act="confirm-cancel" data-fk="confirm-cancel">Cancel</button><button type="button" class="btn-sm btn-danger" data-act="confirm-ok" data-fk="confirm-ok">${t[2]}</button></div><button type="button" class="dlg-x" data-act="confirm-cancel" aria-label="Close">${icons.x}</button></div></div>`;
  };

  // A server as a row (Launcher, Split, suggestions).
  P.action = function (app, v, o = {}) {
    const s = app.s;
    const c = s.conn;
    const sm = o.size === "xs" ? "btn-xs" : "btn-sm";
    if (c && c.id === v.id && (c.step === "connecting" || c.step === "password"))
      return `<button type="button" class="${sm} btn-quiet" disabled>${c.step === "password" ? "Waiting for password" : "Connecting…"}</button>`;
    const connected = app.opt.part === "B" && s.sessions.includes(v.id);
    if (v.id === "local") {
      if (v.status === "stopped") return `<button type="button" class="${sm} ${o.primary ? "btn-amber" : "btn-quiet"}" data-act="start-local">Start ADE</button>`;
      if (v.status === "starting") return `<button type="button" class="${sm} btn-quiet" disabled>Starting…</button>`;
      return `${connected ? "" : `<button type="button" class="${sm} btn-quiet" data-act="stop-local">Stop</button>`}<button type="button" class="${sm} btn-quiet" data-act="${connected ? "switch" : "connect"}" data-arg="local">${connected ? "Open" : "Connect"}</button>`;
    }
    if (v.status === "checking") return `<button type="button" class="${sm} btn-quiet" disabled>Checking…</button>`;
    if (v.status === "offline") return `<button type="button" class="${sm} btn-quiet" data-act="retry" data-arg="${v.id}">${icons.refresh}Retry</button>`;
    if (connected) return `<button type="button" class="${sm} btn-quiet" data-act="switch" data-arg="${v.id}">Open</button>`;
    return `<button type="button" class="${sm} btn-quiet" data-act="connect" data-arg="${v.id}">Connect</button>`;
  };
  P.subline = function (app, v, o = {}) {
    const parts = [`<span class="addr">${esc(v.addr)}</span>`, `<span>ADE ${v.ver}${behind(v) ? ", one version behind" : ""}</span>`];
    if (v.status === "offline") parts.push(`<span>${v.note ? esc(v.note) : `Last used ${v.lastUsed.toLowerCase()}`}</span>`);
    else if (v.id !== "local" && v.agents > 0) parts.push(`<span class="strong">${agentsLabel(v)}</span>`);
    else if (v.id !== "local" && v.status === "online") parts.push(`<span>Idle</span>`);
    if (v.group === "saved" && v.status !== "offline" && v.lastUsed) parts.push(`<span>Last used ${v.lastUsed.toLowerCase()}</span>`);
    if (o.group) parts.push(`<span>${{ network: "On your network", tailscale: "On Tailscale", saved: "Saved", local: "This computer" }[v.group] || ""}</span>`);
    return parts.join("");
  };
  P.row = function (app, id, o = {}) {
    const s = app.s;
    const v = s.servers[id];
    const c = s.conn;
    const showForm = o.inlineForm !== false && c && c.id === id && (c.step === "password" || c.viaPw);
    return `<div class="rowwrap ${showForm ? "is-open" : ""}" data-srv="${id}"><div class="srv"><div style="min-width:0"><div class="srv-name"><span class="trunc">${esc(v.name)}</span></div><div class="srv-sub">${P.subline(app, v, o)}</div></div><div class="srv-st">${P.srvStatus(app, v)}</div><div class="srv-act">${P.action(app, v, o)}</div></div>${showForm ? P.passwordForm(app) : ""}</div>`;
  };
  P.serverCard = function (app, id) {
    const s = app.s;
    const v = s.servers[id];
    const lastUsed = v.id === "local" ? "Today" : v.lastUsed;
    return `<article class="scard card-panel" data-srv="${id}" aria-label="${esc(v.name)}">
      <div class="scard-head"><div style="min-width:0"><h3 class="trunc">${esc(v.name)}</h3><div class="mono trunc" style="margin-top:var(--space-1)">${esc(v.addr)}</div></div>${P.srvStatus(app, v)}</div>
      <dl class="facts"><dt>Version</dt><dd>${v.ver}${behind(v) ? ' <span class="note">· one version behind</span>' : ""}</dd><dt>Agents</dt><dd>${agentsLabel(v)}</dd><dt>Last used</dt><dd>${lastUsed}</dd></dl>
      <div class="scard-foot"><span class="note">${v.id === "local" ? "No password needed" : s.remembered.has(id) ? "Device remembered" : "Needs the ADE password"}</span><span class="srv-act">${P.action(app, v)}</span></div></article>`;
  };

  P.passwordForm = function (app, o = {}) {
    const c = app.s.conn;
    const v = app.s.servers[c.id];
    const busy = c.step === "connecting";
    const field = `<div class="field"><label class="f" for="pw-in">ADE password</label><div class="pw-wrap"><input class="input" id="pw-in" type="${c.show ? "text" : "password"}" autocomplete="off" data-fk="pw" data-input="pw" data-enter="pw-submit" value="${esc(c.pw || "")}" ${busy ? "disabled" : ""} ${c.error ? 'aria-invalid="true" aria-describedby="pw-err"' : ""} placeholder="Password"><button type="button" class="icon-btn pw-eye" data-act="pw-toggle" aria-pressed="${!!c.show}" aria-label="${c.show ? "Hide password" : "Show password"}">${c.show ? icons.eyeOff : icons.eye}</button></div></div>
      ${c.error ? `<div class="err" id="pw-err" role="alert">${esc(c.error)}</div>` : ""}
      <label class="check"><input type="checkbox" data-change="remember" data-fk="remember" ${c.remember ? "checked" : ""} ${busy ? "disabled" : ""}><span>Remember this device<small>Saves a device key on this computer, not the password. Next time you won't be asked.</small></span></label>
      ${behind(v) ? `<p class="note" data-role="ver-note">${esc(v.name)} runs ADE ${v.ver}, one version behind this app. It will still connect.</p>` : ""}`;
    const actions = `<button type="button" class="btn-sm btn-quiet" data-act="pw-cancel" ${busy ? "disabled" : ""}>Cancel</button><button type="button" class="btn-sm btn-amber" data-act="pw-submit" data-fk="pw-go" ${busy ? "disabled" : ""}>${busy ? "Connecting…" : "Connect"}</button>`;
    if (o.dialog)
      return `<div class="dlg" role="dialog" aria-modal="true" aria-labelledby="dlg-t" data-role="pw"><div class="dlg-head"><h2 id="dlg-t" class="dlg-title">${esc(v.name)} needs the ADE password</h2><p class="dlg-desc">The owner sets it on that machine. You enter it once on this device.</p></div>${field}<div class="dlg-foot">${actions}</div><button type="button" class="dlg-x" data-act="pw-cancel" aria-label="Close">${icons.x}</button></div>`;
    return `<div class="pw" role="group" aria-label="ADE password for ${esc(v.name)}" data-role="pw"><div><h3>${esc(v.name)} needs the ADE password</h3><p class="note" style="margin-top:var(--space-1)">The owner sets it on that machine. You enter it once on this device.</p></div>${field}<div class="pw-actions">${actions}</div></div>`;
  };

  P.addrMsg = function (app) {
    const a = app.s.addr;
    if (a.busy) return `<div class="addr-msg" role="status">${icons.loader.replace('class="i"', 'class="i spin"')}Connecting to ${esc(a.norm)}…</div>`;
    if (a.error && a.error.norm) return `<div class="addr-msg is-err" role="alert" data-role="addr-error"><span>Couldn't reach ${esc(a.error.norm)}. Check ADE is running there with <code>ade --remote</code>.</span></div>`;
    if (a.error) return `<div class="addr-msg is-err" role="alert" data-role="addr-error"><span>${rich(a.error.msg)}</span></div>`;
    return `<div class="addr-msg">${esc(a.hint || "An IP address, host:port or an https URL.")}</div>`;
  };
  P.addressField = function (app, o = {}) {
    const a = app.s.addr;
    return `<div class="addr-row"><input class="input ${o.lg ? "is-lg" : ""}" type="text" data-fk="addr" data-input="addr" data-enter="addr-submit" value="${esc(a.text)}" placeholder="${esc(o.placeholder || "192.168.1.40 or host:3100 or https://…")}" aria-label="Server address" ${a.error ? 'aria-invalid="true"' : ""} ${a.busy ? "readonly" : ""} autocomplete="off" spellcheck="false">${o.noButton ? "" : `<button type="button" class="btn-md btn-amber" data-act="addr-submit" data-fk="addr-go" ${a.busy ? "disabled" : ""}>Connect</button>`}</div>`;
  };

  // The one-column connect screen. Option 1 uses it as-is; Part B uses it to add a server.
  P.launcher = function (app, o = {}) {
    const s = app.s;
    const c = s.conn;
    const typedForm = c && s.servers[c.id] && s.servers[c.id].group === "typed" && (c.step === "password" || c.viaPw);
    const inGroup = (key) => live(s).filter((v) => v.group === key || (key === "saved" && v.group === "saved"));
    const meta = { local: "", network: `${inGroup("network").length} found`, tailscale: `${inGroup("tailscale").length} found`, saved: `${inGroup("saved").length}` };
    return `<div class="screen" data-keep-scroll="launcher"><div class="launch ${o.compact ? "is-compact" : ""}">
      <div class="lede-block"><h1>${esc(o.title || "Connect to ADE")}</h1><p>${esc(o.sub || "Open any ADE, on this computer or another one. You'll see that server's own ADE here.")}</p></div>
      <div>${P.addressField(app)}${P.addrMsg(app)}${typedForm ? `<div class="panel" style="margin-top:var(--space-3)">${P.passwordForm(app)}</div>` : ""}</div>
      ${GROUPS.map((g) => {
        const ids = inGroup(g.key).map((v) => v.id);
        if (!ids.length) return "";
        return `<section class="group" aria-label="${g.title}"><div class="group-head"><h2>${g.title}</h2><span>${meta[g.key]}</span></div><div class="panel">${ids.map((id) => P.row(app, id)).join("")}</div></section>`;
      }).join("")}
    </div></div>`;
  };

  P.monogram = function (app, id, o = {}) {
    const v = app.s.servers[id];
    const attn = v.attn > 0 && v.status !== "reconnecting";
    const glyph = v.id === "local" ? icons.monitor : esc(initial(v));
    return `<span class="mg ${o.active ? "is-active" : ""} ${o.off ? "is-off" : ""}" aria-hidden="true">${glyph}${P.dot(o.off ? "stopped" : v.status === "reconnecting" ? "reconnecting" : v.status, "st")}${attn && !o.off ? P.badge(v.attn, v.isNew) : ""}</span>`;
  };

  // Option 7 pieces, shared with the close-up.
  P.pill = function (app, o = {}) {
    const s = app.s;
    const v = s.servers[s.view] || null;
    const others = live(s).filter((x) => s.sessions.includes(x.id) && x.id !== s.view).reduce((n, x) => n + (x.attn > 0 && x.status !== "reconnecting" ? x.attn : 0), 0);
    const label = v ? v.name : "Servers";
    const st = v ? v.status : "online";
    return `<button type="button" class="pillbtn" data-act="menu-toggle" data-menu-trigger data-fk="pill" aria-haspopup="menu" aria-expanded="${s.ui.menu ? "true" : "false"}" aria-label="Server: ${esc(label)}. Switch server (Ctrl+K)">${P.dot(st)}<b class="trunc">${esc(label)}</b>${others ? P.badge(others, o.isNew) : ""}${icons.chevronDown}</button>`;
  };
  P.quickItems = function (app) {
    const s = app.s;
    const q = (s.ui.q || "").trim().toLowerCase();
    return s.sessions.map((id) => s.servers[id]).filter((v) => !q || v.name.toLowerCase().includes(q) || v.addr.toLowerCase().includes(q));
  };
  P.quickMenu = function (app) {
    const s = app.s;
    const items = P.quickItems(app);
    const hl = Math.min(s.ui.hl || 0, items.length); // items.length = the Add row
    return `<div class="m-menu qmenu" role="menu" data-menu data-role="quick-menu" aria-label="Switch server" style="top:calc(100% + var(--space-1));left:0">
      <input class="input" data-fk="q" data-input="q" data-enter="menu-pick" value="${esc(s.ui.q || "")}" placeholder="Switch to…" aria-label="Filter servers" autocomplete="off">
      ${items.map((v, i) => `<button type="button" class="m-mi ${i === hl ? "is-hl" : ""}" role="menuitem" data-act="switch" data-arg="${v.id}" ${v.id === s.view ? 'aria-current="true"' : ""}>${P.dot(v.status)}<span class="grow"><span class="trunc">${esc(v.name)}</span><span class="sub" style="display:block">${v.status === "reconnecting" ? "Reconnecting…" : v.attn > 0 ? "An agent is waiting for you" : v.id === s.view ? "Current" : esc(v.addr)}</span></span>${v.attn > 0 && v.status !== "reconnecting" ? P.badge(v.attn, v.isNew) : ""}</button>`).join("")}
      ${items.length ? "" : `<div class="m-mh">No server matches.</div>`}
      <div class="m-sep"></div>
      <button type="button" class="m-mi ${hl === items.length ? "is-hl" : ""}" role="menuitem" data-act="menu-add">${icons.plus}<span class="grow">Add a server…</span></button>
    </div>`;
  };
  P.toast = (app) => (app.s.toast ? `<div class="toast" role="status">${esc(app.s.toast)}</div>` : "");

  /* ------------------------------------------------------------------ */
  /* Engine: one app instance per mounted option                         */
  /* ------------------------------------------------------------------ */
  const ctlDefault = () => ({
    theme: matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light",
    chrome: "mac",
    scenario: "normal",
    fit: "fit",
  });
  let ctl = ctlDefault();

  function freshState(opt) {
    const servers = {};
    for (const k in DATA) servers[k] = { ...DATA[k], status: k === "local" ? "stopped" : DATA[k].offline ? "offline" : "online", attn: 0 };
    const s = { theme: ctl.theme, chrome: ctl.chrome, scenario: ctl.scenario, servers, remembered: new Set(), sessions: [], view: "connect", conn: null, addr: { text: "", busy: false, error: null }, log: [], ui: {}, toast: null, typedN: 0 };
    if (opt.part === "B") {
      servers.local.status = "running";
      s.sessions = ["local", "home", "flex"];
      s.remembered = new Set(["home", "flex"]);
      servers.home.attn = 1;
      s.view = ctl.scenario === "offline" ? "home" : "local";
    }
    opt.init?.(s);
    return s;
  }

  function normalize(raw) {
    let t = raw.trim();
    if (/^https?:\/\//i.test(t)) return t.replace(/\/+$/, "");
    t = t.replace(/\/+$/, "");
    return /:\d+$/.test(t) ? t : `${t}:3100`;
  }
  const hostOf = (a) => a.replace(/^https?:\/\//i, "").replace(/:\d+$/, "");

  function createApp(opt, host, kind) {
    const s = freshState(opt);
    if (kind === "thumb") opt.thumb?.(s);
    const timers = new Set();
    const app = { s, opt, kind, host, pendingFocus: null, onReport: null };
    host.className = `mock opt-${opt.id}`;
    if (opt.desktop) host.setAttribute("data-desktop", "");
    host.setAttribute("data-part", opt.part);

    app.later = (fn, ms) => {
      if (typeof fn === "number") [fn, ms] = [ms, fn]; // accepts (ms, fn) too
      if (kind === "thumb") return null;
      const id = setTimeout(() => { timers.delete(id); fn(); }, ms);
      timers.add(id);
      return id;
    };
    app.every = (fn, ms) => {
      if (typeof fn === "number") [fn, ms] = [ms, fn];
      if (kind === "thumb") return null;
      const id = setInterval(fn, ms);
      timers.add(id);
      return id;
    };
    app.cancel = (id) => { clearTimeout(id); clearInterval(id); timers.delete(id); };
    app.report = (t) => app.onReport?.(t);
    app.toast = (t, ms = 2800) => {
      s.toast = t;
      clearTimeout(app._toast);
      app._toast = app.later(() => { s.toast = null; app.render(); }, ms);
      app.report(t);
    };
    app.focus = (fk) => { app.pendingFocus = fk; };

    const keyOf = (el) => el?.dataset?.fk || (el?.dataset?.act ? `${el.dataset.act}|${el.dataset.arg || ""}` : null);
    const findKey = (k) => {
      if (!k) return null;
      return host.querySelector(`[data-fk="${CSS.escape(k)}"]`) || [...host.querySelectorAll("[data-act]")].find((n) => keyOf(n) === k) || null;
    };

    app.render = () => {
      const ae = document.activeElement;
      const had = host.contains(ae) ? ae : null;
      const prevKey = keyOf(had);
      const sel = had && typeof had.selectionStart === "number" && had.type !== "checkbox" ? [had.selectionStart, had.selectionEnd] : null;
      const scrolls = [...host.querySelectorAll("[data-keep-scroll]")].map((n) => [n.dataset.keepScroll, n.scrollTop]);
      host.setAttribute("data-mock-theme", s.theme);
      host.setAttribute("data-chrome", s.chrome);
      host.innerHTML = frame(app) + P.confirm(app) + P.toast(app);
      if (s.ui.confirm) [...host.children].forEach((ch) => { ch.inert = !ch.matches("[data-role=confirm]"); });
      for (const [k, top] of scrolls) {
        const n = host.querySelector(`[data-keep-scroll="${k}"]`);
        if (n) n.scrollTop = top;
      }
      const want = app.pendingFocus || prevKey;
      const fromPending = !!app.pendingFocus;
      app.pendingFocus = null;
      const t = findKey(want);
      if (t && kind !== "thumb" && (had || fromPending)) {
        app.rendering = true;
        t.focus({ preventScroll: true });
        app.rendering = false;
        if (!fromPending && sel && t.setSelectionRange) try { t.setSelectionRange(sel[0], sel[1]); } catch { /* not a text field */ }
      }
    };

    function frame(app) {
      if (opt.part === "B") return opt.view(app);
      // Part A: one window, connect screen or the connected server.
      if (s.view === "connect") {
        return `${P.titleBar(app, { center: true, mid: `<span class="tb-title">ADE Desktop</span>` })}<div class="win-body">${opt.connect(app)}</div>`;
      }
      const v = s.servers[s.view];
      return `${P.titleBar(app, {
        start: `<button type="button" class="btn-xs btn-quiet" data-act="back" data-fk="back">${icons.arrowLeft}Servers</button>`,
        center: true,
        mid: `<span class="pillbtn" data-role="server-name" style="cursor:default">${P.dot(v.status)}<b class="trunc">${esc(v.name)}</b><span class="mono">${esc(v.addr)}</span></span>`,
      })}<div class="win-body">${P.adeView(app, s.view)}</div>`;
    }

    /* -------- connect flow -------- */
    function finishConnect(id) {
      const v = s.servers[id];
      s.conn = null;
      if (opt.part === "A") s.sessions = [id];
      else if (!s.sessions.includes(id)) s.sessions.push(id);
      s.view = id;
      v.lastUsed = "Just now";
      if (v.group === "typed") v.group = "saved";
      opt.onConnected?.(app, id);
      app.report(`Connected to ${v.name}.`);
      app.render();
    }
    function startConnecting(id, viaPw) {
      const c = s.conn && s.conn.id === id ? s.conn : (s.conn = { id, pw: "", remember: true, error: null });
      c.step = "connecting";
      c.viaPw = !!viaPw;
      app.render();
      app.later(viaPw ? 800 : 700, () => { if (s.conn && s.conn.id === id) finishConnect(id); });
    }
    function beginConnect(id) {
      const v = s.servers[id];
      if (!v) return;
      if (opt.part === "B" && s.sessions.includes(id)) { s.view = id; opt.onSwitch?.(app, id); return app.render(); }
      if (id === "local") {
        if (v.status !== "running") return app.toast("Start ADE on this computer first.");
        return startConnecting(id, false);
      }
      if (v.status === "offline") return doRetry(id);
      if (s.remembered.has(id)) return startConnecting(id, false);
      s.conn = { id, step: "password", pw: "", remember: true, error: null };
      app.focus("pw");
      opt.onPassword?.(app, id);
      app.render();
    }
    function doRetry(id) {
      const v = s.servers[id];
      if (v.status === "checking") return;
      v.status = "checking";
      app.render();
      app.later(900, () => {
        v.status = "offline";
        v.note = `Still offline. Last reached ${v.lastUsed.toLowerCase()}.`;
        app.report(`${v.name} is still offline.`);
        app.render();
      });
    }
    function pwSubmit() {
      const c = s.conn;
      if (!c || c.step !== "password") return;
      if (!c.pw) c.error = "Enter the ADE password.";
      else if (c.pw.trim() !== PASSWORD) { c.error = "That password isn't right. Ask whoever runs ADE on that machine."; c.pw = ""; }
      else {
        c.error = null;
        if (c.remember) s.remembered.add(c.id);
        app.focus(null);
        return startConnecting(c.id, true);
      }
      app.focus("pw");
      app.render();
    }
    function addrSubmit() {
      const a = s.addr;
      if (a.busy) return;
      const raw = a.text.trim();
      if (!raw) { a.error = { msg: "Type an address, like `192.168.1.40` or `studio-mac:3100`." }; app.focus("addr"); return app.render(); }
      a.norm = normalize(raw);
      a.busy = true;
      a.error = null;
      app.render();
      app.later(700, () => {
        a.busy = false;
        if (a.norm.includes("99")) { a.error = { norm: a.norm }; app.focus("addr"); return app.render(); }
        const hit = live(s).find((v) => v.addr === a.norm || hostOf(v.addr) === hostOf(a.norm) || (v.id === "local" && /^(127\.0\.0\.1|localhost)$/.test(hostOf(a.norm))));
        if (hit) {
          if (hit.id === "local" && hit.status !== "running") { a.error = { msg: "Nothing is running on `localhost:3100`. Start ADE on this computer first." }; app.focus("addr"); return app.render(); }
          a.text = "";
          opt.onAddress?.(app, hit.id);
          return beginConnect(hit.id);
        }
        const id = `typed${++s.typedN}`;
        s.servers[id] = { id, name: hostOf(a.norm), addr: a.norm, ver: APP_VER, group: "typed", agents: 0, lastUsed: "Just now", status: "online", attn: 0 };
        a.text = "";
        opt.onAddress?.(app, id);
        beginConnect(id);
      });
    }
    function startLocal() {
      const v = s.servers.local;
      if (v.status !== "stopped") return;
      v.status = "starting";
      s.log = ["ade: starting on 127.0.0.1:3100"];
      const lines = [[300, "loading workspace"], [800, "checking agent CLIs: claude, codex, pi"], [1300, "opening local service"], [1800, "ade: ready on http://localhost:3100"]];
      for (const [ms, t] of lines) app.later(ms, () => { s.log.push(t); app.render(); });
      app.later(2000, () => { v.status = "running"; app.report("ADE is running on this computer."); app.render(); });
      app.render();
    }
    function recovered(id) {
      const v = s.servers[id];
      v.status = "online";
      v.attempt = 0;
      s.reconnBusy = null;
      if (app._recon) app.cancel(app._recon);
      app.toast(`${v.name} is back.`);
      app.render();
    }
    function goOffline(id) {
      const v = s.servers[id];
      v.status = "reconnecting";
      v.attempt = 1;
      app.report(`${v.name} went offline. Reconnecting…`);
      app.render();
      app._recon = app.every(() => {
        v.attempt += 1;
        if (v.attempt > 6) return recovered(id);
        app.render();
      }, 2000);
    }

    app.core = function (act, arg, el) {
      switch (act) {
        case "noop": return true;
        case "wc": app.toast({ close: "Mock: this closes the ADE Desktop window.", min: "Mock: this minimises the window.", max: "Mock: this maximises the window." }[arg]); app.render(); return true;
        case "pw-toggle": if (s.conn) { s.conn.show = !s.conn.show; app.focus("pw"); app.render(); } return true;
        case "deny": { const v = s.servers[arg]; v.attn = 0; v.declined = true; app.report(`Declined on ${v.name}.`); app.render(); return true; }
        case "confirm-open": { const [kind, cid] = String(arg).split(":"); s.ui.confirm = { kind, id: cid }; s.ui.tmenu = null; s.ui.smenu = null; app.focus("confirm-cancel"); app.render(); return true; }
        case "confirm-cancel": s.ui.confirm = null; app.render(); return true;
        case "confirm-ok": {
          const c = s.ui.confirm;
          s.ui.confirm = null;
          if (!c) return true;
          const v = s.servers[c.id];
          const name = v ? v.name : "server";
          const leave = () => {
            s.sessions = s.sessions.filter((x) => x !== c.id);
            if (s.ui.rail) s.ui.rail = s.ui.rail.filter((x) => x !== c.id);
            if (s.view === c.id) s.view = s.sessions[0] || "connect";
          };
          if (c.kind === "forget") { s.remembered.delete(c.id); app.toast(`Forgot this device for ${name}. You'll be asked for the password next time.`); }
          if (c.kind === "remove-saved") { leave(); delete s.servers[c.id]; app.toast(`Removed ${name} from saved servers.`); }
          if (c.kind === "remove-rail") { leave(); app.toast(`Removed ${name} from the rail.`); }
          app.render();
          return true;
        }
        case "start-local": startLocal(); return true;
        case "stop-local": s.servers.local.status = "stopped"; s.log = []; app.render(); return true;
        case "connect": beginConnect(arg); return true;
        case "retry": doRetry(arg); return true;
        case "pw-submit": pwSubmit(); return true;
        case "pw-cancel": s.conn = null; opt.onCancel?.(app); app.render(); return true;
        case "addr-submit": addrSubmit(); return true;
        case "back": s.sessions = []; s.view = "connect"; s.conn = null; opt.onBack?.(app); app.render(); return true;
        case "home": s.view = "connect"; opt.onHome?.(app); app.render(); return true;
        case "switch": s.view = arg; opt.onSwitch?.(app, arg); app.render(); return true;
        case "disconnect": {
          s.sessions = s.sessions.filter((x) => x !== arg);
          if (s.view === arg) s.view = s.sessions[0] || "connect";
          opt.onDisconnect?.(app, arg);
          app.render();
          return true;
        }
        case "approve": {
          const v = s.servers[arg];
          v.attn = 0; v.approved = true;
          app.report(`Approved on ${v.name}.`);
          app.render();
          return true;
        }
        case "retry-now": {
          s.reconnBusy = arg;
          app.render();
          app.later(1000, () => recovered(arg));
          return true;
        }
      }
      if (act.startsWith("ade-")) return P.adeAct(app, act, arg);
      return false;
    };

    const run = (act, arg, el, e) => {
      if (opt.act?.(act, arg, app, el, e)) return;
      app.core(act, arg, el);
    };

    host.addEventListener("click", (e) => {
      const t = e.target.closest("[data-act]");
      let changed = false;
      if (opt.dismiss && !e.target.closest("[data-menu],[data-menu-trigger]")) changed = !!opt.dismiss(app, e);
      if (t && !t.disabled && host.contains(t)) run(t.dataset.act, t.dataset.arg, t, e);
      if (!e.target.closest("[data-menu],[data-menu-trigger]") && P.closeAdeMenus(app)) changed = true;
      if (changed) app.render();
    });
    host.addEventListener("contextmenu", (e) => { if (opt.contextmenu?.(e, app)) { e.preventDefault(); app.render(); } });
    host.addEventListener("input", (e) => {
      const name = e.target.dataset?.input;
      if (!name) return;
      if (name === "pw" && s.conn) { s.conn.pw = e.target.value; if (s.conn.error) { s.conn.error = null; e.target.removeAttribute("aria-invalid"); host.querySelector("#pw-err")?.remove(); } }
      else if (name.startsWith("ade-")) { P.adeInput(app, name, e.target.value, e.target); return; }
      else if (name === "addr") { s.addr.text = e.target.value; if (s.addr.error) { s.addr.error = null; app.render(); } }
      opt.onInput?.(name, e.target.value, app);
    });
    host.addEventListener("change", (e) => {
      if (e.target.dataset?.change === "remember" && s.conn) s.conn.remember = e.target.checked;
    });
    host.addEventListener("keydown", (e) => {
      if (opt.keydown?.(e, app)) return;
      if (e.key === "Enter" && !e.isComposing) {
        const t = e.target.closest?.("[data-enter]");
        if (t) { e.preventDefault(); run(t.dataset.enter, t.dataset.arg, t, e); return; }
      }
      if (e.key === "Escape") {
        if (s.ui.confirm) { e.preventDefault(); s.ui.confirm = null; app.render(); return; }
        if (P.closeAdeMenus(app)) { e.preventDefault(); app.render(); return; }
        if (opt.escape?.(app)) { e.preventDefault(); app.render(); return; }
        if (s.conn && s.conn.step === "password") { e.preventDefault(); s.conn = null; opt.onCancel?.(app); app.render(); }
      }
    });
    host.addEventListener("focusin", (e) => { if (!app.rendering && opt.focusin?.(e, app)) app.render(); });
    host.addEventListener("mousedown", (e) => { opt.mousedown?.(e, app); });

    let docKey = null;
    if (kind === "full" && opt.hotkey) {
      docKey = (e) => { if (opt.hotkey(e, app)) { e.preventDefault(); app.render(); } };
      document.addEventListener("keydown", docKey);
    }
    app.destroy = () => {
      for (const id of timers) { clearTimeout(id); clearInterval(id); }
      timers.clear();
      if (docKey) document.removeEventListener("keydown", docKey);
      host.replaceChildren();
    };

    // Scenario timers (Part B, interactive instances only)
    if (kind === "full" && opt.part === "B") {
      if (s.scenario === "offline") app.later(1500, () => goOffline("home"));
      if (s.scenario === "elsewhere")
        app.later(2500, () => {
          const f = s.servers.flex;
          f.attn = 1; f.isNew = true;
          app.report("FLEXTOP: an agent is waiting for you.");
          app.render();
          app.later(2400, () => { f.isNew = false; app.render(); });
        });
    }
    opt.afterInit?.(app);
    app.render();
    return app;
  }
  WS.__createApp = createApp;
  WS.state = () => current && current.s;
  WS.app = () => current;

  /* ------------------------------------------------------------------ */
  /* Page shell                                                          */
  /* ------------------------------------------------------------------ */
  const $ = (sel, root = document) => root.querySelector(sel);
  const SIZE = [1440, 860];
  const injected = new Set();
  const injectCss = (o) => {
    if (!o.css || injected.has(o.id)) return;
    injected.add(o.id);
    const st = document.createElement("style");
    st.dataset.opt = o.id;
    st.textContent = o.css;
    document.head.appendChild(st);
  };
  let current = null; // main app
  let thumbs = [];
  let resizeObs = null;

  function teardown() {
    current?.destroy();
    current = null;
    thumbs.forEach((a) => a.destroy());
    thumbs = [];
    resizeObs?.disconnect();
    resizeObs = null;
  }
  function applyTheme() {
    document.documentElement.setAttribute("data-theme", ctl.theme);
    document.querySelectorAll(".mock").forEach((m) => m.setAttribute("data-mock-theme", ctl.theme));
    document.querySelectorAll("[data-ctl='theme'] button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.v === ctl.theme)));
    document.querySelectorAll("[data-ctl='chrome'] button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.v === ctl.chrome)));
    document.querySelectorAll("[data-ctl='scenario'] button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.v === ctl.scenario)));
    document.querySelectorAll("[data-ctl='fit'] button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.v === ctl.fit)));
  }

  // route: "#3", "#option-3" or "" for the overview
  const parseHash = () => {
    const m = /^#(?:option-)?(\d+)$/.exec(location.hash);
    return m ? Number(m[1]) : 0;
  };

  function renderOverview() {
    teardown();
    $("#view-overview").hidden = false;
    $("#view-option").hidden = true;
    for (const part of ["A", "B"]) {
      const grid = $(`#grid-${part}`);
      grid.replaceChildren();
      for (const o of ordered().filter((x) => x.part === part)) {
        injectCss(o);
        const card = document.createElement("article");
        card.className = "ov-card";
        card.innerHTML = `<a class="ov-thumb" href="#${o.id}" aria-label="Open option ${o.id}, ${o.name}"><div class="ov-thumb-frame"><div class="ov-thumb-mount"></div></div></a>
          <div class="ov-meta"><div class="ov-num">Option ${o.id} · mock${o.id === 2 || o.id === 6 ? " · Chosen" : ""}</div><h3><a href="#${o.id}">${o.name}</a></h3><p>${o.tradeoff}</p></div>`;
        grid.appendChild(card);
        const mount = $(".ov-thumb-mount", card);
        const frameEl = $(".ov-thumb-frame", card);
        mount.style.width = `${SIZE[0]}px`;
        mount.style.height = `${SIZE[1]}px`;
        const mockEl = document.createElement("div");
        mockEl.style.cssText = "width:100%;height:100%";
        mount.appendChild(mockEl);
        thumbs.push(createApp(o, mockEl, "thumb"));
        const fit = () => {
          const sc = frameEl.clientWidth / SIZE[0];
          mount.style.transform = `scale(${sc})`;
          frameEl.style.height = `${SIZE[1] * sc}px`;
        };
        fit();
        frameEl._fit = fit;
        (resizeObs ||= new ResizeObserver((en) => en.forEach((x) => x.target._fit?.()))).observe(frameEl);
      }
    }
    renderCloseups();
    applyTheme();
  }

  function renderCloseups() {
    const host = $("#closeups");
    host.replaceChildren();
    const mk = (title, html, opts = {}) => {
      const fig = document.createElement("figure");
      fig.className = `closeup ${opts.wide ? "is-wide" : ""}`;
      fig.innerHTML = `<figcaption>${title} · mock</figcaption><div class="closeup-box mock" data-closeup inert></div>`;
      host.appendChild(fig);
      const box = $(".closeup-box", fig);
      box.setAttribute("data-mock-theme", ctl.theme);
      box.setAttribute("data-chrome", ctl.chrome);
      box.innerHTML = html;
    };
    const stub = (part = "B", tweak) => {
      const opt = { part, id: 0 };
      const s = freshState(opt);
      s.servers.local.status = "running";
      s.sessions = ["local", "home", "flex"];
      s.servers.home.attn = 1;
      tweak?.(s);
      return { s, opt };
    };
    const wrap = (inner) => `<div class="cu">${inner}</div>`;

    // 1. Server row and card
    const rowsApp = stub("A", (s) => { s.servers.local.status = "starting"; });
    mk("Server row · This computer starting, home-server, FLEXTOP, work-vm offline", wrap(`<div class="panel">${["local", "home", "flex", "work"].map((id) => P.row(rowsApp, id)).join("")}</div>`), { wide: true });
    const cardApp = stub("A", (s) => { s.servers.local.status = "running"; });
    mk("Server card · running, with agents, offline", wrap(`<div class="cu-grid">${["local", "home", "work"].map((id) => P.serverCard(cardApp, id)).join("")}</div>`), { wide: true });

    // 2. Password step
    const pw1 = stub("A", (s) => { s.conn = { id: "home", step: "password", pw: "", remember: true, error: null }; });
    mk("Password step · first ask", wrap(`<div class="panel">${P.passwordForm(pw1)}</div>`));
    const pw2 = stub("A", (s) => { s.conn = { id: "flex", step: "password", pw: "", remember: true, error: "That password isn't right. Ask whoever runs ADE on that machine." }; });
    mk("Password step · wrong password, older server", wrap(`<div class="panel">${P.passwordForm(pw2)}</div>`));

    // 3. Attention dot
    const at = stub("B", (s) => { s.servers.flex.attn = 1; s.servers.flex.isNew = true; s.servers.home.status = "reconnecting"; });
    mk("Attention signal · rail monogram, tab chip, row tag",
      wrap(`<div class="cu-line">
        <div class="cu-item">${P.monogram(at, "local", { active: true })}<span class="note">Active</span></div>
        <div class="cu-item">${P.monogram(stub("B"), "home")}<span class="note">Needs you</span></div>
        <div class="cu-item">${P.monogram(at, "flex")}<span class="note">Just arrived</span></div>
        <div class="cu-item">${P.monogram(at, "home")}<span class="note">Reconnecting</span></div>
        <div class="cu-item">${P.monogram(stub("B", (s) => { s.servers.flex.status = "offline"; }), "flex")}<span class="note">Offline</span></div>
      </div>
      <div class="cu-line" style="margin-top:var(--space-4)"><span class="pillbtn">${P.dot("online")}<b>home-server</b>${P.badge(1)}</span><span class="pillbtn">${P.dot("attention")}<b>Fix terminal poll</b></span>${P.sp("needs", "Needs you")}${P.sp("working", "Working")}${P.sp("ok", "Online")}</div>`));

    // 4. Title-bar switcher
    const sw = stub("B", (s) => { s.view = "local"; s.ui = { menu: false }; });
    const swOpen = stub("B", (s) => { s.view = "local"; s.ui = { menu: true, hl: 1, q: "" }; });
    mk("Title-bar switcher · closed, with attention elsewhere", wrap(`<div class="cu-bar">${P.pill(sw)}<span class="note">Ctrl+K</span></div>`));
    mk("Title-bar switcher · open", `<div class="cu" style="min-height:19rem"><div class="cu-bar" style="position:relative">${P.pill(swOpen)}${P.quickMenu(swOpen)}</div></div>`, { wide: true });
    applyTheme();
  }

  function renderOption(id) {
    const o = registry.get(id);
    if (!o) { location.hash = ""; return; }
    teardown();
    injectCss(o);
    $("#view-overview").hidden = true;
    $("#view-option").hidden = false;
    const list = ordered();
    const idx = list.indexOf(o);
    const prev = list[(idx - 1 + list.length) % list.length];
    const next = list[(idx + 1) % list.length];
    $("#opt-prev").href = `#${prev.id}`;
    $("#opt-prev").textContent = `‹ ${prev.id}. ${prev.name}`;
    $("#opt-next").href = `#${next.id}`;
    $("#opt-next").textContent = `${next.id}. ${next.name} ›`;
    $("#opt-jump").innerHTML = list.map((x) => `<a href="#${x.id}" ${x === o ? 'aria-current="page"' : ""} title="${x.name}" aria-label="Option ${x.id}, ${x.name}">${x.id}</a>`).join("");
    $("#opt-eyebrow").textContent = `Option ${o.id}${o.id === 2 || o.id === 6 ? " · Chosen" : ""} · Part ${o.part}: ${o.part === "A" ? "Connect screen" : "Working with several servers"}`;
    $("#opt-title").textContent = o.name;
    $("#opt-tradeoff").textContent = o.tradeoff;
    $("#opt-notes").innerHTML = (o.notes || []).map((n) => `<li>${n}</li>`).join("");
    $("#ctl-scenario").hidden = o.part !== "B";
    $("#hint-A").hidden = o.part !== "A";
    $("#hint-B").hidden = o.part !== "B";

    const stage = $("#stage");
    const frameEl = $("#stage-frame");
    const mount = document.createElement("div");
    const mockEl = document.createElement("div");
    mockEl.style.cssText = "width:100%;height:100%";
    mount.appendChild(mockEl);
    frameEl.replaceChildren(mount);
    const fit = () => {
      const sc = ctl.fit === "fit" ? Math.min(1, stage.clientWidth / SIZE[0]) : 1;
      mount.style.width = `${SIZE[0]}px`;
      mount.style.height = `${SIZE[1]}px`;
      mount.style.transform = `scale(${sc})`;
      frameEl.style.width = `${SIZE[0] * sc}px`;
      frameEl.style.height = `${SIZE[1] * sc}px`;
      $("#scale-note").textContent = sc < 1 ? `Shown at ${Math.round(sc * 100)}% to fit` : "Shown at 100%";
    };
    $("#mock-size").textContent = `Mock ADE Desktop · ${SIZE[0]} × ${SIZE[1]} · sample data only`;
    current = createApp(o, mockEl, "full");
    current.onReport = (t) => { $("#readout").textContent = t; };
    $("#readout").textContent = "";
    fit();
    resizeObs = new ResizeObserver(fit);
    resizeObs.observe(stage);
    current._fit = fit;
    applyTheme();
  }

  function rebuild() {
    const id = parseHash();
    if (id) renderOption(id);
    else renderOverview();
  }
  function route() {
    const id = parseHash();
    if (id) {
      if (ctl.scenario !== "normal" && registry.get(id)?.part !== "B") ctl.scenario = "normal";
      renderOption(id);
      window.scrollTo({ top: 0 });
    } else renderOverview();
  }

  function wireControls() {
    const seg = (name, fn) => document.querySelectorAll(`[data-ctl='${name}']`).forEach((g) => g.addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) fn(b.dataset.v); }));
    seg("theme", (v) => { ctl.theme = v; if (current) { current.s.theme = v; current.render(); } thumbs.forEach((a) => { a.s.theme = v; a.render(); }); applyTheme(); if (!parseHash()) renderCloseups(); });
    seg("chrome", (v) => { ctl.chrome = v; if (current) { current.s.chrome = v; current.render(); } thumbs.forEach((a) => { a.s.chrome = v; a.render(); }); applyTheme(); if (!parseHash()) renderCloseups(); });
    seg("scenario", (v) => { ctl.scenario = v; rebuild(); });
    seg("fit", (v) => { ctl.fit = v; applyTheme(); current?._fit?.(); });
    $("#ctl-reset").addEventListener("click", () => { rebuild(); $("#ctl-reset").focus(); });
  }

  WS.start = function () {
    wireControls();
    window.addEventListener("hashchange", route);
    document.documentElement.setAttribute("data-theme", ctl.theme);
    route();
  };
})();

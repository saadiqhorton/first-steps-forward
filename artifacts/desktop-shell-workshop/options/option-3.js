/* Option 3: Split. This computer is a large card on the left; other machines on the right. */
(function () {
  const P = WS.parts;
  const esc = WS.esc;
  WS.defineOption({
    id: 3,
    part: "A",
    name: "Split",
    tradeoff: "Starting ADE on this computer gets the room it deserves, but a second column makes the screen busier when you only want a remote.",
    notes: [
      "<b>This computer is its own card.</b> Start ADE, Stop, Connect; port, version and password state are always visible.",
      "<b>Log tail</b> shows while starting, so the 2 second wait isn't a spinner. It stays as the last output once running.",
      "<b>Other machines</b> is one list: found on the network and Tailscale, then Saved, each row tagged by where it came from.",
      "<b>Add</b> opens the address field in place. A typed address shows its password step there; a discovered one shows it under its row.",
      "<b>Retry</b> sits on the offline row, as in Option 1.",
    ],
    thumb(s) { s.servers.local.status = "starting"; s.log = ["ade: starting on 127.0.0.1:3100", "loading workspace", "checking agent CLIs: claude, codex, pi"]; s.ui.adding = true; },
    connect(app) {
      const s = app.s;
      const v = s.servers.local;
      const c = s.conn;
      const connecting = c && c.id === "local";
      const st = { stopped: ["stopped", "Not running", "Start ADE to use ADE on this computer."], starting: ["starting", "Starting…", "This takes about two seconds."], running: ["running", "Running", "ADE is ready on this computer."] }[v.status];
      const primary =
        v.status === "stopped" ? `<button type="button" class="btn-md btn-amber" data-act="start-local" data-fk="start">Start ADE</button>`
        : v.status === "starting" ? `<button type="button" class="btn-md btn-amber" disabled>Starting…</button>`
        : `<button type="button" class="btn-md btn-amber" data-act="connect" data-arg="local" data-fk="connect-local" ${connecting ? "disabled" : ""}>${connecting ? "Connecting…" : "Connect"}</button><button type="button" class="btn-md btn-quiet" data-act="stop-local">Stop</button>`;
      const log = s.log.length ? s.log : v.status === "stopped" ? [] : ["ade: ready on http://localhost:3100"];
      const typedForm = c && s.servers[c.id].group === "typed" && (c.step === "password" || c.viaPw);
      const others = Object.values(s.servers).filter((x) => x.id !== "local" && x.group !== "typed");
      const rows = others.map((x) => P.row(app, x.id, { group: true })).join("");
      return `<div class="screen o3"><div class="o3-grid">
        <section class="o3-card" aria-label="This computer">
          <div class="o3-top"><div><h1>This computer</h1><p class="mono">${esc(v.addr)}</p></div>${P.srvStatus(app, v)}</div>
          <dl class="facts"><dt>Status</dt><dd data-role="local-status">${st[1]}</dd><dt>Address</dt><dd class="mono" style="color:var(--foreground)">${esc(v.addr)}</dd><dt>Version</dt><dd>ADE ${v.ver}</dd><dt>Password</dt><dd>None. It's this machine.</dd></dl>
          <p class="note">${st[2]}</p>
          <div class="o3-actions">${primary}</div>
          <div class="deck o3-log" role="log" aria-label="ADE output">${log.length ? log.slice(-5).map((l) => `<div>${esc(l)}</div>`).join("") : '<div style="opacity:var(--opacity-disabled)">No output yet.</div>'}</div>
        </section>
        <section class="o3-others" aria-label="Other machines">
          <div class="o3-head"><h2>Other machines</h2><button type="button" class="btn-sm btn-quiet" data-act="add-toggle" data-fk="add" aria-expanded="${!!s.ui.adding}">${P.icons.plus}Add</button></div>
          ${s.ui.adding ? `<div class="panel o3-add" data-role="add-panel"><div style="padding:var(--space-3) var(--space-4) var(--space-2)">${P.addressField(app, { placeholder: "Address, host:port or https URL" })}${P.addrMsg(app)}</div>${typedForm ? P.passwordForm(app) : ""}</div>` : ""}
          <div class="panel o3-list" data-keep-scroll="o3-list">${rows}</div>
        </section>
      </div></div>`;
    },
    act(act, arg, app) {
      if (act === "add-toggle") { app.s.ui.adding = !app.s.ui.adding; app.focus(app.s.ui.adding ? "addr" : "add"); app.render(); return true; }
      return false;
    },
    onConnected(app) { app.s.ui = {}; },
    onBack(app) { app.s.ui = {}; },
    css: `
      .opt-3 .o3-grid { display: grid; grid-template-columns: minmax(0, 5fr) minmax(0, 6fr); gap: var(--space-6); width: min(100%, 76rem); margin: 0 auto; padding: var(--space-10) var(--space-8); align-items: start; }
      .opt-3 .o3-card { display: grid; gap: var(--space-4); padding: var(--space-6); border-radius: var(--radius-surface); background: var(--surface); border: var(--border-width-hairline) solid var(--border); }
      .opt-3 .o3-top { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--space-3); }
      .opt-3 .o3-top h1 { font-family: var(--font-display); font-size: var(--text-xl); font-weight: var(--font-weight-medium); letter-spacing: -0.02em; line-height: 1.15; }
      .opt-3 .o3-actions { display: flex; gap: var(--space-2); }
      .opt-3 .o3-log { min-height: 8rem; }
      .opt-3 .o3-others { display: grid; gap: var(--space-3); align-content: start; }
      .opt-3 .o3-head { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); min-height: 1.75rem; }
      .opt-3 .o3-head h2 { font-family: var(--font-display); font-size: var(--text-base); font-weight: var(--font-weight-medium); }
    `,
  });
})();

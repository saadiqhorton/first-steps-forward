/* Option 4: Cards. A grid of server cards plus an Add server card; the password step is a dialog. */
(function () {
  const P = WS.parts;
  const esc = WS.esc;
  WS.defineOption({
    id: 4,
    part: "A",
    name: "Cards",
    tradeoff: "Each server shows status, version, agents and last used at a glance, but it spends the most space per server and gets long with many.",
    notes: [
      "<b>One card per machine</b> with the four facts you'd otherwise open it to learn: status, version, agents running, last used.",
      "<b>Add server</b> is the last card and holds the address field, so adding looks like the other cards.",
      "<b>Password step is a dialog</b> over the grid: it's a decision with a clear Cancel, and the card behind stays in view.",
      "<b>Typing an address</b> in the Add card shows the failure under the field, in the card.",
      "<b>Start ADE</b> is the action on the This computer card.",
    ],
    thumb(s) { s.servers.local.status = "running"; },
    connect(app) {
      const s = app.s;
      const c = s.conn;
      const ids = Object.values(s.servers).filter((v) => v.group !== "typed").map((v) => v.id);
      const dlg = c && (c.step === "password" || c.viaPw);
      const v = dlg ? s.servers[c.id] : null;
      return `<div class="screen" data-keep-scroll="o4" ${dlg ? "inert" : ""}><div class="o4-wrap">
        <div class="lede-block"><h1>Your servers</h1><p>Pick one to open its ADE. Servers on your network and Tailscale appear on their own.</p></div>
        <div class="o4-grid">
          ${ids.map((id) => P.serverCard(app, id)).join("")}
          <article class="scard o4-add" aria-label="Add server"><div class="scard-head"><h3>${P.icons.plus}Add server</h3></div>
            <p class="note">Type an IP address, host:port or an https URL.</p>${P.addressField(app, { placeholder: "192.168.1.40", noButton: true })}${P.addrMsg(app)}
            <div class="scard-foot"><span class="note">Press Enter to connect</span><span class="srv-act"><button type="button" class="btn-sm btn-quiet" data-act="addr-submit" data-fk="addr-go" ${s.addr.busy ? "disabled" : ""}>Connect</button></span></div></article>
        </div></div></div>
        ${dlg ? `<div class="m-scrim" data-role="dialog">${P.passwordForm(app, { dialog: true })}</div>` : ""}`;
    },
    css: `
      .opt-4 .o4-wrap { width: min(100%, 72rem); margin: 0 auto; padding: var(--space-10) var(--space-8) var(--space-12); display: grid; gap: var(--space-6); align-content: start; }
      .opt-4 .o4-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(17rem, 1fr)); gap: var(--space-4); }
      .opt-4 .o4-add { border-style: dashed; background: transparent; align-content: space-between; }
      .opt-4 .o4-add:hover { box-shadow: none; }
      .opt-4 .o4-add .addr-row .input { height: 2.25rem; }
    `,
  });
})();

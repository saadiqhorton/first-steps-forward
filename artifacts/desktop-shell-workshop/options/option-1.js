/* Option 1: Launcher. One centred column; address on top, then grouped rows.
 * Layout lives in P.launcher (shared with Part B's connect screen). */
WS.defineOption({
  id: 1,
  part: "A",
  name: "Launcher",
  tradeoff: "Everything is on one scannable list, so nothing is hidden, but a long network list pushes Saved below the fold.",
  notes: [
    "<b>Address first.</b> The field is the first thing you reach; Enter connects.",
    "<b>Password step opens inside the row</b> you chose, so the server name stays in view. A typed address opens it under the field.",
    "<b>Start ADE</b> is a button on the This computer row; the dot goes hollow, pulsing, then solid.",
    "<b>Offline</b> rows show Retry; the sub-line says when you last used it.",
    "<b>Version note</b> is one quiet line on FLEXTOP's row: no block, no warning colour.",
  ],
  connect(app) {
    return WS.parts.launcher(app);
  },
  thumb(s) {
    s.servers.local.status = "running";
  },
});

/** `GET /api/devices` and `DELETE /api/devices/:id`: the paired devices (ADR 0006). */
export async function devices(ctx) {
  const { req, res, parts, json } = ctx;
  if (parts[0] !== "devices") return false;
  if (req.method === "GET" && parts.length === 1) {
    const current = ctx.currentDevice?.id;
    return json(res, 200, {
      devices: ctx.devices.list().map(({ id, name, createdAt, lastSeenAt }) => ({
        id,
        name,
        createdAt,
        lastSeenAt,
        current: id === current,
      })),
    });
  }
  if (req.method === "DELETE" && parts.length === 2) {
    if (!ctx.devices.remove(parts[1])) return json(res, 404, { error: "No such device." });
    // Open streams end now; this request's own connection closes once its answer is sent.
    ctx.closeDeviceConnections(parts[1], req.socket);
    res.statusCode = 204;
    res.setHeader("connection", "close");
    res.setHeader("cache-control", "no-store");
    res.end();
    ctx.handled = true;
    return true;
  }
  res.setHeader("allow", "GET, DELETE");
  return json(res, 405, { error: "Use GET or DELETE." });
}

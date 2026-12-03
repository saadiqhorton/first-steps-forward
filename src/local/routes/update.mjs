/**
 * `/api/update`: update ADE itself from npm. Host tools: ade-local.mjs lets only this machine
 * or a paired device over TLS reach it (the shared token alone gets 403).
 *   GET  /api/update        what is installed, what is newer, and the update in progress
 *   POST /api/update/check  ask the npm registry now
 *   POST /api/update/start  install the newer version, then restart once no agent is working
 */
export async function update(ctx) {
  const { req, res, parts, json, selfUpdate } = ctx;
  if (parts[0] !== "update") return false;
  res.setHeader("cache-control", "no-store");
  if (parts.length === 1 && req.method === "GET") return json(res, 200, await selfUpdate.refresh());
  if (parts.length === 2 && req.method === "POST") {
    if (parts[1] === "check") return json(res, 200, await selfUpdate.refresh({ force: true }));
    if (parts[1] === "start") {
      const result = await selfUpdate.start();
      return result.ok
        ? json(res, 202, result.status)
        : json(res, result.code ?? 409, { ...result.status, error: result.error });
    }
  }
  return json(res, 404, { error: "Not found." });
}

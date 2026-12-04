import { busySessions } from "../customize/switch.mjs";
import { body } from "../http.mjs";

/**
 * `POST /api/shutdown`: stop ADE on this computer (ADE Desktop's Stop on "This computer").
 * Host tool: ade-local.mjs lets only this machine or a paired device over TLS reach it (the
 * shared token alone gets 403). While agents are working it answers 409 with how many, unless
 * the body says `{ "force": true }`. It answers first, then stops (ctx.shutdown).
 */
export async function shutdown(ctx) {
  const { req, res, parts, json, state } = ctx;
  if (parts[0] !== "shutdown") return false;
  if (parts.length !== 1) return json(res, 404, { error: "Not found." });
  if (req.method !== "POST") {
    res.setHeader("allow", "POST");
    return json(res, 405, { error: "Use POST." });
  }
  const data = await body(req);
  const working = busySessions(state.sessions);
  if (working > 0 && data?.force !== true)
    return json(res, 409, {
      error: `${working} agent${working === 1 ? " is" : "s are"} working. Stopping ADE stops ${working === 1 ? "it" : "them"}.`,
      working,
    });
  res.once("finish", () => setImmediate(() => void ctx.shutdown()));
  return json(res, 202, { ok: true, stopping: true, working });
}

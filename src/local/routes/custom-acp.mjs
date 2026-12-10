import { body } from "../http.mjs";
import { CustomAcpError, customAcpStore, publicCustomAcp } from "../custom-acp.mjs";

/** `/api/custom-acp`: list, add, change and remove user-supplied ACP harnesses. Host-only. */
export async function customAcp(ctx) {
  const { req, res, parts, json } = ctx;
  if (parts[0] !== "custom-acp") return false;
  const store = ctx.customAcp ?? customAcpStore(ctx.DATA_DIR);
  const id = parts[1];
  try {
    if (!id && req.method === "GET") return json(res, 200, { agents: await store.listPublic() });
    if (!id && req.method === "POST") {
      const agent = await store.create(await body(req));
      // eslint-disable-next-line ade/no-swallowed-error -- best-effort follow-up; caller does not own a user-visible failure path
      await ctx.agentStatus?.().catch(() => {});
      return json(res, 201, { agent: publicCustomAcp(agent) });
    }
    if (id && parts.length === 2 && req.method === "PATCH") {
      const agent = await store.update(id, await body(req));
      // eslint-disable-next-line ade/no-swallowed-error -- best-effort follow-up; caller does not own a user-visible failure path
      await ctx.agentStatus?.().catch(() => {});
      return json(res, 200, { agent: publicCustomAcp(agent) });
    }
    if (id && parts.length === 2 && req.method === "DELETE") {
      await store.remove(id);
      // eslint-disable-next-line ade/no-swallowed-error -- best-effort follow-up; caller does not own a user-visible failure path
      await ctx.agentStatus?.().catch(() => {});
      return json(res, 200, { ok: true });
    }
  } catch (error) {
    if (error instanceof CustomAcpError)
      return json(res, error.status, { error: error.message, code: error.code });
    if (error?.status === 413 || error instanceof SyntaxError)
      return json(res, error.status ?? 400, {
        error: error.status === 413 ? error.message : "The request was not valid JSON.",
      });
    return json(res, 500, { error: error?.message ?? "Custom ACP harnesses could not be read." });
  }
  return false;
}

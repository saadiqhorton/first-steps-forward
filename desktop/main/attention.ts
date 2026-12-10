// "An agent needs you": ADE's own signal. GET /api/bootstrap (the call ADE's UI makes
// first) lists sessions, and a session waiting on you carries `pendingPermissions` (an
// approval) or `pendingDevCommand` (a dev-command approval); the web UI's badge counts
// the same fields (src/components/ade/SessionView.tsx). The badge is the number of
// sessions waiting. Signed out, offline or an older shape means 0: never a guess.

export function countAttention(bootstrap: unknown): number {
  if (!bootstrap || typeof bootstrap !== "object") return 0;
  const sessions = (bootstrap as Record<string, unknown>)["sessions"];
  if (!Array.isArray(sessions)) return 0;
  let waiting = 0;
  for (const s of sessions) {
    if (!s || typeof s !== "object") continue;
    const session = s as Record<string, unknown>;
    const permissions = session["pendingPermissions"];
    if ((Array.isArray(permissions) && permissions.length > 0) || (session["pendingDevCommand"] && typeof session["pendingDevCommand"] === "object")) waiting++;
  }
  return waiting;
}

export const ATTENTION_MS = 30_000;
const FETCH_TIMEOUT_MS = 5000;

/** Fetch with a server's own session (its cookies ride along) and count what waits. */
export async function fetchAttention(origin: string, fetchImpl: typeof fetch): Promise<number> {
  try {
    const response = await fetchImpl(new URL("/api/bootstrap", origin), {
      headers: { accept: "application/json" },
      redirect: "manual",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (response.status !== 200) {
      // eslint-disable-next-line ade/no-swallowed-error -- teardown already in progress; missing peer is expected
      await response.body?.cancel().catch(() => undefined);
      return 0;
    }
    return countAttention(await response.json());
  } catch {
    return 0;
  }
}

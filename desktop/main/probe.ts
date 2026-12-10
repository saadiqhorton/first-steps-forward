// "Is it ADE?" Newer servers answer the public GET /api/hello ({ ade: true, name, version,
// pairing, tls }). Older ones return 404 or 401 there, so the probe falls back to the page
// rule ADE itself uses to recognise other ADE instances (src/local/ade-self.mjs): GET /
// serves an HTML page whose title contains ADE. The page is public; ADE's API needs sign-in.
import { parseHello, type Hello } from "../shared/discovery.ts";

export type ProbeResult =
  | { kind: "ade"; title: string; hello: Hello | null }
  | { kind: "not-ade"; status: number; title: string }
  | { kind: "unreachable"; reason: string };

export const PROBE_TIMEOUT_MS = 2500;
const MAX_BYTES = 512 * 1024;

async function readCapped(response: Response): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (total < MAX_BYTES) {
    const { done, value } = await reader.read();
    if (done || !value) break;
    chunks.push(value);
    total += value.byteLength;
  }
  // eslint-disable-next-line ade/no-swallowed-error -- teardown already in progress; missing peer is expected
  await reader.cancel().catch(() => undefined);
  return Buffer.concat(chunks).toString("utf8");
}

export function titleOf(html: string): string {
  return (/<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1] ?? "").replace(/\s+/g, " ").trim();
}

export function isAdeTitle(title: string): boolean {
  return /ADE/i.test(title);
}

export type ProbeFn = (origin: string, options?: { timeoutMs?: number }) => Promise<ProbeResult>;

type Options = { timeoutMs?: number; fetchImpl?: typeof fetch };

function failure(error: unknown): ProbeResult {
  const err = error as { name?: string; cause?: { code?: string }; message?: string };
  const reason = err.name === "TimeoutError" ? "timeout" : (err.cause?.code ?? err.message ?? "error");
  return { kind: "unreachable", reason };
}

/** `GET /api/hello`: the hello, `null` when the server has none (404, 401, not JSON, not ADE's). */
async function fetchHello(origin: string, fetchImpl: typeof fetch, signal: AbortSignal): Promise<Hello | null> {
  const response = await fetchImpl(new URL("/api/hello", origin), {
    redirect: "manual",
    headers: { accept: "application/json" },
    signal,
  });
  try {
    if (response.status !== 200 || !/json/i.test(response.headers.get("content-type") ?? "")) return null;
    return parseHello(JSON.parse(await readCapped(response)));
  } catch {
    return null;
  } finally {
    // eslint-disable-next-line ade/no-swallowed-error -- teardown already in progress; missing peer is expected
    await response.body?.cancel().catch(() => undefined);
  }
}

export async function probeAde(origin: string, { timeoutMs = PROBE_TIMEOUT_MS, fetchImpl = fetch }: Options = {}): Promise<ProbeResult> {
  // One deadline for both requests, so a slow server costs `timeoutMs`, not twice that.
  const signal = AbortSignal.timeout(timeoutMs);
  let hello: Hello | null;
  try {
    hello = await fetchHello(origin, fetchImpl, signal);
  } catch (error) {
    return failure(error); // nothing answers: the page probe would only wait again
  }
  if (hello) return { kind: "ade", title: "", hello };
  let response: Response;
  try {
    response = await fetchImpl(new URL("/", origin), { redirect: "follow", headers: { accept: "text/html" }, signal });
  } catch (error) {
    return failure(error);
  }
  try {
    const type = response.headers.get("content-type") ?? "";
    const html = response.ok && /html/i.test(type) ? await readCapped(response) : "";
    // eslint-disable-next-line ade/no-swallowed-error -- teardown already in progress; missing peer is expected
    if (!html) await response.body?.cancel().catch(() => undefined);
    const title = titleOf(html);
    if (response.status === 200 && isAdeTitle(title)) return { kind: "ade", title, hello: null };
    return { kind: "not-ade", status: response.status, title };
  } catch (error) {
    return { kind: "unreachable", reason: (error as Error).message };
  }
}

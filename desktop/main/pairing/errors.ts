// What can go wrong while pairing, in the words the connect screen shows.
export type PairFailureKind =
  | "wrong-password"
  | "rate-limit"
  | "pairing-off"
  | "mismatch"
  | "unreachable"
  | "server-error";

export class PairError extends Error {
  readonly kind: PairFailureKind;
  readonly retryAfter: number | undefined;
  constructor(kind: PairFailureKind, message: string, retryAfter?: number) {
    super(message);
    this.name = "PairError";
    this.kind = kind;
    this.retryAfter = retryAfter;
  }
}

export const WRONG_PASSWORD = "Wrong password.";
export const PAIRING_OFF = "Pairing is off on that computer. Run `ade password` on it first.";
export const MISMATCH =
  "This isn't the server it says it is: its certificate doesn't match the one it announced. Nothing was paired.";

/** "Too many tries. Try again in 2 minutes." The server's lockout is whole minutes at most an hour. */
export function rateLimitMessage(retryAfterSeconds: number): string {
  const minutes = Math.max(1, Math.ceil(retryAfterSeconds / 60));
  return `Too many tries. Try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`;
}

/** The failure an ADE pairing answer means (`status` and its JSON body), or null for success. */
export function failureFor(status: number, body: unknown): PairError | null {
  if (status >= 200 && status < 300) return null;
  const record = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const serverText = typeof record["error"] === "string" ? record["error"] : "";
  if (status === 401) return new PairError("wrong-password", WRONG_PASSWORD);
  if (status === 429) {
    const raw = Number(record["retryAfter"]);
    const seconds = Number.isFinite(raw) && raw > 0 ? raw : 60;
    return new PairError("rate-limit", rateLimitMessage(seconds), seconds);
  }
  if (status === 404) return new PairError("pairing-off", PAIRING_OFF);
  return new PairError("server-error", serverText ? `The server said: ${serverText}` : `The server answered with HTTP ${status}.`);
}

/** A transport failure (nothing answered, timeout, reset), said honestly. */
export function unreachableError(display: string, cause: unknown): PairError {
  const code = (cause as { code?: string } | null)?.code;
  return new PairError("unreachable", `Couldn't reach ${display}${code ? ` (${code})` : ""}. Check ADE is running there with \`ade --remote\`.`);
}

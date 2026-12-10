/**
 * Stream teardown helpers. When close/exit already reports the real failure,
 * a mid-write EPIPE (or similar) must not become an uncaughtException.
 *
 * Prefer `ignoreSupersededStreamError` over `.on("error", () => {})`. Agents
 * copy the empty form and hide real failures; `scripts/check-swallowed-errors.mjs`
 * fails on new empty error listeners outside this module.
 */

/**
 * Attach a no-op error listener when the stream's close/exit path is the story.
 * @param {NodeJS.EventEmitter | null | undefined} stream
 * @param {string} reason why this write/socket error is superseded (min 8 chars)
 */
export function ignoreSupersededStreamError(stream, reason) {
  if (typeof reason !== "string" || reason.trim().length < 8) {
    throw new Error(
      "ignoreSupersededStreamError requires a reason (why close/exit supersedes this error)",
    );
  }
  stream?.on?.("error", () => {});
}

// The npm invocations behind `npm run desktop` / `desktop:dist` (scripts/desktop.mjs). Kept apart
// so the argument building is testable: every invocation is an argv array for cross-spawn, never
// a shell string, so a path with spaces or a forwarded `&` / `"` is passed through untouched.
const DIST = { linux: "linux", win32: "win", darwin: "mac" };

/** @returns {{ ok: true, target: string } | { ok: false, usage: string }} */
export function desktopTarget(mode = "dev", platform = process.platform) {
  const target =
    mode === "dev" ? "dev" : mode === "dist" && DIST[platform] ? `dist:${DIST[platform]}` : null;
  return target
    ? { ok: true, target }
    : {
        ok: false,
        usage: `Usage: node scripts/desktop.mjs [dev|dist] (dist is not supported on ${platform})`,
      };
}

/** Argument arrays for `npm`, run in order. */
export const desktopInstallArgs = (desktop) => ["--prefix", desktop, "ci"];
export const desktopRunArgs = (desktop, target, extra = []) => [
  "--prefix",
  desktop,
  "run",
  target,
  ...(extra.length ? ["--", "--", ...extra] : []),
];

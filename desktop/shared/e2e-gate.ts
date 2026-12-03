/**
 * Test-only switches (ADE_DESKTOP_E2E=1: a fake keyring, http update feeds, fixture speech
 * manifests, a forced AppImage updater, recorded external opens) must never work in a packaged
 * build, whatever the environment says. Every gate goes through here.
 */
export function e2eEnabled(env: Record<string, string | undefined>, isPackaged: boolean): boolean {
  return !isPackaged && env["ADE_DESKTOP_E2E"] === "1";
}

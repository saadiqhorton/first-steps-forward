// Where ADE Desktop keeps its saved servers, pairing credentials, settings and logs.
// Electron names this folder after productName by default, so renaming the app would
// silently move it and existing users would lose their servers. It stays "ADE Desktop".
import path from "node:path";

export const USER_DATA_FOLDER = "ADE Desktop";

/** ADE_DESKTOP_USER_DATA (tests, side-by-side runs) wins; otherwise appData/"ADE Desktop". */
export function userDataDir(appData: string, env: Record<string, string | undefined>): string {
  const override = env["ADE_DESKTOP_USER_DATA"];
  return override ? path.resolve(override) : path.join(appData, USER_DATA_FOLDER);
}

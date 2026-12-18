// Where FSF Desktop keeps its saved servers, pairing credentials, settings and logs.
// Electron names this folder after productName by default, so pinning it here keeps the
// folder stable when productName changes. It stays "FSF Desktop".
import path from "node:path";

export const USER_DATA_FOLDER = "FSF Desktop";

/** FSF_DESKTOP_USER_DATA (tests, side-by-side runs) wins; otherwise appData/"FSF Desktop". */
export function userDataDir(appData: string, env: Record<string, string | undefined>): string {
  const override = env["FSF_DESKTOP_USER_DATA"];
  return override ? path.resolve(override) : path.join(appData, USER_DATA_FOLDER);
}

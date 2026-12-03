// `ade password`: sets or changes the ADE password that pairs ADE Desktop with this ADE, and
// `ade password --off` turns pairing off. The prompts are injected so tests never need a TTY.
import { ensureCertificate } from "./tls-cert.mjs";
import {
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  pairingFileExists,
  readPairing,
  removePairing,
  setPassword,
} from "./pairing.mjs";

/**
 * Reads one line from the terminal without echoing it. Needs a TTY.
 * @param {string} question
 * @param {{ input?: NodeJS.ReadStream, output?: NodeJS.WriteStream }} [streams]
 * @returns {Promise<string>}
 */
export function readSecret(question, { input = process.stdin, output = process.stderr } = {}) {
  return new Promise((resolve, reject) => {
    let typed = "";
    output.write(question);
    input.setRawMode(true);
    input.resume();
    input.setEncoding("utf8");
    const finish = (action) => {
      input.off("data", onData);
      input.setRawMode(false);
      input.pause();
      output.write("\n");
      action();
    };
    // Escape sequences (arrow keys, Home, End ...) arrive as ESC [ ... final or ESC O x, possibly
    // split across chunks; none of their bytes belong to the password.
    let escape = /** @type {null | "esc" | "csi" | "ss3"} */ (null);
    const onData = (chunk) => {
      for (const char of chunk) {
        if (escape === "esc") {
          escape = char === "[" ? "csi" : char === "O" ? "ss3" : null;
          continue;
        }
        if (escape === "csi") {
          if (char >= "@" && char <= "~") escape = null;
          continue;
        }
        if (escape === "ss3") {
          escape = null;
          continue;
        }
        if (char === "\u001b") escape = "esc";
        else if (char === "\r" || char === "\n" || char === "\u0004")
          return finish(() => resolve(typed));
        else if (char === "\u0003") return finish(() => reject(new Error("Cancelled.")));
        else if (char === "\u007f" || char === "\b") typed = typed.slice(0, -1);
        else if (char >= " ") typed += char;
      }
    };
    input.on("data", onData);
  });
}

/**
 * @param {{
 *   dataDir: string,
 *   off?: boolean,
 *   interactive: boolean,
 *   prompt?: (question: string) => Promise<string>,
 *   log?: (line: string) => void,
 *   error?: (line: string) => void,
 *   fingerprint?: () => Promise<string>,
 *   connectTo?: string,
 * }} options `connectTo` is the address ADE Desktop should connect to (shown after setting a
 *   password); `interactive` is whether stdin is a terminal; `fingerprint` defaults to this ADE's
 *   own certificate (made if it does not exist yet)
 * @returns {Promise<number>} the exit code
 */
export async function runPasswordCommand({
  dataDir,
  off = false,
  interactive,
  prompt = readSecret,
  log = console.log,
  error = console.error,
  fingerprint = async () => (await ensureCertificate(dataDir)).fingerprint,
  connectTo = "this computer's address",
}) {
  if (off) {
    log(
      removePairing(dataDir)
        ? "ADE password removed. ADE Desktop can no longer pair with this ADE; devices already paired keep working."
        : "No ADE password was set.",
    );
    return 0;
  }
  if (!interactive) {
    error(
      "ade password asks for the password without showing it, so it needs a terminal. Run it in one; it cannot read the password from a pipe or a script.",
    );
    return 1;
  }
  try {
    const first = await prompt("New ADE password: ");
    if (first.length < MIN_PASSWORD_LENGTH) {
      error(`The password needs at least ${MIN_PASSWORD_LENGTH} characters.`);
      return 1;
    }
    if (first.length > MAX_PASSWORD_LENGTH) {
      error("That password is too long.");
      return 1;
    }
    if ((await prompt("Type it again: ")) !== first) {
      error("The two passwords do not match. Nothing was changed.");
      return 1;
    }
    const changing = !!readPairing(dataDir);
    await setPassword({ dataDir, password: first, fingerprint: await fingerprint() });
    log(
      changing
        ? "ADE password changed. Devices already paired keep working."
        : `Pairing is on. Start ADE with \`ade --remote\`, then in ADE Desktop connect to ${connectTo} and enter this password.`,
    );
    return 0;
  } catch (cause) {
    error(
      cause?.message === "Cancelled."
        ? "Cancelled. Nothing was changed."
        : `Could not set the password: ${cause?.message ?? cause}`,
    );
    return 1;
  }
}

/** Whether the "set a password" tip is due: no pairing file yet. @param {string} dataDir */
export const needsPasswordTip = (dataDir) => !pairingFileExists(dataDir);

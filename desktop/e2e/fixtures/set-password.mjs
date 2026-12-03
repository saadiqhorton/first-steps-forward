// `ade password` for a scratch ADE: runs the real command with injected prompts against the
// data folder given as argv[2]. The password comes from ADE_E2E_PASSWORD. HOME/USERPROFILE are
// already the scratch home (the caller sets them), and the certificate is made in that folder.
import { runPasswordCommand } from "../../../src/local/password-cli.mjs";

const dataDir = process.argv[2];
const password = process.env.ADE_E2E_PASSWORD;
if (!dataDir || !password) {
  console.error("usage: ADE_E2E_PASSWORD=… node set-password.mjs <dataDir>");
  process.exit(2);
}
const answers = [password, password];
process.exitCode = await runPasswordCommand({
  dataDir,
  interactive: true,
  prompt: async () => answers.shift() ?? "",
  log: () => {},
  error: (line) => console.error(line),
});

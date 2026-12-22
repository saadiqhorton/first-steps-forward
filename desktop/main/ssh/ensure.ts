// The remote side of an SSH host: constant POSIX `sh` scripts. One ssh run carries the whole session
// (`ssh -L ... -- <target> sh -c <SESSION_SCRIPT> sh <port> <floor>`, built in args.ts). The session runs:
//   PROBE    checks Node, finds fsf and asks whether the port already answers as FSF. Starts nothing.
//   INSTALL  runs `npm i -g`, and only after the user's `install` answer (never `skip`).
//   START    starts fsf and waits for its hello, only when the port does not already answer as FSF.
// Then it holds the session open reading stdin. The first line after the install question is that
// answer. A later `ssh-ed25519 ...` line is a public key the Desktop sends for key sign-in (Phase 5).
// No user text is in any script. The Desktop reads only lines that start `FSF-`; the rest is the Output
// view. A run is connected only when it printed `FSF-STEP hello up` (tunnel.ts decides "up").
// Node's version is compared here, against the engines floor of the root package.json (read at
// build time), never inside a script.
import rootPackage from "../../../package.json" with { type: "json" };

/** Seconds START polls hello after it starts fsf. The Desktop waits a little longer. */
export const START_WAIT_SECONDS = 30;

/** `engines.node` of the root package.json, which must be a `>=X.Y.Z` floor. Throws otherwise. */
export function floorFromEngines(range: string | undefined): string {
  const match = /^>=\s*(\d+\.\d+\.\d+)$/.exec(range ?? "");
  if (!match) throw new Error(`The root package.json engines.node must be ">=X.Y.Z" for the SSH Node check; it is ${JSON.stringify(range)}.`);
  return match[1] as string;
}

export const NODE_FLOOR = floorFromEngines(rootPackage.engines?.node);

/** Node's version against the floor: `v22.14.0` vs `22.12.0`. Unreadable text is its own result. */
export function checkNodeVersion(reported: string, floor = NODE_FLOOR): { ok: true } | { ok: false; reason: "unreadable" | "old" } {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(reported.trim());
  if (!match) return { ok: false, reason: "unreadable" };
  const got = [match[1], match[2], match[3]].map(Number);
  const want = floor.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const g = got[i] ?? 0;
    const w = want[i] ?? 0;
    if (g !== w) return g > w ? { ok: true } : { ok: false, reason: "old" };
  }
  return { ok: true };
}

// Plain shell. The only interpolations are constants (the JS helpers and the poll length).
// `\${` is a literal shell `${` in these template literals. Nothing here is user text.
// Every script starts from this: START and INSTALL need the same PATH too, because fsf's
// `#!/usr/bin/env node` must find node.
const SHELL_PREAMBLE = (fallbackSearch: string) => `port="$1"
case "$port" in ''|*[!0-9]*) echo "FSF-FAIL bad-port"; exit 1 ;; esac
# Step 0. A non-interactive ssh skips most shell start-up, so look for Node the way a login shell would.
if [ -f "$HOME/.profile" ]; then . "$HOME/.profile" </dev/null >/dev/null 2>&1; fi
if [ -s "$HOME/.nvm/nvm.sh" ]; then . "$HOME/.nvm/nvm.sh" </dev/null >/dev/null 2>&1; fi
if ! command -v node >/dev/null 2>&1; then
  ${fallbackSearch}
fi
`;

const NODE_FALLBACK_DIRS = [
  "$HOME/.volta/bin",
  "$HOME/.local/share/fnm/aliases/default/bin",
  "$HOME/.local/bin",
  "/usr/local/bin",
  "/opt/homebrew/bin",
] as const;

// Prints the installed package version of the fsf this path belongs to (walks up to its package.json).
const FSF_VERSION_JS = `const fs = require("fs"), path = require("path"); let d = path.dirname(fs.realpathSync(process.argv[1])); for (;;) { const f = path.join(d, "package.json"); if (fs.existsSync(f)) { const p = JSON.parse(fs.readFileSync(f, "utf8")); if (p.name === "@dezignerdrugz/first-steps-forward") { console.log(p.version); break; } } const up = path.dirname(d); if (up === d) break; d = up; }`;

// Exit 0: FSF answers on the port. 1: something else answers. 2: nothing answers.
const HELLO_JS = `const c = new AbortController(); setTimeout(() => c.abort(), 2000); fetch("http://127.0.0.1:" + process.argv[1] + "/api/hello", { signal: c.signal, redirect: "manual" }).then(async (r) => { const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch {} process.exit(r.status === 200 && j && j.fsf === true ? 0 : 1); }).catch(() => process.exit(2));`;

// Defines hello_code, which echoes the hello exit code of the port (see HELLO_JS).
const HELLO_FN = `hello_code() {
  node -e '${HELLO_JS}' "$port" </dev/null >/dev/null 2>&1
  echo $?
}
`;

const PROBE_BODY = `node_bin=$(command -v node 2>/dev/null) || node_bin=""
if [ -z "$node_bin" ]; then echo "FSF-FAIL no-node"; exit 1; fi
echo "FSF-STEP node path $(dirname "$node_bin")"
node_ver=$(node -p process.version </dev/null 2>/dev/null) || node_ver=""
if [ -z "$node_ver" ]; then echo "FSF-FAIL node-broken"; exit 1; fi
echo "FSF-STEP node ok $node_ver"
fsf_bin=$(command -v fsf 2>/dev/null) || fsf_bin=""
if [ -z "$fsf_bin" ]; then echo "FSF-NEED install"; else echo "FSF-STEP fsf found $(node -e '${FSF_VERSION_JS}' "$fsf_bin" </dev/null 2>/dev/null)"; fi
${HELLO_FN}state=$(hello_code)
if [ "$state" = "1" ]; then echo "FSF-FAIL port-taken"; exit 1; fi
if [ "$state" = "0" ]; then echo "FSF-STEP hello up"; else echo "FSF-STEP hello down"; fi
exit 0
`;

const START_BODY = `fsf_bin=$(command -v fsf 2>/dev/null) || fsf_bin=""
if [ -z "$fsf_bin" ]; then echo "FSF-FAIL no-fsf"; exit 1; fi
${HELLO_FN}state=$(hello_code)
if [ "$state" = "1" ]; then echo "FSF-FAIL port-taken"; exit 1; fi
if [ "$state" = "2" ]; then
  state_dir="\${XDG_STATE_HOME:-$HOME/.local/state}"
  mkdir -p "$state_dir" 2>/dev/null
  log="$state_dir/fsf-ssh.log"
  nohup "$fsf_bin" --port "$port" </dev/null >>"$log" 2>&1 &
  i=0
  while [ "$i" -lt ${START_WAIT_SECONDS} ]; do
    state=$(hello_code)
    if [ "$state" = "0" ]; then break; fi
    i=$((i + 1))
    sleep 1
  done
  if [ "$state" != "0" ]; then
    echo "FSF-FAIL start-timeout"
    tail -n 20 "$log" >&2 2>/dev/null
    exit 1
  fi
fi
echo "FSF-STEP hello up"
exit 0
`;

const INSTALL_BODY = `out=$(npm i -g @dezignerdrugz/first-steps-forward@latest 2>&1 </dev/null)
rc=$?
printf '%s\\n' "$out" >&2
case "$out" in *EACCES*) echo "FSF-FAIL install-eacces"; exit 1 ;; esac
if [ "$rc" -ne 0 ]; then echo "FSF-FAIL install-failed"; exit 1; fi
echo "FSF-STEP install ok"
exit 0
`;


// The session script (Phase 4): one ssh run that connects and keeps the forward open. It runs the probe,
// then the install only after the answer `install` (never `skip`), then the start, prints the hello line,
// and blocks reading stdin. The bodies above are used unchanged: each runs in its own `$( )` or `( )`, so
// its `exit` ends only that step. $1 is the remote port and $2 the Node floor (`X.Y.Z`, validated by the
// caller). The only line read from stdin is the answer, after `FSF-ASK install`. The final loop ends at EOF,
// which a dropped ssh gives the remote shell, so no session outlives its connection.
const NODE_GATE_JS = `const [a, b, c] = process.argv[1].split(".").map(Number); const [x, y, z] = process.versions.node.split(".").map(Number); process.exit(x > a || (x === a && (y > b || (y === b && z >= c))) ? 0 : 1);`;

const SESSION_BODY = `floor="$2"
${HELLO_FN}
probe_out=$(
${PROBE_BODY}
)
probe_rc=$?
printf '%s\\n' "$probe_out"
if [ "$probe_rc" -ne 0 ]; then exit 1; fi
if ! node -e '${NODE_GATE_JS}' "$floor" </dev/null >/dev/null 2>&1; then echo "FSF-FAIL old-node"; exit 1; fi
case "$probe_out" in
  *"FSF-NEED install"*)
    echo "FSF-ASK install"
    IFS= read -r answer || answer=""
    if [ "$answer" != "install" ]; then echo "FSF-FAIL install-declined"; exit 1; fi
    ( ${INSTALL_BODY} ) || exit 1
    ;;
esac
state=$(hello_code)
if [ "$state" = "1" ]; then echo "FSF-FAIL port-taken"; exit 1; fi
if [ "$state" != "0" ]; then ( ${START_BODY} ) || exit 1; fi
while IFS= read -r _line; do
  case "$_line" in
    "ssh-ed25519 "*)
      umask 077
      ssh_dir="$HOME/.ssh"
      if [ ! -d "$ssh_dir" ]; then mkdir -p "$ssh_dir" && chmod 700 "$ssh_dir"; fi
      ak="$ssh_dir/authorized_keys"
      found=0
      if [ -f "$ak" ]; then
        while IFS= read -r existing || [ -n "$existing" ]; do
          if [ "$existing" = "$_line" ]; then found=1; break; fi
        done < "$ak"
      fi
      if [ "$found" = 1 ]; then
        echo "FSF-KEY present"
      else
        if [ -s "$ak" ] && [ -n "$(tail -c1 "$ak")" ]; then printf '\\n' >> "$ak"; fi
        if printf '%s\\n' "$_line" >> "$ak"; then echo "FSF-KEY added"; else echo "FSF-KEY failed"; fi
      fi
      ;;
  esac
done
`;

function fallbackSearch(enabled: boolean): string {
  if (!enabled) return ":";
  return `for d in ${NODE_FALLBACK_DIRS.join(" ")}; do
    if [ -x "$d/node" ]; then PATH="$d:$PATH"; export PATH; break; fi
  done`;
}

/** Builds the session script. Tests can disable host-specific paths on a simulated remote. */
export function makeSessionScript(options: { searchFallbackPaths?: boolean } = {}): string {
  return SHELL_PREAMBLE(fallbackSearch(options.searchFallbackPaths ?? true)) + SESSION_BODY;
}

/** The session script. Constant: the same bytes for every target and port (the port and floor are argv). */
export const SESSION_SCRIPT: string = makeSessionScript();

export type InstallPrompt = { title: string; body: string };

export function installPrompt(target: string): InstallPrompt {
  return {
    title: `Install FSF on ${target}?`,
    body: `FSF isn't installed on ${target}. FSF Desktop can run \`npm i -g @dezignerdrugz/first-steps-forward@latest\` there over SSH.`,
  };
}

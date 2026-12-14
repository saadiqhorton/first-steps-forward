// A REAL FSF server for the pairing e2e: `node scripts/start-local.mjs` from this repo, with its
// own HOME under test-tmp/, bound to 127.0.0.2 (not loopback to FSF, so it answers TLS and the
// token/device rules apply, yet unreachable from the network), an ephemeral port (never 3100)
// and a random token. The password is set with the real `fsf password` code first.
import { spawn } from "cross-spawn";
import { X509Certificate, createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { tmpRoot } from "./helpers.ts";

const REPO = path.resolve(import.meta.dirname, "../..");
export const HOST = "127.0.0.2";
export const PASSWORD = "correct horse battery";

export type RealFsf = {
  host: string;
  port: number;
  /** http://127.0.0.2:port: what a user types (hello answers there). */
  origin: string;
  httpsOrigin: string;
  home: string;
  dataDir: string;
  token: string;
  /** SHA-256 of the certificate on disk (hex). */
  fingerprint(): string;
  /** The paired devices the server lists (devices.json: name and id, never keys). */
  devices(): { id: string; name: string }[];
  setPassword(password?: string): Promise<void>;
  /** Stop the process, optionally deleting its certificate, and start it again on the same port. */
  restart(options?: { newCertificate?: boolean }): Promise<void>;
  stop(): Promise<void>;
  /** Everything the server printed. */
  log(): string;
};

/** A free port on `HOST`: bind port 0, then release it. */
export async function freePort(host = HOST): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve, reject) =>
    server.once("error", reject).listen(0, host, resolve),
  );
  const port = (server.address() as net.AddressInfo).port;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

export async function startRealFsf({
  password = PASSWORD,
  port: wantPort,
  project,
  host = HOST,
}: {
  password?: string | null;
  port?: number;
  /** Register one project (an empty folder) with this id, so its Conversations page exists. */
  project?: string;
  /** 127.0.0.1 for "This computer" (loopback: no token or pairing needed). */
  host?: string;
} = {}): Promise<RealFsf> {
  if (!existsSync(path.join(REPO, ".output/public")))
    throw new Error("FSF's build is missing: run `npm run build` at the repo root first.");
  const root = tmpRoot();
  const home = path.join(root, "h");
  const tmp = path.join(root, "t");
  mkdirSync(tmp, { recursive: true });
  mkdirSync(home, { recursive: true });
  const dataDir = path.join(home, ".ade");
  if (project) {
    const folder = path.join(root, "project");
    mkdirSync(folder, { recursive: true });
    mkdirSync(dataDir, { recursive: true });
    const p = {
      id: project,
      name: "demo",
      path: folder,
      defaultAgent: "codex",
      addedAt: Date.now(),
      uncommittedFiles: [],
    };
    writeFileSync(
      path.join(dataDir, "workspace.json"),
      JSON.stringify({ projects: [p], sessions: [], processes: [] }),
    );
    // A fresh probe result, so FSF never runs the real agent CLIs on this machine.
    writeFileSync(
      path.join(dataDir, "agents-status.json"),
      JSON.stringify({ fetchedAt: Date.now(), agents: [] }),
    );
  }
  const port = wantPort ?? (await freePort(host));
  const token = randomBytes(16).toString("hex");
  const env: Record<string, string> = {
    PATH: process.env["PATH"] ?? "",
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: path.join(home, ".config"),
    XDG_CACHE_HOME: path.join(home, ".cache"),
    XDG_DATA_HOME: path.join(home, ".local", "share"),
    TMPDIR: tmp,
    TMP: tmp,
    TEMP: tmp,
  };
  let output = "";
  let child: ReturnType<typeof spawn> | null = null;

  const run = async (script: string, args: string[], extra: Record<string, string> = {}) =>
    new Promise<void>((resolve, reject) => {
      const p = spawn(process.execPath, [script, ...args], {
        cwd: REPO,
        env: { ...env, ...extra },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let err = "";
      p.stderr?.on("data", (d: Buffer) => (err += d));
      p.on("error", reject);
      p.on("exit", (code) =>
        code === 0
          ? resolve()
          : reject(new Error(`${path.basename(script)} exited ${code}: ${err.trim()}`)),
      );
    });

  const setPassword = (pw = PASSWORD) =>
    run(path.join(import.meta.dirname, "fixtures/set-password.mjs"), [dataDir], {
      ADE_E2E_PASSWORD: pw,
    });

  async function start() {
    const p = spawn(process.execPath, [path.join(REPO, "scripts/start-local.mjs")], {
      cwd: REPO,
      env: { ...env, PORT: String(port), ADE_HOST: host, ADE_TOKEN: token },
      stdio: ["ignore", "pipe", "pipe"],
    });
    child = p;
    const onData = (d: Buffer) => (output += d.toString());
    p.stdout?.on("data", onData);
    p.stderr?.on("data", onData);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`FSF did not start in 40 s. Output:\n${output}`)),
        40_000,
      );
      const check = () => {
        if (/(ADE|FSF) is listening/.test(output)) {
          clearTimeout(timer);
          resolve();
        }
      };
      p.stdout?.on("data", check);
      p.on("exit", (code) => {
        clearTimeout(timer);
        reject(new Error(`FSF exited ${code} before it was ready. Output:\n${output}`));
      });
    });
  }

  async function stop() {
    const p = child;
    child = null;
    if (!p || p.exitCode !== null) return;
    await new Promise<void>((resolve) => {
      const kill = setTimeout(() => p.kill("SIGKILL"), 5000);
      p.once("exit", () => {
        clearTimeout(kill);
        resolve();
      });
      p.kill("SIGTERM");
    });
  }

  try {
    if (password !== null) await setPassword(password);
    await start();
  } catch (error) {
    await stop();
    rmSync(root, { recursive: true, force: true });
    throw error;
  }

  const fingerprint = () =>
    createHash("sha256")
      .update(new X509Certificate(readFileSync(path.join(dataDir, "tls/cert.pem"))).raw)
      .digest("hex");
  return {
    host,
    port,
    origin: `http://${host}:${port}`,
    httpsOrigin: `https://${host}:${port}`,
    home,
    dataDir,
    token,
    fingerprint,
    devices() {
      try {
        const data = JSON.parse(readFileSync(path.join(dataDir, "devices.json"), "utf8")) as {
          devices?: { id: string; name: string }[];
        };
        return (data.devices ?? []).map(({ id, name }) => ({ id, name }));
      } catch {
        return [];
      }
    },
    setPassword,
    async restart({ newCertificate = false } = {}) {
      await stop();
      if (newCertificate) rmSync(path.join(dataDir, "tls"), { recursive: true, force: true });
      await start();
    },
    async stop() {
      await stop();
      rmSync(root, { recursive: true, force: true });
    },
    log: () => output,
  };
}

/** Empties the server's device list (as `Settings → Devices → Remove` on every device would). */
export function removeAllDevices(fsf: RealFsf): void {
  writeFileSync(path.join(fsf.dataDir, "devices.json"), `${JSON.stringify({ devices: [] })}\n`, {
    mode: 0o600,
  });
}

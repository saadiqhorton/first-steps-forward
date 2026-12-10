import { copyFile, mkdtemp, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import crossSpawn from "cross-spawn";
import { checkMainCiGreen, resolveHeadSha } from "./check-main-ci-green.mjs";
import { releaseTarball, tarballDigest } from "./release-artifact.mjs";
import { ensureTestTmp } from "./run-tests.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));

export async function release({ cwd, sha, checkCi = checkMainCiGreen, publish }) {
  if (!(await checkCi(sha)).ok) {
    throw new Error("main-ci-green:check failed. Wait for successful main CI before releasing.");
  }

  const { version } = JSON.parse(await readFile(path.join(cwd, "package.json"), "utf8"));
  const tarball = releaseTarball(cwd, version);
  let provenance;
  try {
    provenance = JSON.parse(await readFile(`${tarball}.json`, "utf8"));
  } catch {
    throw new Error("Missing or invalid tarball provenance. Run npm run package.");
  }
  if (provenance?.sha !== sha) {
    throw new Error("Package tarball was built from a different commit. Run npm run package.");
  }

  // Publish the verified copy so a concurrent pack cannot replace it after validation.
  const scratch = await mkdtemp(path.join(ensureTestTmp(cwd), "release-"));
  try {
    const verified = path.join(scratch, path.basename(tarball));
    await copyFile(tarball, verified);
    if ((await tarballDigest(verified)) !== provenance.sha256) {
      throw new Error("Package tarball digest does not match its provenance. Run npm run package.");
    }
    await publish(verified);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

export function publishTarball(cwd, tarball) {
  const child = crossSpawn.sync(
    "npm",
    ["publish", tarball, "--access", "public", "--ignore-scripts"],
    { cwd, encoding: "utf8", stdio: ["inherit", "inherit", "pipe"] },
  );
  const stderr = child.stderr ?? "";
  let output = stderr;
  for (const token of [
    process.env.GITHUB_TOKEN,
    process.env.GH_TOKEN,
    process.env.NPM_TOKEN,
    process.env.NODE_AUTH_TOKEN,
  ]) {
    if (token) output = output.replaceAll(token, "[redacted]");
  }
  if (output) process.stderr.write(output);
  if (child.status !== 0) {
    const hint = /\b(?:ENEEDAUTH|E401)\b/.test(stderr)
      ? " Log in to npm with npm login or use an authenticated npm userconfig."
      : "";
    throw new Error(`CI and tarball checks passed. npm publish failed.${hint}`);
  }
}

async function main() {
  if (process.argv.length !== 2) throw new Error("Run npm run release without arguments.");
  const sha = resolveHeadSha(root);
  await release({
    cwd: root,
    sha,
    publish(tarball) {
      if (resolveHeadSha(root) !== sha) throw new Error("HEAD changed during release. Try again.");
      publishTarball(root, tarball);
    },
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

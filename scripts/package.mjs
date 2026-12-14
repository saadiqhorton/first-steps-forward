// `npm run package`: stages the publishable `@dezignerdrugz/first-steps-forward` package in .pack/stage and runs
// `npm pack` there. The repo's package.json is the Lovable/dev manifest (the whole React
// toolchain), so the package gets its own: only what the Node server imports at runtime, pinned
// to the versions package-lock.json resolved. It ships the SPA build, not the Nitro server bundle.
import { execFileSync } from "node:child_process";
import crossSpawn from "cross-spawn";
import { promises as fs } from "node:fs";
import { builtinModules } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { assertNoSecrets, stageSelfSource } from "./self-source.mjs";
import { checkMainCiGreen, resolveHeadSha } from "./check-main-ci-green.mjs";
import { releaseTarball, tarballDigest } from "./release-artifact.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const packDir = path.join(root, ".pack");
const stage = path.join(packDir, "stage");
const rel = (...parts) => path.join(root, ...parts);
const PACKAGE_CONTENTS = [
  { from: "bin" },
  { from: "scripts/start-local.mjs" },
  { from: "scripts/browser-setup.mjs" },
  {
    from: "src/local",
    filter: (source) => !isDevOnly(path.basename(source)),
  },
  { from: "src/shared", filter: (source) => !isDevOnly(path.basename(source)) },
  { from: ".output/public" },
  { from: "public/licenses" },
  { from: "README.md" },
  { from: "LICENSE" },
  { from: "THIRD_PARTY_NOTICES.md" },
];
// ADE's own source, so Customize ADE can copy this exact version (see scripts/self-source.mjs).
const SELF_SOURCE = "self-source";

// node-pty@1.1.0 has no Linux prebuild, so installing it compiles C++ (python3, make, g++).
// @lydell/node-pty is the same API with prebuilds for linux, darwin and win32 on x64 and arm64.
// Aliased under the name terminal.mjs imports, so no source changes. See ADR 0002.
const PTY_ALIAS = "npm:@lydell/node-pty@1.2.0-beta.18";
const OPTIONAL = new Set(["node-pty"]);

/** Leave tests, fixtures, and Vite-facing type stubs in self-source only. */
const isDevOnly = (name) => /\.(test(-helper)?|fake)\.mjs$/.test(name) || name.endsWith(".d.mts");

const builtins = new Set([...builtinModules, ...builtinModules.map((m) => `node:${m}`)]);

/** The npm package a bare specifier names: `a/b` -> `a`, `@s/a/b` -> `@s/a`. */
function packageName(specifier) {
  const parts = specifier.split("/");
  return specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
}

async function listFiles(dir) {
  const out = [];
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await listFiles(full)));
    else out.push(full);
  }
  return out;
}

/** Bare package names referenced by executable import, export, and require expressions. */
async function importedPackages(dir) {
  const found = new Set();
  for (const file of await listFiles(dir)) {
    if (!file.endsWith(".mjs")) continue;
    const source = await fs.readFile(file, "utf8");
    const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    const add = (specifier) => {
      if (!specifier || !ts.isStringLiteralLike(specifier)) return;
      // Experimental Node builtins (node:sqlite) are not always in builtinModules.
      if (
        specifier.text.startsWith("node:") ||
        specifier.text.startsWith(".") ||
        path.isAbsolute(specifier.text)
      )
        return;
      const name = packageName(specifier.text);
      if (!builtins.has(name)) found.add(name);
    };
    const visit = (node) => {
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) add(node.moduleSpecifier);
      if (ts.isCallExpression(node)) {
        const callee = node.expression;
        if (
          callee.kind === ts.SyntaxKind.ImportKeyword ||
          (ts.isIdentifier(callee) && callee.text === "require")
        )
          add(node.arguments[0]);
      }
      ts.forEachChild(node, visit);
    };
    visit(ast);
  }
  return [...found].sort();
}

function assertReleaseSource(sha) {
  const status = execFileSync("git", ["status", "--porcelain", "--untracked-files=normal"], {
    cwd: root,
    encoding: "utf8",
  });
  if (status || resolveHeadSha(root) !== sha) {
    throw new Error("Packaging requires a clean checkout at the original HEAD.");
  }
}

export function stagedManifest(rootManifest, dependencies, optionalDependencies) {
  return {
    name: "@dezignerdrugz/first-steps-forward",
    version: rootManifest.version,
    description:
      "First Steps Forward (FSF): a local web UI that drives coding-agent CLIs (Codex, OpenCode, Pi, Claude Code) on your machine.",
    license: "MIT",
    repository: {
      type: "git",
      url: "git+https://github.com/saadiqhorton/first-steps-forward.git",
    },
    homepage: "https://github.com/saadiqhorton/first-steps-forward#readme",
    bugs: { url: "https://github.com/saadiqhorton/first-steps-forward/issues" },
    author: "Saadiq Horton",
    type: "module",
    bin: { fsf: "bin/fsf.mjs" },
    engines: rootManifest.engines,
    files: [...new Set(PACKAGE_CONTENTS.map(({ from, to = from }) => to)), SELF_SOURCE],
    dependencies,
    optionalDependencies,
    publishConfig: { access: "public" },
  };
}

async function main() {
  const sha = resolveHeadSha(root);
  assertReleaseSource(sha);
  if (!(await checkMainCiGreen(sha)).ok) {
    throw new Error("main-ci-green:check failed; refuse to package until main CI is green.");
  }

  const build = crossSpawn.sync("npm", ["run", "build"], { cwd: root, stdio: "inherit" });
  if (build.status !== 0) throw build.error ?? new Error("npm run build failed");
  assertReleaseSource(sha);

  const rootManifest = JSON.parse(await fs.readFile(rel("package.json"), "utf8"));
  const lock = JSON.parse(await fs.readFile(rel("package-lock.json"), "utf8"));
  const client = rel(".output", "public");
  try {
    await fs.access(path.join(client, "_shell.html"));
  } catch {
    throw new Error("No SPA build at .output/public. Run `npm run build` first.");
  }

  await fs.rm(packDir, { recursive: true, force: true });
  await fs.mkdir(stage, { recursive: true });
  for (const { from, to = from, filter } of PACKAGE_CONTENTS) {
    await fs.cp(rel(from), path.join(stage, to), { recursive: true, filter });
  }
  await assertNoSecrets(stage);

  const dependencies = {};
  const optionalDependencies = {};
  for (const name of await importedPackages(stage)) {
    const resolved = lock.packages?.[`node_modules/${name}`]?.version;
    const declared = rootManifest.dependencies?.[name] ?? rootManifest.optionalDependencies?.[name];
    if (!declared || !resolved) {
      throw new Error(
        `The server imports "${name}", which is not a locked dependency of the repo. Add it to package.json (and install) before packaging.`,
      );
    }
    if (OPTIONAL.has(name)) optionalDependencies[name] = PTY_ALIAS;
    else dependencies[name] = resolved;
  }

  const manifest = stagedManifest(rootManifest, dependencies, optionalDependencies);
  await fs.writeFile(path.join(stage, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`);

  // After the import scan above: the source's own imports are not the server's dependencies.
  await stageSelfSource(root, path.join(stage, SELF_SOURCE));

  // --ignore-scripts: nothing in the staged tree needs a lifecycle script to pack.
  const pack = crossSpawn.sync("npm", ["pack", "--ignore-scripts", "--pack-destination", packDir], {
    cwd: stage,
    stdio: "inherit",
    shell: false,
  });
  if (pack.status !== 0) throw new Error("npm pack failed");
  assertReleaseSource(sha);
  const tarball = releaseTarball(root, rootManifest.version);
  const sha256 = await tarballDigest(tarball);
  await fs.writeFile(`${tarball}.json`, `${JSON.stringify({ sha, sha256 })}\n`);
  console.log(`\nPackage: ${path.relative(root, tarball)}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}

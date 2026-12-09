#!/usr/bin/env node
/**
 * Portable design-system check. Spawn argv arrays only. Never touches ~/.ade.
 */
import { spawn } from "node:child_process";
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");

function run(command, args) {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd: REPO,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("exit", (code, signal) => {
      resolve({ code: code ?? (signal ? 1 : 0), stdout, stderr });
    });
  });
}

function listFiles(root) {
  /** @type {string[]} */
  const files = [];
  const walk = (dir, rel = "") => {
    for (const name of readdirSync(dir).sort()) {
      const nextRel = rel ? `${rel}/${name}` : name;
      const full = path.join(dir, name);
      const stat = lstatSync(full);
      if (stat.isSymbolicLink()) throw new Error(`${nextRel} must be a real file`);
      if (stat.isDirectory()) walk(full, nextRel);
      else files.push(nextRel);
    }
  };
  walk(root);
  return files;
}

async function check() {
  const audit = await run(process.execPath, [path.join(REPO, "scripts", "token-audit.js")]);
  const tokens = await run(process.execPath, [
    path.join(REPO, "scripts", "export-tokens.mjs"),
    "--check",
  ]);
  const tests = await run(process.execPath, [
    path.join(REPO, "scripts", "run-tests.mjs"),
    "src/lib/ade/design-system-guard.test.mjs",
    "scripts/token-audit.test.mjs",
    "scripts/export-tokens.test.mjs",
  ]);
  const ok = audit.code === 0 && tokens.code === 0 && tests.code === 0;
  const result = {
    ok,
    tokenAudit: { code: audit.code, stderr: audit.stderr.trim() },
    tokensJson: { code: tokens.code, stderr: tokens.stderr.trim() },
    tests: { code: tests.code },
  };
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  process.exit(ok ? 0 : 1);
}

function doctor() {
  const canonical = path.join(REPO, ".agents", "skills", "verify-ade-design-system");
  const mirror = path.join(REPO, ".cursor", "skills", "verify-ade-design-system");
  const files = listFiles(canonical);
  const mirrorFiles = listFiles(mirror);
  const match =
    files.length === mirrorFiles.length &&
    files.every(
      (rel, i) =>
        rel === mirrorFiles[i] &&
        Buffer.compare(
          readFileSync(path.join(canonical, rel)),
          readFileSync(path.join(mirror, rel)),
        ) === 0,
    );
  const result = {
    ok: match && existsSync(path.join(REPO, "design", "tokens.json")),
    files,
    mirrorMatch: match,
  };
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  process.exit(result.ok ? 0 : 1);
}

const command = process.argv[2] ?? "check";
if (command === "check") await check();
else if (command === "doctor") doctor();
else {
  process.stderr.write("Usage: verify-ade-design-system.mjs check|doctor\n");
  process.exit(2);
}

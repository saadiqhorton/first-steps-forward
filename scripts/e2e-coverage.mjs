// Fails when a route in src/routes has no e2e test that opens it. A test "opens" a route
// when a string or template literal in tests/**/*.e2e.ts matches its URL pattern, with
// `${...}` standing for a dynamic segment. Layout-only routes are skipped.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("..", import.meta.url));
const LAYOUTS = new Set([
  "__root",
  "p.$projectId",
  "workspace",
  "p.$projectId.conversations",
  "workspace.assistant",
  "workspace.customize",
]);

const routes = readdirSync(path.join(repo, "src", "routes"))
  .filter((f) => f.endsWith(".tsx"))
  .map((f) => f.replace(/\.tsx$/, ""))
  .filter((name) => !LAYOUTS.has(name))
  .map((name) => {
    const segments = name.split(".").filter((s) => s !== "index");
    const url =
      "/" + segments.map((s) => (s === "$" ? "*" : s.startsWith("$") ? ":param" : s)).join("/");
    return { name, url: url === "/" ? "/" : url };
  });

const files = [];
const walk = (dir) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (entry.name.endsWith(".e2e.ts")) files.push(full);
  }
};
walk(path.join(repo, "tests"));

const visited = new Set();
for (const file of files) {
  for (const m of readFileSync(file, "utf8").matchAll(/["'`](\/[^"'`\s]*)["'`]/g)) {
    visited.add(m[1].replace(/\$\{[^}]*\}/g, ":param").replace(/\/+$/, "") || "/");
  }
}

const matchesRoute = (url, pattern) => {
  const parts = pattern.split("/").filter(Boolean);
  const values = url.split("/").filter(Boolean);
  for (let index = 0; index < parts.length; index++) {
    const part = parts[index];
    if (part === "*") return values.length > index;
    if (values[index] === undefined || (!part.startsWith(":") && part !== values[index]))
      return false;
  }
  return values.length === parts.length;
};

const covered = (route) =>
  visited.has(route.url) ||
  (route.url.includes("*") &&
    [...visited].some(
      (url) =>
        matchesRoute(url, route.url) &&
        !routes.some((other) => other !== route && matchesRoute(url, other.url)),
    ));

const missing = routes.filter((r) => !covered(r));
for (const r of routes)
  console.log(`${covered(r) ? "covered " : "MISSING "} ${r.url}  (${r.name}.tsx)`);
if (missing.length) {
  console.error(`\n${missing.length} route(s) have no e2e test that opens them.`);
  process.exit(1);
}
console.log(`\nAll ${routes.length} routes are opened by an e2e test.`);

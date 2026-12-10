import { readFile, readdir, writeFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const read = (file) => readFile(new URL(file, root), "utf8");
const json = async (file) => JSON.parse(await read(file));

// These root dependencies are Vite plugins. The shipped CSS is covered by tailwindcss.
const buildOnly = new Set(["@tailwindcss/vite", "@tanstack/router-plugin", "vite-tsconfig-paths"]);
const upstreamLicenses = {
  "@chrome-devtools/devtools-app": {
    copyright:
      "Copyright (C) 2023 Ilya Medvedev (package); Copyright 2014 The Chromium Authors (bundled Chromium DevTools).",
    license:
      "[Package LICENSE](https://github.com/iam-medvedev/chrome-devtools/blob/00e46a4a9f8df4dd688580510434e2673172e68c/LICENSE), [Chromium DevTools notice](#chromium-devtools)",
  },
  "@tanstack/react-query": {
    copyright: "Copyright (c) 2021-present Tanner Linsley",
    license: "[TanStack Query LICENSE](https://github.com/TanStack/query/blob/main/LICENSE)",
  },
  "@tanstack/react-router": {
    copyright: "Copyright (c) 2021-present Tanner Linsley",
    license: "[TanStack Router LICENSE](https://github.com/TanStack/router/blob/main/LICENSE)",
  },
};

function noticeHeading(name, version, license) {
  return `### ${name} ${version}\n\n- Declared license: \`${license}\``;
}

async function packageNotice(name, locked) {
  const dir = `node_modules/${name}`;
  const pkg = await json(`${dir}/package.json`);
  if (pkg.name !== name || pkg.version !== locked.version || pkg.license !== locked.license) {
    throw new Error(`Missing locked package metadata for ${name}. Run npm ci.`);
  }
  const licenses = (await readdir(new URL(`${dir}/`, root)))
    .filter((file) => /^(?:licen[cs]e|copying|notice|copyrightnotice)(?:$|[.-])/i.test(file))
    .sort();
  const packageUrl = `https://www.npmjs.com/package/${name}/v/${locked.version}`;
  const cdn = `https://unpkg.com/${name}@${locked.version}`;
  const upstream = upstreamLicenses[name];
  const copyright = new Set();
  const pointers = [];
  for (const file of licenses) {
    pointers.push(`[${file}](${cdn}/${encodeURIComponent(file)})`);
    if (name === "react-xtermjs") continue; // The GPL text credits its own publisher.
    const contents = await read(`${dir}/${file}`);
    for (const line of contents.split(/\r?\n/)) {
      const notice = line
        .trim()
        .replace(/\s*<[^<>]*@[^<>]*>/g, "")
        .trim();
      if (/^copyright (?:\([cC]\)|©|\d)/i.test(notice)) copyright.add(notice);
    }
  }
  if (upstream && licenses.length === 0) {
    copyright.add(upstream.copyright);
    pointers.push(upstream.license);
  }
  if (name === "react-xtermjs") {
    copyright.add("No package copyright holder stated in the installed files.");
  }
  if (!copyright.size || !pointers.length) {
    throw new Error(`Missing copyright notice or license pointer for ${name}.`);
  }
  const lines = [
    noticeHeading(pkg.name, pkg.version, pkg.license),
    ...[...copyright].map((notice) => `- ${notice}`),
    `- Package: [${name} on npm](${packageUrl})`,
    `- License files: ${pointers.join(", ")}`,
  ];
  if (name === "react-xtermjs") lines.push("", "license metadata conflict, under review");
  return lines.join("\n");
}

const manifest = await json("package.json");
const lock = await json("package-lock.json");
const runtime = Object.keys(manifest.dependencies)
  .filter((name) => !buildOnly.has(name))
  .sort();
const lockedRuntime = runtime.map((name) => {
  const entry = lock.packages[`node_modules/${name}`];
  if (!entry?.version || !entry.license) throw new Error(`Missing lockfile metadata for ${name}.`);
  return [name, entry];
});
const start = "<!-- BEGIN GENERATED RUNTIME NOTICES -->";
const end = "<!-- END GENERATED RUNTIME NOTICES -->";
const file = "THIRD_PARTY_NOTICES.md";
const current = await read(file);
const before = current.indexOf(start);
const after = current.indexOf(end);
if (before < 0 || after < before) throw new Error(`Missing runtime notice markers in ${file}.`);
if (process.argv.includes("--check")) {
  // CI's no-lock node-pty install can change other installed versions after npm ci.
  const headings = current.slice(before, after).match(/^### .+\n\n- Declared license: .+$/gm);
  const expected = lockedRuntime.map(([name, entry]) =>
    noticeHeading(name, entry.version, entry.license),
  );
  if (JSON.stringify(headings) !== JSON.stringify(expected)) {
    throw new Error(`${file} is out of date. Run npm ci and node scripts/third-party-notices.mjs.`);
  }
} else {
  const entries = await Promise.all(
    lockedRuntime.map(([name, entry]) => packageNotice(name, entry)),
  );
  const generated = `${start}\n\n## Runtime dependencies\n\n${entries.join("\n\n")}\n\n${end}`;
  const updated = current.slice(0, before) + generated + current.slice(after + end.length);
  if (updated !== current) await writeFile(new URL(file, root), updated);
}

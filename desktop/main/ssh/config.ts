// The literal Host names in ~/.ssh/config. The connect screen lists them under "In ~/.ssh/config", and only
// those names (a bare name the person picked) connect over SSH. Wildcard patterns, negations and Match blocks
// are not names, so they are skipped. Nothing is run; the file is only read.
import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { BARE_NAME_RE } from "./args.ts";

export function sshConfigFile(): string {
  return path.join(os.homedir(), ".ssh", "config");
}

/** The Host names in an ssh config file, in file order, without duplicates. A missing file has none. */
export function sshConfigHosts(file: string = sshConfigFile()): string[] {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return [];
  }
  const names: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.startsWith("#")) continue;
    const match = /^host(?:\s+|\s*=\s*)(.+)$/i.exec(trimmed);
    if (!match) continue;
    for (const token of (match[1] ?? "").split(/\s+/)) {
      const name = token.replace(/^"(.*)"$/, "$1");
      if (!BARE_NAME_RE.test(name) || name.startsWith("-")) continue;
      if (!names.some((n) => n.toLowerCase() === name.toLowerCase())) names.push(name);
    }
  }
  return names;
}

import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { sshConfigHosts } from "../main/ssh/config.ts";

const withConfig = (text: string, run: (file: string) => void) => {
  const d = mkdtempSync(path.join(os.tmpdir(), "sshcfg-"));
  try {
    const file = path.join(d, "config");
    writeFileSync(file, text);
    run(file);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
};

test("sshConfigHosts lists literal Host names in file order, without wildcards, negations or duplicates", () => {
  withConfig(
    [
      "# a comment",
      "Host studio-mac",
      "  HostName 192.168.1.40",
      "Host *",
      "  ServerAliveInterval 30",
      "Host work dev-* !blocked",
      "host=lab",
      "Host WORK",
      "Match host x",
      "Host \"quoted\" -dash bad;name",
    ].join("\n"),
    (file) => assert.deepEqual(sshConfigHosts(file), ["studio-mac", "work", "lab", "quoted"]),
  );
});

test("sshConfigHosts is empty when there is no config file", () => {
  assert.deepEqual(sshConfigHosts(path.join(os.tmpdir(), "no-such-sshcfg-dir", "config")), []);
});

import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import path from "node:path";

export function releaseTarball(root, version) {
  // npm pack names a scoped package `<scope>-<name>-<version>.tgz`.
  return path.join(root, ".pack", `dezignerdrugz-first-steps-forward-${version}.tgz`);
}

export async function tarballDigest(tarball) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(tarball)) hash.update(chunk);
  return hash.digest("hex");
}

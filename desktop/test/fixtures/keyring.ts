// A reversible stand-in for Electron's safeStorage, as the device-key store's Encryptor. The ciphertext is
// hex of the plain text, so a test can check the password's own text is not in any file on disk.
// `usable: false` is Linux's basic_text (no real keyring), which SshSecrets must refuse to remember with.
import type { Encryptor } from "../../main/pairing/credentials.ts";

export function fakeKeyring(usable = true, backend = "gnome_libsecret"): Encryptor {
  return {
    backend,
    usable,
    encrypt: (plain) => Buffer.from(`enc:${Buffer.from(plain).toString("hex")}`).toString("base64"),
    decrypt(cipher) {
      const text = Buffer.from(cipher, "base64").toString();
      if (!text.startsWith("enc:")) throw new Error("not ours");
      return Buffer.from(text.slice(4), "hex").toString();
    },
  };
}

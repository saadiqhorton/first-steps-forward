// The confirm text for removing an SSH server (Phase 7): Remove from rail, Remove from saved, Forget. Plain
// strings, no React, so node --test can check the wording. ConfirmDialog renders `code` in backticks.
export type SshRemoveText = { title: string; body: string; ok: string; danger: boolean };

/** The service on the server is not stopped by removing it here. The person runs this there, if they installed it. */
export const SSH_UNINSTALL_LINE =
  "To stop the FSF service on it, run `fsf service uninstall` there, if you installed it with `fsf service install`.";

/** Remove from rail and Remove from saved: the entry goes. The key and the saved password stay on this computer. */
export function sshRemoveText(name: string, title: string): SshRemoveText {
  return {
    title,
    body:
      `FSF Desktop disconnects from ${name} and deletes its saved entry on this computer, with its local port and its site data here. ` +
      `Kept on this computer for this address: FSF's key for ${name} and its saved password, if there are any. ` +
      `Adding ${name} again by the same address uses them. ` +
      `Nothing on ${name} changes, and agents there keep running. ${SSH_UNINSTALL_LINE}`,
    ok: "Remove",
    danger: true,
  };
}

/** Forget: the entry goes, and the saved password and FSF's key files on this computer too. The server keeps its key line. */
export function sshForgetText(name: string, keyLine: string | null): SshRemoveText {
  const keyNote = keyLine
    ? `The key is still in ~/.ssh/authorized_keys on ${name}. Remove this line there by hand: ${keyLine}`
    : `If FSF added a key to ~/.ssh/authorized_keys on ${name}, remove that line there by hand.`;
  return {
    title: `Forget ${name} on this computer?`,
    body:
      `FSF Desktop disconnects from ${name} and deletes its saved entry on this computer, with its local port and its site data here. ` +
      `It also deletes the saved password and FSF's key files for this address on this computer, so adding ${name} again needs sign-in. ` +
      `Nothing on ${name} changes. ${keyNote} ${SSH_UNINSTALL_LINE}`,
    ok: "Forget",
    danger: true,
  };
}

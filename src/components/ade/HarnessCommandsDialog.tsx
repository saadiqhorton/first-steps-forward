import { useState, type FormEvent } from "react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { ArgvFields } from "@/components/ade/ArgvFields";
import { request } from "@/lib/ade/api";
import { useAde } from "@/lib/ade/store";
import type { Agent } from "@/lib/ade/types";

function padded(argv?: string[]) {
  return argv?.length ? [...argv, ""] : [""];
}

function compact(argv: string[]) {
  return argv.map((item) => item.trimEnd()).filter((item) => item.length > 0);
}

export function HarnessCommandsDialog({ agent, onClose }: { agent: Agent; onClose: () => void }) {
  const { refreshAgents } = useAde();
  const [installArgv, setInstallArgv] = useState(padded(agent.installArgv));
  const [updateArgv, setUpdateArgv] = useState(padded(agent.updateArgv));
  const [versionArgv, setVersionArgv] = useState(padded(agent.versionArgv));
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      await request(`/api/agents/${agent.id}/commands`, "PATCH", {
        installArgv: compact(installArgv),
        updateArgv: compact(updateArgv),
        versionArgv: compact(versionArgv),
      });
      await refreshAgents();
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <DialogContent className="block max-h-[90vh] w-[calc(100vw-2rem)] max-w-xl gap-0 overflow-y-auto border-border bg-background p-0 sm:rounded-md">
        <form onSubmit={(event) => void save(event)} className="p-6">
          <DialogTitle className="pr-6 text-xl font-medium leading-snug">
            Commands for {agent.name}
          </DialogTitle>
          <DialogDescription className="mt-2 text-ui! leading-normal text-muted-foreground">
            Optional. ADE already knows how to install and update this harness. Set argv here only
            to override that. First item is the executable, one item per argument. Nothing is
            expanded by a shell.
          </DialogDescription>
          <div className="mt-5 grid gap-5">
            <ArgvFields
              args={installArgv}
              onChange={setInstallArgv}
              disabled={saving}
              label="Install command"
              itemName="Install command"
              help="Optional argv ADE runs to install this harness. Used when the CLI is missing."
              firstPlaceholder="npm"
            />
            <ArgvFields
              args={updateArgv}
              onChange={setUpdateArgv}
              disabled={saving}
              label="Update command"
              itemName="Update command"
              help="Optional argv ADE runs to update this harness. Overrides the detected source."
              firstPlaceholder="npm"
            />
            <ArgvFields
              args={versionArgv}
              onChange={setVersionArgv}
              disabled={saving}
              label="Version command"
              itemName="Version command"
              help="Optional argv that prints the installed version. Default is the CLI with --version."
              firstPlaceholder={agent.id}
            />
          </div>
          {error ? (
            <p role="alert" className="mt-4 text-(length:--text-xs) text-danger">
              {error}
            </p>
          ) : null}
          <div className="mt-6 flex gap-2">
            <button type="submit" disabled={saving} className="btn-amber btn-md">
              {saving ? "Saving…" : "Save commands"}
            </button>
            <button type="button" onClick={onClose} disabled={saving} className="btn-quiet btn-md">
              Cancel
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

import { useEffect, useState } from "react";
import type { Agent } from "@/lib/ade/types";
import { useAde } from "@/lib/ade/store";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";

export function SignInDialog({ agent, onClose }: { agent: Agent; onClose: () => void }) {
  const { signIn, refresh } = useAde();
  const [output, setOutput] = useState("");
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");
  const [started, setStarted] = useState(false);
  useEffect(() => {
    if (!started) return;
    const timer = window.setInterval(async () => {
      try {
        const status = await fetch(`/api/agents/${agent.id}/login`).then((r) => r.json());
        setOutput(status.output ?? "");
        setRunning(!!status.running);
        if (status.agent?.signedIn) {
          await refresh();
          setRunning(false);
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [started, agent.id, refresh]);
  const begin = async () => {
    try {
      setStarted(true);
      setRunning(true);
      const result = await signIn(agent.id);
      setOutput(result.output ?? "");
      setRunning(!!result.running);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setRunning(false);
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent className="max-w-lg gap-0 border bg-surface-raised p-6 sm:rounded-md">
        <DialogTitle className="text-xl font-medium">Sign in to {agent.name}</DialogTitle>
        <DialogDescription className="mt-3 text-ui leading-relaxed text-foreground">
          {agent.authNote}
        </DialogDescription>
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
          ADE does not receive or store credentials. Provider/model usage may be billed by your
          provider.
        </p>
        {agent.signIn?.device ? (
          <>
            {output && (
              <pre className="mt-4 max-h-40 overflow-auto rounded-lg bg-deck p-3 font-mono text-caption text-deck-foreground">
                {output}
              </pre>
            )}
            {running && (
              <p className="mt-3 text-(length:--text-xs) text-teal">{agent.signIn.waiting}</p>
            )}
          </>
        ) : (
          <div className="mt-4 rounded-lg bg-primary/10 p-3 text-xs leading-relaxed">
            <p>{agent.signIn?.note ?? agent.authNote}</p>
            {agent.signIn?.command && <p className="mt-2 font-mono">{agent.signIn.command}</p>}
          </div>
        )}
        {error && <p className="mt-3 text-(length:--text-xs) text-danger">{error}</p>}
        <div className="mt-5 flex gap-2">
          {agent.signIn?.device && !started && (
            <button className="btn-amber btn-md px-4" onClick={begin}>
              Start device sign-in
            </button>
          )}
          <button className="btn-quiet btn-md ml-auto px-4" onClick={onClose}>
            {agent.signIn?.device && running ? "Close (continues)" : "Done"}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

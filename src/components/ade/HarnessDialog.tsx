import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { AgentId } from "@/lib/ade/types";
import { harnessJob, useAde, useAdeState } from "@/lib/ade/store";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";

/**
 * Confirm-then-run dialog for CLI install/update harness jobs. Shows the exact
 * command before starting, then streams job output until the job finishes.
 * Uses the same Radix Dialog stack as Agents / Custom ACP so Escape and the
 * scrim belong to one overlay, not a homemade fixed layer on top of another.
 */
export function HarnessDialog({
  agentId,
  kind,
  onClose,
}: {
  agentId: AgentId;
  kind: "install" | "update";
  onClose: () => void;
}) {
  const { harnessCommand, startHarness, refresh, refreshAgents } = useAde();
  const queryClient = useQueryClient();
  const agent = useAdeState((state) => state.agents.find((a) => a.id === agentId));
  const command = harnessCommand(agentId, kind);
  const [started, setStarted] = useState(false);
  const jobQuery = useQuery({
    queryKey: ["harness", agentId],
    queryFn: () => harnessJob(agentId),
    staleTime: 0,
    refetchOnMount: "always",
    refetchInterval: (query) => (query.state.data?.status === "running" ? 2000 : false),
  });
  const job = jobQuery.data ?? null;
  const active = started || job?.status === "running";
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const outputRef = useRef<HTMLPreElement>(null);
  const locked = busy || job?.status === "running";

  const refreshed = useRef(false);
  useEffect(() => {
    if (job?.status === "running") setStarted(true);
    if (jobQuery.error)
      setError(jobQuery.error instanceof Error ? jobQuery.error.message : String(jobQuery.error));
    if (job?.status === "succeeded" && !refreshed.current) {
      refreshed.current = true;
      void (refreshAgents ?? refresh)();
    }
  }, [job, jobQuery.error, refresh, refreshAgents]);

  useEffect(() => {
    outputRef.current?.scrollTo({ top: outputRef.current.scrollHeight });
  }, [job?.output.length]);

  const run = async () => {
    try {
      setBusy(true);
      setError("");
      await queryClient.cancelQueries({ queryKey: ["harness", agentId] });
      const startedJob = await startHarness(agentId, kind);
      await queryClient.cancelQueries({ queryKey: ["harness", agentId] });
      queryClient.setQueryData(["harness", agentId], startedJob);
      refreshed.current = false;
      setStarted(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const finished = job?.status === "succeeded" || job?.status === "failed";
  const title =
    kind === "install" ? `Install ${agent?.name ?? agentId}` : `Update ${agent?.name ?? agentId}`;

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next && !locked) onClose();
      }}
    >
      <DialogContent
        className="border-border bg-background sm:rounded-md"
        data-testid="harness-dialog"
        onEscapeKeyDown={(event) => {
          if (locked) event.preventDefault();
        }}
        onPointerDownOutside={(event) => {
          if (locked) event.preventDefault();
        }}
      >
        <DialogTitle id="harness-title" className="text-xl font-medium">
          {title}
        </DialogTitle>
        <DialogDescription className="sr-only">
          Confirm the command, then run it on this computer.
        </DialogDescription>

        {!active ? (
          <>
            <pre
              data-testid="harness-command"
              className="mt-4 overflow-x-auto rounded-lg bg-deck px-3 py-2 font-mono text-caption leading-relaxed text-deck-foreground/80"
            >
              {command || "(no command configured)"}
            </pre>
            <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
              This runs on your computer and may take a few minutes.
            </p>
            {error && <p className="mt-3 text-(length:--text-xs) text-danger">{error}</p>}
            <div className="mt-5 flex gap-2">
              <button
                type="button"
                className="btn-amber btn-md px-4"
                data-testid="harness-run"
                disabled={busy || !command || jobQuery.isFetching}
                onClick={() => void run()}
              >
                {busy ? "Starting…" : "Run"}
              </button>
              <button
                type="button"
                className="btn-quiet btn-md ml-auto px-4"
                onClick={onClose}
                disabled={busy}
              >
                Cancel
              </button>
            </div>
          </>
        ) : (
          <>
            <pre
              ref={outputRef}
              data-testid="harness-output"
              className="mt-4 max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-deck px-3 py-2 font-mono text-caption leading-relaxed text-deck-foreground/80 [overflow-wrap:anywhere]"
            >
              {(job?.output ?? []).join("\n") || "Waiting for output…"}
            </pre>
            <p
              data-testid="harness-status"
              className={`mt-3 font-mono text-caption ${
                job?.status === "failed"
                  ? "text-danger"
                  : job?.status === "succeeded"
                    ? "text-teal-deep"
                    : "text-muted-foreground"
              }`}
            >
              Status: {job?.status ?? "running"}
              {typeof job?.exitCode === "number" ? ` · exit ${job.exitCode}` : ""}
            </p>
            {error && <p className="mt-2 text-(length:--text-xs) text-danger">{error}</p>}
            <div className="mt-5 flex gap-2">
              <button
                type="button"
                className="btn-quiet btn-md ml-auto px-4"
                onClick={onClose}
                disabled={!finished && job?.status === "running"}
              >
                {finished ? "Close" : "Running…"}
              </button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

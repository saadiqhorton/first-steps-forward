import { Pencil, Plus, Trash2 } from "lucide-react";
import { TextShimmer } from "@/components/arc/text-shimmer/text-shimmer";
import type { CustomAcpAgent } from "@/lib/ade/customAcpApi";
import {
  harnessRuntime,
  type ListPhase,
  type RowState,
  type RuntimeKind,
} from "@/lib/ade/customAcpMachine.mjs";
import type { Agent } from "@/lib/ade/types";
import { AgentLogo } from "@/components/ade/AgentLogo";

const ICON_BUTTON =
  "grid size-7 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-foreground/[0.04] hover:text-foreground";

function commandLine(agent: CustomAcpAgent) {
  return [agent.command, ...(agent.args ?? [])].join(" ");
}

function envSummary(agent: CustomAcpAgent) {
  const names = (agent.env ?? []).filter((item) => item.set).map((item) => item.name);
  if (!names.length) return "No environment variables";
  if (names.length === 1) return `${names[0]} is set and hidden`;
  return `${names.length} environment values, hidden`;
}

function runtimeCopy(kind: RuntimeKind): { label: string; className: string } {
  if (kind === "ready") return { label: "Ready", className: "bg-teal/15 text-teal-deep" };
  if (kind === "missing")
    return { label: "Command not found", className: "bg-foreground/5 text-muted-foreground" };
  return { label: "Status unknown", className: "bg-foreground/5 text-muted-foreground" };
}

function asAgent(row: CustomAcpAgent, runtime?: Agent): Agent {
  return (
    runtime ?? {
      id: row.id,
      name: row.name,
      short: row.name,
      tools: "",
      installed: true,
      signedIn: true,
      authMethod: "",
      authNote: "",
      signIn: { note: "" },
      carriesConversation: true,
      installHint: "",
      custom: true,
    }
  );
}

export function AddCustomAcpButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      data-testid="add-acp-harness"
      className="btn-quiet btn-sm shrink-0"
    >
      <Plus className="size-3.5" strokeWidth={1.5} aria-hidden />
      Add ACP harness
    </button>
  );
}

export function CustomAcpSection({
  phase,
  agents,
  runtimeById,
  rows,
  errorMessage,
  onAdd,
  onEdit,
  onAskRemove,
  onCancelRemove,
  onConfirmRemove,
  onRetry,
}: {
  phase: ListPhase;
  agents: CustomAcpAgent[];
  runtimeById: Map<string, Agent>;
  rows: Record<string, RowState>;
  errorMessage?: string | undefined;
  onAdd: () => void;
  onEdit: (agent: CustomAcpAgent) => void;
  onAskRemove: (agent: CustomAcpAgent) => void;
  onCancelRemove: (id: string) => void;
  onConfirmRemove: (agent: CustomAcpAgent) => void;
  onRetry: () => void;
}) {
  return (
    <section id="custom-acp" className="grid gap-3" data-custom-acp-list={phase}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="label-mono">Custom ACP</div>
          <p className="mt-1 max-w-xl text-xs leading-relaxed text-muted-foreground">
            A local command that speaks ACP. It appears in the picker next to the built-in agents
            and runs on the same streaming path.
          </p>
        </div>
        {phase !== "empty" && phase !== "loading" ? <AddCustomAcpButton onClick={onAdd} /> : null}
      </div>
      {phase === "loading" ? <ListLoading /> : null}
      {phase === "error" ? <ListError message={errorMessage} onRetry={onRetry} /> : null}
      {phase === "empty" ? <ListEmpty onAdd={onAdd} /> : null}
      {phase === "ready" ? (
        <div className="card-panel divide-y divide-border overflow-hidden">
          {agents.map((agent) => (
            <CustomAcpRow
              key={agent.id}
              agent={agent}
              runtime={runtimeById.get(agent.id)}
              row={rows[agent.id] ?? { phase: "idle" }}
              onEdit={() => onEdit(agent)}
              onAskRemove={() => onAskRemove(agent)}
              onCancelRemove={() => onCancelRemove(agent.id)}
              onConfirmRemove={() => onConfirmRemove(agent)}
            />
          ))}
        </div>
      ) : null}
    </section>
  );
}

function ListLoading() {
  return (
    <div className="card-panel px-4 py-6" data-state="loading">
      <TextShimmer as="p" className="text-ui text-muted-foreground">
        Reading saved harnesses
      </TextShimmer>
      <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
        ADE is loading the custom ACP commands stored on this machine.
      </p>
    </div>
  );
}

function ListError({ message, onRetry }: { message?: string | undefined; onRetry: () => void }) {
  return (
    <div className="card-panel grid gap-3 p-4" data-state="error" role="alert">
      <div>
        <p className="text-ui font-medium text-danger">Could not load custom harnesses</p>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
          {message || "The local service did not return the saved ACP commands."}
        </p>
      </div>
      <button type="button" className="btn-quiet btn-sm w-fit" onClick={onRetry}>
        Try again
      </button>
    </div>
  );
}

function ListEmpty({ onAdd }: { onAdd: () => void }) {
  return (
    <div className="card-panel grid justify-items-start gap-3 p-5" data-state="empty">
      <div>
        <p className="text-ui font-medium">No custom ACP harnesses yet</p>
        <p className="mt-1 max-w-md text-xs leading-relaxed text-muted-foreground">
          Add a local command that speaks the Agent Client Protocol on stdin and stdout. ADE starts
          it with an argument array, never a shell.
        </p>
      </div>
      <AddCustomAcpButton onClick={onAdd} />
    </div>
  );
}

function CustomAcpRow({
  agent,
  runtime,
  row,
  onEdit,
  onAskRemove,
  onCancelRemove,
  onConfirmRemove,
}: {
  agent: CustomAcpAgent;
  runtime?: Agent | undefined;
  row: RowState;
  onEdit: () => void;
  onAskRemove: () => void;
  onCancelRemove: () => void;
  onConfirmRemove: () => void;
}) {
  const kind = harnessRuntime(runtime);
  const status = runtimeCopy(kind);
  const mark = asAgent(agent, runtime);

  if (row.phase === "confirming") {
    return (
      <div className="grid gap-3 px-4 py-4" data-state="confirming" data-harness={agent.id}>
        <p className="text-ui font-medium">Remove {agent.name}?</p>
        <p className="text-xs leading-relaxed text-muted-foreground">
          It leaves the picker. Environment values saved for it are deleted from this machine.
        </p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-amber btn-sm" onClick={onConfirmRemove}>
            Remove harness
          </button>
          <button type="button" className="btn-quiet btn-sm" onClick={onCancelRemove}>
            Keep harness
          </button>
        </div>
      </div>
    );
  }

  if (row.phase === "removing") {
    return (
      <div className="px-4 py-4" data-state="removing" data-harness={agent.id}>
        <TextShimmer as="p" className="text-ui text-muted-foreground">
          {`Removing ${agent.name}`}
        </TextShimmer>
      </div>
    );
  }

  if (row.phase === "removeFailed") {
    return (
      <div
        className="grid gap-3 px-4 py-4"
        data-state="removeFailed"
        data-harness={agent.id}
        role="alert"
      >
        <p className="text-ui font-medium text-danger">Could not remove {agent.name}</p>
        <p className="text-xs leading-relaxed text-muted-foreground">
          {row.message || "The local service did not delete this harness."}
        </p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-amber btn-sm" onClick={onAskRemove}>
            Try again
          </button>
          <button type="button" className="btn-quiet btn-sm" onClick={onCancelRemove}>
            Keep harness
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex items-start gap-4 px-4 py-4" data-state="idle" data-harness={agent.id}>
      <AgentLogo agent={mark} className="size-8" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <strong className="text-(length:--text-sm)">{agent.name}</strong>
          <span className="rounded-sm px-1.5 py-0.5 font-mono text-2xs text-muted-foreground">
            Custom ACP
          </span>
          <span className={`rounded-sm px-1.5 py-0.5 font-mono text-2xs ${status.className}`}>
            {status.label}
          </span>
        </div>
        <p className="mt-1 truncate font-mono text-(length:--text-xs) text-muted-foreground">
          {commandLine(agent)}
        </p>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{envSummary(agent)}</p>
      </div>
      <div className="flex shrink-0 gap-1">
        <button
          type="button"
          onClick={onEdit}
          className={ICON_BUTTON}
          aria-label={`Edit ${agent.name}`}
        >
          <Pencil className="size-3.5" strokeWidth={1.5} aria-hidden />
        </button>
        <button
          type="button"
          onClick={onAskRemove}
          className={ICON_BUTTON}
          aria-label={`Remove ${agent.name}`}
        >
          <Trash2 className="size-3.5" strokeWidth={1.5} aria-hidden />
        </button>
      </div>
    </div>
  );
}

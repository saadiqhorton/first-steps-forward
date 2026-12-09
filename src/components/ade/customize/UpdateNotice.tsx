import { useEffect, useId, useRef, useState } from "react";
import { Check, ChevronDown, LoaderCircle, Minus } from "lucide-react";
import {
  AMBER_TEXT,
  CustomizeRequestError,
  retryUpdateChange,
  skipUpdateChange,
  stayOnVersion,
  useCustomizeAction,
  type CustomizeState,
  type CustomizeUpdate,
  type UpdateChangeStatus,
} from "@/lib/ade/customizeApi";
import { AgentPicker, agentChipLabel } from "@/components/ade/AgentPicker";
import { useAdeState } from "@/lib/ade/store";
import { SwitchCard } from "./SwitchCard";
import { useAgentSelection } from "./useAgentSelection";

type UpdateChange = CustomizeUpdate["changes"][number];

const ROW: Record<UpdateChangeStatus, { label: string; text: string }> = {
  applied: { label: "Carried over", text: "text-teal-deep" },
  applying: { label: "Carrying over", text: "text-teal" },
  "needs-you": { label: "Needs you", text: AMBER_TEXT },
  dropped: { label: "Left out", text: "text-muted-foreground" },
};

function RowMark({ status }: { status: UpdateChangeStatus }) {
  if (status === "applied")
    return <Check className="size-4 shrink-0 text-teal" strokeWidth={1.5} aria-hidden />;
  if (status === "applying")
    return (
      <LoaderCircle
        className="size-4 shrink-0 animate-spin text-teal"
        strokeWidth={1.5}
        aria-hidden
      />
    );
  if (status === "dropped")
    return (
      <Minus className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.5} aria-hidden />
    );
  return (
    <span className="grid size-4 shrink-0 place-items-center" aria-hidden>
      <span className="size-1.5 rounded-full bg-primary" />
    </span>
  );
}

/** One choice for the update; a local service without the route says so instead of failing. */
function useUpdateAction<T>(fn: (arg: T) => Promise<unknown>) {
  const action = useCustomizeAction(fn);
  const missing = action.error instanceof CustomizeRequestError && action.error.missing;
  const error = !missing && action.error instanceof Error ? action.error.message : null;
  return { action, missing, error };
}

const NOT_HERE = "This ADE can't do that yet. Update ADE's local service and try again.";

/**
 * A kept change that did not fit the new version, and the three ways forward. Without a change
 * the update stopped as a whole, and staying is the one choice. Inside the update notice it is a
 * plain section; on its own (a kept change's page) `framed` gives it the card edge.
 */
export function NeedsYouCard({
  change,
  update,
  framed = false,
}: {
  change?: UpdateChange | undefined;
  update: CustomizeUpdate;
  framed?: boolean;
}) {
  const retry = useUpdateAction(retryUpdateChange);
  const skip = useUpdateAction(skipUpdateChange);
  const stay = useUpdateAction(stayOnVersion);
  const [asked, setAsked] = useState<"retry" | "skip" | "stay" | null>(null);
  const agents = useAdeState((state) => state.agents);
  // A retry is a one-off choice: it must not become the last-used model everywhere else.
  const { selection, setSelection, unusableReason } = useAgentSelection(change?.agentId, {
    remember: false,
  });
  const [choosing, setChoosing] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const chooserId = useId();
  const toggleRef = useRef<HTMLButtonElement>(null);
  const chooserRef = useRef<HTMLDivElement>(null);
  const changeId = change?.id;
  const changeAgent = change?.agentId;
  // A different change (or agent) is a different question: start it fresh and closed.
  useEffect(() => {
    setSelection((prev) => ({ ...prev, agentId: changeAgent ?? prev.agentId, model: "" }));
    setChoosing(false);
    setPickerOpen(false);
  }, [changeId, changeAgent, setSelection]);
  useEffect(() => {
    if (choosing) chooserRef.current?.querySelector<HTMLElement>("button")?.focus();
  }, [choosing]);
  const closeChooser = () => {
    setChoosing(false);
    setPickerOpen(false);
    toggleRef.current?.focus();
  };
  const chip = agentChipLabel(selection, agents);
  const confirmRetry = () => {
    if (!change) return;
    const model = selection.model.trim();
    const other = selection.agentId !== change.agentId;
    setAsked("retry");
    retry.action.mutate({
      changeId: change.id,
      ...(other || model ? { agentId: selection.agentId } : {}),
      ...(model ? { model } : {}),
    });
  };
  const busy = retry.action.isPending || skip.action.isPending || stay.action.isPending;
  const error = retry.error ?? skip.error ?? stay.error;
  const missing = retry.missing || skip.missing || stay.missing;
  return (
    <div
      className={
        framed
          ? "rounded-md border border-border border-l-2 border-l-amber bg-surface-muted px-4 py-3"
          : "border-t border-border px-4 py-3"
      }
    >
      <p className="text-ui font-medium text-foreground">
        {change
          ? `“${change.title}” doesn't fit ${update.to}.`
          : `Your changes couldn't move to ${update.to}.`}
      </p>
      <p className="mt-1 text-xs leading-5 break-words text-[color:var(--text-secondary)]">
        {change?.reason ??
          update.reason ??
          (change
            ? `ADE ${update.to} changed a part this change uses.`
            : "The update stopped before it finished.")}
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {change && (
          <>
            <button
              type="button"
              ref={toggleRef}
              disabled={busy || missing}
              aria-expanded={choosing}
              aria-controls={chooserId}
              title={
                missing ? NOT_HERE : "Choose which agent re-applies this change to ADE " + update.to
              }
              onClick={() => {
                if (!choosing)
                  setSelection({
                    ...selection,
                    agentId: change.agentId ?? selection.agentId,
                    model: "",
                  });
                setChoosing((open) => !open);
                setPickerOpen(false);
              }}
              className="btn-amber btn-sm min-h-[var(--control-height-md)] @lg:min-h-0"
            >
              {asked === "retry" && retry.action.isPending
                ? "Asking the agent…"
                : "Let the agent try again"}
            </button>
            <button
              type="button"
              disabled={busy || missing}
              title={
                missing
                  ? NOT_HERE
                  : `Move to ${update.to} and leave this change out. You can rebuild it later.`
              }
              onClick={() => {
                setAsked("skip");
                if (change) skip.action.mutate(change.id);
              }}
              className="btn-quiet btn-sm min-h-[var(--control-height-md)] @lg:min-h-0"
            >
              Update without it
            </button>
          </>
        )}
        <button
          type="button"
          disabled={busy || missing}
          title={missing ? NOT_HERE : `Keep ADE ${update.from} with all your changes`}
          onClick={() => {
            setAsked("stay");
            stay.action.mutate(undefined);
          }}
          className="btn-quiet btn-sm min-h-[var(--control-height-md)] @lg:min-h-0"
        >
          Stay on {update.from}
        </button>
      </div>
      {change && choosing && (
        <div
          ref={chooserRef}
          id={chooserId}
          className="mt-3 flex flex-col gap-2"
          role="group"
          aria-label="Try again with"
        >
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              aria-expanded={pickerOpen}
              aria-haspopup="dialog"
              onClick={() => setPickerOpen((open) => !open)}
              className="agent-chip btn-quiet flex min-w-0 max-w-full items-center gap-2 px-3 py-1.5 text-left"
            >
              <span className="min-w-0 truncate">
                <span className="block truncate text-xs leading-4 font-medium">{chip.title}</span>
                <span className="block truncate font-mono text-xs leading-4 text-muted-foreground">
                  {chip.subtitle}
                </span>
              </span>
            </button>
            <button
              type="button"
              disabled={busy || missing || Boolean(unusableReason)}
              onClick={confirmRetry}
              className="btn-amber btn-sm min-h-[var(--control-height-md)] @lg:min-h-0"
            >
              Try again
            </button>
            <button
              type="button"
              onClick={closeChooser}
              className="btn-quiet btn-sm min-h-[var(--control-height-md)] @lg:min-h-0"
            >
              Cancel
            </button>
          </div>
          {unusableReason && <p className="text-xs text-muted-foreground">{unusableReason}</p>}
          {pickerOpen && (
            <AgentPicker
              value={selection}
              rememberModel={false}
              onChange={setSelection}
              onClose={() => setPickerOpen(false)}
            />
          )}
        </div>
      )}
      {missing && <p className="mt-2 text-xs text-muted-foreground">{NOT_HERE}</p>}
      {error && (
        <p className="mt-2 text-xs text-danger" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function overallMark(update: CustomizeUpdate): UpdateChangeStatus {
  if (update.status === "done") return "applied";
  if (update.status === "needs-you") return "needs-you";
  return "applying";
}

/**
 * ADE has a new version and carries kept changes over to it, one by one. Nothing changes for the
 * user until it finishes; a change that does not fit waits for their choice. One line says where
 * the update stands; each change's progress sits behind Details, and only a choice stays open.
 */
export function UpdateNotice({ state }: { state: CustomizeState }) {
  const [open, setOpen] = useState(false);
  const agents = useAdeState((all) => all.agents);
  const update = state.update;
  if (!update) return null;
  const done = update.status === "done";
  // Finished and restarted (or nothing to restart into): nothing left to say.
  if (done && state.switch.status === "idle") return null;
  const total = update.changes.length;
  const carried = update.changes.filter((c) => c.status === "applied").length;
  const needsYou = update.status === "needs-you";
  const waiting = update.changes.filter((c) => c.status === "needs-you");
  const count = total === 1 ? "1 change" : `${total} changes`;
  const summary = done
    ? `${carried} of ${count} carried over`
    : needsYou
      ? "needs your choice"
      : total
        ? `carrying ${count} over`
        : "getting it ready";
  return (
    <section
      aria-label={`ADE ${update.to}`}
      role={needsYou ? "alert" : "status"}
      className={`overflow-hidden rounded-md border border-border bg-surface-muted ${needsYou ? "border-l-2 border-l-amber" : ""}`}
    >
      <div className="flex min-h-10 items-center gap-3 px-4 py-2">
        <RowMark status={overallMark(update)} />
        <p className="min-w-0 flex-1 truncate text-ui text-foreground">
          {done ? `On ADE ${update.to}` : `ADE ${update.to} is out`}
          <span className="text-[color:var(--text-secondary)]"> · {summary}</span>
        </p>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary"
        >
          Details
          <ChevronDown
            className={`size-3.5 transition-transform motion-reduce:transition-none ${open ? "rotate-180" : ""}`}
            strokeWidth={1.5}
            aria-hidden
          />
        </button>
      </div>
      {open && (
        <div className="border-t border-border px-4 py-2">
          <p className="text-xs leading-5 text-[color:var(--text-secondary)]">
            {done
              ? `Restart ADE to start using ${update.to}.`
              : `You're still on ${update.from} with your changes until this finishes.`}
          </p>
          {total > 0 && (
            <ul className="mt-1 divide-y divide-border">
              {update.changes.map((change) => (
                <li key={change.id} className="py-1.5">
                  <div className="flex items-center gap-3">
                    <RowMark status={change.status} />
                    <span className="min-w-0 flex-1 truncate text-xs text-foreground">
                      {change.title}
                    </span>
                    <span className={`shrink-0 text-xs ${ROW[change.status].text}`}>
                      {ROW[change.status].label}
                    </span>
                  </div>
                  {change.chosen && change.status === "applying" && (
                    <p className="mt-0.5 pl-7 text-xs break-words text-muted-foreground">
                      Trying again with{" "}
                      {agents.find((agent) => agent.id === change.agentId)?.name ?? change.agentId}
                      {change.model ? ` · ${change.model}` : ""}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {waiting.map((change) => (
        <NeedsYouCard key={change.id} change={change} update={update} />
      ))}
      {needsYou && !waiting.length && <NeedsYouCard update={update} />}
      {done && (
        <div className="border-t border-border px-4 py-3">
          <SwitchCard
            state={state}
            title={`Ready on ADE ${update.to}. Restart ADE to start using it.`}
          />
        </div>
      )}
    </section>
  );
}

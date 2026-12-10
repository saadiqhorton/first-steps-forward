import { Pause, Play, Target, X } from "lucide-react";
import { TextShimmer } from "@/components/arc/text-shimmer/text-shimmer";
import type { SessionGoal } from "@/lib/ade/types";

const STATUS: Record<SessionGoal["status"], { label: string; cls: string; dot: string }> = {
  active: { label: "Working toward goal", cls: "text-teal-deep", dot: "bg-teal" },
  paused: { label: "Paused", cls: "text-primary-deep", dot: "bg-primary" },
  "reported-met": { label: "Agent reports goal met", cls: "text-muted-foreground", dot: "bg-teal" },
};

/** Session goal above the follow-up composer; shares the footer card style with "Waiting to send". */
export function SessionGoalCard({
  goal,
  running,
  sending,
  canResume,
  onCommand,
}: {
  goal: SessionGoal;
  running: boolean;
  sending: boolean;
  canResume: boolean;
  onCommand: (command: "/goal pause" | "/goal resume" | "/goal clear") => void;
}) {
  const status = STATUS[goal.status];
  const working = goal.status === "active" && running;
  return (
    <section
      aria-label="Session goal"
      className="mb-3 rounded-md border border-border bg-background px-4 py-3"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <p className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground">
          <Target className="size-3.5 text-muted-foreground" aria-hidden />
          Goal
        </p>
        <span
          role="status"
          aria-live="polite"
          className={`inline-flex items-center gap-1.5 text-xs font-medium ${status.cls}`}
        >
          <span
            className={`size-1.5 rounded-full ${status.dot} ${working ? "animate-pulse-soft" : ""}`}
            aria-hidden
          />
          {working ? <TextShimmer>{status.label}</TextShimmer> : status.label}
        </span>
        <span className="ml-auto font-mono text-xs text-muted-foreground tabular-nums">
          Turn {Math.min(goal.turns, goal.turnLimit)} of {goal.turnLimit}
        </span>
      </div>
      <p className="mt-1.5 text-ui leading-relaxed break-words text-foreground">{goal.condition}</p>
      {(goal.reason || goal.evidence) && (
        <dl className="mt-2 space-y-1 text-xs leading-relaxed">
          {goal.reason && (
            <div className="flex gap-2">
              <dt className="shrink-0 text-muted-foreground">
                {goal.status === "paused" ? "Stopped because" : "Note"}
              </dt>
              <dd className="min-w-0 break-words text-foreground">{goal.reason}</dd>
            </div>
          )}
          {goal.evidence && (
            <div className="flex gap-2">
              <dt className="shrink-0 text-muted-foreground">Evidence</dt>
              <dd className="min-w-0 break-words text-foreground">{goal.evidence}</dd>
            </div>
          )}
        </dl>
      )}
      <div className="mt-2 flex flex-wrap gap-2">
        {goal.status === "active" && (
          <button
            type="button"
            className="btn-quiet btn-sm"
            disabled={sending}
            onClick={() => onCommand("/goal pause")}
          >
            <Pause className="size-3.5" aria-hidden />
            Pause goal
          </button>
        )}
        {goal.status === "paused" && canResume && (
          <button
            type="button"
            className="btn-amber btn-sm"
            disabled={running || sending}
            onClick={() => onCommand("/goal resume")}
          >
            <Play className="size-3.5" aria-hidden />
            Resume goal
          </button>
        )}
        <button
          type="button"
          className="btn-quiet btn-sm"
          disabled={sending}
          onClick={() => onCommand("/goal clear")}
        >
          <X className="size-3.5" aria-hidden />
          Clear goal
        </button>
      </div>
    </section>
  );
}

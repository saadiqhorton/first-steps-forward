import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import {
  AMBER_TEXT,
  runningWithoutChanges,
  shownStatus,
  updateRowFor,
  TONE_CLASS,
  STATUS_META,
  type Change,
  type CustomizeState,
} from "@/lib/ade/customizeApi";
import { timeAgo, useAdeState, useNow } from "@/lib/ade/store";
import { ChangeStatusLabel } from "./ChangeStatusLabel";
import { changeDetail } from "./customizeText";

export function Breadcrumb({ right }: { right?: ReactNode }) {
  return (
    <div className="flex items-center gap-2">
      <Link to="/workspace" className="label-mono hover:text-foreground">
        Workspace
      </Link>
      <span className="label-mono">/ customize</span>
      {/* Phones: the rail already says who started it and when; the row stays uncrowded. */}
      {right ? (
        <span className="label-mono ml-auto hidden truncate @lg:inline">{right}</span>
      ) : null}
    </div>
  );
}

export function ChangeHeader({
  change,
  state,
  actions,
}: {
  change: Change;
  state: CustomizeState;
  actions?: ReactNode;
}) {
  const now = useNow();
  const agents = useAdeState((s) => s.agents);
  const agent = agents.find((a) => a.id === change.agentId);
  const tone = TONE_CLASS[STATUS_META[change.status].tone];
  // A kept change's line follows the switch: amber until ADE runs it, red if it didn't start.
  const keptTone =
    change.status !== "kept"
      ? null
      : state.switch.status === "failed"
        ? { text: "text-danger", dot: "bg-danger" }
        : state.switch.status !== "idle"
          ? {
              text: AMBER_TEXT,
              dot: `bg-primary ${state.switch.status === "pending" ? "" : "animate-pulse-soft"}`,
            }
          : runningWithoutChanges(state)
            ? { text: "text-muted-foreground", dot: "bg-muted-foreground" }
            : { text: "text-teal-deep", dot: "bg-teal" };
  const updateRow = updateRowFor(state, change.id);
  const doesNotFit = updateRow?.status === "needs-you";
  const line = doesNotFit ? TONE_CLASS.attention : (keptTone ?? tone);
  const detail = doesNotFit
    ? `Doesn't fit ADE ${state.update?.to ?? "the new version"} yet · choose what to do below`
    : changeDetail(change, state);
  const started = Date.parse(change.createdAt);
  return (
    <header className="shrink-0 border-b border-border px-4 pt-4 pb-3 @lg:px-7 @lg:pt-5 @lg:pb-4">
      <div className="mx-auto w-full max-w-3xl">
        <Breadcrumb
          right={`started ${timeAgo(now, Number.isFinite(started) ? started : undefined) || "earlier"} · ${agent?.short ?? change.agentId}`}
        />
        <div className="mt-2 flex min-w-0 items-start gap-3">
          <h1
            className="line-clamp-2 min-w-0 text-base font-medium leading-snug break-words @lg:text-lg"
            title={change.request}
          >
            {change.title}
          </h1>
          <span className="mt-1 hidden shrink-0 @lg:inline-flex">
            <ChangeStatusLabel status={shownStatus(change, state)} />
          </span>
          {actions ? <div className="ml-auto shrink-0">{actions}</div> : null}
        </div>
        <p className={`mt-2 flex min-w-0 items-center gap-2 text-xs ${line.text}`}>
          <span className={`size-1.5 shrink-0 rounded-full ${line.dot}`} aria-hidden />
          <span className="min-w-0 truncate">{detail}</span>
        </p>
      </div>
    </header>
  );
}

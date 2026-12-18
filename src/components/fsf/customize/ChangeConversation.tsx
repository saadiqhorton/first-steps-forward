import { useEffect, useRef, useState } from "react";
import { ChevronRight, Wrench } from "lucide-react";
import { AnimatePresence } from "motion/react";
import { MotionItem } from "@/components/fsf/motion";
import { PermissionRequestCard } from "@/components/fsf/PermissionRequestCard";
import { SessionMessage } from "@/components/fsf/SessionMessage";
import { TextShimmer } from "@/components/arc/text-shimmer/text-shimmer";
import { BUSY, type Change } from "@/lib/fsf/customizeApi";
import { currentActivity } from "@/lib/fsf/formatLogs.mjs";
import { scrollToEnd } from "@/lib/fsf/scrollToEnd";
import { useFsf, useFsfState, useSession, useSessionLogs } from "@/lib/fsf/store";
import type { Message } from "@/lib/fsf/types";
import { FilesList } from "./FilesPanel";
import { isFixOpening, isFixSentNotice } from "./fixPrompt.mjs";
import { threadItems } from "./thread.mjs";

const MAX_FIX_ATTEMPTS = 2;

/** What a newer local service may attach to the follow-up it sends after failed checks. */
interface FixPresentation {
  kind?: string;
  checks?: string[];
  attempt?: number;
  maxAttempts?: number;
  fix?: { checks?: string[]; attempt?: number; maxAttempts?: number };
}

/**
 * FSF's own follow-up after failed checks, as opposed to something the person typed. Uses the
 * message's presentation when the local service marks it, else FSF's fixed opening line.
 */
function fixPromptInfo(
  message: Message,
): { checks: string[]; attempt?: number; max?: number; line?: string } | null {
  if (message.role !== "user") return null;
  const p = message.presentation as (Message["presentation"] & FixPresentation) | undefined;
  const meta = p?.fix ?? (p?.kind && /fix/i.test(p.kind) ? p : null);
  const opening = isFixOpening(message.text);
  const line =
    p && (p.kind === "fsf" || isFixSentNotice(p.text))
      ? p.text.replace(/\s*\(attempt (\d+) of (\d+)\)$/, " · attempt $1 of $2")
      : undefined;
  if (!meta && !opening && !line) return null;
  const named = [...message.text.matchAll(/Check "([^"]+)" failed/g)].map((m) => m[1] ?? "");
  return {
    checks: meta?.checks?.length ? meta.checks : named.filter(Boolean),
    ...(meta?.attempt ? { attempt: meta.attempt } : {}),
    ...(meta?.maxAttempts ? { max: meta.maxAttempts } : {}),
    ...(line ? { line } : {}),
  };
}

function names(checks: string[]) {
  if (checks.length <= 1) return checks[0] ?? "check";
  return `${checks.slice(0, -1).join(", ")} and ${checks[checks.length - 1]}`;
}

/** A compact system row for FSF's automatic fix request; the full text stays one click away. */
function FixPromptRow({
  message,
  info,
  attempt,
}: {
  message: Message;
  info: NonNullable<ReturnType<typeof fixPromptInfo>>;
  attempt: number;
}) {
  const [open, setOpen] = useState(false);
  const n = info.attempt ?? attempt;
  const line =
    info.line ??
    `FSF sent the failing ${names(info.checks)} output to the agent · attempt ${n} of ${info.max ?? MAX_FIX_ATTEMPTS}`;
  return (
    <div className="py-1">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full min-w-0 items-center gap-2 text-left text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary"
      >
        <Wrench className="size-3.5 shrink-0" strokeWidth={1.5} aria-hidden />
        <span className="min-w-0 flex-1">{line}</span>
        <ChevronRight
          className={`size-3.5 shrink-0 transition-transform motion-reduce:transition-none ${open ? "rotate-90" : ""}`}
          strokeWidth={1.5}
          aria-hidden
        />
      </button>
      {open && (
        <pre className="mt-2 max-h-60 overflow-auto rounded-md border border-border bg-background p-3 font-mono text-xs leading-5 whitespace-pre-wrap break-words text-[color:var(--text-secondary)]">
          {message.text}
        </pre>
      )}
    </div>
  );
}

/** Automatic fix attempts of a change whose checks now pass, folded behind one quiet row. */
function ResolvedAttempts({
  messages,
  attempts,
  agentName,
  firstAttempt,
}: {
  messages: Message[];
  attempts: number;
  agentName: string | undefined;
  firstAttempt: number;
}) {
  const [open, setOpen] = useState(false);
  let n = firstAttempt;
  return (
    <div className="py-1">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full min-w-0 items-center gap-2 text-left text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary"
      >
        <Wrench className="size-3.5 shrink-0" strokeWidth={1.5} aria-hidden />
        <span className="min-w-0 flex-1">
          Fixed after {attempts} automatic attempt{attempts === 1 ? "" : "s"}
        </span>
        <ChevronRight
          className={`size-3.5 shrink-0 transition-transform motion-reduce:transition-none ${open ? "rotate-90" : ""}`}
          strokeWidth={1.5}
          aria-hidden
        />
      </button>
      {open && (
        <div className="mt-2 space-y-3 border-l border-border pl-4">
          {messages.map((message) => {
            const fix = fixPromptInfo(message);
            if (fix) n += 1;
            return fix ? (
              <FixPromptRow key={message.id} message={message} info={fix} attempt={n} />
            ) : (
              <SessionMessage key={message.id} message={message} agentName={agentName} />
            );
          })}
        </div>
      )}
    </div>
  );
}

/** The change's agent session, rendered with the same message parts as a project conversation. */
export function ChangeConversation({ change }: { change: Change }) {
  const { stop } = useFsf();
  const agents = useFsfState((s) => s.agents);
  const agent = agents.find((a) => a.id === change.agentId);
  const session = useSession(change.sessionId);
  const logs = useSessionLogs(change.status === "working" ? change.sessionId : "");
  const scrollRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const messages = session.data?.messages ?? [];
  const permissions = (session.data?.pendingPermissions ?? []).filter(
    (request) => request.kind !== "dev_command",
  );
  const busy = BUSY.includes(change.status);
  const last = messages[messages.length - 1];
  let fixCount = 0;
  // Checks pass now: earlier automatic attempts would contradict "all checks passed".
  const resolved = change.status === "ready" || change.status === "kept";

  useEffect(() => {
    return stick.current ? scrollToEnd(scrollRef.current) : undefined;
  }, [messages.length, last?.text.length, change.status, permissions.length]);

  return (
    <div
      ref={scrollRef}
      onScroll={() => {
        const el = scrollRef.current;
        if (el) stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
      }}
      className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto px-4 py-5 @lg:px-7"
    >
      <div className="mx-auto w-full max-w-3xl space-y-3">
        {session.isPending && change.sessionId ? (
          <p className="text-ui text-muted-foreground">Loading the conversation…</p>
        ) : session.isError ? (
          <div className="rounded-md border border-danger/30 bg-danger/5 px-4 py-3 text-ui">
            The conversation could not be loaded:{" "}
            {session.error instanceof Error ? session.error.message : String(session.error)}
          </div>
        ) : (
          <AnimatePresence initial={false}>
            {threadItems(messages, (m) => !!fixPromptInfo(m), resolved).map((item) => {
              if (item.kind === "resolved") {
                const first = fixCount;
                fixCount += item.attempts;
                return (
                  <MotionItem key={item.id} layout={false}>
                    <ResolvedAttempts
                      messages={item.messages}
                      attempts={item.attempts}
                      agentName={agent?.short}
                      firstAttempt={first}
                    />
                  </MotionItem>
                );
              }
              const { message } = item;
              const fix = item.kind === "fix" ? fixPromptInfo(message) : null;
              if (fix) fixCount += 1;
              return (
                <MotionItem key={message.id} layout={false}>
                  {fix ? (
                    <FixPromptRow message={message} info={fix} attempt={fixCount} />
                  ) : item.kind === "same" ? (
                    <p className="py-1 text-xs text-muted-foreground">
                      {agent?.short ?? "The agent"} answered the same again.
                    </p>
                  ) : (
                    <SessionMessage
                      message={message}
                      agentName={agent?.short}
                      streaming={busy && message === last && message.role === "agent"}
                    />
                  )}
                </MotionItem>
              );
            })}
          </AnimatePresence>
        )}

        {permissions.map((request) => (
          <PermissionRequestCard
            key={request.id}
            sessionId={change.sessionId}
            request={request}
            agentName={agent?.short ?? change.agentId}
          />
        ))}

        {busy && (
          <div className="flex flex-wrap items-center gap-3 text-ui text-muted-foreground">
            <span className="size-1.5 animate-pulse-soft rounded-full bg-teal" aria-hidden />
            <TextShimmer>
              {change.status === "checking"
                ? "Running checks"
                : change.status === "fixing"
                  ? "Fixing a failed check"
                  : currentActivity(logs.data?.lines.map((line) => line.text) ?? [])}
            </TextShimmer>
            {change.status !== "checking" && (
              <button
                type="button"
                onClick={() => stop(change.sessionId)}
                className="btn-quiet btn-sm shrink-0 font-medium"
              >
                Stop
              </button>
            )}
          </div>
        )}

        {change.status === "needs-you" && change.reason && (
          <div className="rounded-md border border-primary/40 bg-primary/5 px-4 py-3 text-ui leading-5">
            {change.reason}
          </div>
        )}

        {!busy && change.files.length > 0 && (
          <div className="card-panel px-4 py-3">
            <div className="label-section">
              {change.files.length} file{change.files.length === 1 ? "" : "s"} changed
            </div>
            <div className="mt-2">
              <FilesList files={change.files} />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

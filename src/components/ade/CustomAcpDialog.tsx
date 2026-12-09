import { useEffect, useReducer, useState, type ReactNode } from "react";
import { useMutation } from "@tanstack/react-query";
import { AlertTriangle, Check, Clock, Unplug, X } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { TextShimmer } from "@/components/arc/text-shimmer/text-shimmer";
import {
  addCustomAcpAgent,
  updateCustomAcpAgent,
  type CustomAcpAgent,
  type CustomAcpInput,
} from "@/lib/ade/customAcpApi";
import {
  canCloseDialog,
  classifyFailure,
  reduceDialog,
  type DialogPhase,
  type DialogState,
  type FailureKind,
} from "@/lib/ade/customAcpMachine.mjs";
import type { RequestError } from "@/lib/ade/api";

const FIELD =
  "h-10.5 w-full min-w-0 rounded-md border border-line bg-panel px-3 text-ink placeholder:text-dim/70 disabled:opacity-(--opacity-disabled)";
const INPUT = `${FIELD} text-ui`;
const MONO_INPUT = `${FIELD} font-mono text-(length:--text-xs)`;

type SecretRow = { key: string; name: string; value: string; saved: boolean; removed: boolean };

let rowKey = 0;
const nextKey = () => `row-${++rowKey}`;
const emptySecret = (): SecretRow => ({
  key: nextKey(),
  name: "",
  value: "",
  saved: false,
  removed: false,
});
const savedSecrets = (refs: { name: string; set: boolean }[] | undefined) =>
  (refs ?? []).map((ref) => ({
    key: nextKey(),
    name: ref.name,
    value: "",
    saved: ref.set,
    removed: false,
  }));

function secretPayload(rows: SecretRow[], editing: boolean) {
  const out: Record<string, string | null> = {};
  for (const row of rows) {
    const name = row.name.trim();
    if (!name) continue;
    if (row.saved || (editing && row.removed)) {
      if (row.removed) out[name] = null;
      else out[name] = row.value;
    } else if (!row.removed && row.value) out[name] = row.value;
  }
  return out;
}

const FAILURE_COPY: Record<
  FailureKind,
  { title: string; hint: string; icon: typeof AlertTriangle }
> = {
  "missing-binary": {
    title: "Command not found",
    hint: "ADE could not find that executable on PATH. Use a name on PATH or an absolute path.",
    icon: Unplug,
  },
  timeout: {
    title: "Handshake timed out",
    hint: "The process did not finish ACP initialize within 15 seconds. Check that it speaks ACP on stdin and stdout.",
    icon: Clock,
  },
  protocol: {
    title: "This agent speaks a different ACP version",
    hint: "ADE supports protocol version 1. The process reported another version.",
    icon: AlertTriangle,
  },
  handshake: {
    title: "The process stopped during handshake",
    hint: "The command started, then exited before it answered ACP initialize. Check its arguments and logs.",
    icon: AlertTriangle,
  },
  invalid: {
    title: "Could not save this harness",
    hint: "Fix the fields below and try the handshake again.",
    icon: AlertTriangle,
  },
};

export type CustomAcpTarget = { kind: "add" } | { kind: "edit"; agent: CustomAcpAgent };

export function CustomAcpDialog({
  target,
  onClose,
  onSaved,
}: {
  target: CustomAcpTarget | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [phase, setPhase] = useState<DialogPhase>("editing");
  return (
    <Dialog
      open={target !== null}
      onOpenChange={(open) => {
        if (!open && canCloseDialog(phase)) onClose();
      }}
    >
      <DialogContent className="block max-h-[90vh] w-[calc(100vw-2rem)] max-w-xl gap-0 overflow-y-auto border-line bg-paper p-0 sm:rounded-md">
        {target && (
          <CustomAcpForm
            key={target.kind === "edit" ? target.agent.id : "add"}
            target={target}
            onClose={onClose}
            onSaved={onSaved}
            onPhase={setPhase}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function CustomAcpForm({
  target,
  onClose,
  onSaved,
  onPhase,
}: {
  target: CustomAcpTarget;
  onClose: () => void;
  onSaved: () => void;
  onPhase: (phase: DialogPhase) => void;
}) {
  const editing = target.kind === "edit" ? target.agent : null;
  const [name, setName] = useState(editing?.name ?? "");
  const [command, setCommand] = useState(editing?.command ?? "");
  const [args, setArgs] = useState<string[]>(editing?.args?.length ? [...editing.args, ""] : [""]);
  const [cwd, setCwd] = useState(editing?.cwd ?? "");
  const [installArgv, setInstallArgv] = useState<string[]>(
    editing?.installArgv?.length ? [...editing.installArgv, ""] : [""],
  );
  const [updateArgv, setUpdateArgv] = useState<string[]>(
    editing?.updateArgv?.length ? [...editing.updateArgv, ""] : [""],
  );
  const [versionArgv, setVersionArgv] = useState<string[]>(
    editing?.versionArgv?.length ? [...editing.versionArgv, ""] : [""],
  );
  const [env, setEnv] = useState<SecretRow[]>(
    editing ? [...savedSecrets(editing.env), emptySecret()] : [emptySecret()],
  );
  const [dialog, dispatch] = useReducer(reduceDialog, {
    phase: "editing" as const,
    mode: editing ? ("edit" as const) : ("add" as const),
  });
  useEffect(() => {
    onPhase(dialog.phase);
  }, [dialog.phase, onPhase]);

  const save = useMutation({
    mutationFn: async () => {
      const compactArgv = (rows: string[]) =>
        rows.map((arg) => arg.trimEnd()).filter((arg) => arg.length > 0);
      const payload: CustomAcpInput = {
        name: name.trim(),
        command: command.trim(),
        args: compactArgv(args),
        env: secretPayload(env, !!editing),
      };
      if (cwd.trim()) payload.cwd = cwd.trim();
      else if (editing) payload.cwd = null;
      const install = compactArgv(installArgv);
      const update = compactArgv(updateArgv);
      const version = compactArgv(versionArgv);
      if (install.length) payload.installArgv = install;
      else if (editing) payload.installArgv = [];
      if (update.length) payload.updateArgv = update;
      else if (editing) payload.updateArgv = [];
      if (version.length) payload.versionArgv = version;
      else if (editing) payload.versionArgv = [];
      return editing ? updateCustomAcpAgent(editing.id, payload) : addCustomAcpAgent(payload);
    },
    onMutate: () => {
      dispatch({ type: "submit" });
    },
    onSuccess: (result) => {
      dispatch({ type: "succeed", name: result.agent.name });
      onSaved();
    },
    onError: (cause) => {
      const error = cause as RequestError;
      dispatch({
        type: "fail",
        failure: classifyFailure(error),
        message:
          error instanceof Error && error.message ? error.message : "Could not save this harness.",
      });
    },
  });

  useEffect(() => {
    if (dialog.phase !== "saved") return;
    const timer = window.setTimeout(() => onClose(), 1400);
    return () => window.clearTimeout(timer);
  }, [dialog.phase, onClose]);

  const locked = dialog.phase === "validating" || dialog.phase === "saved";
  const closeable = canCloseDialog(dialog.phase);

  return (
    <form
      className="p-6"
      data-state={dialog.phase}
      data-failure={dialog.phase === "failed" ? dialog.failure : undefined}
      aria-busy={dialog.phase === "validating"}
      onSubmit={(event) => {
        event.preventDefault();
        if (dialog.phase !== "editing" && dialog.phase !== "failed") return;
        save.mutate();
      }}
    >
      <DialogHeader state={dialog} editing={editing} />
      {dialog.phase === "saved" ? (
        <SavedPanel name={dialog.name} onClose={onClose} />
      ) : dialog.phase === "validating" ? (
        <ValidatingPanel name={name} command={command} args={args} />
      ) : (
        <>
          {dialog.phase === "failed" ? (
            <FailurePanel
              failure={dialog.failure}
              message={dialog.message}
              onRetry={() => dispatch({ type: "retry" })}
            />
          ) : null}
          <div className="mt-5 grid gap-5">
            <Field label="Name">
              <input
                className={INPUT}
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="DeepSeek Harness"
                maxLength={60}
                required
                autoFocus={dialog.phase === "editing"}
                disabled={locked}
              />
            </Field>
            <Field
              label="Command"
              help="An executable on PATH, or an absolute path. Not a shell command."
            >
              <input
                className={MONO_INPUT}
                value={command}
                onChange={(event) => setCommand(event.target.value)}
                placeholder="dsh"
                spellCheck={false}
                required
                disabled={locked}
              />
            </Field>
            <ArgRows args={args} onChange={setArgs} disabled={locked} />
            <ArgRows
              args={installArgv}
              onChange={setInstallArgv}
              disabled={locked}
              label="Install command"
              itemName="Install command"
              help="Optional argv ADE runs to install this harness. First item is the executable. Used when the command is missing, and as an override."
              firstPlaceholder="uv"
            />
            <ArgRows
              args={updateArgv}
              onChange={setUpdateArgv}
              disabled={locked}
              label="Update command"
              itemName="Update command"
              help="Optional argv ADE runs to update this harness. Overrides the detected package manager. First item is the executable."
              firstPlaceholder="uv"
            />
            <ArgRows
              args={versionArgv}
              onChange={setVersionArgv}
              disabled={locked}
              label="Version command"
              itemName="Version command"
              help="Optional argv that prints the installed version. Default is the harness command with --version."
              firstPlaceholder="dsh"
            />
            <Field
              label="Working directory"
              help="Optional. The agent process starts here; ACP still sees the project folder as the session cwd."
            >
              <input
                className={MONO_INPUT}
                value={cwd}
                onChange={(event) => setCwd(event.target.value)}
                placeholder="/absolute/path (optional)"
                spellCheck={false}
                disabled={locked}
              />
            </Field>
            <SecretRows rows={env} onChange={setEnv} disabled={locked} />
          </div>
          <div className="mt-6 flex gap-2">
            <button type="submit" disabled={locked} className="btn-amber btn-md">
              {editing ? "Save harness" : "Add harness"}
            </button>
            <button
              type="button"
              onClick={onClose}
              disabled={!closeable}
              className="btn-quiet btn-md"
            >
              Cancel
            </button>
          </div>
        </>
      )}
    </form>
  );
}

function DialogHeader({ state, editing }: { state: DialogState; editing: CustomAcpAgent | null }) {
  const title =
    state.phase === "validating"
      ? "Checking the handshake"
      : state.phase === "saved"
        ? "Harness saved"
        : editing
          ? `Edit ${editing.name}`
          : "Add ACP harness";
  const description =
    state.phase === "validating"
      ? "ADE is sending ACP initialize to this command. This is the same handshake built-in ACP agents use."
      : state.phase === "saved"
        ? "The command answered initialize. It is in the picker next to the built-in agents."
        : "A local command that speaks the Agent Client Protocol on stdin/stdout. ADE starts it with an argument array, never a shell. Environment values stay on this machine and are never shown again.";
  return (
    <>
      <DialogTitle className="pr-6 text-xl font-medium leading-snug">{title}</DialogTitle>
      <DialogDescription className="mt-2 text-ui! leading-normal text-dim">
        {description}
      </DialogDescription>
    </>
  );
}

function ValidatingPanel({
  name,
  command,
  args,
}: {
  name: string;
  command: string;
  args: string[];
}) {
  const line = [command, ...args.filter((arg) => arg.trim())].join(" ");
  return (
    <div
      className="mt-5 grid gap-3 rounded-lg border border-line bg-ink/[0.03] p-4"
      data-state="validating"
    >
      <TextShimmer as="p" className="text-ui text-dim">
        {`${name || "This harness"} is starting. ADE waits up to 15 seconds for ACP initialize.`}
      </TextShimmer>
      {line ? <p className="truncate font-mono text-(length:--text-xs) text-dim">{line}</p> : null}
    </div>
  );
}

function FailurePanel({
  failure,
  message,
  onRetry,
}: {
  failure: FailureKind;
  message: string;
  onRetry: () => void;
}) {
  const copy = FAILURE_COPY[failure];
  const Icon = copy.icon;
  return (
    <div
      className="mt-5 grid gap-3 rounded-lg border border-line bg-ink/[0.03] p-4"
      data-state="failed"
      data-failure={failure}
      role="alert"
    >
      <div className="flex items-start gap-3">
        <span className="grid size-8 shrink-0 place-items-center rounded-sm bg-danger/10 text-danger">
          <Icon className="size-4" strokeWidth={1.5} aria-hidden />
        </span>
        <div className="min-w-0">
          <p className="text-ui font-medium">{copy.title}</p>
          <p className="mt-1 text-xs leading-relaxed text-dim">{copy.hint}</p>
          <p className="mt-2 font-mono text-(length:--text-xs) leading-relaxed text-danger">
            {message}
          </p>
        </div>
      </div>
      <button type="button" className="btn-quiet btn-sm w-fit" onClick={onRetry}>
        Edit command
      </button>
    </div>
  );
}

function SavedPanel({ name, onClose }: { name: string; onClose: () => void }) {
  return (
    <div className="mt-5 grid gap-4" data-state="saved">
      <div className="flex items-start gap-3 rounded-lg border border-line bg-teal/10 p-4">
        <span className="grid size-8 shrink-0 place-items-center rounded-sm bg-teal/15 text-teal-deep">
          <Check className="size-4" strokeWidth={1.5} aria-hidden />
        </span>
        <div>
          <p className="text-ui font-medium">{name} is in the picker</p>
          <p className="mt-1 text-xs leading-relaxed text-dim">
            Choose it on the next turn the same way you choose a built-in agent.
          </p>
        </div>
      </div>
      <button type="button" className="btn-amber btn-md w-fit" onClick={onClose}>
        Done
      </button>
    </div>
  );
}

function Field({
  label,
  help,
  children,
}: {
  label: string;
  help?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="grid min-w-0 gap-2">
      <label className="grid min-w-0 gap-2">
        <span className="label-mono">{label}</span>
        {children}
      </label>
      {help && <p className="text-xs leading-normal text-(--text-secondary)">{help}</p>}
    </div>
  );
}

function ArgRows({
  args,
  onChange,
  disabled,
  label = "Arguments",
  help = "One argv item per row. Nothing is expanded by a shell.",
  firstPlaceholder = "--profile",
  itemName = "Argument",
}: {
  args: string[];
  onChange: (args: string[]) => void;
  disabled: boolean;
  label?: string;
  help?: string;
  firstPlaceholder?: string;
  itemName?: string;
}) {
  const update = (index: number, value: string) => {
    const next = args.map((arg, i) => (i === index ? value : arg));
    const last = next.at(-1);
    onChange(last ? [...next, ""] : next);
  };
  const remove = (index: number) => {
    const next = args.filter((_, i) => i !== index);
    onChange(next.length ? (next.at(-1) ? [...next, ""] : next) : [""]);
  };
  return (
    <div className="grid gap-2">
      <div className="label-mono">{label}</div>
      <p className="text-xs leading-normal text-(--text-secondary)">{help}</p>
      {args.map((arg, index) => (
        <div key={index} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
          <input
            className={MONO_INPUT}
            value={arg}
            onChange={(event) => update(index, event.target.value)}
            placeholder={index === 0 ? firstPlaceholder : "Next argument"}
            aria-label={`${itemName} ${index + 1}`}
            spellCheck={false}
            disabled={disabled}
          />
          {args.length > 1 && (
            <button
              type="button"
              onClick={() => remove(index)}
              aria-label={`Remove argument ${index + 1}`}
              disabled={disabled}
              className="grid size-7 place-items-center rounded-lg text-dim transition-colors hover:bg-ink/[0.04] hover:text-ink"
            >
              <X className="size-3.5" strokeWidth={1.5} aria-hidden />
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

function SecretInput({
  value,
  onChange,
  saved,
  placeholder,
  label,
  disabled,
}: {
  value: string;
  onChange: (value: string) => void;
  saved: boolean;
  placeholder: string;
  label: string;
  disabled: boolean;
}) {
  return (
    <span className="relative block min-w-0">
      <input
        type="password"
        className={INPUT}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={saved ? "" : placeholder}
        aria-label={label}
        autoComplete="new-password"
        spellCheck={false}
        disabled={disabled}
      />
      {saved && !value && (
        <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center gap-1 text-xs text-teal-deep">
          <Check className="size-3" strokeWidth={1.5} aria-hidden />
          Saved
        </span>
      )}
    </span>
  );
}

function SecretRows({
  rows,
  onChange,
  disabled,
}: {
  rows: SecretRow[];
  onChange: (rows: SecretRow[]) => void;
  disabled: boolean;
}) {
  const update = (key: string, patch: Partial<SecretRow>) => {
    const next = rows.map((row) => (row.key === key ? { ...row, ...patch } : row));
    const last = next.filter((row) => !row.removed).at(-1);
    onChange(last && !last.saved && (last.name || last.value) ? [...next, emptySecret()] : next);
  };
  const remove = (row: SecretRow) => {
    const next = row.saved
      ? rows.map((item) => (item.key === row.key ? { ...item, removed: true, value: "" } : item))
      : rows.filter((item) => item.key !== row.key);
    const visible = next.filter((item) => !item.removed);
    const last = visible.at(-1);
    onChange(!last || last.saved || last.name || last.value ? [...next, emptySecret()] : next);
  };
  return (
    <div className="grid gap-2">
      <div className="label-mono">Environment variables</div>
      <p className="text-xs leading-normal text-(--text-secondary)">
        Optional. Values are stored on this machine (mode 0600) and passed to the process. They are
        never shown back.
      </p>
      {rows
        .filter((row) => !row.removed)
        .map((row) => (
          <div
            key={row.key}
            className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-2"
            data-env-saved={row.saved ? "true" : "false"}
          >
            <input
              className={MONO_INPUT}
              value={row.name}
              onChange={(event) => update(row.key, { name: event.target.value })}
              placeholder="NAME"
              aria-label="variable name"
              readOnly={row.saved}
              spellCheck={false}
              disabled={disabled}
            />
            <SecretInput
              value={row.value}
              onChange={(value) => update(row.key, { value })}
              saved={row.saved}
              placeholder="Value, kept secret"
              label={`${row.name || "variable"} value`}
              disabled={disabled}
            />
            <button
              type="button"
              onClick={() => remove(row)}
              aria-label="Remove variable"
              disabled={disabled}
              className="grid size-7 place-items-center rounded-lg text-dim transition-colors hover:bg-ink/[0.04] hover:text-ink"
            >
              <X className="size-3.5" strokeWidth={1.5} aria-hidden />
            </button>
          </div>
        ))}
    </div>
  );
}

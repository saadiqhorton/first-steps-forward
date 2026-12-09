import { useState, type ReactNode } from "react";
import { useMutation } from "@tanstack/react-query";
import { Check, Plus, X } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import {
  addCustomAcpAgent,
  updateCustomAcpAgent,
  type CustomAcpAgent,
  type CustomAcpInput,
} from "@/lib/ade/customAcpApi";

const FIELD =
  "h-10.5 w-full min-w-0 rounded-md border border-line bg-panel px-3 text-ink placeholder:text-dim/70";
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

export function CustomAcpDialog({
  target,
  onClose,
  onSaved,
}: {
  target: { kind: "add" } | { kind: "edit"; agent: CustomAcpAgent } | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="block max-h-[90vh] w-[calc(100vw-2rem)] max-w-xl gap-0 overflow-y-auto border-line bg-paper p-0 sm:rounded-md">
        {target && <CustomAcpForm target={target} onClose={onClose} onSaved={onSaved} />}
      </DialogContent>
    </Dialog>
  );
}

function CustomAcpForm({
  target,
  onClose,
  onSaved,
}: {
  target: { kind: "add" } | { kind: "edit"; agent: CustomAcpAgent };
  onClose: () => void;
  onSaved: () => void;
}) {
  const editing = target.kind === "edit" ? target.agent : null;
  const [name, setName] = useState(editing?.name ?? "");
  const [command, setCommand] = useState(editing?.command ?? "");
  const [args, setArgs] = useState<string[]>(editing?.args?.length ? [...editing.args, ""] : [""]);
  const [cwd, setCwd] = useState(editing?.cwd ?? "");
  const [env, setEnv] = useState<SecretRow[]>(
    editing ? [...savedSecrets(editing.env), emptySecret()] : [emptySecret()],
  );
  const [error, setError] = useState("");

  const save = useMutation({
    mutationFn: async () => {
      const payload: CustomAcpInput = {
        name: name.trim(),
        command: command.trim(),
        args: args.map((arg) => arg.trimEnd()).filter((arg) => arg.length > 0),
        env: secretPayload(env, !!editing),
      };
      if (cwd.trim()) payload.cwd = cwd.trim();
      else if (editing) payload.cwd = null;
      return editing ? updateCustomAcpAgent(editing.id, payload) : addCustomAcpAgent(payload);
    },
    onSuccess: () => {
      onSaved();
      onClose();
    },
    onError: (cause) => {
      setError(
        cause instanceof Error && cause.message ? cause.message : "Could not save this harness.",
      );
    },
  });

  return (
    <form
      className="p-6"
      onSubmit={(event) => {
        event.preventDefault();
        setError("");
        save.mutate();
      }}
    >
      <DialogTitle className="pr-6 text-xl font-medium leading-snug">
        {editing ? `Edit ${editing.name}` : "Add ACP harness"}
      </DialogTitle>
      <DialogDescription className="mt-2 text-ui! leading-normal text-dim">
        A local command that speaks the Agent Client Protocol on stdin/stdout. ADE starts it with an
        argument array, never a shell. Environment values stay on this machine and are never shown
        again.
      </DialogDescription>

      <div className="mt-5 grid gap-5">
        <Field label="Name">
          <input
            className={INPUT}
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="DeepSeek Harness"
            maxLength={60}
            required
            autoFocus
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
          />
        </Field>
        <ArgRows args={args} onChange={setArgs} />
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
          />
        </Field>
        <SecretRows rows={env} onChange={setEnv} />
      </div>

      {error && (
        <p role="alert" className="mt-4 text-xs text-danger">
          {error}
        </p>
      )}
      <div className="mt-6 flex gap-2">
        <button type="submit" disabled={save.isPending} className="btn-amber btn-md">
          {save.isPending ? "Checking handshake…" : editing ? "Save harness" : "Add harness"}
        </button>
        <button type="button" onClick={onClose} className="btn-quiet btn-md">
          Cancel
        </button>
      </div>
    </form>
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

function ArgRows({ args, onChange }: { args: string[]; onChange: (args: string[]) => void }) {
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
      <div className="label-mono">Arguments</div>
      <p className="text-xs leading-normal text-(--text-secondary)">
        One argv item per row. Nothing is expanded by a shell.
      </p>
      {args.map((arg, index) => (
        <div key={index} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
          <input
            className={MONO_INPUT}
            value={arg}
            onChange={(event) => update(index, event.target.value)}
            placeholder={index === 0 ? "--profile" : "Next argument"}
            aria-label={`Argument ${index + 1}`}
            spellCheck={false}
          />
          {args.length > 1 && (
            <button
              type="button"
              onClick={() => remove(index)}
              aria-label={`Remove argument ${index + 1}`}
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
}: {
  value: string;
  onChange: (value: string) => void;
  saved: boolean;
  placeholder: string;
  label: string;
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
}: {
  rows: SecretRow[];
  onChange: (rows: SecretRow[]) => void;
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
        Optional. Values are stored in ~/.ade (mode 0600) and passed to the process. They are never
        shown back.
      </p>
      {rows
        .filter((row) => !row.removed)
        .map((row) => (
          <div
            key={row.key}
            className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-2"
          >
            <input
              className={MONO_INPUT}
              value={row.name}
              onChange={(event) => update(row.key, { name: event.target.value })}
              placeholder="NAME"
              aria-label="variable name"
              readOnly={row.saved}
              spellCheck={false}
            />
            <SecretInput
              value={row.value}
              onChange={(value) => update(row.key, { value })}
              saved={row.saved}
              placeholder="Value, kept secret"
              label={`${row.name || "variable"} value`}
            />
            <button
              type="button"
              onClick={() => remove(row)}
              aria-label="Remove variable"
              className="grid size-7 place-items-center rounded-lg text-dim transition-colors hover:bg-ink/[0.04] hover:text-ink"
            >
              <X className="size-3.5" strokeWidth={1.5} aria-hidden />
            </button>
          </div>
        ))}
    </div>
  );
}

export function AddCustomAcpButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="btn-quiet btn-sm shrink-0">
      <Plus className="size-3.5" strokeWidth={1.5} aria-hidden />
      Add ACP harness
    </button>
  );
}

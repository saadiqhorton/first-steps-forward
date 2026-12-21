// Small shared pieces: status dot, StatusPill, rich text with `code`, the confirm dialog.
import { X } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import type { LocalState, ServerInfo } from "../../shared/types.ts";

export function Dot({ s }: { s: string }) {
  return <span className="m-dot" data-s={s} aria-hidden="true" />;
}

const PILL: Record<string, [string, string]> = {
  ok: ["c-teal", "online"],
  working: ["c-teal", "checking"],
  stopped: ["c-dim", "stopped"],
  failed: ["c-danger", "failed"],
};

export function Pill({ kind, label }: { kind: keyof typeof PILL; label: string }) {
  const [c, dot] = PILL[kind] ?? ["c-dim", "stopped"];
  return (
    <span className={`sp ${c}`} role="status">
      <Dot s={dot} />
      {label}
    </span>
  );
}

/** Text with `backtick` spans rendered as <code>. */
export function Rich({ text }: { text: string }) {
  const parts = text.split("`");
  return <>{parts.map((p, i) => (i % 2 ? <code key={i}>{p}</code> : <span key={i}>{p}</span>))}</>;
}

export function localPill(local: LocalState): ReactNode {
  switch (local.status) {
    case "checking":
      return <Pill kind="working" label="Checking…" />;
    case "starting":
      return <Pill kind="working" label="Starting…" />;
    case "running":
      return <Pill kind="ok" label="Running" />;
    case "missing":
      return <Pill kind="stopped" label="Not installed" />;
    case "failed":
      return <Pill kind="failed" label="Didn't start" />;
    default:
      return <Pill kind="stopped" label="Not running" />;
  }
}

/** The ssh states that come before a connection is up (and the ones after a failure), for the dot and the tooltip. */
const SSH_JOINING = new Set(["connecting", "installing", "starting"]);
const SSH_DOWN = new Set(["reconnecting", "error"]);

export function serverDot(v: ServerInfo): string {
  if (v.certChanged) return "failed";
  const ssh = v.sshStatus?.state;
  if (ssh && SSH_JOINING.has(ssh)) return "checking";
  if (ssh && SSH_DOWN.has(ssh)) return "offline";
  if (!v.connected) return "stopped";
  if (v.status === "offline") return "offline";
  if (v.status === "loading") return "checking";
  return "online";
}

export function serverStateText(v: ServerInfo): string {
  if (v.certChanged) return "Certificate changed. This isn't the server you paired with.";
  const ssh = v.sshStatus?.state;
  if (ssh && SSH_JOINING.has(ssh)) return "Connecting…";
  if (ssh && SSH_DOWN.has(ssh)) return "Offline";
  if (!v.connected) return "Disconnected. Select to reconnect.";
  if (v.status === "offline") return "Offline";
  if (v.status === "loading") return "Connecting…";
  return "Connected";
}

export function lastUsedLabel(iso: string | null, now = new Date()): string {
  if (!iso) return "Not used yet";
  const then = new Date(iso);
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((day(now) - day(then)) / 86_400_000);
  if (days <= 0) return "Used today";
  if (days === 1) return "Used yesterday";
  if (days < 7) return `Used ${days} days ago`;
  if (days < 14) return "Used last week";
  return `Used ${then.toLocaleDateString()}`;
}

export type ConfirmSpec = {
  title: string;
  body: string;
  ok: string;
  danger: boolean;
};

export function ConfirmDialog({
  spec,
  onCancel,
  onOk,
}: {
  spec: ConfirmSpec;
  onCancel: () => void;
  onOk: () => void;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => cancelRef.current?.focus(), []);
  return (
    <div className="m-scrim" data-role="confirm">
      <div className="dlg" role="alertdialog" aria-modal="true" aria-labelledby="cf-t" aria-describedby="cf-d">
        <div className="dlg-head">
          <h2 id="cf-t" className="dlg-title">
            {spec.title}
          </h2>
          <p id="cf-d" className="dlg-desc">
            <Rich text={spec.body} />
          </p>
        </div>
        <div className="dlg-foot">
          <button ref={cancelRef} type="button" className="btn-sm btn-quiet" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className={`btn-sm ${spec.danger ? "btn-danger" : "btn-amber"}`} onClick={onOk}>
            {spec.ok}
          </button>
        </div>
        <button type="button" className="dlg-x" aria-label="Close" onClick={onCancel}>
          <X className="i" strokeWidth={1.5} />
        </button>
      </div>
    </div>
  );
}

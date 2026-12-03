// The ADE password step (workshop Option 2): opens inline under the address bar. The main
// process owns the step (`ShellState.prompt`); this draws it and sends the password once.
import { Eye, EyeOff } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { PairingPrompt } from "../../shared/types.ts";
import { api } from "./api.ts";
import { Rich } from "./parts.tsx";

const ICON = { className: "i", strokeWidth: 1.5 } as const;

export const NO_KEYRING_LINE = "This computer has no keyring, so you'll be asked again next time.";

function heading(p: PairingPrompt): string {
  if (p.reason === "revoked") return `${p.name} removed this device`;
  if (p.reason === "repair") return `Pair ${p.name} again`;
  return `${p.name} needs the ADE password`;
}

function lede(p: PairingPrompt): string {
  if (p.reason === "revoked") return "Enter the ADE password to pair this device again.";
  if (p.reason === "repair") return "Its old certificate and device key were forgotten. Enter the ADE password to pair with it as it is now.";
  return "The owner sets it on that computer with `ade password`. You enter it once on this device.";
}

export function PasswordStep({ prompt, keyringWarning }: { prompt: PairingPrompt; keyringWarning: boolean }) {
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [focusTick, setFocusTick] = useState(1);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (focusTick) inputRef.current?.focus();
  }, [focusTick]);

  async function submit() {
    if (busy || !password) return;
    setBusy(true);
    setError(null);
    const res = await api.pair(prompt.id, password, remember);
    setBusy(false);
    if (res.ok) return; // the main process closes the step and opens the server
    setError(res.message);
    setFocusTick((n) => n + 1);
  }

  const cancel = () => void api.cancelPair(prompt.id);
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      cancel();
    }
  };

  return (
    <div className="panel pw-card" data-role="pw-card" onKeyDown={onKeyDown}>
      <div className="pw" role="group" aria-label={`ADE password for ${prompt.name}`} data-role="pw">
        <div>
          <h3>{heading(prompt)}</h3>
          <p className="note pw-lede">
            <Rich text={lede(prompt)} />
          </p>
        </div>
        <p className="note pw-print" data-role="pw-fingerprint">
          Certificate <code>{prompt.fingerprint}</code>. Compare with Settings → Devices on that computer.
        </p>
        <div className="field">
          <label className="f" htmlFor="pw-in">
            ADE password
          </label>
          <div className="pw-wrap">
            <input
              ref={inputRef}
              id="pw-in"
              className="input"
              type={show ? "text" : "password"}
              autoComplete="off"
              spellCheck={false}
              placeholder="Password"
              value={password}
              readOnly={busy}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? "pw-err" : undefined}
              onChange={(e) => {
                setPassword(e.target.value);
                setError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void submit();
                }
              }}
            />
            <button
              type="button"
              className="icon-btn pw-eye"
              aria-pressed={show}
              aria-label={show ? "Hide password" : "Show password"}
              onClick={() => setShow((v) => !v)}
            >
              {show ? <EyeOff {...ICON} /> : <Eye {...ICON} />}
            </button>
          </div>
        </div>
        {error && (
          <div className="err" id="pw-err" role="alert" data-role="pw-error">
            <Rich text={error} />
          </div>
        )}
        <label className="check">
          <input type="checkbox" checked={remember} disabled={busy} onChange={(e) => setRemember(e.target.checked)} />
          <span>
            Remember this device
            <small>Saves a device key on this computer, not the password. Next time you won't be asked.</small>
          </span>
        </label>
        {remember && keyringWarning && (
          <p className="note" data-role="keyring-warning">
            {NO_KEYRING_LINE}
          </p>
        )}
        <div className="pw-actions">
          <button type="button" className="btn-sm btn-quiet" disabled={busy} onClick={cancel}>
            Cancel
          </button>
          <button type="button" className="btn-sm btn-amber" disabled={busy || !password} onClick={() => void submit()}>
            {busy ? "Connecting…" : "Connect"}
          </button>
        </div>
      </div>
    </div>
  );
}

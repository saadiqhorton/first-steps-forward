// The sign-in prompt of an ssh server (Phase 5). The main process owns the prompt (`sshStatus.ask`); this
// shows ssh's own text, verbatim, and sends the one answer back. A host key is Accept or Reject (`yes` or
// `no`). Anything else is typed in, masked when ssh's prompt is a secret. The typed value is cleared from
// this component's state as soon as it is sent, and nothing here stores it.
import { Eye, EyeOff, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { SshAsk } from "../../shared/types.ts";
import { api } from "./api.ts";

const ICON = { className: "i", strokeWidth: 1.5 } as const;

function titleOf(name: string, ask: SshAsk): string {
  if (ask.kind === "hostkey") return `Trust ${ask.host ?? name}?`;
  if (ask.kind === "password") return `${name} needs your password`;
  if (ask.kind === "passphrase") return `${name} needs the key passphrase`;
  return `${name} is asking for sign-in`;
}

export function SshAskDialog({ name, ask }: { name: string; ask: SshAsk }) {
  const [value, setValue] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [remember, setRemember] = useState(false);
  const isPassword = ask.kind === "password";
  const inputRef = useRef<HTMLInputElement>(null);
  const focusRef = useRef<HTMLButtonElement>(null);
  const hostKey = ask.kind === "hostkey";

  useEffect(() => {
    if (hostKey) focusRef.current?.focus();
    else inputRef.current?.focus();
  }, [hostKey]);

  /** Sends exactly `answer` once: the typed value, `yes`/`no` for a host key, or null for Cancel. */
  const send = async (answer: string | null) => {
    if (busy) return;
    setBusy(true);
    setValue("");
    // Remember applies to a typed password only, and only where the keyring can keep it (the box is disabled otherwise).
    await api.sshAskAnswer(ask.promptId, answer, isPassword && ask.canRemember && remember);
    setBusy(false);
  };

  return (
    <div className="m-scrim" data-role="ssh-ask">
      <div className="dlg" role="alertdialog" aria-modal="true" aria-labelledby="sa-t" aria-describedby="sa-d">
        <div className="dlg-head">
          <h2 id="sa-t" className="dlg-title">
            {titleOf(name, ask)}
          </h2>
          <p id="sa-d" className="ssh-ask-text" data-role="ssh-ask-text">
            {ask.text}
          </p>
        </div>
        {isPassword && (
          <label className="check">
            <input
              type="checkbox"
              checked={remember && ask.canRemember}
              disabled={busy || !ask.canRemember}
              onChange={(e) => setRemember(e.target.checked)}
            />
            <span>
              Remember on this computer
              <small data-role="ssh-ask-remember-note">
                {ask.canRemember
                  ? "Saves the password, encrypted, for this server. It is tried once per connect and deleted if the server refuses it."
                  : (ask.rememberNote ?? "Not available on this computer.")}
              </small>
            </span>
          </label>
        )}
        {!hostKey && (
          <div className="pw">
            <div className="field">
              <label className="f" htmlFor="sa-in">
                Your answer
              </label>
              <div className="pw-wrap">
                <input
                  ref={inputRef}
                  id="sa-in"
                  className="input"
                  type={ask.masked && !show ? "password" : "text"}
                  autoComplete="off"
                  spellCheck={false}
                  value={value}
                  readOnly={busy}
                  onChange={(e) => setValue(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && value) {
                      e.preventDefault();
                      void send(value);
                    }
                  }}
                />
                {ask.masked && (
                  <button
                    type="button"
                    className="icon-btn pw-eye"
                    aria-pressed={show}
                    aria-label={show ? "Hide answer" : "Show answer"}
                    onClick={() => setShow((v) => !v)}
                  >
                    {show ? <EyeOff {...ICON} /> : <Eye {...ICON} />}
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
        <div className="dlg-foot">
          <button type="button" className="btn-sm btn-quiet" disabled={busy} onClick={() => void send(hostKey ? "no" : null)}>
            {hostKey ? "Reject" : "Cancel"}
          </button>
          <button
            ref={focusRef}
            type="button"
            className="btn-sm btn-amber"
            disabled={busy || (!hostKey && !value)}
            onClick={() => void send(hostKey ? "yes" : value)}
          >
            {hostKey ? "Accept" : "Sign in"}
          </button>
        </div>
        <button type="button" className="dlg-x" aria-label="Close" onClick={() => void send(hostKey ? "no" : null)}>
          <X {...ICON} />
        </button>
      </div>
    </div>
  );
}

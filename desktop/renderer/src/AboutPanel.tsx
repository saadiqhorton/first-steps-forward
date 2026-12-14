// "About / Updates": a small panel from the title bar's info button. It has FSF Desktop's own
// update (Check, Version X available with its notes, Download with progress, Restart to update)
// and, below, the ADE servers you're connected to that report a newer ADE or can't update from
// here. Automatic checks are one setting for both and can be switched off; downloading and
// restarting always need a click. When this install can't update itself the panel says why.
import { useEffect, useState } from "react";
import type {
  LocalState,
  ServerAgent,
  ServerInfo,
  ServerUpdateChange,
  UpdateState,
} from "../../shared/types.ts";
import { api } from "./api.ts";
import { DESKTOP_NAME } from "../../shared/product-name.ts";
import { Dot, Rich } from "./parts.tsx";

function statusLine(u: UpdateState): string {
  switch (u.status) {
    case "checking":
      return "Checking for updates…";
    case "uptodate":
      return "You're up to date.";
    case "available":
      return `Version ${u.available ?? ""} is available.`;
    case "downloading":
      return `Downloading ${u.available ?? "the update"}… ${u.progress}%`;
    case "ready":
      return `Version ${u.available ?? ""} is ready. Restart to install it.`;
    case "error":
      return u.error ?? "The update check failed.";
    case "no-source":
      return "No update source configured.";
    case "confirm":
      return u.feedHost ? `Updates will come from ${u.feedHost}.` : "";
    default:
      return "";
  }
}

/** One change that couldn't be re-applied: why, and who should try again (any agent the server can run). */
function ChangeChoice({ v, change }: { v: ServerInfo; change: ServerUpdateChange }) {
  const [agents, setAgents] = useState<ServerAgent[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [agentId, setAgentId] = useState(change.agentId ?? "");
  const [loaded, setLoaded] = useState<{
    agent: string;
    list: { id: string; label: string }[];
  } | null>(null);
  const [model, setModel] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const key = `${v.id}-${change.id}`;

  useEffect(() => {
    let alive = true;
    void api
      .serverAgents(v.id)
      .then((r) => alive && (r.ok ? setAgents(r.agents) : setLoadError(r.error)));
    return () => {
      alive = false;
    };
  }, [v.id]);
  useEffect(() => {
    let alive = true;
    if (agentId)
      void api
        .serverModels(v.id, agentId)
        .then((r) => alive && setLoaded({ agent: agentId, list: r.ok ? r.models : [] }));
    return () => {
      alive = false;
    };
  }, [v.id, agentId]);
  const models = loaded?.agent === agentId ? loaded.list : null;

  const chosen = agents?.find((a) => a.id === agentId);
  // The original agent and no model: send nothing, and the server uses the change's own agent.
  const retry = async () => {
    setBusy(true);
    setError(null);
    const r = await api.updateChoice(v.id, {
      action: "retry",
      changeId: change.id,
      ...(agentId && agentId !== change.agentId ? { agentId } : {}),
      ...(model ? { model } : {}),
    });
    setBusy(false);
    if (!r.ok) setError(r.error);
  };

  return (
    <div className="about-change" data-role="update-change" data-change={change.id}>
      <b>{change.title}</b>
      {change.reason && (
        <span className="note" data-role="update-change-reason">
          <Rich text={change.reason} />
        </span>
      )}
      <label className="f" htmlFor={`ag-${key}`}>
        Agent
      </label>
      <select
        id={`ag-${key}`}
        className="input"
        data-role="update-agent"
        value={agentId}
        onChange={(e) => {
          setAgentId(e.target.value);
          setModel("");
        }}
        disabled={!agents}
      >
        {!agentId && <option value="">Choose an agent</option>}
        {(agents ?? []).map((a) => (
          <option key={a.id} value={a.id} disabled={!a.ready}>
            {a.name}
            {a.id === change.agentId ? " (original)" : ""}
            {a.ready ? "" : ` (${a.reason ?? "not available"})`}
          </option>
        ))}
      </select>
      {loadError && (
        <span className="err" role="alert" data-role="update-agents-error">
          Couldn't load this server's agents: {loadError}
        </span>
      )}
      {agentId && models && (
        <>
          <label className="f" htmlFor={`md-${key}`}>
            Model
          </label>
          {models.length > 0 ? (
            <select
              id={`md-${key}`}
              className="input"
              data-role="update-model"
              value={model}
              onChange={(e) => setModel(e.target.value)}
            >
              <option value="">Default model</option>
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          ) : (
            <input
              id={`md-${key}`}
              className="input"
              data-role="update-model"
              placeholder="Default model (or type a model id)"
              value={model}
              onChange={(e) => setModel(e.target.value)}
            />
          )}
        </>
      )}
      {error && (
        <span className="err" role="alert" data-role="update-choice-error">
          <Rich text={error} />
        </span>
      )}
      {chosen && !chosen.ready && (
        <span className="note">
          {chosen.name}: {chosen.reason}.
        </span>
      )}
      <div className="about-row">
        <button
          type="button"
          className="btn-sm btn-quiet"
          data-role="update-skip"
          disabled={busy}
          onClick={() =>
            void api
              .updateChoice(v.id, { action: "skip", changeId: change.id })
              .then((r) => !r.ok && setError(r.error))
          }
        >
          Update without it
        </button>
        <button
          type="button"
          className="btn-sm btn-amber"
          data-role="update-retry"
          disabled={busy || !agentId || !chosen?.ready}
          onClick={() => void retry()}
        >
          Let the agent try again
        </button>
      </div>
    </div>
  );
}

type ServerActions = { onUpdate: (id: string) => void; onRestartLocal: () => void };

function ServerRow({ v, local, onUpdate, onRestartLocal }: { v: ServerInfo; local: LocalState } & ServerActions) {
  const u = v.update;
  const [stayError, setStayError] = useState<string | null>(null);
  if (!u) return null;
  const busy = u.phase === "updating" || u.phase === "reconnecting";
  // Any ADE on this computer can be restarted from here now, not only one started here.
  const restartable = u.phase === "installed" && v.isLocal && local.status === "running";
  return (
    <div className="about-server" data-role="server-update" data-server={v.id} data-phase={u.phase}>
      {u.phase === "needs-you" && u.needsYou ? (
        <>
          <b data-role="update-needs-you">Update needs you on {v.name}</b>
          <span className="note">
            Your Customize changes couldn't all be re-applied to FSF {u.needsYou.to}. FSF keeps
            running the version you have until you choose.
          </span>
          {u.needsYou.changes.map((c) => (
            <ChangeChoice key={c.id} v={v} change={c} />
          ))}
          {stayError && (
            <span className="err" role="alert">
              <Rich text={stayError} />
            </span>
          )}
          <div className="about-row">
            <button
              type="button"
              className="btn-sm btn-quiet"
              data-role="update-stay"
              onClick={() =>
                void api
                  .updateChoice(v.id, { action: "stay" })
                  .then((r) => !r.ok && setStayError(r.error))
              }
            >
              Stay on {u.needsYou.from}
            </button>
          </div>
        </>
      ) : (
        <>
          <b>{v.name}</b>
          {u.available && u.phase === "idle" && (
            <span className="note" data-role="server-update-available">
              Update available: {u.available}
            </span>
          )}
          {u.note && u.phase === "idle" && (
            <span className="note" data-role="server-update-note">
              <Rich text={u.note} />
            </span>
          )}
          {u.message && (
            <span
              className={u.phase === "failed" ? "err" : "note"}
              role="status"
              data-role="server-update-status"
              data-phase={u.phase}
            >
              {busy && <Dot s="checking" />}
              <Rich text={u.message} />
            </span>
          )}
          {u.available && (u.phase === "idle" || u.phase === "failed") && (
            <div className="about-row">
              <button
                type="button"
                className="btn-sm btn-amber"
                data-role="server-update-start"
                onClick={() => onUpdate(v.id)}
              >
                Update FSF on {v.name}
              </button>
            </div>
          )}
          {restartable && (
            <div className="about-row">
              <button
                type="button"
                className="btn-sm btn-amber"
                data-role="server-restart-local"
                onClick={onRestartLocal}
              >
                Restart FSF
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function AboutPanel({
  update: u,
  servers,
  local,
  onUpdate,
  onRestartLocal,
}: {
  update: UpdateState;
  servers: ServerInfo[];
  local: LocalState;
} & ServerActions) {
  const line = statusLine(u);
  const withInfo = servers.filter((s) => s.connected && s.update);
  const desktopCanCheck = u.supported && u.status !== "no-source" && u.status !== "confirm";
  const busy = u.status === "checking" || u.status === "downloading" || u.status === "ready";
  const canCheck =
    (desktopCanCheck && !busy && u.status !== "available") ||
    (!desktopCanCheck && servers.some((s) => s.connected));
  return (
    <div
      className="m-menu o6-menu is-bar about"
      role="group"
      data-menu
      data-role="about"
      aria-label={`About ${DESKTOP_NAME}`}
    >
      <div className="about-head">
        <b>{DESKTOP_NAME}</b>
        <span className="note" data-role="about-version">
          Version {u.version}
        </span>
      </div>
      <div className="about-sec" data-role="updates">
        <span className="about-label">Updates</span>
        {!u.supported && (
          <p className="note" data-role="updates-unavailable">
            <Rich text={u.reason ?? ""} />
          </p>
        )}
        {u.supported && u.source && (
          <p className="note" data-role="updates-source">
            From {u.source}.
          </p>
        )}
        {line && u.supported && (
          <p
            className={u.status === "error" ? "err" : "note"}
            role="status"
            data-role="updates-status"
          >
            {line}
          </p>
        )}
        {u.supported && u.status === "confirm" && u.feedHost && (
          <div className="about-row">
            <button
              type="button"
              className="btn-sm btn-amber"
              data-role="updates-confirm-source"
              onClick={() => void api.confirmUpdateSource(u.feedHost ?? "")}
            >
              Allow updates from {u.feedHost}
            </button>
          </div>
        )}
        {u.status === "available" && u.notes && (
          <pre
            className="about-notes"
            data-role="updates-notes"
            tabIndex={0}
            aria-label={`What's new in ${u.available ?? "this version"}`}
          >
            {u.notes}
          </pre>
        )}
        {u.status === "downloading" && (
          <progress
            className="about-progress"
            data-role="updates-progress"
            max={100}
            value={u.progress}
            aria-label="Download progress"
          />
        )}
        <label className="check">
          <input
            type="checkbox"
            data-role="updates-toggle"
            checked={u.enabled}
            onChange={(e) => void api.setAutoUpdate(e.target.checked)}
          />
          <span>
            Check for updates automatically
            <small>
              At start and every 6 hours, for this app and the servers you're connected to.
              Downloading and restarting always need a click.
            </small>
          </span>
        </label>
        {(canCheck || u.status === "available" || u.status === "ready") && (
          <div className="about-row">
            {canCheck && (
              <button
                type="button"
                className="btn-sm btn-quiet"
                data-role="updates-check"
                onClick={() => void api.checkServerUpdates()}
              >
                Check now
              </button>
            )}
            {u.status === "available" && (
              <button
                type="button"
                className="btn-sm btn-amber"
                data-role="updates-download"
                onClick={() => void api.downloadUpdate()}
              >
                Download {u.available}
              </button>
            )}
            {u.status === "ready" && (
              <button
                type="button"
                className="btn-sm btn-amber"
                data-role="updates-install"
                onClick={() => void api.installUpdate()}
              >
                Restart to update
              </button>
            )}
          </div>
        )}
      </div>
      {withInfo.length > 0 && (
        <div className="about-sec" data-role="server-updates">
          <span className="about-label">FSF servers</span>
          {withInfo.map((v) => (
            <ServerRow key={v.id} v={v} local={local} onUpdate={onUpdate} onRestartLocal={onRestartLocal} />
          ))}
        </div>
      )}
    </div>
  );
}

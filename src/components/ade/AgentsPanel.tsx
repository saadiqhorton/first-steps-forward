import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Trash2 } from "lucide-react";
import { HarnessDialog } from "@/components/ade/HarnessDialog";
import { AgentLogo } from "@/components/ade/AgentLogo";
import { AddCustomAcpButton, CustomAcpDialog } from "@/components/ade/CustomAcpDialog";
import { request } from "@/lib/ade/api";
import { SignInDialog } from "@/components/ade/SignInDialog";
import {
  CUSTOM_ACP_QUERY_KEY,
  getCustomAcpAgents,
  removeCustomAcpAgent,
  type CustomAcpAgent,
} from "@/lib/ade/customAcpApi";
import type { Agent } from "@/lib/ade/types";
import { askConfirm, warnUser } from "@/lib/ade/userNotices";
import { useActiveProject, useAde, useAdeState } from "@/lib/ade/store";

export function AgentsPanel() {
  const { setDefaultAgent } = useAde();
  const client = useQueryClient();
  const agents = useAdeState((state) => state.agents);
  const project = useActiveProject();
  const custom = useQuery({ queryKey: CUSTOM_ACP_QUERY_KEY, queryFn: getCustomAcpAgents });
  const customById = new Map((custom.data?.agents ?? []).map((agent) => [agent.id, agent]));
  const [signing, setSigning] = useState<Agent | null>(null);
  const [harness, setHarness] = useState<{ agentId: string; kind: "install" | "update" } | null>(
    null,
  );
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState("");
  const [dialog, setDialog] = useState<
    { kind: "add" } | { kind: "edit"; agent: CustomAcpAgent } | null
  >(null);
  const refreshCustom = () => void client.invalidateQueries({ queryKey: CUSTOM_ACP_QUERY_KEY });

  const removeCustom = async (agent: CustomAcpAgent) => {
    const confirmed = await askConfirm({
      title: `Remove ${agent.name}?`,
      description:
        "It leaves the harness picker. Environment values saved for it are deleted from this machine.",
      confirmLabel: "Remove",
    });
    if (!confirmed) return;
    try {
      await removeCustomAcpAgent(agent.id);
      refreshCustom();
    } catch (cause) {
      void warnUser(cause instanceof Error ? cause.message : "Could not remove this harness.");
    }
  };

  return (
    <>
      <div className="px-4 @lg:px-7 pt-6 pb-4 @container">
        <h1 className="heading-display text-2xl @lg:text-3xl">Agents & accounts</h1>
        <p className="mt-2 max-w-2xl text-xs leading-relaxed text-dim">
          ADE starts the installed agent CLIs in the selected project. Sign-in belongs to each agent
          and stays in its user-level credential store. ADE never stores provider tokens. Model
          usage may have provider costs.
        </p>
        <button
          type="button"
          disabled={checking}
          className="btn-quiet btn-sm mt-3 disabled:opacity-50"
          onClick={() => {
            setChecking(true);
            setCheckError("");
            void request<{ failed: string[] }>("/api/agents/check-updates", "POST")
              .then(({ failed }) => {
                if (failed.length)
                  setCheckError(`Could not check updates for ${failed.join(", ")}. Try again.`);
              })
              .catch((error) =>
                setCheckError(error instanceof Error ? error.message : String(error)),
              )
              .finally(() => setChecking(false));
          }}
        >
          {checking ? "Checking…" : "Check for updates"}
        </button>
        {checkError && (
          <p role="alert" className="mt-2 text-(length:--text-xs) text-danger">
            {checkError}
          </p>
        )}
      </div>
      <div className="space-y-3 px-4 @lg:px-7 pb-8">
        {agents.map((a, i) => (
          <section
            key={a.id}
            className="card-panel p-4 animate-rise"
            style={{ animationDelay: `${i * 60}ms` }}
          >
            <div className="flex items-start gap-4">
              <AgentLogo agent={a} className="size-8" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <strong className="text-(length:--text-sm)">{a.name}</strong>
                  {a.version && <span className="font-mono text-2xs text-dim">{a.version}</span>}
                  {a.custom && (
                    <span className="rounded-sm px-1.5 py-0.5 font-mono text-2xs text-dim">
                      Custom ACP
                    </span>
                  )}
                  <span
                    className={`rounded-sm px-1.5 py-0.5 font-mono text-2xs ${!a.installed ? "bg-ink/5 text-dim" : a.signedIn ? "bg-teal/15 text-teal-deep" : "bg-amber/15 text-amber-deep"}`}
                  >
                    {!a.installed ? "Not installed" : a.signedIn ? "Ready" : "Sign-in needed"}
                  </span>
                </div>
                <p className="mt-1 text-(length:--text-xs) text-dim">{a.authMethod}</p>
                {a.providers && a.providers.length > 0 && (
                  <p className="mt-1 text-(length:--text-xs)">
                    <span className="text-dim">Connected providers: </span>
                    {a.providers.join(", ")}
                  </p>
                )}
                <p className="mt-2 text-xs leading-relaxed text-dim">{a.authNote}</p>
                {!a.installed && !a.custom && (
                  <a
                    href={a.installHint.match(/https?:\/\/\S+/)?.[0]}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-2 inline-block text-(length:--text-xs) text-teal underline"
                  >
                    Installation instructions
                  </a>
                )}
              </div>
              <div className="flex shrink-0 flex-col items-end gap-2">
                {!a.installed && a.harness && !a.custom && (
                  <button
                    type="button"
                    onClick={() => setHarness({ agentId: a.id, kind: "install" })}
                    className="btn-quiet btn-sm"
                  >
                    Install
                  </button>
                )}
                {a.updateAvailable &&
                  !a.custom &&
                  (a.installMethod === "npm" ||
                    a.installMethod === "brew" ||
                    a.installMethod === "mise") && (
                    <button
                      type="button"
                      onClick={() => setHarness({ agentId: a.id, kind: "update" })}
                      className="btn-quiet btn-sm"
                    >
                      Update{a.latestVersion ? ` to ${a.latestVersion}` : ""}
                    </button>
                  )}
                {a.updateAvailable && a.installMethod === "other" && !a.custom && (
                  <span className="max-w-40 text-right text-caption text-dim">
                    Update available{a.latestVersion ? `: ${a.latestVersion}` : ""}. Update it where
                    it was installed.
                  </span>
                )}
                {a.installed && !a.signedIn && !a.custom && (
                  <button onClick={() => setSigning(a)} className="btn-amber btn-sm">
                    Set up
                  </button>
                )}
                {a.installed && a.signedIn && project.id && (
                  <button
                    onClick={() => setDefaultAgent(project.id, a.id)}
                    disabled={project.defaultAgent === a.id}
                    className="btn-quiet btn-sm font-medium"
                  >
                    {project.defaultAgent === a.id ? `Default · ${project.name}` : `Make default`}
                  </button>
                )}
                {a.custom && customById.get(a.id) && (
                  <div className="flex gap-1">
                    <button
                      type="button"
                      onClick={() => setDialog({ kind: "edit", agent: customById.get(a.id)! })}
                      className="grid size-7 place-items-center rounded-lg text-dim transition-colors hover:bg-ink/[0.04] hover:text-ink"
                      aria-label={`Edit ${a.name}`}
                    >
                      <Pencil className="size-3.5" strokeWidth={1.5} aria-hidden />
                    </button>
                    <button
                      type="button"
                      onClick={() => void removeCustom(customById.get(a.id)!)}
                      className="grid size-7 place-items-center rounded-lg text-dim transition-colors hover:bg-ink/[0.04] hover:text-ink"
                      aria-label={`Remove ${a.name}`}
                    >
                      <Trash2 className="size-3.5" strokeWidth={1.5} aria-hidden />
                    </button>
                  </div>
                )}
              </div>
            </div>
          </section>
        ))}
        <div className="flex flex-wrap items-end justify-between gap-3 pt-4">
          <div>
            <div className="label-mono">Custom ACP</div>
            <p className="mt-1 max-w-xl text-xs leading-relaxed text-dim">
              Add a local command that speaks ACP. It appears in the harness picker next to the
              built-ins and runs on the same streaming path.
            </p>
          </div>
          <AddCustomAcpButton onClick={() => setDialog({ kind: "add" })} />
        </div>
        {custom.error && (
          <p role="alert" className="text-xs text-danger">
            {custom.error instanceof Error
              ? custom.error.message
              : "Could not load custom harnesses."}
          </p>
        )}
        <div className="card-panel p-4 text-xs leading-relaxed text-dim">
          <strong className="text-ink">Sign-in limitations are explicit:</strong> Codex offers a
          browser/device sign-in that ADE can start. OpenCode's interactive provider selector and
          Pi's `/login` require their own terminal UI; ADE does not fake these flows. Claude Code
          signs in through its own CLI. A custom ACP harness uses its own sign-in or the environment
          variables you set here.
        </div>
        <p className="font-mono text-2xs text-dim">
          Loopback only · No ADE account · No hosted service
        </p>
      </div>
      {signing && <SignInDialog agent={signing} onClose={() => setSigning(null)} />}
      {harness && (
        <HarnessDialog
          agentId={harness.agentId}
          kind={harness.kind}
          onClose={() => setHarness(null)}
        />
      )}
      <CustomAcpDialog target={dialog} onClose={() => setDialog(null)} onSaved={refreshCustom} />
    </>
  );
}

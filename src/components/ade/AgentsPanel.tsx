import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { HarnessDialog } from "@/components/ade/HarnessDialog";
import { AgentLogo } from "@/components/ade/AgentLogo";
import { CustomAcpDialog, type CustomAcpTarget } from "@/components/ade/CustomAcpDialog";
import { HarnessCommandsDialog } from "@/components/ade/HarnessCommandsDialog";
import { CustomAcpSection } from "@/components/ade/CustomAcpSection";
import { request } from "@/lib/ade/api";
import { SignInDialog } from "@/components/ade/SignInDialog";
import {
  CUSTOM_ACP_QUERY_KEY,
  getCustomAcpAgents,
  removeCustomAcpAgent,
  type CustomAcpAgent,
} from "@/lib/ade/customAcpApi";
import { listPhase, reduceRow, ROW_IDLE, type RowState } from "@/lib/ade/customAcpMachine.mjs";
import type { Agent } from "@/lib/ade/types";
import { canUpdateHarness, pickerHarnessStatus } from "@/lib/ade/harnessStatus.mjs";
import { useActiveProject, useAde, useAdeState } from "@/lib/ade/store";

export function AgentsPanel() {
  const { setDefaultAgent } = useAde();
  const client = useQueryClient();
  const agents = useAdeState((state) => state.agents);
  const builtins = agents.filter((agent) => !agent.custom);
  const project = useActiveProject();
  const custom = useQuery({ queryKey: CUSTOM_ACP_QUERY_KEY, queryFn: getCustomAcpAgents });
  const customAgents = custom.data?.agents ?? [];
  const runtimeById = new Map(
    agents.filter((agent) => agent.custom).map((agent) => [agent.id, agent]),
  );
  const [signing, setSigning] = useState<Agent | null>(null);
  const [harness, setHarness] = useState<{ agentId: string; kind: "install" | "update" } | null>(
    null,
  );
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState("");
  const [dialog, setDialog] = useState<CustomAcpTarget | null>(null);
  const [commands, setCommands] = useState<Agent | null>(null);
  const [rows, setRows] = useState<Record<string, RowState>>({});
  const refreshCustom = () => void client.invalidateQueries({ queryKey: CUSTOM_ACP_QUERY_KEY });
  const setRow = (id: string, event: Parameters<typeof reduceRow>[1]) => {
    setRows((current) => ({ ...current, [id]: reduceRow(current[id] ?? ROW_IDLE, event) }));
  };

  const removeCustom = async (agent: CustomAcpAgent) => {
    setRow(agent.id, { type: "confirmRemove" });
    try {
      await removeCustomAcpAgent(agent.id);
      setRow(agent.id, { type: "removed" });
      refreshCustom();
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Could not remove this harness.";
      setRow(agent.id, { type: "removeFailed", message });
    }
  };

  return (
    <>
      <div className="px-4 @lg:px-7 pt-6 pb-4 @container" data-testid="agents-panel">
        <h1 className="heading-display text-2xl @lg:text-3xl">Agents & accounts</h1>
        <p className="mt-2 max-w-2xl text-xs leading-relaxed text-muted-foreground">
          ADE starts the installed agent CLIs in the selected project. Sign-in belongs to each agent
          and stays in its user-level credential store. ADE never stores provider tokens. Model
          usage may have provider costs.
        </p>
        <button
          type="button"
          disabled={checking}
          className="btn-quiet btn-sm mt-3 "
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
        {builtins.map((a, i) => (
          <section
            key={a.id}
            data-testid={`agent-card-${a.id}`}
            className="card-panel p-4 animate-rise"
            style={{ animationDelay: `${i * 60}ms` }}
          >
            <div className="flex items-start gap-4">
              <AgentLogo agent={a} className="size-8" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <strong className="text-(length:--text-sm)">{a.name}</strong>
                  {a.version && (
                    <span
                      className="font-mono text-2xs text-muted-foreground"
                      data-testid={`agent-version-${a.id}`}
                    >
                      {a.version}
                    </span>
                  )}
                  <span
                    className={`rounded-sm px-1.5 py-0.5 font-mono text-2xs ${!a.installed ? "bg-foreground/5 text-muted-foreground" : a.signedIn ? "bg-teal/15 text-teal-deep" : "bg-primary/15 text-primary-deep"}`}
                  >
                    {!a.installed ? "Not installed" : a.signedIn ? "Ready" : "Sign-in needed"}
                  </span>
                </div>
                <p className="mt-1 text-(length:--text-xs) text-muted-foreground">{a.authMethod}</p>
                {a.providers && a.providers.length > 0 && (
                  <p className="mt-1 text-(length:--text-xs)">
                    <span className="text-muted-foreground">Connected providers: </span>
                    {a.providers.join(", ")}
                  </p>
                )}
                <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{a.authNote}</p>
                {a.installNote ? (
                  <p className="mt-2 text-(length:--text-xs) leading-relaxed text-muted-foreground">
                    {a.installNote}
                  </p>
                ) : null}
                {!a.installed && (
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
                {pickerHarnessStatus(a).kind === "install" && a.harness?.install && (
                  <button
                    type="button"
                    data-testid={`agent-install-${a.id}`}
                    onClick={() => setHarness({ agentId: a.id, kind: "install" })}
                    className="btn-quiet btn-sm"
                  >
                    Install
                  </button>
                )}
                {pickerHarnessStatus(a).kind === "update" && (
                  <div className="flex flex-col items-end gap-0.5">
                    <button
                      type="button"
                      data-testid={`agent-update-${a.id}`}
                      onClick={() => setHarness({ agentId: a.id, kind: "update" })}
                      className="btn-quiet btn-sm"
                    >
                      Update{a.latestVersion ? ` to ${a.latestVersion}` : ""}
                    </button>
                    {a.installSource ? (
                      <span
                        className="font-mono text-2xs text-muted-foreground"
                        data-testid={`agent-source-${a.id}`}
                      >
                        {a.installSource}
                      </span>
                    ) : null}
                  </div>
                )}
                {a.updateAvailable && !canUpdateHarness(a) && (
                  <span className="max-w-40 text-right text-caption text-muted-foreground">
                    {a.updateHint ||
                      `Update available${a.latestVersion ? `: ${a.latestVersion}` : ""}. Add an update command when you edit this custom harness.`}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setCommands(a)}
                  className="btn-quiet btn-sm"
                  aria-label={`Commands for ${a.name}`}
                >
                  Commands
                </button>
                {a.installed && !a.signedIn && (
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
              </div>
            </div>
          </section>
        ))}
        <div className="pt-4">
          <CustomAcpSection
            phase={listPhase({
              isPending: custom.isPending,
              isError: custom.isError,
              count: customAgents.length,
            })}
            agents={customAgents}
            runtimeById={runtimeById}
            rows={rows}
            errorMessage={
              custom.error instanceof Error
                ? custom.error.message
                : custom.isError
                  ? "Could not load custom harnesses."
                  : undefined
            }
            onAdd={() => setDialog({ kind: "add" })}
            onEdit={(agent) => setDialog({ kind: "edit", agent })}
            onAskRemove={(agent) => setRow(agent.id, { type: "askRemove" })}
            onCancelRemove={(id) => setRow(id, { type: "cancelRemove" })}
            onConfirmRemove={(agent) => void removeCustom(agent)}
            onRetry={() => void custom.refetch()}
          />
        </div>
        <div className="card-panel p-4 text-xs leading-relaxed text-muted-foreground">
          <strong className="text-foreground">Sign-in limitations are explicit:</strong> Codex
          offers a browser/device sign-in that ADE can start. OpenCode's interactive provider
          selector and Pi's `/login` require their own terminal UI; ADE does not fake these flows.
          Claude Code signs in through its own CLI. A custom ACP harness uses its own sign-in or the
          environment variables you set here.
        </div>
        <p className="font-mono text-2xs text-muted-foreground">
          Loopback only · No ADE account · No hosted service
        </p>
        <div className="sticky bottom-0 mt-4 border-t border-border bg-background py-3">
          <a href="#custom-acp" className="btn-quiet btn-sm">
            Custom ACP
          </a>
        </div>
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
      {commands && <HarnessCommandsDialog agent={commands} onClose={() => setCommands(null)} />}
    </>
  );
}

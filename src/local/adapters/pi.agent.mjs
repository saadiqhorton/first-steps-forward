import { promises as fsp } from "node:fs";
import os from "node:os";
import path from "node:path";
import { piComputerWiring } from "./computer-tools.mjs";
import { createReplyStream } from "./reply-stream.mjs";
import { defineCliAgent } from "./kit.mjs";
import { jsonObject } from "../jsonl.mjs";
import { runPiRpcTurn } from "./pi-rpc.mjs";
import { STEER_NATIVE, steerNote } from "../harness-delivery.mjs";
import { npmHarnessCommand } from "../harness.mjs";
import { MANUAL_HINT } from "../models.mjs";

/** @param {import("./kit.mjs").ComputerContext | null} computer */
function wireComputer(computer, workspaceAssistant = null, connectors = []) {
  return piComputerWiring(computer, workspaceAssistant, connectors);
}

/** Thinking levels Pi accepts via `--thinking` (clamped per model by Pi itself). */
export const PI_THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];

/**
 * Parse the `pi --list-models` fixed-width table.
 * Pi extensions may print banner lines before the header, so we skip until a
 * header row containing both "provider" and "model" and only then read rows
 * of 5-6 whitespace-separated columns.
 */
export function parsePiModels(stdout) {
  const lines = stdout.split(/\r?\n/);
  let headerSeen = false;
  const models = [];
  for (const line of lines) {
    const cols = line.trim().split(/\s+/).filter(Boolean);
    if (!headerSeen) {
      if (cols.includes("provider") && cols.includes("model")) headerSeen = true;
      continue;
    }
    if (cols.length < 5 || cols.length > 6) continue;
    const [provider, model, context, maxOut] = cols;
    if (!provider || !model) continue;
    const thinking = cols[4];
    const meta = [context ? `context ${context}` : "", maxOut ? `max-out ${maxOut}` : ""]
      .filter(Boolean)
      .join(" · ");
    models.push({
      id: `${provider}/${model}`,
      label: model,
      ...(meta ? { meta } : {}),
      ...(thinking === "yes" ? { efforts: [...PI_THINKING_LEVELS] } : {}),
    });
  }
  return models;
}

/**
 * Pi streams one `message_update` per thinking and text chunk. Streaming those
 * into the 500-line Activity log would evict tool steps. Keep the first thinking
 * or text marker of a turn so the live status still says what Pi is doing even
 * when a provider skips `thinking_start` and only sends `thinking_delta`.
 * @param {string} line
 * @param {{ loggedThinking?: boolean, loggedText?: boolean }} [turn]
 */
export function piKeepLog(line, turn = {}) {
  if (!line.trim().startsWith("{")) return true;
  try {
    const event = JSON.parse(line);
    // A Pi process can run several model turns (tool → next reply). Reset so
    // the next thinking/text start still reaches the Activity pane.
    if (event?.type === "turn_start" || event?.type === "agent_start") {
      turn.loggedThinking = false;
      turn.loggedText = false;
      return true;
    }
    if (event?.type !== "message_update") return true;
    const kind = event.assistantMessageEvent?.type ?? "";
    if (kind === "thinking_delta") {
      if (turn.loggedThinking) return false;
      turn.loggedThinking = true;
      return true;
    }
    if (kind === "text_delta") {
      if (turn.loggedText) return false;
      turn.loggedText = true;
      return true;
    }
    // Starts, ends, stream errors, and tool markers stay in the log.
    return true;
  } catch {
    return true;
  }
}

/** @param {import("./kit.mjs").SessionEvent[]} events */
function asThinking(events) {
  return events.map((event) =>
    event.type === "text" ? { ...event, type: /** @type {const} */ ("thinking") } : event,
  );
}

const piCli = defineCliAgent({
  id: "pi",
  name: "Pi Agent",
  short: "Pi",
  bin: "pi",
  order: 3,
  steer: STEER_NATIVE,
  steerNote: steerNote(STEER_NATIVE),
  signIn: {
    note: "Pi currently exposes sign-in through /login in its interactive TUI; it has no supported device-login command for ADE to launch. ADE does not collect or store provider credentials.",
    command: "pi  →  /login",
  },
  harness: {
    pkg: "@earendil-works/pi-coding-agent",
    npmScripts: false,
    install: npmHarnessCommand("@earendil-works/pi-coding-agent", { scripts: false }),
    update: npmHarnessCommand("@earendil-works/pi-coding-agent", { latest: true, scripts: false }),
    brews: [{ kind: "formula", name: "pi-coding-agent" }],
  },
  permissionNotes: {
    build: "Pi tools: read, edit, write, grep, find, ls (no shell).",
    plan: "Pi read-only tools: read, grep, find, ls.",
  },
  notes: { effort: "Pi clamps the level to what the model supports." },
  authMethod: "Pi's /login command",
  authNote:
    "Pi provides /login inside its interactive TUI; it does not expose a supported browser/device login command for this UI. Sign in with `pi`, then choose /login.",
  installHint: "Install from https://pi.dev/",
  tools: "read, edit, write, grep, find, ls (no shell), plus ADE's agent computer tools",
  wireComputer,
  keepLog: piKeepLog,
  /**
   * Pi is multi-provider. Probe credential-store provider names (never
   * inspect or log credential values), falling back to known names when the
   * store is unavailable. Only `pi auth check` confirms READY status; the
   * model catalog is separate and can list providers without ready auth.
   */
  async detectAuth(run) {
    let candidates = ["openai-codex", "openai", "anthropic", "google", "opencode-go"];
    try {
      const store = JSON.parse(
        await fsp.readFile(path.join(os.homedir(), ".pi", "agent", "auth.json"), "utf8"),
      );
      const configured = Object.keys(store ?? {}).filter(Boolean);
      if (configured.length) candidates = configured;
    } catch {} // eslint-disable-line ade/no-swallowed-error, no-empty -- best-effort path; failure is non-fatal for this caller
    const ready = [];
    await Promise.all(
      candidates.map(async (provider) => {
        const result = await run(
          "pi",
          ["auth", "check", "--provider", provider, "--json", "--no-refresh"],
          {
            timeout: 7000,
          },
        );
        try {
          if (JSON.parse(result.stdout).status === "ready") ready.push(provider);
        } catch {} // eslint-disable-line ade/no-swallowed-error, no-empty -- best-effort path; failure is non-fatal for this caller
      }),
    );
    ready.sort();
    if (!ready.length) return { signedIn: false };
    return {
      signedIn: true,
      providers: ready,
      // Keep original provider IDs for Pi's CLI, but never put control
      // characters or arbitrarily long store keys into the manifest/UI.
      account: `${ready.length} READY ${ready.length === 1 ? "provider" : "providers"}: ${ready.map((name) => (/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(name) ? name : "(unusual provider name)")).join(", ")}`,
    };
  },
  /** The CLI's own cached model listing; never a network refresh, never quota. */
  async probeModels(run) {
    // Extensions stay enabled: providers can be registered by packages
    // (e.g. pi-ollama-cloud registers the ollama-cloud provider), so
    // stripping them here would hide models the agent can actually use.
    // --offline only blocks forced network refreshes, matching the other
    // CLI probes.
    const result = await run("pi", ["--offline", "--list-models"], {
      timeout: 20000,
    });
    if (result.code === 127)
      return { available: false, reason: "not-installed", hint: MANUAL_HINT };
    if (result.code !== 0) return { available: false, reason: "cli-failed", hint: MANUAL_HINT };
    const models = parsePiModels(result.stdout);
    if (!models.length)
      return {
        available: false,
        reason: "no-providers-configured",
        hint:
          "Pi's cached model catalog has no models to list. This does not indicate whether any provider is READY. " +
          MANUAL_HINT.toLowerCase(),
      };
    return {
      available: true,
      models,
      source: "live",
      command: "pi --offline --list-models",
      note: "Pi's cached model catalog (no quota used) can list models from providers that are not READY for Pi. The READY provider count shown by ADE comes from Pi's auth check, not this model list. A listed model is not a guarantee of entitlement.",
    };
  },
  // Pi keeps each conversation in a session file under ADE's data folder.
  async prepare({ dataDir }) {
    await fsp.mkdir(path.join(dataDir, "sessions"), { recursive: true, mode: 0o700 });
  },
  command({
    prompt,
    session,
    continuing,
    dataDir,
    providers,
    model,
    effort,
    permission,
    attachments,
    computer,
    workspaceAssistant,
    connectors,
  }) {
    const sessionFile = `${dataDir}/sessions/${session.agentSessionKey ?? session.id}.jsonl`;
    const fileTools = permission === "plan" ? "read,grep,find,ls" : "read,edit,write,grep,find,ls";
    // ADE's agent computer arrives as a Pi extension (-e) with its tool names
    // added to the allowlist. The same extension registers the user's
    // connectors with Pi's built-in MCP client (pi.registerMcpServer). Once an
    // entry starts with mcp__, --tools filters MCP declarations too, so each
    // connector needs its own `mcp__<server>__*` pattern or its tools never
    // reach the model (the allowlist would leave them undeclared).
    const wired = wireComputer(computer, workspaceAssistant, connectors);
    const tools = [fileTools, ...wired.toolNames, ...wired.toolPatterns].join(",");
    return [
      "pi",
      [
        "--mode",
        "rpc",
        ...wired.args,
        // Extensions stay enabled so package-registered providers (e.g.
        // ollama-cloud via pi-ollama-cloud) resolve for a picked model. The
        // --tools allowlist below still sandboxes the run: other extension
        // tools (web search, subagents, shell) are never granted.
        "--tools",
        tools,
        // A `provider/model` id embeds the provider, so --model wins outright.
        // With exactly one ready provider, pin it so Pi's own default can't
        // resolve to something unauthenticated. With several, stay out of the
        // way: Pi resolves its own default across the providers the user set
        // up, and the model picker can always name an explicit provider/model.
        ...(model
          ? ["--model", model]
          : providers?.length === 1
            ? ["--provider", providers[0]]
            : []),
        ...(effort ? ["--thinking", effort] : []),
        "--session",
        sessionFile,
        ...(continuing ? ["--continue"] : []),
      ],
      wired.env,
    ];
  },
  parse(line, turn = {}) {
    const event = jsonObject(line);
    if (!event) return [];
    if (event.type === "text" && typeof event.text === "string" && event.text)
      return [{ type: "text", text: event.text }];
    // Pi emits message_end for the system preamble and the user's own prompt
    // too. Only assistant messages are agent output — reporting the prompt
    // back would fabricate a reply the agent never produced.
    // The reply as it is written: pi sends each piece, then the whole message again.
    turn.reply ??= createReplyStream();
    turn.thought ??= createReplyStream();
    if (event.type === "message_start") {
      turn.reply.begin();
      turn.thought.begin();
    }
    const update = event.type === "message_update" ? event.assistantMessageEvent : undefined;
    if (update?.type === "thinking_start") {
      turn.thought.begin();
      return [];
    }
    if (update?.type === "thinking_delta" && typeof update.delta === "string")
      return asThinking(turn.thought.delta(update.delta));
    if (update?.type === "thinking_end")
      return asThinking(turn.thought.end(typeof update.content === "string" ? update.content : ""));
    if (update?.type === "text_delta" && typeof update.delta === "string")
      return turn.reply.delta(update.delta);
    if (update?.type === "error") {
      const text =
        (typeof update.error === "string" && update.error) ||
        (typeof update.reason === "string" && update.reason) ||
        "Pi's model stream reported an error.";
      return [{ type: "error", text }];
    }
    if (event.type === "message_end" && event.message?.role === "assistant") {
      const text = (event.message.content ?? [])
        .filter?.((part) => part.type === "text")
        .map((part) => part.text)
        .join("");
      return turn.reply.end(text ?? "");
    }
    // JSON mode exits 0 even when every retry failed and the run produced no
    // answer. `agent_end` with willRetry === false is the settled point, so the
    // last assistant message's error is the only failure signal ADE gets. A
    // fatal error makes the turn end blocked instead of "ready to review" with
    // no work done.
    if (event.type === "agent_end" && event.willRetry === false) {
      const last = [...(event.messages ?? [])].reverse().find((m) => m.role === "assistant");
      if (last?.stopReason === "error")
        return [
          {
            type: "error",
            text: last.errorMessage || "Pi reported an error and stopped.",
            fatal: true,
          },
        ];
    }
    // `agent_settled.aborted` is the interrupt/abort signal. Do not treat it
    // as fatal: ADE stopping the turn also produces it.
    if (event.type === "agent_settled" && event.aborted)
      return [{ type: "notice", text: "Pi aborted the turn before finishing." }];
    return [];
  },
});

/** RPC mode keeps stdin open so a running turn can take a `steer` command. */
export const pi = {
  ...piCli,
  steer: STEER_NATIVE,
  steerNote: steerNote(STEER_NATIVE),
  runTurn(input, io) {
    return runPiRpcTurn(piCli, input, io);
  },
};

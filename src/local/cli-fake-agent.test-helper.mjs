#!/usr/bin/env node
// Scripted stand-in for the JSON-lines agent CLIs (`codex`, `opencode`, `pi`)
// in tests; not shipped behaviour. A PATH shim runs it as
// `node cli-fake-agent.test-helper.mjs <agent> ...args`.
//
// Environment:
// - FAKE_CLI_LOG: append every invocation ({ agent, args, cwd, adeApi }) as one JSON line.
// - FAKE_CLI_SCENARIO: what a turn does (default "text"):
//   text            reply "Done." and exit 0
//   gate            reply "Working.", wait until the file FAKE_CLI_GATE exists, then
//                   reply "Done." and exit 0 (a turn the test ends on purpose)
//   quota           print a rate-limit error on stderr and exit 1
//   crash           print a generic error on stderr and exit 2
//   settled-error   Pi only: report a settled provider error but exit 0
//   silent          exit 0 without any output
//   silent-error    exit 0 with only a model error on stderr (OpenCode's habit)
//   huge            Pi only: reply "Done." among megabyte-long event lines
//   huge-error      Pi only: a settled rate-limit error inside a megabyte agent_end
//   permission      OpenCode only: auto-reject a permission on stderr, then reply
// - FAKE_CLI_REPLY: the final reply text instead of "Done.".
// Pi `--mode rpc` reads JSONL commands on stdin (`prompt`, `steer`, `abort`,
// `clear_queue`) and waits for `agent_settled` the way the real CLI does.
import { appendFileSync, existsSync } from "node:fs";
import { createInterface } from "node:readline";

const [agent, ...args] = process.argv.slice(2);
const env = process.env;
// This stand-in is a CLI from before the streaming servers: ADE falls back to a plain run.
if (args[0] === "app-server" || args[0] === "acp") process.exit(2);
if (env.FAKE_CLI_LOG)
  appendFileSync(
    env.FAKE_CLI_LOG,
    `${JSON.stringify({ agent, args, cwd: process.cwd(), adeApi: env.ADE_API ?? null })}\n`,
  );
const out = (event) => process.stdout.write(`${JSON.stringify(event)}\n`);
const has = (...words) => words.every((word) => args.includes(word));

if (args.includes("--version")) {
  console.log({ codex: "codex-cli 0.158.0", opencode: "1.14.2", pi: "0.71.0" }[agent] ?? "1.0.0");
  process.exit(0);
}

// Sign-in status, the way each CLI reports it.
if (agent === "codex" && has("login", "status")) {
  console.log("Logged in using ChatGPT");
  process.exit(0);
}
if (agent === "opencode" && has("auth", "list")) {
  console.log("● OpenAI oauth\n\n1 credentials");
  process.exit(0);
}
if (agent === "pi" && has("auth", "check")) {
  const provider = args[args.indexOf("--provider") + 1];
  console.log(JSON.stringify({ status: provider === "anthropic" ? "ready" : "missing" }));
  process.exit(0);
}

// Model listings.
if (agent === "codex" && has("debug", "models")) {
  console.log(
    JSON.stringify({
      models: [
        {
          slug: "gpt-5.5",
          display_name: "GPT-5.5",
          visibility: "list",
          priority: 1,
          supported_reasoning_levels: [{ effort: "low" }, { effort: "high" }],
          default_reasoning_level: "low",
          additional_speed_tiers: ["fast"],
        },
        { slug: "gpt-5.5-mini", visibility: "list", priority: 2 },
      ],
    }),
  );
  process.exit(0);
}
if (agent === "opencode" && args[0] === "models") {
  if (args.includes("--verbose"))
    console.log('openai/gpt-5\n{\n  "variants": { "high": {} }\n}\nopenai/gpt-5-mini\n{}');
  else console.log("openai/gpt-5\nopenai/gpt-5-mini");
  process.exit(0);
}
if (agent === "pi" && args.includes("--list-models")) {
  console.log("provider   model      context  max-out  thinking  images");
  console.log("anthropic  sonnet-5   200K     64K      yes       yes");
  process.exit(0);
}

// A turn.
const scenario = env.FAKE_CLI_SCENARIO ?? "text";
const reply = env.FAKE_CLI_REPLY ?? "Done.";
const say = (text) => {
  if (agent === "codex") out({ type: "item.completed", item: { type: "agent_message", text } });
  else if (agent === "opencode") out({ type: "text", sessionID: "oc-1", part: { text } });
  else
    out({
      type: "message_end",
      message: { role: "assistant", content: [{ type: "text", text }] },
    });
};
const begin = () => {
  if (agent === "codex") out({ type: "thread.started", thread_id: "thread-1" });
  if (agent === "opencode") out({ type: "step_start", sessionID: "oc-1" });
};
const end = () => {
  if (agent === "pi") out({ type: "agent_end", willRetry: false, messages: [] });
};
const respond = (id, command, success, extra = {}) =>
  out({ type: "response", id, command, success, ...extra });
const modeIndex = args.indexOf("--mode");
const isPiRpc = agent === "pi" && modeIndex >= 0 && args[modeIndex + 1] === "rpc";

function waitForGateThen(done) {
  const parent = process.ppid;
  const started = Date.now();
  const timer = setInterval(() => {
    if (env.FAKE_CLI_GATE && existsSync(env.FAKE_CLI_GATE)) {
      clearInterval(timer);
      done();
      return;
    }
    if (process.ppid !== parent || Date.now() - started > 60_000) process.exit(3);
  }, 20);
}

if (isPiRpc) {
  let steered = "";
  const finish = (text, extra = {}) => {
    say(text);
    if (extra.agentEnd) out(extra.agentEnd);
    else end();
    out({ type: "agent_settled", aborted: Boolean(extra.aborted) });
    process.exit(extra.code ?? 0);
  };
  const lines = createInterface({ input: process.stdin });
  lines.on("line", (line) => {
    if (!line.trim()) return;
    const command = JSON.parse(line);
    const id = command.id;
    if (command.type === "prompt") {
      respond(id, "prompt", true, { data: { disposition: "started" } });
      begin();
      if (scenario === "quota") {
        process.stderr.write("Error: 429 rate limit exceeded. Please try again in 20s.\n");
        process.exit(1);
      }
      if (scenario === "crash") {
        process.stderr.write("Error: socket hang up\n");
        process.exit(2);
      }
      if (scenario === "silent") process.exit(0);
      if (scenario === "silent-error") {
        process.stderr.write("ProviderModelNotFoundError: Model not found: openai/nope\n");
        process.exit(0);
      }
      if (scenario === "settled-error") {
        out({
          type: "agent_end",
          willRetry: false,
          messages: [
            { role: "assistant", stopReason: "error", errorMessage: "Provider overloaded" },
          ],
        });
        out({ type: "agent_settled", aborted: false });
        process.exit(0);
        return;
      }
      if (scenario === "huge" || scenario === "huge-error") {
        const assistant = (extra) => ({
          role: "assistant",
          content: [{ type: "text", text: "x".repeat(1_700_000) }],
          ...extra,
        });
        out({ type: "tool_execution_end", toolName: "screenshot", result: "A".repeat(300_000) });
        if (scenario === "huge") {
          say(reply);
          out({
            type: "agent_end",
            willRetry: false,
            messages: [assistant({ stopReason: "stop" })],
          });
        } else {
          out({
            type: "agent_end",
            willRetry: false,
            messages: [
              assistant({
                stopReason: "error",
                errorMessage: "429 rate limit exceeded. Please try again in 20s.",
              }),
            ],
          });
        }
        out({ type: "agent_settled", aborted: false });
        process.stdout.write("", () => process.exit(0));
        return;
      }
      if (scenario === "gate") {
        say("Working.");
        waitForGateThen(() => finish(steered || reply));
        return;
      }
      finish(reply);
      return;
    }
    if (command.type === "steer") {
      steered = typeof command.message === "string" ? command.message : "";
      respond(id, "steer", true, { data: { disposition: "queued" } });
      return;
    }
    if (command.type === "clear_queue") {
      respond(id, "clear_queue", true, {
        data: { steering: steered ? [steered] : [], followUp: [] },
      });
      steered = "";
      return;
    }
    if (command.type === "abort") {
      respond(id, "abort", true);
      out({ type: "agent_settled", aborted: true });
      process.exit(0);
    }
  });
} else {
  begin();
  if (scenario === "quota") {
    process.stderr.write("Error: 429 rate limit exceeded. Please try again in 20s.\n");
    process.exit(1);
  }
  if (scenario === "crash") {
    process.stderr.write("Error: socket hang up\n");
    process.exit(2);
  }
  if (scenario === "silent") process.exit(0);
  if (scenario === "silent-error") {
    process.stderr.write("ProviderModelNotFoundError: Model not found: openai/nope\n");
    process.exit(0);
  }
  if (scenario === "settled-error") {
    out({
      type: "agent_end",
      willRetry: false,
      messages: [{ role: "assistant", stopReason: "error", errorMessage: "Provider overloaded" }],
    });
    process.exit(0);
  }
  if (scenario === "permission")
    process.stderr.write("permission requested: bash (rm -rf build); auto-rejecting\n");
  if (scenario === "gate") {
    say("Working.");
    // The CLI is spawned detached, so when the test runner dies mid-file this
    // helper is re-parented and would wait forever. Give up then, and after a
    // minute even with the runner alive.
    const parent = process.ppid;
    const started = Date.now();
    const timer = setInterval(() => {
      if (env.FAKE_CLI_GATE && existsSync(env.FAKE_CLI_GATE)) {
        clearInterval(timer);
        say(reply);
        end();
        process.exit(0);
      }
      if (process.ppid !== parent || Date.now() - started > 60_000) process.exit(3);
    }, 20);
  } else if (scenario === "huge" || scenario === "huge-error") {
    const assistant = (extra) => ({
      role: "assistant",
      content: [{ type: "text", text: "x".repeat(1_700_000) }],
      ...extra,
    });
    // Pi repeats whole transcripts and tool payloads on single lines that reach megabytes.
    out({ type: "tool_execution_end", toolName: "screenshot", result: "A".repeat(300_000) });
    if (scenario === "huge") {
      say(reply);
      out({ type: "agent_end", willRetry: false, messages: [assistant({ stopReason: "stop" })] });
    } else {
      out({
        type: "agent_end",
        willRetry: false,
        messages: [
          assistant({
            stopReason: "error",
            errorMessage: "429 rate limit exceeded. Please try again in 20s.",
          }),
        ],
      });
    }
    // Exiting at once would cut the megabytes still queued on the pipe.
    process.stdout.write("", () => process.exit(0));
  } else {
    say(reply);
    end();
    process.exit(0);
  }
}

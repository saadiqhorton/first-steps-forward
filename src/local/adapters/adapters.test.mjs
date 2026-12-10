import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { claude } from "./claude.agent.mjs";
import { execItem } from "./codex-app-server.mjs";
import { codex } from "./codex.agent.mjs";
import {
  opencode,
  opencodeKeepLog,
  parseOpencodeAuthJson,
  parseOpencodeAuthText,
} from "./opencode.agent.mjs";
import { pi, piKeepLog } from "./pi.agent.mjs";
import { describeAgent } from "./kit.mjs";
import { acpComputerServers, computerMcpScript, computerPiExtension } from "./computer-tools.mjs";

const session = { id: "session-id", agentSessionId: undefined };

test("each harness advertises honest steer/queue delivery", () => {
  assert.deepEqual(describeAgent(codex).delivery.steer, "native");
  assert.deepEqual(describeAgent(opencode).delivery.steer, "native");
  assert.deepEqual(describeAgent(pi).delivery.steer, "native");
  assert.deepEqual(describeAgent(claude).delivery.steer, "native");
  assert.equal(describeAgent(pi).delivery.queue, true);
  assert.match(describeAgent(codex).delivery.steerNote, /app server/i);
  assert.match(describeAgent(opencode).delivery.steerNote, /ACP/i);
});

test("Codex adapter uses its workspace-write sandbox and resumes the same thread", () => {
  const [bin, args] = codex.command({
    projectPath: "/tmp/project",
    prompt: "Fix it",
    session,
    continuing: false,
  });
  assert.equal(bin, "codex");
  assert.ok(args.includes("--sandbox") && args.includes("workspace-write"));
  assert.ok(!args.some((arg) => arg.includes("dangerously")));
  const [conversation] = codex.parse(
    JSON.stringify({ type: "thread.started", thread_id: "thread-1" }),
  );
  assert.deepEqual(conversation, { type: "conversation", id: "thread-1" });
  const resumed = codex.command({
    projectPath: "/tmp/project",
    prompt: "Continue",
    session: { ...session, agentSessionId: conversation.id },
    continuing: true,
  })[1];
  assert.ok(resumed.includes("thread-1"));
  assert.ok(resumed.includes("Continue"));
  assert.ok(resumed.includes('sandbox_mode="workspace-write"'));
  assert.deepEqual(
    codex.parse(
      JSON.stringify({
        type: "item.completed",
        item: { id: "r1", type: "reasoning", text: "Looking for the logout code" },
      }),
    ),
    [{ type: "thinking", text: "Looking for the logout code" }],
  );
  assert.deepEqual(codex.parse("null"), []);
  assert.deepEqual(codex.parse("{"), []);
});

test("Codex app-server logs clip command output instead of dumping it", () => {
  const item = execItem({
    id: "i1",
    type: "commandExecution",
    command: "cat src/a.ts",
    aggregatedOutput: "export const secret = 1;\n".repeat(80),
    exitCode: 0,
    status: "completed",
  });
  assert.equal(item.aggregated_output.includes("\n"), false);
  assert.ok(item.aggregated_output.length <= 201);
  assert.ok(!item.aggregated_output.includes("secret = 1;\nexport"));
});

test("Codex runs in project folders that are not Git repositories, first turn and follow-ups", () => {
  // Without the flag Codex exits 1: "Not inside a trusted directory and
  // --skip-git-repo-check was not specified."
  const base = { projectPath: "/tmp/plain-folder", prompt: "Go", session };
  assert.ok(codex.command({ ...base, continuing: false })[1].includes("--skip-git-repo-check"));
  const followUp = codex.command({
    ...base,
    session: { ...session, agentSessionId: "thread-2" },
    continuing: true,
  })[1];
  assert.equal(followUp[1], "resume");
  assert.ok(followUp.includes("--skip-git-repo-check"));
});

test("OpenCode adapter never opts into automatic permission approval", () => {
  const [bin, args] = opencode.command({
    projectPath: "/tmp/project",
    prompt: "Inspect",
    session,
    continuing: false,
  });
  assert.equal(bin, "opencode");
  assert.ok(args.includes("--format") && args.includes("json"));
  assert.ok(!args.includes("--auto"));
  assert.deepEqual(
    opencode.parse(
      JSON.stringify({ type: "text", sessionID: "oc-1", part: { text: "Real response" } }),
    ),
    [
      { type: "conversation", id: "oc-1" },
      { type: "text", text: "Real response" },
    ],
  );
  const ocStream = {};
  assert.deepEqual(
    opencode.parse(JSON.stringify({ type: "text", part: { text: "Hel" } }), ocStream),
    [{ type: "text", text: "Hel" }],
  );
  assert.deepEqual(
    opencode.parse(JSON.stringify({ type: "text", part: { text: "lo" } }), ocStream),
    [{ type: "text", text: "lo", continues: true }],
  );
  assert.deepEqual(opencode.parse("null"), []);
  assert.deepEqual(opencode.parse('{"type":"text","part":{"text":{"nested":"x"}}}'), []);
  // `opencode run` rejects permission requests itself; the user is told.
  assert.deepEqual(opencode.stderr("permission requested: bash (rm -rf x); auto-rejecting"), [
    {
      type: "notice",
      text: "OpenCode requested permission for bash (rm -rf x); its non-interactive CLI rejected the request. ADE did not approve or run that action.",
    },
  ]);
  assert.deepEqual(opencode.stderr("some other warning"), []);
  assert.deepEqual(
    opencode.parse(
      JSON.stringify({
        type: "text",
        sessionID: "oc-1",
        part: { type: "reasoning", text: "Considering the tests" },
      }),
    ),
    [
      { type: "conversation", id: "oc-1" },
      { type: "thinking", text: "Considering the tests" },
    ],
  );
  const ocTurn = {};
  const reasoningLine = JSON.stringify({
    type: "text",
    part: { type: "reasoning", text: "Considering the tests" },
  });
  assert.equal(opencodeKeepLog(reasoningLine, ocTurn), true);
  assert.equal(opencodeKeepLog(reasoningLine, ocTurn), false);
  const textLine = JSON.stringify({ type: "text", part: { text: "Real response" } });
  assert.equal(opencodeKeepLog(textLine, ocTurn), true);
  assert.equal(opencodeKeepLog(textLine, ocTurn), false);
  assert.equal(
    opencodeKeepLog(JSON.stringify({ type: "tool_use", part: { tool: "bash" } }), ocTurn),
    true,
  );
});

test("OpenCode detection reads the 2.x JSON integration listing", async () => {
  const calls = [];
  const auth = await opencode.detectAuth(async (bin, args) => {
    calls.push([bin, ...args]);
    return {
      code: 0,
      stdout: JSON.stringify([
        { id: "opencode-go", name: "OpenCode Go", connections: [{ id: "cred-1" }] },
        { id: "ollama-cloud", name: "Ollama Cloud", connections: [{ id: "cred-2" }] },
      ]),
    };
  });
  assert.deepEqual(auth, {
    signedIn: true,
    providers: ["opencode-go", "ollama-cloud"],
    account: "2 providers: opencode-go, ollama-cloud",
  });
  assert.deepEqual(calls, [["opencode", "auth", "list", "--format", "json"]]);
});

test("OpenCode detection reports no sign-in for an empty JSON store", async () => {
  const auth = await opencode.detectAuth(async () => ({ code: 0, stdout: "[]" }));
  assert.deepEqual(auth, { signedIn: false });
});

test("OpenCode detection falls back to the 1.x text table", async () => {
  const calls = [];
  const auth = await opencode.detectAuth(async (bin, args) => {
    calls.push([bin, ...args]);
    if (args.includes("--format"))
      return { code: 1, stdout: "ERROR\n  Unrecognized flag: --format" };
    return {
      code: 0,
      stdout: [
        "\u250c  Credentials ~/.local/share/opencode/auth.json",
        "\u2502",
        "\u25cf  Anthropic oauth",
        "\u2502",
        "\u2514  2 credentials",
        "",
      ].join("\n"),
    };
  });
  assert.deepEqual(auth, { signedIn: true, account: "Configured in OpenCode" });
  assert.deepEqual(calls, [
    ["opencode", "auth", "list", "--format", "json"],
    ["opencode", "auth", "list"],
  ]);
});

test("OpenCode detection counts credentials exactly (10 is not 0)", () => {
  // The old `! /0 credentials/` check read "10 credentials" as signed out.
  assert.equal(parseOpencodeAuthText("\u2514  10 credentials\n"), true);
  assert.equal(parseOpencodeAuthText("\u2514  0 credentials\n"), false);
});

test("OpenCode detection reads the 2.x text rows and an empty store message", () => {
  assert.equal(parseOpencodeAuthText("OpenCode Go   API key                     stored\n"), true);
  assert.equal(parseOpencodeAuthText("No authenticated integrations\n"), false);
});

test("OpenCode detection never counts a failed listing as signed in", async () => {
  const auth = await opencode.detectAuth(async (_bin, args) =>
    args.includes("--format")
      ? { code: 1, stdout: "Unrecognized flag: --format" }
      : { code: 1, stdout: "credentials" },
  );
  assert.deepEqual(auth, { signedIn: false });
});

test("parseOpencodeAuthJson rejects streams that are not the 2.x shape", () => {
  assert.equal(parseOpencodeAuthJson("Unrecognized flag: --format"), null);
  assert.equal(parseOpencodeAuthJson('{"id":"x"}'), null);
  assert.deepEqual(parseOpencodeAuthJson('[{"id":"x","connections":[]}]'), {
    signedIn: false,
    providers: [],
  });
});

test("Pi keeps tool steps in the activity log and drops streaming deltas", () => {
  const line = (event) => JSON.stringify(event);
  const turn = {};
  // One message_update per token would fill the 500-line log and evict the
  // tool call/result rows the Activity pane exists to show. The first thinking
  // or text marker of a turn is kept so the live status still says Thinking
  // when a provider skips thinking_start (as real Pi sessions do).
  assert.equal(
    piKeepLog(
      line({ type: "message_update", assistantMessageEvent: { type: "thinking_delta" } }),
      turn,
    ),
    true,
  );
  assert.equal(
    piKeepLog(
      line({ type: "message_update", assistantMessageEvent: { type: "thinking_delta" } }),
      turn,
    ),
    false,
  );
  assert.equal(
    piKeepLog(
      line({ type: "message_update", assistantMessageEvent: { type: "text_delta" } }),
      turn,
    ),
    true,
  );
  assert.equal(
    piKeepLog(
      line({ type: "message_update", assistantMessageEvent: { type: "text_delta" } }),
      turn,
    ),
    false,
  );
  assert.equal(
    piKeepLog(line({ type: "message_update", assistantMessageEvent: { type: "text_start" } })),
    true,
  );
  assert.equal(
    piKeepLog(line({ type: "message_update", assistantMessageEvent: { type: "thinking_start" } })),
    true,
  );
  assert.equal(
    piKeepLog(
      line({
        type: "tool_execution_start",
        toolCallId: "c1",
        toolName: "mcp__parallel__web_search",
        args: { query: "insforge" },
      }),
    ),
    true,
  );
  assert.equal(piKeepLog("plain stderr-style text"), true);
  assert.equal(piKeepLog("{not json"), true);
  // After tools, Pi starts another model turn. Starts stay in the log even
  // when earlier deltas already set the flags; turn_start also resets them.
  assert.equal(piKeepLog(line({ type: "turn_start" }), turn), true);
  assert.equal(
    piKeepLog(
      line({ type: "message_update", assistantMessageEvent: { type: "thinking_start" } }),
      turn,
    ),
    true,
  );
  assert.equal(
    piKeepLog(
      line({ type: "message_update", assistantMessageEvent: { type: "thinking_delta" } }),
      turn,
    ),
    true,
  );
  assert.equal(
    piKeepLog(
      line({ type: "message_update", assistantMessageEvent: { type: "thinking_delta" } }),
      turn,
    ),
    false,
  );
});

test("Pi adapter restricts shell tools and parses actual JSON events", () => {
  const [bin, args] = pi.command({
    prompt: "Inspect",
    session,
    continuing: false,
    dataDir: "/tmp/ade",
  });
  assert.equal(bin, "pi");
  // Extensions stay enabled so package-registered providers resolve, but the
  // tool allowlist still sandboxes the run.
  assert.ok(!args.includes("--no-extensions"));
  assert.ok(args.includes("read,edit,write,grep,find,ls"));
  assert.ok(!args.includes("bash"));
  assert.deepEqual(
    pi.parse(
      JSON.stringify({
        type: "message_end",
        message: { role: "assistant", content: [{ type: "text", text: "Pi response" }] },
      }),
    ),
    [{ type: "text", text: "Pi response" }],
  );
});

test("Pi reports only auth-check READY providers, not credential or catalog counts", async () => {
  const home = mkdtempSync(path.join(os.tmpdir(), "ade-pi-auth-"));
  const previousHome = process.env.HOME;
  // os.homedir() reads USERPROFILE on Windows, not HOME.
  const previousProfile = process.env.USERPROFILE;
  try {
    process.env.HOME = home;
    process.env.USERPROFILE = home;
    mkdirSync(path.join(home, ".pi", "agent"), { recursive: true });
    writeFileSync(
      path.join(home, ".pi", "agent", "auth.json"),
      JSON.stringify({
        "opencode-go": {},
        "openai-codex": {},
        "ollama-cloud": {},
        "bad\nname": {},
      }),
    );
    const calls = [];
    const auth = await pi.detectAuth(async (bin, args) => {
      calls.push([bin, ...args]);
      const ready = args[3] !== "ollama-cloud" && args[3] !== "bad\nname";
      return {
        code: ready ? 0 : 1,
        stdout: JSON.stringify({ status: ready ? "ready" : "not_ready" }),
      };
    });
    assert.deepEqual(auth, {
      signedIn: true,
      providers: ["openai-codex", "opencode-go"],
      account: "2 READY providers: openai-codex, opencode-go",
    });
    assert.deepEqual(calls.map((call) => call[4]).sort(), [
      "bad\nname",
      "ollama-cloud",
      "openai-codex",
      "opencode-go",
    ]);
    const unusual = await pi.detectAuth(async (_bin, args) => ({
      code: args[3] === "bad\nname" ? 0 : 1,
      stdout: JSON.stringify({ status: args[3] === "bad\nname" ? "ready" : "not_ready" }),
    }));
    assert.deepEqual(unusual.providers, ["bad\nname"], "provider ID is preserved for Pi");
    assert.equal(unusual.account, "1 READY provider: (unusual provider name)");
    assert.ok(
      calls.every(
        (call) =>
          call[0] === "pi" &&
          call.includes("--json") &&
          call.includes("--no-refresh") &&
          !call.includes("--credentials"),
      ),
    );
  } finally {
    if (previousHome === undefined) delete process.env.HOME;
    else process.env.HOME = previousHome;
    if (previousProfile === undefined) delete process.env.USERPROFILE;
    else process.env.USERPROFILE = previousProfile;
    rmSync(home, { recursive: true, force: true });
  }
});

test("Pi reports only assistant messages, never the echoed user prompt", () => {
  // Pi emits message_end for its system preamble and the user's prompt too.
  // Treating those as agent output duplicated the prompt as a fake reply.
  assert.deepEqual(
    pi.parse(
      JSON.stringify({
        type: "message_end",
        message: { role: "user", content: [{ type: "text", text: "My question" }] },
      }),
    ),
    [],
  );
  assert.deepEqual(
    pi.parse(
      JSON.stringify({
        type: "message_end",
        message: { role: "system", content: [{ type: "text", text: "Preamble" }] },
      }),
    ),
    [],
  );
  assert.deepEqual(
    pi.parse(
      JSON.stringify({
        type: "message_end",
        message: {
          role: "assistant",
          content: [
            { type: "thinking", thinking: "hmm" },
            { type: "text", text: "Answer" },
          ],
        },
      }),
    ),
    [{ type: "text", text: "Answer" }],
  );
});

test("Pi surfaces a settled failed turn so ADE does not report success", () => {
  // Print mode's JSON path exits 0 even when every retry failed, so the
  // adapter's agent_end event is the only failure signal.
  const failed = pi.parse(
    JSON.stringify({
      type: "agent_end",
      willRetry: false,
      messages: [
        { role: "user", content: [{ type: "text", text: "go" }] },
        {
          role: "assistant",
          content: [],
          stopReason: "error",
          errorMessage: "500 status code (no body)",
        },
      ],
    }),
  );
  assert.deepEqual(failed, [{ type: "error", text: "500 status code (no body)", fatal: true }]);

  // A retryable agent_end is not the end of the turn.
  const retrying = pi.parse(
    JSON.stringify({
      type: "agent_end",
      willRetry: true,
      messages: [{ role: "assistant", content: [], stopReason: "error", errorMessage: "boom" }],
    }),
  );
  assert.deepEqual(retrying, []);

  // A settled successful turn reports nothing at all.
  assert.deepEqual(
    pi.parse(
      JSON.stringify({
        type: "agent_end",
        willRetry: false,
        messages: [
          { role: "assistant", content: [{ type: "text", text: "OK" }], stopReason: "stop" },
        ],
      }),
    ),
    [],
  );
});

test("Pi does not label a configured but non-READY provider as signed in", async () => {
  const home = mkdtempSync(path.join(os.tmpdir(), "ade-pi-auth-"));
  const previousHome = process.env.HOME;
  // os.homedir() reads USERPROFILE on Windows, not HOME.
  const previousProfile = process.env.USERPROFILE;
  try {
    process.env.HOME = home;
    process.env.USERPROFILE = home;
    mkdirSync(path.join(home, ".pi", "agent"), { recursive: true });
    writeFileSync(path.join(home, ".pi", "agent", "auth.json"), '{"ollama-cloud":{}}');
    const auth = await pi.detectAuth(async () => ({
      code: 1,
      stdout: '{"status":"not_ready"}',
    }));
    assert.deepEqual(auth, { signedIn: false });
  } finally {
    if (previousHome === undefined) delete process.env.HOME;
    else process.env.HOME = previousHome;
    if (previousProfile === undefined) delete process.env.USERPROFILE;
    else process.env.USERPROFILE = previousProfile;
    rmSync(home, { recursive: true, force: true });
  }
});

test("adapters omit the model flag entirely when no model is chosen", () => {
  const codexArgs = codex.command({
    projectPath: "/tmp/project",
    prompt: "Go",
    session,
    continuing: false,
  })[1];
  assert.ok(!codexArgs.includes("-m"));
  assert.ok(!codexArgs.includes("--model"));
  const openCodeArgs = opencode.command({
    projectPath: "/tmp/project",
    prompt: "Go",
    session,
    continuing: false,
  })[1];
  assert.ok(!openCodeArgs.includes("-m"));
  assert.ok(!openCodeArgs.includes("--model"));
  const piArgs = pi.command({
    prompt: "Go",
    session,
    continuing: false,
    dataDir: "/tmp/ade",
    providers: ["opencode-go"],
  })[1];
  assert.ok(!piArgs.includes("--model"));
  // With exactly one ready provider it is pinned explicitly so Pi's own
  // default cannot resolve to an unauthenticated provider.
  assert.ok(piArgs.includes("--provider") && piArgs.includes("opencode-go"));
  // With several ready providers ADE stays out of the way and lets Pi
  // resolve its own default across the providers the user set up.
  const piMultiArgs = pi.command({
    prompt: "Go",
    session,
    continuing: false,
    dataDir: "/tmp/ade",
    providers: ["opencode-go", "anthropic"],
  })[1];
  assert.ok(!piMultiArgs.includes("--provider"));
});

test("adapters pass the chosen model with each CLI's own flag spelling", () => {
  const codexArgs = codex.command({
    projectPath: "/tmp/project",
    prompt: "Go",
    session,
    continuing: false,
    model: "gpt-5.5",
  })[1];
  assert.equal(codexArgs[codexArgs.indexOf("-m") + 1], "gpt-5.5");
  const openCodeArgs = opencode.command({
    projectPath: "/tmp/project",
    prompt: "Go",
    session,
    continuing: false,
    model: "opencode-go/gpt-5.6-luna",
  })[1];
  assert.equal(openCodeArgs[openCodeArgs.indexOf("-m") + 1], "opencode-go/gpt-5.6-luna");
  const piArgs = pi.command({
    prompt: "Go",
    session,
    continuing: false,
    dataDir: "/tmp/ade",
    providers: ["opencode-go"],
    model: "opencode-go/gpt-5.6-luna",
  })[1];
  assert.equal(piArgs[piArgs.indexOf("--model") + 1], "opencode-go/gpt-5.6-luna");
});

test("Codex resume carries the model flag and Pi drops --provider when a model is set", () => {
  const resumed = codex.command({
    projectPath: "/tmp/project",
    prompt: "Continue",
    session: { id: "s", agentSessionId: "thread-9" },
    continuing: true,
    model: "gpt-5.6-terra",
  })[1];
  assert.ok(resumed.includes("resume") && resumed.includes("thread-9"));
  assert.equal(resumed[resumed.indexOf("-m") + 1], "gpt-5.6-terra");
  const piArgs = pi.command({
    prompt: "Continue",
    session: { id: "s", agentSessionId: "pi-1" },
    continuing: true,
    dataDir: "/tmp/ade",
    providers: ["opencode-go"],
    model: "opencode-go/gpt-5.6-luna",
  })[1];
  // provider/id is embedded in the model id; --provider must not compete.
  assert.ok(!piArgs.includes("--provider"));
  assert.ok(piArgs.includes("--continue"));
});

test("adapters omit effort/speed/permission flags when options are absent (byte-for-byte)", () => {
  const base = {
    projectPath: "/tmp/project",
    prompt: "Go",
    session: { id: "s", agentSessionId: undefined },
    continuing: false,
  };
  assert.deepEqual(codex.command(base)[1], [
    "exec",
    "--json",
    "--skip-git-repo-check",
    "--cd",
    "/tmp/project",
    "--sandbox",
    "workspace-write",
    "Go",
  ]);
  // `opencode run` has no --dir option (only `attach` does); the project comes
  // from the process cwd ADE spawns the CLI in. Passing --dir made the CLI
  // print usage and exit 1 without ever sending the prompt.
  assert.deepEqual(opencode.command(base)[1], ["run", "--format", "json", "Go"]);
  assert.deepEqual(pi.command({ ...base, dataDir: "/tmp/ade", providers: ["opencode-go"] })[1], [
    "--mode",
    "rpc",
    "--tools",
    "read,edit,write,grep,find,ls",
    "--provider",
    "opencode-go",
    "--session",
    "/tmp/ade/sessions/s.jsonl",
  ]);
});

test("permission choices match the reference surfaces", () => {
  assert.deepEqual(claude.permissions, ["manual", "build", "plan", "auto", "dont-ask", "bypass"]);
  assert.deepEqual(
    claude.permissions.map((id) => claude.permissionLabels[id]),
    ["Manual", "Accept edits", "Plan", "Auto", "Don't ask", "Bypass permissions"],
  );
  assert.deepEqual(codex.permissions, ["plan", "build", "approve", "full"]);
  assert.deepEqual(
    codex.permissions.map((id) => codex.permissionLabels[id]),
    ["Read-only", "Ask for approval", "Approve for me", "Full access"],
  );
});

test("Codex maps effort, speed, and plan permission onto argv", () => {
  const newPlan = codex.command({
    projectPath: "/tmp/project",
    prompt: "Plan it",
    session: { id: "s" },
    continuing: false,
    effort: "high",
    speed: "fast",
    permission: "plan",
  })[1];
  assert.deepEqual(newPlan, [
    "exec",
    "--json",
    "--skip-git-repo-check",
    "-c",
    'model_reasoning_effort="high"',
    "-c",
    'service_tier="fast"',
    "--cd",
    "/tmp/project",
    "--sandbox",
    "read-only",
    "Plan it",
  ]);

  const resumedPlan = codex.command({
    projectPath: "/tmp/project",
    prompt: "Continue planning",
    session: { id: "s", agentSessionId: "thread-9" },
    continuing: true,
    effort: "medium",
    permission: "plan",
  })[1];
  assert.deepEqual(resumedPlan, [
    "exec",
    "resume",
    "--json",
    "--skip-git-repo-check",
    "-c",
    'model_reasoning_effort="medium"',
    "-c",
    'sandbox_mode="read-only"',
    "thread-9",
    "Continue planning",
  ]);
});

test("Codex exposes all four permission choices with real argv", () => {
  const base = {
    projectPath: "/tmp/project",
    prompt: "Go",
    session: { id: "s" },
    continuing: false,
  };
  assert.deepEqual(codex.command({ ...base, permission: "approve" })[1], [
    "exec",
    "--json",
    "--skip-git-repo-check",
    "--cd",
    "/tmp/project",
    "--approve-for-me",
    "Go",
  ]);
  assert.deepEqual(codex.command({ ...base, permission: "full" })[1], [
    "exec",
    "--json",
    "--skip-git-repo-check",
    "--cd",
    "/tmp/project",
    "--dangerously-bypass-approvals-and-sandbox",
    "Go",
  ]);
  const resume = {
    ...base,
    session: { id: "s", agentSessionId: "thread-9" },
    continuing: true,
  };
  assert.deepEqual(codex.command({ ...resume, permission: "approve" })[1], [
    "exec",
    "resume",
    "--json",
    "--skip-git-repo-check",
    "-c",
    'approval_policy="on-request"',
    "-c",
    'approvals_reviewer="auto_review"',
    "-c",
    'sandbox_mode="workspace-write"',
    "thread-9",
    "Go",
  ]);
  assert.deepEqual(codex.command({ ...resume, permission: "full" })[1], [
    "exec",
    "resume",
    "--json",
    "--skip-git-repo-check",
    "--dangerously-bypass-approvals-and-sandbox",
    "thread-9",
    "Go",
  ]);
});

test("OpenCode maps effort to --variant and plan to --agent plan", () => {
  const args = opencode.command({
    projectPath: "/tmp/project",
    prompt: "Inspect",
    session: { id: "s" },
    continuing: false,
    model: "opencode/ling",
    effort: "high",
    permission: "plan",
  })[1];
  assert.deepEqual(args, [
    "run",
    "--format",
    "json",
    "-m",
    "opencode/ling",
    "--variant",
    "high",
    "--agent",
    "plan",
    "Inspect",
  ]);
  const build = opencode.command({
    projectPath: "/tmp/project",
    prompt: "Build",
    session: { id: "s" },
    continuing: false,
    permission: "build",
  })[1];
  assert.ok(!build.includes("--agent"));
});

test("OpenCode 2 sends model variants in the model argument", () => {
  const args = opencode.command({
    projectPath: "/tmp",
    prompt: "Inspect",
    session: { id: "s" },
    continuing: false,
    version: "2.2.0",
    model: "opencode/ling",
    effort: "high",
  })[1];
  assert.equal(args[args.indexOf("-m") + 1], "opencode/ling#high");
  assert.ok(!args.includes("--variant"));
});

const imageAttachment = {
  path: "/tmp/shot.png",
  mime: "image/png",
  kind: "image",
  name: "shot.png",
};
const fileAttachment = {
  path: "/tmp/notes.txt",
  mime: "text/plain",
  kind: "file",
  name: "notes.txt",
};

test("Codex ends image flags with -- so the prompt is not swallowed", () => {
  const args = codex.command({
    projectPath: "/tmp/project",
    prompt: "Look at this",
    session: { id: "s" },
    continuing: false,
    attachments: [imageAttachment],
  })[1];
  const imageAt = args.indexOf("--image");
  const sepAt = args.lastIndexOf("--");
  assert.ok(imageAt >= 0);
  assert.equal(args[imageAt + 1], "/tmp/shot.png");
  assert.equal(args[sepAt], "--");
  assert.equal(args[sepAt + 1], "Look at this");
  assert.equal(args.at(-1), "Look at this");

  const resumed = codex.command({
    projectPath: "/tmp/project",
    prompt: "Look at this",
    session: { id: "s", agentSessionId: "thread-1" },
    continuing: true,
    attachments: [imageAttachment],
  })[1];
  assert.equal(resumed.at(-2), "--");
  assert.equal(resumed.at(-1), "Look at this");
});

test("adapters pass native attachment flags when provided", () => {
  const codexArgs = codex.command({
    projectPath: "/tmp/project",
    prompt: "Look",
    session: { id: "s" },
    continuing: false,
    attachments: [imageAttachment, fileAttachment],
  })[1];
  assert.ok(codexArgs.includes("--image"));
  assert.ok(codexArgs.includes("/tmp/shot.png"));
  assert.ok(
    !codexArgs.some((arg, i) => arg === "--image" && codexArgs[i + 1] === "/tmp/notes.txt"),
  );

  const openCodeArgs = opencode.command({
    projectPath: "/tmp/project",
    prompt: "Look",
    session: { id: "s" },
    continuing: false,
    attachments: [imageAttachment, fileAttachment],
  })[1];
  assert.deepEqual(
    openCodeArgs.filter((a) => a === "--file"),
    ["--file", "--file"],
  );
  assert.ok(openCodeArgs.includes("/tmp/shot.png"));
  assert.ok(openCodeArgs.includes("/tmp/notes.txt"));

  const piArgs = pi.command({
    prompt: "Look",
    session: { id: "s" },
    continuing: false,
    dataDir: "/tmp/ade",
    providers: ["opencode-go"],
    attachments: [imageAttachment, fileAttachment],
  })[1];
  // RPC rejects @file argv; images go on the prompt/steer command, other files
  // stay in the prompt text ADE already assembled.
  assert.ok(!piArgs.includes("Look"));
  assert.ok(!piArgs.includes("@/tmp/shot.png"));
  assert.ok(!piArgs.includes("@/tmp/notes.txt"));
  assert.equal(piArgs[piArgs.indexOf("--mode") + 1], "rpc");
});

test("Pi maps effort to --thinking and plan to a read-only tools allowlist", () => {
  const planArgs = pi.command({
    prompt: "Review",
    session: { id: "s" },
    continuing: false,
    dataDir: "/tmp/ade",
    providers: ["opencode-go"],
    model: "opencode-go/gpt-5.6-luna",
    effort: "high",
    permission: "plan",
  })[1];
  assert.equal(planArgs[planArgs.indexOf("--thinking") + 1], "high");
  assert.equal(planArgs[planArgs.indexOf("--tools") + 1], "read,grep,find,ls");
  assert.ok(!planArgs.includes("read,edit,write,grep,find,ls"));

  const buildArgs = pi.command({
    prompt: "Edit",
    session: { id: "s" },
    continuing: false,
    dataDir: "/tmp/ade",
    providers: ["opencode-go"],
    permission: "build",
  })[1];
  assert.equal(buildArgs[buildArgs.indexOf("--tools") + 1], "read,edit,write,grep,find,ls");
});

const computer = {
  node: "/usr/bin/node",
  env: { ADE_API: "http://127.0.0.1:3000", ADE_PROJECT_ID: "p1" },
};
const mcpScript = computerMcpScript();
const piExtension = computerPiExtension();

test("every agent gets the computer: Codex MCP overrides, OpenCode inline config, Pi extension", () => {
  const base = { projectPath: "/tmp/project", prompt: "Test it", session, continuing: false };
  const [, codexArgs, codexEnv] = codex.command({ ...base, computer });
  assert.ok(codexArgs.includes('mcp_servers.ade_computer.command="/usr/bin/node"'));
  assert.ok(codexArgs.includes(`mcp_servers.ade_computer.args=${JSON.stringify([mcpScript])}`));
  assert.ok(
    codexArgs.includes(
      'mcp_servers.ade_computer.env={ADE_API="http://127.0.0.1:3000",ADE_PROJECT_ID="p1"}',
    ),
  );
  // `codex exec` runs with approval policy "never", which denies MCP tools
  // unless their server pre-approves them; only ADE's own server is approved.
  assert.ok(codexArgs.includes('mcp_servers.ade_computer.default_tools_approval_mode="approve"'));
  assert.ok(!codexArgs.some((a) => a.startsWith("approval_policy")));
  assert.equal(codexArgs.at(-1), "Test it");
  assert.equal(codexEnv, undefined);
  const resumed = codex.command({
    ...base,
    continuing: true,
    session: { ...session, agentSessionId: "t1" },
    computer,
  })[1];
  assert.ok(resumed.some((a) => a.startsWith("mcp_servers.ade_computer.command=")));
  assert.equal(resumed.at(-2), "t1");
  // Overrides must precede Codex's greedy --image list and the prompt.
  const withImage = codex.command({
    ...base,
    computer,
    attachments: [{ kind: "image", path: "/tmp/a.png" }],
  })[1];
  assert.ok(
    withImage.lastIndexOf("-c") < withImage.indexOf("--image"),
    "computer -c overrides come before --image",
  );

  const [, , openCodeEnv] = opencode.command({ ...base, computer });
  const config = JSON.parse(openCodeEnv.OPENCODE_CONFIG_CONTENT);
  assert.deepEqual(config.mcp.ade_computer.command, [computer.node, mcpScript]);
  assert.deepEqual(config.mcp.ade_computer.environment, computer.env);

  const [, piArgs, piEnv] = pi.command({ ...base, dataDir: "/data", computer });
  assert.equal(piArgs[piArgs.indexOf("-e") + 1], piExtension);
  const allowed = piArgs[piArgs.indexOf("--tools") + 1].split(",");
  assert.ok(allowed.includes("read") && allowed.includes("computer_screenshot"));
  assert.ok(!allowed.includes("bash"));
  assert.deepEqual(piEnv, computer.env);
  const planned = pi.command({ ...base, dataDir: "/data", computer, permission: "plan" })[1];
  const planTools = planned[planned.indexOf("--tools") + 1].split(",");
  assert.ok(!planTools.includes("edit") && planTools.includes("computer_click"));
});

test("connectors alone reach Codex, OpenCode and Pi without leaking a secret into argv", () => {
  const connector = {
    id: "c1",
    name: "exa",
    transport: "http",
    url: "https://mcp.exa.ai/mcp",
    headers: { "x-api-key": "sk-argv-secret" },
    enabled: true,
    luna: true,
    projects: "all",
  };
  const base = {
    projectPath: "/tmp/project",
    prompt: "x",
    session,
    continuing: false,
    dataDir: "/data",
    connectors: [connector],
  };
  const [, codexArgs, codexEnv] = codex.command(base);
  assert.ok(codexArgs.includes('mcp_servers.exa.url="https://mcp.exa.ai/mcp"'));
  assert.ok(!codexArgs.join("\n").includes("sk-argv-secret"));
  assert.equal(codexEnv.ADE_MCP_EXA_0, "sk-argv-secret");

  const [, openCodeArgs, openCodeEnv] = opencode.command(base);
  assert.ok(!openCodeArgs.join("\n").includes("sk-argv-secret"));
  const config = JSON.parse(openCodeEnv.OPENCODE_CONFIG_CONTENT);
  assert.deepEqual(config.mcp.exa, {
    type: "remote",
    url: "https://mcp.exa.ai/mcp",
    headers: { "x-api-key": "sk-argv-secret" },
    enabled: true,
  });

  const [, piArgs, piEnv] = pi.command(base);
  assert.equal(piArgs[piArgs.indexOf("-e") + 1], piExtension);
  assert.ok(!piArgs.join("\n").includes("sk-argv-secret"));
  // The mcp__ pattern is what makes Pi declare the connector's tools; without
  // it the --tools allowlist silently drops every MCP tool.
  assert.equal(piArgs[piArgs.indexOf("--tools") + 1], "read,edit,write,grep,find,ls,mcp__exa__*");
  assert.ok(!piArgs.includes("--no-mcp"));
  assert.equal(piEnv.ADE_MCP_EXA_0, "sk-argv-secret");
  assert.deepEqual(JSON.parse(piEnv.ADE_CONNECTORS), [
    { name: "exa", url: "https://mcp.exa.ai/mcp", headers: { "x-api-key": "${ADE_MCP_EXA_0}" } },
  ]);
  assert.ok(!piEnv.ADE_CONNECTORS.includes("sk-argv-secret"));
});

test("without a computer context nothing extra is passed", () => {
  const base = { projectPath: "/tmp/project", prompt: "x", session, continuing: false };
  assert.ok(!codex.command(base)[1].some((a) => a.includes("ade_computer")));
  assert.deepEqual(opencode.command(base)[2], {});
  const piArgs = pi.command({ ...base, dataDir: "/data" })[1];
  assert.ok(!piArgs.includes("-e"));
  assert.equal(piArgs[piArgs.indexOf("--tools") + 1], "read,edit,write,grep,find,ls");
});

test("Claude Code runs over ACP: the bridge drives the user's own claude", async () => {
  assert.equal(claude.bin, "claude");
  assert.deepEqual(
    claude.command({
      bridge: ["/usr/bin/node", ["/home/u/.ade/acp/claude-agent-acp-0.99.0/index.js"]],
      executable: "/home/u/.local/bin/claude",
    }),
    [
      "/usr/bin/node",
      ["/home/u/.ade/acp/claude-agent-acp-0.99.0/index.js"],
      { CLAUDE_CODE_EXECUTABLE: "/home/u/.local/bin/claude" },
    ],
  );
  assert.deepEqual(claude.modes, {
    manual: ["default", "manual"],
    build: ["acceptEdits"],
    plan: ["plan"],
    auto: ["auto"],
    "dont-ask": ["default", "manual"],
    bypass: ["bypassPermissions"],
  });
  const calls = [];
  const runWith = (stdout) => async (bin, args) => {
    calls.push([bin, ...args]);
    return { code: 0, stdout, stderr: "" };
  };
  assert.deepEqual(
    await claude.detectAuth(runWith(JSON.stringify({ loggedIn: true, authMethod: "claude.ai" }))),
    { signedIn: true, account: "Claude Code account (claude.ai)" },
  );
  assert.deepEqual(calls[0], ["claude", "auth", "status", "--json"]);
  assert.deepEqual(await claude.detectAuth(runWith(JSON.stringify({ loggedIn: false }))), {
    signedIn: false,
  });
  assert.deepEqual(await claude.detectAuth(runWith("not json")), { signedIn: false });
  // An odd auth method string never reaches the UI.
  assert.equal(
    (
      await claude.detectAuth(
        runWith(JSON.stringify({ loggedIn: true, authMethod: "\u001b[31mx" })),
      )
    ).account,
    "Claude Code account",
  );
});

test("Claude pre-allows only ADE's own MCP server and enables bypass only when chosen", () => {
  assert.deepEqual(claude.sessionMeta({ computer: true }), {
    claudeCode: {
      options: { allowDangerouslySkipPermissions: false, allowedTools: ["mcp__ade_computer"] },
    },
  });
  assert.deepEqual(claude.sessionMeta({ computer: false }), {
    claudeCode: { options: { allowDangerouslySkipPermissions: false } },
  });
  // The bridge advertises Bypass permissions only when this flag is set; it
  // is still inert until the user's mode is bypass.
  assert.deepEqual(claude.sessionMeta({ computer: false, permission: "bypass" }), {
    claudeCode: { options: { allowDangerouslySkipPermissions: true } },
  });
  assert.deepEqual(claude.sessionMeta({ computer: false, permission: "build" }), {
    claudeCode: { options: { allowDangerouslySkipPermissions: false } },
  });
  // The model-list session saves no transcript and no memory folder.
  assert.deepEqual(claude.sessionMeta({ computer: false, ephemeral: true }), {
    claudeCode: {
      options: {
        allowDangerouslySkipPermissions: false,
        persistSession: false,
        settings: { autoMemoryEnabled: false },
      },
    },
  });
});

test("ACP agents receive the agent computer as a stdio MCP server", () => {
  const computer = {
    node: "/usr/bin/node",
    env: { ADE_API: "http://127.0.0.1:3000", ADE_PROJECT_ID: "p1" },
  };
  assert.deepEqual(claude.wireComputer(computer), {
    mcpServers: [
      {
        name: "ade_computer",
        command: "/usr/bin/node",
        args: [mcpScript],
        env: [
          { name: "ADE_API", value: "http://127.0.0.1:3000" },
          { name: "ADE_PROJECT_ID", value: "p1" },
        ],
      },
    ],
  });
  assert.deepEqual(acpComputerServers(computer), claude.wireComputer(computer).mcpServers);
  assert.deepEqual(acpComputerServers(null), []);
  assert.deepEqual(claude.wireComputer(null), { mcpServers: [] });
});

test("every CLI adapter receives the one-turn workspace capability", () => {
  const capability = {
    url: "http://127.0.0.1:3000/api/workspace/assistant/tool-call",
    token: "turn-token",
    threadId: "session-1",
    node: "/usr/bin/node",
  };
  const codexArgs = codex.command({
    projectPath: "/tmp/project",
    prompt: "Work",
    session,
    continuing: false,
    computer: null,
    workspaceAssistant: capability,
  })[1];
  for (const name of [
    "ade_workspace",
    "workspace-mcp.mjs",
    "ADE_WORKSPACE_THREAD_ID",
    "turn-token",
  ])
    assert.ok(
      codexArgs.some((arg) => String(arg).includes(name)),
      `Codex receives ${name}`,
    );

  const [, , opencodeEnv] = opencode.command({
    projectPath: "/tmp/project",
    prompt: "Work",
    session,
    continuing: false,
    computer: null,
    workspaceAssistant: capability,
  });
  const config = JSON.parse(opencodeEnv.OPENCODE_CONFIG_CONTENT);
  assert.equal(config.mcp.ade_workspace.enabled, true);
  assert.ok(config.mcp.ade_workspace.command[1].endsWith("workspace-mcp.mjs"));
  assert.equal(config.mcp.ade_workspace.environment.ADE_WORKSPACE_TOOL_TOKEN, "turn-token");

  const piArgs = pi.command({
    prompt: "Work",
    session,
    continuing: false,
    dataDir: mkdtempSync(path.join(os.tmpdir(), "ade-pi-workspace-")),
    computer: null,
    workspaceAssistant: capability,
  })[1];
  assert.ok(piArgs.includes("-e"));
  const tools = piArgs[piArgs.indexOf("--tools") + 1];
  assert.ok(tools.includes("workspace_start_project"));
  // The capability is a capability, not a permission: the token names the thread.
  assert.equal(capability.threadId, "session-1");
});

test("Pi streams thinking_delta as reasoning, including when thinking_start never arrives", () => {
  const turn = {};
  const parse = (event) => pi.parse(JSON.stringify(event), turn);
  assert.deepEqual(
    parse({
      type: "message_update",
      assistantMessageEvent: { type: "thinking_delta", contentIndex: 0, delta: "Checking" },
    }),
    [{ type: "thinking", text: "Checking" }],
  );
  assert.deepEqual(
    parse({
      type: "message_update",
      assistantMessageEvent: { type: "thinking_delta", contentIndex: 0, delta: " the config" },
    }),
    [{ type: "thinking", text: " the config", continues: true }],
  );
  assert.deepEqual(
    parse({
      type: "message_update",
      assistantMessageEvent: { type: "error", error: "model_not_found" },
    }),
    [{ type: "error", text: "model_not_found" }],
  );
  assert.deepEqual(parse({ type: "agent_settled", aborted: true }), [
    { type: "notice", text: "Pi aborted the turn before finishing." },
  ]);
  assert.deepEqual(pi.parse("{"), []);
  assert.deepEqual(pi.parse("null"), []);
  assert.deepEqual(pi.parse("not json"), []);
  assert.deepEqual(pi.parse('{"type":"text","text":{"nested":"x"}}'), []);
});

test("Pi's reply streams piece by piece, and its final message is not repeated", () => {
  const turn = {};
  const parse = (event) => pi.parse(JSON.stringify(event), turn);
  const delta = (text) =>
    parse({
      type: "message_update",
      assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: text },
    });
  const end = (text) =>
    parse({
      type: "message_end",
      message: { role: "assistant", content: [{ type: "text", text }] },
    });
  parse({ type: "message_start", message: { role: "assistant", content: [] } });
  assert.deepEqual(delta("\n"), [], "nothing to show yet");
  assert.deepEqual(delta("Hello"), [{ type: "text", text: "\nHello" }]);
  assert.deepEqual(delta(" "), [{ type: "text", text: " ", continues: true }]);
  assert.deepEqual(end("\nHello world"), [{ type: "text", text: "world", continues: true }]);
  // The next message of the turn is its own paragraph.
  parse({ type: "message_start", message: { role: "assistant", content: [] } });
  assert.deepEqual(delta("Next"), [{ type: "text", text: "\n\nNext" }]);
  assert.deepEqual(end("Next"), []);
});

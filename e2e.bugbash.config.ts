import type { E2EConfig } from "e2e";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import base from "./e2e.config.ts";

// Bug bash config (scripts/run-bugbash.mjs). The explorer model runs on Ollama Cloud, keyed by
// OLLAMA_API_KEY (shell or gitignored .env.e2e). The model is fixed to deepseek-v4.1-flash on purpose.
const shared: E2EConfig = base;

const ollama = createOpenAICompatible({
  name: "ollama-cloud",
  baseURL: "https://ollama.com/v1",
  apiKey: process.env.OLLAMA_API_KEY,
  supportsStructuredOutputs: true,
});

const context =
  "This is ADE, a local workspace for coding agents, running on a throwaway profile with no agent CLI signed in, no network accounts and no AI keys. " +
  "Not bugs: 'No installed signed-in agent is available' when starting a chat or task; the agent browser pane saying it is installing; empty lists on a fresh profile. " +
  "Never click 'Set up customization' (starts a very large download), never submit 'Clone from GitHub', never press Send in a chat or composer, and never type into a terminal. " +
  "Judge copy by the rendered screen, not by accessible-name splits around inline links. A link that opens a new tab leaves this one unchanged.";

const persona = {
  model: ollama.chatModel("deepseek-v4.1-flash"),
  maxSteps: 40,
  maxModelCalls: 40,
  context,
};

export default {
  ...shared,
  tests: [...[shared.tests ?? "tests/**/*.e2e.ts"].flat(), "tests/bugbash/**/*.e2e.ts"],
  retries: 0,
  reporters: ["list"],
  agents: {
    default: persona,
    skeptic: {
      ...persona,
      system:
        "Distrust every count, label, state and claim on screen; cross-check each against every other place it appears, and after each action check the state actually changed.",
    },
    fuzzer: {
      ...persona,
      system:
        "At every input, run the goal's input matrix before anything else and judge each entry before the next: empty, 300 characters, unicode, leading spaces, literal special characters. Never take the happy path.",
    },
  },
} satisfies E2EConfig;

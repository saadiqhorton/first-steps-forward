import type { E2EConfig } from "e2e";
import base from "./e2e.config.ts";

// The tests in tests/agent/: same production build and throwaway HOME as e2e.config.ts, but
// the server gets a deterministic fake `opencode` on PATH and a tiny stand-in for ADE's
// source (see scripts/e2e-server.mjs). No model, no account.
const [target] = base.targets;
export default {
  ...base,
  tests: "tests/agent/**/*.e2e.ts",
  targets: [
    {
      ...target,
      app: {
        ...target.app,
        command: { ...target.app.command, env: { ...target.app.command.env, E2E_FAKE_AGENT: "1" } },
      },
    },
  ],
} satisfies E2EConfig;

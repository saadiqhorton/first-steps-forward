import type { E2EConfig } from "e2e";
import { web } from "@e2e-dev/web";

// Boots the production build (`npm run build` first) on a free port via
// scripts/e2e-server.mjs, which gives FSF a throwaway HOME. Never touches ~/.fsf or :3100.
export default {
  // tests/agent/ runs against a server with a fake agent: e2e.agent.config.ts.
  tests: ["tests/**/*.e2e.ts", "!tests/agent/**"],
  targets: [
    {
      engine: web(),
      app: {
        url: "http://127.0.0.1:0",
        command: {
          executable: "node",
          args: ["scripts/e2e-server.mjs"],
          env: { PORT: "{port}" },
          startupTimeout: 60_000,
          log: ".e2e/logs/app.log",
        },
      },
    },
  ],
  workers: 1,
} satisfies E2EConfig;

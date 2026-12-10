// @ts-check
// Optional install / update / version argv for built-in harnesses. ADE already
// knows how to install and update every built-in; these fields only override
// that. Stored in <dataDir>/harness-overrides.json (0600). Spawn is always an
// argv array (no shell).
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { builtinAdapterIds } from "./adapters/index.mjs";
import { isValidArgv } from "./harness-source.mjs";

const FILE_NAME = "harness-overrides.json";
const MAX_ARGS = 100;

export class HarnessOverrideError extends Error {
  /**
   * @param {string} message
   * @param {number} [status]
   */
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

const isObject = (value) => !!value && typeof value === "object" && !Array.isArray(value);

/** @param {unknown} value @param {string} label */
function checkArgv(value, label) {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (!Array.isArray(value) || value.length > MAX_ARGS)
    throw new HarnessOverrideError(`${label} must be an argv list.`);
  const args = value
    .filter((item) => typeof item === "string")
    .map((item) => item.trimEnd())
    .filter((item) => item.length > 0);
  if (!args.length) return null;
  if (!isValidArgv(args)) throw new HarnessOverrideError(`${label} is not a valid argv list.`);
  return args;
}

/**
 * @param {{ dataDir: string }} options
 */
export function createHarnessOverridesStore({ dataDir }) {
  const file = path.join(dataDir, FILE_NAME);
  let queue = Promise.resolve();

  async function read() {
    try {
      const data = JSON.parse(await fs.readFile(file, "utf8"));
      return isObject(data?.commands) ? data.commands : {};
    } catch (/** @type {any} */ error) {
      if (error?.code === "ENOENT") return {};
      throw error;
    }
  }

  async function write(commands) {
    await fs.mkdir(dataDir, { recursive: true, mode: 0o700 });
    const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`;
    await fs.writeFile(tmp, JSON.stringify({ version: 1, commands }, null, 2), { mode: 0o600 });
    // eslint-disable-next-line ade/no-swallowed-error -- teardown already in progress; missing peer is expected
    await fs.chmod(tmp, 0o600).catch(() => {});
    await fs.rename(tmp, file);
  }

  /**
   * @template T
   * @param {(commands: Record<string, object>) => Promise<{ commands?: Record<string, object>, result: T }> | { commands?: Record<string, object>, result: T }} change
   */
  function mutate(change) {
    const run = queue.then(async () => {
      const commands = await read();
      const outcome = await change(commands);
      if (outcome.commands) await write(outcome.commands);
      return outcome.result;
    });
    queue = run.then(
      () => {},
      () => {},
    );
    return run;
  }

  return {
    file,
    list: read,
    async get(id) {
      return (await read())[id] ?? null;
    },
    /**
     * @param {string} id
     * @param {Record<string, unknown>} input
     */
    save(id, input) {
      return mutate(async (commands) => {
        if (!builtinAdapterIds.has(id))
          throw new HarnessOverrideError("Unknown built-in harness.", 404);
        if (!isObject(input)) throw new HarnessOverrideError("Send the commands as a JSON object.");
        const next = { ...(commands[id] ?? {}) };
        for (const [key, label] of [
          ["installArgv", "Install command"],
          ["updateArgv", "Update command"],
          ["versionArgv", "Version command"],
        ]) {
          const value = checkArgv(input[key], label);
          if (value === undefined) continue;
          if (value) next[key] = value;
          else delete next[key];
        }
        const commandsNext = { ...commands };
        if (Object.keys(next).length) commandsNext[id] = next;
        else delete commandsNext[id];
        return { commands: commandsNext, result: next };
      });
    },
  };
}

const stores = new Map();

/** One store per data directory. */
export function harnessOverridesStore(dataDir) {
  let store = stores.get(dataDir);
  if (!store) {
    store = createHarnessOverridesStore({ dataDir });
    stores.set(dataDir, store);
  }
  return store;
}

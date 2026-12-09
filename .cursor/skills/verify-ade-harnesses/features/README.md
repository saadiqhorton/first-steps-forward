# ADE verification map

Maintained source for verifying ADE's user-facing behavior. Read this index, then the feature file, then drive with `verify-ade-harnesses.mjs`.

## Baseline preconditions

- Launch with `node .agents/skills/verify-ade-harnesses/bin/verify-ade-harnesses.mjs launch` (PORT=0, HOME under `test-tmp/verify-ade-harnesses/home`).
- `node .agents/skills/verify-ade-harnesses/bin/verify-ade-harnesses.mjs doctor` reports the sandbox URL, version from `package.json`, and a non-3100 port.
- Seeded project id `p-demo`, name `demo`, at `$HOME/demo`.
- Never drive an ADE that doctor did not pass.

## Driving conventions

- Start from `/p/p-demo/conversations` unless the feature says otherwise.
- Prefer `data-testid` and ARIA names listed in `SKILL.md`.
- Treat every helper invocation as literal.
- Restore the sandbox between mutations. Keep proof artifacts.

## Proof and skip reporting

- Capture the user action and the resulting state.
- Install/update proof includes resolving `<bin>` on PATH and `<bin> --version` before and after.
- Record the feature id on every artifact filename.
- A path you cannot reach is `verified-unreachable` with the unmet precondition. Do not mark it verified via a different path.

## Features

- [Harness picker install and update](./harness-picker.md) — Update and Install for every built-in.
- [Custom ACP add, validate, install, update](./custom-acp.md) — Add ACP harness dialog and argv.
- [Steer and queue mid-turn](./steer-and-queue.md) — Send now vs Send later.
- [Thinking stream and heartbeat](./thinking-and-heartbeat.md) — thinking block and "Still working".
- [Pi RPC session](./pi-rpc-session.md) — Pi `--mode rpc` turn and native steer.

# Contributing to FSF

Thanks for taking a look. Bug reports, fixes and focused features are welcome.

## Set up

You need Node.js 22.12 or newer and Git.

```sh
git clone https://github.com/saadiqhorton/first-steps-forward.git
cd first-steps-forward
npm install
npm run dev
```

Open `http://127.0.0.1:3100`. If you also run the installed `fsf`, give the dev server another port with `npm run dev -- --port 3200`. [docs/development.md](docs/development.md) covers the rest, [docs/desktop.md](docs/desktop.md) covers the desktop app, and [docs/glossary.md](docs/glossary.md) defines the terms the code and UI use. The [docs index](docs/README.md) lists everything.

## Before you open a pull request

Run the same checks CI runs:

```sh
npm run typecheck
npm run lint
npm run build
npm run token-audit
npm test
npm run desktop:check
npm run self-update-handoff:check
```

The last one needs Java. `npm test` writes its scratch files to `test-tmp/` in the repo. Tests that import the local service set `HOME` to a temporary directory, so they never touch your real `~/.fsf`.

If you add or update a runtime dependency, run `node scripts/third-party-notices.mjs` and commit the regenerated `THIRD_PARTY_NOTICES.md`. `npm run lint` fails when it is out of date.

## Pull requests

- Keep each pull request to one change and add a test for new behavior.
- Do not weaken or delete a test to get a change through.
- Use a title like `fix(terminal): keep focus after reconnect`.
- The pull request template has the shape. Keep the description short: what was wrong or missing, how you checked it, and how to see it. CI runs `.agents/skills/concise-pr-description/scripts/check-pr-body.sh` on the body. Documentation, dependency and chore changes add `<!-- concise-pr-description: kind=docs -->` (or `deps`, `chore`) on the first line.
- Do not commit secrets, local paths or personal data.

## Reporting bugs and vulnerabilities

Open an issue with the FSF version, your operating system, and the steps to reproduce; the issue forms ask for these. Report security problems privately as described in [SECURITY.md](SECURITY.md).

## AI coding agents

[AGENTS.md](AGENTS.md) holds the rules for agents that work in this repository. Human contributors do not need to read it.

## License

By contributing you agree that your work is released under the [MIT License](LICENSE).

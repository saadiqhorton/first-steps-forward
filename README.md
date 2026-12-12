# ADE

[![CI](https://github.com/saadiqhorton/first-steps-forward/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/saadiqhorton/first-steps-forward/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@dezignerdrugz/ade)](https://www.npmjs.com/package/@dezignerdrugz/ade)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

ADE is a local workspace for coding-agent CLIs. Add a project, give an agent a task, watch it work, and review what it changed. It runs a small Node server on your machine and opens in your browser. There is no ADE account, hosted backend, relay, or telemetry.

![An ADE session that is ready for review, with the agent browser open beside the conversation](docs/images/session.png)

## Features

- **Bring your own agent.** Drives OpenAI Codex, Claude Code, OpenCode and Pi through their own CLIs, plus any command that speaks the [Agent Client Protocol](https://agentclientprotocol.com). ADE uses the CLI's existing sign-in and never stores provider credentials.
- **Sessions you can review.** Each task keeps its messages, checks and Git diff. Work that was already uncommitted is recorded as a baseline so it is not mistaken for the agent's.
- **Agent browser.** A headless Chrome per project that the agent drives to run and test your app, shown live next to the conversation.
- **Dev servers and processes.** Start, stop and watch the project's dev server from the same place the agent does.
- **Terminal, file editor, skills and workflows** for each project.
- **Use it from other devices.** `ade --remote` prints a link for your phone or another computer, and works over Tailscale if you use it. [ADE Desktop](desktop/README.md) pairs with ADE running on other machines.
- **Customize ADE.** Keep a private copy of ADE's own source and change the app with an agent.

## Quick start

You need Node.js 22.12 or newer and Git, plus at least one agent CLI you want to use.

```sh
npx @dezignerdrugz/ade
```

Open the address it prints (`http://127.0.0.1:3100` by default). To install the `ade` command instead, run `npm install -g @dezignerdrugz/ade`.

| Command or option      | What it does                                                                                      |
| ---------------------- | ------------------------------------------------------------------------------------------------- |
| `ade --port N`         | Listen on port N (default 3100; `PORT` also works).                                               |
| `ade --open`           | Open ADE in your default browser once it is listening.                                            |
| `ade --remote`         | Print links for your other devices. See [Remote access](docs/remote-access.md).                   |
| `ade --host H`         | Listen on address H. Anything other than loopback needs `ADE_TOKEN` set, or ADE refuses to start. |
| `ade --stock`          | Run ADE without the changes you kept in Customize ADE.                                            |
| `ade doctor`           | Check Node, Git and the installed agent CLIs.                                                     |
| `ade browser-setup`    | Install the host packages Chrome needs for the agent browser (Linux).                             |
| `ade password [--off]` | Set or remove the password that pairs ADE Desktop.                                                |

ADE keeps its data in `~/.ade/`. Your project files are never copied into it.

## ADE Desktop

ADE Desktop is an Electron app that connects to one or more ADE servers. Installers for Linux (AppImage), Windows and macOS are on the [Releases](https://github.com/saadiqhorton/first-steps-forward/releases) page and are unsigned, so the first launch shows an operating-system warning. Arch users can run `yay -S ade-desktop-bin`. See [`desktop/README.md`](desktop/README.md) for details.

## Documentation

- [Remote access and pairing](docs/remote-access.md)
- [Projects and agents](docs/agents.md)
- [Agent browser](docs/agent-browser.md)
- [Processes and dev servers](docs/processes.md)
- [Skills and session goals](docs/skills-and-goals.md)
- [Safety and current limitations](docs/limitations.md)
- [Glossary](docs/glossary.md) and [architecture decisions](docs/adr)
- [Development](docs/development.md) and [releasing](docs/RELEASING.md)

## Contributing

Bug reports and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) to get set up, and [SECURITY.md](SECURITY.md) to report a vulnerability privately.

## License

[MIT](LICENSE). Third-party components and bundled fonts keep their own licenses; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

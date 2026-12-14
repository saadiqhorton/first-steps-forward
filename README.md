<div align="center">

<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="branding/fsf-wordmark-cream.png">
    <source media="(prefers-color-scheme: light)" srcset="branding/fsf-wordmark-ink.png">
    <img alt="First Steps Forward" src="branding/fsf-wordmark-ink.png" width="480">
  </picture>
</h1>

<p><strong>A local workspace for coding-agent CLIs. Give an agent a task, watch it work, review what it changed.</strong></p>

<p>
  <a href="#quick-start">Quick start</a> ·
  <a href="#fsf-desktop">Desktop</a> ·
  <a href="docs/README.md">Docs</a> ·
  <a href="https://github.com/saadiqhorton/first-steps-forward/releases">Releases</a> ·
  <a href="https://www.npmjs.com/package/@dezignerdrugz/ade">npm</a>
</p>

<p>
  <a href="https://www.npmjs.com/package/@dezignerdrugz/ade"><img alt="npm" src="https://img.shields.io/npm/v/@dezignerdrugz/ade"></a>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-blue.svg"></a>
</p>

</div>

<img src="docs/images/session.png" alt="A First Steps Forward session that is ready for review, with the agent browser open beside the conversation" width="100%">

First Steps Forward (FSF) runs a small Node server on your machine and opens in your browser. Add a project, hand a task to Codex, Claude Code, OpenCode, Pi or another agent CLI, and follow the work. Each task keeps its messages, checks and Git diff so you can review it. There is no FSF account, hosted backend, relay or telemetry.

## Quick start

You need Node.js 22.12 or newer and Git, plus at least one agent CLI you want to use.

```sh
npx @dezignerdrugz/ade
```

First Steps Forward was called ADE until recently, so the npm package, the `ade` command and the `~/.ade` folder keep that name for now.

Open the address it prints (`http://127.0.0.1:3100` by default). To install the `ade` command, run `npm install -g @dezignerdrugz/ade`. Options such as `--port`, `--remote` and `ade doctor` are in the [command line reference](docs/cli.md).

## Features

- **Bring your own agent.** FSF drives each agent through its own CLI and uses that CLI's existing sign-in. It never stores provider credentials.
- **Sessions you can review.** Each task keeps its messages, checks and Git diff. Work that was already uncommitted is recorded as a baseline, so it is not mistaken for the agent's.
- **Agent browser.** A headless Chrome per project that the agent drives to run and test your app, shown live next to the conversation. You can take control at any time.
- **Dev servers and processes.** Start, stop and watch the project's dev server from the same place the agent does. Each project also has a terminal, a file editor, skills and workflows.
- **Use it from other devices.** `ade --remote` prints a link for your phone or another computer, and works over Tailscale. [FSF Desktop](#fsf-desktop) pairs with FSF running on other machines.
- **Customize FSF.** Keep a private copy of FSF's own source and change the app with an agent.

## Supported agents

| Agent         | Notes                                                                                                                     |
| ------------- | ------------------------------------------------------------------------------------------------------------------------- |
| OpenAI Codex  | Uses your installed `codex` CLI and its sign-in.                                                                          |
| Claude Code   | Uses your installed `claude` CLI and its sign-in, through the Agent Client Protocol.                                      |
| OpenCode      | Uses your installed `opencode` CLI and its providers.                                                                     |
| Pi            | Uses your installed `pi` CLI.                                                                                             |
| Any ACP agent | Add a local command that speaks the [Agent Client Protocol](https://agentclientprotocol.com) under **Agents & accounts**. |

The agent picker shows which CLIs FSF found and can install or update them. See [Projects and agents](docs/agents.md) and [Safety and current limitations](docs/limitations.md).

## FSF Desktop

FSF Desktop is an Electron app that connects to one or more FSF servers, on this computer or another. Download it from the [Releases](https://github.com/saadiqhorton/first-steps-forward/releases) page: a Linux AppImage and tarball, and a Windows installer. There is no macOS download; you can build one on a Mac, see [Desktop development](docs/desktop.md).

The builds are **not signed**, so your operating system shows a warning the first time you open them. The [desktop README](desktop/README.md) explains how to get past it on each system.

## Documentation

The [docs index](docs/README.md) has guides for using FSF and for working on it: [projects and agents](docs/agents.md), [agent browser](docs/agent-browser.md), [remote access](docs/remote-access.md), [development](docs/development.md), [desktop development](docs/desktop.md) and [releasing](docs/RELEASING.md).

## FAQ

<details>
<summary><strong>Which agents does FSF support?</strong></summary>

Codex, Claude Code, OpenCode and Pi, plus any command that speaks the Agent Client Protocol. Gemini CLI is not offered yet. [Details](docs/agents.md) and [limitations](docs/limitations.md).

</details>

<details>
<summary><strong>Do I need an account, and what does FSF send over the network?</strong></summary>

You do not need an FSF account, and the code contains no telemetry. FSF asks the npm registry for newer versions of itself, and downloads a pinned headless Chrome the first time you open a project's browser. Your agent CLIs talk to their own providers, which FSF does not control. FSF keeps its data in `~/.ade/` and never copies your project files into it.

</details>

<details>
<summary><strong>Which port does it use, and who can connect?</strong></summary>

FSF listens on `127.0.0.1:3100` by default, so only your computer can reach it. `ade --remote` and `--host` open it to other devices, and FSF refuses to listen beyond loopback unless `ADE_TOKEN` is set. FSF Desktop pairs with a remote FSF using a password and a device key, over TLS. See [remote access](docs/remote-access.md) and [pairing](docs/adr/0006-paired-devices.md).

</details>

<details>
<summary><strong>Can an agent overwrite my work?</strong></summary>

FSF records uncommitted work before a task starts and marks those files as yours in the diff. What an agent may do on its own depends on its permission mode, which the agent picker shows. FSF does not turn on a CLI's approval-bypass options for you. Read [Safety and current limitations](docs/limitations.md).

</details>

<details>
<summary><strong>Why does my system warn about FSF Desktop?</strong></summary>

The desktop installers have no publisher certificate and are not notarized, so Windows SmartScreen and macOS Gatekeeper warn on first launch. There is no signing configuration in this repository. The [desktop README](desktop/README.md) shows how to open the app on each system.

</details>

<details>
<summary><strong>How do I report a bug or a security problem?</strong></summary>

Open an issue for bugs and feature requests. Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md).

</details>

## Contributing

Bug reports and pull requests are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) explains how to set up and what to run before you open a pull request. To report a vulnerability privately, see [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE). Third-party components and bundled fonts keep their own licenses; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

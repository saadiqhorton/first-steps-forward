# ADE docs

## Using ADE

Start with the [README](../README.md) to install and run ADE. These pages cover each part in depth.

- [Projects and agents](agents.md): add a project, sign in to Codex, Claude Code, OpenCode or Pi, add your own ACP agent, switch agents mid-task
- [Agent browser](agent-browser.md): the headless Chrome the agent drives, and how to take control
- [Processes and dev servers](processes.md)
- [Skills and session goals](skills-and-goals.md)
- [Remote access and ADE Desktop](remote-access.md): use ADE from your phone or another computer, and pair the desktop app
- [Command line](cli.md): options, commands and environment variables
- [Safety and current limitations](limitations.md)
- [ADE Desktop](../desktop/README.md): install, connect, update

## Developing ADE

Start with [CONTRIBUTING.md](../CONTRIBUTING.md), then the runbooks.

- [Development](development.md): run from source, architecture, checks
- [Desktop development](desktop.md): run, test, build and release the Electron app
- [Releasing](RELEASING.md): npm publish, desktop tags, the AUR package
- [Glossary](glossary.md): the terms the code and the UI use
- [Architecture decisions](adr): why ADE is one Node process, how remote access and pairing work, and more
- [AGENTS.md](../AGENTS.md): rules for coding agents that work in this repository

### Internals

- [Desktop internals](internals/desktop.md): window and views, updates, discovery, pairing, dictation, security
- [Agent harness parity](internals/harness-parity.md): how ADE's agent adapters compare with a reference implementation, and the gaps that remain
- [Product design spec](internals/product-design-spec.md): the original product direction
- [Design system](../design): tokens, foundations and per-component notes

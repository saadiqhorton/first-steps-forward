# Processes and dev servers

**Processes** is a tab in each project's right pane, beside Activity, Diff, Browser
and Terminal, with a live count on the tab. It shows what an agent left running —
today, the project's FSF-managed dev server — from the same records the agent's
`dev_server_*` tools drive. A **Processes** project tab beside Skills opens FSF
itself in every project; the right-pane tab keeps the agent processes.

- **Grouped by conversation.** When an agent starts the dev server, FSF records the
  session that asked for it, so the process sits under that conversation's title.
  A server FSF finds already running (after a restart) shows as started outside a
  conversation.
- **Statuses.** `Running` means the port answered; `Starting…` means launched but not
  listening yet; `Needs checking` means it was running and FSF can no longer confirm
  it; `Stop requested…` covers a stop in flight; `Couldn't stop` carries the reason.
  A process that exits leaves the list on its own.
- **Rows** show a port light, the name, the loopback address and any status word, with
  an icon-only **Open** on live rows. Selecting one expands its address, **Open**,
  **Stop**, a small command/folder line and its output in place. The search field
  matches names, commands and addresses.
- **The output** follows the newest line until you scroll up. The bar then reads
  **Scrolled back** and offers **Follow latest**; **Wrap lines** switches wrapping.
  The newest line carries a brass rule. `GET
/api/processes/:id/output?after=<line>` pages the log, like session logs.
- **Process chips in a conversation** sit under the agent's reply: a command keycap
  and its address. A stopped or failed command starts the process and opens the site
  once the port answers; a running one opens this pane; the address opens the site in
  the Browser tab. `fsf:processes-open` brings the pane forward from anywhere.
- **FSF itself** lives on the **Processes project tab**, beside Skills, in every
  project. **FSF · This app** is the current window; **FSF dev server · Unmanaged** is
  another FSF server on loopback that shares the FSF checkout, when that checkout is
  added, such as one started in a terminal. Both are read-only **Open** links. Detection
  is cached for a few seconds. An installed FSF started from another folder still shows
  **This app**, but cannot find unmanaged FSF servers sharing the checkout.
- **Stop all** asks first, lists what will stop, and reports anything that did not.
  Stopping a server does not stop the agent's turn.
- **Needs checking** is measured, not decorative: a 15-second liveness check probes
  a running process's port, and two misses in a row mark it `unverified` until it
  answers again or you select **Mark as good** (`POST /api/processes/:id/ack`).
- **What is not listed:** projects with only a stopped or never-started dev script
  record show the **Nothing running yet** state. FSF still manages one dev server per
  project, so the pane shows one process per project; agent-started background jobs
  outside FSF's dev-server record are not tracked.

API: `GET /api/projects/:id/processes`, `GET /api/processes/:id`,
`GET /api/processes/:id/output?after=`, `POST /api/processes/:id/ack`,
`POST /api/processes/:id/start|stop`, and
`POST /api/projects/:id/processes/stop-all`. Records live in `~/.fsf/workspace.json`
with the rest of the workspace; output is the same bounded tail the agent's tools see.
The old `/processes` link, and any `/p/<project>/processes` bookmark, open the
project's Conversations with this pane showing.

# Command line

`ade` starts FSF and has a few helper commands. Run it with `npx @dezignerdrugz/ade`, or install it once with `npm install -g @dezignerdrugz/ade`. From a source checkout, use `node bin/ade.mjs` (see [Development](development.md)).

| Command or option      | What it does                                                                                                                    |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `ade`                  | Start FSF and print its address.                                                                                                |
| `ade --port N`, `-p N` | Listen on port N (default 3100; `PORT` also works). `--port 0` picks a free port.                                               |
| `ade --open`           | Open FSF in your default browser once it is listening.                                                                          |
| `ade --remote`         | Print links for your other devices. See [Remote access](remote-access.md).                                                      |
| `ade --host H`         | Listen on address H. Anything other than loopback needs `ADE_TOKEN` set, or FSF refuses to start. Not combined with `--remote`. |
| `ade --stock`          | Run FSF without the changes you kept in Customize FSF.                                                                          |
| `ade doctor`           | Check Node, Git, the agent CLIs, the agent browser and the terminal, one line each. Exits 1 if anything fails.                  |
| `ade browser-setup`    | Install the host packages Chrome needs for the agent browser (Linux).                                                           |
| `ade password [--off]` | Set or remove the password that pairs FSF Desktop.                                                                              |
| `ade --help`, `-h`     | Print the usage.                                                                                                                |

## Environment variables

| Variable                                       | Used for                                                                                                                            |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `PORT`                                         | Port when `--port` is not given.                                                                                                    |
| `ADE_HOST`, `ADE_TOKEN`                        | Listen beyond loopback, and the secret that clients must present. See [Development](development.md#run-from-source).                |
| `ADE_BROWSER_HEADED`, `ADE_BROWSER_EXECUTABLE` | Drive a full Chrome or Chromium for the agent browser instead of the bundled headless shell. See [Agent browser](agent-browser.md). |
| `ADE_BROWSER_SANDBOX=0`                        | Turn off Chrome's own sandbox for the agent browser.                                                                                |

## Data

FSF keeps its data in `~/.ade/`. Your project files are never copied into it.

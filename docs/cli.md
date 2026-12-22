# Command line

`fsf` starts FSF and has a few helper commands. Run it with `npx @dezignerdrugz/first-steps-forward`, or install it once with `npm install -g @dezignerdrugz/first-steps-forward`. From a source checkout, use `node bin/fsf.mjs` (see [Development](development.md)).

| Command or option      | What it does                                                                                                                    |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `fsf`                  | Start FSF and print its address.                                                                                                |
| `fsf --port N`, `-p N` | Listen on port N (default 3100; `PORT` also works). `--port 0` picks a free port.                                               |
| `fsf --open`           | Open FSF in your default browser once it is listening.                                                                          |
| `fsf --remote`         | Print links for your other devices. See [Remote access](remote-access.md).                                                      |
| `fsf --host H`         | Listen on address H. Anything other than loopback needs `FSF_TOKEN` set, or FSF refuses to start. Not combined with `--remote`. |
| `fsf --stock`          | Run FSF without the changes you kept in Customize FSF.                                                                          |
| `fsf doctor`           | Check Node, Git, the agent CLIs, the agent browser and the terminal, one line each. Exits 1 if anything fails.                  |
| `fsf browser-setup`    | Install the host packages Chrome needs for the agent browser (Linux).                                                           |
| `fsf password [--off]` | Set or remove the password that pairs FSF Desktop.                                                                              |
| `fsf service install`, `uninstall`, `status` | Linux only. Run FSF as a user systemd service (`~/.config/systemd/user/fsf.service`), with no root. Install prints the `loginctl enable-linger` command to keep it running after logout; it does not run it. |
| `fsf --help`, `-h`     | Print the usage.                                                                                                                |

## Environment variables

| Variable                                       | Used for                                                                                                                            |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `PORT`                                         | Port when `--port` is not given.                                                                                                    |
| `FSF_HOST`, `FSF_TOKEN`                        | Listen beyond loopback, and the secret that clients must present. See [Development](development.md#run-from-source).                |
| `FSF_BROWSER_HEADED`, `FSF_BROWSER_EXECUTABLE` | Drive a full Chrome or Chromium for the agent browser instead of the bundled headless shell. See [Agent browser](agent-browser.md). |
| `FSF_BROWSER_SANDBOX=0`                        | Turn off Chrome's own sandbox for the agent browser.                                                                                |

## Data

FSF keeps its data in `~/.fsf/`. Your project files are never copied into it.

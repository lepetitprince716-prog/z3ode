# z3ode

A Mac window for the coding agents on your computer. The app it builds is called Herdr Desktop. Its interface is in Chinese. It talks to each CLI over its own structured protocol, so no terminal is shown.

| Agent | Protocol |
| --- | --- |
| Claude Code | Claude Agent SDK |
| Codex | `codex app-server` |
| Antigravity, Grok, Kimi, OpenCode, Devin | Agent Client Protocol |

Agents that already run inside Herdr appear in the same list. Their messages and answers go through Herdr, because a second process on the same session would corrupt it.

## Chief

A panel on the right (⌘J) holds a conversation with a cheap model that keeps the books: it recommends a worker, relays, watches and chats, and cannot touch files. It has three ways of working.

- Secretary: it proposes a worker, model and effort for each job, and nothing starts until the user presses the button.
- Forward: words go straight to a worker, without the chief.
- Manager: a strong model splits the goal, dispatches, reads the results and sends the next step.

The chief never retypes a request. It names messages by number, and the server puts the user's own text and pictures into the worker's prompt. A part it picks out must be a literal quotation, and anything it adds as manager is marked as its own.

Claude Code, Codex, Antigravity and Grok work in Herdr: one workspace for each project and one tab for each task, so they go on when the app quits and can be reached from a terminal. The other agents run inside the app. A question an agent asks before it starts, such as whether to trust a folder, appears on the task.

Recommendations come from `server/chief/models.json`, which holds benchmark scores, prices and sources. `checked` is the date it was last compared with them; update it by hand.

Only Claude Code and Codex can be the chief. They can be held to web search and the chief's own tools; the others edit files without asking.

The panel lists this Mac's sessions. Other machines appear when `devices.json` in the app's folder names a command that reports them:

```json
{ "command": ["/path/to/status-command", "--json"], "names": { "a": "Tower" } }
```

The command prints `{"boxes": {"a": {"state": "ok", "gpu_pct": 96, "holders": [{"title": "…", "who": "…", "until": null}], "queue": []}}}`. `state` is `ok`, `asleep` or anything else for unreachable.

## Dictation

Claude Code, Antigravity and Grok take dictation only in their terminal interface. The server runs that interface out of sight in an empty folder of its own and reads the prompt line back. The other agents, and Chinese with Claude Code, whose dictation does not know the language, use the transcriber built into macOS.

## Build

You need macOS on Apple silicon, Xcode's command line tools, [Bun](https://bun.sh), [pnpm](https://pnpm.io) and at least one of the agents above, signed in. [Herdr](https://herdr.dev) is needed for the chief to dispatch work.

```sh
./build.sh build
```

`HERDR_DESKTOP_ICON` names an `.icns` file for the app; images are not kept in this repository. `HERDR_DESKTOP_IDENTITY` names a signing identity. Without one, macOS asks for the microphone again after every build. `HERDR_DESKTOP_BUNDLE_ID` replaces the bundle identifier.

## Where things are

- `server/`: one adapter per protocol, `hub.ts` for sessions, `herdr.ts` for Herdr's socket and CLI. It listens on loopback with a random token and leaves one minute after the window is gone and nothing is running.
- `server/chief/`: the chief's instructions and tools, the relay, the model table and the Herdr hosting.
- `web/`: the interface.
- `mac/`: the window, notifications, files dropped from other apps and on-device dictation.
- `~/Library/Application Support/Herdr Desktop`: remembered models, session folders and handoff notes.

## License

[GNU Affero General Public License, version 3 only](LICENSE). Anyone who changes this program and lets others use it, over a network included, must offer them the source of the changed version under the same licence.

Additional permission under section 7: you may combine this program with the Claude Agent SDK and the agents it talks to, and convey the result. Their own terms still apply to them. This permission does not extend to other parts of the program.

Parts copied from other projects are listed in [THIRD_PARTY.md](THIRD_PARTY.md). z3ode is not affiliated with Herdr or with the makers of the agents; it calls Herdr as a separate program and contains none of its code.

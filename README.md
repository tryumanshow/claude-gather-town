# Claude Gather Town

A desktop app that shows a Claude coding agent at work as characters in a small isometric office. You give the lead agent a task on a folder you pick; every character on the map is a real agent of that run (the lead, and each subagent it starts), and where it walks shows what it is doing: reading in the Research Lab, editing in the Code Workshop, running commands in the Tool Forge, waiting for your permission in the Message Center.

Nothing on screen is simulated. The picture is a projection of the run's recorded event log, so a restart or a replay shows exactly what happened.

## What a run does

- **Read run**: the agent may read and search the folder. It cannot edit files or run commands.
- **Write run**: the agent works in its own git worktree on a `gather/<run>` branch. Edits inside it are allowed; commands, network access and reads outside the folder ask you first. When the run ends you **merge** the branch into your checkout or **discard** it. A merge conflict or a rejecting pre-commit hook keeps the worktree so you can resolve it.
- Each run has a budget (turns, cost, time). Cancel stops it at once.

## Requirements

- macOS, Windows or Linux. Write runs need `git` on PATH and a folder that is a git repository.
- Model credentials, one of: an Anthropic API key, Amazon Bedrock, or Google Vertex AI. They are stored encrypted with the OS keychain (Electron `safeStorage`). Claude.ai subscription login is not supported.
- No separate Node.js or Claude Code install: the app ships Claude Code for its platform.
- Each run picks a model in the command bar: Fable 5.2 (the default), Opus 5.5, Sonnet 5.5 or Haiku 5.5. Every one is checked against the bundled Claude Code in the real-API tests.

## Develop

Needs Node.js 24.

```bash
npm ci
npm start            # build and launch the desktop app
npm test             # unit tests, every package
npm run test:e2e     # launch the real app (recorded agent, no API key) and drive it through the UI
npm run lint:deps    # core layering rules
npm run dist         # installers into packages/desktop/release (unsigned without signing credentials)
```

To release, set the version in `packages/desktop/package.json` and push the tag `v<version>`; CI builds installers for every OS into a draft GitHub release. Builds are signed and notarized only once the signing secrets listed in `.github/workflows/release.yml` are added.

| Package | What it is |
|---|---|
| `packages/protocol` | Commands, events and the renderer API as zod schemas. The only contract between processes. |
| `packages/core` | Run lifecycle, permission policy, event store, git worktrees, Claude Agent SDK adapter. No Electron. |
| `packages/desktop` | Electron main process, preload, agent host and terminal host. |
| `packages/client` | The renderer: React panels and the Phaser map, both drawn from the event log. |

How the pieces fit and which rules they keep: [ARCHITECTURE.md](./ARCHITECTURE.md).

## License

MIT

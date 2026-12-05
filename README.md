# Claude Gather Town

A desktop app that shows a Claude coding agent at work as a team in an isometric office. You give the lead a task on a folder you pick. Every character that moves is a real agent of that run, the lead or a subagent it starts, and where it walks shows what it is doing.

Nothing on screen is simulated. The map and the panels are a projection of the run's recorded event log, so a restart or a replay shows exactly what happened.

![A real run: the lead hands work to Alex and Riley, who edit and test a small TypeScript project while the task board fills in](docs/media/demo.gif)

The clip above is a real run on Claude Haiku 5.5, sped up 3×.

| The office during a run | Read-only IDE view | Replaying a past run |
|---|---|---|
| ![Agents in their rooms, speech bubbles, team cards and the task board](docs/media/office.png) | ![The file the agents changed, in the run's worktree](docs/media/ide.png) | ![A past run replayed at 3×](docs/media/replay.png) |

## The office

- **Research Lab**: agents reading or searching files.
- **Code Workshop**: agents editing files.
- **Tool Forge**: agents running commands.
- **Planning Room**: the lead handing out work; a new subagent gets its brief here before it starts.
- **Your Desk**: agents waiting for your permission or your answer come here, and the lead brings its reply when you message it.
- **Team Desks**: the 13 teammates who are not on the current run sit here, dimmed.
- **You**: your own character, walked with the arrow keys or WASD.

Effects follow real events: an agent arriving, changing state, finishing or leaving; the tool it uses; speech bubbles; mail when work is handed out and when a report comes back. Around the office is an office floor by default, or a night garden, or a picture you upload (Map menu).

## Running work

- **Read-only run**: the agent may read and search the folder. It cannot edit files or run commands.
- **Write run**: the agent works in its own git worktree on a `gather/<run>` branch. Edits inside it are allowed; commands, network access and reads outside the folder ask you first. When the run ends you **merge** the branch into your checkout or **discard** it. A merge conflict or a rejecting pre-commit hook keeps the worktree so you can resolve it.
- **Model**: Fable 5.2 (the default), Opus 5.5, Sonnet 5.5 or Haiku 5.5, per run.
- **How the work is split**: Lead decides, Single (no subagents), Subagents ×N in parallel, or Team. The same from the prompt: `/single …`, `/subagent --parallel 3 …`, `/team --size 2 --roles frontend,qa …`. Quick actions start common work: Team Feature, Debug, Explore, Code Review, Refactor.
- **Conversations**: a new prompt in the same folder continues the previous conversation; **New session** starts over.
- **During a run**: what you type goes to the lead as a message. The lead's questions open a dialog; permission requests ask you with Y / N.
- **Budget**: each run has a turn, cost and time limit; Cancel stops it at once.

## The side panel and the screen

- Team cards: each agent's role, what it is doing and its latest step.
- Task board: the agents' own task list as To do, Doing and Done.
- The run log, turn and cost meters, and the files the run changed or read.
- **IDE** view: a file tree, tabs and read-only highlighted code. With Follow agents on, files the agents touch open by themselves.
- **Past runs**: open any earlier run and replay it at 0.5× to 3×.
- A terminal in the workspace, a resizable and collapsible panel, and help with H or ?.

## Folders

- **Open folder…** in the workspace menu picks a folder in the OS dialog. Runs, the terminal and the file viewer only reach folders picked this way.
- **New project folder…** makes a git repository with a first commit, ready for write runs.
- The last ten picked folders can be reopened from the same menu.

## Requirements

- macOS, Windows or Linux. Write runs need `git` on PATH and a folder that is a git repository.
- Model credentials, one of: an Anthropic API key, Amazon Bedrock, or Google Vertex AI. They are stored encrypted with the OS keychain (Electron `safeStorage`) and can be changed later with ⚙️. Claude.ai subscription login is not supported.
- No separate Node.js or Claude Code install: the app ships Claude Code for its platform.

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

With `ANTHROPIC_API_KEY` set, `packages/core/src/__tests__/sdk.smoke.test.ts` and `packages/desktop/e2e/live.spec.ts` run against the real API (a few cents each). `GATHER_MODEL=<model id>` sets the model when a run does not pick one.

To release, set the version in `packages/desktop/package.json` and push the tag `v<version>`; CI builds installers for every OS into a draft GitHub release. Builds are signed and notarized only once the signing secrets listed in `.github/workflows/release.yml` are added.

| Package | What it is |
|---|---|
| `packages/protocol` | Commands, events, the team roster and the renderer API as zod schemas. The only contract between processes. |
| `packages/core` | Run lifecycle, permission policy, work splits, event store, git worktrees, Claude Agent SDK adapter. No Electron. |
| `packages/desktop` | Electron main process, preload, agent host, terminal host, folder registry and file viewer access. |
| `packages/client` | The renderer: React panels and the Phaser map, both drawn from the event log. |

How the pieces fit and which rules they keep: [ARCHITECTURE.md](./ARCHITECTURE.md).

## License

MIT

# Architecture

How Claude Gather Town is put together, and the rules a change must keep. Each rule names the test that holds it.

## Processes

```
+-------------------- Electron main (Node) ---------------------+
| CommandHandler -> RunService -> SqliteEventStore (events.db)  |
|                       |  \-> GitWorkspaces (worktrees)        |
|                       |                                       |
|   SecretStore (safeStorage)   IPC handlers (sender checked)   |
+-----------+-------------------------+-------------+-----------+
            | postMessage             | IPC         | postMessage
  +---------v---------+    +----------v---------+  +v-----------+
  | agent host        |    | renderer           |  | PTY host   |
  | utilityProcess,   |    | sandboxed, no Node |  | node-pty   |
  | one per run       |    | window.gather only |  +------------+
  | Claude Agent SDK  |    +--------------------+
  |  -> Claude Code   |
  |     CLI (child)   |
  +-------------------+
```

- **Main** owns all state: the event store, the run service, credentials and both hosts. It opens no network port.
- **Agent host**: one `utilityProcess` per run. It runs the Claude Agent SDK, which starts Claude Code as a child process: a native binary from the SDK's package for the platform. A crash or hang kills that run only; main stops a host that ignores cancel after 3 s.
- **Renderer**: sandboxed, `contextIsolation`, no Node. It sees only `window.gather` from the preload. The CSP is `script-src 'self'` with `connect-src 'none'`.
- **PTY host**: the user's terminal panel, isolated from main so a native crash does not take the app down.

## Data flow

1. The renderer sends a **command** (`start_run`, `cancel_run`, `answer_permission`, `merge_run`, `sync_events`, `list_runs`) with a `commandId`. Main validates it against the protocol schema.
2. `RunService` turns what happens into **events** and appends them to the store with a per-run `seq`: `run_started`, `agent_message`, `tool_used`, `tool_result`, `subagent_spawned`, `subagent_completed`, `permission_requested`, `permission_decided`, `usage_updated`, `workspace_resolved`, `run_completed`, `run_failed`.
3. Every appended event is pushed to the renderer. The renderer folds events into `WorldState` (`reduce`), then derives the map from it (`sceneModel`). Both are pure functions. The Phaser scene only animates the difference between what it shows and the model.
4. On start the renderer subscribes first, then loads past runs with `list_runs` and `sync_events`. A gap in `seq` triggers a resync of that run.

## Rules

| Rule | Held by |
|---|---|
| The event log is the only source of truth. The screen is a projection; a restart rebuilds it from the store. | `world.test.ts` (projection and snapshot), `store.test.ts`, e2e "a read run completes ... and survives a restart" |
| Every tool call passes the permission policy in a `PreToolUse` hook before it runs. A user denial or a timeout is recorded as an event. | `permissionPolicy.test.ts`, `sdkAdapter.test.ts`, e2e permission dialog |
| A run gets only the tools the app can show and gate (`RUN_TOOLS`, an allowlist): file tools, `Grep`, `Glob`, `Bash`, web tools and subagent tools. Each Claude Code release adds session tools (cron, monitors, cross-session messages, worktree switches) that must not reach a run, and native builds drop `Grep` and `Glob` unless asked. Tools that change nothing pass without asking: subagent tools (`Agent`, `Task`, `TaskOutput`, `TaskStop`), `TodoWrite` and `ToolSearch`. | `permissionPolicy.test.ts`, `sdk.smoke.test.ts` (Grep) |
| A run ends at a result only when every message the user sent has had its reply (tracked by message id) and no subagent is still working; a background subagent ends with its task notification, not with its call returning. | `sdkAdapter.test.ts`, `sdk.smoke.test.ts` (message), e2e `live.spec.ts` on Haiku and Fable |
| An API error (an unknown model, a rejected request) fails the run, although the SDK reports it as a `success` result. | `sdkAdapter.test.ts` |
| A run's model is one of the protocol's `Model` list; main rejects any other value. `run_started` records it. Each listed model must run on the bundled Claude Code. | `protocol.test.ts`, `runService.test.ts`, `sdk.smoke.test.ts` (each model) |
| The lead's questions (AskUserQuestion) go to the user; the answer fills the tool's input in the `PreToolUse` hook. Skipping, a timeout or the run ending denies the call with a note to carry on. A question or permission request is open before it is announced, so an immediate answer counts. | `runService.test.ts`, `sdk.smoke.test.ts` (question), e2e controls |
| A run's split is a protocol `Strategy`: `single` takes the delegation tools away; `subagents` and `team` instruct the lead. The 13 teammates (`TEAM` in protocol) are offered to Claude Code as subagents, so the subagent type the lead picks is the persona the map draws. | `strategy.test.ts`, `slash.test.ts`, `sdk.smoke.test.ts` (team run), e2e controls |
| When a write run ends, git's list of what it changed (committed or not, new files and renames included) is recorded as `files_changed`, so files written by shell commands are listed too. | `gitWorkspaces.test.ts`, `runService.test.ts`, e2e `live.spec.ts` |
| Tool summaries show paths inside the workspace relative to it; the policy still sees the absolute path. | `toolSummary.test.ts`, `sdkAdapter.test.ts` |
| A subagent's tool calls, and the permission prompts its hook calls raise, are attributed to that subagent. Every spawn ends with `subagent_completed`, failed attempts included, so no character outlives its agent. | `sdkAdapter.test.ts`, `sdk.smoke.test.ts`, e2e `live.spec.ts` |
| Read runs cannot change anything; write runs change only their worktree until the user merges. | `permissionPolicy.test.ts`, `gitWorkspaces.test.ts` |
| A run and the terminal may only target a folder the user picked in the OS dialog. Main checks the path, never trusting the renderer. | e2e "a run can only target a workspace the user picked", "the terminal refuses a folder the user did not pick" |
| Folders picked in the OS dialog are remembered (`workspaces.json`, ten at most) and can be reopened from the menu; the renderer cannot add one. The file viewer lists and reads only inside picked folders and the runs' worktrees, refuses binary files and files over 1 MB, and hides `.git`. A new project folder is made a git repository with one empty commit. | `workspaceRegistry.test.ts`, `workspaceFiles.test.ts`, e2e workspace |
| Around the office is a drawn theme, an office floor by default or a night garden, chosen in the Map menu and remembered. An uploaded map picture (shrunk to 2048 px, kept in the renderer's IndexedDB) replaces either theme behind the office; the office and its rooms stay drawn on top, since agent positions come from them. | `background.test.ts`, e2e workspace |
| The app opens no network port: no HTTP or WebSocket server. (Chromium's `--remote-debugging-port` switch is not blocked; anyone who can launch the app with it can already run code as the user.) | e2e "the app opens no network port", "the agent host opens no port while a run is going" |
| The agent sees no user configuration: `settingSources: []`, a private `CLAUDE_CONFIG_DIR`, and from the user's environment only `PATH`, `HOME`, `TMPDIR`, `LANG` (plus the AWS variables a Bedrock login needs; Vertex uses the gcloud credentials under `HOME`). An OAuth token is never passed. | `sdkAdapter.test.ts` (`buildRuntimeEnv`) |
| Credentials are encrypted at rest with the OS keychain and never sent to the renderer. | `secretStore.test.ts`, e2e "first run asks for credentials ... stores them encrypted" |
| Characters that move and talk are real agents only: the lead and the subagents it starts. Teammates no agent is using sit idle at their desks, dimmed and unnamed, as decoration; an agent takes over its persona's character. Personas (`client/src/world/personas.ts`) decide looks and desks, not behaviour. | `world.test.ts` (idle team, one character per persona) |
| The office has only rooms agents use: each activity's room (`ZONE_FOR_ACTIVITY`), the team desks, and the user's desk, where agents waiting for permission go. Agents stand at each room's spots, clear of its furniture. The user's own character walks with the arrow keys or WASD. | `world.test.ts` (`zoneSlot`), `player.test.ts` |
| A past run can be opened from the run bar and replayed at 0.5 to 3 times speed: the renderer projects that run's events up to the replay position (long waits shortened to 2 s), so a replay is the same projection as live. | `replay.test.ts`, e2e controls (past run) |
| The whole office is always in view, drawn in isometric 2.5D from the same scene model. While a run is going, the agent that acted last is marked. | `world.test.ts` (focus) |
| `core` has no Electron dependency; domain code depends on nothing outside it. | `npm run lint:deps` (dependency-cruiser) |

## Packaging

`electron-builder.yml` in `packages/desktop`:

- The SDK's platform package (the Claude Code binary, about 400 MB) and node-pty are unpacked from `app.asar`, because binaries must be real files to execute. The agent host points the SDK at the unpacked binary. The packaged macOS app is about 680 MB, most of it Claude Code.
- Claude Code must be new enough for the models users pick: Fable 5.2 needs 2.1.290 or newer. CI runs the real-API smoke on Fable 5.2 after merges to `main`, so an SDK that falls behind fails there.
- Fuses: `onlyLoadAppFromAsar`, embedded asar integrity, cookie encryption on; `runAsNode`, `NODE_OPTIONS` and `--inspect` off. Nothing runs the app's binary as Node, so no other process can run JavaScript as this app.
- `grantFileProtocolExtraPrivileges` stays on because the renderer is ES modules loaded from `file://`. Serving it from a custom `app://` protocol would let this go off.
- CI builds an unpacked app on macOS, Windows and Linux and checks that the Claude Code binary inside it runs.
- Releases: pushing a tag `v<version>` runs `.github/workflows/release.yml`, which builds installers on every OS and attaches them to a draft GitHub release. Signing and notarization switch on by themselves once the certificate and Apple secrets listed in that workflow exist; until then the installers are unsigned.
- Real-API tests run in CI after merges to `main`, using the `ANTHROPIC_API_KEY` repository secret.

## Not built yet

- End-to-end runs are tested on macOS only. Windows and Linux are packaged in CI but not run.
- Signing certificates. The release workflow is ready for them, but unsigned macOS builds are blocked by Gatekeeper for most users.
- Auto-update. It needs signed builds first (Squirrel.Mac requires them).
- Crash reporting. It needs an endpoint and must be opt-in.

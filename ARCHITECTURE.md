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
- **Agent host**: one `utilityProcess` per run. It runs the Claude Agent SDK, which starts the Claude Code CLI as a child process using the app's own Electron binary with `ELECTRON_RUN_AS_NODE`. A crash or hang kills that run only; main stops a host that ignores cancel after 3 s.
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
| Tools that change nothing pass without asking: starting or stopping a subagent (`Agent`, `Task`, `TaskOutput`, `TaskStop`), the agent's plan (`TodoWrite`) and tool-schema loading (`ToolSearch`). Tools the app cannot host are hidden from the model: `AskUserQuestion`, `EnterPlanMode`, `ExitPlanMode`, `Skill`, and `EnterWorktree`, which would leave the run's own worktree. | `permissionPolicy.test.ts`, `sdk.smoke.test.ts` |
| A subagent's tool calls, and the permission prompts its hook calls raise, are attributed to that subagent. Every spawn ends with `subagent_completed`, failed attempts included, so no character outlives its agent. | `sdkAdapter.test.ts`, `sdk.smoke.test.ts`, e2e `live.spec.ts` |
| Read runs cannot change anything; write runs change only their worktree until the user merges. | `permissionPolicy.test.ts`, `gitWorkspaces.test.ts` |
| A run and the terminal may only target a folder the user picked in the OS dialog. Main checks the path, never trusting the renderer. | e2e "a run can only target a workspace the user picked", "the terminal refuses a folder the user did not pick" |
| The app opens no network port: no HTTP or WebSocket server. (Chromium's `--remote-debugging-port` switch is not blocked; anyone who can launch the app with it can already run code as the user.) | e2e "the app opens no network port", "the agent host opens no port while a run is going" |
| The agent sees no user configuration: `settingSources: []`, a private `CLAUDE_CONFIG_DIR`, and from the user's environment only `PATH`, `HOME`, `TMPDIR`, `LANG` (plus the AWS variables a Bedrock login needs; Vertex uses the gcloud credentials under `HOME`). An OAuth token is never passed. | `sdkAdapter.test.ts` (`buildRuntimeEnv`) |
| Credentials are encrypted at rest with the OS keychain and never sent to the renderer. | `secretStore.test.ts`, e2e "first run asks for credentials ... stores them encrypted" |
| Characters are real agents only: the lead and the subagents it starts. Personas (`client/src/world/personas.ts`) decide looks and desks, not behaviour. | `world.test.ts` |
| While a run is going, the camera follows the agent that acted last. Walking the player takes the camera back until another agent acts; when the run ends it returns to the player. | `world.test.ts` (focus) |
| `core` has no Electron dependency; domain code depends on nothing outside it. | `npm run lint:deps` (dependency-cruiser) |

## Packaging

`electron-builder.yml` in `packages/desktop`:

- The Claude Agent SDK and node-pty are unpacked from `app.asar`, because the CLI, its ripgrep binary and node-pty's helpers must be real files to execute. The agent host points the SDK at the unpacked `cli.js`.
- Fuses: `onlyLoadAppFromAsar`, embedded asar integrity, cookie encryption on; `NODE_OPTIONS` and `--inspect` off.
- `runAsNode` stays **on** because the CLI runs on the app's binary. This is an accepted risk: any local process can run JavaScript as this app (and so reach its keychain entry), but a process that can already run as the user has other ways to do harm. Revisit once the app is signed: shipping a separately signed Node binary for the CLI (about 100 MB more) would let this fuse go off.
- `grantFileProtocolExtraPrivileges` stays on because the renderer is ES modules loaded from `file://`. Serving it from a custom `app://` protocol would let this go off.
- CI builds an unpacked app on macOS, Windows and Linux and checks that the packaged binary can run the CLI.
- Releases: pushing a tag `v<version>` runs `.github/workflows/release.yml`, which builds installers on every OS and attaches them to a draft GitHub release. Signing and notarization switch on by themselves once the certificate and Apple secrets listed in that workflow exist; until then the installers are unsigned.
- Real-API tests run in CI after merges to `main`, using the `ANTHROPIC_API_KEY` repository secret.

## Not built yet

- End-to-end runs are tested on macOS only. Windows and Linux are packaged in CI but not run.
- Signing certificates. The release workflow is ready for them, but unsigned macOS builds are blocked by Gatekeeper for most users.
- Auto-update. It needs signed builds first (Squirrel.Mac requires them).
- Crash reporting. It needs an endpoint and must be opt-in.
- Workspaces picked in the OS dialog are not remembered across restarts.

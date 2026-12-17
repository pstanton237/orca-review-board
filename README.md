# Review Board for Orca

> English fork of [ahang008/orca-review-board](https://github.com/ahang008/orca-review-board) (v0.1.0, commit `8b6d07cb`). UI strings, manifest and README are translated to English; behavior is unchanged.

When you run 5 to 10 agent conversations and orchestrated child tasks in Orca at once, the native "done" state is a single green check: one glance clears the unread mark, or you switch workspaces and forget which replies you have not checked.

**Review Board** is a local-only Orca plugin that adds a persistent "Needs review" state in the right sidebar and status bar, collecting the conversations that need your decision or sign-off.

## Features

1. **Three states; opening a card does not clear it**
   - **In progress**: running, or waiting for downstream child tasks to finish.
   - **Needs review**: entered when the assistant finishes replying, or is blocked on a permission or decision (pinned in red as "Needs decision"). The card stays until you reply or click "Mark done", no matter how often you open it or restart Orca.
   - **Done**: archived after "Mark done" into a separate collapsible Done section, where you can move cards back to review. The plugin settings can hide it.
2. **Understands Orca multi-level orchestration: whoever delegated reviews**
   - Parses `orca_session_id:`, `bot:`, `run:`, `structworker_`, `dispatch:` and `agent launch` delegation.
   - Child sessions dispatched by a bot or coordinator, which report back upstream, are reviewed by that upstream coordinator instead of filling your queue.
   - A coordinator with active child tasks (propagated across multiple levels) stays "In progress (waiting on N child tasks)" and enters "Needs review" once all children finish and it posts its final summary.
   - If you asked a question directly in a long-running session and another agent sends a message mid-turn, your direct question is kept.
3. **Jump straight there, or read and reply in the sidebar**
   - "Go to chat" jumps to the conversation tab in its workspace, or to the bot's Home Chat.
   - "Full text" expands the full Markdown reply in the sidebar; "Reply" sends a follow-up and switches the card back to "In progress".
   - The status bar shows review and in-progress counts. Click it or press `Cmd+Option+R` (`Ctrl+Alt+R` on Windows/Linux) to toggle the board.

## Install

Requires Orca `>= 1.4.248`. No `npx` or build step; Orca compiles plugins itself.

```bash
orca plugin install <path-to-this-folder>
```

Orca prints the requested permissions and a command with `--approve <fingerprint>`; check the list and run that command.

## Permissions and privacy

Runs entirely locally: no external network requests, no third-party APIs, no conversation upload. It only calls the local `orca` CLI. Requested capabilities:

- `storage:own`: persist each conversation's review state in the plugin's own storage.
- `settings:own`: read and write the plugin's settings.
- `agent:read`: listen for agent status changes.
- `workspace:read` / `workspace:write`: list workspaces and switch to one on "Go to chat".
- `notifications:show`: optional desktop notifications (off by default).

## Settings

- **Default workspace scope**: all workspaces, or follow the current workspace.
- **Show the "Done" section**: on by default; shows a collapsible Done list at the bottom.
- **Show the assistant's last reply preview**: preview the reply on "Needs review" cards.
- **Desktop notification when review is ready**: off by default.
- **Ignored workspace names**: comma-separated workspace names to skip.

## Development

```bash
orca plugin validate . --json
orca plugin test . --json
orca plugin check . --json
```

`.orca-en/translate.py` is the one-off script that produced the English strings.

## License

[MIT](./LICENSE)

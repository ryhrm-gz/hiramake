<p align="center">
  <img src="packages/design/app-icons/AppIcon.png" alt="hiramake" width="120" height="120" />
</p>

<h1 align="center">hiramake</h1>

<p align="center">
  A macOS menu bar app for running coding agents in Git worktrees.
</p>

<p align="center">
  English | <a href="README.ja.md">日本語</a>
</p>

## Features

- **Worktree-isolated threads** — Run Claude Code, Antigravity, and Grok side by side across repositories, each in its own Git worktree.
- **Integrated workspace** — Chat, diffs, files, pull requests, and terminals in a native macOS window.
- **Projects** — Coordinate multiple threads toward a shared goal with a lead agent, shared notes, and approval cards.
- **CLI & MCP (`hrmk`)** — Manage repositories, worktrees, and threads from the terminal or from other apps via `hrmk mcp`.
- **iPhone companion (`apps/ios`)** — Pair with your Mac over TLS to check on and reply to threads from your phone.

## Requirements

- macOS 26.0+
- At least one supported agent CLI (Claude Code, Antigravity, or Grok)

## Getting Started

```sh
bun install
bun run dev
```

To build and launch `apps/macos/dist/hiramake.app`:

```sh
bun run build
bun run start
```

## License

[MIT](LICENSE)

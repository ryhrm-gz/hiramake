<p align="center">
  <img src="packages/design/app-icons/AppIcon.png" alt="hiramake" width="120" height="120" />
</p>

<h1 align="center">hiramake</h1>

<p align="center">
  Git ワークツリーでコーディングエージェントを動かす macOS メニューバーアプリ。
</p>

<p align="center">
  <a href="README.md">English</a> | 日本語
</p>

## 主な機能

- **ワークツリーごとのスレッド** — Claude Code・Antigravity・Grok を、リポジトリ横断でそれぞれの Git ワークツリー上で並列実行できます。
- **一体型のワークスペース** — チャット、差分、ファイル、プルリクエスト、ターミナルをネイティブな macOS ウィンドウにまとめています。
- **プロジェクト** — リードエージェント、共有メモ、承認カードを使って、複数のスレッドを 1 つの目標に向けて進められます。
- **CLI と MCP（`hrmk`）** — ターミナルや他のアプリの MCP クライアント（`hrmk mcp`）からリポジトリ・ワークツリー・スレッドを操作できます。
- **iPhone アプリ（`apps/ios`）** — Mac と TLS でペアリングし、外出先からスレッドの確認や返信ができます。

## 動作要件

- macOS 26.0 以降
- 対応するエージェント CLI のいずれか（Claude Code / Antigravity / Grok）

## はじめ方

```sh
bun install
bun run dev
```

アプリ（`apps/macos/dist/hiramake.app`）をビルドして起動する場合:

```sh
bun run build
bun run start
```

## ライセンス

[MIT](LICENSE)

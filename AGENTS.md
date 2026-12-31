# hiramake

- `apps/server`: Bun のサーバー。エージェント・git・ターミナルを動かし、UI も配信する。`src/` は領域ごとに分ける。
  - `main.ts`（起動と Layer の組み立て）と `ManagedStart.ts`（アプリの子としての起動）だけを直下に置く。
  - `http/`: ルート、トークンの検査、ログイン、UI の配信、エージェントに渡す MCP のツール（`McpHttp.ts`）。`store/`: DB、イベントログ、添付、artifact。
  - `artifacts/`: エージェントが返信の中に見せるページ（artifact）の組み立て、ページで使える自前のグラフ（`chart.js`）、見せる前の試し描き。
  - `projects/`: プロジェクト（下の「言葉」）。何を自動で進めるかの決まり（`projectRules.ts`）、それを実行する `ProjectRunner`、エージェントに渡す指示と文。ツールは `http/ProjectTools.ts` にある。
  - `repositories/`: リポジトリとワークツリー。`git/`: git の操作。`providers/`: スレッドと各エージェントのアダプター。
  - `host/`: このマシンでの操作（ターミナル、フォルダの選択、外部アプリ）と、プロセスごとの CPU とメモリの計測。
  - `mobile/`: iPhone のアプリのための別ポート（TLS）、ペアリングとデバイスごとのトークン、Apple のプッシュ通知。
  - `cli/`: `hrmk` からの操作。呼び出し元ごとのトークン（`CliAccess`）、できることと断ること（`CliService`）、エージェントに `hrmk` を知らせる文（`agentInstructions.ts`）、ほかのアプリの MCP の設定への追加（`McpConnections.ts`）。
- `apps/cli`: スレッドのエージェントとターミナルが使うコマンド `hrmk`。ほかのアプリのエージェントには、`hrmk mcp` が MCP のツールとして同じ API を見せる。先に `apps/cli/AGENTS.md` を読む。
- `apps/web`: web で書いた部分。メニューバーアプリのウィンドウ（WKWebView）で開くページで、チャット・差分・ファイル・ターミナルを描く。開発でも同じで、ブラウザーでは開けない（サーバーとの接続とトークンの決まりは `apps/web/AGENTS.md`）。
- `apps/macos`: Swift のメニューバーアプリ。サーバーを子として起動・終了し、UI を自分のウィンドウ（`Window/`）で開く。サイドバーとツールバー（タブとボタン）はネイティブで、その状態はページが持つ。設定画面は SwiftUI で作ってある（`Settings/`。設定を足すときは先に `apps/macos/AGENTS.md` を読む）。アプリ全体の CPU とメモリを見るウィンドウは `Resources/`。初回だけ出る画面は `Onboarding/`。macOS 専用の画面のない部分（サーバー起動・タブやペインの配置計算など）は `HiramakeMac` に置き、テストは `HiramakeMacTests` に書く。
- `apps/ios`: iPhone のアプリ（SwiftUI）。自宅の Mac の hiramake とペアリングし、Mac のアプリと同じ操作をする。チャット・差分・ファイル・ターミナルは Mac と同じページを開き、共通の画面のない部分は `packages/swift` の `HiramakeCore` を使う。先に `apps/ios/AGENTS.md` を読む。
- `packages/protocol`: サーバーとクライアントが共有する API とイベント。`window.ts` は、ページとアプリのウィンドウの間のやりとり（型と `WindowBridge` の定数）。`cli.ts` は、`hrmk` とサーバーの間の API。`artifact.ts` は、エージェントが返信の中に見せるページ（artifact）の決まり。
- `packages/i18n`: アプリ全体（macOS・iOS・web・server）の文言カタログとコード生成。文言は `locales/<lang>/{common,swift,web,server}.json`、エージェントに送る組み込みのプロンプトは `locales/<lang>/prompts/*.md` に置き、変更・言語追加時は `bun run i18n` で TypeScript カタログと `packages/swift/Sources/HiramakeCore` の `Strings.swift`・`BuiltInPrompts.swift` を再生成する（詳細は `packages/i18n/README.md`）。
- `packages/design`: web・server・macOS・iOS で共有する見た目とアセット。Flexoki テーマ（`theme.css`）、自前 SVG アイコン（`icons/`）、プロバイダロゴ（`logos/`）、アプリアイコン（`app-icons/`）、Swift 向けの生成ヘルパー（`src/`）。
- `packages/swift`: macOS・iOS 共通の Swift パッケージ（`HiramakeCore`）。API クライアント・ウィンドウ枠の状態（`WindowFrame`）・WKWebView ブリッジ（`PageBridge`）・設定ストア・文言など画面のない共通部分と、その Swift テストおよび `packages/protocol` との整合テスト（`test/`）。

`bun run dev` はソースから動かすメニューバーアプリ（`apps/macos/dev.ts`。データとポートは本番のアプリとは別で、UI とサーバーの変更は自動で反映され、Swift の変更だけは起動し直す）、`bun run build` は `apps/macos/dist/hiramake.app`、`bun run start` はそのアプリの起動。テストは `bun run test` と `bun run test:swift`（`packages/swift` と `apps/macos` の Swift テスト。`apps/macos` で `swift test` だけだと、テストの使わないアプリまでビルドする）。

書き方は `bun lint` と `bun fmt` でそろえる（設定は `bunfig.toml`）。コミットの前に `.githooks/pre-commit` が、ステージしたファイルに両方を実行する。

# 検査の走らせ方

どの検査も、1つでほぼ全部のコアを使う。

- 途中は、変えた所に関係するファイルだけを `bun test <ファイル>` で走らせる。全体の `bun run test` はコミットの前に1回。
- 全体のテストはリポジトリの直下で走らせる。`apps/server` の中の `bun test` は並列にならず、3倍以上かかる。
- 2組以上の `bun test` を同時に走らせない。順番に走らせるより遅く、メモリは2倍近く使う。
- 途中の画面の確認は `bun run dev` でする。`bun run build` は、Swift の小さな変更でも全部を作り直す。
- `bun run dev` を待つときは、決まった秒数の `sleep` ではなく、出力に `Listening` が出るまで待つ。

# 言葉

- **リポジトリ**: 一覧に加えた Git のフォルダ。ワークツリーはどれか1つのリポジトリのもの。
- **プロジェクト**: 目標に向かう仕事のまとまり。対象のリポジトリ（複数可）、リード、スレッド、共有メモ、指示を持つ。フォルダのことではない。
- **リード**: プロジェクトでユーザーと話すエージェント。仕事をスレッドに分け、結果を確かめる。コードは書かない。コードでは `lead`、それ以外のスレッドは `member`。
- **スレッド**: エージェントとの1続きのやりとり。プロジェクトのスレッドは、1つずつ自分のワークツリーで働く。「タスク」という単位は作らない。
- リードはリポジトリのコードを直接編集しない（ユーザーに指示されても変更はメンバーに任せる）。マージ・プッシュ・破壊的削除・プロジェクト方針や設定の変更は、承認カードでユーザーの承認を得てからサーバーが実行する。メンバーのツール実行承認は、ユーザーが指示したターンまたはプロジェクト設定で委任された場合に限りリードが代理承認できる。

# Backward compatibility

このリポジトリはまだ本番運用も公開もしていない。後方互換を考えた実装は不要。

- プロトコル・スキーマ・設定・保存データの形式は、古い形式への互換レイヤー、マイグレーション、フォールバック、非推奨エイリアスを作らずに直接変えてよい。
- 名前や API を変えるときは、古い名前を残さずすべての呼び出し元を書き換える。
- 使われなくなったコード・フィールド・オプションは残さず削除する。
- DB のマイグレーションは足さない。テーブルやイベントの形を変えるときは `apps/server/src/store/Database.ts` の `initial` を直接書き換え、保存データは初期化する（サーバーを止めて `state.sqlite*` と `attachments/` を消す。開発用は `~/.hiramake-dev/`）。古い DB のままだと、サーバーは起動に失敗するか、読めないイベントを飛ばす。

# Learning more about Effect

This repository uses the Effect TypeScript library (including `effect/ui`).

- Effect のコードは `effect-ts` スキルに従う。
- `effect/ui`（`effect/ui/html`・`effect/ui/kit`・`effect/ui/testing` を含む）のコードは `effect-ui` スキルに従う。

Before writing any Effect code, first read `node_modules/effect/AGENTS.md`
**completely**, and follow the links in the file when required.

- `effect/ui` のガイドは `node_modules/effect/AGENTS.md` の `Building user interfaces with effect/ui` セクションおよび `node_modules/effect/ai-docs/src/90_ui/` にある。
- If you need to learn more about particular Effect APIs and concepts that the
  guide doesn't cover, search through the source code in `node_modules/effect/src`
  (and `node_modules/effect/src/ui` for Effect UI).

# web (`@hiramake/web`)

`apps/web`（`src/`・`workbench/`・`test/`）を扱うときは、先に `apps/web/AGENTS.md` を読む（レイアウト・Tailwind CSS と Flexoki カラー・アイコン・UI workbench の規約）。

# アイコン

ページとアプリのアイコンは自前のもので、`packages/design/icons` にある。足すときや直すときは `draw-icons` スキルに従い、先に `ICONS.md` を読む。

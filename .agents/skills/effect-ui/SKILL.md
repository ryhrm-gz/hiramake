---
name: effect-ui
description: effect/ui・effect/ui/html・effect/ui/kit・effect/ui/testing（および @effect/ui-* ホストパッケージ）を使うコードを書く、直す、レビューするときに使う。Effect 本体だけの作業には使わない。
---

# Effect UI (`effect/ui`) ガイド参照手順

`effect/ui` は `@stability experimental`（Public Preview）であり API が変わりやすいため、記憶や古い例（旧 `@effect/ui` 単独パッケージ時代の書き方を含む）ではなく、インストール済みのパッケージに同梱されたガイドとソースを正とする。

## 参照先

1. **トピック一覧とガイド**: 作業の前に `node_modules/effect/AGENTS.md` の `Building user interfaces with effect/ui` セクションを確認し、関連するトピック別ガイド `node_modules/effect/ai-docs/src/90_ui/*/LLMS.md` を読む。
   - まず `node_modules/effect/ai-docs/src/90_ui/01_basics/LLMS.md` を押さえ、その後は作業対象のトピックだけを選んで読む（ドキュメント全体が大きいため必要なセクション・トピックに分けて読む）。
2. **実例**: `node_modules/effect/ai-docs/src/90_ui/` 配下の各 `.ts` サンプルと `node_modules/effect/ai-docs/src/90_ui/fixtures/` を参照する。
3. **API の正確な形**: `node_modules/effect/src/ui/`（`html/`・`kit/`・`testing/` を含む）で型定義・実装を確かめる。
4. **UI Kit や別ホスト／devtools を使う場合**:
   - `effect/ui/kit` は `node_modules/effect/ai-docs/src/90_ui/11_kit/LLMS.md` と `node_modules/effect/src/ui/kit/` を確かめる。
   - 別パッケージのホストや devtools（`@effect/ui-opentui`・`@effect/ui-native`・`@effect/ui-devtools` 等）を使う場合は `node_modules/effect/ai-docs/src/90_ui/12_hosts/LLMS.md` に加え、該当パッケージの `node_modules/@effect/<pkg>/` も確かめる。

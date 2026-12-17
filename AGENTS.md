# Backward compatibility

このプロジェクトはまだ本番運用も公開もしていない。後方互換を考えた実装は不要。

- プロトコル・スキーマ・設定・保存データの形式は、古い形式への互換レイヤー、マイグレーション、フォールバック、非推奨エイリアスを作らずに直接変えてよい。
- 名前や API を変えるときは、古い名前を残さずすべての呼び出し元を書き換える。
- 使われなくなったコード・フィールド・オプションは残さず削除する。
- DB のマイグレーションは足さない。テーブルやイベントの形を変えるときは `apps/server/src/Database.ts` の `initial` を直接書き換え、保存データは初期化する（サーバーを止めて `state.sqlite*` と `attachments/` を消す。開発用は `~/.hiramake-dev/`）。古い DB のままだと、サーバーは起動に失敗するか、読めないイベントを飛ばす。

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

# Desktop UI (`@hiramake/desktop`)

`apps/desktop/src/renderer/`・`apps/desktop/src/workbench/` や関連 UI テストを扱うときは、先に `apps/desktop/AGENTS.md` を読む（レイアウト・Tailwind CSS と Flexoki カラー・Tabler アイコン・UI workbench の規約）。

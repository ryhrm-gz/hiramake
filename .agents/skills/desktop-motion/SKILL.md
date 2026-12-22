---
name: desktop-motion
description: hiramake のデスクトップ UI（apps/desktop の renderer と workbench）で動きを足す、直す、レビューするときに使う。トランジション、アニメーション、開閉、登場と退場、押下の反応、duration や easing、prefers-reduced-motion が対象。「動きがぎこちない」「パッと切り替わる」「もっと滑らかに」といった依頼や、ボタン・ダイアログ・トースト・折りたたみ・アイコンの切り替え・リスト行を新しく作るときにも使う。色やレイアウトだけの変更には使わない。
---

# hiramake のモーション

動きは、何が起きたかを伝えるために使う。飾りには使わない。速さ、easing、距離、拡縮、ぼかしの値は [transitions.dev](https://transitions.dev) の推奨に合わせる。どこを動かすかは、このアプリの控えめな見た目（「終わったら何も出さない」「色は状態だけに使う」）に合わせて絞る。

書き方の規約（Tailwind、状態ごとのクラスの選び方）は `apps/desktop/AGENTS.md`、kit の状態属性は `effect-ui` スキルに従う。

## 進め方

1. 同じ種類の動きが既にないか、`components/kit/lib/styles.ts`、`thread/lib/styles.ts`、近くのコンポーネントを探す。
2. 「値」と「パターン」から、役割が同じものを選ぶ。複数の機能で使うクラスは `kit/lib/styles.ts` に置く。
3. 「動かさないもの」に当たらないか確かめる。
4. 「確認」を行う。

値は、数字の近さではなく役割で選ぶ。例えば 300ms のダイアログの退場は、近い 350ms ではなく、ダイアログの退場の 150ms にする。どの役割にも当たらない動きは、無理に寄せずそのままにする。

## 値

| 役割 | 入り | 戻り・退場 | easing | 変化 |
|---|---|---|---|---|
| 押下 | 80ms | 150ms | `ease-smooth-out` | 0.97 倍、アイコンだけなら 0.95 倍 |
| ボタンのホバー色 | 120ms | 200ms | `ease-[ease]` | 色だけ |
| ツールチップ | 150ms | 即座 | `ease-[ease-out]` | 0.98 倍から |
| メニュー、select | 250ms | 150ms | `ease-smooth-out` | 0.97 倍から、0.99 倍へ |
| ダイアログと背景 | 250ms | 150ms | `ease-smooth-out` | 0.96 倍から、0.96 倍へ |
| トースト | 350ms | 250ms | `ease-smooth-out` | 16px 下、0.97 倍、ぼかし 2px から |
| サイドバー、パネル、ドロワー | 400ms | 350ms | `ease-smooth-out` | 全幅または全高 |
| 折りたたみと矢印 | 250ms | 250ms | `ease-smooth-out` | 高さ、フェード、ぼかし 2px |
| 同じ場所のアイコンの切り替え | 250ms | 250ms | `ease-[ease-in-out]` | 0.25 倍、ぼかし 2px |
| 同じ場所の文字の切り替え | 150ms | 150ms | `ease-[ease-in-out]` | 4px、ぼかし 2px |
| 行やカードの到着 | 250ms | 150ms | `ease-smooth-out` | 4px |
| 消えた行の隙間を閉じる | — | 200ms | `ease-smooth-out` | 高さ |
| 並べ替えで場所を空ける | 220ms | 220ms | `ease-smooth-out` | 移動 |
| ドラッグで持ち上げる | 180ms | — | `ease-smooth-out` | 拡縮と影 |

- 読み込み中の表示は、300ms 待ってから 150ms で出す。
- 順に出すときは 1 つにつき 40ms ずらし、合計を 300ms 以内にする。

`ease-smooth-out` は `styles/theme.css` で定義した `cubic-bezier(0.22, 1, 0.36, 1)`。Tailwind の `ease-out` と `ease-in-out` は CSS の同名のキーワードとは違う曲線なので、推奨どおりにするには `ease-[ease-out]`、`ease-[ease-in-out]` と書く。

### 組で直すもの

次は一緒に動くので、時間と easing をまとめて変える。片方だけだと、端や幅がずれる。

- サイドバー: `SidebarDock.ts` の幅と枠、`WorktreeView.ts` のタブバーの左余白。
- サイドパネル: `SidePanel.ts` の幅とパネル、`App.ts` の `--docked-panel-duration`（`WorktreeView.ts` のタブバーの右側が使う）。
- 折りたたみ: `collapsePanelClass` と、トリガーの矢印。
- タブの並べ替え: `SlideReorderedTabs.ts` は、時間と曲線を JS の定数で持つ。

## 原則

- **変化は小さく**: フェードに、移動、拡縮、ぼかしのうち 2 つまでを添える。3 つ使うのは、表にあるトーストだけ。画面端から出るパネルのほかは、40px を超えて動かさない。
- **出どころから出す**: メニューはトリガー側から、パネルとトーストは近い端から、ダイアログは中央から。
- **退場は登場より短く控えめに**: 閉じる操作は用が済んだ合図なので、遅延は入れない。
- **往復する動きは同じ速さで**: 折りたたみ、タブの移動、アイコンや文字の切り替えは、1 つの動きの行きと帰りなので分けない。
- **途中で反転できるようにする**: 開閉は `@keyframes` ではなく `transition` で書く。連打しても今の位置から続く。
- **一緒に動くものは揃える**: 矢印と中身、ダイアログと背景、パネルと隣の幅は、時間と easing を同じにする。
- **ドラッグ中は切る**: 端が指に遅れないよう、その間だけ `transition` のクラスを外す（`SidePanel.ts` の `dragging`）。
- **プロパティを列挙する**: `transition-[opacity,scale]` のように書き、`transition-all` は使わない。レイアウトが動く `width` / `height` は、パネルと折りたたみに限る。

## 動かさないもの

- フォーカスリング、キーボードでの選択の移動、入力中の文字、無効と有効の切り替わり
- 行とメニュー項目のホバー。ポインターが通った跡が残って見えるため、背景色は即座に変える
- 初回表示、絞り込みの結果、仮想リスト（`virtualRows`、`CodeRows`）の行
- タイムラインに流れてくる項目。例外は、ユーザーの返事を待つカード（`arrivingCardClass`）だけ
- 思考やツール呼び出しの折りたたみの高さ。中身が長く、スクロール位置が揺れるため、フェードだけにする（`foldClass`）
- 頻繁に変わる数値。`tabular-nums` で幅を揃えるだけにする
- 実行中の表示。脈打つ青い点に統一し、シマーやスピナーを足さない（更新ボタンの回転は既存の例外）

跳ね返る動き（オーバーシュート）は使わない。transitions.dev はバッジやトグルに勧めているが、このアプリの見た目には強すぎる。トグルのつまみは `duration-250 ease-smooth-out` で動かす。

## 動きを減らす設定

`prefers-reduced-motion` では移動、拡縮、ぼかし、高さの変化を止め、フェードは残してよい。どちらかを必ず付ける。

- 全部止める: `motion-reduce:transition-none`
- フェードを残す: 移動や拡縮のほうを `motion-safe:` にするか、`motion-reduce:transition-opacity` を付ける

繰り返す動きは `motion-safe:animate-pulse` のように書く。JS で動かすときは `matchMedia("(prefers-reduced-motion: reduce)")` を見る（`SlideReorderedTabs.ts`）。

## パターン

実装済みのクラスを使う。値を変えるときは、呼び出し側で上書きせず定義を変える。

| 用途 | 使うもの | 場所 |
|---|---|---|
| ボタン | `buttonClass`、`iconButtonClass`、`round…ButtonClass`（押下とホバーを含む） | `kit/lib/styles.ts` |
| 独自の形のアイコンボタン | `quietIconPressClass` | `kit/lib/styles.ts` |
| メニュー、select | `popupMotionClass` | `kit/lib/styles.ts` |
| ダイアログ | 本体に `dialogPopupClass`、背景に `fadeClass` | `kit/lib/styles.ts` |
| ペインを覆う画像 | `fadeClass` だけ | `kit/lib/styles.ts` |
| 高さの折りたたみ | `collapsePanelClass` | `kit/lib/styles.ts` |
| ツールチップ | `withTip` | `kit/Tip.ts` |
| トースト | `ShowToast` | `kit/Toasts.ts` |
| 読み込み中の表示 | `LoadingState` | `kit/CenterState.ts` |
| 返事を待つカードの到着 | `arrivingCardClass` | `thread/lib/styles.ts` |
| 入れ替わったボタンのアイコン | `arrivingIconClass` | `thread/lib/styles.ts` |

### はまりやすい点

- **時間だけを残さない**: `duration-*` があって `transition-*` がないと、CSS は全プロパティを動かす。状態で `transition` を外すときは時間も一緒に外すか、`transition-none` を付ける。
- **高さの折りたたみは入れ子にする**: `collapsePanelClass` を付けた `panel` の中に、行を並べる `flex` の要素を別に置く。`panel` 自体を `flex` にすると、閉じる途中で行が潰れて高さが動かない。`overflow-clip` と余白は、行のフォーカスリングを切らないため。
- **閉じる間も中身を描く**: メニューの項目は `open` ではなく `menu.mounted` の間描く。`open` で消すと、空の枠がフェードする。
- **背景は本体より長くしない**: kit はダイアログの `popup` の動きが終わると閉じ終えるので、長い背景は途中で消える。
- **行、カード、タブ、select のトリガーは押しても縮めない**: 大きい面が縮むと、レイアウトが揺れて見える。
- **トーストの登場は変数で動かす**: `translate` と `scale` の式が重なりと展開で違うので、クラスを足すと衝突する。`--toast-rise` と `--toast-shrink` を切り替える。退場はフェードだけにし、横へ払う移動と混ぜない。
- **ツールチップの退場は付けられない**: 推奨は 50ms だが、kit の `Tooltip` に退場用の属性がなく、閉じた中身も描かない。待ち時間は `Tip.ts` の `delay` のままにする。

### 同じ場所のアイコンの切り替え

1 つのボタンの中で替わるなら、両方のアイコンを同じマスに重ね、出すほうを選ぶ。最初の表示では動かない。親は `inline-grid` にし、隠れているほうは `aria-hidden` にする。

```ts
const iconSwapClass = (shown: boolean) =>
  `[grid-area:1/1] transition-[opacity,scale,filter] duration-250 ease-[ease-in-out] motion-reduce:transition-none ${
    shown ? "opacity-100 scale-100 blur-none" : "opacity-0 scale-25 blur-[2px]"
  }`;
```

送信と中断のように `key` が違う別のボタンなら、重ねられないので `arrivingIconClass` で登場だけを付ける。`starting:` は最初の表示でも働くので、拡縮は付けない。

### リスト行の追加と削除

追加は 250ms で 4px 動かしながら出す。削除は 150ms でフェードさせながら 4px 上げ、そのあと 200ms で隙間を閉じる。何が消えたか目で追えるようにするため。消える行を少しの間 Model に残す必要があるので、クラスだけでは済まない。頼まれたときだけ、状態の持ち方から設計する。

## 確認

1. `bun run workbench` で対象のケースを開き、ライトとダークの両方で見る。
2. 開閉を連打し、途中から自然に反転するか確かめる。
3. OS か DevTools で「視差効果を減らす」を有効にし、移動、拡縮、ぼかしが止まるか確かめる。
4. キーボードだけで操作し、フォーカスリングが欠けず、すぐ出るか確かめる。
5. `bun run typecheck` と `bun test --parallel` を実行する。退場を付けると、kit は動きが終わるまで要素を残すので、閉じた直後に消えることを前提にしたテストは見直す。

画面で見ていないときは、見ていないと報告する。

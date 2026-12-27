# アイコン

`apps/ui/src/components/icon/svg` のアイコンの描き方。

## 由来

スタイルは「紙の帯」。アプリのアイコンとメニューバーの「h」と同じく、一定の幅の紙の帯を折って形を作り、折れるところに細い切れ目を入れる。3 案（折り返しの三角、折り目で分けた面、紙の帯）から選び、試作の線（1.75）を 1.5 に細くした。

## ルール

値は viewBox の単位。

- **キャンバス**: 16×16。絵は 1.5〜14.5 に収める。円、とがった先、右下の印だけは 0.75〜15.25 まで出てよい。正面から見た形だけを描く。
- **基本の形**: 横長の枠は 13×11 か 13×12、正方形の枠は 12×12、紙は 11×13、円は直径 13.3（どれも外側）。水平と垂直の線は、端が 0.5 の倍数に乗る位置に置く（中心は .25 か .75）。
- **線**: 太さ 1.5 で一定。端は直角に切り、角は丸めずにとがらせる。曲線は、円や雲のように物が丸いときだけ使う。
- **切れ目**: 幅 0.9。閉じた形の右上と左下の角を「/」の向き（45°）に切る。円も同じ向きに切る。直角でない角（六角形、三角形）は、角を二等分する向きに切る。中の絵は切らない。
- **切れ目を入れないもの**: 矢印、山形、チェック、プラスのような開いた線と、星、稲妻、再生のような塗りつぶしの形、ひし形（重なった紙）。
- **塗りつぶし**: 小さい部品だけ。git の点は半径 1.85、「!」と「i」の点は一辺 1.5〜1.7 の四角。
- **すき間**: 部品の間は 1 以上。
- **色**: `currentColor` の 1 色で、濃淡は付けない。
- **印（プラスなど）**: 右下。中心は (12.25, 12.25)、腕は 2.75。重なる部分の元の絵は消す。

## 作り方

線は塗りの輪郭に直し、1 つのアイコンを 1 つの `<path>` にする。`paper-jsdom` と `paperjs-offset` を一時フォルダーに入れて使う。

```js
import paper from "paper-jsdom";
import { PaperOffset } from "paperjs-offset";

paper.setup(new paper.Size(16, 16));
const WEIGHT = 1.5;
const SLIT = 0.9;

const strip = (d, width) =>
  d.split(/(?=M)/).map((sub) =>
    PaperOffset.offsetStroke(new paper.Path(sub), width / 2, { cap: "butt", join: "miter", limit: 10 }),
  );
const union = (shapes) => shapes.reduce((a, b) => a.unite(b));

/** `slits` are the points where the strip turns; each is cut along "/". `cut` is taken out of the strips, `over` is laid on top uncut. */
export const icon = ({ strips = "", slits = [], cut = "", solids = "", over = "" }) => {
  const shapes = strips ? strip(strips, WEIGHT) : [];
  if (solids) shapes.push(new paper.CompoundPath(solids));
  let shape = shapes.length ? union(shapes) : new paper.Path();
  for (const [x, y] of slits) shape = shape.subtract(strip(`M${x - 1.6} ${y + 1.6}L${x + 1.6} ${y - 1.6}`, SLIT)[0]);
  if (cut) shape = shape.subtract(new paper.CompoundPath(cut));
  if (over) shape = union([shape, ...strip(over, WEIGHT)]);
  const d = shape.pathData.replace(/-?\d*\.\d+(e-?\d+)?/g, (n) => String(+(+n).toFixed(2)));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><path fill-rule="evenodd" d="${d}"/></svg>\n`;
};
```

`strips` は帯の中心線、`slits` は切る角の座標、`cut` は消す範囲、`solids` は塗りつぶしの形、`over` は切れ目の影響を受けない中の絵。たとえばターミナルは次のとおり。

```js
icon({
  strips: "M2.25 3.25H13.75V12.75H2.25Z",
  slits: [[13.75, 3.25], [2.25, 12.75]],
  over: "M4.8 5.8L7 8L4.8 10.2M8.25 10.25H11.25",
});
```

## ローディング

`loading` だけは動き、ほかのアイコンのルールから外れる。アプリのアイコンの「h」が、折り出されては消える。3 案と追加の 5 案（半分に折る、じゃばらなど）を並べて選んだ。

- **形**: メニューバーの「h」（`menubar.svg`）を 0.956 倍にして 16 のキャンバスに置いたもの。縦棒、肩、右脚（折り返しの三角を含む）の 3 つの `<path>` に分け、この順に並べる。上の「作り方」は使わない。帯の太さは 2.68 で、線の 1.5 には合わせない。
- **動き**: 1 周 2.2 秒。どの部品も、帯が来る側から開き（0〜18%）、とどまり、帯が行く側へたたまれる（74〜92%）。縦棒は下から上、肩は左から右、右脚は上から下。肩は 13%、右脚は 26% 遅れて始まる。次の「h」の縦棒は、前の右脚が残っているうちに出るので、何も見えない時はない。
- **色**: 実行中のものは `bl`、読み込み中の表示では文字と同じ色。
- **止まった絵**: 「視差効果を減らす」がオンなら、動かない「h」。
- **ページとアプリ**: ページは `LoadingIcon.ts` と `theme.css`、アプリは `LoadingIcon.swift` で動かす。形と時間は両方に書いてあるので、一緒に変える。
- **点を残すところ**: 承認待ち（黄）と失敗（赤）は、色で見分ける点のまま。

## 大きさ

12〜18px で表示し、いちばん多いのは 14px。設定画面の、何もないときの表示だけは 32px。すべて同じ絵を使うので、14px で見分けられるかを確かめる。

## 決めたこと

- 角は、丸いボタンやカードに合わせず、ロゴに合わせてとがらせる。
- 選択中のための塗りつぶし版はない。UI がアイコンを塗らないため、本体も塗れる形にはしていない。
- 設定は歯車ではなく六角ナット。まっすぐな帯で作れ、14px でもつぶれない。
- 思考は脳ではなく電球、質問は吹き出しではなく円の中の「?」、コードは紙に入れず「< >」だけ。元の形は、この線の太さだと 14px でつぶれる。
- git の点は輪ではなく塗りつぶし。輪は 14px で穴がふさがる。
- プルリクエストのアイコンは、プルリクエストの状態（オープン、ドラフト、マージ済み）だけを示す。CI は、失敗したときだけ `close` を隣に並べる。右下の点を CI の印に替えて 1 つにまとめる案は、失敗の赤がクローズに見えたのでやめた。
- ドラフトは右の線を点線にし、矢印を付けない。マージ済みは `git-merge` を使う。
- Claude などのロゴは公式のファイルのまま使い、描き直さない。

## 見比べるアイコン

新しいアイコンは `folder`、`terminal`、`clock`、`git-branch` と並べて確かめる。

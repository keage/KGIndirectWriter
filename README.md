# KGIndirectWriter

Windows の DirectWrite 系レンダリングでずれる、16px の MS PGothic を使った AA（アスキーアート）の文字幅を `letter-spacing` で補正するスクリプトです。

> [!IMPORTANT]
> 補正テーブルは **MS PGothic / 16px / 通常ウェイト / 横書き** 専用です。別のフォントやサイズへ適用すると、かえって表示がずれます。

## 現代ブラウザでの位置づけ

現在の Chromium 系ブラウザは Windows で DirectWrite を利用しますが、Web ページからレンダラー名を取得する標準 API はありません。`mode: "auto"` は DirectWrite 自体を検出するのではなく、MS PGothic の `!` と `;` が補正対象の metric と一致するかを測定します。

- Windows でも Japanese Supplemental Fonts が未導入なら通常は補正しません。
- macOS、Linux、フォント metric が一致しない環境では通常は何もしません。ただし2文字の metric による heuristic なので、全環境を完全に識別するものではありません。
- Internet Explorer 11 向け polyfill は削除しました。対象は現行の evergreen browser です。
- `Intl.Segmenter` がない環境では、複雑な grapheme cluster を含む Text ノードは分断せず補正を見送ります。
- `letter-spacing` の要素境界処理にはブラウザ差があるため、公開前に Windows 実機の Chrome / Edge / Firefox で AA の pixel check を推奨します。

## 使い方

### Classic script

`defer` を付ければ `head` から読み込めます。

```html
<script defer src="/js/KGIndirectWriter.min.js"></script>
<script>
  window.addEventListener("DOMContentLoaded", async () => {
    const result = await KGIndirectWriter.process(".aa")
    console.log(result)
  })
</script>
```

### ES module

```js
import KGIndirectWriter from "./KGIndirectWriter.mjs"

await KGIndirectWriter.process(".aa")
```

### オプション

```js
await KGIndirectWriter.process(".aa", {
  mode: "auto",       // "auto" | "force" | "off"
  frameBudgetMs: 4,   // 1 frame 内で処理する時間の目安
  root: document,     // Document / Element / ShadowRoot
  // signal: controller.signal, // AbortSignal（任意）
})
```

- `auto`: metric が一致した場合だけ補正します（既定値）。判定は `Document` ごとにキャッシュします。
- `force`: 環境判定を省略して必ず補正します。テストや、適用条件を呼び出し側で確認済みの場合に使います。
- `off`: 何も変更しません。

`process()` は完了時に処理時間、生成 span 数、処理 Text ノード数などを含む `Promise` を返します。再実行しても生成済み span は二重に処理されません。入れ子の selector も重複処理しません。

## 実装上の安全性と軽量化

1. 要素ツリー全体の clone と再生成をやめ、対象 Text ノードだけを置換します。イベントリスナー、focus、フォーム状態、要素参照を維持します。
2. 補正しない連続文字を単一 Text ノードにまとめ、DOM ノード数を削減します。
3. DOM の走査、文字判定、span の構築を既定で 4ms を目安に分割します。これは soft budget であり、最後の DOM 挿入、layout、GC の時間まで保証するものではありません。
4. `Intl.Segmenter` が必要な結合文字列では grapheme cluster 内に span 境界を作りません。
5. 連続空白、改行、タブを元のまま保持します。
6. `SCRIPT`、`STYLE`、`TITLE`、`TEXTAREA`、`OPTION`、`NOSCRIPT`、`TEMPLATE`、`contenteditable`、SVG などの非 HTML subtree は既定で処理しません。

補正対象文字は互換性のため、従来どおり1文字につき1つの span を使います。同じ補正値の文字を1つの span にまとめると、ブラウザの `letter-spacing` の丸め・改行位置・要素境界処理が変わるためです。

したがって、全ての文字が補正対象となる最悪ケースでは生成 DOM は依然として文字数に比例します。非常に長い AA は分割表示や事前レンダリングも検討してください。

## 開発

```sh
pnpm install
pnpm test
pnpm run build
```

- `pnpm test`: DOM identity、空白、Unicode、除外要素、重複実行、環境判定、source/min build の回帰テスト
- `pnpm run build`: Terser で `KGIndirectWriter.min.js` を再生成

## ライセンス

The MIT License (MIT)

Copyright (c) 2016 YAMASINA Keage

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../media/livliv-player-wordmark-white.svg">
    <img alt="LivLiv Player" src="../media/livliv-player-wordmark-2000.png" width="360">
  </picture>
</p>

<p align="center"><b>あなたの Web ページで、アニメキャラが息をして、まばたきして、しゃべります。</b><br>
LivLiv・VRM・レイヤー分けした PSD のキャラクターを再生する、小さな WebGL2 プレイヤー。数行のコードで動き出して、キャラクター 23 体付き。</p>

<p align="center">
  <a href="https://trendshift.io/repositories/338605?utm_source=trendshift-badge&amp;utm_medium=badge&amp;utm_campaign=badge-trendshift-338605" target="_blank" rel="noopener noreferrer"><img src="https://trendshift.io/api/badge/trendshift/repositories/338605/daily?language=TypeScript" alt="livliv-dev%2Fplayer | Trendshift" width="250" height="55"/></a><br>
  <a href="https://www.npmjs.com/package/@livliv-dev/player"><img alt="npm" src="https://img.shields.io/npm/v/@livliv-dev/player?color=ff6fae"></a>
  <a href="../LICENSE"><img alt="License: Apache-2.0" src="https://img.shields.io/badge/license-Apache--2.0-a98bff"></a>
</p>

<p align="center"><a href="../README.md">English</a> · <a href="README.zh-CN.md">中文</a> · <b>日本語</b> · <a href="README.vi.md">Tiếng Việt</a></p>

<p align="center"><img src="../media/demo.gif" alt="厳選キャラクターが呼吸し、まばたきし、振り向き、話す様子" width="720"></p>

<p align="center"><a href="https://livliv-dev.github.io/player/"><b>▶ ブラウザで試してみる</b></a></p>

- **小さい**：WebGL2、依存なし、gzip で約 57 KB。
- **しゃべるし、まねもする**：マイク・音声・動画に合わせて口パク、Web カメラで顔の動きをトラッキング。どちらもブラウザ内で動き、使うときだけ読み込みます。
- **ちゃんと生きてる**：呼吸して、まばたきして、マウスを目で追って、長い髪が揺れます。動きの感じは再生中に調整できます。
- **仲よくできる**：LivLiv・VRM・PNGTuber・レイヤー分けした PSD のキャラクターを同じ API で。全身キャラクターは地面にしっかり立ちます。レイヤー分けした PSD はリギング不要：目はまばたきしてマウスを追い、顔は向きを変え、口はしゃべります。ファイルはブラウザの中だけで使われます。[自分のファイルで試す →](https://livliv-dev.github.io/player/example/import.html)

## クイックスタート

```sh
npm i @livliv-dev/player
```

```js
import { Player } from '@livliv-dev/player'

const player = new Player(document.querySelector('canvas'))
await player.load('https://livliv-dev.github.io/player/characters/v05.livliv')   // Lilith
player.act('nod')
```

これだけで、もうあなたのページにいます。ほかにも、こんなことができます。

```js
// しゃべる：声に合わせて口が動く
import { createSpeech } from '@livliv-dev/player/voice'
const speech = createSpeech(player)
button.onclick = () => { speech.unlock(); speech.say('/hello.mp3') }

// Web カメラであなたの顔の動きをまねる（@mediapipe/tasks-vision が必要）
import { startFaceTracking } from '@livliv-dev/player/tracking'
await startFaceTracking(player)
```

VRM と PNGTuber は `BodyPlayer` で、API は同じです。表情、アクション、動きの設定、記録したポーズなどは [API.md](../API.md)（英語）に、`.livliv` 形式は [FORMAT.md](../FORMAT.md) にあります。

### 自分のレイヤー分け PSD

```js
import { Player } from '@livliv-dev/player'
import { loadAny } from '@livliv-dev/player/import'

const player = new Player(document.querySelector('canvas'))
await loadAny(player, input.files[0])   // レイヤー分けした .psd：すぐに動き出します
```

各レイヤーに中身どおりの名前を付けると（`front hair`、`back hair`、`eyewhite`、`irides`、`eyelash`、`eyebrow`、`mouth` など。中国語・日本語・韓国語でも OK）、プレイヤーが顔を見つけます。閉じた目のレイヤーがなければ、まつ毛に合わせて目を閉じます。口が 1 つだけなら、ほかの口の形を作ります。パーツ PNG のフォルダや ZIP、`.k2d` も使えて、`packLivLiv()` で結果を `.livliv` として保存できます。0.7 で入ったばかりなので、ファイルの読み方は 0.7.x のうちに変わることがあります。

## キャラクター紹介

23 体、クレジットを入れれば無料で使えます。絵をクリックするとデモで動き、下の id から `.livliv` をダウンロードできます。

<table>
  <tr>
    <td align="center"><a href="https://livliv-dev.github.io/player/example/demo.html?model=../characters/v05/"><img src="../characters/v05/cover.webp" width="110" alt="Lilith"></a><br><b>Lilith</b><br><a href="https://livliv-dev.github.io/player/characters/v05.livliv"><code>v05</code></a></td>
    <td align="center"><a href="https://livliv-dev.github.io/player/example/demo.html?model=../characters/d03/"><img src="../characters/d03/cover.webp" width="110" alt="Nana"></a><br><b>Nana</b><br><a href="https://livliv-dev.github.io/player/characters/d03.livliv"><code>d03</code></a></td>
    <td align="center"><a href="https://livliv-dev.github.io/player/example/demo.html?model=../characters/v03/"><img src="../characters/v03/cover.webp" width="110" alt="Mira"></a><br><b>Mira</b><br><a href="https://livliv-dev.github.io/player/characters/v03.livliv"><code>v03</code></a></td>
    <td align="center"><a href="https://livliv-dev.github.io/player/example/demo.html?model=../characters/v07/"><img src="../characters/v07/cover.webp" width="110" alt="Stella"></a><br><b>Stella</b><br><a href="https://livliv-dev.github.io/player/characters/v07.livliv"><code>v07</code></a></td>
    <td align="center"><a href="https://livliv-dev.github.io/player/example/demo.html?model=../characters/v01/"><img src="../characters/v01/cover.webp" width="110" alt="Aster"></a><br><b>Aster</b><br><a href="https://livliv-dev.github.io/player/characters/v01.livliv"><code>v01</code></a></td>
    <td align="center"><a href="https://livliv-dev.github.io/player/example/demo.html?model=../characters/k01/"><img src="../characters/k01/cover.webp" width="110" alt="Sena"></a><br><b>Sena</b><br><a href="https://livliv-dev.github.io/player/characters/k01.livliv"><code>k01</code></a></td>
  </tr>
  <tr>
    <td align="center"><a href="https://livliv-dev.github.io/player/example/demo.html?model=../characters/char06/"><img src="../characters/char06/cover.webp" width="110" alt="Aoi"></a><br><b>Aoi</b><br><a href="https://livliv-dev.github.io/player/characters/char06.livliv"><code>char06</code></a></td>
    <td align="center"><a href="https://livliv-dev.github.io/player/example/demo.html?model=../characters/v06/"><img src="../characters/v06/cover.webp" width="110" alt="Usa"></a><br><b>Usa</b><br><a href="https://livliv-dev.github.io/player/characters/v06.livliv"><code>v06</code></a></td>
    <td align="center"><a href="https://livliv-dev.github.io/player/example/demo.html?model=../characters/s01/"><img src="../characters/s01/cover.webp" width="110" alt="Hana"></a><br><b>Hana</b><br><a href="https://livliv-dev.github.io/player/characters/s01.livliv"><code>s01</code></a></td>
    <td align="center"><a href="https://livliv-dev.github.io/player/example/demo.html?model=../characters/d01/"><img src="../characters/d01/cover.webp" width="110" alt="Yui"></a><br><b>Yui</b><br><a href="https://livliv-dev.github.io/player/characters/d01.livliv"><code>d01</code></a></td>
    <td align="center"><a href="https://livliv-dev.github.io/player/example/demo.html?model=../characters/d03ft/"><img src="../characters/d03ft/cover.webp" width="110" alt="Nana"></a><br><b>Nana <sub>(精細版)</sub></b><br><a href="https://livliv-dev.github.io/player/characters/d03ft.livliv"><code>d03ft</code></a></td>
    <td align="center"><a href="https://livliv-dev.github.io/player/example/demo.html?model=../characters/char07/"><img src="../characters/char07/cover.webp" width="110" alt="Sora"></a><br><b>Sora</b><br><a href="https://livliv-dev.github.io/player/characters/char07.livliv"><code>char07</code></a></td>
  </tr>
  <tr>
    <td align="center"><a href="https://livliv-dev.github.io/player/example/demo.html?model=../characters/k02/"><img src="../characters/k02/cover.webp" width="110" alt="Elio"></a><br><b>Elio</b><br><a href="https://livliv-dev.github.io/player/characters/k02.livliv"><code>k02</code></a></td>
    <td align="center"><a href="https://livliv-dev.github.io/player/example/demo.html?model=../characters/d02/"><img src="../characters/d02/cover.webp" width="110" alt="Leo"></a><br><b>Leo</b><br><a href="https://livliv-dev.github.io/player/characters/d02.livliv"><code>d02</code></a></td>
    <td align="center"><a href="https://livliv-dev.github.io/player/example/demo.html?model=../characters/v04/"><img src="../characters/v04/cover.webp" width="110" alt="Kai"></a><br><b>Kai</b><br><a href="https://livliv-dev.github.io/player/characters/v04.livliv"><code>v04</code></a></td>
    <td align="center"><a href="https://livliv-dev.github.io/player/example/demo.html?model=../characters/w01/"><img src="../characters/w01/cover.webp" width="110" alt="Max"></a><br><b>Max</b><br><a href="https://livliv-dev.github.io/player/characters/w01.livliv"><code>w01</code></a></td>
    <td align="center"><a href="https://livliv-dev.github.io/player/example/demo.html?model=../characters/p01/"><img src="../characters/p01/cover.webp" width="110" alt="Kujira"></a><br><b>Kujira</b><br><a href="https://livliv-dev.github.io/player/characters/p01.livliv"><code>p01</code></a></td>
    <td align="center"><a href="https://livliv-dev.github.io/player/example/demo.html?model=../characters/p02/"><img src="../characters/p02/cover.webp" width="110" alt="Kujira Q"></a><br><b>Kujira Q</b><br><a href="https://livliv-dev.github.io/player/characters/p02.livliv"><code>p02</code></a></td>
  </tr>
  <tr>
    <td align="center"><a href="https://livliv-dev.github.io/player/example/demo.html?model=../characters/p03/"><img src="../characters/p03/cover.webp" width="110" alt="Pen"></a><br><b>Pen</b><br><a href="https://livliv-dev.github.io/player/characters/p03.livliv"><code>p03</code></a></td>
    <td align="center"><a href="https://livliv-dev.github.io/player/example/demo.html?model=../characters/f05/"><img src="../characters/f05/cover.webp" width="110" alt="Tsubaki"></a><br><b>Tsubaki</b><br><a href="https://livliv-dev.github.io/player/characters/f05.livliv"><code>f05</code></a><br><sub>全身</sub></td>
    <td align="center"><a href="https://livliv-dev.github.io/player/example/demo.html?model=../characters/f06/"><img src="../characters/f06/cover.webp" width="110" alt="Neve"></a><br><b>Neve</b><br><a href="https://livliv-dev.github.io/player/characters/f06.livliv"><code>f06</code></a><br><sub>全身</sub></td>
    <td align="center"><a href="https://livliv-dev.github.io/player/example/demo.html?model=../characters/f07/"><img src="../characters/f07/cover.webp" width="110" alt="Juno"></a><br><b>Juno</b><br><a href="https://livliv-dev.github.io/player/characters/f07.livliv"><code>f07</code></a><br><sub>全身</sub></td>
    <td align="center"><a href="https://livliv-dev.github.io/player/example/demo.html?model=../characters/f08/"><img src="../characters/f08/cover.webp" width="110" alt="Viola"></a><br><b>Viola</b><br><a href="https://livliv-dev.github.io/player/characters/f08.livliv"><code>f08</code></a><br><sub>全身</sub></td>
    <td></td>
  </tr>
</table>

URL でそのまま読み込めます：`https://livliv-dev.github.io/player/characters/<id>.livliv`（CORS 付き）。[`characters/`](../characters/) のフォルダをページの横にコピーしても使えます。一覧は [`index.json`](https://livliv-dev.github.io/player/characters/index.json) にあります。各キャラクターには `cover.webp` があり、読み込み中に表示できます（`poster` オプション）。全身キャラクターの表示範囲は `player.view.fit` で `'frame'`・`'knee'`・`'whole'` から選べます。

自分のキャラクターも使えます。レイヤー分けした PSD、PNGTuber の画像（2 枚あれば OK）、VRM を持ってくるか、[livliv.ai](https://livliv.ai) で 1 枚の絵から作って `.livliv` をダウンロードしてください。

## 新しくなったこと

**0.7**：レイヤー分けした PSD がそのまま動きます。口が 1 つだけで閉じた目がないファイルでも、目はまばたきして視線を動かし、口はしゃべります。動物の耳がぴくっと動き、ほっぺをつまめて、見る人がパーツをオン・オフでき、口はセリフの文字に合わせて動きます（今は中国語のみ）。0.6 向けに書いたページはそのまま動きます。詳しくは[変更履歴](../CHANGELOG.md)と [Releases](https://github.com/livliv-dev/player/releases) へ。

## LivLiv がつくっています

誰もが、思い描いたキャラクターをかたちにできるように。それが私たちの願いです。

AI を使ったキャラクター制作のツール群、[プレイヤーとその再生プロトコル](https://github.com/livliv-dev/player)、そして[キャラクターをお披露目できる舞台](https://github.com/livliv-dev/stage)をオープンソース化しています。何か作ったら、[Discord](https://discord.gg/ac5qF36T2H) や [X](https://x.com/livliv_ai) で見せてください。

## 互換ツール

`@livliv-dev/player/import` は、以下のオープンソースツールが出力する階層付き `.psd`・`.k2d`・パーツ分けフォルダーをブラウザ上でそのまま読み込めます。

- **[LangCore Live2D Studio](https://github.com/Misakago/langcore-live2d-studio)**：Nano Banana 3 で 47 レイヤーに分解し、独自の WebGL2 物理プレビューとローカル 52 点フェイストラッキングを備えたスタジオ。
- **[live2d-forge](https://github.com/pengx17/live2d-forge)**：1 枚のイラストから階層付き PSD と `.k2d` パッケージを書き出す CLI パイプライン。
- **[KomaRig](https://github.com/haskaomni/koma-rig)**：ブラウザ上でパーツ分割からリギング、アセット書き出しまで行えるワークベンチ。
- **[Live2D-Parts-Splitter](https://github.com/sayaka-aiart/Live2D-Parts-Splitter)**：最大 70 レイヤー・2K〜8K PSD や `.l2dproj.zip` を書き出せる高解像度 Nano Banana 3 パーツ分割ツール。
- **[i-See-through](https://github.com/atemoyacode-sudo/i-See-through)**：軽量 ONNX モデル 4 点で CPU のみで高速動作し、GPU や API キー不要で 24 層の See-through PSD と深度マップを出力。
- **[live2d-from-image](https://github.com/shino369/live2d-from-image)**：レイヤー位置合わせ・重なり検証から、PSD2Live 経由の本格的な `.moc3` / VTube Studio 向けリギングまで扱える Agent Skill ＆ CLI パイプライン。
- **[daisy-live2d-studio](https://github.com/mycyg/daisy-live2d-studio)**：54 レイヤー構成のブラウザスタジオ（パーツフォルダー・プロジェクト ZIP 出力に対応）。
- **[nano-live2d-studio](https://github.com/Return7-T/nano-live2d-studio)**：38 レイヤー分解に対応し、透過デスクトップマスコットや OBS ソースとしても使えるスタジオ。
- **[nano-banana-3-live2d-rig](https://github.com/fanhhh1103/nano-banana-3-live2d-rig)**：25 パーツの RGBA 分解と依存なしの WebGL2 ビューアーを備えたツール。
- **[Lobe Live2D Editor](https://github.com/lobehub/lobe-live2d-editor)**：Nano Banana 3 分解オプションを備えたブラウザ向け Live2D 風キャラクターエディター。
- **[Live2D-like](https://github.com/kumi0708/Live2D-like)**：FFT によるパーツ位置の自動推定とメッシュ変形・ばね物理を備えた軽量ビューアー。
- **[nanobanana3-live2d-playground](https://github.com/VITASID57/nanobanana3-live2d-playground)**：手描き閉じ目レイヤーや 3D レイヤー表示も楽しめる Nano Banana 3 透過レイヤープレイグラウンド。

読み込みはすべてブラウザ内での形式解析のみです。ご自身のキャラクター素材で、各プロジェクトのライセンスに従ってお使いください。

<details>
<summary><b>細かいこと</b>：キャラクターのライセンス、AI、Live2D、埋め込み、開発</summary>

### キャラクターのライセンス

厳選キャラクターの大半は LivLiv が制作したもので、クレジット（「キャラクター：LivLiv（livliv.ai）」）を入れれば無料で使え、個人なら商用利用もできます。キャラクター自体やグッズの販売、AI モデルの学習には使えません。これらには Apache License は**適用されません**。条文は [characters/LICENSE.md](../characters/LICENSE.md) をご覧ください。Kujira、Kujira Q、Pen は他の方の作品に基づくもので、条件は [characters/CREDITS.md](../characters/CREDITS.md) にあります。npm パッケージはプレイヤーだけです。使うキャラクターは、ライセンスと一緒にページの横へコピーしてください。

### AI について

livliv.ai でのキャラクター制作には AI を使います。このリポジトリの厳選キャラクターもそこで作ったものです。Kujira、Kujira Q、Pen は他の方のキャラクターを翻案したもので、Nana のリファイン版（`d03ft`）には LivLiv 独自のツールで揺れるパーツと振り向きのキーフォームを加えています。LivLiv で作ったキャラクターを公開するときは AI が制作に関わっていることを明記し、手描きや手作業のリギングによる作品として紹介しないでください。パッケージの `meta.author` と `meta.license` は、クレジットと利用条件を記したものです。残したうえで従ってください。

プレイヤー自体は再生するだけです。AI のサービスを呼び出すことはなく、指定されたファイルだけを読み込みます。フェイストラッキングはブラウザ内で Google の MediaPipe を動かし、カメラの映像は端末の外に出ません。通信について詳しくは [API.md](../API.md) をご覧ください。

### Live2D ではありません

LivLiv Player と `.livliv` 形式は LivLiv が独自に開発したもので、Live2D のソフトウェアや Cubism SDK は使っておらず、`.moc3` / `.cmo3` ファイルも読み込みません。「Live2D」は Live2D Inc. の商標であり、LivLiv は同社と提携していません。

### コードを書かずに埋め込む

```html
<iframe src="https://livliv.ai/live/k01" width="480" height="640" allow="camera; microphone"
  style="border:0;background:transparent"></iframe>
```

`/live/<id>` ページは背景が透明なので、そのまま OBS のブラウザソースにも使えます。

### 開発

```sh
git clone https://github.com/livliv-dev/player
cd player
npm install
npm run check          # 型チェック
npm run build          # dist/：各エントリ（ES モジュール）、chunks/ と types/
npm test               # ユニットテストとファジング（Node 22.18 以降、ブラウザ不要）
npm run test:browser   # ヘッドレス Chromium で全キャラクターを描画。最初に一度 npx playwright-core install chromium-headless-shell
npm run test:engines   # Firefox と WebKit で小さなサンプルを実行。最初に一度 npx playwright-core install firefox webkit
```

そのあと、このフォルダを静的サーバーで配信して `/example/demo.html` を開きます（`?model=../characters/<id>/` でキャラクターを切り替え）。`/example/png.html` と `/example/vrm.html` は PNGTuber と VRM です。`src/runtime/` は livliv.ai 自身が使っているレンダラーとモーションのコードです。[CONTRIBUTING.md](../.github/CONTRIBUTING.md) もご覧ください。セキュリティの問題は [SECURITY.md](../.github/SECURITY.md) のとおりにご報告ください。

### 対応ブラウザ

WebGL2 と ES2023 が必要です：Chrome / Edge 97+、Firefox 104+、Safari 15.4+。テスト済みなのはデスクトップの最新版で、スマートフォンはまだテストしていません。

### ライセンス

コードは [Apache License 2.0](../LICENSE) です（[NOTICE](../NOTICE) も参照）。厳選キャラクターには別のライセンス [characters/LICENSE.md](../characters/LICENSE.md) があります。LivLiv の名前とロゴは、公式版を名乗らない限り、あなたのバージョンでもそのまま使えます。

### 謝辞

Kujira、Kujira Q、Pen の元になったキャラクターの作者である上善无形さん、ZipZipPipe さん、贱兔死顺盖さんに感謝します。詳しくは [characters/CREDITS.md](../characters/CREDITS.md) をご覧ください。

</details>

<p align="center">
  <img src="../characters/v05/avatar.webp" width="48" alt="Lilith"> <img src="../characters/d03/avatar.webp" width="48" alt="Nana"> <img src="../characters/v03/avatar.webp" width="48" alt="Mira"><br>
  <sub>紹介はここまで。かわいいもの、つくってみてね。</sub>
</p>

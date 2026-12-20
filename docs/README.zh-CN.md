<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../media/livliv-player-wordmark-white.svg">
    <img alt="LivLiv Player" src="../media/livliv-player-wordmark-2000.png" width="360">
  </picture>
</p>

<p align="center"><b>让二次元角色在你的网页上呼吸、眨眼、开口说话。</b><br>
一个小巧的 WebGL2 播放器，能播 LivLiv、VRM 和分层 PSD 角色。几行代码，先送你 23 个角色。</p>

<p align="center">
  <a href="https://trendshift.io/repositories/338605?utm_source=trendshift-badge&amp;utm_medium=badge&amp;utm_campaign=badge-trendshift-338605" target="_blank" rel="noopener noreferrer"><img src="https://trendshift.io/api/badge/trendshift/repositories/338605/daily?language=TypeScript" alt="livliv-dev%2Fplayer | Trendshift" width="250" height="55"/></a><br>
  <a href="https://www.npmjs.com/package/@livliv-dev/player"><img alt="npm" src="https://img.shields.io/npm/v/@livliv-dev/player?color=ff6fae"></a>
  <a href="../LICENSE"><img alt="License: Apache-2.0" src="https://img.shields.io/badge/license-Apache--2.0-a98bff"></a>
</p>

<p align="center"><a href="../README.md">English</a> · <b>中文</b> · <a href="README.ja.md">日本語</a> · <a href="README.vi.md">Tiếng Việt</a></p>

<p align="center"><img src="../media/demo.gif" alt="精选角色在呼吸、眨眼、转头、说话" width="720"></p>

<p align="center"><a href="https://livliv-dev.github.io/player/"><b>▶ 在浏览器里试试</b></a></p>

- **小巧**：WebGL2，零依赖，gzip 后约 57 KB。
- **会说话，也会学你**：跟着麦克风、音频或视频对口型，用摄像头跟着你的脸动。都在浏览器里跑，用到才加载。
- **活灵活现**：会呼吸、会眨眼、会看你的鼠标，长头发还会甩。手感可以边播边调。
- **合得来**：LivLiv、VRM、PNGTuber 和分层 PSD 角色一套接口；全身角色稳稳站在地上。分层 PSD 不用绑定：眼睛会眨、会跟着你的鼠标看，头会转，嘴会说话，文件也只留在浏览器里。[用你自己的文件试试 →](https://livliv-dev.github.io/player/example/import.html)

## 快速开始

```sh
npm i @livliv-dev/player
```

```js
import { Player } from '@livliv-dev/player'

const player = new Player(document.querySelector('canvas'))
await player.load('https://livliv-dev.github.io/player/characters/v05.livliv')   // Lilith
player.act('nod')
```

好了，她已经在你的页面上了。再来两招：

```js
// 说话：嘴型跟着声音动
import { createSpeech } from '@livliv-dev/player/voice'
const speech = createSpeech(player)
button.onclick = () => { speech.unlock(); speech.say('/hello.mp3') }

// 用摄像头跟着你的脸动（需要 @mediapipe/tasks-vision）
import { startFaceTracking } from '@livliv-dev/player/tracking'
await startFaceTracking(player)
```

VRM 和 PNGTuber 走 `BodyPlayer`，接口一样。表情、动作、手感设置、录下的姿态这些，都在 [API.md](../API.md)（英文）；`.livliv` 格式见 [FORMAT.md](../FORMAT.md)。

### 你自己的分层 PSD

```js
import { Player } from '@livliv-dev/player'
import { loadAny } from '@livliv-dev/player/import'

const player = new Player(document.querySelector('canvas'))
await loadAny(player, input.files[0])   // 一个分层 .psd：马上就能动
```

每个图层按画的内容命名（`front hair`、`back hair`、`eyewhite`、`irides`、`eyelash`、`eyebrow`、`mouth`……，用中文、日文或韩文也行），播放器就能找到脸。没有闭眼图层，它会让眼睛闭到睫毛上；只有一张嘴，它会补出其他嘴型。部件 PNG 的文件夹或 ZIP、`.k2d` 也能用，`packLivLiv()` 能把结果存成 `.livliv`。这是 0.7 新加的：读取文件的方式在 0.7.x 里还可能变。

## 认识一下大家

23 个角色，署名就能免费用。点头像在示例页里看她动起来，点下面的 id 下载 `.livliv`。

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
    <td align="center"><a href="https://livliv-dev.github.io/player/example/demo.html?model=../characters/d03ft/"><img src="../characters/d03ft/cover.webp" width="110" alt="Nana"></a><br><b>Nana <sub>(精修版)</sub></b><br><a href="https://livliv-dev.github.io/player/characters/d03ft.livliv"><code>d03ft</code></a></td>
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

可以直接用 URL 加载：`https://livliv-dev.github.io/player/characters/<id>.livliv`（带 CORS），也可以把
[`characters/`](../characters/) 里的文件夹复制到你的页面旁边。[`index.json`](https://livliv-dev.github.io/player/characters/index.json)
里有完整列表。每个角色都带一张 `cover.webp`，加载时可以先显示（`poster` 选项）；全身角色用 `player.view.fit` 选取景：
`'frame'`、`'knee'` 或 `'whole'`。

想要自己的角色？带上分层 PSD、PNGTuber 的图（两张就够）或 VRM；也可以在 [livliv.ai](https://livliv.ai) 用一张图做一个，下载它的 `.livliv`。

## 最近更新

**0.7**：你的分层 PSD 能直接播了。眼睛会眨、会跟着看，嘴会说话，哪怕文件里只有一张嘴、没有闭眼。兽耳会抖，脸颊能捏，看的人能开关部件，嘴型还能跟着台词的字走（目前只支持中文）。给
0.6 写的页面不用改。详细内容看 [更新日志](../CHANGELOG.md) 和 [Releases](https://github.com/livliv-dev/player/releases)。

## LivLiv 出品

我们希望，创造角色这件事能属于每一个人。

我们正在开源 AI 角色创作工具链、[播放器与播放协议](https://github.com/livliv-dev/player)，还有[一方舞台，让你创作的角色与大家见面](https://github.com/livliv-dev/stage)。
用它做了好玩的东西？来 [Discord](https://discord.gg/ac5qF36T2H) 或 [X](https://x.com/livliv_ai) 给我们看看。

## 兼容生态

`@livliv-dev/player/import` 可直接在浏览器本地解析来自以下开源角色工具的分层 `.psd`、`.k2d` 与分件角色包：

- **[LangCore Live2D Studio](https://github.com/Misakago/langcore-live2d-studio)**：47 层 Nano Banana 3 拆件工作台，自带 WebGL2 物理预览与本地 52 点面捕。
- **[live2d-forge](https://github.com/pengx17/live2d-forge)**：单图转角色命令行工具，输出分层 PSD 与 `.k2d` 角色包。
- **[KomaRig](https://github.com/haskaomni/koma-rig)**：浏览器端拆件与绑骨工作台，可导出结构化分层资产包。
- **[Live2D-Parts-Splitter](https://github.com/sayaka-aiart/Live2D-Parts-Splitter)**：高分辨率 Nano Banana 3 拆件工具，支持最多 70 层、2K–8K PSD 与 `.l2dproj.zip` 导出。
- **[i-See-through](https://github.com/atemoyacode-sudo/i-See-through)**：纯 CPU 本地快速拆件工具（4 个轻量 ONNX 模型），无需显卡或 API Key 即可导出 24 层 See-through PSD 与深度图。
- **[live2d-from-image](https://github.com/shino369/live2d-from-image)**：面向图层对齐、重叠质检与完整 `.moc3` / VTube Studio 绑定导出（经由 PSD2Live）的 Agent Skill 与 CLI 流水线。
- **[daisy-live2d-studio](https://github.com/mycyg/daisy-live2d-studio)**：54 层浏览器拆件工作台，支持导出分件文件夹与工程 ZIP。
- **[nano-live2d-studio](https://github.com/Return7-T/nano-live2d-studio)**：38 层拆件与实时驱动工作台，支持透明桌宠与 OBS 透明源。
- **[nano-banana-3-live2d-rig](https://github.com/fanhhh1103/nano-banana-3-live2d-rig)**：25 部件 RGBA 拆件流程，附带零依赖 WebGL2 查看器。
- **[Lobe Live2D Editor](https://github.com/lobehub/lobe-live2d-editor)**：浏览器端类 Live2D 角色工作室，内置可选的 Nano Banana 3 拆层能力。
- **[Live2D-like](https://github.com/kumi0708/Live2D-like)**：基于 FFT 自动对齐部件位置的轻量级网格变形与弹簧物理查看器。
- **[nanobanana3-live2d-playground](https://github.com/VITASID57/nanobanana3-live2d-playground)**：Nano Banana 3 透明图层互动游乐场，支持手绘闭眼侧车层与 3D 分层检视。

所有导入均在浏览器端完成格式解析，请使用自己的角色素材并遵守各项目协议。

<details>
<summary><b>细则</b>：角色许可、AI、Live2D、嵌入、开发</summary>

### 角色许可

大部分精选角色由 LivLiv 制作：署名（「角色：LivLiv（livliv.ai）」）就能免费使用，个人也可以商用；不能出售角色本身或做成周边出售，不能用来训练
AI 模型。它们**不**适用 Apache 许可，完整条款见 [characters/LICENSE.md](../characters/LICENSE.md)。Kujira、Kujira Q 和 Pen
来自别人的作品，条款见 [characters/CREDITS.md](../characters/CREDITS.md)。npm 包里只有播放器：用到的角色请连同许可一起复制到你的页面旁边。

### 关于 AI

在 livliv.ai 上制作角色会用到 AI，仓库里的精选角色也是在那里做的。Kujira、Kujira Q 和 Pen 改编自别人的角色；Nana 精修版（`d03ft`）另外用
LivLiv 自己的工具加了会摆动的部件和转头的关键形。公开展示用 LivLiv 做的角色时，请注明 AI 参与制作，不要说成手绘或人工绑定的作品。模型包里的
`meta.author` 和 `meta.license` 记的是署名和使用条款，请保留并遵守。

播放器本身只负责播放：不调用 AI 服务，只读取你指给它的文件。面捕在浏览器里运行 Google 的 MediaPipe，摄像头画面不离开设备；网络方面的细节见 [API.md](../API.md)。

### 不是 Live2D

LivLiv Player 和 `.livliv` 格式是 LivLiv 独立做的，没有用 Live2D 的软件或 Cubism SDK，也不读 `.moc3` / `.cmo3` 文件。「Live2D」是
Live2D Inc. 的商标，LivLiv 与其无关联。

### 不写代码，直接嵌入

```html
<iframe src="https://livliv.ai/live/k01" width="480" height="640" allow="camera; microphone"
  style="border:0;background:transparent"></iframe>
```

`/live/<id>` 页面背景透明，也可以直接当 OBS 的浏览器源。

### 开发

```sh
git clone https://github.com/livliv-dev/player
cd player
npm install
npm run check          # 类型检查
npm run build          # dist/：各入口（ES 模块）、chunks/ 和 types/
npm test               # 单元测试和模糊测试（Node 22.18 及以上，不需要浏览器）
npm run test:browser   # 在无头 Chromium 里画出每个精选角色；先执行一次 npx playwright-core install chromium-headless-shell
npm run test:engines   # 在 Firefox 和 WebKit 上跑一个小样本；先执行一次 npx playwright-core install firefox webkit
```

然后用任意静态服务器打开这个目录，访问 `/example/demo.html`（`?model=../characters/<id>/` 换角色）；`/example/png.html` 和
`/example/vrm.html` 是 PNGTuber 和 VRM。`src/runtime/` 是 livliv.ai 自己在用的渲染和动作代码。参见 [CONTRIBUTING.md](../.github/CONTRIBUTING.md)，安全问题请按
[SECURITY.md](../.github/SECURITY.md) 报告。

### 浏览器支持

需要 WebGL2 和 ES2023：Chrome / Edge 97+、Firefox 104+、Safari 15.4+。目前在桌面最新版上测过，手机还没有测。

### 许可

代码采用 [Apache License 2.0](../LICENSE)（另见 [NOTICE](../NOTICE)）。精选角色有自己的许可：[characters/LICENSE.md](../characters/LICENSE.md)。你的版本可以继续用
LivLiv 的名字和标志，只要不自称官方版本。

### 致谢

感谢上善无形、ZipZipPipe 和贱兔死顺盖，Kujira、Kujira Q 和 Pen 基于他们的角色，详见 [characters/CREDITS.md](../characters/CREDITS.md)。

</details>

<p align="center">
  <img src="../characters/v05/avatar.webp" width="48" alt="Lilith"> <img src="../characters/d03/avatar.webp" width="48" alt="Nana"> <img src="../characters/v03/avatar.webp" width="48" alt="Mira"><br>
  <sub>介绍完啦，去做点可爱的东西吧。</sub>
</p>

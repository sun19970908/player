<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="media/livliv-player-wordmark-white.svg">
    <img alt="LivLiv Player" src="media/livliv-player-wordmark-2000.png" width="360">
  </picture>
</p>

<p align="center"><b>Anime characters that breathe, blink and talk, right on your web page.</b><br>
A small WebGL2 player for LivLiv, VRM and layered PSD characters. A few lines of code, and 23 characters to start with.</p>

<p align="center">
  <a href="https://trendshift.io/repositories/338605?utm_source=trendshift-badge&amp;utm_medium=badge&amp;utm_campaign=badge-trendshift-338605" target="_blank" rel="noopener noreferrer"><img src="https://trendshift.io/api/badge/trendshift/repositories/338605/daily?language=TypeScript" alt="livliv-dev%2Fplayer | Trendshift" width="250" height="55"/></a><br>
  <a href="https://www.npmjs.com/package/@livliv-dev/player"><img alt="npm" src="https://img.shields.io/npm/v/@livliv-dev/player?color=ff6fae"></a>
  <a href="LICENSE"><img alt="License: Apache-2.0" src="https://img.shields.io/badge/license-Apache--2.0-a98bff"></a>
</p>

<p align="center"><b>English</b> · <a href="docs/README.zh-CN.md">中文</a> · <a href="docs/README.ja.md">日本語</a> · <a href="docs/README.vi.md">Tiếng Việt</a></p>

<p align="center"><img src="media/demo.gif" alt="Featured characters breathing, blinking, turning their heads and talking" width="720"></p>

<p align="center"><a href="https://livliv-dev.github.io/player/"><b>▶ Try it in your browser</b></a></p>

- **Small.** WebGL2, no dependencies, about 57 KB gzipped.
- **Talks and copies you.** Lip sync from a mic, audio or video, and webcam face tracking. Both run in the browser and load only when you use them.
- **Feels alive.** It breathes, blinks, looks at your pointer, and its long hair swings. You can tune the feel while it plays.
- **Plays well with others.** LivLiv, VRM, PNGTuber and layered PSD characters on one API, plus full-body characters that stand on the ground. A layered PSD needs no rigging: its eyes blink and follow your pointer, its head turns, its mouth talks, and the file stays in the browser. [Try it with your own file →](https://livliv-dev.github.io/player/example/import.html)

## Quick start

```sh
npm i @livliv-dev/player
```

```js
import { Player } from '@livliv-dev/player'

const player = new Player(document.querySelector('canvas'))
await player.load('https://livliv-dev.github.io/player/characters/v05.livliv')   // Lilith
player.act('nod')
```

That's it, she's on your page. A couple more tricks:

```js
// talk: the mouth moves with the sound
import { createSpeech } from '@livliv-dev/player/voice'
const speech = createSpeech(player)
button.onclick = () => { speech.unlock(); speech.say('/hello.mp3') }

// copy your face from the webcam (needs @mediapipe/tasks-vision)
import { startFaceTracking } from '@livliv-dev/player/tracking'
await startFaceTracking(player)
```

VRM and PNGTuber characters go through `BodyPlayer`, same API. Expressions, actions, feel settings, recorded poses and
the rest are in [API.md](API.md); the `.livliv` format is in [FORMAT.md](FORMAT.md).

### Your own layered PSD

```js
import { Player } from '@livliv-dev/player'
import { loadAny } from '@livliv-dev/player/import'

const player = new Player(document.querySelector('canvas'))
await loadAny(player, input.files[0])   // a layered .psd: it plays right away
```

Name each layer by what it holds (`front hair`, `back hair`, `eyewhite`, `irides`, `eyelash`, `eyebrow`, `mouth`, …,
or the same in 中文, 日本語 or 한국어) and the player finds the face. With no closed-eye layer, it closes the eyes onto
their lashes. With one mouth, it makes the others. A folder or ZIP of part PNGs and a `.k2d` work too, and
`packLivLiv()` saves the result as a `.livliv`. New in 0.7: how files are read may still change in 0.7.x.

## Meet the cast

23 characters, free to use with credit. Click one to play it in the demo; the id under it downloads its `.livliv`.

<table>
  <tr>
    <td align="center"><a href="https://livliv-dev.github.io/player/example/demo.html?model=../characters/v05/"><img src="characters/v05/cover.webp" width="110" alt="Lilith"></a><br><b>Lilith</b><br><a href="https://livliv-dev.github.io/player/characters/v05.livliv"><code>v05</code></a></td>
    <td align="center"><a href="https://livliv-dev.github.io/player/example/demo.html?model=../characters/d03/"><img src="characters/d03/cover.webp" width="110" alt="Nana"></a><br><b>Nana</b><br><a href="https://livliv-dev.github.io/player/characters/d03.livliv"><code>d03</code></a></td>
    <td align="center"><a href="https://livliv-dev.github.io/player/example/demo.html?model=../characters/v03/"><img src="characters/v03/cover.webp" width="110" alt="Mira"></a><br><b>Mira</b><br><a href="https://livliv-dev.github.io/player/characters/v03.livliv"><code>v03</code></a></td>
    <td align="center"><a href="https://livliv-dev.github.io/player/example/demo.html?model=../characters/v07/"><img src="characters/v07/cover.webp" width="110" alt="Stella"></a><br><b>Stella</b><br><a href="https://livliv-dev.github.io/player/characters/v07.livliv"><code>v07</code></a></td>
    <td align="center"><a href="https://livliv-dev.github.io/player/example/demo.html?model=../characters/v01/"><img src="characters/v01/cover.webp" width="110" alt="Aster"></a><br><b>Aster</b><br><a href="https://livliv-dev.github.io/player/characters/v01.livliv"><code>v01</code></a></td>
    <td align="center"><a href="https://livliv-dev.github.io/player/example/demo.html?model=../characters/k01/"><img src="characters/k01/cover.webp" width="110" alt="Sena"></a><br><b>Sena</b><br><a href="https://livliv-dev.github.io/player/characters/k01.livliv"><code>k01</code></a></td>
  </tr>
  <tr>
    <td align="center"><a href="https://livliv-dev.github.io/player/example/demo.html?model=../characters/char06/"><img src="characters/char06/cover.webp" width="110" alt="Aoi"></a><br><b>Aoi</b><br><a href="https://livliv-dev.github.io/player/characters/char06.livliv"><code>char06</code></a></td>
    <td align="center"><a href="https://livliv-dev.github.io/player/example/demo.html?model=../characters/v06/"><img src="characters/v06/cover.webp" width="110" alt="Usa"></a><br><b>Usa</b><br><a href="https://livliv-dev.github.io/player/characters/v06.livliv"><code>v06</code></a></td>
    <td align="center"><a href="https://livliv-dev.github.io/player/example/demo.html?model=../characters/s01/"><img src="characters/s01/cover.webp" width="110" alt="Hana"></a><br><b>Hana</b><br><a href="https://livliv-dev.github.io/player/characters/s01.livliv"><code>s01</code></a></td>
    <td align="center"><a href="https://livliv-dev.github.io/player/example/demo.html?model=../characters/d01/"><img src="characters/d01/cover.webp" width="110" alt="Yui"></a><br><b>Yui</b><br><a href="https://livliv-dev.github.io/player/characters/d01.livliv"><code>d01</code></a></td>
    <td align="center"><a href="https://livliv-dev.github.io/player/example/demo.html?model=../characters/d03ft/"><img src="characters/d03ft/cover.webp" width="110" alt="Nana"></a><br><b>Nana <sub>(refined)</sub></b><br><a href="https://livliv-dev.github.io/player/characters/d03ft.livliv"><code>d03ft</code></a></td>
    <td align="center"><a href="https://livliv-dev.github.io/player/example/demo.html?model=../characters/char07/"><img src="characters/char07/cover.webp" width="110" alt="Sora"></a><br><b>Sora</b><br><a href="https://livliv-dev.github.io/player/characters/char07.livliv"><code>char07</code></a></td>
  </tr>
  <tr>
    <td align="center"><a href="https://livliv-dev.github.io/player/example/demo.html?model=../characters/k02/"><img src="characters/k02/cover.webp" width="110" alt="Elio"></a><br><b>Elio</b><br><a href="https://livliv-dev.github.io/player/characters/k02.livliv"><code>k02</code></a></td>
    <td align="center"><a href="https://livliv-dev.github.io/player/example/demo.html?model=../characters/d02/"><img src="characters/d02/cover.webp" width="110" alt="Leo"></a><br><b>Leo</b><br><a href="https://livliv-dev.github.io/player/characters/d02.livliv"><code>d02</code></a></td>
    <td align="center"><a href="https://livliv-dev.github.io/player/example/demo.html?model=../characters/v04/"><img src="characters/v04/cover.webp" width="110" alt="Kai"></a><br><b>Kai</b><br><a href="https://livliv-dev.github.io/player/characters/v04.livliv"><code>v04</code></a></td>
    <td align="center"><a href="https://livliv-dev.github.io/player/example/demo.html?model=../characters/w01/"><img src="characters/w01/cover.webp" width="110" alt="Max"></a><br><b>Max</b><br><a href="https://livliv-dev.github.io/player/characters/w01.livliv"><code>w01</code></a></td>
    <td align="center"><a href="https://livliv-dev.github.io/player/example/demo.html?model=../characters/p01/"><img src="characters/p01/cover.webp" width="110" alt="Kujira"></a><br><b>Kujira</b><br><a href="https://livliv-dev.github.io/player/characters/p01.livliv"><code>p01</code></a></td>
    <td align="center"><a href="https://livliv-dev.github.io/player/example/demo.html?model=../characters/p02/"><img src="characters/p02/cover.webp" width="110" alt="Kujira Q"></a><br><b>Kujira Q</b><br><a href="https://livliv-dev.github.io/player/characters/p02.livliv"><code>p02</code></a></td>
  </tr>
  <tr>
    <td align="center"><a href="https://livliv-dev.github.io/player/example/demo.html?model=../characters/p03/"><img src="characters/p03/cover.webp" width="110" alt="Pen"></a><br><b>Pen</b><br><a href="https://livliv-dev.github.io/player/characters/p03.livliv"><code>p03</code></a></td>
    <td align="center"><a href="https://livliv-dev.github.io/player/example/demo.html?model=../characters/f05/"><img src="characters/f05/cover.webp" width="110" alt="Tsubaki"></a><br><b>Tsubaki</b><br><a href="https://livliv-dev.github.io/player/characters/f05.livliv"><code>f05</code></a><br><sub>full body</sub></td>
    <td align="center"><a href="https://livliv-dev.github.io/player/example/demo.html?model=../characters/f06/"><img src="characters/f06/cover.webp" width="110" alt="Neve"></a><br><b>Neve</b><br><a href="https://livliv-dev.github.io/player/characters/f06.livliv"><code>f06</code></a><br><sub>full body</sub></td>
    <td align="center"><a href="https://livliv-dev.github.io/player/example/demo.html?model=../characters/f07/"><img src="characters/f07/cover.webp" width="110" alt="Juno"></a><br><b>Juno</b><br><a href="https://livliv-dev.github.io/player/characters/f07.livliv"><code>f07</code></a><br><sub>full body</sub></td>
    <td align="center"><a href="https://livliv-dev.github.io/player/example/demo.html?model=../characters/f08/"><img src="characters/f08/cover.webp" width="110" alt="Viola"></a><br><b>Viola</b><br><a href="https://livliv-dev.github.io/player/characters/f08.livliv"><code>f08</code></a><br><sub>full body</sub></td>
    <td></td>
  </tr>
</table>

Load one by URL, `https://livliv-dev.github.io/player/characters/<id>.livliv` (served with CORS), or copy its folder
from [`characters/`](characters/) next to your page. [`index.json`](https://livliv-dev.github.io/player/characters/index.json)
lists them all. Each has a `cover.webp` to show while it loads (the `poster` option), and full-body characters pick
their shot with `player.view.fit`: `'frame'`, `'knee'` or `'whole'`.

Want your own? Bring a layered PSD, a PNGTuber (two pictures) or a VRM, or make one from a single picture on
[livliv.ai](https://livliv.ai) and download its `.livliv`.

## What's new

**0.7**: your layered PSD plays. Its eyes blink and follow, its mouth talks, even from a file with one mouth and no
closed eyes. Animal ears twitch and cheeks can be pinched, viewers switch parts on and off, and the mouth follows the
words it says (Chinese for now). Pages written for 0.6 just work. Everything is in the [changelog](CHANGELOG.md) and
the [releases](https://github.com/livliv-dev/player/releases).

## Made by LivLiv

We want the art of creating characters to belong to everyone.

We're open-sourcing our AI tools for character creation, [the player and its playback protocol](https://github.com/livliv-dev/player),
and [a stage where your characters can meet an audience](https://github.com/livliv-dev/stage).
Made something with it? Show us on [Discord](https://discord.gg/ac5qF36T2H) or [X](https://x.com/livliv_ai).

## Plays well with

`@livliv-dev/player/import` parses layered `.psd` files, `.k2d` bundles, and layered character folders client-side from open-source character tools:

- **[LangCore Live2D Studio](https://github.com/Misakago/langcore-live2d-studio)** — 47-layer Nano Banana 3 studio with its own WebGL2 physics preview and local 52-point face tracking.
- **[live2d-forge](https://github.com/pengx17/live2d-forge)** — CLI pipeline turning a single illustration into layered PSDs and `.k2d` character bundles.
- **[KomaRig](https://github.com/haskaomni/koma-rig)** — Browser workbench for splitting parts, rigging, and exporting layered character packs.
- **[Live2D-Parts-Splitter](https://github.com/sayaka-aiart/Live2D-Parts-Splitter)** — High-resolution Nano Banana 3 splitter exporting up to 70 layers as 2K–8K PSDs and `.l2dproj.zip` packs.
- **[i-See-through](https://github.com/atemoyacode-sudo/i-See-through)** — Fast local CPU splitter (four compact ONNX models) exporting 24 See-through layers and depth maps without a GPU or API key.
- **[live2d-from-image](https://github.com/shino369/live2d-from-image)** — Agent Skill and CLI pipeline for layer alignment, overlap QA, and building full `.moc3` / VTube Studio rigs via PSD2Live.
- **[daisy-live2d-studio](https://github.com/mycyg/daisy-live2d-studio)** — 54-layer browser studio exporting structured part folders and project ZIPs.
- **[nano-live2d-studio](https://github.com/Return7-T/nano-live2d-studio)** — 38-layer decomposition studio with transparent desktop pet and OBS source modes.
- **[nano-banana-3-live2d-rig](https://github.com/fanhhh1103/nano-banana-3-live2d-rig)** — 25-part RGBA splitter paired with a zero-dependency WebGL2 viewer.
- **[Lobe Live2D Editor](https://github.com/lobehub/lobe-live2d-editor)** — Browser Live2D-style character studio with optional Nano Banana 3 layer splitting.
- **[Live2D-like](https://github.com/kumi0708/Live2D-like)** — Lightweight mesh-deformation viewer with FFT-based automatic part alignment.
- **[nanobanana3-live2d-playground](https://github.com/VITASID57/nanobanana3-live2d-playground)** — Interactive Nano Banana 3 transparent-layer playground with sidecar closed-eye layers and 3D layer inspection.

All imports run locally in the browser. Bring your own artwork and follow each project's licence.

<details>
<summary><b>The fine print</b>: character licence, AI, Live2D, embedding, developing</summary>

### The characters' licence

Most featured characters were made by LivLiv: use them free with credit ("Characters: LivLiv (livliv.ai)"),
commercially too if you are an individual. Don't sell them or merchandise made from them, and don't train AI models on
them. They are **not** covered by the Apache License; the terms are in [characters/LICENSE.md](characters/LICENSE.md).
Kujira, Kujira Q and Pen come from other people's work, with their own terms in
[characters/CREDITS.md](characters/CREDITS.md). The npm package is the player alone: copy the characters you use next to
your page, with their licence.

### Made with AI

Making a character on livliv.ai uses AI, and the featured characters were made there too. Kujira, Kujira Q and Pen adapt
other people's characters, and refined Nana (`d03ft`) has swinging parts and head-turn keyforms added with LivLiv's own
tools. When you show a character made with LivLiv in public, say that AI was used to make it, and don't present it as
hand-drawn or hand-rigged. A package's `meta.author` and `meta.license` record who made it and on what terms: keep them
and follow them.

The player itself only plays. It calls no AI service and reads only the files you point it at. Face tracking runs
Google's MediaPipe in the browser, and camera images stay on the device; [API.md](API.md) has the networking details.

### Not Live2D

LivLiv Player and the `.livliv` format are LivLiv's own work. They use no Live2D software or Cubism SDK and don't read
`.moc3` or `.cmo3` files. "Live2D" is a trademark of Live2D Inc.; LivLiv is not affiliated with it.

### Embed without code

```html
<iframe src="https://livliv.ai/live/k01" width="480" height="640" allow="camera; microphone"
  style="border:0;background:transparent"></iframe>
```

The `/live/<id>` page has a transparent background and works as an OBS Browser Source too.

### Develop

```sh
git clone https://github.com/livliv-dev/player
cd player
npm install
npm run check          # types
npm run build          # dist/: the entries (ES modules), chunks/ and types/
npm test               # unit and fuzz tests (Node 22.18 or newer, no browser)
npm run test:browser   # every featured character in headless Chromium; once: npx playwright-core install chromium-headless-shell
npm run test:engines   # a sample on Firefox and WebKit; once: npx playwright-core install firefox webkit
```

Then serve the folder and open `/example/demo.html` (`?model=../characters/<id>/` picks a character);
`/example/png.html` and `/example/vrm.html` show a PNGTuber and a VRM. `src/runtime/` is the renderer and motion code
livliv.ai runs. See [CONTRIBUTING.md](.github/CONTRIBUTING.md); security reports go to [SECURITY.md](.github/SECURITY.md).

### Browser support

WebGL2 and ES2023: Chrome / Edge 97+, Firefox 104+, Safari 15.4+. Tested on current desktop browsers, not yet on phones.

### License

The code is under the [Apache License 2.0](LICENSE) (see also [NOTICE](NOTICE)). The featured characters have their own
licence, [characters/LICENSE.md](characters/LICENSE.md). You may keep the LivLiv name and logo in your own versions, as
long as they don't claim to be the official one.

### Thanks

Thanks to 上善无形, ZipZipPipe and 贱兔死顺盖, whose characters Kujira, Kujira Q and Pen are based on: see
[characters/CREDITS.md](characters/CREDITS.md).

</details>

<p align="center">
  <img src="characters/v05/avatar.webp" width="48" alt="Lilith"> <img src="characters/d03/avatar.webp" width="48" alt="Nana"> <img src="characters/v03/avatar.webp" width="48" alt="Mira"><br>
  <sub>That's the tour. Go make something cute.</sub>
</p>

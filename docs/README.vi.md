<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../media/livliv-player-wordmark-white.svg">
    <img alt="LivLiv Player" src="../media/livliv-player-wordmark-2000.png" width="360">
  </picture>
</p>

<p align="center"><b>Nhân vật anime biết thở, chớp mắt và nói chuyện, ngay trên trang web của bạn.</b><br>
Một trình phát WebGL2 nhỏ gọn cho nhân vật LivLiv, VRM và PSD nhiều lớp. Vài dòng code, kèm sẵn 23 nhân vật để bắt đầu.</p>

<p align="center">
  <a href="https://trendshift.io/repositories/338605?utm_source=trendshift-badge&amp;utm_medium=badge&amp;utm_campaign=badge-trendshift-338605" target="_blank" rel="noopener noreferrer"><img src="https://trendshift.io/api/badge/trendshift/repositories/338605/daily?language=TypeScript" alt="livliv-dev%2Fplayer | Trendshift" width="250" height="55"/></a><br>
  <a href="https://www.npmjs.com/package/@livliv-dev/player"><img alt="npm" src="https://img.shields.io/npm/v/@livliv-dev/player?color=ff6fae"></a>
  <a href="../LICENSE"><img alt="License: Apache-2.0" src="https://img.shields.io/badge/license-Apache--2.0-a98bff"></a>
</p>

<p align="center"><a href="../README.md">English</a> · <a href="README.zh-CN.md">中文</a> · <a href="README.ja.md">日本語</a> · <b>Tiếng Việt</b></p>

<p align="center"><img src="../media/demo.gif" alt="Các nhân vật nổi bật đang thở, chớp mắt, quay đầu và nói chuyện" width="720"></p>

<p align="center"><a href="https://livliv-dev.github.io/player/"><b>▶ Thử ngay trên trình duyệt</b></a></p>

- **Nhỏ gọn.** WebGL2, không phụ thuộc thư viện ngoài, khoảng 57 KB sau khi nén gzip.
- **Biết nói, biết bắt chước bạn.** Nhép môi theo microphone, audio hoặc video, và theo dõi khuôn mặt qua webcam. Cả hai chạy trong trình duyệt và chỉ được tải khi bạn dùng tới.
- **Sống động.** Biết thở, chớp mắt, nhìn theo con trỏ chuột, tóc dài còn đung đưa. Cảm giác chuyển động chỉnh được ngay khi đang phát.
- **Dễ hòa hợp.** Nhân vật LivLiv, VRM, PNGTuber và PSD nhiều lớp dùng chung một API, còn nhân vật toàn thân thì đứng vững trên mặt đất. PSD nhiều lớp không cần rigging: mắt chớp và nhìn theo con trỏ chuột, đầu quay, miệng nói, và file chỉ nằm trong trình duyệt. [Thử với file của bạn →](https://livliv-dev.github.io/player/example/import.html)

## Bắt đầu nhanh

```sh
npm i @livliv-dev/player
```

```js
import { Player } from '@livliv-dev/player'

const player = new Player(document.querySelector('canvas'))
await player.load('https://livliv-dev.github.io/player/characters/v05.livliv')   // Lilith
player.act('nod')
```

Vậy là xong, cô ấy đã có mặt trên trang của bạn. Thêm vài chiêu nữa:

```js
// nói chuyện: miệng cử động theo âm thanh
import { createSpeech } from '@livliv-dev/player/voice'
const speech = createSpeech(player)
button.onclick = () => { speech.unlock(); speech.say('/hello.mp3') }

// bắt chước khuôn mặt bạn qua webcam (cần @mediapipe/tasks-vision)
import { startFaceTracking } from '@livliv-dev/player/tracking'
await startFaceTracking(player)
```

Nhân vật VRM và PNGTuber đi qua `BodyPlayer`, cùng một API. Biểu cảm, hành động, cài đặt cảm giác, tư thế ghi lại và những thứ khác có trong [API.md](../API.md) (tiếng Anh); định dạng `.livliv` có trong [FORMAT.md](../FORMAT.md).

### PSD nhiều lớp của riêng bạn

```js
import { Player } from '@livliv-dev/player'
import { loadAny } from '@livliv-dev/player/import'

const player = new Player(document.querySelector('canvas'))
await loadAny(player, input.files[0])   // một file .psd nhiều lớp: phát được ngay
```

Đặt tên mỗi lớp theo thứ nó chứa (`front hair`, `back hair`, `eyewhite`, `irides`, `eyelash`, `eyebrow`, `mouth`, …, hoặc bằng tiếng Trung, tiếng Nhật hay tiếng Hàn) là trình phát tìm ra khuôn mặt. Không có lớp mắt nhắm thì nó khép mắt xuống hàng mi. Chỉ có một cái miệng thì nó tự làm ra các khẩu hình còn lại. Thư mục hoặc ZIP chứa các PNG bộ phận và file `.k2d` cũng dùng được, còn `packLivLiv()` lưu kết quả thành file `.livliv`. Mới có từ 0.7: cách đọc file có thể còn thay đổi trong các bản 0.7.x.

## Làm quen với dàn nhân vật

23 nhân vật, dùng miễn phí kèm ghi công. Bấm vào một nhân vật để xem cô ấy chuyển động trong bản demo; id bên dưới để tải file `.livliv`.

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
    <td align="center"><a href="https://livliv-dev.github.io/player/example/demo.html?model=../characters/d03ft/"><img src="../characters/d03ft/cover.webp" width="110" alt="Nana"></a><br><b>Nana <sub>(bản tinh chỉnh)</sub></b><br><a href="https://livliv-dev.github.io/player/characters/d03ft.livliv"><code>d03ft</code></a></td>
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
    <td align="center"><a href="https://livliv-dev.github.io/player/example/demo.html?model=../characters/f05/"><img src="../characters/f05/cover.webp" width="110" alt="Tsubaki"></a><br><b>Tsubaki</b><br><a href="https://livliv-dev.github.io/player/characters/f05.livliv"><code>f05</code></a><br><sub>toàn thân</sub></td>
    <td align="center"><a href="https://livliv-dev.github.io/player/example/demo.html?model=../characters/f06/"><img src="../characters/f06/cover.webp" width="110" alt="Neve"></a><br><b>Neve</b><br><a href="https://livliv-dev.github.io/player/characters/f06.livliv"><code>f06</code></a><br><sub>toàn thân</sub></td>
    <td align="center"><a href="https://livliv-dev.github.io/player/example/demo.html?model=../characters/f07/"><img src="../characters/f07/cover.webp" width="110" alt="Juno"></a><br><b>Juno</b><br><a href="https://livliv-dev.github.io/player/characters/f07.livliv"><code>f07</code></a><br><sub>toàn thân</sub></td>
    <td align="center"><a href="https://livliv-dev.github.io/player/example/demo.html?model=../characters/f08/"><img src="../characters/f08/cover.webp" width="110" alt="Viola"></a><br><b>Viola</b><br><a href="https://livliv-dev.github.io/player/characters/f08.livliv"><code>f08</code></a><br><sub>toàn thân</sub></td>
    <td></td>
  </tr>
</table>

Tải thẳng bằng URL: `https://livliv-dev.github.io/player/characters/<id>.livliv` (có CORS), hoặc chép thư mục của nhân vật trong [`characters/`](../characters/) đặt cạnh trang của bạn. [`index.json`](https://livliv-dev.github.io/player/characters/index.json) liệt kê tất cả. Mỗi nhân vật có một `cover.webp` để hiện trong lúc tải (tùy chọn `poster`), còn nhân vật toàn thân chọn khung hình bằng `player.view.fit`: `'frame'`, `'knee'` hoặc `'whole'`.

Muốn nhân vật của riêng mình? Mang theo một file PSD nhiều lớp, ảnh PNGTuber (hai ảnh là đủ) hoặc một VRM, hoặc tạo một nhân vật từ một bức ảnh trên [livliv.ai](https://livliv.ai) rồi tải file `.livliv` của nó.

## Có gì mới

**0.7**: PSD nhiều lớp của bạn phát được ngay. Mắt chớp và nhìn quanh, miệng nói, kể cả khi file chỉ có một cái miệng và không có mắt nhắm. Tai thú khẽ giật, má véo được, người xem bật tắt được các bộ phận, còn miệng nhép theo chữ của câu thoại (hiện chỉ tiếng Trung). Trang viết cho 0.6 vẫn chạy như cũ. Xem chi tiết trong [changelog](../CHANGELOG.md) và [releases](https://github.com/livliv-dev/player/releases).

## Do LivLiv làm ra

Chúng tôi mong ai cũng có thể tạo nên nhân vật từ trí tưởng tượng của chính mình.

Chúng tôi đang mở mã nguồn cho bộ công cụ tạo nhân vật bằng AI, [trình phát và giao thức phát đi kèm](https://github.com/livliv-dev/player), cùng [một sân khấu để những nhân vật ấy ra mắt khán giả](https://github.com/livliv-dev/stage). Làm được gì hay ho? Khoe với chúng tôi trên [Discord](https://discord.gg/ac5qF36T2H) hoặc [X](https://x.com/livliv_ai) nhé.

## Tương thích hệ sinh thái

`@livliv-dev/player/import` đọc trực tiếp file `.psd` phân lớp, gói `.k2d` và thư mục nhân vật ngay trên trình duyệt từ các công cụ mã nguồn mở sau:

- **[LangCore Live2D Studio](https://github.com/Misakago/langcore-live2d-studio)** — Studio tách 47 lớp bằng Nano Banana 3 kèm xem trước vật lý WebGL2 và theo dõi khuôn mặt 52 điểm cục bộ.
- **[live2d-forge](https://github.com/pengx17/live2d-forge)** — Công cụ CLI chuyển một tranh minh họa thành PSD phân lớp và gói nhân vật `.k2d`.
- **[KomaRig](https://github.com/haskaomni/koma-rig)** — Không gian làm việc trên trình duyệt để tách bộ phận, gắn khung và xuất gói tài nguyên phân lớp.
- **[Live2D-Parts-Splitter](https://github.com/sayaka-aiart/Live2D-Parts-Splitter)** — Công cụ tách lớp Nano Banana 3 độ phân giải cao, xuất tối đa 70 lớp ở định dạng PSD 2K–8K và `.l2dproj.zip`.
- **[i-See-through](https://github.com/atemoyacode-sudo/i-See-through)** — Bộ tách lớp chạy nhanh trên CPU cục bộ (4 mô hình ONNX gọn nhẹ), xuất 24 lớp See-through và bản đồ độ sâu mà không cần GPU hay API key.
- **[live2d-from-image](https://github.com/shino369/live2d-from-image)** — Agent Skill và pipeline CLI cho căn chỉnh lớp, kiểm tra chồng lấn và rig đầy đủ ra `.moc3` / VTube Studio qua PSD2Live.
- **[daisy-live2d-studio](https://github.com/mycyg/daisy-live2d-studio)** — Studio 54 lớp trên trình duyệt hỗ trợ xuất thư mục bộ phận và file ZIP dự án.
- **[nano-live2d-studio](https://github.com/Return7-T/nano-live2d-studio)** — Studio tách 38 lớp hỗ trợ chế độ thú cưng màn hình trong suốt và nguồn OBS.
- **[nano-banana-3-live2d-rig](https://github.com/fanhhh1103/nano-banana-3-live2d-rig)** — Công cụ tách 25 bộ phận RGBA đi kèm trình xem WebGL2 không phụ thuộc thư viện ngoài.
- **[Lobe Live2D Editor](https://github.com/lobehub/lobe-live2d-editor)** — Studio nhân vật phong cách Live2D trên trình duyệt với tùy chọn tách lớp Nano Banana 3.
- **[Live2D-like](https://github.com/kumi0708/Live2D-like)** — Trình xem biến dạng lưới và vật lý lò xo gọn nhẹ, tự động căn chỉnh vị trí bộ phận bằng FFT.
- **[nanobanana3-live2d-playground](https://github.com/VITASID57/nanobanana3-live2d-playground)** — Sân chơi lớp trong suốt Nano Banana 3 với lớp nhắm mắt vẽ tay và chế độ soi cấu trúc lớp 3D.

Mọi quá trình nhập đều chỉ phân tích định dạng ngay trên trình duyệt. Hãy dùng tác phẩm của riêng bạn và tuân thủ giấy phép của từng dự án.

<details>
<summary><b>Điều khoản nhỏ</b>: giấy phép nhân vật, AI, Live2D, nhúng, phát triển</summary>

### Giấy phép của các nhân vật

Hầu hết nhân vật nổi bật do LivLiv tạo ra: bạn được dùng miễn phí kèm ghi công ("Characters: LivLiv (livliv.ai)"), cá nhân cũng được dùng thương mại; không được bán chính các nhân vật hay hàng hóa làm từ chúng, và không được dùng chúng để huấn luyện mô hình AI. Các nhân vật này **không** thuộc phạm vi Giấy phép Apache; điều khoản có trong [characters/LICENSE.md](../characters/LICENSE.md). Kujira, Kujira Q và Pen dựa trên tác phẩm của người khác, với điều khoản riêng trong [characters/CREDITS.md](../characters/CREDITS.md). Gói npm chỉ có trình phát: hãy chép những nhân vật bạn dùng, kèm giấy phép, vào cạnh trang của bạn.

### Về AI

Việc tạo nhân vật trên livliv.ai có dùng AI, và các nhân vật nổi bật cũng được tạo ở đó. Kujira, Kujira Q và Pen phỏng theo nhân vật của người khác; Nana bản tinh chỉnh (`d03ft`) còn có thêm các bộ phận đung đưa và keyform xoay đầu, được thêm bằng công cụ của chính LivLiv. Khi bạn trình bày công khai một nhân vật được tạo bằng LivLiv, hãy nói rõ nhân vật đó được tạo bằng AI, và đừng trình bày nó như được vẽ tay hay rig thủ công. `meta.author` và `meta.license` của một gói ghi lại ai đã tạo gói đó và với điều khoản nào: hãy giữ nguyên các trường này và tuân theo chúng.

Bản thân trình phát chỉ phát: nó không gọi dịch vụ AI nào và chỉ đọc các file bạn chỉ định. Theo dõi khuôn mặt chạy MediaPipe của Google trong trình duyệt, và hình ảnh camera không rời khỏi thiết bị; chi tiết về kết nối mạng có trong [API.md](../API.md).

### Không phải Live2D

LivLiv Player và định dạng `.livliv` là sản phẩm của chính LivLiv. Chúng không dùng phần mềm Live2D hay Cubism SDK và không đọc file `.moc3` hay `.cmo3`. "Live2D" là nhãn hiệu của Live2D Inc.; LivLiv không liên kết với công ty đó.

### Nhúng không cần code

```html
<iframe src="https://livliv.ai/live/k01" width="480" height="640" allow="camera; microphone"
  style="border:0;background:transparent"></iframe>
```

Trang `/live/<id>` có nền trong suốt và dùng được làm Browser Source trong OBS.

### Phát triển

```sh
git clone https://github.com/livliv-dev/player
cd player
npm install
npm run check          # kiểm tra kiểu
npm run build          # dist/: các entry (ES modules), chunks/ và types/
npm test               # unit test và fuzz test (Node 22.18 trở lên, không cần trình duyệt)
npm run test:browser   # vẽ mọi nhân vật nổi bật trong headless Chromium; chạy một lần trước: npx playwright-core install chromium-headless-shell
npm run test:engines   # một mẫu trên Firefox và WebKit; chạy một lần trước: npx playwright-core install firefox webkit
```

Sau đó chạy thư mục này bằng một static server bất kỳ và mở `/example/demo.html` (`?model=../characters/<id>/` để chọn nhân vật); `/example/png.html` và `/example/vrm.html` là PNGTuber và VRM. `src/runtime/` là code renderer và chuyển động mà livliv.ai đang chạy. Xem [CONTRIBUTING.md](../.github/CONTRIBUTING.md); báo cáo bảo mật: [SECURITY.md](../.github/SECURITY.md).

### Trình duyệt hỗ trợ

WebGL2 và ES2023: Chrome / Edge 97+, Firefox 104+, Safari 15.4+. Đã kiểm tra trên các phiên bản mới nhất của trình duyệt desktop, chưa kiểm tra trên điện thoại.

### Giấy phép

Code thuộc [Giấy phép Apache 2.0](../LICENSE) (xem thêm [NOTICE](../NOTICE)). Các nhân vật nổi bật có giấy phép riêng, [characters/LICENSE.md](../characters/LICENSE.md). Bạn có thể giữ tên và logo LivLiv trong phiên bản của mình, miễn là không tự nhận là bản chính thức.

### Cảm ơn

Cảm ơn 上善无形, ZipZipPipe và 贱兔死顺盖, các tác giả của nhân vật gốc mà Kujira, Kujira Q và Pen dựa theo: xem chi tiết tại [characters/CREDITS.md](../characters/CREDITS.md).

</details>

<p align="center">
  <img src="../characters/v05/avatar.webp" width="48" alt="Lilith"> <img src="../characters/d03/avatar.webp" width="48" alt="Nana"> <img src="../characters/v03/avatar.webp" width="48" alt="Mira"><br>
  <sub>Giới thiệu đến đây thôi. Đi làm gì đó thật dễ thương nào.</sub>
</p>

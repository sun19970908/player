# p01full（Kujira Full）维护与上游同步指南

`p01full` 是基于上游 `characters/p01`（Kujira，**CC BY-NC-SA 4.0**）制作的 LivLiv 4.1 `full_body` 全身改模版本：

- **画布与比例**：`1536 × 2912`，`p01` 原版全部 73 张非身体贴图 **1:1 无损复用**（水平平移 `DX = 148`），完整保留原版 13 套表情、重绘眉毛、飘逸头发与 `rig.parts` 揉脸物理；`body.webp` 在腰带与纯深蓝前臂区域（`y = 1100..1170`）无痕融合超分后的全身下半身。
- **为什么要独立成 `p01full/` 而不直接改 `p01/`**：保留干净的只读 `characters/p01/`，上游 `livliv-dev/player` 更新 `p01` 时不会与个人改动发生合并冲突，也方便通过脚本自动继承上游新表情与物理参数。

---

## 上游 `p01` 更新后的同步步骤

### 环境依赖

本地重建脚本位于仓库根目录 [scripts/rebuild-p01full.py](../../scripts/rebuild-p01full.py)，需要 Python 3 及以下包：

- `pillow`
- `numpy`
- `opencv-python`

*(本机示例环境可使用 ComfyUI 内置 Python：`G:\ComfyUI-Easy-Install\ComfyUI-Easy-Install\python_embeded\python.exe`。)*

### 方式 A：在本地终端从上游拉取并同步（推荐）

首次若还未配 `upstream`，先确认远端：

```powershell
cd G:\AI\livliv-pet\characters
git remote -v
# 若没有 upstream：
git remote add upstream https://github.com/livliv-dev/player.git
```

同步上游更新并自动重建 `p01full`：

```powershell
cd G:\AI\livliv-pet\characters

# 1. 拉取并合并上游 livliv-dev/player 更新（p01 原封不动，零冲突）
git fetch upstream
git merge upstream/main

# 2. 用最新版 p01 + 现有高清下半身，自动重新生成 p01full
python scripts/rebuild-p01full.py

# 3. 跑校验测试（确认 cover 尺寸/清单/模型字段全部合法）
node --disable-warning=ExperimentalWarning --import ./test/ts.mjs --test test/characters.test.ts test/format.test.ts

# 4. 提交并推回你的 fork（sun19970908/player）
git add characters/p01full
git commit -m "chore(characters): sync p01full with upstream p01"
git push origin main
```

### 方式 B：先在 GitHub 网页点 **Sync fork**

1. 在 `https://github.com/sun19970908/player` 页面点 **Sync fork** → **Update branch**；
2. 本地执行 `git pull origin main`；
3. 接着执行上面第 2～4 步即可。

---

## `rebuild-p01full.py` 会自动处理什么

- 拷贝新版 `characters/p01/textures/*` 除 `body.webp` 外的全部贴图（包括上游新增的表情、嘴型、新图层），以及 `avatar.webp`。
- 读取新版 `p01/model.json`，按 `DX = 148, DY = 0` 自动平移：
  - 所有图层的 `x` / `y` / `pivot`
  - 所有 `anchors`（`head`、`face`、`eyes`、`brows`、`brow_lines`、`jaw`、`chest` 等）
  - 所有 `rig.parts`（揉脸中心、裁剪边界、mask 原点）与 `rig.chains`
- 自动补全并保留 `requires: ["full_body"]`、`rig.lattice: 12`、`anchors.body`、`anchors.frame`、`anchors.hair_bottom_y`。
- 保留现存 `characters/p01full/textures/body.webp` 中 `y >= 1170` 的超分下半身像素，与新版 `p01/textures/body.webp` 在 `y = 1100..1170` 重新融合。
- 重新生成符合 `test/characters.test.ts` 要求的 **`512 × 1024`** `WEBPVP8X` 封面图 `cover.webp`（`< 120 KB`）。

---

## 可选参数与注意事项

- **更换或重新生成下半身底图**：如果以后重画/重新超分了全身底图，可显式传入 `--lower`：

  ```powershell
  python scripts/rebuild-p01full.py --lower path/to/4x_upscaled_fullbody.png
  ```

- **上游大改时的检查点**：如果上游 `p01` 未来更换了服装版型或大幅修改了 `canvas` 尺寸（原版为 `1024 × 1536`），需在运行脚本后启动桌宠实测或抽帧预览，确认 `y = 1100..1170` 腰带/前臂接缝以及 `anchors.body` 关节坐标是否仍对齐。
- **署名与协议**：`p01full` 属于 `p01`（Kujira，CC BY-NC-SA 4.0）的衍生作品，公开发布或分发时须继续沿用 **CC BY-NC-SA 4.0** 并保留原作者署名（`上善无形, ZipZipPipe`；基础模型 `LivLiv`）。

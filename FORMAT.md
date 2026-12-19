# The LivLiv model package, format 4

A LivLiv model is a 2D character cut into layers, with the anchors and rig settings a player needs to move it: head
turns, blinks, gaze, brows, lip sync, breathing, hair that swings, and expressions. This document describes the package
that [livliv.ai](https://livliv.ai) exports and that LivLiv Player (`@livliv-dev/player`) and LivLiv Stage read.

- JSON Schema: [`schema/livliv-model-v4.json`](schema/livliv-model-v4.json) (`model.json`, the newest 4.x) and
  [`schema/livliv-keyforms-v1.json`](schema/livliv-keyforms-v1.json) (`keyforms.json`). Each 4.x from 4.2 on also has
  a copy of its own that stays as it is: [`livliv-model-v4.2.json`](schema/livliv-model-v4.2.json),
  [`livliv-model-v4.3.json`](schema/livliv-model-v4.3.json), [`livliv-model-v4.4.json`](schema/livliv-model-v4.4.json).
- The format before this one: [FORMAT-v3.md](docs/FORMAT-v3.md). Players read it forever.
- Status: 4.4.

The key words MUST, SHOULD and MAY are used as in RFC 2119.

## 1. The package

A package is a folder:

```
model.json        required: the manifest and the rig
textures/*.webp   the layer images (PNG is allowed too), named by the layers
keyforms.json     optional, declared in files.keyforms
avatar.webp       optional, files.avatar
cover.webp        optional, files.cover
preview.webp      optional, files.preview
```

or the folder's contents in one ZIP file with the extension **`.livliv`** (media type
`application/vnd.livliv.model+zip`). Both forms are the same package. Readers recognise a ZIP by its content, not its
name: a `.zip` works too.

ZIP rules:

- Plain PKWARE ZIP: no encryption, no ZIP64 (packages are far below 4 GB). Entry names are UTF-8, use `/`, do not start
  with `/`, contain no `..` or `.` segment, and appear once.
- Writers SHOULD put the files at the root and `model.json` first, store images and `model.json` uncompressed
  (method 0) and MAY deflate `keyforms.json` (method 8; it shrinks about five times).
- Readers MUST read stored entries and SHOULD inflate deflated ones (browsers: `DecompressionStream('deflate-raw')`).
  A reader that cannot inflate MAY play without a deflated `keyforms.json` and MUST refuse other deflated entries.
- Readers SHOULD accept a package whose files sit inside one folder (what a system's "compress folder" makes) and
  ignore `__MACOSX/`, `._*`, `.DS_Store` and `Thumbs.db`.

## 2. `model.json`

All coordinates are pixels of the drawing (`canvas`): origin top left, y down.

| field | type | required | |
|---|---|---|---|
| `format` | `"livliv-model"` | yes | |
| `version` | `4` | yes | the major version (§9) |
| `name` | string | yes | the character's name, at most 64 characters |
| `meta` | object | yes | §3 |
| `requires` | string[] | | features a reader must have to draw the model right (§9): `full_body` for a full-body character (§5), `toggles` for one that must not be drawn without its toggles (§7), else `[]` |
| `files` | object | | the optional files (§4) |
| `canvas` | `[width, height]` | yes | integers, 16–8192 |
| `profile` | object | | §5 |
| `rig` | object | | rig settings (Appendix C); a missing one takes the player's default |
| `tuning` | object | | the owner's feel settings (§5) |
| `brow_style` | object | | 4.3: how the neutral `brows` layer is drawn: `over_bangs_alpha`, its opacity where it crosses the bangs (0–1, 1 when missing), and `curve: [inner, mid, outer]`, a bend at its inner end, middle and outer end (−1 to 1 each, on a model with `anchors.brow_lines`) |
| `toggles` | object[] | | 4.3: the parts the viewer switches on and off, apart from the expressions (§7) |
| `anchors` | object | yes | where the head, face, neck, eyes … are (§5) |
| `expressions` | array | | §6; `[]` when missing |
| `layers` | array | yes | §7, in drawing order (bottom first) |
| `x-*` | any | | extensions; readers ignore them |

No other top-level field is allowed (the schema says `additionalProperties: false` except for `x-*`), so that a
misspelt field is caught instead of silently doing nothing. The same holds inside `meta`, `files`, `profile`, `tuning`,
`anchors`, `rig`, an expression and a layer.

## 3. `meta`

```json
"meta": {
  "generator": { "name": "livliv.ai", "build": "a2926bb" },
  "created": "2026-11-04T08:00:00Z",
  "author": { "name": "Mira" },
  "license": { "id": "LicenseRef-LivLiv-Terms", "url": "https://livliv.ai/terms" },
  "watermark": { "kind": "livliv" }
}
```

| field | |
|---|---|
| `generator` | required. `name`: the tool that wrote the package. `build`: its build (for troubleshooting only; readers MUST NOT change behaviour on it) |
| `created` | when the package was written, UTC, ISO 8601 |
| `author` | `name` (and `url`): the credit the character's owner chose to show. Never an account id or an email address |
| `license` | `id`: an SPDX identifier or expression, or `LicenseRef-…`; `url`: the full terms; `text`: a summary for offline readers. Without it nothing is granted |
| `watermark` | the mark the package asks the player to draw, below |

LivLiv writes two licences today: `LicenseRef-LivLiv-Terms` (a character exported by its owner, used as far as the
owner's plan allows; [livliv.ai/terms](https://livliv.ai/terms)) and `LicenseRef-LivLiv-Samples` (the featured
characters shipped with LivLiv Stage and LivLiv Player: free with credit, commercial use by individuals included; the full text is
`LICENSE.md` beside them).

### The watermark

| `kind` | the player draws |
|---|---|
| `livliv` | the LivLiv logo, light over the character and solid in the bottom-right corner (free-plan exports); with `"center": false`, only the one in the corner (the featured characters) |
| `text` | `text` (at most 24 characters), small, in the bottom-right corner: the owner's own mark |
| `none`, or no `watermark` | nothing |

`center` (optional, `livliv` only, default `true`): `false` leaves out the light logo over the character. A player that
does not know the field draws both, so a package never shows less of the mark than it asks for.

The mark is a request to the player and a condition of the licence, **not copy protection**: the player is open
source, and anyone can change the file or the player. A conforming player draws the mark a package asks for, into its
own output (so screenshots and recordings carry it), and never adds the LivLiv mark to a package that does not ask for
it. Removing the mark is a matter of the licence, and of exporting with `none` (LivLiv's paid plans).

## 4. `files` and other files

`files` names the optional files by what they are for. Each listed file MUST be in the package; readers do not look
for files that are not listed, and writers SHOULD NOT add them. Layer images are not listed here: the layers name them.

| key | |
|---|---|
| `keyforms` | head-turn key poses (`keyforms.json`, its own schema). Without it the character plays on the rig alone |
| `avatar` | a small square picture for round buttons, about 96 px |
| `cover` | the character at rest on a transparent background: file browsers, lists, link previews |
| `preview` | a few seconds of animation (animated WebP) |

Paths are relative to `model.json`, use `/`, and contain no `..`, scheme or drive letter.

## 5. `profile`, `tuning`, `anchors`

`profile`: `{ "id": "anime_half", "facing": "front", "glasses": false }`.

- `id`: the drawing's kind: `anime_half` (anime, half body), `chibi`, `mascot`, `painterly`. A reader treats an id it
  does not know as a generic character.
- `facing` (`front`, `three_quarter`, `side`, `back`) and `glasses`: how the face was drawn. The reference player
  only curves the closing eyelid along the drawn lash line on front-facing faces without glasses. Missing: unknown.
- `eyelids` (4.4): how far the eyelids may be drawn. `open_shut`: the drawing has an open eye and a shut one only,
  and a half-closed lid would uncover skin it does not have (a picture from a 3D render, say). A reader then draws
  each eye wide open or shut, never between: the reference player draws it shut where its openness, after every
  squint (a look, a smile), is below 0.3, so a blink still shows a few shut frames and a narrowed look stays open.
  Missing or `any`: any openness, as before. A reader without it draws the lids half-closed as for any model.

`tuning`: the owner's feel settings, each a number from 0 to 10. A missing one is 1, the usual motion, except the
effects 4.3 adds (the last nine below): a missing one is 0, off, so a model that names none of them plays as before.

| field | |
|---|---|
| `turn`, `nod` | how far the head turns and tilts (and the body with it), and how far it nods on top of that |
| `hair`, `hair_front`, `hair_back` | how freely the hair swings; `hair_front` (the bangs) and `hair_back` (long hair and the swinging pieces) each take the place of `hair` where set |
| `hair_sway` (4.2) | how far long hair swings sideways below the shoulders as the head and body move, times `hair_back` (or `hair`); 0 turns it off |
| `hair_rest` (4.2) | how much long hair lying on the body below the neck goes with the body instead of the head: the share of the head's motion it gives up there, 0..1 (more counts as 1); 0 turns it off, a missing one is 1, not the usual default of the others |
| `breath` | breathing |
| `blink` | how often the idle motion blinks |
| `expr`, `mouth` | how readily face tracking reads a smile; how far face tracking and live lip sync open the mouth |
| `gaze` (4.2) | the share of the iris's travel the eyes use; 1 and above is all of it |
| `fringe` (4.2) | how far the bangs stand off the face: the depth of each `hair_front` layer times this (0 lies on the face). A reader draws a layer of depth `d` at most `max(d, 0.3)` deep |
| `parts` (4.3) | how far the soft parts move (`rig.parts`, Appendix E); more than 2 counts as 2; 0 turns them off, and the picture is as without them |
| `parts_ear`, `parts_cheek`, `parts_mass` (4.3) | each kind's on top of `parts`: the ears' swing and twitches, the cheeks' give, the masses' sway. A kind moves `parts` times its own, at most 2; 0 turns that kind off |
| `lash_bounce` (4.3) | the eyelashes' small bounce at the end of a blink, on a model with lid curves |
| `shading` (4.3) | light and shade as the head and body turn: a gloss gliding over the bangs, shade on the far cheek and the far side of the body, a little depth in the eye sockets |
| `bangs_shadow` (4.3) | the bangs' soft shadow on the forehead |
| `relief` (4.3) | depth as the head turns: the face's (nose, cheeks, eye sockets; glasses stand off it), none on a model with keyforms, which draw the turn themselves; and the shoulders' twist |
| `full_body_wave` (4.3) | a full-body model's hem waves and flares (a skirt layer of its own drapes), and its waist leans into a turn |
| `hair_wave` (4.3) | the hair's left and right sides move on their own, with a wave along the strands |
| `talk_coupling` (4.3) | eyes, brows and cheeks move a little with the mouth while talking and smiling |
| `eye_jelly` (4.3) | the eyes' give when the head moves fast |
| `eye_shine` (4.3) | a switch, `1` on: the eye highlights (`shine_*` layers) follow the gaze, twinkle and stay on the iris through a half-blink, on a model without hair chains too (one with chains has had the first two all along) |

Each of the 4.3 effects but `eye_shine`: 0 or missing is off, 1 the designed strength, 1.5 the most (more counts as
1.5). The reference player plays none of them on a `mascot`. A reader that does not know them draws the model as
without them.

`anchors` (all in canvas pixels):

| field | |
|---|---|
| `head` | `{cx, cy, rx, ry}`: the head ellipse. Required |
| `face` | `[x0, y0, x1, y1]`: the face. Required |
| `neck_y` | where the head meets the neck. Required |
| `top_y`, `bottom_y` | the drawing's first and last row; `bottom_y` at the canvas's bottom edge means the picture is cut there. Required |
| `hair_root_y` | the hairline. Required |
| `collar_y` | the top of a collar or choker |
| `eyes` | the eyes' boxes, image-left first |
| `brows` | the brows' boxes (`null`: not found) |
| `brow_lines` | per brow, sampled at `x`: its lower edge (`bottom`), the lid line (`lid`) and, under opaque bangs, how far it may move (`cap`) |
| `jaw` | `top`, `chin`, and how far the jaw drops at each mouth frame (`half`, `open`, `round`, `wide`) |
| `chest` | `{cx, cy, rx, ry}`: where breathing and the chest spring act |
| `frame`, `body`, `hair_bottom_y` | a full-body character's (below) |

### Full-body characters (4.1)

A full-body character is drawn whole, head to feet, on a tall canvas (LivLiv's are 1536 × 3072), and stands on the
ground: a player keeps its feet there while the upper body moves as a half-body character's does. It has three more
anchors, lists `full_body` in `requires`, and usually pins its mesh lattice (`rig.lattice`, Appendix C):

| field | |
|---|---|
| `frame` | `[x0, y0, x1, y1]`: the head-and-chest window a player shows by default, as a half-body character fills its canvas: at least 16 px wide and tall. It may reach past the canvas's edges (room above the head), by at most the canvas's size |
| `body` | the body's points, each `[x, y, confidence]`: `hip_l`, `hip_r`, `ankle_l`, `ankle_r` (required) and `knee_*`, `shoulder_*`, `elbow_*`, `wrist_*`, `neck`, where `_r` is the character's right, on the viewer's left; `ground_y`, the line the soles stand on (required); `hem_y` and `hem_x` (`[left, right]`), where a skirt or a coat ends (missing: nothing hangs); `conf`, how sure the pose estimate is overall |
| `hair_bottom_y` | the lowest row of the hair: long hair swings with its full weight there, not at the feet |

How the reference player moves one (informative): the upper body turns as one piece above a band at the waist; the
whole figure sways from the ankles, so a sideways move of the face in the camera sways it instead of sliding it; the
hips follow the upper body through a spring and shift their weight a little by themselves; a hem hangs behind them; a
move down crouches the figure (the legs shorten as straight lines, the feet stay) and a talking bob dips the upper body
only; only a hop's flight lifts the whole figure. `bottom_y` here is where the feet end, never a cut edge. A player
shows the `frame` by default, and may offer the whole figure or the figure down to the knees.

A model with `body` has `frame`, its hips lie below `neck_y` and above its ankles, and its face has a width.

## 6. `expressions`

```json
"expressions": [
  { "id": "smile", "label": { "zh": "笑", "zh-Hant": "笑", "en": "Smile", "ja": "笑顔" }, "hotkey": "1" },
  { "id": "shy", "label": { "zh": "害羞", "zh-Hant": "害羞", "en": "Shy", "ja": "照れ" }, "hotkey": "2" },
  { "id": "x_5f2a91", "label": { "zh": "猫猫眼" } }
]
```

- `id` matches `^[a-z][a-z0-9_]{0,31}$`. **An id from the standard list (Appendix A) means the same on every model**,
  so an app can map emotions, hotkeys or a chat's `[shy]` to it. Writers MUST start any other id with `x_`: it is the
  model's own, and an app can show it but not understand it. Readers MUST NOT refuse an id they do not know (the list
  grows, §9).
- `smile` is also the player's `smile` parameter (a camera or a voice can drive it).
- `label` is the name by language: keys are BCP 47 tags (`zh`, `zh-Hant`, `en`, `ja` …), `und` for an unknown
  language. A reader picks the UI language's tag, then its script (`zh-TW` → `zh-Hant`), its language, then `en`, `zh`,
  any, and finally the id. LivLiv writes the four languages for standard ids and only the owner's own words for the
  rest.
- `hotkey`: `1`–`9`, a suggestion; apps may assign their own.
- An expression's layers point to it with `expression`; `blush`, `show`, `hide` and a chain's `bias` are keyed by
  expression ids. LivLiv names them `expr_<id>` and `expr_<id>_brows`, the smile's `expr_smile`.

## 7. `layers`

The array order is the drawing order. Each layer:

| field | |
|---|---|
| `id` | required, `^[A-Za-z][A-Za-z0-9_]{0,63}$`, unique. The reference player compares only three ids literally: `brows`, `glasses`, `face`; everything else goes by `role` |
| `label` | optional names by language, as for expressions (for editors) |
| `texture` | required: `textures/<name>.webp` or `.png`. **The extension is the file's real type** |
| `frames`, `visemes` | the mouth's frames and which mouth shape each one is (`closed half open round wide shut`); `visemes` is required with `frames` |
| `mask` | a mask (the eye whites); MUST be lossless |
| `talk` | an expression as drawn while the character talks (without its own mouth) |
| `brow_tex` | the brows an expression drew, drawn over the bangs |
| `x`, `y`, `w`, `h` | required: the layer's box on the canvas (integers). **Every image of a layer is `w` × `h` pixels**, straight (not premultiplied) alpha. The box lies inside the canvas |
| `group` | required: what it moves with: `head`, `body`, `hair_back`, `hair_side`, `hair_front`, `hair_inner`. A reader refuses a group it does not know |
| `depth` | parallax on a head turn (default 0): front hair positive, back hair negative |
| `role` | what the player does with it (Appendix B). A role a reader does not know is drawn as a plain layer |
| `expression` | required for roles `expr` and `expr_brows`: the expression the layer belongs to |
| `pivot`, `clip`, `range` | a pivot point; the layer that clips this one (an iris by its eye's whites); how far an iris moves (px, horizontal and vertical) |
| `brows` | `"redrawn"`: this expression drew its own brows, so the neutral `brows` layer fades out with it |
| `bones`, `rigid` | the `rig.chains` that bend this layer; the point the whole layer hangs from |
| `blush`, `show`, `hide` | opacity weighted by expressions |
| `toggle`, `toggle_show` | 4.3: the toggle slot it belongs to, and its expressions as a toggle layer (below) |
| `fall`, `fall_end` | where front / side hair's parallax starts and stops fading (shares of the head ellipse) |

`L` and `R` in ids and roles are the **image's** left and right, not the character's.

### Toggles (4.3)

`toggles` lists the parts the viewer switches on and off, apart from the expressions: a hat, glasses, another eye
highlight. A slot: `id` (`^[A-Za-z0-9_-]{1,64}$`), `group` (at most one slot of a group is on: switching one on switches
the others off), `default` (on when the model loads; `true` when missing, and in a group only the first that says so),
`label` (names by language, as for expressions) and `hotkey` (`1`–`9`, a suggestion).

```json
"toggles": [{ "id": "hat", "label": { "en": "Hat", "zh": "帽子" } }, { "id": "bow_a", "group": "bow" }, { "id": "bow_b", "group": "bow", "default": false }],
"layers": [
  { "id": "hair_top", "toggle": "!hat", … },
  { "id": "x_hat", "toggle": "hat", "show": { "x_toggle": 1 }, … }
]
```

A layer names its slot in `toggle`, and is drawn while the slot is on; written `!<id>`, while it is off (the hair a hat
covers). A slot `toggles` does not declare is off. A reader before 4.3 knows no toggles and would draw every variant
at once, so a layer drawn only while its slot is on carries `"show": { "x_toggle": 1 }`: no expression has that id,
so such a reader never draws it, and a reader of toggles leaves that key out of `show`. The layer's expressions go in
`toggle_show`, weighted as `show`, not in `show`, where an older reader would draw the layer with them. A `!<id>`
layer needs neither: an older reader draws the model as with every slot off. A model that must not be drawn that way
lists `toggles` in `requires`.

## 8. Validity beyond the schema

Writers MUST produce, and readers MAY refuse anything else:

1. Layer ids and expression ids are unique, and so are hotkeys.
2. `clip` names a layer; each of `bones` names a chain in `rig.chains`.
3. Every `expression`, and every key of `blush`, `show`, `hide`, `toggle_show` and a chain's `bias`, is an id in
   `expressions`, but `x_toggle` in a toggle layer's `show` (§7).
4. `frames` and `visemes` have the same length; a `mouth` has at least three frames (closed, half, open).
5. Every image and every file in `files` is in the package; every image is the size of its layer's box.
6. Every layer's box lies inside the canvas.
7. Every entry of `requires` is a feature the reader has.
8. Writers start ids outside the standard list with `x_`.
9. A model with `anchors.body` lists `full_body` in `requires` and has `anchors.frame` (§5).
10. Slot ids in `toggles` are unique, and each layer's `toggle` names one of them.

What readers do:

1. Read `format: "livliv-model"` up to the newest `version` they know; refuse a newer one, saying so ("update the
   player"). `format: "livemaker-puppet"` (or no `format`) is the previous format, [read as it is](docs/FORMAT-v3.md).
2. Refuse a model whose `requires` names a feature they do not have, naming it. Ignore fields they do not know, and
   skip a soft part of a kind they do not know, or that needs a field they do not know (Appendix E).
3. Use defaults for missing optional fields; draw an unknown `role` as a plain layer; refuse an unknown `group`.
4. Refuse a model whose layer image is missing; warn and play on when an optional file is missing.
5. Hold packages to limits before decoding. The reference player's: `model.json` 4 MB; canvas 8192 px a side; 512
   layers; 2048 ZIP entries and 256 MB uncompressed; `keyforms.json` 32 MB; no entry with `..`, an absolute path or
   encryption; and what the meshes would cost, from the boxes alone: 2 097 152 vertices on a lattice of `rig.lattice`
   px, or `max(6, round(max(width, height) / 128))` without it, 1 048 576 of them times the chains bending them, a chain
   named once per layer; `rig.parts`: 32 entries, 8 ears, 4 cheeks, 2 masses, 16 points a spine or a pin's line, 4
   cuts and 8 pins a part, masks of 16 384 points and 65 536 bytes in all, and the parts' fields weighed at load for at
   most 262 144 lattice points (Appendix E).
6. Treat everything in the package as data: there is nothing to run and no URL to fetch, and every string (names,
   labels, credits) is shown as plain text.
7. Draw the watermark the package asks for (§3).

## 9. Versions and additions

- `version` is the major version. It goes up only when a field's meaning changes, a field is removed or the structure
  changes; a reader MAY refuse a major version it does not know.
- An optional field, an optional file, a new `role` that an older reader may draw as a plain layer, or a new standard
  expression id: no version change. The schema is updated (one schema per major version, always its newest 4.x, with
  a copy of each 4.x under its own name, `livliv-model-v4.3.json`) and the change is listed below.
- Something an older reader would draw wrong without noticing: a feature name goes into `requires`
  (`^[a-z][a-z0-9_.-]{0,47}$`, registered in this document). A reader that has it plays the model; one that does not
  refuses it and says which feature it lacks. The version stays. Writers list a feature only when the model uses it.
- Third parties put their own data in `x-*` fields, never in `requires`.
- A reader ignores the fields it does not know. Validating a newer file against an older schema may report them: that
  is not an error. To validate, use the newest schema, or the copy for the 4.x the file was written for.

Changes:

- **4.0** (November 2026): first version of this format (from v3: renamed, `meta`, `files`, `requires`, standard
  expression ids with names by language, real image paths, build-internal data and Cubism-style `params` left out).
- **4.1** (November 2026): full-body characters: `anchors.frame`, `anchors.body`, `anchors.hair_bottom_y`, the feature
  `full_body` (§5); `rig.lattice` (Appendix C). LivLiv Player reads them from 0.5; 0.4 and earlier refuse a model that
  lists the feature.
- **4.2**: optional `tuning.gaze` and `tuning.fringe` (§5), which LivLiv Player 0.5 already read, and
  `tuning.hair_sway` and `tuning.hair_rest` (from Player 0.6). A reader without them plays the defaults.
- **4.3**: soft parts, `rig.parts` (Appendix E): an upright animal ear, a cheek a pointer presses and pulls, and a soft
  mass that sways with the body, with the blocks they share (cuts, pins, a mask, layer groups left still) and `needs`;
  and `tuning.parts` (§5). Toggles: `toggles`, `layer.toggle`, `toggle_show` and the feature `toggles` (§7).
  `brow_style` (§2). The effects in `tuning`, from `lash_bounce` to `eye_shine` (§5), off unless named. LivLiv Player
  reads them from 0.7; earlier readers ignore them and draw the same picture: the parts still, the layers of a slot
  that is on hidden (`x_toggle`), no effects. Only `toggles` is a feature in `requires`, and only where a model lists it.
- **4.4**: optional `profile.eyelids` (§5), `open_shut` for a drawing whose eyes are open or shut and nothing between.
  LivLiv Player reads it from 0.7.3; earlier readers ignore it and draw a half-closed lid as on any model.

## Appendix A: standard expression ids (4.0)

| id | en | zh | zh-Hant | ja |
|---|---|---|---|---|
| `smile` | Smile | 笑 | 笑 | 笑顔 |
| `shy` | Shy | 害羞 | 害羞 | 照れ |
| `angry` | Angry | 生气 | 生氣 | 怒り |
| `sad` | Sad | 难过 | 難過 | 悲しい |
| `surprised` | Surprised | 惊讶 | 驚訝 | 驚き |
| `puffed` | Puffed cheeks | 鼓脸 | 鼓臉 | ふくれっ面 |
| `tongue_out` | Tongue out | 吐舌 | 吐舌 | 舌を出す |
| `laugh` | Laughing | 大笑 | 大笑 | 大笑い |
| `smirk` | Smirk | 坏笑 | 壞笑 | にやり |
| `starry_eyes` | Starry eyes | 星星眼 | 星星眼 | きらきら目 |
| `raised_brow` | Raised brow | 挑眉 | 挑眉 | 眉上げ |

## Appendix B: layer roles

| role | the layer | uses |
|---|---|---|
| `eye_L`, `eye_R` | an open eye with blank whites; it squashes onto the lid line as the eye closes | `mask` (the whites), `pivot` |
| `lid_L`, `lid_R` | the closed eye (the lash line); keep it after the `expr` patches so a blink covers an expression's own open eyes too | |
| `iris_L`, `iris_R` | an iris, moving inside the whites | `clip` (its `eye_*`), `range`, `pivot` |
| `shine_L`, `shine_R` | a highlight over the iris | `range` |
| `mouth` | the mouth | `frames` + `visemes` (closed, half, open at least), `pivot` |
| `expr` | an expression patch | `expression`; `talk`, `brow_tex`, `brows` |
| `expr_brows` | an expression's brow zone, drawn over the bangs | `expression` |
| `blush` | a blush | `blush` |
| `neck_shadow` | the jaw's shadow on the neck, over the body | |
| `glasses` | separated eyewear over the eyes (moves with the head, slightly deeper 3D relief on head turns) | |
| `skirt` | separated skirt over straight full-body legs (drives independent waist-pivoted cloth physics while keeping legs distortion-free) | `anchors.body.hem_y`, `anchors.body.hem_x` |
| `hole`, `edge`, `edge_wide` | masks a player asks for (never drawn by themselves) | |
| none | a plain layer moving with its `group` | |

## Appendix C: `rig`

| field | |
|---|---|
| `yaw`, `pitch`, `roll` | how far the head turns, nods and tilts |
| `bulge`, `bulge_shape`, `bulge_extent` | the head's rounded volume: how much, its profile, how far it reaches (whether the hair round the skull turns with the face) |
| `drift` | how far the whole head drifts toward a turn / a nod, in head radii |
| `hair.front`, `hair.back`, `hair.side` | the bangs', long hair's and side hair's spring chains `[k1, c1, gain, k2, c2]` |
| `hair_limit`, `hair_drive` | how far hair may swing; how much the head's own acceleration throws each chain |
| `wind`, `breath`, `sway`, `brow` | idle wind, breathing, sway and brow motion |
| `pitch_ease` | how much a nod eases off toward its ends |
| `body` | `yaw`, `roll`: how much the torso follows the head; `breath`; `bust`: the chest spring. LivLiv writes 0 and stock players from 0.4 read it as 0; this fork follows the model, and `p01full` saves 1.0 |
| `neck` | `twist`, `reach`: the neck twisting with the head |
| `jaw` | the jaw drop for a model whose frames measured none |
| `lattice` | the mesh lattice's cell in px, a whole number from 6 to 256 (4.1). Missing: `max(6, round(max(width, height) / 128))`. A full-body character keeps its head-and-chest density on its tall canvas with it: LivLiv writes 12 for 1536 × 3072, where the formula gives 24 |
| `chains` | pieces that swing on their own: a rope of `points` (root first) with `k`, `damp`, `drive`, `hang`, `wind`, `freq`, `limit`, `sigma`, `reach`, `bias` |
| `parts` | soft parts (4.3): regions that move on their own, without changing an image (Appendix E) |

The schema gives the reference player's default for each.

## Appendix D: the player's parameters

The parameters are the player's API, not part of the package. For people coming from Cubism, the rough counterparts
(informative only: this format is not Cubism's and reads no Cubism file):

| player | range | Cubism-style |
|---|---|---|
| `angleX`, `angleY`, `angleZ` | −30..30 | ParamAngleX/Y/Z |
| `eyeLOpen`, `eyeROpen` | 0..1 | ParamEyeLOpen / ParamEyeROpen (here L is the image's left) |
| `eyeBallX`, `eyeBallY` | −1..1 | ParamEyeBallX/Y |
| `browLY`, `browRY` | −1..1 | ParamBrowLY / ParamBrowRY |
| `mouthOpen` | 0..1 | ParamMouthOpenY |
| `vowel` | −1..1 | (round o/u at −1, wide i/e at +1) |
| `smile` | 0..1 | ParamSmile |
| `bodyX`, `bodyZ` | −10..10 | ParamBodyAngleX / ParamBodyAngleZ |
| `breath` | 0..1 | ParamBreath |

## Appendix E: soft parts (`rig.parts`, 4.3)

A soft part is a region of the picture that moves on its own: something added to a character after it is built that
changes no image. Its weights, 0 to 1 over the canvas, say how much each place moves, and every layer at a place moves
by the same rule. So what lies there moves as one picture, including any copy of it the build painted behind it, and
nothing under it is uncovered. A swinging chain (Appendix C) bends only its own layers; a soft part moves all of them.

Every entry has:

| field | | |
|---|---|---|
| `kind` | required | what it is: `ear` (E.1), `cheek` (E.2), `mass` (E.3), or a writer's own kind starting `x_` |
| `id` | required | unique among the parts, whatever their kind; an id as a layer's (`ear_L`, `cheek_R`: L and R are the image's left and right) |
| `needs` | | the fields the entry needs a reader to know (E.5) |
| `cuts`, `pins`, `mask`, `avoid` | | the shared blocks (E.4): any kind may carry them |
| `x-*` | | the writer's own data; readers ignore it |

A reader skips an entry of a kind it does not know. It MAY play none of them: a player without soft parts draws the
same still picture. `rig.parts` holds at most 32 entries. A part's weight is its kind's shape times its blocks: each
cut, each pin and the mask multiplied in. A reader weighs each place at its position at rest (the model as built), once,
and every layer there takes that weight, except the layers of a group the part `avoid`s.

### E.1 `kind: "ear"`: an upright animal ear

A band along the ear's spine. Its weight is 0 at the root and rises along the spine to 1, full across the width and
easing to 0 past it. Each place in the band turns about the root by the ear's angle times its weight: a damped spring
thrown by the head's motion, and now and then a twitch. All lengths are canvas pixels.

| field | range | default | |
|---|---|---|---|
| `spine` | 2–16 points | required | `[[x, y], …]`, from the root (where the ear meets the head) toward the tip |
| `width` | above 0 | required | `[root, tip]`: half the band's width across the spine, at the root and at the tip (linear between). All of the ear, its outline too, belongs inside it; past the ear is background, so a band too wide does no harm, one too narrow bends the ear's outline |
| `feather` | 0–2 | 0.35 | the soft edge past the width, a share of `width[0]` |
| `bend` | 0.05–1 | 1 | the share of the spine over which the weight rises to 1. Less turns the upper ear stiffly and bends only its base (a long ear: 0.55) |
| `hz`, `damp` | 0.5–20, 0–2 | 5, 0.5 | the spring's frequency and damping ratio. (LivLiv Player steps a stiff, heavily damped spring in shorter steps, so every value here settles) |
| `drive` | 0–20 | 4 | how far the root's acceleration throws it: 1 is a free pendulum of the ear's length |
| `max_angle` | 0–45 | 12 | the most it turns either way (degrees) |
| `hang` | 0–1 | 0 | how much it keeps hanging as the head rolls |
| `twitch` | 0–30 | 7 | a twitch's peak (degrees), outward; 0: it never twitches |
| `twitch_every` | 1–120 | [5, 10] | `[a, b]`: seconds between twitches, drawn evenly from a to b |

An ear that hangs down, or one on a headband or a hood, is not this kind: its band would take the hair beside it along,
or move what it is on.

How LivLiv Player plays them (informative: another reader may move an ear its own way). The turn is worked out at each
place's position at rest and turned with the head's roll, so every layer there moves exactly alike. The spring is
thrown by the root's acceleration across the ear's axis. A character's ears share one rhythm of twitches, set by the
first twitching ear's `twitch_every`: each time one of them twitches, or 35 % of the time both, the second 60–90 ms
later, at `twitch` times 0.8–1.2, outward (away from `anchors.head.cx`), as a push lasting 70 ms that eases in over a
few frames; the first comes 2–6 s after the model loads. `tuning.parts` scales the throw, the twitches and the hang (the
hang at most to 1); at 0 every ear is at rest at once. On a model with keyforms the turn comes on top of what the keyforms
give, the same for every layer at a place, so the layers do not part there any more than the keyforms alone part them.

### E.2 `kind: "cheek"`: a cheek a pointer presses and pulls

An ellipse on the face: full weight within its core, falling smoothly to 0 at its outline. A pointer held on it pulls
it along, up to a soft limit; a press dents it and pushes it a little in; let go, it springs back. Nothing moves it
on its own: it goes with the face. Lengths are canvas pixels.

| field | range | default | |
|---|---|---|---|
| `center` | a point | required | the ellipse's centre, on the canvas as a spine's points are |
| `radius` | above 0 | required | `[rx, ry]` |
| `core` | 0.05–0.95 | 0.4 | the share of the radii at full weight |
| `hz`, `damp` | 0.5–20, 0.05–2 | 5, 0.3 | the spring it comes back on |
| `reach` | above 0 | 0.16 × `radius[0]` | how far a drag pulls it: a soft limit |
| `inward` | 0–1 | 0.4 | the share of `reach` it may be pushed toward the face's middle (between the eyes, `anchors.eyes`) |
| `press` | 0–1 | 0.45 | a press's dent: its depth |
| `squish` | 0–1 | 0.5 | how far a press pushes the whole of it in, a share of `reach` |

Hair over the cheek should stay still while the skin under it gives: a writer leaves it out with a `mask` (E.4) that is 0
where the hair lies, not with `avoid`, which would keep the hair layers still and move what is under them, so a strand's
copy painted underneath shows.

How LivLiv Player plays a cheek (informative). A pointer is taken where the place at rest under it (through the face's
mesh as drawn) has a cheek's weight above 0.15. Held, the cheek follows the drag on a stiff spring (9 Hz, damping 0.85),
the drag softly capped at `reach` (`inward` of it toward the face's middle, `anchors.eyes`' middle across); a press
that has not moved dents it, drawing the skin within 0.4 of its smaller radius in toward the press, `press` deep, and
pushes it `squish` × `reach` in, held for at least 90 ms so the quickest tap shows. Let go, its own spring (`hz`,
`damp`) takes it back. However far a writer sets `reach`, the player pulls a cheek no farther than 0.65 over the
steepest slope of its weights across the meshes it draws, short of where a triangle would turn over. `tuning.parts` times `parts_cheek` scales the reach (within
that) and the dent; at 0 nothing takes the pointer.

### E.3 `kind: "mass"`: a soft mass that sways with the body

Something soft that hangs on the body, a plush mascot's belly say: one or two lobes, each moving whole as the body
moves, and the give in a band round them where they join the rest. The body's motion at the mass throws it on a spring:
the torso's, the head's turn, nod and roll counted as the body's motion there, a breath, and the mouth opening. Lengths
are canvas pixels, written for the model as it is: a reader does not scale them.

| field | range | default | |
|---|---|---|---|
| `lobes` | 1–2 | required | `[{ "center": [x, y], "radius": [rx, ry] }, …]`: each lobe at full weight. Of two, the one further left moves on the first spring, the other on the `pair` spring |
| `band` | 0.2–3 each | [1.2, 0.9, 0.9] | `[up, side, down]`: the band past a lobe in which its weight falls smoothly to 0, in the lobe's radii; between straight up (or down) and across it goes by the angle, `side + (up − side) · uy² / d²` at the place `(ux, uy)` in the lobe's radii, `d` its length. Two lobes join as `1 − (1 − a)(1 − b)` |
| `max` | above 0 | required | the most it moves: a soft limit, shown as `max · tanh(x / max)` |
| `hz`, `damp` | 0.5–6, 0.05–1.5 | 2, 0.3 | the first lobe's spring |
| `pair` | | `{ "hz": 0.92, "gain": 0.9 }` | the second lobe's spring: its frequency a share of the first's (0.7–1), under the same forces; shown as `max · tanh(gain · x / max)` (`gain` 0.5–1) |
| `swing` | 0–0.5 | 0.12 | how much more the lower part of a lobe travels than its top |
| `squash` | 0–0.5 | 0.15 | how much it narrows as it drops and widens as it lifts |
| `drive` | 0–3 | 0.5 | how far the body's acceleration at it throws it |
| `side` | 0–1.5 | 1 | the share of that sideways |
| `lag` | 0–0.3 | 0.05 | how far it trails the body (s) |
| `head` | 0 to the canvas's longer side / 50 each | [0, 0, 0] | `[turn, nod, roll]`: the head's angles taken as the body's motion at the mass, in px a degree |
| `breath` | 0 to the longer side / 50 | 0 | how far it rises at a full breath (px) |
| `talk` | 0 to the longer side / 2 | 0 | a push down as the mouth opens (px per opening a second) |

The place the body's motion is measured at is the mean of the lobes' centres.

A writer keeps a mass from folding: moved by `max` in any direction, every triangle of the meshes in its region stays the
right way round (the band wide enough for `max`, the pins and cuts no steeper than it allows). A reader only holds the
motion within `max` (the soft limit above); it does not limit a mass further, as it does a cheek's pull (E.2).

How LivLiv Player plays a mass (informative). Its middle is where the torso's rigid motion puts it (breathing, the turn
it follows, a full-body pose), on a half-body model plus the picture's own move (a hop, the talking bob), plus the
head's angles times `head` (a turn or a roll to the right moves it right, a nod up moves it up). At each physics step
(1/120 s) the middle's speed and acceleration are smoothed over about 40 ms. The spring is pushed by `drive` times the
acceleration, against it (`side` of that across), and pulled back against the speed, `lag` times the speed kept softly
within half of `max`; the mouth opening pushes it down, `talk` times the opening's rate; a breath lifts where it rests,
`breath` times the torso's breath. The second lobe takes the same pushes on its own spring. A place in the mass moves by
each lobe's offset times its share of that lobe (`a / (a + b)` of its weight), times `1 + swing · v` with `v` its height
in the lobe (−1 at the top to 1.5 below, in radii), and across by `−squash` times the lobe's drop times where it lies
across it (−1.5 to 1.5 radii). `tuning.parts` times `parts_mass` scales the pushes; at 0 the mass is at rest at once.

### E.4 The shared blocks

Any part may carry these, and each multiplies its weight:

| field | | |
|---|---|---|
| `cuts` | at most 4 | `[{ "axis": "x" \| "y", "from": a, "to": b }, …]`, `a` ≠ `b`: along the axis the weight rises smoothly from 0 at `a` to 1 at `b` (0 on `a`'s side, 1 on `b`'s). A cut across a cheek below the eyes, or across the top of a mass |
| `pins` | at most 8 | `[{ "line": [[x, y], …], "near": r0, "far": r1 }, …]`: 2–16 points on the canvas, `0 ≤ near < far`: 0 within `near` of the line, 1 past `far`, smooth between. Something drawn in front of the part, kept still |
| `mask` | | `{ "origin": [x0, y0], "step": s, "size": [w, h], "data": "…" }`: a grid of `w × h` points (at most 16 384), the point `(i, j)` at `(x0 + i·s, y0 + j·s)`, row by row from the top, one byte each (0–255 for 0–1) in standard base64 with `=` padding; `step` 2–64, `origin` on the canvas. Between points the value is bilinear; outside the grid it is the grid's nearest edge. The model's own lattice (`rig.lattice`, or the formula of Appendix C) is a good step: a cheek's mask is then a few hundred bytes |
| `avoid` | | layer groups (`head`, `body`, `hair_back`, `hair_side`, `hair_front`, `hair_inner`) the part leaves where they are. The layers above stay still and those below move, so where they meet the lower layers may show: a `mask` is usually the better choice |

### E.5 `needs`, and fields to come

Fields added after 4.3 are optional, and a reader that does not know one plays the part as if it were not there. A
field that makes a part move less, or not at all somewhere, is a different matter: a reader that ignored it would move
what should keep still. A writer that uses such a field lists its name in the entry's `needs` (at most 16 names), and a
reader skips an entry that needs a field it does not know, as it skips a kind it does not know. A 4.3 reader knows the
fields in this appendix.

### E.6 Entries that are not valid

A reader skips an entry that is not valid and plays the others, and the model plays on. Not valid: an `id` missing, not
an id, or used before (by a part of any kind); a point other than two numbers, or outside the canvas by more than its
size (x from −width to 2 × width, y alike); a `spine` other than 2–16 points, or under 4 px long in all; a `width`,
`radius` or lobe radius other than two numbers above 0; `lobes` other than 1–2; `max` missing or not above 0; a `band`
other than three numbers, a `head` other than three, a `pair` other than an object of numbers; a cut, pin or mask other
than above; an `avoid` naming anything but a layer group; `needs` other than a list of names; any other field present
and not a number (or two). A mask is checked before it is decoded: its size, the length of its data (4 × ⌈w·h / 3⌉) and
its letters. A field missing or null takes its default. A number out of its range is brought into it, a width, a
radius, a reach or `max` past the canvas's longer side counts as that side, and a radius under 1 px as 1 px.

LivLiv Player plays at most 8 ears, 4 cheeks and 2 masses, and at most 65 536 bytes of masks in all; the parts past
these are not played. It weighs the fields once, at load, at the lattice points of the layers' meshes in each part's
reach: at most 262 144 points for all the parts, and at most 4 194 304 times a point is measured against a segment of
its part's spine or pins (and once more for its shape); the parts past either are not played.

"Live2D" is a trademark of Live2D Inc.; LivLiv is not affiliated with it.

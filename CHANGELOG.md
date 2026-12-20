# Changelog

## 0.7.4

On a LivLiv model, quicker switches between expressions, and a smile held part of the way shows one pair of eyes. A
held expression, a smile of 0 or 1, blinks and the gaze draw as in 0.7.3, to the pixel, and an expression coming from
neutral or going back to it eases every frame as in 0.7.2 and 0.7.3. Nothing to change when updating from 0.7.3.

### Changed

- **From one expression straight to another** (LivLiv models, `setExpression`): the new face comes in three times as
  fast while the old one waits, until the new one is in (0.72, or 0.9 of its weight) or 0.12 s at most; then the old
  one goes twice as fast. A switch is over in about 0.1 s, with no neutral frame between. 0.7.3 kept the old face up
  to 0.28 s, and a smile's too: side by side that looked late, and halfway faces showed (a laughing eye over a sad
  mouth). A smile now neither waits nor is waited for, as in 0.7.2, and still gives way under an expression's patches.
  `options.speed` scales the rates (the 0.12 s stays), `speed: 0` still switches at once, and VRM characters ease as
  before.

### Fixed

- **Two pairs of eyes in a held smile** (LivLiv models): between `smile` 0.3 and 0.7 the smile's patch, with its own
  closed eyes, faded in over the open eyes, and both showed at once. A video, a still or a chat reply that held a smile
  there showed it plainly. While a smile settles there, the patch's eyes now switch around each eye instead of fading:
  in once the smile shown passes 0.52, out once it drops to 0.48, each time in a 60 ms fade; the rest of the patch (the
  mouth, the cheeks) fades as before. A smile switched to 0 or to whole (a switch of faces, a smile let go: the smile
  asked for is then 0.3 or less, or 0.7 or more) takes its eyes along with the rest of the patch, as in 0.7.3, so they
  keep pace with the mouth; one that eases through the middle on its way (dozing, a tracked smile, a smoothing
  `parameterProfile`) switches them as it passes, as a held one does. Where the patch is hidden or whole the switch has
  no say, so a smile of 0 or 1, every other expression, blinks and the gaze draw as in 0.7.3, to the pixel (39 models,
  11 of them full body, every pose of the release check, with the effects off and on).

## 0.7.3

Twenty-six more moves for `act()`, so a chat reply can pick among a few by its emotion instead of playing the same one
every time, and smoother switches between expressions. Without the new moves every model plays as with 0.7.2: with no
move, or with `'nod'`, `'shake'`, `'tilt'`, `'hop'` or `'shy'`, every parameter is the same (3,870 frames, three
looks). What changed is where expressions meet, on a LivLiv model (see Changed): going from one expression straight to
another keeps the old face until the new one is in, a smile gives way under an expression's patches, and the idle's
smile waits for a free face. Nothing to change when updating from 0.7.2.

### New

- **More moves for `act()`**: `'perk'`, `'lean'`, `'fidget'`, `'turnAway'`, `'startle'`, `'blinks'`, `'droop'`,
  `'downcast'`, `'huff'`, `'glare'` and `'ponder'`, so a chat reply can pick among a few by its emotion instead of
  playing the same one every time. Keyframed, each on a side picked at random, the head within the idle's own reach
  (16 degrees), the body within 4. The five moves of before are unchanged. See API.md, `act()`.
- **And ten more**: `'bounce'`, `'tremble'`, `'sigh'`, `'bow'`, `'laugh'`, `'lookAway'`, `'approach'`, `'stepBack'`,
  `'squint'` and `'closeEyes'`. On a full-body character none of them lifts the feet off the ground; `'approach'` and
  `'stepBack'` scale the picture (at most 6 %) the way the webcam's distance does.
  `'approach'` keeps the top of the character in view: a character whose feet show grows only as far as the room above
  its head, one cut off at the bottom moves down instead. A recorded pose carries the action's share of the scale
  (`actionScale`), so a replay does the same.
- **Five moves with a face of their own**: `'wink'` (one eye shut, the head tilted), `'smug'` (one brow up, the eyes
  half-lidded, the chin up), `'skeptical'` (uneven brows, a side glance), `'gasp'` (brows high, a small round mouth) and
  `'flinch'` (eyes squeezed shut, a recoil). They move one eye or one brow at a time; gasp's and flinch's mouth only
  while the character is not talking (it waits for 0.15 s of quiet, so it doesn't open between syllables). Over a
  LivLiv model's expression they fade its patches out for the moment, so the eyes they move show.
- **`setExpression(id, weight, options)`**: `speed` eases it in or out faster or slower (1 as before, 2 twice as fast,
  0 at once; 0.25 to 4); `blink: true` blinks across a switch from neutral (the expression comes in while the eyes are
  shut) or back to it, with the idle on and no face tracking.
- **Bigger files in `@livliv-dev/player/import`**: a local `.psd` up to 1 GiB and 16384 px is read a layer at a time
  and scaled down to at most 2048 px; a project ZIP that unpacks past 256 MiB opens only the layers the character
  uses (its reference sheets and drafts stay packed); large full-canvas PNGs decode scaled. The example page takes a
  dropped folder (at most 2048 files, 12 folders deep), and a manifest dropped without its pictures says to drop the
  folder or its ZIP instead.
- **Eyes that are open or shut (format 4.4)**: a model whose `profile.eyelids` is `"open_shut"` (a picture from a
  3D render, whose half-closed lid would show skin it does not have) has each eye drawn wide open or shut, never
  between: shut below 0.3 open, after every squint. Blinks, the idle's resting lids, the look and smile squints and
  face tracking all go through it; a blink stays shut about 90 ms. A model without it draws as before, to the pixel.
  See FORMAT.md §5.

### Changed

- **Switching expressions on a LivLiv model**: going from one expression straight to another keeps the old face until
  the new one is in (at most 0.28 s), instead of both fading at once through a half-neutral face. Only the face just
  left waits: switching faster, the one before it fades as usual. One expression from neutral, or back to neutral, is
  as in 0.7.2, frame for frame; a VRM character blends as before.
- **A smile under a LivLiv model's expression** (the idle's, face tracking's, `params.smile`) gives way as far as the
  expression's patches are drawn, so its eyes no longer show through them as a second pair. Under a faint expression
  (weight below 0.3: its patches hidden) it is as before.
- **The idle's smile** (the pointer resting on the face) doesn't start, and stops, while an expression shows.

### Fixed

- **Two featured characters**: Nana's angry face no longer shows her neutral brows under its own as a second pair, and
  her wide-open mouth is a clean drawing in the same size; Sora is marked as drawn facing front, so her closing eyelid
  follows her lash line.
- A keyed move's gaze added to a look toward a corner went past the idle's ellipse (up to 2.2 times as far, the eyes
  pressed into the corner of the eye). Now only the move's share is cut there; a look already further (the webcam's)
  is not pulled in. The five moves of 0.7.2 add their gaze as before (`ActionPlayer.gaze` is the keyed share).

## 0.7.2

A clip's mouth from its text, worked out ahead of time, for a video rendered frame by frame. Only the voice entry
changed: the core entry is 0.7.1's but for its version number, and every model plays exactly as with 0.7.1 (on 24
characters, 1,454 frames, every pixel is the same).

On npm this release comes straight after 0.6.2: 0.7.0 and 0.7.1 were tagged here but not published on npm. Updating
from 0.6.2, read [0.7.1](#071)'s and [0.7.0](#070)'s notes too.

### New

- **A clip's mouth worked out ahead of time**: `mouthTrack(samples, sampleRate, { text, lang, syllables, cue })` in
  `@livliv-dev/player/voice`. It gives the mouth that `say()` gives a clip with its text, without playing it: for a
  video rendered frame by frame from a voice the page has as samples. It resolves to the mouth's opening and its
  vowel, 100 frames a second from the clip's start, or to null where `say()` would follow the sound alone (the text
  does not fit the sound, or is not Chinese). `cue` carries the voice's balance from one clip to the next, as `say()`
  does. On the same clips it gives what `say()` plays, frame for frame. See API.md, "A clip's mouth ahead of time".

## 0.7.1

Layered PSDs named by what each layer holds now blink, look around and talk, and imported characters lose the pale
blocks some showed beside small parts. Only the optional import entry changed: the core entry is 0.7.0's but for its
version number, and every model plays exactly as with 0.7.0 (on 24 characters, 1,454 frames, every pixel is the same).

Tagged here but not published on npm, as 0.7.0 was not: on npm, 0.7.2 comes straight after 0.6.2.

### Import

- **Layered PSDs named by what each layer holds** (as See-through writes them,
  [#32](https://github.com/livliv-dev/player/issues/32)) now blink, look around and talk. Before, such a file played
  with its eyes open and its mouth still.
  - Names with spaces are read: `front hair`, `back hair`, `eyewhite`, `irides`, `eyelash`, `eyebrow`, `ears`,
    `topwear`, `bottomwear`, `legwear`, `footwear`, `handwear`, `earwear`, `objects`.
  - A layer holding both eyes (or both brows, irises or ears) is split into a left and a right half, at the gap
    between them, or at the middle of the face when they touch.
  - Irises stacked under the eye whites are drawn over them, inside them, so they follow the gaze.
  - With no closed-eye layer, each eye closes onto a lid made from its own upper lashes.
  - With one mouth layer: a shut mouth gets a half-open and an open mouth drawn below it; an open mouth gets a
    closed and a half-open mouth made from it.
  - On two such characters the import score went from 65 and 67 to 96 (lids made from the lashes count half).
  - What these files can't give: their closed eyes and their open (or closed) mouth are made by the importer, not
    drawn by the artist; they have no expressions; the far eye of a face turned aside can sit under hair or a veil.
- **No pale blocks beside small parts.** Every imported texture keeps a clear 2 px edge. A layer cut tight against
  its content, as a PSD layer is, had that edge stretched over the rest of its mesh: a pale square beside a nose or
  under an eye.
- The import entry is about 42 KB gzipped (was 39 KB).

## 0.7.0

Soft parts: regions of a character that move on their own. Animal ears that swing and twitch, cheeks a pointer
presses and pulls, and soft masses that sway with the body. Parts the viewer switches on and off (toggles), new
effects a model turns on, and lip sync from a clip's text. A page written for 0.6 needs no change. A model that uses
none of format 4.3's additions plays exactly as with 0.6.2: on 33 models, 40 frames each, every pixel is the same.

### New

- **Toggles** (format 4.3): parts the viewer switches on and off, apart from the expressions (a hat, glasses, another
  eye highlight). A model declares its slots in `toggles` and each layer of one names it in `layer.toggle` (`"!<id>"`:
  shown while the slot is off), whatever the layer's role; a slot fades in or out in 0.18 s (on a paused player it
  switches at once), and one switched on in a group switches the others off. `player.model.toggles` lists them (`id`, `group`, `defaultOn`, `label` in the player's language, `labels`,
  `hotkey`), `player.toggles` says which are on, `player.setToggles({ hat: false })` switches them, and a recorded pose
  carries them (`PlaybackPose.toggles`). A toggle layer's `show: { "x_toggle": 1 }` keeps it hidden in players before
  0.7, which would draw every variant at once (FORMAT.md §7).
- **Effects** (format 4.3), off unless the model's `tuning` or `setTuning` turns them on: `lashBounce` (the lashes'
  bounce at the end of a blink), `shading` (light and shade as the head and body turn), `bangsShadow` (the bangs'
  shadow on the forehead), `relief` (depth as the head turns: the face's, and the shoulders' twist), `fullBodyWave` (a
  full-body model's hem and waist), `hairWave` (the hair's sides move on their own), `talkCoupling` (eyes, brows and
  cheeks move with the mouth while talking), `eyeJelly` (the eyes' give when the head moves fast), each 1 at its
  designed strength and 1.5 at most, and `eyeShine`, a switch (the eye highlights follow the gaze and twinkle on a model
  without hair chains too). None plays on a mascot. With all of them on a frame takes 15–32 % more CPU than without.
- **`brow_style`** (format 4.3): the neutral brows' opacity where they cross the bangs, and a bend at their inner end,
  middle and outer end.
- **`getAnchor('eyes' | 'crown')`**: where the eyes' centre or the crown was drawn, on LivLiv, PNG and VRM characters.
- **Soft parts** (`rig.parts`, format 4.3): regions of the picture that move on their own, added to a character after
  it is built and changing no image. Every layer in a region moves alike, so what a build paints behind it moves with
  it and nothing under it shows. Three kinds (see [API.md](API.md#soft-parts) and
  [FORMAT.md](FORMAT.md#appendix-e-soft-parts-rigparts-43)):
  - **ear**: an upright animal ear swings a little as the head moves and twitches now and then (every 5–10 s).
  - **cheek**: a pointer presses it (a dent) and pulls it a little way, and it springs back when let go. Nothing else
    moves it. The pull stops short of where the picture would fold, whatever the model asks, measured the way it is
    pulled: a pull that only stretches the picture there goes farther than one that squeezes it.
  - **mass**: one or two lobes (a plush mascot's belly, say) sway as the body and the head move, rise with a breath and
    dip as the mouth opens; the second lobe a little out of step with the first.
  - Any kind may carry cuts across an axis, lines kept still (pins), a mask of how much each place may move, and layer
    groups left where they are (`avoid`); a part that `needs` a field a player does not know is skipped by it.
- **The pointer on a cheek**: `player.touch('down' | 'move' | 'up' | 'cancel', x, y)` in the model's px
  (`canvasToModel`), as `poke` takes them. `'down'` says whether a cheek took the pointer: keep the gesture from your
  other uses of it then; not taken, it is yours. `player.touching` says whether one is held. While held the idle
  motion's small moves pause (blinks, glances and the breath go on) and the character keeps looking where the press went
  down.
- **The touch reaction** (`player.touchReaction`): while a cheek is held, and 1.2 s after, the model's `shy` expression
  shows at 0.8 (a model built before the standard ids: its own expression labelled as the standard shy one). Another
  expression, another weight or time, or `null` for none; it does not show while the page shows another expression.
  By gesture (`TouchReaction`, all optional): `poke` from the 3rd quick press of a run, `many` from the 6th, `hold` once
  a press is held 0.8 s, `gap` the seconds that keep a run going (2); `expressions`, a list each run draws its own
  from at random, never the one the run before showed while there is another. A new expression comes in full before
  the last one goes, so no frame shows the neutral face between them; `player.touchReactionShown` says which one shows.
  A page that sets none of these sees every frame as before, as long as it does not change the expression while one
  shows: that now gives way to the new one without the neutral face, where it used to start again from nothing.
- **Feel settings** `parts` (all of them) and `partsEar`, `partsCheek`, `partsMass` (each kind on top of it), through
  `setTuning`: 0 turns them off and the picture is as without them; each setting counts up to 2, and a kind moves at
  most twice as far as the model's.
  `player.model.parts` lists the parts a model has, so a page offers the settings only where they do something.
- **`partsSeed`** (a `Player` option, and `player.partsSeed` for the next load): the ears twitch at the same moments and a
  touch reaction's `expressions` draw the same on every run, for tests and recordings.
- **Format 4.3**: `rig.parts` and `tuning.parts`, `parts_ear`, `parts_cheek`, `parts_mass` (in a v3 file, `partsEar`,
  `partsCheek`, `partsMass`); `toggles`, `layer.toggle`, `toggle_show` and the feature `toggles`; `brow_style`; the
  effects in `tuning` (`lash_bounce`, `shading`, `bangs_shadow`, `relief`, `full_body_wave`, `hair_wave`,
  `talk_coupling`, `eye_jelly`, `eye_shine`). Readers up to 0.6.2 ignore them and draw the same picture: the parts
  still, the layers of a slot that is on hidden, no effects.
- `@livliv-dev/player/runtime`: `readParts`, `partsGain` and `PART_KINDS` with their types (`Part`, `Ear`, `Cheek`, `Mass`, `TouchReaction`, …); on `Puppet`, `parts`,
  `partsSeed`, `touch()`, `touching`, `touchAt`, `touchReaction` and `touchReactionShown`; `LivelyIdle.hold`, which a
  page driving the runtime itself sets from `puppet.touching` each frame.
- Limits for `rig.parts` as untrusted input: 32 entries, 8 ears, 4 cheeks, 2 masses, 16 points a spine or a pin's line,
  4 cuts and 8 pins a part, masks of 16 384 points each (checked before one is decoded) and 65 536 bytes in all; the
  fields are weighed once at load at no more than 262 144 lattice points, measuring a point against a segment no more
  than 4 194 304 times (`LIMITS`).
- `example/pinch.html`: cheeks to tap and pull on two featured characters, Nana and Kujira. Kujira's model
  (`characters/p01`) gains her two cheeks and nine expressions (puffed cheeks, speechless, surprised, wink, laughing,
  wronged, smug, sleepy, smitten: adaptations under her CC BY-NC-SA 4.0); what it had is as it was.
- **`expressions[].hotkey`**: a LivLiv model's suggested key for each expression (format 4's `hotkey`, "1" to "9"), on
  `player.expressions`, only where the model names one; an entry without one is exactly as before. The player has no
  hotkeys of its own: to stream with them, see [VTuber Stage](https://github.com/livliv-dev/stage).
- **Lip sync from the text** (Chinese for now): `speech.say(clip, { text })` lays the line's syllables onto its sound.
  The mouth makes each syllable's vowel: round for o and u; i and e spread the lips only briefly in the middle of the
  vowel (40-80 ms) and not twice in a row, the mouth half open around it. The lips shut for 70 ms before b, p, m and f.
  Where the line does not fit its sound (another line, another reading), the mouth follows the sound alone, as without
  text: on Chinese lines from voices it was not tuned on, 94 % of right lines were used and 83 % of wrong ones refused.
  Used when all of the clip's sound is in before it is heard (a file decoded whole, a `Blob`, a WAV that downloads
  faster than it plays), for clips of up to 20 s; a clip decoded whole is worked out before it is scheduled. Numbers
  and clock times are read out; a line with a word in Latin letters is left to the sound. The readings come from
  Unicode CLDR's; the reader and its table (17 KB gzipped) load the first time Chinese text comes. Without `text`
  nothing changes, and nothing more is downloaded.
- `say(clip, options)`: `SayOptions` is the hooks as before plus `text`, `lang` (BCP 47; text with Chinese characters
  and no kana counts as Chinese when there is none) and `syllables` (a line's own, for a reading of yours or another
  language). `syllablesOf(text, lang)` gives them, to look at or change first; `Syllable` and `Vowel` are their types.
- **`maxFrameRate`** (an option, and a property on every kind of player): draws at most that many frames a second.
  `30` on a 60 Hz screen draws every other frame, about half the work; the motion keeps to the clock. Without it the
  player draws every frame the screen shows, as before.
- **`@livliv-dev/player/import`** (experimental): an optional entry (about 39 KB gzipped; the core entry is byte for
  byte the same) that turns a layered character made with another tool into a LivLiv model and plays it on `Player`:
  `loadAny(player, source)`, `importModel(source, options)`, `packLivLiv(imported)`, `detectFormat(files)`. It reads
  part lists (`rig.json`, `rig_manifest.json`, `rig_config.json`, `manifest.json`, `project.json`) with their part
  PNGs, `model.js` descriptors (as data, never run), `.k2d` and `.mbtk` packs, layered `.psd` files, and folders or ZIPs
  of part PNGs. The page `example/import.html` tries it; `scripts/import-to-livliv.mjs` converts from the command line.

### Changed

- **Lip sync: the mouth shuts on m, n and ng** in speech clips (`createSpeech`) without text, from the sound alone: on the hum of a
  nasal, the voiced, muffled stretch well under the vowels around it. On held-out sentences the mouth was shut before
  an m 46 % of the time, up from 17 % (Japanese 25 to 50 %, English 20 to 60 %; Chinese m mostly comes straight before
  a vowel, with little hum), and other consonants and the vowels are as before. In a clip decoded whole nothing else
  changes, frame for frame. Live audio (`startLipSync`) is as before.
- **Lip sync: a sentence that streams in** (a WAV `Response`) is measured against how loud the voice's last few
  sentences were, until enough of it has come. Its first second opened the mouth less than the rest; it now opens it
  about as wide (on 333 sentences, a fifth closer to the same sentence played whole). The first sentence a speech
  plays, and every clip decoded whole, are as before.
- **Lip sync on an `<audio>` / `<video>` element** (`startLipSync(player, element)`) waits for the audio output's
  latency, so the mouth moves with what is heard and no longer ahead of it (Bluetooth: 100-250 ms). The microphone and
  a `MediaStream` are read as they come, as before.
- The schema has a copy for each 4.x from 4.2 on (`schema/livliv-model-v4.2.json`, `schema/livliv-model-v4.3.json`)
  beside `schema/livliv-model-v4.json`, which is the newest (4.3). FORMAT.md says which to validate with: a reader
  ignores the fields it does not know.
- Fewer files at the top of the repository: the translated READMEs and FORMAT-v3.md are in `docs/`, CONTRIBUTING.md
  and SECURITY.md in `.github/`. The package has FORMAT-v3.md at `docs/FORMAT-v3.md`.
- The mark is drawn only where it has pixels: the free plan's watermark and the corner marks used to blend a quad over
  the whole canvas every frame, mostly transparent. Every pixel is the same; the GPU fills far less.

### Upgrading

- A model with `rig.parts` moves them by default: ears swing and twitch, masses sway (cheeks move only under a pointer).
  To keep such a model as still as 0.6 drew it: `setTuning({ parts: 0 })`. For recordings that come out the same on
  every run: `partsSeed`.
- `Tuning` has new optional keys (`parts`, `partsEar`, `partsCheek`, `partsMass` and the nine effects) and `LIMITS` new
  fields: TypeScript that maps every key of them (`Record<keyof Tuning, …>`) needs the new ones.
- `player.model.parts` is new: `[]` for a model without soft parts. So is `player.model.toggles`.
- The package is larger: the core entry is 45.5 KB gzipped in 0.6.2 and 57.4 KB now. The soft parts' code (10 KB
  more) is a file of its own, beside the others in `dist/chunks`, that a page fetches only when it loads a model with
  soft parts. A frame without the effects takes 3–4 % more CPU.
- A model's own strength (`tuning.parts`, `parts_ear`, …) that is no number from 0 up is left out; 0.6.1 passed it on as
  it was.
- Kujira (`characters/p01`) has nine more expressions (13 in all) and her two cheeks: about 380 KB more to load where a
  page loads her from the repository or its pages. What she had is as it was.

### Notes

- A recording (`PlaybackPose`) carries neither the pointer nor the touch reaction's expression: a cheek pressed while
  recording is not in it. Turn touch off while you record. The ears' twitches and the masses' sway are physics:
  `partsSeed` makes them the same on every run.
- Players up to 0.6.1 put the new feel settings a 4.3 model carries (`parts`, `parts_ear`, …) into `player.tuning`
  as they are, though they don't use them, and a page that hands `player.tuning` back to `setTuning` there throws
  (0.6.2 fixed it). The picture is not affected.

## 0.6.2

A fix. A page written for 0.6 needs no change.

### Fixed

- **`setTuning(player.tuning)` threw with some models.** A model whose file carries settings this player doesn't play
  (a newer format's, or a writer's own `x-*`), or a setting that isn't a number from 0 up, put them in `player.tuning`
  as they were, and handing that back to `setTuning`, as a page that saves and restores the settings does
  (`setTuning({ ...player.tuning, mouth: 1.2 })`), threw a TypeError and changed nothing. `player.tuning` now lists only
  the feel settings this player plays, each a number from 0 up (anything else stays in the model file, untouched), so
  handing it back works with any model, after a trip through JSON too.

## 0.6.1

A fix. A page written for 0.6.0 needs no change.

### Fixed

- **A character loaded while its canvas had no size lost its irises once shown.** In a container with `display: none`,
  a collapsed panel, or a page that lays its stage out after drawing (one opened in a background tab), the first frame
  was drawn at 0 × 0: the view came out as NaN and the masks the eyes are drawn through were made at no size and kept
  so. Shown, an iris off the middle of its eye (any glance aside) was not drawn, only the whites, until the character was
  loaded again, and every frame logged `GL_INVALID_FRAMEBUFFER_OPERATION … Attachment has zero size`. A frame at no size
  now draws nothing, and the first frame with a size draws as usual. From 0.3.0 a frame at no size with the eyes
  glancing aside did it; from 0.6.0, whose first frame warms the masks up, any first frame at no size did.

## 0.6.0

Long hair that swings and rests on the shoulders, feel settings an editor can change while the character plays, an
advanced entry for code that runs the renderer itself, and VRM files from Blender that play. A page written for 0.5
needs no change. What it will see change, all on purpose (below): long hair swings, and long hair lying on the body
moves less with the head; a model whose file sets `tuning.blink`, `expr` or `mouth` plays them; the idle motion
turned back on eases in instead of jumping; and blinks no longer show a see-through iris halfway.

### New

- **Feel settings, live.** `player.tuning` is the character's feel settings as it plays (its model's `tuning`; a frozen
  copy), and `player.setTuning(changes)` changes some of them without loading the character again: `undefined` puts
  one back to the model's own, each load starts from the new character's own. On `Player` and `BodyPlayer`. Changing
  `turn`, `nod`, `fringe` or `hairRest` on a model with keyforms measures its key poses again, so it draws exactly as
  it would loaded with those settings. See [API.md](API.md#feel-settings-tuning-and-settuning).
- **`blink`, `expr` and `mouth` from the model's `tuning` count**, as on livliv.ai: how often the idle motion blinks,
  how readily face tracking reads a smile, how far face tracking and live lip sync open the mouth (lip sync's own
  `gain` multiplies with it). A `Host` may carry `tuning` (optional): drivers read it there. **A model whose file sets
  them to other than 1 plays differently from 0.5** (`{ "blink": 2, "mouth": 0.5 }` blinks twice as often and opens its
  mouth half as far); the featured characters set them to 1 or not at all.
- **`load(source, { continueMotion: true })`**: the same character loaded again (an editor's change) goes on moving
  from its last frame (its springs, the body's lag, the long hair's swing, the expression showing) instead of starting
  again at rest.
- **`@livliv-dev/player/runtime`**, an advanced entry: the renderer (`Puppet`) and the motion modules, for code that
  runs its own frame loop, with `meshes()`, `rgbaAt()` and `layersAt()` to ask what is drawn where. Outside the
  compatibility promise of the other entries: pin the exact version. See [API.md](API.md#advanced-livliv-devplayerruntime).
- **`packageModelJson(paths)`**: which `model.json` among a package's files is its own, as `load()` picks it.
- **Format 4.2** ([FORMAT.md](FORMAT.md#5-profile-tuning-anchors)): `tuning.gaze`, `tuning.fringe`,
  `tuning.hair_sway` and `tuning.hair_rest` in the schema, all optional. The player read `gaze` and `fringe` before, but
  the schema refused a file that had them. The `Tuning` type is exported.

### Changed

- **Blinks without a see-through iris.** Halfway through a blink the open eye used to fade out from eye-open 0.2 down
  while the closed eye faded in under it: for a few frames of every blink the iris showed as a grey, see-through smear
  (most on pale irises, and for as long as a face-tracked eye stays half shut). The open eye now stays whole until it is
  squashed to a thin slit and goes in a short step (eye-open 0.06 to 0.03), and the idle motion holds each blink shut
  for 35 ms: the close takes 75 ms and a frame often missed its bottom (a third of the blinks at 60 fps, two in three in
  a 30 fps recording never showed the closed eye); now every one does. **Every character blinks this way at default
  settings.** A frame with the eyes open 0.2 or more, or shut, draws exactly as in 0.5; between 0.08 and 0.05 the open
  eye shows as a thin slit where it used to be a fading smear. Each of the idle motion's blinks ends 35 ms later, so
  its later blinks and small glances fall a little differently. A new switch, `player.blinkHandover = false`, blinks as
  before ([API.md](API.md#blinks)). `BodyPlayer` (VRM, PNGTuber) is unchanged. In the runtime entry:
  `Puppet.blinkHandover`, `blinkHold` on `LivelyIdle` and `IdleDriver` (0 unless set), `BLINK_HOLD`, `eyeFade`,
  `blinkOpen`, `blinkOver`.
- **Long hair swings below the shoulders** ([#15](https://github.com/livliv-dev/player/issues/15)). Below the jaw, long
  hair used to follow the torso, so its tips moved less than the hair at the shoulders. A gentle pendulum, thrown by the
  head's and the torso's moves and settling by itself, now swings it sideways, more toward the tips (twin tails and
  ponytails included); hair over the body swings less. **Characters you already have move this way too: at their
  default settings their hair tips sway when the head turns or the body leans.** The rest pose is unchanged, and a
  character whose `tuning.hairBack` (format 4: `hair_back`) or new `hairSway` (`hair_sway`) is 0 draws every frame as
  in 0.5.
- **Long hair lying on the body goes with the body.** From the neck down, long hair over the shoulders and chest used to go
  almost wholly with the head, so a large move of the head and the torso together slid it over the clothes and showed
  what it covered between the strands (light clothes in fragments through dark hair, a hard edge along a collar). Where
  hair lies over the body it now takes less of the head's motion and more of the body's; hair beside the body, the bangs
  and the long hair's swing are as before. **Characters you already have move this way too: their chest hair moves less
  when the head turns.** The rest pose is unchanged, and a character whose new `tuning.hairRest` (format 4:
  `hair_rest`) is 0 draws every frame as before.
- **VRM files from Blender** ([#1](https://github.com/livliv-dev/player/issues/1)): a VRM 1.0 whose licence URL is not
  VRM's own (the author's terms page) plays, with that URL in its terms; node constraints that depend on each other in a
  circle are left out with a warning instead of refusing the file; a file that cannot play says why in the exporter's
  terms (bones the humanoid lacks, no meta, a VRM version this player does not read). A `.vrm` URL given to a `Player`
  says to use a `BodyPlayer`.
- **`modelFiles()` takes names with `#` and `?`**, which it refused before, as `load()` takes them. Its paths stay safe
  to write out: it refuses a name that would leave the package (as opening a `.livliv` does), and one with a control
  character or `:`, now from a package too. Its errors name the file.
- **A model's first frame draws everything once, out of sight** (Player only): every layer's pictures, the eyes'
  masks, the stencil. Some browsers put off a texture's upload until it is first drawn, so the first blink, glance or
  expression after a load could stall a frame. The renderer underneath has it as a switch (`Puppet.prewarm`), off.
- **The idle motion going on again doesn't jump.** After frames drawn with `idle` off, it used to go on from where it
  had stopped, in one frame; now it eases in from the pose those frames showed, over 0.4 s. A player whose idle motion
  is never turned off plays exactly as before.
- The model schema compiles without warnings in ajv's default settings (it logged two); it accepts and refuses the same
  files.
- The repository's featured characters are livliv.ai's current builds: 13 refreshed, Mochi and Kotaro gone (23). A page
  that loads Mochi or Kotaro from GitHub Pages keeps working: their folders and packages stay there, unlisted.

## 0.5.1

Two optional settings for how strongly a character moves. A page that doesn't use them draws exactly as with 0.5.0.

### New

- `act(action, strength)`: a short move at a share of its full size, from 0 to 1 (default 1). It takes as long as
  before. See [API.md](API.md#motion-strength).
- `bodyMotion` (0 to 1, default 1): scales the live torso turn and lean, before `parameterProfile`. Recorded poses
  already include it, so replaying them doesn't scale them again.
- The repository's featured characters now include four full-body ones: Tsubaki, Neve, Juno and Viola.

### Changed

- The package builds itself when it is installed straight from GitHub (`prepare` instead of `prepack`), so
  `npm install github:livliv-dev/player#<commit>` gives a working copy.

## 0.5.0

Full-body characters, standing on the ground, with a choice of shot. Half-body characters draw exactly as in 0.4, and a
page written for 0.4 needs no change.

### New

- **Full-body characters**, livliv.ai's newer kind: drawn head to feet, the feet on the ground. The upper body moves as
  a half-body character's; the whole figure sways from the ankles, the hips shift their weight, a skirt's or coat's hem
  trails behind; leaning toward the camera or a hop crouches it, a hop lands, and lip sync dips the upper body. See
  [API.md](API.md#full-body-characters).
- **Choose the shot** with `view.fit`: `'frame'` (head and chest, the default), `'knee'` or `'whole'`.
- **For drivers and recordings:** `ModelInfo.fullBody`, `frame.talk` (the talking bob, apart from `frame.move`),
  `frame.grounded` and the `Fit` type. A full-body character's `PlaybackPose` keeps `crouch`, `dip` and `talk`, and
  `renderPose()` draws them again.
- **Format 4.1** ([FORMAT.md](FORMAT.md#full-body-characters-41)): `anchors.frame`, `anchors.body`,
  `anchors.hair_bottom_y`, `rig.lattice` and the feature `full_body`, in the schema too.
- A model's `tuning.fringe` (how far the bangs stand off the face) is read.

### Changed

- Lip sync puts its talking bob in `frame.talk` instead of adding it to `frame.move.y`; the picture moves as before.
- What drivers write to `frame.move` and `frame.talk` is kept to numbers: a NaN counts as no move.
- TypeScript code that builds a `Frame` or a `ModelInfo` of its own (a test's stand-in) adds the new fields.

## 0.4.0

Ways to record a character and show it in more than one place, and two changes to what a character does: the chest
spring is off, and full-body characters wait for a later version. A page written for 0.3 needs no change.

### New

- Recorded poses: `getPose()`, `onFrame` and `renderPose(pose, dt, size)` on `Player` and `BodyPlayer`, to keep each
  frame's pose and draw it again, in another window or at a video's exact size. See [API.md](API.md#recorded-poses).
- `renderWhenHidden`: keep drawing while the canvas is out of view, for a live output or a recording.
- Response profiles, which reshape params one by one (range, curve, smoothing): `parameterProfile` and
  `parameterSample` on both players, `profile` and `sample` on face tracking, and `TrackingFilter`,
  `readTrackingProfile()`, `parameterRule()` and `TRACKING_PARAMETERS` from `@livliv-dev/player/tracking`. See
  [API.md](API.md#response-profiles).
- `getAnchor('head' | 'body')`: where the head and the torso were drawn, to attach things that follow the character. A
  `Body` of your own can give its own with `anchor()`.
- Face tracking: `deviceId` picks the camera, and `tracking.video` is its preview.
- Speech: `say()` takes a fetch `Response`, played as it streams in, and hooks (`onStart`, then `onEnd` or `onFail`);
  `volume`, `level`, `vowel`, and `stream`, the voice as a `MediaStream` for a call or a recording.
- `modelFiles()`: a model's own files, to save or package a character with a project.
- `new PngBody({ pixelated: true })`, for pixel art.

### Changed

- **The chest spring is off**, as on livliv.ai: the player ignores a saved `rig.body.bust`, so packages exported before
  keep still there too, and the featured characters now say 0. Breathing stays. At rest a character draws as in 0.3, to
  the pixel; the difference shows only on characters that had it, around the chest, while they breathe and move.
- **Full-body characters**, livliv.ai's newer kind (`anchors.body` in `model.json`), are refused with
  `missing-feature`: this version would show the whole tall canvas with the feet sliding. A later version plays them,
  and a `PlaybackPose` already has room for their moves (`crouch`, `dip`, `talk`, unused here).

### Fixed

- The expressions' `label` and `labels` keep their types on both players (#8).
- A streamed WAV plays at its own sample rate (#6).
- Face tracking tilts the head the same way as the face (#5).

### Featured characters

They are not in the npm package.

- 17 of the 21 rebuilt, as livliv.ai now shows them, and their covers redrawn.
- `rig.body.bust` is 0 in all of them.

## 0.3.0

The first version on npm, with the interface settled first: these change what a page written for 0.2 does.

### What to change

| 0.2 | 0.3 |
|---|---|
| `import ... from '@livliv/player'` and its subpaths | `'@livliv-dev/player'`, the package's name on npm. |
| `player.act('away')` | `player.setAway(true)` and `setAway(false)`. `act('away')` now throws: it was a switch among one-off moves. |
| `player.puppet` | No longer in the types. `player.poke()` and `player.canvasToModel()` are what pages used it for. The field still exists and can change in any version. |
| `player.load(a); player.load(b)` played `a`, then `b` | The new load replaces the one running, which rejects with an `AbortError`. If you catch errors, let this one through: `if (e.name === 'AbortError') return`. |
| `dispose()` on a load running rejected with an `Error` | It rejects with an `AbortError`, as `load()` on a disposed player does. |
| Errors told apart by their message | `e.code`, on a `LivLivError`. The messages can change. |

### New

- `load(source, { signal, onProgress, poster })`: call a load off, follow how far it has come, show a picture until the first frame.
- `LivLivError`, with a `code` for each reason, from `@livliv-dev/player` and `@livliv-dev/player/body`.
- `player.contextLost` and `player.onContextLost`: the page hears when the WebGL context is gone. See [API.md](API.md#when-the-context-is-lost).
- `dispose({ release: true })`: gives the WebGL context up, for a canvas leaving the page.
- `player.setAway()`, `player.poke()`, `player.canvasToModel()`.
- `example/react.html`.

### Changed

- A model that breaks while it is built leaves the character before as it was, to the pixel. It used to leave an empty canvas.
- The pose stays in the ranges of `PARAM_RANGES` on `Player` too, as it did on `BodyPlayer`. A value that is not a number counts as the default.
- `maxPixelRatio` can be read and changed on a `Player`.
- `snapshot()` on a `Player` draws first, so it is the pose as it is now, on a paused player too.
- A `BodyPlayer`'s `Frame.time` counts the frames before this one, as a `Player`'s does. Its idle motion runs one frame later.
- The two classes now share their code. Nothing a `Player` draws changed: frame by frame, with the same random numbers, 1300 frames each of 4 characters came out identical.

See the [commits](https://github.com/livliv-dev/player/commits/main) for what came before 0.3.

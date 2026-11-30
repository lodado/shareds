---
name: voxel-character
description: 'Build a rigged 3D pixel-art character (3D 픽셀 캐릭터, 복셀 캐릭터, 파츠 조립 캐릭터): a voxel body that walks, works and turns through eight directions, with painted head images in any art style whose faces, hats, coat colours, tools and shields swap in a browser workshop page. The painted heads get a depth and a collision volume so near arms and tools cover them and swings never pass through a face. Use for a character or a cast built from swappable parts, a character workshop or dress-up page, or fixing such a character when its head looks too big, ignores perspective or gets pierced by a tool. Not for a rigid prop or vehicle that only turns (sprite-stacking) or hand-drawn frame animation (pixel-sprite-animation).'
allowed-tools:
  - Bash
---

# Voxel character

A character in two halves. The body is voxels: a rig with two-bone IK poses it, and every frame is rendered from the
real 3D pose, so it turns and animates without drawing. The head is a painted image, one per view, because a face
drawn by hand (or by an image generator) reads far better at 20 px than any voxel face. The bake pins the painted head
to the voxel neck, gives it an invisible depth volume so nearer body pixels cover it, and pushes held tools out of
that volume. A workshop page then combines faces, headwear, coats, tools, shields and actions in the browser.

Scripts need Python 3 with Pillow and NumPy (`uv run --with pillow --with numpy python ...`). Paths below are
relative to this skill's folder; work in a project folder of your own, never inside the skill.

## 1. Write the spec

Copy [scripts/example/character.json](scripts/example/character.json) into the work folder and edit it:

- `title`, `ui`: page title and button labels. Write them in the user's language. `ui` keys: `face`, `helm`, `coat`,
  `tool`, `shield`, `act`, `play` (row names), `none`, `shieldOn`, `playOn`, `playOff`, `left`, `right`, `rand`
  (buttons) and `party` (the line over the saved party).
- `tools`: label and voxel part per tool (`weapon_pick`, `weapon_axe`, `weapon_mattock`). `shield`: offer a shield.
- `actions`: label, source animation (`idle`, `walk`, `mine`, `dig`, `attack`, `chop`, `block`, `hurt`, `gather`) and
  directions (even numbers 0-14; 8 faces the camera, 12 faces right). Work actions read best from the four side
  diagonals `[12, 10, 4, 6]`. `mine` swings sideways into a wall; `dig` swings into the floor ahead of the feet.
- `coats`: one swap per entry, a six-tone ramp from dark to light, or `null` for the baked coat colour.
- `ramps`: recolour a body material for every variant, with as many tones as the built-in ramp (six; `iron` has seven): `coat` (torso and sleeves), `leather` (boots, belt, cuffs,
  gloves), `trouser`, `shirt` (collar), `bronze` (buckle, belt lantern), and `wood`, `steel`, `iron` for tools and shield.
- `faces`, `hats`: imported head strips from step 3, each with a label.
- `head.neck`: voxels of neck between collar and chin. 0 suits a stocky build or a beard that covers it; a
  beardless face needs about 2, or it sits on the collar with no neck. Longer reads as a stalk in profile under a
  bald or short-haired head. Set `ramps.skin` to the faces' skin tone: six RGB triples from dark to light, picked
  from the cheek and its shadow on an imported strip.

A new body shape, tool or action is code: see [references/body-and-motion.md](references/body-and-motion.md).

## 2. Generate the head sheets

```bash
python scripts/heads.py layout layout.png
```

`layout.png` holds five plain heads in the angles and sizes the import expects: front, front three-quarter facing
right, right profile, back three-quarter facing right, back. Give it to the host's image generation tool as a
composition reference with one sheet per face or hat. The prompts, the style line for each look and what to reject
are in [references/heads.md](references/heads.md). Generate one sheet at a time and look at every sheet before
importing it: five whole heads in a row with gaps, the same person in all five, nothing cropped. Ask for the
layout's own aspect ratio (a wide strip); a square sheet crowds the heads together.

Faces are bare heads (hair, no hat). A face lands about 20 px wide on the page, so features drawn thinner than a
tenth of the head vanish: reject a sheet whose mouth is a hairline. A hat sheet shows the hat on a flat magenta head, which the import deletes.

## 3. Import

```bash
python scripts/heads.py import face-a.png heads/face-a.png
python scripts/heads.py import helmet.png heads/helmet.png --hat
python scripts/heads.py import crown.png heads/crown.png --hat --sit-on-hair  # the hair shows through
```

The import finds the five heads, pins each one by its centre and a brim line half a head's width below the crown
(the front view's width, or the layout's head width when a beard or hair makes the front view wider), scales a fifth of the sheet to 40.2 game px times `--scale` (0.78), quantizes to the body palette plus the
sheet's own 24 colours, and mirrors the right-facing views into the left ones. Pass `--brim` when a tall topknot or
spiky hair puts the crown far above the skull. A hat with a face opening above the brim (a hood, an open helm) keeps
the face showing through that opening.

```bash
python scripts/heads.py preview heads/face-a.png heads/helmet.png preview-a-helmet.png
```

`preview` puts a hat strip on a face strip the way the page does and writes the eight views enlarged (front first,
then front three-quarter, profile, back three-quarter and back facing right, then the three mirrored). Run it for
every face under every hat before baking: the eyes must show in the first three views, and a hat that hides them is
regenerated, not baked.

Look at each imported strip at 10x before baking. The eyes and mouth must still read in the front, three-quarter and
profile cells; repaint a mouth that came out under 3 px wide on the strip, or regenerate the sheet.

## 4. Bake

```bash
python scripts/bake.py character.json workshop.html
```

A bake of three tools, two shield states and four actions takes about 35 s and writes one self-contained page. The
crop is the union of every frame and every head, so nothing touches the edge.

## 5. Look before reporting

Run `python scripts/check.py` after changing any script. Then open the page in a real browser and look at enlarged
renders, not the page thumbnail:

- The page as it opens: it plays the walk facing direction 12, so that is the first thing anyone sees.
- The exact combination the user named or screenshotted, in the pose and direction they showed.
- Both profiles (directions 4 and 12) and both back diagonals: near shoulder and a pick on the near shoulder cover
  the head, the torso is wider than the head, no tool crosses a face.
- From behind (0, 2, 14): no beard lies across the back, and a hood still drapes over it.
- Every face under every hat from the front: the eyes show.
- Every frame of each work action uncropped, laid out in sequence, at 3x. A pick head cut off in a contact sheet is
  usually the sheet's crop, not the bake.
- 320 px width with no horizontal scroll, and no console errors.

For an enlarged contact sheet, run this in the page and save the data URL. The page's own `paint` draws one
character; the global `t` is the time in ms; `D.crop` is `[x, y, width, height]` of one cell; `D.ms[act]` holds the
frame times. `act`, `face`, `helm` and `tool` are the keys of your spec, `shield` is `"on"` or `"off"`.

```js
const act = Object.keys(D.acts)[0],
  d = D.acts[act].dirs[0]
const [, , w, h] = D.crop,
  c = document.createElement('canvas'),
  o = document.createElement('canvas')
c.width = w
c.height = h
o.width = w * D.ms[act].length
o.height = h
D.ms[act].forEach((_, f) => {
  t = D.ms[act].slice(0, f).reduce((a, b) => a + b, 0)
  paint(c, {
    face: Object.keys(D.faces)[0],
    helm: 'none',
    coat: Object.keys(D.coats)[0],
    tool: Object.keys(D.tools)[0],
    shield: 'off',
    act,
    d,
  })
  o.getContext('2d').drawImage(c, f * w, 0)
})
o.toDataURL()
```

Images load on first use, so call it twice a second apart. Scale the saved PNG 3x with nearest-neighbour. For more
rows, make `o` taller and draw each combination at its own `y`.

Report which of these ran. Playback timing and foot slide need the page playing, not stills; say so when only stills
were checked.

## Numbers that hold

| Setting           | Value                                        | Why                                                                                               |
| ----------------- | -------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Neck              | 2 voxels for a beardless face                | Longer reads as a stalk under a bald head in profile; 0 leaves the chin on the collar.            |
| Head scale        | 0.78                                         | 0.86 reads as a big head; 0.70 blurs eyes and mouth into a smear.                                 |
| Body zoom         | `[1.0, 1.25]` across, up                     | A taller body fixes a top-heavy look; a uniform zoom widens the shoulders into a bodybuilder.     |
| Torso depth       | about the torso width                        | A shallow torso is narrower than the head in profile, so the head reads as nearer than the body.  |
| Brim line         | 0.5 x head width below the crown             | Splits face and hat; a hat replaces the hair above it. A wide beard does not count as head width. |
| Head depth volume | skull r 8 at z 34.5, chin r 6 at y 8.5, z 27 | Ordering and collision use it; set `head.blobs` for a very different head shape.                  |
| Collision margin  | 1 voxel                                      | Tools stop just outside the head volume.                                                          |

## Lessons

Fix the cause where it cannot recur, add a case to `scripts/check.py` built from the real mistake that fails before
the fix, then add a row here. Delete a row once code makes the mistake impossible.

To test and sharpen the skill as a whole (a blind trial by a fresh agent, a coverage count, fixes, an independent
review, a second trial), follow [references/improving.md](references/improving.md).

| Date       | Mistake                                                                                     | Rule                                                                                                   | Enforced by                                 |
| ---------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------- |
| 2026-11-27 | Swapping a helmet changed the face under it                                                 | A hat keeps only pixels above the brim; faces and hats are separate layers                             | `check.py` hat case                         |
| 2026-11-27 | A wide straw brim kept a band of the generator's bald head under it                         | Generate hats on a magenta head; the import deletes it and keeps what hangs from the hat               | `check.py` magenta-head case                |
| 2026-11-27 | Head crops cut from a full-body sprite came out wedge-shaped at some angles                 | Generate whole bare heads, never crop them from a body sprite                                          | Prompt in heads.md                          |
| 2026-11-27 | A swung tool passed through the lower face                                                  | Push the grip out of the head volume while posing                                                      | `check.py` collision case                   |
| 2026-11-27 | Drawing the head over everything hid the near shoulder and a slung pick behind it           | Order every limb, tool and shield pixel against the head depth                                         | `check.py` covering case                    |
| 2026-11-27 | Exempting tools from depth ordering to hide a tool crossing the face broke perspective      | Fix crossings with collision or the pose, never by skipping ordering                                   | `check.py` covering case                    |
| 2026-11-28 | The walk carried the haft at neck height, so in profile it lay across the throat            | Carry a tool on the shoulder below the neck                                                            | `check.py` shoulder case                    |
| 2026-11-28 | A swing wind-up and smear ran the haft across the eyes                                      | Keep hands in arm reach; clear the face by tilting the haft, not by raising the hand                   | `check.py` face, reach cases                |
| 2026-11-28 | A neck 4 long and 4 thick read as a stalk in profile under a bald head                      | A short neck as thick as the jaw: about 2 long, 6 wide, 7 deep                                         | `check.py` stalk case                       |
| 2026-11-28 | The import shrank a face to about 20 px and its mouth to one pixel                          | Ask for a bold mouth; zoom the imported strip and repaint a mouth under 3 px wide                      | Prompt in heads.md, step 3                  |
| 2026-11-28 | Colours baked in the rest pose left a side-on torso one flat tone, with no volume           | Light every view from the upper left of the screen; lift the near sleeve one tone                      | `check.py` lit-side case                    |
| 2026-11-28 | Seen from the tool side the shoulder cap swallowed the carried haft and the elbow stuck out | Rest a carried haft on the shoulder (`rest`); tuck the carrying elbow down (`elbow_hi`)                | `check.py` carried-haft, elbow cases        |
| 2026-11-27 | A beardless face sat on the collar with no neck                                             | Raise the head on `head.neck` and draw a skin neck under it                                            | `check.py` neck case                        |
| 2026-11-27 | A shallow torso made the head look nearer than the body in profile                          | Torso depth close to its width                                                                         | `check.py` torso case                       |
| 2026-11-27 | A uniform 1.4x body zoom widened the shoulders                                              | Grow the body taller, not wider                                                                        | Spec default                                |
| 2026-11-27 | Armour-style plate bands on every limb read as an inflated tyre man                         | Cloth parts: one sleeve per arm, a cuff, no per-segment gradient bands                                 | Parts in body-and-motion.md                 |
| 2026-11-27 | Anchors read by eye per sheet drifted between faces                                         | Find heads and anchors from the sheet itself                                                           | `check.py` centring case                    |
| 2026-11-30 | A beard wider than the skull lowered the brim, so a helmet covered the eyes                 | Measure the brim from the head width, not from a front view widened by a beard                         | `check.py` wide-beard case                  |
| 2026-11-30 | A hood's thin rim beside the magenta head was deleted, and magenta tinted the hat edge      | Delete the key colour by hue from the key head outward; drop only the dark line facing the empty sheet | `check.py` hood-rim, dark-hood, tint cases  |
| 2026-11-30 | A hood showed an empty hole where the face should be                                        | Above the brim, the face shows through any opening the hat encloses                                    | `check.py` opening cases                    |
| 2026-11-30 | Ordering the chest against the head hid a long beard in profile                             | The torso never covers the head from the front or the side                                             | `check.py` torso case                       |
| 2026-11-30 | A bald elder walked away with his beard painted across his back                             | In the back views the back covers the head image below the nape, under the hat                         | `check.py` back, page-order cases           |
| 2026-11-30 | The wind-up held the haft beside the face in 3D, but on screen it ran down the face         | Measure crossings on screen per view; keep wind-up hands below the chin                                | `check.py` on-screen crossing case          |
| 2026-11-30 | A "dig down" action built on the sideways `mine` never reached the floor                    | `dig` lands the tool on the ground ahead of the feet                                                   | `check.py` dig case                         |
| 2026-11-30 | A helmet's rim and nose guard covered the eyes, seen only after the bake                    | Ask for a rim above the eyebrows; preview every hat on every face before baking                        | Prompt in heads.md, `check.py` preview case |

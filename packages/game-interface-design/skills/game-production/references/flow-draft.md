# The flow draft

A page a person can read left to right and know what the change is like to play. It comes with every plan that changes a
screen, in the same reply.

## What it looks like

![The example board](../examples/lighthouse/board.jpg)

This is the look to match. Open it before you draw. `flow-board` draws it; when you build a board by hand on a canvas,
use the values under [By hand](#by-hand).

- **A row per subject, a cell per moment**, in the order a player meets them: the first place it shows, the tap, the
  choice, the turn after, what it leads to later, the way out.
- **One rail.** The cells of a row hang on one thin line and are numbered 1, 2, 3 on it. Beside the number stands the
  screen's name, only when the player has just come to that screen. The number of a refusal or a loss is dark red.
- **One press per cell**: a red ring around the thing pressed, with the cell's number at its corner. It is the press that
  leads to the next cell. Ring the button, not the area around it. When time passes, or the whole screen is the control,
  ring nothing (`"ring": false` on the item).
- **Three steps of text under the picture**, never more: the name in bold, the line, then the press as a chip with an
  arrow to what it does. Other ways out (close, not enough, a second tap) follow in grey.
- **Today stands close beside its cell**, a quarter of the usual gap away, with grey words and no number: `before`. A
  change to something that exists, a rule as much as a picture, needs it. This is often the clearest pair on the board.
- **Ideas to choose from** carry their name as a chip, and have no numbers and no rail: nothing follows anything.
- **Cells of one size in a row.** Crop a wide game to the part that matters (`crop`), the same share in every cell, so the
  text in it can be read. Cut a video before you place it: the half that never changes makes the row twice as tall.
- **Nothing else.** One accent, the red of the press. No second colour in the text, no arrows across pictures, no panel
  around a cell, icon, badge, legend, shadow or gradient. What does not change is one line at the top, never a cell.

And what it holds:

- **At least one refusal or loss.** Show the price before the act and what is spent after it.
- A feature with several parts needs 2 to 4 rows and 10 to 25 cells, a small change 6 to 10. The first row carries the
  decision. Do not add a cell that shows nothing new: another screen size, the same picture with other words.
- A change that is about movement or sound uses a short video in that cell (`video`). Twelve videos of nearly the same
  screen tell less than a copy to play: give the copy, and keep the board to today, the ideas and the odd cases.

### The words

| Text    | Room                    | What it says                                                       | Not                                                       |
| ------- | ----------------------- | ------------------------------------------------------------------ | --------------------------------------------------------- |
| Summary | 2 lines at the top      | What stays as it is                                                | How the draft was made                                    |
| Row     | a few words, 1 line     | The subject: "When it is refused"                                  | "Flow 2: error handling"                                  |
| Name    | 2 to 4 words, 1 line    | What this moment is: "The price first"                             | The screen's name again, or the press that led here       |
| Line    | 1 or 2 sentences        | What the picture cannot show: when, how much, until when           | What anyone sees: "A sheet with a Send button opens"      |
| Press   | the player's own action | "Tap Send", "보내기를 누르면", "After 2 nights"                    | "User clicks the CTA"                                     |
| Result  | 1 sentence              | What changes and where it leads: "Takes the oil, closes the sheet" | "It works", or a rule that belongs to every cell of a row |

Say a thing once. When the line and the result say the same, cut the line to what is left. When four cells have the same
press, the first one says it. `flow-board` stops with `too_long` when a text does not fit; cut words, do not shrink type.

### By hand

| Part      | Value                                                                                                                                                                                     |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Board     | `#0f1419`, padding 48, 32 between rows, a 1 px `#3a464f` line and 28 above each row                                                                                                       |
| Type      | One sans family. Title 34, summary 20, row 28, its goal 18, name 22, line and result 17, the quiet outcomes 16. Bold for titles, names and numbers only                                   |
| Colours   | Titles, names and results `#ffffff`, lines `#e6eaec`, quiet text and screen names `#aeb8be`                                                                                               |
| Picture   | 390 wide for a phone, radius 12, 1 px `#3a464f` outline, 44 between cells, 12 between today and new                                                                                       |
| Rail      | 2 px `#56646f` through the middle of 36 px circles, `#e6eaec` with 18 px `#0f1419` numbers; the screen's name 12 beside, 16 px. It ends at the last cell. A loss: `#4a1f1c` and `#ffb4a8` |
| Ring      | 3 px `#ff3b30`, radius 8, 4 px outside the target. The number: a 24 px circle of the same red, white 14 px, on the top left corner; beside a target smaller than 48 px, never on it       |
| Chip      | `#27323b`, padding 2 and 8, radius 4, 16 px. A quiet outcome has a 1 px `#3a464f` outline instead, "Now" a 1 px `#56646f` one                                                             |
| Distances | 24 under a row's head, 14 above and below the picture, 10 under the title, 6 between texts and 10 above the first press, no text wider than 460                                           |

## Rows first

Write the rows as text before any picture, one line per cell: what the player sees, what they press, what happens then.
[The short example](../examples/flow.md) is the whole form. Then put them in the plan file and read them against the
rules. A rule with no cell is a missing cell, or a rule nobody will notice in play. Read each row as the player: would
they know this is here, what to press, what it costs, and that it worked?

## Real screens

Draw with the game, not beside it.

1. **Copy the source** at the current main commit to a folder outside the repository. The repository does not change
   before approval.
2. **Lay the change over the copy** with a script that keeps the originals and replaces a piece of text only when it is
   found exactly once. It can be run again after main moves, and it fails loudly when the code under it has changed.

   ```js
   function edit(file, pairs) {
     let text = readFileSync(join(ORIGINAL, file), 'utf8')
     for (const [from, to] of pairs) {
       if (text.split(from).length !== 2) throw new Error(`${file}: expected once: ${from.slice(0, 80)}`)
       text = text.replace(from, () => to)
     }
     writeFileSync(join(COPY, file), text)
   }
   ```

3. **Use the game's own parts**: its rows, buttons, sheets, icons, fonts, text files. A new part is a finding for the
   plan, not a quiet addition.
4. **Set each scene from a saved run**: load the save, set the few values the scene is about, open the screen. No saves?
   Let a script play the copy and save where it stops. In an action game a scene is a moment: a seed, a bot that steers,
   and the second or the event to stop at. Do not type numbers into the page that the rules would not produce.
5. **Hold chance and time still** so a second run gives the same picture: seed `Math.random`, and stop the clock the game
   reads. Playwright's `clock.install` keeps ticking until `clock.pauseAt`. CSS animations ignore a faked frame clock:
   pause them and set `currentTime` on each of `document.getAnimations()`.
6. **Capture** at the size the profile names; without one, 390x844 at 2x for a phone game, the game's own window for a
   desktop one. Then check the other sizes it supports, 320 wide and landscape on phones, and measure overflow there;
   they go on the board only when they differ. Try the check once on a page you know is broken.
7. **Open every picture.** Look for cut text, an empty list, a loading notice, a coach mark left on, a value that
   contradicts the cell before it.

A screen the game does not own (a share sheet, a store, a messenger) is not drawn. Show the game just before and just
after it, and the thing that was sent.

A game that cannot be run (no source) gets drawn screens, and the page's first line says they are
drawn.

## The plan file

The draft is a `screen-plan` file. Load that skill for its field list and writing rules; the board reads it like this:

| On the board                    | In the file                                                                                                                         |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| A row                           | A flow. Its `name` is the row's title; `goal`, when given, is the line under it                                                     |
| A cell                          | A step: `capture`, the `item` acted on, and `note`, the line under the picture                                                      |
| The words beside the number     | The name of the capture's screen                                                                                                    |
| The cell's name                 | The capture's `caption`                                                                                                             |
| The ring                        | The `box` of the step's `item`, unless it has `"ring": false`                                                                       |
| The bright press and its result | The outcome of that item that leads to the next cell: its `trigger` and `response`, or an alternative's                             |
| The grey ones                   | The item's other outcomes, then the other items of the capture that have an `interaction`                                           |
| The line at the top             | The plan's `summary`: what stays as it is                                                                                           |
| A dark red number               | The capture's `state` is `error`. A loss counts, not only a refusal                                                                 |
| A rule                          | A policy, cited by `refs` on the item that shows it                                                                                 |
| Today beside the new            | `before` on the capture: a picture of the same size, with `beforeCaption` and `beforeNote` when the new words do not fit it         |
| Part of a screen                | `crop` on the capture, `{ x, y, w, h }` in percent                                                                                  |
| Movement or sound               | `video` on the capture; `image` stays as its still. It starts muted, its controls show on hover: say in `summary` that it has sound |

Time passing is an outcome like any other: give the item that ends the turn an alternative with `when: "After 2 nights"`
that leads to the later capture. When nothing connects two moments, they belong in two rows. In a row that compares
outcomes, the `when` names the other case: "If the next run is lost". `screen-plan` warns `no_error_flow` when the red
cell sits inside a main row; that warning can stay.

Ideas to choose from are outcomes too: the item that starts the moment gets one alternative per idea, with the idea's name
as its `when`, and the row gets `"compare": true`, which takes the numbers and the rail away. A cell that skips a few
actions says them in the `when`: "Fight the beast in the cave and win".

Measure boxes from the running page with that skill's `snippet`: the ring is drawn there. Give a capture the item the row
moves on, the other ways out worth a grey line, and those a rule needs, no more. A `missing_state` warning can stay as well.

```sh
node <screen-plan>/scripts/cli.mjs validate plan.json                    # the shape, and that each cell leads to the next
node <this-skill>/scripts/flow-board.mjs plan.json board.html            # the draft itself; stops on a gap
node <this-skill>/scripts/flow-board.mjs plan.json project/Name.dc.html --sheet media/name.jpg --canvas <page id>
```

`flow-board` refuses to draw when a rule is on no cell, a cell has no name or line, nothing is pressed in a cell, the ring
is outside its picture or covers over a third of it, a text does not fit, a number the player or the owner reads is in no
rule, a picture is missing or another size, or no capture has the state `error`. Numbers are read from the summary, each
row's goal, the words under both the new and the current look, and what each press does: a rule that moves a number names
both, "raises 40 to 52". Fix the draft. Do not reword a rule to fit a wrong cell.

A change of looks alone has no `policies`. Only names, sentences and pictures are checked then, and the command says so;
when that note appears for a change that does have rules, they are missing from the file.

It cannot see whether the picture shows what the line says, or which rule a number belongs to. Look at the finished board
twice before you show it:

1. **From far**, the whole board in one window. Can you follow 1, 2, 3 without reading? Is any cell another size, any row
   mostly empty picture, any text a block? Those are cut or cropped now, not explained to the owner.
2. **Up close**, each cell against its picture. Does the ring sit on what the chip names, does the number hide a label, does
   the name repeat the chip, does the next picture show what the result promised?

The canvas board reserves a little more height than it needs. To trim it, open the `.dc.html`, take the bottom of its last
row plus 48, and pass that as `--height`.

## After approval, and after the merge

Keep the work folder until the page shows the merged build, and name it in the profile. The build is compared cell by
cell with the approved board, and once merged the same script runs on the merged source, the page loses its draft
wording, and the picture files are replaced. Cells the build changed for a good reason are named in the report.

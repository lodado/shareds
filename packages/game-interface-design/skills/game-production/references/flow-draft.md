# The flow draft

A page a person can read left to right and know what the change is like to play. It comes with every plan that changes a
screen, in the same reply.

## What it looks like

- **A row per subject**, a cell per moment, in the order a player meets them: the first place it shows, the tap, the
  choice, the turn after, what it leads to later, the way out.
- **A cell** is the whole game screen, then what brought the player there ("Tap Storm signal", "After 2 nights"), a name
  of two to four words, and one or two sentences with the rule's numbers.
- **At least one refusal or loss**, marked red. Show the price before the act and what is spent after it.
- **What does not change** is one line at the top, never a cell.
- A feature with several parts needs 2 to 4 rows and 10 to 25 cells, a small change 6 to 10. The first row carries the
  decision. Do not add a cell that shows nothing new: another screen size, the same picture with other words.
- A change to something that exists, a rule as much as a picture, shows today beside the new (`before`). This is often
  the clearest cell on the board. The board writes "Now" above it.
- A change that is about movement or sound uses a short video in that cell (`video`). Twelve videos of nearly the same
  screen tell less than a copy to play: give the copy, and keep the board to today, the ideas and the odd cases.

## Rows first

Write the rows as text before any picture, in the plan file's `flows`, one line per cell: what brought the player here,
what they see, which rule it shows. Then read it against the rules. A rule with no cell is a missing cell, or a rule
nobody will notice in play. Read each row as the player: would they know this is here, what it costs, and that it
worked?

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

| On the board                    | In the file                                                                                                                 |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| A row                           | A flow. Its `name` is the row's title; `goal`, when given, is the line under it                                             |
| A cell                          | A step: `capture`, the `item` acted on next, and `note`, the sentences under the picture                                    |
| What brought the player there   | The `trigger` of the item before it, or the `when` of the alternative that led here. Never typed again                      |
| The first cell's label          | The name of its screen                                                                                                      |
| The line at the top             | The plan's `summary`: what stays as it is                                                                                   |
| The cell's name                 | The capture's `caption`                                                                                                     |
| Red                             | The capture's `state` is `error`. A loss counts, not only a refusal                                                         |
| A rule                          | A policy, cited by `refs` on the item that shows it                                                                         |
| The current look beside the new | `before` on the capture: a picture of the same size, with `beforeCaption` and `beforeNote` when the new words do not fit it |
| Part of a screen                | `crop` on the capture, `{ x, y, w, h }` in percent. For a wide screen where only a corner changes, or small text            |
| Movement or sound               | `video` on the capture; `image` stays as its still. It starts muted: say in `summary` that it has sound                     |

Time passing is an outcome like any other: give the item that ends the turn an alternative with `when: "After 2 nights"`
that leads to the later capture. When nothing connects two moments, they belong in two rows. In a row that compares
outcomes, the `when` names the other case: "If the next run is lost". `screen-plan` warns `no_error_flow` when the red
cell sits inside a main row; that warning can stay.

Ideas to choose from are outcomes too: the item that starts the moment gets one alternative per idea, with the idea's name
as its `when`. A cell that skips a few actions says them in the `when`: "Fight the beast in the cave and win".

Write triggers as the player would say them, since they become the labels: "Tap Send", "보내기를 누르면", "After 2 nights".
The board does not draw item boxes, so give a capture only the items a step acts on or a rule needs, each with a rough
box. A `missing_state` warning can stay as well.

```sh
node <screen-plan>/scripts/cli.mjs validate plan.json                    # the shape, and that each cell leads to the next
node <this-skill>/scripts/flow-board.mjs plan.json board.html            # the draft itself; stops on a gap
node <this-skill>/scripts/flow-board.mjs plan.json project/Name.dc.html --sheet media/name.jpg --canvas <page id>
```

`flow-board` refuses to draw when a rule is on no cell, a cell has no name or sentence, a number the player or the owner
reads is in no rule, a picture is missing or another size, or no capture has the state `error`. Numbers are read from the
summary, each row's goal, every label but a row's first, and the words under both the new and the current look: a rule
that moves a number names both, "raises 40 to 52". Fix the draft. Do not reword a rule to fit a wrong cell.

A change of looks alone has no `policies`. Only names, sentences and pictures are checked then, and the command says so;
when that note appears for a change that does have rules, they are missing from the file.

It cannot see whether the picture shows what the sentence says. Open the board, read each cell against its picture, then
pass its height as `--height` for the canvas: `document.body.scrollHeight` of the plain page in a window as wide as the
board, since a narrower one folds the rows. It also cannot tell which
rule a number belongs to, only that some rule has it.

## After approval, and after the merge

Keep the work folder until the page shows the merged build, and name it in the profile. The build is compared cell by
cell with the approved board, and once merged the same script runs on the merged source, the page loses its draft
wording, and the picture files are replaced. Cells the build changed for a good reason are named in the report.

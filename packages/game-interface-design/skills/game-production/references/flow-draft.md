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
- Most features need 2 to 4 rows and 10 to 25 cells. Fewer than 6 usually means the turn after and the refusal are
  missing. More than 25 means it is two features.
- A change of art adds the current picture before the new one (`before`). A change that is about movement or sound uses
  a short video in that cell (`video`).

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
4. **Set each scene from a saved run**: load the save, set the few values the scene is about, open the screen. Fix the
   random seed and drive the clock by hand so a second run gives the same picture. Do not type numbers into the page
   that the rules would not produce.
5. **Capture** at the size the profile names (390x844 at 2x unless it says otherwise). Capture 320 wide and landscape
   too, and measure overflow there; they go on the board only when they differ.
6. **Open every picture.** Look for cut text, an empty list, a loading notice, a coach mark left on, a value that
   contradicts the cell before it.

A screen the game does not own (a share sheet, a store, a messenger) is not drawn. Show the game just before and just
after it, and the thing that was sent.

A game that cannot be built this way (no source, no saves) gets drawn screens, and the page's first line says they are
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
| Movement or sound               | `video` on the capture; `image` stays as its still. It starts muted: say in `summary` that it has sound                     |

Time passing is an outcome like any other: give the item that ends the turn an alternative with `when: "After 2 nights"`
that leads to the later capture. When nothing connects two moments, they belong in two rows. In a row that compares
outcomes, the `when` names the other case: "If the next run is lost". `screen-plan` warns `no_error_flow` when the red
cell sits inside a main row; that warning can stay.

Write triggers as the player would say them, since they become the labels: "Tap Send", "보내기를 누르면", "After 2 nights".
Measure item boxes from the running page with that skill's `snippet`.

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
pass its height as `--height` for the canvas: `document.body.scrollHeight` of the plain page. It also cannot tell which
rule a number belongs to, only that some rule has it.

## After approval, and after the merge

Keep the work folder until the page shows the merged build, and name it in the profile. The build is compared cell by
cell with the approved board, and once merged the same script runs on the merged source, the page loses its draft
wording, and the picture files are replaced. Cells the build changed for a good reason are named in the report.

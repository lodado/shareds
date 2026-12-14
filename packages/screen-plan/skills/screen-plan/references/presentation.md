# Presentation

How a plan looks. The page `render` writes already follows every rule here; read this when you build a plan surface
by hand (a design canvas, a slide, a document) or change the renderer's look, so the result reads like the page.

## What carries colour

Structure is neutral: ink text, grey labels, hairlines. Colour is spent on four meanings and nowhere else.

| Colour                | Means                                                             |
| --------------------- | ----------------------------------------------------------------- |
| Mark red              | An item's number: its callout box on the capture and its badge    |
| Amber                 | An alternative: the `when` of an outcome, and the non-final state |
| Red tint              | An error flow or an error capture, as a small chip                |
| Ink on a neutral chip | A trigger, a policy id, a link back to a flow step                |

A callout box is a 2px mark-red outline with a faint tint of the same red and a round badge on its top-left corner.
Nothing else on the page uses that red.

## A flow

A flow is a rail, read left to right.

- One horizontal line runs across the top of the row. Each step sits under a filled ink circle on that line holding
  the step number. No arrows between steps: the line is the connection.
- A capture the move passes (the loading skeleton, then the error capture under it) sits on the same line under a
  small hollow circle with no number. It is not a step.
- A step, top to bottom:
  1. The capture as a thumbnail, showing only this step's callout, slid so the callout is in view. Rounded corners,
     a hairline border and a soft shadow, so it reads as a device screen.
  2. Screen name and state, small and grey.
  3. The item's name, as the heading of the step.
  4. When the outcome shown is an alternative, its `when` as an amber chip.
  5. The trigger on a neutral chip, an arrow, then the response as a plain sentence.
  6. The step's note, grey.
  7. Under a dashed rule: where the act leads (a link to the screen), "stays on this screen", or "end of flow".
- A passed capture is narrower than a step, has a dashed border and no shadow or callout, and carries one line under
  it: the state chip and "While it loads" or "If it fails".
- The flow's header is its id with the kind chip, its name, and its goal in grey.

## A screen

The capture on the left, its numbered list on the right. The capture stays in view while the list scrolls.

- The capture is shown whole, in the same device frame as the thumbnails, with every callout.
- The list has no outer box and no rules between items. A thin vertical line joins the badges, top to bottom, in
  reading order.
- An item is its badge, its name, then rows of a grey label on the left and the value on the right, in this order:
  Function, Interaction, Otherwise (one row per alternative), Policy, In flows. A row with nothing to say is left out.
- Labels are plain text, not filled tags. In an Interaction row the trigger is on a neutral chip; in an Otherwise row
  the `when` is on an amber chip. Policy ids and flow steps are small pill links.
- Pointing at an item lights its callout, and pointing at a callout lights its item.

Above the captures: the screen's id, its name, its overview as one paragraph with no label over it, then one chip per
captured state and one sentence per waived state.

## On a design canvas

When the plan goes on a canvas of artboards instead of a page, keep the same reading order.

- One page of flows. A row per flow, one artboard per step, left to right in step order, with one row title naming
  the flow. Each board is the screen with only that step's callout and, under it, the same text block as a step on
  the page.
- The loading capture a move passes is a board in the same row, right after its step. The error capture is a board
  directly under that loading board, so a failure reads as a branch off the row.
- One page of screens. A row per screen, one board per capture: the screen with every callout on the left, the
  numbered list on the right.
- Place callouts from the plan's box percentages; do not redraw them by eye. A screen drawn as markup comes from the
  same source as its capture image.
- Policies and decisions go beside the screens as notes, each with its source.

## Leave out

Load the `unslop-ui` skill and run it over any plan surface you built by hand. Item numbers, callout boxes, step
numbers, state chips and the arrow between a trigger and its response are content; keep them. These are not:

- A step counter in text beside a node that already shows the number.
- A line of counts under the title (screens, captures, flows).
- A label over a paragraph that needs none, such as "Overview".
- An icon on a row label, a coloured stripe on an item's edge, a gradient, a glow.
- A legend for the colours. If a colour needs explaining, it is carrying too much.

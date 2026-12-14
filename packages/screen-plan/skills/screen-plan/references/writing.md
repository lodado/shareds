# Writing a screen plan

## What gets a number

- Number what a person can act on, and what they must read to decide what to do. Skip decoration, and skip a part
  that its numbered parent already explains.
- Number in reading order: top to bottom, start to end of a row, a container before its parts.
- Keep a capture to about nine numbers. Past twelve, readers stop matching numbers to boxes: crop the capture into
  two, or move a repeated row into one number that says "each row".
- The same element in a second capture of the same screen is not numbered again. A state capture numbers only what
  that state changes.
- Put the list where the eye already is. A number explained on another page, or under a fold away from its picture,
  makes the reader hold the picture in memory; that is why the page keeps the capture fixed beside its list.

## Function

One or two sentences on what the part shows or does, as a person on the screen would observe it. State the default
value, the format, and the limits: "40 characters at most, count shown at the right", not "purpose input".

## Interaction

An interaction is written when a person's act, or a system event, changes what is on screen. It has a trigger and a
response, and may name where it leads.

| Field          | Write                                                                                         |
| -------------- | --------------------------------------------------------------------------------------------- |
| `trigger`      | The act or event: tap, type, drag past the end, three seconds pass, the response arrives      |
| `response`     | What changes on screen, in order: the immediate acknowledgement first, then the result        |
| `to`           | The screen or the capture it lands on. Leave it out when the person stays where they are      |
| `alternatives` | Each other way it can end: `when` it happens, the `response`, and its own `to` when it leaves |

A response is complete when it answers four things:

1. **Condition.** When does the control work, and what does it look like when it does not (disabled, hidden, error)?
2. **Feedback.** What does the person see at once? Acknowledge within about 0.1 seconds; show progress when the wait
   passes one second; past ten seconds say what they can do instead of waiting.
3. **Repeat.** What does a second press do? For anything that saves, pays, sends or deletes, say how many times the
   effect happens when the control is pressed twice.
4. **Undo.** For an act that destroys something: is there a confirmation before, or an undo after? Say which.

Write an alternative for each way the usual response can fail to happen, and only for the ones that apply:

- the input is invalid, or a business rule refuses it
- the person is signed out, or lacks permission
- the request fails, or the device is offline
- the outcome is unknown (the request went out and no answer came): say whether it is safe to try again
- someone else changed the same thing first

"An error message is shown" is not a response. Say which message, where, whether the person's input is kept, and what
they can do next.

## Policy

A policy is a rule someone decided that the picture cannot show: a limit, a default, a permission, a deadline, a
required wording. Write it as condition then result: "No entry by ten minutes after the start: the booking is
cancelled and the slot reopens."

- A rule on one item stays in that item's `policy` text.
- A rule that two or more items depend on goes into `policies` once, with an id, and items cite it under `refs`.
- Every entry in `policies` has a `source`: the document and section, the meeting, or the person and date. A rule
  without one is not a policy yet. Record it under `decisions` with status `open`, and write the item as it behaves in
  the capture.
- Do not restate the function as a policy. "Shows the room name" is a function.

## States

| State     | Capture it when                                                             |
| --------- | --------------------------------------------------------------------------- |
| `default` | The screen with typical content                                             |
| `empty`   | There is nothing to list. First use and "no results" are two different ones |
| `loading` | Content is on its way: skeleton, spinner, or the previous content kept      |
| `error`   | A request failed, or a rule refused the person's act                        |
| `partial` | Some content arrived and some did not                                       |
| `success` | The screen exists to confirm something that just happened                   |
| `overlay` | A sheet, dialog or menu covers the screen                                   |

Every screen needs `empty`, `loading` and `error`, or a sentence under `notApplicable` saying why it has none. "Not
designed yet" is not a reason: that is an open decision.

A `loading` capture you draw or propose is a skeleton of the `default` capture: each block that waits for data is a
grey shape at the same position and size as the loaded block, and whatever needs no request (titles, filters,
navigation) is drawn as it is. A loading capture laid out differently from its loaded screen shows a jump the product
would have to make. An `error` capture keeps the same frame and puts the notice and its way out where the content
would be.

## Flows

A flow is one goal, from where the person starts to a result they can see. Each step is a numbered item with an
interaction; the page shows the capture, the item, and what the act leads to.

- Write the main flow first. Its last step ends on a screen that shows the goal was reached.
- For every step that sends a request or cannot be undone, write an `error` flow that begins at that step and follows
  the alternative. It ends where the person can continue: back on the main path, or at a clear stop. A flow that ends
  on a screen with no way forward is a finding, not a flow.
- Write an `alternative` flow for each branch a person can choose: skip, edit, go back, start from a different entry.
- A step must land where the previous step leads. When it does not, the plan is missing a target, an alternative, or
  a screen.

At each step ask four questions as the person who has only this screen in front of them. A "no" becomes a change to
the item, an alternative, or an open decision.

1. Would they be trying to do this now?
2. Would they notice the control?
3. Would they connect the control with what they want?
4. After acting, would they see that it worked?

## Decisions

| Status      | Meaning                                                | Source   |
| ----------- | ------------------------------------------------------ | -------- |
| `open`      | Someone has to decide before this part can be built    | Optional |
| `later`     | Deliberately out of this version                       | Optional |
| `confirmed` | Decided. Kept so the reason does not have to be re-won | Required |

## Sentences

- One fact per sentence. Name a control by the label it shows on screen.
- Numbers carry units: "0.3 seconds", "40 characters", "14 days".
- Describe what happens, not what should be considered. "The button stays disabled until a time is chosen", not
  "validation is applied".
- Write in the language the plan's readers use, and set `lang` so the page's own labels match.

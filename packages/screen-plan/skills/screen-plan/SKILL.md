---
name: screen-plan
allowed-tools:
  - Bash
description: Use when the user wants a screen plan, annotated screen spec, UI storyboard or handoff document (화면 기획서, 화면설계서, 스토리보드, 기능 명세) for a design draft, mockup or running app - screen captures with numbered callouts, each number explained by function, interaction and policy, and the screens joined into user flows with their error and alternative paths. Produces one checked JSON plan and renders it as a single HTML page and Markdown. Not for drawing the screens themselves, a flow graph with no screens (ux-flow-diagram), or deciding product policy.
---

# Screen plan

A screen plan answers, for every screen of a draft, three questions a reader cannot get from the picture: what each
part does, what happens when someone acts on it, and which rule decided that. It then walks the screens in the order a
person meets them, including the paths where something goes wrong.

The plan is one JSON file. A script checks it and another renders it: captures with numbered boxes beside the numbered
list, and each flow as a strip of thumbnails. The skill does not draw screens and does not decide policy. A rule nobody
has decided goes into the plan as an open decision, never as a policy.

## Workflow

1. **Scope.** List the screens and what each one rests on: a running build or mockup, a design export, a screenshot, a
   requirement text, or your own proposal. Say which in the plan's `summary`. If the user named no output folder, write
   beside the sources in a new `screen-plan/` folder.
2. **Clean the screens that are yours.** When this task also makes or changes the screens (a draft, a mockup, a
   prototype), load the `unslop-ui` skill and run it on those screens before capturing: a capture freezes whatever
   copy and decoration the screen holds, and the plan then explains them as if they were intended. Item numbers,
   callout boxes and the numbered lists are content, not decoration. Do not install the skill; when it is not
   available, say in the report that the screens were not cleaned. Leave screens you were only asked to document as
   they are.
3. **Capture every state.** One image per state of a screen, not one per screen. For each screen ask for the empty,
   loading and error states; add a capture, or write under `notApplicable` why the screen has none. Draw or invent a
   missing state only when the user asked for proposals, and name it as proposed in its caption. A loading state you
   draw is a skeleton with the default capture's layout: the same blocks at the same positions.
4. **Number.** Give a number to what a person can act on or must read to decide. Follow reading order, a container
   before its parts. A state capture numbers only what differs from the default capture.
5. **Place the boxes.** Measure them from the page when it runs; estimate them from the image when it does not. Either
   way look at the rendered result before reporting. Read [`references/boxes.md`](references/boxes.md) first.
6. **Write each number.** A function, an interaction, a policy, or any mix. Read
   [`references/writing.md`](references/writing.md) first: it holds the form of an interaction, the timing and
   repeat rules a response must state, and where a policy ends and a guess begins.
7. **Join the flows.** The main path first, then an error path for every step that sends a request or cannot be
   undone, then the alternatives. Each step points at a numbered item that has an interaction. Ask the four
   walkthrough questions in `references/writing.md` at every step.
8. **Record policies and decisions.** A rule used by two or more items moves to `policies` and is cited by id. Every
   policy and every confirmed decision names its source.
9. **Check, render, look.** Run the commands below. Fix every error. For each warning either add what is missing or
   write the reason it does not apply. Then open the page once and confirm each box frames its element.

The page `render` writes is the plan's look: a numbered rail per flow with the loading and error captures a move
passes, and each capture beside its numbered list. When the plan has to live somewhere else (a design canvas, a
slide, a document), read [`references/presentation.md`](references/presentation.md) and build it to those rules, then
load `unslop-ui` and run it over that surface.

## Commands

Run from the plan's folder; `<skill-dir>` is this skill's directory. Field names and error codes are in
[`references/spec.md`](references/spec.md); [`examples/study-room/screen-plan.json`](examples/study-room/screen-plan.json)
is a complete plan.

```sh
node <skill-dir>/scripts/cli.mjs validate plan.json                   # errors exit 1; warnings are listed
node <skill-dir>/scripts/cli.mjs render plan.json plan.html           # images referenced by relative path
node <skill-dir>/scripts/cli.mjs render plan.json plan.html --inline  # one file, images embedded
node <skill-dir>/scripts/cli.mjs markdown plan.json plan.md
node <skill-dir>/scripts/cli.mjs snippet '#app' '.search' '.card'     # expression that measures boxes in the page
```

Capture images must sit inside the plan's folder: `render` refuses one that is missing or that resolves outside it.
`render` and `markdown` refuse a plan that has errors. A page that renders is not a correct plan: the scripts cannot
see whether a box sits on the right element or whether a sentence is true.

## Boundaries

- Captures of a real product can hold personal or customer data. Blur it before the image enters the plan, and do not
  publish or upload a plan anywhere the user did not name.
- Do not copy a rule from a similar product into `policies`. Without a source it is a proposal: put it under
  `decisions` with status `open`.
- Estimated boxes and proposed states are reported as such. Do not report a plan as verified against a build you did
  not open.

## Report

Give the paths of the plan, the page and the Markdown; the counts of screens, captures, numbered items and flows; the
`validate` result with any warnings left and why; how the boxes were placed (measured or estimated); whether screens
and hand-built surfaces made in this task were cleaned with `unslop-ui`; and what is still an open decision.

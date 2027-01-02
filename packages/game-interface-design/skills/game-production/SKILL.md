---
name: game-production
description: 'Take one request on a game that already runs from idea to merged change: numbered rules, a flow draft of real game screens in the order a player meets them, one approval, the build, sound, and the shared canvas afterwards. Use when adding or changing a feature, balance, a screen, art, sound effects or music in an existing game, even when the request never says draft, mockup or flow (기획, 플랜, 시안, 플로우, 효과음, 배경음악, 밸런스, 아티팩트 최신화). Not for a game with no code yet (reference-driven-game-design) or for a bug fix or a one-line copy change.'
allowed-tools:
  - Bash
---

# Game Production

One request, one pass: research, **a plan and a flow draft together**, one approval, build, review, merge, and the
canvas brought up to date. Host and repository rules win over this file, above all on what may be merged or deployed.

## First

1. Find the game's **production profile**: the file its `CLAUDE.md` or `AGENTS.md` names. It holds the canvas, the
   commands that build and capture the game, the balance targets and the settled decisions. When there is none, collect
   one from [profile](references/profile.md) as you go and add it to the repository with the build.
2. Read what is already decided: the profile, the project's memory, the approved boards of the screens you will touch.
3. Pick the lanes the request needs. Read only their files.

- **Rules, costs, rewards, balance**: [planning](references/planning.md). When the core loop itself is in question, also
  [Reference-Driven Game Design](../reference-driven-game-design/SKILL.md).
- **Anything a player sees**: [flow draft](references/flow-draft.md), with `screen-plan` for the plan file, its writing
  rules and its check, and `unslop-ui` for the words on screen.
- **Art, effects, a background, a picture put together from existing art, the look**: [look](references/look.md), with
  the skill for the medium: [Sprite Stacking](../sprite-stacking/SKILL.md),
  [Pixel Sprite Animation](../pixel-sprite-animation/SKILL.md), [Pixel Art Diorama](../pixel-art-diorama/SKILL.md),
  [Painterly Pixel 3D](../painterly-pixel-3d/SKILL.md) or [Voxel Character](../voxel-character/SKILL.md). For a 2D map, a
  2D terrain or an interface none of them fits: use the lane's file and the game's own asset scripts. For how a hit, a merge or a jump feels, add an installed game-feel skill.
- **Something that acts, hits, opens or is won**: [sound effects](references/sound-effects.md),
  [Pixabay Sound Search](../pixabay-sound-search/SKILL.md) for a recording, and an installed audio-mixing skill.
- **Songs**: [music](references/music.md), and an installed music-generation skill.
- **Every draft, and every merged screen change**: [canvas](references/canvas.md), and the host's guide for its canvas
  tool.

Load the named skills without being asked. When one is not installed, say so in the report and follow the lane's file
alone. `screen-plan` is a separate plugin: without it, write the same plan file from the shipped
[example](examples/lighthouse/plan.json) and report its check as `NOT_RUN`.

## The pass

1. **Research.** Open the references; do not cite one you did not open. A sound request starts with its own lane
   instead. Write what you take from each as a number or a rule. Look at how the game does the nearest thing today in a
   capture before you read its numbers: the cause is often on the screen and not in the rule.
2. **Plan.** Rules with ids, each with its numbers and its source. Say what stays as it is. When the request undoes
   something the owner decided before, name that decision and its date and ask; do not reverse it quietly.
3. **Flow draft.** When a screen changes, draw it in the same turn as the plan, even when the request never says draft:
   rows of real game screens, in the order a player meets them, with the cost, the block, the loss and the way out.
   Number the cells on one line, ring in red the one thing pressed in each, and write what it does in one sentence
   ([the look](examples/lighthouse/board.jpg), [the same as text](examples/flow.md)). A plan without its flow is
   unfinished work, not a question for the owner. When the change makes a new sound, the page to hear it on belongs to
   the draft. The draft is captured from a changed copy: give the owner that copy to play when they can open it, with
   today's beside it. For feel and difficulty its link goes first.
4. **One approval.** Give the plan and the draft in one reply, link first (a file to open, when there is no canvas), and
   stop. The repository's code has not changed. An answer that corrects the plan is not an approval: fix both and show
   them again.
5. **Build.** Tests first, in the plan's order. Sound goes in with the thing that makes it, in the same change.
6. **Check.** An independent review where the host asks for one. Then put a capture of the build beside each approved
   cell; a difference you did not mean is a defect. Measure balance when a number that decides fights has moved.
7. **Merge** as the repository's rules allow.
8. **Afterwards, without being asked:** replace the draft with captures of the merged build, refresh the playable build
   when the profile names one, and give the links. If one cannot be done, report it as `NOT_RUN` with the reason.
9. **Write down** what the next request needs: decisions in the profile, open defects where the project keeps them.

## When to do less

| Request                             | What changes                                                                                                                                    |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| A bug, a crash, one line of copy    | No plan, no draft, no approval. Fix it                                                                                                          |
| Rules only, nothing on screen moves | No draft. The plan still waits for approval. A difficulty change is seen: draw it                                                               |
| Filling in missing sounds           | No draft, no approval. Build it and hand over the listening page. If a screen changes too, it is a draft                                        |
| New songs                           | No draft. One sample first when the profile holds no direction                                                                                  |
| Speed or structure, same screens    | No draft. Compare whole screens before and after                                                                                                |
| The owner says "just the plan"      | No draft, and stop after the plan                                                                                                               |
| The owner approves a draft          | Straight to the build. Read the approved board and its plan file again; when the main branch moved under it, capture again and say what differs |

## What goes wrong

- **You cannot hear.** Never say a sound or a song is good. Give a page where the owner plays the old and the new, and
  leave the choice on the open list; it does not hold the merge.
- **The same drawing turned down twice** is not fixed by a third try. Go back to the last one the owner liked and change
  one thing.
- **A screen drawn by hand** promises what the game may not do. Capture the game.
- **A number that lives in two places** drifts. The rule holds it; the cell, the caption and the code follow the rule.
- **Balance read from different games** measures luck. Play the same saved fight with the change on and off.
- **Someone else is on the canvas.** Merge your page into the live one; never upload your copy of the whole.

## Report

The link first. Then what the player gets, in the player's words; what was measured, with counts; what was `NOT_RUN` and
why; what is still for the owner to decide. A draft is a draft: do not call it built.

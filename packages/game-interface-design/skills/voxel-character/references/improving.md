# Improving this skill

Use this when the skill itself is the task: a user says the output is wrong in a way the skill should have prevented,
or asks whether the skill works in one pass. One round is trial, measure, fix, review. Run at most three rounds, then
report what is left.

## 1. Blind trial

Give a fresh agent the skill folder, a cast and a new work folder, and nothing else. It must build the page from the
text alone.

- Do not pass your own findings, suspicions or earlier outputs, and forbid it to read earlier work folders. An agent
  handed a hypothesis returns it confirmed.
- Tell it not to open the scripts' source unless a step fails, and not to edit the skill.
- State the image budget (generations including regenerations) and that image jobs run one at a time.
- Ask for: every line of the skill it had to guess at (quoted), every flag or value it changed from the defaults,
  every sheet it regenerated and why, every visual defect with its combination (face, hat, tool, shield, action,
  direction, frame) and the PNG that shows it, and which step-5 checks it ran.

Reusing existing sheets tests the import, bake and text. Only a trial that also generates the sheets tests the
prompts and the reject list.

## 2. Measure, then look

An eye on a contact sheet misses a face that is covered for one frame. Before looking, count for every action, frame
and direction how much of the head image the layers above it hide, and which part does it:

- `bake.ordered(inst, d)` returns the mask drawn over the whole head, the mask drawn between face and hat, and the
  part name per pixel. Place a face strip's cell at the brim anchor (`bake.layers` returns it) and count covered
  pixels, separately for the dark interior pixels below the brim (eyes, brows, mouth).
- Sort by the share of features hidden. Render the worst frames at 3x from the page and look at those first.
- Then look at what counting cannot judge: all eight directions of idle for every face under every hat, and the three
  back views of every face.

A covered head is not a defect by itself. The near shoulder and a tool on it must cover the head; a haft across the
eyes in a wind-up must not.

## 3. Sort each finding

| Finding                               | Where the fix goes                                                               |
| ------------------------------------- | -------------------------------------------------------------------------------- |
| Code could have prevented it          | The script, with a `check.py` case built from the real mistake                   |
| The text was unclear, wrong or silent | SKILL.md or the reference, at the line the agent quoted                          |
| The generator drew it wrong           | The prompt and the reject list in heads.md; code only when it can hide it safely |
| A matter of taste code cannot see     | A Lessons row                                                                    |
| It follows a rule the user asked for  | Leave it, and say so in the report                                               |

## 4. Fix

Write the check case first and watch it fail, then fix, then run all of `check.py`. Rules that held in every round:

- Pick a test's reference point by measuring where the defect was, not by guessing. Two cases here were first written
  against a point the defect never touched.
- A fix for one view breaks another. Hiding the beard behind the chest fixed the back view and erased the beard in
  profile. After any ordering or pose change, render all eight directions again.
- Never fix a crossing by exempting a part from depth ordering. Move the pose or the collision.
- Rebake a real cast and look at it after the checks pass. Checks passing is not the page looking right.

## 5. Independent review

Hand a separate read-only reviewer the requirements, the diff and the check result, not your conclusions. Ask it to
run the new `check.py` against the code before the change, so a case that passes without the fix is found, and to
try inputs the trial cast did not have (a dark hood, a single stand-in, an action the spec did not use).

## 6. Run the trial again

Use a new agent, never the one that saw the previous round. The skill passes in one shot when the trial changed no
default, read no source, regenerated no more than one sheet in five, and reported no defect of a kind the previous
round fixed. Report the measure as numbers: defaults changed, sheets regenerated, defects left and why each stays.

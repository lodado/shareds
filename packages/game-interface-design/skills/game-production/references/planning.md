# Planning a change

## What is there already

Search the game's code and text files for the feature before anything else. Half of a request often exists: for some
players, on some builds, or behind a button nobody finds. Write down who has it today and under which rule, and open the
reply with that. A rule that stays as it is still gets an entry, marked "today's rule" with the file it is in.

## From a reference to a rule

1. Take two or three games that solved the same problem. Open a page that states the rule (a wiki, patch notes, the
   game's own files), not a memory of playing it.
2. Write the rule as they have it, with numbers: "a rescue takes 2 days and pays 3 crew".
3. Say what problem it solves there, and whether this game has that problem. Drop it when it does not.
4. Turn it into this game's units: its turns, its currency, its screen. Keep the shape, set your own numbers.

When a wiki refuses automated readers, use patch notes, a guide or another wiki, and name the page you really read.
Several references mixed beat one copied. Do not carry over names, art or wording.

## Rules

Each rule becomes one entry in the plan file's `policies`, so the draft can be checked against it.

- **Id and one sentence**, condition then result: "R-02: The lamp stays dark for the 2 nights the boat is out, and ships
  that pass in the dark pay nothing."
- **Every number the player will read is in a rule.** A derived one too: "a second lens raises 40 to 52".
- **Source**: the request, a person and date, a document, or `proposal`. A choice you made is a proposal and is listed
  as one. It stays in `policies`, where the draft is checked against it; add it to `decisions` as `open` only when the
  owner has to choose. `screen-plan` keeps proposals out of `policies`; for a game draft this file wins, because a rule
  outside `policies` is checked by nothing.

Ask these of every rule. A "not decided" goes to `decisions` as `open`, with what you propose.

| Question                 | Example of an answer                                                           |
| ------------------------ | ------------------------------------------------------------------------------ |
| What does it cost?       | 20 oil, taken when Send is tapped                                              |
| What blocks it?          | With fewer than 20 oil the button is disabled and the row says why             |
| What can be lost?        | In a storm the boat is lost 1 time in 10                                       |
| How is it undone?        | The boat is called back at once; the oil is not                                |
| How long does it last?   | 2 nights; the lamp's row says so                                               |
| What about a saved run?  | A game in progress gets it on its next night                                   |
| Who does not get it?     | The first chapter stays as it is, stated once                                  |
| Which builds differ?     | The web build has no ads; players under 14 cannot use them; offline it is free |
| What does it sound like? | The existing confirm; a new sound for the arrival                              |

## What a plan says

What the player does, what they see, how it will be checked. Then what stays the same, and what is not in this change.
Leave out words nobody can measure ("smooth", "intuitive", "balanced") or give the measure. Cut a sentence that changes
neither what gets built nor what the owner decides.

## Measuring balance

Measure whenever a number that decides fights or how long a run lasts moves. The copy built for the draft is enough to
measure on, so the plan can carry the result.

1. **Same fight, twice.** Load saved runs, copy the state, fix the random seed, play with the change off and on. Play
   "off" twice first: if the two differ, something else is using the random numbers, and the comparison is worthless.
2. **To the end.** Stop only when there is a winner. A time limit turns slow wins into losses. Count the unfinished ones
   apart.
3. **Early and late.** Take saves from the first real fight to the last stage. A change tuned on late saves has broken
   the opening more than once.
4. **Enough of them.** At least 20 saves and 2 seeds per point. Report the wins, the count and the fights that flipped,
   not only the rate.
5. **Against a target** written in the plan: "within 10 points of the baseline at each stage". Say which stages miss it.

Say what the measurement leaves out: a bot's play is not a person's.

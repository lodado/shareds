# Auditing existing tests

Read this when the user asks which existing tests are worth keeping, or asks to prune a slow, flaky or bloated suite.
Writing and running tests for a change does not need it, and it never justifies deleting a test to get to GREEN.

An audit reports a verdict per test and leaves no changes behind. Delete or trim only when the user asked for the removal.

## Baseline

Record these before judging, with the command and the date:

- total test time and the slowest files
- CI wall time, when the repo has CI
- flaky tests: repeated runs of the same commit whose result changes. State how many runs were made; a suite that ran
  once has not been checked for flakes.

## Verdicts

**Keep** when any of these holds. Keep wins over every deletion reason below.

- It has caught a real defect: a CI or local failure that ended in a production fix. Name the run or commit.
- It is the only owner of an approved rule, or of a state, order, count, permission or money behavior. A test owns a rule
  only when breaking that rule makes it fail. Missing failure history is not a reason to delete it.
- Its reason for existing cannot be determined. Report it as undetermined.

**Delete** needs one of these reasons and its evidence.

| Reason                                   | Evidence                                                                             |
| ---------------------------------------- | ------------------------------------------------------------------------------------ |
| It cannot fail                           | Break the behavior it names and it still passes                                      |
| The type checker already proves it       | The same break is a type error in the repo's own typecheck command                   |
| It tests the framework or a library      | No production code of this repo decides the asserted result                          |
| It checks that a removed feature is gone | The feature's code and entry point no longer exist, and no rule requires its absence |
| Another test owns the same assertion     | Name that test, and show that the break fails it too                                 |

When a test that cannot fail is the only one that names a rule, that rule has no coverage. Report the gap, and replace the
test before deleting it.

**Trim** when the behavior matters but the test costs more than it needs: move it to a cheaper layer, replace a real
wait with a pending barrier, or drop the duplicated assertions and keep the owned one.

A flaky or slow test is not a deletion reason. Find the cause first; it can be a real race in the product.

## Proving that a test cannot fail

Use the procedure of Step 4 in `SKILL.md`: record the preimage, break one line of the behavior, run only that test,
restore the hunk, and rerun. Do it only from a passing state, and never against a live service. When the break cannot be
run, or edits are not allowed in this task, the verdict is undetermined, not delete.

## Report

```text
baseline: total time, slowest files, CI time, flakes (N runs)
keep: count + the ones with a caught defect
delete: test → reason → evidence
trim: test → what changes
undetermined: test → what is missing
after: the same numbers once the removal ran, or N/A for a report-only audit
```

When a removal ran, rerun the whole suite and the typecheck. Say which rules lost a test and which test owns them now; a
rule left with no owner means the deletion was wrong, so restore the test.

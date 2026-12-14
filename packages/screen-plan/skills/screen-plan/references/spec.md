# Plan file

One JSON object. Ids hold only letters, digits, `-` and `_` (`S1`, `S1-empty`, `P-01`, `F2`) because the page uses them as link anchors. A
screen id and a capture id may not be equal: an interaction's `to` names either.

## Fields

| Path                           | Required | Meaning                                                                              |
| ------------------------------ | -------- | ------------------------------------------------------------------------------------ |
| `title`                        | yes      | Name of the plan                                                                     |
| `lang`                         | no       | `en` (default) or `ko`: language of the page's own labels; anything else is an error |
| `summary`, `updated`           | no       | One paragraph on scope and what the plan rests on; the date it was last edited       |
| `screens[].id`, `.name`        | yes      |                                                                                      |
| `screens[].overview`           | no       | When the screen appears and what it is for                                           |
| `screens[].notApplicable`      | no       | `{ "empty" \| "loading" \| "error": "reason" }` for a state the screen lacks         |
| `screens[].captures[].id`      | yes      |                                                                                      |
| `captures[].state`             | yes      | `default`, `empty`, `loading`, `error`, `partial`, `success`, `overlay`              |
| `captures[].image`             | yes      | Path inside the plan file's folder: svg, png, jpg, webp, gif                         |
| `captures[].width`, `.height`  | yes      | Image size in pixels                                                                 |
| `captures[].caption`           | no       | What this capture shows that the state name does not                                 |
| `captures[].items[].n`         | yes      | 1, 2, 3 ... with no gap inside one capture                                           |
| `items[].name`                 | yes      | The part's name                                                                      |
| `items[].box`                  | yes      | `{ x, y, w, h }` in percent of the image                                             |
| `items[].function`             | one of   | What it shows or does                                                                |
| `items[].interaction`          | one of   | `{ trigger, response, to?, alternatives? }`                                          |
| `interaction.alternatives[]`   | no       | `{ when, response, to? }`                                                            |
| `items[].policy`               | no       | A rule that belongs to this item only                                                |
| `items[].refs`                 | no       | Ids from `policies`                                                                  |
| `policies[]`                   | no       | `{ id, topic, rule, source }`                                                        |
| `flows[].id`, `.name`, `.kind` | yes      | `kind` is `main`, `alternative` or `error`                                           |
| `flows[].goal`                 | no       | Where the flow starts and what ends it                                               |
| `flows[].steps[]`              | yes      | `{ capture, item, note? }`: an item that has an interaction                          |
| `decisions[]`                  | no       | `{ status, topic, detail, source }`; status `open`, `later` or `confirmed`           |

An item needs a function, an interaction, or both.

## How a flow is checked

A step leads to the target of one of its item's outcomes: the usual `to`, or an alternative's `to`. An outcome with
no `to` stays on the same screen. The next step must be on that capture (when the target is a capture), on that
screen (when it is a screen), or on the same screen (when there is none). The page shows, at each step, the outcome
that leads to the next one; an outcome that names the next capture is shown over one that only stays on the screen.

After a step whose outcome has a `to`, the page and the Markdown also show what the move passes: the `loading`
capture of the screen it lands on and, beside it, that screen's first `error` capture as what a failed load shows
(left out when the move itself lands on an error capture). Nothing is added for a screen without a `loading` capture, or for a `to` that names an `overlay` capture. No field
turns this on: capture the states and the flows show them.

## Errors

| Code                                                                               | Fix                                                                                                                            |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `invalid_spec`, `missing_title`, `invalid_lang`, `no_screens`, `invalid_screen`    | Top-level shape; `lang` is `en` or `ko`                                                                                        |
| `missing_id`, `invalid_id`, `duplicate_id`, `missing_name`                         | An id holds only letters, digits, `-` and `_`, and is unique across screens and captures, and within policies and flows        |
| `no_captures`, `invalid_capture`, `invalid_state`, `missing_image`, `invalid_size` | Capture fields; `width` and `height` are numbers                                                                               |
| `invalid_text`, `invalid_waiver`                                                   | An optional field holds something other than text; `notApplicable` is not a map from `empty`, `loading` or `error` to a reason |
| `invalid_items`, `invalid_number`, `duplicate_number`, `number_gap`                | Numbers run 1..k                                                                                                               |
| `box_out_of_range`                                                                 | The box leaves the image, or has no width or height                                                                            |
| `item_without_description`, `incomplete_interaction`                               | Write the function, or both the trigger and the response                                                                       |
| `unknown_target`, `unknown_policy`                                                 | `to` or `refs` names an id that does not exist                                                                                 |
| `invalid_policy`, `policy_without_source`                                          | A policy needs an id, a rule and a source                                                                                      |
| `invalid_flow`, `empty_flow`, `unknown_capture`, `unknown_item`                    | Flow fields                                                                                                                    |
| `step_without_interaction`                                                         | The step points at an item that only has a function                                                                            |
| `broken_flow`                                                                      | The step is not where the previous step leads                                                                                  |
| `invalid_decision`, `decision_without_source`                                      | Decision fields; a confirmed decision needs a source                                                                           |

## Warnings

| Code               | Meaning                                                              |
| ------------------ | -------------------------------------------------------------------- |
| `missing_state`    | A screen has no empty, loading or error capture and no reason for it |
| `no_flows`         | No flow is written                                                   |
| `unvisited_screen` | No flow passes through a screen                                      |
| `no_error_flow`    | No flow of kind `error`                                              |

## Smallest valid plan

```json
{
  "title": "Sign-in",
  "screens": [
    {
      "id": "S1",
      "name": "Sign-in",
      "notApplicable": {
        "empty": "A form, not a list.",
        "loading": "Drawn without a request.",
        "error": "See the overlay capture."
      },
      "captures": [
        {
          "id": "S1-default",
          "state": "default",
          "image": "shots/sign-in.png",
          "width": 390,
          "height": 844,
          "items": [
            {
              "n": 1,
              "name": "Continue",
              "box": { "x": 5.13, "y": 88.63, "w": 89.74, "h": 6.16 },
              "interaction": { "trigger": "Tap", "response": "Shows a spinner in the button and sends one request." }
            }
          ]
        }
      ]
    }
  ]
}
```

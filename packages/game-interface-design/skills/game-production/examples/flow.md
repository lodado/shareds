# A flow, as short as it gets

Written before any picture. One line per cell: **what the player sees**, _what they press_, what happens then.

Sending the boat

1. **The night map has one new button.** _Tap Storm signal._ Opens the sheet over the map.
2. **The sheet says 20 oil, and the lamp dark for 2 nights.** _Tap Send._ Takes the oil, darkens the lamp, closes the sheet.
3. **The boat is out and the lamp is dark.** _After 2 nights._ The report opens by itself in the morning.
4. **3 sailors came back.** _Tap Continue._ Returns to the map with the lamp lit.

Not enough oil

1. **The night map, 12 oil left.** _Tap Storm signal._ The sheet opens with Send disabled and the oil in red.
2. **The refusal.** _Tap Close._ Returns to the map with nothing spent.

A line with nothing to press, or with no "then", is not finished. In the plan file the first line is this item:

```json
{
  "n": 1,
  "name": "Storm signal",
  "box": { "x": 5.1, "y": 81.5, "w": 89.3, "h": 5.9 },
  "interaction": { "trigger": "Tap Storm signal", "response": "Opens the sheet over the map.", "to": "S2" },
  "refs": ["R-01"]
}
```

The board numbers the cells on one line, rings the `box` in red with the cell's number, and writes the press and its result
under the picture. The same flow with its pictures and rules is in [lighthouse/plan.json](lighthouse/plan.json), and this is
how it looks drawn:

![Two rows of game screens on a numbered line, the pressed button ringed in each](lighthouse/board.jpg)

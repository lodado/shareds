# Placing the boxes

A box is `{ "x", "y", "w", "h" }` in percent of the capture: `x` and `y` are the top-left corner, measured from the
image's top-left. Percentages keep a box on its element at any display size.

## Measured: the screen runs in a browser

Use this whenever a build, a mockup or a prototype can be opened. The numbers come from the page, not from looking.

1. Open the page at the viewport you will capture, and bring it to the state you want.
2. Pick the frame: the element the screenshot will cover. For a whole-viewport capture use an element that fills the
   viewport (often the app root). For a panel or a dialog use that element.
3. Print the measuring expression and evaluate it in the page with whatever browser tool is available:

   ```sh
   node <skill-dir>/scripts/cli.mjs snippet '#app' '[data-testid="search"]' '.room-card:first-child'
   ```

   It returns `{ boxes: { "<selector>": { x, y, w, h } }, missing: [...] }`. A selector under `missing` matched
   nothing, or an element with no size (not rendered, or hidden); fix it instead of guessing that box. When the frame
   selector itself is under `missing`, nothing was measured.

4. Take the screenshot of the same frame without scrolling or resizing in between. A box measured before a scroll is
   wrong after it.
5. Copy each box into its item. Widen a box by a few pixels' worth when it hugs the element so tightly that the
   border covers the element's own edge.

## Estimated: only an image exists

A design export or a screenshot has no page to measure.

1. Read the image at full size and note its pixel width and height; they are the capture's `width` and `height`.
2. For each element estimate the rectangle in pixels, then convert: `x = left / width * 100`,
   `y = top / height * 100`, `w = boxWidth / width * 100`, `h = boxHeight / height * 100`. Round to two decimals.
3. Render the page and look at every capture. An estimate is finished only when the box encloses its element and no
   neighbouring element sits inside it. Crop and enlarge the small ones; a box that looks right at a glance is often
   half a row off.
4. Move the boxes that miss and render again.
5. Say in the report that the boxes are estimated.

## Either way

- Boxes may nest (a card and a badge inside it). Two boxes that only partly overlap usually mean one is wrong.
- Leave the capture image untouched: no numbers or arrows drawn into the picture. The page draws them, so they can be
  moved later without redrawing the image.
- A tall capture (a long form or a full-page scroll) is fine as one image; the page scrolls it inside its frame and
  brings the box into view when its item is pointed at.

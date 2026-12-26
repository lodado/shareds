# The canvas

One product has one canvas. It shows the game as it is, with drafts on pages of their own beside it. A second canvas, or
a page published elsewhere, leaves nobody knowing which is current. Pages for listening are the exception, since they
need their own player; the profile lists them.

## Pages

- One page per subject: the whole flow, screens, ships, a feature. Each is made by its own script from its own captures,
  so one can be redone without the others.
- A draft is a new page named after the feature. After the merge it becomes the feature's page, or its screens move into
  the existing pages and it is deleted. A rejected draft is deleted.
- Leave other people's pages alone, including ones your folder has never seen.

## Uploading

The canvas is shared, sometimes with other sessions at the same moment. Every upload:

1. Read the live version and list its files. Compare with the version you recorded last.
2. Read the live index file, even when the version matches.
3. Put your board into it: `node <this-skill>/scripts/canvas-merge.mjs live-canvas.json
project/Name.dc.html.page.json project/canvas.json`. Everything else stays as it is live, the page's other boards, notes
   and name included. A board leaves only by name (`--drop Old.dc.html`), a page changes its name only with `--rename`.
4. List what changed since the last upload: `node <this-skill>/scripts/canvas-changed.mjs project published.json --limit
<the host's file limit>`
5. Upload those files with the live version as the base. On a conflict, start again from 1. Never force.
6. Record it: the same command with `--done <new version>`. The record holds the files in your own folder and nothing
   else, so what it lists for removal is yours. Never add other people's files to it, and never remove a file you did not
   upload.
7. Open the page and look at it; an upload can succeed and the board still be empty. Then give the link to that page (on
   one host, the canvas link with `#page-<page id>` after it).

Do not change who can see it. Say who can when it matters.

## File limits

Canvases cap the number of files (512 on one host). A capture per cell runs out quickly, so pack a page's stills into
one sheet (`--sheet`). A frame is capped too (8000 px on the same host); `flow-board` says when a board passes that.
Before adding, count what is there; make room by packing an older page, not by dropping someone
else's.

Some hosts keep uploaded assets apart from the files, and those do not count. There, build the board once to get the
files beside it, upload the sheet and the videos as assets, write the addresses into a JSON file (`{ "media/name.jpg":
"<address>" }`), and build again with `--urls` into the project folder. Only the board itself is then written there. Do not put pictures inside the
board as data: a board of a few megabytes has opened empty.

## Video

Upload the file and use a `video` element with a poster; embedded pages do not load. Browsers block autoplay unless the
element is muted from code. `flow-board --canvas` does this, and shows the controls when the pointer comes to the video, so sound can be turned on.

## The playable build

When the profile names a page where the game can be played, refresh it after a merge that changes play. Build from the
merged main, upload only the files that differ, start it once and play a turn. Keep its audience as it is.

## After the merge

Replace the draft's pictures with captures of the merged build, correct every sentence the build changed, and take
"draft" out of the name. Give both links in the report. This is part of the work, not a favour to be asked for.

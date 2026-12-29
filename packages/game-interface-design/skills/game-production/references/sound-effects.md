# Sound effects

## Find what is silent

List everything that can happen and what it plays: every weapon, ability, event, reward, screen that opens, button. Read
it from the code's own lists, not from memory. Three faults to look for:

- nothing plays;
- the wrong thing plays (a mortar with a laser's sound);
- it plays and is thrown away, because a limiter drops it.

Count how often each fires in a real fight, per second. That number decides how it is made.

## Make it

| It fires                       | Make it from                                 | Why                                            |
| ------------------------------ | -------------------------------------------- | ---------------------------------------------- |
| Many times a second            | Synthesis, under 0.1 s                       | Recordings of 0.3 s would stack four deep      |
| Now and then: a cannon, a win  | A recording, with a synthesized spare        | Weight; the spare plays until the file arrives |
| Once per run: a boss, a finale | Its own sound, with the rest ducked under it | It has to be recognised                        |

- Build a family from layers: a base for how it fires, a layer for rarity, a layer for its effect. Two things a player
  must tell apart get different bases.
- To find a recording, use [Pixabay Sound Search](../../pixabay-sound-search/SKILL.md).
- Check the licence on the source's own page and write down the page and the date. CC0 packs are fine in a web game. Do
  not use a pack that forbids giving out the files: a web game serves them by address. A licence that forbids only
  giving a sound out on its own, as the Pixabay one does, is a different case: the sound is played as part of the game.
  Do not offer the files for download, and tell the owner that this is a reading of the licence, not legal advice.
- Keep a list of files, sources and licences beside the files.

## Fit it in

- Priorities: the player's abilities and big kills over their big guns, over the enemy's, over hits, over rapid fire.
  Cap how many play at once and drop from the bottom.
- Measure a recorded fight, not single files: `node <this-skill>/scripts/loudness.mjs fight.wav`. About -18 LUFS (within 2) and a peak under -1 dBFS suits phones; the profile's own target wins.
- Compare with the build before the change under the same recorded fight. Louder may only mean busier.
- The script gives one number for a whole file. For one moment, cut it out of both recordings and measure the two cuts.
  A cut needs at least 0.4 seconds; repeat a shorter sound once a second and measure that.
- A game with no music and only short sounds stays far under -18 LUFS however loud it is. There the peak decides, and
  the sounds are matched to each other. Say so in the report.

## Let the owner hear it

You cannot judge a sound. Build one page: each moment in a row with the old and the new to play, the same loudness, a
mark for "change this", and a button that copies the marked names as text. Test that every button plays. Give the link
and leave the choices on the open list.

Where there was silence there is no old sound: offer two families that differ in kind. When the change only reuses one
sound the game has, skip the page and say which one plays and when.

## Keep it from going silent again

Make a missing sound fail a check: a table typed by the game's own list of weapons and events, so a new entry does not
compile without a sound, and a test that no two abilities share one. Where silence is right, the table says why.

## On devices

Sound starts at the first tap. Follow the silent switch. Come back after a call, an ad or the background. A compressed
file may begin with a short silence: measure and skip it. An app shell can answer an audio request with status 0; check
that the file decodes, not the status. What was not tried on a device is `NOT_RUN`.

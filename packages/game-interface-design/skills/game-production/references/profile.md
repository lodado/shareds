# The production profile

One file per game, in the game's own repository, named in its `CLAUDE.md` or `AGENTS.md` so every session finds it. This
skill holds how; the profile holds where, what and what was decided. A second game needs only a new profile.

Keep links, paths and decisions here and out of this skill.

| Section   | Holds                                                                                                                    |
| --------- | ------------------------------------------------------------------------------------------------------------------------ |
| Pages     | The canvas, the playable build, the listening pages: link, last version, who can see them, which script makes which page |
| Capture   | How to copy the source, lay a change over it, build, load a save, capture; sizes; where the saves are                    |
| Balance   | The command, the saves and seeds, the current rates by stage, the target                                                 |
| Look      | Pixel size, light, tones, palette, which art was turned down and which is the reference                                  |
| Sound     | Loudness targets, where a new sound is registered, music direction, songs that were dropped                              |
| Words     | Tone per language, names that may not change, words not to use                                                           |
| Decisions | What the owner decided, with the date. What you chose for them, marked as such                                           |
| Left open | What waits for the owner or for a device                                                                                 |

Before the first approval the profile is a draft in the work folder; it goes into the repository with the build.

Write a line when a session would otherwise ask or guess again. Remove one when it stops being true. Move working
scripts out of temporary folders and into the repository: a tool that exists on one machine is lost with it.

The line in `CLAUDE.md`, so nobody has to name the skill:

```md
Adding or changing a feature, art, sound or balance starts with the `game-production` skill and `<path to the profile>`.
A change to a screen brings its flow draft with the plan, without being asked.
```

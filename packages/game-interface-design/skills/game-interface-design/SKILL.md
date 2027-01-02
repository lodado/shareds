---
name: game-interface-design
description: 'Entry point for mobile-web game work: routes game planning and optional Figma game UI to reference-driven-game-design, explicit build, prototype, or existing game web UI polish requests to threejs-game-wireframe, pixel-art sprite animation (도트, 스프라이트) to pixel-sprite-animation, cat behavior and interaction (고양이 동작, 쓰다듬기 반응) to lifelike-cat-motion, a three.js scene of boxes rendered as pixel art (도트 디오라마) to pixel-art-diorama, a painterly pixel-art 3D environment with terrain, foliage, weather and light (미형 도트, 쿼터뷰 배경) to painterly-pixel-3d, a pixel-art object that turns (sprite stacking, 회전 도트 차·전함, baked direction sprites) to sprite-stacking, a rigged 3D pixel character with painted heads and swappable parts (3D 픽셀 캐릭터, 파츠 조립) to voxel-character, and a feature, balance, screen, art, sound or music change to a game that already runs (기획, 시안, 효과음, 배경음악) to game-production, and finding one sound or piece of music on Pixabay (효과음 찾아줘) to pixabay-sound-search. Use for game concepts, mechanics, player journeys, HUDs, feedback, replay, business hypotheses, a local Three.js prototype of a planned game, animated pixel sprites, a cat character that moves and reacts like a real cat, a pixel-art 3D diorama or environment, a rotatable or direction-baked pixel-art object, a voxel character and its workshop, or a read-only review of an existing game plan, UI, sprite spec, cat behavior, 3D pixel scene, sprite stack or voxel character. Not a general SaaS UI skill.'
allowed-tools:
  - Bash
---

# Game Interface Design

Route once, then read and execute only the selected package-local skill. Do not load another plugin
for routing; only the selected skill may hand work to an installed one where it names that hand-off.

| Request                                                                 | Mode                                 | Skill                                                                    |
| ----------------------------------------------------------------------- | ------------------------------------ | ------------------------------------------------------------------------ |
| Plan, rules, levels/progression, flows, HUD wireframes, feel, business  | `PLAN_ONLY` (default)                | [Reference-Driven Game Design](../reference-driven-game-design/SKILL.md) |
| Editable Figma game UI or prototype links                               | `FIGMA` (needs an authorized target) | [Reference-Driven Game Design](../reference-driven-game-design/SKILL.md) |
| Build, implement, prototype, "make it playable" from a plan             | `THREEJS_WIREFRAME`                  | [Three.js Game Wireframe](../threejs-game-wireframe/SKILL.md)            |
| Refine an existing game web UI directly in code, without Figma          | `THREEJS_WIREFRAME`                  | [Three.js Game Wireframe](../threejs-game-wireframe/SKILL.md)            |
| Pixel-art sprite or effect animation, retiming an imported sprite sheet | `PIXEL_SPRITE`                       | [Pixel Sprite Animation](../pixel-sprite-animation/SKILL.md)             |
| Cat behavior and interaction: idle life, petting, toy play, startle     | `CAT_MOTION`                         | [Lifelike Cat Motion](../lifelike-cat-motion/SKILL.md)                   |
| A three.js scene rendered as pixel art: diorama, outlines, palette      | `PIXEL_DIORAMA`                      | [Pixel Art Diorama](../pixel-art-diorama/SKILL.md)                       |
| A painterly pixel-art 3D place: terrain, foliage, weather, night light  | `PAINTERLY_3D`                       | [Painterly Pixel 3D](../painterly-pixel-3d/SKILL.md)                     |
| A pixel-art object that turns: sprite stack, baked direction sprites    | `SPRITE_STACK`                       | [Sprite Stacking](../sprite-stacking/SKILL.md)                           |
| A rigged 3D pixel character with painted heads and swappable parts      | `VOXEL_CHARACTER`                    | [Voxel Character](../voxel-character/SKILL.md)                           |
| A feature, balance, screen, art or sound change to a running game       | `PRODUCTION`                         | [Game Production](../game-production/SKILL.md)                           |
| Find a sound effect or music on Pixabay, nothing else changing          | `SOUND_SEARCH`                       | [Pixabay Sound Search](../pixabay-sound-search/SKILL.md)                 |

- A planning-only request for a game with no code yet stays `PLAN_ONLY`; do not start code.
- A sprite animation request goes to `PIXEL_SPRITE`; putting finished sprites into a playable prototype is `THREEJS_WIREFRAME`.
- A cat behavior, body-language or interaction request goes to `CAT_MOTION`; drawing its sprite frames stays `PIXEL_SPRITE`, and building a game around the cat is `THREEJS_WIREFRAME`.
- A 3D scene that should look like pixel art has two lanes. A set built from boxes (a diorama, low-res outlines and palette, pixel crawl, a slow diorama) goes to `PIXEL_DIORAMA`. A place with painted terrain, foliage, weather, water or night light (미형 도트, 쿼터뷰 배경), or a scene that must match a reference frame, goes to `PAINTERLY_3D`. When a request fits both, the word diorama decides for the first and any other place for the second. In either lane animating its sprites stays `PIXEL_SPRITE`, and turning it into a playable game loop is `THREEJS_WIREFRAME`.
- One pixel-art object that must turn or face many directions (a car, ship or prop as a sprite stack, realistic or franchise-styled, slice layers showing, baked direction sheets) goes to `SPRITE_STACK`; frame-by-frame animation of it stays `PIXEL_SPRITE`, and a whole 3D scene is `PIXEL_DIORAMA` or `PAINTERLY_3D`.
- A character that walks, works and turns in 3D pixel art, built from swappable faces, headwear, coats and tools (a voxel body with painted heads, a character workshop or dress-up page, 3D 픽셀 캐릭터) goes to `VOXEL_CHARACTER`; a rigid object that only turns stays `SPRITE_STACK`, and hand-drawn frames stay `PIXEL_SPRITE`.
- A feature, balance, screen, art, sound or music change to a game that already runs goes to `PRODUCTION`, planning-only requests for it included. It plans the change, shows it in real screens, builds it after approval and calls the drawing skills itself. A game with no code yet stays `PLAN_ONLY`; an asset made on its own, outside a game's code, goes to its drawing mode; polishing the layout of a web HUD or menu with the same features stays `THREEJS_WIREFRAME`. A bug in a running game needs no mode here: fix it.
- Finding and fetching a sound or a piece of music goes to `SOUND_SEARCH`. Deciding which moments need sound, or wiring sounds into a running game, stays `PRODUCTION`, which calls the search itself.
- An explicit implementation request for a game that does not run yet goes straight to `THREEJS_WIREFRAME` and reuses the existing plan; for a feature of a running game it is `PRODUCTION`. Do not rerun the full planning interview; fill gaps with labeled defaults.
- A new game implementation request with no plan at all: run only Stage 0–1 of game design (promise, core loop, failure, restart), plus the optional level/progression contract when requested, then implement.
- Existing UI-only work reuses the current game as its plan; do not invent a new game or restart its planning interview.
- Figma is not a prerequisite for `THREEJS_WIREFRAME`.
- Web UI implementation uses the selected skill's package-local reference-driven code design workflow: observed references → semantic tokens → pilot → browser critique. Do not invoke the Figma skill for code delivery. Explicit greybox-only/layout-only/mechanics-only requests keep their narrower scope.
- A review request ("봐줘", "뭐가 문제야", critique, audit) goes to the skill that owns the artifact (plan or Figma game UI → Reference-Driven Game Design, running web UI → Three.js Game Wireframe, sprite spec → Pixel Sprite Animation, cat behavior or trace → Lifelike Cat Motion, diorama scene → Pixel Art Diorama, painterly scene → Painterly Pixel 3D, sprite stack → Sprite Stacking, voxel character or its workshop → Voxel Character) and stays read-only there. A URL, screenshot or file names the scope, not edit permission.
- Preserve the requested mode. Never report a plan as a playable build or a Figma file as a tested game.

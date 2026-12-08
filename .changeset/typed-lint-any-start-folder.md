---
'@lodado/eslint-config': minor
---

`strict-types` finds the project's `tsconfig.json` from any start folder. The parser stopped its search at the folder ESLint started in, so `cd src && eslint .` turned every typed file into a parse error while a run from the package root passed. The preset now sets `tsconfigRootDir` to the nearest folder at or above the start folder that holds a `tsconfig.json`.

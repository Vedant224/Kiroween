# PROJECT.md: demo-project

> Agents: read this file first instead of scanning the repo. Humans: this is the one-page state of the project.
> The section between the `seance:auto` markers is rewritten by `seance sync`. Edit everything else freely.

## What it is
A tiny TypeScript project used by the Seance demo: a logger, a math helper and a user service.

## Features
| Feature | File | Status |
|---|---|---|
| Logging | `src/logger.ts` | done |
| Math helpers | `src/math.ts` | done |
| Load a user by id | `src/user-service.ts` | done |

## Folder structure
```
src/
  index.ts          entry point, calls the math helper
  logger.ts         log(message)
  math.ts           add, square
  user-service.ts   UserService class and loadUser(id)
```

## Key decisions
- Keep every helper a small pure function so it is easy to test.
- The user service logs every lookup through the logger.

<!-- seance:auto:start -->
## Latest change
Synced 2026-11-30 10:15, `a1b2c3d`. Quiz: 5 questions saved, run `seance quiz`.

| File | Change | Exports |
|---|---|---|
| `src/logger.ts` | new | `log` |
| `src/math.ts` | +6 -0 | `add`, `square` |
| `src/user-service.ts` | +14 -2 | `UserService`, `loadUser` |

## Changelog
- 2026-11-30 10:15, `a1b2c3d`: 3 files (+20 -2, 1 new): `src/logger.ts`, `src/math.ts`, `src/user-service.ts`
- 2026-11-29 16:40, `9f8e7d6`: 1 file (+12 -0, 1 new): `src/index.ts`
<!-- seance:auto:end -->

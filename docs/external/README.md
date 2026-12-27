# Independent repository results

ToolBox was run against six public Express repositories that it doesn't control, each pinned to a specific commit. Every repository counts toward the totals, including the ones ToolBox rejected.

External code was never installed or run. Results come from static analysis and static validation only. Runtime behavior for these repositories is **unverified**.

| | Count |
| --- | ---: |
| Repositories assessed | 6 |
| Passed eligibility and Safety Screening | 3 |
| Had a candidate ready for transformation | 1 |
| Completed every stage with static validation passing | 1 (2 of 3 AI runs) |
| Behavior verified at runtime | 0 |

## Per-repository outcome

| Repository | Commit | Outcome | Why |
| --- | --- | --- | --- |
| [JAlexShulha/test-driven-development-unit-integration](https://github.com/JAlexShulha/test-driven-development-unit-integration/tree/deec6701e934166b8c46354cf4955cb8cd36220b) | `deec670` | **Transformed (static only)** | `Todos` candidate ready. Three-stage plan completed in 2 of 3 AI runs. |
| [edignot/node-express-mongoDB-mongoose-jest-supertest-nock](https://github.com/edignot/node-express-mongoDB-mongoose-jest-supertest-nock/tree/0b4809a897818faa2954e911ad272fd2c84e8df2) | `0b4809a` | Not ready | Uses chained `router.route()` registration, a direct `require()` mount and an unsupported CRUD method. Zero routes extracted. |
| [tsmx/nodejs-tutorial](https://github.com/tsmx/nodejs-tutorial/tree/a63096acf373939d5ad36abbac34cd1ac140738d) | `a63096a` | Not ready | Routes are registered through a wrapper factory that ToolBox's route extraction doesn't follow, so it finds no routes. |
| [gothinkster/node-express-realworld-example-app](https://github.com/gothinkster/node-express-realworld-example-app/tree/30b68e1e881462b2f4164ea09ab4c4f5699c7b0b) | `30b68e1` | Ineligible | TypeScript source with no Mongoose dependency. |
| [hagopj13/node-express-boilerplate](https://github.com/hagopj13/node-express-boilerplate/tree/179ae84efec61b14206d0305d941daed6c6d07f9) | `179ae84` | Ineligible | Uses Yarn. Only npm is supported. |
| [madhums/node-express-mongoose-demo](https://github.com/madhums/node-express-mongoose-demo/tree/8a134ab5deeef553d6de51d91d4ed8ee378acace) | `8a134ab` | Safety rejected | Contains a sensitive file and dynamic code execution. |

The raw assessment is in [results.json](results.json).

## The Todo transformation

Model: `claude-sonnet-5-6` through an OpenAI-compatible endpoint. These three runs used the code in this change. Exploratory runs made while the bugs below were being fixed are not counted.

| Run | Outcome | Notes |
| --- | --- | --- |
| [1](runs/JAlexShulha__test-driven-development-unit-integration-2026-12-27T02-29-15-376Z.json) | Rolled back at cleanup | The app still reached the routes through a facade that bypassed the new module layers. The repair attempt then imported module internals from a unit test. |
| [2](runs/JAlexShulha__test-driven-development-unit-integration-2026-12-27T02-30-15-625Z.json) · [patch](runs/JAlexShulha__test-driven-development-unit-integration-2026-12-27T02-30-15-625Z.patch) | Completed | Passed every stage on the first attempt. |
| [3](runs/JAlexShulha__test-driven-development-unit-integration-2026-12-27T02-34-25-549Z.json) · [patch](runs/JAlexShulha__test-driven-development-unit-integration-2026-12-27T02-34-25-549Z.patch) | Completed after one repair | The first cleanup attempt had a wrong relative require and left the layers unwired. The repair fixed both. |

Both completed patches do the same thing. They move `/todos` into `src/modules/todos/` as routes, controller, service, repository and model files, mount `todosModule.router` in `app.js`, and delete `routes/todo.routes.js`. The model file re-exports the existing `Todo` model, so the model name and collection stay the same.

A manual review compared both patches with the [original controller](https://github.com/JAlexShulha/test-driven-development-unit-integration/blob/deec6701e934166b8c46354cf4955cb8cd36220b/controllers/todo.controller.js) and found:

- The public routes are unchanged: `POST /todos/`, `GET /todos/`, and `GET`, `PUT` and `DELETE` on `/todos/:todoId`.
- The status codes, JSON bodies, empty 404 responses and `next(err)` error path are unchanged.
- The `findByIdAndUpdate` options `{ new: true, useFindAndModify: false }` are preserved.
- Both patches leave `controllers/todo.controller.js` in place because the existing unit tests import it. The app no longer uses it, so its handler logic is now duplicated in the module.

Both patches apply cleanly to the pinned commit with `git apply`.

### Why runtime is unverified

This repository's tests need a live MongoDB connection, and it has no lockfile, so installing it would pull unpinned third-party code. ToolBox doesn't execute external repositories. To verify runtime behavior, run the repository's own suite before and after applying a patch, inside an isolated environment you control:

```bash
git clone https://github.com/JAlexShulha/test-driven-development-unit-integration && cd test-driven-development-unit-integration
git checkout deec6701e934166b8c46354cf4955cb8cd36220b
npm install && npm test          # baseline, needs MONGODB_URL
git apply /path/to/run.patch && npm test   # a patch from runs/ above
```

## Bugs these runs exposed

Before this change, the Todo repository came back `not_ready`, even though the README listed it as a working external example. One early AI run also produced a patch that served new `/todos/todos/...` endpoints and left the module layers unused, and static validation accepted it.

1. **Plural routes and singular models were split.** `/todos` routes and the `Todo` model became separate candidates, and neither could pass readiness. Domain clustering now matches singular and plural forms, including `-es` and `-ies` (`Addresses`/`Address`, `Categories`/`Category`, `Movies`/`Movie`).
2. **A read from an unrelated file claimed it for the domain.** In the controlled example, the `Order` count in `routes/users.js` added that router to Orders. Now a file that only reads a model joins the domain only when one of the domain's own route files imports it, such as a query service behind `GET /todos`.
3. **The AI saw doubled route paths.** The prompt printed the mount prefix in front of paths that already included it, so the model was shown `/todos/todos/`. This is the likely cause of the early run's extra endpoints.
4. **Route preservation ignored added routes.** Cleanup now fails if the app serves any endpoint it didn't serve before. Route analysis now joins the mount prefix the way Express does, even when a route path repeats it.
5. **Cleanup could leave the module unused.** Cleanup now fails unless the app entry reaches every module layer. This check rolled back run 1 and forced the repair in run 3.
6. **Cleanup kept a deleted router alive.** After fix 2, a require of `../src/modules/orders` was mistaken for a reference to `routes/orders.js`. Requires of the new module no longer count as references to legacy files.
7. **JSON requires were rejected.** Static validation couldn't resolve `require('../mock-data/new-todo.json')`, which rolled back an exploratory run. Existing `.json` files now resolve.

Each fix has a regression test, and the Orders case study still passes.

## Reproduce

```bash
npm run assess:external                         # assessment only, no AI, no external code executed
GITHUB_TOKEN=... npm run assess:external        # optional, avoids GitHub's anonymous rate limit
TOOLBOX_EXTERNAL_AI=1 AI_API_KEY=... npm run assess:external   # also generate Change Sets
```

The script is [tests/external/assess.test.ts](../../tests/external/assess.test.ts). It isn't part of `npm test` or `verify:release`, because it depends on GitHub and, with AI enabled, on a provider.

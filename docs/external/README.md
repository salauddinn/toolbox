# Independent repository results

ToolBox was run against six public Express repositories that it doesn't control, each pinned to a specific commit. Every repository counts toward the totals, including the ones ToolBox rejected.

External code was never installed or run. Results come from static analysis and static validation only. Runtime behavior for these repositories is **unverified**.

| | Count |
| --- | ---: |
| Repositories assessed | 6 |
| Passed eligibility and Safety Screening | 3 |
| Had a candidate ready for transformation | 1 |
| Completed every stage with static validation passing | 1 (3 of 3 AI runs) |
| Behavior verified at runtime | 0 |

## Per-repository outcome

| Repository | Commit | Outcome | Why |
| --- | --- | --- | --- |
| [JAlexShulha/test-driven-development-unit-integration](https://github.com/JAlexShulha/test-driven-development-unit-integration/tree/deec6701e934166b8c46354cf4955cb8cd36220b) | `deec670` | **Transformed (static only)** | `Todos` candidate ready. Three-stage plan completed in 3 of 3 AI runs. |
| [edignot/node-express-mongoDB-mongoose-jest-supertest-nock](https://github.com/edignot/node-express-mongoDB-mongoose-jest-supertest-nock/tree/0b4809a897818faa2954e911ad272fd2c84e8df2) | `0b4809a` | Not ready | Uses chained `router.route()` registration, a direct `require()` mount and an unsupported CRUD method. Zero routes extracted. |
| [tsmx/nodejs-tutorial](https://github.com/tsmx/nodejs-tutorial/tree/a63096acf373939d5ad36abbac34cd1ac140738d) | `a63096a` | Not ready | Routes are registered through a wrapper factory that ToolBox's route extraction doesn't follow, so it finds no routes. |
| [gothinkster/node-express-realworld-example-app](https://github.com/gothinkster/node-express-realworld-example-app/tree/30b68e1e881462b2f4164ea09ab4c4f5699c7b0b) | `30b68e1` | Ineligible | TypeScript source with no Mongoose dependency. |
| [hagopj13/node-express-boilerplate](https://github.com/hagopj13/node-express-boilerplate/tree/179ae84efec61b14206d0305d941daed6c6d07f9) | `179ae84` | Ineligible | Uses Yarn. Only npm is supported. |
| [madhums/node-express-mongoose-demo](https://github.com/madhums/node-express-mongoose-demo/tree/8a134ab5deeef553d6de51d91d4ed8ee378acace) | `8a134ab` | Safety rejected | Contains a sensitive file and dynamic code execution. |

The raw assessment is in [results.json](results.json).

## The Todo transformation

Model: `claude-sonnet-5-6` through an OpenAI-compatible endpoint. These three runs used the final code in this change. Runs made while the bugs below were being fixed are not counted, because validation and prompts changed between them.

| Run | Outcome | Legacy files deleted | Existing tests changed |
| --- | --- | --- | --- |
| [1](runs/JAlexShulha__test-driven-development-unit-integration-2026-12-27T02-47-45-813Z.json) · [patch](runs/JAlexShulha__test-driven-development-unit-integration-2026-12-27T02-47-45-813Z.patch) | Completed with no repair attempts | `routes/todo.routes.js`, `controllers/todo.controller.js` | `tests/unit/todo.controller.test.js` rewritten to reach handlers through the module router |
| [2](runs/JAlexShulha__test-driven-development-unit-integration-2026-12-27T02-48-59-227Z.json) · [patch](runs/JAlexShulha__test-driven-development-unit-integration-2026-12-27T02-48-59-227Z.patch) | Completed with no repair attempts | `routes/todo.routes.js` | None |
| [3](runs/JAlexShulha__test-driven-development-unit-integration-2026-12-27T02-50-28-787Z.json) · [patch](runs/JAlexShulha__test-driven-development-unit-integration-2026-12-27T02-50-28-787Z.patch) | Completed with no repair attempts | `routes/todo.routes.js` | None |

All three patches move `/todos` into `src/modules/todos/` as routes, controller, service, repository and model files, and mount the module router in `app.js`. In each patch the router calls the module controller, and requests pass through the service and repository to the model. The model file re-exports the existing `Todo` model, so the model name and collection stay the same.

A manual review compared all three patches with the [original controller](https://github.com/JAlexShulha/test-driven-development-unit-integration/blob/deec6701e934166b8c46354cf4955cb8cd36220b/controllers/todo.controller.js) and found:

- The public routes are unchanged: `POST /todos/`, `GET /todos/`, and `GET`, `PUT` and `DELETE` on `/todos/:todoId`.
- The status codes, JSON bodies, empty 404 responses and `next(err)` error path are unchanged.
- The `findByIdAndUpdate` options `{ new: true, useFindAndModify: false }` are preserved.
- Runs 2 and 3 leave `controllers/todo.controller.js` in place because the existing unit tests import it. The app no longer uses it, so its handler logic is now duplicated in the module.
- Run 1 instead deletes that controller and edits the existing unit test. Its unit tests therefore no longer match the original suite, and they can't serve as an unchanged before-and-after check for that run.

All three patches apply cleanly to the pinned commit with `git apply`.

### Why runtime is unverified

This repository's integration tests connect to the author's hosted MongoDB Atlas cluster (`mongodb/mongodb.connect.js`, password from `PASSWORD_TO_REMOTE_MONGO_DATA_BASE`). It also has no lockfile, so installing it would pull unpinned third-party code. ToolBox doesn't execute external repositories. To verify runtime behavior, run the repository's own suite before and after applying a patch, inside an isolated environment you control:

```bash
git clone https://github.com/JAlexShulha/test-driven-development-unit-integration && cd test-driven-development-unit-integration
git checkout deec6701e934166b8c46354cf4955cb8cd36220b
# point mongodb/mongodb.connect.js at a disposable local MongoDB first
npm install && npm test          # baseline
git apply /path/to/run.patch && npm test   # a patch from runs/ above
```

## Bugs these runs exposed

Before this change, the Todo repository came back `not_ready`, even though the README listed it as a working external example. One early AI run also produced a patch that served new `/todos/todos/...` endpoints and left the module layers unused, and static validation accepted it.

1. **Plural routes and singular models were split.** `/todos` routes and the `Todo` model became separate candidates, and neither could pass readiness. Domain clustering now matches singular and plural forms, including `-es` and `-ies` (`Addresses`/`Address`, `Categories`/`Category`, `Movies`/`Movie`).
2. **A read from an unrelated file claimed it for the domain.** In the controlled example, the `Order` count in `routes/users.js` added that router to Orders. Now a file that only reads a model joins the domain only when one of the domain's own files imports it, such as a query service called from the route or controller.
3. **The AI saw doubled route paths.** The prompt printed the mount prefix in front of paths that already included it, so the model was shown `/todos/todos/`. This is the likely cause of the early run's extra endpoints. The prompt now shows the full path and the router-relative path, and states the layer wiring and no-new-routes rules.
4. **Route preservation ignored added routes.** Cleanup now fails if the app serves any endpoint the original app didn't, including one added in an earlier stage. Route analysis now joins the mount prefix the way Express does, even when a route path repeats it.
5. **The module could be left unused.** The Domain Module and cleanup stages now fail unless the app entry reaches the module router, and the controller, service, repository and model can all be reached from that router without going through the module's `index.js`.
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

# Independent repository results

ToolBox was run against six public Express repositories that it doesn't control, each pinned to a specific commit. Every repository counts toward the totals, including the ones ToolBox rejected.

The assessment used static analysis for all six repositories. A separate [runtime comparison](#todo-runtime-verification) ran the Todo application and its three refactors against local MongoDB. The other five repositories were never executed.

| | Count |
| --- | ---: |
| Repositories assessed | 6 |
| Passed eligibility and Safety Screening | 3 |
| Had a candidate ready for transformation | 1 |
| Completed every stage with static validation passing | 1 (3 of 3 AI runs) |
| Tested against a local database | 1 (baseline and all three patches) |

## Per-repository outcome

| Repository | Commit | Outcome | Why |
| --- | --- | --- | --- |
| [JAlexShulha/test-driven-development-unit-integration](https://github.com/JAlexShulha/test-driven-development-unit-integration/tree/deec6701e934166b8c46354cf4955cb8cd36220b) | `deec670` | **Runtime tests passed** | `Todos` candidate ready. Three-stage plan completed in 3 of 3 AI runs. |
| [edignot/node-express-mongoDB-mongoose-jest-supertest-nock](https://github.com/edignot/node-express-mongoDB-mongoose-jest-supertest-nock/tree/0b4809a897818faa2954e911ad272fd2c84e8df2) | `0b4809a` | Not ready | Uses chained `router.route()` registration, a direct `require()` mount and an unsupported CRUD method. Zero routes extracted. |
| [tsmx/nodejs-tutorial](https://github.com/tsmx/nodejs-tutorial/tree/a63096acf373939d5ad36abbac34cd1ac140738d) | `a63096a` | Not ready | Routes are registered through a wrapper factory that ToolBox's route extraction doesn't follow, so it finds no routes. |
| [gothinkster/node-express-realworld-example-app](https://github.com/gothinkster/node-express-realworld-example-app/tree/30b68e1e881462b2f4164ea09ab4c4f5699c7b0b) | `30b68e1` | Ineligible | TypeScript source with no Mongoose dependency. |
| [hagopj13/node-express-boilerplate](https://github.com/hagopj13/node-express-boilerplate/tree/179ae84efec61b14206d0305d941daed6c6d07f9) | `179ae84` | Ineligible | Uses Yarn. Only npm is supported. |
| [madhums/node-express-mongoose-demo](https://github.com/madhums/node-express-mongoose-demo/tree/8a134ab5deeef553d6de51d91d4ed8ee378acace) | `8a134ab` | Safety rejected | Contains a sensitive file and dynamic code execution. |

The [raw assessment](results.json) includes the pinned revisions, candidate names and blockers. Only Todo reached generation. Quote and Masterdata stopped at readiness. The remaining three repositories stopped before candidate selection. The five that stopped have no generated changes or runtime results. The controlled fixture and ToolBox smoke target are outside this sample.

## The Todo transformation

Model: `claude-sonnet-5-6` through an OpenAI-compatible endpoint. These three runs used the same prompt and validation rules. Runs made while the bugs below were being fixed are not counted, because validation and prompts changed between them.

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

## Todo runtime verification

The [recorded run](todo-runtime.json) used the original app at [`deec670`](https://github.com/JAlexShulha/test-driven-development-unit-integration/tree/deec6701e934166b8c46354cf4955cb8cd36220b) and each of the three saved patches applied separately. All four versions passed the **same nine upstream integration tests** against a disposable MongoDB 7.0.26 instance on Node 24.24.0. The suite covers list, lookup, create, update, delete, missing IDs and invalid input.

| Passing tests | Baseline | Patch 1 | Patch 2 | Patch 3 |
| --- | ---: | ---: | ---: | ---: |
| [Upstream HTTP integration tests](https://github.com/JAlexShulha/test-driven-development-unit-integration/blob/deec6701e934166b8c46354cf4955cb8cd36220b/tests/integration/todo.controller.int.test.js), unchanged | 9 | 9 | 9 | 9 |
| [Additional persistence and routing tests](../../tests/todo-runtime/persistence.cjs) | 2 | 2 | 2 | 2 |
| Controller unit tests shipped with that version | 24 | 24 | 24 | 24 |
| Original unit assertions pointed at the extracted controller | — | 24 | 24 | 24 |
| Generated tests with mocked model calls | — | 13 | 13 | 15 |

The two extra checks read back the stored documents after create, update and delete, verify the root response and reject a duplicated route prefix. The unit suites overlap. Patch 1 changes its unit test file, and patches 2 and 3 still test the legacy controller. The additional copy changes only the original controller import so every patch runs the same 24 assertions against the extracted code.

**Failure check.** In a temporary copy of patch 1, the runner changes Mongoose's `new: true` to `new: false`. The write still succeeds, but PUT returns the old document. The upstream PUT test failed and the other eight integration tests passed. The runner requires this failure.

### Reproduce locally

From the ToolBox root on macOS with Git, npm, [the pinned Node version](../../.nvmrc) and `sandbox-exec`, run:

```sh
npm run verify:todo
```

This opt-in command downloads and executes a **specific reviewed repository and three pinned patches**. On Apple Silicon it downloads a temporary MongoDB binary and verifies the archive checksum. To use an existing binary, set `MONGOD` to its path. On Intel Macs provide that path or put `mongod` on your PATH. No database credentials or AI keys are needed.

The [runner](../../tests/todo-runtime/verify.mjs) checks patch hashes, fetches the exact upstream revision and installs dependencies with lifecycle scripts disabled using a [separate lockfile](../../tests/todo-runtime/package-lock.json) because upstream has none. It checks that the integration test and its fixtures are identical across copies.

In each temporary copy, a [local connector](../../tests/todo-runtime/local-connection.cjs) replaces the author's Atlas connection and seeds a fresh database with the row the integration suite expects. A [loopback server](../../tests/todo-runtime/loopback.cjs) serves the app to Supertest. Jest runs in separate processes with a minimal environment, restricted file access and loopback-only networking. The runner stops MongoDB and removes its temporary files after the comparison.

Inspect `reports/todo-runtime.json` for the results and SHA-256 digests. The original AI run reports still say `not_executed` because generation only performed static checks. This later experiment covers the tested behavior of these revisions with local MongoDB. It does not cover the Atlas connection, production workloads or the other five repositories. The web service and the normal release check never run this experiment.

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

Fresh assessments go to `reports/external/results.json`. Compare that file with [the published results](results.json). An incomplete fetch fails the command and keeps its diagnostic row. Opt-in generation writes new reports and patches under `reports/external/runs/`. The published sample stays unchanged.

The script is [tests/external/assess.test.ts](../../tests/external/assess.test.ts). It isn't part of `npm test` or `verify:release`, because it depends on GitHub and, with AI enabled, on a provider.

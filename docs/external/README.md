# Independent repository results

ToolBox was run against six public Express repositories that it doesn't control, each pinned to a specific commit. Every repository counts toward the totals, including the ones ToolBox rejected.

External code was never installed or run. Results come from static analysis and static validation only. Runtime behavior for these repositories is **unverified**.

| | Count |
| --- | ---: |
| Repositories assessed | 6 |
| Passed eligibility and Safety Screening | 3 |
| Had a candidate ready for transformation | 1 |
| Completed every stage with static validation passing | 1 (2 of 2 AI runs) |
| Behavior verified at runtime | 0 |

## Per-repository outcome

| Repository | Commit | Outcome | Why |
| --- | --- | --- | --- |
| [JAlexShulha/test-driven-development-unit-integration](https://github.com/JAlexShulha/test-driven-development-unit-integration/tree/deec6701e934166b8c46354cf4955cb8cd36220b) | `deec670` | **Transformed (static only)** | `Todos` candidate ready. Three-stage plan completed in both AI runs. |
| [edignot/node-express-mongoDB-mongoose-jest-supertest-nock](https://github.com/edignot/node-express-mongoDB-mongoose-jest-supertest-nock/tree/0b4809a897818faa2954e911ad272fd2c84e8df2) | `0b4809a` | Not ready | Uses chained `router.route()` registration, a direct `require()` mount and an unsupported CRUD method. Zero routes extracted. |
| [tsmx/nodejs-tutorial](https://github.com/tsmx/nodejs-tutorial/tree/a63096acf373939d5ad36abbac34cd1ac140738d) | `a63096a` | Not ready | Routes are registered through a wrapper factory, so no route paths can be extracted statically. |
| [gothinkster/node-express-realworld-example-app](https://github.com/gothinkster/node-express-realworld-example-app/tree/30b68e1e881462b2f4164ea09ab4c4f5699c7b0b) | `30b68e1` | Ineligible | TypeScript source with no Mongoose dependency. |
| [hagopj13/node-express-boilerplate](https://github.com/hagopj13/node-express-boilerplate/tree/179ae84efec61b14206d0305d941daed6c6d07f9) | `179ae84` | Ineligible | Uses Yarn. Only npm is supported. |
| [madhums/node-express-mongoose-demo](https://github.com/madhums/node-express-mongoose-demo/tree/8a134ab5deeef553d6de51d91d4ed8ee378acace) | `8a134ab` | Safety rejected | Contains a sensitive file and dynamic code execution. |

The raw assessment is in [results.json](results.json).

## The Todo transformation

Model: `claude-sonnet-5-6` through an OpenAI-compatible endpoint. Each run went through behavior capture, Domain Module creation and integration cleanup, and passed static validation at every stage.

- [Run 1 patch](runs/JAlexShulha__test-driven-development-unit-integration-2026-12-27T01-58-29-434Z.patch) · [record](runs/JAlexShulha__test-driven-development-unit-integration-2026-12-27T01-58-29-434Z.json)
- [Run 2 patch](runs/JAlexShulha__test-driven-development-unit-integration-2026-12-27T02-00-25-065Z.patch) · [record](runs/JAlexShulha__test-driven-development-unit-integration-2026-12-27T02-00-25-065Z.json)

Both runs moved `/todos` into `src/modules/todos/` with routes, controller, service, repository and model files, and rewired `app.js`. The model file re-exports the existing `Todo` model, so the model name and collection stay the same.

A manual review of the patches against the [original controller](https://github.com/JAlexShulha/test-driven-development-unit-integration/blob/deec6701e934166b8c46354cf4955cb8cd36220b/controllers/todo.controller.js) found:

- The status codes, response bodies, empty 404 responses and `next(err)` error path are unchanged.
- The `findByIdAndUpdate` options `{ new: true, useFindAndModify: false }` are preserved.
- **Run 1** deleted `routes/todo.routes.js`, moved the controller and pointed the existing unit test at the new module.
- **Run 2** left `controllers/todo.controller.js` in place because the unit tests still import it. The app no longer uses it, so that controller code is now duplicated.

The two runs made different, reasonable cleanup decisions. That's why the patches are kept for review and not applied automatically.

### Why runtime is unverified

This repository's tests need a live MongoDB connection, and it has no lockfile, so installing it would pull unpinned third-party code. ToolBox doesn't execute external repositories. To verify runtime behavior, run the repository's own suite before and after applying a patch, inside an isolated environment you control:

```bash
git clone https://github.com/JAlexShulha/test-driven-development-unit-integration && cd test-driven-development-unit-integration
git checkout deec6701e934166b8c46354cf4955cb8cd36220b
npm install && npm test          # baseline, needs MONGODB_URL
git apply /path/to/run-2.patch && npm test   # patch from runs/ above
```

## Bugs these runs exposed

Before these runs, the Todo repository came back `not_ready`, even though the README listed it as a working external example.

1. **Plural routes and singular models were split.** `/todos` routes and the `Todo` model became separate candidates. Neither could pass readiness. Domain clustering now treats `Todos` and `Todo` as the same domain.
2. **A read from another router claimed the file.** A file that only *read* a model was pulled into that model's domain. In the controlled example this added `routes/users.js` to Orders. Only writes now assign a file to a domain. Reads elsewhere are still reported as foreign access.
3. **Cleanup kept a deleted router alive.** After fix 2, cleanup kept `routes/orders.js` because a require of `../src/modules/orders` looked like a reference to it. Requires of the new module no longer count.
4. **JSON requires were rejected.** Static validation couldn't resolve `require('../mock-data/new-todo.json')`, which rolled back one AI run. Existing `.json` files now resolve.

Each fix has a regression test, and the Orders case study still passes.

## Reproduce

```bash
npm run assess:external                         # assessment only, no AI, no external code executed
TOOLBOX_EXTERNAL_AI=1 AI_API_KEY=... npm run assess:external   # also generate Change Sets
```

The script is [tests/external/assess.test.ts](../../tests/external/assess.test.ts). It isn't part of `npm test` or `verify:release`, because it depends on GitHub and, with AI enabled, on a provider.

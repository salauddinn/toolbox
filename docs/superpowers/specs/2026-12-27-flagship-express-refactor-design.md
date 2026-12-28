# ToolBox flagship case study — extracting Orders from Express

**Status** — The [release notes](../../release/README.md) track the results of this plan. The [Orders comparison](../../orders/README.md), fixture-only demo and [independent validation](../../external/README.md) are implemented. CI activation, hosted verification, licensing and a completed developer walkthrough remain open. The sections below describe the original targets.

## Goal

A reviewer can inspect the original Orders ↔ Payments cycle, follow four accepted changes, and reproduce the same HTTP contract tests against the original application and the downloaded result. Keep both domains in one Express process. Limit claims to the behavior actually tested.

## 1. Prove the refactor preserves behavior (days 1–5)

Start with [the controlled example](../../../fixtures/controlled-example). Today the [workflow test](../../../src/server/workflow/e2e-sequence.test.ts) checks stage acceptance, static validation and ZIP contents. The report records external tests as `not_executed`. The [deterministic generator](../../../src/server/generation/deterministic.ts) can produce a quoted payment without the original summary fields, change error codes and bypass connected database operations. Capture these differences as failing tests before fixing the generator.

### Contract shared by both applications

Extend the [Supertest suite](../../../fixtures/controlled-example/tests/routes.test.js). Start each scenario with fresh module state and use IDs from responses. Compare status and full JSON bodies, including missing or unexpected keys.

| Scenario | Required observation |
| --- | --- |
| Create two pending orders | Each returns 201 with the order and a quoted payment containing order ID, amount and open-order count. Counts progress from 1 to 2. |
| Read, cancel and create again | List and lookup agree. Cancellation persists in subsequent reads. The next quote counts only the two pending orders. |
| Invalid order and unknown ID | Invalid creation returns 400 with `invalid_order`. Missing lookup and cancellation return 404 with `order_not_found`. |
| Connected Mongoose branch | Use controlled model doubles to compare find, create and update arguments and returned data. Label this as mocked coverage. |
| Other routes | Preserve health, user creation, payment creation and listing, including invalid payment responses. |

Keep order state and pending-order calculation inside Orders. Pass the count into the Payments summary through an explicit dependency wired at application startup. Keep the public HTTP contract stable. Verify that the app actually mounts the extracted module, the entry-reachable cycle disappears and each domain retains its own model writes.

### Reproducible verification

1. Add a single command, proposed as `npm run verify:case-study`, for local use and CI. Pin Node and use committed lockfiles. Run the baseline first. A failing baseline blocks comparison.
2. Drive the deterministic workflow through authorization, validation and explicit acceptance of all four stages. Download the resulting ZIP through the application and extract its repository into a fresh temporary directory.
3. Run the same trusted suite from outside both snapshots in separate processes against each app. Resolve each app's own dependencies. Ignore generated tests for the comparison. Only execute the reviewed controlled fixture and deterministic output in an isolated job without credentials or live services.
4. Fail on missing or skipped cases, changed responses, lost database calls, surviving cycles or an unusable archive. Demonstrate that dropping a payment field fails the check. Clean up temporary state on failure too.
5. Save the source revision, artifact digest, route inventory, cycle edges, changed files and test results for both runs. Keep this CI evidence separate from the hosted static report. Never infer runtime success for a different artifact.

**Exit criterion** — A clean checkout reproduces the comparison with one documented command after dependency installation. The unchanged suite passes on both sides and a deliberately broken output fails.

## 2. Lead the README with the evidence (days 6–7)

Open the [README](../../../README.md) with the Express problem, a link to the case study and the reproduction command. Reuse the [assessment screenshot](../../screenshots/v0.2.0/assessment.png) if current. Add a focused before-and-after diff of payment composition, a dependency diagram and a results table populated from the verification run. Include a rejected change and the reason it failed.

Show the path from evidence to reviewed diff to download in a short captioned recording. Move hackathon history and provider configuration below the quick start. Label deterministic generation, mocked database coverage and unsupported syntax explicitly. Add a live link only after the demo passes its checks.

**Exit criterion** — A reviewer can find the problem, measured outcome and reproduction steps without configuring an AI provider.

## 3. Offer a fixture-only public demo (days 8–10)

Reuse [the demo page](../../../src/app/demo/page.tsx). Add a server-side demo-only deployment setting. In this mode [run creation](../../../src/app/api/runs/route.ts) accepts only the controlled fixture. Force deterministic generation for every stage and retry regardless of client flags. Reject GitHub inputs and other fixtures before fetching anything. Supply no provider or GitHub credentials. Preserve normal local operation outside this mode.

Keep session ownership, request guards, run expiry and capacity limits. Bound request size and memory. Keep the single-process deployment model. Never install or run submitted repositories on the host.

**Exit criterion** — Playwright completes selection, authorization, review, acceptance and ZIP download from a fresh session. Direct API tests cover disallowed inputs, cross-session access, limits and expiry. Assert zero provider and GitHub calls. Verify the hosted path in a fresh browser before advertising it. If hosting is unavailable, use the recording and local instructions.

## 4. Measure independent results (days 11–13)

Assess five independently maintained public repositories at pinned revisions. Exclude copies of the fixture and the [existing smoke target](../../R01-RELEASE-GATE.md) from the count. Record repository, SHA, eligibility, candidate, generation mode, stage reached, static outcome, runtime evidence and failure reason. Include rejected and partial runs in the denominator.

Aim for one complete independent transformation. Runtime evidence may come from a maintainer running their existing suite against both revisions in their own reviewed environment. Keep external code out of the hosted app and fixture CI. Record unverified behavior as unverified. Ask a developer to try the walkthrough and record where they needed help.

**Exit criterion** — Publishable results distinguish assessment, accepted transformation and runtime verification. Report zero successes if that is the outcome.

## 5. Prepare the release (day 14)

Run the case study alongside lint, type checking, unit tests, build and browser tests in CI. Link the passing workflow and versioned evidence from the README. Check all links, the recording, setup instructions and release notes from a clean checkout. Confirm licensing before selecting a license. Prepare a repository description, social preview and profile pin.

**Release decision** — Block behavior-preservation claims if the comparison fails. Omit the public demo link if isolation checks fail. Describe independent results separately from fixture results. If time is short, prioritize the verified artifact and reproducible write-up.

## Deferred work

Keep the CommonJS Express/Mongoose scope. Defer TypeScript and ESM inputs, other frameworks, new providers, accounts, dashboards, distributed hosting, a UI redesign and microservice extraction until the evidence identifies a concrete need.

# ToolBox release notes

**Unreleased · December 2026**

## What changed

- **Orders case study.** Extract Orders from the bundled Express app, inspect the Payments diff and download the accepted code. The [comparison](../orders/verification.json) keeps ten routes, removes one reachable import cycle and passes the same six HTTP scenarios on both applications. The connected Mongoose branch uses model doubles.
- **Independent validation.** Of [six pinned repositories](../external/README.md), two failed eligibility, one failed safety screening, two lacked a ready candidate and one reached completion. The Todo baseline and [all three saved patches](../external/todo-runtime.json) passed nine unchanged integration tests and two additional checks against local MongoDB. The other five have no runtime result.
- **Fixture-only mode.** Set `TOOLBOX_DEMO_ONLY=1` to restrict the server to the example. GitHub imports are blocked and all stages and retries run without provider credentials. See the [local walkthrough](../../README.md#quick-start) and [recording](../orders/walkthrough.gif).

## Reproduce the release checks

Use a clean Git checkout on macOS or Linux with [the pinned Node version](../../.nvmrc), npm, Git and unzip. Install Chromium with its OS dependencies on a new Linux host. No API keys are needed.

```sh
npm ci --ignore-scripts
npx playwright install chromium
npm run verify:release
```

The command runs formatting, lint, types, tests, a production build, the Orders comparison, evidence checks and browser tests for both modes. It checks the fresh ZIP digest against its own report and compares the route inventory, changed paths and test results with the recorded revision. The ZIP includes run-specific metadata.

The [Actions template](../release.workflow.yml) runs the same checks and uploads the Orders ZIP and report under the tested SHA. It is inactive until installed at `.github/workflows/release.yml` with workflow write access. Keep the [independent runtime experiment](../external/README.md#reproduce-locally) separate from this job.

## Walkthrough feedback

Try [the Orders demo](http://localhost:3000/demo) after starting `npm run dev`. Can you find the import cycle, identify which change removes it and download the accepted ZIP? [Share feedback in a GitHub issue](https://github.com/salauddinn/toolbox/issues/new?title=Orders%20walkthrough%20feedback). Include the first step where you needed help, what you expected and what you saw. Leave out source code and credentials.

No completed developer walkthrough has been reported yet. Browser automation verifies the flow without measuring how easily a new user can follow it.

## GitHub presentation

**Suggested repository description**

> Refactor a CommonJS Express app one domain at a time. Trace circular imports, review staged diffs and verify the downloaded Orders example with HTTP tests.

**Profile pin** — Pin `salauddinn/toolbox` with the [Orders case study](../orders/README.md) as the first example in the README. The [1280 × 640 social preview](social-preview.png) illustrates the controlled example.

**License** — The repository contains no project license. Confirm redistribution rights for the project and included third-party material before choosing one.

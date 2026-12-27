# ToolBox

Extract one domain from a tangled Express app while keeping it in the same deployment. ToolBox traces imports and model writes, shows the evidence behind each candidate, and lets you review each change before accepting it.

**[Orders case study](docs/orders/README.md)** · [Before-and-after results](docs/orders/verification.json) · [Independent repository results](docs/external/README.md) · [Run the demo locally](#quick-start)

## Can we break a circular import without changing the API?

Orders asks Payments for a quote. Payments calls back into Orders to count pending orders. ToolBox moves that count into Orders and passes it with the quote request.

| Controlled Express example | Before | After |
| --- | ---: | ---: |
| HTTP routes | 10 | 10 |
| Reachable dependency cycles | 1 | 0 |
| Passing HTTP scenarios | 6/6 | 6/6 |

**Reproduce it** with `npm ci` followed by `npm run verify:case-study`. The same tests run against the original app and the extracted ZIP. They also catch a deliberately removed payment field. This example uses deterministic generation and mocked database calls. No API key is required.

[![ToolBox walkthrough from choosing Orders and inspecting the cycle to reviewing the diff and downloading the accepted ZIP](docs/orders/walkthrough.gif)](docs/orders/README.md)

[Read the code diff and walkthrough](docs/orders/README.md) · [Assessment screenshot](docs/orders/assessment.png) · [Review screenshot](docs/orders/payment-diff.png)

## Does it work on another project?

Of six independent repositories assessed, one qualified for refactoring. The original Todo app and **all three AI-generated patches passed the same nine integration tests** against local MongoDB. The tests also caught a deliberately stale update response. [See the results and reproduce the comparison](docs/external/README.md#todo-runtime-verification).

## Quick start

Use Node.js 24.11+ and npm. The verification run uses the version pinned in [`.nvmrc`](.nvmrc) and requires `unzip` on macOS or Linux.

```sh
npm ci
npm run verify:case-study
npm run dev
```

Open [the local demo](http://localhost:3000/demo), select **Orders**, and confirm the candidate. Authorize each stage, review its diff and static checks, then accept or reject it. After four accepted stages, download the result ZIP. The demo uses the bundled fixture and makes no AI calls.

The command-line comparison writes `reports/orders.json` and `reports/orders.zip` locally. It runs separately from the browser demo. The web application analyzes public GitHub repositories statically and never installs or executes their code.

**Supported inputs** are single-root CommonJS Express/Mongoose apps. TypeScript, ESM and chained `router.route()` registrations are outside the current transformation profile. [See the full requirements](#supported-repository-contract).

## AI and deterministic responsibilities

| Concern | Responsible component |
| --- | --- |
| Repository eligibility and Safety Screening | Deterministic rules |
| Express routes, Mongoose models, writes, imports, and cycles | Babel-based static analysis |
| Domain Candidate ranking and Transformation Readiness | Deterministic evidence rules |
| Stage count, purpose, path envelope, and validation contract | Deterministic sequence planner |
| Proposed source changes and one bounded repair attempt | Configured AI provider or deterministic fixture generator |
| Syntax, path, scope, route, schema, dependency, and fingerprint checks | Deterministic static validation |
| Promotion of a validated candidate snapshot | Explicit developer Change Acceptance |

## Architecture

```text
Public GitHub repository or controlled example
  -> in-memory source snapshot
  -> eligibility and Safety Screening
  -> Express/Mongoose static analysis
  -> evidence-backed Domain Candidate ranking
  -> developer selection
  -> deterministic Stage Plan
  -> authorized AI generation
  -> candidate snapshot and Static Validation
  -> developer acceptance
  -> accepted snapshot plus Validation Report ZIP
```

The Next.js application runs as one long-lived Node.js process. Active runs, snapshots, and generated Change Sets are intentionally kept in memory and expire after 30 minutes. A process restart discards active runs.

## Safety boundaries

- Public GitHub repositories only; no user-supplied GitHub tokens.
- The web service and assessment command only analyze external code statically. The opt-in Todo experiment runs locally and accepts only the reviewed revision and patches.
- Safety Screening and eligibility finish before repository content can reach the AI provider.
- Repository text is delimited as untrusted data and never treated as model instructions.
- The AI provider receives no tools, shell, network, or environment access.
- Stage-specific path envelopes and byte/operation budgets constrain every response.
- Manifests, lockfiles, licenses, `.github`, environment files, and ignored content are protected.
- A failed Change Set receives one bounded repair attempt; a second failure rolls back and stops the sequence.
- Passing Safety Screening is not malware certification.
- Static Validation records only the checks actually performed and is not Runtime Validation.

## Supported Repository contract

Assessment currently requires:

- A public root `https://github.com/<owner>/<repo>` URL
- One npm application root
- JavaScript CommonJS
- Express.js and Mongoose dependencies
- A recognized `app.js`, `server.js`, or `index.js` entry point
- At least one recognizable Express route and Mongoose model
- No more than 150 analyzed files or 2 MB of analyzed source

Transformation additionally requires a ready Domain Candidate and an existing CommonJS Jest/Supertest harness available through `npm test`. Support means a repository can enter assessment; it does not mean every domain can enter generation.

## Demo and verification repositories

These URLs are runtime inputs, not hard-coded product outcomes. ToolBox reruns eligibility, Safety Screening, analysis, ranking, and readiness for every fetch.

1. **Controlled four-stage success path:** `fixtures/controlled-example`
   The primary demo deliberately contains Orders, Payments, Users, and an Orders/Payments cycle.

2. **Three-stage Todo refactor:** [JAlexShulha/test-driven-development-unit-integration](https://github.com/JAlexShulha/test-driven-development-unit-integration)
   A separate [runtime check](docs/external/README.md#todo-runtime-verification) uses a temporary local database and a pinned dependency tree for this repository.

3. **Transformation Readiness rejection:** [edignot/node-express-mongoDB-mongoose-jest-supertest-nock](https://github.com/edignot/node-express-mongoDB-mongoose-jest-supertest-nock)
   Its chained `router.route()` registration is outside the current transformation profile.

4. **Assessment-only result:** [tsmx/nodejs-tutorial](https://github.com/tsmx/nodejs-tutorial)
   Its route-wrapper factory and read-only candidate remain outside the bounded generation contract.

5. **Eligibility and Safety Screening rejection:** [Anouar-Dhahri/testing-rest-api-nodejs-mongo](https://github.com/Anouar-Dhahri/testing-rest-api-nodejs-mongo)
   Recognized private-key material and ESM configuration stop the workflow before analysis or AI usage.

6. **External Smoke Test:** [salauddinn/toolbox-external-smoke](https://github.com/salauddinn/toolbox-external-smoke)
   A dedicated repository added for end-to-end smoke testing of the ToolBox pipeline.

## Optional AI generation

To try provider-generated changes in the work console, copy `.env.example` to `.env.local`, set `AI_API_KEY` and restart the server. See [the example configuration](.env.example) for provider URLs, optional fallbacks, token budgets and timeouts. Keep credentials server-side. Never prefix secrets with `NEXT_PUBLIC_`.

### Generation modes

| Mode | How | Use when |
| --- | --- | --- |
| **Normal AI** (default) | Leave `TOOLBOX_DETERMINISTIC_GENERATION` unset/`0`. Set `AI_API_KEY`. | ClinePass MiniMax M3; Gemini then OpenAI can take over after retryable failures |
| **Toolbox deterministic** | `TOOLBOX_DETERMINISTIC_GENERATION=1` | Offline fixtures or when you want no live model call |
| **Built-in no-AI demo** | Open `/demo` or choose **See how it works — no AI** on the home page. | Controlled example with deterministic generation; no provider credentials are loaded |

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the local development server |
| `npm run build` | Create the production build |
| `npm start` | Start one long-lived production process |
| `npm run lint` | Run ESLint |
| `npm run typecheck` | Run TypeScript checks |
| `npm run format` / `npm run format:check` | Write or check Prettier formatting |
| `npm test` | Run the Vitest suite |
| `npm run verify` | Run formatting, lint, typecheck, tests, and build |
| `npm run verify:case-study` | Compare the controlled fixture and downloaded ZIP, then check a deliberately broken response |
| `npm run verify:release` | Run verification, the Orders comparison and browser tests |
| `npm run verify:todo` | Opt in to executing the pinned Todo app and three patches with local MongoDB on macOS |
| `npm run assess:external` | Assess the pinned independent repositories (network required; set `TOOLBOX_EXTERNAL_AI=1` to also generate) |

`GET /api/health` reports process liveness. The [GitHub Actions template](docs/orders.workflow.yml) describes an optional separate comparison job.

## Deployment

ToolBox requires one long-lived Node.js process because active runs are held in memory. Deploy one container instance and do not enable horizontal scaling.

```bash
docker build -t toolbox .
docker run --env-file .env.local -p 3000:3000 toolbox
```

Configure `AI_API_KEY` as the ClinePass server-side secret. `AI_BASE_URL` and `AI_MODEL` default to Cline's documented MiniMax M3 endpoint and model slug; configure `GEMINI_API_KEY` and/or `OPENAI_API_KEY` only when you want fallback providers. Leave `TOOLBOX_DETERMINISTIC_GENERATION` unset so authorized stages use the configured provider chain. Set the health-check path to `/api/health`.

After deployment, verify the landing page, controlled example, AI generation, Change Acceptance, and ZIP download in an incognito browser. A process restart intentionally discards active runs.

### Render

`render.yaml` defines one Docker web service and configures `/api/health` as its health check. Create a Render Blueprint from the public repository, enter the three AI environment values when prompted, and deploy one instance.

The Blueprint uses Render's free plan to avoid creating a paid resource automatically. Free services can sleep and introduce a cold start; switch to an always-on plan in the Render dashboard only if you choose to incur that cost for the judging period.

## Current limitations

- The syntax contract is intentionally narrow: JavaScript CommonJS Express/Mongoose applications using supported direct route, mount, handler, model, and CRUD shapes.
- Candidate ranking is technical evidence, not business priority.
- The hosted application does not execute external repositories or claim runtime verification for them.
- Integration cleanup and deletion remain conservative and may stop rather than guess when references cannot be proven safe.
- Run state is in-memory, single-process, and non-durable.
- ToolBox modularizes one domain inside the existing application; it does not split databases or deployments.

Product terminology and boundaries are documented in `CONTEXT.md`. Architecture decisions are recorded in `docs/adr/`.

## Project history

ToolBox began at the OpenAI x NamasteDev Codex Hackathon, 15–19 July 2026. The [original demo script](docs/DEMO-SCRIPT.md) documents the presentation. The [Orders case study](docs/orders/README.md) covers the reproducible comparison added afterwards.

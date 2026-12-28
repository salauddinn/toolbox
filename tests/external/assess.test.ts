/**
 * Opt-in independent-repository validation (spec milestone 4).
 *
 * Assesses public repositories at pinned commits through the same workflow as the app.
 * External code is never installed or executed: only static analysis and static validation run.
 *
 *   npm run assess:external                 # assessment only, no AI, writes reports/external/results.json
 *                                           # (set GITHUB_TOKEN if GitHub rate-limits you)
 *   TOOLBOX_EXTERNAL_AI=1 npm run assess:external
 *                                           # also generates Change Sets for ready candidates with the
 *                                           # configured AI provider and writes reports/external/runs/
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import type { SourceSnapshot } from "@/core/repository";
import type { RunState } from "@/core/run-state";
import { RunStore } from "@/server/run-store";
import { startAssessment } from "@/server/workflow/assess";
import { selectDomainCandidate } from "@/server/workflow/select";
import { acceptCurrentChangeSet, authorizeAndGenerate } from "@/server/workflow/stage-runner";

/** Pinned so results are reproducible. Update only together with docs/external/README.md. */
const REPOSITORIES = [
  [
    "JAlexShulha/test-driven-development-unit-integration",
    "deec6701e934166b8c46354cf4955cb8cd36220b",
  ],
  [
    "edignot/node-express-mongoDB-mongoose-jest-supertest-nock",
    "0b4809a897818faa2954e911ad272fd2c84e8df2",
  ],
  ["tsmx/nodejs-tutorial", "a63096acf373939d5ad36abbac34cd1ac140738d"],
  ["gothinkster/node-express-realworld-example-app", "30b68e1e881462b2f4164ea09ab4c4f5699c7b0b"],
  ["hagopj13/node-express-boilerplate", "179ae84efec61b14206d0305d941daed6c6d07f9"],
  ["madhums/node-express-mongoose-demo", "8a134ab5deeef553d6de51d91d4ed8ee378acace"],
] as const;

const OUT = resolve("reports/external");
const withAi = process.env.TOOLBOX_EXTERNAL_AI === "1";

type StageRecord = {
  stage?: string;
  outcome?: string;
  failedChecks: { attempt: number; id: string; detail?: string }[];
  error?: string;
};

type Row = {
  repository: string;
  sha: string;
  phase: string;
  reasons?: string[];
  files?: number;
  routes?: number;
  models?: string[];
  unsupportedSyntax?: string[];
  candidates?: { name: string; ready: boolean; routes: string[]; blockers: string[] }[];
  plan?: string[];
};

afterEach(() => vi.unstubAllGlobals());

/**
 * Rewrite only the archive request so the default-branch download is pinned to `sha`.
 * Returns a check that fails if no archive request was pinned (e.g. the fetcher changed).
 */
function pinArchive(sha: string): () => boolean {
  const realFetch = globalThis.fetch;
  let pinnedRequests = 0;
  vi.stubGlobal("fetch", (url: string | URL | Request, init?: RequestInit) => {
    const href = String(url);
    if (!href.includes("/tarball/")) return realFetch(href, init);
    pinnedRequests += 1;
    return realFetch(href.replace(/\/tarball\/.+$/, `/tarball/${sha}`), init);
  });
  return () => pinnedRequests > 0;
}

function write(path: string, data: string) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data);
}

function patch(before: SourceSnapshot, after: SourceSnapshot): string {
  const root = mkdtempSync(join(tmpdir(), "toolbox-external-"));
  try {
    for (const [dir, snapshot] of [
      ["a", before],
      ["b", after],
    ] as const) {
      mkdirSync(join(root, dir));
      for (const file of snapshot.files.values()) write(join(root, dir, file.path), file.content);
    }
    try {
      execFileSync(
        "git",
        ["diff", "--no-index", "--no-color", "--no-prefix", "--no-renames", "a", "b"],
        {
          cwd: root,
          encoding: "utf8",
        },
      );
      return "";
    } catch (error) {
      // git diff --no-index exits 1 when the trees differ.
      return String((error as { stdout?: string }).stdout ?? "");
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

async function generate(
  run: Extract<RunState, { phase: "assessed" }>,
  row: Row,
  store: RunStore,
  client: string,
) {
  const candidate = run.ranking.candidates.find((c) => run.readinessByCandidateId.get(c.id)?.ready);
  if (!candidate) return;
  const input = { runId: run.runId, clientKeyHash: client, store };
  const selected = selectDomainCandidate({ ...input, candidateId: candidate.id });
  if (!selected.ok || selected.run.phase !== "awaiting_authorization") return;
  row.plan = selected.run.sequence.requiredStages.map((s) => s.kind);
  if (!withAi) return;

  const stages: StageRecord[] = [];
  let outcome = "incomplete";
  let final: SourceSnapshot | undefined;
  for (let step = 0; step < 6; step++) {
    const generated = await authorizeAndGenerate({ ...input, forceDeterministic: false });
    if (!generated.ok) {
      stages.push({ failedChecks: [], error: `${generated.code}: ${generated.message}` });
      outcome = "error";
      break;
    }
    const report = generated.validationReport;
    const current = generated.run as RunState & { currentStage?: { kind: string } };
    stages.push({
      stage: current.currentStage?.kind,
      outcome: report?.finalOutcome,
      failedChecks: (report?.attempts ?? []).flatMap((attempt) =>
        attempt.checks
          .filter((check) => check.outcome === "failed")
          .map((check) => ({ attempt: attempt.attempt, id: check.id, detail: check.detail })),
      ),
    });
    if (generated.run.phase !== "awaiting_acceptance") {
      outcome = generated.run.phase;
      break;
    }
    const accepted = acceptCurrentChangeSet(input);
    if (!accepted.ok) {
      outcome = accepted.code;
      break;
    }
    if (accepted.run.phase === "completed") {
      outcome = "completed";
      final = accepted.run.snapshot;
      break;
    }
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const slug = row.repository.replace("/", "__");
  const record = {
    repository: row.repository,
    sha: row.sha,
    candidate: candidate.name,
    model: process.env.AI_MODEL,
    generatedAt: new Date().toISOString(),
    outcome,
    stages,
    runtime: "not_executed",
  };
  write(join(OUT, "runs", `${slug}-${stamp}.json`), JSON.stringify(record, null, 2) + "\n");
  if (final) write(join(OUT, "runs", `${slug}-${stamp}.patch`), patch(run.snapshot, final));
}

it("records independent repository results at pinned commits", async () => {
  const rows: Row[] = [];
  for (const [repository, sha] of REPOSITORIES) {
    const row: Row = { repository, sha, phase: "not_run" };
    rows.push(row);
    const pinned = pinArchive(sha);
    const store = new RunStore();
    const client = `external:${repository}`;
    const result = await startAssessment({
      source: { type: "github", url: `https://github.com/${repository}` },
      clientKeyHash: client,
      store,
      // Optional, read-only: raises GitHub's unauthenticated rate limit. Never written out.
      githubToken: process.env.GITHUB_TOKEN,
    });
    vi.unstubAllGlobals();
    if (!result.ok) {
      // Fetch errors such as GITHUB_RATE_LIMITED. Set GITHUB_TOKEN to raise the limit.
      row.phase = result.code;
      row.reasons = [result.message];
      continue;
    }
    expect(pinned(), `${repository} archive was not pinned to ${sha}`).toBe(true);
    const run = result.run;
    row.phase = run.phase;
    if (run.phase === "eligibility_failed")
      row.reasons = run.eligibility.rejections.map((r) => r.code);
    if (run.phase === "safety_failed") row.reasons = run.safety.rejections.map((r) => r.code);
    if (run.phase !== "assessed" && run.phase !== "not_ready") continue;

    row.files = run.snapshot.files.size;
    row.routes = run.analysis.routes.length;
    row.models = run.analysis.models.map((m) => m.modelName);
    row.unsupportedSyntax = [...new Set(run.analysis.unsupportedSyntax.map((s) => s.reason))];
    row.candidates = run.ranking.candidates.map((c) => {
      const readiness = run.readinessByCandidateId.get(c.id);
      return {
        name: c.name,
        ready: readiness?.ready ?? false,
        routes: c.routes.map((r) => `${r.method.toUpperCase()} ${r.path}`),
        blockers: readiness && !readiness.ready ? readiness.failedRules.map((r) => r.ruleId) : [],
      };
    });
    if (run.phase === "assessed") await generate(run, row, store, client);
  }
  write(join(OUT, "results.json"), JSON.stringify(rows, null, 2) + "\n");
  // Preserve every row for diagnosis, but never report an incomplete fetch as a result.
  for (const row of rows) {
    expect(
      ["assessed", "not_ready", "eligibility_failed", "safety_failed"],
      row.repository,
    ).toContain(row.phase);
  }
  // Regression guard: the documented transformation target must stay ready.
  expect(rows[0]?.phase).toBe("assessed");
});

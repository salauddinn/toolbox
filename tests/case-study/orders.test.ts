import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { expect, it } from "vitest";
import { GET } from "@/app/api/runs/[runId]/download/route";
import { bindClientFromRequest } from "@/server/http/bound-client";
import { mintSessionId, serializeSessionCookie } from "@/server/http/session";
import { startAssessment } from "@/server/workflow/assess";
import { selectDomainCandidate } from "@/server/workflow/select";
import { acceptCurrentChangeSet, authorizeAndGenerate } from "@/server/workflow/stage-runner";
import { createExpressAnalyzer } from "@/server/analysis/express-analyzer";
import { loadFixtureSnapshot } from "@/fixtures/load-fixture";
import type { SourceSnapshot } from "@/core/repository";

const fixture = resolve("fixtures/controlled-example");
const read = (path: string) => readFileSync(path, "utf8");
const digest = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");

async function downloadOrders() {
  const headers = { cookie: serializeSessionCookie(mintSessionId(), false) };
  const { clientKeyHash } = bindClientFromRequest(new Request("http://localhost", { headers }));
  const assessed = await startAssessment({
    clientKeyHash,
    source: { type: "fixture", fixtureId: "controlled-example", demo: true },
  });
  if (!assessed.ok || assessed.run.phase !== "assessed") throw new Error("Assessment failed");
  const { runId, ranking } = assessed.run;
  const orders = ranking.candidates.find((c) => c.name === "Orders");
  if (!orders) throw new Error("Missing Orders candidate");
  const input = { runId, clientKeyHash };
  const selected = selectDomainCandidate({ ...input, candidateId: orders.id });
  if (!selected.ok) throw new Error(selected.message);
  for (const stage of [
    "behavior_capture",
    "domain_module",
    "cycle_repair",
    "integration_cleanup",
  ]) {
    const result = await authorizeAndGenerate({ ...input, forceDeterministic: true });
    if (!result.ok) throw new Error(result.message);
    expect(result.validationReport?.finalOutcome, JSON.stringify(result.validationReport)).toBe(
      "passed",
    );
    if (result.run.phase !== "awaiting_acceptance") throw new Error(result.run.phase);
    expect(result.run.currentStage.kind).toBe(stage);
    const accepted = acceptCurrentChangeSet(input);
    if (!accepted.ok) throw new Error(accepted.message);
    if (accepted.run.phase === "completed") {
      expect(accepted.run.acceptedChangeSets).toHaveLength(4);
      const request = new Request(`http://localhost/api/runs/${runId}/download`, { headers });
      const response = await GET(request, { params: Promise.resolve({ runId }) });
      expect(response.status).toBe(200);
      return { zip: Buffer.from(await response.arrayBuffer()), snapshot: accepted.run.snapshot };
    }
  }
  throw new Error("Sequence incomplete");
}

function install(dir: string) {
  // Lockfiles are deliberately excluded from snapshots. Trust only the bundled fixture's lock.
  expect(read(join(dir, "package.json"))).toBe(read(join(fixture, "package.json")));
  copyFileSync(join(fixture, "package-lock.json"), join(dir, "package-lock.json"));
  execFileSync("npm", ["ci", "--ignore-scripts", "--no-audit", "--no-fund", "--prefer-offline"], {
    cwd: dir,
    timeout: 60000,
    env: { NODE_ENV: "test", PATH: process.env.PATH, HOME: process.env.HOME },
  });
}

function contracts(root: string, dir: string) {
  const modules = join(dir, "node_modules");
  const config = {
    rootDir: join(root, "contract"),
    modulePaths: [modules],
    moduleNameMapper: { "^\\.\\./app$": join(dir, "app.js") },
    transform: {},
  };
  const run = spawnSync(
    process.execPath,
    [
      join(modules, "jest/bin/jest.js"),
      "--config",
      JSON.stringify(config),
      "--runInBand",
      "--no-cache",
      "--json",
    ],
    {
      cwd: dir,
      env: { NODE_ENV: "test", HOME: root },
      encoding: "utf8",
      timeout: 20000,
    },
  );
  if (run.error) throw run.error;
  const report = JSON.parse(run.stdout || "null");
  expect(report, run.stderr).toBeTruthy();
  const cases: { fullName: string; status: string; failureMessages: string[] }[] =
    report.testResults.flatMap((suite: { assertionResults: unknown[] }) => suite.assertionResults);
  expect(cases).toHaveLength(6);
  return { cases, status: run.status, diagnostics: run.stderr };
}

function passing(result: ReturnType<typeof contracts>) {
  expect(result.status, result.diagnostics).toBe(0);
  return result.cases.map((test) => {
    expect(test.status).toBe("passed");
    return test.fullName;
  });
}

async function inventory(snapshot: SourceSnapshot, dir: string) {
  for (const file of snapshot.files.values()) expect(read(join(dir, file.path))).toBe(file.content);
  const { graph, routes, modelAccess } = await createExpressAnalyzer().analyze([
    ...snapshot.files.values(),
  ]);
  return {
    orderHandlers: routes
      .filter((r) => graph.entryReachable.has(r.file) && r.mountPrefix === "/orders")
      .map((r) => r.file),
    routes: routes
      .filter((r) => graph.entryReachable.has(r.file))
      .map((r) => r.method + " " + r.path)
      .sort(),
    cycles: graph.cycles.map((c) => c.edges),
    writes: modelAccess.filter((a) => a.kind === "write" && graph.entryReachable.has(a.file)),
  };
}

it("preserves Orders behavior in the actual fixture download", async () => {
  const root = mkdtempSync(join(tmpdir(), "toolbox-orders-"));
  const baseline = join(root, "original");
  const output = join(root, "repository");
  try {
    const source = loadFixtureSnapshot("controlled-example");
    for (const file of source.files.values()) {
      const target = join(baseline, file.path);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, file.content);
    }
    mkdirSync(join(root, "contract"));
    copyFileSync(join(fixture, "tests/routes.test.js"), join(root, "contract/routes.test.js"));
    install(baseline);
    const before = {
      ...(await inventory(source, baseline)),
      tests: passing(contracts(root, baseline)),
    };
    expect(before.cycles).toHaveLength(1);
    expect(before.cycles[0]?.map((edge) => edge.from).sort()).toEqual([
      "routes/orders.js",
      "routes/payments.js",
    ]);
    expect(before.routes).toHaveLength(10);

    const { zip, snapshot } = await downloadOrders();
    writeFileSync(join(root, "result.zip"), zip);
    execFileSync("unzip", ["-q", "result.zip"], { cwd: root });
    install(output);
    const after = {
      ...(await inventory(snapshot, output)),
      tests: passing(contracts(root, output)),
    };
    expect(after.tests).toEqual(before.tests);
    expect(after.routes).toEqual(before.routes);
    expect(after.cycles).toEqual([]);
    expect([...snapshot.files.keys()]).not.toContain("routes/orders.js");

    expect(after.orderHandlers).toEqual(Array(4).fill("src/modules/orders/orders.routes.js"));
    const owners = (inventory: typeof before) =>
      inventory.writes.map((w) => [w.modelName, w.methodName, w.file].join(":")).sort();
    expect(owners(after)).toEqual(
      owners(before).map((w) =>
        w.replace("routes/orders.js", "src/modules/orders/orders.repository.js"),
      ),
    );
    expect(after.writes.filter((w) => w.modelName === "Order")).toHaveLength(2);

    // Negative control: change only the disposable extraction, never the saved ZIP.
    const payments = join(output, "routes/payments.js");
    const original = read(payments);
    const broken = original.replace("amount: amount,\n    openOrderCount", "openOrderCount");
    expect(broken).not.toBe(original);
    writeFileSync(payments, broken);
    const negative = contracts(root, output);
    expect(negative.status).toBe(1);
    expect(
      negative.cases.some(
        (c) => c.status === "failed" && c.failureMessages.join("").includes("amount"),
      ),
    ).toBe(true);

    const paths = new Set([...source.files.keys(), ...snapshot.files.keys()]);
    const changed = [...paths].filter(
      (path) => source.files.get(path)?.content !== snapshot.files.get(path)?.content,
    );
    const evidence = {
      negativeControl: "missing payment.amount detected",
      suiteSha256: digest(read(join(root, "contract/routes.test.js"))),
      revision: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
      node: process.version,
      sha256: digest(zip),
      changed,
      before,
      after,
    };
    console.info(
      `Orders: ${after.tests.length} contracts passed on both apps, ${after.routes.length} routes preserved, ${before.cycles.length} → ${after.cycles.length} reachable cycles. Missing payment.amount detected.`,
    );
    mkdirSync("reports", { recursive: true });
    writeFileSync("reports/orders.json", JSON.stringify(evidence, null, 2) + "\n");
    writeFileSync("reports/orders.zip", zip);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

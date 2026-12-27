import { describe, expect, it } from "vitest";
import { assertNormalizedPath } from "@/core/paths";
import { createExpressAnalyzer } from "@/server/analysis/express-analyzer";
import { loadFixtureSnapshot } from "@/fixtures/load-fixture";
import { rankDomainCandidates } from "@/server/ranking/candidates";
import { planModernizationSequence, resolveConditionalStage } from "@/server/sequence/plan";
import { applyOperationsToSnapshot } from "@/server/snapshot/apply";
import { validateChangeSetStatic } from "./static";
import { generateDeterministicOperations } from "@/server/generation/deterministic";
import { loadDoubleFailureAiFixture } from "@/fixtures/load-fixture";

async function controlledCycleRepair() {
  const snapshot = loadFixtureSnapshot("controlled-example");
  const files = [...snapshot.files.values()];
  const analysis = await createExpressAnalyzer().analyze(files);
  const candidate = rankDomainCandidates(analysis).candidates.find((item) => item.id === "orders");
  if (!candidate) throw new Error("Orders candidate missing from controlled example");
  const controlledCandidate = candidate;
  const sequence = planModernizationSequence({ candidate: controlledCandidate, analysis, files });
  const moduleStage = sequence.requiredStages.find((stage) => stage.kind === "domain_module");
  if (!moduleStage) throw new Error("Domain Module stage missing");
  const moduleOperations = generateDeterministicOperations({
    stage: moduleStage,
    candidate: controlledCandidate,
    analysis,
    files,
  });
  const moduleApplied = applyOperationsToSnapshot(snapshot, moduleOperations);
  if (!moduleApplied.ok) throw new Error("Could not prepare controlled module snapshot");
  const moduleSnapshot = moduleApplied.snapshot;
  const resolved = resolveConditionalStage({
    candidate: controlledCandidate,
    analysis,
    files: [...moduleSnapshot.files.values()],
    sequence,
    entryPath: analysis.entryPath,
  });
  const stage = resolved.conditionalStage;
  if (!stage) throw new Error("Controlled example must retain its cycle repair stage");
  const cycleStage = stage;
  const operations = generateDeterministicOperations({
    stage: cycleStage,
    candidate: controlledCandidate,
    analysis,
    files: [...moduleSnapshot.files.values()],
  });

  function validate(operationsToValidate = operations) {
    const applied = applyOperationsToSnapshot(moduleSnapshot, operationsToValidate);
    if (!applied.ok) throw new Error("Could not apply controlled cycle repair operations");
    const candidateSnapshot = applied.snapshot;
    return validateChangeSetStatic({
      stage: cycleStage,
      operations: operationsToValidate,
      baseSnapshot: moduleSnapshot,
      candidateSnapshot,
      analysis,
      candidate: controlledCandidate,
    });
  }

  return { operations, validate };
}

describe("static validation", () => {
  it("accepts deterministic behaviour capture operations", async () => {
    const snapshot = loadFixtureSnapshot("controlled-example");
    const files = [...snapshot.files.values()];
    const analysis = await createExpressAnalyzer().analyze(files);
    const ranking = rankDomainCandidates(analysis);
    const candidate = ranking.candidates.find((c) => c.id === "orders") ?? ranking.candidates[0]!;
    const sequence = planModernizationSequence({ candidate, analysis, files });
    const stage = sequence.requiredStages[0];
    const operations = generateDeterministicOperations({
      stage,
      candidate,
      analysis,
      files,
    });
    const applied = applyOperationsToSnapshot(snapshot, operations);
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;

    const result = validateChangeSetStatic({
      stage,
      operations,
      baseSnapshot: snapshot,
      candidateSnapshot: applied.snapshot,
      analysis,
      candidate,
    });
    expect(result.passed).toBe(true);
    expect(result.checks.some((c) => c.outcome === "not_executed")).toBe(true);
  });

  it("resolves relative requires of existing JSON files", async () => {
    const source = loadFixtureSnapshot("controlled-example");
    const withJson = applyOperationsToSnapshot(source, [
      {
        type: "create",
        path: assertNormalizedPath("tests/mock-data/order.json"),
        content: '{ "userId": "u1", "total": 5 }\n',
      },
    ]);
    if (!withJson.ok) throw new Error("Could not add JSON fixture");
    const snapshot = withJson.snapshot;
    const files = [...snapshot.files.values()];
    const analysis = await createExpressAnalyzer().analyze(files);
    const candidate = rankDomainCandidates(analysis).candidates.find((c) => c.id === "orders")!;
    const stage = planModernizationSequence({ candidate, analysis, files }).requiredStages[0];
    const operations = generateDeterministicOperations({ stage, candidate, analysis, files }).map(
      (op) =>
        op.type === "create"
          ? { ...op, content: `const order = require("./mock-data/order.json");\n${op.content}` }
          : op,
    );
    const applied = applyOperationsToSnapshot(snapshot, operations);
    if (!applied.ok) throw new Error("Could not apply behaviour capture");
    const result = validateChangeSetStatic({
      stage,
      operations,
      baseSnapshot: snapshot,
      candidateSnapshot: applied.snapshot,
      analysis,
      candidate,
    });
    expect(result.checks.find((c) => c.id === "resolve-requires")?.outcome).toBe("passed");
    expect(result.passed).toBe(true);
  });

  it("accepts the controlled composition-root factory repair", async () => {
    const { validate } = await controlledCycleRepair();
    const result = validate();

    expect(result.passed).toBe(true);
    expect(result.checks).toContainEqual({
      id: "factory-injection",
      kind: "static",
      title: "Public module factory has the supported injection shape",
      outcome: "passed",
      detail: "factory:createOrdersModule; dependency:paymentsApi",
    });
    expect(result.checks).toContainEqual({
      id: "composition-root-injection",
      kind: "static",
      title: "Recognized composition root supplies the factory dependency",
      outcome: "passed",
      detail: "root:app.js; paymentsApi:routes/payments.js",
    });
    expect(result.checks).toContainEqual({
      id: "cycle-absent",
      kind: "static",
      title: "Original entry-reachable circular dependency must be removed",
      outcome: "passed",
      detail: "entry_reachable_cycle_absent",
    });
  });

  it.each([
    {
      name: "lookalike public factory export",
      path: "src/modules/orders/index.js",
      replace: (content: string) =>
        content.replace(
          "  createOrdersModule,\n  // read-only facade",
          "  createOrdersModule: function lookalikeFactory() { return {}; },\n  // read-only facade",
        ),
      error: "factory_not_public_export",
    },
    {
      name: "factory property export overwritten by later module exports",
      path: "src/modules/orders/index.js",
      replace: (content: string) =>
        content
          .replace(
            "module.exports = {",
            "module.exports.createOrdersModule = createOrdersModule;\nmodule.exports = {",
          )
          .replace("  createOrdersModule,\n", ""),
      error: "factory_not_public_export",
    },
    {
      name: "factory property reassigned after valid public export",
      path: "src/modules/orders/index.js",
      replace: (content: string) => `${content}\nmodule.exports.createOrdersModule = null;\n`,
      error: "factory_not_public_export",
    },
    {
      name: "wrong composition-root factory argument",
      path: "app.js",
      replace: (content: string) =>
        content.replace("{ paymentsApi: paymentsRouter }", "{ paymentsApi: ordersModule }"),
      error: "wrong_composition_root_factory_argument",
    },
    {
      name: "omitted composition-root factory injection",
      path: "app.js",
      replace: (content: string) =>
        content.replace("\nordersModule.createOrdersModule({ paymentsApi: paymentsRouter });", ""),
      error: "missing_composition_root_factory_call",
    },
    {
      name: "unused injected dependency",
      path: "src/modules/orders/index.js",
      replace: (content: string) =>
        content
          .replace(
            '  if (!paymentsApi || typeof paymentsApi.summarizeForOrder !== "function") {\n    throw new Error("paymentsApi is required by the Orders module");\n  }\n',
            "",
          )
          .replace("paymentsApi: paymentsApi,", "paymentsApi: null,"),
      error: "unused_injected_dependency",
    },
    {
      name: "no-op injected dependency reference",
      path: "src/modules/orders/index.js",
      replace: (content: string) =>
        content
          .replace(
            '  if (!paymentsApi || typeof paymentsApi.summarizeForOrder !== "function") {\n    throw new Error("paymentsApi is required by the Orders module");\n  }\n',
            "  void paymentsApi;\n",
          )
          .replace("paymentsApi: paymentsApi,", "paymentsApi: null,"),
      error: "unused_injected_dependency",
    },
    {
      name: "standalone injected dependency expression",
      path: "src/modules/orders/index.js",
      replace: (content: string) =>
        content
          .replace(
            '  if (!paymentsApi || typeof paymentsApi.summarizeForOrder !== "function") {\n    throw new Error("paymentsApi is required by the Orders module");\n  }\n',
            "  paymentsApi;\n",
          )
          .replace("paymentsApi: paymentsApi,", "paymentsApi: null,"),
      error: "unused_injected_dependency",
    },
    {
      name: "guard-only injected dependency reference",
      path: "src/modules/orders/index.js",
      replace: (content: string) =>
        content.replace("paymentsApi: paymentsApi,", "paymentsApi: null,"),
      error: "unused_injected_dependency",
    },
    {
      name: "standalone dependency invocation without result wiring",
      path: "src/modules/orders/index.js",
      replace: (content: string) =>
        content
          .replace(
            '  if (!paymentsApi || typeof paymentsApi.summarizeForOrder !== "function") {\n    throw new Error("paymentsApi is required by the Orders module");\n  }\n',
            "  paymentsApi.summarizeForOrder();\n",
          )
          .replace("paymentsApi: paymentsApi,", "paymentsApi: null,"),
      error: "unused_injected_dependency",
    },
  ])("rejects $name with an exact static error", async ({ path, replace, error }) => {
    const { operations, validate } = await controlledCycleRepair();
    const altered = operations.map((operation) =>
      operation.type === "update" && operation.path === path
        ? { ...operation, content: replace(operation.content) }
        : operation,
    );
    const result = validate(altered);

    expect(result.passed).toBe(false);
    expect(result.structuredErrors).toContain(error);
    expect(result.checks.find((check) => check.outcome === "failed")?.detail).toContain(error);
  });

  it("accepts a dependency invocation whose result is wired into the returned facade", async () => {
    const { operations, validate } = await controlledCycleRepair();
    const altered = operations.map((operation) =>
      operation.type === "update" && operation.path === "src/modules/orders/index.js"
        ? {
            ...operation,
            content: operation.content.replace(
              "paymentsApi: paymentsApi,",
              "paymentSummary: paymentsApi.summarizeForOrder(),",
            ),
          }
        : operation,
    );

    const result = validate(altered);

    expect(result.passed).toBe(true);
    expect(result.structuredErrors).not.toContain("unused_injected_dependency");
  });

  it("rejects a repair when the original cycle remains entry-reachable", async () => {
    const { operations, validate } = await controlledCycleRepair();
    const result = validate(
      operations.filter((operation) => operation.path !== "routes/payments.js"),
    );

    expect(result.passed).toBe(false);
    expect(result.structuredErrors).toContain("cycle_still_present");
    expect(result.checks).toContainEqual({
      id: "cycle-absent",
      kind: "static",
      title: "Original entry-reachable circular dependency must be removed",
      outcome: "failed",
      detail: "entry_reachable_cycle:routes/orders.js→routes/payments.js",
    });
  });

  it("rejects cleanup that disconnects a public router even when its file survives", async () => {
    const baseSnapshot = loadFixtureSnapshot("controlled-example");
    const files = [...baseSnapshot.files.values()];
    const analysis = await createExpressAnalyzer().analyze(files);
    const candidate = rankDomainCandidates(analysis).candidates.find((c) => c.id === "orders")!;
    const stage = planModernizationSequence({ candidate, analysis, files }).requiredStages[2];
    const entry = baseSnapshot.files.get(analysis.entryPath)!;
    const operations = [
      {
        type: "update" as const,
        path: entry.path,
        content: entry.content
          .replace('const usersRouter = require("./routes/users");', "")
          .replace('app.use("/users", usersRouter);', ""),
      },
    ];
    const applied = applyOperationsToSnapshot(baseSnapshot, operations);
    if (!applied.ok) throw new Error("Could not prepare disconnected router");
    const result = validateChangeSetStatic({
      stage,
      operations,
      baseSnapshot,
      candidateSnapshot: applied.snapshot,
      analysis,
      candidate,
    });
    expect(result.structuredErrors).toContain("route_table_fingerprint_mismatch");
  });

  it("rejects cleanup that adds a public route", async () => {
    const baseSnapshot = loadFixtureSnapshot("controlled-example");
    const files = [...baseSnapshot.files.values()];
    const analysis = await createExpressAnalyzer().analyze(files);
    const candidate = rankDomainCandidates(analysis).candidates.find((c) => c.id === "orders")!;
    const stage = planModernizationSequence({ candidate, analysis, files }).requiredStages[2];
    const users = baseSnapshot.files.get(assertNormalizedPath("routes/users.js"))!;
    const operations = [
      {
        type: "update" as const,
        path: users.path,
        content: users.content.replace(
          "module.exports = router;",
          'router.get("/extra", (_req, res) => res.json({}));\nmodule.exports = router;',
        ),
      },
    ];
    expect(operations[0]!.content).not.toBe(users.content);
    const applied = applyOperationsToSnapshot(baseSnapshot, operations);
    if (!applied.ok) throw new Error("Could not prepare added route");
    const result = validateChangeSetStatic({
      stage,
      operations,
      baseSnapshot,
      candidateSnapshot: applied.snapshot,
      analysis,
      candidate,
    });
    const check = result.checks.find((c) => c.id === "preserve-routes");
    expect(check?.outcome).toBe("failed");
    expect(check?.detail).toBe("added:get /users/extra");
  });

  it("rejects cleanup whose module facade bypasses the module layers", async () => {
    const baseSnapshot = loadFixtureSnapshot("controlled-example");
    const files = [...baseSnapshot.files.values()];
    const analysis = await createExpressAnalyzer().analyze(files);
    const candidate = rankDomainCandidates(analysis).candidates.find((c) => c.id === "orders")!;
    const stage = planModernizationSequence({ candidate, analysis, files }).requiredStages[2];
    const index = "src/modules/orders/index.js";
    const withFacade = applyOperationsToSnapshot(baseSnapshot, [
      {
        type: "create",
        path: assertNormalizedPath(index),
        content: 'module.exports = { router: require("../../../routes/orders") };\n',
      },
      ...["routes", "controller", "service", "repository", "model"].map((layer) => ({
        type: "create" as const,
        path: assertNormalizedPath(`src/modules/orders/orders.${layer}.js`),
        content: "module.exports = {};\n",
      })),
    ]);
    if (!withFacade.ok) throw new Error("Could not prepare facade");
    const moduleSnapshot = withFacade.snapshot;
    const entry = moduleSnapshot.files.get(analysis.entryPath)!;
    const operations = [
      {
        type: "update" as const,
        path: entry.path,
        content: entry.content.replace(
          'require("./routes/orders")',
          'require("./src/modules/orders").router',
        ),
      },
    ];
    expect(operations[0]!.content).not.toBe(entry.content);
    const applied = applyOperationsToSnapshot(moduleSnapshot, operations);
    if (!applied.ok) throw new Error("Could not apply facade rewiring");
    const result = validateChangeSetStatic({
      stage,
      operations,
      baseSnapshot: moduleSnapshot,
      candidateSnapshot: applied.snapshot,
      analysis,
      candidate,
    });
    expect(result.passed).toBe(false);
    expect(result.checks.find((c) => c.id === "module-wired")?.outcome).toBe("failed");
    expect(result.structuredErrors).toContain(
      "module_layer_unreachable:src/modules/orders/orders.service.js",
    );
  });

  it("rejects cleanup when an earlier stage added a public route", async () => {
    const source = loadFixtureSnapshot("controlled-example");
    const files = [...source.files.values()];
    const analysis = await createExpressAnalyzer().analyze(files);
    const candidate = rankDomainCandidates(analysis).candidates.find((c) => c.id === "orders")!;
    const stage = planModernizationSequence({ candidate, analysis, files }).requiredStages[2];
    const users = source.files.get(assertNormalizedPath("routes/users.js"))!;
    // Simulates a route the domain_module stage slipped in, now part of cleanup's base.
    const earlier = applyOperationsToSnapshot(source, [
      {
        type: "update",
        path: users.path,
        content: users.content.replace(
          "module.exports = router;",
          'router.get("/users/:id", (_req, res) => res.json({}));\nmodule.exports = router;',
        ),
      },
    ]);
    if (!earlier.ok) throw new Error("Could not prepare earlier stage");
    const baseSnapshot = earlier.snapshot;
    const entry = baseSnapshot.files.get(analysis.entryPath)!;
    const operations = [
      { type: "update" as const, path: entry.path, content: `${entry.content}\n// cleanup\n` },
    ];
    const applied = applyOperationsToSnapshot(baseSnapshot, operations);
    if (!applied.ok) throw new Error("Could not apply cleanup");
    const result = validateChangeSetStatic({
      stage,
      operations,
      baseSnapshot,
      candidateSnapshot: applied.snapshot,
      analysis,
      candidate,
    });
    const check = result.checks.find((c) => c.id === "preserve-routes");
    expect(check?.outcome).toBe("failed");
    expect(check?.detail).toBe("added:get /users/users/:id");
  });

  it("rejects a domain module whose router skips the module layers", async () => {
    const snapshot = loadFixtureSnapshot("controlled-example");
    const files = [...snapshot.files.values()];
    const analysis = await createExpressAnalyzer().analyze(files);
    const candidate = rankDomainCandidates(analysis).candidates.find((c) => c.id === "orders")!;
    const stage = planModernizationSequence({ candidate, analysis, files }).requiredStages.find(
      (s) => s.kind === "domain_module",
    )!;
    const generated = generateDeterministicOperations({ stage, candidate, analysis, files });
    const valid = applyOperationsToSnapshot(snapshot, generated);
    if (!valid.ok) throw new Error("Could not apply generated module");
    const validate = (operations: typeof generated, candidateSnapshot: typeof snapshot) =>
      validateChangeSetStatic({
        stage,
        operations,
        baseSnapshot: snapshot,
        candidateSnapshot,
        analysis,
        candidate,
      });
    expect(
      validate(generated, valid.snapshot).checks.find((c) => c.id === "module-wired"),
    ).toMatchObject({
      outcome: "passed",
    });

    // index.js still requires service, repository and model, but the router bypasses them.
    const bypass = generated.map((op) =>
      op.type === "create" && op.path.endsWith("orders.routes.js")
        ? {
            ...op,
            content: op.content.replace(
              'require("./orders.controller")',
              "{ list: (_q, r) => r.json({}), get: (_q, r) => r.json({}), create: (_q, r) => r.json({}), cancel: (_q, r) => r.json({}) }",
            ),
          }
        : op,
    );
    expect(bypass).not.toEqual(generated);
    const applied = applyOperationsToSnapshot(snapshot, bypass);
    if (!applied.ok) throw new Error("Could not apply bypass");
    const result = validate(bypass, applied.snapshot);
    expect(result.passed).toBe(false);
    expect(result.checks.find((c) => c.id === "module-wired")?.detail).toBe(
      "unreachable:src/modules/orders/orders.controller.js,src/modules/orders/orders.service.js,src/modules/orders/orders.repository.js,src/modules/orders/orders.model.js",
    );

    // Reaching the layers only through index.js does not count either.
    const viaIndex = bypass.map((op) =>
      op.type === "create" && op.path.endsWith("orders.routes.js")
        ? { ...op, content: `require("./index");\n${op.content}` }
        : op,
    );
    const indexed = applyOperationsToSnapshot(snapshot, viaIndex);
    if (!indexed.ok) throw new Error("Could not apply index bypass");
    expect(
      validate(viaIndex, indexed.snapshot).checks.find((c) => c.id === "module-wired"),
    ).toMatchObject({
      outcome: "failed",
    });
  });

  it("rejects double-failure fixture attempt 1 operations", async () => {
    const snapshot = loadFixtureSnapshot("controlled-example");
    const files = [...snapshot.files.values()];
    const analysis = await createExpressAnalyzer().analyze(files);
    const ranking = rankDomainCandidates(analysis);
    const candidate = ranking.candidates.find((c) => c.id === "orders") ?? ranking.candidates[0]!;
    const sequence = planModernizationSequence({ candidate, analysis, files });
    const stage = sequence.requiredStages[0];
    const fixture = loadDoubleFailureAiFixture();
    const ops = fixture.attempts[0]!.operations.map((op) => {
      if (op.type === "delete") {
        return { type: "delete" as const, path: assertNormalizedPath(op.path) };
      }
      // paths like ../outside-repo.js fail normalize — keep raw for apply failure path
      try {
        return {
          type: op.type as "create" | "update",
          path: assertNormalizedPath(op.path),
          content: (op as { content: string }).content,
        };
      } catch {
        return op as typeof op & { content?: string };
      }
    });

    // Validate using operations as-is through envelope (path normalize inside)
    const applied = applyOperationsToSnapshot(
      snapshot,
      // only ops with valid paths for apply
      ops.filter((o) => {
        try {
          assertNormalizedPath(o.path);
          return true;
        } catch {
          return false;
        }
      }) as never,
    );

    const result = validateChangeSetStatic({
      stage,
      operations: fixture.attempts[0]!.operations as never,
      baseSnapshot: snapshot,
      candidateSnapshot: applied.ok ? applied.snapshot : snapshot,
      analysis,
      candidate,
    });
    expect(result.passed).toBe(false);
    expect(
      result.structuredErrors.some(
        (e) =>
          e.includes("disallowed_manifest") ||
          e.includes("javascript_parse") ||
          e.includes("outside") ||
          e.includes("behavior"),
      ),
    ).toBe(true);
  });
});

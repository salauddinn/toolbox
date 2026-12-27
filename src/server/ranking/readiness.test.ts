import { describe, expect, it } from "vitest";
import { loadFixtureSnapshot } from "@/fixtures/load-fixture";
import { ExpressAnalyzer } from "@/server/analysis/express-analyzer";
import { assertNormalizedPath } from "@/core/paths";
import type { RepositoryFile } from "@/core/repository";
import { rankDomainCandidates } from "./candidates";
import {
  evaluateAllCandidateReadiness,
  evaluateCandidateReadiness,
  isAssessmentOnly,
} from "./readiness";

describe("ranking and readiness", () => {
  it("ranks Orders among candidates for the controlled example", async () => {
    const snapshot = loadFixtureSnapshot("controlled-example");
    const analysis = await new ExpressAnalyzer().analyze([...snapshot.files.values()]);
    const ranking = rankDomainCandidates(analysis);
    expect(ranking.candidates.length).toBeGreaterThan(0);
    expect(ranking.candidates.length).toBeLessThanOrEqual(3);
    expect(ranking.safestTechnicalCandidateId).toBeTruthy();
    const names = ranking.candidates.map((c) => c.name.toLowerCase());
    expect(names.some((n) => n.includes("order"))).toBe(true);
  });

  it("marks controlled-example Orders ready when harness and ownership hold", async () => {
    const snapshot = loadFixtureSnapshot("controlled-example");
    const files = [...snapshot.files.values()];
    const analysis = await new ExpressAnalyzer().analyze(files);
    const ranking = rankDomainCandidates(analysis);
    const readiness = evaluateAllCandidateReadiness(ranking.candidates, analysis, files);
    expect(isAssessmentOnly(readiness)).toBe(false);

    const orders = ranking.candidates.find((c) => c.id.includes("order") || c.name === "Orders");
    expect(orders).toBeTruthy();
    if (!orders) return;
    const result = evaluateCandidateReadiness(orders, analysis, files);
    expect(result.ready).toBe(true);
  });

  it("fails only the relevant candidate for unsupported conventional syntax with exact evidence", async () => {
    const snapshot = loadFixtureSnapshot("unsupported-syntax");
    const files = [...snapshot.files.values()];
    const analyzer = new ExpressAnalyzer();

    // Unsupported conventional shapes remain eligible for assessment; readiness blocks generation.
    expect(analyzer.supports(files).eligible).toBe(true);
    const analysis = await analyzer.analyze(files);
    const ranking = rankDomainCandidates(analysis);
    const orders = ranking.candidates.find((candidate) => candidate.id === "order");
    const users = ranking.candidates.find((candidate) => candidate.id === "user");
    expect(orders).toBeTruthy();
    expect(users).toBeTruthy();
    if (!orders || !users) return;

    const allReadiness = evaluateAllCandidateReadiness(ranking.candidates, analysis, files);
    const readiness = allReadiness.get(orders.id);
    const unrelatedReadiness = allReadiness.get(users.id);
    expect(readiness?.ready).toBe(false);
    expect(unrelatedReadiness?.ready).toBe(true);
    if (!readiness || readiness.ready) return;

    const syntaxRule = readiness.failedRules.find(
      (rule) => rule.ruleId === "READINESS_SUPPORTED_TRANSFORMATION_SYNTAX",
    );
    expect(syntaxRule).toMatchObject({
      passed: false,
      summary: "Candidate contains unsupported route, mount, handler, model, or CRUD syntax",
    });
    expect(syntaxRule?.evidence).toEqual([
      {
        ruleId: "READINESS_UNSUPPORTED_MOUNT_NON_LITERAL_PREFIX",
        message: "Unsupported mount syntax: computed_or_non_literal_mount_prefix",
        severity: "critical",
        file: "app.js",
        line: 6,
        snippet: "app.use(ordersPrefix, ordersRouter);",
      },
      {
        ruleId: "READINESS_UNSUPPORTED_MOUNT_DIRECT_REQUIRE_TARGET",
        message: "Unsupported mount syntax: direct_require_mount_target",
        severity: "critical",
        file: "app.js",
        line: 10,
        snippet: 'app.use("/orders-direct", require("./routes/orders"));',
      },
      {
        ruleId: "READINESS_UNSUPPORTED_MOUNT_MIDDLEWARE_BEFORE_ROUTER",
        message: "Unsupported mount syntax: middleware_before_router_mount",
        severity: "critical",
        file: "app.js",
        line: 11,
        snippet: 'app.use("/orders-secured", auth, ordersRouter);',
      },
      {
        ruleId: "READINESS_UNSUPPORTED_MODEL_NON_LITERAL_NAME",
        message: "Unsupported model syntax: non_literal_model_name",
        severity: "critical",
        file: "models/Order.js",
        line: 6,
        snippet: "const Order = mongoose.model(modelName, orderSchema);",
      },
      {
        ruleId: "READINESS_UNSUPPORTED_ROUTE_NON_LITERAL_PATH",
        message: "Unsupported route syntax: computed_or_non_literal_route_path",
        severity: "critical",
        file: "routes/orders.js",
        line: 12,
        snippet: "router.get(dynamicPath, function dynamic(_req, res) {",
      },
      {
        ruleId: "READINESS_UNSUPPORTED_HANDLER_SHAPE",
        message: "Unsupported handler syntax: unsupported_handler_shape",
        severity: "critical",
        file: "routes/orders.js",
        line: 15,
        snippet: 'router.get("/unsupported-handler", handlers[0]);',
      },
      {
        ruleId: "READINESS_UNSUPPORTED_CRUD_METHOD",
        message: "Unsupported crud syntax: unsupported_crud_method",
        severity: "critical",
        file: "routes/orders.js",
        line: 21,
        snippet: "  await Order.bulkWrite([]);",
      },
    ]);
  });

  it("assessment-only for no-ready-candidate fixture", async () => {
    const snapshot = loadFixtureSnapshot("no-ready-candidate");
    const files = [...snapshot.files.values()];
    const analysis = await new ExpressAnalyzer().analyze(files);
    const ranking = rankDomainCandidates(analysis);
    const readiness = evaluateAllCandidateReadiness(ranking.candidates, analysis, files);
    expect(isAssessmentOnly(readiness)).toBe(true);
    for (const value of readiness.values()) {
      expect(value.ready).toBe(false);
      if (!value.ready) {
        expect(value.failedRules.some((r) => r.ruleId === "READINESS_EXISTING_TEST_HARNESS")).toBe(
          true,
        );
      }
    }
  });

  it("groups plural route mounts with their singular model, keeps imported readers and ignores foreign reads", async () => {
    // Shape found in JAlexShulha/test-driven-development-unit-integration@deec670.
    const file = (path: string, content: string): RepositoryFile => ({
      path: assertNormalizedPath(path),
      content,
      sizeBytes: Buffer.byteLength(content),
    });
    const files = [
      file(
        "package.json",
        JSON.stringify({
          main: "server.js",
          scripts: { test: "jest" },
          dependencies: { express: "^4.18.0", mongoose: "^7.0.0" },
          devDependencies: { jest: "^29.0.0", supertest: "^6.0.0" },
        }),
      ),
      file("server.js", 'const app = require("./app");\napp.listen(3000);\n'),
      file(
        "app.js",
        [
          'const express = require("express");',
          'const todoRoutes = require("./routes/todo.routes");',
          'const statsRoutes = require("./routes/stats.routes");',
          "const app = express();",
          'app.use("/todos", todoRoutes);',
          'app.use("/stats", statsRoutes);',
          "module.exports = app;",
          "",
        ].join("\n"),
      ),
      file(
        "routes/todo.routes.js",
        [
          'const express = require("express");',
          'const todoController = require("../controllers/todo.controller");',
          'const todoQueries = require("../services/todo.queries");',
          "const router = express.Router();",
          'router.get("/count", todoQueries.count);',
          'router.post("/", todoController.createTodo);',
          'router.get("/", todoController.getTodos);',
          "module.exports = router;",
          "",
        ].join("\n"),
      ),
      file(
        "routes/stats.routes.js",
        [
          'const express = require("express");',
          'const TodoModel = require("../model/todo.model");',
          "const router = express.Router();",
          'router.get("/", async (req, res) => {',
          "  res.json({ todos: await TodoModel.countDocuments({}) });",
          "});",
          "module.exports = router;",
          "",
        ].join("\n"),
      ),
      file(
        "services/todo.queries.js",
        [
          'const TodoModel = require("../model/todo.model");',
          "exports.count = async (req, res) => {",
          "  res.json({ count: await TodoModel.countDocuments({}) });",
          "};",
          "",
        ].join("\n"),
      ),
      file(
        "services/todo.search.js",
        [
          'const TodoModel = require("../model/todo.model");',
          "exports.run = async (req, res) => res.json(await TodoModel.find({ done: false }));",
          "",
        ].join("\n"),
      ),
      file(
        "controllers/todo.controller.js",
        [
          'const TodoModel = require("../model/todo.model");',
          'const search = require("../services/todo.search");',
          "exports.search = search.run;",
          "exports.createTodo = async (req, res) => {",
          "  res.status(201).json(await TodoModel.create(req.body));",
          "};",
          "exports.getTodos = async (req, res) => {",
          "  res.status(200).json(await TodoModel.find({}));",
          "};",
          "",
        ].join("\n"),
      ),
      file(
        "model/todo.model.js",
        [
          'const mongoose = require("mongoose");',
          "const TodoSchema = new mongoose.Schema({ title: String, done: Boolean });",
          'const TodoModel = mongoose.model("Todo", TodoSchema);',
          "module.exports = TodoModel;",
          "",
        ].join("\n"),
      ),
      file("tests/todo.test.js", 'const request = require("supertest");\n'),
    ];
    const analysis = await new ExpressAnalyzer().analyze(files);
    const ranking = rankDomainCandidates(analysis);
    const matches = ranking.candidates.filter((c) => c.name.toLowerCase().startsWith("todo"));
    expect(matches).toHaveLength(1);
    const todos = matches[0];
    expect(todos?.primaryModel?.modelName).toBe("Todo");
    expect(todos?.files).toEqual([
      "controllers/todo.controller.js",
      "model/todo.model.js",
      "routes/todo.routes.js",
      "services/todo.queries.js",
      "services/todo.search.js",
    ]);
    if (!todos) return;
    expect(evaluateCandidateReadiness(todos, analysis, files).ready).toBe(true);
  });

  it.each([
    ["movies", "Movie"],
    ["addresses", "Address"],
    ["statuses", "Status"],
    ["boxes", "Box"],
    ["categories", "Category"],
  ])("groups /%s routes with the %s model", async (mount, modelName) => {
    const file = (path: string, content: string): RepositoryFile => ({
      path: assertNormalizedPath(path),
      content,
      sizeBytes: Buffer.byteLength(content),
    });
    const analysis = await new ExpressAnalyzer().analyze([
      file(
        "package.json",
        JSON.stringify({ main: "app.js", dependencies: { express: "4", mongoose: "7" } }),
      ),
      file(
        "app.js",
        `const express = require("express");\nconst r = require("./routes/r");\nconst app = express();\napp.use("/${mount}", r);\nmodule.exports = app;\n`,
      ),
      file(
        "routes/r.js",
        [
          'const express = require("express");',
          'const M = require("../models/m");',
          "const router = express.Router();",
          'router.post("/", async (req, res) => res.json(await M.create(req.body)));',
          "module.exports = router;",
          "",
        ].join("\n"),
      ),
      file(
        "models/m.js",
        `const mongoose = require("mongoose");\nconst M = mongoose.model("${modelName}", new mongoose.Schema({ a: String }));\nmodule.exports = M;\n`,
      ),
    ]);
    const candidates = rankDomainCandidates(analysis).candidates;
    expect(candidates).toHaveLength(1);
    expect(candidates[0]?.primaryModel?.modelName).toBe(modelName);
    expect(candidates[0]?.routes).toHaveLength(1);
  });

  it("is reproducible for the same snapshot", async () => {
    const snapshot = loadFixtureSnapshot("controlled-example");
    const files = [...snapshot.files.values()];
    const analyzer = new ExpressAnalyzer();
    const a = await analyzer.analyze(files);
    const b = await analyzer.analyze(files);
    const ra = rankDomainCandidates(a);
    const rb = rankDomainCandidates(b);
    expect(ra.candidates.map((c) => c.id)).toEqual(rb.candidates.map((c) => c.id));
    expect(ra.candidates.map((c) => c.technicalScore)).toEqual(
      rb.candidates.map((c) => c.technicalScore),
    );
  });
});

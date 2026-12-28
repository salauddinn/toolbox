// Verify published claims offline. Never load or execute code from the external repositories.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";

const read = (path) => readFileSync(path, "utf8");
const json = (path) => JSON.parse(read(path));
const digest = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");

test("the fresh Orders comparison matches the published contract and inventory", () => {
  const fresh = json("reports/orders.json");
  assert.equal(digest("reports/orders.zip"), fresh.sha256);
  const recorded = json("docs/orders/verification.json");
  for (const key of ["before", "after", "suiteSha256", "negativeControl"]) {
    assert.deepEqual(fresh[key], recorded[key], key);
  }
  assert.deepEqual(fresh.changed.sort(), recorded.changed.sort());
});

test("all six independent outcomes include a pinned revision and a result or blocker", () => {
  const rows = json("docs/external/results.json");
  assert.equal(new Set(rows.map((row) => row.repository)).size, 6);
  assert.deepEqual(rows.map((row) => row.phase).sort(), [
    "assessed",
    "eligibility_failed",
    "eligibility_failed",
    "not_ready",
    "not_ready",
    "safety_failed",
  ]);
  const doc = read("docs/external/README.md");
  for (const row of rows) {
    assert.match(row.sha, /^[a-f0-9]{40}$/);
    assert.ok(doc.includes(`https://github.com/${row.repository}/tree/${row.sha}`), row.repository);
    if (row.phase === "not_ready") {
      assert.ok(
        row.candidates.length && row.candidates.every((c) => !c.ready && c.blockers.length),
        row.repository,
      );
    } else if (row.phase !== "assessed") assert.ok(row.reasons.length, row.repository);
  }
});

test("the Todo integration results cover exactly the three published transformations", () => {
  const todo = json("docs/external/results.json").find((row) => row.phase === "assessed");
  const runtime = json("docs/external/todo-runtime.json");
  assert.equal(runtime.revision, todo.sha);
  assert.equal(runtime.source, `https://github.com/${todo.repository}.git`);
  assert.equal(runtime.lockSha256, digest("tests/todo-runtime/package-lock.json"));
  assert.equal(runtime.persistenceSha256, digest("tests/todo-runtime/persistence.cjs"));
  const dir = "docs/external/runs";
  const runs = readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort();
  assert.equal(runs.length, 3);
  assert.deepEqual(
    runtime.results.map((row) => row.version),
    ["baseline", "patch1", "patch2", "patch3"],
  );
  for (const row of runtime.results) {
    assert.equal(row.passed["todo.controller.int.test.js"], 9);
    assert.equal(row.passed["persistence.test.js"], 2);
  }
  for (const [i, file] of runs.entries()) {
    const run = json(resolve(dir, file));
    assert.equal(run.sha, todo.sha);
    assert.equal(run.repository, todo.repository);
    assert.equal(run.candidate, todo.candidates.find((c) => c.ready).name);
    assert.equal(run.outcome, "completed");
    assert.deepEqual(
      run.stages.map((s) => s.stage),
      todo.plan,
    );
    assert.ok(run.stages.every((s) => s.outcome === "passed"));
    assert.equal(
      runtime.results[i + 1].patchSha256,
      digest(resolve(dir, file.replace(/\.json$/, ".patch"))),
    );
  }
});

test("release documentation links resolve within the checkout", () => {
  for (const file of [
    "README.md",
    "docs/orders/README.md",
    "docs/external/README.md",
    "docs/release/README.md",
    "docs/superpowers/specs/2026-12-27-flagship-express-refactor-design.md",
  ]) {
    for (const [, link] of read(file).matchAll(/\]\(([^)]+)\)/g)) {
      if (/^https?:/.test(link)) continue;
      const [path, fragment] = link.split("#");
      const target = path ? resolve(dirname(file), path) : file;
      assert.ok(existsSync(target), `${file} → ${link}`);
      if (fragment) {
        const headings = [...read(target).matchAll(/^#+ (.+)$/gm)].map(([, title]) =>
          title
            .toLowerCase()
            .replace(/[^\w -]/g, "")
            .replaceAll(" ", "-"),
        );
        assert.ok(headings.includes(fragment), link);
      }
    }
  }
});

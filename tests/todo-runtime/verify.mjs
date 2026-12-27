// Opt-in only. Never run this as part of the web service or on arbitrary inputs.
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";

const source = "https://github.com/JAlexShulha/test-driven-development-unit-integration.git";
const revision = "deec6701e934166b8c46354cf4955cb8cd36220b";
const reviewed = [
  ["02-47-45-813", "242d9bf46551a09f36a5e33953534f5433df12585a9ecb0c2a9ee2cb5177656a"],
  ["02-48-59-227", "e983dfe033557daee1769222f1b5307694fcc6f2983cae347d2a9db6dd224fc8"],
  ["02-50-28-787", "9d25bd6a1e58353baa1a238cd97d0862788b16768745753c5714039cf9e42852"],
];
const here = import.meta.dirname;
const hash = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
const patches = reviewed.map(([time, digest]) => {
  const file = resolve(
    "docs/external/runs",
    `JAlexShulha__test-driven-development-unit-integration-2026-12-27T${time}Z.patch`,
  );
  assert.equal(hash(file), digest, `Unreviewed patch: ${file}`);
  return file;
});

assert.equal(process.platform, "darwin", "This local runner requires macOS sandbox-exec.");

const root = realpathSync(mkdtempSync("/tmp/toolbox-todo-"));
const scratch = join(root, "scratch");
const profile = `(version 1)
(allow default)
(deny file-read-data (subpath "/Users"))
(deny file-write* network* process-exec)
(allow process-exec (literal (param "NODE")))
(allow file-read* (literal (param "NODE")))
(allow file-write* (subpath (param "TMP")) (literal "/dev/null"))
(allow network-outbound (remote ip "localhost:*"))
(allow network-bind network-inbound (local ip "localhost:*"))`;

// Never reuse a running database. On Apple Silicon the reviewed archive is temporary.
function mongoBinary() {
  if (process.env.MONGOD) return resolve(process.env.MONGOD);
  if (process.arch !== "arm64") return "mongod";
  const archive = join(root, "mongodb.tgz");
  const url = "https://fastdl.mongodb.org/osx/mongodb-macos-arm64-7.0.26.tgz";
  console.log("Downloading MongoDB 7.0.26 into the temporary test directory");
  execFileSync("/usr/bin/curl", ["-qfsS", "--max-time", "120", "-o", archive, url]);
  assert.equal(
    hash(archive),
    "464198368778f7ffe725965fd569be76b3b9cec4ebee060949df7e0d1ec3b045",
    "MongoDB archive checksum mismatch",
  );
  execFileSync(
    "tar",
    ["-xzf", archive, "--strip-components", "2", "mongodb-macos-aarch64-7.0.26/bin/mongod"],
    { cwd: root },
  );
  return join(root, "mongod");
}

async function startDatabase(child) {
  const lines = createInterface({ input: child.stdout });
  const timer = setTimeout(() => child.kill(), 20000);
  try {
    for await (const line of lines) {
      const log = JSON.parse(line);
      if (log.msg === "Waiting for connections") {
        assert.ok(Number.isInteger(log.attr.port) && log.attr.port > 0);
        return log.attr.port;
      }
    }
    throw new Error("Local MongoDB failed to start");
  } finally {
    clearTimeout(timer);
    child.stdout.resume();
  }
}

function jest(app, port, label, ...args) {
  const result = spawnSync(
    "/usr/bin/sandbox-exec",
    [
      "-D",
      "NODE=" + process.execPath,
      "-D",
      "TMP=" + scratch,
      "-p",
      profile,
      process.execPath,
      "--permission",
      "--allow-child-process", // Jest 27 probes node:fs in a Node subprocess. The sandbox only permits Node.
      "--allow-fs-read=" + root,
      "--allow-fs-write=" + scratch,
      join(root, "node_modules/jest/bin/jest.js"),
      "--runInBand",
      "--ci",
      "--no-cache",
      "--json",
      "--moduleNameMapper",
      JSON.stringify({ "^([.][.]/){1,2}app$": "<rootDir>/loopback.js" }),
      ...args,
    ],
    {
      cwd: app,
      encoding: "utf8",
      timeout: 60000,
      env: {
        PATH: dirname(process.execPath),
        HOME: scratch,
        TMPDIR: scratch,
        NODE_ENV: "test",
        TODO_TEST_URI: `mongodb://127.0.0.1:${port}/${label}`,
      },
    },
  );
  if (result.error) throw result.error;
  return result;
}

function runTests(app, port, label) {
  const result = jest(app, port, label);
  assert.equal(result.status, 0, result.stderr || String(result.signal));
  const report = JSON.parse(result.stdout);
  assert.ok(report.success && report.numPassedTests === report.numTotalTests);
  const suites = {};
  for (const test of report.testResults) {
    assert.equal(test.status, "passed");
    assert.ok(test.assertionResults.every((t) => t.status === "passed"));
    suites[basename(test.name)] = test.assertionResults.length;
  }
  assert.equal(suites["todo.controller.int.test.js"], 9);
  assert.equal(suites["todo.controller.test.js"], 24);
  assert.equal(suites["persistence.test.js"], 2);
  if (label !== "baseline") {
    assert.equal(suites["extracted.test.js"], 24);
    assert.equal(suites["todos.characterization.test.js"], label === "patch3" ? 15 : 13);
  }
  console.log(label, suites);
  return Object.fromEntries(Object.entries(suites).sort());
}

// Only mutate the disposable extraction, after all four positive runs.
function checkRegression(app, port, integration) {
  const file = join(app, "src/modules/todos/todos.repository.js");
  const original = readFileSync(file, "utf8");
  const broken = original.replace("new: true,", "new: false,");
  assert.notEqual(original, broken);
  writeFileSync(file, broken);
  const run = jest(app, port, "negative", "--runTestsByPath", integration);
  assert.equal(run.status, 1, "The suite should reject the pre-update document");
  const report = JSON.parse(run.stdout);
  assert.equal(report.numPassedTests, 8);
  assert.equal(report.numFailedTests, 1);
  const failed = report.testResults[0].assertionResults.find((t) => t.status === "failed");
  assert.match(failed.title, /^PUT/);
  assert.match(failed.failureMessages.join(" "), /Make integration test for PUT/);
  console.log("Negative control passed: upstream PUT test rejected the stale response.");
  return { patch: 1, change: "new: false", rejectedBy: failed.fullName };
}

async function verify() {
  mkdirSync(scratch);
  const mongod = mongoBinary();
  const dbVersion = execFileSync(mongod, ["--version"], { encoding: "utf8" }).split("\n")[0];
  const upstream = join(root, "upstream");
  execFileSync("git", ["init", "-q", upstream]);
  execFileSync("git", ["fetch", "-q", "--depth=1", source, revision], {
    cwd: upstream,
    timeout: 60000,
  });
  const archive = execFileSync("git", ["archive", revision], { cwd: upstream });
  const apps = ["baseline", ...patches.map((_, i) => `patch${i + 1}`)].map((label) => {
    const app = join(root, label);
    mkdirSync(app);
    execFileSync("tar", ["-xf", "-"], { cwd: app, input: archive });
    return app;
  });
  const baseline = apps[0];
  const integration = "tests/integration/todo.controller.int.test.js";
  const unit = "tests/unit/todo.controller.test.js";
  const originalUnit = readFileSync(join(baseline, unit), "utf8");
  for (const [i, patch] of patches.entries()) {
    const app = apps[i + 1];
    execFileSync("git", ["apply", patch], { cwd: app });
    for (const file of [
      integration,
      "package.json",
      "jest.config.js",
      "tests/mock-data/new-todo.json",
      "tests/mock-data/all-todos.json",
    ]) {
      assert.equal(hash(join(app, file)), hash(join(baseline, file)), file);
    }
    // Keep each patch's tests and separately exercise the original assertions on the new controller.
    const extracted = originalUnit.replace(
      "../../controllers/todo.controller",
      "../../src/modules/todos/todos.controller",
    );
    assert.notEqual(extracted, originalUnit);
    writeFileSync(join(app, "tests/unit/extracted.test.js"), extracted);
  }
  for (const app of apps) {
    copyFileSync(join(here, "loopback.cjs"), join(app, "loopback.js"));
    copyFileSync(join(here, "local-connection.cjs"), join(app, "mongodb/mongodb.connect.js"));
    copyFileSync(join(here, "persistence.cjs"), join(app, "tests/persistence.test.js"));
  }
  copyFileSync(join(baseline, "package.json"), join(root, "package.json"));
  copyFileSync(join(here, "package-lock.json"), join(root, "package-lock.json"));
  execFileSync(
    "npm",
    ["ci", "--include=dev", "--ignore-scripts", "--no-audit", "--no-fund", "--prefer-offline"],
    {
      cwd: root,
      timeout: 120000,
      env: { HOME: scratch, PATH: process.env.PATH },
    },
  );
  const db = join(root, "db");
  mkdirSync(db);
  const child = spawn(
    mongod,
    [
      "--dbpath",
      db,
      "--bind_ip",
      "127.0.0.1",
      "--port",
      "0",
      "--nounixsocket",
      "--wiredTigerCacheSizeGB",
      "0.25",
    ],
    { env: { HOME: scratch, PATH: process.env.PATH }, stdio: ["ignore", "pipe", "inherit"] },
  );
  const exited = once(child, "exit");
  try {
    const port = await startDatabase(child);
    const results = apps.map((app, i) => ({
      version: basename(app),
      patchSha256: i ? hash(patches[i - 1]) : null,
      originalUnitFile: hash(join(app, unit)) === hash(join(baseline, unit)),
      passed: runTests(app, port, basename(app)),
    }));
    return {
      source,
      revision,
      node: process.version,
      mongodb: dbVersion,
      lockSha256: hash(join(here, "package-lock.json")),
      integrationSha256: hash(join(baseline, integration)),
      persistenceSha256: hash(join(here, "persistence.cjs")),
      results,
      negativeControl: checkRegression(apps[1], port, integration),
    };
  } finally {
    child.kill();
    await exited;
  }
}

try {
  const evidence = await verify();
  mkdirSync("reports", { recursive: true });
  writeFileSync("reports/todo-runtime.json", JSON.stringify(evidence, null, 2) + "\n");
} finally {
  rmSync(root, { recursive: true, force: true });
}

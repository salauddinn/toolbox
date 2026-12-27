import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { assertNormalizedPath } from "@/core/paths";
import type { RunId } from "@/core/run-state";
import * as providers from "@/server/ai/provider";
import { globalRateLimiter } from "@/server/ai/rate-limit";
import * as deterministic from "@/server/generation/deterministic";
import * as github from "@/server/github/fetch";
import { MAX_MUTATION_BYTES } from "@/server/http/request-guards";
import { globalRunStore, RUN_TTL_MS } from "@/server/run-store";
import { POST as start } from "./route";
import { DELETE, GET } from "./[runId]/route";
import { POST as select } from "./[runId]/select/route";
import { POST as authorize } from "./[runId]/authorize/route";
import { POST as retry } from "./[runId]/retry/route";
import { POST as accept } from "./[runId]/accept/route";
import { GET as download } from "./[runId]/download/route";

const fixture = { source: "fixture", fixtureId: "controlled-example", demo: false };
const url = "http://localhost/api/runs";
function request(body: unknown, cookie = "", method = "POST") {
  return new Request(url, {
    method,
    headers: {
      host: "localhost",
      origin: "http://localhost",
      "content-type": "application/json",
      cookie,
    },
    body: method === "GET" ? undefined : JSON.stringify(body),
  });
}

async function createRun() {
  const response = await start(request(fixture));
  expect(response.status).toBe(200);
  const { run } = await response.json();
  expect(run.sourceLabel).toBe("demo:controlled-example");
  const cookie = response.headers.get("set-cookie")!.split(";")[0]!;
  const runId: RunId = run.runId;
  const orders = run.ranking.candidates.find((c: { name: string }) => c.name === "Orders");
  return { cookie, runId, params: { params: Promise.resolve({ runId }) }, candidateId: orders.id };
}

describe("fixture-only deployment", () => {
  beforeEach(() => {
    globalRateLimiter.reset();
    globalRunStore.clear();
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("VITEST", "false");
    vi.stubEnv("TOOLBOX_DEMO_ONLY", "1");
    vi.stubEnv("TOOLBOX_DETERMINISTIC_GENERATION", "0");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("unexpected network call")));
    vi.spyOn(providers, "createConfiguredAiProvider").mockImplementation(() => {
      throw new Error("unexpected provider");
    });
    vi.spyOn(github, "loadGitHubRepository");
  });

  afterEach(() => {
    try {
      expect(github.loadGitHubRepository).not.toHaveBeenCalled();
      expect(providers.createConfiguredAiProvider).not.toHaveBeenCalled();
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
      globalRateLimiter.reset();
      globalRunStore.clear();
    }
  });

  it("rejects other sources before fetching or reserving a slot", async () => {
    for (const body of [
      { source: "github", url: "https://github.com/example/example", demo: true },
      { source: "fixture", fixtureId: "unsupported-esm" },
    ]) {
      const response = await start(request(body));
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({ code: "DEMO_ONLY" });
    }
    expect(globalRunStore.activeCount()).toBe(0);
  });

  it("keeps request guards and bounds declared and actual bytes before mutations", async () => {
    const cross = request(fixture);
    cross.headers.set("origin", "https://other.example");
    expect((await start(cross)).status).toBe(403);
    const plain = request(fixture);
    plain.headers.set("content-type", "text/plain");
    expect((await start(plain)).status).toBe(415);
    expect((await start(request(null))).status).toBe(400);
    const large = request(fixture);
    large.headers.set("content-length", String(MAX_MUTATION_BYTES + 1));
    expect((await start(large)).status).toBe(413);
    const { cookie, params } = await createRun();
    const big = { extra: "é".repeat(MAX_MUTATION_BYTES / 2) };
    expect((await select(request(big, cookie), params)).status).toBe(413);
    const short = request(big, cookie);
    short.headers.set("content-length", "2");
    expect((await authorize(short, params)).status).toBe(413);
  });

  it("keeps reads, mutations and the completed archive bound to the original session", async () => {
    const { cookie, params, candidateId } = await createRun();
    const other = (await createRun()).cookie;
    expect((await GET(request({}, other, "GET"), params)).status).toBe(403);
    expect((await DELETE(request({}, other, "DELETE"), params)).status).toBe(403);
    expect((await select(request({ candidateId }, other), params)).status).toBe(403);
    expect((await select(request({ candidateId }, cookie), params)).status).toBe(200);
    expect((await authorize(request({}, other), params)).status).toBe(403);
    for (let stage = 0; stage < 4; stage++) {
      const response = await authorize(
        request({ demo: false, forceDeterministic: false }, cookie),
        params,
      );
      expect((await response.json()).run.phase).toBe("awaiting_acceptance");
      expect((await accept(request({}, cookie), params)).status).toBe(200);
    }
    expect((await download(request({}, other, "GET"), params)).status).toBe(403);
    expect((await download(request({}, cookie, "GET"), params)).status).toBe(200);
  });

  it("uses deterministic generation for automatic repair and manual retry", async () => {
    const { cookie, params, candidateId } = await createRun();
    await select(request({ candidateId }, cookie), params);
    const invalid = [
      { type: "update" as const, path: assertNormalizedPath("package.json"), content: "{}" },
    ];
    const generate = vi
      .spyOn(deterministic, "generateDeterministicOperations")
      .mockReturnValueOnce(invalid)
      .mockReturnValueOnce(invalid);
    const failed = await authorize(request({}, cookie), params);
    expect((await failed.json()).run.phase).toBe("stage_failed_rolled_back");
    expect(generate).toHaveBeenCalledTimes(2);
    const retried = await retry(request({ demo: false }, cookie), params);
    expect((await retried.json()).run.phase).toBe("awaiting_acceptance");
    expect(generate).toHaveBeenCalledTimes(3);
  });

  it("enforces client and process limits and expires idle runs before admitting a new session", async () => {
    const { cookie, params, runId } = await createRun();
    expect((await start(request(fixture, cookie))).status).toBe(429);
    for (let i = 1; i < 5; i++) await createRun();
    expect((await start(request(fixture))).status).toBe(429);
    const stale = globalRunStore.get(runId)!;
    globalRunStore.set({
      ...stale,
      lastActiveAt: new Date(Date.now() - RUN_TTL_MS - 1000).toISOString(),
    });
    await createRun();
    expect((await GET(request({}, cookie, "GET"), params)).status).toBe(404);
    expect(globalRunStore.activeCount()).toBe(5);
  });
});

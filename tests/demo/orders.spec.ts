import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";

test("a fresh demo session can review all four Orders stages and download the ZIP", async ({
  page,
  baseURL,
}) => {
  const external: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).origin !== baseURL) external.push(request.url());
  });
  await page.goto("/");
  await expect(page.getByRole("link", { name: "Open console" })).toHaveCount(0);
  await page.getByRole("link", { name: "Start the Orders demo" }).click();
  await page.getByRole("radio", { name: /Orders/i }).click();
  await page.getByRole("button", { name: "Confirm Domain Candidate" }).click();
  for (let stage = 0; stage < 4; stage++) {
    await page.getByRole("button", { name: "Authorize demo stage" }).click();
    await expect(
      page.getByText("Review the validated Change Set", { exact: true }).first(),
    ).toBeVisible();
    await page.getByRole("button", { name: "Accept Change Set", exact: true }).click();
  }
  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "Download result ZIP" }).click();
  const file = await (await download).path();
  execFileSync("unzip", ["-tq", file]);
  const entries = execFileSync("unzip", ["-Z1", file], { encoding: "utf8" }).trim().split("\n");
  expect(entries).toContain("toolbox-validation-report.json");
  expect(entries).toContain("repository/src/modules/orders/orders.repository.js");
  expect(entries).not.toContain("repository/routes/orders.js");
  expect(external).toEqual([]);
});

test("the work console redirects and a reload can recover from an active run", async ({ page }) => {
  await page.goto("/app");
  await expect(page).toHaveURL(/\/demo$/);
  await expect(page.getByRole("radio", { name: /Orders/i })).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "End previous run and restart demo" }).click();
  await expect(page.getByRole("radio", { name: /Orders/i })).toBeVisible();
});

test("the production API enforces demo policy without browser flags", async ({
  request,
  baseURL,
}) => {
  const response = await request.post("/api/runs", {
    headers: { origin: baseURL! },
    data: { source: "fixture", fixtureId: "unsupported-esm" },
  });
  expect(response.status()).toBe(403);
  expect(await response.json()).toMatchObject({ code: "DEMO_ONLY" });
});

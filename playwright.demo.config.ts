import { defineConfig } from "@playwright/test";

const baseURL = "http://127.0.0.1:3110";

export default defineConfig({
  testDir: "./tests/demo",
  use: { baseURL, trace: "retain-on-failure" },
  webServer: {
    command: "npm start -- --hostname 127.0.0.1 --port 3110",
    url: baseURL + "/api/health",
    reuseExistingServer: false,
    env: {
      TOOLBOX_DEMO_ONLY: "1",
      TOOLBOX_DETERMINISTIC_GENERATION: "0",
      TOOLBOX_SESSION_SECRET: "",
      GITHUB_TOKEN: "",
      AI_API_KEY: "",
      OPENAI_API_KEY: "",
      GEMINI_API_KEY: "",
    },
  },
});

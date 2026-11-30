import { defineConfig, devices } from "@playwright/test";
const local = "http://127.0.0.1:3000/ballet-motion-analyzer/";
export default defineConfig({
  testDir: "tests",
  workers: 1,
  timeout: 90000,
  reporter: "list",
  use: {
    ...devices["Desktop Chrome"],
    baseURL: process.env.BMA_TEST_URL || local,
    acceptDownloads: true,
    launchOptions: process.env.BMA_CHROMIUM
      ? { executablePath: process.env.BMA_CHROMIUM }
      : undefined,
  },
  webServer: process.env.BMA_TEST_URL
    ? undefined
    : {
        command: "npx vite preview --host 127.0.0.1 --port 3000 --strictPort",
        url: local,
        reuseExistingServer: !process.env.CI,
      },
});

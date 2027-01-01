import { defineConfig, devices } from '@playwright/test';
// npm i, ואז npx playwright install, ואז npm run e2e
const gl = { launchOptions: { args: ['--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'] } };
export default defineConfig({
  testDir: 'e2e', timeout: 90000, workers: 2, retries: 0, reporter: 'line', outputDir: '/tmp/pw-out', use: { baseURL: 'http://localhost:8080', serviceWorkers: 'block' },
  webServer: { command: 'node server.mjs', url: 'http://localhost:8080', reuseExistingServer: true, env: { COLLECT: '0' } },
  projects: [{ name: 'chromium', use: gl }, { name: 'firefox', use: { browserName: 'firefox', headless: !process.env.DISPLAY, launchOptions: { firefoxUserPrefs: { 'webgl.force-enabled': true } } } }, { name: 'webkit', use: { browserName: 'webkit' } },
    { name: 'iphone', use: { ...devices['iPhone 15'] }, grep: /פתיחה: מקלדת|קישור|מצב down|הפקדים/ }, { name: 'pixel', use: { ...devices['Pixel 7'], ...gl }, grep: /קישור|מצב down/ }, { name: 'ipad', use: { ...devices['iPad (gen 7)'] }, grep: /קישור|מצב down/ }],
});

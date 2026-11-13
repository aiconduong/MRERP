import { defineConfig, devices } from '@playwright/test'
export default defineConfig({ testDir: './crm-e2e', workers: 1, retries: 0, timeout: 90000, use: { baseURL: process.env.CRM_QA_URL ?? 'http://127.0.0.1:4197', trace: 'retain-on-failure' }, projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }] })

// Explicit config only: outside e2e/ so this experiment cannot alter the full-suite inventory.
import { defineConfig } from '@playwright/test'
import { resolve } from 'node:path'
import base from '../../../../playwright.config'
export default defineConfig({ ...base, globalSetup: resolve('e2e/global-setup.ts'), testDir: '.', testMatch: 'toolbar-readiness.probe.ts', workers: 1, retries: 0 })

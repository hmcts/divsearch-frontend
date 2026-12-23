import { resolve } from 'node:path';

import { CommonConfig, ProjectsConfig } from '@hmcts/playwright-common';
import { defineConfig, type ReporterDescription } from '@playwright/test';

import { dynamicCftlibCitizens } from './cftlib/citizens.mjs';

const signed = process.env.DA_BROWSER_SUITE === 'signed';
const target = signed ? undefined : process.env.TEST_URL;
const targetUrl = target ? new URL(target) : undefined;
const localHttps = targetUrl?.protocol === 'https:' && ['localhost', '127.0.0.1', '[::1]'].includes(targetUrl.hostname);
const listing = process.argv.includes('--list');
const parallelSigned = signed && dynamicCftlibCitizens(process.env.DA_CFTLIB_DYNAMIC_CITIZENS, true);
const suite = signed ? 'signed' : 'public';
const root = resolve(import.meta.dirname, '../../..');
const output = resolve(root, target && !signed ? 'functional-output' : 'test-results', `odhin-${suite}-e2e`);

const reporter: ReporterDescription[] = listing ? [['list']] : [['./reporting/odhin.cjs', { suite, output }]];
if (!listing && !signed)
  reporter.push(['list'], ['junit', { outputFile: resolve(output, '../public-e2e-result.xml') }]);

export default defineConfig({
  testDir: './e2e',
  testMatch: signed ? 'signed.spec.mts' : 'eligibility.spec.mts',
  projects: [ProjectsConfig.chromium],
  expect: CommonConfig.recommended.expect,
  fullyParallel: parallelSigned,
  workers: parallelSigned ? 2 : 1,
  retries: 0,
  forbidOnly: true,
  timeout: signed ? 300_000 : 60_000,
  use: {
    serviceWorkers: 'block',
    screenshot: signed ? 'off' : 'only-on-failure',
    trace: 'off',
    video: 'off',
    acceptDownloads: signed,
    ignoreHTTPSErrors: localHttps,
    headless: process.env.TEST_HEADLESS !== 'false',
  },
  outputDir: resolve(root, 'test-results', target ? 'functional' : suite),
  reporter,
  webServer:
    !signed && !target
      ? {
          command: 'node serve-compiled.cjs',
          wait: { stdout: /DA_BROWSER_PORT=(?<DA_BROWSER_PORT>\d+)\r?\n/ },
          gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 },
          timeout: 30_000,
        }
      : undefined,
});

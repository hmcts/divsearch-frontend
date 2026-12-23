import { resolve } from 'node:path';

import { CommonConfig, ProjectsConfig } from '@hmcts/playwright-common';
import { defineConfig, type ReporterDescription } from '@playwright/test';

import { dynamicCftlibCitizens } from './cftlib/citizens.mjs';
import { localFrontend } from './cftlib/services.mjs';

const suite = process.env.DA_BROWSER_SUITE ?? 'public';
if (!['public', 'signed', 'all'].includes(suite)) throw new Error('DA_BROWSER_SUITE must be public, signed or all');
const publicOnly = suite === 'public';
const signedOnly = suite === 'signed';
const target = publicOnly ? process.env.TEST_URL || undefined : undefined;
const baseURL = publicOnly ? target : localFrontend().href;
const targetUrl = baseURL ? URL.parse(baseURL) : undefined;
if (baseURL && !targetUrl) throw new Error('The browser target must be an absolute URL');
const localHttps = targetUrl?.protocol === 'https:' && ['localhost', '127.0.0.1', '[::1]'].includes(targetUrl.hostname);
const listing = process.argv.includes('--list');
const jenkins = Boolean(process.env.JENKINS_URL || process.env.BUILD_TAG?.startsWith('jenkins-'));
const parallelJenkinsPublic = publicOnly && jenkins;
const parallelSigned = !publicOnly && dynamicCftlibCitizens(process.env.DA_CFTLIB_DYNAMIC_CITIZENS, true);
const publicWorkers = parallelJenkinsPublic ? 3 : 1;
const signedWorkers = parallelSigned ? 2 : 1;
const root = resolve(import.meta.dirname, '../../..');
const reportFolder = suite === 'all' ? 'odhin-e2e' : `odhin-${suite}-e2e`;
const output = resolve(root, target ? 'functional-output' : 'test-results', reportFolder);

const reporter: ReporterDescription[] = listing
  ? [['list']]
  : [['./reporting/odhin.cjs', { suite, output, baseURL, jenkins }]];
if (!listing && publicOnly)
  reporter.push(['list'], ['junit', { outputFile: resolve(output, '../public-e2e-result.xml') }]);

const testFiles = {
  all: ['eligibility.spec.mts', 'signed.spec.mts'],
  public: ['eligibility.spec.mts'],
  signed: ['signed.spec.mts'],
};

export default defineConfig({
  testDir: './e2e',
  testMatch: testFiles[suite as keyof typeof testFiles],
  projects: [ProjectsConfig.chromium],
  expect: CommonConfig.recommended.expect,
  fullyParallel: parallelJenkinsPublic || parallelSigned,
  workers: (signedOnly ? 0 : publicWorkers) + (publicOnly ? 0 : signedWorkers),
  retries: 0,
  forbidOnly: true,
  timeout: 60_000,
  use: {
    baseURL,
    serviceWorkers: 'block',
    screenshot: 'only-on-failure',
    trace: 'off',
    video: 'off',
    ignoreHTTPSErrors: localHttps,
    headless: process.env.TEST_HEADLESS !== 'false',
  },
  outputDir: resolve(root, 'test-results', target ? 'functional' : suite),
  reporter,
  webServer:
    publicOnly && !target
      ? {
          command: 'node serve-compiled.cjs',
          wait: { stdout: /DA_BROWSER_PORT=(?<DA_BROWSER_PORT>\d+)\r?\n/ },
          gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 },
          timeout: 30_000,
        }
      : undefined,
});

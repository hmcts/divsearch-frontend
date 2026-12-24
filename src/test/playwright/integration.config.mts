import { resolve } from 'node:path';

import { defineConfig } from '@playwright/test';

const outputDir = resolve(import.meta.dirname, '../../../test-results');
const jenkins = Boolean(process.env.JENKINS_URL || process.env.BUILD_TAG?.startsWith('jenkins-'));

export default defineConfig({
  testDir: './integration',
  projects: [{ name: 'HTTP' }],
  fullyParallel: true,
  workers: 3,
  forbidOnly: true,
  outputDir: resolve(outputDir, 'integration'),
  reporter: process.argv.includes('--list')
    ? [['list']]
    : [['./reporting/odhin.cjs', { suite: 'integration', output: resolve(outputDir, 'odhin-integration'), jenkins }]],
});

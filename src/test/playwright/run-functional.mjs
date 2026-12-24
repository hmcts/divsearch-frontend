import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';

const yarn = '.yarn/releases/yarn-4.19.0.cjs';
const options = process.argv.slice(2);
const env = { ...process.env, TEST_URL: process.env.TEST_URL || 'http://localhost:3100', DA_BROWSER_SUITE: 'public' };
const listing = options.includes('--list');
const integration = !listing && Boolean(env.JENKINS_URL || env.BUILD_TAG?.startsWith('jenkins-'));

function run(args) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, [yarn, ...args], { env, stdio: 'inherit' });
    child.once('error', error => {
      console.error(error);
      resolve(1);
    });
    child.once('close', code => resolve(code ?? 1));
  });
}

if (!listing) {
  // CNP archives these paths even when setup fails. Discard artifacts from earlier invocations.
  rmSync('functional-output/public-e2e-result.xml', { force: true });
  rmSync('functional-output/odhin-public-e2e/playwright-odhin.html', { force: true });
  rmSync('functional-output/odhin-public-e2e/run.json', { force: true });
  if (integration) {
    rmSync('test-results/odhin-integration/playwright-odhin.html', { force: true });
    rmSync('test-results/odhin-integration/run.json', { force: true });
  }
  process.exitCode = await run(['test:e2e:setup']);
}
if (!process.exitCode) {
  const suites = [run(['--cwd', 'src/test/playwright', 'exec', 'playwright', 'test', ...options])];
  if (integration) suites.push(run(['test:integration']));
  const results = await Promise.all(suites);
  process.exitCode = results.find(code => code !== 0) ?? 0;
}

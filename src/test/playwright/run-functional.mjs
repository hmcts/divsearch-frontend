import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';

const yarn = '.yarn/releases/yarn-4.19.0.cjs';
const options = process.argv.slice(2);
const env = { ...process.env, TEST_URL: process.env.TEST_URL || 'http://localhost:3100', DA_BROWSER_SUITE: 'public' };

function run(args) {
  const result = spawnSync(process.execPath, [yarn, ...args], { env, stdio: 'inherit' });
  if (result.error) throw result.error;
  return result.status ?? 1;
}

if (!options.includes('--list')) {
  // CNP archives these paths even when setup fails. Discard artifacts from earlier invocations.
  rmSync('functional-output/public-e2e-result.xml', { force: true });
  rmSync('functional-output/odhin-public-e2e/playwright-odhin.html', { force: true });
  rmSync('functional-output/odhin-public-e2e/run.json', { force: true });
  process.exitCode = run(['test:e2e:setup']);
}
if (!process.exitCode) {
  process.exitCode = run(['--cwd', 'src/test/playwright', 'exec', 'playwright', 'test', ...options]);
}

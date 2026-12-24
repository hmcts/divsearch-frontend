import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';

const options = process.argv.slice(2);

function run(args) {
  const result = spawnSync(process.execPath, ['.yarn/releases/yarn-4.19.0.cjs', ...args], { stdio: 'inherit' });
  if (result.error) throw result.error;
  return result.status ?? 1;
}

if (!options.includes('--list')) {
  // The reporter cannot clear old results if the build fails before Playwright starts.
  rmSync('test-results/odhin-integration/playwright-odhin.html', { force: true });
  rmSync('test-results/odhin-integration/run.json', { force: true });
  process.exitCode = run(['build:prod']);
}

if (!process.exitCode) {
  process.exitCode = run([
    '--cwd',
    'src/test/playwright',
    'exec',
    'playwright',
    'test',
    '--config',
    'integration.config.mts',
    ...options,
  ]);
}

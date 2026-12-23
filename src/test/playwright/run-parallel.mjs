import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const yarn = '.yarn/releases/yarn-4.19.0.cjs';
const store = await mkdtemp(join(tmpdir(), 'da-parallel-'));
const isolated = Object.fromEntries(
  Object.entries(process.env).filter(
    ([key]) => !/^(DIVSEARCH_|NODE_CONFIG|APPLICATIONINSIGHTS_|APPINSIGHTS_)/.test(key)
  )
);

const commands = [
  ['test:coverage', { ...isolated, DIVSEARCH_LOCAL_STORE_PATH: join(store, 'coverage') }],
  ['test:a11y', { ...isolated, DIVSEARCH_LOCAL_STORE_PATH: join(store, 'pa11y') }],
  ['test:smoke', { ...process.env, TEST_URL: process.env.PW_CFTLIB_URL || process.env.TEST_URL }],
  ['test:e2e:public:built', isolated],
  ['test:e2e:signed', process.env],
];

try {
  const results = await Promise.all(
    commands.map(
      ([command, env]) =>
        new Promise(resolve => {
          const started = Date.now();
          const child = spawn(process.execPath, [yarn, command], { env, stdio: 'inherit' });
          child.once('error', error =>
            resolve({ command, code: error.code ?? 'launch error', elapsed: Date.now() - started })
          );
          child.once('close', (code, signal) =>
            resolve({ command, code: code ?? signal ?? 'unknown exit', elapsed: Date.now() - started })
          );
        })
    )
  );
  for (const { command, code, elapsed } of results) {
    process.stdout.write(`${command}: exit ${code} in ${(elapsed / 1000).toFixed(1)}s\n`);
  }
  if (results.some(({ code }) => code !== 0)) process.exitCode = 1;
} finally {
  await rm(store, { recursive: true, force: true });
}

const { existsSync, mkdtempSync, rmSync } = require('node:fs');
const { createServer } = require('node:http');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');

if (existsSync('/mnt/secrets')) throw new Error('Run browser tests without mounted service secrets');
for (const key of Object.keys(process.env)) {
  if (/^(DIVSEARCH_|NODE_CONFIG|APPLICATIONINSIGHTS_|APPINSIGHTS_)/.test(key)) delete process.env[key];
}
const root = resolve(__dirname, '../../..');
process.chdir(root);
process.env.NODE_ENV = 'production';
const store = mkdtempSync(join(tmpdir(), 'da-public-'));
process.env.DIVSEARCH_LOCAL_STORE_PATH = store;
process.on('exit', () => rmSync(store, { recursive: true, force: true }));
const { app } = require('../../../dist/server/app.js');
const server = createServer(app);
server.listen(0, '127.0.0.1', () => process.stdout.write(`DA_BROWSER_PORT=${server.address().port}\n`));
process.on('SIGTERM', () => server.close(() => process.exit(0)));

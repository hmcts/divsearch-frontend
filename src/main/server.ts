#!/usr/bin/env node
import * as fs from 'fs';
import * as http from 'http';
import * as https from 'https';
import * as path from 'path';

import { app, sessionRedis } from './app';

const { Logger } = require('@hmcts/nodejs-logging');

const logger = Logger.getLogger('server');

// used by shutdownCheck in readinessChecks
app.locals.shutdown = false;

const port = parseInt(process.env.PORT || '3100', 10);
const useHttps = app.locals.ENV === 'development';
const server = useHttps ? createHttpsServer() : http.createServer(app);

sessionRedis?.on('error', () => logger.warn('The DA Search session store is unavailable'));
void sessionRedis?.connect().catch(() => logger.error('Could not start the DA Search session store'));

server.listen(port, () => {
  const protocol = useHttps ? 'https' : 'http';
  logger.info(`Application started: ${protocol}://localhost:${port}`);
});

function createHttpsServer(): https.Server {
  const sslDirectory = path.join(__dirname, 'resources', 'localhost-ssl');
  const sslOptions = {
    cert: fs.readFileSync(path.join(sslDirectory, 'localhost.crt')),
    key: fs.readFileSync(path.join(sslDirectory, 'localhost.key')),
  };
  return https.createServer(sslOptions, app);
}

function gracefulShutdownHandler(signal: string) {
  logger.info(`⚠️ Caught ${signal}, gracefully shutting down. Setting readiness to DOWN`);
  // stop the server from accepting new connections
  app.locals.shutdown = true;

  setTimeout(() => {
    logger.info('Shutting down application');
    server.close(() => {
      if (sessionRedis?.isOpen) {
        sessionRedis.destroy();
      }
    });
  }, 4000);
}

process.on('SIGINT', gracefulShutdownHandler);
process.on('SIGTERM', gracefulShutdownHandler);

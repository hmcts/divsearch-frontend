import { Application } from 'express';

const healthcheck = require('@hmcts/nodejs-healthcheck');

export default function (app: Application): void {
  const healthCheckConfig = {
    checks: {},
    readinessChecks: {
      shutdownCheck: healthcheck.raw(() => {
        return app.locals.shutdown ? healthcheck.down() : healthcheck.up();
      }),
      sessionStore: healthcheck.raw(() => {
        return app.locals.sessionStoreReady() ? healthcheck.up() : healthcheck.down();
      }),
    },
  };

  healthcheck.addTo(app, healthCheckConfig);
}

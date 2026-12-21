import type { Express, RequestHandler } from 'express';
import request from 'supertest';

describe('Deployed runtime configuration', () => {
  afterEach(() => jest.restoreAllMocks());

  test('trusts the deployment proxy, constrains browser access and reports Redis readiness', async () => {
    jest.replaceProperty(process, 'env', {
      ...process.env,
      NODE_ENV: 'production',
      NODE_CONFIG_ENV: 'test',
      DIVSEARCH_LOCAL_DEVELOPMENT: 'false',
      DIVSEARCH_IDAM_BROWSER_BASE_URL: 'https://idam.example.test',
    });
    const redis = { isReady: false };
    const middleware: RequestHandler = (_req, _res, next) => next();
    let app!: Express;
    jest.isolateModules(() => {
      jest.doMock('@hmcts/properties-volume', () => ({ addTo: jest.fn() }));
      jest.doMock('../../main/modules/appinsights', () => ({
        AppInsights: class {
          enable = jest.fn();
        },
      }));
      jest.doMock('../../main/modules/session', () => ({
        createSession: () => ({ middleware, redis, isReady: () => redis.isReady }),
      }));
      ({ app } = require('../../main/app') as typeof import('../../main/app'));
    });

    expect(app.get('trust proxy')).toBe(1);
    const unavailable = await request(app).get('/health/readiness').expect(500);
    expect(unavailable.body.sessionStore).toEqual({ status: 'DOWN' });
    const csp = Object.fromEntries(
      unavailable
        .get('Content-Security-Policy')!
        .split(';')
        .map(directive => {
          const [name, ...sources] = directive.trim().split(/\s+/);
          return [name, sources];
        })
    );
    expect(csp).toMatchObject({
      'default-src': ["'none'"],
      'connect-src': ["'self'"],
      'font-src': ["'self'", 'data:'],
      'form-action': ["'self'", 'https://idam.example.test'],
      'img-src': ["'self'", '*.google-analytics.com'],
      'manifest-src': ["'self'"],
      'object-src': ["'self'"],
      'script-src': ["'self'", '*.google-analytics.com', "'sha256-GUQ5ad8JK5KmEWmROf3LZd9ge94daqNvd8xy9YS1iDw='"],
      'style-src': ["'self'"],
    });
    expect(unavailable.get('Referrer-Policy')).toBe('origin');

    redis.isReady = true;
    const ready = await request(app).get('/health/readiness').expect(200);
    expect(ready.body.sessionStore).toEqual({ status: 'UP' });
  });
});

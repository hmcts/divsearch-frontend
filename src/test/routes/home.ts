import { hostname } from 'node:os';

import { app } from '../../main/app';
import { routeBrowser } from '../helpers/route-browser';

const newBrowser = routeBrowser(app);

describe('Home page', () => {
  test('shows the DA Search start page', async () => {
    const response = await newBrowser().get('/').expect(200);

    expect(response.text).toContain('Get a copy of a divorce final order or decree absolute');
  });
});

describe('Health', () => {
  test('reports the frontend is up', async () => {
    const response = await newBrowser().get('/health').expect(200);

    expect(response.body.status).toBe('UP');
  });

  test('identifies the running frontend on its info endpoint', async () => {
    const response = await newBrowser().get('/info').expect(200).expect('Content-Type', /json/);

    expect(response.body.extraBuildInfo).toEqual({
      host: hostname(),
      name: 'divsearch-frontend',
      uptime: expect.any(Number),
    });
    expect(response.body.extraBuildInfo.uptime).toBeGreaterThan(0);
  });

  test('reports ready with an in-memory session store', async () => {
    const response = await newBrowser().get('/health/readiness').expect(200);

    expect(response.body.sessionStore).toEqual({ status: 'UP' });
  });

  test.each([
    ['while ready', false, true, 200, 'UP', 'UP', 'UP'],
    ['during shutdown', true, true, 500, 'DOWN', 'DOWN', 'UP'],
    ['without its session store', false, false, 500, 'DOWN', 'UP', 'DOWN'],
  ])('reports readiness %s', async (_condition, shutdown, redisReady, code, status, shutdownCheck, sessionStore) => {
    const previous = { shutdown: app.locals.shutdown, sessionStoreReady: app.locals.sessionStoreReady };
    app.locals.shutdown = shutdown;
    app.locals.sessionStoreReady = () => redisReady;
    try {
      const result = await newBrowser().get('/health/readiness').expect(code);
      expect(result.body).toEqual({
        status,
        shutdownCheck: { status: shutdownCheck },
        sessionStore: { status: sessionStore },
      });
    } finally {
      Object.assign(app.locals, previous);
    }
  });
});

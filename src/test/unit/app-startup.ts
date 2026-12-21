import type { Express, RequestHandler, Response } from 'express';
import request from 'supertest';

function startDevelopmentApp() {
  const logger = { error: jest.fn() };
  const sessionMiddleware: RequestHandler = (_request, _response, next) => next();
  const developmentMiddleware: RequestHandler = (incoming, _response, next) => {
    if (incoming.path === '/test-development-error') {
      const error = new Error('Synthetic development error');
      delete error.stack;
      next(error);
      return;
    }
    next();
  };
  const webpackConfig = { mode: 'development' };
  const compiler = { name: 'test-compiler' };
  const webpack = jest.fn(() => compiler);
  const webpackDev = jest.fn(() => developmentMiddleware);
  let app!: Express;
  let sendFile!: jest.SpiedFunction<Response['sendFile']>;
  jest.isolateModules(() => {
    jest.doMock('@hmcts/nodejs-logging', () => ({ Logger: { getLogger: () => logger } }));
    jest.doMock('chokidar', () => ({ watch: jest.fn(() => ({ on: jest.fn() })) }));
    jest.doMock('webpack', () => webpack);
    jest.doMock('webpack-dev-middleware', () => webpackDev);
    jest.doMock('../../../webpack.config', () => webpackConfig);
    jest.doMock('../../main/modules/appinsights', () => ({
      AppInsights: class {
        enable = jest.fn();
      },
    }));
    jest.doMock('../../main/modules/session', () => ({
      createSession: () => ({ middleware: sessionMiddleware, isReady: () => true }),
    }));
    const express = require('express') as typeof import('express');
    sendFile = jest.spyOn(express.response, 'sendFile').mockImplementation(function (this: Response) {
      this.status(204).end();
    });
    ({ app } = require('../../main/app') as typeof import('../../main/app'));
  });
  return { app, logger, sendFile, webpack, webpackConfig, compiler, webpackDev };
}

describe('Development app wiring', () => {
  beforeEach(() => {
    jest.replaceProperty(process, 'env', { ...process.env, NODE_CONFIG_ENV: 'test' });
    delete process.env.NODE_ENV;
  });

  afterEach(() => jest.restoreAllMocks());

  test('defaults to development and enables local asset compilation', async () => {
    const { app, webpack, webpackConfig, compiler, webpackDev } = startDevelopmentApp();

    expect(app.locals.ENV).toBe('development');
    expect(webpack).toHaveBeenCalledWith(webpackConfig);
    expect(webpackDev).toHaveBeenCalledWith(compiler, { publicPath: '/' });
    const response = await request(app).get('/').expect(200);
    expect(response.get('Content-Security-Policy')).toMatch(/script-src [^;]*'unsafe-eval'/);
  });

  test('serves the configured favicon and renders the not-found page for unknown paths', async () => {
    const { app, sendFile } = startDevelopmentApp();

    await request(app).get('/favicon.ico').expect(204);
    expect(sendFile).toHaveBeenCalledWith(expect.stringMatching(/assets\/images\/favicon\.ico$/));

    const missing = await request(app).get('/unrecognised-page').expect(404);
    expect(missing.text).toContain('Page not found');
  });

  test('logs and renders a generic 500 for an error without a status or stack', async () => {
    const { app, logger } = startDevelopmentApp();

    const response = await request(app).get('/test-development-error').expect(500);

    expect(logger.error).toHaveBeenCalledWith('Error: Synthetic development error');
    expect(response.text).toContain('Something went wrong');
    expect(response.text).not.toContain('Synthetic development error');
  });
});

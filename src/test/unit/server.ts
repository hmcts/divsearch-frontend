function startServer(environment: 'production' | 'development', redisIsOpen?: boolean) {
  const app = { locals: { ENV: environment, shutdown: true } };
  const redis =
    redisIsOpen === undefined
      ? undefined
      : {
          isOpen: redisIsOpen,
          on: jest.fn(),
          connect: jest.fn<Promise<void>, []>().mockResolvedValue(undefined),
          destroy: jest.fn(),
        };
  const signals = new Map<'SIGINT' | 'SIGTERM', () => void>();
  const processOn = process.on.bind(process);
  jest.spyOn(process, 'on').mockImplementation((event, listener) => {
    if (event === 'SIGINT' || event === 'SIGTERM') {
      signals.set(event, () => listener(event));
      return process;
    }
    return processOn(event, listener);
  });

  const server = {
    listen: jest.fn((_port: number, callback: () => void) => callback()),
    close: jest.fn((callback: () => void) => callback()),
  };
  const createHttp = jest.fn().mockReturnValue(server);
  const createHttps = jest.fn().mockReturnValue(server);
  const readFile = jest.fn().mockReturnValueOnce('test-certificate').mockReturnValueOnce('test-key');
  const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };

  const start = () =>
    jest.isolateModules(() => {
      jest.doMock('../../main/app', () => ({ app, sessionRedis: redis }));
      jest.doMock('http', () => ({ createServer: createHttp }));
      jest.doMock('https', () => ({ createServer: createHttps }));
      jest.doMock('fs', () => ({ readFileSync: readFile }));
      jest.doMock('@hmcts/nodejs-logging', () => ({ Logger: { getLogger: () => logger } }));
      require('../../main/server');
    });
  return { app, redis, signals, server, createHttp, createHttps, readFile, logger, start };
}

describe('Frontend server entry point', () => {
  beforeEach(() => {
    jest.replaceProperty(process, 'env', { ...process.env });
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  test('starts HTTP on the configured port and closes the Redis connection after draining', () => {
    process.env.PORT = '3119';
    const fixture = startServer('production', true);
    fixture.start();

    expect(fixture.createHttp).toHaveBeenCalledWith(fixture.app);
    expect(fixture.createHttps).not.toHaveBeenCalled();
    expect(fixture.server.listen).toHaveBeenCalledWith(3119, expect.any(Function));
    expect(fixture.logger.info).toHaveBeenCalledWith('Application started: http://localhost:3119');
    expect(fixture.app.locals.shutdown).toBe(false);
    expect(fixture.redis?.connect).toHaveBeenCalledTimes(1);
    expect(fixture.signals.has('SIGINT')).toBe(true);
    fixture.signals.get('SIGTERM')?.();
    expect(fixture.app.locals.shutdown).toBe(true);
    jest.advanceTimersByTime(3999);
    expect(fixture.server.close).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(fixture.server.close).toHaveBeenCalledTimes(1);
    expect(fixture.redis?.destroy).toHaveBeenCalledTimes(1);
  });

  test('starts development HTTPS on the default port and shuts down without a Redis client', () => {
    delete process.env.PORT;
    const fixture = startServer('development');
    fixture.start();

    expect(fixture.createHttp).not.toHaveBeenCalled();
    expect(fixture.readFile).toHaveBeenNthCalledWith(
      1,
      expect.stringMatching(/resources\/localhost-ssl\/localhost\.crt$/)
    );
    expect(fixture.readFile).toHaveBeenNthCalledWith(
      2,
      expect.stringMatching(/resources\/localhost-ssl\/localhost\.key$/)
    );
    expect(fixture.createHttps).toHaveBeenCalledWith({ cert: 'test-certificate', key: 'test-key' }, fixture.app);
    expect(fixture.server.listen).toHaveBeenCalledWith(3100, expect.any(Function));
    expect(fixture.logger.info).toHaveBeenCalledWith('Application started: https://localhost:3100');
    fixture.signals.get('SIGINT')?.();
    jest.advanceTimersByTime(4000);
    expect(fixture.server.close).toHaveBeenCalledTimes(1);
  });

  test('reports Redis startup and runtime errors and leaves a closed connection alone during shutdown', async () => {
    const fixture = startServer('production', false);
    fixture.redis?.connect.mockRejectedValueOnce(new Error('Redis unavailable'));
    fixture.start();
    await Promise.resolve();

    expect(fixture.logger.error).toHaveBeenCalledWith('Could not start the DA Search session store');
    const [event, handler] = fixture.redis!.on.mock.calls[0] as [string, () => void];
    expect(event).toBe('error');
    handler();
    expect(fixture.logger.warn).toHaveBeenCalledWith('The DA Search session store is unavailable');

    fixture.signals.get('SIGTERM')?.();
    jest.advanceTimersByTime(4000);
    expect(fixture.server.close).toHaveBeenCalledTimes(1);
    expect(fixture.redis?.destroy).not.toHaveBeenCalled();
  });
});

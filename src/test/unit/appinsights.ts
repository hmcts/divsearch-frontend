import { IncomingMessage } from 'node:http';
import { Socket } from 'node:net';

import * as appInsights from 'applicationinsights';
import config from 'config';

import { AppInsights } from '../../main/modules/appinsights';
import { mockConfig } from '../helpers/config';

jest.mock('config', () => ({ get: jest.fn() }));
jest.mock('applicationinsights', () => {
  const agent = {
    setAzureMonitorOptions: jest.fn().mockReturnThis(),
    setSendLiveMetrics: jest.fn().mockReturnThis(),
    start: jest.fn(),
  };
  return { setup: jest.fn(() => agent), defaultClient: { trackTrace: jest.fn() } };
});

describe('Application Insights', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.replaceProperty(process, 'env', { ...process.env });
  });

  afterEach(() => jest.restoreAllMocks());

  test('does not initialise telemetry without a connection string', () => {
    mockConfig(config, { 'appInsights.connectionString': false });

    new AppInsights('/auth/callback').enable();

    expect(appInsights.setup).not.toHaveBeenCalled();
    expect(appInsights.defaultClient.trackTrace).not.toHaveBeenCalled();
  });

  test.each([
    [undefined, 'divsearch-frontend'],
    ['configured-service', 'configured-service'],
  ])('initialises telemetry with the appropriate service name when the configured value is %s', (name, expected) => {
    if (name === undefined) {
      delete process.env.OTEL_SERVICE_NAME;
    } else {
      process.env.OTEL_SERVICE_NAME = name;
    }
    const connectionString = 'InstrumentationKey=synthetic';
    mockConfig(config, { 'appInsights.connectionString': connectionString });

    new AppInsights('/auth/callback').enable();

    expect(process.env.OTEL_SERVICE_NAME).toBe(expected);
    expect(appInsights.setup).toHaveBeenCalledWith(connectionString);
    const agent = jest.mocked(appInsights.setup).mock.results[0]!.value;
    expect(agent.setAzureMonitorOptions).toHaveBeenCalledWith({
      instrumentationOptions: {
        http: { enabled: true, ignoreIncomingRequestHook: expect.any(Function) },
        redis: { enabled: false },
        redis4: { enabled: false },
      },
    });
    expect(agent.setSendLiveMetrics).toHaveBeenCalledWith(true);
    expect(agent.start).toHaveBeenCalledTimes(1);
    expect(appInsights.defaultClient.trackTrace).toHaveBeenCalledWith({ message: 'App insights activated' });
  });

  test('filters IDAM callbacks carrying query parameters without suppressing other incoming requests', () => {
    mockConfig(config, { 'appInsights.connectionString': 'InstrumentationKey=synthetic' });
    new AppInsights('/idam/response').enable();
    const agent = jest.mocked(appInsights.setup).mock.results[0]!.value;
    const [options] = jest.mocked(agent.setAzureMonitorOptions).mock.calls[0]!;
    const filter = options.instrumentationOptions?.http?.ignoreIncomingRequestHook;

    const incoming = new IncomingMessage(new Socket());
    delete incoming.url;
    expect(filter?.(incoming)).toBe(false);
    incoming.url = '/IDAM/response?code=synthetic';
    expect(filter?.(incoming)).toBe(true);
    incoming.url = '/idam/response';
    expect(filter?.(incoming)).toBe(true);
    incoming.url = '/idam/response/';
    expect(filter?.(incoming)).toBe(true);
    incoming.url = '/idam/response-info';
    expect(filter?.(incoming)).toBe(false);
  });
});

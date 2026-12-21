import { IncomingMessage } from 'node:http';

import * as appInsights from 'applicationinsights';
import config from 'config';

export class AppInsights {
  constructor(private readonly callbackPath: string) {}

  enable(): void {
    const connectionString = config.get<string | false>('appInsights.connectionString');
    if (!connectionString) {
      return;
    }

    process.env.OTEL_SERVICE_NAME ??= 'divsearch-frontend';
    const http = {
      enabled: true,
      ignoreIncomingRequestHook: (request: IncomingMessage) => {
        const [path] = (request.url ?? '').toLowerCase().split('?', 1);
        const callback = this.callbackPath.toLowerCase();
        return path === callback || Boolean(path?.startsWith(callback + '/'));
      },
    };
    appInsights
      .setup(connectionString)
      .setAzureMonitorOptions({
        instrumentationOptions: { http, redis: { enabled: false }, redis4: { enabled: false } },
      })
      .setSendLiveMetrics(true)
      .start();
    appInsights.defaultClient.trackTrace({
      message: 'App insights activated',
    });
  }
}

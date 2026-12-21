import * as propertiesVolume from '@hmcts/properties-volume';
import config from 'config';
import { get, set } from 'lodash';

export class PropertiesVolume {
  enable(environment: string): void {
    if (environment !== 'development') {
      propertiesVolume.addTo(config);

      this.setSecret('secrets.divsearch.app-insights-connection-string', 'appInsights.connectionString');
      this.setSecret('secrets.divsearch.frontend-session-secret', 'session.secret');
      this.setSecret('secrets.divsearch.frontend-redis-url', 'session.redisUrl');
      this.setSecret('secrets.divsearch.frontend-redis-password', 'session.redisPassword');
      this.setSecret('secrets.divsearch.frontend-idam-client-secret', 'idam.clientSecret');
      this.setSecret('secrets.divsearch.frontend-s2s-secret', 's2s.secret');
    }
  }

  private setSecret(fromPath: string, toPath: string): void {
    if (config.has(fromPath)) {
      set(config, toPath, get(config, fromPath));
    }
  }
}

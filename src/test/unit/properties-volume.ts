import * as propertiesVolume from '@hmcts/properties-volume';
import config from 'config';
import { has, set, unset } from 'lodash';

import { PropertiesVolume } from '../../main/modules/properties-volume';

jest.mock('@hmcts/properties-volume', () => ({ addTo: jest.fn() }));
jest.mock('config', () => ({ has: jest.fn() }));

describe('Mounted frontend configuration', () => {
  afterEach(() => {
    for (const path of ['secrets', 'appInsights', 'session', 'idam', 's2s']) {
      unset(config, path);
    }
    jest.resetAllMocks();
  });

  test.each([undefined, 'synthetic-mounted-password'])(
    'uses the mounted Redis password when present (%s), keeping the existing config otherwise',
    mountedPassword => {
      set(config, 'session.redisPassword', 'synthetic-fallback');
      jest.mocked(config.has).mockImplementation(path => has(config, path));
      jest.mocked(propertiesVolume.addTo).mockImplementation(() => {
        set(config, 'secrets.divsearch', {
          'app-insights-connection-string': 'synthetic-telemetry',
          'frontend-session-secret': 'synthetic-session-secret',
          'frontend-redis-url': 'rediss://redis.example.test',
          ...(mountedPassword ? { 'frontend-redis-password': mountedPassword } : {}),
          'frontend-idam-client-secret': 'synthetic-idam-secret',
          'frontend-s2s-secret': 'synthetic-s2s-secret',
        });
      });

      new PropertiesVolume().enable('production');

      expect(propertiesVolume.addTo).toHaveBeenCalledWith(config);
      expect(config).toMatchObject({
        appInsights: { connectionString: 'synthetic-telemetry' },
        session: {
          secret: 'synthetic-session-secret',
          redisUrl: 'rediss://redis.example.test',
          redisPassword: mountedPassword ?? 'synthetic-fallback',
        },
        idam: { clientSecret: 'synthetic-idam-secret' },
        s2s: { secret: 'synthetic-s2s-secret' },
      });
    }
  );
});

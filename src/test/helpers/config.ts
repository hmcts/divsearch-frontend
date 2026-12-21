import type config from 'config';

export function mockConfig(configuration: typeof config, values: Record<string, unknown>): void {
  jest.mocked(configuration.get).mockImplementation(key => {
    if (!(key in values)) {
      throw new Error('Missing test configuration for ' + key);
    }
    return values[key];
  });
}

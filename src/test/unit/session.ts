import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import config from 'config';
import { RedisStore } from 'connect-redis';
import session from 'express-session';
import { createClient } from 'redis';

import { FileSessionStore } from '../../main/modules/file-session-store';
import { createSession, sessionCookieName } from '../../main/modules/session';
import { mockConfig } from '../helpers/config';

jest.mock('config', () => ({ get: jest.fn() }));
jest.mock('connect-redis', () => ({ RedisStore: jest.fn() }));
jest.mock('express-session', () =>
  Object.assign(
    jest.fn(() => jest.fn()),
    { Store: jest.requireActual('express-session').Store }
  )
);
jest.mock('redis', () => ({ createClient: jest.fn(() => ({ isReady: false })) }));

const tlsUrl = 'rediss://redis.example.test:6380';
const signingSecret = 'a-synthetic-signing-secret-for-the-test';

function configure(settings: Record<string, unknown> = {}): void {
  mockConfig(config, {
    localDevelopment: false,
    'session.redisUrl': tlsUrl,
    'session.secret': signingSecret,
    'session.redisPassword': '',
    ...settings,
  });
}

describe('Journey session configuration', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.replaceProperty(process, 'env', { ...process.env });
    configure();
  });

  afterEach(() => jest.restoreAllMocks());

  test.each([
    ['an absent Redis URL', { 'session.redisUrl': '' }],
    ['a plain Redis URL', { 'session.redisUrl': 'redis://redis.example.test:6379' }],
    ['a short signing secret', { 'session.secret': 'too-short' }],
    ['a development signing secret', { 'session.secret': 'local-divsearch-development-session-secret' }],
  ])('rejects %s outside local development before connecting to Redis', (_description, settings) => {
    process.env.NODE_ENV = 'production';
    configure(settings);

    expect(() => createSession()).toThrow('Configure a TLS Redis URL and a shared session signing secret');
    expect(createClient).not.toHaveBeenCalled();
    expect(session).not.toHaveBeenCalled();
  });

  test('uses the shared Redis store and a secure session cookie when deployed', () => {
    process.env.NODE_ENV = 'production';
    configure({ 'session.redisPassword': 'synthetic-password' });

    const result = createSession();

    expect(createClient).toHaveBeenCalledWith({
      url: tlsUrl,
      password: 'synthetic-password',
      socket: { connectTimeout: 5000 },
      disableOfflineQueue: true,
    });
    expect(result.isReady()).toBe(false);
    expect(RedisStore).toHaveBeenCalledWith({ client: result.redis, prefix: 'divsearch:session:' });
    expect(session).toHaveBeenCalledWith({
      name: sessionCookieName,
      secret: signingSecret,
      store: jest.mocked(RedisStore).mock.instances[0],
      resave: false,
      saveUninitialized: false,
      cookie: { httpOnly: true, sameSite: 'lax', secure: true, maxAge: 3600000 },
    });
    expect(result.middleware).toBe(jest.mocked(session).mock.results[0]?.value);
  });

  test('uses the local file store in production-mode local runs when Redis is unconfigured', async () => {
    const root = await mkdtemp(join(tmpdir(), 'divsearch-session-selection-'));
    process.env.NODE_ENV = 'production';
    configure({ localDevelopment: true, 'session.redisUrl': '', 'session.localStorePath': root });
    try {
      const result = createSession();
      expect(createClient).not.toHaveBeenCalled();
      expect(result.redis).toBeUndefined();
      expect(result.isReady()).toBe(true);
      expect(session).toHaveBeenCalledWith(expect.objectContaining({ store: expect.any(FileSessionStore) }));
      await rm(join(root, 'sessions'), { recursive: true });
      expect(result.isReady()).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test('uses the in-memory test store without requiring Redis or a local directory', () => {
    process.env.NODE_ENV = 'test';
    const result = createSession();
    expect(createClient).not.toHaveBeenCalled();
    expect(result.isReady()).toBe(true);
    expect(session).toHaveBeenCalledWith(expect.objectContaining({ store: undefined }));
  });

  test('allows a local Redis connection without requiring a password or a secure cookie', () => {
    const url = 'redis://localhost:6379';
    process.env.NODE_ENV = 'development';
    configure({ localDevelopment: true, 'session.redisUrl': url, 'session.secret': 'local-only' });

    createSession();

    expect(createClient).toHaveBeenCalledWith({
      url,
      socket: { connectTimeout: 5000 },
      disableOfflineQueue: true,
    });
    expect(session).toHaveBeenCalledWith(
      expect.objectContaining({ cookie: expect.objectContaining({ secure: 'auto' }) })
    );
  });
});

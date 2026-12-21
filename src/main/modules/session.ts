import config from 'config';
import { RedisStore } from 'connect-redis';
import { RequestHandler } from 'express';
import session from 'express-session';
import { RedisClientType, createClient } from 'redis';

import { FileSessionStore, sessionMaxAge } from './file-session-store';
import { LocalFiles } from './local-files';

export const sessionCookieName = 'divsearch.journey';

export function createSession(): {
  middleware: RequestHandler;
  redis?: RedisClientType;
  isReady: () => boolean;
} {
  const local = config.get<boolean>('localDevelopment');
  const url = config.get<string>('session.redisUrl');
  const secret = config.get<string>('session.secret');
  const password = config.get<string>('session.redisPassword');
  if (!local && (!url.startsWith('rediss://') || secret.length < 32 || secret.startsWith('local-divsearch-'))) {
    throw new Error('Configure a TLS Redis URL and a shared session signing secret for DA Search');
  }

  const test = process.env.NODE_ENV === 'test';
  const redis =
    test || !url
      ? undefined
      : createClient({
          url,
          ...(password ? { password } : {}),
          socket: { connectTimeout: 5000 },
          disableOfflineQueue: true,
        });

  const localRoot = test || redis ? undefined : config.get<string>('session.localStorePath');
  const files = localRoot === undefined ? undefined : new LocalFiles(localRoot, 'sessions');
  const store = redis
    ? new RedisStore({ client: redis, prefix: 'divsearch:session:' })
    : files && new FileSessionStore(files);
  const middleware = session({
    name: sessionCookieName,
    secret,
    store,
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true, sameSite: 'lax', secure: local ? 'auto' : true, maxAge: sessionMaxAge },
  });

  const isReady = () => (redis ? redis.isReady : !files || files.isReady());
  return { middleware, redis, isReady };
}

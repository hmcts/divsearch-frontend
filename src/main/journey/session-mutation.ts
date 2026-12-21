import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';

import { Request, RequestHandler, Response } from 'express';
import { RedisClientType } from 'redis';

import { HTTPError } from '../HttpError';
import { SignedInUser } from '../modules/idam';

type Handler = (request: Request, response: Response) => void | Promise<void>;

export type SerializeJourneyMutation = (handler: Handler) => RequestHandler;
export type AuthenticatedMutation = (
  handler: (request: Request, response: Response, user: SignedInUser) => Promise<void>
) => RequestHandler;

export function saveSession(request: Request): Promise<void> {
  // Explicit saves run before Express refreshes the response cookie. Persist the same renewed lifetime.
  request.session.touch();
  return promisify(request.session.save).call(request.session);
}

function sessionData(request: Request): string {
  const { cookie: _cookie, ...data } = request.session;
  return JSON.stringify(data);
}

export function serializeJourneyMutation(redis?: RedisClientType): SerializeJourneyMutation {
  const heldLocally = new Set<string>();

  return handler => async (request, response) => {
    const key = 'divsearch:journey-lock:' + request.sessionID;
    const owner = randomUUID();
    // Recovery and Find case can make several bounded S2S and Case API calls.
    const locked = redis ? await redis.set(key, owner, { NX: true, PX: 210_000 }) : !heldLocally.has(key);
    if (!locked) {
      throw new HTTPError('Another change to the journey is in progress', 409);
    }
    if (!redis) {
      heldLocally.add(key);
    }

    try {
      const initialData = sessionData(request);
      await promisify(request.session.reload).call(request.session);
      if (sessionData(request) !== initialData) {
        // Acknowledge the newer snapshot while holding the lease so Express does not save it again on an error.
        await saveSession(request);
      }
      await handler(request, response);
    } finally {
      if (redis) {
        await redis
          .eval("if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end", {
            keys: [key],
            arguments: [owner],
          })
          .catch(() => {
            // The lease expires if Redis is temporarily unavailable during release.
          });
      } else {
        heldLocally.delete(key);
      }
    }
  };
}

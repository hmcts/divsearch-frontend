import type { Request, Response } from 'express';
import type { RedisClientType } from 'redis';

import { serializeJourneyMutation } from '../../main/journey/session-mutation';

function requestFixture() {
  const current = {
    cookie: {},
    csrfToken: 'original-token',
    reload: jest.fn((done: () => void) => done()),
    save: jest.fn((done: () => void) => done()),
    touch: jest.fn(),
  };
  const request = { sessionID: 'browser-session', session: current } as unknown as Request;
  return { request, current };
}

function redisFixture() {
  const set = jest.fn<Promise<string | null>, [string, string, object]>().mockResolvedValue('OK');
  const evaluate = jest.fn<Promise<number>, [string, { keys: string[]; arguments: string[] }]>().mockResolvedValue(1);
  const redis = { set, eval: evaluate } as unknown as RedisClientType;
  return { redis, set, evaluate };
}

describe('Shared session mutation lease', () => {
  const response = {} as Response;

  test('reloads and acknowledges a newer session while holding the lock for that session ID', async () => {
    const { redis, set, evaluate } = redisFixture();
    const { request, current } = requestFixture();
    current.reload.mockImplementationOnce(done => {
      current.csrfToken = 'latest-token';
      done();
    });
    const handler = jest.fn(() => {
      expect(current.csrfToken).toBe('latest-token');
      expect(current.save).toHaveBeenCalledTimes(1);
    });

    await serializeJourneyMutation(redis)(handler)(request, response, jest.fn());

    const [key, owner, options] = set.mock.calls[0]!;
    expect(key).toBe('divsearch:journey-lock:browser-session');
    expect(options).toEqual({ NX: true, PX: 210000 });
    expect(handler).toHaveBeenCalledWith(request, response);
    expect(evaluate).toHaveBeenCalledWith(expect.stringContaining("redis.call('GET', KEYS[1]) == ARGV[1]"), {
      keys: [key],
      arguments: [owner],
    });
  });

  test('does not read or change a session that another request has locked', async () => {
    const { redis, set, evaluate } = redisFixture();
    set.mockResolvedValueOnce(null);
    const { request, current } = requestFixture();
    const handler = jest.fn();

    await expect(serializeJourneyMutation(redis)(handler)(request, response, jest.fn())).rejects.toMatchObject({
      status: 409,
    });
    expect(current.reload).not.toHaveBeenCalled();
    expect(handler).not.toHaveBeenCalled();
    expect(evaluate).not.toHaveBeenCalled();
  });

  test('uses a different lease owner for later mutations of the same session', async () => {
    const { redis, set, evaluate } = redisFixture();
    const { request } = requestFixture();
    const mutate = serializeJourneyMutation(redis)(jest.fn());

    await mutate(request, response, jest.fn());
    await mutate(request, response, jest.fn());

    const [[key, first], [nextKey, second]] = set.mock.calls;
    expect(nextKey).toBe(key);
    expect(first).not.toBe(second);
    expect(evaluate.mock.calls.map(([, release]) => release)).toEqual([
      { keys: [key], arguments: [first] },
      { keys: [key], arguments: [second] },
    ]);
  });

  test('allows a completed request to succeed if the Redis lock release fails', async () => {
    const { redis, evaluate } = redisFixture();
    const { request, current } = requestFixture();
    evaluate.mockRejectedValueOnce(new Error('Redis disconnected'));
    const handler = jest.fn();

    await serializeJourneyMutation(redis)(handler)(request, response, jest.fn());

    expect(handler).toHaveBeenCalledTimes(1);
    expect(current.save).not.toHaveBeenCalled();
  });
});

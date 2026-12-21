import { chmod, mkdir, mkdtemp, readdir, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import express from 'express';
import session from 'express-session';
import request from 'supertest';

import { saveSession } from '../../main/journey/session-mutation';
import { FileSessionStore, sessionCleanupInterval, sessionMaxAge } from '../../main/modules/file-session-store';
import { LocalFiles, localFileName } from '../../main/modules/local-files';

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'divsearch-store-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('Private local files', () => {
  test('refuses a shared directory or a symlink as the storage root', async () => {
    const publicDir = join(root, 'public');
    const link = join(root, 'link');
    await mkdir(publicDir, { mode: 0o755 });
    await chmod(publicDir, 0o755);
    await symlink(root, link);
    expect(() => new LocalFiles(publicDir, 'sessions')).toThrow('private directory');
    expect(() => new LocalFiles(link, 'sessions')).toThrow();
  });

  test('refuses storage owned by a different system user', () => {
    const getuid = process.getuid!();
    const user = jest.spyOn(process, 'getuid').mockReturnValue(getuid + 1);
    try {
      expect(() => new LocalFiles(root, 'sessions')).toThrow('private directory owned by the frontend user');
    } finally {
      user.mockRestore();
    }
  });

  test('blocks access and cleanup if the existing storage root becomes public', async () => {
    const files = new LocalFiles(root, 'sessions');
    const directory = join(root, 'sessions');
    await files.write('current', 'private value');
    await chmod(root, 0o755);

    try {
      expect(files.isReady()).toBe(false);
      await expect(files.read('current')).rejects.toThrow('private directory');
      await expect(files.write('other', 'new value')).rejects.toThrow('private directory');
      await expect(files.remove('current')).rejects.toThrow('private directory');
      expect(() => files.removeMatching(() => true)).toThrow('private directory');
      expect(await readdir(directory)).toEqual([localFileName('current')]);
    } finally {
      await chmod(root, 0o700);
    }
    expect(await files.read('current')).toBe('private value');
  });

  test('stores only complete, private files under a hashed key', async () => {
    const first = new LocalFiles(root, 'sessions');
    const key = '../synthetic-user-key';
    const file = join(root, 'sessions', localFileName(key));
    expect(first.isReady()).toBe(true);
    expect(await first.read(key)).toBeUndefined();
    await first.remove(key);
    await first.write(key, 'initial value');
    const second = new LocalFiles(root, 'sessions');
    expect(await second.read(key)).toBe('initial value');
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    await second.write(key, 'updated value');
    expect(await first.read(key)).toBe('updated value');
    expect(await readdir(join(root, 'sessions'))).toEqual([localFileName(key)]);
    await first.remove(key);
    expect(await second.read(key)).toBeUndefined();
  });

  test('reports storage failures and removes an unsuccessful temporary write', async () => {
    const files = new LocalFiles(root, 'sessions');
    const directory = join(root, 'sessions');
    const key = 'synthetic-user-key';
    const file = join(directory, localFileName(key));
    await mkdir(file);
    await expect(files.read(key)).rejects.toThrow();
    await expect(files.write(key, 'initial value')).rejects.toThrow();
    await expect(files.remove(key)).rejects.toThrow();
    expect(await readdir(directory)).toEqual([localFileName(key)]);
    await rm(file, { recursive: true });
    await symlink(join(root, 'missing'), file);
    await expect(files.read(key)).rejects.toThrow();
    await rm(directory, { recursive: true });
    expect(files.isReady()).toBe(false);
    await expect(files.read(key)).rejects.toThrow();
    await expect(files.write(key, 'initial value')).rejects.toThrow();
  });
});

describe('Local Express sessions', () => {
  test('reads a private session across store instances and removes it on destroy', async () => {
    const cookie = new session.Cookie();
    cookie.maxAge = sessionMaxAge;
    const data: session.SessionData = { cookie, csrfToken: 'test-token' };
    const first = new FileSessionStore(new LocalFiles(root, 'sessions'));
    await promisify(first.set).call(first, 'session-id', data);

    const second = new FileSessionStore(new LocalFiles(root, 'sessions'));
    const restored = await promisify(second.get).call(second, 'session-id');
    expect(restored).toMatchObject({ csrfToken: 'test-token' });

    await promisify(second.destroy).call(second, 'session-id');
    expect(await promisify(first.get).call(first, 'session-id')).toBeNull();
  });

  test('keeps an explicitly saved mutation after the original session expiry', async () => {
    const app = express();
    app.use(
      session({
        secret: 'synthetic-test-secret',
        store: new FileSessionStore(new LocalFiles(root, 'sessions')),
        resave: false,
        saveUninitialized: false,
        cookie: { maxAge: sessionMaxAge },
      })
    );
    app.post('/token/:value', async (req, res) => {
      req.session.csrfToken = req.params.value;
      await saveSession(req);
      res.sendStatus(204);
    });
    app.get('/token', (req, res) => {
      res.send(req.session.csrfToken);
    });
    const start = Date.now();
    const time = jest.spyOn(Date, 'now').mockReturnValue(start);

    try {
      const original = await request(app).post('/token/original').expect(204);
      const cookie = original.get('set-cookie')![0].split(';')[0];
      time.mockReturnValue(start + sessionMaxAge - 1000);
      await request(app).post('/token/updated').set('Cookie', cookie).expect(204);
      time.mockReturnValue(start + sessionMaxAge + 1000);
      const resumed = await request(app).get('/token').set('Cookie', cookie).expect(200);
      expect(resumed.text).toBe('updated');
    } finally {
      time.mockRestore();
    }
  });

  test('rejects corrupt files and excludes expired sessions', async () => {
    const files = new LocalFiles(root, 'sessions');
    const store = new FileSessionStore(files);
    await files.write('expired', JSON.stringify({ cookie: { expires: new Date(0).toISOString() } }));
    await files.write('no-expiry', JSON.stringify({ cookie: {} }));
    await files.write('invalid', '{');
    const read = promisify(store.get).bind(store);
    expect(await read('expired')).toBeNull();
    expect(await read('no-expiry')).toEqual({ cookie: {} });
    await expect(read('invalid')).rejects.toThrow(SyntaxError);
  });

  test('rejects a saved session at its exact expiry time', async () => {
    const files = new LocalFiles(root, 'sessions');
    const store = new FileSessionStore(files);
    const expiry = Date.now() + 1000;
    await files.write('at-expiry', JSON.stringify({ cookie: { expires: new Date(expiry).toISOString() } }));
    const clock = jest.spyOn(Date, 'now').mockReturnValue(expiry - 1);
    const read = promisify(store.get).bind(store);
    try {
      expect(await read('at-expiry')).toEqual({ cookie: { expires: new Date(expiry).toISOString() } });
      clock.mockReturnValue(expiry);
      expect(await read('at-expiry')).toBeNull();
    } finally {
      clock.mockRestore();
    }
  });

  test('prunes old sessions and interrupted writes at startup', async () => {
    const sessions = new LocalFiles(root, 'sessions');
    await sessions.write('old-session', '{}');
    await sessions.write('recent-session', '{}');
    const interrupted = join(root, 'sessions', 'c6a5bedf-4981-4f21-986b-83404aa8259f.tmp');
    await writeFile(interrupted, '{}', { mode: 0o600 });
    const old = new Date(0);
    for (const file of [join(root, 'sessions', localFileName('old-session')), interrupted]) {
      await utimes(file, old, old);
    }

    new FileSessionStore(sessions);

    expect(await readdir(join(root, 'sessions'))).toEqual([localFileName('recent-session')]);
  });

  test('keeps unrelated filenames and files still within the retention period', async () => {
    const now = Date.parse('2026-01-03T00:00:00Z');
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
    const directory = join(root, 'sessions');
    const temp = 'c6a5bedf-4981-4f21-986b-83404aa8259f.tmp';
    const sessionFile = localFileName('session-at-cutoff');
    const unrelated = [`backup-${temp}`, `${temp}.keep`, `backup-${sessionFile}`, `${sessionFile}.keep`];
    const cutoff = new Date(now - sessionMaxAge);
    try {
      const files = new LocalFiles(root, 'sessions');
      for (const name of unrelated) {
        const path = join(directory, name);
        await writeFile(path, '{}', { mode: 0o600 });
        await utimes(path, new Date(0), new Date(0));
      }
      for (const name of [temp, sessionFile]) {
        const path = join(directory, name);
        await writeFile(path, '{}', { mode: 0o600 });
        await utimes(path, cutoff, cutoff);
      }

      new FileSessionStore(files);

      expect((await readdir(directory)).sort()).toEqual([...unrelated, temp, sessionFile].sort());
    } finally {
      clock.mockRestore();
    }
  });

  test('cleans expired sessions while running without a browser visiting the expired session', async () => {
    jest.useFakeTimers();
    try {
      const files = new LocalFiles(root, 'sessions');
      const store = new FileSessionStore(files);
      const write = promisify(store.set).bind(store);
      const expired = new session.Cookie();
      expired.maxAge = 1000;
      const active = new session.Cookie();
      active.maxAge = sessionMaxAge;
      await write('expired', { cookie: expired });
      await write('active', { cookie: active });
      await utimes(join(root, 'sessions', localFileName('active')), new Date(0), new Date(0));
      await write('renewed', { cookie: expired });
      await write('renewed', { cookie: active });

      await jest.advanceTimersByTimeAsync(sessionCleanupInterval);

      expect((await readdir(join(root, 'sessions'))).sort()).toEqual(
        [localFileName('active'), localFileName('renewed')].sort()
      );
      const read = promisify(store.get).bind(store);
      expect(await read('expired')).toBeNull();
      expect(await read('active')).not.toBeNull();
      expect(await read('renewed')).not.toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });

  test('continues scheduled cleanup after a filesystem error', async () => {
    jest.useFakeTimers();
    try {
      const files = new LocalFiles(root, 'sessions');
      const store = new FileSessionStore(files);
      const expired = new session.Cookie();
      expired.maxAge = 1000;
      await promisify(store.set).call(store, 'expired', { cookie: expired });
      const unrelated = join(root, 'sessions', 'unrelated-file');
      await writeFile(unrelated, 'keep');
      jest.spyOn(files, 'removeMatching').mockImplementationOnce(() => {
        throw new Error('Synthetic cleanup failure');
      });

      await jest.advanceTimersByTimeAsync(sessionCleanupInterval);
      expect(await files.read('expired')).toBeDefined();
      await jest.advanceTimersByTimeAsync(sessionCleanupInterval);
      expect(await files.read('expired')).toBeUndefined();
      expect(await readdir(join(root, 'sessions'))).toEqual(['unrelated-file']);
    } finally {
      jest.useRealTimers();
    }
  });
});

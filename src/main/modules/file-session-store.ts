import session from 'express-session';

import { LocalFiles } from './local-files';

const { Logger } = require('@hmcts/nodejs-logging');
const logger = Logger.getLogger('file-session-store');

export const sessionMaxAge = 60 * 60 * 1000;
export const sessionCleanupInterval = 5 * 60 * 1000;

function isCurrent(data: session.SessionData): boolean {
  return !data.cookie.expires || Date.parse(String(data.cookie.expires)) > Date.now();
}

export class FileSessionStore extends session.Store {
  private pendingWrite = Promise.resolve();

  constructor(private readonly files: LocalFiles) {
    super();
    this.pruneExpiredSessions();
    setInterval(() => {
      void this.mutateFiles(() => this.pruneExpiredSessions()).catch(() => {
        logger.warn('Could not remove expired DA Search local sessions');
      });
    }, sessionCleanupInterval).unref();
  }

  private mutateFiles(action: () => void | Promise<void>): Promise<void> {
    // Run cleanup between writes so it cannot remove a replacement for an expired record.
    const operation = this.pendingWrite.then(action);
    this.pendingWrite = operation.catch(() => {});
    return operation;
  }

  private pruneExpiredSessions(): void {
    const cutoff = Date.now() - sessionMaxAge;
    this.files.removeMatching((name, modifiedAt, read) => {
      if (/^[a-f0-9-]{36}\.tmp$/.test(name)) {
        return modifiedAt < cutoff;
      }
      if (!/^[a-f0-9]{64}\.json$/.test(name)) {
        return false;
      }

      const raw = read();
      try {
        const data = JSON.parse(raw) as session.SessionData | null;
        if (data?.cookie?.expires) {
          return !isCurrent(data);
        }
      } catch {
        // Use the file age when the cookie expiry cannot be read.
      }
      return modifiedAt < cutoff;
    });
  }

  get(id: string, callback: (error?: unknown, data?: session.SessionData | null) => void): void {
    void this.files
      .read(id)
      .then(raw => {
        const data = raw === undefined ? null : (JSON.parse(raw) as session.SessionData);
        return data && isCurrent(data) ? data : null;
      })
      .then(data => callback(undefined, data), callback);
  }

  set(id: string, data: session.SessionData, callback?: (error?: unknown) => void): void {
    const value = JSON.stringify(data);
    void this.mutateFiles(() => this.files.write(id, value)).then(() => callback?.(), callback);
  }

  destroy(id: string, callback?: (error?: unknown) => void): void {
    void this.mutateFiles(() => this.files.remove(id)).then(() => callback?.(), callback);
  }
}

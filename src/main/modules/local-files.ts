import { createHash, randomUUID } from 'node:crypto';
import { closeSync, constants, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, unlinkSync } from 'node:fs';
import { open, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';

export function localFileName(key: string): string {
  return createHash('sha256').update(key).digest('hex') + '.json';
}

function requirePrivateDirectory(path: string): void {
  const directory = lstatSync(path, { throwIfNoEntry: false });
  if (!directory?.isDirectory() || (directory.mode & 0o777) !== 0o700 || directory.uid !== process.getuid?.()) {
    throw new Error('The DA Search local store must be a private directory owned by the frontend user');
  }
}

function missing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === 'ENOENT';
}

export class LocalFiles {
  private readonly directory: string;

  constructor(
    private readonly root: string,
    name: string
  ) {
    mkdirSync(root, { recursive: true, mode: 0o700 });
    requirePrivateDirectory(root);
    this.directory = join(root, name);
    mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    this.checkDirectory();
  }

  private checkDirectory(): void {
    requirePrivateDirectory(this.root);
    requirePrivateDirectory(this.directory);
  }

  isReady(): boolean {
    try {
      this.checkDirectory();
      return true;
    } catch {
      return false;
    }
  }

  async read(key: string): Promise<string | undefined> {
    this.checkDirectory();
    const file = await open(join(this.directory, localFileName(key)), constants.O_RDONLY | constants.O_NOFOLLOW).catch(
      error => {
        if (!missing(error)) {
          throw error;
        }
        // A missing file is only an empty record if the store is still available.
        this.checkDirectory();
      }
    );
    if (!file) {
      return undefined;
    }
    try {
      return await file.readFile('utf8');
    } finally {
      await file.close();
    }
  }

  async write(key: string, value: string): Promise<void> {
    this.checkDirectory();
    const temporary = join(this.directory, randomUUID() + '.tmp');
    const file = await open(temporary, 'wx', 0o600);
    try {
      try {
        await file.writeFile(value, 'utf8');
        await file.sync();
      } finally {
        await file.close();
      }
      await rename(temporary, join(this.directory, localFileName(key)));
      const directory = await open(this.directory, 'r');
      try {
        await directory.sync();
      } finally {
        await directory.close();
      }
    } catch (error) {
      await unlink(temporary).catch(() => {});
      throw error;
    }
  }

  async remove(key: string): Promise<void> {
    this.checkDirectory();
    await unlink(join(this.directory, localFileName(key))).catch(error => {
      if (!missing(error)) {
        throw error;
      }
      this.checkDirectory();
    });
  }

  removeMatching(matches: (name: string, modifiedAt: number, read: () => string) => boolean): void {
    this.checkDirectory();
    for (const name of readdirSync(this.directory)) {
      const file = join(this.directory, name);
      const info = lstatSync(file, { throwIfNoEntry: false });
      if (
        info?.isFile() &&
        matches(name, info.mtimeMs, () => {
          const descriptor = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW);
          try {
            return readFileSync(descriptor, 'utf8');
          } finally {
            closeSync(descriptor);
          }
        })
      ) {
        unlinkSync(file);
      }
    }
  }
}

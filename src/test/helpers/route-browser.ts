import { Agent, createServer } from 'node:http';
import { promisify } from 'node:util';

import type { Express } from 'express';
import request from 'supertest';

type Browser = ReturnType<typeof request.agent>;

export function routeBrowser(app: Express): () => Browser {
  const server = createServer(app);
  const transport = new Agent({ keepAlive: true });

  beforeAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        server.off('error', reject);
        resolve();
      });
    });
  });

  afterAll(async () => {
    transport.destroy();
    if (server.listening) {
      await promisify(server.close).call(server);
    }
  });

  // Browser sessions keep separate cookie jars while sharing the loopback connections.
  return () => request.agent(server).use((req: request.Test) => req.agent(transport));
}

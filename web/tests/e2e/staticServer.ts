import { cp, mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};

export type StaticSite = { url: string; dir: string; close: () => Promise<void> };

/**
 * Serves a private copy of dist the way Caddy does in production (no-cache everywhere except hashed
 * assets, SPA fallback to index.html), so a test can change sw.js to simulate a new deploy.
 */
export async function serveDistCopy(distDir: string): Promise<StaticSite> {
  const dir = await mkdtemp(join(tmpdir(), 'shisha-dist-'));
  await cp(distDir, dir, { recursive: true });

  const server: Server = createServer((req, res) => {
    void (async () => {
      const path = normalize(decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname));
      let file = join(dir, path);
      let body: Buffer;
      try {
        body = await readFile(file);
      } catch {
        if (path.startsWith('/assets/') || path.startsWith('/api/')) {
          res.writeHead(404).end();
          return;
        }
        file = join(dir, 'index.html');
        body = await readFile(file);
      }
      res.writeHead(200, {
        'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream',
        'Cache-Control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
      });
      res.end(body);
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    dir,
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(dir, { recursive: true, force: true });
    },
  };
}

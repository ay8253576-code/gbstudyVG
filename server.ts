import express from 'express';
import type {Request, Response} from 'express';
import fs from 'node:fs';
import path from 'node:path';
import {Readable} from 'node:stream';
import type {ReadableStream as NodeReadableStream} from 'node:stream/web';
import {fileURLToPath} from 'node:url';

const UPSTREAM_ORIGIN = 'https://silent-king-0cea.pramodkumarsjhh.workers.dev';
const BRAND_NAME = 'GB STUDY';
const BRAND_ICON_URL = 'https://www.gbstudys.cc.cd/assets/aistudio/gb-study-icon_5c58945d.png';
const MAX_BODY_BYTES = 10 * 1024 * 1024;
const CONNECT_TIMEOUT_MS = 30_000;

const STREAM_PATH = '/__s';
const ALLOWED_STREAM_SUFFIXES = ['.b-cdn.net', '.bunnycdn.com', '.b-cdn.com'];
// BunnyCDN rejects spoofed upstream Referer/Origin with 403; try empty headers first.
const REFERER_CANDIDATES = ['', `${UPSTREAM_ORIGIN}/`, 'https://www.vidyagram.com/'];
const TOKEN_PARAMS = ['token', 'token_path', 'expires'];

const PROXIED_API_PATHS = new Set([
  '/batches.php',
  '/api.php',
  '/play.php',
  '/auth.php',
  '/key1.php',
]);

const FORWARDED_REQUEST_HEADERS = [
  'accept',
  'accept-language',
  'authorization',
  'content-type',
  'cookie',
  'if-modified-since',
  'if-none-match',
  'if-range',
  'range',
  'user-agent',
  'x-auth-token',
  'x-requested-with',
] as const;

const SKIPPED_RESPONSE_HEADERS = new Set([
  'connection',
  'content-encoding',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'set-cookie',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'x-frame-options',
]);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const distDir = path.resolve(__dirname, 'dist');
const distIndexPath = path.join(distDir, 'index.html');

function buildUpstreamUrl(rawOriginalUrl: string): URL | null {
  if (!rawOriginalUrl.startsWith('/') || rawOriginalUrl.startsWith('//')) {
    return null;
  }
  const pathOnly = rawOriginalUrl.split(/[?#]/, 1)[0] ?? '/';
  if (pathOnly.includes('\\')) {
    return null;
  }
  try {
    const resolved = new URL(rawOriginalUrl, UPSTREAM_ORIGIN);
    if (resolved.protocol !== 'https:' || resolved.origin !== UPSTREAM_ORIGIN) {
      return null;
    }
    return resolved;
  } catch {
    return null;
  }
}

function rewriteLocationHeader(locationValue: string): string | null {
  const trimmed = locationValue.trim();
  if (!trimmed) {
    return null;
  }
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed, UPSTREAM_ORIGIN);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    if (parsed.origin === UPSTREAM_ORIGIN) {
      return `${parsed.pathname}${parsed.search}${parsed.hash}`;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function rewriteSetCookie(cookieHeader: string): string {
  return cookieHeader
    .split(';')
    .filter((part) => !part.trim().toLowerCase().startsWith('domain='))
    .join(';');
}

function readRawBody(req: Request): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;

    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      resolve(Buffer.concat(chunks));
    });

    req.on('error', (err) => {
      reject(err);
    });
  });
}

function b64uEncode(value: string): string {
  return Buffer.from(value, 'utf8').toString('base64url');
}

function b64uDecode(value: string): string {
  return Buffer.from(value, 'base64url').toString('utf8');
}

function isAllowedStreamUrl(url: URL): boolean {
  if (url.protocol !== 'https:') {
    return false;
  }
  if (url.origin === UPSTREAM_ORIGIN) {
    return true;
  }
  const host = url.hostname.toLowerCase();
  return ALLOWED_STREAM_SUFFIXES.some((suffix) => host.endsWith(suffix));
}

function buildStreamUrl(rawUrl: string, courseId: string, videoId: string): string {
  let qs = '';
  if (courseId) {
    qs += `&c=${encodeURIComponent(courseId)}`;
  }
  if (videoId) {
    qs += `&v=${encodeURIComponent(videoId)}`;
  }
  return `${STREAM_PATH}?u=${b64uEncode(rawUrl)}${qs}`;
}

function buildHlsProxyUrl(rawUrl: string): string {
  return `/hlsproxy.php?url=${encodeURIComponent(rawUrl)}`;
}

function rewriteM3u8(
  text: string,
  base: URL,
  courseId: string,
  videoId: string,
  mode: 'stream' | 'hlsproxy'
): string {
  const toProxy = (raw: string): string => {
    let absolute: URL;
    try {
      absolute = new URL(raw, base);
    } catch {
      return raw;
    }
    if (!absolute.search) {
      for (const key of TOKEN_PARAMS) {
        const value = base.searchParams.get(key);
        if (value) {
          absolute.searchParams.set(key, value);
        }
      }
    }
    return mode === 'hlsproxy'
      ? buildHlsProxyUrl(absolute.toString())
      : buildStreamUrl(absolute.toString(), courseId, videoId);
  };

  return text
    .split('\n')
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) {
        return line;
      }
      if (trimmed.startsWith('#')) {
        return line.replace(/URI="([^"]+)"/g, (_match, uri: string) => `URI="${toProxy(uri)}"`);
      }
      return toProxy(trimmed);
    })
    .join('\n');
}

async function refreshStreamUrl(courseId: string, videoId: string): Promise<URL | null> {
  try {
    const res = await fetch(
      `${UPSTREAM_ORIGIN}/play.php?course_id=${encodeURIComponent(courseId)}&video_id=${encodeURIComponent(videoId)}`,
      {headers: {accept: 'application/json'}, redirect: 'follow'}
    );
    if (!res.ok) {
      return null;
    }
    const payload = (await res.json()) as {data?: {url?: string}};
    const freshUrl = payload?.data?.url;
    return freshUrl ? new URL(freshUrl) : null;
  } catch {
    return null;
  }
}

function streamFetch(
  target: URL,
  req: Request,
  referer: string,
  signal?: AbortSignal
): Promise<globalThis.Response> {
  const headers = new Headers();
  if (referer) {
    headers.set('referer', referer);
    headers.set('origin', new URL(referer).origin);
  }
  headers.set('accept', '*/*');
  headers.set('accept-encoding', 'identity');
  const ua = req.headers['user-agent'];
  if (typeof ua === 'string' && ua) {
    headers.set('user-agent', ua);
  }
  const range = req.headers.range;
  if (typeof range === 'string' && range) {
    headers.set('range', range);
  }
  const method = req.method.toUpperCase() === 'HEAD' ? 'HEAD' : 'GET';
  return fetch(target.toString(), {method, headers, redirect: 'follow', signal});
}

async function proxyStreamTarget(
  req: Request,
  res: Response,
  target: URL,
  courseId: string,
  videoId: string,
  mode: 'stream' | 'hlsproxy'
): Promise<void> {
  if (!isAllowedStreamUrl(target)) {
    res.status(403).json({error: 'Host not allowed.'});
    return;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => {
    controller.abort();
  }, CONNECT_TIMEOUT_MS);

  const onClientClose = (): void => {
    if (!res.writableEnded) {
      controller.abort();
    }
  };
  res.on('close', onClientClose);

  try {
    let upstreamRes: globalThis.Response | null = null;
    for (const referer of REFERER_CANDIDATES) {
      try {
        const attempt = await streamFetch(target, req, referer, controller.signal);
        if (attempt.status !== 403 && attempt.status !== 401) {
          upstreamRes = attempt;
          break;
        }
        upstreamRes = attempt;
      } catch {
        if (controller.signal.aborted) {
          break;
        }
      }
    }

    if ((!upstreamRes || upstreamRes.status === 403 || upstreamRes.status === 401) && courseId && videoId) {
      const fresh = await refreshStreamUrl(courseId, videoId);
      if (fresh && fresh.pathname === target.pathname) {
        for (const key of TOKEN_PARAMS) {
          const value = fresh.searchParams.get(key);
          if (value) {
            target.searchParams.set(key, value);
          }
        }
        for (const referer of REFERER_CANDIDATES) {
          try {
            const attempt = await streamFetch(target, req, referer, controller.signal);
            upstreamRes = attempt;
            if (attempt.status !== 403 && attempt.status !== 401) {
              break;
            }
          } catch {
            if (controller.signal.aborted) {
              break;
            }
          }
        }
      }
    }

    clearTimeout(timeoutId);

    if (!upstreamRes) {
      if (!res.headersSent && !res.writableEnded) {
        res.status(502).json({error: 'Stream unavailable.'});
      }
      return;
    }

    const contentType = (upstreamRes.headers.get('content-type') || '').toLowerCase();
    const isPlaylist =
      contentType.includes('mpegurl') || target.pathname.toLowerCase().endsWith('.m3u8');

    res.status(upstreamRes.status);

    if (req.method.toUpperCase() === 'HEAD') {
      for (const header of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified']) {
        const value = upstreamRes.headers.get(header);
        if (value) {
          res.setHeader(header, value);
        }
      }
      res.end();
      return;
    }

    if (isPlaylist && upstreamRes.ok) {
      const text = await upstreamRes.text();
      const rewritten = rewriteM3u8(text, target, courseId, videoId, mode);
      const buf = Buffer.from(rewritten, 'utf8');
      res.setHeader('content-type', 'application/vnd.apple.mpegurl; charset=utf-8');
      res.setHeader('content-length', String(buf.byteLength));
      res.setHeader('cache-control', 'private, max-age=5');
      res.end(buf);
      return;
    }

    for (const header of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified']) {
      const value = upstreamRes.headers.get(header);
      if (value) {
        res.setHeader(header, value);
      }
    }
    res.setHeader('cache-control', 'private, max-age=600');

    if (!upstreamRes.body) {
      res.end();
      return;
    }

    const nodeStream = Readable.fromWeb(upstreamRes.body as NodeReadableStream<Uint8Array>);
    nodeStream.on('error', () => {
      if (!res.headersSent) {
        res.status(502).end();
      } else {
        res.end();
      }
    });
    res.on('close', () => {
      nodeStream.destroy();
    });
    nodeStream.pipe(res);
  } catch {
    clearTimeout(timeoutId);
    if (!res.headersSent && !res.writableEnded && !res.destroyed) {
      res.status(502).json({error: 'Stream unavailable.'});
    }
  } finally {
    clearTimeout(timeoutId);
    res.off('close', onClientClose);
  }
}

async function handleStream(req: Request, res: Response): Promise<void> {
  res.setHeader('access-control-allow-origin', '*');
  res.setHeader('access-control-expose-headers', 'content-length, content-range, accept-ranges');

  const raw = typeof req.query.u === 'string' ? req.query.u : '';
  if (!raw) {
    res.status(400).json({error: 'Missing stream url.'});
    return;
  }

  let target: URL;
  try {
    target = new URL(b64uDecode(raw));
  } catch {
    res.status(400).json({error: 'Invalid stream url.'});
    return;
  }

  const courseId = typeof req.query.c === 'string' ? req.query.c : '';
  const videoId = typeof req.query.v === 'string' ? req.query.v : '';
  await proxyStreamTarget(req, res, target, courseId, videoId, 'stream');
}

async function handleHlsProxy(req: Request, res: Response): Promise<void> {
  res.setHeader('access-control-allow-origin', '*');
  res.setHeader('access-control-expose-headers', 'content-length, content-range, accept-ranges');

  const raw = typeof req.query.url === 'string' ? req.query.url.trim() : '';
  if (!raw) {
    res.status(400).json({error: 'Missing url parameter.'});
    return;
  }

  let target: URL;
  try {
    target = new URL(raw);
  } catch {
    res.status(400).json({error: 'Invalid url parameter.'});
    return;
  }

  for (const key of TOKEN_PARAMS) {
    const queryVal = typeof req.query[key] === 'string' ? req.query[key].trim() : '';
    if (queryVal && !target.searchParams.has(key)) {
      target.searchParams.set(key, queryVal);
    }
  }

  const courseId =
    typeof req.query.course_id === 'string'
      ? req.query.course_id
      : typeof req.query.courseId === 'string'
        ? req.query.courseId
        : '';
  const videoId =
    typeof req.query.video_id === 'string'
      ? req.query.video_id
      : typeof req.query.videoId === 'string'
        ? req.query.videoId
        : '';

  await proxyStreamTarget(req, res, target, courseId, videoId, 'hlsproxy');
}

async function handleApiProxy(req: Request, res: Response): Promise<void> {
  const targetUrl = buildUpstreamUrl(req.originalUrl);
  if (!targetUrl) {
    res.status(400).json({error: 'Invalid request path.'});
    return;
  }

  const method = req.method.toUpperCase();
  const hasBody = method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS';

  let requestBody: Buffer | undefined;
  if (hasBody) {
    try {
      requestBody = await readRawBody(req);
    } catch (err) {
      if (err instanceof Error && err.message === 'PAYLOAD_TOO_LARGE') {
        res.status(413).json({error: 'Request payload too large.'});
        return;
      }
      res.status(400).json({error: 'Unable to read request body.'});
      return;
    }
  }

  const outboundHeaders = new Headers();
  for (const name of FORWARDED_REQUEST_HEADERS) {
    const value = req.headers[name];
    if (typeof value === 'string' && value.length > 0) {
      outboundHeaders.set(name, value);
    } else if (Array.isArray(value) && value.length > 0) {
      outboundHeaders.set(name, value.join(', '));
    }
  }
  outboundHeaders.set('accept-encoding', 'identity');

  const controller = new AbortController();
  const timeoutId = setTimeout(() => {
    controller.abort();
  }, CONNECT_TIMEOUT_MS);

  const onClientClose = (): void => {
    if (!res.writableEnded) {
      controller.abort();
    }
  };
  res.on('close', onClientClose);

  try {
    const upstreamRes = await fetch(targetUrl.toString(), {
      method,
      headers: outboundHeaders,
      body: requestBody && requestBody.length > 0 ? new Uint8Array(requestBody) : undefined,
      redirect: 'manual',
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    res.status(upstreamRes.status);

    upstreamRes.headers.forEach((value, key) => {
      const lower = key.toLowerCase();
      if (SKIPPED_RESPONSE_HEADERS.has(lower)) {
        return;
      }
      if (lower === 'location') {
        const rewritten = rewriteLocationHeader(value);
        if (rewritten) {
          res.setHeader('location', rewritten);
        }
        return;
      }
      res.setHeader(key, value);
    });

    const setCookies =
      typeof upstreamRes.headers.getSetCookie === 'function'
        ? upstreamRes.headers.getSetCookie()
        : [];
    if (setCookies.length > 0) {
      res.setHeader('set-cookie', setCookies.map(rewriteSetCookie));
    }

    if (method === 'HEAD' || upstreamRes.status === 204 || upstreamRes.status === 304) {
      res.end();
      return;
    }

    if (!upstreamRes.body) {
      res.end();
      return;
    }

    const nodeStream = Readable.fromWeb(upstreamRes.body as NodeReadableStream<Uint8Array>);
    nodeStream.on('error', () => {
      if (!res.headersSent) {
        res.status(502).end();
      } else {
        res.end();
      }
    });
    res.on('close', () => {
      nodeStream.destroy();
    });
    nodeStream.pipe(res);
  } catch (err) {
    clearTimeout(timeoutId);
    if (res.headersSent || res.writableEnded) {
      return;
    }
    const isAbort = err instanceof Error && err.name === 'AbortError';
    if (isAbort && res.destroyed) {
      return;
    }
    res.status(502).json({error: 'Upstream service temporarily unavailable.'});
  } finally {
    res.off('close', onClientClose);
  }
}

async function startServer(): Promise<void> {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', true);

  const setCorsPreflight = (_req: Request, res: Response): void => {
    res.setHeader('access-control-allow-origin', '*');
    res.setHeader('access-control-allow-headers', 'range, content-type');
    res.setHeader('access-control-allow-methods', 'GET, HEAD, OPTIONS');
    res.status(204).end();
  };

  app.get(['/favicon.ico', '/apple-touch-icon.png'], (_req, res) => {
    res.redirect(302, BRAND_ICON_URL);
  });

  app.options(STREAM_PATH, setCorsPreflight);
  app.get(STREAM_PATH, (req, res) => {
    void handleStream(req, res);
  });
  app.head(STREAM_PATH, (req, res) => {
    void handleStream(req, res);
  });

  app.options('/hlsproxy.php', setCorsPreflight);
  app.get('/hlsproxy.php', (req, res) => {
    void handleHlsProxy(req, res);
  });
  app.head('/hlsproxy.php', (req, res) => {
    void handleHlsProxy(req, res);
  });

  app.use((req, res, next) => {
    if (PROXIED_API_PATHS.has(req.path)) {
      void handleApiProxy(req, res);
      return;
    }
    next();
  });

  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(distIndexPath);

  if (isProd) {
    app.use(express.static(distDir, {index: false}));
    app.use((_req, res) => {
      res.sendFile(distIndexPath);
    });
  } else {
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {middlewareMode: true},
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`${BRAND_NAME} server listening on http://0.0.0.0:${port}`);
  });
}

void startServer();
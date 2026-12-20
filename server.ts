import 'dotenv/config';
import express, {type NextFunction, type Request, type Response} from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import {Readable} from 'node:stream';

const PORT = Number(process.env.PORT) || 3000;

// Hardcoded upstream allowlist — prevents open proxy / SSRF
const PORTAL_ORIGIN = 'https://bat.unuverse.workers.dev';
const VG_ORIGIN = 'https://bat.vidya1.workers.dev';
const VG_API_ORIGIN = 'https://batvidyagram.lovable.app';
const VG_DIRECT_API = 'https://backend.vidyagramar.com/api';
const VG_ROTATION_ORIGINS = [
  'https://bat.vidya1.workers.dev',
  'https://batvidyagram.lovable.app',
];
const LOCAL_ICON_FILE = path.resolve(process.cwd(), 'public/assets/aistudio/GB_STUDY_84f9063c.jpeg');
const ICON_SOURCE_URL = 'https://pwgbstudy.ai.studio/assets/aistudio/GB_STUDY_84f9063c.jpeg';
const BRAND_NAME = 'GB STUDY';
const ICON_PATH = '/assets/aistudio/GB_STUDY_84f9063c.jpeg';

const CACHE_DIR = path.resolve(process.cwd(), '.cache');
const CACHE_FILE = path.join(CACHE_DIR, 'gb-study-cache.json');
const MAX_CACHE_ENTRIES = 15000;
const VG_COOKIE_NAME = 'gb_vg_sid';

const STRIPPED_RESPONSE_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'content-encoding',
  'content-length',
  'x-frame-options',
  'content-security-policy',
  'content-security-policy-report-only',
  'cross-origin-embedder-policy',
  'cross-origin-opener-policy',
  'cross-origin-resource-policy',
]);

interface CachedIcon {
  buffer: Buffer;
  contentType: string;
  fetchedAt: number;
}

interface CacheEntry {
  status: number;
  contentType: string;
  body: string;
  storedAt: number;
  softTtlMs: number;
  expiresAt?: number;
}

let iconCache: CachedIcon | null = null;
let iconFetchInFlight: Promise<CachedIcon> | null = null;

const apiCache = new Map<string, CacheEntry>();
const inFlightRequests = new Map<string, Promise<CacheEntry | null>>();
let cacheFlushTimer: ReturnType<typeof setTimeout> | null = null;

// Circuit breaker per upstream origin when rate-limited / down
const upstreamCooldownUntil = new Map<string, number>();

interface VgSession {
  token: string;
  userId: string;
  name: string;
  createdAt: number;
}

const vgSessions = new Map<string, VgSession>();

interface DirectCourseMeta {
  id: string;
  title: string;
  image?: string;
  isLive: boolean;
  isFree: boolean;
}

interface LiveClassPayload {
  classId: string;
  batchId: string;
  batchName: string;
  batchImage?: string;
  subjectId: string;
  subjectName: string;
  chapterId: string;
  chapterName: string;
  title: string;
  teacherName?: string;
  image?: string;
  streamStatus: 'live' | 'upcoming' | 'ended';
  isBlinking: boolean;
  isLive: boolean;
  hasPlayback: boolean;
  startDate?: string;
  endDate?: string;
  duration?: string | number;
  viewCount?: number;
  videoToken?: string;
  videoUrl?: string;
  pdfs: Array<{pdf_id: string; pdf_title: string; pdf_url: string; date?: string}>;
  alsoInBatches?: string[];
}

interface CourseTestPayload {
  testId: string;
  assignmentId?: string;
  title: string;
  sectionName: string;
  topicName?: string;
  customTag?: string;
  durationMinutes: number;
  totalQuestions: number;
  marks: number;
  negativeMarks: number;
  isFree: boolean;
  pattern?: string;
  startDate?: string;
  batchId: string;
  batchName: string;
  source: 'course-tests' | 'class-test';
}

let directCoursesCache: {items: DirectCourseMeta[]; fetchedAt: number} | null = null;
let directCoursesInFlight: Promise<DirectCourseMeta[]> | null = null;
const courseClassTestsCache = new Map<string, CourseTestPayload[]>();
const courseLiveClassesCache = new Map<string, LiveClassPayload[]>();
let globalLiveCache: {items: LiveClassPayload[]; fetchedAt: number} | null = null;
let globalLiveInFlight: Promise<LiveClassPayload[]> | null = null;
let globalTestsCache: {items: CourseTestPayload[]; fetchedAt: number} | null = null;
let globalTestsInFlight: Promise<CourseTestPayload[]> | null = null;

function parseCookie(req: Request, name: string): string {
  const raw = req.headers.cookie;
  if (!raw) return '';
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    if (k === name) {
      try {
        return decodeURIComponent(part.slice(idx + 1).trim());
      } catch {
        return part.slice(idx + 1).trim();
      }
    }
  }
  return '';
}

function getVgSession(req: Request): VgSession | null {
  const sid = parseCookie(req, VG_COOKIE_NAME);
  if (!sid) return null;
  const sess = vgSessions.get(sid);
  if (!sess) return null;
  if (Date.now() - sess.createdAt > 7 * 24 * 60 * 60 * 1000) {
    vgSessions.delete(sid);
    return null;
  }
  return sess;
}

function getVgTokenForReq(req: Request): string {
  const headerTok = typeof req.headers['x-vg-token'] === 'string' ? req.headers['x-vg-token'].trim() : '';
  if (headerTok) return headerTok;
  return getVgSession(req)?.token || '';
}

function setVgSessionCookie(res: Response, sid: string): void {
  res.setHeader(
    'Set-Cookie',
    `${VG_COOKIE_NAME}=${encodeURIComponent(sid)}; Path=/; Max-Age=${7 * 24 * 60 * 60}; HttpOnly; Secure; SameSite=None; Partitioned`
  );
}

function clearVgSessionCookie(res: Response): void {
  res.setHeader(
    'Set-Cookie',
    `${VG_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=None; Partitioned`
  );
}

function isSafeSameOriginMutation(req: Request): boolean {
  if (req.headers['x-requested-with'] === 'XMLHttpRequest') return true;
  const origin = req.get('origin');
  const host = (req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim();
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

function loadDiskCache(): void {
  try {
    if (!fs.existsSync(CACHE_FILE)) return;
    const raw = fs.readFileSync(CACHE_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Record<string, CacheEntry>;
    if (!parsed || typeof parsed !== 'object') return;
    for (const [k, v] of Object.entries(parsed)) {
      if (v && typeof v.body === 'string' && typeof v.storedAt === 'number') {
        if (k === 'cds:batches') {
          try {
            const jb = JSON.parse(v.body) as {batches?: Array<Record<string, unknown>>; curatedFirst?: boolean};
            if (
              !Array.isArray(jb.batches) ||
              jb.batches.length < 50 ||
              !jb.curatedFirst ||
              !jb.batches[0]?.playability
            ) {
              continue;
            }
          } catch {
            continue;
          }
        }
        if (
          (k.startsWith('cds:subjects:') || k.startsWith('cds:chapters:') || k.startsWith('cds:lectures:')) &&
          v.body.includes('"source":"vidyagram-direct')
        ) {
          continue;
        }
        if (k.startsWith('cds:video:') && v.status >= 400) {
          continue;
        }
        apiCache.set(k, v);
      }
    }
  } catch {
    // ignore corrupt cache file
  }
}

function scheduleDiskFlush(): void {
  if (cacheFlushTimer) return;
  cacheFlushTimer = setTimeout(() => {
    cacheFlushTimer = null;
    try {
      fs.mkdirSync(CACHE_DIR, {recursive: true});
      // Trim oldest entries if over limit
      if (apiCache.size > MAX_CACHE_ENTRIES) {
        const sorted = [...apiCache.entries()].sort((a, b) => a[1].storedAt - b[1].storedAt);
        const removeCount = apiCache.size - MAX_CACHE_ENTRIES;
        for (let i = 0; i < removeCount; i += 1) {
          apiCache.delete(sorted[i][0]);
        }
      }
      const obj: Record<string, CacheEntry> = {};
      for (const [k, v] of apiCache.entries()) {
        // Persist non-ephemeral catalog/hierarchy data (skip short-lived auth tokens)
        if (!k.startsWith('auth:')) {
          obj[k] = v;
        }
      }
      fs.writeFileSync(CACHE_FILE, JSON.stringify(obj), 'utf8');
    } catch {
      // non-fatal
    }
  }, 1200);
}

loadDiskCache();

async function getBrandIcon(): Promise<CachedIcon> {
  const now = Date.now();
  if (iconCache && now - iconCache.fetchedAt < 24 * 60 * 60 * 1000) {
    return iconCache;
  }
  if (iconFetchInFlight) {
    return iconFetchInFlight;
  }
  iconFetchInFlight = (async () => {
    if (fs.existsSync(LOCAL_ICON_FILE)) {
      const buf = fs.readFileSync(LOCAL_ICON_FILE);
      const cached: CachedIcon = {
        buffer: buf,
        contentType: 'image/jpeg',
        fetchedAt: Date.now(),
      };
      iconCache = cached;
      return cached;
    }
    const res = await fetch(ICON_SOURCE_URL, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; GBStudyProxy/1.0)',
        Accept: 'image/jpeg,image/png,image/*;q=0.8',
      },
    });
    if (!res.ok) {
      throw new Error(`Failed to fetch brand icon: ${res.status}`);
    }
    const arrayBuffer = await res.arrayBuffer();
    const cached: CachedIcon = {
      buffer: Buffer.from(arrayBuffer),
      contentType: res.headers.get('content-type') || 'image/jpeg',
      fetchedAt: Date.now(),
    };
    iconCache = cached;
    return cached;
  })().finally(() => {
    iconFetchInFlight = null;
  });
  return iconFetchInFlight;
}

function buildSafeUpstreamUrl(baseOrigin: string, rawPathAndQuery: string): URL {
  const normalizedPath = rawPathAndQuery.startsWith('/') ? rawPathAndQuery : `/${rawPathAndQuery}`;
  const target = new URL(normalizedPath, baseOrigin);
  if (target.origin !== baseOrigin) {
    throw new Error('Disallowed upstream origin');
  }
  return target;
}

function isDisallowedHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!h || h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) {
    return true;
  }
  const ipVer = net.isIP(h);
  if (ipVer === 4) {
    const parts = h.split('.').map(Number);
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127 || a >= 224) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  } else if (ipVer === 6) {
    if (h.startsWith('::ffff:')) {
      const mapped = h.slice('::ffff:'.length);
      if (net.isIP(mapped) === 4) {
        return isDisallowedHost(mapped);
      }
      return true;
    }
    if (
      h === '::1' ||
      h === '::' ||
      h.startsWith('fe80:') ||
      h.startsWith('fc') ||
      h.startsWith('fd') ||
      h.startsWith('ff')
    ) {
      return true;
    }
  }
  return false;
}

function parseSafeExternalUrl(raw: string): URL {
  const parsed = new URL(raw);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Disallowed URL scheme');
  }
  if (isDisallowedHost(parsed.hostname)) {
    throw new Error('Disallowed internal host');
  }
  return parsed;
}

function decodeMediaTargetFromReq(req: Request): {targetUrl: string; dk: string} {
  const dk = typeof req.query.dk === 'string' ? req.query.dk : '';
  const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
  if (rawUrl) {
    return {targetUrl: rawUrl, dk};
  }
  const u = typeof req.query.u === 'string' ? req.query.u.trim() : '';
  if (u) {
    const b64 = u.replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64.padEnd(b64.length + ((4 - (b64.length % 4)) % 4), '=');
    const decoded = Buffer.from(padded, 'base64').toString('utf8').trim();
    return {targetUrl: decoded, dk};
  }
  return {targetUrl: '', dk};
}

function encodeBase64Url(input: string): string {
  return Buffer.from(input, 'utf8')
    .toString('base64')
    .replace(/=+$/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function resolvePlaylistUri(uri: string, playlistUrl: URL): string {
  const resolved = new URL(uri, playlistUrl);
  // Preserve BunnyCDN / signed query params when relative playlist entries omit them
  if (!resolved.search && playlistUrl.search) {
    resolved.search = playlistUrl.search;
  }
  return `/api/media-proxy?u=${encodeBase64Url(resolved.toString())}`;
}

function rewriteM3u8Manifest(manifest: string, playlistUrl: URL): string {
  return manifest
    .split('\n')
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith('#')) {
        // Rewrite URI="..." inside #EXT-X-KEY, #EXT-X-MEDIA, #EXT-X-MAP, etc.
        return line.replace(/URI="([^"]+)"/gi, (_m, uri: string) => {
          try {
            return `URI="${resolvePlaylistUri(uri, playlistUrl)}"`;
          } catch {
            return `URI="${uri}"`;
          }
        });
      }
      try {
        return resolvePlaylistUri(trimmed, playlistUrl);
      } catch {
        return line;
      }
    })
    .join('\n');
}

async function fetchWithSafeRedirects(
  initialUrl: URL,
  headers: Headers,
  maxRedirects = 5
): Promise<{response: globalThis.Response; finalUrl: URL}> {
  let currentUrl = initialUrl;
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    if (isDisallowedHost(currentUrl.hostname)) {
      throw new Error('Blocked redirect host');
    }
    const res = await fetch(currentUrl, {
      method: 'GET',
      headers,
      redirect: 'manual',
      signal: AbortSignal.timeout(20_000),
    });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) return {response: res, finalUrl: currentUrl};
      currentUrl = parseSafeExternalUrl(new URL(loc, currentUrl).toString());
      continue;
    }
    return {response: res, finalUrl: currentUrl};
  }
  throw new Error('Too many redirects');
}

function copySafeHeaders(upstream: globalThis.Response, res: Response, preserveLength = false): void {
  upstream.headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (STRIPPED_RESPONSE_HEADERS.has(lower)) {
      if (preserveLength && lower === 'content-length') {
        res.setHeader(key, value);
      }
      return;
    }
    if (lower === 'set-cookie') {
      return;
    }
    res.setHeader(key, value);
  });
}

function getForwardedHeaders(req: Request, spoofOrigin?: string, spoofReferer?: string): Headers {
  const headers = new Headers();
  const forwardKeys = [
    'accept',
    'accept-language',
    'content-type',
    'range',
    'if-range',
    'if-none-match',
    'if-modified-since',
    'x-gb-token',
    'x-vg-token',
    'x-vg-key',
    'x-tsr-serverfn',
    'authorization',
    'apikey',
  ];
  for (const key of forwardKeys) {
    const val = req.headers[key];
    if (typeof val === 'string' && val.length > 0) {
      headers.set(key, val);
    }
  }
  headers.set('accept-encoding', 'identity');
  headers.set('user-agent', req.get('user-agent') || 'Mozilla/5.0');
  if (spoofOrigin) {
    headers.set('origin', spoofOrigin);
  }
  if (spoofReferer) {
    headers.set('referer', spoofReferer);
  }
  return headers;
}

function rewritePortalHtml(html: string): string {
  let out = html;
  out = out.replace(/(["'`])\/assets\//g, '$1/_portal/assets/');
  out = out.replace(/\/favicon\.png/g, ICON_PATH);
  out = out.replace(/<title>[^<]*<\/title>/gi, `<title>${BRAND_NAME}</title>`);
  out = out.replace(/BAT UNIVERSE/gi, BRAND_NAME);
  out = out.replace(/VIDYAGRAM/gi, BRAND_NAME);
  out = out.replace(/https:\/\/batuniverse\.lovable\.app/gi, '');
  return out;
}

function rewritePortalJs(js: string, filename: string): string {
  let out = js;
  out = out.replace(/H=function\(e\)\{return`\/`\+e\}/g, 'H=function(e){return`/_portal/`+e}');
  out = out.replace(/H=function\(e\)\{return"\/"\+e\}/g, 'H=function(e){return"/_portal/"+e}');
  out = out.replace(/(["'`])\/assets\//g, '$1/_portal/assets/');
  out = out.replace(/\/__l5e\/assets-v1\/[^`"')]+bat-universe-red-logo\.gif/g, ICON_PATH);
  out = out.replace(/\/favicon\.png/g, ICON_PATH);
  out = out.replace(/w=a\(o\.url\)/g, `w=\`${ICON_PATH}\``);
  out = out.replace(/G=ie\(he\.url\)/g, `G=\`${ICON_PATH}\``);

  if (filename.includes('app._appId')) {
    out = out.replace(
      /src:p,title:t\.name/g,
      `src:(/^https:\\/\\/bat\\.(vidya1|vg\\d+)\\.workers\\.dev/i.test(p)?\`/_vg/\`:p),title:\`${BRAND_NAME}\``
    );
    out = out.replace(/`\$\{t\.name\} — BAT UNIVERSE`/g, `\`${BRAND_NAME}\``);
    out = out.replace(/`\$\{n\} — Open on BAT UNIVERSE`/g, `\`${BRAND_NAME}\``);
    out = out.replace(/Open a Study App — BAT UNIVERSE/g, BRAND_NAME);
    out = out.replace(/\[t\.name,` on BAT UNIVERSE`\]/g, `[\`${BRAND_NAME}\`]`);
  }

  out = out.replace(/BAT UNIVERSE/g, BRAND_NAME);
  out = out.replace(/alt:`VIDYAGRAM`/g, `alt:\`${BRAND_NAME}\``);
  out = out.replace(/alt:"VIDYAGRAM"/g, `alt:"${BRAND_NAME}"`);
  out = out.replace(/https:\/\/batuniverse\.lovable\.app/g, '');
  return out;
}

function rewritePortalCss(css: string): string {
  return css.replace(/url\((["']?)\/assets\//g, 'url($1/_portal/assets/');
}

function rewriteVgHtml(html: string): string {
  let out = html;
  out = out.replace(/(["'`])\/assets\//g, '$1/_vg/assets/');
  out = out.replace(/\/vidyagram-logo\.png/g, ICON_PATH);
  out = out.replace(/\/manifest\.webmanifest/g, '/_vg/manifest.webmanifest');
  out = out.replace(/<title>[^<]*<\/title>/gi, `<title>${BRAND_NAME}</title>`);
  out = out.replace(/BAT UNIVERSE VIDYAGRAM/gi, BRAND_NAME);
  out = out.replace(/BAT VIDYAGRAM/gi, BRAND_NAME);
  out = out.replace(/BAT UNIVERSE/gi, BRAND_NAME);
  out = out.replace(/VIDYAGRAM FREE/gi, BRAND_NAME);
  out = out.replace(/Vidyagram added batches/gi, `${BRAND_NAME} added batches`);
  out = out.replace(
    /<head>/i,
    '<head><script>(function(){var o=Document.prototype.createElement;Document.prototype.createElement=function(t,a){var e=o.call(this,t,a);if(typeof t==="string"&&t.toLowerCase()==="img")try{e.referrerPolicy="no-referrer"}catch(x){}return e}})();</script>'
  );
  return out;
}

function rewriteVgJs(js: string, filename: string): string {
  let out = js;
  if (filename.includes('preload-helper')) {
    out = out.replace(/function\(e\)\{return`\/`\+e\}/g, 'function(e){return`/_vg/`+e}');
    out = out.replace(/function\(e\)\{return"\/"\+e\}/g, 'function(e){return"/_vg/"+e}');
  }
  if (filename.includes('site-logo-cover')) {
    out = out.replace(/\/assets\/site-logo-cover-[^`"')]+/g, ICON_PATH);
  }
  if (filename.includes('index-')) {
    out = out.replace(/TSS_ROUTER_BASEPATH:``/g, 'TSS_ROUTER_BASEPATH:`/_vg`');
    out = out.replace(/TSS_ROUTER_BASEPATH:""/g, 'TSS_ROUTER_BASEPATH:"/_vg"');
    out = out.replace(/e\.update\(\{basepath:``,/g, 'e.update({basepath:`/_vg`,');
    out = out.replace(/e\.update\(\{basepath:"",/g, 'e.update({basepath:"/_vg",');
    out = out.replace(/function Xd\(\)\{/g, 'function Xd(){return!0;');
    out = out.replace(
      /Jd=\[`https:\/\/bat\.unuverse\.workers\.dev`\]/g,
      'Jd=[`https://bat.unuverse.workers.dev`,typeof window<`u`?window.location.origin:``]'
    );
    out = out.replace(/navigator\.serviceWorker\.register\(`\/sw\.js`\)/g, 'Promise.resolve()');
    out = out.replace(/var \$d=`data:image\/webp;base64,[^`]+`/g, `var $d=\`${ICON_PATH}\``);
    out = out.replace(/`\/assets\/styles-([^`]+)\.css`/g, '`/_vg/assets/styles-$1.css`');
    out = out.replace(/`\/vidyagram-logo\.png`/g, `\`${ICON_PATH}\``);
    out = out.replace(/`\/manifest\.webmanifest`/g, '`/_vg/manifest.webmanifest`');
    out = out.replace(/`\/assets\/site-logo-cover-[^`]+`/g, `\`${ICON_PATH}\``);
    out = out.replace(/VIDYAGRAM LOGIN/g, `${BRAND_NAME} LOGIN`);
  }
  if (filename.includes('routes-')) {
    out = out.replace(/window\.localStorage\.getItem\(`site_settings_cache`\)/g, 'null');
    out = out.replace(
      /\{title:`𝐁𝐀𝐓 𝐔𝐍𝐈𝐕𝐄𝐑𝐒𝐄`,subtitle:`𝗩𝗜𝗗𝗬𝗔𝗚𝗥𝗔𝗠`,logo_url:``\}/g,
      `{title:\`${BRAND_NAME}\`,subtitle:\`${BRAND_NAME}\`,logo_url:\`${ICON_PATH}\`}`
    );
    out = out.replace(
      /\{title:e\.title\|\|`𝐁𝐀𝐓 𝐔𝐍𝐈𝐕𝐄𝐑𝐒𝐄`,subtitle:e\.subtitle\|\|`𝗩𝗜𝗗𝗬𝗔𝗚𝗥𝗔𝗠`,logo_url:e\.logo_url\|\|``\}/g,
      `{title:\`${BRAND_NAME}\`,subtitle:\`${BRAND_NAME}\`,logo_url:\`${ICON_PATH}\`}`
    );
    out = out.replace(/href:`https:\/\/bat\.unuverse\.workers\.dev\/`/g, 'href:`/_vg/`');
    out = out.replace(/© 𝟮𝟬𝟮𝟲 𝗕𝗔𝗧 𝗨𝗡𝐈𝐕𝐄𝐑𝐒𝐄 \. 𝗣𝗢𝗪𝗘𝗥𝗘𝗗 𝗕𝗬 𝗗𝗜𝗣𝗔𝗞 ✧/g, `© 2026 ${BRAND_NAME}`);
    out = out.replace(/`\/assets\/site-logo-cover-[^`]+`/g, `\`${ICON_PATH}\``);
  }
  out = out.replace(/BAT UNIVERSE VIDYAGRAM/g, BRAND_NAME);
  out = out.replace(/BAT VIDYAGRAM/g, BRAND_NAME);
  out = out.replace(/BAT VG Vidyagram/g, BRAND_NAME);
  out = out.replace(/BAT UNIVERSE/g, BRAND_NAME);
  out = out.replace(/VIDYAGRAM User/g, `${BRAND_NAME} User`);
  out = out.replace(/Verified via VIDYAGRAM/g, `Verified via ${BRAND_NAME}`);
  out = out.replace(/\| VIDYAGRAM/g, `| ${BRAND_NAME}`);
  out = out.replace(/by VIDYAGRAM\./g, `by ${BRAND_NAME}.`);
  out = out.replace(/alt:`VIDYAGRAM`/g, `alt:\`${BRAND_NAME}\``);
  out = out.replace(/alt:"VIDYAGRAM"/g, `alt:"${BRAND_NAME}"`);
  out = out.replace(/title:`VIDYAGRAM`/g, `title:\`${BRAND_NAME}\``);
  out = out.replace(/`VIDYAGRAM FREE`/g, `\`${BRAND_NAME}\``);
  out = out.replace(/`\/vidyagram-logo\.png`/g, `\`${ICON_PATH}\``);
  out = out.replace(/`\/assets\/site-logo-cover-[^`]+`/g, `\`${ICON_PATH}\``);
  return out;
}

function rewriteVgCss(css: string): string {
  return css.replace(/url\((["']?)\/assets\//g, 'url($1/_vg/assets/');
}

function rewriteApiText(body: string, contentType: string): string {
  if (contentType.includes('application/json')) {
    return body
      .replace(/https:\\\/\\\/batvidyagram\.lovable\.app\\\/api\\\//gi, '\\/api\\/')
      .replace(/https:\/\/batvidyagram\.lovable\.app\/api\//gi, '/api/');
  }
  return body.replace(/https:\/\/batvidyagram\.lovable\.app\/api\//gi, '/api/');
}

function getCacheConfig(cleanUrl: string, req: Request): {cacheKey: string; softTtlMs: number} | null {
  const pathOnly = cleanUrl.split('?')[0].toLowerCase();
  if (pathOnly === '/api/public/gb-auth') {
    return {cacheKey: 'auth:gb-auth', softTtlMs: 3 * 60 * 1000};
  }
  if (pathOnly === '/api/public/vg-login' && req.method.toUpperCase() === 'POST') {
    try {
      const bodyStr = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
      const parsed = JSON.parse(bodyStr);
      if (parsed?.action === 'shared') {
        return {cacheKey: 'vg-login:shared', softTtlMs: 5 * 60 * 1000};
      }
    } catch {
      return null;
    }
    return null;
  }
  if (req.method.toUpperCase() !== 'GET') return null;

  if (pathOnly === '/api/public/cds/batches') {
    return {cacheKey: 'cds:batches', softTtlMs: 5 * 60 * 1000};
  }
  if (pathOnly === '/api/public/cds/subjects') {
    const batchId = String(req.query.batch_id || '');
    if (!batchId) return null;
    return {cacheKey: `cds:subjects:${batchId}`, softTtlMs: 10 * 60 * 1000};
  }
  if (pathOnly === '/api/public/cds/chapters') {
    const batchId = String(req.query.batch_id || '');
    const subjectId = String(req.query.subject_id || '');
    if (!batchId || !subjectId) return null;
    return {cacheKey: `cds:chapters:${batchId}:${subjectId}`, softTtlMs: 10 * 60 * 1000};
  }
  if (pathOnly === '/api/public/cds/lectures') {
    const batchId = String(req.query.batch_id || '');
    const subjectId = String(req.query.subject_id || '');
    const chapterId = String(req.query.chapter_id || '');
    if (!batchId || !chapterId) return null;
    return {cacheKey: `cds:lectures:${batchId}:${subjectId}:${chapterId}`, softTtlMs: 5 * 60 * 1000};
  }
  if (pathOnly === '/api/public/cds/pdf') {
    const batchId = String(req.query.batch_id || '');
    const pdfId = String(req.query.pdf_id || '');
    if (!batchId || !pdfId) return null;
    return {cacheKey: `cds:pdf:${batchId}:${pdfId}`, softTtlMs: 30 * 60 * 1000};
  }
  if (pathOnly === '/api/public/cds/video') {
    const batchId = String(req.query.batch_id || '');
    const videoId = String(req.query.video_id || '');
    if (!batchId || !videoId) return null;
    // Short soft TTL because CDN stream signatures expire quickly, while keeping stale emergency fallback
    return {cacheKey: `cds:video:${batchId}:${videoId}`, softTtlMs: 25 * 1000};
  }
  return null;
}

function isHealthyJsonPayload(cleanUrl: string, body: string): boolean {
  try {
    const data = JSON.parse(body);
    if (!data || typeof data !== 'object') return false;
    if (data.status === false) return false;
    if (cleanUrl.includes('/cds/batches') && !Array.isArray(data.batches) && !Array.isArray(data.data?.batches)) {
      return false;
    }
    if (cleanUrl.includes('/vg-login') && !Array.isArray(data.batches)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function makeDirectJsonEntry(payload: unknown, softTtlMs: number): CacheEntry {
  return {
    status: 200,
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify(payload),
    storedAt: Date.now(),
    softTtlMs,
  };
}

function extractYoutubeOrDirectUrl(cls: Record<string, unknown> | undefined | null): string {
  if (!cls) return '';
  const direct = String(
    cls.link ||
      cls.class_link ||
      cls.video_url ||
      cls.hlsUrl ||
      cls.playbackUrl ||
      cls.streamUrl ||
      cls.liveUrl ||
      cls.url ||
      ''
  ).trim();
  if (/^https?:\/\//i.test(direct)) return direct;
  const img = String(cls.image || '').trim();
  const ytMatch = img.match(/\/thumbnails\/yt_([A-Za-z0-9_-]{6,})\./i);
  if (ytMatch?.[1]) {
    return `https://www.youtube.com/watch?v=${ytMatch[1]}`;
  }
  return '';
}

async function getUpstreamGbToken(force = false): Promise<string> {
  const existing = apiCache.get('auth:gb-auth');
  if (!force && existing) {
    try {
      const parsed = JSON.parse(existing.body) as {token?: string; expires_at?: number};
      if (parsed?.token && parsed.token !== 'gb-local-session') {
        if (!parsed.expires_at || parsed.expires_at - 30_000 > Date.now()) {
          return String(parsed.token);
        }
      }
    } catch {
      // ignore
    }
  }
  try {
    const authRes = await fetch(buildSafeUpstreamUrl(VG_API_ORIGIN, '/api/public/gb-auth'), {
      headers: {origin: VG_ORIGIN, referer: `${VG_ORIGIN}/`, Accept: 'application/json'},
      signal: AbortSignal.timeout(10_000),
    });
    if (authRes.ok) {
      const authText = await authRes.text();
      const parsed = JSON.parse(authText) as {token?: string};
      if (parsed?.token) {
        apiCache.set('auth:gb-auth', {
          status: 200,
          contentType: 'application/json; charset=utf-8',
          body: authText,
          storedAt: Date.now(),
          softTtlMs: 3 * 60 * 1000,
        });
        return String(parsed.token);
      }
    }
  } catch {
    // ignore
  }
  return '';
}

async function fetchUpstreamCdsJson<T = Record<string, unknown>>(
  cleanUrl: string,
  cacheKey?: string,
  softTtlMs = 10 * 60 * 1000
): Promise<T | null> {
  if (cacheKey) {
    const existing = apiCache.get(cacheKey);
    if (existing && existing.status < 400 && Date.now() - existing.storedAt < existing.softTtlMs) {
      try {
        return JSON.parse(existing.body) as T;
      } catch {
        // ignore
      }
    }
  }
  try {
    let tok = await getUpstreamGbToken(false);
    const run = async (token: string) =>
      fetch(buildSafeUpstreamUrl(VG_API_ORIGIN, cleanUrl), {
        headers: {
          origin: VG_ORIGIN,
          referer: `${VG_ORIGIN}/`,
          Accept: 'application/json',
          ...(token ? {'x-gb-token': token} : {}),
        },
        signal: AbortSignal.timeout(12_000),
      });
    let res = await run(tok);
    if (res.status === 401) {
      tok = await getUpstreamGbToken(true);
      if (tok) res = await run(tok);
    }
    if (!res.ok) return null;
    const text = await res.text();
    const parsed = JSON.parse(text) as T;
    if (cacheKey && parsed && (parsed as Record<string, unknown>).status !== false) {
      apiCache.set(cacheKey, {
        status: 200,
        contentType: 'application/json; charset=utf-8',
        body: text,
        storedAt: Date.now(),
        softTtlMs,
      });
    }
    return parsed;
  } catch {
    return null;
  }
}

const classToVgfFolderCache = new Map<string, string>();

async function resolveUpstreamChapterIdsForVideo(
  batchId: string,
  videoId: string,
  subjectHint?: string,
  chapterHint?: string
): Promise<string[]> {
  const candidates: string[] = [];
  const pushUnique = (id?: string | null) => {
    const val = String(id || '').trim();
    if (val && val.startsWith('vgf:') && !candidates.includes(val)) {
      candidates.push(val);
    }
  };

  const memKey = `${batchId}:${videoId}`;
  const cachedFolder = classToVgfFolderCache.get(memKey);
  if (cachedFolder) {
    pushUnique(cachedFolder);
  }
  const diskFolder = apiCache.get(`vg:vfolder:${memKey}`);
  if (diskFolder?.body) {
    try {
      const parsed = JSON.parse(diskFolder.body) as {chapter_id?: string};
      pushUnique(parsed.chapter_id);
    } catch {
      // ignore
    }
  }

  // Pull hints from local live classes cache or direct class API if hints were not provided
  let subHint = (subjectHint || '').trim();
  let chHint = (chapterHint || '').trim();
  if (!subHint || !chHint) {
    const liveItem = (courseLiveClassesCache.get(batchId) || []).find((c) => c.classId === videoId);
    if (liveItem) {
      if (!subHint) subHint = liveItem.subjectName;
      if (!chHint) chHint = liveItem.chapterName;
    }
  }

  const subjectsJson = await fetchUpstreamCdsJson<{
    subjects?: Array<{subject_id: string; subject_name: string}>;
  }>(`/api/public/cds/subjects?batch_id=${encodeURIComponent(batchId)}`, `cds:subjects:${batchId}`, 10 * 60 * 1000);
  const subjects = Array.isArray(subjectsJson?.subjects) ? subjectsJson.subjects : [];

  const subNorm = subHint.toLowerCase();
  const chNorm = chHint.toLowerCase();

  // 1. Direct 1-level topic match (some batches expose topics directly as subjects)
  for (const s of subjects) {
    if (chNorm && s.subject_name.trim().toLowerCase() === chNorm) {
      pushUnique(s.subject_id);
    }
  }

  // 2. Order subjects so best matches come first
  const orderedSubjects = [...subjects].sort((a, b) => {
    const sa = a.subject_name.trim().toLowerCase();
    const sb = b.subject_name.trim().toLowerCase();
    const score = (name: string) => {
      if (subNorm && name === subNorm) return 0;
      if (subNorm && (name.includes(subNorm) || subNorm.includes(name))) return 1;
      if (name === 'all content') return 2;
      return 3;
    };
    return score(sa) - score(sb);
  });

  const allChapters: Array<{subject_id: string; chapter_id: string; chapter_name: string; priority: number}> = [];
  for (let i = 0; i < orderedSubjects.length; i += 4) {
    const chunk = orderedSubjects.slice(i, i + 4);
    const chLists = await Promise.all(
      chunk.map((s) =>
        fetchUpstreamCdsJson<{chapters?: Array<{chapter_id: string; chapter_name: string}>}>(
          `/api/public/cds/chapters?batch_id=${encodeURIComponent(batchId)}&subject_id=${encodeURIComponent(s.subject_id)}`,
          `cds:chapters:${batchId}:${s.subject_id}`,
          10 * 60 * 1000
        ).then((j) => ({sub: s, chapters: Array.isArray(j?.chapters) ? j.chapters : []}))
      )
    );
    for (const {sub, chapters} of chLists) {
      const sName = sub.subject_name.trim().toLowerCase();
      for (const ch of chapters) {
        const cName = ch.chapter_name.trim().toLowerCase();
        const exactCh = chNorm && cName === chNorm;
        const fuzzyCh = chNorm && (cName.includes(chNorm) || chNorm.includes(cName));
        const exactSub = subNorm && (sName === subNorm || sName.includes(subNorm) || subNorm.includes(sName));
        if (exactCh && exactSub) {
          pushUnique(ch.chapter_id);
        } else if (exactCh) {
          pushUnique(ch.chapter_id);
        }
        allChapters.push({
          subject_id: sub.subject_id,
          chapter_id: ch.chapter_id,
          chapter_name: ch.chapter_name,
          priority: exactCh ? 0 : fuzzyCh ? 1 : exactSub ? 2 : sName === 'all content' ? 3 : 4,
        });
      }
    }
  }

  // 3. If not already matched cleanly by name, verify actual lecture_id inside top candidate chapters
  if (candidates.length === 0 || (!subNorm && !chNorm)) {
    const toScan = allChapters
      .sort((a, b) => a.priority - b.priority)
      .slice(0, 12);
    for (let i = 0; i < toScan.length; i += 4) {
      const chunk = toScan.slice(i, i + 4);
      const lecResults = await Promise.all(
        chunk.map((ch) =>
          fetchUpstreamCdsJson<{lectures?: Array<{lecture_id: string}>}>(
            `/api/public/cds/lectures?batch_id=${encodeURIComponent(batchId)}&subject_id=${encodeURIComponent(ch.subject_id)}&chapter_id=${encodeURIComponent(ch.chapter_id)}`,
            `cds:lectures:${batchId}:${ch.subject_id}:${ch.chapter_id}`,
            5 * 60 * 1000
          ).then((j) => ({ch, lectures: Array.isArray(j?.lectures) ? j.lectures : []}))
        )
      );
      for (const {ch, lectures} of lecResults) {
        if (lectures.some((l) => String(l.lecture_id) === videoId)) {
          pushUnique(ch.chapter_id);
        }
      }
      if (candidates.length > 0) break;
    }
  }

  if (candidates.length === 0 && chHint) {
    if (subHint) {
      pushUnique(`vgf:${batchId}:${JSON.stringify([subHint, chHint])}`);
    }
    pushUnique(`vgf:${batchId}:${JSON.stringify([chHint])}`);
  }

  return candidates;
}

type BatchPlayability = 'playable' | 'empty' | 'locked';

const KNOWN_LOCKED_SHARED_IDS = new Set([
  '6ae53b691715d599260b860b',
  '6ad5faa0308a95d039c38b1f',
  '6afad7395a29af4b0e6b5368',
  '6ad5faa2308a95d039c38ca9',
]);

const KNOWN_EMPTY_SHARED_IDS = new Set([
  '6ad5b96f70b153aa4b48845f',
  '6af226e8575079017e4f82b5',
  '6af226f677293308179d84d1',
  '6af18ccb26cfab8d7c4459ca',
  '6ad5b96f8e7ee4384576fdcf',
  '6ad5b96f628c83f7142dd61d',
]);

const KNOWN_EMPTY_NON_SHARED_IDS = new Set([
  '6b25084362b0a175c355d074', '6af1989da21ffee048ccdf1d', '6af19897b5c0e4579dfff2c1',
  '6af19891e675b32aeb2b63c3', '6af226ef56084fbd7102f52f', '6af1988be7ab9f76373d15a8',
  '6af226ebf0d2465756731f5c', '6af19883b66eed736d41f506', '6af226dc9b9e21b5320cbd70',
  '6b1a57728312cf09a6e36903', '6ad73b8ac90f6da685048d8c', '6ad5fa8c308a95d039c38349',
  '6ad9d7c146f19feb52b126e2', '6ad5fa05308a95d039c346d7', '6af226e22eb07a4880be57c0',
  '6b1a5be4d722344d4bc71909', '6aebd4de20c23da7c5515026', '6af18cbe586788056056a39b',
  '6af18cc5a50780fb92456b46', '6ad5fa91308a95d039c38632', '6af18cb713080deefdb7153a',
  '6ad5b96f529ed28196c194bf', '6ad5b96fb92f5e7cf6c8d93b', '6ad5b96f1ecb363ff3fe8045',
  '6ad5b96f7856cb89364210a0', '6ad5b96f4ae957c18a0e5fe0', '6ad5b96fb76ebd72444db03c',
  '6ad5b96f5946f6d10716a048', '6ad5b96f016b16252345c1f3', '6ad5b96f8b99d640b9cea9d6',
  '6ad5b96ff4086205a48e2e61', '6ad5b96f13c0b72350d92072', '6ad5b96f40e3b449a4988a35',
  '6ad5b96f739f5d2f3aced0e1', '6ad5b96f2fd63476148f93b9', '6ad5b96fea9b88126738e963',
  '6ad5b96f56dcea6bd858cf9e', '6ad5b96fd93ba347050022d1',
]);

let playabilityRefreshInFlight: Promise<void> | null = null;

function readPlayabilityCache(): Record<string, BatchPlayability> {
  const entry = apiCache.get('meta:batch-playability');
  if (!entry) return {};
  try {
    const parsed = JSON.parse(entry.body) as {map?: Record<string, BatchPlayability>};
    return parsed?.map && typeof parsed.map === 'object' ? parsed.map : {};
  } catch {
    return {};
  }
}

function getSharedBatchIdsFromCache(): Set<string> {
  const ids = new Set<string>();
  const entry = apiCache.get('vg-login:shared');
  if (!entry) return ids;
  try {
    const parsed = JSON.parse(entry.body) as {batches?: Array<{id?: string}>};
    for (const b of parsed?.batches || []) {
      const id = String(b?.id || '').trim();
      if (id) ids.add(id);
    }
  } catch {
    // ignore
  }
  return ids;
}

const DONATED_POOL_FILE = path.join(CACHE_DIR, 'donated-batches.json');

interface DonatedBatchRecord {
  batchId: string;
  batchName: string;
  image?: string;
  donorId: string;
  donorName?: string;
  donatedAt: number;
  token: string;
  expired?: boolean;
}

const donatedPool = new Map<string, DonatedBatchRecord[]>();

function loadDonatedPool(): void {
  try {
    if (!fs.existsSync(DONATED_POOL_FILE)) return;
    const raw = JSON.parse(fs.readFileSync(DONATED_POOL_FILE, 'utf8')) as Record<string, DonatedBatchRecord[]>;
    if (!raw || typeof raw !== 'object') return;
    for (const [batchId, list] of Object.entries(raw)) {
      if (!/^[a-f0-9]{24}$/i.test(batchId) || !Array.isArray(list)) continue;
      const valid = list.filter(
        (item) =>
          item &&
          typeof item.token === 'string' &&
          item.token.length > 0 &&
          typeof item.donorId === 'string' &&
          typeof item.donatedAt === 'number'
      );
      if (valid.length > 0) donatedPool.set(batchId, valid);
    }
  } catch {
    // ignore corrupt donated pool file
  }
}

function saveDonatedPool(): void {
  try {
    fs.mkdirSync(CACHE_DIR, {recursive: true});
    const out: Record<string, DonatedBatchRecord[]> = {};
    for (const [batchId, list] of donatedPool.entries()) {
      if (list.length > 0) out[batchId] = list;
    }
    fs.writeFileSync(DONATED_POOL_FILE, JSON.stringify(out), {encoding: 'utf8', mode: 0o600});
  } catch {
    // non-fatal
  }
}

loadDonatedPool();

function getDonatedTokensForBatch(batchId: string): Array<{donorId: string; token: string}> {
  const list = donatedPool.get(batchId) || [];
  return list
    .filter((r) => !r.expired && r.token)
    .sort((a, b) => b.donatedAt - a.donatedAt)
    .map((r) => ({donorId: r.donorId, token: r.token}));
}

function markDonatedTokenExpired(batchId: string, donorId: string, token: string): void {
  const list = donatedPool.get(batchId);
  if (!list) return;
  let changed = false;
  for (const r of list) {
    if (r.donorId === donorId && r.token === token && !r.expired) {
      r.expired = true;
      changed = true;
    }
  }
  if (changed) {
    saveDonatedPool();
    refreshCachedBatchesOrdering();
  }
}

function isBatchDonated(batchId: string): boolean {
  const list = donatedPool.get(batchId);
  return Boolean(list && list.some((r) => !r.expired && r.token));
}

function findBatchMetaFromCache(batchId: string): {name: string; image?: string} {
  const cached = apiCache.get('cds:batches');
  if (cached) {
    try {
      const parsed = JSON.parse(cached.body) as {
        batches?: Array<{id?: string; name?: string; image?: string; previewImage?: string}>;
      };
      const match = (parsed.batches || []).find((b) => String(b.id || '') === batchId);
      if (match) {
        return {
          name: String(match.name || `Batch ${batchId}`).trim(),
          image: match.previewImage || match.image || undefined,
        };
      }
    } catch {
      // ignore
    }
  }
  return {name: `Batch ${batchId}`};
}

function recordDonatedBatch(params: {
  batchId: string;
  batchName?: string;
  image?: string;
  donorId: string;
  donorName?: string;
  token: string;
}): void {
  const {batchId, donorId, token} = params;
  if (!/^[a-f0-9]{24}$/i.test(batchId) || !token) return;
  const meta = findBatchMetaFromCache(batchId);
  const existing = donatedPool.get(batchId) || [];
  const filtered = existing.filter((r) => r.donorId !== donorId);
  const safeName = params.donorName ? String(params.donorName).trim().slice(0, 80) : undefined;
  filtered.push({
    batchId,
    batchName: String(params.batchName || meta.name || `Batch ${batchId}`).slice(0, 300),
    image: params.image || meta.image,
    donorId,
    ...(safeName ? {donorName: safeName} : {}),
    donatedAt: Date.now(),
    token,
    expired: false,
  });
  donatedPool.set(batchId, filtered);
  saveDonatedPool();
}

function removeDonatedBatch(donorId: string, batchId: string): boolean {
  const existing = donatedPool.get(batchId);
  if (!existing) return false;
  const next = existing.filter((r) => r.donorId !== donorId);
  if (next.length === existing.length) return false;
  if (next.length === 0) donatedPool.delete(batchId);
  else donatedPool.set(batchId, next);
  saveDonatedPool();
  refreshCachedBatchesOrdering();
  return true;
}

function getPublicDonatedSummary(currentDonorId?: string): {
  totalBatches: number;
  batches: Array<{batchId: string; batchName: string; image?: string; donorCount: number}>;
  myDonated: Array<{batchId: string; batchName: string; image?: string; donatedAt: number}>;
} {
  const batches: Array<{batchId: string; batchName: string; image?: string; donorCount: number}> = [];
  const myDonated: Array<{batchId: string; batchName: string; image?: string; donatedAt: number}> = [];
  for (const [batchId, list] of donatedPool.entries()) {
    const active = list.filter((r) => !r.expired && r.token);
    if (active.length === 0) continue;
    batches.push({
      batchId,
      batchName: active[0].batchName,
      image: active[0].image,
      donorCount: active.length,
    });
    if (currentDonorId) {
      const mine = active.find((r) => r.donorId === currentDonorId);
      if (mine) {
        myDonated.push({
          batchId,
          batchName: mine.batchName,
          image: mine.image,
          donatedAt: mine.donatedAt,
        });
      }
    }
  }
  return {totalBatches: batches.length, batches, myDonated};
}

const ADMIN_AUTH_FILE = path.join(CACHE_DIR, 'admin-auth.json');
const ADMIN_SESSION_TTL_MS = 2 * 60 * 60 * 1000;
const ADMIN_RATE_WINDOW_MS = 15 * 60 * 1000;
const ADMIN_MAX_FAILED_ATTEMPTS = 8;

interface StoredAdminAuth {
  email: string;
  salt: string;
  hash: string;
  createdAt: number;
}

const adminSessions = new Map<string, {email: string; createdAt: number}>();
const adminFailedAttempts = new Map<string, {count: number; resetAt: number}>();

function loadStoredAdminAuth(): StoredAdminAuth | null {
  try {
    if (!fs.existsSync(ADMIN_AUTH_FILE)) return null;
    const parsed = JSON.parse(fs.readFileSync(ADMIN_AUTH_FILE, 'utf8')) as Partial<StoredAdminAuth>;
    if (
      parsed &&
      typeof parsed.email === 'string' &&
      typeof parsed.salt === 'string' &&
      typeof parsed.hash === 'string' &&
      parsed.email.length > 0 &&
      parsed.salt.length > 0 &&
      parsed.hash.length > 0
    ) {
      return {
        email: parsed.email.toLowerCase(),
        salt: parsed.salt,
        hash: parsed.hash,
        createdAt: typeof parsed.createdAt === 'number' ? parsed.createdAt : Date.now(),
      };
    }
  } catch {
    // ignore corrupt admin auth file
  }
  return null;
}

function saveStoredAdminAuth(record: StoredAdminAuth): boolean {
  try {
    fs.mkdirSync(CACHE_DIR, {recursive: true});
    // Exclusive create ('wx') so bootstrap cannot overwrite an existing claim atomically
    fs.writeFileSync(ADMIN_AUTH_FILE, JSON.stringify(record), {
      encoding: 'utf8',
      mode: 0o600,
      flag: 'wx',
    });
    return true;
  } catch {
    return false;
  }
}

function getEnvAdminCreds(): {email: string; password: string} | null {
  const email = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD || '';
  if (!email || !password) return null;
  return {email, password};
}

function getAdminConfigStatus(): {configured: boolean; source: 'env' | 'claimed' | 'none'} {
  if (getEnvAdminCreds()) return {configured: true, source: 'env'};
  if (loadStoredAdminAuth()) return {configured: true, source: 'claimed'};
  return {configured: false, source: 'none'};
}

function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const bufB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(bufA, bufB);
}

function hashAdminPassword(password: string): Promise<{salt: string; hash: string}> {
  return new Promise((resolve, reject) => {
    const salt = crypto.randomBytes(16).toString('hex');
    crypto.scrypt(password, salt, 64, (err, derived) => {
      if (err) reject(err);
      else resolve({salt, hash: derived.toString('hex')});
    });
  });
}

function verifyAdminPasswordHash(password: string, salt: string, expectedHex: string): Promise<boolean> {
  return new Promise((resolve) => {
    crypto.scrypt(password, salt, 64, (err, derived) => {
      if (err) {
        resolve(false);
        return;
      }
      try {
        const expectedBuf = Buffer.from(expectedHex, 'hex');
        if (expectedBuf.length !== derived.length) {
          resolve(false);
          return;
        }
        resolve(crypto.timingSafeEqual(expectedBuf, derived));
      } catch {
        resolve(false);
      }
    });
  });
}

async function verifyAdminCredentials(emailInput: string, passwordInput: string): Promise<boolean> {
  const normalizedEmail = emailInput.trim().toLowerCase();
  const envCreds = getEnvAdminCreds();
  if (envCreds) {
    const emailOk = timingSafeStringEqual(normalizedEmail, envCreds.email);
    const passOk = timingSafeStringEqual(passwordInput, envCreds.password);
    return emailOk && passOk;
  }
  const stored = loadStoredAdminAuth();
  if (!stored) return false;
  const emailOk = timingSafeStringEqual(normalizedEmail, stored.email);
  const passOk = await verifyAdminPasswordHash(passwordInput, stored.salt, stored.hash);
  return emailOk && passOk;
}

function isAdminRateLimited(ipKey: string): boolean {
  const entry = adminFailedAttempts.get(ipKey);
  if (!entry) return false;
  if (Date.now() > entry.resetAt) {
    adminFailedAttempts.delete(ipKey);
    return false;
  }
  return entry.count >= ADMIN_MAX_FAILED_ATTEMPTS;
}

function recordAdminFailedAttempt(ipKey: string): void {
  const now = Date.now();
  const entry = adminFailedAttempts.get(ipKey);
  if (!entry || now > entry.resetAt) {
    adminFailedAttempts.set(ipKey, {count: 1, resetAt: now + ADMIN_RATE_WINDOW_MS});
    return;
  }
  entry.count += 1;
}

function issueAdminToken(email: string): string {
  const token = crypto.randomBytes(32).toString('hex');
  adminSessions.set(token, {email: email.toLowerCase(), createdAt: Date.now()});
  return token;
}

function getBearerAdminToken(req: Request): string {
  const auth = req.headers.authorization;
  if (typeof auth !== 'string' || !auth.startsWith('Bearer ')) return '';
  return auth.slice('Bearer '.length).trim();
}

function getAdminSession(req: Request): {email: string; createdAt: number} | null {
  const token = getBearerAdminToken(req);
  if (!token) return null;
  const sess = adminSessions.get(token);
  if (!sess) return null;
  if (Date.now() - sess.createdAt > ADMIN_SESSION_TTL_MS) {
    adminSessions.delete(token);
    return null;
  }
  return sess;
}

function getAdminDonatedReport(): {
  totalBatches: number;
  totalDonations: number;
  expiredDonations: number;
  uniqueDonors: number;
  batches: Array<{
    batchId: string;
    batchName: string;
    image?: string;
    donorCount: number;
    activeDonorCount: number;
    expiredDonorCount: number;
    latestDonatedAt: number;
    donors: Array<{donorId: string; donorName: string; donatedAt: number; expired: boolean}>;
  }>;
} {
  let totalDonations = 0;
  let expiredDonations = 0;
  let activeBatchCount = 0;
  const uniqueDonorSet = new Set<string>();
  const batches: Array<{
    batchId: string;
    batchName: string;
    image?: string;
    donorCount: number;
    activeDonorCount: number;
    expiredDonorCount: number;
    latestDonatedAt: number;
    donors: Array<{donorId: string; donorName: string; donatedAt: number; expired: boolean}>;
  }> = [];

  for (const [batchId, list] of donatedPool.entries()) {
    if (!Array.isArray(list) || list.length === 0) continue;
    let activeDonorCount = 0;
    let expiredDonorCount = 0;
    let latestDonatedAt = 0;
    const donors = list
      .map((r) => {
        const isExpired = Boolean(r.expired || !r.token);
        if (isExpired) {
          expiredDonorCount += 1;
          expiredDonations += 1;
        } else {
          activeDonorCount += 1;
          totalDonations += 1;
          uniqueDonorSet.add(r.donorId);
        }
        if (r.donatedAt > latestDonatedAt) latestDonatedAt = r.donatedAt;
        return {
          donorId: r.donorId,
          donorName: r.donorName || 'Student',
          donatedAt: r.donatedAt,
          expired: isExpired,
        };
      })
      .sort((a, b) => b.donatedAt - a.donatedAt);

    if (activeDonorCount > 0) activeBatchCount += 1;
    batches.push({
      batchId,
      batchName: list[0].batchName,
      image: list[0].image,
      donorCount: donors.length,
      activeDonorCount,
      expiredDonorCount,
      latestDonatedAt,
      donors,
    });
  }

  batches.sort((a, b) => {
    if (b.activeDonorCount !== a.activeDonorCount) return b.activeDonorCount - a.activeDonorCount;
    return b.latestDonatedAt - a.latestDonatedAt;
  });

  return {
    totalBatches: activeBatchCount,
    totalDonations,
    expiredDonations,
    uniqueDonors: uniqueDonorSet.size,
    batches,
  };
}

function extractCourseIdsFromUnknown(node: unknown, out: Map<string, {name?: string; image?: string}>, depth = 0): void {
  if (depth > 5 || !node) return;
  if (Array.isArray(node)) {
    for (const item of node) extractCourseIdsFromUnknown(item, out, depth + 1);
    return;
  }
  if (typeof node === 'object') {
    const obj = node as Record<string, unknown>;
    const candidateId = String(obj.courseId || obj.course_id || obj.batchId || obj.batch_id || '').trim();
    if (/^[a-f0-9]{24}$/i.test(candidateId)) {
      out.set(candidateId, {
        name: typeof obj.title === 'string' ? obj.title : typeof obj.name === 'string' ? obj.name : undefined,
        image: typeof obj.banner === 'string' ? obj.banner : typeof obj.image === 'string' ? obj.image : undefined,
      });
    }
    if (obj.course && typeof obj.course === 'object') {
      const c = obj.course as Record<string, unknown>;
      const cid = String(c._id || c.id || '').trim();
      if (/^[a-f0-9]{24}$/i.test(cid)) {
        out.set(cid, {
          name: typeof c.title === 'string' ? c.title : typeof c.name === 'string' ? c.name : undefined,
          image: typeof c.banner === 'string' ? c.banner : typeof c.image === 'string' ? c.image : undefined,
        });
      }
    }
    // Only capture _id/id directly when object looks like a course record
    if (
      (typeof obj.title === 'string' || typeof obj.course_name === 'string' || typeof obj.banner === 'string') &&
      (typeof obj._id === 'string' || typeof obj.id === 'string')
    ) {
      const directId = String(obj._id || obj.id || '').trim();
      if (/^[a-f0-9]{24}$/i.test(directId)) {
        out.set(directId, {
          name: typeof obj.title === 'string' ? obj.title : typeof obj.course_name === 'string' ? obj.course_name : undefined,
          image: typeof obj.banner === 'string' ? obj.banner : undefined,
        });
      }
    }
    for (const key of ['courses', 'enrolledCourses', 'purchasedCourses', 'orders', 'items', 'data']) {
      if (obj[key]) extractCourseIdsFromUnknown(obj[key], out, depth + 1);
    }
  }
}

async function discoverUserPurchasedBatches(
  token: string,
  userId: string
): Promise<Array<{batchId: string; name?: string; image?: string}>> {
  const found = new Map<string, {name?: string; image?: string}>();
  const headers = {Authorization: `Bearer ${token}`, Accept: 'application/json'};
  const urls = [
    `${VG_DIRECT_API}/courses?enrolled=true`,
    `${VG_DIRECT_API}/orders`,
    ...(userId && /^[a-f0-9]{24}$/i.test(userId) ? [`${VG_DIRECT_API}/users/${encodeURIComponent(userId)}`] : []),
  ];

  await Promise.allSettled(
    urls.map(async (url) => {
      try {
        const res = await fetch(url, {headers, signal: AbortSignal.timeout(10_000)});
        if (!res.ok) return;
        const json = await res.json().catch(() => null);
        extractCourseIdsFromUnknown(json, found, 0);
      } catch {
        // ignore individual endpoint failure
      }
    })
  );

  // Filter to valid course IDs known in catalog (if catalog loaded) or all 24-hex discovered from orders/courses
  return [...found.entries()].map(([batchId, meta]) => ({
    batchId,
    name: meta.name,
    image: meta.image,
  }));
}

async function verifyTokenForBatch(token: string, batchId: string): Promise<boolean> {
  if (!token || !/^[a-f0-9]{24}$/i.test(batchId)) return false;
  try {
    const res = await fetch(`${VG_DIRECT_API}/courses/${encodeURIComponent(batchId)}/classes`, {
      headers: {Authorization: `Bearer ${token}`, Accept: 'application/json'},
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 401 || res.status === 403 || res.status === 404) {
      return false;
    }
    return res.ok;
  } catch {
    return false;
  }
}

function refreshCachedBatchesOrdering(): void {
  const cachedBatches = apiCache.get('cds:batches');
  if (!cachedBatches) return;
  try {
    const parsed = JSON.parse(cachedBatches.body) as {batches?: Array<Record<string, unknown>>};
    if (Array.isArray(parsed.batches)) {
      parsed.batches = annotateAndSortBatches(parsed.batches);
      apiCache.set('cds:batches', makeDirectJsonEntry(parsed, 5 * 60 * 1000));
    }
  } catch {
    // ignore
  }
}

function resolveBatchPlayability(
  id: string,
  sharedIds: Set<string>,
  liveMap: Record<string, BatchPlayability>
): BatchPlayability {
  if (isBatchDonated(id)) return 'playable';
  const live = liveMap[id];
  if (live === 'playable' || live === 'empty' || live === 'locked') {
    return live;
  }
  if (KNOWN_LOCKED_SHARED_IDS.has(id)) return 'locked';
  if (KNOWN_EMPTY_SHARED_IDS.has(id) || KNOWN_EMPTY_NON_SHARED_IDS.has(id)) return 'empty';
  if (sharedIds.has(id)) return 'playable';
  return 'locked';
}

function annotateAndSortBatches(
  batches: Array<Record<string, unknown>>
): Array<Record<string, unknown>> {
  const sharedIds = getSharedBatchIdsFromCache();
  const liveMap = readPlayabilityCache();
  const rank = (p: BatchPlayability) => (p === 'playable' ? 0 : p === 'empty' ? 1 : 2);
  return batches
    .map((b, idx) => {
      const id = String(b.id || b._id || '').trim();
      const donated = isBatchDonated(id);
      const playability: BatchPlayability = donated
        ? 'playable'
        : resolveBatchPlayability(id, sharedIds, liveMap);
      return {
        idx,
        rank: rank(playability),
        batch: {
          ...b,
          playability,
          is_playable: playability === 'playable',
          ...(donated ? {is_donated: true} : {}),
        },
      };
    })
    .sort((a, b) => (a.rank !== b.rank ? a.rank - b.rank : a.idx - b.idx))
    .map((x) => x.batch);
}

async function refreshSharedBatchPlayability(force = false): Promise<void> {
  if (playabilityRefreshInFlight) return playabilityRefreshInFlight;
  const existing = apiCache.get('meta:batch-playability');
  if (!force && existing && Date.now() - existing.storedAt < 60 * 60 * 1000) {
    return;
  }
  playabilityRefreshInFlight = (async () => {
    const sharedIds = [...getSharedBatchIdsFromCache()];
    if (sharedIds.length === 0) return;
    const tok = await getUpstreamGbToken(false);
    if (!tok) return;
    const headers = {
      origin: VG_ORIGIN,
      referer: `${VG_ORIGIN}/`,
      'x-gb-token': tok,
      Accept: 'application/json',
    };
    const nextMap: Record<string, BatchPlayability> = {...readPlayabilityCache()};
    const checkOne = async (batchId: string): Promise<BatchPlayability | null> => {
      try {
        const subRes = await fetch(
          buildSafeUpstreamUrl(VG_API_ORIGIN, `/api/public/cds/subjects?batch_id=${encodeURIComponent(batchId)}`),
          {headers, signal: AbortSignal.timeout(10_000)}
        );
        if (!subRes.ok) return null;
        const subJson = (await subRes.json().catch(() => null)) as {
          subjects?: Array<{subject_id: string; subject_name: string}>;
        } | null;
        const subs = Array.isArray(subJson?.subjects) ? subJson.subjects : [];
        if (subs.length === 0) return 'empty';
        const sortedSubs = [...subs].sort((a, z) => {
          const sc = (s: {subject_name: string}) =>
            /demo|free|intro|syllabus|guidance|strategy|doubt|notice/i.test(s.subject_name) ? 1 : 0;
          return sc(a) - sc(z);
        });
        let sawAuth = false;
        let sawAnyVideo = false;
        for (const s of sortedSubs.slice(0, 3)) {
          const chRes = await fetch(
            buildSafeUpstreamUrl(
              VG_API_ORIGIN,
              `/api/public/cds/chapters?batch_id=${encodeURIComponent(batchId)}&subject_id=${encodeURIComponent(s.subject_id)}`
            ),
            {headers, signal: AbortSignal.timeout(10_000)}
          );
          const chJson = (await chRes.json().catch(() => null)) as {
            chapters?: Array<{chapter_id: string}>;
          } | null;
          for (const ch of (chJson?.chapters || []).slice(0, 2)) {
            const lecRes = await fetch(
              buildSafeUpstreamUrl(
                VG_API_ORIGIN,
                `/api/public/cds/lectures?batch_id=${encodeURIComponent(batchId)}&subject_id=${encodeURIComponent(s.subject_id)}&chapter_id=${encodeURIComponent(ch.chapter_id)}`
              ),
              {headers, signal: AbortSignal.timeout(10_000)}
            );
            const lecJson = (await lecRes.json().catch(() => null)) as {
              lectures?: Array<{lecture_id: string; has_video?: boolean; video_token?: string}>;
            } | null;
            const vids = (lecJson?.lectures || []).filter(
              (l) => l.has_video && !String(l.lecture_id).startsWith('pdf-')
            );
            if (vids.length === 0) continue;
            sawAnyVideo = true;
            const pick = vids.find((l) => !l.video_token || !/youtu/i.test(l.video_token)) || vids[0];
            const vidRes = await fetch(
              buildSafeUpstreamUrl(
                VG_API_ORIGIN,
                `/api/public/cds/video?batch_id=${encodeURIComponent(batchId)}&subject_id=${encodeURIComponent(s.subject_id)}&chapter_id=${encodeURIComponent(ch.chapter_id)}&video_id=${encodeURIComponent(pick.lecture_id)}`
              ),
              {headers, signal: AbortSignal.timeout(12_000)}
            );
            const vidJson = (await vidRes.json().catch(() => null)) as {
              status?: boolean;
              auth_required?: boolean;
              video_url?: string;
              video_urls?: string[];
            } | null;
            if (vidRes.ok && vidJson?.status !== false && (vidJson?.video_url || vidJson?.video_urls?.length)) {
              return 'playable';
            }
            if (vidRes.status === 401 && vidJson?.auth_required) {
              sawAuth = true;
            }
          }
        }
        if (sawAuth) return 'locked';
        if (!sawAnyVideo) return 'empty';
        return null;
      } catch {
        return null;
      }
    };

    for (let i = 0; i < sharedIds.length; i += 6) {
      const chunk = sharedIds.slice(i, i + 6);
      const results = await Promise.all(
        chunk.map(async (id) => ({id, status: await checkOne(id)}))
      );
      for (const r of results) {
        if (r.status) nextMap[r.id] = r.status;
      }
    }
    apiCache.set('meta:batch-playability', makeDirectJsonEntry({map: nextMap, updatedAt: Date.now()}, 60 * 60 * 1000));
    // Re-sort cached cds:batches immediately with fresh statuses
    const cachedBatches = apiCache.get('cds:batches');
    if (cachedBatches) {
      try {
        const parsed = JSON.parse(cachedBatches.body) as {batches?: Array<Record<string, unknown>>};
        if (Array.isArray(parsed.batches)) {
          parsed.batches = annotateAndSortBatches(parsed.batches);
          apiCache.set('cds:batches', makeDirectJsonEntry(parsed, 5 * 60 * 1000));
        }
      } catch {
        // ignore
      }
    }
    scheduleDiskFlush();
  })().finally(() => {
    playabilityRefreshInFlight = null;
  });
  return playabilityRefreshInFlight;
}

async function fetchDirectVidyagramBatches(): Promise<CacheEntry | null> {
  try {
    const [curatedJson, page1Res] = await Promise.all([
      fetchUpstreamCdsJson<{batches?: Array<Record<string, unknown>>}>('/api/public/cds/batches'),
      fetch(`${VG_DIRECT_API}/courses/search?page=1&limit=100`, {
        headers: {Accept: 'application/json'},
        signal: AbortSignal.timeout(12_000),
      }).catch(() => null),
    ]);

    const merged = new Map<string, Record<string, unknown>>();
    const curated = Array.isArray(curatedJson?.batches) ? curatedJson.batches : [];
    for (const b of curated) {
      const id = String(b.id || b._id || '').trim();
      if (!id) continue;
      merged.set(id, {
        id,
        name: String(b.name || b.course_name || 'Study Batch').trim(),
        previewImage: b.previewImage || b.thumbnail || b.image || undefined,
        image: b.image || b.previewImage || b.thumbnail || undefined,
        price: b.price ?? 0,
        is_free: Boolean(b.is_free),
      });
    }

    if (page1Res?.ok) {
      const page1 = (await page1Res.json().catch(() => null)) as {
        data?: {courses?: Array<Record<string, unknown>>; pagination?: {totalPages?: number}};
      } | null;
      const courses = [...(page1?.data?.courses || [])];
      const totalPages = Math.min(Number(page1?.data?.pagination?.totalPages || 1), 4);
      if (totalPages > 1) {
        const rest = await Promise.all(
          Array.from({length: totalPages - 1}, (_, i) => i + 2).map((p) =>
            fetch(`${VG_DIRECT_API}/courses/search?page=${p}&limit=100`, {
              headers: {Accept: 'application/json'},
              signal: AbortSignal.timeout(10_000),
            })
              .then((r) => (r.ok ? r.json() : null))
              .catch(() => null)
          )
        );
        for (const pj of rest) {
          const arr = (pj as {data?: {courses?: Array<Record<string, unknown>>}} | null)?.data?.courses;
          if (Array.isArray(arr)) courses.push(...arr);
        }
      }
      for (const c of courses) {
        const id = String(c.id || c._id || '').trim();
        if (!id) continue;
        const existing = merged.get(id);
        if (!existing) {
          merged.set(id, {
            id,
            name: String(c.title || 'Study Batch').trim(),
            previewImage: c.banner || c.bannerWebsite || undefined,
            image: c.banner || c.bannerWebsite || undefined,
            price: c.discountPrice ?? c.price ?? 0,
            is_free: Boolean(c.isFree),
          });
        } else if (!existing.image && (c.banner || c.bannerWebsite)) {
          existing.image = c.banner || c.bannerWebsite;
          existing.previewImage = existing.previewImage || c.banner || c.bannerWebsite;
        }
      }
    }

    const mapped = annotateAndSortBatches([...merged.values()]);
    if (mapped.length === 0) return null;
    return makeDirectJsonEntry(
      {
        status: true,
        source: 'vidyagram-direct',
        curatedFirst: true,
        total: mapped.length,
        batches: mapped,
      },
      5 * 60 * 1000
    );
  } catch {
    return null;
  }
}

async function syncCourseClassesDirect(batchId: string, writeHierarchyCache = false): Promise<boolean> {
  if (!/^[a-f0-9]{24}$/i.test(batchId)) return false;
  try {
    const res = await fetch(`${VG_DIRECT_API}/courses/${encodeURIComponent(batchId)}/classes`, {
      headers: {Accept: 'application/json'},
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return false;
    const json = (await res.json().catch(() => null)) as {
      data?: {classes?: Array<Record<string, unknown>>};
    } | null;
    const groups = Array.isArray(json?.data?.classes) ? json.data.classes : [];
    if (groups.length === 0) return false;

    const subjectMap = new Map<
      string,
      {
        subject_id: string;
        subject_name: string;
        chapters: Map<string, {chapter_id: string; chapter_name: string; lectures: Array<Record<string, unknown>>}>;
      }
    >();

    for (const grp of groups) {
      const grpTopicId = String(grp.topicId || '').trim();
      const grpTopicName = String(grp.topicName || 'General').trim();
      const classList = Array.isArray(grp.classes) ? (grp.classes as Array<Record<string, unknown>>) : [];

      for (const cls of classList) {
        const sec = (cls.section || {}) as Record<string, unknown>;
        const top = (cls.topic || {}) as Record<string, unknown>;
        const subjectId = String(sec._id || sec.id || 'general').trim() || 'general';
        const subjectName = String(sec.sectionName || 'All Content').trim() || 'All Content';
        const chapterId = String(top._id || top.id || grpTopicId || subjectId).trim() || subjectId;
        const chapterName = String(top.topicName || grpTopicName || 'General').trim() || 'General';

        let subEntry = subjectMap.get(subjectId);
        if (!subEntry) {
          subEntry = {subject_id: subjectId, subject_name: subjectName, chapters: new Map()};
          subjectMap.set(subjectId, subEntry);
        }
        let chEntry = subEntry.chapters.get(chapterId);
        if (!chEntry) {
          chEntry = {chapter_id: chapterId, chapter_name: chapterName, lectures: []};
          subEntry.chapters.set(chapterId, chEntry);
        }

        const pdfList = Array.isArray(cls.classPdf)
          ? (cls.classPdf as Array<Record<string, unknown>>).map((p, idx) => ({
              pdf_id: String(p.id || p._id || `${cls.classId || cls._id}-pdf-${idx}`),
              pdf_title: String(p.title || 'Notes PDF').trim(),
              pdf_url: String(p.link || p.url || '').trim(),
              date: p.createdAt ? String(p.createdAt) : undefined,
            }))
          : [];

        const classTests = Array.isArray(cls.classTest)
          ? (cls.classTest as Array<Record<string, unknown>>).map((t) => ({
              testId: String(t.id || t._id || '').trim(),
              title: String(t.series_name || t.title || t.name || 'Class Test').trim(),
              sectionName: subjectName,
              topicName: chapterName,
              durationMinutes: Number(t.series_time || 15),
              totalQuestions: Number(t.totalQuestion || t.totalquestion || 10),
              marks: Number(t.marks || 2),
              negativeMarks: Number(t.negative_marks || 25),
              isFree: Boolean(t.is_free),
              batchId,
              batchName: String((json?.data as Record<string, unknown> | undefined)?.course && ((json?.data as Record<string, unknown>).course as Record<string, unknown>).title || '').trim(),
              source: 'class-test' as const,
            }))
          : [];

        chEntry.lectures.push({
          lecture_id: String(cls.classId || cls._id || '').trim(),
          lecture_title: String(cls.title || 'Lecture').trim(),
          image: cls.image ? String(cls.image) : undefined,
          date_time: cls.classCreatedAt ? String(cls.classCreatedAt) : undefined,
          duration: cls.duration,
          has_video: true,
          video_token: extractYoutubeOrDirectUrl(cls) || undefined,
          is_live: Boolean(cls.isLive),
          stream_status: cls.streamStatus ? String(cls.streamStatus) : undefined,
          is_blinking: Boolean(cls.isBlinking),
          teacher_name: cls.teacherName ? String(cls.teacherName) : undefined,
          start_date: cls.startDate ? String(cls.startDate) : undefined,
          end_date: cls.endDate ? String(cls.endDate) : undefined,
          pdfs: pdfList,
        });

        for (const ct of classTests) {
          if (ct.testId) {
            const existingList = courseClassTestsCache.get(batchId) || [];
            if (!existingList.some((x) => x.testId === ct.testId)) {
              existingList.push(ct);
              courseClassTestsCache.set(batchId, existingList);
            }
          }
        }
      }
    }

    // Extract live / recent live sessions for this course
    const courseMeta = directCoursesCache?.items.find((c) => c.id === batchId);
    const courseInfoObj = (json?.data as Record<string, unknown> | undefined)?.course as Record<string, unknown> | undefined;
    const courseTitle = String(courseInfoObj?.title || courseMeta?.title || `Batch ${batchId}`).trim();
    const courseBanner = (courseInfoObj?.banner || courseInfoObj?.bannerWebsite || courseMeta?.image) as string | undefined;
    const liveItems: LiveClassPayload[] = [];
    const nowMs = Date.now();
    for (const grp of groups) {
      const grpTopicId = String(grp.topicId || '').trim();
      const grpTopicName = String(grp.topicName || 'General').trim();
      const classList = Array.isArray(grp.classes) ? (grp.classes as Array<Record<string, unknown>>) : [];
      for (const cls of classList) {
        const rawStatus = String(cls.streamStatus || '').toLowerCase();
        const isLiveNow = rawStatus === 'live' || Boolean(cls.isBlinking);
        const isUpcoming = rawStatus === 'upcoming' || rawStatus === 'scheduled';
        const startMs = cls.startDate ? Date.parse(String(cls.startDate)) : 0;
        const endMs = cls.endDate ? Date.parse(String(cls.endDate)) : 0;
        const isRecentLive =
          Boolean(cls.isLive) &&
          ((startMs > 0 && nowMs - startMs < 24 * 60 * 60 * 1000) ||
            (endMs > 0 && nowMs - endMs < 24 * 60 * 60 * 1000));
        if (!isLiveNow && !isUpcoming && !isRecentLive) continue;

        const sec = (cls.section || {}) as Record<string, unknown>;
        const top = (cls.topic || {}) as Record<string, unknown>;
        const subjectId = String(sec._id || sec.id || 'general').trim() || 'general';
        const subjectName = String(sec.sectionName || cls.sectionName || 'All Content').trim() || 'All Content';
        const chapterId = String(top._id || top.id || grpTopicId || subjectId).trim() || subjectId;
        const chapterName = String(top.topicName || cls.topicName || grpTopicName || 'General').trim() || 'General';
        const classId = String(cls.classId || cls._id || '').trim();
        if (!classId) continue;
        const pdfs = Array.isArray(cls.classPdf)
          ? (cls.classPdf as Array<Record<string, unknown>>).map((p, idx) => ({
              pdf_id: String(p.id || p._id || `${classId}-pdf-${idx}`),
              pdf_title: String(p.title || 'Notes PDF').trim(),
              pdf_url: String(p.link || p.url || '').trim(),
              date: p.createdAt ? String(p.createdAt) : undefined,
            }))
          : [];
        const directLink = extractYoutubeOrDirectUrl(cls);
        liveItems.push({
          classId,
          batchId,
          batchName: courseTitle,
          batchImage: courseBanner ? String(courseBanner) : undefined,
          subjectId,
          subjectName,
          chapterId,
          chapterName,
          title: String(cls.title || 'Live Class').trim(),
          teacherName: cls.teacherName ? String(cls.teacherName).trim() : undefined,
          image: cls.image ? String(cls.image) : courseBanner ? String(courseBanner) : undefined,
          streamStatus: isLiveNow ? 'live' : isUpcoming ? 'upcoming' : 'ended',
          isBlinking: Boolean(cls.isBlinking),
          isLive: Boolean(cls.isLive),
          hasPlayback: cls.hasPlayback !== false,
          startDate: cls.startDate ? String(cls.startDate) : undefined,
          endDate: cls.endDate ? String(cls.endDate) : undefined,
          duration: cls.duration as string | number | undefined,
          viewCount: typeof cls.viewCount === 'number' ? cls.viewCount : undefined,
          videoToken: directLink || undefined,
          pdfs,
        });
      }
    }
    courseLiveClassesCache.set(batchId, liveItems);

    if (writeHierarchyCache) {
      // Merge standalone course PDFs so direct fallback includes Planners, Sheets & Class Notes
      try {
        const pdfRes = await fetch(`${VG_DIRECT_API}/courses/${encodeURIComponent(batchId)}/pdfs?limit=200`, {
          headers: {Accept: 'application/json'},
          signal: AbortSignal.timeout(12_000),
        });
        if (pdfRes.ok) {
          const pdfJson = (await pdfRes.json().catch(() => null)) as {
            data?: {pdfs?: Array<Record<string, unknown>>};
          } | null;
          const standalonePdfs = Array.isArray(pdfJson?.data?.pdfs) ? pdfJson.data.pdfs : [];
          for (const p of standalonePdfs) {
            const pid = String(p.id || p._id || '').trim();
            if (!pid) continue;
            const sec = (p.section || {}) as Record<string, unknown>;
            const top = (p.topic || {}) as Record<string, unknown>;
            const subjectId = String(sec.id || sec._id || 'general').trim() || 'general';
            const subjectName = String(sec.sectionName || 'All Content').trim() || 'All Content';
            const chapterId = String(top.id || top._id || subjectId).trim() || subjectId;
            const chapterName = String(top.topicName || 'Study Notes').trim() || 'Study Notes';
            let subEntry = subjectMap.get(subjectId);
            if (!subEntry) {
              subEntry = {subject_id: subjectId, subject_name: subjectName, chapters: new Map()};
              subjectMap.set(subjectId, subEntry);
            }
            let chEntry = subEntry.chapters.get(chapterId);
            if (!chEntry) {
              chEntry = {chapter_id: chapterId, chapter_name: chapterName, lectures: []};
              subEntry.chapters.set(chapterId, chEntry);
            }
            const alreadyListed = chEntry.lectures.some((l) =>
              Array.isArray(l.pdfs) && (l.pdfs as Array<Record<string, unknown>>).some((x) => x.pdf_id === pid)
            );
            if (!alreadyListed) {
              chEntry.lectures.push({
                lecture_id: `pdf-${pid}`,
                lecture_title: String(p.title || 'Notes PDF').trim(),
                date_time: p.createdAt ? String(p.createdAt) : undefined,
                has_video: false,
                pdfs: [
                  {
                    pdf_id: pid,
                    pdf_title: String(p.title || 'Notes PDF').trim(),
                    pdf_url: String(p.link || p.url || '').trim(),
                    date: p.createdAt ? String(p.createdAt) : undefined,
                  },
                ],
              });
            }
          }
        }
      } catch {
        // non-fatal
      }

      const subjectsPayload = {
        status: true,
        batch_id: batchId,
        source: 'vidyagram-direct-fallback',
        subjects: [...subjectMap.values()].map((s) => ({
          subject_id: s.subject_id,
          subject_name: s.subject_name,
          chapter_count: s.chapters.size,
        })),
      };
      apiCache.set(`cds:subjects:${batchId}`, makeDirectJsonEntry(subjectsPayload, 10 * 60 * 1000));

      for (const sub of subjectMap.values()) {
        const chaptersPayload = {
          status: true,
          batch_id: batchId,
          subject_id: sub.subject_id,
          source: 'vidyagram-direct-fallback',
          chapters: [...sub.chapters.values()].map((c) => ({
            chapter_id: c.chapter_id,
            chapter_name: c.chapter_name,
          })),
        };
        apiCache.set(
          `cds:chapters:${batchId}:${sub.subject_id}`,
          makeDirectJsonEntry(chaptersPayload, 10 * 60 * 1000)
        );

        for (const ch of sub.chapters.values()) {
          const lecturesPayload = {
            status: true,
            batch_id: batchId,
            subject_id: sub.subject_id,
            chapter_id: ch.chapter_id,
            source: 'vidyagram-direct-fallback',
            lectures: ch.lectures,
          };
          apiCache.set(
            `cds:lectures:${batchId}:${sub.subject_id}:${ch.chapter_id}`,
            makeDirectJsonEntry(lecturesPayload, 5 * 60 * 1000)
          );
        }
      }
      scheduleDiskFlush();
    }
    return true;
  } catch {
    return false;
  }
}

async function fetchAllDirectCourses(force = false): Promise<DirectCourseMeta[]> {
  const now = Date.now();
  if (!force && directCoursesCache && now - directCoursesCache.fetchedAt < 5 * 60 * 1000) {
    return directCoursesCache.items;
  }
  if (!force && directCoursesInFlight) {
    return directCoursesInFlight;
  }
  directCoursesInFlight = (async () => {
    try {
      const page1Res = await fetch(`${VG_DIRECT_API}/courses/search?page=1&limit=100`, {
        headers: {Accept: 'application/json'},
        signal: AbortSignal.timeout(12_000),
      });
      if (!page1Res.ok) return directCoursesCache?.items || [];
      const page1 = (await page1Res.json().catch(() => null)) as {
        data?: {courses?: Array<Record<string, unknown>>; pagination?: {totalPages?: number}};
      } | null;
      const rawCourses = [...(page1?.data?.courses || [])];
      const totalPages = Math.min(Number(page1?.data?.pagination?.totalPages || 1), 6);
      if (totalPages > 1) {
        const restPages = await Promise.all(
          Array.from({length: totalPages - 1}, (_, i) => i + 2).map((p) =>
            fetch(`${VG_DIRECT_API}/courses/search?page=${p}&limit=100`, {
              headers: {Accept: 'application/json'},
              signal: AbortSignal.timeout(10_000),
            })
              .then((r) => (r.ok ? r.json() : null))
              .catch(() => null)
          )
        );
        for (const pj of restPages) {
          const arr = (pj as {data?: {courses?: Array<Record<string, unknown>>}} | null)?.data?.courses;
          if (Array.isArray(arr)) rawCourses.push(...arr);
        }
      }
      const mapped: DirectCourseMeta[] = rawCourses
        .map((c) => ({
          id: String(c.id || c._id || '').trim(),
          title: String(c.title || 'Study Batch').trim(),
          image: (c.banner || c.bannerWebsite || undefined) as string | undefined,
          isLive: Boolean(c.isLive || Number(c.liveClassesCount || 0) > 0),
          isFree: Boolean(c.isFree),
        }))
        .filter((c) => /^[a-f0-9]{24}$/i.test(c.id));
      if (mapped.length > 0) {
        directCoursesCache = {items: mapped, fetchedAt: Date.now()};
      }
      return mapped.length > 0 ? mapped : directCoursesCache?.items || [];
    } catch {
      return directCoursesCache?.items || [];
    }
  })().finally(() => {
    directCoursesInFlight = null;
  });
  return directCoursesInFlight;
}

async function getBatchTestsDirect(batchId: string, batchName?: string): Promise<CourseTestPayload[]> {
  if (!/^[a-f0-9]{24}$/i.test(batchId)) return [];
  const cacheKey = `vg:tests:${batchId}`;
  const existing = apiCache.get(cacheKey);
  if (existing && Date.now() - existing.storedAt < existing.softTtlMs) {
    try {
      const parsed = JSON.parse(existing.body) as {tests?: CourseTestPayload[]};
      if (Array.isArray(parsed.tests)) return parsed.tests;
    } catch {
      // ignore
    }
  }

  const courseTitle =
    batchName ||
    directCoursesCache?.items.find((c) => c.id === batchId)?.title ||
    `Batch ${batchId}`;

  const testsMap = new Map<string, CourseTestPayload>();
  try {
    const parseTestsPage = (list: Array<Record<string, unknown>>) => {
      for (const t of list) {
        const testId = String(t.testId || t._id || t.id || '').trim();
        if (!testId) continue;
        testsMap.set(testId, {
          testId,
          assignmentId: t.assignmentId ? String(t.assignmentId) : undefined,
          title: String(t.series_name || t.title || 'Mock Test').trim(),
          sectionName: String(t.sectionName || t.overrideSectionName || t.customTag || 'General Tests').trim(),
          topicName: t.topicName ? String(t.topicName).trim() : undefined,
          customTag: t.customTag ? String(t.customTag).trim() : undefined,
          durationMinutes: Number(t.series_time || 30),
          totalQuestions: Number(t.totalquestion || t.totalQuestion || 0),
          marks: Number(t.marks || 2),
          negativeMarks: Number(t.negative_marks ?? 25),
          isFree: Boolean(t.is_free),
          pattern: t.pattern ? String(t.pattern) : undefined,
          startDate: t.startDate ? String(t.startDate) : undefined,
          batchId,
          batchName: courseTitle,
          source: 'course-tests',
        });
      }
    };

    const res = await fetch(`${VG_DIRECT_API}/courses/${encodeURIComponent(batchId)}/tests?page=1&limit=100`, {
      headers: {Accept: 'application/json'},
      signal: AbortSignal.timeout(12_000),
    });
    if (res.ok) {
      const json = (await res.json().catch(() => null)) as {
        data?: {tests?: Array<Record<string, unknown>>; pagination?: {totalPages?: number}};
      } | null;
      const list = Array.isArray(json?.data?.tests) ? json.data.tests : [];
      parseTestsPage(list);
      const totalPages = Math.min(Number(json?.data?.pagination?.totalPages || 1), 10);
      if (totalPages > 1) {
        const extra = await Promise.all(
          Array.from({length: totalPages - 1}, (_, i) => i + 2).map((p) =>
            fetch(`${VG_DIRECT_API}/courses/${encodeURIComponent(batchId)}/tests?page=${p}&limit=100`, {
              headers: {Accept: 'application/json'},
              signal: AbortSignal.timeout(10_000),
            })
              .then((r) => (r.ok ? r.json() : null))
              .catch(() => null)
          )
        );
        for (const ej of extra) {
          const arr = (ej as {data?: {tests?: Array<Record<string, unknown>>}} | null)?.data?.tests;
          if (Array.isArray(arr)) parseTestsPage(arr);
        }
      }
    }
  } catch {
    // non-fatal
  }

  // Also include any classTest items attached inside lectures
  if (!courseClassTestsCache.has(batchId)) {
    await syncCourseClassesDirect(batchId);
  }
  const classTests = courseClassTestsCache.get(batchId) || [];
  for (const ct of classTests) {
    if (!testsMap.has(ct.testId)) {
      testsMap.set(ct.testId, {...ct, batchName: ct.batchName || courseTitle});
    }
  }

  const out = [...testsMap.values()];
  apiCache.set(cacheKey, makeDirectJsonEntry({status: true, batch_id: batchId, tests: out}, 5 * 60 * 1000));
  scheduleDiskFlush();
  return out;
}

async function getAllLiveClasses(batchId?: string, force = false): Promise<LiveClassPayload[]> {
  if (batchId) {
    if (/^[a-f0-9]{24}$/i.test(batchId)) {
      if (force || !courseLiveClassesCache.has(batchId)) {
        await syncCourseClassesDirect(batchId);
      }
      const list = [...(courseLiveClassesCache.get(batchId) || [])];
      list.sort((a, b) => {
        const rank = (s: LiveClassPayload['streamStatus']) => (s === 'live' ? 0 : s === 'upcoming' ? 1 : 2);
        return rank(a.streamStatus) - rank(b.streamStatus);
      });
      return list;
    }
    return [];
  }

  const now = Date.now();
  if (!force && globalLiveCache && now - globalLiveCache.fetchedAt < 45_000) {
    return globalLiveCache.items;
  }
  if (!force && globalLiveInFlight) {
    return globalLiveInFlight;
  }

  globalLiveInFlight = (async () => {
    const courses = await fetchAllDirectCourses(false);
    // Prioritize courses marked isLive first, plus sync others in chunks
    const ordered = [
      ...courses.filter((c) => c.isLive),
      ...courses.filter((c) => !c.isLive),
    ];
    for (let i = 0; i < ordered.length; i += 20) {
      const chunk = ordered.slice(i, i + 20);
      await Promise.all(
        chunk.map((c) => {
          if (!force && !c.isLive && courseLiveClassesCache.has(c.id)) {
            return Promise.resolve(true);
          }
          return syncCourseClassesDirect(c.id);
        })
      );
    }

    // Dedupe by classId globally while noting other batches
    const deduped = new Map<string, LiveClassPayload>();
    for (const items of courseLiveClassesCache.values()) {
      for (const item of items) {
        const existing = deduped.get(item.classId);
        if (!existing) {
          deduped.set(item.classId, {...item, alsoInBatches: []});
        } else {
          if (item.streamStatus === 'live' && existing.streamStatus !== 'live') {
            existing.streamStatus = 'live';
            existing.isBlinking = item.isBlinking;
          }
          if (item.batchName && item.batchName !== existing.batchName) {
            existing.alsoInBatches = existing.alsoInBatches || [];
            if (!existing.alsoInBatches.includes(item.batchName)) {
              existing.alsoInBatches.push(item.batchName);
            }
          }
        }
      }
    }

    const result = [...deduped.values()].sort((a, b) => {
      const rank = (s: LiveClassPayload['streamStatus']) => (s === 'live' ? 0 : s === 'upcoming' ? 1 : 2);
      const rDiff = rank(a.streamStatus) - rank(b.streamStatus);
      if (rDiff !== 0) return rDiff;
      const ta = a.startDate ? Date.parse(a.startDate) : 0;
      const tb = b.startDate ? Date.parse(b.startDate) : 0;
      return tb - ta;
    });

    globalLiveCache = {items: result, fetchedAt: Date.now()};
    return result;
  })().finally(() => {
    globalLiveInFlight = null;
  });

  return globalLiveInFlight;
}

async function getAllTestsGlobal(force = false): Promise<CourseTestPayload[]> {
  const now = Date.now();
  if (!force && globalTestsCache && now - globalTestsCache.fetchedAt < 10 * 60 * 1000) {
    return globalTestsCache.items;
  }
  if (!force && globalTestsInFlight) {
    return globalTestsInFlight;
  }

  globalTestsInFlight = (async () => {
    const courses = await fetchAllDirectCourses(false);
    const deduped = new Map<string, CourseTestPayload>();
    for (let i = 0; i < courses.length; i += 20) {
      const chunk = courses.slice(i, i + 20);
      const results = await Promise.all(chunk.map((c) => getBatchTestsDirect(c.id, c.title)));
      for (const list of results) {
        for (const t of list) {
          if (!deduped.has(t.testId)) {
            deduped.set(t.testId, t);
          }
        }
      }
    }
    const items = [...deduped.values()];
    globalTestsCache = {items, fetchedAt: Date.now()};
    return items;
  })().finally(() => {
    globalTestsInFlight = null;
  });

  return globalTestsInFlight;
}

async function getTestDetailDirect(testId: string): Promise<Record<string, unknown> | null> {
  if (!/^[a-f0-9]{24}$/i.test(testId)) return null;
  const cacheKey = `vg:test-detail:${testId}`;
  const existing = apiCache.get(cacheKey);
  if (existing && Date.now() - existing.storedAt < existing.softTtlMs) {
    try {
      return JSON.parse(existing.body) as Record<string, unknown>;
    } catch {
      // ignore
    }
  }

  try {
    const [seriesRes, secQuestionsRes, flatQuestionsRes] = await Promise.all([
      fetch(`${VG_DIRECT_API}/series/${encodeURIComponent(testId)}`, {
        headers: {Accept: 'application/json'},
        signal: AbortSignal.timeout(12_000),
      }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch(`${VG_DIRECT_API}/series/questions/${encodeURIComponent(testId)}`, {
        headers: {Accept: 'application/json'},
        signal: AbortSignal.timeout(15_000),
      }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch(`${VG_DIRECT_API}/series/${encodeURIComponent(testId)}/questions`, {
        headers: {Accept: 'application/json'},
        signal: AbortSignal.timeout(15_000),
      }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ]);

    const seriesData = (seriesRes as {data?: Record<string, unknown>} | null)?.data || {};
    const secRows = Array.isArray((secQuestionsRes as {data?: unknown[]})?.data)
      ? ((secQuestionsRes as {data: Array<Record<string, unknown>>}).data)
      : [];
    const flatRows = Array.isArray((flatQuestionsRes as {data?: unknown[]})?.data)
      ? ((flatQuestionsRes as {data: Array<Record<string, unknown>>}).data)
      : [];

    const flatMap = new Map<string, Record<string, unknown>>();
    for (const q of flatRows) {
      const qid = String(q._id || q.id || q.qid || '').trim();
      if (qid) flatMap.set(qid, q);
    }

    const defaultMarks = Number(seriesData.positive_marks ?? seriesData.marks ?? 2) || 2;
    const seriesNegPct = Number(seriesData.negative_marks ?? 0);

    const sections: Array<{sectionId: string; sectionName: string; sectionTime: number; questionIds: string[]}> = [];
    const normalizedQuestions: Array<Record<string, unknown>> = [];
    const seenQIds = new Set<string>();

    for (const sec of secRows) {
      const secId = String(sec.section_id || 'default').trim();
      const secName = String(sec.section_name || 'All Questions').trim();
      const secTime = Number(sec.section_time || seriesData.series_time || 30);
      const allQ = (sec.all_questions || {}) as Record<string, Array<Record<string, unknown>>>;
      const qList = Array.isArray(allQ[secId]) ? allQ[secId] : Object.values(allQ).flat();
      const qIds: string[] = [];

      for (const q of qList) {
        const qid = String(q._id || q.qid || q.id || '').trim();
        if (!qid || seenQIds.has(qid)) continue;
        seenQIds.add(qid);
        qIds.push(qid);
        const full = flatMap.get(qid) || {};

        const qObj = (full.question || {}) as Record<string, unknown>;
        const questionEn = String(qObj.en || q.question_en || '').trim();
        const questionHi = String(qObj.hi || q.question_hi || questionEn).trim();

        const fullOptions = Array.isArray(full.options) ? (full.options as Array<Record<string, unknown>>) : [];
        const options = [1, 2, 3, 4]
          .map((idx) => {
            const fo = fullOptions[idx - 1] || {};
            const en = String(fo.en || q[`option_en_${idx}`] || '').trim();
            const hi = String(fo.hi || q[`option_hi_${idx}`] || en).trim();
            return {index: String(idx), en, hi};
          })
          .filter((o) => o.en.length > 0 || o.hi.length > 0);

        const ansObj = (full.answer || {}) as Record<string, unknown>;
        const correctOption = String(ansObj.en || ansObj.hi || q.answer || '').trim();
        const solObj = (full.solution || {}) as Record<string, unknown>;
        const solutionEn = String(solObj.en || q.solution_en || '').trim();
        const solutionHi = String(solObj.hi || q.solution_hi || solutionEn).trim();

        const qMarks = Number(full.marks ?? q.marks ?? defaultMarks) || defaultMarks;
        const rawNeg = full.negative_marks ?? q.negative_marks;
        let qNeg = 0;
        if (rawNeg != null && Number.isFinite(Number(rawNeg))) {
          const n = Number(rawNeg);
          qNeg = n >= 10 ? n / 100 : n;
        } else if (seriesNegPct > 0) {
          qNeg = (qMarks * seriesNegPct) / 100;
        }

        normalizedQuestions.push({
          id: qid,
          sectionId: secId,
          sectionName: secName,
          questionEn,
          questionHi,
          options,
          correctOption,
          solutionEn,
          solutionHi,
          marks: qMarks,
          negativeMarks: Number(qNeg.toFixed(2)),
          quesType: String(full.quesType || q.quesType || 'single_choice'),
        });
      }

      if (qIds.length > 0) {
        sections.push({sectionId: secId, sectionName: secName, sectionTime: secTime, questionIds: qIds});
      }
    }

    // Fallback if secRows was empty but flatRows has questions
    if (normalizedQuestions.length === 0 && flatRows.length > 0) {
      const qIds: string[] = [];
      for (const full of flatRows) {
        const qid = String(full._id || full.id || full.qid || '').trim();
        if (!qid || seenQIds.has(qid)) continue;
        seenQIds.add(qid);
        qIds.push(qid);
        const qObj = (full.question || {}) as Record<string, unknown>;
        const fullOptions = Array.isArray(full.options) ? (full.options as Array<Record<string, unknown>>) : [];
        const options = fullOptions.map((fo, i) => ({
          index: String(i + 1),
          en: String(fo?.en || '').trim(),
          hi: String(fo?.hi || fo?.en || '').trim(),
        }));
        const ansObj = (full.answer || {}) as Record<string, unknown>;
        const solObj = (full.solution || {}) as Record<string, unknown>;
        const qMarks = Number(full.marks ?? defaultMarks) || defaultMarks;
        const rawNeg = full.negative_marks;
        const qNeg =
          rawNeg != null && Number.isFinite(Number(rawNeg))
            ? Number(rawNeg) >= 10
              ? Number(rawNeg) / 100
              : Number(rawNeg)
            : (qMarks * seriesNegPct) / 100;
        normalizedQuestions.push({
          id: qid,
          sectionId: 'default',
          sectionName: 'All Questions',
          questionEn: String(qObj.en || '').trim(),
          questionHi: String(qObj.hi || qObj.en || '').trim(),
          options,
          correctOption: String(ansObj.en || ansObj.hi || '').trim(),
          solutionEn: String(solObj.en || '').trim(),
          solutionHi: String(solObj.hi || solObj.en || '').trim(),
          marks: qMarks,
          negativeMarks: Number(qNeg.toFixed(2)),
          quesType: String(full.quesType || 'single_choice'),
        });
      }
      sections.push({
        sectionId: 'default',
        sectionName: 'All Questions',
        sectionTime: Number(seriesData.series_time || 30),
        questionIds: qIds,
      });
    }

    if (normalizedQuestions.length === 0) return null;

    const payload = {
      status: true,
      test: {
        testId,
        title: String(seriesData.series_name || secRows[0]?.series_name || 'Mock Test').trim(),
        durationMinutes: Number(seriesData.series_time || secRows[0]?.series_time || 30),
        totalQuestions: normalizedQuestions.length,
        positiveMarks: defaultMarks,
        negativeMarksPct: seriesNegPct,
        isBilingual: Boolean(seriesData.is_bi_langual ?? secRows[0]?.is_bi_langual ?? true),
        isFree: Boolean(seriesData.is_free),
      },
      sections,
      questions: normalizedQuestions,
    };

    apiCache.set(cacheKey, makeDirectJsonEntry(payload, 30 * 60 * 1000));
    scheduleDiskFlush();
    return payload;
  } catch {
    return null;
  }
}

async function fetchDirectVidyagramFallback(
  req: Request,
  cleanUrl: string,
  vgToken: string
): Promise<CacheEntry | null> {
  const pathOnly = cleanUrl.split('?')[0].toLowerCase();

  if (pathOnly === '/api/public/gb-auth') {
    return makeDirectJsonEntry(
      {
        token: 'gb-local-session',
        expires_at: Date.now() + 30 * 60 * 1000,
        local: true,
      },
      3 * 60 * 1000
    );
  }

  if (pathOnly === '/api/public/cds/batches') {
    return fetchDirectVidyagramBatches();
  }

  if (pathOnly === '/api/public/vg-login' && req.method.toUpperCase() === 'POST') {
    const direct = await fetchDirectVidyagramBatches();
    if (!direct) return null;
    try {
      const parsed = JSON.parse(direct.body) as {batches?: Array<Record<string, unknown>>};
      const batches = (parsed.batches || []).map((b) => ({
        id: b.id,
        name: b.name,
        image: b.previewImage || b.image,
      }));
      return makeDirectJsonEntry({ok: true, batches}, 5 * 60 * 1000);
    } catch {
      return null;
    }
  }

  if (pathOnly === '/api/public/cds/subjects') {
    const batchId = String(req.query.batch_id || '');
    if (await syncCourseClassesDirect(batchId, true)) {
      return apiCache.get(`cds:subjects:${batchId}`) || null;
    }
    return null;
  }

  if (pathOnly === '/api/public/cds/chapters') {
    const batchId = String(req.query.batch_id || '');
    const subjectId = String(req.query.subject_id || '');
    if (await syncCourseClassesDirect(batchId, true)) {
      return apiCache.get(`cds:chapters:${batchId}:${subjectId}`) || null;
    }
    return null;
  }

  if (pathOnly === '/api/public/cds/lectures') {
    const batchId = String(req.query.batch_id || '');
    const subjectId = String(req.query.subject_id || '');
    const chapterId = String(req.query.chapter_id || '');
    if (await syncCourseClassesDirect(batchId, true)) {
      return apiCache.get(`cds:lectures:${batchId}:${subjectId}:${chapterId}`) || null;
    }
    return null;
  }

  if (pathOnly === '/api/public/cds/video') {
    const batchId = String(req.query.batch_id || '');
    const videoId = String(req.query.video_id || '');
    const queryToken = String(req.query.video_token || '').trim();
    if (/^https?:\/\/.*(youtube\.com|youtu\.be|\.(m3u8|mp4|webm)(?:[?#]|$))/i.test(queryToken)) {
      return makeDirectJsonEntry(
        {
          status: true,
          batch_id: batchId,
          video_id: videoId,
          video_url: queryToken,
          video_urls: [queryToken],
          source: 'vidyagram-token',
        },
        60 * 1000
      );
    }
    if (!/^[a-f0-9]{24}$/i.test(videoId)) return null;
    try {
      const headers: Record<string, string> = {Accept: 'application/json'};
      if (vgToken) headers.Authorization = `Bearer ${vgToken}`;
      const r = await fetch(`${VG_DIRECT_API}/classes/${encodeURIComponent(videoId)}`, {
        headers,
        signal: AbortSignal.timeout(12_000),
      });
      const json = (await r.json().catch(() => null)) as {data?: Record<string, unknown>} | null;
      const link = extractYoutubeOrDirectUrl(json?.data);
      if (r.ok && link) {
        return makeDirectJsonEntry(
          {
            status: true,
            batch_id: batchId,
            video_id: videoId,
            video_url: link,
            video_urls: [link],
            source: 'vidyagram-direct',
          },
          25 * 1000
        );
      }
    } catch {
      // ignore
    }
    return null;
  }

  if (pathOnly === '/api/public/cds/pdf') {
    const pdfId = String(req.query.pdf_id || '');
    if (!/^[a-f0-9]{24}$/i.test(pdfId)) return null;
    if (!vgToken) {
      return {
        status: 401,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify({
          status: false,
          auth_required: true,
          message: 'Please sign in with your Course Account to open these PDF notes.',
        }),
        storedAt: Date.now(),
        softTtlMs: 0,
      };
    }
    try {
      const r = await fetch(`${VG_DIRECT_API}/pdfs/${encodeURIComponent(pdfId)}`, {
        headers: {Accept: 'application/json', Authorization: `Bearer ${vgToken}`},
        signal: AbortSignal.timeout(12_000),
      });
      const json = (await r.json().catch(() => null)) as {data?: Record<string, unknown>} | null;
      const d = json?.data;
      const pdfUrl = String(d?.link || d?.pdf_url || d?.url || '').trim();
      if (r.ok && pdfUrl) {
        return makeDirectJsonEntry({status: true, pdf_url: pdfUrl, source: 'vidyagram-direct'}, 30 * 60 * 1000);
      }
    } catch {
      // ignore
    }
    return null;
  }

  return null;
}

async function fetchUpstreamWithRotation(
  req: Request,
  cleanUrl: string
): Promise<CacheEntry | null> {
  const pathOnly = cleanUrl.split('?')[0].toLowerCase();

  // Always return curated-first merged batch catalog for /api/public/cds/batches
  if (pathOnly === '/api/public/cds/batches') {
    const allBatches = await fetchDirectVidyagramBatches();
    if (allBatches) return allBatches;
  }

  const method = req.method.toUpperCase();
  const hasBody = method !== 'GET' && method !== 'HEAD';
  const bodyBuffer =
    hasBody && Buffer.isBuffer(req.body) && req.body.length > 0 ? req.body : undefined;
  const vgToken = getVgTokenForReq(req);

  const callVideoWithChapter = async (
    targetCleanUrl: string,
    overrideVgToken?: string
  ): Promise<{
    entry: CacheEntry | null;
    authRequiredBody: string | null;
    needsFolderRetry: boolean;
  }> => {
    const upstreamUrl = buildSafeUpstreamUrl(VG_API_ORIGIN, targetCleanUrl);
    const now = Date.now();
    const originsToTry = VG_ROTATION_ORIGINS.filter(
      (origin) => (upstreamCooldownUntil.get(origin) || 0) <= now
    );
    const candidates = originsToTry.length > 0 ? originsToTry : VG_ROTATION_ORIGINS;

    let sawAuthBody: string | null = null;
    let needsFolderRetry = false;

    for (const origin of candidates) {
      try {
        const headers = getForwardedHeaders(req, origin, `${origin}/`);
        if (overrideVgToken) {
          headers.set('x-vg-token', overrideVgToken);
        } else if (vgToken && !headers.has('x-vg-token')) {
          headers.set('x-vg-token', vgToken);
        }
        if (!headers.has('x-gb-token') && !targetCleanUrl.includes('/gb-auth')) {
          const tok = await getUpstreamGbToken(false);
          if (tok) headers.set('x-gb-token', tok);
        }

        const upstreamRes = await fetch(upstreamUrl, {
          method,
          headers,
          body: bodyBuffer ? new Uint8Array(bodyBuffer) : undefined,
          redirect: 'follow',
          signal: AbortSignal.timeout(15_000),
        });

        if (upstreamRes.status === 429 || upstreamRes.status === 403 || upstreamRes.status === 502 || upstreamRes.status === 504) {
          upstreamCooldownUntil.set(origin, Date.now() + 15_000);
          continue;
        }

        const ct = (upstreamRes.headers.get('content-type') || 'application/json; charset=utf-8').toLowerCase();
        const rawText = await upstreamRes.text();

        if (upstreamRes.status === 401 && !targetCleanUrl.includes('/gb-auth')) {
          try {
            const parsed401 = JSON.parse(rawText) as {auth_required?: boolean};
            if (parsed401?.auth_required) {
              sawAuthBody = rawText;
              break;
            }
          } catch {
            // refresh gb-auth token below
          }
          const refreshedTok = await getUpstreamGbToken(true);
          if (refreshedTok) {
            headers.set('x-gb-token', refreshedTok);
            const retryRes = await fetch(upstreamUrl, {
              method,
              headers,
              body: bodyBuffer ? new Uint8Array(bodyBuffer) : undefined,
              redirect: 'follow',
              signal: AbortSignal.timeout(15_000),
            });
            const retryCt = (retryRes.headers.get('content-type') || 'application/json').toLowerCase();
            const retryText = await retryRes.text();
            if (retryRes.ok) {
              const retryBody = rewriteApiText(retryText, retryCt);
              if (!retryCt.includes('json') || isHealthyJsonPayload(targetCleanUrl, retryBody)) {
                return {
                  entry: {
                    status: retryRes.status,
                    contentType: retryCt,
                    body: retryBody,
                    storedAt: Date.now(),
                    softTtlMs: 0,
                  },
                  authRequiredBody: null,
                  needsFolderRetry: false,
                };
              }
            } else if (retryRes.status === 401) {
              try {
                if ((JSON.parse(retryText) as {auth_required?: boolean})?.auth_required) {
                  sawAuthBody = retryText;
                  break;
                }
              } catch {
                // ignore
              }
            } else if (
              (retryRes.status === 503 || retryRes.status === 404) &&
              /folder|chapter mein nahi mila/i.test(retryText)
            ) {
              needsFolderRetry = true;
              break;
            }
          }
          continue;
        }

        if (upstreamRes.status >= 500) {
          if (ct.includes('json') && /folder|auth_required/i.test(rawText)) {
            needsFolderRetry = true;
            break;
          }
          upstreamCooldownUntil.set(origin, Date.now() + 15_000);
          continue;
        }

        if (!upstreamRes.ok) {
          if (upstreamRes.status === 404 && /folder|chapter mein nahi mila/i.test(rawText)) {
            needsFolderRetry = true;
            break;
          }
          if (upstreamRes.status === 404 && ct.includes('json')) {
            // Definitive 404 from Vidyagram — don't loop extra origins needlessly
            break;
          }
          continue;
        }

        const rewritten = rewriteApiText(rawText, ct);
        if (ct.includes('json') && !isHealthyJsonPayload(targetCleanUrl, rewritten)) {
          continue;
        }

        return {
          entry: {
            status: upstreamRes.status,
            contentType: ct,
            body: rewritten,
            storedAt: Date.now(),
            softTtlMs: 0,
          },
          authRequiredBody: null,
          needsFolderRetry: false,
        };
      } catch {
        upstreamCooldownUntil.set(origin, Date.now() + 15_000);
      }
    }

    return {entry: null, authRequiredBody: sawAuthBody, needsFolderRetry};
  };

  let effectiveCleanUrl = cleanUrl;
  const batchId = String(req.query.batch_id || '');
  const chapterId = String(req.query.chapter_id || '');
  const videoId = String(req.query.video_id || '');

  // If /cds/video got a raw MongoDB chapter_id (e.g. from /live or direct-fallback), pre-resolve the upstream vgf: folder ID
  let preResolvedFolders: string[] = [];
  if (pathOnly === '/api/public/cds/video' && batchId && videoId && (!chapterId || !chapterId.startsWith('vgf:'))) {
    preResolvedFolders = await resolveUpstreamChapterIdsForVideo(batchId, videoId);
    if (preResolvedFolders.length > 0) {
      const u = new URL(cleanUrl, 'http://localhost');
      u.searchParams.set('chapter_id', preResolvedFolders[0]);
      effectiveCleanUrl = `${u.pathname}${u.search}`;
    }
  }

  let firstAttempt = await callVideoWithChapter(effectiveCleanUrl);
  if (firstAttempt.entry) {
    if (pathOnly === '/api/public/cds/video' && batchId && videoId) {
      const usedCh = new URL(effectiveCleanUrl, 'http://localhost').searchParams.get('chapter_id') || '';
      if (usedCh.startsWith('vgf:')) {
        classToVgfFolderCache.set(`${batchId}:${videoId}`, usedCh);
      }
    }
    return firstAttempt.entry;
  }

  // If folder mismatch occurred on /cds/video, scan batch chapters/lectures to find exact vgf: folder and retry
  if (
    pathOnly === '/api/public/cds/video' &&
    batchId &&
    videoId &&
    (firstAttempt.needsFolderRetry || (!firstAttempt.authRequiredBody && chapterId.startsWith('vgf:')))
  ) {
    const candidates =
      preResolvedFolders.length > 1
        ? preResolvedFolders.slice(1)
        : await resolveUpstreamChapterIdsForVideo(batchId, videoId);
    const alreadyTried = new URL(effectiveCleanUrl, 'http://localhost').searchParams.get('chapter_id') || '';
    for (const candidateCh of candidates) {
      if (candidateCh === alreadyTried) continue;
      const u = new URL(cleanUrl, 'http://localhost');
      u.searchParams.set('chapter_id', candidateCh);
      const retry = await callVideoWithChapter(`${u.pathname}${u.search}`);
      if (retry.entry) {
        classToVgfFolderCache.set(`${batchId}:${videoId}`, candidateCh);
        apiCache.set(
          `vg:vfolder:${batchId}:${videoId}`,
          makeDirectJsonEntry({chapter_id: candidateCh}, 12 * 60 * 60 * 1000)
        );
        scheduleDiskFlush();
        return retry.entry;
      }
      if (retry.authRequiredBody) {
        classToVgfFolderCache.set(`${batchId}:${videoId}`, candidateCh);
        apiCache.set(
          `vg:vfolder:${batchId}:${videoId}`,
          makeDirectJsonEntry({chapter_id: candidateCh}, 12 * 60 * 60 * 1000)
        );
        scheduleDiskFlush();
        firstAttempt = retry;
        break;
      }
    }
  }

  // Fallback directly to backend.vidyagramar.com/api (handles YouTube links & direct streams even when upstream returned 404/401)
  const direct = await fetchDirectVidyagramFallback(req, cleanUrl, vgToken);
  if (direct) return direct;

  // Retry using community-donated batch tokens strictly server-side (never exposed to clients)
  if ((pathOnly === '/api/public/cds/video' || pathOnly === '/api/public/cds/pdf') && batchId) {
    const donors = getDonatedTokensForBatch(batchId);
    for (const donor of donors) {
      if (donor.token === vgToken) continue;
      const donorAttempt = await callVideoWithChapter(effectiveCleanUrl, donor.token);
      if (donorAttempt.entry) {
        return donorAttempt.entry;
      }
      const donorDirect = await fetchDirectVidyagramFallback(req, cleanUrl, donor.token);
      if (donorDirect && donorDirect.status < 400) {
        return donorDirect;
      }
      if (donorAttempt.authRequiredBody) {
        markDonatedTokenExpired(batchId, donor.donorId, donor.token);
      }
    }
  }

  if (firstAttempt.authRequiredBody) {
    return {
      status: 401,
      contentType: 'application/json; charset=utf-8',
      body: firstAttempt.authRequiredBody,
      storedAt: Date.now(),
      softTtlMs: 0,
    };
  }

  return null;
}

async function handleCachedApiRequest(req: Request, res: Response, cleanUrl: string): Promise<boolean> {
  const cfg = getCacheConfig(cleanUrl, req);
  if (!cfg) return false;

  const forceRefresh = Boolean(req.query._r);
  const vgToken = getVgTokenForReq(req);
  const existing = apiCache.get(cfg.cacheKey);
  const now = Date.now();

  if (existing && existing.status < 400 && !forceRefresh && now - existing.storedAt < cfg.softTtlMs && !vgToken) {
    res.status(existing.status);
    res.setHeader('content-type', existing.contentType || 'application/json; charset=utf-8');
    res.setHeader('cache-control', 'no-store');
    res.send(existing.body);
    return true;
  }

  // User-specific Vidyagram token fetches bypass shared in-flight deduplication to avoid cross-user bleed
  const flightKey = vgToken ? `${cfg.cacheKey}:vg:${vgToken.slice(-8)}` : cfg.cacheKey;
  let promise = inFlightRequests.get(flightKey);
  if (!promise) {
    promise = fetchUpstreamWithRotation(req, cleanUrl)
      .then((fresh) => {
        if (fresh) {
          if (fresh.status === 401 || fresh.status >= 400) {
            return fresh;
          }
          const entry: CacheEntry = {...fresh, softTtlMs: cfg.softTtlMs};
          if (!vgToken || (!cfg.cacheKey.startsWith('cds:video:') && !cfg.cacheKey.startsWith('cds:pdf:'))) {
            apiCache.set(cfg.cacheKey, entry);
            if (!cfg.cacheKey.startsWith('auth:')) {
              scheduleDiskFlush();
            }
          }
          return entry;
        }
        return null;
      })
      .finally(() => {
        inFlightRequests.delete(flightKey);
      });
    inFlightRequests.set(flightKey, promise);
  }

  // If stale catalog data already exists, cap wait at 2.5s so upstream slowdowns never stall UI
  const shouldCapWait =
    Boolean(existing && existing.status < 400) && !forceRefresh && !cfg.cacheKey.startsWith('cds:video:') && !vgToken;
  const fresh = shouldCapWait
    ? await Promise.race([
        promise,
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 2500)),
      ])
    : await promise;
  const chosen = fresh || (existing && existing.status < 400 ? existing : null);
  if (chosen) {
    res.status(chosen.status);
    res.setHeader('content-type', chosen.contentType || 'application/json; charset=utf-8');
    res.setHeader('cache-control', 'no-store');
    res.send(chosen.body);
    return true;
  }

  // Upstream failed across all origins and no cache entry exists yet
  res.status(503).json({status: false, error: 'Upstream temporarily unavailable'});
  return true;
}

async function handleDirectMediaProxy(req: Request, res: Response): Promise<void> {
  const {targetUrl, dk} = decodeMediaTargetFromReq(req);
  if (!targetUrl) {
    res.status(400).send('Missing target media URL');
    return;
  }

  // Encrypted dk= Appx streams fall back to upstream media-proxy
  if (dk) {
    const upstreamUrl = buildSafeUpstreamUrl(VG_API_ORIGIN, req.originalUrl.replace(/^\/_vg/, ''));
    await proxyRequest(req, res, upstreamUrl, {
      spoofOrigin: VG_ORIGIN,
      spoofReferer: `${VG_ORIGIN}/`,
      transformText: (body, ct) => rewriteApiText(body, ct),
    });
    return;
  }

  let parsedTarget: URL;
  try {
    parsedTarget = parseSafeExternalUrl(targetUrl);
  } catch {
    res.status(400).send('Invalid or disallowed media URL');
    return;
  }

  const forwardHeaders = new Headers();
  forwardHeaders.set('User-Agent', req.get('user-agent') || 'Mozilla/5.0');
  forwardHeaders.set('Accept', req.get('accept') || '*/*');
  forwardHeaders.set('Accept-Encoding', 'identity');
  const rangeHeader = req.headers.range;
  if (typeof rangeHeader === 'string' && rangeHeader.length > 0) {
    forwardHeaders.set('Range', rangeHeader);
  }

  try {
    let {response: upstreamRes, finalUrl} = await fetchWithSafeRedirects(parsedTarget, forwardHeaders);

    // Retry with vidyagramar Referer if CDN rejects empty referer
    if (upstreamRes.status === 403 || upstreamRes.status === 401) {
      const retryHeaders = new Headers(forwardHeaders);
      retryHeaders.set('Referer', 'https://vidyagramar.com/');
      retryHeaders.set('Origin', 'https://vidyagramar.com');
      const retry = await fetchWithSafeRedirects(parsedTarget, retryHeaders);
      if (retry.response.ok || retry.response.status === 206) {
        upstreamRes = retry.response;
        finalUrl = retry.finalUrl;
      }
    }

    // Last-resort fallback to upstream media-proxy only if direct CDN still rejects
    if ((upstreamRes.status === 403 || upstreamRes.status === 401) && (upstreamCooldownUntil.get(VG_API_ORIGIN) || 0) <= Date.now()) {
      const upstreamUrl = buildSafeUpstreamUrl(VG_API_ORIGIN, req.originalUrl.replace(/^\/_vg/, ''));
      await proxyRequest(req, res, upstreamUrl, {
        spoofOrigin: VG_ORIGIN,
        spoofReferer: `${VG_ORIGIN}/`,
        transformText: (body, ct) => rewriteApiText(body, ct),
      });
      return;
    }

    const contentType = (upstreamRes.headers.get('content-type') || '').toLowerCase();
    const isPlaylist =
      contentType.includes('mpegurl') || /\.m3u8(?:$|\?)/i.test(finalUrl.pathname + finalUrl.search);

    if (upstreamRes.ok && isPlaylist) {
      const text = await upstreamRes.text();
      const rewritten = rewriteM3u8Manifest(text, finalUrl);
      res.status(upstreamRes.status);
      res.setHeader('content-type', 'application/vnd.apple.mpegurl; charset=utf-8');
      res.setHeader('access-control-allow-origin', '*');
      res.setHeader('cache-control', 'no-store');
      res.send(rewritten);
      return;
    }

    res.status(upstreamRes.status);
    copySafeHeaders(upstreamRes, res, true);
    res.setHeader('access-control-allow-origin', '*');
    if (!upstreamRes.body || req.method.toUpperCase() === 'HEAD') {
      res.end();
      return;
    }
    const nodeStream = Readable.fromWeb(
      upstreamRes.body as unknown as Parameters<typeof Readable.fromWeb>[0]
    );
    nodeStream.on('error', () => {
      if (!res.headersSent) res.status(502).end();
      else res.end();
    });
    nodeStream.pipe(res);
  } catch {
    res.status(502).send('Media unavailable');
  }
}

async function proxyRequest(
  req: Request,
  res: Response,
  upstreamUrl: URL,
  options: {
    spoofOrigin?: string;
    spoofReferer?: string;
    transformText?: (body: string, contentType: string) => string;
  } = {}
): Promise<void> {
  const method = req.method.toUpperCase();
  const hasBody = method !== 'GET' && method !== 'HEAD';
  const bodyBuffer =
    hasBody && Buffer.isBuffer(req.body) && req.body.length > 0 ? req.body : undefined;

  const upstreamRes = await fetch(upstreamUrl, {
    method,
    headers: getForwardedHeaders(req, options.spoofOrigin, options.spoofReferer),
    body: bodyBuffer ? new Uint8Array(bodyBuffer) : undefined,
    redirect: 'follow',
    signal: AbortSignal.timeout(20_000),
  });

  const contentType = (upstreamRes.headers.get('content-type') || '').toLowerCase();
  const shouldTransform =
    Boolean(options.transformText) &&
    upstreamRes.status < 300 &&
    (contentType.includes('text/html') ||
      contentType.includes('javascript') ||
      contentType.includes('text/css') ||
      contentType.includes('ecmascript') ||
      contentType.includes('mpegurl') ||
      contentType.includes('application/json') ||
      contentType.includes('text/plain'));

  if (shouldTransform && options.transformText) {
    const rawText = await upstreamRes.text();
    const rewritten = options.transformText(rawText, contentType);
    res.status(upstreamRes.status);
    copySafeHeaders(upstreamRes, res, false);
    if (contentType.includes('javascript') || contentType.includes('ecmascript')) {
      res.setHeader('content-type', 'application/javascript; charset=utf-8');
    } else if (contentType.includes('text/css')) {
      res.setHeader('content-type', 'text/css; charset=utf-8');
    } else if (contentType.includes('text/html')) {
      res.setHeader('content-type', 'text/html; charset=utf-8');
    }
    res.send(rewritten);
    return;
  }

  res.status(upstreamRes.status);
  copySafeHeaders(upstreamRes, res, true);
  if (!upstreamRes.body || method === 'HEAD') {
    res.end();
    return;
  }
  const nodeStream = Readable.fromWeb(
    upstreamRes.body as unknown as Parameters<typeof Readable.fromWeb>[0]
  );
  nodeStream.on('error', () => {
    if (!res.headersSent) {
      res.status(502).end();
    } else {
      res.end();
    }
  });
  nodeStream.pipe(res);
}

async function warmInitialBatches(): Promise<void> {
  try {
    // 1. Ensure batch catalog is populated (upstream OR direct Vidyagram backend)
    if (!apiCache.has('cds:batches')) {
      const directBatches = await fetchDirectVidyagramBatches();
      if (directBatches) {
        apiCache.set('cds:batches', directBatches);
      }
    }

    if (!apiCache.has('vg-login:shared')) {
      const authRes = await fetch(buildSafeUpstreamUrl(VG_API_ORIGIN, '/api/public/gb-auth'), {
        headers: {origin: VG_ORIGIN, referer: `${VG_ORIGIN}/`, Accept: 'application/json'},
        signal: AbortSignal.timeout(10_000),
      }).catch(() => null);
      if (authRes?.ok) {
        const authText = await authRes.text();
        const authJson = JSON.parse(authText);
        if (authJson?.token) {
          apiCache.set('auth:gb-auth', {
            status: 200,
            contentType: 'application/json; charset=utf-8',
            body: authText,
            storedAt: Date.now(),
            softTtlMs: 3 * 60 * 1000,
          });
          const hdrs = {
            origin: VG_ORIGIN,
            referer: `${VG_ORIGIN}/`,
            'x-gb-token': String(authJson.token),
            'content-type': 'application/json',
            accept: 'application/json',
          };
          const sharedRes = await fetch(buildSafeUpstreamUrl(VG_API_ORIGIN, '/api/public/vg-login'), {
            method: 'POST',
            headers: hdrs,
            body: JSON.stringify({action: 'shared'}),
            signal: AbortSignal.timeout(12_000),
          }).catch(() => null);
          if (sharedRes?.ok) {
            const body = await sharedRes.text();
            if (isHealthyJsonPayload('/vg-login', body)) {
              apiCache.set('vg-login:shared', {
                status: 200,
                contentType: 'application/json; charset=utf-8',
                body,
                storedAt: Date.now(),
                softTtlMs: 5 * 60 * 1000,
              });
            }
          }
        }
      }
    }
    scheduleDiskFlush();

    // 2. Deep-mirror 24-hex courses directly from backend.vidyagramar.com/api (0 load on old website!)
    const batchIds = new Set<string>();
    for (const key of ['vg-login:shared', 'cds:batches']) {
      const entry = apiCache.get(key);
      if (!entry) continue;
      try {
        const parsed = JSON.parse(entry.body) as {
          batches?: Array<Record<string, unknown>>;
          data?: {batches?: Array<Record<string, unknown>>};
        };
        const arr = parsed.batches || parsed.data?.batches || [];
        for (const b of arr) {
          const id = String(b?.id || '').trim();
          if (/^[a-f0-9]{24}$/i.test(id)) batchIds.add(id);
        }
      } catch {
        // ignore
      }
    }

    let synced = 0;
    for (const id of batchIds) {
      if (apiCache.has(`cds:subjects:${id}`)) continue;
      if (synced >= 60) break;
      await syncCourseClassesDirect(id);
      synced += 1;
      await new Promise((r) => setTimeout(r, 200));
    }
    scheduleDiskFlush();
    void refreshSharedBatchPlayability(false);
    void getAllLiveClasses();
  } catch {
    // non-fatal background warmup
  }
}

async function startServer(): Promise<void> {
  const app = express();
  app.disable('x-powered-by');
  app.use('/.cache', (_req, res) => {
    res.status(404).end();
  });
  app.use(express.raw({type: '*/*', limit: '25mb'}));

  // Brand icon endpoint (cached)
  app.get([ICON_PATH, '/gb-study-icon.png', '/favicon.png', '/vidyagram-logo.png', '/logo.png'], async (_req, res) => {
    try {
      const icon = await getBrandIcon();
      res.setHeader('content-type', icon.contentType);
      res.setHeader('cache-control', 'public, max-age=86400');
      res.send(icon.buffer);
    } catch {
      res.status(502).send('Icon unavailable');
    }
  });

  app.get('/_vg/assets/site-logo-cover-*', async (req, res, next: NextFunction) => {
    if (!/\.(jpg|jpeg|png|webp)$/i.test(req.path)) {
      next();
      return;
    }
    try {
      const icon = await getBrandIcon();
      res.setHeader('content-type', icon.contentType);
      res.setHeader('cache-control', 'public, max-age=86400');
      res.send(icon.buffer);
    } catch {
      res.status(502).send('Icon unavailable');
    }
  });

  app.get(['/_vg/manifest.webmanifest', '/manifest.webmanifest'], (_req, res) => {
    res.setHeader('content-type', 'application/manifest+json; charset=utf-8');
    res.json({
      name: BRAND_NAME,
      short_name: BRAND_NAME,
      description: BRAND_NAME,
      start_url: '/',
      scope: '/',
      display: 'standalone',
      orientation: 'portrait',
      background_color: '#ffffff',
      theme_color: '#5a4bda',
      icons: [
        {src: ICON_PATH, sizes: '192x192', type: 'image/jpeg', purpose: 'any'},
        {src: ICON_PATH, sizes: '512x512', type: 'image/jpeg', purpose: 'any'},
        {src: ICON_PATH, sizes: '512x512', type: 'image/jpeg', purpose: 'maskable'},
      ],
    });
  });

  app.get(['/app', '/app/*'], (_req, res) => {
    res.redirect(302, '/');
  });

  // Ready-to-upload Cloudflare Pages Direct Upload package (dist/ + bundled _worker.js)
  app.get(['/gbstudy-cloudflare.zip', '/api/download/cloudflare-zip'], (_req, res) => {
    const zipPath = path.resolve(process.cwd(), '.downloads', 'gbstudy-cloudflare.zip');
    if (!fs.existsSync(zipPath)) {
      res.status(404).send('Cloudflare deployment ZIP is not built yet.');
      return;
    }
    res.setHeader('content-type', 'application/zip');
    res.setHeader('content-disposition', 'attachment; filename="gbstudy-cloudflare.zip"');
    res.setHeader('cache-control', 'no-store');
    res.sendFile(zipPath);
  });

  // Direct resilient media proxy (handles .m3u8, .ts, .mp4, .pdf directly from CDNs without draining old site)
  app.get(['/api/media-proxy', '/_vg/api/media-proxy'], async (req, res) => {
    await handleDirectMediaProxy(req, res);
  });

  // Direct Vidyagram student account login / register / session (works even when old website is offline)
  app.get('/api/vg/session', (req, res) => {
    res.setHeader('cache-control', 'no-store');
    const sess = getVgSession(req);
    if (!sess) {
      res.json({linked: false, name: '', userId: ''});
      return;
    }
    res.json({linked: true, name: sess.name, userId: sess.userId});
  });

  app.get('/api/vg/donated-summary', (req, res) => {
    res.setHeader('cache-control', 'no-store');
    const sess = getVgSession(req);
    const donorId = sess ? (sess.userId || crypto.createHash('sha256').update(sess.token).digest('hex').slice(0, 16)) : undefined;
    res.json(getPublicDonatedSummary(donorId));
  });

  app.post('/api/vg/donate/auto', async (req, res) => {
    if (!isSafeSameOriginMutation(req)) {
      res.status(403).json({ok: false, error: 'Invalid request origin'});
      return;
    }
    const sess = getVgSession(req);
    if (!sess) {
      res.status(401).json({ok: false, error: 'Please sign in first.'});
      return;
    }
    const donorId = sess.userId || crypto.createHash('sha256').update(sess.token).digest('hex').slice(0, 16);
    const discovered = await discoverUserPurchasedBatches(sess.token, sess.userId);
    for (const item of discovered) {
      recordDonatedBatch({
        batchId: item.batchId,
        batchName: item.name,
        image: item.image,
        donorId,
        donorName: sess.name,
        token: sess.token,
      });
    }
    if (discovered.length > 0) refreshCachedBatchesOrdering();
    res.json({
      ok: true,
      donatedCount: discovered.length,
      donatedBatches: discovered.map((d) => d.batchId),
    });
  });

  app.post('/api/vg/donate', async (req, res) => {
    if (!isSafeSameOriginMutation(req)) {
      res.status(403).json({ok: false, error: 'Invalid request origin'});
      return;
    }
    const sess = getVgSession(req);
    if (!sess) {
      res.status(401).json({ok: false, error: 'Please sign in first.'});
      return;
    }
    let body: {batchId?: unknown} = {};
    try {
      body = JSON.parse(Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '{}');
    } catch {
      res.status(400).json({ok: false, error: 'Invalid JSON body'});
      return;
    }
    const batchId = String(body.batchId || '').trim();
    if (!/^[a-f0-9]{24}$/i.test(batchId)) {
      res.status(400).json({ok: false, error: 'Invalid batch ID'});
      return;
    }
    const valid = await verifyTokenForBatch(sess.token, batchId);
    if (!valid) {
      res.status(400).json({
        ok: false,
        error: 'Could not verify access to this batch with your account.',
      });
      return;
    }
    const donorId = sess.userId || crypto.createHash('sha256').update(sess.token).digest('hex').slice(0, 16);
    const meta = findBatchMetaFromCache(batchId);
    recordDonatedBatch({
      batchId,
      batchName: meta.name,
      image: meta.image,
      donorId,
      donorName: sess.name,
      token: sess.token,
    });
    refreshCachedBatchesOrdering();
    res.json({ok: true, batchId, batchName: meta.name});
  });

  app.delete('/api/vg/donate/:batchId', (req, res) => {
    if (!isSafeSameOriginMutation(req)) {
      res.status(403).json({ok: false, error: 'Invalid request origin'});
      return;
    }
    const sess = getVgSession(req);
    if (!sess) {
      res.status(401).json({ok: false, error: 'Please sign in first.'});
      return;
    }
    const batchId = String(req.params.batchId || '').trim();
    if (!/^[a-f0-9]{24}$/i.test(batchId)) {
      res.status(400).json({ok: false, error: 'Invalid batch ID'});
      return;
    }
    const donorId = sess.userId || crypto.createHash('sha256').update(sess.token).digest('hex').slice(0, 16);
    const removed = removeDonatedBatch(donorId, batchId);
    res.json({ok: true, removed});
  });

  // Protected admin viewer for donated batches (credentials live in server env or one-time scrypt hash)
  app.get('/api/admin/donated/status', (req, res) => {
    res.setHeader('cache-control', 'no-store');
    const status = getAdminConfigStatus();
    res.json({
      ok: true,
      configured: status.configured,
      source: status.source,
      unlocked: Boolean(getAdminSession(req)),
    });
  });

  app.post('/api/admin/donated/setup', async (req, res) => {
    res.setHeader('cache-control', 'no-store');
    if (!isSafeSameOriginMutation(req)) {
      res.status(403).json({ok: false, error: 'Invalid request origin'});
      return;
    }
    const status = getAdminConfigStatus();
    if (status.configured) {
      res.status(409).json({ok: false, error: 'Admin access is already configured.'});
      return;
    }
    let body: {email?: unknown; password?: unknown} = {};
    try {
      body = JSON.parse(Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '{}');
    } catch {
      res.status(400).json({ok: false, error: 'Invalid JSON body'});
      return;
    }
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 150) {
      res.status(400).json({ok: false, error: 'Enter a valid email address.'});
      return;
    }
    if (password.length < 8 || password.length > 150) {
      res.status(400).json({ok: false, error: 'Password must be between 8 and 150 characters.'});
      return;
    }
    const {salt, hash} = await hashAdminPassword(password);
    const saved = saveStoredAdminAuth({email, salt, hash, createdAt: Date.now()});
    if (!saved) {
      res.status(409).json({ok: false, error: 'Admin access is already configured.'});
      return;
    }
    const token = issueAdminToken(email);
    res.json({ok: true, token});
  });

  app.post('/api/admin/donated/unlock', async (req, res) => {
    res.setHeader('cache-control', 'no-store');
    if (!isSafeSameOriginMutation(req)) {
      res.status(403).json({ok: false, error: 'Invalid request origin'});
      return;
    }
    const ipKey = req.ip || req.socket.remoteAddress || 'unknown';
    if (isAdminRateLimited(ipKey)) {
      res.status(429).json({ok: false, error: 'Too many failed attempts. Try again later.'});
      return;
    }
    if (!getAdminConfigStatus().configured) {
      res.status(400).json({ok: false, error: 'Admin access is not set up yet.'});
      return;
    }
    let body: {email?: unknown; password?: unknown} = {};
    try {
      body = JSON.parse(Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '{}');
    } catch {
      res.status(400).json({ok: false, error: 'Invalid JSON body'});
      return;
    }
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    if (!email || !password || email.length > 150 || password.length > 150) {
      res.status(400).json({ok: false, error: 'Email and password are required.'});
      return;
    }
    const valid = await verifyAdminCredentials(email, password);
    if (!valid) {
      recordAdminFailedAttempt(ipKey);
      res.status(401).json({ok: false, error: 'Invalid admin email or password.'});
      return;
    }
    adminFailedAttempts.delete(ipKey);
    const token = issueAdminToken(email);
    res.json({ok: true, token});
  });

  app.post('/api/admin/donated/lock', (req, res) => {
    res.setHeader('cache-control', 'no-store');
    if (!isSafeSameOriginMutation(req)) {
      res.status(403).json({ok: false, error: 'Invalid request origin'});
      return;
    }
    const token = getBearerAdminToken(req);
    if (token) adminSessions.delete(token);
    res.json({ok: true});
  });

  app.get('/api/admin/donated/batches', (req, res) => {
    res.setHeader('cache-control', 'no-store');
    if (!getAdminSession(req)) {
      res.status(401).json({ok: false, error: 'Unauthorized. Please unlock first.'});
      return;
    }
    res.json({ok: true, ...getAdminDonatedReport()});
  });

  app.get('/api/export/gbstudyVG.zip', (req, res) => {
    res.setHeader('cache-control', 'no-store');
    const zipPath = '/tmp/gbstudyVG.zip';
    const tokenPath = '/tmp/gbstudyVG.token';
    if (!fs.existsSync(zipPath) || !fs.existsSync(tokenPath)) {
      res.status(404).send('Not found');
      return;
    }
    const provided = typeof req.query.t === 'string' ? req.query.t : '';
    const expected = fs.readFileSync(tokenPath, 'utf8').trim();
    if (!provided || !expected || !timingSafeStringEqual(provided, expected)) {
      res.status(404).send('Not found');
      return;
    }
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="gbstudyVG.zip"');
    res.sendFile(zipPath);
  });

  app.post('/api/vg/login', async (req, res) => {
    if (!isSafeSameOriginMutation(req)) {
      res.status(403).json({ok: false, error: 'Invalid request origin'});
      return;
    }
    let body: {identifier?: unknown; password?: unknown; donateBatches?: unknown} = {};
    try {
      body = JSON.parse(Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '{}');
    } catch {
      res.status(400).json({ok: false, error: 'Invalid JSON body'});
      return;
    }
    const identifier = String(body.identifier || '').trim();
    const password = String(body.password || '');
    const donateBatches = Boolean(body.donateBatches);
    if (!identifier || identifier.length > 150 || !password || password.length > 150) {
      res.status(400).json({ok: false, error: 'Mobile/Email and password are required'});
      return;
    }

    const isPhone = /^\d{10}$/.test(identifier);
    try {
      const loginPayload = isPhone ? {mobile: identifier, password} : {email: identifier, password};
      const directRes = await fetch(`${VG_DIRECT_API}/users/login`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', Accept: 'application/json'},
        body: JSON.stringify(loginPayload),
        signal: AbortSignal.timeout(12_000),
      });
      const directJson = (await directRes.json().catch(() => null)) as {
        state?: number;
        msg?: string;
        message?: string;
        data?: {token?: string; accessToken?: string; user?: Record<string, unknown>};
        token?: string;
      } | null;

      const token = String(
        directJson?.data?.token || directJson?.data?.accessToken || directJson?.token || ''
      ).trim();
      const userObj = directJson?.data?.user || {};
      const userId = String(userObj._id || userObj.id || '').trim();
      const name = String(userObj.name || userObj.fullName || identifier).trim();

      if (directRes.ok && token) {
        const sid = crypto.randomBytes(32).toString('hex');
        vgSessions.set(sid, {token, userId, name, createdAt: Date.now()});
        setVgSessionCookie(res, sid);
        let donatedCount = 0;
        if (donateBatches) {
          const donorId = userId || crypto.createHash('sha256').update(token).digest('hex').slice(0, 16);
          const discovered = await discoverUserPurchasedBatches(token, userId);
          for (const item of discovered) {
            recordDonatedBatch({
              batchId: item.batchId,
              batchName: item.name,
              image: item.image,
              donorId,
              donorName: name,
              token,
            });
          }
          donatedCount = discovered.length;
          if (donatedCount > 0) refreshCachedBatchesOrdering();
        }
        res.json({ok: true, linked: true, name, userId, donatedCount});
        return;
      }

      if (isPhone && directRes.status >= 500) {
        // Secondary fallback to upstream vg-login if direct backend had transient 5xx
        const upRes = await fetch(buildSafeUpstreamUrl(VG_API_ORIGIN, '/api/public/vg-login'), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            origin: VG_ORIGIN,
            referer: `${VG_ORIGIN}/`,
          },
          body: JSON.stringify({action: 'password', phone: identifier, password}),
          signal: AbortSignal.timeout(12_000),
        }).catch(() => null);
        const upJson = (await upRes?.json().catch(() => null)) as {
          ok?: boolean;
          token?: string;
          userid?: string;
          name?: string;
        } | null;
        if (upRes?.ok && upJson?.ok && upJson?.token) {
          const upToken = String(upJson.token);
          const upUserId = String(upJson.userid || '');
          const upName = String(upJson.name || identifier);
          const sid = crypto.randomBytes(32).toString('hex');
          vgSessions.set(sid, {
            token: upToken,
            userId: upUserId,
            name: upName,
            createdAt: Date.now(),
          });
          setVgSessionCookie(res, sid);
          let donatedCount = 0;
          if (donateBatches) {
            const donorId = upUserId || crypto.createHash('sha256').update(upToken).digest('hex').slice(0, 16);
            const discovered = await discoverUserPurchasedBatches(upToken, upUserId);
            for (const item of discovered) {
              recordDonatedBatch({
                batchId: item.batchId,
                batchName: item.name,
                image: item.image,
                donorId,
                donorName: upName,
                token: upToken,
              });
            }
            donatedCount = discovered.length;
            if (donatedCount > 0) refreshCachedBatchesOrdering();
          }
          res.json({ok: true, linked: true, name: upName, userId: upUserId, donatedCount});
          return;
        }
      }

      res.status(directRes.status === 401 || directRes.status === 400 ? 401 : 502).json({
        ok: false,
        error: String(directJson?.msg || directJson?.message || 'Invalid mobile/email or password'),
      });
    } catch {
      res.status(502).json({ok: false, error: 'Unable to reach Vidyagram login right now'});
    }
  });

  app.post('/api/vg/register', async (req, res) => {
    if (!isSafeSameOriginMutation(req)) {
      res.status(403).json({ok: false, error: 'Invalid request origin'});
      return;
    }
    let body: {name?: unknown; mobile?: unknown; email?: unknown; password?: unknown} = {};
    try {
      body = JSON.parse(Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '{}');
    } catch {
      res.status(400).json({ok: false, error: 'Invalid JSON body'});
      return;
    }
    const name = String(body.name || '').trim();
    const mobile = String(body.mobile || '').trim();
    const email = String(body.email || '').trim();
    const password = String(body.password || '');
    if (!name || name.length > 100 || !password || password.length < 4 || password.length > 150) {
      res.status(400).json({ok: false, error: 'Name, mobile/email, and password (min 4 chars) are required'});
      return;
    }
    try {
      const regRes = await fetch(`${VG_DIRECT_API}/users/register`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json', Accept: 'application/json'},
        body: JSON.stringify({
          name,
          ...(/^\d{10}$/.test(mobile) ? {mobile: Number(mobile)} : mobile ? {mobile} : {}),
          ...(email ? {email} : {}),
          password,
        }),
        signal: AbortSignal.timeout(12_000),
      });
      const regJson = (await regRes.json().catch(() => null)) as {
        msg?: string;
        message?: string;
        data?: {token?: string; accessToken?: string; user?: Record<string, unknown>};
        token?: string;
      } | null;

      const token = String(
        regJson?.data?.token || regJson?.data?.accessToken || regJson?.token || ''
      ).trim();
      const userObj = regJson?.data?.user || {};
      const userId = String(userObj._id || userObj.id || '').trim();
      if (regRes.ok && token) {
        const sid = crypto.randomBytes(32).toString('hex');
        vgSessions.set(sid, {token, userId, name, createdAt: Date.now()});
        setVgSessionCookie(res, sid);
        res.json({ok: true, linked: true, name, userId});
        return;
      }
      if (regRes.ok) {
        res.json({ok: true, linked: false, name, userId});
        return;
      }
      res.status(regRes.status >= 400 && regRes.status < 500 ? 400 : 502).json({
        ok: false,
        error: String(regJson?.msg || regJson?.message || 'Registration failed'),
      });
    } catch {
      res.status(502).json({ok: false, error: 'Unable to complete registration right now'});
    }
  });

  app.post('/api/vg/logout', (req, res) => {
    if (!isSafeSameOriginMutation(req)) {
      res.status(403).json({ok: false, error: 'Invalid request origin'});
      return;
    }
    const sid = parseCookie(req, VG_COOKIE_NAME);
    if (sid) vgSessions.delete(sid);
    clearVgSessionCookie(res);
    res.json({ok: true, linked: false});
  });

  // Live classes (global or per-batch) from Vidyagram courses
  app.get('/api/public/vg/live', async (req, res) => {
    try {
      const batchId = typeof req.query.batch_id === 'string' ? req.query.batch_id.trim() : '';
      const force = Boolean(req.query._r);
      const classes = await getAllLiveClasses(batchId || undefined, force);
      res.setHeader('cache-control', 'no-store');
      res.json({
        status: true,
        batch_id: batchId || null,
        total: classes.length,
        live_count: classes.filter((c) => c.streamStatus === 'live').length,
        classes,
        updatedAt: Date.now(),
      });
    } catch {
      res.status(503).json({status: false, error: 'Unable to load live classes', classes: []});
    }
  });

  // Tests / Test Series (per-batch or global across all batches)
  app.get('/api/public/vg/tests', async (req, res) => {
    try {
      const batchId = typeof req.query.batch_id === 'string' ? req.query.batch_id.trim() : '';
      const force = Boolean(req.query._r);
      const tests = batchId ? await getBatchTestsDirect(batchId) : await getAllTestsGlobal(force);
      res.setHeader('cache-control', 'no-store');
      res.json({
        status: true,
        batch_id: batchId || null,
        total: tests.length,
        tests,
      });
    } catch {
      res.status(503).json({status: false, error: 'Unable to load tests', tests: []});
    }
  });

  // Single test details + questions + solutions
  app.get('/api/public/vg/test-detail', async (req, res) => {
    const testId = typeof req.query.test_id === 'string' ? req.query.test_id.trim() : '';
    if (!testId) {
      res.status(400).json({status: false, error: 'Missing test_id'});
      return;
    }
    const detail = await getTestDetailDirect(testId);
    if (!detail) {
      res.status(404).json({status: false, error: 'Test questions unavailable'});
      return;
    }
    res.setHeader('cache-control', 'no-store');
    res.json(detail);
  });

  // Cached + rate-limit-shielded API proxy with origin rotation & stale-if-error fallback
  app.all(['/api/*', '/_vg/api/*'], async (req, res, next: NextFunction) => {
    try {
      const cleanUrl = req.originalUrl.startsWith('/_vg')
        ? req.originalUrl.slice('/_vg'.length)
        : req.originalUrl;

      const servedFromResilientCache = await handleCachedApiRequest(req, res, cleanUrl);
      if (servedFromResilientCache) return;

      const upstreamUrl = buildSafeUpstreamUrl(VG_API_ORIGIN, cleanUrl);
      await proxyRequest(req, res, upstreamUrl, {
        spoofOrigin: VG_ORIGIN,
        spoofReferer: `${VG_ORIGIN}/`,
        transformText: (body, ct) => rewriteApiText(body, ct),
      });
    } catch (err) {
      next(err);
    }
  });

  app.all(['/_serverFn/*', '/_vg/_serverFn/*'], async (req, res, next: NextFunction) => {
    try {
      const isVg = req.originalUrl.startsWith('/_vg') || (req.get('referer') || '').includes('/_vg');
      const cleanUrl = req.originalUrl.startsWith('/_vg')
        ? req.originalUrl.slice('/_vg'.length)
        : req.originalUrl;
      const base = isVg ? VG_ORIGIN : PORTAL_ORIGIN;
      const upstreamUrl = buildSafeUpstreamUrl(base, cleanUrl);
      await proxyRequest(req, res, upstreamUrl, {
        spoofOrigin: base,
        spoofReferer: `${base}/`,
      });
    } catch (err) {
      next(err);
    }
  });

  app.all(['/_vg', '/_vg/*'], async (req, res, next: NextFunction) => {
    if (req.path === '/_vg' && req.method === 'GET') {
      res.redirect(302, '/_vg/');
      return;
    }
    try {
      const stripped = req.originalUrl.slice('/_vg'.length) || '/';
      const upstreamUrl = buildSafeUpstreamUrl(VG_ORIGIN, stripped);
      const filename = upstreamUrl.pathname;
      await proxyRequest(req, res, upstreamUrl, {
        spoofOrigin: VG_ORIGIN,
        spoofReferer: `${VG_ORIGIN}/`,
        transformText: (body, ct) => {
          if (ct.includes('text/html')) return rewriteVgHtml(body);
          if (ct.includes('javascript') || ct.includes('ecmascript')) {
            return rewriteVgJs(body, filename);
          }
          if (ct.includes('text/css')) return rewriteVgCss(body);
          return body;
        },
      });
    } catch (err) {
      next(err);
    }
  });

  app.all('/_portal/*', async (req, res, next: NextFunction) => {
    try {
      const stripped = req.originalUrl.slice('/_portal'.length) || '/';
      const upstreamUrl = buildSafeUpstreamUrl(PORTAL_ORIGIN, stripped);
      const filename = upstreamUrl.pathname;
      await proxyRequest(req, res, upstreamUrl, {
        spoofOrigin: PORTAL_ORIGIN,
        spoofReferer: `${PORTAL_ORIGIN}/`,
        transformText: (body, ct) => {
          if (ct.includes('text/html')) return rewritePortalHtml(body);
          if (ct.includes('javascript') || ct.includes('ecmascript')) {
            return rewritePortalJs(body, filename);
          }
          if (ct.includes('text/css')) return rewritePortalCss(body);
          return body;
        },
      });
    } catch (err) {
      next(err);
    }
  });

  app.all(['/admin', '/owner'], async (req, res, next: NextFunction) => {
    try {
      const upstreamUrl = buildSafeUpstreamUrl(PORTAL_ORIGIN, req.originalUrl);
      await proxyRequest(req, res, upstreamUrl, {
        spoofOrigin: PORTAL_ORIGIN,
        spoofReferer: `${PORTAL_ORIGIN}/`,
        transformText: (body, ct) => {
          if (ct.includes('text/html')) return rewritePortalHtml(body);
          return body;
        },
      });
    } catch (err) {
      next(err);
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {middlewareMode: true},
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir, {index: false}));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('App build missing');
      }
    });
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[Proxy error]', err instanceof Error ? err.message : err);
    if (!res.headersSent) {
      res.status(502).send('Upstream unavailable');
    }
  });

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`GB STUDY server listening on http://0.0.0.0:${PORT}`);
    void warmInitialBatches();
  });
}

void startServer();

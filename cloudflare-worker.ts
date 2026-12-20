interface WorkerEnv {
  ASSETS: {
    fetch(request: Request | string): Promise<Response>;
  };
  VG_SESSION_SECRET?: string;
}

interface WorkerExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
}

const VG_ORIGIN = 'https://bat.vidya1.workers.dev';
const PORTAL_ORIGIN = 'https://bat.unuverse.workers.dev';
const VG_API_ORIGIN = 'https://batvidyagram.lovable.app';
const VG_DIRECT_API = 'https://backend.vidyagramar.com/api';
const VG_ROTATION_ORIGINS = [
  'https://bat.vidya1.workers.dev',
  'https://batvidyagram.lovable.app',
];
const ICON_PATH = '/assets/aistudio/GB_STUDY_84f9063c.jpeg';
const BRAND_NAME = 'GB STUDY';
const VG_COOKIE_NAME = 'gb_vg_sess';

interface CachedEntry {
  status: number;
  contentType: string;
  body: string;
  storedAt: number;
  softTtlMs: number;
}

const memCache = new Map<string, CachedEntry>();
const classToVgfFolderCache = new Map<string, string>();
const upstreamCooldownUntil = new Map<string, number>();

function setMemCache(key: string, entry: CachedEntry): void {
  if (memCache.size > 450) {
    const firstKey = memCache.keys().next().value;
    if (firstKey) memCache.delete(firstKey);
  }
  memCache.set(key, entry);
}

function makeJsonEntry(payload: unknown, softTtlMs: number, status = 200): CachedEntry {
  return {
    status,
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify(payload),
    storedAt: Date.now(),
    softTtlMs,
  };
}

function encodeBase64UrlBytes(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/=+$/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function encodeBase64UrlString(str: string): string {
  return encodeBase64UrlBytes(new TextEncoder().encode(str));
}

function decodeBase64UrlString(b64u: string): string {
  const b64 = b64u.replace(/-/g, '+').replace(/_/g, '/');
  const padded = b64.padEnd(b64.length + ((4 - (b64.length % 4)) % 4), '=');
  const bin = atob(padded);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

function parseCookie(request: Request, name: string): string {
  const raw = request.headers.get('cookie') || '';
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) {
      const val = part.slice(idx + 1).trim();
      try {
        return decodeURIComponent(val);
      } catch {
        return val;
      }
    }
  }
  return '';
}

async function getSessionHmacKey(request: Request, env: WorkerEnv): Promise<CryptoKey> {
  const host = new URL(request.url).hostname || 'gbstudy';
  const rawSecret = env.VG_SESSION_SECRET || `gb-study-edge-session:${host}`;
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(rawSecret),
    {name: 'HMAC', hash: 'SHA-256'},
    false,
    ['sign', 'verify']
  );
}

interface VgSessionPayload {
  token: string;
  userId: string;
  name: string;
  exp: number;
}

async function createSignedVgCookie(
  request: Request,
  env: WorkerEnv,
  payload: Omit<VgSessionPayload, 'exp'>
): Promise<string> {
  const full: VgSessionPayload = {
    ...payload,
    exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
  };
  const bodyB64 = encodeBase64UrlString(JSON.stringify(full));
  const key = await getSessionHmacKey(request, env);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(bodyB64));
  const sigB64 = encodeBase64UrlBytes(new Uint8Array(sig));
  const value = encodeURIComponent(`${bodyB64}.${sigB64}`);
  return `${VG_COOKIE_NAME}=${value}; Path=/; Max-Age=${7 * 24 * 60 * 60}; HttpOnly; Secure; SameSite=Lax`;
}

async function readSignedVgSession(request: Request, env: WorkerEnv): Promise<VgSessionPayload | null> {
  const raw = parseCookie(request, VG_COOKIE_NAME);
  if (!raw || !raw.includes('.')) return null;
  const [bodyB64, sigB64] = raw.split('.');
  if (!bodyB64 || !sigB64) return null;
  try {
    const key = await getSessionHmacKey(request, env);
    const sigB64Std = sigB64.replace(/-/g, '+').replace(/_/g, '/');
    const padded = sigB64Std.padEnd(sigB64Std.length + ((4 - (sigB64Std.length % 4)) % 4), '=');
    const sigBin = atob(padded);
    const sigBytes = new Uint8Array(sigBin.length);
    for (let i = 0; i < sigBin.length; i += 1) sigBytes[i] = sigBin.charCodeAt(i);
    const valid = await crypto.subtle.verify('HMAC', key, sigBytes, new TextEncoder().encode(bodyB64));
    if (!valid) return null;
    const parsed = JSON.parse(decodeBase64UrlString(bodyB64)) as VgSessionPayload;
    if (!parsed?.token || !parsed.exp || Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

async function getVgTokenForReq(request: Request, env: WorkerEnv): Promise<string> {
  const hdr = (request.headers.get('x-vg-token') || '').trim();
  if (hdr) return hdr;
  const sess = await readSignedVgSession(request, env);
  return sess?.token || '';
}

function isSafeSameOriginMutation(request: Request): boolean {
  if (request.headers.get('x-requested-with') === 'XMLHttpRequest') return true;
  const origin = request.headers.get('origin');
  const reqHost = new URL(request.url).host;
  if (!origin || !reqHost) return false;
  try {
    return new URL(origin).host === reqHost;
  } catch {
    return false;
  }
}

function isDisallowedHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!h || h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) {
    return true;
  }
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) {
    const [a, b] = h.split('.').map(Number);
    if (a === 0 || a === 10 || a === 127 || a >= 224) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  if (h.includes(':') && (h === '::1' || h === '::' || h.startsWith('fe80:') || h.startsWith('fc') || h.startsWith('fd'))) {
    return true;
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

function buildSafeUpstreamUrl(baseOrigin: string, rawPathAndQuery: string): URL {
  const normalizedPath = rawPathAndQuery.startsWith('/') ? rawPathAndQuery : `/${rawPathAndQuery}`;
  const target = new URL(normalizedPath, baseOrigin);
  if (target.origin !== baseOrigin) {
    throw new Error('Disallowed upstream origin');
  }
  return target;
}

function rewriteApiText(body: string, contentType: string): string {
  if (contentType.includes('application/json')) {
    return body
      .replace(/https:\\\/\\\/batvidyagram\.lovable\.app\\\/api\\\//gi, '\\/api\\/')
      .replace(/https:\/\/batvidyagram\.lovable\.app\/api\//gi, '/api/');
  }
  return body.replace(/https:\/\/batvidyagram\.lovable\.app\/api\//gi, '/api/');
}

function isHealthyJsonPayload(cleanUrl: string, body: string): boolean {
  try {
    const data = JSON.parse(body);
    if (!data || typeof data !== 'object') return false;
    if ((data as Record<string, unknown>).status === false) return false;
    if (cleanUrl.includes('/cds/batches')) {
      const d = data as {batches?: unknown[]; data?: {batches?: unknown[]}};
      if (!Array.isArray(d.batches) && !Array.isArray(d.data?.batches)) return false;
    }
    if (cleanUrl.includes('/vg-login') && !Array.isArray((data as {batches?: unknown[]}).batches)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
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

function getForwardedHeaders(request: Request, spoofOrigin?: string, spoofReferer?: string): Headers {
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
  for (const k of forwardKeys) {
    const val = request.headers.get(k);
    if (val) headers.set(k, val);
  }
  headers.set('accept-encoding', 'identity');
  headers.set('user-agent', request.headers.get('user-agent') || 'Mozilla/5.0');
  if (spoofOrigin) headers.set('origin', spoofOrigin);
  if (spoofReferer) headers.set('referer', spoofReferer);
  return headers;
}

async function getUpstreamGbToken(force = false): Promise<string> {
  const existing = memCache.get('auth:gb-auth');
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
    const res = await fetch(buildSafeUpstreamUrl(VG_API_ORIGIN, '/api/public/gb-auth').toString(), {
      headers: {origin: VG_ORIGIN, referer: `${VG_ORIGIN}/`, accept: 'application/json'},
    });
    if (res.ok) {
      const text = await res.text();
      const parsed = JSON.parse(text) as {token?: string};
      if (parsed?.token) {
        setMemCache('auth:gb-auth', {
          status: 200,
          contentType: 'application/json; charset=utf-8',
          body: text,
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
    const existing = memCache.get(cacheKey);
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
      fetch(buildSafeUpstreamUrl(VG_API_ORIGIN, cleanUrl).toString(), {
        headers: {
          origin: VG_ORIGIN,
          referer: `${VG_ORIGIN}/`,
          accept: 'application/json',
          ...(token ? {'x-gb-token': token} : {}),
        },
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
      setMemCache(cacheKey, {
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
  if (cachedFolder) pushUnique(cachedFolder);

  // If no hints provided, inspect direct /classes/:id quickly for section/topic name
  let subHint = (subjectHint || '').trim();
  let chHint = (chapterHint || '').trim();
  if (!subHint && !chHint && /^[a-f0-9]{24}$/i.test(videoId)) {
    const clsRes = await fetch(`${VG_DIRECT_API}/classes/${encodeURIComponent(videoId)}`, {
      headers: {accept: 'application/json'},
    }).catch(() => null);
    if (clsRes?.ok) {
      const clsJson = (await clsRes.json().catch(() => null)) as {
        data?: {section?: {sectionName?: string}; topic?: {topicName?: string}};
      } | null;
      subHint = String(clsJson?.data?.section?.sectionName || '').trim();
      chHint = String(clsJson?.data?.topic?.topicName || '').trim();
    }
  }

  const subjectsJson = await fetchUpstreamCdsJson<{
    subjects?: Array<{subject_id: string; subject_name: string}>;
  }>(`/api/public/cds/subjects?batch_id=${encodeURIComponent(batchId)}`, `cds:subjects:${batchId}`, 10 * 60 * 1000);
  const subjects = Array.isArray(subjectsJson?.subjects) ? subjectsJson.subjects : [];
  const subNorm = subHint.toLowerCase();
  const chNorm = chHint.toLowerCase();

  for (const s of subjects) {
    if (chNorm && s.subject_name.trim().toLowerCase() === chNorm) {
      pushUnique(s.subject_id);
    }
  }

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
  // Keep subrequest count safe under Cloudflare Worker 50 subrequest limit
  const topSubjects = orderedSubjects.slice(0, 10);
  for (let i = 0; i < topSubjects.length; i += 5) {
    const chunk = topSubjects.slice(i, i + 5);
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
        if (exactCh && exactSub) pushUnique(ch.chapter_id);
        else if (exactCh) pushUnique(ch.chapter_id);
        allChapters.push({
          subject_id: sub.subject_id,
          chapter_id: ch.chapter_id,
          chapter_name: ch.chapter_name,
          priority: exactCh ? 0 : fuzzyCh ? 1 : exactSub ? 2 : sName === 'all content' ? 3 : 4,
        });
      }
    }
  }

  if (candidates.length === 0) {
    const toScan = allChapters.sort((a, b) => a.priority - b.priority).slice(0, 10);
    for (let i = 0; i < toScan.length; i += 5) {
      const chunk = toScan.slice(i, i + 5);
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
    if (subHint) pushUnique(`vgf:${batchId}:${JSON.stringify([subHint, chHint])}`);
    pushUnique(`vgf:${batchId}:${JSON.stringify([chHint])}`);
  }

  return candidates;
}

async function fetchDirectVidyagramBatches(): Promise<CachedEntry | null> {
  try {
    const [curatedJson, page1Res, page2Res] = await Promise.all([
      fetchUpstreamCdsJson<{batches?: Array<Record<string, unknown>>}>('/api/public/cds/batches'),
      fetch(`${VG_DIRECT_API}/courses/search?page=1&limit=100`, {
        headers: {accept: 'application/json'},
      }).catch(() => null),
      fetch(`${VG_DIRECT_API}/courses/search?page=2&limit=100`, {
        headers: {accept: 'application/json'},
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

    for (const pRes of [page1Res, page2Res]) {
      if (!pRes?.ok) continue;
      const pj = (await pRes.json().catch(() => null)) as {
        data?: {courses?: Array<Record<string, unknown>>};
      } | null;
      const arr = Array.isArray(pj?.data?.courses) ? pj.data.courses : [];
      for (const c of arr) {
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

    const mapped = [...merged.values()];
    if (mapped.length === 0) return null;
    return makeJsonEntry(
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

async function fetchDirectCourseClasses(batchId: string, batchTitle?: string, batchImage?: string) {
  if (!/^[a-f0-9]{24}$/i.test(batchId)) return {groups: [], liveItems: [], classTests: [] as Array<Record<string, unknown>>};
  const res = await fetch(`${VG_DIRECT_API}/courses/${encodeURIComponent(batchId)}/classes`, {
    headers: {accept: 'application/json'},
  }).catch(() => null);
  if (!res?.ok) return {groups: [], liveItems: [], classTests: [] as Array<Record<string, unknown>>};
  const json = (await res.json().catch(() => null)) as {
    data?: {course?: Record<string, unknown>; classes?: Array<Record<string, unknown>>};
  } | null;
  const groups = Array.isArray(json?.data?.classes) ? json.data.classes : [];
  const courseObj = json?.data?.course || {};
  const courseTitle = String(courseObj.title || batchTitle || `Batch ${batchId}`).trim();
  const courseBanner = (courseObj.banner || courseObj.bannerWebsite || batchImage) as string | undefined;

  const liveItems: Array<Record<string, unknown>> = [];
  const classTests: Array<Record<string, unknown>> = [];
  const seenTests = new Set<string>();
  const nowMs = Date.now();

  for (const grp of groups) {
    const grpTopicId = String(grp.topicId || '').trim();
    const grpTopicName = String(grp.topicName || 'General').trim();
    const classList = Array.isArray(grp.classes) ? (grp.classes as Array<Record<string, unknown>>) : [];
    for (const cls of classList) {
      const sec = (cls.section || {}) as Record<string, unknown>;
      const top = (cls.topic || {}) as Record<string, unknown>;
      const subjectId = String(sec._id || sec.id || 'general').trim() || 'general';
      const subjectName = String(sec.sectionName || cls.sectionName || 'All Content').trim() || 'All Content';
      const chapterId = String(top._id || top.id || grpTopicId || subjectId).trim() || subjectId;
      const chapterName = String(top.topicName || cls.topicName || grpTopicName || 'General').trim() || 'General';

      if (Array.isArray(cls.classTest)) {
        for (const t of cls.classTest as Array<Record<string, unknown>>) {
          const testId = String(t.id || t._id || '').trim();
          if (!testId || seenTests.has(testId)) continue;
          seenTests.add(testId);
          classTests.push({
            testId,
            title: String(t.series_name || t.title || t.name || 'Class Test').trim(),
            sectionName: subjectName,
            topicName: chapterName,
            durationMinutes: Number(t.series_time || 15),
            totalQuestions: Number(t.totalQuestion || t.totalquestion || 10),
            marks: Number(t.marks || 2),
            negativeMarks: Number(t.negative_marks || 25),
            isFree: Boolean(t.is_free),
            batchId,
            batchName: courseTitle,
            source: 'class-test',
          });
        }
      }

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
        videoToken: extractYoutubeOrDirectUrl(cls) || undefined,
        pdfs,
      });
    }
  }
  return {groups, liveItems, classTests};
}

async function handleLiveApi(url: URL, request: Request, ctx: WorkerExecutionContext): Promise<Response> {
  const batchId = (url.searchParams.get('batch_id') || '').trim();
  const force = Boolean(url.searchParams.get('_r'));
  const cacheUrl = new URL(url.toString());
  cacheUrl.searchParams.delete('_r');
  const edgeCache = (caches as unknown as {default?: Cache}).default;

  if (!force && edgeCache) {
    const hit = await edgeCache.match(cacheUrl.toString());
    if (hit) return hit;
  }

  let classes: Array<Record<string, unknown>> = [];
  if (batchId && /^[a-f0-9]{24}$/i.test(batchId)) {
    const {liveItems} = await fetchDirectCourseClasses(batchId);
    classes = liveItems;
  } else {
    // Stay safely within Cloudflare Worker 50-subrequest budget by prioritizing live/recent courses
    const [p1, p2] = await Promise.all([
      fetch(`${VG_DIRECT_API}/courses/search?page=1&limit=100`, {headers: {accept: 'application/json'}}).then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch(`${VG_DIRECT_API}/courses/search?page=2&limit=100`, {headers: {accept: 'application/json'}}).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ]);
    const allCourses = [
      ...(((p1 as {data?: {courses?: Array<Record<string, unknown>>}} | null)?.data?.courses) || []),
      ...(((p2 as {data?: {courses?: Array<Record<string, unknown>>}} | null)?.data?.courses) || []),
    ];
    const prioritized = [
      ...allCourses.filter((c) => Boolean(c.isLive || Number(c.liveClassesCount || 0) > 0)),
      ...allCourses.filter((c) => !c.isLive && Number(c.liveClassesCount || 0) === 0),
    ].slice(0, 36);

    const deduped = new Map<string, Record<string, unknown>>();
    for (let i = 0; i < prioritized.length; i += 9) {
      const chunk = prioritized.slice(i, i + 9);
      const resList = await Promise.all(
        chunk.map((c) =>
          fetchDirectCourseClasses(
            String(c.id || c._id || ''),
            String(c.title || ''),
            (c.banner || c.bannerWebsite) as string | undefined
          )
        )
      );
      for (const r of resList) {
        for (const item of r.liveItems) {
          const cid = String(item.classId);
          const existing = deduped.get(cid);
          if (!existing) {
            deduped.set(cid, {...item, alsoInBatches: []});
          } else if (item.streamStatus === 'live' && existing.streamStatus !== 'live') {
            existing.streamStatus = 'live';
            existing.isBlinking = item.isBlinking;
          }
        }
      }
    }
    classes = [...deduped.values()];
  }

  classes.sort((a, b) => {
    const rank = (s: unknown) => (s === 'live' ? 0 : s === 'upcoming' ? 1 : 2);
    const rDiff = rank(a.streamStatus) - rank(b.streamStatus);
    if (rDiff !== 0) return rDiff;
    const ta = a.startDate ? Date.parse(String(a.startDate)) : 0;
    const tb = b.startDate ? Date.parse(String(b.startDate)) : 0;
    return tb - ta;
  });

  const payload = {
    status: true,
    batch_id: batchId || null,
    total: classes.length,
    live_count: classes.filter((c) => c.streamStatus === 'live').length,
    classes,
    updatedAt: Date.now(),
  };

  const response = new Response(JSON.stringify(payload), {
    status: 200,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'public, max-age=45',
    },
  });
  if (edgeCache) {
    ctx.waitUntil(edgeCache.put(cacheUrl.toString(), response.clone()));
  }
  return new Response(response.body, {
    status: 200,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

async function fetchBatchTestsDirect(batchId: string, batchName?: string): Promise<Array<Record<string, unknown>>> {
  if (!/^[a-f0-9]{24}$/i.test(batchId)) return [];
  const testsMap = new Map<string, Record<string, unknown>>();
  const parsePage = (list: Array<Record<string, unknown>>) => {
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
        batchName: batchName || `Batch ${batchId}`,
        source: 'course-tests',
      });
    }
  };

  const res = await fetch(`${VG_DIRECT_API}/courses/${encodeURIComponent(batchId)}/tests?page=1&limit=100`, {
    headers: {accept: 'application/json'},
  }).catch(() => null);
  if (res?.ok) {
    const json = (await res.json().catch(() => null)) as {
      data?: {tests?: Array<Record<string, unknown>>; pagination?: {totalPages?: number}};
    } | null;
    parsePage(Array.isArray(json?.data?.tests) ? json.data.tests : []);
    const totalPages = Math.min(Number(json?.data?.pagination?.totalPages || 1), 10);
    if (totalPages > 1) {
      const extra = await Promise.all(
        Array.from({length: totalPages - 1}, (_, i) => i + 2).map((p) =>
          fetch(`${VG_DIRECT_API}/courses/${encodeURIComponent(batchId)}/tests?page=${p}&limit=100`, {
            headers: {accept: 'application/json'},
          })
            .then((r) => (r.ok ? r.json() : null))
            .catch(() => null)
        )
      );
      for (const ej of extra) {
        const arr = (ej as {data?: {tests?: Array<Record<string, unknown>>}} | null)?.data?.tests;
        if (Array.isArray(arr)) parsePage(arr);
      }
    }
  }
  return [...testsMap.values()];
}

async function handleTestsApi(url: URL, ctx: WorkerExecutionContext): Promise<Response> {
  const batchId = (url.searchParams.get('batch_id') || '').trim();
  const force = Boolean(url.searchParams.get('_r'));
  const cacheUrl = new URL(url.toString());
  cacheUrl.searchParams.delete('_r');
  const edgeCache = (caches as unknown as {default?: Cache}).default;

  if (!force && edgeCache) {
    const hit = await edgeCache.match(cacheUrl.toString());
    if (hit) return hit;
  }

  let tests: Array<Record<string, unknown>> = [];
  if (batchId && /^[a-f0-9]{24}$/i.test(batchId)) {
    const [courseTests, {classTests}] = await Promise.all([
      fetchBatchTestsDirect(batchId),
      fetchDirectCourseClasses(batchId),
    ]);
    const map = new Map<string, Record<string, unknown>>();
    for (const t of courseTests) map.set(String(t.testId), t);
    for (const t of classTests) if (!map.has(String(t.testId))) map.set(String(t.testId), t);
    tests = [...map.values()];
  } else {
    const p1 = await fetch(`${VG_DIRECT_API}/courses/search?page=1&limit=100`, {
      headers: {accept: 'application/json'},
    })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
    const courses = (
      (p1 as {data?: {courses?: Array<Record<string, unknown>>}} | null)?.data?.courses || []
    ).slice(0, 35);
    const map = new Map<string, Record<string, unknown>>();
    for (let i = 0; i < courses.length; i += 7) {
      const chunk = courses.slice(i, i + 7);
      const lists = await Promise.all(
        chunk.map(async (c) => {
          const cid = String(c.id || c._id || '');
          const r = await fetch(`${VG_DIRECT_API}/courses/${encodeURIComponent(cid)}/tests?page=1&limit=50`, {
            headers: {accept: 'application/json'},
          })
            .then((x) => (x.ok ? x.json() : null))
            .catch(() => null);
          const arr = (r as {data?: {tests?: Array<Record<string, unknown>>}} | null)?.data?.tests || [];
          return arr.map((t) => ({
            testId: String(t.testId || t._id || t.id || '').trim(),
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
            batchId: cid,
            batchName: String(c.title || 'Study Batch').trim(),
            source: 'course-tests',
          }));
        })
      );
      for (const list of lists) {
        for (const t of list) {
          if (t.testId && !map.has(t.testId)) map.set(t.testId, t);
        }
      }
    }
    tests = [...map.values()];
  }

  const response = new Response(
    JSON.stringify({status: true, batch_id: batchId || null, total: tests.length, tests}),
    {
      status: 200,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'public, max-age=300',
      },
    }
  );
  if (edgeCache) {
    ctx.waitUntil(edgeCache.put(cacheUrl.toString(), response.clone()));
  }
  return new Response(response.body, {
    status: 200,
    headers: {'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store'},
  });
}

async function handleTestDetailApi(url: URL, ctx: WorkerExecutionContext): Promise<Response> {
  const testId = (url.searchParams.get('test_id') || '').trim();
  if (!/^[a-f0-9]{24}$/i.test(testId)) {
    return new Response(JSON.stringify({status: false, error: 'Invalid test_id'}), {
      status: 400,
      headers: {'content-type': 'application/json; charset=utf-8'},
    });
  }
  const edgeCache = (caches as unknown as {default?: Cache}).default;
  if (edgeCache) {
    const hit = await edgeCache.match(url.toString());
    if (hit) return hit;
  }

  const [seriesRes, secQuestionsRes, flatQuestionsRes] = await Promise.all([
    fetch(`${VG_DIRECT_API}/series/${encodeURIComponent(testId)}`, {headers: {accept: 'application/json'}})
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null),
    fetch(`${VG_DIRECT_API}/series/questions/${encodeURIComponent(testId)}`, {headers: {accept: 'application/json'}})
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null),
    fetch(`${VG_DIRECT_API}/series/${encodeURIComponent(testId)}/questions`, {headers: {accept: 'application/json'}})
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null),
  ]);

  const seriesData = (seriesRes as {data?: Record<string, unknown>} | null)?.data || {};
  const secRows = Array.isArray((secQuestionsRes as {data?: unknown[]})?.data)
    ? (secQuestionsRes as {data: Array<Record<string, unknown>>}).data
    : [];
  const flatRows = Array.isArray((flatQuestionsRes as {data?: unknown[]})?.data)
    ? (flatQuestionsRes as {data: Array<Record<string, unknown>>}).data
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
      const qNeg =
        rawNeg != null && Number.isFinite(Number(rawNeg))
          ? Number(rawNeg) >= 10
            ? Number(rawNeg) / 100
            : Number(rawNeg)
          : (qMarks * seriesNegPct) / 100;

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

  if (normalizedQuestions.length === 0) {
    return new Response(JSON.stringify({status: false, error: 'Test questions unavailable'}), {
      status: 404,
      headers: {'content-type': 'application/json; charset=utf-8'},
    });
  }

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

  const response = new Response(JSON.stringify(payload), {
    status: 200,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'public, max-age=900',
    },
  });
  if (edgeCache) ctx.waitUntil(edgeCache.put(url.toString(), response.clone()));
  return response;
}

function decodeMediaTargetFromUrl(url: URL): {targetUrl: string; dk: string} {
  const dk = url.searchParams.get('dk') || '';
  const rawUrl = (url.searchParams.get('url') || '').trim();
  if (rawUrl) return {targetUrl: rawUrl, dk};
  const u = (url.searchParams.get('u') || '').trim();
  if (u) {
    return {targetUrl: decodeBase64UrlString(u).trim(), dk};
  }
  return {targetUrl: '', dk};
}

function resolvePlaylistUri(uri: string, playlistUrl: URL): string {
  const resolved = new URL(uri, playlistUrl);
  if (!resolved.search && playlistUrl.search) {
    resolved.search = playlistUrl.search;
  }
  return `/api/media-proxy?u=${encodeBase64UrlString(resolved.toString())}`;
}

function rewriteM3u8Manifest(manifest: string, playlistUrl: URL): string {
  return manifest
    .split('\n')
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith('#')) {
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

async function handleMediaProxy(request: Request, url: URL): Promise<Response> {
  let targetUrl = '';
  let dk = '';
  try {
    const dec = decodeMediaTargetFromUrl(url);
    targetUrl = dec.targetUrl;
    dk = dec.dk;
  } catch {
    return new Response('Invalid media parameter', {status: 400});
  }
  if (!targetUrl) return new Response('Missing target media URL', {status: 400});

  if (dk) {
    const cleanPath = `${url.pathname.replace(/^\/_vg/, '')}${url.search}`;
    const up = await fetch(buildSafeUpstreamUrl(VG_API_ORIGIN, cleanPath).toString(), {
      headers: getForwardedHeaders(request, VG_ORIGIN, `${VG_ORIGIN}/`),
    });
    const outHeaders = new Headers(up.headers);
    outHeaders.set('access-control-allow-origin', '*');
    return new Response(up.body, {status: up.status, headers: outHeaders});
  }

  let parsedTarget: URL;
  try {
    parsedTarget = parseSafeExternalUrl(targetUrl);
  } catch {
    return new Response('Invalid or disallowed media URL', {status: 400});
  }

  const fwd = new Headers();
  fwd.set('user-agent', request.headers.get('user-agent') || 'Mozilla/5.0');
  fwd.set('accept', request.headers.get('accept') || '*/*');
  fwd.set('accept-encoding', 'identity');
  const range = request.headers.get('range');
  if (range) fwd.set('range', range);

  try {
    let upstreamRes = await fetch(parsedTarget.toString(), {method: 'GET', headers: fwd, redirect: 'follow'});
    if (upstreamRes.status === 403 || upstreamRes.status === 401) {
      const retryHdrs = new Headers(fwd);
      retryHdrs.set('referer', 'https://vidyagramar.com/');
      retryHdrs.set('origin', 'https://vidyagramar.com');
      const retry = await fetch(parsedTarget.toString(), {method: 'GET', headers: retryHdrs, redirect: 'follow'});
      if (retry.ok || retry.status === 206) upstreamRes = retry;
    }

    if (upstreamRes.status === 403 || upstreamRes.status === 401) {
      const cleanPath = `${url.pathname.replace(/^\/_vg/, '')}${url.search}`;
      const up = await fetch(buildSafeUpstreamUrl(VG_API_ORIGIN, cleanPath).toString(), {
        headers: getForwardedHeaders(request, VG_ORIGIN, `${VG_ORIGIN}/`),
      });
      const outHeaders = new Headers(up.headers);
      outHeaders.set('access-control-allow-origin', '*');
      return new Response(up.body, {status: up.status, headers: outHeaders});
    }

    const finalUrl = new URL(upstreamRes.url || parsedTarget.toString());
    const ct = (upstreamRes.headers.get('content-type') || '').toLowerCase();
    const isPlaylist = ct.includes('mpegurl') || /\.m3u8(?:$|\?)/i.test(finalUrl.pathname + finalUrl.search);

    if (upstreamRes.ok && isPlaylist) {
      const text = await upstreamRes.text();
      const rewritten = rewriteM3u8Manifest(text, finalUrl);
      return new Response(rewritten, {
        status: upstreamRes.status,
        headers: {
          'content-type': 'application/vnd.apple.mpegurl; charset=utf-8',
          'access-control-allow-origin': '*',
          'cache-control': 'no-store',
        },
      });
    }

    const headers = new Headers();
    upstreamRes.headers.forEach((v, k) => {
      const lower = k.toLowerCase();
      if (lower !== 'set-cookie' && lower !== 'content-encoding' && lower !== 'x-frame-options') {
        headers.set(k, v);
      }
    });
    headers.set('access-control-allow-origin', '*');
    return new Response(upstreamRes.body, {status: upstreamRes.status, headers});
  } catch {
    return new Response('Media unavailable', {status: 502});
  }
}

async function buildDirectCourseHierarchy(batchId: string): Promise<{
  subjects: Array<{subject_id: string; subject_name: string}>;
  chaptersBySubject: Map<string, Array<{chapter_id: string; chapter_name: string}>>;
  lecturesByKey: Map<string, Array<Record<string, unknown>>>;
} | null> {
  const {groups} = await fetchDirectCourseClasses(batchId);
  if (groups.length === 0) return null;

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
    }
  }

  const subjects = [...subjectMap.values()].map((s) => ({
    subject_id: s.subject_id,
    subject_name: s.subject_name,
  }));
  const chaptersBySubject = new Map<string, Array<{chapter_id: string; chapter_name: string}>>();
  const lecturesByKey = new Map<string, Array<Record<string, unknown>>>();

  for (const s of subjectMap.values()) {
    const chapters = [...s.chapters.values()].map((c) => ({
      chapter_id: c.chapter_id,
      chapter_name: c.chapter_name,
    }));
    chaptersBySubject.set(s.subject_id, chapters);
    for (const c of s.chapters.values()) {
      lecturesByKey.set(`${s.subject_id}:${c.chapter_id}`, c.lectures);
    }
  }

  return {subjects, chaptersBySubject, lecturesByKey};
}

async function handleApiProxy(request: Request, url: URL, env: WorkerEnv): Promise<Response> {
  const cleanUrl = `${url.pathname.replace(/^\/_vg/, '')}${url.search}`;
  const pathOnly = url.pathname.replace(/^\/_vg/, '').toLowerCase();
  const vgToken = await getVgTokenForReq(request, env);

  if (pathOnly === '/api/public/cds/batches') {
    const batches = await fetchDirectVidyagramBatches();
    if (batches) {
      return new Response(batches.body, {
        status: 200,
        headers: {'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store'},
      });
    }
  }

  const method = request.method.toUpperCase();
  const hasBody = method !== 'GET' && method !== 'HEAD';
  const bodyBuf = hasBody ? await request.arrayBuffer() : undefined;

  const callUpstream = async (targetCleanUrl: string) => {
    const upstreamUrl = buildSafeUpstreamUrl(VG_API_ORIGIN, targetCleanUrl);
    const now = Date.now();
    const candidates = VG_ROTATION_ORIGINS.filter((o) => (upstreamCooldownUntil.get(o) || 0) <= now);
    const list = candidates.length > 0 ? candidates : VG_ROTATION_ORIGINS;

    let sawAuthBody: string | null = null;
    let needsFolderRetry = false;

    for (const origin of list) {
      try {
        const headers = getForwardedHeaders(request, origin, `${origin}/`);
        if (vgToken && !headers.has('x-vg-token')) headers.set('x-vg-token', vgToken);
        if (!headers.has('x-gb-token') && !targetCleanUrl.includes('/gb-auth')) {
          const tok = await getUpstreamGbToken(false);
          if (tok) headers.set('x-gb-token', tok);
        }

        const res = await fetch(upstreamUrl.toString(), {
          method,
          headers,
          body: bodyBuf && bodyBuf.byteLength > 0 ? bodyBuf : undefined,
          redirect: 'follow',
        });

        if (res.status === 429 || res.status === 403 || res.status === 502 || res.status === 504) {
          upstreamCooldownUntil.set(origin, Date.now() + 15_000);
          continue;
        }

        const ct = (res.headers.get('content-type') || 'application/json; charset=utf-8').toLowerCase();
        const rawText = await res.text();

        if (res.status === 401 && !targetCleanUrl.includes('/gb-auth')) {
          try {
            if ((JSON.parse(rawText) as {auth_required?: boolean})?.auth_required) {
              sawAuthBody = rawText;
              break;
            }
          } catch {
            // refresh token
          }
          const tok = await getUpstreamGbToken(true);
          if (tok) {
            headers.set('x-gb-token', tok);
            const retryRes = await fetch(upstreamUrl.toString(), {
              method,
              headers,
              body: bodyBuf && bodyBuf.byteLength > 0 ? bodyBuf : undefined,
              redirect: 'follow',
            });
            const retryCt = (retryRes.headers.get('content-type') || 'application/json').toLowerCase();
            const retryText = await retryRes.text();
            if (retryRes.ok) {
              const rewritten = rewriteApiText(retryText, retryCt);
              if (!retryCt.includes('json') || isHealthyJsonPayload(targetCleanUrl, rewritten)) {
                return {entry: {status: retryRes.status, contentType: retryCt, body: rewritten, storedAt: Date.now(), softTtlMs: 0}, sawAuthBody: null, needsFolderRetry: false};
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
            } else if ((retryRes.status === 503 || retryRes.status === 404) && /folder|chapter mein nahi mila/i.test(retryText)) {
              needsFolderRetry = true;
              break;
            }
          }
          continue;
        }

        if (res.status >= 500) {
          if (ct.includes('json') && /folder|auth_required/i.test(rawText)) {
            needsFolderRetry = true;
            break;
          }
          upstreamCooldownUntil.set(origin, Date.now() + 15_000);
          continue;
        }

        if (!res.ok) {
          if (res.status === 404 && /folder|chapter mein nahi mila/i.test(rawText)) {
            needsFolderRetry = true;
            break;
          }
          if (res.status === 404 && ct.includes('json')) break;
          continue;
        }

        const rewritten = rewriteApiText(rawText, ct);
        if (ct.includes('json') && !isHealthyJsonPayload(targetCleanUrl, rewritten)) continue;

        return {
          entry: {status: res.status, contentType: ct, body: rewritten, storedAt: Date.now(), softTtlMs: 0},
          sawAuthBody: null,
          needsFolderRetry: false,
        };
      } catch {
        upstreamCooldownUntil.set(origin, Date.now() + 15_000);
      }
    }

    return {entry: null, sawAuthBody, needsFolderRetry};
  };

  let effectiveCleanUrl = cleanUrl;
  const batchId = url.searchParams.get('batch_id') || '';
  const chapterId = url.searchParams.get('chapter_id') || '';
  const videoId = url.searchParams.get('video_id') || '';

  let preResolved: string[] = [];
  if (pathOnly === '/api/public/cds/video' && batchId && videoId && (!chapterId || !chapterId.startsWith('vgf:'))) {
    preResolved = await resolveUpstreamChapterIdsForVideo(batchId, videoId);
    if (preResolved.length > 0) {
      const u = new URL(cleanUrl, 'https://localhost');
      u.searchParams.set('chapter_id', preResolved[0]);
      effectiveCleanUrl = `${u.pathname}${u.search}`;
    }
  }

  let attempt = await callUpstream(effectiveCleanUrl);
  if (attempt.entry) {
    if (pathOnly === '/api/public/cds/subjects' && /^[a-f0-9]{24}$/i.test(batchId)) {
      try {
        const parsed = JSON.parse(attempt.entry.body) as {subjects?: unknown[]};
        if (Array.isArray(parsed?.subjects) && parsed.subjects.length === 0) {
          attempt = {entry: null, sawAuthBody: null, needsFolderRetry: false};
        }
      } catch {
        // keep original
      }
    }
    if (attempt.entry) {
      if (pathOnly === '/api/public/cds/video' && batchId && videoId) {
        const usedCh = new URL(effectiveCleanUrl, 'https://localhost').searchParams.get('chapter_id') || '';
        if (usedCh.startsWith('vgf:')) classToVgfFolderCache.set(`${batchId}:${videoId}`, usedCh);
      }
      return new Response(attempt.entry.body, {
        status: attempt.entry.status,
        headers: {'content-type': attempt.entry.contentType, 'cache-control': 'no-store'},
      });
    }
  }

  if (
    pathOnly === '/api/public/cds/video' &&
    batchId &&
    videoId &&
    (attempt.needsFolderRetry || (!attempt.sawAuthBody && chapterId.startsWith('vgf:')))
  ) {
    const candidates = preResolved.length > 1 ? preResolved.slice(1) : await resolveUpstreamChapterIdsForVideo(batchId, videoId);
    const alreadyTried = new URL(effectiveCleanUrl, 'https://localhost').searchParams.get('chapter_id') || '';
    for (const candidateCh of candidates) {
      if (candidateCh === alreadyTried) continue;
      const u = new URL(cleanUrl, 'https://localhost');
      u.searchParams.set('chapter_id', candidateCh);
      const retry = await callUpstream(`${u.pathname}${u.search}`);
      if (retry.entry) {
        classToVgfFolderCache.set(`${batchId}:${videoId}`, candidateCh);
        return new Response(retry.entry.body, {
          status: retry.entry.status,
          headers: {'content-type': retry.entry.contentType, 'cache-control': 'no-store'},
        });
      }
      if (retry.sawAuthBody) {
        classToVgfFolderCache.set(`${batchId}:${videoId}`, candidateCh);
        attempt = retry;
        break;
      }
    }
  }

  // Direct backend fallback for batches, subjects, chapters, lectures, videos & PDFs
  if (pathOnly === '/api/public/vg-login') {
    const batchesEntry = await fetchDirectVidyagramBatches();
    if (batchesEntry) {
      try {
        const parsed = JSON.parse(batchesEntry.body) as {batches?: Array<Record<string, unknown>>};
        const list = (parsed.batches || []).map((b) => ({
          id: b.id,
          name: b.name,
          image: b.previewImage || b.image,
        }));
        return new Response(JSON.stringify({ok: true, batches: list}), {
          status: 200,
          headers: {'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store'},
        });
      } catch {
        // ignore
      }
    }
  }

  if (
    (pathOnly === '/api/public/cds/subjects' ||
      pathOnly === '/api/public/cds/chapters' ||
      pathOnly === '/api/public/cds/lectures') &&
    /^[a-f0-9]{24}$/i.test(batchId)
  ) {
    const hierarchy = await buildDirectCourseHierarchy(batchId);
    if (hierarchy) {
      if (pathOnly === '/api/public/cds/subjects') {
        return new Response(
          JSON.stringify({status: true, batch_id: batchId, subjects: hierarchy.subjects, source: 'vidyagram-direct'}),
          {status: 200, headers: {'content-type': 'application/json; charset=utf-8'}}
        );
      }
      if (pathOnly === '/api/public/cds/chapters') {
        const subjectId = url.searchParams.get('subject_id') || '';
        const chapters = hierarchy.chaptersBySubject.get(subjectId) || [];
        return new Response(
          JSON.stringify({status: true, batch_id: batchId, subject_id: subjectId, chapters, source: 'vidyagram-direct'}),
          {status: 200, headers: {'content-type': 'application/json; charset=utf-8'}}
        );
      }
      if (pathOnly === '/api/public/cds/lectures') {
        const subjectId = url.searchParams.get('subject_id') || '';
        const lectures = hierarchy.lecturesByKey.get(`${subjectId}:${chapterId}`) || [];
        return new Response(
          JSON.stringify({
            status: true,
            batch_id: batchId,
            subject_id: subjectId,
            chapter_id: chapterId,
            lectures,
            source: 'vidyagram-direct',
          }),
          {status: 200, headers: {'content-type': 'application/json; charset=utf-8'}}
        );
      }
    }
  }

  // Direct backend fallback for YouTube / direct video links & PDFs
  if (pathOnly === '/api/public/cds/video') {
    const qTok = (url.searchParams.get('video_token') || '').trim();
    if (/^https?:\/\/.*(youtube\.com|youtu\.be|\.(m3u8|mp4|webm)(?:[?#]|$))/i.test(qTok)) {
      return new Response(
        JSON.stringify({status: true, batch_id: batchId, video_id: videoId, video_url: qTok, video_urls: [qTok], source: 'vidyagram-token'}),
        {status: 200, headers: {'content-type': 'application/json; charset=utf-8'}}
      );
    }
    if (/^[a-f0-9]{24}$/i.test(videoId)) {
      const hdrs: Record<string, string> = {accept: 'application/json'};
      if (vgToken) hdrs.Authorization = `Bearer ${vgToken}`;
      const r = await fetch(`${VG_DIRECT_API}/classes/${encodeURIComponent(videoId)}`, {headers: hdrs}).catch(() => null);
      const json = (await r?.json().catch(() => null)) as {data?: Record<string, unknown>} | null;
      const link = extractYoutubeOrDirectUrl(json?.data);
      if (r?.ok && link) {
        return new Response(
          JSON.stringify({status: true, batch_id: batchId, video_id: videoId, video_url: link, video_urls: [link], source: 'vidyagram-direct'}),
          {status: 200, headers: {'content-type': 'application/json; charset=utf-8'}}
        );
      }
    }
  }

  if (pathOnly === '/api/public/cds/pdf') {
    const pdfId = url.searchParams.get('pdf_id') || '';
    if (/^[a-f0-9]{24}$/i.test(pdfId)) {
      if (!vgToken) {
        return new Response(
          JSON.stringify({status: false, auth_required: true, message: 'Please sign in with your Course Account to open these PDF notes.'}),
          {status: 401, headers: {'content-type': 'application/json; charset=utf-8'}}
        );
      }
      const r = await fetch(`${VG_DIRECT_API}/pdfs/${encodeURIComponent(pdfId)}`, {
        headers: {accept: 'application/json', Authorization: `Bearer ${vgToken}`},
      }).catch(() => null);
      const json = (await r?.json().catch(() => null)) as {data?: Record<string, unknown>} | null;
      const pdfUrl = String(json?.data?.link || json?.data?.pdf_url || json?.data?.url || '').trim();
      if (r?.ok && pdfUrl) {
        return new Response(JSON.stringify({status: true, pdf_url: pdfUrl, source: 'vidyagram-direct'}), {
          status: 200,
          headers: {'content-type': 'application/json; charset=utf-8'},
        });
      }
    }
  }

  if (attempt.sawAuthBody) {
    return new Response(attempt.sawAuthBody, {
      status: 401,
      headers: {'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store'},
    });
  }

  return new Response(JSON.stringify({status: false, error: 'Upstream temporarily unavailable'}), {
    status: 503,
    headers: {'content-type': 'application/json; charset=utf-8'},
  });
}

export default {
  async fetch(request: Request, env: WorkerEnv, ctx: WorkerExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const pathname = url.pathname;

    // 1. Brand icon aliases
    if (
      pathname === '/gb-study-icon.png' ||
      pathname === '/favicon.png' ||
      pathname === '/vidyagram-logo.png' ||
      pathname === '/logo.png'
    ) {
      return env.ASSETS.fetch(new Request(new URL(ICON_PATH, request.url).toString()));
    }

    // 2. Web manifest
    if (pathname === '/manifest.webmanifest' || pathname === '/_vg/manifest.webmanifest') {
      return new Response(
        JSON.stringify({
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
        }),
        {status: 200, headers: {'content-type': 'application/manifest+json; charset=utf-8'}}
      );
    }

    // 3. Direct Media & Player Page Proxy
    if (pathname === '/api/media-proxy' || pathname === '/_vg/api/media-proxy') {
      return handleMediaProxy(request, url);
    }
    if (pathname === '/api/player-page-proxy') {
      const target = (url.searchParams.get('url') || '').trim();
      if (!target) return new Response('Missing url', {status: 400});
      let parsed: URL;
      try {
        parsed = parseSafeExternalUrl(target);
      } catch {
        return new Response('Invalid url', {status: 400});
      }
      const up = await fetch(parsed.toString(), {headers: {'user-agent': 'Mozilla/5.0'}, redirect: 'follow'});
      const hdrs = new Headers();
      up.headers.forEach((v, k) => {
        const lower = k.toLowerCase();
        if (lower !== 'x-frame-options' && !lower.startsWith('content-security-policy') && lower !== 'set-cookie') {
          hdrs.set(k, v);
        }
      });
      return new Response(up.body, {status: up.status, headers: hdrs});
    }

    // 4. Vidyagram Account Auth Routes (stateless signed HttpOnly cookie)
    if (pathname === '/api/vg/session') {
      const sess = await readSignedVgSession(request, env);
      return new Response(
        JSON.stringify(sess ? {linked: true, name: sess.name, userId: sess.userId} : {linked: false, name: '', userId: ''}),
        {status: 200, headers: {'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store'}}
      );
    }

    if (pathname === '/api/vg/login' && request.method.toUpperCase() === 'POST') {
      if (!isSafeSameOriginMutation(request)) {
        return new Response(JSON.stringify({ok: false, error: 'Invalid request origin'}), {status: 403});
      }
      const body = (await request.json().catch(() => null)) as {identifier?: unknown; password?: unknown} | null;
      const identifier = String(body?.identifier || '').trim();
      const password = String(body?.password || '');
      if (!identifier || !password) {
        return new Response(JSON.stringify({ok: false, error: 'Mobile/Email and password are required'}), {status: 400});
      }
      const isPhone = /^\d{10}$/.test(identifier);
      const loginPayload = isPhone ? {mobile: identifier, password} : {email: identifier, password};
      const directRes = await fetch(`${VG_DIRECT_API}/users/login`, {
        method: 'POST',
        headers: {'content-type': 'application/json', accept: 'application/json'},
        body: JSON.stringify(loginPayload),
      });
      const directJson = (await directRes.json().catch(() => null)) as {
        msg?: string;
        message?: string;
        data?: {token?: string; accessToken?: string; user?: Record<string, unknown>};
        token?: string;
      } | null;
      const token = String(directJson?.data?.token || directJson?.data?.accessToken || directJson?.token || '').trim();
      const userObj = directJson?.data?.user || {};
      const userId = String(userObj._id || userObj.id || '').trim();
      const name = String(userObj.name || userObj.fullName || identifier).trim();

      if (directRes.ok && token) {
        const cookie = await createSignedVgCookie(request, env, {token, userId, name});
        return new Response(JSON.stringify({ok: true, linked: true, name, userId}), {
          status: 200,
          headers: {'content-type': 'application/json; charset=utf-8', 'set-cookie': cookie},
        });
      }
      return new Response(
        JSON.stringify({ok: false, error: String(directJson?.msg || directJson?.message || 'Invalid credentials')}),
        {status: 401, headers: {'content-type': 'application/json; charset=utf-8'}}
      );
    }

    if (pathname === '/api/vg/register' && request.method.toUpperCase() === 'POST') {
      if (!isSafeSameOriginMutation(request)) {
        return new Response(JSON.stringify({ok: false, error: 'Invalid request origin'}), {status: 403});
      }
      const body = (await request.json().catch(() => null)) as {
        name?: unknown;
        mobile?: unknown;
        email?: unknown;
        password?: unknown;
      } | null;
      const name = String(body?.name || '').trim();
      const mobile = String(body?.mobile || '').trim();
      const email = String(body?.email || '').trim();
      const password = String(body?.password || '');
      if (!name || !password || password.length < 4) {
        return new Response(JSON.stringify({ok: false, error: 'Name, mobile/email, and password are required'}), {
          status: 400,
        });
      }
      const regRes = await fetch(`${VG_DIRECT_API}/users/register`, {
        method: 'POST',
        headers: {'content-type': 'application/json', accept: 'application/json'},
        body: JSON.stringify({
          name,
          ...(/^\d{10}$/.test(mobile) ? {mobile: Number(mobile)} : mobile ? {mobile} : {}),
          ...(email ? {email} : {}),
          password,
        }),
      });
      const regJson = (await regRes.json().catch(() => null)) as {
        msg?: string;
        message?: string;
        data?: {token?: string; accessToken?: string; user?: Record<string, unknown>};
        token?: string;
      } | null;
      const token = String(regJson?.data?.token || regJson?.data?.accessToken || regJson?.token || '').trim();
      const userObj = regJson?.data?.user || {};
      const userId = String(userObj._id || userObj.id || '').trim();
      if (regRes.ok && token) {
        const cookie = await createSignedVgCookie(request, env, {token, userId, name});
        return new Response(JSON.stringify({ok: true, linked: true, name, userId}), {
          status: 200,
          headers: {'content-type': 'application/json; charset=utf-8', 'set-cookie': cookie},
        });
      }
      if (regRes.ok) {
        return new Response(JSON.stringify({ok: true, linked: false, name, userId}), {
          status: 200,
          headers: {'content-type': 'application/json; charset=utf-8'},
        });
      }
      return new Response(
        JSON.stringify({ok: false, error: String(regJson?.msg || regJson?.message || 'Registration failed')}),
        {status: 400, headers: {'content-type': 'application/json; charset=utf-8'}}
      );
    }

    if (pathname === '/api/vg/logout' && request.method.toUpperCase() === 'POST') {
      return new Response(JSON.stringify({ok: true, linked: false}), {
        status: 200,
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'set-cookie': `${VG_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`,
        },
      });
    }

    // 5. Live & Tests APIs
    if (pathname === '/api/public/vg/live') return handleLiveApi(url, request, ctx);
    if (pathname === '/api/public/vg/tests') return handleTestsApi(url, ctx);
    if (pathname === '/api/public/vg/test-detail') return handleTestDetailApi(url, ctx);

    // 6. All CDS / Vidyagram API routes
    if (pathname.startsWith('/api/') || pathname.startsWith('/_vg/api/')) {
      return handleApiProxy(request, url, env);
    }

    // 7. _serverFn routes
    if (pathname.startsWith('/_serverFn/') || pathname.startsWith('/_vg/_serverFn/')) {
      const isVg = pathname.startsWith('/_vg');
      const base = isVg ? VG_ORIGIN : PORTAL_ORIGIN;
      const cleanPath = `${pathname.replace(/^\/_vg/, '')}${url.search}`;
      const up = await fetch(buildSafeUpstreamUrl(base, cleanPath).toString(), {
        method: request.method,
        headers: getForwardedHeaders(request, base, `${base}/`),
        body: request.method !== 'GET' && request.method !== 'HEAD' ? await request.arrayBuffer() : undefined,
      });
      return new Response(up.body, {status: up.status, headers: up.headers});
    }

    // 8. Static Assets & SPA Fallback
    const assetRes = await env.ASSETS.fetch(request);
    if (assetRes.status !== 404 || /\.[a-z0-9]{2,6}$/i.test(pathname)) {
      return assetRes;
    }
    return env.ASSETS.fetch(new Request(new URL('/index.html', request.url).toString()));
  },
};

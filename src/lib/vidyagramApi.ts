import type {
  BatchItem,
  ChapterItem,
  LectureItem,
  LiveClassItem,
  PdfAttachment,
  SubjectItem,
  TestDetail,
  TestItem,
  VideoResolution,
} from './types';

const CDS_REVISION = 'vidyagram-hierarchy-v15';
const APPX_ORIGIN = 'https://armathsapi.akamai.net.in';
const APPX_HEADERS = {
  'Client-Service': 'Appx',
  'Auth-Key': 'appxapi',
  source: 'website',
  Accept: 'application/json',
};
const SUPABASE_URL = 'https://c--01bdf07b-7687-4803-bc8c-5f451bec4314-prod.lovable.cloud';
const SUPABASE_KEY = 'sb_publishable_xY2Cp56hME8aRptE1ht71w_AZh7k4h7';

export const BRAND_NAME = 'GB STUDY';
export const BRAND_ICON = '/assets/aistudio/GB_STUDY_84f9063c.jpeg';

interface GbToken {
  token: string;
  expires_at: number;
}

let cachedGbToken: GbToken | null = null;
let tokenPromise: Promise<GbToken> | null = null;

function toBase64Url(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/=+$/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

export function decodeProxyTargetUrl(url: string): string {
  try {
    const parsed = new URL(url, window.location.origin);
    const direct = parsed.searchParams.get('url');
    if (direct) return direct;
    const u = parsed.searchParams.get('u');
    if (u) {
      const b64 = u.replace(/-/g, '+').replace(/_/g, '/');
      const padded = b64.padEnd(b64.length + ((4 - (b64.length % 4)) % 4), '=');
      return decodeURIComponent(escape(atob(padded)));
    }
  } catch {
    // ignore
  }
  return url;
}

export function toMediaProxyUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('/api/media-proxy?')) return trimmed;
  if (/^https?:\/\//i.test(trimmed)) {
    return `/api/media-proxy?u=${toBase64Url(trimmed)}`;
  }
  return trimmed;
}

export function toMediaProxyUrlParam(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('/api/media-proxy?')) return trimmed;
  return `/api/media-proxy?url=${encodeURIComponent(trimmed)}`;
}

export function normalizeAssetUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === 'null' || trimmed === 'undefined') return undefined;
  if (/^(https?:|data:|blob:|\/)/i.test(trimmed)) return trimmed;
  if (trimmed.startsWith('//')) return `https:${trimmed}`;
  return `https://rozgarapinew.teachx.in/${trimmed.replace(/^\.\//, '')}`;
}

export async function decryptAppxString(value: unknown): Promise<string> {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  const [cipherB64, ivPart] = trimmed.split(':');
  if (!cipherB64 || cipherB64.length < 24) return '';
  try {
    const fromB64 = (s: string) =>
      Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode('638udh3829162018'),
      'AES-CBC',
      false,
      ['decrypt']
    );
    const iv = ivPart ? fromB64(ivPart) : new TextEncoder().encode('fedcba9876543210');
    const decrypted = await crypto.subtle.decrypt({name: 'AES-CBC', iv}, key, fromB64(cipherB64));
    return new TextDecoder().decode(decrypted).trim().replace(/&amp;/g, '&');
  } catch {
    return '';
  }
}

async function fetchGbToken(force = false): Promise<string> {
  const now = Date.now();
  if (!force && cachedGbToken && cachedGbToken.expires_at - 30_000 > now) {
    return cachedGbToken.token;
  }
  if (!force && tokenPromise) {
    return (await tokenPromise).token;
  }
  tokenPromise = (async () => {
    const res = await fetch('/api/public/gb-auth', {cache: 'no-store'});
    if (!res.ok) {
      throw new Error(`Auth unavailable (${res.status})`);
    }
    const data = await res.json();
    if (!data?.token || !data?.expires_at) {
      throw new Error('Invalid auth response');
    }
    const next = {token: String(data.token), expires_at: Number(data.expires_at)};
    cachedGbToken = next;
    return next;
  })().finally(() => {
    tokenPromise = null;
  });
  return (await tokenPromise).token;
}

export async function apiFetch(path: string, init?: RequestInit): Promise<Response> {
  const buildInit = (token: string): RequestInit => {
    const headers = new Headers(init?.headers || {});
    headers.set('X-GB-Token', token);
    return {...init, credentials: 'same-origin', headers};
  };

  let token = await fetchGbToken(false);
  let res = await fetch(path, buildInit(token));
  if (res.status === 401) {
    const cloned = res.clone();
    const json = (await cloned.json().catch(() => null)) as {auth_required?: boolean} | null;
    if (json?.auth_required) {
      return res;
    }
    cachedGbToken = null;
    token = await fetchGbToken(true);
    res = await fetch(path, buildInit(token));
  } else if (res.status === 429 || res.status >= 500) {
    await new Promise((r) => setTimeout(r, 450));
    res = await fetch(path, buildInit(token));
  }
  return res;
}

function readCache<T>(key: string, ttlMs: number): T | null {
  try {
    const raw = sessionStorage.getItem(key) || localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed.at !== 'number' || Date.now() - parsed.at > ttlMs) {
      return null;
    }
    return parsed.data as T;
  } catch {
    return null;
  }
}

function readFallbackCache<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key) || sessionStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && parsed.data !== undefined ? (parsed.data as T) : null;
  } catch {
    return null;
  }
}

function writeCache<T>(key: string, data: T, persistLocal = false): void {
  const payload = JSON.stringify({at: Date.now(), data});
  try {
    sessionStorage.setItem(key, payload);
  } catch {
    // ignore
  }
  if (persistLocal) {
    try {
      localStorage.setItem(key, payload);
    } catch {
      // ignore
    }
  }
}

function normalizeBatchId(raw: unknown): string {
  const s = String(raw ?? '').trim();
  return /^\d+$/.test(s) ? s.replace(/^0+(?=\d)/, '') : s;
}

function mergeBatches(...lists: BatchItem[][]): BatchItem[] {
  const map = new Map<string, BatchItem>();
  for (const list of lists) {
    for (const item of list) {
      const id = normalizeBatchId(item.id);
      if (!id) continue;
      const existing = map.get(id);
      if (!existing) {
        map.set(id, {...item, id});
        continue;
      }
      if (/^Batch \d+$/i.test(existing.name) && !/^Batch \d+$/i.test(item.name)) {
        existing.name = item.name;
      }
      if (!existing.image && item.image) {
        existing.image = item.image;
      }
      if ((existing.price == null || existing.price === '') && item.price != null) {
        existing.price = item.price;
      }
      if (!existing.validity && item.validity) {
        existing.validity = item.validity;
      }
      if (item.is_donated) {
        existing.is_donated = true;
        existing.playability = 'playable';
        existing.is_playable = true;
      }
      if (item.playability && (!existing.playability || item.source === 'catalog')) {
        if (!existing.is_donated) {
          existing.playability = item.playability;
          existing.is_playable = item.playability === 'playable';
        }
      } else if (existing.is_playable === undefined && item.is_playable !== undefined) {
        existing.is_playable = item.is_playable;
      }
    }
  }
  return [...map.values()];
}

function playabilityRank(batch: BatchItem): number {
  if (batch.is_donated) return 0;
  if (batch.playability === 'playable' || batch.is_playable === true) return 0;
  if (batch.playability === 'empty') return 2;
  if (batch.playability === 'locked' || batch.is_playable === false) return 3;
  return batch.source === 'shared' ? 1 : 3;
}

export function sortBatchesByPlayability(list: BatchItem[]): BatchItem[] {
  return list
    .map((item, idx) => ({item, idx, rank: playabilityRank(item)}))
    .sort((a, b) => (a.rank !== b.rank ? a.rank - b.rank : a.idx - b.idx))
    .map((entry) => entry.item);
}

export async function fetchAllBatches(force = false): Promise<BatchItem[]> {
  const cacheKey = 'gb_study:all_batches:v5';
  if (!force) {
    const cached = readCache<BatchItem[]>(cacheKey, 5 * 60 * 1000);
    if (cached && cached.length > 0) return sortBatchesByPlayability(cached);
  }

  const sharedPromise = (async (): Promise<BatchItem[]> => {
    const res = await apiFetch('/api/public/vg-login', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({action: 'shared'}),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return [];
    const data = await res.json().catch(() => null);
    if (!Array.isArray(data?.batches)) return [];
    return data.batches.map((b: Record<string, unknown>) => ({
      id: normalizeBatchId(b.id),
      name: String(b.name || b.batch_name || `Batch ${b.id}`).trim(),
      image: normalizeAssetUrl(b.image),
      price: (b.price as string | number | null) ?? null,
      is_trending: 'Trending',
      source: 'shared' as const,
      ...(b.playability === 'playable' || b.playability === 'locked' || b.playability === 'empty'
        ? {playability: b.playability, is_playable: b.playability === 'playable'}
        : {}),
      ...(b.is_donated ? {is_donated: true} : {}),
    }));
  })().catch(() => []);

  const cdsBatchesPromise = (async (): Promise<BatchItem[]> => {
    const res = await apiFetch(`/api/public/cds/batches?content_revision=${CDS_REVISION}`, {
      headers: {Accept: 'application/json'},
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return [];
    const data = await res.json().catch(() => null);
    const list = Array.isArray(data?.batches)
      ? data.batches
      : Array.isArray(data?.data?.batches)
        ? data.data.batches
        : [];
    return list
      .map((b: Record<string, unknown>) => {
        const playability =
          b.playability === 'playable' || b.playability === 'locked' || b.playability === 'empty'
            ? (b.playability as 'playable' | 'locked' | 'empty')
            : undefined;
        return {
          id: String(b.id ?? '').trim(),
          name: String(b.name ?? b.course_name ?? 'Study Batch').trim(),
          image: normalizeAssetUrl(b.previewImage ?? b.thumbnail ?? b.image),
          price: (b.price as string | number | null) ?? null,
          source: 'catalog' as const,
          ...(b.is_donated ? {is_donated: true} : {}),
          ...(playability ? {playability, is_playable: playability === 'playable'} : {}),
          ...(playability === undefined && typeof b.is_playable === 'boolean'
            ? {is_playable: b.is_playable, playability: b.is_playable ? 'playable' : 'locked'}
            : {}),
        };
      })
      .filter((b: BatchItem) => b.id.length > 0);
  })().catch(() => []);

  const catalogPublicPromise = (async (): Promise<BatchItem[]> => {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/catalog_public`, {
      method: 'POST',
      headers: {
        apikey: SUPABASE_KEY,
        Authorization: `Bearer ${SUPABASE_KEY}`,
        'Content-Type': 'application/json',
      },
      body: '{}',
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return [];
    const data = await res.json().catch(() => null);
    if (!Array.isArray(data)) return [];
    return data.map((b: Record<string, unknown>) => ({
      id: normalizeBatchId(b.batch_id),
      name: String(b.batch_name || 'Study Batch').trim(),
      image: normalizeAssetUrl(b.image),
      price: (b.price as string | number | null) ?? null,
      validity: (b.validity as string | number | null) ?? null,
      source: 'catalog' as const,
    }));
  })().catch(() => []);

  let userLocalBatches: BatchItem[] = [];
  try {
    const raw = JSON.parse(localStorage.getItem('vg_my_batches') || '[]');
    if (Array.isArray(raw)) {
      userLocalBatches = raw.map((b: Record<string, unknown>) => ({
        id: normalizeBatchId(b.id || b.batch_id),
        name: String(b.name || b.batch_name || 'My Batch').trim(),
        image: normalizeAssetUrl(b.image),
      }));
    }
  } catch {
    // ignore
  }

  const [shared, cdsBatches, catalogPublic] = await Promise.all([
    sharedPromise,
    cdsBatchesPromise,
    catalogPublicPromise,
  ]);

  // Merge all batches, enrich metadata, and always sort playable lectures first & non-playable last
  const merged = sortBatchesByPlayability(
    mergeBatches(userLocalBatches, shared, cdsBatches, catalogPublic)
  );
  if (merged.length > 0) {
    writeCache(cacheKey, merged, true);
    return merged;
  }
  const stale = readFallbackCache<BatchItem[]>(cacheKey);
  return stale ? sortBatchesByPlayability(stale) : [];
}

// Appx fallback for numeric batch IDs
interface AppxFolderRow {
  id: string;
  name: string;
  type: string;
  thumbnail: string;
  created_at?: string;
  duration?: string | number;
  pdf_link?: string;
  file_link?: string;
  download_link?: string;
  video_url?: string;
  player_url?: string;
}

function normalizeAppxRow(row: Record<string, unknown>): AppxFolderRow {
  const rawType = String(row.material_type || row.type || row.content_type || '').toUpperCase();
  const type = ['FOLDER', 'DIRECTORY'].includes(rawType)
    ? 'FOLDER'
    : ['VIDEO', 'LIVE', 'RECORDED'].includes(rawType)
      ? 'VIDEO'
      : ['PDF', 'DOC', 'DOCUMENT', 'NOTE', 'NOTES', 'STUDY_MATERIAL', 'MATERIAL', 'FILE'].includes(rawType)
        ? 'PDF'
        : rawType;
  return {
    ...(row as Record<string, unknown>),
    id: String(row.id ?? row.folder_id ?? row.video_id ?? row.pdf_id ?? ''),
    name: String(row.Title || row.title || row.name || row.folder_name || ''),
    type,
    thumbnail: String(row.thumbnail || row.image || ''),
    created_at: (row.date_and_time || row.event_date || row.created_at) as string | undefined,
    duration: row.duration as string | number | undefined,
    pdf_link: row.pdf_link as string | undefined,
    file_link: row.file_link as string | undefined,
    download_link: row.download_link as string | undefined,
    video_url: row.video_url as string | undefined,
    player_url: row.player_url as string | undefined,
  };
}

async function fetchAppxFolder(courseId: string, parentId = '-1'): Promise<AppxFolderRow[]> {
  const all = new Map<string, AppxFolderRow>();
  let start = 0;
  for (let page = 0; page < 40; page += 1) {
    const qs = new URLSearchParams({
      course_id: String(courseId),
      parent_id: parentId || '-1',
      start: String(start),
    });
    const res = await fetch(`${APPX_ORIGIN}/get/folder_contentsv3?${qs.toString()}`, {
      headers: APPX_HEADERS,
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`Appx ${res.status}`);
    const payload = await res.json();
    const list: Record<string, unknown>[] = Array.isArray(payload?.data)
      ? payload.data
      : Array.isArray(payload?.content)
        ? payload.content
        : [];
    const prevSize = all.size;
    for (const raw of list) {
      const row = normalizeAppxRow(raw);
      if (row.id) all.set(`${row.type}:${row.id}`, row);
    }
    if (list.length === 0 || all.size === prevSize) break;
    start += list.length;
  }
  return [...all.values()];
}

function isAppxVideo(row: AppxFolderRow): boolean {
  const t = row.type.toUpperCase();
  if (t === 'VIDEO' || t === 'LIVE' || t === 'RECORDED') return true;
  return !t && Boolean(row.video_url || row.player_url);
}

function isAppxPdf(row: AppxFolderRow): boolean {
  const t = row.type.toUpperCase();
  if (['PDF', 'DOC', 'DOCUMENT', 'NOTE', 'NOTES', 'STUDY_MATERIAL', 'MATERIAL', 'FILE'].includes(t)) {
    return true;
  }
  const link = String(row.pdf_link || row.file_link || row.download_link || '').split('?')[0].toLowerCase();
  return !['FOLDER'].includes(t) && !isAppxVideo(row) && ['.pdf', '.doc', '.docx', '.ppt', '.pptx'].some((ext) => link.endsWith(ext));
}

async function collectAppxContents(
  courseId: string,
  folderId: string,
  depth: number,
  acc: {videos: AppxFolderRow[]; pdfs: AppxFolderRow[]}
): Promise<void> {
  if (depth < 0) return;
  const rows = await fetchAppxFolder(courseId, folderId);
  const subfolders: string[] = [];
  for (const row of rows) {
    if (row.type === 'FOLDER') {
      subfolders.push(row.id);
    } else if (isAppxVideo(row)) {
      acc.videos.push(row);
    } else if (isAppxPdf(row)) {
      acc.pdfs.push(row);
    }
  }
  await Promise.all(subfolders.map((subId) => collectAppxContents(courseId, subId, depth - 1, acc)));
}

export async function fetchSubjects(batchId: string): Promise<SubjectItem[]> {
  const key = `gb_study:subjects:${batchId}`;
  const cached = readCache<SubjectItem[]>(key, 5 * 60 * 1000);
  if (cached && cached.length > 0) return cached;

  try {
    const qs = new URLSearchParams({batch_id: batchId, content_revision: CDS_REVISION});
    const res = await apiFetch(`/api/public/cds/subjects?${qs.toString()}`, {
      headers: {Accept: 'application/json'},
      signal: AbortSignal.timeout(20_000),
    });
    const data = await res.json().catch(() => null);
    if (res.ok && data && data.status !== false && Array.isArray(data.subjects)) {
      const normalized: SubjectItem[] = data.subjects.map((s: Record<string, unknown>) => ({
        subject_id: String(s.subject_id),
        subject_name: String(s.subject_name || 'Subject').trim(),
        image: normalizeAssetUrl(s.image),
        chapter_count: typeof s.chapter_count === 'number' ? s.chapter_count : undefined,
      }));
      if (normalized.length > 0 || /^[a-f0-9]{24}$/i.test(batchId)) {
        if (normalized.length > 0) writeCache(key, normalized, true);
        return normalized.length > 0 ? normalized : readFallbackCache<SubjectItem[]>(key) || [];
      }
    }
  } catch {
    // try Appx fallback below
  }

  if (!/^[a-f0-9]{24}$/i.test(batchId)) {
    try {
      const rootRows = await fetchAppxFolder(batchId, '-1');
      const homeFolder =
        rootRows.length === 1 && rootRows[0].type === 'FOLDER' && /^(home|root)$/i.test(rootRows[0].name.trim())
          ? rootRows[0]
          : null;
      const rows = homeFolder ? await fetchAppxFolder(batchId, homeFolder.id) : rootRows;
      const parentId = homeFolder?.id || '-1';
      const subjects: SubjectItem[] = rows
        .filter((r) => r.type === 'FOLDER')
        .map((r) => ({
          subject_id: r.id,
          subject_name: r.name || 'Subject',
          image: normalizeAssetUrl(r.thumbnail),
        }));
      if (rows.some((r) => isAppxVideo(r) || isAppxPdf(r))) {
        subjects.push({
          subject_id: `loose:${parentId}`,
          subject_name: 'All Content',
        });
      }
      if (subjects.length > 0) writeCache(key, subjects, true);
      return subjects.length > 0 ? subjects : readFallbackCache<SubjectItem[]>(key) || [];
    } catch {
      const stale = readFallbackCache<SubjectItem[]>(key);
      if (stale) return stale;
    }
  }

  return readFallbackCache<SubjectItem[]>(key) || [];
}

export async function fetchChapters(batchId: string, subjectId: string): Promise<ChapterItem[]> {
  const key = `gb_study:chapters:${batchId}:${subjectId}`;
  const cached = readCache<ChapterItem[]>(key, 5 * 60 * 1000);
  if (cached && cached.length > 0) return cached;

  try {
    const qs = new URLSearchParams({
      batch_id: batchId,
      subject_id: subjectId,
      content_revision: CDS_REVISION,
    });
    const res = await apiFetch(`/api/public/cds/chapters?${qs.toString()}`, {
      headers: {Accept: 'application/json'},
      signal: AbortSignal.timeout(20_000),
    });
    const data = await res.json().catch(() => null);
    if (res.ok && data && data.status !== false && Array.isArray(data.chapters)) {
      const normalized: ChapterItem[] = data.chapters.map((c: Record<string, unknown>) => ({
        chapter_id: String(c.chapter_id),
        chapter_name: String(c.chapter_name || 'Chapter').trim(),
        image: normalizeAssetUrl(c.image),
      }));
      if (normalized.length > 0 || /^[a-f0-9]{24}$/i.test(batchId)) {
        if (normalized.length > 0) writeCache(key, normalized, true);
        return normalized.length > 0 ? normalized : readFallbackCache<ChapterItem[]>(key) || [];
      }
    }
  } catch {
    // fallback below
  }

  if (!/^[a-f0-9]{24}$/i.test(batchId)) {
    try {
      const actualParent = subjectId.startsWith('loose:') ? subjectId.slice(6) : subjectId;
      const rows = await fetchAppxFolder(batchId, actualParent);
      const folders = rows.filter((r) => r.type === 'FOLDER');
      const chapters: ChapterItem[] =
        folders.length === 0 || folders.every((f) => /^(video|pdf|notes?|class\s*notes?)s?$/i.test(f.name.trim()))
          ? rows.length > 0
            ? [{chapter_id: String(actualParent), chapter_name: 'All Content'}]
            : []
          : folders.map((f) => ({
              chapter_id: f.id,
              chapter_name: f.name || 'Chapter',
              image: normalizeAssetUrl(f.thumbnail),
            }));
      if (chapters.length > 0) writeCache(key, chapters, true);
      return chapters.length > 0 ? chapters : readFallbackCache<ChapterItem[]>(key) || [];
    } catch {
      const stale = readFallbackCache<ChapterItem[]>(key);
      if (stale) return stale;
    }
  }

  return readFallbackCache<ChapterItem[]>(key) || [];
}

export async function fetchLectures(batchId: string, subjectId: string, chapterId: string): Promise<LectureItem[]> {
  const key = `gb_study:lectures:${batchId}:${subjectId}:${chapterId}`;
  const cached = readCache<LectureItem[]>(key, 5 * 60 * 1000);
  if (cached && cached.length > 0) return cached;

  try {
    const qs = new URLSearchParams({
      batch_id: batchId,
      subject_id: subjectId,
      chapter_id: chapterId,
      content_revision: CDS_REVISION,
    });
    const res = await apiFetch(`/api/public/cds/lectures?${qs.toString()}&_v=5`, {
      headers: {Accept: 'application/json'},
      signal: AbortSignal.timeout(25_000),
    });
    const data = await res.json().catch(() => null);
    if (res.ok && data && data.status !== false && Array.isArray(data.lectures)) {
      const normalized: LectureItem[] = data.lectures.map((lec: Record<string, unknown>) => {
        const pdfs: PdfAttachment[] = Array.isArray(lec.pdfs)
          ? lec.pdfs.map((p: Record<string, unknown>, idx: number) => ({
              pdf_id: String(p.pdf_id || p.id || `${lec.lecture_id}-pdf-${idx}`),
              pdf_title: String(p.pdf_title || p.title || 'Notes PDF').trim(),
              pdf_url: String(p.pdf_url || p.url || '').trim(),
              date: p.date ? String(p.date) : undefined,
            }))
          : [];
        const id = String(lec.lecture_id);
        return {
          lecture_id: id,
          lecture_title: String(lec.lecture_title || 'Lecture').trim(),
          image: normalizeAssetUrl(lec.image),
          date_time: lec.date_time ? String(lec.date_time) : undefined,
          duration: lec.duration as string | number | undefined,
          has_video: lec.has_video === true || (!id.startsWith('pdf-') && pdfs.length === 0),
          video_token: lec.video_token ? String(lec.video_token) : undefined,
          video_url: lec.video_url ? String(lec.video_url) : undefined,
          video_urls: Array.isArray(lec.video_urls) ? (lec.video_urls as string[]) : [],
          player_url: lec.player_url ? String(lec.player_url) : undefined,
          is_live: Boolean(lec.is_live),
          stream_status: lec.stream_status ? String(lec.stream_status) : undefined,
          is_blinking: Boolean(lec.is_blinking),
          teacher_name: lec.teacher_name ? String(lec.teacher_name) : undefined,
          start_date: lec.start_date ? String(lec.start_date) : undefined,
          end_date: lec.end_date ? String(lec.end_date) : undefined,
          pdfs,
        };
      });
      if (normalized.length > 0 || /^[a-f0-9]{24}$/i.test(batchId)) {
        if (normalized.length > 0) writeCache(key, normalized, true);
        return normalized.length > 0 ? normalized : readFallbackCache<LectureItem[]>(key) || [];
      }
    }
  } catch {
    // fallback below
  }

  if (!/^[a-f0-9]{24}$/i.test(batchId)) {
    try {
      const acc = {videos: [] as AppxFolderRow[], pdfs: [] as AppxFolderRow[]};
      await collectAppxContents(batchId, chapterId, 4, acc);
      const videos: LectureItem[] = acc.videos.map((v) => ({
        lecture_id: v.id,
        lecture_title: v.name.trim() || 'Lecture',
        image: normalizeAssetUrl(v.thumbnail),
        date_time: v.created_at,
        duration: v.duration,
        has_video: true,
        video_token: String(v.pdf_link || ''),
        pdfs: [],
      }));
      const pdfs: LectureItem[] = acc.pdfs.map((p) => ({
        lecture_id: `pdf-${p.id}`,
        lecture_title: p.name.trim() || 'PDF',
        image: normalizeAssetUrl(p.thumbnail),
        date_time: p.created_at,
        has_video: false,
        pdfs: [
          {
            pdf_id: p.id,
            pdf_title: p.name.trim() || 'PDF',
            pdf_url: String(p.pdf_link || p.file_link || p.download_link || ''),
            date: p.created_at,
          },
        ],
      }));
      const combined = [...videos, ...pdfs];
      if (combined.length > 0) writeCache(key, combined, true);
      return combined.length > 0 ? combined : readFallbackCache<LectureItem[]>(key) || [];
    } catch {
      const stale = readFallbackCache<LectureItem[]>(key);
      if (stale) return stale;
    }
  }

  return readFallbackCache<LectureItem[]>(key) || [];
}

export function isHlsUrl(url: string): boolean {
  const decoded = decodeProxyTargetUrl(url);
  return /\.m3u8(?:\?|$|%3f|#|&)/i.test(decoded) || /\/hls\?/i.test(decoded);
}

export function isDirectVideoUrl(url: string): boolean {
  const decoded = decodeProxyTargetUrl(url);
  return isHlsUrl(decoded) || /\.(mp4|webm)(?:\?|$)/i.test(decoded);
}

export function isBlockedStreamUrl(url: string): boolean {
  const decoded = decodeProxyTargetUrl(url);
  return (
    /dqiwkpiibilt0\.cloudfront\.net\/mnt\/hls/i.test(decoded) ||
    /\/mnt\/hls\/\d+(?:_stream\d+)?\/?.*\.m3u8/i.test(decoded) ||
    /\/testing(?:-\d+)?\/ck-master\.m3u8/i.test(decoded) ||
    /liveclasses\.cloud-front\.in/i.test(decoded) ||
    /encrypted\.(mp4|mkv|webm|m3u8)/i.test(decoded)
  );
}

export function isAppxIframePlayerUrl(url: string): boolean {
  return /https:\/\/(?:player\.appx\.co\.in|appx-play\.classx\.co\.in|player\.akamai\.net\.in|appx-play\.akamai\.net\.in)\//i.test(
    url
  );
}

export function toPlayerPageProxyUrl(url: string): string {
  return url.includes('/api/player-page-proxy?') ? url : `/api/player-page-proxy?url=${encodeURIComponent(url)}`;
}

export function scorePlayableUrl(url: string): number {
  const decoded = decodeProxyTargetUrl(url);
  let score = 0;
  if (/\/api\/media-proxy\?/i.test(url) && isHlsUrl(url)) score += 200;
  if (/\/hls\?/i.test(url) && !/\/api\/media-proxy\?/i.test(url)) score -= 100;
  if (/\.mp4(?:\?|$)/i.test(decoded)) score += 80;
  if (isHlsUrl(url)) score += 50;
  if (/static-mgv\.appx\.co\.in/i.test(decoded)) score += 35;
  if (/edge-cache-token|Expires=|Signature=/i.test(decoded)) score += 15;
  if (isBlockedStreamUrl(url)) score -= 200;
  if (/\.mkv(?:\?|$)/i.test(decoded)) score -= 200;
  return score;
}

export function normalizePlayableCandidate(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  if (/(youtube\.com|youtu\.be)/i.test(trimmed)) {
    return decodeProxyTargetUrl(trimmed);
  }
  if (trimmed.startsWith('/api/')) return trimmed;
  if (/^https?:\/\/[^/]+\/api\/media-proxy\?/i.test(trimmed)) {
    const idx = trimmed.indexOf('/api/media-proxy?');
    return trimmed.slice(idx);
  }
  return toMediaProxyUrlParam(trimmed);
}

export async function resolveVideoDetails(params: {
  batchId: string;
  subjectId: string;
  chapterId: string;
  videoId: string;
  videoToken?: string;
  force?: boolean;
}): Promise<VideoResolution | null> {
  const {batchId, subjectId, chapterId, videoId, videoToken, force} = params;
  const cacheKey = `gb_study:video:v2:${batchId}:${subjectId}:${chapterId}:${videoId}`;
  if (!force) {
    const cached = readCache<VideoResolution>(cacheKey, 2 * 60 * 1000);
    if (cached && (!cached.expires_at || cached.expires_at * 1000 > Date.now() + 30_000)) {
      return cached;
    }
  }

  // Try direct CDS endpoint first
  try {
    const qs = new URLSearchParams({
      batch_id: batchId,
      subject_id: subjectId,
      chapter_id: chapterId,
      video_id: videoId,
    });
    if (videoToken) qs.set('video_token', videoToken);
    if (force) qs.set('_r', String(Date.now()));
    const res = await apiFetch(`/api/public/cds/video?${qs.toString()}`, {
      headers: {Accept: 'application/json'},
      signal: AbortSignal.timeout(45_000),
    });
    const data = (await res.json().catch(() => null)) as VideoResolution | null;
    if (res.status === 401 && data?.auth_required) {
      if (videoToken && /^https?:\/\/.*(youtube\.com|youtu\.be)/i.test(videoToken)) {
        return {status: true, video_url: videoToken, video_urls: [videoToken]};
      }
      return {status: false, auth_required: true, message: data.message};
    }
    if (res.ok && data && data.status !== false) {
      writeCache(cacheKey, data, false);
      return data;
    }
  } catch {
    // continue to fallback if applicable
  }

  if (videoToken && /^https?:\/\/.*(youtube\.com|youtu\.be|\.(m3u8|mp4|webm)(?:[?#]|$))/i.test(videoToken)) {
    return {
      status: true,
      video_url: videoToken,
      video_urls: [videoToken],
    };
  }

  // Appx user token fallback for numeric batches
  if (!/^[a-f0-9]{24}$/i.test(batchId)) {
    try {
      const tokens: string[] = [];
      const accessRes = await apiFetch(`/api/public/cds/video-access?batch_id=${encodeURIComponent(batchId)}`, {
        cache: 'no-store',
      });
      if (accessRes.ok) {
        const accessJson = await accessRes.json().catch(() => null);
        if (Array.isArray(accessJson?.tokens)) {
          tokens.push(...accessJson.tokens.map(String));
        }
      }
      for (const tok of [...new Set(tokens.filter(Boolean))]) {
        const qs = new URLSearchParams({
          course_id: batchId,
          video_id: videoId,
          ytflag: '0',
          folder_wise_course: '1',
        });
        const r = await fetch(`${APPX_ORIGIN}/get/fetchVideoDetailsById?${qs.toString()}`, {
          headers: {...APPX_HEADERS, Authorization: tok},
          cache: 'no-store',
          signal: AbortSignal.timeout(12_000),
        });
        const json = await r.json().catch(() => null);
        if (r.ok && Number(json?.status) === 200 && json?.data) {
          const d = json.data;
          const urls: string[] = [];
          for (const candidate of [d.download_link, d.video_url, d.file_link, d.playUrl, d.altPlayUrl, d.downloadUrl]) {
            const dec = await decryptAppxString(candidate);
            if (/\.(m3u8|mp4|webm)(?:[?#]|$)/i.test(dec)) urls.push(dec);
          }
          if (Array.isArray(d.encrypted_links)) {
            for (const item of d.encrypted_links) {
              const path = await decryptAppxString(item?.path || item?.url || item?.backup_url || '');
              if (!/\.(m3u8|mp4|webm)(?:[?#]|$)/i.test(path)) continue;
              if (!item.key) {
                urls.push(path);
                continue;
              }
              let keyStr = (await decryptAppxString(item.key)) || String(item.key).trim();
              try {
                const decoded = atob(keyStr.replace(/-/g, '+').replace(/_/g, '/'));
                if (/^[\x20-\x7e]{2,64}$/.test(decoded)) keyStr = decoded.trim();
              } catch {
                // ignore
              }
              urls.push(`/api/media-proxy?u=${toBase64Url(path)}&dk=${toBase64Url(keyStr)}`);
            }
          }
          const playerUrl = await decryptAppxString(d.video_player_url || d.playerUrl || '');
          if (urls.length > 0 || playerUrl) {
            const out: VideoResolution = {
              status: true,
              video_url: urls[0] || '',
              video_urls: [...new Set(urls)],
              player_url: playerUrl || undefined,
            };
            writeCache(cacheKey, out, false);
            return out;
          }
        }
      }
    } catch {
      // ignore
    }
  }

  return null;
}

export async function resolvePdfUrl(params: {
  batchId: string;
  subjectId?: string;
  chapterId?: string;
  lectureId?: string;
  pdf: PdfAttachment;
}): Promise<{url: string; title: string; authRequired?: boolean} | null> {
  const {batchId, subjectId, chapterId, lectureId, pdf} = params;
  const raw = String(pdf.pdf_url || '').trim();
  let resolved = '';
  let authRequired = false;

  // Try decrypting direct pdf_url if encrypted
  if (raw) {
    const dec = await decryptAppxString(raw);
    if (dec && !/^(www\.)?pdflink\.com/i.test(dec)) {
      resolved = dec;
    } else if (/^https?:\/\//i.test(raw)) {
      resolved = raw;
    }
  }

  // Fallback to CDS pdf endpoint
  if (!resolved && chapterId) {
    try {
      const qs = new URLSearchParams({
        batch_id: batchId,
        chapter_id: chapterId,
        pdf_id: pdf.pdf_id,
      });
      if (subjectId) qs.set('subject_id', subjectId);
      if (lectureId) qs.set('lecture_id', lectureId);
      if (pdf.pdf_title) qs.set('title', pdf.pdf_title);
      const res = await apiFetch(`/api/public/cds/pdf?${qs.toString()}`, {
        headers: {Accept: 'application/json'},
        cache: 'no-store',
      });
      const data = await res.json().catch(() => null);
      if (res.status === 401 && data?.auth_required) {
        authRequired = true;
      } else if (res.ok) {
        const norm = normalizeAssetUrl(data?.pdf_url);
        if (norm) resolved = norm;
      }
    } catch {
      // ignore
    }
  }

  if (!resolved) {
    const cachedPdf = readFallbackCache<{url: string; title: string}>(
      `gb_study:pdf:${batchId}:${pdf.pdf_id}`
    );
    if (cachedPdf) return cachedPdf;
    if (authRequired) {
      return {url: '', title: pdf.pdf_title || 'PDF Notes', authRequired: true};
    }
    return null;
  }
  const proxied = /^\/api\//i.test(resolved) ? resolved : toMediaProxyUrl(resolved);
  const out = {
    url: proxied,
    title: pdf.pdf_title || 'PDF Notes',
  };
  writeCache(`gb_study:pdf:${batchId}:${pdf.pdf_id}`, out, true);
  return out;
}

export async function fetchLiveClasses(batchId?: string, force = false): Promise<LiveClassItem[]> {
  const qs = new URLSearchParams();
  if (batchId) qs.set('batch_id', batchId);
  if (force) qs.set('_r', String(Date.now()));
  const res = await fetch(`/api/public/vg/live?${qs.toString()}`, {
    headers: {Accept: 'application/json'},
    cache: 'no-store',
    signal: AbortSignal.timeout(45_000),
  });
  if (!res.ok) {
    throw new Error(`Unable to load live classes (${res.status})`);
  }
  const data = (await res.json().catch(() => null)) as {classes?: LiveClassItem[]} | null;
  const list = Array.isArray(data?.classes) ? data.classes : [];
  return list.map((c) => ({
    ...c,
    image: normalizeAssetUrl(c.image),
    batchImage: normalizeAssetUrl(c.batchImage),
  }));
}

export async function fetchTests(batchId?: string, force = false): Promise<TestItem[]> {
  const cacheKey = batchId ? `gb_study:tests:${batchId}` : 'gb_study:tests:all';
  if (!force) {
    const cached = readCache<TestItem[]>(cacheKey, 5 * 60 * 1000);
    if (cached && cached.length > 0) return cached;
  }
  const qs = new URLSearchParams();
  if (batchId) qs.set('batch_id', batchId);
  if (force) qs.set('_r', String(Date.now()));
  const res = await fetch(`/api/public/vg/tests?${qs.toString()}`, {
    headers: {Accept: 'application/json'},
    cache: 'no-store',
    signal: AbortSignal.timeout(45_000),
  });
  if (!res.ok) {
    throw new Error(`Unable to load tests (${res.status})`);
  }
  const data = (await res.json().catch(() => null)) as {tests?: TestItem[]} | null;
  const list = Array.isArray(data?.tests) ? data.tests : [];
  if (list.length > 0) {
    writeCache(cacheKey, list, true);
  }
  return list.length > 0 ? list : readFallbackCache<TestItem[]>(cacheKey) || [];
}

export async function fetchTestDetail(testId: string): Promise<TestDetail | null> {
  const cacheKey = `gb_study:test_detail:${testId}`;
  const cached = readCache<TestDetail>(cacheKey, 15 * 60 * 1000);
  if (cached && cached.questions?.length > 0) return cached;

  const qs = new URLSearchParams({test_id: testId});
  const res = await fetch(`/api/public/vg/test-detail?${qs.toString()}`, {
    headers: {Accept: 'application/json'},
    cache: 'no-store',
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) return null;
  const data = (await res.json().catch(() => null)) as (TestDetail & {status?: boolean}) | null;
  if (!data || !Array.isArray(data.questions) || data.questions.length === 0) {
    return null;
  }
  const detail: TestDetail = {
    test: data.test,
    sections: data.sections || [],
    questions: data.questions,
  };
  writeCache(cacheKey, detail, false);
  return detail;
}

export function sanitizeQuestionHtml(rawHtml: string): string {
  if (!rawHtml) return '';
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(rawHtml, 'text/html');
    // Remove style, script, iframe, object, embed, link, meta tags
    doc.querySelectorAll('style, script, iframe, object, embed, link, meta').forEach((el) => el.remove());

    const walk = (node: Element) => {
      for (const attr of [...node.attributes]) {
        const name = attr.name.toLowerCase();
        const val = attr.value.trim();
        if (name.startsWith('on')) {
          node.removeAttribute(attr.name);
        } else if ((name === 'href' || name === 'src') && /^javascript:/i.test(val)) {
          node.removeAttribute(attr.name);
        }
      }
      if (node.tagName === 'IMG') {
        node.setAttribute('referrerpolicy', 'no-referrer');
        node.setAttribute('loading', 'lazy');
        node.classList.add('inline-block', 'max-w-full', 'h-auto', 'align-middle');
      }
      for (const child of [...node.children]) {
        walk(child);
      }
    };

    for (const child of [...doc.body.children]) {
      walk(child);
    }
    return doc.body.innerHTML;
  } catch {
    return rawHtml
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/<script[\s\S]*?<\/script>/gi, '');
  }
}

import {DEFAULT_USER_ID} from './constants';
import {getStoredSession} from './storage';
import type {BatchItem} from './storage';

export interface FolderItem {
  name: string;
  classes?: number;
  pdfs?: number;
  videos?: number;
  folders?: number;
  thumbnail?: string;
}

export interface PdfAttachment {
  id: string;
  title: string;
  classId?: string;
  teacherName?: string;
  sourceLabel?: string;
  sizeBytes?: number;
}

export interface ClassItem {
  id: string;
  courseId: string;
  title: string;
  teacherName: string;
  duration: number;
  thumbnail: string;
  isYoutube: boolean;
  directUrl: string;
  isLive: boolean;
  pdfs: PdfAttachment[];
}

export interface FolderPayload {
  folders: FolderItem[];
  classes: ClassItem[];
  pdfs: PdfAttachment[];
  path: string[];
}

let cachedBatches: {items: BatchItem[]; ts: number} | null = null;
const BATCHES_TTL_MS = 5 * 60 * 1000;

function getObjectIdTimestamp(id: string): number {
  if (/^[0-9a-f]{24}$/i.test(id)) {
    const seconds = parseInt(id.slice(0, 8), 16);
    if (Number.isFinite(seconds) && seconds > 0) {
      return seconds * 1000;
    }
  }
  return 0;
}

export async function fetchBatches(force = false): Promise<BatchItem[]> {
  if (!force && cachedBatches && Date.now() - cachedBatches.ts < BATCHES_TTL_MS) {
    return cachedBatches.items;
  }
  const res = await fetch('/batches.php', {cache: 'no-store'});
  const json = await res.json().catch(() => ({}));
  if (!res.ok || (json?.state && json.state !== 200)) {
    throw new Error(json?.msg || `Failed to load batches (${res.status})`);
  }
  const list = Array.isArray(json?.data) ? json.data : [];
  const rawItems: BatchItem[] = list
    .filter(
      (item: unknown): item is Record<string, unknown> =>
        Boolean(item && typeof item === 'object' && String((item as Record<string, unknown>).id || '').trim() !== '')
    )
    .map((item: Record<string, unknown>) => {
      const id = String(item.id).trim();
      return {
        id,
        title: String(item.name || item.title || id).trim(),
        thumbnail: String(item.thumbnail || '').trim(),
        createdAt: getObjectIdTimestamp(id),
      };
    });

  // Sort newest batches to the top using their creation timestamp
  rawItems.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

  const newestTs = rawItems[0]?.createdAt || 0;
  const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;
  const items: BatchItem[] = rawItems.map((b, idx) => ({
    ...b,
    isNew: Boolean(
      (newestTs > 0 && b.createdAt && newestTs - b.createdAt <= thirtyDaysMs) || idx < 10
    ),
  }));

  cachedBatches = {items, ts: Date.now()};
  return items;
}

function getUserId(): string {
  const s = getStoredSession();
  return String(s?.user_id || DEFAULT_USER_ID);
}

function extractPdfList(rawList: unknown, parentClassId: string, sourceLabel: string): PdfAttachment[] {
  if (!Array.isArray(rawList)) return [];
  const out: PdfAttachment[] = [];
  for (const raw of rawList) {
    if (!raw || typeof raw !== 'object') continue;
    const obj = raw as Record<string, unknown>;
    const id = String(obj.id || obj.pdfId || obj._id || '').trim();
    if (!id) continue;
    const asset = obj.asset && typeof obj.asset === 'object' ? (obj.asset as Record<string, unknown>) : undefined;
    out.push({
      id,
      title: String(obj.title || obj.fileName || obj.name || 'PDF Document').trim(),
      classId: String(obj.classId || obj.class_id || parentClassId || '').trim(),
      teacherName: String(obj.teacherName || '').trim(),
      sourceLabel,
      sizeBytes: Number(asset?.sizeBytes || 0) || undefined,
    });
  }
  return out;
}

export async function fetchFolderContent(courseId: string, pathStack: string[]): Promise<FolderPayload> {
  const userId = getUserId();
  const params = new URLSearchParams({
    action: 'folder',
    courseId,
    userId,
  });
  if (pathStack.length > 0) {
    params.set('path', JSON.stringify(pathStack));
  }
  const session = getStoredSession();
  const headers: Record<string, string> = {};
  if (session?.token) {
    headers['X-Auth-Token'] = session.token;
  }
  const res = await fetch(`/api.php?${params.toString()}`, {headers, cache: 'no-store'});
  const json = await res.json().catch(() => ({}));
  if (!res.ok || (json?.state && json.state !== 200)) {
    throw new Error(json?.msg || `Failed to load folder (${res.status})`);
  }
  const data = (json?.data && typeof json.data === 'object' ? json.data : {}) as Record<string, unknown>;

  const folders: FolderItem[] = Array.isArray(data.folders)
    ? data.folders
        .filter((f): f is Record<string, unknown> => Boolean(f && typeof f === 'object'))
        .map((f) => ({
          name: String(f.name || f.title || '').trim(),
          classes: Number(f.classes || f.videos || 0) || 0,
          videos: Number(f.videos || f.classes || 0) || 0,
          pdfs: Number(f.pdfs || 0) || 0,
          folders: Number(f.folders || f.subfolders || 0) || 0,
          thumbnail: String(f.thumbnail || f.image || '').trim(),
        }))
        .filter((f) => f.name.length > 0)
    : [];

  const allPdfs: PdfAttachment[] = extractPdfList(data.pdfs, '', 'Course PDF');
  const seenPdfIds = new Set(allPdfs.map((p) => p.id));

  const classes: ClassItem[] = Array.isArray(data.classes)
    ? data.classes
        .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
        .map((c) => {
          const classId = String(c.classId || c._id || c.courseClassId || '').trim();
          const directUrl = String(c.class_link || c.link || '').trim();
          const isYoutube =
            Boolean(c.isYoutubeRedirect) || /youtube\.com|youtu\.be/i.test(directUrl);
          const attached = extractPdfList(c.classPdf, classId, 'Class PDF / DPP');
          for (const pdf of attached) {
            if (!seenPdfIds.has(pdf.id)) {
              seenPdfIds.add(pdf.id);
              allPdfs.push(pdf);
            }
          }
          return {
            id: classId,
            courseId: String(c.course || courseId).trim(),
            title: String(c.title || 'Class Lecture').trim(),
            teacherName: String(c.teacherName || c.teacherLabel || '').trim(),
            duration: Number(c.duration || 0) || 0,
            thumbnail: String(c.image || c.thumbnail || '').trim(),
            isYoutube,
            directUrl,
            isLive: Boolean(c.isLive),
            pdfs: attached,
          };
        })
        .filter((c) => c.id.length > 0)
    : [];

  return {
    folders,
    classes,
    pdfs: allPdfs,
    path: Array.isArray(data.path) ? data.path.map(String) : pathStack,
  };
}

export async function resolveVideoUrl(courseId: string, videoId: string): Promise<{url: string; title?: string}> {
  const params = new URLSearchParams({
    course_id: courseId,
    video_id: videoId,
  });
  const res = await fetch(`/play.php?${params.toString()}`, {cache: 'no-store'});
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.msg || data?.message || data?.error || `Stream fetch failed (${res.status})`);
  }
  const url = String(
    data?.data?.url ||
      data?.url ||
      data?.streamUrl ||
      data?.hlsUrl ||
      data?.playbackUrl ||
      ''
  ).trim();
  if (!url) {
    throw new Error(data?.msg || 'No playback stream available for this lecture.');
  }
  const title = String(data?.title || data?.data?.title || data?.name || data?.data?.name || '').trim();
  return {url, title: title || undefined};
}

export async function resolvePdfUrl(
  courseId: string,
  pdfId: string,
  classId?: string
): Promise<{url: string; title?: string}> {
  const params = new URLSearchParams({
    type: 'pdf',
    course_id: courseId,
    pdf_id: pdfId,
  });
  if (classId) {
    params.set('class_id', classId);
  }
  const res = await fetch(`/play.php?${params.toString()}`, {cache: 'no-store'});
  const data = await res.json().catch(() => ({}));
  const url = String(data?.data?.url || data?.url || '').trim();
  if (!res.ok || !url) {
    throw new Error(data?.msg || data?.error || 'Unable to load PDF.');
  }
  const title = String(data?.data?.fileName || data?.fileName || '').trim();
  return {url, title: title || undefined};
}

export function buildHlsProxyUrl(streamUrl: string, courseId?: string, videoId?: string): string {
  const params = new URLSearchParams({url: streamUrl});
  try {
    const parsed = new URL(streamUrl);
    for (const key of ['token', 'token_path', 'expires']) {
      const val = parsed.searchParams.get(key);
      if (val) params.set(key, val);
    }
  } catch {
    /* ignore parse errors */
  }
  if (courseId) params.set('course_id', courseId);
  if (videoId) params.set('video_id', videoId);
  return `/hlsproxy.php?${params.toString()}`;
}

export function extractYoutubeId(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    const v = parsed.searchParams.get('v');
    if (v) return v;
    const match = parsed.pathname.match(/\/(?:embed|shorts|live|v)\/([\w-]{6,})/);
    if (match) return match[1];
    if (parsed.hostname.includes('youtu.be')) {
      const id = parsed.pathname.slice(1).split('/')[0];
      return id || null;
    }
  } catch {
    /* fallback regex */
  }
  const fallback = rawUrl.match(/(?:youtu\.be\/|v=|embed\/)([\w-]{11})/);
  return fallback ? fallback[1] : null;
}

export function formatDuration(seconds: number): string {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return '';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

export function formatBytes(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

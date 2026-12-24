export type ThemeMode = 'LIGHT' | 'DARK' | 'SYSTEM';

export interface BatchItem {
  id: string;
  title: string;
  thumbnail: string;
  createdAt?: number;
  isNew?: boolean;
}

export interface StudyHistoryItem {
  id: string;
  courseId: string;
  classId: string;
  pdfId?: string;
  title: string;
  type: 'lecture' | 'yt' | 'notes';
  url?: string;
  thumbnail?: string;
  batchTitle?: string;
  watchedAt: number;
}

export type ToastTone = 'info' | 'success' | 'error';

export interface ToastMessage {
  id: string;
  text: string;
  tone: ToastTone;
}

const THEME_KEY = 'gb_theme';
const ENROLLED_KEY = 'vidyagram_fav_batches_v1';
const SESSION_KEY = 'vidyagram_auth_session_v2';
const LEGACY_SESSION_KEY = 'vidyagram_user_session_v1';
const HISTORY_KEY = 'gb_study_history_v1';
const MAX_HISTORY_ITEMS = 60;

export function getSavedTheme(): ThemeMode {
  try {
    const value = localStorage.getItem(THEME_KEY);
    if (value === 'LIGHT' || value === 'DARK' || value === 'SYSTEM') {
      return value;
    }
  } catch {
    /* ignore storage errors */
  }
  return 'SYSTEM';
}

export function applyTheme(mode: ThemeMode): void {
  try {
    localStorage.setItem(THEME_KEY, mode);
  } catch {
    /* ignore storage errors */
  }
  const prefersDark =
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches;
  const isDark = mode === 'DARK' || (mode === 'SYSTEM' && prefersDark);
  document.documentElement.classList.toggle('dark', isDark);
}

export function getStoredSession(): {user_id?: string; token?: string; mobile?: string} | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY) || localStorage.getItem(LEGACY_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {user_id?: string; token?: string; mobile?: string};
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export function getEnrolledBatches(): BatchItem[] {
  try {
    const raw = localStorage.getItem(ENROLLED_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .map((item) => ({
        id: String(item.id || '').trim(),
        title: String(item.name || item.title || item.id || '').trim(),
        thumbnail: String(item.thumbnail || '').trim(),
      }))
      .filter((item) => item.id.length > 0);
  } catch {
    return [];
  }
}

export function getEnrolledIdSet(): Set<string> {
  return new Set(getEnrolledBatches().map((b) => b.id));
}

function saveEnrolledBatches(list: BatchItem[]): void {
  const serialized = list.map((b) => ({
    id: b.id,
    name: b.title,
    title: b.title,
    thumbnail: b.thumbnail,
  }));
  localStorage.setItem(ENROLLED_KEY, JSON.stringify(serialized));
  window.dispatchEvent(new Event('batchesUpdated'));
}

export function enrollBatch(batch: BatchItem): void {
  const existing = getEnrolledBatches().filter((b) => b.id !== batch.id);
  saveEnrolledBatches([batch, ...existing]);
}

export function unenrollBatch(batchId: string): void {
  saveEnrolledBatches(getEnrolledBatches().filter((b) => b.id !== batchId));
}

export function getStudyHistory(): StudyHistoryItem[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as StudyHistoryItem[]) : [];
  } catch {
    return [];
  }
}

export function addStudyHistory(item: Omit<StudyHistoryItem, 'watchedAt'>): void {
  try {
    const entry: StudyHistoryItem = {...item, watchedAt: Date.now()};
    const next = [entry, ...getStudyHistory().filter((h) => h.id !== entry.id)].slice(
      0,
      MAX_HISTORY_ITEMS
    );
    localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
    window.dispatchEvent(new Event('studyHistoryUpdated'));
  } catch {
    /* ignore storage errors */
  }
}

export function clearStudyHistory(): void {
  try {
    localStorage.removeItem(HISTORY_KEY);
    window.dispatchEvent(new Event('studyHistoryUpdated'));
  } catch {
    /* ignore storage errors */
  }
}

export function getResumePosition(courseId: string, videoId: string): number {
  try {
    const raw = localStorage.getItem(`vg_pos_${courseId}_${videoId}`);
    const val = raw ? Number(raw) : 0;
    return Number.isFinite(val) && val > 5 ? val : 0;
  } catch {
    return 0;
  }
}

export function saveResumePosition(courseId: string, videoId: string, seconds: number): void {
  try {
    if (Number.isFinite(seconds) && seconds >= 0) {
      localStorage.setItem(`vg_pos_${courseId}_${videoId}`, String(Math.floor(seconds)));
    }
  } catch {
    /* ignore storage errors */
  }
}

export function showToast(text: string, tone: ToastTone = 'info'): void {
  window.dispatchEvent(
    new CustomEvent<ToastMessage>('gb:toast', {
      detail: {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        text,
        tone,
      },
    })
  );
}

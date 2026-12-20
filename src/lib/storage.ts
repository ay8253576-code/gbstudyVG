import {
  auth,
  deleteEnrolledBatchFromCloud,
  saveEnrolledBatchToCloud,
  saveWatchHistoryToCloud,
} from './firebase';
import type {BatchItem, HistoryItem, TestAttemptRecord, ThemeMode} from './types';

const ENROLLED_KEY = 'enrolledBatches';
const HISTORY_KEY = 'nt_watch_history_v1';
const TEST_ATTEMPTS_KEY = 'gb_test_attempts_v1';
const THEME_KEY = 'USER_THEME';

export function getEnrolledBatches(): BatchItem[] {
  try {
    const raw = JSON.parse(localStorage.getItem(ENROLLED_KEY) || '[]');
    if (!Array.isArray(raw)) return [];
    return raw.filter((b) => b && b.id);
  } catch {
    return [];
  }
}

export function isBatchEnrolled(batchId: string): boolean {
  return (
    localStorage.getItem(`enrolled_${batchId}`) === 'true' ||
    getEnrolledBatches().some((b) => String(b.id) === String(batchId))
  );
}

export function enrollBatch(batch: BatchItem, skipCloud = false): void {
  const id = String(batch.id);
  localStorage.setItem(`enrolled_${id}`, 'true');
  const current = getEnrolledBatches().filter((b) => String(b.id) !== id);
  const item: BatchItem = {
    id,
    name: batch.name,
    image: batch.image || '',
    price: batch.price ?? 0,
    end_date: batch.end_date ?? null,
    is_trending: batch.is_trending,
  };
  current.unshift(item);
  localStorage.setItem(ENROLLED_KEY, JSON.stringify(current));
  window.dispatchEvent(new Event('batchesUpdated'));

  if (!skipCloud && auth.currentUser?.uid && auth.currentUser.emailVerified) {
    void saveEnrolledBatchToCloud(auth.currentUser.uid, item).catch(() => {});
  }
}

export function unenrollBatch(batchId: string): void {
  const id = String(batchId);
  localStorage.removeItem(`enrolled_${id}`);
  const next = getEnrolledBatches().filter((b) => String(b.id) !== id);
  localStorage.setItem(ENROLLED_KEY, JSON.stringify(next));
  window.dispatchEvent(new Event('batchesUpdated'));

  if (auth.currentUser?.uid && auth.currentUser.emailVerified) {
    void deleteEnrolledBatchFromCloud(auth.currentUser.uid, id).catch(() => {});
  }
}

export function getWatchHistory(): HistoryItem[] {
  try {
    const raw = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

export function recordWatchHistory(entry: Omit<HistoryItem, 'watchedAt'>): void {
  try {
    const current = getWatchHistory().filter((item) => item.id !== entry.id);
    const fullEntry: HistoryItem = {...entry, watchedAt: Date.now()};
    const updated: HistoryItem[] = [fullEntry, ...current].slice(0, 100);
    localStorage.setItem(HISTORY_KEY, JSON.stringify(updated));
    window.dispatchEvent(new Event('historyUpdated'));

    if (auth.currentUser?.uid && auth.currentUser.emailVerified) {
      void saveWatchHistoryToCloud(auth.currentUser.uid, fullEntry).catch(() => {});
    }
  } catch {
    // ignore storage quota errors
  }
}

export function mergeWatchHistoryFromCloud(cloudItems: HistoryItem[]): void {
  try {
    const local = getWatchHistory();
    const map = new Map<string, HistoryItem>();
    for (const item of [...cloudItems, ...local]) {
      const prev = map.get(item.id);
      if (!prev || item.watchedAt > prev.watchedAt) {
        map.set(item.id, item);
      }
    }
    const merged = [...map.values()].sort((a, b) => b.watchedAt - a.watchedAt).slice(0, 100);
    localStorage.setItem(HISTORY_KEY, JSON.stringify(merged));
    window.dispatchEvent(new Event('historyUpdated'));
  } catch {
    // ignore
  }
}

export function clearWatchHistory(): void {
  localStorage.removeItem(HISTORY_KEY);
  window.dispatchEvent(new Event('historyUpdated'));
}

export function getSavedTheme(): ThemeMode {
  try {
    const val = localStorage.getItem(THEME_KEY);
    if (val === 'LIGHT' || val === 'DARK' || val === 'SYSTEM') {
      return val;
    }
  } catch {
    // ignore
  }
  return 'SYSTEM';
}

export function applyTheme(mode: ThemeMode): void {
  const root = document.documentElement;
  if (mode === 'DARK') {
    root.classList.add('dark');
  } else if (mode === 'LIGHT') {
    root.classList.remove('dark');
  } else {
    const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    root.classList.toggle('dark', prefersDark);
  }
  try {
    localStorage.setItem(THEME_KEY, mode);
  } catch {
    // ignore
  }
}

export function getTestAttempts(): Record<string, TestAttemptRecord> {
  try {
    const raw = JSON.parse(localStorage.getItem(TEST_ATTEMPTS_KEY) || '{}');
    return raw && typeof raw === 'object' ? (raw as Record<string, TestAttemptRecord>) : {};
  } catch {
    return {};
  }
}

export function getTestAttemptById(testId: string): TestAttemptRecord | null {
  const all = getTestAttempts();
  return all[testId] || null;
}

export function saveTestAttempt(attempt: TestAttemptRecord): void {
  try {
    const all = getTestAttempts();
    all[attempt.testId] = attempt;
    localStorage.setItem(TEST_ATTEMPTS_KEY, JSON.stringify(all));
    window.dispatchEvent(new Event('testAttemptsUpdated'));
  } catch {
    // ignore storage quota errors
  }
}

import {useEffect, useState} from 'react';
import {FileText, Play, Trash2} from 'lucide-react';
import {clearWatchHistory, getWatchHistory} from '../lib/storage';
import type {HistoryItem} from '../lib/types';
import {BRAND_ICON} from '../lib/vidyagramApi';

interface HistoryPageProps {
  onNavigate: (to: string) => void;
}

function formatDate(ts: number): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function formatDur(dur?: string | number): string {
  if (typeof dur === 'number' && Number.isFinite(dur) && dur > 0) {
    const mins = Math.max(1, Math.round(dur / 60));
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    if (h > 0 && m > 0) return `${h}h ${m}m`;
    if (h > 0) return `${h}h`;
    return `${m}m`;
  }
  return dur ? String(dur) : 'Lecture';
}

export function HistoryPage({onNavigate}: HistoryPageProps) {
  const [items, setItems] = useState<HistoryItem[]>(() => getWatchHistory());

  useEffect(() => {
    const sync = () => setItems(getWatchHistory());
    window.addEventListener('historyUpdated', sync);
    return () => window.removeEventListener('historyUpdated', sync);
  }, []);

  const resumeItem = (item: HistoryItem) => {
    if (item.type === 'lecture' && item.lectureId) {
      const qs = new URLSearchParams({
        batchId: item.batchId,
        subjectId: item.subjectId,
        chapterId: item.chapterId,
        videoId: item.lectureId,
        title: item.title,
      });
      if (item.videoToken) qs.set('token', item.videoToken);
      onNavigate(`/study/nexttoppers/player?${qs.toString()}`);
      return;
    }
    if (item.pdfUrl) {
      const qs = new URLSearchParams({
        url: item.pdfUrl,
        title: item.title,
      });
      onNavigate(`/pdf-viewer?${qs.toString()}`);
    }
  };

  const openChapter = (item: HistoryItem) => {
    onNavigate(
      `/study/nexttoppers/${encodeURIComponent(item.batchId)}?subject=${encodeURIComponent(
        item.subjectId
      )}&chapter=${encodeURIComponent(item.chapterId)}`
    );
  };

  return (
    <div className="container mx-auto px-4 py-6">
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-xl font-bold tracking-tight sm:text-2xl">Watch History</h1>
        {items.length > 0 && (
          <button
            type="button"
            onClick={() => clearWatchHistory()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Clear History
          </button>
        )}
      </div>

      {items.length === 0 ? (
        <div className="mt-8 rounded-xl border bg-background p-8 text-center text-sm text-muted-foreground divshadow">
          No lectures or notes opened yet. Start watching any class to see your history here.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {items.map((item) => {
            const dateLabel = formatDate(item.watchedAt);
            if (item.type === 'lecture') {
              return (
                <article
                  key={item.id}
                  className="overflow-hidden rounded-2xl border border-t-[6px] border-t-muted bg-background shadow-sm transition hover:shadow-md"
                >
                  <div className="p-4">
                    <div className="flex items-start gap-3">
                      <div className="relative h-[72px] w-[72px] shrink-0 lg:h-[58px] lg:w-[58px]">
                        <div className="h-full w-full overflow-hidden rounded-lg bg-muted">
                          <img
                            src={item.thumbnail || BRAND_ICON}
                            alt={item.title}
                            referrerPolicy="no-referrer"
                            onError={(e) => {
                              e.currentTarget.src = BRAND_ICON;
                            }}
                            className="h-full w-full object-cover"
                          />
                        </div>
                        <span className="absolute -bottom-1 -right-1 grid h-6 w-6 place-items-center rounded-full bg-red-500 text-white shadow-sm">
                          <Play className="h-3.5 w-3.5 fill-current" />
                        </span>
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="mb-1 flex items-center gap-2 text-xs text-muted-foreground">
                          <span>Lecture</span>
                          {dateLabel && <span>• {dateLabel}</span>}
                        </div>
                        <h3 className="line-clamp-1 text-sm font-semibold sm:line-clamp-2 sm:text-base">
                          {item.title}
                        </h3>
                        <p className="mt-1 text-xs text-muted-foreground">
                          {formatDur(item.duration)}
                        </p>
                      </div>
                    </div>

                    <div className="mt-4 grid grid-cols-2 gap-2 sm:max-w-md sm:pl-[70px]">
                      <button
                        type="button"
                        onClick={() => resumeItem(item)}
                        className="flex cursor-pointer items-center justify-center gap-2 rounded-md bg-muted px-4 py-2 text-sm font-medium transition hover:bg-[#7567ee] hover:text-white"
                      >
                        <Play className="h-4 w-4 fill-current" />
                        <span>Resume</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => openChapter(item)}
                        className="cursor-pointer rounded-md bg-muted px-4 py-2 text-sm font-medium transition hover:bg-muted/70"
                      >
                        Notes & more
                      </button>
                    </div>
                  </div>
                </article>
              );
            }

            const isDpp = item.type === 'dpp-pdf';
            return (
              <article
                key={item.id}
                className="rounded-2xl border bg-background p-3 shadow-sm transition hover:shadow-md"
              >
                <div className="flex items-center gap-3">
                  <div
                    className={`grid h-[72px] w-[72px] shrink-0 place-items-center rounded-xl ${
                      isDpp
                        ? 'bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300'
                        : 'bg-sky-100 text-sky-700 dark:bg-sky-500/20 dark:text-sky-300'
                    }`}
                  >
                    <FileText className="h-7 w-7" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="mb-1 flex items-center gap-2 text-xs uppercase text-muted-foreground">
                      <span>{isDpp ? 'DPP PDF' : 'Notes'}</span>
                      {dateLabel && <span>• {dateLabel}</span>}
                    </div>
                    <h3 className="truncate text-sm font-semibold sm:text-base">{item.title}</h3>
                    <button
                      type="button"
                      onClick={() => resumeItem(item)}
                      className="mt-2 cursor-pointer text-xs font-medium text-[#5a4bda] hover:underline dark:text-[#29ff94]"
                    >
                      Open PDF
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}

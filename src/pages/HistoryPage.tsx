import {useEffect, useState} from 'react';
import {ExternalLink, FileText, History, Play, Trash2} from 'lucide-react';
import {BRAND_ICON} from '../lib/constants';
import {clearStudyHistory, getStudyHistory} from '../lib/storage';
import type {StudyHistoryItem} from '../lib/storage';

interface HistoryPageProps {
  onOpenHistoryItem: (item: StudyHistoryItem) => void;
  onOpenCourse: (courseId: string, title?: string) => void;
}

function formatWatchedAt(ts: number): string {
  try {
    return new Date(ts).toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export function HistoryPage({onOpenHistoryItem, onOpenCourse}: HistoryPageProps) {
  const [items, setItems] = useState<StudyHistoryItem[]>(() => getStudyHistory());

  useEffect(() => {
    const sync = () => setItems(getStudyHistory());
    window.addEventListener('studyHistoryUpdated', sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener('studyHistoryUpdated', sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  return (
    <div className="container mx-auto px-4 py-6">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold sm:text-2xl">History</h1>
          <p className="text-sm text-muted-foreground">
            Resume your recently watched lectures and opened notes.
          </p>
        </div>

        {items.length > 0 && (
          <button
            type="button"
            onClick={() => {
              clearStudyHistory();
              setItems([]);
            }}
            className="inline-flex items-center gap-2 rounded-md border px-3 py-2 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground transition-colors cursor-pointer"
          >
            <Trash2 className="h-4 w-4" />
            Clear History
          </button>
        )}
      </div>

      {items.length === 0 ? (
        <div className="rounded-xl border bg-background p-10 text-center divshadow">
          <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-2xl bg-[#5a4bda]/10 text-[#5a4bda]">
            <History className="h-7 w-7" />
          </div>
          <h2 className="text-lg font-semibold">No Watch History Yet</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Lectures, notes, and DPPs you open will appear here automatically.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {items.map((item) => {
            const isNote = item.type === 'notes';
            const when = formatWatchedAt(item.watchedAt);
            return (
              <article
                key={item.id}
                className="overflow-hidden rounded-2xl border border-t-[6px] border-t-muted bg-background p-4 shadow-sm transition hover:shadow-md"
              >
                <div className="flex items-start gap-3">
                  <div className="relative h-[64px] w-[64px] shrink-0 overflow-hidden rounded-lg bg-muted/40">
                    <img
                      src={item.thumbnail || BRAND_ICON}
                      alt={item.title}
                      referrerPolicy="no-referrer"
                      onError={(e) => {
                        e.currentTarget.onerror = null;
                        e.currentTarget.src = BRAND_ICON;
                      }}
                      className="h-full w-full object-cover"
                    />
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="mb-1 flex items-center gap-2 text-xs text-muted-foreground">
                      <span>{isNote ? 'Notes / PDF' : 'Lecture'}</span>
                      {when && <span>• {when}</span>}
                    </div>
                    <h3 className="line-clamp-2 text-sm font-semibold sm:text-base">{item.title}</h3>
                    {item.batchTitle && (
                      <p className="mt-1 truncate text-xs text-muted-foreground">
                        {item.batchTitle}
                      </p>
                    )}
                  </div>
                </div>

                <div className="mt-4 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => onOpenHistoryItem(item)}
                    className={`inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-2 text-xs font-medium text-white transition-colors cursor-pointer ${
                      isNote
                        ? 'bg-[#5a4bda] hover:bg-[#7567ee]'
                        : 'bg-green-400 hover:bg-green-600'
                    }`}
                  >
                    {isNote ? <FileText className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                    {isNote ? 'Open PDF' : 'Resume'}
                  </button>

                  <button
                    type="button"
                    onClick={() => onOpenCourse(item.courseId, item.batchTitle)}
                    className="inline-flex items-center justify-center gap-1.5 rounded-md border bg-background px-3 py-2 text-xs font-medium hover:bg-accent transition-colors cursor-pointer"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    Open Batch
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}

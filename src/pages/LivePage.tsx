import {useCallback, useEffect, useMemo, useState} from 'react';
import {
  ClipboardList,
  Clock,
  Eye,
  Play,
  Radio,
  RefreshCw,
  Search,
  User,
} from 'lucide-react';
import {recordWatchHistory} from '../lib/storage';
import type {LiveClassItem} from '../lib/types';
import {BRAND_ICON, fetchLiveClasses} from '../lib/vidyagramApi';

interface LivePageProps {
  onNavigate: (to: string) => void;
}

function formatLiveTime(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'});
}

export function LivePage({onNavigate}: LivePageProps) {
  const [classes, setClasses] = useState<LiveClassItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'live' | 'ended'>('all');

  const load = useCallback(async (force = false) => {
    if (force) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const list = await fetchLiveClasses(undefined, force);
      setClasses(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load live classes.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load(false);
    const interval = window.setInterval(() => {
      void load(true);
    }, 60_000);
    return () => window.clearInterval(interval);
  }, [load]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return classes.filter((item) => {
      if (statusFilter === 'live' && item.streamStatus !== 'live') return false;
      if (statusFilter === 'ended' && item.streamStatus === 'live') return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.batchName.toLowerCase().includes(q) ||
        (item.teacherName || '').toLowerCase().includes(q) ||
        item.subjectName.toLowerCase().includes(q) ||
        item.chapterName.toLowerCase().includes(q)
      );
    });
  }, [classes, search, statusFilter]);

  const liveNow = useMemo(() => filtered.filter((c) => c.streamStatus === 'live'), [filtered]);
  const otherSessions = useMemo(() => filtered.filter((c) => c.streamStatus !== 'live'), [filtered]);

  const openLiveClass = (item: LiveClassItem) => {
    recordWatchHistory({
      id: `lecture:${item.batchId}:${item.classId}`,
      type: 'lecture',
      title: item.title,
      batchId: item.batchId,
      batchName: item.batchName,
      subjectId: item.subjectId,
      subjectName: item.subjectName,
      chapterId: item.chapterId,
      chapterName: item.chapterName,
      lectureId: item.classId,
      videoToken: item.videoToken,
      thumbnail: item.image || item.batchImage,
      duration: item.duration,
    });
    const qs = new URLSearchParams({
      batchId: item.batchId,
      subjectId: item.subjectId,
      chapterId: item.chapterId,
      videoId: item.classId,
      title: item.title,
    });
    if (item.videoToken) qs.set('token', item.videoToken);
    if (item.videoUrl) qs.set('url', item.videoUrl);
    if (item.streamStatus === 'live') qs.set('live', '1');
    onNavigate(`/study/nexttoppers/player?${qs.toString()}`);
  };

  const renderCard = (item: LiveClassItem) => {
    const isLive = item.streamStatus === 'live';
    const thumb = item.image || item.batchImage || BRAND_ICON;
    const isFallback = thumb === BRAND_ICON;
    const startLabel = formatLiveTime(item.startDate);

    return (
      <article
        key={`${item.batchId}:${item.classId}`}
        className="overflow-hidden rounded-xl border bg-background divshadow transition hover:shadow-md"
      >
        <div
          onClick={() => openLiveClass(item)}
          className={`relative aspect-video w-full cursor-pointer overflow-hidden ${
            isFallback ? 'bg-muted/50' : 'bg-black/5 dark:bg-white/5'
          }`}
        >
          <img
            src={thumb}
            alt={item.title}
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={(e) => {
              e.currentTarget.onerror = null;
              e.currentTarget.src = BRAND_ICON;
              e.currentTarget.className = 'h-full w-full object-contain p-4';
            }}
            className={`h-full w-full object-contain ${isFallback ? 'p-4' : 'p-0'}`}
          />

          <div className="absolute left-3 top-3 flex items-center gap-1.5">
            {isLive ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-red-600 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider text-white shadow">
                <span className="h-2 w-2 animate-ping rounded-full bg-white" />
                LIVE
              </span>
            ) : item.streamStatus === 'upcoming' ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-500 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider text-white shadow">
                UPCOMING
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full bg-black/70 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-white">
                RECORDED
              </span>
            )}
          </div>

          {typeof item.viewCount === 'number' && item.viewCount > 0 && (
            <div className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-md bg-black/70 px-2 py-0.5 text-[11px] font-medium text-white">
              <Eye className="h-3 w-3" />
              <span>{item.viewCount.toLocaleString()}</span>
            </div>
          )}

          <div className="absolute inset-0 grid place-items-center">
            <div className="grid h-12 w-12 place-items-center rounded-full bg-black/60 text-white backdrop-blur-sm">
              <Play className="h-6 w-6 fill-current" />
            </div>
          </div>
        </div>

        <div className="p-4">
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-medium text-[#5a4bda] dark:text-[#29ff94]">
            <span className="truncate">{item.subjectName}</span>
            {item.chapterName && (
              <>
                <span className="text-muted-foreground">•</span>
                <span className="truncate text-muted-foreground">{item.chapterName}</span>
              </>
            )}
          </div>

          <h3 className="mt-1.5 line-clamp-2 text-sm font-semibold text-foreground sm:text-base">
            {item.title}
          </h3>

          <p className="mt-1 line-clamp-1 text-xs text-muted-foreground">{item.batchName}</p>

          <div className="mt-2.5 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
            {item.teacherName && (
              <span className="inline-flex items-center gap-1">
                <User className="h-3.5 w-3.5" />
                <span>{item.teacherName}</span>
              </span>
            )}
            {startLabel && (
              <span className="inline-flex items-center gap-1">
                <Clock className="h-3.5 w-3.5" />
                <span>{startLabel}</span>
              </span>
            )}
          </div>

          <div className="mt-4 flex gap-2">
            <button
              type="button"
              onClick={() => openLiveClass(item)}
              className={`inline-flex h-10 flex-1 cursor-pointer items-center justify-center gap-2 rounded-md px-4 py-2 text-sm font-medium text-white transition-colors ${
                isLive
                  ? 'bg-red-600 hover:bg-red-700'
                  : 'bg-green-500 hover:bg-green-600'
              }`}
            >
              {isLive ? <Radio className="h-4 w-4" /> : <Play className="h-4 w-4 fill-current" />}
              <span>{isLive ? 'Join Live' : 'Watch Session'}</span>
            </button>

            <button
              type="button"
              onClick={() => onNavigate(`/study/nexttoppers/${encodeURIComponent(item.batchId)}`)}
              className="inline-flex h-10 cursor-pointer items-center justify-center rounded-md border px-3 text-xs font-medium text-foreground transition-colors hover:bg-accent"
            >
              Batch
            </button>
          </div>
        </div>
      </article>
    );
  };

  return (
    <div className="container mx-auto px-4 py-6">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-xl border bg-background p-4 divshadow sm:p-5">
        <div className="flex items-center gap-3">
          <div className="grid h-11 w-11 place-items-center rounded-xl bg-red-500/10 text-red-600 dark:text-red-400">
            <Radio className="h-6 w-6" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-lg font-bold text-foreground sm:text-xl">Live Classes</h1>
              {liveNow.length > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-red-600 px-2 py-0.5 text-[11px] font-bold text-white">
                  {liveNow.length} LIVE
                </span>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              Watch ongoing Vidyagram live lectures & today&apos;s live sessions
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border bg-muted/40 p-1">
            <button
              type="button"
              onClick={() => onNavigate('/live')}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-red-600 px-3 py-1.5 text-xs font-semibold text-white"
            >
              <Radio className="h-3.5 w-3.5" />
              Live
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/tests')}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold text-foreground hover:bg-background"
            >
              <ClipboardList className="h-3.5 w-3.5 text-[#5a4bda] dark:text-[#29ff94]" />
              Tests
            </button>
          </div>

          <button
            type="button"
            onClick={() => void load(true)}
            disabled={refreshing}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border bg-background px-3 py-2 text-xs font-medium hover:bg-accent disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>{refreshing ? 'Refreshing...' : 'Refresh'}</span>
          </button>
        </div>
      </div>

      <div className="mb-6 flex flex-wrap items-center gap-3">
        <div className="relative min-w-[220px] flex-1">
          <div className="pointer-events-none absolute inset-y-0 start-0 flex items-center ps-3">
            <Search className="h-4 w-4 text-muted-foreground" />
          </div>
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search live class, teacher, batch, or topic..."
            className="divshadow block w-full rounded-md border bg-foreground/5 py-2.5 pe-4 ps-10 text-sm outline-none"
          />
        </div>

        <div className="flex flex-wrap gap-2">
          {[
            {id: 'all' as const, label: `All (${classes.length})`},
            {id: 'live' as const, label: `Live Now (${classes.filter((c) => c.streamStatus === 'live').length})`},
            {id: 'ended' as const, label: `Today's Recorded (${classes.filter((c) => c.streamStatus !== 'live').length})`},
          ].map((pill) => (
            <button
              key={pill.id}
              type="button"
              onClick={() => setStatusFilter(pill.id)}
              className={`cursor-pointer rounded-md px-3 py-2 text-xs font-medium transition-colors ${
                statusFilter === pill.id
                  ? 'bg-[#5a4bda] text-white dark:bg-[#29ff94] dark:text-black'
                  : 'bg-muted text-muted-foreground hover:text-foreground'
              }`}
            >
              {pill.label}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-background p-4 text-sm divshadow">
          <span className="text-muted-foreground">{error}</span>
          <button
            type="button"
            onClick={() => void load(true)}
            className="inline-flex cursor-pointer items-center gap-2 rounded-md border px-3 py-1.5 text-xs font-medium hover:bg-accent"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Retry
          </button>
        </div>
      )}

      {loading && classes.length === 0 ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {Array.from({length: 6}).map((_, idx) => (
            <div key={idx} className="overflow-hidden rounded-xl border bg-background p-4 divshadow">
              <div className="skeleton-shimmer aspect-video w-full rounded-lg" />
              <div className="mt-4 space-y-2.5">
                <div className="skeleton-shimmer h-3 w-1/3 rounded" />
                <div className="skeleton-shimmer h-4 w-4/5 rounded" />
                <div className="skeleton-shimmer h-3 w-2/3 rounded" />
                <div className="skeleton-shimmer h-10 w-full rounded-md" />
              </div>
            </div>
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-xl border bg-muted/40 p-10 text-center text-sm text-muted-foreground">
          <Radio className="mx-auto mb-3 h-8 w-8 text-red-500" />
          <p className="font-medium text-foreground">No live sessions found right now</p>
          <p className="mt-1 text-xs">
            Try clearing your filter or refreshing to check newly started live lectures.
          </p>
        </div>
      ) : (
        <div className="space-y-8">
          {liveNow.length > 0 && (
            <section>
              <div className="mb-4 flex items-center gap-2">
                <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-red-600" />
                <h2 className="text-base font-bold text-foreground sm:text-lg">
                  Live Right Now ({liveNow.length})
                </h2>
              </div>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                {liveNow.map(renderCard)}
              </div>
            </section>
          )}

          {otherSessions.length > 0 && (
            <section>
              <h2 className="mb-4 text-base font-bold text-foreground sm:text-lg">
                Recent &amp; Today&apos;s Live Classes ({otherSessions.length})
              </h2>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                {otherSessions.map(renderCard)}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}

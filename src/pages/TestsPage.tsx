import {useCallback, useEffect, useMemo, useState} from 'react';
import {
  Award,
  CheckCircle2,
  ClipboardList,
  Clock,
  HelpCircle,
  Play,
  Radio,
  RefreshCw,
  Search,
} from 'lucide-react';
import {getTestAttempts} from '../lib/storage';
import type {TestAttemptRecord, TestItem} from '../lib/types';
import {fetchTests} from '../lib/vidyagramApi';

interface TestsPageProps {
  onNavigate: (to: string) => void;
}

const PAGE_SIZE = 30;

export function TestsPage({onNavigate}: TestsPageProps) {
  const [tests, setTests] = useState<TestItem[]>([]);
  const [attempts, setAttempts] = useState<Record<string, TestAttemptRecord>>(() => getTestAttempts());
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'attempted' | 'free'>('all');
  const [selectedBatchId, setSelectedBatchId] = useState<string>('all');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  const load = useCallback(async (force = false) => {
    if (force) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const list = await fetchTests(undefined, force);
      setTests(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load tests.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load(false);
    const onAttempts = () => setAttempts(getTestAttempts());
    window.addEventListener('testAttemptsUpdated', onAttempts);
    return () => window.removeEventListener('testAttemptsUpdated', onAttempts);
  }, [load]);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [search, filterMode, selectedBatchId]);

  const batchOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const t of tests) {
      if (t.batchId && t.batchName && !map.has(t.batchId)) {
        map.set(t.batchId, t.batchName);
      }
    }
    return [...map.entries()].map(([id, name]) => ({id, name}));
  }, [tests]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tests.filter((t) => {
      if (selectedBatchId !== 'all' && t.batchId !== selectedBatchId) return false;
      if (filterMode === 'attempted' && !attempts[t.testId]) return false;
      if (filterMode === 'free' && !t.isFree) return false;
      if (!q) return true;
      return (
        t.title.toLowerCase().includes(q) ||
        t.sectionName.toLowerCase().includes(q) ||
        t.batchName.toLowerCase().includes(q) ||
        (t.customTag || '').toLowerCase().includes(q)
      );
    });
  }, [tests, search, filterMode, selectedBatchId, attempts]);

  const shown = filtered.slice(0, visibleCount);
  const hasMore = filtered.length > shown.length;

  const openTest = (test: TestItem, mode: 'start' | 'result' = 'start') => {
    const qs = new URLSearchParams({
      title: test.title,
      batchId: test.batchId,
      batchName: test.batchName,
    });
    if (mode === 'result') qs.set('view', 'result');
    onNavigate(`/test/${encodeURIComponent(test.testId)}?${qs.toString()}`);
  };

  return (
    <div className="container mx-auto px-4 py-6">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-xl border bg-background p-4 divshadow sm:p-5">
        <div className="flex items-center gap-3">
          <div className="grid h-11 w-11 place-items-center rounded-xl bg-[#5a4bda]/10 text-[#5a4bda] dark:bg-[#29ff94]/10 dark:text-[#29ff94]">
            <ClipboardList className="h-6 w-6" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-lg font-bold text-foreground sm:text-xl">Tests &amp; Mock Series</h1>
              {tests.length > 0 && (
                <span className="rounded-full bg-[#5a4bda]/10 px-2.5 py-0.5 text-xs font-semibold text-[#5a4bda] dark:bg-[#29ff94]/15 dark:text-[#29ff94]">
                  {tests.length} Tests
                </span>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              Attempt real Vidyagram mock tests &amp; chapter quizzes with instant scores and solutions
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border bg-muted/40 p-1">
            <button
              type="button"
              onClick={() => onNavigate('/live')}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold text-foreground hover:bg-background"
            >
              <Radio className="h-3.5 w-3.5 text-red-500" />
              Live
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/tests')}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-[#5a4bda] px-3 py-1.5 text-xs font-semibold text-white dark:bg-[#29ff94] dark:text-black"
            >
              <ClipboardList className="h-3.5 w-3.5" />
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
            placeholder="Search test name, SSC CGL, section, or batch..."
            className="divshadow block w-full rounded-md border bg-foreground/5 py-2.5 pe-4 ps-10 text-sm outline-none"
          />
        </div>

        {batchOptions.length > 0 && (
          <select
            value={selectedBatchId}
            onChange={(e) => setSelectedBatchId(e.target.value)}
            className="max-w-[260px] rounded-md border bg-background px-3 py-2.5 text-xs font-medium text-foreground outline-none"
          >
            <option value="all">All Batches ({batchOptions.length})</option>
            {batchOptions.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        )}

        <div className="flex flex-wrap gap-2">
          {[
            {id: 'all' as const, label: 'All'},
            {id: 'free' as const, label: 'Free'},
            {id: 'attempted' as const, label: `Attempted (${Object.keys(attempts).length})`},
          ].map((pill) => (
            <button
              key={pill.id}
              type="button"
              onClick={() => setFilterMode(pill.id)}
              className={`cursor-pointer rounded-md px-3 py-2 text-xs font-medium transition-colors ${
                filterMode === pill.id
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

      {loading && tests.length === 0 ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {Array.from({length: 6}).map((_, idx) => (
            <div key={idx} className="rounded-xl border bg-background p-4 divshadow">
              <div className="skeleton-shimmer h-4 w-1/3 rounded" />
              <div className="skeleton-shimmer mt-3 h-5 w-4/5 rounded" />
              <div className="skeleton-shimmer mt-2 h-3 w-2/3 rounded" />
              <div className="mt-4 flex gap-2">
                <div className="skeleton-shimmer h-6 w-20 rounded" />
                <div className="skeleton-shimmer h-6 w-20 rounded" />
              </div>
              <div className="skeleton-shimmer mt-4 h-10 w-full rounded-md" />
            </div>
          ))}
        </div>
      ) : shown.length > 0 ? (
        <>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {shown.map((test) => {
              const attempt = attempts[test.testId];
              return (
                <article
                  key={`${test.batchId}:${test.testId}`}
                  className="flex flex-col justify-between rounded-xl border bg-background p-4 divshadow transition hover:shadow-md"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <span className="rounded bg-[#5a4bda]/10 px-2 py-0.5 text-[11px] font-semibold text-[#5a4bda] dark:bg-[#29ff94]/15 dark:text-[#29ff94]">
                        {test.sectionName || 'Test Series'}
                      </span>
                      {attempt ? (
                        <span className="inline-flex items-center gap-1 rounded bg-green-500/15 px-2 py-0.5 text-[11px] font-semibold text-green-600 dark:text-green-400">
                          <CheckCircle2 className="h-3 w-3" />
                          {attempt.score}/{attempt.maxScore}
                        </span>
                      ) : (
                        <span className="rounded bg-green-50 px-2 py-0.5 text-[11px] font-semibold text-green-600 dark:bg-green-500/15 dark:text-green-400">
                          FREE
                        </span>
                      )}
                    </div>

                    <h3 className="mt-2.5 line-clamp-2 text-sm font-bold text-foreground sm:text-base">
                      {test.title}
                    </h3>
                    <p className="mt-1 line-clamp-1 text-xs text-muted-foreground">{test.batchName}</p>

                    <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                      <span className="inline-flex items-center gap-1">
                        <HelpCircle className="h-3.5 w-3.5" />
                        <span>{test.totalQuestions || '--'} Qs</span>
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3.5 w-3.5" />
                        <span>{test.durationMinutes} min</span>
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Award className="h-3.5 w-3.5" />
                        <span>
                          {test.totalQuestions > 0
                            ? `${test.totalQuestions * test.marks} Marks`
                            : `${test.marks} Marks/Q`}
                        </span>
                      </span>
                    </div>
                  </div>

                  <div className="mt-4 flex gap-2">
                    <button
                      type="button"
                      onClick={() => openTest(test, 'start')}
                      className="inline-flex h-10 flex-1 cursor-pointer items-center justify-center gap-2 rounded-md bg-[#5a4bda] px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-[#4938c7] dark:bg-[#29ff94] dark:text-black dark:hover:bg-[#20e07e]"
                    >
                      <Play className="h-4 w-4 fill-current" />
                      <span>{attempt ? 'Re-attempt' : 'Start Test'}</span>
                    </button>

                    {attempt && (
                      <button
                        type="button"
                        onClick={() => openTest(test, 'result')}
                        className="inline-flex h-10 cursor-pointer items-center justify-center rounded-md border px-3 text-xs font-medium text-foreground transition-colors hover:bg-accent"
                      >
                        Result
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>

          {hasMore && (
            <div className="mt-8 flex justify-center">
              <button
                type="button"
                onClick={() => setVisibleCount((n) => n + PAGE_SIZE)}
                className="cursor-pointer rounded-md border bg-background px-6 py-2.5 text-sm font-medium divshadow transition-colors hover:bg-accent"
              >
                Load More ({filtered.length - shown.length} remaining)
              </button>
            </div>
          )}
        </>
      ) : (
        <div className="rounded-xl border bg-muted/40 p-10 text-center text-sm text-muted-foreground">
          <ClipboardList className="mx-auto mb-3 h-8 w-8 text-[#5a4bda] dark:text-[#29ff94]" />
          <p className="font-medium text-foreground">No tests matched your filter</p>
        </div>
      )}
    </div>
  );
}

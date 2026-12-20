import {useEffect, useMemo, useState} from 'react';
import {RefreshCw, Search} from 'lucide-react';
import {BatchCard} from '../components/BatchCard';
import {showToast} from '../components/Toast';
import {enrollBatch, isBatchEnrolled, unenrollBatch} from '../lib/storage';
import type {BatchItem} from '../lib/types';
import {fetchAllBatches} from '../lib/vidyagramApi';

interface BatchesPageProps {
  onOpenBatch: (batch: BatchItem) => void;
  onNavigate?: (to: string) => void;
}

const PAGE_SIZE = 24;

export function BatchesPage({onOpenBatch}: BatchesPageProps) {
  const [batches, setBatches] = useState<BatchItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [enrolledSet, setEnrolledSet] = useState<Set<string>>(() => new Set());
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  const syncEnrolled = (list: BatchItem[]) => {
    const next = new Set<string>();
    for (const item of list) {
      if (isBatchEnrolled(item.id)) next.add(item.id);
    }
    setEnrolledSet(next);
  };

  const loadBatches = async (force = false) => {
    setLoading(true);
    setError(null);
    try {
      const list = await fetchAllBatches(force);
      setBatches(list);
      syncEnrolled(list);
      if (list.length === 0) {
        setError('No batches returned right now. Please retry.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load batches.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadBatches(false);
  }, []);

  useEffect(() => {
    const onUpdated = () => syncEnrolled(batches);
    const onDonated = () => void loadBatches(true);
    window.addEventListener('batchesUpdated', onUpdated);
    window.addEventListener('donatedBatchesUpdated', onDonated);
    return () => {
      window.removeEventListener('batchesUpdated', onUpdated);
      window.removeEventListener('donatedBatchesUpdated', onDonated);
    };
  }, [batches]);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [search]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? batches.filter((b) => b.name.toLowerCase().includes(q)) : batches;
  }, [batches, search]);

  const shown = filtered.slice(0, visibleCount);
  const hasMore = filtered.length > shown.length;

  return (
    <div className="container mx-auto px-4 py-6">
      <form
        onSubmit={(e) => e.preventDefault()}
        className="divshadow mb-6 flex flex-wrap items-center gap-3 sm:gap-5"
      >
        <div className="relative w-full">
          <div className="pointer-events-none absolute inset-y-0 start-0 flex items-center ps-3">
            <Search strokeWidth={3} className="h-4 w-4 text-muted-foreground" />
          </div>
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="divshadow block w-full rounded-md border bg-foreground/10 p-4 ps-10 pr-24 text-sm outline-none focus:outline-none"
            placeholder="Search Your Batch"
          />
          <button
            type="submit"
            className="absolute bottom-2.5 end-2.5 cursor-pointer rounded-lg bg-green-400 px-4 py-2 text-sm font-medium text-white hover:bg-green-500 dark:bg-green-500 dark:hover:bg-green-600"
          >
            Search
          </button>
        </div>
      </form>

      {error && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-background p-4 text-sm divshadow">
          <span className="text-muted-foreground">{error}</span>
          <button
            type="button"
            onClick={() => void loadBatches(true)}
            className="inline-flex items-center gap-2 rounded-md border px-3 py-1.5 text-xs font-medium hover:bg-accent"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Retry
          </button>
        </div>
      )}

      {loading && batches.length === 0 ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {Array.from({length: 6}).map((_, idx) => (
            <article key={idx} className="overflow-hidden rounded-xl border bg-background p-4 divshadow">
              <div className="flex items-center justify-between gap-4">
                <div className="skeleton-shimmer h-5 w-3/5 rounded" />
                <div className="skeleton-shimmer h-6 w-12 rounded" />
              </div>
              <div className="skeleton-shimmer mt-4 aspect-video w-full rounded-lg" />
              <div className="mt-4 space-y-3">
                <div className="skeleton-shimmer h-4 w-2/5 rounded" />
                <div className="skeleton-shimmer h-4 w-4/5 rounded" />
                <div className="flex items-center justify-between gap-3">
                  <div className="skeleton-shimmer h-5 w-20 rounded" />
                  <div className="skeleton-shimmer h-5 w-28 rounded" />
                </div>
                <div className="flex gap-2 pt-1">
                  <div className="skeleton-shimmer h-10 flex-1 rounded-md" />
                  <div className="skeleton-shimmer h-10 flex-1 rounded-md" />
                </div>
              </div>
            </article>
          ))}
        </div>
      ) : shown.length > 0 ? (
        <>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {shown.map((batch) => (
              <BatchCard
                key={batch.id}
                batch={batch}
                enrolled={enrolledSet.has(batch.id)}
                onOpen={() => onOpenBatch(batch)}
                onEnroll={() => {
                  enrollBatch(batch);
                  showToast(`Enrolled in "${batch.name}".`, 'success');
                }}
                onUnenroll={() => {
                  unenrollBatch(batch.id);
                  showToast(`Unenrolled from "${batch.name}".`, 'info');
                }}
              />
            ))}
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
        <p className="py-10 text-center text-sm text-muted-foreground">No batches found.</p>
      )}
    </div>
  );
}

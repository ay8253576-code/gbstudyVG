import {useEffect, useState} from 'react';
import {Layers} from 'lucide-react';
import {BatchCard} from '../components/BatchCard';
import {getEnrolledBatches, showToast, unenrollBatch} from '../lib/storage';
import type {BatchItem} from '../lib/storage';

interface MyBatchesPageProps {
  onOpenCourse: (batch: BatchItem) => void;
  onExploreBatches: () => void;
}

export function MyBatchesPage({onOpenCourse, onExploreBatches}: MyBatchesPageProps) {
  const [enrolledBatches, setEnrolledBatches] = useState<BatchItem[]>(() => getEnrolledBatches());

  useEffect(() => {
    const sync = () => setEnrolledBatches(getEnrolledBatches());
    window.addEventListener('batchesUpdated', sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener('batchesUpdated', sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  return (
    <div className="container mx-auto px-4 py-6">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold sm:text-2xl">My Batches</h1>
          <p className="text-sm text-muted-foreground">Your enrolled batches for quick access.</p>
        </div>
      </div>

      {enrolledBatches.length > 0 ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {enrolledBatches.map((batch) => (
            <BatchCard
              key={batch.id}
              batch={batch}
              enrolled
              onOpen={() => onOpenCourse(batch)}
              onUnenroll={() => {
                unenrollBatch(batch.id);
                setEnrolledBatches(getEnrolledBatches());
                showToast(`You have been unenrolled from "${batch.title}".`, 'info');
              }}
            />
          ))}
        </div>
      ) : (
        <div className="rounded-xl border bg-background p-10 text-center divshadow">
          <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-2xl bg-[#5a4bda]/10 text-[#5a4bda]">
            <Layers className="h-7 w-7" />
          </div>
          <h2 className="text-lg font-semibold">No Enrolled Batches</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Enroll in any batch from the Batches page to access it here quickly.
          </p>
          <button
            type="button"
            onClick={onExploreBatches}
            className="mt-5 rounded-lg bg-green-400 px-5 py-2.5 text-sm font-medium text-white hover:bg-green-600 transition-colors cursor-pointer"
          >
            Explore Batches
          </button>
        </div>
      )}
    </div>
  );
}

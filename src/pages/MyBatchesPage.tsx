import {useEffect, useState} from 'react';
import {BatchCard} from '../components/BatchCard';
import {showToast} from '../components/Toast';
import {enrollBatch, getEnrolledBatches, unenrollBatch} from '../lib/storage';
import type {BatchItem} from '../lib/types';

interface MyBatchesPageProps {
  onOpenBatch: (batch: BatchItem) => void;
}

export function MyBatchesPage({onOpenBatch}: MyBatchesPageProps) {
  const [batches, setBatches] = useState<BatchItem[]>(() => getEnrolledBatches());

  useEffect(() => {
    const sync = () => setBatches(getEnrolledBatches());
    window.addEventListener('batchesUpdated', sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener('batchesUpdated', sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  return (
    <div className="container mx-auto px-4 py-6">
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-xl font-bold tracking-tight sm:text-2xl">My Batches</h1>
        <span className="rounded-md border bg-muted/50 px-2.5 py-1 text-xs font-medium text-muted-foreground">
          {batches.length} Enrolled
        </span>
      </div>

      {batches.length > 0 ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {batches.map((batch) => (
            <BatchCard
              key={batch.id}
              batch={batch}
              enrolled={true}
              onOpen={() => onOpenBatch(batch)}
              onEnroll={() => enrollBatch(batch)}
              onUnenroll={() => {
                unenrollBatch(batch.id);
                showToast(`You have been unenrolled from "${batch.name}".`, 'info');
              }}
            />
          ))}
        </div>
      ) : (
        <div className="mt-8 rounded-xl border bg-background p-8 text-center text-sm text-muted-foreground divshadow">
          You are not enrolled in any batches yet. Open All Batches and click Enroll Now to pin batches here.
        </div>
      )}
    </div>
  );
}

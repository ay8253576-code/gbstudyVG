import {BookmarkPlus, CalendarCheck2, GraduationCap, PinOff, UserCheck} from 'lucide-react';
import {BRAND_ICON, BRAND_NAME} from '../lib/constants';
import type {BatchItem} from '../lib/storage';

interface BatchCardProps {
  batch?: BatchItem;
  enrolled?: boolean;
  isPlaceholder?: boolean;
  onOpen?: () => void;
  onEnroll?: () => void;
  onUnenroll?: () => void;
}

export function BatchCard({
  batch,
  enrolled = false,
  isPlaceholder = false,
  onOpen,
  onEnroll,
  onUnenroll,
}: BatchCardProps) {
  if (isPlaceholder || !batch) {
    return (
      <article aria-hidden="true" className="overflow-hidden rounded-xl border bg-background p-4">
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
    );
  }

  return (
    <article className="flex flex-wrap overflow-hidden rounded-xl border bg-white transition-shadow hover:shadow-lg dark:border-gray-700 dark:bg-gray-900">
      <div className="relative flex w-full items-center justify-between gap-4 p-4 pb-0">
        <h3 className="line-clamp-2 text-lg font-bold">{batch.title}</h3>
        <span className="!m-0 shrink-0 rounded bg-yellow-400 px-2 py-1 text-xs font-medium text-black">
          {batch.isNew ? 'New' : 'Batch'}
        </span>
      </div>

      <div className="flex w-full flex-wrap justify-between p-4">
        <div
          onClick={onOpen}
          className="relative w-full overflow-hidden rounded-lg bg-muted/30 cursor-pointer"
        >
          <img
            src={batch.thumbnail || BRAND_ICON}
            alt={batch.title}
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={(e) => {
              e.currentTarget.onerror = null;
              e.currentTarget.src = BRAND_ICON;
            }}
            className="aspect-video w-full object-contain"
          />
          <div className="absolute bottom-2 left-2 z-10">
            <span className="rounded-md bg-pink-500/70 px-2 py-1 text-xs font-medium text-white ring-1 ring-pink-700/10 ring-inset dark:bg-green-500/80">
              {BRAND_NAME}
            </span>
          </div>
        </div>

        <div className="w-full space-y-3 pt-3">
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <UserCheck className="h-4 w-4 shrink-0" />
            <span className="text-xs font-semibold text-foreground">Free learning batch</span>
          </div>

          <div className="flex items-center gap-1 text-xs text-muted-foreground">
            <CalendarCheck2 className="h-4 w-4 shrink-0" />
            <span>Valid till </span>
            <span className="font-semibold text-foreground">Lifetime access</span>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-base font-bold text-green-600 sm:text-lg dark:text-green-400">
              ₹ FREE
            </span>
            <span className="rounded bg-green-50 px-2 py-1 text-xs text-green-600 dark:bg-green-500 dark:text-white">
              100% Free For Students
            </span>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={onOpen}
              className="inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium ring-offset-background transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 border border-input bg-background hover:bg-accent hover:text-accent-foreground h-10 px-4 py-2 min-w-[120px] flex-1 cursor-pointer"
            >
              <GraduationCap className="mr-1 h-4 w-4" />
              Study
            </button>

            {enrolled ? (
              <button
                type="button"
                onClick={onUnenroll}
                className="inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md font-medium ring-offset-background transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 h-10 px-4 py-2 min-w-[120px] flex-1 bg-red-600 text-xs text-white hover:bg-red-700 sm:text-sm cursor-pointer"
              >
                <PinOff className="mr-1 h-4 w-4" />
                Unenroll
              </button>
            ) : (
              <button
                type="button"
                onClick={onEnroll}
                className="inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md font-medium ring-offset-background transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 h-10 px-4 py-2 min-w-[120px] flex-1 bg-green-400 text-xs text-white hover:bg-green-600 dark:hover:text-white sm:text-sm cursor-pointer"
              >
                Enroll Now
                <BookmarkPlus className="ml-1 h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      </div>
    </article>
  );
}

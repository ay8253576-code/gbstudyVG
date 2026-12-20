import {CalendarCheck2, GraduationCap, Pin, PinOff, UserCheck} from 'lucide-react';
import {BRAND_ICON, BRAND_NAME} from '../lib/vidyagramApi';
import type {BatchItem} from '../lib/types';

interface BatchCardProps {
  batch: BatchItem;
  enrolled: boolean;
  onOpen: () => void;
  onEnroll: () => void;
  onUnenroll: () => void;
}

function formatValidTill(endDate?: string | number | null, validity?: string | number | null): string {
  if (validity && typeof validity === 'string' && validity.trim()) {
    return validity.trim();
  }
  if (!endDate) return 'Lifetime access';
  const n = Number(endDate);
  if (Number.isFinite(n) && n > 0) {
    const ms = n >= 1e12 ? n : n * 1000;
    return new Date(ms).toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  }
  return 'Lifetime access';
}

export function BatchCard({batch, enrolled, onOpen, onEnroll, onUnenroll}: BatchCardProps) {
  const thumb = batch.image || BRAND_ICON;

  return (
    <article className="flex flex-wrap overflow-hidden rounded-xl border bg-white transition-shadow hover:shadow-lg dark:border-gray-700 dark:bg-gray-900">
      <div className="relative flex w-full items-center justify-between gap-4 p-4 pb-0">
        <h3 className="line-clamp-2 text-lg font-bold text-foreground">{batch.name}</h3>
        <span
          className={`!m-0 shrink-0 rounded px-2 py-1 text-xs font-medium ${
            batch.is_donated
              ? 'bg-[#5a4bda] text-white'
              : batch.playability === 'playable'
                ? 'bg-green-500 text-white'
                : batch.playability === 'locked'
                  ? 'bg-muted text-muted-foreground'
                  : batch.playability === 'empty'
                    ? 'bg-amber-400/90 text-black'
                    : 'bg-yellow-400 text-black'
          }`}
        >
          {batch.is_donated
            ? 'Donated'
            : batch.playability === 'playable'
              ? 'Playable'
              : batch.playability === 'locked'
                ? 'Locked'
                : batch.playability === 'empty'
                  ? 'Empty'
                  : batch.is_trending === 'Trending'
                    ? 'New'
                    : 'Batch'}
        </span>
      </div>

      <div className="flex w-full flex-wrap justify-between p-4">
        <div
          onClick={onOpen}
          className="relative w-full cursor-pointer overflow-hidden rounded-lg bg-muted/30"
        >
          <img
            src={thumb}
            alt={batch.name}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={(e) => {
              const img = e.currentTarget;
              if (img.src !== window.location.origin + BRAND_ICON) {
                img.src = BRAND_ICON;
              }
            }}
            className="aspect-video w-full object-contain"
          />
          <div className="absolute bottom-2 left-2 z-10">
            <span className="rounded-md bg-pink-500/75 px-2 py-1 text-xs font-medium text-white ring-1 ring-inset ring-pink-700/10 dark:bg-green-500/80">
              {BRAND_NAME}
            </span>
          </div>
        </div>

        <div className="w-full space-y-3 pt-3">
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <UserCheck className="h-4 w-4" />
            <span className="text-xs font-semibold text-foreground">Free learning batch</span>
          </div>

          <div className="flex items-center gap-1 text-xs text-muted-foreground">
            <CalendarCheck2 className="h-4 w-4 shrink-0" />
            <span>Valid till</span>
            <span className="font-semibold text-foreground">
              {formatValidTill(batch.end_date, batch.validity)}
            </span>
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
              className="inline-flex h-10 min-w-[120px] flex-1 cursor-pointer items-center justify-center gap-2 rounded-md border border-input bg-background px-4 py-2 text-sm font-medium transition-colors hover:bg-accent hover:text-accent-foreground"
            >
              <GraduationCap className="h-4 w-4" />
              <span>Study</span>
            </button>

            {enrolled ? (
              <button
                type="button"
                onClick={onUnenroll}
                className="inline-flex h-10 min-w-[120px] flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-md bg-red-600 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-red-700 sm:text-sm"
              >
                <PinOff className="h-4 w-4" />
                <span>Unenroll</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onEnroll}
                className="inline-flex h-10 min-w-[120px] flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-md bg-green-400 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-green-600 sm:text-sm"
              >
                <span>Enroll Now</span>
                <Pin className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      </div>
    </article>
  );
}

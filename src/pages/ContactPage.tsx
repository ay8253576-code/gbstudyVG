import {BookOpen, Layers, Shield} from 'lucide-react';
import {BRAND_ICON, BRAND_NAME} from '../lib/vidyagramApi';

interface ContactPageProps {
  onNavigate: (to: string) => void;
}

export function ContactPage({onNavigate}: ContactPageProps) {
  return (
    <div className="container mx-auto px-4 py-6">
      <div className="mb-6 rounded-lg border bg-background p-4 divshadow sm:p-6">
        <div className="mb-3 flex items-center justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold sm:text-2xl">{BRAND_NAME}</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Your study companion for classes, notes, PDFs, and DPPs — designed to be fast, clean, and distraction-free.
            </p>
          </div>
          <img
            src={BRAND_ICON}
            alt={BRAND_NAME}
            className="h-12 w-12 shrink-0 rounded-md border object-cover"
          />
        </div>
        <div className="flex flex-wrap gap-2 text-xs">
          <span className="rounded-md border bg-background/60 px-2 py-1">Secure</span>
          <span className="rounded-md border bg-background/60 px-2 py-1">Reliable</span>
          <span className="rounded-md border bg-background/60 px-2 py-1">Responsive</span>
        </div>
      </div>

      <div className="mb-6 rounded-lg border bg-background p-4 divshadow sm:p-6">
        <div className="mb-3 flex items-center gap-2">
          <BookOpen className="h-4 w-4" />
          <h3 className="text-base font-medium">Resources & Quick Links</h3>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="cursor-pointer rounded-md px-3 py-2 text-sm font-medium hover:bg-accent"
          >
            Study Home
          </button>
          <button
            type="button"
            onClick={() => onNavigate('/study/nexttoppers')}
            className="cursor-pointer rounded-md px-3 py-2 text-sm font-medium hover:bg-accent"
          >
            All Batches
          </button>
          <button
            type="button"
            onClick={() => onNavigate('/study/mybatches')}
            className="cursor-pointer rounded-md px-3 py-2 text-sm font-medium hover:bg-accent"
          >
            My Batches
          </button>
          <button
            type="button"
            onClick={() => onNavigate('/history')}
            className="cursor-pointer rounded-md px-3 py-2 text-sm font-medium hover:bg-accent"
          >
            Watch History
          </button>
        </div>
      </div>

      <div className="rounded-lg border bg-background p-4 divshadow sm:p-6">
        <div className="mb-3 flex items-center gap-2">
          <Shield className="h-4 w-4" />
          <h3 className="text-base font-medium">Platform Info</h3>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 rounded-md border bg-green-500/10 px-2.5 py-1 text-green-600 dark:text-green-400">
            <Layers className="h-3.5 w-3.5" />
            Direct Study Access: Enabled
          </span>
          <span className="rounded-md border bg-background/60 px-2.5 py-1">{BRAND_NAME}</span>
        </div>
      </div>
    </div>
  );
}

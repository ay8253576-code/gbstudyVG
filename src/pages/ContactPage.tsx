import {CodeXml, ExternalLink, MessageCircle, Send, Shield} from 'lucide-react';
import {BRAND_ICON, BRAND_NAME, TELEGRAM_URL} from '../lib/constants';

export function ContactPage() {
  return (
    <div className="container mx-auto px-4 py-6 max-w-5xl">
      <div className="bg-background border rounded-lg p-4 sm:p-6 mb-6 divshadow">
        <div className="flex items-center justify-between gap-4 mb-4">
          <div>
            <h1 className="text-xl sm:text-2xl font-semibold">About {BRAND_NAME}</h1>
            <p className="text-sm text-muted-foreground mt-1">
              Your study companion for live classes, schedules, and resources — designed to be fast,
              clean, and distraction-free.
            </p>
          </div>
          <img
            src={BRAND_ICON}
            alt={BRAND_NAME}
            referrerPolicy="no-referrer"
            className="w-12 h-12 rounded-xl border object-cover shrink-0"
          />
        </div>
        <div className="flex flex-wrap gap-2 text-xs">
          <span className="px-2 py-1 rounded-md border bg-background/60">Secure</span>
          <span className="px-2 py-1 rounded-md border bg-background/60">Reliable</span>
          <span className="px-2 py-1 rounded-md border bg-background/60">Responsive</span>
        </div>
      </div>

      <div className="bg-background border rounded-lg p-4 sm:p-6 mb-6 divshadow">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="rounded-lg border p-4 bg-background/50">
            <div className="flex items-center gap-2 mb-2">
              <Send className="w-4 h-4 text-[#5a4bda]" />
              <h3 className="font-medium">Official Telegram Channel</h3>
            </div>
            <p className="text-sm text-muted-foreground mb-3">
              Get the latest updates and announcements.
            </p>
            <a
              href={TELEGRAM_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 transition-colors w-full md:w-auto"
            >
              Join Channel
            </a>
          </div>

          <div className="rounded-lg border p-4 bg-background/50">
            <div className="flex items-center gap-2 mb-2">
              <MessageCircle className="w-4 h-4 text-[#5a4bda]" />
              <h3 className="font-medium">Contact Owner</h3>
            </div>
            <p className="text-sm text-muted-foreground mb-3">
              For queries, collaborations, or support.
            </p>
            <a
              href={TELEGRAM_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-2 rounded-md bg-secondary px-4 py-2 text-sm font-medium text-secondary-foreground hover:bg-secondary/80 transition-colors w-full md:w-auto"
            >
              Message on Telegram
            </a>
          </div>
        </div>
      </div>

      <div className="bg-background border rounded-lg p-4 sm:p-6 mb-6 divshadow">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="rounded-lg border p-4 bg-background/50">
            <div className="flex items-center gap-2 mb-2">
              <CodeXml className="w-4 h-4 text-[#5a4bda]" />
              <h3 className="font-medium">Support &amp; Updates</h3>
            </div>
            <p className="text-sm text-muted-foreground mb-3">
              Batch request, stream issue, ya technical support ke liye direct Telegram par message
              karein.
            </p>
            <a
              href={TELEGRAM_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-2 rounded-md border bg-background px-4 py-2 text-sm font-medium hover:bg-accent transition-colors"
            >
              Telegram Community
            </a>
          </div>

          <div className="rounded-lg border p-4 bg-background/50">
            <div className="flex items-center gap-2 mb-2">
              <Shield className="w-4 h-4 text-[#5a4bda]" />
              <h3 className="font-medium">Platform Access</h3>
            </div>
            <p className="text-sm text-muted-foreground mb-3">
              All batches, recorded lectures, study notes, and DPPs stay synced directly.
            </p>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs px-2 py-1 rounded-md border bg-green-500/10 text-green-600 dark:text-green-400">
                All Batches &amp; Lectures: Active
              </span>
              <span className="text-xs px-2 py-1 rounded-md border bg-background/60">
                {BRAND_NAME}
              </span>
            </div>
          </div>
        </div>
      </div>

      <div className="bg-background border rounded-lg p-4 sm:p-6 divshadow">
        <div className="flex items-center gap-2 mb-3">
          <ExternalLink className="w-4 h-4 text-[#5a4bda]" />
          <h3 className="text-md font-medium">Quick Link</h3>
        </div>
        <a
          href={TELEGRAM_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="text-sm font-medium text-[#5a4bda] hover:underline dark:text-[#29ff94]"
        >
          {TELEGRAM_URL}
        </a>
      </div>
    </div>
  );
}

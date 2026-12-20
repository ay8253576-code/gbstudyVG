import {ArrowLeft, Download, ExternalLink} from 'lucide-react';
import {useEffect, useState} from 'react';

interface PdfViewerPageProps {
  query: URLSearchParams;
  onBack: () => void;
}

export function PdfViewerPage({query, onBack}: PdfViewerPageProps) {
  const url = query.get('url') || '';
  const title = query.get('title') || 'Notes PDF';
  const [blobUrl, setBlobUrl] = useState<string>('');
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');

  useEffect(() => {
    if (!url) {
      setStatus('error');
      return;
    }
    let cancelled = false;
    let createdUrl = '';
    setStatus('loading');

    (async () => {
      try {
        const res = await fetch(url, {cache: 'no-store'});
        if (!res.ok) throw new Error(`PDF ${res.status}`);
        const blob = await res.blob();
        if (cancelled) return;
        const pdfBlob =
          blob.type && blob.type.includes('pdf')
            ? blob
            : new Blob([blob], {type: 'application/pdf'});
        createdUrl = URL.createObjectURL(pdfBlob);
        setBlobUrl(createdUrl);
        setStatus('ready');
      } catch {
        if (!cancelled) setStatus('error');
      }
    })();

    return () => {
      cancelled = true;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [url]);

  return (
    <div className="flex h-[100dvh] w-full flex-col bg-[#0B0B0B] text-white">
      <header className="flex items-center gap-2 border-b border-white/10 bg-[#111] px-3 py-2.5">
        <button
          type="button"
          onClick={onBack}
          className="grid h-9 w-9 shrink-0 cursor-pointer place-items-center rounded-lg bg-[#1c1c1c] ring-1 ring-white/10 hover:ring-[#5a4bda]"
          aria-label="Back"
        >
          <ArrowLeft className="h-5 w-5" />
        </button>

        <h1 className="min-w-0 flex-1 truncate text-sm font-semibold">{title}</h1>

        {url && (
          <a
            href={blobUrl || url}
            download={`${title.replace(/[^a-z0-9_-]+/gi, '_')}.pdf`}
            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-[#5a4bda] px-3 text-xs font-medium text-white hover:bg-[#4c3ec7]"
          >
            <Download className="h-4 w-4" />
            <span>Download</span>
          </a>
        )}
      </header>

      <div className="relative flex-1">
        {status === 'loading' && (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-sm text-white/70">
            <div className="h-8 w-8 animate-spin rounded-full border-4 border-white/20 border-t-white" />
            <span>Loading PDF notes...</span>
          </div>
        )}

        {status === 'ready' && blobUrl && (
          <iframe src={blobUrl} title={title} className="h-full w-full border-0 bg-white" />
        )}

        {status === 'error' && (
          <div className="flex h-full flex-col items-center justify-center gap-4 px-5 text-center">
            <p className="text-sm text-white/75">
              Preview unavailable inside viewer. Download or open directly below.
            </p>
            {url && (
              <a
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 rounded-lg bg-white px-4 py-2 text-sm font-medium text-black"
              >
                <ExternalLink className="h-4 w-4" />
                Open PDF
              </a>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

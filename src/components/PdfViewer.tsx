import {useEffect, useRef, useState} from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {ArrowLeft, Minus, Plus} from 'lucide-react';
import {buildHlsProxyUrl} from '../lib/api';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface PdfViewerProps {
  pdfUrl: string;
  title: string;
  loadingSource?: boolean;
  errorSource?: string | null;
  onRetry?: () => void;
  onBack: () => void;
}

interface PdfPageCanvasProps {
  doc: pdfjsLib.PDFDocumentProxy;
  pageNumber: number;
  containerWidth: number;
  zoom: number;
  onVisible: (pageNumber: number) => void;
}

function PdfPageCanvas({
  doc,
  pageNumber,
  containerWidth,
  zoom,
  onVisible,
}: PdfPageCanvasProps) {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [inView, setInView] = useState(pageNumber <= 2);
  const [aspectRatio, setAspectRatio] = useState(1.414);

  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setInView(true);
            if (entry.intersectionRatio >= 0.25) {
              onVisible(pageNumber);
            }
          }
        }
      },
      {rootMargin: '400px 0px', threshold: [0, 0.25, 0.6]}
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [pageNumber, onVisible]);

  useEffect(() => {
    if (!inView || containerWidth <= 0) return;
    let cancelled = false;
    let renderTask: pdfjsLib.RenderTask | null = null;

    (async () => {
      try {
        const page = await doc.getPage(pageNumber);
        if (cancelled) return;

        const baseViewport = page.getViewport({scale: 1});
        setAspectRatio(baseViewport.height / Math.max(baseViewport.width, 1));

        const targetWidth = Math.max(240, containerWidth * zoom);
        const cssScale = targetWidth / Math.max(baseViewport.width, 1);
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const viewport = page.getViewport({scale: cssScale * dpr});

        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        canvas.style.width = `${Math.floor(viewport.width / dpr)}px`;
        canvas.style.height = `${Math.floor(viewport.height / dpr)}px`;

        renderTask = page.render({
          canvas,
          canvasContext: ctx,
          viewport,
        });
        await renderTask.promise;
      } catch (err) {
        if (!cancelled && err && typeof err === 'object' && 'name' in err) {
          const name = String((err as {name?: string}).name || '');
          if (name === 'RenderingCancelledException') return;
        }
      }
    })();

    return () => {
      cancelled = true;
      if (renderTask) {
        try {
          renderTask.cancel();
        } catch {
          /* ignore cancel errors */
        }
      }
    };
  }, [doc, pageNumber, containerWidth, zoom, inView]);

  const estimatedWidth = Math.max(240, Math.floor(containerWidth * zoom));

  return (
    <div
      ref={wrapperRef}
      style={{
        width: `${estimatedWidth}px`,
        minHeight: `${Math.floor(estimatedWidth * aspectRatio)}px`,
      }}
      className="mx-auto mb-4 overflow-hidden rounded-lg bg-white shadow-xl"
    >
      <canvas ref={canvasRef} className="block h-auto w-full bg-white" />
    </div>
  );
}

export function PdfViewer({
  pdfUrl,
  title,
  loadingSource = false,
  errorSource = null,
  onRetry,
  onBack,
}: PdfViewerProps) {
  const scrollAreaRef = useRef<HTMLDivElement | null>(null);
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [loadingPdf, setLoadingPdf] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [containerWidth, setContainerWidth] = useState(800);
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    const el = scrollAreaRef.current;
    if (!el) return;
    const updateWidth = () => {
      const w = Math.min(el.clientWidth - 24, 960);
      setContainerWidth(Math.max(260, w));
    };
    updateWidth();
    const ro = new ResizeObserver(updateWidth);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!pdfUrl) {
      setPdfDoc(null);
      setNumPages(0);
      return;
    }

    let cancelled = false;
    let activeTask: pdfjsLib.PDFDocumentLoadingTask | null = null;
    let loadedDoc: pdfjsLib.PDFDocumentProxy | null = null;

    setLoadingPdf(true);
    setPdfError(null);
    setCurrentPage(1);

    const proxiedUrl = buildHlsProxyUrl(pdfUrl);

    (async () => {
      try {
        activeTask = pdfjsLib.getDocument({
          url: proxiedUrl,
          withCredentials: false,
        });
        loadedDoc = await activeTask.promise;
        if (cancelled) {
          void activeTask.destroy().catch(() => {});
          return;
        }
        setPdfDoc(loadedDoc);
        setNumPages(loadedDoc.numPages);
      } catch (err) {
        if (cancelled) return;
        setPdfDoc(null);
        setNumPages(0);
        setPdfError(err instanceof Error ? err.message : 'Unable to load PDF.');
      } finally {
        if (!cancelled) setLoadingPdf(false);
      }
    })();

    return () => {
      cancelled = true;
      if (activeTask) {
        void activeTask.destroy().catch(() => {});
      }
    };
  }, [pdfUrl, reloadNonce]);

  const showLoader = loadingSource || loadingPdf;
  const activeError = errorSource || pdfError;

  return (
    <div className="flex h-[100dvh] w-full flex-col bg-black text-white">
      <header className="flex items-center justify-between gap-3 border-b border-white/10 bg-[#121318] px-3 py-3 sm:px-4">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            aria-label="Go back"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-white/10 hover:bg-white/20 transition-colors cursor-pointer"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <h1 className="truncate text-sm font-semibold sm:text-base">{title}</h1>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          {numPages > 0 && (
            <span className="px-1.5 text-xs font-medium text-[#b5bbc5] tabular-nums">
              {currentPage} / {numPages}
            </span>
          )}
          {numPages > 0 && (
            <>
              <button
                type="button"
                aria-label="Zoom out"
                onClick={() => setZoom((z) => Math.max(0.6, Number((z - 0.15).toFixed(2))))}
                className="grid h-8 w-8 place-items-center rounded-lg bg-white/10 hover:bg-white/20 transition-colors cursor-pointer"
              >
                <Minus className="h-4 w-4" />
              </button>
              <button
                type="button"
                aria-label="Zoom in"
                onClick={() => setZoom((z) => Math.min(2.4, Number((z + 0.15).toFixed(2))))}
                className="grid h-8 w-8 place-items-center rounded-lg bg-white/10 hover:bg-white/20 transition-colors cursor-pointer"
              >
                <Plus className="h-4 w-4" />
              </button>
            </>
          )}
        </div>
      </header>

      <div
        ref={scrollAreaRef}
        className="relative flex-1 overflow-auto bg-[#181b22] px-3 py-4"
      >
        {showLoader ? (
          <div className="grid h-full min-h-[240px] place-items-center">
            <div className="h-9 w-9 animate-spin rounded-full border-[5px] border-[#3f3f3f] border-r-[#777] border-t-[#dedede]" />
          </div>
        ) : activeError ? (
          <div className="grid h-full min-h-[240px] place-items-center p-6 text-center">
            <div className="space-y-3">
              <p className="text-sm text-white/80">{activeError}</p>
              <button
                type="button"
                onClick={() => {
                  if (errorSource && onRetry) onRetry();
                  else setReloadNonce((n) => n + 1);
                }}
                className="rounded-lg bg-green-500 px-4 py-2 text-sm font-medium text-white hover:bg-green-600 cursor-pointer"
              >
                Retry
              </button>
            </div>
          </div>
        ) : pdfDoc && numPages > 0 ? (
          <div className="pb-6">
            {Array.from({length: numPages}, (_, i) => (
              <PdfPageCanvas
                key={`${pdfUrl}-${i + 1}`}
                doc={pdfDoc}
                pageNumber={i + 1}
                containerWidth={containerWidth}
                zoom={zoom}
                onVisible={setCurrentPage}
              />
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}

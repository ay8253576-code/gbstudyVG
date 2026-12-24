import {useCallback, useEffect, useState} from 'react';
import {
  ChevronRight,
  Clock3,
  ExternalLink,
  FileText,
  FolderOpen,
  Play,
  Search,
} from 'lucide-react';
import {fetchFolderContent, formatBytes, formatDuration} from '../lib/api';
import type {ClassItem, FolderItem, PdfAttachment} from '../lib/api';
import {BRAND_ICON} from '../lib/constants';
import {addStudyHistory, showToast} from '../lib/storage';

type ContentTab = 'all' | 'folders' | 'classes' | 'pdfs';

interface CourseDetailPageProps {
  courseId: string;
  initialTitle?: string;
  onOpenVideo: (params: {
    courseId: string;
    classId: string;
    title: string;
    type: 'hls' | 'yt';
    url?: string;
    thumbnail?: string;
  }) => void;
  onOpenPdf: (params: {
    courseId: string;
    pdfId: string;
    classId?: string;
    title: string;
  }) => void;
}

export function CourseDetailPage({
  courseId,
  initialTitle,
  onOpenVideo,
  onOpenPdf,
}: CourseDetailPageProps) {
  const [courseTitle] = useState(initialTitle || 'Course Content');
  const [pathStack, setPathStack] = useState<string[]>([]);
  const [activeTab, setActiveTab] = useState<ContentTab>('all');
  const [search, setSearch] = useState('');
  const [folders, setFolders] = useState<FolderItem[]>([]);
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [pdfs, setPdfs] = useState<PdfAttachment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadFolder = useCallback(
    async (nextPath: string[]) => {
      setLoading(true);
      setError(null);
      try {
        const data = await fetchFolderContent(courseId, nextPath);
        setFolders(data.folders);
        setClasses(data.classes);
        setPdfs(data.pdfs);
        if (data.path.length > 0 && nextPath.length > 0) {
          setPathStack(data.path);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to load course content.';
        setError(msg);
        setFolders([]);
        setClasses([]);
        setPdfs([]);
        showToast(msg, 'error');
      } finally {
        setLoading(false);
      }
    },
    [courseId]
  );

  useEffect(() => {
    setPathStack([]);
    setActiveTab('all');
    setSearch('');
    void loadFolder([]);
  }, [courseId, loadFolder]);

  const handleOpenFolder = (name: string) => {
    const next = [...pathStack, name];
    setPathStack(next);
    setSearch('');
    setActiveTab('all');
    void loadFolder(next);
  };

  const handleCrumbClick = (idx: number) => {
    const next = idx < 0 ? [] : pathStack.slice(0, idx + 1);
    setPathStack(next);
    setSearch('');
    void loadFolder(next);
  };

  const handleWatchClass = (cls: ClassItem) => {
    const type: 'hls' | 'yt' = cls.isYoutube && cls.directUrl ? 'yt' : 'hls';
    addStudyHistory({
      id: `${cls.courseId || courseId}_${cls.id}`,
      courseId: cls.courseId || courseId,
      classId: cls.id,
      title: cls.title,
      type: type === 'yt' ? 'yt' : 'lecture',
      url: type === 'yt' ? cls.directUrl : undefined,
      thumbnail: cls.thumbnail || undefined,
      batchTitle: courseTitle,
    });
    onOpenVideo({
      courseId: cls.courseId || courseId,
      classId: cls.id,
      title: cls.title,
      type,
      url: type === 'yt' ? cls.directUrl : undefined,
      thumbnail: cls.thumbnail || undefined,
    });
  };

  const handleOpenNote = (pdf: PdfAttachment, parentClassId?: string) => {
    const classId = pdf.classId || parentClassId || '';
    addStudyHistory({
      id: `${courseId}_pdf_${pdf.id}`,
      courseId,
      classId,
      pdfId: pdf.id,
      title: pdf.title,
      type: 'notes',
      batchTitle: courseTitle,
    });
    onOpenPdf({
      courseId,
      pdfId: pdf.id,
      classId: classId || undefined,
      title: pdf.title,
    });
  };

  const query = search.trim().toLowerCase();
  const filteredFolders = query
    ? folders.filter((f) => f.name.toLowerCase().includes(query))
    : folders;
  const filteredClasses = query
    ? classes.filter(
        (c) =>
          c.title.toLowerCase().includes(query) ||
          c.teacherName.toLowerCase().includes(query) ||
          c.pdfs.some((p) => p.title.toLowerCase().includes(query))
      )
    : classes;
  const filteredPdfs = query
    ? pdfs.filter(
        (p) =>
          p.title.toLowerCase().includes(query) ||
          (p.teacherName || '').toLowerCase().includes(query)
      )
    : pdfs;

  const showFolders = (activeTab === 'all' || activeTab === 'folders') && filteredFolders.length > 0;
  const showClasses = (activeTab === 'all' || activeTab === 'classes') && filteredClasses.length > 0;
  const showPdfs = (activeTab === 'all' || activeTab === 'pdfs') && filteredPdfs.length > 0;

  const tabs: Array<{key: ContentTab; title: string}> = [
    {key: 'all', title: 'All Content'},
  ];

  return (
    <div className="min-w-0 w-full">
      <div className="bg-background border-b divshadow">
        <div className="bg-gradient-to-r from-[#5a4bda] via-[#6b5ce7] to-[#7567ee] dark:from-[#111827] dark:via-[#162033] dark:to-[#1e293b] px-4 py-6 sm:px-6">
          <div className="container mx-auto">
            {loading && !courseTitle ? (
              <div className="skeleton-shimmer h-8 w-64 max-w-full rounded bg-white/20" />
            ) : (
              <h1 className="p-1 text-xl font-bold text-white sm:text-2xl">{courseTitle}</h1>
            )}
          </div>
        </div>

        <div className="flex min-w-0 w-full items-center px-0 divshadow">
          <div className="container mx-auto flex min-w-0 max-w-full gap-5 overflow-x-auto px-4">
            {tabs.map((tab) => {
              const isActive = activeTab === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setActiveTab(tab.key)}
                  className={`w-auto whitespace-nowrap border-b-4 px-1 py-3 text-xs font-medium text-foreground transition-all cursor-pointer tabular-nums ${
                    isActive
                      ? 'rounded border-[#7567ee] text-[#5a4bda] dark:border-[#3dc280] dark:text-[#29ff94]'
                      : 'border-transparent hover:text-[#7567ee] dark:hover:text-[#29ff94]'
                  }`}
                >
                  {tab.title}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div className="container mx-auto min-w-0 max-w-full px-4 py-6">
        {pathStack.length > 0 && (
          <div className="mb-4 flex flex-wrap items-center gap-1.5 text-sm">
            <button
              type="button"
              onClick={() => handleCrumbClick(-1)}
              className="text-[#5a4bda] hover:underline dark:text-[#29ff94] cursor-pointer"
            >
              Root
            </button>
            {pathStack.map((seg, idx) => (
              <div key={`${seg}-${idx}`} className="flex items-center gap-1.5">
                <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />
                <button
                  type="button"
                  onClick={() => handleCrumbClick(idx)}
                  className={
                    idx === pathStack.length - 1
                      ? 'font-semibold text-foreground'
                      : 'text-[#5a4bda] hover:underline dark:text-[#29ff94] cursor-pointer'
                  }
                >
                  {seg}
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="relative mb-6 w-full">
          <div className="pointer-events-none absolute inset-y-0 start-0 flex items-center ps-3">
            <Search strokeWidth={2.5} className="h-4 w-4 text-muted-foreground" />
          </div>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search folders, lectures, PDFs, DPPs..."
            className="divshadow block w-full rounded-md border bg-foreground/5 p-3 ps-10 text-sm outline-none focus:ring-2 focus:ring-[#5a4bda]/30 dark:focus:ring-[#3dc280]/30"
          />
        </div>

        {loading ? (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {Array.from({length: 6}).map((_, idx) => (
              <div key={idx} className="rounded-xl border bg-background p-4">
                <div className="flex items-center gap-3">
                  <div className="skeleton-shimmer h-10 w-10 rounded-md shrink-0" />
                  <div className="flex-1 space-y-2">
                    <div className="skeleton-shimmer h-4 w-3/4 rounded" />
                    <div className="skeleton-shimmer h-3 w-1/2 rounded" />
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : error ? (
          <div className="rounded-xl border bg-background p-8 text-center divshadow">
            <p className="text-base font-semibold">Unable to Load Content</p>
            <p className="mt-1 text-sm text-muted-foreground">{error}</p>
            <button
              type="button"
              onClick={() => void loadFolder(pathStack)}
              className="mt-4 rounded-lg bg-green-500 px-4 py-2 text-sm font-medium text-white hover:bg-green-600 cursor-pointer"
            >
              Retry
            </button>
          </div>
        ) : (
          <div className="space-y-8">
            {showFolders && (
              <section>
                <h2 className="mb-3 text-sm font-semibold text-muted-foreground">
                  Folders ({filteredFolders.length})
                </h2>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
                  {filteredFolders.map((folder, idx) => {
                    const metaParts: string[] = [];
                    if (folder.folders) metaParts.push(`${folder.folders} Chapters`);
                    if (folder.videos) metaParts.push(`${folder.videos} Videos`);
                    if (folder.pdfs) metaParts.push(`${folder.pdfs} PDFs`);
                    const subtitle = metaParts.join(' • ') || 'Open folder';
                    return (
                      <div
                        key={`${folder.name}-${idx}`}
                        onClick={() => handleOpenFolder(folder.name)}
                        className="divshadow flex min-w-0 w-full cursor-pointer items-center gap-3 overflow-hidden rounded-lg border bg-background p-3 transition-shadow hover:shadow-md sm:p-4"
                      >
                        <div className="grid h-10 w-10 shrink-0 place-items-center rounded-md bg-[#7567ee]/10 text-[#5a4bda] dark:bg-[#3dc280]/10 dark:text-[#29ff94]">
                          {folder.thumbnail ? (
                            <img
                              src={folder.thumbnail}
                              alt={folder.name}
                              referrerPolicy="no-referrer"
                              onError={(e) => {
                                e.currentTarget.style.display = 'none';
                              }}
                              className="h-10 w-10 rounded-md object-contain"
                            />
                          ) : (
                            <FolderOpen className="h-5 w-5" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="block w-full truncate text-sm font-semibold text-foreground sm:text-base">
                            {folder.name}
                          </p>
                          <p className="text-xs text-muted-foreground tabular-nums">{subtitle}</p>
                        </div>
                        <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {showClasses && (
              <section>
                <h2 className="mb-3 text-sm font-semibold text-muted-foreground">
                  Lectures ({filteredClasses.length})
                </h2>
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                  {filteredClasses.map((cls, idx) => {
                    const dur = formatDuration(cls.duration);
                    const thumb = cls.thumbnail || BRAND_ICON;
                    const isFallback = !cls.thumbnail;
                    return (
                      <article
                        key={`${cls.id}-${idx}`}
                        className="overflow-hidden rounded-xl border bg-background divshadow transition hover:shadow-md flex flex-col"
                      >
                        <div
                          onClick={() => handleWatchClass(cls)}
                          className={`relative aspect-video w-full overflow-hidden cursor-pointer ${
                            isFallback ? 'bg-muted/50' : 'bg-black/5 dark:bg-black/30'
                          }`}
                        >
                          <img
                            src={thumb}
                            alt={cls.title}
                            loading="lazy"
                            referrerPolicy="no-referrer"
                            onError={(e) => {
                              e.currentTarget.onerror = null;
                              e.currentTarget.src = BRAND_ICON;
                            }}
                            className={`h-full w-full ${
                              isFallback ? 'object-contain p-4' : 'object-cover'
                            }`}
                          />
                          <div className="absolute inset-0 grid place-items-center bg-black/15">
                            <div className="grid h-12 w-12 place-items-center rounded-full bg-black/65 text-white backdrop-blur-sm transition-transform hover:scale-105">
                              <Play className="h-6 w-6 fill-current ml-0.5" />
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-1 flex-col p-4">
                          <h3 className="line-clamp-2 text-sm font-semibold sm:text-base">
                            {cls.title}
                          </h3>

                          {(dur || cls.teacherName || cls.isYoutube) && (
                            <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground tabular-nums">
                              {dur && (
                                <span className="inline-flex items-center gap-1">
                                  <Clock3 className="h-3.5 w-3.5" />
                                  {dur}
                                </span>
                              )}
                              {cls.teacherName && <span>{cls.teacherName}</span>}
                              {cls.isYoutube && <span>YouTube</span>}
                            </p>
                          )}

                          {cls.pdfs.length > 0 && (
                            <div className="mt-3 flex flex-wrap gap-1.5">
                              {cls.pdfs.map((pdf) => (
                                <button
                                  key={pdf.id}
                                  type="button"
                                  onClick={() => handleOpenNote(pdf, cls.id)}
                                  className="inline-flex items-center gap-1.5 rounded-md border bg-[#7567ee]/10 px-2.5 py-1 text-xs font-medium text-[#5a4bda] hover:bg-[#7567ee]/20 dark:bg-[#3dc280]/10 dark:text-[#29ff94] dark:hover:bg-[#3dc280]/20 transition-colors cursor-pointer"
                                >
                                  <FileText className="h-3 w-3 shrink-0" />
                                  <span className="max-w-[160px] truncate">{pdf.title}</span>
                                </button>
                              ))}
                            </div>
                          )}

                          <button
                            type="button"
                            onClick={() => handleWatchClass(cls)}
                            className="mt-auto pt-4 w-full"
                          >
                            <span className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-green-400 px-4 py-2 text-sm font-medium text-white hover:bg-green-600 transition-colors cursor-pointer">
                              <Play className="h-4 w-4" />
                              Watch
                            </span>
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            )}

            {showPdfs && (
              <section>
                <h2 className="mb-3 text-sm font-semibold text-muted-foreground">
                  Notes &amp; DPPs ({filteredPdfs.length})
                </h2>
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                  {filteredPdfs.map((pdf, idx) => {
                    const sizeText = formatBytes(pdf.sizeBytes);
                    return (
                      <article
                        key={`${pdf.id}-${idx}`}
                        className="group overflow-hidden rounded-xl border bg-background p-4 divshadow transition hover:-translate-y-0.5 hover:shadow-md"
                      >
                        <button
                          type="button"
                          onClick={() => handleOpenNote(pdf)}
                          className="flex w-full items-start gap-3 text-left cursor-pointer"
                        >
                          <div className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-[#7567ee]/10 text-[#5a4bda] dark:bg-[#3dc280]/10 dark:text-[#29ff94]">
                            <FileText className="h-6 w-6" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
                              {pdf.sourceLabel || 'Study Note'}
                            </p>
                            <h3 className="mt-1 line-clamp-2 text-sm font-semibold group-hover:text-[#5a4bda] dark:group-hover:text-[#29ff94] transition-colors sm:text-base">
                              {pdf.title}
                            </h3>
                            {(pdf.teacherName || sizeText) && (
                              <p className="mt-1 text-xs text-muted-foreground tabular-nums">
                                {[pdf.teacherName, sizeText].filter(Boolean).join(' • ')}
                              </p>
                            )}
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleOpenNote(pdf)}
                          className="mt-4 flex w-full items-center justify-between rounded-lg border bg-foreground/[0.03] px-3 py-2.5 text-sm font-medium transition hover:bg-foreground/[0.07] cursor-pointer"
                        >
                          <span>Open Notes</span>
                          <ExternalLink className="h-4 w-4 text-muted-foreground transition group-hover:translate-x-0.5" />
                        </button>
                      </article>
                    );
                  })}
                </div>
              </section>
            )}

            {!showFolders && !showClasses && !showPdfs && (
              <div className="rounded-xl border bg-background p-10 text-center divshadow">
                <p className="text-sm text-muted-foreground">
                  {query ? 'No matching folders, lectures, or PDFs found.' : 'No content available in this folder.'}
                </p>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

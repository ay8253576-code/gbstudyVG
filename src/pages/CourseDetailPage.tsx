import {useCallback, useEffect, useMemo, useState} from 'react';
import {
  Award,
  CheckCircle2,
  ChevronRight,
  ClipboardList,
  Clock,
  Eye,
  FileText,
  FolderOpen,
  HelpCircle,
  Play,
  Radio,
  RefreshCw,
  User,
} from 'lucide-react';
import {useAuth} from '../components/AuthContext';
import {showToast} from '../components/Toast';
import {getTestAttempts, recordWatchHistory} from '../lib/storage';
import type {
  BatchItem,
  ChapterItem,
  LectureItem,
  LiveClassItem,
  PdfAttachment,
  SubjectItem,
  TestAttemptRecord,
  TestItem,
} from '../lib/types';
import {
  BRAND_ICON,
  BRAND_NAME,
  fetchAllBatches,
  fetchChapters,
  fetchLectures,
  fetchLiveClasses,
  fetchSubjects,
  fetchTests,
  resolvePdfUrl,
} from '../lib/vidyagramApi';

interface CourseDetailPageProps {
  batchId: string;
  initialSubjectId?: string;
  initialChapterId?: string;
  onNavigate: (to: string) => void;
}

type DetailTab = 'content' | 'overview' | 'live' | 'tests';
type ContentFilter = 'all' | 'videos' | 'notes';

function formatDuration(dur?: string | number): string | null {
  if (dur == null || dur === '') return null;
  if (typeof dur === 'string' && /[a-z]/i.test(dur)) return dur;
  const sec = Number(dur);
  if (!Number.isFinite(sec) || sec <= 0) return null;
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return `${Math.round(sec)}s`;
}

export function CourseDetailPage({
  batchId,
  initialSubjectId,
  initialChapterId,
  onNavigate,
}: CourseDetailPageProps) {
  const {openLoginModal} = useAuth();
  const [batch, setBatch] = useState<BatchItem | null>(null);
  const [tab, setTab] = useState<DetailTab>('content');
  const [subjects, setSubjects] = useState<SubjectItem[]>([]);
  const [chapters, setChapters] = useState<ChapterItem[]>([]);
  const [lectures, setLectures] = useState<LectureItem[]>([]);
  const [selectedSubject, setSelectedSubject] = useState<SubjectItem | null>(null);
  const [selectedChapter, setSelectedChapter] = useState<ChapterItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<ContentFilter>('all');
  const [openingPdfId, setOpeningPdfId] = useState<string | null>(null);

  const [liveClasses, setLiveClasses] = useState<LiveClassItem[]>([]);
  const [liveLoading, setLiveLoading] = useState(false);
  const [batchTests, setBatchTests] = useState<TestItem[]>([]);
  const [testsLoading, setTestsLoading] = useState(false);
  const [testSectionFilter, setTestSectionFilter] = useState<string>('all');
  const [attempts, setAttempts] = useState<Record<string, TestAttemptRecord>>(() => getTestAttempts());

  const loadBatchLive = useCallback(async (force = false) => {
    setLiveLoading(true);
    try {
      const list = await fetchLiveClasses(batchId, force);
      setLiveClasses(list);
    } catch {
      // non-fatal
    } finally {
      setLiveLoading(false);
    }
  }, [batchId]);

  const loadBatchTests = useCallback(async (force = false) => {
    setTestsLoading(true);
    try {
      const list = await fetchTests(batchId, force);
      setBatchTests(list);
    } catch {
      // non-fatal
    } finally {
      setTestsLoading(false);
    }
  }, [batchId]);

  useEffect(() => {
    void loadBatchLive(false);
    void loadBatchTests(false);
    const onAttempts = () => setAttempts(getTestAttempts());
    window.addEventListener('testAttemptsUpdated', onAttempts);
    return () => window.removeEventListener('testAttemptsUpdated', onAttempts);
  }, [loadBatchLive, loadBatchTests]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const all = await fetchAllBatches(false);
        const found = all.find((b) => String(b.id) === String(batchId));
        if (!cancelled && found) setBatch(found);
      } catch {
        // non-fatal
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [batchId]);

  const loadSubjects = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await fetchSubjects(batchId);
      setSubjects(list);
      if (initialSubjectId) {
        const sub = list.find((s) => s.subject_id === initialSubjectId) || {
          subject_id: initialSubjectId,
          subject_name: 'Subject',
        };
        setSelectedSubject(sub);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load subjects.');
    } finally {
      setLoading(false);
    }
  }, [batchId, initialSubjectId]);

  useEffect(() => {
    setSelectedSubject(null);
    setSelectedChapter(null);
    setChapters([]);
    setLectures([]);
    setTab('content');
    void loadSubjects();
  }, [loadSubjects]);

  const openSubject = useCallback(
    async (sub: SubjectItem) => {
      setSelectedSubject(sub);
      setSelectedChapter(null);
      setLectures([]);
      setLoading(true);
      setError(null);
      try {
        const list = await fetchChapters(batchId, sub.subject_id);
        setChapters(list);
        if (initialChapterId) {
          const ch = list.find((c) => c.chapter_id === initialChapterId) || {
            chapter_id: initialChapterId,
            chapter_name: 'Chapter',
          };
          setSelectedChapter(ch);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load chapters.');
      } finally {
        setLoading(false);
      }
    },
    [batchId, initialChapterId]
  );

  const openChapter = useCallback(
    async (sub: SubjectItem, ch: ChapterItem) => {
      setSelectedSubject(sub);
      setSelectedChapter(ch);
      setFilter('all');
      setLoading(true);
      setError(null);
      try {
        const list = await fetchLectures(batchId, sub.subject_id, ch.chapter_id);
        setLectures(list);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load chapter content.');
      } finally {
        setLoading(false);
      }
    },
    [batchId]
  );

  useEffect(() => {
    if (selectedSubject && initialChapterId && !selectedChapter) {
      void openChapter(selectedSubject, {
        chapter_id: initialChapterId,
        chapter_name: 'Chapter',
      });
    } else if (selectedSubject && !initialChapterId && chapters.length === 0 && !loading) {
      // already handled via openSubject
    }
  }, [selectedSubject, initialChapterId, selectedChapter, chapters.length, loading, openChapter]);

  const handleOpenVideo = (lec: LectureItem) => {
    if (!selectedSubject || !selectedChapter) return;
    recordWatchHistory({
      id: `lecture:${batchId}:${lec.lecture_id}`,
      type: 'lecture',
      title: lec.lecture_title,
      batchId,
      batchName: batch?.name,
      subjectId: selectedSubject.subject_id,
      subjectName: selectedSubject.subject_name,
      chapterId: selectedChapter.chapter_id,
      chapterName: selectedChapter.chapter_name,
      lectureId: lec.lecture_id,
      videoToken: lec.video_token,
      thumbnail: lec.image || batch?.image,
      duration: lec.duration,
    });
    const qs = new URLSearchParams({
      batchId,
      subjectId: selectedSubject.subject_id,
      chapterId: selectedChapter.chapter_id,
      videoId: lec.lecture_id,
      title: lec.lecture_title,
    });
    if (lec.video_token) qs.set('token', lec.video_token);
    if (lec.video_url) qs.set('url', lec.video_url);
    if (lec.stream_status === 'live' || lec.is_blinking) qs.set('live', '1');
    onNavigate(`/study/nexttoppers/player?${qs.toString()}`);
  };

  const handleOpenPdf = async (lec: LectureItem, pdf: PdfAttachment) => {
    if (!selectedSubject || !selectedChapter || openingPdfId) return;
    setOpeningPdfId(pdf.pdf_id);
    try {
      const resolved = await resolvePdfUrl({
        batchId,
        subjectId: selectedSubject.subject_id,
        chapterId: selectedChapter.chapter_id,
        lectureId: lec.lecture_id,
        pdf,
      });
      if (!resolved) {
        showToast('PDF link is unavailable for this item.', 'error');
        return;
      }
      if (resolved.authRequired || !resolved.url) {
        showToast('Please sign in under Course Account to open these notes.', 'info');
        openLoginModal('vidyagram');
        return;
      }
      const isDpp = /dpp|practice|sheet/i.test(`${lec.lecture_title} ${pdf.pdf_title}`);
      recordWatchHistory({
        id: `pdf:${batchId}:${pdf.pdf_id}`,
        type: isDpp ? 'dpp-pdf' : 'notes-pdf',
        title: resolved.title || lec.lecture_title,
        batchId,
        batchName: batch?.name,
        subjectId: selectedSubject.subject_id,
        subjectName: selectedSubject.subject_name,
        chapterId: selectedChapter.chapter_id,
        chapterName: selectedChapter.chapter_name,
        lectureId: lec.lecture_id,
        pdfId: pdf.pdf_id,
        pdfUrl: resolved.url,
      });
      const qs = new URLSearchParams({
        url: resolved.url,
        title: resolved.title || lec.lecture_title,
      });
      onNavigate(`/pdf-viewer?${qs.toString()}`);
    } catch {
      showToast('Failed to open PDF.', 'error');
    } finally {
      setOpeningPdfId(null);
    }
  };

  const filteredLectures = useMemo(() => {
    if (filter === 'videos') return lectures.filter((l) => l.has_video);
    if (filter === 'notes') return lectures.filter((l) => !l.has_video || l.pdfs.length > 0);
    return lectures;
  }, [lectures, filter]);

  const level: 'subjects' | 'chapters' | 'lectures' = selectedChapter
    ? 'lectures'
    : selectedSubject
      ? 'chapters'
      : 'subjects';

  return (
    <div className="min-w-0 w-full max-w-full overflow-x-hidden px-3 py-5 sm:p-5">
      <div className="rounded-[20px_20px_0_0] border bg-background">
        <div className="overflow-hidden rounded-[20px_20px_0_0]">
          <div className="container mx-auto bg-[url('/assets/img/descriptionHeader.svg')] bg-cover bg-center bg-no-repeat px-4 py-6">
            {loading && !batch ? (
              <div className="skeleton-shimmer h-8 w-64 max-w-full rounded bg-white/20" />
            ) : (
              <h1 className="p-2 text-xl font-bold text-white sm:text-2xl">
                {batch?.name || `Batch ${batchId}`}
              </h1>
            )}
          </div>
        </div>

        <div className="flex min-w-0 w-full items-center px-0 divshadow">
          <div className="no-scrollbar mx-3 flex min-w-0 max-w-full gap-5 overflow-x-auto">
            {[
              {key: 'content' as const, label: '🎁 Content'},
              {key: 'overview' as const, label: '📝 Overview'},
              {
                key: 'live' as const,
                label: liveClasses.some((c) => c.streamStatus === 'live')
                  ? `🔴 Live (${liveClasses.filter((c) => c.streamStatus === 'live').length})`
                  : '🔴 Live',
              },
              {
                key: 'tests' as const,
                label: batchTests.length > 0 ? `📋 Tests (${batchTests.length})` : '📋 Tests',
              },
            ].map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => setTab(t.key)}
                className={`w-auto cursor-pointer whitespace-nowrap border-b-4 px-1 py-3 text-xs font-medium text-foreground transition-all ${
                  tab === t.key
                    ? 'rounded border-[#7567ee] text-[#5a4bda] dark:border-[#3dc280] dark:text-[#29ff94]'
                    : 'border-transparent hover:text-[#7567ee] dark:hover:text-[#29ff94]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="container mx-auto min-w-0 max-w-full px-0 py-6">
        {tab === 'content' && (
          <>
            {(selectedSubject || selectedChapter) && (
              <div className="mb-4 flex flex-wrap items-center gap-1.5 text-sm">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedSubject(null);
                    setSelectedChapter(null);
                    setChapters([]);
                    setLectures([]);
                  }}
                  className="cursor-pointer text-[#5a4bda] hover:underline dark:text-[#29ff94]"
                >
                  Content
                </button>
                {selectedSubject && (
                  <div className="flex items-center gap-1.5">
                    <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedChapter(null);
                        setLectures([]);
                        if (chapters.length === 0) void openSubject(selectedSubject);
                      }}
                      className={`cursor-pointer ${
                        selectedChapter
                          ? 'text-[#5a4bda] hover:underline dark:text-[#29ff94]'
                          : 'font-semibold text-foreground'
                      }`}
                    >
                      {selectedSubject.subject_name}
                    </button>
                  </div>
                )}
                {selectedChapter && (
                  <div className="flex items-center gap-1.5">
                    <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />
                    <span className="font-semibold text-foreground">
                      {selectedChapter.chapter_name}
                    </span>
                  </div>
                )}
              </div>
            )}

            {error && (
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-background p-4 text-sm divshadow">
                <span className="text-muted-foreground">{error}</span>
                <button
                  type="button"
                  onClick={() => {
                    if (selectedSubject && selectedChapter) {
                      void openChapter(selectedSubject, selectedChapter);
                    } else if (selectedSubject) {
                      void openSubject(selectedSubject);
                    } else {
                      void loadSubjects();
                    }
                  }}
                  className="inline-flex items-center gap-2 rounded-md border px-3 py-1.5 text-xs font-medium hover:bg-accent"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Retry
                </button>
              </div>
            )}

            {loading ? (
              <section className="rounded-xl border bg-background p-4 divshadow sm:p-6">
                <div className="skeleton-shimmer mb-4 h-6 w-32 rounded" />
                <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-6 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
                  {Array.from({length: 8}).map((_, idx) => (
                    <div
                      key={idx}
                      className="divshadow flex items-center gap-3 rounded-lg border bg-background p-4"
                    >
                      <div className="skeleton-shimmer h-10 w-10 shrink-0 rounded-md" />
                      <div className="min-w-0 flex-1 space-y-2">
                        <div className="skeleton-shimmer h-4 w-4/5 rounded" />
                        <div className="skeleton-shimmer h-3 w-2/5 rounded" />
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            ) : level === 'subjects' ? (
              subjects.length > 0 ? (
                <section className="rounded-xl border bg-background p-4 divshadow sm:p-6">
                  <h2 className="mb-4 text-lg font-semibold sm:text-xl">Subjects</h2>
                  <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-6 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
                    {subjects.map((sub) => (
                      <div
                        key={sub.subject_id}
                        onClick={() => void openSubject(sub)}
                        className="divshadow flex min-w-0 w-full cursor-pointer items-center gap-3 overflow-hidden rounded-lg border bg-background p-3 transition-shadow hover:shadow-md sm:p-4"
                      >
                        <img
                          src={sub.image || BRAND_ICON}
                          alt={sub.subject_name}
                          referrerPolicy="no-referrer"
                          onError={(e) => {
                            e.currentTarget.onerror = null;
                            e.currentTarget.src = BRAND_ICON;
                          }}
                          className="h-10 w-10 shrink-0 rounded-md object-contain"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="block w-full truncate text-sm font-semibold text-foreground sm:text-base md:text-lg">
                            {sub.subject_name}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {sub.chapter_count ? `${sub.chapter_count} Chapters` : 'View Chapters'}
                          </p>
                        </div>
                        <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                      </div>
                    ))}
                  </div>
                </section>
              ) : (
                <EmptyState message="No subjects found in this batch." />
              )
            ) : level === 'chapters' ? (
              chapters.length > 0 ? (
                <section className="rounded-xl border bg-background p-4 divshadow sm:p-6">
                  <h2 className="mb-4 text-lg font-semibold sm:text-xl">Chapters</h2>
                  <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-6 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
                    {chapters.map((ch) => (
                      <div
                        key={ch.chapter_id}
                        onClick={() => selectedSubject && void openChapter(selectedSubject, ch)}
                        className="divshadow flex min-w-0 w-full cursor-pointer items-center gap-3 overflow-hidden rounded-lg border bg-background p-3 transition-shadow hover:shadow-md sm:p-4"
                      >
                        <img
                          src={ch.image || BRAND_ICON}
                          alt={ch.chapter_name}
                          referrerPolicy="no-referrer"
                          onError={(e) => {
                            e.currentTarget.onerror = null;
                            e.currentTarget.src = BRAND_ICON;
                          }}
                          className="h-10 w-10 shrink-0 rounded-md object-contain"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="block w-full truncate text-sm font-semibold text-foreground sm:text-base md:text-lg">
                            {ch.chapter_name}
                          </p>
                          <p className="text-xs text-muted-foreground">Open content</p>
                        </div>
                        <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                      </div>
                    ))}
                  </div>
                </section>
              ) : (
                <EmptyState message="No chapters available in this subject." />
              )
            ) : (
              <section className="rounded-xl border bg-background p-4 divshadow sm:p-6">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                  <h2 className="text-lg font-semibold">Content</h2>
                  <div className="flex flex-wrap gap-2">
                    {[
                      {id: 'all' as const, label: `All (${lectures.length})`},
                      {
                        id: 'videos' as const,
                        label: `Lectures (${lectures.filter((l) => l.has_video).length})`,
                      },
                      {
                        id: 'notes' as const,
                        label: `Notes & PDFs (${
                          lectures.filter((l) => !l.has_video || l.pdfs.length > 0).length
                        })`,
                      },
                    ].map((pill) => (
                      <button
                        key={pill.id}
                        type="button"
                        onClick={() => setFilter(pill.id)}
                        className={`cursor-pointer rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                          filter === pill.id
                            ? 'bg-[#5a4bda] text-white dark:bg-[#29ff94] dark:text-black'
                            : 'bg-muted text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        {pill.label}
                      </button>
                    ))}
                  </div>
                </div>

                {filteredLectures.length === 0 ? (
                  <EmptyState message="No content available here." />
                ) : (
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                    {filteredLectures.map((lec) => {
                      const durationLabel = formatDuration(lec.duration);
                      if (lec.has_video && filter !== 'notes') {
                        const thumb = lec.image || batch?.image || BRAND_ICON;
                        const isFallback = thumb === BRAND_ICON;
                        return (
                          <article
                            key={lec.lecture_id}
                            className="overflow-hidden rounded-xl border bg-background divshadow transition hover:shadow-md"
                          >
                            <div
                              onClick={() => handleOpenVideo(lec)}
                              className={`relative aspect-video w-full cursor-pointer overflow-hidden ${
                                isFallback ? 'bg-muted/50' : 'bg-transparent'
                              }`}
                            >
                              <img
                                src={thumb}
                                alt={lec.lecture_title}
                                loading="lazy"
                                referrerPolicy="no-referrer"
                                onError={(e) => {
                                  e.currentTarget.onerror = null;
                                  e.currentTarget.src = BRAND_ICON;
                                  e.currentTarget.className = 'h-full w-full object-contain p-3';
                                }}
                                className={`h-full w-full object-contain ${isFallback ? 'p-3' : 'p-0'}`}
                              />
                              {(lec.stream_status === 'live' || lec.is_blinking) && (
                                <span className="absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-full bg-red-600 px-2.5 py-1 text-[11px] font-bold uppercase text-white shadow">
                                  <span className="h-2 w-2 animate-ping rounded-full bg-white" />
                                  LIVE
                                </span>
                              )}
                              <div className="absolute inset-0 grid place-items-center">
                                <div className="grid h-12 w-12 place-items-center rounded-full bg-black/65 text-white backdrop-blur-sm">
                                  <Play className="h-6 w-6 fill-current" />
                                </div>
                              </div>
                            </div>

                            <div className="p-4">
                              <h3 className="line-clamp-2 text-sm font-semibold sm:text-base">
                                {lec.lecture_title}
                              </h3>
                              {(durationLabel || lec.date_time) && (
                                <p className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground">
                                  <Clock className="h-3.5 w-3.5" />
                                  <span>{durationLabel || lec.date_time}</span>
                                </p>
                              )}

                              <div className="mt-4 flex flex-wrap gap-2">
                                <button
                                  type="button"
                                  onClick={() => handleOpenVideo(lec)}
                                  className="inline-flex h-10 flex-1 cursor-pointer items-center justify-center gap-2 rounded-md bg-green-400 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-green-600 dark:bg-green-500 dark:hover:bg-green-600"
                                >
                                  <Play className="h-4 w-4 fill-current" />
                                  <span>Watch Lecture</span>
                                </button>

                                {lec.pdfs.slice(0, 1).map((pdf) => (
                                  <button
                                    key={pdf.pdf_id}
                                    type="button"
                                    onClick={() => void handleOpenPdf(lec, pdf)}
                                    disabled={openingPdfId === pdf.pdf_id}
                                    className="inline-flex h-10 cursor-pointer items-center justify-center gap-1.5 rounded-md border border-input bg-background px-3 text-xs font-medium transition-colors hover:bg-accent disabled:opacity-60"
                                  >
                                    <FileText className="h-4 w-4 text-[#5a4bda] dark:text-[#29ff94]" />
                                    <span>{openingPdfId === pdf.pdf_id ? 'Opening...' : 'Notes'}</span>
                                  </button>
                                ))}
                              </div>
                            </div>
                          </article>
                        );
                      }

                      // Notes / PDF / DPP Card (also renders attached PDFs when filter === 'notes')
                      const pdfs = lec.pdfs.length
                        ? lec.pdfs
                        : [
                            {
                              pdf_id: lec.lecture_id,
                              pdf_title: lec.lecture_title,
                              pdf_url: '',
                              date: lec.date_time,
                            },
                          ];

                      return pdfs.map((pdf) => (
                        <article
                          key={`${lec.lecture_id}-${pdf.pdf_id}`}
                          className="flex flex-col justify-between rounded-xl border bg-background p-4 divshadow transition hover:shadow-md"
                        >
                          <div className="flex items-start gap-3">
                            <div className="grid h-12 w-12 shrink-0 place-items-center rounded-lg bg-[#5a4bda]/10 text-[#5a4bda] dark:bg-[#29ff94]/10 dark:text-[#29ff94]">
                              <FileText className="h-6 w-6" />
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
                                {/dpp|practice/i.test(`${lec.lecture_title} ${pdf.pdf_title}`)
                                  ? 'DPP / Practice'
                                  : 'Study Note'}
                              </p>
                              <h3 className="mt-1 line-clamp-2 text-sm font-semibold sm:text-base">
                                {pdf.pdf_title || lec.lecture_title}
                              </h3>
                              {lec.date_time && (
                                <p className="mt-1 text-xs text-muted-foreground">{lec.date_time}</p>
                              )}
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => void handleOpenPdf(lec, pdf)}
                            disabled={openingPdfId === pdf.pdf_id}
                            className="mt-4 flex w-full cursor-pointer items-center justify-between rounded-lg border bg-foreground/[0.03] px-3 py-2.5 text-sm font-medium transition hover:bg-foreground/[0.07] disabled:opacity-60"
                          >
                            <span>{openingPdfId === pdf.pdf_id ? 'Opening Notes...' : 'Open Notes'}</span>
                            <ChevronRight className="h-4 w-4 text-muted-foreground" />
                          </button>
                        </article>
                      ));
                    })}
                  </div>
                )}
              </section>
            )}
          </>
        )}

        {tab === 'overview' && (
          <div className="rounded-xl border bg-background p-4 text-sm leading-7 divshadow sm:p-6">
            <div className="flex flex-wrap items-center gap-4">
              <img
                src={batch?.image || BRAND_ICON}
                alt={batch?.name || BRAND_NAME}
                referrerPolicy="no-referrer"
                onError={(e) => {
                  e.currentTarget.src = BRAND_ICON;
                }}
                className="h-24 w-40 rounded-lg border object-contain bg-muted/30"
              />
              <div className="space-y-1.5">
                <h2 className="text-lg font-bold text-foreground">{batch?.name || `Batch ${batchId}`}</h2>
                <p className="text-xs text-muted-foreground">
                  Complete video lectures, chapter notes, PDFs, and DPPs available inside the Content tab.
                </p>
                <div className="flex flex-wrap gap-2 pt-1">
                  <span className="rounded bg-green-50 px-2 py-1 text-xs font-medium text-green-600 dark:bg-green-500/20 dark:text-green-400">
                    ₹ FREE
                  </span>
                  <span className="rounded bg-muted px-2 py-1 text-xs text-muted-foreground">
                    {subjects.length} Subjects Loaded
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}

        {tab === 'live' && (
          <section className="rounded-xl border bg-background p-4 divshadow sm:p-6">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Radio className="h-5 w-5 text-red-500" />
                <h2 className="text-lg font-semibold">Live &amp; Today&apos;s Sessions</h2>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onNavigate('/live')}
                  className="cursor-pointer rounded-md border px-3 py-1.5 text-xs font-medium hover:bg-accent"
                >
                  All Live Classes
                </button>
                <button
                  type="button"
                  onClick={() => void loadBatchLive(true)}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium hover:bg-accent"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${liveLoading ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
              </div>
            </div>

            {liveLoading && liveClasses.length === 0 ? (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                {Array.from({length: 3}).map((_, idx) => (
                  <div key={idx} className="rounded-xl border p-4">
                    <div className="skeleton-shimmer aspect-video w-full rounded-lg" />
                    <div className="skeleton-shimmer mt-3 h-4 w-4/5 rounded" />
                    <div className="skeleton-shimmer mt-2 h-9 w-full rounded-md" />
                  </div>
                ))}
              </div>
            ) : liveClasses.length === 0 ? (
              <div className="rounded-lg bg-muted/60 p-8 text-center text-sm text-muted-foreground">
                <Radio className="mx-auto mb-3 h-7 w-7 text-red-500" />
                <p className="font-medium text-foreground">No live class running in this batch right now.</p>
                <p className="mt-1 text-xs">
                  Recorded sessions are inside Content, or check ongoing live classes across all batches.
                </p>
                <button
                  type="button"
                  onClick={() => onNavigate('/live')}
                  className="mt-4 inline-flex cursor-pointer items-center gap-2 rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700"
                >
                  <Radio className="h-3.5 w-3.5" />
                  Browse All Live Classes
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                {liveClasses.map((item) => {
                  const isLiveNow = item.streamStatus === 'live';
                  const thumb = item.image || batch?.image || BRAND_ICON;
                  const isFallback = thumb === BRAND_ICON;
                  return (
                    <article
                      key={item.classId}
                      className="overflow-hidden rounded-xl border bg-background divshadow transition hover:shadow-md"
                    >
                      <div
                        onClick={() => {
                          recordWatchHistory({
                            id: `lecture:${batchId}:${item.classId}`,
                            type: 'lecture',
                            title: item.title,
                            batchId,
                            batchName: batch?.name,
                            subjectId: item.subjectId,
                            subjectName: item.subjectName,
                            chapterId: item.chapterId,
                            chapterName: item.chapterName,
                            lectureId: item.classId,
                            videoToken: item.videoToken,
                            thumbnail: item.image || batch?.image,
                            duration: item.duration,
                          });
                          const qs = new URLSearchParams({
                            batchId,
                            subjectId: item.subjectId,
                            chapterId: item.chapterId,
                            videoId: item.classId,
                            title: item.title,
                          });
                          if (item.videoToken) qs.set('token', item.videoToken);
                          if (item.videoUrl) qs.set('url', item.videoUrl);
                          if (isLiveNow) qs.set('live', '1');
                          onNavigate(`/study/nexttoppers/player?${qs.toString()}`);
                        }}
                        className={`relative aspect-video w-full cursor-pointer overflow-hidden ${
                          isFallback ? 'bg-muted/50' : 'bg-transparent'
                        }`}
                      >
                        <img
                          src={thumb}
                          alt={item.title}
                          loading="lazy"
                          referrerPolicy="no-referrer"
                          onError={(e) => {
                            e.currentTarget.onerror = null;
                            e.currentTarget.src = BRAND_ICON;
                          }}
                          className={`h-full w-full object-contain ${isFallback ? 'p-3' : 'p-0'}`}
                        />
                        <div className="absolute left-3 top-3">
                          {isLiveNow ? (
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-red-600 px-2.5 py-1 text-[11px] font-bold uppercase text-white shadow">
                              <span className="h-2 w-2 animate-ping rounded-full bg-white" />
                              LIVE
                            </span>
                          ) : (
                            <span className="rounded-full bg-black/70 px-2.5 py-1 text-[11px] font-semibold uppercase text-white">
                              {item.streamStatus === 'upcoming' ? 'UPCOMING' : 'RECORDED'}
                            </span>
                          )}
                        </div>
                        {typeof item.viewCount === 'number' && item.viewCount > 0 && (
                          <div className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-md bg-black/70 px-2 py-0.5 text-[11px] text-white">
                            <Eye className="h-3 w-3" />
                            <span>{item.viewCount.toLocaleString()}</span>
                          </div>
                        )}
                        <div className="absolute inset-0 grid place-items-center">
                          <div className="grid h-12 w-12 place-items-center rounded-full bg-black/65 text-white backdrop-blur-sm">
                            <Play className="h-6 w-6 fill-current" />
                          </div>
                        </div>
                      </div>

                      <div className="p-4">
                        <p className="text-[11px] font-medium text-[#5a4bda] dark:text-[#29ff94]">
                          {item.subjectName} • {item.chapterName}
                        </p>
                        <h3 className="mt-1 line-clamp-2 text-sm font-semibold sm:text-base">
                          {item.title}
                        </h3>
                        {item.teacherName && (
                          <p className="mt-1.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                            <User className="h-3.5 w-3.5" />
                            <span>{item.teacherName}</span>
                          </p>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            recordWatchHistory({
                              id: `lecture:${batchId}:${item.classId}`,
                              type: 'lecture',
                              title: item.title,
                              batchId,
                              batchName: batch?.name,
                              subjectId: item.subjectId,
                              subjectName: item.subjectName,
                              chapterId: item.chapterId,
                              chapterName: item.chapterName,
                              lectureId: item.classId,
                              videoToken: item.videoToken,
                              thumbnail: item.image || batch?.image,
                              duration: item.duration,
                            });
                            const qs = new URLSearchParams({
                              batchId,
                              subjectId: item.subjectId,
                              chapterId: item.chapterId,
                              videoId: item.classId,
                              title: item.title,
                            });
                            if (item.videoToken) qs.set('token', item.videoToken);
                            if (item.videoUrl) qs.set('url', item.videoUrl);
                            if (isLiveNow) qs.set('live', '1');
                            onNavigate(`/study/nexttoppers/player?${qs.toString()}`);
                          }}
                          className={`mt-4 inline-flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-md px-4 py-2 text-sm font-medium text-white ${
                            isLiveNow
                              ? 'bg-red-600 hover:bg-red-700'
                              : 'bg-green-500 hover:bg-green-600'
                          }`}
                        >
                          {isLiveNow ? <Radio className="h-4 w-4" /> : <Play className="h-4 w-4 fill-current" />}
                          <span>{isLiveNow ? 'Join Live Class' : 'Watch Session'}</span>
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {tab === 'tests' && (
          <section className="rounded-xl border bg-background p-4 divshadow sm:p-6">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <ClipboardList className="h-5 w-5 text-[#5a4bda] dark:text-[#29ff94]" />
                <h2 className="text-lg font-semibold">Batch Tests ({batchTests.length})</h2>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onNavigate('/tests')}
                  className="cursor-pointer rounded-md border px-3 py-1.5 text-xs font-medium hover:bg-accent"
                >
                  All Tests
                </button>
                <button
                  type="button"
                  onClick={() => void loadBatchTests(true)}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium hover:bg-accent"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${testsLoading ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
              </div>
            </div>

            {batchTests.length > 0 && (
              <div className="mb-4 flex flex-wrap gap-2">
                {['all', ...Array.from(new Set(batchTests.map((t) => t.sectionName).filter(Boolean)))].map(
                  (sec) => (
                    <button
                      key={sec}
                      type="button"
                      onClick={() => setTestSectionFilter(sec)}
                      className={`cursor-pointer rounded-md px-3 py-1.5 text-xs font-medium ${
                        testSectionFilter === sec
                          ? 'bg-[#5a4bda] text-white dark:bg-[#29ff94] dark:text-black'
                          : 'bg-muted text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {sec === 'all' ? `All (${batchTests.length})` : sec}
                    </button>
                  )
                )}
              </div>
            )}

            {testsLoading && batchTests.length === 0 ? (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                {Array.from({length: 3}).map((_, idx) => (
                  <div key={idx} className="rounded-xl border p-4">
                    <div className="skeleton-shimmer h-4 w-1/3 rounded" />
                    <div className="skeleton-shimmer mt-3 h-5 w-4/5 rounded" />
                    <div className="skeleton-shimmer mt-4 h-10 w-full rounded-md" />
                  </div>
                ))}
              </div>
            ) : batchTests.length === 0 ? (
              <div className="rounded-lg bg-muted/60 p-8 text-center text-sm text-muted-foreground">
                <ClipboardList className="mx-auto mb-3 h-7 w-7 text-[#5a4bda] dark:text-[#29ff94]" />
                <p className="font-medium text-foreground">No tests assigned to this batch yet.</p>
                <button
                  type="button"
                  onClick={() => onNavigate('/tests')}
                  className="mt-4 inline-flex cursor-pointer items-center gap-2 rounded-lg bg-[#5a4bda] px-4 py-2 text-xs font-semibold text-white dark:bg-[#29ff94] dark:text-black"
                >
                  <ClipboardList className="h-3.5 w-3.5" />
                  Browse All Vidyagram Tests
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                {batchTests
                  .filter((t) => testSectionFilter === 'all' || t.sectionName === testSectionFilter)
                  .map((test) => {
                    const attempt = attempts[test.testId];
                    return (
                      <article
                        key={test.testId}
                        className="flex flex-col justify-between rounded-xl border bg-background p-4 divshadow transition hover:shadow-md"
                      >
                        <div>
                          <div className="flex items-start justify-between gap-2">
                            <span className="rounded bg-[#5a4bda]/10 px-2 py-0.5 text-[11px] font-semibold text-[#5a4bda] dark:bg-[#29ff94]/15 dark:text-[#29ff94]">
                              {test.sectionName}
                            </span>
                            {attempt && (
                              <span className="inline-flex items-center gap-1 rounded bg-green-500/15 px-2 py-0.5 text-[11px] font-semibold text-green-600 dark:text-green-400">
                                <CheckCircle2 className="h-3 w-3" />
                                {attempt.score}/{attempt.maxScore}
                              </span>
                            )}
                          </div>
                          <h3 className="mt-2.5 line-clamp-2 text-sm font-bold sm:text-base">
                            {test.title}
                          </h3>
                          <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                            <span className="inline-flex items-center gap-1">
                              <HelpCircle className="h-3.5 w-3.5" />
                              <span>{test.totalQuestions || '--'} Qs</span>
                            </span>
                            <span className="inline-flex items-center gap-1">
                              <Clock className="h-3.5 w-3.5" />
                              <span>{test.durationMinutes} min</span>
                            </span>
                            <span className="inline-flex items-center gap-1">
                              <Award className="h-3.5 w-3.5" />
                              <span>
                                {test.totalQuestions > 0
                                  ? `${test.totalQuestions * test.marks} Marks`
                                  : `${test.marks} Marks/Q`}
                              </span>
                            </span>
                          </div>
                        </div>

                        <div className="mt-4 flex gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              const qs = new URLSearchParams({
                                title: test.title,
                                batchId,
                                batchName: batch?.name || test.batchName,
                              });
                              onNavigate(`/test/${encodeURIComponent(test.testId)}?${qs.toString()}`);
                            }}
                            className="inline-flex h-10 flex-1 cursor-pointer items-center justify-center gap-2 rounded-md bg-[#5a4bda] px-4 py-2 text-sm font-medium text-white hover:bg-[#4938c7] dark:bg-[#29ff94] dark:text-black"
                          >
                            <Play className="h-4 w-4 fill-current" />
                            <span>{attempt ? 'Re-attempt' : 'Start Test'}</span>
                          </button>

                          {attempt && (
                            <button
                              type="button"
                              onClick={() => {
                                const qs = new URLSearchParams({
                                  title: test.title,
                                  batchId,
                                  batchName: batch?.name || test.batchName,
                                  view: 'result',
                                });
                                onNavigate(`/test/${encodeURIComponent(test.testId)}?${qs.toString()}`);
                              }}
                              className="inline-flex h-10 cursor-pointer items-center justify-center rounded-md border px-3 text-xs font-medium hover:bg-accent"
                            >
                              Result
                            </button>
                          )}
                        </div>
                      </article>
                    );
                  })}
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
}

function EmptyState({message}: {message: string}) {
  return (
    <div className="rounded-lg bg-muted/60 p-8 text-center text-sm text-muted-foreground">
      <FolderOpen className="mx-auto mb-3 h-7 w-7" />
      {message}
    </div>
  );
}

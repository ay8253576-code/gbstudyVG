import {useCallback, useEffect, useMemo, useState} from 'react';
import {
  ArrowLeft,
  Award,
  Bookmark,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  Flag,
  HelpCircle,
  Languages,
  LayoutGrid,
  Play,
  RotateCcw,
  X,
  XCircle,
} from 'lucide-react';
import {getTestAttemptById, saveTestAttempt} from '../lib/storage';
import type {TestAttemptRecord, TestDetail, TestQuestion} from '../lib/types';
import {fetchTestDetail, sanitizeQuestionHtml} from '../lib/vidyagramApi';

interface TestPlayerPageProps {
  testId: string;
  query: URLSearchParams;
  onBack: () => void;
}

type LangMode = 'en' | 'hi' | 'both';
type ExamStage = 'instructions' | 'active' | 'result';
type ReviewFilter = 'all' | 'correct' | 'wrong' | 'unattempted';

function formatTimer(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export function TestPlayerPage({testId, query, onBack}: TestPlayerPageProps) {
  const fallbackTitle = query.get('title') || 'Mock Test';
  const batchId = query.get('batchId') || undefined;
  const batchName = query.get('batchName') || undefined;
  const openResultDirectly = query.get('view') === 'result';

  const [detail, setDetail] = useState<TestDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [stage, setStage] = useState<ExamStage>('instructions');
  const [lang, setLang] = useState<LangMode>('both');
  const [currentIdx, setCurrentIdx] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [marked, setMarked] = useState<Record<string, boolean>>({});
  const [visited, setVisited] = useState<Record<string, boolean>>({});
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [startedAt, setStartedAt] = useState(0);
  const [paletteOpen, setPaletteOpen] = useState(false);

  const [lastAttempt, setLastAttempt] = useState<TestAttemptRecord | null>(() =>
    getTestAttemptById(testId)
  );
  const [reviewFilter, setReviewFilter] = useState<ReviewFilter>('all');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(null);
      const data = await fetchTestDetail(testId);
      if (cancelled) return;
      if (!data) {
        setError('Questions for this test are unavailable right now.');
        setLoading(false);
        return;
      }
      setDetail(data);
      const saved = getTestAttemptById(testId);
      setLastAttempt(saved);
      if (openResultDirectly && saved) {
        setAnswers(saved.answers || {});
        setStage('result');
      } else {
        setStage('instructions');
      }
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [testId, openResultDirectly]);

  const submitExam = useCallback(() => {
    if (!detail) return;
    let score = 0;
    let maxScore = 0;
    let correctCount = 0;
    let wrongCount = 0;
    let unattemptedCount = 0;

    for (const q of detail.questions) {
      maxScore += q.marks;
      const chosen = answers[q.id];
      if (!chosen) {
        unattemptedCount += 1;
      } else if (String(chosen) === String(q.correctOption)) {
        correctCount += 1;
        score += q.marks;
      } else {
        wrongCount += 1;
        score -= q.negativeMarks;
      }
    }

    const record: TestAttemptRecord = {
      testId,
      title: detail.test.title || fallbackTitle,
      batchId,
      batchName,
      answers: {...answers},
      score: Number(score.toFixed(2)),
      maxScore: Number(maxScore.toFixed(2)),
      correctCount,
      wrongCount,
      unattemptedCount,
      timeTakenSec: startedAt > 0 ? Math.max(1, Math.round((Date.now() - startedAt) / 1000)) : 0,
      submittedAt: Date.now(),
    };
    saveTestAttempt(record);
    setLastAttempt(record);
    setStage('result');
    setPaletteOpen(false);
  }, [detail, answers, testId, fallbackTitle, batchId, batchName, startedAt]);

  useEffect(() => {
    if (stage !== 'active') return;
    if (secondsLeft <= 0) {
      submitExam();
      return;
    }
    const timer = window.setInterval(() => {
      setSecondsLeft((s) => s - 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [stage, secondsLeft, submitExam]);

  const startNewAttempt = () => {
    if (!detail) return;
    const firstQ = detail.questions[0];
    setAnswers({});
    setMarked({});
    setVisited(firstQ ? {[firstQ.id]: true} : {});
    setCurrentIdx(0);
    setSecondsLeft(Math.max(1, detail.test.durationMinutes || 30) * 60);
    setStartedAt(Date.now());
    setStage('active');
  };

  const questions = detail?.questions || [];
  const currentQuestion: TestQuestion | undefined = questions[currentIdx];

  const goToQuestion = (idx: number) => {
    if (idx < 0 || idx >= questions.length) return;
    setCurrentIdx(idx);
    const q = questions[idx];
    if (q) setVisited((v) => ({...v, [q.id]: true}));
  };

  const getQuestionHtml = (q: TestQuestion) => {
    if (lang === 'en') return sanitizeQuestionHtml(q.questionEn || q.questionHi);
    if (lang === 'hi') return sanitizeQuestionHtml(q.questionHi || q.questionEn);
    if (q.questionEn && q.questionHi && q.questionEn !== q.questionHi) {
      return `${sanitizeQuestionHtml(q.questionEn)}<hr class="my-3 border-border" />${sanitizeQuestionHtml(q.questionHi)}`;
    }
    return sanitizeQuestionHtml(q.questionEn || q.questionHi);
  };

  const getOptionHtml = (en: string, hi: string) => {
    if (lang === 'en') return sanitizeQuestionHtml(en || hi);
    if (lang === 'hi') return sanitizeQuestionHtml(hi || en);
    if (en && hi && en !== hi) {
      return `${sanitizeQuestionHtml(en)}<div class="mt-1 text-muted-foreground">${sanitizeQuestionHtml(hi)}</div>`;
    }
    return sanitizeQuestionHtml(en || hi);
  };

  const getSolutionHtml = (q: TestQuestion) => {
    const raw =
      lang === 'hi'
        ? q.solutionHi || q.solutionEn
        : lang === 'both' && q.solutionEn && q.solutionHi && q.solutionEn !== q.solutionHi
          ? `${q.solutionEn}<hr class="my-2 border-border" />${q.solutionHi}`
          : q.solutionEn || q.solutionHi;
    return sanitizeQuestionHtml(raw);
  };

  const answeredCount = useMemo(
    () => questions.filter((q) => Boolean(answers[q.id])).length,
    [questions, answers]
  );

  const reviewQuestions = useMemo(() => {
    return questions
      .map((q, index) => ({q, index}))
      .filter(({q}) => {
        const chosen = answers[q.id];
        if (reviewFilter === 'correct') return chosen && chosen === q.correctOption;
        if (reviewFilter === 'wrong') return chosen && chosen !== q.correctOption;
        if (reviewFilter === 'unattempted') return !chosen;
        return true;
      });
  }, [questions, answers, reviewFilter]);

  if (loading) {
    return (
      <div className="flex min-h-[100dvh] flex-col items-center justify-center bg-background p-6">
        <div className="skeleton-shimmer h-3 w-48 rounded-full" />
        <p className="mt-4 text-sm text-muted-foreground">Loading test questions...</p>
      </div>
    );
  }

  if (error || !detail) {
    return (
      <div className="flex min-h-[100dvh] flex-col items-center justify-center bg-background p-6 text-center">
        <HelpCircle className="mb-3 h-10 w-10 text-muted-foreground" />
        <h1 className="text-lg font-bold text-foreground">{fallbackTitle}</h1>
        <p className="mt-2 max-w-md text-sm text-muted-foreground">
          {error || 'Test questions could not be loaded.'}
        </p>
        <button
          type="button"
          onClick={onBack}
          className="mt-5 inline-flex cursor-pointer items-center gap-2 rounded-lg bg-[#5a4bda] px-4 py-2 text-sm font-medium text-white"
        >
          <ArrowLeft className="h-4 w-4" />
          Go Back
        </button>
      </div>
    );
  }

  if (stage === 'instructions') {
    const totalMaxMarks = questions.reduce((s, q) => s + q.marks, 0);
    return (
      <div className="min-h-[100dvh] bg-background text-foreground">
        <header className="sticky top-0 z-20 flex items-center justify-between border-b bg-background/90 px-4 py-3 backdrop-blur">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm font-medium hover:bg-accent"
          >
            <ArrowLeft className="h-5 w-5" />
            <span>Back</span>
          </button>
          <span className="max-w-[65%] truncate text-sm font-semibold">{detail.test.title}</span>
          <div className="w-16" />
        </header>

        <div className="mx-auto max-w-2xl px-4 py-8">
          <div className="rounded-2xl border bg-background p-6 divshadow">
            <span className="rounded bg-[#5a4bda]/10 px-2.5 py-1 text-xs font-semibold text-[#5a4bda] dark:bg-[#29ff94]/15 dark:text-[#29ff94]">
              CBT Online Test
            </span>
            <h1 className="mt-3 text-xl font-bold sm:text-2xl">{detail.test.title}</h1>
            {batchName && <p className="mt-1 text-xs text-muted-foreground">{batchName}</p>}

            <div className="mt-6 grid grid-cols-3 gap-3">
              <div className="rounded-xl border bg-muted/30 p-3 text-center">
                <p className="text-lg font-bold">{questions.length}</p>
                <p className="text-xs text-muted-foreground">Questions</p>
              </div>
              <div className="rounded-xl border bg-muted/30 p-3 text-center">
                <p className="text-lg font-bold">{detail.test.durationMinutes} min</p>
                <p className="text-xs text-muted-foreground">Duration</p>
              </div>
              <div className="rounded-xl border bg-muted/30 p-3 text-center">
                <p className="text-lg font-bold">{totalMaxMarks}</p>
                <p className="text-xs text-muted-foreground">Max Marks</p>
              </div>
            </div>

            <div className="mt-6 space-y-2 rounded-xl border bg-muted/20 p-4 text-xs leading-relaxed text-muted-foreground">
              <p className="font-semibold text-foreground">Exam Instructions</p>
              <p>• Each correct answer awards +{detail.test.positiveMarks} marks.</p>
              <p>
                • Negative marking applies as per question settings (
                {detail.test.negativeMarksPct > 0
                  ? `${detail.test.negativeMarksPct}% deduction`
                  : 'standard deduction'}
                ).
              </p>
              <p>• You can switch between English, Hindi, or Both languages anytime during the test.</p>
              <p>• Your score and full solutions appear immediately after submission.</p>
            </div>

            <div className="mt-5 flex items-center justify-between gap-3 rounded-xl border p-3">
              <div className="flex items-center gap-2 text-sm font-medium">
                <Languages className="h-4 w-4 text-[#5a4bda] dark:text-[#29ff94]" />
                <span>Question Language</span>
              </div>
              <div className="flex gap-1.5">
                {(['both', 'en', 'hi'] as const).map((l) => (
                  <button
                    key={l}
                    type="button"
                    onClick={() => setLang(l)}
                    className={`cursor-pointer rounded-md px-2.5 py-1 text-xs font-semibold ${
                      lang === l
                        ? 'bg-[#5a4bda] text-white dark:bg-[#29ff94] dark:text-black'
                        : 'bg-muted text-muted-foreground'
                    }`}
                  >
                    {l === 'both' ? 'Both' : l === 'en' ? 'English' : 'Hindi'}
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-6 flex flex-wrap gap-3">
              <button
                type="button"
                onClick={startNewAttempt}
                className="inline-flex h-11 flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#5a4bda] px-6 text-sm font-semibold text-white transition hover:bg-[#4938c7] dark:bg-[#29ff94] dark:text-black"
              >
                <Play className="h-4 w-4 fill-current" />
                <span>{lastAttempt ? 'Re-attempt Test' : 'Start Test Now'}</span>
              </button>

              {lastAttempt && (
                <button
                  type="button"
                  onClick={() => {
                    setAnswers(lastAttempt.answers || {});
                    setStage('result');
                  }}
                  className="inline-flex h-11 cursor-pointer items-center justify-center gap-2 rounded-xl border px-4 text-sm font-semibold hover:bg-accent"
                >
                  <Eye className="h-4 w-4" />
                  <span>View Last Result ({lastAttempt.score}/{lastAttempt.maxScore})</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (stage === 'result' && lastAttempt) {
    const accuracy =
      lastAttempt.correctCount + lastAttempt.wrongCount > 0
        ? Math.round(
            (lastAttempt.correctCount / (lastAttempt.correctCount + lastAttempt.wrongCount)) * 100
          )
        : 0;

    return (
      <div className="min-h-[100dvh] bg-background text-foreground">
        <header className="sticky top-0 z-20 flex items-center justify-between border-b bg-background/90 px-4 py-3 backdrop-blur">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm font-medium hover:bg-accent"
          >
            <ArrowLeft className="h-5 w-5" />
            <span>Back</span>
          </button>
          <span className="max-w-[55%] truncate text-sm font-semibold">{detail.test.title}</span>
          <button
            type="button"
            onClick={startNewAttempt}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-[#5a4bda] px-3 py-1.5 text-xs font-semibold text-white dark:bg-[#29ff94] dark:text-black"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Re-attempt</span>
          </button>
        </header>

        <div className="mx-auto max-w-4xl px-4 py-6">
          <div className="rounded-2xl border bg-background p-5 divshadow">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Test Scorecard
                </p>
                <h1 className="mt-1 text-xl font-bold">{detail.test.title}</h1>
              </div>
              <div className="flex items-center gap-2 rounded-xl bg-[#5a4bda]/10 px-4 py-2 text-[#5a4bda] dark:bg-[#29ff94]/15 dark:text-[#29ff94]">
                <Award className="h-5 w-5" />
                <span className="text-lg font-extrabold">
                  {lastAttempt.score} / {lastAttempt.maxScore}
                </span>
              </div>
            </div>

            <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-xl border bg-green-500/10 p-3 text-center">
                <p className="text-lg font-bold text-green-600 dark:text-green-400">
                  {lastAttempt.correctCount}
                </p>
                <p className="text-xs text-muted-foreground">Correct</p>
              </div>
              <div className="rounded-xl border bg-red-500/10 p-3 text-center">
                <p className="text-lg font-bold text-red-600 dark:text-red-400">
                  {lastAttempt.wrongCount}
                </p>
                <p className="text-xs text-muted-foreground">Incorrect</p>
              </div>
              <div className="rounded-xl border bg-muted/40 p-3 text-center">
                <p className="text-lg font-bold">{lastAttempt.unattemptedCount}</p>
                <p className="text-xs text-muted-foreground">Unattempted</p>
              </div>
              <div className="rounded-xl border bg-muted/40 p-3 text-center">
                <p className="text-lg font-bold">{accuracy}%</p>
                <p className="text-xs text-muted-foreground">Accuracy</p>
              </div>
            </div>

            <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    {id: 'all', label: `All (${questions.length})`},
                    {id: 'correct', label: `Correct (${lastAttempt.correctCount})`},
                    {id: 'wrong', label: `Wrong (${lastAttempt.wrongCount})`},
                    {id: 'unattempted', label: `Skipped (${lastAttempt.unattemptedCount})`},
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setReviewFilter(f.id)}
                    className={`cursor-pointer rounded-md px-3 py-1.5 text-xs font-medium ${
                      reviewFilter === f.id
                        ? 'bg-[#5a4bda] text-white dark:bg-[#29ff94] dark:text-black'
                        : 'bg-muted text-muted-foreground'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              <div className="flex gap-1.5">
                {(['both', 'en', 'hi'] as const).map((l) => (
                  <button
                    key={l}
                    type="button"
                    onClick={() => setLang(l)}
                    className={`cursor-pointer rounded-md px-2.5 py-1 text-xs font-semibold ${
                      lang === l
                        ? 'bg-foreground text-background'
                        : 'bg-muted text-muted-foreground'
                    }`}
                  >
                    {l.toUpperCase()}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="mt-6 space-y-4">
            {reviewQuestions.map(({q, index}) => {
              const chosen = answers[q.id];
              const isCorrect = chosen && chosen === q.correctOption;
              const solHtml = getSolutionHtml(q);
              return (
                <article key={q.id} className="rounded-xl border bg-background p-5 divshadow">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold text-muted-foreground">
                      Question {index + 1} • {q.sectionName}
                    </span>
                    {!chosen ? (
                      <span className="rounded bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
                        Unattempted
                      </span>
                    ) : isCorrect ? (
                      <span className="inline-flex items-center gap-1 rounded bg-green-500/15 px-2 py-0.5 text-xs font-semibold text-green-600 dark:text-green-400">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Correct (+{q.marks})
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded bg-red-500/15 px-2 py-0.5 text-xs font-semibold text-red-600 dark:text-red-400">
                        <XCircle className="h-3.5 w-3.5" />
                        Wrong (-{q.negativeMarks})
                      </span>
                    )}
                  </div>

                  <div
                    className="prose prose-sm max-w-none text-sm leading-relaxed text-foreground dark:prose-invert"
                    dangerouslySetInnerHTML={{__html: getQuestionHtml(q)}}
                  />

                  <div className="mt-4 space-y-2">
                    {q.options.map((opt) => {
                      const isRightOpt = opt.index === q.correctOption;
                      const isChosenOpt = opt.index === chosen;
                      return (
                        <div
                          key={opt.index}
                          className={`flex items-start gap-3 rounded-lg border p-3 text-sm ${
                            isRightOpt
                              ? 'border-green-500 bg-green-500/10'
                              : isChosenOpt
                                ? 'border-red-500 bg-red-500/10'
                                : 'bg-muted/20'
                          }`}
                        >
                          <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full border text-xs font-bold">
                            {String.fromCharCode(64 + Number(opt.index))}
                          </span>
                          <div
                            className="min-w-0 flex-1"
                            dangerouslySetInnerHTML={{__html: getOptionHtml(opt.en, opt.hi)}}
                          />
                        </div>
                      );
                    })}
                  </div>

                  {solHtml && (
                    <div className="mt-4 rounded-xl border bg-muted/30 p-4">
                      <p className="mb-1.5 text-xs font-bold uppercase tracking-wider text-[#5a4bda] dark:text-[#29ff94]">
                        Solution
                      </p>
                      <div
                        className="text-sm leading-relaxed text-foreground"
                        dangerouslySetInnerHTML={{__html: solHtml}}
                      />
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-[100dvh] flex-col bg-background text-foreground">
      <header className="sticky top-0 z-30 flex flex-wrap items-center justify-between gap-2 border-b bg-background/95 px-3 py-2.5 backdrop-blur sm:px-5">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={() => setStage('instructions')}
            className="grid h-9 w-9 shrink-0 cursor-pointer place-items-center rounded-lg hover:bg-accent"
            aria-label="Exit test"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <span className="max-w-[180px] truncate text-sm font-bold sm:max-w-xs">
            {detail.test.title}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex items-center gap-1.5 rounded-lg border bg-muted/40 px-2.5 py-1.5 text-xs font-bold tabular-nums">
            <Clock className="h-3.5 w-3.5 text-red-500" />
            <span>{formatTimer(secondsLeft)}</span>
          </div>

          <button
            type="button"
            onClick={() =>
              setLang((l) => (l === 'both' ? 'en' : l === 'en' ? 'hi' : 'both'))
            }
            className="cursor-pointer rounded-lg border px-2.5 py-1.5 text-xs font-semibold hover:bg-accent"
            title="Switch Language"
          >
            {lang.toUpperCase()}
          </button>

          <button
            type="button"
            onClick={() => setPaletteOpen((v) => !v)}
            className="inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-semibold hover:bg-accent lg:hidden"
          >
            <LayoutGrid className="h-3.5 w-3.5" />
            <span>
              {currentIdx + 1}/{questions.length}
            </span>
          </button>

          <button
            type="button"
            onClick={submitExam}
            className="cursor-pointer rounded-lg bg-green-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-green-700"
          >
            Submit
          </button>
        </div>
      </header>

      {detail.sections.length > 1 && (
        <div className="no-scrollbar flex gap-2 overflow-x-auto border-b bg-muted/20 px-4 py-2">
          {detail.sections.map((sec) => {
            const firstQIdx = questions.findIndex((q) => q.sectionId === sec.sectionId);
            const active = currentQuestion?.sectionId === sec.sectionId;
            return (
              <button
                key={sec.sectionId}
                type="button"
                onClick={() => firstQIdx >= 0 && goToQuestion(firstQIdx)}
                className={`cursor-pointer whitespace-nowrap rounded-md px-3 py-1 text-xs font-semibold ${
                  active
                    ? 'bg-[#5a4bda] text-white dark:bg-[#29ff94] dark:text-black'
                    : 'bg-background text-muted-foreground hover:text-foreground'
                }`}
              >
                {sec.sectionName} ({sec.questionIds.length})
              </button>
            );
          })}
        </div>
      )}

      <div className="flex flex-1">
        <div className="flex flex-1 flex-col justify-between p-4 sm:p-6">
          {currentQuestion && (
            <div className="mx-auto w-full max-w-3xl">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b pb-3">
                <div className="flex items-center gap-2">
                  <span className="rounded-md bg-[#5a4bda] px-2.5 py-1 text-xs font-bold text-white dark:bg-[#29ff94] dark:text-black">
                    Q {currentIdx + 1} / {questions.length}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {currentQuestion.sectionName}
                  </span>
                </div>
                <div className="flex items-center gap-2 text-xs">
                  <span className="font-semibold text-green-600 dark:text-green-400">
                    +{currentQuestion.marks}
                  </span>
                  <span className="font-semibold text-red-600 dark:text-red-400">
                    -{currentQuestion.negativeMarks}
                  </span>
                </div>
              </div>

              <div
                className="rounded-xl border bg-background p-4 text-sm leading-relaxed text-foreground divshadow sm:p-5"
                dangerouslySetInnerHTML={{__html: getQuestionHtml(currentQuestion)}}
              />

              <div className="mt-4 space-y-2.5">
                {currentQuestion.options.map((opt) => {
                  const selected = answers[currentQuestion.id] === opt.index;
                  return (
                    <button
                      key={opt.index}
                      type="button"
                      onClick={() =>
                        setAnswers((prev) => ({...prev, [currentQuestion.id]: opt.index}))
                      }
                      className={`flex w-full cursor-pointer items-start gap-3 rounded-xl border p-3.5 text-left text-sm transition ${
                        selected
                          ? 'border-[#5a4bda] bg-[#5a4bda]/10 ring-1 ring-[#5a4bda] dark:border-[#29ff94] dark:bg-[#29ff94]/10 dark:ring-[#29ff94]'
                          : 'bg-background hover:bg-muted/40'
                      }`}
                    >
                      <span
                        className={`grid h-7 w-7 shrink-0 place-items-center rounded-full border text-xs font-bold ${
                          selected
                            ? 'border-[#5a4bda] bg-[#5a4bda] text-white dark:border-[#29ff94] dark:bg-[#29ff94] dark:text-black'
                            : 'text-muted-foreground'
                        }`}
                      >
                        {String.fromCharCode(64 + Number(opt.index))}
                      </span>
                      <div
                        className="min-w-0 flex-1 pt-0.5"
                        dangerouslySetInnerHTML={{__html: getOptionHtml(opt.en, opt.hi)}}
                      />
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="mx-auto mt-6 flex w-full max-w-3xl flex-wrap items-center justify-between gap-2 border-t pt-4">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() =>
                  currentQuestion &&
                  setAnswers((prev) => {
                    const next = {...prev};
                    delete next[currentQuestion.id];
                    return next;
                  })
                }
                className="cursor-pointer rounded-lg border px-3 py-2 text-xs font-medium hover:bg-accent"
              >
                Clear
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!currentQuestion) return;
                  setMarked((prev) => ({...prev, [currentQuestion.id]: !prev[currentQuestion.id]}));
                  if (currentIdx + 1 < questions.length) goToQuestion(currentIdx + 1);
                }}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium text-purple-600 hover:bg-purple-500/10 dark:text-purple-400"
              >
                <Bookmark className="h-3.5 w-3.5" />
                <span>Mark &amp; Next</span>
              </button>
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                disabled={currentIdx === 0}
                onClick={() => goToQuestion(currentIdx - 1)}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border px-3 py-2 text-xs font-medium hover:bg-accent disabled:opacity-40"
              >
                <ChevronLeft className="h-4 w-4" />
                <span>Prev</span>
              </button>
              {currentIdx + 1 < questions.length ? (
                <button
                  type="button"
                  onClick={() => goToQuestion(currentIdx + 1)}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[#5a4bda] px-4 py-2 text-xs font-semibold text-white hover:bg-[#4938c7] dark:bg-[#29ff94] dark:text-black"
                >
                  <span>Save &amp; Next</span>
                  <ChevronRight className="h-4 w-4" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={submitExam}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-green-600 px-4 py-2 text-xs font-semibold text-white hover:bg-green-700"
                >
                  <Flag className="h-3.5 w-3.5" />
                  <span>Finish &amp; Submit</span>
                </button>
              )}
            </div>
          </div>
        </div>

        <aside
          className={`${
            paletteOpen ? 'fixed inset-0 z-40 flex justify-end bg-black/50 lg:static lg:bg-transparent' : 'hidden lg:block'
          } w-full lg:w-72 lg:border-l`}
        >
          <div className="flex h-full w-72 flex-col bg-background p-4">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-bold">Question Palette</h2>
              <button
                type="button"
                onClick={() => setPaletteOpen(false)}
                className="rounded-md p-1 hover:bg-accent lg:hidden"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mb-4 grid grid-cols-2 gap-2 text-[11px] text-muted-foreground">
              <div className="flex items-center gap-1.5">
                <span className="h-3 w-3 rounded bg-green-500" />
                <span>Answered ({answeredCount})</span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="h-3 w-3 rounded bg-purple-500" />
                <span>Marked ({Object.values(marked).filter(Boolean).length})</span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="h-3 w-3 rounded bg-red-500/80" />
                <span>Skipped</span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="h-3 w-3 rounded border bg-muted" />
                <span>Not Visited</span>
              </div>
            </div>

            <div className="grid flex-1 grid-cols-5 content-start gap-2 overflow-y-auto">
              {questions.map((q, idx) => {
                const isCurrent = idx === currentIdx;
                const isAnswered = Boolean(answers[q.id]);
                const isMarked = Boolean(marked[q.id]);
                const isVisited = Boolean(visited[q.id]);
                const cls = isMarked
                  ? 'bg-purple-600 text-white border-purple-600'
                  : isAnswered
                    ? 'bg-green-600 text-white border-green-600'
                    : isVisited
                      ? 'bg-red-500/15 text-red-600 border-red-400 dark:text-red-400'
                      : 'bg-muted text-muted-foreground';

                return (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => {
                      goToQuestion(idx);
                      setPaletteOpen(false);
                    }}
                    className={`h-9 cursor-pointer rounded-lg border text-xs font-bold transition ${cls} ${
                      isCurrent ? 'ring-2 ring-[#5a4bda] ring-offset-1 dark:ring-[#29ff94]' : ''
                    }`}
                  >
                    {idx + 1}
                  </button>
                );
              })}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}

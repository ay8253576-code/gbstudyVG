export interface BatchItem {
  id: string;
  name: string;
  image?: string;
  price?: string | number | null;
  validity?: string | number | null;
  end_date?: string | number | null;
  is_trending?: string;
  source?: 'shared' | 'catalog';
  playability?: 'playable' | 'locked' | 'empty';
  is_playable?: boolean;
  is_donated?: boolean;
}

export interface SubjectItem {
  subject_id: string;
  subject_name: string;
  image?: string;
  chapter_count?: number;
}

export interface ChapterItem {
  chapter_id: string;
  chapter_name: string;
  image?: string;
  video_count?: number;
  pdf_count?: number;
}

export interface PdfAttachment {
  pdf_id: string;
  pdf_title: string;
  pdf_url: string;
  date?: string;
}

export interface LectureItem {
  lecture_id: string;
  lecture_title: string;
  image?: string;
  date_time?: string;
  duration?: string | number;
  has_video: boolean;
  video_token?: string;
  video_url?: string;
  video_urls?: string[];
  appx_video_urls?: string[];
  appx_video_candidates?: string[];
  player_url?: string;
  alt_player_url?: string;
  is_live?: boolean;
  stream_status?: string;
  is_blinking?: boolean;
  teacher_name?: string;
  start_date?: string;
  end_date?: string;
  pdfs: PdfAttachment[];
}

export interface LiveClassItem {
  classId: string;
  batchId: string;
  batchName: string;
  batchImage?: string;
  subjectId: string;
  subjectName: string;
  chapterId: string;
  chapterName: string;
  title: string;
  teacherName?: string;
  image?: string;
  streamStatus: 'live' | 'upcoming' | 'ended';
  isBlinking: boolean;
  isLive: boolean;
  hasPlayback: boolean;
  startDate?: string;
  endDate?: string;
  duration?: string | number;
  viewCount?: number;
  videoToken?: string;
  videoUrl?: string;
  pdfs: PdfAttachment[];
  alsoInBatches?: string[];
}

export interface TestItem {
  testId: string;
  assignmentId?: string;
  title: string;
  sectionName: string;
  topicName?: string;
  customTag?: string;
  durationMinutes: number;
  totalQuestions: number;
  marks: number;
  negativeMarks: number;
  isFree: boolean;
  pattern?: string;
  startDate?: string;
  batchId: string;
  batchName: string;
  source: 'course-tests' | 'class-test';
}

export interface TestOption {
  index: string;
  en: string;
  hi: string;
}

export interface TestQuestion {
  id: string;
  sectionId: string;
  sectionName: string;
  questionEn: string;
  questionHi: string;
  options: TestOption[];
  correctOption: string;
  solutionEn: string;
  solutionHi: string;
  marks: number;
  negativeMarks: number;
  quesType: string;
}

export interface TestSection {
  sectionId: string;
  sectionName: string;
  sectionTime: number;
  questionIds: string[];
}

export interface TestDetail {
  test: {
    testId: string;
    title: string;
    durationMinutes: number;
    totalQuestions: number;
    positiveMarks: number;
    negativeMarksPct: number;
    isBilingual: boolean;
    isFree: boolean;
  };
  sections: TestSection[];
  questions: TestQuestion[];
}

export interface TestAttemptRecord {
  testId: string;
  title: string;
  batchId?: string;
  batchName?: string;
  answers: Record<string, string>;
  score: number;
  maxScore: number;
  correctCount: number;
  wrongCount: number;
  unattemptedCount: number;
  timeTakenSec: number;
  submittedAt: number;
}

export interface VideoResolution {
  status?: boolean;
  auth_required?: boolean;
  message?: string;
  video_url?: string;
  video_urls?: string[];
  appx_video_urls?: string[];
  appx_video_candidates?: string[];
  player_url?: string;
  alt_player_url?: string;
  pdfs?: PdfAttachment[];
  expires_at?: number;
}

export interface HistoryItem {
  id: string;
  type: 'lecture' | 'notes-pdf' | 'dpp-pdf';
  title: string;
  batchId: string;
  batchName?: string;
  subjectId: string;
  subjectName?: string;
  chapterId: string;
  chapterName?: string;
  lectureId?: string;
  videoToken?: string;
  thumbnail?: string;
  duration?: string | number;
  pdfUrl?: string;
  pdfId?: string;
  watchedAt: number;
}

export type ThemeMode = 'LIGHT' | 'DARK' | 'SYSTEM';

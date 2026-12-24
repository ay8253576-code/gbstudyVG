/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {useCallback, useEffect, useState} from 'react';
import {LayoutShell} from './components/LayoutShell';
import {BatchesPage} from './pages/BatchesPage';
import {ContactPage} from './pages/ContactPage';
import {CourseDetailPage} from './pages/CourseDetailPage';
import {HistoryPage} from './pages/HistoryPage';
import {MyBatchesPage} from './pages/MyBatchesPage';
import {PlayerPage} from './pages/PlayerPage';
import type {BatchItem, StudyHistoryItem} from './lib/storage';

interface RouteState {
  pathname: string;
  search: URLSearchParams;
}

function getCurrentRoute(): RouteState {
  return {
    pathname: window.location.pathname || '/',
    search: new URLSearchParams(window.location.search),
  };
}

export default function App() {
  const [route, setRoute] = useState<RouteState>(getCurrentRoute);

  const navigate = useCallback((to: string) => {
    window.history.pushState({}, '', to);
    setRoute(getCurrentRoute());
    window.scrollTo({top: 0, behavior: 'instant'});
  }, []);

  useEffect(() => {
    const onPopState = () => setRoute(getCurrentRoute());
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const handleOpenCourse = useCallback(
    (batch: BatchItem) => {
      const params = new URLSearchParams({
        courseId: batch.id,
        title: batch.title,
      });
      navigate(`/course?${params.toString()}`);
    },
    [navigate]
  );

  const handleOpenCourseById = useCallback(
    (courseId: string, title?: string) => {
      const params = new URLSearchParams({courseId});
      if (title) params.set('title', title);
      navigate(`/course?${params.toString()}`);
    },
    [navigate]
  );

  const handleOpenVideo = useCallback(
    (params: {
      courseId: string;
      classId: string;
      title: string;
      type: 'hls' | 'yt';
      url?: string;
      thumbnail?: string;
    }) => {
      const qs = new URLSearchParams({
        courseId: params.courseId,
        classId: params.classId,
        title: params.title,
        type: params.type,
      });
      if (params.url) qs.set('url', params.url);
      if (params.thumbnail) qs.set('thumb', params.thumbnail);
      navigate(`/player?${qs.toString()}`);
    },
    [navigate]
  );

  const handleOpenPdf = useCallback(
    (params: {courseId: string; pdfId: string; classId?: string; title: string}) => {
      const qs = new URLSearchParams({
        courseId: params.courseId,
        pdfId: params.pdfId,
        title: params.title,
        type: 'pdf',
      });
      if (params.classId) qs.set('classId', params.classId);
      navigate(`/player?${qs.toString()}`);
    },
    [navigate]
  );

  const handleOpenHistoryItem = useCallback(
    (item: StudyHistoryItem) => {
      if (item.type === 'notes' && item.pdfId) {
        handleOpenPdf({
          courseId: item.courseId,
          pdfId: item.pdfId,
          classId: item.classId || undefined,
          title: item.title,
        });
        return;
      }
      handleOpenVideo({
        courseId: item.courseId,
        classId: item.classId,
        title: item.title,
        type: item.type === 'yt' ? 'yt' : 'hls',
        url: item.url,
        thumbnail: item.thumbnail,
      });
    },
    [handleOpenPdf, handleOpenVideo]
  );

  const {pathname, search} = route;

  if (pathname === '/player' || pathname === '/player.html') {
    const courseId = search.get('courseId') || search.get('course_id') || '';
    const classId = search.get('classId') || search.get('videoId') || search.get('video_id') || '';
    const pdfId = search.get('pdfId') || search.get('pdf_id') || '';
    const rawType = (search.get('type') || (pdfId ? 'pdf' : 'hls')).toLowerCase();
    const mediaType: 'hls' | 'yt' | 'pdf' =
      rawType === 'pdf' || pdfId ? 'pdf' : rawType === 'yt' || rawType === 'youtube' ? 'yt' : 'hls';
    return (
      <PlayerPage
        courseId={courseId}
        classId={classId}
        pdfId={pdfId}
        mediaType={mediaType}
        directUrl={search.get('url') || ''}
        title={search.get('title') || ''}
        thumbnail={search.get('thumb') || ''}
        onBack={() => {
          if (window.history.length > 1) {
            window.history.back();
          } else if (courseId) {
            handleOpenCourseById(courseId);
          } else {
            navigate('/');
          }
        }}
      />
    );
  }

  const isCoursePage = pathname === '/course' || pathname === '/content.html';

  return (
    <LayoutShell
      currentPath={pathname}
      onNavigate={navigate}
      showBack={isCoursePage}
      onBack={() => {
        if (window.history.length > 1) window.history.back();
        else navigate('/');
      }}
    >
      {isCoursePage ? (
        <CourseDetailPage
          courseId={search.get('courseId') || search.get('id') || ''}
          initialTitle={search.get('title') || undefined}
          onOpenVideo={handleOpenVideo}
          onOpenPdf={handleOpenPdf}
        />
      ) : pathname === '/study/mybatches' ? (
        <MyBatchesPage
          onOpenCourse={handleOpenCourse}
          onExploreBatches={() => navigate('/')}
        />
      ) : pathname === '/history' ? (
        <HistoryPage
          onOpenHistoryItem={handleOpenHistoryItem}
          onOpenCourse={handleOpenCourseById}
        />
      ) : pathname === '/contact' ? (
        <ContactPage />
      ) : (
        <BatchesPage onOpenCourse={handleOpenCourse} />
      )}
    </LayoutShell>
  );
}

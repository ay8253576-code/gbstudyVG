import {Component, useCallback, useEffect, useState, type ReactNode} from 'react';
import {AdminDonateModal} from './components/AdminDonateModal';
import {AuthProvider, useAuth} from './components/AuthContext';
import {HomeLoginCard} from './components/HomeLoginCard';
import {LayoutShell} from './components/LayoutShell';
import {LoginModal} from './components/LoginModal';
import {ToastViewport, showToast} from './components/Toast';
import {BatchesPage} from './pages/BatchesPage';
import {ContactPage} from './pages/ContactPage';
import {CourseDetailPage} from './pages/CourseDetailPage';
import {HistoryPage} from './pages/HistoryPage';
import {LivePage} from './pages/LivePage';
import {MyBatchesPage} from './pages/MyBatchesPage';
import {PdfViewerPage} from './pages/PdfViewerPage';
import {PlayerPage} from './pages/PlayerPage';
import {TestPlayerPage} from './pages/TestPlayerPage';
import {TestsPage} from './pages/TestsPage';
import type {BatchItem} from './lib/types';

interface RouteLocation {
  pathname: string;
  search: string;
}

class ErrorBoundary extends Component<{children: ReactNode}, {hasError: boolean}> {
  constructor(props: {children: ReactNode}) {
    super(props);
    this.state = {hasError: false};
  }

  static getDerivedStateFromError() {
    return {hasError: true};
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen flex-col items-center justify-center bg-background p-6 text-center text-foreground">
          <h1 className="text-xl font-bold">Something went wrong</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Please reload the page to continue studying.
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-4 cursor-pointer rounded-lg bg-[#5a4bda] px-4 py-2 text-sm font-medium text-white"
          >
            Reload
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

function getCurrentLocation(): RouteLocation {
  return {
    pathname: window.location.pathname || '/',
    search: window.location.search || '',
  };
}

function AppContent() {
  const {user, authReady, vgSession} = useAuth();
  const [loc, setLoc] = useState<RouteLocation>(() => getCurrentLocation());

  const navigate = useCallback((to: string) => {
    if (/^https?:\/\//i.test(to)) {
      window.location.assign(to);
      return;
    }
    const url = new URL(to, window.location.origin);
    window.history.pushState({}, '', `${url.pathname}${url.search}`);
    setLoc({pathname: url.pathname, search: url.search});
    window.scrollTo({top: 0, behavior: 'auto'});
  }, []);

  const goBack = useCallback(() => {
    if (window.history.length > 1) {
      window.history.back();
    } else {
      navigate('/');
    }
  }, [navigate]);

  useEffect(() => {
    const onPopState = () => setLoc(getCurrentLocation());
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    const onOnline = () => showToast('You are back online', 'success');
    const onOffline = () => showToast('You are offline', 'error');
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const isSignedIn = Boolean(user || vgSession.linked);

  if (!authReady) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-muted border-t-[#5a4bda]" />
      </div>
    );
  }

  if (!isSignedIn) {
    return (
      <>
        <HomeLoginCard onNavigate={navigate} />
        <AdminDonateModal />
        <ToastViewport />
      </>
    );
  }

  const {pathname, search} = loc;
  const query = new URLSearchParams(search);

  const openBatch = (batch: BatchItem) => {
    navigate(`/study/nexttoppers/${encodeURIComponent(batch.id)}`);
  };

  let pageNode: React.ReactNode;

  if (pathname === '/study/nexttoppers/player' || pathname.startsWith('/study/nexttoppers/player/')) {
    pageNode = <PlayerPage query={query} onBack={goBack} />;
  } else if (pathname === '/pdf-viewer' || pathname.startsWith('/pdf-viewer/')) {
    pageNode = <PdfViewerPage query={query} onBack={goBack} />;
  } else if (/^\/test\/([^/]+)\/?$/.test(pathname)) {
    const match = pathname.match(/^\/test\/([^/]+)\/?$/);
    const testId = decodeURIComponent(match?.[1] || '');
    pageNode = <TestPlayerPage testId={testId} query={query} onBack={goBack} />;
  } else if (pathname === '/live') {
    pageNode = <LivePage onNavigate={navigate} />;
  } else if (pathname === '/tests') {
    pageNode = <TestsPage onNavigate={navigate} />;
  } else if (pathname === '/study/mybatches') {
    pageNode = <MyBatchesPage onOpenBatch={openBatch} />;
  } else if (pathname === '/history') {
    pageNode = <HistoryPage onNavigate={navigate} />;
  } else if (pathname === '/contact') {
    pageNode = <ContactPage onNavigate={navigate} />;
  } else if (
    /^\/study\/nexttoppers\/([^/]+)\/?$/.test(pathname) ||
    /^\/batch\/([^/]+)\/?$/.test(pathname)
  ) {
    const match =
      pathname.match(/^\/study\/nexttoppers\/([^/]+)\/?$/) ||
      pathname.match(/^\/batch\/([^/]+)\/?$/);
    const batchId = decodeURIComponent(match?.[1] || '');
    pageNode = (
      <CourseDetailPage
        batchId={batchId}
        initialSubjectId={query.get('subject') || undefined}
        initialChapterId={query.get('chapter') || undefined}
        onNavigate={navigate}
      />
    );
  } else {
    pageNode = <BatchesPage onOpenBatch={openBatch} onNavigate={navigate} />;
  }

  return (
    <LayoutShell pathname={pathname} onNavigate={navigate} onBack={goBack}>
      {pageNode}
      <LoginModal />
      <AdminDonateModal />
      <ToastViewport />
    </LayoutShell>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <AppContent />
      </AuthProvider>
    </ErrorBoundary>
  );
}

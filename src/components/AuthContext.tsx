import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import {
  auth,
  fetchEnrolledBatchesFromCloud,
  fetchWatchHistoryFromCloud,
  googleProvider,
  saveEnrolledBatchToCloud,
  syncUserProfileToCloud,
} from '../lib/firebase';
import {
  enrollBatch,
  getEnrolledBatches,
  getWatchHistory,
  mergeWatchHistoryFromCloud,
} from '../lib/storage';
import {showToast} from './Toast';

export interface VgSessionState {
  linked: boolean;
  name: string;
  userId: string;
}

interface AuthContextValue {
  user: User | null;
  authReady: boolean;
  vgSession: VgSessionState;
  loginModalOpen: boolean;
  initialTab: 'google' | 'vidyagram';
  openLoginModal: (tab?: 'google' | 'vidyagram') => void;
  closeLoginModal: () => void;
  signInWithGoogle: () => Promise<void>;
  signOutAll: () => Promise<void>;
  refreshVgSession: () => Promise<VgSessionState>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({children}: {children: ReactNode}) {
  const [user, setUser] = useState<User | null>(null);
  const [fbReady, setFbReady] = useState(false);
  const [vgReady, setVgReady] = useState(false);
  const authReady = fbReady && vgReady;
  const [vgSession, setVgSession] = useState<VgSessionState>({
    linked: false,
    name: '',
    userId: '',
  });
  const [loginModalOpen, setLoginModalOpen] = useState(false);
  const [initialTab, setInitialTab] = useState<'google' | 'vidyagram'>('google');

  const refreshVgSession = useCallback(async (): Promise<VgSessionState> => {
    try {
      const res = await fetch('/api/vg/session', {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      if (res.ok) {
        const data = (await res.json()) as Partial<VgSessionState>;
        const next: VgSessionState = {
          linked: Boolean(data.linked),
          name: String(data.name || ''),
          userId: String(data.userId || ''),
        };
        setVgSession(next);
        return next;
      }
    } catch {
      // ignore
    }
    const empty = {linked: false, name: '', userId: ''};
    setVgSession(empty);
    return empty;
  }, []);

  useEffect(() => {
    void refreshVgSession().finally(() => setVgReady(true));
  }, [refreshVgSession]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setFbReady(true);
      if (nextUser && nextUser.emailVerified) {
        try {
          const vg = await refreshVgSession();
          await syncUserProfileToCloud(nextUser, vg.linked);

          // Merge cloud enrolled batches & local enrolled batches
          const cloudBatches = await fetchEnrolledBatchesFromCloud(nextUser.uid);
          const localBatches = getEnrolledBatches();
          for (const cb of cloudBatches) {
            enrollBatch(cb, true);
          }
          for (const lb of localBatches) {
            if (!cloudBatches.some((cb) => String(cb.id) === String(lb.id))) {
              await saveEnrolledBatchToCloud(nextUser.uid, lb).catch(() => {});
            }
          }

          // Merge cloud watch history
          const cloudHistory = await fetchWatchHistoryFromCloud(nextUser.uid);
          if (cloudHistory.length > 0 || getWatchHistory().length > 0) {
            mergeWatchHistoryFromCloud(cloudHistory);
          }
        } catch {
          // non-fatal background cloud sync
        }
      }
    });
    return unsubscribe;
  }, [refreshVgSession]);

  const openLoginModal = useCallback((tab: 'google' | 'vidyagram' = 'vidyagram') => {
    setInitialTab(tab);
    setLoginModalOpen(true);
  }, []);

  const closeLoginModal = useCallback(() => {
    setLoginModalOpen(false);
  }, []);

  const signInWithGoogle = useCallback(async () => {
    try {
      await signInWithPopup(auth, googleProvider);
      showToast('Signed in successfully!', 'success');
      setLoginModalOpen(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google sign-in cancelled.';
      if (!/popup-closed-by-user/i.test(msg)) {
        showToast('Could not complete Google sign-in.', 'error');
      }
    }
  }, []);

  const signOutAll = useCallback(async () => {
    try {
      await Promise.allSettled([
        signOut(auth),
        fetch('/api/vg/logout', {
          method: 'POST',
          credentials: 'same-origin',
          headers: {'X-Requested-With': 'XMLHttpRequest'},
        }),
      ]);
      setVgSession({linked: false, name: '', userId: ''});
      showToast('Signed out.', 'info');
    } catch {
      showToast('Failed to sign out.', 'error');
    }
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        authReady,
        vgSession,
        loginModalOpen,
        initialTab,
        openLoginModal,
        closeLoginModal,
        signInWithGoogle,
        signOutAll,
        refreshVgSession,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}

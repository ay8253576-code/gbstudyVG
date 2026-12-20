import {useEffect, useRef, useState, type FormEvent} from 'react';
import {AlertCircle, CheckCircle2, Eye, EyeOff, Loader2, Moon, Sun} from 'lucide-react';
import {applyTheme, getSavedTheme} from '../lib/storage';
import {BRAND_ICON, BRAND_NAME} from '../lib/vidyagramApi';
import {useAuth} from './AuthContext';
import {showToast} from './Toast';

interface HomeLoginCardProps {
  onNavigate?: (to: string) => void;
}

export function HomeLoginCard(_props: HomeLoginCardProps) {
  const {refreshVgSession, signInWithGoogle} = useAuth();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [donateBatches, setDonateBatches] = useState(false);
  const [donatedPoolCount, setDonatedPoolCount] = useState<number>(0);
  const [submitting, setSubmitting] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [notice, setNotice] = useState<{type: 'ok' | 'err'; text: string} | null>(null);
  const [isDark, setIsDark] = useState<boolean>(() =>
    document.documentElement.classList.contains('dark')
  );
  const iconTapRef = useRef<{count: number; lastTap: number}>({count: 0, lastTap: 0});

  const handleIconTap = () => {
    const now = Date.now();
    if (now - iconTapRef.current.lastTap > 2500) {
      iconTapRef.current.count = 0;
    }
    iconTapRef.current.lastTap = now;
    iconTapRef.current.count += 1;
    if (iconTapRef.current.count >= 10) {
      iconTapRef.current.count = 0;
      window.dispatchEvent(new Event('openAdminDonateModal'));
    }
  };

  const handleToggleTheme = () => {
    const current = getSavedTheme();
    const currentlyDark =
      current === 'DARK' ||
      (current === 'SYSTEM' && document.documentElement.classList.contains('dark'));
    const next = currentlyDark ? 'LIGHT' : 'DARK';
    applyTheme(next);
    setIsDark(next === 'DARK');
  };

  useEffect(() => {
    fetch('/api/vg/donated-summary', {cache: 'no-store'})
      .then((r) => (r.ok ? r.json() : null))
      .then((d: {totalBatches?: number} | null) => {
        if (typeof d?.totalBatches === 'number') {
          setDonatedPoolCount(d.totalBatches);
        }
      })
      .catch(() => {});
  }, []);

  const trimmedId = identifier.trim();
  const isNumericOnly = /^\d*$/.test(trimmedId);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setNotice(null);

    const isValidPhone = /^\d{10}$/.test(trimmedId);
    const isValidEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedId);

    if (!isValidPhone && !isValidEmail) {
      setNotice({
        type: 'err',
        text: 'Please enter a valid 10-digit mobile number or email address.',
      });
      return;
    }
    if (!password || password.length < 4) {
      setNotice({type: 'err', text: 'Enter your password (min 4 characters).'});
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/vg/login', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({identifier: trimmedId, password, donateBatches}),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        donatedCount?: number;
      } | null;
      if (!res.ok || !data?.ok) {
        setNotice({
          type: 'err',
          text: data?.error || 'Invalid mobile number/email or password.',
        });
        return;
      }
      if (donateBatches) {
        window.dispatchEvent(new Event('donatedBatchesUpdated'));
        const count = data.donatedCount || 0;
        setNotice({
          type: 'ok',
          text:
            count > 0
              ? `Verified! ${count} purchased batch${count > 1 ? 'es' : ''} donated to ${BRAND_NAME}. Entering...`
              : `Account verified! Opening ${BRAND_NAME}...`,
        });
        if (count > 0) {
          showToast(
            `Signed in! Thank you for donating ${count} batch${count === 1 ? '' : 'es'}.`,
            'success'
          );
        } else {
          showToast(
            'Signed in! Open Account → Donate Batch to select a batch manually.',
            'info'
          );
        }
      } else {
        setNotice({type: 'ok', text: `Account verified! Opening ${BRAND_NAME}...`});
        showToast('Signed in successfully!', 'success');
      }
      window.setTimeout(() => {
        void refreshVgSession();
      }, 450);
    } catch {
      setNotice({type: 'err', text: 'Network error. Please try again.'});
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleSignIn = async () => {
    if (googleBusy || submitting) return;
    setNotice(null);
    setGoogleBusy(true);
    try {
      await signInWithGoogle();
    } catch {
      setNotice({type: 'err', text: 'Could not sign in with Google.'});
    } finally {
      setGoogleBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen w-full flex-col bg-white text-slate-900 dark:bg-[#0c1117] dark:text-slate-100">
      <header className="sticky top-0 z-20 flex h-16 items-center justify-between border-b border-slate-200/70 bg-white/85 px-4 backdrop-blur-xs dark:border-slate-800/80 dark:bg-[#0c1117]/85 sm:px-6">
        <div className="flex items-center gap-2.5">
          <div
            onClick={handleIconTap}
            className="h-9 w-9 shrink-0 select-none overflow-hidden rounded-xl bg-slate-950 shadow-xs"
          >
            <img
              src={BRAND_ICON}
              alt={BRAND_NAME}
              draggable={false}
              className="h-full w-full object-cover"
            />
          </div>
          <span className="text-[15px] font-extrabold tracking-tight text-slate-900 dark:text-white">
            {BRAND_NAME}
          </span>
        </div>
        <button
          type="button"
          onClick={handleToggleTheme}
          aria-label="Toggle Theme"
          className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          {isDark ? <Sun className="h-4 w-4 text-amber-400" /> : <Moon className="h-4 w-4" />}
        </button>
      </header>

      <main className="relative flex flex-1 items-center justify-center overflow-hidden px-4 py-10 sm:px-6">
        <div
          className="pointer-events-none absolute inset-0 dark:opacity-25"
          style={{
            background:
              'radial-gradient(ellipse 46% 52% at 50% 42%, rgba(91, 76, 226, 0.13) 0%, rgba(129, 140, 248, 0.06) 42%, transparent 74%)',
          }}
        />

        <div className="relative z-10 w-full max-w-[420px] rounded-2xl border border-slate-100 bg-white px-7 py-8 shadow-[0_14px_48px_-12px_rgba(15,23,42,0.13)] dark:border-slate-800 dark:bg-[#111827] dark:shadow-[0_22px_60px_-14px_rgba(0,0,0,0.75)] sm:px-9">
          <div
            onClick={handleIconTap}
            className="mx-auto h-16 w-16 select-none overflow-hidden rounded-2xl bg-slate-950 shadow-md"
          >
            <img
              src={BRAND_ICON}
              alt={BRAND_NAME}
              draggable={false}
              className="h-full w-full object-cover"
            />
          </div>

          <h1 className="mt-5 text-center text-[22px] font-extrabold tracking-tight text-slate-900 dark:text-white">
            Welcome to {BRAND_NAME}
          </h1>
          <p className="mt-2 text-center text-[13px] leading-relaxed text-slate-500 dark:text-slate-400">
            Sign in with your registered mobile number or email to unlock Batches, Live &amp;
            Recorded Lectures, Notes PDFs &amp; Tests.
          </p>

          {notice && (
            <div
              className={`mt-4 flex items-start gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${
                notice.type === 'ok'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/60 dark:bg-emerald-950/50 dark:text-emerald-300'
                  : 'border-red-200 bg-red-50 text-red-600 dark:border-red-800/60 dark:bg-red-950/50 dark:text-red-300'
              }`}
            >
              {notice.type === 'ok' ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              ) : (
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              )}
              <span className="leading-relaxed">{notice.text}</span>
            </div>
          )}

          <form onSubmit={(e) => void handleSubmit(e)} className="mt-6 space-y-3.5">
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Mobile Number
              </label>
              <div className="flex h-12 items-center overflow-hidden rounded-xl border border-[#7c6ef0] bg-white transition-all focus-within:border-[#5b4ce2] focus-within:ring-2 focus-within:ring-[#5b4ce2]/20 dark:border-indigo-500/80 dark:bg-slate-900">
                {isNumericOnly && (
                  <span className="flex h-full select-none items-center border-r border-slate-200 px-3.5 text-sm font-medium text-slate-600 dark:border-slate-700 dark:text-slate-300">
                    +91
                  </span>
                )}
                <input
                  type="text"
                  required
                  value={identifier}
                  onChange={(e) => {
                    const val = e.target.value;
                    setIdentifier(/^\d+$/.test(val) ? val.slice(0, 10) : val);
                  }}
                  placeholder="Enter 10-digit mobile or email"
                  autoComplete="username"
                  className="h-full min-w-0 flex-1 bg-transparent px-3.5 text-sm text-slate-900 outline-none placeholder:text-slate-400 dark:text-white"
                />
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Password
              </label>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  autoComplete="current-password"
                  className="h-12 w-full rounded-xl border border-slate-200 bg-white pl-3.5 pr-11 text-sm text-slate-900 outline-none transition-all placeholder:text-slate-400 focus:border-[#5b4ce2] focus:ring-2 focus:ring-[#5b4ce2]/20 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label="Toggle Password Visibility"
                  className="absolute right-3 top-1/2 -translate-y-1/2 cursor-pointer p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="mt-1 flex h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#5b4ce2] text-sm font-semibold text-white shadow-xs transition-all hover:bg-[#4e3fd3] active:scale-[0.99] disabled:opacity-60"
            >
              {submitting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                'Sign In'
              )}
            </button>

            <label className="flex cursor-pointer items-center justify-center gap-2 pt-1 text-[11px] text-slate-500 transition-colors hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200">
              <input
                type="checkbox"
                checked={donateBatches}
                onChange={(e) => setDonateBatches(e.target.checked)}
                className="h-3.5 w-3.5 shrink-0 cursor-pointer accent-[#5b4ce2]"
              />
              <span>Donate my unlocked batches (optional, stop anytime)</span>
            </label>
          </form>

          <div className="mt-4 border-t border-slate-200/70 pt-3.5 text-center dark:border-slate-800/80">
            <button
              type="button"
              disabled={googleBusy || submitting}
              onClick={() => void handleGoogleSignIn()}
              className="inline-flex cursor-pointer items-center justify-center gap-1.5 text-xs font-semibold text-[#5b4ce2] transition-colors hover:text-[#4e3fd3] disabled:opacity-60 dark:text-indigo-400 dark:hover:text-indigo-300"
            >
              {googleBusy ? 'Connecting...' : 'Sign in with Google Cloud'}
            </button>
          </div>

          <div className="mt-5 border-t border-slate-200/80 pt-4 text-center dark:border-slate-800">
            {donatedPoolCount > 0 && (
              <p className="mb-2 text-[11px] text-slate-500 dark:text-slate-400">
                {donatedPoolCount} community batch{donatedPoolCount === 1 ? '' : 'es'} currently
                donated
              </p>
            )}
            <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
              POWERED BY {BRAND_NAME}
            </span>
          </div>
        </div>
      </main>
    </div>
  );
}

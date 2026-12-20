import {useCallback, useEffect, useMemo, useState, type FormEvent} from 'react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  HeartHandshake,
  KeyRound,
  LogOut,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import type {BatchItem} from '../lib/types';
import {BRAND_ICON, BRAND_NAME, fetchAllBatches} from '../lib/vidyagramApi';
import {useAuth} from './AuthContext';
import {showToast} from './Toast';

interface DonatedEntry {
  batchId: string;
  batchName: string;
  image?: string;
  donorCount?: number;
  donatedAt?: number;
}

export function LoginModal() {
  const {
    user,
    vgSession,
    loginModalOpen,
    closeLoginModal,
    signOutAll,
    refreshVgSession,
  } = useAuth();

  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [donateOnLogin, setDonateOnLogin] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [totalDonated, setTotalDonated] = useState(0);
  const [myDonated, setMyDonated] = useState<DonatedEntry[]>([]);
  const [allBatches, setAllBatches] = useState<BatchItem[]>([]);
  const [batchSearch, setBatchSearch] = useState('');
  const [selectedBatchId, setSelectedBatchId] = useState('');
  const [donateBusy, setDonateBusy] = useState(false);

  const loadDonatedSummary = useCallback(async () => {
    try {
      const res = await fetch('/api/vg/donated-summary', {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      if (!res.ok) return;
      const data = (await res.json()) as {
        totalBatches?: number;
        myDonated?: DonatedEntry[];
      };
      setTotalDonated(Number(data.totalBatches || 0));
      setMyDonated(Array.isArray(data.myDonated) ? data.myDonated : []);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (!loginModalOpen) return;
    setFormError(null);
    void loadDonatedSummary();
    if (vgSession.linked) {
      void fetchAllBatches(false).then((list) => setAllBatches(list)).catch(() => {});
    }
  }, [loginModalOpen, vgSession.linked, loadDonatedSummary]);

  const pickerBatches = useMemo(() => {
    const q = batchSearch.trim().toLowerCase();
    const myIds = new Set(myDonated.map((d) => d.batchId));
    const filtered = allBatches.filter((b) => {
      if (myIds.has(b.id)) return false;
      if (!q) return true;
      return b.name.toLowerCase().includes(q);
    });
    // Prioritize locked batches so users can easily unlock missing batches
    return filtered.sort((a, b) => {
      const score = (x: BatchItem) => (x.playability === 'locked' ? 0 : x.playability === 'empty' ? 1 : 2);
      return score(a) - score(b);
    }).slice(0, 60);
  }, [allBatches, batchSearch, myDonated]);

  if (!loginModalOpen) return null;

  const handleVgSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!identifier.trim() || !password) {
      setFormError('Enter your mobile number or email and password.');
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
        body: JSON.stringify({
          identifier: identifier.trim(),
          password,
          donateBatches: donateOnLogin,
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        donatedCount?: number;
      } | null;
      if (!res.ok || !data?.ok) {
        setFormError(data?.error || 'Login failed. Please check credentials.');
        return;
      }
      await refreshVgSession();
      if (donateOnLogin) {
        window.dispatchEvent(new Event('donatedBatchesUpdated'));
        showToast(
          (data.donatedCount || 0) > 0
            ? `Signed in & donated ${data.donatedCount} batch${data.donatedCount === 1 ? '' : 'es'}!`
            : 'Signed in! Select a batch below to donate manually.',
          'success'
        );
      } else {
        showToast('Signed in successfully!', 'success');
      }
      setPassword('');
      closeLoginModal();
    } catch {
      setFormError('Network error while signing in.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAutoDonate = async () => {
    setDonateBusy(true);
    try {
      const res = await fetch('/api/vg/donate/auto', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {'X-Requested-With': 'XMLHttpRequest'},
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        donatedCount?: number;
        error?: string;
      } | null;
      if (!res.ok || !data?.ok) {
        showToast(data?.error || 'Could not detect batches to donate.', 'error');
        return;
      }
      await loadDonatedSummary();
      window.dispatchEvent(new Event('donatedBatchesUpdated'));
      if ((data.donatedCount || 0) > 0) {
        showToast(`Donated ${data.donatedCount} batch${data.donatedCount === 1 ? '' : 'es'}!`, 'success');
      } else {
        showToast('No purchased batches auto-detected. Pick one manually below.', 'info');
      }
    } catch {
      showToast('Network error while checking batches.', 'error');
    } finally {
      setDonateBusy(false);
    }
  };

  const handleManualDonate = async () => {
    if (!selectedBatchId) {
      showToast('Select a batch first.', 'info');
      return;
    }
    setDonateBusy(true);
    try {
      const res = await fetch('/api/vg/donate', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({batchId: selectedBatchId}),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        batchName?: string;
      } | null;
      if (!res.ok || !data?.ok) {
        showToast(data?.error || 'Could not donate this batch.', 'error');
        return;
      }
      setSelectedBatchId('');
      setBatchSearch('');
      await loadDonatedSummary();
      window.dispatchEvent(new Event('donatedBatchesUpdated'));
      showToast(`Donated "${data.batchName || 'Batch'}" successfully!`, 'success');
    } catch {
      showToast('Network error while donating batch.', 'error');
    } finally {
      setDonateBusy(false);
    }
  };

  const handleRemoveDonation = async (batchId: string) => {
    setDonateBusy(true);
    try {
      const res = await fetch(`/api/vg/donate/${encodeURIComponent(batchId)}`, {
        method: 'DELETE',
        credentials: 'same-origin',
        headers: {'X-Requested-With': 'XMLHttpRequest'},
      });
      if (!res.ok) {
        showToast('Could not remove donated batch.', 'error');
        return;
      }
      await loadDonatedSummary();
      window.dispatchEvent(new Event('donatedBatchesUpdated'));
      showToast('Batch removed from donation pool.', 'info');
    } catch {
      showToast('Network error while removing donation.', 'error');
    } finally {
      setDonateBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs"
      onClick={closeLoginModal}
    >
      <div
        className="relative max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl border bg-background p-6 text-foreground shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={closeLoginModal}
          className="absolute right-4 top-4 rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
          aria-label="Close login"
        >
          <X className="h-5 w-5" />
        </button>

        <div className="flex flex-col items-center text-center">
          <div className="h-14 w-14 overflow-hidden rounded-full border bg-muted">
            <img src={BRAND_ICON} alt={BRAND_NAME} className="h-full w-full object-cover" />
          </div>
          <h2 className="mt-3 text-xl font-bold tracking-tight">
            {vgSession.linked || user ? 'Account & Batch Donate' : `${BRAND_NAME} Login`}
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            {vgSession.linked || user
              ? `${totalDonated} community batch${totalDonated === 1 ? '' : 'es'} currently donated`
              : 'Sign in with your mobile number or email to unlock lectures & notes'}
          </p>
        </div>

        <div className="mt-5 space-y-4">
          {vgSession.linked || user ? (
            <>
              <div className="rounded-xl border bg-muted/40 p-4">
                <div className="flex items-center gap-3">
                  <div className="grid h-10 w-10 place-items-center rounded-full bg-green-500/15 text-green-500">
                    <KeyRound className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">
                      {vgSession.name || user?.displayName || 'Linked Account'}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Direct lecture &amp; notes session active
                    </p>
                  </div>
                  <CheckCircle2 className="h-5 w-5 shrink-0 text-green-500" />
                </div>
                <button
                  type="button"
                  onClick={() => void signOutAll()}
                  className="mt-4 inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold text-destructive hover:bg-destructive/10"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Sign Out
                </button>
              </div>

              {vgSession.linked && (
                <div className="space-y-3 rounded-xl border border-[#5a4bda]/30 bg-[#5a4bda]/5 p-4">
                  <div className="flex items-center gap-2">
                    <HeartHandshake className="h-4 w-4 text-[#5a4bda] dark:text-[#7c6ef6]" />
                    <h3 className="text-sm font-semibold">Donate Your Batches</h3>
                  </div>
                  <p className="text-[11px] leading-relaxed text-muted-foreground">
                    Share your unlocked batches with GB STUDY students. Your password is never
                    stored, and you can revoke any donated batch anytime.
                  </p>

                  <button
                    type="button"
                    disabled={donateBusy}
                    onClick={() => void handleAutoDonate()}
                    className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-[#5a4bda] px-3 py-2 text-xs font-semibold text-white transition hover:bg-[#4c3ec7] disabled:opacity-60"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${donateBusy ? 'animate-spin' : ''}`} />
                    Auto-Detect &amp; Donate My Batches
                  </button>

                  <div className="space-y-2 border-t pt-3">
                    <label className="block text-[11px] font-semibold text-foreground">
                      Or donate a specific batch you own
                    </label>
                    <input
                      type="text"
                      value={batchSearch}
                      onChange={(e) => setBatchSearch(e.target.value)}
                      placeholder="Search batch name..."
                      className="w-full rounded-lg border bg-background px-3 py-2 text-xs outline-none focus:border-[#5a4bda]"
                    />
                    <select
                      value={selectedBatchId}
                      onChange={(e) => setSelectedBatchId(e.target.value)}
                      className="w-full rounded-lg border bg-background px-3 py-2 text-xs outline-none focus:border-[#5a4bda]"
                    >
                      <option value="">Choose a batch...</option>
                      {pickerBatches.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.playability === 'locked' ? '[Locked] ' : b.playability === 'empty' ? '[Empty] ' : ''}
                          {b.name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={donateBusy || !selectedBatchId}
                      onClick={() => void handleManualDonate()}
                      className="w-full cursor-pointer rounded-lg border border-[#5a4bda] px-3 py-2 text-xs font-semibold text-[#5a4bda] transition hover:bg-[#5a4bda]/10 disabled:opacity-50 dark:text-[#a89eff]"
                    >
                      Donate Selected Batch
                    </button>
                  </div>

                  {myDonated.length > 0 && (
                    <div className="space-y-2 border-t pt-3">
                      <p className="text-[11px] font-semibold text-foreground">
                        Your Donated Batches ({myDonated.length})
                      </p>
                      <div className="max-h-36 space-y-1.5 overflow-y-auto">
                        {myDonated.map((d) => (
                          <div
                            key={d.batchId}
                            className="flex items-center justify-between gap-2 rounded-lg border bg-background px-2.5 py-2"
                          >
                            <span className="truncate text-xs font-medium">{d.batchName}</span>
                            <button
                              type="button"
                              disabled={donateBusy}
                              onClick={() => void handleRemoveDonation(d.batchId)}
                              className="shrink-0 cursor-pointer rounded p-1 text-destructive hover:bg-destructive/10 disabled:opacity-50"
                              title="Stop sharing this batch"
                              aria-label="Stop sharing this batch"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </>
          ) : (
            <form onSubmit={(e) => void handleVgSubmit(e)} className="space-y-3">
              <input
                type="text"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="Mobile number or Email"
                autoComplete="username"
                className="w-full rounded-xl border bg-background px-3.5 py-2.5 text-sm outline-none focus:border-[#5a4bda]"
              />

              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Password"
                  autoComplete="current-password"
                  className="w-full rounded-xl border bg-background px-3.5 py-2.5 pr-10 text-sm outline-none focus:border-[#5a4bda]"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>

              <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-[#5a4bda]/25 bg-[#5a4bda]/5 p-2.5">
                <input
                  type="checkbox"
                  checked={donateOnLogin}
                  onChange={(e) => setDonateOnLogin(e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-[#5a4bda]"
                />
                <span className="text-[11px] leading-snug text-muted-foreground">
                  <strong className="text-foreground">Donate my purchased batches</strong> to help
                  other students (password is never saved).
                </span>
              </label>

              {formError && <p className="text-xs font-medium text-destructive">{formError}</p>}

              <button
                type="submit"
                disabled={submitting}
                className="w-full cursor-pointer rounded-xl bg-[#5a4bda] py-2.5 text-sm font-semibold text-white transition hover:bg-[#4c3ec7] disabled:opacity-60"
              >
                {submitting ? 'Please wait...' : donateOnLogin ? 'Login & Donate Batches' : 'Login'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}

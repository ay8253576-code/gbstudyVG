import {useCallback, useEffect, useMemo, useState, type FormEvent} from 'react';
import {
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  HeartHandshake,
  Layers,
  Lock,
  LogOut,
  RefreshCw,
  Search,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import {BRAND_ICON, BRAND_NAME} from '../lib/vidyagramApi';

interface AdminDonorInfo {
  donorId: string;
  donorName: string;
  donatedAt: number;
  expired: boolean;
}

interface AdminDonatedBatch {
  batchId: string;
  batchName: string;
  image?: string;
  donorCount: number;
  activeDonorCount: number;
  expiredDonorCount: number;
  latestDonatedAt: number;
  donors: AdminDonorInfo[];
}

interface AdminDonatedReport {
  totalBatches: number;
  totalDonations: number;
  expiredDonations: number;
  uniqueDonors: number;
  batches: AdminDonatedBatch[];
}

interface DonorGroup {
  donorId: string;
  donorName: string;
  latestDonatedAt: number;
  isSessionActive: boolean;
  batches: Array<{
    batchId: string;
    batchName: string;
    image?: string;
    donatedAt: number;
    expired: boolean;
  }>;
}

type ModalStage = 'loading' | 'setup' | 'unlock' | 'unlocked';
type ViewTab = 'donors' | 'batches';

function formatDate(ts: number): string {
  if (!ts) return '—';
  try {
    return new Date(ts).toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '—';
  }
}

function getInitials(name: string): string {
  const parts = (name || 'ST').split(/\s+/).filter(Boolean).slice(0, 2);
  return parts.map((p) => p[0]?.toUpperCase() || '').join('') || 'ST';
}

export function AdminDonateModal() {
  const [open, setOpen] = useState(false);
  const [stage, setStage] = useState<ModalStage>('loading');
  const [viewTab, setViewTab] = useState<ViewTab>('donors');
  // Held strictly in JS memory (never localStorage / sessionStorage)
  const [adminToken, setAdminToken] = useState<string>('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [loadingReport, setLoadingReport] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [report, setReport] = useState<AdminDonatedReport | null>(null);
  const [sourceMode, setSourceMode] = useState<'env' | 'claimed' | 'none'>('none');

  const fetchReport = useCallback(async (token: string) => {
    setLoadingReport(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/donated/batches', {
        cache: 'no-store',
        headers: {Authorization: `Bearer ${token}`},
      });
      if (res.status === 401) {
        setAdminToken('');
        setReport(null);
        setStage('unlock');
        setError('Session expired. Please unlock again.');
        return;
      }
      const data = (await res.json().catch(() => null)) as
        | (AdminDonatedReport & {ok?: boolean; error?: string})
        | null;
      if (!res.ok || !data?.ok) {
        setError(data?.error || 'Could not load donated batches.');
        return;
      }
      setReport({
        totalBatches: data.totalBatches || 0,
        totalDonations: data.totalDonations || 0,
        expiredDonations: data.expiredDonations || 0,
        uniqueDonors: data.uniqueDonors || 0,
        batches: Array.isArray(data.batches) ? data.batches : [],
      });
    } catch {
      setError('Network error while loading donated batches.');
    } finally {
      setLoadingReport(false);
    }
  }, []);

  const checkStatus = useCallback(async () => {
    setError(null);
    if (adminToken) {
      setStage('unlocked');
      await fetchReport(adminToken);
      return;
    }
    setStage('loading');
    try {
      const res = await fetch('/api/admin/donated/status', {cache: 'no-store'});
      const data = (await res.json().catch(() => null)) as {
        configured?: boolean;
        source?: 'env' | 'claimed' | 'none';
      } | null;
      if (!res.ok || !data) {
        setStage('unlock');
        setError('Unable to check admin status.');
        return;
      }
      setSourceMode(data.source || 'none');
      setStage(data.configured ? 'unlock' : 'setup');
    } catch {
      setStage('unlock');
      setError('Network error. Please try again.');
    }
  }, [adminToken, fetchReport]);

  useEffect(() => {
    const onOpen = () => {
      setOpen(true);
      void checkStatus();
    };
    window.addEventListener('openAdminDonateModal', onOpen);
    return () => window.removeEventListener('openAdminDonateModal', onOpen);
  }, [checkStatus]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const donorGroups = useMemo<DonorGroup[]>(() => {
    const map = new Map<string, DonorGroup>();
    for (const batch of report?.batches || []) {
      for (const d of batch.donors) {
        let group = map.get(d.donorId);
        if (!group) {
          group = {
            donorId: d.donorId,
            donorName: d.donorName || 'Student',
            latestDonatedAt: d.donatedAt,
            isSessionActive: false,
            batches: [],
          };
          map.set(d.donorId, group);
        }
        if (d.donatedAt > group.latestDonatedAt) group.latestDonatedAt = d.donatedAt;
        if (!d.expired) group.isSessionActive = true;
        group.batches.push({
          batchId: batch.batchId,
          batchName: batch.batchName,
          image: batch.image,
          donatedAt: d.donatedAt,
          expired: d.expired,
        });
      }
    }
    return [...map.values()].sort((a, b) => {
      if (a.isSessionActive !== b.isSessionActive) return a.isSessionActive ? -1 : 1;
      return b.latestDonatedAt - a.latestDonatedAt;
    });
  }, [report]);

  if (!open) return null;

  const handleClose = () => {
    setOpen(false);
    setPassword('');
    setConfirmPassword('');
    setError(null);
  };

  const handleSetup = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const trimmedEmail = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setError('Enter a valid Gmail / email address.');
      return;
    }
    if (password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch('/api/admin/donated/setup', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({email: trimmedEmail, password}),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        token?: string;
        error?: string;
      } | null;
      if (!res.ok || !data?.ok || !data.token) {
        if (res.status === 409) {
          setStage('unlock');
        }
        setError(data?.error || 'Could not save admin credentials.');
        return;
      }
      setAdminToken(data.token);
      setPassword('');
      setConfirmPassword('');
      setSourceMode('claimed');
      setStage('unlocked');
      await fetchReport(data.token);
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleUnlock = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const trimmedEmail = email.trim().toLowerCase();
    if (!trimmedEmail || !password) {
      setError('Enter both email and password.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch('/api/admin/donated/unlock', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({email: trimmedEmail, password}),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        token?: string;
        error?: string;
      } | null;
      if (!res.ok || !data?.ok || !data.token) {
        setError(data?.error || 'Invalid email or password.');
        return;
      }
      setAdminToken(data.token);
      setPassword('');
      setStage('unlocked');
      await fetchReport(data.token);
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLock = async () => {
    const currentToken = adminToken;
    setAdminToken('');
    setReport(null);
    setPassword('');
    setError(null);
    setStage('unlock');
    if (currentToken) {
      try {
        await fetch('/api/admin/donated/lock', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${currentToken}`,
            'X-Requested-With': 'XMLHttpRequest',
          },
        });
      } catch {
        // ignore network error on logout
      }
    }
  };

  const q = searchQuery.trim().toLowerCase();
  const filteredBatches = (report?.batches || []).filter((b) => {
    if (!q) return true;
    return (
      b.batchName.toLowerCase().includes(q) ||
      b.batchId.toLowerCase().includes(q) ||
      b.donors.some(
        (d) => d.donorName.toLowerCase().includes(q) || d.donorId.toLowerCase().includes(q)
      )
    );
  });

  const filteredDonors = donorGroups.filter((g) => {
    if (!q) return true;
    return (
      g.donorName.toLowerCase().includes(q) ||
      g.donorId.toLowerCase().includes(q) ||
      g.batches.some(
        (b) => b.batchName.toLowerCase().includes(q) || b.batchId.toLowerCase().includes(q)
      )
    );
  });

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) handleClose();
      }}
    >
      <div className="relative flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border bg-background shadow-2xl">
        <div className="flex items-center justify-between border-b px-5 py-4">
          <div className="flex items-center gap-3">
            <img
              src={BRAND_ICON}
              alt={BRAND_NAME}
              className="h-9 w-9 rounded-xl border object-cover"
            />
            <div>
              <h2 className="text-base font-bold text-foreground">
                {stage === 'unlocked'
                  ? 'Donated Batches Dashboard'
                  : stage === 'setup'
                    ? 'Claim Admin Unlock'
                    : 'Admin Unlock'}
              </h2>
              <p className="text-xs text-muted-foreground">
                {stage === 'unlocked'
                  ? 'Donor profiles and donated batch counts'
                  : stage === 'setup'
                    ? 'One-time setup to protect the donated batches viewer'
                    : 'Enter admin Gmail and password to unlock'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="cursor-pointer rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="overflow-y-auto p-5">
          {stage === 'loading' && (
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <div className="h-8 w-8 animate-spin rounded-full border-4 border-muted border-t-[#5b4ce2]" />
              <p className="mt-3 text-sm text-muted-foreground">Checking access...</p>
            </div>
          )}

          {stage === 'setup' && (
            <form onSubmit={(e) => void handleSetup(e)} className="mx-auto max-w-md space-y-4">
              <div className="rounded-xl border border-[#5b4ce2]/25 bg-[#5b4ce2]/5 p-3.5 text-xs leading-relaxed text-muted-foreground">
                <div className="flex items-center gap-1.5 font-semibold text-foreground">
                  <ShieldCheck className="h-4 w-4 text-[#5b4ce2] dark:text-indigo-400" />
                  <span>First-time admin setup</span>
                </div>
                <p className="mt-1">
                  Admin credentials are not configured yet. Enter your Gmail and password once to
                  lock this viewer. Your password is stored securely as a salted hash on the server.
                </p>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-foreground">
                  Admin Gmail / Email
                </label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Enter admin email"
                  autoComplete="email"
                  className="w-full rounded-xl border border-input bg-background px-3.5 py-2.5 text-sm outline-none focus:border-[#5b4ce2] focus:ring-2 focus:ring-[#5b4ce2]/15"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-foreground">
                  Password (min 8 chars)
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Create admin password"
                    autoComplete="new-password"
                    className="w-full rounded-xl border border-input bg-background px-3.5 py-2.5 pr-10 text-sm outline-none focus:border-[#5b4ce2] focus:ring-2 focus:ring-[#5b4ce2]/15"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 cursor-pointer text-muted-foreground hover:text-foreground"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-foreground">
                  Confirm Password
                </label>
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter password"
                  autoComplete="new-password"
                  className="w-full rounded-xl border border-input bg-background px-3.5 py-2.5 text-sm outline-none focus:border-[#5b4ce2] focus:ring-2 focus:ring-[#5b4ce2]/15"
                />
              </div>

              {error && <p className="text-xs font-medium text-destructive">{error}</p>}

              <button
                type="submit"
                disabled={submitting}
                className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#5b4ce2] py-3 text-sm font-semibold text-white transition hover:bg-[#4e3fd3] disabled:opacity-60"
              >
                <Lock className="h-4 w-4" />
                <span>{submitting ? 'Claiming & Opening...' : 'Claim & Open Admin'}</span>
              </button>
            </form>
          )}

          {stage === 'unlock' && (
            <form onSubmit={(e) => void handleUnlock(e)} className="mx-auto max-w-md space-y-4">
              <div>
                <label className="mb-1 block text-xs font-semibold text-foreground">
                  Admin Gmail / Email
                </label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Enter admin email"
                  autoComplete="username"
                  className="w-full rounded-xl border border-input bg-background px-3.5 py-2.5 text-sm outline-none focus:border-[#5b4ce2] focus:ring-2 focus:ring-[#5b4ce2]/15"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-foreground">Password</label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter admin password"
                    autoComplete="current-password"
                    className="w-full rounded-xl border border-input bg-background px-3.5 py-2.5 pr-10 text-sm outline-none focus:border-[#5b4ce2] focus:ring-2 focus:ring-[#5b4ce2]/15"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 cursor-pointer text-muted-foreground hover:text-foreground"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              {error && <p className="text-xs font-medium text-destructive">{error}</p>}

              <button
                type="submit"
                disabled={submitting}
                className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#5b4ce2] py-3 text-sm font-semibold text-white transition hover:bg-[#4e3fd3] disabled:opacity-60"
              >
                <Lock className="h-4 w-4" />
                <span>{submitting ? 'Verifying...' : 'Sign In to Admin'}</span>
              </button>
            </form>
          )}

          {stage === 'unlocked' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                  <CheckCircle2 className="h-4 w-4" />
                  <span>
                    Unlocked ({sourceMode === 'env' ? 'Server Secret' : 'Verified Admin'})
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void fetchReport(adminToken)}
                    disabled={loadingReport}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium hover:bg-muted disabled:opacity-60"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${loadingReport ? 'animate-spin' : ''}`} />
                    <span>Refresh</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleLock()}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-destructive/30 px-2.5 py-1.5 text-xs font-medium text-destructive hover:bg-destructive/10"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    <span>Lock</span>
                  </button>
                </div>
              </div>

              {error && <p className="text-xs font-medium text-destructive">{error}</p>}

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-gray-800 dark:bg-gray-800/60">
                  <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                    <span>Donated Batches</span>
                    <HeartHandshake className="h-4 w-4 text-[#5b4ce2] dark:text-indigo-400" />
                  </div>
                  <p className="mt-1 text-xl font-extrabold text-slate-900 dark:text-white">
                    {report?.totalBatches ?? 0}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-gray-800 dark:bg-gray-800/60">
                  <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                    <span>Active Sessions</span>
                    <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                  </div>
                  <p className="mt-1 text-xl font-extrabold text-slate-900 dark:text-white">
                    {report?.totalDonations ?? 0}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-gray-800 dark:bg-gray-800/60">
                  <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                    <span>Unique Donors</span>
                    <Users className="h-4 w-4 text-sky-500" />
                  </div>
                  <p className="mt-1 text-xl font-extrabold text-slate-900 dark:text-white">
                    {report?.uniqueDonors ?? 0}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-gray-800 dark:bg-gray-800/60">
                  <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                    <span>Expired</span>
                    <Clock className="h-4 w-4 text-amber-500" />
                  </div>
                  <p className="mt-1 text-xl font-extrabold text-slate-900 dark:text-white">
                    {report?.expiredDonations ?? 0}
                  </p>
                </div>
              </div>

              <div className="flex flex-col gap-3 sm:flex-row">
                <div className="inline-flex shrink-0 rounded-xl border border-slate-200 bg-slate-100 p-1 dark:border-gray-700 dark:bg-gray-800">
                  <button
                    type="button"
                    onClick={() => setViewTab('donors')}
                    className={`cursor-pointer rounded-lg px-3 py-1.5 text-xs font-bold transition-colors ${
                      viewTab === 'donors'
                        ? 'bg-white text-[#5b4ce2] shadow-2xs dark:bg-gray-900 dark:text-indigo-400'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                    }`}
                  >
                    Donors ({donorGroups.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewTab('batches')}
                    className={`cursor-pointer rounded-lg px-3 py-1.5 text-xs font-bold transition-colors ${
                      viewTab === 'batches'
                        ? 'bg-white text-[#5b4ce2] shadow-2xs dark:bg-gray-900 dark:text-indigo-400'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                    }`}
                  >
                    Batches ({report?.batches.length ?? 0})
                  </button>
                </div>

                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search by donor name, user ID, or donated batch..."
                    className="w-full rounded-xl border border-slate-200 bg-white py-2 pl-10 pr-4 text-sm text-slate-900 outline-none focus:ring-2 focus:ring-[#5b4ce2] dark:border-gray-700 dark:bg-gray-800 dark:text-white"
                  />
                </div>
              </div>

              {loadingReport && !report ? (
                <div className="py-10 text-center text-sm text-muted-foreground">
                  Loading donor records...
                </div>
              ) : viewTab === 'donors' ? (
                filteredDonors.length === 0 ? (
                  <div className="space-y-2 rounded-2xl border border-dashed border-slate-300 p-10 text-center dark:border-gray-700">
                    <HeartHandshake className="mx-auto h-8 w-8 text-slate-400" />
                    <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                      {searchQuery.trim()
                        ? 'No donors matched your search.'
                        : 'No student batch donations recorded yet.'}
                    </p>
                    <p className="mx-auto max-w-md text-xs text-slate-500 dark:text-slate-400">
                      When students opt in to donate their purchased batches, their donor profiles
                      and donated courses will appear here.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-4">
                    {filteredDonors.map((donor) => (
                      <div
                        key={donor.donorId}
                        className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs dark:border-gray-800 dark:bg-gray-800/40"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/80 px-4 py-3.5 dark:border-gray-800 dark:bg-gray-800/80">
                          <div className="flex min-w-0 items-center gap-3">
                            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#5b4ce2] to-indigo-600 text-xs font-bold text-white">
                              {getInitials(donor.donorName)}
                            </div>
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <h3 className="truncate text-sm font-bold text-slate-900 dark:text-white">
                                  {donor.donorName}
                                </h3>
                                <span className="inline-flex items-center gap-1 rounded-full bg-slate-200/80 px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-700 dark:bg-gray-700 dark:text-slate-200">
                                  ID: {donor.donorId.slice(0, 10)}
                                </span>
                              </div>
                              <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                                <Clock className="h-3 w-3" />
                                <span>Last synced: {formatDate(donor.latestDonatedAt)}</span>
                              </div>
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-2">
                            <span
                              className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${
                                donor.isSessionActive
                                  ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                                  : 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                              }`}
                            >
                              {donor.isSessionActive ? 'Active' : 'Session Expired'}
                            </span>
                            <span className="rounded-full bg-[#5b4ce2]/10 px-2.5 py-1 text-[11px] font-bold text-[#5b4ce2] dark:bg-[#5b4ce2]/25 dark:text-indigo-300">
                              {donor.batches.length}{' '}
                              {donor.batches.length === 1 ? 'Batch' : 'Batches'}
                            </span>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 gap-2.5 p-3.5 sm:grid-cols-2">
                          {donor.batches.map((b) => (
                            <div
                              key={`${donor.donorId}-${b.batchId}`}
                              className="flex items-center gap-3 rounded-xl border border-slate-200/80 bg-slate-50/50 p-2.5 dark:border-gray-700/70 dark:bg-gray-900/40"
                            >
                              {b.image ? (
                                <img
                                  src={b.image}
                                  alt={b.batchName}
                                  referrerPolicy="no-referrer"
                                  className="h-11 w-14 shrink-0 rounded-lg border object-cover"
                                />
                              ) : (
                                <div className="grid h-11 w-14 shrink-0 place-items-center rounded-lg border bg-[#5b4ce2]/10 text-[#5b4ce2]">
                                  <Layers className="h-4 w-4" />
                                </div>
                              )}
                              <div className="min-w-0 flex-1">
                                <p className="truncate text-xs font-bold text-slate-900 dark:text-white">
                                  {b.batchName}
                                </p>
                                <div className="mt-0.5 flex items-center gap-2 text-[10px]">
                                  <span
                                    className={`font-semibold ${
                                      b.expired
                                        ? 'text-amber-600 dark:text-amber-400'
                                        : 'text-emerald-600 dark:text-emerald-400'
                                    }`}
                                  >
                                    {b.expired ? 'Expired' : 'Active'}
                                  </span>
                                  <span className="truncate font-mono text-slate-400">
                                    {b.batchId.slice(0, 8)}
                                  </span>
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )
              ) : filteredBatches.length === 0 ? (
                <div className="space-y-2 rounded-2xl border border-dashed border-slate-300 p-10 text-center dark:border-gray-700">
                  <HeartHandshake className="mx-auto h-8 w-8 text-slate-400" />
                  <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                    {searchQuery.trim()
                      ? 'No matching donated batches.'
                      : 'No batches donated yet.'}
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {filteredBatches.map((batch) => (
                    <div
                      key={batch.batchId}
                      className="rounded-xl border border-slate-200 bg-white p-3.5 transition hover:border-[#5b4ce2]/40 dark:border-gray-800 dark:bg-gray-800/40"
                    >
                      <div className="flex items-start gap-3">
                        {batch.image ? (
                          <img
                            src={batch.image}
                            alt={batch.batchName}
                            referrerPolicy="no-referrer"
                            className="h-12 w-16 shrink-0 rounded-lg border object-cover"
                          />
                        ) : (
                          <div className="grid h-12 w-16 shrink-0 place-items-center rounded-lg border bg-[#5b4ce2]/10 text-[#5b4ce2]">
                            <HeartHandshake className="h-5 w-5" />
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <p className="text-sm font-bold leading-snug text-slate-900 dark:text-white">
                              {batch.batchName}
                            </p>
                            <span className="shrink-0 rounded-full bg-[#5b4ce2] px-2.5 py-0.5 text-[11px] font-semibold text-white">
                              {batch.activeDonorCount} active
                              {batch.expiredDonorCount > 0
                                ? ` · ${batch.expiredDonorCount} exp`
                                : ''}
                            </span>
                          </div>
                          <p className="mt-0.5 truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
                            ID: {batch.batchId}
                          </p>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

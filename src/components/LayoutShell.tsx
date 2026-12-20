import {useEffect, useRef, useState, type ReactNode} from 'react';
import {
  ArrowLeft,
  BookOpen,
  ClipboardList,
  HeartHandshake,
  History,
  Layers,
  LogIn,
  Mail,
  Menu,
  Monitor,
  Moon,
  Radio,
  Sparkles,
  Sun,
  User,
  UserCheck,
  X,
} from 'lucide-react';
import {BRAND_ICON, BRAND_NAME} from '../lib/vidyagramApi';
import {applyTheme, getSavedTheme} from '../lib/storage';
import type {ThemeMode} from '../lib/types';
import {useAuth} from './AuthContext';

interface LayoutShellProps {
  pathname: string;
  onNavigate: (to: string) => void;
  onBack: () => void;
  children: ReactNode;
}

const FULLSCREEN_PREFIXES = ['/study/nexttoppers/player', '/pdf-viewer', '/test'];

export function LayoutShell({pathname, onNavigate, onBack, children}: LayoutShellProps) {
  const {user, vgSession, openLoginModal} = useAuth();
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [theme, setTheme] = useState<ThemeMode>(() => getSavedTheme());
  const [themeMenuOpen, setThemeMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const iconTapRef = useRef<{count: number; lastTap: number}>({count: 0, lastTap: 0});

  const handleBrandIconTap = () => {
    const now = Date.now();
    if (now - iconTapRef.current.lastTap > 2500) {
      iconTapRef.current.count = 0;
    }
    iconTapRef.current.lastTap = now;
    iconTapRef.current.count += 1;
    if (iconTapRef.current.count >= 10) {
      iconTapRef.current.count = 0;
      setIsMobileMenuOpen(false);
      window.dispatchEvent(new Event('openAdminDonateModal'));
    }
  };

  const isLoggedIn = Boolean(user || vgSession.linked);
  const accountLabel = user?.displayName || vgSession.name || user?.email?.split('@')[0] || 'Account';

  useEffect(() => {
    applyTheme(theme);
    if (theme !== 'SYSTEM') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = () => applyTheme('SYSTEM');
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, [theme]);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setThemeMenuOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, []);

  useEffect(() => {
    setIsMobileMenuOpen(false);
  }, [pathname]);

  const isFullscreenRoute = FULLSCREEN_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );

  if (isFullscreenRoute) {
    return (
      <div className="nt-shimmer-scope min-h-screen w-full max-w-full overflow-x-hidden bg-background">
        {children}
      </div>
    );
  }

  const navItems = [
    {
      id: 'study',
      text: 'Study',
      href: '/',
      icon: BookOpen,
      active: pathname === '/' || pathname === '/study' || pathname === '/study/',
    },
    {
      id: 'batches',
      text: 'All Batches',
      href: '/study/nexttoppers',
      icon: Layers,
      active:
        pathname === '/study/nexttoppers' ||
        pathname.startsWith('/study/nexttoppers/') ||
        pathname.startsWith('/batch/'),
    },
    {
      id: 'live',
      text: 'Live Classes',
      href: '/live',
      icon: Radio,
      active: pathname === '/live',
    },
    {
      id: 'tests',
      text: 'Tests',
      href: '/tests',
      icon: ClipboardList,
      active: pathname === '/tests' || pathname.startsWith('/test/'),
    },
    {
      id: 'mybatches',
      text: 'My Batches',
      href: '/study/mybatches',
      icon: UserCheck,
      active: pathname === '/study/mybatches',
    },
    {
      id: 'history',
      text: 'History',
      href: '/history',
      icon: History,
      active: pathname === '/history',
    },
    {
      id: 'contact',
      text: 'Contact Us',
      href: '/contact',
      icon: Mail,
      active: pathname === '/contact',
    },
  ];

  const showBackButton = pathname !== '/' && pathname !== '/study' && pathname !== '/study/';

  return (
    <div className="nt-shimmer-scope flex min-h-screen w-full max-w-full overflow-x-hidden bg-background text-foreground">
      {isMobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/50 xl:hidden"
          onClick={() => setIsMobileMenuOpen(false)}
        />
      )}

      <aside
        className={`z-50 w-64 border-r bg-background shadow-md transition-transform duration-200 ease-in-out ${
          isMobileMenuOpen
            ? 'fixed top-0 left-0 h-full translate-x-0'
            : 'fixed top-0 left-0 h-full -translate-x-full'
        } xl:fixed xl:top-0 xl:left-0 xl:z-40 xl:h-screen xl:translate-x-0`}
      >
        <div className="sticky top-0 z-10 flex items-center justify-between border-b bg-background p-4">
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="flex items-center gap-3 text-left"
          >
            <div
              onClick={(e) => {
                e.stopPropagation();
                handleBrandIconTap();
              }}
              className="h-10 w-10 shrink-0 select-none overflow-hidden rounded-full border bg-muted"
            >
              <img
                src={BRAND_ICON}
                alt={`${BRAND_NAME} logo`}
                draggable={false}
                className="h-full w-full object-cover"
              />
            </div>
            <span className="font-semibold tracking-tight text-foreground">{BRAND_NAME}</span>
            <Sparkles className="h-5 w-5 text-[#5a4bda]" />
          </button>
          <button
            type="button"
            onClick={() => setIsMobileMenuOpen(false)}
            className="rounded-md p-1.5 text-muted-foreground hover:bg-muted xl:hidden"
            aria-label="Close navigation"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav className="flex h-[calc(100vh-5rem)] flex-col justify-between overflow-y-auto p-2">
          <div className="space-y-2">
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onNavigate(item.href)}
                  className={`flex w-full cursor-pointer items-center gap-3 rounded-lg px-4 py-3 text-left text-sm transition-colors duration-200 ${
                    item.active
                      ? 'bg-foreground/90 font-medium text-background'
                      : 'text-foreground hover:bg-foreground/10'
                  }`}
                >
                  <Icon
                    className={`h-5 w-5 flex-shrink-0 ${
                      item.active ? 'text-background' : 'text-[#5a4bda] dark:text-[#7c6ef6]'
                    }`}
                  />
                  <span>{item.text}</span>
                </button>
              );
            })}
          </div>

          <div className="space-y-1 border-t pt-2">
            <button
              type="button"
              onClick={() => {
                setIsMobileMenuOpen(false);
                openLoginModal('vidyagram');
              }}
              className="flex w-full cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-left text-sm font-medium text-[#5a4bda] transition-colors hover:bg-[#5a4bda]/10 dark:text-[#a89eff]"
            >
              <div className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[#5a4bda]/15">
                <HeartHandshake className="h-4 w-4" />
              </div>
              <span className="min-w-0 flex-1 truncate">Donate Batch</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setIsMobileMenuOpen(false);
                openLoginModal('vidyagram');
              }}
              className="flex w-full cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm font-medium text-foreground transition-colors hover:bg-foreground/10"
            >
              {user?.photoURL ? (
                <img
                  src={user.photoURL}
                  alt={accountLabel}
                  referrerPolicy="no-referrer"
                  className="h-7 w-7 shrink-0 rounded-full border object-cover"
                />
              ) : (
                <div className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[#5a4bda]/15 text-[#5a4bda] dark:text-[#7c6ef6]">
                  {isLoggedIn ? <User className="h-4 w-4" /> : <LogIn className="h-4 w-4" />}
                </div>
              )}
              <span className="min-w-0 flex-1 truncate">
                {isLoggedIn ? accountLabel : 'Student Login'}
              </span>
            </button>
          </div>
        </nav>
      </aside>

      <div className="flex min-w-0 w-full max-w-full flex-1 flex-col xl:ml-64">
        <header className="sticky top-0 z-30 flex items-center justify-between border-b bg-background/80 p-2 backdrop-blur divshadow sm:p-4">
          <div className="flex items-center gap-2 rounded-lg py-1 sm:px-2">
            <button
              type="button"
              onClick={() => setIsMobileMenuOpen((v) => !v)}
              className="inline-flex h-10 w-10 items-center justify-center rounded-md hover:bg-accent hover:text-accent-foreground xl:hidden"
              aria-label="Open menu"
            >
              <Menu className="h-6 w-6" />
            </button>
            {showBackButton && (
              <button
                type="button"
                onClick={onBack}
                className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm font-medium hover:bg-accent"
              >
                <ArrowLeft className="h-5 w-5" />
                <span>Back</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => openLoginModal('vidyagram')}
              className="inline-flex cursor-pointer items-center gap-2 rounded-lg border bg-background px-3 py-1.5 text-xs font-semibold text-foreground transition-colors hover:bg-accent"
            >
              {user?.photoURL ? (
                <img
                  src={user.photoURL}
                  alt={accountLabel}
                  referrerPolicy="no-referrer"
                  className="h-5 w-5 rounded-full object-cover"
                />
              ) : isLoggedIn ? (
                <User className="h-4 w-4 text-[#5a4bda] dark:text-[#29ff94]" />
              ) : (
                <LogIn className="h-4 w-4 text-[#5a4bda] dark:text-[#29ff94]" />
              )}
              <span className="max-w-[110px] truncate">
                {isLoggedIn ? accountLabel : 'Login'}
              </span>
            </button>

            <div ref={menuRef} className="relative">
              <button
                type="button"
                onClick={() => setThemeMenuOpen((v) => !v)}
                className="flex items-center gap-2 rounded-md p-2 hover:bg-muted"
                aria-label="Theme settings"
              >
                {theme === 'LIGHT' ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
              </button>

            {themeMenuOpen && (
              <div className="absolute right-0 mt-2 w-56 overflow-hidden rounded-md border bg-popover p-1 text-popover-foreground shadow-md">
                <button
                  type="button"
                  onClick={() => {
                    setTheme('LIGHT');
                    setThemeMenuOpen(false);
                  }}
                  className={`flex w-full cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm transition-colors hover:bg-accent hover:text-accent-foreground ${
                    theme === 'LIGHT' ? 'bg-accent font-medium' : ''
                  }`}
                >
                  <Sun className="h-4 w-4" />
                  <span>Light</span>
                </button>
                <div className="-mx-1 my-1 h-px bg-muted" />
                <button
                  type="button"
                  onClick={() => {
                    setTheme('DARK');
                    setThemeMenuOpen(false);
                  }}
                  className={`flex w-full cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm transition-colors hover:bg-accent hover:text-accent-foreground ${
                    theme === 'DARK' ? 'bg-accent font-medium' : ''
                  }`}
                >
                  <Moon className="h-4 w-4" />
                  <span>Dark</span>
                </button>
                <div className="-mx-1 my-1 h-px bg-muted" />
                <button
                  type="button"
                  onClick={() => {
                    setTheme('SYSTEM');
                    setThemeMenuOpen(false);
                  }}
                  className={`flex w-full cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm transition-colors hover:bg-accent hover:text-accent-foreground ${
                    theme === 'SYSTEM' ? 'bg-accent font-medium' : ''
                  }`}
                >
                  <Monitor className="h-4 w-4" />
                  <span>System</span>
                </button>
              </div>
            )}
            </div>
          </div>
        </header>

        <main className="min-w-0 w-full max-w-full flex-1 overflow-x-hidden">{children}</main>
      </div>
    </div>
  );
}

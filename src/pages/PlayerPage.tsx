import Hls from 'hls.js';
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  ArrowLeft,
  EllipsisVertical,
  Maximize,
  Minimize,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Settings,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {useAuth} from '../components/AuthContext';
import {
  decodeProxyTargetUrl,
  isAppxIframePlayerUrl,
  isBlockedStreamUrl,
  isDirectVideoUrl,
  isHlsUrl,
  normalizePlayableCandidate,
  resolveVideoDetails,
  scorePlayableUrl,
  toPlayerPageProxyUrl,
} from '../lib/vidyagramApi';

interface PlayerPageProps {
  query: URLSearchParams;
  onBack: () => void;
}

interface QualityOption {
  id: number | 'auto';
  label: string;
}

function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function RadioDot({selected}: {selected: boolean}) {
  return (
    <span
      className={`grid h-5 w-5 shrink-0 place-items-center rounded-full border ${
        selected ? 'border-white bg-white' : 'border-white/45'
      }`}
    >
      {selected && <span className="h-2 w-2 rounded-full bg-[#17171c]" />}
    </span>
  );
}

export function PlayerPage({query, onBack}: PlayerPageProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const moreRef = useRef<HTMLDivElement>(null);
  const settingsRef = useRef<HTMLDivElement>(null);
  const prevVolRef = useRef(1);
  const resumeAtRef = useRef<number>(0);
  const autoRefreshAttemptsRef = useRef<number>(0);
  const fallbackIframeRef = useRef<string | null>(null);

  const batchId = query.get('batchId') || '';
  const subjectId = query.get('subjectId') || '';
  const chapterId = query.get('chapterId') || '';
  const videoId = query.get('videoId') || query.get('id') || '';
  const videoToken = query.get('token') || '';
  const directQueryUrl = query.get('url') || '';
  const lectureTitle = query.get('title') || 'Lecture';
  const queryIsLive = query.get('live') === '1';
  const startTime = useMemo(() => {
    const n = Number(query.get('start') || 0);
    return Number.isFinite(n) && n > 0 && n < 1e9 ? n : 0;
  }, [query]);

  const [candidates, setCandidates] = useState<string[]>([]);
  const [candidateIdx, setCandidateIdx] = useState(0);
  const [iframePlayerUrl, setIframePlayerUrl] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const [loading, setLoading] = useState(true);
  const [buffering, setBuffering] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [playing, setPlaying] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [volume, setVolume] = useState(() => {
    const saved = Number.parseFloat(localStorage.getItem('videoVolume') || '');
    return Number.isFinite(saved) ? Math.min(1, Math.max(0, saved)) : 1;
  });
  const [rate, setRate] = useState(1);
  const [qualities, setQualities] = useState<QualityOption[]>([]);
  const [selectedQuality, setSelectedQuality] = useState<number | 'auto'>('auto');

  const {vgSession, openLoginModal} = useAuth();
  const [controlsVisible, setControlsVisible] = useState(true);
  const [isLiveStream, setIsLiveStream] = useState(queryIsLive);
  const [authRequired, setAuthRequired] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsPanel, setSettingsPanel] = useState<'main' | 'speed' | 'quality'>('main');

  useEffect(() => {
    autoRefreshAttemptsRef.current = 0;
    setIsLiveStream(queryIsLive);
    setAuthRequired(false);
  }, [batchId, videoId, directQueryUrl, queryIsLive]);

  useEffect(() => {
    if (vgSession.linked && authRequired) {
      setAuthRequired(false);
      setErrorMsg(null);
      setReloadNonce((n) => n + 1);
    }
  }, [vgSession.linked, authRequired]);

  // Resolve video URLs from Vidyagram CDS / Appx backend
  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setErrorMsg(null);
      setAuthRequired(false);
      setCandidates([]);
      setCandidateIdx(0);
      setIframePlayerUrl(null);

      const rawUrls: string[] = [];
      let fallbackPlayer = '';
      let videoAuthRequired = false;
      let videoAuthMsg = '';

      if (directQueryUrl) {
        rawUrls.push(directQueryUrl);
      }

      if (batchId && videoId) {
        const res = await resolveVideoDetails({
          batchId,
          subjectId,
          chapterId,
          videoId,
          videoToken: videoToken || undefined,
          force: reloadNonce > 0,
        });
        if (res?.auth_required) {
          videoAuthRequired = true;
          videoAuthMsg = res.message || '';
        } else if (res) {
          if (res.video_url) rawUrls.push(res.video_url);
          if (Array.isArray(res.video_urls)) rawUrls.push(...res.video_urls);
          if (Array.isArray(res.appx_video_urls)) rawUrls.push(...res.appx_video_urls);
          fallbackPlayer = res.player_url || res.alt_player_url || '';
        }
      }

      if (!videoAuthRequired && videoToken && /^https?:\/\//i.test(videoToken)) {
        rawUrls.push(videoToken);
      }

      if (cancelled) return;

      const playable = Array.from(
        new Set(
          rawUrls
            .map((u) => normalizePlayableCandidate(u))
            .filter(
              (u) =>
                Boolean(u) &&
                !isBlockedStreamUrl(u) &&
                (isDirectVideoUrl(u) || /(youtube\.com|youtu\.be)/i.test(u))
            )
        )
      ).sort((a, b) => scorePlayableUrl(b) - scorePlayableUrl(a));

      if (playable.length > 0) {
        fallbackIframeRef.current =
          fallbackPlayer && isAppxIframePlayerUrl(fallbackPlayer)
            ? toPlayerPageProxyUrl(fallbackPlayer)
            : null;
        setCandidates(playable);
        return;
      }

      if (fallbackPlayer && isAppxIframePlayerUrl(fallbackPlayer)) {
        setIframePlayerUrl(toPlayerPageProxyUrl(fallbackPlayer));
        setLoading(false);
        return;
      }

      if (videoAuthRequired) {
        setAuthRequired(true);
        setErrorMsg(
          videoAuthMsg || 'Sign in with your mobile/password Course Account to watch this lecture.'
        );
        setLoading(false);
        return;
      }

      setErrorMsg('Playable video link is unavailable for this lecture.');
      setLoading(false);
    })();

    return () => {
      cancelled = true;
    };
  }, [batchId, subjectId, chapterId, videoId, videoToken, directQueryUrl, reloadNonce]);

  const activeUrl = candidates[Math.min(candidateIdx, Math.max(0, candidates.length - 1))] || '';
  const decodedActiveUrl = useMemo(() => decodeProxyTargetUrl(activeUrl), [activeUrl]);
  const isYoutube = /(youtube\.com|youtu\.be)/i.test(decodedActiveUrl);
  const youtubeEmbed = useMemo(() => {
    if (!isYoutube) return '';
    const match = decodedActiveUrl.match(/(?:v=|youtu\.be\/|embed\/|live\/|shorts\/)([A-Za-z0-9_-]{6,})/);
    return match?.[1]
      ? `https://www.youtube.com/embed/${match[1]}?autoplay=1&rel=0&enablejsapi=1`
      : decodedActiveUrl;
  }, [decodedActiveUrl, isYoutube]);

  // Auto-hide controls timer
  const clearHideTimer = useCallback(() => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  const scheduleHide = useCallback(() => {
    clearHideTimer();
    if (!playing || moreOpen || settingsOpen) return;
    hideTimerRef.current = window.setTimeout(() => {
      setControlsVisible(false);
    }, 3000);
  }, [clearHideTimer, playing, moreOpen, settingsOpen]);

  const wakeControls = useCallback(() => {
    setControlsVisible(true);
    scheduleHide();
  }, [scheduleHide]);

  useEffect(() => {
    if (playing) scheduleHide();
    else clearHideTimer();
    return clearHideTimer;
  }, [playing, scheduleHide, clearHideTimer]);

  // Volume persistence
  useEffect(() => {
    if (videoRef.current) videoRef.current.volume = volume;
    try {
      localStorage.setItem('videoVolume', String(volume));
    } catch {
      // ignore
    }
  }, [volume]);

  // Close menus on outside click
  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (moreRef.current && !moreRef.current.contains(target)) setMoreOpen(false);
      if (settingsRef.current && !settingsRef.current.contains(target)) {
        setSettingsOpen(false);
        setSettingsPanel('main');
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, []);

  // Fullscreen listener
  useEffect(() => {
    const onFs = () => setFullscreen(document.fullscreenElement === containerRef.current);
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  // Attach HLS / Native video
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !activeUrl || isYoutube || iframePlayerUrl) return;

    let cancelled = false;
    let hls: Hls | null = null;
    let bufTimer: number | null = null;

    setLoading(true);
    setBuffering(false);
    setErrorMsg(null);
    setCurrentTime(0);
    setDuration(0);
    setBufferedEnd(0);
    setQualities([]);
    setSelectedQuality('auto');

    const onPlay = () => setPlaying(true);
    const onPause = () => {
      setPlaying(false);
      setControlsVisible(true);
    };
    const onPlaying = () => {
      setLoading(false);
      setBuffering(false);
    };
    const onWaiting = () => setBuffering(true);
    const onTime = () => {
      const ct = video.currentTime || 0;
      setCurrentTime(ct);
      if (ct > 1) resumeAtRef.current = ct;
    };
    const onDur = () => {
      if (video.duration === Infinity) {
        setIsLiveStream(true);
      } else if (Number.isFinite(video.duration) && video.duration > 0) {
        setDuration(video.duration);
      }
    };
    const onRate = () => setRate(video.playbackRate || 1);
    const onLoadedMeta = () => {
      setLoading(false);
      const targetStart = resumeAtRef.current > 1 ? resumeAtRef.current : startTime;
      if (targetStart > 0 && video.currentTime < 2) {
        try {
          video.currentTime = targetStart;
        } catch {
          // ignore
        }
      }
      resumeAtRef.current = 0;
      video.play().catch(() => {
        video.muted = true;
        setVolume(0);
        video.play().catch(() => {});
      });
    };

    const handleStreamFailure = () => {
      if (cancelled) return;
      if (candidateIdx + 1 < candidates.length) {
        setCandidateIdx((i) => i + 1);
      } else if (batchId && videoId && autoRefreshAttemptsRef.current < 2) {
        // Refresh signed stream URL seamlessly on token expiration
        autoRefreshAttemptsRef.current += 1;
        setReloadNonce((n) => n + 1);
      } else if (fallbackIframeRef.current) {
        setIframePlayerUrl(fallbackIframeRef.current);
        setLoading(false);
      } else {
        setLoading(false);
        setBuffering(false);
        setErrorMsg('Video could not be loaded.');
      }
    };

    const onVideoError = () => {
      handleStreamFailure();
    };

    video.addEventListener('play', onPlay);
    video.addEventListener('pause', onPause);
    video.addEventListener('playing', onPlaying);
    video.addEventListener('waiting', onWaiting);
    video.addEventListener('timeupdate', onTime);
    video.addEventListener('loadedmetadata', onLoadedMeta);
    video.addEventListener('durationchange', onDur);
    video.addEventListener('ratechange', onRate);

    const hlsMode = isHlsUrl(activeUrl);
    if (hlsMode && Hls.isSupported()) {
      hls = new Hls({
        enableWorker: true,
        lowLatencyMode: queryIsLive,
        autoStartLoad: true,
        startLevel: 0,
        capLevelToPlayerSize: false,
        startFragPrefetch: true,
        maxBufferLength: 15,
        maxMaxBufferLength: 45,
        fragLoadingMaxRetry: 6,
        manifestLoadingMaxRetry: 4,
        levelLoadingMaxRetry: 4,
      });
      hlsRef.current = hls;
      hls.loadSource(activeUrl);
      hls.attachMedia(video);

      hls.on(Hls.Events.LEVEL_LOADED, (_evt, data) => {
        if (cancelled) return;
        if (data?.details?.live) {
          setIsLiveStream(true);
        }
      });

      hls.on(Hls.Events.MANIFEST_PARSED, (_evt, data) => {
        if (cancelled || !hls) return;
        const levels = (data?.levels || hls.levels || [])
          .map((lvl, idx) => ({
            id: idx,
            height: Number(lvl?.height) || 0,
            label: lvl?.height ? `${lvl.height}p` : `Level ${idx + 1}`,
          }))
          .filter((lvl) => lvl.height > 0);
        const deduped = Array.from(new Map(levels.map((l) => [l.height, l])).values()).sort(
          (a, b) => a.height - b.height
        );
        setQualities(deduped.map(({id, label}) => ({id, label})));
        setLoading(false);
      });

      let fatalRetries = 0;
      hls.on(Hls.Events.ERROR, (_evt, data) => {
        if (cancelled || !hls || !data?.fatal) return;
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR && fatalRetries < 2) {
          fatalRetries += 1;
          hls.startLoad();
          return;
        }
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR && fatalRetries < 2) {
          fatalRetries += 1;
          hls.recoverMediaError();
          return;
        }
        handleStreamFailure();
      });
    } else {
      video.addEventListener('error', onVideoError);
      video.src = activeUrl;
      video.load();
    }

    bufTimer = window.setInterval(() => {
      const buf = video.buffered;
      const ct = video.currentTime;
      let end = ct;
      for (let i = 0; i < buf.length; i += 1) {
        if (ct >= buf.start(i) && ct <= buf.end(i)) {
          end = buf.end(i);
          break;
        }
      }
      setBufferedEnd(end);
    }, 500);

    return () => {
      cancelled = true;
      if (bufTimer !== null) window.clearInterval(bufTimer);
      video.removeEventListener('play', onPlay);
      video.removeEventListener('pause', onPause);
      video.removeEventListener('playing', onPlaying);
      video.removeEventListener('waiting', onWaiting);
      video.removeEventListener('timeupdate', onTime);
      video.removeEventListener('loadedmetadata', onLoadedMeta);
      video.removeEventListener('durationchange', onDur);
      video.removeEventListener('ratechange', onRate);
      video.removeEventListener('error', onVideoError);
      if (hls) {
        hls.destroy();
        if (hlsRef.current === hls) hlsRef.current = null;
      }
      video.pause();
      video.removeAttribute('src');
      video.load();
    };
  }, [activeUrl, batchId, videoId, candidateIdx, candidates.length, isYoutube, iframePlayerUrl, startTime, queryIsLive]);

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) v.play().catch(() => {});
    else v.pause();
  }, []);

  const seekBy = useCallback(
    (delta: number) => {
      const v = videoRef.current;
      if (!v) return;
      const seekEnd =
        duration > 0
          ? duration
          : Number.isFinite(v.duration)
            ? v.duration
            : v.seekable.length > 0
              ? v.seekable.end(v.seekable.length - 1)
              : v.currentTime + Math.max(0, delta);
      const next = Math.min(seekEnd, Math.max(0, v.currentTime + delta));
      v.currentTime = next;
      setCurrentTime(next);
    },
    [duration]
  );

  const jumpToLiveEdge = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    const hlsPos = hlsRef.current?.liveSyncPosition;
    const target =
      typeof hlsPos === 'number' && Number.isFinite(hlsPos)
        ? hlsPos
        : v.seekable.length > 0
          ? v.seekable.end(v.seekable.length - 1)
          : v.currentTime;
    v.currentTime = target;
    setCurrentTime(target);
    if (v.paused) v.play().catch(() => {});
  }, []);

  const toggleMute = useCallback(() => {
    if (volume > 0) {
      prevVolRef.current = volume;
      setVolume(0);
      if (videoRef.current) videoRef.current.muted = true;
    } else {
      const restored = prevVolRef.current || 1;
      setVolume(restored);
      if (videoRef.current) {
        videoRef.current.muted = false;
        videoRef.current.volume = restored;
      }
    }
  }, [volume]);

  const toggleFullscreen = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    if (document.fullscreenElement === el) {
      document.exitFullscreen().catch(() => {});
    } else {
      el.requestFullscreen().catch(() => {});
    }
  }, []);

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t?.matches('input, textarea, select, button')) return;
      if (e.key === ' ') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        seekBy(-10);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        seekBy(10);
      } else if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        toggleFullscreen();
      } else if (e.key.toLowerCase() === 'm') {
        e.preventDefault();
        toggleMute();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [togglePlay, seekBy, toggleFullscreen, toggleMute]);

  const selectSpeed = (nextRate: number) => {
    if (videoRef.current) videoRef.current.playbackRate = nextRate;
    setRate(nextRate);
    setSettingsPanel('main');
  };

  const selectQuality = (id: number | 'auto') => {
    setSelectedQuality(id);
    if (hlsRef.current) {
      hlsRef.current.currentLevel = id === 'auto' ? -1 : id;
    }
    setSettingsPanel('main');
  };

  if (iframePlayerUrl || isYoutube) {
    return (
      <div className="relative h-[100dvh] w-full overflow-hidden bg-black text-white">
        <header className="absolute inset-x-0 top-0 z-30 flex items-center justify-between bg-gradient-to-b from-black/80 to-transparent p-4">
          <button
            type="button"
            onClick={onBack}
            className="flex h-10 w-10 items-center justify-center rounded-full bg-black/50 text-white hover:bg-black/75"
            aria-label="Go back"
          >
            <ArrowLeft className="h-6 w-6" />
          </button>
          <span className="max-w-[70%] truncate text-sm font-medium text-white/90">
            {lectureTitle}
          </span>
          <div className="w-10" />
        </header>
        <iframe
          src={isYoutube ? youtubeEmbed : iframePlayerUrl || ''}
          title={lectureTitle}
          className="h-full w-full border-0 bg-black"
          allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
          allowFullScreen
        />
      </div>
    );
  }

  const isUnboundedLive = isLiveStream && duration === 0;
  const playedPct = isUnboundedLive ? 100 : duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const bufferedPct = isUnboundedLive
    ? 100
    : duration > 0
      ? Math.min(100, Math.max(playedPct, (bufferedEnd / duration) * 100))
      : 0;
  const qualityLabel =
    selectedQuality === 'auto'
      ? 'Auto'
      : qualities.find((q) => q.id === selectedQuality)?.label || 'Auto';

  return (
    <div
      ref={containerRef}
      onMouseMove={wakeControls}
      onPointerDown={wakeControls}
      style={{touchAction: 'manipulation'}}
      className="relative h-[100dvh] min-h-[320px] w-full select-none overflow-hidden bg-black text-white"
    >
      <video
        ref={videoRef}
        playsInline
        preload="auto"
        className="absolute inset-0 h-full w-full bg-black object-contain object-center"
      />

      {(loading || buffering) && !errorMsg && (
        <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center bg-black/80">
          <div className="h-8 w-8 animate-spin rounded-full border-[5px] border-[#3f3f3f] border-r-[#777] border-t-[#dedede]" />
        </div>
      )}

      {errorMsg && (
        <div className="absolute inset-0 z-50 grid place-items-center bg-black px-5">
          <div className="max-w-md text-center">
            <p className="text-base font-semibold">
              {authRequired ? 'Course Login Required' : 'Video unavailable'}
            </p>
            <p className="mt-2 text-sm text-white/65">{errorMsg}</p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              <button
                type="button"
                onClick={onBack}
                className="cursor-pointer rounded-md bg-white/10 px-4 py-2 text-sm hover:bg-white/15"
              >
                Go back
              </button>
              {authRequired && (
                <button
                  type="button"
                  onClick={() => openLoginModal('vidyagram')}
                  className="cursor-pointer rounded-md bg-[#5a4bda] px-4 py-2 text-sm font-semibold text-white hover:bg-[#4c3ec7]"
                >
                  Sign In to Play
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setErrorMsg(null);
                  setAuthRequired(false);
                  setReloadNonce((n) => n + 1);
                }}
                className="cursor-pointer rounded-md bg-white px-4 py-2 text-sm font-semibold text-black"
              >
                Retry
              </button>
            </div>
          </div>
        </div>
      )}

      <div
        className={`absolute inset-0 z-30 flex flex-col ${
          controlsVisible ? 'pointer-events-auto' : 'pointer-events-none'
        }`}
      >
        <header
          className={`flex items-center justify-between p-4 pt-[max(16px,env(safe-area-inset-top))] transition-all duration-200 lg:p-6 lg:pt-[max(24px,env(safe-area-inset-top))] ${
            controlsVisible ? 'translate-y-0 opacity-100' : '-translate-y-3 opacity-0'
          }`}
        >
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onBack();
            }}
            className="grid h-10 w-10 shrink-0 place-items-center text-white transition-transform hover:scale-105"
            aria-label="Go back"
          >
            <ArrowLeft className="h-8 w-8" strokeWidth={1.5} />
          </button>

          <span className="max-w-[65%] truncate text-center text-sm font-medium text-white/90">
            {lectureTitle}
          </span>

          <div ref={moreRef} className="relative">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setMoreOpen((v) => !v);
                setSettingsOpen(false);
                setSettingsPanel('main');
              }}
              className="grid h-10 w-10 place-items-center text-white transition-transform hover:scale-105"
              aria-label="More options"
            >
              <EllipsisVertical className="h-7 w-7" />
            </button>
            {moreOpen && (
              <div className="nt-player-menu absolute right-0 top-12 z-50 w-[min(270px,calc(100vw-24px))] rounded-lg bg-[#23232a]/95 p-1.5 shadow-2xl backdrop-blur-md">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setMoreOpen(false);
                    setErrorMsg(null);
                    setReloadNonce((n) => n + 1);
                  }}
                  className="flex min-h-12 w-full items-center gap-3 rounded-md px-3 py-2 text-left text-sm font-medium hover:bg-white/10"
                >
                  <RefreshCw className="h-5 w-5" />
                  <span>Reload video</span>
                </button>
              </div>
            )}
          </div>
        </header>

        <button
          type="button"
          aria-label={playing ? 'Pause video' : 'Play video'}
          onClick={(e) => {
            e.stopPropagation();
            if (controlsVisible) togglePlay();
            else wakeControls();
          }}
          className="min-h-0 flex-1 cursor-pointer focus-visible:outline-none"
        />

        <footer
          className={`flex flex-col space-y-2 bg-gradient-to-t from-black/90 via-black/50 to-transparent transition-all duration-200 ${
            controlsVisible ? 'translate-y-0 opacity-100' : 'translate-y-3 opacity-0'
          }`}
        >
          <div className="flex items-center gap-3 px-4 text-xs font-medium tabular-nums text-white/90">
            {isLiveStream ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  jumpToLiveEdge();
                }}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-red-600 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-white hover:bg-red-700"
              >
                <span className="h-2 w-2 animate-pulse rounded-full bg-white" />
                LIVE
              </button>
            ) : null}
            <span>
              {isLiveStream && duration === 0
                ? formatClock(currentTime)
                : `${formatClock(currentTime)} / ${formatClock(duration)}`}
            </span>
          </div>

          <div className="relative mx-4 h-2">
            <input
              type="range"
              aria-label="Seek video"
              min={0}
              max={duration > 0 ? duration : 100}
              step={0.1}
              value={isUnboundedLive ? 100 : Math.min(currentTime, duration || 100)}
              onPointerDown={(e) => e.stopPropagation()}
              onChange={(e) => {
                if (isUnboundedLive) {
                  jumpToLiveEdge();
                  return;
                }
                const next = Number(e.currentTarget.value);
                if (videoRef.current) videoRef.current.currentTime = next;
                setCurrentTime(next);
              }}
              style={{
                ['--played' as string]: `${playedPct}%`,
                ['--buffered' as string]: `${bufferedPct}%`,
              }}
              className="nt-player-progress absolute inset-0 block h-1 w-full cursor-pointer appearance-none"
            />
          </div>

          <div className="flex items-center justify-between px-4 pb-[max(24px,env(safe-area-inset-bottom))] pt-2">
            <div className="flex flex-1 items-center space-x-1 pl-2 sm:space-x-3">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  togglePlay();
                }}
                className="grid h-10 w-10 shrink-0 place-items-center text-white transition-transform hover:scale-105"
                aria-label={playing ? 'Pause' : 'Play'}
              >
                {playing ? (
                  <Pause className="h-8 w-8 fill-white" strokeWidth={1.5} />
                ) : (
                  <Play className="h-9 w-9 fill-white" strokeWidth={1.5} />
                )}
              </button>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  seekBy(-10);
                }}
                className="relative grid h-10 w-10 shrink-0 place-items-center text-white transition-transform hover:scale-110"
                aria-label="Rewind 10 seconds"
              >
                <RotateCcw className="h-9 w-9" strokeWidth={1.7} />
                <span className="pointer-events-none absolute text-[9px] font-bold">10</span>
              </button>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  seekBy(10);
                }}
                className="relative grid h-10 w-10 shrink-0 place-items-center text-white transition-transform hover:scale-110"
                aria-label="Forward 10 seconds"
              >
                <RotateCw className="h-9 w-9" strokeWidth={1.7} />
                <span className="pointer-events-none absolute text-[9px] font-bold">10</span>
              </button>

              <div className="group flex max-w-[120px] items-center">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleMute();
                  }}
                  className="grid h-10 w-10 shrink-0 place-items-center text-white"
                  aria-label={volume === 0 ? 'Unmute' : 'Mute'}
                >
                  {volume === 0 ? (
                    <VolumeX className="h-8 w-8" strokeWidth={2} />
                  ) : (
                    <Volume2 className="h-8 w-8 fill-white" strokeWidth={1.5} />
                  )}
                </button>
                <input
                  aria-label="Volume"
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={volume}
                  onPointerDown={(e) => e.stopPropagation()}
                  onChange={(e) => {
                    const v = Number(e.currentTarget.value);
                    setVolume(v);
                    if (videoRef.current) videoRef.current.muted = v === 0;
                    if (v > 0) prevVolRef.current = v;
                  }}
                  className="h-1 w-0 cursor-pointer appearance-none rounded-lg bg-white opacity-0 transition-all duration-500 group-hover:w-20 group-hover:opacity-100 lg:group-hover:w-full"
                />
              </div>
            </div>

            <div className="flex-1" />

            <div className="mr-4 flex flex-1 items-center justify-end space-x-1 sm:space-x-3">
              <div ref={settingsRef} className="relative">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setSettingsOpen((v) => !v);
                    setMoreOpen(false);
                    setSettingsPanel('main');
                  }}
                  className="grid h-10 w-10 shrink-0 place-items-center text-white transition-transform hover:scale-110"
                  aria-label="Player settings"
                >
                  <Settings className="h-8 w-8" strokeWidth={1.5} />
                </button>

                {settingsOpen && (
                  <div
                    onPointerDown={(e) => e.stopPropagation()}
                    className="nt-player-menu absolute bottom-12 right-0 z-50 max-h-[min(70vh,430px)] w-[min(270px,calc(100vw-24px))] overflow-y-auto rounded-lg bg-[#23232a]/95 p-1.5 shadow-2xl backdrop-blur-md"
                  >
                    {settingsPanel === 'main' && (
                      <div className="space-y-1">
                        <button
                          type="button"
                          onClick={() => setSettingsPanel('speed')}
                          className="flex min-h-12 w-full items-center gap-3 rounded-md px-3 py-2 text-left text-sm font-medium hover:bg-white/10"
                        >
                          <span>Speed</span>
                          <span className="ml-auto text-xs text-[#d9d9da]">
                            {rate === 1 ? 'Normal' : `${rate}x`}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setSettingsPanel('quality')}
                          className="flex min-h-12 w-full items-center gap-3 rounded-md px-3 py-2 text-left text-sm font-medium hover:bg-white/10"
                        >
                          <span className="grid h-6 w-7 shrink-0 place-items-center rounded border border-current text-[9px] font-bold">
                            HD
                          </span>
                          <span>Quality</span>
                          <span className="ml-auto text-xs text-[#d9d9da]">{qualityLabel}</span>
                        </button>
                      </div>
                    )}

                    {settingsPanel === 'speed' && (
                      <div>
                        <button
                          type="button"
                          onClick={() => setSettingsPanel('main')}
                          className="mb-1 flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-left font-semibold hover:bg-white/10"
                        >
                          <ArrowLeft className="h-5 w-5" />
                          <span>Speed</span>
                        </button>
                        <div className="h-px bg-[#31313a]" />
                        {[0.5, 0.75, 1, 1.25, 1.5, 1.75, 2].map((r) => (
                          <button
                            key={r}
                            type="button"
                            onClick={() => selectSpeed(r)}
                            className="flex min-h-11 w-full items-center justify-between rounded-lg px-3 text-sm hover:bg-white/10"
                          >
                            <span>{r === 1 ? 'Normal' : `${r}x`}</span>
                            <RadioDot selected={rate === r} />
                          </button>
                        ))}
                      </div>
                    )}

                    {settingsPanel === 'quality' && (
                      <div>
                        <button
                          type="button"
                          onClick={() => setSettingsPanel('main')}
                          className="mb-1 flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-left font-semibold hover:bg-white/10"
                        >
                          <ArrowLeft className="h-5 w-5" />
                          <span>Quality</span>
                        </button>
                        <div className="h-px bg-[#31313a]" />
                        <button
                          type="button"
                          onClick={() => selectQuality('auto')}
                          className="flex min-h-11 w-full items-center justify-between rounded-lg px-3 text-sm hover:bg-white/10"
                        >
                          <span>Auto</span>
                          <RadioDot selected={selectedQuality === 'auto'} />
                        </button>
                        {[...qualities].reverse().map((q) => (
                          <button
                            key={String(q.id)}
                            type="button"
                            onClick={() => selectQuality(q.id)}
                            className="flex min-h-11 w-full items-center justify-between rounded-lg px-3 text-sm hover:bg-white/10"
                          >
                            <span>{q.label}</span>
                            <RadioDot selected={selectedQuality === q.id} />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  toggleFullscreen();
                }}
                className="grid h-8 w-8 shrink-0 place-items-center text-white transition-transform hover:scale-105"
                aria-label={fullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
              >
                {fullscreen ? (
                  <Minimize className="h-7 w-7" strokeWidth={2} />
                ) : (
                  <Maximize className="h-7 w-7" strokeWidth={2} />
                )}
              </button>
            </div>
          </div>
        </footer>
      </div>
    </div>
  );
}

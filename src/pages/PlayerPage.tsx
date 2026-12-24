import {useCallback, useEffect, useRef, useState} from 'react';
import Hls from 'hls.js';
import {
  ArrowLeft,
  Check,
  EllipsisVertical,
  Maximize2,
  Minimize2,
  Pause,
  PictureInPicture2,
  Play,
  RotateCcw,
  RotateCw,
  Settings,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {buildHlsProxyUrl, extractYoutubeId, resolvePdfUrl, resolveVideoUrl} from '../lib/api';
import {PdfViewer} from '../components/PdfViewer';
import {getResumePosition, saveResumePosition} from '../lib/storage';

interface PlayerPageProps {
  courseId: string;
  classId: string;
  pdfId?: string;
  mediaType: 'hls' | 'yt' | 'pdf';
  directUrl?: string;
  title?: string;
  thumbnail?: string;
  onBack: () => void;
}

interface QualityOption {
  id: string;
  levelIndex: number;
  label: string;
}

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (h > 0) return `${h}:${pad(m)}:${pad(s)}`;
  return `${pad(m)}:${pad(s)}`;
}

export function PlayerPage({
  courseId,
  classId,
  pdfId = '',
  mediaType,
  directUrl = '',
  title = '',
  thumbnail = '',
  onBack,
}: PlayerPageProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const moreMenuRef = useRef<HTMLDivElement | null>(null);
  const settingsMenuRef = useRef<HTMLDivElement | null>(null);
  const lastVolRef = useRef(1);
  const lastSavedSecRef = useRef(0);

  const [mediaTitle, setMediaTitle] = useState(title || (mediaType === 'pdf' ? 'PDF Document' : 'Loading class...'));
  const [resolvedUrl, setResolvedUrl] = useState<string>('');
  const [loadingSource, setLoadingSource] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const [playing, setPlaying] = useState(false);
  const [buffering, setBuffering] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [volume, setVolume] = useState(1);
  const [speed, setSpeed] = useState(1);
  const [qualities, setQualities] = useState<QualityOption[]>([]);
  const [selectedQuality, setSelectedQuality] = useState<string>('auto');
  const [fullscreen, setFullscreen] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsView, setSettingsView] = useState<'main' | 'speed' | 'quality'>('main');

  const revealControls = useCallback(() => {
    setControlsVisible(true);
    if (hideTimerRef.current) {
      window.clearTimeout(hideTimerRef.current);
    }
    hideTimerRef.current = window.setTimeout(() => {
      if (!moreMenuOpen && !settingsOpen && videoRef.current && !videoRef.current.paused) {
        setControlsVisible(false);
      }
    }, 3200);
  }, [moreMenuOpen, settingsOpen]);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(e.target as Node)) {
        setMoreMenuOpen(false);
      }
      if (settingsMenuRef.current && !settingsMenuRef.current.contains(e.target as Node)) {
        setSettingsOpen(false);
      }
    };
    const onFsChange = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('fullscreenchange', onFsChange);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('fullscreenchange', onFsChange);
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    };
  }, []);

  // Resolve source URL (video / PDF / YouTube)
  useEffect(() => {
    let cancelled = false;
    setLoadingSource(true);
    setErrorMsg(null);
    setResolvedUrl('');

    (async () => {
      try {
        if (mediaType === 'yt') {
          setResolvedUrl(directUrl);
          setMediaTitle(title || 'YouTube Class');
          return;
        }
        if (mediaType === 'pdf' || pdfId) {
          if (directUrl) {
            setResolvedUrl(directUrl);
            setMediaTitle(title || 'PDF Document');
            return;
          }
          const pdf = await resolvePdfUrl(courseId, pdfId, classId || undefined);
          if (cancelled) return;
          setResolvedUrl(pdf.url);
          if (!title && pdf.title) setMediaTitle(pdf.title);
          return;
        }
        if (directUrl) {
          setResolvedUrl(directUrl);
          setMediaTitle(title || 'Video Class');
          return;
        }
        const video = await resolveVideoUrl(courseId, classId);
        if (cancelled) return;
        setResolvedUrl(video.url);
        if (!title && video.title) setMediaTitle(video.title);
      } catch (err) {
        if (cancelled) return;
        setErrorMsg(err instanceof Error ? err.message : 'Unable to load media.');
      } finally {
        if (!cancelled) setLoadingSource(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [courseId, classId, pdfId, mediaType, directUrl, title, reloadNonce]);

  // Attach HLS / MP4 playback
  useEffect(() => {
    if (mediaType !== 'hls' || !resolvedUrl) return;
    const video = videoRef.current;
    if (!video) return;

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    setQualities([]);
    setSelectedQuality('auto');
    setBuffering(true);
    setErrorMsg(null);

    const proxiedSrc = buildHlsProxyUrl(resolvedUrl, courseId, classId);
    const isHls = /\.m3u8(\?|$)/i.test(resolvedUrl);
    const resumeAt = getResumePosition(courseId, classId);

    const applyResume = () => {
      if (resumeAt > 5 && video.duration > resumeAt + 10) {
        video.currentTime = resumeAt;
      }
    };

    if (isHls && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        maxBufferLength: 30,
      });
      hlsRef.current = hls;

      hls.on(Hls.Events.MANIFEST_PARSED, (_e, data) => {
        const opts: QualityOption[] = data.levels
          .map((lvl, idx) => ({
            id: `${idx}`,
            levelIndex: idx,
            label: lvl.height ? `${lvl.height}p` : lvl.name || `Level ${idx + 1}`,
          }))
          .filter((item, idx, arr) => arr.findIndex((other) => other.label === item.label) === idx);
        setQualities(opts);
        applyResume();
        void video.play().catch(() => {
          setBuffering(false);
        });
      });

      hls.on(Hls.Events.ERROR, (_e, data) => {
        if (!data.fatal) return;
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          hls.startLoad();
        } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          hls.recoverMediaError();
        } else {
          setErrorMsg(`Playback error: ${data.details || 'Unable to stream video.'}`);
          setBuffering(false);
        }
      });

      hls.loadSource(proxiedSrc);
      hls.attachMedia(video);
    } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = proxiedSrc;
      video.addEventListener('loadedmetadata', applyResume, {once: true});
      void video.play().catch(() => {
        setBuffering(false);
      });
    } else {
      video.src = proxiedSrc;
      video.addEventListener('loadedmetadata', applyResume, {once: true});
      void video.play().catch(() => {
        setBuffering(false);
      });
    }

    return () => {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [mediaType, resolvedUrl, courseId, classId, reloadNonce]);

  // Bind HTML5 video events
  useEffect(() => {
    const video = videoRef.current;
    if (!video || mediaType !== 'hls') return;

    const onPlay = () => {
      setPlaying(true);
      revealControls();
    };
    const onPause = () => {
      setPlaying(false);
      setControlsVisible(true);
    };
    const onWaiting = () => setBuffering(true);
    const onCanPlay = () => setBuffering(false);
    const onTimeUpdate = () => {
      setCurrentTime(video.currentTime || 0);
      if (video.buffered.length > 0) {
        setBufferedEnd(video.buffered.end(video.buffered.length - 1));
      }
      const sec = Math.floor(video.currentTime || 0);
      if (sec > 5 && Math.abs(sec - lastSavedSecRef.current) >= 5) {
        lastSavedSecRef.current = sec;
        saveResumePosition(courseId, classId, sec);
      }
    };
    const onDurationChange = () => setDuration(video.duration || 0);
    const onError = () => {
      setBuffering(false);
      setErrorMsg('Unable to load video stream. Try reloading.');
    };

    video.addEventListener('play', onPlay);
    video.addEventListener('pause', onPause);
    video.addEventListener('waiting', onWaiting);
    video.addEventListener('playing', onCanPlay);
    video.addEventListener('canplay', onCanPlay);
    video.addEventListener('timeupdate', onTimeUpdate);
    video.addEventListener('durationchange', onDurationChange);
    video.addEventListener('error', onError);

    return () => {
      video.removeEventListener('play', onPlay);
      video.removeEventListener('pause', onPause);
      video.removeEventListener('waiting', onWaiting);
      video.removeEventListener('playing', onCanPlay);
      video.removeEventListener('canplay', onCanPlay);
      video.removeEventListener('timeupdate', onTimeUpdate);
      video.removeEventListener('durationchange', onDurationChange);
      video.removeEventListener('error', onError);
    };
  }, [mediaType, courseId, classId, revealControls]);

  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      void video.play().catch(() => {});
    } else {
      video.pause();
    }
    revealControls();
  }, [revealControls]);

  const seekBy = useCallback(
    (delta: number) => {
      const video = videoRef.current;
      if (!video) return;
      const next = Math.max(0, Math.min(video.duration || 0, (video.currentTime || 0) + delta));
      video.currentTime = next;
      setCurrentTime(next);
      revealControls();
    },
    [revealControls]
  );

  const toggleMute = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.volume > 0) {
      lastVolRef.current = video.volume;
      video.volume = 0;
      setVolume(0);
    } else {
      const restored = lastVolRef.current > 0 ? lastVolRef.current : 1;
      video.volume = restored;
      setVolume(restored);
    }
  }, []);

  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    } else {
      void rootRef.current?.requestFullscreen().catch(() => {});
    }
  }, []);

  const handleSpeedChange = (nextSpeed: number) => {
    setSpeed(nextSpeed);
    if (videoRef.current) videoRef.current.playbackRate = nextSpeed;
    setSettingsOpen(false);
    setSettingsView('main');
  };

  const handleQualityChange = (id: string) => {
    setSelectedQuality(id);
    if (hlsRef.current) {
      if (id === 'auto') {
        hlsRef.current.currentLevel = -1;
      } else {
        const match = qualities.find((q) => q.id === id);
        if (match) hlsRef.current.currentLevel = match.levelIndex;
      }
    }
    setSettingsOpen(false);
    setSettingsView('main');
  };

  // Keyboard shortcuts
  useEffect(() => {
    if (mediaType !== 'hls') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === ' ' || e.key.toLowerCase() === 'k') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'ArrowLeft') {
        seekBy(-10);
      } else if (e.key === 'ArrowRight') {
        seekBy(10);
      } else if (e.key.toLowerCase() === 'f') {
        toggleFullscreen();
      } else if (e.key.toLowerCase() === 'm') {
        toggleMute();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mediaType, togglePlay, seekBy, toggleFullscreen, toggleMute]);

  // PDF viewer layout (built-in canvas renderer, no Open PDF button)
  if (mediaType === 'pdf' || pdfId) {
    return (
      <PdfViewer
        pdfUrl={resolvedUrl}
        title={mediaTitle}
        loadingSource={loadingSource}
        errorSource={errorMsg}
        onRetry={() => setReloadNonce((n) => n + 1)}
        onBack={onBack}
      />
    );
  }

  // YouTube player layout
  if (mediaType === 'yt') {
    const ytId = extractYoutubeId(resolvedUrl || directUrl);
    return (
      <div className="flex h-[100dvh] w-full flex-col bg-black text-white">
        <header className="flex items-center gap-3 border-b border-white/10 bg-[#121318] px-4 py-3">
          <button
            type="button"
            onClick={onBack}
            aria-label="Go back"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-white/10 hover:bg-white/20 transition-colors cursor-pointer"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <h1 className="truncate text-sm font-semibold sm:text-base">{mediaTitle}</h1>
        </header>
        <div className="relative flex-1 bg-black">
          {ytId ? (
            <iframe
              src={`https://www.youtube.com/embed/${encodeURIComponent(ytId)}?autoplay=1&rel=0&modestbranding=1`}
              title={mediaTitle}
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
              allowFullScreen
              className="absolute inset-0 h-full w-full border-0"
            />
          ) : (
            <div className="grid h-full place-items-center p-6 text-center text-sm text-white/80">
              Invalid YouTube URL.
            </div>
          )}
        </div>
      </div>
    );
  }

  const playedPct = duration > 0 ? (currentTime / duration) * 100 : 0;
  const bufferedPct = duration > 0 ? (bufferedEnd / duration) * 100 : 0;
  const activeQualityLabel =
    selectedQuality === 'auto'
      ? 'Auto'
      : qualities.find((q) => q.id === selectedQuality)?.label || 'Auto';

  return (
    <div
      ref={rootRef}
      onMouseMove={revealControls}
      onPointerDown={revealControls}
      style={{touchAction: 'manipulation'}}
      className="relative h-[100dvh] min-h-[320px] w-full select-none overflow-hidden bg-black text-white"
    >
      <video
        ref={videoRef}
        playsInline
        preload="auto"
        poster={thumbnail || undefined}
        className="absolute inset-0 h-full w-full bg-black object-contain object-center"
      />

      {(loadingSource || buffering) && !errorMsg && (
        <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center bg-black/40">
          <div className="h-9 w-9 animate-spin rounded-full border-[5px] border-[#3f3f3f] border-r-[#777] border-t-[#dedede]" />
        </div>
      )}

      {errorMsg && (
        <div className="absolute inset-0 z-20 grid place-items-center bg-black/80 p-6 text-center">
          <div className="max-w-sm space-y-4">
            <p className="text-sm text-white/90">{errorMsg}</p>
            <button
              type="button"
              onClick={() => setReloadNonce((n) => n + 1)}
              className="rounded-lg bg-green-500 px-5 py-2 text-sm font-medium text-white hover:bg-green-600 transition-colors cursor-pointer"
            >
              Reload video
            </button>
          </div>
        </div>
      )}

      <div
        className={`absolute inset-0 z-30 flex flex-col ${
          controlsVisible ? 'pointer-events-auto' : 'pointer-events-none'
        }`}
      >
        <header
          className={`flex items-center justify-between gap-3 bg-gradient-to-b from-black/75 via-black/35 to-transparent p-4 pt-[max(16px,env(safe-area-inset-top))] transition-all duration-200 lg:p-6 ${
            controlsVisible ? 'translate-y-0 opacity-100' : '-translate-y-3 opacity-0'
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label="Go back"
              onClick={(e) => {
                e.stopPropagation();
                onBack();
              }}
              className="grid h-10 w-10 shrink-0 place-items-center text-white transition-transform duration-200 hover:scale-110 active:scale-90 cursor-pointer"
            >
              <ArrowLeft className="h-7 w-7" strokeWidth={1.6} />
            </button>
            <span className="truncate text-sm font-semibold sm:text-base">{mediaTitle}</span>
          </div>

          <div ref={moreMenuRef} className="relative">
            <button
              type="button"
              aria-label="More options"
              onClick={(e) => {
                e.stopPropagation();
                setMoreMenuOpen((v) => !v);
                setSettingsOpen(false);
              }}
              className="grid h-10 w-10 place-items-center text-white transition-transform duration-200 hover:scale-110 cursor-pointer"
            >
              <EllipsisVertical className="h-7 w-7" />
            </button>

            {moreMenuOpen && (
              <div className="nt-player-menu absolute right-0 top-12 z-50 w-[min(270px,calc(100vw-24px))] rounded-lg bg-[#23232a]/95 p-1.5 shadow-2xl backdrop-blur-md">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setMoreMenuOpen(false);
                    setReloadNonce((n) => n + 1);
                  }}
                  className="flex min-h-12 w-full items-center gap-3 rounded-md px-3 py-2 text-left text-sm font-medium hover:bg-white/10 cursor-pointer"
                >
                  <RotateCcw className="h-5 w-5" />
                  Reload video
                </button>
                {typeof document !== 'undefined' && document.pictureInPictureEnabled && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setMoreMenuOpen(false);
                      if (videoRef.current) {
                        void videoRef.current.requestPictureInPicture().catch(() => {});
                      }
                    }}
                    className="flex min-h-12 w-full items-center gap-3 rounded-md px-3 py-2 text-left text-sm font-medium hover:bg-white/10 cursor-pointer"
                  >
                    <PictureInPicture2 className="h-5 w-5" />
                    Picture in Picture
                  </button>
                )}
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
            else revealControls();
          }}
          className="min-h-0 flex-1 cursor-pointer focus-visible:outline-none"
        />

        <footer
          className={`flex flex-col space-y-2 bg-gradient-to-t from-black/80 via-black/40 to-transparent transition-all duration-200 ${
            controlsVisible ? 'translate-y-0 opacity-100' : 'translate-y-3 opacity-0'
          }`}
        >
          <div className="mb-2 flex items-center gap-1 px-6 text-sm font-semibold tabular-nums sm:text-base">
            <span>{formatTime(currentTime)}</span>
            <span className="text-[#b5bbc5]">/</span>
            <span className="text-[#b5bbc5]">{formatTime(duration)}</span>
          </div>

          <div className="relative h-1 w-full">
            <input
              aria-label="Video progress"
              type="range"
              min={0}
              max={Math.max(duration, 0.01)}
              step={0.1}
              value={Math.min(currentTime, Math.max(duration, 0.01))}
              onPointerDown={(e) => e.stopPropagation()}
              onChange={(e) => {
                const next = Number(e.currentTarget.value);
                if (videoRef.current) videoRef.current.currentTime = next;
                setCurrentTime(next);
              }}
              style={
                {
                  '--played': `${Math.min(100, Math.max(0, playedPct))}%`,
                  '--buffered': `${Math.min(100, Math.max(playedPct, bufferedPct))}%`,
                } as React.CSSProperties
              }
              className="nt-player-progress absolute inset-0 block h-1 w-full cursor-pointer appearance-none"
            />
          </div>

          <div className="flex items-center justify-between px-4 pb-[max(24px,env(safe-area-inset-bottom))] pt-2">
            <div className="flex flex-1 items-center space-x-1 pl-2 sm:space-x-3">
              <button
                type="button"
                aria-label={playing ? 'Pause' : 'Play'}
                onClick={(e) => {
                  e.stopPropagation();
                  togglePlay();
                }}
                className="grid h-10 w-10 shrink-0 place-items-center text-white transition-transform duration-200 hover:scale-110 active:scale-90 cursor-pointer"
              >
                {playing ? (
                  <Pause className="h-8 w-8 fill-white" strokeWidth={1.5} />
                ) : (
                  <Play className="h-8 w-8 fill-white" strokeWidth={1.5} />
                )}
              </button>

              <button
                type="button"
                aria-label="Rewind 10 seconds"
                onClick={(e) => {
                  e.stopPropagation();
                  seekBy(-10);
                }}
                className="relative grid h-10 w-10 shrink-0 place-items-center text-white transition-transform duration-200 hover:scale-110 active:scale-90 cursor-pointer"
              >
                <RotateCcw className="h-8 w-8" strokeWidth={1.7} />
                <span className="pointer-events-none absolute text-[9px] font-bold">10</span>
              </button>

              <button
                type="button"
                aria-label="Forward 10 seconds"
                onClick={(e) => {
                  e.stopPropagation();
                  seekBy(10);
                }}
                className="relative grid h-10 w-10 shrink-0 place-items-center text-white transition-transform duration-200 hover:scale-110 active:scale-90 cursor-pointer"
              >
                <RotateCw className="h-8 w-8" strokeWidth={1.7} />
                <span className="pointer-events-none absolute text-[9px] font-bold">10</span>
              </button>

              <div className="group flex max-w-[120px] items-center">
                <button
                  type="button"
                  aria-label={volume === 0 ? 'Unmute' : 'Mute'}
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleMute();
                  }}
                  className="grid h-10 w-10 shrink-0 place-items-center text-white cursor-pointer"
                >
                  {volume === 0 ? (
                    <VolumeX className="h-7 w-7" strokeWidth={1.8} />
                  ) : (
                    <Volume2 className="h-7 w-7 fill-white" strokeWidth={1.5} />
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
                    if (videoRef.current) videoRef.current.volume = v;
                    setVolume(v);
                    if (v > 0) lastVolRef.current = v;
                  }}
                  className="h-1 w-0 cursor-pointer appearance-none rounded-lg bg-white opacity-0 transition-all duration-300 group-hover:w-20 group-hover:opacity-100"
                />
              </div>
            </div>

            <div className="mr-2 flex items-center justify-end space-x-1 sm:space-x-3">
              <div ref={settingsMenuRef} className="relative">
                <button
                  type="button"
                  aria-label="Player settings"
                  onClick={(e) => {
                    e.stopPropagation();
                    setSettingsOpen((v) => !v);
                    setMoreMenuOpen(false);
                    setSettingsView('main');
                  }}
                  className="grid h-10 w-10 shrink-0 place-items-center text-white transition-transform duration-200 hover:scale-110 cursor-pointer"
                >
                  <Settings className="h-7 w-7" strokeWidth={1.6} />
                </button>

                {settingsOpen && (
                  <div
                    onPointerDown={(e) => e.stopPropagation()}
                    className="nt-player-menu absolute bottom-12 right-0 z-50 max-h-[min(70vh,430px)] w-[min(270px,calc(100vw-24px))] overflow-y-auto rounded-lg bg-[#23232a]/95 p-1.5 shadow-2xl backdrop-blur-md"
                  >
                    {settingsView === 'main' && (
                      <div className="space-y-1">
                        <button
                          type="button"
                          onClick={() => setSettingsView('speed')}
                          className="flex min-h-12 w-full items-center gap-3 rounded-md px-3 py-2 text-left text-sm font-medium hover:bg-white/10 cursor-pointer"
                        >
                          <span>Speed</span>
                          <span className="ml-auto text-xs text-[#d9d9da]">
                            {speed === 1 ? 'Normal' : `${speed}x`}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setSettingsView('quality')}
                          className="flex min-h-12 w-full items-center gap-3 rounded-md px-3 py-2 text-left text-sm font-medium hover:bg-white/10 cursor-pointer"
                        >
                          <span>Quality</span>
                          <span className="ml-auto text-xs text-[#d9d9da]">{activeQualityLabel}</span>
                        </button>
                      </div>
                    )}

                    {settingsView === 'speed' && (
                      <div>
                        <button
                          type="button"
                          onClick={() => setSettingsView('main')}
                          className="mb-1 flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-left font-semibold hover:bg-white/10 cursor-pointer"
                        >
                          <ArrowLeft className="h-5 w-5" />
                          Speed
                        </button>
                        <div className="h-px bg-[#31313a]" />
                        {[0.5, 0.75, 1, 1.25, 1.5, 1.75, 2].map((s) => (
                          <button
                            key={s}
                            type="button"
                            onClick={() => handleSpeedChange(s)}
                            className="flex min-h-11 w-full items-center justify-between rounded-lg px-3 text-sm hover:bg-white/10 cursor-pointer"
                          >
                            <span>{s === 1 ? 'Normal' : `${s}x`}</span>
                            {speed === s && <Check className="h-4 w-4 text-green-400" />}
                          </button>
                        ))}
                      </div>
                    )}

                    {settingsView === 'quality' && (
                      <div>
                        <button
                          type="button"
                          onClick={() => setSettingsView('main')}
                          className="mb-1 flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-left font-semibold hover:bg-white/10 cursor-pointer"
                        >
                          <ArrowLeft className="h-5 w-5" />
                          Quality
                        </button>
                        <div className="h-px bg-[#31313a]" />
                        <button
                          type="button"
                          onClick={() => handleQualityChange('auto')}
                          className="flex min-h-11 w-full items-center justify-between rounded-lg px-3 text-sm hover:bg-white/10 cursor-pointer"
                        >
                          <span>Auto</span>
                          {selectedQuality === 'auto' && (
                            <Check className="h-4 w-4 text-green-400" />
                          )}
                        </button>
                        {[...qualities].reverse().map((q) => (
                          <button
                            key={q.id}
                            type="button"
                            onClick={() => handleQualityChange(q.id)}
                            className="flex min-h-11 w-full items-center justify-between rounded-lg px-3 text-sm hover:bg-white/10 cursor-pointer"
                          >
                            <span>{q.label}</span>
                            {selectedQuality === q.id && (
                              <Check className="h-4 w-4 text-green-400" />
                            )}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <button
                type="button"
                aria-label={fullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
                onClick={(e) => {
                  e.stopPropagation();
                  toggleFullscreen();
                }}
                className="grid h-10 w-10 shrink-0 place-items-center text-white transition-transform duration-200 hover:scale-110 cursor-pointer"
              >
                {fullscreen ? (
                  <Minimize2 className="h-6 w-6" strokeWidth={2} />
                ) : (
                  <Maximize2 className="h-6 w-6" strokeWidth={2} />
                )}
              </button>
            </div>
          </div>
        </footer>
      </div>
    </div>
  );
}

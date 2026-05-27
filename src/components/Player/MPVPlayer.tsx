import React, { useRef, useEffect, useState, useCallback } from 'react';
import './MPVPlayer.css';

const api = (window as any).electronAPI;

interface MPVPlayerProps {
  src: string;
  isPlaying: boolean;
  currentTime: number;
  playbackRate: number;
  volume: number;
  muted: boolean;
  onTimeUpdate: (time: number) => void;
  onDurationChange: (duration: number) => void;
  onPlayStateChange: (playing: boolean) => void;
  onLoadingChange: (loading: boolean) => void;
  onError: (error: string) => void;
  onReady: () => void;
  onEnded: () => void;
  subtitleTrack?: string | number | null;
  audioTrack?: number;
}

const MPVPlayer: React.FC<MPVPlayerProps> = ({
  src, isPlaying: propsPlaying, currentTime: propsTime, playbackRate,
  volume, muted,
  onTimeUpdate, onDurationChange, onPlayStateChange, onLoadingChange,
  onError, onReady, onEnded, subtitleTrack, audioTrack,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const [loading, setLoading] = useState(true);
  const launched = useRef(false);
  const pollTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const lastSeek = useRef(0);

  const findMpv = useCallback(async (): Promise<string | null> => {
    if (!api) return null;
    const found = await api.mpvFind?.();
    return found || null;
  }, []);

  const startPolling = useCallback(() => {
    if (pollTimer.current) clearInterval(pollTimer.current);
    pollTimer.current = setInterval(async () => {
      if (!api) return;
      try {
        const [time, dur, paused] = await Promise.all([
          api.mpvGetProperty?.('time-pos') ?? 0,
          api.mpvGetProperty?.('duration') ?? 0,
          api.mpvGetProperty?.('pause') ?? true,
        ]);
        if (typeof time === 'number' && isFinite(time)) onTimeUpdate(time);
        if (typeof dur === 'number' && isFinite(dur) && dur > 0) onDurationChange(dur);
        if (typeof paused === 'boolean') onPlayStateChange(!paused);
      } catch {}
    }, 200);
  }, [onTimeUpdate, onDurationChange, onPlayStateChange]);

  const launch = useCallback(async () => {
    if (launched.current) return;
    launched.current = true;
    setLoading(true);
    onLoadingChange(true);

    try {
      const mpvPath = await findMpv();
      if (!mpvPath) {
        onError('mpv 引擎未找到，请重新安装 QPlayer');
        setLoading(false);
        onLoadingChange(false);
        return;
      }

      await (api?.mpvLaunchWid?.(mpvPath) || api?.mpvLaunch?.(mpvPath));
      await api?.mpvLoad?.(src);

      startPolling();
      setReady(true);
      setLoading(false);
      onLoadingChange(false);
      onReady();
    } catch (e: any) {
      onError(`mpv 启动失败: ${e.message}`);
      setLoading(false);
      onLoadingChange(false);
      launched.current = false;
    }
  }, [src, findMpv, startPolling, onError, onLoadingChange, onReady]);

  useEffect(() => {
    launch();
    return () => {
      if (pollTimer.current) clearInterval(pollTimer.current);
      api?.mpvDestroy?.().catch(() => {});
    };
  }, []);

  useEffect(() => {
    if (!ready) return;
    api?.mpvCommandFire?.([ 'set_property', 'pause', !propsPlaying ]);
  }, [propsPlaying, ready]);

  useEffect(() => {
    if (!ready) return;
    api?.mpvCommandFire?.([ 'set_property', 'speed', playbackRate ]);
  }, [playbackRate, ready]);

  useEffect(() => {
    if (!ready) return;
    api?.mpvCommandFire?.([ 'set_property', 'volume', volume * 100 ]);
  }, [volume, ready]);

  useEffect(() => {
    if (!ready) return;
    api?.mpvCommandFire?.([ 'set_property', 'mute', muted ]);
  }, [muted, ready]);

  useEffect(() => {
    if (!ready || subtitleTrack === undefined || subtitleTrack === null) return;
    const num = typeof subtitleTrack === 'number' ? subtitleTrack : parseInt(String(subtitleTrack).match(/\d+/)?.[0] || '0', 10);
    api?.mpvCommandFire?.([ 'set_property', 'sid', num ]);
  }, [subtitleTrack, ready]);

  useEffect(() => {
    if (!ready) return;
    api?.mpvCommandFire?.([ 'set_property', 'aid', audioTrack || 'auto' ]);
  }, [audioTrack, ready]);

  useEffect(() => {
    if (!ready) return;
    const diff = Math.abs(propsTime - lastSeek.current);
    if (diff < 0.3) return;
    lastSeek.current = propsTime;
    api?.mpvCommandFire?.([ 'seek', propsTime, 'absolute' ]);
  }, [propsTime, ready]);

  useEffect(() => {
    if (!ready || !containerRef.current) return;
    const container = containerRef.current;

    const updateGeo = () => {
      const rect = container.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      api?.mpvSetOverlayBounds?.(
        Math.round(rect.left * dpr),
        Math.round(rect.top * dpr),
        Math.round(rect.width * dpr),
        Math.round(rect.height * dpr),
        dpr,
      );
    };
    updateGeo();
    const ro = new ResizeObserver(updateGeo);
    ro.observe(container);
    window.addEventListener('resize', updateGeo);
    const unsubOverlay = api?.onMpvUpdateOverlay?.(updateGeo);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', updateGeo);
      unsubOverlay?.();
    };
  }, [ready]);

  return (
    <div className="mpv-player" ref={containerRef}>
      {loading && (
        <div className="mpv-loading">
          <div className="mpv-spinner" />
          <span>启动 mpv 引擎...</span>
        </div>
      )}
    </div>
  );
};

export default MPVPlayer;

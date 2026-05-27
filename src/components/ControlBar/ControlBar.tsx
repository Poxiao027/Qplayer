import React, { useRef, useCallback, useState } from 'react';
import { useStore } from '@/store/useStore';
import './ControlBar.css';

const electronAPI = (window as any).electronAPI;

interface ControlBarProps {
  onToggleFullscreen: () => void;
}

const ControlBar: React.FC<ControlBarProps> = ({ onToggleFullscreen }) => {
  const savedVolumeRef = useRef(0.75);
  const [isSeeking, setIsSeeking] = useState(false);
  const [seekTime, setSeekTime] = useState(0);

  const {
    player,
    updatePlayerState,
    currentMediaIndex,
    setCurrentMediaIndex,
    playlist,
    currentPlaylistId,
    togglePlaylist,
    toggleSubtitlePanel,
    toggleSyncPanel,
    toggleJellyfinPanel,
    subtitleTracks,
    currentSubtitleId,
    isSyncConnected,
    showPlaylist,
    showSubtitlePanel,
    showSyncPanel,
    showJellyfinPanel,
    isFullscreen,
    audioTracks,
    activeAudioTrackId,
    setActiveAudioTrackId,
    useMpvEngine,
    setUseMpvEngine,
  } = useStore();

  const targetList = playlist.find((p) => p.id === currentPlaylistId) || playlist[0];

  const getVideo = useCallback((): HTMLVideoElement | HTMLAudioElement | null => {
    return document.querySelector('video') || document.querySelector('audio');
  }, []);

  const applyVolume = useCallback((vol: number, muted: boolean) => {
    updatePlayerState({ volume: vol, isMuted: muted });
  }, [updatePlayerState]);

  const handleSeekStart = useCallback(() => {
    setIsSeeking(true);
    setSeekTime(player.currentTime);
  }, [player.currentTime]);

  const handleSeekChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const time = parseFloat(e.target.value);
    setSeekTime(time);
  }, []);

  const handleSeekEnd = useCallback(() => {
    setIsSeeking(false);
    updatePlayerState({ currentTime: seekTime });
    const video = getVideo();
    if (video) {
      video.currentTime = seekTime;
    }
  }, [seekTime, updatePlayerState, getVideo]);

  const handleVolumeChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const vol = parseFloat(e.target.value);
    applyVolume(vol, vol === 0);
    if (vol > 0) {
      savedVolumeRef.current = vol;
    }
  }, [applyVolume]);

  const togglePlay = useCallback(() => {
    const newState = !player.isPlaying;
    updatePlayerState({ isPlaying: newState });
    const video = getVideo();
    if (video) {
      if (newState) { video.play(); } else { video.pause(); }
    }
  }, [player.isPlaying, updatePlayerState, getVideo]);

  const toggleMute = useCallback(() => {
    const newMuted = !player.isMuted;
    const restoreVolume = Math.max(savedVolumeRef.current, 0.01);
    updatePlayerState({ isMuted: newMuted, volume: restoreVolume });
    applyVolume(restoreVolume, newMuted);
    if (!newMuted) {
      savedVolumeRef.current = restoreVolume;
    }
  }, [player.isMuted, updatePlayerState, applyVolume]);

  const previous = useCallback(() => {
    if (targetList && currentMediaIndex > 0) {
      setCurrentMediaIndex(currentMediaIndex - 1);
    }
  }, [targetList, currentMediaIndex, setCurrentMediaIndex]);

  const next = useCallback(() => {
    if (targetList && currentMediaIndex < targetList.items.length - 1) {
      setCurrentMediaIndex(currentMediaIndex + 1);
    }
  }, [targetList, currentMediaIndex, setCurrentMediaIndex]);

  const cycleRate = useCallback(() => {
    const rates = [0.5, 0.75, 1.0, 1.25, 1.5, 2.0];
    const currentIdx = rates.indexOf(player.playbackRate);
    const nextIdx = (currentIdx + 1) % rates.length;
    const newRate = rates[nextIdx];
    updatePlayerState({ playbackRate: newRate });
    const video = getVideo();
    if (video) {
      video.playbackRate = newRate;
    }
  }, [player.playbackRate, updatePlayerState, getVideo]);

  const formatTime = (seconds: number): string => {
    if (!isFinite(seconds) || seconds < 0) return '0:00';
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = Math.floor(seconds % 60);
    if (h > 0) {
      return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
    }
    return `${m}:${s.toString().padStart(2, '0')}`;
  };

  const hasMedia = !!player.currentMedia;
  const volumeIcon = player.isMuted || player.volume === 0
    ? 'volume-mute'
    : player.volume < 1.0
      ? 'volume-down'
      : 'volume-up';

  const volumeLevel = player.isMuted ? 0 : player.volume;
  const volumePercent = (volumeLevel / 3) * 100;
  const displayTime = isSeeking ? seekTime : player.currentTime;
  const progressPercent = player.duration > 0 ? (displayTime / player.duration) * 100 : 0;

  return (
    <div className="control-bar">
      <div className="control-progress">
        <span className="control-time">{formatTime(displayTime)}</span>
        <div className="control-slider-wrap">
          <input
            className="control-slider"
            type="range"
            min={0}
            max={player.duration || 0}
            step={0.1}
            value={displayTime}
            onMouseDown={handleSeekStart}
            onTouchStart={handleSeekStart}
            onChange={handleSeekChange}
            onMouseUp={handleSeekEnd}
            onTouchEnd={handleSeekEnd}
            disabled={!hasMedia}
            style={{ '--fill-percent': `${progressPercent}%` } as React.CSSProperties}
          />
        </div>
        <span className="control-time">{formatTime(player.duration)}</span>
      </div>

      <div className="control-row">
        <div className="control-left">
          <button className={`control-btn${!hasMedia ? ' dimmed' : ''}`} onClick={previous} title="上一个" disabled={!hasMedia}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M6 6h2v12H6zm3.5 6l8.5 6V6z"/></svg>
          </button>
          <button className={`control-btn-main${!hasMedia ? ' dimmed' : ''}`} onClick={togglePlay} title={player.isPlaying ? '暂停' : '播放'} disabled={!hasMedia}>
            {player.isPlaying ? (
              <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/></svg>
            ) : (
              <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" style={{ marginLeft: 3 }}><path d="M8 5v14l11-7z"/></svg>
            )}
          </button>
          <button className={`control-btn${!hasMedia ? ' dimmed' : ''}`} onClick={next} title="下一个" disabled={!hasMedia}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z"/></svg>
          </button>

          <div className="control-volume-wrap">
            <button className="control-btn" onClick={toggleMute} title={player.isMuted ? '取消静音' : '静音'}>
              {volumeIcon === 'volume-mute' ? (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                  <line x1="23" y1="9" x2="17" y2="15" />
                  <line x1="17" y1="9" x2="23" y2="15" />
                </svg>
              ) : volumeIcon === 'volume-down' ? (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                  <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                </svg>
              ) : (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                  <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
                  <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                </svg>
              )}
            </button>
            <div className="control-volume-slider-wrap">
              <input
                className="control-volume-slider"
                type="range"
                min={0}
                max={3}
                step={0.01}
                value={volumeLevel}
                onChange={handleVolumeChange}
                style={{ '--fill-percent': `${volumePercent}%` } as React.CSSProperties}
              />
            </div>
          </div>

          {player.currentMedia && (
            <span className="control-media-name">{player.currentMedia.name}</span>
          )}
        </div>

        <div className="control-center">
          <button
            className={`control-btn${showSubtitlePanel ? ' active' : ''}`}
            onClick={toggleSubtitlePanel}
            title="字幕与歌词"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
              <rect x="2" y="2" width="20" height="20" rx="3" stroke="currentColor" strokeWidth="2" />
              <path d="M7 13h10M7 17h6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
          </button>
        </div>

        <div className="control-right">
          {electronAPI && (
            <button
              className={`control-btn${useMpvEngine ? ' active' : ''}`}
              onClick={() => setUseMpvEngine(!useMpvEngine)}
              title={useMpvEngine ? 'mpv 引擎 (已启用)' : 'mpv 引擎'}
            >
              <span className="control-mpv-label">M</span>
            </button>
          )}
          <button className={`control-btn${!hasMedia ? ' dimmed' : ''}`} onClick={cycleRate} title="播放速度" disabled={!hasMedia}>
            <span className="control-rate">{player.playbackRate}x</span>
          </button>

          <button
            className={`control-btn${showJellyfinPanel ? ' active' : ''}`}
            onClick={toggleJellyfinPanel}
            title="Jellyfin 媒体库"
          >
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="2" y="3" width="20" height="14" rx="2" ry="2"/>
              <line x1="8" y1="21" x2="16" y2="21"/>
              <line x1="12" y1="17" x2="12" y2="21"/>
            </svg>
          </button>

          <button
            className={`control-btn${showSyncPanel ? ' active' : ''}`}
            onClick={toggleSyncPanel}
            title="联机同步"
          >
            {isSyncConnected ? (
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
                <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="2" />
                <circle cx="12" cy="12" r="5" fill="var(--success)" />
                <path d="M12 2v4M12 18v4M2 12h4M18 12h4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
            ) : (
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
                <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="2" />
                <circle cx="8" cy="10" r="2.5" fill="currentColor" />
                <circle cx="16" cy="10" r="2.5" fill="currentColor" />
                <circle cx="12" cy="17" r="2.5" fill="currentColor" />
              </svg>
            )}
          </button>

          {audioTracks.length > 1 && (
            <div className="control-audio-track-wrap">
              <select
                className="control-audio-track-select"
                value={activeAudioTrackId}
                onChange={(e) => setActiveAudioTrackId(Number(e.target.value))}
                title="选择音轨"
              >
                {audioTracks.map((t) => (
                  <option key={t.id} value={t.id}>{t.label}</option>
                ))}
              </select>
            </div>
          )}

          <button
            className={`control-btn${showPlaylist ? ' active' : ''}`}
            onClick={togglePlaylist}
            title="播放列表"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
              <path d="M4 6h16M4 12h12M4 18h14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
          </button>

          <button
            className="control-fullscreen-btn"
            onClick={onToggleFullscreen}
            title={isFullscreen ? '退出全屏' : '全屏'}
          >
            {isFullscreen ? (
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M8 3v3a2 2 0 01-2 2H3m18 0h-3a2 2 0 01-2-2V3m0 18v-3a2 2 0 012-2h3M3 16h3a2 2 0 012 2v3" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            ) : (
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M8 3H5a2 2 0 00-2 2v3m18 0V5a2 2 0 00-2-2h-3m0 18h3a2 2 0 002-2v-3M3 16v3a2 2 0 002 2h3" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};

export default ControlBar;

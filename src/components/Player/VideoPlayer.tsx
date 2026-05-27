import React, { useRef, useEffect, useCallback, useState } from 'react';
import { useStore } from '@/store/useStore';
import { SubtitleCue, LyricLine, AudioTrackInfo } from '@/types';
import { parseSRT, parseLRC, parseASS } from '@/services/subtitleParser';
import { downloadOnlineSubtitle } from '@/services/MetadataService';
import { EnhancedPlayer } from './EnhancedPlayer';
import MPVPlayer from './MPVPlayer';
import AudioPlayer from './AudioPlayer';
import './VideoPlayer.css';

const electronAPI = (window as any).electronAPI;

const VideoPlayer: React.FC = () => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const audioBoostSetupRef = useRef(false);
  const [showCenterPlay, setShowCenterPlay] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [audioReady, setAudioReady] = useState(false);

  const {
    player,
    updatePlayerState,
    subtitleTracks,
    currentSubtitleId,
    subtitleCues,
    setSubtitleCues,
    lyricLines,
    setLyricLines,
    currentMediaIndex,
    setCurrentMediaIndex,
    playlist,
    currentPlaylistId,
    syncRoom,
    audioTracks,
    setAudioTracks,
    activeAudioTrackId,
    setActiveAudioTrackId,
    useEnhancedPlayer,
    setUseEnhancedPlayer,
    useMpvEngine,
    setUseMpvEngine,
  } = useStore();

  const [mpvErrorMsg, setMpvErrorMsg] = useState('');
  const pgsImageCache = useRef<Map<number, string>>(new Map());

  const targetList = playlist.find((p) => p.id === currentPlaylistId) || playlist[0];
  const currentMedia = player.currentMedia;
  const currentCue = findCurrentCue(subtitleCues, player.currentTime);
  const currentLyric = findCurrentLyric(lyricLines, player.currentTime);
  const visibleLyrics = getVisibleLyrics(lyricLines, player.currentTime);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const onTimeUpdate = () => {
      if (syncRoom && syncRoom.isPlaying) return;
      updatePlayerState({ currentTime: video.currentTime });
    };

    const onDurationChange = () => {
      updatePlayerState({ duration: video.duration || 0 });
    };

    const onPlay = () => {
      updatePlayerState({ isPlaying: true });
      if (audioRef.current && audioReady) {
        audioRef.current.play().catch(() => {});
      }
    };
    const onPause = () => {
      updatePlayerState({ isPlaying: false, isLoading: false });
      if (audioRef.current) audioRef.current.pause();
    };
    const onSeeked = () => {
      if (audioRef.current && audioReady) {
        audioRef.current.currentTime = video.currentTime;
      }
    };
    const onWaiting = () => updatePlayerState({ isLoading: true });
    const onCanPlay = () => {
      updatePlayerState({ isLoading: false });
      setError(null);
    };
    const onEnded = () => {
      updatePlayerState({ isPlaying: false });
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.currentTime = 0;
      }
      if (targetList && currentMediaIndex < targetList.items.length - 1) {
        setCurrentMediaIndex(currentMediaIndex + 1);
      }
    };
    const onError = () => {
      if (!useEnhancedPlayer && currentMedia?.type === 'local') {
        setUseEnhancedPlayer(true);
        return;
      }
      setError('无法播放此媒体文件，格式可能不受支持');
      updatePlayerState({ isLoading: false, isPlaying: false });
    };
    const onVolumeChange = () => {
      if (audioRef.current) {
        audioRef.current.volume = video.volume;
        audioRef.current.muted = video.muted;
      }
    };
    const onRateChange = () => {
      updatePlayerState({ playbackRate: video.playbackRate });
      if (audioRef.current) {
        audioRef.current.playbackRate = video.playbackRate;
      }
    };

    video.addEventListener('timeupdate', onTimeUpdate);
    video.addEventListener('durationchange', onDurationChange);
    video.addEventListener('play', onPlay);
    video.addEventListener('pause', onPause);
    video.addEventListener('seeked', onSeeked);
    video.addEventListener('waiting', onWaiting);
    video.addEventListener('canplay', onCanPlay);
    video.addEventListener('ended', onEnded);
    video.addEventListener('error', onError);
    video.addEventListener('volumechange', onVolumeChange);
    video.addEventListener('ratechange', onRateChange);

    return () => {
      video.removeEventListener('timeupdate', onTimeUpdate);
      video.removeEventListener('durationchange', onDurationChange);
      video.removeEventListener('play', onPlay);
      video.removeEventListener('pause', onPause);
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('waiting', onWaiting);
      video.removeEventListener('canplay', onCanPlay);
      video.removeEventListener('ended', onEnded);
      video.removeEventListener('error', onError);
      video.removeEventListener('volumechange', onVolumeChange);
      video.removeEventListener('ratechange', onRateChange);
    };
  }, [updatePlayerState, targetList, currentMediaIndex, setCurrentMediaIndex, syncRoom, audioReady, useEnhancedPlayer, currentMedia, setUseEnhancedPlayer]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !currentMedia) return;

    setError(null);
    setAudioReady(false);
    setUseEnhancedPlayer(false);
    setAudioTracks([]);
    setActiveAudioTrackId(0);
    updatePlayerState({ isLoading: true });

    let source = currentMedia.path;

    if (currentMedia.type === 'local' && !source.startsWith('file://') && !source.startsWith('blob:')) {
      const normalizedPath = source.replace(/\\/g, '/');
      source = `file:///${normalizedPath.replace(/^\/+/, '')}`;
    }

    video.src = source;
    video.load();

    video.pause();
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      if (currentMedia.separateAudioUrl) {
        audioRef.current.src = currentMedia.separateAudioUrl;
        audioRef.current.load();
      } else {
        audioRef.current.removeAttribute('src');
        audioRef.current.load();
      }
    }

    setSubtitleCues([]);
    setLyricLines([]);
    useStore.getState().setCoverArt(null);
  }, [currentMedia?.id]);

  useEffect(() => {
    const activeTrack = subtitleTracks.find((t) => t.id === currentSubtitleId);
    if (!activeTrack) {
      setSubtitleCues([]);
      return;
    }
    if (activeTrack.type === 'online') {
      const fileId = parseInt((activeTrack.path || '').replace('opensub_', ''));
      if (fileId) {
        downloadOnlineSubtitle(fileId).then((cues) => {
          if (cues) setSubtitleCues(cues);
        });
      }
      return;
    }
    if (!activeTrack.path) {
      setSubtitleCues([]);
      return;
    }
    loadSubtitleFile(activeTrack.path, activeTrack.format);
  }, [currentSubtitleId, subtitleTracks]);

  const loadSupSubtitle = async (path: string) => {
    try {
      const result = await electronAPI?.readBinaryFile(path);
      if (!result) return;
      const { PGSParser } = await import('@/services/PGSParser');
      const parser = new PGSParser();
      const data = parser.parseSegments([{ timestamp: 0, duration: 0, data: result }]);
      const cache = pgsImageCache.current;
      cache.clear();
      const cues = data.map((img: any) => {
        let dataUri = '';
        if (img.rgba && img.width > 0 && img.height > 0) {
          const canvas = document.createElement('canvas');
          canvas.width = img.width;
          canvas.height = img.height;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            const imageData = new ImageData(img.rgba, img.width, img.height);
            ctx.putImageData(imageData, 0, 0);
            dataUri = canvas.toDataURL('image/png');
          }
        }
        cache.set(img.timestamp, dataUri);
        return {
          start: img.timestamp,
          end: img.endTimestamp || img.timestamp + 5,
          text: dataUri ? `<img src="${dataUri}" style="max-width:100%;height:auto;image-rendering:pixelated" />` : '',
        };
      });
      useStore.getState().setSubtitleCues(cues);
    } catch { console.error('Failed to load SUP subtitle'); }
  };

  const loadSubtitleFile = async (path: string, format: string) => {
    try {
      if (format === 'sup' || format === 'pgs') {
        await loadSupSubtitle(path);
        return;
      }
      const content = await electronAPI?.readTextFile(path);
      if (!content) return;

      let cues: SubtitleCue[] = [];
      if (format === 'lrc') {
        cues = [];
        const lyrics = parseLRC(content);
        setLyricLines(lyrics);
        return;
      } else if (format === 'ass' || format === 'ssa') {
        cues = parseASS(content);
      } else {
        cues = parseSRT(content);
      }
      setSubtitleCues(cues);
    } catch {
      console.error('Failed to load subtitle file');
    }
  };

  const initAudioBoost = useCallback(() => {
    if (audioBoostSetupRef.current) return;
    audioBoostSetupRef.current = true;
    try {
      const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
      const gain = ctx.createGain();
      gain.gain.value = 1;
      gain.connect(ctx.destination);

      const video = videoRef.current;
      if (video) {
        const src = ctx.createMediaElementSource(video);
        src.connect(gain);
      }

      audioCtxRef.current = ctx;
      gainNodeRef.current = gain;
    } catch { audioBoostSetupRef.current = false; }
  }, []);

  const handleVideoClick = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    initAudioBoost();
    if (video.paused) {
      video.play();
      if (audioRef.current && audioReady) {
        audioRef.current.play().catch(() => {});
      }
    } else {
      video.pause();
      if (audioRef.current) audioRef.current.pause();
    }
  }, [initAudioBoost, audioReady]);

  const handleCenterPlay = (e: React.MouseEvent) => {
    e.stopPropagation();
    const video = videoRef.current;
    if (!video) return;
    initAudioBoost();
    video.play();
    if (audioRef.current && audioReady) {
      audioRef.current.play().catch(() => {});
    }
  };

  useEffect(() => {
    if (syncRoom && videoRef.current) {
      const video = videoRef.current;
      const audio = audioRef.current;
      const diff = Math.abs(video.currentTime - syncRoom.currentTime);
      if (diff > 1) {
        video.currentTime = syncRoom.currentTime;
        if (audio && audioReady) {
          audio.currentTime = syncRoom.currentTime;
        }
      }
      if (syncRoom.isPlaying && video.paused) {
        video.play().catch(() => {});
        if (audio && audioReady) {
          audio.play().catch(() => {});
        }
      } else if (!syncRoom.isPlaying && !video.paused) {
        video.pause();
        if (audio) audio.pause();
      }
      if (Math.abs(video.playbackRate - syncRoom.playbackRate) > 0.01) {
        video.playbackRate = syncRoom.playbackRate;
        if (audio) {
          audio.playbackRate = syncRoom.playbackRate;
        }
      }
    }
  }, [syncRoom?.currentTime, syncRoom?.isPlaying, syncRoom?.playbackRate, audioReady]);

  useEffect(() => {
    if (!gainNodeRef.current) return;
    const vol = player.isMuted ? 0 : player.volume;
    gainNodeRef.current.gain.value = Math.max(1, vol);
    const video = videoRef.current;
    if (video) {
      video.volume = Math.min(vol, 1);
      video.muted = player.isMuted;
    }
    const audio = audioRef.current;
    if (audio) {
      audio.volume = Math.min(vol, 1);
      audio.muted = player.isMuted;
    }
  }, [player.volume, player.isMuted]);

  useEffect(() => {
    if (!currentMedia?.separateAudioUrl) return;
    setAudioReady(false);
    const timeout = setTimeout(() => {
      setAudioReady(true);
    }, 3000);
    return () => clearTimeout(timeout);
  }, [currentMedia?.id]);

  const storeSeekRef = useRef(false);
  useEffect(() => {
    if (useMpvEngine) return;
    const video = videoRef.current;
    if (!video) return;
    if (Math.abs(video.currentTime - player.currentTime) > 0.5) {
      storeSeekRef.current = true;
      video.currentTime = player.currentTime;
    }
  }, [player.currentTime, useMpvEngine]);

  useEffect(() => {
    if (useMpvEngine) return;
    const video = videoRef.current;
    if (!video) return;
    if (player.isPlaying && video.paused) {
      video.play().catch(() => {});
    } else if (!player.isPlaying && !video.paused) {
      video.pause();
    }
  }, [player.isPlaying, useMpvEngine]);

  useEffect(() => {
    if (useMpvEngine) return;
    const video = videoRef.current;
    if (!video || video.playbackRate === player.playbackRate) return;
    video.playbackRate = player.playbackRate;
  }, [player.playbackRate, useMpvEngine]);

  if (currentMedia?.mediaType === 'audio') {
    return <AudioPlayer />;
  }

  if (!currentMedia) {
    return (
      <div className="video-container" ref={containerRef}>
        <div className="video-empty">
          <svg className="video-empty-icon" viewBox="0 0 64 64" fill="none">
            <path d="M18 8a4 4 0 00-4 4v40a4 4 0 004 4h28a4 4 0 004-4V22L38 8H18z" stroke="currentColor" strokeWidth="2" />
            <path d="M38 8v14h14" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
            <path d="M24 36l12-8-12-8v16z" fill="currentColor" stroke="none" />
            <circle cx="20" cy="20" r="16" stroke="currentColor" strokeWidth="1" opacity="0.2" />
            <circle cx="44" cy="44" r="12" stroke="currentColor" strokeWidth="1" opacity="0.2" />
          </svg>
          <div className="video-empty-text">QPlayer 准备就绪</div>
          <div className="video-empty-hint">
            拖放媒体文件到此处开始播放<br />
            使用右侧工具栏添加媒体
          </div>
        </div>
      </div>
    );
  }

  if (useMpvEngine && currentMedia) {
    return (
      <div className="video-container" ref={containerRef} onClick={handleVideoClick}>
        <MPVPlayer
          src={currentMedia.path}
          isPlaying={player.isPlaying}
          currentTime={player.currentTime}
          playbackRate={player.playbackRate}
          volume={player.volume}
          muted={player.isMuted}
          onTimeUpdate={(t) => updatePlayerState({ currentTime: t })}
          onDurationChange={(d) => updatePlayerState({ duration: d })}
          onPlayStateChange={(p) => updatePlayerState({ isPlaying: p })}
          onLoadingChange={(l) => updatePlayerState({ isLoading: l })}
          onError={(e) => { setMpvErrorMsg(e); setUseMpvEngine(false); updatePlayerState({ isLoading: false }); }}
          onReady={() => { updatePlayerState({ isLoading: false }); setError(null); }}
          onEnded={() => {
            updatePlayerState({ isPlaying: false });
            if (targetList && currentMediaIndex < targetList.items.length - 1) {
              setCurrentMediaIndex(currentMediaIndex + 1);
            }
          }}
          subtitleTrack={currentSubtitleId}
          audioTrack={activeAudioTrackId}
        />
        {player.isLoading && (
          <div className="video-overlay">
            <div className="video-loading">
              <div className="video-spinner" />
              <span>mpv 加载中...</span>
            </div>
          </div>
        )}
      </div>
    );
  }

  if (useEnhancedPlayer && currentMedia) {
    return (
      <div className="video-container" ref={containerRef} onClick={handleVideoClick}>
        <EnhancedPlayer
          src={currentMedia.path}
          isPlaying={player.isPlaying}
          currentTime={player.currentTime}
          playbackRate={player.playbackRate}
          volume={player.volume}
          muted={player.isMuted}
          onTimeUpdate={(t) => updatePlayerState({ currentTime: t })}
          onDurationChange={(d) => updatePlayerState({ duration: d })}
          onPlayStateChange={(p) => updatePlayerState({ isPlaying: p })}
          onLoadingChange={(l) => updatePlayerState({ isLoading: l })}
          onError={(e) => setError(e)}
          onReady={() => { updatePlayerState({ isLoading: false }); setError(null); }}
          onEnded={() => {
            updatePlayerState({ isPlaying: false });
            if (targetList && currentMediaIndex < targetList.items.length - 1) {
              setCurrentMediaIndex(currentMediaIndex + 1);
            }
          }}
          onAudioTracks={(tracks) => { setAudioTracks(tracks); }}
          currentSubtitleCue={currentCue}
          audioTrackIndex={activeAudioTrackId}
        />
        {error && (
          <div className="video-error">
            <svg className="video-error-icon" viewBox="0 0 24 24" fill="none">
              <circle cx="12" cy="12" r="11" stroke="currentColor" strokeWidth="2" />
              <path d="M12 7v5M12 16v1" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
            <div>{error}</div>
          </div>
        )}
        {currentCue && (
          <div className="video-subtitle-display">
            <span className="subtitle-text" dangerouslySetInnerHTML={{ __html: currentCue.text }} />
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      className="video-container"
      ref={containerRef}
      onClick={handleVideoClick}
    >
      <video
        ref={videoRef}
        playsInline
        preload="auto"
        crossOrigin="anonymous"
        style={{ display: error ? 'none' : 'block' }}
      />
      <audio
        ref={audioRef}
        preload="auto"
        onLoadedData={() => setAudioReady(true)}
        onCanPlay={() => setAudioReady(true)}
        onError={(e) => { console.warn('[Audio] load error, using video audio track', e); setAudioReady(true); }}
        style={{ display: 'none' }}
      />

      {error && (
        <div className="video-error">
          <svg className="video-error-icon" viewBox="0 0 24 24" fill="none">
            <circle cx="12" cy="12" r="11" stroke="currentColor" strokeWidth="2" />
            <path d="M12 7v5M12 16v1" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
          <div>{error}</div>
        </div>
      )}

      {(player.isLoading) && (
        <div className="video-overlay">
          <div className="video-loading">
            <div className="video-spinner" />
            <span>加载中{currentMedia?.separateAudioUrl && !audioReady ? '（正在加载音频轨道）' : '...'}</span>
          </div>
        </div>
      )}

      {!player.isPlaying && !player.isLoading && currentMedia && (
        <div className="video-overlay clickable" onClick={handleCenterPlay}>
          <button className="video-play-btn" onClick={handleCenterPlay}>
            <svg viewBox="0 0 24 24" fill="currentColor">
              <path d="M8 5.14v14l11-7-11-7z" />
            </svg>
          </button>
        </div>
      )}

      {currentCue && (
        <div className="video-subtitle-display">
          <span className="subtitle-text" dangerouslySetInnerHTML={{ __html: currentCue.text }} />
        </div>
      )}

      {visibleLyrics.length > 0 && (
        <div className="lyric-display">
          {visibleLyrics.map((line, i) => (
            <div
              key={i}
              className={`lyric-line${line.time === currentLyric?.time ? ' active' : ''}`}
            >
              {line.text}
              {line.translation && (
                <span className="lyric-translation">{line.translation}</span>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

function findCurrentCue(cues: SubtitleCue[], currentTime: number): SubtitleCue | null {
  return cues.find((cue) => currentTime >= cue.start && currentTime <= cue.end) || null;
}

function findCurrentLyric(lines: LyricLine[], currentTime: number): LyricLine | null {
  let current: LyricLine | null = null;
  for (const line of lines) {
    if (currentTime >= line.time) {
      current = line;
    } else {
      break;
    }
  }
  return current;
}

function getVisibleLyrics(lines: LyricLine[], currentTime: number, windowSize: number = 5): LyricLine[] {
  const activeIndex = lines.findIndex((l) => l.time > currentTime) - 1;
  if (activeIndex < 0) return lines.slice(0, windowSize);
  const start = Math.max(0, activeIndex - Math.floor(windowSize / 2));
  return lines.slice(start, start + windowSize);
}

export default VideoPlayer;

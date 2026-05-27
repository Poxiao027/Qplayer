import React, { useRef, useEffect, useState, useCallback } from 'react';
import { useStore } from '@/store/useStore';
import { CoverArt } from '@/types';
import { parseLRC } from '@/services/subtitleParser';
import { searchOnlineLyricsMulti, searchOnlineCoverMulti, LyricResult } from '@/services/MetadataService';
import './AudioPlayer.css';

const electronAPI = (window as any).electronAPI;

const AudioPlayer: React.FC = () => {
  const {
    player, lyricLines, coverArt, syncRoom,
    updatePlayerState, setLyricLines, setCoverArt,
  } = useStore();

  const audioRef = useRef<HTMLAudioElement>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const gainSetupRef = useRef(false);
  const lyricScrollRef = useRef<HTMLDivElement>(null);
  const [searchingMeta, setSearchingMeta] = useState(false);
  const [metaMsg, setMetaMsg] = useState('搜索在线歌词/封面');
  const [currentLineIndex, setCurrentLineIndex] = useState(-1);

  const [lyricResults, setLyricResults] = useState<LyricResult[]>([]);
  const [coverResults, setCoverResults] = useState<CoverArt[]>([]);
  const [showLyricPicker, setShowLyricPicker] = useState(false);
  const [showCoverPicker, setShowCoverPicker] = useState(false);
  const [lyricSource, setLyricSource] = useState('');

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const currentMedia = player.currentMedia;
    if (!currentMedia) return;

    let source = currentMedia.path;
    if (currentMedia.type === 'local' && !source.startsWith('file://') && !source.startsWith('blob:')) {
      const normalizedPath = source.replace(/\\/g, '/');
      source = `file:///${normalizedPath.replace(/^\/+/, '')}`;
    }
    audio.src = source;
    audio.load();
    updatePlayerState({ isLoading: true, duration: currentMedia.duration || 0 });
    setLyricLines([]);
    setCoverArt(null);
    setLyricResults([]);
    setCoverResults([]);
    setLyricSource('');
    setMetaMsg('搜索在线歌词/封面');

    const autoSearchTimer = setTimeout(() => {
      searchMetadataRef.current();
    }, 300);

    const onLoaded = () => updatePlayerState({ isLoading: false, duration: audio.duration || 0 });
    const onTime = () => { if (!syncRoom?.isPlaying) updatePlayerState({ currentTime: audio.currentTime }); };
    const onPlay = () => updatePlayerState({ isPlaying: true });
    const onPause = () => updatePlayerState({ isPlaying: false });
    const onEnd = () => updatePlayerState({ isPlaying: false });
    const onErr = () => updatePlayerState({ isLoading: false });

    audio.addEventListener('loadedmetadata', onLoaded);
    audio.addEventListener('timeupdate', onTime);
    audio.addEventListener('play', onPlay);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('ended', onEnd);
    audio.addEventListener('error', onErr);

    return () => {
      clearTimeout(autoSearchTimer);
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      audio.removeEventListener('loadedmetadata', onLoaded);
      audio.removeEventListener('timeupdate', onTime);
      audio.removeEventListener('play', onPlay);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('ended', onEnd);
      audio.removeEventListener('error', onErr);
      updatePlayerState({ isPlaying: false, isLoading: false });
    };
  }, [player.currentMedia?.id]);

  useEffect(() => {
    if (!syncRoom) return;
    const audio = audioRef.current;
    if (!audio) return;
    const diff = Math.abs(audio.currentTime - syncRoom.currentTime);
    if (diff > 0.5) audio.currentTime = syncRoom.currentTime;
    audio.playbackRate = syncRoom.playbackRate;
    if (syncRoom.isPlaying && audio.paused) audio.play().catch(() => {});
    else if (!syncRoom.isPlaying && !audio.paused) audio.pause();
  }, [syncRoom?.currentTime, syncRoom?.isPlaying, syncRoom?.playbackRate]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || gainSetupRef.current) return;
    gainSetupRef.current = true;
    try {
      const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
      const gain = ctx.createGain();
      gain.gain.value = 1;
      gain.connect(ctx.destination);
      const src = ctx.createMediaElementSource(audio);
      src.connect(gain);
      audioCtxRef.current = ctx;
      gainNodeRef.current = gain;
    } catch { gainSetupRef.current = false; }
  }, [player.currentMedia?.id]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const vol = player.isMuted ? 0 : player.volume;
    if (gainNodeRef.current) {
      gainNodeRef.current.gain.value = Math.max(1, vol);
    }
    audio.volume = Math.min(vol, 1);
    audio.muted = player.isMuted;
  }, [player.volume, player.isMuted]);

  useEffect(() => {
    if (lyricLines.length === 0) { setCurrentLineIndex(-1); return; }
    const idx = lyricLines.findIndex((l, i) => {
      const next = lyricLines[i + 1];
      return player.currentTime >= l.time && (!next || player.currentTime < next.time);
    });
    setCurrentLineIndex(idx);
    if (lyricScrollRef.current && idx >= 0) {
      const lineEl = lyricScrollRef.current.children[idx] as HTMLElement;
      if (lineEl) lineEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [player.currentTime, lyricLines]);

  const selectLyric = useCallback((r: LyricResult) => {
    setLyricLines(r.lines);
    setLyricSource(`${r.source} · ${r.artist} - ${r.title}`);
    setShowLyricPicker(false);
  }, [setLyricLines]);

  const selectCover = useCallback((c: CoverArt) => {
    setCoverArt(c);
    setShowCoverPicker(false);
  }, [setCoverArt]);

  const searchMetadata = useCallback(async () => {
    const currentMedia = player.currentMedia;
    if (!currentMedia) return;
    setSearchingMeta(true);
    setMetaMsg('搜索在线歌词/封面');

    const msgs: string[] = [];

    if (lyricLines.length === 0) {
      setMetaMsg('正在搜索歌词...');
      const results = await searchOnlineLyricsMulti(currentMedia.name);
      setLyricResults(results);
      if (results.length === 1) {
        selectLyric(results[0]);
        msgs.push(`歌词 ${results[0].lines.length} 行`);
      } else if (results.length > 1) {
        setShowLyricPicker(true);
        msgs.push(`找到 ${results.length} 个歌词版本`);
      } else {
        msgs.push('未找到在线歌词');
      }
    }

    if (!coverArt) {
      setMetaMsg('正在查找封面...');
      const localCover = await electronAPI?.findCover(currentMedia.path);
      if (localCover) {
        setCoverArt({ url: localCover, source: 'local' });
        msgs.push('本地封面');
      } else {
        const results = await searchOnlineCoverMulti(currentMedia.name);
        setCoverResults(results);
        if (results.length === 1) {
          selectCover(results[0]);
          msgs.push('在线封面');
        } else if (results.length > 1) {
          setShowCoverPicker(true);
          msgs.push(`找到 ${results.length} 个封面`);
        } else {
          msgs.push('未找到封面');
        }
      }
    }

    setMetaMsg(msgs.length > 0 ? msgs.join(' · ') : '未获取到任何资源');
    setSearchingMeta(false);
  }, [player.currentMedia, lyricLines, coverArt, selectLyric, selectCover, setLyricLines, setCoverArt]);

  const searchMetadataRef = useRef(searchMetadata);
  useEffect(() => { searchMetadataRef.current = searchMetadata; });

  const handleLoadLocalLyric = useCallback(async () => {
    try {
      const files = await electronAPI?.openLyric();
      if (files && files.length > 0) {
        for (const filePath of files) {
          const content = await electronAPI?.readTextFile(filePath);
          if (content) {
            setLyricLines(parseLRC(content));
            setLyricSource('本地文件');
          }
        }
      }
    } catch {}
  }, [setLyricLines]);

  const handleLoadLocalCover = useCallback(async () => {
    try {
      const files = await electronAPI?.openImage();
      if (files && files.length > 0) {
        const coverUrl = `file:///${files[0].replace(/\\/g, '/')}`;
        setCoverArt({ url: coverUrl, source: 'local' });
      }
    } catch {}
  }, [setCoverArt]);

  return (
    <div className="audio-player">
      <audio ref={audioRef} preload="auto" />

      <div className="audio-bg">
        {coverArt && <div className="audio-bg-cover" style={{ backgroundImage: `url(${coverArt.url})` }} />}
        <div className="audio-bg-overlay" />
        {!coverArt && <div className="audio-bg-gradient" />}
      </div>

      <div className="audio-main">
        <div className="audio-cover-section">
          <div className={`audio-cover-wrap ${!coverArt ? 'no-cover' : ''} ${player.isPlaying ? 'playing' : ''}`}
               onClick={() => { if (coverResults.length > 1) setShowCoverPicker(v => !v); }}>
            {coverArt ? (
              <img src={coverArt.url} alt="" className="audio-cover-img" />
            ) : (
              <svg className="audio-cover-placeholder" viewBox="0 0 64 64" fill="none">
                <circle cx="32" cy="32" r="30" stroke="currentColor" strokeWidth="2" />
                <circle cx="32" cy="32" r="16" fill="currentColor" opacity="0.3" />
              </svg>
            )}
            {coverResults.length > 1 && (
              <div className="audio-cover-badge">{coverResults.length}</div>
            )}
          </div>

          {showCoverPicker && coverResults.length > 1 && (
            <div className="audio-picker cover-picker">
              <div className="audio-picker-title">选择封面 ({coverResults.length})</div>
              <div className="audio-picker-grid">
                {coverResults.map((c, i) => (
                  <div key={i} className={`audio-picker-cover${coverArt?.url === c.url ? ' active' : ''}`}
                       onClick={() => selectCover(c)}>
                    <img src={c.url} alt="" />
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="audio-cover-actions">
            <button className="audio-meta-btn" onClick={searchMetadata} disabled={searchingMeta}>
              {searchingMeta ? <div className="mini-spinner" /> : (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="11" cy="11" r="8" /><path d="M21 21l-4.35-4.35" />
                </svg>
              )}
              <span>{searchingMeta ? '搜索中...' : metaMsg}</span>
            </button>
            <div className="audio-meta-btns">
              <button className="audio-meta-btn-sm" onClick={handleLoadLocalLyric} title="加载本地歌词(.lrc)">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>
              </button>
              <button className="audio-meta-btn-sm" onClick={handleLoadLocalCover} title="加载本地封面图">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>
              </button>
            </div>
          </div>
        </div>

        <div className="audio-lyric-section">
          {showLyricPicker && lyricResults.length > 1 && (
            <div className="audio-picker lyric-picker">
              <div className="audio-picker-title">选择歌词版本 ({lyricResults.length})</div>
              {lyricResults.map((r, i) => (
                <div key={i} className={`audio-picker-item${lyricSource === `${r.source} · ${r.artist} - ${r.title}` ? ' active' : ''}`}
                     onClick={() => selectLyric(r)}>
                  <span className="audio-picker-source">{r.source}</span>
                  <span className="audio-picker-info">{r.artist} - {r.title}</span>
                  <span className="audio-picker-count">{r.lines.length}行</span>
                </div>
              ))}
            </div>
          )}

          <div className="audio-lyric-scroll" ref={lyricScrollRef}>
            {lyricLines.length === 0 ? (
              <div className="audio-lyric-empty">
                <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1" opacity="0.3">
                  <path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" />
                </svg>
                <p>暂无歌词</p>
              </div>
            ) : (
              lyricLines.map((line, i) => (
                <div
                  key={i}
                  className={`audio-lyric-line ${i === currentLineIndex ? 'active' : ''} ${i < currentLineIndex ? 'past' : ''}`}
                >
                  <p className="audio-lyric-text">{line.text}</p>
                  {line.translation && <p className="audio-lyric-trans">{line.translation}</p>}
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      <div className="audio-info-bar">
        <div className="audio-track-name">{player.currentMedia?.name || '未选择音频'}</div>
        <div className="audio-track-meta">
          {lyricSource && <span>🎤 {lyricSource}</span>}
          {coverArt && <span>🎵 {coverArt.source === 'online' ? '在线封面' : '本地封面'}</span>}
          {showLyricPicker && lyricResults.length > 1 && (
            <button className="audio-info-pick-btn" onClick={() => setShowLyricPicker(v => !v)}>
              {lyricResults.length}个版本
            </button>
          )}
          {showCoverPicker && coverResults.length > 1 && (
            <button className="audio-info-pick-btn" onClick={() => setShowCoverPicker(v => !v)}>
              {coverResults.length}个封面
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export default AudioPlayer;

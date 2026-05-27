import React, { useCallback, useRef, useState } from 'react';
import { useStore } from '@/store/useStore';
import { SubtitleTrack, SubtitleCue } from '@/types';
import { searchOnlineSubtitles, downloadOnlineSubtitle } from '@/services/MetadataService';
import './SubtitlePanel.css';

const electronAPI = (window as any).electronAPI;

const SubtitlePanel: React.FC = () => {
  const {
    subtitleTracks,
    currentSubtitleId,
    setCurrentSubtitleId,
    addSubtitleTrack,
    removeSubtitleTrack,
    subtitleCues,
    player,
    toggleSubtitlePanel,
  } = useStore();

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [searchingOnline, setSearchingOnline] = useState(false);
  const [searchMsg, setSearchMsg] = useState<{ type: 'empty' | 'error' | 'ok' | null; text: string }>({ type: null, text: '' });

  const handleAddSubtitle = useCallback(async () => {
    try {
      const files = await electronAPI?.openSubtitle();
      if (files && files.length > 0) {
        for (const filePath of files) {
          const ext = filePath.split('.').pop()?.toLowerCase() || '';
          const formatMap: Record<string, SubtitleTrack['format']> = {
            srt: 'srt', ass: 'ass', ssa: 'ssa', vtt: 'vtt', lrc: 'lrc', sub: 'srt',
          };
          const format = formatMap[ext] || 'srt';
          const name = filePath.split(/[/\\]/).pop() || filePath;
          const track: SubtitleTrack = {
            id: `sub_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
            name,
            language: 'und',
            path: filePath,
            type: 'external',
            format,
          };
          addSubtitleTrack(track);
        }
      }
    } catch (err) {
      console.error('Failed to load subtitle', err);
    }
  }, [addSubtitleTrack]);

  const handleSearchOnline = useCallback(async () => {
    const media = player.currentMedia;
    if (!media) {
      setSearchMsg({ type: 'error', text: '没有正在播放的媒体' });
      return;
    }
    setSearchingOnline(true);
    setSearchMsg({ type: null, text: '' });
    try {
      const tracks = await searchOnlineSubtitles(media.name);
      if (tracks.length === 0) {
        setSearchMsg({ type: 'empty', text: `未找到「${media.name}」的在线字幕` });
      } else {
        for (const t of tracks) addSubtitleTrack(t);
        setSearchMsg({ type: 'ok', text: `找到 ${tracks.length} 个字幕` });
      }
    } catch {
      setSearchMsg({ type: 'error', text: '搜索失败，请检查网络' });
    }
    setSearchingOnline(false);
  }, [player.currentMedia, addSubtitleTrack]);

  const currentCue = subtitleCues.find(
    (cue) => player.currentTime >= cue.start && player.currentTime <= cue.end
  );

  return (
    <div className="subtitle-panel">
      <div className="subtitle-header">
        <div className="subtitle-title">字幕与歌词</div>
        <div className="subtitle-actions">
          <button className="subtitle-btn" onClick={handleAddSubtitle} title="加载本地字幕">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z"/></svg>
          </button>
          <button className={`subtitle-btn${searchingOnline ? ' loading' : ''}`} onClick={handleSearchOnline} disabled={searchingOnline} title="搜索在线字幕">
            {searchingOnline ? (
              <span className="subtitle-btn-spin">⟳</span>
            ) : (
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/>
              </svg>
            )}
          </button>
          <button className="subtitle-btn" onClick={toggleSubtitlePanel} title="关闭">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/></svg>
          </button>
        </div>
      </div>

      {searchMsg.type && (
        <div className={`subtitle-search-msg ${searchMsg.type}`}>
          {searchMsg.type === 'empty' && '📭 '}
          {searchMsg.type === 'error' && '⚠️ '}
          {searchMsg.type === 'ok' && '✅ '}
          {searchMsg.text}
        </div>
      )}

      <div className="subtitle-tracks">
        <div
          className={`subtitle-track${currentSubtitleId === null ? ' active' : ''}`}
          onClick={() => setCurrentSubtitleId(null)}
        >
          <div className="subtitle-track-radio" />
          <span>无字幕</span>
        </div>
        {subtitleTracks.map((track) => (
          <div
            key={track.id}
            className={`subtitle-track${currentSubtitleId === track.id ? ' active' : ''}`}
          >
            <div
              className="subtitle-track-radio"
              onClick={() => setCurrentSubtitleId(track.id)}
            />
            <span className="subtitle-track-name" onClick={() => setCurrentSubtitleId(track.id)}>
              {track.name}
              <span className="subtitle-track-format">({track.format.toUpperCase()})</span>
            </span>
            <button
              className="subtitle-track-remove"
              onClick={() => removeSubtitleTrack(track.id)}
              title="移除"
            >
              <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor"><path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/></svg>
            </button>
          </div>
        ))}
      </div>

      {currentCue && (
        <div className="subtitle-preview">
          <div className="subtitle-preview-label">当前字幕预览</div>
          <div className="subtitle-preview-text" dangerouslySetInnerHTML={{ __html: currentCue.text }} />
          <div className="subtitle-preview-time">
            {formatTime(currentCue.start)} → {formatTime(currentCue.end)}
          </div>
        </div>
      )}

      {subtitleTracks.length === 0 && (
        <div className="subtitle-empty">
          <svg width="36" height="36" viewBox="0 0 24 24" fill="none" opacity="0.3">
            <rect x="2" y="2" width="20" height="20" rx="3" stroke="currentColor" strokeWidth="2" />
            <path d="M7 13h10M7 17h6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
          <div>暂无字幕轨道</div>
          <div style={{ fontSize: 12, marginTop: 4 }}>点击 + 加载 .srt / .ass / .lrc 文件</div>
        </div>
      )}
    </div>
  );
};

function formatTime(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export default SubtitlePanel;

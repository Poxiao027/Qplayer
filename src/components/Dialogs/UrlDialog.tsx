import React, { useState, useMemo, useCallback } from 'react';
import { useStore } from '@/store/useStore';
import { MediaItem } from '@/types';
import { detectPlatform } from '@/services/UrlDetector';
import './UrlDialog.css';

const electronAPI = (window as any).electronAPI;

const UrlDialog: React.FC = () => {
  const { addToPlaylist, setShowUrlDialog } = useStore();
  const [url, setUrl] = useState('');
  const [name, setName] = useState('');
  const [extracting, setExtracting] = useState(false);
  const [extractError, setExtractError] = useState<string | null>(null);

  const platform = useMemo(() => detectPlatform(url), [url]);

  const playUrl = useCallback((directUrl: string, audioUrl?: string, displayName?: string) => {
    const item: MediaItem = {
      id: '',
      name: displayName || name.trim() || directUrl.split('/').pop()?.split('?')[0] || '在线媒体',
      path: directUrl.trim(),
      type: 'url',
      separateAudioUrl: audioUrl || undefined,
    };
    addToPlaylist([item]);
    setShowUrlDialog(false);
  }, [addToPlaylist, name, setShowUrlDialog]);

  const handleSubmit = useCallback(async () => {
    if (!url.trim()) return;
    setExtractError(null);

    if (platform.canPlay) {
      playUrl(url.trim());
      return;
    }

    if (platform.canExtract) {
      setExtracting(true);
      try {
        const result = await electronAPI?.extractUrl(url.trim());
        if (result?.success && result.videoUrl) {
          playUrl(result.videoUrl, result.audioUrl, name.trim() || undefined);
        } else {
          setExtractError(result?.error || '提取失败，请重试');
        }
      } catch {
        setExtractError('提取过程出错，请检查 yt-dlp 是否已安装');
      } finally {
        setExtracting(false);
      }
      return;
    }

    setExtractError('无法识别此链接格式');
  }, [url, name, platform, playUrl]);

  const handleOpenInBrowser = useCallback(() => {
    if (url.trim()) {
      electronAPI?.openExternal(url.trim());
    }
    setShowUrlDialog(false);
  }, [url, setShowUrlDialog]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') handleSubmit();
    if (e.key === 'Escape') setShowUrlDialog(false);
  };

  const handleTryAnyway = () => {
    playUrl(url.trim());
  };

  return (
    <div className="dialog-overlay" onClick={() => setShowUrlDialog(false)}>
      <div className="dialog url-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="dialog-header">
          <div className="dialog-title">打开网络地址</div>
          <button className="dialog-close" onClick={() => setShowUrlDialog(false)}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/></svg>
          </button>
        </div>
        <div className="dialog-body">
          <label className="dialog-label">媒体 URL / 网页链接</label>
          <input
            className="dialog-input"
            value={url}
            onChange={(e) => { setUrl(e.target.value); setExtractError(null); }}
            onKeyDown={handleKeyDown}
            onContextMenu={(e) => e.stopPropagation()}
            placeholder="粘贴直链、B站/YouTube 链接..."
            autoFocus
          />
          {platform.title && (
            <div className={`url-detect ${platform.canPlay ? 'url-detect-ok' : platform.canExtract ? 'url-detect-extract' : 'url-detect-warn'}`}>
              {platform.canPlay ? (
                <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/></svg>
              ) : platform.canExtract ? (
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/></svg>
              ) : (
                <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-2h2v2zm0-4h-2V7h2v6z"/></svg>
              )}
              <span>识别为: {platform.title}</span>
              {platform.canExtract && <span> — 将自动提取直链</span>}
            </div>
          )}

          {extracting && (
            <div className="url-extracting">
              <div className="video-spinner" />
              <span>正在提取直链...</span>
            </div>
          )}

          {extractError && (
            <div className="url-browser-hint">
              <div className="url-browser-hint-title">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-2h2v2zm0-4h-2V7h2v6z"/></svg>
                提取失败
              </div>
              <div className="url-browser-hint-text">
                {extractError}
              </div>
              <div className="url-browser-hint-text" style={{ marginTop: 4, fontSize: 11, opacity: 0.6 }}>
                {extractError.includes('pip install') ? null : '可尝试在浏览器中打开或手动提取直链后粘贴'}
              </div>
              <div className="url-browser-actions">
                <button className="dialog-btn confirm" onClick={handleOpenInBrowser}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>
                  在浏览器中打开
                </button>
                <button className="dialog-btn cancel" onClick={handleTryAnyway}>仍然尝试播放</button>
              </div>
            </div>
          )}

          {!extractError && !extracting && (
            <>
              <label className="dialog-label" style={{ marginTop: 12 }}>显示名称 (可选)</label>
              <input
                className="dialog-input"
                value={name}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="自定义显示名称"
              />
            </>
          )}
        </div>

        {!extractError && (
          <div className="dialog-footer">
            <div className="dialog-footer-hint">
              {platform.canExtract ? '需 yt-dlp · 自动提取直链' : '支持: .mp4 .mkv .webm .m3u8 等直链'}
            </div>
            <button className="dialog-btn cancel" onClick={() => setShowUrlDialog(false)}>取消</button>
            <button className="dialog-btn confirm" onClick={handleSubmit} disabled={extracting}>
              {extracting ? '提取中...' : platform.canExtract ? '提取并播放' : '打开'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

export default UrlDialog;

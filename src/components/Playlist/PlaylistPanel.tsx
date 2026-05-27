import React, { useCallback, useState, useRef, useEffect } from 'react';
import { useStore } from '@/store/useStore';
import { parsePlaylistFile, exportToM3U8 } from '@/services/PlaylistService';
import './PlaylistPanel.css';

const electronAPI = (window as any).electronAPI;

const PlaylistPanel: React.FC = () => {
  const {
    playlist,
    currentPlaylistId,
    currentMediaIndex,
    setCurrentMediaIndex,
    removeFromPlaylist,
    addToPlaylist,
    createPlaylist,
    switchPlaylist,
    deletePlaylist,
    player,
    togglePlaylist,
  } = useStore();

  const [dragOver, setDragOver] = useState(false);
  const [showNewForm, setShowNewForm] = useState(false);
  const [newName, setNewName] = useState('');
  const [toast, setToast] = useState('');
  const nameInputRef = useRef<HTMLInputElement>(null);
  const targetList = playlist.find((p) => p.id === currentPlaylistId) || playlist[0]!;

  useEffect(() => {
    if (showNewForm && nameInputRef.current) {
      nameInputRef.current.focus();
    }
  }, [showNewForm]);

  useEffect(() => {
    if (toast) {
      const t = setTimeout(() => setToast(''), 2500);
      return () => clearTimeout(t);
    }
  }, [toast]);

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOver(true);
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOver(false);
  }, []);

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOver(false);
    const droppedFiles = Array.from(e.dataTransfer.files);
    const mediaFiles = droppedFiles.filter((f) => {
      const ext = f.name.split('.').pop()?.toLowerCase() || '';
      if (['m3u', 'm3u8', 'pls', 'xspf'].includes(ext)) return false;
      return true;
    });
    if (mediaFiles.length === 0) return;
    const items = mediaFiles.map((f) => ({
      id: '',
      name: f.name,
      path: (f as any).path || f.name,
      type: 'local' as const,
      size: f.size,
      format: f.name.split('.').pop()?.toLowerCase() || '',
    }));
    addToPlaylist(items);
  }, [addToPlaylist]);

  const handleCreate = useCallback(() => {
    const name = newName.trim();
    if (!name) return;
    createPlaylist(name + '.m3u8');
    setNewName('');
    setShowNewForm(false);
    setToast('已创建: ' + name + '.m3u8');
  }, [newName, createPlaylist]);

  const handleNewFormKey = useCallback((e: React.KeyboardEvent) => {
    if (e.key === 'Enter') handleCreate();
    if (e.key === 'Escape') {
      setShowNewForm(false);
      setNewName('');
    }
  }, [handleCreate]);

  const handleAddFiles = useCallback(async () => {
    const files = await electronAPI?.openFile();
    if (!files || files.length === 0) return;
    const items = [];
    for (const filePath of files) {
      const info = await electronAPI.getFileInfo(filePath);
      if (info) {
        items.push({
          id: '',
          name: info.name,
          path: filePath,
          type: 'local' as const,
          size: info.size,
          format: info.ext,
        });
      }
    }
    if (items.length > 0) {
      addToPlaylist(items);
      setToast('已添加 ' + items.length + ' 个文件');
    }
  }, [addToPlaylist]);

  const handleImportPlaylist = useCallback(async () => {
    const filePath = await electronAPI?.openPlaylist();
    if (!filePath) return;
    const content = await electronAPI?.readTextFile(filePath);
    if (!content) {
      setToast('无法读取文件');
      return;
    }
    const result = parsePlaylistFile(content, filePath.split(/[/\\]/).pop() || '导入列表');
    const items: any[] = [];
    for (const item of result.items) {
      const info = await electronAPI?.getFileInfo(item.path);
      items.push({
        id: '',
        name: info?.name || item.path.split(/[/\\]/).pop() || item.path,
        path: item.path,
        type: 'local' as const,
        size: info?.size || 0,
        format: info?.ext || '',
      });
    }
    if (items.length > 0) {
      createPlaylist(result.name);
      addToPlaylist(items);
      setToast('已导入: ' + result.name + ' (' + items.length + ' 项)');
    } else {
      setToast('列表为空，未导入任何项目');
    }
  }, [addToPlaylist, createPlaylist]);

  const handleExportPlaylist = useCallback(async () => {
    const list = targetList;
    if (!list || list.items.length === 0) return;
    const content = exportToM3U8(list.name, list.items);
    const filePath = await electronAPI?.exportPlaylist(list.name, content);
    if (filePath) {
      setToast('已导出');
    }
  }, [targetList]);

  const formatSize = (size?: number): string => {
    if (!size) return '';
    if (size < 1024 * 1024) return `${(size / 1024).toFixed(0)} KB`;
    if (size < 1024 * 1024 * 1024) return `${(size / (1024 * 1024)).toFixed(1)} MB`;
    return `${(size / (1024 * 1024 * 1024)).toFixed(1)} GB`;
  };

  return (
    <div
      className={`playlist-panel${dragOver ? ' drag-over' : ''}`}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <div className="playlist-header">
        <div>
          <div className="playlist-title">{targetList?.name || '播放列表'}</div>
          <div className="playlist-count">{targetList?.items.length || 0} 个项目</div>
        </div>
        <div className="playlist-actions">
          <button className="playlist-btn" onClick={handleAddFiles} title="添加文件 (Ctrl+O)">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z"/></svg>
          </button>
          <button className="playlist-btn" onClick={() => setShowNewForm(v => !v)} title="新建播放列表">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="12" y1="18" x2="12" y2="12"/><line x1="9" y1="15" x2="15" y2="15"/></svg>
          </button>
          <button className="playlist-btn" onClick={handleImportPlaylist} title="导入播放列表 (.m3u/.m3u8/.pls/.xspf)">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/><path d="M12 18v-6"/><path d="M9 15l3-3 3 3"/></svg>
          </button>
          <button className="playlist-btn" onClick={handleExportPlaylist} title="导出播放列表" disabled={!targetList || targetList.items.length === 0}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/><path d="M12 10v6"/><path d="M9 13l3 3 3-3"/></svg>
          </button>
          <button className="playlist-btn playlist-btn-close" onClick={togglePlaylist} title="关闭播放列表面板">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/></svg>
          </button>
        </div>
      </div>

      {toast && <div className="playlist-toast">{toast}</div>}

      {showNewForm && (
        <div className="playlist-new-form">
          <div className="playlist-new-row">
            <svg className="playlist-new-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
            <input
              ref={nameInputRef}
              className="playlist-new-input"
              placeholder="播放列表名称"
              value={newName}
              onChange={e => setNewName(e.target.value)}
              onKeyDown={handleNewFormKey}
            />
            <span className="playlist-new-ext">.m3u8</span>
            <button className="playlist-new-btn" onClick={handleCreate} disabled={!newName.trim()}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/></svg>
            </button>
          </div>
        </div>
      )}

      {playlist.length > 1 && (
        <div className="playlist-tabs">
          {playlist.map((pl) => (
            <div
              key={pl.id}
              className={`playlist-tab${pl.id === currentPlaylistId ? ' active' : ''}`}
              onClick={() => switchPlaylist(pl.id)}
            >
              <span className="playlist-tab-name">{pl.name}</span>
              <span className="playlist-tab-count">{pl.items.length}</span>
              {pl.id !== 'default' && pl.id !== currentPlaylistId && (
                <button
                  className="playlist-tab-del"
                  onClick={(e) => { e.stopPropagation(); deletePlaylist(pl.id); }}
                  title="删除"
                >
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor"><path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/></svg>
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {(!targetList || targetList.items.length === 0) ? (
        <div className="playlist-empty" onDrop={handleDrop}>
          <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" opacity="0.3">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6z"/>
            <path d="M14 2v6h6"/>
            <line x1="12" y1="13" x2="12" y2="19"/>
            <line x1="9" y1="16" x2="15" y2="16"/>
          </svg>
          <div className="playlist-empty-text">播放列表为空</div>
          <div className="playlist-empty-hint">
            <span className="playlist-empty-btn" onClick={handleAddFiles}>添加文件</span>
            <span> 或拖放媒体文件到此处</span>
          </div>
        </div>
      ) : (
        <div className="playlist-list">
          {targetList.items.map((item, index) => (
            <div
              key={item.id || index}
              className={`playlist-item${index === currentMediaIndex ? ' active' : ''}`}
              onClick={() => setCurrentMediaIndex(index)}
              onDoubleClick={() => setCurrentMediaIndex(index)}
            >
              <div className="playlist-item-num">{index + 1}</div>
              <div className="playlist-item-icon">
                {index === currentMediaIndex && player.isPlaying ? (
                  <div className="playlist-item-playing">
                    <div className="bar" /><div className="bar" /><div className="bar" />
                  </div>
                ) : (
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>
                )}
              </div>
              <div className="playlist-item-info">
                <div className="playlist-item-name">{item.name}</div>
                <div className="playlist-item-meta">
                  {item.format?.toUpperCase()} {formatSize(item.size)}
                </div>
              </div>
              <button
                className="playlist-item-remove"
                onClick={(e) => {
                  e.stopPropagation();
                  removeFromPlaylist(item.id);
                }}
                title="移除"
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/></svg>
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default PlaylistPanel;

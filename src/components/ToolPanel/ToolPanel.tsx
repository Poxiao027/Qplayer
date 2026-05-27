import React, { useCallback } from 'react';
import { useStore } from '@/store/useStore';
import { MediaItem } from '@/types';
import './ToolPanel.css';

const electronAPI = (window as any).electronAPI;

const ToolPanel: React.FC = () => {
  const { addToPlaylist, setShowUrlDialog } = useStore();

  const handleOpenFile = useCallback(async () => {
    const files = await electronAPI?.openFile();
    if (files && files.length > 0) {
      const items: MediaItem[] = [];
      for (const filePath of files) {
        const info = await electronAPI?.getFileInfo(filePath);
        if (info) {
          items.push({
            id: '',
            name: info.name,
            path: filePath,
            type: 'local',
            size: info.size,
            format: info.ext,
          });
        }
      }
      if (items.length > 0) {
        addToPlaylist(items);
      }
    }
  }, [addToPlaylist]);

  const handleOpenFolder = useCallback(async () => {
    const result = await electronAPI?.openFolder();
    if (result && result.files.length > 0) {
      const items: MediaItem[] = result.files.map((f: { name: string; path: string; size: number; ext: string }) => ({
        id: '',
        name: f.name,
        path: f.path,
        type: 'local' as const,
        size: f.size,
        format: f.ext,
      }));
      addToPlaylist(items);
    }
  }, [addToPlaylist]);

  const handleOpenUrl = useCallback(() => {
    setShowUrlDialog(true);
  }, [setShowUrlDialog]);

  return (
    <div className="tool-panel">
      <button className="tool-btn" onClick={handleOpenFile} title="打开文件 (Ctrl+O)">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
          <path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z" />
          <polyline points="14 2 14 8 20 8" />
          <line x1="12" y1="12" x2="12" y2="18" />
          <line x1="9" y1="15" x2="15" y2="15" />
        </svg>
        <span className="tool-btn-label">文件</span>
      </button>

      <button className="tool-btn" onClick={handleOpenFolder} title="打开文件夹 (Ctrl+Shift+O)">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
          <path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z" />
          <line x1="12" y1="11" x2="12" y2="17" />
          <line x1="9" y1="14" x2="15" y2="14" />
        </svg>
        <span className="tool-btn-label">文件夹</span>
      </button>

      <button className="tool-btn" onClick={handleOpenUrl} title="打开链接 (Ctrl+U)">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
          <path d="M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71" />
          <path d="M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71" />
        </svg>
        <span className="tool-btn-label">链接</span>
      </button>
    </div>
  );
};

export default ToolPanel;

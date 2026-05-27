import React, { useEffect, useCallback, useState, useRef } from 'react';
import { useStore } from '@/store/useStore';
import { MediaItem } from '@/types';
import TitleBar from '@/components/TitleBar/TitleBar';
import VideoPlayer from '@/components/Player/VideoPlayer';
import ControlBar from '@/components/ControlBar/ControlBar';
import ToolPanel from '@/components/ToolPanel/ToolPanel';
import PlaylistPanel from '@/components/Playlist/PlaylistPanel';
import SubtitlePanel from '@/components/Subtitle/SubtitlePanel';
import SyncPanel from '@/components/Sync/SyncPanel';
import { JellyfinPanel } from '@/components/Jellyfin/JellyfinPanel';
import UrlDialog from '@/components/Dialogs/UrlDialog';
import './styles/app.css';

const electronAPI = (window as any).electronAPI;

const FULLSCREEN_HIDE_DELAY = 3000;

const App: React.FC = () => {
  const {
    addToPlaylist,
    togglePlaylist,
    toggleSubtitlePanel,
    toggleSyncPanel,
    setShowUrlDialog,
    loadSavedPlaylists,
    showPlaylist,
    showSubtitlePanel,
    showSyncPanel,
    showJellyfinPanel,
    showUrlDialog,
    player,
    isFullscreen,
    setFullscreen,
  } = useStore();

  const [dragOver, setDragOver] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const panelsBeforeFS = useRef<{ playlist: boolean; subtitle: boolean; sync: boolean; jellyfin: boolean } | null>(null);

  const handleToggleFullscreen = useCallback(async () => {
    if (document.fullscreenElement) {
      document.exitFullscreen();
    } else {
      try {
        await document.documentElement.requestFullscreen();
      } catch {
        electronAPI?.setFullscreen?.(true);
        setFullscreen(true);
        const state = useStore.getState();
        panelsBeforeFS.current = { playlist: state.showPlaylist, subtitle: state.showSubtitlePanel, sync: state.showSyncPanel, jellyfin: state.showJellyfinPanel };
        if (state.showPlaylist) state.togglePlaylist();
        if (state.showSubtitlePanel) state.toggleSubtitlePanel();
        if (state.showSyncPanel) state.toggleSyncPanel();
        if (state.showJellyfinPanel) state.toggleJellyfinPanel();
      }
    }
  }, [setFullscreen]);

  useEffect(() => { loadSavedPlaylists(); }, [loadSavedPlaylists]);

  useEffect(() => {
    const onFSChange = () => {
      const full = !!document.fullscreenElement;
      setFullscreen(full);
      const state = useStore.getState();
      if (full) {
        panelsBeforeFS.current = { playlist: state.showPlaylist, subtitle: state.showSubtitlePanel, sync: state.showSyncPanel, jellyfin: state.showJellyfinPanel };
        if (state.showPlaylist) state.togglePlaylist();
        if (state.showSubtitlePanel) state.toggleSubtitlePanel();
        if (state.showSyncPanel) state.toggleSyncPanel();
        if (state.showJellyfinPanel) state.toggleJellyfinPanel();
      } else {
        if (panelsBeforeFS.current) {
          const prev = panelsBeforeFS.current;
          panelsBeforeFS.current = null;
          const cur = useStore.getState();
          if (prev.playlist && !cur.showPlaylist) cur.togglePlaylist();
          if (prev.subtitle && !cur.showSubtitlePanel) cur.toggleSubtitlePanel();
          if (prev.sync && !cur.showSyncPanel) cur.toggleSyncPanel();
          if (prev.jellyfin && !cur.showJellyfinPanel) cur.toggleJellyfinPanel();
        }
      }
    };
    document.addEventListener('fullscreenchange', onFSChange);
    return () => document.removeEventListener('fullscreenchange', onFSChange);
  }, [setFullscreen]);

  const resetHideTimer = useCallback(() => {
    if (hideTimerRef.current) {
      clearTimeout(hideTimerRef.current);
    }
    setControlsVisible(true);
    if (isFullscreen) {
      hideTimerRef.current = setTimeout(() => {
        setControlsVisible(false);
      }, FULLSCREEN_HIDE_DELAY);
    }
  }, [isFullscreen]);

  useEffect(() => {
    if (isFullscreen) {
      resetHideTimer();
    } else {
      if (hideTimerRef.current) {
        clearTimeout(hideTimerRef.current);
      }
      setControlsVisible(true);
    }
    return () => {
      if (hideTimerRef.current) {
        clearTimeout(hideTimerRef.current);
      }
    };
  }, [isFullscreen, resetHideTimer]);

  const handleMouseMove = useCallback(() => {
    if (isFullscreen) {
      resetHideTimer();
    }
  }, [isFullscreen, resetHideTimer]);

  const handleMenuEvents = useCallback(() => {
    if (!electronAPI) return () => {};
    const cleanups: (() => void)[] = [];

    cleanups.push(
      electronAPI.onMenuEvent('menu:openFile', async () => {
        const files = await electronAPI.openFile();
        if (files && files.length > 0) {
          const items: MediaItem[] = [];
          for (const filePath of files) {
            const info = await electronAPI.getFileInfo(filePath);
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
      })
    );

    cleanups.push(
      electronAPI.onMenuEvent('menu:openFolder', async () => {
        const result = await electronAPI.openFolder();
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
      })
    );

    cleanups.push(
      electronAPI.onMenuEvent('menu:openUrl', () => {
        setShowUrlDialog(true);
      })
    );

    cleanups.push(
      electronAPI.onMenuEvent('menu:togglePlay', () => {
        const videoEl = document.querySelector('video');
        if (videoEl) {
          if (videoEl.paused) {
            videoEl.play();
          } else {
            videoEl.pause();
          }
        }
      })
    );

    cleanups.push(
      electronAPI.onMenuEvent('menu:previous', () => {
        const { currentMediaIndex, setCurrentMediaIndex, playlist, currentPlaylistId } = useStore.getState();
        const targetList = playlist.find(p => p.id === currentPlaylistId) || playlist[0];
        if (targetList && currentMediaIndex > 0) {
          setCurrentMediaIndex(currentMediaIndex - 1);
        }
      })
    );

    cleanups.push(
      electronAPI.onMenuEvent('menu:next', () => {
        const { currentMediaIndex, setCurrentMediaIndex, playlist, currentPlaylistId } = useStore.getState();
        const targetList = playlist.find(p => p.id === currentPlaylistId) || playlist[0];
        if (targetList && currentMediaIndex < targetList.items.length - 1) {
          setCurrentMediaIndex(currentMediaIndex + 1);
        }
      })
    );

    cleanups.push(
      electronAPI.onMenuEvent('menu:createRoom', () => {
        useStore.getState().toggleSyncPanel();
      })
    );

    cleanups.push(
      electronAPI.onMenuEvent('menu:joinRoom', () => {
        useStore.getState().toggleSyncPanel();
      })
    );

    return () => cleanups.forEach(fn => fn());
  }, [addToPlaylist, setShowUrlDialog]);

  useEffect(() => {
    const cleanup = handleMenuEvents();
    return cleanup;
  }, [handleMenuEvents]);

  const handleDrop = useCallback(async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOver(false);
    const files = Array.from(e.dataTransfer.files);
    if (files.length > 0) {
      const items: MediaItem[] = files.map((file) => ({
        id: '',
        name: file.name,
        path: (file as any).path || URL.createObjectURL(file),
        type: (file as any).path ? 'local' : 'url',
        size: file.size,
        format: file.name.split('.').pop()?.toLowerCase() || '',
      }));
      addToPlaylist(items);
    }
  }, [addToPlaylist]);

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
  }, []);

  const handleDragEnter = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOver(true);
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.currentTarget === e.target) {
      setDragOver(false);
    }
  }, []);

  const showUI = !isFullscreen || controlsVisible;
  const hiddenClass = showUI ? '' : ' hidden';
  const cursorClass = (isFullscreen && !showUI) ? ' cursor-hidden' : '';
  const panelClass = isFullscreen ? `${hiddenClass}` : '';

  return (
    <div
      className={`app-container${dragOver ? ' drag-over' : ''}${isFullscreen ? ' fullscreen' : ''}${cursorClass}`}
      ref={containerRef}
      onDrop={handleDrop}
      onDragOver={handleDragOver}
      onDragEnter={handleDragEnter}
      onDragLeave={handleDragLeave}
      onMouseMove={handleMouseMove}
    >
      <div className={`app-titlebar-wrap${hiddenClass}`}>
        <TitleBar />
      </div>
      <div className="app-main">
        <div className="app-content">
          <VideoPlayer />
          <div className={`app-controlbar-wrap${hiddenClass}`}>
            <ControlBar onToggleFullscreen={handleToggleFullscreen} />
          </div>
        </div>
        <div className={`app-toolbar-wrap${hiddenClass}`}>
          <ToolPanel />
        </div>
        <div className={`app-panel-wrap${panelClass}`}>
          {showPlaylist && <PlaylistPanel />}
          {showSubtitlePanel && <SubtitlePanel />}
          {showSyncPanel && <SyncPanel />}
        </div>
      </div>
      {showUrlDialog && <UrlDialog />}
      {showJellyfinPanel && (
        <JellyfinPanel onClose={() => useStore.getState().toggleJellyfinPanel()} />
      )}
    </div>
  );
};

export default App;

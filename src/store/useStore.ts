import { create } from 'zustand';
import { MediaItem, Playlist, SubtitleTrack, SubtitleCue, LyricLine, CoverArt, SyncRoom, PlayerState, AudioTrackInfo } from '@/types';
import { detectMediaType } from '@/services/MetadataService';

interface AppStore {
  playlist: Playlist[];
  currentPlaylistId: string | null;
  currentMediaIndex: number;
  subtitleTracks: SubtitleTrack[];
  currentSubtitleId: string | null;
  subtitleCues: SubtitleCue[];
  lyricLines: LyricLine[];
  coverArt: CoverArt | null;
  syncRoom: SyncRoom | null;
  isSyncConnected: boolean;
  player: PlayerState;
  showPlaylist: boolean;
  showSubtitlePanel: boolean;
  showSyncPanel: boolean;
  showJellyfinPanel: boolean;
  showUrlDialog: boolean;
  isFullscreen: boolean;
  audioTracks: AudioTrackInfo[];
  activeAudioTrackId: number;
  useEnhancedPlayer: boolean;

  setPlaylist: (playlist: Playlist[]) => void;
  addToPlaylist: (items: MediaItem[]) => void;
  removeFromPlaylist: (itemId: string) => void;
  clearPlaylist: () => void;
  setCurrentMediaIndex: (index: number) => void;
  setSubtitleTracks: (tracks: SubtitleTrack[]) => void;
  addSubtitleTrack: (track: SubtitleTrack) => void;
  removeSubtitleTrack: (trackId: string) => void;
  setCurrentSubtitleId: (id: string | null) => void;
  setSubtitleCues: (cues: SubtitleCue[]) => void;
  setLyricLines: (lines: LyricLine[]) => void;
  setCoverArt: (art: CoverArt | null) => void;
  setSyncRoom: (room: SyncRoom | null) => void;
  setIsSyncConnected: (connected: boolean) => void;
  updatePlayerState: (state: Partial<PlayerState>) => void;
  togglePlaylist: () => void;
  toggleSubtitlePanel: () => void;
  toggleSyncPanel: () => void;
  toggleJellyfinPanel: () => void;
  setShowUrlDialog: (show: boolean) => void;
  toggleFullscreen: () => void;
  setFullscreen: (fullscreen: boolean) => void;
  setAudioTracks: (tracks: AudioTrackInfo[]) => void;
  setActiveAudioTrackId: (id: number) => void;
  setUseEnhancedPlayer: (use: boolean) => void;
  useMpvEngine: boolean;
  setUseMpvEngine: (use: boolean) => void;
  createPlaylist: (name: string) => void;
  switchPlaylist: (id: string) => void;
  deletePlaylist: (id: string) => void;
  loadSavedPlaylists: () => Promise<void>;
  savePlaylistsToDisk: () => void;
}

let mediaIdCounter = 0;
const generateId = () => `media_${Date.now()}_${++mediaIdCounter}`;

function getDefaultPlaylist(): Playlist[] {
  return [{ id: 'default', name: '默认播放列表', items: [] }];
}

export const useStore = create<AppStore>((set, get) => ({
  playlist: getDefaultPlaylist(),
  currentPlaylistId: 'default',
  currentMediaIndex: -1,
  subtitleTracks: [],
  currentSubtitleId: null,
  subtitleCues: [],
  lyricLines: [],
  coverArt: null,
  syncRoom: null,
  isSyncConnected: false,
  player: {
    currentMedia: null,
    isPlaying: false,
    currentTime: 0,
    duration: 0,
    volume: 0.75,
    isMuted: false,
    playbackRate: 1.0,
    isFullscreen: false,
    isLoading: false,
  },
  showPlaylist: false,
  showSubtitlePanel: false,
  showSyncPanel: false,
  showJellyfinPanel: false,
  showUrlDialog: false,
  isFullscreen: false,
  audioTracks: [],
  activeAudioTrackId: 0,
  useEnhancedPlayer: false,
  useMpvEngine: false,

  setPlaylist: (playlist) => set({ playlist }),

  addToPlaylist: (items) => {
    const state = get();
    const newPlaylist = [...state.playlist];
    const targetList = newPlaylist.find((p) => p.id === state.currentPlaylistId) || newPlaylist[0];
    const itemsWithId = items.map((item) => ({
      ...item,
      id: item.id || generateId(),
      mediaType: item.mediaType || detectMediaType(item.path),
    }));
    targetList.items = [...targetList.items, ...itemsWithId];
    if (state.currentMediaIndex === -1 && targetList.items.length > 0) {
      set({
        playlist: newPlaylist,
        currentMediaIndex: 0,
        player: { ...state.player, currentMedia: targetList.items[0], isPlaying: false, isLoading: true },
      });
    } else {
      set({ playlist: newPlaylist });
    }
  },

  removeFromPlaylist: (itemId) => {
    const state = get();
    const newPlaylist = [...state.playlist];
    const targetList = newPlaylist.find((p) => p.id === state.currentPlaylistId) || newPlaylist[0];
    const removeIndex = targetList.items.findIndex((i) => i.id === itemId);
    targetList.items = targetList.items.filter((i) => i.id !== itemId);
    let newIndex = state.currentMediaIndex;
    if (removeIndex < state.currentMediaIndex) {
      newIndex = state.currentMediaIndex - 1;
    } else if (removeIndex === state.currentMediaIndex) {
      newIndex = Math.min(state.currentMediaIndex, targetList.items.length - 1);
    }
    set({
      playlist: newPlaylist,
      currentMediaIndex: newIndex,
      player: {
        ...state.player,
        currentMedia: targetList.items[newIndex] || null,
      },
    });
  },

  clearPlaylist: () => {
    const state = get();
    const newPlaylist = [...state.playlist];
    const targetList = newPlaylist.find((p) => p.id === state.currentPlaylistId) || newPlaylist[0];
    targetList.items = [];
    set({
      playlist: newPlaylist,
      currentMediaIndex: -1,
      player: { ...state.player, currentMedia: null, isPlaying: false },
    });
  },

  setCurrentMediaIndex: (index) => {
    const state = get();
    const targetList = state.playlist.find((p) => p.id === state.currentPlaylistId) || state.playlist[0];
    const item = targetList.items[index];
    set({
      currentMediaIndex: index,
      player: { ...state.player, currentMedia: item || null, isPlaying: false, isLoading: !!item },
    });
  },

  setSubtitleTracks: (tracks) => set({ subtitleTracks: tracks }),
  addSubtitleTrack: (track) =>
    set((state) => ({ subtitleTracks: [...state.subtitleTracks, track] })),
  removeSubtitleTrack: (trackId) =>
    set((state) => ({
      subtitleTracks: state.subtitleTracks.filter((t) => t.id !== trackId),
      currentSubtitleId: state.currentSubtitleId === trackId ? null : state.currentSubtitleId,
    })),

  setCurrentSubtitleId: (id) => set({ currentSubtitleId: id }),
  setSubtitleCues: (cues) => set({ subtitleCues: cues }),
  setLyricLines: (lines) => set({ lyricLines: lines }),
  setCoverArt: (art) => set({ coverArt: art }),
  setSyncRoom: (room) => set({ syncRoom: room }),
  setIsSyncConnected: (connected) => set({ isSyncConnected: connected }),

  updatePlayerState: (partial) =>
    set((state) => ({ player: { ...state.player, ...partial } })),

  togglePlaylist: () => set((state) => ({ showPlaylist: !state.showPlaylist })),
  toggleSubtitlePanel: () => set((state) => ({ showSubtitlePanel: !state.showSubtitlePanel })),
  toggleSyncPanel: () => set((state) => ({ showSyncPanel: !state.showSyncPanel })),
  toggleJellyfinPanel: () => set((state) => ({ showJellyfinPanel: !state.showJellyfinPanel })),
  setShowUrlDialog: (show) => set({ showUrlDialog: show }),
  toggleFullscreen: () => set((state) => ({ isFullscreen: !state.isFullscreen })),
  setFullscreen: (fullscreen) => set({ isFullscreen: fullscreen }),
  setAudioTracks: (tracks) => set({ audioTracks: tracks }),
  setActiveAudioTrackId: (id) => set({ activeAudioTrackId: id }),
  setUseEnhancedPlayer: (use) => set({ useEnhancedPlayer: use }),
  setUseMpvEngine: (use) => set({ useMpvEngine: use }),

  createPlaylist: (name) => {
    const state = get();
    const id = `pl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    set({
      playlist: [...state.playlist, { id, name, items: [] }],
      currentPlaylistId: id,
    });
  },

  switchPlaylist: (id) => set({ currentPlaylistId: id }),

  deletePlaylist: (id) => {
    const state = get();
    if (state.playlist.length <= 1) return;
    const filtered = state.playlist.filter((p) => p.id !== id);
    const newCurrentId = state.currentPlaylistId === id ? filtered[0]?.id : state.currentPlaylistId;
    set({ playlist: filtered, currentPlaylistId: newCurrentId });
  },

  loadSavedPlaylists: async () => {
    try {
      const electronAPI = (window as any).electronAPI;
      if (!electronAPI?.loadAllPlaylists) return;
      const saved = await electronAPI.loadAllPlaylists();
      if (!saved || saved.length === 0) return;
      const loaded: Playlist[] = saved.map((pl: { name: string; items: { path: string }[] }, idx: number) => ({
        id: idx === 0 ? 'default' : `pl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: pl.name,
        items: pl.items.map((item: { path: string }) => ({
          id: generateId(),
          name: item.path.split(/[/\\]/).pop() || item.path,
          path: item.path,
          type: 'local' as const,
          size: 0,
          format: item.path.split('.').pop()?.toLowerCase() || '',
        })),
      }));
      if (loaded.length > 0) {
        set({ playlist: loaded, currentPlaylistId: loaded[0].id });
      }
    } catch {}
  },

  savePlaylistsToDisk: () => {
    try {
      const electronAPI = (window as any).electronAPI;
      if (!electronAPI?.saveAllPlaylists) return;
      const state = get();
      const data = JSON.stringify(state.playlist.map(pl => ({
        id: pl.id,
        name: pl.name,
        items: pl.items.map(item => ({ path: item.path })),
      })));
      electronAPI.saveAllPlaylists(data);
    } catch {}
  },
}));

const saveTimerRef = { current: null as ReturnType<typeof setTimeout> | null };

useStore.subscribe((state) => {
  if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
  saveTimerRef.current = setTimeout(() => {
    state.savePlaylistsToDisk();
  }, 500);
});

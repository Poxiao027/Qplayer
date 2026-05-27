export interface MediaItem {
  id: string;
  name: string;
  path: string;
  type: 'local' | 'url';
  duration?: number;
  size?: number;
  format?: string;
  separateAudioUrl?: string;
  mediaType?: 'video' | 'audio';
}

export interface Playlist {
  id: string;
  name: string;
  items: MediaItem[];
}

export interface SubtitleTrack {
  id: string;
  name: string;
  language: string;
  path?: string;
  type: 'internal' | 'external' | 'online';
  format: 'srt' | 'ass' | 'vtt' | 'lrc' | 'ssa' | 'sup' | 'pgs';
}

export interface AudioTrackInfo {
  id: number;
  codec: string;
  language: string;
  sampleRate: number;
  channels: number;
  bitrate?: number;
  label: string;
}

export interface SubtitleCue {
  start: number;
  end: number;
  text: string;
  style?: string;
}

export interface LyricLine {
  time: number;
  text: string;
  translation?: string;
}

export interface CoverArt {
  url: string;
  source: 'local' | 'online' | 'embed';
}

export interface SyncRoom {
  id: string;
  name: string;
  hostId: string;
  members: SyncMember[];
  mediaUrl: string;
  mediaName: string;
  isPlaying: boolean;
  currentTime: number;
  playbackRate: number;
  mediaSourceType?: 'local' | 'online';
  hostQuality?: string;
  myQuality?: string;
  isAutoQuality?: boolean;
  lyricLines?: LyricLine[];
  coverArt?: CoverArt;
  subtitleTracks?: SubtitleTrack[];
  subtitleCues?: SubtitleCue[];
  currentSubtitleId?: string | null;
}

export interface SyncMember {
  id: string;
  name: string;
  isHost: boolean;
  joinedAt: number;
}

export interface SyncMessage {
  type: 'sync' | 'chat' | 'join' | 'leave' | 'mediaChange' | 'ready' | 'lyricUpdate' | 'coverUpdate' | 'subtitleUpdate';
  roomId?: string;
  senderId?: string;
  senderName?: string;
  data?: any;
  timestamp?: number;
}

export type PlayerState = {
  currentMedia: MediaItem | null;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  isMuted: boolean;
  playbackRate: number;
  isFullscreen: boolean;
  isLoading: boolean;
  coverArt?: CoverArt;
};

import * as MP4Box from 'mp4box';

export interface AudioTrackInfo {
  id: number;
  codec: string;
  language: string;
  sampleRate: number;
  channels: number;
  bitrate?: number;
  label: string;
}

export interface SubtitleTrackInfo {
  id: number;
  language: string;
  format: string;
  label: string;
}

export interface VideoTrackInfo {
  id: number;
  codec: string;
  width: number;
  height: number;
  framerate: number;
}

export interface MediaInfo {
  duration: number;
  videoTrack?: VideoTrackInfo;
  audioTracks: AudioTrackInfo[];
  subtitleTracks: SubtitleTrackInfo[];
  hasMultipleAudio: boolean;
}

export interface DemuxedSample {
  data: ArrayBuffer;
  timestamp: number;
  duration: number;
  isKey: boolean;
}

type SampleCallback = (sample: DemuxedSample) => void;
type InfoCallback = (info: MediaInfo) => void;
type ReadyCallback = () => void;

export class MediaDemuxer {
  private file: any = null;
  private mediaInfo: MediaInfo = { duration: 0, audioTracks: [], subtitleTracks: [], hasMultipleAudio: false };
  private videoSamples: DemuxedSample[] = [];
  private audioSamples: Map<number, DemuxedSample[]> = new Map();
  private subSamples: Map<number, { timestamp: number; duration: number; data: ArrayBuffer }[]> = new Map();
  private onReady: ReadyCallback | null = null;
  private onInfo: InfoCallback | null = null;
  private videoTrackId: number = 0;
  private ready = false;
  private totalBytes = 0;
  private loadedBytes = 0;

  async loadFromArrayBuffer(buffer: ArrayBuffer, opts?: { onInfo?: InfoCallback; onReady?: ReadyCallback }): Promise<MediaInfo> {
    this.onInfo = opts?.onInfo || null;
    this.onReady = opts?.onReady || null;
    this.mediaInfo = { duration: 0, audioTracks: [], subtitleTracks: [], hasMultipleAudio: false };
    this.videoSamples = [];
    this.audioSamples.clear();
    this.subSamples.clear();
    this.ready = false;

    this.file = MP4Box.createFile();
    this.totalBytes = buffer.byteLength;

    return new Promise((resolve, reject) => {
      this.file!.onReady = (info: any) => {
        this.mediaInfo.duration = (info.duration / info.timescale) || 0;
        const tracks = info.tracks || [];

        for (const track of tracks) {
          if (track.type === 'video' && !this.mediaInfo.videoTrack) {
            this.videoTrackId = track.id;
            this.mediaInfo.videoTrack = {
              id: track.id,
              codec: track.codec || 'unknown',
              width: track.video?.width || 0,
              height: track.video?.height || 0,
              framerate: 0,
            };
            this.file!.setExtractionOptions(track.id, 'video', { nbSamples: 2000 });
          } else if (track.type === 'audio') {
            this.mediaInfo.audioTracks.push({
              id: track.id,
              codec: track.codec || 'unknown',
              language: track.language || 'und',
              sampleRate: track.audio?.sample_rate || 0,
              channels: track.audio?.channel_count || 0,
              bitrate: track.bitrate,
              label: this.buildAudioLabel(track, this.mediaInfo.audioTracks.length),
            });
            this.file!.setExtractionOptions(track.id, 'audio', { nbSamples: 2000 });
          } else if (track.type === 'text' || track.type === 'subtitles' || track.type === 'subtitle') {
            this.mediaInfo.subtitleTracks.push({
              id: track.id,
              language: track.language || 'und',
              format: track.codec || 'text',
              label: `字幕${this.mediaInfo.subtitleTracks.length + 1}${track.language ? ` [${track.language}]` : ''}`,
            });
            this.file!.setExtractionOptions(track.id, track.type, { nbSamples: 5000 });
          }
        }

        this.mediaInfo.hasMultipleAudio = this.mediaInfo.audioTracks.length > 1;
        this.onInfo?.(this.mediaInfo);
        this.file!.start();
      };

      this.file!.onSamples = (trackId: number, _user: any, samples: any[]) => {
        for (const s of samples) {
          const sample: DemuxedSample = {
            data: s.data.buffer.slice(s.data.byteOffset, s.data.byteOffset + s.data.byteLength),
            timestamp: s.cts / s.timescale,
            duration: s.duration / s.timescale,
            isKey: s.is_sync || false,
          };

          const track = this.findTrackById(trackId);
          if (track?.type === 'video') {
            this.videoSamples.push(sample);
          } else if (track?.type === 'audio') {
            if (!this.audioSamples.has(trackId)) this.audioSamples.set(trackId, []);
            this.audioSamples.get(trackId)!.push(sample);
          } else if (track?.type === 'text' || track?.type === 'subtitles' || track?.type === 'subtitle') {
            if (!this.subSamples.has(trackId)) this.subSamples.set(trackId, []);
            this.subSamples.get(trackId)!.push({ timestamp: sample.timestamp, duration: sample.duration, data: sample.data });
          }
        }
      };

      this.file!.onError = (e: any) => {
        reject(new Error(`Demuxer error: ${e}`));
      };

      const chunkSize = 1024 * 1024;
      let offset = 0;

      const feedNext = () => {
        if (offset >= buffer.byteLength) {
          this.file!.flush();
          this.ready = true;
          this.onReady?.();
          resolve(this.mediaInfo);
          return;
        }

        const end = Math.min(offset + chunkSize, buffer.byteLength);
        const chunk = buffer.slice(offset, end);
        offset = end;

        try {
          (this.file as any).appendBuffer(chunk);
        } catch (e) {
          reject(e as Error);
          return;
        }

        this.loadedBytes = offset;
        setTimeout(feedNext, 0);
      };

      feedNext();
    });
  }

  private buildAudioLabel(track: any, index: number): string {
    const codec = (track.codec || '').toLowerCase();
    const lang = track.language || '';
    const ch = track.audio?.channel_count || 0;
    const chLabel = ch === 1 ? 'Mono' : ch === 2 ? 'Stereo' : ch > 2 ? `${ch}ch` : '';
    const parts = [`音轨${index + 1}`];
    if (codec) parts.push(codec.toUpperCase());
    if (lang && lang !== 'und') parts.push(`[${lang}]`);
    if (chLabel) parts.push(chLabel);
    return parts.join(' ');
  }

  private findTrackById(id: number): { type: string } | null {
    if (this.mediaInfo.videoTrack?.id === id) return { type: 'video' };
    if (this.mediaInfo.audioTracks.find(t => t.id === id)) return { type: 'audio' };
    if (this.mediaInfo.subtitleTracks.find(t => t.id === id)) return { type: 'subtitle' };
    return null;
  }

  getInfo(): MediaInfo { return this.mediaInfo; }
  getVideoSamples(): DemuxedSample[] { return this.videoSamples; }
  getAudioSamples(trackId: number): DemuxedSample[] { return this.audioSamples.get(trackId) || []; }
  getSubtitleSamples(trackId: number) { return this.subSamples.get(trackId) || []; }
  isReady(): boolean { return this.ready; }
  getProgress(): number { return this.totalBytes > 0 ? this.loadedBytes / this.totalBytes : 0; }

  destroy() {
    this.file?.stop();
    this.file = null;
    this.videoSamples = [];
    this.audioSamples.clear();
    this.subSamples.clear();
    this.ready = false;
  }
}

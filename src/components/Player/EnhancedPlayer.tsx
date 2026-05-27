import React, { useRef, useEffect, useState, useCallback } from 'react';
import { MediaDemuxer, AudioTrackInfo, DemuxedSample, MediaInfo } from '@/services/MediaDemuxer';
import { PGSParser, PGSImage } from '@/services/PGSParser';
import { SubtitleCue } from '@/types';
import './EnhancedPlayer.css';

const electronAPI = (window as any).electronAPI;

interface EnhancedPlayerProps {
  src: string;
  isPlaying: boolean;
  currentTime: number;
  playbackRate: number;
  volume: number;
  muted: boolean;
  onTimeUpdate: (time: number) => void;
  onDurationChange: (duration: number) => void;
  onPlayStateChange: (playing: boolean) => void;
  onLoadingChange: (loading: boolean) => void;
  onError: (error: string) => void;
  onReady: () => void;
  onEnded: () => void;
  onAudioTracks?: (tracks: AudioTrackInfo[]) => void;
  currentSubtitleCue?: SubtitleCue | null;
  audioTrackIndex?: number;
}

interface QueuedFrame {
  timestamp: number;
  duration: number;
  bitmap: VideoFrame;
}

function formatCodec(codec: string): string {
  const m: Record<string, string> = {
    avc1: 'H.264/AVC', avc3: 'H.264/AVC', hev1: 'H.265/HEVC', hvc1: 'H.265/HEVC',
    vp09: 'VP9', vp08: 'VP8', av01: 'AV1', mp4a: 'AAC', 'mp4a.40.2': 'AAC-LC',
    'mp4a.40.5': 'AAC-HE', opus: 'Opus', vorb: 'Vorbis', flac: 'FLAC',
    'mp4a.40.34': 'AAC', ac3: 'AC3', 'eac3': 'E-AC3', ec3: 'E-AC3',
    dtsc: 'DTS', dtsh: 'DTS-HD', dtsl: 'DTS-HD MA',
  };
  return m[codec] || codec.toUpperCase();
}

function getCodecString(track: any): string {
  const c = track.codec || '';
  if (track.type === 'video') return c;
  if (c === 'mp4a' && track.audio) {
    if (track.audio.channel_count >= 6) return 'mp4a.40.2';
    return 'mp4a.40.2';
  }
  if (c === 'opus') return 'opus';
  return c;
}

const EnhancedPlayer: React.FC<EnhancedPlayerProps> = ({
  src, isPlaying: propsPlaying, currentTime: propsTime, playbackRate,
  volume, muted,
  onTimeUpdate, onDurationChange, onPlayStateChange, onLoadingChange,
  onError, onReady, onEnded, onAudioTracks, currentSubtitleCue, audioTrackIndex,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const subCanvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const demuxerRef = useRef<MediaDemuxer | null>(null);
  const videoDecoderRef = useRef<VideoDecoder | null>(null);
  const audioDecoderRef = useRef<AudioDecoder | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const pgsParserRef = useRef<PGSParser | null>(null);

  const [mediaInfo, setMediaInfo] = useState<MediaInfo | null>(null);
  const [activeAudioTrack, setActiveAudioTrack] = useState(0);
  const [pgsImages, setPgsImages] = useState<PGSImage[]>([]);
  const [status, setStatus] = useState<'idle' | 'loading' | 'playing' | 'paused' | 'ended'>('idle');

  const internalState = useRef({
    playing: false,
    currentTime: 0,
    rate: 1,
    videoSamples: [] as DemuxedSample[],
    audioSamples: [] as DemuxedSample[],
    frameQueue: [] as QueuedFrame[],
    videoSampleIdx: 0,
    audioSampleIdx: 0,
    startTime: 0,
    animFrameId: 0,
    seekTarget: -1,
    decodedVideo: 0,
    decodedAudio: 0,
    queuedSources: [] as AudioBufferSourceNode[],
    nextAudioTime: 0,
    audioOutputLatency: 0,
  });

  useEffect(() => { internalState.current.rate = playbackRate; }, [playbackRate]);

  const loadFile = useCallback(async () => {
    if (!src) return;
    setStatus('loading');
    onLoadingChange(true);

    try {
      let buffer: ArrayBuffer;
      if (src.startsWith('file://')) {
        const path = src.replace('file:///', '').replace(/^\//, '');
        const result = await electronAPI?.readBinaryFile?.(path);
        if (!result) throw new Error('Cannot read file');
        buffer = result;
      } else if (src.startsWith('blob:')) {
        const resp = await fetch(src);
        buffer = await resp.arrayBuffer();
      } else if (src.startsWith('http://') || src.startsWith('https://')) {
        const resp = await fetch(src);
        buffer = await resp.arrayBuffer();
      } else {
        const result = await electronAPI?.readBinaryFile?.(src);
        if (!result) throw new Error('Cannot read file');
        buffer = result;
      }

      const demuxer = new MediaDemuxer();
      demuxerRef.current = demuxer;

      const info = await demuxer.loadFromArrayBuffer(buffer);
      setMediaInfo(info);
      onDurationChange(info.duration);

      if (info.audioTracks.length > 0) {
        onAudioTracks?.(info.audioTracks);
      }

      const videoSamples = demuxer.getVideoSamples();
      const audioSamples = demuxer.getAudioSamples(info.audioTracks[activeAudioTrack]?.id || 0);

      internalState.current.videoSamples = videoSamples;
      internalState.current.audioSamples = audioSamples;
      internalState.current.videoSampleIdx = 0;
      internalState.current.audioSampleIdx = 0;
      internalState.current.decodedVideo = 0;
      internalState.current.decodedAudio = 0;
      internalState.current.frameQueue = [];
      internalState.current.queuedSources = [];

      if (info.videoTrack) {
        await initVideoDecoder(info, demuxer, videoSamples);
      }

      const subtitleSamples = info.subtitleTracks.length > 0
        ? demuxer.getSubtitleSamples(info.subtitleTracks[0].id)
        : [];

      if (subtitleSamples.length > 0) {
        const parser = new PGSParser();
        pgsParserRef.current = parser;
        const images = parser.parseSegments(subtitleSamples.map(s => ({
          timestamp: s.timestamp,
          duration: s.duration,
          data: s.data as ArrayBuffer,
        })));
        setPgsImages(images);
      }

      await initAudioDecoder(info, demuxer, audioSamples);

      onLoadingChange(false);
      onReady();
      setStatus('paused');
    } catch (e: any) {
      onLoadingChange(false);
      onError(`解码失败: ${e.message}`);
      setStatus('idle');
    }
  }, [src, activeAudioTrack]);

  useEffect(() => { loadFile(); return () => { cleanup(); }; }, [loadFile]);

  const initVideoDecoder = async (info: MediaInfo, demuxer: MediaDemuxer, samples: DemuxedSample[]) => {
    if (!info.videoTrack || samples.length === 0) return;

    const track = info.videoTrack;
    try {
      const config: VideoDecoderConfig = {
        codec: track.codec,
        codedWidth: track.width,
        codedHeight: track.height,
      };

      const supported = await VideoDecoder.isConfigSupported(config);
      if (!supported.supported) {
        config.codec = getCodecString({ type: 'video', codec: track.codec });
      }

      videoDecoderRef.current = new VideoDecoder({
        output: (frame: VideoFrame) => {
          internalState.current.frameQueue.push({
            timestamp: frame.timestamp! / 1_000_000,
            duration: frame.duration! / 1_000_000,
            bitmap: frame,
          });
        },
        error: (e) => { console.warn('Video decode error:', e); },
      });

      videoDecoderRef.current.configure(config);
      decodeNextVideoBatch();
    } catch (e: any) {
      onError(`视频解码初始化失败: ${e.message}`);
    }
  };

  const decodeNextVideoBatch = () => {
    const state = internalState.current;
    const dec = videoDecoderRef.current;
    if (!dec || state.decodedVideo >= state.videoSamples.length) return;

    const batchEnd = Math.min(state.decodedVideo + 60, state.videoSamples.length);
    for (let i = state.decodedVideo; i < batchEnd; i++) {
      const s = state.videoSamples[i];
      const chunk = new EncodedVideoChunk({
        type: s.isKey ? 'key' : 'delta',
        timestamp: s.timestamp * 1_000_000,
        duration: s.duration * 1_000_000,
        data: s.data,
      });
      try { dec.decode(chunk); } catch {}
    }
    state.decodedVideo = batchEnd;
  };

  const initAudioDecoder = async (info: MediaInfo, demuxer: MediaDemuxer, samples: DemuxedSample[]) => {
    if (info.audioTracks.length === 0 || samples.length === 0) return;

    const track = info.audioTracks[activeAudioTrack];
    const sampleRate = track.sampleRate || 48000;
    const channels = track.channels || 2;

    if (!audioCtxRef.current) {
      audioCtxRef.current = new AudioContext({ sampleRate });
    }

    try {
      const config: AudioDecoderConfig = {
        codec: track.codec,
        sampleRate,
        numberOfChannels: channels,
      };

      if (track.codec === 'mp4a') {
        const desc = samples[0]?.data;
        if (desc) {
          config.description = desc as AllowSharedBufferSource;
        }
      }

      audioDecoderRef.current = new AudioDecoder({
        output: (data: AudioData) => {
          scheduleAudioOutput(data, sampleRate);
        },
        error: (e) => { console.warn('Audio decode error:', e); },
      });

      audioDecoderRef.current.configure(config);
      decodeNextAudioBatch();
    } catch (e: any) {
      onError(`音频解码初始化失败: ${e.message}。将使用视频内嵌音轨。`);
    }
  };

  const decodeNextAudioBatch = () => {
    const state = internalState.current;
    const dec = audioDecoderRef.current;
    if (!dec || state.decodedAudio >= state.audioSamples.length) return;

    const batchEnd = Math.min(state.decodedAudio + 100, state.audioSamples.length);
    for (let i = state.decodedAudio; i < batchEnd; i++) {
      const s = state.audioSamples[i];
      const chunk = new EncodedAudioChunk({
        type: s.isKey ? 'key' : 'delta',
        timestamp: s.timestamp * 1_000_000,
        duration: s.duration * 1_000_000,
        data: s.data,
      });
      try { dec.decode(chunk); } catch {}
    }
    state.decodedAudio = batchEnd;
  };

  const scheduleAudioOutput = (data: AudioData, sampleRate: number) => {
    const ctx = audioCtxRef.current;
    if (!ctx) { data.close(); return; }

    const state = internalState.current;
    const now = ctx.currentTime + 0.05;

    if (state.nextAudioTime < now) state.nextAudioTime = now;

    const length = data.numberOfFrames;
    const buffer = ctx.createBuffer(data.numberOfChannels, length, data.sampleRate);

    for (let ch = 0; ch < data.numberOfChannels; ch++) {
      const channelData = new Float32Array(length);
      data.copyTo(channelData, { planeIndex: ch, format: 'f32' });
      buffer.copyToChannel(channelData, ch);
    }

    const source = ctx.createBufferSource();
    source.buffer = buffer;

    const gainNode = ctx.createGain();
    gainNode.gain.value = muted ? 0 : volume;
    source.connect(gainNode).connect(ctx.destination);

    source.start(state.nextAudioTime);
    data.close();

    state.nextAudioTime += buffer.duration;
    state.queuedSources.push(source);

    if (state.queuedSources.length > 20) {
      state.queuedSources[0].stop();
      state.queuedSources.shift();
    }
  };

  useEffect(() => {
    if (propsPlaying && status === 'paused') {
      startPlayback();
    } else if (!propsPlaying && status === 'playing') {
      pausePlayback();
    }
  }, [propsPlaying]);

  useEffect(() => {
    if (status === 'playing' && Math.abs(internalState.current.currentTime - propsTime) > 0.5) {
      seekTo(propsTime);
    }
  }, [propsTime]);

  const seekTo = (time: number) => {
    const state = internalState.current;
    state.seekTarget = time;
    state.currentTime = time;

    const vs = state.videoSamples;
    let idx = 0;
    for (let i = 0; i < vs.length; i++) {
      if (vs[i].timestamp >= time) { idx = Math.max(0, i - 1); break; }
    }
    state.videoSampleIdx = idx;
    state.decodedVideo = idx;
    state.frameQueue = [];

    let aidx = 0;
    const as = state.audioSamples;
    for (let i = 0; i < as.length; i++) {
      if (as[i].timestamp >= time) { aidx = Math.max(0, i - 1); break; }
    }
    state.audioSampleIdx = aidx;
    state.decodedAudio = aidx;

    state.queuedSources.forEach(s => { try { s.stop(); } catch {} });
    state.queuedSources = [];

    if (audioCtxRef.current) {
      state.nextAudioTime = audioCtxRef.current.currentTime + 0.1;
    }

    videoDecoderRef.current?.flush().catch(() => {});
    audioDecoderRef.current?.flush().catch(() => {});

    setTimeout(() => { decodeNextVideoBatch(); decodeNextAudioBatch(); }, 50);
  };

  const pausePlayback = () => {
    setStatus('paused');
    onPlayStateChange(false);
    if (audioCtxRef.current?.state === 'running') {
      audioCtxRef.current.suspend();
    }
    cancelAnimationFrame(internalState.current.animFrameId);
  };

  const startPlayback = () => {
    const state = internalState.current;
    if (state.videoSamples.length === 0) return;

    setStatus('playing');
    onPlayStateChange(true);

    state.startTime = performance.now() / 1000 - state.currentTime;

    if (audioCtxRef.current?.state === 'suspended') {
      audioCtxRef.current.resume();
    }

    decodeNextVideoBatch();
    decodeNextAudioBatch();

    let lastFrameTime = 0;
    const renderFrame = () => {
      const canvas = canvasRef.current;
      if (!canvas) return;

      const now = performance.now() / 1000;
      const elapsed = (now - state.startTime) * state.rate;
      let targetTime = state.seekTarget >= 0 ? state.seekTarget : elapsed;
      if (state.seekTarget >= 0) {
        state.startTime = now - targetTime;
        state.seekTarget = -1;
      }
      state.currentTime = targetTime;

      if (targetTime > lastFrameTime + 0.016) {
        lastFrameTime = targetTime;
        onTimeUpdate(targetTime);
      }

      const nextSample = state.videoSamples[state.videoSampleIdx];
      if (nextSample && targetTime >= nextSample.timestamp) {
        state.videoSampleIdx++;
        decodeNextVideoBatch();
      }

      const nextAudio = state.audioSamples[state.audioSampleIdx];
      if (nextAudio && targetTime >= nextAudio.timestamp) {
        state.audioSampleIdx++;
        decodeNextAudioBatch();
      }

      let bestFrame: QueuedFrame | null = null;
      for (let i = state.frameQueue.length - 1; i >= 0; i--) {
        if (state.frameQueue[i].timestamp <= targetTime + 0.04) {
          bestFrame = state.frameQueue[i];
          while (state.frameQueue.length > i + 1) state.frameQueue.pop();
          state.frameQueue.splice(0, i);
          break;
        }
      }

      const ctx2d = canvas.getContext('2d');
      if (ctx2d && bestFrame) {
        canvas.width = (bestFrame.bitmap as any).displayWidth || (bestFrame.bitmap as any).width;
        canvas.height = (bestFrame.bitmap as any).displayHeight || (bestFrame.bitmap as any).height;
        ctx2d.drawImage(bestFrame.bitmap, 0, 0, canvas.width, canvas.height);
        bestFrame.bitmap.close();
      }

      const info = mediaInfo;
      if (info?.duration && targetTime >= info.duration) {
        cleanup();
        setStatus('ended');
        onEnded();
        return;
      }

      state.animFrameId = requestAnimationFrame(renderFrame);
    };
    renderFrame();
  };

  const renderSubtitleOverlay = useCallback(() => {
    const canvas = subCanvasRef.current;
    const videoCanvas = canvasRef.current;
    if (!canvas || !videoCanvas) return;

    canvas.width = videoCanvas.width;
    canvas.height = videoCanvas.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const ct = internalState.current.currentTime;

    for (const img of pgsImages) {
      if (ct >= img.timestamp && ct < (img.endTimestamp || img.timestamp + 5)) {
        const scaleX = canvas.width / img.width;
        const scaleY = canvas.height / img.height;
        const rgba = Uint8ClampedArray.from(img.rgba);
        const imgData = new ImageData(rgba, img.width, img.height);
        const offCanvas = document.createElement('canvas');
        offCanvas.width = img.width;
        offCanvas.height = img.height;
        offCanvas.getContext('2d')!.putImageData(imgData, 0, 0);
        ctx.drawImage(offCanvas, img.x * scaleX, img.y * scaleY, img.width * scaleX, img.height * scaleY);
      }
    }
  }, [pgsImages]);

  useEffect(() => {
    if (status === 'playing') {
      const interval = setInterval(renderSubtitleOverlay, 100);
      return () => clearInterval(interval);
    }
  }, [status, renderSubtitleOverlay]);

  const cleanup = () => {
    const state = internalState.current;
    cancelAnimationFrame(state.animFrameId);
    state.queuedSources.forEach(s => { try { s.stop(); } catch {} });
    state.queuedSources = [];
    state.frameQueue.forEach(f => { try { f.bitmap.close(); } catch {} });
    state.frameQueue = [];
    demuxerRef.current?.destroy();
    videoDecoderRef.current?.close();
    audioDecoderRef.current?.close();
    audioCtxRef.current?.close();
    demuxerRef.current = null;
    videoDecoderRef.current = null;
    audioDecoderRef.current = null;
    audioCtxRef.current = null;
  };

  if (!src) return null;

  return (
    <div className="enhanced-player" ref={containerRef}>
      {status === 'loading' && (
        <div className="ep-loading">
          <div className="ep-spinner" />
          <span>加载中...</span>
        </div>
      )}
      <canvas ref={canvasRef} className="ep-video-canvas" />
      <canvas ref={subCanvasRef} className="ep-subtitle-canvas" />

      {mediaInfo && (
        <div className="ep-track-info">
          {mediaInfo.videoTrack && (
            <span className="ep-badge">视频: {formatCodec(mediaInfo.videoTrack.codec)} {mediaInfo.videoTrack.width}×{mediaInfo.videoTrack.height}</span>
          )}
          {mediaInfo.audioTracks.map((t, i) => (
            <span key={i} className={`ep-badge${i === activeAudioTrack ? ' active' : ''}`}>
              音频: {t.label}
            </span>
          ))}
          {mediaInfo.subtitleTracks.length > 0 && (
            <span className="ep-badge">字幕: {mediaInfo.subtitleTracks.length}轨</span>
          )}
        </div>
      )}
    </div>
  );
};

export { EnhancedPlayer, formatCodec, type AudioTrackInfo };

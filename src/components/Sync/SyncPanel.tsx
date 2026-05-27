import React, { useState, useRef, useEffect, useCallback } from 'react';
import { useStore } from '@/store/useStore';
import { P2PState, P2PSyncManager, MemberInfo, ChatMsg, ControlInfo } from '@/services/P2PSyncManager';
import {
  VideoQuality, getDefaultQuality, getMaxQuality, clampQuality,
  LOCAL_QUALITY_OPTIONS, ONLINE_QUALITY_OPTIONS, qualityFromBandwidth,
} from '@/services/VideoQualityService';
import { BandwidthDetector } from '@/services/BandwidthDetector';
import { FileFingerprinter, FileFingerprint } from '@/services/FileFingerprinter';
import { VoiceService, VoicePeer, VoiceState } from '@/services/VoiceService';
import { detectPlatform } from '@/services/UrlDetector';
import './SyncPanel.css';

const electronAPI = (window as any).electronAPI;

function safeBuf(chunk: Uint8Array): ArrayBuffer {
  const buf = chunk.buffer as ArrayBuffer;
  return buf.slice(chunk.byteOffset, chunk.byteOffset + chunk.byteLength) as ArrayBuffer;
}

const SyncPanel: React.FC = () => {
  const {
    syncRoom,
    setSyncRoom,
    isSyncConnected,
    setIsSyncConnected,
    player,
    toggleSyncPanel,
  } = useStore();

  const managerRef = useRef<P2PSyncManager | null>(null);
  const syncTimerRef = useRef<any>(null);
  const correctionTimerRef = useRef<any>(null);
  const [userName, setUserName] = useState(localStorage.getItem('qplayer_nick') || ('User' + Math.random().toString(36).slice(2, 6)));
  const [p2pState, setP2PState] = useState<P2PState>('disconnected');
  const [roomIdInput, setRoomIdInput] = useState('');
  const [joinHost, setJoinHost] = useState('');
  const [joinPort, setJoinPort] = useState('');
  const [hostIPs, setHostIPs] = useState<string[]>([]);
  const [hostPort, setHostPort] = useState<number>(0);
  const [mode, setMode] = useState<'create' | 'join' | 'room'>('create');
  const [chatMessages, setChatMessages] = useState<Array<{ senderId: string; senderName: string; message: string }>>([]);
  const [chatInput, setChatInput] = useState('');
  const [showChat, setShowChat] = useState(false);
  const [members, setMembers] = useState<MemberInfo[]>([]);
  const [copied, setCopied] = useState(false);
  const [lastController, setLastController] = useState<ControlInfo>({ senderId: '', senderName: '' });
  const [mediaUrlInput, setMediaUrlInput] = useState('');
  const [mediaNameInput, setMediaNameInput] = useState('');
  const [showMediaInput, setShowMediaInput] = useState(false);
  const chatEndRef = useRef<HTMLDivElement>(null);

  const [hostQuality, setHostQuality] = useState<VideoQuality>('720p');
  const [myQuality, setMyQuality] = useState<VideoQuality>('720p');
  const [isAutoQuality, setIsAutoQuality] = useState(true);
  const [mediaSourceType, setMediaSourceType] = useState<'local' | 'online'>('online');
  const [matchStatus, setMatchStatus] = useState<string>('');
  const [bandwidthMbps, setBandwidthMbps] = useState(0);
  const bwDetector = useRef<BandwidthDetector | null>(null);
  const [extractingUrl, setExtractingUrl] = useState(false);
  const lastProcessedUrl = useRef('');
  const [extractError, setExtractError] = useState<string | null>(null);

  const [fileTransferring, setFileTransferring] = useState(false);
  const [fileTransferProgress, setFileTransferProgress] = useState(0);
  const [fileTransferName, setFileTransferName] = useState('');
  const [receivingTransfer, setReceivingTransfer] = useState<string | null>(null);
  const [receivingProgress, setReceivingProgress] = useState(0);
  const [receivingStarted, setReceivingStarted] = useState(false);

  const [voiceActive, setVoiceActive] = useState(false);
  const [voiceState, setVoiceState] = useState<VoiceState>('idle');
  const [voicePeers, setVoicePeers] = useState<VoicePeer[]>([]);
  const voiceService = useRef<VoiceService | null>(null);
  const remoteAudioRefs = useRef<Map<string, HTMLAudioElement>>(new Map());
  const fileTransferActive = useRef(false);
  const mediaSourceRef = useRef<MediaSource | null>(null);
  const sourceBufferRef = useRef<SourceBuffer | null>(null);
  const pendingBufferChunks = useRef<Uint8Array[]>([]);
  const receivingFileName = useRef('');
  const receivingTotalChunks = useRef(0);
  const receivingTransferId = useRef('');
  const receivingNextChunk = useRef(0);
  const streamStarted = useRef(false);
  const sourceBufferFailed = useRef(false);
  const fallbackChunks = useRef<Uint8Array[]>([]);

  const isAutoQualityRef = useRef(true);
  const mediaSourceTypeRef = useRef<'local' | 'online'>('online');
  useEffect(() => { isAutoQualityRef.current = isAutoQuality; }, [isAutoQuality]);
  useEffect(() => { mediaSourceTypeRef.current = mediaSourceType; }, [mediaSourceType]);

  const userIdRef = useRef('u_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6));

  const getManager = useCallback((): P2PSyncManager => {
    if (!managerRef.current) {
      managerRef.current = new P2PSyncManager(userIdRef.current, userName, {
        onStateChange: (state: P2PState) => {
          setP2PState(state);
          setIsSyncConnected(state === 'connected' || state === 'reconnecting');
        },
        onRoomUpdate: (data) => {
          setMembers(data.members);
          if (data.mediaSourceType) setMediaSourceType(data.mediaSourceType);
          if (data.hostQuality) setHostQuality(data.hostQuality as VideoQuality);
          const prev = useStore.getState().syncRoom;
          setSyncRoom({
            id: data.roomId,
            name: data.roomId || '',
            hostId: data.members.find((m: MemberInfo) => m.isHost)?.id || '',
            members: data.members.map((m: MemberInfo) => ({
              id: m.id,
              name: m.name,
              isHost: m.isHost,
              joinedAt: Date.now(),
            })),
            mediaUrl: data.mediaUrl || '',
            mediaName: data.mediaName || '',
            mediaSourceType: data.mediaSourceType,
            hostQuality: data.hostQuality,
            isPlaying: prev?.isPlaying ?? false,
            currentTime: prev?.currentTime ?? 0,
            playbackRate: prev?.playbackRate ?? 1.0,
          });
        },
        onSyncCommand: (data) => {
          const prev = useStore.getState().syncRoom;
          if (prev) {
            setSyncRoom({
              ...prev,
              isPlaying: data.isPlaying,
              currentTime: data.currentTime,
              playbackRate: data.playbackRate,
            });
          }
        },
        onChatMessage: (msg: ChatMsg) => {
          setChatMessages((prev) => {
            const exists = prev.some(
              (m) => m.senderId === msg.senderId && m.message === msg.message
            );
            return exists ? prev : [...prev, msg];
          });
        },
        onError: (err) => {
          console.error('P2P Error:', err);
        },
        onLastController: (info: ControlInfo) => {
          setLastController(info);
        },
        onMemberJoin: () => {
          if (managerRef.current) {
            const m = managerRef.current.getMembers();
            setMembers(m);
            const prev = useStore.getState().syncRoom;
            if (prev) {
              setSyncRoom({
                ...prev,
                members: m.map((mb: MemberInfo) => ({
                  id: mb.id,
                  name: mb.name,
                  isHost: mb.isHost,
                  joinedAt: Date.now(),
                })),
              });
            }
          }
        },
        onMemberLeave: () => {
          if (managerRef.current) {
            const m = managerRef.current.getMembers();
            setMembers(m);
            const prev = useStore.getState().syncRoom;
            if (prev) {
              setSyncRoom({
                ...prev,
                members: m.map((mb: MemberInfo) => ({
                  id: mb.id,
                  name: mb.name,
                  isHost: mb.isHost,
                  joinedAt: Date.now(),
                })),
              });
            }
          }
        },
        onLyricUpdate: (data) => {
          const store = useStore.getState();
          store.setLyricLines(data.lyricLines);
          const sr = store.syncRoom;
          if (sr) setSyncRoom({ ...sr, lyricLines: data.lyricLines });
        },
        onCoverUpdate: (data) => {
          const store = useStore.getState();
          store.setCoverArt({ url: data.coverArtUrl, source: data.source as any });
          const sr = store.syncRoom;
          if (sr) setSyncRoom({ ...sr, coverArt: { url: data.coverArtUrl, source: data.source as any } });
        },
        onSubtitleUpdate: (data) => {
          const store = useStore.getState();
          store.setSubtitleTracks(data.subtitleTracks);
          store.setCurrentSubtitleId(data.subtitleTracks[0]?.id || null);
          const sr = store.syncRoom;
          if (sr) setSyncRoom({ ...sr, subtitleTracks: data.subtitleTracks });
        },
        onQualityChange: (data) => {
          setHostQuality(data.quality as VideoQuality);
          setIsAutoQuality(data.isAuto);
          const sr = useStore.getState().syncRoom;
          if (sr) setSyncRoom({ ...sr, hostQuality: data.quality });
        },
        onFileTransferStart: (data) => {
          if (data.senderId === userIdRef.current) return;
          receivingFileName.current = data.fileName;
          receivingTotalChunks.current = data.totalChunks;
          receivingTransferId.current = data.transferId;
          receivingNextChunk.current = 0;
          streamStarted.current = false;
          sourceBufferFailed.current = false;
          fallbackChunks.current = [];
          pendingBufferChunks.current = [];
          setReceivingTransfer(data.fileName);
          setReceivingProgress(0);
          setReceivingStarted(false);

          const mime = data.fileName.endsWith('.mkv') ? 'video/webm; codecs="vp9,opus"' :
                       data.fileName.endsWith('.webm') ? 'video/webm; codecs="vp8,vorbis"' :
                       'video/mp4; codecs="avc1.42E01E,mp4a.40.2"';

          const ms = new MediaSource();
          mediaSourceRef.current = ms;
          const blobUrl = URL.createObjectURL(ms);
          let sbAdded = false;

          ms.addEventListener('sourceopen', () => {
            if (sbAdded) return;
            try {
              const sb = ms.addSourceBuffer(mime);
              sourceBufferRef.current = sb;
              sbAdded = true;
              sb.addEventListener('updateend', () => {
                if (pendingBufferChunks.current.length > 0 && !sb.updating) {
                  const next = pendingBufferChunks.current.shift()!;
                  try { sb.appendBuffer(safeBuf(next)); } catch { sourceBufferFailed.current = true; fallbackChunks.current.push(next); }
                }
              });
              if (pendingBufferChunks.current.length > 0) {
                const first = pendingBufferChunks.current.shift()!;
                try { sb.appendBuffer(safeBuf(first)); } catch { sourceBufferFailed.current = true; fallbackChunks.current.push(first); }
              }
            } catch {
              sourceBufferFailed.current = true;
            }
          });

          const store = useStore.getState();
          store.addToPlaylist([{
            id: '', name: data.fileName,
            path: blobUrl, type: 'local',
          }]);
          const items = store.playlist.find(p => p.id === store.currentPlaylistId)?.items;
          if (items) store.setCurrentMediaIndex(items.length - 1);
          const cur = useStore.getState().syncRoom;
          if (cur) setSyncRoom({ ...cur, mediaUrl: blobUrl, mediaName: data.fileName, mediaSourceType: 'local' });
          setReceivingStarted(true);
        },
        onFileTransferChunk: (data) => {
          if (data.senderId === userIdRef.current) return;
          if (receivingTransferId.current !== data.transferId) return;

          const chunk = new Uint8Array(data.data);

          if (sourceBufferFailed.current) {
            fallbackChunks.current.push(chunk);
            setReceivingProgress(Math.round(data.chunkIndex / receivingTotalChunks.current * 100));
            return;
          }

          const sb = sourceBufferRef.current;
          if (sb && !sb.updating && data.chunkIndex === receivingNextChunk.current) {
            try {
              sb.appendBuffer(safeBuf(chunk));
              receivingNextChunk.current++;
              streamStarted.current = true;
            } catch {
              sourceBufferFailed.current = true;
              fallbackChunks.current.push(chunk);
            }
          } else {
            pendingBufferChunks.current.push(chunk);
          }

          setReceivingProgress(Math.round(data.chunkIndex / receivingTotalChunks.current * 100));
        },
        onFileTransferComplete: (data) => {
          if (data.senderId === userIdRef.current) return;
          if (data.transferId !== receivingTransferId.current) return;

          if (sourceBufferFailed.current || !mediaSourceRef.current) {
            const allChunks = fallbackChunks.current;
            const totalLen = allChunks.reduce((s, c) => s + c.length, 0);
            const merged = new Uint8Array(totalLen);
            let off = 0;
            for (const c of allChunks) { merged.set(c, off); off += c.length; }
            const blob = new Blob([merged], { type: 'video/mp4' });
            const blobUrl = URL.createObjectURL(blob);
            const store = useStore.getState();
            store.addToPlaylist([{ id: '', name: receivingFileName.current, path: blobUrl, type: 'local' }]);
            const items = store.playlist.find(p => p.id === store.currentPlaylistId)?.items;
            if (items) store.setCurrentMediaIndex(items.length - 1);
            const cur = useStore.getState().syncRoom;
            if (cur) setSyncRoom({ ...cur, mediaUrl: blobUrl, mediaName: receivingFileName.current, mediaSourceType: 'local' });
          } else {
            const ms = mediaSourceRef.current;
            if (ms && ms.readyState === 'open') {
              const drain = () => {
                const sb = sourceBufferRef.current;
                if (sb && !sb.updating && pendingBufferChunks.current.length > 0) {
                  const c = pendingBufferChunks.current.shift()!;
                  try { sb.appendBuffer(safeBuf(c)); } catch {}
                  sb.addEventListener('updateend', drain, { once: true });
                } else if (sb && !sb.updating) {
                  try { ms.endOfStream(); } catch {}
                } else if (sb) {
                  sb.addEventListener('updateend', drain, { once: true });
                }
              };
              drain();
            }
          }

          setReceivingTransfer(null);
          setReceivingProgress(100);
          setReceivingStarted(false);
        },
        onFingerprintRequest: async (fingerprint) => {
          if (managerRef.current?.getIsHost()) return;
          setMatchStatus(`Checking local files for "${fingerprint.name}"...`);
          const store = useStore.getState();
          const playlists = store.playlist;
          const candidatePaths: string[] = [];
          for (const pl of playlists) {
            for (const m of pl.items) {
              if (m.type === 'local' && m.path) candidatePaths.push(m.path);
            }
          }
          if (candidatePaths.length === 0) {
            setMatchStatus('No local files to match. Streaming from host.');
            return;
          }
          const matched = await FileFingerprinter.quickMatch(candidatePaths, fingerprint);
          if (matched) {
            setMatchStatus(`Local file matched! Loading: ${matched.split('/').pop()?.split('\\').pop()}`);
            await managerRef.current?.respondFingerprint(fingerprint, matched);
            useStore.getState().updatePlayerState({ currentMedia: { id: `local_${Date.now()}`, path: matched, name: matched.split('/').pop()?.split('\\').pop() || 'Local', type: 'local', mediaType: 'video' } });
          } else {
            setMatchStatus('No local match found. Streaming from host.');
          }
        },
        onFingerprintMatch: (localPath: string) => {
          setMatchStatus(`A guest matched local file: ${localPath.split('/').pop()?.split('\\').pop()}`);
        },
        onVoiceSignal: (msg: any) => {
          if (msg.type === 'voice:start' && !voiceActive) {
            toggleVoice();
            return;
          }
          voiceService.current?.handleSignal(msg);
        },
      });
    }
    return managerRef.current;
  }, [userName, setIsSyncConnected, setSyncRoom]);

  const toggleVoice = useCallback(async () => {
    if (!voiceService.current) {
      if (voiceActive) return;
      const vs = new VoiceService({
        onStateChange: (s) => setVoiceState(s),
        onPeerAdd: (peer) => {
          setVoicePeers(prev => {
            if (prev.find(p => p.id === peer.id)) return prev;
            return [...prev, peer];
          });
          const audio = new Audio();
          audio.srcObject = peer.stream;
          audio.autoplay = true;
          remoteAudioRefs.current.set(peer.id, audio);
        },
        onPeerRemove: (peerId) => {
          setVoicePeers(prev => prev.filter(p => p.id !== peerId));
          remoteAudioRefs.current.get(peerId)?.remove();
          remoteAudioRefs.current.delete(peerId);
        },
        onPeerState: (peerId, s) => {
          setVoicePeers(prev => prev.map(p => p.id === peerId ? { ...p, state: s } : p));
        },
        onLocalStream: () => {},
        onError: (err) => setExtractError(err),
      });
      vs.setSignalSender((msg) => {
        managerRef.current?.broadcast?.(msg);
      });
      voiceService.current = vs;
      await vs.start();
      setVoiceActive(true);
      managerRef.current?.broadcast?.({ type: 'voice:start' });
    } else {
      voiceService.current.stop();
      voiceService.current = null;
      for (const [, audio] of remoteAudioRefs.current) audio.remove();
      remoteAudioRefs.current.clear();
      setVoicePeers([]);
      setVoiceActive(false);
      setVoiceState('idle');
      managerRef.current?.broadcast?.({ type: 'voice:stop' });
    }
  }, [voiceActive]);

  useEffect(() => {
    return () => {
      if (syncTimerRef.current) clearInterval(syncTimerRef.current);
      managerRef.current?.leaveRoom();
    };
  }, []);

  useEffect(() => {
    const isConnected = p2pState === 'connected';
    const isHost = managerRef.current?.getIsHost?.() ?? false;
    if (!isConnected || isHost) {
      if (correctionTimerRef.current) { clearInterval(correctionTimerRef.current); correctionTimerRef.current = null; }
      return;
    }
    correctionTimerRef.current = setInterval(() => {
      const video = document.querySelector('video');
      if (!video || video.paused) return;
      const cs = managerRef.current?.getClockSync?.();
      if (!cs) return;
      const clock = cs.getClock();
      if (clock.paused) return;
      const target = cs.getTargetTime();
      const drift = video.currentTime - target;
      if (Math.abs(drift) > 2) {
        video.currentTime = target;
        video.playbackRate = clock.rate;
      } else if (Math.abs(drift) > 0.1) {
        video.playbackRate = clock.rate * Math.max(0.95, Math.min(1.05, 1.0 - drift * 0.04));
      } else {
        video.playbackRate = clock.rate;
      }
    }, 200);
    return () => {
      if (correctionTimerRef.current) { clearInterval(correctionTimerRef.current); correctionTimerRef.current = null; }
    };
  }, [p2pState, syncRoom?.hostId]);

  useEffect(() => {
    if (chatEndRef.current) {
      chatEndRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [chatMessages]);

  useEffect(() => {
    if (p2pState === 'connected' && !bwDetector.current) {
      const st = mediaSourceTypeRef.current;
      bwDetector.current = new BandwidthDetector(st);
      bwDetector.current.start((q, mbps) => {
        setMyQuality(q);
        setBandwidthMbps(mbps);
        if (isAutoQualityRef.current && managerRef.current?.getIsHost()) {
          setHostQuality(q);
          managerRef.current.sendQualityChange(q, true);
        }
      }, 12000);
    }
    if (p2pState !== 'connected' && bwDetector.current) {
      bwDetector.current.stop();
      bwDetector.current = null;
    }
  }, [p2pState]);

  useEffect(() => {
    if (!syncRoom?.mediaUrl || !isSyncConnected) return;
    if (syncRoom.mediaUrl === lastProcessedUrl.current) return;
    if (syncRoom.mediaSourceType === 'local') return;
    lastProcessedUrl.current = syncRoom.mediaUrl;
    setExtractError(null);

    const platform = detectPlatform(syncRoom.mediaUrl);
    if (!platform.canExtract) {
      const store = useStore.getState();
      store.addToPlaylist([{
        id: '',
        name: syncRoom.mediaName || syncRoom.mediaUrl.split('/').pop()?.split('?')[0] || '在线媒体',
        path: syncRoom.mediaUrl,
        type: 'url',
      }]);
      const items = store.playlist.find(p => p.id === store.currentPlaylistId)?.items;
      if (items) store.setCurrentMediaIndex(items.length - 1);
      return;
    }

    const qualityRef = isAutoQualityRef.current
      ? qualityFromBandwidth(bwDetector.current?.getEstimatedBandwidth() || 5, mediaSourceTypeRef.current)
      : (useStore.getState().syncRoom?.myQuality as VideoQuality) || myQuality;
    const finalQuality = clampQuality(
      isAutoQualityRef.current ? getDefaultQuality(mediaSourceTypeRef.current) : qualityRef,
      mediaSourceTypeRef.current
    );

    setExtractingUrl(true);
    electronAPI?.extractUrl(syncRoom.mediaUrl, finalQuality).then((result: any) => {
      setExtractingUrl(false);
      if (result?.success && result.videoUrl) {
        const store = useStore.getState();
        const currentName = store.syncRoom?.mediaName || '在线媒体';
        store.addToPlaylist([{
          id: '',
          name: currentName,
          path: result.videoUrl,
          type: 'url',
          separateAudioUrl: result.audioUrl || undefined,
        }]);
        const items = store.playlist.find(p => p.id === store.currentPlaylistId)?.items;
        if (items) store.setCurrentMediaIndex(items.length - 1);
      } else {
        setExtractError(result?.error || '提取失败，请重试');
      }
    }).catch(() => {
      setExtractingUrl(false);
      setExtractError('提取过程出错，请检查 yt-dlp 是否已安装');
    });
  }, [syncRoom?.mediaUrl, isSyncConnected, myQuality]);

  const handleNickChange = (val: string) => {
    setUserName(val);
    localStorage.setItem('qplayer_nick', val);
  };

  const handleCreateRoom = async () => {
    const mgr = getManager();
    const roomCode = await mgr.createRoom(userName);
    try {
      const info = await electronAPI?.getSignalPort?.();
      if (info?.ips?.length) setHostIPs(info.ips);
      if (info?.port) setHostPort(info.port);
    } catch {}
    setMode('room');
    setSyncRoom({
      id: roomCode,
      name: roomCode,
      hostId: userIdRef.current,
      members: [{ id: userIdRef.current, name: userName, isHost: true, joinedAt: Date.now() }],
      mediaUrl: '',
      mediaName: '',
      isPlaying: false,
      currentTime: 0,
      playbackRate: 1.0,
      mediaSourceType: 'online' as const,
      hostQuality: '720p',
      myQuality: '720p',
      isAutoQuality: true,
    });
    setMembers([{ id: userIdRef.current, name: userName, isHost: true }]);

    syncTimerRef.current = setInterval(() => {
      if (managerRef.current && managerRef.current.getState() === 'connected') {
        const currentStore = useStore.getState();
        managerRef.current.sendSync(
          currentStore.player.isPlaying,
          currentStore.player.currentTime,
          currentStore.player.playbackRate
        );
      }
    }, 500);
  };

  const handleJoinRoom = async () => {
    if (!roomIdInput.trim()) return;
    const mgr = getManager();
    const host = joinHost.trim() || '127.0.0.1';
    const port = parseInt(joinPort, 10) || 0;
    if (port > 0) await mgr.setRemoteAddress(host, port);
    await mgr.joinRoom(roomIdInput.trim().toUpperCase(), host, port);
    setMode('room');
    setSyncRoom({
      id: roomIdInput.trim().toUpperCase(),
      name: roomIdInput.trim().toUpperCase(),
      hostId: '',
      members: [{ id: userIdRef.current, name: userName, isHost: false, joinedAt: Date.now() }],
      mediaUrl: '',
      mediaName: '',
      isPlaying: false,
      currentTime: 0,
      playbackRate: 1.0,
      mediaSourceType: 'online' as const,
      hostQuality: '720p',
      myQuality: '720p',
      isAutoQuality: true,
    });

    syncTimerRef.current = setInterval(() => {
      if (managerRef.current && managerRef.current.getState() === 'connected') {
        const currentStore = useStore.getState();
        managerRef.current.sendSync(
          currentStore.player.isPlaying,
          currentStore.player.currentTime,
          currentStore.player.playbackRate
        );
      }
    }, 1500);
  };

  const handleLeaveRoom = () => {
    if (syncTimerRef.current) {
      clearInterval(syncTimerRef.current);
      syncTimerRef.current = null;
    }
    if (correctionTimerRef.current) {
      clearInterval(correctionTimerRef.current);
      correctionTimerRef.current = null;
    }
    bwDetector.current?.stop();
    bwDetector.current = null;
    voiceService.current?.stop();
    voiceService.current = null;
    for (const [, audio] of remoteAudioRefs.current) audio.remove();
    remoteAudioRefs.current.clear();
    setVoicePeers([]);
    setVoiceActive(false);
    setVoiceState('idle');
    lastProcessedUrl.current = '';
    managerRef.current?.leaveRoom();
    managerRef.current = null;
    setSyncRoom(null);
    setIsSyncConnected(false);
    setP2PState('disconnected');
    setChatMessages([]);
    setMembers([]);
    setLastController({ senderId: '', senderName: '' });
    setMode('create');
  };

  const handleAddMedia = () => {
    if (!mediaUrlInput.trim()) return;
    const mgr = getManager();
    const name = mediaNameInput.trim() || mediaUrlInput.split('/').pop()?.split('?')[0] || '在线媒体';

    const effectiveQuality = isAutoQuality ? getDefaultQuality('online') : hostQuality;
    const finalQuality = clampQuality(effectiveQuality, 'online');

    mgr.sendMediaChange(mediaUrlInput.trim(), name, 'online');
    mgr.sendQualityChange(finalQuality, isAutoQuality);

    setMediaUrlInput('');
    setMediaNameInput('');
    setShowMediaInput(false);
  };

  const handleShareLocalFile = async () => {
    if (fileTransferActive.current) return;
    const mgr = getManager();
    try {
      const files = await electronAPI?.openFile();
      if (!files || files.length === 0) return;
      const filePath = files[0];
      const fileName = filePath.split(/[/\\]/).pop() || 'local_video.mp4';

      const fileInfo = await electronAPI?.getFileInfo?.(filePath);
      const fileSize = fileInfo?.size || 0;

      setFileTransferName(fileName);
      setFileTransferProgress(100);
      setFileTransferring(true);
      fileTransferActive.current = true;

      mgr.registerStreamFile(filePath, fileName, fileSize);

      const streamUrl = mgr.getStreamUrl();
      const store = useStore.getState();
      store.addToPlaylist([{ id: '', name: fileName, path: streamUrl, type: 'local' }]);
      const items = store.playlist.find(p => p.id === store.currentPlaylistId)?.items;
      if (items) store.setCurrentMediaIndex(items.length - 1);
      const cur = useStore.getState().syncRoom;
      if (cur) setSyncRoom({ ...cur, mediaUrl: streamUrl, mediaName: fileName, mediaSourceType: 'local' });
      mgr.sendMediaChange(streamUrl, fileName, 'local');

      mgr.broadcastFingerprint(filePath).then((fp) => {
        if (fp) setMatchStatus(`Fingerprint shared: ${fp.hash.substring(0, 8)}...`);
      }).catch(() => {});

      setFileTransferring(false);
      fileTransferActive.current = false;
    } catch {
      setFileTransferring(false);
      fileTransferActive.current = false;
    }
  };

  const handleSendChat = () => {
    if (!chatInput.trim()) return;
    getManager().sendChat(chatInput.trim());
    setChatInput('');
  };

  const handleChatKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') handleSendChat();
  };

  const copyRoomCode = () => {
    if (syncRoom?.id) {
      navigator.clipboard.writeText(syncRoom.id).then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      });
    }
  };

  const statusText = () => {
    switch (p2pState) {
      case 'connected': return `已连接 · ${members.length} 人`;
      case 'reconnecting': return `断线重连中...`;
      case 'connecting': return '正在建立连接...';
      default: return '未连接';
    }
  };

  const isSelfControlling = lastController.senderId === userIdRef.current && lastController.senderId !== '';

  return (
    <div className="sync-panel">
      <div className="sync-header">
        <div className="sync-title">联机同步 (P2P)</div>
        <button className="sync-btn" onClick={toggleSyncPanel} title="关闭">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/></svg>
        </button>
      </div>

      <div className="sync-body">
        <div className="sync-status-bar">
          <div className={`sync-status-dot ${p2pState}`} />
          <span className="sync-status-text">{statusText()}</span>
        </div>

        {mode !== 'room' && (
          <div className="sync-room-mode">
            <div className="sync-tabs">
              <button
                className={`sync-tab${mode === 'create' ? ' active' : ''}`}
                onClick={() => setMode('create')}
              >
                创建房间
              </button>
              <button
                className={`sync-tab${mode === 'join' ? ' active' : ''}`}
                onClick={() => setMode('join')}
              >
                加入房间
              </button>
            </div>

            <input
              className="sync-input"
              value={userName}
              onChange={(e) => handleNickChange(e.target.value)}
              placeholder="你的昵称"
            />

            {mode === 'create' && (
              <div className="sync-room-form">
                <div className="sync-info-text">
                  创建后将房间号发给好友即可加入
                </div>
                <button className="sync-btn-primary" onClick={handleCreateRoom}>
                  创建房间
                </button>
              </div>
            )}

            {mode === 'join' && (
              <div className="sync-room-form">
                <div className="sync-info-text" style={{ marginBottom: 8, fontSize: 12, color: '#aaa' }}>
                  输入主机显示的 IP地址:端口 和房间号
                </div>
                <input
                  className="sync-input"
                  value={joinHost}
                  onChange={(e) => setJoinHost(e.target.value)}
                  placeholder="主机IP，如: 192.168.1.100"
                  style={{ marginBottom: 4 }}
                />
                <input
                  className="sync-input"
                  value={joinPort}
                  onChange={(e) => setJoinPort(e.target.value)}
                  placeholder="端口，如: 51234"
                  style={{ marginBottom: 4 }}
                />
                <input
                  className="sync-input"
                  value={roomIdInput}
                  onChange={(e) => setRoomIdInput(e.target.value.toUpperCase())}
                  placeholder="输入房间号，如: QP_X7G3K9"
                />
                <button
                  className="sync-btn-primary"
                  onClick={handleJoinRoom}
                  disabled={!roomIdInput.trim()}
                >
                  加入房间
                </button>
              </div>
            )}
          </div>
        )}

        {mode === 'room' && syncRoom && (
          <div className="sync-room-view">
            <div className="sync-room-header">
              <div>
                <div className="sync-room-name">{syncRoom.name}</div>
                <div className="sync-room-id" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  房间号: {syncRoom.id}
                  <button className="sync-copy-btn" onClick={copyRoomCode} title="复制房间号">
                    {copied ? (
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="#2ecc71"><path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/></svg>
                    ) : (
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z"/></svg>
                    )}
                  </button>
                </div>
                {hostIPs.length > 0 && hostPort > 0 && (
                  <div className="sync-room-id" style={{ fontSize: 11, color: '#ffd700', marginTop: 2 }}>
                    主机: {hostIPs.join(' 或 ')}:{hostPort}
                  </div>
                )}
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                {p2pState === 'connected' && (
                  <button
                    className={`sync-action-btn${voiceActive ? ' voice-on' : ''}`}
                    onClick={toggleVoice}
                    title={voiceActive ? '关闭语音' : '开启语音'}
                    style={{
                      background: voiceActive ? 'rgba(46,204,113,0.2)' : 'rgba(255,255,255,0.08)',
                      borderColor: voiceActive ? '#2ecc71' : 'rgba(255,255,255,0.2)',
                      color: voiceActive ? '#2ecc71' : '#ccc',
                    }}
                  >
                    {voiceActive ? (
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M12 14c1.66 0 3-1.34 3-3V5c0-1.66-1.34-3-3-3S9 3.34 9 5v6c0 1.66 1.34 3 3 3zm-1-9c0-.55.45-1 1-1s1 .45 1 1v6c0 .55-.45 1-1 1s-1-.45-1-1V5zm6 6c0 2.76-2.24 5-5 5s-5-2.24-5-5H5c0 3.53 2.61 6.43 6 6.92V21h2v-3.08c3.39-.49 6-3.39 6-6.92h-2z"/></svg>
                    ) : (
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M19 11h-1.7c0 .74-.16 1.43-.43 2.05l1.23 1.23c.56-.98.9-2.09.9-3.28zm-4.02.17c0-.06.02-.11.02-.17V5c0-1.66-1.34-3-3-3S9 3.34 9 5v.18l5.98 5.99zM4.27 3L3 4.27l6.01 6.01V11c0 1.66 1.33 3 2.99 3 .22 0 .44-.03.65-.08l1.66 1.66c-.71.33-1.5.52-2.31.52-2.76 0-5.3-2.1-5.3-5.1H5c0 3.41 2.72 6.23 6 6.72V21h2v-3.28c.91-.13 1.77-.45 2.54-.9L19.73 21 21 19.73 4.27 3z"/></svg>
                    )}
                  </button>
                )}
                <button className="sync-action-btn disconnect" onClick={handleLeaveRoom}>离开</button>
              </div>
            </div>

            {/* Shared control badge */}
            <div className="sync-shared-badge">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z"/>
              </svg>
              全员共享控制 · 任何人都可操作播放/暂停/进度
            </div>

            {lastController.senderName && (
              <div className="sync-last-control">
                最后操作: <strong>{isSelfControlling ? '你' : lastController.senderName}</strong>
              </div>
            )}

            {/* Quality Control */}
            <div className="sync-quality-section">
              <div className="sync-section-title">画质设置</div>
              <div className="sync-quality-body">
                <div className="sync-quality-source">
                  <span className={`sync-source-badge ${mediaSourceType}`}>
                    {mediaSourceType === 'local' ? '本地视频' : '在线视频'}
                  </span>
                  <span className="sync-quality-limit">
                    上限 {mediaSourceType === 'local' ? '2K' : '1080P'} · 默认 {mediaSourceType === 'local' ? '1080P' : '720P'}
                  </span>
                </div>

                {p2pState === 'connected' && (
                  <div className="sync-quality-controls">
                    <label className="sync-quality-toggle">
                      <input
                        type="checkbox"
                        checked={isAutoQuality}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setIsAutoQuality(checked);
                          if (checked) {
                            const autoQ = qualityFromBandwidth(bwDetector.current?.getEstimatedBandwidth() || 5, mediaSourceType);
                            setMyQuality(autoQ);
                            if (managerRef.current?.getIsHost()) {
                              setHostQuality(autoQ);
                              managerRef.current.sendQualityChange(autoQ, true);
                            }
                          }
                        }}
                      />
                      <span>智能画质（根据网络自适应）</span>
                    </label>

                    {!isAutoQuality && (
                      <div className="sync-quality-selector">
                        {(mediaSourceType === 'local' ? LOCAL_QUALITY_OPTIONS : ONLINE_QUALITY_OPTIONS).map((q) => (
                          <button
                            key={q}
                            className={`sync-quality-option${myQuality === q ? ' active' : ''}`}
                            onClick={() => {
                              setMyQuality(q);
                              if (managerRef.current?.getIsHost()) {
                                setHostQuality(q);
                                managerRef.current.sendQualityChange(q, false);
                              }
                            }}
                          >
                            {q}
                          </button>
                        ))}
                      </div>
                    )}

                    {isAutoQuality && bandwidthMbps > 0 && (
                      <div className="sync-auto-quality-info">
                        当前网速 ~{bandwidthMbps.toFixed(1)} Mbps → 推荐 {myQuality}
                      </div>
                    )}

                    {hostQuality !== myQuality && (
                      <div className="sync-quality-info" style={{ marginTop: 4 }}>
                        <span className="sync-quality-current">
                          房主推荐: <strong>{hostQuality}</strong>
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {matchStatus && (
              <div className="sync-match-status">
                <span className="sync-match-icon">{matchStatus.includes('matched') ? '✅' : '🔍'}</span>
                <span>{matchStatus}</span>
              </div>
            )}

            {/* Members */}
            <div className="sync-members">
              <div className="sync-section-title">
                在线成员 ({members.length})
              </div>
              <div className="sync-member-list">
                {members.map((member) => (
                  <div key={member.id} className="sync-member">
                    <div className={`sync-member-avatar${member.isHost ? ' host' : ''}`}>
                      {member.name.charAt(0).toUpperCase()}
                    </div>
                    <div className="sync-member-info">
                      <div className="sync-member-name">
                        {member.name}
                        {member.isHost && <span className="sync-host-badge">房主</span>}
                      </div>
                    </div>
                    {member.id === userIdRef.current && (
                      <span className="sync-me-tag">你</span>
                    )}
                    {voicePeers.some(p => p.id === member.id && p.state === 'connected') && (
                      <span className="sync-member-voice" title="语音已连接">🎙️</span>
                    )}
                  </div>
                ))}
              </div>
              {voiceActive && voicePeers.length > 0 && (
                <div className="sync-voice-status">
                  <span className="sync-voice-dot" />
                  语音通话中 ({voicePeers.length}人)
                </div>
              )}
            </div>

            {/* Media URL input */}
            {syncRoom.mediaName && (
              <div className="sync-current-media">
                <div className="sync-section-title">正在播放</div>
                <div className="sync-media-name">{syncRoom.mediaName}</div>
              </div>
            )}

            {extractingUrl && (
              <div className="sync-extracting-badge">
                <div className="video-spinner" style={{ width: 14, height: 14, borderWidth: 2 }} />
                <span>正在解析视频直链...</span>
              </div>
            )}

            {extractError && !extractingUrl && (
              <div className="sync-extract-error">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="#e74c3c"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-2h2v2zm0-4h-2V7h2v6z"/></svg>
                <span>{extractError}</span>
              </div>
            )}

            <div className="sync-media-toggle" onClick={() => setShowMediaInput(!showMediaInput)}>
              <div className="sync-section-title" style={{ marginBottom: 0 }}>
                添加在线视频 {syncRoom.mediaUrl ? '(将替换当前)' : ''}
              </div>
              <svg
                width="14" height="14" viewBox="0 0 24 24" fill="currentColor"
                style={{ transform: showMediaInput ? 'rotate(180deg)' : 'none', transition: 'transform 0.2s' }}
              >
                <path d="M7 10l5 5 5-5z" />
              </svg>
            </div>

            {showMediaInput && (
              <div className="sync-media-form">
                <input
                  className="sync-input"
                  value={mediaUrlInput}
                  onChange={(e) => setMediaUrlInput(e.target.value)}
                  placeholder="粘贴视频 URL 地址"
                />
                <input
                  className="sync-input"
                  value={mediaNameInput}
                  onChange={(e) => setMediaNameInput(e.target.value)}
                  placeholder="视频名称（可选）"
                />
                <button
                  className="sync-btn-primary"
                  onClick={handleAddMedia}
                  disabled={!mediaUrlInput.trim()}
                  style={{ marginTop: 0 }}
                >
                  添加并同步给所有人
                </button>
              </div>
            )}

            <div className="sync-section-title" style={{ marginTop: 12 }}>
              分享本地视频 {fileTransferring ? '(传输中...)' : ''}
            </div>
            <div className="sync-media-form">
              <button
                className="sync-btn-primary"
                onClick={handleShareLocalFile}
                disabled={fileTransferring}
                style={{ marginTop: 0, marginBottom: 4 }}
              >
                {fileTransferring ? `传输中 ${fileTransferProgress}%` : '选择本地文件并分享给所有人'}
              </button>
              {fileTransferring && (
                <div className="sync-progress-bar">
                  <div className="sync-progress-fill" style={{ width: `${fileTransferProgress}%` }} />
                </div>
              )}
            </div>

            {receivingTransfer && (
              <div className="sync-receiving-card">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="#3498db"><path d="M19 9l-7 7-7-7" stroke="#3498db" strokeWidth="2" fill="none"/></svg>
                <span>接收 {receivingTransfer} ({receivingProgress}%)</span>
                <div className="sync-progress-bar" style={{ marginTop: 4 }}>
                  <div className="sync-progress-fill" style={{ width: `${receivingProgress}%` }} />
                </div>
              </div>
            )}

            {/* Chat */}
            <div className="sync-chat-toggle" onClick={() => setShowChat(!showChat)}>
              <div className="sync-section-title" style={{ marginBottom: 0 }}>
                消息 {chatMessages.length > 0 && `(${chatMessages.length})`}
              </div>
              <svg
                width="14" height="14" viewBox="0 0 24 24" fill="currentColor"
                style={{ transform: showChat ? 'rotate(180deg)' : 'none', transition: 'transform 0.2s' }}
              >
                <path d="M7 10l5 5 5-5z" />
              </svg>
            </div>

            {showChat && (
              <div className="sync-chat">
                <div className="sync-chat-messages">
                  {chatMessages.length === 0 && (
                    <div className="sync-chat-empty">暂无消息</div>
                  )}
                  {chatMessages.map((msg, i) => (
                    <div key={i} className={`sync-chat-msg${msg.senderId === userIdRef.current ? ' mine' : ''}`}>
                      <div className="sync-chat-sender">{msg.senderName}</div>
                      <div className="sync-chat-text">{msg.message}</div>
                    </div>
                  ))}
                  <div ref={chatEndRef} />
                </div>
                <div className="sync-chat-input-row">
                  <input
                    className="sync-input"
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    onKeyDown={handleChatKeyDown}
                    placeholder="发送消息..."
                  />
                  <button className="sync-btn-send" onClick={handleSendChat}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M2.01 21L23 12 2.01 3 2 10l15 2-15 2z"/></svg>
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {mode !== 'room' && (
          <div className="sync-info">
            <svg width="48" height="48" viewBox="0 0 24 24" fill="none" opacity="0.2">
              <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="1.5" />
              <circle cx="8" cy="9" r="1.5" fill="currentColor" />
              <circle cx="16" cy="9" r="1.5" fill="currentColor" />
              <circle cx="12" cy="14" r="1.5" fill="currentColor" />
              <path d="M6 19c0-3.3 2.7-6 6-6s6 2.7 6 6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
            <div>P2P 直连同步</div>
            <div style={{ fontSize: 12, marginTop: 6, lineHeight: 1.6 }}>
              无需服务器，跨网络直连<br />
              全员共享控制权<br />
              任何人都能控制播放、添加视频
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default SyncPanel;

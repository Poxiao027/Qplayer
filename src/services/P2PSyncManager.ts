export type P2PState = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';

import { ClockSyncService, SyncClock, makeClockSnapshot } from './ClockSyncService';
import { FileFingerprint, FileFingerprinter } from './FileFingerprinter';

export interface P2PCallbacks {
  onStateChange: (state: P2PState) => void;
  onRoomUpdate: (data: RoomData) => void;
  onSyncCommand: (data: SyncCommand) => void;
  onChatMessage: (msg: ChatMsg) => void;
  onError: (error: string) => void;
  onMemberJoin: (member: MemberInfo) => void;
  onMemberLeave: (memberId: string) => void;
  onLastController: (info: ControlInfo) => void;
  onLyricUpdate?: (data: { lyricLines: any[]; senderId: string; senderName: string }) => void;
  onCoverUpdate?: (data: { coverArtUrl: string; source: string; senderId: string; senderName: string }) => void;
  onSubtitleUpdate?: (data: { subtitleTracks: any[]; senderId: string; senderName: string }) => void;
  onQualityChange?: (data: { quality: string; isAuto: boolean; senderId: string; senderName: string }) => void;
  onFileTransferStart?: (data: { transferId: string; fileName: string; fileSize: number; totalChunks: number; senderId: string; senderName: string }) => void;
  onFileTransferChunk?: (data: { transferId: string; chunkIndex: number; data: number[]; senderId: string }) => void;
  onFileTransferComplete?: (data: { transferId: string; fileName: string; senderId: string; senderName: string }) => void;
  onFingerprintRequest?: (fingerprint: FileFingerprint) => void;
  onFingerprintMatch?: (localPath: string) => void;
  onVoiceSignal?: (msg: any) => void;
}

export interface RoomData {
  roomId: string;
  members: MemberInfo[];
  mediaUrl: string;
  mediaName: string;
  mediaSourceType?: 'local' | 'online';
  hostQuality?: string;
}

export interface MemberInfo {
  id: string;
  name: string;
  isHost: boolean;
}

export interface SyncCommand {
  isPlaying: boolean;
  currentTime: number;
  playbackRate: number;
  senderId: string;
  senderName: string;
}

export interface ControlInfo {
  senderId: string;
  senderName: string;
}

export interface ChatMsg {
  senderId: string;
  senderName: string;
  message: string;
}

function generateShortId(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let result = '';
  for (let i = 0; i < 6; i++) {
    result += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return result;
}

export class P2PSyncManager {
  private ws: WebSocket | null = null;
  private userId: string;
  private userName: string;
  private callbacks: P2PCallbacks;
  private state: P2PState = 'disconnected';
  private memberMap: Map<string, MemberInfo> = new Map();
  private roomId: string = '';
  private isHost: boolean = false;
  private mediaUrl: string = '';
  private mediaName: string = '';
  private lastController: ControlInfo = { senderId: '', senderName: '' };
  private mediaSourceType: 'local' | 'online' = 'online';
  private hostQuality: string = '720p';
  private remoteHost: string = '127.0.0.1';
  private remotePort: number = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectDelay: number = 2000;
  private maxReconnectDelay: number = 30000;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private joinTimer: ReturnType<typeof setTimeout> | null = null;
  private clockSync: ClockSyncService = new ClockSyncService();

  constructor(userId: string, userName: string, callbacks: P2PCallbacks) {
    this.userId = userId;
    this.userName = userName;
    this.callbacks = callbacks;
  }

  async getWsUrl(path: string): Promise<string> {
    if (this.remotePort > 0) return `ws://${this.remoteHost}:${this.remotePort}${path}`;
    try {
      const api = (window as any).electronAPI;
      const info = await api?.getSignalPort?.();
      if (info?.port) {
        this.remotePort = info.port;
        this.remoteHost = '127.0.0.1';
      }
    } catch {}
    return `ws://${this.remoteHost}:${this.remotePort}${path}`;
  }

  async setRemoteAddress(host: string, port: number) {
    this.remoteHost = host;
    this.remotePort = port;
  }

  async createRoom(roomName: string): Promise<string> {
    this.isHost = true;
    this.roomId = `QP_${generateShortId()}`;
    await this.connectAndCreate();
    return this.roomId;
  }

  async joinRoom(roomId: string, host?: string, port?: number) {
    this.isHost = false;
    this.roomId = roomId;
    if (host && port) {
      this.remoteHost = host;
      this.remotePort = port;
    }
    await this.connectAndJoin();
  }

  async joinRoomDirect(url: string) {
    this.isHost = false;
    try {
      const u = new URL(url);
      this.remoteHost = u.hostname;
      this.remotePort = parseInt(u.port, 10) || this.remotePort;
      this.roomId = u.pathname.replace(/^\/+/, '').split('/')[0] || '';
    } catch {}
    if (!this.roomId) this.roomId = `QP_${generateShortId()}`;
    await this.connectAndJoin();
  }

  private async connectAndCreate() {
    this.disconnect();
    this.setState('connecting');
    try {
      const url = await this.getWsUrl('/qplayer');
      this.ws = new WebSocket(url);
      this.setupWsForCreate();
    } catch (e: any) {
      this.callbacks.onError(`无法启动信令连接: ${e.message}`);
      this.setState('disconnected');
    }
  }

  private async connectAndJoin() {
    this.disconnect();
    this.setState('connecting');
    this.joinTimer = setTimeout(() => {
      this.callbacks.onError('连接超时，请检查主机IP和端口是否正确');
      this.disconnect();
      this.setState('disconnected');
    }, 20000);
    try {
      const url = await this.getWsUrl('/qplayer');
      this.ws = new WebSocket(url);
      this.setupWsForJoin();
    } catch (e: any) {
      this.clearJoinTimer();
      this.callbacks.onError(`无法连接: ${e.message}`);
      this.setState('disconnected');
    }
  }

  private setupWsForCreate() {
    if (!this.ws) return;
    this.ws.onopen = () => {
      this.ws!.send(JSON.stringify({ type: 'room:create', roomId: this.roomId, userId: this.userId }));
    };
    this.ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === 'room:created') {
          this.onRoomConnected();
          this.memberMap.set(this.userId, { id: this.userId, name: this.userName, isHost: true });
          this.notifyRoomUpdate();
        } else if (msg.type === 'room:memberJoin') {
          const member: MemberInfo = { id: msg.memberId, name: msg.memberId, isHost: false };
          this.memberMap.set(msg.memberId, member);
          this.callbacks.onMemberJoin(member);
          this.notifyRoomUpdate();
          if (this.mediaUrl) {
            this.ws!.send(JSON.stringify({
              type: 'room:broadcast',
              payload: { type: 'mediaChange', data: { mediaUrl: this.mediaUrl, mediaName: this.mediaName, mediaSourceType: this.mediaSourceType, hostQuality: this.hostQuality, isPlaying: false, currentTime: 0, senderId: this.userId, senderName: this.userName } },
            }));
          }
        } else if (msg.type === 'room:memberLeave') {
          this.memberMap.delete(msg.memberId);
          this.callbacks.onMemberLeave(msg.memberId);
          this.notifyRoomUpdate();
        } else {
          this.handleBroadcast(msg);
        }
      } catch {}
    };
    this.ws.onclose = () => {
      if (this.state === 'connected') { this.setState('reconnecting'); this.scheduleReconnect(); }
      else { this.setState('disconnected'); }
    };
    this.ws.onerror = () => {};
  }

  private setupWsForJoin() {
    if (!this.ws) return;
    this.ws.onopen = () => {
      this.ws!.send(JSON.stringify({ type: 'room:join', roomId: this.roomId, userId: this.userId }));
    };
    this.ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === 'room:joined') {
          this.clearJoinTimer();
          this.memberMap.set(this.userId, { id: this.userId, name: this.userName, isHost: false });
          if (msg.members) {
            for (const m of msg.members) {
              this.memberMap.set(m.id, { id: m.id, name: m.name || m.id, isHost: m.id === msg.hostId });
            }
          }
          this.onRoomConnected();
          this.notifyRoomUpdate();
          if (msg.mediaUrl) {
            this.mediaUrl = msg.mediaUrl;
            this.mediaName = msg.mediaName || '';
            this.mediaSourceType = msg.mediaSourceType || 'online';
            const cmd: SyncCommand = { isPlaying: false, currentTime: 0, playbackRate: 1, senderId: '', senderName: '' };
            this.callbacks.onSyncCommand(cmd);
            this.notifyRoomUpdate();
          }
        } else if (msg.type === 'room:memberJoin') {
          const member: MemberInfo = { id: msg.memberId, name: msg.memberId, isHost: false };
          this.memberMap.set(msg.memberId, member);
          this.callbacks.onMemberJoin(member);
          this.notifyRoomUpdate();
        } else if (msg.type === 'room:memberLeave') {
          this.memberMap.delete(msg.memberId);
          this.callbacks.onMemberLeave(msg.memberId);
          this.notifyRoomUpdate();
        } else if (msg.type === 'room:mediaChange') {
          let mediaUrl = msg.mediaUrl || '';
          if (mediaUrl.startsWith('stream://')) {
            mediaUrl = this.getStreamUrl();
          }
          this.mediaUrl = mediaUrl;
          this.mediaName = msg.mediaName || '';
          this.mediaSourceType = msg.mediaSourceType || 'online';
          const cmd: SyncCommand = { isPlaying: false, currentTime: 0, playbackRate: 1, senderId: '', senderName: '' };
          this.callbacks.onSyncCommand(cmd);
          this.notifyRoomUpdate();
        } else {
          this.handleBroadcast(msg);
        }
      } catch {}
    };
    this.ws.onclose = () => {
      this.clearJoinTimer();
      if (this.state === 'connected') { this.setState('reconnecting'); this.scheduleReconnect(); }
      else { this.setState('disconnected'); }
    };
    this.ws.onerror = () => {};
  }

  private handleBroadcast(msg: any) {
    const from = msg.from || '';
    switch (msg.type) {
      case 'clock:update': {
        if (msg.clock) {
          this.clockSync.updateClock(msg.clock);
        }
        break;
      }
      case 'fingerprint:request': {
        this.callbacks.onFingerprintRequest?.(msg.fingerprint);
        break;
      }
      case 'fingerprint:result': {
        if (msg.matched) {
          this.callbacks.onFingerprintMatch?.(msg.localPath);
        }
        break;
      }
      case 'voice:offer':
      case 'voice:answer':
      case 'voice:ice':
      case 'voice:start':
      case 'voice:stop': {
        this.callbacks.onVoiceSignal?.(msg);
        break;
      }
      case 'sync': {
        const sd = msg.data || msg;
        if (sd.senderId && sd.senderId !== this.userId) {
          this.lastController = { senderId: sd.senderId, senderName: sd.senderName || '' };
          this.callbacks.onLastController(this.lastController);
          this.callbacks.onSyncCommand(sd);
        }
        break;
      }
      case 'mediaChange': {
        const md = msg.data || msg;
        if (md.senderId && md.senderId !== this.userId) {
          let mediaUrl = md.mediaUrl || '';
          if (mediaUrl.startsWith('stream://')) {
            mediaUrl = this.getStreamUrl();
          } else if (!this.isHost && mediaUrl.includes('127.0.0.1')) {
            mediaUrl = mediaUrl.replace('127.0.0.1', this.remoteHost);
          }
          this.mediaUrl = mediaUrl;
          this.mediaName = md.mediaName || '';
          this.mediaSourceType = md.mediaSourceType || 'online';
          this.hostQuality = md.hostQuality || '720p';
          this.lastController = { senderId: md.senderId, senderName: md.senderName || '' };
          this.callbacks.onLastController(this.lastController);
          this.callbacks.onSyncCommand({ isPlaying: false, currentTime: 0, playbackRate: 1, senderId: md.senderId, senderName: md.senderName });
          this.notifyRoomUpdate();
        }
        break;
      }
      case 'chat':
        if (msg.data && from !== this.userId) this.callbacks.onChatMessage(msg.data);
        break;
      case 'qualityChange':
        if (msg.data) {
          this.hostQuality = msg.data.quality || '720p';
          this.callbacks.onQualityChange?.(msg.data);
          this.notifyRoomUpdate();
        }
        break;
      case 'lyricUpdate':
        if (msg.data) this.callbacks.onLyricUpdate?.(msg.data);
        break;
      case 'coverUpdate':
        if (msg.data) this.callbacks.onCoverUpdate?.(msg.data);
        break;
      case 'subtitleUpdate':
        if (msg.data) this.callbacks.onSubtitleUpdate?.(msg.data);
        break;
      case 'file:chunk': {
        if (msg.data && msg.data.type === 'Buffer') {
          this.callbacks.onFileTransferChunk?.({
            transferId: this.roomId,
            chunkIndex: msg.offset,
            data: msg.data.data,
            senderId: from,
          });
        }
        break;
      }
    }
  }

  private onRoomConnected() {
    this.setState('connected');
    this.reconnectDelay = 2000;
    this.startHeartbeat();
  }

  leaveRoom() {
    if (this.ws && this.state === 'connected') {
      try { this.ws.send(JSON.stringify({ type: 'room:leave' })); } catch {}
    }
    this.clearAllTimers();
    this.disconnect();
    this.memberMap.clear();
    this.isHost = false;
    this.roomId = '';
    this.notifyRoomUpdate();
  }

  sendSync(isPlaying: boolean, currentTime: number, playbackRate: number) {
    const clock = makeClockSnapshot(currentTime, playbackRate, !isPlaying);
    this.lastController = { senderId: this.userId, senderName: this.userName };
    this.callbacks.onLastController(this.lastController);
    this.broadcast({ type: 'clock:update', clock });
  }

  sendMediaChange(mediaUrl: string, mediaName: string, sourceType: 'local' | 'online' = 'online') {
    this.mediaUrl = mediaUrl;
    this.mediaName = mediaName;
    this.mediaSourceType = sourceType;
    this.lastController = { senderId: this.userId, senderName: this.userName };
    this.callbacks.onLastController(this.lastController);
    this.callbacks.onSyncCommand({ isPlaying: false, currentTime: 0, playbackRate: 1, senderId: this.userId, senderName: this.userName });
    this.notifyRoomUpdate();
    this.broadcast({
      type: 'mediaChange',
      data: { mediaUrl, mediaName, mediaSourceType: sourceType, hostQuality: this.hostQuality, isPlaying: false, currentTime: 0, senderId: this.userId, senderName: this.userName },
    });
  }

  sendQualityChange(quality: string, isAuto: boolean) {
    this.hostQuality = quality;
    this.notifyRoomUpdate();
    this.broadcast({ type: 'qualityChange', data: { quality, isAuto, senderId: this.userId, senderName: this.userName } });
  }

  async broadcastFingerprint(filePath: string): Promise<FileFingerprint | null> {
    const fp = await FileFingerprinter.fingerprint(filePath);
    if (fp) {
      this.broadcast({ type: 'fingerprint:request', fingerprint: fp });
    }
    return fp;
  }

  async respondFingerprint(fingerprint: FileFingerprint, matchedPath: string) {
    this.broadcast({ type: 'fingerprint:result', fingerprint, matched: true, localPath: matchedPath, from: this.userId });
  }

  getMediaSourceType() { return this.mediaSourceType; }
  getHostQuality() { return this.hostQuality; }
  setHostQuality(q: string) { this.hostQuality = q; }

  sendChat(message: string) {
    const msg: ChatMsg = { senderId: this.userId, senderName: this.userName, message };
    this.callbacks.onChatMessage(msg);
    this.broadcast({ type: 'chat', data: msg });
  }

  sendLyricData(lyricLines: any[]) {
    const data = { lyricLines, senderId: this.userId, senderName: this.userName };
    this.callbacks.onLyricUpdate?.(data);
    this.broadcast({ type: 'lyricUpdate', data });
  }

  sendCoverData(coverArtUrl: string, source: string) {
    const data = { coverArtUrl, source, senderId: this.userId, senderName: this.userName };
    this.callbacks.onCoverUpdate?.(data);
    this.broadcast({ type: 'coverUpdate', data });
  }

  sendSubtitleData(subtitleTracks: any[]) {
    const data = { subtitleTracks, senderId: this.userId, senderName: this.userName };
    this.callbacks.onSubtitleUpdate?.(data);
    this.broadcast({ type: 'subtitleUpdate', data });
  }

  registerStreamFile(filePath: string, fileName: string, fileSize: number) {
    if (!this.ws || !this.isHost) return;
    this.ws.send(JSON.stringify({ type: 'file:register', filePath, fileName, fileSize }));
  }

  requestFileChunk(offset: number, length: number) {
    if (!this.ws) return;
    this.ws.send(JSON.stringify({ type: 'file:read', offset, length }));
  }

  getStreamUrl(): string {
    return `http://${this.remoteHost}:${this.remotePort}/stream/${this.roomId}`;
  }

  getState() { return this.state; }
  getRoomId() { return this.roomId; }
  getIsHost() { return this.isHost; }
  getUserName() { return this.userName; }
  getLastController() { return this.lastController; }
  getMemberCount() { return this.memberMap.size; }
  getClockSync() { return this.clockSync; }

  getMembers(): MemberInfo[] {
    return Array.from(this.memberMap.values());
  }

  broadcast(data: any) {
    if (!this.ws || this.state !== 'connected') return;
    try { this.ws.send(JSON.stringify({ type: 'room:broadcast', payload: data })); } catch {}
  }

  private setState(s: P2PState) { this.state = s; this.callbacks.onStateChange(s); }

  private startHeartbeat() {
    this.stopHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ type: 'hb', ts: Date.now() }));
      }
    }, 15000);
  }

  private stopHeartbeat() {
    if (this.heartbeatTimer) { clearInterval(this.heartbeatTimer); this.heartbeatTimer = null; }
  }

  private scheduleReconnect() {
    if (this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(async () => {
      this.reconnectTimer = null;
      this.reconnectDelay = Math.min(this.reconnectDelay * 2, this.maxReconnectDelay);
      if (this.isHost) await this.connectAndCreate();
      else await this.connectAndJoin();
    }, this.reconnectDelay);
  }

  private disconnect() {
    this.stopHeartbeat();
    this.clearReconnect();
    if (this.ws) { try { this.ws.close(); } catch {} this.ws = null; }
  }

  private clearReconnect() { if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; } }
  private clearJoinTimer() { if (this.joinTimer) { clearTimeout(this.joinTimer); this.joinTimer = null; } }

  private clearAllTimers() {
    this.stopHeartbeat();
    this.clearReconnect();
    this.clearJoinTimer();
  }

  private notifyRoomUpdate() {
    this.callbacks.onRoomUpdate({
      roomId: this.roomId,
      members: this.getMembers(),
      mediaUrl: this.mediaUrl,
      mediaName: this.mediaName,
      mediaSourceType: this.mediaSourceType,
      hostQuality: this.hostQuality,
    });
  }
}

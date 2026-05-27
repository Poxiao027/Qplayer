const ICE_SERVERS = [{ urls: 'stun:stun.l.google.com:19302' }];

export type VoiceState = 'idle' | 'connecting' | 'connected' | 'error';

export interface VoicePeer {
  id: string;
  name: string;
  stream: MediaStream | null;
  state: VoiceState;
}

export interface VoiceCallbacks {
  onStateChange: (state: VoiceState) => void;
  onPeerAdd: (peer: VoicePeer) => void;
  onPeerRemove: (peerId: string) => void;
  onPeerState: (peerId: string, state: VoiceState) => void;
  onLocalStream: (stream: MediaStream) => void;
  onError: (error: string) => void;
}

export class VoiceService {
  private localStream: MediaStream | null = null;
  private peers = new Map<string, { pc: RTCPeerConnection; info: { id: string; name: string } }>();
  private callbacks: VoiceCallbacks;
  private active = false;
  private sendSignal: ((msg: any) => void) | null = null;

  constructor(callbacks: VoiceCallbacks) {
    this.callbacks = callbacks;
  }

  setSignalSender(sender: (msg: any) => void) {
    this.sendSignal = sender;
  }

  async start(): Promise<void> {
    if (this.active) return;
    try {
      this.localStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      this.active = true;
      this.callbacks.onLocalStream(this.localStream);
      this.callbacks.onStateChange('connecting');
    } catch (e: any) {
      this.callbacks.onError(`麦克风访问失败: ${e.message}`);
      this.callbacks.onStateChange('error');
    }
  }

  stop() {
    this.active = false;
    if (this.localStream) {
      this.localStream.getTracks().forEach(t => t.stop());
      this.localStream = null;
    }
    for (const [id, { pc }] of this.peers) {
      pc.close();
      this.peers.delete(id);
      this.callbacks.onPeerRemove(id);
    }
    this.callbacks.onStateChange('idle');
  }

  async handlePeerJoin(peerId: string, peerName: string) {
    if (!this.active || !this.localStream || this.peers.has(peerId)) return;

    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    this.peers.set(peerId, { pc, info: { id: peerId, name: peerName } });

    this.localStream.getTracks().forEach(track => {
      if (this.localStream) pc.addTrack(track, this.localStream);
    });

    pc.onicecandidate = (e) => {
      if (e.candidate && this.sendSignal) {
        this.sendSignal({ type: 'voice:ice', candidate: e.candidate, target: peerId });
      }
    };

    pc.ontrack = (e) => {
      const stream = e.streams[0];
      this.callbacks.onPeerAdd({ id: peerId, name: peerName, stream, state: 'connected' });
      this.callbacks.onPeerState(peerId, 'connected');
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
        this.callbacks.onPeerState(peerId, 'error');
      }
    };

    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      if (this.sendSignal) {
        this.sendSignal({ type: 'voice:offer', sdp: pc.localDescription, target: peerId });
      }
      this.callbacks.onPeerState(peerId, 'connecting');
    } catch (e: any) {
      this.callbacks.onPeerState(peerId, 'error');
      this.callbacks.onError(`连接失败: ${e.message}`);
    }
  }

  async handleSignal(msg: any) {
    if (!this.active) return;

    try {
      const fromId = msg.senderId || msg.from;

      if (msg.type === 'voice:offer') {
        await this.handleOffer(fromId, msg);
      } else if (msg.type === 'voice:answer') {
        await this.handleAnswer(fromId, msg);
      } else if (msg.type === 'voice:ice') {
        await this.handleIce(fromId, msg);
      } else if (msg.type === 'voice:start') {
        this.callbacks.onStateChange('connecting');
        if (fromId) {
          this.handlePeerJoin(fromId, msg.senderName || 'Guest');
        }
      } else if (msg.type === 'voice:stop') {
        for (const [id, { pc }] of this.peers) {
          pc.close();
          this.peers.delete(id);
          this.callbacks.onPeerRemove(id);
        }
      }
    } catch {}
  }

  private async handleOffer(fromId: string, msg: any) {
    if (!this.localStream || !msg.sdp) return;

    const existing = this.peers.get(fromId);
    const pc = existing?.pc || new RTCPeerConnection({ iceServers: ICE_SERVERS });
    const info = existing?.info || { id: fromId, name: msg.senderName || 'Guest' };

    if (!existing) {
      this.localStream.getTracks().forEach(track => {
        if (this.localStream) pc.addTrack(track, this.localStream);
      });

      pc.onicecandidate = (e) => {
        if (e.candidate && this.sendSignal) {
          this.sendSignal({ type: 'voice:ice', candidate: e.candidate, target: fromId });
        }
      };

      pc.ontrack = (e) => {
        const stream = e.streams[0];
        this.callbacks.onPeerAdd({ id: fromId, name: info.name, stream, state: 'connected' });
        this.callbacks.onPeerState(fromId, 'connected');
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
          this.callbacks.onPeerState(fromId, 'error');
        }
      };

      this.peers.set(fromId, { pc, info });
    }

    await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    if (this.sendSignal) {
      this.sendSignal({ type: 'voice:answer', sdp: pc.localDescription, target: fromId });
    }
    this.callbacks.onPeerState(fromId, 'connecting');
  }

  private async handleAnswer(fromId: string, msg: any) {
    const entry = this.peers.get(fromId);
    if (!entry || !msg.sdp) return;
    await entry.pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
  }

  private async handleIce(fromId: string, msg: any) {
    const entry = this.peers.get(fromId);
    if (!entry || !msg.candidate) return;
    try {
      await entry.pc.addIceCandidate(new RTCIceCandidate(msg.candidate));
    } catch {}
  }
}

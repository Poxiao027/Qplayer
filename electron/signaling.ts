import * as net from 'net';
import * as http from 'http';
import * as fs from 'fs';
import * as crypto from 'crypto';

const WS_MAGIC = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

export interface SimpleWS {
  socket: net.Socket;
  send(data: string | Buffer): void;
  sendBinary(data: Buffer): void;
  close(): void;
}

export interface QRoom {
  members: Map<string, SimpleWS>;
  hostId: string;
}

export interface FileRegistration {
  filePath: string;
  fileSize: number;
  fileName: string;
}

const signalPeers = new Map<string, SimpleWS>();
const qRooms = new Map<string, QRoom>();
const qPeerRoom = new Map<string, string>();
const fileRegistrations = new Map<string, FileRegistration>();

function frameText(payload: string): Buffer {
  const buf = Buffer.from(payload, 'utf-8');
  const len = buf.length;
  if (len < 126) return Buffer.concat([Buffer.from([0x81, len]), buf]);
  if (len < 65536) {
    const ext = Buffer.alloc(4);
    ext[0] = 0x81; ext[1] = 126; ext.writeUInt16BE(len, 2);
    return Buffer.concat([ext, buf]);
  }
  const ext = Buffer.alloc(10);
  ext[0] = 0x81; ext[1] = 127; ext.writeBigUInt64BE(BigInt(len), 2);
  return Buffer.concat([ext, buf]);
}

function frameBinary(data: Buffer): Buffer {
  const len = data.length;
  if (len < 126) return Buffer.concat([Buffer.from([0x82, len]), data]);
  if (len < 65536) {
    const ext = Buffer.alloc(4);
    ext[0] = 0x82; ext[1] = 126; ext.writeUInt16BE(len, 2);
    return Buffer.concat([ext, data]);
  }
  const ext = Buffer.alloc(10);
  ext[0] = 0x82; ext[1] = 127; ext.writeBigUInt64BE(BigInt(len), 2);
  return Buffer.concat([ext, data]);
}

function frameClose(code = 1000): Buffer {
  const body = Buffer.alloc(2);
  body.writeUInt16BE(code, 0);
  return Buffer.concat([Buffer.from([0x88, 2]), body]);
}

function performHandshake(socket: net.Socket, key: string): boolean {
  const accept = crypto.createHash('sha1').update(key + WS_MAGIC).digest('base64');
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\nConnection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
  );
  return true;
}

function makeWS(socket: net.Socket): SimpleWS {
  return {
    socket,
    send(data: string | Buffer) {
      if (socket.writable) {
        socket.write(typeof data === 'string' ? frameText(data) : frameBinary(data));
      }
    },
    sendBinary(data: Buffer) {
      if (socket.writable) socket.write(frameBinary(data));
    },
    close() {
      if (socket.writable) { try { socket.write(frameClose()); } catch {} }
      socket.destroy();
    },
  };
}

function processQMessage(
  ws: SimpleWS, msg: any,
  getPid: () => string, setPid: (v: string) => void,
  getRoom: () => string, setRoom: (v: string) => void
) {
  switch (msg.type) {
    case 'room:create': {
      const roomId = msg.roomId;
      if (!roomId) { ws.send(JSON.stringify({ type: 'error', message: 'No roomId' })); return; }
      if (qRooms.has(roomId)) { ws.send(JSON.stringify({ type: 'error', message: 'Room exists' })); return; }
      const room: QRoom = { members: new Map(), hostId: msg.userId || 'host' };
      setPid(msg.userId || 'host');
      setRoom(roomId);
      room.members.set(getPid(), ws);
      qRooms.set(roomId, room);
      qPeerRoom.set(getPid(), roomId);
      ws.send(JSON.stringify({ type: 'room:created', roomId }));
      break;
    }
    case 'room:join': {
      const roomId = msg.roomId;
      const userId = msg.userId || `guest_${Date.now().toString(36)}`;
      if (!roomId || !qRooms.has(roomId)) { ws.send(JSON.stringify({ type: 'error', message: 'Room not found' })); return; }
      const room = qRooms.get(roomId)!;
      setPid(userId);
      setRoom(roomId);
      room.members.set(userId, ws);
      qPeerRoom.set(userId, roomId);
      const memberList: { id: string; name: string }[] = [];
      for (const [id] of room.members) memberList.push({ id, name: id === room.hostId ? '房主' : '成员' });
      ws.send(JSON.stringify({ type: 'room:joined', roomId, members: memberList, hostId: room.hostId }));
      for (const [id, m] of room.members) {
        if (id !== userId) m.send(JSON.stringify({ type: 'room:memberJoin', memberId: userId }));
      }
      const reg = fileRegistrations.get(roomId);
      if (reg) {
        ws.send(JSON.stringify({ type: 'room:mediaChange', mediaUrl: `stream://${roomId}`, mediaName: reg.fileName, mediaSourceType: 'local' }));
      }
      break;
    }
    case 'room:leave': {
      const rid = getRoom();
      if (rid && qRooms.has(rid)) {
        const room = qRooms.get(rid)!;
        room.members.delete(getPid());
        for (const [, m] of room.members) m.send(JSON.stringify({ type: 'room:memberLeave', memberId: getPid() }));
        if (room.members.size === 0) { fileRegistrations.delete(rid); qRooms.delete(rid); }
      }
      setRoom('');
      ws.close();
      break;
    }
    case 'room:broadcast': {
      const rid = getRoom();
      if (rid && qRooms.has(rid)) {
        const room = qRooms.get(rid)!;
        for (const [id, m] of room.members) {
          if (id !== getPid()) m.send(JSON.stringify({ ...msg.payload, from: getPid() }));
        }
      }
      break;
    }
    case 'file:register': {
      const rid = getRoom();
      if (rid && qRooms.has(rid)) {
        const room = qRooms.get(rid)!;
        if (getPid() !== room.hostId) return;
        fileRegistrations.set(rid, { filePath: msg.filePath, fileSize: msg.fileSize, fileName: msg.fileName });
        for (const [id, m] of room.members) {
          if (id !== getPid()) {
            m.send(JSON.stringify({ type: 'room:mediaChange', mediaUrl: `stream://${rid}`, mediaName: msg.fileName, mediaSourceType: 'local' }));
          }
        }
      }
      break;
    }
    case 'file:read': {
      const rid = getRoom();
      const reg = rid ? fileRegistrations.get(rid) : undefined;
      if (!reg) { ws.send(JSON.stringify({ type: 'error', message: 'No file registered' })); return; }
      try {
        const fd = fs.openSync(reg.filePath, 'r');
        const buf = Buffer.alloc(msg.length);
        fs.readSync(fd, buf, 0, msg.length, msg.offset);
        fs.closeSync(fd);
        const bytes = Array.from(new Uint8Array(buf));
        ws.send(JSON.stringify({ type: 'file:chunk', offset: msg.offset, data: { type: 'Buffer', data: bytes } }));
      } catch {
        ws.send(JSON.stringify({ type: 'error', message: 'Read error' }));
      }
      break;
    }
  }
}

function handlePeerJS(socket: net.Socket, req: http.IncomingMessage) {
  const url = new URL(req.url || '/', 'http://localhost');
  const peerId = url.searchParams.get('id');
  const key = req.headers['sec-websocket-key'];
  if (!peerId || !key) { socket.write('HTTP/1.1 400\r\n\r\n'); socket.destroy(); return; }
  if (signalPeers.has(peerId)) {
    socket.write('HTTP/1.1 409\r\nContent-Type: application/json\r\n\r\n' +
      JSON.stringify({ type: 'ERROR', payload: { msg: 'ID taken' } }));
    socket.destroy(); return;
  }
  performHandshake(socket, key);
  const ws = makeWS(socket);
  ws.send(JSON.stringify({ type: 'OPEN' }));
  signalPeers.set(peerId, ws);

  let frag = Buffer.alloc(0);
  socket.on('data', (data: Buffer) => {
    frag = Buffer.concat([frag, data]);
    while (frag.length >= 2) {
      const opcode = frag[0] & 0x0f;
      const masked = (frag[1] & 0x80) !== 0;
      let plen = frag[1] & 0x7f;
      let off = 2;
      if (plen === 126) { if (frag.length < 4) return; plen = frag.readUInt16BE(2); off = 4; }
      else if (plen === 127) { if (frag.length < 10) return; plen = Number(frag.readBigUInt64BE(2)); off = 10; }
      const total = off + (masked ? 4 : 0) + plen;
      if (frag.length < total) return;
      if (opcode === 0x8) { ws.close(); return; }
      if (opcode === 0x9) {
        const pong = Buffer.alloc(total); frag.copy(pong, 0, 0, total);
        pong[0] = 0x8a; socket.write(pong);
        frag = frag.subarray(total); continue;
      }
      if ((frag[0] & 0x80) !== 0 && (opcode === 0x1 || opcode === 0x2)) {
        let payload: Buffer;
        if (masked) {
          const mk = frag.subarray(off, off + 4); const ps = off + 4;
          payload = Buffer.alloc(plen);
          for (let i = 0; i < plen; i++) payload[i] = frag[ps + i] ^ mk[i % 4];
        } else { payload = Buffer.from(frag.subarray(off, off + plen)); }
        try {
          const msg = JSON.parse(payload.toString());
          const dstId = msg.dst || '';
          if (dstId && signalPeers.has(dstId)) {
            signalPeers.get(dstId)!.send(JSON.stringify({ ...msg, src: peerId }));
          } else if (msg.type === 'LEAVE') {
            signalPeers.delete(peerId);
          }
        } catch {}
      }
      frag = frag.subarray(total);
    }
  });
  socket.on('close', () => { signalPeers.delete(peerId); });
}

function handleQPlayer(socket: net.Socket, req: http.IncomingMessage) {
  const url = new URL(req.url || '/', 'http://localhost');
  const key = req.headers['sec-websocket-key'];
  if (!key) { socket.write('HTTP/1.1 400\r\n\r\n'); socket.destroy(); return; }
  performHandshake(socket, key);
  const ws = makeWS(socket);
  let peerId = '';
  let currentRoom = '';

  let frag = Buffer.alloc(0);
  socket.on('data', (data: Buffer) => {
    frag = Buffer.concat([frag, data]);
    while (frag.length >= 2) {
      const opcode = frag[0] & 0x0f;
      const masked = (frag[1] & 0x80) !== 0;
      let plen = frag[1] & 0x7f;
      let off = 2;
      if (plen === 126) { if (frag.length < 4) return; plen = frag.readUInt16BE(2); off = 4; }
      else if (plen === 127) { if (frag.length < 10) return; plen = Number(frag.readBigUInt64BE(2)); off = 10; }
      const total = off + (masked ? 4 : 0) + plen;
      if (frag.length < total) return;
      if (opcode === 0x8) { socket.destroy(); return; }
      if (opcode === 0x9) {
        const pong = Buffer.alloc(total); frag.copy(pong, 0, 0, total);
        pong[0] = 0x8a; socket.write(pong);
        frag = frag.subarray(total); continue;
      }
      if ((frag[0] & 0x80) !== 0 && (opcode === 0x1 || opcode === 0x2)) {
        let payload: Buffer;
        if (masked) {
          const mk = frag.subarray(off, off + 4); const ps = off + 4;
          payload = Buffer.alloc(plen);
          for (let i = 0; i < plen; i++) payload[i] = frag[ps + i] ^ mk[i % 4];
        } else { payload = Buffer.from(frag.subarray(off, off + plen)); }
        try {
          const msg = JSON.parse(payload.toString());
          processQMessage(ws, msg, () => peerId, (v) => { peerId = v; }, () => currentRoom, (v) => { currentRoom = v; });
        } catch {}
      }
      frag = frag.subarray(total);
    }
  });

  socket.on('close', () => {
    if (currentRoom && qRooms.has(currentRoom)) {
      const room = qRooms.get(currentRoom)!;
      room.members.delete(peerId);
      if (peerId) qPeerRoom.delete(peerId);
      for (const [, m] of room.members) {
        m.send(JSON.stringify({ type: 'room:memberLeave', memberId: peerId }));
      }
      if (room.members.size === 0) {
        fileRegistrations.delete(currentRoom);
        qRooms.delete(currentRoom);
      }
    }
  });
}

export function createSignalingServer(): Promise<{ server: http.Server; port: number }> {
  return new Promise((resolve, reject) => {
    const server = http.createServer((_req, res) => {
      const url = new URL(_req.url || '/', 'http://localhost');
      if (url.pathname.startsWith('/stream/')) {
        const roomId = url.pathname.split('/')[2];
        const reg = roomId ? fileRegistrations.get(roomId) : undefined;
        if (!reg) { res.writeHead(404); res.end('Not found'); return; }
        try {
          const stat = fs.statSync(reg.filePath);
          const range = _req.headers.range;
          if (range) {
            const parts = range.replace(/bytes=/, '').split('-');
            const start = parseInt(parts[0], 10);
            const end = parts[1] ? parseInt(parts[1], 10) : Math.min(start + 2 * 1024 * 1024, stat.size - 1);
            const chunkSize = end - start + 1;
            res.writeHead(206, {
              'Content-Range': `bytes ${start}-${end}/${stat.size}`,
              'Accept-Ranges': 'bytes',
              'Content-Length': chunkSize,
              'Content-Type': 'video/mp4',
            });
            const stream = fs.createReadStream(reg.filePath, { start, end });
            stream.pipe(res);
          } else {
            res.writeHead(200, { 'Content-Length': stat.size, 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes' });
            fs.createReadStream(reg.filePath).pipe(res);
          }
        } catch { res.writeHead(500); res.end('Error'); }
        return;
      }
      res.writeHead(200);
      res.end('QPlayer OK');
    });

    server.on('upgrade', (req, socket, _head) => {
      const pathname = req.url?.split('?')[0] || '/';
      if (pathname.startsWith('/peerjs')) {
        handlePeerJS(socket as net.Socket, req);
      } else if (pathname.startsWith('/qplayer')) {
        handleQPlayer(socket as net.Socket, req);
      } else {
        socket.destroy();
      }
    });

    server.listen(0, '0.0.0.0', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        resolve({ server, port: addr.port });
      } else {
        reject(new Error('Failed to get signaling port'));
      }
    });

    server.on('error', reject);
  });
}

export function getSignalStats() {
  return { qRooms: qRooms.size, signalPeers: signalPeers.size, fileRegistrations: fileRegistrations.size };
}

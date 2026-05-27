const http = require('http');
const net = require('net');
const fs = require('fs');
const crypto = require('crypto');

const WS_MAGIC = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

const qRooms = new Map();
const qPeerRoom = new Map();
const fileRegistrations = new Map();

const PORT = parseInt(process.env.PORT || '9450', 10);

function frameText(payload) {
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

function frameClose(code = 1000) {
  const body = Buffer.alloc(2);
  body.writeUInt16BE(code, 0);
  return Buffer.concat([Buffer.from([0x88, 2]), body]);
}

function performHandshake(socket, key) {
  const accept = crypto.createHash('sha1').update(key + WS_MAGIC).digest('base64');
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\nConnection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
  );
}

function makeWS(socket) {
  return {
    socket,
    send(data) { if (socket.writable) socket.write(typeof data === 'string' ? frameText(data) : data); },
    close() { try { socket.write(frameClose()); } catch {} socket.destroy(); },
  };
}

function processQMessage(ws, msg, getPid, setPid, getRoom, setRoom) {
  switch (msg.type) {
    case 'room:create': {
      const roomId = msg.roomId;
      if (!roomId) { ws.send(JSON.stringify({ type: 'error', message: 'No roomId' })); return; }
      if (qRooms.has(roomId)) { ws.send(JSON.stringify({ type: 'error', message: 'Room exists' })); return; }
      const room = { members: new Map(), hostId: msg.userId || 'host' };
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
      const room = qRooms.get(roomId);
      setPid(userId);
      setRoom(roomId);
      room.members.set(userId, ws);
      qPeerRoom.set(userId, roomId);
      const memberList = [];
      for (const [id] of room.members) memberList.push({ id, name: id === room.hostId ? 'Host' : 'Member' });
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
        const room = qRooms.get(rid);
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
        const room = qRooms.get(rid);
        for (const [id, m] of room.members) {
          if (id !== getPid()) m.send(JSON.stringify({ ...msg.payload, from: getPid() }));
        }
      }
      break;
    }
    case 'file:register': {
      const rid = getRoom();
      if (rid && qRooms.has(rid)) {
        const room = qRooms.get(rid);
        if (getPid() !== room.hostId) return;
        fileRegistrations.set(rid, { filePath: msg.filePath, fileSize: msg.fileSize, fileName: msg.fileName });
        for (const [id, m] of room.members) {
          if (id !== getPid()) m.send(JSON.stringify({ type: 'room:mediaChange', mediaUrl: `stream://${rid}`, mediaName: msg.fileName, mediaSourceType: 'local' }));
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
    case 'fingerprint:request': {
      const rid = getRoom();
      if (rid && qRooms.has(rid)) {
        const room = qRooms.get(rid);
        for (const [id, m] of room.members) {
          if (id !== getPid()) m.send(JSON.stringify({ type: 'fingerprint:request', from: getPid() }));
        }
      }
      break;
    }
    case 'fingerprint:response': {
      const rid = getRoom();
      if (rid && qRooms.has(rid)) {
        const room = qRooms.get(rid);
        const targetId = msg.targetId || room.hostId;
        const target = room.members.get(targetId);
        if (target) {
          target.send(JSON.stringify({ type: 'fingerprint:result', fingerprint: msg.fingerprint, from: getPid() }));
        }
      }
      break;
    }
  }
}

function handleQPlayer(socket, req) {
  const key = req.headers['sec-websocket-key'];
  if (!key) { socket.write('HTTP/1.1 400\r\n\r\n'); socket.destroy(); return; }
  performHandshake(socket, key);
  const ws = makeWS(socket);
  let peerId = '';
  let currentRoom = '';

  let frag = Buffer.alloc(0);
  socket.on('data', (data) => {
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
        let payload;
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
      const room = qRooms.get(currentRoom);
      room.members.delete(peerId);
      if (peerId) qPeerRoom.delete(peerId);
      for (const [, m] of room.members) m.send(JSON.stringify({ type: 'room:memberLeave', memberId: peerId }));
      if (room.members.size === 0) { fileRegistrations.delete(currentRoom); qRooms.delete(currentRoom); }
    }
  });
}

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
        res.writeHead(206, {
          'Content-Range': `bytes ${start}-${end}/${stat.size}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': end - start + 1,
          'Content-Type': 'video/mp4',
        });
        fs.createReadStream(reg.filePath, { start, end }).pipe(res);
      } else {
        res.writeHead(200, { 'Content-Length': stat.size, 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes' });
        fs.createReadStream(reg.filePath).pipe(res);
      }
    } catch { res.writeHead(500); res.end('Error'); }
    return;
  }
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ status: 'ok', rooms: qRooms.size, peers: 0 }));
});

server.on('upgrade', (req, socket) => {
  const pathname = req.url?.split('?')[0] || '/';
  if (pathname.startsWith('/qplayer')) {
    handleQPlayer(socket, req);
  } else {
    socket.destroy();
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[QServer] Signaling server on port ${PORT}`);
});

process.on('SIGINT', () => { server.close(); process.exit(); });
process.on('SIGTERM', () => { server.close(); process.exit(); });

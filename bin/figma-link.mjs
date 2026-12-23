// Local, one-to-one text relay. No file access or remote command dispatch.
import { createHash, randomBytes } from 'node:crypto';
const limit = 32 * 1024 * 1024;
function frame(data, op = 1) {
  const n = data.length, head = Buffer.alloc(n < 126 ? 2 : n <= 65535 ? 4 : 10);
  head[0] = 128 | op;
  head[1] = head.length === 2 ? n : head.length === 4 ? 126 : 127;
  if (head.length === 4) head.writeUInt16BE(n, 2);
  if (head.length === 10) head.writeBigUInt64BE(BigInt(n), 2);
  return Buffer.concat([head, data]);
}

function receive(socket, initial, deliver) {
  let buf = Buffer.alloc(4096), used = 0, chunks = [], size = 0;
  function read(data) {
    if (used + data.length > limit + 65536) return socket.destroy();
    if (used + data.length > buf.length) {
      const next = Buffer.allocUnsafe(Math.max(used + data.length, buf.length * 2));
      buf.copy(next, 0, 0, used);
      buf = next;
    }
    data.copy(buf, used);
    used += data.length;
    while (used >= 2) {
      const fin = buf[0] & 128, op = buf[0] & 15, len = buf[1] & 127;
      if (buf[0] & 112 || !(buf[1] & 128) || (op >= 8 && (!fin || len > 125))) return socket.destroy();
      const offset = len < 126 ? 2 : len === 126 ? 4 : 10;
      if (used < offset) return;
      const n = offset === 2 ? len : offset === 4 ? buf.readUInt16BE(2) : Number(buf.readBigUInt64BE(2));
      if (n > limit || size + n > limit) return socket.destroy();
      const end = offset + 4 + n;
      if (used < end) return;
      const payload = Buffer.allocUnsafe(n);
      for (let i = 0; i < n; i++) payload[i] = buf[offset + 4 + i] ^ buf[offset + (i % 4)];
      buf.copyWithin(0, end, used);
      used -= end;
      if (op === 8) return socket.end(frame(Buffer.alloc(0), 8));
      if (op === 9) { socket.write(frame(payload, 10)); continue; }
      if (op === 10) continue;
      if (op !== (chunks.length ? 0 : 1) || chunks.length >= 4096) return socket.destroy();
      chunks.push(payload);
      size += n;
      if (fin) {
        deliver(Buffer.concat(chunks));
        chunks = [];
        size = 0;
      }
    }
  }
  socket.on('data', read);
  read(initial);
}

export function attachFigmaLink(server, project) {
  const sessions = new Map();
  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => socket.destroy());
    const [, role, key, bound] = /^\/__fs\/link\/(host|plugin)\/([a-f0-9]{48})(\/bound)?$/.exec(req.url) || [];
    const session = sessions.get(key);
    const ws = req.headers['sec-websocket-key'];
    if ((bound && role !== 'host') || !session || session[role] || !ws || req.headers.upgrade?.toLowerCase() !== 'websocket' ||
        !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(socket.remoteAddress) ||
        !/^(localhost|127\.0\.0\.1):\d+$/.test(req.headers.host) ||
        (role === 'host' && req.headers.origin && req.headers.origin !== 'http://' + req.headers.host)) return socket.destroy();
    const accept = createHash('sha1').update(ws + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
    session[role] = socket;
    const peer = role === 'host' ? 'plugin' : 'host';
    // A host socket can outlive a plugin. Bind buffered host writes to
    // the specific plugin that was connected when the transfer began.
    if (role === 'host') session.bound = !!bound;
    else session.channel = randomBytes(8).toString('hex');
    const status = () => {
      const link = { type:'link', project, connected:!!(session.host && session.plugin) };
      session.plugin?.write(frame(Buffer.from(JSON.stringify(link))));
      if (link.connected && session.bound) link.channel = session.channel;
      session.host?.write(frame(Buffer.from(JSON.stringify(link))));
    };
    status();
    socket.on('end', () => socket.end());
    socket.once('close', () => {
      delete session[role];
      if (role === 'host') { sessions.delete(key); session.plugin?.destroy(); }
      else status();
    });
    receive(socket, head, bytes => {
      const other = session[peer];
      if (!other) return;
      if (bound) {
        if (bytes.toString('utf8',0,16) !== session.channel) return;
        bytes = bytes.subarray(16);
      }
      if (other.writableLength > limit) return socket.destroy();
      if (!other.write(frame(bytes)) && !socket.isPaused()) {
        socket.pause();
        const resume = () => {
          other.off('drain',resume);
          other.off('close',resume);
          socket.resume();
        };
        other.once('drain',resume);
        other.once('close',resume);
      }
    });
  });
  return (saved = {}) => {
    // Only the local host can reopen a pairing. Do not displace another tab.
    const resume = saved.project === project.id && typeof saved.key === 'string' &&
      /^[a-f0-9]{48}$/.test(saved.key) && !sessions.has(saved.key);
    const key = resume ? saved.key : randomBytes(24).toString('hex');
    const pending = {};
    sessions.set(key, pending);
    setTimeout(() => { if (sessions.get(key) === pending && !pending.host) { sessions.delete(key); pending.plugin?.destroy(); } }, 60000).unref();
    return { key, project, resumed: !!resume };
  };
}

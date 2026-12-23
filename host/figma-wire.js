// Both ends use this transfer envelope. Keep small packets readable by the
// original plugin. Large packets travel in ordered chunks with backpressure.
export function transfer(socket, progress = () => {}, channel = '') {
  const limit = 128 * 1024 * 1024, step = 256 * 1024;
  let incoming, writing = Promise.resolve();
  let cancelled = false;
  function check() {
    if (cancelled || socket.readyState !== 1) throw Error('Connection lost. Send again after reconnecting.');
  }
  async function write(data) {
    check();
    const size = new Blob([data]).size;
    if (size > limit) throw Error('Over 128 MiB. Send fewer frames at a time.');
    const count = Math.ceil(data.length / step);
    for (let i = 0; i < count; i++) {
      const deadline = Date.now() + 30000;
      while (socket.bufferedAmount > 2 * step) {
        check();
        if (Date.now() >= deadline) throw Error('Transfer stalled. Try again with fewer frames.');
        await new Promise(r => setTimeout(r, 16));
      }
      check();
      socket.send(channel + (count === 1 ? data : JSON.stringify({type:'part',i,count,data:data.slice(i*step,(i+1)*step)})));
      if (count > 1) progress('Sending',i+1,count);
    }
  }
  return {
    cancel() {
      cancelled = true;
      incoming = null;
    },
    send(packet) {
      const result = writing.then(() => { check(); return write(JSON.stringify(packet)); });
      writing = result.catch(() => {});
      return result;
    },
    receive(raw) {
      let msg;
      try { msg = JSON.parse(raw); }
      catch { incoming = null; throw Error('Unreadable transfer. Please send again.'); }
      if (msg.type !== 'part') { incoming = null; return msg; }
      if (msg.i === 0) incoming = {parts:[],count:msg.count,size:0};
      if (!incoming || msg.i !== incoming.parts.length || msg.count !== incoming.count ||
          !Number.isInteger(msg.count) || msg.count < 1 || msg.count > limit/step ||
          typeof msg.data !== 'string' || msg.data.length > step || (incoming.size += new Blob([msg.data]).size) > limit) {
        incoming = null;
        throw Error('Incomplete transfer. Please send again.');
      }
      incoming.parts.push(msg.data);
      progress('Receiving',msg.i+1,msg.count);
      if (incoming.parts.length !== msg.count) return null;
      const parts = incoming.parts;
      incoming = null;
      return JSON.parse(parts.join(''));
    },
  };
}

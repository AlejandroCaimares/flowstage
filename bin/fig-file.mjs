// Read a .fig file (File → Save local copy in Figma) without Figma: a ZIP holding a Kiwi
// message, which carries its own schema, and the pictures the design uses.
import zlib from 'node:zlib';

const LIMIT = 1536*1024*1024;
const bad = () => Error('This .fig file is damaged or incomplete. In Figma, choose File → Save local copy and try again.');

function inflate(bytes,max=LIMIT) {
  // Newer files use Zstandard, older ones raw deflate.
  if(bytes.length>4 && bytes.readUInt32LE(0)===0xfd2fb528) {
    if(!zlib.zstdDecompressSync)throw Error('Reading this .fig file needs Node 22.15 or newer. Update Node and try again.');
    return zlib.zstdDecompressSync(bytes,{maxOutputLength:max});
  }
  return zlib.inflateRawSync(bytes,{maxOutputLength:max});
}

// Entries are read only when asked for, by name. Nothing is extracted to disk.
function unzip(file) {
  const entries=new Map();
  let end=file.length-22;
  while(end>=0 && end>file.length-65558 && file.readUInt32LE(end)!==0x06054b50)end--;
  if(end<0 || file.readUInt32LE(end)!==0x06054b50)throw bad();
  const count=file.readUInt16LE(end+10);
  let at=file.readUInt32LE(end+16);
  for(let i=0;i<count;i++) {
    if(file.readUInt32LE(at)!==0x02014b50)throw bad();
    const method=file.readUInt16LE(at+10), packed=file.readUInt32LE(at+20), size=file.readUInt32LE(at+24);
    const name=file.toString('utf8',at+46,at+46+file.readUInt16LE(at+28));
    const local=file.readUInt32LE(at+42);
    entries.set(name,{method,packed,size,local});
    at+=46+file.readUInt16LE(at+28)+file.readUInt16LE(at+30)+file.readUInt16LE(at+32);
  }
  return {
    names:()=>[...entries.keys()],
    read(name) {
      const e=entries.get(name);
      if(!e)return null;
      if(file.readUInt32LE(e.local)!==0x04034b50 || e.size>LIMIT)throw bad();
      const start=e.local+30+file.readUInt16LE(e.local+26)+file.readUInt16LE(e.local+28);
      const bytes=file.subarray(start,start+e.packed);
      if(bytes.length!==e.packed)throw bad();
      if(e.method===0)return bytes;
      if(e.method===8)return zlib.inflateRawSync(bytes,{maxOutputLength:Math.max(e.size,1)});
      throw bad();
    }
  };
}

class Reader {
  constructor(bytes) { this.b=bytes; this.i=0; this.word=new DataView(new ArrayBuffer(4)); }
  byte() {
    if(this.i>=this.b.length)throw bad();
    return this.b[this.i++];
  }
  uint() {
    let value=0, shift=0, byte;
    do { byte=this.byte(); value|=(byte&127)<<shift; shift+=7; } while(byte&128 && shift<35);
    return value>>>0;
  }
  int() { const v=this.uint(); return v&1?~(v>>>1):v>>>1; }
  big() {
    let value=0n, shift=0n, byte;
    do {
      byte=this.byte();
      if(shift===56n) { value|=BigInt(byte)<<shift; break; }
      value|=BigInt(byte&127)<<shift; shift+=7n;
    } while(byte&128);
    return value;
  }
  float() {
    const first=this.byte();
    if(first===0)return 0;
    if(this.i+3>this.b.length)throw bad();
    const bits=first|this.b[this.i]<<8|this.b[this.i+1]<<16|this.b[this.i+2]<<24;
    this.i+=3;
    this.word.setUint32(0,(bits<<23|bits>>>9)>>>0);
    return this.word.getFloat32(0);
  }
  string() {
    const end=this.b.indexOf(0,this.i);
    if(end<0)throw bad();
    const value=this.b.toString('utf8',this.i,end);
    this.i=end+1;
    return value;
  }
  bytes(n) {
    if(this.i+n>this.b.length)throw bad();
    return this.b.subarray(this.i,this.i+=n);
  }
}

const natives=[r=>!!r.byte(),r=>r.byte(),r=>r.int(),r=>r.uint(),r=>r.float(),r=>r.string(),
  r=>{const v=r.big();return v&1n?~(v>>1n):v>>1n;},r=>r.big()];

/** Decode one Kiwi message with the binary schema that travels beside it. */
export function decodeKiwi(schema,data,root='Message') {
  const s=new Reader(schema), defs=[];
  for(let n=s.uint();n>0;n--) {
    const def={name:s.string(),kind:s.byte(),fields:[]};
    for(let f=s.uint();f>0;f--)def.fields.push({name:s.string(),type:s.int(),array:!!(s.byte()&1),id:s.uint()});
    defs.push(def);
  }
  const read=defs.map(()=>null);
  const one=type=>{
    if(type<0) { if(!natives[~type])throw bad(); return natives[~type]; }
    if(!defs[type])throw bad();
    return r=>read[type](r);
  };
  defs.forEach((def,i)=>{
    if(def.kind===0) {
      const names=new Map(def.fields.map(f=>[f.id,f.name]));
      read[i]=r=>names.get(r.uint());
      return;
    }
    const fields=def.fields.map(f=>{
      const value=one(f.type);
      return {id:f.id,name:f.name,read:!f.array?value:f.type===-2?r=>r.bytes(r.uint()):r=>{
        const n=r.uint(), list=[];
        for(let k=0;k<n;k++)list.push(value(r));
        return list;
      }};
    });
    if(def.kind===1) {
      read[i]=r=>{
        const out={};
        for(const f of fields)out[f.name]=f.read(r);
        return out;
      };
      return;
    }
    const byId=new Map(fields.map(f=>[f.id,f]));
    read[i]=r=>{
      const out={};
      for(let id=r.uint();id;id=r.uint()) {
        const f=byId.get(id);
        if(!f)throw bad();
        out[f.name]=f.read(r);
      }
      return out;
    };
  });
  const at=defs.findIndex(d=>d.name===root);
  if(at<0)throw bad();
  return read[at](new Reader(data));
}

/** The file's name, its flat list of layers, shared geometry, and a reader for its pictures. */
export function readFig(file) {
  const zipped=file.length>4 && file.readUInt32LE(0)===0x04034b50;
  let zip=null, canvas=file, name='';
  try {
    if(zipped) {
      zip=unzip(file);
      canvas=zip.read('canvas.fig');
      try { name=String(JSON.parse(zip.read('meta.json').toString('utf8')).file_name || ''); } catch {}
    }
  } catch(e) { throw e.code?bad():e; }
  const kind=canvas?.toString('latin1',0,8);
  if(kind==='fig-jam.')throw Error('This is a FigJam board. Choose a .fig file saved from a Figma design file.');
  if(kind==='fig-deck')throw Error('This is a Figma Slides deck. Choose a .fig file saved from a Figma design file.');
  if(kind!=='fig-kiwi')throw Error('This isn’t a Figma design file. In Figma, choose File → Save local copy to get a .fig file.');
  const chunks=[];
  for(let at=12;at+4<=canvas.length;) {
    const size=canvas.readUInt32LE(at);
    if(at+4+size>canvas.length)throw bad();
    chunks.push(canvas.subarray(at+4,at+4+size));
    at+=4+size;
  }
  if(chunks.length<2)throw bad();
  let message;
  try { message=decodeKiwi(inflate(chunks[0]),inflate(chunks[1])); }
  catch(e) { throw e.code?bad():e; }
  return {name,nodes:message.nodeChanges || [],blobs:(message.blobs || []).map(b=>b.bytes),
    image:hash=>/^[a-f0-9]{40}$/.test(hash) && zip?zip.read('images/'+hash):null};
}

// Encode runs copied from the previous mesh and bytes that actually changed.
// A rolling hash finds matching blocks even when a tile grows or shrinks.
const block = 1024;
const factor = 31;
let leading = 1;
for (let i = 1; i < block; i++) leading = Math.imul(leading, factor);
function hash(bytes, at) {
  let n = 0;
  for (let i = at; i < at + block; i++) n = (Math.imul(n, factor) + bytes[i]) | 0;
  return n;
}
function word(v) {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, v, true);
  return b;
}
export function encodeMeshDelta(base, next) {
  const index = new Map(), parts = [word(next.length)];
  for (let i = 0; i + block <= base.length; i += block) index.set(hash(base,i), i);
  let i = 0, literal = 0, h = i + block <= next.length ? hash(next,i) : 0;
  function flush(end) {
    if (end > literal) parts.push(word(end-literal), next.subarray(literal,end));
  }
  while (i + block <= next.length) {
    const at = index.get(h);
    let n = 0;
    if (at !== undefined) {
      while (at+n < base.length && i+n < next.length && base[at+n] === next[i+n]) n++;
    }
    if (n >= block) {
      flush(i); parts.push(word(0x80000000+n),word(at));
      i += n; literal = i;
      if (i+block <= next.length) h = hash(next,i);
    } else {
      h = (Math.imul(h-Math.imul(next[i],leading),factor) + (next[i+block]||0)) | 0;
      i++;
    }
  }
  flush(next.length);
  return new Blob(parts);
}
export function applyMeshDelta(base, delta, limit) {
  const view=new DataView(delta.buffer,delta.byteOffset,delta.byteLength);
  let i=0, dst=0;
  function read(){const n=view.getUint32(i,true);i+=4;return n;}
  const size=read();
  if(!size || size>limit) throw Error('Invalid mesh size');
  const out=new Uint8Array(size);
  while(i<delta.length){
    const op=read(), n=op&0x7fffffff;
    if(!n || n>size-dst)throw Error('Invalid mesh edit');
    if(op>=0x80000000){
      const at=read();
      if(at+n>base.length)throw Error('Mesh base version changed');
      out.set(base.subarray(at,at+n),dst);
    }else{
      if(i+n>delta.length)throw Error('Incomplete mesh edit');
      out.set(delta.subarray(i,i+n),dst);i+=n;
    }
    dst+=n;
  }
  if(dst!==size)throw Error('Incomplete mesh edit');
  return out;
}

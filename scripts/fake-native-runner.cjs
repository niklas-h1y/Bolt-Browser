'use strict';
const chunks = [];
function u32(value) { const b = Buffer.alloc(4); b.writeUInt32LE(value); return b; }
process.stdout.write(Buffer.concat([Buffer.from('BOLT'), u32(0)]));
process.stdin.on('data', chunk => {
  chunks.push(chunk);
  const buffer = Buffer.concat(chunks);
  if (buffer.length < 4) return;
  let offset = 4;
  const count = buffer.readUInt32LE(0);
  for (let i = 0; i < count; i += 1) {
    if (buffer.length < offset + 4) return;
    const length = buffer.readUInt32LE(offset); offset += 4;
    if (buffer.length < offset + length) return;
    offset += length;
  }
  if (buffer.length < offset + 4) return;
  chunks.length = 0;
  process.stdout.write(Buffer.concat([
    u32(0),
    u32(6), Buffer.from('Hello '),
    u32(5), Buffer.from('world'),
    u32(0)
  ]));
});

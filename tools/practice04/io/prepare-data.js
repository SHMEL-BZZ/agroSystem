const fs = require('node:fs');
const path = require('node:path');
const target = path.join(__dirname, 'fixture.bin');
const size = Number(process.env.IO_MIB || 16) * 1024 * 1024;
const chunk = Buffer.alloc(1024 * 1024);
for (let i = 0; i < chunk.length; i += 1) chunk[i] = (i * 31 + 7) % 256;
const fd = fs.openSync(target, 'w');
for (let written = 0; written < size; written += chunk.length) {
  fs.writeSync(fd, chunk, 0, Math.min(chunk.length, size - written));
}
fs.closeSync(fd);
console.log(`Created ${target}: ${size} bytes`);

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { performance } = require('node:perf_hooks');
const file = path.join(__dirname, 'fixture.bin');
const outDir = path.resolve(__dirname, '../results');
fs.mkdirSync(outDir, { recursive: true });
if (!fs.existsSync(file)) throw new Error('Run: node tools/practice04/io/prepare-data.js');
const REPEATS = Number(process.env.REPEATS || 7);
const WARMUPS = 2;
const size = fs.statSync(file).size;
const hash = b => crypto.createHash('sha256').update(b).digest('hex');
const expectedHash = hash(fs.readFileSync(file));

function stats(xs) {
  const s = [...xs].sort((a,b)=>a-b), median=s[Math.floor(s.length/2)];
  return { min:s[0], median, max:s[s.length-1], spreadPct:(s[s.length-1]-s[0])/median*100 };
}
async function run(label, fn, concurrency) {
  for (let i=0;i<WARMUPS;i++) await fn();
  const times=[];
  for (let i=0;i<REPEATS;i++) {
    const t=performance.now(); const buffers=await fn(); times.push(performance.now()-t);
    for (const b of buffers) if (hash(b)!==expectedHash) throw new Error('SHA-256 mismatch');
  }
  const s=stats(times), operations=concurrency;
  const throughputMiBps=(size*operations/1024/1024)/(s.median/1000);
  return { variant:label, concurrency, ...s, throughputMiBps, sizeBytes:size, sha256:expectedHash };
}
(async()=>{
  const rows=[];
  for (const k of [1,2,4,8]) {
    rows.push(await run(`sync_sequential_${k}`, async()=>{
      const a=[]; for(let i=0;i<k;i++) a.push(fs.readFileSync(file)); return a;
    },k));
    rows.push(await run(`async_concurrent_${k}`, async()=>Promise.all(
      Array.from({length:k},()=>fs.promises.readFile(file))
    ),k));
  }
  const csv=['variant,concurrency,min_ms,median_ms,max_ms,spread_pct,throughput_mib_s,size_bytes,sha256',
    ...rows.map(r=>[r.variant,r.concurrency,r.min.toFixed(3),r.median.toFixed(3),r.max.toFixed(3),
      r.spreadPct.toFixed(2),r.throughputMiBps.toFixed(3),r.sizeBytes,r.sha256].join(','))].join('\n');
  fs.writeFileSync(path.join(outDir,'io-bound.csv'),csv);
  fs.writeFileSync(path.join(outDir,'io-bound.json'),JSON.stringify({
    node:process.version,platform:process.platform,cachePolicy:'warm OS filesystem cache',
    warmups:WARMUPS,repeats:REPEATS,rows
  },null,2));
  console.log(csv);
})().catch(e=>{console.error(e);process.exitCode=1;});

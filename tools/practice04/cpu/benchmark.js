const { Worker } = require('node:worker_threads');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const { performance } = require('node:perf_hooks');

const COUNT = Number(process.env.CPU_COUNT || 2_000_000);
const REPEATS = Number(process.env.REPEATS || 7);
const WARMUPS = 2;
const workerFile = path.join(__dirname, 'worker.js');
const outDir = path.resolve(__dirname, '../results');
fs.mkdirSync(outDir, { recursive: true });

function valueAt(i) {
  let x = (i * 48271 + 17) % 2147483647;
  x = (x * 16807 + 13) % 2147483647;
  return x;
}
function sequential() {
  let sum = 0;
  for (let i = 0; i < COUNT; i += 1) sum += valueAt(i);
  return sum;
}
function runWorker(start, end) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(workerFile, { workerData: { start, end } });
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', code => {
      if (code !== 0) reject(new Error(`Worker exited with code ${code}`));
    });
  });
}
async function parallel(p) {
  const jobs = [];
  for (let i = 0; i < p; i += 1) {
    const start = Math.floor(COUNT * i / p);
    const end = Math.floor(COUNT * (i + 1) / p);
    jobs.push(runWorker(start, end));
  }
  const sums = await Promise.all(jobs);
  return sums.reduce((a, b) => a + b, 0);
}
function stats(xs) {
  const sorted = [...xs].sort((a,b) => a-b);
  const median = sorted[Math.floor(sorted.length / 2)];
  return { min: sorted[0], median, max: sorted[sorted.length - 1],
    spreadPct: median ? (sorted[sorted.length - 1] - sorted[0]) / median * 100 : 0 };
}
async function measure(label, fn) {
  for (let i = 0; i < WARMUPS; i += 1) await fn();
  const times = [];
  let result;
  for (let i = 0; i < REPEATS; i += 1) {
    const t0 = performance.now();
    result = await fn();
    times.push(performance.now() - t0);
  }
  return { label, result, ...stats(times) };
}
(async () => {
  const seq = await measure('sequential', sequential);
  const rows = [{ ...seq, p: 1, speedup: 1, efficiency: 1 }];
  for (const p of [2, 4, 8].filter(x => x <= Math.max(2, os.availableParallelism?.() || os.cpus().length))) {
    const row = await measure(`worker_threads_${p}`, () => parallel(p));
    if (row.result !== seq.result) throw new Error(`Result mismatch for p=${p}`);
    const speedup = seq.median / row.median;
    rows.push({ ...row, p, speedup, efficiency: speedup / p });
  }
  const csv = ['variant,p,min_ms,median_ms,max_ms,spread_pct,speedup,efficiency,result',
    ...rows.map(r => [r.label,r.p,r.min.toFixed(3),r.median.toFixed(3),r.max.toFixed(3),
      r.spreadPct.toFixed(2),r.speedup.toFixed(3),r.efficiency.toFixed(3),r.result].join(','))].join('\n');
  fs.writeFileSync(path.join(outDir, 'cpu-bound.csv'), csv);
  fs.writeFileSync(path.join(outDir, 'cpu-bound.json'), JSON.stringify({
    node: process.version, platform: process.platform, arch: process.arch,
    logicalCpuCount: os.availableParallelism?.() || os.cpus().length,
    inputCount: COUNT, warmups: WARMUPS, repeats: REPEATS, rows
  }, null, 2));
  console.log(csv);
})().catch(err => { console.error(err); process.exitCode = 1; });

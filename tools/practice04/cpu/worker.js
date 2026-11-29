const { parentPort, workerData } = require('node:worker_threads');

function valueAt(i) {
  // Детерминированная целочисленная нагрузка; одинаковая для всех вариантов.
  let x = (i * 48271 + 17) % 2147483647;
  x = (x * 16807 + 13) % 2147483647;
  return x;
}

let sum = 0;
for (let i = workerData.start; i < workerData.end; i += 1) {
  sum += valueAt(i);
}
parentPort.postMessage(sum);

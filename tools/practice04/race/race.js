const fs = require('node:fs');
const path = require('node:path');

const ITERATIONS = Number(process.env.RACE_ITERATIONS || 100);
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function request(name, ms) {
  await delay(ms);
  return { name, value: name };
}

// Ошибочный вариант: любой завершившийся запрос записывает состояние.
async function brokenTrial() {
  let state = null;
  await Promise.all([
    request('A-old', 20).then(x => { state = x; }),
    request('B-new', 2).then(x => { state = x; })
  ]);
  return state?.name === 'A-old'; // старый ответ перезаписал более новый
}

// Исправленный вариант: поколение запроса защищает от устаревшего ответа.
async function guardedTrial() {
  let state = null;
  let generation = 0;
  const load = async (name, ms) => {
    const mine = ++generation;
    const value = await request(name, ms);
    if (mine === generation) state = value;
  };
  await Promise.all([load('A-old', 20), load('B-new', 2)]);
  return state?.name === 'B-new';
}

(async()=>{
  let broken=0, guarded=0;
  for(let i=0;i<ITERATIONS;i++) {
    if(await brokenTrial()) broken++;
    if(await guardedTrial()) guarded++;
  }
  const result = {
    scenario:'two overlapping loads; A is older and slower than B',
    iterations:ITERATIONS,
    broken:{staleOverwriteCount:broken, ratePct:broken/ITERATIONS*100},
    guarded:{newestResponsePreservedCount:guarded, ratePct:guarded/ITERATIONS*100},
    note:'This demonstrates an event-order race in one JS event loop, not a low-level data race between CPU threads.'
  };
  const out=path.resolve(__dirname,'../results');
  fs.mkdirSync(out,{recursive:true});
  fs.writeFileSync(path.join(out,'race.json'),JSON.stringify(result,null,2));
  console.log(JSON.stringify(result,null,2));
})().catch(e=>{console.error(e);process.exitCode=1;});

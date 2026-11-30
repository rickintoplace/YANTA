// ============================================================
// YANTA — talks to the nutrition worker
//
// One worker per session, started by the first recipe that shows its
// nutrients. Where workers are missing (old WebViews, tests) the same
// code runs on the main thread.
// ============================================================

let worker = null;
let seq = 0;
const pending = new Map();
let inThread = null;

function startWorker() {
  if (worker || typeof Worker === 'undefined') return worker;
  try {
    worker = new Worker(new URL('./nutrition.worker.js', import.meta.url), { type: 'module' });
  } catch {
    worker = null;
    return null;
  }
  worker.onmessage = (e) => {
    const { id, ok, result, error } = e.data || {};
    const p = pending.get(id);
    if (!p) return;
    pending.delete(id);
    if (ok) p.resolve(result);
    else p.reject(new Error(error || 'nutrition worker failed'));
  };
  worker.onerror = (e) => {
    // A worker that cannot even start: fall back for good.
    e.preventDefault?.();
    worker?.terminate();
    worker = false;
    for (const [, p] of pending) p.retry();
    pending.clear();
  };
  return worker;
}

async function runInThread(type, payload) {
  inThread ||= Promise.all([import('./food-data.js'), import('./nutrition-core.js')])
    .then(async ([fd, core]) => ({ food: await fd.loadFoodData(), core }));
  const { food, core } = await inThread;
  if (type === 'analyse') return core.analyseRecipeLines(food, payload.lines, payload.memory);
  return core.searchFoodTable(food, payload.query);
}

function request(type, payload) {
  const w = worker === false ? null : startWorker();
  if (!w) return runInThread(type, payload);
  return new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject, retry: () => runInThread(type, payload).then(resolve, reject) });
    w.postMessage({ id, type, ...payload });
  });
}

export function analyseRecipe(lines, memory = {}) {
  return request('analyse', { lines, memory });
}

export function searchFoods(query) {
  return request('search', { query });
}

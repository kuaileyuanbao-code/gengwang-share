"use strict";

function createSharedScores(apiRoot, render) {
  const storageKey = "gengwang-shared-score-v1";
  let saved;
  try { saved = JSON.parse(localStorage.getItem(storageKey)); } catch { /* Storage may be disabled. */ }
  const secret = /^[a-f0-9]{64}$/.test(saved?.secret || "") ? saved.secret : Array.from(
    crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, "0"),
  ).join("");
  let pending = saved?.secret === secret && saved.pending?.nickname ? saved.pending : null;
  let nickname = "";
  let publicName = false;
  let best = 0;
  let won = false;
  let timer;
  let writing = false;
  let reading = false;
  let latestWrite = 0;
  const world = { best: null, winners: null, pending: true };

  function save() {
    try { localStorage.setItem(storageKey, JSON.stringify({ secret, pending })); }
    catch { /* Scores can still sync for this session. */ }
  }

  async function request(path, body) {
    const response = await fetch(apiRoot + path, {
      ...(body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(7000),
    });
    if (!response.ok) throw new Error("成绩服务暂不可用");
    return response.json();
  }

  async function requestStats(path, body) {
    const result = await request(path, body);
    if (!Number.isSafeInteger(result.best) || !Number.isSafeInteger(result.winners)) {
      throw new Error("成绩服务返回异常");
    }
    return result;
  }

  function update(data) {
    Object.assign(world, data, { pending: false });
    render(world);
  }

  function schedule(delay) {
    if (!timer) timer = setTimeout(sync, delay);
  }

  async function sync() {
    clearTimeout(timer);
    timer = undefined;
    if (writing || !pending) return;
    writing = true;
    const sent = pending;
    let delay = 3000;
    try {
      const data = await requestStats("/score", { secret, ...sent });
      latestWrite += 1;
      if (pending === sent) pending = null;
      save();
      update(data);
    } catch {
      delay = 12000;
    } finally {
      writing = false;
      if (pending) schedule(delay);
    }
  }

  function queue() {
    pending = { nickname, best, won, publicName };
    save();
  }

  async function refresh() {
    if (pending) sync();
    if (reading) return;
    reading = true;
    const version = latestWrite;
    try {
      const data = await requestStats("/stats");
      if (version === latestWrite) update(data);
    } catch {
      if (version === latestWrite) update({ best: world.best, winners: world.winners });
    } finally {
      reading = false;
    }
  }

  save();
  render(world);
  return {
    setNickname(value, showOnRankings) {
      nickname = value;
      publicName = showOnRankings;
      best = Math.max(best, pending?.best || 0);
      won ||= pending?.won === true;
      queue();
    },
    record(score, reachedFinalTier, immediate) {
      if (!nickname || (score <= best && (!reachedFinalTier || won))) return;
      best = Math.max(best, score);
      won ||= reachedFinalTier;
      queue();
      if (immediate) sync();
      else schedule(3000);
    },
    sync,
    refresh,
    async loadRankings() {
      const { entries } = await request("/rankings");
      return entries;
    },
  };
}

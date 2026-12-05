"use strict";

const $ = (id) => document.getElementById(id);
const actors = gameAssets.filter(item => item.kind === "合成角色");
const skillRules = [
  { id: "14", every: 20, description: "点选删除" },
  { id: "16", every: 30, description: "重抽下一梗" },
  { id: "15", every: 50, description: "三秒无敌" },
];
const skillActors = skillRules.map(rule => gameAssets.find(item => item.id === rule.id));
const firstTime = 10000;
const stepTime = 1 / 120;
const highestDropTier = 5;
const shieldDuration = 3;
const landingGrace = .1;
const profileKey = "gengwang-playtest-profile-v1";
const initialTiers = [0, 0, 0, 0, 1, 0, 1, 0, 0, 1];
const board = $("board");
const ctx = board.getContext("2d", { alpha: false });
const boardStyle = getComputedStyle(board);
const boardColors = Object.fromEntries(
  ["surface", "tray-top", "trim", "line", "accent", "muted", "warning", "aim-line", "piece", "piece-line"]
    .map(name => [name, boardStyle.getPropertyValue("--" + name).trim()]),
);
const unlock = $("unlock");
const result = $("result");
const restartCheck = $("restart-check");
const rankings = $("rankings");
const firstAudio = $("first-audio");
const shortAudio = $("short-audio");
const landingAudio = $("landing-audio");
const community = $("community-scores");
const sprites = gameAssets.map(item => {
  const sprite = new Image();
  sprite.src = item.image.path;
  return sprite;
});
let profile = loadProfile();
let run;
let unlockTimer;
let eventTimer;
let currentUnlock;
let activePointer = null;
let previousFrame = 0;
let accumulator = 0;
const shareApi = community.dataset.shareApi;
const scoreService = shareApi
  ? createSharedScores(shareApi, renderWorldScores)
  : createTapScores(community.dataset, renderWorldScores);

function cleanNickname(value) {
  return typeof value === "string" ? value.trim().slice(0, 16) : "";
}

function renderWorldScores({ best, winners, pending }) {
  $("world-best").textContent = best === null ? "—" : best.toLocaleString("zh-CN");
  $("world-winners").textContent = winners === null ? "—" : winners.toLocaleString("zh-CN") + " 人";
  const status = $("world-status");
  status.textContent = pending ? "正在连接全服战绩" : "暂时无法同步全服战绩";
  status.hidden = !pending && best !== null && winners !== null;
}

function loadProfile() {
  const empty = { badges: [], best: 0, muted: false, nickname: "", publicName: false };
  try {
    const saved = JSON.parse(localStorage.getItem(profileKey));
    if (!saved || typeof saved !== "object") return empty;
    return {
      badges: Array.isArray(saved.badges)
        ? [...new Set(saved.badges.filter(id => actors.some(item => item.id === id)))]
        : [],
      best: Number.isSafeInteger(saved.best) && saved.best >= 0 ? saved.best : 0,
      muted: saved.muted === true,
      nickname: cleanNickname(saved.nickname),
      publicName: saved.publicName === true,
    };
  } catch {
    return empty;
  }
}

function saveProfile() {
  try { localStorage.setItem(profileKey, JSON.stringify(profile)); }
  catch { /* A private window may limit storage. */ }
}

function createRun(status) {
  return {
    status,
    world: new MergeWorld(handleMerge),
    score: 0, merges: 0, highest: 0, aim: cabinet.width / 2,
    time: 0, lastMerge: -10, combo: 0, danger: 0, safeUntil: 0,
    current: 0, next: 0, readyAt: 0, bag: [], opening: initialTiers.slice(2),
    skillsSpent: skillRules.map(() => 0), particles: [], discoveries: [], seenThisRun: new Set(),
    pendingLandings: new Map(), firstLanding: null, firstLandingReady: null, deleteTarget: null,
    won: false, winNotice: false,
  };
}

function makeImage(item) {
  const img = document.createElement("img");
  img.src = item.image.path;
  img.alt = "";
  img.draggable = false;
  return img;
}

function buildPanels() {
  for (const [index, item] of skillActors.entries()) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "skill";
    const label = document.createElement("span");
    const title = document.createElement("strong");
    const description = document.createElement("small");
    title.textContent = item.title;
    label.append(title, description);
    button.append(makeImage(item), label);
    button.addEventListener("click", () => useSkill(index));
    $("skills").append(button);
  }
}

function skillRemaining(index) {
  return Math.floor(run.merges / skillRules[index].every) - run.skillsSpent[index];
}

function updateHud() {
  $("score").textContent = String(run.score);
  $("best").textContent = String(profile.best);
  $("merge-count").textContent = String(run.merges);
  $("next-image").src = actors[run.next].image.path;
  $("next-name").textContent = actors[run.next].title;
  $("restart").disabled = run.status === "idle";
  $("mute").textContent = profile.muted ? "声音 关" : "声音 开";
  $("mute").setAttribute("aria-pressed", String(profile.muted));
  const selecting = run.deleteTarget !== null;
  $("board-frame").classList.toggle("targeting", selecting);
  board.setAttribute("aria-label", selecting
    ? "点选要删除的物件。方向键切换，空格确认，Esc 取消。"
    : "合成台。拖动后松手投放，或使用方向键和空格");
  for (const [index, button] of Array.from($("skills").children).entries()) {
    const { every, description } = skillRules[index];
    const remaining = skillRemaining(index);
    const shieldActive = index === 2 && run.time < run.safeUntil;
    const ready = run.status === "active" && remaining > 0 && !shieldActive;
    button.classList.toggle("ready", ready);
    button.setAttribute("aria-disabled", String(!ready));
    if (index === 0) button.setAttribute("aria-pressed", String(selecting));
    const untilNext = every - run.merges % every;
    let status = "还差 " + untilNext + " 次合成";
    if (shieldActive) status = "无敌中 · 剩 " + remaining + " 次";
    else if (index === 0 && selecting) status = "再点取消 · 剩 " + remaining + " 次";
    else if (ready) status = description + " · 剩 " + remaining + " 次";
    button.querySelector("small").textContent = status;
    button.setAttribute("aria-label", skillActors[index].title + "，" + status);
  }
}

function playAudio(player, clip) {
  player.pause();
  if (!clip?.path || profile.muted) return Promise.resolve(false);
  player.src = clip.path;
  player.volume = player === firstAudio ? .76 : player === landingAudio ? .54 : .64;
  return player.play().then(() => true, () => false);
}

function closeAudio() {
  firstAudio.pause();
  shortAudio.pause();
  landingAudio.pause();
}

function notify(message, length = 1350) {
  clearTimeout(eventTimer);
  $("event-card").textContent = message;
  $("event-card").hidden = false;
  eventTimer = setTimeout(() => { $("event-card").hidden = true; }, length);
}

function freshGame() {
  scoreService?.sync();
  if (result.open) result.close();
  if (restartCheck.open) restartCheck.close();
  closeAudio();
  clearTimeout(eventTimer);
  $("welcome").hidden = true;
  $("event-card").hidden = true;
  run = createRun("active");
  paintStatus("等你投梗");
  updateHud();
  board.focus({ preventScroll: true });
}

function nextTier() {
  if (run.opening.length) return run.opening.shift();
  if (!run.bag.length) {
    const top = Math.min(run.highest, highestDropTier);
    const bag = [];
    for (let tier = 0; tier <= top; tier += 1) {
      bag.push(tier, tier, tier);
    }
    for (let index = bag.length - 1; index > 0; index -= 1) {
      const other = Math.floor(Math.random() * (index + 1));
      [bag[index], bag[other]] = [bag[other], bag[index]];
    }
    run.bag = bag;
  }
  return run.bag.pop();
}

function aimAt(x) {
  const pad = itemRadii[run.current] + 2;
  run.aim = clamp(x, cabinet.left + pad, cabinet.right - pad);
}

function drop() {
  if (run.status !== "active" || paused() || run.deleteTarget || run.time < run.readyAt || run.firstLanding) return false;
  const tier = run.current;
  const launched = run.world.add(tier, run.aim, spawnHeight(tier), 0, 28);
  run.pendingLandings.set(launched, null);
  if (tier === 0 && !run.seenThisRun.has(tier)) run.firstLanding = launched;
  run.current = run.next;
  run.next = nextTier();
  run.readyAt = run.time + .43;
  aimAt(run.aim);
  updateHud();
  return true;
}

function spawnHeight(tier) {
  return Math.max(39, itemRadii[tier] + 3);
}

function discover(tier) {
  if (run.seenThisRun.has(tier)) return false;
  run.seenThisRun.add(tier);
  const item = actors[tier];
  if (!profile.badges.includes(item.id)) {
    profile.badges.push(item.id);
    saveProfile();
  }
  run.discoveries.push(tier);
  return true;
}

function handleMerge(body) {
  const tier = body.tier;
  const gain = (tier + 1) * (tier + 1) * 5;
  run.combo = run.time - run.lastMerge < 1.16 ? run.combo + 1 : 1;
  run.lastMerge = run.time;
  run.merges += 1;
  run.score += gain + (run.combo - 1) * 10;
  if (run.score > profile.best) {
    profile.best = run.score;
    saveProfile();
  }
  if (tier > run.highest) {
    run.highest = tier;
    run.bag.length = 0;
  }
  burst(body.x, body.y, boardColors.accent, 13);
  if (!discover(tier) && !run.discoveries.length) {
    const item = actors[tier];
    const clip = item.audio.bibi && run.combo > 1 ? item.audio.bibi : item.audio.repeat;
    playAudio(shortAudio, clip);
    notify(item.title + "  +" + (gain + (run.combo - 1) * 10) + (run.combo > 1 ? "  ·  " + run.combo + " 连梗" : ""));
  }
  if (tier === lastTier && !run.won) {
    run.won = true;
    run.winNotice = true;
  }
  scoreService?.record(run.score, run.won, tier === lastTier);
  updateHud();
}

function showUnlock(tier) {
  const item = actors[tier];
  currentUnlock = item;
  $("unlock-level").textContent = item.id + " / 13";
  $("unlock-title").textContent = item.title;
  $("unlock-caption").textContent = item.caption || "";
  const img = $("unlock-img");
  img.src = item.image.path;
  img.alt = item.title;
  img.className = tier === 10 ? "fly" : [2, 8, 12].includes(tier) ? "shake" : [3, 6].includes(tier) ? "spin" : "";
  const replay = $("unlock-play");
  replay.hidden = true;
  shortAudio.pause();
  unlock.showModal();
  $("skip-unlock").focus({ preventScroll: true });
  playAudio(firstAudio, item.audio.first).then(played => {
    if (unlock.open && currentUnlock === item) replay.hidden = played || profile.muted || !item.audio.first?.path;
  });
  unlockTimer = setTimeout(() => { if (unlock.open) unlock.close(); }, firstTime);
}

function showResult(win) {
  scoreService?.sync();
  $("result-label").textContent = win ? "最高阶已解锁" : "本局结束";
  $("result-title").textContent = win ? "超级大梗王！" : "梗堆满了";
  $("result-detail").textContent = win
    ? (profile.nickname ? profile.nickname + "，" : "") + "成年版奶蛙已入册！可以留在本局继续冲分。"
    : "本局 " + run.score + " 分 · 解锁到 " + actors[run.highest].title;
  result.querySelector("[data-close]").textContent = win ? "继续挑战" : "查看本局";
  result.showModal();
}

function useSkill(index) {
  if (run.status !== "active" || paused()) return;
  if (skillRemaining(index) <= 0) return;
  if (index === 0) {
    if (run.deleteTarget) {
      cancelDeletion();
      return;
    }
    if (!run.world.bodies.length) {
      notify("场上有梗时可以点选删除");
      return;
    }
    run.deleteTarget = run.world.bodies[0];
    paintStatus("点选要删除的物件");
    updateHud();
    board.focus({ preventScroll: true });
    return;
  }
  if (index === 1) {
    const excludeNext = run.next <= run.highest;
    const possibilities = run.highest + 1 - Number(excludeNext);
    if (possibilities === 0) {
      notify("解锁更多梗后可以重抽");
      return;
    }
    const draw = Math.floor(Math.random() * possibilities);
    run.next = excludeNext && draw >= run.next ? draw + 1 : draw;
    run.deleteTarget = null;
    finishSkill(index, "下一梗换成" + actors[run.next].title);
  } else if (run.time >= run.safeUntil) {
    run.deleteTarget = null;
    run.safeUntil = run.time + shieldDuration;
    run.danger = 0;
    burst(cabinet.width / 2, 167, boardColors.accent, 22);
    finishSkill(index, "开启三秒无敌");
  }
}

function cancelDeletion() {
  run.deleteTarget = null;
  paintStatus();
  updateHud();
}

function deleteWithEgg(target) {
  if (!target) return;
  run.deleteTarget = null;
  run.world.remove(target);
  if (target !== run.firstLanding) run.pendingLandings.delete(target);
  burst(target.x, target.y, boardColors["piece-line"], 24);
  finishSkill(0, "弹走了" + actors[target.tier].title);
}

function finishSkill(index, detail) {
  run.skillsSpent[index] += 1;
  playAudio(shortAudio, skillActors[index].audio.trigger);
  notify(skillActors[index].title + " · " + detail, 1800);
  paintStatus();
  updateHud();
}

function paintStatus(label) {
  const protection = clamp(run.safeUntil - run.time, 0, shieldDuration);
  const status = label ?? (protection > 0 ? "无敌 " + Math.ceil(protection) + " 秒" : "等你投梗");
  const element = $("board-state").lastElementChild;
  if (element.textContent !== status) element.textContent = status;
  const frame = $("board-frame");
  frame.classList.toggle("danger", run.danger > .06);
  frame.classList.toggle("shielded", protection > 0);
}

function paused() {
  return unlock.open || result.open || restartCheck.open || rankings.open;
}

function checkLandings() {
  for (const [body, readyAt] of run.pendingLandings) {
    if (!run.world.bodies.includes(body)) {
      run.pendingLandings.delete(body);
      if (body === run.firstLanding) run.firstLandingReady = run.time;
      continue;
    }
    if (readyAt === null) {
      if (body.touched) run.pendingLandings.set(body, run.time + landingGrace);
      continue;
    }
    if (run.time < readyAt) continue;
    playAudio(landingAudio, actors[0].audio.landing);
    run.pendingLandings.delete(body);
    if (body === run.firstLanding) run.firstLandingReady = run.time + .23;
  }
}

function simulate() {
  const wasShielded = run.time < run.safeUntil;
  run.time += stepTime;
  if (wasShielded && run.time >= run.safeUntil) updateHud();
  run.world.step(stepTime);
  for (const spark of run.particles) {
    spark.life -= stepTime;
    spark.x += spark.vx * stepTime;
    spark.y += spark.vy * stepTime;
    spark.vy += 205 * stepTime;
  }
  run.particles = run.particles.filter(particle => particle.life > 0);

  checkLandings();
  if (run.firstLandingReady !== null && run.time >= run.firstLandingReady) {
    run.firstLanding = null;
    run.firstLandingReady = null;
    discover(0);
    updateHud();
  }
  if (run.discoveries.length) {
    showUnlock(run.discoveries.shift());
    return;
  }
  if (run.winNotice) {
    run.winNotice = false;
    showResult(true);
    return;
  }
  const crossing = run.time >= run.safeUntil
    && run.world.bodies.some(body => body.touched && body.age > .85 && body.y - body.radius < cabinet.line);
  run.danger = crossing ? run.danger + stepTime : Math.max(0, run.danger - stepTime * 1.6);
  if (run.danger >= 2.0) {
    run.status = "over";
    closeAudio();
    paintStatus("本局结束");
    updateHud();
    showResult(false);
  } else {
    paintStatus(crossing ? "快溢出了！" : undefined);
  }
}

function burst(x, y, color, count) {
  for (let index = 0; index < count; index += 1) {
    const theta = Math.random() * Math.PI * 2;
    const speed = 45 + Math.random() * 145;
    run.particles.push({ x, y, color, vx: Math.cos(theta) * speed, vy: Math.sin(theta) * speed,
      life: .4 + Math.random() * .27, size: 3 + Math.random() * 4 });
  }
}

function drawBody(body, preview = false) {
  const { x, y, tier, radius, angle } = body;
  ctx.save();
  ctx.translate(x, y);
  if (preview) ctx.globalAlpha = .83;
  ctx.beginPath();
  ctx.arc(0, 1, radius, 0, Math.PI * 2);
  ctx.fillStyle = boardColors.piece;
  ctx.fill();
  ctx.strokeStyle = boardColors["piece-line"];
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.rotate(angle);
  const sprite = sprites[tier];
  if (sprite.complete && sprite.naturalWidth) {
    const diameter = radius * 2.26;
    ctx.drawImage(sprite, -diameter / 2, -diameter / 2, diameter, diameter);
  }
  ctx.restore();
}

function draw() {
  const { width, height, line, left, right, floor } = cabinet;
  const displayScale = board.width / width;
  ctx.setTransform(displayScale, 0, 0, displayScale, 0, 0);
  ctx.fillStyle = boardColors.trim;
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = boardColors.surface;
  ctx.fillRect(left, 0, right - left, floor);
  ctx.fillStyle = boardColors["tray-top"];
  ctx.fillRect(left, 0, right - left, line);
  ctx.fillStyle = boardColors.line;
  ctx.fillRect(left - 1, 0, 1, floor);
  ctx.fillRect(right, 0, 1, floor);
  ctx.fillRect(0, floor, width, 2);
  ctx.setLineDash([5, 5]);
  ctx.strokeStyle = run.time < run.safeUntil ? boardColors.accent : run.danger > .05 ? boardColors.warning : boardColors["aim-line"];
  ctx.lineWidth = run.danger > .05 ? 2 : 1.3;
  ctx.beginPath();
  ctx.moveTo(left, line);
  ctx.lineTo(right, line);
  ctx.stroke();
  ctx.setLineDash([]);
  if (run.danger > .05) {
    ctx.fillStyle = boardColors.warning;
    ctx.fillRect(left, line - 3, (right - left) * Math.min(run.danger / 2, 1), 4);
  }
  ctx.fillStyle = boardColors.muted;
  ctx.font = "600 10px Microsoft YaHei UI, sans-serif";
  ctx.fillText("警戒线", left + 5, line - 5);
  for (const body of run.world.bodies) drawBody(body);

  if (run.deleteTarget) {
    const { x, y, radius } = run.deleteTarget;
    ctx.beginPath();
    ctx.arc(x, y, radius + 3, 0, Math.PI * 2);
    ctx.strokeStyle = boardColors.accent;
    ctx.lineWidth = 3;
    ctx.stroke();
  } else if (run.status === "active" && !paused() && !run.firstLanding) {
    const tier = run.current;
    const y = spawnHeight(tier);
    ctx.strokeStyle = boardColors["aim-line"];
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 6]);
    ctx.beginPath();
    ctx.moveTo(run.aim, y + itemRadii[tier]);
    ctx.lineTo(run.aim, floor - 6);
    ctx.stroke();
    ctx.setLineDash([]);
    drawBody({ tier, x: run.aim, y, angle: 0, radius: itemRadii[tier] }, true);
  }
  for (const spark of run.particles) {
    ctx.globalAlpha = clamp(spark.life * 2.1, 0, 1);
    ctx.fillStyle = spark.color;
    ctx.fillRect(spark.x, spark.y, spark.size, spark.size);
  }
  ctx.globalAlpha = 1;
}

function frame(now) {
  const delta = previousFrame ? Math.min(.0625, (now - previousFrame) / 1000) : 0;
  previousFrame = now;
  if (run.status === "active" && !paused() && !run.deleteTarget) {
    accumulator += delta;
    while (accumulator >= stepTime && run.status === "active" && !paused()) {
      accumulator -= stepTime;
      simulate();
    }
  } else {
    accumulator = 0;
  }
  draw();
  requestAnimationFrame(frame);
}

function pointerPosition(event) {
  const bounds = board.getBoundingClientRect();
  return {
    x: (event.clientX - bounds.left) * cabinet.width / bounds.width,
    y: (event.clientY - bounds.top) * cabinet.height / bounds.height,
  };
}

function deletionTargetAt(event) {
  const { x, y } = pointerPosition(event);
  return run.world.bodies.findLast(body => Math.hypot(body.x - x, body.y - y) <= body.radius + 2);
}

board.addEventListener("pointerdown", event => {
  if (event.button !== 0 || !event.isPrimary || run.status !== "active" || paused()) return;
  activePointer = event.pointerId;
  board.setPointerCapture(event.pointerId);
  if (!run.deleteTarget) aimAt(pointerPosition(event).x);
});
board.addEventListener("pointermove", event => {
  if (activePointer !== event.pointerId && !(activePointer === null && event.pointerType === "mouse")) return;
  if (paused()) return;
  if (run.deleteTarget) run.deleteTarget = deletionTargetAt(event) || run.deleteTarget;
  else aimAt(pointerPosition(event).x);
});
board.addEventListener("pointerup", event => {
  if (activePointer !== event.pointerId) return;
  activePointer = null;
  if (paused()) return;
  if (run.deleteTarget) deleteWithEgg(deletionTargetAt(event));
  else {
    aimAt(pointerPosition(event).x);
    drop();
  }
});
board.addEventListener("lostpointercapture", () => { activePointer = null; });
board.addEventListener("keydown", event => {
  if (run.status !== "active" || paused()) return;
  if (event.key === "Escape" && run.deleteTarget) {
    event.preventDefault();
    cancelDeletion();
    return;
  }
  if (!["ArrowLeft", "ArrowRight", " ", "Enter"].includes(event.key)) return;
  event.preventDefault();
  const direction = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
  if (run.deleteTarget && direction) {
    const bodies = run.world.bodies;
    const current = bodies.indexOf(run.deleteTarget);
    run.deleteTarget = bodies[(current + direction + bodies.length) % bodies.length];
  } else if (run.deleteTarget && !event.repeat) deleteWithEgg(run.deleteTarget);
  else if (direction) aimAt(run.aim + direction * 14);
  else if (!event.repeat) drop();
});

$("nickname").value = profile.nickname;
if (shareApi) {
  $("rank-name-option").hidden = false;
  $("rank-name").checked = profile.publicName;
  $("world-rank").hidden = false;
  $("world-rank").addEventListener("click", async () => {
    const status = $("rankings-status");
    const list = $("rankings-list");
    list.replaceChildren();
    status.textContent = "正在加载排行…";
    rankings.showModal();
    try {
      const entries = await scoreService.loadRankings();
      const rows = entries.map(({ nickname, best }, index) => {
        const row = document.createElement("li");
        for (const value of [index + 1, nickname || "匿名玩家", best.toLocaleString("zh-CN")]) {
          const cell = document.createElement("span");
          cell.textContent = value;
          row.append(cell);
        }
        return row;
      });
      list.replaceChildren(...rows);
      status.textContent = rows.length ? "按个人最高分排列" : "还没有分数，来玩一局吧。";
    } catch {
      status.textContent = "暂时无法读取排行，请稍后再试。";
    }
  });
}
$("nickname").addEventListener("input", event => event.target.setCustomValidity(""));
$("welcome").addEventListener("submit", event => {
  event.preventDefault();
  const input = $("nickname");
  const nickname = cleanNickname(input.value);
  if (shareApi && !nickname) {
    input.setCustomValidity("请输入游戏昵称");
    input.reportValidity();
    return;
  }
  profile.nickname = nickname;
  profile.publicName = shareApi ? $("rank-name").checked : false;
  saveProfile();
  freshGame();
  scoreService?.setNickname?.(nickname, profile.publicName);
  scoreService?.refresh();
});
$("play-again").addEventListener("click", freshGame);
$("restart").addEventListener("click", () => restartCheck.showModal());
$("restart-confirm").addEventListener("click", freshGame);
$("skip-unlock").addEventListener("click", () => unlock.close());
$("unlock-play").addEventListener("click", () => playAudio(firstAudio, currentUnlock?.audio.first));
$("mute").addEventListener("click", () => {
  profile.muted = !profile.muted;
  if (profile.muted) closeAudio();
  saveProfile();
  updateHud();
});
for (const button of document.querySelectorAll("[data-close]")) {
  button.addEventListener("click", () => $(button.dataset.close).close());
}
unlock.addEventListener("close", () => {
  clearTimeout(unlockTimer);
  firstAudio.pause();
  currentUnlock = undefined;
  board.focus({ preventScroll: true });
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden) closeAudio();
  else scoreService?.refresh();
});

const dpr = clamp(window.devicePixelRatio || 1, 1, 2);
board.width = Math.round(cabinet.width * dpr);
board.height = Math.round(cabinet.height * dpr);
run = createRun("idle");
buildPanels();
updateHud();
scoreService?.refresh();
requestAnimationFrame(frame);

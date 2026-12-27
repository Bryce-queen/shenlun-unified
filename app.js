/* ============================================================
   申论统一修炼台 · 应用主逻辑
   纯前端 · localStorage 存储 · 无第三方依赖
   ============================================================ */

const STORE_KEY = 'sl_unified_state';
const SNAPSHOT_KEY = 'sl_unified_snapshot';
const STATE_VERSION = 5;       // 5 = v5 五项改进批次；6 预留给题库主键迁移
const APP_VERSION = '2026.12.27';
const APP_UPDATED_AT = '2026-12-27';
const BACKUP_REMINDER_DAYS = 7;
const BACKUP_REMINDER_EXERCISES = 20;
const REVIEW_CARD_TIME = 10;          // 每张卡片建议用时（秒）
const EX_TIME_NORMAL = 20 * 60;       // 普通练习限时（秒）
const EX_TIME_SHORT = 5 * 60;         // 大作文审题练习限时（秒）
const DAILY_GOAL_EXERCISES = 3;       // 每日目标：掌握练习题数
const DAILY_GOAL_CARDS = 10;          // 每日目标：复习卡片数
const MAX_IMPORT_BYTES = 5 * 1024 * 1024;

/* v5 数据层契约（R2 + 台账 + XP 内核，UI 由 R3/R4/R5 接入） */
const STORAGE_LIMIT = {
  pruneAt: 2621440,      // 2.5 MiB 码元；localStorage 配额按 UTF-16 码元计
  pruneTo: 1572864,      // 裁剪目标 1.5 MiB 码元
  hardAt: 4718592        // 4.5 MiB 码元，超过视为不可写
};
const ACTIVITY_KEEP_DAYS = 2;         // 行为台账只保留今天与昨天
const ACTIVITY_MAX_ITEMS = 500;
const STREAK_LINE = 30;               // 打卡线固定 30 XP，与档位无关
const XP_TIERS = { light: 30, standard: 60, sprint: 100 };
const XP_ACTIONS = {
  card: { first: 2, repeat: 1, max: 3 },       // 复习 1 张卡
  exercise: { first: 10, repeat: 3, max: 2 },  // 微练习 1 题
  error: { first: 8, repeat: 0, max: 1 },      // 错题重做 1 道
  material: { first: 6, repeat: 0, max: 1 },   // 材料阅读 1 段
  vocab: { first: 4, repeat: 0, max: 1 },      // 规范词 1 条
  mock: { first: 60, repeat: 0, max: 1 },      // 模考交卷
  note: { first: 2, repeat: 0, max: 3 }        // 保存 1 次复盘
};
const OUTPUT_XP_ACTIONS = ['exercise', 'error', 'essay', 'mock'];
const WORD_LIMIT_BY_TYPE = { summarize: 200, analysis: 300, countermeasure: 400, practical: 500, essay: 1000 };

/* ============================================================
   基础工具
   ============================================================ */
const $ = id => document.getElementById(id);

function escapeHtml(value){
  return String(value ?? '').replace(/[&<>'"]/g, ch=>({
    '&':'&amp;', '<':'&lt;', '>':'&gt;', "'":'&#39;', '"':'&quot;'
  }[ch]));
}
function escapeJsString(value){
  return escapeHtml(value).replace(/`/g,'&#96;').replace(/\\/g,'&#92;');
}
function escapeAttr(value){ return escapeJsString(value); }

function isPlainObject(value){
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function safeNumber(value, fallback=0){
  const next = Number(value);
  return Number.isFinite(next) ? next : fallback;
}
function safePercent(value){
  return Math.max(0, Math.min(100, safeNumber(value)));
}
function safeString(value, maxLength=2000){
  return String(value ?? '').slice(0, maxLength);
}
function clamp(value, min, max){ return Math.min(max, Math.max(min, value)); }

function dateKey(date){
  const d = date instanceof Date ? date : new Date(date);
  if(isNaN(d.getTime())) return dateKey(new Date());
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}
function isDateKey(value){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return false;
  const d = new Date(value + 'T00:00:00');
  return !isNaN(d.getTime()) && dateKey(d) === value;
}
function parseDateKey(value){
  if(isDateKey(value)) return new Date(value + 'T00:00:00');
  return new Date();
}
function startOfDay(date){
  const d = new Date(date);
  d.setHours(0,0,0,0);
  return d;
}
function todayKey(){ return dateKey(new Date()); }
function getTodayString(){ return todayKey(); }
function formatDate(timestamp){
  if(!timestamp) return '—';
  try{ return new Date(Number(timestamp)).toLocaleDateString('zh-CN'); }catch(e){ return '—'; }
}
function formatDateTime(timestamp){
  if(!timestamp) return '—';
  try{ return new Date(Number(timestamp)).toLocaleString('zh-CN', {hour12:false}); }catch(e){ return '—'; }
}
function formatBytes(bytes){
  const n = Math.max(0, safeNumber(bytes));
  if(n < 1024) return `${Math.round(n)} B`;
  if(n < 1024*1024) return `${(n/1024).toFixed(1)} KB`;
  return `${(n/1024/1024).toFixed(2)} MB`;
}
function shuffleItems(items){
  const arr = [...items];
  for(let i=arr.length-1;i>0;i--){
    const j = Math.floor(Math.random()*(i+1));
    [arr[i],arr[j]] = [arr[j],arr[i]];
  }
  return arr;
}
function normalizeText(text){
  return String(text || '').replace(/[\s，。；、：:,.]/g,'').toLowerCase();
}

/* ============================================================
   存储（含浏览器禁用兜底）
   ============================================================ */
let storageOk = true;
try{
  const probe = '__sl_probe__';
  localStorage.setItem(probe, '1');
  localStorage.removeItem(probe);
}catch(e){
  storageOk = false;
}

function readJSON(key, fallback){
  if(!storageOk) return fallback;
  try{
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  }catch(e){ return fallback; }
}

/* 写入失败分两类：配额满（可裁剪重试）与其他（只读/隐私模式） */
function classifyWriteError(error){
  const name = error && error.name ? String(error.name) : '';
  const code = error && error.code;
  if(name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED' || code === 22 || code === 1014) return 'quota';
  return 'write';
}
function writeJSON(key, value){
  if(!storageOk) return {ok:false, err:'unavailable', chars:0};
  let raw = '';
  try{
    raw = JSON.stringify(value);
  }catch(e){
    return {ok:false, err:'serialize', chars:0};
  }
  try{
    localStorage.setItem(key, raw);
    return {ok:true, err:'', chars:raw.length};
  }catch(e){
    return {ok:false, err:classifyWriteError(e), chars:raw.length};
  }
}

/* 体积统一用 JSON.stringify(...).length（UTF-16 码元），与 localStorage 配额同单位 */
function measureState(){
  let raw = '';
  let stateChars = 0;
  try{
    raw = JSON.stringify(state);
    stateChars = raw.length;
  }catch(e){ stateChars = 0; }
  let srChars = 0;
  try{ srChars = JSON.stringify(SR.load()).length; }catch(e){ srChars = 0; }
  let bytes = stateChars;
  try{ bytes = new Blob([raw]).size; }catch(e){ bytes = stateChars; }
  return {
    stateChars,
    srChars,
    totalChars: stateChars + srChars,
    bytes,
    pruneAt: STORAGE_LIMIT.pruneAt,
    hardAt: STORAGE_LIMIT.hardAt
  };
}

/* 裁剪顺序：已掌握错题 → 最旧草稿 → 最旧复盘 → 最旧练习记录 → SR 孤儿 → 超长答案截断
   不动 studyDates、XP 汇总与未掌握错题 */
function pruneState(targetChars){
  const target = Math.max(1024, safeNumber(targetChars, STORAGE_LIMIT.pruneTo));
  const report = {
    before: measureState().totalChars,
    after: 0,
    removedErrors: 0,
    removedDrafts: 0,
    removedNotes: 0,
    removedResults: 0,
    removedSr: 0,
    truncated: 0
  };
  const over = ()=>measureState().totalChars > target;
  if(report.before <= target){
    report.after = report.before;
    return report;
  }

  const keptErrors = state.errors.filter(error=>!error.cleared);
  report.removedErrors = state.errors.length - keptErrors.length;
  state.errors = keptErrors;

  if(over()){
    const draftKeys = Object.keys(state.exerciseDrafts)
      .sort((a,b)=>safeNumber(state.exerciseDrafts[a].updatedAt) - safeNumber(state.exerciseDrafts[b].updatedAt));
    const dropCount = Math.max(0, draftKeys.length - 50);
    draftKeys.slice(0, dropCount).forEach(key=>delete state.exerciseDrafts[key]);
    report.removedDrafts = dropCount;
  }

  if(over() && state.reviewNotes.length > 200){
    report.removedNotes = state.reviewNotes.length - 200;
    state.reviewNotes = state.reviewNotes.slice(-200);
  }

  if(over()){
    const candidates = Object.entries(state.exerciseResults)
      .filter(([,result])=>safeNumber(result.rate) < 2)
      .sort((a,b)=>safeNumber(a[1].timestamp) - safeNumber(b[1].timestamp));
    let removable = Math.max(0, candidates.length - 300);
    while(removable > 0 && over()){
      const batch = Math.min(50, removable);
      candidates.splice(0, batch).forEach(([key])=>{
        delete state.exerciseResults[key];
        report.removedResults++;
      });
      removable -= batch;
    }
  }

  if(over()){
    const records = SR.load();
    const cardIds = new Set(getAllCards().map(card=>card.id));
    let removed = 0;
    Object.keys(records).forEach(id=>{
      if(!cardIds.has(id)){ delete records[id]; removed++; }
    });
    if(removed){
      SR.save(records);
      report.removedSr = removed;
    }
  }

  if(over()){
    Object.values(state.exerciseResults).forEach(result=>{
      if(typeof result.answer === 'string' && result.answer.length > 200){
        result.answer = result.answer.slice(0, 200);
        report.truncated++;
      }
    });
    Object.values(state.exerciseDrafts).forEach(draft=>{
      if(typeof draft.answer === 'string' && draft.answer.length > 200) draft.answer = draft.answer.slice(0, 200);
    });
    state.reviewNotes.forEach(note=>{
      if(typeof note.note === 'string' && note.note.length > 200) note.note = note.note.slice(0, 200);
    });
  }

  if(over()){
    const candidates = Object.entries(state.exerciseResults)
      .filter(([,result])=>safeNumber(result.rate) < 2)
      .sort((a,b)=>safeNumber(a[1].timestamp) - safeNumber(b[1].timestamp));
    while(candidates.length && over()){
      candidates.splice(0, 20).forEach(([key])=>{
        delete state.exerciseResults[key];
        report.removedResults++;
      });
    }
  }

  report.after = measureState().totalChars;
  const removedTotal = report.removedErrors + report.removedDrafts + report.removedNotes + report.removedResults + report.removedSr;
  state.meta.prunedAt = Date.now();
  state.meta.prunedCount = safeNumber(state.meta.prunedCount) + removedTotal;
  return report;
}

/* 单槽滚动快照：写新快照前先删旧槽；失败不阻断主流程 */
function snapshot(reason){
  if(!storageOk) return {ok:false, err:'unavailable', chars:0};
  try{
    const payload = {at:Date.now(), reason:safeString(reason, 40), state, sr:SR.load()};
    const raw = JSON.stringify(payload);
    if(raw.length > STORAGE_LIMIT.hardAt) return {ok:false, err:'too-large', chars:raw.length};
    try{ localStorage.removeItem(SNAPSHOT_KEY); }catch(e){}
    const res = writeJSON(SNAPSHOT_KEY, payload);
    if(res.ok) state.meta.snapshotAt = payload.at;
    return res;
  }catch(e){
    return {ok:false, err:'write', chars:0};
  }
}
function getSnapshotAt(){
  try{
    const data = readJSON(SNAPSHOT_KEY, null);
    return isPlainObject(data) ? Math.max(0, safeNumber(data.at)) : 0;
  }catch(e){ return 0; }
}

/* 存储故障态：阻断“假装已保存”，不阻断用户操作 */
const storageFault = {active:false, reason:'', key:'', at:0, recovered:false};
let lastFaultKey = '';
let lastFaultAt = 0;
let multiTabNotice = false;

function toastFaultOnce(key, message){
  const now = Date.now();
  if(key === lastFaultKey && now - lastFaultAt < 10000) return;
  lastFaultKey = key;
  lastFaultAt = now;
  toast(message, 'error', 4200);
}
function enterStorageFault(result, key){
  const reason = result && result.err ? result.err : 'write';
  if(!storageFault.active){
    storageFault.active = true;
    storageFault.at = Date.now();
    storageFault.recovered = false;
  }
  storageFault.reason = reason;
  storageFault.key = key || STORE_KEY;
  renderStorageBanner();
  toastFaultOnce(
    'storage:' + reason,
    reason === 'quota'
      ? '本地存储空间已满，已进入只读保护，请立即导出备份'
      : '保存失败：浏览器存储不可用，请立即导出备份'
  );
}
function dismissStorageFault(){
  storageFault.active = false;
  storageFault.recovered = false;
  renderStorageBanner();
}
function renderStorageBanner(){
  const el = $('storage-banner');
  if(!el) return;
  if(storageFault.active){
    el.className = 'storage-banner fault';
    const lead = storageFault.recovered ? '已自动裁剪旧记录，仍在只读保护模式。' : '写入失败，记录可能无法保存。';
    el.innerHTML = `<span>${lead}请立即导出备份。</span>
      <button class="btn btn-primary btn-sm" data-action="export-backup">立即导出</button>
      <button class="btn btn-outline btn-sm" data-action="dismiss-storage-fault">我知道了</button>`;
    return;
  }
  if(multiTabNotice){
    el.className = 'storage-banner multitab';
    el.innerHTML = `<span>另一个标签页更新了记录，刷新以免覆盖。</span>
      <button class="btn btn-primary btn-sm" data-action="reload-page">刷新</button>
      <button class="btn btn-outline btn-sm" data-action="dismiss-multitab">忽略</button>`;
    return;
  }
  el.className = 'storage-banner hidden';
  el.innerHTML = '';
}

/* ============================================================
   间隔重复引擎（SM-2 简化版）
   ============================================================ */
const SR = {
  KEY: 'sl_unified_sr',
  load(){ const data = readJSON(this.KEY, {}); return isPlainObject(data) ? data : {}; },
  save(data){
    const result = writeJSON(this.KEY, data);
    if(!result.ok) enterStorageFault(result, this.KEY);
    return result;
  },
  blank(id){
    return {id, ease:2.5, interval:0, repetitions:0, nextReview:0, lastReview:null, totalReviews:0, correctCount:0};
  },
  initCard(id){
    const data = this.load();
    if(!data[id]){
      data[id] = this.blank(id);
      this.save(data);
    }
    return data[id];
  },
  rate(id, rating){
    const data = this.load();
    if(!data[id]) data[id] = this.blank(id);
    const card = data[id];
    const now = Date.now();
    card.totalReviews = safeNumber(card.totalReviews) + 1;
    card.lastReview = now;

    if(rating === 1){
      card.repetitions = 0;
      card.interval = 0;
      card.ease = Math.max(1.3, safeNumber(card.ease, 2.5) - 0.3);
      card.nextReview = now + 10 * 60 * 1000;
    }else if(rating === 2){
      card.repetitions = safeNumber(card.repetitions) + 1;
      card.correctCount = safeNumber(card.correctCount) + 1;
      if(card.repetitions === 1) card.interval = 1;
      else if(card.repetitions === 2) card.interval = 3;
      else card.interval = Math.round(card.interval * 1.2);
      card.ease = Math.max(1.3, safeNumber(card.ease, 2.5) - 0.15);
      card.nextReview = now + card.interval * 86400000;
    }else{
      card.repetitions = safeNumber(card.repetitions) + 1;
      card.correctCount = safeNumber(card.correctCount) + 1;
      if(card.repetitions === 1) card.interval = 1;
      else if(card.repetitions === 2) card.interval = 6;
      else card.interval = Math.round(card.interval * safeNumber(card.ease, 2.5));
      card.ease = safeNumber(card.ease, 2.5) + 0.1;
      card.nextReview = now + card.interval * 86400000;
    }
    this.save(data);
    return card;
  },
  getDueIds(){
    const data = this.load();
    const now = Date.now();
    return Object.keys(data).filter(id=>safeNumber(data[id].nextReview) > 0 && safeNumber(data[id].nextReview) <= now);
  },
  getFreshIds(){
    const data = this.load();
    return getAllCards().filter(card=>!data[card.id]).map(card=>card.id);
  },
  getReviewedCount(){
    return Object.keys(this.load()).length;
  },
  getMasteredCount(){
    const data = this.load();
    return Object.keys(data).filter(id=>safeNumber(data[id].repetitions) >= 4).length;
  }
};

/* ============================================================
   状态
   ============================================================ */
function migrateState(input){
  const next = isPlainObject(input) ? {...input} : {};
  if(!next.version) next.version = 1;
  if(next.version < 2){
    if(!next.reviewNotes) next.reviewNotes = [];
    if(!next.vocabTrainer) next.vocabTrainer = {done:0, correct:0, history:{}};
    if(!next.materialTrainer) next.materialTrainer = {done:0, correct:0, history:{}};
    if(!next.mockExams) next.mockExams = [];
  }
  if(next.version < 3){
    if(next.onboarded === undefined) next.onboarded = Boolean(next.studyDates && next.studyDates.length);
  }
  if(next.version < 4){
    // v4 起视觉改版为学院纸张风，老用户默认切到新的浅色主题一次
    next.theme = 'light';
  }
  // v5：新增字段全部可缺省（examDate / activity / gamification / meta），
  // 由 sanitizeState 补默认值；老用户的连续记录在 sanitizeGamification 中按历史达标日折算。
  next.version = STATE_VERSION;
  return next;
}

function sanitizeCounterGroup(value){
  const source = isPlainObject(value) ? value : {};
  return {
    done: Math.max(0, Math.floor(safeNumber(source.done))),
    correct: Math.max(0, Math.floor(safeNumber(source.correct))),
    history: isPlainObject(source.history) ? source.history : {}
  };
}

/* ---------- v5 数据层：周键 / 行为台账 / XP 与连续 ---------- */
function isoWeekKey(value){
  const base = parseDateKey(value);
  const d = new Date(base.getTime());
  d.setHours(0,0,0,0);
  const weekday = (d.getDay() + 6) % 7;          // 周一 = 0
  d.setDate(d.getDate() - weekday + 3);          // 本周周四
  const firstThursday = new Date(d.getFullYear(), 0, 4);
  const firstWeekday = (firstThursday.getDay() + 6) % 7;
  firstThursday.setDate(firstThursday.getDate() - firstWeekday + 3);
  const week = 1 + Math.round((d.getTime() - firstThursday.getTime()) / (7 * 86400000));
  return `${d.getFullYear()}-W${String(week).padStart(2, '0')}`;
}

function blankRepair(){
  return {weekKey: isoWeekKey(todayKey()), used:false, forDate:null};
}
function sanitizeRepair(value){
  const source = isPlainObject(value) ? value : {};
  const currentWeek = isoWeekKey(todayKey());
  return {
    weekKey: currentWeek,
    used: source.weekKey === currentWeek && source.used === true,
    forDate: isDateKey(source.forDate) ? source.forDate : null
  };
}
function blankGamification(){
  return {
    xp: {total:0, daily:{}, events:{}, outDays:[]},
    goal: {tier:'standard', targetXp:XP_TIERS.standard, updatedAt:0},
    streak: {current:0, best:0, lastQualified:null, legacy:false, repair:blankRepair()}
  };
}
function sanitizeXpStore(value){
  const source = isPlainObject(value) ? value : {};
  const daily = {};
  Object.entries(isPlainObject(source.daily) ? source.daily : {})
    .filter(([key])=>isDateKey(key))
    .sort((a,b)=>a[0] < b[0] ? -1 : 1)
    .slice(-365)
    .forEach(([key, xp])=>{ daily[key] = Math.max(0, Math.floor(safeNumber(xp))); });

  const events = {};
  Object.entries(isPlainObject(source.events) ? source.events : {}).forEach(([key, event])=>{
    if(!isPlainObject(event)) return;
    events[safeString(key, 120)] = {
      xp: Math.max(0, Math.floor(safeNumber(event.xp))),
      at: Math.max(0, safeNumber(event.at))
    };
  });
  const trimmedEvents = Object.entries(events)
    .sort((a,b)=>safeNumber(a[1].at) - safeNumber(b[1].at))
    .slice(-500);
  const outDays = [...new Set((Array.isArray(source.outDays) ? source.outDays : []).filter(isDateKey))].sort().slice(-365);

  return {
    total: Math.max(0, Math.floor(safeNumber(source.total))),
    daily,
    events: Object.fromEntries(trimmedEvents),
    outDays
  };
}
function sanitizeGamification(value, base, fromVersion){
  if(isPlainObject(value)){
    const goalSource = isPlainObject(value.goal) ? value.goal : {};
    const tier = XP_TIERS[goalSource.tier] ? goalSource.tier : 'standard';
    const streakSource = isPlainObject(value.streak) ? value.streak : {};
    return {
      xp: sanitizeXpStore(value.xp),
      goal: {tier, targetXp:XP_TIERS[tier], updatedAt:Math.max(0, safeNumber(goalSource.updatedAt))},
      streak: {
        current: Math.max(0, Math.floor(safeNumber(streakSource.current))),
        best: Math.max(0, Math.floor(safeNumber(streakSource.best))),
        lastQualified: isDateKey(streakSource.lastQualified) ? streakSource.lastQualified : null,
        legacy: streakSource.legacy === true,
        repair: sanitizeRepair(streakSource.repair)
      }
    };
  }
  const blank = blankGamification();
  if(fromVersion < STATE_VERSION) return migrateLegacyGamification(base, blank);
  return blank;
}
/* 老用户祖父条款：历史学习日按“达标日”折算为 30 XP + 输出动作，连续天数不清零 */
function migrateLegacyGamification(base, game){
  const dates = [...new Set(base.studyDates)].sort();
  if(!dates.length) return game;
  dates.slice(-365).forEach(date=>{
    game.xp.daily[date] = Math.max(STREAK_LINE, safeNumber(game.xp.daily[date]));
    if(!game.xp.outDays.includes(date)) game.xp.outDays.push(date);
  });
  const masteredExercises = Object.values(base.exerciseResults).filter(result=>safeNumber(result.rate) >= 2).length;
  const reviewedCards = SR.getReviewedCount();
  const mockExams = base.mockExams.length;
  game.xp.total = Math.min(1000, masteredExercises * 10 + reviewedCards * 2 + mockExams * 60);
  const legacyStreak = computeDateStreak(dates);
  game.streak.current = legacyStreak;
  game.streak.best = legacyStreak;
  game.streak.lastQualified = dates[dates.length - 1] || null;
  game.streak.legacy = true;
  return game;
}
/* 与 v4 的 getStreak 完全一致的日期序列算法，仅用于迁移时还原老用户连续天数 */
function computeDateStreak(dates){
  const set = new Set(dates);
  const today = todayKey();
  const yesterday = dateKey(new Date(Date.now() - 86400000));
  const anchor = set.has(today) ? today : (set.has(yesterday) ? yesterday : null);
  if(!anchor) return 0;
  const baseTime = parseDateKey(anchor).getTime();
  let streak = 0;
  for(let i=0;i<730;i++){
    if(!set.has(dateKey(new Date(baseTime - i * 86400000)))) break;
    streak++;
  }
  return streak;
}

function sanitizeActivity(value){
  const cutoff = dateKey(new Date(Date.now() - (ACTIVITY_KEEP_DAYS - 1) * 86400000));
  const list = Array.isArray(value) ? value : [];
  return list
    .slice(-ACTIVITY_MAX_ITEMS)
    .filter(isPlainObject)
    .map(item=>({
      date: isDateKey(item.date) ? item.date : '',
      kind: safeString(item.kind, 20).replace(/[^\w.-]/g, ''),
      id: safeString(item.id, 80),
      at: Math.max(0, safeNumber(item.at))
    }))
    .filter(item=>item.date && item.kind && item.date >= cutoff);
}
function sanitizeMeta(value){
  const source = isPlainObject(value) ? value : {};
  return {
    savedAt: Math.max(0, safeNumber(source.savedAt)),
    snapshotAt: Math.max(0, safeNumber(source.snapshotAt)),
    prunedAt: Math.max(0, safeNumber(source.prunedAt)),
    prunedCount: Math.max(0, Math.floor(safeNumber(source.prunedCount)))
  };
}

function sanitizeState(input){
  const raw = isPlainObject(input) ? input : {};
  const fromVersion = Math.max(0, Math.floor(safeNumber(raw.version)));
  const source = migrateState(raw);
  const next = {
    version: STATE_VERSION,
    studyDates: Array.isArray(source.studyDates) ? source.studyDates.filter(isDateKey).slice(-365) : [],
    exerciseResults: {},
    exerciseDrafts: {},
    reviewNotes: [],
    vocabTrainer: sanitizeCounterGroup(source.vocabTrainer),
    materialTrainer: sanitizeCounterGroup(source.materialTrainer),
    mockExams: [],
    errors: [],
    dailyTime: {},
    lastBackupAt: Math.max(0, safeNumber(source.lastBackupAt)),
    backupReminderDismissedAt: Math.max(0, safeNumber(source.backupReminderDismissedAt)),
    theme: ['dark','light'].includes(source.theme) ? source.theme : 'light',
    timerEnabled: source.timerEnabled === undefined ? true : source.timerEnabled === true,
    startDate: isDateKey(source.startDate) ? source.startDate : todayKey(),
    examDate: isDateKey(source.examDate) ? source.examDate : null,
    onboarded: source.onboarded === true,
    activity: sanitizeActivity(source.activity),
    meta: sanitizeMeta(source.meta),
    gamification: null
  };

  if(isPlainObject(source.exerciseResults)){
    Object.entries(source.exerciseResults).slice(0, 2000).forEach(([key, result])=>{
      if(!isPlainObject(result)) return;
      const safeKey = safeString(key, 60).replace(/[^\w.-]/g, '');
      if(!safeKey) return;
      next.exerciseResults[safeKey] = {
        rate: clamp(Math.floor(safeNumber(result.rate)), 0, 3),
        answer: safeString(result.answer, 5000),
        timestamp: Math.max(0, safeNumber(result.timestamp)),
        skillId: safeString(result.skillId, 60).replace(/[^\w.-]/g, ''),
        exIdx: Math.max(0, Math.floor(safeNumber(result.exIdx))),
        durationSec: Math.max(0, Math.floor(safeNumber(result.durationSec))),
        wordCount: Math.max(0, Math.floor(safeNumber(result.wordCount))),
        covered: Math.max(0, Math.floor(safeNumber(result.covered)))
      };
    });
  }

  if(isPlainObject(source.exerciseDrafts)){
    Object.entries(source.exerciseDrafts).slice(0, 800).forEach(([key, draft])=>{
      if(!isPlainObject(draft)) return;
      const safeKey = safeString(key, 60).replace(/[^\w.-]/g, '');
      if(!safeKey) return;
      next.exerciseDrafts[safeKey] = {
        answer: safeString(draft.answer, 5000),
        updatedAt: Math.max(0, safeNumber(draft.updatedAt))
      };
    });
  }

  if(Array.isArray(source.reviewNotes)){
    next.reviewNotes = source.reviewNotes.slice(-500).filter(isPlainObject).map(note=>({
      key: safeString(note.key, 80),
      rating: clamp(Math.floor(safeNumber(note.rating)), 0, 3),
      skillId: safeString(note.skillId, 60),
      skillName: safeString(note.skillName, 120),
      exIdx: Math.max(0, Math.floor(safeNumber(note.exIdx))),
      question: safeString(note.question, 2000),
      timestamp: Math.max(0, safeNumber(note.timestamp)),
      nextIdx: Math.max(0, Math.floor(safeNumber(note.nextIdx))),
      issues: Array.isArray(note.issues) ? note.issues.map(issue=>safeString(issue, 40)).slice(0, 10) : [],
      note: safeString(note.note, 2000)
    }));
  }

  if(Array.isArray(source.mockExams)){
    next.mockExams = source.mockExams.slice(-200).filter(isPlainObject).map(exam=>({
      duration: Math.max(0, safeNumber(exam.duration)),
      phase: ['small','essay','done-small'].includes(exam.phase) ? exam.phase : 'small',
      note: safeString(exam.note, 2000),
      timestamp: Math.max(0, safeNumber(exam.timestamp))
    }));
  }

  if(Array.isArray(source.errors)){
    next.errors = source.errors.slice(-1000).filter(isPlainObject).map(err=>({
      id: safeString(err.id, 40).replace(/[^\w.-]/g, '') || (Date.now().toString(36) + Math.random().toString(36).slice(2,6)),
      question: safeString(err.question, 3000),
      userAnswer: safeString(err.userAnswer, 5000),
      refAnswer: safeString(err.refAnswer, 5000),
      errorType: safeString(err.errorType, 80) || '待复习',
      source: err.source === 'card' ? 'card' : 'exercise',
      sourceId: safeString(err.sourceId, 80),
      createdAt: Math.max(0, safeNumber(err.createdAt)),
      correctCount: Math.max(0, Math.floor(safeNumber(err.correctCount))),
      cleared: err.cleared === true
    }));
  }

  if(isPlainObject(source.dailyTime)){
    Object.entries(source.dailyTime).slice(-365).forEach(([key, ms])=>{
      if(!isDateKey(key)) return;
      next.dailyTime[key] = Math.max(0, safeNumber(ms));
    });
  }

  // gamification 最后构建：迁移折算需要已清洗的练习、错题与模考数据
  next.gamification = sanitizeGamification(source.gamification, next, fromVersion);
  return next;
}

let state = sanitizeState(readJSON(STORE_KEY, {}));

/* 统一保存出口：先量体积 → 超阈值先裁剪 → 写 → 失败进只读保护并重试一次 */
function saveState(options){
  const opts = options || {};
  if(!storageOk){
    enterStorageFault({err:'unavailable'}, STORE_KEY);
    return false;
  }
  if(storageFault.active && opts.autosave === true) return false;

  let measured = measureState();
  if(measured.totalChars > STORAGE_LIMIT.pruneAt){
    snapshot('pre-prune');
    pruneState(STORAGE_LIMIT.pruneTo);
  }

  const previousSavedAt = state.meta.savedAt;
  state.meta.savedAt = Date.now();
  let result = writeJSON(STORE_KEY, state);
  if(!result.ok && result.err === 'quota'){
    enterStorageFault(result, STORE_KEY);
    snapshot('quota');
    pruneState(STORAGE_LIMIT.pruneTo);
    result = writeJSON(STORE_KEY, state);
  }
  if(!result.ok){
    state.meta.savedAt = previousSavedAt;
    enterStorageFault(result, STORE_KEY);
    return false;
  }
  if(storageFault.active){
    storageFault.recovered = true;
    renderStorageBanner();
  }
  return true;
}

/* ============================================================
   轻提示 / 弹窗
   ============================================================ */
let toastTimer = null;
function toast(message, type='info', duration=2200){
  const wrap = $('toast-wrap');
  if(!wrap) return;
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.textContent = String(message || '');
  wrap.appendChild(el);
  requestAnimationFrame(()=>el.classList.add('show'));
  setTimeout(()=>{
    el.classList.remove('show');
    setTimeout(()=>el.remove(), 250);
  }, duration);
  if(toastTimer) clearTimeout(toastTimer);
}

function closeInfoModal(){
  const modal = $('info-modal');
  if(modal) modal.classList.remove('show');
}
function showInfoModal(title, bodyHtml, actions){
  const modal = $('info-modal');
  const body = $('info-modal-body');
  if(!modal || !body) return;
  body.innerHTML = `
    <h2>${escapeHtml(title)}</h2>
    <div class="info-body">${bodyHtml || ''}</div>
  `;
  const actionsEl = document.createElement('div');
  actionsEl.className = 'modal-actions';
  const list = Array.isArray(actions) && actions.length ? actions : [{label:'知道了'}];
  list.forEach(action=>{
    const btn = document.createElement('button');
    btn.className = action.className || 'btn btn-primary btn-sm';
    btn.textContent = action.label || '确定';
    btn.onclick = ()=>{
      const keepOpen = action.keepOpen === true;
      if(!keepOpen) closeInfoModal();
      if(typeof action.onClick === 'function') action.onClick();
    };
    actionsEl.appendChild(btn);
  });
  body.appendChild(actionsEl);
  modal.classList.add('show');
}
function askConfirm(title, message, onConfirm, confirmLabel='确定'){
  showInfoModal(title, `<p class="info-text">${escapeHtml(message)}</p>`, [
    {label:'取消', className:'btn btn-outline btn-sm'},
    {label:confirmLabel || '确定', className:'btn btn-danger btn-sm', onClick:onConfirm}
  ]);
}

function applyTheme(){
  document.body.classList.toggle('theme-dark', state.theme === 'dark');
  const meta = document.querySelector('meta[name="theme-color"]');
  if(meta) meta.setAttribute('content', state.theme === 'dark' ? '#1b1916' : '#f4efe4');
}

/* ============================================================
   数据访问
   ============================================================ */
function getAllCards(){
  const list = [];
  Object.entries(CARD_DB).forEach(([deckKey, deck])=>{
    (deck.cards || []).forEach(card=>list.push({...card, _deck:deckKey}));
  });
  return list;
}
function findCardById(id){
  return getAllCards().find(card=>card.id === id) || null;
}
function findSkill(sid){
  for(const type of SKILL_DATA){
    for(const skill of type.skills){
      if(skill.id === sid) return skill;
    }
  }
  return null;
}
function findSkillType(sid){
  return SKILL_DATA.find(type=>type.skills.some(skill=>skill.id === sid)) || null;
}
function countSkillDone(sid){
  const skill = findSkill(sid);
  if(!skill) return 0;
  let count = 0;
  skill.exercises.forEach((_, idx)=>{
    const result = state.exerciseResults[`${sid}-${idx}`];
    if(result && result.rate >= 2) count++;
  });
  return count;
}
function totalExerciseCount(){
  return SKILL_DATA.reduce((sum, type)=>sum + type.skills.reduce((s, skill)=>s + skill.exercises.length, 0), 0);
}
function completedExerciseCount(){
  return Object.values(state.exerciseResults).filter(result=>result.rate >= 2).length;
}

/* ============================================================
   学习节奏
   ============================================================ */
function getCurrentWeek(){
  const start = startOfDay(parseDateKey(state.startDate));
  const diffDays = Math.floor((startOfDay(new Date()) - start) / 86400000);
  return clamp(Math.floor(Math.max(0, diffDays) / 7) + 1, 1, 12);
}
function recordStudyDay(){
  const today = todayKey();
  if(!state.studyDates.includes(today)){
    state.studyDates.push(today);
    state.studyDates.sort();
    saveState();
  }
}
function getStreak(){
  return computeStreak(date=>isQualified(date));
}
function computeStreak(predicate){
  const today = todayKey();
  const yesterday = dateKey(new Date(Date.now() - 86400000));
  const anchor = predicate(today) ? today : (predicate(yesterday) ? yesterday : null);
  if(!anchor) return 0;
  const baseTime = parseDateKey(anchor).getTime();
  let streak = 0;
  for(let i=0;i<730;i++){
    if(!predicate(dateKey(new Date(baseTime - i * 86400000)))) break;
    streak++;
  }
  return streak;
}

/* ============================================================
   v5 数据层：行为台账 + XP 内核 + 连续判定
   台账与 XP 是 R3/R4/R5 的共同事实来源，本批只落数据，不接 UI。
   ============================================================ */
function getTodayActivity(kind){
  return state.activity.filter(item=>item.date === todayKey() && (!kind || item.kind === kind));
}
function countTodayActivity(kind, id){
  return getTodayActivity(kind).filter(item=>!id || item.id === id).length;
}
/* 只登记事实，是否落盘由调用方随后的 saveState / grantXp 决定 */
function logActivity(kind, id){
  const entry = {
    date: todayKey(),
    kind: safeString(kind, 20).replace(/[^\w.-]/g, ''),
    id: safeString(id, 80),
    at: Date.now()
  };
  if(!entry.kind) return null;
  state.activity.push(entry);
  const cutoff = dateKey(new Date(Date.now() - (ACTIVITY_KEEP_DAYS - 1) * 86400000));
  state.activity = state.activity.filter(item=>item.date >= cutoff).slice(-ACTIVITY_MAX_ITEMS);
  return entry;
}

function xpEventKey(date, action, id, nth){
  return `${date}|${action}|${id}|${nth}`;
}
function hasRecentXpEvent(action, id, windowMs){
  const now = Date.now();
  const needle = `|${action}|${id}|`;
  return Object.entries(state.gamification.xp.events).some(([key, event])=>{
    return key.includes(needle) && now - safeNumber(event.at) < windowMs;
  });
}
function trimXpStore(xp){
  const dailyKeys = Object.keys(xp.daily).filter(isDateKey).sort();
  if(dailyKeys.length > 365) dailyKeys.slice(0, dailyKeys.length - 365).forEach(key=>delete xp.daily[key]);
  const events = Object.entries(xp.events).sort((a,b)=>safeNumber(a[1].at) - safeNumber(b[1].at));
  if(events.length > 500) events.slice(0, events.length - 500).forEach(([key])=>delete xp.events[key]);
  xp.outDays = [...new Set(xp.outDays.filter(isDateKey))].sort().slice(-365);
}
/* 唯一 XP 发放入口：日期|动作|对象|第几次 幂等；写盘失败回滚并返回 0 */
function grantXp(options){
  const opts = isPlainObject(options) ? options : {};
  const action = String(opts.action || '');
  const rule = XP_ACTIONS[action];
  if(!rule) return 0;
  const id = safeString(opts.id || 'any', 80).replace(/[^\w.-]/g, '') || 'any';
  const date = isDateKey(opts.date) ? opts.date : todayKey();
  const xp = state.gamification.xp;
  const nthMax = clamp(Math.floor(safeNumber(opts.nthMax, rule.max)), 1, 99);
  if(action === 'error' && hasRecentXpEvent('error', id, 12 * 3600 * 1000)) return 0;

  let nth = 1;
  while(xp.events[xpEventKey(date, action, id, nth)]) nth++;
  if(nth > nthMax) return 0;

  const amount = nth === 1
    ? (opts.firstXp === undefined ? rule.first : Math.max(0, Math.floor(safeNumber(opts.firstXp))))
    : rule.repeat;
  if(amount <= 0) return 0;

  const key = xpEventKey(date, action, id, nth);
  const backup = {
    total: xp.total,
    daily: xp.daily[date],
    hadDaily: Object.prototype.hasOwnProperty.call(xp.daily, date),
    outDayAdded: false
  };
  xp.events[key] = {xp:amount, at:Date.now()};
  xp.total += amount;
  xp.daily[date] = safeNumber(xp.daily[date]) + amount;
  if(OUTPUT_XP_ACTIONS.includes(action) && !xp.outDays.includes(date)){
    xp.outDays.push(date);
    backup.outDayAdded = true;
  }
  trimXpStore(xp);
  updateStreakFromXp();
  if(!saveState()){
    xp.total = backup.total;
    delete xp.events[key];
    if(backup.hadDaily) xp.daily[date] = backup.daily;
    else delete xp.daily[date];
    if(backup.outDayAdded) xp.outDays = xp.outDays.filter(day=>day !== date);
    return 0;
  }
  return amount;
}
function isQualified(date){
  const xp = state.gamification.xp;
  return safeNumber(xp.daily[date]) >= STREAK_LINE && xp.outDays.includes(date);
}
function getLatestQualifiedDate(){
  for(let i=0;i<365;i++){
    const key = dateKey(new Date(Date.now() - i * 86400000));
    if(isQualified(key)) return key;
  }
  return null;
}
function updateStreakFromXp(){
  const streak = state.gamification.streak;
  const current = getStreak();
  streak.current = current;
  if(current > safeNumber(streak.best)) streak.best = current;
  const latest = getLatestQualifiedDate();
  if(latest) streak.lastQualified = latest;
}
function getTodayXp(){
  return Math.max(0, Math.floor(safeNumber(state.gamification.xp.daily[todayKey()])));
}
function getGoalXp(){
  return XP_TIERS[state.gamification.goal.tier] || XP_TIERS.standard;
}
/* 字数目标按题型给默认值，R4 接入 UI 时直接使用 */
function getWordLimit(typeId){
  return WORD_LIMIT_BY_TYPE[typeId] || 0;
}
function getTodayStudyMinutes(){
  return Math.round(safeNumber(state.dailyTime[todayKey()]) / 60000);
}
function addStudyTime(ms){
  const key = todayKey();
  state.dailyTime[key] = safeNumber(state.dailyTime[key]) + Math.max(0, safeNumber(ms));
  saveState();
}
function getTodayExerciseCount(){
  const today = todayKey();
  return Object.values(state.exerciseResults)
    .filter(result=>result.timestamp && dateKey(new Date(result.timestamp)) === today && result.rate >= 2)
    .length;
}
function getTodayReviewedCount(){
  const today = todayKey();
  return Object.values(SR.load())
    .filter(record=>record.lastReview && dateKey(new Date(record.lastReview)) === today)
    .length;
}

/* ============================================================
   视图切换
   ============================================================ */
let currentView = 'home';

function switchView(name){
  const target = $('view-' + name);
  if(!target) return;
  document.querySelectorAll('.view').forEach(view=>view.classList.remove('active'));
  target.classList.add('active');
  document.querySelectorAll('.tab-bar .tab').forEach(tab=>{
    tab.classList.toggle('active', tab.dataset.view === name);
  });
  currentView = name;
  window.scrollTo({top:0, behavior:'auto'});

  if(name === 'home') renderHome();
  else if(name === 'review') renderReview();
  else if(name === 'practice'){ if(practiceMode === 'list') renderPractice(); }
  else if(name === 'errors') renderErrors();
  else if(name === 'stats') renderStats();
}

/* ============================================================
   首页
   ============================================================ */
function greetingText(){
  const hour = new Date().getHours();
  if(hour < 6) return '夜深了，早点休息';
  if(hour < 11) return '早上好';
  if(hour < 14) return '中午好';
  if(hour < 18) return '下午好';
  return '晚上好';
}

function shouldShowBackupReminder(){
  const dismissedToday = state.backupReminderDismissedAt && dateKey(new Date(state.backupReminderDismissedAt)) === todayKey();
  if(dismissedToday) return false;
  const daysSinceBackup = state.lastBackupAt ? (Date.now() - state.lastBackupAt) / 86400000 : Infinity;
  return completedExerciseCount() >= BACKUP_REMINDER_EXERCISES
    || state.studyDates.length >= BACKUP_REMINDER_DAYS
    || daysSinceBackup >= BACKUP_REMINDER_DAYS;
}

function renderBackupReminder(){
  const el = $('backup-reminder');
  if(!el) return;
  if(!shouldShowBackupReminder()){
    el.innerHTML = '';
    return;
  }
  el.innerHTML = `
    <div class="card backup-reminder-card">
      <div>
        <div class="setting-label">💾 建议备份学习记录</div>
        <div class="setting-desc">记录只保存在本机浏览器，清理缓存会丢失，建议导出 JSON。</div>
      </div>
      <div class="backup-reminder-actions">
        <button class="btn btn-primary btn-sm" onclick="exportBackup()">立即导出</button>
        <button class="btn btn-outline btn-sm" onclick="dismissBackupReminder()">今天不提醒</button>
      </div>
    </div>
  `;
}
function dismissBackupReminder(){
  state.backupReminderDismissedAt = Date.now();
  saveState();
  renderBackupReminder();
}

function getErrorPriority(error){
  const ageDays = Math.max(0, (Date.now() - safeNumber(error.createdAt)) / 86400000);
  const weakScore = Math.max(0, 2 - safeNumber(error.correctCount)) * 30;
  const ageScore = Math.min(30, ageDays * 3);
  const typeScore = /漏点|跑题|需再练|忘/.test(error.errorType || '') ? 15 : 5;
  return weakScore + ageScore + typeScore;
}

function getDailyErrorPlan(limit=3){
  return state.errors
    .filter(error=>!error.cleared)
    .map(error=>({...error, priority:getErrorPriority(error)}))
    .sort((a,b)=>b.priority - a.priority || safeNumber(a.correctCount) - safeNumber(b.correctCount) || safeNumber(a.createdAt) - safeNumber(b.createdAt))
    .slice(0, limit);
}
function getErrorTypeSummary(errors){
  const counts = {};
  errors.forEach(error=>{ counts[error.errorType] = (counts[error.errorType] || 0) + 1; });
  return Object.entries(counts).sort((a,b)=>b[1]-a[1]).map(([type,count])=>`${type}×${count}`).join('、') || '暂无';
}

function renderHomeErrorPlan(){
  const errors = getDailyErrorPlan();
  if(!errors.length) return '';
  return `
    <div class="card card-accent home-error-plan" id="home-error-plan-card">
      <div class="flex-between gap-8">
        <div>
          <div class="home-plan-title">🎯 今日错题重练</div>
          <div class="text-sm text-muted">建议优先重练 ${errors.length} 题：${escapeHtml(getErrorTypeSummary(errors))}</div>
        </div>
        <button class="btn btn-accent btn-sm" onclick="openDailyErrorPlan()">开始</button>
      </div>
    </div>
  `;
}
function openDailyErrorPlan(){
  dailyErrorOnly = true;
  currentErrorFilter = '全部';
  switchView('errors');
}

function renderGoalCard(){
  const doneEx = Math.min(getTodayExerciseCount(), DAILY_GOAL_EXERCISES);
  const doneCard = Math.min(getTodayReviewedCount(), DAILY_GOAL_CARDS);
  const exPct = safePercent(doneEx / DAILY_GOAL_EXERCISES * 100);
  const cardPct = safePercent(doneCard / DAILY_GOAL_CARDS * 100);
  const finished = doneEx >= DAILY_GOAL_EXERCISES && doneCard >= DAILY_GOAL_CARDS;
  return `
    <div class="card goal-card ${finished ? 'goal-done' : ''}" id="home-goal-card">
      <div class="goal-head">
        <span class="goal-title">${finished ? '✅ 今日目标已完成' : '🎯 今日目标'}</span>
        <span class="text-sm text-muted">${doneEx + doneCard}/${DAILY_GOAL_EXERCISES + DAILY_GOAL_CARDS}</span>
      </div>
      <div class="goal-row">
        <span class="goal-label">练习</span>
        <div class="progress-bar"><div class="fill" style="width:${exPct}%"></div></div>
        <span class="goal-num">${doneEx}/${DAILY_GOAL_EXERCISES}</span>
      </div>
      <div class="goal-row">
        <span class="goal-label">复习</span>
        <div class="progress-bar"><div class="fill fill-accent" style="width:${cardPct}%"></div></div>
        <span class="goal-num">${doneCard}/${DAILY_GOAL_CARDS}</span>
      </div>
    </div>
  `;
}

function renderHome(){
  const week = getCurrentWeek();
  const plan = WEEK_PLAN[week-1] || WEEK_PLAN[0];
  const sub = $('home-sub');
  if(sub) sub.textContent = `${greetingText()} · 第 ${week} 周 · 目标 70 分`;

  const weekCard = $('home-week-card');
  if(weekCard){
    weekCard.innerHTML = `
      <div class="week-card">
        <div class="week-label">第 ${week} 周 / 共 12 周</div>
        <div class="week-title">${escapeHtml(plan.title)}</div>
        <div class="week-phase">${plan.phase === '基础期' ? '🟢 基础期' : plan.phase === '强化期' ? '🟡 强化期' : '🔴 冲刺期'}</div>
        <div class="progress-bar"><div class="fill" style="width:${(week/12*100).toFixed(1)}%"></div></div>
      </div>
    `;
  }

  const dueCards = SR.getDueIds().length;
  const streak = getStreak();
  const studyMin = getTodayStudyMinutes();
  const errors = state.errors.filter(error=>!error.cleared).length;
  const statsEl = $('home-stats');
  if(statsEl){
    statsEl.innerHTML = `
      <div class="stat-box"><div class="stat-num">${dueCards}</div><div class="stat-label">待复习卡片</div></div>
      <div class="stat-box"><div class="stat-num">${streak}</div><div class="stat-label">连续天数🔥</div></div>
      <div class="stat-box"><div class="stat-num">${studyMin}</div><div class="stat-label">今日(分钟)</div></div>
      <div class="stat-box"><div class="stat-num ${errors ? 'red' : ''}">${errors}</div><div class="stat-label">错题数</div></div>
    `;
  }

  const tasks = [];
  (plan.skills || []).forEach(sid=>{
    const skill = findSkill(sid);
    if(!skill) return;
    const done = countSkillDone(sid);
    tasks.push({type:'练习', name:skill.name, desc:`${done}/${skill.exercises.length} 已完成`, sid, kind:'skill', done:done >= skill.exercises.length});
  });
  (plan.decks || []).forEach(deckKey=>{
    const deck = CARD_DB[deckKey];
    if(!deck) return;
    const info = getDeckInfo(deckKey);
    tasks.push({type:'复习', name:deck.name, desc:`${info.due} 张待复习 · ${info.fresh} 张未学`, deck:deckKey, kind:'card', done:info.due === 0});
  });

  const taskHtml = tasks.length ? tasks.map(task=>`
    <div class="task-item" data-action="${task.kind === 'skill' ? 'open-skill' : 'open-deck'}" data-id="${escapeAttr(task.kind === 'skill' ? task.sid : task.deck)}">
      <div class="task-check ${task.done ? 'done' : ''}">${task.done ? '✓' : ''}</div>
      <div class="task-info">
        <div class="task-name">${escapeHtml(task.name)}</div>
        <div class="task-desc">${escapeHtml(task.desc)}</div>
      </div>
      <span class="tag ${task.type === '练习' ? 'tag-blue' : 'tag-yellow'}">${task.type}</span>
    </div>
  `).join('') : '<div class="empty-hint">本周计划暂无任务，去练习页自由训练吧</div>';

  const tasksEl = $('home-tasks');
  if(tasksEl){
    tasksEl.innerHTML = `<div class="task-list">${taskHtml}</div>`;
    const oldPlan = $('home-error-plan-card');
    if(oldPlan) oldPlan.remove();
    const oldGoal = $('home-goal-card');
    if(oldGoal) oldGoal.remove();
    const goalWrap = document.createElement('div');
    goalWrap.innerHTML = renderGoalCard();
    if(goalWrap.firstElementChild) tasksEl.insertAdjacentElement('beforebegin', goalWrap.firstElementChild);
    const planHtml = renderHomeErrorPlan();
    if(planHtml) tasksEl.insertAdjacentHTML('beforebegin', planHtml);
  }

  const startBtn = $('home-start-btn');
  if(startBtn){
    const pendingSkill = tasks.find(task=>task.kind === 'skill' && !task.done);
    const pendingCard = tasks.find(task=>task.kind === 'card' && task.desc.indexOf('0 张待复习') !== 0);
    if(pendingSkill){
      startBtn.innerHTML = `<button class="btn btn-primary btn-block" data-action="open-skill" data-id="${escapeAttr(pendingSkill.sid)}">▶ 开始今日练习</button>`;
    }else if(pendingCard){
      startBtn.innerHTML = `<button class="btn btn-accent btn-block" data-action="open-deck" data-id="${escapeAttr(pendingCard.deck)}">📖 去复习卡片</button>`;
    }else{
      startBtn.innerHTML = `<button class="btn btn-primary btn-block" data-action="start-free-practice">✏️ 开始自由练习</button>`;
    }
  }
  renderBackupReminder();
}

function goToSkill(sid){
  switchView('practice');
  openSkill(sid, true);
}
function goToDeckReview(deckKey){
  switchView('review');
  startDeckReview(deckKey);
}

/* ============================================================
   复习
   ============================================================ */
let reviewCards = [];
let reviewIdx = 0;
let reviewTimer = null;
let reviewTimerStart = 0;
let reviewActive = false;
let reviewStats = {again:0, hard:0, good:0};

function getDeckInfo(deckKey){
  const deck = CARD_DB[deckKey];
  if(!deck) return {total:0, due:0, fresh:0, mastered:0};
  const records = SR.load();
  const now = Date.now();
  let due = 0, fresh = 0, mastered = 0;
  deck.cards.forEach(card=>{
    const record = records[card.id];
    if(!record){ fresh++; return; }
    if(safeNumber(record.nextReview) > 0 && safeNumber(record.nextReview) <= now) due++;
    if(safeNumber(record.repetitions) >= 4) mastered++;
  });
  return {total:deck.cards.length, due, fresh, mastered};
}

function renderReview(){
  if(reviewActive){
    $('review-decks') && $('review-decks').classList.add('hidden');
    $('review-session') && $('review-session').classList.remove('hidden');
    return;
  }
  const grid = $('deck-grid');
  if(grid){
    grid.innerHTML = Object.keys(CARD_DB).map(deckKey=>{
      const deck = CARD_DB[deckKey];
      const info = getDeckInfo(deckKey);
      return `
        <div class="deck-card" data-action="start-deck" data-id="${escapeAttr(deckKey)}">
          <div class="deck-icon">${escapeHtml(deck.icon || '📚')}</div>
          <div class="deck-name">${escapeHtml(deck.name)}</div>
          <div class="deck-stats">
            ${info.due > 0 ? `<span class="deck-due">${info.due} 待复习</span> · ` : ''}
            ${info.fresh > 0 ? `${info.fresh} 未学 · ` : ''}
            ${info.total} 张
          </div>
          <div class="deck-progress"><div class="fill" style="width:${safePercent(info.mastered / Math.max(1, info.total) * 100)}%"></div></div>
        </div>
      `;
    }).join('');
  }
  const dueCount = $('review-due-count');
  if(dueCount) dueCount.textContent = SR.getDueIds().length + ' 张卡片';

  $('review-decks') && $('review-decks').classList.remove('hidden');
  $('review-session') && $('review-session').classList.add('hidden');
  $('review-summary-panel') && $('review-summary-panel').classList.add('hidden');
  $('flashcard-container') && $('flashcard-container').classList.remove('hidden');
  $('rate-btns') && $('rate-btns').classList.remove('hidden');
}

function buildDeckQueue(deckKey){
  const deck = CARD_DB[deckKey];
  if(!deck) return [];
  const records = SR.load();
  const due = deck.cards
    .filter(card=>records[card.id] && safeNumber(records[card.id].nextReview) > 0 && safeNumber(records[card.id].nextReview) <= Date.now())
    .sort((a,b)=>safeNumber(records[a.id].nextReview) - safeNumber(records[b.id].nextReview));
  const fresh = deck.cards.filter(card=>!records[card.id]);
  return [...due, ...shuffleItems(fresh)].slice(0, 20);
}

function startDeckReview(deckKey){
  const queue = buildDeckQueue(deckKey);
  if(!queue.length){
    toast('这个卡组暂时没有需要复习的卡片，可以换个卡组', 'info');
    return;
  }
  startReviewSession(queue);
}

function startDailyReview(){
  const records = SR.load();
  const dueIds = Object.keys(records)
    .filter(id=>safeNumber(records[id].nextReview) > 0 && safeNumber(records[id].nextReview) <= Date.now())
    .sort((a,b)=>safeNumber(records[a].nextReview) - safeNumber(records[b].nextReview));
  const fresh = shuffleItems(getAllCards().filter(card=>!records[card.id])).map(card=>card.id);
  const ids = [...dueIds, ...fresh].slice(0, 20);
  if(!ids.length){
    toast('所有卡片都复习完了，休息一下吧', 'success');
    return;
  }
  const cards = ids.map(findCardById).filter(Boolean);
  startReviewSession(cards);
}

function startReviewSession(cards){
  reviewCards = cards;
  reviewIdx = 0;
  reviewStats = {again:0, hard:0, good:0};
  reviewActive = true;
  $('review-decks') && $('review-decks').classList.add('hidden');
  $('review-session') && $('review-session').classList.remove('hidden');
  $('review-summary-panel') && $('review-summary-panel').classList.add('hidden');
  $('flashcard-container') && $('flashcard-container').classList.remove('hidden');
  $('rate-btns') && $('rate-btns').classList.remove('hidden');
  showReviewCard();
  recordStudyDay();
}

function showReviewCard(){
  if(reviewIdx >= reviewCards.length){
    showReviewSummary();
    return;
  }
  const card = reviewCards[reviewIdx];
  const tag = $('fc-tag'), front = $('fc-front-text'), back = $('fc-back-text'), example = $('fc-example');
  if(tag) tag.textContent = card.tag || '';
  if(front) front.textContent = card.front || '';
  if(back) back.textContent = card.back || '';
  if(example) example.textContent = card.example ? '💡 ' + card.example : '';
  $('flashcard') && $('flashcard').classList.remove('flipped');
  const progress = $('review-progress');
  if(progress) progress.textContent = `${reviewIdx+1}/${reviewCards.length}`;
  if(state.timerEnabled && $('review-timer-bar')) startReviewTimer();
  else if($('review-timer-bar')){
    $('review-timer-bar').classList.add('hidden');
    if(reviewTimer) clearInterval(reviewTimer);
  }
}

function showReviewSummary(){
  if(reviewTimer) clearInterval(reviewTimer);
  reviewActive = false;
  const total = reviewStats.again + reviewStats.hard + reviewStats.good;
  $('flashcard-container') && $('flashcard-container').classList.add('hidden');
  $('rate-btns') && $('rate-btns').classList.add('hidden');
  $('review-timer-bar') && $('review-timer-bar').classList.add('hidden');
  const progress = $('review-progress');
  if(progress) progress.textContent = `${total}/${total}`;
  const panel = $('review-summary-panel');
  if(panel){
    panel.innerHTML = `
      <div class="card session-summary">
        <div class="summary-emoji">🎉</div>
        <div class="summary-title">本组复习完成</div>
        <div class="summary-sub">共 ${total} 张卡片</div>
        <div class="summary-row">
          <span class="tag tag-red">😵 忘了 ${reviewStats.again}</span>
          <span class="tag tag-yellow">🤔 模糊 ${reviewStats.hard}</span>
          <span class="tag tag-green">💪 记住了 ${reviewStats.good}</span>
        </div>
        <div class="summary-actions">
          <button class="btn btn-primary btn-sm" onclick="startDailyReview()">再来一组</button>
          <button class="btn btn-outline btn-sm" onclick="exitReview()">返回卡组</button>
        </div>
      </div>
    `;
    panel.classList.remove('hidden');
  }
}

function flipCard(){
  const card = $('flashcard');
  if(!card) return;
  card.classList.toggle('flipped');
  if(reviewTimer) clearInterval(reviewTimer);
}

function rateCard(rating){
  if(!reviewActive || reviewIdx >= reviewCards.length) return;
  const card = reviewCards[reviewIdx];
  SR.rate(card.id, rating);
  logActivity('review', card.id);
  if(!grantXp({action:'card', id:card.id})) saveState();
  if(rating === 1){
    reviewStats.again++;
    addError(card.front, '', card.back, '卡片复习-忘了', 'card', card.id);
  }else if(rating === 2){
    reviewStats.hard++;
  }else{
    reviewStats.good++;
  }
  reviewIdx++;
  addStudyTime(15000);
  showReviewCard();
}

function startReviewTimer(){
  const bar = $('review-timer-bar');
  const fill = $('review-timer-fill');
  const card = $('flashcard');
  if(!bar || !fill) return;
  bar.classList.remove('hidden','warning','danger');
  reviewTimerStart = Date.now();
  const total = REVIEW_CARD_TIME * 1000;
  if(reviewTimer) clearInterval(reviewTimer);
  reviewTimer = setInterval(()=>{
    const elapsed = Date.now() - reviewTimerStart;
    const pct = Math.max(0, 1 - elapsed / total);
    fill.style.width = (pct * 100) + '%';
    if(elapsed / total > 0.7) bar.className = 'timer-bar danger';
    else if(elapsed / total > 0.5) bar.className = 'timer-bar warning';
    else bar.className = 'timer-bar';
    if(elapsed >= total){
      clearInterval(reviewTimer);
      if(card && !card.classList.contains('flipped')) flipCard();
    }
  }, 200);
}

function exitReview(){
  if(reviewTimer) clearInterval(reviewTimer);
  reviewActive = false;
  reviewCards = [];
  reviewIdx = 0;
  $('review-summary-panel') && $('review-summary-panel').classList.add('hidden');
  renderReview();
}

/* ============================================================
   练习
   ============================================================ */
let practiceMode = 'list';
let currentSkill = null;
let currentExIdx = 0;
let exTimer = null;
let exTimerStart = 0;
let draftTimer = null;
let pendingReviewNote = null;
let vocabQueue = [];
let vocabIdx = 0;
let currentVocabCard = null;
let materialQueue = [];
let materialIdx = 0;
let currentMaterial = null;
let mockTimer = null;
let mockStartAt = 0;
let mockPhase = 'small';

function showPracticePanel(mode){
  practiceMode = mode;
  const map = {
    list:'practice-list',
    skill:'practice-skill',
    exercise:'practice-exercise',
    vocab:'vocab-trainer',
    material:'material-trainer',
    mock:'mock-exam'
  };
  Object.values(map).forEach(id=>{ const el = $(id); if(el) el.classList.add('hidden'); });
  const target = $(map[mode]);
  if(target) target.classList.remove('hidden');
}

function getExerciseKey(){
  return currentSkill ? `${currentSkill.id}-${currentExIdx}` : '';
}

function prevExerciseIndex(){
  return Math.max(0, currentExIdx - 1);
}

function updateDraftStatus(text, active){
  const el = $('draft-status');
  if(!el) return;
  el.textContent = text || '';
  el.classList.toggle('active', !!active);
}
function saveCurrentDraft(){
  const key = getExerciseKey();
  if(!key) return;
  const answerEl = $('ex-answer');
  if(!answerEl) return;
  const answer = answerEl.value;
  if(answer.trim()){
    state.exerciseDrafts[key] = {answer, updatedAt:Date.now()};
    const ok = saveState({autosave:true});
    updateDraftStatus(
      ok ? '草稿已自动保存' : (storageFault.active ? '草稿未能保存，请先导出备份' : '草稿保存失败，请检查浏览器存储'),
      ok
    );
  }else{
    delete state.exerciseDrafts[key];
    saveState({autosave:true});
    updateDraftStatus('', false);
  }
}
function scheduleDraftSave(){
  updateDraftStatus('正在保存草稿…', false);
  if(draftTimer) clearTimeout(draftTimer);
  draftTimer = setTimeout(saveCurrentDraft, 500);
}
function flushDraftSave(){
  if(draftTimer) clearTimeout(draftTimer);
  saveCurrentDraft();
}
function clearCurrentDraft(){
  const key = getExerciseKey();
  if(!key) return;
  if(draftTimer) clearTimeout(draftTimer);
  delete state.exerciseDrafts[key];
  saveState();
  updateDraftStatus('', false);
}

function renderPractice(){
  const list = $('skill-type-list');
  renderVocabTrainerStats();
  renderMaterialTrainerStats();
  renderMockExamStats();
  const query = ($('practice-search')?.value || '').trim().toLowerCase();
  let html = '';
  SKILL_DATA.forEach(type=>{
    const matchedSkills = query
      ? type.skills.filter(skill=>[
          type.typeName, type.scoreRange, type.tagline,
          skill.name, skill.exam, skill.tip,
          ...skill.exercises.flatMap(ex=>[ex.q, ex.ref])
        ].some(value=>String(value || '').toLowerCase().includes(query)))
      : type.skills;
    if(!matchedSkills.length) return;

    const doneCount = matchedSkills.reduce((sum, skill)=>sum + countSkillDone(skill.id), 0);
    const totalEx = matchedSkills.reduce((sum, skill)=>sum + skill.exercises.length, 0);
    html += `
      <div class="skill-type-card" data-action="toggle-skill-type" data-id="${escapeAttr(type.typeId)}">
        <div class="stc-header">
          <div class="stc-name">${escapeHtml(type.typeName)} <span class="stc-score">${escapeHtml(type.scoreRange)}</span></div>
          <span class="tag tag-blue">${doneCount}/${totalEx}</span>
        </div>
        <div class="stc-tagline">${escapeHtml(type.tagline)}</div>
        <div class="stc-skills" id="skills-${escapeAttr(type.typeId)}" style="display:${query ? 'block' : 'none'}">
          ${matchedSkills.map(skill=>{
            const sd = countSkillDone(skill.id);
            return `<div class="skill-item" data-action="open-skill" data-id="${escapeAttr(skill.id)}" data-stop="1">
              <span>${escapeHtml(skill.name)}</span>
              <span class="tag ${sd === skill.exercises.length ? 'tag-green' : 'tag-blue'}">${safeNumber(sd)}/${safeNumber(skill.exercises.length)}</span>
            </div>`;
          }).join('')}
        </div>
      </div>
    `;
  });
  if(list) list.innerHTML = html || `<div class="card empty-hint">没有找到匹配的技能或题目，换个关键词试试</div>`;
  showPracticePanel('list');
}

function toggleSkillType(typeId){
  const el = $('skills-' + typeId);
  if(!el) return;
  el.style.display = el.style.display === 'none' ? 'block' : 'none';
}

function openSkill(sid, autoStart){
  const skill = findSkill(sid);
  if(!skill) return;
  currentSkill = skill;
  currentExIdx = 0;
  const type = findSkillType(sid);
  const tagEl = $('skill-tag');
  if(tagEl) tagEl.textContent = type ? type.typeName : '';
  fillSkillHeader();
  showPracticePanel('skill');
  renderSkillActions();
  if(autoStart) openExercise(0);
  recordStudyDay();
}

function fillSkillHeader(){
  if(!currentSkill) return;
  const nameEl = $('skill-name');
  if(nameEl) nameEl.textContent = currentSkill.name;
  const examEl = $('skill-exam');
  if(examEl) examEl.textContent = currentSkill.exam;
  const tipEl = $('skill-tip');
  if(tipEl) tipEl.textContent = '💡 ' + currentSkill.tip;
  const type = findSkillType(currentSkill.id);
  const tagEl = $('skill-tag');
  if(tagEl) tagEl.textContent = type ? type.typeName : '';
}

function renderSkillActions(){
  const el = $('skill-actions');
  if(!el || !currentSkill) return;
  const total = currentSkill.exercises.length;
  const done = countSkillDone(currentSkill.id);
  let nextIdx = currentSkill.exercises.findIndex((_, idx)=>{
    const result = state.exerciseResults[`${currentSkill.id}-${idx}`];
    return !result || result.rate < 2;
  });
  if(nextIdx < 0) nextIdx = 0;
  el.innerHTML = `
    <div class="flex-between text-sm text-muted">
      <span>已完成 ${done}/${total} 题</span>
      <span>${done === total ? '✅ 全部掌握' : '建议每题限时 20 分钟'}</span>
    </div>
    <div class="progress-bar mt-8"><div class="fill" style="width:${safePercent(done / Math.max(1, total) * 100)}%"></div></div>
    <button class="btn btn-primary btn-block mt-12" data-action="open-exercise" data-idx="${nextIdx}">
      ${done === 0 ? '开始第 1 题' : '继续练习（第 ' + (nextIdx + 1) + ' 题）'}
    </button>
  `;
}

function openExercise(idx, skipFlush){
  if(!currentSkill) return;
  const exercisePanel = $('practice-exercise');
  if(!skipFlush && exercisePanel && !exercisePanel.classList.contains('hidden')) flushDraftSave();
  if(idx < 0 || idx >= currentSkill.exercises.length) return;
  currentExIdx = idx;
  const ex = currentSkill.exercises[idx];
  const key = getExerciseKey();
  const draft = state.exerciseDrafts[key];

  showPracticePanel('exercise');
  const counter = $('ex-counter');
  if(counter) counter.textContent = `${idx+1} / ${currentSkill.exercises.length}`;
  const questionEl = $('ex-question');
  if(questionEl) questionEl.textContent = ex.q;
  const tipEl = $('ex-tip');
  if(tipEl) tipEl.textContent = currentSkill.tip ? '💡 ' + currentSkill.tip : '';

  const answerEl = $('ex-answer');
  if(answerEl){
    answerEl.value = draft?.answer || '';
    answerEl.oninput = scheduleDraftSave;
    answerEl.onblur = flushDraftSave;
  }
  updateDraftStatus(draft ? `已恢复 ${formatDateTime(draft.updatedAt)} 的草稿` : '', !!draft);

  const refEl = $('ex-ref');
  if(refEl){
    refEl.innerHTML = `<div class="ref-label">参考答案</div><div class="ref-text">${escapeHtml(ex.ref)}</div>
      <button class="btn btn-outline btn-sm ref-copy" data-action="copy-ref">复制</button>`;
    refEl.classList.remove('show');
  }
  $('self-rate') && $('self-rate').classList.add('hidden');

  const isEssayTopic = currentSkill.id.startsWith('s5-1') || currentSkill.id.startsWith('s5-2');
  const timeLimit = isEssayTopic ? EX_TIME_SHORT : EX_TIME_NORMAL;
  if(state.timerEnabled) startExTimer(timeLimit);
  else{
    $('ex-timer-bar') && $('ex-timer-bar').classList.add('hidden');
    const text = $('ex-timer-text');
    if(text) text.textContent = '';
  }

  const nav = $('ex-nav');
  if(nav){
    nav.innerHTML = currentSkill.exercises.map((_, i)=>{
      const result = state.exerciseResults[`${currentSkill.id}-${i}`];
      let cls = 'dot';
      if(i === idx) cls += ' current';
      else if(result) cls += result.rate >= 2 ? ' done' : ' error';
      return `<button class="${cls}" data-action="open-exercise" data-idx="${i}">${i+1}</button>`;
    }).join('');
  }
}

function startExTimer(seconds){
  const bar = $('ex-timer-bar');
  const fill = $('ex-timer-fill');
  const text = $('ex-timer-text');
  if(!bar || !fill || !text) return;
  bar.classList.remove('hidden','warning','danger');
  exTimerStart = Date.now();
  const total = seconds * 1000;
  if(exTimer) clearInterval(exTimer);
  exTimer = setInterval(()=>{
    const elapsed = Date.now() - exTimerStart;
    const remain = Math.max(0, total - elapsed);
    const pct = Math.max(0, remain / total);
    fill.style.width = (pct * 100) + '%';
    const mins = Math.floor(remain / 60000);
    const secs = Math.floor((remain % 60000) / 1000);
    text.textContent = `${mins}:${String(secs).padStart(2,'0')}`;
    if(pct < 0.3) bar.className = 'timer-bar danger';
    else if(pct < 0.5) bar.className = 'timer-bar warning';
    else bar.className = 'timer-bar';
    if(remain <= 0){
      clearInterval(exTimer);
      text.textContent = '⏰ 时间到！';
    }
  }, 500);
}

function showRefAnswer(){
  const ref = $('ex-ref');
  if(ref) ref.classList.add('show');
  $('self-rate') && $('self-rate').classList.remove('hidden');
  if(exTimer) clearInterval(exTimer);
  addStudyTime(60000);
}

function skipExercise(){
  if(exTimer) clearInterval(exTimer);
  flushDraftSave();
  const nextIdx = currentExIdx + 1;
  if(nextIdx < currentSkill.exercises.length) openExercise(nextIdx, true);
  else backToSkill(true);
}

function selfRate(rating){
  if(!currentSkill) return;
  const key = `${currentSkill.id}-${currentExIdx}`;
  const answerEl = $('ex-answer');
  const answer = answerEl ? answerEl.value : '';
  const ex = currentSkill.exercises[currentExIdx];
  const previous = state.exerciseResults[key];
  const wasMastered = Boolean(previous && previous.rate >= 2);
  state.exerciseResults[key] = {
    rate: rating,
    answer,
    timestamp: Date.now(),
    skillId: currentSkill.id,
    exIdx: currentExIdx
  };
  logActivity('exercise', key);
  if(rating === 1) addError(ex.q, answer, ex.ref, '需再练', 'exercise', key);
  clearCurrentDraft();
  saveState();
  grantXp({action:'exercise', id:key, firstXp: wasMastered ? 3 : undefined});
  pendingReviewNote = {
    key,
    rating,
    skillId: currentSkill.id,
    skillName: currentSkill.name,
    exIdx: currentExIdx,
    question: ex.q,
    timestamp: Date.now(),
    nextIdx: currentExIdx + 1
  };
  openReviewNoteModal(rating);
}

function openReviewNoteModal(rating){
  const modal = $('review-note-modal');
  const note = $('review-note-text');
  if(!modal) return finishReviewNote();
  modal.querySelectorAll('input[type="checkbox"]').forEach(input=>{
    input.checked = rating === 1 && ['漏点','分类乱','表达口语化'].includes(input.value);
  });
  if(note) note.value = '';
  modal.classList.add('show');
}

function saveReviewNote(){
  if(!pendingReviewNote) return closeReviewNoteModal();
  const modal = $('review-note-modal');
  const issues = modal ? Array.from(modal.querySelectorAll('input[type="checkbox"]:checked')).map(input=>input.value) : [];
  const noteEl = $('review-note-text');
  const note = (noteEl?.value || '').trim();
  if(issues.length || note){
    state.reviewNotes.push({...pendingReviewNote, issues, note});
    saveState();
  }
  finishReviewNote();
}

function skipReviewNote(){ finishReviewNote(); }
function closeReviewNoteModal(){ $('review-note-modal')?.classList.remove('show'); }

function finishReviewNote(){
  const nextIdx = pendingReviewNote?.nextIdx ?? (currentExIdx + 1);
  pendingReviewNote = null;
  closeReviewNoteModal();
  if(currentSkill && nextIdx < currentSkill.exercises.length) openExercise(nextIdx, true);
  else backToSkill(true);
}

function backToSkill(skipFlush){
  if(exTimer) clearInterval(exTimer);
  const panel = $('practice-exercise');
  if(!skipFlush && panel && !panel.classList.contains('hidden')) flushDraftSave();
  if(currentSkill){
    fillSkillHeader();
    renderSkillActions();
  }
  showPracticePanel('skill');
}

function backToSkillList(){
  if(exTimer) clearInterval(exTimer);
  const panel = $('practice-exercise');
  if(panel && !panel.classList.contains('hidden')) flushDraftSave();
  currentSkill = null;
  renderPractice();
}

/* ---------- 规范词替换训练 ---------- */
function getVocabTrainerCards(){
  return CARD_DB.vocab.cards.filter(card=>!card.front.includes('【'));
}
function renderVocabTrainerStats(){
  const el = $('vocab-trainer-stats');
  if(!el) return;
  const done = state.vocabTrainer.done || 0;
  const correct = state.vocabTrainer.correct || 0;
  const rate = done ? Math.round(correct / done * 100) : 0;
  el.textContent = done ? `已练 ${done} 次，规范率 ${rate}%` : '建议每天练 5 分钟，优先解决「答案大白话」问题';
}
function startVocabTrainer(){
  vocabQueue = shuffleItems(getVocabTrainerCards()).slice(0, 10);
  vocabIdx = 0;
  showPracticePanel('vocab');
  showVocabQuestion();
  recordStudyDay();
}
function showVocabQuestion(){
  currentVocabCard = vocabQueue[vocabIdx];
  if(!currentVocabCard){
    exitVocabTrainer();
    return;
  }
  const counter = $('vocab-counter');
  if(counter) counter.textContent = `${vocabIdx+1} / ${vocabQueue.length}`;
  const questionEl = $('vocab-question');
  if(questionEl) questionEl.innerHTML = `请把这句大白话改成规范表达：<br><strong>${escapeHtml(currentVocabCard.front)}</strong>`;
  const answerEl = $('vocab-answer');
  if(answerEl) answerEl.value = '';
  const ref = $('vocab-ref');
  if(ref){
    ref.innerHTML = '';
    ref.classList.remove('show');
  }
  $('vocab-rate') && $('vocab-rate').classList.add('hidden');
}
function getVocabHitCount(answer, ref){
  const normalizedAnswer = normalizeText(answer);
  return String(ref || '').split(/[\/／、]/).map(part=>normalizeText(part)).filter(part=>part && normalizedAnswer.includes(part)).length;
}
function checkVocabAnswer(){
  if(!currentVocabCard) return;
  const answerEl = $('vocab-answer');
  const answer = answerEl ? answerEl.value : '';
  const hitCount = getVocabHitCount(answer, currentVocabCard.back);
  const hitText = hitCount
    ? `<div class="vocab-hit">命中 ${hitCount} 个关键词，可以自评为「表达规范」</div>`
    : '<div class="vocab-miss">暂未命中参考关键词，请对照参考表达修改</div>';
  const ref = $('vocab-ref');
  if(ref){
    ref.innerHTML = `${hitText}<div class="ref-label">参考表达</div><div class="ref-text">${escapeHtml(currentVocabCard.back)}</div>
      <div class="ref-label">例句</div><div class="ref-text">${escapeHtml(currentVocabCard.example || '无')}</div>`;
    ref.classList.add('show');
  }
  $('vocab-rate') && $('vocab-rate').classList.remove('hidden');
  addStudyTime(30000);
}
function rateVocabAnswer(correct){
  if(!currentVocabCard) return;
  state.vocabTrainer.done = (state.vocabTrainer.done || 0) + 1;
  if(correct) state.vocabTrainer.correct = (state.vocabTrainer.correct || 0) + 1;
  state.vocabTrainer.history[currentVocabCard.id] = {
    correct,
    answer: $('vocab-answer')?.value || '',
    timestamp: Date.now()
  };
  if(!correct){
    addError(currentVocabCard.front, $('vocab-answer')?.value || '', currentVocabCard.back, '表达口语化', 'exercise', 'vocab-' + currentVocabCard.id);
  }
  saveState();
  nextVocabQuestion(true);
}
function nextVocabQuestion(countSkip){
  if(countSkip === false){
    state.vocabTrainer.done = (state.vocabTrainer.done || 0) + 1;
    saveState();
  }
  vocabIdx++;
  if(vocabIdx < vocabQueue.length) showVocabQuestion();
  else{
    toast('本组规范词训练完成，已回到练习首页', 'success');
    exitVocabTrainer();
  }
}
function exitVocabTrainer(){
  currentVocabCard = null;
  if(practiceMode === 'vocab') renderPractice();
}

/* ---------- 材料阅读训练 ---------- */
function renderMaterialTrainerStats(){
  const el = $('material-trainer-stats');
  if(!el) return;
  const done = state.materialTrainer.done || 0;
  const correct = state.materialTrainer.correct || 0;
  const rate = done ? Math.round(correct / done * 100) : 0;
  el.textContent = done ? `已练 ${done} 段，找点准确率 ${rate}%` : '建议每天练 1-2 段，优先提升材料找点能力';
}
function startMaterialTrainer(){
  materialQueue = shuffleItems(MATERIAL_TRAINING_DATA).slice(0, 5);
  materialIdx = 0;
  showPracticePanel('material');
  showMaterialQuestion();
  recordStudyDay();
}
function showMaterialQuestion(){
  currentMaterial = materialQueue[materialIdx];
  if(!currentMaterial){
    exitMaterialTrainer();
    return;
  }
  const counter = $('material-counter');
  if(counter) counter.textContent = `${materialIdx+1} / ${materialQueue.length}`;
  const textEl = $('material-text');
  if(textEl) textEl.textContent = currentMaterial.material;
  const tagsEl = $('material-tags');
  if(tagsEl){
    tagsEl.innerHTML = ['主体','问题','原因','对策','成效','数据结论'].map(tag=>
      `<label><input type="checkbox" value="${escapeAttr(tag)}">${escapeHtml(tag)}</label>`
    ).join('');
  }
  const answerEl = $('material-answer');
  if(answerEl) answerEl.value = '';
  const ref = $('material-ref');
  if(ref){
    ref.innerHTML = '';
    ref.classList.remove('show');
  }
  $('material-rate') && $('material-rate').classList.add('hidden');
}
function getSelectedMaterialTags(){
  return Array.from(document.querySelectorAll('#material-tags input[type="checkbox"]:checked')).map(input=>input.value);
}
function checkMaterialAnswer(){
  if(!currentMaterial) return;
  const selected = getSelectedMaterialTags();
  const missed = (currentMaterial.tags || []).filter(tag=>!selected.includes(tag));
  const extra = selected.filter(tag=>!(currentMaterial.tags || []).includes(tag));
  const result = missed.length || extra.length
    ? `<div class="vocab-miss">标签识别：漏选 ${escapeHtml(missed.join('、') || '无')}；多选 ${escapeHtml(extra.join('、') || '无')}</div>`
    : '<div class="vocab-hit">标签识别准确</div>';
  const ref = $('material-ref');
  if(ref){
    ref.innerHTML = `${result}<div class="ref-label">参考提炼</div><div class="ref-text">${escapeHtml(currentMaterial.ref)}</div>`;
    ref.classList.add('show');
  }
  $('material-rate') && $('material-rate').classList.remove('hidden');
  addStudyTime(60000);
}
function rateMaterialAnswer(correct){
  if(!currentMaterial) return;
  const selected = getSelectedMaterialTags();
  const answer = $('material-answer')?.value || '';
  state.materialTrainer.done = (state.materialTrainer.done || 0) + 1;
  if(correct) state.materialTrainer.correct = (state.materialTrainer.correct || 0) + 1;
  state.materialTrainer.history[currentMaterial.id] = {correct, selected, answer, timestamp:Date.now()};
  if(!correct){
    addError(currentMaterial.material, answer, currentMaterial.ref, '漏点', 'exercise', 'material-' + currentMaterial.id);
    state.reviewNotes.push({
      key: 'material-' + currentMaterial.id,
      rating: 1,
      skillId: 'material-reading',
      skillName: '材料阅读训练',
      exIdx: materialIdx,
      question: currentMaterial.material,
      timestamp: Date.now(),
      issues: ['漏点'],
      note: '材料阅读训练自评为漏点明显'
    });
  }
  saveState();
  nextMaterialQuestion(true);
}
function nextMaterialQuestion(countSkip){
  if(countSkip === false){
    state.materialTrainer.done = (state.materialTrainer.done || 0) + 1;
    saveState();
  }
  materialIdx++;
  if(materialIdx < materialQueue.length) showMaterialQuestion();
  else{
    toast('本组材料阅读训练完成，已回到练习首页', 'success');
    exitMaterialTrainer();
  }
}
function exitMaterialTrainer(){
  currentMaterial = null;
  if(practiceMode === 'material') renderPractice();
}

/* ---------- 2.5 小时模考 ---------- */
function renderMockExamStats(){
  const el = $('mock-exam-stats');
  if(!el) return;
  const exams = state.mockExams || [];
  if(!exams.length){
    el.textContent = '冲刺期建议每周至少 1 次，重点复盘时间分配';
    return;
  }
  const latest = exams[exams.length-1];
  el.textContent = `已模考 ${exams.length} 次，上次用时 ${Math.round(latest.duration / 60000)} 分钟`;
}
function startMockExam(){
  mockStartAt = Date.now();
  mockPhase = 'small';
  showPracticePanel('mock');
  const note = $('mock-note');
  if(note) note.value = '';
  const guidance = $('mock-guidance');
  if(guidance) guidance.textContent = '建议：前 60 分钟完成概括、分析、对策、应用文；剩余 90 分钟完成大作文。单道小题不要超过 25 分钟。';
  updateMockTimer();
  if(mockTimer) clearInterval(mockTimer);
  mockTimer = setInterval(updateMockTimer, 1000);
  recordStudyDay();
}
function updateMockTimer(){
  const timerEl = $('mock-timer'), progressEl = $('mock-progress'), phaseEl = $('mock-phase');
  if(!mockStartAt) return;
  const total = 150 * 60 * 1000;
  const elapsed = Date.now() - mockStartAt;
  const remain = Math.max(0, total - elapsed);
  const hours = Math.floor(remain / 3600000);
  const mins = Math.floor((remain % 3600000) / 60000);
  const secs = Math.floor((remain % 60000) / 1000);
  if(timerEl) timerEl.textContent = `${hours}:${String(mins).padStart(2,'0')}:${String(secs).padStart(2,'0')}`;
  if(progressEl) progressEl.style.width = `${Math.min(100, elapsed / total * 100)}%`;
  const phaseByTime = elapsed < 60 * 60 * 1000 ? 'small' : 'essay';
  if(phaseEl){
    phaseEl.textContent = mockPhase === 'done-small' ? '小题已完成' : (phaseByTime === 'small' ? '小题阶段' : '作文阶段');
    phaseEl.className = `tag ${phaseByTime === 'small' ? 'tag-blue' : 'tag-yellow'}`;
  }
  if(remain <= 0){
    clearInterval(mockTimer);
    const guidance = $('mock-guidance');
    if(guidance) guidance.textContent = '⏰ 模考时间到！请点击「交卷复盘」记录本次时间表现。';
  }
}
function markMockPhase(phase){
  mockPhase = phase === 'small' ? 'done-small' : 'essay';
  const guidance = $('mock-guidance');
  if(guidance) guidance.textContent = phase === 'small'
    ? '已标记小题完成。请检查是否给大作文留足 90 分钟。'
    : '已进入作文阶段。建议先用 5 分钟搭框架，再写正文。';
  updateMockTimer();
}
function finishMockExam(){
  if(!mockStartAt){
    toast('当前没有进行中的模考', 'info');
    return;
  }
  if(mockTimer) clearInterval(mockTimer);
  const duration = Date.now() - mockStartAt;
  const note = $('mock-note')?.value.trim() || '';
  state.mockExams.push({duration, phase:mockPhase, note, timestamp:Date.now()});
  state.reviewNotes.push({
    key: 'mock-' + Date.now(),
    rating: 2,
    skillId: 'mock-exam',
    skillName: '模考复盘',
    exIdx: state.mockExams.length,
    question: '2.5 小时模考模式',
    timestamp: Date.now(),
    issues: duration > 150 * 60 * 1000 ? ['时间超限'] : [],
    note: note || '完成一次模考，请复盘小题和作文的时间分配。'
  });
  addStudyTime(duration);
  saveState();
  mockStartAt = 0;
  showPracticePanel('list');
  renderPractice();
  showInfoModal('模考已记录', `
    <p class="info-text">用时 ${Math.round(duration / 60000)} 分钟，已保存到「数据 → 最近模考记录」。</p>
    <p class="info-text">复盘建议：先看哪类题超时，再看作答顺序是否需要调整。</p>
  `);
}
function exitMockExam(){
  askConfirm('结束模考', '本次模考不会保存记录，确定结束吗？', ()=>{
    if(mockTimer) clearInterval(mockTimer);
    mockStartAt = 0;
    showPracticePanel('list');
    renderPractice();
  }, '结束');
}

/* ============================================================
   错题本
   ============================================================ */
let currentErrorFilter = '全部';
let dailyErrorOnly = false;

function addError(question, userAnswer, refAnswer, errorType, source, sourceId){
  const existing = state.errors.find(error=>error.sourceId === sourceId && !error.cleared);
  if(existing) return;
  state.errors.push({
    id: Date.now().toString(36) + Math.random().toString(36).slice(2,6),
    question, userAnswer, refAnswer, errorType, source, sourceId,
    createdAt: Date.now(),
    correctCount: 0,
    cleared: false
  });
  saveState();
  updateErrorBadge();
}

function updateErrorBadge(){
  const count = state.errors.filter(error=>!error.cleared).length;
  const badge = $('error-badge');
  if(!badge) return;
  badge.textContent = count > 99 ? '99+' : String(count);
  badge.classList.toggle('hidden', count === 0);
}

function getErrorFilters(){
  const types = [];
  state.errors.filter(error=>!error.cleared).forEach(error=>{
    if(error.errorType && !types.includes(error.errorType)) types.push(error.errorType);
  });
  return ['全部','练习题','卡片', ...types.slice(0, 8)];
}

function renderErrors(){
  const errors = state.errors.filter(error=>!error.cleared);
  renderDailyErrorPlan();
  const filtersEl = $('error-filters');
  if(filtersEl){
    const filters = getErrorFilters();
    if(!filters.includes(currentErrorFilter)) currentErrorFilter = '全部';
    filtersEl.innerHTML = filters.map(filter=>
      `<button class="filter-btn ${filter === currentErrorFilter ? 'active' : ''}" data-action="filter-errors" data-filter="${escapeAttr(filter)}">${escapeHtml(filter)}</button>`
    ).join('');
  }
  const visibleErrors = dailyErrorOnly ? getDailyErrorPlan() : errors;
  renderErrorList(getFilteredErrors(visibleErrors));

  const isWeekend = [0,6].includes(new Date().getDay());
  const weekendBtn = $('error-weekend-btn');
  if(weekendBtn){
    weekendBtn.innerHTML = errors.length > 0
      ? `<div class="weekend-actions">
          ${dailyErrorOnly ? '<button class="btn btn-outline btn-sm" onclick="showAllErrors()">查看全部错题</button>' : ''}
          <button class="btn ${isWeekend ? 'btn-accent' : 'btn-outline'} btn-block" onclick="startWeekendReview()">🔄 周末错题重练${isWeekend ? '（今日推荐）' : ''}</button>
        </div>`
      : '';
  }
}

function getFilteredErrors(errors){
  let result = [...errors];
  if(currentErrorFilter !== '全部'){
    if(currentErrorFilter === '练习题') result = result.filter(error=>error.source === 'exercise');
    else if(currentErrorFilter === '卡片') result = result.filter(error=>error.source === 'card');
    else result = result.filter(error=>error.errorType.includes(currentErrorFilter));
  }
  const query = ($('error-search')?.value || '').trim().toLowerCase();
  if(query){
    result = result.filter(error=>[
      error.question, error.userAnswer, error.refAnswer, error.errorType,
      error.source === 'card' ? '卡片' : '练习题'
    ].some(value=>String(value || '').toLowerCase().includes(query)));
  }
  const sort = $('error-sort')?.value || 'newest';
  result.sort((a,b)=>{
    if(sort === 'oldest') return a.createdAt - b.createdAt;
    if(sort === 'weakest') return (a.correctCount - b.correctCount) || (b.createdAt - a.createdAt);
    return b.createdAt - a.createdAt;
  });
  return result;
}

function renderErrorList(errors){
  const listEl = $('error-list');
  const emptyEl = $('error-empty');
  if(!errors.length){
    if(listEl) listEl.innerHTML = '';
    const emptyText = document.querySelector('#error-empty div:last-child');
    const hasFilters = currentErrorFilter !== '全部' || ($('error-search')?.value || '').trim();
    if(emptyText) emptyText.textContent = dailyErrorOnly ? '今日推荐错题已完成' : (hasFilters ? '没有找到匹配的错题' : '暂无错题，继续保持！');
    if(emptyEl) emptyEl.classList.remove('hidden');
    return;
  }
  if(emptyEl) emptyEl.classList.add('hidden');
  if(!listEl) return;
  listEl.innerHTML = errors.map(error=>{
    const sourceTag = error.source === 'card' ? 'tag-yellow' : 'tag-blue';
    const errTag = error.errorType.includes('忘') ? 'tag-red' : error.errorType.includes('漏') ? 'tag-yellow' : 'tag-blue';
    return `<div class="error-item" id="error-${escapeAttr(error.id)}">
      <div class="ei-q">${escapeHtml(error.question)}</div>
      <div class="ei-type">
        <span class="tag ${sourceTag}">${error.source === 'card' ? '卡片' : '练习'}</span>
        <span class="tag ${errTag}">${escapeHtml(error.errorType)}</span>
        <span class="tag tag-green" style="margin-left:4px">✓ ${safeNumber(error.correctCount)}/2</span>
      </div>
      ${error.userAnswer ? `<div class="ei-answer"><strong>我的答案：</strong>${escapeHtml(error.userAnswer)}</div>` : ''}
      <div class="ei-ref" onclick="this.classList.toggle('expanded')">${escapeHtml(error.refAnswer)}</div>
      <div class="ei-meta">
        <span>${formatDate(error.createdAt)}</span>
        <div class="ei-actions">
          <button class="btn btn-sm btn-primary" data-action="mark-error-correct" data-id="${escapeAttr(error.id)}">✓ 掌握了</button>
          <button class="btn btn-sm btn-outline" data-action="remove-error" data-id="${escapeAttr(error.id)}">删除</button>
        </div>
      </div>
    </div>`;
  }).join('');
}

function filterErrors(type, btn){
  document.querySelectorAll('.error-filter .filter-btn').forEach(item=>item.classList.remove('active'));
  if(btn) btn.classList.add('active');
  currentErrorFilter = type;
  applyErrorFilters();
}
function applyErrorFilters(){
  const errors = state.errors.filter(error=>!error.cleared);
  renderErrorList(getFilteredErrors(dailyErrorOnly ? getDailyErrorPlan() : errors));
}
function markErrorCorrect(id){
  const error = state.errors.find(item=>item.id === id);
  if(!error) return;
  error.correctCount++;
  if(error.correctCount >= 2){
    error.cleared = true;
    toast('这道错题已移出错题本', 'success');
  }
  logActivity('error', id);
  grantXp({action:'error', id});
  saveState();
  updateErrorBadge();
  renderErrors();
}
function removeError(id){
  state.errors = state.errors.filter(item=>item.id !== id);
  saveState();
  updateErrorBadge();
  renderErrors();
}

function renderDailyErrorPlan(){
  const container = $('daily-error-plan');
  if(!container) return;
  const errors = getDailyErrorPlan();
  if(!errors.length){
    container.innerHTML = '';
    return;
  }
  container.innerHTML = `
    <div class="card daily-error-card">
      <div class="daily-error-head">
        <div>
          <div class="setting-label">🎯 今日错题重练</div>
          <div class="setting-desc">优先处理：${escapeHtml(getErrorTypeSummary(errors))}</div>
        </div>
        <span class="tag tag-red">${errors.length} 题</span>
      </div>
      <div class="daily-error-list">
        ${errors.map((error, index)=>`
          <div class="daily-error-item">
            <span>${index+1}. ${escapeHtml(error.errorType)}</span>
            <button class="btn btn-outline btn-sm" data-action="focus-error" data-id="${escapeAttr(error.id)}">重练</button>
          </div>
        `).join('')}
      </div>
      <button class="btn btn-primary btn-block btn-sm mt-12" onclick="showDailyErrorPlanOnly()">只看今日错题</button>
    </div>
  `;
}
function showDailyErrorPlanOnly(){
  dailyErrorOnly = true;
  currentErrorFilter = '全部';
  renderErrors();
}
function showAllErrors(){
  dailyErrorOnly = false;
  renderErrors();
}
function focusErrorFromPlan(id){
  dailyErrorOnly = false;
  renderErrors();
  requestAnimationFrame(()=>{
    const el = $('error-' + id);
    if(el){
      el.scrollIntoView({behavior:'smooth', block:'center'});
      el.classList.add('highlight');
      setTimeout(()=>el.classList.remove('highlight'), 1400);
    }
  });
}

function startWeekendReview(){
  const errors = state.errors.filter(error=>!error.cleared);
  if(!errors.length){
    toast('没有错题需要复习', 'info');
    return;
  }
  const modal = $('weekend-modal');
  const content = $('weekend-content');
  if(!modal || !content) return;
  content.innerHTML = errors.map((error, index)=>`
    <div class="rm-item">
      <div class="rm-q">${index+1}. ${escapeHtml(error.question)}</div>
      <div class="rm-ref" id="wr-${index}"><strong>参考：</strong>${escapeHtml(error.refAnswer)}</div>
      <div class="rm-actions">
        <button class="btn btn-sm btn-primary" data-action="weekend-rate" data-id="${escapeAttr(error.id)}" data-correct="1" data-idx="${index}">✓ 掌握了</button>
        <button class="btn btn-sm btn-outline" data-action="show-weekend-ref" data-idx="${index}">看答案</button>
        <button class="btn btn-sm btn-danger" data-action="weekend-rate" data-id="${escapeAttr(error.id)}" data-correct="0" data-idx="${index}">❌ 还是不会</button>
      </div>
    </div>
  `).join('');
  modal.classList.add('show');
}
function weekendRate(id, correct, idx){
  const error = state.errors.find(item=>item.id === id);
  if(error){
    if(correct){
      error.correctCount++;
      if(error.correctCount >= 2) error.cleared = true;
    }else{
      error.correctCount = 0;
    }
    logActivity('error', id);
    if(correct) grantXp({action:'error', id});
    saveState();
  }
  const items = document.querySelectorAll('.rm-item');
  if(items[idx]) items[idx].style.opacity = '0.3';
  updateErrorBadge();
}
function showWeekendRef(idx){
  const el = $('wr-' + idx);
  if(el) el.classList.add('show');
}
function closeWeekendModal(){
  const modal = $('weekend-modal');
  if(modal) modal.classList.remove('show');
  renderErrors();
}

/* ============================================================
   数据总览
   ============================================================ */
let currentHandbookCategory = '全部';

function getTypeMastery(type){
  const total = type.skills.reduce((sum, skill)=>sum + skill.exercises.length, 0);
  let done = 0;
  type.skills.forEach(skill=>{
    skill.exercises.forEach((_, idx)=>{
      const result = state.exerciseResults[`${skill.id}-${idx}`];
      if(result && result.rate >= 2) done++;
    });
  });
  return {done, total, pct: total ? done / total : 0};
}

function renderRadarChart(){
  const el = $('radar-chart');
  if(!el) return;
  const types = SKILL_DATA;
  const N = types.length;
  const cx = 130, cy = 130, R = 86;
  const points = types.map((type, index)=>{
    const angle = -Math.PI / 2 + index * 2 * Math.PI / N;
    return {
      angle,
      x: cx + Math.cos(angle) * R,
      y: cy + Math.sin(angle) * R,
      label: type.typeName.replace('题', '').replace('写作', ''),
      pct: getTypeMastery(type).pct
    };
  });
  const ring = ratio => points.map(point=>{
    const x = cx + Math.cos(point.angle) * R * ratio;
    const y = cy + Math.sin(point.angle) * R * ratio;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(' ');
  const dataPoints = points.map(point=>{
    const r = R * Math.max(0.04, point.pct);
    return `${(cx + Math.cos(point.angle) * r).toFixed(1)},${(cy + Math.sin(point.angle) * r).toFixed(1)}`;
  }).join(' ');
  el.innerHTML = `
    <svg viewBox="0 0 260 260" role="img" aria-label="五大题型掌握度雷达图">
      ${[0.25, 0.5, 0.75, 1].map(ratio=>`<polygon class="radar-grid" points="${ring(ratio)}" />`).join('')}
      ${points.map(point=>`<line class="radar-axis" x1="${cx}" y1="${cy}" x2="${(cx + Math.cos(point.angle) * R).toFixed(1)}" y2="${(cy + Math.sin(point.angle) * R).toFixed(1)}" />`).join('')}
      <polygon class="radar-data" points="${dataPoints}" />
      ${points.map(point=>{
        const lx = cx + Math.cos(point.angle) * (R + 20);
        const ly = cy + Math.sin(point.angle) * (R + 18);
        const anchor = Math.abs(lx - cx) < 6 ? 'middle' : (lx > cx ? 'start' : 'end');
        return `<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="${anchor}" dominant-baseline="middle">${escapeHtml(point.label)}</text>
          <circle class="radar-dot" cx="${(cx + Math.cos(point.angle) * R * Math.max(0.04, point.pct)).toFixed(1)}" cy="${(cy + Math.sin(point.angle) * R * Math.max(0.04, point.pct)).toFixed(1)}" r="2.6" />`;
      }).join('')}
    </svg>
    <div class="radar-legend">${points.map(point=>`<span>${escapeHtml(point.label)} ${Math.round(point.pct * 100)}%</span>`).join('')}</div>
  `;
}

function renderStatsGrid(){
  const el = $('stats-grid');
  if(!el) return;
  const totalEx = totalExerciseCount();
  const completed = completedExerciseCount();
  const accuracy = totalEx ? Math.round(completed / totalEx * 100) : 0;
  const reviewed = SR.getReviewedCount();
  const mastered = SR.getMasteredCount();
  const days = state.studyDates.length;
  el.innerHTML = `
    <div class="stats-card"><div class="sc-num blue">${completed}</div><div class="sc-label">已掌握练习（共 ${totalEx}）</div></div>
    <div class="stats-card"><div class="sc-num green">${accuracy}%</div><div class="sc-label">练习完成率</div></div>
    <div class="stats-card"><div class="sc-num yellow">${mastered}/${reviewed}</div><div class="sc-label">卡片已掌握</div></div>
    <div class="stats-card"><div class="sc-num ${days > 0 ? 'blue' : ''}">${days}</div><div class="sc-label">累计学习天数</div></div>
  `;
}

function renderReviewSummary(){
  const el = $('review-summary');
  if(!el) return;
  const counts = {};
  state.reviewNotes.forEach(note=>{
    (note.issues || []).forEach(issue=>{ counts[issue] = (counts[issue] || 0) + 1; });
  });
  state.errors.forEach(error=>{
    if(error.cleared) return;
    const type = error.errorType || '其他';
    counts[type] = (counts[type] || 0) + 1;
  });
  const entries = Object.entries(counts).sort((a,b)=>b[1]-a[1]).slice(0, 5);
  if(!entries.length){
    el.innerHTML = '<div class="empty-hint">暂无复盘记录。做几道题并保存复盘后，这里会显示你的薄弱点分布。</div>';
    return;
  }
  const max = Math.max(...entries.map(entry=>entry[1]));
  el.innerHTML = `<div class="review-summary">${entries.map(([label, count])=>`
    <div class="rs-row">
      <span class="rs-label">${escapeHtml(label)}</span>
      <div class="rs-bar"><div class="rs-fill" style="width:${safePercent(count / max * 100)}%"></div></div>
      <span class="rs-count">${count}</span>
    </div>
  `).join('')}</div>
  <div class="text-sm text-muted mt-8">按出现次数排序，数量最多的就是当前最该补的短板。</div>`;
}

function getWeeklyAccuracy(weeks=4){
  const now = new Date();
  const weekday = (now.getDay() + 6) % 7;
  const thisMonday = startOfDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - weekday));
  const list = [];
  for(let i=weeks-1;i>=0;i--){
    const start = new Date(thisMonday.getTime() - i * 7 * 86400000);
    const end = new Date(start.getTime() + 7 * 86400000);
    let total = 0, correct = 0;
    Object.values(state.exerciseResults).forEach(result=>{
      if(result.timestamp >= start.getTime() && result.timestamp < end.getTime()){
        total++;
        if(result.rate >= 2) correct++;
      }
    });
    const label = i === 0 ? '本周' : i === 1 ? '上周' : `${i + 1}周前`;
    list.push({label, total, correct, pct: total ? Math.round(correct / total * 100) : 0});
  }
  return list;
}

function renderWeeklyChart(){
  const el = $('weekly-chart');
  if(!el) return;
  const data = getWeeklyAccuracy(4);
  const hasData = data.some(item=>item.total > 0);
  if(!hasData){
    el.innerHTML = '<div class="empty-hint">还没有练习记录。完成练习自评后，这里会显示近 4 周的正确率趋势。</div>';
    return;
  }
  el.innerHTML = `<div class="weekly-chart">${data.map(item=>`
    <div class="bar-row">
      <span class="bar-label">${item.label}</span>
      <div class="bar-track"><div class="bar-fill" style="width:${item.pct}%"></div></div>
      <span class="bar-val">${item.total ? item.pct + '%' : '—'}</span>
    </div>
  `).join('')}</div>
  <div class="text-sm text-muted">正确率 = 自评「基本掌握 / 掌握了」的题数占比</div>`;
}

function renderHandbook(){
  const tabsEl = $('handbook-tabs');
  const listEl = $('handbook-list');
  if(!tabsEl || !listEl) return;
  const categories = ['全部', ...new Set(HANDBOOK_SECTIONS.map(section=>section.category))];
  if(!categories.includes(currentHandbookCategory)) currentHandbookCategory = '全部';
  const query = ($('handbook-search')?.value || '').trim().toLowerCase();

  tabsEl.innerHTML = categories.map(category=>
    `<button class="filter-btn ${category === currentHandbookCategory ? 'active' : ''}" data-action="select-handbook-category" data-category="${escapeAttr(category)}">${escapeHtml(category)}</button>`
  ).join('');

  const items = HANDBOOK_SECTIONS.filter(section=>{
    const matchCategory = currentHandbookCategory === '全部' || section.category === currentHandbookCategory;
    const matchQuery = !query || [section.category, section.title, section.body].some(value=>String(value || '').toLowerCase().includes(query));
    return matchCategory && matchQuery;
  });

  listEl.innerHTML = items.length ? items.map(section=>`
    <div class="handbook-item">
      <h4>${escapeHtml(section.title)}</h4>
      <div class="hb-body">${escapeHtml(section.body)}</div>
      <div class="hb-tag"><span class="tag tag-blue">${escapeHtml(section.category)}</span></div>
    </div>
  `).join('') : '<div class="empty-hint">没有找到相关内容，换个关键词试试</div>';
}
function selectHandbookCategory(category){
  currentHandbookCategory = category;
  renderHandbook();
}

function renderStats(){
  renderRadarChart();
  renderStatsGrid();
  renderReviewSummary();
  renderWeeklyChart();
  renderHandbook();
  renderSettings();
  const container = $('stats-grid');
  if(!container) return;
  const old = document.getElementById('mock-records-block');
  if(old) old.remove();
  if(state.mockExams && state.mockExams.length){
    const block = document.createElement('div');
    block.id = 'mock-records-block';
    block.innerHTML = `
      <div class="section-title"><span class="icon">⏳</span>最近模考记录</div>
      <div class="mock-list">
        ${state.mockExams.slice(-5).reverse().map(exam=>`
          <div class="mock-item">
            <div class="mock-item-head">
              <span class="tag tag-blue">${Math.round(exam.duration / 60000)} 分钟</span>
              <span class="text-sm text-muted">${formatDate(exam.timestamp)}</span>
            </div>
            ${exam.note ? `<div class="mock-note">${escapeHtml(exam.note)}</div>` : ''}
          </div>
        `).join('')}
      </div>
    `;
    container.insertAdjacentElement('afterend', block);
  }
}

/* ============================================================
   设置 / 备份 / 数据体检
   ============================================================ */
function renderSettings(){
  const el = $('settings-card');
  if(!el) return;
  el.innerHTML = `
    <div class="setting-row">
      <div class="setting-main">
        <div class="setting-label">🌙 深色模式</div>
        <div class="setting-desc">当前：${state.theme === 'dark' ? '夜读深色' : '纸张浅色'}</div>
      </div>
      <div class="toggle ${state.theme === 'dark' ? 'on' : ''}" role="switch" aria-checked="${state.theme === 'dark'}" tabindex="0"
           onclick="toggleTheme()" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();toggleTheme();}"></div>
    </div>
    <div class="setting-row">
      <div class="setting-main">
        <div class="setting-label">⏱ 答题计时</div>
        <div class="setting-desc">${state.timerEnabled ? '复习与练习会显示倒计时' : '已关闭倒计时，专注作答'}</div>
      </div>
      <div class="toggle ${state.timerEnabled ? 'on' : ''}" role="switch" aria-checked="${state.timerEnabled}" tabindex="0"
           onclick="toggleTimer()" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();toggleTimer();}"></div>
    </div>
    <div class="setting-row">
      <div class="setting-main">
        <div class="setting-label">📅 备考起始日</div>
        <div class="setting-desc">决定首页的「第几周」计算</div>
      </div>
      <input type="date" class="date-input" value="${state.startDate}" max="${todayKey()}" onchange="setStartDate(this.value)">
    </div>
    <div class="setting-row setting-row-col">
      <div class="setting-label">💾 数据备份</div>
      <div class="setting-desc">记录只保存在本机浏览器，换设备或清理缓存前请先导出</div>
      <div class="setting-btns">
        <button class="btn btn-primary btn-sm" onclick="exportBackup()">导出备份</button>
        <button class="btn btn-outline btn-sm" onclick="triggerImport()">导入备份</button>
        <button class="btn btn-outline btn-sm" onclick="runDataHealthCheck()">数据体检</button>
      </div>
    </div>
    <div class="setting-row setting-row-col">
      <div class="setting-label">🧾 错题导出</div>
      <div class="setting-desc">把当前错题本导出为 Markdown，方便打印或整理</div>
      <div class="setting-btns">
        <button class="btn btn-outline btn-sm" onclick="exportErrorsMarkdown()">导出错题 Markdown</button>
        <button class="btn btn-outline btn-sm" onclick="openGuide()">使用说明</button>
      </div>
    </div>
    <div class="setting-row setting-row-col">
      <div class="setting-label">⚠️ 危险操作</div>
      <div class="setting-desc">清空本机全部学习记录，且不可恢复</div>
      <div class="setting-btns">
        <button class="btn btn-danger btn-sm" onclick="clearAllData()">清空全部数据</button>
      </div>
    </div>
    <div class="setting-foot">版本 ${APP_VERSION} · 更新于 ${APP_UPDATED_AT} · 数据仅保存在本机</div>
  `;
}

function toggleTheme(){
  state.theme = state.theme === 'light' ? 'dark' : 'light';
  saveState();
  applyTheme();
  renderSettings();
  toast(state.theme === 'light' ? '已切换为浅色主题' : '已切换为深色主题');
}
function toggleTimer(){
  state.timerEnabled = !state.timerEnabled;
  saveState();
  renderSettings();
  toast(state.timerEnabled ? '答题计时已开启' : '答题计时已关闭');
}
function setStartDate(value){
  if(!isDateKey(value)) return;
  if(parseDateKey(value) > startOfDay(new Date())){
    toast('起始日不能晚于今天', 'error');
    renderSettings();
    return;
  }
  state.startDate = value;
  saveState();
  toast('备考起始日已更新');
  renderHome();
  renderSettings();
}

function buildBackupPayload(){
  return {
    app: '申论统一修炼台',
    version: BACKUP_VERSION_NUMBER(),
    exportedAt: new Date().toISOString(),
    state,
    sr: SR.load()
  };
}
function BACKUP_VERSION_NUMBER(){ return STATE_VERSION; }

function downloadFile(filename, content, mime){
  try{
    const blob = new Blob([content], {type: mime || 'text/plain;charset=utf-8'});
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    setTimeout(()=>{ URL.revokeObjectURL(url); link.remove(); }, 1000);
    return true;
  }catch(e){
    toast('导出失败，请检查浏览器权限', 'error');
    return false;
  }
}

function exportBackup(){
  const payload = buildBackupPayload();
  snapshot('manual-export');
  const ok = downloadFile(`申论修炼台备份-${todayKey()}.json`, JSON.stringify(payload, null, 2), 'application/json;charset=utf-8');
  if(!ok) return;
  state.lastBackupAt = Date.now();
  saveState();
  toast('备份已导出，请妥善保存文件', 'success');
  renderBackupReminder();
  if(currentView === 'stats') renderSettings();
}

function triggerImport(){
  const input = $('backup-file');
  if(input){
    input.value = '';
    input.click();
  }
}

function importBackup(inputEl){
  const file = inputEl && inputEl.files ? inputEl.files[0] : (inputEl instanceof File ? inputEl : null);
  if(!file) return;
  if(file.size > MAX_IMPORT_BYTES){
    toast('备份文件过大，已拒绝导入', 'error');
    if(inputEl && inputEl.value !== undefined) inputEl.value = '';
    return;
  }
  const reader = new FileReader();
  reader.onload = ()=>{
    try{
      const parsed = JSON.parse(String(reader.result || '{}'));
      const incoming = isPlainObject(parsed.state) ? parsed.state : parsed;
      if(!isPlainObject(incoming)) throw new Error('invalid');
      const nextState = sanitizeState(incoming);
      const summary = {
        days: nextState.studyDates.length,
        exercises: Object.keys(nextState.exerciseResults).length,
        errors: nextState.errors.filter(error=>!error.cleared).length,
        notes: nextState.reviewNotes.length,
        drafts: Object.keys(nextState.exerciseDrafts).length
      };
      const exportedAt = parsed.exportedAt ? formatDateTime(new Date(parsed.exportedAt).getTime()) : '未知';
      showInfoModal('确认导入备份', `
        <p class="info-text">来源：${escapeHtml(parsed.app || '未知文件')}</p>
        <p class="info-text">导出时间：${escapeHtml(exportedAt)}</p>
        <div class="info-grid">
          <span>学习天数</span><strong>${summary.days}</strong>
          <span>练习记录</span><strong>${summary.exercises}</strong>
          <span>错题</span><strong>${summary.errors}</strong>
          <span>复盘</span><strong>${summary.notes}</strong>
          <span>草稿</span><strong>${summary.drafts}</strong>
        </div>
        <p class="info-text danger-text">导入会覆盖当前全部学习记录，确定继续吗？</p>
      `, [
        {label:'取消', className:'btn btn-outline btn-sm'},
        {label:'确认导入', className:'btn btn-danger btn-sm', onClick:()=>{
          snapshot('pre-import');
          state = nextState;
          const saved = saveState();
          if(isPlainObject(parsed.sr)){
            const srResult = writeJSON(SR.KEY, parsed.sr);
            if(!srResult.ok) enterStorageFault(srResult, SR.KEY);
          }
          applyTheme();
          updateErrorBadge();
          renderHome();
          renderSettings();
          if(currentView === 'review') renderReview();
          if(currentView === 'errors') renderErrors();
          if(currentView === 'stats') renderStats();
          toast(saved ? '备份已导入' : '备份已载入，但写入本机失败，请立即导出', saved ? 'success' : 'error');
        }}
      ]);
    }catch(e){
      toast('备份文件格式不正确，导入失败', 'error');
    }finally{
      if(inputEl && inputEl.value !== undefined) inputEl.value = '';
    }
  };
  reader.onerror = ()=>{ toast('读取文件失败，请重试', 'error'); };
  reader.readAsText(file);
}

function collectDataStats(){
  const records = SR.load();
  const cardIds = new Set(getAllCards().map(card=>card.id));
  const skillIds = new Set();
  SKILL_DATA.forEach(type=>type.skills.forEach(skill=>skillIds.add(skill.id)));
  const orphanCards = Object.keys(records).filter(id=>!cardIds.has(id));
  const orphanResults = Object.keys(state.exerciseResults).filter(key=>{
    const sid = key.replace(/-\d+$/, '');
    return !skillIds.has(sid);
  });
  const size = measureState();
  return {
    studyDays: state.studyDates.length,
    exercises: Object.keys(state.exerciseResults).length,
    mastered: completedExerciseCount(),
    cards: SR.getReviewedCount(),
    errors: state.errors.filter(error=>!error.cleared).length,
    notes: state.reviewNotes.length,
    drafts: Object.keys(state.exerciseDrafts).length,
    mockExams: state.mockExams.length,
    lastBackup: state.lastBackupAt,
    orphanCards: orphanCards.length,
    orphanResults: orphanResults.length,
    bytes: size.bytes,
    chars: size.totalChars,
    savedAt: state.meta.savedAt,
    snapshotAt: state.meta.snapshotAt || getSnapshotAt(),
    prunedCount: state.meta.prunedCount,
    storageOk
  };
}

function runDataHealthCheck(){
  const stats = collectDataStats();
  const problems = [];
  if(!stats.storageOk) problems.push('浏览器 localStorage 不可用，刷新后记录会丢失');
  if(storageFault.active) problems.push('最近一次写入失败，已进入只读保护，请立即导出备份');
  if(stats.orphanCards) problems.push(`发现 ${stats.orphanCards} 条无法对应卡片的复习记录`);
  if(stats.orphanResults) problems.push(`发现 ${stats.orphanResults} 条无法对应技能练习的记录`);
  if(stats.prunedCount) problems.push(`已自动裁剪 ${stats.prunedCount} 条旧记录以腾出存储空间`);
  if(!stats.lastBackup) problems.push('还没有导出过备份');
  else if(Date.now() - stats.lastBackup > 30 * 86400000) problems.push('距离上次备份已超过 30 天');

  showInfoModal('数据体检', `
    <div class="info-grid">
      <span>学习天数</span><strong>${stats.studyDays}</strong>
      <span>练习记录</span><strong>${stats.exercises}</strong>
      <span>已掌握练习</span><strong>${stats.mastered}</strong>
      <span>复习卡片</span><strong>${stats.cards}</strong>
      <span>错题</span><strong>${stats.errors}</strong>
      <span>复盘记录</span><strong>${stats.notes}</strong>
      <span>未完成草稿</span><strong>${stats.drafts}</strong>
      <span>模考记录</span><strong>${stats.mockExams}</strong>
      <span>当前体积</span><strong>${formatBytes(stats.bytes)} · ${stats.chars} 码元</strong>
      <span>最近保存</span><strong>${stats.savedAt ? formatDateTime(stats.savedAt) : '尚未保存'}</strong>
      <span>上次快照</span><strong>${stats.snapshotAt ? formatDateTime(stats.snapshotAt) : '无'}</strong>
      <span>上次备份</span><strong>${stats.lastBackup ? formatDate(stats.lastBackup) : '从未'}</strong>
    </div>
    ${problems.length
      ? `<div class="health-issues"><div class="setting-label">需要关注</div>${problems.map(text=>`<div class="health-issue">• ${escapeHtml(text)}</div>`).join('')}</div>`
      : '<div class="health-ok">✓ 数据状态良好</div>'}
  `, [
    {label:'关闭', className:'btn btn-outline btn-sm'},
    {label:'立即备份', className:'btn btn-primary btn-sm', onClick:exportBackup}
  ]);
}

function exportErrorsMarkdown(){
  const errors = state.errors.filter(error=>!error.cleared);
  if(!errors.length){
    toast('当前没有未掌握的错题', 'info');
    return;
  }
  const lines = ['# 申论错题本', '', `- 导出时间：${formatDateTime(Date.now())}`, `- 错题数量：${errors.length}`, ''];
  errors.forEach((error, index)=>{
    lines.push(`## ${index+1}. ${error.errorType}`);
    lines.push('');
    lines.push(`**来源**：${error.source === 'card' ? '卡片复习' : '练习题'}`);
    lines.push('');
    lines.push(`**题目**：${error.question}`);
    lines.push('');
    if(error.userAnswer){
      lines.push('**我的答案**：');
      lines.push('');
      lines.push('> ' + error.userAnswer.replace(/\n/g, '\n> '));
      lines.push('');
    }
    lines.push('**参考答案**：');
    lines.push('');
    lines.push('> ' + String(error.refAnswer || '').replace(/\n/g, '\n> '));
    lines.push('');
    lines.push(`**已掌握次数**：${error.correctCount}/2 · **记录时间**：${formatDate(error.createdAt)}`);
    lines.push('');
  });
  const ok = downloadFile(`申论错题本-${todayKey()}.md`, lines.join('\n'), 'text/markdown;charset=utf-8');
  if(ok) toast('错题已导出为 Markdown', 'success');
}

function clearAllData(){
  askConfirm('清空全部数据', '将删除本机保存的全部练习、复习、错题和模考记录，且无法恢复。建议先导出备份。', ()=>{
    try{
      localStorage.removeItem(STORE_KEY);
      localStorage.removeItem(SR.KEY);
      localStorage.removeItem(SNAPSHOT_KEY);
    }catch(e){}
    state = sanitizeState({});
    storageFault.active = false;
    storageFault.recovered = false;
    multiTabNotice = false;
    renderStorageBanner();
    saveState();
    updateErrorBadge();
    applyTheme();
    renderHome();
    if(currentView === 'stats') renderStats();
    if(currentView === 'errors') renderErrors();
    if(currentView === 'review') renderReview();
    toast('数据已清空', 'success');
  }, '确认清空');
}

/* ============================================================
   使用引导 / PWA 更新
   ============================================================ */
function maybeShowOnboarding(){
  if(state.onboarded) return;
  const modal = $('onboarding-modal');
  if(!modal) return;
  const input = $('onboarding-start-date');
  if(input) input.value = state.startDate;
  setTimeout(()=>modal.classList.add('show'), 150);
}
function openGuide(){
  const modal = $('onboarding-modal');
  if(!modal) return;
  const input = $('onboarding-start-date');
  if(input) input.value = state.startDate;
  modal.classList.add('show');
}
function finishOnboarding(){
  const input = $('onboarding-start-date');
  if(input && isDateKey(input.value) && parseDateKey(input.value) <= startOfDay(new Date())){
    state.startDate = input.value;
  }
  state.onboarded = true;
  saveState();
  const modal = $('onboarding-modal');
  if(modal) modal.classList.remove('show');
  renderHome();
  toast('开始今天的训练吧 💪', 'success');
}
function skipOnboarding(){
  state.onboarded = true;
  saveState();
  const modal = $('onboarding-modal');
  if(modal) modal.classList.remove('show');
}

let updateBannerShown = false;
function showUpdateBanner(){
  if(updateBannerShown) return;
  updateBannerShown = true;
  const banner = $('update-banner');
  if(banner) banner.classList.remove('hidden');
}
function dismissUpdateBanner(){
  const banner = $('update-banner');
  if(banner) banner.classList.add('hidden');
}
function reloadForUpdate(){
  try{
    if('serviceWorker' in navigator && navigator.serviceWorker.controller){
      navigator.serviceWorker.controller.postMessage({type:'SKIP_WAITING'});
    }
  }catch(e){}
  setTimeout(()=>location.reload(), 300);
}

function setupUpdateChecks(){
  if(!('serviceWorker' in navigator)) return;
  if(location.protocol === 'file:') return;
  try{
    const hadController = Boolean(navigator.serviceWorker.controller);
    navigator.serviceWorker.register('./sw.js').catch(()=>{});
    navigator.serviceWorker.addEventListener('message', event=>{
      if(!event.data || event.data.type !== 'APP_UPDATED' || !hadController) return;
      let autoReloaded = false;
      try{ autoReloaded = sessionStorage.getItem('sl_auto_reload') === '1'; }catch(e){ autoReloaded = false; }
      if(!autoReloaded){
        try{ sessionStorage.setItem('sl_auto_reload', '1'); }catch(e){}
        location.reload();
        return;
      }
      showUpdateBanner();
    });
    navigator.serviceWorker.ready.then(registration=>{
      registration.addEventListener('updatefound', ()=>{
        const worker = registration.installing;
        if(!worker) return;
        worker.addEventListener('statechange', ()=>{
          if(worker.state === 'installed' && navigator.serviceWorker.controller) showUpdateBanner();
        });
      });
    }).catch(()=>{});
  }catch(e){}
}

/* ============================================================
   复制 / 键盘 / 全局事件
   ============================================================ */
function copyText(text, btn){
  const done = ()=>{
    if(btn){ btn.textContent = '已复制'; setTimeout(()=>{ btn.textContent = '复制'; }, 1200); }
    toast('已复制到剪贴板', 'success');
  };
  try{
    if(navigator.clipboard && navigator.clipboard.writeText){
      navigator.clipboard.writeText(text).then(done).catch(()=>fallbackCopy(text, done));
    }else{
      fallbackCopy(text, done);
    }
  }catch(e){ fallbackCopy(text, done); }
}
function fallbackCopy(text, done){
  try{
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    document.execCommand('copy');
    textarea.remove();
    done();
  }catch(e){ toast('复制失败，请手动选择文本', 'error'); }
}
/* 答案文本不进 HTML 属性，复制时直接从 DOM 读取 */
function copyCurrentRef(btn){
  const refEl = $('ex-ref');
  const domText = refEl && refEl.querySelector('.ref-text') ? refEl.querySelector('.ref-text').textContent : '';
  const fallback = currentSkill && currentSkill.exercises[currentExIdx] ? currentSkill.exercises[currentExIdx].ref : '';
  copyText(domText || fallback || '', btn);
}

/* 动态渲染的 HTML 只带 data-action / data-*，统一由 document 级委托分派 */
const ACTION_HANDLERS = {
  'open-skill': el => goToSkill(el.dataset.id),
  'open-deck': el => goToDeckReview(el.dataset.id),
  'start-deck': el => startDeckReview(el.dataset.id),
  'start-free-practice': () => switchView('practice'),
  'toggle-skill-type': el => toggleSkillType(el.dataset.id),
  'open-exercise': el => openExercise(Number(el.dataset.idx)),
  'copy-ref': el => copyCurrentRef(el),
  'filter-errors': el => filterErrors(el.dataset.filter, el),
  'mark-error-correct': el => markErrorCorrect(el.dataset.id),
  'remove-error': el => removeError(el.dataset.id),
  'focus-error': el => focusErrorFromPlan(el.dataset.id),
  'weekend-rate': el => weekendRate(el.dataset.id, el.dataset.correct === '1', Number(el.dataset.idx)),
  'show-weekend-ref': el => showWeekendRef(Number(el.dataset.idx)),
  'select-handbook-category': el => selectHandbookCategory(el.dataset.category),
  'export-backup': () => exportBackup(),
  'dismiss-storage-fault': () => dismissStorageFault(),
  'reload-page': () => location.reload(),
  'dismiss-multitab': () => { multiTabNotice = false; renderStorageBanner(); }
};
function handleAction(event){
  const target = event && event.target;
  if(!target || typeof target.closest !== 'function') return false;
  const el = target.closest('[data-action]');
  if(!el) return false;
  const handler = ACTION_HANDLERS[el.dataset.action];
  if(!handler) return false;
  if(el.dataset.stop === '1') event.stopPropagation();
  handler(el, event);
  return true;
}

function bindGlobalEvents(){
  if(document.addEventListener){
    document.addEventListener('keydown', event=>{
      if(currentView !== 'review' || !reviewActive) return;
      if(event.target && ['INPUT','TEXTAREA'].includes(event.target.tagName)) return;
      if(event.code === 'Space' || event.key === 'Enter'){
        event.preventDefault();
        flipCard();
      }else if(event.key === '1' || event.key === '2' || event.key === '3'){
        event.preventDefault();
        rateCard(Number(event.key));
      }
    });

    document.addEventListener('visibilitychange', ()=>{
      if(document.visibilityState === 'hidden' && practiceMode === 'exercise') flushDraftSave();
    });

    document.addEventListener('click', event=>{
      if(handleAction(event)) return;
      const overlay = event.target.classList && event.target.classList.contains('modal-overlay') ? event.target : null;
      if(overlay && overlay.id !== 'onboarding-modal') overlay.classList.remove('show');
    });
  }
  if(window.addEventListener){
    window.addEventListener('storage', event=>{
      if(!event.key || (event.key !== STORE_KEY && event.key !== SR.KEY)) return;
      if(storageFault.active || multiTabNotice) return;
      multiTabNotice = true;
      renderStorageBanner();
    });
    window.addEventListener('beforeunload', event=>{
      if(practiceMode === 'exercise') flushDraftSave();
      if(storageFault.active){
        event.preventDefault();
        event.returnValue = '';
      }
    });
  }
}

/* ============================================================
   初始化
   ============================================================ */
function init(){
  applyTheme();
  bindGlobalEvents();
  saveState();
  renderStorageBanner();
  updateErrorBadge();
  renderHome();
  renderSettings();
  setupUpdateChecks();
  maybeShowOnboarding();
  if(!storageOk){
    setTimeout(()=>toast('当前浏览器禁用了本地存储，学习记录无法保存', 'error', 5000), 800);
  }
}

if(typeof document !== 'undefined' && document.readyState === 'loading' && document.addEventListener){
  document.addEventListener('DOMContentLoaded', init);
}else{
  init();
}

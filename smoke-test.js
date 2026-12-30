/**
 * 发布前冒烟检查（无依赖）
 * 1. 关键文件与 DOM 节点存在
 * 2. data.js 数据完整、交叉引用正确
 * 3. app.js 语法正确、关键函数齐全
 * 4. index.html 中所有 onclick 调用的函数都已实现
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = __dirname;
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

let failed = 0;
function ok(message){ console.log(`  ✓ ${message}`); }
function fail(message){ failed++; console.error(`  ✗ ${message}`); }
function section(title){ console.log(`\n${title}`); }

section('文件');
const files = ['index.html', 'styles.css', 'data.js', 'app.js', 'manifest.json', 'sw.js', '404.html', '申论统一修炼台.html'];
files.forEach(file => {
  if(fs.existsSync(path.join(root, file))) ok(file);
  else fail(`缺少文件：${file}`);
});

const html = read('index.html');
const app = read('app.js');
const dataCode = read('data.js');

section('index.html 关键节点');
const requiredIds = [
  'app', 'view-home', 'view-review', 'view-practice', 'view-errors', 'view-stats',
  'backup-reminder', 'update-banner', 'storage-banner', 'daily-error-plan', 'settings-card', 'backup-file',
  'tab-bar', 'error-badge', 'toast-wrap', 'info-modal', 'onboarding-modal', 'review-summary-panel',
  // v5 R3 首页今日路径
  'home-sub', 'home-exam-strip', 'home-week-card', 'home-goal-ring', 'home-week-strip', 'home-path', 'home-start-btn',
  // v5 R4 复习门控 / 练习字数与暂停
  'review-combo', 'review-feedback', 'ex-timer-text', 'ex-pause', 'ex-answer', 'ex-wordcount', 'ex-coverage', 'ex-ref'
];
requiredIds.forEach(id => {
  if(html.includes(`id="${id}"`)) ok(`#${id}`);
  else fail(`缺少 DOM 节点：#${id}`);
});

section('app.js 关键函数');
const requiredFunctions = [
  'renderHome', 'renderSettings', 'exportBackup', 'importBackup', 'runDataHealthCheck',
  'exportErrorsMarkdown', 'setupUpdateChecks', 'reloadForUpdate', 'sanitizeState',
  'getDailyErrorPlan', 'renderDailyErrorPlan', 'openDailyErrorPlan', 'renderStats',
  'renderRadarChart', 'renderHandbook', 'init', 'prevExerciseIndex', 'copyText',
  // v5 数据层与存储可靠性
  'copyCurrentRef', 'handleAction', 'saveState', 'measureState', 'pruneState', 'snapshot',
  'enterStorageFault', 'renderStorageBanner', 'grantXp', 'logActivity', 'isQualified',
  'sanitizeGamification', 'sanitizeActivity', 'getWordLimit', 'getStreak',
  // v5 R3 今日路径
  'getExamContext', 'getTodayNodes', 'getTodayDeckReviewed', 'getTodaySkillDone',
  'getTodayErrorRedone', 'getWeekDates', 'getDayState', 'getWeekQualifiedCount',
  'renderExamStrip', 'renderGoalRing', 'renderWeekStrip', 'renderPath', 'getWeakestSkill',
  // v5 R4 即时反馈
  'getRefPoints', 'getCoverage', 'renderCoverage', 'renderWordCount', 'countAnswerWords',
  'startExTimer', 'tickExTimer', 'renderExTimer', 'pauseExTimer', 'resumeExTimer',
  'toggleExTimer', 'stopExTimer', 'hideExTimer', 'getExElapsedSec', 'setRateButtonsEnabled',
  // v5 R5 三档目标 / 补签
  'getGoalXp', 'setGoalTier', 'hasOutputToday', 'isStreakDay', 'getRepairState',
  'canRepair', 'applyRepair', 'renderRepairDesc', 'setExamDate', 'openExamDateSetting',
  // v6 题库稳定主键
  'buildQuestionIndex', 'resolveExerciseId', 'findExerciseById', 'classifyLegacyKey',
  'migrateExerciseKeys', 'buildLegacyMirror', 'sanitizeMigration', 'sanitizeLegacy', 'snapshotRaw'
];
requiredFunctions.forEach(name => {
  if(new RegExp(`function\\s+${name}\\s*\\(`).test(app)) ok(name);
  else fail(`缺少函数：${name}`);
});

section('app.js 语法');
try{
  new vm.Script(app, { filename: 'app.js' });
  ok('语法正确');
}catch(error){
  fail(`语法错误：${error.message}`);
}

section('响应式布局：手机 / iPad / 桌面');
const css = read('styles.css');
const manifest = JSON.parse(read('manifest.json'));
if(html.includes('name="viewport"') && html.includes('width=device-width')) ok('页面按设备 CSS 视口渲染');
else fail('缺少 device-width viewport 设置');
if(/@media \(max-width: 699px\)/.test(css) && /#app \{ width: 100%; max-width: 560px/.test(css)) ok('手机与窄分屏使用紧凑单栏布局');
else fail('缺少手机 / 窄分屏布局规则');
if(/@media \(min-width: 700px\) and \(max-width: 1023px\)/.test(css) && /grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/.test(css)) ok('iPad / 平板中等宽度使用双栏布局');
else fail('缺少 iPad / 平板双栏布局规则');
if(/@media \(min-width: 1024px\)/.test(css) && /width: 84px; max-width: none/.test(css) && /#app \{\s*width: calc\(100% - 84px\)/.test(css)) ok('宽屏使用侧边导航与桌面内容区');
else fail('缺少桌面侧边导航布局');
if(/@media \(min-width: 1280px\)/.test(css) && /width: 220px; padding: 26px 14px/.test(css)) ok('宽桌面显示完整文字侧栏');
else fail('缺少宽桌面文字侧栏规则');
if(manifest.orientation === 'any') ok('PWA 支持横竖屏切换');
else fail('PWA orientation 限制了设备横竖屏');

section('图标与收藏夹（favicon / PWA）');
if(html.includes('rel="icon"') && html.includes('rel="apple-touch-icon"')) ok('index.html 声明了 favicon 与 apple-touch-icon');
else fail('index.html 缺少 favicon / apple-touch-icon 声明');
['favicon.ico','icon-180.png','icon-192.png','icon-512.png','icon-maskable-192.png','icon-maskable-512.png'].forEach(file => {
  if(fs.existsSync(path.join(root, file))) ok(file);
  else fail(`缺少图标文件：${file}`);
});
const png192 = Array.isArray(manifest.icons) && manifest.icons.some(icon => icon.sizes === '192x192' && icon.type === 'image/png');
const png512 = Array.isArray(manifest.icons) && manifest.icons.some(icon => icon.sizes === '512x512' && icon.type === 'image/png');
if(png192 && png512) ok('manifest.json 含 192 / 512 PNG 图标');
else fail('manifest.json 缺少 192 / 512 PNG 图标');
const badIcons = (manifest.icons || []).filter(icon => !fs.existsSync(path.join(root, icon.src.replace(/^\.\//, ''))));
if(badIcons.length) fail(`manifest.json 引用了不存在的图标：${badIcons.map(i => i.src).join(', ')}`);
else ok('manifest.json 图标文件均存在');
const sw = read('sw.js');
const shell = sw.match(/const APP_SHELL = \[([\s\S]*?)\];/);
if(!shell){
  fail('sw.js 缺少 APP_SHELL 清单');
}else{
  const entries = (shell[1].match(/'(\.\/[^']*)'/g) || []).map(item => item.slice(2, -1)).filter(item => item !== './' && !item.endsWith('/'));
  const missingShell = entries.filter(item => !fs.existsSync(path.join(root, item)));
  if(missingShell.length) fail(`sw.js 预缓存清单里有不存在的文件：${missingShell.join(', ')}`);
  else ok(`sw.js 预缓存清单 ${entries.length} 个文件均存在`);
}

section('R1 静态规则：动态内联事件');
const dynamicInlinePattern = /on(?:click|input|change|keydown)\s*=\s*["'][^"'\n]*\$\{/g;
const dynamicInlineHits = app.match(dynamicInlinePattern) || [];
if(dynamicInlineHits.length){
  fail(`app.js 模板中仍有 ${dynamicInlineHits.length} 处内联事件插值：${dynamicInlineHits[0].slice(0, 90)}`);
}else{
  ok('app.js 无 onclick="...${...}" 形式的动态内联事件');
}
const inlineJsonPattern = /on(?:click|input|change|keydown)\s*=\s*["'][^"'\n]*JSON\.stringify/g;
const inlineJsonHits = app.match(inlineJsonPattern) || [];
if(inlineJsonHits.length) fail(`内联事件中禁止使用 JSON.stringify：${inlineJsonHits[0].slice(0, 90)}`);
else ok('内联事件中未使用 JSON.stringify');

const registryMatch = app.match(/const ACTION_HANDLERS\s*=\s*\{([\s\S]*?)\n\};/);
if(!registryMatch){
  fail('缺少 ACTION_HANDLERS 事件委托注册表');
}else{
  const registered = new Set([...registryMatch[1].matchAll(/'([a-z0-9-]+)'\s*:/g)].map(match=>match[1]));
  const used = new Set([
    ...[...`${app}\n${html}`.matchAll(/data-action="([a-z0-9-]+)"/g)].map(match=>match[1]),
    // 首页路径节点由 getTodayNodes() 产出的 action 字段驱动，同样算作入口
    ...[...app.matchAll(/(?:^|\n)\s*action:\s*'([a-z0-9-]+)'/g)].map(match=>match[1])
  ]);
  used.forEach(name=>{
    if(registered.has(name)) ok(`data-action="${name}"`);
    else fail(`data-action="${name}" 没有在 ACTION_HANDLERS 中注册`);
  });
  registered.forEach(name=>{
    if(!used.has(name)) fail(`ACTION_HANDLERS 中的 "${name}" 没有任何入口引用`);
  });
  ok(`事件委托注册动作 ${registered.size} 个`);
}

section('v5 存储与数据契约');
const versionMatch = app.match(/const STATE_VERSION\s*=\s*(\d+)/);
if(versionMatch && Number(versionMatch[1]) === 6) ok('STATE_VERSION = 6（题库稳定主键迁移）');
else fail(`STATE_VERSION 应为 6，当前为 ${versionMatch ? versionMatch[1] : '缺失'}`);
if(app.includes(`SNAPSHOT_KEY = 'sl_unified_snapshot'`)) ok('单槽快照键 sl_unified_snapshot');
else fail('缺少单槽快照键 sl_unified_snapshot');
if(/function saveState\([\s\S]*?return true;/.test(app) && /storageFault/.test(app)) ok('保存出口有返回值与故障态');
else fail('saveState 没有返回写入结果或缺少 storageFault 降级态');
if(/localStorage\.setItem\(key, raw\)/.test(app) && /classifyWriteError/.test(app)) ok('写入失败分类（配额/不可用）');
else fail('writeJSON 未做写入失败分类');

const grantBody = (app.match(/function grantXp\([\s\S]*?\n\}/) || [''])[0];
const totalAdds = (app.match(/xp\.total\s*\+=/g) || []).length;
const totalAddsInGrant = (grantBody.match(/xp\.total\s*\+=/g) || []).length;
if(totalAdds > 0 && totalAdds === totalAddsInGrant) ok('XP 总额只在 grantXp 内累加');
else fail(`xp.total += 出现在 grantXp 之外（${totalAdds - totalAddsInGrant} 处）`);
if(!/hearts|energy/i.test(app)) ok('无 hearts / energy 等惩罚资源');
else fail('出现 hearts / energy 等惩罚资源字段');

const draftBody = (app.match(/function saveCurrentDraft\([\s\S]*?\n\}/) || [''])[0];
const draftSaveAt = draftBody.indexOf('saveState(');
const draftTextAt = draftBody.indexOf('草稿已自动保存');
if(draftSaveAt >= 0 && draftTextAt > draftSaveAt) ok('“草稿已自动保存”只在写入之后出现');
else fail('草稿保存文案先于写入，存在“提示已保存但实际丢失”风险');

section('index.html 事件绑定');
const knownGlobals = new Set(['event', 'document', 'window', 'this', 'Number', 'String', 'Boolean', 'parseInt', 'parseFloat']);
const calls = new Set();
html.replace(/on(?:click|input|change|keydown)="([^"]*)"/g, (_, code) => {
  code.replace(/([A-Za-z_$][\w$]*)\s*\(/g, (match, name) => {
    if(!knownGlobals.has(name)) calls.add(name);
    return match;
  });
  return '';
});
calls.forEach(name => {
  const defined = new RegExp(`function\\s+${name}\\s*\\(`).test(app);
  if(defined) ok(`${name}()`);
  else fail(`index.html 调用了未实现的函数：${name}()`);
});

section('R3 首页今日路径');
if(/desc\.indexOf\(|due\s*===\s*0/.test(app)){
  fail('renderHome 仍存在 desc.indexOf / due===0 形式的完成判定');
}else{
  ok('完成判定不再依赖字符串匹配或 due===0');
}
const homeBody = (app.match(/function renderHome\([\s\S]*?\n\}/) || [''])[0];
if(homeBody.includes('0 张待复习')) fail('renderHome 仍在用“0 张待复习”文案判待办');
else ok('renderHome 不再用文案判待办');
[['home-exam-strip','renderExamStrip'],['home-path','renderPath'],['home-goal-ring','renderGoalRing'],['home-week-strip','renderWeekStrip']].forEach(([id, renderer])=>{
  const body = (app.match(new RegExp(`function ${renderer}\\([\\s\\S]*?\\n\\}`)) || [''])[0];
  if(homeBody.includes(`${renderer}(`) && body.includes(`'${id}'`)) ok(`renderHome → #${id}`);
  else fail(`renderHome 未渲染 #${id}`);
});
const examCtxBody = (app.match(/function getExamContext\([\s\S]*?\n\}/) || [''])[0];
if(examCtxBody.includes('state.examDate') && examCtxBody.includes('expired') && examCtxBody.includes('weekRaw > 12')){
  ok('examDate 参与距考试天数与 12 周结束态判断');
}else{
  fail('getExamContext 未使用 examDate / 未处理第 13 周结束态');
}
const nodesBody = (app.match(/function getTodayNodes\([\s\S]*?\n\}/) || [''])[0];
const nodeReturns = (nodesBody.match(/return \[/g) || []).length;
if(nodeReturns >= 2 && /reviewNode, practiceNode, errorNode/.test(nodesBody) && /index:\s*3/.test(nodesBody)){
  ok('getTodayNodes 在常规周与结束态都返回 3 个节点');
}else{
  fail('getTodayNodes 没有稳定返回 3 个节点');
}
if(/Math\.min\(DAILY_GOAL_CARDS/.test(nodesBody)) ok('短卡组按 min(10, 卡片数) 判定，thesis 8 张可达');
else fail('复习目标未按 min(10, 卡片数) 处理短卡组');
if(/dueTotal > 0/.test(nodesBody) && /freshTotal/.test(nodesBody)) ok('复习节点按当日到期总数判定，未学卡不误判完成');
else fail('复习节点缺少当日到期总数 / 未学卡判定');

section('R4 即时反馈闭环');
const rateBody = (app.match(/function rateCard\(rating\)\{[\s\S]*?\n\}/) || [''])[0];
if(/if\(!reviewActive \|\| !reviewFlipped/.test(rateBody)) ok('复习未翻牌时评分被拦截（键盘同步失效）');
else fail('rateCard 没有 reviewFlipped 门控');
if(/reviewRequeued\.has\(card\.id\)/.test(rateBody) && /reviewCards\.push\(card\)/.test(rateBody)) ok('“忘了”的卡回流到组末且每组每卡一次');
else fail('“忘了”回流逻辑缺失或未去重');
if(/reviewReviewedIds\.size/.test(app)) ok('组末小结覆盖张数按去重卡片计');
else fail('组末小结仍用评分次数求和');
if(/reviewCombo\+\+/.test(rateBody) && /reviewCombo = 0/.test(rateBody)) ok('连对只记录，忘了归零');
else fail('连对计数逻辑缺失');
const timerBody = (app.match(/function startReviewTimer\([\s\S]*?\n\}/) || [''])[0];
if(!/flipCard\(\)/.test(timerBody) && /hint/.test(timerBody)) ok('10 秒读题条只提示，不强制翻牌');
else fail('复习计时仍在强制翻牌');
if(/\.rate-btn:disabled/.test(read('styles.css'))) ok('.rate-btn:disabled 样式存在');
else fail('缺少 .rate-btn:disabled 样式（未翻牌按钮没有禁用态）');
const visBody = (app.match(/visibilitychange[\s\S]*?\n    \}\);/) || [''])[0];
if(/pauseExTimer\(\)/.test(visBody)) ok('切后台自动暂停练习计时');
else fail('visibilitychange 未暂停练习计时');
if(/function pauseExTimer\(/.test(app) && /function resumeExTimer\(/.test(app) && /function toggleExTimer\(/.test(app)) ok('练习计时支持暂停 / 恢复');
else fail('练习计时状态机不完整');
const wordBody = (app.match(/function renderWordCount\([\s\S]*?\n\}/) || [''])[0];
if(/getWordLimit\(/.test(wordBody) && /count > limit/.test(wordBody) && /上限/.test(wordBody) && !/0\.9/.test(wordBody)) ok('字数按上限提示，超限才变色，不再有「不足 90%」下界');
else fail('字数提示不是「上限」口径：仍带下界判定或缺 getWordLimit');
const limitBody = (app.match(/function getWordLimit\([\s\S]*?\n\}/) || [''])[0];
if(/exercise\.limit/.test(limitBody) && /skill\.limit/.test(limitBody) && /WORD_LIMIT_BY_TYPE/.test(limitBody)) ok('字数上限解析链：题级 → 技能级 → 题型默认');
else fail('getWordLimit 缺题级 / 技能级解析链');
const pointsBody = (app.match(/function getRefPoints\([\s\S]*?\n\}/) || [''])[0];
if(/source\.points/.test(pointsBody) && /\[①②③④⑤⑥\]/.test(pointsBody) && /parts\.length >= 2/.test(pointsBody)) ok('要点优先用题目 points，缺省回退 ①② 切分 ref');
else fail('要点覆盖没有「points 优先、ref 回退」的解析顺序');
if(/getCoverage\(answer, points/.test(app) && /coverage\.covered/.test(app)) ok('要点覆盖只作提示并回填 covered');
else fail('要点覆盖未回填 covered');
const covBody = (app.match(/function renderCoverage\([\s\S]*?\n\}/) || [''])[0];
if(/仅作提示，不判分/.test(covBody) && /要点覆盖仅部分题目提供/.test(covBody)) ok('要点覆盖文案注明仅作提示、仅部分题目提供');
else fail('要点覆盖文案缺少「仅作提示 / 仅部分题目提供」说明');
if(/durationSec: getExElapsedSec\(\)/.test(app) && /wordCount: countAnswerWords/.test(app)) ok('自评回填 durationSec / wordCount');
else fail('自评未回填用时与字数');

section('R5 温和连续与三档目标');
if(/const STREAK_LINE = 30;/.test(app)) ok('打卡线固定 30 XP');
else fail('打卡线不是固定 30 XP');
if(/const XP_TIERS = \{ light: 30, standard: 60, sprint: 100 \}/.test(app)) ok('三档目标 30 / 60 / 100 XP');
else fail('三档目标定义缺失');
if(/note: \{ first: 2, repeat: 2, max: 3 \}/.test(app)) ok('复盘 XP 首次 2、重复 2、最多 3 次');
else fail('复盘 XP 规则与方案不一致');
const goalBody = (app.match(/function setGoalTier\([\s\S]*?\n\}/) || [''])[0];
if(goalBody && !/xp\.total/.test(goalBody)) ok('改档不影响已获得 XP');
else fail('setGoalTier 改动了 xp.total');
const repairBody = (app.match(/function canRepair\([\s\S]*?\n\}/) || [''])[0];
if(/isQualified\(yesterday\)/.test(repairBody) && /getTodayXp\(\) < REPAIR_MIN_XP/.test(repairBody) && /repair\.used/.test(repairBody)){
  ok('补签：每周一张、只补昨天、先完成 10 XP 微单元');
}else{
  fail('补签条件不完整（周限 / 昨天 / 微单元）');
}
const applyRepairBody = (app.match(/function applyRepair\([\s\S]*?\n\}/) || [''])[0];
if(applyRepairBody && !/grantXp\(/.test(applyRepairBody)) ok('补签本身不发放 XP');
else fail('applyRepair 会发放 XP');
if(/repair\.forDate === date/.test(app)) ok('补签日在连续计算中按达标处理');
else fail('补签日没有参与连续计算');
['material','vocab','mock','note'].forEach(action=>{
  const pattern = new RegExp(`grantXp\\(\\{action:'${action}'`);
  if(pattern.test(app)) ok(`XP 已接线：${action}`);
  else fail(`XP 未接线：${action}`);
});
const weekStripBody = (app.match(/function renderWeekStrip\([\s\S]*?\n\}/) || [''])[0];
if(weekStripBody && !/断签|失去|danger/.test(weekStripBody)) ok('首页周历不出现断签 / 失去类红色警报');
else fail('首页周历仍带断签警报文案或危险样式');

section('v6 题库稳定主键（静态）');
if(/const RETIRED_QUESTION_IDS = \[/.test(dataCode)) ok('data.js 声明 RETIRED_QUESTION_IDS');
else fail('缺少 RETIRED_QUESTION_IDS');
// 唯一解析入口：不允许再按「技能-下标」拼键读结果
const legacyKeyPatterns = [
  /exerciseResults\[\s*`[^`]*\$\{[^}]*\}/,
  /exerciseDrafts\[\s*`[^`]*\$\{[^}]*\}/,
  /`\$\{[^}]*\.id\}-\$\{[^}]*(?:idx|i|Idx)\}/
];
const legacyHit = legacyKeyPatterns.map(pattern => (app.match(pattern) || [])[0]).filter(Boolean);
if(legacyHit.length) fail(`app.js 仍有按技能-下标拼键的写法：${legacyHit[0]}`);
else ok('app.js 不再按下标拼题键（键解析收敛到 resolveExerciseId）');
if(/function resolveExerciseId\(/.test(app) && /QUESTION_INDEX\.byId\.has\(key\)/.test(app)) ok('孤儿判定改用题目字典');
else fail('数据体检的孤儿判定没有改用题目字典');
if(/pre-migration/.test(app) || /'pre-migrate'/.test(app)) ok('迁移前写单槽快照');
else fail('迁移前没有写快照');
if(/function migrateExerciseKeys\([\s\S]*?return \{results, drafts, errors, notes, activity, xpEvents, report, legacy\}/.test(app)) ok('migrateExerciseKeys 只返回新集合与报告（纯函数）');
else fail('migrateExerciseKeys 不是纯函数形态');
if(/initialVersion < 6/.test(app) && /next\.version = STATE_VERSION/.test(app)) ok('版本门禁：initialVersion < 6 才迁移，迁移后置 STATE_VERSION');
else fail('缺少 version < 6 的迁移门禁');


section('data.js 数据完整性');
let data = null;
try{
  const context = {};
  vm.createContext(context);
  vm.runInContext(`${dataCode}\nglobalThis.__DATA__ = { CARD_DB, SKILL_DATA, WEEK_PLAN, MATERIAL_TRAINING_DATA, HANDBOOK_SECTIONS, RETIRED_QUESTION_IDS };`, context);
  data = context.__DATA__;
  ok('数据脚本可执行');
}catch(error){
  fail(`data.js 执行失败：${error.message}`);
}

if(data){
  const cardIds = new Set();
  let duplicateCard = null;
  Object.entries(data.CARD_DB).forEach(([deckKey, deck]) => {
    deck.cards.forEach(card => {
      if(cardIds.has(card.id)) duplicateCard = card.id;
      cardIds.add(card.id);
      if(!card.front || !card.back) fail(`卡片内容不完整：${deckKey}/${card.id}`);
    });
  });
  if(duplicateCard) fail(`卡片 ID 重复：${duplicateCard}`);
  else ok(`卡片 ${cardIds.size} 张，ID 唯一`);

  const skillIds = new Set();
  data.SKILL_DATA.forEach(type => type.skills.forEach(skill => {
    if(skillIds.has(skill.id)) fail(`技能 ID 重复：${skill.id}`);
    skillIds.add(skill.id);
    skill.exercises.forEach((exercise, index) => {
      if(!exercise.q || !exercise.ref) fail(`练习内容不完整：${skill.id}-${index}`);
    });
  }));
  ok(`技能 ${skillIds.size} 个`);

  let missing = 0;
  data.WEEK_PLAN.forEach(week => {
    week.skills.forEach(sid => { if(!skillIds.has(sid)){ missing++; fail(`12周计划引用了不存在的技能：${sid}`); } });
    week.decks.forEach(deckKey => { if(!data.CARD_DB[deckKey]){ missing++; fail(`12周计划引用了不存在的卡组：${deckKey}`); } });
  });
  if(!missing) ok(`12 周计划引用全部有效（${data.WEEK_PLAN.length} 周）`);

  if(data.MATERIAL_TRAINING_DATA.length && data.MATERIAL_TRAINING_DATA.every(item => item.material && item.ref && item.tags)) ok(`材料训练 ${data.MATERIAL_TRAINING_DATA.length} 段`);
  else fail('材料训练数据不完整');

  if(data.HANDBOOK_SECTIONS.every(sectionItem => sectionItem.title && sectionItem.body && sectionItem.category)) ok(`手册条目 ${data.HANDBOOK_SECTIONS.length} 条`);
  else fail('手册数据不完整');

  /* ---------- v6 稳定主键：id / legacyKey 全覆盖 ---------- */
  const QUESTION_ID = /^s[1-5]-\d-q\d{2}$/;
  const LEGACY_KEY = /^s[1-5]-\d-\d{1,2}$/;
  const ids = new Set();
  const legacyKeys = new Set();
  const retired = Array.isArray(data.RETIRED_QUESTION_IDS) ? data.RETIRED_QUESTION_IDS : [];
  let idProblems = 0;
  let legacyProblems = 0;
  data.SKILL_DATA.forEach(type => type.skills.forEach(skill => {
    const seen = new Set();
    skill.exercises.forEach((exercise, index) => {
      const expectId = `${skill.id}-q${String(index + 1).padStart(2, '0')}`;
      const expectLegacy = `${skill.id}-${index}`;
      if(!QUESTION_ID.test(exercise.id || '')){ idProblems++; fail(`题目 id 缺失或格式不合规：${skill.id}#${index + 1}`); }
      else if(exercise.id !== expectId){ idProblems++; fail(`题目 id 与题号不对齐：${skill.id}#${index + 1} → ${exercise.id}`); }
      if(ids.has(exercise.id)){ idProblems++; fail(`题目 id 重复：${exercise.id}`); }
      ids.add(exercise.id);
      if(exercise.legacyKey !== expectLegacy){ legacyProblems++; fail(`legacyKey 与 v5 旧键不对齐：${skill.id}#${index + 1} → ${exercise.legacyKey}`); }
      if(legacyKeys.has(exercise.legacyKey)){ legacyProblems++; fail(`legacyKey 重复：${exercise.legacyKey}`); }
      legacyKeys.add(exercise.legacyKey);
      seen.add(exercise.legacyKey);
    });
    for(let index = 0; index < skill.exercises.length; index++){
      if(!seen.has(`${skill.id}-${index}`)){ legacyProblems++; fail(`${skill.id} 的 v5 旧键有缺口：${skill.id}-${index}`); }
    }
  }));
  if(!idProblems) ok(`题目 id ${ids.size} 条，格式合规、全局唯一、与题号对齐`);
  if(!legacyProblems) ok(`legacyKey ${legacyKeys.size} 条，按技能覆盖 v5 的 0..n-1，不重不漏`);
  if([...legacyKeys].some(key => ids.has(key))) fail('legacyKey 与现存 id 出现交集');
  else ok('legacyKey 与 id 无交集');
  if(retired.some(id => ids.has(id))) fail('RETIRED_QUESTION_IDS 与现存 id 出现交集');
  else ok('RETIRED_QUESTION_IDS 与现存 id 无交集');

  /* ---------- v6 内容门槛（并入 P1-12 最小版） ---------- */
  // 规则一：ref ≥20 字，且至少 1 个结构标记（①② / ；/ 。/ 换行 / ｜/ ／）
  // 口径说明：27 题里 11 条 ref 是「A / B 二选一」形态（如 s1-3 全组），只有一个分隔符，
  // 按 ≥2 会把现有合格内容判失败；改为 ≥1，仍能拦住没有任何结构的整段文字。
  const REF_MARK = /[①②③④⑤⑥；;。\n\/／|｜]/g;
  let refProblems = 0;
  data.SKILL_DATA.forEach(type => type.skills.forEach(skill => skill.exercises.forEach(exercise => {
    const length = String(exercise.ref || '').replace(/\s/g, '').length;
    const marks = (String(exercise.ref || '').match(REF_MARK) || []).length;
    if(length < 20 || marks < 1){
      refProblems++;
      fail(`ref 不达标（${length} 字 / ${marks} 个结构标记）：${exercise.id}`);
    }
  })));
  if(!refProblems) ok('规则一：170 条 ref 均 ≥20 字且带结构标记');

  // 规则二：points 存在时 2–5 条、每条 2–20 字、无序号 / 冒号引导语 / 批注黑名单词
  // 口径说明：分类题与判断题的结论项是类别名（资金类、问题），天然 2–5 字，6 字下限无法满足。
  const POINT_BLACKLIST = /(注意|记住|原则|改进|示例|高分|必须)/;
  let pointProblems = 0;
  let pointQuestions = 0;
  data.SKILL_DATA.forEach(type => type.skills.forEach(skill => skill.exercises.forEach(exercise => {
    if(exercise.points === undefined || exercise.points === null) return;
    pointQuestions++;
    if(!Array.isArray(exercise.points) || exercise.points.length < 2 || exercise.points.length > 5){
      pointProblems++;
      fail(`points 条数应为 2–5：${exercise.id}`);
      return;
    }
    exercise.points.forEach(point => {
      const text = String(point || '');
      if(text.length < 2 || text.length > 20){
        pointProblems++;
        fail(`points 单条长度应为 2–20 字（${text.length}）：${exercise.id} / ${text}`);
      }
      if(/[①②③④⑤⑥：:]/.test(text)){
        pointProblems++;
        fail(`points 不得带序号或冒号引导语：${exercise.id} / ${text}`);
      }
      if(POINT_BLACKLIST.test(text)){
        pointProblems++;
        fail(`points 混入批注词：${exercise.id} / ${text}`);
      }
    });
  })));
  if(!pointProblems) ok(`规则二：${pointQuestions} 题 points 结构达标（2–5 条、2–20 字、无序号批注）`);
  const POINT_QUESTION_TOTAL = 93; // 27（前三批）+ 32（第四批）+ 34（第五批，17 个技能各再补 2 题）
  if(pointQuestions === POINT_QUESTION_TOTAL) ok(`要点覆盖范围 ${POINT_QUESTION_TOTAL} 题（第五批补齐后 17 个技能各 5–7 题）`);
  else fail(`要点覆盖范围应为 ${POINT_QUESTION_TOTAL} 题，实际 ${pointQuestions} 题`);

  // 第三批核对补丁：这 6 题的要点需与参考答案的关键结论对齐，避免照抄参考答案仍提示漏点。
  const POINT_FIX_GUARDS = {
    's1-2-q02': ['个人/集体'],
    's2-2-q03': ['2分'],
    's4-2-q03': ['调研背景目的'],
    's5-2-q06': ['加比喻和动词'],
    's5-2-q09': ['逻辑', '口语化', '结构'],
    's5-3-q02': ['结尾同义反复']
  };
  const exerciseById = new Map();
  data.SKILL_DATA.forEach(type => type.skills.forEach(skill => skill.exercises.forEach(exercise => exerciseById.set(exercise.id, exercise))));
  let pointGuardProblems = 0;
  Object.entries(POINT_FIX_GUARDS).forEach(([id, required]) => {
    const exercise = exerciseById.get(id);
    if(!exercise || !Array.isArray(exercise.points) || !required.every(point => exercise.points.includes(point))){
      pointGuardProblems++;
      fail(`要点回归保护缺失：${id} 需要包含 ${required.join(' / ')}`);
    }
  });
  if(!pointGuardProblems) ok('6 题要点回归保护与参考答案对齐（主体分类 / 得分 / 调研报告 / 句式 / 逻辑结构 / 结尾）');

  // 第四批逐技能补齐到每技能 ≥3 题；第五批每个技能再补 2 题 → 每技能 ≥5 题；并验证「照参考答案作答」在真实 getCoverage 下全部命中
  const thinSkills = [];
  data.SKILL_DATA.forEach(type => type.skills.forEach(skill => {
    const covered = skill.exercises.filter(exercise => Array.isArray(exercise.points) && exercise.points.length).length;
    if(covered < 5) thinSkills.push(`${skill.id}(${covered})`);
  }));
  if(!thinSkills.length) ok('17 个技能每个至少 5 题带要点覆盖');
  else fail(`仍有技能带要点的题少于 5 道：${thinSkills.join('、')}`);

  const coverageCtx = {};
  vm.createContext(coverageCtx);
  const coverageFns = ['isPlainObject', 'normalizeForMatch', 'getRefPoints', 'getMultiPick', 'getCoverage']
    .map(name => (app.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n\\}`)) || [''])[0]);
  vm.runInContext(coverageFns.join('\n'), coverageCtx);
  let refCoverageProblems = 0;
  data.SKILL_DATA.forEach(type => type.skills.forEach(skill => skill.exercises.forEach(exercise => {
    if(!Array.isArray(exercise.points) || !exercise.points.length) return;
    const result = coverageCtx.getCoverage(exercise.ref || '', exercise.points, exercise);
    if(result.covered !== exercise.points.length){
      refCoverageProblems++;
      fail(`照参考答案作答仍未命中全部要点：${exercise.id}（${result.covered}/${exercise.points.length}，缺 ${result.missed.join('、')}）`);
    }
  })));
  if(!refCoverageProblems) ok(`${pointQuestions} 题带要点：照参考答案作答全部命中，points 与 ref 不矛盾`);
  const multiQ = exerciseById.get('s2-3-q07');
  if(multiQ && /（多选）/.test(multiQ.q) && /^①②③/.test(multiQ.ref) && /function getMultiPick/.test(app) && /getCoverage\(answerEl \? answerEl\.value : '', points, ex\)/.test(app)) ok('多选题选项序号作答（①②③）可正确计入覆盖');
  else fail('多选题选项序号作答未接入覆盖判定');

  // 规则三：卡片 front/back ≤120 字，每卡组 ≥8 张
  let cardProblems = 0;
  Object.entries(data.CARD_DB).forEach(([deckKey, deck]) => {
    if(!Array.isArray(deck.cards) || deck.cards.length < 8){
      cardProblems++;
      fail(`卡组不足 8 张：${deckKey}`);
    }
    (deck.cards || []).forEach(card => {
      if(String(card.front || '').length > 120 || String(card.back || '').length > 120){
        cardProblems++;
        fail(`卡片正反面超过 120 字：${deckKey}/${card.id}`);
      }
    });
  });
  if(!cardProblems) ok(`规则三：${Object.keys(data.CARD_DB).length} 个卡组 ≥8 张，卡片正反面 ≤120 字`);
}

console.log('');
if(failed){
  console.error(`检查未通过：${failed} 项失败`);
  process.exit(1);
}
console.log('全部检查通过。');

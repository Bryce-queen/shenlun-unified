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
  'backup-reminder', 'update-banner', 'daily-error-plan', 'settings-card', 'backup-file',
  'tab-bar', 'error-badge', 'toast-wrap', 'info-modal', 'onboarding-modal', 'review-summary-panel'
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
  'renderRadarChart', 'renderHandbook', 'init', 'prevExerciseIndex', 'copyText'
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

section('data.js 数据完整性');
let data = null;
try{
  const context = {};
  vm.createContext(context);
  vm.runInContext(`${dataCode}\nglobalThis.__DATA__ = { CARD_DB, SKILL_DATA, WEEK_PLAN, MATERIAL_TRAINING_DATA, HANDBOOK_SECTIONS };`, context);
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
}

console.log('');
if(failed){
  console.error(`检查未通过：${failed} 项失败`);
  process.exit(1);
}
console.log('全部检查通过。');

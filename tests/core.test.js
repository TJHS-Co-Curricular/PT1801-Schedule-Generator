'use strict';
// 核心逻辑测试（node --test）：只用合成资料和程序算出来的结果
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const C = require('../js/core.js').core;

const ROOT = path.join(__dirname, '..');

// 合成一个 PT1801 文件（结构照设备导出的格式，内容是假的）
function fakeDevice(schedules) {
  return { deviceConfig: { deviceInfo: { deviceName: 'TEST', firmwareVersion: '0.00' } }, schedules: schedules };
}
function fakeSchedule(id, hhmm, days, music) {
  const m = C.parseTime(hhmm);
  return { id, title: hhmm.replace(':', '.'), lastModified: 1, timestamp: m * 60, recurrence: days, occurrence: 0,
    autoResetDryContacts: true, autoResetZoneSelector: true, target: 0,
    tasks: [{ taskType: 3, taskData: C.encodeMusic(music, 0) }] };
}

test('parseTime 接受 0800 / 08:00 / 8:00，拒绝错的', () => {
  assert.strictEqual(C.parseTime('0800'), 480);
  assert.strictEqual(C.parseTime('08:00'), 480);
  assert.strictEqual(C.parseTime('8:05'), 485);
  assert.strictEqual(C.parseTime('2400'), null);
  assert.strictEqual(C.parseTime('08:60'), null);
  assert.strictEqual(C.parseTime('abc'), null);
});

test('08:00 开始：时间表和原 script.js 一样（维护者定）', () => {
  const tt = C.buildTimetable(480);
  assert.ok(tt.ok);
  const j = tt.tables.junior.cells.map(c => C.fmtMin(c.start)).join(' ');
  assert.strictEqual(j, '08:00 08:35 09:10 09:40 10:15 10:50 10:55 11:30 12:05 12:45 13:20 13:25 14:00 14:35 14:45 15:20');
  const s = tt.tables.senior.cells.map(c => C.fmtMin(c.start)).join(' ');
  assert.strictEqual(s, '08:00 08:35 09:10 09:40 10:15 10:50 10:55 11:30 12:10 12:45 13:20 13:25 14:00 14:35 14:45 15:20');
});

test('晚开始：每晚 5 分钟轮流扣一节，放学时间不变', () => {
  const tt = C.buildTimetable(C.parseTime('0830'));
  assert.ok(tt.ok);
  const cells = tt.tables.junior.cells;
  assert.strictEqual(cells[0].minutes, 30);
  assert.strictEqual(C.fmtMin(cells[cells.length - 1].end), '15:55');
  assert.strictEqual(C.fmtMin(tt.tables.senior.cells.slice(-1)[0].end), '15:55');
});

test('太早或太晚开始会报错，不会算出负数', () => {
  assert.ok(!C.buildTimetable(C.parseTime('0730')).ok);
  assert.ok(!C.buildTimetable(C.parseTime('1300')).ok);
  assert.ok(!C.buildTimetable(null).ok);
});

test('音乐文件名 ↔ taskData 来回转换一样，长度固定 50', () => {
  const d = C.encodeMusic('测试 铃声 01', 0);
  assert.strictEqual(d.length, 50);
  assert.strictEqual(d[0], 0);
  assert.strictEqual(C.decodeMusic(d), '测试 铃声 01');
});

test('检查：没音乐、没星期、文件名太长都挡下', () => {
  const ok = { time: 28800, days: 31, title: '08.00', music: 'a' };
  assert.strictEqual(C.validateRows([ok]).errors.length, 0);
  assert.strictEqual(C.validateRows([Object.assign({}, ok, { music: '' })]).errors.length, 1);
  assert.strictEqual(C.validateRows([Object.assign({}, ok, { days: 0 })]).errors.length, 1);
  assert.strictEqual(C.validateRows([Object.assign({}, ok, { music: '铃'.repeat(17) })]).errors.length, 1);
  assert.strictEqual(C.validateRows([ok, Object.assign({}, ok)]).warnings.length, 5); // 一至五各重复一次
});

test('读写合成文件：保留 deviceConfig，铃声内容不变', () => {
  const dev = fakeDevice([fakeSchedule(0, '09:00', 31, '测试铃'), fakeSchedule(1, '08:00', 63, '测试铃')]);
  const res = C.parseDeviceFile(JSON.stringify(dev));
  assert.ok(res.ok);
  assert.strictEqual(res.rows[0].time, 28800); // 已按时间排序
  const out = C.buildDeviceFile(res.file, res.rows, 99);
  assert.deepStrictEqual(out.deviceConfig, dev.deviceConfig);
  assert.deepStrictEqual(out.schedules.map(s => s.id), [0, 1]);
  assert.deepStrictEqual(out.schedules[0].tasks, dev.schedules[1].tasks);
  assert.ok(!C.parseDeviceFile('{').ok);
  assert.ok(!C.parseDeviceFile('{"a":1}').ok);
});

// 回归：学校的 PT1801 文件（没有就跳过）。08:00 开始生成的铃必须和原文件完全一样（时间、星期、音乐）
// 原始备份只在维护者电脑上（不进 git）；网站用的底稿在 template/，去掉了设备序号
const TEMPLATE = path.join(ROOT, 'PT1801_MkII_31-Dec-26.json');
const SITE_TEMPLATE = path.join(ROOT, 'template', 'PT1801_MkII_template.json');
// 网站底稿（进 git）= 31.12.2026 的设备文件（维护者提供，序号已是空的），所以这个测试一定会跑
test('回归：08:00 生成的打铃 = 网站底稿（时间、星期、音乐完全一样）', () => {
  const tt = C.buildWeek(480);
  const res = C.parseDeviceFile(fs.readFileSync(SITE_TEMPLATE, 'utf8'));
  assert.ok(res.ok);
  const music = C.musicByCategory(tt, res.rows);
  assert.deepStrictEqual(music, { class: '02-上课钟声-快版', dismiss: '03-放学钟声', morning: '01-晨读铃', close: '04-关门钟声' });
  const bells = C.buildBells(tt, music);
  const sig = rows => rows.map(r => r.time + '|' + r.days + '|' + r.music).sort();
  assert.deepStrictEqual(sig(bells), sig(res.rows));
  assert.strictEqual(bells.length, 32);
  // 名称也和底稿一样
  assert.deepStrictEqual(bells.map(b => b.title).sort(), res.rows.map(r => r.title).sort());
});

test('星期四少一节课，15:20 放学；晚开始也不变（维护者 2026-12-31）', () => {
  const M = { class: '甲', dismiss: '乙' };
  const at = (bells, t) => bells.filter(b => C.fmtSec(b.time) === t).map(b => [b.days, b.music, b.title]);
  assert.deepStrictEqual(at(C.buildBells(C.buildWeek(480), M), '15:20'), [[8, '乙', '15.20-EndClass'], [23, '甲', '15.20']]);
  // 一至五都晚开始 09:00：星期四只有 10 节，还是 15:20 放学；其它天 15:55
  const w = C.buildWeek(C.parseTime('0900'), 31);
  assert.ok(w.ok);
  assert.strictEqual(C.fmtMin(w.days[3].tables.junior.cells.slice(-1)[0].end), '15:20');
  assert.strictEqual(C.fmtMin(w.days[3].tables.senior.cells.slice(-1)[0].end), '15:20');
  assert.strictEqual(C.fmtMin(w.days[0].tables.junior.cells.slice(-1)[0].end), '15:55');
  assert.strictEqual(w.days[3].tables.junior.cells.filter(c => c.key === 'classPeriod').length, 10);
  const late = C.buildBells(w, M);
  assert.deepStrictEqual(at(late, '15:20').map(x => x.slice(0, 2)), [[8, '乙']]);
  assert.strictEqual(C.validateRows(late).errors.length, 0);
  assert.strictEqual(C.validateRows(late).warnings.length, 0);
  // 15:55 放学铃只打星期一、二、三、五（维护者定 2026-12-31）
  assert.deepStrictEqual(at(late, '15:55').map(x => x[0]), [23]);
  assert.deepStrictEqual(at(C.buildBells(C.buildWeek(480), M), '15:55').map(x => x[0]), [23]);
});

test('晚开始默认只有星期一（维护者定 2026-12-31）', () => {
  assert.strictEqual(C.DEFAULT_LATE_DAYS, 1);
  assert.strictEqual(C.buildWeek(C.parseTime('0830')).lateDays, 1);
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const box = html.slice(html.indexOf('id="lateDays"'), html.indexOf('</span>\n', html.indexOf('id="lateDays"')));
  assert.deepStrictEqual([...box.matchAll(/data-d="(\d)"( checked)?/g)].map(m => m[1] + (m[2] ? '✓' : '')), ['0✓', '1', '2', '3', '4']);
});

test('修改前后对比：只勾星期一，只有星期一有改变；拆开的铃标「改了」，星期一的新铃标「新增」', () => {
  const res = C.parseDeviceFile(fs.readFileSync(SITE_TEMPLATE, 'utf8'));
  const music = C.musicByCategory(C.buildWeek(480), res.rows);
  const same = C.buildBells(C.buildWeek(480), music);
  assert.ok(C.compareRows(res.rows, same).every(g => g.status === 'same'));
  assert.strictEqual(C.changedDays(res.rows, same), 0);
  const mon = C.buildBells(C.buildWeek(C.parseTime('0830'), 1), music);
  assert.strictEqual(C.changedDays(res.rows, mon), 1);
  const g = C.compareRows(res.rows, mon), at = t => g.find(x => C.fmtSec(x.time) === t);
  assert.strictEqual(at('08:35').status, 'changed');
  assert.deepStrictEqual(at('08:35').after.map(r => r.days), [30]);
  assert.strictEqual(at('08:30').status, 'new');
  assert.strictEqual(at('15:55').status, 'same');
  // 删除一条 → removed
  const g2 = C.compareRows(res.rows, res.rows.filter(r => C.fmtSec(r.time) !== '18:00'));
  assert.strictEqual(g2.find(x => C.fmtSec(x.time) === '18:00').status, 'removed');
});

test('结果说明：星期一 08:30 → 第 1–6 节每节少 5 分钟，15:55 放学；星期四 09:00 → 15:20 放学', () => {
  assert.strictEqual(C.rangeText(['1', '2', '3', '5', '7', '8']), '1–3、5、7–8');
  const d = C.describeWeek(C.buildWeek(C.parseTime('0830'), 1));
  assert.deepStrictEqual(d.late, [{ day: '一', start: '08:30', end: '15:55', cuts: [{ minus: 5, periods: '1–6' }] }]);
  assert.deepStrictEqual(d.normal, ['二', '三', '四', '五']);
  const t = C.describeWeek(C.buildWeek(C.parseTime('0900'), 8));
  assert.strictEqual(t.late[0].end, '15:20');
  assert.deepStrictEqual(t.late[0].cuts, [{ minus: 10, periods: '1–2' }, { minus: 5, periods: '3–10' }]);
  assert.strictEqual(C.describeWeek(C.buildWeek(480, 1)).late.length, 0); // 08:00 = 平常
});

test('只有星期一晚开始：只改星期一的铃，星期二至五照平常（维护者 2026-12-31）', () => {
  const M = { class: '甲', dismiss: '乙' };
  const normal = C.buildBells(C.buildWeek(480), M);
  const mon = C.buildBells(C.buildWeek(C.parseTime('0830'), 1), M);
  // 把每条铃拆成「星期 + 时间 + 音乐」比较
  const perDay = (bells, d) => bells.filter(b => b.days & (1 << d)).map(b => C.fmtSec(b.time) + '|' + b.music).sort();
  for (let d = 1; d < 7; d++) assert.deepStrictEqual(perDay(mon, d), perDay(normal, d), '星期' + C.DAY_NAMES[d] + '不应改变');
  assert.notDeepStrictEqual(perDay(mon, 0), perDay(normal, 0));
  assert.ok(perDay(mon, 0).includes('08:30|甲'));
  assert.ok(!perDay(mon, 0).includes('08:35|甲'));
  assert.ok(perDay(mon, 0).includes('15:55|乙')); // 放学时间不变
  assert.strictEqual(C.validateRows(mon).errors.length, 0);
});

test('放学、晨读、关门用自己的音乐；下课、小休和上课同一个（维护者定 2026-12-31）', () => {
  const M = { class: '甲', dismiss: '乙', morning: '丙', close: '丁' };
  const bells = C.buildBells(C.buildWeek(480), M);
  const at = t => bells.filter(b => C.fmtSec(b.time) === t).map(b => b.music + '/' + C.daysText(b.days)).join(',');
  assert.strictEqual(at('07:15'), '甲/一至六');
  assert.strictEqual(at('07:45'), '丙/一至六');            // 晨读
  assert.strictEqual(at('09:10'), '甲/一至五');            // 下课
  assert.strictEqual(at('10:50'), '甲/一至五');            // 小休
  assert.strictEqual(at('15:55'), '乙/一、二、三、五');    // 平日放学（星期四 15:20 放学）
  assert.strictEqual(at('10:30'), '乙/六');                // 星期六放学
  assert.strictEqual(at('13:00'), '乙/六');
  assert.strictEqual(at('17:45'), '丁/一至五');
  assert.strictEqual(at('18:00'), '丁/一至五');
  // 晚开始，放学时间不变，还是放学音乐
  const late = C.buildBells(C.buildWeek(C.parseTime('0830'), 31), M);
  assert.strictEqual(late.filter(b => C.fmtSec(b.time) === '15:55')[0].music, '乙');
  // 空白 = 和上课一样
  assert.deepStrictEqual(C.buildBells(C.buildWeek(480), { class: '甲' }), C.buildBells(C.buildWeek(480), '甲'));
});

test('回归：没改动就导出 = 原文件逐字节相同（规格书·安全规则）', { skip: !fs.existsSync(TEMPLATE) }, () => {
  const text = fs.readFileSync(TEMPLATE, 'utf8');
  const res = C.parseDeviceFile(text);
  assert.strictEqual(JSON.stringify(C.buildDeviceFile(res.file, res.rows, 123)), text);
  // 原文件本身应该没有错误
  assert.deepStrictEqual(C.validateRows(res.rows).errors, []);
});

test('改过的排程才更新 lastModified；新的接在后面', () => {
  const dev = fakeDevice([fakeSchedule(0, '09:00', 31, '测试铃'), fakeSchedule(1, '08:00', 63, '测试铃')]);
  const res = C.parseDeviceFile(JSON.stringify(dev));
  res.rows[1].music = '测试铃二';
  res.rows.push({ time: 7 * 3600, days: 31, title: '07.00', music: '测试铃' });
  const out = C.buildDeviceFile(res.file, res.rows, 999);
  assert.deepStrictEqual(out.schedules.map(s => [s.id, s.title, s.lastModified]), [[0, '09.00', 999], [1, '08.00', 1], [2, '07.00', 999]]);
  assert.strictEqual(C.decodeMusic(out.schedules[0].tasks[0].taskData), '测试铃二');
});

test('检查：名称重复是错误；名称时间和铃的时间不一样是提醒', () => {
  const a = { time: 28800, days: 31, title: '08.00', music: 'a' };
  const b = { time: 30000, days: 32, title: '08.00', music: 'a' };
  const r = C.validateRows([a, b]);
  assert.strictEqual(r.errors.length, 1);
  assert.ok(r.warnings.some(w => w.msg.includes('不一样')));
});

test('导出文件名照设备格式 PT1801_MkII_DD-MMM-YY.json', () => {
  assert.strictEqual(C.deviceFileName(new Date(2026, 11, 29)), 'PT1801_MkII_29-Dec-26.json');
});

test('晚开始时平日的铃和星期六放学铃同时间、不同音乐：分开两条，名称不重复', () => {
  // 08:30 开始：平日 10:30 换节，和星期六 10:30 放学铃同时间、音乐不同
  const bells = C.buildBells(C.buildWeek(C.parseTime('0830'), 31), { class: '甲', dismiss: '乙' });
  const at = bells.filter(b => C.fmtSec(b.time) === '10:30');
  assert.deepStrictEqual(at.map(b => [b.days, b.music]), [[31, '甲'], [32, '乙']]);
  assert.strictEqual(C.validateRows(bells).errors.length, 0);
});

test('铃声角色：底稿每条铃都认得出角色，音乐都已经是角色的音乐（维护者定 2026-12-31）', () => {
  const tt = C.buildWeek(480);
  const res = C.parseDeviceFile(fs.readFileSync(SITE_TEMPLATE, 'utf8'));
  const music = C.musicByCategory(tt, res.rows);
  res.rows.forEach(r => { r.role = C.guessRole(tt, r, music); });
  assert.ok(res.rows.every(r => r.role), '每条铃都要有角色');
  assert.strictEqual(C.applyRoles(res.rows, music), 0); // 底稿每条铃的音乐都已经是角色的音乐
  assert.ok(res.rows.every(r => r.music === C.musicFor(music, r.role)));
});

test('铃声角色：上面改一个音乐，选这个角色的铃一起换；「其它」不动', () => {
  const tt = C.buildWeek(480);
  const rows = [
    { time: 57300, days: 31, title: '15.55', music: '旧放学' },          // 时间认得出 → 放学
    { time: 16 * 3600, days: 31, title: '16.00', music: '旧放学' },      // 时间认不出，文件名 = 放学音乐 → 放学
    { time: 16 * 3600 + 600, days: 31, title: '16.10', music: '特别铃' } // 认不出 → 其它
  ];
  const music = { class: '甲', dismiss: '旧放学' };
  rows.forEach(r => { r.role = C.guessRole(tt, r, music); });
  assert.deepStrictEqual(rows.map(r => r.role), ['dismiss', 'dismiss', '']);
  assert.strictEqual(C.applyRoles(rows, { class: '甲', dismiss: '新放学' }), 2);
  assert.deepStrictEqual(rows.map(r => r.music), ['新放学', '新放学', '特别铃']);
  // 放学留空白 = 和上课一样
  C.applyRoles(rows, { class: '甲', dismiss: '' });
  assert.deepStrictEqual(rows.map(r => r.music), ['甲', '甲', '特别铃']);
  // 生成的铃自带角色
  assert.ok(C.buildBells(tt, music).every(b => C.CATEGORIES.includes(b.role)));
});

test('categoryOf：按时间表认出每条铃的类别', () => {
  const tt = C.buildWeek(480);
  assert.strictEqual(C.categoryOf(tt, C.parseTime('09:10') * 60, 31), 'class');
  assert.strictEqual(C.categoryOf(tt, C.parseTime('15:55') * 60, 31), 'dismiss');
  assert.strictEqual(C.categoryOf(tt, C.parseTime('08:00') * 60, 63), 'class');
  assert.strictEqual(C.categoryOf(tt, C.parseTime('08:20') * 60, 32), 'class');
  assert.strictEqual(C.categoryOf(tt, C.parseTime('07:15') * 60, 63), 'class');
  assert.strictEqual(C.categoryOf(tt, C.parseTime('07:45') * 60, 63), 'morning');
  assert.strictEqual(C.categoryOf(tt, C.parseTime('15:20') * 60, 8), 'dismiss');
  assert.strictEqual(C.categoryOf(tt, C.parseTime('15:20') * 60, 23), 'class');
  assert.strictEqual(C.categoryOf(tt, C.parseTime('13:00') * 60, 32), 'dismiss');
  assert.strictEqual(C.categoryOf(tt, C.parseTime('18:00') * 60, 31), 'close');
  assert.strictEqual(C.categoryOf(tt, C.parseTime('16:00') * 60, 31), '');
});

test('网站底稿：没有设备序号，其它和原始备份一样（维护者定 2026-12-29）', () => {
  const site = JSON.parse(fs.readFileSync(SITE_TEMPLATE, 'utf8'));
  assert.strictEqual(site.deviceConfig.deviceInfo.serialNumber, '');
  const text = fs.readFileSync(SITE_TEMPLATE, 'utf8');
  const res = C.parseDeviceFile(text);
  assert.strictEqual(JSON.stringify(C.buildDeviceFile(res.file, res.rows, 1)), text);
  if (fs.existsSync(TEMPLATE)) {
    const orig = JSON.parse(fs.readFileSync(TEMPLATE, 'utf8'));
    orig.deviceConfig.deviceInfo.serialNumber = '';
    // 唯一改过的：15:55 放学铃只打一二三五（维护者定 2026-12-31）
    const s1555 = orig.schedules.find(x => x.title === '15.55');
    assert.strictEqual(s1555.recurrence, 31);
    s1555.recurrence = 23;
    assert.deepStrictEqual(site, orig);
  }
});

test('结构：网站文件里不出现设备序号', () => {
  const files = ['index.html', 'js/app.js', 'js/core.js', 'css/style.css', 'template/PT1801_MkII_template.json', 'README.md', 'CHANGELOG.md', 'CLAUDE.md'];
  const serial = fs.existsSync(TEMPLATE) ? JSON.parse(fs.readFileSync(TEMPLATE, 'utf8')).deviceConfig.deviceInfo.serialNumber : null;
  files.forEach(f => {
    const t = fs.readFileSync(path.join(ROOT, f), 'utf8');
    assert.ok(!/"serialNumber":"[^"]+"/.test(t), f + ' 有设备序号');
    if (serial) assert.ok(!t.includes(serial), f + ' 有设备序号');
  });
});

// ---------- 结构测试 ----------
test('结构：每次打开都重新开始，不保存草稿；css / js 加时间参数不吃缓存（维护者定 2026-12-31）', () => {
  const app = fs.readFileSync(path.join(ROOT, 'js', 'app.js'), 'utf8');
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.ok(!/saveDraft|restoreDraft|DRAFT_KEY\b/.test(app), 'app.js 不应再保存 / 读取草稿');
  assert.ok(/OLD_DRAFT_KEYS\.forEach\(lsRemove\)/.test(app), '打开时要清掉旧草稿');
  assert.ok(/beforeunload[\s\S]*hasUndownloadedChanges/.test(app), '改了还没下载，离开前要问');
  assert.ok(/css\/style\.css\?t=' \+ Date\.now\(\)/.test(html));
  assert.ok(/js\/core\.js\?t=/.test(html) && /js\/app\.js\?t=/.test(html));
});

test('结构：版本号只有一个来源，CHANGELOG 第一条 = 当前版本', () => {
  const log = fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8');
  const m = /^## (\d+\.\d+\.\d+)/m.exec(log);
  assert.ok(m, 'CHANGELOG 里找不到版本');
  assert.strictEqual(m[1], C.APP_VERSION);
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const app = fs.readFileSync(path.join(ROOT, 'js', 'app.js'), 'utf8');
  assert.ok(!/(^|[^\d.])\d{1,2}\.\d{1,2}\.\d{1,2}(?![\d.])/.test(html.replace(/<meta[^>]*>/g, '')), 'index.html 不应写死版本号');
  assert.ok(!/['"]v?\d+\.\d+\.\d+['"]/.test(app), 'app.js 不应写死版本号');
});

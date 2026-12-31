/* 核心逻辑：时间表计算、打铃列表生成、PT1801 JSON 读写。提供：App.core。需要：无（浏览器和 Node 测试共用） */
(function (App) {
  'use strict';

  // 版本号唯一来源
  var APP_VERSION = '1.8.0';
  var APP_TITLE = 'PT1801 打铃时间表';

  // ---------- 星期（PT1801 的 recurrence 位元）----------
  // 位 0 = 星期一 … 位 6 = 星期日（由原文件推断：63 = 一至六，31 = 一至五，32 = 只有星期六）
  var DAY_NAMES = ['一', '二', '三', '四', '五', '六', '日'];
  var MON_FRI = 31;
  var SAT = 32;
  var MON_SAT = 63;
  var THU = 8;

  // ---------- 时间表设置（照原 script.js，维护者定）----------
  var DEFAULT_START = 8 * 60;         // 默认 08:00 开始第一节
  var PERIOD0_START = 7 * 60 + 45;    // 第 0 节从 07:45 开始
  var DEFAULT_DURATION = 35;          // 每节默认 35 分钟
  var REDUCE_STEP = 5;                // 晚开始时，每晚 5 分钟，轮流从各节扣 5 分钟
  var MIN_PERIOD = 10;                // 扣到少于 10 分钟就不允许
  var DEFAULT_LATE_DAYS = 1;          // 晚开始默认只有星期一，有需要才勾其它天（维护者定 2026-12-31）

  var D = DEFAULT_DURATION;
  var TIMETABLES = {
    junior: {
      title: '初中时间表', titleEn: 'Junior Timetable',
      items: [
        { key: 'classPeriod', value: D, label: '1' },
        { key: 'classPeriod', value: D, label: '2' },
        { key: 'classRecess', value: 30 },
        { key: 'classPeriod', value: D, label: '3' },
        { key: 'classPeriod', value: D, label: '4' },
        { key: 'classBreak', value: 5 },
        { key: 'classPeriod', value: D, label: '5' },
        { key: 'classRecess', value: 35 },
        { key: 'classPeriod', value: 40, label: '6' },
        { key: 'classPeriod', value: D, label: '7' },
        { key: 'classBreak', value: 5 },
        { key: 'classPeriod', value: D, label: '8' },
        { key: 'classPeriod', value: D, label: '9' },
        { key: 'classBreak', value: 10 },
        { key: 'classPeriod', value: D, label: '10' },
        { key: 'classPeriod', value: D, label: '11' }
      ]
    },
    senior: {
      title: '高中时间表', titleEn: 'Senior Timetable',
      items: [
        { key: 'classPeriod', value: D, label: '1' },
        { key: 'classPeriod', value: D, label: '2' },
        { key: 'classRecess', value: 30 },
        { key: 'classPeriod', value: D, label: '3' },
        { key: 'classPeriod', value: D, label: '4' },
        { key: 'classBreak', value: 5 },
        { key: 'classPeriod', value: D, label: '5' },
        { key: 'classPeriod', value: 40, label: '6' },
        { key: 'classRecess', value: 35 },
        { key: 'classPeriod', value: D, label: '7' },
        { key: 'classBreak', value: 5 },
        { key: 'classPeriod', value: D, label: '8' },
        { key: 'classPeriod', value: D, label: '9' },
        { key: 'classBreak', value: 10 },
        { key: 'classPeriod', value: D, label: '10' },
        { key: 'classPeriod', value: D, label: '11' }
      ]
    }
  };

  // ---------- 打铃规则（由原 PT1801 文件整理，08:00 开始时完全等于原文件）----------
  // 固定的铃：不随上课时间改变。cat = 用哪一类音乐（照 2026-12-31 的设备文件，维护者提供）
  var FIXED_BELLS = [
    { time: '07:15', days: MON_SAT, cat: 'class' },
    { time: '07:25', days: MON_FRI, cat: 'class' },
    { time: '07:30', days: MON_SAT, cat: 'class' },
    { time: '07:45', days: MON_SAT, cat: 'morning' },
    { time: '08:00', days: SAT, cat: 'class' },
    { time: '08:20', days: SAT, cat: 'class' },
    { time: '09:30', days: SAT, cat: 'class' },
    { time: '10:00', days: SAT, cat: 'class' },
    { time: '10:30', days: SAT, cat: 'dismiss' },
    { time: '11:00', days: SAT, cat: 'class' },
    { time: '13:00', days: SAT, cat: 'dismiss' },
    { time: '17:45', days: MON_FRI, cat: 'close' },
    { time: '18:00', days: MON_FRI, cat: 'close' }
  ];
  // 星期四少一节课（没有第 11 节），15:20 放学（维护者 2026-12-31）。晚开始时只在 10 节里扣，放学时间一样不变
  var THU_INDEX = 3;
  var THU_VARIANT = { dropLast: 1, endTag: 'EndClass', title: '星期四' };
  // 第一个下课结束前几分钟打预备铃（原文件 09:35）
  var RECESS_WARN_MINUTES = 5;

  // PT1801 每条铃的固定栏位（照原文件）
  var TASK_PLAY = 3;           // taskType 3 = 播放音乐
  var TASK_DATA_LEN = 50;      // taskData 长度：第 1 字节 + 文件名（UTF-8）+ 补 0
  var MUSIC_MAX_BYTES = TASK_DATA_LEN - 2;
  var MAX_SCHEDULES = 1000;    // 手册：排程上限

  // ---------- 小工具 ----------
  function pad2(n) { return String(n).padStart(2, '0'); }

  function fmtMin(m) { return pad2(Math.floor(m / 60)) + ':' + pad2(m % 60); }

  function fmtSec(s) { return fmtMin(Math.floor(s / 60)); }

  // "0800" / "08:00" / "8:00" / "8.00" → 分钟；不合法回传 null
  function parseTime(text) {
    var t = String(text == null ? '' : text).trim().replace(/[.：]/g, ':');
    var m = /^(\d{1,2}):?(\d{2})$/.exec(t);
    if (!m) return null;
    var h = parseInt(m[1], 10), mi = parseInt(m[2], 10);
    if (h > 23 || mi > 59) return null;
    return h * 60 + mi;
  }

  function daysText(mask) {
    if (mask === MON_FRI) return '一至五';
    if (mask === MON_SAT) return '一至六';
    if (mask === 127) return '每天';
    var out = [];
    for (var i = 0; i < 7; i++) if (mask & (1 << i)) out.push(DAY_NAMES[i]);
    return out.join('、') || '（没有）';
  }

  function utf8Encode(s) {
    if (typeof TextEncoder !== 'undefined') return Array.from(new TextEncoder().encode(s));
    return Array.from(Buffer.from(s, 'utf8'));
  }

  function utf8Decode(bytes) {
    var u8 = new Uint8Array(bytes);
    if (typeof TextDecoder !== 'undefined') return new TextDecoder('utf-8').decode(u8);
    return Buffer.from(u8).toString('utf8');
  }

  // ---------- 时间表 ----------
  // 回传 { ok, error, startMin, tables: { junior: { cells: [...] }, senior: ... } }
  // variant = THU_VARIANT 时是星期四（少最后一节）
  function buildTimetable(startMin, variant) {
    if (startMin == null) return { ok: false, error: '时间格式不对。请输入 24 小时制，例如 0800 或 08:00。' };
    if (startMin < PERIOD0_START) {
      return { ok: false, error: '开始上课时间不能早于 ' + fmtMin(PERIOD0_START) + '（第 0 节从 ' + fmtMin(PERIOD0_START) + ' 开始）。' };
    }
    var delayed = Math.floor(Math.max(0, startMin - DEFAULT_START) / REDUCE_STEP);
    var tables = {};
    var keys = Object.keys(TIMETABLES);
    for (var k = 0; k < keys.length; k++) {
      var name = keys[k];
      var items = TIMETABLES[name].items;
      if (variant && variant.dropLast) items = items.slice(0, items.length - variant.dropLast);
      var periodCount = items.filter(function (x) { return x.key === 'classPeriod'; }).length;
      var cut = new Array(periodCount).fill(0);
      for (var i = 0; i < delayed; i++) cut[i % periodCount] += 1;

      var cells = [];
      var t = startMin, p = 0;
      for (var j = 0; j < items.length; j++) {
        var it = items[j];
        var len = it.value;
        if (it.key === 'classPeriod') { len = it.value - cut[p] * REDUCE_STEP; p++; }
        if (it.key === 'classPeriod' && len < MIN_PERIOD) {
          return { ok: false, error: '开始得太晚：' + (variant ? variant.title + '的' : '') + '第 ' + it.label + ' 节只剩 ' + len + ' 分钟（最少 ' + MIN_PERIOD + ' 分钟）。请改早一点。' };
        }
        cells.push({ key: it.key, label: it.label || '', start: t, end: t + len, minutes: len });
        t += len;
      }
      tables[name] = { title: TIMETABLES[name].title, titleEn: TIMETABLES[name].titleEn, cells: cells };
    }
    return { ok: true, startMin: startMin, delayed: delayed, tables: tables, variant: variant || null };
  }

  // 一星期（一至五）的时间表：lateDays（位元）里的星期从 startMin 开始，其它天照平常 08:00
  // 回传 { ok, error, startMin, lateDays, delayed, days: [一..五 的时间表], main: 显示用（平日）, thu: 星期四（晚开始时才有）}
  function buildWeek(startMin, lateDays) {
    if (lateDays == null) lateDays = DEFAULT_LATE_DAYS;
    var base = buildTimetable(startMin);
    if (!base.ok) return base;
    var days = [];
    for (var i = 0; i < 5; i++) {
      var late = (lateDays & (1 << i)) !== 0;
      var tt = buildTimetable(late ? startMin : DEFAULT_START, i === THU_INDEX ? THU_VARIANT : null);
      if (!tt.ok) return tt;
      days.push(tt);
    }
    var thuLate = (lateDays & THU) && startMin !== DEFAULT_START;
    return {
      ok: true, startMin: startMin, lateDays: lateDays & MON_FRI, delayed: base.delayed, days: days,
      main: (lateDays & MON_FRI & ~THU) ? base : buildTimetable(DEFAULT_START),
      thu: thuLate ? days[THU_INDEX] : null
    };
  }

  // ---------- 用一句话说明一星期的安排（给新手看）----------
  // ['1','2','3','5'] → '1–3、5'
  function rangeText(labels) {
    var n = labels.map(Number), out = [], i = 0;
    while (i < n.length) {
      var j = i;
      while (j + 1 < n.length && n[j + 1] === n[j] + 1) j++;
      out.push(j > i ? n[i] + '–' + n[j] : String(n[i]));
      i = j + 1;
    }
    return out.join('、');
  }

  // 回传 { late: [{ day, start, end, cuts }], normal: [星期名] }
  // cuts = [{ minus: 少几分钟, periods: '1–6' }]
  function describeWeek(week) {
    var late = [], normal = [];
    for (var i = 0; i < 5; i++) {
      var isLate = (week.lateDays & (1 << i)) && week.startMin !== DEFAULT_START;
      if (!isLate) { normal.push(DAY_NAMES[i]); continue; }
      var cells = week.days[i].tables.junior.cells, byMinus = {};
      cells.forEach(function (c) {
        if (c.key !== 'classPeriod') return;
        var orig = TIMETABLES.junior.items.filter(function (x) { return x.label === c.label; })[0].value;
        var minus = orig - c.minutes;
        if (minus > 0) (byMinus[minus] = byMinus[minus] || []).push(c.label);
      });
      var cuts = Object.keys(byMinus).map(Number).sort(function (a, b) { return b - a; })
        .map(function (m) { return { minus: m, periods: rangeText(byMinus[m]) }; });
      late.push({ day: DAY_NAMES[i], start: fmtMin(week.days[i].startMin), end: fmtMin(cells[cells.length - 1].end), cuts: cuts });
    }
    return { late: late, normal: normal };
  }

  // ---------- 由时间表生成打铃列表 ----------
  // 铃的类别（= 用哪一类音乐，维护者定 2026-12-31：下课、小休不另外分，和上课同一个音乐）
  // class = 上课 / 下课 / 小休 / 换节 / 预备铃；dismiss = 放学；morning = 晨读；close = 关门
  var CATEGORIES = ['class', 'dismiss', 'morning', 'close'];
  var CATEGORY_NAMES = { 'class': '上课', dismiss: '放学', morning: '晨读', close: '关门' };

  // 星期一至五按时间表打的铃：{ 分钟: { cat, tag } }
  // 同一时间初中、高中不一样时（例 11:30 初中下课、高中换节）：下课 > 小休 > 上课
  function timePoints(tt) {
    var points = {};
    function mark(min, who, what) {
      var p = points[min] || (points[min] = { junior: {}, senior: {} });
      if (who) p[who][what] = true;
    }
    mark(tt.startMin, null);
    var firstRecessEnd = null;
    Object.keys(tt.tables).forEach(function (who) {
      tt.tables[who].cells.forEach(function (c, idx, arr) {
        if (c.key === 'classBreak') return; // 小休开始 = 前一节结束，小休结束 = 下一节开始
        mark(c.start, who, c.key === 'classRecess' ? 'recessStart' : 'class');
        var next = arr[idx + 1];
        if (c.key === 'classRecess') mark(c.end, who, 'recessEnd');
        else if (next && next.key === 'classBreak') mark(c.end, who, 'breakStart');
        else if (!next) mark(c.end, who, 'end');
        if (c.key === 'classRecess' && firstRecessEnd === null) firstRecessEnd = c.end;
      });
    });

    var out = {};
    Object.keys(points).forEach(function (k) {
      var min = Number(k), p = points[min];
      var jb = !!p.junior.recessStart, sb = !!p.senior.recessStart;
      var je = !!p.junior.recessEnd, se = !!p.senior.recessEnd;
      var tag = '';
      if (jb && sb) tag = 'Break';
      else if (jb) tag = 'JuniorBreak';
      else if (sb) tag = 'SeniorBreak';
      else if (je && !se) tag = 'JuniorClass';
      else if (se && !je) tag = 'SeniorClass';
      else if ((p.junior.end || p.senior.end) && tt.variant && tt.variant.endTag) tag = tt.variant.endTag;
      var cat = (p.junior.end || p.senior.end) ? 'dismiss' : 'class';
      out[min] = { cat: cat, tag: tag };
    });
    if (firstRecessEnd !== null) {
      var w = firstRecessEnd - RECESS_WARN_MINUTES;
      if (!out[w]) out[w] = { cat: 'class', tag: '' };
    }
    return out;
  }

  // music：一个文件名（全部一样），或 { class, dismiss, morning, close }（空白 = 和 class 一样）
  function musicFor(music, cat) {
    if (typeof music === 'string') return music;
    var m = music || {};
    return (cat !== 'class' && m[cat]) || m['class'] || '';
  }

  // 一条铃属于哪一类（用来显示和「按类别套用音乐」）；认不出来回传 ''
  // 星期一至五按时间表打的铃：每天各算，再把同一时间、同一类别、同一名称的合并星期 → [{ min, days, cat, tag }]
  function timeBells(week) {
    var map = {}, out = [];
    week.days.forEach(function (tt, i) {
      var pts = timePoints(tt);
      Object.keys(pts).forEach(function (k) {
        var key = k + '|' + pts[k].cat + '|' + pts[k].tag;
        if (!map[key]) { map[key] = { min: Number(k), days: 0, cat: pts[k].cat, tag: pts[k].tag }; out.push(map[key]); }
        map[key].days |= 1 << i;
      });
    });
    return out;
  }

  function categoryOf(week, time, days) {
    var min = Math.floor(time / 60);
    var auto = timeBells(week);
    for (var j = 0; j < auto.length; j++) {
      if (auto[j].min === min && (auto[j].days & days)) return auto[j].cat;
    }
    for (var i = 0; i < FIXED_BELLS.length; i++) {
      if (parseTime(FIXED_BELLS[i].time) === min && (FIXED_BELLS[i].days & days)) return FIXED_BELLS[i].cat;
    }
    return '';
  }

  // 从文件的打铃找出每一类最常用的音乐：{ class, dismiss, morning, close }（找不到的是空白）
  function musicByCategory(week, rows) {
    var count = {}, out = {};
    CATEGORIES.forEach(function (c) { count[c] = {}; out[c] = ''; });
    rows.forEach(function (r) {
      if (!r.music) return;
      var c = categoryOf(week, r.time, r.days);
      if (!c) return;
      count[c][r.music] = (count[c][r.music] || 0) + 1;
    });
    CATEGORIES.forEach(function (c) {
      var n = 0;
      Object.keys(count[c]).forEach(function (m) { if (count[c][m] > n) { n = count[c][m]; out[c] = m; } });
    });
    if (!out['class']) out['class'] = commonMusic(rows);
    return out;
  }

  // ---------- 铃声角色（维护者定 2026-12-31）----------
  // 每条铃选一个角色（上课 / 放学 / 晨读 / 关门），音乐文件名由角色决定，不会因为文件名打错而没声音。
  // role = '' 表示「其它」：自己填文件名
  // 猜一条铃的角色：先按时间认（时间表 / 固定的铃），认不出就看文件名是不是某个角色的音乐
  function guessRole(week, row, music) {
    if (row.rawTasks) return '';
    var cat = categoryOf(week, row.time, row.days);
    if (cat) return cat;
    for (var i = 0; i < CATEGORIES.length; i++) {
      var c = CATEGORIES[i];
      if (row.music && musicFor(music, c) === row.music) return c;
    }
    return '';
  }

  // 按角色把音乐填进每一条铃（role = '' 和不是播放音乐的不动）；回传改了几条
  function applyRoles(rows, music) {
    var n = 0;
    rows.forEach(function (r) {
      if (!r.role || r.rawTasks) return;
      var want = musicFor(music, r.role);
      if (r.music !== want) { r.music = want; n++; }
    });
    return n;
  }

  // 回传 [{ time(秒), days, title, music, kind, cat, role }]，按时间排序；同一时间同一音乐的会合并星期
  function buildBells(week, music) {
    var list = [];
    FIXED_BELLS.forEach(function (b) {
      list.push({ min: parseTime(b.time), days: b.days, kind: 'fixed', cat: b.cat, tag: '' });
    });
    timeBells(week).forEach(function (b) {
      list.push({ min: b.min, days: b.days, kind: 'auto', cat: b.cat, tag: b.tag });
    });

    // 合并同一时间、同一音乐的铃（音乐不同就分开两条）
    var merged = {}, order = [];
    list.forEach(function (b) {
      var mu = musicFor(music, b.cat);
      var key = b.min + '|' + mu;
      var m = merged[key];
      if (!m) { merged[key] = { min: b.min, days: b.days, kind: b.kind, cat: b.cat, tag: b.tag, music: mu }; order.push(key); return; }
      m.days |= b.days;
      if (b.kind === 'auto') { m.kind = 'auto'; m.cat = b.cat; }
      if (!m.tag && b.tag) m.tag = b.tag;
    });
    var titles = {};
    return order.map(function (k) { return merged[k]; })
      .sort(function (a, b) { return a.min - b.min || a.days - b.days; })
      .map(function (b) {
        var title = fmtMin(b.min).replace(':', '.') + (b.tag ? '-' + b.tag : '');
        if (titles[title]) title += b.days === SAT ? '-Sat' : '-' + (titles[title] + 1); // 名称不能重复
        titles[title] = (titles[title] || 0) + 1;
        return { time: b.min * 60, days: b.days, title: title, music: b.music, kind: b.kind, cat: b.cat, role: b.cat };
      });
  }

  // ---------- 音乐文件名 ↔ taskData ----------
  function encodeMusic(name, prefix) {
    var bytes = utf8Encode(name);
    var out = new Array(TASK_DATA_LEN).fill(0);
    out[0] = prefix || 0;
    for (var i = 0; i < bytes.length && i < MUSIC_MAX_BYTES; i++) out[i + 1] = bytes[i];
    return out;
  }

  function decodeMusic(taskData) {
    var bytes = (taskData || []).slice(1);
    var end = bytes.indexOf(0);
    if (end >= 0) bytes = bytes.slice(0, end);
    return utf8Decode(bytes);
  }

  function musicBytes(name) { return utf8Encode(name || '').length; }

  // ---------- 读 PT1801 文件 ----------
  // 回传 { ok, error, file(原文件), rows }
  function parseDeviceFile(text) {
    var data;
    try { data = JSON.parse(text); } catch (e) {
      return { ok: false, error: '文件不是正确的 JSON（' + e.message + '）。请用 PT1801 软件重新导出。' };
    }
    if (!data || !Array.isArray(data.schedules)) {
      return { ok: false, error: '这个文件里找不到打铃设置（schedules）。请确认是 PT1801 导出的文件。' };
    }
    var rows = data.schedules.map(function (s, idx) {
      var task = (s.tasks || [])[0];
      var isPlay = task && task.taskType === TASK_PLAY && s.tasks.length === 1;
      return {
        time: s.timestamp,
        days: s.recurrence,
        title: s.title || '',
        music: isPlay ? decodeMusic(task.taskData) : '',
        kind: 'file',
        lastModified: s.lastModified,
        rawTasks: isPlay ? null : s.tasks, // 不是「播放音乐」的任务，原样保留
        prefix: isPlay ? (task.taskData[0] || 0) : 0,
        orig: s,          // 原排程（导出时保留不认识的键和键的顺序）
        origIndex: idx    // 原文件里的位置
      };
    }).sort(function (a, b) { return a.time - b.time || a.days - b.days; });
    return { ok: true, file: data, rows: rows };
  }

  // 文件里最常用的音乐
  function commonMusic(rows) {
    var count = {}, best = '', n = 0;
    rows.forEach(function (r) {
      if (!r.music) return;
      count[r.music] = (count[r.music] || 0) + 1;
      if (count[r.music] > n) { n = count[r.music]; best = r.music; }
    });
    return best;
  }

  // ---------- 检查 ----------
  // 回传 { errors: [{row, msg}], warnings: [...] }；有 errors 就整批不导出
  function validateRows(rows) {
    var errors = [], warnings = [];
    var seen = {}, titles = {};
    if (rows.length > MAX_SCHEDULES) errors.push({ row: 0, msg: '排程太多（' + rows.length + ' 个，最多 ' + MAX_SCHEDULES + '）' });
    rows.forEach(function (r, i) {
      var n = i + 1;
      if (typeof r.time !== 'number' || r.time < 0 || r.time >= 86400 || isNaN(r.time)) errors.push({ row: n, msg: '时间不对' });
      if (!r.days) errors.push({ row: n, msg: '没有选星期' });
      if (!r.rawTasks) {
        var b = musicBytes(r.music);
        if (!r.music || !r.music.trim()) errors.push({ row: n, msg: '没有填音乐' });
        else if (b > MUSIC_MAX_BYTES) errors.push({ row: n, msg: '音乐文件名太长（' + b + ' 字节，最多 ' + MUSIC_MAX_BYTES + '；一个中文字算 3 字节）' });
      }
      var title = (r.title || '').trim();
      if (!title) errors.push({ row: n, msg: '没有名称' });
      else {
        if (titles[title]) errors.push({ row: n, msg: '名称「' + title + '」和第 ' + titles[title] + ' 条重复（PT1801 规定名称不能重复）' });
        else titles[title] = n;
        if (utf8Encode(title).length > 18) warnings.push({ row: n, msg: '名称超过 18 字节（原文件最长 18），设备上可能显示不完整' });
        var tm = /^(\d{2})[.:](\d{2})/.exec(title);
        if (tm && parseTime(tm[1] + ':' + tm[2]) * 60 !== r.time) warnings.push({ row: n, msg: '名称开头的时间「' + tm[1] + '.' + tm[2] + '」和铃的时间 ' + fmtSec(r.time) + ' 不一样' });
      }
      if (r.time < 6 * 3600 || r.time > 19 * 3600) warnings.push({ row: n, msg: fmtSec(r.time) + ' 在 06:00 前或 19:00 后，请确认没有打错' });
      for (var d = 0; d < 7; d++) {
        if (!(r.days & (1 << d))) continue;
        var key = r.time + '|' + d;
        if (seen[key]) warnings.push({ row: n, msg: '星期' + DAY_NAMES[d] + ' ' + fmtSec(r.time) + ' 和第 ' + seen[key] + ' 条重复' });
        else seen[key] = n;
      }
    });
    return { errors: errors, warnings: warnings };
  }

  // ---------- 写 PT1801 文件 ----------
  // base = 原文件（保留 deviceConfig 等其它内容）；nowSec = 现在的 Unix 秒数
  // 顺序：原文件里有的照原位置，新的接在后面按时间排；没改过就和原文件逐字节相同
  function buildDeviceFile(base, rows, nowSec) {
    var sorted = rows.slice().sort(function (a, b) {
      var ai = a.origIndex == null ? Infinity : a.origIndex, bi = b.origIndex == null ? Infinity : b.origIndex;
      if (ai !== bi) return ai - bi;
      return a.time - b.time || a.days - b.days;
    });
    var schedules = sorted.map(function (r, i) {
      var tasks = r.rawTasks || [{ taskType: TASK_PLAY, taskData: encodeMusic(r.music.trim(), r.prefix) }];
      var orig = r.orig;
      if (orig && sameRow(rowFromSchedule(orig), r)) {
        var keep = {};
        Object.keys(orig).forEach(function (k) { keep[k] = orig[k]; });
        keep.id = i;
        return keep;
      }
      var fresh = {
        id: i,
        title: r.title.trim(),
        lastModified: nowSec,
        timestamp: r.time,
        recurrence: r.days,
        occurrence: 0,
        autoResetDryContacts: true,
        autoResetZoneSelector: true,
        target: 0,
        tasks: tasks
      };
      if (!orig) return fresh;
      // 改过的原排程：保留原来的键和顺序，只换改到的值
      var out = {};
      Object.keys(orig).forEach(function (k) { out[k] = k in fresh ? fresh[k] : orig[k]; });
      Object.keys(fresh).forEach(function (k) { if (!(k in out)) out[k] = fresh[k]; });
      out.occurrence = orig.occurrence; out.autoResetDryContacts = orig.autoResetDryContacts;
      out.autoResetZoneSelector = orig.autoResetZoneSelector; out.target = orig.target;
      return out;
    });
    var out = {};
    Object.keys(base || {}).forEach(function (k) { out[k] = base[k]; });
    out.schedules = schedules;
    return out;
  }

  function rowFromSchedule(s) {
    var task = (s.tasks || [])[0];
    var isPlay = task && task.taskType === TASK_PLAY && s.tasks.length === 1;
    return { time: s.timestamp, days: s.recurrence, title: s.title || '', music: isPlay ? decodeMusic(task.taskData) : '' };
  }

  // 导出文件名：照 PT1801 自己的格式 PT1801_MkII_DD-MMM-YY.json
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function deviceFileName(d) {
    return 'PT1801_MkII_' + pad2(d.getDate()) + '-' + MONTHS[d.getMonth()] + '-' + pad2(d.getFullYear() % 100) + '.json';
  }

  // ---------- 修改前后对比 ----------
  // 按时间分组：[{ time, before: [行], after: [行], status }]
  // status：same = 不变；changed = 改了（星期或音乐不同）；new = 新增；removed = 删除
  function compareRows(before, after) {
    var groups = {};
    function add(list, side) {
      list.forEach(function (r) {
        var g = groups[r.time] || (groups[r.time] = { time: r.time, before: [], after: [] });
        g[side].push(r);
      });
    }
    add(before, 'before'); add(after, 'after');
    function sig(list) {
      return list.map(function (r) { return r.days + '|' + (r.rawTasks ? '#raw' : r.music); }).sort().join('\n');
    }
    function byDays(a, b) { return a.days - b.days; }
    return Object.keys(groups).map(function (k) {
      var g = groups[k];
      g.before.sort(byDays); g.after.sort(byDays);
      g.status = !g.before.length ? 'new' : !g.after.length ? 'removed' : sig(g.before) === sig(g.after) ? 'same' : 'changed';
      return g;
    }).sort(function (a, b) { return a.time - b.time; });
  }

  // 哪几个星期的打铃有改变（时间或音乐）：回传位元
  function changedDays(before, after) {
    var mask = 0;
    for (var d = 0; d < 7; d++) {
      var bit = 1 << d;
      var f = function (list) {
        return list.filter(function (r) { return r.days & bit; })
          .map(function (r) { return r.time + '|' + (r.rawTasks ? '#raw' : r.music); }).sort().join('\n');
      };
      if (f(before) !== f(after)) mask |= bit;
    }
    return mask;
  }

  // 两行是不是一样（用来标出改过的）
  function sameRow(a, b) {
    return a.time === b.time && a.days === b.days && a.title === b.title && a.music === b.music;
  }

  App.core = {
    APP_VERSION: APP_VERSION, APP_TITLE: APP_TITLE,
    DAY_NAMES: DAY_NAMES, MON_FRI: MON_FRI, SAT: SAT, MON_SAT: MON_SAT, THU: THU,
    DEFAULT_START: DEFAULT_START, DEFAULT_LATE_DAYS: DEFAULT_LATE_DAYS, PERIOD0_START: PERIOD0_START, MUSIC_MAX_BYTES: MUSIC_MAX_BYTES,
    TIMETABLES: TIMETABLES, FIXED_BELLS: FIXED_BELLS,
    pad2: pad2, fmtMin: fmtMin, fmtSec: fmtSec, parseTime: parseTime, daysText: daysText,
    buildTimetable: buildTimetable, buildWeek: buildWeek, describeWeek: describeWeek, rangeText: rangeText, buildBells: buildBells, timePoints: timePoints, timeBells: timeBells,
    musicFor: musicFor, categoryOf: categoryOf, musicByCategory: musicByCategory,
    guessRole: guessRole, applyRoles: applyRoles,
    CATEGORIES: CATEGORIES, CATEGORY_NAMES: CATEGORY_NAMES,
    encodeMusic: encodeMusic, decodeMusic: decodeMusic, musicBytes: musicBytes,
    parseDeviceFile: parseDeviceFile, commonMusic: commonMusic,
    validateRows: validateRows, buildDeviceFile: buildDeviceFile, sameRow: sameRow,
    compareRows: compareRows, changedDays: changedDays,
    deviceFileName: deviceFileName
  };
})(typeof window !== 'undefined' ? (window.App = window.App || {}) : module.exports);

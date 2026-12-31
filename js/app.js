/* 网页界面：时间表显示、打铃列表编辑、导入 / 导出。提供：App.ui。需要：core.js */
(function (App) {
  'use strict';
  var C = App.core;

  var TEMPLATE_URL = 'template/PT1801_MkII_template.json'; // 学校设备的打铃设置（已去掉设备序号）
  var DRAFT_KEY = 'pt1801.draft.v2'; // v2：2026-12-31 换底稿和音乐类别，旧草稿不再接着用
  var THEME_KEY = 'pt1801.theme';

  var state = {
    base: null,          // 原文件（导出时保留 deviceConfig）
    baseName: '',
    fileRows: [],        // 原文件的打铃（用来比较哪些改过）
    rows: [],            // 现在的打铃列表
    lastGenerated: null, // 上次按「生成」得到的列表
    startText: '08:00',
    lateDays: C.DEFAULT_LATE_DAYS, // 晚开始的星期（位元）；每次打开网页都回到默认（只有星期一）
    tt: null,            // 目前一星期的时间表（buildWeek，用来判断每条铃是哪一类）
    music: {}            // 每一类的音乐 { class, dismiss, morning, close }；空白 = 和上课一样
  };
  // 音乐输入框：类别 → [输入框 id, 名称]
  var MUSIC_FIELDS = { 'class': ['defaultMusic', '上课音乐'], dismiss: ['dismissMusic', '放学音乐'],
    morning: ['morningMusic', '晨读音乐'], close: ['closeMusic', '关门音乐'] };
  var nextUid = 1;

  function $(id) { return document.getElementById(id); }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* 无痕模式等：忽略 */ } }

  function withUid(r) { var o = Object.assign({}, r); o.uid = nextUid++; return o; }

  // ---------- 消息 ----------
  var msgTimer = null;
  function showMsg(type, text, keep) {
    var el = $('msg');
    el.className = 'msg noprint ' + type;
    el.textContent = text;
    el.hidden = false;
    clearTimeout(msgTimer);
    if (!keep) msgTimer = setTimeout(function () { el.hidden = true; }, 6000);
  }

  // ---------- 时钟 ----------
  function tick() {
    var d = new Date();
    var date = d.getFullYear() + '-' + C.pad2(d.getMonth() + 1) + '-' + C.pad2(d.getDate());
    var time = C.pad2(d.getHours()) + ':' + C.pad2(d.getMinutes()) + ':' + C.pad2(d.getSeconds());
    $('clock').textContent = date + ' ' + time;
    $('printDate').textContent = '打印日期：' + date;
  }

  // ---------- 主题 ----------
  var THEMES = ['auto', 'light', 'dark'];
  var THEME_TEXT = { auto: '自动', light: '亮', dark: '暗' };
  function applyTheme(t) {
    if (t === 'auto') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', t);
    $('themeBtn').textContent = '主题：' + THEME_TEXT[t];
  }
  function initTheme() {
    var t = lsGet(THEME_KEY);
    if (THEMES.indexOf(t) < 0) t = 'auto';
    applyTheme(t);
    $('themeBtn').addEventListener('click', function () {
      t = THEMES[(THEMES.indexOf(t) + 1) % THEMES.length];
      lsSet(THEME_KEY, t);
      applyTheme(t);
    });
  }

  // ---------- 时间表 ----------
  function cellTime(c) { return C.fmtMin(c.start) + '<br>' + C.fmtMin(c.end); }

  function renderTimetable(week) {
    state.tt = week;
    renderPlan(week);
    var html = ttHtml(week.main, '');
    if (week.thu) html += ttHtml(week.thu, '（星期四）');
    else html += '<p class="hint tt-note">星期四没有第 11 节，第 10 节下课 15:20 放学。</p>';
    $('timetables').innerHTML = html;
    var names = [];
    for (var i = 0; i < 5; i++) if (week.lateDays & (1 << i)) names.push(C.DAY_NAMES[i]);
    var who = week.startMin !== C.DEFAULT_START ? '（星期' + (names.join('、') || '—') + '；其它天 ' + C.fmtMin(C.DEFAULT_START) + '）' : '';
    var late = week.delayed > 0 ? '　晚 ' + (week.delayed * 5) + ' 分钟，橙色 = 缩短' : '';
    $('printStart').textContent = '开始上课 ' + C.fmtMin(week.startMin) + who + late;
  }

  // 第 2 步：用几句话说明结果（新手看这个就够）
  function renderPlan(week) {
    var d = C.describeWeek(week), html = '';
    if (!d.late.length) {
      html = '<li class="plan-normal">每一天都照<b>平常</b>：08:00 开始，一、二、三、五 15:55 放学，四 15:20 放学。</li>';
    } else {
      d.late.forEach(function (x) {
        var cuts = x.cuts.map(function (c) { return '第 ' + c.periods + ' 节每节少 ' + c.minus + ' 分钟'; }).join('，');
        html += '<li class="plan-late"><b>星期' + esc(x.day) + '</b>：' + esc(x.start) + ' 开始上课' +
          (cuts ? '，' + esc(cuts) : '') + '，<b>' + esc(x.end) + ' 照常放学</b>。</li>';
      });
      if (d.normal.length) html += '<li class="plan-normal">星期' + esc(d.normal.join('、')) + '：照平常，不变。</li>';
    }
    $('summary').innerHTML = html;
    $('downloadNote').textContent = d.late.length
      ? '文件里：星期' + d.late.map(function (x) { return x.day; }).join('、') + ' ' + d.late[0].start + ' 开始，其它天照平常。'
      : '文件里：每一天都照平常。';
    // 时间按钮：标出现在选的
    var cur = C.fmtMin(week.startMin);
    Array.prototype.forEach.call(document.querySelectorAll('#quickTimes .qt'), function (b) {
      b.classList.toggle('on', b.getAttribute('data-t') === cur);
    });
  }

  function ttHtml(tt, suffix) {
    var html = '';
    ['junior', 'senior'].forEach(function (name) {
      var t = tt.tables[name];
      var head = '<td class="c head">节次<br>Period</td><td class="c"></td><td class="c" colspan="2">0</td><td class="gap"></td>';
      var body = '<td class="c head">时间<br>Time</td><td class="c">07:15<br>07:30</td><td class="c">07:30<br>07:45</td>' +
        '<td class="c">' + C.fmtMin(C.PERIOD0_START) + '<br>' + C.fmtMin(tt.startMin) + '</td><td class="gap"></td>';
      t.cells.forEach(function (c) {
        if (c.key === 'classBreak') { head += '<td class="gap"></td>'; body += '<td class="gap"></td>'; return; }
        var isRecess = c.key === 'classRecess';
        var cls = 'c' + (isRecess ? ' recess' : '');
        var short = !isRecess && c.minutes < C.TIMETABLES[name].items.filter(function (x) { return x.label === c.label; })[0].value;
        head += '<td class="' + cls + '">' + (isRecess ? '下课<br>Recess' : esc(c.label)) + '</td>';
        body += '<td class="' + cls + (short ? ' short' : '') + '" title="' + c.minutes + ' 分钟">' + cellTime(c) + '</td>';
      });
      html += '<h3 class="tt-title">' + esc(t.title + suffix) + '<br>' + esc(t.titleEn) + '</h3>' +
        '<table class="tt"><tr>' + head + '</tr><tr>' + body + '</tr></table>';
    });
    return html;
  }

  // ---------- 打铃列表 ----------
  function isUnchanged(r) {
    return state.fileRows.some(function (f) { return C.sameRow(f, r); });
  }

  // 时间表（目前输入的开始时间，不对就用 08:00），用来猜铃声角色
  function currentTT() {
    if (state.tt) return state.tt;
    var w = C.buildWeek(C.parseTime($('startTime').value) || C.DEFAULT_START, readLateDays());
    return w.ok ? w : C.buildWeek(C.DEFAULT_START);
  }

  // 每条铃要有角色；没有的（文件读进来的、旧草稿）按时间 / 文件名猜，再按角色填音乐
  function assignRoles(rows) {
    var tt = currentTT();
    rows.forEach(function (r) { if (r.role == null) r.role = C.guessRole(tt, r, state.music); });
    return C.applyRoles(rows, state.music);
  }

  function roleSelect(r) {
    var o = C.CATEGORIES.map(function (c) {
      return '<option value="' + c + '"' + (r.role === c ? ' selected' : '') + '>' + C.CATEGORY_NAMES[c] + '</option>';
    }).join('') + '<option value=""' + (r.role ? '' : ' selected') + '>其它（自己填）</option>';
    return '<select class="role role-' + (r.role || 'other') + '" data-f="role">' + o + '</select>';
  }

  function passFilter(r, f) {
    if (C.CATEGORIES.indexOf(f) >= 0) return r.role === f;
    if (f === 'other') return !r.role;
    if (f === 'weekday') return (r.days & C.MON_FRI) !== 0;
    if (f === 'sat') return (r.days & C.SAT) !== 0;
    if (f === 'sun') return (r.days & 64) !== 0;
    if (f === 'changed') return !isUnchanged(r);
    return true;
  }

  function sortRows() {
    state.rows.sort(function (a, b) { return a.time - b.time || a.days - b.days; });
  }

  function renderBells() {
    var f = $('filter').value;
    var check = C.validateRows(state.rows);
    var badRows = {};
    check.errors.forEach(function (e) { badRows[e.row] = true; });
    var html = '', shown = 0;
    state.rows.forEach(function (r, i) {
      if (!passFilter(r, f)) return;
      shown++;
      var cls = badRows[i + 1] ? 'invalid' : (isUnchanged(r) ? '' : 'changed');
      var days = '';
      for (var d = 0; d < 7; d++) {
        days += '<label title="星期' + C.DAY_NAMES[d] + '"><input type="checkbox" data-f="day" data-d="' + d + '"' +
          ((r.days & (1 << d)) ? ' checked' : '') + '><span>' + C.DAY_NAMES[d] + '</span></label>';
      }
      var role = r.rawTasks ? '' : roleSelect(r);
      if (r.kind === 'custom') role += ' <span class="tag custom">新增</span>';
      var music = r.rawTasks ? '<span class="tag">（不是播放音乐的任务，照原文件保留）</span>' :
        r.role ? '<span class="music-fixed" title="照上面「' + C.CATEGORY_NAMES[r.role] + '音乐」，要改请改上面">' + esc(r.music) + '</span>' :
        '<input type="text" class="music" data-f="music" list="musicList" value="' + esc(r.music) + '">';
      html += '<tr data-uid="' + r.uid + '" class="' + cls + '">' +
        '<td class="num">' + (i + 1) + '</td>' +
        '<td><input type="text" class="time" data-f="time" value="' + C.fmtSec(r.time) + '" inputmode="numeric"></td>' +
        '<td><input type="text" class="title" data-f="title" value="' + esc(r.title) + '"></td>' +
        '<td><span class="days">' + days + '</span></td>' +
        '<td>' + role + '</td>' +
        '<td class="music-cell">' + music + '</td>' +
        '<td><button type="button" class="link-danger" data-f="del">删除</button></td>' +
        '</tr>';
    });
    if (!shown) html = '<tr><td colspan="7" class="hint" style="padding:12px">没有符合筛选的铃。</td></tr>';
    $('bellBody').innerHTML = html;
    $('bellCount').textContent = '共 ' + state.rows.length + ' 条' + (f !== 'all' ? '，显示 ' + shown + ' 条' : '');
    renderSummary(check);
    renderCompare();
  }

  // ---------- 修改前后对比 ----------
  var CMP_TEXT = { same: '不变', changed: '改了', 'new': '新增', removed: '删除' };

  function cmpEntry(r) {
    var music = r.rawTasks ? '（不是播放音乐的任务）' : r.music;
    return '<div class="cmp-line"><b>' + esc(C.daysText(r.days)) + '</b> · ' + esc(music) + '</div>';
  }

  function renderCompare() {
    var groups = C.compareRows(state.fileRows, state.rows);
    var only = $('cmpOnlyChanged').checked;
    var n = { same: 0, changed: 0, 'new': 0, removed: 0 }, html = '';
    groups.forEach(function (g) {
      n[g.status]++;
      if (only && g.status === 'same') return;
      html += '<tr class="cmp-' + g.status + '">' +
        '<td class="cmp-time">' + C.fmtSec(g.time) + '</td>' +
        '<td>' + (g.before.length ? g.before.map(cmpEntry).join('') : '<span class="muted">（没有）</span>') + '</td>' +
        '<td>' + (g.after.length ? g.after.map(cmpEntry).join('') : '<span class="muted">（没有，不打）</span>') + '</td>' +
        '<td><span class="tag cmp-' + g.status + '">' + CMP_TEXT[g.status] + '</span></td></tr>';
    });
    if (!html) html = '<tr><td colspan="4" class="hint" style="padding:12px">' + (only ? '和原文件完全一样，没有改变。' : '没有铃。') + '</td></tr>';
    $('cmpBody').innerHTML = html;
    $('cmpCount').textContent = '不变 ' + n.same + '，改了 ' + n.changed + '，新增 ' + n['new'] + '，删除 ' + n.removed;

    var mask = C.changedDays(state.fileRows, state.rows), yes = [], no = [];
    for (var d = 0; d < 7; d++) ((mask & (1 << d)) ? yes : no).push(C.DAY_NAMES[d]);
    $('cmpDays').innerHTML = yes.length
      ? '<span class="cmp-yes">打铃有改变：星期' + yes.join('、') + '</span>　<span class="cmp-no">照原文件：' + (no.length ? '星期' + no.join('、') : '（没有）') + '</span>'
      : '<span class="cmp-no">每一天的打铃都和原文件一样。</span>';
  }

  function renderSummary(check) {
    var changed = state.rows.filter(function (r) { return !isUnchanged(r); }).length;
    var removed = state.fileRows.filter(function (fr) {
      return !state.rows.some(function (r) { return C.sameRow(fr, r); });
    }).length;
    $('diffInfo').textContent = (changed || removed)
      ? '和原文件相比：' + changed + ' 条新的或改过（标黄），' + removed + ' 条原文件的铃已不在列表里。'
      : '和原文件完全一样。';

    var p = '';
    function where(e) { return e.row ? '第 ' + e.row + ' 条：' : ''; }
    check.errors.forEach(function (e) { p += '<li class="err">[错误] ' + where(e) + esc(e.msg) + '</li>'; });
    check.warnings.forEach(function (e) { p += '<li class="warn">[提醒] ' + where(e) + esc(e.msg) + '</li>'; });
    $('problems').innerHTML = p;
    $('bellProblems').innerHTML = p;
  }

  function refreshMusicList() {
    var set = {};
    state.fileRows.concat(state.rows).forEach(function (r) { if (r.music) set[r.music] = true; });
    C.CATEGORIES.forEach(function (c) { if (state.music[c]) set[state.music[c]] = true; });
    $('musicList').innerHTML = Object.keys(set).sort(function (a, b) { return a.localeCompare(b, 'zh'); })
      .map(function (m) { return '<option value="' + esc(m) + '">'; }).join('');
  }

  function saveDraft() {
    lsSet(DRAFT_KEY, JSON.stringify({
      v: 2, baseName: state.baseName, base: state.base, startText: state.startText, music: state.music,
      rows: state.rows.map(function (r) { var o = Object.assign({}, r); delete o.uid; return o; })
    }));
  }

  function findRow(uid) {
    for (var i = 0; i < state.rows.length; i++) if (state.rows[i].uid === uid) return state.rows[i];
    return null;
  }

  // 编辑：输入时只改资料，离开格子（change）时再重排、重画
  function onBellInput(e) {
    var el = e.target, f = el.getAttribute('data-f');
    var tr = el.closest('tr'); if (!tr || !f) return;
    var r = findRow(Number(tr.getAttribute('data-uid'))); if (!r) return;
    if (f === 'title') r.title = el.value;
    else if (f === 'music') r.music = el.value;
    else return;
    tr.className = isUnchanged(r) ? '' : 'changed';
    saveDraft();
  }

  function onBellChange(e) {
    var el = e.target, f = el.getAttribute('data-f');
    var tr = el.closest('tr'); if (!tr || !f) return;
    var r = findRow(Number(tr.getAttribute('data-uid'))); if (!r) return;
    if (f === 'time') {
      var m = C.parseTime(el.value);
      if (m == null) { el.classList.add('bad'); showMsg('bad', '时间格式不对：请输入 24 小时制，例如 0835 或 08:35。'); return; }
      el.classList.remove('bad');
      r.time = m * 60;
      if (r.kind === 'file' || r.kind === 'auto' || r.kind === 'fixed') r.title = C.fmtMin(m).replace(':', '.') + r.title.replace(/^\d{2}\.\d{2}/, '');
      sortRows();
    } else if (f === 'day') {
      var bit = 1 << Number(el.getAttribute('data-d'));
      r.days = el.checked ? (r.days | bit) : (r.days & ~bit);
    } else if (f === 'role') {
      r.role = el.value;
      C.applyRoles([r], state.music);
    } else if (f === 'music') {
      r.music = el.value.trim();
      refreshMusicList();
    } else if (f === 'title') {
      r.title = el.value.trim();
    } else return;
    saveDraft();
    renderBells();
  }

  function onBellClick(e) {
    var el = e.target;
    if (el.getAttribute('data-f') !== 'del') return;
    if (!el.classList.contains('armed')) {
      el.classList.add('armed'); el.textContent = '确定删除？';
      setTimeout(function () { if (el.isConnected) { el.classList.remove('armed'); el.textContent = '删除'; } }, 3000);
      return;
    }
    var uid = Number(el.closest('tr').getAttribute('data-uid'));
    state.rows = state.rows.filter(function (r) { return r.uid !== uid; });
    saveDraft();
    renderBells();
    showMsg('good', '已删除一条铃。');
  }

  // ---------- 生成 ----------
  function rowsSignature(rows) {
    return rows.map(function (r) { return r.time + '|' + r.days + '|' + r.title + '|' + r.music; }).sort().join('\n');
  }

  function hasManualEdits() {
    var now = rowsSignature(state.rows);
    if (now === rowsSignature(state.fileRows)) return false;
    if (state.lastGenerated && now === state.lastGenerated) return false;
    return true;
  }

  // 晚开始的星期（勾选框 → 位元）
  function readLateDays() {
    var mask = 0;
    Array.prototype.forEach.call($('lateDays').querySelectorAll('input'), function (el) {
      if (el.checked) mask |= 1 << Number(el.getAttribute('data-d'));
    });
    return mask;
  }

  function showLateDays(mask) {
    Array.prototype.forEach.call($('lateDays').querySelectorAll('input'), function (el) {
      el.checked = (mask & (1 << Number(el.getAttribute('data-d')))) !== 0;
    });
  }

  function readStart() {
    var input = $('startTime');
    var m = C.parseTime(input.value);
    var lateDays = readLateDays();
    if (m != null && m !== C.DEFAULT_START && !lateDays) {
      showMsg('bad', '[错误] 开始上课不是 ' + C.fmtMin(C.DEFAULT_START) + '，请勾选是哪几天晚开始。', true);
      return null;
    }
    var tt = C.buildWeek(m, lateDays);
    if (!tt.ok) { input.classList.add('bad'); showMsg('bad', '[错误] ' + tt.error, true); return null; }
    input.classList.remove('bad');
    input.value = C.fmtMin(m);
    state.startText = input.value;
    state.lateDays = lateDays;
    return tt;
  }

  // 回传 { class, dismiss, morning, close }；有错回传 null
  function readMusic() {
    var out = {};
    for (var i = 0; i < C.CATEGORIES.length; i++) {
      var c = C.CATEGORIES[i], f = MUSIC_FIELDS[c];
      var el = $(f[0]), v = el.value.trim();
      el.classList.remove('bad');
      if (c === 'class' && !v) { el.classList.add('bad'); showMsg('bad', '[错误] 请先填「上课音乐」。', true); return null; }
      if (C.musicBytes(v) > C.MUSIC_MAX_BYTES) {
        el.classList.add('bad');
        showMsg('bad', '[错误] ' + f[1] + '的文件名太长（最多 ' + C.MUSIC_MAX_BYTES + ' 字节，一个中文字算 3 字节）。', true);
        return null;
      }
      out[c] = v;
    }
    state.music = out;
    return out;
  }

  function showMusic() {
    C.CATEGORIES.forEach(function (c) { $(MUSIC_FIELDS[c][0]).value = state.music[c] || ''; });
  }

  function generate(force) {
    var tt = readStart(); if (!tt) return;
    var music = readMusic(); if (!music) return;
    if (!force && hasManualEdits()) { $('confirmBar').hidden = false; return; }
    $('confirmBar').hidden = true;
    renderTimetable(tt);
    var bells = C.buildBells(tt, music);
    // 和原文件一样的铃，沿用原文件的名称和位置（名称会和别的铃重复就不沿用）
    var taken = {};
    bells.forEach(function (b) { taken[b.title] = true; });
    state.rows = bells.map(function (b) {
      var same = state.fileRows.filter(function (f) { return f.time === b.time && f.days === b.days && f.music === b.music; })[0];
      if (same) {
        if (same.title !== b.title && !taken[same.title]) { delete taken[b.title]; b.title = same.title; taken[b.title] = true; }
        b.prefix = same.prefix; b.orig = same.orig; b.origIndex = same.origIndex;
      }
      return withUid(b);
    });
    state.lastGenerated = rowsSignature(state.rows);
    saveDraft();
    refreshMusicList();
    renderBells();
    var mask = C.changedDays(state.fileRows, state.rows);
    showMsg('good', mask ? '✔ 算好了：星期' + C.daysText(mask) + '的铃有改变。看第 2 步确认，再到第 3 步下载。'
      : '✔ 算好了：和平常一样。');
  }

  // ---------- 导入 / 导出 ----------
  function loadFile(text, name, fromDraft) {
    var res = C.parseDeviceFile(text);
    if (!res.ok) { showMsg('bad', '[错误] ' + name + '：' + res.error, true); return false; }
    state.base = res.file;
    state.baseName = name;
    state.fileRows = res.rows.map(withUid);
    if (!fromDraft) {
      state.lastGenerated = null;
      // 每一类的音乐照文件里最常用的（按 08:00 或输入的开始时间判断类别）
      var found = C.musicByCategory(currentTT(), res.rows);
      if (found['class']) { state.music = found; showMusic(); }
      state.rows = res.rows.map(withUid);
      state.roleFixed = assignRoles(state.rows);
    }
    renderFileInfo();
    return true;
  }

  function renderFileInfo() {
    var info = (state.base && state.base.deviceConfig && state.base.deviceConfig.deviceInfo) || {};
    $('fileInfo').innerHTML = '目前的底稿：<b>' + esc(state.baseName) + '</b>' +
      (info.deviceName ? '（设备 ' + esc(info.deviceName) + '，固件 ' + esc(info.firmwareVersion || '?') + '，原有 ' + state.fileRows.length + ' 条铃）' : '') +
      '。Restore 时只选恢复打铃排程，不要恢复设备设置。';
  }

  function exportFile() {
    if (!state.base) { showMsg('bad', '[错误] 还没有底稿。请先「导入别的 PT1801 文件」。', true); return; }
    var check = C.validateRows(state.rows);
    if (check.errors.length) {
      renderSummary(check);
      showMsg('bad', '[错误] 有 ' + check.errors.length + ' 个问题，没有下载。请看红字写的是哪一条，改好再按。', true);
      $(isBellsPage() ? 'bellProblems' : 'sec-export').scrollIntoView();
      return;
    }
    var nowSec = Math.floor(Date.now() / 1000);
    var rows = state.rows;
    var out = C.buildDeviceFile(state.base, rows, nowSec);
    var filename = C.deviceFileName(new Date());
    var text = JSON.stringify(out);
    var done = function () {
      showMsg('good', '✔ 已下载 ' + filename + '（' + rows.length + ' 条铃' +
        (check.warnings.length ? '，有 ' + check.warnings.length + ' 个提醒，请看黄字' : '') + '）。用 PT1801 的 Restore 导入，只选恢复打铃排程。', true);
    };
    if (hostDownloads) {
      // 在 claude.ai 预览里：浏览器不准网页直接下载，要经过 claude.ai 的下载确认
      hostDownloads.save({ filename: filename, data: text }).then(done, function (err) {
        if (err && err.code === 'declined') showMsg('warn', '已取消下载。');
        else showMsg('bad', '[错误] 下载失败（' + ((err && err.code) || '未知') + '）。请改用 GitHub Pages 的网址打开再下载。', true);
      });
      return;
    }
    var blob = new Blob([text], { type: 'application/json' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
    done();
  }

  function onImport(e) {
    var file = e.target.files[0]; if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      if (loadFile(String(reader.result), file.name, false)) {
        saveDraft(); refreshMusicList(); renderBells();
        var tt = readStart(); if (tt) renderTimetable(tt);
        showMsg('good', '✔ 已导入 ' + file.name + '：' + state.fileRows.length + ' 条铃。' + roleFixedText(state.roleFixed));
      }
      e.target.value = '';
    };
    reader.onerror = function () { showMsg('bad', '[错误] 读不到这个文件。请再选一次。', true); };
    reader.readAsText(file, 'utf-8');
  }

  function resetToFile() {
    var btn = $('resetBtn');
    if (!btn.classList.contains('armed')) {
      btn.classList.add('armed'); btn.textContent = '再按一次：确定恢复';
      setTimeout(function () { btn.classList.remove('armed'); btn.textContent = '恢复为原文件'; }, 3000);
      return;
    }
    btn.classList.remove('armed'); btn.textContent = '恢复为原文件';
    state.rows = state.fileRows.map(function (r) { var o = withUid(r); delete o.role; return o; });
    var n = assignRoles(state.rows);
    state.lastGenerated = null;
    saveDraft(); renderBells();
    showMsg('good', '✔ 已恢复为 ' + state.baseName + ' 的打铃列表。' + roleFixedText(n));
  }

  function addRow() {
    var last = state.rows[state.rows.length - 1];
    var t = last ? Math.min(last.time + 300, 86340) : 8 * 3600;
    var r = withUid({ time: t, days: C.MON_FRI, title: C.fmtSec(t).replace(':', '.'), music: '', kind: 'custom', prefix: 0, role: 'class' });
    C.applyRoles([r], state.music);
    state.rows.push(r);
    sortRows(); saveDraft(); refreshMusicList();
    $('filter').value = 'all';
    renderBells();
    var tr = document.querySelector('tr[data-uid="' + state.rows.filter(function (r) { return r.kind === 'custom'; }).pop().uid + '"] input.time');
    if (tr) { tr.focus(); tr.select(); }
  }

  // 上面的音乐改了：所有选这个角色的铃一起换
  function onMusicChange() {
    var m = readMusic(); if (!m) return;
    var n = C.applyRoles(state.rows, m);
    saveDraft(); refreshMusicList(); renderBells();
    showMsg('good', n ? '✔ 已按铃声角色换了 ' + n + ' 条铃的音乐。' : '音乐已保存（没有铃要换）。');
  }

  function roleFixedText(n) {
    return n ? n + ' 条铃原来的音乐文件名和它的铃声角色不一样，已改成角色的音乐（标黄）；如果原来是故意的，把那条的铃声改成「其它」再填文件名。' : '';
  }

  // ---------- 导航：目前区块 ----------
  // 两页：首页（上课时间、时间表、导出、说明）和打铃列表页（#bells：左边修改、右边预览）
  function isBellsPage() { return location.hash === '#bells'; }

  function showPage() {
    var bells = isBellsPage();
    document.body.setAttribute('data-page', bells ? 'bells' : 'home');
    if (bells) { window.scrollTo(0, 0); }
    else if (location.hash) {
      var el = document.querySelector(location.hash);
      if (el) el.scrollIntoView();
    }
    updateNav();
  }

  function updateNav() {
    var links = Array.prototype.slice.call(document.querySelectorAll('.links a'));
    var cur = null;
    if (isBellsPage()) {
      cur = links.filter(function (a) { return a.getAttribute('data-page') === 'bells'; })[0];
    } else {
      var secs = links.filter(function (a) { return !a.getAttribute('data-page'); });
      var y = window.scrollY + 90;
      cur = secs[0];
      secs.forEach(function (a) {
        var sec = document.querySelector(a.getAttribute('href'));
        if (sec && sec.offsetTop <= y) cur = a;
      });
      if (window.innerHeight + window.scrollY >= document.body.scrollHeight - 4) cur = secs[secs.length - 1];
    }
    links.forEach(function (a) { a.classList.toggle('active', a === cur); });
  }

  function initNav() {
    window.addEventListener('hashchange', showPage);
    window.addEventListener('scroll', updateNav, { passive: true });
    showPage();
  }


  // ---------- 启动 ----------
  function restoreDraft() {
    var raw = lsGet(DRAFT_KEY); if (!raw) return false;
    try {
      var d = JSON.parse(raw);
      if (!d || d.v !== 2 || !d.base || !Array.isArray(d.rows)) return false;
      if (!loadFile(JSON.stringify(d.base), d.baseName || '上次的底稿', true)) return false;
      state.music = d.music || {};
      state.startText = d.startText || '08:00';
      showMusic();
      $('startTime').value = state.startText;
      state.rows = d.rows.map(withUid);
      assignRoles(state.rows);
      return true;
    } catch (e) { return false; }
  }

  // claude.ai 预览专用（GitHub Pages 上没有 window.claude，照常用浏览器下载）
  var hostDownloads = null;
  function initHost() {
    try {
      if (window.claude && typeof window.claude.use === 'function') {
        window.claude.use('downloads').then(function (d) { hostDownloads = d; }, function () { });
      }
    } catch (e) { /* 忽略 */ }
  }

  function start() {
    initHost();
    $('footerText').textContent = '© ' + new Date().getFullYear() + ' 循人中学 · ' + C.APP_TITLE + ' · v' + C.APP_VERSION;
    document.title = C.APP_TITLE + ' v' + C.APP_VERSION;
    initTheme();
    tick(); setInterval(tick, 1000);
    initNav();

    // 一选好就自动算
    $('startTime').addEventListener('keydown', function (e) { if (e.key === 'Enter') generate(false); });
    $('startTime').addEventListener('change', function () { generate(false); });
    $('lateDays').addEventListener('change', function () { generate(false); });
    Array.prototype.forEach.call(document.querySelectorAll('#quickTimes .qt'), function (b) {
      b.addEventListener('click', function () { $('startTime').value = b.getAttribute('data-t'); generate(false); });
    });
    $('backNormalBtn').addEventListener('click', function () {
      $('startTime').value = C.fmtMin(C.DEFAULT_START); generate(false);
      $('sec-start').scrollIntoView();
    });
    $('confirmYes').addEventListener('click', function () { generate(true); });
    $('confirmNo').addEventListener('click', function () { $('confirmBar').hidden = true; });
    $('bellBody').addEventListener('input', onBellInput);
    $('bellBody').addEventListener('change', onBellChange);
    $('bellBody').addEventListener('click', onBellClick);
    $('filter').addEventListener('change', renderBells);
    $('cmpOnlyChanged').addEventListener('change', renderCompare);
    $('addBtn').addEventListener('click', addRow);
    C.CATEGORIES.forEach(function (c) { $(MUSIC_FIELDS[c][0]).addEventListener('change', onMusicChange); });
    $('resetBtn').addEventListener('click', resetToFile);
    $('exportBtn').addEventListener('click', exportFile);
    $('exportBtn2').addEventListener('click', exportFile);
    $('importFile').addEventListener('change', onImport);
    $('printBtn').addEventListener('click', function () { window.print(); });

    var restored = restoreDraft();
    var tt = C.buildWeek(C.parseTime($('startTime').value) || C.DEFAULT_START, readLateDays());
    if (!tt.ok) tt = C.buildWeek(C.DEFAULT_START);
    renderTimetable(tt);

    if (restored) {
      refreshMusicList(); renderBells();
      showMsg('good', '已接着上次的编辑（' + state.rows.length + ' 条铃）。要重新开始，按「恢复为原文件」或导入新文件。');
      return;
    }
    fetch(TEMPLATE_URL, { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); })
      .then(function (text) {
        if (loadFile(text, TEMPLATE_URL, false)) {
          saveDraft(); refreshMusicList(); renderBells();
          if (state.roleFixed) showMsg('warn', roleFixedText(state.roleFixed), true);
        }
      })
      .catch(function () {
        renderFileInfo(); renderBells();
        showMsg('warn', '读不到内置的 PT1801 文件（直接双击打开 index.html 时会这样）。请按「导出 / 导入」里的「导入别的 PT1801 文件」，选设备导出的 JSON。', true);
      });
  }

  App.ui = { start: start };
  document.addEventListener('DOMContentLoaded', start);
})((window.App = window.App || {}));

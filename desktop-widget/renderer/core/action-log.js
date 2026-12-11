/* 動作紀錄：哪一台電腦、做了什麼。
   store.js 每次存檔時比對修改前後的資料，自動寫成一行中文，存在 state.actionLog 跟著雲端同步。 */
(function (root) {
  'use strict';

  const LS_DEVICE = 'classpet.device.v1';
  const MAX = 500;
  const MERGE_MS = 60000; // 一分鐘內同一台重複同一個動作（例如連續調整設定）併成一筆
  const randomId = () => Math.random().toString(36).slice(2, 8);
  let memory = null;

  /* ---------- 這台電腦 ---------- */
  function appName() {
    if (root.desktopWidget) return '桌面小工具';
    return /student\.html/.test((root.location && root.location.pathname) || '') ? '學生前台' : '老師後台';
  }

  function defaultName(id) {
    if (root.desktopWidget && root.desktopWidget.computerName) return root.desktopWidget.computerName;
    const ua = (root.navigator && root.navigator.userAgent) || '';
    const kind = /iPad|Tablet/i.test(ua) ? '平板' : /iPhone|Android/i.test(ua) ? '手機' : /Mac OS/i.test(ua) ? 'Mac' : '電腦';
    const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '';
    return kind + (browser ? ' ' + browser : '') + '（' + id.slice(0, 4).toUpperCase() + '）';
  }

  function device() {
    let d = null;
    try { d = JSON.parse(root.localStorage.getItem(LS_DEVICE)); } catch (e) { /* 重新產生 */ }
    d = d || memory;
    if (!d || !d.id) { d = { id: randomId(), name: '' }; saveDevice(d); }
    return { id: d.id, name: d.name || defaultName(d.id), custom: !!d.name };
  }

  function saveDevice(d) {
    memory = d;
    try { root.localStorage.setItem(LS_DEVICE, JSON.stringify(d)); } catch (e) { /* 無痕模式 */ }
  }

  function setDeviceName(name) {
    saveDevice({ id: device().id, name: String(name || '').trim().slice(0, 20) });
    return device();
  }

  /* ---------- 比對修改前後 ---------- */
  const IGNORE = ['updatedAt', 'syncSeq', 'actionLog', 'dailyTaskDate'];

  function snapshot(state) {
    const out = {};
    Object.keys(state).forEach((k) => { if (IGNORE.indexOf(k) < 0) out[k] = JSON.stringify(state[k]); });
    return out;
  }

  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const changedFields = (a, b) => Object.keys(Object.assign({}, a, b)).filter((k) => !same(a[k], b[k]));
  const signed = (n) => (n > 0 ? '+' : '') + n;

  function listNames(names) {
    return names.length > 6 ? names.slice(0, 6).join('、') + ' 等 ' + names.length + ' 人' : names.join('、');
  }

  function amount(e) {
    const parts = [];
    if (e.points) parts.push(signed(e.points) + ' 點');
    if (e.xp) parts.push(signed(e.xp) + ' XP');
    if (e.coins) parts.push(signed(e.coins) + ' 金幣');
    return parts.join('、');
  }

  function ledgerLines(before, after, who) {
    const oldById = new Map(before.map((e) => [e.id, e]));
    const ids = new Set(after.map((e) => e.id));
    const text = (verb, e) => verb + '「' + (e.label || '') + '」' + amount(e) + '：' + who(e.studentIds || []);
    const added = after.filter((e) => !oldById.has(e.id));
    const lines = added.map((e) => text(
      e.ruleId === 'redeem' || e.ruleId === 'feed' ? '' : e.points < 0 ? '扣分' : e.points > 0 ? '加分' : '紀錄', e));
    /* 紀錄滿 2000 筆時，新增會擠掉最舊的，那不是刪除 */
    if (!(added.length && after.length >= 2000)) {
      before.filter((e) => !ids.has(e.id)).forEach((e) => lines.push(text('刪除紀錄', e)));
    }
    after.forEach((e) => {
      const o = oldById.get(e.id);
      if (!o || same(o, e)) return;
      if (e.undone && !o.undone) lines.push(text('撤銷', e));
      else lines.push(text('修改紀錄', e) + (amount(o) !== amount(e) ? '（原本 ' + (amount(o) || '0') + '）' : ''));
    });
    return lines;
  }

  const LISTS = {
    rules: ['規則', 'label'], shop: ['商品', 'name'], dailyTasks: ['今日任務', 'title'], groups: ['小隊', 'name'],
    chestPrizes: ['寶箱獎品', 'name'], badgeDefs: ['徽章', 'name'], ruleCategories: ['規則分類', 'label'],
    customPets: ['自訂寵物', 'name'], messages: ['訊息', 'title'],
  };

  function listLines(key, before, after, who) {
    const [kind, field] = LISTS[key];
    const label = (x) => '「' + (x[field] || '') + '」';
    const oldById = new Map(before.map((x) => [x.id, x]));
    const ids = new Set(after.map((x) => x.id));
    const lines = [];
    after.forEach((x) => {
      const o = oldById.get(x.id);
      if (!o) { lines.push((key === 'messages' ? '發送' : '新增') + kind + label(x)); return; }
      let fields = changedFields(o, x);
      if (!fields.length) return;
      if (key === 'messages') fields = fields.filter((f) => f !== 'readBy' && f !== 'claimedBy');
      if (key === 'dailyTasks' && fields.indexOf('doneBy') >= 0) {
        const was = o.doneBy || [], now = x.doneBy || [];
        const on = now.filter((id) => was.indexOf(id) < 0), off = was.filter((id) => now.indexOf(id) < 0);
        if (on.length) lines.push('今日任務' + label(x) + '勾選完成：' + who(on));
        if (off.length) lines.push('今日任務' + label(x) + '取消完成：' + who(off));
        fields = fields.filter((f) => ['doneBy', 'done', 'rewardedBy', 'bonusDone'].indexOf(f) < 0);
      }
      if (key === 'groups') {
        if (fields.indexOf('lastChestPrize') >= 0 && x.lastChestPrize) lines.push('小隊' + label(x) + '抽中寶箱獎品：' + x.lastChestPrize.name);
        fields = fields.filter((f) => ['chestsOpened', 'lotteryDrawsUsed', 'lastChestPrize'].indexOf(f) < 0);
      }
      if (fields.length) lines.push('修改' + kind + label(x));
    });
    before.filter((x) => !ids.has(x.id)).forEach((x) => lines.push('刪除' + kind + label(x)));
    if (!lines.length && before.length === after.length && before.some((x, i) => x.id !== after[i].id)) lines.push('調整' + kind + '順序');
    return lines;
  }

  const STUDENT_FIELDS = {
    name: '姓名', no: '座號', groupId: '小隊', points: '點數', xp: 'XP', coins: '金幣', petId: '寵物', petName: '寵物名字',
    petPathId: '寵物路線', pets: '收藏寵物', displayPetKey: '展示寵物', cosmetics: '造型', equipped: '穿戴造型',
    avatarStageIdx: '頭像造型', badges: '徽章', unlockedPaths: '解鎖路線',
  };

  function studentLines(before, after) {
    const oldById = new Map(before.map((x) => [x.id, x]));
    const ids = new Set(after.map((x) => x.id));
    const added = after.filter((x) => !oldById.has(x.id)).map((x) => x.name);
    const removed = before.filter((x) => !ids.has(x.id)).map((x) => x.name);
    const edits = new Map(); // 同樣的修改併成一行
    after.forEach((x) => {
      const o = oldById.get(x.id);
      if (!o) return;
      const what = changedFields(o, x).map((f) => STUDENT_FIELDS[f]).filter(Boolean).join('、');
      if (what) edits.set(what, (edits.get(what) || []).concat(x.name));
    });
    const lines = [];
    if (added.length) lines.push('新增學生：' + listNames(added));
    if (removed.length) lines.push('刪除學生：' + listNames(removed));
    edits.forEach((names, what) => lines.push('修改學生' + what + '：' + listNames(names)));
    return lines;
  }

  function attendanceLines(before, after, who) {
    const lines = [];
    const labelOf = (v) => (root.PetAttendance ? root.PetAttendance.label(v || '') : v || '出席');
    Object.keys(Object.assign({}, before, after)).forEach((day) => {
      const a = before[day] || {}, b = after[day] || {};
      const byStatus = new Map();
      changedFields(a, b).forEach((id) => {
        const status = labelOf(b[id]);
        byStatus.set(status, (byStatus.get(status) || []).concat(id));
      });
      byStatus.forEach((ids, status) => lines.push('點名 ' + day.slice(5).replace('-', '/') + ' 設為' + status + '：' + who(ids)));
    });
    return lines;
  }

  function otherLine(key, before, after) {
    if (key === 'settings') {
      /* 版面大小這類顯示偏好不算動作 */
      const fields = changedFields(before || {}, after || {}).filter((f) => f !== 'avatarCardSize' && f !== 'rosterCardSize');
      if (!fields.length) return '';
      if (fields.length === 1 && fields[0] === 'currentSubject') return '切換上課科目：' + (after.currentSubject || '未指定');
      return '修改系統設定';
    }
    if (key === 'classInfo') {
      const fields = changedFields(before || {}, after || {});
      return fields.every((f) => f === 'classStars' || f === 'classStreak') ? '調整班級分數' : '修改班級資料';
    }
    if (/^(pet|deletedPetIds|pathCapacity)/.test(key)) return '修改寵物設定';
    return { classMission: '修改班級目標', toolbar: '調整快捷列', drawCenter: '使用抽籤', storyline: '更新星野主線', attendance: '點名', redeems: '更新兌換狀態' }[key] || '修改班級資料';
  }

  function describe(snap, state) {
    const keys = Object.keys(Object.assign({}, snap, state)).filter((k) => IGNORE.indexOf(k) < 0 && snap[k] !== JSON.stringify(state[k]));
    if (!keys.length) return [];
    const old = (k) => (snap[k] === undefined ? undefined : JSON.parse(snap[k]));
    const roster = new Map([].concat(old('students') || [], state.students || []).map((x) => [x.id, x.name]));
    const who = (ids) => listNames(ids.map((id) => roster.get(id) || '？'));

    /* 有點數紀錄異動時，其他欄位（學生點數、班級分數…）都是它帶出來的結果，只記紀錄本身 */
    if (keys.indexOf('ledger') >= 0) {
      const lines = ledgerLines(old('ledger') || [], state.ledger || [], who);
      if (lines.length > 8) return lines.slice(0, 8).concat('…另有 ' + (lines.length - 8) + ' 項紀錄異動');
      if (lines.length) return lines;
    }

    let lines = [];
    keys.forEach((k) => {
      if (k === 'ledger') return;
      if (k === 'students') lines = lines.concat(studentLines(old(k) || [], state[k] || []));
      else if (LISTS[k]) lines = lines.concat(listLines(k, old(k) || [], state[k] || [], who));
      else if (k === 'attendance') lines = lines.concat(attendanceLines(old(k) || {}, state[k] || {}, who));
      else lines.push(otherLine(k, old(k), state[k]));
    });
    lines = Array.from(new Set(lines.filter(Boolean)));
    return lines.length > 8 ? lines.slice(0, 8).concat('…另有 ' + (lines.length - 8) + ' 項變更') : lines;
  }

  /* ---------- 寫入與合併 ---------- */
  function append(log, lines) {
    const d = device();
    const now = Date.now();
    const list = (Array.isArray(log) ? log : []).slice();
    lines.forEach((text) => {
      const head = list[0];
      if (head && head.dev === d.id && head.text === text && now - head.ts < MERGE_MS) {
        list[0] = Object.assign({}, head, { ts: now, n: (head.n || 1) + 1 });
      } else {
        list.unshift({ id: 'al' + now.toString(36) + randomId(), ts: now, dev: d.id, name: d.name, app: appName(), text });
      }
    });
    return list.slice(0, MAX);
  }

  /* 兩邊資料分岔時：紀錄兩邊都留，被捨棄那邊的動作標上「未保留」 */
  function merge(kept, discarded) {
    const ids = new Set((kept || []).map((x) => x.id));
    const lost = (discarded || []).filter((x) => !ids.has(x.id)).map((x) => Object.assign({}, x, { lost: true }));
    return (kept || []).concat(lost).sort((a, b) => b.ts - a.ts).slice(0, MAX);
  }

  root.PetActionLog = { MAX, appName, device, setDeviceName, snapshot, describe, append, merge };
})(typeof window !== 'undefined' ? window : globalThis);

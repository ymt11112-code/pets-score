/* 資料層：本機模式（localStorage）／雲端模式（Google Sheets Apps Script）
   對外統一介面 window.PetStore */
(function (global) {
  'use strict';

  const U = global.PetUtil;
  const M = global.PetModel;
  const L = global.PetActionLog;

  const LS_STATE = 'classpet.state.v1';
  const LS_CONF = 'classpet.config.v1';
  const LS_SYNC = 'classpet.sync.v1';       // 這台裝置上次跟雲端對齊到哪一版
  const LS_BACKUP = 'classpet.backup.v1';   // 被覆蓋掉的資料，最多留 3 份
  const LS_PRISTINE = 'classpet.pristine';  // '1'＝還是內建示範資料，老師沒動過

  let state = null;
  let config = {
    mode: 'local', sheetUrl: '', classKey: 'default', pollSeconds: 20,
    github: { owner: '', repo: '', branch: 'main', path: 'assets/img/pets', token: '' },
  };
  const listeners = [];
  let pollTimer = null;
  let saveTimer = null;
  let running = null;          // 進行中的同步（一次只跑一個）
  let conflict = null;         // { cloud, at }：兩邊資料分岔，等老師決定
  let conflictHandler = null;
  let verifiedAt = 0;          // 最後一次確認「本機＝雲端最新」的時間
  let adoptedSeen = Date.now();
  let metaMemory = null;
  let pingTimer = null;
  let blocked = false;         // 被另一台電腦中斷連線
  let presence = { supported: null, devices: [], now: 0, at: 0 }; // supported=false：Apps Script 還沒更新
  let syncStatus = { state: 'idle', message: '本機模式', at: 0 };

  /* ---------- 安全的 localStorage ---------- */
  function lsGet(key) {
    try { return localStorage.getItem(key); } catch (e) { return null; }
  }
  function lsSet(key, val) {
    try { localStorage.setItem(key, val); return true; } catch (e) { return false; }
  }

  function loadConfig() {
    const raw = lsGet(LS_CONF);
    if (raw) {
      try { config = Object.assign(config, JSON.parse(raw)); } catch (e) { /* 忽略壞掉的設定 */ }
    }
    return config;
  }

  function saveConfig(patch) {
    config = Object.assign(config, patch || {});
    lsSet(LS_CONF, JSON.stringify(config));
    return config;
  }

  /* ---------- GitHub 圖片上傳（設定只存在這台電腦，不會跟班級資料一起同步/匯出） ---------- */
  function getGithubConfig() {
    return Object.assign({ owner: '', repo: '', branch: 'main', path: 'assets/img/pets', token: '' }, config.github || {});
  }

  function saveGithubConfig(patch) {
    config.github = Object.assign(getGithubConfig(), patch || {});
    lsSet(LS_CONF, JSON.stringify(config));
    return config.github;
  }

  function githubUploadImage(file, targetPath) {
    const gh = getGithubConfig();
    if (!gh.owner || !gh.repo || !gh.token) return Promise.reject(new Error('請先在「GitHub 上傳設定」填好帳號、Repo 名稱與 Token'));
    const branch = gh.branch || 'main';
    const url = 'https://api.github.com/repos/' + gh.owner + '/' + gh.repo + '/contents/' + targetPath;
    const headers = { Authorization: 'Bearer ' + gh.token, Accept: 'application/vnd.github+json' };

    function readAsBase64() {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('讀取圖片檔案失敗'));
        reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
        reader.readAsDataURL(file);
      });
    }
    function getExistingSha() {
      return fetch(url + '?ref=' + encodeURIComponent(branch), { headers })
        .then((res) => (res.ok ? res.json() : null))
        .then((json) => (json && json.sha) || null)
        .catch(() => null);
    }

    return Promise.all([readAsBase64(), getExistingSha()]).then(([base64, sha]) => {
      const body = { message: '上傳寵物造型圖片：' + targetPath, content: base64, branch };
      if (sha) body.sha = sha;
      return fetch(url, {
        method: 'PUT',
        headers: Object.assign({ 'Content-Type': 'application/json' }, headers),
        body: JSON.stringify(body),
      })
        .then((res) => res.json().then((json) => ({ ok: res.ok, status: res.status, json })).catch(() => ({ ok: res.ok, status: res.status, json: null })))
        .then(({ ok, status, json }) => {
          if (!ok) throw new Error((json && json.message) || ('GitHub 回應錯誤（狀態碼 ' + status + '）'));
          const downloadUrl = json && json.content && json.content.download_url;
          if (!downloadUrl) throw new Error('上傳成功，但沒有拿到圖片網址，請到 GitHub 上手動複製 Raw 連結。');
          return downloadUrl;
        });
    });
  }

  /* 列出 GitHub Repo 某個資料夾底下的檔案／子資料夾，給「從 GitHub 選擇圖片」的介面用 */
  function githubListFiles(path) {
    const gh = getGithubConfig();
    if (!gh.owner || !gh.repo || !gh.token) return Promise.reject(new Error('請先在「GitHub 上傳設定」填好帳號、Repo 名稱與 Token'));
    const branch = gh.branch || 'main';
    const cleanPath = String(path || '').replace(/^\/+|\/+$/g, '');
    const url = 'https://api.github.com/repos/' + gh.owner + '/' + gh.repo + '/contents' + (cleanPath ? '/' + cleanPath : '') + '?ref=' + encodeURIComponent(branch);
    const headers = { Authorization: 'Bearer ' + gh.token, Accept: 'application/vnd.github+json' };
    return fetch(url, { headers })
      .then((res) => res.json().then((json) => ({ ok: res.ok, status: res.status, json })).catch(() => ({ ok: res.ok, status: res.status, json: null })))
      .then(({ ok, status, json }) => {
        if (!ok) {
          let msg = (json && json.message) || ('GitHub 回應錯誤（狀態碼 ' + status + '）');
          if (status === 404) msg += '（請確認這個路徑真的存在、Repo 名稱有沒有打錯，以及 Token 是否已勾選這個 Repo 並開啟 Contents 權限）';
          throw new Error(msg);
        }
        if (!Array.isArray(json)) throw new Error('這不是一個資料夾');
        return json.map((item) => ({ name: item.name, path: item.path, type: item.type, download_url: item.download_url || '' }));
      });
  }

  /* ---------- 事件 ---------- */
  function subscribe(fn) {
    listeners.push(fn);
    return () => {
      const i = listeners.indexOf(fn);
      if (i >= 0) listeners.splice(i, 1);
    };
  }

  function emit() {
    listeners.forEach((fn) => {
      try { fn(state); } catch (e) { console.error(e); }
    });
  }

  function setSync(s, message) {
    syncStatus = { state: s, message, at: Date.now() };
    document.dispatchEvent(new CustomEvent('petsync', { detail: syncStatus }));
  }

  /* ---------- Google Sheets 介接 ---------- */
  function sheetCall(action, payload) {
    if (!config.sheetUrl) return Promise.reject(new Error('尚未設定 Google Sheets 網址'));
    const body = JSON.stringify(Object.assign({ action, classKey: config.classKey || 'default', deviceId: L.device().id }, payload || {}));
    // text/plain 可避開 Apps Script 的 CORS preflight
    return fetch(config.sheetUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body,
      redirect: 'follow',
    })
      .then((res) => res.text())
      .then((txt) => {
        let json;
        try { json = JSON.parse(txt); } catch (e) { throw new Error('回應格式不正確，請確認 Apps Script 已部署為「網頁應用程式」'); }
        if (json.blocked && !json.ok) setBlocked(true);
        if (!json.ok) throw new Error(json.error || '雲端操作失敗');
        return json;
      });
  }

  /* ---------- 同步：避免舊資料蓋掉新資料 ----------
     每台裝置記住「上次對齊的雲端版本」(base)。每次同步都先讀雲端再決定：
       雲端還停在 base           → 這台有新操作，上傳
       雲端變了、這台沒新操作     → 載入雲端
       雲端變了、這台也有新操作   → 停止同步，請老師選（另一份會備份）
     updatedAt 是版本識別；syncSeq 每次修改 +1，雲端的序號變小代表被舊資料蓋過。 */
  const syncKey = () => (config.sheetUrl || '') + '|' + (config.classKey || 'default');
  const blankMeta = () => ({ key: syncKey(), base: null, seq: 0, dirty: false, sent: [], adoptedAt: 0 });

  function readMeta() {
    let m = null;
    try { m = JSON.parse(lsGet(LS_SYNC)); } catch (e) { /* 當作沒有紀錄 */ }
    m = m || metaMemory;
    return m && m.key === syncKey() ? Object.assign(blankMeta(), m) : blankMeta();
  }
  function writeMeta(patch) {
    metaMemory = Object.assign(readMeta(), patch);
    lsSet(LS_SYNC, JSON.stringify(metaMemory));
  }

  const isPristine = () => lsGet(LS_PRISTINE) === '1';
  function clearPristine() { if (isPristine()) lsSet(LS_PRISTINE, '0'); }

  function listBackups() {
    try { const list = JSON.parse(lsGet(LS_BACKUP)); return Array.isArray(list) ? list : []; } catch (e) { return []; }
  }
  function saveBackup(data, label) {
    const next = [{ at: Date.now(), label, state: data }].concat(listBackups()).slice(0, 3);
    /* 空間不夠時少留幾份舊的 */
    for (let n = next.length; n > 0; n--) if (lsSet(LS_BACKUP, JSON.stringify(next.slice(0, n)))) return;
  }

  const cloudState = (res) => (res && res.state && res.state.students ? res.state : null);

  function compare(cloud) {
    const m = readMeta();
    const rev = cloud.updatedAt || 0;
    const mine = state.updatedAt || 0;
    if (rev === mine) return 'same';
    if (isPristine()) return 'cloud';
    if (m.base === null) return rev > mine ? 'cloud' : 'ask';  // 第一次用這個版本，沒有紀錄可比
    if (rev === m.base || (rev > m.base && m.sent.indexOf(rev) >= 0)) return 'upload';
    if (!m.dirty && rev > m.base && (cloud.syncSeq || 0) >= m.seq) return 'cloud';
    return 'ask';
  }

  function adopt(cloud) {
    const rev = cloud.updatedAt || 0;
    state = migrate(cloud);
    state.updatedAt = rev;
    persistLocal();
    clearPristine();
    adoptedSeen = Date.now();
    writeMeta({ base: rev, seq: cloud.syncSeq || 0, dirty: false, adoptedAt: adoptedSeen });
    emit();
  }

  function upload() {
    const rev = state.updatedAt || 0;
    const seq = state.syncSeq || 0;
    writeMeta({ sent: readMeta().sent.concat(rev).slice(-30) });
    return sheetCall('save', { state }).then(() => {
      writeMeta({ base: rev, seq, dirty: state.updatedAt === rev ? false : readMeta().dirty });
    });
  }

  function raiseConflict(cloud) {
    conflict = { cloud, at: Date.now() };
    clearTimeout(saveTimer);
    saveTimer = null;
    setSync('conflict', '雲端和這台的資料不一樣，請選擇要保留哪一份（同步暫停中）');
    if (conflictHandler) conflictHandler();
  }

  function onConflict(fn) {
    conflictHandler = fn;
    if (conflict) fn();
  }

  function summarize(data, otherIds) {
    const ledger = data.ledger || [];
    const nameOf = (id) => ((data.students || []).find((x) => x.id === id) || {}).name || '？';
    const only = ledger.filter((e) => !otherIds.has(e.id));
    return {
      className: (data.classInfo || {}).className || '',
      updatedAt: data.updatedAt || 0,
      records: ledger.length,
      latestAt: ledger.reduce((max, e) => Math.max(max, e.ts || 0), 0),
      points: (data.students || []).reduce((sum, x) => sum + (x.points || 0), 0),
      only: only.length,
      onlyList: only.slice(0, 4).map((e) => ({ ts: e.ts, label: e.label, points: e.points || 0, names: (e.studentIds || []).map(nameOf) })),
    };
  }

  function getConflict() {
    if (!conflict) return null;
    const ids = (data) => new Set((data.ledger || []).map((e) => e.id));
    return { local: summarize(state, ids(conflict.cloud)), cloud: summarize(conflict.cloud, ids(state)) };
  }

  /* choice：'cloud' 載入雲端；'local' 用這台覆蓋雲端 */
  function resolveConflict(choice) {
    return sheetCall('load').then((res) => {
      const cloud = cloudState(res);
      const ids = (data) => new Set(((data && data.ledger) || []).map((e) => e.id));
      const dropped = (from, keep) => { const k = ids(keep); return Array.from(ids(from)).filter((id) => !k.has(id)).length; };
      if (choice === 'cloud') {
        if (!cloud) throw new Error('雲端目前沒有資料');
        saveBackup(state, '這台的資料（載入雲端前）');
        const mine = state.actionLog;
        const lost = dropped(state, cloud);
        conflict = null;
        adopt(cloud);
        state.actionLog = L.merge(state.actionLog, mine);
        commit(() => {}, { auto: true, log: '資料不一致，選擇載入雲端（這台有 ' + lost + ' 筆點數紀錄未保留）' });
        setSync('ok', '已載入雲端資料 · ' + U.fmtClock(Date.now()));
        return state;
      }
      if (cloud) saveBackup(cloud, '雲端的資料（被覆蓋前）');
      state.actionLog = L.append(L.merge(state.actionLog, cloud && cloud.actionLog),
        ['資料不一致，選擇覆蓋雲端（雲端有 ' + dropped(cloud, state) + ' 筆點數紀錄未保留）']);
      state.updatedAt = Math.max(Date.now(), (state.updatedAt || 0) + 1, ((cloud && cloud.updatedAt) || 0) + 1);
      state.syncSeq = Math.max(state.syncSeq || 0, (cloud && cloud.syncSeq) || 0) + 1;
      persistLocal();
      conflict = null;
      adoptedSeen = Date.now();
      writeMeta({ base: cloud ? cloud.updatedAt || 0 : null, dirty: true, adoptedAt: adoptedSeen });
      return upload().then(() => {
        setSync('ok', '已用這台的資料覆蓋雲端 · ' + U.fmtClock(Date.now()));
        return state;
      }).catch((err) => {
        setSync('error', err.message + '（資料已暫存在這台裝置）');
        throw err;
      });
    });
  }

  /* 老師手動比對：只要兩邊不同就讓老師選 */
  function reviewCloud() {
    if (config.mode !== 'sheet') return Promise.reject(new Error('目前是本機模式'));
    return sheetCall('load').then((res) => {
      const cloud = cloudState(res);
      if (!cloud || (cloud.updatedAt || 0) === (state.updatedAt || 0)) return sync().then(() => false);
      raiseConflict(cloud);
      return true;
    });
  }

  /* ---------- 連線中的電腦 ---------- */
  function setBlocked(value) {
    if (value === blocked) return;
    blocked = value;
    if (blocked) {
      clearTimeout(saveTimer);
      saveTimer = null;
      setSync('blocked', '這台電腦已被中斷雲端連線');
    } else {
      setSync('syncing', '連線已恢復，正在同步…');
      sync(true).catch(() => {});
    }
  }

  const myDevice = () => { const d = L.device(); return { id: d.id, name: d.name, app: L.appName() }; };
  const announceDevices = () => document.dispatchEvent(new CustomEvent('petdevices'));

  function applyPresence(res) {
    presence = { supported: true, devices: res.devices || [], now: res.now || Date.now(), at: Date.now() };
    setBlocked(!!res.blocked);
    announceDevices();
  }

  function refreshDevices() {
    if (config.mode !== 'sheet') return Promise.resolve();
    return sheetCall('devicePing', { device: myDevice() }).then(applyPresence).catch((err) => {
      if (!/未知的操作/.test(err.message)) return;
      presence = { supported: false, devices: [], now: 0, at: Date.now() };
      announceDevices();
    });
  }

  function setDeviceBlocked(id, value) {
    return sheetCall('deviceBlock', { device: myDevice(), target: id, blocked: value }).then(applyPresence);
  }

  const getPresence = () => presence;
  const isBlocked = () => blocked;

  function sync(silent) {
    if (config.mode !== 'sheet' || conflict || blocked) return Promise.resolve(state);
    if (running) return running;
    if (!silent) setSync('syncing', '正在與 Google Sheets 同步…');
    const target = syncKey();
    running = sheetCall('load')
      .then((res) => {
        if (config.mode !== 'sheet' || syncKey() !== target || conflict) return null;
        const cloud = cloudState(res);
        const action = cloud ? compare(cloud) : 'upload';
        if (action === 'ask') return raiseConflict(cloud);
        if (action === 'upload') return upload();
        if (action === 'cloud') {
          if (readMeta().base === null && !isPristine()) saveBackup(state, '這台的資料（載入雲端前）');
          return adopt(cloud);
        }
        return writeMeta({ base: cloud.updatedAt || 0, seq: cloud.syncSeq || 0, dirty: false });
      })
      .then(() => {
        running = null;
        if (!conflict && !blocked && config.mode === 'sheet') {
          verifiedAt = Date.now();
          setSync('ok', '已與 Google Sheets 同步 · ' + U.fmtClock(Date.now()));
          if ((state.updatedAt || 0) !== readMeta().base) scheduleRemoteSave(); // 同步途中又有新操作
        }
        return state;
      })
      .catch((err) => {
        running = null;
        if (!blocked) setSync('error', err.message + '（資料已暫存在這台裝置）');
        throw err;
      });
    return running;
  }

  const pullRemote = (silent) => sync(silent);
  const pushRemote = (silent) => sync(silent);

  function startPolling() {
    stopPolling();
    if (config.mode !== 'sheet') return;
    const sec = Math.max(4, Math.min(8, Number(config.pollSeconds) || 5));
    pollTimer = setInterval(() => {
      if (document.hidden || saveTimer) return;
      sync(true).catch(() => {});
    }, sec * 1000);
    refreshDevices();
    pingTimer = setInterval(refreshDevices, 60000); // 回報「我還在線上」，順便看有沒有被中斷
  }

  function stopPolling() {
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = null;
    if (pingTimer) clearInterval(pingTimer);
    pingTimer = null;
  }

  /* 切回這個分頁／視窗時馬上讀一次雲端，避免在舊畫面上操作 */
  function syncOnReturn() {
    if (!document.hidden && state && config.mode === 'sheet' && !saveTimer) sync(true).catch(() => {});
  }
  if (document.addEventListener) document.addEventListener('visibilitychange', syncOnReturn);
  global.addEventListener('focus', syncOnReturn);

  /* ---------- 儲存 ---------- */
  function persistLocal() {
    const text = JSON.stringify(state);
    if (!lsSet(LS_STATE, text)) {
      try { localStorage.removeItem(LS_BACKUP); } catch (e) { /* 忽略 */ }
      lsSet(LS_STATE, text);
    }
  }

  function scheduleRemoteSave() {
    if (config.mode !== 'sheet') return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { saveTimer = null; sync(true).catch(() => {}); }, 400);
  }

  /* 內建寵物的識別碼後來從英文品種名（corgi／cat）統一改成跟老師的編號對齊（01dog／02cat），
     這裡把舊存檔裡用舊代號存的圖片、名稱、學生已選的寵物都搬到新代號底下，畫面顯示的名稱、
     圖片、等級、金幣都完全不受影響，老師不會感覺到任何東西被重置。 */
  const PET_ID_RENAMES = { corgi: '01dog', cat: '02cat', fox: '03fox' };
  function migratePetIdRenames(s) {
    if (!s || typeof s !== 'object') return;
    Object.keys(PET_ID_RENAMES).forEach((oldId) => {
      const newId = PET_ID_RENAMES[oldId];
      ['petImages', 'petPathImages', 'petPathNames'].forEach((key) => {
        const dict = s[key];
        if (dict && typeof dict === 'object' && Object.prototype.hasOwnProperty.call(dict, oldId)) {
          if (!Object.prototype.hasOwnProperty.call(dict, newId)) dict[newId] = dict[oldId];
          delete dict[oldId];
        }
      });
      if (Array.isArray(s.students)) {
        s.students.forEach((st) => { if (st && st.petId === oldId) st.petId = newId; });
      }
    });
  }

  function migrate(s) {
    migratePetIdRenames(s);
    const base = M.seedState();
    const out = Object.assign({}, base, s);
    out.classInfo = Object.assign({}, base.classInfo, s.classInfo || {});
    out.settings = Object.assign({}, base.settings, s.settings || {});
    /* 批次加點的頭像大小以前是 xs~xxl 這種固定檔位的字串，現在改成直接存像素數字，
       搭配拉桿自由調整；舊存檔是字串就照原本檔位換算成對應的像素值。 */
    if (typeof out.settings.avatarCardSize === 'string') {
      const legacySizes = { xs: 40, sm: 48, md: 64, lg: 84, xl: 110, xxl: 140 };
      out.settings.avatarCardSize = legacySizes[out.settings.avatarCardSize] || 84;
    }
    out.students = (s.students || base.students).map((st) =>
      Object.assign({ cosmetics: [], badges: [], ruleCount: {}, redeemCount: 0, totalPoints: st.points || 0, petPathId: '', unlockedPaths: [], avatarStageIdx: null, pets: [], displayPetKey: 'main' }, st)
    );
    ['groups', 'rules', 'shop', 'ledger', 'dailyTasks', 'redeems', 'groupTasks', 'toolbar', 'customPets', 'deletedPetIds', 'messages'].forEach((k) => {
      if (!Array.isArray(out[k])) out[k] = base[k];
    });
    /* 今日任務以前只存一個「已完成人次」數字，不知道是哪些學生；改成記錄實際完成的學生名單
       （doneBy），done 改成每次都從 doneBy.length 重新算，不再直接存。舊存檔只有數字沒有名單，
       就先挑座號最前面的幾位頂著湊出一樣的人次，老師之後可以自己到「今日任務進度」調整名單。 */
    out.dailyTasks = out.dailyTasks.map((t) => {
      if (Array.isArray(t.doneBy)) {
        /* rewardedBy 是這次新加的欄位（記錄「已經實際發過 XP」的學生，點名單時只對這份清單
           裡沒出現過的人補發 XP），舊存檔沒有這欄位就直接拿 doneBy 當起點——這樣這批已經
           標記完成的人不會在老師下次隨便開一次名單時被誤判成「新完成」而補發一次 XP。 */
        const rewardedBy = Array.isArray(t.rewardedBy) ? t.rewardedBy : t.doneBy.slice();
        return Object.assign({}, t, { done: t.doneBy.length, rewardedBy });
      }
      const n = Math.max(0, Math.min(t.target || 0, t.done || 0));
      const doneBy = out.students.slice().sort((a, b) => a.no - b.no).slice(0, n).map((x) => x.id);
      return Object.assign({}, t, { doneBy, done: doneBy.length, rewardedBy: doneBy.slice() });
    });
    /* 舊的自訂工具列存檔可能是在「自訂點數」「今日任務」「反選」這些按鈕出現前存的，這裡補進去避免消失 */
    if (out.toolbar.length) {
      ['util:custom', 'util:tasks', 'util:invert'].forEach((id) => {
        if (out.toolbar.indexOf(id) < 0) out.toolbar.push(id);
      });
    }
    /* 舊存檔可能是在「守護行動」四個快捷規則出現前存的，這裡補進去避免星野主線的關卡設定找不到對應規則 */
    ['warmth', 'initiative', 'courage', 'revise'].forEach((id) => {
      if (!out.rules.some((r) => r.id === id)) {
        const def = base.rules.find((r) => r.id === id);
        if (def) out.rules.push(Object.assign({}, def));
      }
    });
    /* 規則分類是後來才加的欄位：舊規則沒有這個欄位時，先用預設規則表的 id 反查應該歸哪一類
       （例如 id='homework' 要歸「作業類」、warmth/initiative/courage/revise 要歸「星野主線」），
       這樣舊存檔升級後分類才會跟新安裝的一樣正確；只有老師自己新增、預設表裡查不到的規則，
       才 fallback 歸到「上課用」，老師可以之後自己改。 */
    const defaultCategoryById = {};
    (base.rules || []).forEach((r) => { defaultCategoryById[r.id] = r.category; });
    out.rules.forEach((r) => { if (!r.category) r.category = defaultCategoryById[r.id] || 'class'; });
    out.rules.forEach(r => Object.assign(r, M.ruleFields(r)));
    if (!out.classMission) out.classMission = base.classMission;
    if (!out.attendance || typeof out.attendance !== 'object') out.attendance = {};
    if (!out.pathCapacity || typeof out.pathCapacity !== 'object') out.pathCapacity = {};
    if (!out.petRarityOverrides || typeof out.petRarityOverrides !== 'object') out.petRarityOverrides = {};
    if (!out.petNoOverrides || typeof out.petNoOverrides !== 'object') out.petNoOverrides = {};
    /* 每個分級能選幾條路線：老師已經調整過的分級維持原值，只補上還沒出現過的分級（例如
       日後新增第 4 個稀有度）；不是物件（舊存檔完全沒有這個欄位）就整份套用預設。 */
    out.petPathCountByRarity = Object.assign({}, base.petPathCountByRarity, (s.petPathCountByRarity && typeof s.petPathCountByRarity === 'object') ? s.petPathCountByRarity : {});
    /* 寵物稀有度分級：老師已經改過名稱／權重／領養價格的整份保留；只補上還沒出現過的分級
       （例如日後新增第 4 個等級），不會覆蓋老師自己調整過的既有分級。 */
    out.petRarities = Array.isArray(s.petRarities) && s.petRarities.length ? s.petRarities : base.petRarities;
    (base.petRarities || []).forEach((br) => {
      if (!out.petRarities.some((r) => r.id === br.id)) out.petRarities.push(Object.assign({}, br));
    });
    /* 徽章定義：只有在存檔裡完全沒有這個欄位時（第一次從舊版存檔升級）才套用預設徽章清單；
       只要老師存檔裡已經有這個欄位（就算刪到只剩幾枚），就完全尊重老師的版本，不會把刪掉的徽章救回來。 */
    out.badgeDefs = Array.isArray(s.badgeDefs) ? s.badgeDefs : base.badgeDefs;
    /* 規則分類清單：同樣的邏輯，老師只要存檔裡已經有這個欄位就完全尊重老師自己改過的版本
       （改名、新增、刪除、排序都算），只有舊存檔完全沒有這個欄位時才套用預設三個分類。 */
    out.ruleCategories = Array.isArray(s.ruleCategories) && s.ruleCategories.length ? s.ruleCategories : base.ruleCategories;
    out.chestPrizes = Array.isArray(s.chestPrizes) && s.chestPrizes.length ? s.chestPrizes : base.chestPrizes;
    migratePetStages(out, s, base);
    migratePetPaths(out, s, base);
    migrateRetiredPetImages(out);
    migratePetImageAssets(out);
    migratePetImageCrossRefs(out);
    out.petNames = Object.assign({}, base.petNames, s.petNames || {});
    migrateStoryline(out, s, base);
    return out;
  }

  /* 身分路線：舊存檔沒有 petPaths/petPathImages 就用預設補上；已經存在的路線名稱、已經上傳的圖片都保留，
     只補上「新增的寵物」或「新增的路線」還沒建立過的空陣列，避免程式讀到 undefined。 */
  const OLD_DEFAULT_PATH_NAMES = ['路線一', '路線二', '路線三']; // 這功能剛推出時用過的佔位名稱，之後統一升級成正式名稱一次
  /* 職業名稱表定案前的存檔（updatedAt 早於這個時間點）都強制套用最新表一次；這個時間點固定寫死在程式碼裡，
     不會隨每次載入變動，所以只會在「第一次讀到這個新版程式碼」時生效一次，之後老師自己改的名稱就穩定了。 */
  const PET_PATH_NAMES_FORCE_UPGRADE_BEFORE = new Date('2026-09-28T00:00:00+08:00').getTime();
  function migratePetPaths(out, s, base) {
    out.petPaths = Array.isArray(s.petPaths) && s.petPaths.length ? s.petPaths : base.petPaths;
    /* 還停在最早期佔位名稱、老師還沒自己改過的路線，順便升級成新的正式名稱（只比對還沒被改過的） */
    out.petPaths = out.petPaths.map((p) => {
      if (OLD_DEFAULT_PATH_NAMES.indexOf(p.name) < 0) return p;
      const upgraded = base.petPaths.find((bp) => bp.id === p.id);
      return upgraded ? Object.assign({}, p, { name: upgraded.name }) : p;
    });
    const raw = (s && s.petPathImages) || {};
    const pathIds = out.petPaths.map((p) => p.id);
    const byRarity = out.petStageLevelsByRarity || base.petStageLevelsByRarity;
    const result = {};
    const petIds = Object.keys(Object.assign({}, base.petImages, out.petImages || {}));
    petIds.forEach((petId) => {
      const stageLen = (byRarity[petRarityForId(petId, out)] || byRarity.common || []).length;
      const rawForPet = raw[petId] || {};
      result[petId] = {};
      pathIds.forEach((pid) => {
        const existing = rawForPet[pid];
        /* 長度不足就補到這隻寵物所屬分級目前需要的長度，但絕對不會因為長度「不等於」就整個
           清空重建——不然老師只要調整某個分級的階段數，那個分級底下所有寵物的路線圖就會不見。 */
        const arr = Array.isArray(existing) ? existing.slice() : [];
        while (arr.length < stageLen) arr.push('');
        result[petId][pid] = arr;
      });
    });
    out.petPathImages = result;
    out.petPathNames = (s && s.petPathNames && typeof s.petPathNames === 'object') ? s.petPathNames : {};
    /* 內建寵物如果還沒設定過專屬職業名稱，補上預先想好的版本；老師已經自己改過的（不管改哪一條）完全不動 */
    Object.keys(M.DEFAULT_PET_PATH_NAMES || {}).forEach((petId) => {
      if (!out.petPathNames[petId]) out.petPathNames[petId] = Object.assign({}, M.DEFAULT_PET_PATH_NAMES[petId]);
    });
    /* 職業名稱表這幾天改版好幾次，版本號沒跟上的帳號（多半是我自己剛才自動補上、老師還來不及看到就被我改版的）
       強制升級成最新版一次；升級後把版本號寫回去，之後老師自己改過的名稱就不會再被蓋掉了。 */
    if ((s.updatedAt || 0) < PET_PATH_NAMES_FORCE_UPGRADE_BEFORE) {
      Object.keys(M.DEFAULT_PET_PATH_NAMES || {}).forEach((petId) => {
        out.petPathNames[petId] = Object.assign({}, M.DEFAULT_PET_PATH_NAMES[petId]);
      });
    }
  }

  /* 老師已經整理好的寵物真實照片（目前只有柯基）：舊存檔裡對應的欄位如果還是空字串（老師還沒自己
     上傳過圖片），自動補上；老師已經透過「管理圖片」自己上傳過的欄位完全不動，不會被蓋掉。 */
  function migratePetImageAssets(out) {
    const assets = (M && M.DEFAULT_PET_IMAGE_ASSETS) || {};
    Object.keys(assets).forEach((petId) => {
      const preset = assets[petId];
      if (Array.isArray(out.petImages[petId]) && Array.isArray(preset.shared)) {
        out.petImages[petId] = out.petImages[petId].map((v, i) => v || preset.shared[i] || '');
      }
      if (out.petPathImages[petId]) {
        Object.keys(out.petPathImages[petId]).forEach((pid) => {
          const defArr = preset[pid];
          if (Array.isArray(defArr) && Array.isArray(out.petPathImages[petId][pid])) {
            out.petPathImages[petId][pid] = out.petPathImages[petId][pid].map((v, i) => v || defArr[i] || '');
          }
        });
      }
    });
  }

  /* 已經從 repo 刪掉的內建圖片：舊存檔裡還記著這些網址（不論是相對路徑還是 GitHub 完整網址）
     就清空，交給 migratePetImageAssets 補上目前的預設圖，避免顯示破圖。 */
  const RETIRED_PET_IMAGE_PATTERNS = { '02cat': /\/02cat\/shared-v\d+\.png/ };
  function migrateRetiredPetImages(out) {
    Object.keys(RETIRED_PET_IMAGE_PATTERNS).forEach((petId) => {
      const re = RETIRED_PET_IMAGE_PATTERNS[petId];
      const clean = (v) => (typeof v === 'string' && re.test(v) ? '' : v);
      if (Array.isArray(out.petImages[petId])) out.petImages[petId] = out.petImages[petId].map(clean);
      const paths = out.petPathImages[petId];
      if (paths) Object.keys(paths).forEach((pid) => { if (Array.isArray(paths[pid])) paths[pid] = paths[pid].map(clean); });
    });
  }

  /* 「管理圖片」的「選擇」是共用的 GitHub 檔案總管，01dog／02cat 兩個資料夾在裡面緊鄰在一起，
     老師偶爾會點錯資料夾，把別隻寵物的圖片網址填到這隻寵物的欄位。這裡偵測「網址明顯指到別隻
     內建寵物的資料夾」這種不可能是故意的狀況，自動換回這隻寵物自己的預設圖；老師之後仍可以用
     「選擇」或「上傳」重新換成想要的圖片。 */
  function migratePetImageCrossRefs(out) {
    const assets = (M && M.DEFAULT_PET_IMAGE_ASSETS) || {};
    const ids = Object.keys(assets);
    ids.forEach((petId) => {
      const preset = assets[petId];
      const otherIds = ids.filter((id) => id !== petId);
      const isWrong = (url) => !!url && otherIds.some((oid) => url.indexOf('/' + oid + '/') >= 0);
      if (Array.isArray(out.petImages[petId]) && Array.isArray(preset.shared)) {
        out.petImages[petId] = out.petImages[petId].map((v, i) => (isWrong(v) ? (preset.shared[i] || '') : v));
      }
      if (out.petPathImages[petId]) {
        Object.keys(out.petPathImages[petId]).forEach((pid) => {
          const defArr = preset[pid];
          if (Array.isArray(out.petPathImages[petId][pid])) {
            out.petPathImages[petId][pid] = out.petPathImages[petId][pid]
              .map((v, i) => (isWrong(v) ? ((defArr && defArr[i]) || '') : v));
          }
        });
      }
    });
  }

  /* 星野主線：定義值（名稱／門檻／任務文字…）先套用預設，再用舊資料裡「已經存在」的欄位覆蓋回去，
     這樣舊帳號第一次載入會自動補上這個功能，之後教師編輯過的文字或已經達成的進度也不會被蓋掉。 */
  function migrateStoryline(out, s, base) {
    const raw = (s && s.storyline) || {};
    const rawChapters = Array.isArray(raw.chapters) ? raw.chapters : [];
    out.storyline = {
      active: !!raw.active,
      activatedAt: raw.activatedAt || 0,
      title: raw.title || base.storyline.title,
      chapters: base.storyline.chapters.map((defCh) => {
        const existing = rawChapters.find((c) => c && c.id === defCh.id);
        return existing ? Object.assign({}, defCh, existing) : Object.assign({}, defCh);
      }),
    };
  }

  /* 本篇章星光＝啟用後（ts >= activatedAt）、尚未撤銷、點數為正的加點紀錄總和。
     這是每次即時從點數紀錄重新算出來的，不是另外存一個累加數字：
     補登、編輯、撤銷、重新整理或重新同步都會自動算對，不會重複計算或算錯。 */
  function storylineStars(s) {
    const st = s.storyline;
    if (!st || !st.active) return 0;
    return s.ledger.reduce((sum, e) => {
      if (e.undone || (e.points || 0) <= 0) return sum;
      if (e.ts < st.activatedAt) return sum;
      return sum + e.points * e.studentIds.length;
    }, 0);
  }

  function storylineWeeklyGain(s) {
    const st = s.storyline;
    if (!st || !st.active) return 0;
    const from = Math.max(st.activatedAt, weekStartTs());
    return s.ledger.reduce((sum, e) => {
      if (e.undone || (e.points || 0) <= 0) return sum;
      if (e.ts < from) return sum;
      return sum + e.points * e.studentIds.length;
    }, 0);
  }

  /* 每一關「守護行動」的計算起點：第一關從啟用日算起，之後每一關從「前一關通關的時間」算起，
     這樣同一個規則被好幾關重複用到時，不會把前一關已經算過的次數/人數也算進這一關。 */
  function storylineChapterWindowStart(s, chapterId) {
    const st = s.storyline;
    const chapters = (st && st.chapters) || [];
    const idx = chapters.findIndex((c) => c.id === chapterId);
    if (!st || idx <= 0) return st ? st.activatedAt : 0;
    const prev = chapters[idx - 1];
    return (prev && prev.cleared && prev.clearedAt) ? Math.max(st.activatedAt, prev.clearedAt) : st.activatedAt;
  }

  function storylineChapterActionEntries(s, chapterId) {
    const st = s.storyline;
    const chapters = (st && st.chapters) || [];
    const idx = chapters.findIndex((x) => x.id === chapterId);
    const c = chapters[idx];
    if (!st || !st.active || !c || !(c.actionRuleIds || []).length) return [];
    if (idx > storylineCurrentIndex(s)) return []; // 還沒輪到的關卡，不該顯示任何進度（不然會誤把前面關卡期間的紀錄當成這關已經完成）
    const ids = c.actionRuleIds;
    const from = storylineChapterWindowStart(s, chapterId);
    const to = (c.cleared && c.clearedAt) ? c.clearedAt : Infinity; // 已通關的關卡，進度會停在通關那一刻，不會被後面關卡的同一個規則繼續加進來
    return s.ledger.filter((e) => !e.undone && e.ts >= from && e.ts <= to && ids.indexOf(e.ruleId) >= 0);
  }

  /* 某一關「守護行動」的即時進度：符合 actionRuleIds 的加點次數，以及有出現過的不同學生數。
     跟 storylineStars 一樣是每次即時算，不是另外存累加數字，補登/撤銷都會自動對。 */
  function storylineChapterActionProgress(s, chapterId) {
    const seen = new Set();
    let count = 0;
    storylineChapterActionEntries(s, chapterId).forEach((e) => {
      count += e.studentIds.length;
      e.studentIds.forEach((id) => seen.add(id));
    });
    return { count, participants: seen.size };
  }

  /* 這一關「已經參與過」的學生 id 集合，給教師端的全班參與狀況畫面用 */
  function storylineChapterParticipantIds(s, chapterId) {
    const seen = new Set();
    storylineChapterActionEntries(s, chapterId).forEach((e) => e.studentIds.forEach((id) => seen.add(id)));
    return seen;
  }

  /* 每個學生在這一關被記錄了幾次守護行動、總共拿到多少點數，給全班參與狀況畫面顯示用 */
  function storylineChapterParticipantStats(s, chapterId) {
    const stats = {};
    storylineChapterActionEntries(s, chapterId).forEach((e) => {
      e.studentIds.forEach((id) => {
        const cur = stats[id] || { count: 0, points: 0 };
        cur.count += 1;
        cur.points += (e.points || 0);
        stats[id] = cur;
      });
    });
    return stats;
  }

  /* 目前正在進行的關卡索引；全部過關則回傳 chapters.length */
  function storylineCurrentIndex(s) {
    const chapters = (s.storyline && s.storyline.chapters) || [];
    for (let i = 0; i < chapters.length; i++) {
      if (!chapters[i].cleared) return i;
    }
    return chapters.length;
  }

  /* 每次 commit 都會呼叫一次：檢查目前這關是不是「星光達標」且「共同任務已確認」，
     兩個條件同時成立才算過關並發獎（只會由 false 變 true，不會自動復原，
     避免事後修正點數紀錄時被誤判為「退關」）。 */
  function checkStorylineProgress(s) {
    const st = s.storyline;
    if (!st || !st.active) return;
    const idx = storylineCurrentIndex(s);
    const c = st.chapters[idx];
    if (!c || c.cleared) return;
    const stars = storylineStars(s);
    if (stars >= c.threshold && c.taskDone) {
      c.cleared = true;
      c.clearedAt = Date.now();
      c.rewardGranted = true;
      c.rewardGrantedAt = Date.now();
    }
  }

  /* 過關禮物「免費解鎖一條身分路線」不會自動發放，要老師在星野主線後台按過一次才會發放，
     這樣老師可以先確認參與名單、掌握發放的時機。只能對「已經通關」的關卡發放，
     而且每一關只能發放一次（pathGifted 擋重複），發放對象是這一關有參與守護行動的學生，
     每人送一條「還沒解鎖過」的路線（三條都解鎖過的人就沒有可以送的，跳過）；
     發放後會各自收到一則系統訊息，學生從頂端的🔔訊息按鈕可以看到。 */
  function grantChapterPathReward(chapterId) {
    let result = { ok: false, msg: '找不到這一關' };
    commit((s) => {
      const c = (s.storyline.chapters || []).find((x) => x.id === chapterId);
      if (!c) return;
      if (!c.cleared) { result = { ok: false, msg: '這一關還沒通關，不能發放' }; return; }
      if (c.pathGifted) { result = { ok: false, msg: '這一關已經發放過了' }; return; }
      const granted = [];
      storylineChapterParticipantIds(s, chapterId).forEach((sid) => {
        const t = s.students.find((x) => x.id === sid);
        if (!t) return;
        t.unlockedPaths = t.unlockedPaths || [];
        const paths = M.allowedPathsForPet(M.petById(t.petId));
        const nextPath = paths.find((p) => t.unlockedPaths.indexOf(p.id) < 0);
        if (nextPath) {
          t.unlockedPaths.push(nextPath.id);
          if (!t.petPathId) t.petPathId = nextPath.id;
          granted.push(sid);
        }
      });
      c.pathGifted = true;
      c.pathGiftedAt = Date.now();
      if (granted.length) {
        s.messages = s.messages || [];
        s.messages.unshift({
          id: U.uid('msg'), ts: Date.now(), studentIds: granted, icon: '🌟',
          title: '解鎖了新的身分路線！',
          body: '恭喜通過「' + c.name + '」，獲得一條還沒解鎖過的身分路線，到「我的寵物」看看吧！',
          readBy: [], rewardCoins: 0, rewardPoints: 0, claimedBy: [],
        });
      }
      result = { ok: true, grantedCount: granted.length };
    });
    return result;
  }

  /* ---------- 星野主線：教師管理動作 ---------- */
  function activateStoryline(activatedAt) {
    commit((s) => {
      s.storyline = s.storyline || M.seedStoryline();
      s.storyline.active = true;
      s.storyline.activatedAt = activatedAt || Date.now();
    });
  }

  function updateChapterConfig(chapterId, patch) {
    commit((s) => {
      const c = (s.storyline.chapters || []).find((x) => x.id === chapterId);
      if (!c) return;
      const p = patch || {};
      ['name', 'week', 'threshold', 'taskTitle', 'rewardTitle', 'rewardEmoji', 'intro', 'clearStory', 'bg', 'lighthouseImg', 'actionRuleIds', 'actionTarget', 'participantTarget'].forEach((k) => {
        if (p[k] == null) return;
        c[k] = (k === 'week' || k === 'threshold' || k === 'actionTarget' || k === 'participantTarget') ? (Number(p[k]) || 0) : p[k];
      });
    }, { silent: true });
  }

  function setChapterTaskDone(chapterId, done, note) {
    commit((s) => {
      const c = (s.storyline.chapters || []).find((x) => x.id === chapterId);
      if (!c || c.cleared) return; // 已通關的關卡要用 revertChapterClear 明確撤回，不能直接改任務狀態
      c.taskDone = !!done;
      c.taskDoneAt = done ? Date.now() : 0;
      if (note != null) c.taskNote = note;
    });
  }

  /* 明確撤回「已通關」：同時收回獎勵標記與任務完成狀態，避免留下「已發獎但任務未完成」這種不一致狀態 */
  function revertChapterClear(chapterId) {
    commit((s) => {
      const c = (s.storyline.chapters || []).find((x) => x.id === chapterId);
      if (!c || !c.cleared) return;
      c.cleared = false;
      c.clearedAt = 0;
      c.rewardGranted = false;
      c.rewardGrantedAt = 0;
      c.taskDone = false;
      c.taskDoneAt = 0;
    });
  }

  /* 這隻寵物目前歸在哪個稀有度分級：先看老師是否手動覆蓋過（petRarityOverrides），
     沒有就看內建表或自訂寵物自己存的 rarity，都沒有就當 common。呼叫時 out.customPets／
     out.petRarityOverrides 都必須已經是陣列／物件（migrate() 裡這兩個欄位的 fixup
     要排在 migratePetStages／migratePetPaths 之前）。 */
  function petRarityForId(petId, out) {
    const builtin = M.PETS.find((p) => p.id === petId);
    const custom = (out.customPets || []).find((p) => p.id === petId);
    const override = (out.petRarityOverrides || {})[petId];
    return override || (builtin && builtin.rarity) || (custom && custom.rarity) || 'common';
  }

  /* 寵物造型圖片以前是「全班共用一份等級門檻」，現在改成「依稀有度分級各自一份等級門檻」
     （傳說 V1–V10／稀有 V1–V7／普通 V1–V5，老師可以各自獨立增減、改名、改門檻），
     每隻寵物只存自己在各階段的圖片（用陣列位置對應牠所屬分級的門檻清單）。
     這裡把舊格式的資料原地轉換過來，盡量不要遺失老師已經設定好的圖片與階段名稱。 */
  function migratePetStages(out, s, base) {
    const raw = s.petImages || {};
    const isOldestFormat = Object.keys(raw).some((id) => {
      const v = raw[id];
      return Array.isArray(v) && v.length > 0 && v[0] && typeof v[0] === 'object';
    });
    const cloneLevels = (arr) => (arr || []).map((t) => ({ minLevel: t.minLevel, name: t.name || '' }));

    if (isOldestFormat) {
      /* 最早期格式（寵物各自存一份等級門檻＋圖片物件）：先把所有寵物用過的門檻合併成一份清單，
         當作「傳說」分級的起點，稀有／普通各自截短成前 7／5 階；這批資料非常舊，之後讓老師
         自己到後台調整三個分級各自的門檻即可，不用再特別保留分級資訊（當年還沒有分級概念）。 */
      const levelNames = {};
      base.petStageLevelsByRarity.legendary.forEach((t) => { levelNames[t.minLevel] = t.name; });
      Object.keys(raw).forEach((id) => {
        (raw[id] || []).forEach((stg) => {
          const lv = (stg && stg.minLevel) || 1;
          if (!levelNames[lv] && stg && stg.name) levelNames[lv] = stg.name;
          else if (!(lv in levelNames)) levelNames[lv] = (stg && stg.name) || '';
        });
      });
      const sortedLv = Object.keys(levelNames).map(Number).sort((a, b) => a - b);
      const fullLevels = sortedLv.map((lv) => ({ minLevel: lv, name: levelNames[lv] || '' }));
      out.petStageLevelsByRarity = {
        legendary: fullLevels,
        rare: fullLevels.slice(0, 7),
        common: fullLevels.slice(0, 5),
      };
      const newImages = {};
      Object.keys(raw).forEach((id) => {
        const arr = new Array(fullLevels.length).fill('');
        (raw[id] || []).forEach((stg) => {
          const idx = fullLevels.findIndex((t) => t.minLevel === ((stg && stg.minLevel) || 1));
          if (idx >= 0 && stg && stg.img) arr[idx] = stg.img;
        });
        newImages[id] = arr;
      });
      out.petImages = Object.assign({}, base.petImages, newImages);
    } else if (s.petStageLevelsByRarity && typeof s.petStageLevelsByRarity === 'object') {
      /* 已經是分級格式：老師改過的每個分級（新增/刪除/改名/改門檻）完全保留，只補上
         還沒出現過的分級；老師自己額外新增的稀有度分級（不在預設三個裡）也一併保留。 */
      out.petStageLevelsByRarity = {};
      Object.keys(base.petStageLevelsByRarity).forEach((rid) => {
        const existing = s.petStageLevelsByRarity[rid];
        out.petStageLevelsByRarity[rid] = (Array.isArray(existing) && existing.length) ? cloneLevels(existing) : cloneLevels(base.petStageLevelsByRarity[rid]);
      });
      Object.keys(s.petStageLevelsByRarity).forEach((rid) => {
        if (!out.petStageLevelsByRarity[rid] && Array.isArray(s.petStageLevelsByRarity[rid])) {
          out.petStageLevelsByRarity[rid] = cloneLevels(s.petStageLevelsByRarity[rid]);
        }
      });
      out.petImages = Object.assign({}, base.petImages, raw);
    } else {
      /* 這次升級前的格式（單一全班共用清單，存在 s.petStageLevels）：老師改過的內容
         （例如把幼年體的門檻從 Lv.6 改成 Lv.5）整份當作「傳說」分級的起點保留，
         稀有／普通各自截短成前 7／5 階，這樣升級後三個分級的 V1–V5 都還是老師原本
         看到的樣子，之後才各自獨立繼續調整。 */
      const single = (s.petStageLevels && s.petStageLevels.length) ? cloneLevels(s.petStageLevels) : cloneLevels(base.petStageLevelsByRarity.legendary);
      out.petStageLevelsByRarity = {
        legendary: single,
        rare: single.slice(0, 7).length ? single.slice(0, 7) : cloneLevels(base.petStageLevelsByRarity.rare),
        common: single.slice(0, 5).length ? single.slice(0, 5) : cloneLevels(base.petStageLevelsByRarity.common),
      };
      out.petImages = Object.assign({}, base.petImages, raw);
    }

    const byRarity = out.petStageLevelsByRarity;
    Object.keys(out.petImages).forEach((id) => {
      const len = (byRarity[petRarityForId(id, out)] || byRarity.common || []).length;
      const arr = (out.petImages[id] || []).slice();
      while (arr.length < len) arr.push('');
      out.petImages[id] = arr;
    });
  }

  /* ---------- 初始化 ---------- */
  function init() {
    loadConfig();
    const raw = lsGet(LS_STATE);
    if (raw) {
      try { state = migrate(JSON.parse(raw)); } catch (e) { state = M.seedState(); lsSet(LS_PRISTINE, '1'); }
    } else {
      state = M.seedState();
      persistLocal();
      lsSet(LS_PRISTINE, '1');
    }
    if (config.mode === 'sheet' && config.sheetUrl) {
      startPolling();
      return sync(true).catch(() => state).then(() => state);
    }
    setSync('idle', '本機模式（資料存在這台裝置）');
    return Promise.resolve(state);
  }

  /* 所有修改都走這裡：改記憶體 → 存本機 → 排程上傳 → 通知畫面 */
  function commit(mutator, opts) {
    const o = opts || {};
    const prevRev = state.updatedAt || 0;
    const prevSeq = state.syncSeq || 0;
    const prevLog = state.actionLog || [];
    const snap = o.log === undefined ? L.snapshot(state) : null;
    mutator(state);
    state.rules.forEach(r => Object.assign(r, M.ruleFields(r)));
    if (state.storyline) checkStorylineProgress(state);
    state.actionLog = L.append(prevLog, snap ? L.describe(snap, state) : o.log ? [o.log] : []);
    state.updatedAt = Math.max(Date.now(), prevRev + 1); // 各電腦時鐘不準也保證只增不減
    state.syncSeq = prevSeq + 1;
    persistLocal();
    /* o.auto：系統自己做的修改（例如隔天重設任務），不算老師的新操作 */
    if (!o.auto) {
      clearPristine();
      if (config.mode === 'sheet') writeMeta({ dirty: true });
    }
    if (o.sync !== false) scheduleRemoteSave();
    if (o.silent !== true) emit();
    return state;
  }

  // 同瀏覽器不同分頁收到新存檔時，更新畫面與加分提示，不再次上傳。
  global.addEventListener('storage', (event) => {
    if (!state || !event.newValue) return;
    try {
      if (event.key === LS_STATE) {
        const incoming = JSON.parse(event.newValue);
        if (incoming.students && (incoming.updatedAt || 0) > (state.updatedAt || 0)) {
          state = migrate(incoming); emit();
        }
      } else if (event.key === LS_SYNC) {
        /* 另一個分頁載入了雲端資料（版本可能比較舊），這裡要跟著換 */
        const m = JSON.parse(event.newValue);
        if (m.key !== syncKey() || !(m.adoptedAt > adoptedSeen)) return;
        adoptedSeen = m.adoptedAt;
        clearTimeout(saveTimer);
        saveTimer = null;
        state = migrate(JSON.parse(lsGet(LS_STATE)));
        if (conflict) { conflict = null; setSync('ok', '已在另一個分頁處理完成'); }
        emit();
      }
    } catch (e) { console.warn('忽略無效的分頁同步資料', e); }
  });

  /* ---------- 查詢 ---------- */
  const get = () => state;
  const getConfig = () => config;
  const getSync = () => syncStatus;
  const student = (id) => state.students.find((s) => s.id === id);
  const group = (id) => state.groups.find((g) => g.id === id);
  const rule = (id) => state.rules.find((r) => r.id === id);

  function activeLedger() {
    return state.ledger.filter((e) => !e.undone);
  }

  function todayPoints() {
    return activeLedger()
      .filter((e) => U.isToday(e.ts))
      .reduce((sum, e) => sum + (e.points > 0 ? e.points * e.studentIds.length : 0), 0);
  }

  function yesterdayPoints() {
    const y = U.todayKey(U.daysAgo(1));
    return activeLedger()
      .filter((e) => U.todayKey(e.ts) === y)
      .reduce((sum, e) => sum + (e.points > 0 ? e.points * e.studentIds.length : 0), 0);
  }

  function weekStartTs() {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    const wd = (d.getDay() + 6) % 7; // 週一為起點
    return d.getTime() - wd * 86400000;
  }

  function weeklyGain(studentId) {
    const from = weekStartTs();
    return activeLedger()
      .filter((e) => e.ts >= from && e.studentIds.indexOf(studentId) >= 0)
      .reduce((sum, e) => sum + e.points, 0);
  }

  function groupPoints(groupId) {
    return state.students
      .filter((s) => s.groupId === groupId)
      .reduce((sum, s) => sum + s.points, 0);
  }

  /* 小隊寶箱的門檻／進度都是即時從目前小隊點數算出來的，不用另外存一份「進度」；
     只有「已經開過幾個」（chestsOpened）是存檔資料，開過的不會因為點數之後變動
     （例如有人兌換東西扣點）而被收回，之後點數再往上累積，一樣看還差多少到下一個。 */
  function groupChestInfo(groupId) {
    const g = state.groups.find((x) => x.id === groupId);
    const step = Math.max(1, (state.settings || {}).groupChestStep || 100);
    const pts = groupPoints(groupId);
    const opened = (g && g.chestsOpened) || 0;
    const pending = Math.max(0, Math.floor(pts / step) - opened);
    /* 抽獎機會也是即時算的：每開滿 lotteryEvery 個寶箱就多一次，lotteryUsed 是已經
       抽過幾次（存檔資料，不會因為之後開更多箱而被收回，邏輯跟 chestsOpened 一樣）。 */
    const lotteryEvery = Math.max(1, (state.settings || {}).groupChestLotteryEvery || 5);
    const lotteryUsed = (g && g.lotteryDrawsUsed) || 0;
    const lotteryPending = Math.max(0, Math.floor(opened / lotteryEvery) - lotteryUsed);
    return { step, pts, opened, pending, nextTarget: (opened + 1) * step, lotteryEvery, lotteryUsed, lotteryPending };
  }

  /* 開一個小隊寶箱：一次只開一個（就算差很多點數一次集滿好幾個也一樣，一次只發一個，
     集更多之後可以再開下一個，比較清楚每次開箱都對應一筆獨立的紀錄）。
     開箱不會消耗小隊點數，純粹是額外多發的獎勵。 */
  function openGroupChest(groupId) {
    const info = groupChestInfo(groupId);
    if (info.pending <= 0) return { ok: false, msg: '還沒集滿，再加油！' };
    const coins = Math.max(0, (state.settings || {}).groupChestCoins || 0);
    const pts = Math.max(0, (state.settings || {}).groupChestPoints || 0);
    let memberIds = [];
    commit((s) => {
      const g = s.groups.find((x) => x.id === groupId);
      if (!g) return;
      const members = s.students.filter((x) => x.groupId === groupId);
      memberIds = members.map((x) => x.id);
      members.forEach((st) => {
        if (coins) st.coins = Math.max(0, (st.coins || 0) + coins);
        if (pts) { st.points = Math.max(0, (st.points || 0) + pts); st.totalPoints = (st.totalPoints || 0) + pts; }
      });
      g.chestsOpened = (g.chestsOpened || 0) + 1;
      s.ledger.unshift({
        id: U.uid('lg'), ts: Date.now(), studentIds: memberIds,
        ruleId: 'groupChest', label: '🎁 小隊寶箱（' + (g.name || '') + '）',
        points: pts, xp: 0, coins, note: '', by: s.classInfo.teacher, undone: false,
      });
      if (s.ledger.length > 2000) s.ledger.length = 2000;
    });
    return { ok: true, coins, points: pts, memberIds };
  }

  /* 小隊寶箱抽獎：純粹隨機抽一個獎品名稱出來公布，不會自動發點數/金幣/東西——
     抽到什麼由老師自己決定怎麼實際發放（例如口頭宣布、下課給獎品）。
     抽獎機會跟獎品清單都是小隊/全班共用的，不特別記錄「誰」領走了獎品。 */
  function drawGroupChestLottery(groupId) {
    const info = groupChestInfo(groupId);
    if (info.lotteryPending <= 0) return { ok: false, msg: '還沒集滿抽獎機會，再加油！' };
    const prizes = state.chestPrizes || [];
    if (!prizes.length) return { ok: false, msg: '還沒設定抽獎獎品，請先到「班級設定」新增' };
    const prize = prizes[Math.floor(Math.random() * prizes.length)];
    commit((s) => {
      const g = s.groups.find((x) => x.id === groupId);
      if (!g) return;
      g.lotteryDrawsUsed = (g.lotteryDrawsUsed || 0) + 1;
      g.lastChestPrize = { icon: prize.icon, name: prize.name, ts: Date.now() };
    });
    return { ok: true, prize };
  }

  /* ---------- 動作：加/扣點 ---------- */
  function applyDelta(st, d) {
    st.points = Math.max(0, (st.points || 0) + (d.points || 0));
    if ((d.points || 0) > 0) st.totalPoints = (st.totalPoints || 0) + d.points;
    st.coins = Math.max(0, (st.coins || 0) + (d.coins || 0));
    st.xp = Math.max(0, (st.xp || 0) + (d.xp || 0));
  }

  function bumpStreak(st, ts) {
    const last = st.lastActiveAt || 0;
    const lastKey = U.todayKey(last);
    const nowKey = U.todayKey(ts);
    if (lastKey === nowKey) return;
    const yKey = U.todayKey(ts - 86400000);
    st.streak = lastKey === yKey ? (st.streak || 0) + 1 : 1;
    st.lastActiveAt = ts;
  }

  function refreshBadges(st) {
    st.badges = st.badges || [];
    (state.badgeDefs || []).forEach((b) => {
      try {
        if (M.evalBadgeCondition(b, st) && st.badges.indexOf(b.id) < 0) st.badges.push(b.id);
      } catch (e) { /* 條件不成立就略過 */ }
    });
  }

  /* 回傳因為這次加點而升級的學生清單 */
  /* 目前上的科目（設定裡的 currentSubject；沒選就是空字串）。 */
  function currentSubjectOf(s) { return ((s && s.settings && s.settings.currentSubject) || '').toString(); }
  function subjects() {
    const list = state.settings && Array.isArray(state.settings.subjects) && state.settings.subjects.length ? state.settings.subjects : M.DEFAULT_SUBJECTS;
    return list.slice();
  }
  /* 各科累計（學期總表）：每筆課堂加扣分依「學生 × 科目」累加 [點數合計, 加分次數]，撤銷／編輯時會一起回沖。
     點數紀錄最多只保留最近 2000 筆，期末要看整學期的各科表現就用這份累計，不會因為舊紀錄被截掉而少算。
     只計算有記下科目欄位的新紀錄；兌換與今日任務不算課堂表現。 */
  function tallyEntry(s, rec, sign) {
    if (!rec || typeof rec.subject !== 'string' || rec.ruleId === 'redeem' || String(rec.ruleId || '').indexOf('dailyTask:') === 0) return;
    const pts = Number(rec.points) || 0;
    if (!pts) return;
    s.subjectTotals = s.subjectTotals || {};
    (rec.studentIds || []).forEach((id) => {
      const row = (s.subjectTotals[id] = s.subjectTotals[id] || {});
      const cell = (row[rec.subject] = row[rec.subject] || [0, 0]);
      cell[0] += sign * pts;
      if (pts > 0) cell[1] += sign;
    });
  }
  function subjectTotals() { return (state && state.subjectTotals) || {}; }
  function setCurrentSubject(name) { commit((s) => { s.settings = s.settings || {}; s.settings.currentSubject = String(name || ''); }); }
  function saveSubjects(list) {
    const clean = Array.from(new Set((list || []).map((x) => String(x || '').trim()).filter(Boolean))).slice(0, 30);
    commit((s) => { s.settings = s.settings || {}; s.settings.subjects = clean; if (s.settings.currentSubject && clean.indexOf(s.settings.currentSubject) < 0) s.settings.currentSubject = ''; });
  }

  function award(studentIds, ruleObj, note, by) {
    const ids = Array.isArray(studentIds) ? studentIds.slice() : [studentIds];
    const ts = Date.now();
    const levelUps = [];
    commit((s) => {
      ids.forEach((id) => {
        const st = s.students.find((x) => x.id === id);
        if (!st) return;
        const before = M.levelFromXp(st.xp).level;
        applyDelta(st, ruleObj);
        if (ruleObj.points > 0) {
          bumpStreak(st, ts);
          st.ruleCount = st.ruleCount || {};
          if (ruleObj.id) st.ruleCount[ruleObj.id] = (st.ruleCount[ruleObj.id] || 0) + 1;
        }
        st.petLevel = M.levelFromXp(st.xp).level;
        refreshBadges(st);
        if (st.petLevel > before) levelUps.push({ id: st.id, name: st.name, level: st.petLevel });
      });

      if (ruleObj.points > 0) {
        s.classInfo.classStars = (s.classInfo.classStars || 0) + ruleObj.points * ids.length;
        if (s.classMission) {
          s.classMission.progress = Math.min(
            s.classMission.target,
            (s.classMission.progress || 0) + ruleObj.points * ids.length
          );
        }
      }

      s.ledger.unshift({
        id: U.uid('lg'),
        ts,
        studentIds: ids,
        ruleId: ruleObj.id || '',
        label: ruleObj.label || (ruleObj.points >= 0 ? '加點' : '扣點'),
        points: ruleObj.points || 0,
        xp: ruleObj.xp || 0,
        coins: ruleObj.coins || 0,
        note: note || '',
        by: by || s.classInfo.teacher,
        subject: ruleObj.subject !== undefined ? String(ruleObj.subject || '') : currentSubjectOf(s),
        undone: false,
      });
      if (s.ledger.length > 2000) s.ledger.length = 2000;
      tallyEntry(s, s.ledger[0], 1);
    });
    return levelUps;
  }

  /* 全班加分：不用先選學生，直接對整個班級套用。跟 award() 最大的不同是，班級分數
     （classStars）的增減量是老師直接指定的獨立數字（opts.classPoints），不是「這次
     點數 × 選取人數」自動算出來的——這樣才能做到「班級分數要不要連動個人點數/XP/金幣」
     可以分開設定，甚至可以只加班級分數、完全不影響任何學生個人的點數/XP/金幣。
     ledger 的 studentIds 固定放「目前沒請假的學生」，方便紀錄頁面顯示是對誰套用的；
     沒連動的欄位一律是 0，對學生 applyDelta 等於沒做事，撤銷/編輯都是安全的。 */
  function awardClass(opts) {
    const o = opts || {};
    const classPoints = Number(o.classPoints) || 0;
    const delta = {
      points: o.linkPoints ? (Number(o.points) || 0) : 0,
      xp: o.linkXp ? (Number(o.xp) || 0) : 0,
      coins: o.linkCoins ? (Number(o.coins) || 0) : 0,
    };
    const ts = Date.now();
    const levelUps = [];
    commit((s) => {
      s.classInfo.classStars = Math.max(0, (s.classInfo.classStars || 0) + classPoints);
      if (s.classMission && classPoints > 0) {
        s.classMission.progress = Math.min(s.classMission.target, (s.classMission.progress || 0) + classPoints);
      }
      const activeIds = [];
      s.students.forEach((st) => {
        if (isAbsent(st.id)) return;
        activeIds.push(st.id);
        const before = M.levelFromXp(st.xp).level;
        applyDelta(st, delta);
        if (delta.points > 0) {
          bumpStreak(st, ts);
          st.ruleCount = st.ruleCount || {};
          st.ruleCount.classScore = (st.ruleCount.classScore || 0) + 1;
        }
        st.petLevel = M.levelFromXp(st.xp).level;
        refreshBadges(st);
        if (st.petLevel > before) levelUps.push({ id: st.id, name: st.name, level: st.petLevel });
      });
      s.ledger.unshift({
        id: U.uid('lg'), ts, studentIds: activeIds,
        ruleId: 'classScore', label: o.label || '全班加分',
        points: delta.points, xp: delta.xp, coins: delta.coins,
        note: o.note || '', by: o.by || s.classInfo.teacher, undone: false, subject: currentSubjectOf(s),
        classPoints,
      });
      if (s.ledger.length > 2000) s.ledger.length = 2000;
      if (o.noSubject) delete s.ledger[0].subject;
      tallyEntry(s, s.ledger[0], 1);
    });
    return levelUps;
  }

  /* 撤銷一筆紀錄（把點數、XP、金幣回沖） */
  function undoEntry(entryId) {
    commit((s) => {
      const e = s.ledger.find((x) => x.id === entryId);
      if (!e || e.undone) return;
      e.undone = true;
      e.undoneAt = Date.now();
      tallyEntry(s, e, -1);
      e.studentIds.forEach((id) => {
        const st = s.students.find((x) => x.id === id);
        if (!st) return;
        applyDelta(st, { points: -(e.points || 0), coins: -(e.coins || 0), xp: -(e.xp || 0) });
        /* 回沖扣分只是把點數還回去，不算新賺到的累積點數。 */
        if ((e.points || 0) < 0) st.totalPoints = Math.max(0, (st.totalPoints || 0) + e.points);
        if ((e.points || 0) > 0) {
          st.totalPoints = Math.max(0, (st.totalPoints || 0) - e.points);
          if (e.ruleId && st.ruleCount && st.ruleCount[e.ruleId]) st.ruleCount[e.ruleId] -= 1;
        }
        st.petLevel = M.levelFromXp(st.xp).level;
      });
      /* 一般規則的班級分數是從「這次點數 × 選取人數」自動算出來的；
         全班加分（awardClass）的班級分數則是老師直接指定的獨立數字，存在 e.classPoints
         裡，兩種紀錄要用不同公式回沖，不能都套用 points × studentIds.length。 */
      const classDelta = e.classPoints != null ? e.classPoints : ((e.points || 0) > 0 ? e.points * e.studentIds.length : 0);
      if (classDelta) {
        s.classInfo.classStars = Math.max(0, (s.classInfo.classStars || 0) - classDelta);
        if (s.classMission) {
          s.classMission.progress = Math.max(0, (s.classMission.progress || 0) - classDelta);
        }
      }
    });
  }

  /* 永久刪除一筆紀錄（按錯或測試用）：還沒撤銷的先回沖，再把紀錄整筆移除。 */
  function deleteEntry(entryId) {
    undoEntry(entryId); // 已經撤銷過的不會重複回沖
    commit((s) => { s.ledger = s.ledger.filter((x) => x.id !== entryId); });
  }

  /* 編輯一筆既有紀錄（自動用差額補上或收回點數／XP／金幣） */
  function editEntry(entryId, patch) {
    commit((s) => {
      const e = s.ledger.find((x) => x.id === entryId);
      if (!e || e.undone) return;
      const tallyBefore = typeof e.subject === 'string' ? { ruleId: e.ruleId, subject: e.subject, points: e.points || 0, studentIds: e.studentIds.slice() } : null;
      const p = patch || {};
      const oldPoints = e.points || 0;
      const newPoints = p.points != null ? Number(p.points) || 0 : oldPoints;
      const dPoints = newPoints - oldPoints;
      const dXp = (p.xp != null ? Number(p.xp) || 0 : (e.xp || 0)) - (e.xp || 0);
      const dCoins = (p.coins != null ? Number(p.coins) || 0 : (e.coins || 0)) - (e.coins || 0);
      const oldXp = e.xp || 0, oldCoins = e.coins || 0;
      const newXp = p.xp != null ? Number(p.xp) || 0 : oldXp;
      const newCoins = p.coins != null ? Number(p.coins) || 0 : oldCoins;

      /* 可以重新指定加分學生：保留的學生照差額調整、被移除的學生整筆回沖、新增的學生比照新加點。 */
      const oldIds = e.studentIds.slice();
      let newIds = oldIds.slice();
      if (Array.isArray(p.studentIds)) {
        newIds = Array.from(new Set(p.studentIds)).filter((id) => s.students.some((x) => x.id === id));
        if (!newIds.length) throw new Error('至少要選一位學生；若整筆都不算，請改用「撤銷」。');
      }
      const keptIds = oldIds.filter((id) => newIds.indexOf(id) >= 0);
      const removedIds = oldIds.filter((id) => newIds.indexOf(id) < 0);
      const addedIds = newIds.filter((id) => oldIds.indexOf(id) < 0);

      removedIds.forEach((id) => {
        const st = s.students.find((x) => x.id === id);
        if (!st) return;
        applyDelta(st, { points: -oldPoints, xp: -oldXp, coins: -oldCoins });
        if (oldPoints > 0) {
          st.totalPoints = Math.max(0, (st.totalPoints || 0) - oldPoints);
          if (e.ruleId && st.ruleCount && st.ruleCount[e.ruleId]) st.ruleCount[e.ruleId] -= 1;
        }
        st.petLevel = M.levelFromXp(st.xp).level;
      });
      addedIds.forEach((id) => {
        const st = s.students.find((x) => x.id === id);
        if (!st) return;
        applyDelta(st, { points: newPoints, xp: newXp, coins: newCoins });
        if (newPoints > 0) {
          bumpStreak(st, Date.now());
          st.ruleCount = st.ruleCount || {};
          if (e.ruleId) st.ruleCount[e.ruleId] = (st.ruleCount[e.ruleId] || 0) + 1;
        }
        st.petLevel = M.levelFromXp(st.xp).level;
        refreshBadges(st);
      });

      keptIds.forEach((id) => {
        const st = s.students.find((x) => x.id === id);
        if (!st) return;
        applyDelta(st, { points: dPoints, xp: dXp, coins: dCoins });
        if (oldPoints > 0 && newPoints <= 0) {
          st.totalPoints = Math.max(0, (st.totalPoints || 0) - oldPoints);
          if (e.ruleId && st.ruleCount && st.ruleCount[e.ruleId]) st.ruleCount[e.ruleId] -= 1;
        } else if (oldPoints <= 0 && newPoints > 0) {
          st.totalPoints = (st.totalPoints || 0) + newPoints;
          if (e.ruleId) { st.ruleCount = st.ruleCount || {}; st.ruleCount[e.ruleId] = (st.ruleCount[e.ruleId] || 0) + 1; }
        } else if (oldPoints > 0 && newPoints > 0 && dPoints !== 0) {
          st.totalPoints = Math.max(0, (st.totalPoints || 0) + dPoints);
        }
        st.petLevel = M.levelFromXp(st.xp).level;
        refreshBadges(st);
      });

      /* 全班加分（e.classPoints 有值）的班級分數是獨立指定的數字，不是從 points 換算來的，
         這裡編輯的是連動個人的點數，不會連帶改班級分數——要調班級分數請直接撤銷重加。 */
      if (e.classPoints == null) {
        const oldClass = oldPoints > 0 ? oldPoints * oldIds.length : 0;
        const newClass = newPoints > 0 ? newPoints * newIds.length : 0;
        const dClass = newClass - oldClass;
        if (dClass !== 0) {
          s.classInfo.classStars = Math.max(0, (s.classInfo.classStars || 0) + dClass);
          if (s.classMission) {
            s.classMission.progress = U.clamp((s.classMission.progress || 0) + dClass, 0, s.classMission.target);
          }
        }
      }

      if (p.label != null) e.label = p.label;
      if (p.note != null) e.note = p.note;
      e.points = newPoints;
      e.xp = newXp;
      e.coins = newCoins;
      e.studentIds = newIds;
      if (p.subject !== undefined) e.subject = String(p.subject || '');
      if (tallyBefore) { tallyEntry(s, tallyBefore, -1); tallyEntry(s, e, 1); }
      e.editedAt = Date.now();
    });
  }

  /* ---------- 出席 ---------- */
  function attendanceOf(dateKey) {
    return (state.attendance || {})[dateKey || U.todayKey()] || {};
  }

  function isAbsent(studentId, dateKey) {
    return global.PetAttendance.isExcluded(attendanceOf(dateKey)[studentId] || '');
  }

  function setAttendance(studentId, status, dateKey) {
    if (!global.PetAttendance.valid(status)) throw new Error('不支援的出席狀態');
    const day = dateKey || U.todayKey();
    commit((s) => {
      s.attendance = s.attendance || {};
      s.attendance[day] = s.attendance[day] || {};
      if (status) s.attendance[day][studentId] = status;
      else delete s.attendance[day][studentId];
    });
  }

  function setAllAttendance(studentIds, status, dateKey) {
    if (!global.PetAttendance.valid(status)) throw new Error('不支援的出席狀態');
    const day = dateKey || U.todayKey();
    commit((s) => {
      s.attendance = s.attendance || {};
      s.attendance[day] = s.attendance[day] || {};
      studentIds.forEach((id) => {
        if (status) s.attendance[day][id] = status;
        else delete s.attendance[day][id];
      });
    });
  }

  /* ---------- 學生端動作 ---------- */
  function feedPet(studentId, foodId) {
    const food = M.FOODS.find((f) => f.id === foodId);
    const st = student(studentId);
    if (!food || !st) return { ok: false, msg: '找不到食物' };
    if ((st.coins || 0) < food.cost) return { ok: false, msg: '金幣不夠，再完成幾個約定吧！' };
    const before = M.levelFromXp(st.xp).level;
    commit((s) => {
      const t = s.students.find((x) => x.id === studentId);
      t.coins -= food.cost;
      t.xp += food.xp;
      t.petLevel = M.levelFromXp(t.xp).level;
      refreshBadges(t);
      s.ledger.unshift({
        id: U.uid('lg'), ts: Date.now(), studentIds: [studentId], ruleId: 'feed',
        label: '餵食 ' + food.name, points: 0, xp: food.xp, coins: -food.cost,
        note: '', by: t.name, undone: false,
      });
    });
    const after = M.levelFromXp(student(studentId).xp).level;
    return { ok: true, levelUp: after > before, level: after, food };
  }

  function unlockCosmetic(studentId, cosId) {
    const cos = M.COSMETICS.find((c) => c.id === cosId);
    const st = student(studentId);
    if (!cos || !st) return { ok: false, msg: '找不到造型' };
    if ((st.cosmetics || []).indexOf(cosId) >= 0) return { ok: false, msg: '已經擁有了' };
    const lv = M.levelFromXp(st.xp).level;
    if (lv < cos.unlockLevel) return { ok: false, msg: '寵物要 Lv.' + cos.unlockLevel + ' 才能解鎖' };
    if ((st.coins || 0) < cos.cost) return { ok: false, msg: '還差 ' + (cos.cost - st.coins) + ' 金幣' };
    commit((s) => {
      const t = s.students.find((x) => x.id === studentId);
      t.coins -= cos.cost;
      t.cosmetics = t.cosmetics || [];
      t.cosmetics.push(cosId);
      t.equipped = cosId;
      refreshBadges(t);
      s.ledger.unshift({
        id: U.uid('lg'), ts: Date.now(), studentIds: [studentId], ruleId: 'cosmetic',
        label: '解鎖造型 ' + cos.name, points: 0, xp: 0, coins: -cos.cost,
        note: '', by: t.name, undone: false,
      });
    });
    return { ok: true, cos };
  }

  function equipCosmetic(studentId, cosId) {
    commit((s) => {
      const t = s.students.find((x) => x.id === studentId);
      if (!t) return;
      t.equipped = t.equipped === cosId ? '' : cosId;
    });
  }

  function choosePet(studentId, petId, petName) {
    commit((s) => {
      const t = s.students.find((x) => x.id === studentId);
      if (!t) return;
      t.petId = petId;
      if (typeof petName === 'string') t.petName = petName.slice(0, 10);
    });
  }

  /* ---------- 寵物收藏：主寵物 vs 收藏中的寵物 ----------
     每個學生的「主寵物」就是原本直接存在學生物件上的那組欄位（petId/xp/petPathId/unlockedPaths/
     avatarStageIdx/petName)——完全不改，所以加點、餵食、徽章、排行榜、星野主線星光全部不用動。
     額外收藏的寵物存在 st.pets（陣列），每一筆是同樣欄位形狀的「凍結」實例，只有被切成主寵物時
     才會開始累積 XP。petInstances/findPetInstance 讓「選路線」「換造型」這些邏輯可以不分主寵物
     或收藏寵物，共用同一套程式碼。 */
  function petInstances(st) {
    return [{ key: 'main', ref: st }].concat((st.pets || []).map((p) => ({ key: p.id, ref: p })));
  }
  function findPetInstance(st, key) {
    if (!key || key === 'main') return st;
    return (st.pets || []).find((p) => p.id === key) || null;
  }

  /* 這條路線（某隻寵物的某條）目前全班已經有幾個人持有——即時算，不額外存計數器，
     跟 storylineStars 一樣「現算現查」，資料不會跟實際狀況兜不起來。 */
  function petPathClaimedCount(petId, pathId) {
    let n = 0;
    (state.students || []).forEach((st) => {
      petInstances(st).forEach((inst) => {
        if (inst.ref.petId === petId && (inst.ref.unlockedPaths || []).indexOf(pathId) >= 0) n++;
      });
    });
    return n;
  }

  /* 選擇／切換身分路線：已經解鎖過的路線可以隨時免費切換過去，完全不動等級、XP、星光。
     還沒解鎖過的路線第一次要花金幣解鎖（金額看 settings.pathUnlockCost，老師可調整），
     金幣不夠就解鎖失敗；老師也可以用 giftPetPath 直接免費贈送，或透過星野主線關卡獎勵取得。
     如果老師有替這隻寵物的這條路線設定班級限定名額，額滿之後別人就不能再新解鎖（已經解鎖的人不受影響）。
     instanceKey 是 'main'（主寵物）或某個 st.pets[].id（收藏中的寵物）。 */
  function choosePetPathFor(studentId, instanceKey, pathId) {
    const t = student(studentId);
    if (!t) return { ok: false, msg: '找不到學生' };
    const inst = findPetInstance(t, instanceKey);
    if (!inst) return { ok: false, msg: '找不到這隻寵物' };
    const pet = M.petById(inst.petId);
    if (!M.allowedPathsForPet(pet).some((p) => p.id === pathId)) return { ok: false, msg: '找不到這條路線' };
    const already = (inst.unlockedPaths || []).indexOf(pathId) >= 0;
    if (already) {
      commit((s) => {
        const x = findPetInstance(s.students.find((y) => y.id === studentId), instanceKey);
        if (x) x.petPathId = pathId;
      });
      return { ok: true, unlocked: false };
    }
    const cap = ((state.pathCapacity || {})[inst.petId] || {})[pathId] || 0;
    if (cap > 0 && petPathClaimedCount(inst.petId, pathId) >= cap) {
      return { ok: false, msg: '這條路線班級名額已經額滿了' };
    }
    const isFirstEver = (inst.unlockedPaths || []).length === 0; // V4 第一次選路線是免費的起點，不用花錢
    const cost = isFirstEver ? 0 : Math.max(0, (state.settings || {}).pathUnlockCost || 0);
    if ((t.coins || 0) < cost) return { ok: false, msg: '還差 ' + (cost - (t.coins || 0)) + ' 金幣', needCoins: cost - (t.coins || 0) };
    commit((s) => {
      const x = s.students.find((y) => y.id === studentId);
      if (!x) return;
      const xi = findPetInstance(x, instanceKey);
      if (!xi) return;
      x.coins -= cost;
      xi.petPathId = pathId;
      xi.unlockedPaths = xi.unlockedPaths || [];
      if (xi.unlockedPaths.indexOf(pathId) < 0) xi.unlockedPaths.push(pathId);
      if (cost > 0) {
        s.ledger.unshift({
          id: U.uid('lg'), ts: Date.now(), studentIds: [studentId], ruleId: 'pathUnlock',
          label: '解鎖身分路線 ' + M.petPathName(M.petById(xi.petId), pathId), points: 0, xp: 0, coins: -cost,
          note: '', by: x.name, undone: false,
        });
      }
    });
    return { ok: true, unlocked: true };
  }

  /* 舊版只對「主寵物」操作的版本，維持原本呼叫方式不用改（petPathCard、maybeShowPathChoice 都還是這樣叫）。 */
  function choosePetPath(studentId, pathId) {
    return choosePetPathFor(studentId, 'main', pathId);
  }

  /* 老師直接免費贈送一條路線給某個學生（例如口頭鼓勵、活動獎勵），不扣金幣，
     只加進 unlockedPaths，不強制切換成目前顯示的路線，讓學生自己決定要不要換上。 */
  function giftPetPath(studentId, pathId) {
    commit((s) => {
      const t = s.students.find((x) => x.id === studentId);
      if (!t) return;
      if (!M.allowedPathsForPet(M.petById(t.petId)).some((p) => p.id === pathId)) return;
      t.unlockedPaths = t.unlockedPaths || [];
      if (t.unlockedPaths.indexOf(pathId) < 0) t.unlockedPaths.push(pathId);
      if (!t.petPathId) t.petPathId = pathId;
    });
  }

  /* 這隻寵物有沒有任何造型圖（共用圖、任一條路線圖，或單張固定圖 pet.img 都算）。
     沒有圖的寵物只會顯示 emoji，不適合當學生第一隻抽到的寵物。 */
  function petHasArt(petId) {
    const pet = M.petById(petId);
    if (pet && pet.img) return true;
    if ((state.petImages[petId] || []).some(Boolean)) return true;
    const byPath = (state.petPathImages || {})[petId] || {};
    return Object.keys(byPath).some((pid) => (byPath[pid] || []).some(Boolean));
  }

  /* 第一隻寵物的抽獎池：普通／稀有級（排除傳說級，傳說級要靠之後花金幣的收藏系統才能拿到），
     而且一定要有造型圖——老師之後替其他寵物補上圖片，它們就會自動加進抽獎池。 */
  function firstDrawPool() {
    return M.allPets().filter((p) => (p.rarity || 'common') !== 'legendary' && petHasArt(p.id));
  }

  /* 學生還沒有主寵物時（老師新增學生時把寵物留白，交給學生自己抽），可以免費抽一隻當第一隻
     主寵物——從 firstDrawPool 裡照各分級的抽獎權重加權隨機，抽到什麼就是什麼，不能重抽、
     也不能指定。一旦 petId 有值就不會再觸發這個流程了。 */
  function drawFirstPet(studentId) {
    const t = student(studentId);
    if (!t) return { ok: false, msg: '找不到學生' };
    if (t.petId) return { ok: false, msg: '已經有寵物了' };
    const pool = firstDrawPool();
    if (!pool.length) return { ok: false, msg: '目前沒有可以抽的寵物（有造型圖的普通／稀有寵物），請聯絡老師' };
    const totalWeight = pool.reduce((sum, p) => sum + Math.max(1, petRarityOf(p.id).weight || 1), 0);
    let roll = Math.random() * totalWeight;
    let picked = pool[pool.length - 1];
    for (let i = 0; i < pool.length; i++) {
      roll -= Math.max(1, petRarityOf(pool[i].id).weight || 1);
      if (roll <= 0) { picked = pool[i]; break; }
    }
    commit((s) => {
      const x = s.students.find((y) => y.id === studentId);
      if (!x || x.petId) return;
      x.petId = picked.id;
      s.ledger.unshift({
        id: U.uid('lg'), ts: Date.now(), studentIds: [studentId], ruleId: 'firstPet',
        label: '抽到第一隻寵物 ' + picked.name, points: 0, xp: 0, coins: 0,
        note: '', by: x.name, undone: false,
      });
    });
    return { ok: true, petId: picked.id };
  }

  /* 主寵物要先養到這個等級，才能開始收藏其他寵物（領養／抽獎），老師可在後台調整門檻。
     已經有收藏（st.pets 不是空的）代表曾經解鎖過，這裡就一直算已解鎖——不然學生把主寵物切換成
     剛收藏、等級還很低的那隻之後，會因為「目前主寵物」等級不夠，被鎖回去、連切回原本那隻的畫面都看不到。 */
  function canCollectPets(st) {
    if (!st) return false;
    if ((st.pets || []).length > 0) return true;
    return M.levelFromXp(st.xp || 0).level >= ((state.settings || {}).petCollectUnlockLevel || 0);
  }

  function petRarityOf(petId) {
    const pet = M.petById(petId);
    const rid = (pet && pet.rarity) || 'common';
    return (state.petRarities || []).find((r) => r.id === rid) || { id: rid, name: rid, weight: 1, adoptCost: 0 };
  }

  /* 花金幣直接領養一隻指定的新寵物（不能是已經擁有的），價格看這隻寵物的稀有度分級；
     領養進來的寵物是「凍結」狀態（Lv.1、還沒選路線），不會自動變成主寵物，
     學生要自己到收藏頁用 switchMainPet 決定要不要換上場成長。 */
  function adoptPet(studentId, petId) {
    const t = student(studentId);
    if (!t) return { ok: false, msg: '找不到學生' };
    if (!canCollectPets(t)) return { ok: false, msg: '主寵物還沒達到收藏解鎖等級' };
    const pet = M.petById(petId);
    if (!pet) return { ok: false, msg: '找不到這隻寵物' };
    if (petInstances(t).some((inst) => inst.ref.petId === petId)) return { ok: false, msg: '已經擁有這隻寵物了' };
    const rarity = petRarityOf(petId);
    const cost = Math.max(0, rarity.adoptCost || 0);
    if ((t.coins || 0) < cost) return { ok: false, msg: '還差 ' + (cost - (t.coins || 0)) + ' 金幣', needCoins: cost - (t.coins || 0) };
    commit((s) => {
      const x = s.students.find((y) => y.id === studentId);
      if (!x) return;
      x.coins -= cost;
      x.pets = x.pets || [];
      x.pets.push({ id: U.uid('petinst'), petId, xp: 0, petPathId: '', unlockedPaths: [], avatarStageIdx: null, petName: '' });
      s.ledger.unshift({
        id: U.uid('lg'), ts: Date.now(), studentIds: [studentId], ruleId: 'adopt',
        label: '領養寵物 ' + pet.name, points: 0, xp: 0, coins: -cost,
        note: '', by: x.name, undone: false,
      });
    });
    return { ok: true, petId };
  }

  /* 花金幣抽一隻隨機寵物（照稀有度權重加權），抽獎金額看 settings.gachaCost。
     只會抽到「還沒擁有」的寵物；如果候選池是空的（全部都擁有了），直接退回一半金幣當安慰獎，
     不做無限重抽，避免全部抽完之後卡住。 */
  function drawPetGacha(studentId) {
    const t = student(studentId);
    if (!t) return { ok: false, msg: '找不到學生' };
    if (!canCollectPets(t)) return { ok: false, msg: '主寵物還沒達到收藏解鎖等級' };
    const cost = Math.max(0, (state.settings || {}).gachaCost || 0);
    if ((t.coins || 0) < cost) return { ok: false, msg: '還差 ' + (cost - (t.coins || 0)) + ' 金幣', needCoins: cost - (t.coins || 0) };
    const ownedIds = petInstances(t).map((inst) => inst.ref.petId);
    const pool = M.allPets().filter((p) => ownedIds.indexOf(p.id) < 0);
    let result = null;
    commit((s) => {
      const x = s.students.find((y) => y.id === studentId);
      if (!x) return;
      x.coins -= cost;
      if (!pool.length) {
        // 全部都抽過了：退回一半金幣安慰，不硬塞重複的寵物
        const refund = Math.round(cost / 2);
        x.coins += refund;
        s.ledger.unshift({
          id: U.uid('lg'), ts: Date.now(), studentIds: [studentId], ruleId: 'gacha',
          label: '抽獎（寵物已經全部擁有，退回一半金幣）', points: 0, xp: 0, coins: refund - cost,
          note: '', by: x.name, undone: false,
        });
        result = { ok: true, petId: null, duplicate: true, refund };
        return;
      }
      const totalWeight = pool.reduce((sum, p) => sum + Math.max(1, petRarityOf(p.id).weight || 1), 0);
      let roll = Math.random() * totalWeight;
      let picked = pool[pool.length - 1];
      for (let i = 0; i < pool.length; i++) {
        roll -= Math.max(1, petRarityOf(pool[i].id).weight || 1);
        if (roll <= 0) { picked = pool[i]; break; }
      }
      x.pets = x.pets || [];
      x.pets.push({ id: U.uid('petinst'), petId: picked.id, xp: 0, petPathId: '', unlockedPaths: [], avatarStageIdx: null, petName: '' });
      s.ledger.unshift({
        id: U.uid('lg'), ts: Date.now(), studentIds: [studentId], ruleId: 'gacha',
        label: '抽獎抽到 ' + picked.name, points: 0, xp: 0, coins: -cost,
        note: '', by: x.name, undone: false,
      });
      result = { ok: true, petId: picked.id, duplicate: false };
    });
    return result;
  }

  /* 切換主寵物：把「目前主寵物」跟「收藏裡指定那隻」的資料整組互換（petId/xp/petPathId/
     unlockedPaths/avatarStageIdx/petName），等級、XP 完全保留，不會因為切換而改變或歸零。 */
  function switchMainPet(studentId, instanceKey) {
    if (!instanceKey || instanceKey === 'main') return { ok: true };
    commit((s) => {
      const t = s.students.find((x) => x.id === studentId);
      if (!t) return;
      const idx = (t.pets || []).findIndex((p) => p.id === instanceKey);
      if (idx < 0) return;
      const collected = t.pets[idx];
      const mainSnapshot = {
        id: U.uid('petinst'), petId: t.petId, xp: t.xp, petPathId: t.petPathId,
        unlockedPaths: t.unlockedPaths || [], avatarStageIdx: t.avatarStageIdx, petName: t.petName || '',
      };
      t.petId = collected.petId;
      t.xp = collected.xp || 0;
      t.petPathId = collected.petPathId || '';
      t.unlockedPaths = collected.unlockedPaths || [];
      t.avatarStageIdx = collected.avatarStageIdx != null ? collected.avatarStageIdx : null;
      t.petName = collected.petName || '';
      t.pets.splice(idx, 1, mainSnapshot);
      if (t.displayPetKey === instanceKey) t.displayPetKey = 'main';
      else if (t.displayPetKey === 'main') t.displayPetKey = mainSnapshot.id;
    });
    return { ok: true };
  }

  /* 只換「首頁展示哪一張臉」，不動任何等級/路線資料，純外觀選擇。 */
  function setDisplayPet(studentId, instanceKey) {
    commit((s) => {
      const t = s.students.find((x) => x.id === studentId);
      if (!t) return;
      if (!findPetInstance(t, instanceKey)) return;
      t.displayPetKey = instanceKey || 'main';
    });
  }

  /* ---------- 訊息中心 ---------- */
  /* 給某些學生（或全班，studentIds 留空陣列）發一則系統訊息，可以附加金幣／星光（點數）當獎勵；
     reward 是 { coins, points }，留空或都是 0 就是純公告。獎勵不會發送當下就自動入帳，要學生自己在
     訊息中心按「領取」才會真的加進帳號（claimMessageReward），這樣老師可以先預告、學生自己按下去確認。
     readBy 記錄「誰已經看過」、claimedBy 記錄「誰已經領過獎勵」，每個學生互不影響。 */
  function sendMessage(studentIds, title, body, icon, reward) {
    commit((s) => {
      s.messages = s.messages || [];
      s.messages.unshift({
        id: U.uid('msg'), ts: Date.now(),
        studentIds: Array.isArray(studentIds) ? studentIds.slice() : [],
        icon: icon || '📣', title: title || '', body: body || '', readBy: [],
        rewardCoins: Math.max(0, Math.round((reward && reward.coins) || 0)),
        rewardPoints: Math.max(0, Math.round((reward && reward.points) || 0)),
        claimedBy: [],
      });
    });
  }

  /* 某個學生看得到的訊息：發給全班的（studentIds 空陣列）或指名給他的，新的在前面 */
  function studentMessages(studentId) {
    return (state.messages || []).filter((m) => !m.studentIds.length || m.studentIds.indexOf(studentId) >= 0);
  }

  function unreadMessageCount(studentId) {
    return studentMessages(studentId).filter((m) => (m.readBy || []).indexOf(studentId) < 0).length;
  }

  /* 學生打開訊息中心時呼叫：把他看得到的訊息全部標記已讀（不影響獎勵是否已領取，那是分開的動作） */
  function markMessagesRead(studentId) {
    commit((s) => {
      (s.messages || []).forEach((m) => {
        const relevant = !m.studentIds.length || m.studentIds.indexOf(studentId) >= 0;
        if (!relevant) return;
        m.readBy = m.readBy || [];
        if (m.readBy.indexOf(studentId) < 0) m.readBy.push(studentId);
      });
    }, { silent: true });
  }

  /* 學生按「領取」才會真的把訊息附加的金幣／星光加進帳號，同一則訊息每人只能領一次。
     星光其實就是點數：直接加 points／totalPoints／classStars，星野主線的星光是從點數紀錄即時算出來的，
     所以只要這裡補一筆點數為正的 ledger 紀錄，星光自然就會算進去，不用另外處理。 */
  function claimMessageReward(studentId, messageId) {
    let result = { ok: false, msg: '找不到這則訊息' };
    commit((s) => {
      const m = (s.messages || []).find((x) => x.id === messageId);
      if (!m) return;
      const relevant = !m.studentIds.length || m.studentIds.indexOf(studentId) >= 0;
      if (!relevant) { result = { ok: false, msg: '這則訊息不是給你的' }; return; }
      if (!m.rewardCoins && !m.rewardPoints) { result = { ok: false, msg: '這則訊息沒有附加獎勵' }; return; }
      m.claimedBy = m.claimedBy || [];
      if (m.claimedBy.indexOf(studentId) >= 0) { result = { ok: false, msg: '已經領取過了' }; return; }
      const st = s.students.find((x) => x.id === studentId);
      if (!st) return;
      if (m.rewardCoins) st.coins = Math.max(0, (st.coins || 0) + m.rewardCoins);
      if (m.rewardPoints) {
        st.points = Math.max(0, (st.points || 0) + m.rewardPoints);
        st.totalPoints = (st.totalPoints || 0) + m.rewardPoints;
        s.classInfo.classStars = (s.classInfo.classStars || 0) + m.rewardPoints;
        if (s.classMission) s.classMission.progress = Math.min(s.classMission.target, (s.classMission.progress || 0) + m.rewardPoints);
      }
      m.claimedBy.push(studentId);
      m.readBy = m.readBy || [];
      if (m.readBy.indexOf(studentId) < 0) m.readBy.push(studentId);
      refreshBadges(st);
      s.ledger.unshift({
        id: U.uid('lg'), ts: Date.now(), studentIds: [studentId], ruleId: 'message',
        label: '領取訊息獎勵：' + (m.title || '訊息'), points: m.rewardPoints || 0, xp: 0, coins: m.rewardCoins || 0,
        note: '', by: s.classInfo.teacher, undone: false,
      });
      result = { ok: true, coins: m.rewardCoins || 0, points: m.rewardPoints || 0 };
    });
    return result;
  }

  /* 「造型收藏」讓學生自由穿回任何一個已經達到過的造型階段，純粹是外觀選擇，
     不會動到等級、XP、星光或畫面上顯示的階段名稱——那些一律照真實等級計算。
     avatarStageIdx 存的是「這隻寵物所屬稀有度分級」的門檻清單陣列索引；空著（null）就是照目前等級自動顯示。 */
  function avatarDisplayLevel(st) {
    const real = M.levelFromXp((st && st.xp) || 0).level;
    if (!st || st.avatarStageIdx === null || st.avatarStageIdx === undefined) return real;
    const pet = M.petById(st.petId);
    const stage = (M.stageLevelsForPet(pet) || [])[st.avatarStageIdx];
    if (!stage || (stage.minLevel || 1) > real) return real; // 還沒達到那一階就不生效，安全退回目前等級
    return stage.minLevel || 1;
  }

  /* 泛化版：對「主寵物」或某隻收藏寵物設定造型階段覆蓋，instanceKey 同上是 'main' 或 st.pets[].id。 */
  function setAvatarStageFor(studentId, instanceKey, idx) {
    commit((s) => {
      const t = s.students.find((x) => x.id === studentId);
      if (!t) return;
      const inst = findPetInstance(t, instanceKey);
      if (!inst) return;
      if (idx === null) { inst.avatarStageIdx = null; return; }
      const real = M.levelFromXp(inst.xp || 0).level;
      const pet = M.petById(inst.petId);
      const stage = (M.stageLevelsForPet(pet) || [])[idx];
      if (stage && (stage.minLevel || 1) <= real) inst.avatarStageIdx = idx;
    });
  }

  function setAvatarStage(studentId, idx) {
    return setAvatarStageFor(studentId, 'main', idx);
  }

  /* 幫「某一隻寵物」的某條路線取專屬名稱（因為每隻寵物的發展不盡相同，不一定要跟全班共用的預設名稱一樣）；
     名稱留空就是清掉這隻寵物的自訂名稱，改回顯示全班共用的預設名稱。 */
  function renamePetPath(petId, pathId, name) {
    commit((s) => {
      s.petPathNames = s.petPathNames || {};
      const nm = (name || '').trim();
      if (nm) {
        s.petPathNames[petId] = s.petPathNames[petId] || {};
        s.petPathNames[petId][pathId] = nm;
      } else if (s.petPathNames[petId]) {
        delete s.petPathNames[petId][pathId];
      }
    }, { silent: true });
  }

  function redeem(studentId, itemId) {
    const item = state.shop.find((i) => i.id === itemId);
    const st = student(studentId);
    if (!item || !st) return { ok: false, msg: '找不到商品' };
    if (item.stock <= 0) return { ok: false, msg: '這項已經兌換完了' };
    if ((st.points || 0) < item.cost) return { ok: false, msg: '還差 ' + (item.cost - st.points) + ' 點' };
    commit((s) => {
      const t = s.students.find((x) => x.id === studentId);
      const it = s.shop.find((i) => i.id === itemId);
      t.points -= it.cost;
      t.redeemCount = (t.redeemCount || 0) + 1;
      it.stock -= 1;
      refreshBadges(t);
      s.redeems.unshift({
        id: U.uid('rd'), ts: Date.now(), studentId, itemId, itemName: it.name,
        cost: it.cost, status: 'pending',
      });
      s.ledger.unshift({
        id: U.uid('lg'), ts: Date.now(), studentIds: [studentId], ruleId: 'redeem',
        label: '兌換 ' + it.name, points: -it.cost, xp: 0, coins: 0, note: '', by: t.name, undone: false,
      });
    });
    return { ok: true, item };
  }

  /* ---------- 匯出／匯入／重設 ---------- */
  function exportJson() {
    return JSON.stringify(state, null, 2);
  }

  function importJson(text) {
    const obj = JSON.parse(text);
    if (!obj || !Array.isArray(obj.students)) throw new Error('檔案格式不正確');
    commit((s) => {
      Object.keys(s).forEach((k) => delete s[k]);
      Object.assign(s, migrate(obj));
    }, { log: '匯入備份，取代全班資料' });
    return state;
  }

  function resetAll(keepRoster) {
    const roster = keepRoster
      ? state.students.map((s) => ({ id: s.id, no: s.no, name: s.name, groupId: s.groupId, petId: s.petId }))
      : null;
    commit((s) => {
      const fresh = M.seedState();
      const settings = keepRoster ? JSON.parse(JSON.stringify(s)) : null;
      Object.keys(s).forEach((k) => delete s[k]);
      Object.assign(s, fresh, settings || {});
      if (roster) {
        s.students = roster.map((r, i) =>
          Object.assign(fresh.students[i] || {}, r, {
            xp: 0, points: 0, coins: 0, streak: 0, totalPoints: 0,
            cosmetics: [], equipped: '', badges: [], ruleCount: {}, redeemCount: 0,
          })
        );
        s.ledger = [];
        s.storyline = fresh.storyline;
        s.classInfo.classStars = 0;
        s.classInfo.classStreak = 0;
        s.classMission.progress = 0;
      }
    }, { log: keepRoster ? '清空點數與紀錄（保留名單）' : '完全重設全班資料' });
  }

  /* ---------- 雲端模式切換 ---------- */
  /* opts.preferCloud：呼叫端已經跟使用者確認過要改用雲端資料（手機配對） */
  function connectSheet(url, classKey, opts) {
    saveConfig({ mode: 'sheet', sheetUrl: url.trim(), classKey: (classKey || 'default').trim() });
    conflict = null;
    clearTimeout(saveTimer);
    saveTimer = null;
    writeMeta(blankMeta());
    return sheetCall('load')
      .then((res) => {
        const cloud = cloudState(res);
        if (!cloud) return upload();
        if (isPristine() || cloud.updatedAt === state.updatedAt) return adopt(cloud);
        if (opts && opts.preferCloud) { saveBackup(state, '這台的資料（連接班級前）'); return adopt(cloud); }
        return raiseConflict(cloud);
      })
      .then(() => {
        startPolling();
        if (!conflict) { verifiedAt = Date.now(); setSync('ok', '已連線 Google Sheets'); }
        return true;
      })
      .catch((err) => {
        saveConfig({ mode: 'local' });
        stopPolling();
        setSync('error', err.message);
        throw err;
      });
  }

  function useLocal() {
    saveConfig({ mode: 'local' });
    stopPolling();
    clearTimeout(saveTimer);
    saveTimer = null;
    conflict = null;
    blocked = false;
    presence = { supported: null, devices: [], now: 0, at: 0 };
    setSync('idle', '本機模式（資料存在這台裝置）');
    emit();
  }

  /* 今日任務完成名單：整份直接替換（勾學生座號、整組設定、清空都是呼叫這個，由畫面算好
     完整的新名單再一次寫入），done 永遠等於 doneBy.length，不會分開存。
     doneBy 只是「目前勾選狀態」，可以自由勾掉重勾；rewardedBy 才是「有沒有實際發過 XP」，
     只會增加不會減少——這樣老師不小心勾掉又勾回來，不會重複發兩次 XP，取消勾選也不會
     收回已經發出去的 XP（不處理補扣，避免情況變複雜）。點數、XP、金幣都沒設定（0 或留空）的任務
     純粹是進度紀錄，不會產生點數紀錄。 */
  function setDailyTaskStudents(taskId, studentIds) {
    rollDailyTasksNow();
    let taskPoints = 0;
    let taskCoins = 0;
    let toReward = [];
    let taskXp = 0;
    let taskTitle = '';
    let taskIcon = '📗';
    commit((s) => {
      const t = (s.dailyTasks || []).find((x) => x.id === taskId);
      if (!t) return;
      const ids = Array.from(new Set(studentIds));
      t.rewardedBy = t.rewardedBy || [];
      const rewarded = new Set(t.rewardedBy);
      taskXp = t.xp || 0;
      taskPoints = Number(t.points) || 0;
      taskCoins = Number(t.coins) || 0;
      taskTitle = t.title || '今日任務';
      taskIcon = t.icon || '📗';
      if (taskXp !== 0 || taskPoints !== 0 || taskCoins !== 0) {
        toReward = ids.filter((id) => !rewarded.has(id));
        toReward.forEach((id) => t.rewardedBy.push(id));
      }
      t.doneBy = ids;
      t.done = ids.length;
    });
    if (toReward.length) {
      award(toReward, { id: 'dailyTask:' + taskId, label: '今日任務：' + taskTitle, points: taskPoints, xp: taskXp, coins: taskCoins, subject: '' }, '', state.classInfo.teacher);
      /* 個人獎勵已經直接發到學生帳上了（不是待領取的獎勵），這則訊息純粹是通知，不帶 reward。 */
      sendMessage(toReward, '完成了今日任務！', '「' + taskTitle + '」完成了，獲得 ' + M.taskRewardText({ points: taskPoints, xp: taskXp, coins: taskCoins }) + '！', taskIcon);
    }
    return { rewarded: toReward.length, bonus: maybeTaskBonus(taskId) };
  }

  /* 全班完成獎勵：所有「今天有到校」的學生都勾完時，由最後一位完成的那一刻觸發，每個任務每天只發一次
     （隔天名單重設時一併重設）。發的是任務設定的班級分數＋每位到校同學的點數／XP／金幣。 */
  function taskBonusOf(t) {
    return { classPoints: Number(t && t.bonusClass) || 0, points: Number(t && t.bonusPoints) || 0, xp: Number(t && t.bonusXp) || 0, coins: Number(t && t.bonusCoins) || 0 };
  }
  function maybeTaskBonus(taskId) {
    const t = (state.dailyTasks || []).find((x) => x.id === taskId);
    if (!t || t.bonusDone) return null;
    const b = taskBonusOf(t);
    if (!b.classPoints && !b.points && !b.xp && !b.coins) return null;
    const present = state.students.filter((st) => !isAbsent(st.id));
    const done = new Set(t.doneBy || []);
    if (!present.length || !present.every((st) => done.has(st.id))) return null;
    commit((s) => { const x = s.dailyTasks.find((y) => y.id === taskId); if (x) x.bonusDone = true; });
    awardClass({
      label: '今日任務全班完成：' + (t.title || ''), classPoints: b.classPoints,
      points: b.points, xp: b.xp, coins: b.coins, linkPoints: b.points !== 0, linkXp: b.xp !== 0, linkCoins: b.coins !== 0,
      noSubject: true, by: state.classInfo.teacher,
    });
    const parts = [b.classPoints ? '班級分數 +' + b.classPoints : '', M.taskRewardText({ points: b.points, xp: b.xp, coins: b.coins }) !== '只記錄進度' ? '每人 ' + M.taskRewardText({ points: b.points, xp: b.xp, coins: b.coins }) : ''].filter(Boolean);
    sendMessage(present.map((st) => st.id), '全班完成今日任務！', '「' + (t.title || '') + '」全班都完成了！' + parts.join('，'), t.icon || '🎉');
    return { title: t.title || '', text: parts.join('，') };
  }

  /* 隔天自動重設：每天第一次開啟時，把所有任務的完成名單、已發獎勵紀錄、全班獎勵旗標清掉，
     同學就能重新完成、重新獲得任務獎勵。設定 settings.dailyTaskAutoReset === false 可以關掉；
     第一次啟用時只記下今天日期，不會動到目前的名單。 */
  function resetDailyTaskLists(s) {
    (s.dailyTasks || []).forEach((t) => { t.doneBy = []; t.done = 0; t.rewardedBy = []; t.bonusDone = false; });
  }
  /* 定時呼叫的版本：雲端模式要先確認手上是最新資料才重設，
     不然開著沒關的舊電腦會在半夜拿舊資料蓋掉雲端。 */
  function rollDailyTasks() {
    if (!state || state.dailyTaskDate === U.todayKey()) return false;
    if (config.mode !== 'sheet' || (!conflict && Date.now() - verifiedAt < 15000)) return rollDailyTasksNow();
    if (!conflict) sync(true).then(() => { if (!conflict) rollDailyTasksNow(); }).catch(() => {});
    return false;
  }
  function rollDailyTasksNow() {
    if (!state || !Array.isArray(state.dailyTasks)) return false;
    const today = U.todayKey();
    if (state.dailyTaskDate === today) return false;
    const auto = !(state.settings && state.settings.dailyTaskAutoReset === false);
    const hadDate = !!state.dailyTaskDate;
    commit((s) => { if (auto && hadDate) resetDailyTaskLists(s); s.dailyTaskDate = today; },
      { auto: true, log: auto && hadDate ? '系統自動：隔天重設今日任務' : false });
    return auto && hadDate;
  }
  function resetDailyTasks() { commit((s) => { resetDailyTaskLists(s); s.dailyTaskDate = U.todayKey(); }, { log: '重設今日任務完成名單' }); }

  global.PetStore = {
    init, subscribe, commit, get, getConfig, saveConfig, getSync,
    student, group, rule, activeLedger, todayPoints, yesterdayPoints, weeklyGain, groupPoints, weekStartTs,
    groupChestInfo, openGroupChest, drawGroupChestLottery,
    subjects, subjectTotals, setCurrentSubject, saveSubjects, award, awardClass, undoEntry, deleteEntry, editEntry, feedPet, unlockCosmetic, equipCosmetic, choosePet, choosePetPath, choosePetPathFor, giftPetPath, renamePetPath, redeem,
    avatarDisplayLevel, setAvatarStage, setAvatarStageFor,
    canCollectPets, adoptPet, drawPetGacha, drawFirstPet, firstDrawPool, switchMainPet, setDisplayPet, petPathClaimedCount, petInstances,
    sendMessage, studentMessages, unreadMessageCount, markMessagesRead, claimMessageReward,
    attendanceOf, isAbsent, setAttendance, setAllAttendance,
    getGithubConfig, saveGithubConfig, githubUploadImage, githubListFiles,
    exportJson, importJson, resetAll,
    connectSheet, useLocal, pullRemote, pushRemote, sheetCall,
    onConflict, getConflict, resolveConflict, reviewCloud, listBackups,
    refreshDevices, setDeviceBlocked, getPresence, isBlocked,
    storylineStars, storylineWeeklyGain, storylineCurrentIndex, storylineChapterActionProgress,
    storylineChapterParticipantIds, storylineChapterParticipantStats,
    activateStoryline, updateChapterConfig, setChapterTaskDone, revertChapterClear, grantChapterPathReward,
    setDailyTaskStudents, rollDailyTasks, resetDailyTasks,
  };
})(window);

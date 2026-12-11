/* 模擬多台電腦共用同一個雲端：確認舊資料不會蓋掉新資料。不需要瀏覽器：node scripts/test-cloud-conflict.cjs */
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('node:assert/strict');
const { backend } = require('./remote-test-backend.cjs');
process.chdir(path.join(__dirname, '..'));
const core = path.join(__dirname, '..', 'assets', 'js', 'core');
const sources = ['util.js', 'model.js', 'attendance.js', 'action-log.js', 'store.js'].map((f) => fs.readFileSync(path.join(core, f), 'utf8'));
const URL_ = 'https://script.google.com/macros/s/test/exec';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

let cloud = null, saves = 0;
const clone = (x) => (x == null ? x : JSON.parse(JSON.stringify(x)));

function device(storage = new Map()) {
  const d = { online: true, storage };
  const noop = () => {};
  const document = { hidden: false, addEventListener: noop, dispatchEvent: noop, createElement: () => ({ style: {}, setAttribute: noop, appendChild: noop }), querySelector: () => null, querySelectorAll: () => [], body: {} };
  const ctx = {
    console, document, setTimeout, clearTimeout, setInterval: () => 0, clearInterval: noop,
    CustomEvent: class { constructor(t, o) { this.type = t; Object.assign(this, o); } },
    addEventListener: noop,
    localStorage: { getItem: (k) => (storage.has(k) ? storage.get(k) : null), setItem: (k, v) => storage.set(k, String(v)), removeItem: (k) => storage.delete(k) },
    fetch: async (url, opts) => {
      if (!d.online) throw new Error('沒有網路');
      const req = JSON.parse(opts.body);
      if (d.service) { const reply = JSON.stringify(d.service.call(req)); return { text: async () => reply }; }
      if (req.action === 'save') { cloud = clone(req.state); saves++; return { text: async () => '{"ok":true}' }; }
      const body = JSON.stringify({ ok: true, state: cloud });
      return { text: async () => body };
    },
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  sources.forEach((src) => vm.runInContext(src, ctx));
  d.S = ctx.PetStore;
  d.points = (i = 0) => d.S.get().students[i].points;
  d.give = (n, i = 0) => d.S.award([d.S.get().students[i].id], { id: 'help', label: '測試加分', points: n, xp: 0, coins: 0 }, '', '老師');
  d.sync = async () => { await wait(2); await d.S.pullRemote(true).catch(() => {}); };
  d.push = async () => { await wait(500); };
  return d;
}

async function connected() {
  const d = device();
  await d.S.init();
  await d.S.connectSheet(URL_, '501');
  return d;
}
const cloudPoints = () => cloud.students[0].points;

(async () => {
  const A = await connected();           // 雲端是空的：A 上傳
  assert(cloud, 'first device uploads');
  const B = await connected();           // 全新電腦：直接載入雲端，不詢問
  assert.equal(B.S.getConflict(), null);
  assert.equal(B.points(), A.points());
  const start = A.points();

  /* 1. B 加分後，閒置的 A 載入最新，不詢問 */
  B.give(5); await B.push();
  assert.equal(cloudPoints(), start + 5);
  await A.sync();
  assert.equal(A.points(), start + 5);
  assert.equal(A.S.getConflict(), null);

  /* 2. A 沒更新畫面就加分（B 已經先存了新資料）：不能蓋掉，要詢問 */
  B.give(10); await B.push();
  A.give(1); await A.push();
  assert.equal(cloudPoints(), start + 15, 'stale device must not overwrite');
  let c = A.S.getConflict();
  assert(c, 'asks the teacher');
  assert.equal(c.local.only, 1);
  assert.equal(c.cloud.only, 1);
  A.give(1); await A.push(); await A.sync();
  assert.equal(cloudPoints(), start + 15, 'stays paused until the teacher decides');
  await A.S.resolveConflict('cloud');
  assert.equal(A.points(), start + 15);
  assert.equal(A.S.getConflict(), null);
  assert.equal(A.S.listBackups()[0].state.students[0].points, start + 7, 'discarded copy is backed up');

  await A.push(); await B.sync();        // 載入後 A 會上傳一筆動作紀錄

  /* 3. 老師選「用這台覆蓋雲端」；另一台接著載入，不詢問 */
  B.give(100); await B.push();
  await A.sync();
  B.give(2); await B.push();
  A.give(3); await A.push();
  assert(A.S.getConflict());
  const mine = A.points();
  await A.S.resolveConflict('local');
  assert.equal(cloudPoints(), mine);
  assert.equal(A.S.listBackups()[0].state.students[0].points, start + 117);
  await B.sync();
  assert.equal(B.points(), mine);
  assert.equal(B.S.getConflict(), null);

  /* 4. 舊電腦隔天打開，自動重設今日任務：先讀雲端，不會蓋掉別台的新資料 */
  const C = await connected();
  C.S.get().dailyTaskDate = '2000-01-01';
  C.storage.set('classpet.state.v1', JSON.stringify(C.S.get()));
  const stale = device(C.storage);        // 重新開啟網頁
  B.give(20); await B.push();
  const expected = cloudPoints();
  await stale.S.init();
  stale.S.rollDailyTasks(); await stale.push();
  assert.equal(cloudPoints(), expected);
  assert.equal(stale.points(), expected);
  assert.equal(stale.S.getConflict(), null);

  /* 5. 離線開啟舊電腦：不自動重設、不產生假衝突；連上網路後載入最新 */
  const D = await connected();
  D.S.get().dailyTaskDate = '2000-01-01';
  D.storage.set('classpet.state.v1', JSON.stringify(D.S.get()));
  await B.sync();
  B.give(4); await B.push();
  const off = device(D.storage);
  off.online = false;
  await off.S.init();
  off.S.rollDailyTasks(); await off.push();
  off.online = true;
  await off.sync(); await off.push();
  assert.equal(off.S.getConflict(), null);
  assert.equal(off.points(), cloudPoints());

  /* 6. 離線時加分、雲端沒人動：連上後自動上傳 */
  await B.sync();
  B.online = false;
  B.give(6); await B.push();
  B.online = true;
  await B.sync();
  assert.equal(cloudPoints(), B.points());
  assert.equal(B.S.getConflict(), null);

  /* 7. 離線時加分、雲端也被別台改過、關掉網頁再開：開啟時詢問 */
  await A.sync();
  B.online = false;
  B.give(7); await B.push();
  A.give(8); await A.push();
  const afterA = cloudPoints();
  const reopened = device(B.storage);
  await reopened.S.init();
  assert(reopened.S.getConflict(), 'asks at startup');
  assert.equal(cloudPoints(), afterA);
  let asked = false;
  reopened.S.onConflict(() => { asked = true; });
  assert(asked, 'handler registered after startup still gets called');
  await reopened.S.resolveConflict('cloud');

  /* 8. 還沒更新程式的舊電腦拿舊資料蓋掉雲端：新版電腦不默默接受 */
  const old = clone(cloud);
  await A.sync();
  A.give(9); await A.push();
  const good = A.points();
  old.updatedAt = Date.now() + 5;        // 舊版只改時間戳，序號停在舊的
  cloud = old;
  await A.sync();
  assert(A.S.getConflict(), 'rollback detected');
  assert.equal(A.points(), good);
  await A.S.resolveConflict('local');
  assert.equal(cloudPoints(), good);

  /* 9. 連續快速加分：不會誤判成衝突 */
  const before = A.points(), count = saves;
  for (let i = 0; i < 5; i++) { A.give(1); await wait(150); }
  await A.push(); await A.push();
  assert.equal(A.S.getConflict(), null);
  assert.equal(cloudPoints(), before + 5);
  assert(saves > count);

  /* 10. 有自己本機資料的電腦第一次連線：詢問，不直接蓋掉任何一邊 */
  const E = device();
  await E.S.init();
  E.give(50);
  const keep = cloudPoints();
  await E.S.connectSheet(URL_, '501');
  assert(E.S.getConflict());
  assert.equal(cloudPoints(), keep);

  /* 11. 動作紀錄：記下哪一台做了什麼，衝突時兩邊的紀錄都留著 */
  A.S.get().actionLog = [];
  const F = await connected(), G = await connected();
  F.give(3); await F.push(); await G.sync();
  const fid = cloud.actionLog[0].dev;
  assert.match(cloud.actionLog[0].text, /加分「測試加分」\+3 點：/);
  G.S.setAttendance(G.S.get().students[1].id, 'sick'); await G.push();
  assert.match(cloud.actionLog[0].text, /點名 .* 設為病假：/);
  assert.notEqual(cloud.actionLog[0].dev, fid, 'each computer has its own id');
  await F.sync();
  F.S.undoEntry(F.S.get().ledger[0].id); await F.push();
  assert.match(cloud.actionLog[0].text, /^撤銷「測試加分」/);
  await G.sync();
  G.S.commit((s) => { s.rules[0].label = '改名的規則'; }); await G.push();
  assert.equal(cloud.actionLog[0].text, '修改規則「改名的規則」');
  await F.sync();
  F.S.commit((s) => { s.settings.avatarCardSize = 120; }); await F.push();
  assert.equal(cloud.actionLog[0].text, '修改規則「改名的規則」', 'display preference is not an action');
  await G.sync();
  G.give(9); await G.push();
  F.give(4); await F.push();
  assert(F.S.getConflict());
  await F.S.resolveConflict('cloud'); await F.push();
  const texts = cloud.actionLog.map((x) => x.text);
  assert.match(texts[0], /選擇載入雲端（這台有 1 筆點數紀錄未保留）/);
  assert(cloud.actionLog.some((x) => x.lost && /\+4 點/.test(x.text)), 'discarded action stays in the log, flagged');
  await G.sync();
  G.S.resetAll(true); await G.push();
  assert.equal(cloud.actionLog[0].text, '清空點數與紀錄（保留名單）');
  assert(cloud.actionLog.length > 3, 'reset keeps the log');

  /* 12. 連線清單與中斷連線（跑真正的 Code.gs） */
  const service = backend();
  const join = async () => { const d = device(); d.service = service; await d.S.init(); await d.S.connectSheet(URL_, '501'); await d.S.refreshDevices(); return d; };
  const H = await join(), I = await join();
  await H.S.refreshDevices();
  const list = H.S.getPresence().devices;
  assert.equal(list.length, 2);
  const idOf = (d) => JSON.parse(d.storage.get('classpet.device.v1')).id;
  const stored = () => service.states.get('501').students[0].points;
  await H.S.setDeviceBlocked(idOf(I), true);
  const kept = stored();
  I.give(5); await I.push();
  assert.equal(stored(), kept, 'blocked computer cannot write');
  assert(I.S.isBlocked(), 'blocked computer is told');
  await assert.rejects(I.S.setDeviceBlocked(idOf(H), true), /已被中斷連線/);
  await assert.rejects(H.S.setDeviceBlocked(idOf(H), true), /不能中斷自己/);
  await H.S.setDeviceBlocked(idOf(I), false);
  await I.S.refreshDevices(); await I.push();
  assert(!I.S.isBlocked());
  assert.equal(stored(), I.points(), 'reconnected computer uploads its pending change');

  /* 13. Apps Script 還沒更新：照常同步，只是連線清單顯示需要更新 */
  const J = device();
  J.service = { call: (req) => (/^device/.test(req.action) ? { ok: false, error: '未知的操作：' + req.action } : service.call(req)) };
  await J.S.init(); await J.S.connectSheet(URL_, '501'); await J.S.refreshDevices();
  assert.equal(J.S.getPresence().supported, false);
  assert.equal(J.S.getConflict(), null);
  assert.equal(J.points(), stored());

  console.log('PASS cloud conflict protection, action log and device control: 13 scenarios');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

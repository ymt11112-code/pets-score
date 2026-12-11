/* 「動作紀錄」頁：哪一台電腦在什麼時間做了什麼。 */
(function (root) {
  'use strict';
  const U = root.PetUtil;
  const S = root.PetStore;
  const L = root.PetActionLog;
  const { el } = U;

  let filter = '';
  let limit = 100;
  let paintDevices = null;
  document.addEventListener('petdevices', () => { if (paintDevices) paintDevices(); });

  function ago(ms) {
    const min = Math.round(ms / 60000);
    if (min < 60) return min + ' 分鐘前';
    return min < 1440 ? Math.round(min / 60) + ' 小時前' : Math.round(min / 1440) + ' 天前';
  }

  function toggleDevice(d) {
    const cut = !d.blocked;
    U.confirmDialog(
      cut ? '中斷「' + d.name + '」的連線？' : '恢復「' + d.name + '」的連線？',
      cut ? '那台電腦大約一分鐘內會停止同步，之後不能再寫入雲端，直到您按「恢復連線」。' : '那台電腦會重新開始同步。',
      cut ? '中斷連線' : '恢復連線'
    ).then((ok) => {
      if (!ok) return;
      S.setDeviceBlocked(d.id, cut)
        .then(() => { S.commit(() => {}, { log: (cut ? '中斷' : '恢復') + '「' + d.name + '」的連線' }); U.toast(cut ? '已中斷連線' : '已恢復連線'); })
        .catch((err) => U.toast(err.message, 'error'));
    });
  }

  function deviceList() {
    const host = el('div', { 'data-device-list': '' });
    const note = (text) => el('p', { class: 'muted', text });
    paintDevices = () => {
      host.innerHTML = '';
      const p = S.getPresence();
      if (S.getConfig().mode !== 'sheet') return host.appendChild(note('目前是本機模式，連上 Google Sheets 後才看得到其他電腦。'));
      if (p.supported === false) {
        host.appendChild(note('這個功能需要更新一次 Google 試算表裡的 Apps Script。'));
        return host.appendChild(el('button', {
          class: 'btn btn--primary', text: '複製新版程式／查看步驟',
          onclick: () => root.PetPhoneRemote.backendHelp('更新 Code.gs 後，就能看到連線中的電腦並中斷連線。', '更新雲端程式'),
        }));
      }
      if (!p.supported) return host.appendChild(note('讀取中…'));
      const me = L.device().id;
      const list = p.devices.slice().sort((a, b) => (b.id === me) - (a.id === me) || b.seen - a.seen);
      host.appendChild(el('div', { class: 'tbl-wrap' }, [el('table', { class: 'tbl' }, [
        el('thead', {}, [el('tr', {}, [el('th', { text: '電腦' }), el('th', { text: '狀態' }), el('th', { text: '' })])]),
        el('tbody', {}, list.map((d) => {
          const idle = p.now - d.seen;
          return el('tr', { 'data-device': d.id }, [
            el('td', {}, [el('b', { text: d.name + (d.id === me ? '（這台）' : '') }), el('div', { class: 'cell-student__meta', text: d.app })]),
            el('td', { class: 'nowrap', text: d.blocked ? '⛔ 已中斷' : idle < 150000 ? '🟢 連線中' : '⚪ ' + ago(idle) }),
            el('td', { class: 'nowrap' }, [d.id === me ? null : el('button', {
              class: 'btn btn--ghost btn--sm', text: d.blocked ? '恢復連線' : '中斷連線', 'data-device-toggle': '', onclick: () => toggleDevice(d),
            })]),
          ]);
        })),
      ])]));
      return null;
    };
    paintDevices();
    if (Date.now() - S.getPresence().at > 10000) S.refreshDevices();
    return host;
  }

  /* 同一台電腦改過名字的話，舊紀錄也顯示最新的名字 */
  function deviceNames(log) {
    const names = new Map();
    log.forEach((x) => { if (!names.has(x.dev)) names.set(x.dev, x.name); });
    const me = L.device();
    if (names.has(me.id)) names.set(me.id, me.name);
    return names;
  }

  function exportCsv(rows, names) {
    const cell = (v) => '"' + String(v).replace(/"/g, '""') + '"';
    const lines = [['時間', '電腦', '來源', '動作', '次數', '狀態']].concat(rows.map((x) => [
      U.fmtDateTime(x.ts), names.get(x.dev) || x.name, x.app, x.text, x.n || 1, x.lost ? '未保留' : '',
    ]));
    U.download('動作紀錄_' + U.todayKey() + '.csv', '﻿' + lines.map((r) => r.map(cell).join(',')).join('\r\n'));
  }

  function render({ pageHead, card, refresh }) {
    const log = S.get().actionLog || [];
    const me = L.device();
    const names = deviceNames(log);
    if (filter && !names.has(filter)) filter = '';
    const rows = filter ? log.filter((x) => x.dev === filter) : log;

    const nameInput = el('input', { class: 'input', value: me.name, maxlength: '20', placeholder: '例如：教室電腦', style: { maxWidth: '260px' }, 'data-device-name': '' });
    const saveName = () => {
      const name = nameInput.value.trim();
      if (!name || name === me.name) return;
      L.setDeviceName(name);
      S.commit(() => {}, { log: '把這台電腦命名為「' + L.device().name + '」' });
      S.refreshDevices();
      U.toast('已儲存這台電腦的名稱');
      refresh();
    };
    nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') saveName(); });

    return el('div', {}, [
      pageHead('動作紀錄', '哪一台電腦在什麼時間做了什麼。紀錄跟班級資料一起同步，保留最近 ' + L.MAX + ' 筆。'),
      card('這台電腦的名稱', '取一個認得出來的名字，例如「教室電腦」「家裡筆電」。每台電腦各設一次。', [
        el('div', { class: 'row', style: { gap: '10px', flexWrap: 'wrap' } }, [
          nameInput, el('button', { class: 'btn btn--primary', text: '儲存名稱', 'data-device-save': '', onclick: saveName }),
        ]),
      ]),
      el('div', { style: { height: '18px' } }),
      card('連線中的電腦', '還沒更新到新版的電腦不會出現在這裡。', [deviceList()]),
      el('div', { style: { height: '18px' } }),
      card(null, null, [
        el('div', { class: 'tbl-toolbar' }, [
          el('select', { class: 'select', style: { maxWidth: '260px' }, 'data-log-filter': '', onchange: (e) => { filter = e.target.value; limit = 100; refresh(); } },
            [el('option', { value: '', text: '全部電腦' })].concat(Array.from(names).map(([id, name]) =>
              el('option', { value: id, text: name + (id === me.id ? '（這台）' : ''), selected: id === filter ? 'selected' : null })))),
          el('span', { class: 'muted', text: '共 ' + rows.length + ' 筆' }),
          el('button', { class: 'btn btn--ghost btn--sm', style: { marginLeft: 'auto' }, text: '⬇ 匯出 CSV', onclick: () => exportCsv(rows, names) }),
        ]),
        el('div', { class: 'tbl-wrap' }, [
          el('table', { class: 'tbl action-log' }, [
            el('thead', {}, [el('tr', {}, [el('th', { text: '時間' }), el('th', { text: '電腦' }), el('th', { text: '做了什麼' })])]),
            el('tbody', {}, rows.length ? rows.slice(0, limit).map((x) => el('tr', {}, [
              el('td', { class: 'nowrap', text: U.fmtDateTime(x.ts) }),
              el('td', {}, [
                el('b', { text: (names.get(x.dev) || x.name) + (x.dev === me.id ? '（這台）' : '') }),
                el('div', { class: 'cell-student__meta', text: x.app }),
              ]),
              el('td', {}, [
                el('span', { text: x.text + (x.n > 1 ? '　×' + x.n : '') }),
                x.lost ? el('span', { class: 'pill pill--gray', text: '資料衝突時未保留', style: { marginLeft: '8px' } }) : null,
              ]),
            ])) : [el('tr', {}, [el('td', { class: 'muted', colspan: '3', text: '還沒有紀錄。從現在起的每個動作都會記在這裡。' })])]),
          ]),
        ]),
        rows.length > limit ? el('button', { class: 'btn btn--ghost', style: { marginTop: '12px' }, text: '顯示更多', onclick: () => { limit += 100; refresh(); } }) : null,
      ]),
    ]);
  }

  root.PetActionLogPage = { render };
})(window);

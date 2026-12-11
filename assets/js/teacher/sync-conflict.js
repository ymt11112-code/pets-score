/* 雲端與這台電腦的資料不一樣時，讓老師選要保留哪一份；以及找回被覆蓋的備份。 */
(function (root) {
  'use strict';
  const U = root.PetUtil;
  const S = root.PetStore;
  const { el } = U;
  let current = null;

  const when = (ts) => (ts ? U.fmtDateTime(ts) : '—');

  function recordLine(r) {
    const who = r.names.length > 3 ? r.names.slice(0, 3).join('、') + ' 等 ' + r.names.length + ' 人' : r.names.join('、');
    const pts = r.points ? ' ' + (r.points > 0 ? '+' : '') + r.points : '';
    return el('li', { text: when(r.ts) + '　' + who + '　' + (r.label || '') + pts });
  }

  function side(title, info, newer, buttonText, choice) {
    return el('div', { class: 'sync-side' + (newer ? ' is-newer' : ''), 'data-sync-side': choice }, [
      el('div', { class: 'sync-side__title' }, [el('span', { text: title }), newer ? el('span', { class: 'pill', text: '紀錄較新' }) : null]),
      el('div', { class: 'sync-side__class', text: info.className }),
      el('dl', { class: 'sync-side__facts' }, [
        el('dt', { text: '最新一筆紀錄' }), el('dd', { text: when(info.latestAt) }),
        el('dt', { text: '紀錄筆數' }), el('dd', { text: info.records + ' 筆' }),
        el('dt', { text: '全班點數合計' }), el('dd', { text: info.points + ' 點' }),
      ]),
      el('div', { class: 'sync-side__only', text: info.only ? '只有這一份有的紀錄：' + info.only + ' 筆' : '沒有另一份缺少的紀錄' }),
      info.only ? el('ul', { class: 'sync-side__list' }, info.onlyList.map(recordLine)) : null,
      el('button', {
        class: 'btn ' + (newer ? 'btn--primary' : 'btn--ghost'), text: buttonText, 'data-sync-choice': choice,
        onclick: (e) => {
          const buttons = e.target.closest('.sync-compare').querySelectorAll('button');
          buttons.forEach((b) => { b.disabled = true; });
          e.target.textContent = '處理中…';
          S.resolveConflict(choice)
            .then(() => { close(); U.toast(choice === 'cloud' ? '已載入雲端資料' : '已用這台的資料覆蓋雲端'); })
            .catch((err) => {
              buttons.forEach((b) => { b.disabled = false; });
              e.target.textContent = buttonText;
              if (!S.getConflict()) close();
              U.toast(err.message, 'error');
            });
        },
      }),
    ]);
  }

  function close() {
    if (!current) return;
    const m = current;
    current = null;
    m.close();
  }

  function open() {
    const info = S.getConflict();
    if (!info) return;
    close();
    const cloudNewer = info.cloud.latestAt >= info.local.latestAt;
    const body = el('div', {}, [
      el('p', { class: 'sync-note', text: '請選擇要保留哪一份。沒被選的那份會自動備份，可以到「資料與同步」頁找回。決定之前先暫停同步。' }),
      el('div', { class: 'sync-compare' }, [
        side('☁️ 雲端的資料', info.cloud, cloudNewer, '⬇ 載入雲端資料', 'cloud'),
        side('💻 這台電腦的資料', info.local, !cloudNewer, '⬆ 用這台覆蓋雲端', 'local'),
      ]),
    ]);
    const mine = U.modal({
      title: '⚠️ 雲端和這台電腦的資料不一樣', body, wide: true, dismissable: false,
      actions: [{ label: '稍後再決定' }],
      onClose: () => { if (current === mine) current = null; },
    });
    current = mine;
  }

  function backupList() {
    const list = S.listBackups();
    if (!list.length) return el('p', { class: 'muted', text: '目前沒有備份。只有在兩邊資料不一樣、您選擇保留其中一份時才會產生。' });
    return el('div', { class: 'stack' }, list.map((b) => el('div', { class: 'row sync-backup', style: { gap: '10px', flexWrap: 'wrap', justifyContent: 'space-between' } }, [
      el('span', { text: when(b.at) + '　' + b.label + '（' + ((b.state.ledger || []).length) + ' 筆紀錄）' }),
      el('span', { class: 'row', style: { gap: '8px' } }, [
        el('button', { class: 'btn btn--ghost btn--sm', text: '下載', onclick: () => U.download('班級寵物_備份_' + U.todayKey(b.at) + '.json', JSON.stringify(b.state, null, 2)) }),
        el('button', { class: 'btn btn--ghost btn--sm', text: '還原', onclick: () => {
          U.confirmDialog('還原這份備份？', '目前的資料會換成這份備份，雲端也會一起更新。建議先匯出 JSON 備份目前的資料。', '還原').then((ok) => {
            if (!ok) return;
            try { S.importJson(JSON.stringify(b.state)); U.toast('已還原備份'); }
            catch (err) { U.toast('還原失敗：' + err.message, 'error'); }
          });
        } }),
      ]),
    ])));
  }

  function init() {
    S.onConflict(open);
    document.addEventListener('petsync', () => { if (!S.getConflict()) close(); });
    const chip = document.getElementById('syncChip');
    if (chip) chip.addEventListener('click', open);
  }

  root.PetSyncConflict = { init, open, backupList };
})(window);

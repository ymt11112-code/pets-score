/* 有學生的寵物剛升到可以選職業的等級時，老師畫面直接跳提示，也能當場幫學生選。 */
(function () {
  'use strict';
  const S = window.PetStore, U = window.PetUtil, M = window.PetModel, J = window.PetJobAlerts;
  const { el } = U;
  const observe = J.create();
  const body = el('div', { class: 'job-prompt' });
  let ids = [];
  let dialog = null;

  function choose(st, pet, pathId) {
    const name = M.petPathName(pet, pathId);
    U.confirmDialog('讓 ' + st.name + ' 選「' + name.split('：')[0] + '」？', '第一次選職業免費；之後想換成別的職業要花金幣解鎖。', '確定').then((ok) => {
      if (!ok) return;
      const r = S.choosePetPath(st.id, pathId);
      U.toast(r.ok ? '🎉 ' + st.name + ' 成為「' + name.split('：')[0] + '」！' : r.msg, r.ok ? 'ok' : 'warn');
    });
  }

  function section(id) {
    const st = S.student(id);
    const x = J.info(st);
    if (!x) return null;
    const chosen = x.paths.find((p) => p.id === st.petPathId);
    if (!x.waiting && !chosen) return null; // 加分被撤銷，等級掉回去了
    return el('section', { class: 'job-prompt__student', 'data-job-student': id }, [
      el('div', { class: 'job-prompt__name', text: U.pad2(st.no) + ' ' + st.name }),
      el('div', { class: 'job-prompt__sub', text: (st.petName || x.pet.name) + ' 升到 Lv.' + x.level + (x.waiting ? '，可以選職業了！' : '') }),
      x.waiting
        ? el('div', { class: 'job-prompt__options' }, x.paths.map((p) => el('button', {
            class: 'job-prompt__option', 'data-job-path': p.id, onclick: () => choose(st, x.pet, p.id),
          }, [M.petFace(x.pet, 110, x.level, p.id), el('span', { text: M.petPathName(x.pet, p.id) })])))
        : el('div', { class: 'job-prompt__done', text: '✅ 已選擇：' + M.petPathName(x.pet, chosen.id) }),
    ]);
  }

  function paint() {
    body.innerHTML = '';
    ids.map(section).filter(Boolean).forEach((n) => body.appendChild(n));
    if (!body.children.length) dialog.close();
  }

  function check(state) {
    const fresh = observe(state, S.getConfig());
    fresh.forEach((id) => { if (ids.indexOf(id) < 0) ids.push(id); });
    if (fresh.length && !dialog) {
      dialog = U.modal({
        title: '🌟 可以選職業了！',
        wide: true,
        body,
        actions: [{ label: '關閉（稍後再選）' }],
        onClose: () => { dialog = null; ids = []; },
      });
    }
    if (dialog) paint();
  }

  if (S.get()) observe(S.get(), S.getConfig());
  S.subscribe(check);
})();

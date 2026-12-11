/* ===== 老師後台 ===== */
(function () {
  'use strict';

  const U = window.PetUtil;
  const M = window.PetModel;
  const S = window.PetStore;
  const { $, $$, el } = U;

  document.body.classList.toggle('is-remote-device',window.PetDevice.isMobileOrTablet());
  let page = window.PetDevice.isMobileOrTablet()?'quick':'overview';
  let drawController=null;
  let selected = new Set();
  let filterGroup = '';
  let keyword = '';
  let batchTab = 'students';
  let multiMode = false;
  let toolbarExpanded = false;
  let msgSelected = new Set();
  let msgTab = 'students';
  let msgRecipientMode = 'all';
  let ruleEditTab = 'pos'; // 規則設定頁「加分規則」格線：'pos' 加分 / 'neg' 扣分
  let ruleEditCategory = 'all'; // 'all' 或某個分類 id
  let dragCardId = null; // 規則設定頁卡片拖曳排序中，正在拖的項目 id（規則／分類共用）

  /* ---------- 共用元件 ---------- */
  function pageHead(title, sub, right) {
    return el('div', { class: 'page-head row row--between', style: { flexWrap: 'wrap', gap: '12px' } }, [
      el('div', {}, [
        el('h1', { class: 'page-title', text: title }),
        sub ? el('p', { class: 'page-sub', text: sub }) : null,
      ]),
      right || null,
    ]);
  }

  function card(title, sub, children, right) {
    return el('div', { class: 'card' }, [
      title
        ? el('div', { class: 'card__head' }, [
            el('div', {}, [
              el('h3', { class: 'card__title', text: title }),
              sub ? el('p', { class: 'card__sub', text: sub }) : null,
            ]),
            right || null,
          ])
        : null,
      el('div', {}, Array.isArray(children) ? children : [children]),
    ]);
  }

  /* 可收合的卡片：長頁面（規則設定／學生與小組／系統設定）用這個取代 card()，
     搭配 sectionJumpBar() 可以直接跳到某一段並自動展開，避免一直往下滾。 */
  let collapsedSections = {};
  function sectionCard(id, title, sub, children) {
    const isCollapsed = !!collapsedSections[id];
    return el('div', { class: 'card section-card' + (isCollapsed ? ' is-collapsed' : ''), id: 'sec-' + id }, [
      el('button', {
        class: 'section-card__head', type: 'button',
        onclick: () => { collapsedSections[id] = !collapsedSections[id]; render(); },
      }, [
        el('div', {}, [
          el('h3', { class: 'card__title', text: title }),
          sub ? el('p', { class: 'card__sub', text: sub }) : null,
        ]),
        el('span', { class: 'section-card__chevron', text: '▾' }),
      ]),
      isCollapsed ? null : el('div', { class: 'section-card__body' }, Array.isArray(children) ? children : [children]),
    ]);
  }

  function sectionJumpBar(sections) {
    return el('div', { class: 'row', style: { gap: '8px', flexWrap: 'wrap', justifyContent: 'flex-end' } }, sections.map((sec) =>
      el('button', {
        class: 'btn btn--ghost btn--sm', text: sec.label,
        onclick: () => {
          collapsedSections[sec.id] = false;
          render();
          const node = document.getElementById('sec-' + sec.id);
          if (node) node.scrollIntoView({ behavior: 'smooth', block: 'start' });
        },
      })
    ));
  }

  function bar(percent, green) {
    return el('div', { class: 'bar' + (green ? ' bar--green' : '') }, [
      el('div', { class: 'bar__fill', style: { width: U.clamp(percent, 0, 100) + '%' } }),
    ]);
  }

  function petCell(st, size) {
    const pet = M.petById(st.petId);
    return el('span', { class: 'pet-avatar', style: { width: (size || 46) + 'px', height: (size || 46) + 'px' } }, [
      M.petFace(pet, Math.round((size || 46) * 0.62), M.levelFromXp(st.xp).level, st.petPathId),
    ]);
  }

  function sortStudents(list, s) {
    const order = (s.settings && s.settings.studentOrder) || 'no';
    const arr = list.slice();
    if (order === 'name') arr.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant'));
    else arr.sort((a, b) => a.no - b.no);
    return arr;
  }

  function filteredStudents() {
    const s = S.get();
    const list = s.students
      .filter((x) => !filterGroup || x.groupId === filterGroup)
      .filter((x) => !keyword || (U.pad2(x.no) + x.name).indexOf(keyword) >= 0);
    return sortStudents(list, s);
  }

  function applyRule(ids, ruleObj, note) {
    if (!ids.length) return U.toast('請先選擇學生', 'warn');
    const ups = S.award(ids, ruleObj, note || '', S.get().classInfo.teacher);
    const sign = ruleObj.points >= 0 ? '+' : '';
    const isPositive = ruleObj.points >= 0;
    const st = S.get().settings || {};
    const notifyOn = isPositive ? st.notifyAward !== false : st.notifyDeduct !== false;
    const soundOn = isPositive ? !!st.soundAward : !!st.soundDeduct;
    if (notifyOn && (!isPositive || !window.PetAwardNotices)) U.toast(ids.length + ' 位學生 ' + ruleObj.label + ' ' + sign + ruleObj.points + ' 點');
    if (soundOn) playAwardChime(isPositive);
    if (ups.length) {
      U.toast('🎉 ' + ups.map((u) => u.name + ' Lv.' + u.level).join('、') + ' 升級了！');
    }
    notifyStorylineActionProgress(ruleObj);
  }

  /* 如果剛才用的規則正好是目前關卡在追蹤的守護行動，順便提醒老師最新的行動次數／參與人數，
     不用特地切到星野主線頁才看得到（這兩個數字本來就是即時算的，這裡只是多跳一則提示）。 */
  function notifyStorylineActionProgress(ruleObj) {
    const s = S.get();
    const story = s.storyline;
    if (!story || !story.active) return;
    const idx = S.storylineCurrentIndex(s);
    const c = story.chapters[idx];
    if (!c || (c.actionRuleIds || []).indexOf(ruleObj.id) < 0) return;
    if (!(c.actionTarget > 0 || c.participantTarget > 0)) return;
    const prog = S.storylineChapterActionProgress(s, c.id);
    const parts = [];
    if (c.actionTarget > 0) parts.push('行動 ' + prog.count + '／' + c.actionTarget + ' 次');
    if (c.participantTarget > 0) parts.push('參與夥伴 ' + prog.participants + '／' + c.participantTarget + ' 人');
    U.toast('🌟 ' + c.name + '：' + parts.join('　'));
  }

  /* ================= 班級總覽 ================= */
  function pageOverview() {
    const s = S.get();
    const today = S.todayPoints();
    const yest = S.yesterdayPoints();
    const weekFrom = S.weekStartTs();
    const activeIds = new Set();
    S.activeLedger().forEach((e) => { if (e.ts >= weekFrom) e.studentIds.forEach((i) => activeIds.add(i)); });
    const nearLevel = s.students.filter((st) => {
      const lv = M.levelFromXp(st.xp);
      return lv.need - lv.inLevel <= 10;
    });
    const noFeedback = s.students.filter((st) => !S.activeLedger().some((e) => e.ts >= weekFrom && e.points > 0 && e.studentIds.indexOf(st.id) >= 0));
    const mission = s.classMission;

    return el('div', {}, [
      pageHead(s.classInfo.teacher + ' 的 ' + s.classInfo.className,
        s.classInfo.school + ' · ' + s.classInfo.className + ' · ' + s.students.length + ' 位學生 · ' + s.groups.length + ' 個小組'),

      el('div', { class: 'kpi-grid' }, [
        kpi('🌟', '今日加點', today, (today - yest >= 0 ? '比昨日多 ' : '比昨日少 ') + Math.abs(today - yest) + ' 點'),
        kpi('👥', '本週活躍學生', activeIds.size + ' / ' + s.students.length, Math.round((activeIds.size / s.students.length) * 100) + '% 已有紀錄'),
        kpi('📈', '即將升級寵物', nearLevel.length + ' 隻', nearLevel.length ? '差不到 10 XP' : '目前沒有'),
        kpi('🗺️', '班級共同任務', Math.round((mission.progress / mission.target) * 100) + '%', '還差 ' + (mission.target - mission.progress) + ' 點'),
      ]),

      el('div', { class: 'note-grid' }, [
        noteCard('❤️', noFeedback.length + ' 位', '學生本週尚未獲得正向回饋', () => {
          selected = new Set(noFeedback.map((x) => x.id));
          render();
          U.toast('已選取 ' + noFeedback.length + ' 位，可直接加點');
        }),
        noteCard('🔥', s.classInfo.classStreak + ' 天', '班級連續完成共同任務'),
        noteCard('🏆', (s.classInfo.badgeCount || 0) + ' 枚', '班級徽章已解鎖'),
      ]),

      awardClassCard(),
      storylineOverviewCard(),

      el('div', { class: 'cols' }, [
        card('學生與寵物成長', '課堂點數與寵物經驗分開顯示，方便追蹤真實進步。', [studentTable()],
          el('span', { class: 'pill', text: filteredStudents().length + ' 位學生' })),

        el('div', { class: 'stack' }, [
          card('常用加點規則', '先在左邊勾選學生，再點規則即可加點。', [rulePanel()]),
          card('最近加點紀錄', null, [recentLog(8)],
            el('button', { class: 'btn btn--ghost btn--sm', text: '全部紀錄', onclick: () => go('ledger') })),
        ]),
      ]),
    ]);
  }

  /* 班級總覽的星野主線摘要卡：沒啟用就顯示一個引導入口，啟用後顯示目前進度 */
  function storylineOverviewCard() {
    const s = S.get();
    const story = s.storyline;
    if (!story || !story.active) {
      return card('🌟 星野守護隊：動物夥伴的遠征', '把日常加分變成全班一起闖關的冒險故事，尚未啟用。', [
        el('button', { class: 'btn btn--green', text: '前往設定並啟用 →', onclick: () => go('storyline') }),
      ]);
    }
    const idx = S.storylineCurrentIndex(s);
    const stars = S.storylineStars(s);
    const weekly = S.storylineWeeklyGain(s);
    const allCleared = idx >= story.chapters.length;
    const c = story.chapters[idx] || story.chapters[story.chapters.length - 1];
    const left = Math.max(0, c.threshold - stars);
    let statusText;
    if (allCleared) statusText = '🎉 五座燈塔全部點亮，故事完結！';
    else if (stars >= c.threshold && !c.taskDone) statusText = '⭐ 星光已集滿，等待完成共同任務';
    else if (stars >= c.threshold) statusText = '✅ 條件都符合，正在確認通關';
    else statusText = '還差 ' + left + ' 顆星光';

    return card('🌟 ' + story.title,
      allCleared ? null : '目前關卡：第 ' + c.order + ' 關・' + c.name + '（建議第 ' + c.week + ' 週完成）',
      [
        el('div', { class: 'kpi-grid', style: { marginBottom: '4px' } }, [
          kpi('✨', '本篇章星光', stars.toLocaleString(), allCleared ? '五關全數完成' : '門檻 ' + c.threshold.toLocaleString()),
          kpi('📈', '本週新增星光', weekly, '平均每週約 ' + weekly + ' 顆'),
          kpi('🚩', '共同任務', allCleared ? '—' : (c.taskDone ? '已確認完成' : '尚未完成'), allCleared ? '' : c.taskTitle),
          kpi('🏁', '目前狀態', allCleared ? '已完結' : ('第 ' + (idx + 1) + ' / ' + story.chapters.length + ' 關'), statusText),
        ]),
      ],
      el('button', { class: 'btn btn--ghost btn--sm', text: '管理星野主線 →', onclick: () => go('storyline') }));
  }

  /* 全班加分：跟一般加點不同，不用先選學生，班級分數是老師直接指定的獨立數字；
     是否「同時」也給每位沒請假的學生加點數/XP/金幣，看「系統設定」裡的三個開關，
     每個數字都可以跟班級分數不一樣（像規則一樣分開設定）。 */
  function awardClassCard() {
    const s = S.get();
    const linkPoints = !!(s.settings && s.settings.classScoreLinkPoints);
    const linkXp = !!(s.settings && s.settings.classScoreLinkXp);
    const linkCoins = !!(s.settings && s.settings.classScoreLinkCoins);
    const anyLink = linkPoints || linkXp || linkCoins;

    const classInput = el('input', { class: 'input', type: 'number', value: '10', style: { maxWidth: '100px' } });
    /* 三個連動數量預設帶入「系統設定」裡設好的固定值，套用前也還能臨時改成別的數字 */
    const pointsInput = el('input', { class: 'input', type: 'number', value: String(s.settings.classScoreLinkPointsAmount != null ? s.settings.classScoreLinkPointsAmount : 1), style: { maxWidth: '90px' } });
    const xpInput = el('input', { class: 'input', type: 'number', value: String(s.settings.classScoreLinkXpAmount != null ? s.settings.classScoreLinkXpAmount : 2), style: { maxWidth: '90px' } });
    const coinsInput = el('input', { class: 'input', type: 'number', value: String(s.settings.classScoreLinkCoinsAmount != null ? s.settings.classScoreLinkCoinsAmount : 1), style: { maxWidth: '90px' } });
    const noteInput = el('input', { class: 'input grow', placeholder: '備註（選填，例如：秩序整潔比賽第一名）' });

    const field = (label, input) => el('div', { class: 'field', style: { minWidth: '0' } }, [el('label', { class: 'field__label', text: label }), input]);
    const fields = [field('班級分數', classInput)];
    if (linkPoints) fields.push(field('同時給每位學生點數', pointsInput));
    if (linkXp) fields.push(field('同時給每位學生 XP', xpInput));
    if (linkCoins) fields.push(field('同時給每位學生金幣', coinsInput));

    const applyBtn = el('button', {
      class: 'btn btn--primary', text: '套用到全班',
      onclick: () => {
        const classPoints = Number(classInput.value) || 0;
        const p = linkPoints ? Number(pointsInput.value) || 0 : 0;
        const x = linkXp ? Number(xpInput.value) || 0 : 0;
        const c = linkCoins ? Number(coinsInput.value) || 0 : 0;
        if (!classPoints && !p && !x && !c) return U.toast('至少要輸入一個不是 0 的數字', 'warn');
        const ups = S.awardClass({
          classPoints, points: p, xp: x, coins: c, linkPoints, linkXp, linkCoins,
          label: '全班加分', note: noteInput.value.trim(),
        });
        U.toast('已套用到全班' + (classPoints ? '，班級分數 ' + (classPoints >= 0 ? '+' : '') + classPoints : ''));
        if (ups.length) U.toast('🎉 ' + ups.map((u) => u.name + ' Lv.' + u.level).join('、') + ' 升級了！');
        render();
      },
    });

    const sub = anyLink
      ? '班級分數是獨立數字；目前設定會「同時」連動每位沒請假學生的' + [linkPoints && '點數', linkXp && 'XP', linkCoins && '金幣'].filter(Boolean).join('、') + '（可以到「系統設定」調整）。'
      : '班級分數是獨立數字，不會影響任何學生個人的點數/XP/金幣（可以到「系統設定」開啟連動）。';

    return card('🌟 全班加分', sub, [
      el('div', { class: 'row', style: { gap: '12px', flexWrap: 'wrap', alignItems: 'flex-end' } }, fields),
      el('div', { class: 'row', style: { gap: '10px', marginTop: '10px' } }, [noteInput, applyBtn]),
    ]);
  }

  function kpi(icon, label, value, note) {
    return el('div', { class: 'kpi' }, [
      el('span', { class: 'kpi__icon', text: icon }),
      el('div', {}, [
        el('div', { class: 'kpi__label', text: label }),
        el('div', { class: 'kpi__value', text: String(value) }),
        note ? el('div', { class: 'kpi__note', text: note }) : null,
      ]),
    ]);
  }

  function noteCard(icon, strong, text, onclick) {
    return el('div', { class: 'note-card', style: onclick ? { cursor: 'pointer' } : null, onclick: onclick || null }, [
      el('span', { style: { fontSize: '22px' }, text: icon }),
      el('div', {}, [el('b', { text: strong }), el('span', { text: ' ' + text })]),
    ]);
  }

  function studentTable() {
    const s = S.get();
    const list = filteredStudents();

    const search = el('input', {
      class: 'input grow', placeholder: '搜尋姓名或座號', value: keyword,
      oninput: U.debounce((e) => { keyword = e.target.value.trim(); render(); }, 220),
    });
    const groupSel = el('select', { class: 'select', style: { maxWidth: '160px' }, onchange: (e) => { filterGroup = e.target.value; render(); } },
      [el('option', { value: '', text: '全部小組' })].concat(s.groups.map((g) =>
        el('option', { value: g.id, text: g.emoji + ' ' + g.name, selected: filterGroup === g.id ? 'selected' : null }))));

    const toolbar = el('div', { class: 'tbl-toolbar' }, [
      search, groupSel,
      el('button', {
        class: 'btn btn--ghost btn--sm',
        text: list.every((x) => selected.has(x.id)) && list.length ? '取消全選' : '全選',
        onclick: () => {
          const all = list.every((x) => selected.has(x.id)) && list.length;
          list.forEach((x) => (all ? selected.delete(x.id) : selected.add(x.id)));
          render();
        },
      }),
      el('button', { class: 'btn btn--primary btn--sm', text: '已選學生 ' + selected.size + ' 位', onclick: () => go('batch') }),
    ]);

    const rows = list.map((st) => {
      const lv = M.levelFromXp(st.xp);
      const g = S.group(st.groupId);
      const pet = M.petById(st.petId);
      return el('tr', { class: selected.has(st.id) ? 'is-sel' : '' }, [
        el('td', {}, [el('input', {
          class: 'checkbox', type: 'checkbox', checked: selected.has(st.id) ? 'checked' : null,
          onchange: (e) => { e.target.checked ? selected.add(st.id) : selected.delete(st.id); render(); },
        })]),
        el('td', {}, [el('div', { class: 'cell-student' }, [
          petCell(st, 42),
          el('div', {}, [
            el('div', { class: 'cell-student__name', text: U.pad2(st.no) + ' ' + st.name }),
            el('div', { class: 'cell-student__meta', text: '連續 ' + (st.streak || 0) + ' 天' }),
          ]),
        ])]),
        el('td', { class: 'col-hide-sm' }, [el('span', { class: 'grp-tag', text: g ? g.name : '—' })]),
        el('td', { class: 'col-hide-sm' }, [
          el('div', { style: { fontWeight: 700 }, text: st.petName || pet.name }),
          el('div', { class: 'cell-student__meta', text: pet.trait }),
        ]),
        el('td', {}, [
          el('div', { class: 'row', style: { gap: '8px' } }, [
            el('b', { class: 'nowrap', text: 'Lv.' + lv.level }),
            el('div', { class: 'grow', style: { minWidth: '60px' } }, [bar(lv.percent)]),
            el('span', { class: 'muted col-hide-sm', style: { fontSize: '12px' }, text: lv.percent + '%' }),
          ]),
        ]),
        el('td', {}, [el('b', { style: { fontSize: '16px' }, text: String(st.points) })]),
        el('td', { class: 'col-hide-sm' }, [el('span', { class: 'pill pill--gold', text: '🪙 ' + st.coins })]),
        el('td', {}, [el('div', { class: 'qty' }, [
          el('button', { class: 'qty__btn qty__btn--minus', text: '−', title: '扣 1 點', onclick: () => applyRule([st.id], { id: 'quick_minus', label: '調整', points: -1, xp: 0, coins: 0 }) }),
          el('button', { class: 'qty__btn qty__btn--plus', text: '＋', title: '加 1 點', onclick: () => applyRule([st.id], { id: 'quick_plus', label: '好表現', points: 1, xp: 2, coins: 1 }) }),
        ])]),
      ]);
    });

    return el('div', {}, [
      toolbar,
      el('div', { class: 'tbl-wrap' }, [
        el('table', { class: 'tbl' }, [
          el('thead', {}, [el('tr', {}, [
            el('th', {}, [el('input', {
              class: 'checkbox', type: 'checkbox',
              checked: list.length && list.every((x) => selected.has(x.id)) ? 'checked' : null,
              onchange: (e) => { list.forEach((x) => (e.target.checked ? selected.add(x.id) : selected.delete(x.id))); render(); },
            })]),
            el('th', { text: '學生' }),
            el('th', { class: 'col-hide-sm', text: '小組' }),
            el('th', { class: 'col-hide-sm', text: '寵物' }),
            el('th', { text: '寵物成長' }),
            el('th', { text: '課堂點數' }),
            el('th', { class: 'col-hide-sm', text: '金幣' }),
            el('th', { text: '快速操作' }),
          ])]),
          el('tbody', {}, rows.length ? rows : [el('tr', {}, [el('td', { colspan: '8' }, [el('div', { class: 'empty', text: '找不到符合的學生' })])])]),
        ]),
      ]),
    ]);
  }

  function rulePanel() {
    const s = S.get();
    return el('div', { class: 'rule-grid' }, s.rules.map((r) =>
      el('button', {
        class: 'rule-btn',
        onclick: () => applyRule(Array.from(selected), r),
      }, [
        el('div', { class: 'rule-btn__emoji', text: r.icon }),
        el('div', { class: 'rule-btn__pts' + (r.points < 0 ? ' is-minus' : ''), text: (r.points > 0 ? '+' : '') + r.points }),
        el('div', { class: 'rule-btn__label', text: r.label }),
      ])
    ));
  }

  function recentLog(n) {
    const rows = S.get().ledger.slice(0, n);
    if (!rows.length) return el('div', { class: 'empty', text: '還沒有紀錄' });
    return el('div', {}, rows.map((e) => {
      const names = e.studentIds.map((id) => (S.student(id) || {}).name).filter(Boolean);
      const first = S.student(e.studentIds[0]);
      return el('div', { class: 'log-row' + (e.undone ? ' is-undone' : '') }, [
        el('span', { class: 'log-row__no', text: first ? U.pad2(first.no) : '—' }),
        el('div', { class: 'grow' }, [
          el('div', { class: 'log-row__name truncate', text: names.length > 1 ? names[0] + ' 等 ' + names.length + ' 人' : (names[0] || '—') }),
          el('div', { class: 'log-row__meta', text: e.label + ' · ' + U.fmtClock(e.ts) }),
        ]),
        entryAmounts(e),
        !e.undone
          ? el('button', { class: 'btn btn--ghost btn--sm', text: '撤銷', onclick: () => undo(e) })
          : el('span', { class: 'pill pill--gray', text: '已撤銷' }),
      ]);
    }));
  }

  /* 紀錄的數值：⭐點數、🧪XP、🪙金幣三項固定都列出來（沒變動的顯示 0 並淡化），一眼看得出這筆給了什麼。 */
  function entryAmounts(e) {
    const sign = (n) => (n > 0 ? '+' : '') + n;
    const cell = (icon, name, n, cls) => el('span', { class: 'pill log-amt ' + (n ? cls : 'log-amt--zero') + (n < 0 ? ' is-minus' : ''), 'data-amt': name, text: icon + ' ' + (name === 'points' ? '' : (name === 'xp' ? 'XP ' : '金幣 ')) + sign(n || 0) });
    return el('div', { class: 'log-row__amounts' }, [cell('⭐', 'points', e.points, 'pill--gold'), cell('🧪', 'xp', e.xp, 'pill--blue'), cell('🪙', 'coins', e.coins, '')]);
  }
  function undo(e) {
    U.confirmDialog('撤銷這筆紀錄？', '「' + e.label + '」的點數、經驗與金幣都會回沖。', '撤銷').then((ok) => {
      if (!ok) return;
      S.undoEntry(e.id);
      U.toast('已撤銷', 'warn');
    });
  }

  function deleteButton(e, after) {
    return el('button', {
      class: 'btn btn--ghost btn--sm', 'data-entry-delete': '', text: '🗑️ 刪除', title: '從紀錄中永久移除（按錯或測試用）',
      onclick: () => U.confirmDialog('永久刪除這筆紀錄？', '「' + e.label + '」會從紀錄中移除，無法復原。' + (e.undone ? '' : '這筆給的點數、經驗與金幣也會收回。'), '刪除').then((ok) => {
        if (!ok) return;
        S.deleteEntry(e.id);
        U.toast('已刪除紀錄', 'warn');
        if (after) after();
      }),
    });
  }

  function openEditEntry(e) {
    const roster = S.get().students.slice().sort((a, b) => (a.no || 0) - (b.no || 0));
    const originalIds = e.studentIds.filter((id) => roster.some((st) => st.id === id));
    const picked = new Set(originalIds);
    const pickSummary = el('strong', { class: 'ledger-pick-count' }), pickDiff = el('small', { class: 'ledger-pick-diff' });
    const tiles = new Map();
    const paintPick = () => {
      tiles.forEach((tile, id) => { const on = picked.has(id); tile.classList.toggle('is-on', on); tile.setAttribute('aria-pressed', String(on)); });
      const added = roster.filter((st) => picked.has(st.id) && originalIds.indexOf(st.id) < 0).length;
      const removed = originalIds.filter((id) => !picked.has(id)).length;
      pickSummary.textContent = '已選 ' + picked.size + ' 位';
      pickDiff.textContent = added || removed ? '（新增 ' + added + ' 位、移除 ' + removed + ' 位，儲存後會自動補上或收回點數）' : '（與原本相同）';
    };
    const pickGrid = el('div', { class: 'ledger-pick-grid', role: 'group', 'aria-label': '加分學生' }, roster.map((st) => {
      const tile = el('button', {
        type: 'button', class: 'ledger-pick-tile' + (S.isAbsent(st.id) ? ' is-absent' : ''), 'data-pick-student': st.id,
        title: st.name + (S.isAbsent(st.id) ? '（今天請假）' : ''),
        onclick: () => { if (picked.has(st.id)) picked.delete(st.id); else picked.add(st.id); paintPick(); },
      }, [el('b', { text: String(st.no) }), el('small', { text: st.name })]);
      tiles.set(st.id, tile);
      return tile;
    }));
    const pickTools = el('div', { class: 'row', style: { gap: '8px', flexWrap: 'wrap', alignItems: 'center' } }, [
      pickSummary, pickDiff,
      el('span', { class: 'grow' }),
      el('button', { class: 'btn btn--ghost btn--sm', type: 'button', text: '全選', onclick: () => { roster.forEach((st) => picked.add(st.id)); paintPick(); } }),
      el('button', { class: 'btn btn--ghost btn--sm', type: 'button', text: '到校全選', onclick: () => { picked.clear(); roster.filter((st) => !S.isAbsent(st.id)).forEach((st) => picked.add(st.id)); paintPick(); } }),
      el('button', { class: 'btn btn--ghost btn--sm', type: 'button', text: '清空', onclick: () => { picked.clear(); paintPick(); } }),
      el('button', { class: 'btn btn--ghost btn--sm', type: 'button', text: '還原', onclick: () => { picked.clear(); originalIds.forEach((id) => picked.add(id)); paintPick(); } }),
    ]);
    paintPick();
    const label = el('input', { class: 'input', value: e.label });
    const note = el('input', { class: 'input', value: e.note || '', placeholder: '備註（選填）' });
    const pts = el('input', { class: 'input', type: 'number', value: e.points });
    const xp = el('input', { class: 'input', type: 'number', value: e.xp || 0 });
    const coins = el('input', { class: 'input', type: 'number', value: e.coins || 0 });
    const subjectOptions = S.subjects();
    if (e.subject && subjectOptions.indexOf(e.subject) < 0) subjectOptions.push(e.subject);
    const subjectSel = el('select', { class: 'select', 'data-entry-subject': '' }, [el('option', { value: '', text: '未指定', selected: !e.subject ? 'selected' : null })].concat(subjectOptions.map((n) => el('option', { value: n, text: n, selected: n === e.subject ? 'selected' : null }))));
    U.modal({
      title: '編輯紀錄',
      body: el('div', { class: 'stack' }, [
        el('div', { class: 'field' }, [el('label', { class: 'field__label', text: '加分學生（點選學生，綠色表示有加分；橘色虛線表示今天請假）' }), pickTools, pickGrid]),
        el('div', { class: 'field' }, [el('label', { class: 'field__label', text: '事由' }), label]),
        el('div', { class: 'field' }, [el('label', { class: 'field__label', text: '科目' }), subjectSel]),
        el('div', { class: 'field' }, [el('label', { class: 'field__label', text: '備註' }), note]),
        el('div', { class: 'row', style: { gap: '10px' } }, [
          el('div', { class: 'field grow' }, [el('label', { class: 'field__label', text: '課堂點數' }), pts]),
          el('div', { class: 'field grow' }, [el('label', { class: 'field__label', text: '寵物 XP' }), xp]),
          el('div', { class: 'field grow' }, [el('label', { class: 'field__label', text: '金幣' }), coins]),
        ]),
        el('p', { class: 'card__sub', text: '修改後會自動用差額補上或收回每位學生目前的點數／經驗／金幣；新選的學生會補上整筆加分，取消選取的學生會整筆收回。' }),
      ]),
      actions: [
        { label: '取消' },
        {
          label: '儲存', kind: 'primary',
          onClick: () => {
            const nm = label.value.trim();
            if (!nm) { U.toast('請輸入事由', 'warn'); return true; }
            if (!picked.size) { U.toast('至少要選一位學生；整筆都不算請改用「撤銷」', 'warn'); return true; }
            const changed = picked.size !== originalIds.length || originalIds.some((id) => !picked.has(id));
            try {
              S.editEntry(e.id, {
                label: nm, note: note.value.trim(), subject: subjectSel.value,
                points: Number(pts.value) || 0, xp: Number(xp.value) || 0, coins: Number(coins.value) || 0,
                studentIds: changed ? roster.filter((st) => picked.has(st.id)).map((st) => st.id) : undefined,
              });
            } catch (error) { U.toast(error.message, 'warn'); return true; }
            U.toast('已更新紀錄');
          },
        },
      ],
    });
  }

  /* ================= 批次加點 ================= */
  function avatarCard(face, label, badge, on, absent, onclick, extra) {
    return el('button', { class: 'avatar-card' + (on ? ' is-on' : '') + (absent ? ' is-absent' : ''), onclick }, [
      el('div', { class: 'avatar-card__face' }, [
        face,
        on
          ? el('span', { class: 'avatar-card__check', text: '✓' })
          : (badge != null ? el('span', { class: 'avatar-card__badge' + (absent ? ' avatar-card__badge--absent' : ''), text: String(badge) }) : null),
      ]),
      el('div', { class: 'avatar-card__label', text: label }),
      extra ? el('div', { class: 'avatar-card__extra', text: extra }) : null,
    ]);
  }

  const AVATAR_SIZES = { xs: 40, sm: 48, md: 64, lg: 84, xl: 110, xxl: 140 };
  const AVATAR_SIZE_LABELS = { xs: '極小', sm: '小', md: '中', lg: '大', xl: '特大', xxl: '超大' };

  function pageBatch() {
    const s = S.get();
    /* 只要有選到人（全選、小組、其他頁面帶過來的）就進入多選模式，下方才會出現「⭐ 加扣點」按鈕 */
    if (selected.size) multiMode = true;

    const seg = el('div', { class: 'seg-toggle' }, [
      el('button', { class: 'seg-toggle__btn' + (batchTab === 'students' ? ' is-active' : ''), text: '👥 學生', onclick: () => { batchTab = 'students'; render(); } }),
      el('button', { class: 'seg-toggle__btn' + (batchTab === 'groups' ? ' is-active' : ''), text: '🚩 小組', onclick: () => { batchTab = 'groups'; render(); } }),
    ]);

    const presentStudents = s.students.filter((x) => !S.isAbsent(x.id));
    const quickChips = el('div', { class: 'tag-toggle' }, [
      el('button', { text: '☑ 全選 ' + presentStudents.length + ' 位', onclick: () => { selected = new Set(presentStudents.map((x) => x.id)); render(); } }),
      el('button', { text: '清除選取', onclick: () => { selected = new Set(); render(); } }),
    ]);

    const cardSize = Math.round((s.settings && s.settings.avatarCardSize) || 84);
    const nameSize = Math.round((s.settings && s.settings.avatarNameSize) || 16);
    const statSize = Math.round((s.settings && s.settings.avatarStatSize) || 12);
    const frameOn = !s.settings || s.settings.avatarFrame !== false;
    const faceSize = Math.round(cardSize * (frameOn ? 0.69 : 0.92));
    const gridStyle = {
      '--avatar-size': cardSize + 'px', '--avatar-name-size': nameSize + 'px', '--avatar-stat-size': statSize + 'px',
      gridTemplateColumns: 'repeat(auto-fill, minmax(' + (cardSize + 30) + 'px,1fr))',
    };

    /* 頭像／名字／數字字級拉桿：拖曳中直接改 grid 的 CSS 變數即時預覽，不呼叫 S.commit
       （避免每個刻度都整頁重繪、滑桿被重新渲染而中斷拖曳手感）；放開滑鼠那一刻才真正存檔。 */
    function sizeSlider(icon, title, min, max, value, settingsKey, cssVar) {
      const input = el('input', {
        type: 'range', class: 'mini-range', min: String(min), max: String(max), value: String(value), title,
        oninput: (e) => {
          const px = Number(e.target.value);
          grid.style.setProperty(cssVar, px + 'px');
          if (cssVar === '--avatar-size') grid.style.gridTemplateColumns = 'repeat(auto-fill, minmax(' + (px + 30) + 'px,1fr))';
        },
        onchange: (e) => {
          const px = Number(e.target.value);
          S.commit((d) => { d.settings = d.settings || {}; d.settings[settingsKey] = px; }, { silent: true });
        },
      });
      return el('label', { class: 'mini-range-wrap' }, [el('span', { text: icon }), input]);
    }
    const sizeSliders = el('div', { class: 'row', style: { gap: '8px' } }, [
      sizeSlider('🖼️', '圖片大小', 40, 160, cardSize, 'avatarCardSize', '--avatar-size'),
      sizeSlider('🔤', '姓名字體', 12, 28, nameSize, 'avatarNameSize', '--avatar-name-size'),
      sizeSlider('🔢', '數字字體', 9, 22, statSize, 'avatarStatSize', '--avatar-stat-size'),
    ]);
    const showNo = !s.settings || s.settings.showStudentNo !== false;
    const badgeStats = (s.settings && Array.isArray(s.settings.avatarBadgeStats) && s.settings.avatarBadgeStats.length)
      ? s.settings.avatarBadgeStats
      : [(s.settings && s.settings.avatarBadgeStat) || 'points'];
    const statValue = (key, st) => {
      if (key === 'coins') return st.coins;
      if (key === 'level') return 'Lv.' + M.levelFromXp(st.xp).level;
      if (key === 'points') return st.points;
      return null;
    };
    const statIcon = { points: '⭐', coins: '🪙', level: '🧪' };
    const statFor = (st) => statValue(badgeStats[0], st);
    const extraStatFor = (st) => badgeStats.slice(1)
      .map((key) => statValue(key, st) != null ? statIcon[key] + statValue(key, st) : null)
      .filter(Boolean).join(' · ') || null;

    const grid = batchTab === 'groups'
      ? el('div', { class: 'avatar-grid', style: gridStyle }, s.groups.map((g) => {
          const ids = s.students.filter((x) => x.groupId === g.id && !S.isAbsent(x.id)).map((x) => x.id);
          const allOn = ids.length > 0 && ids.every((id) => selected.has(id));
          return avatarCard(
            el('span', { class: 'avatar-card__emoji', text: g.emoji }),
            g.name, ids.length + ' 人', allOn, false,
            () => { ids.forEach((id) => (allOn ? selected.delete(id) : selected.add(id))); render(); }
          );
        }))
      : el('div', { class: 'avatar-grid', style: gridStyle }, sortStudents(s.students, s).map((st) => {
          const absent = S.isAbsent(st.id);
          const on = selected.has(st.id);
          return avatarCard(
            M.petFace(M.petById(st.petId), faceSize, M.levelFromXp(st.xp).level, st.petPathId),
            (showNo ? U.pad2(st.no) + ' ' : '') + st.name, absent ? '請假' : statFor(st), on, absent,
            () => {
              if (absent) return U.toast('這位同學今天請假中，如需調整請到「出席」', 'warn');
              if (multiMode) { on ? selected.delete(st.id) : selected.add(st.id); render(); }
              else openStudentProfile(st.id);
            },
            absent ? null : extraStatFor(st)
          );
        }));

    return el('div', { class: 'page-batch' }, [
      pageHead('批次加點', multiMode ? '多選模式：點頭像切換選取，切到「小組」可以整組一起選取，再用下方工具列套用規則。' : '點一下學生頭像即可直接給他加點／扣點；切到「小組」或開啟下方「多選」可以一次處理多人。',
        el('button', {
          class: 'btn btn--ghost btn--sm', title: '批次加點設定（系統設定）',
          onclick: () => {
            collapsedSections.display = false;
            go('system');
            const node = document.getElementById('sec-display');
            if (node) node.scrollIntoView({ behavior: 'smooth', block: 'start' });
          },
        }, [el('span', { text: '⚙️ 設定' })])),
      el('div', { class: 'row', style: { gap: '10px', flexWrap: 'wrap', justifyContent: 'flex-end', marginBottom: '14px' } }, [
        seg, sizeSliders, quickChips,
        el('span', { class: 'pill pill--gold', text: '已選 ' + selected.size + ' 位' }),
      ]),
      card(null, null, [grid]),
      dockBar(),
    ]);
  }

  function dockItem(id, s) {
    const tool = M.TOOLBAR_TOOLS.find((t) => t.id === id);
    if (tool) {
      if (id === 'util:attendance') return { icon: tool.icon, label: tool.label, onclick: openAttendance };
      if (id === 'util:multi') return { icon: tool.icon, label: multiMode ? '多選中' : tool.label, active: multiMode, onclick: () => { multiMode = !multiMode; selected = new Set(); render(); } };
      if (id === 'util:invert') return {
        icon: tool.icon, label: tool.label,
        onclick: () => {
          multiMode = true;
          const presentIds = s.students.filter((x) => !S.isAbsent(x.id)).map((x) => x.id);
          selected = new Set(presentIds.filter((pid) => !selected.has(pid)));
          render();
        },
      };
      if (id === 'util:random') return { icon: tool.icon, label: tool.label, onclick: openRandomDraw };
      if (id === 'util:timer') return { icon: tool.icon, label: tool.label, onclick: openTimerModal };
      if (id === 'util:custom') return { icon: tool.icon, label: tool.label, onclick: () => openCustomAward(Array.from(selected)) };
      if (id === 'util:tasks') return { icon: tool.icon, label: tool.label, onclick: openDailyTasksQuick };
    }
    const r = s.rules.find((x) => x.id === id);
    if (!r) return null;
    return {
      icon: r.icon, label: r.label, sub: (r.points > 0 ? '+' : '') + r.points,
      onclick: () => applyRule(Array.from(selected), r),
    };
  }

  function dockBar() {
    const s = S.get();
    const order = (Array.isArray(s.toolbar) ? s.toolbar : M.DEFAULT_TOOLBAR);
    const items = order.map((id) => dockItem(id, s)).filter(Boolean);
    const row1 = items.slice(0, 6);
    const row2 = items.slice(6);

    function toolBtn(item) {
      return el('button', { class: 'dock-btn' + (item.active ? ' is-active' : ''), onclick: item.onclick }, [
        el('span', { class: 'dock-btn__icon', text: item.icon }),
        el('span', { text: item.label + (item.sub ? ' ' + item.sub : '') }),
      ]);
    }

    const moreBtn = row2.length
      ? el('button', { class: 'dock-btn', text: toolbarExpanded ? '▴ 收起' : '▾ 更多', onclick: () => { toolbarExpanded = !toolbarExpanded; render(); } })
      : null;

    const editBtn = el('button', {
      class: 'dock-btn', text: '✏️ 設定快捷列', title: '選擇網頁批次加點快捷列的常用項目與順序',
      onclick: () => {
        openRuleSection('toolbar');
      },
    });

    const countEl = (multiMode && selected.size > 0)
      ? el('button', {
          class: 'dock-btn is-active', text: '⭐ 加扣點（' + selected.size + '）',
          title: '對已選的學生一次加分或扣分', onclick: () => openFeedbackModal(Array.from(selected)),
        })
      : el('span', { class: 'dock__count', text: '已選 ' + selected.size + ' 位' });

    const bar = [countEl]
      .concat(row1.map(toolBtn))
      .concat([moreBtn, editBtn]);

    return el('div', { class: 'dock' }, [
      el('div', { class: 'dock__bar' }, bar),
      row2.length ? el('div', { class: 'dock__row--extra' + (toolbarExpanded ? ' is-open' : '') }, row2.map(toolBtn)) : null,
    ]);
  }

  /* 加分／扣分分頁＋規則格線，openFeedbackModal（多人）跟 openStudentProfile（單人檔案）共用 */
  function pointTabsWidget(ids, onApplied) {
    const s = S.get();
    let tab = 'pos';
    const listWrap = el('div', {});

    function paintList() {
      listWrap.innerHTML = '';
      /* 規則編號（A01、1、2…）由小到大排；沒有編號的維持原順序放最後。 */
      const rules = s.rules.filter((r) => (tab === 'pos' ? r.points >= 0 : r.points < 0)).slice().sort(M.compareRuleCodes);
      listWrap.appendChild(el('div', { class: 'rule-grid rule-grid--dense' }, rules.length ? rules.map((r) =>
        el('button', { class: 'rule-btn', onclick: () => { applyRule(ids, r); onApplied(); } }, [
          el('div', { class: 'rule-btn__emoji', text: r.icon }),
          el('div', { class: 'rule-btn__pts' + (r.points < 0 ? ' is-minus' : ''), text: (r.points > 0 ? '+' : '') + r.points }),
          el('div', { class: 'rule-btn__label', text: r.label }),
        ])
      ) : [el('div', { class: 'empty', text: '目前沒有這類規則' })]));
    }

    const tabs = el('div', { class: 'seg-toggle' }, [
      el('button', { class: 'seg-toggle__btn is-active', text: '加分', onclick: (e) => { tab = 'pos'; $$('.seg-toggle__btn', tabs).forEach((b) => b.classList.remove('is-active')); e.target.classList.add('is-active'); paintList(); } }),
      el('button', { class: 'seg-toggle__btn', text: '扣分', onclick: (e) => { tab = 'neg'; $$('.seg-toggle__btn', tabs).forEach((b) => b.classList.remove('is-active')); e.target.classList.add('is-active'); paintList(); } }),
    ]);

    paintList();
    return el('div', {}, [tabs, el('div', { style: { height: '12px' } }), listWrap]);
  }

  function openFeedbackModal(ids) {
    if (!ids.length) return;
    const first = ids.length === 1 ? S.student(ids[0]) : null;

    const head = first
      ? el('div', { class: 'row', style: { gap: '12px', marginBottom: '16px' } }, [
          petCell(first, 48),
          el('div', {}, [
            el('div', { style: { fontWeight: 800, fontSize: '16px' }, text: U.pad2(first.no) + ' ' + first.name }),
            el('div', { class: 'muted', style: { fontSize: '13px' }, text: '目前 ' + first.points + ' 點' }),
          ]),
        ])
      : el('p', { class: 'card__sub', style: { marginBottom: '12px' }, text: '將同時套用到這 ' + ids.length + ' 位學生。' });

    const handle = U.modal({
      title: first ? '給 ' + first.name + ' 加分／扣分' : '給 ' + ids.length + ' 位學生加分／扣分',
      body: el('div', {}, [
        head,
        pointTabsWidget(ids, () => handle.close()),
        el('button', {
          class: 'btn btn--ghost', style: { width: '100%', marginTop: '14px' }, text: '➕ 自訂點數…',
          onclick: () => { handle.close(); openCustomAward(ids); },
        }),
      ]),
    });
  }

  /* ================= 個人學生檔案（點單一學生頭像跳出） ================= */
  /* 學生檔案左欄：寵物的稀有度與職業（就是 V4 之後選的身分路線）。還沒選時順便提示幾級可以選、有哪些可選。 */
  function profilePetTags(st, pet, level) {
    const rarityId = pet.rarity || 'common';
    const rarity = (S.get().petRarities || []).find((r) => r.id === rarityId) || { name: rarityId };
    const branch = M.stageLevelsForPet(pet)[M.PATH_BRANCH_STAGE_INDEX];
    const paths = M.allowedPathsForPet(pet);
    const chosen = paths.find((p) => p.id === st.petPathId);
    const title = (p) => M.petPathName(pet, p.id).split('：')[0];
    const skill = chosen ? M.petPathName(pet, chosen.id).split('：').slice(1).join('：') : '';
    let job = '尚未選擇';
    let hint = '';
    let ready = false;
    if (chosen) {
      job = title(chosen);
      hint = skill;
    } else if (branch && paths.length) {
      const options = paths.map(title).join('／');
      ready = level >= (branch.minLevel || 1);
      if (ready) job = '可以選了！';
      hint = ready
        ? '請學生到學生頁面選擇：' + options
        : 'Lv.' + (branch.minLevel || 1) + ' 可選：' + options;
    }
    return el('div', { class: 'profile-head__tags' }, [
      el('div', { class: 'profile-head__tagrow' }, [
        el('span', { class: 'rarity-tag rarity-tag--' + rarityId, text: '💎 稀有度：' + rarity.name }),
        el('span', { class: 'job-tag' + (ready ? ' is-ready' : ''), text: '🎖️ 職業：' + job }),
      ]),
      hint ? el('div', { class: 'profile-head__hint', text: hint }) : null,
    ]);
  }

  function openStudentProfile(studentId) {
    let tab = 'points';
    const headEl = el('div', {});
    const navEl = el('div', { class: 'profile-nav' });
    const contentEl = el('div', { class: 'profile-content' });

    const TABS = [
      { id: 'points', icon: '⭐', label: '加扣點' },
      { id: 'redeem', icon: '🎁', label: '兌換點數' },
      { id: 'ledger', icon: '📜', label: '點數紀錄' },
      { id: 'badges', icon: '🏅', label: '徽章紀錄' },
      { id: 'edit', icon: '✏️', label: '個人化管理' },
    ];

    function paintHead() {
      const st = S.student(studentId);
      headEl.innerHTML = '';
      if (!st) return;
      const lv = M.levelFromXp(st.xp);
      const pet = M.petById(st.petId);
      headEl.appendChild(el('div', { class: 'profile-head' }, [
        M.petFace(pet, 320, lv.level, st.petPathId),
        el('div', { class: 'profile-head__info' }, [
          el('div', { class: 'profile-head__name', text: U.pad2(st.no) + ' ' + st.name }),
          el('div', { class: 'muted profile-head__pet', text: (st.petName || pet.name) + ' · Lv.' + lv.level }),
          profilePetTags(st, pet, lv.level),
          el('div', { class: 'profile-head__stats' }, [
            el('span', { class: 'pill pill--gold', text: '⭐ ' + st.points + ' 點' }),
            el('span', { class: 'pill', text: '🪙 ' + st.coins + ' 金幣' }),
            el('span', { class: 'pill pill--blue', text: '🧪 ' + st.xp + ' XP' }),
          ]),
          el('div', { class: 'profile-head__bar' }, [bar(lv.percent, true)]),
          el('div', { class: 'profile-head__next', text: '再獲得 ' + (lv.need - lv.inLevel) + ' XP 升到 Lv.' + (lv.level + 1) }),
        ]),
      ]));
    }

    function paintNav() {
      navEl.innerHTML = '';
      TABS.forEach((t) => {
        navEl.appendChild(el('button', {
          class: 'profile-nav__item' + (tab === t.id ? ' is-active' : ''),
          onclick: () => { tab = t.id; paintNav(); paintContent(); },
        }, [el('span', { text: t.icon }), el('span', { text: t.label })]));
      });
    }

    function refresh() { paintHead(); paintContent(); }

    function paintContent() {
      contentEl.innerHTML = '';
      const st = S.student(studentId);
      if (!st) { contentEl.appendChild(el('div', { class: 'empty', text: '找不到這位學生' })); return; }

      if (tab === 'points') {
        contentEl.appendChild(pointTabsWidget([studentId], refresh));
        contentEl.appendChild(el('button', {
          class: 'btn btn--ghost', style: { width: '100%', marginTop: '14px' }, text: '➕ 自訂點數…',
          onclick: () => openCustomAward([studentId]),
        }));
      } else if (tab === 'redeem') {
        const shop = S.get().shop;
        contentEl.appendChild(shop.length ? el('div', {}, shop.map((item) => {
          const afford = st.points >= item.cost && item.stock > 0;
          return el('div', { class: 'log-row' }, [
            el('span', { style: { fontSize: '20px' }, text: item.icon }),
            el('div', { class: 'grow' }, [
              el('div', { style: { fontWeight: 700 }, text: item.name }),
              el('div', { class: 'log-row__meta', text: '⭐ ' + item.cost + ' 點・剩 ' + item.stock + ' 份' }),
            ]),
            el('button', {
              class: 'btn btn--green btn--sm', disabled: afford ? null : 'disabled', text: '兌換',
              onclick: () => {
                const r = S.redeem(studentId, item.id);
                U.toast(r.ok ? '已幫 ' + st.name + ' 兌換「' + item.name + '」，請到「兌換管理」標記已領取' : r.msg, r.ok ? 'ok' : 'warn');
                refresh();
              },
            }),
          ]);
        })) : el('div', { class: 'empty', text: '商店還沒有任何獎勵' }));
      } else if (tab === 'ledger') {
        const rows = S.get().ledger.filter((e) => e.studentIds.indexOf(studentId) >= 0).slice(0, 30);
        contentEl.appendChild(rows.length ? el('div', {}, rows.map((e) => el('div', { class: 'log-row' + (e.undone ? ' is-undone' : '') }, [
          el('div', { class: 'grow' }, [
            el('div', { class: 'log-row__name', text: e.label }),
            el('div', { class: 'log-row__meta', text: U.fmtDateTime(e.ts) + (e.note ? ' · ' + e.note : '') }),
          ]),
          entryAmounts(e),
          el('div', { class: 'row', style: { gap: '4px' } }, (e.undone
            ? [el('span', { class: 'pill pill--gray', text: '已撤銷' })]
            : [
                el('button', { class: 'btn btn--ghost btn--sm', text: '編輯', onclick: () => openEditEntry(e) }),
                el('button', { class: 'btn btn--danger btn--sm', text: '撤銷', onclick: () => { undo(e); refresh(); } }),
              ]).concat([deleteButton(e, refresh)])),
        ]))) : el('div', { class: 'empty', text: '還沒有紀錄' }));
      } else if (tab === 'badges') {
        const earned = st.badges || [];
        contentEl.appendChild(el('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(150px,1fr))', gap: '10px' } },
          (S.get().badgeDefs || []).map((b) => {
            const got = earned.indexOf(b.id) >= 0;
            return el('div', { class: 'rule-edit', style: { opacity: got ? 1 : .45 } }, [
              M.badgeFace(b, 22),
              el('div', { class: 'grow' }, [
                el('div', { style: { fontWeight: 700, fontSize: '13px' }, text: b.name }),
                el('div', { class: 'log-row__meta', text: got ? '已解鎖' : b.desc }),
              ]),
            ]);
          })));
      } else if (tab === 'edit') {
        const s = S.get();
        const update = (patch) => { S.commit((d) => { Object.assign(d.students.find((x) => x.id === studentId), patch); }); paintHead(); };
        contentEl.appendChild(el('div', { class: 'stack' }, [
          el('p', { class: 'card__sub', text: '改完立即生效，不需要另外儲存。' }),
          el('div', { class: 'row', style: { gap: '10px' } }, [
            el('div', { class: 'field', style: { width: '90px' } }, [
              el('label', { class: 'field__label', text: '座號' }),
              el('input', { class: 'input', type: 'number', value: st.no, onchange: (e) => update({ no: Number(e.target.value) || st.no }) }),
            ]),
            el('div', { class: 'field grow' }, [
              el('label', { class: 'field__label', text: '姓名' }),
              el('input', { class: 'input', value: st.name, onchange: (e) => { const nm = e.target.value.trim(); if (nm) update({ name: nm }); } }),
            ]),
          ]),
          el('div', { class: 'row', style: { gap: '10px' } }, [
            el('div', { class: 'field grow' }, [
              el('label', { class: 'field__label', text: '小組' }),
              el('select', { class: 'select', onchange: (e) => update({ groupId: e.target.value }) },
                s.groups.map((g) => el('option', { value: g.id, text: g.name, selected: g.id === st.groupId ? 'selected' : null }))),
            ]),
            el('div', { class: 'field grow' }, [
              el('label', { class: 'field__label', text: '寵物' }),
              el('select', { class: 'select', onchange: (e) => update({ petId: e.target.value }) },
                M.allPets().map((p) => el('option', { value: p.id, text: p.emoji + ' ' + p.name, selected: p.id === st.petId ? 'selected' : null }))),
            ]),
          ]),
          el('div', { class: 'field' }, [
            el('label', { class: 'field__label', text: '寵物暱稱（選填）' }),
            el('input', { class: 'input', value: st.petName || '', placeholder: '例如：小柴', onchange: (e) => update({ petName: e.target.value.trim().slice(0, 10) }) }),
          ]),
          el('div', { class: 'field' }, [
            el('label', { class: 'field__label', text: '身分路線（學生平常要花金幣解鎖，這裡可以直接免費贈送）' }),
            el('div', { class: 'row', style: { gap: '8px', flexWrap: 'wrap' } },
              M.allowedPathsForPet(M.petById(st.petId)).map((p) => {
                const unlocked = (st.unlockedPaths || []).indexOf(p.id) >= 0;
                const pet = M.petById(st.petId);
                return unlocked
                  ? el('span', { class: 'pill', text: '✅ ' + M.petPathName(pet, p.id) })
                  : el('button', {
                      class: 'btn btn--ghost btn--sm', text: '🎁 贈送「' + M.petPathName(pet, p.id) + '」',
                      onclick: () => { S.giftPetPath(studentId, p.id); U.toast('已贈送「' + M.petPathName(pet, p.id) + '」路線給 ' + st.name); refresh(); },
                    });
              })),
          ]),
          el('button', {
            class: 'btn btn--danger', style: { width: '100%', marginTop: '10px' }, text: '🗑️ 刪除這位學生',
            onclick: () => U.confirmDialog('刪除學生', '確定要刪除「' + st.name + '」嗎？該生的紀錄會保留在點數紀錄中。', '刪除').then((ok) => {
              if (!ok) return;
              S.commit((d) => { d.students = d.students.filter((x) => x.id !== studentId); });
              selected.delete(studentId);
              U.toast('已刪除', 'warn');
              modalHandle.close();
            }),
          }),
        ]));
      }
    }

    paintHead();
    paintNav();
    paintContent();

    const unsubscribeHead = S.subscribe(paintHead);
    const modalHandle = U.modal({
      title: '學生檔案',
      wide: true,
      onClose: unsubscribeHead,
      body: el('div', { class: 'profile-split' }, [headEl, el('div', { class: 'profile-main' }, [navEl, contentEl])]),
      actions: [{ label: '關閉' }],
    });
  }

  function openRandomDraw() { if(window.PetPhoneRemote.desktopTool('draw'))return;floatOpen=false; renderFloatWidget(); go('tools'); }

  let timerModalHandle=null;
  function openTimerModal(fromRemote,initialView) {
    if(initialView!=='exam'&&fromRemote!==true&&window.PetPhoneRemote.phoneTimer())return;
    if(timerModalHandle&&timerModalHandle.box.isConnected)return;
    let view=initialView==='exam'?'exam':'simple',exam=null;
    const body=el('div',{class:'stack'}),tabs=el('div',{class:'timer-mode-tabs'}),panel=el('div');body.append(tabs,panel);
    function paint(){tabs.replaceChildren(...[['simple','一般計時'],['exam','📋 考試看板']].map(([id,label])=>el('button',{class:'btn'+(view===id?' btn--primary':' btn--ghost'),type:'button','data-timer-view':id,'aria-pressed':String(view===id),text:label,onclick:()=>{view=id;paint();}})));if(view==='exam'){if(!exam)exam=window.PetExamBoard.create({onSubjectEnd:item=>window.PetTimerAlarm.ring({title:item.subject+' 時間到',message:'請停筆，檢查姓名與座號。'}),getAttendance:date=>{const state=S.get();return {students:state.students,absentIds:state.students.filter(st=>S.isAbsent(st.id,date)).map(st=>st.id),unconfirmed:date!==U.todayKey()&&!Object.prototype.hasOwnProperty.call(state.attendance||{},date)};}});panel.replaceChildren(exam.element);}else panel.replaceChildren(timerWidget());timerModalHandle.box.classList.toggle('exam-timer-modal',view==='exam');}
    timerModalHandle=U.modal({wide:fromRemote===true,onClose:()=>{exam?.destroy();timerModalHandle=null;},title:'課堂計時器',body});
    if(fromRemote===true)timerModalHandle.box.classList.add('remote-screen-timer');paint();
  }

  function openAttendance() {
    if(window.PetPhoneRemote.desktopTool('attendance'))return;
    const A=window.PetAttendance, day=U.todayKey();
    const grid=el('div',{class:'attendance-grid'}), summary=el('p',{class:'attendance-summary',role:'status'});
    const bulk=el('select',{class:'input','aria-label':'全班出席狀態'},A.statuses.map(status=>el('option',{value:status.id,text:status.label})));
    function paint(){
      const state=S.get(), record=S.attendanceOf(day);
      summary.textContent=A.statuses.map(status=>status.label+' '+state.students.filter(st=>(record[st.id]||'')===status.id).length+' 位').concat(state.students.some(st=>record[st.id]==='absent')?['未分類請假 '+state.students.filter(st=>record[st.id]==='absent').length+' 位']:[]).join(' · ');
      grid.replaceChildren(...state.students.slice().sort((a,b)=>a.no-b.no).map(st=>{
        const status=record[st.id]||'';
        const select=el('select',{class:'input attendance-select','aria-label':st.name+'出席狀態',onchange:e=>{S.setAttendance(st.id,e.target.value,day);paint();}},[
          ...(status==='absent'?[el('option',{value:'absent',text:A.label('absent')})]:[]),
          ...A.statuses.map(item=>el('option',{value:item.id,text:item.label}))
        ]);select.value=status;
        return el('div',{class:'attendance-person','data-student':st.id},[
          el('button',{type:'button',class:'attendance-cycle attendance-status-'+(status||'present'),'aria-label':st.name+'：'+A.label(status)+'；點擊切換下一狀態',onclick:()=>{S.setAttendance(st.id,A.next(status),day);paint();}},[
            petCell(st,40),el('strong',{text:U.pad2(st.no)+' '+st.name}),el('span',{text:A.label(status)})
          ]),select
        ]);
      }));
    }
    paint();
    U.modal({title:'出席狀況・'+U.fmtDate(Date.now()),wide:true,body:el('div',{class:'stack'},[
      el('p',{class:'card__sub',text:'點學生依序切換六種狀態，或直接用下拉選單設定。病假、事假、喪假與早退會排除抽籤；遲到仍可參加。'}),
      window.PetPhoneRemote.computerControls('attendance'),summary,el('div',{class:'row',style:{flexWrap:'wrap'}},[bulk,el('button',{class:'btn btn--ghost',text:'套用全班',onclick:()=>{S.setAllAttendance(S.get().students.map(st=>st.id),bulk.value,day);paint();}})]),grid
    ]),actions:[{label:'完成',kind:'primary'}]});
  }

  /* 挑某一項今日任務「完成的學生名單」：點座號切換、也可以整組一起勾，排序可以切依座號／依組別，
     完成人數就是畫面上這個名單的數量，不用自己算也不用自己打數字。 */
  function openTaskStudentPicker(task, onSaved) {
    const s = S.get();
    let sortMode = 'no'; // 'no' 依座號 / 'group' 依組別
    const doneSet = new Set(task.doneBy || []);

    const gridEl = el('div', { class: 'stack', style: { gap: '4px' } });
    const countEl = el('div', { style: { fontWeight: 800 } });
    const sortToggle = el('div', { class: 'seg-toggle' });

    function seatBtn(st) {
      const on = doneSet.has(st.id);
      return el('button', {
        class: 'seat-btn' + (on ? ' is-on' : ''), text: String(st.no), title: st.name,
        onclick: () => { on ? doneSet.delete(st.id) : doneSet.add(st.id); paintGrid(); paintCount(); },
      });
    }

    function paintCount() { countEl.textContent = '已選：' + doneSet.size + ' 人'; }

    /* 依座號：固定排成 3 列（欄數照人數自動算，不會因為視窗變寬就一直多塞幾欄）。
       依組別：一組一行，組名直接放在那一行最前面（不另外佔一行標題），省空間；
       沒有分組的學生（如果有）另外併成「未分組」一行放在最後。 */
    function paintGrid() {
      gridEl.innerHTML = '';
      if (sortMode === 'group') {
        const sections = s.groups.map((g) => ({
          label: (g.emoji ? g.emoji + ' ' : '') + g.name,
          members: s.students.filter((x) => x.groupId === g.id).sort((a, b) => a.no - b.no),
        }));
        const groupIds = s.groups.map((g) => g.id);
        const ungrouped = s.students.filter((x) => groupIds.indexOf(x.groupId) < 0).sort((a, b) => a.no - b.no);
        if (ungrouped.length) sections.push({ label: '❔ 未分組', members: ungrouped });
        sections.forEach(({ label, members }) => {
          if (!members.length) return;
          gridEl.appendChild(el('div', { class: 'seat-group-row' }, [
            el('span', { class: 'seat-group-row__label', text: label }),
            ...members.map(seatBtn),
          ]));
        });
      } else {
        const total = s.students.length;
        const cols = Math.max(1, Math.ceil(total / 3));
        /* 欄數固定住就好，格子本身用固定尺寸（跟依組別那邊一樣大），不要用 1fr 把每一欄
           撐滿剩餘寬度——不然欄數少的時候（例如全班 21 人只排 7 欄）每顆按鈕會被拉得
           又大又粗，看起來很笨重。 */
        gridEl.appendChild(el('div', {
          class: 'seat-grid', style: { gridTemplateColumns: 'repeat(' + cols + ', 40px)' },
        }, s.students.slice().sort((a, b) => a.no - b.no).map(seatBtn)));
      }
    }

    function paintSortToggle() {
      sortToggle.innerHTML = '';
      [{ id: 'no', label: '依座號' }, { id: 'group', label: '依組別' }].forEach((o) => {
        sortToggle.appendChild(el('button', {
          class: 'seg-toggle__btn' + (sortMode === o.id ? ' is-active' : ''), text: o.label,
          onclick: () => { sortMode = o.id; paintSortToggle(); paintGrid(); },
        }));
      });
    }

    const groupChips = el('div', { class: 'tag-toggle' }, s.groups.map((g) => {
      const ids = s.students.filter((x) => x.groupId === g.id).map((x) => x.id);
      return el('button', {
        text: g.name,
        onclick: () => {
          const allOn = ids.length > 0 && ids.every((id) => doneSet.has(id));
          ids.forEach((id) => (allOn ? doneSet.delete(id) : doneSet.add(id)));
          paintGrid(); paintCount();
        },
      });
    }));

    paintSortToggle();
    paintGrid();
    paintCount();

    U.modal({
      title: '設定「' + task.title + '」完成名單',
      wide: true,
      body: el('div', { class: 'stack' }, [
        el('p', { class: 'card__sub', text: '點座號切換完成狀態；下面的小組按鈕可以整組一起勾選／取消。' }),
        el('div', { class: 'row', style: { justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px' } }, [sortToggle, groupChips]),
        gridEl,
        el('div', { class: 'row', style: { justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' } }, [
          countEl,
          el('div', { class: 'row', style: { gap: '8px' } }, [
            el('button', { class: 'btn btn--ghost btn--sm', text: '全班完成', onclick: () => { s.students.forEach((st) => doneSet.add(st.id)); paintGrid(); paintCount(); } }),
            el('button', { class: 'btn btn--ghost btn--sm', text: '清空', onclick: () => { doneSet.clear(); paintGrid(); paintCount(); } }),
          ]),
        ]),
      ]),
      actions: [
        { label: '取消' },
        {
          label: '完成', kind: 'primary',
          onClick: () => { const r = S.setDailyTaskStudents(task.id, Array.from(doneSet)); if (r && r.bonus) U.toast('🎉 全班完成「' + r.bonus.title + '」！' + r.bonus.text); if (onSaved) onSaved(); },
        },
      ],
    });
  }

  function openDailyTasksQuick() {
    if(window.PetPhoneRemote.desktopTool('tasks'))return;
    const listEl = el('div', { class: 'stack' });

    function paint() {
      listEl.innerHTML = '';
      const tasks = S.get().dailyTasks;
      if (!tasks.length) {
        listEl.appendChild(el('div', { class: 'empty', text: '目前沒有設定今日任務，請到「規則設定」新增。' }));
        return;
      }
      tasks.forEach((t) => {
        const done = (t.doneBy || []).length;
        listEl.appendChild(el('button', {
          class: 'log-row log-row--clickable', type: 'button',
          onclick: () => openTaskStudentPicker(t, paint),
        }, [
          el('span', { style: { fontSize: '20px' }, text: t.icon }),
          el('div', { class: 'grow' }, [
            el('div', { style: { fontWeight: 700 }, text: t.title }),
            el('div', { class: 'log-row__meta', text: '已完成 ' + done + ' / ' + M.taskTarget(t, S.get().students.length) + '・' + M.taskRewardText(t) + (M.taskBonusText(t) ? '・🎉全班完成 ' + M.taskBonusText(t) + (t.bonusDone ? '（已發）' : '') : '') }),
          ]),
          el('span', { class: 'pill', style: { pointerEvents: 'none' }, text: '👥 設定名單' }),
        ]));
      });
    }
    paint();

    const modalHandle = U.modal({
      title: '今日任務進度',
      wide: true,
      headerRight: el('button', {
        class: 'btn btn--ghost btn--sm', title: '新增／編輯任務項目（規則設定）',
        onclick: () => {
          modalHandle.close();
          collapsedSections.tasks = false;
          go('rules');
          const node = document.getElementById('sec-tasks');
          if (node) node.scrollIntoView({ behavior: 'smooth', block: 'start' });
        },
      }, [el('span', { text: '⚙️ 設定' })]),
      body: el('div', { class: 'stack' }, [window.PetPhoneRemote.computerControls('tasks'),
        el('p', { class: 'card__sub', text: '點「設定名單」挑選完成的學生座號，人數會自動算好，不用自己填數字；學生前台的進度也會一起更新。' }),
        listEl,
      ]),
      actions: [{ label: '完成', kind: 'primary' }],
    });
  }

  function openCustomAward(ids) {
    if (!ids.length) return U.toast('請先選擇學生', 'warn');
    const label = el('input', { class: 'input', placeholder: '事由，例如：科展練習', value: '自訂加點' });
    const note = el('input', { class: 'input', placeholder: '備註（選填）' });
    const pts = el('input', { class: 'input', type: 'number', value: '2' });
    const xp = el('input', { class: 'input', type: 'number', value: '3' });
    const coins = el('input', { class: 'input', type: 'number', value: '2' });
    U.modal({
      title: '自訂點數（' + ids.length + ' 位學生）',
      body: el('div', { class: 'stack' }, [
        el('div', { class: 'field' }, [el('label', { class: 'field__label', text: '事由' }), label]),
        el('div', { class: 'field' }, [el('label', { class: 'field__label', text: '備註' }), note]),
        el('div', { class: 'row', style: { gap: '10px' } }, [
          el('div', { class: 'field grow' }, [el('label', { class: 'field__label', text: '課堂點數' }), pts]),
          el('div', { class: 'field grow' }, [el('label', { class: 'field__label', text: '寵物 XP' }), xp]),
          el('div', { class: 'field grow' }, [el('label', { class: 'field__label', text: '金幣' }), coins]),
        ]),
        el('p', { class: 'card__sub', text: '填負數即為扣點。' }),
      ]),
      actions: [
        { label: '取消' },
        {
          label: '送出', kind: 'primary',
          onClick: () => applyRule(ids, {
            id: 'custom', label: label.value.trim() || '自訂加點',
            points: Number(pts.value) || 0, xp: Number(xp.value) || 0, coins: Number(coins.value) || 0,
          }, note.value.trim()),
        },
      ],
    });
  }

  /* ================= 學生與小組 ================= */
  /* 小隊編輯視窗：改名、換圖示、刪除；新增小隊也走這個（isNew=true）。
     開寶箱是分開的按鈕，直接在卡片上就能按，不用先點開這個視窗。 */
  function openEditGroup(g, isNew) {
    const nameInput = el('input', { class: 'input grow', value: g.name || '', placeholder: '小隊名稱' });
    const emojiInput = el('input', { class: 'input', value: g.emoji || '🚩', style: { maxWidth: '64px', textAlign: 'center', fontSize: '20px', flexShrink: '0' } });
    const field = (label, input) => el('div', { class: 'field grow' }, [el('label', { class: 'field__label', text: label }), input]);

    const actions = [
      { label: '取消' },
      {
        label: '儲存', kind: 'primary',
        onClick: () => {
          const nm = nameInput.value.trim();
          if (!nm) { U.toast('請輸入小隊名稱', 'warn'); return true; }
          const patch = { name: nm, emoji: emojiInput.value.trim() || '🚩' };
          if (isNew) { S.commit((d) => d.groups.push(Object.assign({ id: U.uid('g'), color: '#4aa3d8' }, patch))); U.toast('已新增小隊'); }
          else { S.commit((d) => Object.assign(d.groups.find((x) => x.id === g.id), patch)); U.toast('已更新小隊'); }
        },
      },
    ];
    if (!isNew) {
      actions.unshift({
        label: '刪除', kind: 'danger',
        onClick: (close) => {
          close();
          U.confirmDialog('刪除這個小隊？', '「' + g.name + '」的成員會變成未分組，隊員本身不會被刪除。', '刪除').then((ok) => {
            if (!ok) return;
            S.commit((d) => {
              d.groups = d.groups.filter((x) => x.id !== g.id);
              d.students.forEach((x) => { if (x.groupId === g.id) x.groupId = (d.groups[0] || {}).id || ''; });
            });
            U.toast('已刪除小隊', 'warn');
          });
          return true;
        },
      });
    }
    U.modal({
      title: isNew ? '新增小隊' : '編輯小隊',
      body: el('div', { class: 'stack' }, [
        el('div', { class: 'row', style: { gap: '10px' } }, [emojiInput, field('名稱', nameInput)]),
        iconPicker(emojiInput),
      ]),
      actions,
    });
  }

  /* 小隊寶箱抽獎：轉盤式的開獎動畫（跟隨機抽點共用同一套 picker-stage 樣式），
     轉完才呼叫 S.drawGroupChestLottery 決定真正抽到什麼。 */
  function openChestLottery(g) {
    const prizes = S.get().chestPrizes || [];
    if (!prizes.length) return U.toast('還沒設定抽獎獎品，請先到「班級設定」新增', 'warn');
    const stage = el('div', { class: 'picker-stage' }, [
      el('div', { class: 'picker-stage__emoji', text: '🎰' }),
      el('div', { class: 'picker-stage__name', text: '抽獎中…' }),
      el('div', { class: 'picker-stage__meta', text: g.name }),
    ]);
    U.modal({ title: '🎉 小隊寶箱抽獎', body: stage });
    stage.classList.add('is-rolling');
    let n = 0;
    const iv = setInterval(() => {
      const r = prizes[Math.floor(Math.random() * prizes.length)];
      U.setIconText(stage.children[0], r.icon);
      stage.children[1].textContent = r.name;
      if (++n > 16) {
        clearInterval(iv);
        stage.classList.remove('is-rolling');
        const result = S.drawGroupChestLottery(g.id);
        if (result.ok) {
          U.setIconText(stage.children[0], result.prize.icon);
          stage.children[1].textContent = result.prize.name;
          stage.children[2].textContent = '🎉 ' + g.name + ' 抽中了！';
        } else {
          stage.children[1].textContent = result.msg;
        }
      }
    }, 70);
  }

  function pageRoster() {
    const s = S.get();
    const cardSize = AVATAR_SIZES[(s.settings && s.settings.rosterCardSize) || 'md'];

    /* 卡片大小決定格線 minmax 的下限，螢幕越寬一排自然擠進越多張（跟批次加點頁的
       學生頭像格線同一套邏輯），不用另外做一個「每排幾張」的獨立設定。 */
    function sizePicker() {
      return el('div', { class: 'tag-toggle' }, Object.keys(AVATAR_SIZES).map((id) => {
        const active = ((s.settings && s.settings.rosterCardSize) || 'md') === id;
        return el('button', {
          class: active ? 'is-on' : '',
          text: AVATAR_SIZE_LABELS[id],
          onclick: () => S.commit((d) => { d.settings = d.settings || {}; d.settings.rosterCardSize = id; }, { silent: true }),
        });
      }));
    }

    function studentCard(st) {
      const g = s.groups.find((x) => x.id === st.groupId);
      const lv = M.levelFromXp(st.xp);
      return el('button', { class: 'roster-card', onclick: () => openStudentProfile(st.id) }, [
        el('div', { class: 'pet-avatar', style: { width: cardSize + 'px', height: cardSize + 'px' } }, [
          st.petId
            ? M.petFace(M.petById(st.petId), Math.round(cardSize * 0.62), lv.level, st.petPathId)
            : el('span', { style: { fontSize: Math.round(cardSize * 0.5) + 'px' }, text: '🎁' }),
          st.petId ? el('span', { class: 'pet-avatar__badge pet-avatar__badge--stage', text: M.stageBadgeFor(M.petById(st.petId), lv.level) }) : null,
        ]),
        el('div', { class: 'roster-card__name', text: U.pad2(st.no) + ' ' + st.name }),
        el('div', { class: 'roster-card__sub', text: st.petId ? ('寵物 Lv.' + lv.level + (g ? ' ・ ' + g.name : '')) : ('還沒抽第一隻寵物' + (g ? ' ・ ' + g.name : '')) }),
        el('div', { style: { width: '100%', marginTop: '6px' } }, [bar(lv.percent, true)]),
      ]);
    }

    function groupCardTile(g) {
      const members = s.students.filter((x) => x.groupId === g.id);
      const chest = S.groupChestInfo(g.id);
      return el('div', { class: 'roster-card roster-card--group' }, [
        el('div', { onclick: () => openEditGroup(g, false), style: { cursor: 'pointer' } }, [
          el('div', { style: { fontSize: '28px' }, text: g.emoji }),
          el('div', { class: 'roster-card__name', text: g.name }),
          el('div', { class: 'roster-card__sub', text: members.length + ' 人 ・ ' + chest.pts + ' 點' }),
        ]),
        chest.pending > 0
          ? el('button', {
              class: 'btn btn--primary btn--sm', style: { marginTop: '8px', width: '100%' }, text: '🎁 開啟寶箱',
              onclick: (e) => {
                e.stopPropagation();
                const r = S.openGroupChest(g.id);
                if (!r.ok) return U.toast(r.msg, 'warn');
                U.toast('🎉 開啟寶箱！全隊每人 +' + r.coins + ' 金幣' + (r.points ? '、+' + r.points + ' 點' : ''));
              },
            })
          : el('div', { class: 'muted', style: { fontSize: '11px', marginTop: '6px' }, text: '還差 ' + Math.max(0, chest.nextTarget - chest.pts) + ' 點開箱' }),
        chest.lotteryPending > 0
          ? el('button', {
              class: 'btn btn--green btn--sm', style: { marginTop: '6px', width: '100%' }, text: '🎰 抽獎機會 ×' + chest.lotteryPending,
              onclick: (e) => { e.stopPropagation(); openChestLottery(g); },
            })
          : null,
      ]);
    }

    return el('div', {}, [
      pageHead('學生與小組', '管理班級名單與分組，可批次匯入姓名；點卡片可以編輯。',
        el('div', { class: 'stack', style: { gap: '10px', alignItems: 'flex-end' } }, [
          el('div', { class: 'row', style: { gap: '8px', flexWrap: 'wrap', justifyContent: 'flex-end' } }, [
            el('button', { class: 'btn btn--ghost', text: '📋 批次匯入名單', onclick: openImportRoster }),
            el('button', { class: 'btn btn--green', text: '＋ 新增學生', onclick: () => openStudentEdit(null) }),
          ]),
          sectionJumpBar([{ id: 'roster', label: '👥 班級名單' }, { id: 'groups', label: '🚩 冒險小隊' }]),
        ])),
      el('div', { class: 'stack', style: { gap: '18px' } }, [
        sectionCard('roster', '班級名單', s.students.length + ' 位學生', [
          el('div', { class: 'field', style: { marginBottom: '14px' } }, [el('label', { class: 'field__label', text: '卡片大小' }), sizePicker()]),
          el('div', { class: 'roster-grid', style: { gridTemplateColumns: 'repeat(auto-fill, minmax(' + (cardSize + 50) + 'px,1fr))' } }, s.students.map(studentCard)),
        ]),
        sectionCard('groups', '冒險小隊', '小隊點數會即時累積；點卡片可以改名／刪除，寶箱集滿時直接在卡片上開啟。', [
          el('div', { class: 'roster-grid' }, s.groups.map(groupCardTile).concat([
            el('button', {
              class: 'roster-card roster-card--add', title: '新增小隊',
              onclick: () => openEditGroup({ emoji: '🚩', name: '' }, true),
            }, [el('div', { style: { fontSize: '26px' }, text: '＋' }), el('div', { class: 'roster-card__name', text: '新增小隊' })]),
          ])),
        ]),
      ]),
    ]);
  }

  function openStudentEdit(st, onSaved) {
    const s = S.get();
    const name = el('input', { class: 'input', value: st ? st.name : '', placeholder: '學生姓名' });
    const no = el('input', { class: 'input', type: 'number', value: st ? st.no : s.students.length + 1 });
    const grp = el('select', { class: 'select' }, s.groups.map((g) =>
      el('option', { value: g.id, text: g.name, selected: st && st.groupId === g.id ? 'selected' : null })));
    const pet = el('select', { class: 'select' }, [
      el('option', { value: '', text: '🎲 留給學生自己抽第一隻（推薦）', selected: !st || !st.petId ? 'selected' : null }),
    ].concat(M.allPets().map((p) =>
      el('option', { value: p.id, text: p.emoji + ' ' + p.name, selected: st && st.petId === p.id ? 'selected' : null }))));

    const actions = [
      { label: '取消' },
      {
        label: '儲存', kind: 'primary',
        onClick: () => {
          const nm = name.value.trim();
          if (!nm) { U.toast('請輸入姓名', 'warn'); return true; }
          S.commit((d) => {
            if (st) {
              const t = d.students.find((x) => x.id === st.id);
              Object.assign(t, { name: nm, no: Number(no.value) || t.no, groupId: grp.value, petId: pet.value });
            } else {
              d.students.push({
                id: U.uid('s'), no: Number(no.value) || d.students.length + 1, name: nm,
                groupId: grp.value, petId: pet.value, petName: '', xp: 0, points: 0, coins: 0,
                streak: 0, cosmetics: [], equipped: '', badges: [], redeemCount: 0, ruleCount: {},
                totalPoints: 0, lastActiveAt: 0, active: true,
              });
            }
            d.students.sort((a, b) => a.no - b.no);
          });
          U.toast('已儲存');
          if (onSaved) onSaved();
        },
      },
    ];

    U.modal({
      title: st ? '編輯學生' : '新增學生',
      body: el('div', { class: 'stack' }, [
        el('div', { class: 'row', style: { gap: '10px' } }, [
          el('div', { class: 'field', style: { width: '90px' } }, [el('label', { class: 'field__label', text: '座號' }), no]),
          el('div', { class: 'field grow' }, [el('label', { class: 'field__label', text: '姓名' }), name]),
        ]),
        el('div', { class: 'row', style: { gap: '10px' } }, [
          el('div', { class: 'field grow' }, [el('label', { class: 'field__label', text: '小組' }), grp]),
          el('div', { class: 'field grow' }, [el('label', { class: 'field__label', text: '寵物' }), pet]),
        ]),
      ]),
      actions,
    });
  }

  function openImportRoster() {
    const ta = el('textarea', { class: 'textarea', style: { minHeight: '220px' }, placeholder: '每行一位學生，可用「座號,姓名,小組」或只寫姓名：\n1,陳語晴,星光小隊\n2,王柏宇,森林小隊\n或\n陳語晴\n王柏宇' });
    const replace = el('input', { class: 'checkbox', type: 'checkbox' });
    U.modal({
      title: '批次匯入名單',
      wide: true,
      body: el('div', { class: 'stack' }, [
        ta,
        el('label', { class: 'row', style: { gap: '8px', cursor: 'pointer' } }, [replace, el('span', { text: '取代現有名單（原有點數會清空）' })]),
        el('p', { class: 'card__sub', text: '匯入的學生不會先指定寵物，第一次用學生前台登入時，會讓學生自己免費抽一隻普通或稀有等級的寵物。' }),
      ]),
      actions: [
        { label: '取消' },
        {
          label: '匯入', kind: 'primary',
          onClick: () => {
            const lines = ta.value.split('\n').map((l) => l.trim()).filter(Boolean);
            if (!lines.length) { U.toast('請貼上名單', 'warn'); return true; }
            S.commit((d) => {
              if (replace.checked) d.students = [];
              lines.forEach((line, i) => {
                const parts = line.split(/[,，\t]/).map((p) => p.trim());
                let no, nm, gname;
                if (parts.length >= 2 && /^\d+$/.test(parts[0])) { no = Number(parts[0]); nm = parts[1]; gname = parts[2]; }
                else { nm = parts[0]; gname = parts[1]; no = d.students.length + 1; }
                if (!nm) return;
                let g = d.groups.find((x) => x.name === gname);
                if (gname && !g) { g = { id: U.uid('g'), name: gname, emoji: '🚩', color: '#4aa3d8' }; d.groups.push(g); }
                d.students.push({
                  id: U.uid('s'), no, name: nm, groupId: (g || d.groups[i % d.groups.length] || {}).id || '',
                  petId: '', petName: '', xp: 0, points: 0, coins: 0,
                  streak: 0, cosmetics: [], equipped: '', badges: [], redeemCount: 0, ruleCount: {},
                  totalPoints: 0, lastActiveAt: 0, active: true,
                });
              });
              d.students.sort((a, b) => a.no - b.no);
            });
            U.toast('已匯入 ' + lines.length + ' 位學生');
          },
        },
      ],
    });
  }

  /* ================= 課堂小工具 ================= */
  const lessonClock=window.PetLessonTimer.clock;
  lessonClock.subscribe((t,event)=>{
    $$('.timer-stage__time').forEach(node=>{node.textContent=fmtTimer(t.seconds);node.classList.toggle('is-warn',t.mode==='down'&&t.seconds<=30);});
    $$('.timer-stage__fill').forEach(node=>node.style.width=(t.mode==='up'?100:t.seconds/t.total*100)+'%');
    $$('[data-lesson-mode]').forEach(node=>node.value=t.mode);
    $$('.timer-stage').forEach(node=>node.classList.toggle('is-flash',t.done));
    if(event==='finish'){U.toast('⏰ 時間到！');window.PetTimerAlarm.ring({title:'時間到！',message:'計時結束，請看老師指示。'});}
  });

  function drawSnapshot(){const state=S.get();return {className:state.classInfo.className,students:state.students,absentIds:state.students.filter(st=>S.isAbsent(st.id)).map(st=>st.id),draw:window.PetDrawEngine.normalize(state.drawCenter)};}
  function pageTools() {
    const E=window.PetDrawEngine;
    if(!drawController)drawController=window.PetDrawCenter.create({
      clock:window.PetPhoneRemote.isPhone()?window.PetPhoneRemote.clock():lessonClock,
      getSnapshot:drawSnapshot,
      configure:async patch=>{S.commit(s=>E.settings(s,patch));return drawSnapshot();},
      draw:async request=>{let result;S.commit(s=>{result=E.run(s,s.students.filter(st=>S.isAbsent(st.id)).map(st=>st.id),request);});return result;},
      reset:async()=>{S.commit(s=>E.reset(s));return drawSnapshot();},
      avatar:id=>window.PetDrawAvatar(id,64),
      info:id=>{const st=S.student(id);if(!st)return null;const level=M.levelFromXp(st.xp||0),pet=st.petId?M.petById(st.petId):null;return {level:level.level,inLevel:level.inLevel,need:level.need,percent:level.percent,xp:Math.floor(st.xp||0),petName:pet?pet.name:''};},
      performance:()=>E.performanceList(S.get()),
      perform:async(id,key)=>{if(S.isAbsent(id))throw new Error('這位學生今天不在出席名單');applyRule([id],E.performanceRule(S.get(),key));},
      unperform:async(id,key)=>{const entry=E.findPerformanceEntry(S.get(),id,key);if(!entry)return false;S.undoEntry(entry.id);return true;},
      select:async ids=>{if(ids.length===1)openStudentProfile(ids[0]);else openFeedbackModal(ids);},
      autoSelect:true,
      back:()=>go(window.PetPhoneRemote.isPhone()?'quick':'overview')
    });
    else drawController.update(drawSnapshot());
    return el('div',{},[el('div',{class:'row',style:{gap:'8px',flexWrap:'wrap',marginBottom:'12px'}},[
      el('button',{class:'btn btn--ghost',text:'⏱️ 計時器',onclick:openTimerModal}),
      el('button',{class:'btn btn--ghost',text:'📋 出席',onclick:openAttendance}),
      el('button',{class:'btn btn--ghost',text:'✅ 今日任務',onclick:openDailyTasksQuick})
    ]),window.PetPhoneRemote.computerControls('draw'),drawController.element]);
  }

  /* 計時器元件（課堂小工具頁與批次加點的浮動計時器共用） */
  function timerWidget() {
    const t=lessonClock.get(),seconds=el('input',{class:'input',type:'number',min:1,max:10800,value:t.total,'aria-label':'自訂秒數'});
    return el('div',{class:'stack'},[
      el('div',{class:'timer-stage'},[
        el('div',{class:'timer-stage__time',text:fmtTimer(t.seconds)}),
        el('div',{class:'timer-stage__bar'},[el('div',{class:'timer-stage__fill',style:{width:(t.mode==='up'?100:t.seconds/t.total*100)+'%'}})]),
        el('div',{class:'row',style:{gap:'10px',justifyContent:'center'}},[
          el('button',{class:'btn btn--primary',text:'▶ 開始',onclick:()=>{window.PetTimerAlarm.unlock();lessonClock.start();}}),
          el('button',{class:'btn btn--ghost',text:'⏸ 暫停',onclick:()=>lessonClock.pause()}),
          el('button',{class:'btn btn--ghost',text:'↻ 重設',onclick:()=>lessonClock.reset()})
        ])
      ]),
      el('div',{class:'row',style:{gap:'8px'}},[
        el('select',{class:'input','aria-label':'課堂計時方式','data-lesson-mode':'',onchange:e=>lessonClock.configure({mode:e.target.value,seconds:lessonClock.get().total})},[['down','倒數計時'],['up','從0秒正向計時']].map(([value,text])=>el('option',{value,text,selected:t.mode===value?'selected':null})))
      ]),
      el('div',{class:'row',style:{gap:'8px'}},[seconds,el('span',{text:'秒'}),el('button',{class:'btn btn--ghost',text:'設定',onclick:()=>lessonClock.configure({mode:lessonClock.get().mode,seconds:seconds.value})})]),
      el('div',{class:'timer-presets'},[15,30,60,120,180,300].map(sec=>el('button',{class:'btn btn--ghost btn--sm',text:sec+' 秒',onclick:()=>lessonClock.configure({mode:'down',seconds:sec})}))),
      window.PetTimerAlarm.panel()
    ]);
  }

  function fmtTimer(sec) {
    return U.pad2(Math.floor(sec / 60)) + ':' + U.pad2(sec % 60);
  }

  /* 原本是固定音量播放、說停就停，啟動跟結束那一瞬間會有明顯的「喀」聲（Web Audio 的
     經典 zipper noise）；改成快速淡入、指數曲線淡出，聽起來才會是圓潤的「叮」而不是刺耳的電子雜音。 */
  function playTone(freq, dur) {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.connect(gain); gain.connect(ctx.destination);
      osc.frequency.value = freq || 880;
      const now = ctx.currentTime;
      const len = dur || 0.35;
      gain.gain.setValueAtTime(0, now);
      gain.gain.linearRampToValueAtTime(0.2, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + len);
      osc.start(now);
      osc.stop(now + len + 0.02);
    } catch (e) { /* 部分瀏覽器不允許自動播放音效，忽略即可 */ }
  }

  function beep() { playTone(880); }

  /* 加扣點提示音：加分是兩個快速上揚的音符（像拿到金幣），扣分是單一個較低、較短的音，
     跟加分明顯分得開，也比單一刺耳的嗶聲順耳。 */
  function playAwardChime(positive) {
    const notes = positive ? [660, 880] : [330];
    notes.forEach((freq, i) => setTimeout(() => playTone(freq, 0.28), i * 90));
  }

  function playAlarm() {
    [0, 260, 520].forEach((delay) => setTimeout(() => { try { playTone(1046); } catch (e) { /* 忽略 */ } }, delay));
  }

  /* ================= 寵物總覽 ================= */
  function pagePets() {
    const s = S.get();
    const byPet = {};
    s.students.forEach((st) => { byPet[st.petId] = (byPet[st.petId] || 0) + 1; });

    return el('div', {}, [
      pageHead('寵物總覽', '看看全班的寵物分布與成長狀況；改寵物種類、造型或收藏設定請到「紀錄與設定」的「寵物設定」。'),
      el('div', { class: 'kpi-grid' }, [
        kpi('🐾', '寵物種類', Object.keys(byPet).length + ' / ' + M.allPets().length),
        kpi('👑', '完全體以上', s.students.filter((x) => M.levelFromXp(x.xp).level >= 10).length + ' 隻'),
        kpi('🎀', '已解鎖造型', s.students.reduce((a, b) => a + (b.cosmetics || []).length, 0) + ' 件'),
      ]),
      el('div', { class: 'cols' }, [
        el('div', { class: 'stack' }, [
          card('每位學生的寵物', null, [
            el('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '12px' } },
              s.students.map((st) => {
                const lv = M.levelFromXp(st.xp);
                const pet = M.petById(st.petId);
                return el('div', { class: 'rule-edit', style: { margin: 0 } }, [
                  M.petFace(pet, 28, lv.level),
                  el('div', { class: 'grow' }, [
                    el('div', { style: { fontWeight: 800, fontSize: '13.5px' }, text: st.name }),
                    el('div', { class: 'muted', style: { fontSize: '12px' }, text: (st.petName || pet.name) + ' Lv.' + lv.level }),
                    el('div', { style: { marginTop: '4px' } }, [bar(lv.percent)]),
                  ]),
                ]);
              })),
          ]),
        ]),
        el('div', { class: 'stack' }, [
          card('寵物分布', null, [
            el('div', {}, M.allPets().map((p) => {
              const n = byPet[p.id] || 0;
              return el('div', { class: 'log-row' }, [
                M.petFace(p, 24, 1),
                el('div', { class: 'grow' }, [
                  el('div', { style: { fontWeight: 700, fontSize: '13.5px' }, text: p.name }),
                  el('div', { style: { marginTop: '4px' } }, [bar(s.students.length ? (n / s.students.length) * 100 * 3 : 0, true)]),
                ]),
                el('b', { text: n + ' 人' }),
              ]);
            })),
          ]),
        ]),
      ]),
    ]);
  }

  /* ================= 寵物設定 ================= */
  /* 「有幾階有圖」不能只算 petImages[id]（共用圖）的張數——V4 之後的圖存在
     petPathImages[id][路線] 裡，有些寵物（例如沒有專屬共用圖的那幾隻）V1–V3 其實是
     借用 path1 的圖頂著，不會額外存一份在共用陣列，只看共用陣列張數會低估，讓老師以為
     明明上傳過的路線圖「沒被算到」。這裡改成照這隻寵物實際的階段數，每一階只要共用圖
     或任一條路線有圖就算「這一階有圖」，跟畫面上真正顯示的邏輯（stageImageFor）一致。 */
  function petImageCoverage(p, s) {
    const levels = M.stageLevelsForPet(p) || [];
    const shared = (s.petImages || {})[p.id] || [];
    const pathImages = (s.petPathImages || {})[p.id] || {};
    const pathIds = Object.keys(pathImages);
    const branchIdx = M.PATH_BRANCH_STAGE_INDEX;
    let covered = 0;
    levels.forEach((t, i) => {
      const hasShared = !!shared[i];
      const hasPath = i >= branchIdx && pathIds.some((pid) => pathImages[pid] && pathImages[pid][i]);
      if (hasShared || hasPath) covered++;
    });
    return { covered, total: levels.length };
  }

  function petCardGrid() {
    const s = S.get();
    const pets = M.allPets().slice().sort((a, b) => (a.no != null ? a.no : 999) - (b.no != null ? b.no : 999));
    const cards = pets.map((p) => {
      const cov = petImageCoverage(p, s);
      const rarityName = ((s.petRarities || []).find((r) => r.id === (p.rarity || 'common')) || {}).name || p.rarity || '';
      const v3Level = ((M.stageLevelsForPet(p) || [])[2] || {}).minLevel || 1;
      return el('button', { class: 'roster-card', onclick: () => openEditPetCard(p) }, [
        el('div', { class: 'pet-avatar', style: { width: '84px', height: '84px' } }, [
          M.petFace(p, 58, v3Level),
          p.no != null ? el('span', { class: 'pet-avatar__badge', text: String(p.no) }) : null,
        ]),
        el('div', { class: 'roster-card__name', text: p.name }),
        el('div', { class: 'roster-card__sub', text: rarityName + '・' + (cov.covered ? cov.covered + '/' + cov.total + ' 階有圖' : 'emoji') }),
      ]);
    });
    cards.push(el('button', { class: 'roster-card roster-card--add', onclick: openAddPet }, [
      el('div', { style: { fontSize: '28px' }, text: '＋' }),
      el('div', { class: 'roster-card__name', text: '新增寵物' }),
    ]));
    return el('div', { class: 'roster-grid' }, cards);
  }

  function openEditPetCard(p) {
    const s = S.get();
    const isBuiltin = M.PETS.some((bp) => bp.id === p.id);
    const v3Level = ((M.stageLevelsForPet(p) || [])[2] || {}).minLevel || 1;
    const cov = petImageCoverage(p, s);
    const rarityId = p.rarity || 'common';

    const noInput = el('input', { class: 'input', type: 'number', min: '1', value: p.no != null ? String(p.no) : '' });
    const nameInput = el('input', { class: 'input grow', value: p.name, placeholder: '寵物名稱' });
    const raritySelect = el('select', { class: 'select' },
      (s.petRarities || []).map((r) => el('option', { value: r.id, text: r.name, selected: r.id === rarityId ? 'selected' : null })));

    noInput.addEventListener('change', () => {
      const n = Math.max(1, Math.round(Number(noInput.value) || 0));
      if (!n) return;
      if (isBuiltin) {
        S.commit((d) => { d.petNoOverrides = d.petNoOverrides || {}; d.petNoOverrides[p.id] = n; }, { silent: true });
      } else {
        S.commit((d) => { const cp = (d.customPets || []).find((x) => x.id === p.id); if (cp) cp.no = n; }, { silent: true });
      }
    });
    nameInput.addEventListener('change', () => {
      const nm = nameInput.value.trim();
      if (!nm) return;
      if (isBuiltin) {
        S.commit((d) => { d.petNames = d.petNames || {}; d.petNames[p.id] = nm; });
      } else {
        S.commit((d) => { const cp = (d.customPets || []).find((x) => x.id === p.id); if (cp) cp.name = nm; });
      }
    });
    raritySelect.addEventListener('change', () => {
      if (isBuiltin) {
        S.commit((d) => { d.petRarityOverrides = d.petRarityOverrides || {}; d.petRarityOverrides[p.id] = raritySelect.value; }, { silent: true });
      } else {
        S.commit((d) => { const cp = (d.customPets || []).find((x) => x.id === p.id); if (cp) cp.rarity = raritySelect.value; }, { silent: true });
      }
    });

    const modalHandle = U.modal({
      title: '設定「' + p.name + '」',
      body: el('div', { class: 'stack' }, [
        el('div', { class: 'row', style: { gap: '12px', alignItems: 'center' } }, [
          M.petFace(p, 56, v3Level),
          el('span', {
            class: 'pill' + (cov.covered ? '' : ' pill--gray'),
            text: cov.total + ' 個階段・' + (cov.covered ? cov.covered + ' 階有圖' : '尚無圖片，顯示 emoji'),
          }),
        ]),
        el('div', { class: 'row', style: { gap: '10px', flexWrap: 'wrap' } }, [
          el('div', { class: 'field', style: { width: '90px' } }, [el('label', { class: 'field__label', text: '編號' }), noInput]),
          el('div', { class: 'field grow', style: { minWidth: '160px' } }, [el('label', { class: 'field__label', text: '名稱' }), nameInput]),
        ]),
        el('div', { class: 'field', style: { maxWidth: '200px' } }, [el('label', { class: 'field__label', text: '稀有度' }), raritySelect]),
        el('div', { class: 'row', style: { gap: '10px', flexWrap: 'wrap', marginTop: '6px' } }, [
          el('button', { class: 'btn btn--ghost', text: '🖼️ 管理圖片', onclick: () => openPetImageManager(p) }),
          el('button', {
            class: 'btn btn--danger', text: '🗑️ 刪除這種寵物',
            onclick: () => { modalHandle.close(); openDeletePet(p); },
          }),
        ]),
      ]),
      actions: [{ label: '完成', kind: 'primary' }],
    });
  }

  /* 一格「等級＋階段名稱＋刪除」的精簡編輯器，給等級門檻對照表用；t 是 undefined
     代表這個分級在這一階還沒有資料（分級階數不一樣長），顯示 — 就好，不用放輸入框。 */
  function stageCell(tierId, idx, t) {
    if (!t) return el('span', { class: 'muted', style: { fontSize: '12px' }, text: '—' });
    return el('div', { class: 'row', style: { gap: '4px', alignItems: 'center', flexWrap: 'nowrap' } }, [
      el('input', {
        class: 'input', type: 'number', min: '1', value: t.minLevel, style: { width: '50px', padding: '5px 6px' },
        onchange: (e) => S.commit((d) => { d.petStageLevelsByRarity[tierId][idx].minLevel = Number(e.target.value) || 1; }),
      }),
      el('input', {
        class: 'input grow', value: t.name || '', placeholder: '階段名稱', style: { minWidth: '72px', padding: '5px 6px' },
        onchange: (e) => S.commit((d) => { d.petStageLevelsByRarity[tierId][idx].name = e.target.value; }),
      }),
      el('button', {
        class: 'btn btn--danger btn--sm', text: '✕', title: '刪除這個階段', style: { padding: '3px 7px' },
        onclick: () => U.confirmDialog('刪除這個階段', '這個分級底下所有寵物在這個階段設定的圖片也會一起被移除。', '刪除').then((ok) => {
          if (!ok) return;
          S.commit((d) => {
            d.petStageLevelsByRarity[tierId].splice(idx, 1);
            const idsInTier = M.allPets().filter((p) => (p.rarity || 'common') === tierId).map((p) => p.id);
            idsInTier.forEach((id) => { if (d.petImages[id]) d.petImages[id].splice(idx, 1); });
          });
        }),
      }),
    ]);
  }

  /* 三個分級的等級門檻合成一張對照表：每一列是同一個「第幾階」（V1、V2…），三個分級
     的階段名稱左右對齊，一眼就能比較哪個分級在哪一階叫什麼名字、門檻訂在等級幾；
     某個分級階數比較少的地方顯示 — ，不會硬塞輸入框占空間。 */
  function stageTierTable() {
    const s = S.get();
    const tiers = ['common', 'rare', 'legendary'];
    const tierName = (id) => ((s.petRarities || []).find((r) => r.id === id) || {}).name || id;
    const lists = tiers.map((id) => (s.petStageLevelsByRarity || {})[id] || []);
    const maxLen = Math.max(0, ...lists.map((l) => l.length));
    const rows = [];
    for (let i = 0; i < maxLen; i++) {
      rows.push(el('tr', {}, [el('td', { style: { fontWeight: 800, color: 'var(--ink-mute)', whiteSpace: 'nowrap' }, text: 'V' + (i + 1) })]
        .concat(tiers.map((id, ti) => el('td', {}, [stageCell(id, i, lists[ti][i])])))));
    }
    rows.push(el('tr', {}, [el('td', {})].concat(tiers.map((id) => el('td', {}, [
      el('button', {
        class: 'btn btn--ghost btn--sm', text: '＋ 新增階段',
        onclick: () => S.commit((d) => {
          d.petStageLevelsByRarity[id] = d.petStageLevelsByRarity[id] || [];
          const list = d.petStageLevelsByRarity[id];
          const lv = list.length ? Math.max.apply(null, list.map((x) => x.minLevel || 1)) + 5 : 1;
          list.push({ minLevel: lv, name: '' });
          const idsInTier = M.allPets().filter((p) => (p.rarity || 'common') === id).map((p) => p.id);
          idsInTier.forEach((pid) => { d.petImages[pid] = (d.petImages[pid] || []).concat(['']); });
        }),
      }),
    ])))));
    return el('div', { class: 'tbl-wrap', style: { maxHeight: 'none' } }, [
      el('table', { class: 'tbl' }, [
        el('thead', {}, [el('tr', {}, [el('th', { text: '階段' })].concat(tiers.map((id) => el('th', { text: tierName(id) }))))]),
        el('tbody', {}, rows),
      ]),
    ]);
  }

  function pagePetSettings() {
    const s = S.get();

    /* 這個頁面卡片比較多，預設全部收合、只露出標題，點標籤跳過去才展開；只在「第一次」
       遇到這幾個 section id 時套用這個預設值，之後老師自己展開/收合過的狀態會繼續保留。 */
    ['pets-gallery', 'pets-stages', 'pets-paths', 'pets-collect'].forEach((id) => {
      if (!(id in collapsedSections)) collapsedSections[id] = true;
    });

    const galleryCard = sectionCard('pets-gallery', '🖼️ 寵物圖鑑', '點卡片可以改名稱、編號、稀有度，或設定各階段要換上的圖片，改完立即套用到老師後台與學生前台，不用寫程式。', [
      petCardGrid(),
    ]);

    const stagesCard = sectionCard('pets-stages', '🎚️ 寵物等級門檻（依稀有度分級，各自獨立）', '普通／稀有／傳說各自一份「第幾階段、達到等級幾、階段叫什麼名字」，整理成一張對照表方便一眼比較；改哪一欄只影響屬於那個分級的寵物，想要哪個分級有幾階、門檻訂在哪裡，都可以自己調。', [
      stageTierTable(),
    ]);

    const pathsCard = sectionCard('pets-paths', '🌟 身分路線名稱（班級預設）', '升到 V' + (M.PATH_BRANCH_STAGE_INDEX + 1) + '（' + ((M.stageLevelsForRarity('legendary') || [])[M.PATH_BRANCH_STAGE_INDEX] || {}).name + '）後，學生會從這 ' + (s.petPaths || []).length + ' 條路線中選一條。這裡改的只是「還沒單獨取過專屬名稱」的寵物會用到的預設值——大部分寵物老師應該都已經在各自的「管理圖片」裡取過專屬名稱了，那些不會受這裡影響；下面還有「每個分級能選幾條路線」，普通／稀有級通常只有 2 條路線的圖。', [
            el('div', { class: 'stack' }, (s.petPaths || []).map((p, idx) =>
              el('div', { class: 'rule-edit' }, [
                el('input', {
                  class: 'input grow', value: p.name, placeholder: '路線名稱',
                  onchange: (e) => { const nm = e.target.value.trim(); if (nm) S.commit((d) => { d.petPaths[idx].name = nm; }); },
                }),
              ])
            )),
            el('p', { class: 'field__label', style: { marginTop: '14px' }, text: '每個分級能選幾條路線（傳說通常 3 條、稀有／普通只有 2 條，看老師實際畫了幾條路線的圖）' }),
            el('div', { class: 'row', style: { gap: '14px', flexWrap: 'wrap' } }, ['common', 'rare', 'legendary'].map((tid) => {
              const tierName = ((s.petRarities || []).find((r) => r.id === tid) || {}).name || tid;
              const maxN = (s.petPaths || []).length;
              const current = ((s.petPathCountByRarity || {})[tid] != null) ? s.petPathCountByRarity[tid] : maxN;
              return el('div', { class: 'field', style: { width: '110px' } }, [
                el('label', { class: 'field__label', text: tierName }),
                el('input', {
                  class: 'input', type: 'number', min: '0', max: String(maxN), value: String(current),
                  onchange: (e) => {
                    const n = Math.max(0, Math.min(maxN, Math.round(Number(e.target.value) || 0)));
                    S.commit((d) => { d.petPathCountByRarity = d.petPathCountByRarity || {}; d.petPathCountByRarity[tid] = n; }, { silent: true });
                  },
                }),
              ]);
            })),
            el('div', { class: 'field', style: { maxWidth: '260px', marginTop: '14px' } }, [
              el('label', { class: 'field__label', text: '解鎖第 2、3 條路線要花多少金幣（升到 V' + (M.PATH_BRANCH_STAGE_INDEX + 1) + ' 第一次選路線一律免費）' }),
              el('input', {
                class: 'input', type: 'number', min: '0', value: String((s.settings || {}).pathUnlockCost != null ? s.settings.pathUnlockCost : 50),
                onchange: (e) => {
                  const n = Math.max(0, Math.round(Number(e.target.value) || 0));
                  S.commit((d) => { d.settings = d.settings || {}; d.settings.pathUnlockCost = n; }, { silent: true });
                },
              }),
            ]),
          ]);

    const collectCard = sectionCard('pets-collect', '🎒 寵物收藏設定', '學生的主寵物升到指定等級後，就能開始花金幣「領養」指定寵物，或花金幣「抽獎」隨機獲得；每隻寵物的抽獎機率與領養價格看牠的稀有度分級。', [
            el('div', { class: 'row', style: { gap: '10px', flexWrap: 'wrap' } }, [
              el('div', { class: 'field', style: { width: '200px' } }, [
                el('label', { class: 'field__label', text: '主寵物達到幾級才能收藏' }),
                el('input', {
                  class: 'input', type: 'number', min: '1', value: String((s.settings || {}).petCollectUnlockLevel != null ? s.settings.petCollectUnlockLevel : 10),
                  onchange: (e) => {
                    const n = Math.max(1, Math.round(Number(e.target.value) || 1));
                    S.commit((d) => { d.settings = d.settings || {}; d.settings.petCollectUnlockLevel = n; }, { silent: true });
                  },
                }),
              ]),
              el('div', { class: 'field', style: { width: '160px' } }, [
                el('label', { class: 'field__label', text: '每次抽獎金幣' }),
                el('input', {
                  class: 'input', type: 'number', min: '0', value: String((s.settings || {}).gachaCost != null ? s.settings.gachaCost : 50),
                  onchange: (e) => {
                    const n = Math.max(0, Math.round(Number(e.target.value) || 0));
                    S.commit((d) => { d.settings = d.settings || {}; d.settings.gachaCost = n; }, { silent: true });
                  },
                }),
              ]),
            ]),
            el('p', { class: 'field__label', style: { marginTop: '14px' }, text: '稀有度分級' }),
            el('div', { class: 'tbl-wrap', style: { maxHeight: 'none' } }, [
              el('table', { class: 'tbl', style: { minWidth: '0' } }, [
                el('thead', {}, [el('tr', {}, [
                  el('th', { text: '分級名稱' }),
                  el('th', { text: '抽獎權重' }),
                  el('th', { text: '領養金幣（不透過抽獎）' }),
                ])]),
                el('tbody', {}, (s.petRarities || []).map((r, idx) => el('tr', {}, [
                  el('td', {}, [el('input', {
                    class: 'input', value: r.name, placeholder: '分級名稱', style: { maxWidth: '140px' },
                    onchange: (e) => { const nm = e.target.value.trim(); if (nm) S.commit((d) => { d.petRarities[idx].name = nm; }, { silent: true }); },
                  })]),
                  el('td', {}, [el('input', {
                    class: 'input', type: 'number', min: '1', value: r.weight, style: { width: '80px' },
                    onchange: (e) => S.commit((d) => { d.petRarities[idx].weight = Math.max(1, Math.round(Number(e.target.value) || 1)); }, { silent: true }),
                  })]),
                  el('td', {}, [el('input', {
                    class: 'input', type: 'number', min: '0', value: r.adoptCost, style: { width: '90px' },
                    onchange: (e) => S.commit((d) => { d.petRarities[idx].adoptCost = Math.max(0, Math.round(Number(e.target.value) || 0)); }, { silent: true }),
                  })]),
                ]))),
              ]),
            ]),
            el('p', { class: 'card__sub', style: { marginTop: '10px' }, text: '「抽獎」跟「領養」是兩種獨立的取得方式：抽獎只要付上面的抽獎金幣、抽到誰算誰；領養則是不用抽，直接付這裡的領養金幣指定要哪一隻，兩者不會疊加收費。' }),
          ]);

    return el('div', {}, [
      pageHead('寵物設定', '寵物種類、造型圖片、等級門檻、身分路線與收藏設定都在這裡，改完立即套用到老師後台與學生前台。',
        sectionJumpBar([
          { id: 'pets-gallery', label: '🖼️ 寵物圖鑑' },
          { id: 'pets-stages', label: '🎚️ 等級門檻' },
          { id: 'pets-paths', label: '🌟 身分路線' },
          { id: 'pets-collect', label: '🎒 收藏設定' },
        ])),
      el('div', { class: 'stack', style: { gap: '18px' } }, [
        galleryCard,
        stagesCard,
        el('div', { class: 'set-grid' }, [pathsCard, collectCard]),
      ]),
    ]);
  }

  /* ================= 徽章管理 ================= */
  function pageBadges() {
    const s = S.get();
    const badgeCount = {};
    s.students.forEach((st) => (st.badges || []).forEach((b) => { badgeCount[b] = (badgeCount[b] || 0) + 1; }));

    return el('div', {}, [
      pageHead('🏅 徽章管理', '設定徽章的名稱、圖片與解鎖條件；符合條件的學生下次有點數異動時會自動解鎖。'),
      el('div', { class: 'kpi-grid' }, [
        kpi('🏅', '徽章總數', (s.badgeDefs || []).length + ' 枚'),
        kpi('🎉', '累計解鎖次數', Object.values(badgeCount).reduce((a, b) => a + b, 0) + ' 次'),
      ]),
      card('徽章清單', '改完立即生效，不用另外儲存。', [
        el('div', { class: 'stack' }, (s.badgeDefs || []).map((b, idx) => badgeRow(b, idx, badgeCount[b.id] || 0))),
        el('button', { class: 'btn btn--green', style: { width: '100%', marginTop: '4px' }, text: '＋ 新增徽章', onclick: openAddBadge }),
      ]),
    ]);
  }

  function badgeRow(b, idx, count) {
    const update = (patch) => S.commit((d) => { Object.assign(d.badgeDefs[idx], patch); }, { silent: true });
    const ruleOptions = S.get().rules || [];
    return el('div', { class: 'card card--flat', style: { marginBottom: '10px' } }, [
      el('div', { class: 'row', style: { gap: '14px', alignItems: 'flex-start', flexWrap: 'wrap' } }, [
        el('div', { class: 'stack', style: { gap: '6px', alignItems: 'center', width: '76px' } }, [
          M.badgeFace(b, 40),
          el('input', {
            class: 'input', style: { width: '76px', textAlign: 'center', padding: '6px' }, value: b.emoji, placeholder: 'emoji',
            onchange: (e) => update({ emoji: e.target.value.trim() }),
          }),
        ]),
        el('div', { class: 'grow stack', style: { gap: '8px', minWidth: '260px' } }, [
          el('div', { class: 'row', style: { gap: '8px' } }, [
            el('input', {
              class: 'input grow', value: b.name, placeholder: '徽章名稱',
              onchange: (e) => { const nm = e.target.value.trim(); if (nm) update({ name: nm }); },
            }),
            badgeImageUploadButton(b, (url) => update({ img: url })),
            b.img ? el('button', { class: 'btn btn--ghost btn--sm', text: '移除圖片', onclick: () => update({ img: '' }) }) : null,
          ]),
          el('input', { class: 'input', value: b.desc, placeholder: '徽章說明', onchange: (e) => update({ desc: e.target.value }) }),
          el('div', { class: 'row', style: { gap: '8px', flexWrap: 'wrap', alignItems: 'center' } }, [
            el('select', {
              class: 'select', style: { width: '190px' },
              onchange: (e) => update({ statKey: e.target.value }),
            }, M.BADGE_STAT_DEFS.map((sd) => el('option', { value: sd.key, text: sd.label, selected: sd.key === b.statKey ? 'selected' : null }))),
            b.statKey === 'ruleCount'
              ? el('select', {
                  class: 'select', style: { width: '150px' },
                  onchange: (e) => update({ ruleId: e.target.value }),
                }, ruleOptions.map((r) => el('option', { value: r.id, text: r.icon + ' ' + r.label, selected: r.id === b.ruleId ? 'selected' : null })))
              : null,
            el('input', {
              class: 'input', type: 'number', min: '0', style: { width: '90px' }, value: b.value,
              onchange: (e) => update({ value: Math.max(0, Number(e.target.value) || 0) }),
            }),
            el('span', { class: 'pill', text: count + ' 人已解鎖' }),
          ]),
        ]),
        el('button', { class: 'btn btn--danger btn--sm', text: '🗑️', title: '刪除這枚徽章', onclick: () => openDeleteBadge(b) }),
      ]),
    ]);
  }

  function badgeImageUploadButton(b, onUploaded) {
    const fileInput = el('input', {
      type: 'file', accept: 'image/*', class: 'hide',
      onchange: (e) => {
        const file = e.target.files[0];
        e.target.value = '';
        if (!file) return;
        const cfg = S.getGithubConfig();
        if (!cfg.owner || !cfg.repo || !cfg.token) {
          U.toast('請先設定 GitHub 帳號、Repo 與 Token', 'warn');
          openGithubSettings();
          return;
        }
        const ext = (file.name.split('.').pop() || 'png').toLowerCase().replace(/[^a-z0-9]/g, '') || 'png';
        const safeName = b.id.replace(/[^a-z0-9-]/gi, '');
        const targetPath = 'assets/img/badges/' + safeName + '.' + ext;
        U.toast('上傳中…');
        S.githubUploadImage(file, targetPath)
          .then((url) => { onUploaded(url); U.toast('已上傳並填入圖片！'); })
          .catch(uploadFailed);
      },
    });
    return el('span', {}, [
      fileInput,
      el('button', { class: 'btn btn--ghost btn--sm', text: '📤 上傳圖片', title: '上傳專屬圖片到 GitHub', onclick: () => fileInput.click() }),
    ]);
  }

  function openAddBadge() {
    const name = el('input', { class: 'input', placeholder: '徽章名稱' });
    const emoji = el('input', { class: 'input', value: '🏅', placeholder: '一個 emoji，例如 🏅' });
    const desc = el('input', { class: 'input', placeholder: '徽章說明（選填）' });
    U.modal({
      title: '新增徽章',
      body: el('div', { class: 'stack' }, [
        el('div', { class: 'field' }, [el('label', { class: 'field__label', text: '名稱' }), name]),
        el('div', { class: 'field' }, [el('label', { class: 'field__label', text: '圖示 Emoji' }), emoji]),
        el('div', { class: 'field' }, [el('label', { class: 'field__label', text: '說明' }), desc]),
        el('p', { class: 'card__sub', text: '新增後可以在清單裡設定解鎖條件，或上傳專屬圖片。' }),
      ]),
      actions: [
        { label: '取消' },
        {
          label: '新增', kind: 'primary',
          onClick: () => {
            const nm = name.value.trim();
            if (!nm) { U.toast('請輸入徽章名稱', 'warn'); return true; }
            const id = U.uid('badge');
            S.commit((d) => {
              d.badgeDefs = d.badgeDefs || [];
              d.badgeDefs.push({ id, name: nm, emoji: emoji.value.trim() || '🏅', img: '', desc: desc.value.trim(), statKey: 'totalPoints', ruleId: '', value: 1 });
            });
          },
        },
      ],
    });
  }

  function openDeleteBadge(b) {
    U.confirmDialog('刪除「' + b.name + '」徽章', '已經解鎖過這枚徽章的學生，紀錄會一併移除。此動作無法復原（可以到「資料與同步」用備份檔還原）。', '刪除').then((ok) => {
      if (!ok) return;
      S.commit((d) => {
        d.badgeDefs = (d.badgeDefs || []).filter((x) => x.id !== b.id);
        d.students.forEach((st) => { st.badges = (st.badges || []).filter((x) => x !== b.id); });
      });
      U.toast('已刪除「' + b.name + '」', 'warn');
    });
  }

  /* ================= 訊息管理 ================= */
  function pageMessages() {
    const s = S.get();
    const messages = s.messages || [];

    const titleInput = el('input', { class: 'input', placeholder: '標題，例如：表現優異獎勵' });
    const bodyInput = el('textarea', { class: 'textarea', placeholder: '訊息內容' });
    const iconInput = el('input', { class: 'input', value: '📣', style: { width: '80px', textAlign: 'center' }, placeholder: 'emoji' });
    const coinsInput = el('input', { class: 'input', type: 'number', min: '0', value: '0' });
    const pointsInput = el('input', { class: 'input', type: 'number', min: '0', value: '0' });

    const modeToggle = el('div', { class: 'seg-toggle' }, [
      el('button', { class: 'seg-toggle__btn' + (msgRecipientMode === 'all' ? ' is-active' : ''), text: '📢 全班', onclick: () => { msgRecipientMode = 'all'; render(); } }),
      el('button', { class: 'seg-toggle__btn' + (msgRecipientMode === 'specific' ? ' is-active' : ''), text: '🎯 指定對象', onclick: () => { msgRecipientMode = 'specific'; render(); } }),
    ]);

    let recipientPicker = null;
    if (msgRecipientMode === 'specific') {
      const seg = el('div', { class: 'seg-toggle' }, [
        el('button', { class: 'seg-toggle__btn' + (msgTab === 'students' ? ' is-active' : ''), text: '👥 學生', onclick: () => { msgTab = 'students'; render(); } }),
        el('button', { class: 'seg-toggle__btn' + (msgTab === 'groups' ? ' is-active' : ''), text: '🚩 小組', onclick: () => { msgTab = 'groups'; render(); } }),
      ]);
      const grid = msgTab === 'groups'
        ? el('div', { class: 'avatar-grid' }, s.groups.map((g) => {
            const ids = s.students.filter((x) => x.groupId === g.id).map((x) => x.id);
            const allOn = ids.length > 0 && ids.every((id) => msgSelected.has(id));
            return avatarCard(
              el('span', { class: 'avatar-card__emoji', text: g.emoji }),
              g.name, ids.length + ' 人', allOn, false,
              () => { ids.forEach((id) => (allOn ? msgSelected.delete(id) : msgSelected.add(id))); render(); }
            );
          }))
        : el('div', { class: 'avatar-grid' }, sortStudents(s.students, s).map((st) => {
            const on = msgSelected.has(st.id);
            return avatarCard(
              M.petFace(M.petById(st.petId), 34, M.levelFromXp(st.xp).level, st.petPathId),
              U.pad2(st.no) + ' ' + st.name, null, on, false,
              () => { on ? msgSelected.delete(st.id) : msgSelected.add(st.id); render(); }
            );
          }));
      recipientPicker = el('div', { class: 'stack', style: { marginTop: '10px' } }, [
        el('div', { class: 'row', style: { justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' } }, [
          seg,
          el('span', { class: 'pill pill--gold', text: '已選 ' + msgSelected.size + ' 位' }),
        ]),
        grid,
      ]);
    }

    return el('div', {}, [
      pageHead('💬 訊息管理', '發送公告或獎勵訊息給全班、小組或指定學生；附加的金幣、星光要學生自己在訊息中心按「領取」才會真的入帳。'),
      card('發送新訊息', null, [
        el('div', { class: 'field' }, [el('label', { class: 'field__label', text: '標題' }), titleInput]),
        el('div', { class: 'field' }, [el('label', { class: 'field__label', text: '內容' }), bodyInput]),
        el('div', { class: 'row', style: { gap: '10px', flexWrap: 'wrap' } }, [
          el('div', { class: 'field', style: { width: '90px' } }, [el('label', { class: 'field__label', text: '圖示' }), iconInput]),
          el('div', { class: 'field', style: { width: '150px' } }, [el('label', { class: 'field__label', text: '附加金幣（選填）' }), coinsInput]),
          el('div', { class: 'field', style: { width: '150px' } }, [el('label', { class: 'field__label', text: '附加星光／點數（選填）' }), pointsInput]),
        ]),
        el('div', { class: 'field', style: { marginTop: '4px' } }, [el('label', { class: 'field__label', text: '發送對象' }), modeToggle]),
        recipientPicker,
        el('button', {
          class: 'btn btn--primary', style: { width: '100%', marginTop: '14px' }, text: '📨 發送',
          onclick: () => {
            const title = titleInput.value.trim();
            const body = bodyInput.value.trim();
            if (!title && !body) return U.toast('請輸入標題或內容', 'warn');
            const ids = msgRecipientMode === 'all' ? [] : Array.from(msgSelected);
            if (msgRecipientMode === 'specific' && !ids.length) return U.toast('請選擇至少一位發送對象', 'warn');
            S.sendMessage(ids, title, body, iconInput.value.trim() || '📣', {
              coins: Number(coinsInput.value) || 0, points: Number(pointsInput.value) || 0,
            });
            U.toast('已發送！');
            msgSelected = new Set();
            render();
          },
        }),
      ]),
      card('已發送訊息', null, messages.length
        ? [el('div', { class: 'stack' }, messages.slice(0, 30).map(messageHistoryRow))]
        : [el('div', { class: 'empty', text: '還沒有發送過任何訊息。' })]),
    ]);
  }

  function messageHistoryRow(m) {
    const target = !m.studentIds.length ? '全班' : m.studentIds.length + ' 位指定對象';
    const readCount = (m.readBy || []).length;
    const hasReward = (m.rewardCoins || 0) > 0 || (m.rewardPoints || 0) > 0;
    const claimCount = (m.claimedBy || []).length;
    return el('div', { class: 'log-row' }, [
      el('span', { style: { fontSize: '20px' }, text: m.icon || '📣' }),
      el('div', { class: 'grow' }, [
        el('div', { style: { fontWeight: 700 }, text: m.title || '(無標題)' }),
        el('div', { class: 'log-row__meta', text: U.fmtDateTime(m.ts) + ' · ' + target + ' · 已讀 ' + readCount + (m.studentIds.length ? '/' + m.studentIds.length : '') }),
        hasReward
          ? el('div', {
              class: 'log-row__meta',
              text: '🎁 ' + [m.rewardCoins ? '🪙' + m.rewardCoins : '', m.rewardPoints ? '⭐' + m.rewardPoints : ''].filter(Boolean).join(' ') + '　已領取 ' + claimCount,
            })
          : null,
      ]),
      el('button', { class: 'btn btn--danger btn--sm', text: '🗑️', title: '刪除這則訊息', onclick: () => openDeleteMessage(m) }),
    ]);
  }

  function openDeleteMessage(m) {
    U.confirmDialog('刪除這則訊息', '刪除後學生就看不到這則訊息了（已經領過的獎勵不會收回）。', '刪除').then((ok) => {
      if (!ok) return;
      S.commit((d) => { d.messages = (d.messages || []).filter((x) => x.id !== m.id); });
      U.toast('已刪除', 'warn');
    });
  }

  function openAddPet() {
    const name = el('input', { class: 'input', placeholder: '寵物名稱，例如：柴語錄' });
    const emoji = el('input', { class: 'input', value: '🐾', placeholder: '一個 emoji，例如 🐕' });
    const trait = el('input', { class: 'input', placeholder: '特質（選填），例如：勇氣系' });
    const desc = el('input', { class: 'input', placeholder: '簡介（選填）' });
    U.modal({
      title: '新增寵物',
      body: el('div', { class: 'stack' }, [
        el('div', { class: 'field' }, [el('label', { class: 'field__label', text: '名稱' }), name]),
        el('div', { class: 'field' }, [el('label', { class: 'field__label', text: '圖示 Emoji' }), emoji]),
        el('div', { class: 'field' }, [el('label', { class: 'field__label', text: '特質' }), trait]),
        el('div', { class: 'field' }, [el('label', { class: 'field__label', text: '簡介' }), desc]),
        el('p', { class: 'card__sub', text: '新增後可以到「管理圖片」設定 10 個等級的專屬造型圖，或先用 emoji 佔位。' }),
      ]),
      actions: [
        { label: '取消' },
        {
          label: '新增', kind: 'primary',
          onClick: () => {
            const nm = name.value.trim();
            if (!nm) { U.toast('請輸入寵物名稱', 'warn'); return true; }
            const id = U.uid('pet');
            const nextNo = Math.max(0, ...M.allPets().map((p) => p.no || 0)) + 1;
            S.commit((d) => {
              d.customPets = d.customPets || [];
              d.customPets.push({ id, no: nextNo, name: nm, emoji: emoji.value.trim() || '🐾', img: '', trait: trait.value.trim(), desc: desc.value.trim() });
              d.petImages = d.petImages || {};
              d.petImages[id] = new Array(((d.petStageLevelsByRarity || {}).common || []).length).fill('');
            });
            U.toast('已新增「' + nm + '」');
          },
        },
      ],
    });
  }

  function openDeletePet(pet) {
    if (M.allPets().length <= 1) return U.toast('至少要保留一種寵物', 'warn');
    const isBuiltin = M.PETS.some((bp) => bp.id === pet.id);
    const affected = S.get().students.filter((x) => x.petId === pet.id).length;
    const msg = (affected ? '目前有 ' + affected + ' 位學生選了這隻寵物，刪除後會自動換成另一隻寵物。' : '')
      + '此動作無法復原（可以到「資料與同步」用備份檔還原）。';
    U.confirmDialog('刪除「' + pet.name + '」', msg, '刪除').then((ok) => {
      if (!ok) return;
      S.commit((d) => {
        if (isBuiltin) {
          d.deletedPetIds = d.deletedPetIds || [];
          if (d.deletedPetIds.indexOf(pet.id) < 0) d.deletedPetIds.push(pet.id);
        } else {
          d.customPets = (d.customPets || []).filter((x) => x.id !== pet.id);
        }
        const fallback = (M.allPets().find((p) => p.id !== pet.id) || {}).id;
        d.students.forEach((x) => {
          if (fallback && x.petId === pet.id) x.petId = fallback;
          if (x.pets && x.pets.length) x.pets = x.pets.filter((p) => p.petId !== pet.id);
          if (x.displayPetKey && x.displayPetKey !== 'main' && !(x.pets || []).some((p) => p.id === x.displayPetKey)) x.displayPetKey = 'main';
        });
      });
      U.toast('已刪除「' + pet.name + '」', 'warn');
    });
  }

  /* 造型九宮格的一格：大圖＋左上角的階段名稱。換圖按鈕只在按了「編輯」之後出現。 */
  function petImageCell(pet, t, idx, images, save, paint, shared) {
    const img = images[idx] || '';
    const urlInput = el('input', {
      class: 'input pet-cell__url hide', value: img, placeholder: 'https://… 或 assets/img/pets/xxx.png',
      onchange: (e) => { images[idx] = e.target.value.trim(); save(); paint(); },
    });
    return el('figure', { class: 'pet-cell', 'data-stage': String(idx + 1) }, [
      img
        ? el('img', { class: 'pet-cell__img', src: img, alt: pet.name + ' V' + (idx + 1) })
        : el('div', { class: 'pet-cell__img pet-cell__img--empty' }, [el('span', { text: pet.emoji }), el('small', { text: '還沒有圖片' })]),
      el('figcaption', { class: 'pet-cell__label' }, [
        el('b', { text: 'V' + (idx + 1) }),
        el('span', { text: t.name || '' }),
        el('small', { text: 'Lv.' + t.minLevel + (shared ? '・共用' : '') }),
      ]),
      el('div', { class: 'pet-cell__actions' }, [
        uploadButton(pet, t, idx, images, save, paint),
        pickButton(idx, images, save, paint),
        el('button', { class: 'btn btn--ghost btn--sm', text: '🔗 網址', title: '直接貼上或查看圖片網址', onclick: () => { urlInput.classList.toggle('hide'); } }),
      ]),
      urlInput,
    ]);
  }

  function openPetImageManager(pet) {
    const levels = M.stageLevelsForPet(pet) || [];
    const branchIdx = M.PATH_BRANCH_STAGE_INDEX; // V4 開始分路線
    let images = ((S.get().petImages || {})[pet.id] || []).slice();
    while (images.length < levels.length) images.push('');

    function saveShared() {
      S.commit((d) => { d.petImages = d.petImages || {}; d.petImages[pet.id] = images.slice(); });
    }

    const paths = M.allowedPathsForPet(pet);
    let activePathId = (paths[0] || {}).id;
    const pathImagesMap = {};
    paths.forEach((p) => {
      const arr = (((S.get().petPathImages || {})[pet.id] || {})[p.id] || []).slice();
      while (arr.length < levels.length) arr.push('');
      pathImagesMap[p.id] = arr;
    });

    const gridEl = el('div', { class: 'pet-grid' });
    const pathTabsEl = el('div', { class: 'tag-toggle' });
    const pathNameEl = el('div', {});

    function paintPathNameField() {
      pathNameEl.innerHTML = '';
      const pathId = activePathId;
      const globalName = (paths.find((p) => p.id === pathId) || {}).name || pathId;
      const customNow = ((S.get().petPathNames || {})[pet.id] || {})[pathId] || '';
      const cap = (((S.get().pathCapacity || {})[pet.id] || {})[pathId]) || 0;
      const claimed = S.petPathClaimedCount(pet.id, pathId);
      pathNameEl.appendChild(el('div', { class: 'row', style: { gap: '14px', flexWrap: 'wrap', alignItems: 'flex-end' } }, [
        el('div', { class: 'field grow', style: { maxWidth: '460px' } }, [
          el('label', { class: 'field__label', text: '「' + pet.name + '」在這條路線的專屬名稱（留空就沿用班級預設）' }),
          el('input', {
            class: 'input', value: customNow, placeholder: '預設：' + globalName,
            onchange: (e) => {
              S.renamePetPath(pet.id, pathId, e.target.value.trim());
              paintPathTabs();
              paintPathNameField();
            },
          }),
        ]),
        el('div', { class: 'field', style: { width: '300px' } }, [
          el('label', { class: 'field__label', text: '班級限定名額（0＝不限，目前 ' + claimed + ' 人持有）' }),
          el('input', {
            class: 'input', type: 'number', min: '0', value: String(cap),
            onchange: (e) => {
              const n = Math.max(0, Math.round(Number(e.target.value) || 0));
              S.commit((d) => {
                d.pathCapacity = d.pathCapacity || {};
                d.pathCapacity[pet.id] = d.pathCapacity[pet.id] || {};
                d.pathCapacity[pet.id][pathId] = n;
              }, { silent: true });
              paintPathNameField();
            },
          }),
        ]),
      ]));
    }

    function paintPathTabs() {
      pathTabsEl.innerHTML = '';
      paths.forEach((p) => {
        pathTabsEl.appendChild(el('button', {
          class: p.id === activePathId ? 'is-on' : '',
          text: M.petPathName(pet, p.id),
          onclick: () => { activePathId = p.id; paintPathTabs(); paintPathNameField(); paintGrid(); },
        }));
      });
    }

    /* 整個成長系列排在同一個九宮格：V1–V3 是共用造型，V4 起顯示目前選到的路線。 */
    function paintGrid() {
      gridEl.innerHTML = '';
      const pathId = activePathId; // 鎖定這次畫面對應的路線，避免上傳圖片途中切分頁造成寫錯路線
      const arr = pathImagesMap[pathId];
      function savePath() {
        S.commit((d) => {
          d.petPathImages = d.petPathImages || {};
          d.petPathImages[pet.id] = d.petPathImages[pet.id] || {};
          d.petPathImages[pet.id][pathId] = arr.slice();
        });
      }
      levels.forEach((t, idx) => {
        if (idx < branchIdx) gridEl.appendChild(petImageCell(pet, t, idx, images, saveShared, paintGrid, true));
        else if (arr) gridEl.appendChild(petImageCell(pet, t, idx, arr, savePath, paintGrid, false));
      });
    }

    paintPathTabs();
    paintPathNameField();
    paintGrid();

    const editBtn = el('button', {
      class: 'btn btn--ghost btn--sm pet-grid-editor__edit', text: '✏️ 編輯圖片與名稱',
      onclick: () => {
        const on = editor.classList.toggle('is-editing');
        editBtn.textContent = on ? '✔️ 結束編輯' : '✏️ 編輯圖片與名稱';
      },
    });
    const editor = el('div', { class: 'stack pet-grid-editor' }, [
      el('div', { class: 'pet-grid-editor__bar' }, [
        pathTabsEl,
        el('div', { class: 'row', style: { gap: '6px' } }, [
          el('button', { class: 'btn btn--ghost btn--sm pet-grid-editor__only', text: '⚙️ GitHub 上傳設定', onclick: () => openGithubSettings() }),
          editBtn,
        ]),
      ]),
      paths.length ? el('div', { class: 'pet-grid-editor__only' }, [pathNameEl]) : null,
      levels.length ? gridEl : el('div', { class: 'empty', style: { padding: '10px 0' }, text: '還沒有設定任何等級門檻，請先到上面「寵物等級門檻」新增。' }),
      el('div', { class: 'pet-grid-editor__only' }, [
        el('p', { class: 'card__sub', style: { margin: 0 }, text: '等級門檻是依「' + (((S.get().petRarities || []).find((r) => r.id === (pet.rarity || 'common')) || {}).name || pet.rarity || '普通') + '」這個稀有度分級共用的，要調整請到上面「寵物等級門檻」；這裡只設定這隻寵物在各階段要換上的圖片。' }),
      ]),
    ]);

    U.modal({ title: '「' + pet.name + '」的成長圖鑑', wide: true, body: editor });
  }

  function uploadButton(pet, stageLevel, idx, images, save, paint) {
    const fileInput = el('input', {
      type: 'file', accept: 'image/*', class: 'hide',
      onchange: (e) => {
        const file = e.target.files[0];
        e.target.value = '';
        if (!file) return;
        const cfg = S.getGithubConfig();
        if (!cfg.owner || !cfg.repo || !cfg.token) {
          U.toast('請先設定 GitHub 帳號、Repo 與 Token', 'warn');
          openGithubSettings();
          return;
        }
        const ext = (file.name.split('.').pop() || 'png').toLowerCase().replace(/[^a-z0-9]/g, '') || 'png';
        const safeName = (pet.id + '-lv' + (stageLevel.minLevel || 1)).replace(/[^a-z0-9-]/gi, '');
        const targetPath = (cfg.path || 'assets/img/pets').replace(/\/$/, '') + '/' + pet.id + '/' + safeName + '.' + ext;
        U.toast('上傳中…');
        S.githubUploadImage(file, targetPath)
          .then((url) => { images[idx] = url; save(); paint(); U.toast('已上傳並填入網址！'); })
          .catch(uploadFailed);
      },
    });
    return el('span', {}, [
      fileInput,
      el('button', { class: 'btn btn--ghost btn--sm', text: '📤 上傳', title: '上傳新圖片到 GitHub', onclick: () => fileInput.click() }),
    ]);
  }

  function pickButton(idx, images, save, paint) {
    return el('button', {
      class: 'btn btn--ghost btn--sm', text: '📂 選擇', title: '從 GitHub Repo 裡選一張已經有的圖片',
      onclick: () => openGithubPicker((url) => { images[idx] = url; save(); paint(); }),
    });
  }

  /* GitHub 回「Bad credentials」＝Token 過期、被刪掉或貼錯，換成看得懂的說明。 */
  const isBadToken = (err) => /bad credentials/i.test(err.message);
  const BAD_TOKEN_MSG = 'GitHub Token 已經失效（過期、被刪掉或沒貼完整）。請重新產生一組，貼到「GitHub 上傳設定」。';

  function uploadFailed(err) {
    if (!isBadToken(err)) return U.toast('上傳失敗：' + err.message, 'error');
    U.toast(BAD_TOKEN_MSG, 'error');
    openGithubSettings();
  }

  function openGithubPicker(onSelect) {
    const cfg = S.getGithubConfig();
    if (!cfg.owner || !cfg.repo || !cfg.token) {
      U.toast('請先設定 GitHub 帳號、Repo 與 Token', 'warn');
      return openGithubSettings();
    }
    let currentPath = (cfg.path || '').replace(/^\/+|\/+$/g, '');
    let triedRootFallback = false;
    const pathLabel = el('b', { text: '/' + currentPath });
    const gridEl = el('div', {});

    function load() {
      gridEl.innerHTML = '';
      gridEl.appendChild(el('div', { class: 'empty', style: { padding: '14px' }, text: '載入中…' }));
      S.githubListFiles(currentPath).then((items) => {
        pathLabel.textContent = '/' + currentPath;
        const dirs = items.filter((i) => i.type === 'dir');
        const files = items.filter((i) => i.type === 'file' && /\.(png|jpe?g|gif|webp|svg)$/i.test(i.name));
        gridEl.innerHTML = '';
        if (!dirs.length && !files.length) {
          gridEl.appendChild(el('div', { class: 'empty', style: { padding: '14px' }, text: '這個資料夾是空的，或沒有圖片檔案。' }));
        }
        gridEl.appendChild(el('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(96px,1fr))', gap: '10px' } },
          dirs.map((d) => el('button', { class: 'rule-btn', onclick: () => { currentPath = d.path; load(); } }, [
            el('div', { style: { fontSize: '30px' }, text: '📁' }),
            el('div', { class: 'rule-btn__label truncate', title: d.name, text: d.name }),
          ])).concat(files.map((f) => el('button', {
            class: 'rule-btn', title: f.name,
            onclick: () => { onSelect(f.download_url); handle.close(); },
          }, [
            el('img', { src: f.download_url, style: { width: '100%', aspectRatio: '1', objectFit: 'cover', borderRadius: '10px' } }),
            el('div', { class: 'rule-btn__label truncate', style: { fontSize: '11px' }, text: f.name }),
          ])))
        ));
      }).catch((err) => {
        if (isBadToken(err)) {
          gridEl.innerHTML = '';
          gridEl.appendChild(el('div', { class: 'empty', style: { padding: '14px' } }, [
            el('p', { text: BAD_TOKEN_MSG }),
            el('button', { class: 'btn btn--primary', style: { marginTop: '10px' }, text: '⚙️ 重新設定 Token', onclick: () => { handle.close(); openGithubSettings(); } }),
          ]));
          return;
        }
        // 設定的路徑如果還沒建立（例如尚未上傳任何圖片到那個資料夾），第一次自動退回 Repo 最上層，而不是直接卡在錯誤畫面
        if (!triedRootFallback && currentPath) {
          triedRootFallback = true;
          currentPath = '';
          U.toast('找不到「' + (cfg.path || '') + '」，改從 Repo 最上層瀏覽', 'warn');
          load();
          return;
        }
        gridEl.innerHTML = '';
        gridEl.appendChild(el('div', { class: 'empty', style: { padding: '14px' }, text: '讀取失敗：' + err.message }));
      });
    }

    const handle = U.modal({
      title: '從 GitHub 選擇圖片',
      wide: true,
      body: el('div', { class: 'stack' }, [
        el('div', { class: 'row', style: { gap: '10px' } }, [
          el('button', {
            class: 'btn btn--ghost btn--sm', text: '⬆ 上一層',
            onclick: () => { if (!currentPath) return; currentPath = currentPath.split('/').slice(0, -1).join('/'); load(); },
          }),
          pathLabel,
        ]),
        gridEl,
      ]),
    });
    load();
  }

  function openGithubSettings() {
    const cfg = S.getGithubConfig();
    const owner = el('input', { class: 'input', value: cfg.owner || '', placeholder: '你的 GitHub 帳號（例如：asin0410）' });
    const repo = el('input', { class: 'input', value: cfg.repo || 'pets-score', placeholder: 'Repo 名稱' });
    const branch = el('input', { class: 'input', value: cfg.branch || 'main', placeholder: '分支，預設 main' });
    const path = el('input', { class: 'input', value: cfg.path || 'assets/img/pets', placeholder: '圖片要放的資料夾' });
    const token = el('input', { class: 'input', type: 'password', value: cfg.token || '', placeholder: 'GitHub Personal Access Token' });
    U.modal({
      title: 'GitHub 上傳設定',
      wide: true,
      body: el('div', { class: 'stack' }, [
        el('div', { class: 'row', style: { gap: '10px' } }, [
          el('div', { class: 'field grow' }, [el('label', { class: 'field__label', text: 'GitHub 帳號' }), owner]),
          el('div', { class: 'field grow' }, [el('label', { class: 'field__label', text: 'Repo 名稱' }), repo]),
        ]),
        el('div', { class: 'row', style: { gap: '10px' } }, [
          el('div', { class: 'field grow' }, [el('label', { class: 'field__label', text: '分支' }), branch]),
          el('div', { class: 'field grow' }, [el('label', { class: 'field__label', text: '圖片資料夾路徑' }), path]),
        ]),
        el('div', { class: 'field' }, [el('label', { class: 'field__label', text: 'Personal Access Token' }), token]),
        el('div', { class: 'card card--flat', style: { background: 'var(--bg-soft)' } }, [
          el('b', { text: '怎麼拿 Token？' }),
          el('ol', { class: 'muted', style: { fontSize: '13.5px', lineHeight: '1.9', paddingLeft: '20px', margin: '8px 0 0' } }, [
            el('li', { text: 'GitHub 右上角頭像 → Settings → Developer settings → Fine-grained tokens → Generate new token。' }),
            el('li', { text: 'Repository access 選「Only select repositories」，勾選這個 Repo（例如 pets-score）。' }),
            el('li', { text: 'Permissions 裡把「Contents」設成「Read and write」。' }),
            el('li', { text: '產生後複製那串 Token（只會顯示這一次），貼到上面欄位。' }),
          ]),
          el('p', { class: 'card__sub', style: { marginTop: '6px' }, text: 'Token 只會存在這台電腦的瀏覽器裡，不會出現在班級資料、雲端同步或匯出的備份檔中；換電腦要重新輸入一次。' }),
        ]),
      ]),
      actions: [
        { label: '取消' },
        {
          label: '儲存', kind: 'primary',
          onClick: () => {
            S.saveGithubConfig({
              owner: owner.value.trim(), repo: repo.value.trim(),
              branch: branch.value.trim() || 'main', path: path.value.trim() || 'assets/img/pets',
              token: token.value.trim(),
            });
            U.toast('已儲存 GitHub 設定（僅存在這台電腦）');
          },
        },
      ],
    });
  }

  /* ================= 星野主線 ================= */
  function pageStoryline() {
    const s = S.get();
    const story = s.storyline;
    const stars = S.storylineStars(s);
    const idx = S.storylineCurrentIndex(s);

    const activateDate = el('input', { class: 'input', type: 'date', value: U.todayKey() });
    const overviewCard = sectionCard('overview', '總覽', story.active ? '故事已啟用，正依目前的加分紀錄計算本篇章星光。' : '啟用後，篇章星光會從你選擇的日期開始重新計算，不影響班級既有的總星星。', [
      story.active
        ? el('div', {}, [
            el('div', { class: 'kpi-grid' }, [
              kpi('📅', '啟用日', U.fmtDate(story.activatedAt)),
              kpi('✨', '本篇章星光', stars.toLocaleString()),
              kpi('📈', '本週新增星光', S.storylineWeeklyGain(s)),
              kpi('🏁', '目前關卡', idx >= story.chapters.length ? '已全部完結' : ('第 ' + (idx + 1) + ' 關')),
            ]),
            el('button', {
              class: 'btn btn--ghost btn--sm', text: '📅 重新設定啟用日', style: { marginTop: '12px' },
              onclick: () => openResetActivationDate(story),
            }),
          ])
        : el('div', { class: 'row', style: { gap: '10px', alignItems: 'flex-end', flexWrap: 'wrap' } }, [
            el('div', { class: 'field', style: { width: '200px' } }, [
              el('label', { class: 'field__label', text: '啟用日（篇章星光從這天開始算）' }),
              activateDate,
            ]),
            el('button', {
              class: 'btn btn--green', text: '🌟 啟用星野主線', onclick: () => {
                const ts = activateDate.value ? new Date(activateDate.value + 'T00:00:00').getTime() : Date.now();
                U.confirmDialog('啟用星野主線', '啟用後，「' + U.fmtDate(ts) + '」之後產生的正數加分才會計入本篇章星光；班級既有的總星星不會被改動。', '啟用').then((ok) => {
                  if (!ok) return;
                  S.activateStoryline(ts);
                  U.toast('已啟用星野主線！');
                  render();
                });
              },
            }),
          ]),
    ]);

    const chaptersCard = sectionCard('chapters', '五關設定與任務確認', '門檻採本篇章累積星光，過關後不歸零；修改門檻或文字不會清除既有進度。', [
      el('div', { class: 'stack', style: { gap: '14px' } }, story.chapters.map((c, i) => chapterEditor(c, i, s))),
    ]);

    const clearedChapters = story.chapters.filter((c) => c.cleared);
    const historyCard = sectionCard('history', '通關與獎勵紀錄', null, [
      clearedChapters.length
        ? el('div', {}, clearedChapters.map((c) => el('div', { class: 'log-row' }, [
            c.lighthouseImg
              ? el('img', { src: c.lighthouseImg, alt: c.name, style: { width: '28px', height: '28px', objectFit: 'contain' } })
              : el('span', { style: { fontSize: '20px' }, text: c.rewardEmoji || '🏆' }),
            el('div', { class: 'grow' }, [
              el('div', { style: { fontWeight: 700 }, text: '第 ' + c.order + ' 關・' + c.name },),
              el('div', { class: 'log-row__meta', text: '通關時間：' + U.fmtDate(c.clearedAt) + '　·　獎勵：' + c.rewardTitle + (c.rewardGranted ? '（已發放）' : '') }),
            ]),
            el('button', {
              class: 'btn btn--danger btn--sm', text: '撤銷通關',
              onclick: () => U.confirmDialog(
                '撤銷「' + c.name + '」的通關',
                '這會收回這一關的通關與獎勵標記，共同任務也會恢復成「尚未完成」，學生前台會立刻恢復未過關的畫面。請確認這是你要的結果。',
                '撤銷通關'
              ).then((ok) => { if (!ok) return; S.revertChapterClear(c.id); U.toast('已撤銷「' + c.name + '」的通關', 'warn'); render(); }),
            }),
          ])))
        : el('div', { class: 'empty', text: '目前還沒有任何關卡通關。' }),
    ]);

    return el('div', {}, [
      pageHead('星野主線', '《星野守護隊：動物夥伴的遠征》——把日常加分變成全班一起闖關的冒險故事。',
        sectionJumpBar([
          { id: 'overview', label: '📊 總覽' },
          { id: 'chapters', label: '🗺️ 五關設定' },
          { id: 'history', label: '🏆 通關紀錄' },
        ])),
      el('div', { class: 'stack', style: { gap: '18px' } }, [overviewCard, chaptersCard, historyCard]),
    ]);
  }

  /* 重新設定啟用日：改的是「本篇章星光」重新計算的起算點，不是重新啟用一次全新的故事──
     已經通關的關卡不會被撤銷，但還沒通關的關卡，星光會立刻依新日期重新算一次，可能因此暴增或減少。 */
  function openResetActivationDate(story) {
    const dateInput = el('input', { class: 'input', type: 'date', value: U.todayKey(story.activatedAt) });
    U.modal({
      title: '重新設定啟用日',
      body: el('div', { class: 'stack' }, [
        el('p', { class: 'modal__text', text: '目前啟用日是 ' + U.fmtDate(story.activatedAt) + '。改成新日期後，本篇章星光會立刻依「新日期之後的加分紀錄」重新計算，可能會變多或變少。' }),
        el('p', { class: 'card__sub', text: '已經通關的關卡不會被撤銷；還沒通關的關卡，星光達標與否會馬上套用新的計算結果。' }),
        el('div', { class: 'field' }, [
          el('label', { class: 'field__label', text: '新的啟用日' }),
          dateInput,
        ]),
      ]),
      actions: [
        { label: '取消' },
        {
          label: '更新啟用日', kind: 'primary',
          onClick: () => {
            if (!dateInput.value) { U.toast('請選擇日期', 'warn'); return true; }
            const ts = new Date(dateInput.value + 'T00:00:00').getTime();
            S.activateStoryline(ts);
            U.toast('已更新啟用日為 ' + U.fmtDate(ts));
            render();
          },
        },
      ],
    });
  }

  function chapterStatus(c, idx, curIdx) {
    if (c.cleared || idx < curIdx) return { text: '✅ 已通關', cls: '' };
    if (idx > curIdx) return { text: '🔒 尚未解鎖', cls: 'pill--gray' };
    return { text: '🚀 進行中', cls: 'pill--gold' };
  }

  function chapterEditor(c, idx, s) {
    const curIdx = S.storylineCurrentIndex(s);
    const stars = S.storylineStars(s);
    const actionProgress = S.storylineChapterActionProgress(s, c.id);
    const status = chapterStatus(c, idx, curIdx);
    const upd = (patch) => S.updateChapterConfig(c.id, patch);
    const isCurrent = idx === curIdx && !c.cleared;

    const noteInput = el('input', {
      class: 'input grow', value: c.taskNote || '', placeholder: '備註（選填，例如完成方式或日期細節）',
      onchange: (e) => S.setChapterTaskDone(c.id, c.taskDone, e.target.value.trim()),
    });

    return el('div', { class: 'card card--flat chapter-block' + (c.cleared ? ' is-cleared' : '') }, [
      el('div', { class: 'row row--between', style: { flexWrap: 'wrap', gap: '10px', marginBottom: '12px' } }, [
        el('div', { class: 'row', style: { gap: '10px', alignItems: 'center' } }, [
          c.lighthouseImg
            ? el('img', { src: c.lighthouseImg, alt: c.name, style: { width: '30px', height: '30px', objectFit: 'contain' } })
            : el('span', { style: { fontSize: '22px' }, text: c.cleared ? (c.rewardEmoji || '🗼') : '🗼' }),
          el('b', { style: { fontSize: '16px' }, text: '第 ' + c.order + ' 關・' + c.name }),
        ]),
        el('span', { class: 'pill ' + status.cls, text: status.text }),
      ]),
      el('div', { class: 'row', style: { gap: '10px', flexWrap: 'wrap' } }, [
        el('div', { class: 'field', style: { width: '160px' } }, [
          el('label', { class: 'field__label', text: '關卡名稱' }),
          el('input', { class: 'input', value: c.name, onchange: (e) => upd({ name: e.target.value }) }),
        ]),
        el('div', { class: 'field', style: { width: '110px' } }, [
          el('label', { class: 'field__label', text: '建議週次' }),
          el('input', { class: 'input', type: 'number', value: c.week, onchange: (e) => upd({ week: e.target.value }) }),
        ]),
        el('div', { class: 'field', style: { width: '140px' } }, [
          el('label', { class: 'field__label', text: '累積星光門檻' }),
          el('input', { class: 'input', type: 'number', value: c.threshold, onchange: (e) => upd({ threshold: e.target.value }) }),
        ]),
        el('div', { class: 'field', style: { width: '64px' } }, [
          el('label', { class: 'field__label', text: '獎勵圖示' }),
          el('input', { class: 'input rule-edit__icon', value: c.rewardEmoji || '', onchange: (e) => upd({ rewardEmoji: e.target.value }) }),
        ]),
        el('div', { class: 'field grow', style: { minWidth: '200px' } }, [
          el('label', { class: 'field__label', text: '通關獎勵說明' }),
          el('input', { class: 'input', value: c.rewardTitle, onchange: (e) => upd({ rewardTitle: e.target.value }) }),
        ]),
      ]),
      el('div', { class: 'field', style: { marginTop: '10px' } }, [
        el('label', { class: 'field__label', text: '額外共同任務' }),
        el('input', { class: 'input', value: c.taskTitle, onchange: (e) => upd({ taskTitle: e.target.value }) }),
      ]),
      el('div', { class: 'field', style: { marginTop: '10px' } }, [
        el('label', { class: 'field__label', text: '對應的守護行動規則（用來統計行動次數與參與人數，可複選）' }),
        el('div', { class: 'tag-toggle' }, ['warmth', 'initiative', 'courage', 'revise'].map((rid) => {
          const r = s.rules.find((x) => x.id === rid);
          const active = (c.actionRuleIds || []).indexOf(rid) >= 0;
          return el('button', {
            class: active ? 'is-on' : '',
            text: r ? r.icon + ' ' + r.label : rid,
            onclick: () => {
              const cur = c.actionRuleIds || [];
              upd({ actionRuleIds: active ? cur.filter((x) => x !== rid) : cur.concat([rid]) });
            },
          });
        })),
      ]),
      el('div', { class: 'row', style: { gap: '10px', flexWrap: 'wrap', marginTop: '10px' } }, [
        el('div', { class: 'field', style: { width: '160px' } }, [
          el('label', { class: 'field__label', text: '行動次數目標（0＝不追蹤）' }),
          el('input', { class: 'input', type: 'number', value: c.actionTarget || 0, onchange: (e) => upd({ actionTarget: e.target.value }) }),
        ]),
        el('div', { class: 'field', style: { width: '160px' } }, [
          el('label', { class: 'field__label', text: '參與人數目標（0＝不追蹤）' }),
          el('input', { class: 'input', type: 'number', value: c.participantTarget || 0, onchange: (e) => upd({ participantTarget: e.target.value }) }),
        ]),
      ]),
      el('div', { class: 'row', style: { gap: '10px', flexWrap: 'wrap', marginTop: '10px' } }, [
        el('div', { class: 'field grow', style: { minWidth: '220px' } }, [
          el('label', { class: 'field__label', text: '開場劇情' }),
          el('textarea', { class: 'textarea', style: { minHeight: '56px' }, onchange: (e) => upd({ intro: e.target.value }) }, [c.intro]),
        ]),
        el('div', { class: 'field grow', style: { minWidth: '220px' } }, [
          el('label', { class: 'field__label', text: '過關劇情' }),
          el('textarea', { class: 'textarea', style: { minHeight: '56px' }, onchange: (e) => upd({ clearStory: e.target.value }) }, [c.clearStory]),
        ]),
      ]),
      el('div', { class: 'row row--between', style: { flexWrap: 'wrap', gap: '10px', marginTop: '12px', paddingTop: '12px', borderTop: '1px dashed var(--line)' } }, [
        el('div', {}, [
          el('div', { style: { fontSize: '13px', color: 'var(--ink-mute)' }, text: '星光進度：' + stars.toLocaleString() + ' / ' + Number(c.threshold).toLocaleString() + (stars >= c.threshold ? '（已達標）' : '') }),
          (c.actionTarget > 0 || c.participantTarget > 0) ? el('div', { style: { fontSize: '13px', color: 'var(--ink-mute)', marginTop: '3px' }, text:
            [
              c.actionTarget > 0 ? '行動次數 ' + actionProgress.count + ' / ' + c.actionTarget + (actionProgress.count >= c.actionTarget ? '（已達標）' : '') : '',
              c.participantTarget > 0 ? '參與人數 ' + actionProgress.participants + ' / ' + c.participantTarget + (actionProgress.participants >= c.participantTarget ? '（已達標）' : '') : '',
            ].filter(Boolean).join('　') }) : null,
          (c.actionRuleIds || []).length && idx <= curIdx
            ? el('button', { class: 'btn btn--ghost btn--sm', style: { marginTop: '6px' }, text: '👥 全班參與狀況', onclick: () => openChapterParticipants(c) })
            : null,
        ]),
        c.cleared
          ? el('div', { class: 'stack', style: { gap: '6px', alignItems: 'flex-end' } }, [
              c.pathGifted
                ? el('span', { class: 'pill', text: '🌟 已發放身分路線獎勵' })
                : el('button', {
                    class: 'btn btn--primary btn--sm', text: '🌟 發放身分路線獎勵',
                    onclick: () => {
                      const r = S.grantChapterPathReward(c.id);
                      if (!r.ok) return U.toast(r.msg, 'warn');
                      U.toast(r.grantedCount ? '已發放給 ' + r.grantedCount + ' 位同學！' : '這一關參與的同學都已經解鎖過所有路線了', 'ok');
                      render();
                    },
                  }),
              el('button', {
                class: 'btn btn--danger btn--sm', text: '撤銷通關',
                onclick: () => U.confirmDialog('撤銷「' + c.name + '」的通關', '這會收回通關與獎勵標記，共同任務也會恢復成「尚未完成」。' + (c.pathGifted ? '（已經發放過的身分路線獎勵不會收回）' : ''), '撤銷通關')
                  .then((ok) => { if (!ok) return; S.revertChapterClear(c.id); U.toast('已撤銷通關', 'warn'); render(); }),
              }),
            ])
          : el('label', { class: 'row', style: { gap: '8px', cursor: 'pointer' } }, [
              el('input', {
                class: 'checkbox', type: 'checkbox', checked: c.taskDone ? 'checked' : null,
                onchange: (e) => { S.setChapterTaskDone(c.id, e.target.checked, noteInput.value.trim()); render(); },
              }),
              el('span', { style: { fontSize: '13.5px' }, text: '共同任務已完成' + (c.taskDone && c.taskDoneAt ? '（' + U.fmtDate(c.taskDoneAt) + '）' : '') }),
              noteInput,
            ]),
      ]),
      !c.cleared && isCurrent && stars >= c.threshold && !c.taskDone
        ? el('p', { class: 'card__sub', style: { marginTop: '8px', color: 'var(--gold)' }, text: '⭐ 星光已集滿，只差確認共同任務就能通關！' })
        : null,
    ]);
  }

  /* 全班參與狀況：座號頭像打勾表示這一關已經有對應的守護行動紀錄；點頭像直接用目前選的規則幫他加分 */
  function openChapterParticipants(c) {
    const s = S.get();
    const ruleIds = c.actionRuleIds || [];
    if (!ruleIds.length) return U.toast('這一關還沒設定對應的守護行動規則', 'warn');
    let activeRuleId = ruleIds[0];
    const grid = el('div', { class: 'avatar-grid' });
    const ruleTabs = el('div', { class: 'tag-toggle' });
    const activeLabel = el('p', { class: 'card__sub' });

    function paintRuleTabs() {
      ruleTabs.innerHTML = '';
      ruleIds.forEach((rid) => {
        const r = S.rule(rid);
        ruleTabs.appendChild(el('button', {
          class: rid === activeRuleId ? 'is-on' : '',
          text: r ? r.icon + ' ' + r.label : rid,
          onclick: () => { activeRuleId = rid; paintRuleTabs(); },
        }));
      });
      const active = S.rule(activeRuleId);
      U.setIconText(activeLabel, '目前用來加分的規則：' + (active ? active.icon + ' ' + active.label + '（+' + active.points + ' 點）' : activeRuleId));
    }

    function paint() {
      const stats = S.storylineChapterParticipantStats(S.get(), c.id);
      grid.innerHTML = '';
      sortStudents(s.students, s).forEach((st) => {
        const stat = stats[st.id];
        const has = !!stat;
        grid.appendChild(el('button', {
          class: 'avatar-card' + (has ? ' is-on' : ''),
          title: has ? '這一關已累積 ' + stat.count + ' 次、+' + stat.points + ' 點；點一下可以再加一次' : '點一下用「' + (S.rule(activeRuleId) || {}).label + '」幫他加分',
          onclick: () => {
            const rule = S.rule(activeRuleId);
            if (!rule) return;
            applyRule([st.id], rule);
            paint();
          },
        }, [
          el('div', { class: 'avatar-card__face' }, [
            M.petFace(M.petById(st.petId), 40, M.levelFromXp(st.xp).level, st.petPathId),
            has ? el('span', { class: 'avatar-card__check', text: '✓' }) : null,
          ]),
          el('div', { class: 'avatar-card__label', text: U.pad2(st.no) + ' ' + st.name }),
          has ? el('div', { class: 'avatar-card__extra', text: '×' + stat.count + '　+' + stat.points + ' 點' }) : null,
        ]));
      });
    }

    paintRuleTabs();
    paint();
    U.modal({
      title: c.name + '・全班參與狀況',
      wide: true,
      body: el('div', { class: 'stack' }, [
        el('p', { class: 'card__sub', text: '打勾＋累積次數代表這位同學在這一關已經有對應的加分紀錄。點頭像會直接用下面選的規則幫他加分（可以重複點）。' }),
        el('div', { class: 'stack', style: { gap: '6px' } }, [
          ruleIds.length > 1 ? el('p', { class: 'field__label', text: '要用哪個規則加分：' }) : null,
          ruleIds.length > 1 ? ruleTabs : null,
          activeLabel,
        ]),
        grid,
      ]),
      actions: [{ label: '完成', kind: 'primary' }],
    });
  }

  /* ================= 點數紀錄 ================= */
  let ledgerTab = 'points';
  let ledgerFilter = { studentId: '', ruleId: '', subject: '', range: 'week', showUndone: true, customFrom: '', customTo: '' };
  let attendanceMode = 'week';
  let attendanceAnchor = Date.now();

  const RANGE_OPTIONS = [
    { v: 'today', t: '今天' }, { v: 'yesterday', t: '昨天' },
    { v: 'week', t: '本週' }, { v: 'lastWeek', t: '上週' },
    { v: 'month', t: '本月' }, { v: 'lastMonth', t: '上個月' },
    { v: 'all', t: '全部' }, { v: 'custom', t: '自訂區間…' },
  ];

  function ledgerRange(filter) {
    const now = Date.now();
    const todayStart = U.startOfDay(now);
    switch (filter.range) {
      case 'today': return { from: todayStart, to: now + 1 };
      case 'yesterday': return { from: U.addDays(todayStart, -1), to: todayStart };
      case 'week': return { from: U.startOfWeek(now), to: now + 1 };
      case 'lastWeek': { const ws = U.startOfWeek(now); return { from: U.addDays(ws, -7), to: ws }; }
      case 'month': return { from: U.startOfMonth(now), to: now + 1 };
      case 'lastMonth': {
        const ms = U.startOfMonth(now);
        const d = new Date(ms);
        return { from: new Date(d.getFullYear(), d.getMonth() - 1, 1).getTime(), to: ms };
      }
      case 'custom': {
        const from = filter.customFrom ? U.startOfDay(new Date(filter.customFrom + 'T00:00:00').getTime()) : 0;
        const to = filter.customTo ? U.addDays(U.startOfDay(new Date(filter.customTo + 'T00:00:00').getTime()), 1) : now + 1;
        return { from, to };
      }
      default: return { from: 0, to: now + 1 };
    }
  }

  function pageLedger() {
    return el('div', {}, [
      pageHead('點數紀錄', '每一筆加扣點都留下紀錄，可依時段查詢；也能查詢每日出席狀況。'),
      el('div', { class: 'seg-toggle', style: { marginBottom: '16px' } }, [
        el('button', { class: 'seg-toggle__btn' + (ledgerTab === 'points' ? ' is-active' : ''), text: '⏱️ 點數紀錄', onclick: () => { ledgerTab = 'points'; render(); } }),
        el('button', { class: 'seg-toggle__btn' + (ledgerTab === 'subjects' ? ' is-active' : ''), 'data-ledger-tab': 'subjects', text: '📚 科目統計', onclick: () => { ledgerTab = 'subjects'; render(); } }),
        el('button', { class: 'seg-toggle__btn' + (ledgerTab === 'attendance' ? ' is-active' : ''), text: '📋 出席記錄', onclick: () => { ledgerTab = 'attendance'; render(); } }),
      ]),
      ledgerTab === 'points' ? pageLedgerPoints() : ledgerTab === 'subjects' ? pageLedgerSubjects() : pageLedgerAttendance(),
    ]);
  }

  function pageLedgerPoints() {
    const s = S.get();
    const { from, to } = ledgerRange(ledgerFilter);

    const rows = s.ledger
      .filter((e) => e.ts >= from && e.ts < to)
      .filter((e) => !ledgerFilter.studentId || e.studentIds.indexOf(ledgerFilter.studentId) >= 0)
      .filter((e) => !ledgerFilter.ruleId || e.ruleId === ledgerFilter.ruleId)
      .filter((e) => !ledgerFilter.subject || (ledgerFilter.subject === '__none' ? !e.subject : e.subject === ledgerFilter.subject))
      .filter((e) => ledgerFilter.showUndone || !e.undone);

    const sel = (val, opts, onchange, style) =>
      el('select', { class: 'select', style: style || { maxWidth: '170px' }, onchange }, opts.map((o) =>
        el('option', { value: o.v, text: o.t, selected: o.v === val ? 'selected' : null })));

    return card(null, null, [
      el('div', { class: 'row', style: { justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px', marginBottom: '2px' } }, [
        el('p', { class: 'card__sub', text: '目前範圍共 ' + rows.length + ' 筆紀錄。' }),
      ]),
      el('div', { class: 'tbl-toolbar' }, [
        sel(ledgerFilter.range, RANGE_OPTIONS, (e) => { ledgerFilter.range = e.target.value; render(); }, { maxWidth: '130px' }),
        ledgerFilter.range === 'custom'
          ? el('div', { class: 'row', style: { gap: '6px' } }, [
              el('input', { class: 'input', type: 'date', style: { padding: '9px 10px', maxWidth: '150px' }, value: ledgerFilter.customFrom,
                onchange: (e) => { ledgerFilter.customFrom = e.target.value; render(); } }),
              el('span', { class: 'muted', text: '～' }),
              el('input', { class: 'input', type: 'date', style: { padding: '9px 10px', maxWidth: '150px' }, value: ledgerFilter.customTo,
                onchange: (e) => { ledgerFilter.customTo = e.target.value; render(); } }),
            ])
          : null,
        sel(ledgerFilter.studentId, [{ v: '', t: '全部學生' }].concat(s.students.map((x) => ({ v: x.id, t: U.pad2(x.no) + ' ' + x.name }))),
          (e) => { ledgerFilter.studentId = e.target.value; render(); }),
        sel(ledgerFilter.ruleId, [{ v: '', t: '全部規則' }].concat(s.rules.map((r) => ({ v: r.id, t: r.label }))),
          (e) => { ledgerFilter.ruleId = e.target.value; render(); }),
        sel(ledgerFilter.subject, subjectFilterOptions(), (e) => { ledgerFilter.subject = e.target.value; render(); }),
        el('label', { class: 'row', style: { gap: '6px', cursor: 'pointer' } }, [
          el('input', { class: 'checkbox', type: 'checkbox', checked: ledgerFilter.showUndone ? 'checked' : null,
            onchange: (e) => { ledgerFilter.showUndone = e.target.checked; render(); } }),
          el('span', { class: 'muted', style: { fontSize: '13.5px' }, text: '顯示已撤銷' }),
        ]),
        el('button', { class: 'btn btn--ghost btn--sm', style: { marginLeft: 'auto' }, text: '⬇ 匯出 CSV', onclick: () => exportCsv(rows) }),
      ]),
      el('div', { class: 'tbl-wrap' }, [
        el('table', { class: 'tbl' }, [
          el('thead', {}, [el('tr', {}, [
            el('th', { text: '時間' }), el('th', { text: '學生' }), el('th', { text: '事由' }), el('th', { class: 'col-hide-sm', text: '科目' }),
            el('th', { class: 'col-hide-sm', text: '點數' }), el('th', { class: 'col-hide-sm', text: 'XP／金幣' }),
            el('th', { class: 'col-hide-sm', text: '操作者' }), el('th', { text: '' }),
          ])]),
          el('tbody', {}, rows.length ? rows.map((e) => {
            const names = e.studentIds.map((id) => (S.student(id) || {}).name).filter(Boolean);
            return el('tr', { class: e.undone ? 'is-undone' : '' }, [
              el('td', { class: 'nowrap', text: U.fmtDateTime(e.ts) }),
              el('td', { class: 'nowrap', text: names.length > 2 ? names[0] + ' 等 ' + names.length + ' 人' : names.join('、') || '—' }),
              el('td', {}, [
                el('b', { text: e.label }),
                e.note ? el('div', { class: 'cell-student__meta', text: e.note }) : null,
                e.editedAt ? el('div', { class: 'cell-student__meta', text: '✏️ 已編輯' }) : null,
              ]),
              el('td', { class: 'col-hide-sm' }, [e.subject ? el('span', { class: 'pill', text: e.subject }) : el('span', { class: 'muted', text: '—' })]),
              el('td', { class: 'col-hide-sm' }, [el('b', { style: { color: e.points < 0 ? 'var(--red)' : 'var(--green)' }, text: (e.points > 0 ? '+' : '') + e.points })]),
              el('td', { class: 'col-hide-sm muted', text: (e.xp ? '+' + e.xp + ' XP' : '—') + ' / ' + (e.coins ? (e.coins > 0 ? '+' : '') + e.coins : '—') }),
              el('td', { class: 'col-hide-sm muted', text: e.by || '—' }),
              el('td', {}, [el('div', { class: 'row', style: { gap: '6px', flexWrap: 'nowrap' } }, (e.undone
                ? [el('span', { class: 'pill pill--gray', text: '已撤銷' })]
                : [
                    el('button', { class: 'btn btn--ghost btn--sm', text: '編輯', onclick: () => openEditEntry(e) }),
                    el('button', { class: 'btn btn--danger btn--sm', text: '撤銷', onclick: () => undo(e) }),
                  ]).concat([deleteButton(e)]))]),
            ]);
          }) : [el('tr', {}, [el('td', { colspan: '8' }, [el('div', { class: 'empty', text: '這個範圍內沒有紀錄' })])])]),
        ]),
      ]),
    ]);
  }

  function subjectFilterOptions() {
    const list = S.subjects();
    S.get().ledger.forEach((e) => { if (e.subject && list.indexOf(e.subject) < 0) list.push(e.subject); });
    return [{ v: '', t: '全部科目' }].concat(list.map((n) => ({ v: n, t: n })), [{ v: '__none', t: '未指定科目' }]);
  }

  /* 科目統計：全班每位學生在各科的課堂表現（點數合計與加分次數）。
     「依時間範圍」從點數紀錄算（最多保留最近 2000 筆）；「學期累計」用另外累加的總表，不受 2000 筆限制。 */
  let subjectStatsMode = 'range';
  function pageLedgerSubjects() {
    const s = S.get();
    const students = s.students.slice().sort((a, b) => (a.no || 0) - (b.no || 0));
    const term = subjectStatsMode === 'term';
    const { from, to } = ledgerRange(ledgerFilter);
    const data = {};
    if (term) {
      const t = S.subjectTotals();
      Object.keys(t).forEach((id) => { data[id] = {}; Object.keys(t[id]).forEach((k) => { data[id][k] = t[id][k].slice(); }); });
    } else {
      s.ledger.forEach((e) => {
        if (e.undone || e.ts < from || e.ts >= to || e.ruleId === 'redeem' || String(e.ruleId || '').indexOf('dailyTask:') === 0 || !e.points) return;
        const subj = e.subject || '';
        (e.studentIds || []).forEach((id) => { const row = (data[id] = data[id] || {}); const c = (row[subj] = row[subj] || [0, 0]); c[0] += e.points; if (e.points > 0) c[1] += 1; });
      });
    }
    const used = new Set();
    students.forEach((st) => Object.keys(data[st.id] || {}).forEach((k) => used.add(k)));
    const known = S.subjects();
    const cols = known.filter((n) => used.has(n)).concat(Array.from(used).filter((k) => k && known.indexOf(k) < 0));
    if (used.has('')) cols.push('');
    const colName = (k) => k || '未指定';
    const sums = { all: [0, 0] };
    cols.forEach((k) => { sums[k] = [0, 0]; });
    const spentOf = (st) => (s.redeems || []).filter((r) => r.studentId === st.id).reduce((n, r) => n + (Number(r.cost) || 0), 0);
    let sumNow = 0, sumSpent = 0;
    const rows = students.map((st) => {
      const row = data[st.id] || {};
      let tp = 0, tn = 0;
      const cells = cols.map((k) => {
        const c = row[k];
        if (!c || (!c[0] && !c[1])) return el('td', { style: { textAlign: 'center' } }, [el('span', { class: 'muted', text: '—' })]);
        tp += c[0]; tn += c[1]; sums[k][0] += c[0]; sums[k][1] += c[1];
        return el('td', { style: { textAlign: 'center' } }, [el('b', { style: { color: c[0] < 0 ? 'var(--red)' : '' }, text: String(c[0]) }), el('small', { text: c[1] + ' 次' })]);
      });
      sums.all[0] += tp; sums.all[1] += tn; sumNow += st.points || 0; sumSpent += spentOf(st);
      return { st, tp, tn, tr: el('tr', {}, [el('td', { class: 'nowrap', text: U.pad2(st.no) + ' ' + st.name })].concat(cells, [el('td', { style: { textAlign: 'center' } }, [el('b', { text: String(tp) }), el('small', { text: tn + ' 次' })]), el('td', { style: { textAlign: 'center' } }, [el('b', { text: String(st.points || 0) })]), el('td', { style: { textAlign: 'center' } }, [spentOf(st) ? el('span', { text: '−' + spentOf(st) }) : el('span', { class: 'muted', text: '—' })])])) };
    });
    function exportSubjects() {
      const head = ['座號', '姓名'].concat(cols.reduce((a, k) => a.concat([colName(k) + '點數', colName(k) + '次數']), []), ['合計點數', '合計加分次數', '目前點數', '兌換花費']);
      const lines = [head].concat(students.map((st) => {
        const row = data[st.id] || {};
        let tp = 0, tn = 0;
        const cells = cols.reduce((a, k) => { const c = row[k] || [0, 0]; tp += c[0]; tn += c[1]; return a.concat([c[0], c[1]]); }, []);
        return [st.no, st.name].concat(cells, [tp, tn, st.points || 0, spentOf(st)]);
      })).map((r) => r.map((v) => '"' + String(v).replace(/"/g, '""') + '"').join(','));
      const url = URL.createObjectURL(new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' }));
      const a = el('a', { href: url, download: '各科表現_' + (term ? '學期累計' : ledgerFilter.range) + '_' + U.todayKey() + '.csv' });
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      U.toast('已匯出 CSV');
    }
    const sel = (val, opts, onchange, style) => el('select', { class: 'select', style: style || { maxWidth: '170px' }, onchange }, opts.map((o) => el('option', { value: o.v, text: o.t, selected: o.v === val ? 'selected' : null })));
    return card('科目統計', '全班每位學生在各科的課堂表現：格子上方是點數合計，下方是加分次數。切換上課科目請用上方「📚 科目」選單。學生用點數去兌換商店只會減少「目前點數」，各科的原始表現紀錄不受影響。', [
      el('div', { class: 'tbl-toolbar' }, [
        el('div', { class: 'seg-toggle' }, [
          el('button', { class: 'seg-toggle__btn' + (!term ? ' is-active' : ''), 'data-subject-mode': 'range', text: '依時間範圍', onclick: () => { subjectStatsMode = 'range'; render(); } }),
          el('button', { class: 'seg-toggle__btn' + (term ? ' is-active' : ''), 'data-subject-mode': 'term', text: '學期累計', onclick: () => { subjectStatsMode = 'term'; render(); } }),
        ]),
        term ? null : sel(ledgerFilter.range, RANGE_OPTIONS, (e) => { ledgerFilter.range = e.target.value; render(); }, { maxWidth: '130px' }),
        !term && ledgerFilter.range === 'custom'
          ? el('div', { class: 'row', style: { gap: '6px' } }, [
              el('input', { class: 'input', type: 'date', style: { padding: '9px 10px', maxWidth: '150px' }, value: ledgerFilter.customFrom, onchange: (e) => { ledgerFilter.customFrom = e.target.value; render(); } }),
              el('span', { class: 'muted', text: '～' }),
              el('input', { class: 'input', type: 'date', style: { padding: '9px 10px', maxWidth: '150px' }, value: ledgerFilter.customTo, onchange: (e) => { ledgerFilter.customTo = e.target.value; render(); } }),
            ])
          : null,
        el('button', { class: 'btn btn--ghost btn--sm', style: { marginLeft: 'auto' }, 'data-subject-export': '', text: '⬇ 匯出 CSV', onclick: exportSubjects }),
      ]),
      el('p', { class: 'card__sub', text: term ? '學期累計：從啟用科目功能後開始累加，撤銷與編輯會一併回沖，不受點數紀錄 2000 筆上限影響。啟用前的舊紀錄沒有科目，不會列入。' : '依時間範圍：由點數紀錄計算（只保留最近 2000 筆）；沒選科目時的紀錄歸在「未指定」。' }),
      cols.length ? el('div', { class: 'tbl-wrap subject-stats' }, [el('table', { class: 'tbl', 'data-subject-table': '' }, [
        el('thead', {}, [el('tr', {}, [el('th', { text: '學生' })].concat(cols.map((k) => el('th', { style: { textAlign: 'center' }, text: colName(k) })), [el('th', { style: { textAlign: 'center' }, text: '合計' }), el('th', { style: { textAlign: 'center' }, title: '學生現在的點數（兌換商店花掉的已經扣除）', text: '目前點數' }), el('th', { style: { textAlign: 'center' }, text: '兌換花費' })]))]),
        el('tbody', {}, rows.map((r) => r.tr).concat([el('tr', { class: 'is-total' }, [el('td', { text: '全班合計' })].concat(cols.map((k) => el('td', { style: { textAlign: 'center' } }, [el('b', { text: String(sums[k][0]) }), el('small', { text: sums[k][1] + ' 次' })])), [el('td', { style: { textAlign: 'center' } }, [el('b', { text: String(sums.all[0]) }), el('small', { text: sums.all[1] + ' 次' })]), el('td', { style: { textAlign: 'center' } }, [el('b', { text: String(sumNow) })]), el('td', { style: { textAlign: 'center' } }, [el('b', { text: sumSpent ? '−' + sumSpent : '—' })])]))])),
      ])]) : el('div', { class: 'empty', style: { padding: '18px' }, text: term ? '還沒有累計資料。先在上方選好「📚 科目」，之後的加扣分就會記錄在該科。' : '這個範圍內沒有課堂加扣分紀錄。' }),
    ]);
  }

  /* 出席記錄：單日／每週／整月三種查詢，上方的日期欄可以直接指定日期跳過去。
     到校率 = (有記錄的天數 − 病假/事假/喪假/早退/未分類請假) ÷ 有記錄的天數；遲到仍算到校。 */
  function pageLedgerAttendance() {
    const s = S.get();
    const A = window.PetAttendance;
    const dayNames = ['日', '一', '二', '三', '四', '五', '六'];
    const anchor = new Date(attendanceAnchor);
    const keyOf = (d) => U.todayKey(d.getTime());
    const recordOf = (d) => s.attendance[keyOf(d)];
    const pillClass = (k) => 'pill' + (A.isExcluded(k) ? ' pill--red' : k === 'late' ? ' pill--gold' : '');
    const statusPill = (status) => el('span', { class: pillClass(status), text: A.label(status) });
    const nameOf = (st) => U.pad2(st.no) + ' ' + st.name;
    const studentCell = (st) => el('td', {}, [el('div', { class: 'cell-student' }, [petCell(st, 34), el('div', { class: 'cell-student__name', text: nameOf(st) })])]);
    const centered = (child) => el('td', { style: { textAlign: 'center' } }, [child]);
    const dash = () => el('span', { class: 'muted', text: '—' });
    const pct = (present, recorded) => (recorded ? Math.round((present / recorded) * 100) : null);
    function shift(n) {
      const d = new Date(attendanceAnchor);
      if (attendanceMode === 'month') { d.setDate(1); d.setMonth(d.getMonth() + n); } else d.setDate(d.getDate() + (attendanceMode === 'week' ? 7 * n : n));
      attendanceAnchor = d.getTime(); render();
    }
    function download(name, head, rows) {
      const lines = [head].concat(rows).map((r) => r.map((v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"').join(','));
      const url = URL.createObjectURL(new Blob(['﻿' + lines.join('\n')], { type: 'text/csv;charset=utf-8' }));
      const a = el('a', { href: url, download: name });
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      U.toast('已匯出 CSV');
    }

    let label = '', body = null, exportBtn = null, summary = null;
    if (attendanceMode === 'day') {
      label = U.fmtDate(anchor.getTime()) + '（週' + dayNames[anchor.getDay()] + '）';
      const rec = recordOf(anchor);
      if (!rec) body = el('div', { class: 'empty', style: { padding: '18px' }, text: '這一天沒有出席紀錄。可以用上方日期欄換一天，或到「批次加點」頁的「出席」按鈕記錄。' });
      else {
        const counts = {};
        const rows = s.students.map((st) => { const status = rec[st.id] || ''; counts[status] = (counts[status] || 0) + 1; return { st, status }; });
        summary = el('div', { class: 'row', style: { gap: '8px', flexWrap: 'wrap', marginBottom: '12px' } }, [el('b', { text: '共 ' + s.students.length + ' 人：' })].concat(
          ['', 'late', 'sick', 'personal', 'bereavement', 'early', 'absent'].filter((k) => counts[k]).map((k) => el('span', { class: pillClass(k), text: A.label(k) + ' ' + counts[k] }))));
        body = el('div', { class: 'tbl-wrap' }, [el('table', { class: 'tbl', 'data-attendance-view': 'day' }, [
          el('thead', {}, [el('tr', {}, [el('th', { text: '學生' }), el('th', { style: { textAlign: 'center' }, text: '狀態' })])]),
          el('tbody', {}, rows.map(({ st, status }) => el('tr', {}, [studentCell(st), centered(statusPill(status))]))),
        ])]);
        exportBtn = () => download('出席_' + keyOf(anchor) + '.csv', ['座號', '姓名', '狀態'], rows.map(({ st, status }) => [st.no, st.name, A.label(status)]));
      }
    } else if (attendanceMode === 'week') {
      const weekStart = new Date(U.startOfWeek(anchor.getTime()));
      const days = [0, 1, 2, 3, 4, 5, 6].map((i) => new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + i));
      label = U.fmtDate(days[0].getTime()) + ' – ' + U.fmtDate(days[6].getTime());
      const hasAny = days.some((d) => !!recordOf(d));
      const names = ['一', '二', '三', '四', '五', '六', '日'];
      const out = [];
      const rows = s.students.map((st) => {
        let present = 0, recorded = 0;
        const cells = days.map((d) => {
          const rec = recordOf(d);
          if (!rec) return centered(dash());
          recorded += 1;
          const status = rec[st.id] || '';
          if (!A.isExcluded(status)) present += 1;
          return centered(statusPill(status));
        });
        const p = pct(present, recorded);
        out.push([st.no, st.name].concat(days.map((d) => { const rec = recordOf(d); return rec ? A.label(rec[st.id] || '') : ''; }), [p == null ? '' : p + '%']));
        return el('tr', {}, [studentCell(st)].concat(cells, [el('td', { class: 'nowrap' }, [p == null ? dash() : el('b', { text: p + '%' })])]));
      });
      body = el('div', {}, [
        !hasAny ? el('div', { class: 'empty', style: { padding: '18px' }, text: '這一週還沒有出席紀錄。' }) : null,
        el('div', { class: 'tbl-wrap' }, [el('table', { class: 'tbl', 'data-attendance-view': 'week' }, [
          el('thead', {}, [el('tr', {}, [el('th', { text: '學生' })].concat(days.map((d, i) => el('th', { style: { textAlign: 'center' }, text: names[i] + ' ' + U.fmtDate(d.getTime()).slice(5) })), [el('th', { text: '到校率' })]))]),
          el('tbody', {}, rows),
        ])]),
      ]);
      exportBtn = () => download('出席_週_' + keyOf(days[0]) + '.csv', ['座號', '姓名'].concat(days.map((d) => keyOf(d)), ['到校率']), out);
    } else {
      const y = anchor.getFullYear(), m = anchor.getMonth();
      const total = new Date(y, m + 1, 0).getDate();
      const days = Array.from({ length: total }, (_, i) => new Date(y, m, i + 1));
      label = y + ' 年 ' + (m + 1) + ' 月';
      const recorded = days.filter((d) => !!recordOf(d));
      const KEYS = ['late', 'sick', 'personal', 'bereavement', 'early', 'absent'];
      let rateSum = 0, rateN = 0;
      const stats = s.students.map((st) => {
        const c = { '': 0, late: 0, sick: 0, personal: 0, bereavement: 0, early: 0, absent: 0 };
        const notes = [];
        recorded.forEach((d) => {
          const status = recordOf(d)[st.id] || '';
          c[status] = (c[status] || 0) + 1;
          if (status) notes.push((d.getMonth() + 1) + '/' + d.getDate() + ' ' + A.label(status).replace('（未分類）', ''));
        });
        const present = recorded.length - KEYS.filter((k) => A.isExcluded(k)).reduce((n, k) => n + (c[k] || 0), 0);
        const p = pct(present, recorded.length);
        if (p != null) { rateSum += p; rateN += 1; }
        return { st, c, notes, p };
      });
      summary = el('div', { class: 'row', style: { gap: '8px', flexWrap: 'wrap', marginBottom: '12px' } }, [
        el('span', { class: 'pill pill--green', text: '本月有記錄 ' + recorded.length + ' / ' + total + ' 天' }),
        rateN ? el('span', { class: 'pill', text: '全班平均到校率 ' + Math.round(rateSum / rateN) + '%' }) : null,
      ].concat(KEYS.map((k) => ({ k, n: stats.reduce((n, x) => n + (x.c[k] || 0), 0) })).filter((x) => x.n).map((x) => el('span', { class: pillClass(x.k), text: A.label(x.k) + ' ' + x.n + ' 人次' }))));
      body = el('div', {}, [
        !recorded.length ? el('div', { class: 'empty', style: { padding: '18px' }, text: '這個月還沒有出席紀錄。' }) : null,
        el('div', { class: 'tbl-wrap' }, [el('table', { class: 'tbl', 'data-attendance-view': 'month' }, [
          el('thead', {}, [el('tr', {}, ['學生', '記錄天數', '出席', '遲到', '病假', '事假', '喪假', '早退', '未分類請假', '到校率', '非正常出席日期'].map((t, i) => el('th', { style: i && i < 10 ? { textAlign: 'center' } : {}, text: t })))]),
          el('tbody', {}, stats.map(({ st, c, notes, p }) => el('tr', {}, [studentCell(st), centered(el('span', { text: String(recorded.length) })), centered(el('span', { text: String(c['']) }))]
            .concat(KEYS.map((k) => centered(c[k] ? el('b', { text: String(c[k]) }) : dash())),
              [el('td', { class: 'nowrap', style: { textAlign: 'center' } }, [p == null ? dash() : el('b', { text: p + '%' })]), el('td', { class: 'muted', style: { fontSize: '13px', minWidth: '160px' }, text: notes.join('、') })])))),
        ])]),
      ]);
      exportBtn = () => download('出席_月_' + y + '-' + U.pad2(m + 1) + '.csv', ['座號', '姓名', '記錄天數', '出席', '遲到', '病假', '事假', '喪假', '早退', '未分類請假', '到校率', '非正常出席日期'],
        stats.map(({ st, c, notes, p }) => [st.no, st.name, recorded.length, c['']].concat(KEYS.map((k) => c[k]), [p == null ? '' : p + '%', notes.join('、')])));
    }

    const modes = [['day', '單日'], ['week', '每週'], ['month', '整月']];
    const dateInput = el('input', {
      class: 'input', type: 'date', value: keyOf(anchor), 'aria-label': '指定日期', 'data-attendance-date': '', style: { width: 'auto' },
      onchange: (e) => { const v = e.target.value; if (!v) return; const t = new Date(v + 'T00:00:00').getTime(); if (!isNaN(t)) { attendanceAnchor = t; render(); } },
    });
    const unit = { day: ['前一天', '後一天'], week: ['上一週', '下一週'], month: ['上個月', '下個月'] }[attendanceMode];
    return card('出席記錄', '可看單日、每週或整月統計；用「指定日期」直接跳到某一天（週與月會顯示那一天所在的週／月）。到「批次加點」頁的「出席」按鈕即可記錄。', [
      el('div', { class: 'row', style: { justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px', marginBottom: '14px', alignItems: 'center' } }, [
        el('div', { class: 'seg-toggle' }, modes.map(([v, t]) => el('button', { class: 'seg-toggle__btn' + (attendanceMode === v ? ' is-active' : ''), 'data-attendance-mode': v, text: t, onclick: () => { attendanceMode = v; render(); } }))),
        el('div', { class: 'row', style: { gap: '10px', flexWrap: 'wrap', alignItems: 'center' } }, [
          el('button', { class: 'btn btn--ghost btn--sm', 'data-attendance-prev': '', text: '◀ ' + unit[0], onclick: () => shift(-1) }),
          el('b', { 'data-attendance-label': '', text: label }),
          el('button', { class: 'btn btn--ghost btn--sm', 'data-attendance-next': '', text: unit[1] + ' ▶', onclick: () => shift(1) }),
        ]),
      ]),
      el('div', { class: 'row', style: { gap: '10px', flexWrap: 'wrap', alignItems: 'center', marginBottom: '14px' } }, [
        el('label', { class: 'field__label', style: { margin: 0 }, text: '指定日期' }), dateInput,
        el('button', { class: 'btn btn--ghost btn--sm', text: '回到今天', onclick: () => { attendanceAnchor = Date.now(); render(); } }),
        exportBtn ? el('button', { class: 'btn btn--ghost btn--sm', text: '⬇ 匯出 CSV', 'data-attendance-export': '', onclick: exportBtn }) : null,
      ]),
      summary, body,
    ]);
  }

  function exportCsv(rows) {
    const head = ['時間', '學生', '事由', '科目', '點數', 'XP', '金幣', '操作者', '備註', '狀態'];
    const lines = [head.join(',')].concat(rows.map((e) => {
      const names = e.studentIds.map((id) => (S.student(id) || {}).name).filter(Boolean).join('、');
      return [U.fmtDateTime(e.ts), names, e.label, e.subject || '', e.points, e.xp || 0, e.coins || 0, e.by || '', e.note || '', e.undone ? '已撤銷' : '有效']
        .map((v) => '"' + String(v).replace(/"/g, '""') + '"').join(',');
    }));
    const blob = new Blob(['﻿' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = el('a', { href: url, download: '點數紀錄_' + U.todayKey() + '.csv' });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    U.toast('已匯出 CSV');
  }

  /* ================= 兌換管理 ================= */
  function pageRedeem() {
    const s = S.get();
    return el('div', {}, [
      pageHead('兌換管理', '學生在前台兌換後會出現在這裡，發放完成請標記已領取。',
        el('span', { class: 'pill pill--gold', text: s.redeems.filter((r) => r.status === 'pending').length + ' 筆待處理' })),
      el('div', { class: 'cols' }, [
        card('兌換申請', null, [
          s.redeems.length
            ? el('div', {}, s.redeems.map((r) => {
                const st = S.student(r.studentId);
                return el('div', { class: 'log-row' }, [
                  el('span', { style: { fontSize: '20px' }, text: '🎁' }),
                  el('div', { class: 'grow' }, [
                    el('div', { class: 'log-row__name', text: (st ? st.name : '—') + ' · ' + r.itemName }),
                    el('div', { class: 'log-row__meta', text: U.fmtDateTime(r.ts) + ' · ⭐ ' + r.cost + ' 點' }),
                  ]),
                  r.status === 'pending'
                    ? el('div', { class: 'row', style: { gap: '6px' } }, [
                        el('button', { class: 'btn btn--green btn--sm', text: '已領取', onclick: () => {
                          S.commit((d) => { d.redeems.find((x) => x.id === r.id).status = 'done'; });
                          U.toast('已標記領取');
                        } }),
                        el('button', { class: 'btn btn--danger btn--sm', text: '退回', onclick: () => {
                          U.confirmDialog('退回兌換', '退回後會把 ' + r.cost + ' 點還給學生。', '退回').then((ok) => {
                            if (!ok) return;
                            S.commit((d) => {
                              const t = d.students.find((x) => x.id === r.studentId);
                              if (t) t.points += r.cost;
                              const item = d.shop.find((i) => i.id === r.itemId);
                              if (item) item.stock += 1;
                              d.redeems = d.redeems.filter((x) => x.id !== r.id);
                            });
                            U.toast('已退回並回沖點數', 'warn');
                          });
                        } }),
                      ])
                    : el('span', { class: 'pill', text: '已領取' }),
                ]);
              }))
            : el('div', { class: 'empty' }, [el('div', { class: 'empty__icon', text: '🎁' }), el('div', { text: '目前沒有兌換申請' })]),
        ]),
        card('商店存量', null, [
          el('div', {}, s.shop.map((i) => el('div', { class: 'log-row' }, [
            el('span', { style: { fontSize: '20px' }, text: i.icon }),
            el('div', { class: 'grow' }, [
              el('div', { style: { fontWeight: 700 }, text: i.name }),
              el('div', { class: 'log-row__meta', text: '⭐ ' + i.cost + ' 點' }),
            ]),
            el('input', {
              class: 'input', type: 'number', style: { width: '80px' }, value: i.stock,
              onchange: (e) => S.commit((d) => { d.shop.find((x) => x.id === i.id).stock = Number(e.target.value) || 0; }),
            }),
          ]))),
        ]),
      ]),
    ]);
  }

  /* ================= 排行榜 ================= */
  function pageBoard() {
    const s = S.get();
    const medal = (i) => ['🥇', '🥈', '🥉'][i] || String(i + 1);

    function list(items, valueFn, metaFn) {
      return el('div', {}, items.map((x, i) => el('div', { class: 'lead-row' + (i < 3 ? ' lead-row--' + (i + 1) : '') }, [
        el('span', { class: 'lead-row__medal', text: medal(i) }),
        x.emoji ? el('span', { style: { fontSize: '22px' }, text: x.emoji }) : M.petFace(M.petById(x.petId), 22, M.levelFromXp(x.xp).level, x.petPathId),
        el('div', { class: 'grow' }, [
          el('div', { style: { fontWeight: 800 }, text: x.name }),
          el('div', { class: 'log-row__meta', text: metaFn ? metaFn(x) : '' }),
        ]),
        el('span', { class: 'lead-row__val', text: valueFn(x) }),
      ])));
    }

    const byPoints = s.students.slice().sort((a, b) => b.points - a.points).slice(0, 10);
    const byWeek = s.students.map((x) => Object.assign({}, x, { gain: S.weeklyGain(x.id) })).sort((a, b) => b.gain - a.gain).slice(0, 10);
    const byLevel = s.students.slice().sort((a, b) => b.xp - a.xp).slice(0, 10);
    const byGroup = s.groups.map((g) => Object.assign({}, g, { pts: S.groupPoints(g.id) })).sort((a, b) => b.pts - a.pts);

    return el('div', {}, [
      pageHead('排行榜', '建議搭配「本週進步」一起看，讓起步慢的孩子也有被看見的機會。',
        el('label', { class: 'row', style: { gap: '8px', cursor: 'pointer' } }, [
          el('input', { class: 'checkbox', type: 'checkbox', checked: s.settings.showRank ? 'checked' : null,
            onchange: (e) => S.commit((d) => { d.settings.showRank = e.target.checked; }) }),
          el('span', { class: 'muted', style: { fontSize: '13.5px' }, text: '在學生前台顯示名次' }),
        ])),
      el('div', { class: 'lead-grid' }, [
        card('課堂點數 Top 10', null, [list(byPoints, (x) => x.points + ' 點', (x) => (S.group(x.groupId) || {}).name)]),
        card('本週進步 Top 10', '只看這一週的成長，鼓勵每個人的起點不同。', [list(byWeek, (x) => '+' + x.gain, (x) => (S.group(x.groupId) || {}).name)]),
        card('寵物等級 Top 10', null, [list(byLevel, (x) => 'Lv.' + M.levelFromXp(x.xp).level, (x) => x.petName || M.petById(x.petId).name)]),
        card('小隊總點數', null, [list(byGroup, (x) => x.pts + ' 點', (x) => s.students.filter((y) => y.groupId === x.id).length + ' 人')]),
      ]),
    ]);
  }

  /* 規則設定頁幾個編輯視窗共用的圖示選擇格：點了直接把選到的 emoji 填進對應的輸入框，
     輸入框本身還是可以手動打字/貼上，點選只是比較快的捷徑。 */
  function iconPicker(iconInput, options) {
    return window.PetIconPicker.create(iconInput, options);
  }

  /* ================= 規則設定 ================= */
  function pageRules() {
    /* 加分規則改成格子卡片（像 ClassDojo 的 Skills 編輯畫面）：點卡片開編輯視窗，
       不用卷軸式長條列表；上面可以切「加分／扣分」跟分類篩選，比較省空間也好找。 */
    function openEditRule(r, isNew) {
      const s2 = S.get();
      const cats = s2.ruleCategories && s2.ruleCategories.length ? s2.ruleCategories : M.DEFAULT_RULE_CATEGORIES;
      const iconInput = el('input', { class: 'rule-icon-input', type: 'hidden', value: r.icon, style: { maxWidth: '76px', textAlign: 'center', fontSize: '30px', flexShrink: '0' } });
      const parts = M.ruleFields(r);
      const codeInput = el('input', {class:'input',value:parts.code,placeholder:'例如 A01',maxlength:'20','data-rule-code':''});
      const nameInput = el('input', { class: 'input grow', value: parts.label, placeholder: '規則名稱','data-rule-name':'' });
      const ptsInput = el('input', { class: 'input', type: 'number', value: r.points });
      const xpInput = el('input', { class: 'input', type: 'number', value: r.xp });
      const coinsInput = el('input', { class: 'input', type: 'number', value: r.coins });
      const iconLibrary = iconPicker(iconInput, { nameInput, pointsInput: ptsInput });
      const iconFold = el('details',{class:'rule-icon-fold'},[el('summary',{text:'圖示選擇 · 點此展開'}),iconLibrary]);
      const iconButton = el('button', { type:'button',class:'rule-current-icon','aria-label':'選擇規則圖示',onclick:()=>{iconFold.open=true;iconLibrary.scrollIntoView({behavior:'smooth',block:'center'});iconLibrary.querySelector('[data-category="clay"]').click();} }, [iconInput]);
      function paintRuleIcon() { const field=iconButton.querySelector('.rule-current-icon__image'); if(field) U.setIconText(field,iconInput.value); }
      iconButton.appendChild(el('span',{class:'rule-current-icon__image',text:iconInput.value}));
      iconInput.addEventListener('input',paintRuleIcon);
      const catSelect = el('select', { class: 'input' }, cats.map((c) => el('option', { value: c.id, text: c.label, selected: (r.category || cats[0].id) === c.id })));
      const field = (label, input) => el('div', { class: 'field grow' }, [el('label', { class: 'field__label', text: label }), input]);

      const actions = [
        { label: '取消' },
        {
          label: '儲存', kind: 'primary',
          onClick: () => {
            const nm = nameInput.value.trim();
            if (!nm) { U.toast('請輸入規則名稱', 'warn'); return true; }
            const patch = {
              icon: iconInput.value.trim() || '⭐', code:codeInput.value.trim(), label: nm,
              points: Number(ptsInput.value) || 0, xp: Number(xpInput.value) || 0, coins: Number(coinsInput.value) || 0,
              category: catSelect.value,
            };
            if (isNew) {
              S.commit((d) => d.rules.push(Object.assign({ id: U.uid('r'), kind: patch.points >= 0 ? 'add' : 'deduct' }, patch)));
              U.toast('已新增規則');
            } else {
              S.commit((d) => Object.assign(d.rules.find((x) => x.id === r.id), patch));
              U.toast('已更新規則');
            }
          },
        },
      ];
      if (!isNew) {
        actions.unshift({
          label: '刪除', kind: 'danger',
          onClick: (close) => {
            close();
            U.confirmDialog('刪除這條規則？', '「' + r.label + '」會從規則清單、批次加點、桌面小工具一起移除。', '刪除').then((ok) => {
              if (!ok) return;
              S.commit((d) => { d.rules = d.rules.filter((x) => x.id !== r.id); });
              U.toast('已刪除規則', 'warn');
            });
            return true;
          },
        });
      }

      U.modal({
        title: isNew ? '新增規則' : '編輯規則',
        body: el('div', { class: 'stack' }, [
          el('div', { class: 'rule-edit-heading' }, [iconButton, field('編號（管理用）',codeInput), field('名稱', nameInput), field('分類', catSelect)]),
          el('div', { class: 'row rule-score-fields', style: { gap: '10px' } }, [field('課堂點數', ptsInput), field('寵物 XP', xpInput), field('金幣', coinsInput)]),
          iconFold,
        ]),
        actions,
      });
    }

    /* 卡片拖曳排序共用小工具：把 srcId 這個項目移到 targetId 原本的位置。reorderFn 自己
       決定要在哪個陣列裡搬（規則、分類都用這個），直接在完整陣列裡操作，不是只在目前
       篩選出來的這幾張卡片裡排序，所以不會影響到沒顯示出來的項目原本的相對順序。 */
    function dragHandlers(id, reorderFn) {
      return {
        draggable: 'true',
        ondragstart: (e) => { dragCardId = id; e.dataTransfer.effectAllowed = 'move'; e.currentTarget.classList.add('is-dragging'); },
        ondragend: (e) => { dragCardId = null; e.currentTarget.classList.remove('is-dragging'); },
        ondragover: (e) => { if (dragCardId && dragCardId !== id) e.preventDefault(); },
        ondrop: (e) => {
          e.preventDefault();
          if (!dragCardId || dragCardId === id) return;
          reorderFn(dragCardId, id);
          dragCardId = null;
        },
      };
    }
    function reorderInArray(arr, srcId, targetId) {
      const from = arr.findIndex((x) => x.id === srcId);
      let to = arr.findIndex((x) => x.id === targetId);
      if (from < 0 || to < 0) return;
      const [item] = arr.splice(from, 1);
      if (from < to) to -= 1;
      arr.splice(to, 0, item);
    }
    function reorderRule(srcId, targetId) {
      S.commit((d) => reorderInArray(d.rules, srcId, targetId));
    }
    function reorderTask(srcId, targetId) {
      S.commit((d) => reorderInArray(d.dailyTasks, srcId, targetId));
    }
    /* 觸控裝置不能拖曳，編輯視窗裡也提供「往前／往後」按鈕調整今日任務順序。 */
    function moveTask(id, dir) {
      S.commit((d) => {
        const i = d.dailyTasks.findIndex((x) => x.id === id), j = i + dir;
        if (i < 0 || j < 0 || j >= d.dailyTasks.length) return;
        const item = d.dailyTasks.splice(i, 1)[0];
        d.dailyTasks.splice(j, 0, item);
      });
    }
    function reorderCategory(srcId, targetId) {
      S.commit((d) => reorderInArray(d.ruleCategories, srcId, targetId));
    }

    function ruleCardGrid() {
      const s2 = S.get();
      const cats = s2.ruleCategories && s2.ruleCategories.length ? s2.ruleCategories : M.DEFAULT_RULE_CATEGORIES;
      if (ruleEditCategory !== 'all' && !cats.some((c) => c.id === ruleEditCategory)) ruleEditCategory = 'all';

      const catChips = el('div', { class: 'tag-toggle' }, [
        el('button', { class: ruleEditCategory === 'all' ? 'is-on' : '', text: '全部', onclick: () => { ruleEditCategory = 'all'; render(); } }),
      ].concat(cats.map((c) => el('button', {
        class: ruleEditCategory === c.id ? 'is-on' : '', text: c.label,
        onclick: () => { ruleEditCategory = c.id; render(); },
      }))));

      const posNegTabs = el('div', { class: 'seg-toggle' }, [
        el('button', { class: 'seg-toggle__btn' + (ruleEditTab === 'pos' ? ' is-active' : ''), text: '加分', onclick: () => { ruleEditTab = 'pos'; render(); } }),
        el('button', { class: 'seg-toggle__btn' + (ruleEditTab === 'neg' ? ' is-active' : ''), text: '扣分', onclick: () => { ruleEditTab = 'neg'; render(); } }),
      ]);

      const defaultCat = ruleEditCategory === 'all' ? cats[0].id : ruleEditCategory;
      const rules = s2.rules
        .filter((r) => (ruleEditTab === 'pos' ? r.points >= 0 : r.points < 0))
        .filter((r) => ruleEditCategory === 'all' || (r.category || cats[0].id) === ruleEditCategory);

      const cards = rules.map((r) => el('button', Object.assign(
        { class: 'rule-btn', onclick: () => openEditRule(r, false) },
        dragHandlers(r.id, reorderRule),
      ), [
        el('div', { class: 'rule-btn__emoji', text: r.icon }),
        el('div', { class: 'rule-btn__pts' + (r.points < 0 ? ' is-minus' : ''), text: (r.points > 0 ? '+' : '') + r.points }),
        r.code ? el('small',{class:'rule-management-code',text:r.code}) : null,
        el('div', { class: 'rule-btn__label', text: r.label }),
        (r.xp || r.coins) ? el('div', {
          class: 'rule-btn__sub',
          text: [r.xp ? 'XP+' + r.xp : null, r.coins ? '🪙' + (r.coins >= 0 ? '+' : '') + r.coins : null].filter(Boolean).join(' ・ '),
        }) : null,
      ])).concat([
        el('button', {
          class: 'rule-btn rule-btn--add', title: '新增規則',
          onclick: () => openEditRule({
            icon: '⭐', label: '', points: ruleEditTab === 'pos' ? 1 : -1, xp: ruleEditTab === 'pos' ? 2 : 0, coins: 0, category: defaultCat,
          }, true),
        }, [el('div', { class: 'rule-btn__emoji', text: '＋' }), el('div', { class: 'rule-btn__label', text: '新增' })]),
      ]);

      return el('div', {}, [
        el('div', { class: 'row', style: { justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px', marginBottom: '14px' } }, [catChips,el('button',{class:'btn btn--ghost btn--sm',text:'依編號排序',onclick:()=>{S.commit(d=>d.rules.sort(M.compareRuleCodes));U.toast('已依編號排序；未編號項目放最後');}}), posNegTabs]),
        el('div', { class: 'rule-grid rule-grid--cols5' }, cards),
      ]);
    }

    /* ---- 規則分類：一樣改成格子卡片，拖曳排序，點卡片開編輯視窗 ---- */
    function openEditCategory(c, isNew) {
      const nameInput = el('input', { class: 'input grow', value: c.label || '', placeholder: '分類名稱' });
      const actions = [
        { label: '取消' },
        {
          label: '儲存', kind: 'primary',
          onClick: () => {
            const nm = nameInput.value.trim();
            if (!nm) { U.toast('請輸入分類名稱', 'warn'); return true; }
            if (isNew) { S.commit((d) => d.ruleCategories.push({ id: U.uid('cat'), label: nm })); U.toast('已新增分類'); }
            else { S.commit((d) => { const cc = d.ruleCategories.find((x) => x.id === c.id); if (cc) cc.label = nm; }); U.toast('已更新分類'); }
          },
        },
      ];
      if (!isNew) {
        actions.unshift({
          label: '刪除', kind: 'danger',
          onClick: (close) => {
            if (S.get().ruleCategories.length <= 1) { U.toast('至少要保留一個分類', 'warn'); return true; }
            close();
            U.confirmDialog('刪除這個分類？', '這個分類底下的規則會自動改歸類到第一個分類，規則本身不會被刪除。', '刪除').then((ok) => {
              if (!ok) return;
              S.commit((d) => {
                d.ruleCategories = d.ruleCategories.filter((x) => x.id !== c.id);
                const fallback = d.ruleCategories[0].id;
                d.rules.forEach((r) => { if (r.category === c.id) r.category = fallback; });
              });
              U.toast('已刪除分類', 'warn');
            });
            return true;
          },
        });
      }
      U.modal({
        title: isNew ? '新增分類' : '編輯分類',
        body: el('div', { class: 'field' }, [el('label', { class: 'field__label', text: '名稱' }), nameInput]),
        actions,
      });
    }

    function categoryCardGrid() {
      const s2 = S.get();
      const cards = (s2.ruleCategories || []).map((c) => el('button', Object.assign(
        { class: 'rule-btn', onclick: () => openEditCategory(c, false) },
        dragHandlers(c.id, reorderCategory),
      ), [
        el('div', { class: 'rule-btn__emoji', text: '🏷️' }),
        el('div', { class: 'rule-btn__label', text: c.label }),
      ])).concat([
        el('button', {
          class: 'rule-btn rule-btn--add', title: '新增分類',
          onclick: () => openEditCategory({ label: '' }, true),
        }, [el('div', { class: 'rule-btn__emoji', text: '＋' }), el('div', { class: 'rule-btn__label', text: '新增' })]),
      ]);
      return el('div', { class: 'rule-grid rule-grid--cols5' }, cards);
    }

    /* ---- 兌換商店：格子卡片，點卡片開編輯視窗（圖示、名稱、說明、點數、數量） ---- */
    function openEditShopItem(i, isNew) {
      const iconInput = el('input', { class: 'rule-icon-input', type: 'hidden', value: i.icon });
      const nameInput = el('input', { class: 'input grow', value: i.name, placeholder: '商品名稱' });
      const iconLibrary = iconPicker(iconInput, { nameInput });
      const iconFold = el('details', { class: 'rule-icon-fold' }, [el('summary', { text: '圖示選擇 · 點此展開' }), iconLibrary]);
      const iconButton = el('button', { type: 'button', class: 'rule-current-icon', 'aria-label': '選擇商品圖示', onclick: () => { iconFold.open = true; iconLibrary.scrollIntoView({ behavior: 'smooth', block: 'center' }); } }, [iconInput, el('span', { class: 'rule-current-icon__image', text: i.icon })]);
      iconInput.addEventListener('input', () => { const f = iconButton.querySelector('.rule-current-icon__image'); if (f) U.setIconText(f, iconInput.value); });
      const descInput = el('input', { class: 'input', value: i.desc || '', placeholder: '說明（選填）' });
      const costInput = el('input', { class: 'input', type: 'number', value: i.cost });
      const stockInput = el('input', { class: 'input', type: 'number', value: i.stock });
      const field = (label, input) => el('div', { class: 'field grow' }, [el('label', { class: 'field__label', text: label }), input]);

      const actions = [
        { label: '取消' },
        {
          label: '儲存', kind: 'primary',
          onClick: () => {
            const nm = nameInput.value.trim();
            if (!nm) { U.toast('請輸入商品名稱', 'warn'); return true; }
            const patch = {
              icon: iconInput.value.trim() || '🎁', name: nm, desc: descInput.value.trim(),
              cost: Number(costInput.value) || 0, stock: Number(stockInput.value) || 0,
            };
            if (isNew) { S.commit((d) => d.shop.push(Object.assign({ id: U.uid('sh') }, patch))); U.toast('已新增商品'); }
            else { S.commit((d) => Object.assign(d.shop.find((x) => x.id === i.id), patch)); U.toast('已更新商品'); }
          },
        },
      ];
      if (!isNew) {
        actions.unshift({
          label: '刪除', kind: 'danger',
          onClick: (close) => {
            close();
            U.confirmDialog('刪除這項商品？', '「' + i.name + '」會從兌換商店移除。', '刪除').then((ok) => {
              if (!ok) return;
              S.commit((d) => { d.shop = d.shop.filter((x) => x.id !== i.id); });
              U.toast('已刪除商品', 'warn');
            });
            return true;
          },
        });
      }
      U.modal({
        title: isNew ? '新增商品' : '編輯商品',
        body: el('div', { class: 'stack' }, [
          el('div', { class: 'row', style: { gap: '10px', alignItems: 'end' } }, [iconButton, field('名稱', nameInput)]),
          field('說明', descInput),
          el('div', { class: 'row', style: { gap: '10px' } }, [field('需要點數', costInput), field('數量', stockInput)]),
          iconFold,
        ]),
        actions,
      });
    }

    /* ---- 創意獎勵包：一次把福利卡、音樂班專屬獎勵加進兌換商店（已經加過的不會重複，也不會改到老師自己調過的商品） ---- */
    function openShopPacks() {
      const body = el('div', { class: 'stack' });
      function paint() {
        const have = new Set((S.get().shop || []).map((x) => x.id));
        body.replaceChildren(...M.SHOP_PACKS.map((pack) => {
          const missing = pack.items.filter((it) => !have.has(it.id));
          return el('div', { class: 'card', style: { padding: '14px' } }, [
            el('div', { class: 'row', style: { justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap' } }, [
              el('div', {}, [el('b', { text: pack.name + '（' + pack.items.length + ' 項）' }), el('p', { class: 'card__sub', style: { margin: '2px 0 0' }, text: pack.desc })]),
              el('button', {
                class: 'btn btn--primary btn--sm', 'data-shop-pack': pack.id, disabled: !missing.length, text: missing.length ? '加入 ' + missing.length + ' 項' : '已全部加入',
                onclick: () => { S.commit((d) => { const ids = new Set(d.shop.map((x) => x.id)); pack.items.forEach((it) => { if (!ids.has(it.id)) d.shop.push(Object.assign({}, it)); }); }); U.toast('已加入「' + pack.name.replace(/^\S+\s/, '') + '」' + missing.length + ' 項商品'); paint(); },
              }),
            ]),
            el('div', { class: 'row', style: { flexWrap: 'wrap', gap: '6px 10px', marginTop: '10px' } }, pack.items.map((it) => el('span', { class: 'pill' + (have.has(it.id) ? ' pill--soft' : ''), title: it.desc, text: it.icon + ' ' + it.name + ' ' + it.cost + '點' }))),
          ]);
        }));
      }
      paint();
      U.modal({ title: '🎁 創意獎勵包', wide: true, body: el('div', { class: 'stack' }, [el('p', { class: 'card__sub', text: '按「加入」就會把整包商品放進兌換商店，之後每一項都能再點開修改點數、數量與說明。價格是參考值，請依班上的點數行情調整。' }), body]), actions: [{ label: '關閉', kind: 'primary' }] });
    }

    function shopCardGrid() {
      const s2 = S.get();
      const cards = (s2.shop || []).map((i) => el('button', { class: 'rule-btn', onclick: () => openEditShopItem(i, false) }, [
        el('div', { class: 'rule-btn__emoji', text: i.icon }),
        el('div', { class: 'rule-btn__pts', text: i.cost + ' 點' }),
        el('div', { class: 'rule-btn__label', text: i.name }),
      ])).concat([
        el('button', {
          class: 'rule-btn rule-btn--add', title: '新增商品',
          onclick: () => openEditShopItem({ icon: '🎁', name: '', desc: '', cost: 30, stock: 5 }, true),
        }, [el('div', { class: 'rule-btn__emoji', text: '＋' }), el('div', { class: 'rule-btn__label', text: '新增' })]),
      ]);
      return el('div', { class: 'rule-grid rule-grid--cols5' }, cards);
    }

    /* ---- 今日任務：格子卡片，點卡片開編輯視窗。版面和「編輯規則」一樣：圖示、名稱、全班目標、
       課堂點數／寵物 XP／金幣，圖示庫收在下面的「圖示選擇」。完成名單不在這裡改，
       到「今日任務進度」（批次加點快捷列「今日任務」）用座號點選，done 會自動跟著名單算。
       每位學生第一次被勾選完成時，依這裡設定的點數、XP、金幣自動加分（同一位學生不會重複加）。 ---- */
    function openEditTask(t, isNew) {
      const iconInput = el('input', { class: 'rule-icon-input', type: 'hidden', value: t.icon });
      const nameInput = el('input', { class: 'input grow', value: t.title, placeholder: '任務名稱', 'data-task-name': '' });
      const targetInput = el('input', { class: 'input', type: 'number', min: '0', max: String(S.get().students.length || ''), value: M.taskTarget(t, S.get().students.length), title: '不能超過全班人數（' + S.get().students.length + ' 人）' });
      const ptsInput = el('input', { class: 'input', type: 'number', value: t.points || 0, 'data-task-points': '' });
      const xpInput = el('input', { class: 'input', type: 'number', value: t.xp || 0, 'data-task-xp': '' });
      const coinsInput = el('input', { class: 'input', type: 'number', value: t.coins || 0, 'data-task-coins': '' });
      const bClass = el('input', { class: 'input', type: 'number', value: t.bonusClass || 0, 'data-bonus-class': '' });
      const bPts = el('input', { class: 'input', type: 'number', value: t.bonusPoints || 0, 'data-bonus-points': '' });
      const bXp = el('input', { class: 'input', type: 'number', value: t.bonusXp || 0, 'data-bonus-xp': '' });
      const bCoins = el('input', { class: 'input', type: 'number', value: t.bonusCoins || 0, 'data-bonus-coins': '' });
      const iconLibrary = iconPicker(iconInput, { nameInput, pointsInput: ptsInput });
      const iconFold = el('details', { class: 'rule-icon-fold' }, [el('summary', { text: '圖示選擇 · 點此展開' }), iconLibrary]);
      const iconButton = el('button', { type: 'button', class: 'rule-current-icon', 'aria-label': '選擇任務圖示', onclick: () => { iconFold.open = true; iconLibrary.scrollIntoView({ behavior: 'smooth', block: 'center' }); } }, [iconInput]);
      iconButton.appendChild(el('span', { class: 'rule-current-icon__image', text: iconInput.value }));
      iconInput.addEventListener('input', () => { const f = iconButton.querySelector('.rule-current-icon__image'); if (f) U.setIconText(f, iconInput.value); });
      const field = (label, input) => el('div', { class: 'field grow' }, [el('label', { class: 'field__label', text: label }), input]);

      const actions = [
        { label: '取消' },
        {
          label: '儲存', kind: 'primary',
          onClick: () => {
            const nm = nameInput.value.trim();
            if (!nm) { U.toast('請輸入任務名稱', 'warn'); return true; }
            if ((Number(targetInput.value) || 0) > S.get().students.length) U.toast('全班目標不能超過全班人數，已改成 ' + S.get().students.length + ' 人', 'warn');
            const patch = {
              icon: iconInput.value.trim() || '📌', title: nm,
              target: M.taskTarget({ target: Number(targetInput.value) || 0 }, S.get().students.length),
              points: Number(ptsInput.value) || 0, xp: Number(xpInput.value) || 0, coins: Number(coinsInput.value) || 0,
              bonusClass: Number(bClass.value) || 0, bonusPoints: Number(bPts.value) || 0, bonusXp: Number(bXp.value) || 0, bonusCoins: Number(bCoins.value) || 0,
            };
            if (isNew) { S.commit((d) => d.dailyTasks.push(Object.assign({ id: U.uid('dt'), doneBy: [], rewardedBy: [], done: 0 }, patch))); U.toast('已新增任務'); }
            else { S.commit((d) => Object.assign(d.dailyTasks.find((x) => x.id === t.id), patch)); U.toast('已更新任務'); }
          },
        },
      ];
      if (!isNew) {
        actions.unshift({
          label: '刪除', kind: 'danger',
          onClick: (close) => {
            close();
            U.confirmDialog('刪除這項任務？', '「' + t.title + '」會從今日任務移除。', '刪除').then((ok) => {
              if (!ok) return;
              S.commit((d) => { d.dailyTasks = d.dailyTasks.filter((x) => x.id !== t.id); });
              U.toast('已刪除任務', 'warn');
            });
            return true;
          },
        });
      }
      const modalHandle = U.modal({
        title: isNew ? '新增任務' : '編輯任務',
        body: el('div', { class: 'stack' }, [
          el('div', { class: 'rule-edit-heading task-edit-heading' }, [iconButton, field('名稱', nameInput), field('全班目標（人）', targetInput)]),
          el('div', { class: 'row rule-score-fields', style: { gap: '10px' } }, [field('課堂點數', ptsInput), field('寵物 XP', xpInput), field('金幣', coinsInput)]),
          el('p', { class: 'card__sub', text: '學生第一次被勾選完成時，會各自獲得上面設定的點數、XP、金幣（三項都是 0 就只記錄進度）；同一位學生不會重複加。' }),
          el('div', { class: 'field' }, [
            el('label', { class: 'field__label', text: '🎉 全班完成獎勵：今天到校的同學全部完成時，由最後一位完成的那一刻自動發放（每個任務每天一次）' }),
            el('div', { class: 'row rule-score-fields', style: { gap: '10px' } }, [field('班級分數', bClass), field('每人點數', bPts), field('每人 XP', bXp), field('每人金幣', bCoins)]),
          ]),
          iconFold,
          isNew ? null : el('div', { class: 'row', style: { gap: '8px', alignItems: 'center' } }, [
            el('span', { class: 'card__sub', style: { margin: 0 }, text: '排列順序' }),
            el('button', { type: 'button', class: 'btn btn--ghost btn--sm', 'data-task-move': 'up', text: '◀ 往前', onclick: () => moveTask(t.id, -1) }),
            el('button', { type: 'button', class: 'btn btn--ghost btn--sm', 'data-task-move': 'down', text: '往後 ▶', onclick: () => moveTask(t.id, 1) }),
          ]),
          isNew ? null : el('div', { class: 'row', style: { gap: '10px', alignItems: 'center', marginTop: '4px' } }, [
            el('span', { class: 'card__sub', style: { margin: 0 }, text: '目前已完成 ' + (t.doneBy || []).length + ' 人' }),
            el('button', {
              class: 'btn btn--ghost btn--sm', text: '👥 設定完成名單',
              onclick: () => { modalHandle.close(); openTaskStudentPicker(t, () => openEditTask(S.get().dailyTasks.find((x) => x.id === t.id), false)); },
            }),
          ]),
        ]),
        actions,
      });
    }

    /* 每天自動重設完成名單＋手動立即重設。重設只清名單與「已發獎勵」記錄，已經發出的點數不會收回。 */
    function taskResetBar() {
      const auto = !((S.get().settings || {}).dailyTaskAutoReset === false);
      return el('div', { class: 'row', style: { gap: '12px', flexWrap: 'wrap', alignItems: 'center', marginBottom: '12px' } }, [
        el('label', { class: 'row', style: { gap: '6px', cursor: 'pointer' } }, [
          el('input', { class: 'checkbox', type: 'checkbox', 'data-task-auto-reset': '', checked: auto ? 'checked' : null, onchange: (e) => S.commit((d) => { d.settings = d.settings || {}; d.settings.dailyTaskAutoReset = e.target.checked; }) }),
          el('span', { text: '每天自動重設完成名單（隔天第一次開啟時清空，同學可重新完成並再次獲得獎勵）' }),
        ]),
        el('button', { class: 'btn btn--ghost btn--sm', 'data-task-reset-now': '', text: '🔄 立即重設今天的名單', onclick: () => U.confirmDialog('重設今天的完成名單？', '所有任務的完成名單會清空；已經發出的點數不會收回，同學可以重新完成並再次獲得獎勵。', '重設').then((ok) => { if (ok) { S.resetDailyTasks(); U.toast('已重設今日任務名單'); } }) }),
      ]);
    }

    function taskCardGrid() {
      const s2 = S.get();
      const cards = (s2.dailyTasks || []).map((t) => el('button', Object.assign({ class: 'rule-btn', 'data-task-id': t.id, title: '點一下編輯，按住拖曳可以調整順序', onclick: () => openEditTask(t, false) }, dragHandlers(t.id, reorderTask)), [
        el('div', { class: 'rule-btn__emoji', text: t.icon }),
        el('div', { class: 'rule-btn__pts', text: (t.done || 0) + '/' + M.taskTarget(t, S.get().students.length) }),
        el('div', { class: 'rule-btn__label', text: t.title }),
        el('div', { class: 'rule-btn__sub', text: M.taskRewardText(t) }),
        M.taskBonusText(t) ? el('div', { class: 'rule-btn__sub', text: '🎉 全班完成：' + M.taskBonusText(t) }) : null,
      ])).concat([
        el('button', {
          class: 'rule-btn rule-btn--add', title: '新增任務',
          onclick: () => openEditTask({ icon: '📌', title: '', points: 0, xp: 2, coins: 0, target: S.get().students.length, done: 0 }, true),
        }, [el('div', { class: 'rule-btn__emoji', text: '＋' }), el('div', { class: 'rule-btn__label', text: '新增' })]),
      ]);
      return el('div', { class: 'rule-grid rule-grid--cols5' }, cards);
    }

    return el('div', {}, [
      pageHead('規則設定', '先在共用規則庫設定加扣分，再挑選網頁批次加點的常用快捷按鈕。',
        sectionJumpBar([
          { id: 'rules', label: '⭐ 共用規則庫' },
          { id: 'categories', label: '🏷️ 共用分類' },
          { id: 'toolbar', label: '⚡ 網頁快捷列' },
          { id: 'tasks', label: '📗 今日任務' },
          { id: 'shop', label: '🎁 兌換商店' },
        ])),
      el('div', { class: 'stack', style: { gap: '18px' } }, [
        sectionCard('rules', '加扣分規則庫（所有裝置共用）', '統一新增、編輯與刪除規則，設定點數、XP、金幣和分類。網頁、手機與桌面工具共用；新增後可在下方選擇是否加入網頁快捷列。', [
          el('button',{class:'btn btn--ghost',text:'📷 從截圖還原規則',onclick:()=>window.PetRecoverRules.open()}),
          ruleCardGrid(),
        ]),
        sectionCard('categories', '共用規則分類', '分類用於網頁規則篩選與桌面工具分頁；點卡片可改名、刪除，拖曳可排序。', [
          categoryCardGrid(),
        ]),
        batchShortcutSettingsCard(),
        sectionCard('tasks', '今日任務', '點卡片可以編輯圖示、名稱、全班目標（拖曳卡片可調整順序），以及完成後的課堂點數、寵物 XP、金幣，還能設定「全班完成獎勵」（最後一位完成時自動發班級分數與每人獎勵）；完成名單請到批次加點快捷列「今日任務」勾選，學生第一次被勾選時自動加分。', [
          taskResetBar(),
          taskCardGrid(),
        ]),
        sectionCard('shop', '兌換商店', '學生用課堂點數兌換；點卡片可以編輯。想要更多創意獎勵，按「加入獎勵包」。', [
          el('button', { class: 'btn btn--ghost', text: '🎁 加入獎勵包（福利卡／音樂班）', 'data-shop-packs': '', onclick: openShopPacks }),
          shopCardGrid(),
        ]),
      ]),
    ]);
  }

  /* ================= 班級設定 ================= */
  function pageSettings() {
    const s = S.get();

    /* ---- 班級資訊與共同任務 ---- */
    const ci = s.classInfo;
    const info = (key, label, type) => el('div', { class: 'field' }, [
      el('label', { class: 'field__label', text: label }),
      el('input', {
        class: 'input', type: type || 'text', value: ci[key] || '',
        oninput: (e) => {
          S.commit((d) => { d.classInfo[key] = e.target.value; }, { silent: true });
          renderTopbar();
          const t = $('.page-title');
          if (t) t.textContent = S.get().classInfo.teacher + ' 的 ' + S.get().classInfo.className;
        },
      }),
    ]);
    const mission = s.classMission;
    const mUpd = (patch) => S.commit((d) => Object.assign(d.classMission, patch), { silent: true });

    const classInfoCard = card('🏫 班級資訊與共同任務', null, [
      el('div', { class: 'stack' }, [
        info('school', '學校'), info('className', '班級'), info('teacher', '老師'), info('term', '篇章名稱'),
        el('div', { class: 'field' }, [
          el('label', { class: 'field__label', text: '共同任務名稱' }),
          el('input', { class: 'input', value: mission.title, onchange: (e) => mUpd({ title: e.target.value }) }),
        ]),
        el('div', { class: 'row', style: { gap: '10px' } }, [
          el('div', { class: 'field grow' }, [
            el('label', { class: 'field__label', text: '目前進度' }),
            el('input', { class: 'input', type: 'number', value: mission.progress, onchange: (e) => mUpd({ progress: Number(e.target.value) || 0 }) }),
          ]),
          el('div', { class: 'field grow' }, [
            el('label', { class: 'field__label', text: '目標點數' }),
            el('input', { class: 'input', type: 'number', value: mission.target, onchange: (e) => mUpd({ target: Number(e.target.value) || 1 }) }),
          ]),
        ]),
        el('div', { class: 'field' }, [
          el('label', { class: 'field__label', text: '完成獎勵' }),
          el('input', { class: 'input', value: mission.reward || '', onchange: (e) => mUpd({ reward: e.target.value }) }),
        ]),
        el('p', { class: 'card__sub', text: '以上欄位邊打邊存，不需另外按儲存。' }),
      ]),
    ]);

    /* ---- 小隊寶箱：小隊點數集滿門檻就能開箱，領全隊獎勵 ---- */
    const settingsUpd = (patch) => S.commit((d) => { d.settings = d.settings || {}; Object.assign(d.settings, patch); }, { silent: true });

    function openEditPrize(p, isNew) {
      const nameInput = el('input', { class: 'input grow', value: p.name || '', placeholder: '獎品名稱' });
      const iconInput = el('input', { class: 'input', value: p.icon || '🎁', style: { maxWidth: '64px', textAlign: 'center', fontSize: '20px', flexShrink: '0' } });
      const field = (label, input) => el('div', { class: 'field grow' }, [el('label', { class: 'field__label', text: label }), input]);
      const actions = [
        { label: '取消' },
        {
          label: '儲存', kind: 'primary',
          onClick: () => {
            const nm = nameInput.value.trim();
            if (!nm) { U.toast('請輸入獎品名稱', 'warn'); return true; }
            const patch = { icon: iconInput.value.trim() || '🎁', name: nm };
            if (isNew) { S.commit((d) => d.chestPrizes.push(Object.assign({ id: U.uid('cp') }, patch))); U.toast('已新增獎品'); }
            else { S.commit((d) => Object.assign(d.chestPrizes.find((x) => x.id === p.id), patch)); U.toast('已更新獎品'); }
          },
        },
      ];
      if (!isNew) {
        actions.unshift({
          label: '刪除', kind: 'danger',
          onClick: (close) => {
            close();
            S.commit((d) => { d.chestPrizes = d.chestPrizes.filter((x) => x.id !== p.id); });
            U.toast('已刪除獎品', 'warn');
            return true;
          },
        });
      }
      U.modal({
        title: isNew ? '新增抽獎獎品' : '編輯抽獎獎品',
        body: el('div', { class: 'stack' }, [
          el('div', { class: 'row', style: { gap: '10px' } }, [iconInput, field('名稱', nameInput)]),
          iconPicker(iconInput),
        ]),
        actions,
      });
    }

    function prizeGrid() {
      const s2 = S.get();
      const cards = (s2.chestPrizes || []).map((p) => el('button', { class: 'rule-btn', onclick: () => openEditPrize(p, false) }, [
        el('div', { class: 'rule-btn__emoji', text: p.icon }),
        el('div', { class: 'rule-btn__label', text: p.name }),
      ])).concat([
        el('button', {
          class: 'rule-btn rule-btn--add', title: '新增獎品',
          onclick: () => openEditPrize({ icon: '🎁', name: '' }, true),
        }, [el('div', { class: 'rule-btn__emoji', text: '＋' }), el('div', { class: 'rule-btn__label', text: '新增' })]),
      ]);
      return el('div', { class: 'rule-grid rule-grid--cols5' }, cards);
    }

    const chestCard = card('🎁 小隊寶箱', '小隊目前點數（成員點數加總）每集滿一個門檻，隊上任何一人就能開箱，全隊每人都拿得到獎勵；開箱不會扣掉小隊的點數。', [
      el('div', { class: 'stack' }, [
        el('div', { class: 'field' }, [
          el('label', { class: 'field__label', text: '每集滿多少點開一次箱' }),
          el('input', { class: 'input', type: 'number', value: s.settings.groupChestStep, onchange: (e) => settingsUpd({ groupChestStep: Math.max(1, Number(e.target.value) || 100) }) }),
        ]),
        el('div', { class: 'row', style: { gap: '10px' } }, [
          el('div', { class: 'field grow' }, [
            el('label', { class: 'field__label', text: '開箱時每人得到的金幣' }),
            el('input', { class: 'input', type: 'number', value: s.settings.groupChestCoins, onchange: (e) => settingsUpd({ groupChestCoins: Number(e.target.value) || 0 }) }),
          ]),
          el('div', { class: 'field grow' }, [
            el('label', { class: 'field__label', text: '開箱時每人得到的點數' }),
            el('input', { class: 'input', type: 'number', value: s.settings.groupChestPoints, onchange: (e) => settingsUpd({ groupChestPoints: Number(e.target.value) || 0 }) }),
          ]),
        ]),
        el('p', { class: 'card__sub', text: '以上欄位邊打邊存，不需另外按儲存；學生端在「小隊一起走」會看到寶箱集滿、可以開箱的按鈕。' }),
        el('div', { class: 'field', style: { marginTop: '6px' } }, [
          el('label', { class: 'field__label', text: '每開滿幾次寶箱，可以多抽一次獎' }),
          el('input', { class: 'input', type: 'number', value: s.settings.groupChestLotteryEvery, onchange: (e) => settingsUpd({ groupChestLotteryEvery: Math.max(1, Number(e.target.value) || 5) }) }),
        ]),
        el('div', { class: 'field' }, [
          el('label', { class: 'field__label', text: '🎰 抽獎獎品（點卡片可以編輯／刪除）' }),
          prizeGrid(),
        ]),
        el('p', { class: 'card__sub', text: '抽獎只是隨機公布一個獎品名稱，實際獎品要老師自己發放，系統不會自動發點數或東西。抽獎按鈕在「學生與小組」頁的小隊卡片上。' }),
      ]),
    ]);

    /* ---- 老師後台密碼：密碼存在這台瀏覽器（localStorage），不是帳號系統，
       只是擋掉學生隨手打開 teacher.html 就能進來的情況 ---- */
    function openChangePassword() {
      const oldInput = el('input', { class: 'input', type: 'password', placeholder: '目前密碼' });
      const newInput = el('input', { class: 'input', type: 'password', placeholder: '新密碼（至少 4 個字）' });
      const newInput2 = el('input', { class: 'input', type: 'password', placeholder: '再輸入一次新密碼' });
      U.modal({
        title: '更改老師後台密碼',
        body: el('div', { class: 'stack' }, [oldInput, newInput, newInput2]),
        actions: [
          { label: '取消' },
          {
            label: '更改', kind: 'primary',
            onClick: (close) => {
              if (!window.TeacherAuth) { U.toast('密碼功能沒有載入成功', 'error'); return true; }
              if (newInput.value.length < 4) { U.toast('新密碼至少要 4 個字', 'warn'); return true; }
              if (newInput.value !== newInput2.value) { U.toast('兩次輸入的新密碼不一樣', 'warn'); return true; }
              window.TeacherAuth.checkPassword(oldInput.value).then((ok) => {
                if (!ok) { U.toast('目前密碼不正確', 'error'); return; }
                window.TeacherAuth.setPassword(newInput.value).then(() => { U.toast('已更改密碼'); close(); });
              });
              return true;
            },
          },
        ],
      });
    }
    const authCard = card('🔒 老師後台密碼', '密碼存在這台瀏覽器裡，不是真正的帳號系統；換一台電腦要重新設定，忘記密碼只能清除重設（不會動到班級資料）。', [
      el('div', { class: 'row', style: { gap: '10px', flexWrap: 'wrap' } }, [
        el('button', { class: 'btn btn--ghost', text: '🔑 更改密碼', onclick: openChangePassword }),
        el('button', {
          class: 'btn btn--ghost', text: '🔒 立刻鎖定（下次要重新輸入密碼）',
          onclick: () => { if (window.TeacherAuth) window.TeacherAuth.lockNow(); },
        }),
        el('button', {
          class: 'btn btn--danger', text: '🗑️ 清除密碼',
          onclick: () => U.confirmDialog('清除密碼', '清除後，下次打開老師後台會要求重新設定一組新密碼；不會影響班級資料。', '清除').then((ok) => {
            if (!ok || !window.TeacherAuth) return;
            window.TeacherAuth.clearPassword();
            U.toast('已清除密碼', 'warn');
          }),
        }),
      ]),
    ]);

    /* ---- 重設點數／重新開始 ---- */
    const resetCard = card('🔄 重設點數 / 重新開始', '新學期可以清空點數，保留學生名單。', [
      el('div', { class: 'row', style: { gap: '10px', flexWrap: 'wrap' } }, [
        el('button', { class: 'btn btn--danger', text: '清空點數（保留名單）', onclick: () => {
          const storyWarn = S.get().storyline && S.get().storyline.active
            ? '「星野主線」的啟用狀態與五關進度也會一起被清空，之後要重新啟用才能繼續累積篇章星光。'
            : '';
          U.confirmDialog('清空點數', '所有點數、金幣、經驗與紀錄都會歸零，學生名單、分組、共用規則、分類及其他設定保留。' + storyWarn, '清空').then((ok) => {
            if (!ok) return;
            S.resetAll(true); U.toast('已重設', 'warn'); render();
          });
        } }),
        el('button', { class: 'btn btn--danger', text: '完全重設（回到示範資料）', onclick: () => {
          U.confirmDialog('完全重設', '會回到內建的示範班級資料，此動作無法復原。', '重設').then((ok) => {
            if (!ok) return;
            S.resetAll(false); U.toast('已重設為示範資料', 'warn'); render();
          });
        } }),
      ]),
    ]);

    return el('div', {}, [
      pageHead('班級設定', '班級資訊與共同任務的故事線，還有重設選項都放在這裡。'),
      el('div', { class: 'set-grid' }, [classInfoCard, chestCard, authCard, resetCard]),
    ]);
  }

  function openRuleSection(id) {
    collapsedSections[id] = false;
    go('rules');
    const node = document.getElementById('sec-' + id);
    if (node) node.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function batchShortcutSettingsCard() {
    const s = S.get();
    /* ---- 批次加點底部工具列的項目 ---- */
    const allTools = M.TOOLBAR_TOOLS.map((t) => ({ id: t.id, icon: t.icon, label: t.label }))
      .concat(s.rules.map((r) => ({ id: r.id, icon: r.icon, label: r.label + '（' + (r.points >= 0 ? '+' : '') + r.points + ' 點）' })));
    const order = (Array.isArray(s.toolbar) ? s.toolbar : M.DEFAULT_TOOLBAR).filter((id) => allTools.some((t) => t.id === id));
    const hidden = allTools.filter((t) => order.indexOf(t.id) < 0).map((t) => t.id);

    function moveToolbar(idx, dir) {
      S.commit((d) => {
        const arr = order.slice();
        const j = idx + dir;
        if (j < 0 || j >= arr.length) return;
        const tmp = arr[idx]; arr[idx] = arr[j]; arr[j] = tmp;
        d.toolbar = arr;
      });
    }
    function hideToolbarItem(idx) {
      S.commit((d) => {
        const arr = order.slice();
        arr.splice(idx, 1);
        d.toolbar = arr;
      });
    }
    function showToolbarItem(id) {
      S.commit((d) => {
        const arr = order.slice();
        arr.push(id);
        d.toolbar = arr;
      });
    }

    return sectionCard('toolbar', '網頁批次加點快捷列', '選擇網頁「批次加點」下方要放的常用規則與課堂工具；前 6 個直接顯示，其餘收在「更多」。移出快捷列會保留規則庫與桌面工具的規則。', [
      el('div', { class: 'stack' }, order.map((id, idx) => {
        const tool = allTools.find((t) => t.id === id);
        if (!tool) return null;
        return el('div', { class: 'rule-edit' }, [
          el('span', { class: 'rule-edit__icon', text: tool.icon }),
          el('span', { class: 'grow', text: tool.label + (idx < 6 ? '（直接顯示）' : '（更多）') }),
          el('button', { class: 'btn btn--ghost btn--sm', text: '▲', title: '上移', onclick: () => moveToolbar(idx, -1) }),
          el('button', { class: 'btn btn--ghost btn--sm', text: '▼', title: '下移', onclick: () => moveToolbar(idx, 1) }),
          el('button', { class: 'btn btn--danger btn--sm', text: '移出快捷列', onclick: () => hideToolbarItem(idx) }),
        ]);
      })),
      hidden.length ? el('p', { class: 'card__sub', style: { marginTop: '14px' }, text: '可加入快捷列的規則與工具：' }) : null,
      hidden.length ? el('div', { class: 'stack' }, hidden.map((id) => {
        const tool = allTools.find((t) => t.id === id);
        if (!tool) return null;
        return el('div', { class: 'rule-edit' }, [
          el('span', { class: 'rule-edit__icon', text: tool.icon }),
          el('span', { class: 'grow', text: tool.label }),
          el('button', { class: 'btn btn--green btn--sm', text: '＋ 加入快捷列', onclick: () => showToolbarItem(id) }),
        ]);
      })) : null,
    ]);

  }

  /* ================= 系統設定 ================= */
  function pageSystemSettings() {
    const s = S.get();

    /* 顯示選項預設收合；快捷列僅保留導向規則設定的入口。 */
    ['display'].forEach((id) => {
      if (!(id in collapsedSections)) collapsedSections[id] = true;
    });

    /* ---- 顯示設定 ---- */
    const setUpd = (key, val) => S.commit((d) => { d.settings = d.settings || {}; d.settings[key] = val; });

    function radioRow(key, options, fallback) {
      const current = (s.settings && s.settings[key]) || fallback;
      return el('div', { class: 'tag-toggle' }, options.map((o) =>
        el('button', { class: current === o.id ? 'is-on' : '', text: o.label, onclick: () => setUpd(key, o.id) })
      ));
    }

    function checkRow(key, label, defaultVal) {
      const current = s.settings && key in s.settings ? s.settings[key] : defaultVal;
      return el('label', { class: 'row', style: { gap: '8px', cursor: 'pointer', marginTop: '6px' } }, [
        el('input', { class: 'checkbox', type: 'checkbox', checked: current ? 'checked' : null, onchange: (e) => setUpd(key, e.target.checked) }),
        el('span', { style: { fontSize: '13.5px' }, text: label }),
      ]);
    }

    /* 一個開關搭配一個數量：開關決定要不要連動，數量決定連動時固定加多少
       （像規則一樣先設定好，之後「全班加分」重複套用，不用每次重新輸入） */
    function linkRow(boolKey, amountKey, label, unit, defaultAmount) {
      const boolCurrent = s.settings && boolKey in s.settings ? s.settings[boolKey] : false;
      const amountCurrent = s.settings && s.settings[amountKey] != null ? s.settings[amountKey] : defaultAmount;
      return el('div', { class: 'row', style: { gap: '8px', alignItems: 'center', marginTop: '6px', flexWrap: 'wrap' } }, [
        el('label', { class: 'row', style: { gap: '8px', cursor: 'pointer', margin: 0 } }, [
          el('input', { class: 'checkbox', type: 'checkbox', checked: boolCurrent ? 'checked' : null, onchange: (e) => setUpd(boolKey, e.target.checked) }),
          el('span', { style: { fontSize: '13.5px' }, text: label }),
        ]),
        el('span', { class: 'muted', style: { fontSize: '12px' }, text: '每次' }),
        el('input', {
          class: 'input', type: 'number', value: amountCurrent, style: { maxWidth: '80px' },
          onchange: (e) => setUpd(amountKey, Number(e.target.value) || 0),
        }),
        el('span', { class: 'muted', style: { fontSize: '12px' }, text: unit }),
      ]);
    }

    /* 多選標籤：可以同時勾選好幾個選項；選「不顯示」會清空其他選項，反之亦然 */
    function multiCheckRow(key, options, defaultArr) {
      const current = (s.settings && Array.isArray(s.settings[key]) && s.settings[key].length) ? s.settings[key] : defaultArr;
      return el('div', { class: 'tag-toggle' }, options.map((o) => {
        const active = current.indexOf(o.id) >= 0;
        return el('button', {
          class: active ? 'is-on' : '',
          text: o.label,
          onclick: () => {
            let next;
            if (o.id === 'none') {
              next = active ? [] : ['none'];
            } else {
              next = active ? current.filter((x) => x !== o.id) : current.filter((x) => x !== 'none').concat([o.id]);
            }
            setUpd(key, next);
          },
        });
      }));
    }

    const sizeRow = el('div', { class: 'tag-toggle' }, Object.keys(AVATAR_SIZES).map((id) => {
      const active = Math.round((s.settings && s.settings.avatarCardSize) || 84) === AVATAR_SIZES[id];
      return el('button', {
        class: active ? 'is-on' : '',
        text: AVATAR_SIZE_LABELS[id] + '（' + AVATAR_SIZES[id] + 'px）',
        onclick: () => setUpd('avatarCardSize', AVATAR_SIZES[id]),
      });
    }));

    const displayCard = sectionCard('display', '🎨 批次加點頁面設定', '調整批次加點頁的顯示方式，改完立即生效（參考 ClassDojo 的 Display 設定整理）。', [
      el('div', { class: 'stack' }, [
        el('div', { class: 'field' }, [el('label', { class: 'field__label', text: '學生頭像大小（常用檔位，想要更精細可以到「批次加點」頁上方拉桿調整）' }), sizeRow]),
        el('div', { class: 'field' }, [
          el('label', { class: 'field__label', text: '頭像外框' }),
          checkRow('avatarFrame', '顯示圓形外框（關閉後只放大圖片本身，外框不會跟著變大）', true),
        ]),
        el('div', { class: 'field' }, [
          el('label', { class: 'field__label', text: '學生排序方式' }),
          radioRow('studentOrder', [{ id: 'no', label: '依座號' }, { id: 'name', label: '依姓名' }], 'no'),
        ]),
        el('div', { class: 'field' }, [
          el('label', { class: 'field__label', text: '頭像徽章顯示內容（可複選，第一個會顯示在圓形徽章上，其餘顯示在名字下方）' }),
          multiCheckRow('avatarBadgeStats', [
            { id: 'points', label: '課堂點數' }, { id: 'coins', label: '金幣' },
            { id: 'level', label: '寵物等級' }, { id: 'none', label: '不顯示' },
          ], ['points']),
        ]),
        el('div', { class: 'field' }, [
          el('label', { class: 'field__label', text: '學生名稱顯示' }),
          checkRow('showStudentNo', '在姓名前顯示座號（例如：01 陳語晴）', true),
        ]),
        el('div', { class: 'field' }, [
          el('label', { class: 'field__label', text: '加點提示訊息' }),
          checkRow('notifyAward', '加點時顯示提示訊息', true),
          checkRow('notifyDeduct', '扣點時顯示提示訊息', true),
        ]),
        el('div', { class: 'field' }, [
          el('label', { class: 'field__label', text: '加點音效' }),
          checkRow('soundAward', '加點時播放音效', false),
          checkRow('soundDeduct', '扣點時播放音效', false),
        ]),
        el('div', { class: 'field' }, [
          el('label', { class: 'field__label', text: '浮動加點選單' }),
          checkRow('showBatchBar', '在批次加點頁選了學生後，切到其他頁面時，畫面下方顯示浮動的快速加點選單', true),
        ]),
        el('div', { class: 'field' }, [
          el('label', { class: 'field__label', text: '全班加分是否連動個人數值' }),
          el('p', { class: 'card__sub', style: { marginTop: '0' }, text: '「班級總覽」的全班加分卡片，班級分數一律是獨立的數字；勾選以下項目，加全班分數時會「額外」用這裡設定的數量，同時套用到每位沒請假的學生身上。' }),
          linkRow('classScoreLinkPoints', 'classScoreLinkPointsAmount', '同時連動每位學生的課堂點數', '點', 1),
          linkRow('classScoreLinkXp', 'classScoreLinkXpAmount', '同時連動每位學生的寵物 XP', 'XP', 2),
          linkRow('classScoreLinkCoins', 'classScoreLinkCoinsAmount', '同時連動每位學生的金幣', '枚', 1),
        ]),
      ]),
    ]);

    const toolbarCard = card('網頁批次加點快捷列', '快捷列已集中到「規則設定」管理。這裡的顯示設定與規則庫分開儲存。', [
      el('p', { class: 'card__sub', text: '快捷列只決定網頁批次加點下方的常用按鈕與順序；名稱、點數、XP、金幣和分類統一到規則庫修改。桌面工具依分類顯示全部規則。' }),
      el('button', { class: 'btn btn--primary', text: '設定網頁快捷列 →', onclick: () => openRuleSection('toolbar') }),
    ]);

    return el('div', {}, [
      pageHead('系統設定', '調整頁面顯示、提示音效與加分連動。加扣分規則及網頁快捷列統一到「規則設定」管理。',
        sectionJumpBar([{ id: 'display', label: '🎨 批次加點頁面設定' }])),
      el('div', { class: 'stack', style: { gap: '18px' } }, [card('🖥️ 桌面小工具啟動資料夾','上方快速加點使用網頁；PC 的浮動星星開最新版桌面工具，手機與平板則開遙控器。',[el('p',{class:'muted',text:'按下方按鈕，在 Windows 視窗選擇 EXE 所在資料夾。路徑只存本機，不會上傳；之後放入新版 EXE，啟動器會依版本號挑選最新一份。第一次請先執行 1.13.0 以上桌面工具。'}),el('div',{class:'row',style:{gap:'8px',flexWrap:'wrap'}},[el('a',{class:'btn btn--primary',href:'classpet://launcher',text:'設定／選擇桌面工具資料夾'}),el('a',{class:'btn btn--ghost',href:'classpet://open',text:'測試開啟最新版'})])]),card('📱 連接手機','配對手機、設定教材捷徑與桌面電子書，統一在這裡管理。',[el('div',{class:'row',style:{gap:'8px',flexWrap:'wrap'}},[el('button',{id:'connectPhoneSettings',class:'btn btn--primary',text:'連接手機／顯示 QR code',onclick:()=>window.PetPhoneRemote.openPair()}),el('button',{id:'remoteShortcutSettings',class:'btn btn--ghost',text:'設定教材捷徑',onclick:()=>window.PetRemoteShortcuts.settings()}),el('a',{class:'btn btn--ghost',href:'classpet://ebooks',text:'開啟桌面手機控制設定'})]),el('p',{class:'muted',text:'雲端只更新 Code.gs，不需要 Index.html。儲存後更新原部署的版本，沿用原本網址。'}),el('button',{class:'btn btn--ghost',text:'複製新版 Apps Script／查看步驟',onclick:()=>window.PetPhoneRemote.backendHelp('更新 Code.gs 後即可啟用手機與電子書控制。')})]),displayCard, toolbarCard]),
    ]);
  }

  /* ================= 資料與同步 ================= */
  function pageSync() {
    const cfg = S.getConfig();
    const urlInput = el('input', { class: 'input', value: cfg.sheetUrl || '', placeholder: 'https://script.google.com/macros/s/..../exec' });
    const keyInput = el('input', { class: 'input', value: cfg.classKey || 'default', placeholder: '班級代號，例如 501' });
    const status = el('div', { class: 'pill ' + (cfg.mode === 'sheet' ? '' : 'pill--gray'), text: cfg.mode === 'sheet' ? '☁️ 雲端模式' : '💻 本機模式' });

    const fileInput = el('input', { type: 'file', accept: '.json', class: 'hide', onchange: (e) => {
      const f = e.target.files[0];
      if (!f) return;
      const reader = new FileReader();
      reader.onload = () => {
        try { S.importJson(reader.result); U.toast('已匯入備份'); }
        catch (err) { U.toast('匯入失敗：' + err.message, 'error'); }
      };
      reader.readAsText(f);
    } });

    return el('div', {}, [
      pageHead('資料與同步', '選擇資料要存在這台裝置，或同步到你的 Google 試算表。', status),
      el('div', { class: 'set-grid' }, [
        card('Google Sheets 同步', '電腦、手機、平板都連到同一份試算表，資料即時同步。', [
          el('div', { class: 'stack' }, [
            el('div', { class: 'field' }, [el('label', { class: 'field__label', text: 'Apps Script 網頁應用程式網址' }), urlInput]),
            el('div', { class: 'field' }, [el('label', { class: 'field__label', text: '班級代號（同一份試算表可放多個班級）' }), keyInput]),
            el('div', { class: 'row', style: { gap: '10px', flexWrap: 'wrap' } }, [
              el('button', { class: 'btn btn--green', text: '🔗 連線並同步', onclick: () => {
                const url = urlInput.value.trim();
                if (!/^https:\/\/script\.google\.com\//.test(url)) return U.toast('請貼上 Apps Script 的 /exec 網址', 'warn');
                U.toast('連線中…');
                S.connectSheet(url, keyInput.value.trim())
                  .then(() => { if (!S.getConflict()) U.toast('已連線 Google Sheets'); render(); })
                  .catch((err) => U.toast(err.message, 'error'));
              } }),
              el('button', { class: 'btn btn--ghost', text: '🔄 立即同步', onclick: () => S.pullRemote().then(() => { if (!S.getConflict()) U.toast('已同步'); else window.PetSyncConflict.open(); render(); }).catch((e) => U.toast(e.message, 'error')) }),
              el('button', { class: 'btn btn--ghost', text: '⚖️ 比對雲端，選擇載入或覆蓋', 'data-sync-review': '', onclick: () => S.reviewCloud().then((differs) => { if (!differs) U.toast('這台和雲端的資料一致'); }).catch((e) => U.toast(e.message, 'error')) }),
              el('button', { class: 'btn btn--ghost', text: '💻 改回本機模式', onclick: () => { S.useLocal(); U.toast('已切換為本機模式'); render(); } }),
            ]),
            el('div', { class: 'card card--flat', style: { background: 'var(--bg-soft)' } }, [
              el('b', { text: '設定步驟' }),
              el('ol', { class: 'muted', style: { fontSize: '13.5px', lineHeight: '1.9', paddingLeft: '20px', margin: '8px 0 0' } }, [
                el('li', { text: '建立一份新的 Google 試算表。' }),
                el('li', { text: '點「擴充功能 → Apps Script」，把專案資料夾裡 apps-script/Code.gs 的內容整份貼上。' }),
                el('li', { text: '點「部署 → 新增部署作業 → 類型選「網頁應用程式」。' }),
                el('li', { text: '執行身分選「我」，存取權限選「任何人」，然後部署並複製 /exec 網址。' }),
                el('li', { text: '把網址貼到上面欄位，按「連線並同步」。' }),
              ]),
            ]),
          ]),
        ]),
        card('被覆蓋前的自動備份', '兩邊資料不一樣、您選擇保留其中一份時，另一份會存在這台電腦（最多 3 份）。', [window.PetSyncConflict.backupList()]),
        card('備份與還原', '匯出的 JSON 可以存到雲端硬碟，換電腦時再匯入；清空點數或完全重設請到「班級設定」頁。', [
          el('div', { class: 'row', style: { gap: '10px', flexWrap: 'wrap' } }, [
            el('button', { class: 'btn btn--primary', text: '⬇ 匯出 JSON 備份', onclick: () => {
              U.download('班級寵物_' + U.todayKey() + '.json', S.exportJson());
              U.toast('已匯出備份');
            } }),
            el('button', { class: 'btn btn--ghost', text: '⬆ 匯入備份', onclick: () => fileInput.click() }),
            fileInput,
          ]),
        ]),
      ]),
    ]);
  }

  /* ================= 使用說明 ================= */
  function guidePageCard(icon, title, desc) {
    return el('div', { class: 'guide-page-card' }, [
      el('span', { class: 'guide-page-card__icon', text: icon }),
      el('div', {}, [
        el('div', { class: 'guide-page-card__title', text: title }),
        el('div', { class: 'guide-page-card__desc', text: desc }),
      ]),
    ]);
  }

  function guideCoinCard(icon, title, desc, points) {
    return el('div', { class: 'guide-coin-card' }, [
      el('div', { class: 'guide-coin-card__icon', text: icon }),
      el('div', { class: 'guide-coin-card__title', text: title }),
      el('div', { class: 'guide-coin-card__desc', text: desc }),
      points && points.length
        ? el('ul', { class: 'guide-coin-card__list' }, points.map((p) => el('li', { text: p })))
        : null,
    ]);
  }

  function qaItem(q, a) {
    return el('div', { class: 'qa-item' }, [
      el('div', { class: 'qa-item__q', text: '❓ ' + q }),
      el('div', { class: 'qa-item__a', text: a }),
    ]);
  }

  function pageGuide() {
    const s = S.get();

    const pageList = [
      ['🗺️', '班級總覽', '看今日加點、班級動態，直接勾選學生用常用規則加點。'],
      ['⭐', '批次加點', '一次選整班或整組學生，套用同一個規則或自訂點數。'],
      ['👥', '學生與小組', '管理學生名單、分組，或用文字批次匯入整班名單。'],
      ['🐾', '寵物總覽', '查看全班寵物的種類分布與成長狀況。'],
      ['💬', '訊息管理', '發公告或獎勵訊息給全班、小組或指定學生，附加的金幣星光要學生自己按領取。'],
      ['🏆', '排行榜', '課堂點數、本週進步、寵物等級與小隊總點數排行。'],
      ['🎲', '課堂小工具', '隨機抽點與課堂計時器，適合投影在教室螢幕上。'],
      ['⚙️', '班級設定', '顯示樣式、班級資訊、批次加點工具列、重設點數都在這裡。'],
      ['🌟', '星野主線', '設定合作闖關的故事關卡，發放身分路線獎勵。'],
      ['⏱️', '點數紀錄', '每一筆加扣點都有紀錄，加錯了可以撤銷或直接編輯。'],
      ['🎁', '兌換管理', '學生在前台用點數兌換獎勵後，在這裡確認發放。'],
      ['🛡️', '規則設定', '管理所有裝置共用的加扣分規則庫、分類，以及網頁批次加點快捷列。'],
      ['🐾', '寵物設定', '寵物種類、造型圖片、等級門檻、身分路線與收藏設定都在這裡。'],
      ['🏅', '徽章管理', '設定徽章的名稱、圖片與解鎖條件，查看全班解鎖情況。'],
      ['🛠️', '系統設定', '設定顯示樣式、提示與音效；快捷列請到「規則設定 → 網頁快捷列」。'],
      ['☁️', '資料與同步', '選擇資料存在本機或同步到 Google 試算表，並可備份。'],
    ];

    const stageTrack = el('div', { class: 'stage-track' }, M.STAGES.map((st) =>
      el('div', { class: 'stage-step' }, [
        el('div', { class: 'stage-step__badge', text: st.badge }),
        el('div', { class: 'stage-step__name', text: st.name }),
        el('div', { class: 'stage-step__lv', text: 'Lv.' + st.minLevel + ' 起' }),
      ])
    ));

    const cosmeticGrid = el('div', { class: 'guide-mini-grid' }, M.COSMETICS.map((c) =>
      el('div', { class: 'guide-mini-item' }, [
        el('span', { style: { fontSize: '20px' }, text: c.emoji }),
        el('div', { class: 'grow' }, [
          el('div', { style: { fontWeight: 700, fontSize: '13.5px' }, text: c.name }),
          el('div', { class: 'muted', style: { fontSize: '12px' }, text: 'Lv.' + c.unlockLevel + ' 解鎖・🪙 ' + c.cost }),
        ]),
      ])
    ));

    const badgeGrid = el('div', { class: 'guide-mini-grid' }, (s.badgeDefs || []).map((b) =>
      el('div', { class: 'guide-mini-item' }, [
        M.badgeFace(b, 20),
        el('div', { class: 'grow' }, [
          el('div', { style: { fontWeight: 700, fontSize: '13.5px' }, text: b.name }),
          el('div', { class: 'muted', style: { fontSize: '12px' }, text: b.desc }),
        ]),
      ])
    ));

    const ruleGrid = el('div', { class: 'guide-mini-grid' }, s.rules.map((r) =>
      el('div', { class: 'guide-mini-item' }, [
        el('span', { style: { fontSize: '20px' }, text: r.icon }),
        el('div', { class: 'grow' }, [
          el('div', { style: { fontWeight: 700, fontSize: '13.5px' }, text: r.label }),
          el('div', { class: 'muted', style: { fontSize: '12px' }, text: (r.points > 0 ? '+' : '') + r.points + ' 點・' + (r.xp || 0) + ' XP・' + (r.coins || 0) + ' 金幣' }),
        ]),
      ])
    ));

    return el('div', {}, [
      pageHead('使用說明', '第一次使用嗎？這裡整理了系統的運作方式與各項功能，幫助你快速上手。'),

      card('📚 各頁面功能導覽', '左側選單每個項目在做什麼，一次看懂。', [
        el('div', { class: 'guide-page-grid' }, pageList.map((p) => guidePageCard(p[0], p[1], p[2]))),
      ]),

      card('🌟 三種點數的意義', '課堂點數、寵物 XP、金幣互不相同，各有各的用途。', [
        el('div', { class: 'guide-coin-grid' }, [
          guideCoinCard('⭐', '課堂點數 Points', '代表學生課堂表現的累積成績，會顯示在排行榜，也是兌換商店獎勵的貨幣。', [
            '透過「加點規則」或自訂點數取得',
            '可在「兌換管理」的商店中使用',
            '加錯了到「點數紀錄」撤銷或編輯即可回沖',
          ]),
          guideCoinCard('🧪', '寵物 XP', '專門用來養成學生的寵物，累積到門檻會讓寵物升級、進入下一個成長階段。', [
            '加點時通常會同時獲得（規則可自訂）',
            '學生也能用金幣「餵食」寵物換取額外 XP',
            '升級可解鎖新造型與相關徽章',
          ]),
          guideCoinCard('🪙', '金幣 Coins', '額外的獎勵貨幣，主要在學生前台用來裝扮寵物，不影響排行榜名次。', [
            '透過加點規則附贈取得',
            '可用來餵食寵物或解鎖造型',
            '和課堂點數、XP 各自累積、互不相減',
          ]),
        ]),
      ]),

      card('🐣 寵物如何升級', '每個學生的寵物都用累積 XP 換算等級：升到下一級所需 XP＝20＋（目前等級－1）×10，等級越高需要越多 XP。', [
        stageTrack,
      ]),

      card('🎀 造型解鎖條件', '造型需要「等級」與「金幣」同時達到才能解鎖，解鎖後可在學生前台裝備。', [cosmeticGrid]),

      card('🏅 徽章圖鑑', '徽章會依照學生的表現自動解鎖，達成條件時系統會自動加上，不需要手動設定。', [badgeGrid]),

      card('⚡ 目前班級的加點規則', '以下是目前設定的規則內容，可以到「規則設定」調整。', [
        ruleGrid,
        el('div', { style: { marginTop: '12px' } }, [
          el('button', { class: 'btn btn--ghost btn--sm', text: '前往規則設定', onclick: () => go('rules') }),
        ]),
      ]),

      card('💡 常見問題', null, [
        qaItem('加錯點數怎麼辦？', '到「點數紀錄」找到那一筆，按「撤銷」會把點數、XP、金幣全部回沖；如果只是事由或數字打錯，按「編輯」直接修改即可，系統會自動補上或收回差額。'),
        qaItem('課堂點數、XP、金幣會互相影響嗎？', '不會，三者各自累積。只有兌換商店（扣點數）、餵食寵物（扣金幣、加 XP）、撤銷或編輯紀錄、清空點數，才會讓數字變動。'),
        qaItem('學生的「連續天數」是怎麼算的？', '只要當天有一筆「加點（點數為正）」的紀錄，連續天數就會＋1；如果中間斷了一天沒有紀錄，就會重新從 1 開始算，用來解鎖「七日堅持」之類的徽章。'),
        qaItem('想要重新開始新學期怎麼辦？', '到「班級設定」使用「清空點數（保留名單）」可以把點數、金幣、經驗歸零但保留學生與分組；「完全重設」則會回到內建示範資料。'),
        qaItem('學生要去哪裡看自己的寵物？', '請學生開啟「學生前台」頁面（右上角有連結），選擇自己的座號即可看到自己的點數、寵物與徽章。'),
      ]),
    ]);
  }

  /* ---------- 浮動批次列 ---------- */
  function renderBatchBar() {
    const host = $('#batchbar');
    host.innerHTML = '';
    const showSetting = S.get().settings ? S.get().settings.showBatchBar !== false : true;
    if (!selected.size || page === 'batch' || page === 'quick' || !showSetting) {
      host.classList.remove('is-in');
      return;
    }
    host.classList.add('is-in');
    const ids = Array.from(selected);
    host.appendChild(el('button', {
      class: 'batchbar__btn batchbar__btn--main',
      onclick: () => openFeedbackModal(ids),
    }, [el('span', { text: '⭐' }), el('span', { text: '加扣點（' + selected.size + '）' })]));
    host.appendChild(el('button', { class: 'batchbar__btn', onclick: openDailyTasksQuick }, [el('span', { text: '📗' }), el('span', { text: '今日任務' })]));
    host.appendChild(el('button', { class: 'batchbar__btn', onclick: () => openCustomAward(ids) }, [el('span', { text: '➕' }), el('span', { text: '自訂' })]));
    host.appendChild(el('button', { class: 'batchbar__btn', onclick: () => go('batch') }, [el('span', { text: '✏️' }), el('span', { text: '編輯' })]));
    host.appendChild(el('button', { class: 'batchbar__btn', onclick: () => { selected = new Set(); render(); } }, [el('span', { text: '清除' })]));
  }

  /* ---------- 路由 ---------- */
  function openQuickPoints(){floatPickerOpen=false;if(window.PetDevice.isMobileOrTablet()){if(window.PetPhoneRemote.isPhone())window.PetPhoneRemote.desktopTool('points');floatOpen=false;window.PetMobileQuick.open('award');go('quick');}else{if(page==='quick')go('overview');floatOpen=true;renderFloatWidget();}}
  function pageMobileQuick(){return window.PetMobileQuick.render({go,refresh:render,closePicker:()=>{floatPickerOpen=false;},selectionCount:()=>floatSelected.size,awardPanel:floatPanelBody,timer:openTimerModal,pick:openRandomDraw,attendance:openAttendance,tasks:openDailyTasksQuick,connect:()=>window.PetPhoneRemote.openPair()});}
  const PAGES = {
    quick:pageMobileQuick,
    draw: pageTools, guide: pageGuide, overview: pageOverview, batch: pageBatch, roster: pageRoster, tools: pageTools,
    pets: pagePets, 'pet-settings': pagePetSettings, badges: pageBadges, messages: pageMessages, ledger: pageLedger, redeem: pageRedeem, board: pageBoard,
    rules: pageRules, settings: pageSettings, system: pageSystemSettings, sync: pageSync,
    storyline: pageStoryline,
    pk: pagePk,
    actions: () => window.PetActionLogPage.render({ pageHead, card, refresh: render }),
  };

  /* PK 挑戰專區：大廳和遊戲都在 pk-arena.js／pk-games/，這裡只把後台的共用元件和
     加點流程（applyRule：會跳加點提示、升級通知、記進點數紀錄）交給它用。 */
  function pagePk() {
    return window.PetPk.render({ pageHead, applyRule, refresh: render });
  }

  function go(p) {
    page = p;
    if (location.hash.slice(1) !== p) location.hash = p;
    render();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /* 目前上課科目：上方一鍵切換；之後每筆加扣分都會記下科目，期末可在「點數紀錄 → 科目統計」調出各科表現。 */
  function renderSubjectPicker() {
    const host = $('#subjectPick');
    if (!host) return;
    const cur = (S.get().settings || {}).currentSubject || '';
    const list = S.subjects();
    if (cur && list.indexOf(cur) < 0) list.push(cur);
    const sel = el('select', {
      class: 'select subject-select', 'aria-label': '目前上課科目', title: '目前上課科目：之後的加扣分會記在這一科', 'data-current-subject': '',
      onchange: (e) => { S.setCurrentSubject(e.target.value); U.toast(e.target.value ? '目前科目：' + e.target.value : '已取消指定科目'); },
    }, [el('option', { value: '', text: '📚 未指定科目', selected: cur === '' ? 'selected' : null })].concat(list.map((n) => el('option', { value: n, text: '📚 ' + n, selected: n === cur ? 'selected' : null }))));
    host.replaceChildren(sel, el('button', { type: 'button', class: 'btn btn--ghost', title: '管理科目', 'aria-label': '管理科目', text: '⚙', onclick: openSubjectManager }));
  }

  function openSubjectManager() {
    let list = S.subjects();
    const chips = el('div', { class: 'row', style: { flexWrap: 'wrap', gap: '8px' } });
    const input = el('input', { class: 'input', placeholder: '新增科目，例如：閩南語', maxlength: '10', 'data-subject-input': '' });
    function paint() {
      chips.replaceChildren(...list.map((n, i) => el('span', { class: 'pill', style: { gap: '6px', display: 'inline-flex', alignItems: 'center' } }, [
        n, el('button', { type: 'button', class: 'btn btn--ghost btn--sm', style: { padding: '0 8px', minHeight: '24px' }, 'aria-label': '刪除' + n, text: '×', onclick: () => { list.splice(i, 1); paint(); } }),
      ])));
      if (!list.length) chips.append(el('span', { class: 'muted', text: '還沒有科目，請在下方新增。' }));
    }
    function add() { const v = input.value.trim(); if (!v) return; if (list.indexOf(v) < 0) list.push(v); input.value = ''; paint(); input.focus(); }
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
    paint();
    U.modal({
      title: '📚 管理科目',
      body: el('div', { class: 'stack' }, [
        el('p', { class: 'card__sub', text: '上方「科目」選單會用這份清單。刪除科目不會改到舊紀錄，舊紀錄仍保留當時記下的科目名稱。' }),
        chips,
        el('div', { class: 'row', style: { gap: '8px' } }, [input, el('button', { type: 'button', class: 'btn btn--ghost', text: '新增', onclick: add }), el('button', { type: 'button', class: 'btn btn--ghost', text: '還原預設', onclick: () => { list = M.DEFAULT_SUBJECTS.slice(); paint(); } })]),
      ]),
      actions: [{ label: '取消' }, { label: '儲存', kind: 'primary', onClick: () => { S.saveSubjects(list); U.toast('已更新科目清單'); } }],
    });
  }

  function renderTopbar() {
    renderSubjectPicker();
    const ci = S.get().classInfo;
    $('#teacherName').textContent = ci.teacher || '老師';
    $('#teacherAvatar').textContent = (ci.teacher || '師').slice(0, 1);
    $('#teacherMeta').textContent = '已登入 · ' + ci.className;
  }

  function render() {
    document.body.classList.toggle('is-remote-device',window.PetDevice.isMobileOrTablet());
    document.body.classList.toggle('is-classroom', page === 'classroom');
    document.body.classList.remove('is-remote-home');
    const host = $('#page');
    if((page==='tools'||page==='draw')&&drawController&&host.contains(drawController.element))drawController.update(drawSnapshot());
    else {host.innerHTML = '';host.appendChild((PAGES[page] || pageOverview)());}
    $$('.side__item').forEach((b) => b.classList.toggle('is-active', b.dataset.page === page));
    const st = S.get().settings || {};
    document.body.classList.toggle('no-avatar-frame', st.avatarFrame === false);
    renderTopbar();
    renderBatchBar();
    renderFloatWidget();
  }

  function bindSync() {
    const chip = $('#syncChip');
    const text = $('#syncText');
    function paint(s) {
      chip.className = 'sync-chip is-' + s.state;
      text.textContent = s.state === 'ok' ? '雲端同步中' : s.state === 'error' ? '同步失敗' : s.state === 'syncing' ? '同步中…' : s.state === 'conflict' ? '⚠️ 請確認資料' : s.state === 'blocked' ? '⛔ 已被中斷連線' : '本機模式';
      chip.title = s.message || '';
    }
    paint(S.getSync());
    document.addEventListener('petsync', (e) => paint(e.detail));
  }

  /* ---------- 漂浮快速加點小工具 ----------
     網頁沒辦法真的飄在瀏覽器之外、疊在其他 App 上面（瀏覽器安全限制），這裡做兩層：
     1) 頁內漂浮的小圓鈕，點開是「選學生＋規則按鈕」的精簡面板，拖曳可以換位置、翻頁也不會消失。
     2) 有支援 Document Picture-in-Picture 的瀏覽器（目前是 Chrome／Edge）可以再彈成一個真正
        獨立、會一直浮在最上層（包含蓋在其他 App 上面）的小視窗，效果最接近 HiTeach 那種工具列。 */
  let floatOpen = false;
  let floatSelected = new Set();
  let floatPipWin = null;
  let floatDock = '';
  let floatPickerOpen=false;
  window.addEventListener('resize', () => { if (S.get()) renderFloatWidget(); });

  function loadFloatPos() {
    try {
      const raw = localStorage.getItem('classpet.floatPos');
      const p = raw ? JSON.parse(raw) : null;
      if (p && typeof p.x === 'number' && typeof p.y === 'number') return p;
    } catch (e) { /* 忽略壞掉的存檔 */ }
    return { x: window.innerWidth - 80, y: window.innerHeight - 100 };
  }
  function saveFloatPos(pos) {
    try { localStorage.setItem('classpet.floatPos', JSON.stringify(pos)); } catch (e) { /* 無痕模式略過 */ }
  }

  /* 幫一個元素加上「按住拖曳」的能力；用 pointer event 一套處理滑鼠與觸控。
     拖曳距離很小就當作是「點擊」，避免手抖一下就誤判成拖曳而吃掉點擊事件。 */
  function makeDraggable(handleEl, moveEl, onDrop, onClick) {
    let dragging = false;
    let startX = 0, startY = 0, baseX = 0, baseY = 0, moved = false;
    handleEl.addEventListener('pointerdown', (e) => {
      /* 如果按下的其實是拖曳把手裡面的按鈕（例如面板頭上的關閉鈕），這裡要整個讓開，
         不要搶走 pointer capture——setPointerCapture 一旦搶到把手身上，連帶會把
         按鈕自己的 click 也吃掉（button 永遠收不到 pointerup/click），關閉鈕就會變成點了沒反應。 */
      if (e.target !== handleEl && e.target.closest('button, input, select, textarea, a')) return;
      dragging = true;
      moved = false;
      startX = e.clientX; startY = e.clientY;
      const rect = moveEl.getBoundingClientRect();
      if (moveEl.classList.contains('is-dock-bottom') || moveEl.classList.contains('is-dock-right')) {
        floatDock = ''; moveEl.classList.remove('is-dock-bottom', 'is-dock-right');
        moveEl.style.left = Math.min(rect.left, window.innerWidth - moveEl.offsetWidth) + 'px';
        moveEl.style.top = Math.min(rect.top, window.innerHeight - moveEl.offsetHeight) + 'px';
        moveEl.style.right = 'auto';
      }
      baseX = rect.left; baseY = rect.top;
      try { handleEl.setPointerCapture(e.pointerId); } catch (err) { /* 部分瀏覽器／測試環境沒有這個 API */ }
    });
    handleEl.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - startX, dy = e.clientY - startY;
      if (Math.abs(dx) > 4 || Math.abs(dy) > 4) moved = true;
      if (!moved) return;
      const w = moveEl.offsetWidth, h = moveEl.offsetHeight;
      const x = Math.min(Math.max(0, baseX + dx), window.innerWidth - w);
      const y = Math.min(Math.max(0, baseY + dy), window.innerHeight - h);
      moveEl.style.left = x + 'px';
      moveEl.style.top = y + 'px';
      moveEl.style.right = 'auto';
    });
    handleEl.addEventListener('pointerup', (e) => {
      if (!dragging) return;
      dragging = false;
      try { handleEl.releasePointerCapture(e.pointerId); } catch (err) { /* 同上 */ }
      if (moved) {
        const rect = moveEl.getBoundingClientRect();
        onDrop({ x: rect.left, y: rect.top });
      } else if (onClick) {
        onClick();
      }
    });
    return {wasMoved:()=>moved};
  }

  function desktopLauncherOptions() {
    const windows = /Windows/i.test(navigator.userAgent);
    return el('div', { class: 'desktop-launch-options' }, [
      windows ? el('a', { class: 'btn btn--primary', href: 'classpet://open', text: '🐾 開啟桌面小工具' }) : null,
      documentPipSupported() ? el('button', { class: 'btn btn--ghost', text: '🪟 使用網頁置頂小視窗', onclick: openFloatPip }) : null,
      windows ? el('details', { class: 'desktop-launch-help' }, [
        el('summary', { text: '第一次使用／點了沒有開啟？' }),
        el('p', { text: '請先開啟 1.13.0 以上桌面工具一次，註冊本機啟動器。可到系統設定選擇 EXE 資料夾；浮動星星會開該資料夾的最新版。瀏覽器詢問時允許開啟。' }),
      ]) : el('p', { class: 'muted', text: '桌面小工具適用 Windows；這台裝置可繼續使用網頁加點。' }),
    ]);
  }

  function documentPipSupported() {
    return typeof window !== 'undefined' && 'documentPictureInPicture' in window;
  }

  function floatPanelBody() {
    const pipRow=floatPipWin?el('div',{class:'row'},[
      el('button',{class:'btn btn--ghost',text:'↕ 直排',onclick:()=>{floatPipWin.document.body.classList.remove('pip-horizontal');floatPipWin.resizeTo(320,560);}}),
      el('button',{class:'btn btn--ghost',text:'↔ 橫排',onclick:()=>{floatPipWin.document.body.classList.add('pip-horizontal');floatPipWin.resizeTo(900,320);}})
    ]):desktopLauncherOptions();
    return window.PetQuickPoints.panel({selected:floatSelected,launcher:pipRow,pickerOpen:floatPickerOpen,mobile:page==='quick',togglePicker:()=>{floatPickerOpen=!floatPickerOpen;if(page==='quick')render();else renderFloatWidget();},applyRule,
      tools:[['⏱️','計時器',openTimerModal],['🎲','抽籤',openRandomDraw],['📋','出席',openAttendance],['✅','今日任務',openDailyTasksQuick]]
    });
  }
  function appendFloatPicker(host,panel,view) {
    if(!floatPickerOpen)return;
    const picker=window.PetQuickPoints.picker({selected:floatSelected,close:()=>{floatPickerOpen=false;if(page==='quick')render();else renderFloatWidget();}});host.appendChild(picker);
    const rect=panel.getBoundingClientRect(),width=Math.min(210,view.innerWidth-16),height=Math.min(620,view.innerHeight-16);picker.style.width=width+'px';picker.style.maxHeight=height+'px';const actualHeight=picker.getBoundingClientRect().height;
    if(rect.left>=width+16){picker.style.left=(rect.left-width-8)+'px';picker.style.top=Math.max(8,Math.min(rect.top,view.innerHeight-actualHeight-8))+'px';}
    else if(view.innerWidth-rect.right>=width+16){picker.style.left=(rect.right+8)+'px';picker.style.top=Math.max(8,Math.min(rect.top,view.innerHeight-actualHeight-8))+'px';}
    else {picker.style.width=Math.min(340,view.innerWidth-16)+'px';picker.style.left=Math.max(8,(view.innerWidth-Math.min(340,view.innerWidth-16))/2)+'px';picker.style.top='8px';picker.classList.add('is-overlay');}
  }

  function renderFloatWidget() {
    if(page==='quick'&&!floatPipWin){const host=$('#floatWidget');host.innerHTML='';const panel=$('#page .quick-points-body');if(panel)appendFloatPicker(host,panel,window);return;}
    if (floatPipWin) {
      // 彈出視窗那邊也要能即時反映規則、名單異動，所以每次資料變動都重畫一次內容
      floatPipWin.document.body.innerHTML = '';
      const panel = el('div', {
        class: 'float-panel',
        style: { position: 'static', width: '100%', maxHeight: 'none', boxShadow: 'none', borderRadius: 0 },
      }, [floatPanelBody()]);
      floatPipWin.document.body.appendChild(panel);
      appendFloatPicker(floatPipWin.document.body,panel,floatPipWin);
      return;
    }
    const host = $('#floatWidget');
    if (!host) return;
    host.innerHTML = '';
    const pos = loadFloatPos();
    pos.x = Math.max(0, Math.min(pos.x, window.innerWidth - (floatOpen ? Math.min(320, window.innerWidth) : 56)));
    pos.y = Math.max(0, Math.min(pos.y, window.innerHeight - (floatOpen ? Math.min(460, window.innerHeight) : 56)));
    if (!floatOpen) {
      const remote=window.PetDevice.isMobileOrTablet();
      const fab = el('a', { class: 'float-fab',href:remote?'#quick':'classpet://open',title:remote?'手機／平板遙控器':'開啟最新版桌面小工具', text: '⭐', role: 'button', tabindex: '0', 'aria-label': remote?'開啟手機或平板遙控器':'開啟最新版桌面小工具', onkeydown: (e) => { if(e.key===' '){e.preventDefault();e.currentTarget.click();} }, style: { left: pos.x + 'px', top: pos.y + 'px' } });
      const drag=makeDraggable(fab,fab,saveFloatPos,null);
      fab.addEventListener('click',event=>{if(event.detail!==0&&drag.wasMoved()){event.preventDefault();return;}if(window.PetDevice.isMobileOrTablet()){event.preventDefault();floatOpen=false;floatPickerOpen=false;window.PetMobileQuick.open('home');go('quick');}});
      host.appendChild(fab);
      return;
    }
    const panelHead = el('div', { class: 'float-panel__head' }, [
      el('span', { text: '⭐ 網頁快速加點' }),
      el('button', { class: 'float-panel__close', text: '✕', onclick: () => { floatOpen = false; floatPickerOpen=false; renderFloatWidget(); } }),
    ]);
    const panel = el('div', { class: 'float-panel' + (floatDock ? ' is-dock-' + floatDock : ''), style: { left: pos.x + 'px', top: pos.y + 'px' } }, [panelHead, floatPanelBody()]);
    makeDraggable(panelHead, panel, (p) => {
      const rect = panel.getBoundingClientRect();
      const bottom = window.innerHeight - rect.bottom;
      const right = window.innerWidth - rect.right;
      floatDock = '';
      panel.classList.remove('is-dock-bottom', 'is-dock-right');
      if (right < 32 && right <= bottom) { floatDock = 'right'; panel.classList.add('is-dock-right'); panel.style.left = 'auto'; panel.style.right = '0'; panel.style.top = '0'; }
      else if (bottom < 32) { floatDock = 'bottom'; panel.classList.add('is-dock-bottom'); panel.style.left = '0'; panel.style.top = 'auto'; }
      saveFloatPos(p);
      const picker=host.querySelector('.quick-picker');if(picker)picker.remove();appendFloatPicker(host,panel,window);
    }, null);
    host.appendChild(panel);
    if(!floatDock){const rect=panel.getBoundingClientRect();panel.style.left=Math.max(8,Math.min(rect.left,window.innerWidth-rect.width-8))+'px';panel.style.top=Math.max(8,Math.min(rect.top,window.innerHeight-rect.height-8))+'px';}
    appendFloatPicker(host,panel,window);
  }

  /* 彈出成真正的獨立小視窗（Document Picture-in-Picture），會一直浮在所有視窗最上層，
     包含蓋在其他 App 上面——效果最接近 HiTeach 的浮動工具列。只有 Chrome／Edge 系列支援；
     視窗內容跟主頁面共用同一個 JavaScript，所以按鈕點了一樣會即時加點、即時看到結果。 */
  async function openFloatPip() {
    if (!documentPipSupported()) return U.toast('這個瀏覽器不支援彈出小視窗，請用 Chrome 或 Edge', 'warn');
    try {
      floatPipWin = await window.documentPictureInPicture.requestWindow({ width: 300, height: 420 });
      Array.from(document.styleSheets).forEach((sheet) => {
        try {
          if (sheet.href) {
            const link = floatPipWin.document.createElement('link');
            link.rel = 'stylesheet'; link.href = sheet.href;
            floatPipWin.document.head.appendChild(link);
          }
        } catch (e) { /* 跨網域樣式表讀不到就略過 */ }
      });
      floatPipWin.document.body.style.margin = '0';
      floatOpen = false;
      $('#floatWidget').innerHTML = '';
      floatPipWin.addEventListener('pagehide', () => { floatPipWin = null; renderFloatWidget(); });
      renderFloatWidget();
    } catch (e) {
      U.toast('彈出小視窗失敗：' + e.message, 'error');
    }
  }

  /* ---------- 側邊欄收合 ---------- */
  function bindSideToggle() {
    const btn = $('#sideToggle');
    const shell = $('.shell');
    if (!btn || !shell) return;
    let collapsed = false;
    try { collapsed = localStorage.getItem('classpet.sideCollapsed') === '1'; } catch (e) { /* 忽略 */ }
    shell.classList.toggle('is-side-collapsed', collapsed);
    btn.addEventListener('click', () => {
      collapsed = !collapsed;
      shell.classList.toggle('is-side-collapsed', collapsed);
      try { localStorage.setItem('classpet.sideCollapsed', collapsed ? '1' : '0'); } catch (e) { /* 忽略 */ }
    });
  }

  window.matchMedia('(max-width: 860px)').addEventListener('change', () => {
    if (S.get() && page === 'classroom') render();
  });

  /* ---------- 啟動 ---------- */
  S.init().then(() => {
    window.PetPhoneRemote.init({clock:lessonClock,openTimer:openTimerModal,openExam:()=>openTimerModal(false,'exam'),go});
    const hash = location.hash.slice(1);
    if (PAGES[hash]) page = hash;
    if(hash==='classroom')page='quick';
    $('#quickAdd').addEventListener('click',openQuickPoints);
    $$('.side__item').forEach((b) => b.addEventListener('click', () => go(b.dataset.page)));
    bindSideToggle();
    window.addEventListener('hashchange', () => {
      const h = location.hash.slice(1);
      if(h==='classroom'){go('quick');return;}
      if (PAGES[h] && h !== page) { page = h; render(); }
    });
    S.rollDailyTasks();
    setInterval(() => S.rollDailyTasks(), 60000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) S.rollDailyTasks(); });
    S.subscribe(render);
    S.subscribe(renderFloatWidget);
    bindSync();
    render();
    renderFloatWidget();
    window.PetSyncConflict.init();
  });
})();

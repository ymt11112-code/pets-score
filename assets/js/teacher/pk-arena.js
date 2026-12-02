/* ===== PK 挑戰專區（老師電腦投影用） =====
   架構：這支檔案只負責「大廳」（選對戰方式、選雙方、選遊戲、獎勵設定、對戰紀錄）
   和「對戰舞台」（全螢幕覆蓋層、結果畫面、發放獎勵）。每個遊戲是獨立的小檔案，
   放在 assets/js/teacher/pk-games/，用 PetPk.registerGame() 註冊進來。

   ── 新增一個遊戲 ──
   1. 在 pk-games/ 新增一支 js，呼叫 PetPk.registerGame({...})（格式見下方 registerGame 註解）。
   2. 在 teacher.html 的 pk-arena.js 之後、app.js 之前加上 <script> 載入它。
   就這樣，大廳會自動多一張遊戲卡片。

   舞台是直接掛在 document.body 上的覆蓋層，不在 #page 裡面：老師後台每次存檔都會
   重畫整頁，如果舞台放在頁面裡，對戰打到一半就會被洗掉。 */
(function (root) {
  'use strict';

  const U = root.PetUtil;
  const M = root.PetModel;
  const S = root.PetStore;
  const el = U.el;

  const games = [];

  /* 遊戲定義：
     {
       id:      'math-race',            // 唯一代號
       name:    '數學快算 PK',
       icon:    '🧮',
       desc:    '一句話說明，顯示在大廳卡片上',
       modes:   ['duo', 'team'],        // 支援雙人／兩組（省略＝兩種都支援）
       keys:    '左方 1–4｜右方 7–0',    // 操作提示（選填）
       options: [                       // 開始前可調整的選項（選填），只支援下拉選單
         { key: 'level', label: '難度', default: 'add20', choices: [{ value: 'add20', label: '20 以內加減' }] },
       ],
       start(stage, api) { ...; return { destroy() {} }; },
     }
     api 內容：
       api.sides    [A, B]，每一方 { key: 'A'|'B', name, emoji, color }
       api.mode     'duo' | 'team'
       api.options  { 選項 key: 目前選的值 }
       api.finish({ winner: 'A'|'B'|'draw', summary: '比數文字', review: [...] })  遊戲結束時呼叫一次；
                     review（選填）是錯題回顧，格式見 reviewBox()。四選一題目可直接用
                     pk-games/choice-race.js 的 PetPk.choiceRace()，它會自動整理好 review。
       api.beep(kind)  簡單音效：'tick' | 'go' | 'good' | 'bad' | 'win'
       api.countdown(done)  在舞台上跑 3、2、1、開始！ 再呼叫 done；回傳取消函式
       api.el        PetUtil.el，方便建立元素
     遊戲自己綁的鍵盤事件、計時器，都要在 destroy() 裡清掉（離開、再來一局都會呼叫）。 */
  function registerGame(def) {
    if (!def || !def.id || typeof def.start !== 'function') return;
    const i = games.findIndex((g) => g.id === def.id);
    const g = Object.assign({ modes: ['duo', 'team'], options: [] }, def);
    if (i >= 0) games[i] = g; else games.push(g);
  }

  /* ---------- 大廳的暫存選擇（放模組層級，整頁重畫時才不會被清掉） ---------- */
  const lobby = {
    mode: 'duo',   // 'duo' 雙人 | 'team' 兩組
    a: '',         // 學生 id 或小組 id
    b: '',
    gameId: '',
    options: {},   // { gameId: { key: value } }
    showRewards: false,
  };

  /* ---------- 獎勵設定（存在 settings.pk，會跟著班級資料同步） ---------- */
  const DEFAULT_REWARDS = {
    win: { points: 3, xp: 3, coins: 2 },
    lose: { points: 1, xp: 1, coins: 0 },
    draw: 'both-lose', // 平手時：'both-win' 雙方都拿勝方獎勵／'both-lose' 雙方都拿參加獎／'none' 都不給
    absentSkip: true,  // 兩組對戰時，今天請假的組員不發
  };

  function rewards() {
    const raw = ((S.get().settings || {}).pk || {}).rewards || {};
    return {
      win: Object.assign({}, DEFAULT_REWARDS.win, raw.win || {}),
      lose: Object.assign({}, DEFAULT_REWARDS.lose, raw.lose || {}),
      draw: raw.draw || DEFAULT_REWARDS.draw,
      absentSkip: raw.absentSkip !== undefined ? !!raw.absentSkip : DEFAULT_REWARDS.absentSkip,
    };
  }

  function saveRewards(mutator) {
    const next = rewards();
    mutator(next);
    S.commit((d) => {
      d.settings = d.settings || {};
      d.settings.pk = Object.assign({}, d.settings.pk || {}, { rewards: next });
    });
  }

  /* ---------- 參賽者 ---------- */
  function activeStudents(s) {
    return (s.students || []).filter((st) => st.active !== false).slice().sort((x, y) => x.no - y.no);
  }

  function groupMembers(s, groupId) {
    return activeStudents(s).filter((st) => st.groupId === groupId);
  }

  function usableGroups(s) {
    return (s.groups || []).filter((g) => groupMembers(s, g.id).length > 0);
  }

  const SIDE_COLORS = { A: '#e4685d', B: '#4aa3d8' };

  function sideInfo(s, key, id) {
    if (lobby.mode === 'team') {
      const g = (s.groups || []).find((x) => x.id === id);
      if (!g) return null;
      return { key, id, name: g.name, emoji: g.emoji || '🚩', color: SIDE_COLORS[key], memberIds: groupMembers(s, g.id).map((st) => st.id) };
    }
    const st = (s.students || []).find((x) => x.id === id);
    if (!st) return null;
    return { key, id, name: U.pad2(st.no) + ' ' + st.name, emoji: '', color: SIDE_COLORS[key], memberIds: [st.id], student: st };
  }

  function candidates(s) {
    return lobby.mode === 'team'
      ? usableGroups(s).map((g) => ({ id: g.id, label: (g.emoji ? g.emoji + ' ' : '') + g.name + '（' + groupMembers(s, g.id).length + ' 人）' }))
      : activeStudents(s).filter((st) => !S.isAbsent(st.id)).map((st) => ({ id: st.id, label: U.pad2(st.no) + ' ' + st.name }));
  }

  /* 名單變動（學生被刪、小組被清空、切換模式）後，把已經不存在的選擇清掉 */
  function cleanSelection(s) {
    const ids = candidates(s).map((c) => c.id);
    if (ids.indexOf(lobby.a) < 0) lobby.a = '';
    if (ids.indexOf(lobby.b) < 0) lobby.b = '';
    if (lobby.a && lobby.a === lobby.b) lobby.b = '';
    const g = games.find((x) => x.id === lobby.gameId);
    if (g && g.modes.indexOf(lobby.mode) < 0) lobby.gameId = '';
  }

  function randomPair(s) {
    const ids = candidates(s).map((c) => c.id);
    if (ids.length < 2) return U.toast(lobby.mode === 'team' ? '至少要有兩個有成員的小組' : '至少要有兩位出席的學生', 'warn');
    const i = Math.floor(Math.random() * ids.length);
    let j = Math.floor(Math.random() * (ids.length - 1));
    if (j >= i) j++;
    lobby.a = ids[i];
    lobby.b = ids[j];
  }

  function gameOptions(game) {
    const saved = lobby.options[game.id] || {};
    const out = {};
    (game.options || []).forEach((o) => {
      const ok = (o.choices || []).some((c) => String(c.value) === String(saved[o.key]));
      out[o.key] = ok ? saved[o.key] : o.default;
    });
    return out;
  }

  /* ---------- 音效（WebAudio 小嗶聲，不用載入音檔） ---------- */
  let audioCtx = null;
  function beep(kind) {
    try {
      audioCtx = audioCtx || new (root.AudioContext || root.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const seq = {
        tick: [[660, 0.08]],
        go: [[880, 0.18]],
        good: [[740, 0.08], [990, 0.12]],
        bad: [[220, 0.22]],
        win: [[523, 0.12], [659, 0.12], [784, 0.12], [1046, 0.3]],
      }[kind] || [[600, 0.1]];
      let t = audioCtx.currentTime;
      seq.forEach(([freq, dur]) => {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = kind === 'bad' ? 'sawtooth' : 'triangle';
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.exponentialRampToValueAtTime(0.22, t + 0.01);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        osc.connect(gain).connect(audioCtx.destination);
        osc.start(t);
        osc.stop(t + dur + 0.02);
        t += dur * 0.9;
      });
    } catch (e) { /* 瀏覽器不支援音效就安靜進行 */ }
  }

  /* ---------- 開場倒數 3、2、1、開始！（遊戲共用） ----------
     回傳取消函式：遊戲在倒數中被關掉時呼叫，避免倒數結束後還去啟動已經不存在的遊戲。 */
  function countdown(stage, done) {
    const box = el('div', { class: 'pk-countdown' });
    stage.appendChild(box);
    const steps = ['3', '2', '1', '開始！'];
    let i = 0;
    let timer = null;
    function next() {
      if (i >= steps.length) { box.remove(); done(); return; }
      box.textContent = steps[i];
      box.classList.remove('is-pop');
      void box.offsetWidth; // 重新觸發動畫
      box.classList.add('is-pop');
      beep(i === steps.length - 1 ? 'go' : 'tick');
      i++;
      timer = setTimeout(next, i === steps.length ? 600 : 800);
    }
    next();
    return () => { clearTimeout(timer); box.remove(); };
  }

  /* ---------- 對戰紀錄 ---------- */
  function pushHistory(entry) {
    S.commit((d) => {
      d.pkHistory = Array.isArray(d.pkHistory) ? d.pkHistory : [];
      d.pkHistory.unshift(entry);
      if (d.pkHistory.length > 50) d.pkHistory.length = 50;
    }, { silent: true });
  }

  function markHistoryRewarded(id) {
    S.commit((d) => {
      const h = (d.pkHistory || []).find((x) => x.id === id);
      if (h) h.rewarded = true;
    }, { silent: true });
  }

  /* ---------- 對戰舞台 ---------- */
  let arena = null; // 目前開著的舞台 { close() }

  function openArena(ctx, game, sides, options) {
    if (arena) arena.close(true);

    let running = null;   // 遊戲回傳的 { destroy }
    let finished = false;
    let historyId = '';

    // 觸控螢幕長按會跳出右鍵選單，比賽中會擋住畫面，這裡直接擋掉
    const stage = el('div', { class: 'pk-stage', oncontextmenu: (e) => e.preventDefault() });
    const sideTag = (sd) => el('div', { class: 'pk-arena__side' + (sd.key === 'B' ? ' pk-arena__side--b' : ''), style: { '--side': sd.color } }, [
      sd.student ? M.petFace(M.petById(sd.student.petId), 44, M.levelFromXp(sd.student.xp).level, sd.student.petPathId) : el('span', { class: 'pk-arena__emoji', text: sd.emoji }),
      el('span', { class: 'pk-arena__name', text: sd.name }),
    ]);

    const fsBtn = el('button', { class: 'pk-arena__btn', type: 'button', title: '全螢幕', text: '⛶', onclick: toggleFullscreen });
    const shell = el('div', { class: 'pk-arena', role: 'dialog', 'aria-label': game.name }, [
      el('div', { class: 'pk-arena__bar' }, [
        sideTag(sides[0]),
        el('div', { class: 'pk-arena__title' }, [
          el('div', { class: 'pk-arena__game', text: game.icon + ' ' + game.name }),
          game.keys ? el('div', { class: 'pk-arena__keys', text: game.keys }) : null,
        ]),
        sideTag(sides[1]),
        el('div', { class: 'pk-arena__tools' }, [
          fsBtn,
          el('button', { class: 'pk-arena__btn', type: 'button', title: '離開', text: '✕', onclick: () => close(false) }),
        ]),
      ]),
      stage,
    ]);
    document.body.appendChild(shell);
    document.body.classList.add('pk-open');

    function toggleFullscreen() {
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      else if (shell.requestFullscreen) shell.requestFullscreen().catch(() => {});
    }

    function startGame() {
      finished = false;
      historyId = '';
      stage.innerHTML = '';
      stage.className = 'pk-stage';
      const api = {
        sides,
        mode: lobby.mode,
        options,
        beep,
        el,
        countdown: (done) => countdown(stage, done),
        finish: (result) => {
          if (finished) return;
          finished = true;
          showResult(result || {});
        },
      };
      try {
        running = game.start(stage, api) || null;
      } catch (e) {
        console.error(e);
        stage.appendChild(el('div', { class: 'pk-msg', text: '這個遊戲啟動失敗：' + e.message }));
      }
    }

    function stopGame() {
      if (running && typeof running.destroy === 'function') {
        try { running.destroy(); } catch (e) { console.error(e); }
      }
      running = null;
    }

    function rewardPlan(winner) {
      const r = rewards();
      const plan = []; // [{ side, rule, ids }]
      const ids = (sd) => sd.memberIds.filter((id) => !(r.absentSkip && lobby.mode === 'team' && S.isAbsent(id)));
      const add = (sd, base, tag) => {
        const rule = { label: 'PK ' + tag + '：' + game.name, points: Number(base.points) || 0, xp: Number(base.xp) || 0, coins: Number(base.coins) || 0 };
        if (!rule.points && !rule.xp && !rule.coins) return;
        const list = ids(sd);
        if (list.length) plan.push({ side: sd, rule, ids: list, tag });
      };
      if (winner === 'A' || winner === 'B') {
        const w = winner === 'A' ? sides[0] : sides[1];
        const l = winner === 'A' ? sides[1] : sides[0];
        add(w, r.win, '勝利');
        add(l, r.lose, '參加');
      } else if (r.draw === 'both-win') {
        sides.forEach((sd) => add(sd, r.win, '平手'));
      } else if (r.draw === 'both-lose') {
        sides.forEach((sd) => add(sd, r.lose, '平手'));
      }
      return plan;
    }

    function rewardText(rule) {
      const parts = [];
      if (rule.points) parts.push((rule.points > 0 ? '+' : '') + rule.points + ' 點');
      if (rule.xp) parts.push((rule.xp > 0 ? '+' : '') + rule.xp + ' XP');
      if (rule.coins) parts.push((rule.coins > 0 ? '+' : '') + rule.coins + ' 金幣');
      return parts.join('　');
    }

    function showResult(result) {
      stopGame();
      const winner = result.winner === 'A' || result.winner === 'B' ? result.winner : 'draw';
      const w = winner === 'A' ? sides[0] : winner === 'B' ? sides[1] : null;
      beep('win');

      historyId = U.uid('pk');
      pushHistory({
        id: historyId, ts: Date.now(), mode: lobby.mode, gameId: game.id, gameName: game.name,
        a: { id: sides[0].id, name: sides[0].name }, b: { id: sides[1].id, name: sides[1].name },
        winner, summary: result.summary || '', rewarded: false,
      });

      const plan = rewardPlan(winner);
      let paid = false;
      const payBtn = el('button', {
        class: 'btn btn--green pk-result__pay', type: 'button',
        text: plan.length ? '🎁 發放獎勵' : '（獎勵設定為不發放）',
        disabled: plan.length ? null : 'disabled',
        onclick: () => {
          if (paid || !plan.length) return;
          paid = true;
          plan.forEach((p) => ctx.applyRule(p.ids, p.rule, p.side.name + ' ' + (result.summary || '')));
          markHistoryRewarded(historyId);
          payBtn.textContent = '✅ 已發放';
          payBtn.disabled = true;
        },
      });

      stage.innerHTML = '';
      stage.className = 'pk-stage pk-stage--result';
      stage.appendChild(el('div', { class: 'pk-result', style: { '--side': w ? w.color : 'var(--gold-deep)' } }, [
        el('div', { class: 'pk-result__crown', text: w ? '🏆' : '🤝' }),
        el('div', { class: 'pk-result__title', text: w ? w.name + ' 獲勝！' : '平手！' }),
        result.summary ? el('div', { class: 'pk-result__summary', text: result.summary }) : null,
        plan.length
          ? el('div', { class: 'pk-result__plan' }, plan.map((p) => el('div', { class: 'pk-result__row' }, [
              el('span', { class: 'pk-result__who', style: { color: p.side.color }, text: p.side.name + (lobby.mode === 'team' ? '（' + p.ids.length + ' 人）' : '') }),
              el('span', { class: 'pk-result__tag', text: p.tag }),
              el('span', { class: 'pk-result__gain', text: (lobby.mode === 'team' ? '每人 ' : '') + rewardText(p.rule) }),
            ])))
          : null,
        reviewBox(result.review),
        el('div', { class: 'pk-result__actions' }, [
          payBtn,
          el('button', { class: 'btn btn--primary', type: 'button', text: '🔁 再來一局', onclick: startGame }),
          el('button', { class: 'btn btn--ghost', type: 'button', text: '🏠 回到大廳', onclick: () => close(true) }),
        ]),
      ]));
    }

    /* 錯題回顧：遊戲在 finish() 附上 review 陣列時才顯示，給老師帶全班檢討。
       每筆 { prompt, text, correct, wrong: [{ who, color, pick }], note } */
    function reviewBox(review) {
      if (!Array.isArray(review) || !review.length) return null;
      return el('details', { class: 'pk-review', open: 'open' }, [
        el('summary', { class: 'pk-review__head', text: '📝 錯題回顧（' + review.length + ' 題）' }),
        el('div', { class: 'pk-review__list' }, review.map((r) => el('div', { class: 'pk-review__item' }, [
          r.prompt ? el('div', { class: 'pk-review__prompt', text: r.prompt }) : null,
          r.lines
            ? el('div', { class: 'pk-review__q pk-review__q--stack' }, [
              el('div', { text: r.lines[0] }), el('div', { class: 'pk-review__eq', text: '＝ ？' }), el('div', { text: r.lines[1] }),
            ])
            : el('div', { class: 'pk-review__q', text: r.text }),
          el('div', { class: 'pk-review__ans' }, [
            el('span', { class: 'pk-review__right', text: '✔ ' + r.correct }),
          ].concat((r.wrong || []).map((w) => el('span', { class: 'pk-review__wrong' }, [
            el('b', { style: { color: w.color }, text: w.who }), ' 選了 ', el('s', { text: w.pick }),
          ])))),
          r.note ? el('div', { class: 'pk-review__note', text: '💡 ' + r.note }) : null,
        ]))),
      ]);
    }

    function close(force) {
      if (!force && running && !finished) {
        U.confirmDialog('離開 PK', '對戰還沒結束，確定要離開嗎？這局不會留下紀錄。', '離開').then((ok) => { if (ok) close(true); });
        return;
      }
      stopGame();
      if (document.fullscreenElement === shell) document.exitFullscreen().catch(() => {});
      shell.remove();
      document.body.classList.remove('pk-open');
      document.removeEventListener('keydown', onEsc, true);
      arena = null;
      ctx.refresh();
    }

    /* Esc：全螢幕時交給瀏覽器退出全螢幕；不是全螢幕時才當作「離開」 */
    function onEsc(e) {
      if (e.key !== 'Escape' || document.fullscreenElement) return;
      if (document.querySelector('.modal-backdrop')) return;
      e.preventDefault();
      close(false);
    }
    document.addEventListener('keydown', onEsc, true);

    arena = { close };
    startGame();
  }

  /* ---------- 大廳頁面 ---------- */
  function render(ctx) {
    const s = S.get();
    cleanSelection(s);
    const list = candidates(s);
    const game = games.find((g) => g.id === lobby.gameId) || null;

    const modeToggle = el('div', { class: 'tag-toggle pk-mode' }, [
      ['duo', '👤 雙人對戰'], ['team', '👥 兩組對戰'],
    ].map(([id, label]) => el('button', {
      type: 'button', class: lobby.mode === id ? 'is-on' : '', text: label,
      onclick: () => { if (lobby.mode !== id) { lobby.mode = id; lobby.a = ''; lobby.b = ''; ctx.refresh(); } },
    })));

    function sidePicker(key) {
      const cur = key === 'A' ? lobby.a : lobby.b;
      const other = key === 'A' ? lobby.b : lobby.a;
      const info = cur ? sideInfo(s, key, cur) : null;
      return el('div', { class: 'pk-side', style: { '--side': SIDE_COLORS[key] } }, [
        el('div', { class: 'pk-side__label', text: key === 'A' ? '🔴 紅方（左邊）' : '🔵 藍方（右邊）' }),
        el('div', { class: 'pk-side__face' }, [
          info && info.student
            ? M.petFace(M.petById(info.student.petId), 64, M.levelFromXp(info.student.xp).level, info.student.petPathId)
            : el('span', { text: info ? info.emoji : '❔' }),
        ]),
        el('select', {
          class: 'select', 'aria-label': key === 'A' ? '紅方' : '藍方',
          onchange: (e) => { if (key === 'A') lobby.a = e.target.value; else lobby.b = e.target.value; ctx.refresh(); },
        }, [el('option', { value: '', text: lobby.mode === 'team' ? '— 選擇小組 —' : '— 選擇學生 —' })].concat(
          list.filter((c) => c.id !== other).map((c) => el('option', { value: c.id, text: c.label, selected: c.id === cur ? 'selected' : null }))
        )),
        info && lobby.mode === 'team'
          ? el('div', { class: 'pk-side__members', text: info.memberIds.map((id) => (s.students.find((x) => x.id === id) || {}).name).join('、') })
          : null,
      ]);
    }

    const pickCard = el('div', { class: 'card' }, [
      el('div', { class: 'card__head' }, [
        el('div', {}, [
          el('h3', { class: 'card__title', text: '① 選擇對戰雙方' }),
          el('p', { class: 'card__sub', text: lobby.mode === 'team' ? '兩組對戰時，遊戲由各組派代表上台，獎勵發給整組成員。' : '只會列出今天沒請假的學生。' }),
        ]),
        modeToggle,
      ]),
      el('div', { class: 'pk-vs' }, [
        sidePicker('A'),
        el('div', { class: 'pk-vs__mid' }, [
          el('div', { class: 'pk-vs__text', text: 'VS' }),
          el('button', { class: 'btn btn--ghost btn--sm', type: 'button', text: '🎲 隨機配對', onclick: () => { randomPair(s); ctx.refresh(); } }),
          el('button', { class: 'btn btn--ghost btn--sm', type: 'button', text: '⇄ 交換', onclick: () => { const t = lobby.a; lobby.a = lobby.b; lobby.b = t; ctx.refresh(); } }),
        ]),
        sidePicker('B'),
      ]),
    ]);

    const available = games.filter((g) => g.modes.indexOf(lobby.mode) >= 0);
    const gameCard = el('div', { class: 'card' }, [
      el('div', { class: 'card__head' }, [
        el('div', {}, [
          el('h3', { class: 'card__title', text: '② 選擇遊戲' }),
          el('p', { class: 'card__sub', text: '之後新增的遊戲會自動出現在這裡。' }),
        ]),
      ]),
      available.length
        ? el('div', { class: 'pk-games' }, available.map((g) => el('button', {
            type: 'button', class: 'pk-game' + (g.id === lobby.gameId ? ' is-on' : ''),
            onclick: () => { lobby.gameId = g.id; ctx.refresh(); },
          }, [
            el('span', { class: 'pk-game__icon', text: g.icon }),
            el('span', { class: 'pk-game__name', text: g.name }),
            el('span', { class: 'pk-game__desc', text: g.desc || '' }),
            g.keys ? el('span', { class: 'pk-game__keys', text: '⌨️ ' + g.keys }) : null,
          ])))
        : el('div', { class: 'empty', text: '目前沒有支援這種對戰方式的遊戲。' }),
      game && game.options.length ? gameOptionsRow(ctx, game) : null,
    ]);

    const ready = !!(lobby.a && lobby.b && game);
    const startBtn = el('button', {
      class: 'btn btn--green pk-start', type: 'button', disabled: ready ? null : 'disabled',
      text: ready ? '⚔️ 開始 PK！' : (!lobby.a || !lobby.b ? '請先選好雙方' : '請選一個遊戲'),
      onclick: () => {
        const st = S.get();
        const a = sideInfo(st, 'A', lobby.a);
        const b = sideInfo(st, 'B', lobby.b);
        if (!a || !b || !game) return;
        openArena(ctx, game, [a, b], gameOptions(game));
      },
    });

    return el('div', { class: 'pk-lobby' }, [
      ctx.pageHead('PK 挑戰', '投影到大螢幕，讓兩位同學或兩個小組上台一較高下。'),
      pickCard,
      gameCard,
      el('div', { class: 'pk-start-row' }, [startBtn]),
      rewardsCard(ctx),
      historyCard(s),
    ]);
  }

  function gameOptionsRow(ctx, game) {
    const cur = gameOptions(game);
    return el('div', { class: 'pk-options' }, game.options.map((o) => el('label', { class: 'field pk-options__field' }, [
      el('span', { class: 'field__label', text: o.label }),
      el('select', {
        class: 'select',
        onchange: (e) => {
          lobby.options[game.id] = Object.assign({}, lobby.options[game.id] || {}, { [o.key]: e.target.value });
          ctx.refresh();
        },
      }, o.choices.map((c) => el('option', { value: c.value, text: c.label, selected: String(c.value) === String(cur[o.key]) ? 'selected' : null }))),
    ])));
  }

  function rewardsCard(ctx) {
    const r = rewards();
    const num = (group, field) => el('input', {
      class: 'input pk-num', type: 'number', step: '1', value: String(r[group][field]),
      onchange: (e) => {
        const v = Math.round(Number(e.target.value) || 0);
        saveRewards((n) => { n[group][field] = v; });
      },
    });
    const row = (label, group) => el('div', { class: 'pk-reward-row' }, [
      el('span', { class: 'pk-reward-row__label', text: label }),
      el('label', {}, ['點數 ', num(group, 'points')]),
      el('label', {}, ['XP ', num(group, 'xp')]),
      el('label', {}, ['金幣 ', num(group, 'coins')]),
    ]);
    const body = el('div', { class: 'stack', style: { gap: '10px' } }, [
      row('🏆 勝方', 'win'),
      row('🎗️ 敗方（參加獎）', 'lose'),
      el('label', { class: 'row', style: { gap: '8px', flexWrap: 'wrap' } }, [
        el('span', { class: 'pk-reward-row__label', text: '🤝 平手時' }),
        el('select', {
          class: 'select', style: { maxWidth: '260px' },
          onchange: (e) => saveRewards((n) => { n.draw = e.target.value; }),
        }, [['both-lose', '雙方都拿參加獎'], ['both-win', '雙方都拿勝方獎勵'], ['none', '都不給']].map(([v, t]) =>
          el('option', { value: v, text: t, selected: r.draw === v ? 'selected' : null }))),
      ]),
      el('label', { class: 'row', style: { gap: '8px', cursor: 'pointer' } }, [
        el('input', { class: 'checkbox', type: 'checkbox', checked: r.absentSkip ? 'checked' : null, onchange: (e) => saveRewards((n) => { n.absentSkip = e.target.checked; }) }),
        el('span', { text: '兩組對戰時，今天請假的組員不發獎勵' }),
      ]),
      el('p', { class: 'card__sub', text: '兩組對戰時是「每位組員」各得上面的數量。比賽結束後要按「發放獎勵」才會真的加點，會記在點數紀錄裡，也可以從那裡撤銷。' }),
    ]);
    return el('div', { class: 'card' }, [
      el('button', {
        class: 'section-card__head', type: 'button', style: { width: '100%', padding: '0' },
        onclick: () => { lobby.showRewards = !lobby.showRewards; ctx.refresh(); },
      }, [
        el('div', {}, [
          el('h3', { class: 'card__title', text: '🎁 獎勵設定' }),
          el('p', { class: 'card__sub', text: '勝方 ' + fmtReward(r.win) + '｜敗方 ' + fmtReward(r.lose) }),
        ]),
        el('span', { class: 'muted', text: lobby.showRewards ? '▲ 收合' : '▼ 展開' }),
      ]),
      lobby.showRewards ? body : null,
    ]);
  }

  function fmtReward(x) {
    const parts = [];
    if (x.points) parts.push(x.points + ' 點');
    if (x.xp) parts.push(x.xp + ' XP');
    if (x.coins) parts.push(x.coins + ' 金幣');
    return parts.length ? parts.join('・') : '不發';
  }

  function historyCard(s) {
    const list = (s.pkHistory || []).slice(0, 10);
    if (!list.length) return null;
    return el('div', { class: 'card' }, [
      el('div', { class: 'card__head' }, [el('h3', { class: 'card__title', text: '📜 最近對戰' })]),
      el('div', { class: 'pk-history' }, list.map((h) => {
        const win = h.winner === 'A' ? h.a.name : h.winner === 'B' ? h.b.name : '';
        return el('div', { class: 'pk-history__row' }, [
          el('span', { class: 'pk-history__time', text: U.fmtDate ? U.fmtDate(h.ts) : new Date(h.ts).toLocaleDateString() }),
          el('span', { class: 'pk-history__game', text: h.gameName }),
          el('span', { class: 'pk-history__match' }, [
            el('b', { class: h.winner === 'A' ? 'is-win' : '', text: h.a.name }), ' vs ', el('b', { class: h.winner === 'B' ? 'is-win' : '', text: h.b.name }),
          ]),
          el('span', { class: 'pk-history__res', text: (win ? '🏆 ' + win : '🤝 平手') + (h.summary ? '（' + h.summary + '）' : '') }),
          el('span', { class: 'pk-history__paid', text: h.rewarded ? '已發獎勵' : '未發獎勵' }),
        ]);
      })),
    ]);
  }

  root.PetPk = { registerGame, render, games: () => games.slice() };
})(window);

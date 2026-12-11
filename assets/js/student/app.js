/* ===== 學生前台 ===== */
(function () {
  'use strict';

  const U = window.PetUtil;
  const M = window.PetModel;
  const S = window.PetStore;
  const { $, $$, el } = U;

  const LS_ME = 'classpet.me';
  let view = 'map';
  let meId = null;

  /* 從目前等級進度（levelFromXp 的結果）換算「還要多少 XP 才能到某個等級」，
     累加中間每一級的升級門檻，讓「還要幾 XP 解鎖新造型」可以直接跟目前的 XP 進度對照。 */
  function xpUntilLevel(lv, targetLevel) {
    if (targetLevel <= lv.level) return 0;
    let xp = lv.need - lv.inLevel;
    for (let l = lv.level + 1; l < targetLevel; l++) xp += M.xpForNext(l);
    return xp;
  }

  /* 每週勇氣邀請卡：自己選一項做到就好，不用每個人做一樣的事；老師觀察到就會用對應的守護行動規則加點 */
  const COURAGE_CARD_ITEMS = [
    { icon: '🌞', title: '傳遞暖光', example: '主動向一位同學說出具體的感謝或鼓勵。' },
    { icon: '🚀', title: '主動爭取', example: '在小組活動中，提出「這部分我想試試看」。' },
    { icon: '💡', title: '勇敢試想', example: '說出一個還不確定的想法，加上一句「我是這樣想的……」。' },
    { icon: '🔧', title: '修正再試', example: '修正一次自己的想法，分享「我改變想法是因為……」。' },
  ];

  /* ---------- 小元件 ---------- */
  function petAvatar(st, size, showCos) {
    const pet = M.petById(st.petId);
    const displayLevel = S.avatarDisplayLevel(st);
    const cos = showCos && st.equipped ? M.COSMETICS.find((c) => c.id === st.equipped) : null;
    return el('span', { class: 'mate__avatar', style: { width: size + 'px', height: size + 'px', fontSize: Math.round(size * 0.55) + 'px' } }, [
      M.petFace(pet, Math.round(size * 0.62), displayLevel, st.petPathId),
      cos ? el('span', { class: 'mate__cos', text: cos.emoji }) : null,
      st.petId ? el('span', { class: 'pet-avatar__badge pet-avatar__badge--stage', text: M.stageBadgeFor(pet, displayLevel), style: { right: '-4px', bottom: '-4px' } }) : null,
    ]);
  }

  function progressBar(percent, green) {
    return el('div', { class: 'bar' + (green ? ' bar--green' : '') }, [
      el('div', { class: 'bar__fill', style: { width: U.clamp(percent, 0, 100) + '%' } }),
    ]);
  }

  function sectionHead(eyebrow, title, sub, right) {
    return el('div', { class: 'sect__head' }, [
      el('div', {}, [
        el('div', { class: 'section-eyebrow', text: eyebrow }),
        el('h2', { class: 'section-title', text: title }),
        sub ? el('p', { class: 'section-sub', text: sub }) : null,
      ]),
      right || null,
    ]);
  }

  function me() {
    const s = S.get();
    return s.students.find((x) => x.id === meId) || null;
  }

  /* ---------- 身分選擇 ---------- */
  function openIdentityPicker() {
    const s = S.get();
    const body = el('div', {}, [
      el('p', { class: 'modal__text', text: '點選你的名字，就能看到自己的寵物與紀錄。' }),
      el('input', {
        class: 'input', placeholder: '搜尋姓名或座號…', style: { margin: '12px 0' },
        oninput: (e) => {
          const q = e.target.value.trim();
          $$('.picker-btn', body).forEach((b) => {
            b.classList.toggle('hide', !!q && b.dataset.k.indexOf(q) < 0);
          });
        },
      }),
      el('div', { class: 'picker-grid' }, s.students.map((st) =>
        el('button', {
          class: 'picker-btn', 'data-k': U.pad2(st.no) + st.name,
          onclick: () => { setMe(st.id); dlg.close(); },
        }, [
          el('div', { class: 'picker-btn__emoji' }, [
            st.petId ? M.petFace(M.petById(st.petId), 56, S.avatarDisplayLevel(st), st.petPathId) : el('span', { style: { fontSize: '40px' }, text: '🎁' }),
          ]),
          el('div', { class: 'picker-btn__name', text: st.name }),
          el('div', { class: 'picker-btn__no', text: U.pad2(st.no) + ' 號' }),
        ])
      )),
    ]);
    const dlg = U.modal({ title: '我是誰？', body, wide: true });
  }

  function setMe(id) {
    meId = id;
    try { localStorage.setItem(LS_ME, id); } catch (e) { /* 無痕模式略過 */ }
    render();
    const st = me();
    if (st) U.toast('哈囉，' + st.name + '！');
  }

  /* 老師新增學生時如果把寵物留白，學生第一次登入就會看到這個「抽第一隻寵物」畫面，
     不能用背景點擊或切頁跳過，一定要抽過才會消失；render() 每次都會呼叫這個檢查，
     用 firstPetDrawOpen 擋重複開窗（不然每次重新渲染都會疊一個新的視窗上去）。 */
  let firstPetDrawOpen = false;
  function maybeShowFirstPetDraw() {
    const st = me();
    if (!st || st.petId || firstPetDrawOpen) return;
    firstPetDrawOpen = true;
    const stage = el('div', { class: 'picker-stage' }, [
      el('div', { class: 'picker-stage__emoji', text: '🥚' }),
      el('div', { class: 'picker-stage__name', text: '點下面的按鈕，抽出屬於你的第一隻寵物吧！' }),
      el('div', { class: 'picker-stage__meta', text: '' }),
    ]);
    const drawBtn = el('button', { class: 'btn btn--primary', style: { width: '100%', marginTop: '14px' }, text: '🎲 免費抽一隻！' });
    const handle = U.modal({
      title: '🎉 歡迎加入班級寵物探險隊！',
      dismissable: false,
      body: el('div', { class: 'stack' }, [
        el('p', { class: 'modal__text', text: '每個人都會從普通或稀有等級的寵物裡，隨機抽到一隻專屬的第一隻寵物；抽到哪一隻就是哪一隻，沒辦法重抽。更稀有的傳說級寵物，之後養大、存夠金幣就有機會收藏到。' }),
        stage,
        drawBtn,
      ]),
      onClose: () => { firstPetDrawOpen = false; },
    });
    drawBtn.addEventListener('click', () => {
      const pool = S.firstDrawPool();
      if (!pool.length) { U.toast('目前還沒有可以抽的寵物，請老師先替寵物補上造型圖片', 'warn'); return; }
      drawBtn.disabled = true;
      stage.classList.add('is-rolling');
      let n = 0;
      const iv = setInterval(() => {
        const r = pool[Math.floor(Math.random() * pool.length)];
        stage.children[0].textContent = r.emoji;
        stage.children[1].textContent = r.name;
        if (++n > 14) {
          clearInterval(iv);
          stage.classList.remove('is-rolling');
          const result = S.drawFirstPet(st.id);
          setTimeout(() => {
            handle.close();
            if (!result || !result.ok) { U.toast((result && result.msg) || '抽獎失敗，請稍後再試', 'warn'); return; }
            U.toast('🎉 抽到了「' + M.petById(result.petId).name + '」！從今天開始一起冒險吧！', 'ok');
          }, 450);
        }
      }, 70);
    });
  }

  /* ---------- 升級慶祝 ---------- */
  function celebrate(st, level) {
    const pet = M.petById(st.petId);
    const stage = M.stageOf(level);
    U.modal({
      title: '🎉 升級了！',
      body: el('div', { class: 'levelup' }, [
        el('div', { class: 'levelup__face', text: pet.emoji }),
        el('div', { class: 'levelup__lv', text: (st.petName || pet.name) + ' Lv.' + level }),
        el('div', { class: 'levelup__note', text: '目前階段：' + stage.badge + ' ' + stage.name }),
      ]),
      actions: [{ label: '太棒了', kind: 'primary' }],
    });
  }

  /* ---------- 星野主線 ---------- */
  const LS_CELEBRATED = 'classpet.storyline.celebrated';
  /* 先用記憶體裡的 Set 擋重複（保證同一次瀏覽一定不會重播），localStorage 只是「換分頁/重新整理後還記得」的加分項，
     失敗（無痕模式、file:// 開啟、儲存空間被限制…）也不該讓通關動畫在同一次瀏覽裡一直跳出來。 */
  let celebratedMemory = new Set();
  function getCelebratedSet() {
    const set = new Set(celebratedMemory);
    try { (JSON.parse(localStorage.getItem(LS_CELEBRATED) || '[]')).forEach((k) => set.add(k)); }
    catch (e) { /* 忽略，退回只在這次瀏覽記住 */ }
    return set;
  }
  function markCelebrated(key) {
    celebratedMemory.add(key);
    try {
      const stored = new Set(JSON.parse(localStorage.getItem(LS_CELEBRATED) || '[]'));
      stored.add(key);
      localStorage.setItem(LS_CELEBRATED, JSON.stringify(Array.from(stored)));
    } catch (e) { /* 忽略，這只是動畫要不要重播，不影響獎勵是否已發放 */ }
  }

  /* 通關動畫只播一次：領獎與過關判定都在資料層完成（冪等），這裡只是記錄「這台裝置這位同學看過了沒」 */
  function maybeCelebrateStoryline() {
    const st = me();
    if (!st) return;
    const story = S.get().storyline;
    if (!story || !story.active) return;
    const celebrated = getCelebratedSet();
    const c = story.chapters.find((ch) => ch.cleared && ch.rewardGranted && !celebrated.has(st.id + ':' + ch.id));
    if (!c) return;
    markCelebrated(st.id + ':' + c.id);
    U.modal({
      title: (c.rewardEmoji || '🏮') + ' ' + c.name + ' 通關了！',
      body: el('div', { class: 'stack' }, [
        el('div', { style: { textAlign: 'center' } }, [lighthouseImg(c, 'cleared', 130)]),
        el('p', { class: 'modal__text', text: c.clearStory }),
        el('p', { class: 'card__sub', style: { marginTop: '8px' }, text: (c.rewardEmoji || '🎁') + ' 獎勵：' + c.rewardTitle }),
      ]),
      actions: [{ label: '太棒了！', kind: 'primary' }],
      onClose: () => maybeCelebrateStoryline(),
    });
  }

  /* 燈塔圖示：有圖就用圖（未解鎖時用 CSS 變灰暗，不用另外準備「熄滅版」），沒有圖就退回 emoji */
  function lighthouseImg(c, state, size) {
    if (!c.lighthouseImg) return el('span', { text: state === 'locked' ? '🔒' : (c.rewardEmoji || '🗼') });
    return el('img', {
      src: c.lighthouseImg, alt: c.name,
      class: 'lighthouse__img' + (state === 'locked' ? ' is-dim' : ''),
      style: size ? { width: size + 'px', height: size + 'px' } : null,
    });
  }

  /* 守護行動的雙指標進度（行動次數／參與人數），兩個門檻都是選填，都是 0 就不顯示 */
  function chapterActionLine(c) {
    if (!(c.actionTarget > 0 || c.participantTarget > 0)) return null;
    const prog = S.storylineChapterActionProgress(S.get(), c.id);
    const parts = [];
    if (c.actionTarget > 0) parts.push('行動 ' + prog.count + ' ／ ' + c.actionTarget + ' 次');
    if (c.participantTarget > 0) parts.push('參與夥伴 ' + prog.participants + ' ／ ' + c.participantTarget + ' 人');
    const doneAction = c.actionTarget <= 0 || prog.count >= c.actionTarget;
    const doneParticipant = c.participantTarget <= 0 || prog.participants >= c.participantTarget;
    let hint;
    if (doneAction && doneParticipant) hint = '這部分條件都達成囉！';
    else if (c.participantTarget > 0 && !doneParticipant) hint = '再邀請 ' + (c.participantTarget - prog.participants) + ' 位夥伴一起加入！';
    else hint = '繼續累積行動次數！';
    return el('p', { class: 'card__sub', style: { marginTop: '6px' }, text: parts.join('　') + '　' + hint });
  }

  function openChapterDetail(c, state) {
    if (state === 'locked') {
      U.modal({
        title: '🔒 ' + c.name,
        body: el('div', {}, [
          el('div', { style: { textAlign: 'center', marginBottom: '12px' } }, [lighthouseImg(c, state, 96)]),
          el('p', { class: 'modal__text', text: '這座燈塔還沒解鎖，完成前面的關卡後就能揭開它的故事。' }),
          el('p', { class: 'card__sub', style: { marginTop: '8px' }, text: '獎勵預覽：' + (c.rewardEmoji ? c.rewardEmoji + ' ' : '') + c.rewardTitle }),
        ]),
        actions: [{ label: '關閉' }],
      });
      return;
    }
    const stars = S.storylineStars(S.get());
    U.modal({
      title: (state === 'cleared' ? '✅ ' : '🚀 ') + '第 ' + c.order + ' 關・' + c.name,
      body: el('div', {}, [
        el('div', { style: { textAlign: 'center', marginBottom: '12px' } }, [lighthouseImg(c, state, 110)]),
        el('p', { class: 'modal__text', text: state === 'cleared' ? c.clearStory : c.intro }),
        state === 'cleared'
          ? el('p', { class: 'card__sub', style: { marginTop: '10px' }, text: '通關時間：' + U.fmtDate(c.clearedAt) + '　·　獎勵：' + (c.rewardEmoji ? c.rewardEmoji + ' ' : '') + c.rewardTitle })
          : el('div', { style: { marginTop: '10px' } }, [
              progressBar(Math.round((stars / c.threshold) * 100), true),
              el('div', { class: 'row row--between', style: { marginTop: '6px', fontSize: '13px' } }, [
                el('span', { text: '共同任務：' + c.taskTitle }),
                el('b', { text: c.taskDone ? '已完成' : '未完成' }),
              ]),
              chapterActionLine(c),
            ]),
      ]),
      actions: [{ label: '關閉' }],
    });
  }

  function storylineSection(s) {
    const story = s.storyline;
    if (!story || !story.active) return null;
    const stars = S.storylineStars(s);
    const idx = S.storylineCurrentIndex(s);
    const allCleared = idx >= story.chapters.length;
    const cur = story.chapters[Math.min(idx, story.chapters.length - 1)];

    const lighthouses = el('div', { class: 'lighthouse-row' }, story.chapters.map((c, i) => {
      const state = c.cleared ? 'cleared' : (i === idx ? 'current' : 'locked');
      return el('button', { class: 'lighthouse lighthouse--' + state, onclick: () => openChapterDetail(c, state) }, [
        el('div', { class: 'lighthouse__icon' }, [lighthouseImg(c, state)]),
        el('div', { class: 'lighthouse__name', text: c.name }),
        el('div', { class: 'lighthouse__label', text: state === 'cleared' ? '已點亮' : (state === 'current' ? '進行中' : '未解鎖') }),
      ]);
    }));

    return el('section', { class: 'sect sect--soft' }, [
      el('div', { class: 'wrap wrap--wide' }, [
        sectionHead('星野主線', story.title, allCleared ? '五座燈塔全部點亮，故事完結！' : ('第 ' + cur.order + ' 關・' + cur.name + '（建議第 ' + cur.week + ' 週完成）')),
        lighthouses,
        allCleared ? null : chapterProgressCard(cur, stars),
      ]),
    ]);
  }

  function chapterProgressCard(c, stars) {
    const left = Math.max(0, c.threshold - stars);
    let statusText;
    if (stars >= c.threshold && !c.taskDone) statusText = '⭐ 星光已集滿，等待老師確認共同任務';
    else if (stars < c.threshold) statusText = '還差 ' + left + ' 顆星光';
    else statusText = '條件都符合，即將點亮燈塔！';
    return el('div', { class: 'card', style: { marginTop: '16px' } }, [
      el('p', { class: 'card__sub', text: c.intro }),
      el('div', { style: { marginTop: '10px' } }, [progressBar(Math.round((stars / c.threshold) * 100), true)]),
      el('div', { class: 'row row--between', style: { marginTop: '8px', fontSize: '13px' } }, [
        el('span', { text: '本篇章星光 ' + stars.toLocaleString() }),
        el('b', { text: stars.toLocaleString() + ' / ' + c.threshold.toLocaleString() }),
      ]),
      el('div', { class: 'row row--between', style: { marginTop: '10px', flexWrap: 'wrap', gap: '8px' } }, [
        el('span', { class: 'pill' + (c.taskDone ? '' : ' pill--gray'), text: (c.taskDone ? '✅ ' : '⏳ ') + c.taskTitle }),
        el('span', { class: 'muted', style: { fontSize: '12.5px' }, text: statusText }),
      ]),
      el('div', { class: 'muted', style: { fontSize: '12.5px', marginTop: '8px' }, text: '過關獎勵：' + (c.rewardEmoji ? c.rewardEmoji + ' ' : '') + c.rewardTitle }),
      chapterActionLine(c),
    ]);
  }

  /* ================= 視圖：探險地圖 ================= */
  function viewMap() {
    const s = S.get();
    const st = me();
    const lv = st ? M.levelFromXp(st.xp) : null;
    const pet = st ? M.petById(st.petId) : M.petById(M.PETS[5].id);
    /* 首頁右下角那隻大的展示寵物可能跟主寵物不一樣（學生自己在收藏頁指定的），
       但旁邊「Lv.X／再幾 XP 升級」這些文字說明一律照主寵物算，成長只跟主寵物有關。 */
    const displayInst = st ? (S.petInstances(st).find((i) => i.key === (st.displayPetKey || 'main')) || { ref: st }).ref : null;
    const displayPet = displayInst ? M.petById(displayInst.petId) : pet;
    const mission = s.classMission;
    const story = s.storyline;
    const storyActive = !!(story && story.active);
    const storyIdx = storyActive ? S.storylineCurrentIndex(s) : -1;
    const storyChapter = storyActive && storyIdx < story.chapters.length ? story.chapters[storyIdx] : null;
    const heroBgChapter = storyChapter || (storyActive ? story.chapters[story.chapters.length - 1] : null);
    const storyStars = storyActive ? S.storylineStars(s) : 0;
    const missionLeft = storyChapter ? Math.max(0, storyChapter.threshold - storyStars) : Math.max(0, mission.target - mission.progress);
    const day = Math.max(1, Math.round((Date.now() - s.classInfo.startedAt) / 86400000));

    const deco = el('div', { class: 'hero__deco' });
    [['🌲', 6, 18], ['🌳', 14, 52], ['🌲', 24, 12], ['🌸', 30, 70], ['🌲', 40, 30],
     ['🍄', 47, 74], ['🌳', 58, 16], ['⭐', 52, 42], ['🌲', 70, 26], ['🌷', 78, 64],
     ['🌲', 86, 20], ['🦋', 64, 58]].forEach(([e, left, top]) => {
      deco.appendChild(el('span', { text: e, style: { left: left + '%', top: top + '%' } }));
    });

    const usePhotoHero = !!(heroBgChapter && heroBgChapter.bg);
    return el('div', {}, [
      el('section', { class: 'hero' + (usePhotoHero ? ' hero--photo' : ''), style: usePhotoHero ? { backgroundImage: "url('" + heroBgChapter.bg + "')" } : null }, [
        usePhotoHero ? null : el('div', { class: 'hero__path' }),
        usePhotoHero ? null : deco,
        el('div', { class: 'wrap wrap--wide hero__inner' }, [
          el('div', { class: 'hero-card' }, [
            el('div', { class: 'hero-card__eyebrow', text: '第 ' + day + ' 天 · ' + s.classInfo.term }),
            el('h1', { class: 'hero-card__title', html: (st ? st.name : s.classInfo.className) + '的<br>星光冒險' }),
            el('p', { class: 'hero-card__desc', text: '每一次專注、合作與勇敢，都會讓班級的探險地圖再前進一步。' }),
            st
              ? (() => {
                  const pathName = st.petPathId ? M.petPathName(pet, st.petPathId) : '';
                  const nextStage = (M.stageLevelsForPet(pet) || []).find((t) => (t.minLevel || 1) > lv.level);
                  return el('div', { class: 'hero-card__pet' }, [
                    el('span', { style: { fontSize: '30px' } }, [M.petFace(pet, 34, S.avatarDisplayLevel(st), st.petPathId)]),
                    el('div', { class: 'grow' }, [
                      el('div', { style: { fontWeight: 800 }, text: (st.petName || pet.name) + (pathName ? '・' + pathName : '') + ' Lv.' + lv.level }),
                      el('div', { class: 'muted', style: { fontSize: '13px' }, text: '再獲得 ' + (lv.need - lv.inLevel) + ' XP 升到 Lv.' + (lv.level + 1) }),
                      nextStage
                        ? el('div', { class: 'muted', style: { fontSize: '13px' }, text: '再 ' + xpUntilLevel(lv, nextStage.minLevel) + ' XP 解鎖新造型（Lv.' + nextStage.minLevel + '・' + nextStage.name + '）' })
                        : null,
                    ]),
                  ]);
                })()
              : el('button', { class: 'btn btn--green', style: { marginTop: '16px' }, text: '選擇我是誰 →', onclick: openIdentityPicker }),
          ]),
          el('div', { class: 'hero-stats' }, [
            statChip('🌟', '班級星星', s.classInfo.classStars.toLocaleString()),
            statChip('🔥', '連續探險', s.classInfo.classStreak + ' 天'),
            statChip('🏆', '已解鎖徽章', s.classInfo.badgeCount + ' 枚'),
            st ? statChip('🪙', '我的金幣', st.coins) : null,
          ]),
        ]),
        el('div', { class: 'hero__bottom' }, [
          el('div', { class: 'wrap wrap--wide' }, [
          el('div', { class: 'hero-mission' }, storyChapter ? [
            el('div', { class: 'hero-mission__label', text: '🌟 星野主線・第 ' + storyChapter.order + ' 關 ' + storyChapter.name }),
            el('div', { class: 'hero-mission__title', text: storyChapter.taskTitle }),
            progressBar(Math.round((storyStars / storyChapter.threshold) * 100)),
            el('div', { class: 'row row--between', style: { marginTop: '8px', fontSize: '13px' } }, [
              el('span', { text: '本篇章星光 ' + storyStars }),
              el('b', { text: storyStars + ' / ' + storyChapter.threshold }),
            ]),
          ] : storyActive ? [
            el('div', { class: 'hero-mission__label', text: '🌟 星野主線' }),
            el('div', { class: 'hero-mission__title', text: '五座燈塔全部點亮了！' }),
          ] : [
            el('div', { class: 'hero-mission__label', text: mission.icon + ' 本週共同任務' }),
            el('div', { class: 'hero-mission__title', text: mission.title }),
            progressBar(Math.round((mission.progress / mission.target) * 100)),
            el('div', { class: 'row row--between', style: { marginTop: '8px', fontSize: '13px' } }, [
              el('span', { text: '全班累積 ' + mission.progress + ' 點' }),
              el('b', { text: mission.progress + ' / ' + mission.target }),
            ]),
          ]),
          ]),
        ]),
        el('div', { class: 'hero-pet' }, [
          el('div', { class: 'hero-pet__bubble', text: storyChapter ? ('再 ' + missionLeft + ' 顆星光就能點亮下一座燈塔！') : ('再 ' + missionLeft + ' 點就能打開森林寶箱！') }),
          el('div', { class: 'hero-pet__face' }, [M.petFace(displayPet, 220, displayInst ? S.avatarDisplayLevel(displayInst) : 1, displayInst ? displayInst.petPathId : null)]),
        ]),
      ]),

      storylineSection(s),

      el('section', { class: 'sect' }, [
        el('div', { class: 'wrap wrap--wide' }, [
          sectionHead('今天也有進步', '今日任務與榮譽榜', '除了名次，也看見堅持、合作與每一次小小進步。',
            el('span', { class: 'pill pill--gold', text: '⭐ 今日 ' + S.todayPoints() + ' 次好行為' })),
          el('div', { class: 'grid-2' }, [
            el('div', { class: 'card' }, [
              el('h3', { class: 'card__title', text: '今日任務' }),
              el('div', { style: { marginTop: '14px' } }, s.dailyTasks.map(taskRow)),
            ]),
            el('div', { class: 'card' }, [
              el('h3', { class: 'card__title', text: '本週進步亮點' }),
              el('div', { style: { marginTop: '14px' } }, weeklyTop(5).map(rankRow)),
            ]),
          ]),
        ]),
      ]),

      el('section', { class: 'sect sect--soft' }, [
        el('div', { class: 'wrap wrap--wide' }, [
          sectionHead('小隊一起走', '冒險小隊進度', '小隊的點數會一起累積，解鎖共同獎勵。'),
          el('div', { class: 'grid-3' }, s.groups.map(groupCard)),
        ]),
      ]),
    ]);
  }

  function statChip(icon, label, value) {
    return el('div', { class: 'stat-chip' }, [
      el('span', { class: 'stat-chip__icon', text: icon }),
      el('span', { class: 'stat-chip__label', text: label }),
      el('span', { class: 'stat-chip__value', text: String(value) }),
    ]);
  }

  function taskRow(t) {
    const goal = M.taskTarget(t, S.get().students.length);
    const done = t.done >= goal;
    return el('div', { class: 'task-row' + (done ? ' is-done' : '') }, [
      el('span', { class: 'task-row__icon', text: t.icon }),
      el('div', { class: 'grow' }, [
        el('div', { class: 'task-row__title', text: t.title }),
        el('div', { class: 'task-row__meta', text: (done ? '✅ 全班完成！' : '已完成 ' + t.done + ' / ' + goal) + (!done && M.taskBonusText(t) ? '・全班完成可得 ' + M.taskBonusText(t) : '') }),
      ]),
      el('span', { class: 'task-row__xp', text: M.taskRewardText(t) }),
    ]);
  }

  function weeklyTop(n) {
    const s = S.get();
    return s.students
      .map((st) => ({ st, gain: S.weeklyGain(st.id) }))
      .sort((a, b) => b.gain - a.gain)
      .slice(0, n);
  }

  function rankRow(item, i) {
    const st = item.st;
    const g = S.group(st.groupId);
    const lv = M.levelFromXp(st.xp).level;
    return el('div', { class: 'rank-row' + (i < 3 ? ' rank-row--top' : '') }, [
      el('span', { class: 'rank-row__no', text: String(i + 1) }),
      petAvatar(st, 40, true),
      el('div', { class: 'grow' }, [
        el('div', { class: 'rank-row__name', text: st.name }),
        el('div', { class: 'rank-row__meta', text: (g ? g.name : '') + ' · 寵物 Lv.' + lv }),
      ]),
      el('span', { class: 'rank-row__gain', text: '+' + item.gain + ' 進步' }),
    ]);
  }

  /* 小隊寶箱：小隊點數每集滿一個門檻（老師在班級設定調的 step）就多一個寶箱可以開。
     學生前台只顯示進度跟集滿的提示，不提供開箱按鈕——開箱是在老師端「學生與小組」頁
     的小隊卡片上，由老師自己開，或是上課時叫學生出來按老師的畫面，比較適合當成
     一個課堂上的小儀式，而不是學生自己在座位上就能默默點掉。 */
  function groupCard(g) {
    const s = S.get();
    const members = s.students.filter((x) => x.groupId === g.id);
    const chest = S.groupChestInfo(g.id);
    const percent = Math.min(100, Math.round(((chest.pts - chest.opened * chest.step) / chest.step) * 100));
    return el('div', { class: 'card card--flat' }, [
      el('div', { class: 'row', style: { gap: '10px' } }, [
        el('span', { style: { fontSize: '26px' }, text: g.emoji }),
        el('div', { class: 'grow' }, [
          el('div', { style: { fontWeight: 800, fontSize: '17px' }, text: g.name }),
          el('div', { class: 'muted', style: { fontSize: '13px' }, text: members.length + ' 位隊員' }),
        ]),
        el('span', { class: 'pill pill--gold', text: chest.pts + ' 點' }),
      ]),
      el('div', { style: { marginTop: '14px' } }, [progressBar(percent, true)]),
      chest.pending > 0
        ? el('div', { class: 'muted', style: { fontSize: '12.5px', marginTop: '6px' }, text: '🎁 小隊寶箱已經集滿了！可以請老師幫忙開啟～' })
        : el('div', { class: 'muted', style: { fontSize: '12.5px', marginTop: '6px' }, text: '距離下一個小隊寶箱還差 ' + Math.max(0, chest.nextTarget - chest.pts) + ' 點' }),
      el('div', { class: 'row', style: { marginTop: '12px', flexWrap: 'wrap', gap: '6px' } },
        members.slice(0, 8).map((m) => el('span', { title: m.name }, [M.petFace(M.petById(m.petId), 28, S.avatarDisplayLevel(m), m.petPathId)]))),
    ]);
  }

  /* ================= 視圖：我的寵物 ================= */
  /* 造型收藏：把「已經達到過的造型階段」都列出來，已達到的可以直接點來穿上（純外觀選擇，
     不影響等級、XP 或畫面上顯示的階段名稱），還沒達到的用灰階＋鎖頭顯示，點了也沒作用。 */
  /* instanceKey 是 'main'（主寵物）或某個 st.pets[].id（收藏中的寵物）；不傳就當主寵物，
     維持舊呼叫方式不用改。等級一律照這隻寵物自己的 xp 算，不是登入學生的主寵物等級。 */
  function resolvePetInstance(st, instanceKey) {
    if (!instanceKey || instanceKey === 'main') return st;
    return (st.pets || []).find((p) => p.id === instanceKey) || st;
  }

  function stageGalleryCard(st, pet, instanceKey) {
    const inst = resolvePetInstance(st, instanceKey);
    const lv = M.levelFromXp(inst.xp || 0);
    const levels = M.stageLevelsForPet(pet) || [];
    let autoIdx = 0;
    levels.forEach((t, i) => { if ((t.minLevel || 1) <= lv.level) autoIdx = i; });
    const overrideOk = inst.avatarStageIdx !== null && inst.avatarStageIdx !== undefined
      && levels[inst.avatarStageIdx] && (levels[inst.avatarStageIdx].minLevel || 1) <= lv.level;
    const activeIdx = overrideOk ? inst.avatarStageIdx : autoIdx;
    const unlockedCount = levels.filter((t) => (t.minLevel || 1) <= lv.level).length;
    return el('div', { class: 'card' }, [
      el('div', { class: 'card__head' }, [
        el('div', {}, [
          el('h3', { class: 'card__title', text: '造型收藏' }),
          el('p', { class: 'card__sub', text: '已經達到的造型都能隨時穿上，不會影響等級、XP 或目前的階段名稱。' }),
        ]),
        el('span', { class: 'pill', text: unlockedCount + ' / ' + levels.length }),
      ]),
      el('div', { class: 'cos-grid' }, levels.map((t, idx) => {
        const unlocked = (t.minLevel || 1) <= lv.level;
        const active = idx === activeIdx;
        return el('button', {
          class: 'cos' + (unlocked ? ' is-owned' : ' is-locked') + (active ? ' is-equipped' : ''),
          onclick: () => {
            if (!unlocked) return U.toast('升到 Lv.' + (t.minLevel || 1) + ' 才會解鎖', 'warn');
            S.setAvatarStageFor(st.id, instanceKey || 'main', idx);
            U.toast('換上「' + t.name + '」造型！');
          },
        }, [
          active ? el('span', { class: 'cos__tag', text: '穿著中' }) : null,
          el('div', {
            style: { marginBottom: '6px', filter: unlocked ? 'none' : 'grayscale(1)', opacity: unlocked ? 1 : .55 },
          }, [M.petFace(pet, 76, t.minLevel || 1, inst.petPathId)]),
          unlocked ? null : el('span', { style: { position: 'absolute', top: '8px', right: '8px', fontSize: '16px' }, text: '🔒' }),
          el('div', { class: 'cos__name', text: t.name }),
          el('div', { class: 'cos__meta', text: unlocked ? 'Lv.' + (t.minLevel || 1) : '需 Lv.' + (t.minLevel || 1) }),
        ]);
      })),
    ]);
  }

  /* 身分路線卡：V4 之前顯示預告，V4 之後可以選擇／切換／解鎖新路線；已解鎖的路線隨時免費切換，
     不影響等級、XP、星光；還沒解鎖的路線要花金幣購買（金額看老師設定，班級名額額滿會被擋下），
     或等老師贈送、或從星野主線關卡獎勵拿到。instanceKey 同上，不傳就是主寵物。 */
  function petPathCard(st, pet, instanceKey) {
    const inst = resolvePetInstance(st, instanceKey);
    const lv = M.levelFromXp(inst.xp || 0);
    const s = S.get();
    const paths = M.allowedPathsForPet(pet);
    const cost = Math.max(0, (s.settings || {}).pathUnlockCost || 0);
    const branchStage = M.stageLevelsForPet(pet)[M.PATH_BRANCH_STAGE_INDEX] || {};
    const branchLevel = branchStage.minLevel || 1;
    const branchName = branchStage.name || '';
    if (lv.level < branchLevel) {
      return el('div', { class: 'card' }, [
        el('h3', { class: 'card__title', text: '🌟 身分路線' }),
        el('p', { class: 'card__sub', text: '升到 Lv.' + branchLevel + '（' + branchName + '）就能選擇一條專屬的成長路線，外型會從這裡開始分岔！' }),
        el('div', { class: 'row', style: { gap: '8px', flexWrap: 'wrap', marginTop: '10px' } }, paths.map((p) => el('span', { class: 'pill pill--gray', text: M.petPathName(pet, p.id) }))),
      ]);
    }
    return el('div', { class: 'card' }, [
      el('div', { class: 'card__head' }, [
        el('div', {}, [
          el('h3', { class: 'card__title', text: '🌟 身分路線' }),
          el('p', { class: 'card__sub', text: '已經解鎖過的路線可以隨時免費切換；還沒解鎖的要花 🪙' + cost + ' 金幣購買，或等老師贈送、完成星野主線任務。' }),
        ]),
      ]),
      el('div', { class: 'cos-grid' }, paths.map((p) => {
        const unlocked = (inst.unlockedPaths || []).indexOf(p.id) >= 0;
        const active = inst.petPathId === p.id;
        const doChoose = () => {
          const r = S.choosePetPathFor(st.id, instanceKey || 'main', p.id);
          if (!r.ok) return U.toast(r.msg, 'warn');
          U.toast(r.unlocked ? '🎉 花費 ' + cost + ' 金幣解鎖了「' + M.petPathName(pet, p.id) + '」路線！' : '已切換成「' + M.petPathName(pet, p.id) + '」');
        };
        return el('button', {
          class: 'cos' + (unlocked ? ' is-owned' : '') + (active ? ' is-equipped' : ''),
          onclick: () => {
            // 已經解鎖過的路線免費切換，不用問；還沒解鎖、會真的扣金幣的才需要先確認
            if (!unlocked && cost > 0) {
              U.confirmDialog('花 ' + cost + ' 金幣解鎖「' + M.petPathName(pet, p.id) + '」？', '解鎖後可以隨時免費切換回來，但花掉的金幣不會退還。', '解鎖').then((ok) => { if (ok) doChoose(); });
            } else {
              doChoose();
            }
          },
        }, [
          active ? el('span', { class: 'cos__tag', text: '使用中' }) : null,
          el('div', { style: { marginBottom: '6px' } }, [M.petFace(pet, 76, lv.level, p.id)]),
          el('div', { class: 'cos__name', text: M.petPathName(pet, p.id) }),
          el('div', { class: 'cos__meta', text: unlocked ? '已解鎖' : '🪙 ' + cost + ' 金幣解鎖' }),
        ]);
      })),
    ]);
  }

  /* 第一次升到 V4 時，跳出一次性的選擇路線視窗；用跟通關動畫同一套「這次瀏覽記過了沒」機制擋重複跳出 */
  function maybeShowPathChoice() {
    const st = me();
    if (!st) return;
    const lv = M.levelFromXp(st.xp);
    const pet = M.petById(st.petId);
    const branchStage = M.stageLevelsForPet(pet)[M.PATH_BRANCH_STAGE_INDEX] || {};
    const branchLevel = branchStage.minLevel || 1;
    if (lv.level < branchLevel) return;
    if ((st.unlockedPaths || []).length > 0) return;
    const key = 'pathprompt:' + st.id;
    if (getCelebratedSet().has(key)) return;
    markCelebrated(key);
    const paths = M.allowedPathsForPet(pet);
    const dlg = U.modal({
      title: '🌟 選擇專屬身分路線！',
      wide: true,
      body: el('div', { class: 'stack' }, [
        el('p', { class: 'modal__text', text: (st.petName || pet.name) + ' 長大到「' + (branchStage.name || '') + '」了！選一條路線，接下來的造型都會走這條路，之後也能在「我的寵物」隨時切換或解鎖其他路線。' }),
        el('div', { class: 'cos-grid' }, paths.map((p) => el('button', {
          class: 'cos',
          onclick: () => {
            const r = S.choosePetPath(st.id, p.id);
            if (!r.ok) return U.toast(r.msg, 'warn');
            U.toast('🎉 選擇了「' + M.petPathName(pet, p.id) + '」路線！');
            dlg.close();
          },
        }, [
          el('div', { style: { marginBottom: '6px' } }, [M.petFace(pet, 76, lv.level, p.id)]),
          el('div', { class: 'cos__name', text: M.petPathName(pet, p.id) }),
        ]))),
      ]),
      actions: [{ label: '稍後再選' }],
    });
  }

  /* 開一個小視窗管理「這隻收藏的寵物」的路線／造型，跟主寵物頁面共用同一套卡片元件；
     用 S.subscribe 讓視窗內容在每次資料變動後自動重畫，不然點了按鈕畫面會停在舊狀態。 */
  function openInstanceManager(studentId, instanceKey, pet) {
    const bodyEl = el('div', { class: 'stack' });
    function paint() {
      const freshSt = S.student(studentId);
      if (!freshSt) return;
      bodyEl.innerHTML = '';
      bodyEl.appendChild(petPathCard(freshSt, pet, instanceKey));
      bodyEl.appendChild(stageGalleryCard(freshSt, pet, instanceKey));
    }
    paint();
    const unsub = S.subscribe(paint);
    U.modal({ title: '管理「' + pet.name + '」', wide: true, body: bodyEl, actions: [{ label: '完成' }], onClose: unsub });
  }

  /* 抽獎：轉動動畫跟教師端抽籤同一套手感，結算才真正呼叫 S.drawPetGacha 扣款／發寵物。 */
  function openGachaDraw(studentId) {
    const st = S.student(studentId);
    const cost = Math.max(0, (S.get().settings || {}).gachaCost || 0);
    if ((st.coins || 0) < cost) return U.toast('金幣不夠，還差 ' + (cost - (st.coins || 0)) + ' 金幣', 'warn');
    const pool = M.allPets();
    const stage = el('div', { class: 'picker-stage' }, [
      el('div', { class: 'picker-stage__emoji', text: '🎰' }),
      el('div', { class: 'picker-stage__name', text: '抽獎中…' }),
      el('div', { class: 'picker-stage__meta', text: '' }),
    ]);
    const handle = U.modal({ title: '🎰 抽獎', body: stage });
    stage.classList.add('is-rolling');
    let n = 0;
    const iv = setInterval(() => {
      const r = pool[Math.floor(Math.random() * pool.length)];
      stage.children[0].textContent = r.emoji;
      stage.children[1].textContent = r.name;
      if (++n > 14) {
        clearInterval(iv);
        stage.classList.remove('is-rolling');
        const result = S.drawPetGacha(studentId);
        setTimeout(() => {
          handle.close();
          if (!result || !result.ok) { U.toast((result && result.msg) || '抽獎失敗', 'warn'); return; }
          if (result.duplicate) { U.toast('寵物已經全部擁有了，退回 🪙' + result.refund + ' 金幣', 'ok'); return; }
          U.toast('🎉 抽到了「' + M.petById(result.petId).name + '」！', 'ok');
        }, 450);
      }
    }, 70);
  }

  /* ================= 視圖：寵物收藏 ================= */
  function viewCollection() {
    const st = me();
    if (!st) return needIdentity('選擇身分後，就能查看收藏的寵物。');
    const s = S.get();
    const lv = M.levelFromXp(st.xp);
    const unlockLevel = (s.settings || {}).petCollectUnlockLevel || 0;

    if (!S.canCollectPets(st)) {
      return el('div', { class: 'sect' }, [
        el('div', { class: 'wrap wrap--wide' }, [
          sectionHead('寵物收藏', '尚未解鎖', '主寵物升到 Lv.' + unlockLevel + ' 之後，就能開始花金幣領養或抽獎收藏其他寵物。'),
          el('div', { class: 'card', style: { textAlign: 'center', padding: '44px' } }, [
            el('div', { style: { fontSize: '48px' }, text: '🔒' }),
            el('p', { class: 'card__sub', style: { marginTop: '10px' }, text: '目前 Lv.' + lv.level + '，再升 ' + Math.max(0, unlockLevel - lv.level) + ' 級就能解鎖' }),
          ]),
        ]),
      ]);
    }

    const instances = S.petInstances(st);
    const ownedIds = instances.map((inst) => inst.ref.petId);
    const gachaCost = Math.max(0, (s.settings || {}).gachaCost || 0);
    const displayKey = st.displayPetKey || 'main';

    return el('div', { class: 'sect' }, [
      el('div', { class: 'wrap wrap--wide' }, [
        sectionHead('寵物收藏', '已擁有 ' + instances.length + ' / ' + M.allPets().length + ' 隻', '「主寵物」才會繼續成長；「首頁展示」只是換一張臉給大家看，不影響誰在成長。'),

        el('div', { class: 'card' }, [
          el('h3', { class: 'card__title', text: '已擁有' }),
          el('div', { class: 'cos-grid' }, instances.map(({ key, ref }) => {
            const pet = M.petById(ref.petId);
            const ilv = M.levelFromXp(ref.xp || 0);
            const isMain = key === 'main';
            const isDisplay = displayKey === key;
            return el('div', { class: 'cos' + (isMain ? ' is-owned' : '') }, [
              isMain ? el('span', { class: 'cos__tag', text: '主寵物' }) : null,
              el('div', { style: { marginBottom: '6px' } }, [M.petFace(pet, 76, S.avatarDisplayLevel(ref), ref.petPathId)]),
              el('div', { class: 'cos__name', text: ref.petName || pet.name }),
              el('div', { class: 'cos__meta', text: 'Lv.' + ilv.level + (isDisplay ? '　🏠 展示中' : '') }),
              el('div', { class: 'row', style: { gap: '4px', marginTop: '8px', flexWrap: 'wrap', justifyContent: 'center' } }, [
                !isMain ? el('button', {
                  class: 'btn btn--ghost btn--sm', text: '設為主寵物',
                  onclick: () => { S.switchMainPet(st.id, key); U.toast('已切換主寵物！'); },
                }) : null,
                !isDisplay ? el('button', {
                  class: 'btn btn--ghost btn--sm', text: '設為展示',
                  onclick: () => { S.setDisplayPet(st.id, key); U.toast('已設定首頁展示！'); },
                }) : null,
                el('button', { class: 'btn btn--ghost btn--sm', text: '造型／路線', onclick: () => openInstanceManager(st.id, key, pet) }),
              ]),
            ]);
          })),
        ]),

        el('div', { class: 'card' }, [
          el('div', { class: 'card__head' }, [
            el('div', {}, [
              el('h3', { class: 'card__title', text: '🎰 抽獎' }),
              el('p', { class: 'card__sub', text: '花 🪙' + gachaCost + ' 金幣，隨機抽一隻還沒擁有的寵物；稀有度越高越少見。' }),
            ]),
          ]),
          el('button', { class: 'btn btn--primary', style: { width: '100%' }, text: '🎰 抽獎（🪙' + gachaCost + '）', onclick: () => openGachaDraw(st.id) }),
        ]),

        el('div', { class: 'card' }, [
          el('h3', { class: 'card__title', text: '尚未擁有' }),
          el('div', { class: 'cos-grid' }, M.allPets().filter((p) => ownedIds.indexOf(p.id) < 0).map((p) => {
            const rd = (s.petRarities || []).find((r) => r.id === (p.rarity || 'common')) || { name: '', adoptCost: 0 };
            return el('button', {
              class: 'cos',
              onclick: () => {
                const r = S.adoptPet(st.id, p.id);
                if (!r.ok) return U.toast(r.msg, 'warn');
                U.toast('🎉 領養了「' + p.name + '」！');
              },
            }, [
              el('div', { style: { marginBottom: '6px' } }, [M.petFace(p, 76, 1)]),
              el('div', { class: 'cos__name', text: p.name }),
              el('div', { class: 'cos__meta', text: rd.name + '・🪙' + rd.adoptCost }),
            ]);
          })),
        ]),
      ]),
    ]);
  }

  function viewPet() {
    const st = me();
    if (!st) return needIdentity('選擇身分後，就能照顧你的寵物。');

    const lv = M.levelFromXp(st.xp);
    const pet = M.petById(st.petId);
    const stage = M.stageOf(lv.level);
    const cos = st.equipped ? M.COSMETICS.find((c) => c.id === st.equipped) : null;

    return el('div', { class: 'sect' }, [
      el('div', { class: 'wrap wrap--wide' }, [
        sectionHead('我的夥伴', (st.petName || pet.name), pet.desc,
          el('span', { class: 'coin-chip', text: '🪙 ' + st.coins + ' 金幣' })),

        el('div', { class: 'pet-hero' }, [
          el('div', { class: 'pet-stage' }, [
            el('div', { class: 'pet-stage__glow' }),
            el('div', { class: 'pet-stage__face' }, [
              M.petFace(pet, 230, S.avatarDisplayLevel(st), st.petPathId),
              cos ? el('span', { class: 'pet-stage__cos', text: cos.emoji }) : null,
            ]),
            el('div', { class: 'pet-stage__name', text: (st.petName || pet.name) + ' Lv.' + lv.level }),
            el('div', { class: 'pet-stage__trait', text: stage.badge + ' ' + stage.name + ' · ' + pet.trait }),
            el('div', { style: { marginTop: '14px' } }, [progressBar(lv.percent, true)]),
            el('div', { class: 'muted', style: { fontSize: '13px', marginTop: '6px' }, text: lv.inLevel + ' / ' + lv.need + ' XP　還差 ' + (lv.need - lv.inLevel) + ' XP 升級' }),
            el('div', { class: 'row', style: { justifyContent: 'center', gap: '8px', marginTop: '14px' } }, [
              el('button', { class: 'btn btn--ghost btn--sm', text: '🎒 我的收藏', onclick: () => goTo('collection') }),
              el('button', { class: 'btn btn--ghost btn--sm', text: '✏️ 取名字', onclick: openRename }),
            ]),
          ]),

          el('div', { class: 'stack' }, [
            el('div', { class: 'card' }, [
              el('div', { class: 'card__head' }, [
                el('div', {}, [
                  el('h3', { class: 'card__title', text: '餵食升級' }),
                  el('p', { class: 'card__sub', text: '用金幣換食物，讓寵物獲得成長值。' }),
                ]),
              ]),
              el('div', { class: 'food-grid' }, M.FOODS.map((f) => {
                const afford = st.coins >= f.cost;
                return el('button', {
                  class: 'food', disabled: !afford ? 'disabled' : null,
                  onclick: () => {
                    const r = S.feedPet(st.id, f.id);
                    if (!r.ok) return U.toast(r.msg, 'warn');
                    U.toast((st.petName || pet.name) + ' 吃了 ' + f.name + '，+' + f.xp + ' XP');
                    if (r.levelUp) celebrate(me(), r.level);
                  },
                }, [
                  el('div', { class: 'food__emoji', text: f.emoji }),
                  el('div', { class: 'food__name', text: f.name }),
                  el('div', { class: 'food__cost', text: '🪙 ' + f.cost + ' · +' + f.xp + ' XP' }),
                ]);
              })),
            ]),

            petPathCard(st, pet),

            stageGalleryCard(st, pet),

            el('div', { class: 'card' }, [
              el('h3', { class: 'card__title', text: '我的徽章' }),
              el('p', { class: 'card__sub', style: { marginBottom: '14px' }, text: '已獲得 ' + (st.badges || []).length + ' / ' + (S.get().badgeDefs || []).length + ' 枚' }),
              el('div', { class: 'badge-grid' }, (S.get().badgeDefs || []).map((b) => {
                const got = (st.badges || []).indexOf(b.id) >= 0;
                return el('div', { class: 'badge-item' + (got ? '' : ' is-locked'), title: b.desc }, [
                  el('div', { class: 'badge-item__emoji' }, [M.badgeFace(b, 28)]),
                  el('div', { class: 'badge-item__name', text: b.name }),
                ]);
              })),
            ]),

            el('div', { class: 'card' }, [
              el('h3', { class: 'card__title', text: '我的紀錄' }),
              el('div', { style: { marginTop: '10px' } }, myTimeline(st.id, 12)),
            ]),
          ]),
        ]),
      ]),
    ]);
  }

  function myTimeline(id, n) {
    const rows = S.get().ledger.filter((e) => !e.undone && e.studentIds.indexOf(id) >= 0).slice(0, n);
    if (!rows.length) return [el('div', { class: 'empty' }, [el('div', { class: 'empty__icon', text: '🌱' }), el('div', { text: '還沒有紀錄，今天就開始吧！' })])];
    return rows.map((e) => {
      const rule = S.rule(e.ruleId);
      const sign = (n) => (n > 0 ? '+' : '') + n;
      const parts = [];
      if (e.points) parts.push({ t: sign(e.points) + ' 點', minus: e.points < 0 });
      if (e.xp) parts.push({ t: sign(e.xp) + ' XP', minus: e.xp < 0 });
      if (e.coins) parts.push({ t: '🪙 ' + sign(e.coins), minus: e.coins < 0 });
      if (!parts.length) parts.push({ t: '紀錄', minus: false });
      const task = String(e.ruleId || '').indexOf('dailyTask:') === 0 ? S.get().dailyTasks.find((t) => t.id === e.ruleId.slice(10)) : null;
      const icon = rule ? rule.icon : task ? task.icon : e.ruleId === 'redeem' ? '🎁' : '⭐';
      return el('div', { class: 'timeline-row' }, [
        el('span', { class: 'timeline-row__icon', text: icon }),
        el('div', { class: 'grow' }, [
          el('div', { style: { fontWeight: 700 }, text: e.label }),
          el('div', { class: 'timeline-row__time', text: U.fmtDateTime(e.ts) + (e.note ? ' · ' + e.note : '') }),
        ]),
        el('div', { class: 'timeline-row__amounts' }, parts.map((x) => el('span', { class: 'timeline-row__pts' + (x.minus ? ' is-minus' : ''), text: x.t }))),
      ]);
    });
  }

  function openRename() {
    const st = me();
    const input = el('input', { class: 'input', value: st.petName || '', placeholder: '幫寵物取個名字（最多 10 字）', maxlength: '10' });
    U.modal({
      title: '幫寵物取名字',
      body: el('div', { class: 'stack' }, [input]),
      actions: [
        { label: '取消' },
        {
          label: '儲存', kind: 'primary',
          onClick: () => { S.choosePet(st.id, st.petId, input.value.trim()); U.toast('名字更新了！'); },
        },
      ],
    });
  }

  /* ================= 視圖：今日任務 ================= */
  function viewTask() {
    const s = S.get();
    const st = me();
    return el('div', { class: 'sect' }, [
      el('div', { class: 'wrap wrap--wide' }, [
        sectionHead('每天的小約定', '今日任務', '完成這些事情，就能幫全班推進共同任務。'),
        el('div', { class: 'grid-2' }, [
          el('div', { class: 'card' }, [
            el('h3', { class: 'card__title', text: '全班今日任務' }),
            el('div', { style: { marginTop: '14px' } }, s.dailyTasks.map(taskRow)),
            el('div', { class: 'card__sub', style: { marginTop: '10px' }, text: '＊任務完成度由老師在後台更新。' }),
          ]),
          el('div', { class: 'stack' }, [
            el('div', { class: 'card', style: { background: 'var(--green-soft)', border: '1.5px solid var(--green)' } }, [
              el('h3', { class: 'card__title', text: '🌟 今天為星野帶來哪一道光？' }),
              el('p', { class: 'card__sub', style: { marginBottom: '12px' }, text: '自己選一項做到就可以，不用每個人做一樣的事。' }),
              el('div', { class: 'stack', style: { gap: '10px' } }, COURAGE_CARD_ITEMS.map((it) =>
                el('div', { class: 'task-row' }, [
                  el('span', { class: 'task-row__icon', text: it.icon }),
                  el('div', { class: 'grow' }, [
                    el('div', { class: 'task-row__title', text: it.title }),
                    el('div', { class: 'task-row__meta', text: it.example }),
                  ]),
                ])
              )),
            ]),
            el('div', { class: 'card' }, [
              el('h3', { class: 'card__title', text: '可以加點的約定' }),
              el('p', { class: 'card__sub', style: { marginBottom: '12px' }, text: '做到下面任何一項，老師就會幫你加點。' }),
              el('div', {}, s.rules.filter((r) => r.points > 0).map((r) =>
                el('div', { class: 'task-row' }, [
                  el('span', { class: 'task-row__icon', text: r.icon }),
                  el('div', { class: 'grow' }, [
                    el('div', { class: 'task-row__title', text: r.label }),
                    el('div', { class: 'task-row__meta', text: '+' + r.points + ' 點 · +' + r.xp + ' XP · +' + r.coins + ' 金幣' }),
                  ]),
                  st ? el('span', { class: 'pill pill--gray', text: '已做 ' + ((st.ruleCount || {})[r.id] || 0) + ' 次' }) : null,
                ])
              )),
            ]),
            el('div', { class: 'card' }, [
              el('h3', { class: 'card__title', text: '本週共同任務' }),
              el('div', { class: 'row', style: { marginTop: '14px', gap: '12px' } }, [
                el('span', { style: { fontSize: '34px' }, text: s.classMission.icon }),
                el('div', { class: 'grow' }, [
                  el('div', { style: { fontWeight: 800, fontSize: '18px' }, text: s.classMission.title }),
                  el('div', { class: 'muted', style: { fontSize: '13px' }, text: '獎勵：' + s.classMission.reward }),
                ]),
              ]),
              el('div', { style: { marginTop: '14px' } }, [progressBar(Math.round((s.classMission.progress / s.classMission.target) * 100))]),
              el('div', { class: 'row row--between', style: { marginTop: '8px', fontSize: '13.5px' } }, [
                el('span', { class: 'muted', text: '全班累積' }),
                el('b', { text: s.classMission.progress + ' / ' + s.classMission.target }),
              ]),
            ]),
          ]),
        ]),
      ]),
    ]);
  }

  /* ================= 視圖：班級夥伴 ================= */
  function viewMates() {
    const s = S.get();
    const grid = el('div', { class: 'roster' });
    function paint(filterGroup, q) {
      grid.innerHTML = '';
      s.students
        .filter((st) => (!filterGroup || st.groupId === filterGroup))
        .filter((st) => (!q || (U.pad2(st.no) + st.name).indexOf(q) >= 0))
        .forEach((st) => grid.appendChild(mateCard(st)));
      if (!grid.children.length) grid.appendChild(el('div', { class: 'empty', text: '找不到符合的同學' }));
    }
    let curGroup = '';
    const search = el('input', { class: 'input', placeholder: '搜尋姓名或座號…', style: { maxWidth: '260px' }, oninput: U.debounce((e) => paint(curGroup, e.target.value.trim()), 150) });
    const tabs = el('div', { class: 'tag-toggle' }, [{ id: '', name: '全部' }].concat(s.groups).map((g, i) =>
      el('button', {
        class: i === 0 ? 'is-on' : '', text: (g.emoji ? g.emoji + ' ' : '') + g.name,
        onclick: (e) => {
          $$('button', tabs).forEach((b) => b.classList.remove('is-on'));
          e.currentTarget.classList.add('is-on');
          curGroup = g.id || '';
          paint(curGroup, search.value.trim());
        },
      })
    ));
    paint('', '');

    return el('div', { class: 'sect' }, [
      el('div', { class: 'wrap wrap--wide' }, [
        sectionHead('一起前進', s.classInfo.className + ' · ' + s.students.length + ' 位探險夥伴', '點選任一位同學，看看他的寵物等級與成長進度。',
          el('span', { class: 'pill', text: '👥 ' + s.groups.length + ' 個冒險小隊' })),
        el('div', { class: 'row', style: { gap: '12px', marginBottom: '18px', flexWrap: 'wrap' } }, [tabs, search]),
        grid,
      ]),
    ]);
  }

  function mateCard(st) {
    const lv = M.levelFromXp(st.xp);
    return el('button', { class: 'mate', onclick: () => openMate(st.id) }, [
      petAvatar(st, 62, true),
      el('div', { class: 'mate__name', text: U.pad2(st.no) + ' ' + st.name }),
      el('div', { class: 'mate__lv', text: '寵物 Lv.' + lv.level }),
      progressBar(lv.percent),
    ]);
  }

  function openMate(id) {
    const st = S.student(id);
    const lv = M.levelFromXp(st.xp);
    const pet = M.petById(st.petId);
    const g = S.group(st.groupId);
    const badgeDefs = S.get().badgeDefs || [];
    const badges = (st.badges || []).map((b) => badgeDefs.find((x) => x.id === b)).filter(Boolean);
    U.modal({
      title: U.pad2(st.no) + ' ' + st.name,
      body: el('div', { class: 'stack' }, [
        el('div', { class: 'row', style: { gap: '14px' } }, [
          petAvatar(st, 70, true),
          el('div', { class: 'grow' }, [
            el('div', { style: { fontWeight: 900, fontSize: '18px' }, text: (st.petName || pet.name) + ' Lv.' + lv.level }),
            el('div', { class: 'muted', style: { fontSize: '13.5px' }, text: (g ? g.name : '') + ' · ' + M.stageOf(lv.level).name + ' · 連續 ' + (st.streak || 0) + ' 天' }),
          ]),
        ]),
        progressBar(lv.percent, true),
        el('div', { class: 'row', style: { gap: '10px', flexWrap: 'wrap' } }, [
          el('span', { class: 'pill pill--gold', text: '⭐ ' + st.points + ' 點' }),
          el('span', { class: 'pill', text: '🪙 ' + st.coins + ' 金幣' }),
          el('span', { class: 'pill pill--blue', text: '📈 本週 +' + S.weeklyGain(st.id) }),
        ]),
        badges.length
          ? el('div', { class: 'badge-grid' }, badges.map((b) => el('div', { class: 'badge-item', title: b.desc }, [
              el('div', { class: 'badge-item__emoji' }, [M.badgeFace(b, 28)]),
              el('div', { class: 'badge-item__name', text: b.name }),
            ])))
          : el('p', { class: 'muted', text: '還沒有徽章，加油！' }),
      ]),
      actions: [{ label: '設為我的身分', onClick: () => setMe(st.id) }, { label: '關閉', kind: 'primary' }],
    });
  }

  /* ================= 視圖：兌換商店 ================= */
  function viewShop() {
    const s = S.get();
    const st = me();
    return el('div', { class: 'sect' }, [
      el('div', { class: 'wrap wrap--wide' }, [
        sectionHead('努力換來的', '兌換商店', '用課堂點數兌換獎勵，兌換後請找老師領取。',
          st ? el('span', { class: 'coin-chip', text: '⭐ ' + st.points + ' 點可用' }) : null),
        st ? null : needIdentityInline(),
        el('div', { class: 'shop-grid' }, s.shop.map((item) => {
          const afford = st && st.points >= item.cost && item.stock > 0;
          return el('div', { class: 'shop-item' }, [
            el('div', { class: 'row row--between' }, [
              el('span', { class: 'shop-item__icon', text: item.icon }),
              el('span', { class: 'pill ' + (item.stock > 0 ? 'pill--gray' : 'pill--red'), text: item.stock > 0 ? '剩 ' + item.stock + ' 份' : '已兌完' }),
            ]),
            el('div', { class: 'shop-item__name', text: item.name }),
            el('div', { class: 'shop-item__desc', text: item.desc || '' }),
            el('div', { class: 'row row--between', style: { marginTop: '8px' } }, [
              el('b', { style: { color: 'var(--gold-deep)' }, text: '⭐ ' + item.cost + ' 點' }),
              el('button', {
                class: 'btn btn--green btn--sm', disabled: afford ? null : 'disabled', text: '兌換',
                onclick: () => {
                  U.confirmDialog('確認兌換', '要用 ' + item.cost + ' 點兌換「' + item.name + '」嗎？').then((ok) => {
                    if (!ok) return;
                    const r = S.redeem(st.id, item.id);
                    U.toast(r.ok ? '🎁 兌換成功！請找老師領取。' : r.msg, r.ok ? 'ok' : 'warn');
                  });
                },
              }),
            ]),
          ]);
        })),
        st && S.get().redeems.filter((r) => r.studentId === st.id).length
          ? el('div', { class: 'card', style: { marginTop: '20px' } }, [
              el('h3', { class: 'card__title', text: '我的兌換紀錄' }),
              el('div', { style: { marginTop: '10px' } }, S.get().redeems.filter((r) => r.studentId === st.id).slice(0, 10).map((r) =>
                el('div', { class: 'timeline-row' }, [
                  el('span', { class: 'timeline-row__icon', text: '🎁' }),
                  el('div', { class: 'grow' }, [
                    el('div', { style: { fontWeight: 700 }, text: r.itemName }),
                    el('div', { class: 'timeline-row__time', text: U.fmtDateTime(r.ts) }),
                  ]),
                  el('span', { class: 'pill ' + (r.status === 'done' ? '' : 'pill--gold'), text: r.status === 'done' ? '已領取' : '等待領取' }),
                ])
              )),
            ])
          : null,
      ]),
    ]);
  }

  /* ---------- 未選身分 ---------- */
  function needIdentity(msg) {
    return el('div', { class: 'sect' }, [
      el('div', { class: 'wrap wrap--wide' }, [
        el('div', { class: 'card', style: { textAlign: 'center', padding: '44px' } }, [
          el('div', { style: { fontSize: '48px' }, text: '🙋' }),
          el('h2', { class: 'card__title', style: { marginTop: '10px' }, text: '先告訴我你是誰' }),
          el('p', { class: 'card__sub', text: msg }),
          el('button', { class: 'btn btn--green btn--lg', style: { marginTop: '18px' }, text: '選擇我是誰', onclick: openIdentityPicker }),
        ]),
      ]),
    ]);
  }

  function needIdentityInline() {
    return el('div', { class: 'card card--flat', style: { marginBottom: '16px' } }, [
      el('div', { class: 'row row--between', style: { flexWrap: 'wrap', gap: '10px' } }, [
        el('span', { text: '選擇身分後才能兌換喔。' }),
        el('button', { class: 'btn btn--green btn--sm', text: '選擇我是誰', onclick: openIdentityPicker }),
      ]),
    ]);
  }

  /* ---------- 渲染 ---------- */
  const VIEWS = { map: viewMap, pet: viewPet, collection: viewCollection, task: viewTask, mates: viewMates, shop: viewShop };

  function renderWho() {
    const st = me();
    const pet = st ? M.petById(st.petId) : null;
    $('#whoAvatar').textContent = st ? pet.emoji : '？';
    $('#whoName').textContent = st ? st.name : '選擇我是誰';
    $('#whoMeta').textContent = st
      ? '⭐ ' + st.points + ' 點 · 🪙 ' + st.coins
      : '點一下切換身分';
  }

  function renderMsgBadge() {
    const st = me();
    const badge = $('#msgBadge');
    if (!badge) return;
    const n = st ? S.unreadMessageCount(st.id) : 0;
    badge.textContent = n > 99 ? '99+' : String(n);
    badge.hidden = !n;
  }

  /* 訊息中心：列出這個學生看得到的所有訊息（新的在前面），打開時全部標記已讀 */
  function openMessageCenter() {
    const st0 = me();
    if (!st0) { U.toast('選擇身分後，才能看訊息。', 'warn'); return openIdentityPicker(); }
    const studentId = st0.id;
    S.markMessagesRead(studentId);
    renderMsgBadge();

    const bodyEl = el('div', { class: 'stack' });
    function paint() {
      const list = S.studentMessages(studentId);
      bodyEl.innerHTML = '';
      if (!list.length) {
        bodyEl.appendChild(el('div', { class: 'empty', style: { padding: '20px' }, text: '目前還沒有任何訊息。' }));
        return;
      }
      list.forEach((m) => {
        const hasReward = (m.rewardCoins || 0) > 0 || (m.rewardPoints || 0) > 0;
        const claimed = (m.claimedBy || []).indexOf(studentId) >= 0;
        const rewardText = [m.rewardCoins ? '🪙 ' + m.rewardCoins : '', m.rewardPoints ? '⭐ ' + m.rewardPoints : ''].filter(Boolean).join('　');
        bodyEl.appendChild(el('div', { class: 'log-row' }, [
          el('span', { style: { fontSize: '22px' }, text: m.icon || '📣' }),
          el('div', { class: 'grow' }, [
            el('div', { style: { fontWeight: 800 }, text: m.title }),
            el('div', { class: 'muted', style: { fontSize: '13px', marginTop: '2px' }, text: m.body }),
            el('div', { class: 'log-row__meta', style: { marginTop: '4px' }, text: U.fmtDateTime(m.ts) }),
            hasReward
              ? el('div', { class: 'row', style: { gap: '8px', marginTop: '8px', alignItems: 'center' } }, [
                  el('span', { class: 'pill pill--gold', text: rewardText }),
                  claimed
                    ? el('span', { class: 'pill', text: '已領取' })
                    : el('button', {
                        class: 'btn btn--primary btn--sm', text: '🎁 領取',
                        onclick: () => {
                          const r = S.claimMessageReward(studentId, m.id);
                          if (!r.ok) return U.toast(r.msg, 'warn');
                          U.toast('🎉 領到了！' + [r.coins ? '🪙 ' + r.coins : '', r.points ? '⭐ ' + r.points : ''].filter(Boolean).join('　'), 'ok');
                        },
                      }),
                ])
              : null,
          ]),
        ]));
      });
    }
    paint();
    const unsub = S.subscribe(paint);
    U.modal({ title: '🔔 訊息', wide: true, body: bodyEl, actions: [{ label: '關閉' }], onClose: unsub });
  }

  function goTo(viewName) {
    view = viewName;
    if (location.hash.slice(1) !== view) location.hash = view;
    render();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function render() {
    const host = $('#view');
    host.innerHTML = '';
    host.appendChild((VIEWS[view] || viewMap)());
    renderWho();
    renderMsgBadge();
    $$('#nav [data-view]').forEach((b) => b.classList.toggle('is-active', b.dataset.view === view));
    try { maybeShowFirstPetDraw(); } catch (e) { /* 同上 */ }
    try { maybeCelebrateStoryline(); } catch (e) { /* 動畫失敗不該擋住正常畫面 */ }
    try { maybeShowPathChoice(); } catch (e) { /* 同上 */ }
  }

  function bindSync() {
    const chip = $('#syncChip');
    const text = $('#syncText');
    function paint(s) {
      chip.className = 'sync-chip is-' + s.state;
      text.textContent = s.state === 'ok' ? '雲端同步中' : s.state === 'error' ? '同步失敗' : s.state === 'syncing' ? '同步中…' : s.state === 'conflict' ? '⚠️ 資料需更新' : s.state === 'blocked' ? '⛔ 已被中斷連線' : '本機模式';
      chip.title = s.message || '';
    }
    paint(S.getSync());
    document.addEventListener('petsync', (e) => paint(e.detail));
  }

  /* ---------- 啟動 ---------- */
  S.init().then(() => {
    try { meId = localStorage.getItem(LS_ME); } catch (e) { meId = null; }
    if (meId && !S.student(meId)) meId = null;

    // 支援 student.html?me=座號 或 ?me=學生ID（方便每人一組 QR code）
    const q = new URLSearchParams(location.search).get('me');
    if (q) {
      const hit = S.get().students.find((x) => x.id === q || String(x.no) === q || x.name === q);
      if (hit) {
        meId = hit.id;
        try { localStorage.setItem(LS_ME, meId); } catch (e) { /* 無痕模式略過 */ }
      }
    }

    const hash = location.hash.slice(1);
    if (VIEWS[hash]) view = hash;
    $$('#nav [data-view]').forEach((b) => b.addEventListener('click', () => goTo(b.dataset.view)));
    window.addEventListener('hashchange', () => {
      const h = location.hash.slice(1);
      if (VIEWS[h] && h !== view) { view = h; render(); }
    });
    $('#whoBtn').addEventListener('click', openIdentityPicker);
    $('#msgBtn').addEventListener('click', openMessageCenter);
    S.subscribe(render);
    bindSync();
    render();
    S.onConflict(() => U.modal({
      title: '資料需要更新',
      body: el('p', { text: '這台裝置的資料和雲端不一樣。載入最新資料後，剛剛的操作請再做一次。如果這是老師的電腦，請按「稍後」，到老師後台選擇要保留哪一份。' }),
      actions: [
        { label: '稍後' },
        { label: '載入最新資料', kind: 'primary', onClick: () => { S.resolveConflict('cloud').then(() => U.toast('已更新為最新資料')).catch((e) => U.toast(e.message, 'error')); } },
      ],
    }));
    if (!meId) setTimeout(openIdentityPicker, 500);
  });
})();

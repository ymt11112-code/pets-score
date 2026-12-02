/* PK 共用引擎：四選一搶答賽跑（數學快算、算式偵探…都用這個）
   畫面左右各一區，雙方看到「同一串題目」（順序、選項位置都一樣，公平），各自往下作答。
   紅方按 1 2 3 4、藍方按 7 8 9 0，也可以直接點螢幕上的按鈕。

   用法：PetPk.choiceRace(stage, api, {
     question(i)   第 i 題（從 0 起算），回傳 { prompt?, text, choices: [...4 個], answer: 正確選項的索引 }
     target        先答對幾題獲勝（0＝不用這個規則）
     seconds       限時秒數（0＝不限時；時間到答對多者勝）
     layout        'num'（選項是數字，大字兩欄）｜'expr'（選項是算式，一欄四列）
     revealOnWrong 答錯時亮出正確答案、停一下後直接跳下一題（不得分）；
                   false＝原地鎖住，鎖完要再答同一題
     lockMs        答錯鎖住多久（毫秒）
     unit          計分單位文字，預設「題」
     shuffleSides  兩邊題目一樣，但選項排列不同、正確答案也不在同一個位置，避免偷看對方按哪一格
                   （只有 2 個選項的「成立／不成立」題維持固定順序，免得學生看錯）
   })
   回傳 { destroy() }。結束時會呼叫 api.finish，附上「錯題回顧」給結果畫面。 */
(function (root) {
  'use strict';

  const KEYS = { A: ['1', '2', '3', '4'], B: ['7', '8', '9', '0'] };

  function choiceRace(stage, api, cfg) {
    const el = api.el;
    const target = cfg.target || 0;
    const seconds = cfg.seconds || 0;
    const reveal = !!cfg.revealOnWrong;
    const lockMs = cfg.lockMs || (reveal ? 1800 : 1000);
    const unit = cfg.unit || '題';

    const questions = [];
    const questionAt = (i) => {
      while (questions.length <= i) {
        const q = cfg.question(questions.length);
        q.order = makeOrders(q);
        questions.push(q);
      }
      return questions[i];
    };

    /* order[key][畫面上第幾格] = 原本 choices 的索引。紅方照原順序；開了 shuffleSides 時，
       藍方換一種排列，而且正確答案一定落在跟紅方不同的格子。 */
    function makeOrders(q) {
      const n = q.choices.length;
      const identity = Array.from({ length: n }, (_, i) => i);
      if (!cfg.shuffleSides || n <= 2) return { A: identity, B: identity };
      let b;
      do {
        b = identity.slice();
        for (let i = n - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; }
      } while (b.indexOf(q.answer) === q.answer || b.every((v, i) => v === i));
      return { A: identity, B: b };
    }

    const state = {
      A: { idx: 0, score: 0, locked: false, lockTimer: null },
      B: { idx: 0, score: 0, locked: false, lockTimer: null },
    };
    const misses = new Map(); // 題目索引 → { q, picks: { A: 選項索引, B: 選項索引 } }
    let playing = false;
    let over = false;
    let tick = null;
    let endAt = 0;

    stage.classList.add('pk-math');
    if (cfg.layout === 'expr') stage.classList.add('pk-math--expr');
    const timerEl = el('div', { class: 'pk-math__timer' });
    const panels = {};
    api.sides.forEach((sd) => {
      const p = {
        score: el('div', { class: 'pk-math__score' }),
        prompt: el('div', { class: 'pk-math__prompt' }),
        q: el('div', { class: 'pk-math__q', text: '?' }),
        choices: el('div', { class: 'pk-math__choices' }),
        bar: el('div', { class: 'pk-math__bar-fill' }),
      };
      p.root = el('div', { class: 'pk-math__panel', style: { '--side': sd.color } }, [
        el('div', { class: 'pk-math__head' }, [el('span', { class: 'pk-math__who', text: sd.name }), p.score]),
        target ? el('div', { class: 'pk-math__bar' }, [p.bar]) : null,
        el('div', { class: 'pk-math__qbox' }, [p.prompt, p.q]),
        p.choices,
      ]);
      panels[sd.key] = p;
    });
    stage.appendChild(el('div', { class: 'pk-math__wrap' }, [panels.A.root, seconds ? timerEl : el('div', { class: 'pk-math__divider' }), panels.B.root]));

    function paint(key) {
      const p = panels[key];
      const st = state[key];
      p.score.textContent = target ? st.score + ' / ' + target : st.score + ' ' + unit;
      if (target) p.bar.style.width = Math.min(100, (st.score / target) * 100) + '%';
      if (!playing) return;
      const q = questionAt(st.idx);
      p.prompt.textContent = q.prompt || '';
      if (q.lines) {
        // 等式題：兩個算式上下排，中間放「＝？」
        p.q.className = 'pk-math__q pk-math__q--stack';
        p.q.replaceChildren(
          el('div', { class: 'pk-math__line', text: q.lines[0] }),
          el('div', { class: 'pk-math__eq', text: '＝ ？' }),
          el('div', { class: 'pk-math__line', text: q.lines[1] }),
        );
      } else {
        p.q.className = 'pk-math__q';
        p.q.textContent = q.text;
      }
      p.choices.replaceChildren(...q.order[key].map((orig, pos) => el('button', {
        type: 'button', class: 'pk-math__choice',
        onpointerdown: (e) => { e.preventDefault(); answer(key, pos); },
      }, [el('kbd', { text: KEYS[key][pos] }), el('span', { class: 'pk-math__choice-text', text: String(q.choices[orig]) })])));
    }

    function flash(key, cls) {
      const r = panels[key].root;
      r.classList.remove(cls);
      void r.offsetWidth;
      r.classList.add(cls);
    }

    function answer(key, pos) {
      if (!playing || over) return;
      const st = state[key];
      if (st.locked) return;
      const q = questionAt(st.idx);
      const order = q.order[key];
      if (pos >= order.length) return;
      const i = order[pos];                          // 換回原本 choices 的索引
      const rightPos = order.indexOf(q.answer);      // 正確答案在這一邊畫面上的格子
      const btns = panels[key].choices.children;
      if (i === q.answer) {
        st.score++;
        st.idx++;
        api.beep('good');
        flash(key, 'is-good');
        if (target && st.score >= target) return end(key);
        paint(key);
        return;
      }
      api.beep('bad');
      const m = misses.get(st.idx) || { q, picks: {} };
      if (m.picks[key] === undefined) m.picks[key] = i;
      misses.set(st.idx, m);
      st.locked = true;
      if (btns[pos]) btns[pos].classList.add('is-wrong');
      if (reveal && btns[rightPos]) btns[rightPos].classList.add('is-right');
      panels[key].root.classList.add('is-locked');
      st.lockTimer = setTimeout(() => {
        st.locked = false;
        panels[key].root.classList.remove('is-locked');
        if (reveal) { st.idx++; paint(key); }
        else if (btns[pos]) btns[pos].classList.remove('is-wrong');
      }, lockMs);
    }

    function onKey(e) {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      ['A', 'B'].forEach((key) => {
        const i = KEYS[key].indexOf(e.key);
        if (i >= 0) { e.preventDefault(); answer(key, i); }
      });
    }

    function review() {
      const nameOf = (k) => (api.sides.find((s) => s.key === k) || {}).name || k;
      return Array.from(misses.entries()).sort((x, y) => x[0] - y[0]).map(([, m]) => ({
        prompt: m.q.prompt || '',
        text: m.q.text,
        lines: m.q.lines || null,
        correct: String(m.q.choices[m.q.answer]),
        wrong: Object.keys(m.picks).map((k) => ({ who: nameOf(k), color: (api.sides.find((s) => s.key === k) || {}).color, pick: String(m.q.choices[m.picks[k]]) })),
        note: m.q.note || '',
      }));
    }

    function end(winnerKey) {
      if (over) return;
      over = true;
      playing = false;
      clearInterval(tick);
      const a = state.A.score, b = state.B.score;
      const winner = winnerKey || (a > b ? 'A' : b > a ? 'B' : 'draw');
      api.finish({ winner, summary: '答對 ' + a + ' : ' + b + ' ' + unit, review: review() });
    }

    function paintTimer() {
      const left = Math.max(0, Math.ceil((endAt - Date.now()) / 1000));
      timerEl.textContent = left;
      timerEl.classList.toggle('is-hurry', left <= 10);
      if (left <= 0) end(null);
    }

    paint('A'); paint('B');
    if (seconds) timerEl.textContent = seconds;
    document.addEventListener('keydown', onKey);
    const cancelCountdown = api.countdown(() => {
      playing = true;
      paint('A'); paint('B');
      if (seconds) { endAt = Date.now() + seconds * 1000; tick = setInterval(paintTimer, 200); }
    });

    return {
      destroy() {
        over = true;
        cancelCountdown();
        clearInterval(tick);
        clearTimeout(state.A.lockTimer);
        clearTimeout(state.B.lockTimer);
        document.removeEventListener('keydown', onKey);
      },
    };
  }

  /* 把「先答對 N 題／限時 N 秒」的選項值拆成 { target, seconds } */
  function parseGoal(goal) {
    const g = String(goal || '');
    return {
      target: g.indexOf('first') === 0 ? Number(g.slice(5)) || 10 : 0,
      seconds: g.indexOf('time') === 0 ? Number(g.slice(4)) || 60 : 0,
    };
  }

  root.PetPk.choiceRace = choiceRace;
  root.PetPk.parseGoal = parseGoal;
})(window);

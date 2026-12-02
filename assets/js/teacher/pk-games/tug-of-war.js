/* PK 遊戲：拔河計分板
   老師當裁判：哪一方答對／表現好，就按那一方的加分（紅方 A 鍵、藍方 L 鍵，或點按鈕），
   繩結就往那一方拉一格，拉到底的一方獲勝。可以搭配口頭搶答、體育活動等任何課堂活動。
   有設時間的話，時間到時繩結偏向哪邊就哪邊贏，剛好在中間就是平手。 */
(function (root) {
  'use strict';

  root.PetPk.registerGame({
    id: 'tug-of-war',
    name: '拔河計分板',
    icon: '🪢',
    desc: '老師按鍵替一方加分，繩結往那邊拉，拉到底就贏。可搭配任何搶答活動。',
    keys: '紅方 A｜藍方 L｜復原 Z',
    options: [
      { key: 'steps', label: '拉到底要淨勝幾分', default: '5', choices: [
        { value: '3', label: '3 分（快速）' },
        { value: '5', label: '5 分' },
        { value: '7', label: '7 分' },
        { value: '10', label: '10 分（長局）' },
      ] },
      { key: 'time', label: '時間限制', default: '0', choices: [
        { value: '0', label: '不限時' },
        { value: '60', label: '1 分鐘' },
        { value: '180', label: '3 分鐘' },
        { value: '300', label: '5 分鐘' },
      ] },
    ],

    start(stage, api) {
      const el = api.el;
      const steps = Number(api.options.steps) || 5;
      const seconds = Number(api.options.time) || 0;
      const [A, B] = api.sides;

      let pos = 0;           // 負數＝偏紅方（左）、正數＝偏藍方（右）
      const history = [];    // 每次加分記一筆 'A' / 'B'，給「復原」用
      let over = false;
      let tick = null;
      let finishTimer = null;
      let endAt = 0;

      stage.classList.add('pk-tug');
      const knot = el('div', { class: 'pk-tug__knot', text: '🎀' });
      const rope = el('div', { class: 'pk-tug__rope' }, [
        el('div', { class: 'pk-tug__goal pk-tug__goal--a', style: { '--side': A.color } }),
        el('div', { class: 'pk-tug__center' }),
        el('div', { class: 'pk-tug__goal pk-tug__goal--b', style: { '--side': B.color } }),
        knot,
      ]);
      const scoreA = el('div', { class: 'pk-tug__score', style: { color: A.color } });
      const scoreB = el('div', { class: 'pk-tug__score', style: { color: B.color } });
      const timerEl = el('div', { class: 'pk-tug__timer' });

      const sideBtn = (sd, keyLabel) => el('button', {
        type: 'button', class: 'pk-tug__btn', style: { '--side': sd.color },
        // 用 pointerdown 而不是 click：觸控螢幕一碰就算、不用等放開，兩邊同時拍也各算各的
        onpointerdown: (e) => { e.preventDefault(); point(sd.key); },
      }, [el('span', { class: 'pk-tug__btn-name', text: sd.name }), el('span', { text: '+1 分' }), el('kbd', { text: keyLabel })]);

      stage.appendChild(el('div', { class: 'pk-tug__wrap' }, [
        el('div', { class: 'pk-tug__top' }, [scoreA, seconds ? timerEl : el('div', { class: 'pk-tug__hint', text: '先把繩結拉到自己這邊的就贏！' }), scoreB]),
        el('div', { class: 'pk-tug__field' }, [
          el('div', { class: 'pk-tug__team', text: '💪' }),
          rope,
          el('div', { class: 'pk-tug__team pk-tug__team--b', text: '💪' }),
        ]),
        el('div', { class: 'pk-tug__controls' }, [
          sideBtn(A, 'A'),
          el('div', { class: 'pk-tug__mid' }, [
            el('button', { type: 'button', class: 'btn btn--ghost', text: '↶ 復原（Z）', onclick: undo }),
            el('button', { type: 'button', class: 'btn btn--ghost', text: '🏁 結束並判定', onclick: () => end() }),
          ]),
          sideBtn(B, 'L'),
        ]),
      ]));

      function count(key) { return history.filter((k) => k === key).length; }

      function paint() {
        // 繩結位置：-steps ~ +steps 對應到繩子 8% ~ 92%
        const pct = 50 + (pos / steps) * 42;
        knot.style.left = pct + '%';
        rope.style.setProperty('--lean', String(pos / steps));
        scoreA.textContent = count('A') + ' 分';
        scoreB.textContent = count('B') + ' 分';
      }

      function point(key) {
        if (over) return;
        history.push(key);
        pos += key === 'A' ? -1 : 1;
        api.beep('good');
        paint();
        if (pos <= -steps) end('A');
        else if (pos >= steps) end('B');
      }

      function undo() {
        if (over || !history.length) return;
        const k = history.pop();
        pos += k === 'A' ? 1 : -1;
        api.beep('tick');
        paint();
      }

      function end(winner) {
        if (over) return;
        over = true;
        clearInterval(tick);
        const w = winner || (pos < 0 ? 'A' : pos > 0 ? 'B' : 'draw');
        // 拉到底時停半秒讓大家看到繩結到位，再跳結果
        finishTimer = setTimeout(() => api.finish({ winner: w, summary: '得分 ' + count('A') + ' : ' + count('B') }), winner ? 500 : 0);
      }

      function paintTimer() {
        const left = Math.max(0, Math.ceil((endAt - Date.now()) / 1000));
        timerEl.textContent = Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0');
        timerEl.classList.toggle('is-hurry', left <= 10);
        if (left <= 0) end();
      }

      function onKey(e) {
        if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
        const k = e.key.toLowerCase();
        if (k === 'a') { e.preventDefault(); point('A'); }
        else if (k === 'l') { e.preventDefault(); point('B'); }
        else if (k === 'z') { e.preventDefault(); undo(); }
      }

      paint();
      document.addEventListener('keydown', onKey);
      if (seconds) {
        endAt = Date.now() + seconds * 1000;
        paintTimer();
        tick = setInterval(paintTimer, 250);
      }

      return {
        destroy() {
          over = true;
          clearInterval(tick);
          clearTimeout(finishTimer);
          document.removeEventListener('keydown', onKey);
        },
      };
    },
  });
})(window);

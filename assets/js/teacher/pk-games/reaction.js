/* PK 遊戲：反應力測試
   每回合畫面先顯示「準備⋯⋯」，隨機等 1.5～4.5 秒後變成綠色「按！」，先按的一方拿下這回合。
   還沒變綠就按＝搶按犯規，這回合直接算對方贏。
   紅方按 A（或點畫面左半邊），藍方按 L（或點畫面右半邊）。 */
(function (root) {
  'use strict';

  root.PetPk.registerGame({
    id: 'reaction',
    name: '反應力測試',
    icon: '⚡',
    desc: '畫面變綠瞬間搶按，先按得分，太早按算犯規。暖場最適合。',
    keys: '紅方 A（點左半邊）｜藍方 L（點右半邊）',
    options: [
      { key: 'wins', label: '勝負方式', default: '3', choices: [
        { value: '2', label: '先拿 2 回合' },
        { value: '3', label: '先拿 3 回合（五戰三勝）' },
        { value: '5', label: '先拿 5 回合' },
      ] },
    ],

    start(stage, api) {
      const el = api.el;
      const need = Number(api.options.wins) || 3;
      const [A, B] = api.sides;
      const score = { A: 0, B: 0 };
      const times = { A: [], B: [] }; // 每次搶到的反應時間（毫秒）

      // phase：'idle' 倒數中／'wait' 等待變綠／'go' 已變綠可以按／'done' 本回合結束
      let phase = 'idle';
      let goAt = 0;
      let round = 0;
      let timer = null;
      let over = false;

      stage.classList.add('pk-react');
      const signal = el('div', { class: 'pk-react__signal' });
      const info = el('div', { class: 'pk-react__info' });
      const scoreEl = { A: el('div', { class: 'pk-react__score' }), B: el('div', { class: 'pk-react__score' }) };
      const half = (sd, keyLabel) => el('div', {
        class: 'pk-react__half', style: { '--side': sd.color },
        onpointerdown: (e) => { e.preventDefault(); press(sd.key); },
      }, [
        el('div', { class: 'pk-react__name', text: sd.name }),
        scoreEl[sd.key],
        el('kbd', { class: 'pk-react__key', text: keyLabel }),
      ]);
      stage.appendChild(el('div', { class: 'pk-react__wrap' }, [
        half(A, 'A'),
        el('div', { class: 'pk-react__center' }, [signal, info]),
        half(B, 'L'),
      ]));

      function paintScore() {
        ['A', 'B'].forEach((k) => {
          scoreEl[k].replaceChildren(...Array.from({ length: need }, (_, i) => el('span', { class: 'pk-react__pip' + (i < score[k] ? ' is-on' : '') })));
        });
      }

      function setSignal(cls, text) {
        signal.className = 'pk-react__signal ' + cls;
        signal.textContent = text;
      }

      function nextRound() {
        if (over) return;
        round++;
        phase = 'wait';
        info.textContent = '第 ' + round + ' 回合';
        setSignal('is-wait', '準備⋯⋯');
        timer = setTimeout(() => {
          phase = 'go';
          goAt = performance.now();
          setSignal('is-go', '按！');
          api.beep('go');
        }, 1500 + Math.random() * 3000);
      }

      function roundWon(key, text) {
        phase = 'done';
        clearTimeout(timer);
        score[key]++;
        paintScore();
        info.textContent = text;
        if (score[key] >= need) {
          over = true;
          const avg = (k) => times[k].length ? Math.round(times[k].reduce((x, y) => x + y, 0) / times[k].length) + 'ms' : '—';
          timer = setTimeout(() => api.finish({
            winner: key,
            summary: '回合 ' + score.A + ' : ' + score.B + '（平均反應 ' + avg('A') + ' / ' + avg('B') + '）',
          }), 1400);
          return;
        }
        timer = setTimeout(nextRound, 1800);
      }

      function press(key) {
        if (over) return;
        const me = key === 'A' ? A : B;
        const other = key === 'A' ? 'B' : 'A';
        if (phase === 'wait') {
          api.beep('bad');
          setSignal('is-foul', '犯規！');
          roundWon(other, me.name + ' 太早按了，這回合送給對方！');
        } else if (phase === 'go') {
          const ms = Math.round(performance.now() - goAt);
          times[key].push(ms);
          api.beep('good');
          setSignal('is-win', ms + ' ms');
          signal.style.setProperty('--side', me.color);
          roundWon(key, me.name + ' 搶到了！');
        }
      }

      function onKey(e) {
        if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
        const k = e.key.toLowerCase();
        if (k === 'a') { e.preventDefault(); press('A'); }
        else if (k === 'l') { e.preventDefault(); press('B'); }
      }

      paintScore();
      setSignal('is-wait', '');
      document.addEventListener('keydown', onKey);
      const cancelCountdown = api.countdown(nextRound);

      return {
        destroy() {
          over = true;
          cancelCountdown();
          clearTimeout(timer);
          document.removeEventListener('keydown', onKey);
        },
      };
    },
  });
})(window);

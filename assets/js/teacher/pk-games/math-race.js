/* PK 遊戲：數學快算
   雙方看到同一串算式，四選一搶答（引擎見 choice-race.js）。答錯鎖 1 秒，避免亂按猜答案。 */
(function (root) {
  'use strict';

  const rand = (min, max) => min + Math.floor(Math.random() * (max - min + 1));

  /* 依難度出一題：回傳 { text, answer } */
  function makeQuestion(level) {
    if (level === 'add100') {
      if (Math.random() < 0.5) { const a = rand(10, 89), b = rand(1, 99 - a); return { text: a + ' + ' + b, answer: a + b }; }
      const a = rand(20, 99), b = rand(1, a - 1); return { text: a + ' − ' + b, answer: a - b };
    }
    if (level === 'mul') {
      const a = rand(2, 9), b = rand(2, 9); return { text: a + ' × ' + b, answer: a * b };
    }
    if (level === 'div') {
      const b = rand(2, 9), q = rand(2, 9); return { text: (b * q) + ' ÷ ' + b, answer: q };
    }
    if (level === 'mix') {
      return makeQuestion(['add100', 'add100', 'mul', 'div'][rand(0, 3)]);
    }
    // add20：20 以內加減
    if (Math.random() < 0.5) { const a = rand(1, 19), b = rand(1, 20 - a); return { text: a + ' + ' + b, answer: a + b }; }
    const a = rand(2, 20), b = rand(1, a - 1); return { text: a + ' − ' + b, answer: a - b };
  }

  /* 三個干擾選項：答案附近、不重複、不小於 0；回傳引擎要的格式（answer 是索引） */
  function toChoiceQuestion(q) {
    const set = new Set([q.answer]);
    const spread = Math.max(3, Math.round(q.answer * 0.2));
    let guard = 0;
    while (set.size < 4 && guard++ < 200) {
      const v = q.answer + rand(1, spread) * (Math.random() < 0.5 ? -1 : 1);
      if (v >= 0) set.add(v);
    }
    let n = q.answer + 1;
    while (set.size < 4) set.add(n++);
    const choices = Array.from(set);
    for (let i = choices.length - 1; i > 0; i--) { const j = rand(0, i); [choices[i], choices[j]] = [choices[j], choices[i]]; }
    return { text: q.text + ' = ?', choices, answer: choices.indexOf(q.answer) };
  }

  root.PetPk.registerGame({
    id: 'math-race',
    name: '數學快算 PK',
    icon: '🧮',
    desc: '雙方同時作答同一串算式，四選一，答錯鎖 1 秒。',
    keys: '紅方 1 2 3 4｜藍方 7 8 9 0（也可點螢幕）',
    options: [
      { key: 'level', label: '題目難度', default: 'add20', choices: [
        { value: 'add20', label: '20 以內加減' },
        { value: 'add100', label: '100 以內加減' },
        { value: 'mul', label: '九九乘法' },
        { value: 'div', label: '九九除法' },
        { value: 'mix', label: '加減乘除混合' },
      ] },
      { key: 'goal', label: '勝負方式', default: 'first10', choices: [
        { value: 'first5', label: '先答對 5 題' },
        { value: 'first10', label: '先答對 10 題' },
        { value: 'first15', label: '先答對 15 題' },
        { value: 'time60', label: '限時 60 秒，答對多者勝' },
        { value: 'time90', label: '限時 90 秒，答對多者勝' },
      ] },
    ],

    start(stage, api) {
      const goal = root.PetPk.parseGoal(api.options.goal || 'first10');
      return root.PetPk.choiceRace(stage, api, {
        question: () => toChoiceQuestion(makeQuestion(api.options.level)),
        target: goal.target,
        seconds: goal.seconds,
        layout: 'num',
        lockMs: 1000,
      });
    },
  });
})(window);

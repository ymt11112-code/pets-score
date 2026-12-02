/* PK 遊戲：算式偵探（四則運算觀念）
   專門練學生最常錯的地方：
   - 連減 ↔ 減掉總和：a − b − c = a − (b + c)
   - 連除 ↔ 除以乘積：a ÷ b ÷ c = a ÷ (b × c)
   - 去括號要變號：a − (b − c) = a − b + c、a ÷ (b ÷ c) = a ÷ b × c
   - 先乘除後加減、括號先算
   - 分配律：a × b + a × c = a × (b + c)；但 c ÷ (a + b) ≠ c ÷ a + c ÷ b

   錯誤選項不是亂數，而是學生真的會算出來的錯：「沒變號」「由左往右硬算」「括號直接拿掉」，
   每個選項都會用程式實際算過一次，確定只有一個是對的。
   答錯時會亮出正確答案再跳下一題，比賽結束後結果畫面會列出「錯題回顧」，方便全班一起檢討。 */
(function (root) {
  'use strict';

  const R = (min, max) => min + Math.floor(Math.random() * (max - min + 1));
  const pick = (arr) => arr[R(0, arr.length - 1)];
  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = R(0, i); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }

  /* ---------- 算式計算（自己寫的小解析器，不用 eval） ---------- */
  const OPS = { '+': (x, y) => x + y, '−': (x, y) => x - y, '×': (x, y) => x * y, '÷': (x, y) => x / y };
  const tokenize = (s) => s.replace(/\s+/g, '').match(/\d+|[+−×÷()]/g) || [];

  function evalExpr(s) {
    const t = tokenize(s);
    let i = 0;
    function primary() {
      if (t[i] === '(') { i++; const v = sum(); i++; return v; }
      return Number(t[i++]);
    }
    function product() {
      let v = primary();
      while (t[i] === '×' || t[i] === '÷') { const op = t[i++]; v = OPS[op](v, primary()); }
      return v;
    }
    function sum() {
      let v = product();
      while (t[i] === '+' || t[i] === '−') { const op = t[i++]; v = OPS[op](v, product()); }
      return v;
    }
    return sum();
  }
  /* 學生錯法①：不管先乘除、不管括號，由左往右硬算 */
  function leftToRight(s) {
    const t = tokenize(s).filter((x) => x !== '(' && x !== ')');
    let v = Number(t[0]);
    for (let i = 1; i < t.length; i += 2) v = OPS[t[i]](v, Number(t[i + 1]));
    return v;
  }
  /* 學生錯法②：括號直接拿掉、裡面不變號 */
  const stripParens = (s) => evalExpr(s.replace(/[()]/g, ''));

  const same = (x, y) => Math.abs(x - y) < 1e-9;
  const niceInt = (v) => isFinite(v) && v >= 0 && Math.abs(v - Math.round(v)) < 1e-9;
  const fill = (tpl, v) => tpl.replace(/[a-e]/g, (ch) => (v[ch] !== undefined ? v[ch] : ch));

  /* ---------- 四種題型 ---------- */
  const PROMPT_SAME = '哪一個算式和它的答案一樣？';

  // 題型 1：找出等值的算式（正解＋錯誤寫法）
  function sameValue(prompt, tpl, correctTpl, wrongTpls, v, note) {
    const text = fill(tpl, v);
    const correct = fill(correctTpl, v);
    const target = evalExpr(text);
    if (!same(evalExpr(correct), target)) return null; // 防呆：正解一定要真的相等
    const wrongs = [];
    shuffle(wrongTpls).forEach((w) => {
      const s = fill(w, v);
      if (wrongs.length < 3 && s !== correct && wrongs.indexOf(s) < 0 && !same(evalExpr(s), target)) wrongs.push(s);
    });
    if (wrongs.length < 3) return null;
    return finalize(prompt, text, correct, wrongs, note);
  }

  // 題型 2：拿掉括號，該變成哪一個？（把括號拿掉後，每個運算符號的所有組合都算一次，只留一個正解）
  function removeBrackets(tpl, v, opSet, note) {
    const text = fill(tpl, v);
    const target = evalExpr(text);
    const flat = tokenize(fill(tpl.replace(/[()]/g, ''), v));
    const slots = [];
    flat.forEach((tk, i) => { if (opSet.indexOf(tk) >= 0) slots.push(i); });
    const combos = [];
    const total = Math.pow(opSet.length, slots.length);
    for (let n = 0; n < total; n++) {
      const tk = flat.slice();
      let x = n;
      slots.forEach((pos) => { tk[pos] = opSet[x % opSet.length]; x = Math.floor(x / opSet.length); });
      combos.push(tk.join(' '));
    }
    const right = combos.filter((s) => same(evalExpr(s), target));
    if (right.length !== 1) return null;
    const wrongs = shuffle(combos.filter((s) => s !== right[0])).slice(0, 3);
    if (wrongs.length < 3) return null;
    return finalize('把括號拿掉，應該變成哪一個？', text, right[0], wrongs, note);
  }

  // 題型 3：算出答案（錯誤選項＝由左往右硬算、括號不變號…算出來的數）
  function compute(prompt, tpl, v, extraTpls, note) {
    const text = fill(tpl, v);
    const ans = evalExpr(text);
    if (!niceInt(ans)) return null;
    const pool = [leftToRight(text), stripParens(text)].concat((extraTpls || []).map((t) => evalExpr(fill(t, v))));
    const wrongs = [];
    pool.forEach((x) => {
      if (!niceInt(x) || same(x, ans)) return;
      const n = Math.round(x); // 去掉浮點誤差（例如 1775.0000000000002）
      if (wrongs.indexOf(n) < 0 && wrongs.length < 3) wrongs.push(n);
    });
    const near = shuffle([10, -10, 1, -1, 2, -2, 100, -100, 5, -5]);
    for (let i = 0; wrongs.length < 3 && i < near.length; i++) {
      const x = ans + near[i];
      if (x >= 0 && wrongs.indexOf(x) < 0) wrongs.push(x);
    }
    return finalize(prompt, text + ' = ?', Math.round(ans), wrongs, note);
  }

  // 題型 4：這個等式成立嗎？（答案由程式實際計算，不靠人工標記）
  function truth(lhsTpl, rhsTpl, v, note) {
    const lhs = fill(lhsTpl, v);
    const rhs = fill(rhsTpl, v);
    const ok = same(evalExpr(lhs), evalExpr(rhs));
    return {
      prompt: '上下兩個算式的答案一樣嗎？',
      text: lhs + ' = ' + rhs,
      lines: [lhs, rhs],   // 畫面上把兩個算式上下排，比擠成一長行好讀
      choices: ['⭕ 一樣（等式成立）', '❌ 不一樣'],
      answer: ok ? 0 : 1,
      note: (ok ? '成立。' : '不成立！') + note,
    };
  }

  function finalize(prompt, text, correct, wrongs, note) {
    const choices = shuffle([correct].concat(wrongs));
    return { prompt, text, choices, answer: choices.indexOf(correct), note };
  }

  /* ---------- 出題用的數字 ---------- */
  // 減法：a > b + c，且 c > b（讓 c − b 這種錯誤選項也是正數）
  function subNums() {
    const b = R(12, 99), c = R(b + 5, b + 180);
    return { a: R(b + c + 30, 999), b, c };
  }
  // 減法（括號裡是 b − c 的題目用）：b > c，括號裡不會出現負數
  function subNumsDesc() {
    const c = R(11, 99), b = R(c + 10, c + 300);
    return { a: R(b + c + 10, 999), b, c };
  }
  // 除法：b 是 c 的倍數、a 是 b × c 的倍數，所有寫法算出來都是整數
  function divNums() {
    const c = R(2, 5), m = R(2, 6), b = c * m, k = R(2, 12);
    return { a: b * c * k, b, c };
  }

  const NOTE = {
    minusSum: '連減可以改成「減掉總和」：a − b − c = a − (b + c)，括號裡要用「+」。',
    sumMinus: '減掉一個「和」，括號拿掉後每個數都要減：a − (b + c) = a − b − c。',
    divProd: '連除可以改成「除以乘積」：a ÷ b ÷ c = a ÷ (b × c)，括號裡要用「×」。',
    prodDiv: '除以一個「積」，括號拿掉後要一個一個除：a ÷ (b × c) = a ÷ b ÷ c。',
    minusFlip: '括號前面是「−」，拿掉括號時，括號裡的 + 和 − 要互換。',
    divFlip: '括號前面是「÷」，拿掉括號時，括號裡的 × 和 ÷ 要互換。',
    noFlip: '括號前面是「+」或「×」，拿掉括號時不用變號。',
    order: '先算括號，再算乘除，最後算加減；同一級的由左往右算。',
    dist: '分配律：a × b + a × c = a × (b + c)。',
    distDiv: '(a + b) ÷ c 可以拆成 a ÷ c + b ÷ c；但 c ÷ (a + b) 不能拆成 c ÷ a + c ÷ b！',
  };

  /* ---------- 各單元的題目產生器（回傳 null 代表這次數字不適合，會自動重抽） ---------- */
  const TOPICS = {
    minus: [
      () => sameValue(PROMPT_SAME, 'a − b − c', 'a − (b + c)', ['a − (c − b)', 'a + (b + c)', 'a − b + c', 'a + b − c'], subNums(), NOTE.minusSum),
      () => {
        const b = R(11, 99), c = R(11, 99), d = R(11, 99);
        const v = { a: R(b + c + d + 30, 999), b, c, d };
        return sameValue(PROMPT_SAME, 'a − b − c − d', 'a − (b + c + d)', ['a − (b + c) + d', 'a − b + (c + d)', 'a + (b + c + d)', 'a − b − c + d'], v, NOTE.minusSum);
      },
      () => sameValue('把括號拿掉，哪一個算式答案一樣？', 'a − (b + c)', 'a − b − c', ['a − b + c', 'a + b − c', 'a + b + c'], subNums(), NOTE.sumMinus),
      () => {
        const T = pick([100, 200, 300, 500]), b = R(11, T - 11);
        const v = { a: R(T + 20, 999), b, c: T - b };
        return compute('用「減掉總和」算算看，答案是？', 'a − b − c', v, ['a − b + c', 'a + b − c'], NOTE.minusSum + '這題 b + c 剛好湊成整百，先算出總和最快。');
      },
    ],
    divide: [
      () => sameValue(PROMPT_SAME, 'a ÷ b ÷ c', 'a ÷ (b × c)', ['a ÷ (b ÷ c)', 'a ÷ b × c', 'a × b ÷ c'], divNums(), NOTE.divProd),
      () => sameValue('把括號拿掉，哪一個算式答案一樣？', 'a ÷ (b × c)', 'a ÷ b ÷ c', ['a ÷ b × c', 'a × b ÷ c', 'a × b × c'], divNums(), NOTE.prodDiv),
      () => {
        const [b, c] = pick([[2, 5], [5, 2], [4, 25], [25, 4], [5, 20], [20, 5], [2, 50], [4, 5], [8, 125]]);
        const v = { a: b * c * R(3, 40), b, c };
        return compute('用「除以乘積」算算看，答案是？', 'a ÷ b ÷ c', v, ['a ÷ (b ÷ c)'], NOTE.divProd + '這題 b × c 剛好是整十、整百，先乘起來最快。');
      },
    ],
    bracket: [
      () => {
        const tpl = pick(['a − (b − c)', 'a − (b + c)', 'a + (b − c)']);
        return removeBrackets(tpl, subNumsDesc(), ['+', '−'], tpl.indexOf('a −') === 0 ? NOTE.minusFlip : NOTE.noFlip);
      },
      () => {
        const tpl = pick(['a ÷ (b ÷ c)', 'a ÷ (b × c)', 'a × (b ÷ c)']);
        return removeBrackets(tpl, divNums(), ['×', '÷'], tpl.indexOf('a ÷') === 0 ? NOTE.divFlip : NOTE.noFlip);
      },
      () => {
        const pairs = [
          ['a − b − c', 'a − (b + c)', NOTE.minusSum, 'sub'],
          ['a − (b − c)', 'a − b + c', NOTE.minusFlip, 'sub'],
          ['a − (b − c)', 'a − b − c', NOTE.minusFlip, 'sub'],
          ['a − b − c', 'a − (b − c)', NOTE.minusSum, 'sub'],
          ['a − (b + c)', 'a − b + c', NOTE.sumMinus, 'sub'],
          ['a ÷ b ÷ c', 'a ÷ (b × c)', NOTE.divProd, 'div'],
          ['a ÷ (b ÷ c)', 'a ÷ b × c', NOTE.divFlip, 'div'],
          ['a ÷ (b ÷ c)', 'a ÷ b ÷ c', NOTE.divFlip, 'div'],
          ['a ÷ b ÷ c', 'a ÷ (b ÷ c)', NOTE.divProd, 'div'],
        ];
        const [l, r, note, kind] = pick(pairs);
        return truth(l, r, kind === 'sub' ? subNumsDesc() : divNums(), note);
      },
    ],
    order: [
      () => {
        const b = R(2, 12), d = R(2, 12), p = R(10, 60), q = R(2, p - 1);
        return compute('算算看，答案是？', 'a ÷ b − c ÷ d', { a: b * p, b, c: d * q, d }, [], NOTE.order);
      },
      () => {
        const d = R(2, 9), m = R(2, 9), b = R(10, 99);
        return compute('算算看，答案是？', 'a − b × c ÷ d', { a: R(b * m + 1, b * m + 500), b, c: d * m, d }, [], NOTE.order);
      },
      () => {
        const c = R(2, 9), m = R(2, 20);
        return compute('算算看，答案是？', 'a + b ÷ c × d', { a: R(10, 999), b: c * m, c, d: R(2, 9) }, [], NOTE.order);
      },
      () => {
        const c = R(11, 99), b = R(c + 5, c + 60), d = R(2, 5), base = (b - c) * d;
        return compute('算算看，答案是？', 'a − (b − c) × d', { a: R(base + 1, base + 400), b, c, d }, ['a − (b + c) × d'], NOTE.order + NOTE.minusFlip);
      },
      () => {
        const b = R(2, 30), c = R(2, 9), d = R(2, 9), s = b + c * d;
        return compute('算算看，答案是？', 'a ÷ (b + c × d) × e', { a: s * R(2, 9), b, c, d, e: R(2, 20) }, [], NOTE.order);
      },
      () => {
        const b = R(2, 9), c = R(2, 9), d = R(2, 5);
        return compute('算算看，答案是？', 'a ÷ (b × c × d)', { a: b * c * d * R(2, 15), b, c, d }, ['a ÷ b × c × d'], NOTE.prodDiv);
      },
      () => {
        const b = R(11, 99), c = R(11, 99), d = R(11, 99);
        return compute('算算看，答案是？', 'a − (b + c + d)', { a: R(b + c + d + 10, 999), b, c, d }, ['a − b + c + d'], NOTE.sumMinus);
      },
    ],
    law: [
      () => {
        const b = R(11, 89);
        return sameValue(PROMPT_SAME, 'a × b + a × c', 'a × (b + c)', ['a × b + c', '(a + a) × (b + c)', 'a + b × c', 'a + (b + c)'], { a: R(12, 99), b, c: 100 - b }, NOTE.dist);
      },
      () => {
        const a = R(150, 999);
        return sameValue(PROMPT_SAME, 'a × c − b × c', '(a − b) × c', ['(a + b) × c', 'a − b × c', 'a × c − b'], { a, b: a - 100, c: R(12, 99) }, NOTE.dist);
      },
      () => {
        const b = R(11, 89);
        return compute('用分配律算算看，答案是？', 'a × b + a × c', { a: R(12, 99), b, c: 100 - b }, ['a × b + c'], NOTE.dist + '這題 b + c 剛好是 100。');
      },
      () => {
        const [a, b, c] = pick([[20, 5, 200], [10, 40, 400], [25, 75, 300], [4, 6, 120], [5, 15, 60]]);
        const k = R(1, 3);
        const pairs = [
          ['c ÷ (a + b)', 'c ÷ a + c ÷ b', NOTE.distDiv],
          ['(a + b) ÷ e', 'a ÷ e + b ÷ e', NOTE.distDiv],
          ['d × (a + b)', 'd × a + d × b', NOTE.dist],
          ['d × (a + b)', 'd × a + b', NOTE.dist],
        ];
        const [l, r, note] = pick(pairs);
        return truth(l, r, { a: a * k, b: b * k, c: c * k, d: R(3, 30), e: pick([5, 10]) }, note);
      },
    ],
  };

  function makeQuestion(topic) {
    const keys = topic === 'mix' || !TOPICS[topic] ? Object.keys(TOPICS) : [topic];
    for (let tries = 0; tries < 50; tries++) {
      const q = pick(TOPICS[pick(keys)])();
      if (q) return q;
    }
    // 理論上不會走到這裡；萬一一直抽不到合適數字，給一題固定的
    return truth('a − (b − c)', 'a − b + c', { a: 350, b: 200, c: 55 }, NOTE.minusFlip);
  }

  root.PetPk.registerGame({
    id: 'expr-detective',
    name: '算式偵探',
    icon: '🔍',
    desc: '連減↔減掉總和、連除↔除以乘積、去括號變號、先乘除後加減。錯誤選項都是常見錯法，賽後有錯題回顧。',
    keys: '紅方 1 2 3 4｜藍方 7 8 9 0（也可點螢幕）',
    options: [
      { key: 'topic', label: '練習重點', default: 'mix', choices: [
        { value: 'mix', label: '全部混合' },
        { value: 'minus', label: '連減 ↔ 減掉總和' },
        { value: 'divide', label: '連除 ↔ 除以乘積' },
        { value: 'bracket', label: '去括號要變號' },
        { value: 'order', label: '先乘除後加減・括號先算' },
        { value: 'law', label: '分配律' },
      ] },
      { key: 'goal', label: '勝負方式', default: 'first8', choices: [
        { value: 'first5', label: '先答對 5 題' },
        { value: 'first8', label: '先答對 8 題' },
        { value: 'first12', label: '先答對 12 題' },
        { value: 'time90', label: '限時 90 秒，答對多者勝' },
        { value: 'time180', label: '限時 3 分鐘，答對多者勝' },
      ] },
    ],

    start(stage, api) {
      const goal = root.PetPk.parseGoal(api.options.goal || 'first8');
      return root.PetPk.choiceRace(stage, api, {
        question: () => makeQuestion(api.options.topic || 'mix'),
        target: goal.target,
        seconds: goal.seconds,
        layout: 'expr',
        revealOnWrong: true,
        lockMs: 1800,
        shuffleSides: true,
      });
    },
  });

  // 給自動測試用：檢查題目產生器
  root.PetPk._exprDetective = { makeQuestion, evalExpr, TOPICS };
})(window);

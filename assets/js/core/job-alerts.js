/* 偵測「這次資料變動，讓誰的寵物剛好升到可以選職業的等級」。老師後台和桌面小工具共用。
   第一次看到資料、換雲端班級、換寵物都只建立基準，不會把早就達標的學生一次全跳出來。 */
(function (global) {
  'use strict';
  const M = global.PetModel;

  /* 這位學生主寵物的職業狀態；沒有寵物或沒有職業可選就回傳 null。 */
  function info(st) {
    if (!st || !st.petId) return null;
    const pet = M.petById(st.petId);
    const stage = M.stageLevelsForPet(pet)[M.PATH_BRANCH_STAGE_INDEX];
    const paths = M.allowedPathsForPet(pet);
    if (!stage || !paths.length) return null;
    const level = M.levelFromXp(st.xp || 0).level;
    const need = stage.minLevel || 1;
    return { pet, paths, level, need, waiting: level >= need && !(st.unlockedPaths || []).length };
  }

  /* 回傳 observe(state, config)：每次資料變動呼叫一次，得到這次新達標的學生 id。 */
  function create() {
    let seen = null;
    let source = '';
    return function observe(state, config) {
      const c = config || {};
      const key = [c.mode, c.sheetUrl, c.classKey].join('|');
      const comparable = seen && key === source;
      const next = new Map();
      const fresh = [];
      (state.students || []).forEach((st) => {
        const level = M.levelFromXp(st.xp || 0).level;
        next.set(st.id, { petId: st.petId, level });
        const before = comparable && seen.get(st.id);
        if (!before || before.petId !== st.petId) return;
        const x = info(st);
        if (x && x.waiting && before.level < x.need) fresh.push(st.id);
      });
      seen = next;
      source = key;
      return fresh;
    };
  }

  global.PetJobAlerts = { create, info };
})(window);

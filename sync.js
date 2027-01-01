// =============================================
//  麻辣楼 POS × Google Sheets
//  - 菜单从 Google Sheets 来（没网络时用上一次拿到的）
//  - 付了钱和取消的单传上去（没网络先存着，有网络再补传）
//  - 平板上按“卖完/有货”也传上去
//  Google 连接网址只存在平板里，不写在程序里。
// =============================================

const SHEET_URL_KEY = 'malalou-sheetUrl';
const MENU_CACHE_KEY = 'malalou-menu';
const MENU_AT_KEY = 'malalou-menuAt';
const STOCK_PENDING_KEY = 'malalou-stockPending';   // 平板上改了、还没传上去的卖完/有货
const SYNC_DAYS_KEY = 'malalou-syncDays';           // 钱柜资料改了、要重传“每日”的日期
const SYNC_INFO_KEY = 'malalou-syncInfo';           // 上次上传时间、上次出错

const MENU_FIELDS = ['称重价钱', '底料', '配菜', '单点', '主食', '套餐', '打包盒价钱', '卖完'];
if (!MENU.卖完) MENU.卖完 = {};
const DEFAULT_MENU = JSON.parse(JSON.stringify(MENU));   // menu.js 里的菜单（还没连接时用）

const readJson = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) || d; } catch (e) { return d; } };
const writeJson = (k, v) => localStorage.setItem(k, JSON.stringify(v));

// 上次拿到的菜单，一打开就先用
(function loadCachedMenu() {
  const m = readJson(MENU_CACHE_KEY, null);
  if (m && m.底料 && m.底料.length) {
    MENU_FIELDS.forEach((f) => { if (m[f] !== undefined) MENU[f] = m[f]; });
    // 以前存的菜单还没有炸料：先用 menu.js 里的炸料
    if (!MENU.单点.some((d) => d.炸料)) {
      DEFAULT_MENU.单点.filter((d) => d.炸料).forEach((x) => {
        const d = MENU.单点.find((y) => y.名字 === x.名字);
        if (d) d.炸料 = true; else MENU.单点.push(JSON.parse(JSON.stringify(x)));
      });
    }
  }
  Object.assign(MENU.卖完, readJson(STOCK_PENDING_KEY, {}));
  Object.keys(MENU.卖完).forEach((k) => { if (!MENU.卖完[k]) delete MENU.卖完[k]; });
})();

const Sync = (() => {
  let running = false, again = false, timer = null, menuBusy = false;
  let waitingMenu = null;   // 选菜视窗开着时来的新菜单

  const url = () => localStorage.getItem(SHEET_URL_KEY) || '';
  const info = () => readJson(SYNC_INFO_KEY, {});
  const setInfo = (x) => writeJson(SYNC_INFO_KEY, Object.assign(info(), x));

  async function call(action, body) {
    const u = url();
    if (!u) throw new Error('还没连接 Google Sheets');
    let text;
    // 最多等 60 秒（传很多张单时 Google 要比较久）；网络半通不通时不会一直卡住，下一分钟再试
    const signal = AbortSignal.timeout ? AbortSignal.timeout(body ? 60000 : 30000) : undefined;
    try {
      const res = body
        ? await fetch(u, { method: 'POST', body: JSON.stringify(Object.assign({ action }, body)), redirect: 'follow', signal })
        : await fetch(u + (u.includes('?') ? '&' : '?') + 'action=' + action, { redirect: 'follow', signal });
      text = await res.text();
    } catch (e) {
      if (e && (e.name === 'TimeoutError' || e.name === 'AbortError')) throw new Error('Google 太久没回应（网络可能很慢），等一下会自动再试');
      throw new Error(navigator.onLine === false ? '没有网络' : '连接不到 Google（请看看有没有网络）');
    }
    let data;
    try { data = JSON.parse(text); } catch (e) { throw new Error('Google 那边回的不是资料（网址不对，或部署时“谁可以使用”不是“任何人”）'); }
    serverV = data.v || 1;   // 每次 Google 回话，都记下表格程序是第几版
    if (!data.ok) throw new Error(data.error || 'Google 那边出错');
    return data;
  }
  let serverV = 0;   // 表格程序的版本：0 还不知道，1 旧版，2 以上新版

  // ---------- 菜单：平板 → 表格（第一次） ----------
  function menuToSheets(M) {
    const st = (cat, n) => (M.卖完 && M.卖完[cat + '|' + n] ? '卖完' : '有货');
    const allBases = M.底料.map((b) => b.名字);
    return {
      底料: [['名字', '价钱(RM)', '要选辣度', '有货']].concat(M.底料.map((b) => [b.名字, b.价钱, b.辣 ? '是' : '否', st('底料', b.名字)])),
      单点: [['名字', '价钱(RM)', '有货', '炸料']].concat(M.单点.map((d) => [d.名字, d.价钱, st('单点', d.名字), d.炸料 ? '是' : '否'])),
      主食: [['名字', '价钱(RM)', '有货']].concat(M.主食.map((d) => [d.名字, d.价钱, st('主食', d.名字)])),
      套餐: [['名字', '价钱(RM)', '包含', '可选汤底', '有货']].concat(M.套餐.map((s) => [s.名字, s.价钱, s.包含 || '',
        !s.汤底.length ? '不用' : s.汤底.length === allBases.length && allBases.every((b) => s.汤底.includes(b)) ? '全部' : s.汤底.join('、'), st('套餐', s.名字)])),
      套餐主食: [['套餐名字', '主食', '加钱(RM)']].concat(...M.套餐.map((s) => s.主食.map((x) => [s.名字, x.名字, x.加钱]))),
      配菜: [['名字', '有货']].concat(M.配菜.map((n) => [n, st('配菜', n)])),
      称重和打包盒: [['项目', '价钱(RM)'], ['素菜（每100克）', M.称重价钱.素菜], ['肉类（每100克）', M.称重价钱.肉类], ['打包盒（每个）', M.打包盒价钱]],
    };
  }

  // ---------- 菜单：表格 → 平板 ----------
  // 有写错的地方就丢出错误（用中文说明），平板继续用旧的菜单。
  function sheetsToMenu(S) {
    const txt = (v) => String(v == null ? '' : v).trim();
    const money = (v, where) => {
      const n = typeof v === 'number' ? v : Number(txt(v).replace(/^RM/i, '').replace(/,/g, ''));
      if (txt(v) === '' || !isFinite(n) || n < 0) throw new Error(`${where} 的价钱“${txt(v)}”不是数字`);
      return Math.round(n * 100) / 100;
    };
    // 读一页：用第一行的标题找栏位，空的名字跳过，名字重复只要第一个
    // optional：可以没有的栏位（例如旧的表格还没有“炸料”栏）
    const table = (name, cols, optional) => {
      optional = optional || [];
      const rows = S[name];
      if (!rows || !rows.length) throw new Error(`找不到“${name}”这一页`);
      const head = rows[0].map(txt);
      const idx = {};
      cols.forEach((c) => {
        idx[c] = head.findIndex((h) => h.startsWith(c));
        if (idx[c] < 0 && !optional.includes(c)) throw new Error(`“${name}”页找不到“${c}”这一栏`);
      });
      const seen = {};
      return rows.slice(1).map((r, i) => {
        const o = { _row: i + 2 };
        cols.forEach((c) => { o[c] = idx[c] < 0 ? undefined : r[idx[c]]; });
        o.名字 = txt(o[cols[0]]);
        return o;
      }).filter((o) => o.名字 && !seen[o.名字] && (seen[o.名字] = true));
    };
    const out = {};
    const M = { 卖完: out };
    const mark = (cat, o) => { if (txt(o.有货) === '卖完') out[cat + '|' + o.名字] = true; };

    M.底料 = table('底料', ['名字', '价钱', '要选辣度', '有货']).map((o) => {
      mark('底料', o);
      return { 名字: o.名字, 价钱: money(o.价钱, `底料“${o.名字}”`), 辣: txt(o.要选辣度) === '是' };
    });
    if (!M.底料.length) throw new Error('“底料”页一样都没有');
    const simple = (name) => table(name, ['名字', '价钱', '有货']).map((o) => {
      mark(name, o);
      return { 名字: o.名字, 价钱: money(o.价钱, `${name}“${o.名字}”`) };
    });
    const singleRows = S['单点'] && S['单点'][0] ? S['单点'][0].map(txt) : [];
    M.needFriedColumn = !singleRows.some((h) => h.startsWith('炸料'));
    M.单点 = table('单点', ['名字', '价钱', '有货', '炸料'], ['炸料']).map((o) => {
      mark('单点', o);
      const d = { 名字: o.名字, 价钱: money(o.价钱, `单点“${o.名字}”`) };
      if (txt(o.炸料) === '是') d.炸料 = true;
      return d;
    });
    M.主食 = simple('主食');
    M.配菜 = table('配菜', ['名字', '有货']).map((o) => { mark('配菜', o); return o.名字; });
    // 套餐主食：同一个套餐会有很多行，所以自己读
    if (!S['套餐主食'] || !S['套餐主食'].length) throw new Error('找不到“套餐主食”这一页');
    const ssRows = S['套餐主食'].slice(1);
    const ssHead = S['套餐主食'][0].map(txt);
    const iSet = ssHead.findIndex((h) => h.startsWith('套餐名字')), iSt = ssHead.findIndex((h) => h.startsWith('主食')), iPlus = ssHead.findIndex((h) => h.startsWith('加钱'));
    if (iSet < 0 || iSt < 0 || iPlus < 0) throw new Error('“套餐主食”页要有“套餐名字、主食、加钱”三栏');
    const baseNames = M.底料.map((b) => b.名字);
    M.套餐 = table('套餐', ['名字', '价钱', '包含', '可选汤底', '有货']).map((o) => {
      mark('套餐', o);
      const want = txt(o.可选汤底);
      const none = /^(不用|不要|没有|无)(汤底)?$/.test(want);   // 不用汤底的套餐，例如土豆丝饭
      const bases = none ? [] : !want || want === '全部' ? baseNames.slice() : want.split(/[、,，\s]+/).filter((b) => baseNames.includes(b));
      if (!bases.length && !none) throw new Error(`套餐“${o.名字}”的可选汤底“${want}”跟底料页的名字对不上`);
      const seen = {};
      const staples = ssRows.filter((r) => txt(r[iSet]) === o.名字 && txt(r[iSt])).map((r) => ({
        名字: txt(r[iSt]), 加钱: txt(r[iPlus]) === '' ? 0 : money(r[iPlus], `套餐主食“${txt(r[iSt])}”`),
      })).filter((x) => !seen[x.名字] && (seen[x.名字] = true));
      return { 名字: o.名字, 价钱: money(o.价钱, `套餐“${o.名字}”`), 包含: txt(o.包含), 汤底: bases,
        主食: staples.length ? staples : [{ 名字: '不要主食', 加钱: 0 }] };
    });
    const other = S['称重和打包盒'];
    if (!other) throw new Error('找不到“称重和打包盒”这一页');
    const find = (word) => {
      const r = other.slice(1).find((x) => txt(x[0]).startsWith(word));
      if (!r) throw new Error(`“称重和打包盒”页找不到“${word}”`);
      return money(r[1], `“${txt(r[0])}”`);
    };
    M.称重价钱 = { 素菜: find('素菜'), 肉类: find('肉类') };
    M.打包盒价钱 = find('打包盒');
    return M;
  }

  // 旧的表格没有“炸料”栏时：照 menu.js 标出炸料，没有的炸料加在后面
  function addDefaultFried(M) {
    const def = DEFAULT_MENU.单点.filter((d) => d.炸料);
    M.单点.forEach((d) => { if (def.some((x) => x.名字 === d.名字)) d.炸料 = true; });
    def.forEach((x) => { if (!M.单点.some((d) => d.名字 === x.名字)) M.单点.push(JSON.parse(JSON.stringify(x))); });
    return M;
  }

  // 换上新菜单。选菜视窗开着的话，等关了才换。
  function useMenu(M) {
    localStorage.setItem(MENU_AT_KEY, new Date().toISOString());
    const same = localStorage.getItem(MENU_CACHE_KEY) === JSON.stringify(M);
    if (same && !waitingMenu) return;          // 菜单没改：不用重画画面（高峰期不会闪）
    writeJson(MENU_CACHE_KEY, M);
    if (typeof wiz !== 'undefined' && wiz) { waitingMenu = M; return; }
    applyMenu(M);
  }
  function applyMenu(M) {
    MENU_FIELDS.forEach((f) => { if (M[f] !== undefined) MENU[f] = JSON.parse(JSON.stringify(M[f])); });
    Object.assign(MENU.卖完, readJson(STOCK_PENDING_KEY, {}));   // 还没传上去的，以平板为准
    Object.keys(MENU.卖完).forEach((k) => { if (!MENU.卖完[k]) delete MENU.卖完[k]; });
    if (typeof renderMenu === 'function') { renderMenu(); renderCart(); }
    if (typeof dlg !== 'undefined' && dlg && dlg.menuView) renderDlg();
  }

  async function refreshMenu() {
    if (menuBusy) return;
    menuBusy = true;
    try {
      let data = await call('menu');
      if (!data.sheets) {                     // 表格里还没有菜单：把平板现在的菜单传上去
        await call('initMenu', { sheets: menuToSheets(MENU) });
        data = await call('menu');
      }
      let M = sheetsToMenu(data.sheets);
      let warn = '';
      if (M.needFriedColumn) {
        // 表格的“单点”页还没有“炸料”栏：请 Google 那边加上（要新版的表格程序）
        if ((data.v || 1) >= 2) {
          const def = DEFAULT_MENU.单点.filter((d) => d.炸料);
          await call('upgradeMenu', { fried: def.map((d) => d.名字), add: def.map((d) => [d.名字, d.价钱]) });
          M = sheetsToMenu((await call('menu')).sheets);
        }
        if (M.needFriedColumn) { addDefaultFried(M); warn = NEED_SCRIPT; }
      }
      delete M.needFriedColumn;
      useMenu(M);
      setInfo({ menuError: warn });
    } catch (e) {
      setInfo({ menuError: String(e.message || e) });
      throw e;
    } finally {
      menuBusy = false;
    }
  }

  // ---------- 卖完 / 有货 ----------
  const SHEET_OF = { 底料: '底料', 套餐: '套餐', 单点: '单点', 主食: '主食', 配菜: '配菜' };
  function setStock(cat, name, out) {
    const k = cat + '|' + name;
    if (out) MENU.卖完[k] = true; else delete MENU.卖完[k];
    const p = readJson(STOCK_PENDING_KEY, {});
    p[k] = !!out;
    writeJson(STOCK_PENDING_KEY, p);
    const cache = readJson(MENU_CACHE_KEY, null);
    if (cache) { cache.卖完 = Object.assign({}, MENU.卖完); writeJson(MENU_CACHE_KEY, cache); }
    soon();
  }
  async function pushStock() {
    const p = readJson(STOCK_PENDING_KEY, {});
    const keys = Object.keys(p);
    if (!keys.length) return;
    const changes = keys.map((k) => { const [cat, ...rest] = k.split('|'); return { sheet: SHEET_OF[cat], name: rest.join('|'), out: p[k] }; });
    await call('stock', { changes });
    const now = readJson(STOCK_PENDING_KEY, {});
    keys.forEach((k) => { if (now[k] === p[k]) delete now[k]; });   // 传的时候又改了的，下次再传
    writeJson(STOCK_PENDING_KEY, now);
  }

  // ---------- 订单 ----------
  const NEED_SCRIPT = 'Google 表格里的程序要更新（请照说明重新贴一次、更新部署）';
  // 防停传保护：表格程序还是旧版（第 1 版）时，单照样上传，只是“明细”先不传“炸料”那一栏
  // （旧版程序不会加新栏位，传了会对错格）。这样传的单记下 syncedOld，等表格程序换成新版，再补传一次炸料。
  const needsSync = (o) => (o.status === 'paid' || o.status === 'cancelled')
    && (o.syncedRev !== o.rev || (o.syncedOld && serverV >= 2));
  // 只拿有“还没上传”记号的单（很快），不用读全部旧单
  async function pendingOrders() { return (await DB.needSync()).filter(needsSync).sort((a, b) => (a.id < b.id ? -1 : 1)); }
  const oldDrop = () => ITEM_HEAD.indexOf('炸料');   // 旧版表格没有的栏位（ITEM_HEAD 在 app.js，所以用的时候才去拿）
  const oldItemHead = () => ITEM_HEAD.filter((h, i) => i !== oldDrop());
  const oldItemMoney = () => ITEM_MONEY.map((i) => (i > oldDrop() ? i - 1 : i));

  async function pushOrders() {
    if (serverV < 2) await call('ping');     // 还不知道、或是旧版：先问一下表格程序是第几版（老板可能刚更新好）
    if (!(await pendingOrders()).length && !readJson(SYNC_DAYS_KEY, []).length) return;
    for (let round = 0; round < 50; round++) {
      const old = serverV < 2;
      const list = (await pendingOrders()).slice(0, 25);
      const extraDays = readJson(SYNC_DAYS_KEY, []);
      if (!list.length && !extraDays.length) return;
      const dates = [...new Set(list.map((o) => o.date).concat(extraDays))].sort();
      const days = [];
      for (const d of dates) days.push(dayRow(d, await DB.byDate(d), await DB.getDay(d)));
      const items = (o) => (old ? itemRows(o).map((r) => r.filter((x, i) => i !== oldDrop())) : itemRows(o));
      await call('orders', {
        heads: { order: ORDER_HEAD, item: old ? oldItemHead() : ITEM_HEAD, day: DAY_HEAD },
        money: { order: ORDER_MONEY, item: old ? oldItemMoney() : ITEM_MONEY, day: DAY_MONEY },
        orders: list.map((o) => ({ id: o.id, cancelled: o.status === 'cancelled', row: orderRow(o), items: items(o) })),
        days,
      });
      for (const o of list) {
        const fresh = await DB.get(o.id);
        if (fresh) {
          fresh.syncedRev = o.rev;
          if (old) fresh.syncedOld = true; else delete fresh.syncedOld;
          // 传好了就拿掉记号；传的时候又改过、或只传了旧格式的，记号留着下次再传
          if (fresh.syncedRev === fresh.rev && !fresh.syncedOld) delete fresh.needSync; else fresh.needSync = 1;
          await DB.putRaw(fresh);
        }
      }
      const left = readJson(SYNC_DAYS_KEY, []).filter((d) => !extraDays.includes(d));
      writeJson(SYNC_DAYS_KEY, left);
      setInfo({ lastSync: new Date().toISOString() });
    }
  }

  // ---------- 全部一起跑 ----------
  async function runAll(opts) {
    opts = opts || {};
    if (!url()) return;
    if (running) { again = true; return; }
    running = true;
    let firstErr = null;
    const step = async (f) => { try { await f(); } catch (e) { firstErr = firstErr || e; } };
    try {
      await step(pushStock);
      await step(pushOrders);
      const at = localStorage.getItem(MENU_AT_KEY);
      if (opts.menu || !at || Date.now() - new Date(at).getTime() > 50 * 1000) await step(refreshMenu);   // 菜单每 1 分钟看一次
      setInfo({ error: firstErr ? (navigator.onLine === false ? '没有网络' : String(firstErr.message || firstErr)) : '' });
      if (firstErr && opts.throws) throw firstErr;
    } finally {
      running = false;
      if (typeof dlg !== 'undefined' && dlg && dlg.syncView) renderDlg();
      if (again) { again = false; setTimeout(() => runAll(), 500); }
    }
  }
  function soon() { clearTimeout(timer); timer = setTimeout(() => runAll(), 2000); }

  function start() {
    setTimeout(() => runAll(), 3000);
    setInterval(() => runAll(), 60 * 1000);
    window.addEventListener('online', () => runAll());
  }

  return {
    serverV: () => serverV,
    url, info, call, runAll, soon, start, setStock, refreshMenu, pendingOrders, sheetsToMenu, menuToSheets,
    setUrl(u) { if (u) localStorage.setItem(SHEET_URL_KEY, u); else localStorage.removeItem(SHEET_URL_KEY); },
    afterWizard() { if (waitingMenu) { const M = waitingMenu; waitingMenu = null; applyMenu(M); } },
  };
})();

// 存单、改钱柜资料时，叫它等一下就传
function onOrderSaved(o) { if (o.status === 'paid' || o.status === 'cancelled') Sync.soon(); }
function onDaySaved(d) {
  const list = readJson(SYNC_DAYS_KEY, []);
  if (!list.includes(d.date)) { list.push(d.date); writeJson(SYNC_DAYS_KEY, list); }
  Sync.soon();
}
function afterWizard() { Sync.afterWizard(); }

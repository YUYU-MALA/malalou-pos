// =============================================
//  麻辣楼 POS：打印（厨房单、顾客收据）
//  打印机：芯烨 Xprinter XP-N160II（80mm、蓝牙、ESC/POS 命令）
//  两种方法：直接打印（Chrome 自己连蓝牙，不询问），或经过平板上的 RawBT App。
//  收据上面的字（店名、地址、电话）改下面的“收据抬头”就可以。
// =============================================

const 收据抬头 = {
  大字: ['麻辣楼', 'MALA MAN HOTPOT'],
  小字: ['(ROC : AS0509916-M)', 'Medan Selera Huang He Lou', 'TEL: 0165208147'],
  结尾: '谢谢光临',
};

const Print = (() => {
  const ON_KEY = 'malalou-print-on', CASHIER_KEY = 'malalou-cashier', DIRECT_KEY = 'malalou-print-direct';
  const COLS = 48;                      // 80mm 纸一行 48 个英文字（中文算 2 个）

  // ---------- 中文字转成打印机看得懂的 GBK 码 ----------
  let table = null;
  function gbk() {
    if (table) return table;
    table = new Map();
    const dec = new TextDecoder('gbk'), two = new Uint8Array(2);
    for (let a = 0x81; a <= 0xFE; a++) {
      for (let b = 0x40; b <= 0xFE; b++) {
        if (b === 0x7F) continue;
        two[0] = a; two[1] = b;
        const s = dec.decode(two);
        if (s.length !== 1 || s === '\uFFFD' || (s >= '\uE000' && s <= '\uF8FF')) continue;
        if (!table.has(s)) table.set(s, [a, b]);
      }
    }
    return table;
  }
  // 一个字 → 码。打印机没有的字（例如表情）印成 ?；控制码不要，免得备注里有怪字弄乱打印机
  function codeOf(ch) {
    const c = ch.codePointAt(0);
    if (c < 0x20 || c === 0x7F) return [];
    if (c < 0x7F) return [c];
    return gbk().get(ch) || [0x3F];
  }
  const widthOf = (s) => [...s].reduce((n, ch) => n + codeOf(ch).length, 0);

  // 太长就换行（size 2 = 大字，一行只能放一半）
  function wrap(text, cols) {
    const out = [];
    for (const para of String(text).split(/\r\n|\r|\n/)) {
      let line = '', w = 0;
      for (const ch of para) {
        const cw = codeOf(ch).length;
        if (w + cw > cols) {
          // 尽量在空格的地方换行，免得“加酸”被切成两半
          const at = ch === ' ' ? -1 : line.lastIndexOf(' ');
          const cut = at > 0 && line.slice(0, at).trim() ? at : line.length;
          out.push(line.slice(0, cut).trimEnd());
          line = line.slice(cut).trimStart(); w = widthOf(line);
          if (ch === ' ') continue;
        }
        line += ch; w += cw;
      }
      out.push(line);
    }
    return out;
  }

  const wordsWidth = (list) => list.reduce((n, x, k) => n + (widthOf(x.text) + (k ? 1 : 0)) * (x.size || 1), 0);

  // ---------- 一张纸：一行一行加上去 ----------
  function paper() {
    const bytes = [0x1B, 0x40, 0x1C, 0x26];                       // 重设、中文模式
    const p = {
      line(text, { size = 1, high = size, bold = false, center = false } = {}) {   // size：字多宽；high：字多高
        bytes.push(0x1B, 0x61, center ? 1 : 0, 0x1B, 0x45, bold ? 1 : 0, 0x1D, 0x21, (size - 1) * 0x10 + (high - 1));
        for (const l of wrap(text, Math.floor(COLS / size))) {
          for (const ch of l) bytes.push(...codeOf(ch));
          bytes.push(0x0A);
        }
        return p;
      },
      // 同一行里有大字也有小字：list 是一个一个的词 { text, size, high, bold }，放不下的词整个换到下一行
      words(list, center) {
        const rows = [];
        let w = COLS + 1;
        for (const x of list) {
          const size = x.size || 1, tw = widthOf(x.text) * size;
          if (tw > COLS) { rows.push(x); w = COLS + 1; continue; }        // 一个词就超过一行（例如很长的客人名字）
          if (w + size + tw > COLS) { rows.push([x]); w = tw; }
          else { rows[rows.length - 1].push(x); w += size + tw; }
        }
        for (const row of rows) {
          if (!Array.isArray(row)) { p.line(row.text, { ...row, center }); continue; }
          bytes.push(0x1B, 0x61, center ? 1 : 0);
          row.forEach((x, k) => {
            const size = x.size || 1;
            bytes.push(0x1B, 0x45, x.bold ? 1 : 0, 0x1D, 0x21, (size - 1) * 0x10 + ((x.high || size) - 1));
            for (const ch of (k ? ' ' : '') + x.text) bytes.push(...codeOf(ch));
          });
          bytes.push(0x0A);
        }
        return p;
      },
      // 左边写字、右边写钱
      pair(left, right, opt = {}) {
        const cols = Math.floor(COLS / (opt.size || 1));
        const rw = widthOf(right);
        const ls = wrap(left, cols - rw - 1);
        ls.forEach((l, i) => p.line(i ? l : l + ' '.repeat(cols - widthOf(l) - rw) + right, opt));
        return p;
      },
      rule() { return p.line('-'.repeat(COLS)); },
      cut() { bytes.push(0x1D, 0x21, 0, 0x1D, 0x56, 0x42, 0); return bytes; },   // 送纸、切纸
    };
    return p;
  }

  // ---------- 厨房单 ----------
  // 顺序（老板定的）：加菜/重印 桌号 打包（同一行）→ 汤底 辣度 客制化（同一行）→ 配菜 → 主食 → 单点 → 炸料 → 备注 → PAID / NO PAID + 价钱
  // 不写“辣度：”“配菜：”这些字，只写要什么，厨房一眼看到重点。
  // items：这次要印的；mode：''、'加菜'、'重印'
  function kitchen(o, items, mode) {
    const p = paper();
    const KEY = { size: 2, high: 3, bold: true };      // 重点：汤底、辣度、客制化
    const B = { size: 2, bold: true };                 // 配菜、备注
    const HUGE = { size: 3, bold: true, center: true };
    const word = (text, opt) => ({ text, ...opt });
    // 主食、单点、炸料：比配菜小一级（一样窄、高一倍）；只有白饭加深
    const FOOD = { size: 1, high: 2 };
    const food = (name, qty) => word(name + (qty ? '×' + qty : ''), { ...FOOD, bold: name === '白饭' });
    const allTa = items.every((it) => it.takeaway), anyTa = items.some((it) => it.takeaway);

    // 第一行：加菜 A12 【打包】。放得下就用最大的字
    const head = (size) => [mode && word(mode, B), o.label && word(o.label, { size, bold: true }), allTa && word('【打包】', { size: Math.min(size, mode ? 2 : 3), bold: true })].filter(Boolean);
    p.words(wordsWidth(head(3)) <= COLS ? head(3) : head(2), true);
    p.line(`单号 ${pad3(o.no)}  ${o.date} ${hm(new Date())}`, { bold: true, center: true });
    p.rule();
    // 有堂食也有打包时，每一样都写清楚
    const ta = (it) => (allTa || !anyTa ? '' : it.takeaway ? '【打包】' : '【堂食】');

    const isBowl = (it) => !!it.base || it.type === 'set';   // 土豆丝饭这种套餐没有汤底
    items.filter(isBowl).forEach((it, i) => {
      const setName = (x) => x.setName || (setOf(x) || {}).名字 || '套餐';
      const kind = it.type === 'weigh' ? '自选称重' : it.type === 'soup' ? '不加食材' : it.base ? setName(it) : '套餐';
      const g = gramsText(it);
      p.line(`${i + 1}. ${kind}${g ? (it.type === 'set' ? '  加称重：' : '  ') + g : ''}`, { bold: true });
      if (ta(it)) p.line(ta(it), B);
      p.words([word(it.base || setName(it), KEY), it.spice && word(it.spice, KEY), ...(it.custom || []).map((c) => word(c, KEY))].filter(Boolean));
      if (it.sides && it.sides.length) p.line(it.sides.join(' '), B);
      p.words((it.type === 'set' && it.staple ? [food(it.staple)] : []).concat((it.staples || []).map((x) => food(x.name, x.qty))));
      const addon = (it.fried || []).filter((f) => f.fried === false), fried = (it.fried || []).filter((f) => f.fried !== false);
      p.words(addon.map((x) => food(x.name, x.qty)));
      if (fried.length) p.words([word('炸料：', FOOD)].concat(fried.map((x) => food(x.name, x.qty))));
      p.rule();
    });
    // 单独点的：主食一行、单点一行、炸料一行（堂食和打包分开）
    const simple = items.filter((it) => !isBowl(it));
    const rank = (it) => (it.type === 'staple' ? 0 : it.fried === true ? 2 : 1);
    for (const r of [0, 1, 2]) {
      for (const tag of ['', '【堂食】', '【打包】']) {
        const group = simple.filter((it) => rank(it) === r && ta(it) === tag);
        if (group.length) p.words([(tag || r === 2) && word(tag + (r === 2 ? '炸料：' : ''), FOOD)].filter(Boolean).concat(group.map((it) => food(it.name, it.qty))));
      }
    }
    if (simple.length) p.rule();
    if (o.note && o.note.trim()) { p.line('备注：' + o.note.trim(), B); p.rule(); }
    // 整张单的价钱（加菜单也是写整张单一共多少）
    const paid = o.status === 'paid';
    p.line(`${paid ? 'PAID' : 'NO PAID'} ${rmSen(paid ? o.paid : o.total)}`, HUGE);
    return p.cut();
  }

  // ---------- 顾客收据 ----------
  function receipt(o) {
    const p = paper(), C = { center: true };
    收据抬头.大字.forEach((t) => p.line(t, { size: 2, bold: true, center: true }));
    收据抬头.小字.forEach((t) => p.line(t, C));
    p.rule();
    const paidAt = new Date(o.paidAt);
    p.pair('BILL NO: ' + pad3(o.no), o.label || '', { bold: true });
    p.pair('DATE: ' + dateStr(paidAt), 'TIME: ' + hm(paidAt));
    p.line('Cashier: ' + (o.cashier || cashier() || '-'));
    if (o.status === 'cancelled') p.line('已取消（已退款）', { size: 2, bold: true, center: true });
    p.rule();
    o.items.forEach((it) => {
      // 炸料不写在顾客收据上（价钱已经算在那一份里）。单独点、有收钱的还是要写，不然加起来不对
      if (it.fried === true && !it.amount) return;
      const addon = Array.isArray(it.fried) ? it.fried.filter((f) => f.fried === false) : [];
      const d = itemDesc({ ...it, round: 0, fried: undefined });
      p.pair(d.name, fmt2(it.amount || 0), { bold: true });
      if (d.sub) d.sub.split(' ｜ ').filter((s) => s !== '配菜：不要').forEach((s) => p.line('  ' + s));
      if (addon.length) p.line('  加：' + friedText({ fried: addon }));
    });
    if (o.boxes) p.pair(`打包盒 × ${o.boxes}`, fmt2(Math.round(o.boxes * boxPriceOf(o) * 100)), { bold: true });
    p.rule();
    const diff = o.total - o.subtotal;
    p.pair('小计', fmt2(o.subtotal));
    if (diff) p.pair('取整', (diff > 0 ? '+' : '-') + fmt2(Math.abs(diff)));
    if (o.discount) p.pair('去零', '-' + fmt2(o.discount));
    p.pair('总数', rmSen(o.paid), { size: 2, bold: true });
    if (o.cash) { p.pair('现金', fmt2(o.cashGiven)); }
    if (o.qr) p.pair('DuitNow QR', fmt2(o.qr));
    if (o.cash) p.pair('找零', fmt2(o.change));
    if (o.merged) p.line(mergedText(o));
    p.rule();
    p.line(收据抬头.结尾, C);
    return p.cut();
  }
  const fmt2 = (sen) => (sen / 100).toFixed(2);

  // ---------- 交给 RawBT ----------
  function base64(bytes) {
    let s = '';
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s);
  }
  function viaRawBT(bytes) {
    // 有些平板的 Chrome 会用“电脑版网站”，看起来不像 Android，所以只挡真的电脑
    if (/Windows|Macintosh|CrOS/i.test(navigator.userAgent)) { toast('要在平板上才能打印'); return; }
    location.href = 'intent:base64,' + base64(bytes) + '#Intent;scheme=rawbt;package=ru.a402d.rawbtprinter;end;';
  }
  function send(bytes, what) {
    if (direct()) queue = queue.then(() => directPrint(bytes, what || '小票'));
    else viaRawBT(bytes);
  }

  // ---------- 直接打印：Chrome 自己连蓝牙打印机（Web Serial，Chrome 138 以上），不经过 RawBT、不询问 ----------
  // 每次打印才连线，印完就断开：打印机关了再开也没关系。一张一张排队印。
  let queue = Promise.resolve();
  const LIMIT = 15000;
  const within = (promise, msg) => {
    let t;
    return Promise.race([promise, new Promise((_, no) => { t = setTimeout(() => no(new Error(msg)), LIMIT); })]).finally(() => clearTimeout(t));
  };
  async function directPrint(bytes, what) {
    let port = null, opened = false;
    try {
      port = (await navigator.serial.getPorts())[0];
      if (!port) throw new Error('要在“设定打印机”重新选打印机');
      const opening = port.open({ baudRate: 9600 });          // 蓝牙不看这个速度，但一定要写
      let late = false;
      opening.then(() => { if (late) port.close().catch(() => {}); }, () => {});   // 太迟才连上的，关掉就好，不会再印
      try { await within(opening, '连不上打印机'); } catch (e) { late = true; throw new Error('连不上打印机'); }
      opened = true;
      const w = port.writable.getWriter();
      try {
        await within(w.write(new Uint8Array(bytes)), '印到一半停了');
        await new Promise((r) => setTimeout(r, 400));          // 等最后几行送完才断线
      } catch (e) { w.abort().catch(() => {}); throw new Error('可能只印了一半'); } finally { w.releaseLock(); }
    } catch (e) {
      failed.push({ bytes, what, why: e.message || String(e) });
      showFailed();
    } finally {
      if (opened) await within(port.close(), '').catch(() => {});
    }
  }

  // 没印到的：左下角出现红色提醒，不挡点单，按了才重印
  let failed = [];
  function showFailed() {
    let el = document.getElementById('printFail');
    if (!failed.length) { if (el) el.remove(); return; }
    if (!el) {
      el = document.createElement('div');
      el.id = 'printFail';
      el.style.cssText = 'position:fixed;bottom:10px;left:10px;z-index:50;width:min(760px,66vw);background:#c92a2a;color:#fff;'
        + 'border-radius:14px;padding:12px 16px;box-shadow:0 6px 24px rgba(0,0,0,.35);display:flex;gap:10px;align-items:center;font-size:18px;font-weight:700';
      el.addEventListener('click', (e) => {
        const b = e.target.closest('[data-pf]');
        if (!b) return;
        const list = failed;
        failed = [];
        showFailed();
        if (b.dataset.pf === 'again') list.forEach((x) => send(x.bytes, x.what));
        if (b.dataset.pf === 'rawbt') viaRawBT(list.flatMap((x) => x.bytes));
      });
      document.body.appendChild(el);
    }
    const last = failed[failed.length - 1];
    const btn = (v, t) => `<button class="foot-btn small" style="color:#2b2320" data-pf="${v}">${t}</button>`;
    el.innerHTML = `<div style="flex:1">⚠ 没印到：${esc(failed.map((x) => x.what).join('、'))}<div style="font-size:15px;font-weight:500">${esc(last.why)}。请看打印机有没有开、有没有纸</div></div>`
      + btn('again', '再印一次') + btn('rawbt', '用 RawBT 印') + btn('close', '不印了');
  }
  // 选打印机（第一次要按一次，之后 Chrome 会记住）
  async function choose() {
    if (!navigator.serial) throw new Error('这个 Chrome 不支持，请先更新 Chrome');
    const port = await navigator.serial.requestPort();
    for (const p of await navigator.serial.getPorts()) if (p !== port && p.forget) await p.forget();   // 只记住这一台
    api.setDirect(true);
  }

  // 打印出问题也不能影响点单和收钱
  function safely(make, what) {
    try { api.send(make(), what); } catch (e) { toast('没印到：' + (e.message || e)); }
  }

  const on = () => localStorage.getItem(ON_KEY) === '1';
  const direct = () => localStorage.getItem(DIRECT_KEY) === '1';
  const cashier = () => localStorage.getItem(CASHIER_KEY) || '';
  const api = {
    on, direct, cashier, send, choose,
    canDirect: () => !!navigator.serial,
    setDirect: (v) => localStorage.setItem(DIRECT_KEY, v ? '1' : '0'),
    setOn: (v) => localStorage.setItem(ON_KEY, v ? '1' : '0'),
    setCashier: (v) => localStorage.setItem(CASHIER_KEY, v.trim()),
    // 挂单/结账后自动印：fresh 是这次新送去厨房的东西；没有新东西就不印
    auto(o, fresh) {
      if (!on() || !fresh.length) return;
      safely(() => kitchen(o, fresh, fresh[0].round > 0 ? '加菜' : ''), '厨房单 ' + pad3(o.no));
    },
    kitchenAgain: (o) => safely(() => kitchen(o, o.items, '重印'), '厨房单 ' + pad3(o.no)),
    receipts: (list) => safely(() => list.flatMap(receipt), '收据 ' + list.map((o) => pad3(o.no)).join('+')),   // 合并付款：一张单一张收据，一次印完
    test() {
      safely(() => paper().line('测试打印', { size: 2, bold: true, center: true })
        .line('麻辣楼 MALA MAN HOTPOT', { center: true }).rule()
        .line('桌号 A12', { size: 3, bold: true, center: true })
        .line('麻辣牛奶骨汤', { size: 2, bold: true })
        .line('辣度：小中辣', { size: 2, bold: true })
        .pair('左边是字', 'RM 右边是钱')
        .rule().line('看得清楚中文、有自动切纸，就可以用了', { center: true }).cut(), '测试打印');
    },
  };
  if (on()) setTimeout(gbk, 1500);   // 先准备好中文字，第一张单不用等
  return api;
})();

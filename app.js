
// =============================================
//  麻辣楼 POS：点单画面的程序
//  （菜名和价钱在 menu.js，不在这里）
// =============================================

// ---------- 钱的计算 ----------
// 为了不出现电脑算小数的误差，钱一律用“单位”来算：1 仙 = 10 单位，RM1 = 1000 单位。
const PER_RM = 1000;
const toUnits = (rm) => Math.round(rm * PER_RM);
const fmt = (u) => (Math.round(u / 10) / 100).toFixed(2);          // 显示到仙
const rm = (u) => 'RM' + fmt(u);

// 取整到 0.10：尾数 5 仙（含）以下往下，超过 5 仙往上。整张单只做一次。
function roundBill(u) {
  const r = u % 100;              // 100 单位 = 10 仙
  return r <= 50 ? u - r : u - r + 100;
}

// 称重的钱：克数 × 每100克价钱
function weighUnits(grams, pricePer100g) {
  return Math.round(grams * toUnits(pricePer100g) / 100);
}

// ---------- 本单资料 ----------
// 每样东西的 round：还没送去厨房的没有 round；0 = 第一次下单；1、2… = 挂单后加菜
function newOrder() {
  return { id: null, no: null, date: null, label: '', items: [], boxes: 0, note: '', rounds: 0, status: 'new', allTakeaway: false };
}
let order = newOrder();
let snapshot = '';          // 打开挂单时的样子，用来知道有没有改过
let currentTab = 'weigh';

const pad3 = (n) => String(n).padStart(3, '0');
const isDirty = () => JSON.stringify([order.items, order.boxes, order.note, order.label, !!order.allTakeaway]) !== snapshot;
function takeSnapshot() { snapshot = JSON.stringify([order.items, order.boxes, order.note, order.label, !!order.allTakeaway]); }
takeSnapshot();

function findBase(name) { return MENU.底料.find((b) => b.名字 === name); }
// 套餐用名字来找（以后老板调换套餐的顺序也不会错）
function setOf(it) { return MENU.套餐.find((s) => s.名字 === it.setName) || (it.setName ? undefined : MENU.套餐[it.setIndex]); }
// 不用汤底的套餐（例如土豆丝饭）：只问辣度和主食，不问客制化、配菜、加料
const noSoup = (set) => !!set && !set.汤底.length;
// 套餐的名字，例如“汤底超值套餐 · 酸辣汤（小辣）”；不用汤底的写“土豆丝饭（小辣）”
function setTitle(it) {
  const name = it.setName || (setOf(it) || {}).名字 || '套餐';
  return it.base ? `${name} · ${baseText(it)}` : name + (it.spice ? `（${it.spice}）` : '');
}
// 卖完了没有。cat：底料、套餐、单点、主食、配菜
function isOut(cat, name) { return !!(MENU.卖完 && MENU.卖完[cat + '|' + name]); }
const SIMPLE_CAT = { single: '单点', staple: '主食' };
const outTag = (cat, name) => (isOut(cat, name) ? '<span class="out-tag">卖完</span>' : '');
const boxPriceOf = (o) => (o.boxPrice != null ? o.boxPrice : MENU.打包盒价钱);

function orderUnits(o) {
  const sub = o.items.reduce((s, it) => s + itemUnits(it), 0) + o.boxes * toUnits(boxPriceOf(o));
  return { sub, total: roundBill(sub) };
}

// 价钱用点的时候记下来的（basePrice、vegPrice…）。以前的单没有记，就看菜单；菜单也没有了，就用存好的金额。
function itemUnits(it) {
  try {
    return calcItemUnits(it);
  } catch (e) {
    if (it.amount != null) return it.amount * 10;
    throw e;
  }
}
function calcItemUnits(it) {
  const basePrice = () => (it.basePrice != null ? it.basePrice : findBase(it.base).价钱);
  if (it.type === 'weigh') {
    return toUnits(basePrice())
      + weighUnits(it.vegG, it.vegPrice != null ? it.vegPrice : MENU.称重价钱.素菜)
      + weighUnits(it.meatG, it.meatPrice != null ? it.meatPrice : MENU.称重价钱.肉类)
      + staplesUnits(it) + friedUnits(it);
  }
  if (it.type === 'soup') {
    return toUnits(basePrice());   // 单点汤底：只收底料的钱
  }
  if (it.type === 'set') {
    let setPrice = it.setPrice, plus = it.staplePlus;
    if (setPrice == null || (plus == null && it.staple)) {
      const set = setOf(it);
      if (setPrice == null) setPrice = set.价钱;
      if (plus == null) { const st = set.主食.find((x) => x.名字 === it.staple); plus = st ? st.加钱 : 0; }
    }
    // 套餐加料：称重自选料（不收底料）、加主食、炸料或单点
    return toUnits(setPrice) + toUnits(plus || 0)
      + weighUnits(it.vegG || 0, it.vegPrice != null ? it.vegPrice : MENU.称重价钱.素菜)
      + weighUnits(it.meatG || 0, it.meatPrice != null ? it.meatPrice : MENU.称重价钱.肉类)
      + staplesUnits(it) + friedUnits(it);
  }
  return toUnits(it.price) * it.qty;   // 单点、主食
}

// 自选称重里加的主食（可以几样、每样几份）
function staplesUnits(it) {
  return (it.staples || []).reduce((sum, s) => sum + toUnits(s.price) * s.qty, 0);
}
// 炸料（自选称重、套餐里加的，可以几样、每样几个；RM0 的只是提醒厨房）
const friedList = () => MENU.单点.filter((d) => d.炸料);
// 自选称重、套餐最后一步可以加的：炸料在前，其他单点在后
const addonList = () => friedList().concat(MENU.单点.filter((d) => !d.炸料));
// 里面有一般单点（不是炸料）的，就写“炸料/单点”。以前的单没有 fried 这个记号，当作炸料。
const addonLabel = (it) => ((it.fried || []).some((f) => f.fried === false) ? '炸料/单点' : '炸料');
function friedUnits(it) {
  return (it.fried || []).reduce((sum, f) => sum + toUnits(f.price) * f.qty, 0);
}
function friedText(it) {
  return (it.fried || []).map((f) => f.name + ' ×' + f.qty).join('、');
}
function staplesText(it) {
  return (it.staples || []).map((s) => s.name + (s.qty > 1 ? ' ×' + s.qty : '')).join('、');
}
// 克数写成文字，例如“素菜 300g + 肉类 150g”
function gramsText(it) {
  const w = [];
  if (it.vegG) w.push(`素菜 ${it.vegG}g`);
  if (it.meatG) w.push(`肉类 ${it.meatG}g`);
  return w.join(' + ');
}
// 套餐有没有加料（称重、主食、炸料或单点）
const setHasExtra = (it) => !!(it.vegG || it.meatG || (it.staples && it.staples.length) || (it.fried && it.fried.length));
// 套餐加的称重和主食写成文字，例如“加料：素菜 200g ｜ 加主食：白饭”
function setExtraText(it) {
  const p = [];
  if (it.vegG || it.meatG) p.push('加称重：' + gramsText(it));
  if (it.staples && it.staples.length) p.push('加主食：' + staplesText(it));
  return p.join(' ｜ ');
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ---------- 左边菜单 ----------
const menuArea = document.getElementById('menuArea');

function renderMenu() {
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('on', t.dataset.tab === currentTab));

  if (currentTab === 'weigh') {
    menuArea.innerHTML = `
      <button class="big-start" data-act="start-weigh">
        ＋ 新增一份自选称重
        <small>素菜 RM${MENU.称重价钱.素菜.toFixed(2)}/100g ｜ 肉类 RM${MENU.称重价钱.肉类.toFixed(2)}/100g ｜ 另收底料</small>
      </button>`;
  } else if (currentTab === 'soup') {
    menuArea.innerHTML = '<div class="section-label">单点汤底（不加食材）</div><div class="grid">' + MENU.底料.map((b) => `
      <button class="item-btn ${isOut('底料', b.名字) ? 'soldout' : ''}" data-act="start-soup" data-v="${esc(b.名字)}" ${isOut('底料', b.名字) ? 'disabled' : ''}>
        <span>${esc(b.名字)}${outTag('底料', b.名字)}</span>
        <span class="price">RM${b.价钱.toFixed(2)}</span>
      </button>`).join('') + '</div>';
  } else if (currentTab === 'set') {
    menuArea.innerHTML = '<div class="grid sets">' + MENU.套餐.map((s, i) => `
      <button class="item-btn set-card ${isOut('套餐', s.名字) ? 'soldout' : ''}" data-act="start-set" data-i="${i}" ${isOut('套餐', s.名字) ? 'disabled' : ''}>
        <span>${esc(s.名字)}${outTag('套餐', s.名字)}</span>
        <span class="price">RM${s.价钱.toFixed(2)}</span>
        <span class="inc">${esc(s.包含)}</span>
      </button>`).join('') + `
      <button class="item-btn set-card" data-act="custom-item">
        <span>✎ 自定义价格</span>
        <span class="inc">菜单没有的东西，自己写名字和价钱</span>
      </button></div>`;
  } else {
    const list = currentTab === 'single' ? MENU.单点 : MENU.主食;
    const cat = SIMPLE_CAT[currentTab];
    const btn = (d, i) => `
      <button class="item-btn ${isOut(cat, d.名字) ? 'soldout' : ''}" data-act="add-simple" data-i="${i}" ${isOut(cat, d.名字) ? 'disabled' : ''}>
        <span>${esc(d.名字)}${outTag(cat, d.名字)}</span>
        <span class="price">${d.炸料 && !d.价钱 ? '不加钱' : 'RM' + d.价钱.toFixed(2)}</span>
      </button>`;
    if (currentTab === 'single') {
      const idx = list.map((d, i) => [d, i]);
      const normal = idx.filter(([d]) => !d.炸料), fried = idx.filter(([d]) => d.炸料);
      menuArea.innerHTML = (normal.length ? '<div class="grid">' + normal.map(([d, i]) => btn(d, i)).join('') + '</div>' : '')
        + (fried.length ? '<div class="section-label" style="margin-top:18px">炸料</div><div class="grid">' + fried.map(([d, i]) => btn(d, i)).join('') + '</div>' : '');
      return;
    }
    menuArea.innerHTML = '<div class="grid">' + list.map((d, i) => `
      <button class="item-btn ${isOut(cat, d.名字) ? 'soldout' : ''}" data-act="add-simple" data-i="${i}" ${isOut(cat, d.名字) ? 'disabled' : ''}>
        <span>${esc(d.名字)}${outTag(cat, d.名字)}</span>
        <span class="price">RM${d.价钱.toFixed(2)}</span>
      </button>`).join('') + '</div>';
  }
}

document.querySelectorAll('.tab').forEach((t) => {
  t.addEventListener('click', () => { currentTab = t.dataset.tab; renderMenu(); });
});

menuArea.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (!b || b.disabled) return;
  const act = b.dataset.act;
  if (act === 'start-weigh') openWizard('weigh');
  if (act === 'start-soup') openWizard('soup', { base: b.dataset.v }, null, 1);   // 汤底已经选了，直接到下一步
  if (act === 'start-set') {
    const i = Number(b.dataset.i);
    openWizard('set', { setIndex: i, setName: MENU.套餐[i].名字 });
  }
  if (act === 'custom-item') openCustomDlg();
  if (act === 'add-simple') {
    const kind = currentTab;   // 'single' 或 'staple'
    const d = (kind === 'single' ? MENU.单点 : MENU.主食)[Number(b.dataset.i)];
    addSimple(kind, d.名字, d.价钱, order.allTakeaway, !!d.炸料);
    renderCart();
  }
});

// 加一份单点或主食。已经送去厨房的那一行不动，另外开一行“新加”，厨房单才知道要多做几份。
// 堂食和打包分开两行。
// fried：从“炸料”那一区加的（日结算进炸料）
function addSimple(kind, name, price, takeaway, fried) {
  const same = order.items.find((it) => it.type === kind && it.name === name && (kind !== 'custom' || it.price === price)
    && it.round === undefined && !!it.takeaway === !!takeaway);
  if (same) same.qty += 1;
  else order.items.push(Object.assign({ type: kind, name, price, qty: 1, takeaway: !!takeaway }, fried ? { fried: true } : {}));
}

// 有堂食的东西，就一定要写桌号或 Buzzer
const hasDineIn = () => order.items.some((it) => !it.takeaway);
const needsLabel = () => hasDineIn() && !order.label;

function taButton(it, i) {
  return `<button class="ta-btn ${it.takeaway ? 'on' : ''}" data-act="ta" data-i="${i}">${it.takeaway ? '🥡 打包' : '堂食'}</button>`;
}

function tagOf(it) {
  if (!order.id) return '';
  if (it.round === undefined) return '<span class="tag new">新加</span>';
  if (it.round > 0) return '<span class="tag add">加菜</span>';
  return '';
}

// ---------- 右边本单 ----------
const linesEl = document.getElementById('lines');

function optionsText(it) {
  if (!it.base) return '';   // 不用汤底的套餐：没有客制化和配菜
  const parts = [];
  if (it.custom.length) parts.push(it.custom.join('、'));
  parts.push('配菜：' + (it.sides.length ? it.sides.join('、') : '不要'));
  return parts.join(' ｜ ');
}

function friedLine(it) {
  return it.fried && it.fried.length ? '<br><b class="fried-line">' + addonLabel(it) + '：' + esc(friedText(it)) + '</b>' : '';
}

function baseText(it) {
  return it.base + (it.spice ? '（' + it.spice + '）' : '');
}

function renderCart() {
  renderBoxPrice();
  if (!order.items.length) {
    linesEl.innerHTML = '<div class="empty">还没有点东西<br>按左边的按钮开始点单</div>';
  } else {
    linesEl.innerHTML = order.items.map((it, i) => {
      const price = `<div class="line-price">${rm(itemUnits(it))}</div>`;
      const del = `<button class="del-btn" data-act="del" data-i="${i}">✕</button>`;
      const tag = tagOf(it);

      if (it.type === 'weigh') {
        const w = [];
        if (it.vegG) w.push(`素菜 ${it.vegG}g`);
        if (it.meatG) w.push(`肉类 ${it.meatG}g`);
        return `<div class="line">
          <div class="line-main tappable" data-act="edit" data-i="${i}">
            <div class="line-title">自选称重 · ${esc(baseText(it))}${tag}</div>
            <div class="line-sub">${w.join(' + ')} + 底料${it.staples && it.staples.length ? '<br>主食：' + esc(staplesText(it)) : ''}${friedLine(it)}<br>${esc(optionsText(it))} <span class="hint">✎ 修改</span></div>
          </div>
          <div class="line-right">${price}<div class="qty">${taButton(it, i)}${del}</div></div>
        </div>`;
      }
      if (it.type === 'soup') {
        return `<div class="line">
          <div class="line-main tappable" data-act="edit" data-i="${i}">
            <div class="line-title">单点汤底 · ${esc(baseText(it))}${tag}</div>
            <div class="line-sub">不加食材<br>${esc(optionsText(it))} <span class="hint">✎ 修改</span></div>
          </div>
          <div class="line-right">${price}<div class="qty">${taButton(it, i)}${del}</div></div>
        </div>`;
      }
      if (it.type === 'set') {
        return `<div class="line">
          <div class="line-main tappable" data-act="edit" data-i="${i}">
            <div class="line-title">${esc(setTitle(it))}${tag}</div>
            <div class="line-sub">主食：${esc(it.staple)}${setExtraText(it) ? '<br><b>' + esc(setExtraText(it)) + '</b>' : ''}${friedLine(it)}<br>${esc(optionsText(it))} <span class="hint">✎ 修改</span></div>
          </div>
          <div class="line-right">${price}<div class="qty">${taButton(it, i)}${del}</div></div>
        </div>`;
      }
      return `<div class="line">
        <div class="line-main">
          <div class="line-title">${esc(it.name)}${it.fried === true ? '<span class="tag fried">炸料</span>' : ''}${tag}</div>
          <div class="line-sub">${it.price ? 'RM' + it.price.toFixed(2) + ' 一份' : '不加钱'}</div>
          ${taButton(it, i)}
        </div>
        <div class="line-right">${price}
          <div class="qty">
            <button data-act="minus" data-i="${i}">−</button>
            <span>${it.qty}</span>
            <button data-act="plus" data-i="${i}">+</button>
          </div>
        </div>
      </div>`;
    }).join('');
  }

  // 打包盒和总数
  document.getElementById('boxCount').textContent = order.boxes;
  document.getElementById('boxMinus').disabled = order.boxes === 0;
  const { sub, total } = orderUnits(order);
  const diff = total - sub;
  document.getElementById('subtotal').textContent = rm(sub);
  document.getElementById('rounding').textContent = (diff < 0 ? '−' : diff > 0 ? '+' : '') + rm(Math.abs(diff));
  document.getElementById('total').textContent = rm(total);

  // 上面的单号、下面的按钮
  const isOpen = !!order.id;
  document.getElementById('orderTitle').textContent = isOpen ? `单号 ${pad3(order.no)}（${order.status === 'paid' ? '已付款' : '挂单中'}）` : '新单';
  const labelBtn = $('labelBtn');
  labelBtn.textContent = order.label || (needsLabel() ? '⚠ 堂食要写桌号 / Buzzer' : '＋ 桌号 / Buzzer');
  labelBtn.className = 'label-btn' + (order.label ? ' filled' : needsLabel() ? ' need' : '');
  const allTa = $('allTaBtn');
  allTa.textContent = order.allTakeaway ? '✓ 全部打包' : '全部打包';
  allTa.classList.toggle('on', !!order.allTakeaway);
  const clearBtn = document.getElementById('clearBtn');
  clearBtn.textContent = isOpen ? '关闭' : '清空';
  clearBtn.disabled = !isOpen && !order.items.length && !order.boxes && !order.note && !order.label;
  const empty = !order.items.length;
  document.getElementById('holdBtn').textContent = isOpen ? '保存挂单' : '挂单';
  document.getElementById('holdBtn').disabled = empty;
  document.getElementById('payBtn').textContent = '结账 ' + rm(total);
  document.getElementById('payBtn').disabled = empty;
  document.getElementById('note').value = order.note;
  saveDraft();
}

// ---------- 草稿：还没挂单/结账的单，每改一样就存在平板里 ----------
// Chrome 被 Android 关掉、平板没电、误按返回，重开 App 时会自动恢复。
const DRAFT_KEY = 'malalou-draft';
let draftReady = false;   // 开 App 时先恢复草稿，才开始存（免得空的新单把草稿盖掉）
function saveDraft() {
  if (!draftReady) return;
  try {
    const keep = order.status === 'new' ? !!(order.items.length || order.boxes || order.note || order.label)
      : order.status === 'open' && isDirty();
    // draftId 跟着这张单存进去，重开时用来认出“这张其实已经存好了”
    if (keep && !order.draftId) order.draftId = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    if (keep) localStorage.setItem(DRAFT_KEY, JSON.stringify({ order, at: new Date().toISOString() }));
    else localStorage.removeItem(DRAFT_KEY);
  } catch (e) { /* 存不了也不要影响点单 */ }
}
async function restoreDraft() {
  try {
    const d = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null');
    if (!d || !d.order) return;
    const o = d.order;
    if (o.id) {
      // 挂单改到一半：挂单还在的话，接着改（还没保存的东西还在）
      const saved = await DB.get(o.id);
      if (!saved || saved.status !== 'open') return;
      if ((saved.rev || 0) !== (o.rev || 0)) return;   // 草稿之后这张单已经保存过了，草稿是旧的
      order = saved; takeSnapshot();    // “原来的样子”用存好的挂单，这样画面会知道有改过
      order = o;
      toast(`单号 ${pad3(o.no)} 刚才改到一半，已经恢复（记得按“保存挂单”）`);
    } else {
      // 收钱/挂单的那一刻刚好被关掉：单其实已经存好了，就不要再恢复（免得重复收钱）
      const days = [...new Set([dateStr(new Date(d.at)), todayStr()])];
      for (const day of days) if ((await DB.byDate(day)).some((x) => x.draftId && x.draftId === o.draftId)) return;
      order = o;
      toast('上次还没完成的新单，已经恢复');
    }
  } catch (e) { /* 草稿坏了就不要 */ }
}

linesEl.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const i = Number(b.dataset.i);
  const it = order.items[i];
  switch (b.dataset.act) {
    case 'del':   order.items.splice(i, 1); break;
    case 'ta':
      it.takeaway = !it.takeaway;
      if (!it.takeaway) order.allTakeaway = false;   // 有一样改回堂食，就不算“全部打包”了
      break;
    case 'plus':
      if (it.round === undefined && isOut(SIMPLE_CAT[it.type], it.name)) { toast(it.name + ' 已经卖完了'); return; }
      if (it.round === undefined) it.qty += 1;
      else if (isOut(SIMPLE_CAT[it.type], it.name)) { toast(it.name + ' 已经卖完了'); return; }
      else addSimple(it.type, it.name, it.price, it.takeaway, it.fried === true);   // 已送厨房的，另外开一行新加
      break;
    case 'minus': it.qty -= 1; if (it.qty <= 0) order.items.splice(i, 1); break;
    case 'edit':
      if (it.type === 'set' && !setOf(it)) { toast('这个套餐已经不在菜单里，不能修改；要改的话请删掉再点'); return; }
      openWizard(it.type, JSON.parse(JSON.stringify(it)), i); return;
  }
  renderCart();
});

function renderBoxPrice() { document.getElementById('boxPrice').textContent = boxPriceOf(order).toFixed(2); }
renderBoxPrice();
document.getElementById('boxPlus').addEventListener('click', () => { order.boxes += 1; renderCart(); });
document.getElementById('boxMinus').addEventListener('click', () => { if (order.boxes > 0) order.boxes -= 1; renderCart(); });
document.getElementById('note').addEventListener('input', (e) => { order.note = e.target.value; saveDraft(); });
document.getElementById('clearBtn').addEventListener('click', () => {
  if (order.id) {
    // 关闭挂单（挂单本身还在，只是不在画面上）
    if (isDirty() && !confirm('刚才改的东西还没保存，确定不要了吗？\n（要保存请按“保存挂单”）')) return;
  } else if (!confirm('确定要清空本单吗？')) return;
  startNewOrder();
});

function startNewOrder() {
  order = newOrder();
  takeSnapshot();
  renderCart();
}

// ---------- 弹出视窗：一步一步选 ----------
// 自选称重：底料 → 辣度（辣的才问） → 客制化和配菜 → 克数
// 套餐：    汤底 → 辣度（辣的才问） → 客制化和配菜 → 主食 → 要不要加料？
//           （没有：直接加入本单；有：称重克数 → 加主食 → 炸料或单点，不收底料）
// 不用汤底的套餐（土豆丝饭）：辣度 → 堂食/打包和主食，就结束
const overlay = document.getElementById('overlay');
let wiz = null;   // { kind, steps, step, d（正在选的资料）, editIndex, field, warn }

function stepsFor(w) {
  if (w.kind === 'set' && noSoup(setOf(w.d))) return ['spice', 'staple'];
  const base = w.d.base && findBase(w.d.base);
  const s = ['base'];
  if (base && base.辣) s.push('spice');
  s.push('custom');
  if (w.kind === 'weigh') s.push('weight', 'wstaple');
  if (w.kind === 'set') {
    s.push('staple', 'extra');
    if (!w.d.extra) return s;                 // 套餐不加料：到这里就结束
    s.push('weight', 'wstaple');
  }
  if ((w.kind === 'weigh' || w.kind === 'set') && addonList().length) s.push('fried');
  return s;                                   // 单点汤底：选完客制化和配菜就结束
}

function openWizard(kind, data, editIndex, startStep) {
  const start = { base: null, spice: null, custom: [], sides: [], vegG: 0, meatG: 0, staple: null, staples: [], fried: [],
    takeaway: !!order.allTakeaway };
  if (kind === 'weigh' || kind === 'set') Object.assign(start, { vegPrice: MENU.称重价钱.素菜, meatPrice: MENU.称重价钱.肉类 });
  const d = Object.assign(start, data || {});
  d.type = kind;
  if (kind === 'set') d.extra = setHasExtra(d);   // 修改时：本来有加料，就当作“有”
  if (d.basePrice == null && d.base && kind !== 'set') d.basePrice = (findBase(d.base) || { 价钱: 0 }).价钱;
  if (kind === 'set' && d.setPrice == null) d.setPrice = setOf(d).价钱;
  if (kind === 'set' && noSoup(setOf(d))) {
    Object.assign(d, { base: null, custom: [], sides: [] });
    // 白饭先帮员工选好，不要饭才要改
    const first = setOf(d).主食[0];
    if (!d.staple && !isOut('主食', first.名字)) Object.assign(d, { staple: first.名字, staplePlus: first.加钱 });
  }
  wiz = { kind, d, step: startStep || 0, editIndex: editIndex ?? null, field: 'vegG', warn: '' };
  overlay.classList.add('show');
  renderWizard();
}

function closeWizard() {
  wiz = null;
  overlay.classList.remove('show');
  if (typeof afterWizard === 'function') afterWizard();   // 选菜时来了新菜单，等选完才换
  document.getElementById('wizBody').innerHTML = '';
  document.getElementById('wizFoot').innerHTML = '';
}

function goNext() {
  wiz.step += 1; wiz.warn = '';
  renderWizard();
}

function draftUnits() { return itemUnits(wiz.d); }

function renderWizard() {
  const w = wiz, d = w.d;
  const steps = stepsFor(w);
  const step = steps[w.step];
  const setDef = w.kind === 'set' ? setOf(d) : null;
  const what = w.kind === 'weigh' ? '自选称重' : w.kind === 'soup' ? '单点汤底（不加食材）' : setDef.名字;
  const showBasePrice = w.kind !== 'set';   // 套餐的汤底不另外收钱
  let title = '', body = '', canNext = false, isLast = w.step === steps.length - 1;

  // 上面显示目前选了什么
  const sum = [];
  if (d.base) sum.push(baseText(d));
  else if (d.spice) sum.push(d.spice);
  if (d.base && (step === 'weight' || step === 'staple' || step === 'wstaple' || step === 'fried' || step === 'extra')) {
    if (d.custom.length) sum.push(d.custom.join('、'));
    sum.push('配菜：' + (d.sides.length ? d.sides.join('、') : '不要'));
    sum.push(d.takeaway ? '打包' : '堂食');
  }

  const takeawayPick = `<div class="section-label">堂食还是打包</div>
      <div class="pair-rows"><div class="pair">
        <button class="choice ${!d.takeaway ? 'on' : ''}" data-act="takeaway" data-v="0">堂食</button>
        <button class="choice ${d.takeaway ? 'on' : ''}" data-act="takeaway" data-v="1">🥡 打包</button>
      </div></div>`;

  if (step === 'base') {
    title = w.kind === 'weigh' ? '选底料' : '选汤底';
    const list = w.kind === 'set' ? setDef.汤底.map(findBase) : MENU.底料;
    body = '<div class="choices">' + list.filter(Boolean).map((b) => `
      <button class="choice ${d.base === b.名字 ? 'on' : ''} ${isOut('底料', b.名字) ? 'soldout' : ''}" data-act="base" data-v="${esc(b.名字)}" ${isOut('底料', b.名字) && d.base !== b.名字 ? 'disabled' : ''}>
        ${esc(b.名字)}${outTag('底料', b.名字)}
        ${showBasePrice ? `<small>RM${b.价钱.toFixed(2)}</small>` : ''}
        ${b.辣 ? '<span class="spicy">🌶 要选辣度</span>' : ''}
      </button>`).join('') + '</div>';
    canNext = !!d.base;
  }

  if (step === 'spice') {
    title = '选辣度';
    body = '<div class="choices">' + MENU.辣度.map((s) => `
      <button class="choice ${d.spice === s ? 'on' : ''}" data-act="spice" data-v="${esc(s)}">${esc(s)}</button>`).join('') + '</div>';
    canNext = !!d.spice;
  }

  if (step === 'custom') {
    title = '堂食 / 打包、客制化、配菜';
    body = takeawayPick
      + '<div class="section-label">客制化（免费，每一组选一个，再按一次取消）</div><div class="pair-rows">'
      + MENU.客制化.map((pair) => '<div class="pair">' + pair.map((c) => `
          <button class="choice ${d.custom.includes(c) ? 'on' : ''}" data-act="custom" data-v="${esc(c)}">${esc(c)}</button>`).join('') + '</div>').join('')
      + '</div><div class="section-label">配菜（免费，可以选几样）</div><div class="choices">'
      + MENU.配菜.map((s) => `
          <button class="choice ${d.sides.includes(s) ? 'on' : ''} ${isOut('配菜', s) ? 'soldout' : ''}" data-act="side" data-v="${esc(s)}" ${isOut('配菜', s) && !d.sides.includes(s) ? 'disabled' : ''}>${esc(s)}${outTag('配菜', s)}</button>`).join('')
      + '</div>';
    canNext = true;
  }

  if (step === 'extra') {
    title = '要不要加料？';
    if (d.staple) sum.push('主食：' + d.staple);
    const setOnly = { ...d, vegG: 0, meatG: 0, staples: [], fried: [] };
    body = `<div class="section-label">加称重自选料、加主食、炸料或单点，都算在这一份套餐里（不收底料）。</div>
      <div class="extra-pick">
        <button class="choice extra-no" data-act="extra-no">没有<small>直接加入本单　${rm(itemUnits(setOnly))}</small></button>
        <button class="choice extra-yes ${d.extra ? 'on' : ''}" data-act="extra-yes">有，要加料<small>称重 → 主食 → 炸料或单点</small></button>
      </div>`;
    canNext = true;
  }

  if (step === 'weight') {
    const isSet = w.kind === 'set';
    title = isSet ? '加称重自选料（不收底料，没有就填 0）' : '输入克数';
    const vegU = weighUnits(d.vegG, d.vegPrice);
    const meatU = weighUnits(d.meatG, d.meatPrice);
    const baseU = isSet ? 0 : toUnits(d.basePrice);
    if (isSet && d.staple) sum.push('主食：' + d.staple);
    const field = (key, label, price, u) => `
      <button class="w-field ${w.field === key ? 'on' : ''}" data-act="field" data-v="${key}">
        <div class="w-label">${label}（RM${price.toFixed(2)}/100g）</div>
        <div class="w-value">${d[key]}<span class="unit"> 克</span></div>
        <div class="w-money">${rm(u)}</div>
      </button>`;
    body = `<div class="weigh-wrap">
      <div>
        ${field('vegG', '素菜', d.vegPrice, vegU)}
        ${field('meatG', '肉类', d.meatPrice, meatU)}
        <div class="w-summary">${isSet
          ? `称重：${rm(vegU + meatU)}（不收底料）<br>这一份套餐目前合计：<b>${rm(itemUnits(d))}</b>`
          : `底料 ${esc(d.base)}：${rm(baseU)}<br>这一份合计：<b>${rm(vegU + meatU + baseU)}</b>`}</div>
        <div class="warn">${esc(w.warn)}</div>
      </div>
      <div class="keypad">
        ${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<button class="key" data-act="key" data-v="${n}">${n}</button>`).join('')}
        <button class="key fn" data-act="key" data-v="clear">清除</button>
        <button class="key" data-act="key" data-v="0">0</button>
        <button class="key fn" data-act="key" data-v="back">⌫ 退格</button>
      </div>
    </div>`;
    canNext = isSet || d.vegG > 0 || d.meatG > 0;   // 套餐可以不加称重（只加主食或炸料）
  }

  if (step === 'wstaple') {
    title = w.kind === 'set' ? '要不要再加主食？' : '要不要加主食？';
    if (w.kind === 'set') {
      if (d.staple) sum.push('主食：' + d.staple);
      if (d.vegG || d.meatG) sum.push('加称重：' + gramsText(d));
    }
    const qtyOf = (name) => (d.staples.find((s) => s.name === name) || { qty: 0 }).qty;
    body = `<div class="section-label">按一下加一份，可以选几样；按红色 − 减一份。不要就直接按“${isLast ? '加入本单' : '下一步'}”。</div><div class="choices">` + MENU.主食.map((m) => {
      const q = qtyOf(m.名字);
      return `<div class="staple-cell">
        <button class="choice ${q ? 'on' : ''} ${isOut('主食', m.名字) ? 'soldout' : ''}" data-act="wstaple-add" data-v="${esc(m.名字)}" ${isOut('主食', m.名字) ? 'disabled' : ''}>
          ${esc(m.名字)}${q ? ' ×' + q : ''}${outTag('主食', m.名字)}<small>RM${m.价钱.toFixed(2)}</small>
        </button>
        ${q ? `<button class="staple-minus" data-act="wstaple-minus" data-v="${esc(m.名字)}">−</button>` : ''}
      </div>`;
    }).join('') + '</div>';
    const su = staplesUnits(d);
    if (su) sum.push('主食：' + staplesText(d) + '（' + rm(su) + '）');
    canNext = true;
  }

  if (step === 'fried') {
    title = '有没有炸料或单点？';
    const qtyOf = (name) => (d.fried.find((f) => f.name === name) || { qty: 0 }).qty;
    const cell = (m) => {
      const q = qtyOf(m.名字);
      return `<div class="staple-cell">
        <button class="choice ${q ? 'on' : ''} ${isOut('单点', m.名字) ? 'soldout' : ''}" data-act="fried-add" data-v="${esc(m.名字)}" ${isOut('单点', m.名字) ? 'disabled' : ''}>
          ${esc(m.名字)}${q ? ' ×' + q : ''}${outTag('单点', m.名字)}<small>${m.价钱 ? 'RM' + m.价钱.toFixed(2) : '不加钱'}</small>
        </button>
        ${q ? `<button class="staple-minus" data-act="fried-minus" data-v="${esc(m.名字)}">−</button>` : ''}
      </div>`;
    };
    const others = MENU.单点.filter((x) => !x.炸料);
    body = '<div class="section-label">按一下加一个，可以选几样；按红色 − 减一个。都没有就直接按“加入本单”。</div>'
      + (friedList().length ? '<div class="section-label">炸料</div><div class="choices">' + friedList().map(cell).join('') + '</div>' : '')
      + (others.length ? '<div class="section-label" style="margin-top:14px">单点</div><div class="choices">' + others.map(cell).join('') + '</div>' : '');
    if (w.kind === 'weigh' && d.staples.length) sum.push('主食：' + staplesText(d));
    if (w.kind === 'set' && d.staple) sum.push('主食：' + d.staple);
    if (w.kind === 'set' && setExtraText(d)) sum.push(setExtraText(d));
    if (d.fried.length) sum.push(addonLabel(d) + '：' + friedText(d) + (friedUnits(d) ? '（' + rm(friedUnits(d)) + '）' : ''));
    canNext = true;
  }

  if (step === 'staple') {
    const plain = noSoup(setDef);   // 不用汤底的套餐没有“客制化”那一步，堂食/打包在这里选
    title = plain ? '堂食 / 打包、主食' : '选主食（选一样）';
    body = (plain ? takeawayPick + '<div class="section-label">主食（选一样）</div>' : '') + '<div class="choices">' + setDef.主食.map((s) => `
      <button class="choice ${d.staple === s.名字 ? 'on' : ''} ${isOut('主食', s.名字) ? 'soldout' : ''}" data-act="staple" data-v="${esc(s.名字)}" ${isOut('主食', s.名字) && d.staple !== s.名字 ? 'disabled' : ''}>
        ${esc(s.名字)}${outTag('主食', s.名字)}<small>${s.加钱 ? '+RM' + s.加钱.toFixed(2) : s.名字 === '不要主食' ? '&nbsp;' : '免费'}</small>
      </button>`).join('') + '</div>';
    canNext = !!d.staple;
    if (d.staple) sum.push('主食：' + d.staple);
  }

  document.getElementById('wizStep').textContent =
    `${what}${w.editIndex !== null ? '（修改）' : ''} · 第 ${w.step + 1} / ${steps.length} 步`;
  document.getElementById('wizTitle').textContent = title;
  document.getElementById('wizSum').textContent = sum.join(' ｜ ');
  document.getElementById('wizBody').innerHTML = body;

  let foot = '<button class="foot-btn" data-act="cancel">取消</button><div class="spacer"></div>';
  if (w.step > 0) foot += '<button class="foot-btn" data-act="back">‹ 上一步</button>';
  if (isLast) {
    const label = w.editIndex !== null ? '保存修改' : '加入本单';
    foot += `<button class="foot-btn primary" data-act="finish" ${canNext ? '' : 'disabled'}>${label}${canNext ? '　' + rm(draftUnits()) : ''}</button>`;
  } else {
    foot += `<button class="foot-btn primary" data-act="next" ${canNext ? '' : 'disabled'}>下一步 ›</button>`;
  }
  document.getElementById('wizFoot').innerHTML = foot;
}

overlay.addEventListener('click', (e) => {
  if (!wiz) return;
  const b = e.target.closest('[data-act]');
  if (!b || b.disabled) return;
  const d = wiz.d, v = b.dataset.v;

  switch (b.dataset.act) {
    case 'cancel': closeWizard(); return;
    case 'back':   wiz.step -= 1; wiz.warn = ''; break;
    case 'next':   goNext(); return;

    case 'base':
      d.base = v;
      d.basePrice = findBase(v).价钱;
      if (!findBase(v).辣) d.spice = null;   // 换成不辣的底料，就不要辣度
      goNext(); return;                        // 选了马上到下一步
    case 'spice':
      d.spice = v; goNext(); return;

    case 'custom': {
      const pair = MENU.客制化.find((p) => p.includes(v));
      const had = d.custom.includes(v);
      d.custom = d.custom.filter((c) => !pair.includes(c));   // 同一组只留一个
      if (!had) d.custom.push(v);
      // 按菜单的顺序排好
      const customOrder = MENU.客制化.flat();
      d.custom.sort((a, c) => customOrder.indexOf(a) - customOrder.indexOf(c));
      break;
    }
    case 'takeaway':
      d.takeaway = v === '1';
      break;
    case 'side':
      d.sides = d.sides.includes(v) ? d.sides.filter((s) => s !== v) : [...d.sides, v];
      d.sides.sort((a, c) => MENU.配菜.indexOf(a) - MENU.配菜.indexOf(c));
      break;

    case 'field': wiz.field = v; break;
    case 'key': {
      let n = String(d[wiz.field]);
      if (v === 'clear') n = '0';
      else if (v === 'back') n = n.slice(0, -1) || '0';
      else if (n.length >= 5) { wiz.warn = '克数太大了，请检查'; break; }
      else n = n === '0' ? v : n + v;
      d[wiz.field] = Number(n);
      wiz.warn = '';
      break;
    }

    case 'staple': {
      d.staple = v;
      const st = setOf(d).主食.find((x) => x.名字 === v);
      d.staplePlus = st ? st.加钱 : 0;
      break;
    }
    case 'wstaple-add': {
      const m = MENU.主食.find((x) => x.名字 === v);
      const s = d.staples.find((x) => x.name === v);
      if (s) s.qty += 1;
      else d.staples.push({ name: m.名字, price: m.价钱, qty: 1 });
      d.staples.sort((a, c) => MENU.主食.findIndex((x) => x.名字 === a.name) - MENU.主食.findIndex((x) => x.名字 === c.name));
      break;
    }
    case 'fried-add': {
      const m = MENU.单点.find((x) => x.名字 === v);
      const f = d.fried.find((x) => x.name === v);
      if (f) f.qty += 1;
      else d.fried.push({ name: m.名字, price: m.价钱, qty: 1, fried: !!m.炸料 });
      const order1 = addonList().map((x) => x.名字);
      d.fried.sort((a, c) => order1.indexOf(a.name) - order1.indexOf(c.name));
      break;
    }
    case 'fried-minus': {
      const f = d.fried.find((x) => x.name === v);
      if (f) f.qty -= 1;
      d.fried = d.fried.filter((x) => x.qty > 0);
      break;
    }
    case 'wstaple-minus': {
      const s = d.staples.find((x) => x.name === v);
      if (s) s.qty -= 1;
      d.staples = d.staples.filter((x) => x.qty > 0);
      break;
    }

    case 'extra-no':                  // 套餐不加料：清掉加料，马上加入本单
      Object.assign(d, { extra: false, vegG: 0, meatG: 0, staples: [], fried: [] });
      finishWizard(); return;
    case 'extra-yes':
      d.extra = true; goNext(); return;

    case 'finish': finishWizard(); return;
  }
  renderWizard();
});

// 选好了：加入本单（或保存修改）
function finishWizard() {
  const item = { ...wiz.d };
  if (!item.spice) delete item.spice;
  if (!item.fried || !item.fried.length) delete item.fried;
  delete item.extra;
  if (wiz.editIndex !== null) order.items[wiz.editIndex] = item;
  else order.items.push(item);
  closeWizard();
  renderCart();
}

// =============================================
//  第 2 步：挂单、结账、老板密码
// =============================================
const $ = (id) => document.getElementById(id);
let busy = false;   // 正在存档时，不要让人连按两次

// 平板上的日期（本地时间），例如 2026-12-20
function dateStr(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const todayStr = () => dateStr(new Date());
const sen = (u) => u / 10;                                  // 存档的钱一律用“仙”
const rmSen = (s) => 'RM' + (s / 100).toFixed(2);
const parseRM = (s) => Math.round(parseFloat(s || '0') * 100);   // 输入的 RM → 仙
// 时间写成 18:05（自己拼，不用 toLocaleTimeString：那个每次都很慢，几千张单时会卡）
const hm = (d) => String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
const hhmm = (iso) => hm(new Date(iso));
function timeText(iso) {
  const d = new Date(iso);
  const t = hm(d);
  return dateStr(d) === todayStr() ? t : `${dateStr(d).slice(5)} ${t}`;   // 不是今天的，前面加日期
}

function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove('show'), 2500);
}

// ---------- 把本单存进平板 ----------
async function saveOrder(status, payInfo) {
  const o = order;
  const now = new Date().toISOString();
  if (!o.id) {                                   // 第一次存：拿单号
    o.date = todayStr();
    o.no = await DB.nextNo(o.date);
    o.id = `${o.date}-${pad3(o.no)}`;
    o.createdAt = now;
  }
  const fresh = o.items.filter((it) => it.round === undefined);
  if (fresh.length) {                            // 这次新加的东西
    fresh.forEach((it) => { it.round = o.rounds; });
    o.rounds += 1;
  }
  if (o.boxPrice == null) o.boxPrice = MENU.打包盒价钱;
  o.items.forEach((it) => { it.amount = sen(itemUnits(it)); });   // 每样东西当时的价钱
  const { sub, total } = orderUnits(o);
  o.status = status;
  o.updatedAt = now;
  o.subtotal = sen(sub);      // 取整前
  o.total = sen(total);       // 取整后（原价）
  if (payInfo) Object.assign(o, payInfo, { paidAt: now });
  const copy = JSON.parse(JSON.stringify(o));
  await DB.put(copy);
  o.rev = copy.rev;            // 跟存好的版本号一样（下次再存才会是新的版本号）
  return o;
}

async function refreshPending() {
  const list = await DB.byStatus('open');
  $('pendingCount').textContent = list.length;
  return list;
}

// ---------- 通用的视窗 ----------
const dlgEl = $('dlg'), dlgBox = $('dlgBox');
let dlg = null;   // { render, click, after, narrow }
function openDlg(d) {
  dlg = d;
  dlgBox.className = 'modal' + (d.narrow ? ' narrow' : '') + (d.wide ? ' wide' : '');
  dlgEl.classList.add('show');
  renderDlg();
}
function renderDlg() { dlgBox.innerHTML = dlg.render(); if (dlg.after) dlg.after(); }
function closeDlg() { dlg = null; dlgEl.classList.remove('show'); dlgBox.innerHTML = ''; }
dlgEl.addEventListener('click', (e) => {
  if (!dlg) return;
  const b = e.target.closest('[data-act]');
  if (!b || b.disabled) return;
  dlg.click(b.dataset.act, b.dataset.v);
});

// ---------- 老板密码 ----------
// 密码存在平板里（不写在程序里，因为程序会放上网公开）。第一次要用时先设定。
const PIN_KEY = 'malalou-pin';
const getPin = () => localStorage.getItem(PIN_KEY);
let pinState = null;   // { mode: check / new1 / new2, entered, first, resolve }
$('pinPad').innerHTML = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<button class="key" data-pin="${n}">${n}</button>`).join('')
  + '<button class="key fn" data-pin="clear">清除</button><button class="key" data-pin="0">0</button><button class="key fn" data-pin="back">⌫ 退格</button>';

// 问老板密码，对了得到 true。还没设定过的话，先设定（设定好也算对）。
function askPin(reason) {
  if (!getPin()) return setNewPin('第一次使用：请设定老板密码', reason);
  return pinFlow('check', '请输入老板密码', reason);
}
// 设定新密码（输入两次）
function setNewPin(title, reason) {
  return pinFlow('new1', title, (reason ? reason + '　｜　' : '') + '请输入 4 位数字');
}
function pinFlow(mode, title, reason) {
  return new Promise((resolve) => {
    pinState = { mode, entered: '', first: '', resolve, title, reason };
    $('pinTitle').textContent = title;
    $('pinReason').textContent = reason || '';
    $('pinWarn').textContent = '';
    renderPin();
    $('pin').classList.add('show');
  });
}
const pinLen = () => (pinState.mode === 'check' ? getPin().length : 4);
function renderPin() {
  $('pinDots').innerHTML = Array.from({ length: pinLen() }, (_, i) => `<span class="${i < pinState.entered.length ? 'on' : ''}"></span>`).join('');
}
function endPin(ok) {
  $('pin').classList.remove('show');
  const r = pinState.resolve;
  pinState = null;
  r(ok);
}
$('pin').addEventListener('click', (e) => {
  const b = e.target.closest('[data-pin]');
  if (!b || !pinState) return;
  const v = b.dataset.pin;
  if (v === 'cancel') { endPin(false); return; }
  if (v === 'clear') pinState.entered = '';
  else if (v === 'back') pinState.entered = pinState.entered.slice(0, -1);
  else pinState.entered += v;
  $('pinWarn').textContent = '';
  if (pinState.entered.length >= pinLen()) {
    const p = pinState.entered;
    pinState.entered = '';
    if (pinState.mode === 'check') {
      if (p === getPin()) { endPin(true); return; }
      $('pinWarn').textContent = '密码不对，请再输入一次';
    } else if (pinState.mode === 'new1') {
      pinState.first = p;
      pinState.mode = 'new2';
      $('pinTitle').textContent = '请再输入一次新密码';
    } else {
      if (p === pinState.first) {
        localStorage.setItem(PIN_KEY, p);
        endPin(true);
        toast('老板密码设定好了，请记住它');
        return;
      }
      pinState.mode = 'new1';
      pinState.first = '';
      $('pinTitle').textContent = pinState.title;
      $('pinWarn').textContent = '两次不一样，请重新设定';
    }
  }
  renderPin();
});

// ---------- 桌号 / Buzzer ----------
// 座位：1–50、A1–A20、B1–B20；Buzzer 写成“Buzzer 3”；也可以写客人名字。
// then：写好以后要接着做的事（例如挂单、结账）
function openLabelDlg(then) {
  const keys = [
    ['A', 'A', 'pre'], ['B', 'B', 'pre'], ['Buzzer ', 'Buzzer', 'pre wide'],
    ['1'], ['2'], ['3'], ['back', '⌫', 'fn'],
    ['4'], ['5'], ['6'], ['clear', '清除', 'fn'],
    ['7'], ['8'], ['9'], ['0'],
  ];
  // 整理一下：a5 → A5，buzzer3 → Buzzer 3
  const tidy = (s) => {
    s = s.trim().replace(/\s+/g, ' ');
    if (/^[ab]\d+$/i.test(s)) return s.toUpperCase();
    const m = s.match(/^buzzer\s*(\d+)$/i);
    if (m) return 'Buzzer ' + m[1];
    return s;
  };
  const save = () => {
    const v = tidy($('labelInput').value);
    if (!v) { $('labelWarn').textContent = '还没写'; return; }
    order.label = v;
    closeDlg();
    renderCart();
    if (then) then();
  };
  openDlg({
    narrow: true,
    render: () => `
      <div class="modal-head">
        <div class="modal-title">桌号 / Buzzer</div>
        <div class="modal-sum">${hasDineIn() ? '有堂食，一定要写' : '可以不写'}　｜　座位 1–50、A1–A20、B1–B20</div>
      </div>
      <div class="modal-body">
        <input class="text-input label-input" id="labelInput" maxlength="20" value="${esc(order.label)}" placeholder="例如：12、A5、B3、Buzzer 7">
        <div class="warn" id="labelWarn"></div>
        <div class="label-keys">
          ${keys.map(([v, label, cls]) => `<button class="key ${cls || ''}" data-act="lkey" data-v="${esc(v)}">${esc(label || v)}</button>`).join('')}
        </div>
      </div>
      <div class="modal-foot">
        <button class="foot-btn" data-act="cancel">取消</button>
        ${order.label ? '<button class="foot-btn" data-act="clear">不写</button>' : ''}
        <div class="spacer"></div>
        <button class="foot-btn primary" data-act="ok">确定</button>
      </div>`,
    after: () => $('labelInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); }),
    click: (act, v) => {
      const input = $('labelInput');
      if (act === 'cancel') closeDlg();
      if (act === 'ok') save();
      if (act === 'clear') { order.label = ''; closeDlg(); renderCart(); }
      if (act === 'lkey') {
        if (v === 'back') input.value = input.value.slice(0, -1);
        else if (v === 'clear') input.value = '';
        else if (v === 'A' || v === 'B' || v === 'Buzzer ') input.value = v;   // A、B、Buzzer 一定在最前面，重新开始写
        else input.value += v;
        $('labelWarn').textContent = '';
      }
    },
  });
}

$('labelBtn').addEventListener('click', () => openLabelDlg());

// ---------- 自定义价格：菜单没有的东西，员工自己写名字（可以不写）和价钱 ----------
function openCustomDlg() {
  let s = '';
  const k = (v, label, cls = '') => `<button class="key ${cls}" data-act="key" data-v="${v}">${label ?? v}</button>`;
  const save = () => {
    if (!(parseRM(s) > 0)) { $('customWarn').textContent = '还没写价钱'; return; }
    const name = $('customName').value.trim().replace(/\s+/g, ' ') || '自定义';
    closeDlg();
    addSimple('custom', name, parseRM(s) / 100, order.allTakeaway);
    renderCart();
  };
  openDlg({
    narrow: true,
    render: () => `
      <div class="modal-head"><div class="modal-title">自定义价格</div><div class="modal-sum">名字会印在厨房单上，可以不写</div></div>
      <div class="modal-body">
        <input class="text-input label-input" id="customName" maxlength="20" placeholder="名字，例如：加汤">
        <div class="amt-show" id="customAmt" style="margin-top:12px">RM0</div>
        <div class="warn" id="customWarn"></div>
        <div class="keypad pay-keys" style="grid-template-columns:repeat(4,1fr)">
          ${k(1)}${k(2)}${k(3)}${k('back', '⌫', 'fn')}
          ${k(4)}${k(5)}${k(6)}${k('clear', '清除', 'fn')}
          ${k(7)}${k(8)}${k(9)}${k('.')}
          <button class="key" data-act="key" data-v="0" style="grid-column: span 4">0</button>
        </div>
      </div>
      <div class="modal-foot">
        <button class="foot-btn" data-act="cancel">取消</button>
        <div class="spacer"></div>
        <button class="foot-btn primary" data-act="ok">加入本单</button>
      </div>`,
    click: (act, v) => {
      if (act === 'cancel') closeDlg();
      if (act === 'ok') save();
      if (act === 'key') {
        if (v === 'back') s = s.slice(0, -1);
        else if (v === 'clear') s = '';
        else {
          const next = v === '.' && !s ? '0.' : s === '0' && v !== '.' ? v : s + v;
          if (/^\d{1,4}(\.\d{0,2})?$/.test(next)) s = next;   // 最多 RM9999.99
        }
        $('customAmt').textContent = 'RM' + (s || '0');   // 只改这里，名字不会不见
        $('customWarn').textContent = '';
      }
    },
  });
}

$('allTaBtn').addEventListener('click', () => {
  order.allTakeaway = !order.allTakeaway;
  order.items.forEach((it) => { it.takeaway = order.allTakeaway; });
  renderCart();
});

// ---------- 挂单 ----------
$('holdBtn').addEventListener('click', () => {
  if (needsLabel()) openLabelDlg(doHold);   // 堂食没写桌号，先写
  else doHold();
});

// 还没送去厨房的东西（存档以前先拿，存好以后才印厨房单）
const freshItems = () => order.items.filter((it) => it.round === undefined);

async function doHold() {
  if (busy) return;
  busy = true;
  try {
    const fresh = freshItems();
    const o = await saveOrder('open');
    toast(`已挂单：单号 ${pad3(o.no)}${o.label ? ' · ' + o.label : ''}`);
    startNewOrder();
    refreshPending();
    Print.auto(o, fresh);
  } catch (err) {
    alert('存档失败，请再试一次。\n' + err);
  } finally {
    busy = false;
  }
}

// ---------- 挂单列表 ----------
$('pendingBtn').addEventListener('click', openPendingList);

async function openPendingList() {
  const list = (await refreshPending()).sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
  openDlg({
    render: () => `
      <div class="modal-head">
        <div class="modal-title">挂单中（还没付钱）</div>
        <div class="modal-sum">按“打开”可以加菜、删菜、结账</div>
      </div>
      <div class="modal-body">
        ${list.length ? list.map((o) => `
          <div class="p-row">
            <div class="p-no">${pad3(o.no)}</div>
            <div class="p-info">
              <div class="p-label">${o.label ? esc(o.label) : '<span style="color:#a3968e">（没写桌号）</span>'}</div>
              <div class="p-meta">${timeText(o.createdAt)} 挂单 · ${o.items.length} 样</div>
            </div>
            <div class="p-total">${rmSen(o.total * 1)}</div>
            <button class="p-btn" data-act="cancel-order" data-v="${o.id}">取消订单</button>
            <button class="p-btn open" data-act="open" data-v="${o.id}">打开</button>
          </div>`).join('') : '<div class="empty">现在没有挂单</div>'}
      </div>
      <div class="modal-foot"><div class="spacer"></div><button class="foot-btn" data-act="close">关闭</button></div>`,
    click: (act, id) => {
      if (act === 'close') closeDlg();
      if (act === 'open') openPending(id);
      if (act === 'cancel-order') cancelOrder(id);
    },
  });
}

// 离开现在这张单之前，问一下会不会丢掉东西
function okToLeave() {
  if (!order.id && (order.items.length || order.boxes)) {
    return confirm('现在这张新单还没挂单、也还没结账。\n打开别的单，这张就不见了，确定吗？');
  }
  if (order.id && isDirty()) {
    return confirm('单号 ' + pad3(order.no) + ' 刚才改的东西还没保存，确定不要了吗？');
  }
  return true;
}

async function openPending(id) {
  if (order.id === id) { closeDlg(); return; }
  if (!okToLeave()) return;
  const o = await DB.get(id);
  if (!o || o.status !== 'open') { alert('这张单已经不在挂单里了。'); openPendingList(); return; }
  order = o;
  takeSnapshot();
  closeDlg();
  renderCart();
}

// 选取消的原因（一定要选）。按“返回”就回到原来的视窗，得到 null。
const CANCEL_REASONS = ['客人不要了', '点错了', '其他'];
function askReason(title, sub) {
  return new Promise((resolve) => {
    const prev = dlg;
    let reason = null, other = '';
    const reasonOk = () => !!reason && (reason !== '其他' || !!other.trim());
    openDlg({
      wide: prev && prev.wide,
      render: () => `
        <div class="modal-head">
          <div class="modal-title">${esc(title)}</div>
          <div class="modal-sum">${esc(sub)}</div>
        </div>
        <div class="modal-body">
          <div class="section-label">为什么要取消？（一定要选）</div>
          <div class="reason-grid">
            ${CANCEL_REASONS.map((r) => `<button class="choice ${reason === r ? 'on' : ''}" data-act="reason" data-v="${r}">${r}</button>`).join('')}
          </div>
          ${reason === '其他' ? `<input class="text-input" id="otherInput" maxlength="40" placeholder="写一下原因（必须要写）" value="${esc(other)}">` : ''}
          <div class="help">按“确定取消”以后，要输入老板密码。取消后记录还会留着。</div>
        </div>
        <div class="modal-foot">
          <button class="foot-btn" data-act="back">‹ 返回</button><div class="spacer"></div>
          <button class="foot-btn danger" data-act="ok" ${reasonOk() ? '' : 'disabled'}>确定取消</button>
        </div>`,
      after: () => {
        const i = document.getElementById('otherInput');
        if (i) i.addEventListener('input', () => {
          other = i.value;
          document.querySelector('#dlgBox [data-act=ok]').disabled = !reasonOk();
        });
      },
      click: (act, v) => {
        if (act === 'back') { if (prev) openDlg(prev); else closeDlg(); resolve(null); }
        if (act === 'reason') { reason = v; renderDlg(); }
        if (act === 'ok' && reasonOk()) resolve(reason === '其他' ? '其他：' + other.trim() : reason);
      },
    });
  });
}

// 取消订单（挂单中或已付款都可以）：要选原因、要老板密码，记录留着
// after：取消好以后要做的事（例如重新显示列表）
async function cancelOrder(id, after) {
  const o = await DB.get(id);
  if (!o || o.status === 'cancelled') return;
  const prev = dlg;
  const paid = o.status === 'paid';
  const name = `单号 ${pad3(o.no)}${o.label ? '（' + o.label + '）' : ''}`;
  const reason = await askReason(
    `取消${name}${paid ? '（退钱）' : ''}`,
    paid ? `要退给客人 ${rmSen(o.paid)}${o.cash ? '　现金 ' + rmSen(o.cash) : ''}${o.qr ? '　QR ' + rmSen(o.qr) : ''}`
      + (o.merged ? `　｜　这张是${mergedText(o)}，只取消这一张` : '') : '这张单还没付钱',
  );
  if (!reason) return;
  const ok = await askPin(`取消${name}${paid ? '，退 ' + rmSen(o.paid) : ''}`);
  if (!ok) { if (prev) openDlg(prev); else closeDlg(); return; }

  o.cancelledFrom = o.status;
  o.status = 'cancelled';
  o.cancelledAt = new Date().toISOString();
  o.cancelReason = reason;
  if (paid) {
    o.refund = o.paid;
    o.refundCash = o.cash || 0;
    o.refundQr = o.qr || 0;
  }
  await DB.put(o);
  if (order.id === id) startNewOrder();
  toast(`单号 ${pad3(o.no)} 已取消${paid ? '，要退 ' + rmSen(o.refund) : ''}`);
  refreshPending();
  if (prev) openDlg(prev); else closeDlg();
  if (after) await after();
  else if (prev) openPendingList();
}

// ---------- 结账 ----------
let pay = null;

$('payBtn').addEventListener('click', () => {
  if (needsLabel()) openLabelDlg(openPay);   // 堂食没写桌号，先写
  else openPay();
});

// 合并付款：pay.others 是一起付的其他挂单。每张单各自取整，再加起来。
// pay.view：'pay' 收钱画面；'pick' 选要合并的挂单
async function openPay() {
  const { total } = orderUnits(order);
  pay = { own: sen(total), due0: sen(total), discount: 0, method: 'cash', field: 'cash', cash: '', qr: '',
    others: [], openList: [], view: 'pay' };
  try { pay.openList = await openOthers(); } catch (e) { pay.openList = []; }
  openDlg({ render: renderPay, click: payClick });
}
// 其他挂单中的单（不包括现在这张），最早的在上面
async function openOthers() {
  return (await DB.byStatus('open')).filter((o) => o.id !== order.id).sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
}
// 合并的单有改变：重新算应收，去零要重新按
function payRecalc() {
  pay.due0 = pay.own + pay.others.reduce((s, o) => s + o.total, 0);
  pay.discount = 0;
}
const orderName = (o) => '单号 ' + pad3(o.no) + (o.label ? '（' + o.label + '）' : '');

function renderMergePick() {
  return `
    <div class="modal-head">
      <div class="modal-step">合并付款</div>
      <div class="modal-title">选要一起付的挂单</div>
    </div>
    <div class="modal-body">
      <div class="section-label">按一下选，再按一次取消。每张单还是保留自己的单号。</div>
      ${pay.openList.length ? pay.openList.map((o) => {
        const on = pay.others.some((x) => x.id === o.id);
        return `<button class="pick-row ${on ? 'on' : ''}" data-act="pick" data-v="${o.id}">
          <span class="ck">${on ? '☑' : '☐'}</span>
          <span class="p-no">${pad3(o.no)}</span>
          <span class="p-info"><span class="p-label">${o.label ? esc(o.label) : '<span style="color:#a3968e">（没写桌号）</span>'}</span>
            <span class="p-meta"><br>${timeText(o.createdAt)} 挂单 · ${o.items.length} 样</span></span>
          <span class="p-total">${rmSen(o.total)}</span>
        </button>`;
      }).join('') : '<div class="empty">没有其他挂单</div>'}
    </div>
    <div class="modal-foot"><div class="spacer"></div><button class="foot-btn primary" data-act="pick-done">好了 ›</button></div>`;
}

function payCalc() {
  const due = pay.due0 - pay.discount;
  const qr = pay.method === 'qr' ? due : pay.method === 'mix' ? parseRM(pay.qr) : 0;
  const cashDue = due - qr;
  const given = pay.method === 'qr' ? 0 : parseRM(pay.cash);
  const change = given - cashDue;
  let ok = false, msg = '';
  if (pay.method === 'qr') ok = true;
  else if (pay.method === 'cash') {
    ok = given >= cashDue;
    if (!ok) msg = given > 0 ? '收到的钱不够' : '输入收到多少现金';
  } else if (qr <= 0) msg = '先输入 QR 付了多少';
  else if (qr >= due) msg = 'QR 金额要比应收少（全部用 QR 请按上面的“DuitNow QR”）';
  else {
    ok = given >= cashDue;
    if (!ok) msg = given > 0 ? '收到的现金不够' : '再输入现金收到多少';
  }
  return { due, qr, cashDue, given, change, ok, msg };
}

function payKeypad() {
  const k = (v, label, cls = '') => `<button class="key ${cls}" data-act="key" data-v="${v}">${label ?? v}</button>`;
  return `<div class="keypad">
    ${k(1)}${k(2)}${k(3)}${k('back', '⌫', 'fn')}
    ${k(4)}${k(5)}${k(6)}${k('clear', '清除', 'fn')}
    ${k(7)}${k(8)}${k(9)}${k('.', '.')}
    <button class="key" data-act="key" data-v="0" style="grid-column: span 4">0</button>
  </div>`;
}

function renderPay() {
  if (pay.view === 'pick') return renderMergePick();
  const c = payCalc();
  const m = pay.method;
  const methodBtn = (v, label) => `<button class="choice ${m === v ? 'on' : ''}" data-act="method" data-v="${v}">${label}</button>`;
  const quick = `<div class="quick">
      <button data-act="exact">刚好</button>
      ${[10, 20, 50, 100].map((n) => `<button data-act="quick" data-v="${n}" ${n * 100 < c.cashDue ? 'disabled' : ''}>RM${n}</button>`).join('')}
    </div>`;
  const changeBox = `<div class="change ${c.change < 0 ? 'short' : ''}">
      ${c.given > 0 && c.change >= 0 ? `找零 <b>${rmSen(c.change)}</b>` : ''}
    </div><div class="warn">${esc(c.msg)}</div>`;

  let body = '';
  if (m === 'cash') {
    body = `<div class="pay-wrap"><div>
        ${quick}
        <div class="w-field on"><div class="w-label">收到现金</div><div class="w-value">RM${esc(pay.cash || '0')}</div></div>
        ${changeBox}
      </div>${payKeypad()}</div>`;
  } else if (m === 'qr') {
    body = `<div class="qr-box">请客人扫 DuitNow QR 付<b>${rmSen(c.due)}</b>员工看到钱进来了，再按下面的“QR 已收款”。</div>`;
  } else {
    body = `<div class="pay-wrap"><div>
        <button class="w-field ${pay.field === 'qr' ? 'on' : ''}" data-act="field" data-v="qr">
          <div class="w-label">① QR 付了多少</div><div class="w-value">RM${esc(pay.qr || '0')}</div>
        </button>
        <button class="w-field ${pay.field === 'cash' ? 'on' : ''}" data-act="field" data-v="cash">
          <div class="w-label">② 现金收到多少 ${c.qr > 0 && c.qr < c.due ? '（现金要收 ' + rmSen(c.cashDue) + '）' : ''}</div>
          <div class="w-value">RM${esc(pay.cash || '0')}</div>
        </button>
        ${pay.field === 'cash' ? quick : ''}
        ${changeBox}
      </div>${payKeypad()}</div>`;
  }

  const finishLabel = m === 'cash' ? '完成收款' : m === 'qr' ? 'QR 已收款' : 'QR 已收到，完成收款';
  const discPart = pay.discount
    ? `<div class="pay-disc">原价 ${rmSen(pay.due0)}，去零 −${rmSen(pay.discount)}</div>
       <button class="foot-btn small" data-act="undisc">取消去零</button>`
    : `<button class="foot-btn small" data-act="disc" ${pay.due0 % 100 ? '' : 'disabled'}>去零（老板）</button>`;

  const thisName = order.id ? orderName(order) : '本单（新单）';
  const mergePart = pay.others.length ? `<div class="merge-box">
      <b>合并 ${pay.others.length + 1} 张：</b>
      <span class="m-chip">${esc(thisName)} ${rmSen(pay.own)}</span>
      ${pay.others.map((o) => `<span class="m-chip">${esc(orderName(o))} ${rmSen(o.total)}
        <button class="m-del" data-act="unmerge" data-v="${o.id}">✕</button></span>`).join('')}
    </div>` : '';

  return `
    <div class="modal-head">
      <div class="modal-step">${order.id ? '单号 ' + pad3(order.no) : '新单（收款后给单号）'}${order.label ? ' · ' + esc(order.label) : ''}</div>
      <div class="modal-title">结账${pay.others.length ? '（合并付款）' : ''}</div>
    </div>
    <div class="modal-body">
      <div class="pay-top"><div class="pay-due"><small>应收 </small>${rmSen(c.due)}</div>${discPart}
        <div class="spacer" style="flex:1"></div>
        ${pay.openList.length ? `<button class="foot-btn small merge-btn" data-act="merge">＋ 合并其他挂单${pay.others.length ? '（' + pay.others.length + '）' : ''}</button>` : ''}
      </div>
      ${mergePart}
      <div class="methods">${methodBtn('cash', '现金')}${methodBtn('qr', 'DuitNow QR')}${methodBtn('mix', '现金 + QR')}</div>
      ${body}
    </div>
    <div class="modal-foot">
      <button class="foot-btn" data-act="cancel">取消</button><div class="spacer"></div>
      <button class="foot-btn green" data-act="finish" ${c.ok ? '' : 'disabled'}>${finishLabel}</button>
    </div>`;
}

function payClick(act, v) {
  const c = payCalc();
  switch (act) {
    case 'cancel': closeDlg(); return;
    case 'method': pay.method = v; pay.field = v === 'mix' ? 'qr' : 'cash'; break;
    case 'disc':
      askPin('去零：' + rmSen(pay.due0) + ' 收 ' + rmSen(pay.due0 - pay.due0 % 100)).then((ok) => {
        if (ok && dlg) { pay.discount = pay.due0 % 100; renderDlg(); }
      });
      return;
    case 'undisc': pay.discount = 0; break;
    case 'merge': pay.view = 'pick'; break;
    case 'pick': {
      const o = pay.openList.find((x) => x.id === v);
      if (!o) break;
      pay.others = pay.others.some((x) => x.id === v) ? pay.others.filter((x) => x.id !== v) : pay.others.concat([o]);
      pay.others.sort((a, b) => pay.openList.indexOf(a) - pay.openList.indexOf(b));
      payRecalc();
      break;
    }
    case 'pick-done': pay.view = 'pay'; break;
    case 'unmerge': pay.others = pay.others.filter((x) => x.id !== v); payRecalc(); break;
    case 'quick': pay.cash = v; pay.field = 'cash'; break;
    case 'exact': pay.cash = (c.cashDue / 100).toFixed(2).replace(/\.00$/, ''); pay.field = 'cash'; break;
    case 'field': pay.field = v; break;
    case 'key': {
      let s = pay[pay.field];
      if (v === 'clear') s = '';
      else if (v === 'back') s = s.slice(0, -1);
      else if (v === '.') { if (!s.includes('.')) s = (s || '0') + '.'; }
      else if (s.includes('.') && s.split('.')[1].length >= 2) { /* 最多两位小数 */ }
      else if (s.replace('.', '').length >= 6) { /* 太大了 */ }
      else s = (s === '0' ? '' : s) + v;
      pay[pay.field] = s;
      break;
    }
    case 'finish': doPay(); return;
  }
  renderDlg();
}

async function doPay() {
  const c = payCalc();
  if (!c.ok || busy) return;
  busy = true;
  try {
    if (!pay.others.length) {
      const fresh = freshItems();
      const o = await saveOrder('paid', {
        cashier: Print.cashier(),    // 收银员（印在收据上）
        payMethod: pay.method,       // cash / qr / mix
        discount: pay.discount,      // 去零多少（仙）
        paid: c.due,                 // 实收（仙）
        cash: c.cashDue,             // 现金部分（仙）
        qr: c.qr,                    // QR 部分（仙）
        cashGiven: c.given,          // 客人给的现金（仙）
        change: pay.method === 'qr' ? 0 : c.change,   // 找零（仙）
      });
      closeDlg();
      renderCart();
      showDone(o);
      refreshPending();
      Print.auto(o, fresh);
      return;
    }
    await doMergedPay(c);
  } catch (err) {
    alert('存档失败，请再试一次。\n' + err);
  } finally {
    busy = false;
  }
}

// 合并付款：每张单保留自己的单号，各记各的钱，加起来刚好等于这次收的钱。
//   去零：先算在本单，不够再算在下一张。
//   QR：先算在本单，不够再算在下一张；其余是现金。
//   客人给的现金和找零：记在第一张有收现金的单。
async function doMergedPay(c) {
  // 先看看要合并的单还在不在挂单里（可能别人刚刚取消了）
  const fresh = [];
  for (const x of pay.others) {
    const o = await DB.get(x.id);
    if (!o || o.status !== 'open') {
      alert(`${orderName(x)} 已经不在挂单里了（可能刚刚结账或取消了），请再看一次。`);
      pay.others = pay.others.filter((y) => y.id !== x.id);
      pay.openList = await openOthers();
      payRecalc();
      renderDlg();
      return;
    }
    if (o.total !== x.total) {
      alert(`${orderName(x)} 的金额刚刚改过了，请再看一次。`);
      pay.openList = await openOthers();
      pay.others = pay.others.map((y) => pay.openList.find((z) => z.id === y.id)).filter(Boolean);
      payRecalc();
      renderDlg();
      return;
    }
    fresh.push(o);
  }

  const totals = [pay.own].concat(fresh.map((o) => o.total));
  let discLeft = pay.discount, qrLeft = c.qr;
  const parts = totals.map((t) => {
    const disc = Math.min(discLeft, t); discLeft -= disc;
    const paid = t - disc;
    const qr = Math.min(qrLeft, paid); qrLeft -= qr;
    return { discount: disc, paid, qr, cash: paid - qr };
  });
  const change = pay.method === 'qr' ? 0 : c.change;
  let changeAt = parts.findIndex((p) => p.cash > 0);
  if (changeAt < 0) changeAt = 0;
  const infoOf = (p, i) => ({
    cashier: Print.cashier(),
    payMethod: p.qr === 0 ? 'cash' : p.cash === 0 ? 'qr' : 'mix',
    discount: p.discount, paid: p.paid, cash: p.cash, qr: p.qr,
    cashGiven: p.cash + (i === changeAt ? change : 0),
    change: i === changeAt ? change : 0,
  });

  // 本单先存（新单这时才拿单号）
  const newItems = freshItems();
  const main = await saveOrder('paid', infoOf(parts[0], 0));
  const now = main.paidAt;
  const group = [main].concat(fresh);
  const merged = { ids: group.map((o) => o.id), nos: group.map((o) => o.no).sort((a, b) => a - b), total: c.due, given: c.given, change };
  main.merged = merged;
  const mainCopy = JSON.parse(JSON.stringify(main));
  await DB.put(mainCopy);
  main.rev = mainCopy.rev;
  for (let i = 0; i < fresh.length; i++) {
    const o = fresh[i];
    Object.assign(o, infoOf(parts[i + 1], i + 1), { status: 'paid', paidAt: now, updatedAt: now, merged });
    await DB.put(o);
  }
  closeDlg();
  renderCart();
  showDone(main);
  refreshPending();
  Print.auto(main, newItems);   // 其他挂单早就印过了
}

// 合并付款完成
async function showMergedDone(main) {
  const m = main.merged;
  const list = [];
  for (const id of m.ids) list.push(id === main.id ? main : await DB.get(id));
  const cash = list.reduce((s, o) => s + (o.cash || 0), 0), qr = list.reduce((s, o) => s + (o.qr || 0), 0);
  const disc = list.reduce((s, o) => s + (o.discount || 0), 0);
  openDlg({
    narrow: true,
    render: () => `
      <div class="done">
        <div class="big">✓ 合并付款完成</div>
        <div class="help" style="font-size:20px;margin-bottom:10px">${list.map((o) => `单号 <b>${pad3(o.no)}</b>${o.label ? ' · ' + esc(o.label) : ''}　${rmSen(o.paid)}`).join('<br>')}</div>
        ${cash > 0 ? `<div class="chg">找零<b>${rmSen(m.change)}</b></div>` : ''}
        <div class="help">一共实收 ${rmSen(m.total)}${cash ? ' ｜ 现金 ' + rmSen(cash) : ''}${qr ? ' ｜ QR ' + rmSen(qr) : ''}${disc ? ' ｜ 去零 ' + rmSen(disc) : ''}</div>
      </div>
      <div class="modal-foot">${Print.on() ? '<button class="foot-btn" data-act="receipt">🧾 印收据</button>' : ''}<div class="spacer"></div><button class="foot-btn primary" data-act="next">下一单 ›</button></div>`,
    click: (act) => {
      if (act === 'receipt') Print.receipts(list);
      if (act === 'next') { closeDlg(); startNewOrder(); }
    },
  });
}

// 合并付款写成文字，例如“合并付款 001+003（一共 RM35.00）”
const mergedText = (o) => (o.merged ? `合并付款 ${o.merged.nos.map(pad3).join('+')}（一共 ${rmSen(o.merged.total)}）` : '');

function showDone(o) {
  if (o.merged) return showMergedDone(o);
  openDlg({
    narrow: true,
    render: () => `
      <div class="done">
        <div class="big">✓ 收款完成</div>
        <div style="display:flex;justify-content:center;gap:40px">
          <div class="chg">单号<b style="font-size:52px">${pad3(o.no)}</b></div>
          ${o.label ? `<div class="chg">桌号 / Buzzer<b style="font-size:52px;color:#b3261e">${esc(o.label)}</b></div>` : ''}
        </div>
        ${o.cash > 0 ? `<div class="chg">找零<b>${rmSen(o.change)}</b></div>` : ''}
        <div class="help">实收 ${rmSen(o.paid)}${o.cash ? ' ｜ 现金 ' + rmSen(o.cash) : ''}${o.qr ? ' ｜ QR ' + rmSen(o.qr) : ''}${o.discount ? ' ｜ 去零 ' + rmSen(o.discount) : ''}</div>
      </div>
      <div class="modal-foot">${Print.on() ? '<button class="foot-btn" data-act="receipt">🧾 印收据</button>' : ''}<div class="spacer"></div><button class="foot-btn primary" data-act="next">下一单 ›</button></div>`,
    click: (act) => {
      if (act === 'receipt') Print.receipts([o]);
      if (act === 'next') { closeDlg(); startNewOrder(); }
    },
  });
}

// =============================================
//  今日订单：看单、看详细、取消（退钱）
// =============================================
const STATUS_TEXT = { paid: '已付款', open: '挂单中', cancelled: '已取消' };
const METHOD_TEXT = { cash: '现金', qr: 'QR', mix: '现金+QR' };

// 一样东西写成文字：name 是第一行，sub 是第二行
function itemDesc(it) {
  const ta = it.takeaway ? '【打包】' : '';
  const add = it.round > 0 ? '（加菜）' : '';
  let name, sub = '';
  if (it.type === 'weigh') {
    const w = [];
    if (it.vegG) w.push(`素菜 ${it.vegG}g`);
    if (it.meatG) w.push(`肉类 ${it.meatG}g`);
    name = `自选称重 · ${baseText(it)}`;
    sub = w.join(' + ') + ' + 底料' + (it.staples && it.staples.length ? ' ｜ 主食：' + staplesText(it) : '') + (it.fried && it.fried.length ? ' ｜ ' + addonLabel(it) + '：' + friedText(it) : '') + ' ｜ ' + optionsText(it);
  } else if (it.type === 'soup') {
    name = `单点汤底 · ${baseText(it)}`;
    sub = '不加食材 ｜ ' + optionsText(it);
  } else if (it.type === 'set') {
    name = setTitle(it);
    sub = '主食：' + it.staple + (setExtraText(it) ? ' ｜ ' + setExtraText(it) : '') + (it.fried && it.fried.length ? ' ｜ ' + addonLabel(it) + '：' + friedText(it) : '') + (it.base ? ' ｜ ' + optionsText(it) : '');
  } else {
    name = `${it.fried === true ? '炸料 · ' : ''}${it.name} × ${it.qty}`;
  }
  return { name: ta + name + add, sub };
}

let ov = null;   // 今日订单视窗的资料 { date, filter, list, view, id }

async function openOrders() {
  ov = { date: new Date(), filter: 'all', list: [], view: 'list', id: null };
  await loadOrders();
  openDlg({ wide: true, render: renderOrders, click: ordersClick });
}
async function loadOrders() {
  ov.list = (await DB.byDate(dateStr(ov.date))).sort((a, b) => b.no - a.no);   // 最新的在上面
}
$('ordersBtn').addEventListener('click', openOrders);

function renderOrders() {
  if (ov.view === 'detail') return renderOrderDetail();

  const isToday = dateStr(ov.date) === todayStr();
  const count = (st) => ov.list.filter((o) => st === 'all' || o.status === st).length;
  const filterBtn = (st, label) => `<button class="choice ${ov.filter === st ? 'on' : ''}" data-act="filter" data-v="${st}">${label} <small>${count(st)}</small></button>`;
  const rows = ov.list.filter((o) => ov.filter === 'all' || o.status === ov.filter);
  return `
    <div class="modal-head">
      <div class="day-nav">
        <div class="modal-title" style="margin-right:auto">${isToday ? '今日订单' : '订单记录'}</div>
        <button class="foot-btn small" data-act="prev">‹ 前一天</button>
        <div class="d">${dateStr(ov.date)}${isToday ? '（今天）' : ''}</div>
        <button class="foot-btn small" data-act="next" ${isToday ? 'disabled' : ''}>后一天 ›</button>
      </div>
      <div class="filters">
        ${filterBtn('all', '全部')}${filterBtn('paid', '已付款')}${filterBtn('open', '挂单中')}${filterBtn('cancelled', '已取消')}
      </div>
    </div>
    <div class="modal-body">
      ${rows.length ? rows.map((o) => `
        <button class="o-row ${o.status}" data-act="detail" data-v="${o.id}">
          <span class="o-no">${pad3(o.no)}</span>
          <span class="o-time">${timeText(o.createdAt)}</span>
          <span class="o-label">${o.label ? esc(o.label) : '<span style="color:#a3968e">—</span>'}</span>
          <span class="st ${o.status}">${STATUS_TEXT[o.status]}</span>
          <span class="o-pay">${o.status === 'paid' || o.cancelledFrom === 'paid' ? (METHOD_TEXT[o.payMethod] || '') + (o.merged ? ' · 合并' : '') : ''}</span>
          <span class="o-total">${rmSen(o.status === 'paid' || o.cancelledFrom === 'paid' ? o.paid : o.total)}</span>
        </button>`).join('') : '<div class="empty">这一天没有订单</div>'}
    </div>
    <div class="modal-foot"><button class="foot-btn backup-btn" data-act="backup">💾 备份 / 还原${backedUpToday() ? '' : ' <span class="dot">今天还没备份</span>'}</button><button class="foot-btn" data-act="report">📊 日结</button><div class="spacer"></div><button class="foot-btn" data-act="close">关闭</button></div>`;
}

function renderOrderDetail() {
  const o = ov.list.find((x) => x.id === ov.id);
  const wasPaid = o.status === 'paid' || o.cancelledFrom === 'paid';
  const row = (k, v, cls = '') => `<div class="r ${cls}"><span>${k}</span><span>${v}</span></div>`;
  const items = o.items.map((it) => {
    const d = itemDesc(it);
    return `<div class="d-item"><div class="n">${esc(d.name)}${d.sub ? `<div class="s">${esc(d.sub)}</div>` : ''}</div><div class="p">${rmSen(it.amount || 0)}</div></div>`;
  }).join('');
  const boxes = o.boxes ? `<div class="d-item"><div class="n">打包盒 × ${o.boxes}</div><div class="p">${rmSen(Math.round(o.boxes * boxPriceOf(o) * 100))}</div></div>` : '';
  const note = o.note ? `<div class="d-item"><div class="n">备注<div class="s">${esc(o.note)}</div></div></div>` : '';

  let money = row('小计', 'RM' + (o.subtotal / 100).toFixed(2))
    + row('取整', (o.total - o.subtotal >= 0 ? '+' : '−') + rmSen(Math.abs(o.total - o.subtotal)))
    + row('原价', rmSen(o.total), 'big');
  if (wasPaid) {
    money += (o.discount ? row('去零', '−' + rmSen(o.discount)) : '')
      + row('实收', rmSen(o.paid), 'big') + '<hr>'
      + (o.cash ? row('现金', rmSen(o.cash)) + row('客人给', rmSen(o.cashGiven)) + row('找零', rmSen(o.change)) : '')
      + (o.qr ? row('DuitNow QR', rmSen(o.qr)) : '')
      + (o.merged ? '<hr>' + row('合并付款', o.merged.nos.map(pad3).join(' + ')) + row('　一起收了', rmSen(o.merged.total)) : '');
  }
  money += '<hr>' + row('下单', timeText(o.createdAt)) + (o.paidAt ? row('付款', timeText(o.paidAt)) : '');

  const cancelBox = o.status === 'cancelled' ? `<div class="d-cancel">
      已取消：${timeText(o.cancelledAt)}<br>
      ${o.cancelReason ? '原因：' + esc(o.cancelReason) + '<br>' : ''}
      ${o.cancelledFrom === 'paid' ? `退款：${rmSen(o.refund)}${o.refundCash ? '（现金 ' + rmSen(o.refundCash) + '）' : ''}${o.refundQr ? '（QR ' + rmSen(o.refundQr) + '）' : ''}` : '取消时还没付款'}
    </div>` : '';

  let actions = '';
  if (o.status === 'open') actions = `<button class="foot-btn danger" data-act="cancel-open">取消订单</button><button class="foot-btn primary" data-act="open-order">打开（加菜／结账）</button>`;
  if (o.status === 'paid') actions = `<button class="foot-btn danger" data-act="cancel-paid">取消（退钱）</button>`;

  const prints = !Print.on() ? '' : (o.status !== 'cancelled' ? '<button class="foot-btn" data-act="print-kitchen">🖨 重印厨房单</button>' : '')
    + (wasPaid ? '<button class="foot-btn" data-act="print-receipt">🧾 印收据</button>' : '');

  return `
    <div class="modal-head">
      <div class="modal-step">${dateStr(new Date(o.createdAt))} ${hhmm(o.createdAt)}</div>
      <div class="modal-title">单号 ${pad3(o.no)}${o.label ? ' · ' + esc(o.label) : ''}　<span class="st ${o.status}">${STATUS_TEXT[o.status]}</span></div>
    </div>
    <div class="modal-body">
      <div class="detail">
        <div>${items}${boxes}${note}</div>
        <div><div class="d-box">${money}</div>${cancelBox}</div>
      </div>
    </div>
    <div class="modal-foot"><button class="foot-btn" data-act="back">‹ 返回</button>${prints}<div class="spacer"></div>${actions}</div>`;
}

async function ordersClick(act, v) {
  switch (act) {
    case 'close': closeDlg(); ov = null; return;
    case 'backup': openBackup(dlg, '今日订单'); return;
    case 'report': openReport(dlg); return;
    case 'prev': ov.date = new Date(ov.date.getTime() - 86400000); await loadOrders(); break;
    case 'next': ov.date = new Date(ov.date.getTime() + 86400000); await loadOrders(); break;
    case 'filter': ov.filter = v; break;
    case 'detail': ov.view = 'detail'; ov.id = v; break;
    case 'back': ov.view = 'list'; break;
    case 'open-order': openPending(ov.id); return;
    case 'print-kitchen': Print.kitchenAgain(ov.list.find((x) => x.id === ov.id)); return;
    case 'print-receipt': Print.receipts([ov.list.find((x) => x.id === ov.id)]); return;
    case 'cancel-open':
    case 'cancel-paid':
      await cancelOrder(ov.id, async () => { if (ov) { await loadOrders(); renderDlg(); } });
      return;
  }
  renderDlg();
}

// =============================================
//  日结报表（要老板密码）
// =============================================
let rp = null;   // { date, orders, day, lastFloat }

// 钱加上千位逗号，例如 RM1,250.40
const BIG_FMT = new Intl.NumberFormat('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 });   // 只准备一次
const rmBig = (s) => 'RM' + BIG_FMT.format(s / 100);

// 从“今日订单”打开。backTo：按“返回”时回到哪一个视窗
async function openReport(backTo) {
  if (!(await askPin('看日结报表'))) return;
  rp = { date: new Date(), backTo: backTo || null };
  await loadReport();
  openDlg({ wide: true, render: renderReport, click: reportClick });
}

async function loadReport() {
  const d = dateStr(rp.date);
  rp.orders = await DB.byDate(d);
  rp.day = (await DB.getDay(d)) || { date: d };
  // 上次的开店零钱：比这一天早、最近一次有输入的
  const before = (await DB.allDays()).filter((x) => x.float != null && x.date < d).sort((a, b) => (a.date < b.date ? 1 : -1));
  rp.lastFloat = before.length ? before[0].float : null;
}

// 算出一天的统计（只算已付款的单；取消的另外列）
function calcReport(orders) {
  const paid = orders.filter((o) => o.status === 'paid');
  const refunded = orders.filter((o) => o.status === 'cancelled' && o.cancelledFrom === 'paid');
  const sum = (arr, f) => arr.reduce((s, o) => s + (f(o) || 0), 0);
  const r = {
    count: paid.length,
    total: sum(paid, (o) => o.total), discount: sum(paid, (o) => o.discount), paid: sum(paid, (o) => o.paid),
    cash: sum(paid, (o) => o.cash), qr: sum(paid, (o) => o.qr),
    cancelCount: orders.filter((o) => o.status === 'cancelled').length,
    refundCount: refunded.length,
    refund: sum(refunded, (o) => o.refund), refundCash: sum(refunded, (o) => o.refundCash), refundQr: sum(refunded, (o) => o.refundQr),
    openCount: orders.filter((o) => o.status === 'open').length,
    bases: {},     // 底料名 → { weigh, soup, set }
    staples: {},   // 主食名 → { add, weigh, set }
    singles: {}, sets: {},
    customs: {},   // 自定义价格：名字 → { qty, money }
    fried: {},     // 炸料名 → { weigh, set, single }
    weigh: 0, vegG: 0, meatG: 0, soup: 0,
    setWeigh: 0, setVegG: 0, setMeatG: 0,   // 套餐加称重
    boxes: sum(paid, (o) => o.boxes), dine: 0, ta: 0,
    hours: {},     // 几点 → { count, paid }
  };
  const addBase = (name, k) => { const b = (r.bases[name] = r.bases[name] || { weigh: 0, soup: 0, set: 0 }); b[k] += 1; };
  const addStaple = (name, k, q) => {
    if (!name || name === '不要主食') return;
    const s = (r.staples[name] = r.staples[name] || { add: 0, weigh: 0, set: 0 });
    s[k] += q;
  };
  const addAddon = (f, k) => {
    if (f.fried === false) r.singles[f.name] = (r.singles[f.name] || 0) + f.qty;
    else addFried(f.name, k, f.qty);
  };
  const addFried = (name, k, q) => { const f = (r.fried[name] = r.fried[name] || { weigh: 0, set: 0, single: 0 }); f[k] += q; };
  for (const o of paid) {
    const h = new Date(o.createdAt).getHours();
    r.hours[h] = r.hours[h] || { count: 0, paid: 0 };
    r.hours[h].count += 1;
    r.hours[h].paid += o.paid;
    for (const it of o.items) {
      const n = it.qty || 1;
      if (it.takeaway) r.ta += n; else r.dine += n;
      if (it.type === 'weigh') {
        r.weigh += 1; r.vegG += it.vegG || 0; r.meatG += it.meatG || 0;
        addBase(it.base, 'weigh');
        (it.staples || []).forEach((s) => addStaple(s.name, 'weigh', s.qty));
        (it.fried || []).forEach((f) => addAddon(f, 'weigh'));
      } else if (it.type === 'soup') {
        r.soup += 1;
        addBase(it.base, 'soup');
      } else if (it.type === 'set') {
        const name = it.setName || (setOf(it) || {}).名字 || '套餐';
        r.sets[name] = (r.sets[name] || 0) + 1;
        if (it.base) addBase(it.base, 'set');   // 土豆丝饭没有汤底
        addStaple(it.staple, 'set', 1);
        (it.staples || []).forEach((s) => addStaple(s.name, 'set', s.qty));   // 套餐加的主食
        if (it.vegG || it.meatG) { r.setWeigh += 1; r.setVegG += it.vegG || 0; r.setMeatG += it.meatG || 0; }
        (it.fried || []).forEach((f) => addAddon(f, 'set'));
      } else if (it.type === 'staple') {
        addStaple(it.name, 'add', it.qty);
      } else if (it.type === 'custom') {
        const c = (r.customs[it.name] = r.customs[it.name] || { qty: 0, money: 0 });
        c.qty += it.qty; c.money += sen(itemUnits(it));
      } else if (it.fried === true) {
        addFried(it.name, 'single', it.qty);
      } else {
        r.singles[it.name] = (r.singles[it.name] || 0) + it.qty;
      }
    }
  }
  return r;
}

function renderReport() {
  const r = calcReport(rp.orders);
  const isToday = dateStr(rp.date) === todayStr();
  const row = (k, v, cls = '') => `<div class="r ${cls}"><span>${k}</span><span>${v}</span></div>`;

  // 钱
  let money = row('付款单数', r.count + ' 单')
    + row('原价合计', rmBig(r.total))
    + (r.discount ? row('去零', '−' + rmBig(r.discount)) : '')
    + row('实收合计', rmBig(r.paid), 'big') + '<hr>'
    + row('现金', rmBig(r.cash))
    + row('DuitNow QR', rmBig(r.qr)) + '<hr>'
    + row('取消', r.cancelCount + ' 单')
    + (r.refundCount ? row(`其中已付款后退钱 ${r.refundCount} 单`, rmBig(r.refund))
      + `<div class="r"><span class="muted">现金退 ${rmBig(r.refundCash)} ｜ QR 退 ${rmBig(r.refundQr)}</span></div>` : '');

  // 对钱柜
  const fl = rp.day.float, ct = rp.day.counted;
  const expect = fl != null ? fl + r.cash : null;
  let drawer = `<div class="r"><span>开店零钱</span><button class="amt-btn ${fl == null ? 'empty' : ''}" data-act="float">${fl == null ? '按这里输入' : rmBig(fl)}</button></div>`
    + row('＋ 今天现金收入', rmBig(r.cash))
    + row('应该有', expect == null ? '<span class="muted">先输入开店零钱</span>' : rmBig(expect), 'big') + '<hr>'
    + `<div class="r"><span>数出来的钱</span><button class="amt-btn ${ct == null ? 'empty' : ''}" data-act="counted">${ct == null ? '按这里输入' : rmBig(ct)}</button></div>`;
  if (expect != null && ct != null) {
    const diff = ct - expect;
    drawer += row('差额', diff === 0 ? '<span class="diff-ok">刚好 ✓</span>'
      : `<span class="diff-bad">${diff > 0 ? '多了 ' : '少了 '}${rmBig(Math.abs(diff))}</span>`, 'big');
  }

  // 每个钟头
  const hs = Object.keys(r.hours).map(Number).sort((a, b) => a - b);
  const maxC = Math.max(1, ...hs.map((h) => r.hours[h].count));
  const hours = hs.length ? hs.map((h) => `<div class="hour">
      <span>${String(h).padStart(2, '0')}:00–${String(h + 1).padStart(2, '0')}:00</span>
      <div><div class="bar" style="width:${(r.hours[h].count / maxC) * 100}%"></div></div>
      <span class="v">${r.hours[h].count} 单 ${rmBig(r.hours[h].paid)}</span>
    </div>`).join('') : '<div class="muted">还没有付款的单</div>';

  // 底料（7 种都列出来）
  const baseNames = MENU.底料.map((b) => b.名字).concat(Object.keys(r.bases).filter((n) => !findBase(n)));
  const baseRows = baseNames.map((name) => {
    const x = r.bases[name] || { weigh: 0, soup: 0, set: 0 };
    const t = x.weigh + x.soup + x.set;
    return `<tr class="${t ? '' : 'zero'}"><td>${esc(name)}</td><td class="total">${t}</td><td class="sub">${x.weigh}</td><td class="sub">${x.soup}</td><td class="sub">${x.set}</td></tr>`;
  }).join('');
  const baseTotal = Object.values(r.bases).reduce((s, x) => s + x.weigh + x.soup + x.set, 0);

  // 主食
  const stapleNames = MENU.主食.map((m) => m.名字).concat(Object.keys(r.staples).filter((n) => !MENU.主食.some((m) => m.名字 === n)));
  const stapleRows = stapleNames.filter((n) => r.staples[n]).map((n) => {
    const x = r.staples[n];
    return `<tr><td>${esc(n)}</td><td class="total">${x.add + x.weigh + x.set}</td><td class="sub">${x.add}</td><td class="sub">${x.weigh}</td><td class="sub">${x.set}</td></tr>`;
  }).join('');

  // 炸料：照菜单的顺序，菜单没有的排后面
  const friedNames = friedList().map((m) => m.名字).concat(Object.keys(r.fried).filter((n) => !friedList().some((m) => m.名字 === n)));
  const friedRows = friedNames.filter((n) => r.fried[n]).map((n) => {
    const x = r.fried[n];
    return `<tr><td>${esc(n)}</td><td class="total">${x.weigh + x.set + x.single}</td><td class="sub">${x.weigh}</td><td class="sub">${x.set}</td><td class="sub">${x.single}</td></tr>`;
  }).join('');

  const listRows = (obj) => Object.keys(obj).length
    ? Object.entries(obj).sort((a, b) => b[1] - a[1]).map(([k, v]) => row(esc(k), v + ' 份')).join('')
    : '<div class="r"><span class="muted">没有</span></div>';

  return `
    <div class="modal-head">
      <div class="day-nav">
        <div class="modal-title" style="margin-right:auto">日结报表</div>
        <button class="foot-btn small" data-act="prev">‹ 前一天</button>
        <div class="d">${dateStr(rp.date)}${isToday ? '（今天）' : ''}</div>
        <button class="foot-btn small" data-act="next" ${isToday ? 'disabled' : ''}>后一天 ›</button>
      </div>
    </div>
    <div class="modal-body">
      ${isToday && !backedUpToday() ? '<div class="warn-box" style="display:flex;align-items:center;gap:12px"><span style="flex:1">💾 今天还没备份。打烊前记得备份，平板坏了资料才不会不见。</span><button class="foot-btn small" data-act="go-backup">去备份</button></div>' : ''}
      ${r.openCount ? `<div class="warn-box">⚠ 还有 ${r.openCount} 张单没付钱（挂单中），打烊前记得收钱或取消。</div>` : ''}
      <div class="rp-grid">
        <div>
          <div class="card"><h3>💰 收了多少钱</h3>${money}</div>
          <div class="card"><h3>🧮 对钱柜</h3>${drawer}</div>
          <div class="card"><h3>⏰ 每个钟头（按下单时间）</h3>${hours}</div>
        </div>
        <div>
          <div class="card"><h3>🍲 底料一共卖了几份（${baseTotal} 份）</h3>
            <table class="tbl"><tr><th>底料</th><th>合计</th><th>自选称重</th><th>单点汤底</th><th>套餐</th></tr>${baseRows}</table>
          </div>
          <div class="card"><h3>🍚 主食</h3>
            ${stapleRows ? `<table class="tbl"><tr><th>主食</th><th>合计</th><th>加点</th><th>自选称重</th><th>套餐</th></tr>${stapleRows}</table>` : '<div class="r"><span class="muted">没有</span></div>'}
          </div>
          <div class="card"><h3>🍤 炸料</h3>
            ${friedRows ? `<table class="tbl"><tr><th>炸料</th><th>合计</th><th>自选称重</th><th>套餐</th><th>单点</th></tr>${friedRows}</table>` : '<div class="r"><span class="muted">没有</span></div>'}
          </div>
          <div class="card"><h3>📦 其他</h3>
            ${row('自选称重', r.weigh + ' 份')}
            ${row('　素菜合计', r.vegG.toLocaleString() + ' 克')}
            ${row('　肉类合计', r.meatG.toLocaleString() + ' 克')}
            ${r.setWeigh ? row('套餐加称重', r.setWeigh + ' 份') + row('　素菜', r.setVegG.toLocaleString() + ' 克') + row('　肉类', r.setMeatG.toLocaleString() + ' 克') : ''}
            ${row('单点汤底', r.soup + ' 份')}
            <hr>${listRows(r.sets)}
            <hr>${listRows(r.singles)}
            ${Object.keys(r.customs).length ? '<hr><div class="r"><b>自定义价格</b></div>' + Object.entries(r.customs).sort((a, b) => b[1].money - a[1].money).map(([k, c]) => row(esc(k), `${c.qty} 份　${rmBig(c.money)}`)).join('') : ''}
            <hr>${row('打包盒', r.boxes + ' 个')}
            ${row('堂食 ｜ 打包', r.dine + ' 份 ｜ ' + r.ta + ' 份')}
          </div>
        </div>
      </div>
    </div>
    <div class="modal-foot">${rp.backTo ? '<button class="foot-btn" data-act="back">‹ 返回今日订单</button>' : ''}<button class="foot-btn" data-act="settings">⚙ 设定</button><button class="foot-btn" data-act="stock">有货/卖完</button><div class="spacer"></div><button class="foot-btn" data-act="close">关闭</button></div>`;
}

async function reportClick(act) {
  switch (act) {
    case 'close': closeDlg(); rp = null; ov = null; return;
    case 'back': { const t = rp.backTo; rp = null; openDlg(t); return; }
    case 'settings': openSettings(dlg, '日结'); return;
    case 'stock': openStock(dlg); return;
    case 'go-backup': openBackup(dlg, '日结'); return;
    case 'prev': rp.date = new Date(rp.date.getTime() - 86400000); await loadReport(); break;
    case 'next': rp.date = new Date(rp.date.getTime() + 86400000); await loadReport(); break;
    case 'float': {
      const v = await askAmount('开店零钱', `${dateStr(rp.date)} 开店时钱柜里放了多少零钱`, rp.day.float,
        rp.lastFloat != null ? { label: '跟上次一样 ' + rmBig(rp.lastFloat), value: rp.lastFloat } : null);
      if (v == null) return;
      rp.day.float = v;
      await DB.putDay(rp.day);
      break;
    }
    case 'counted': {
      const v = await askAmount('数出来的钱', '打烊时钱柜里一共有多少钱（包括开店零钱）', rp.day.counted, null);
      if (v == null) return;
      rp.day.counted = v;
      rp.day.countedAt = new Date().toISOString();
      await DB.putDay(rp.day);
      break;
    }
  }
  renderDlg();
}

// 输入金额（用数字键），得到“仙”；按返回得到 null。做完会回到原来的视窗。
function askAmount(title, sub, initial, quick) {
  return new Promise((resolve) => {
    const prev = dlg;
    let s = initial != null ? String(initial / 100).replace(/\.0+$/, '') : '';
    const done = (v) => { if (prev) openDlg(prev); else closeDlg(); resolve(v); };
    const k = (v, label, cls = '') => `<button class="key ${cls}" data-act="key" data-v="${v}">${label ?? v}</button>`;
    openDlg({
      narrow: true,
      render: () => `
        <div class="modal-head"><div class="modal-title">${esc(title)}</div><div class="modal-sum">${esc(sub)}</div></div>
        <div class="modal-body">
          <div class="amt-show" id="amtShow">RM${esc(s || '0')}</div>
          ${quick ? `<button class="foot-btn small" style="width:100%;margin-bottom:12px;background:#e7f5ff;color:#1864ab" data-act="quick">${esc(quick.label)}</button>` : ''}
          <div class="keypad pay-keys" style="grid-template-columns:repeat(4,1fr)">
            ${k(1)}${k(2)}${k(3)}${k('back', '⌫', 'fn')}
            ${k(4)}${k(5)}${k(6)}${k('clear', '清除', 'fn')}
            ${k(7)}${k(8)}${k(9)}${k('.', '.')}
            <button class="key" data-act="key" data-v="0" style="grid-column: span 4">0</button>
          </div>
        </div>
        <div class="modal-foot">
          <button class="foot-btn" data-act="back">‹ 返回</button><div class="spacer"></div>
          <button class="foot-btn primary" data-act="ok">确定</button>
        </div>`,
      click: (act, v) => {
        if (act === 'back') return done(null);
        if (act === 'ok') return done(parseRM(s));
        if (act === 'quick') return done(quick.value);
        if (act === 'key') {
          if (v === 'clear') s = '';
          else if (v === 'back') s = s.slice(0, -1);
          else if (v === '.') { if (!s.includes('.')) s = (s || '0') + '.'; }
          else if (s.includes('.') && s.split('.')[1].length >= 2) { /* 最多两位小数 */ }
          else if (s.replace('.', '').length >= 7) { /* 太大了 */ }
          else s = (s === '0' ? '' : s) + v;
          $('amtShow').textContent = 'RM' + (s || '0');
        }
      },
    });
  });
}

// =============================================
//  备份成 Excel 和还原
// =============================================
const LAST_BACKUP_KEY = 'malalou-lastBackup';
const lastBackup = () => localStorage.getItem(LAST_BACKUP_KEY);
const fullTime = (iso) => (iso ? `${dateStr(new Date(iso))} ${hhmm(iso)}` : '');
const backedUpToday = () => !!lastBackup() && dateStr(new Date(lastBackup())) === todayStr();

// 从“今日订单”或“日结”打开。backTo：按“返回”时回到哪一个视窗
let bk = null;   // { backTo, backLabel, saved（刚下载的文件名） }
function openBackup(backTo, backLabel) {
  bk = { backTo: backTo || null, backLabel: backLabel || '', saved: null };
  openDlg({ narrow: true, render: renderBackup, click: backupClick });
}

function renderBackup() {
  const lb = lastBackup();
  let when = '还没备份过';
  if (lb) {
    const days = Math.round((new Date(todayStr()) - new Date(dateStr(new Date(lb)))) / 86400000);
    when = `上次备份：${fullTime(lb)}（${days === 0 ? '今天' : days + ' 天前'}）`;
  }
  const saved = bk.saved ? `<div class="saved-box">
      ✓ 下载好了：<b>${esc(bk.saved)}</b><br>
      文件在平板的 <b>“下载”（Download）</b> 文件夹。<br>
      <b>传到 WhatsApp：</b>打开 WhatsApp → 选自己的聊天 → 按 📎 → <b>文件（Document）</b> → 选这个文件 → 发送。<br>
      <b>存到 Google Drive：</b>打开“文件”App → 下载 → 按住这个文件 → 分享 → Drive。
    </div>` : '';
  return `
    <div class="modal-head">
      <div class="modal-title">备份和还原</div>
      <div class="modal-sum">${when}</div>
    </div>
    <div class="modal-body">
      <button class="big-action" data-act="download">📥 下载备份 Excel</button>
      ${saved}
      <div class="help">备份会把全部订单和日结资料放进一个 Excel 文件。请再传到 WhatsApp 或 Google Drive，平板坏了才救得回来。<br>
        文件里有一页藏起来的“备份资料”，是还原用的，请不要删掉。</div>
      <hr style="border:none;border-top:1px solid #eee;margin:18px 0">
      <button class="big-action grey" data-act="restore">♻ 从备份还原（要老板密码）</button>
      <div class="help">换新平板，或者资料不见了才用。平板里已经有的单会保留，只加回没有的单。</div>
    </div>
    <div class="modal-foot">
      ${bk.backTo ? `<button class="foot-btn" data-act="back">‹ 返回${esc(bk.backLabel)}</button>` : ''}
      <div class="spacer"></div><button class="foot-btn" data-act="close">关闭</button>
    </div>`;
}

async function backupClick(act) {
  if (act === 'close') { closeDlg(); bk = null; ov = null; rp = null; return; }
  if (act === 'back') { const t = bk.backTo; bk = null; openDlg(t); return; }
  if (busy) return;
  try {
    if (act === 'download') {
      busy = true;
      toast('正在做备份，请稍等…');
      const b = await makeBackup();
      downloadBlob(b.blob, b.name);
      markBackup();
      bk.saved = b.name;
      toast(`已下载备份：${b.count} 张单`);
      renderDlg();
    }
    if (act === 'restore') {
      if (!(await askPin('从备份还原'))) return;
      pickFile('.xlsx', restoreFromFile);
    }
  } catch (err) {
    alert('备份失败，请再试一次。\n' + err);
  } finally {
    busy = false;
  }
}

function markBackup() { localStorage.setItem(LAST_BACKUP_KEY, new Date().toISOString()); }

function downloadBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
}

function pickFile(accept, then) {
  const inp = document.createElement('input');
  inp.type = 'file';
  inp.accept = accept;
  inp.onchange = () => { if (inp.files[0]) then(inp.files[0]); };
  inp.click();
}

// ---------- 做备份文件 ----------
const KIND_TEXT = { weigh: '自选称重', soup: '单点汤底', set: '套餐', single: '单点', staple: '主食', custom: '自定义' };
const rmNum = (sen) => (sen == null ? '' : sen / 100);   // 仙 → RM 数字

// 订单、明细、日结每一行的样子（备份 Excel 和 Google Sheets 都用这个）
const ORDER_HEAD = ['日期', '单号', '下单时间', '付款时间', '桌号/Buzzer', '状态', '付款方式', '小计', '原价', '去零', '实收',
  '现金', 'QR', '客人给', '找零', '打包盒', '备注', '取消时间', '取消原因', '退款', '退现金', '退QR'];
const ORDER_MONEY = [7, 8, 9, 10, 11, 12, 13, 14, 19, 20, 21];
function orderRow(o) {
  const wasPaid = o.status === 'paid' || o.cancelledFrom === 'paid';
  return [o.date, pad3(o.no), fullTime(o.createdAt), fullTime(o.paidAt), o.label || '', STATUS_TEXT[o.status] || o.status,
    wasPaid ? METHOD_TEXT[o.payMethod] || '' : '', rmNum(o.subtotal), rmNum(o.total),
    wasPaid ? rmNum(o.discount || 0) : '', wasPaid ? rmNum(o.paid) : '', wasPaid ? rmNum(o.cash || 0) : '', wasPaid ? rmNum(o.qr || 0) : '',
    wasPaid && o.cash ? rmNum(o.cashGiven) : '', wasPaid && o.cash ? rmNum(o.change) : '',
    o.boxes || '', [mergedText(o) ? '【' + mergedText(o) + '】' : '', o.note || ''].join(' ').trim(), fullTime(o.cancelledAt), o.cancelReason || '',
    o.refund != null ? rmNum(o.refund) : '', o.refundCash ? rmNum(o.refundCash) : '', o.refundQr ? rmNum(o.refundQr) : ''];
}
const ITEM_HEAD = ['日期', '单号', '状态', '种类', '名称', '底料', '辣度', '客制化', '配菜', '素菜(克)', '肉类(克)', '主食', '炸料',
  '堂食/打包', '数量', '加菜', '金额'];
const ITEM_MONEY = [16];
function itemRows(o) {
  return o.items.map((it) => {
    const hasBase = !!it.base;   // 自选称重、单点汤底、有汤底的套餐
    const name = it.type === 'set' ? it.setName || (setOf(it) || {}).名字 || '套餐' : it.type === 'single' || it.type === 'staple' || it.type === 'custom' ? it.name : KIND_TEXT[it.type];
    const staple = it.type === 'set' ? it.staple + (it.staples && it.staples.length ? '；加：' + staplesText(it) : '') : it.type === 'weigh' ? staplesText(it) : '';
    const grams = it.type === 'weigh' || (it.type === 'set' && (it.vegG || it.meatG));   // 套餐加称重也写克数
    return [o.date, pad3(o.no), STATUS_TEXT[o.status] || o.status, it.fried === true ? '炸料' : KIND_TEXT[it.type] || it.type, name,
      hasBase ? it.base : '', it.spice || '', hasBase ? (it.custom || []).join('、') : '',
      hasBase ? ((it.sides || []).join('、') || '不要') : '',
      grams ? it.vegG || 0 : '', grams ? it.meatG || 0 : '', staple || '',
      Array.isArray(it.fried) ? friedText(it) : '',
      it.takeaway ? '打包' : '堂食', it.qty || 1, it.round > 0 ? '加菜' : '', rmNum(it.amount)];
  });
}
const DAY_HEAD = ['日期', '付款单数', '原价合计', '去零', '实收', '现金', 'QR', '取消单数', '退款', '开店零钱', '数出来的钱', '应该有', '差额'];
const DAY_MONEY = [2, 3, 4, 5, 6, 8, 9, 10, 11, 12];
// orders：这一天的全部单；d：这一天的钱柜资料
function dayRow(date, orders, d) {
  const r = calcReport(orders);
  d = d || {};
  const expect = d.float != null ? d.float + r.cash : null;
  return [date, r.count, rmNum(r.total), rmNum(r.discount), rmNum(r.paid), rmNum(r.cash), rmNum(r.qr), r.cancelCount, rmNum(r.refund),
    rmNum(d.float), rmNum(d.counted), rmNum(expect), expect != null && d.counted != null ? rmNum(d.counted - expect) : ''];
}

async function makeBackup() {
  const orders = (await DB.all()).sort((a, b) => (a.id < b.id ? -1 : 1));
  const days = await DB.allDays();
  const now = new Date();

  // 第 1 页：订单
  const oRows = [ORDER_HEAD].concat(orders.map(orderRow));

  // 第 2 页：明细
  const iRows = [ITEM_HEAD];
  orders.forEach((o) => iRows.push(...itemRows(o)));

  // 第 3 页：日结
  const dRows = [DAY_HEAD];
  const dayMap = {};
  days.forEach((d) => { dayMap[d.date] = d; });
  const dates = [...new Set(orders.map((o) => o.date).concat(Object.keys(dayMap)))].sort();
  const byDay = {};
  orders.forEach((o) => { (byDay[o.date] = byDay[o.date] || []).push(o); });   // 先按日期分好（不用每天都扫一遍全部的单）
  for (const date of dates) dRows.push(dayRow(date, byDay[date] || [], dayMap[date]));

  // 第 4 页：备份资料（藏起来，还原用）
  const bRows = [['种类', '资料（请不要改）'], ['info', JSON.stringify({ app: 'malalou-pos', version: 1, exportedAt: now.toISOString(), orders: orders.length })]];
  orders.forEach((o) => bRows.push(['order', JSON.stringify(o)]));
  days.forEach((d) => bRows.push(['day', JSON.stringify(d)]));

  const blob = await XLSX.write([
    { name: '订单', rows: oRows, moneyCols: [7, 8, 9, 10, 11, 12, 13, 14, 19, 20, 21],
      widths: [11, 6, 17, 17, 12, 8, 9, 9, 9, 8, 9, 9, 9, 9, 8, 7, 20, 17, 16, 9, 9, 9] },
    { name: '明细', rows: iRows, moneyCols: ITEM_MONEY, widths: [11, 6, 8, 9, 14, 12, 7, 16, 14, 9, 9, 16, 20, 9, 6, 6, 9] },
    { name: '日结', rows: dRows, moneyCols: [2, 3, 4, 5, 6, 8, 9, 10, 11, 12], widths: [11, 9, 11, 8, 11, 11, 11, 9, 9, 10, 11, 11, 9] },
    { name: '备份资料', rows: bRows, hidden: true, widths: [8, 120] },
  ]);
  const name = `麻辣楼备份_${todayStr()}_${hhmm(now.toISOString()).replace(':', '')}.xlsx`;
  return { blob, name, count: orders.length };
}

// ---------- 还原（合并） ----------
async function restoreFromFile(file) {
  try {
    toast('还原中，请稍等…');
    const book = await XLSX.read(await file.arrayBuffer(), ['备份资料']);   // 只读还原要用的那一页
    const rows = book['备份资料'];
    if (!rows) throw new Error('这个文件里找不到“备份资料”那一页。请用麻辣楼 POS 下载的备份文件，而且不要删掉那一页。');
    const info = rows.find((r) => r[0] === 'info');
    if (!info || JSON.parse(info[1]).app !== 'malalou-pos') throw new Error('这不是麻辣楼 POS 的备份文件。');

    let added = 0, kept = 0, daysAdded = 0, bad = 0;
    const have = new Set(await DB.ids());      // 平板里已经有的单（只拿编号，很快）
    const toAdd = [];
    for (const r of rows) {
      if (r[0] !== 'order' && r[0] !== 'day') continue;
      let x;
      try { x = JSON.parse(r[1]); } catch { bad += 1; continue; }
      if (r[0] === 'order') {
        if (!x || !x.id) { bad += 1; continue; }
        if (have.has(x.id)) kept += 1;
        else { have.add(x.id); toAdd.push(x); added += 1; }
      } else {
        const have = await DB.getDay(x.date);
        if (!have) { await DB.putDay(x); daysAdded += 1; }
        else if ((have.float == null && x.float != null) || (have.counted == null && x.counted != null)) {
          await DB.putDay({ ...x, ...Object.fromEntries(Object.entries(have).filter(([, v]) => v != null)) });
          daysAdded += 1;
        }
      }
    }
    for (let i = 0; i < toAdd.length; i += 2000) await DB.putMany(toAdd.slice(i, i + 2000));   // 一批一批存，很快
    refreshPending();
    openDlg({
      narrow: true,
      render: () => `
        <div class="done">
          <div class="big">✓ 还原完成</div>
          <div class="chg">加回了<b style="font-size:52px">${added} 张单</b></div>
          <div class="help">平板里本来就有（保留不变）：${kept} 张<br>钱柜资料加回：${daysAdded} 天${bad ? `<br>有 ${bad} 行看不懂，跳过了` : ''}</div>
        </div>
        <div class="modal-foot"><div class="spacer"></div><button class="foot-btn primary" data-act="ok">好</button></div>`,
      click: () => closeDlg(),
    });
  } catch (err) {
    alert('还原失败：' + (err && err.message ? err.message : err));
  }
}

// ---------- 开始 ----------
renderMenu();
renderCart();
restoreDraft().finally(() => { draftReady = true; renderCart(); });
refreshPending().catch((err) => alert('这个浏览器不能存订单，请用 Chrome 打开。\n' + err));

// =====================================================================
//  设定（在“日结”里面）
// =====================================================================
let st = null;   // { backTo, backLabel, version, view: main / url, pending, busy, warn }
async function openSettings(backTo, backLabel) {
  st = { backTo, backLabel, version: '', view: 'main', pending: 0 };
  try { st.version = ((await caches.keys()).find((k) => k.startsWith('malalou-')) || '').replace('malalou-', ''); } catch (e) {}
  st.pending = (await Sync.pendingOrders()).length;
  openDlg({ narrow: true, syncView: true, render: renderSettings, click: settingsClick });
}
function sheetStatus() {
  const inf = Sync.info();
  const lines = [];
  if (inf.lastSync) lines.push('上次上传：' + fullTime(inf.lastSync));
  const at = localStorage.getItem(MENU_AT_KEY);
  if (at) lines.push('菜单更新：' + fullTime(at));
  let bad = '';
  if (Sync.serverV() === 1 && !inf.error) lines.push('⚠ 表格程序是旧版：单照样上传，但“炸料”那一栏先不传。请照说明更新表格程序。');
  if (inf.error) bad = '⚠ ' + inf.error;
  else if (inf.menuError) bad = inf.menuError.startsWith('Google 表格里的程序要更新') ? '⚠ ' + inf.menuError : '⚠ 菜单有问题，还在用旧的：' + inf.menuError;
  return { lines, bad };
}
function renderSettings() {
  if (st.view === 'url') return renderSheetUrl();
  if (st.view === 'print') return renderPrintSet();
  const offline = navigator.serviceWorker && navigator.serviceWorker.controller;
  const ss = sheetStatus();
  const sheetRow = Sync.url()
    ? `<div class="set-row"><div class="grow">Google Sheets<small>✓ 已经连接${st.pending ? `　｜　还有 ${st.pending} 张单没上传` : '　｜　单都上传好了'}</small>
          ${ss.lines.map((l) => `<small>${esc(l)}</small>`).join('')}${ss.bad ? `<small class="sync-line bad">${esc(ss.bad)}</small>` : ''}</div>
        <div style="display:flex;flex-direction:column;gap:8px"><button class="foot-btn" data-act="sync-now" ${st.busy ? 'disabled' : ''}>${st.busy ? '上传中…' : '现在上传'}</button>
        <button class="foot-btn" data-act="sheet-url">换网址</button></div></div>`
    : `<div class="set-row"><div class="grow">Google Sheets<small>还没连接</small></div>
        <button class="foot-btn" data-act="sheet-url">连接</button></div>`;
  return `
    <div class="modal-head"><div class="modal-title">⚙ 设定</div></div>
    <div class="modal-body">
      <div class="set-row"><div class="grow">老板密码<small>${getPin() ? '已经设定' : '还没设定'}</small></div>
        <button class="foot-btn" data-act="pin">改老板密码</button></div>
      <div class="set-row"><div class="grow">打印机<small>${Print.on() ? '✓ 打印已经打开' : '打印关着'}</small></div>
        <button class="foot-btn" data-act="print-set">设定打印机</button></div>
      ${sheetRow}
      <div class="set-row"><div class="grow">断网使用<small>${offline ? '✓ 已经可以断网使用' : '还不能断网使用（要从网上打开过一次）'}</small></div></div>
      <div class="set-row"><div class="grow">App 版本<small>${esc(st.version || '—')}</small></div>
        <button class="foot-btn" data-act="check">检查新版本</button></div>
    </div>
    <div class="modal-foot">
      <button class="foot-btn" data-act="back">‹ 返回${esc(st.backLabel)}</button>
      <div class="spacer"></div><button class="foot-btn" data-act="close">关闭</button>
    </div>`;
}
function renderPrintSet() {
  return `
    <div class="modal-head"><div class="modal-title">打印机</div></div>
    <div class="modal-body">
      <div class="set-row"><div class="grow">打印<small>${Print.on() ? '✓ 开着：挂单、结账时自动印厨房单，收据要按才印' : '关着：不会印任何东西'}</small></div>
        <button class="foot-btn ${Print.on() ? '' : 'primary'}" data-act="print-toggle">${Print.on() ? '关掉' : '打开'}</button></div>
      <div class="set-row"><div class="grow">直接打印（不询问）<small>${Print.direct() ? '✓ 开着：不经过 RawBT' : Print.canDirect() ? '关着。按“选打印机”，选蓝牙打印机' : '这个 Chrome 不支持，请先更新 Chrome'}</small></div>
        <button class="foot-btn" data-act="print-direct">${Print.direct() ? '关掉' : '选打印机'}</button></div>
      <div class="set-row"><div class="grow">测试<small>${Print.direct() ? '打印机要开着' : '要先装好 RawBT App，并在里面选好打印机'}</small></div>
        <button class="foot-btn" data-act="print-test">测试打印</button></div>
      <div class="section-label" style="margin-top:14px">收银员名字（印在收据的 Cashier）</div>
      <input class="text-input" id="cashierInput" maxlength="20" autocomplete="off" placeholder="例如 Counter 1" value="${esc(Print.cashier())}">
    </div>
    <div class="modal-foot">
      <button class="foot-btn" data-act="print-back">‹ 返回设定</button><div class="spacer"></div>
      <button class="foot-btn primary" data-act="cashier-save">保存名字</button>
    </div>`;
}
function renderSheetUrl() {
  return `
    <div class="modal-head"><div class="modal-title">连接 Google Sheets</div></div>
    <div class="modal-body">
      <div class="help" style="margin-top:0">把 Google Apps Script “部署”后拿到的网址贴在下面（https://script.google.com/macros/s/……/exec）。<br>
        这个网址只存在这台平板里。</div>
      <input class="url-input" id="sheetUrlInput" type="url" autocomplete="off" spellcheck="false" placeholder="按住这里 → 贴上" value="${esc(st.urlDraft != null ? st.urlDraft : Sync.url())}">
      <div class="warn" style="min-height:24px;margin-top:8px">${esc(st.warn || '')}</div>
      ${Sync.url() ? '<button class="foot-btn" data-act="sheet-off" style="margin-top:6px">断开连接</button>' : ''}
    </div>
    <div class="modal-foot">
      <button class="foot-btn" data-act="sheet-back">‹ 返回设定</button><div class="spacer"></div>
      <button class="foot-btn primary" data-act="sheet-save" ${st.busy ? 'disabled' : ''}>${st.busy ? '连接中…' : '测试并连接'}</button>
    </div>`;
}
async function settingsClick(act) {
  if (act === 'close') { closeDlg(); st = null; ov = null; rp = null; return; }
  if (act === 'back') { const t = st.backTo; st = null; openDlg(t); return; }
  // 写名字的时候，背景上传不要重画画面（syncView），免得打到一半不见
  if (act === 'print-set') { st.view = 'print'; dlg.syncView = false; renderDlg(); return; }
  if (act === 'print-back') { st.view = 'main'; dlg.syncView = true; renderDlg(); return; }
  if (act === 'print-toggle') { Print.setCashier($('cashierInput').value); Print.setOn(!Print.on()); renderDlg(); return; }
  if (act === 'print-direct') { Print.setCashier($('cashierInput').value); 
    if (Print.direct()) Print.setDirect(false);
    else {
      try { await Print.choose(); toast('选好了，请按“测试打印”'); }
      catch (e) { toast(e.name === 'NotFoundError' ? '没有选打印机' : '没选到：' + (e.message || e)); }
    }
    if (st) renderDlg();
    return;
  }
  if (act === 'print-test') { Print.test(); return; }
  if (act === 'cashier-save') { Print.setCashier($('cashierInput').value); toast('保存好了'); return; }
  if (act === 'sheet-url') { st.view = 'url'; st.warn = ''; st.urlDraft = null; renderDlg(); return; }
  if (act === 'sheet-back') { st.view = 'main'; renderDlg(); return; }
  if (act === 'sheet-off') {
    if (!confirm('确定要断开 Google Sheets 吗？\n（平板里的单不会不见，菜单会用最后一次拿到的）')) return;
    Sync.setUrl('');
    st.view = 'main'; renderDlg(); toast('已经断开 Google Sheets'); return;
  }
  if (act === 'sheet-save') {
    const u = $('sheetUrlInput').value.trim();
    st.urlDraft = u;
    if (!/^https:\/\/script\.google\.com\/(a\/macros\/[^/]+|macros)\/s\/[\w-]+\/exec$/.test(u)) {
      st.warn = '网址不对：要是 https://script.google.com/macros/s/……/exec 这样的';
      renderDlg(); return;
    }
    const old = Sync.url();
    st.busy = true; st.warn = ''; renderDlg();
    try {
      Sync.setUrl(u);
      const p = await Sync.call('ping');
      await Sync.runAll({ menu: true, throws: true });
      st.view = 'main';
      toast('连接好了：' + p.name);
    } catch (e) {
      Sync.setUrl(old);
      st.warn = '没连接成功：' + String(e.message || e).replace(/^连接不到 /, '');
    }
    st.busy = false;
    st.pending = (await Sync.pendingOrders()).length;
    if (st) renderDlg();
    return;
  }
  if (act === 'sync-now') {
    st.busy = true; renderDlg();
    try { await Sync.runAll({ menu: true, throws: true }); toast('上传好了，菜单也更新了'); } catch (e) { toast('没成功：' + (e.message || e)); }
    if (!st) return;
    st.busy = false;
    st.pending = (await Sync.pendingOrders()).length;
    renderDlg();
    return;
  }
  if (act === 'pin') {
    if (getPin() && !(await askPin('改老板密码：先输入旧密码'))) return;
    if (await setNewPin('请设定新的老板密码')) renderDlg();
  }
  if (act === 'check') checkUpdate(true);
}

// =====================================================================
//  平板 App（离线）：注册离线程序、有新版本时显示“更新”按钮
// =====================================================================
let swReg = null;
async function checkUpdate(showMsg) {
  if (!swReg) { if (showMsg) toast('这里不能检查（要从网上打开）'); return; }
  try { await swReg.update(); } catch (e) { if (showMsg) toast('没有网络，等有网络再检查'); return; }
  if (showMsg && !swReg.waiting && !swReg.installing) toast('已经是最新版本');
}
function showUpdateBtn() { $('updateBtn').hidden = false; }
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('sw.js').then((reg) => {
    swReg = reg;
    if (reg.waiting && navigator.serviceWorker.controller) showUpdateBtn();
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w.addEventListener('statechange', () => {
        if (w.state === 'installed' && navigator.serviceWorker.controller) showUpdateBtn();
      });
    });
    setInterval(() => checkUpdate(false), 30 * 60 * 1000);   // 每半个钟头看一次有没有新版本
  }).catch(() => {});
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloading) return;
    reloading = true;
    location.reload();
  });
}
$('updateBtn').addEventListener('click', () => {
  if (isDirty() || (!order.id && order.items.length)) {
    toast('请先把这张单挂单或结账，再按更新');
    return;
  }
  if (swReg && swReg.waiting) swReg.waiting.postMessage('skipWaiting');
  else location.reload();
});
// 请浏览器不要自己清掉平板里的订单资料
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

// =====================================================================
//  有货 / 卖完（员工也可以按，不用密码）
// =====================================================================
let sk = null;   // { busy, backTo }
function openStock(backTo) {
  sk = { busy: false, backTo: backTo || null };
  openDlg({ wide: true, menuView: true, syncView: true, render: renderStock, click: stockClick });
}
function renderStock() {
  const sec = (cat, names) => secAs(cat, cat, names);
  const secAs = (title, cat, names) => (names.length ? `<div class="stock-sec"><h4>${title}</h4><div class="stock-grid">${names.map((n) => {
    const out = isOut(cat, n);
    return `<button class="stock-btn ${out ? 'out' : ''}" data-act="toggle" data-v="${esc(cat + '|' + n)}">${esc(n)}<small>${out ? '卖完' : '有货'}</small></button>`;
  }).join('')}</div></div>` : '');
  const ss = sheetStatus();
  const status = !Sync.url() ? '还没连接 Google Sheets（在 日结 → ⚙ 设定 连接）'
    : ss.bad || (ss.lines.length ? ss.lines[ss.lines.length - 1] : '');
  const outCount = Object.keys(MENU.卖完).length;
  return `
    <div class="modal-head">
      <div class="modal-title">有货 / 卖完</div>
      <div class="modal-sum">按一下就换。卖完的在点单画面会变灰、按不了。${outCount ? `现在有 ${outCount} 样卖完` : ''}</div>
    </div>
    <div class="modal-body">
      ${sec('底料', MENU.底料.map((b) => b.名字))}
      ${sec('套餐', MENU.套餐.map((x) => x.名字))}
      ${sec('单点', MENU.单点.filter((x) => !x.炸料).map((x) => x.名字))}
      ${secAs('炸料', '单点', friedList().map((x) => x.名字))}
      ${sec('主食', MENU.主食.map((x) => x.名字))}
      ${sec('配菜', MENU.配菜)}
    </div>
    <div class="modal-foot">
      ${sk.backTo ? '<button class="foot-btn" data-act="back">‹ 返回日结</button>' : ''}
      <span class="sync-line ${ss.bad ? 'bad' : ''}">${esc(status)}</span>
      <div class="spacer"></div>
      ${Sync.url() ? `<button class="foot-btn" data-act="refresh" ${sk.busy ? 'disabled' : ''}>${sk.busy ? '更新中…' : '🔄 更新菜单'}</button>` : ''}
      <button class="foot-btn" data-act="close">关闭</button>
    </div>`;
}
async function stockClick(act, v) {
  if (act === 'close') { closeDlg(); sk = null; ov = null; rp = null; return; }
  if (act === 'back') { const t = sk.backTo; sk = null; openDlg(t); return; }
  if (act === 'toggle') {
    const i = v.indexOf('|');
    const cat = v.slice(0, i), name = v.slice(i + 1);
    const out = !isOut(cat, name);
    Sync.setStock(cat, name, out);
    toast(name + '：' + (out ? '卖完' : '有货'));
    renderMenu();
    renderDlg();
    return;
  }
  if (act === 'refresh') {
    sk.busy = true; renderDlg();
    try { await Sync.runAll({ menu: true, throws: true }); toast('菜单更新好了'); } catch (e) { toast('没成功：' + (e.message || e)); }
    if (!sk) return;
    sk.busy = false; renderDlg();
  }
}
Sync.start();

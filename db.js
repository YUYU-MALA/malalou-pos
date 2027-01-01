// =============================================
//  麻辣楼 POS：把资料存在平板浏览器里（IndexedDB）
//  关掉浏览器、重开平板，资料都还在。
//    orders：每一张单
//    days：每一天的钱柜资料（开店零钱、打烊数出来的钱）
//  第 3 版：还没传到 Google Sheets 的单有记号 needSync = 1（有索引），
//           每分钟检查时只拿这几张，不用把全部旧单读一遍（用久了也不会卡）。
// =============================================

const DB = (() => {
  let dbPromise = null;

  // 付了钱或取消的单，存档后就要上传（rev 变了）
  const markSync = (o) => {
    if (o.status === 'paid' || o.status === 'cancelled') o.needSync = 1;
    else delete o.needSync;
  };

  function open() {
    if (!dbPromise) {
      dbPromise = new Promise((resolve, reject) => {
        const r = indexedDB.open('malalou-pos', 3);
        r.onupgradeneeded = (e) => {
          const db = r.result;
          let s;
          if (!db.objectStoreNames.contains('orders')) {
            s = db.createObjectStore('orders', { keyPath: 'id' });
            s.createIndex('date', 'date');
            s.createIndex('status', 'status');
          } else {
            s = r.transaction.objectStore('orders');
          }
          if (!db.objectStoreNames.contains('days')) {
            db.createObjectStore('days', { keyPath: 'date' });
          }
          if (!s.indexNames.contains('needSync')) {
            s.createIndex('needSync', 'needSync');
            // 第一次升级：旧单里还没上传好的，补上记号（只做一次）
            if (e.oldVersion > 0) {
              s.openCursor().onsuccess = (ev) => {
                const c = ev.target.result;
                if (!c) return;
                const o = c.value;
                const want = (o.status === 'paid' || o.status === 'cancelled') && (o.syncedRev !== o.rev || o.syncedOld) ? 1 : undefined;
                if (want !== o.needSync) {
                  if (want) o.needSync = 1; else delete o.needSync;
                  c.update(o);
                }
                c.continue();
              };
            }
          }
        };
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
        r.onblocked = () => reject(new Error('请关掉其他开着麻辣楼 POS 的分页，再重新打开'));
      });
    }
    return dbPromise;
  }

  const wait = (r) => new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });

  async function store(name, mode) {
    const db = await open();
    return db.transaction(name, mode).objectStore(name);
  }

  return {
    // 每存一次，rev 加 1。Google Sheets 上传后记下 syncedRev，两个不一样就是还要再传。
    put:      async (order)  => {
      order.rev = (order.rev || 0) + 1;
      markSync(order);
      const r = await wait((await store('orders', 'readwrite')).put(order));
      if (typeof onOrderSaved === 'function') onOrderSaved(order);
      return r;
    },
    putRaw:   async (order)  => wait((await store('orders', 'readwrite')).put(order)),   // 不算改过（上传记录用）
    // 一次存很多张（还原用）：一个交易做完，比一张一张存快很多。
    // 备份前已经传到 Google Sheets 的单（syncedRev = rev），还原后不用再传；没传过的才有记号。
    putMany:  async (orders) => {
      if (!orders.length) return;
      const db = await open();
      const tx = db.transaction('orders', 'readwrite');
      const s = tx.objectStore('orders');
      for (const o of orders) {
        if (o.syncedRev === o.rev && !o.syncedOld) delete o.needSync; else markSync(o);
        s.put(o);
      }
      await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error); });
      if (typeof onOrderSaved === 'function') onOrderSaved(orders[orders.length - 1]);
    },
    get:      async (id)     => wait((await store('orders', 'readonly')).get(id)),
    all:      async ()       => wait((await store('orders', 'readonly')).getAll()),
    ids:      async ()       => wait((await store('orders', 'readonly')).getAllKeys()),   // 只拿单的编号（很快）
    needSync: async ()       => wait((await store('orders', 'readonly')).index('needSync').getAll(1)),
    byDate:   async (date)   => wait((await store('orders', 'readonly')).index('date').getAll(date)),
    byStatus: async (status) => wait((await store('orders', 'readonly')).index('status').getAll(status)),
    // 今天的下一个单号（取消的单也占号码）
    nextNo:   async (date)   => (await DB.byDate(date)).reduce((m, o) => Math.max(m, o.no || 0), 0) + 1,

    // 钱柜资料
    getDay:   async (date)   => wait((await store('days', 'readonly')).get(date)),
    putDay:   async (day)    => {
      const r = await wait((await store('days', 'readwrite')).put(day));
      if (typeof onDaySaved === 'function') onDaySaved(day);
      return r;
    },
    allDays:  async ()       => wait((await store('days', 'readonly')).getAll()),
  };
})();

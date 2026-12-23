// =============================================
//  麻辣楼 POS：把资料存在平板浏览器里（IndexedDB）
//  关掉浏览器、重开平板，资料都还在。
//    orders：每一张单
//    days：每一天的钱柜资料（开店零钱、打烊数出来的钱）
// =============================================

const DB = (() => {
  let dbPromise = null;

  function open() {
    if (!dbPromise) {
      dbPromise = new Promise((resolve, reject) => {
        const r = indexedDB.open('malalou-pos', 2);
        r.onupgradeneeded = () => {
          const db = r.result;
          if (!db.objectStoreNames.contains('orders')) {
            const s = db.createObjectStore('orders', { keyPath: 'id' });
            s.createIndex('date', 'date');
            s.createIndex('status', 'status');
          }
          if (!db.objectStoreNames.contains('days')) {
            db.createObjectStore('days', { keyPath: 'date' });
          }
        };
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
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
      const r = await wait((await store('orders', 'readwrite')).put(order));
      if (typeof onOrderSaved === 'function') onOrderSaved(order);
      return r;
    },
    putRaw:   async (order)  => wait((await store('orders', 'readwrite')).put(order)),   // 不算改过（上传记录用）
    get:      async (id)     => wait((await store('orders', 'readonly')).get(id)),
    all:      async ()       => wait((await store('orders', 'readonly')).getAll()),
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

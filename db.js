const NAME = 'vazherah-user';
const VERSION = 1;
const STORES = ['progress', 'attempts', 'settings'];
import { selectedProgress } from './core.js';
export async function migrateVocabulary(db, cards, legacyIdMap) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['progress', 'settings'], 'readwrite');
    const progress = tx.objectStore('progress'), settings = tx.objectStore('settings');
    const request = progress.getAll();
    request.onsuccess = () => {
      const records = request.result, result = selectedProgress(records, cards, legacyIdMap);
      if (JSON.stringify(records) === JSON.stringify(result.records)) return;
      const previous = settings.get('vocabulary-before-895');
      previous.onsuccess = () => {
        const archived = [...new Map([...(previous.result?.value || []), ...records].map(item => [JSON.stringify(item), item])).values()];
        settings.put({id:'vocabulary-before-895', value:archived, updatedAt:Date.now()});
        progress.clear();
        for (const record of result.records) progress.put(record);
      };
    };
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(tx.error || new Error('انتقال سوابق انجام نشد.'));
  });
}
export function openDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(NAME, VERSION);
    request.onupgradeneeded = event => {
      const db = request.result;
      if (event.oldVersion < 1) for (const name of STORES) if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('ارتقای بانک به دلیل باز بودن برنامه در پنجره‌ای دیگر مسدود است.'));
  });
}
export function all(db, name) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(name, 'readonly');
    const req = tx.objectStore(name).getAll();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
export function put(db, name, value) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(name, 'readwrite');
    tx.objectStore(name).put(value);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('ذخیره انجام نشد.'));
  });
}
export function recordAttempt(db, attempt, updatedProgress) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['attempts', 'progress'], 'readwrite');
    tx.objectStore('attempts').put(attempt);
    if (updatedProgress) tx.objectStore('progress').put(updatedProgress);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('ثبت پاسخ انجام نشد.'));
  });
}
export async function backup(db) {
  return new Promise((resolve, reject) => {
    const stores = {};
    const tx = db.transaction(STORES, 'readonly');
    for (const name of STORES) {
      const request = tx.objectStore(name).getAll();
      request.onsuccess = () => { stores[name] = name === 'settings' ? request.result.filter(item => !['github-config','github-before-sync'].includes(item.id)) : request.result; };
    }
    tx.oncomplete = () => resolve({ format: 'vazherah-backup', schema: VERSION, exportedAt: new Date().toISOString(), stores });
    tx.onabort = tx.onerror = () => reject(tx.error || new Error('تهیه نسخه پشتیبان انجام نشد.'));
  });
}
export async function restoreMerge(db, data) {
  if (!data || data.format !== 'vazherah-backup' || data.schema !== VERSION || !data.stores ||
      !STORES.every(name => Array.isArray(data.stores[name])) ||
      STORES.some(name => data.stores[name].length > 100000 || data.stores[name].some(item =>
        !item || typeof item.id !== 'string' || !item.id || item.id.length > 200 ||
        (item.updatedAt !== undefined && (!Number.isFinite(item.updatedAt) || item.updatedAt < 0))))) {
    throw new Error('فایل پشتیبان معتبر یا سازگار نیست.');
  }
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORES, 'readwrite');
    for (const name of STORES) {
      const store = tx.objectStore(name);
      for (const item of data.stores[name]) {
        const request = store.get(item.id);
        request.onsuccess = () => {
          const existing = request.result;
          if (!existing || (name !== 'attempts' && Number(item.updatedAt || 0) > Number(existing.updatedAt || 0))) store.put(item);
        };
      }
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('بازیابی انجام نشد.'));
  });
}

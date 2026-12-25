/**
 * Osteon OS — IndexedDB Engine, Migrations & Data Gateway
 * Path: js/core/db.js
 * Local-first storage with strict UTC timestamps, revision tracking, tombstones, and PHI protection.
 */

import { generateUUID } from './crypto.js';
import { scanRecord, sanitizeRecord } from './phi-guard.js';
import { isValidTaxonomy, resolveTaxonomy } from './taxonomy.js';

export const DEFAULT_DB_NAME = 'OsteonDB';
export const SCHEMA_VERSION = 1;

export const SYNC_STORES = Object.freeze([
  'cases',
  'preop_sheets',
  'shifts',
  'content_items',
  'research_ideas',
  'diagnosis_dict',
]);

export const ALL_STORES = Object.freeze([
  ...SYNC_STORES,
  'sync_meta',
  'local_state',
]);

export const BACKUP_THRESHOLDS = Object.freeze({
  MAX_EDITS_WITHOUT_BACKUP: 5,
  MAX_DAYS_WITHOUT_BACKUP: 7,
});

export class PHIViolationError extends Error {
  constructor(findings) {
    super('تم إيقاف الحفظ لحماية خصوصية المريض: تم رصد بيانات تعريفية محتملة.');
    this.name = 'PHIViolationError';
    this.findings = findings;
  }
}

function reqToPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('IndexedDB request failed'));
  });
}

export function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction error'));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
  });
}

const MIGRATIONS = {
  1: (db) => {
    if (!db.objectStoreNames.contains('cases')) {
      const store = db.createObjectStore('cases', { keyPath: 'id' });
      store.createIndex('by_date', 'date', { unique: false });
      store.createIndex('by_taxonomy', 'taxonomy', { unique: false });
      store.createIndex('by_updated', 'updated_at', { unique: false });
    }
    if (!db.objectStoreNames.contains('preop_sheets')) {
      const store = db.createObjectStore('preop_sheets', { keyPath: 'id' });
      store.createIndex('by_taxonomy', 'taxonomy', { unique: false });
      store.createIndex('by_updated', 'updated_at', { unique: false });
    }
    if (!db.objectStoreNames.contains('shifts')) {
      const store = db.createObjectStore('shifts', { keyPath: 'id' });
      store.createIndex('by_date', 'date', { unique: false });
      store.createIndex('by_updated', 'updated_at', { unique: false });
    }
    if (!db.objectStoreNames.contains('content_items')) {
      const store = db.createObjectStore('content_items', { keyPath: 'id' });
      store.createIndex('by_status', 'status', { unique: false });
      store.createIndex('by_pillar', 'pillar', { unique: false });
      store.createIndex('by_taxonomy', 'taxonomy', { unique: false });
      store.createIndex('by_updated', 'updated_at', { unique: false });
    }
    if (!db.objectStoreNames.contains('research_ideas')) {
      const store = db.createObjectStore('research_ideas', { keyPath: 'id' });
      store.createIndex('by_stage', 'stage', { unique: false });
      store.createIndex('by_taxonomy', 'taxonomy', { unique: false });
      store.createIndex('by_updated', 'updated_at', { unique: false });
    }
    if (!db.objectStoreNames.contains('diagnosis_dict')) {
      const store = db.createObjectStore('diagnosis_dict', { keyPath: 'id' });
      store.createIndex('by_taxonomy', 'taxonomy', { unique: false });
    }
    if (!db.objectStoreNames.contains('sync_meta')) {
      db.createObjectStore('sync_meta', { keyPath: 'key' });
    }
    if (!db.objectStoreNames.contains('local_state')) {
      db.createObjectStore('local_state', { keyPath: 'key' });
    }
  },
};

export function openOsteonDB(dbName = DEFAULT_DB_NAME) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(dbName, SCHEMA_VERSION);

    req.onupgradeneeded = (event) => {
      const db = req.result;
      const oldVersion = event.oldVersion || 0;
      for (let v = oldVersion + 1; v <= SCHEMA_VERSION; v++) {
        if (typeof MIGRATIONS[v] === 'function') {
          MIGRATIONS[v](db, req.transaction);
        }
      }
    };

    req.onsuccess = async () => {
      const db = req.result;
      try {
        await ensureDeviceId(db);
        resolve(db);
      } catch (err) {
        reject(err);
      }
    };

    req.onerror = () => reject(req.error || new Error('فشل فتح قاعدة البيانات المحلية IndexedDB'));
  });
}

export function deleteOsteonDB(dbName) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.deleteDatabase(dbName);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    req.onblocked = () => resolve();
  });
}

export async function requestPersistentStorage() {
  if (navigator.storage && typeof navigator.storage.persist === 'function') {
    try {
      const already = await navigator.storage.persisted();
      if (already) return { supported: true, persisted: true };
      const granted = await navigator.storage.persist();
      return { supported: true, persisted: granted };
    } catch {
      return { supported: true, persisted: false };
    }
  }
  return { supported: false, persisted: false };
}

export async function getMeta(db, key, storeName = 'sync_meta') {
  const tx = db.transaction(storeName, 'readonly');
  const rec = await reqToPromise(tx.objectStore(storeName).get(key));
  return rec ? rec.value : null;
}

export async function setMeta(db, key, value, storeName = 'sync_meta') {
  const tx = db.transaction(storeName, 'readwrite');
  tx.objectStore(storeName).put({
    key,
    value,
    updated_at: new Date().toISOString(),
  });
  await txDone(tx);
  return value;
}

export async function ensureDeviceId(db) {
  let deviceId = await getMeta(db, 'device_id', 'sync_meta');
  if (!deviceId) {
    deviceId = `dev-${generateUUID().slice(0, 8)}`;
    await setMeta(db, 'device_id', deviceId, 'sync_meta');
  }
  return deviceId;
}

export async function getRecord(db, storeName, id) {
  const tx = db.transaction(storeName, 'readonly');
  return reqToPromise(tx.objectStore(storeName).get(id));
}

export async function getAllRecords(db, storeName, { includeDeleted = false } = {}) {
  const tx = db.transaction(storeName, 'readonly');
  const rows = await reqToPromise(tx.objectStore(storeName).getAll());
  if (includeDeleted) return rows;
  return rows.filter((r) => !r.deleted_at);
}

export async function saveRecord(db, storeName, inputData, options = {}) {
  if (!SYNC_STORES.includes(storeName)) {
    throw new Error(`مخزن غير مدعوم للحفظ القياسي: ${storeName}`);
  }

  const phiMode = options.phiMode || 'block';
  const nowISO = options.nowISO || new Date().toISOString();

  let cleanData = { ...inputData };
  if (phiMode === 'block') {
    const scan = scanRecord(cleanData);
    if (scan.hasPHI) {
      throw new PHIViolationError(scan.findings);
    }
  } else if (phiMode === 'redact') {
    cleanData = sanitizeRecord(cleanData);
  }

  const id = cleanData.id || generateUUID();
  const [existing, deviceId, editsBefore] = await Promise.all([
    getRecord(db, storeName, id),
    ensureDeviceId(db),
    getMeta(db, 'edits_since_backup', 'sync_meta'),
  ]);

  if (
    storeName === 'cases' ||
    storeName === 'preop_sheets' ||
    storeName === 'content_items' ||
    storeName === 'research_ideas'
  ) {
    if (!isValidTaxonomy(cleanData.taxonomy)) {
      const hintText = cleanData.diagnosis || cleanData.title || cleanData.procedure || '';
      cleanData.taxonomy = resolveTaxonomy(hintText);
    }
  }

  const record = {
    ...(existing || {}),
    ...cleanData,
    id,
    created_at: existing?.created_at || cleanData.created_at || nowISO,
    updated_at: nowISO,
    deleted_at: null,
    revision: (existing?.revision || 0) + 1,
    device_id: deviceId,
  };

  const tx = db.transaction([storeName, 'sync_meta'], 'readwrite');
  tx.objectStore(storeName).put(record);
  tx.objectStore('sync_meta').put({
    key: 'edits_since_backup',
    value: (typeof editsBefore === 'number' ? editsBefore : 0) + 1,
    updated_at: nowISO,
  });
  await txDone(tx);

  return record;
}

export async function softDeleteRecord(db, storeName, id, options = {}) {
  if (!SYNC_STORES.includes(storeName)) {
    throw new Error(`مخزن غير مدعوم للحذف المنطقي: ${storeName}`);
  }

  const nowISO = options.nowISO || new Date().toISOString();
  const [existing, deviceId, editsBefore] = await Promise.all([
    getRecord(db, storeName, id),
    ensureDeviceId(db),
    getMeta(db, 'edits_since_backup', 'sync_meta'),
  ]);

  if (!existing) return null;

  const tombstone = {
    ...existing,
    deleted_at: nowISO,
    updated_at: nowISO,
    revision: (existing.revision || 0) + 1,
    device_id: deviceId,
  };

  const tx = db.transaction([storeName, 'sync_meta'], 'readwrite');
  tx.objectStore(storeName).put(tombstone);
  tx.objectStore('sync_meta').put({
    key: 'edits_since_backup',
    value: (typeof editsBefore === 'number' ? editsBefore : 0) + 1,
    updated_at: nowISO,
  });
  await txDone(tx);

  return tombstone;
}

export async function getBackupStatus(db, nowDate = new Date()) {
  const [editsSinceBackup, lastBackupAt] = await Promise.all([
    getMeta(db, 'edits_since_backup', 'sync_meta'),
    getMeta(db, 'last_backup_at', 'sync_meta'),
  ]);

  const edits = typeof editsSinceBackup === 'number' ? editsSinceBackup : 0;
  let daysSinceBackup = null;
  if (lastBackupAt) {
    const diffMs = nowDate.getTime() - new Date(lastBackupAt).getTime();
    daysSinceBackup = Math.max(0, Math.floor(diffMs / (1000 * 60 * 60 * 24)));
  }

  const needsByEdits = edits >= BACKUP_THRESHOLDS.MAX_EDITS_WITHOUT_BACKUP;
  const needsByTime =
    daysSinceBackup !== null &&
    daysSinceBackup >= BACKUP_THRESHOLDS.MAX_DAYS_WITHOUT_BACKUP &&
    edits > 0;

  return {
    needsBackup: needsByEdits || needsByTime,
    editsSinceBackup: edits,
    lastBackupAt,
    daysSinceBackup,
    reason: needsByEdits
      ? `تم إجراء ${edits} تعديلات منذ آخر نسخة احتياطية.`
      : needsByTime
        ? `مضى ${daysSinceBackup} أيام منذ آخر نسخة احتياطية.`
        : null,
  };
}

export async function markBackupCompleted(db, nowISO = new Date().toISOString()) {
  const tx = db.transaction('sync_meta', 'readwrite');
  const store = tx.objectStore('sync_meta');
  store.put({ key: 'edits_since_backup', value: 0, updated_at: nowISO });
  store.put({ key: 'last_backup_at', value: nowISO, updated_at: nowISO });
  await txDone(tx);
}

export async function exportRawStores(db) {
  const stores = {};
  for (const name of SYNC_STORES) {
    stores[name] = await getAllRecords(db, name, { includeDeleted: true });
  }
  return stores;
}

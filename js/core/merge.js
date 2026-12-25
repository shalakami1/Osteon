/**
 * Osteon OS — Deterministic Multi-Device Merge Engine
 * Path: js/core/merge.js
 * Guarantees convergent sync across mobile & desktop via UUID + revision + UTC ISO + Tombstone Wins.
 */

import {
  SCHEMA_VERSION,
  SYNC_STORES,
  ensureDeviceId,
  exportRawStores,
  markBackupCompleted,
  txDone,
} from './db.js';
import {
  encryptPayload,
  decryptPayload,
  isEncryptedEnvelope,
} from './crypto.js';

function canonicalStringify(value) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalStringify).join(',')}]`;
  }
  const keys = Object.keys(value).sort();
  return `{${keys
    .map((k) => `${JSON.stringify(k)}:${canonicalStringify(value[k])}`)
    .join(',')}}`;
}

function contentFingerprint(rec) {
  const { revision: _r, updated_at: _u, device_id: _d, ...businessFields } = rec;
  return canonicalStringify(businessFields);
}

function maxISO(a, b) {
  if (!a) return b || new Date().toISOString();
  if (!b) return a;
  return new Date(a).getTime() >= new Date(b).getTime() ? a : b;
}

export function validateImportEnvelope(payload) {
  const errors = [];
  if (!payload || typeof payload !== 'object') {
    return { valid: false, errors: ['الملف المستورد فارغ أو بصيغة غير صالحة.'] };
  }
  if (payload.app !== 'osteon') {
    errors.push('توقيع التطبيق غير مطابق (يجب أن يكون app: "osteon").');
  }
  if (typeof payload.schema_version !== 'number') {
    errors.push('رقم إصدار المخطط (schema_version) مفقود.');
  } else if (payload.schema_version > SCHEMA_VERSION) {
    errors.push(
      `النسخة الاحتياطية من إصدار أحدث (v${payload.schema_version})؛ يرجى تحديث التطبيق أولًا.`
    );
  }
  if (!payload.stores || typeof payload.stores !== 'object') {
    errors.push('كائن المخازن (stores) مفقود داخل النسخة الاحتياطية.');
  } else {
    for (const [storeName, records] of Object.entries(payload.stores)) {
      if (!SYNC_STORES.includes(storeName)) continue;
      if (!Array.isArray(records)) {
        errors.push(`المخزن ${storeName} يجب أن يكون مصفوفة.`);
        continue;
      }
      for (const rec of records) {
        if (!rec || typeof rec !== 'object' || typeof rec.id !== 'string' || !rec.id) {
          errors.push(`يوجد سجل بدون معرف UUID صالح داخل المخزن ${storeName}.`);
          break;
        }
        if (typeof rec.updated_at !== 'string' || Number.isNaN(Date.parse(rec.updated_at))) {
          errors.push(`يوجد سجل بدون توقيت ISO صالح داخل المخزن ${storeName}.`);
          break;
        }
      }
    }
  }

  return { valid: errors.length === 0, errors };
}

export function resolveRecordConflict(localRec, incomingRec) {
  if (!localRec) {
    return {
      action: incomingRec.deleted_at ? 'deleted' : 'inserted',
      winner: { ...incomingRec },
      conflict: null,
    };
  }

  const localRev = Number(localRec.revision || 0);
  const incRev = Number(incomingRec.revision || 0);
  const localDeleted = Boolean(localRec.deleted_at);
  const incDeleted = Boolean(incomingRec.deleted_at);

  if (localDeleted || incDeleted) {
    const mergedRev = Math.max(localRev, incRev);
    const mergedUpdated = maxISO(localRec.updated_at, incomingRec.updated_at);
    const mergedDeletedAt = localDeleted && incDeleted
      ? maxISO(localRec.deleted_at, incomingRec.deleted_at)
      : localDeleted
        ? localRec.deleted_at
        : incomingRec.deleted_at;

    const base = localDeleted ? localRec : incomingRec;
    const winner = {
      ...base,
      deleted_at: mergedDeletedAt,
      updated_at: mergedUpdated,
      revision: mergedRev,
    };

    if (!localDeleted && incDeleted) {
      return { action: 'deleted', winner, conflict: null };
    }
    const needsBump =
      winner.revision !== localRev ||
      winner.updated_at !== localRec.updated_at ||
      winner.deleted_at !== localRec.deleted_at;
    return {
      action: needsBump ? 'updated' : 'unchanged',
      winner,
      conflict: null,
    };
  }

  const sameContent = contentFingerprint(localRec) === contentFingerprint(incomingRec);
  if (sameContent && localRev === incRev && localRec.updated_at === incomingRec.updated_at) {
    return { action: 'unchanged', winner: localRec, conflict: null };
  }

  if (incRev > localRev) {
    return { action: 'updated', winner: { ...incomingRec }, conflict: null };
  }
  if (localRev > incRev) {
    return { action: 'unchanged', winner: localRec, conflict: null };
  }

  const localTime = Date.parse(localRec.updated_at);
  const incTime = Date.parse(incomingRec.updated_at);
  if (incTime > localTime) {
    return { action: 'updated', winner: { ...incomingRec }, conflict: null };
  }
  if (localTime > incTime) {
    return { action: 'unchanged', winner: localRec, conflict: null };
  }

  if (sameContent) {
    return { action: 'unchanged', winner: localRec, conflict: null };
  }

  const localCanon = canonicalStringify(localRec);
  const incCanon = canonicalStringify(incomingRec);
  const incomingWins = incCanon > localCanon;
  const winner = incomingWins ? { ...incomingRec } : { ...localRec };

  return {
    action: incomingWins ? 'updated' : 'unchanged',
    winner,
    conflict: {
      id: localRec.id,
      reason: 'تعارض متزامن بنفس رقم المراجعة والتوقيت — تم حسمه حتميًا للمقارنة',
      chosenSide: incomingWins ? 'incoming' : 'local',
      local: localRec,
      incoming: incomingRec,
    },
  };
}

export function previewMerge(localStores, incomingEnvelope) {
  const validation = validateImportEnvelope(incomingEnvelope);
  if (!validation.valid) {
    throw new Error(`فشل التحقق من الملف المستورد: ${validation.errors.join(' | ')}`);
  }

  const summary = {
    inserted: 0,
    updated: 0,
    deleted: 0,
    unchanged: 0,
    conflicts: 0,
    totalIncoming: 0,
  };

  const perStore = {};
  const mergedStores = {};
  const writesByStore = {};
  const conflictDetails = [];

  for (const storeName of SYNC_STORES) {
    const localList = Array.isArray(localStores[storeName]) ? localStores[storeName] : [];
    const incomingList = Array.isArray(incomingEnvelope.stores[storeName])
      ? incomingEnvelope.stores[storeName]
      : [];

    const localMap = new Map(localList.map((r) => [r.id, r]));
    const storeStats = { inserted: 0, updated: 0, deleted: 0, unchanged: 0, conflicts: 0 };
    const writes = [];

    for (const incRec of incomingList) {
      summary.totalIncoming += 1;
      const localRec = localMap.get(incRec.id);
      const outcome = resolveRecordConflict(localRec, incRec);

      localMap.set(incRec.id, outcome.winner);
      storeStats[outcome.action] += 1;
      summary[outcome.action] += 1;

      if (outcome.action !== 'unchanged') {
        writes.push(outcome.winner);
      }
      if (outcome.conflict) {
        storeStats.conflicts += 1;
        summary.conflicts += 1;
        conflictDetails.push({ store: storeName, ...outcome.conflict });
      }
    }

    perStore[storeName] = storeStats;
    mergedStores[storeName] = Array.from(localMap.values());
    writesByStore[storeName] = writes;
  }

  return { summary, perStore, mergedStores, writesByStore, conflictDetails };
}

export async function exportBackupEnvelope(db, { passphrase = null, markBackedUp = true } = {}) {
  const [deviceId, stores] = await Promise.all([
    ensureDeviceId(db),
    exportRawStores(db),
  ]);

  const exportedAt = new Date().toISOString();
  const envelope = {
    app: 'osteon',
    schema_version: SCHEMA_VERSION,
    exported_at: exportedAt,
    device_id: deviceId,
    stores,
  };

  const output = passphrase ? await encryptPayload(envelope, passphrase) : envelope;

  if (markBackedUp) {
    await markBackupCompleted(db, exportedAt);
  }

  return output;
}

export async function unwrapBackupInput(rawObject, passphrase = null) {
  if (isEncryptedEnvelope(rawObject)) {
    return decryptPayload(rawObject, passphrase);
  }
  return rawObject;
}

export async function executeMerge(db, rawInput, { passphrase = null } = {}) {
  const incomingEnvelope = await unwrapBackupInput(rawInput, passphrase);
  const localSnapshot = await exportRawStores(db);
  const plan = previewMerge(localSnapshot, incomingEnvelope);
  const nowISO = new Date().toISOString();

  const tx = db.transaction([...SYNC_STORES, 'local_state', 'sync_meta'], 'readwrite');

  tx.objectStore('local_state').put({
    key: 'last_pre_merge_snapshot',
    value: { saved_at: nowISO, stores: localSnapshot },
    updated_at: nowISO,
  });

  for (const storeName of SYNC_STORES) {
    const writes = plan.writesByStore[storeName] || [];
    if (writes.length === 0) continue;
    const os = tx.objectStore(storeName);
    for (const rec of writes) {
      os.put(rec);
    }
  }

  tx.objectStore('sync_meta').put({
    key: 'last_merge_at',
    value: nowISO,
    updated_at: nowISO,
  });

  await txDone(tx);

  return {
    mergedAt: nowISO,
    summary: plan.summary,
    perStore: plan.perStore,
    conflictDetails: plan.conflictDetails,
  };
}

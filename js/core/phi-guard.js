/**
 * Osteon OS — Egyptian Clinical PHI Guard (Zero-PHI Protection)
 * Path: js/core/phi-guard.js
 * Detects & optionally redacts accidental patient identifiers before save/export.
 */

const ARABIC_INDIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';

export function normalizeDigits(str) {
  if (typeof str !== 'string') return '';
  let out = '';
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    const idxAr = ARABIC_INDIC_DIGITS.indexOf(ch);
    if (idxAr !== -1) {
      out += String(idxAr);
      continue;
    }
    const idxFa = PERSIAN_DIGITS.indexOf(ch);
    if (idxFa !== -1) {
      out += String(idxFa);
      continue;
    }
    out += ch;
  }
  return out;
}

const PHI_RULES = [
  {
    type: 'national_id',
    labelAr: 'رقم قومي محتمل (14 رقمًا)',
    regex: /(^|[^\d])([23]\d{13})(?=$|[^\d])/g,
    replacement: '$1[REDACTED_ID]',
    extractValue: (m) => m[2],
  },
  {
    type: 'egypt_mobile',
    labelAr: 'رقم موبايل مصري',
    regex: /(^|[^\d])((?:(?:\+|00)20[\s\-.]?0?1[0125]|01[0125])(?:[\s\-.]?\d){8})(?=$|[^\d])/g,
    replacement: '$1[REDACTED_PHONE]',
    extractValue: (m) => m[2],
  },
  {
    type: 'email',
    labelAr: 'بريد إلكتروني',
    regex: /([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/g,
    replacement: '[REDACTED_EMAIL]',
    extractValue: (m) => m[1],
  },
  {
    type: 'mrn_ticket',
    labelAr: 'رقم ملف طبي / تذكرة مستشفى',
    regex: /((?:MRN|File\s*No\.?|Ticket\s*#?|ملف\s*رقم|رقم\s*الملف|رقم\s*التذكرة|تذكرة\s*رقم)\s*[:#\-]?\s*)([A-Za-z0-9\-\/]{3,})/gi,
    replacement: '$1[REDACTED_MRN]',
    extractValue: (m) => m[2],
  },
  {
    type: 'patient_name_label',
    labelAr: 'اسم مريض صريح',
    regex: /((?:اسم\s*المريض|المريضة?|patient(?:\s*name)?)\s*[:\-]\s*)([^\n,;،؛]{2,45})/gi,
    replacement: '$1[REDACTED_NAME]',
    extractValue: (m) => m[2].trim(),
  },
  {
    type: 'courtesy_fullname',
    labelAr: 'اسم شخصي مسبوق بلقب',
    regex: /(^|[\s،,;])((?:أستاذ|الاستاذ|مدام|الحاج|الحاجة|Mr\.|Mrs\.|Ms\.)\s+[\u0600-\u06FFa-zA-Z]{2,}(?:\s+[\u0600-\u06FFa-zA-Z]{2,}){1,3})/g,
    replacement: '$1[REDACTED_NAME]',
    extractValue: (m) => m[2].trim(),
  },
];

export function scanText(text) {
  if (typeof text !== 'string' || !text.trim()) {
    return { hasPHI: false, findings: [] };
  }

  const normalized = normalizeDigits(text);
  const findings = [];

  for (const rule of PHI_RULES) {
    rule.regex.lastIndex = 0;
    let match;
    while ((match = rule.regex.exec(normalized)) !== null) {
      const val = rule.extractValue(match);
      const maskedSnippet =
        val.length > 6 ? `${val.slice(0, 2)}***${val.slice(-2)}` : '***';
      findings.push({
        type: rule.type,
        labelAr: rule.labelAr,
        snippet: maskedSnippet,
      });
    }
  }

  return { hasPHI: findings.length > 0, findings };
}

export function redactText(text) {
  if (typeof text !== 'string' || !text) return text;
  let result = normalizeDigits(text);
  for (const rule of PHI_RULES) {
    rule.regex.lastIndex = 0;
    result = result.replace(rule.regex, rule.replacement);
  }
  return result;
}

const DEFAULT_SKIP_FIELDS = new Set([
  'id',
  'uuid',
  'taxonomy',
  'created_at',
  'updated_at',
  'deleted_at',
  'revision',
  'device_id',
  'supervisor',
  'drive_url',
  'reference_url',
]);

export function scanRecord(record, options = {}) {
  const skipFields = new Set([
    ...DEFAULT_SKIP_FIELDS,
    ...(options.skipFields || []),
  ]);
  const findings = [];

  function walk(obj, pathPrefix = '') {
    if (!obj || typeof obj !== 'object') return;
    if (Array.isArray(obj)) {
      obj.forEach((item, idx) => {
        if (typeof item === 'string') {
          const res = scanText(item);
          if (res.hasPHI) {
            res.findings.forEach((f) =>
              findings.push({ ...f, field: `${pathPrefix}[${idx}]` })
            );
          }
        } else if (item && typeof item === 'object') {
          walk(item, `${pathPrefix}[${idx}]`);
        }
      });
      return;
    }

    for (const [key, value] of Object.entries(obj)) {
      if (skipFields.has(key)) continue;
      const fullPath = pathPrefix ? `${pathPrefix}.${key}` : key;
      if (typeof value === 'string') {
        const res = scanText(value);
        if (res.hasPHI) {
          res.findings.forEach((f) => findings.push({ ...f, field: fullPath }));
        }
      } else if (value && typeof value === 'object') {
        walk(value, fullPath);
      }
    }
  }

  walk(record);
  return { hasPHI: findings.length > 0, findings };
}

export function sanitizeRecord(record, options = {}) {
  const skipFields = new Set([
    ...DEFAULT_SKIP_FIELDS,
    ...(options.skipFields || []),
  ]);

  function cloneAndClean(val) {
    if (Array.isArray(val)) {
      return val.map((item) =>
        typeof item === 'string' ? redactText(item) : cloneAndClean(item)
      );
    }
    if (val && typeof val === 'object') {
      const out = {};
      for (const [k, v] of Object.entries(val)) {
        if (skipFields.has(k)) {
          out[k] = v;
        } else if (typeof v === 'string') {
          out[k] = redactText(v);
        } else if (v && typeof v === 'object') {
          out[k] = cloneAndClean(v);
        } else {
          out[k] = v;
        }
      }
      return out;
    }
    return val;
  }

  return cloneAndClean(record);
}

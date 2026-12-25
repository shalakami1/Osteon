/**
 * Osteon OS — Fan-Out Prompt Engine, Exporters (Anki/eLogbook/JSON), Rollback & Voice
 * Path: js/modules/fanout.js
 */

import { redactText } from '../core/phi-guard.js';
import {
  TAXONOMY_LIST,
  TAXONOMY_MAP,
  SURGICAL_ROLES,
  CONTENT_PILLARS,
} from '../core/taxonomy.js';
import { SYNC_STORES, getRecord, txDone } from '../core/db.js';

export async function copyToClipboard(text) {
  if (navigator.clipboard && window.isSecureContext) {
    await navigator.clipboard.writeText(text);
    return true;
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  const ok = document.execCommand('copy');
  document.body.removeChild(ta);
  return ok;
}

export function triggerDownload(content, filename, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function csvCell(value, delimiter = ';') {
  const str = String(value ?? '').replace(/\r?\n/g, ' ').trim();
  if (str.includes(delimiter) || str.includes('"')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildCasePrompt(caseRec, targetGem) {
  const tax = TAXONOMY_MAP[caseRec.taxonomy] || TAXONOMY_MAP['00-INBOX'];
  const roleObj = SURGICAL_ROLES.find((r) => r.id === caseRec.role);
  const dx = redactText(caseRec.diagnosis || 'حالة عظام غير محددة');
  const proc = redactText(caseRec.procedure || 'غير محدد');
  const q = redactText(caseRec.study_question || '');
  const watch = redactText(caseRec.watch_out || '');
  const xray = redactText(caseRec.xray_note || '');

  if (targetGem === 'viva') {
    return [
      `[Osteon Viva Session | ${tax.code}]`,
      `ابدأ معي جلسة محاكاة استشاري (Viva Simulator) من الأساسيات حتى مستوى Consultant Challenge في الموضوع التالي:`,
      `- التشخيص: ${dx}`,
      `- الإجراء الجراحي: ${proc}`,
      xray ? `- ملاحظة الأشعة (منزوعة الهوية): ${xray}` : '',
      q ? `- سؤال يشغلني وأريد اختباره ضمن الجلسة: ${q}` : '',
      `اطرح سؤالًا واحدًا فقط في كل رسالة وانتظر إجابتي.`,
    ]
      .filter(Boolean)
      .join('\n');
  }

  if (targetGem === 'preop') {
    return [
      `[Osteon Pre-op Prep | ${tax.code}]`,
      `جهّز لي Pre-op Revision Sheet كامل وفق قالب Osteon للعملية التالية:`,
      `- التشخيص: ${dx}`,
      `- الإجراء المقترح: ${proc}`,
      `- نوع الإصابة/الجانب: ${caseRec.injury_type || 'غير محدد'} | ${caseRec.side || 'غير محدد'}`,
      watch ? `- نقطة أريد التركيز عليها: ${watch}` : '',
      `تأكد من إدراج قسم Implants & Trays Checklist وخطة Bailout Plan و5 أسئلة متوقعة من الاستشاري.`,
    ]
      .filter(Boolean)
      .join('\n');
  }

  if (targetGem === 'reel') {
    return [
      `[Osteon Brand Studio | ${tax.code}]`,
      `حوّل الفكرة التثقيفية العامة التالية (منزوعة الهوية تمامًا) إلى سكريبت Reel مدته 45 ثانية باللهجة المصرية المنقحة وفق ضوابط الإعلان الطبي:`,
      `- الموضوع الطبي العام: ${dx}`,
      caseRec.reel_idea
        ? `- زاوية الفكرة المقترحة: ${redactText(caseRec.reel_idea)}`
        : `- الزاوية: تصحيح مفهوم خاطئ شائع أو توعية مبسطة للمريض حول هذه الحالة.`,
      `أخرج لي: بيانات البطاقة + 3 خيارات Hook + السكريبت + التوجيه البصري + الـ Caption.`,
    ].join('\n');
  }

  return [
    `[Osteon Research Lab | ${tax.code}]`,
    `انطلاقًا من الملاحظة السريرية التالية خلال المرور (دوري: ${roleObj ? roleObj.en : 'Resident'}):`,
    `- الموضوع: ${dx} — الإجراء: ${proc}`,
    q ? `- النقطة البحثية أو الجدل العلمي: ${q}` : '',
    `اقترح عليّ 3 أسئلة بحثية محددة بصيغة PICO قابلة للتنفيذ لطبيب مقيم، مع معادلة بحث PubMed دقيقة (MeSH + Keywords) دون اختلاق أي مراجع.`,
  ]
    .filter(Boolean)
    .join('\n');
}

export function buildResearchPrompt(idea) {
  const tax = TAXONOMY_MAP[idea.taxonomy] || TAXONOMY_MAP['00-INBOX'];
  return [
    `[Osteon Research Lab | ${tax.code} | Stage: ${idea.stage || 'idea'}]`,
    `عنوان الفكرة البحثية: ${redactText(idea.title || '')}`,
    idea.pico ? `مسودة PICO:\n${redactText(idea.pico)}` : '',
    idea.notes ? `ملاحظات إضافية:\n${redactText(idea.notes)}` : '',
    `ساعدني في تنقيح سؤال PICO واقتراح تصميم الدراسة الأنسب ومعادلة بحث PubMed الدقيقة وجدول استخراج البيانات (دون اختلاق مراجع أو إحصائيات).`,
  ]
    .filter(Boolean)
    .join('\n\n');
}

export function buildContentPrompt(item) {
  const tax = TAXONOMY_MAP[item.taxonomy] || TAXONOMY_MAP['00-INBOX'];
  const pillar = CONTENT_PILLARS.find((p) => p.id === item.pillar);
  return [
    `[Osteon Brand Studio | ${tax.code}]`,
    `جهّز سكريبت كامل باللهجة المصرية المنقحة وبطاقة إنتاج للمحتوى التالي:`,
    `- العنوان/الفكرة: ${redactText(item.title || '')}`,
    `- المحور: ${pillar ? `${pillar.ar} (${pillar.en})` : 'Medical Education'}`,
    `- النوع: ${item.format || 'Reel'}`,
    item.hook ? `- مسودة Hook مبدئية: ${redactText(item.hook)}` : '',
    item.script ? `- نقاط أريد تغطيتها: ${redactText(item.script)}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export function buildMonthlyDigestPrompt({ cases, contentItems, researchIdeas, preops }) {
  const now = new Date();
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  const recentCases = cases.filter((c) => new Date(c.date || c.created_at) >= thirtyDaysAgo);

  const taxCounts = {};
  const roleCounts = { observed: 0, assisted: 0, supervised: 0, independent: 0 };
  const openQuestions = [];

  for (const c of recentCases) {
    taxCounts[c.taxonomy] = (taxCounts[c.taxonomy] || 0) + 1;
    if (roleCounts[c.role] !== undefined) roleCounts[c.role] += 1;
    if (c.study_question && !c.anki_exported) {
      openQuestions.push(`- [${c.taxonomy}] ${redactText(c.diagnosis)}: ${redactText(c.study_question)}`);
    }
  }

  const taxLines = TAXONOMY_LIST.filter((t) => t.code !== '00-INBOX').map(
    (t) => `- ${t.code} (${t.ar}): ${taxCounts[t.code] || 0} حالة`
  );

  const published = contentItems.filter((i) => i.status === 'published');
  const totalSaves = published.reduce((s, i) => s + Number(i.metric_saves || 0), 0);
  const totalDms = published.reduce((s, i) => s + Number(i.metric_dms || 0), 0);
  const totalBookings = published.reduce((s, i) => s + Number(i.metric_bookings || 0), 0);

  return [
    `[Osteon Monthly Performance & Gap Analysis — آخر 30 يومًا]`,
    `أنا طبيب مقيم سنة ثانية جراحة عظام. حلّل ملخص أدائي الشهري التالي (منزوع الهوية) وحدد الفجوات وخطة الشهر القادم:`,
    ``,
    `1) التعرض الجراحي والإكلينيكي (إجمالي ${recentCases.length} حالة | إجمالي أوراق التحضير: ${preops.length}):`,
    ...taxLines,
    `توزيع الدور الجراحي: مشاهدة (${roleCounts.observed}) | مساعد (${roleCounts.assisted}) | تحت إشراف (${roleCounts.supervised}) | مستقل (${roleCounts.independent})`,
    ``,
    `2) أسئلة مذاكرة معلقة (${openQuestions.length}):`,
    ...(openQuestions.length ? openQuestions.slice(0, 12) : ['- لا توجد أسئلة معلقة حاليًا.']),
    ``,
    `3) أداء المحتوى الطبي (OrthoBrand Studio):`,
    `- المنشورات المنشورة: ${published.length} | إجمالي الحفظ (Saves): ${totalSaves} | رسائل DM: ${totalDms} | الحجوزات الناتجة: ${totalBookings}`,
    `- أفكار الأبحاث النشطة: ${researchIdeas.length}`,
    ``,
    `المطلوب منك في 4 نقاط عملية مختصرة:`,
    `1. التخصصات الفرعية التي فيها فجوة تعرض وتحتاج تركيزًا الشهر القادم.`,
    `2. خطة مذاكرة عملية لـ 4 أسابيع مرتبطة بأسئلتي المعلقة.`,
    `3. اقتراح مهارة جراحية أنتقل فيها من Assisted إلى Supervised.`,
    `4. تقييم تحويل المحتوى لحجوزات واقتراح 3 أفكار Reels ليوم التصوير القادم.`,
  ].join('\n');
}

export function exportAnkiCSV(cases, { onlyUnexported = false } = {}) {
  const rows = cases.filter(
    (c) =>
      c.study_question &&
      c.study_question.trim() &&
      (!onlyUnexported || !c.anki_exported)
  );
  if (rows.length === 0) return { count: 0 };

  const lines = ['Front;Back;Tags'];
  for (const c of rows) {
    const tax = TAXONOMY_MAP[c.taxonomy] || TAXONOMY_MAP['00-INBOX'];
    const front = `[${redactText(c.diagnosis)}] ${redactText(c.study_question)}`;
    const backParts = [
      c.procedure ? `الإجراء: ${redactText(c.procedure)}` : '',
      c.watch_out ? `احذر من (Pitfall): ${redactText(c.watch_out)}` : '',
      c.xray_note ? `ملاحظة الأشعة: ${redactText(c.xray_note)}` : '',
    ].filter(Boolean);
    const back = backParts.join(' | ') || 'راجع الملخص والمرجع المعتمد (AO / AAOS).';
    lines.push(`${csvCell(front)};${csvCell(back)};${csvCell(tax.ankiTag)}`);
  }

  const stamp = new Date().toISOString().slice(0, 10);
  triggerDownload('\uFEFF' + lines.join('\n'), `osteon-anki-${stamp}.csv`, 'text/csv;charset=utf-8;');
  return { count: rows.length, exportedIds: rows.map((r) => r.id) };
}

export function exportLogbookCSV(cases) {
  if (!cases.length) return { count: 0 };
  const headers = [
    'Date',
    'Taxonomy',
    'Diagnosis',
    'Side',
    'Injury_Type',
    'Procedure',
    'Role',
    'Supervisor',
    'Implant',
    'Watch_Out_For',
  ];
  const lines = [headers.join(',')];
  for (const c of cases) {
    const row = [
      c.date || c.created_at.slice(0, 10),
      c.taxonomy,
      redactText(c.diagnosis || ''),
      c.side || '',
      c.injury_type || '',
      redactText(c.procedure || ''),
      c.role || '',
      c.supervisor || '',
      redactText(c.implant || ''),
      redactText(c.watch_out || ''),
    ].map((cell) => csvCell(cell, ','));
    lines.push(row.join(','));
  }
  const stamp = new Date().toISOString().slice(0, 10);
  triggerDownload('\uFEFF' + lines.join('\n'), `osteon-elogbook-${stamp}.csv`, 'text/csv;charset=utf-8;');
  return { count: cases.length };
}

export function downloadBackupJSON(envelope, isEncrypted = false) {
  const stamp = new Date().toISOString().slice(0, 10);
  const suffix = isEncrypted ? '-encrypted' : '';
  const filename = `osteon-backup-${stamp}${suffix}.json`;
  triggerDownload(JSON.stringify(envelope, null, 2), filename, 'application/json;charset=utf-8;');
  return filename;
}

export async function restorePreMergeRollback(db) {
  const snapRecord = await getRecord(db, 'local_state', 'last_pre_merge_snapshot');
  if (!snapRecord || !snapRecord.value || !snapRecord.value.stores) {
    throw new Error('لا توجد لقطة استرجاع متاحة قبل آخر عملية دمج.');
  }
  const snapshotStores = snapRecord.value.stores;
  const tx = db.transaction([...SYNC_STORES, 'local_state'], 'readwrite');
  for (const storeName of SYNC_STORES) {
    const os = tx.objectStore(storeName);
    os.clear();
    const list = Array.isArray(snapshotStores[storeName]) ? snapshotStores[storeName] : [];
    for (const rec of list) {
      os.put(rec);
    }
  }
  tx.objectStore('local_state').delete('last_pre_merge_snapshot');
  await txDone(tx);
  return { restoredFrom: snapRecord.value.saved_at };
}

export function startVoiceDictation({ lang = 'ar-EG', onResult, onError, onEnd }) {
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRec) {
    if (onError) onError('الإملاء الصوتي غير مدعوم في هذا المتصفح (جرّب Chrome على أندرويد أو اللابتوب).');
    return null;
  }
  const recognition = new SpeechRec();
  recognition.lang = lang;
  recognition.interimResults = false;
  recognition.maxAlternatives = 1;

  recognition.onresult = (event) => {
    const transcript = event.results?.[0]?.[0]?.transcript || '';
    if (transcript && onResult) onResult(transcript);
  };
  recognition.onerror = (event) => {
    if (onError) onError(`تعذّر الإملاء الصوتي (${event.error || 'خطأ غير معروف'}).`);
  };
  recognition.onend = () => {
    if (onEnd) onEnd();
  };

  recognition.start();
  return recognition;
}

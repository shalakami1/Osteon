/**
 * Osteon OS — Final Unified Main PWA Controller (v1.4.0)
 * Path: js/app.js
 * Integrates Core + Pocket Cards + Batches A, B & C cleanly with zero manual patching.
 */

import {
  TAXONOMY_LIST,
  TAXONOMY_MAP,
  SURGICAL_ROLES,
  ANATOMICAL_SIDES,
  CONTENT_PILLARS,
  CONTENT_STATUSES,
  searchDiagnoses,
  resolveTaxonomy,
  buildReferenceLinks,
} from './core/taxonomy.js';

import { hashPin, verifyPin, isEncryptedEnvelope } from './core/crypto.js';
import {
  openOsteonDB,
  requestPersistentStorage,
  getMeta,
  setMeta,
  getAllRecords,
  getRecord,
  saveRecord,
  softDeleteRecord,
  getBackupStatus,
  exportRawStores,
  PHIViolationError,
} from './core/db.js';

import {
  exportBackupEnvelope,
  unwrapBackupInput,
  previewMerge,
  executeMerge,
} from './core/merge.js';

import {
  POCKET_CARDS,
  SURGICAL_APPROACHES,
  OR_CHECKLISTS,
  computeMirelsScore,
  computeTlicsScore,
  computeKocherScore,
  computeMessScore,
  computePedsOrthoDosing,
} from './data/pocket-cards.js';

import {
  copyToClipboard,
  buildCasePrompt,
  buildResearchPrompt,
  buildContentPrompt,
  buildMonthlyDigestPrompt,
  exportAnkiCSV,
  exportLogbookCSV,
  downloadBackupJSON,
  restorePreMergeRollback,
  startVoiceDictation,
} from './modules/fanout.js';

import { renderErToolsView, handleErInteraction } from './modules/er-tools.js';
import { renderCompetencyView, copyCompetencyGapPrompt, updateCompetencyTarget } from './modules/competency.js';
import { renderOsceBasicView, handleOsceInteraction } from './modules/osce-basic.js';
import { renderStatPickerView, handleStatInteraction } from './modules/stat-picker.js';
import { renderPatientEduView, handlePatientEduInteraction } from './modules/patient-edu.js';
import { renderGoniometerView, handleGoniometerInteraction, wipeGoniometerMemory } from './modules/goniometer.js';
import { renderImplantsBailoutView, handleImplantsInteraction, setImplantsQuickFilter } from './modules/implants-bailout.js';
import { bindCommandPaletteEvents } from './modules/command-palette.js';

// ---------- Global Reactive App State ----------
const state = {
  db: null,
  mode: 'hospital',
  subtab: {
    hospital: 'logbook', // logbook | er_tools | preop | pocket
    study: 'questions',  // questions | competency | osce | research | library
    content: 'pipeline', // pipeline | patient_edu | analytics
  },
  pocketSection: 'classifications', // classifications | approaches | goniometer | implants | calculators | checklists
  pocketQuery: '',
  researchSub: 'ideas', // ideas | stats
  theme: 'dark',
  dayMode: 'regular',
  gracefulReset: false,
  searchQuery: '',
  filterTaxonomy: 'ALL',
  filterRole: 'ALL',
  filterContentStatus: 'ALL',
  filterContentPillar: 'ALL',
  cases: [],
  preops: [],
  shifts: [],
  contentItems: [],
  researchIdeas: [],
  driveLinks: {},
  competencyTargets: {},
  backupStatus: { needsBackup: false, editsSinceBackup: 0 },
  hasRollback: false,
  pinHash: null,
  waitingWorker: null,
  pendingImport: null,
};

// ---------- Helpers ----------
function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function todayISO() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

function showToast(message) {
  const container = document.getElementById('toastContainer');
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => el.remove(), 3000);
}

function roleLabel(id) { return SURGICAL_ROLES.find((x) => x.id === id)?.ar || id || '—'; }
function sideLabel(id) { return ANATOMICAL_SIDES.find((x) => x.id === id)?.ar || id || '—'; }
function pillarLabel(id) { return CONTENT_PILLARS.find((x) => x.id === id)?.ar || id || '—'; }
function statusLabel(id) { return CONTENT_STATUSES.find((x) => x.id === id)?.ar || id || '—'; }
function taxBadge(code) {
  const t = TAXONOMY_MAP[code] || TAXONOMY_MAP['00-INBOX'];
  return `<span class="pill ltr" style="border-color:${t.color}; color:${t.color}">${esc(t.code)}</span>`;
}

// ---------- Data Loading ----------
async function refreshData() {
  const [cases, preops, shifts, contentItems, researchIdeas, backupStatus, snap] =
    await Promise.all([
      getAllRecords(state.db, 'cases'),
      getAllRecords(state.db, 'preop_sheets'),
      getAllRecords(state.db, 'shifts'),
      getAllRecords(state.db, 'content_items'),
      getAllRecords(state.db, 'research_ideas'),
      getBackupStatus(state.db),
      getRecord(state.db, 'local_state', 'last_pre_merge_snapshot'),
    ]);

  state.cases = cases.sort((a, b) => (b.date || b.created_at).localeCompare(a.date || a.created_at));
  state.preops = preops.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  state.shifts = shifts.sort((a, b) => (b.date || b.created_at).localeCompare(a.date || a.created_at));
  state.contentItems = contentItems.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  state.researchIdeas = researchIdeas.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  state.backupStatus = backupStatus;
  state.hasRollback = Boolean(snap && snap.value);
}

async function loadLocalPreferences() {
  const [theme, dayMode, graceful, pinHash, driveLinks, compTargets] = await Promise.all([
    getMeta(state.db, 'theme', 'local_state'),
    getMeta(state.db, 'day_mode', 'local_state'),
    getMeta(state.db, 'graceful_reset', 'local_state'),
    getMeta(state.db, 'pin_hash', 'local_state'),
    getMeta(state.db, 'drive_links', 'local_state'),
    getMeta(state.db, 'competency_targets', 'local_state'),
  ]);
  state.theme = theme || 'dark';
  state.dayMode = dayMode || 'regular';
  state.gracefulReset = Boolean(graceful);
  state.pinHash = pinHash || null;
  state.driveLinks = driveLinks || {};
  state.competencyTargets = compTargets || {};

  document.documentElement.setAttribute('data-theme', state.theme);
  document.getElementById('dayModeSelect').value = state.dayMode;
  document.getElementById('gracefulBtn').classList.toggle('active', state.gracefulReset);
}

// ---------- Service Worker ----------
function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker
    .register('./sw.js')
    .then((reg) => {
      if (reg.waiting) {
        state.waitingWorker = reg.waiting;
        renderBanners();
      }
      reg.addEventListener('updatefound', () => {
        const nw = reg.installing;
        if (!nw) return;
        nw.addEventListener('statechange', () => {
          if (nw.state === 'installed' && navigator.serviceWorker.controller) {
            state.waitingWorker = nw;
            renderBanners();
          }
        });
      });
    })
    .catch(() => {});

  navigator.serviceWorker.addEventListener('controllerchange', () => window.location.reload());
}

// ---------- Banners & Chrome ----------
function renderBanners() {
  const host = document.getElementById('bannersArea');
  const parts = [];
  if (state.waitingWorker) {
    parts.push(`<div class="banner banner-emerald"><span>تحديث جديد لتطبيق Osteon جاهز للتفعيل بأمان دون مساس ببياناتك.</span><button class="btn btn-primary" data-action="apply-sw-update">تحديث الآن</button></div>`);
  }
  if (state.backupStatus.needsBackup) {
    parts.push(`<div class="banner banner-amber"><span>🛡️ حارس النسخ الاحتياطي: ${esc(state.backupStatus.reason)}</span><button class="btn btn-amber" data-action="quick-backup">نسخ احتياطي الآن (JSON)</button></div>`);
  }
  if (state.gracefulReset || state.dayMode === 'post_call') {
    parts.push(`<div class="banner banner-sky"><span>🔋 ${state.dayMode === 'post_call' ? 'وضع ما بعد النوبتجية (Post-Call)' : 'وضع التعافي نشط'}: تم تخفيف ضغط المذاكرة والمحتوى تلقائيًا.</span><button class="btn" data-action="toggle-graceful">إنهاء التعافي</button></div>`);
  }
  host.innerHTML = parts.join('');
}

function updateModeChrome() {
  document.documentElement.setAttribute('data-mode', state.mode);
  document.querySelectorAll('[data-set-mode]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.setMode === state.mode);
  });
  const fabLabel = document.getElementById('fabLabel');
  if (state.mode === 'hospital') fabLabel.textContent = 'تسجيل حالة (45ث)';
  else if (state.mode === 'study') fabLabel.textContent = 'إضافة فكرة بحثية';
  else fabLabel.textContent = 'فكرة محتوى جديدة';
}

function renderMain() {
  updateModeChrome();
  renderBanners();
  const root = document.getElementById('mainView');
  if (state.mode === 'hospital') root.innerHTML = renderHospitalView();
  else if (state.mode === 'study') root.innerHTML = renderStudyView();
  else root.innerHTML = renderContentView();
}

// ---------- MODE 1: HOSPITAL & OR ----------
function renderHospitalView() {
  const activeSub = state.subtab.hospital;
  const subtabsHtml = `
    <div class="subtabs">
      <button class="subtab ${activeSub === 'logbook' ? 'active' : ''}" data-subtab="logbook">سجل الحالات (${state.cases.length})</button>
      <button class="subtab ${activeSub === 'er_tools' ? 'active' : ''}" data-subtab="er_tools">🚨 طوارئ وتسليم (SBAR/ER)</button>
      <button class="subtab ${activeSub === 'preop' ? 'active' : ''}" data-subtab="preop">تحضير العمليات (${state.preops.length})</button>
      <button class="subtab ${activeSub === 'pocket' ? 'active' : ''}" data-subtab="pocket">بطاقات الجيب والمنقلة</button>
    </div>
  `;
  if (activeSub === 'er_tools') return subtabsHtml + renderErToolsView();
  if (activeSub === 'preop') return subtabsHtml + renderPreopTab();
  if (activeSub === 'pocket') return subtabsHtml + renderPocketTab();
  return subtabsHtml + renderLogbookTab();
}

function renderLogbookTab() {
  const incompleteCount = state.cases.filter((c) => c.needs_completion).length;
  const supervisedPlus = state.cases.filter((c) => c.role === 'supervised' || c.role === 'independent').length;
  const nextShift = state.shifts[0];

  const q = state.searchQuery.trim().toLowerCase();
  const filtered = state.cases.filter((c) => {
    if (state.filterTaxonomy !== 'ALL' && c.taxonomy !== state.filterTaxonomy) return false;
    if (state.filterRole !== 'ALL' && c.role !== state.filterRole) return false;
    if (q) {
      const hay = `${c.diagnosis || ''} ${c.procedure || ''} ${c.study_question || ''} ${c.supervisor || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const taxOptions = TAXONOMY_LIST.map((t) => `<option value="${t.code}" ${state.filterTaxonomy === t.code ? 'selected' : ''}>${t.code} — ${t.ar}</option>`).join('');
  const roleOptions = SURGICAL_ROLES.map((r) => `<option value="${r.id}" ${state.filterRole === r.id ? 'selected' : ''}>${r.ar}</option>`).join('');

  const shiftCard = `
    <div class="card" style="margin-bottom:12px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
      <div>
        <div style="font-weight:700; font-size:0.92rem;">🏥 الشفت القادم (Resident Command)</div>
        <div style="font-size:0.82rem; color:var(--muted);">
          ${nextShift ? `<span class="ltr">${esc(nextShift.date)}</span> — ${esc(nextShift.type || 'نوبتجية')} (${esc(nextShift.unit || 'العظام')})` : 'لم تسجل شفت قادم بعد.'}
        </div>
      </div>
      <div style="display:flex; gap:6px; flex-wrap:wrap;">
        <button class="btn" data-action="open-shift-modal">تسجيل شفت</button>
        <button class="btn btn-primary" data-action="prepare-shift">Prepare Next Shift</button>
      </div>
    </div>
  `;

  const kpis = `
    <div class="kpi-grid">
      <div class="kpi-card"><div class="kpi-val ltr">${state.cases.length}</div><div class="kpi-lbl">إجمالي الحالات المسجلة</div></div>
      <div class="kpi-card"><div class="kpi-val ltr">${supervisedPlus}</div><div class="kpi-lbl">تنفيذ تحت إشراف / مستقل</div></div>
      <div class="kpi-card"><div class="kpi-val ltr" style="color:var(--amber)">${incompleteCount}</div><div class="kpi-lbl">بانتظار «أكمل لاحقًا»</div></div>
      <div class="kpi-card"><div class="kpi-val ltr" style="color:var(--sky)">${state.preops.length}</div><div class="kpi-lbl">أوراق تحضير عمليات</div></div>
    </div>
  `;

  const toolbar = `
    <div class="toolbar">
      <input class="input" id="searchInput" placeholder="ابحث بالتشخيص، العملية، أو الاستشاري..." value="${esc(state.searchQuery)}" />
      <select class="select" id="filterTaxSelect"><option value="ALL">كل التخصصات (9)</option>${taxOptions}</select>
      <select class="select" id="filterRoleSelect"><option value="ALL">كل الأدوار</option>${roleOptions}</select>
      <button class="btn" data-action="print-logbook">طباعة eLogbook A4</button>
    </div>
  `;

  if (!filtered.length) {
    return `${shiftCard}${kpis}${toolbar}
      <div class="empty-state">
        <p style="margin:0 0 10px;">لا توجد حالات مطابقة بعد. ابدأ بتسجيل أول حالة تعليمية في أقل من 45 ثانية.</p>
        <button class="btn btn-primary" data-action="open-case-modal">+ تسجيل حالة الآن</button>
      </div>`;
  }

  const cardsHtml = filtered.map((c) => {
    const links = buildReferenceLinks(c.diagnosis);
    return `
    <article class="card">
      <div class="card-head">
        <h3 class="card-title bidi" dir="auto">${esc(c.diagnosis)}</h3>
        <span class="pill ltr">${esc(c.date || c.created_at.slice(0, 10))}</span>
      </div>
      <div class="meta-row">
        ${taxBadge(c.taxonomy)}
        <span class="pill pill-emerald">${esc(roleLabel(c.role))}</span>
        <span class="pill">${esc(sideLabel(c.side))}</span>
        ${c.injury_type ? `<span class="pill">${esc(c.injury_type)}</span>` : ''}
        ${c.needs_completion ? `<span class="pill pill-amber">أكمل لاحقًا</span>` : ''}
      </div>
      ${c.procedure ? `<div class="info-box"><strong>الإجراء الجراحي والزرعة</strong><div dir="auto">${esc(c.procedure)}${c.implant ? ` — <span class="ltr">${esc(c.implant)}</span>` : ''}</div></div>` : ''}
      ${c.study_question ? `<div class="info-box"><strong>سؤال المذاكرة</strong><div dir="auto">${esc(c.study_question)}</div></div>` : ''}
      ${c.watch_out ? `<div class="info-box" style="border-right:3px solid var(--amber);"><strong>احذر من (Watch Out For)</strong><div dir="auto">${esc(c.watch_out)}</div></div>` : ''}
      ${c.xray_note ? `<div class="info-box"><strong>ملاحظة الأشعة</strong><div dir="auto">${esc(c.xray_note)}</div></div>` : ''}
      ${c.supervisor ? `<div style="font-size:0.78rem; color:var(--muted); margin-top:6px;">المشرف: ${esc(c.supervisor)}</div>` : ''}
      <div class="card-actions">
        <button class="btn" data-action="edit-case" data-id="${c.id}">تعديل / إكمال</button>
        <button class="btn" data-action="copy-case-prompt" data-gem="viva" data-id="${c.id}">نسخ لـ Viva</button>
        <button class="btn" data-action="copy-case-prompt" data-gem="preop" data-id="${c.id}">نسخ لـ Pre-op</button>
        <button class="btn" data-action="case-to-reel" data-id="${c.id}">تحويل لـ Reel</button>
        ${links ? `<a class="btn" href="${links.ao}" target="_blank" rel="noopener">AO Ref ↗</a>` : ''}
        <button class="btn btn-danger" data-action="delete-record" data-store="cases" data-id="${c.id}">حذف</button>
      </div>
    </article>`;
  }).join('');

  return `${shiftCard}${kpis}${toolbar}<div class="card-grid">${cardsHtml}</div>`;
}

function renderPreopTab() {
  const headerBar = `
    <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:12px;">
      <div style="font-size:0.86rem; color:var(--muted);">أوراق مراجعة ما قبل العمليات — تعمل 100% بدون إنترنت وقابلة للطباعة كـ PDF.</div>
      <button class="btn btn-primary" data-action="open-preop-modal">+ ورقة تحضير عملية جديدة</button>
    </div>
  `;
  if (!state.preops.length) {
    return `${headerBar}<div class="empty-state"><p style="margin:0 0 10px;">لا توجد أوراق Pre-op محفوظة بعد.</p><button class="btn btn-primary" data-action="open-preop-modal">+ إنشاء أول Pre-op Sheet</button></div>`;
  }
  const cards = state.preops.map((p) => `
    <article class="card">
      <div class="card-head"><h3 class="card-title" dir="auto">${esc(p.title)}</h3>${taxBadge(p.taxonomy)}</div>
      ${p.anatomy ? `<div class="info-box"><strong>التشريح ومناطق الخطر</strong><div dir="auto">${esc(p.anatomy)}</div></div>` : ''}
      ${p.approach ? `<div class="info-box"><strong>المدخل الجراحي ووضع المريض</strong><div dir="auto">${esc(p.approach)}</div></div>` : ''}
      ${p.implants ? `<div class="info-box" style="border-right:3px solid var(--emerald);"><strong>Implants & Trays Checklist</strong><div dir="auto">${esc(p.implants)}</div></div>` : ''}
      ${p.bailout ? `<div class="info-box" style="border-right:3px solid var(--red);"><strong>الخطة البديلة (Bailout Plan)</strong><div dir="auto">${esc(p.bailout)}</div></div>` : ''}
      ${p.questions ? `<div class="info-box"><strong>أسئلة الاستشاري المتوقعة</strong><div dir="auto">${esc(p.questions)}</div></div>` : ''}
      <div class="card-actions">
        <button class="btn" data-action="edit-preop" data-id="${p.id}">تعديل</button>
        <button class="btn btn-primary" data-action="print-preop" data-id="${p.id}">طباعة / PDF A4</button>
        <button class="btn btn-danger" data-action="delete-record" data-store="preop_sheets" data-id="${p.id}">حذف</button>
      </div>
    </article>`).join('');
  return `${headerBar}<div class="card-grid">${cards}</div>`;
}

function renderPocketTab() {
  const sec = state.pocketSection;
  const subNav = `
    <div style="display:flex; gap:6px; flex-wrap:wrap; margin-bottom:12px;">
      <button class="btn ${sec === 'classifications' ? 'btn-primary' : ''}" data-pocket-sec="classifications">التصنيفات الـ 15</button>
      <button class="btn ${sec === 'approaches' ? 'btn-primary' : ''}" data-pocket-sec="approaches">المداخل (${SURGICAL_APPROACHES.length})</button>
      <button class="btn ${sec === 'goniometer' ? 'btn-primary' : ''}" data-pocket-sec="goniometer">📐 المنقلة و TAD</button>
      <button class="btn ${sec === 'implants' ? 'btn-primary' : ''}" data-pocket-sec="implants">🔩 المسامير والـ Bailout</button>
      <button class="btn ${sec === 'calculators' ? 'btn-primary' : ''}" data-pocket-sec="calculators">حاسبات الطوارئ (5)</button>
      <button class="btn ${sec === 'checklists' ? 'btn-primary' : ''}" data-pocket-sec="checklists">قوائم الآلات</button>
    </div>
  `;

  if (sec === 'goniometer') return subNav + renderGoniometerView();
  if (sec === 'implants') return subNav + renderImplantsBailoutView();

  if (sec === 'calculators') {
    setTimeout(updatePocketCalculators, 0);
    return `${subNav}
      <div class="card-grid">
        <section class="card">
          <div class="card-head"><h3 class="card-title">حاسبة Kocher (الورك الصديدي)</h3><span class="pill pill-amber">06-PEDS</span></div>
          <label style="display:flex; gap:8px; margin-bottom:6px; font-size:0.86rem;"><input type="checkbox" data-kocher="nwb" /> عدم القدرة على التحميل (NWB)</label>
          <label style="display:flex; gap:8px; margin-bottom:6px; font-size:0.86rem;"><input type="checkbox" data-kocher="fever" /> حرارة أعلى من 38.5°C</label>
          <label style="display:flex; gap:8px; margin-bottom:6px; font-size:0.86rem;"><input type="checkbox" data-kocher="esr" /> ESR أعلى من 40 mm/hr</label>
          <label style="display:flex; gap:8px; margin-bottom:6px; font-size:0.86rem;"><input type="checkbox" data-kocher="wbc" /> WBC أعلى من 12,000 /mm³</label>
          <label style="display:flex; gap:8px; margin-bottom:8px; font-size:0.83rem; color:var(--sky);"><input type="checkbox" data-kocher="crp" /> معيار Caird: CRP أعلى من 20 mg/L</label>
          <div id="kocherResult" class="info-box"></div>
        </section>

        <section class="card">
          <div class="card-head"><h3 class="card-title">حاسبة MESS (الأطراف المهروسة)</h3><span class="pill pill-red">01-TRAUMA</span></div>
          <div class="row-2">
            <div class="field"><label class="field-label">العظم والأنسجة</label><select class="select" data-mess="skeletal"><option value="1">طاقة منخفضة (1)</option><option value="2">متوسطة (2)</option><option value="3">عالية / سحق (3)</option><option value="4">عالية وتلوث شديد (4)</option></select></div>
            <div class="field"><label class="field-label">نقص التروية</label><select class="select" data-mess="ischemia"><option value="1">نبض ضعيف وتروية طبيعية (1)</option><option value="2">بلا نبض / تنميل (2)</option><option value="3">بارد / مشلول (3)</option></select></div>
            <div class="field"><label class="field-label">الصدمة</label><select class="select" data-mess="shock"><option value="0">الضغط أعلى من 90 (0)</option><option value="1">هبوط مؤقت (1)</option><option value="2">هبوط مستمر (2)</option></select></div>
            <div class="field"><label class="field-label">العمر</label><select class="select" data-mess="age"><option value="0">أقل من 30 (0)</option><option value="1">30 إلى 50 (1)</option><option value="2">أكبر من 50 (2)</option></select></div>
          </div>
          <label style="display:flex; gap:8px; margin-bottom:8px; font-size:0.84rem; color:var(--amber);"><input type="checkbox" data-mess="ischemiaOver6h" /> مدة نقص التروية أطول من 6 ساعات (تضاعف النقاط)</label>
          <div id="messResult" class="info-box"></div>
        </section>

        <section class="card">
          <div class="card-head"><h3 class="card-title">حاسبة Mirels Score</h3><span class="pill pill-red">07-ONCO</span></div>
          <div class="row-2">
            <div class="field"><label class="field-label">الموضع</label><select class="select" data-mirels="site"><option value="1">طرف علوي (1)</option><option value="2">طرف سفلي (2)</option><option value="3">حول المدور (3)</option></select></div>
            <div class="field"><label class="field-label">الألم</label><select class="select" data-mirels="pain"><option value="1">خفيف (1)</option><option value="2">متوسط (2)</option><option value="3">وظيفي (3)</option></select></div>
            <div class="field"><label class="field-label">الآفة</label><select class="select" data-mirels="lesion"><option value="1">Blastic (1)</option><option value="2">Mixed (2)</option><option value="3">Lytic (3)</option></select></div>
            <div class="field"><label class="field-label">الحجم</label><select class="select" data-mirels="size"><option value="1">أقل من الثلث (1)</option><option value="2">ثلث إلى ثلثين (2)</option><option value="3">أكبر من الثلثين (3)</option></select></div>
          </div>
          <div id="mirelsResult" class="info-box"></div>
        </section>

        <section class="card">
          <div class="card-head"><h3 class="card-title">حاسبة TLICS (العمود الفقري)</h3><span class="pill pill-sky">04-SPINE</span></div>
          <div class="field"><label class="field-label">الشكل</label><select class="select" data-tlics="morphology"><option value="1">Compression (1)</option><option value="2">Burst (2)</option><option value="3">Translation/Rotation (3)</option><option value="4">Distraction (4)</option></select></div>
          <div class="field"><label class="field-label">الـ PLC</label><select class="select" data-tlics="plc"><option value="0">سليم (0)</option><option value="2">مشتبه (2)</option><option value="3">مقطوع (3)</option></select></div>
          <div class="field"><label class="field-label">الحالة العصبية</label><select class="select" data-tlics="neuro"><option value="0">سليم (0)</option><option value="2">جذر عصبي أو حبل كامل (2)</option><option value="3">غير كاملة / Cauda Equina (3)</option></select></div>
          <div id="tlicsResult" class="info-box"></div>
        </section>
      </div>

      <section class="card" style="margin-top:12px;">
        <div class="card-head"><h3 class="card-title">⚖️ حاسبة جرعات طوارئ عظام الأطفال بالوزن</h3><span class="pill pill-amber">06-PEDS</span></div>
        <div class="toolbar" style="align-items:center; margin-bottom:10px;">
          <label style="font-size:0.86rem; font-weight:700;">وزن الطفل (كجم):</label>
          <input class="input ltr" type="number" id="pedsWeightInput" min="3" max="80" step="0.5" value="20" style="max-width:140px;" />
          <span style="font-size:0.78rem; color:var(--amber);">⚠️ مرجع تعليمي — راجع الحساسية والعمر ووظائف الكلى وبروتوكول المستشفى.</span>
        </div>
        <div id="pedsResult"></div>
      </section>
    `;
  }

  if (sec === 'checklists') {
    return `${subNav}<div class="card-grid">${OR_CHECKLISTS.map((chk) => `<article class="card"><h3 class="card-title ltr" style="text-align:left; margin-bottom:8px;">${esc(chk.title)}</h3><ul style="margin:0; padding-right:18px; font-size:0.85rem;">${chk.items.map((it) => `<li style="margin-bottom:5px;">${esc(it)}</li>`).join('')}</ul></article>`).join('')}</div>`;
  }

  setTimeout(renderPocketSearchList, 0);
  return `${subNav}<div class="toolbar"><input class="input" id="pocketSearchInput" placeholder="ابحث داخل البطاقات (Gustilo، Radial، Kocher، Salter)..." value="${esc(state.pocketQuery)}" /></div><div id="pocketCardsList" class="card-grid"></div>`;
}

function renderPocketSearchList() {
  const host = document.getElementById('pocketCardsList');
  if (!host) return;
  const q = state.pocketQuery.trim().toLowerCase();

  if (state.pocketSection === 'approaches') {
    const list = SURGICAL_APPROACHES.filter((a) => !q || `${a.title} ${a.indications} ${a.plane} ${a.dangerZones} ${a.pearls}`.toLowerCase().includes(q));
    host.innerHTML = list.length ? list.map((a) => `
      <article class="card">
        <div class="card-head"><h3 class="card-title ltr" style="text-align:left;">${esc(a.title)}</h3>${taxBadge(a.taxonomy)}</div>
        <div class="info-box"><strong>Indications</strong><div dir="auto">${esc(a.indications)}</div></div>
        <div class="info-box" style="border-right:3px solid var(--emerald);"><strong>Internervous / Intermuscular Plane</strong><div dir="auto">${esc(a.plane)}</div></div>
        <div class="info-box" style="border-right:3px solid var(--red);"><strong>Danger Zones</strong><div dir="auto">${esc(a.dangerZones)}</div></div>
        <div class="info-box" style="border-right:3px solid var(--amber);"><strong>Key Surgical Pearl</strong><div dir="auto">${esc(a.pearls)}</div></div>
      </article>`).join('') : '<div class="empty-state">لا توجد مداخل مطابقة.</div>';
    return;
  }

  const list = POCKET_CARDS.filter((c) => !q || `${c.title} ${c.summary} ${c.bullets.join(' ')} ${c.watchOut}`.toLowerCase().includes(q));
  host.innerHTML = list.length ? list.map((card) => `
    <article class="card">
      <div class="card-head"><h3 class="card-title ltr" style="text-align:left;">${esc(card.title)}</h3>${taxBadge(card.taxonomy)}</div>
      <p style="font-size:0.84rem; color:var(--muted); margin:0 0 8px;">${esc(card.summary)}</p>
      <ul style="margin:0; padding-right:18px; font-size:0.85rem;">${card.bullets.map((b) => `<li style="margin-bottom:4px;">${esc(b)}</li>`).join('')}</ul>
      <div class="info-box" style="border-right:3px solid var(--amber); margin-top:8px;"><strong>Watch Out For</strong><div>${esc(card.watchOut)}</div></div>
    </article>`).join('') : '<div class="empty-state">لا توجد تصنيفات مطابقة.</div>';
}

function updatePocketCalculators() {
  const kBox = document.getElementById('kocherResult');
  if (kBox) {
    const vals = {};
    document.querySelectorAll('[data-kocher]').forEach((el) => { vals[el.dataset.kocher] = el.checked; });
    const res = computeKocherScore(vals);
    kBox.innerHTML = `<strong class="ltr">Criteria: ${res.count} / 4 (${esc(res.probability)})</strong><div style="color:var(--${res.tone})">${esc(res.interpretation)}</div>`;
  }
  const messBox = document.getElementById('messResult');
  if (messBox) {
    const vals = {};
    document.querySelectorAll('[data-mess]').forEach((el) => { vals[el.dataset.mess] = el.type === 'checkbox' ? el.checked : el.value; });
    const res = computeMessScore(vals);
    messBox.innerHTML = `<strong class="ltr">MESS: ${res.total} pts (Ischemia: ${res.ischemiaPoints})</strong><div style="color:var(--${res.tone})">${esc(res.interpretation)}</div>`;
  }
  const mBox = document.getElementById('mirelsResult');
  if (mBox) {
    const vals = {};
    document.querySelectorAll('[data-mirels]').forEach((el) => { vals[el.dataset.mirels] = el.value; });
    const res = computeMirelsScore(vals);
    mBox.innerHTML = `<strong class="ltr">Score: ${res.total} / 12</strong><div style="color:var(--${res.tone})">${esc(res.interpretation)}</div>`;
  }
  const tBox = document.getElementById('tlicsResult');
  if (tBox) {
    const vals = {};
    document.querySelectorAll('[data-tlics]').forEach((el) => { vals[el.dataset.tlics] = el.value; });
    const res = computeTlicsScore(vals);
    tBox.innerHTML = `<strong class="ltr">Score: ${res.total} / 10</strong><div style="color:var(--${res.tone})">${esc(res.interpretation)}</div>`;
  }
  const pBox = document.getElementById('pedsResult');
  const wInput = document.getElementById('pedsWeightInput');
  if (pBox && wInput) {
    const res = computePedsOrthoDosing(wInput.value);
    pBox.innerHTML = !res.valid
      ? `<div class="phi-alert">${esc(res.error)}</div>`
      : `<div class="card-grid">${res.items.map((it) => `
          <div class="info-box" style="border-right:3px solid var(--sky);">
            <div style="display:flex; justify-content:space-between; gap:8px; align-items:center;">
              <strong style="color:var(--text); font-size:0.88rem;">${esc(it.drug)}</strong>
              <span class="pill pill-emerald ltr">${esc(it.dose)}</span>
            </div>
            <div class="ltr" style="font-size:0.76rem; color:var(--sky); margin:2px 0;">${esc(it.rule)}</div>
            <div style="font-size:0.78rem; color:var(--muted);">${esc(it.cap)}</div>
            <div style="font-size:0.77rem; color:var(--amber); margin-top:3px;">${esc(it.caution)}</div>
          </div>`).join('')}</div>`;
  }
}

// ---------- MODE 2: STUDY & RESEARCH ----------
function renderStudyView() {
  const activeSub = state.subtab.study;
  const openQCount = state.cases.filter((c) => c.study_question && !c.anki_exported).length;
  const subtabsHtml = `
    <div class="subtabs">
      <button class="subtab ${activeSub === 'questions' ? 'active' : ''}" data-subtab="questions">أسئلة المذاكرة و Anki (${openQCount})</button>
      <button class="subtab ${activeSub === 'competency' ? 'active' : ''}" data-subtab="competency">🔥 خريطة الكفاءة</button>
      <button class="subtab ${activeSub === 'osce' ? 'active' : ''}" data-subtab="osce">🩺 OSCE والأساسيات</button>
      <button class="subtab ${activeSub === 'research' ? 'active' : ''}" data-subtab="research">معمل الأبحاث والإحصاء (${state.researchIdeas.length})</button>
      <button class="subtab ${activeSub === 'library' ? 'active' : ''}" data-subtab="library">مكتبة Drive</button>
    </div>
  `;
  if (activeSub === 'competency') return subtabsHtml + renderCompetencyView(state.cases, state.competencyTargets);
  if (activeSub === 'osce') return subtabsHtml + renderOsceBasicView();
  if (activeSub === 'library') return subtabsHtml + renderLibraryTab();
  if (activeSub === 'research') return subtabsHtml + renderResearchTab();
  return subtabsHtml + renderQuestionsTab();
}

function renderQuestionsTab() {
  const qCases = state.cases.filter((c) => c.study_question && c.study_question.trim());
  const pending = qCases.filter((c) => !c.anki_exported);
  const actionsBar = `
    <div class="card" style="margin-bottom:12px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
      <div>
        <div style="font-weight:700;">مجمع أسئلة المذاكرة من حالاتك الفعلية</div>
        <div style="font-size:0.82rem; color:var(--muted);">المعلق لـ Anki: <strong class="ltr">${pending.length}</strong> / <strong class="ltr">${qCases.length}</strong></div>
      </div>
      <div style="display:flex; gap:6px; flex-wrap:wrap;">
        <button class="btn btn-primary" data-action="export-anki">تصدير لـ Anki CSV</button>
        <button class="btn" data-action="copy-monthly-digest">نسخ التحليل الشهري لـ Gemini</button>
      </div>
    </div>
  `;
  if (!qCases.length) return `${actionsBar}<div class="empty-state">كل «سؤال مذاكرة» تكتبه داخل أي حالة يظهر هنا تلقائيًا لتصديره إلى Anki.</div>`;
  const list = (state.gracefulReset ? pending.slice(0, 3) : qCases).map((c) => `
    <article class="card">
      <div class="card-head"><h3 class="card-title" dir="auto">${esc(c.study_question)}</h3>${taxBadge(c.taxonomy)}</div>
      <div style="font-size:0.83rem; color:var(--muted); margin-bottom:6px;">من حالة: <span dir="auto">${esc(c.diagnosis)}</span> (${esc(c.date || '')})</div>
      ${c.watch_out ? `<div class="info-box"><strong>Pitfall</strong><div dir="auto">${esc(c.watch_out)}</div></div>` : ''}
      <div class="card-actions">
        <button class="btn ${c.anki_exported ? 'pill-emerald' : ''}" data-action="toggle-anki" data-id="${c.id}">${c.anki_exported ? '✓ تم نقله لـ Anki' : 'تحديد كـ تم نقله لـ Anki'}</button>
        <button class="btn" data-action="copy-case-prompt" data-gem="viva" data-id="${c.id}">جلسة Viva في Gemini</button>
      </div>
    </article>`).join('');
  return `${actionsBar}<div class="card-grid">${list}</div>`;
}

function renderLibraryTab() {
  const quickLookup = `
    <div class="card" style="margin-bottom:14px;">
      <h3 class="card-title" style="margin-bottom:8px;">بحث مرجعي سريع (AO / Orthobullets / PubMed)</h3>
      <div class="toolbar" style="margin-bottom:0;">
        <input class="input" id="refLookupInput" placeholder="اكتب اسم الكسر بالإنجليزية مثل: Distal Radius..." />
        <button class="btn btn-primary" data-action="open-ref" data-site="ao">AO Ref ↗</button>
        <button class="btn" data-action="open-ref" data-site="orthobullets">Orthobullets ↗</button>
        <button class="btn" data-action="open-ref" data-site="pubmed">PubMed ↗</button>
      </div>
    </div>
  `;
  const taxCards = TAXONOMY_LIST.filter((t) => t.code !== '00-INBOX').map((t) => {
    const saved = state.driveLinks[t.code] || {};
    const count = state.cases.filter((c) => c.taxonomy === t.code).length;
    return `
      <article class="card">
        <div class="card-head">
          <div><h3 class="card-title">${esc(t.ar)}</h3><div class="ltr" style="font-size:0.78rem; color:var(--muted);">${esc(t.driveFolder)} • ${esc(t.ankiTag)}</div></div>
          ${taxBadge(t.code)}
        </div>
        <div style="font-size:0.82rem; color:var(--muted); margin-bottom:8px;">الحالات المسجلة: <strong>${count}</strong></div>
        <div class="card-actions">
          ${saved.drive ? `<a class="btn btn-primary" href="${esc(saved.drive)}" target="_blank" rel="noopener">Drive ↗</a>` : ''}
          ${saved.notebook ? `<a class="btn" href="${esc(saved.notebook)}" target="_blank" rel="noopener">NotebookLM ↗</a>` : ''}
          <button class="btn" data-action="edit-tax-links" data-code="${t.code}">${saved.drive || saved.notebook ? 'تعديل الروابط' : '+ ربط Drive / NotebookLM'}</button>
        </div>
      </article>`;
  }).join('');
  return `${quickLookup}<div class="card-grid">${taxCards}</div>`;
}

function renderResearchTab() {
  const switchBar = `
    <div style="display:flex; gap:6px; flex-wrap:wrap; margin-bottom:12px;">
      <button class="btn ${state.researchSub === 'ideas' ? 'btn-primary' : ''}" data-research-sub="ideas">📝 أفكار الأبحاث و PICO (${state.researchIdeas.length})</button>
      <button class="btn ${state.researchSub === 'stats' ? 'btn-primary' : ''}" data-research-sub="stats">📐 مساعد الإحصاء وحجم العينة + STROBE/PRISMA</button>
    </div>
  `;
  if (state.researchSub === 'stats') return switchBar + renderStatPickerView();

  const headerBar = `
    <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:12px;">
      <div style="font-size:0.86rem; color:var(--muted);">حوّل الملاحظات السريرية إلى أسئلة PICO ومشاريع بحثية منظمة.</div>
      <button class="btn btn-primary" data-action="open-research-modal">+ فكرة بحثية جديدة</button>
    </div>
  `;
  if (!state.researchIdeas.length) {
    return `${switchBar}${headerBar}<div class="empty-state"><p style="margin:0 0 10px;">لا توجد أفكار بحثية مسجلة بعد.</p><button class="btn btn-primary" data-action="open-research-modal">+ تسجيل فكرة بحثية</button></div>`;
  }
  const stageMap = { idea: 'فكرة', pico: 'صياغة PICO', pubmed: 'بحث PubMed', extraction: 'استخراج الأدلة', irb: 'موافقة أخلاقية', draft: 'مسودة بحث' };
  const cards = state.researchIdeas.map((r) => `
    <article class="card">
      <div class="card-head"><h3 class="card-title" dir="auto">${esc(r.title)}</h3>${taxBadge(r.taxonomy)}</div>
      <div class="meta-row"><span class="pill pill-sky">${esc(stageMap[r.stage] || r.stage || 'فكرة')}</span></div>
      ${r.pico ? `<div class="info-box"><strong>PICO</strong><div dir="auto">${esc(r.pico)}</div></div>` : ''}
      ${r.notes ? `<div class="info-box"><strong>ملاحظات</strong><div dir="auto">${esc(r.notes)}</div></div>` : ''}
      <div class="card-actions">
        <button class="btn" data-action="edit-research" data-id="${r.id}">تعديل</button>
        <button class="btn btn-primary" data-action="copy-research-prompt" data-id="${r.id}">نسخ لـ Research Gem</button>
        <button class="btn btn-danger" data-action="delete-record" data-store="research_ideas" data-id="${r.id}">حذف</button>
      </div>
    </article>`).join('');
  return `${switchBar}${headerBar}<div class="card-grid">${cards}</div>`;
}

// ---------- MODE 3: ORTHOBRAND STUDIO ----------
function renderContentView() {
  const activeSub = state.subtab.content;
  const subtabsHtml = `
    <div class="subtabs">
      <button class="subtab ${activeSub === 'pipeline' ? 'active' : ''}" data-subtab="pipeline">خط إنتاج المحتوى (${state.contentItems.length})</button>
      <button class="subtab ${activeSub === 'patient_edu' ? 'active' : ''}" data-subtab="patient_edu">📄 بطاقات تثقيف المريض</button>
      <button class="subtab ${activeSub === 'analytics' ? 'active' : ''}" data-subtab="analytics">تحليلات الأداء والحجوزات</button>
    </div>
  `;
  if (activeSub === 'patient_edu') return subtabsHtml + renderPatientEduView();
  if (activeSub === 'analytics') return subtabsHtml + renderContentAnalyticsTab();
  return subtabsHtml + renderContentPipelineTab();
}

function renderContentPipelineTab() {
  const counts = { idea: 0, scripted: 0, filmed: 0, published: 0 };
  state.contentItems.forEach((i) => { if (counts[i.status] !== undefined) counts[i.status] += 1; });

  const kpis = `
    <div class="kpi-grid">
      <div class="kpi-card"><div class="kpi-val ltr">${counts.idea}</div><div class="kpi-lbl">أفكار</div></div>
      <div class="kpi-card"><div class="kpi-val ltr">${counts.scripted}</div><div class="kpi-lbl">سكريبت جاهز</div></div>
      <div class="kpi-card"><div class="kpi-val ltr">${counts.filmed}</div><div class="kpi-lbl">تم التصوير</div></div>
      <div class="kpi-card"><div class="kpi-val ltr" style="color:var(--emerald)">${counts.published}</div><div class="kpi-lbl">منشور</div></div>
    </div>
  `;
  const statusOpts = CONTENT_STATUSES.map((s) => `<option value="${s.id}" ${state.filterContentStatus === s.id ? 'selected' : ''}>${s.ar}</option>`).join('');
  const pillarOpts = CONTENT_PILLARS.map((p) => `<option value="${p.id}" ${state.filterContentPillar === p.id ? 'selected' : ''}>${p.ar}</option>`).join('');

  const toolbar = `
    <div class="toolbar">
      <select class="select" id="filterContentStatus"><option value="ALL">كل المراحل</option>${statusOpts}</select>
      <select class="select" id="filterContentPillar"><option value="ALL">كل المحاور الخمسة</option>${pillarOpts}</select>
      <button class="btn btn-primary" data-action="open-content-modal">+ فكرة محتوى جديدة</button>
    </div>
  `;

  const filtered = state.contentItems.filter((i) => {
    if (state.filterContentStatus !== 'ALL' && i.status !== state.filterContentStatus) return false;
    if (state.filterContentPillar !== 'ALL' && i.pillar !== state.filterContentPillar) return false;
    return true;
  });

  if (!filtered.length) return `${kpis}${toolbar}<div class="empty-state"><p style="margin:0 0 10px;">خط الإنتاج جاهز!</p><button class="btn btn-primary" data-action="open-content-modal">+ إضافة أول فكرة</button></div>`;

  const nextMap = { idea: 'scripted', scripted: 'filmed', filmed: 'published' };
  const cards = filtered.map((i) => `
    <article class="card">
      <div class="card-head"><h3 class="card-title" dir="auto">${esc(i.title)}</h3><span class="pill pill-purple">${esc(statusLabel(i.status))}</span></div>
      <div class="meta-row">${taxBadge(i.taxonomy)}<span class="pill">${esc(pillarLabel(i.pillar))}</span><span class="pill ltr">${esc(i.format || 'Reel')}</span></div>
      ${i.hook ? `<div class="info-box"><strong>Hook</strong><div dir="auto">${esc(i.hook)}</div></div>` : ''}
      ${i.script ? `<div class="info-box"><strong>السكريبت</strong><div dir="auto">${esc(i.script.slice(0, 220))}${i.script.length > 220 ? '...' : ''}</div></div>` : ''}
      ${i.status === 'published' ? `<div class="meta-row" style="margin-top:8px;"><span class="pill">مشاهدات: <strong class="ltr">${Number(i.metric_views || 0)}</strong></span><span class="pill">حفظ: <strong class="ltr">${Number(i.metric_saves || 0)}</strong></span><span class="pill">رسائل: <strong class="ltr">${Number(i.metric_dms || 0)}</strong></span><span class="pill pill-emerald">حجوزات: <strong class="ltr">${Number(i.metric_bookings || 0)}</strong></span></div>` : ''}
      <div class="card-actions">
        ${nextMap[i.status] ? `<button class="btn btn-primary" data-action="advance-content" data-id="${i.id}">تقدم ← ${esc(statusLabel(nextMap[i.status]))}</button>` : ''}
        <button class="btn" data-action="copy-content-prompt" data-id="${i.id}">نسخ لـ Brand Gem</button>
        <button class="btn" data-action="edit-content" data-id="${i.id}">تعديل / أرقام</button>
        <button class="btn btn-danger" data-action="delete-record" data-store="content_items" data-id="${i.id}">حذف</button>
      </div>
    </article>`).join('');
  return `${kpis}${toolbar}<div class="card-grid">${cards}</div>`;
}

function renderContentAnalyticsTab() {
  const pub = state.contentItems.filter((i) => i.status === 'published');
  const views = pub.reduce((s, i) => s + Number(i.metric_views || 0), 0);
  const saves = pub.reduce((s, i) => s + Number(i.metric_saves || 0), 0);
  const dms = pub.reduce((s, i) => s + Number(i.metric_dms || 0), 0);
  const bookings = pub.reduce((s, i) => s + Number(i.metric_bookings || 0), 0);
  const byPillar = CONTENT_PILLARS.map((p) => {
    const items = pub.filter((i) => i.pillar === p.id);
    const pSaves = items.reduce((s, i) => s + Number(i.metric_saves || 0), 0);
    const pBook = items.reduce((s, i) => s + Number(i.metric_bookings || 0), 0);
    return `<div class="info-box" style="display:flex; justify-content:space-between; align-items:center;"><span><strong>${esc(p.ar)}</strong> (${items.length})</span><span class="ltr" style="font-size:0.82rem;">Saves: ${pSaves} | Bookings: ${pBook}</span></div>`;
  }).join('');
  return `
    <div class="kpi-grid">
      <div class="kpi-card"><div class="kpi-val ltr">${views}</div><div class="kpi-lbl">المشاهدات</div></div>
      <div class="kpi-card"><div class="kpi-val ltr">${saves}</div><div class="kpi-lbl">الحفظ (Saves)</div></div>
      <div class="kpi-card"><div class="kpi-val ltr">${dms}</div><div class="kpi-lbl">الرسائل (DMs)</div></div>
      <div class="kpi-card"><div class="kpi-val ltr" style="color:var(--emerald)">${bookings}</div><div class="kpi-lbl">حجوزات العيادة</div></div>
    </div>
    <div class="card"><div class="card-head"><h3 class="card-title">أداء المحاور الخمسة</h3><button class="btn btn-primary" data-action="copy-monthly-digest">نسخ تقرير التحليل لـ Gemini</button></div>${byPillar}</div>
  `;
}

// ---------- MODALS ----------
function openModal(title, bodyHtml) {
  document.getElementById('modalTitle').textContent = title;
  document.getElementById('modalBody').innerHTML = bodyHtml;
  document.getElementById('modalBackdrop').classList.remove('hidden');
}

function closeModal() {
  document.getElementById('modalBackdrop').classList.add('hidden');
  document.getElementById('modalBody').innerHTML = '';
  state.pendingImport = null;
}

function openCaseModal(existing = null) {
  const c = existing || { date: todayISO(), diagnosis: '', taxonomy: '01-TRAUMA', side: 'right', injury_type: 'مغلق (Closed)', procedure: '', role: 'assisted', supervisor: '', study_question: '', reel_idea: '', xray_note: '', watch_out: '', implant: '', needs_completion: false };
  const taxOpts = TAXONOMY_LIST.map((t) => `<option value="${t.code}" ${c.taxonomy === t.code ? 'selected' : ''}>${t.code} — ${t.ar}</option>`).join('');
  const sideChips = ANATOMICAL_SIDES.map((s) => `<button type="button" class="chip ${c.side === s.id ? 'selected' : ''}" data-chip-field="side" data-val="${s.id}">${s.ar}</button>`).join('');
  const typeChips = ['مغلق (Closed)', 'مفتوح (Open)', 'بارد / غير كسر'].map((t) => `<button type="button" class="chip ${c.injury_type === t ? 'selected' : ''}" data-chip-field="injury_type" data-val="${t}">${t}</button>`).join('');
  const roleChips = SURGICAL_ROLES.map((r) => `<button type="button" class="chip ${c.role === r.id ? 'selected' : ''}" data-chip-field="role" data-val="${r.id}">${r.ar}</button>`).join('');

  openModal(existing ? 'تعديل / إكمال الحالة التعليمية' : 'تسجيل حالة سريعة (أقل من 45 ثانية)', `
    <form id="caseForm" data-edit-id="${existing ? existing.id : ''}">
      <div id="phiAlertBox" class="phi-alert hidden"></div>
      <div class="row-2">
        <div class="field"><label class="field-label">التاريخ</label><input class="input ltr" type="date" name="date" value="${esc(c.date)}" required /></div>
        <div class="field"><label class="field-label">كود التخصص</label><select class="select" name="taxonomy" id="caseTaxSelect">${taxOpts}</select></div>
      </div>
      <div class="field autocomplete-wrap">
        <label class="field-label"><span>التشخيص</span><button type="button" class="btn" style="padding:2px 8px;" data-voice-target="caseDiagnosisInput">🎙️ إملاء</button></label>
        <input class="input" id="caseDiagnosisInput" name="diagnosis" autocomplete="off" dir="auto" placeholder="مثال: NOF Garden IV أو كسر الرسغ..." value="${esc(c.diagnosis)}" required />
        <div id="dxSuggestions" class="autocomplete-list hidden"></div>
      </div>
      <div class="field"><label class="field-label">الجانب</label><input type="hidden" name="side" value="${esc(c.side)}" /><div class="chip-group">${sideChips}</div></div>
      <div class="field"><label class="field-label">طبيعة الحالة</label><input type="hidden" name="injury_type" value="${esc(c.injury_type)}" /><div class="chip-group">${typeChips}</div></div>
      <div class="field"><label class="field-label">دورك الجراحي</label><input type="hidden" name="role" value="${esc(c.role)}" /><div class="chip-group">${roleChips}</div></div>
      <div class="row-2">
        <div class="field"><label class="field-label">الإجراء الجراحي</label><input class="input" name="procedure" dir="auto" placeholder="PFNA / ORIF / CRPP..." value="${esc(c.procedure)}" /></div>
        <div class="field"><label class="field-label">المشرف / الاستشاري</label><input class="input" name="supervisor" placeholder="د. ..." value="${esc(c.supervisor)}" /></div>
      </div>
      <div class="field">
        <label class="field-label"><span>سؤال مذاكرة (لـ Anki)</span><button type="button" class="btn" style="padding:2px 8px;" data-voice-target="caseStudyQ">🎙️ إملاء</button></label>
        <textarea class="textarea" id="caseStudyQ" name="study_question" dir="auto">${esc(c.study_question)}</textarea>
      </div>
      <details style="margin-bottom:12px;" ${existing ? 'open' : ''}>
        <summary style="cursor:pointer; font-weight:700; color:var(--sky); margin-bottom:8px;">تفاصيل إضافية (الزرعة، الأشعة، Pitfall، Reel)</summary>
        <div class="field"><label class="field-label">الزرعة (Implant)</label><input class="input" name="implant" dir="auto" value="${esc(c.implant)}" /></div>
        <div class="field"><label class="field-label">احذر من (Watch Out For)</label><textarea class="textarea" name="watch_out" dir="auto">${esc(c.watch_out)}</textarea></div>
        <div class="field"><label class="field-label">ملاحظة الأشعة (زوايا / TAD)</label><input class="input" name="xray_note" dir="auto" value="${esc(c.xray_note)}" /></div>
        <div class="field"><label class="field-label">فكرة محتوى (Reel Idea)</label><input class="input" name="reel_idea" dir="auto" value="${esc(c.reel_idea)}" /></div>
      </details>
      <label style="display:flex; align-items:center; gap:8px; font-size:0.85rem; margin-bottom:14px;"><input type="checkbox" name="needs_completion" ${c.needs_completion ? 'checked' : ''} /> ضع علامة «أكمل لاحقًا»</label>
      <div style="display:flex; gap:8px; justify-content:flex-end;">
        <button type="button" class="btn" data-action="close-modal">إلغاء</button>
        <button type="submit" class="btn btn-primary">حفظ الحالة بأمان</button>
      </div>
    </form>`);

  const dxInput = document.getElementById('caseDiagnosisInput');
  const sugBox = document.getElementById('dxSuggestions');
  const taxSelect = document.getElementById('caseTaxSelect');
  dxInput.addEventListener('input', () => {
    const val = dxInput.value.trim();
    const matches = searchDiagnoses(val);
    if (!val || !matches.length) return sugBox.classList.add('hidden');
    sugBox.innerHTML = matches.slice(0, 6).map((m) => `<div class="autocomplete-item" data-pick-dx="${esc(m.name)}" data-pick-tax="${esc(m.taxonomy)}"><div style="font-weight:700;">${esc(m.name)}</div><div style="font-size:0.75rem; color:var(--muted);">${esc(m.taxonomy)} • ${esc(m.classification || '')}</div></div>`).join('');
    sugBox.classList.remove('hidden');
  });
  sugBox.addEventListener('click', (e) => {
    const item = e.target.closest('.autocomplete-item');
    if (!item) return;
    dxInput.value = item.dataset.pickDx;
    taxSelect.value = item.dataset.pickTax;
    sugBox.classList.add('hidden');
  });
  dxInput.addEventListener('blur', () => {
    setTimeout(() => {
      sugBox.classList.add('hidden');
      if (dxInput.value.trim() && !existing) taxSelect.value = resolveTaxonomy(dxInput.value);
    }, 180);
  });
}

function openPreopModal(existing = null) {
  const p = existing || { title: '', taxonomy: '01-TRAUMA', anatomy: '', approach: '', implants: '', steps: '', bailout: '', questions: '' };
  const taxOpts = TAXONOMY_LIST.map((t) => `<option value="${t.code}" ${p.taxonomy === t.code ? 'selected' : ''}>${t.code} — ${t.ar}</option>`).join('');
  openModal(existing ? 'تعديل ورقة التحضير' : 'ورقة تحضير عملية جديدة', `
    <form id="preopForm" data-edit-id="${existing ? existing.id : ''}">
      <div id="phiAlertBox" class="phi-alert hidden"></div>
      <div class="row-2">
        <div class="field"><label class="field-label">اسم العملية</label><input class="input" name="title" dir="auto" required value="${esc(p.title)}" /></div>
        <div class="field"><label class="field-label">التخصص</label><select class="select" name="taxonomy">${taxOpts}</select></div>
      </div>
      <div class="field"><label class="field-label">التشريح ومناطق الخطر</label><textarea class="textarea" name="anatomy" dir="auto">${esc(p.anatomy)}</textarea></div>
      <div class="field"><label class="field-label">المدخل الجراحي ووضع المريض</label><textarea class="textarea" name="approach" dir="auto">${esc(p.approach)}</textarea></div>
      <div class="field"><label class="field-label">Implants & Trays Checklist</label><textarea class="textarea" name="implants" dir="auto">${esc(p.implants)}</textarea></div>
      <div class="field"><label class="field-label">التسلسل التعليمي ومعايير الرد</label><textarea class="textarea" name="steps" dir="auto">${esc(p.steps)}</textarea></div>
      <div class="field"><label class="field-label" style="color:var(--red);">الخطة البديلة (Bailout Plan)</label><textarea class="textarea" name="bailout" dir="auto">${esc(p.bailout)}</textarea></div>
      <div class="field"><label class="field-label">أسئلة الاستشاري المتوقعة</label><textarea class="textarea" name="questions" dir="auto">${esc(p.questions)}</textarea></div>
      <div style="display:flex; gap:8px; justify-content:flex-end;"><button type="button" class="btn" data-action="close-modal">إلغاء</button><button type="submit" class="btn btn-primary">حفظ Offline</button></div>
    </form>`);
}

function openContentModal(existing = null) {
  const i = existing || { title: '', taxonomy: '01-TRAUMA', pillar: 'medical_edu', format: 'Reel', status: 'idea', hook: '', script: '', metric_views: 0, metric_saves: 0, metric_dms: 0, metric_bookings: 0 };
  const taxOpts = TAXONOMY_LIST.map((t) => `<option value="${t.code}" ${i.taxonomy === t.code ? 'selected' : ''}>${t.code} — ${t.ar}</option>`).join('');
  const pillarOpts = CONTENT_PILLARS.map((p) => `<option value="${p.id}" ${i.pillar === p.id ? 'selected' : ''}>${p.ar}</option>`).join('');
  const statusOpts = CONTENT_STATUSES.map((s) => `<option value="${s.id}" ${i.status === s.id ? 'selected' : ''}>${s.ar}</option>`).join('');
  openModal(existing ? 'تعديل بطاقة المحتوى' : 'فكرة محتوى جديدة', `
    <form id="contentForm" data-edit-id="${existing ? existing.id : ''}">
      <div id="phiAlertBox" class="phi-alert hidden"></div>
      <div class="field"><label class="field-label">العنوان</label><input class="input" name="title" dir="auto" required value="${esc(i.title)}" /></div>
      <div class="row-2"><div class="field"><label class="field-label">المحور</label><select class="select" name="pillar">${pillarOpts}</select></div><div class="field"><label class="field-label">المرحلة</label><select class="select" name="status">${statusOpts}</select></div></div>
      <div class="row-2"><div class="field"><label class="field-label">التخصص</label><select class="select" name="taxonomy">${taxOpts}</select></div><div class="field"><label class="field-label">الصيغة</label><select class="select" name="format">${['Reel', 'Carousel', 'Story'].map((f) => `<option value="${f}" ${i.format === f ? 'selected' : ''}>${f}</option>`).join('')}</select></div></div>
      <div class="field"><label class="field-label">Hook</label><input class="input" name="hook" dir="auto" value="${esc(i.hook)}" /></div>
      <div class="field"><label class="field-label">السكريبت</label><textarea class="textarea" name="script" dir="auto">${esc(i.script)}</textarea></div>
      <details ${i.status === 'published' ? 'open' : ''} style="margin-bottom:12px;">
        <summary style="cursor:pointer; font-weight:700; color:var(--purple); margin-bottom:8px;">أرقام الأداء</summary>
        <div class="row-2">
          <div class="field"><label class="field-label">المشاهدات</label><input class="input ltr" type="number" min="0" name="metric_views" value="${Number(i.metric_views || 0)}" /></div>
          <div class="field"><label class="field-label">الحفظ</label><input class="input ltr" type="number" min="0" name="metric_saves" value="${Number(i.metric_saves || 0)}" /></div>
          <div class="field"><label class="field-label">الرسائل</label><input class="input ltr" type="number" min="0" name="metric_dms" value="${Number(i.metric_dms || 0)}" /></div>
          <div class="field"><label class="field-label">الحجوزات</label><input class="input ltr" type="number" min="0" name="metric_bookings" value="${Number(i.metric_bookings || 0)}" /></div>
        </div>
      </details>
      <div style="display:flex; gap:8px; justify-content:flex-end;"><button type="button" class="btn" data-action="close-modal">إلغاء</button><button type="submit" class="btn btn-primary">حفظ</button></div>
    </form>`);
}

function openResearchModal(existing = null) {
  const r = existing || { title: '', taxonomy: '01-TRAUMA', stage: 'idea', pico: '', notes: '' };
  const taxOpts = TAXONOMY_LIST.map((t) => `<option value="${t.code}" ${r.taxonomy === t.code ? 'selected' : ''}>${t.code} — ${t.ar}</option>`).join('');
  const stages = [['idea', 'فكرة'], ['pico', 'صياغة PICO'], ['pubmed', 'بحث PubMed'], ['extraction', 'استخراج الأدلة'], ['irb', 'موافقة أخلاقية'], ['draft', 'مسودة بحث']];
  openModal(existing ? 'تعديل الفكرة البحثية' : 'فكرة بحثية جديدة', `
    <form id="researchForm" data-edit-id="${existing ? existing.id : ''}">
      <div id="phiAlertBox" class="phi-alert hidden"></div>
      <div class="field"><label class="field-label">عنوان الفكرة</label><input class="input" name="title" dir="auto" required value="${esc(r.title)}" /></div>
      <div class="row-2"><div class="field"><label class="field-label">التخصص</label><select class="select" name="taxonomy">${taxOpts}</select></div><div class="field"><label class="field-label">المرحلة</label><select class="select" name="stage">${stages.map(([id, lbl]) => `<option value="${id}" ${r.stage === id ? 'selected' : ''}>${lbl}</option>`).join('')}</select></div></div>
      <div class="field"><label class="field-label">سؤال PICO</label><textarea class="textarea" name="pico" dir="auto">${esc(r.pico)}</textarea></div>
      <div class="field"><label class="field-label">ملاحظات</label><textarea class="textarea" name="notes" dir="auto">${esc(r.notes)}</textarea></div>
      <div style="display:flex; gap:8px; justify-content:flex-end;"><button type="button" class="btn" data-action="close-modal">إلغاء</button><button type="submit" class="btn btn-primary">حفظ</button></div>
    </form>`);
}

function openShiftModal() {
  openModal('تسجيل الشفت القادم', `
    <form id="shiftForm">
      <div class="row-2">
        <div class="field"><label class="field-label">التاريخ</label><input class="input ltr" type="date" name="date" value="${todayISO()}" required /></div>
        <div class="field"><label class="field-label">النوع</label><select class="select" name="type"><option value="نوبتجية طوارئ 24 ساعة">نوبتجية طوارئ 24 ساعة</option><option value="يوم عمليات (OR Day)">يوم عمليات (OR Day)</option><option value="مرور وعيادة خارجية">مرور وعيادة خارجية</option></select></div>
      </div>
      <div class="field"><label class="field-label">القسم / المستشفى</label><input class="input" name="unit" value="قسم جراحة العظام" /></div>
      <div class="field"><label class="field-label">أهداف التحضير</label><textarea class="textarea" name="focus" dir="auto"></textarea></div>
      <div style="display:flex; gap:8px; justify-content:flex-end;"><button type="button" class="btn" data-action="close-modal">إلغاء</button><button type="submit" class="btn btn-primary">حفظ</button></div>
    </form>`);
}

function openSettingsModal() {
  openModal('مركز النسخ الاحتياطي والمزامنة والأمان', `
    <div class="info-box" style="margin-bottom:12px;">
      <strong>حالة التخزين المحلي (IndexedDB)</strong>
      <div>تعديلات منذ آخر نسخة: <strong class="ltr">${state.backupStatus.editsSinceBackup}</strong> | آخر نسخة: <span class="ltr">${state.backupStatus.lastBackupAt ? state.backupStatus.lastBackupAt.slice(0, 16).replace('T', ' ') : 'لا يوجد بعد'}</span></div>
    </div>
    <div class="card" style="margin-bottom:12px;">
      <h4 style="margin:0 0 8px;">1. تصدير نسخة احتياطية (JSON) + eLogbook CSV</h4>
      <div class="field"><label class="field-label">كلمة مرور تشفير AES-GCM (اختياري)</label><input class="input ltr" type="password" id="exportPassInput" placeholder="اتركها فارغة لنسخة عادية" /></div>
      <div style="display:flex; gap:8px; flex-wrap:wrap;">
        <button class="btn btn-primary" data-action="run-export-backup">تصدير JSON</button>
        <button class="btn" data-action="export-logbook-csv">تصدير eLogbook CSV</button>
      </div>
    </div>
    <div class="card" style="margin-bottom:12px;">
      <h4 style="margin:0 0 8px;">2. دمج نسخة من جهاز آخر (Merge Engine)</h4>
      <div class="field"><input class="input" type="file" id="importFileInput" accept=".json,application/json" /></div>
      <div class="field"><input class="input ltr" type="password" id="importPassInput" placeholder="كلمة مرور فك التشفير (إن وُجدت)" /></div>
      <div style="display:flex; gap:8px; flex-wrap:wrap;">
        <button class="btn btn-primary" data-action="preview-import">معاينة الفروق قبل الدمج</button>
        ${state.hasRollback ? `<button class="btn btn-amber" data-action="rollback-merge">↩ تراجع عن آخر دمج</button>` : ''}
      </div>
      <div id="mergePreviewBox" style="margin-top:10px;"></div>
    </div>
    <div class="card" style="margin-bottom:12px;">
      <h4 style="margin:0 0 8px;">3. قفل التطبيق المحلي (PIN Lock)</h4>
      <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
        <input class="input ltr" type="password" inputmode="numeric" id="newPinInput" placeholder="PIN من 4+ أرقام" style="max-width:190px;" />
        <button class="btn" data-action="set-pin">${state.pinHash ? 'تغيير PIN' : 'تفعيل PIN'}</button>
        ${state.pinHash ? `<button class="btn btn-danger" data-action="clear-pin">إلغاء القفل</button>` : ''}
      </div>
    </div>
    <div style="display:flex; justify-content:space-between; flex-wrap:wrap; gap:8px;">
      <a class="btn" href="./tests/merge-tests.html" target="_blank">فحص النواة (16 اختبار) ↗</a>
      <button class="btn" data-action="close-modal">إغلاق</button>
    </div>`);
}

// ---------- Print A4 ----------
function printPreopSheet(p) {
  document.getElementById('printArea').innerHTML = `
    <h1>Osteon — Pre-op Revision Sheet (${esc(p.taxonomy)})</h1>
    <p><strong>الإجراء:</strong> ${esc(p.title)} | <strong>التاريخ:</strong> ${todayISO()}</p>
    <h3>1. التشريح ومناطق الخطر</h3><p>${esc(p.anatomy || '—')}</p>
    <h3>2. المدخل الجراحي ووضع المريض</h3><p>${esc(p.approach || '—')}</p>
    <h3>3. Implants & Trays Checklist</h3><p>${esc(p.implants || '—')}</p>
    <h3>4. التسلسل التعليمي ومعايير الرد</h3><p>${esc(p.steps || '—')}</p>
    <h3>5. الخطة البديلة (Bailout Plan)</h3><p>${esc(p.bailout || '—')}</p>
    <h3>6. أسئلة الاستشاري المتوقعة</h3><p>${esc(p.questions || '—')}</p>
  `;
  window.print();
}

function printMonthlyLogbook() {
  const rows = state.cases.map((c, idx) => `<tr><td>${idx + 1}</td><td>${esc(c.date || c.created_at.slice(0, 10))}</td><td>${esc(c.taxonomy)}</td><td>${esc(c.diagnosis)}</td><td>${esc(c.procedure || '—')}</td><td>${esc(roleLabel(c.role))}</td><td>${esc(c.supervisor || '—')}</td></tr>`).join('');
  document.getElementById('printArea').innerHTML = `<h1>Osteon — Surgical eLogbook (منزوع الهوية)</h1><p>الإجمالي: ${state.cases.length} | ${todayISO()}</p><table><thead><tr><th>#</th><th>التاريخ</th><th>التخصص</th><th>التشخيص</th><th>الإجراء</th><th>الدور</th><th>المشرف</th></tr></thead><tbody>${rows}</tbody></table>`;
  window.print();
}

// ---------- Safe Save ----------
async function handleSafeSave(storeName, payload, editId, phiMode = 'block') {
  if (editId) payload.id = editId;
  try {
    await saveRecord(state.db, storeName, payload, { phiMode });
    closeModal();
    await refreshData();
    renderMain();
    showToast('تم الحفظ بأمان ✓');
  } catch (err) {
    if (err instanceof PHIViolationError) {
      const box = document.getElementById('phiAlertBox');
      if (box) {
        box.innerHTML = `<strong>🛡️ حارس الخصوصية أوقف الحفظ:</strong><ul style="margin:6px 0; padding-right:18px;">${err.findings.map((f) => `<li>${esc(f.labelAr)} (${esc(f.snippet)})</li>`).join('')}</ul><button type="button" class="btn btn-amber" id="forceRedactBtn">طمس تلقائي [REDACTED] والحفظ</button>`;
        box.classList.remove('hidden');
        document.getElementById('forceRedactBtn').onclick = () => handleSafeSave(storeName, payload, editId, 'redact');
      }
    } else {
      showToast(err.message || 'حدث خطأ أثناء الحفظ');
    }
  }
}

// ---------- Global Event Delegation ----------
function bindEvents() {
  document.addEventListener('click', async (e) => {
    if (await handleErInteraction(e, { rerender: renderMain, notify: showToast })) return;
    if (handleOsceInteraction(e, { rerender: renderMain, notify: showToast })) return;
    if (handleStatInteraction(e, { rerender: renderMain })) return;
    if (await handlePatientEduInteraction(e, { db: state.db, refreshData, rerender: renderMain, notify: showToast })) return;
    if (await handleGoniometerInteraction(e, { rerender: renderMain, notify: showToast })) return;
    if (handleImplantsInteraction(e, { rerender: renderMain })) return;

    const resSubBtn = e.target.closest('[data-research-sub]');
    if (resSubBtn) { state.researchSub = resSubBtn.dataset.researchSub; renderMain(); return; }

    const modeBtn = e.target.closest('[data-set-mode]');
    if (modeBtn) { wipeGoniometerMemory(); state.mode = modeBtn.dataset.setMode; renderMain(); return; }

    const subBtn = e.target.closest('[data-subtab]');
    if (subBtn) { wipeGoniometerMemory(); state.subtab[state.mode] = subBtn.dataset.subtab; renderMain(); return; }

    const pocketSecBtn = e.target.closest('[data-pocket-sec]');
    if (pocketSecBtn) { wipeGoniometerMemory(); state.pocketSection = pocketSecBtn.dataset.pocketSec; renderMain(); return; }

    const chip = e.target.closest('[data-chip-field]');
    if (chip) {
      const form = chip.closest('form');
      form.querySelector(`input[name="${chip.dataset.chipField}"]`).value = chip.dataset.val;
      chip.parentElement.querySelectorAll('.chip').forEach((c) => c.classList.remove('selected'));
      chip.classList.add('selected');
      return;
    }

    const voiceBtn = e.target.closest('[data-voice-target]');
    if (voiceBtn) {
      const target = document.getElementById(voiceBtn.dataset.voiceTarget);
      if (!target) return;
      voiceBtn.textContent = '🔴 جارٍ الاستماع...';
      startVoiceDictation({
        onResult: (text) => { target.value = target.value ? `${target.value} ${text}` : text; target.dispatchEvent(new Event('input')); },
        onError: (msg) => showToast(msg),
        onEnd: () => { voiceBtn.textContent = '🎙️ إملاء'; },
      });
      return;
    }

    const actionEl = e.target.closest('[data-action]');
    if (!actionEl) return;
    const action = actionEl.dataset.action;

    if (action === 'close-modal') return closeModal();
    if (action === 'open-case-modal') return openCaseModal();
    if (action === 'open-preop-modal') return openPreopModal();
    if (action === 'open-content-modal') return openContentModal();
    if (action === 'open-research-modal') return openResearchModal();
    if (action === 'open-shift-modal') return openShiftModal();
    if (action === 'open-settings') return openSettingsModal();

    if (action === 'copy-competency-plan') {
      await copyCompetencyGapPrompt(state.cases, state.competencyTargets);
      showToast('تم نسخ خطة سد الفجوات لـ Gemini ✓');
      return;
    }
    if (action === 'toggle-theme') {
      state.theme = state.theme === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', state.theme);
      await setMeta(state.db, 'theme', state.theme, 'local_state');
      return;
    }
    if (action === 'toggle-graceful') {
      state.gracefulReset = !state.gracefulReset;
      await setMeta(state.db, 'graceful_reset', state.gracefulReset, 'local_state');
      document.getElementById('gracefulBtn').classList.toggle('active', state.gracefulReset);
      renderMain();
      return;
    }
    if (action === 'apply-sw-update' && state.waitingWorker) { state.waitingWorker.postMessage({ type: 'SKIP_WAITING' }); return; }
    if (action === 'quick-backup') {
      const env = await exportBackupEnvelope(state.db);
      const name = downloadBackupJSON(env, false);
      await refreshData();
      renderMain();
      showToast(`تم تنزيل: ${name}`);
      return;
    }
    if (action === 'edit-case') { const rec = state.cases.find((c) => c.id === actionEl.dataset.id); if (rec) openCaseModal(rec); return; }
    if (action === 'edit-preop') { const rec = state.preops.find((p) => p.id === actionEl.dataset.id); if (rec) openPreopModal(rec); return; }
    if (action === 'print-preop') { const rec = state.preops.find((p) => p.id === actionEl.dataset.id); if (rec) printPreopSheet(rec); return; }
    if (action === 'print-logbook') { printMonthlyLogbook(); return; }
    if (action === 'copy-case-prompt') {
      const rec = state.cases.find((c) => c.id === actionEl.dataset.id);
      if (!rec) return;
      await copyToClipboard(buildCasePrompt(rec, actionEl.dataset.gem));
      showToast('تم نسخ البرومبت لـ Gemini ✓');
      return;
    }
    if (action === 'case-to-reel') {
      const rec = state.cases.find((c) => c.id === actionEl.dataset.id);
      if (!rec) return;
      await saveRecord(state.db, 'content_items', { title: rec.reel_idea || `توعية طبية: ${rec.diagnosis}`, taxonomy: rec.taxonomy, pillar: 'medical_edu', format: 'Reel', status: 'idea', hook: '', script: rec.watch_out || '' }, { phiMode: 'redact' });
      await refreshData();
      showToast('تم تحويل الحالة إلى فكرة Reel ✓');
      return;
    }
    if (action === 'prepare-shift') {
      const next = state.shifts[0];
      const openQs = state.cases.filter((c) => c.study_question && !c.anki_exported).slice(0, 5).map((c) => `- ${c.diagnosis}: ${c.study_question}`).join('\n');
      await copyToClipboard(`[Prepare My Next Shift]\nالشفت: ${next ? `${next.type} (${next.date})` : 'نوبتجية عظام'}\n${next?.focus ? `التركيز: ${next.focus}\n` : ''}${openQs ? `أسئلة معلقة:\n${openQs}\n` : ''}جهز لي مراجعة سريعة لـ 15 دقيقة قبل الشفت.`);
      showToast('تم نسخ خطة Prepare Next Shift ✓');
      return;
    }
    if (action === 'toggle-anki') {
      const rec = state.cases.find((c) => c.id === actionEl.dataset.id);
      if (!rec) return;
      await saveRecord(state.db, 'cases', { id: rec.id, anki_exported: !rec.anki_exported }, { phiMode: 'off' });
      await refreshData();
      renderMain();
      return;
    }
    if (action === 'export-anki') {
      const res = exportAnkiCSV(state.cases);
      if (!res.count) return showToast('لا توجد أسئلة لتصديرها.');
      for (const id of res.exportedIds) await saveRecord(state.db, 'cases', { id, anki_exported: true }, { phiMode: 'off' });
      await refreshData();
      renderMain();
      showToast(`تم تصدير ${res.count} بطاقة لـ Anki ✓`);
      return;
    }
    if (action === 'copy-monthly-digest') {
      await copyToClipboard(buildMonthlyDigestPrompt(state));
      showToast('تم نسخ التحليل الشهري لـ Gemini ✓');
      return;
    }
    if (action === 'open-ref') {
      const val = document.getElementById('refLookupInput')?.value?.trim();
      if (!val) return showToast('اكتب اسم الكسر أولًا.');
      window.open(buildReferenceLinks(val)[actionEl.dataset.site], '_blank', 'noopener');
      return;
    }
    if (action === 'edit-tax-links') {
      const code = actionEl.dataset.code;
      const cur = state.driveLinks[code] || {};
      openModal(`ربط مجلدات ${code}`, `
        <form id="taxLinksForm" data-code="${code}">
          <div class="field"><label class="field-label">رابط Drive</label><input class="input ltr" type="url" name="drive" value="${esc(cur.drive || '')}" /></div>
          <div class="field"><label class="field-label">رابط NotebookLM</label><input class="input ltr" type="url" name="notebook" value="${esc(cur.notebook || '')}" /></div>
          <div style="display:flex; gap:8px; justify-content:flex-end;"><button type="button" class="btn" data-action="close-modal">إلغاء</button><button type="submit" class="btn btn-primary">حفظ</button></div>
        </form>`);
      return;
    }
    if (action === 'edit-research') { const rec = state.researchIdeas.find((r) => r.id === actionEl.dataset.id); if (rec) openResearchModal(rec); return; }
    if (action === 'copy-research-prompt') { const rec = state.researchIdeas.find((r) => r.id === actionEl.dataset.id); if (rec) { await copyToClipboard(buildResearchPrompt(rec)); showToast('تم النسخ لـ Research Gem ✓'); } return; }
    if (action === 'edit-content') { const rec = state.contentItems.find((i) => i.id === actionEl.dataset.id); if (rec) openContentModal(rec); return; }
    if (action === 'advance-content') {
      const rec = state.contentItems.find((i) => i.id === actionEl.dataset.id);
      const nextMap = { idea: 'scripted', scripted: 'filmed', filmed: 'published' };
      if (!rec || !nextMap[rec.status]) return;
      await saveRecord(state.db, 'content_items', { id: rec.id, status: nextMap[rec.status] }, { phiMode: 'off' });
      await refreshData();
      renderMain();
      return;
    }
    if (action === 'copy-content-prompt') { const rec = state.contentItems.find((i) => i.id === actionEl.dataset.id); if (rec) { await copyToClipboard(buildContentPrompt(rec)); showToast('تم النسخ لـ Brand Gem ✓'); } return; }
    if (action === 'delete-record') {
      if (!confirm('تأكيد الحذف؟')) return;
      await softDeleteRecord(state.db, actionEl.dataset.store, actionEl.dataset.id);
      await refreshData();
      renderMain();
      showToast('تم الحذف بأمان');
      return;
    }
    if (action === 'run-export-backup') {
      const pass = document.getElementById('exportPassInput')?.value || null;
      try {
        const env = await exportBackupEnvelope(state.db, { passphrase: pass || null });
        const file = downloadBackupJSON(env, Boolean(pass));
        await refreshData();
        renderBanners();
        showToast(`تم التصدير: ${file}`);
      } catch (err) { showToast(err.message); }
      return;
    }
    if (action === 'export-logbook-csv') {
      const res = exportLogbookCSV(state.cases);
      showToast(res.count ? `تم تصدير ${res.count} حالة ✓` : 'لا توجد حالات.');
      return;
    }
    if (action === 'preview-import') {
      const file = document.getElementById('importFileInput')?.files?.[0];
      if (!file) return showToast('اختر ملف النسخة الاحتياطية أولًا.');
      const pass = document.getElementById('importPassInput')?.value || null;
      try {
        const rawObj = JSON.parse(await file.text());
        if (isEncryptedEnvelope(rawObj) && !pass) return showToast('أدخل كلمة مرور فك التشفير أولًا.');
        const unwrapped = await unwrapBackupInput(rawObj, pass);
        const plan = previewMerge(await exportRawStores(state.db), unwrapped);
        state.pendingImport = { rawObj, passphrase: pass };
        document.getElementById('mergePreviewBox').innerHTML = `<div class="info-box" style="border:1px solid var(--emerald);"><strong>معاينة الدمج:</strong><div>جديد: ${plan.summary.inserted} | محدّث: ${plan.summary.updated} | محذوف: ${plan.summary.deleted} | تعارضات: ${plan.summary.conflicts}</div><button class="btn btn-primary" style="margin-top:8px;" data-action="confirm-merge">تأكيد الدمج الآن</button></div>`;
      } catch (err) { showToast(err.message); }
      return;
    }
    if (action === 'confirm-merge' && state.pendingImport) {
      try {
        const res = await executeMerge(state.db, state.pendingImport.rawObj, { passphrase: state.pendingImport.passphrase });
        state.pendingImport = null;
        await refreshData();
        closeModal();
        renderMain();
        showToast(`اكتمل الدمج (+${res.summary.inserted} جديد) ✓`);
      } catch (err) { showToast(err.message); }
      return;
    }
    if (action === 'rollback-merge') {
      if (!confirm('استرجاع الحالة قبل آخر دمج؟')) return;
      try {
        await restorePreMergeRollback(state.db);
        await refreshData();
        closeModal();
        renderMain();
        showToast('تم التراجع بنجاح ✓');
      } catch (err) { showToast(err.message); }
      return;
    }
    if (action === 'set-pin') {
      try {
        const hashed = await hashPin(document.getElementById('newPinInput')?.value || '');
        await setMeta(state.db, 'pin_hash', hashed, 'local_state');
        state.pinHash = hashed;
        showToast('تم تفعيل قفل PIN 🔒');
        openSettingsModal();
      } catch (err) { showToast(err.message); }
      return;
    }
    if (action === 'clear-pin') {
      await setMeta(state.db, 'pin_hash', null, 'local_state');
      state.pinHash = null;
      showToast('تم إلغاء قفل PIN.');
      openSettingsModal();
      return;
    }
  });

  document.getElementById('fabBtn').addEventListener('click', () => {
    if (state.mode === 'hospital') openCaseModal();
    else if (state.mode === 'study') openResearchModal();
    else openContentModal();
  });

  document.getElementById('dayModeSelect').addEventListener('change', async (e) => {
    state.dayMode = e.target.value;
    await setMeta(state.db, 'day_mode', state.dayMode, 'local_state');
    renderMain();
  });

  document.addEventListener('input', (e) => {
    handleErInteraction(e, { rerender: renderMain, notify: showToast });
    handlePatientEduInteraction(e, { db: state.db, refreshData, rerender: renderMain, notify: showToast });
    handleImplantsInteraction(e, { rerender: renderMain });
    if (e.target.id === 'searchInput') {
      state.searchQuery = e.target.value;
      renderMain();
      const el = document.getElementById('searchInput');
      if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
    } else if (e.target.id === 'pocketSearchInput') {
      state.pocketQuery = e.target.value;
      renderPocketSearchList();
    } else if (e.target.id === 'pedsWeightInput') {
      updatePocketCalculators();
    }
  });

  document.addEventListener('change', async (e) => {
    if (e.target.dataset.compTarget) {
      state.competencyTargets = await updateCompetencyTarget(state.db, state.competencyTargets, e.target.dataset.compTarget, e.target.value);
      renderMain();
      showToast('تم تحديث الهدف الجراحي ✓');
      return;
    }
    if (await handleErInteraction(e, { rerender: renderMain, notify: showToast })) return;
    if (handleStatInteraction(e, { rerender: renderMain })) return;
    if (await handleGoniometerInteraction(e, { rerender: renderMain, notify: showToast })) return;

    if (e.target.id === 'filterTaxSelect') { state.filterTaxonomy = e.target.value; renderMain(); }
    else if (e.target.id === 'filterRoleSelect') { state.filterRole = e.target.value; renderMain(); }
    else if (e.target.id === 'filterContentStatus') { state.filterContentStatus = e.target.value; renderMain(); }
    else if (e.target.id === 'filterContentPillar') { state.filterContentPillar = e.target.value; renderMain(); }
    else if (e.target.matches('[data-mirels], [data-tlics], [data-kocher], [data-mess]')) { updatePocketCalculators(); }
  });

  document.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target;
    const data = Object.fromEntries(new FormData(form).entries());
    if (form.id === 'caseForm') {
      data.needs_completion = form.querySelector('input[name="needs_completion"]').checked;
      await handleSafeSave('cases', data, form.dataset.editId);
    } else if (form.id === 'preopForm') {
      await handleSafeSave('preop_sheets', data, form.dataset.editId);
    } else if (form.id === 'contentForm') {
      data.metric_views = Number(data.metric_views || 0);
      data.metric_saves = Number(data.metric_saves || 0);
      data.metric_dms = Number(data.metric_dms || 0);
      data.metric_bookings = Number(data.metric_bookings || 0);
      await handleSafeSave('content_items', data, form.dataset.editId);
    } else if (form.id === 'researchForm') {
      await handleSafeSave('research_ideas', data, form.dataset.editId);
    } else if (form.id === 'shiftForm') {
      await handleSafeSave('shifts', data, '');
    } else if (form.id === 'taxLinksForm') {
      state.driveLinks[form.dataset.code] = { drive: data.drive || '', notebook: data.notebook || '' };
      await setMeta(state.db, 'drive_links', state.driveLinks, 'local_state');
      closeModal();
      renderMain();
      showToast('تم حفظ الروابط ✓');
    } else if (form.id === 'pinUnlockForm') {
      if (await verifyPin(document.getElementById('pinUnlockInput').value, state.pinHash)) {
        document.getElementById('pinOverlay').classList.add('hidden');
        document.getElementById('pinUnlockInput').value = '';
        renderMain();
      } else {
        document.getElementById('pinError').textContent = 'رمز PIN غير صحيح.';
      }
    }
  });

  bindCommandPaletteEvents((cmdId, typed) => {
    wipeGoniometerMemory();
    if (cmdId === 'cmd-new-case') return openCaseModal();
    if (cmdId === 'cmd-new-preop') return openPreopModal();
    if (cmdId === 'cmd-new-reel') return openContentModal();
    if (cmdId === 'cmd-sync') return openSettingsModal();

    if (cmdId === 'cmd-gonio') { state.mode = 'hospital'; state.subtab.hospital = 'pocket'; state.pocketSection = 'goniometer'; }
    else if (cmdId === 'cmd-screws-35') { state.mode = 'hospital'; state.subtab.hospital = 'pocket'; state.pocketSection = 'implants'; setImplantsQuickFilter('screws', /\d/.test(typed) ? typed : ''); }
    else if (cmdId === 'cmd-bailout') { state.mode = 'hospital'; state.subtab.hospital = 'pocket'; state.pocketSection = 'implants'; setImplantsQuickFilter('bailout', ''); }
    else if (cmdId === 'cmd-sbar' || cmdId === 'cmd-comp' || cmdId === 'cmd-asia' || cmdId === 'cmd-openfx') { state.mode = 'hospital'; state.subtab.hospital = 'er_tools'; }
    else if (cmdId === 'cmd-calc') { state.mode = 'hospital'; state.subtab.hospital = 'pocket'; state.pocketSection = 'calculators'; }
    else if (cmdId === 'cmd-approaches') { state.mode = 'hospital'; state.subtab.hospital = 'pocket'; state.pocketSection = 'approaches'; }
    else if (cmdId === 'cmd-class') { state.mode = 'hospital'; state.subtab.hospital = 'pocket'; state.pocketSection = 'classifications'; }
    else if (cmdId === 'cmd-competency') { state.mode = 'study'; state.subtab.study = 'competency'; }
    else if (cmdId === 'cmd-osce') { state.mode = 'study'; state.subtab.study = 'osce'; }
    else if (cmdId === 'cmd-stats') { state.mode = 'study'; state.subtab.study = 'research'; state.researchSub = 'stats'; }
    else if (cmdId === 'cmd-patient-edu') { state.mode = 'content'; state.subtab.content = 'patient_edu'; }
    renderMain();
  });
}

// ---------- Boot ----------
async function init() {
  state.db = await openOsteonDB();
  requestPersistentStorage();
  await loadLocalPreferences();
  await refreshData();
  bindEvents();
  registerSW();

  if (state.pinHash) document.getElementById('pinOverlay').classList.remove('hidden');
  else renderMain();
}

init().catch((err) => {
  document.getElementById('mainView').innerHTML = `<div class="phi-alert">تعذر تشغيل قاعدة البيانات المحلية: ${esc(err.message)}</div>`;
});

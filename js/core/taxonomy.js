/**
 * Osteon OS — Canonical Taxonomy & Orthopedic Diagnosis Dictionary
 * Path: js/core/taxonomy.js
 * Zero-dependency ES6 module.
 */

export const TAXONOMY_LIST = Object.freeze([
  {
    code: '01-TRAUMA',
    ar: 'جراحة الإصابات والكسور',
    en: 'Orthopedic Trauma',
    driveFolder: '01_Trauma_Fractures',
    ankiTag: 'osteon::trauma',
    color: '#10B981',
  },
  {
    code: '02-ARTHRO',
    ar: 'تغيير المفاصل',
    en: 'Arthroplasty',
    driveFolder: '02_Arthroplasty',
    ankiTag: 'osteon::arthro',
    color: '#38BDF8',
  },
  {
    code: '03-SPORTS',
    ar: 'جراحة الملاعب والمناظير',
    en: 'Sports Medicine',
    driveFolder: '03_Sports_Medicine',
    ankiTag: 'osteon::sports',
    color: '#22C55E',
  },
  {
    code: '04-SPINE',
    ar: 'جراحة العمود الفقري',
    en: 'Spine Surgery',
    driveFolder: '04_Spine_Surgery',
    ankiTag: 'osteon::spine',
    color: '#818CF8',
  },
  {
    code: '05-HAND',
    ar: 'اليد والطرف العلوي',
    en: 'Hand & Upper Limb',
    driveFolder: '05_Hand_UpperLimb',
    ankiTag: 'osteon::hand',
    color: '#F472B6',
  },
  {
    code: '06-PEDS',
    ar: 'جراحة عظام الأطفال',
    en: 'Pediatric Orthopedics',
    driveFolder: '06_Pediatric_Ortho',
    ankiTag: 'osteon::peds',
    color: '#FBBF24',
  },
  {
    code: '07-ONCO',
    ar: 'الأورام العظمية',
    en: 'Orthopedic Oncology',
    driveFolder: '07_Ortho_Oncology',
    ankiTag: 'osteon::onco',
    color: '#F87171',
  },
  {
    code: '08-FOOT',
    ar: 'جراحة القدم والكاحل',
    en: 'Foot & Ankle',
    driveFolder: '08_Foot_Ankle',
    ankiTag: 'osteon::foot',
    color: '#2DD4BF',
  },
  {
    code: '09-GEN',
    ar: 'العظام العامة والأساسيات',
    en: 'General & Basic Science',
    driveFolder: '09_General_BasicScience',
    ankiTag: 'osteon::gen',
    color: '#94A3B8',
  },
  {
    code: '00-INBOX',
    ar: 'غير مصنف مؤقتًا',
    en: 'Unclassified Inbox',
    driveFolder: '00_Inbox_Temp',
    ankiTag: 'osteon::inbox',
    color: '#F59E0B',
  },
]);

export const TAXONOMY_MAP = Object.freeze(
  Object.fromEntries(TAXONOMY_LIST.map((item) => [item.code, item]))
);

export const SURGICAL_ROLES = Object.freeze([
  { id: 'observed', ar: 'مشاهدة', en: 'Observed' },
  { id: 'assisted', ar: 'مساعد', en: 'Assisted' },
  { id: 'supervised', ar: 'تنفيذ تحت إشراف', en: 'Supervised' },
  { id: 'independent', ar: 'تنفيذ مستقل', en: 'Independent' },
]);

export const ANATOMICAL_SIDES = Object.freeze([
  { id: 'right', ar: 'يمين', en: 'Right (RT)' },
  { id: 'left', ar: 'يسار', en: 'Left (LT)' },
  { id: 'bilateral', ar: 'ثنائي', en: 'Bilateral' },
  { id: 'axial', ar: 'محوري / غير محدد', en: 'Axial / N/A' },
]);

export const CONTENT_PILLARS = Object.freeze([
  { id: 'medical_edu', ar: 'تثقيف طبي', en: 'Medical Education' },
  { id: 'myth_vs_fact', ar: 'خرافة وحقيقة', en: 'Myth vs Fact' },
  { id: 'prevention', ar: 'وقاية وحركة', en: 'Prevention & Awareness' },
  { id: 'patient_edu', ar: 'توعية المريض', en: 'Patient Education' },
  { id: 'personal_brand', ar: 'علامة شخصية', en: 'Personal Brand' },
]);

export const CONTENT_STATUSES = Object.freeze([
  { id: 'idea', ar: 'فكرة', en: 'Idea' },
  { id: 'scripted', ar: 'سكريبت جاهز', en: 'Scripted' },
  { id: 'filmed', ar: 'تم التصوير', en: 'Filmed' },
  { id: 'published', ar: 'منشور', en: 'Published' },
]);

export const DAY_MODES = Object.freeze([
  { id: 'regular', ar: 'يوم عمل عادي', en: 'Regular' },
  { id: 'on_call', ar: 'نوبتجية (On-Call)', en: 'On-Call' },
  { id: 'post_call', ar: 'بعد النوبتجية (Post-Call)', en: 'Post-Call' },
  { id: 'off_day', ar: 'إجازة / راحة', en: 'Off-Day' },
]);

export const DEFAULT_DIAGNOSIS_DICTIONARY = Object.freeze([
  { id: 'dx-nof', name: 'Fracture Neck of Femur (NOF)', taxonomy: '01-TRAUMA', classification: 'Garden / Pauwels', synonyms: ['nof', 'neck of femur', 'femoral neck', 'garden', 'pauwels', 'كسر عنق الفخذ', 'عنق الفخذ'] },
  { id: 'dx-it-femur', name: 'Intertrochanteric Femur Fracture', taxonomy: '01-TRAUMA', classification: 'AO/OTA 31A / Evans-Jensen', synonyms: ['it', 'intertrochanteric', 'trochanteric', 'pfna', 'dhs', 'بين المدورين', 'كسر المدور'] },
  { id: 'dx-femur-shaft', name: 'Femoral Shaft Fracture', taxonomy: '01-TRAUMA', classification: 'Winquist-Hansen / AO 32', synonyms: ['femur shaft', 'diaphyseal femur', 'imn femur', 'كسر ساق الفخذ', 'عظمة الفخذ'] },
  { id: 'dx-tibia-plateau', name: 'Tibial Plateau Fracture', taxonomy: '01-TRAUMA', classification: 'Schatzker / Three-Column', synonyms: ['tibial plateau', 'schatzker', 'كسر هضبة الظنبوب', 'اعلى القصبة'] },
  { id: 'dx-tibia-shaft', name: 'Tibial Shaft Fracture', taxonomy: '01-TRAUMA', classification: 'AO 42 / Gustilo-Anderson', synonyms: ['tibia shaft', 'both bone leg', 'gustilo', 'imn tibia', 'كسر الساق', 'القصبة'] },
  { id: 'dx-distal-radius', name: 'Distal Radius Fracture', taxonomy: '01-TRAUMA', classification: 'Frykman / Fernandez / AO 23', synonyms: ['distal radius', 'colles', 'smith', 'barton', 'كسر الكعبرة', 'الرسغ'] },
  { id: 'dx-prox-humerus', name: 'Proximal Humerus Fracture', taxonomy: '01-TRAUMA', classification: 'Neer', synonyms: ['proximal humerus', 'neer', 'philos', 'كسر اعلى العضد', 'الكتف'] },
  { id: 'dx-humeral-shaft', name: 'Humeral Shaft Fracture', taxonomy: '01-TRAUMA', classification: 'AO 12 / Holstein-Lewis', synonyms: ['humeral shaft', 'humerus', 'radial nerve', 'كسر العضد'] },
  { id: 'dx-clavicle', name: 'Clavicle Fracture', taxonomy: '01-TRAUMA', classification: 'Allman / Neer Distal', synonyms: ['clavicle', 'allman', 'كسر الترقوة', 'الترقوة'] },
  { id: 'dx-patella', name: 'Patella Fracture', taxonomy: '01-TRAUMA', classification: 'Descriptive / TBW', synonyms: ['patella', 'tbw', 'كسر الرضفة', 'الصابونة'] },
  { id: 'dx-pelvis-acetabulum', name: 'Pelvic Ring / Acetabular Fracture', taxonomy: '01-TRAUMA', classification: 'Young-Burgess / Letournel', synonyms: ['pelvis', 'acetabulum', 'young-burgess', 'letournel', 'كسر الحوض', 'حق الفخذ'] },
  { id: 'dx-knee-oa', name: 'Knee Osteoarthritis (TKA)', taxonomy: '02-ARTHRO', classification: 'Kellgren-Lawrence', synonyms: ['knee oa', 'tka', 'tkr', 'osteoarthritis knee', 'خشونة الركبة', 'تغيير مفصل الركبة'] },
  { id: 'dx-hip-oa-avn', name: 'Hip OA / Femoral Head AVN (THA)', taxonomy: '02-ARTHRO', classification: 'Ficat-Arlet / Tonnis', synonyms: ['hip oa', 'avn', 'tha', 'thr', 'ficat', 'خشونة الحوض', 'تآكل رأس الفخذ', 'تغيير مفصل الحوض'] },
  { id: 'dx-acl', name: 'ACL Tear / Instability', taxonomy: '03-SPORTS', classification: 'Grade I-III / Lachman', synonyms: ['acl', 'anterior cruciate', 'lachman', 'pivot shift', 'الرباط الصليبي', 'صليبي امامي'] },
  { id: 'dx-meniscus', name: 'Meniscal Tear', taxonomy: '03-SPORTS', classification: 'Bucket-Handle / Radial / Root', synonyms: ['meniscus', 'meniscal', 'bucket handle', 'الغضروف الهلالي', 'تمزق الغضروف'] },
  { id: 'dx-rotator-cuff', name: 'Rotator Cuff Tear / Shoulder Instability', taxonomy: '03-SPORTS', classification: 'Bankart / Hill-Sachs / Goutallier', synonyms: ['rotator cuff', 'supraspinatus', 'bankart', 'shoulder dislocation', 'قطع أوتار الكتف', 'خلع الكتف المتكرر'] },
  { id: 'dx-ldh', name: 'Lumbar Disc Herniation / Canal Stenosis', taxonomy: '04-SPINE', classification: 'MSU / Pfirrmann', synonyms: ['disc', 'ldh', 'sciatica', 'stenosis', 'انزلاق غضروفي', 'عرق النسا', 'ضيق القناة العصبية'] },
  { id: 'dx-spine-fx', name: 'Thoracolumbar Spine Fracture', taxonomy: '04-SPINE', classification: 'TLICS / AO Spine', synonyms: ['tlics', 'burst fracture', 'compression fracture', 'كسر الفقرات', 'العمود الفقري'] },
  { id: 'dx-scaphoid', name: 'Scaphoid Fracture / Nonunion', taxonomy: '05-HAND', classification: 'Herbert / Russe', synonyms: ['scaphoid', 'herbert', 'snuffbox', 'العظمة الزورقية', 'كسر الزورقية'] },
  { id: 'dx-cts', name: 'Carpal Tunnel Syndrome / Trigger Finger', taxonomy: '05-HAND', classification: 'Electrodiagnostic / Quinnell', synonyms: ['cts', 'carpal tunnel', 'trigger finger', 'اختناق العصب الأوسط', 'الاصبع الزنادي'] },
  { id: 'dx-flexor-tendon', name: 'Flexor / Extensor Tendon Injury', taxonomy: '05-HAND', classification: 'Verdan Zones I-V', synonyms: ['flexor tendon', 'verdan', 'fdp', 'fds', 'قطع أوتار اليد'] },
  { id: 'dx-schf', name: 'Pediatric Supracondylar Humerus Fracture', taxonomy: '06-PEDS', classification: 'Gartland I-IV', synonyms: ['supracondylar', 'gartland', 'schf', 'كسر فوق اللقمتين', 'كوع الاطفال'] },
  { id: 'dx-ddh', name: 'Developmental Dysplasia of the Hip (DDH)', taxonomy: '06-PEDS', classification: 'Graf / Tonnis', synonyms: ['ddh', 'hip dysplasia', 'graf', 'pavlik', 'خلع الورك الولادي'] },
  { id: 'dx-scfe-perthes', name: 'SCFE / Legg-Calve-Perthes Disease', taxonomy: '06-PEDS', classification: 'Loder / Herring Lateral Pillar', synonyms: ['scfe', 'perthes', 'slipped capital', 'انزلاق رأس الفخذ', 'بيرثيز'] },
  { id: 'dx-ctev', name: 'Clubfoot (CTEV)', taxonomy: '06-PEDS', classification: 'Pirani / Dimeglio', synonyms: ['ctev', 'clubfoot', 'ponseti', 'pirani', 'القدم المخلبية'] },
  { id: 'dx-bone-tumor', name: 'Primary Bone Tumor / Metastatic Lesion', taxonomy: '07-ONCO', classification: 'Enneking / Mirels Score', synonyms: ['osteosarcoma', 'ewing', 'gct', 'mirels', 'enneking', 'pathologic fracture', 'ورم عظمي', 'كسر مرضي'] },
  { id: 'dx-ankle-fx', name: 'Ankle / Malleolar Fracture', taxonomy: '08-FOOT', classification: 'Weber / Lauge-Hansen', synonyms: ['ankle', 'weber', 'lauge-hansen', 'bimalleolar', 'trimalleolar', 'كسر الكاحل'] },
  { id: 'dx-calcaneus-pilon', name: 'Calcaneus / Tibial Pilon Fracture', taxonomy: '08-FOOT', classification: 'Sanders / Ruedi-Allgower', synonyms: ['calcaneus', 'sanders', 'bohler', 'pilon', 'كسر الكعب', 'بيلون'] },
  { id: 'dx-achilles', name: 'Achilles Tendon Rupture / Plantar Fasciitis', taxonomy: '08-FOOT', classification: 'Thompson Test', synonyms: ['achilles', 'plantar fasciitis', 'وتر اخيل', 'الشوكة العظمية'] },
  { id: 'dx-infection', name: 'Septic Arthritis / Osteomyelitis / Compartment Syndrome', taxonomy: '09-GEN', classification: 'Kocher / Cierny-Mader', synonyms: ['septic arthritis', 'osteomyelitis', 'compartment', 'kocher', 'تسوس العظام', 'التهاب صديدي', 'متلازمة الحيز'] },
]);

export function normalizeQuery(str) {
  if (!str || typeof str !== 'string') return '';
  return str
    .toLowerCase()
    .trim()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[\u064B-\u065F]/g, '')
    .replace(/\s+/g, ' ');
}

export function searchDiagnoses(query, customEntries = []) {
  const q = normalizeQuery(query);
  const pool = [...DEFAULT_DIAGNOSIS_DICTIONARY, ...customEntries];
  if (!q) return pool.slice(0, 12);

  return pool
    .map((entry) => {
      const nameNorm = normalizeQuery(entry.name);
      const classNorm = normalizeQuery(entry.classification || '');
      const syns = (entry.synonyms || []).map(normalizeQuery);

      let score = 0;
      if (nameNorm === q || syns.includes(q)) score = 100;
      else if (nameNorm.startsWith(q) || syns.some((s) => s.startsWith(q))) score = 75;
      else if (nameNorm.includes(q) || syns.some((s) => s.includes(q)) || classNorm.includes(q)) score = 50;

      return { entry, score };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((item) => item.entry);
}

export function resolveTaxonomy(diagnosisText, customEntries = []) {
  const matches = searchDiagnoses(diagnosisText, customEntries);
  if (matches.length > 0 && TAXONOMY_MAP[matches[0].taxonomy]) {
    return matches[0].taxonomy;
  }
  return '00-INBOX';
}

export function isValidTaxonomy(code) {
  return Boolean(code && TAXONOMY_MAP[code]);
}

export function buildReferenceLinks(topicText) {
  const q = encodeURIComponent((topicText || '').trim());
  if (!q) return null;
  return {
    ao: `https://surgeryreference.aofoundation.org/search?q=${q}`,
    orthobullets: `https://www.orthobullets.com/search?q=${q}`,
    pubmed: `https://pubmed.ncbi.nlm.nih.gov/?term=${q}+orthopedic`,
  };
}

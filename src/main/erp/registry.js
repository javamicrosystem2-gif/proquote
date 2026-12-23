'use strict';
// ============================================================
// سجل المهن — قلب «حزم المهن» في نظام ERP
// كل مهنة حزمة من الأعلام والحقول الديناميكية: تُضاف مهنة بتعريف هنا فقط، بلا
// جداول جديدة ولا تعديل في نواة النظام. الأعلام تُشكّل الشاشات، والحقول (نوعها
// وإلزامها وخياراتها) تُعرض في النماذج وتُتحقق منها الخلفية.
// ============================================================

const FAMILIES = { retail: 'تجارة', food: 'طعام وضيافة', health: 'صحة', service: 'خدمة', project: 'حرف ومشروعات', production: 'إنتاج' };

// أعلام تعمل في هذا الإصدار، وما هو معرَّف ويظهر «قريباً» حتى مرحلته
const ACTIVE_FLAGS = ['pos', 'batches', 'expiry', 'fefo', 'weighted', 'units', 'variants', 'dimensions', 'tables', 'recipes', 'modifiers'];
const PENDING_FLAGS = { projects: 'المشروعات ومراحلها', appointments: 'المواعيد', production: 'أوامر الإنتاج', serials: 'الأرقام التسلسلية' };
const FLAG_LABELS = { pos: 'كاشير', batches: 'تشغيلات', expiry: 'تواريخ صلاحية', fefo: 'الأقرب صلاحية أولاً', weighted: 'بيع بالوزن', units: 'وحدات متعددة', variants: 'نسخ مقاس ولون', dimensions: 'أبعاد وتسعير بالمساحة',
  tables: 'طاولات وطلبات ومطبخ', recipes: 'وصفات ومكونات', modifiers: 'أحجام وإضافات ووجبات' };
const FIELD_TYPES = ['text', 'number', 'date', 'select', 'textarea', 'checkbox'];

const DEFAULT_TYPE = 'supermarket';
const f = (key, label, type, extra) => Object.assign({ key, label, type }, extra || {});
const opt = (key, label, options, extra) => f(key, label, 'select', Object.assign({ options }, extra || {}));

const PROFESSIONS = [
  { id: 'supermarket', name: 'سوبر ماركت', family: 'retail', icon: 'cart-shopping',
    flags: { pos: 1, batches: 1, expiry: 1, weighted: 1, units: 1 },
    fields: { product: [f('brand', 'العلامة التجارية', 'text'), f('size', 'الحجم الظاهر', 'text'), f('shelf', 'الرف', 'text')], customer: [f('cardNo', 'رقم كارت العميل', 'text')], sale: [] },
    doc: { sale: 'فاتورة بيع', customer: 'عميل' } },
  { id: 'grocery', name: 'بقالة وتجارة عامة', family: 'retail', icon: 'store',
    flags: { pos: 1, units: 1, batches: 1, expiry: 1 },
    fields: { product: [f('brand', 'العلامة التجارية', 'text'), f('origin', 'بلد المنشأ', 'text')], customer: [], sale: [] },
    doc: { sale: 'فاتورة بيع', customer: 'عميل' } },
  { id: 'pharmacy', name: 'صيدلية', family: 'health', icon: 'prescription-bottle-medical',
    flags: { pos: 1, batches: 1, expiry: 1, fefo: 1, units: 1 },
    fields: {
      product: [f('scientificName', 'الاسم العلمي', 'text', { req: 1 }), f('manufacturer', 'الشركة المنتجة', 'text'), f('regNo', 'رقم التسجيل', 'text'),
        opt('form', 'الشكل الصيدلاني', ['أقراص', 'كبسولات', 'شراب', 'حقن', 'مرهم', 'قطرة', 'كيس', 'أخرى']), f('prescription', 'يُصرف بوصفة', 'checkbox')],
      customer: [f('phone2', 'هاتف بديل', 'text'), f('birthYear', 'سنة الميلاد', 'number'), f('notes', 'ملاحظات', 'textarea')], sale: []
    },
    doc: { sale: 'فاتورة بيع', customer: 'مريض' } },
  { id: 'restaurant', name: 'مطاعم وكافيهات', family: 'food', icon: 'utensils',
    flags: { pos: 1, tables: 1, recipes: 1, modifiers: 1, batches: 1, expiry: 1 },
    // الطاولة وعدد الأشخاص صارت حقول الطلب الحقيقية (orders) لا حقولاً حرة في الفاتورة
    fields: {
      product: [f('prepTime', 'وقت التحضير بالدقائق', 'number'), opt('kind', 'النوع', ['وجبة', 'مشروب', 'حلويات', 'إضافة', 'مكون'])],
      customer: [], sale: []
    },
    doc: { sale: 'إيصال طلب', customer: 'عميل' } },
  { id: 'bakery', name: 'مخبوزات وحلويات', family: 'food', icon: 'bread-slice',
    flags: { pos: 1, weighted: 1, recipes: 1, batches: 1, expiry: 1 },
    fields: { product: [f('shelfLife', 'الصلاحية بالأيام', 'number')], customer: [], sale: [] },
    doc: { sale: 'فاتورة بيع', customer: 'عميل' } },
  { id: 'clothing', name: 'ملابس وأحذية', family: 'retail', icon: 'shirt',
    flags: { pos: 1, variants: 1, units: 1 },
    fields: {
      product: [f('size', 'المقاس', 'text', { req: 1 }), f('color', 'اللون', 'text', { req: 1 }), opt('season', 'الموسم', ['صيفي', 'شتوي', 'خريفي', 'ربيعي', 'كل المواسم']), f('brand', 'العلامة التجارية', 'text')],
      customer: [f('size', 'المقاس المفضل', 'text')], sale: []
    },
    variants: { sizes: ['XS', 'S', 'M', 'L', 'XL', 'XXL'], colors: ['أسود', 'أبيض', 'أزرق', 'أحمر'] },
    doc: { sale: 'فاتورة بيع', customer: 'عميل' } },
  { id: 'electronics', name: 'إلكترونيات وجوال', family: 'retail', icon: 'mobile-screen',
    flags: { pos: 1, serials: 1, units: 1 },
    fields: { product: [f('brand', 'العلامة التجارية', 'text'), f('model', 'الموديل', 'text'), f('warranty', 'الضمان بالشهور', 'number')], customer: [f('phone2', 'هاتف بديل', 'text')], sale: [] },
    doc: { sale: 'فاتورة بيع', customer: 'عميل' } },
  { id: 'autoparts', name: 'قطع غيار', family: 'retail', icon: 'gear',
    flags: { pos: 1 },
    fields: {
      product: [f('make', 'السيارة', 'text'), f('model', 'الموديل', 'text'), f('year', 'سنة الصنع', 'number'), f('oemNo', 'رقم القطعة الأصلي', 'text'),
        opt('position', 'الموضع', ['أمامي', 'خلفي', 'يمين', 'يسار', 'داخلية', 'محرك'])],
      customer: [], sale: []
    },
    doc: { sale: 'فاتورة بيع', customer: 'عميل' } },
  { id: 'hardware', name: 'أدوات صحية وكهرباء', family: 'retail', icon: 'wrench',
    flags: { pos: 1, dimensions: 1, units: 1 },
    fields: { product: [f('brand', 'العلامة التجارية', 'text'), f('diameter', 'القطر', 'text'), opt('voltage', 'الفولت', ['12', '24', '220', '380'])], customer: [], sale: [] },
    doc: { sale: 'فاتورة بيع', customer: 'عميل' } },
  { id: 'stationery', name: 'مكتبات وقرطاسية', family: 'retail', icon: 'book',
    flags: { pos: 1, units: 1 },
    fields: { product: [f('grade', 'الصف أو المستوى', 'text'), f('subject', 'المادة', 'text'), f('publisher', 'الناشر', 'text')], customer: [], sale: [] },
    doc: { sale: 'فاتورة بيع', customer: 'عميل' } },
  { id: 'glass', name: 'زجاج', family: 'project', icon: 'window-maximize',
    flags: { pos: 1, dimensions: 1, units: 1 },
    fields: {
      product: [opt('thickness', 'السماكة (مم)', ['3', '4', '5', '6', '8', '10', '12'], { req: 1 }), opt('kind', 'النوع', ['عادي', 'سيكوريت', 'عازل', 'مرايا', 'ملون'])],
      customer: [], sale: [f('width', 'العرض (سم)', 'number'), f('height', 'الارتفاع (سم)', 'number')]
    },
    doc: { sale: 'فاتورة قطع', customer: 'عميل' } },
  { id: 'wood', name: 'أخشاب', family: 'project', icon: 'tree',
    flags: { pos: 1, dimensions: 1, units: 1 },
    fields: {
      product: [opt('thickness', 'السماكة (مم)', ['3', '6', '9', '12', '18', '25'], { req: 1 }), opt('kind', 'النوع', ['زان', 'سويدي', 'MDF', 'خشب طبيعي', 'أبلاك']), opt('grade', 'الدرجة', ['أولى', 'ثانية', 'ثالثة'])],
      customer: [], sale: [f('width', 'العرض (سم)', 'number'), f('height', 'الطول (سم)', 'number')]
    },
    doc: { sale: 'فاتورة قطع', customer: 'عميل' } },
  { id: 'contracting', name: 'مقاولات', family: 'project', icon: 'helmet-safety',
    flags: { units: 1, projects: 1 },
    fields: { product: [opt('kind', 'النوع', ['خامات', 'عمالة', 'معدات', 'نقل'])], customer: [f('projectAddress', 'عنوان المشروع', 'text'), opt('projectType', 'نوع المشروع', ['سكني', 'تجاري', 'إداري', 'طرق', 'بنية تحتية'])], sale: [] },
    doc: { sale: 'فاتورة', customer: 'مالك المشروع' } },
  { id: 'decor', name: 'ديكور', family: 'project', icon: 'couch',
    flags: { dimensions: 1, projects: 1 },
    fields: { product: [opt('room', 'الغرفة', ['صالة', 'نوم', 'مطبخ', 'حمام', 'مكتب', 'مدخل']), f('material', 'الخامة', 'text'), f('color', 'اللون', 'text')], customer: [f('style', 'الستايل المفضل', 'text')], sale: [] },
    doc: { sale: 'فاتورة', customer: 'عميل' } },
  { id: 'engineering', name: 'هندسة واستشارات', family: 'service', icon: 'compass-drafting',
    flags: { projects: 1 },
    fields: { product: [opt('serviceType', 'نوع العمل', ['تصميم', 'إشراف', 'استشارة', 'دراسة', 'مقايسة'])], customer: [opt('projectType', 'نوع العمل', ['تصميم', 'إشراف', 'استشارة', 'دراسة']), f('landArea', 'مساحة الأرض', 'number'), f('location', 'الموقع', 'text')], sale: [] },
    doc: { sale: 'فاتورة خدمات', customer: 'عميل' } },
  { id: 'clinic', name: 'عيادة طبية', family: 'health', icon: 'user-doctor',
    flags: { pos: 1, appointments: 1 },
    fields: {
      product: [f('specialty', 'التخصص', 'text')],
      customer: [f('birthDate', 'تاريخ الميلاد', 'date'), opt('gender', 'النوع', ['ذكر', 'أنثى']), opt('bloodType', 'فصيلة الدم', ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']), f('allergies', 'حساسية', 'textarea'), opt('insurance', 'التأمين', ['بلا', 'تأمين صحي', 'نقابة'])],
      sale: []
    },
    doc: { sale: 'إيصال كشف', customer: 'مريض' } },
  { id: 'accounting', name: 'محاسبة', family: 'service', icon: 'calculator',
    flags: { pos: 1 },
    fields: {
      product: [opt('serviceType', 'نوع الخدمة', ['قوائم مالية', 'ضرائب', 'رواتب', 'تأسيس شركات', 'مراجعة'])],
      customer: [f('taxNumber', 'الرقم الضريبي', 'text'), f('regNo', 'السجل التجاري', 'text'), opt('activity', 'النشاط', ['فردي', 'شركات', 'منشآت']), f('fiscalYear', 'بداية السنة المالية', 'date')], sale: []
    },
    doc: { sale: 'فاتورة أتعاب', customer: 'منشأة' } },
  { id: 'legal', name: 'محاماة', family: 'service', icon: 'scale-balanced',
    flags: { pos: 1 },
    fields: {
      product: [opt('serviceType', 'نوع الخدمة', ['مرافعة', 'استشارة', 'تحرير عقود', 'توثيق'])],
      customer: [f('caseNo', 'رقم القضية', 'text'), f('court', 'المحكمة', 'text'), f('opponent', 'الخصم', 'text'), opt('caseType', 'نوع القضية', ['جنائي', 'مدني', 'تجاري', 'أسري', 'إداري']), f('nextSession', 'الجلسة القادمة', 'date')], sale: []
    },
    doc: { sale: 'فاتورة أتعاب', customer: 'موكل' } },
  { id: 'factory', name: 'مصانع', family: 'production', icon: 'industry',
    flags: { units: 1, production: 1 },
    fields: { product: [f('line', 'خط الإنتاج', 'text'), f('raw', 'خامة أولية', 'checkbox')], customer: [], sale: [] },
    doc: { sale: 'فاتورة بيع', customer: 'عميل' } },
  { id: 'beauty', name: 'صالونات وتجميل', family: 'service', icon: 'scissors',
    flags: { pos: 1, appointments: 1 },
    fields: { product: [f('duration', 'المدة بالدقائق', 'number'), opt('gender', 'القسم', ['رجالي', 'نسائي', 'لكل'])], customer: [f('phone2', 'هاتف بديل', 'text'), f('notes', 'ملاحظات', 'textarea')], sale: [] },
    doc: { sale: 'إيصال', customer: 'عميل' } }
];

const byId = new Map(PROFESSIONS.map(p => [p.id, p]));

function get(id) { return byId.get(String(id || '')) || null; }
function exists(id) { return byId.has(String(id || '')); }

// ما تراه الواجهة: الأعلام العاملة منطقية، والقادمة أسماء معروضة
function view(p) {
  const flags = {}, pending = [];
  Object.keys(p.flags || {}).forEach(k => { if (p.flags[k]) { if (ACTIVE_FLAGS.indexOf(k) >= 0) flags[k] = true; else pending.push({ flag: k, label: PENDING_FLAGS[k] || k }); } });
  return { id: p.id, name: p.name, family: p.family, familyName: FAMILIES[p.family] || p.family, icon: p.icon, flags, pending, fields: p.fields, doc: p.doc, variants: p.variants || null };
}
function list() { return PROFESSIONS.map(view); }

function fieldDefs(businessType, entity) {
  const p = get(businessType);
  return p && p.fields && Array.isArray(p.fields[entity]) ? p.fields[entity] : [];
}

// التحقق من الحقول الديناميكية بحسب تعريفها في مهنة الصنف/العميل — تُنفَّذ في الخلفية
function validateAttrs(businessType, entity, attrs) {
  const defs = fieldDefs(businessType, entity);
  const out = {};
  if (attrs == null) return { ok: true, attrs: {} };
  if (typeof attrs !== 'object' || Array.isArray(attrs)) return { ok: false, error: 'الحقول الإضافية يجب أن تكون كائناً' };
  for (const d of defs) {
    let v = attrs[d.key];
    if (v === undefined || v === null || v === '') {
      if (d.req) return { ok: false, error: '«' + d.label + '» حقل إلزامي' };
      continue;
    }
    if (d.type === 'number') { v = Number(v); if (!Number.isFinite(v)) return { ok: false, error: '«' + d.label + '» يجب أن يكون رقماً' }; }
    else if (d.type === 'checkbox') { v = !!v; }
    else if (d.type === 'date') { v = String(v); if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return { ok: false, error: '«' + d.label + '» تاريخ غير صالح' }; }
    else if (d.type === 'select') { v = String(v); if ((d.options || []).indexOf(v) < 0) return { ok: false, error: '«' + d.label + '» قيمة خارج الخيارات' }; }
    else { v = String(v).slice(0, 500); }
    out[d.key] = v;
  }
  return { ok: true, attrs: out };
}

module.exports = {
  PROFESSIONS, FAMILIES, FLAG_LABELS, PENDING_FLAGS, FIELD_TYPES, DEFAULT_TYPE,
  list, get, exists, view, fieldDefs, validateAttrs
};

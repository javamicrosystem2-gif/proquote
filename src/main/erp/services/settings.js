'use strict';
// إعدادات نظام ERP — مخزنة في قاعدته الخاصة (erp_settings) لا في إعدادات البرنامج العامة
const DEFAULTS = {
  receipt: { width: 80, header: '', footer: 'شكراً لزيارتكم', showLogo: true, printAuto: true, showQr: false, qrText: '' },
  pos: { requireShift: false, negativeStock: 'warn', openDrawerOnCash: true },
  // الضريبة: احتسابها، وجهة الفاتورة الإلكترونية (لا مصرية · eg مصرية · sa سعودية)، ورقم بائع يغطي رقم الشركة إن كان فارغاً
  tax: { pricesIncludeTax: true, defaultRate: 0, authority: 'none', vatNumber: '' },
  printers: { receipt: '', label: '', report: '' },
  general: { defaultBranch: '', salePrefix: 'S', returnPrefix: 'R', nearExpiryDays: 30, countReminderDays: 0 },
  // شاشة المطبخ: حدود التأخير بالدقائق والصوت
  kds: { warnMin: 10, alarmMin: 15, sound: true },
  // الفاتورة الإلكترونية: ختم كل بيع برقمه ورمزه، وإرسال المصرية تلقائياً عبر ملف الربط الموجود في البرنامج
  // (profile_id: ملف المنظومة المستخدم، أو الفارغ لملفه الافتراضي)
  einvoice: { auto: true, autoSubmit: false, profile_id: '' }
};
const ENUMS = { 'pos.negativeStock': ['block', 'warn', 'allow'], 'receipt.width': [58, 80], 'tax.authority': ['none', 'eg', 'sa'] };

function clone(o) { return JSON.parse(JSON.stringify(o)); }

// الإعدادات الفعلية = الافتراضية مدمجاً عليها ما حُفظ (فلا ينقص مفتاح أضيف لاحقاً)
function all(db) {
  const out = clone(DEFAULTS);
  for (const row of db.prepare('SELECT key, value FROM erp_settings').all()) {
    if (!out[row.key]) continue;
    try { const v = JSON.parse(row.value); if (v && typeof v === 'object' && !Array.isArray(v)) Object.assign(out[row.key], v); } catch (_) {}
  }
  return out;
}
function get(db, key) { const o = all(db); return key ? o[key] : o; }

// حفظ جزئي: كل قيمة تطابق نوع الافتراضي، والقوائم المحصورة داخل خياراتها
function set(db, patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('صيغة الإعدادات غير صالحة');
  const cur = all(db);
  const n = { num: 0, str: 0, bool: 0 };
  for (const key of Object.keys(patch)) {
    if (!DEFAULTS[key] || !patch[key] || typeof patch[key] !== 'object') continue;
    for (const k of Object.keys(patch[key])) {
      const d = DEFAULTS[key][k];
      if (d === undefined) continue;
      let v = patch[key][k];
      const path = key + '.' + k;
      if (ENUMS[path]) { if (ENUMS[path].indexOf(v) < 0) continue; }
      if (typeof d === 'boolean') v = !!v;
      else if (typeof d === 'number') {
        v = Number(v); if (!Number.isFinite(v)) continue;
        // لكل رقم حدوده: خارجها يُرفض ولا يُحفظ
        const RANGE = { defaultRate: [0, 100], nearExpiryDays: [1, 365], countReminderDays: [0, 365], warnMin: [1, 600], alarmMin: [1, 600] }[k];
        if (RANGE && (v < RANGE[0] || v > RANGE[1])) continue;
      }
      else if (path === 'tax.vatNumber') { v = String(v == null ? '' : v).replace(/[^0-9A-Za-z\-]/g, '').slice(0, 30); }
      else { v = String(v == null ? '' : v).slice(0, 300); }
      cur[key][k] = v;
    }
    db.prepare('INSERT INTO erp_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, JSON.stringify(cur[key]));
  }
  return get(db);
}

module.exports = { DEFAULTS, get, set, all };

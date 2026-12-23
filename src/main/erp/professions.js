'use strict';
// ============================================================
// أقسام المهن — كل مهنة مفعّلة في نظام ERP قسم من الدرجة الأولى: تُختار عند
// أول استخدام وتُدار من إعدادات ERP، وكل قسم مستقل بأدواته (الأعلام) وحقوله
// الإضافية وتصنيفاته وأصنافه وعملائه وفواتيره. الفروع مواقع مشتركة بين الأقسام.
// سجل المهن (registry.js) يعرّف المهن العشرين؛ هذا الموديول يعرف أيها مفعّل هنا.
// ============================================================
const registry = require('./registry');
const { ErpError, now } = require('./db');

function all(db) { return db.prepare('SELECT * FROM professions ORDER BY pos, id').all(); }
// المفعّل منها فقط وبترتيبه — وما حُذف من السجل يُتجاهل بلا خطأ
function enabledIds(db) { return all(db).filter(p => p.active).map(p => p.id).filter(id => registry.exists(id)); }
function isEnabled(db, id) {
  if (!id || !registry.exists(id)) return false;
  const r = db.prepare('SELECT active FROM professions WHERE id = ?').get(String(id));
  return !!(r && r.active);
}

// ما كان بلا قسم (استُورد بلا نوع قبل الأقسام أو معه) يصبح من القسم الأول المفعّل
function attach(db, id) {
  db.prepare("UPDATE products SET business_type = ? WHERE (business_type IS NULL OR business_type = '') AND deleted_at IS NULL").run(id);
  db.prepare("UPDATE customers SET business_type = ? WHERE (business_type IS NULL OR business_type = '') AND deleted_at IS NULL").run(id);
  db.prepare("UPDATE categories SET business_type = ? WHERE business_type IS NULL OR business_type = ''").run(id);
}

// أول فتح بعد الترقية (أو استعادة نسخة أقدم من الأقسام): تُفعَّل كل مهنة لها أصناف
// أو عملاء فعلاً — فلا يتغير أمام المستخدم شيء سوى أن كل مهنة صارت قسماً.
// قاعدة جديدة بلا بيانات: لا يُفعَّل شيء — تظهر بطاقة اختيار المهنة.
function seed(db) {
  const types = new Set();
  for (const t of ['products', 'customers']) {
    for (const r of db.prepare("SELECT DISTINCT business_type AS t FROM " + t + " WHERE business_type IS NOT NULL AND business_type <> '' AND deleted_at IS NULL").all()) if (registry.exists(r.t)) types.add(r.t);
  }
  const at = now();
  let pos = 10;
  const ins = db.prepare('INSERT OR IGNORE INTO professions(id,pos,active,at,by) VALUES(?,?,1,?,NULL)');
  for (const p of registry.PROFESSIONS) if (types.has(p.id)) { ins.run(p.id, pos, at); pos += 10; }
  const first = enabledIds(db)[0];
  if (first) attach(db, first);
}

// يُنفَّذ مرة لكل قاعدة (علم prof_seeded)، وبعد كل استعادة نسخة خالية من الأقسام
function ensureSeeded(db) {
  let done = null;
  try { done = (db.prepare("SELECT value FROM erp_meta WHERE key = 'prof_seeded'").get() || {}).value; } catch (_) { return; }
  if (done === '1') return false;
  db.transaction(() => { seed(db); db.prepare("INSERT INTO erp_meta(key,value) VALUES('prof_seeded','1') ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(); })();
  return true;
}

// تفعيل مهنة (إنشاء قسمها) — إن كانت أول قسم فما كان بلا قسم يصبح منه
function enable(db, id, by) {
  id = String(id || '');
  const p = registry.get(id);
  if (!p) throw new ErpError('NO_PROFESSION', 'المهنة غير معرفة');
  // القسم وإلحاق ما كان بلا قسم بمعاملة واحدة: لا يبقى قسم مفعّل نصف إنشاء إن تعثر الإلحاق
  return db.transaction(() => {
    const wasEmpty = enabledIds(db).length === 0;
    const row = db.prepare('SELECT * FROM professions WHERE id = ?').get(id);
    const pos = ((db.prepare('SELECT COALESCE(MAX(pos),0) AS m FROM professions').get() || {}).m || 0) + 10;
    const at = now();
    if (row) db.prepare('UPDATE professions SET active = 1, pos = ? WHERE id = ?').run(row.active ? row.pos : pos, id);
    else db.prepare('INSERT INTO professions(id,pos,active,at,by) VALUES(?,?,1,?,?)').run(id, pos, at, by || null);
    if (wasEmpty) attach(db, id);
    return db.prepare('SELECT * FROM professions WHERE id = ?').get(id);
  })();
}

// إيقاف قسم: لا يُوقف وفيه أصناف أو عملاء أو تصنيفات — تُنقل أو تُحذف أولاً (فواتيره القديمة تبقى في تقاريرها)
function counts(db, id) {
  const n = (sql, ...a) => { try { return db.prepare(sql).get(...a).c; } catch (_) { return 0; } };
  return {
    products: n('SELECT COUNT(*) AS c FROM products WHERE business_type = ? AND deleted_at IS NULL', id),
    customers: n('SELECT COUNT(*) AS c FROM customers WHERE business_type = ? AND deleted_at IS NULL', id),
    categories: n('SELECT COUNT(*) AS c FROM categories WHERE business_type = ? AND deleted_at IS NULL', id),
    sales: n("SELECT COUNT(*) AS c FROM sales WHERE business_type = ? AND status <> 'held'", id)
  };
}

function disable(db, id) {
  id = String(id || '');
  const row = db.prepare('SELECT * FROM professions WHERE id = ?').get(id);
  if (!row) throw new ErpError('NO_PROFESSION', 'القسم غير موجود');
  const c = counts(db, id);
  const used = c.products + c.customers + c.categories;
  if (used) {
    const parts = [];
    if (c.products) parts.push(c.products + ' صنفاً');
    if (c.customers) parts.push(c.customers + ' عميلاً');
    if (c.categories) parts.push(c.categories + ' تصنيفاً');
    throw new ErpError('IN_USE', 'في القسم ' + parts.join(' و') + ' — انقلها لقسم آخر أو احذفها أولاً');
  }
  db.prepare('UPDATE professions SET active = 0 WHERE id = ?').run(id);
  return { ok: true };
}

// قسم صالح للأصناف والعملاء: معرَّف ومفعّل
function mustBeEnabled(db, id) {
  id = String(id || '');
  const p = registry.get(id);
  if (!p) throw new ErpError('NO_PROFESSION', 'اختر القسم أولاً');
  if (!isEnabled(db, id)) throw new ErpError('PROF_DISABLED', 'فعّل قسم «' + p.name + '» أولاً من إعدادات ERP');
  return id;
}

module.exports = { all, enabledIds, isEnabled, seed, ensureSeeded, enable, disable, counts, attach, mustBeEnabled };

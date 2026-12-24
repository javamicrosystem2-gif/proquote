'use strict';
// الأصناف: دليل مشترك لكل الفروع (المخزون لكل فرع على حدة) — باركودات ووحدات متعددة
// وحقول ديناميكية من سجل المهن تُتحقق منها الخلفية عند الحفظ
const { ErpError, now, uid, outbox, audit } = require('../db');
const registry = require('../registry');
const settings = require('./settings');
const { num, str, parse, round2, bool, qtyOf, totalQtyOf, productMust, page, like, saveCsv, imageThumb } = require('./common');
const session = require('../session');

const BASE_UNIT = 'قطعة';
const MAX_IMAGE = 600 * 1024;
const MAX_THUMB = 64 * 1024;
const THUMB_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/;
const recipes = require('./recipes');

function rowView(db, p, branchId) {
  const kind = recipes.kindOf(p, db);
  return Object.assign({}, p, {
    attrs: parse(p.attrs, null), track_stock: !!p.track_stock, use_batches: !!p.use_batches, active: !!p.active,
    // نوع الصنف (يُباع كما هو · يُحضَّر من وصفة · مكوّن) وهل له وصفة تُخصم مكوناتها مع البيع
    kind, kindLabel: recipes.KIND_LABELS[kind],
    has_recipe: !!db.prepare('SELECT 1 FROM recipes WHERE product_id = ? AND deleted_at IS NULL LIMIT 1').get(p.id),
    qty: round2(branchId ? qtyOf(db, branchId, p.id) : totalQtyOf(db, p.id))
  });
}

function getProduct(ctx, id, branchId) {
  const { db } = ctx;
  const p = id ? db.prepare('SELECT * FROM products WHERE id = ? AND deleted_at IS NULL').get(String(id)) : null;
  if (!p) throw new ErpError('NO_PRODUCT', 'الصنف غير موجود');
  const v = rowView(db, p, branchId || null);
  v.barcodes = db.prepare('SELECT barcode, unit FROM product_barcodes WHERE product_id = ? ORDER BY rowid').all(p.id);
  v.units = db.prepare('SELECT name, factor, price FROM product_units WHERE product_id = ? ORDER BY rowid').all(p.id);
  v.category_name = (db.prepare('SELECT name FROM categories WHERE id = ?').get(p.category_id) || {}).name || null;
  // المنيو (أحجام وإضافات ووجبة) وتكلفة وصفته إن كانت له
  v.menu = recipes.menuOf(db, p.id);
  const rec = recipes.findRecipe(db, p.id, null, null, null);
  v.recipe_cost = rec ? recipes.costOf(db, rec).cost : null;
  if (p.use_batches) {
    v.batches = db.prepare(`SELECT b.id, b.batch_no, b.expiry_date,
        COALESCE((SELECT SUM(qty) FROM stock_moves m WHERE m.batch_id = b.id AND m.product_id = b.product_id ${branchId ? 'AND m.branch_id = ?' : ''}),0) AS qty
      FROM batches b WHERE b.product_id = ? ORDER BY CASE WHEN b.expiry_date IS NULL THEN 1 ELSE 0 END, b.expiry_date`).all(...(branchId ? [branchId, p.id] : [p.id]));
  }
  return v;
}

function assertBarcodesFree(db, codes, selfId) {
  for (const c of codes) {
    const a = db.prepare('SELECT name FROM products WHERE barcode = ? AND deleted_at IS NULL AND id <> ?').get(c, selfId || '');
    if (a) throw new ErpError('DUP_BARCODE', 'الباركود مستخدم للصنف «' + a.name + '»');
    const b = db.prepare('SELECT p.name FROM product_barcodes x JOIN products p ON p.id = x.product_id WHERE x.barcode = ? AND x.product_id <> ?').get(c, selfId || '');
    if (b) throw new ErpError('DUP_BARCODE', 'الباركود مستخدم للصنف «' + b.name + '»');
  }
}

// الرقم التحققي لـ EAN-13: أرقام المواضع الفردية (من اليسار) ×1 والزوجية ×3، وما ينقص المجموع من عشرة
function eanCheck(d12) {
  let s = 0;
  for (let i = 0; i < 12; i++) s += (d12.charCodeAt(i) - 48) * (i % 2 ? 3 : 1);
  return String((10 - (s % 10)) % 10);
}

function saveProduct(ctx, a) {
  const { db, sess } = ctx;
  const id = a.id ? String(a.id) : null;
  const existing = id ? db.prepare('SELECT * FROM products WHERE id = ? AND deleted_at IS NULL').get(id) : null;
  if (id && !existing) throw new ErpError('NO_PRODUCT', 'الصنف غير موجود');
  const name = str(a.name, 200);
  if (!name) throw new ErpError('NAME_REQUIRED', 'اسم الصنف إلزامي');
  const sku = str(a.sku, 80);
  if (sku) {
    const d = db.prepare('SELECT id FROM products WHERE sku = ? COLLATE NOCASE AND deleted_at IS NULL AND id <> ?').get(sku, id || '');
    if (d) throw new ErpError('DUP_SKU', 'كود الصنف مستخدم: ' + sku);
  }
  const codes = [];
  const addCode = (c) => { const v = str(c, 80); if (v && codes.indexOf(v) < 0) codes.push(v); };
  addCode(a.barcode);
  for (const b of (Array.isArray(a.barcodes) ? a.barcodes : [])) addCode(typeof b === 'string' ? b : b && b.barcode);
  assertBarcodesFree(db, codes, id);
  const categoryId = a.category_id ? String(a.category_id) : null;
  if (categoryId && !db.prepare('SELECT id FROM categories WHERE id = ? AND deleted_at IS NULL').get(categoryId)) throw new ErpError('NO_CATEGORY', 'التصنيف غير موجود');
  // القسم (المهنة) يحدد الحقول الإضافية: الصنف من القسم المفتوح فقط — لا يُختار مع كل صنف
  const bt = require('../professions').mustBeEnabled(db, a.business_type);
  const chk = registry.validateAttrs(bt, 'product', a.attrs || {});
  if (!chk.ok) throw new ErpError('BAD_ATTRS', chk.error);
  const prof = registry.get(bt);
  const unit = str(a.unit, 30) || BASE_UNIT;
  const cost = Math.max(0, round2(num(a.cost))), price = Math.max(0, round2(num(a.price)));
  let taxRate = (a.tax_rate == null || a.tax_rate === '') ? num(settings.get(db, 'tax').defaultRate) : num(a.tax_rate); // الافتراضي من إعدادات الضريبة
  taxRate = Math.max(0, Math.min(100, taxRate));
  const trackIn = a.track_stock == null ? (existing ? !!existing.track_stock : true) : bool(a.track_stock);
  // نوع الصنف: sold يُباع كما هو · made يُحضَّر من وصفة · ingredient مكوّن خام.
  // «يُحضَّر من وصفة» تُخصم مكوناته مع البيع ولا يُخصم هو: تتبع مخزونه مطفأ دائماً. والمكوّن الخام متتبع دائماً
  const kindIn = a.kind == null ? (existing ? existing.kind : null) : String(a.kind);
  const kind = recipes.KINDS.indexOf(kindIn) >= 0 ? kindIn : null;
  const track = kind === 'made' ? false : kind === 'ingredient' ? true : trackIn;
  let useBatches = a.use_batches == null ? (kind === 'made' ? false : !!(prof && prof.flags && prof.flags.batches)) : bool(a.use_batches);
  const sellBy = [1, 2, 3].indexOf(parseInt(a.sell_by, 10)) >= 0 ? parseInt(a.sell_by, 10) : (prof && prof.flags && prof.flags.weighted ? 2 : 1);
  let image = null;
  if (typeof a.image === 'string' && /^data:image\/(png|jpe?g|webp|gif);base64,/.test(a.image) && a.image.length <= MAX_IMAGE) image = a.image;
  // مصغّر الصورة يُحفظ معها ليُعرض في قائمة الأصناف دون إرسال الصورة كاملة مع كل صف. يُنشأ هنا
  // من الصورة، فإن لم تُفك هنا (GIF مثلاً) فالذي صنعته الواجهة بمحرك العرض
  let imageThumbData = image ? imageThumb(image, 80) : null;
  if (!imageThumbData && image && typeof a.image_thumb === 'string' && a.image_thumb.length <= MAX_THUMB && THUMB_RE.test(a.image_thumb)) imageThumbData = a.image_thumb;
  const units = [];
  for (const u of (Array.isArray(a.units) ? a.units : [])) {
    const n = str(u && u.name, 30), f = num(u && u.factor);
    if (!n || n === unit || !(f > 0) || units.some(x => x.name === n)) continue;
    units.push({ name: n, factor: f, price: u.price != null && Number.isFinite(Number(u.price)) ? Math.max(0, Number(u.price)) : null });
    if (units.length >= 10) break;
  }
  const sort = parseInt(a.sort, 10) || 0, active = a.active == null ? true : bool(a.active), at = now();
  const minStock = Math.max(0, num(a.min_stock));
  const einvoiceCode = str(a.einvoice_code, 60) || null;
  const attrsJson = JSON.stringify(chk.attrs);
  const newId = existing ? id : uid();
  if (existing) {
    db.prepare(`UPDATE products SET sku=?,name=?,barcode=?,category_id=?,business_type=?,unit=?,cost=?,price=?,tax_rate=?,track_stock=?,min_stock=?,
      use_batches=?,sell_by=?,attrs=?,image=?,image_thumb=?,active=?,sort=?,updated_at=?,kind=?,einvoice_code=? WHERE id=?`)
      .run(sku || null, name, codes[0] || null, categoryId, bt, unit, cost, price, taxRate, track ? 1 : 0, minStock, useBatches ? 1 : 0, sellBy, attrsJson, image, imageThumbData, active ? 1 : 0, sort, at, kind, einvoiceCode, id);
    db.prepare('DELETE FROM product_barcodes WHERE product_id = ?').run(id);
    db.prepare('DELETE FROM product_units WHERE product_id = ?').run(id);
  } else {
    db.prepare(`INSERT INTO products(id,sku,name,barcode,category_id,business_type,unit,cost,price,tax_rate,track_stock,min_stock,use_batches,sell_by,attrs,image,image_thumb,active,sort,at,by,kind,einvoice_code)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(newId, sku || null, name, codes[0] || null, categoryId, bt, unit, cost, price, taxRate, track ? 1 : 0, minStock, useBatches ? 1 : 0, sellBy, attrsJson, image, imageThumbData, active ? 1 : 0, sort, at, sess ? sess.uid : null, kind, einvoiceCode);
  }
  const insB = db.prepare('INSERT INTO product_barcodes(product_id,barcode,unit) VALUES(?,?,?)');
  for (const b of (Array.isArray(a.barcodes) ? a.barcodes : [])) {
    const code = typeof b === 'string' ? b : b && b.barcode;
    if (!code || !codes.length || codes[0] === str(code, 80)) continue; // الأول مخزّن في عمود الباركود الأساسي
    insB.run(newId, str(code, 80), (typeof b === 'object' && b && b.unit) ? str(b.unit, 30) : null);
  }
  const insU = db.prepare('INSERT INTO product_units(product_id,name,factor,price) VALUES(?,?,?,?)');
  for (const u of units) insU.run(newId, u.name, u.factor, u.price);
  const row = db.prepare('SELECT * FROM products WHERE id = ?').get(newId);
  outbox(db, 'products', newId, existing ? 'update' : 'insert', row);
  audit(db, sess ? sess.uid : null, existing ? 'product.update' : 'product.create', 'products', newId, name);
  return getProduct(ctx, newId, null);
}

// ---------- استيراد CSV ----------
const normH = (s) => String(s || '').trim().toLowerCase().replace(/[\u064B-\u0652\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه');
const HEADERS = {
  name: ['name', 'product', 'item', 'description', 'اسم', 'الاسم', 'اسم الصنف', 'الصنف', 'البيان', 'المنتج', 'اسم المنتج', 'product name', 'item name', 'description arabic'],
  sku: ['sku', 'code', 'item code', 'كود', 'الكود', 'كود الصنف', 'رقم الصنف', 'product code'],
  barcode: ['barcode', 'bar code', 'ean', 'باركود', 'الباركود'],
  category: ['category', 'cat', 'group', 'تصنيف', 'التصنيف', 'مجموعه', 'المجموعه', 'القسم', 'category name'],
  unit: ['unit', 'uom', 'وحده', 'الوحده', 'unit name'],
  cost: ['cost', 'cost price', 'buy price', 'تكلفه', 'التكلفه', 'سعر الشراء', 'سعر التكلفه', 'شراء'],
  price: ['price', 'sale price', 'sell price', 'selling price', 'unit price', 'سعر', 'السعر', 'سعر البيع', 'بيع'],
  tax: ['tax', 'vat', 'tax rate', 'ضريبه', 'الضريبه', 'نسبه الضريبه'],
  min: ['min', 'min stock', 'min qty', 'minimum', 'حد ادني', 'الحد الادني']
};
const numOf = (v) => { const n = Number(String(v == null ? '' : v).replace(/[^0-9.\-]/g, '')); return Number.isFinite(n) ? n : 0; };

function parseCsv(text) {
  const s = String(text || '').replace(/^\uFEFF/, '');
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(x => String(x).trim() !== ''));
}
function toCsv(rows) {
  const q = (v) => { const s = String(v == null ? '' : v); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  return rows.map(r => r.map(q).join(',')).join('\r\n');
}
function findCategory(db, name, by, bt) {
  const n = str(name, 120); if (!n) return null;
  let c = db.prepare('SELECT id FROM categories WHERE name = ? COLLATE NOCASE AND deleted_at IS NULL AND business_type IS ?').get(n, bt || null);
  if (!c) { const id = uid(); db.prepare('INSERT INTO categories(id,name,business_type,at,by) VALUES(?,?,?,?,?)').run(id, n, bt || null, now(), by || null); outbox(db, 'categories', id, 'insert', { id, name: n }); }
  return c ? c.id : db.prepare('SELECT id FROM categories WHERE name = ? COLLATE NOCASE AND deleted_at IS NULL AND business_type IS ?').get(n, bt || null).id;
}

module.exports = {
  // تصنيفات القسم المفتوح (لكل قسم تصنيفاته — لا تختلط بقسم آخر)
  'catalog.categories': { need: 'catalog.read', fn(ctx, a) {
    if (a && a.business_type) {
      return ctx.db.prepare(`SELECT c.*, (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id AND p.deleted_at IS NULL) AS n
        FROM categories c WHERE c.deleted_at IS NULL AND c.business_type = ? ORDER BY c.sort, c.name`).all(String(a.business_type));
    }
    return ctx.db.prepare(`SELECT c.*, (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id AND p.deleted_at IS NULL) AS n
      FROM categories c WHERE c.deleted_at IS NULL ORDER BY c.sort, c.name`).all();
  } },
  'catalog.categorySave': { need: 'catalog.write', fn(ctx, a) {
    const { db, sess } = ctx;
    const name = str(a.name, 120);
    if (!name) throw new ErpError('NAME_REQUIRED', 'اسم التصنيف إلزامي');
    const id = a.id ? String(a.id) : null;
    const old = id ? db.prepare('SELECT * FROM categories WHERE id = ? AND deleted_at IS NULL').get(id) : null;
    if (id && !old) throw new ErpError('NO_CATEGORY', 'التصنيف غير موجود');
    const bt = a.business_type || (old ? old.business_type : null);
    if (bt) require('../professions').mustBeEnabled(db, bt);
    // قسم المطبخ الذي تُرسل إليه طلبات أصناف هذا التصنيف: يُثبت كما هو إن لم يُذكر
    const stationId = a.station_id === undefined ? (old ? old.station_id : null) : (a.station_id ? String(a.station_id) : null);
    if (stationId && !db.prepare('SELECT id FROM stations WHERE id = ? AND deleted_at IS NULL').get(stationId)) throw new ErpError('NO_STATION', 'قسم المطبخ غير موجود');
    // الاسم يتكرر داخل القسم الواحد فقط
    const dup = db.prepare('SELECT id FROM categories WHERE name = ? COLLATE NOCASE AND deleted_at IS NULL AND id <> ? AND business_type IS ?').get(name, id || '', bt || null);
    if (dup) throw new ErpError('DUP_NAME', 'يوجد تصنيف بهذا الاسم في القسم');
    const rid = id || uid();
    if (id) {
      db.prepare('UPDATE categories SET name = ?, sort = ?, business_type = ?, station_id = ? WHERE id = ?').run(name, parseInt(a.sort, 10) || 0, bt, stationId, id);
    } else {
      db.prepare('INSERT INTO categories(id,name,sort,business_type,at,by,station_id) VALUES(?,?,?,?,?,?,?)').run(rid, name, parseInt(a.sort, 10) || 0, bt, now(), sess.uid, stationId);
    }
    const row = db.prepare('SELECT * FROM categories WHERE id = ?').get(rid);
    outbox(db, 'categories', row.id, 'upsert', { id: row.id, name });
    audit(db, sess.uid, id ? 'category.update' : 'category.create', 'categories', row.id, name);
    return row;
  } },
  'catalog.categoryRemove': { need: 'catalog.write', fn(ctx, a) {
    const { db, sess } = ctx;
    const id = String(a.id || '');
    const c = db.prepare('SELECT * FROM categories WHERE id = ? AND deleted_at IS NULL').get(id);
    if (!c) throw new ErpError('NO_CATEGORY', 'التصنيف غير موجود');
    const n = db.prepare('SELECT COUNT(*) AS n FROM products WHERE category_id = ? AND deleted_at IS NULL').get(id).n;
    if (n) throw new ErpError('IN_USE', 'فيه ' + n + ' صنفاً — انقلها لتصنيف آخر أولاً');
    db.prepare('UPDATE categories SET deleted_at = ? WHERE id = ?').run(now(), id);
    outbox(db, 'categories', id, 'delete', { id });
    audit(db, sess.uid, 'category.delete', 'categories', id, c.name);
    return { ok: true };
  } },

  'catalog.list': { need: 'catalog.read', fn(ctx, a) {
    const { db } = ctx;
    const branchId = a.branch_id ? String(a.branch_id) : null;
    const { limit, offset } = page(a, 50, 500);
    const w = ['p.deleted_at IS NULL'], args = [];
    if (a.active_only) w.push('p.active = 1');
    if (a.category_id) { w.push('p.category_id = ?'); args.push(String(a.category_id)); }
    if (a.q) { const l = like(a.q); w.push("(p.name LIKE ? ESCAPE '\\' OR p.sku LIKE ? ESCAPE '\\' OR p.barcode LIKE ? ESCAPE '\\' OR p.id IN (SELECT product_id FROM product_barcodes WHERE barcode LIKE ? ESCAPE '\\'))"); args.push(l, l, l, l); }
    if (a.business_type) { w.push('p.business_type = ?'); args.push(String(a.business_type)); }
    const where = 'WHERE ' + w.join(' AND ');
    const total = db.prepare('SELECT COUNT(*) AS c FROM products p ' + where).get(...args).c;
    const bs = branchId ? ' AND m.branch_id = ?' : '';
    // صورة الصنف كاملة لا تُرسل مع القائمة (كبيرة)، لكن مصغّرها يُرسل ليُعرض في عمود الصورة — كان
    // العمود يقرأ الصورة المحذوفة فبقي فارغاً دائماً. ما حفظ قبل المصغّرات يُنشأ مصغّره هنا مرة ويُخزَّن
    const canWrite = !!(ctx.sess && !ctx.sess.readOnly && session.can(ctx.sess.role, 'catalog.write'));
    const keep = [];
    const rows = db.prepare(`SELECT p.*, c.name AS category_name,
        COALESCE((SELECT SUM(m.qty) FROM stock_moves m WHERE m.product_id = p.id ${bs}),0) AS qty
      FROM products p LEFT JOIN categories c ON c.id = p.category_id ${where}
      ORDER BY p.sort, p.name COLLATE NOCASE LIMIT ? OFFSET ?`).all(...(branchId ? [branchId] : []), ...args, limit, offset)
      .map(p => {
        let th = p.image_thumb || null;
        if (!th && p.image) { th = imageThumb(p.image, 80); if (th) keep.push([th, p.id]); }
        const rest = Object.assign({}, p); // الصورة الكاملة لا تغادر الخلفية مع القائمة
        delete rest.image;
        return Object.assign(rest, { attrs: parse(p.attrs, null), track_stock: !!p.track_stock, use_batches: !!p.use_batches, active: !!p.active, qty: round2(p.qty), image_thumb: th, kind: recipes.kindOf(p, db) });
      });
    if (canWrite && keep.length) { const up = db.prepare('UPDATE products SET image_thumb = ? WHERE id = ?'); for (const k of keep) up.run(k[0], k[1]); }
    // شبكة الكاشير تعرض الوحدات وباركودات الصنف (البيع بالوحدة الكبيرة من البلاطة مباشرة)
    const uSt = db.prepare('SELECT name, factor, price FROM product_units WHERE product_id = ? ORDER BY rowid');
    const bSt = db.prepare('SELECT barcode, unit FROM product_barcodes WHERE product_id = ? ORDER BY rowid');
    for (const p of rows) { p.units = uSt.all(p.id); p.barcodes = bSt.all(p.id); }
    // وبيان المنيو (أحجام وإضافات ووجبة) حين يطلبه الكاشير: يفتح نافذة الاختيار عند لمس الصنف
    if (a.with_menu) recipes.attachMenu(db, rows);
    return { rows, total, limit, page: Math.max(1, parseInt(a && a.page, 10) || 1) };
  } },
  'catalog.get': { need: 'catalog.read', fn(ctx, a) { return getProduct(ctx, a.id, a.branch_id); } },
  'catalog.save': { need: 'catalog.write', fn(ctx, a) { return saveProduct(ctx, a); } },
  'catalog.remove': { need: 'catalog.write', fn(ctx, a) {
    const { db, sess } = ctx;
    const p = productMust(db, a.id);
    if (totalQtyOf(db, p.id) > 1e-6) throw new ErpError('STOCK_EXISTS', 'لا يمكن حذف صنف له رصيد في المخزون');
    db.prepare('UPDATE products SET deleted_at = ?, active = 0 WHERE id = ?').run(now(), p.id);
    outbox(db, 'products', p.id, 'delete', { id: p.id });
    audit(db, sess.uid, 'product.delete', 'products', p.id, p.name);
    return { ok: true };
  } },

  // بحث الكاشير: باركود أو كود — يُعيد found:false عند عدم الوجود بلا خطأ.
  // مع business_type يُبحث في القسم المفتوح فقط، ويُخبر إن كان الصنف في قسم آخر
  'catalog.lookup': { need: 'catalog.read', fn(ctx, a) {
    const { db } = ctx;
    const branchId = a.branch_id ? String(a.branch_id) : null;
    const bt = a.business_type ? String(a.business_type) : null;
    let p = null;
    if (a.id) p = db.prepare('SELECT * FROM products WHERE id = ? AND deleted_at IS NULL' + (bt ? ' AND business_type = ?' : '')).get(...(bt ? [String(a.id), bt] : [String(a.id)]));
    const code = str(a.code, 80);
    if (!p && code) {
      p = db.prepare('SELECT * FROM products WHERE deleted_at IS NULL AND active = 1 AND (barcode = ? OR sku = ? COLLATE NOCASE)' + (bt ? ' AND business_type = ?' : '')).get(...(bt ? [code, code, bt] : [code, code]))
        || db.prepare('SELECT p.* FROM products p JOIN product_barcodes b ON b.product_id = p.id WHERE p.deleted_at IS NULL AND p.active = 1 AND b.barcode = ?' + (bt ? ' AND p.business_type = ?' : '')).get(...(bt ? [code, bt] : [code]));
    }
    if (!p) {
      let other = null;
      if (bt && code) { const o = db.prepare('SELECT business_type FROM products WHERE deleted_at IS NULL AND active = 1 AND (barcode = ? OR sku = ? COLLATE NOCASE)').get(code, code) || db.prepare('SELECT p.business_type FROM products p JOIN product_barcodes b ON b.product_id = p.id WHERE p.deleted_at IS NULL AND p.active = 1 AND b.barcode = ?').get(code); if (o && o.business_type && o.business_type !== bt) other = (registry.get(o.business_type) || {}).name || o.business_type; }
      return other ? { found: false, otherSection: other } : { found: false };
    }
    const v = rowView(db, p, branchId);
    v.found = true;
    v.barcodes = db.prepare('SELECT barcode, unit FROM product_barcodes WHERE product_id = ?').all(p.id);
    v.units = db.prepare('SELECT name, factor, price FROM product_units WHERE product_id = ? ORDER BY rowid').all(p.id);
    v.menu = recipes.menuOf(db, p.id);
    if (p.use_batches) v.batches = branchId ? require('./common').batchesWithQty(db, branchId, p.id) : [];
    return v;
  } },

  // ---------- أدوات إضافة صنف: كود أو باركود تلقائي غير مكرر ----------
  // الكود: بادئة يختارها المستخدم + رقم متتابع بعرض ثابت. يبدأ بعد أكبر رقم قائم بهذه البادئة
  // ويقفز على كل كود مستخدم — ولو لصنف محذوف — فلا يتكرر مع أي منتج آخر
  'catalog.nextCode': { need: 'catalog.read', fn(ctx, a) {
    const { db } = ctx;
    const prefix = str(a.prefix, 30).replace(/\s+/g, '');
    const width = Math.min(12, Math.max(1, parseInt(a.width, 10) || 5));
    const re = new RegExp('^' + prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(\\d{' + width + '})$');
    let max = 0;
    for (const r of db.prepare('SELECT sku FROM products WHERE sku IS NOT NULL').all()) {
      const m = re.exec(String(r.sku));
      if (m) { const n = parseInt(m[1], 10); if (n > max) max = n; }
    }
    const taken = db.prepare('SELECT 1 FROM products WHERE sku = ? COLLATE NOCASE LIMIT 1');
    let n = max, code = '';
    do { n++; code = prefix + String(n).padStart(width, '0'); } while (taken.get(code) && n < max + 100000);
    if (code.length > 80 || taken.get(code)) throw new ErpError('NO_CODE', 'لم أجد كوداً فارغاً بهذه البادئة — جرّب بادئة أقصر');
    return { code, prefix, width };
  } },
  // الباركود: EAN-13 برقم تحققي صحيح يبدأ بـ 2 (نطاق «باركود المتجر الداخلي» في GS1 فلا يتعارض مع
  // باركودات المصنعين) + بادئة داخلية من خانتين يختارها المستخدم + 9 أرقام متتابعة. يبدأ بعد أكبر
  // رقم قائم بنفس البادئة، ويقفز على كل باركود مستخدم — في عمود الباركود أو في الباركودات الإضافية
  // ولو لصنف محذوف — فلا يتكرر مع أي منتج آخر
  'catalog.nextBarcode': { need: 'catalog.read', fn(ctx, a) {
    const { db } = ctx;
    const head = '2' + String(a.prefix == null ? '00' : a.prefix).replace(/\D/g, '').slice(0, 2).padStart(2, '0');
    const re = new RegExp('^' + head + '(\\d{9})\\d$');
    let max = 0;
    for (const r of db.prepare('SELECT barcode FROM products WHERE barcode IS NOT NULL UNION SELECT barcode FROM product_barcodes').all()) {
      const m = re.exec(String(r.barcode));
      if (m) { const n = parseInt(m[1], 10); if (n > max) max = n; }
    }
    const used = db.prepare('SELECT 1 FROM products WHERE barcode = ? UNION SELECT 1 FROM product_barcodes WHERE barcode = ? LIMIT 1');
    let n = max, code = '';
    do {
      if (++n > 999999999) throw new ErpError('NO_BARCODE', 'نفدت أرقام هذه البادئة — جرّب بادئة أخرى');
      const body = head + String(n).padStart(9, '0');
      code = body + eanCheck(body);
    } while (used.get(code, code) && n < max + 1000000);
    if (used.get(code, code)) throw new ErpError('NO_BARCODE', 'لم أجد باركوداً فارغاً بهذه البادئة');
    return { code, head };
  } },

  // نقل أصناف من قسم (مهنة) إلى قسم آخر — أداة «انقلها لقسم آخر» التي تذكرها رسالة إيقاف القسم،
  // وتُخرج ما لحق بالقسم الأول من أصناف قبل اختيار القسم الصحيح. التصنيفات تُطابق بالاسم في القسم الهدف
  // (يُنشأ النظير إن لم يوجد)، والتصنيفات الخالية في القسم المصدر تُنقل معها حين يُنقل القسم كله.
  'catalog.moveSection': { need: 'catalog.write', fn(ctx, a) {
    const { db, sess } = ctx;
    const to = require('../professions').mustBeEnabled(db, a.to);
    let ids = Array.isArray(a.ids) ? a.ids.map(String).filter(Boolean) : [];
    const from = a.from ? String(a.from) : null;
    if (!ids.length && from) ids = db.prepare('SELECT id FROM products WHERE business_type = ? AND deleted_at IS NULL').all(from).map(r => r.id);
    ids = ids.slice(0, 5000);
    if (!ids.length) throw new ErpError('EMPTY', 'اختر أصنافاً لنقلها');
    if (from && from === to) throw new ErpError('SAME_SECTION', 'هذا هو القسم الحالي');
    const at = now();
    const moved = db.transaction(() => {
      let n = 0;
      const catMap = {};
      for (const id of ids) {
        const p = db.prepare('SELECT * FROM products WHERE id = ? AND deleted_at IS NULL').get(id);
        if (!p || p.business_type === to) continue;
        let cat = p.category_id;
        if (cat && !(cat in catMap)) {
          const c = db.prepare('SELECT * FROM categories WHERE id = ?').get(cat);
          let t = c ? db.prepare('SELECT id FROM categories WHERE name = ? COLLATE NOCASE AND deleted_at IS NULL AND business_type = ?').get(c.name, to) : null;
          if (c && !t) {
            const nid = uid();
            db.prepare('INSERT INTO categories(id,name,sort,business_type,at,by) VALUES(?,?,?,?,?,?)').run(nid, c.name, c.sort, to, at, sess.uid);
            outbox(db, 'categories', nid, 'insert', { id: nid, name: c.name });
            t = { id: nid };
          }
          catMap[cat] = t ? t.id : null;
        }
        db.prepare('UPDATE products SET business_type = ?, category_id = ?, updated_at = ? WHERE id = ?').run(to, cat ? (catMap[cat] || null) : null, at, id);
        outbox(db, 'products', id, 'update', { id, business_type: to });
        n++;
      }
      // نقل القسم كله: تصنيفاته الخالية تُطابق بالاسم في الهدف أو تُنقل إليه
      let cats = 0;
      if (from) {
        const empty = db.prepare(`SELECT c.* FROM categories c WHERE c.business_type = ? AND c.deleted_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM products p WHERE p.category_id = c.id AND p.deleted_at IS NULL)`).all(from);
        for (const c of empty) {
          const t = db.prepare('SELECT id FROM categories WHERE name = ? COLLATE NOCASE AND deleted_at IS NULL AND business_type = ?').get(c.name, to);
          if (t) { db.prepare('UPDATE categories SET deleted_at = ? WHERE id = ?').run(at, c.id); outbox(db, 'categories', c.id, 'delete', { id: c.id }); }
          else { db.prepare('UPDATE categories SET business_type = ? WHERE id = ?').run(to, c.id); outbox(db, 'categories', c.id, 'upsert', { id: c.id, business_type: to }); }
          cats++;
        }
      }
      return { n, cats };
    })();
    audit(db, sess.uid, 'products.moveSection', 'products', null, { moved: moved.n, categories: moved.cats, to, from });
    return { moved: moved.n, categories: moved.cats, to };
  } },

  // نسخ المقاس/اللون دفعة واحدة (ملابس وأحذية) — كل نسخة صنف قائم بذاته
  'catalog.variants': { need: 'catalog.write', fn(ctx, a) {
    const base = str(a.name, 120), sku0 = str(a.sku, 40);
    const arr = (v) => (Array.isArray(v) ? v : String(v || '').split(/[،,;\n]/)).map(x => str(x, 40)).filter(Boolean);
    const sizes = arr(a.sizes), colors = arr(a.colors);
    if (!base) throw new ErpError('NAME_REQUIRED', 'اسم الصنف إلزامي');
    if (!sizes.length && !colors.length) throw new ErpError('EMPTY', 'أدخل مقاساً أو لوناً واحداً على الأقل');
    if (sizes.length * colors.length > 300) throw new ErpError('TOO_MANY', 'كثير من النسخ دفعة واحدة (الحد 300)');
    const made = [];
    for (const color of (colors.length ? colors : [null])) for (const size of (sizes.length ? sizes : [null])) {
      const suffix = [color, size].filter(Boolean).join(' / ');
      const attrs = Object.assign({}, a.attrs && typeof a.attrs === 'object' ? a.attrs : {});
      if (size) attrs.size = size;
      if (color) attrs.color = color;
      const code = sku0 ? sku0 + '-' + (colors.length ? String(colors.indexOf(color) + 1) : '0') + (sizes.length ? String(sizes.indexOf(size) + 1) : '0') : '';
      const r = saveProduct(ctx, { name: base + (suffix ? ' - ' + suffix : ''), sku: code, category_id: a.category_id, business_type: a.business_type, unit: a.unit,
        cost: a.cost, price: a.price, tax_rate: a.tax_rate, track_stock: a.track_stock, use_batches: a.use_batches, attrs });
      made.push(r.id);
    }
    return { made: made.length, ids: made };
  } },

  'catalog.pricesUpdate': { need: 'catalog.write', fn(ctx, a) {
    const { db, sess } = ctx;
    const items = (Array.isArray(a.items) ? a.items : []).slice(0, 5000);
    let n = 0;
    db.transaction(() => {
      for (const it of items) {
        const sets = [], vals = [];
        if (it.price != null && it.price !== '' && Number.isFinite(Number(it.price))) { sets.push('price = ?'); vals.push(Math.max(0, round2(Number(it.price)))); }
        if (it.cost != null && it.cost !== '' && Number.isFinite(Number(it.cost))) { sets.push('cost = ?'); vals.push(Math.max(0, round2(Number(it.cost)))); }
        if (!sets.length || !it.id) continue;
        vals.push(now(), String(it.id));
        n += db.prepare('UPDATE products SET ' + sets.join(', ') + ', updated_at = ? WHERE id = ? AND deleted_at IS NULL').run(...vals).changes;
      }
    })();
    if (n) audit(db, sess.uid, 'product.prices', 'products', null, { count: n });
    return { updated: n };
  } },

  'catalog.importCsv': { need: 'catalog.write', fn(ctx, a) {
    const { db, sess } = ctx;
    const rows = parseCsv(a.text);
    if (rows.length < 2) throw new ErpError('BAD_CSV', 'الملف بلا بيانات — يجب أن يكون الصف الأول أسماء الأعمدة');
    const head = rows[0].map(normH);
    const col = {};
    for (const k of Object.keys(HEADERS)) col[k] = head.findIndex(h => HEADERS[k].some(x => h === normH(x)));
    if (col.name < 0) throw new ErpError('BAD_CSV', 'لم أجد عمود الاسم في الملف');
    let imported = 0, skipped = 0; const errors = [];
    db.transaction(() => {
      for (let i = 1; i < rows.length; i++) {
        const r = rows[i];
        const name = str(r[col.name], 200);
        if (!name) { skipped++; continue; }
        const sku = col.sku >= 0 ? str(r[col.sku], 80) : '';
        const barcode = col.barcode >= 0 ? str(r[col.barcode], 80) : '';
        const catName = col.category >= 0 ? str(r[col.category], 120) : '';
        try {
          const dup = (sku && db.prepare('SELECT id FROM products WHERE sku = ? COLLATE NOCASE AND deleted_at IS NULL').get(sku))
            || (barcode && (db.prepare('SELECT id FROM products WHERE barcode = ? AND deleted_at IS NULL').get(barcode) || db.prepare('SELECT product_id FROM product_barcodes WHERE barcode = ?').get(barcode)));
          if (dup) { skipped++; continue; }
          saveProduct(ctx, { name, sku, barcode, business_type: a.business_type, category_id: catName ? findCategory(db, catName, sess.uid, a.business_type) : null,
            unit: col.unit >= 0 && str(r[col.unit], 30) ? str(r[col.unit], 30) : BASE_UNIT,
            cost: col.cost >= 0 ? numOf(r[col.cost]) : 0, price: col.price >= 0 ? numOf(r[col.price]) : 0,
            tax_rate: col.tax >= 0 ? numOf(r[col.tax]) : 0, min_stock: col.min >= 0 ? numOf(r[col.min]) : 0 });
          imported++;
        } catch (e) { skipped++; if (errors.length < 10) errors.push({ row: i + 1, message: e.message || String(e) }); }
      }
    })();
    audit(db, sess.uid, 'product.import', 'products', null, { imported, skipped });
    return { imported, skipped, errors };
  } },
  'catalog.exportCsv': { need: 'catalog.read', fn(ctx, a) {
    const bt = a && a.business_type ? String(a.business_type) : null;
    const rows = ctx.db.prepare(`SELECT p.sku AS "الكود", p.name AS "الاسم", p.barcode AS "الباركود", COALESCE(c.name,'') AS "التصنيف", p.unit AS "الوحدة",
        p.cost AS "التكلفة", p.price AS "السعر", p.tax_rate AS "الضريبة %", p.min_stock AS "الحد الأدنى" FROM products p LEFT JOIN categories c ON c.id = p.category_id
      WHERE p.deleted_at IS NULL AND (? IS NULL OR p.business_type = ?) ORDER BY p.name`).all(bt, bt);
    const head = ['الكود', 'الاسم', 'الباركود', 'التصنيف', 'الوحدة', 'التكلفة', 'السعر', 'الضريبة %', 'الحد الأدنى'];
    const text = '\uFEFF' + toCsv([head].concat(rows.map(r => Object.values(r))));
    if (a && a.save) return saveCsv(ctx, a.filename || 'products.csv', text);
    return { text, count: rows.length };
  } },

  // استيراد أصناف «قائمة الأسعار» الحالية من بيانات البرنامج (قراءة فقط من المفاتيح العامة) — إلى القسم المفتوح
  'catalog.importLegacy': { need: 'catalog.write', fn(ctx, a) {
    const { db, sess } = ctx;
    const bt = require('../professions').mustBeEnabled(db, a.business_type);
    let list = [];
    try { list = JSON.parse(require('../../db').getItem('pq5_p') || '[]'); if (!Array.isArray(list)) list = []; } catch (_) { list = []; }
    let imported = 0, skipped = 0;
    db.transaction(() => {
      for (const it of list) {
        if (!it || !it.name) { skipped++; continue; }
        const sku = str(it.code, 80);
        if (sku && db.prepare('SELECT id FROM products WHERE sku = ? COLLATE NOCASE AND deleted_at IS NULL').get(sku)) { skipped++; continue; }
        try {
          saveProduct(ctx, { name: str(it.name, 200), sku, unit: str(it.unit, 30) || BASE_UNIT, price: num(it.price), barcode: '', business_type: bt });
          imported++;
        } catch (_) { skipped++; }
      }
    })();
    audit(db, sess.uid, 'product.importLegacy', 'products', null, { imported, skipped });
    return { imported, skipped, total: list.length };
  } }
};

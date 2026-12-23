'use strict';
// ============================================================
// الوصفات والمنيو — لكل صنف وصفة (ولكل حجم من أحجامها ولكل إضافة وصفة)
// من مكونات القسم نفسه بكمية ووحدة. تكلفة الصنف من وصفته بمتوسط سعر شراء
// مكوناته، ونسبة تكلفة الطعام من سعر بيعه بلا الضريبة. الصنف ذو الوصفة تُخصم
// مكوناته مع البيع (services/sales) ولا يُخصم هو من مخزونه — فلا ازدواج.
// الأحجام والإضافات والوجبات المجمعة بيانات المنيو التي يختار منها الكاشير.
// ============================================================
const { ErpError, now, uid, outbox, audit } = require('../db');
const registry = require('../registry');
const settings = require('./settings');
const { num, str, round2, productMust } = require('./common');

const KINDS = ['sold', 'made', 'ingredient'];
const KIND_LABELS = { sold: 'يُباع كما هو', made: 'يُحضَّر من وصفة', ingredient: 'مكوّن خام' };
const MAX_LINES = 200;

// ---------- قراءة ----------
function sizesOf(db, productId) {
  return db.prepare('SELECT id, name, price, sort FROM product_sizes WHERE product_id = ? AND deleted_at IS NULL ORDER BY sort, rowid').all(productId);
}
function addonsOf(db, productId) {
  return db.prepare('SELECT id, name, price, sort, (product_id IS NULL) AS generic FROM product_addons WHERE (product_id = ? OR product_id IS NULL) AND deleted_at IS NULL ORDER BY (product_id IS NULL), sort, rowid').all(productId);
}
function comboOf(db, productId) {
  const groups = db.prepare('SELECT * FROM combo_groups WHERE product_id = ? ORDER BY sort, rowid').all(productId);
  if (!groups.length) return null;
  const st = db.prepare('SELECT ci.*, p.name, p.sku, ci.size_id, (SELECT ps.name FROM product_sizes ps WHERE ps.id = ci.size_id) AS size_name FROM combo_items ci JOIN products p ON p.id = ci.product_id WHERE ci.group_id = ? ORDER BY ci.sort, ci.rowid');
  for (const g of groups) g.items = st.all(g.id);
  return groups;
}
function menuOf(db, productId) {
  const sizes = sizesOf(db, productId), addons = addonsOf(db, productId), combo = comboOf(db, productId);
  return { sizes, addons, combo };
}
// يُلحق بيانات المنيو بأصناف قائمة (شبكة الكاشير ومحرك البحث)
function attachMenu(db, rows) {
  for (const p of rows) { if (p && p.id && p.deleted_at == null) p.menu = menuOf(db, p.id); }
  return rows;
}

// وصفة صنف لحجمه وإضافته: الخاصة بفرع تسبق العامة — أو null
function findRecipe(db, productId, sizeId, addonId, branchId) {
  const rows = db.prepare('SELECT * FROM recipes WHERE product_id = ? AND deleted_at IS NULL AND size_id IS ? AND addon_id IS ?').all(productId, sizeId || null, addonId || null);
  if (branchId) { const b = rows.find(r => r.branch_id === String(branchId)); if (b) return b; }
  return rows.find(r => !r.branch_id) || null;
}
// معامل وحدة المكون: الأساس 1، أو وحدة معرفة للصنف (جرام = 0.001 كجم) — وnull إن لم تُعرف
function unitFactor(db, productId, unit) {
  if (!unit) return 1;
  const p = db.prepare('SELECT unit FROM products WHERE id = ?').get(productId);
  if (p && p.unit === unit) return 1;
  const u = db.prepare('SELECT factor FROM product_units WHERE product_id = ? AND name = ?').get(productId, String(unit));
  return u ? (Number(u.factor) || 1) : null;
}
function linesOf(db, recipeId) {
  return db.prepare('SELECT l.*, p.name, p.unit AS base_unit, p.cost FROM recipe_lines l JOIN products p ON p.id = l.ingredient_id WHERE l.recipe_id = ? ORDER BY l.line, l.rowid').all(recipeId)
    .map(l => Object.assign(l, { factor: unitFactor(db, l.ingredient_id, l.unit) }));
}
// تكلفة الوصفة = Σ كمية × معامل × متوسط سعر شراء المكون (وقت الحساب). missing: أسطر بوحدة غير معرفة
function costOf(db, recipe) {
  if (!recipe) return { cost: 0, lines: [], missing: 0 };
  const lines = linesOf(db, recipe.id);
  let cost = 0, missing = 0;
  for (const l of lines) { if (l.factor == null) { missing++; continue; } const c = num(l.qty) * l.factor * num(l.cost); l.lineCost = round2(c); cost += c; }
  return { cost: round2(cost), lines, missing };
}
// سعر البيع بلا الضريبة (الأسعار شاملة الضريبة أم متجردها حسب الإعداد)
function priceExTax(db, price, taxRate) {
  const incl = settings.get(db, 'tax').pricesIncludeTax, r = Number(taxRate || 0) / 100;
  return round2(incl ? price / (1 + r) : price);
}
// ما يحتاجه الصنف فعلاً من المخزون: الصنف «يُحضَّر» بوصفة، أو ما عداه
function kindOf(p, db) {
  if (!p) return 'sold';
  if (KINDS.indexOf(p.kind) >= 0) return p.kind;
  return 'sold';
}

// اختيارات المنيو في سطر بيع (حجم وإضافات ومكونات وجبة): تُتحقق من بيانات المنيو نفسها لا من
// ما أرسله الكاشير، ويُحسب سعر السطر منها: سعر الحجم (أو سعر الصنف) + الإضافات. الوجبة سعرها ثابت.
// يعيد { size_id, size_name, addons:[{id,name,price}], combo:[{group_id, group, product_id, name, size_id, qty}], unitPrice }
function resolveModifiers(ctx, product, it) {
  const { db } = ctx;
  const out = { size_id: null, size_name: '', addons: [], combo: [], unitPrice: Number(product.price) || 0 };
  if (!it || typeof it !== 'object') return out;
  if (it.size_id) {
    const s = db.prepare('SELECT * FROM product_sizes WHERE id = ? AND product_id = ? AND deleted_at IS NULL').get(String(it.size_id), product.id);
    if (!s) throw new ErpError('BAD_SIZE', 'الحجم غير معرف للصنف «' + product.name + '»');
    out.size_id = s.id; out.size_name = s.name; out.unitPrice = Number(s.price) || 0;
  }
  // الوجبة المجمعة: كل مجموعة منها تُختار ضمن حدودها (اختر من كذا إلى كذا) — ولو لم يُختر شيء تُرفض
  const groups = comboOf(db, product.id);
  if (Array.isArray(it.combo) && it.combo.length && !groups) throw new ErpError('BAD_COMBO', '«' + product.name + '» ليست وجبة مجمعة');
  if (groups) {
    const counts = {};
    for (const c of (Array.isArray(it.combo) ? it.combo : [])) {
      const g = groups.find(x => x.id === String(c && c.group_id));
      if (!g) throw new ErpError('BAD_COMBO', 'مجموعة غير معرفة في الوجبة «' + product.name + '»');
      const ci = g.items.find(x => x.product_id === String(c.product_id) && (!c.size_id || x.size_id === String(c.size_id)));
      if (!ci) throw new ErpError('BAD_COMBO', '«' + product.name + '»: الصنف ليس من مكونات مجموعة «' + g.name + '»');
      counts[g.id] = (counts[g.id] || 0) + 1;
      out.combo.push({ group_id: g.id, group: g.name, product_id: ci.product_id, name: ci.name, size_id: ci.size_id || (c.size_id ? String(c.size_id) : null), qty: Number(ci.qty) || 1 });
    }
    for (const g of groups) {
      const n = counts[g.id] || 0;
      if (n < g.pick_min || n > g.pick_max) throw new ErpError('BAD_COMBO', 'في الوجبة «' + product.name + '» مجموعة «' + g.name + '» اختر لها من ' + g.pick_min + ' إلى ' + g.pick_max);
    }
  }
  if (Array.isArray(it.addons) && it.addons.length) {
    const all = addonsOf(db, product.id);
    for (const ad of it.addons) {
      const id = ad && typeof ad === 'object' ? ad.id : ad;
      const x = all.find(z => z.id === String(id));
      if (!x) throw new ErpError('BAD_ADDON', 'إضافة غير معرفة للصنف «' + product.name + '»');
      out.addons.push({ id: x.id, name: x.name, price: Number(x.price) || 0 });
      out.unitPrice += Number(x.price) || 0;
    }
  }
  return out;
}

// ---------- الحفظ ----------
function checkOwner(db, a, by) {
  const product = productMust(db, a.product_id);
  const bt = product.business_type;
  if (a.size_id) {
    const s = db.prepare('SELECT * FROM product_sizes WHERE id = ? AND product_id = ? AND deleted_at IS NULL').get(String(a.size_id), product.id);
    if (!s) throw new ErpError('BAD_SIZE', 'الحجم لا يتبع هذا الصنف');
  }
  if (a.addon_id) {
    const ad = db.prepare('SELECT * FROM product_addons WHERE id = ? AND deleted_at IS NULL').get(String(a.addon_id));
    if (!ad || (ad.product_id && ad.product_id !== product.id)) throw new ErpError('BAD_ADDON', 'الإضافة لا تتبع هذا الصنف');
  }
  return { product, bt };
}

function saveRecipe(ctx, a) {
  const { db, sess } = ctx;
  const { product, bt } = checkOwner(db, a, sess.uid);
  const inLines = Array.isArray(a.lines) ? a.lines : [];
  if (!inLines.length || inLines.length > MAX_LINES) throw new ErpError('BAD_LINES', 'أدخل من مكون واحد إلى ' + MAX_LINES);
  const lines = [];
  for (const it of inLines) {
    const ing = it && it.ingredient_id ? db.prepare('SELECT * FROM products WHERE id = ? AND deleted_at IS NULL').get(String(it.ingredient_id)) : null;
    if (!ing) throw new ErpError('NO_PRODUCT', 'مكوّن غير موجود');
    if (ing.business_type !== bt) throw new ErpError('OTHER_SECTION', 'المكوّن «' + ing.name + '» من قسم آخر — كل قسم مستقل');
    if (ing.id === product.id) throw new ErpError('BAD_LINES', 'الصنف لا يكون مكوناً في وصفته هو');
    const qty = num(it.qty);
    if (!(qty > 0)) throw new ErpError('BAD_LINES', 'كمية المكوّن «' + ing.name + '» يجب أن تكون أكبر من صفر');
    const unit = str(it.unit, 30);
    if (unitFactor(db, ing.id, unit) == null) throw new ErpError('BAD_UNIT', 'الوحدة «' + unit + '» غير معرفة للمكوّن «' + ing.name + '»');
    lines.push({ ing, qty: round2(qty), unit: unit === ing.unit ? '' : unit });
  }
  const branchId = a.branch_id ? String(a.branch_id) : null;
  const at = now();
  return db.transaction(() => {
    db.prepare('DELETE FROM recipe_lines WHERE recipe_id IN (SELECT id FROM recipes WHERE product_id = ? AND size_id IS ? AND addon_id IS ? AND branch_id IS ?)')
      .run(product.id, a.size_id ? String(a.size_id) : null, a.addon_id ? String(a.addon_id) : null, branchId);
    db.prepare('DELETE FROM recipes WHERE product_id = ? AND size_id IS ? AND addon_id IS ? AND branch_id IS ?')
      .run(product.id, a.size_id ? String(a.size_id) : null, a.addon_id ? String(a.addon_id) : null, branchId);
    const id = uid();
    db.prepare('INSERT INTO recipes(id,product_id,size_id,addon_id,branch_id,note,at,by) VALUES(?,?,?,?,?,?,?,?)').run(id, product.id, a.size_id ? String(a.size_id) : null, a.addon_id ? String(a.addon_id) : null, branchId, str(a.note, 300), at, sess.uid);
    const ins = db.prepare('INSERT INTO recipe_lines(id,recipe_id,line,ingredient_id,qty,unit,at,by) VALUES(?,?,?,?,?,?,?,?)');
    lines.forEach((l, i) => ins.run(uid(), id, i + 1, l.ing.id, l.qty, l.unit || null, at, sess.uid));
    // صنف له وصفة يصبح «يُحضَّر من وصفة»: تُخصم مكوناته مع البيع ولا يُخصم هو من مخزونه
    if (product.kind !== 'made' || product.track_stock) {
      db.prepare("UPDATE products SET kind = 'made', track_stock = 0, updated_at = ? WHERE id = ?").run(at, product.id);
      outbox(db, 'products', product.id, 'update', { id: product.id, kind: 'made', track_stock: 0 });
    }
    outbox(db, 'recipes', id, 'upsert', { id, product_id: product.id, lines: lines.length });
    audit(db, sess.uid, 'recipe.save', 'recipes', id, { product: product.name, lines: lines.length, size_id: a.size_id || null });
    const c = costOf(db, db.prepare('SELECT * FROM recipes WHERE id = ?').get(id));
    return { id, cost: c.cost, lines: c.lines.length, missing: c.missing };
  })();
}

// استبدال أحجام الصنف أو إضافاته
function saveSimple(ctx, a, table, label) {
  const { db, sess } = ctx;
  const product = a.product_id ? productMust(db, a.product_id) : null;
  if (!product && table !== 'product_addons') throw new ErpError('NO_PRODUCT', 'الصنف غير موجود');
  const inList = Array.isArray(a.items) ? a.items : [];
  if (inList.length > 40) throw new ErpError('TOO_MANY', 'كثير من ' + label);
  const list = [], seen = {};
  inList.forEach((it, i) => {
    const name = str(it && it.name, 40);
    if (!name) return;
    if (seen[name]) throw new ErpError('DUP_NAME', '«' + name + '» مكرر');
    seen[name] = 1;
    list.push({ id: it.id ? String(it.id) : null, name, price: Math.max(0, round2(num(it.price))), sort: i });
  });
  const at = now();
  return db.transaction(() => {
    // ما حُذف من القائمة يُحذف حلواً (ومعه وصفته إن كانت له)؛ وما بقي يُحدَّث أو يُضاف
    const old = db.prepare('SELECT * FROM ' + table + ' WHERE product_id IS ? AND deleted_at IS NULL').all(product ? product.id : null);
    const delIds = old.filter(r => !list.some(x => x.id === r.id)).map(r => r.id);
    if (delIds.length) {
      const col2 = table === 'product_sizes' ? 'size_id' : 'addon_id';
      db.prepare('DELETE FROM recipes WHERE ' + col2 + ' IN (SELECT value FROM json_each(?))').run(JSON.stringify(delIds));
      db.prepare('UPDATE ' + table + ' SET deleted_at = ? WHERE id IN (SELECT value FROM json_each(?))').run(at, JSON.stringify(delIds));
    }
    for (const it of list) {
      if (it.id && old.some(r => r.id === it.id)) db.prepare('UPDATE ' + table + ' SET name = ?, price = ?, sort = ? WHERE id = ?').run(it.name, it.price, it.sort, it.id);
      else db.prepare('INSERT INTO ' + table + '(id,product_id,name,price,sort,at,by) VALUES(?,?,?,?,?,?,?)').run(uid(), product ? product.id : null, it.name, it.price, it.sort, at, sess.uid);
    }
    audit(db, sess.uid, table === 'product_sizes' ? 'menu.sizes' : 'menu.addons', 'products', product ? product.id : null, { count: list.length });
    return { count: list.length, menu: product ? menuOf(db, product.id) : null };
  })();
}

function saveCombo(ctx, a) {
  const { db, sess } = ctx;
  const product = productMust(db, a.product_id);
  const groups = Array.isArray(a.groups) ? a.groups : [];
  if (groups.length > 12) throw new ErpError('TOO_MANY', 'كثير من المجموعات في وجبة واحدة');
  const clean = [];
  for (const g of groups) {
    const name = str(g && g.name, 60);
    const items = (Array.isArray(g && g.items) ? g.items : []).filter(x => x && x.product_id).map(x => String(x.product_id));
    if (!name || !items.length) continue;
    const ids = []; for (const id of items) if (ids.indexOf(id) < 0) ids.push(id);
    for (const id of ids) {
      const p = db.prepare('SELECT * FROM products WHERE id = ? AND deleted_at IS NULL').get(id);
      if (!p) throw new ErpError('NO_PRODUCT', 'مكوّن الوجبة غير موجود');
      if (p.business_type !== product.business_type) throw new ErpError('OTHER_SECTION', '«' + p.name + '» من قسم آخر — كل قسم مستقل');
      if (p.id === product.id) throw new ErpError('BAD_COMBO', 'الوجبة لا تكون مكوّنة من نفسها');
    }
    const mn = Math.max(1, parseInt(g.pick_min, 10) || 1), mx = Math.max(mn, parseInt(g.pick_max, 10) || 1);
    clean.push({ id: g.id ? String(g.id) : null, name, min: mn, max: Math.min(mx, ids.length), items: (g.items || []).filter(x => x && x.product_id).map(x => ({ product_id: String(x.product_id), size_id: x.size_id ? String(x.size_id) : null, qty: Math.max(0.01, round2(num(x.qty) || 1)) })) });
  }
  const at = now();
  return db.transaction(() => {
    db.prepare('DELETE FROM combo_items WHERE group_id IN (SELECT id FROM combo_groups WHERE product_id = ?)').run(product.id);
    db.prepare('DELETE FROM combo_groups WHERE product_id = ?').run(product.id);
    clean.forEach((g, i) => {
      const gid = uid();
      db.prepare('INSERT INTO combo_groups(id,product_id,name,pick_min,pick_max,sort,at,by) VALUES(?,?,?,?,?,?,?,?)').run(gid, product.id, g.name, g.min, g.max, i, at, sess.uid);
      g.items.forEach((it, j) => db.prepare('INSERT INTO combo_items(id,group_id,product_id,size_id,qty,sort) VALUES(?,?,?,?,?,?)').run(uid(), gid, it.product_id, it.size_id, it.qty, j));
    });
    if (clean.length && (product.kind !== 'made' || product.track_stock)) {
      db.prepare("UPDATE products SET kind = 'made', track_stock = 0, updated_at = ? WHERE id = ?").run(at, product.id);
      outbox(db, 'products', product.id, 'update', { id: product.id, kind: 'made', track_stock: 0 });
    }
    outbox(db, 'combos', product.id, 'upsert', { product_id: product.id, groups: clean.length });
    audit(db, sess.uid, 'menu.combo', 'products', product.id, { groups: clean.length });
    return { groups: clean.length, combo: comboOf(db, product.id) };
  })();
}

module.exports = {
  KINDS, KIND_LABELS, sizesOf, addonsOf, comboOf, menuOf, attachMenu, findRecipe, unitFactor, linesOf, costOf, priceExTax, kindOf, saveRecipe, resolveModifiers,

  // أصناف القسم مع حالة وصفة كل منها وتكلفته ونسبة تكلفة الطعام
  'recipes.list': { need: 'recipes.read|catalog.read', fn(ctx, a) {
    const { db } = ctx;
    const bt = String(a.business_type || '');
    const rows = db.prepare(`SELECT p.id, p.name, p.sku, p.kind, p.track_stock, p.price, p.cost, p.unit, p.tax_rate, p.category_id, c.name AS category_name, p.active, p.business_type,
        (SELECT COUNT(*) FROM recipes r WHERE r.product_id = p.id AND r.deleted_at IS NULL) AS n_recipes,
        (SELECT COUNT(*) FROM product_sizes s WHERE s.product_id = p.id AND s.deleted_at IS NULL) AS n_sizes,
        (SELECT COUNT(*) FROM combo_groups g WHERE g.product_id = p.id) AS n_groups
      FROM products p LEFT JOIN categories c ON c.id = p.category_id WHERE p.deleted_at IS NULL AND p.business_type = ? ORDER BY c.name, p.name COLLATE NOCASE`).all(bt);
    for (const r of rows) {
      r.kind = kindOf(r, db); r.kindLabel = KIND_LABELS[r.kind]; r.track_stock = !!r.track_stock;
      const rec = findRecipe(db, r.id, null, null, null);
      r.has_recipe = !!rec;
      const c = rec ? costOf(db, rec) : { cost: 0, missing: 0 };
      r.recipe_cost = c.cost; r.cost_missing = c.missing;
      // تكلفة الصنف المعروضة: من وصفته إن كانت له، وإلا متوسط شرائه
      r.cost_now = rec ? c.cost : r.cost;
      const ex = priceExTax(db, r.price, r.tax_rate);
      r.food_cost = ex > 0 && r.cost_now > 0 ? Math.round(r.cost_now / ex * 1000) / 10 : (r.cost_now > 0 ? null : 0);
      r.sizes = sizesOf(db, r.id).map(s => s.name);
    }
    return { rows, kinds: KIND_LABELS, count: rows.length };
  } },

  'recipes.get': { need: 'recipes.read|catalog.read', fn(ctx, a) {
    const { db } = ctx;
    const { product } = checkOwner(db, { product_id: a.product_id, size_id: a.size_id, addon_id: a.addon_id }, null);
    const branchId = a.branch_id ? String(a.branch_id) : null;
    const rec = findRecipe(db, product.id, a.size_id, a.addon_id, branchId);
    const c = costOf(db, rec);
    return { product: Object.assign({}, product, { attrs: product.attrs ? JSON.parse(product.attrs) : null, kind: kindOf(product, db), kindLabel: KIND_LABELS[kindOf(product, db)], track_stock: !!product.track_stock }),
      size: a.size_id ? db.prepare('SELECT id, name, price FROM product_sizes WHERE id = ?').get(String(a.size_id)) : null,
      addon: a.addon_id ? db.prepare('SELECT id, name, price FROM product_addons WHERE id = ?').get(String(a.addon_id)) : null,
      recipe: rec ? { id: rec.id, note: rec.note, branch_id: rec.branch_id } : null, lines: c.lines, cost: c.cost, missing: c.missing, menu: menuOf(db, product.id) };
  } },

  'recipes.cost': { need: 'recipes.read|catalog.read', fn(ctx, a) {
    const { db } = ctx;
    const product = productMust(db, a.product_id);
    const rec = findRecipe(db, product.id, a.size_id, a.addon_id, a.branch_id ? String(a.branch_id) : null);
    const c = costOf(db, rec);
    return { cost: c.cost, missing: c.missing, lines: c.lines.map(l => ({ ingredient_id: l.ingredient_id, name: l.name, qty: l.qty, unit: l.unit || l.base_unit, factor: l.factor, cost: l.cost, lineCost: l.lineCost })) };
  } },

  'recipes.menu': { need: 'recipes.read|catalog.read', fn(ctx, a) { return menuOf(ctx.db, String(a.product_id || '')); } },
  'recipes.save': { need: 'catalog.write', fn(ctx, a) { return saveRecipe(ctx, a); } },
  'recipes.sizesSave': { need: 'catalog.write', fn(ctx, a) { return saveSimple(ctx, Object.assign({}, a, { items: a.sizes }), 'product_sizes', 'الأحجام'); } },
  'recipes.addonsSave': { need: 'catalog.write', fn(ctx, a) { return saveSimple(ctx, Object.assign({}, a, { items: a.addons }), 'product_addons', 'الإضافات'); } },
  'recipes.comboSave': { need: 'catalog.write', fn(ctx, a) { return saveCombo(ctx, a); } },

  // نوع الصنف (يُباع كما هو · يُحضَّر من وصفة · مكوّن خام) — يضبط تتبع المخزون كقاعدته
  'recipes.kindSave': { need: 'catalog.write', fn(ctx, a) {
    const { db, sess } = ctx;
    const p = productMust(db, a.product_id);
    const kind = String(a.kind || '');
    if (KINDS.indexOf(kind) < 0) throw new ErpError('BAD_KIND', 'نوع صنف غير معروف');
    const track = kind === 'made' ? 0 : kind === 'ingredient' ? 1 : Number(p.track_stock) ? 1 : 0;
    db.prepare('UPDATE products SET kind = ?, track_stock = ?, updated_at = ? WHERE id = ?').run(kind, track, now(), p.id);
    outbox(db, 'products', p.id, 'update', { id: p.id, kind, track_stock: track });
    audit(db, sess.uid, 'product.kind', 'products', p.id, { kind, track_stock: track });
    return { id: p.id, kind, kindLabel: KIND_LABELS[kind], track_stock: !!track };
  } },

  // حذف وصفة (أساسية أو لحجم أو لإضافة): يعود الصنف يُخصم من مخزونه هو عند البيع
  'recipes.remove': { need: 'catalog.write', fn(ctx, a) {
    const { db, sess } = ctx;
    const product = productMust(db, a.product_id);
    const sizeId = a.size_id ? String(a.size_id) : null, addonId = a.addon_id ? String(a.addon_id) : null;
    const rec = db.prepare('SELECT * FROM recipes WHERE product_id = ? AND size_id IS ? AND addon_id IS ? AND branch_id IS NULL AND deleted_at IS NULL').get(product.id, sizeId, addonId);
    if (!rec) throw new ErpError('NO_RECIPE', 'لا وصفة لهذا الصنف');
    db.transaction(() => {
      db.prepare('UPDATE recipes SET deleted_at = ? WHERE id = ?').run(now(), rec.id);
      db.prepare('DELETE FROM recipe_lines WHERE recipe_id = ?').run(rec.id);
      const left = db.prepare('SELECT COUNT(*) AS c FROM recipes WHERE product_id = ? AND deleted_at IS NULL').get(product.id).c;
      if (!left && product.kind === 'made') {
        db.prepare("UPDATE products SET kind = 'sold', track_stock = 1, updated_at = ? WHERE id = ?").run(now(), product.id);
        outbox(db, 'products', product.id, 'update', { id: product.id, kind: 'sold', track_stock: 1 });
      }
      outbox(db, 'recipes', rec.id, 'delete', { id: rec.id, product_id: product.id });
      audit(db, sess.uid, 'recipe.delete', 'recipes', rec.id, { product: product.name });
    })();
    return { ok: true };
  } }
};

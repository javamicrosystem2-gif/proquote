'use strict';
// المخزون: رصيد كل فرع = مجموع حركاته (لا عمود رصيد يُعدل) — حركات وتعديل وتنبيهات وقيمة
const { ErpError, now, uid, audit } = require('../db');
const session = require('../session');
const settings = require('./settings');
const { num, str, round2, qtyOf, totalQtyOf, branchMust, productMust, postMove, findOrCreateBatch, batchesWithQty, page, dayRange, like, localDateStr, esc } = require('./common');

const REASONS = {
  purchase: 'شراء', purchase_void: 'إلغاء شراء', sale: 'بيع', sale_return: 'مرتجع بيع', sale_void: 'إلغاء بيع', transfer_in: 'تحويل وارد', transfer_out: 'تحويل صادر',
  transfer_void: 'إلغاء تحويل', adjust_in: 'زيادة يدوية', adjust_out: 'نقص يدوي', count: 'فرق جرد', opening: 'رصيد افتتاحي', waste: 'هالك'
};

// نطاق الفروع في مجموع الرصيد: فرع مختار، أو فروع جلسة محدودة الفروع حين لم يُختر فرع
function moveScope(ctx, branchId, alias) {
  const args = [];
  let bf = branchId ? ' AND ' + alias + '.branch_id = ?' : '';
  if (branchId) args.push(branchId);
  const sc = session.branchScope(ctx.sess, branchId, alias + '.branch_id');
  if (!branchId && sc.sql) { bf = ' AND ' + sc.sql; args.push.apply(args, sc.args); }
  return { bf, args };
}

module.exports = {
  'stock.balance': { need: 'stock.read', fn(ctx, a) {
    const { db } = ctx;
    const branchId = a.branch_id ? String(a.branch_id) : null;
    // الافتراضي: الأصناف المتتبعة فقط. «إظهار بلا تتبع» يعرض بقية أصناف القسم أيضاً — ليرى صاحب المطعم
    // أصنافه المعدة ومكوناته معاً ويعرف أيها لا يتبع المخزون (untracked) وأيها «يُحضَّر» بلا وصفة تخصم مكوناته (madeNoRecipe)
    const sc = moveScope(ctx, branchId, 'm');
    const args = sc.args.slice();
    const w = ['p.deleted_at IS NULL'];
    if (!a.include_untracked) w.push('p.track_stock = 1');
    if (a.q) { const l = like(a.q); w.push("(p.name LIKE ? ESCAPE '\\' OR p.sku LIKE ? ESCAPE '\\' OR p.barcode LIKE ? ESCAPE '\\')"); args.push(l, l, l); }
    if (a.category_id) { w.push('p.category_id = ?'); args.push(String(a.category_id)); }
    if (a.business_type) { w.push('p.business_type = ?'); args.push(String(a.business_type)); }
    const rows = db.prepare(`SELECT p.id, p.name, p.sku, p.barcode, p.unit, p.cost, p.price, p.min_stock, p.use_batches, p.active, p.category_id, p.business_type, p.kind, p.track_stock, c.name AS category_name,
        EXISTS(SELECT 1 FROM recipes r WHERE r.product_id = p.id AND r.deleted_at IS NULL) AS has_recipe,
        COALESCE((SELECT SUM(m.qty) FROM stock_moves m WHERE m.product_id = p.id${sc.bf}),0) AS qty
      FROM products p LEFT JOIN categories c ON c.id = p.category_id WHERE ${w.join(' AND ')} ORDER BY p.name COLLATE NOCASE`).all(...args);
    // الرصيد بكل الفروع (عمود «بكل الفروع» حين يُعرض فرع بعينه)
    const totalSt = branchId ? db.prepare('SELECT COALESCE(SUM(qty),0) AS q FROM stock_moves WHERE product_id = ?') : null;
    for (const r of rows) {
      if (totalSt) r.qty_total = round2(totalSt.get(r.id).q);
      r.qty = round2(r.qty); r.value = round2(r.qty * r.cost); r.low = !!r.track_stock && r.qty <= r.min_stock;
    }
    let sumQty = 0, sumValue = 0, lowCount = 0;
    for (const r of rows) { sumQty += r.qty; sumValue += r.value; if (r.low) lowCount++; }
    const bt = a.business_type ? String(a.business_type) : null;
    const untracked = bt ? db.prepare('SELECT COUNT(*) AS c FROM products WHERE deleted_at IS NULL AND track_stock = 0 AND business_type = ?').get(bt).c : 0;
    const madeNoRecipe = bt ? db.prepare(`SELECT COUNT(*) AS c FROM products p WHERE p.deleted_at IS NULL AND p.business_type = ? AND p.kind = 'made'
      AND NOT EXISTS (SELECT 1 FROM recipes r WHERE r.product_id = p.id AND r.deleted_at IS NULL)
      AND NOT EXISTS (SELECT 1 FROM combo_groups g WHERE g.product_id = p.id)`).get(bt).c : 0; // الوجبة المجمعة تخصم مكوناتها بوصفاتها
    const filtered = a.only_low ? rows.filter(r => r.low) : rows;
    const { limit, offset } = page(a, 100, 2000);
    return { rows: filtered.slice(offset, offset + limit), total: filtered.length, limit, lowCount, sumQty: round2(sumQty), sumValue: round2(sumValue),
      valueLow: round2(filtered.reduce((s, r) => s + r.value, 0)), untracked, madeNoRecipe, all: rows.length };
  } },

  // رصيد كل صنف في كل فرع (جدول الفروع للمدير)
  'stock.byBranch': { need: 'stock.read', fn(ctx, a) {
    const { db } = ctx;
    const branches = db.prepare('SELECT id, code, name FROM branches WHERE deleted_at IS NULL ORDER BY code, name').all();
    const moves = db.prepare('SELECT product_id, branch_id, SUM(qty) AS qty FROM stock_moves GROUP BY product_id, branch_id').all();
    const map = {};
    for (const m of moves) { (map[m.product_id] = map[m.product_id] || {})[m.branch_id] = round2(m.qty); }
    const w = ['p.deleted_at IS NULL', 'p.track_stock = 1'], args = [];
    if (a.q) { const l = like(a.q); w.push("(p.name LIKE ? ESCAPE '\\' OR p.sku LIKE ? ESCAPE '\\' OR p.barcode LIKE ? ESCAPE '\\')"); args.push(l, l, l); }
    if (a.category_id) { w.push('p.category_id = ?'); args.push(String(a.category_id)); }
    const rows = db.prepare('SELECT p.id, p.name, p.sku, p.barcode, p.unit, p.cost, p.price FROM products p WHERE ' + w.join(' AND ') + ' ORDER BY p.name COLLATE NOCASE').all(...args)
      .map(p => Object.assign(p, { total: round2(branches.reduce((s, b) => s + ((map[p.id] || {})[b.id] || 0), 0)), per: map[p.id] || {} }));
    const { limit, offset } = page(a, 100, 2000);
    return { rows: rows.slice(offset, offset + limit), total: rows.length, limit, branches };
  } },

  'stock.detail': { need: 'stock.read', fn(ctx, a) {
    const { db } = ctx;
    const p = productMust(db, a.id);
    const branchId = a.branch_id ? String(a.branch_id) : null;
    const perBranch = db.prepare(`SELECT b.id, b.name, b.code, COALESCE((SELECT SUM(m.qty) FROM stock_moves m WHERE m.product_id = ? AND m.branch_id = b.id),0) AS qty
      FROM branches b WHERE b.deleted_at IS NULL ORDER BY b.code, b.name`).all(p.id).map(r => Object.assign(r, { qty: round2(r.qty) }));
    const batches = db.prepare(`SELECT b.id, b.batch_no, b.expiry_date,
        COALESCE((SELECT SUM(m.qty) FROM stock_moves m WHERE m.batch_id = b.id AND m.product_id = b.product_id ${branchId ? 'AND m.branch_id = ?' : ''}),0) AS qty
      FROM batches b WHERE b.product_id = ? ORDER BY CASE WHEN b.expiry_date IS NULL THEN 1 ELSE 0 END, b.expiry_date`).all(...(branchId ? [branchId, p.id] : [p.id]))
      .filter(r => r.qty > 1e-9 || r.qty < -1e-9).map(r => Object.assign(r, { qty: round2(r.qty) }));
    const units = db.prepare('SELECT name, factor, price FROM product_units WHERE product_id = ? ORDER BY rowid').all(p.id);
    return { product: Object.assign({}, p, { attrs: JSON.parse(p.attrs || 'null') }), perBranch, batches, units };
  } },

  'stock.moves': { need: 'stock.read', fn(ctx, a) {
    const { db } = ctx;
    const w = ['1 = 1'], args = [];
    const scM = session.branchScope(ctx.sess, a.branch_id, 'm.branch_id'); // فرع مختار، أو فروع جلسة محدودة الفروع (وخارجها مرفوض)
    if (scM.sql) { w.push(scM.sql); args.push.apply(args, scM.args); }
    if (a.product_id) { w.push('m.product_id = ?'); args.push(String(a.product_id)); }
    if (a.reason) { w.push('m.reason = ?'); args.push(String(a.reason)); }
    if (a.business_type) { w.push('m.product_id IN (SELECT id FROM products WHERE business_type = ?)'); args.push(String(a.business_type)); } // حركات القسم المفتوح
    const r = dayRange(a.from, a.to);
    w.push('m.at >= ?'); args.push(r.a); w.push('m.at <= ?'); args.push(r.b);
    const { limit, offset } = page(a, 100, 1000);
    const where = 'WHERE ' + w.join(' AND ');
    const total = db.prepare('SELECT COUNT(*) AS c FROM stock_moves m ' + where).get(...args).c;
    const rows = db.prepare(`SELECT m.*, p.name AS product_name, p.sku, b.name AS branch_name, bt.batch_no, bt.expiry_date
      FROM stock_moves m LEFT JOIN products p ON p.id = m.product_id LEFT JOIN branches b ON b.id = m.branch_id LEFT JOIN batches bt ON bt.id = m.batch_id
      ${where} ORDER BY m.at DESC, m.seq DESC LIMIT ? OFFSET ?`).all(...args, limit, offset);
    return { rows, total, limit, reasons: REASONS };
  } },

  // تعديل يدوي: زيادة أو نقص بكمية موقّعة، مع تشغيلة أو رقم تشغيلة وتاريخ صلاحية
  'stock.adjust': { need: 'stock.write', fn(ctx, a) {
    const { db, sess } = ctx;
    const branch = branchMust(db, a.branch_id);
    if (!session.inBranch(sess, branch.id)) throw new ErpError('FORBIDDEN_BRANCH', 'لا تعمل على هذا الفرع');
    const items = Array.isArray(a.items) ? a.items : [];
    if (!items.length || items.length > 500) throw new ErpError('BAD_ITEMS', 'أدخل من 1 إلى 500 صنف');
    const noteAll = str(a.note, 300);
    const n = db.transaction(() => {
      let n = 0;
      for (const it of items) {
        const product = productMust(db, it.product_id);
        const qty = num(it.qty);
        if (!qty) continue;
        if (!product.track_stock) throw new ErpError('NO_TRACK', 'الصنف «' + product.name + '» لا يتتبع المخزون');
        let batchId = null;
        if (product.use_batches && (it.batch_id || it.batch_no)) batchId = it.batch_id ? String(it.batch_id) : findOrCreateBatch(db, product.id, it.batch_no, it.expiry, sess.uid);
        if (batchId && !db.prepare('SELECT id FROM batches WHERE id = ? AND product_id = ?').get(batchId, product.id)) throw new ErpError('NO_BATCH', 'التشغيلة لا تتبع هذا الصنف');
        postMove(db, { branch_id: branch.id, product_id: product.id, batch_id: batchId, qty, cost: product.cost, reason: qty > 0 ? 'adjust_in' : 'adjust_out', ref_type: 'adjust',
          note: [noteAll, str(it.note, 200)].filter(Boolean).join(' — '), by: sess.uid });
        n++;
      }
      return n;
    })();
    audit(db, sess.uid, 'stock.adjust', 'branches', branch.id, { count: n, note: noteAll });
    return { moves: n };
  } },

  // رصيد افتتاحي: كمية وتكلفة بدائية لأصناف لم يتحرك مخزونها في الفرع — أول ما يملأ به المطعم مخزونه
  // (لا جدول يُفتح بكمية صفر). ما تحرك مخزونه يُعدل من «تعديل رصيد»، وما لا يتتبع يُتخطى ويُذكر بالاسم.
  'stock.opening': { need: 'stock.write', fn(ctx, a) {
    const { db, sess } = ctx;
    const branch = branchMust(db, a.branch_id);
    if (!session.inBranch(sess, branch.id)) throw new ErpError('FORBIDDEN_BRANCH', 'لا تعمل على هذا الفرع');
    const items = Array.isArray(a.items) ? a.items : [];
    if (!items.length || items.length > 1000) throw new ErpError('BAD_ITEMS', 'أدخل من صنف إلى 1000 صنف');
    const noteAll = str(a.note, 300);
    const skipped = [];
    const moves = db.transaction(() => {
      let n = 0;
      const moved = db.prepare('SELECT COUNT(*) AS c FROM stock_moves WHERE product_id = ? AND branch_id = ?');
      for (const it of items) {
        const qty = num(it.qty);
        if (!qty) continue;
        const product = productMust(db, it.product_id);
        if (!product.track_stock) { skipped.push(product.name); continue; }
        if (moved.get(product.id, branch.id).c) { skipped.push(product.name); continue; }
        const cost = num(it.cost);
        // تكلفة الافتتاح تصبح متوسط شراء الصنف إن لم يكن له تكلفة — فتُحسب قيمة المخزون من أول لحظة
        if (cost > 0 && !(product.cost > 0)) db.prepare('UPDATE products SET cost = ? WHERE id = ?').run(Math.max(0, round2(cost)), product.id);
        postMove(db, { branch_id: branch.id, product_id: product.id, qty, cost: cost > 0 ? cost : product.cost, reason: 'opening', ref_type: 'opening', note: noteAll || null, by: sess.uid });
        n++;
      }
      return n;
    })();
    audit(db, sess.uid, 'stock.opening', 'branches', branch.id, { count: moves, note: noteAll, skipped: skipped.length });
    return { moves, skipped };
  } },

  'stock.lowStock': { need: 'stock.read', fn(ctx, a) {
    const rows = module.exports['stock.balance'].fn(ctx, { branch_id: a.branch_id, only_low: true, category_id: a.category_id, business_type: a.business_type, limit: 500 }).rows;
    return { rows, count: rows.length };
  } },

  'stock.nearExpiry': { need: 'stock.read', fn(ctx, a) {
    const { db } = ctx;
    const days = a.days > 0 ? parseInt(a.days, 10) : settings.get(db, 'general').nearExpiryDays;
    const d = new Date(); d.setDate(d.getDate() + days);
    const cutoff = localDateStr(d), today = localDateStr(new Date());
    const args = [cutoff]; // الفرع (إن حُدد) يأتي بعد التاريخ: موضعه آخر الاستعلام
    let bf = '';
    const sc = session.branchScope(ctx.sess, a.branch_id, 'br.id');
    if (sc.sql) { bf = ' AND ' + sc.sql; args.push.apply(args, sc.args); }
    if (a.business_type) { bf += ' AND p.business_type = ?'; args.push(String(a.business_type)); } // تشغيلات القسم المفتوح
    // كل تشغيلة في كل فرع على حدة — الكمية محسوبة لذلك الفرع
    const rows = db.prepare(`SELECT b.id AS batch_id, b.batch_no, b.expiry_date, p.id AS product_id, p.name, p.sku, p.unit, br.id AS branch_id, br.name AS branch_name,
        COALESCE((SELECT SUM(m.qty) FROM stock_moves m WHERE m.batch_id = b.id AND m.product_id = b.product_id AND m.branch_id = br.id),0) AS qty
      FROM batches b JOIN products p ON p.id = b.product_id JOIN branches br ON br.deleted_at IS NULL
      WHERE b.expiry_date IS NOT NULL AND b.expiry_date <> '' AND b.expiry_date <= ?${bf} ORDER BY b.expiry_date`).all(...args)
      .filter(r => r.qty > 1e-9).map(r => Object.assign(r, { qty: round2(r.qty), expired: r.expiry_date < today }));
    return { rows, count: rows.length, days, expired: rows.filter(r => r.expired).length };
  } },

  'stock.valuation': { need: 'stock.read', fn(ctx, a) {
    const { db } = ctx;
    const branchId = a.branch_id ? String(a.branch_id) : null;
    const bt = a.business_type ? String(a.business_type) : null;
    const sc = moveScope(ctx, branchId, 'm');
    const args = sc.args.slice();
    const rows = db.prepare(`SELECT p.id, p.name, p.sku, p.unit, p.cost, p.price, p.kind, c.name AS category_name,
        COALESCE((SELECT SUM(m.qty) FROM stock_moves m WHERE m.product_id = p.id${sc.bf || ''}),0) AS qty
      FROM products p LEFT JOIN categories c ON c.id = p.category_id WHERE p.deleted_at IS NULL AND p.track_stock = 1 AND (? IS NULL OR p.business_type = ?) ORDER BY c.name, p.name COLLATE NOCASE`).all(...args, bt, bt)
      .map(r => Object.assign(r, { qty: round2(r.qty), value: round2(r.qty * r.cost), retail: round2(r.qty * r.price) }))
      .filter(r => r.qty !== 0);
    const byCategory = {};
    for (const r of rows) { const k = r.category_name || 'بلا تصنيف'; byCategory[k] = round2((byCategory[k] || 0) + r.value); }
    return { rows, byCategory: Object.keys(byCategory).map(k => ({ label: k, value: byCategory[k] })).sort((x, y) => y.value - x.value),
      totalCost: round2(rows.reduce((s, r) => s + r.value, 0)), totalRetail: round2(rows.reduce((s, r) => s + r.retail, 0)), items: rows.length };
  } }
};

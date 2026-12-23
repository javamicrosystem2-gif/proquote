'use strict';
// جرد المخزون: يُقارن العد الفعلي برصيد النظام ويُثبت الفرق حركة «فرق جرد» — والجرد يحفظ بأثر
const { ErpError, now, uid, outbox, audit, nextNumber } = require('../db');
const session = require('../session');
const { num, str, round2, qtyOf, branchMust, productMust, postMove, batchesWithQty, page, like } = require('./common');

function view(db, id) {
  const c = db.prepare('SELECT * FROM stock_counts WHERE id = ?').get(id);
  if (!c) throw new ErpError('NO_COUNT', 'محضر الجرد غير موجود');
  c.items = db.prepare(`SELECT ci.*, p.name, p.sku, p.unit, bt.batch_no, bt.expiry_date FROM stock_count_items ci LEFT JOIN products p ON p.id = ci.product_id LEFT JOIN batches bt ON bt.id = ci.batch_id WHERE ci.count_id = ? ORDER BY ci.rowid`).all(id)
    .map(i => Object.assign(i, { diff: round2((i.counted_qty == null ? i.system_qty : i.counted_qty) - i.system_qty) }));
  c.branch_name = (db.prepare('SELECT name FROM branches WHERE id = ?').get(c.branch_id) || {}).name || null;
  return c;
}

module.exports = {
  // ورقة الجرد: الأصناف برصيد النظام الحالي (مرقّمة ومرتبة) قبل العد
  'counts.sheet': { need: 'counts.read', fn(ctx, a) {
    const branch = branchMust(ctx.db, a.branch_id);
    const args = [branch.id];
    const w = ['p.deleted_at IS NULL', 'p.track_stock = 1'];
    if (a.q) { const l = like(a.q); w.push("(p.name LIKE ? ESCAPE '\\' OR p.sku LIKE ? ESCAPE '\\' OR p.barcode LIKE ? ESCAPE '\\')"); args.push(l, l, l); }
    if (a.category_id) { w.push('p.category_id = ?'); args.push(String(a.category_id)); }
    if (a.business_type) { w.push('p.business_type = ?'); args.push(String(a.business_type)); } // جرد القسم المفتوح فقط
    const rows = ctx.db.prepare(`SELECT p.id, p.name, p.sku, p.barcode, p.unit, p.use_batches, c.name AS category_name,
        COALESCE((SELECT SUM(m.qty) FROM stock_moves m WHERE m.product_id = p.id AND m.branch_id = ?),0) AS qty
      FROM products p LEFT JOIN categories c ON c.id = p.category_id WHERE ${w.join(' AND ')} ORDER BY c.name, p.name COLLATE NOCASE`).all(...args);
    return { branch, rows: rows.map(r => Object.assign(r, { qty: round2(r.qty) })), at: now() };
  } },

  'counts.list': { need: 'counts.read', fn(ctx, a) {
    const { db, sess } = ctx;
    const { limit, offset } = page(a, 50, 500);
    const sc = session.branchScope(sess, a.branch_id, 'c.branch_id'); // جلسة محدودة الفروع: جرد فروعها فقط
    const w = [], args = sc.args.slice();
    if (sc.sql) w.push(sc.sql);
    const where = w.length ? 'WHERE ' + w.join(' AND ') : '';
    const rows = db.prepare(`SELECT c.*, b.name AS branch_name, (SELECT COUNT(*) FROM stock_count_items WHERE count_id = c.id) AS n FROM stock_counts c LEFT JOIN branches b ON b.id = c.branch_id ${where}
      ORDER BY c.at DESC LIMIT ? OFFSET ?`).all(...args, limit, offset);
    return { rows, total: db.prepare('SELECT COUNT(*) AS c FROM stock_counts c ' + where).get(...args).c, limit };
  } },
  'counts.get': { need: 'counts.read', fn(ctx, a) { return view(ctx.db, String(a.id || '')); } },

  'counts.create': { need: 'counts.write', fn(ctx, a) {
    const { db, sess } = ctx;
    const branch = branchMust(db, a.branch_id);
    if (!session.inBranch(sess, branch.id)) throw new ErpError('FORBIDDEN_BRANCH', 'لا تعمل على هذا الفرع');
    const items = (Array.isArray(a.items) ? a.items : []).filter(i => i && i.product_id && i.counted_qty != null && i.counted_qty !== '');
    if (!items.length || items.length > 1000) throw new ErpError('BAD_ITEMS', 'أدخل عدّاً واحداً على الأقل (الحد 1000 صنف)');
    const note = str(a.note, 500), at = now();
    return db.transaction(() => {
      const id = uid(), number = nextNumber(db, 'count', branch.id, 'SC');
      db.prepare('INSERT INTO stock_counts(id,number,branch_id,status,note,at,by,applied_at) VALUES(?,?,?,?,?,?,?,?)').run(id, number, branch.id, 'applied', note, at, sess.uid, at);
      let changes = 0;
      for (const it of items) {
        const product = productMust(db, it.product_id);
        if (!product.track_stock) throw new ErpError('NO_TRACK', 'الصنف «' + product.name + '» لا يتتبع المخزون');
        const counted = round2(num(it.counted_qty));
        const batchId = it.batch_id ? String(it.batch_id) : null;
        const system = round2(batchId ? qtyOf(db, branch.id, product.id, batchId) : qtyOf(db, branch.id, product.id));
        const diff = round2(counted - system);
        db.prepare('INSERT INTO stock_count_items(id,count_id,product_id,batch_id,system_qty,counted_qty) VALUES(?,?,?,?,?,?)').run(uid(), id, product.id, batchId, system, counted);
        if (Math.abs(diff) < 0.0001) continue;
        // النقص يُخصم من التشغيلات الأقرب صلاحية أولاً، والزيادة تُضاف بلا تشغيلة
        const parts = [];
        if (!product.use_batches || batchId) parts.push({ batch_id: batchId, qty: diff });
        else {
          let left = diff;
          if (left < 0) for (const b of batchesWithQty(db, branch.id, product.id)) { if (left >= -1e-9) break; const take = Math.min(-left, b.qty); parts.push({ batch_id: b.id, qty: -take }); left = round2(left + take); }
          if (Math.abs(left) > 1e-9) parts.push({ batch_id: null, qty: left });
        }
        for (const p of parts) if (Math.abs(p.qty) > 1e-9) {
          postMove(db, { branch_id: branch.id, product_id: product.id, batch_id: p.batch_id, qty: p.qty, cost: product.cost, reason: 'count', ref_type: 'count', ref_id: id, note: number, at, by: sess.uid });
          changes++;
        }
      }
      outbox(db, 'stock_counts', id, 'insert', { id, number, branch_id: branch.id });
      audit(db, sess.uid, 'count.create', 'stock_counts', id, { number, changes });
      const v = view(db, id); v.changes = changes; return v;
    })();
  } }
};

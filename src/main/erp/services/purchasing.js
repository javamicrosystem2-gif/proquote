'use strict';
// المشتريات والموردون: فاتورة شراء تستقبل المخزون بالتشغيلات وتحدّث التكلفة المتوسطة
const { ErpError, now, uid, outbox, audit, nextNumber } = require('../db');
const session = require('../session');
const { num, str, parse, round2, bool, branchMust, productMust, postMove, totalQtyOf, page, localDateStr, like, findOrCreateBatch } = require('./common');

const round4 = (n) => Math.round((Number(n) + Number.EPSILON) * 10000) / 10000;
const poFactor = require('./recipes').unitFactor;

function balanceOf(db, id) {
  const p = db.prepare('SELECT COALESCE(SUM(total),0) AS v FROM purchases WHERE supplier_id = ? AND void_at IS NULL').get(id).v;
  const r = db.prepare('SELECT COALESCE(SUM(amount),0) AS v FROM supplier_payments WHERE supplier_id = ?').get(id).v;
  return round2(p - r);
}

function view(db, id) {
  const p = db.prepare('SELECT * FROM purchases WHERE id = ?').get(id);
  if (!p) throw new ErpError('NO_PURCHASE', 'فاتورة الشراء غير موجودة');
  p.items = db.prepare(`SELECT pi.*, pr.sku, pr.unit AS base_unit FROM purchase_items pi LEFT JOIN products pr ON pr.id = pi.product_id WHERE pi.purchase_id = ? ORDER BY pi.rowid`).all(id)
    .map(i => Object.assign(i, { unit: i.unit || i.base_unit || null }, db.prepare('SELECT batch_no, expiry_date FROM batches WHERE id = ?').get(i.batch_id) || { batch_no: null, expiry_date: null }));
  p.supplier_name = (db.prepare('SELECT name FROM suppliers WHERE id = ?').get(p.supplier_id) || {}).name || null;
  p.branch_name = (db.prepare('SELECT name FROM branches WHERE id = ?').get(p.branch_id) || {}).name || null;
  return p;
}

// حالة أمر الشراء تتبع ما استُلم منه: جزئي ثم مغلق حين اكتمل (أو أُغلق يدوياً بما بقي)
function refreshPoStatus(db, poId) {
  if (!poId) return;
  const po = db.prepare('SELECT id, status FROM purchase_orders WHERE id = ?').get(String(poId));
  if (!po || po.status === 'cancelled' || po.status === 'closed') return;
  const t = db.prepare('SELECT COALESCE(SUM(qty_base),0) AS q, COALESCE(SUM(received_base),0) AS r FROM purchase_order_items WHERE po_id = ?').get(po.id);
  const st = t.r <= 1e-9 ? po.status : (t.r + 1e-9 >= t.q ? 'closed' : 'partial');
  if (st !== po.status) db.prepare('UPDATE purchase_orders SET status = ?, closed_at = CASE WHEN ? = \'closed\' THEN ? ELSE closed_at END WHERE id = ?').run(st, st, now(), po.id);
}

// التكلفة المتوسطة المرجحة: (الرصيد الكلي × القديمة + الكمية الجديدة × الجديدة) ÷ المجموع
function weighCost(db, productId, qty, unitCost) {
  const have = totalQtyOf(db, productId);
  const p = db.prepare('SELECT cost FROM products WHERE id = ?').get(productId);
  let nc = unitCost;
  if (have > 1e-9 && p.cost > 0) nc = (have * p.cost + qty * unitCost) / (have + qty);
  if (Math.abs(nc - p.cost) > 0.00005) db.prepare('UPDATE products SET cost = ? WHERE id = ?').run(round4(nc), productId);
}

module.exports = {
  view, refreshPoStatus,

  'purchasing.suppliers': { need: 'purchasing.read', fn(ctx, a) {
    const rows = ctx.db.prepare('SELECT * FROM suppliers WHERE deleted_at IS NULL ORDER BY name COLLATE NOCASE').all()
      .map(s => Object.assign(s, { balance: balanceOf(ctx.db, s.id) }));
    const q = a && a.q ? String(a.q).trim().toLowerCase() : '';
    const out = q ? rows.filter(s => (s.name || '').toLowerCase().includes(q) || (s.phone || '').includes(q)) : rows;
    return { rows: out, total: out.length, owed: round2(rows.reduce((t, s) => t + (s.balance > 0 ? s.balance : 0), 0)) };
  } },
  'purchasing.supplierGet': { need: 'purchasing.read', fn(ctx, a) {
    const s = ctx.db.prepare('SELECT * FROM suppliers WHERE id = ? AND deleted_at IS NULL').get(String(a.id || ''));
    if (!s) throw new ErpError('NO_SUPPLIER', 'المورد غير موجود');
    return Object.assign(s, { balance: balanceOf(ctx.db, s.id) });
  } },
  'purchasing.supplierSave': { need: 'purchasing.write', fn(ctx, a) {
    const { db, sess } = ctx;
    const name = str(a.name, 160);
    if (!name) throw new ErpError('NAME_REQUIRED', 'اسم المورد إلزامي');
    const id = a.id ? String(a.id) : null;
    if (id) {
      if (!db.prepare('SELECT id FROM suppliers WHERE id = ? AND deleted_at IS NULL').get(id)) throw new ErpError('NO_SUPPLIER', 'المورد غير موجود');
      db.prepare('UPDATE suppliers SET name=?,phone=?,address=?,tax_number=?,note=? WHERE id=?').run(name, str(a.phone, 60), str(a.address, 300), str(a.tax_number, 40), str(a.note, 500), id);
    } else {
      db.prepare('INSERT INTO suppliers(id,name,phone,address,tax_number,note,at,by) VALUES(?,?,?,?,?,?,?,?)').run(uid(), name, str(a.phone, 60), str(a.address, 300), str(a.tax_number, 40), str(a.note, 500), now(), sess.uid);
    }
    const row = db.prepare('SELECT * FROM suppliers WHERE name = ? COLLATE NOCASE AND deleted_at IS NULL').get(name);
    outbox(db, 'suppliers', row.id, 'upsert', { id: row.id, name });
    audit(db, sess.uid, id ? 'supplier.update' : 'supplier.create', 'suppliers', row.id, name);
    return Object.assign(row, { balance: balanceOf(db, row.id) });
  } },
  'purchasing.supplierRemove': { need: 'purchasing.write', fn(ctx, a) {
    const { db, sess } = ctx;
    const id = String(a.id || '');
    const s = db.prepare('SELECT * FROM suppliers WHERE id = ? AND deleted_at IS NULL').get(id);
    if (!s) throw new ErpError('NO_SUPPLIER', 'المورد غير موجود');
    const used = db.prepare('SELECT COUNT(*) AS c FROM purchases WHERE supplier_id = ?').get(id).c + db.prepare('SELECT COUNT(*) AS c FROM supplier_payments WHERE supplier_id = ?').get(id).c;
    if (used) throw new ErpError('IN_USE', 'لهذا المورد ' + used + ' مستنداً — لا يُحذف');
    db.prepare('UPDATE suppliers SET deleted_at = ? WHERE id = ?').run(now(), id);
    outbox(db, 'suppliers', id, 'delete', { id });
    audit(db, sess.uid, 'supplier.delete', 'suppliers', id, s.name);
    return { ok: true };
  } },

  'purchasing.list': { need: 'purchasing.read', fn(ctx, a) {
    const { db, sess } = ctx;
    const w = ['p.void_at IS NULL'], args = [];
    const sc = session.branchScope(sess, a.branch_id, 'p.branch_id'); // جلسة محدودة الفروع: مشتريات فروعها فقط
    if (sc.sql) { w.push(sc.sql); args.push.apply(args, sc.args); }
    if (a.supplier_id) { w.push('p.supplier_id = ?'); args.push(String(a.supplier_id)); }
    if (a.q) { const l = like(a.q); w.push("(p.number LIKE ? ESCAPE '\\' OR s.name LIKE ? ESCAPE '\\' OR p.id IN (SELECT purchase_id FROM purchase_items pi JOIN products pr ON pr.id = pi.product_id WHERE pr.name LIKE ? ESCAPE '\\' OR pr.sku LIKE ? ESCAPE '\\' OR pr.barcode LIKE ? ESCAPE '\\'))"); args.push(l, l, l, l, l); }
    if (a.from) { w.push('p.date >= ?'); args.push(String(a.from).slice(0, 10)); }
    if (a.to) { w.push('p.date <= ?'); args.push(String(a.to).slice(0, 10)); }
    const { limit, offset } = page(a, 50, 500);
    const where = 'WHERE ' + w.join(' AND ');
    const total = db.prepare('SELECT COUNT(*) AS c FROM purchases p LEFT JOIN suppliers s ON s.id = p.supplier_id ' + where).get(...args).c;
    const rows = db.prepare(`SELECT p.*, s.name AS supplier_name, b.name AS branch_name FROM purchases p LEFT JOIN suppliers s ON s.id = p.supplier_id LEFT JOIN branches b ON b.id = p.branch_id
      ${where} ORDER BY p.date DESC, p.at DESC LIMIT ? OFFSET ?`).all(...args, limit, offset);
    return { rows, total, limit };
  } },
  'purchasing.get': { need: 'purchasing.read', fn(ctx, a) { return view(ctx.db, String(a.id || '')); } },

  'purchasing.create': { need: 'purchasing.write', fn(ctx, a) {
    const { db, sess } = ctx;
    const branch = branchMust(db, a.branch_id);
    if (!session.inBranch(sess, branch.id)) throw new ErpError('FORBIDDEN_BRANCH', 'لا تعمل على هذا الفرع');
    const supplierId = a.supplier_id ? String(a.supplier_id) : null;
    if (supplierId && !db.prepare('SELECT id FROM suppliers WHERE id = ? AND deleted_at IS NULL').get(supplierId)) throw new ErpError('NO_SUPPLIER', 'المورد غير موجود');
    const items = Array.isArray(a.items) ? a.items : [];
    if (!items.length || items.length > 300) throw new ErpError('BAD_ITEMS', 'أدخل من 1 إلى 300 صنف');
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(a.date || '')) ? String(a.date).slice(0, 10) : localDateStr(new Date());
    const res = db.transaction(() => {
      const id = uid(), number = nextNumber(db, 'purchase', branch.id, 'P'), at = now();
      const lines = []; let subtotal = 0;
      const poId = a.po_id ? String(a.po_id) : null;
      const poItems = {}; // سطر أمر الشراء ← ما استُلم منه في هذه الفاتورة (بوحدة الصنف الأساس)
      for (const it of items) {
        const product = productMust(db, it.product_id);
        // وحدة الشراء: السطر بوحدة الصنف الأساس، أو بوحدة شراء معرفة له (كيس = 50 كجم) تُحوّل إليها
        const qty = num(it.qty);
        if (!(qty > 0)) throw new ErpError('BAD_QTY', 'كمية غير صالحة للصنف «' + product.name + '»');
        const unit = it.unit && it.unit !== product.unit ? str(it.unit, 30) : '';
        const factor = unit ? poFactor(db, product.id, unit) : 1;
        if (factor == null) throw new ErpError('BAD_UNIT', 'وحدة الشراء «' + unit + '» غير معرفة للصنف «' + product.name + '»');
        const qtyBase = round4(qty * factor);
        const cost = Math.max(0, num(it.cost)); // تكلفة الوحدة التي قُيد بها السطر
        const lineTotal = Number(it.line_total) > 0 ? round2(Number(it.line_total)) : round2(qty * cost);
        lines.push({ product, qty: qtyBase, unit, factor, cost, unitCost: qtyBase > 0 ? lineTotal / qtyBase : cost, lineTotal, batch_id: it.batch_id || null, batch_no: it.batch_no, expiry: it.expiry,
          po_item_id: it.po_item_id ? String(it.po_item_id) : null });
        subtotal += lineTotal;
      }
      if (poId && !db.prepare('SELECT id FROM purchase_orders WHERE id = ?').get(poId)) throw new ErpError('NO_PO', 'أمر الشراء غير موجود');
      const discount = Math.max(0, Math.min(num(a.discount), subtotal));
      const tax = Math.max(0, round2(num(a.tax)));
      const total = round2(subtotal - discount + tax);
      const paid = Math.max(0, Math.min(round2(num(a.paid)), total));
      db.prepare(`INSERT INTO purchases(id,number,branch_id,supplier_id,date,subtotal,discount,tax,total,paid,note,at,by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .run(id, number, branch.id, supplierId, date, round2(subtotal), round2(discount), tax, total, paid, str(a.note, 500), at, sess.uid);
      for (const l of lines) {
        const netUnit = discount > 0 && subtotal > 0 ? l.unitCost * (1 - discount / subtotal) : l.unitCost;
        let batchId = null;
        if (l.product.use_batches) {
          if (l.batch_id) {
            if (!db.prepare('SELECT id FROM batches WHERE id = ? AND product_id = ?').get(String(l.batch_id), l.product.id)) throw new ErpError('NO_BATCH', 'التشغيلة لا تتبع هذا الصنف');
            batchId = String(l.batch_id);
          } else if (l.batch_no) batchId = findOrCreateBatch(db, l.product.id, l.batch_no, l.expiry, sess.uid);
        }
        db.prepare('INSERT INTO purchase_items(id,purchase_id,product_id,qty,cost,batch_id,line_total,unit,po_item_id) VALUES(?,?,?,?,?,?,?,?,?)').run(uid(), id, l.product.id, l.qty, round4(netUnit), batchId, l.lineTotal, l.unit || null, l.po_item_id);
        if (l.product.track_stock) {
          // الرصيد قبل الحركة: منه تُحسب المتوسطة الجديدة
          weighCost(db, l.product.id, l.qty, netUnit);
          postMove(db, { branch_id: branch.id, product_id: l.product.id, batch_id: batchId, qty: l.qty, cost: round4(netUnit), reason: 'purchase', ref_type: 'purchase', ref_id: id, at, by: sess.uid });
        }
        // استلام من أمر شراء: ما استُلم يُضاف إلى سطره — ولا يزيد على ما أُمر به
        if (l.po_item_id && poId) {
          const poi = db.prepare('SELECT * FROM purchase_order_items WHERE id = ? AND po_id = ?').get(l.po_item_id, poId);
          if (!poi) throw new ErpError('NO_PO_ITEM', 'سطر أمر الشراء لا يتبع هذا الأمر');
          if (poi.product_id !== l.product.id) throw new ErpError('NO_PO_ITEM', 'سطر أمر الشراء يخص صنفاً آخر');
          const got = (poItems[poi.id] || 0) + l.qty;
          if (poi.received_base + got > poi.qty_base + 1e-6) throw new ErpError('OVER_RECEIVE', 'الكمية المستلمة من «' + l.product.name + '» تزيد على أمر الشراء');
          poItems[poi.id] = got;
        }
      }
      for (const piId of Object.keys(poItems)) db.prepare('UPDATE purchase_order_items SET received_base = received_base + ? WHERE id = ?').run(poItems[piId], piId);
      refreshPoStatus(db, poId);
      if (paid > 0 && supplierId) {
        const pid = uid();
        db.prepare('INSERT INTO supplier_payments(id,supplier_id,branch_id,purchase_id,amount,date,method,note,at,by) VALUES(?,?,?,?,?,?,?,?,?,?)')
          .run(pid, supplierId, branch.id, id, paid, date, a.pay_method ? String(a.pay_method).slice(0, 20) : 'cash', 'مدفوع مع الفاتورة ' + number, at, sess.uid);
        outbox(db, 'supplier_payments', pid, 'insert', { id: pid, supplier_id: supplierId, amount: paid, date });
      }
      outbox(db, 'purchases', id, 'insert', { id, number, branch_id: branch.id, supplier_id: supplierId, date, total, paid });
      audit(db, sess.uid, 'purchase.create', 'purchases', id, { number, total, po: poId });
      return view(db, id);
    })();
    return res;
  } },

  'purchasing.void': { need: 'purchasing.write', fn(ctx, a) {
    const { db, sess } = ctx;
    const p = db.prepare('SELECT * FROM purchases WHERE id = ?').get(String(a.id || ''));
    if (!p) throw new ErpError('NO_PURCHASE', 'فاتورة الشراء غير موجودة');
    if (p.void_at) throw new ErpError('ALREADY_VOID', 'الفاتورة ملغاة بالفعل');
    if (!session.inBranch(sess, p.branch_id)) throw new ErpError('FORBIDDEN_BRANCH', 'لا تعمل على هذا الفرع');
    const reason = str(a.reason, 300);
    if (!reason) throw new ErpError('REASON_REQUIRED', 'اكتب سبب الإلغاء');
    const at = now();
    db.transaction(() => {
      // عكس حركات المخزون التي أحدثتها الفاتورة
      const moves = db.prepare("SELECT * FROM stock_moves WHERE ref_type = 'purchase' AND ref_id = ?").all(p.id);
      for (const m of moves) postMove(db, { branch_id: m.branch_id, product_id: m.product_id, batch_id: m.batch_id, qty: -m.qty, cost: m.cost, reason: 'purchase_void', ref_type: 'purchase', ref_id: p.id, note: reason, at, by: sess.uid });
      db.prepare('DELETE FROM supplier_payments WHERE purchase_id = ?').run(p.id);
      db.prepare('UPDATE purchases SET void_at = ?, void_by = ?, void_reason = ?, paid = 0 WHERE id = ?').run(at, sess.uid, reason, p.id);
      outbox(db, 'purchases', p.id, 'void', { id: p.id, reason });
      audit(db, sess.uid, 'purchase.void', 'purchases', p.id, { number: p.number, reason });
    })();
    return view(db, p.id);
  } },

  'purchasing.payments': { need: 'purchasing.read', fn(ctx, a) {
    const { db } = ctx;
    const { limit, offset } = page(a, 100, 1000);
    const w = [], args = [];
    if (a.supplier_id) { w.push('sp.supplier_id = ?'); args.push(String(a.supplier_id)); }
    if (a.from) { w.push('sp.date >= ?'); args.push(String(a.from).slice(0, 10)); }
    if (a.to) { w.push('sp.date <= ?'); args.push(String(a.to).slice(0, 10)); }
    const where = w.length ? 'WHERE ' + w.join(' AND ') : '';
    const rows = db.prepare(`SELECT sp.*, s.name AS supplier_name FROM supplier_payments sp JOIN suppliers s ON s.id = sp.supplier_id ${where} ORDER BY sp.date DESC, sp.at DESC LIMIT ? OFFSET ?`).all(...args, limit, offset);
    return { rows, total: db.prepare('SELECT COUNT(*) AS c FROM supplier_payments sp ' + where).get(...args).c, limit };
  } },

  // سداد لمورد (نقدي أو شيك) — يخصم من رصيده
  'purchasing.payment': { need: 'purchasing.write', fn(ctx, a) {
    const { db, sess } = ctx;
    const supplierId = String(a.supplier_id || '');
    if (!db.prepare('SELECT id FROM suppliers WHERE id = ? AND deleted_at IS NULL').get(supplierId)) throw new ErpError('NO_SUPPLIER', 'المورد غير موجود');
    const amount = round2(num(a.amount));
    if (!(amount > 0)) throw new ErpError('BAD_AMOUNT', 'المبلغ يجب أن يكون أكبر من صفر');
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(a.date || '')) ? String(a.date).slice(0, 10) : localDateStr(new Date());
    let branchId = null;
    if (a.branch_id) { branchId = branchMust(db, a.branch_id).id; }
    const id = uid();
    db.prepare('INSERT INTO supplier_payments(id,supplier_id,branch_id,purchase_id,amount,date,method,note,at,by) VALUES(?,?,?,?,?,?,?,?,?,?)')
      .run(id, supplierId, branchId, null, amount, date, a.method ? String(a.method).slice(0, 20) : 'cash', str(a.note, 300), now(), sess.uid);
    outbox(db, 'supplier_payments', id, 'insert', { id, supplier_id: supplierId, amount, date, method: a.method || 'cash' });
    audit(db, sess.uid, 'supplier.payment', 'suppliers', supplierId, { amount, date });
    return { ok: true, balance: balanceOf(db, supplierId) };
  } },

  'purchasing.paymentRemove': { need: 'purchasing.write', fn(ctx, a) {
    const { db, sess } = ctx;
    const r = db.prepare('SELECT * FROM supplier_payments WHERE id = ?').get(String(a.id || ''));
    if (!r) throw new ErpError('NO_PAYMENT', 'السداد غير موجود');
    if (r.purchase_id) throw new ErpError('IN_USE', 'هذا سداد مرتبط بفاتورة — يُلغى معها');
    db.prepare('DELETE FROM supplier_payments WHERE id = ?').run(r.id);
    outbox(db, 'supplier_payments', r.id, 'delete', { id: r.id });
    audit(db, sess.uid, 'supplier.paymentRemove', 'supplier_payments', r.id, { amount: r.amount });
    return { ok: true, balance: balanceOf(db, r.supplier_id) };
  } }
};

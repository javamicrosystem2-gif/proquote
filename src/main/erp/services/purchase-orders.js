'use strict';
// ============================================================
// أوامر الشراء — من نواقص المخزون أو يدوياً: تُفتح للفرع بموردها وبنودها
// بوحدة الشراء (كيس 50 كجم) ثم تُرسل للمورد، والاستلام منها ينشئ فاتورة
// الشراء (في services/purchasing) داخل معاملة واحدة تُحدّث المستلَم من كل
// سطر، ويصير الأمر جزئياً ثم يُغلق باكتماله — أو يُغلق بما بقي لم يُستلم.
// ============================================================
const { ErpError, now, uid, outbox, audit, nextNumber, nextSeq, deviceId } = require('../db');
const session = require('../session');
const recipes = require('./recipes');
const { num, str, round2, branchMust, productMust, page, dayRange } = require('./common');

const STATUS = { open: 'مفتوح', sent: 'أُرسل للمورد', partial: 'استلام جزئي', closed: 'مغلق', cancelled: 'ملغي' };
const round4 = (n) => Math.round((Number(n) + Number.EPSILON) * 10000) / 10000;
const round0 = round4;

const unitsOf = (db, productId) => db.prepare('SELECT name, factor FROM product_units WHERE product_id = ? ORDER BY rowid').all(productId);

// وحدة سطر الأمر ومعاملها: وحدة الصنف الأساس (ولو لم تُذكر)، أو وحدة شراء معرفة له
function lineUnit(db, product, unit) {
  const u = unit && unit !== product.unit ? str(unit, 30) : '';
  const f = u ? recipes.unitFactor(db, product.id, u) : 1;
  if (f == null) throw new ErpError('BAD_UNIT', 'وحدة الشراء «' + u + '» غير معرفة للصنف «' + product.name + '»');
  return { unit: u, factor: f };
}

function getView(ctx, id) {
  const { db } = ctx;
  const po = db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(String(id || ''));
  if (!po) throw new ErpError('NO_PO', 'أمر الشراء غير موجود');
  if (!session.inBranch(ctx.sess, po.branch_id)) throw new ErpError('FORBIDDEN_BRANCH', 'لا تعمل على هذا الفرع');
  po.items = db.prepare(`SELECT i.*, p.name, p.sku, p.unit AS base_unit, p.cost AS last_cost, p.track_stock, p.use_batches FROM purchase_order_items i JOIN products p ON p.id = i.product_id WHERE i.po_id = ? ORDER BY i.rowid`).all(po.id)
    .map(i => Object.assign(i, { unit: i.unit || i.base_unit, remaining_base: round0(i.qty_base - i.received_base), units: unitsOf(db, i.product_id),
      total: round2(i.qty * i.cost), received_unit: round0(i.received_base / (Number(i.qty_base) > 0 && Number(i.qty) > 0 ? i.qty_base / i.qty : 1)) }));
  po.supplier_name = (db.prepare('SELECT name FROM suppliers WHERE id = ?').get(po.supplier_id) || {}).name || null;
  po.branch_name = (db.prepare('SELECT name FROM branches WHERE id = ?').get(po.branch_id) || {}).name || null;
  po.statusLabel = STATUS[po.status] || po.status;
  po.total = round2(po.items.reduce((s, i) => s + i.total, 0));
  po.received_total = round2(po.items.reduce((s, i) => s + (Number(i.qty_base) > 0 ? i.received_base / i.qty_base : 0) * i.total, 0));
  po.supplier = po.supplier_id ? db.prepare('SELECT name, phone, address FROM suppliers WHERE id = ?').get(po.supplier_id) : null;
  return po;
}

module.exports = {
  STATUS,

  'purchasing.poList': { need: 'purchasing.read', fn(ctx, a) {
    const { db, sess } = ctx;
    const sc = session.branchScope(sess, a.branch_id, 'po.branch_id');
    const w = [sc.sql || '1 = 1'], args = sc.args.slice();
    if (a.status) { w.push('po.status IN (' + [].concat(a.status).map(() => '?').join(',') + ')'); args.push.apply(args, [].concat(a.status).map(String)); }
    if (a.supplier_id) { w.push('po.supplier_id = ?'); args.push(String(a.supplier_id)); }
    if (a.q) { w.push('(po.number LIKE ? OR s.name LIKE ?)'); const q = '%' + str(a.q, 60).replace(/[%_]/g, '\\$&') + '%'; args.push(q, q); }
    if (a.from || a.to) { const r = dayRange(a.from, a.to); w.push('po.at >= ?'); args.push(r.a); w.push('po.at <= ?'); args.push(r.b); }
    const { limit, offset } = page(a, 50, 1000);
    const where = 'WHERE ' + w.join(' AND ');
    const total = db.prepare('SELECT COUNT(*) AS c FROM purchase_orders po LEFT JOIN suppliers s ON s.id = po.supplier_id ' + where).get(...args).c;
    const rows = db.prepare(`SELECT po.*, s.name AS supplier_name, b.name AS branch_name,
        (SELECT COUNT(*) FROM purchase_order_items i WHERE i.po_id = po.id) AS n,
        (SELECT COALESCE(SUM(i.qty * i.cost),0) FROM purchase_order_items i WHERE i.po_id = po.id) AS total,
        (SELECT COALESCE(SUM(i.received_base),0) FROM purchase_order_items i WHERE i.po_id = po.id) AS received_base,
        (SELECT COALESCE(SUM(i.qty_base),0) FROM purchase_order_items i WHERE i.po_id = po.id) AS qty_base
      FROM purchase_orders po LEFT JOIN suppliers s ON s.id = po.supplier_id LEFT JOIN branches b ON b.id = po.branch_id ${where}
      ORDER BY CASE po.status WHEN 'sent' THEN 0 WHEN 'partial' THEN 1 WHEN 'open' THEN 2 ELSE 3 END, po.at DESC LIMIT ? OFFSET ?`).all(...args, limit, offset)
      .map(r => Object.assign(r, { statusLabel: STATUS[r.status] || r.status, total: round2(r.total), progress: Number(r.qty_base) > 0 ? Math.min(100, Math.round(r.received_base / r.qty_base * 100)) : 0 }));
    return { rows, total, limit, labels: STATUS };
  } },

  'purchasing.poGet': { need: 'purchasing.read', fn(ctx, a) { return getView(ctx, a.id); } },

  // بنود مقترحة من نواقص المخزون في فرع: كل صنف متتبع رصيده تحت حده الأدنى،
  // بكمية تبلغ به ضعف الحد (بعد خصم ما في أوامر شراء قائمة لم يُستلم بعد)
  'purchasing.poSuggest': { need: 'purchasing.read', fn(ctx, a) {
    const { db, sess } = ctx;
    const branch = branchMust(db, a.branch_id);
    if (!session.inBranch(sess, branch.id)) throw new ErpError('FORBIDDEN_BRANCH', 'لا تعمل على هذا الفرع');
    const args = [branch.id, branch.id]; // رصيد الصنف وما في أوامر قائمة له (موضعاهما في الاستعلام قبل القسم)
    let bt = '';
    if (a.business_type) { bt = ' AND p.business_type = ?'; args.push(String(a.business_type)); }
    args.push(branch.id); // ثم ترتيب النواقص (آخر موضع)
    const rows = db.prepare(`SELECT p.id AS product_id, p.name, p.sku, p.unit, p.cost, p.min_stock, p.kind,
        COALESCE((SELECT SUM(m.qty) FROM stock_moves m WHERE m.product_id = p.id AND m.branch_id = ?),0) AS qty,
        COALESCE((SELECT SUM(i.qty_base - i.received_base) FROM purchase_order_items i JOIN purchase_orders po ON po.id = i.po_id
          WHERE i.product_id = p.id AND po.branch_id = ? AND po.status IN ('open','sent','partial')),0) AS open_base
      FROM products p WHERE p.deleted_at IS NULL AND p.track_stock = 1 AND p.min_stock > 0${bt}
      ORDER BY (COALESCE((SELECT SUM(m.qty) FROM stock_moves m WHERE m.product_id = p.id AND m.branch_id = ?),0) <= p.min_stock) DESC, p.name COLLATE NOCASE LIMIT 600`).all(...args)
      .map(r => {
        const under = Number(r.qty) <= Number(r.min_stock) && Number(r.open_base) <= 1e-9;
        return Object.assign(r, { qty: round2(r.qty), open_base: round4(r.open_base || 0), under,
          suggest: under ? Math.max(round4(r.min_stock * 2 - r.qty), round4(r.min_stock)) : 0, units: unitsOf(db, r.product_id) });
      });
    return { rows: rows.filter(r => r.under), labels: STATUS };
  } },

  'purchasing.poSave': { need: 'purchasing.write', fn(ctx, a) {
    const { db, sess } = ctx;
    const id = a.id ? String(a.id) : null;
    const old = id ? db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(id) : null;
    if (id && !old) throw new ErpError('NO_PO', 'أمر الشراء غير موجود');
    const branch = old ? db.prepare('SELECT * FROM branches WHERE id = ? AND deleted_at IS NULL').get(old.branch_id) : branchMust(db, a.branch_id);
    if (!branch || !session.inBranch(sess, branch.id)) throw new ErpError('FORBIDDEN_BRANCH', 'لا تعمل على هذا الفرع');
    if (old && old.status !== 'open') throw new ErpError('BAD_STATUS', 'لا يُعدَّل أمر الشراء بعد إرساله للمورد — استلم منه أو ألغه');
    const supplierId = a.supplier_id ? String(a.supplier_id) : null;
    if (supplierId && !db.prepare('SELECT id FROM suppliers WHERE id = ? AND deleted_at IS NULL').get(supplierId)) throw new ErpError('NO_SUPPLIER', 'المورد غير موجود');
    const inItems = Array.isArray(a.items) ? a.items : [];
    if (!inItems.length || inItems.length > 300) throw new ErpError('BAD_ITEMS', 'أدخل من صنف إلى 300 صنف');
    const lines = [];
    const seen = {};
    for (const it of inItems) {
      const product = productMust(db, it.product_id);
      const qty = num(it.qty);
      if (!(qty > 0)) throw new ErpError('BAD_QTY', 'كمية غير صالحة للصنف «' + product.name + '»');
      const u = lineUnit(db, product, it.unit);
      if (seen[product.id + '|' + u.unit]) throw new ErpError('DUP_ITEM', 'الصنف «' + product.name + '» مكرر بنفس الوحدة');
      seen[product.id + '|' + u.unit] = 1;
      lines.push({ product, qty: round4(qty), unit: u.unit, qty_base: round4(qty * u.factor), cost: Math.max(0, num(it.cost)) });
    }
    const expected = /^\d{4}-\d{2}-\d{2}$/.test(String(a.expected_date || '')) ? String(a.expected_date).slice(0, 10) : null;
    const at = now();
    return db.transaction(() => {
      let poId = id;
      if (!poId) {
        poId = uid();
        db.prepare('INSERT INTO purchase_orders(id,number,seq,device_id,branch_id,supplier_id,status,at,by) VALUES(?,?,?,?,?,?,?,?,?)')
          .run(poId, nextNumber(db, 'po', branch.id, 'PO'), nextSeq(db), deviceId(db), branch.id, supplierId, 'open', at, sess.uid);
      } else db.prepare('UPDATE purchase_orders SET supplier_id = ? WHERE id = ?').run(supplierId, poId);
      db.prepare('UPDATE purchase_orders SET expected_date = ?, note = ? WHERE id = ?').run(expected, str(a.note, 500) || null, poId);
      db.prepare('DELETE FROM purchase_order_items WHERE po_id = ?').run(poId);
      const ins = db.prepare('INSERT INTO purchase_order_items(id,po_id,product_id,unit,qty,qty_base,cost,received_base) VALUES(?,?,?,?,?,?,?,0)');
      for (const l of lines) ins.run(uid(), poId, l.product.id, l.unit || null, l.qty, l.qty_base, l.cost);
      outbox(db, 'purchase_orders', poId, 'upsert', { id: poId, branch_id: branch.id, supplier_id: supplierId, items: lines.length });
      audit(db, sess.uid, id ? 'po.update' : 'po.create', 'purchase_orders', poId, { number: (db.prepare('SELECT number FROM purchase_orders WHERE id = ?').get(poId) || {}).number, supplier: supplierId, items: lines.length });
      return getView(ctx, poId);
    })();
  } },

  'purchasing.poSend': { need: 'purchasing.write', fn(ctx, a) {
    const { db, sess } = ctx;
    const po = getView(ctx, a.id);
    if (po.status !== 'open') throw new ErpError('BAD_STATUS', 'أمر الشراء ' + po.statusLabel);
    db.prepare("UPDATE purchase_orders SET status = 'sent', sent_at = ? WHERE id = ?").run(now(), po.id);
    outbox(db, 'purchase_orders', po.id, 'upsert', { id: po.id, status: 'sent' });
    audit(db, sess.uid, 'po.send', 'purchase_orders', po.id, { number: po.number, supplier: po.supplier_id });
    return getView(ctx, po.id);
  } },

  'purchasing.poCancel': { need: 'purchasing.write', fn(ctx, a) {
    const { db, sess } = ctx;
    const po = getView(ctx, a.id);
    if (po.status === 'cancelled' || po.status === 'closed') throw new ErpError('BAD_STATUS', 'أمر الشراء ' + po.statusLabel);
    if (po.items.some(i => i.received_base > 1e-9)) throw new ErpError('HAS_RECEIPTS', 'استُلم من هذا الأمر — يُغلق بما بقي ولا يُلغى');
    const reason = str(a.reason, 300);
    if (!reason) throw new ErpError('REASON_REQUIRED', 'اكتب سبب إلغاء أمر الشراء');
    db.prepare("UPDATE purchase_orders SET status = 'cancelled', cancel_reason = ?, closed_at = ? WHERE id = ?").run(reason, now(), po.id);
    outbox(db, 'purchase_orders', po.id, 'upsert', { id: po.id, status: 'cancelled' });
    audit(db, sess.uid, 'po.cancel', 'purchase_orders', po.id, { number: po.number, reason });
    return getView(ctx, po.id);
  } },

  // إغلاق بما لم يُستلم منه (بعد استلام جزئي): الباقي لا يُنتظر
  'purchasing.poClose': { need: 'purchasing.write', fn(ctx, a) {
    const { db, sess } = ctx;
    const po = getView(ctx, a.id);
    if (['sent', 'partial', 'open'].indexOf(po.status) < 0) throw new ErpError('BAD_STATUS', 'أمر الشراء ' + po.statusLabel);
    db.prepare("UPDATE purchase_orders SET status = 'closed', closed_at = ? WHERE id = ?").run(now(), po.id);
    outbox(db, 'purchase_orders', po.id, 'upsert', { id: po.id, status: 'closed' });
    audit(db, sess.uid, 'po.close', 'purchase_orders', po.id, { number: po.number, received: po.received_total });
    return getView(ctx, po.id);
  } },

  // استلام من أمر شراء: فاتورة شراء (المخزون والتكلفة وسداد المورد) وسطور الأمر تُحدَّث في معاملة واحدة
  'purchasing.poReceive': { need: 'purchasing.write', fn(ctx, a) {
    const po = getView(ctx, a.id);
    if (['open', 'sent', 'partial'].indexOf(po.status) < 0) throw new ErpError('BAD_STATUS', 'أمر الشراء ' + po.statusLabel);
    const byId = {}; for (const i of po.items) byId[i.id] = i;
    const inItems = Array.isArray(a.items) ? a.items : [];
    const items = [];
    for (const x of inItems) {
      const line = byId[String(x && x.po_item_id || '')];
      if (!line) throw new ErpError('NO_PO_ITEM', 'سطر أمر الشراء غير موجود');
      const qty = num(x.qty);
      if (!(qty > 0)) continue; // ما لم يُستلم يُترك كما هو
      const f = Number(line.qty) > 0 ? line.qty_base / line.qty : 1;
      if (qty * f > line.remaining_base + 1e-6) throw new ErpError('OVER_RECEIVE', 'المستلم من «' + line.name + '» يزيد على المتبقي في أمر الشراء (' + round2(line.remaining_base / f) + ' ' + (line.unit || '') + ')');
      items.push({ product_id: line.product_id, po_item_id: line.id, unit: line.unit || undefined, qty, cost: x.cost != null && x.cost !== '' ? num(x.cost) : line.cost,
        batch_no: x.batch_no, batch_id: x.batch_id, expiry: x.expiry });
    }
    const purchase = require('./purchasing')['purchasing.create'].fn(ctx, { branch_id: po.branch_id, supplier_id: po.supplier_id, po_id: po.id, items,
      date: a.date, discount: a.discount, tax: a.tax, paid: a.paid, pay_method: a.pay_method, note: a.note || ('استلام من أمر الشراء ' + po.number) });
    return { purchase, po: getView(ctx, po.id) };
  } }
};

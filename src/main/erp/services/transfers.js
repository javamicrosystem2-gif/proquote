'use strict';
// التحويلات بين الفروع: تُرحَّل حركتان (صادر ووارد) دفعة واحدة، والاستلام تأكيد — والإلغاء يعكس الحركات
const { ErpError, now, uid, outbox, audit, nextNumber } = require('../db');
const session = require('../session');
const { num, str, round2, qtyOf, branchMust, productMust, postMove, allocateFefo, checkAllocation, page } = require('./common');

function view(db, id) {
  const t = db.prepare('SELECT * FROM transfers WHERE id = ?').get(id);
  if (!t) throw new ErpError('NO_TRANSFER', 'التحويل غير موجود');
  t.items = db.prepare(`SELECT ti.*, p.name, p.sku, p.unit, bt.batch_no, bt.expiry_date FROM transfer_items ti LEFT JOIN products p ON p.id = ti.product_id LEFT JOIN batches bt ON bt.id = ti.batch_id WHERE ti.transfer_id = ? ORDER BY ti.rowid`).all(id);
  t.from_name = (db.prepare('SELECT name FROM branches WHERE id = ?').get(t.from_branch) || {}).name || null;
  t.to_name = (db.prepare('SELECT name FROM branches WHERE id = ?').get(t.to_branch) || {}).name || null;
  t.user_name = null;
  return t;
}

module.exports = {
  'transfers.list': { need: 'transfers.read', fn(ctx, a) {
    const { db } = ctx;
    const w = ['1 = 1'], args = [];
    // جلسة محدودة الفروع: تحويلات فروعها فقط (صادرة منها أو واردة إليها)
    const sc = session.branchScope(ctx.sess, a.branch_id, 't.from_branch');
    if (a.branch_id) { w.push('(t.from_branch = ? OR t.to_branch = ?)'); args.push(String(a.branch_id), String(a.branch_id)); }
    else if (sc.sql) { w.push('(' + sc.sql + ' OR ' + sc.sql.replace('t.from_branch', 't.to_branch') + ')'); args.push.apply(args, sc.args); args.push.apply(args, sc.args); }
    if (a.status) { w.push('t.status = ?'); args.push(String(a.status)); }
    const { limit, offset } = page(a, 50, 500);
    const where = 'WHERE ' + w.join(' AND ');
    const rows = db.prepare(`SELECT t.*, f.name AS from_name, g.name AS to_name FROM transfers t LEFT JOIN branches f ON f.id = t.from_branch LEFT JOIN branches g ON g.id = t.to_branch ${where}
      ORDER BY t.at DESC LIMIT ? OFFSET ?`).all(...args, limit, offset);
    return { rows, total: db.prepare('SELECT COUNT(*) AS c FROM transfers t ' + where).get(...args).c, limit };
  } },
  'transfers.get': { need: 'transfers.read', fn(ctx, a) { return view(ctx.db, String(a.id || '')); } },

  'transfers.create': { need: 'transfers.write', fn(ctx, a) {
    const { db, sess } = ctx;
    const from = branchMust(db, a.from_branch), to = branchMust(db, a.to_branch);
    if (from.id === to.id) throw new ErpError('SAME_BRANCH', 'الفرعان واحد');
    if (!session.inBranch(sess, from.id) || !session.inBranch(sess, to.id)) throw new ErpError('FORBIDDEN_BRANCH', 'لا تعمل على أحد الفرعين');
    const items = Array.isArray(a.items) ? a.items : [];
    if (!items.length || items.length > 300) throw new ErpError('BAD_ITEMS', 'أدخل من 1 إلى 300 صنف');
    const note = str(a.note, 500), at = now();
    return db.transaction(() => {
      const id = uid(), number = nextNumber(db, 'transfer', null, 'TR');
      db.prepare('INSERT INTO transfers(id,number,from_branch,to_branch,status,note,at,by) VALUES(?,?,?,?,?,?,?,?)').run(id, number, from.id, to.id, 'sent', note, at, sess.uid);
      const ins = db.prepare('INSERT INTO transfer_items(id,transfer_id,product_id,batch_id,qty) VALUES(?,?,?,?,?)');
      for (const it of items) {
        const product = productMust(db, it.product_id);
        const qty = num(it.qty);
        if (!(qty > 0)) throw new ErpError('BAD_QTY', 'كمية غير صالحة للصنف «' + product.name + '»');
        if (!product.track_stock) throw new ErpError('NO_TRACK', 'الصنف «' + product.name + '» لا يتتبع المخزون');
        const alloc = allocateFefo(db, from.id, product, qty, it.batch_id || null);
        const lack = checkAllocation(db, from.id, product, alloc);
        if (lack) throw new ErpError('NEGATIVE_STOCK', 'المخزون لا يكفي في «' + from.name + '» للصنف «' + product.name + '» (المطلوب ' + lack.need + ' والمتاح ' + lack.have + ')', { shortages: [{ product_id: product.id, name: product.name, need: lack.need, have: lack.have }] });
        for (const al of alloc) {
          ins.run(uid(), id, product.id, al.batch_id, al.qty);
          postMove(db, { branch_id: from.id, product_id: product.id, batch_id: al.batch_id, qty: -al.qty, cost: product.cost, reason: 'transfer_out', ref_type: 'transfer', ref_id: id, at, by: sess.uid });
          postMove(db, { branch_id: to.id, product_id: product.id, batch_id: al.batch_id, qty: al.qty, cost: product.cost, reason: 'transfer_in', ref_type: 'transfer', ref_id: id, at, by: sess.uid });
        }
      }
      outbox(db, 'transfers', id, 'insert', { id, number, from_branch: from.id, to_branch: to.id });
      audit(db, sess.uid, 'transfer.create', 'transfers', id, { number, from: from.id, to: to.id });
      return view(db, id);
    })();
  } },

  'transfers.receive': { need: 'transfers.write', fn(ctx, a) {
    const { db, sess } = ctx;
    const t = db.prepare('SELECT * FROM transfers WHERE id = ?').get(String(a.id || ''));
    if (!t) throw new ErpError('NO_TRANSFER', 'التحويل غير موجود');
    if (t.status !== 'sent') throw new ErpError('BAD_STATUS', 'التحويل ليس بحالة مرسل');
    if (!session.inBranch(sess, t.to_branch)) throw new ErpError('FORBIDDEN_BRANCH', 'لا تعمل على هذا الفرع');
    const at = now();
    db.prepare("UPDATE transfers SET status = 'received', received_at = ?, received_by = ? WHERE id = ?").run(at, sess.uid, t.id);
    outbox(db, 'transfers', t.id, 'update', { id: t.id, status: 'received' });
    audit(db, sess.uid, 'transfer.receive', 'transfers', t.id, { number: t.number });
    return view(db, t.id);
  } },

  // إلغاء تحويل لم يُستلم بعد: يعكس الحركتين
  'transfers.cancel': { need: 'transfers.write', fn(ctx, a) {
    const { db, sess } = ctx;
    const t = db.prepare('SELECT * FROM transfers WHERE id = ?').get(String(a.id || ''));
    if (!t) throw new ErpError('NO_TRANSFER', 'التحويل غير موجود');
    if (t.status !== 'sent') throw new ErpError('BAD_STATUS', 'لا يُلغى إلا تحويل لم يُستلم بعد');
    if (!session.inBranch(sess, t.from_branch)) throw new ErpError('FORBIDDEN_BRANCH', 'لا تعمل على هذا الفرع');
    const reason = str(a.reason, 300), at = now();
    db.transaction(() => {
      for (const m of db.prepare("SELECT * FROM stock_moves WHERE ref_type = 'transfer' AND ref_id = ?").all(t.id)) {
        postMove(db, { branch_id: m.branch_id, product_id: m.product_id, batch_id: m.batch_id, qty: -m.qty, cost: m.cost, reason: 'transfer_void', ref_type: 'transfer', ref_id: t.id, note: reason, at, by: sess.uid });
      }
      db.prepare("UPDATE transfers SET status = 'cancelled', note = COALESCE(note,'') || ? WHERE id = ?").run(' — إلغاء: ' + reason, t.id);
      outbox(db, 'transfers', t.id, 'void', { id: t.id, reason });
      audit(db, sess.uid, 'transfer.cancel', 'transfers', t.id, { number: t.number, reason });
    })();
    return view(db, t.id);
  } }
};

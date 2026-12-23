'use strict';
// ============================================================
// الهالك — ما تلف أو انتهت صلاحيته أو خُطئ في تحضيره أو أُلغي بعد تحضيره:
// يُسجل بسببه وملاحظته، حركة مخزون سالبة بقيمتها بالتكلفة، وسجل مستقل
// يُقرأ في تقرير الهالك وفي تقرير الاستهلاك (فيُفسَّر الفرق بين فعلي ونظري).
// ============================================================
const { ErpError, now, uid, outbox, audit, nextNumber, nextSeq, deviceId } = require('../db');
const session = require('../session');
const { num, str, round2, branchMust, productMust, postMove, findOrCreateBatch, page, dayRange } = require('./common');

const REASONS = { spoilage: 'تلف', expired: 'انتهاء صلاحية', mistake: 'خطأ تحضير', over_stock: 'فائض غير مستهلك', order_cancel: 'إلغاء بعد بدء التحضير', other: 'أخرى' };
const MAX_LINES = 500;

// يسجل سجل هالك بحركاته داخل معاملة واحدة — تُستدعى من شاشة الهالك ومن إلغاء طلب بعد تحضيره
// items: [{ product_id, qty (موجبة), cost?, batch_id?, batch_no?, expiry? }]
function post(ctx, o) {
  const { db, sess } = ctx;
  const branch = branchMust(db, o.branch_id);
  if (!session.inBranch(sess, branch.id)) throw new ErpError('FORBIDDEN_BRANCH', 'لا تعمل على هذا الفرع');
  const reason = String(o.reason || '');
  if (!REASONS[reason]) throw new ErpError('BAD_REASON', 'اختر سبب الهالك');
  const items = Array.isArray(o.items) ? o.items.filter(x => x && num(x.qty) > 0) : [];
  if (!items.length || items.length > MAX_LINES) throw new ErpError('BAD_ITEMS', 'أدخل من صنف إلى ' + MAX_LINES + ' صنف');
  const note = str(o.note, 300);
  const at = o.at || now();
  return db.transaction(() => {
    const id = uid(), number = nextNumber(db, 'waste', branch.id, 'W');
    const lines = [];
    for (const it of items) {
      const product = productMust(db, it.product_id);
      if (!product.track_stock) throw new ErpError('NO_TRACK', 'الصنف «' + product.name + '» لا يتتبع المخزون');
      const qty = Math.abs(num(it.qty));
      let batchId = it.batch_id ? String(it.batch_id) : null;
      if (product.use_batches && !batchId && it.batch_no) batchId = findOrCreateBatch(db, product.id, it.batch_no, it.expiry, sess.uid);
      if (batchId && !db.prepare('SELECT id FROM batches WHERE id = ? AND product_id = ?').get(batchId, product.id)) throw new ErpError('NO_BATCH', 'التشغيلة لا تتبع هذا الصنف');
      const cost = it.cost != null && Number.isFinite(Number(it.cost)) ? Math.max(0, Number(it.cost)) : product.cost;
      lines.push({ product, qty, batchId, cost, value: round2(qty * cost) });
    }
    const costTotal = round2(lines.reduce((s, l) => s + l.value, 0));
    // السجل أولاً ثم أسطره (قيود المراجع مفعلة)
    db.prepare('INSERT INTO wastes(id,number,seq,device_id,branch_id,reason,note,cost_total,at,by) VALUES(?,?,?,?,?,?,?,?,?,?)')
      .run(id, number, nextSeq(db), deviceId(db), branch.id, reason, note || null, costTotal, at, sess.uid);
    for (const l of lines) {
      postMove(db, { branch_id: branch.id, product_id: l.product.id, batch_id: l.batchId, qty: -l.qty, cost: l.cost, reason: 'waste', ref_type: 'waste', ref_id: id, note: [REASONS[reason], note].filter(Boolean).join(' — '), at, by: sess.uid });
      db.prepare('INSERT INTO waste_lines(id,waste_id,product_id,qty,cost,batch_id) VALUES(?,?,?,?,?,?)').run(uid(), id, l.product.id, l.qty, l.cost, l.batchId);
    }
    outbox(db, 'wastes', id, 'insert', { id, number, branch_id: branch.id, reason, cost_total: costTotal });
    audit(db, sess.uid, 'waste.create', 'wastes', id, { number, reason, lines: lines.length, cost_total: costTotal, from: o.ref_type || 'screen' });
    return { id, number, cost_total: costTotal, lines: lines.length };
  })();
}

module.exports = {
  REASONS, post,

  'wastes.create': { need: 'wastes.write', fn(ctx, a) { return post(ctx, a); } },

  'wastes.list': { need: 'wastes.read', fn(ctx, a) {
    const { db, sess } = ctx;
    const w = ['1 = 1'], args = [];
    const sc = session.branchScope(sess, a.branch_id, 'w.branch_id');
    if (sc.sql) { w.push(sc.sql); args.push.apply(args, sc.args); }
    if (a.reason) { w.push('w.reason = ?'); args.push(String(a.reason)); }
    if (a.from || a.to) { const r = dayRange(a.from, a.to); w.push('w.at >= ?'); args.push(r.a); w.push('w.at <= ?'); args.push(r.b); }
    const { limit, offset } = page(a, 100, 2000);
    const where = 'WHERE ' + w.join(' AND ');
    const rows = db.prepare(`SELECT w.*, b.name AS branch_name, (SELECT COUNT(*) FROM waste_lines l WHERE l.waste_id = w.id) AS n,
        (SELECT COALESCE(SUM(l.qty),0) FROM waste_lines l WHERE l.waste_id = w.id) AS qty
      FROM wastes w LEFT JOIN branches b ON b.id = w.branch_id ${where} ORDER BY w.at DESC LIMIT ? OFFSET ?`).all(...args, limit, offset);
    const total = db.prepare('SELECT COUNT(*) AS c, COALESCE(SUM(cost_total),0) AS v FROM wastes w ' + where).get(...args);
    const users = {}; for (const u of session.hostUsers()) users[u.id] = u.name || u.username || u.id;
    return { rows: rows.map(r => Object.assign(r, { reasonLabel: REASONS[r.reason] || r.reason, by_name: users[r.by] || r.by || '—' })), total: total.c, costTotal: round2(total.v), limit, reasons: REASONS };
  } },

  'wastes.get': { need: 'wastes.read', fn(ctx, a) {
    const { db } = ctx;
    const w = db.prepare('SELECT * FROM wastes WHERE id = ?').get(String(a.id || ''));
    if (!w) throw new ErpError('NO_WASTE', 'سجل الهالك غير موجود');
    if (!session.inBranch(ctx.sess, w.branch_id)) throw new ErpError('FORBIDDEN_BRANCH', 'لا تعمل على هذا الفرع');
    const rows = db.prepare('SELECT l.*, p.name, p.sku, p.unit FROM waste_lines l JOIN products p ON p.id = l.product_id WHERE l.waste_id = ? ORDER BY l.rowid').all(w.id)
      .map(l => Object.assign(l, { value: round2(l.qty * l.cost) }));
    const b = db.prepare('SELECT name FROM branches WHERE id = ?').get(w.branch_id);
    return Object.assign(w, { reasonLabel: REASONS[w.reason] || w.reason, branch_name: b ? b.name : null, items: rows });
  } }
};

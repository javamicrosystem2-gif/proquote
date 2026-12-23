'use strict';
// الورديات: رصيد افتتاحي، إيداع وصرف نقدية بتسبيب، تقرير X في أي وقت، وإغلاق بتقرير Z وفرق العد.
// النقد المتوقع = الافتتاحي + مبيعات الفترة النقدية − مرتجعاتها النقدية + الإيداعات − الصروف.
const { ErpError, now, uid, outbox, audit, nextNumber, nextSeq, deviceId } = require('../db');
const session = require('../session');
const { num, str, round2, bool, branchMust, page } = require('./common');

function summary(db, shift) {
  const rows = db.prepare(`SELECT s.type, p.method, COUNT(DISTINCT s.id) AS n, COALESCE(SUM(p.amount),0) AS amount
    FROM sale_payments p JOIN sales s ON s.id = p.sale_id WHERE s.status = 'paid' AND s.shift_id = ? GROUP BY s.type, p.method`).all(shift.id);
  const byMethod = {}; let sales = 0, returns = 0, count = 0;
  for (const r of rows) {
    byMethod[r.method] = round2((byMethod[r.method] || 0) + r.amount);
    if (r.type === 'sale') { sales += r.amount; count += r.n; } else returns += r.amount;
  }
  const t = db.prepare("SELECT COALESCE(SUM(tax),0) AS tax, COALESCE(SUM(discount),0) AS discount FROM sales WHERE status = 'paid' AND shift_id = ? AND type = 'sale'").get(shift.id);
  // ربح الوردية: بيعه يزيد ومرتجعه ينقص (أسطر المرتجع موجبة الكمية والقيمة كما سُجلت)
  const g = db.prepare(`SELECT COALESCE(SUM(CASE WHEN s.type = 'return' THEN -(si.line_total - si.qty_base * si.cost) ELSE (si.line_total - si.qty_base * si.cost) END),0) AS profit FROM sale_items si JOIN sales s ON s.id = si.sale_id
    WHERE s.status = 'paid' AND s.shift_id = ?`).get(shift.id);
  const ins = db.prepare("SELECT COALESCE(SUM(amount),0) AS v FROM cash_moves WHERE shift_id = ? AND type = 'in'").get(shift.id).v;
  const outs = db.prepare("SELECT COALESCE(SUM(amount),0) AS v FROM cash_moves WHERE shift_id = ? AND type = 'out'").get(shift.id).v;
  const cashSales = byMethod.cash || 0;
  return {
    byMethod, sales: round2(sales), returns: round2(returns), net: round2(sales + returns), count,
    tax: round2(t.tax), discount: round2(t.discount), profit: round2(g.profit),
    cashIn: round2(ins), cashOut: round2(outs), cashSales: round2(cashSales),
    expectedCash: round2(shift.opening_float + cashSales + ins - outs),
    countedCash: shift.counted_cash == null ? null : round2(shift.counted_cash),
    diff: shift.counted_cash == null ? null : round2(shift.counted_cash - (shift.opening_float + cashSales + ins - outs))
  };
}

function view(db, s) {
  const byUser = db.prepare("SELECT s.by AS id, COUNT(*) AS n, COALESCE(SUM(s.total),0) AS total FROM sales s WHERE s.status = 'paid' AND s.shift_id = ? AND s.type = 'sale' GROUP BY s.by").all(s.id);
  return Object.assign({}, s, {
    summary: summary(db, s), branch_name: (db.prepare('SELECT name FROM branches WHERE id = ?').get(s.branch_id) || {}).name || null,
    user_name: (session.hostUsers().find(u => u.id === s.user_id) || {}).name || null,
    byUser: byUser.map(u => Object.assign(u, { total: round2(u.total), name: (session.hostUsers().find(x => x.id === u.id) || {}).name || null })),
    cashMoves: db.prepare('SELECT * FROM cash_moves WHERE shift_id = ? ORDER BY at DESC').all(s.id)
  });
}

function openShift(db, branchId, dev) { return db.prepare("SELECT * FROM shifts WHERE branch_id = ? AND device_id = ? AND status = 'open' ORDER BY opened_at DESC").get(branchId, dev) || null; }

module.exports = {
  'shifts.current': { need: 'shifts.read', fn(ctx, a) {
    const { db, sess } = ctx;
    const branch = branchMust(db, a.branch_id);
    const s = openShift(db, branch.id, deviceId(db));
    if (!s) return { open: false, branch, last: null };
    // وردية غيري المفتوحة على هذا الجهاز: تُرى ولا تُدار
    const mine = !s.user_id || s.user_id === sess.uid || session.isChief(sess.role);
    return { open: true, mine, shift: view(db, s), branch };
  } },
  'shifts.list': { need: 'shifts.read', fn(ctx, a) {
    const { db, sess } = ctx;
    const { limit, offset } = page(a, 50, 500);
    const sc = session.branchScope(sess, a.branch_id, 'sh.branch_id'); // جلسة محدودة الفروع: ورديات فروعها فقط
    const w = [], args = sc.args.slice();
    if (sc.sql) w.push(sc.sql);
    const where = w.length ? 'WHERE ' + w.join(' AND ') : '';
    const rows = db.prepare(`SELECT sh.*, b.name AS branch_name FROM shifts sh LEFT JOIN branches b ON b.id = sh.branch_id ${where} ORDER BY sh.opened_at DESC LIMIT ? OFFSET ?`).all(...args, limit, offset);
    return { rows: rows.map(s => Object.assign(s, { summary: summary(db, s), user_name: (session.hostUsers().find(u => u.id === s.user_id) || {}).name || null })), total: db.prepare('SELECT COUNT(*) AS c FROM shifts sh ' + where).get(...args).c, limit };
  } },
  'shifts.get': { need: 'shifts.read', fn(ctx, a) {
    const s = ctx.db.prepare('SELECT * FROM shifts WHERE id = ?').get(String(a.id || ''));
    if (!s) throw new ErpError('NO_SHIFT', 'الوردية غير موجودة');
    return view(ctx.db, s);
  } },

  'shifts.open': { need: 'shifts.own', fn(ctx, a) {
    const { db, sess } = ctx;
    const branch = branchMust(db, a.branch_id);
    if (!session.inBranch(sess, branch.id)) throw new ErpError('FORBIDDEN_BRANCH', 'لا تعمل على هذا الفرع');
    const dev = deviceId(db);
    const cur = openShift(db, branch.id, dev);
    if (cur) throw new ErpError('SHIFT_OPEN', 'يوجد وردية مفتوحة على هذا الجهاز في الفرع — أغلقها أولاً', { id: cur.id });
    const id = uid(), at = now();
    db.prepare('INSERT INTO shifts(id,number,branch_id,device_id,user_id,opening_float,opened_at,status,note) VALUES(?,?,?,?,?,?,?,?,?)')
      .run(id, nextNumber(db, 'shift', branch.id, 'SH'), branch.id, dev, sess.uid, Math.max(0, round2(num(a.opening_float))), at, 'open', str(a.note, 300));
    outbox(db, 'shifts', id, 'insert', { id, branch_id: branch.id, at });
    audit(db, sess.uid, 'shift.open', 'shifts', id, { branch: branch.id });
    return view(db, db.prepare('SELECT * FROM shifts WHERE id = ?').get(id));
  } },

  // تقرير X: قراءة حالة الوردية المفتوحة بلا إغلاق
  'shifts.xReport': { need: 'shifts.read', fn(ctx, a) {
    const s = ctx.db.prepare('SELECT * FROM shifts WHERE id = ?').get(String(a.id || ''));
    if (!s) throw new ErpError('NO_SHIFT', 'الوردية غير موجودة');
    return view(ctx.db, s);
  } },

  // إيداع أو صرف نقدية من درج الوردية (تسبيب إلزامي)
  'shifts.cashMove': { need: 'shifts.own', fn(ctx, a) {
    const { db, sess } = ctx;
    const s = db.prepare("SELECT * FROM shifts WHERE id = ? AND status = 'open'").get(String(a.id || a.shift_id || ''));
    if (!s) throw new ErpError('NO_SHIFT', 'لا توجد وردية مفتوحة بهذا الرقم');
    if (s.user_id && s.user_id !== sess.uid && !session.isChief(sess.role)) throw new ErpError('FORBIDDEN', 'هذه وردية مستخدم آخر');
    const type = a.type === 'out' ? 'out' : (a.type === 'in' ? 'in' : null);
    if (!type) throw new ErpError('BAD_TYPE', 'حدد إيداعاً أو صرفاً');
    const amount = round2(Math.abs(num(a.amount)));
    if (!(amount > 0)) throw new ErpError('BAD_AMOUNT', 'المبلغ يجب أن يكون أكبر من صفر');
    const reason = str(a.reason, 300);
    if (!reason) throw new ErpError('REASON_REQUIRED', 'اكتب السبب');
    const id = uid(), at = now();
    db.prepare('INSERT INTO cash_moves(id,seq,device_id,shift_id,branch_id,type,amount,reason,at,by) VALUES(?,?,?,?,?,?,?,?,?,?)')
      .run(id, nextSeq(db), deviceId(db), s.id, s.branch_id, type, amount, reason, at, sess.uid);
    outbox(db, 'cash_moves', id, 'insert', { id, shift_id: s.id, type, amount, at });
    audit(db, sess.uid, 'shift.cashMove', 'cash_moves', id, { type, amount, reason });
    return view(db, db.prepare('SELECT * FROM shifts WHERE id = ?').get(s.id));
  } },

  // إغلاق الوردية: العد الفعلي للنقدية يُثبت ويُحسب الفرق عن المتوقع
  'shifts.close': { need: 'shifts.own', fn(ctx, a) {
    const { db, sess } = ctx;
    const s = ctx.db.prepare("SELECT * FROM shifts WHERE id = ? AND status = 'open'").get(String(a.id || ''));
    if (!s) throw new ErpError('NO_SHIFT', 'لا توجد وردية مفتوحة بهذا الرقم');
    if (!session.inBranch(sess, s.branch_id)) throw new ErpError('FORBIDDEN_BRANCH', 'لا تعمل على هذا الفرع');
    if (s.user_id && s.user_id !== sess.uid && !session.isChief(sess.role)) throw new ErpError('FORBIDDEN', 'هذه وردية مستخدم آخر');
    if (a.counted_cash == null || a.counted_cash === '') throw new ErpError('COUNT_REQUIRED', 'أدخل النقدية المعدودة');
    const counted = Math.max(0, round2(num(a.counted_cash)));
    const at = now();
    const expected = summary(db, s).expectedCash;
    db.prepare("UPDATE shifts SET status = 'closed', closed_at = ?, counted_cash = ?, expected_cash = ?, close_note = ? WHERE id = ?")
      .run(at, counted, expected, str(a.note, 300), s.id);
    outbox(db, 'shifts', s.id, 'update', { id: s.id, status: 'closed', counted, expected });
    audit(db, sess.uid, 'shift.close', 'shifts', s.id, { counted, expected });
    return view(db, db.prepare('SELECT * FROM shifts WHERE id = ?').get(s.id));
  } }
};

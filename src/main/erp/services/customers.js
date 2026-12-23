'use strict';
// العملاء: بياناتهم بحقول ديناميكية من مهنة الفرع، ورصيد الآجل وكشف الحساب والسداد — الرصيد = مديون − دائن
const { ErpError, now, uid, outbox, audit, nextSeq, deviceId } = require('../db');
const registry = require('../registry');
const { num, str, parse, round2, bool, page, like, localDateStr } = require('./common');

function balanceOf(db, id) {
  const r = db.prepare('SELECT COALESCE(SUM(debit),0) AS d, COALESCE(SUM(credit),0) AS c FROM customer_ledger WHERE customer_id = ?').get(id);
  return round2(r.d - r.c);
}
function rowView(db, c) { return Object.assign({}, c, { attrs: parse(c.attrs, null), active: !!c.active, balance: balanceOf(db, c.id) }); }

function post(db, sess, e) {
  const id = uid(), at = e.at || now();
  db.prepare('INSERT INTO customer_ledger(id,seq,device_id,customer_id,branch_id,kind,ref_type,ref_id,debit,credit,note,at,by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(id, nextSeq(db), deviceId(db), e.customer_id, e.branch_id || null, e.kind, e.ref_type || null, e.ref_id || null, round2(e.debit || 0), round2(e.credit || 0), e.note || null, at, sess ? sess.uid : null);
  outbox(db, 'customer_ledger', id, 'insert', { id, customer_id: e.customer_id, debit: round2(e.debit || 0), credit: round2(e.credit || 0), at });
  return id;
}

module.exports = {
  'customers.list': { need: 'customers.read', fn(ctx, a) {
    const { db } = ctx;
    const { limit, offset } = page(a, 50, 1000);
    const w = ['c.deleted_at IS NULL'], args = [];
    if (a.business_type) { w.push('c.business_type = ?'); args.push(String(a.business_type)); } // عملاء القسم المفتوح
    if (a.q) { const l = like(a.q); w.push("(c.name LIKE ? ESCAPE '\\' OR c.phone LIKE ? ESCAPE '\\' OR c.code LIKE ? ESCAPE '\\' OR c.tax_number LIKE ? ESCAPE '\\')"); args.push(l, l, l, l); }
    const where = 'WHERE ' + w.join(' AND ');
    const rows = db.prepare(`SELECT c.*, COALESCE((SELECT SUM(debit) - SUM(credit) FROM customer_ledger WHERE customer_id = c.id),0) AS balance FROM customers c ${where}
      ORDER BY ${a.sort === 'balance' ? 'balance DESC, c.name' : 'c.name COLLATE NOCASE'} LIMIT ? OFFSET ?`).all(...args, limit, offset)
      .map(c => Object.assign(c, { attrs: parse(c.attrs, null), active: !!c.active, balance: round2(c.balance) }));
    const total = db.prepare('SELECT COUNT(*) AS c FROM customers c ' + where).get(...args).c;
    const t = db.prepare('SELECT COALESCE(SUM(debit) - SUM(credit),0) AS v FROM customer_ledger').get().v;
    return { rows, total, limit, totalReceivable: round2(t) };
  } },
  'customers.get': { need: 'customers.read', fn(ctx, a) {
    const c = ctx.db.prepare('SELECT * FROM customers WHERE id = ? AND deleted_at IS NULL').get(String(a.id || ''));
    if (!c) throw new ErpError('NO_CUSTOMER', 'العميل غير موجود');
    return rowView(ctx.db, c);
  } },
  'customers.lookup': { need: 'customers.read', fn(ctx, a) {
    const q = str(a.q, 60);
    if (!q) return [];
    return ctx.db.prepare("SELECT id, name, phone, balance FROM (SELECT c.*, COALESCE((SELECT SUM(debit) - SUM(credit) FROM customer_ledger WHERE customer_id = c.id),0) AS balance FROM customers c WHERE c.deleted_at IS NULL) WHERE name LIKE ? ESCAPE '\\' OR phone LIKE ? ESCAPE '\\' ORDER BY name LIMIT 15")
      .all(like(q), like(q)).map(c => Object.assign(c, { balance: round2(c.balance) }));
  } },

  'customers.save': { need: 'customers.write', fn(ctx, a) {
    const { db, sess } = ctx;
    const name = str(a.name, 160);
    if (!name) throw new ErpError('NAME_REQUIRED', 'اسم العميل إلزامي');
    const id = a.id ? String(a.id) : null;
    if (id && !db.prepare('SELECT id FROM customers WHERE id = ? AND deleted_at IS NULL').get(id)) throw new ErpError('NO_CUSTOMER', 'العميل غير موجود');
    // العميل من القسم المفتوح: حقوله الإضافية تُتحقق منها الخلفية بحسب مهنته
    const bt = require('../professions').mustBeEnabled(db, a.business_type);
    const chk = a.attrs ? registry.validateAttrs(bt, 'customer', a.attrs) : { ok: true, attrs: {} };
    if (!chk.ok) throw new ErpError('BAD_ATTRS', chk.error);
    let code = str(a.code, 40), rid = id;
    if (id) {
      const old = db.prepare('SELECT code, at, by FROM customers WHERE id = ?').get(id);
      if (!code) code = old.code;
      db.prepare('UPDATE customers SET code=?,name=?,phone=?,email=?,address=?,tax_number=?,attrs=?,note=?,active=?,business_type=?,updated_at=? WHERE id=?')
        .run(code, name, str(a.phone, 60), str(a.email, 120), str(a.address, 300), str(a.tax_number, 40), JSON.stringify(chk.attrs), str(a.note, 500), a.active == null ? 1 : (bool(a.active) ? 1 : 0), bt, now(), id);
    } else {
      if (!code) {
        const n = (db.prepare("SELECT COALESCE(MAX(CAST(substr(code, 2) AS INTEGER)),0) AS m FROM customers WHERE code LIKE 'C%' AND substr(code, 2) GLOB '[0-9]*'").get().m || 0) + 1;
        code = 'C' + String(n).padStart(5, '0');
      }
      rid = uid();
      db.prepare('INSERT INTO customers(id,code,name,phone,email,address,tax_number,attrs,note,active,business_type,at,by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(rid, code, name, str(a.phone, 60), str(a.email, 120), str(a.address, 300), str(a.tax_number, 40), JSON.stringify(chk.attrs), str(a.note, 500), a.active == null ? 1 : (bool(a.active) ? 1 : 0), bt, now(), sess.uid);
    }
    outbox(db, 'customers', rid, 'upsert', { id: rid, name });
    audit(db, sess.uid, id ? 'customer.update' : 'customer.create', 'customers', rid, name);
    return rowView(db, db.prepare('SELECT * FROM customers WHERE id = ?').get(rid));
  } },
  // إنشاء سريع من الكاشير (الاسم فقط) — يملكه الكاشير دون صلاحية إدارة العملاء — داخل القسم المفتوح
  'customers.quick': { need: 'customers.create', fn(ctx, a) {
    const { db, sess } = ctx;
    const name = str(a.name, 160);
    if (!name) throw new ErpError('NAME_REQUIRED', 'اسم العميل إلزامي');
    const bt = a.business_type ? String(a.business_type) : null;
    const ex = db.prepare('SELECT * FROM customers WHERE name = ? COLLATE NOCASE AND deleted_at IS NULL AND business_type IS ?').get(name, bt);
    if (ex) return rowView(db, ex);
    const id = uid();
    const n = (db.prepare("SELECT COALESCE(MAX(CAST(substr(code, 2) AS INTEGER)),0) AS m FROM customers WHERE code LIKE 'C%' AND substr(code, 2) GLOB '[0-9]*'").get().m || 0) + 1;
    db.prepare('INSERT INTO customers(id,code,name,phone,business_type,at,by) VALUES(?,?,?,?,?,?,?)').run(id, 'C' + String(n).padStart(5, '0'), name, str(a.phone, 60), bt, now(), sess.uid);
    outbox(db, 'customers', id, 'insert', { id, name });
    return rowView(db, db.prepare('SELECT * FROM customers WHERE id = ?').get(id));
  } },
  'customers.remove': { need: 'customers.write', fn(ctx, a) {
    const { db, sess } = ctx;
    const c = db.prepare('SELECT * FROM customers WHERE id = ? AND deleted_at IS NULL').get(String(a.id || ''));
    if (!c) throw new ErpError('NO_CUSTOMER', 'العميل غير موجود');
    if (Math.abs(balanceOf(db, c.id)) > 0.004) throw new ErpError('HAS_BALANCE', 'للعميل رصيد ' + balanceOf(db, c.id) + ' — بسّده أولاً');
    db.prepare('UPDATE customers SET deleted_at = ?, active = 0 WHERE id = ?').run(now(), c.id);
    outbox(db, 'customers', c.id, 'delete', { id: c.id });
    audit(db, sess.uid, 'customer.delete', 'customers', c.id, c.name);
    return { ok: true };
  } },

  'customers.ledger': { need: 'customers.read', fn(ctx, a) {
    const { db } = ctx;
    const cid = String(a.customer_id || '');
    const c = db.prepare('SELECT * FROM customers WHERE id = ?').get(cid);
    if (!c) throw new ErpError('NO_CUSTOMER', 'العميل غير موجود');
    const w = ['l.customer_id = ?'], args = [cid];
    let run = 0; // رصيد ما قبل الفترة المختارة
    if (a.from) {
      w.push('l.at >= ?'); args.push(Number(a.from));
      const o = db.prepare('SELECT COALESCE(SUM(debit),0) AS d, COALESCE(SUM(credit),0) AS c FROM customer_ledger WHERE customer_id = ? AND at < ?').get(cid, Number(a.from));
      run = o.d - o.c;
    }
    if (a.to) { w.push('l.at <= ?'); args.push(Number(a.to)); }
    const rows = db.prepare('SELECT l.* FROM customer_ledger l WHERE ' + w.join(' AND ') + ' ORDER BY l.at, l.seq').all(...args);
    const openBalance = round2(run);
    const out = rows.map(r => { run += r.debit - r.credit; return Object.assign(r, { debit: round2(r.debit), credit: round2(r.credit), run: round2(run) }); });
    const all = db.prepare('SELECT COALESCE(SUM(debit),0) AS d, COALESCE(SUM(credit),0) AS c FROM customer_ledger WHERE customer_id = ?').get(cid);
    return { customer: { id: c.id, name: c.name, phone: c.phone }, rows: out, openBalance, balance: round2(all.d - all.c), totalDebit: round2(all.d), totalCredit: round2(all.c) };
  } },

  // سداد من العميل يخصم من رصيده
  'customers.pay': { need: 'customers.write', fn(ctx, a) {
    const { db, sess } = ctx;
    const cid = String(a.customer_id || '');
    const c = db.prepare('SELECT * FROM customers WHERE id = ? AND deleted_at IS NULL').get(cid);
    if (!c) throw new ErpError('NO_CUSTOMER', 'العميل غير موجود');
    const amount = round2(num(a.amount));
    if (!(amount > 0)) throw new ErpError('BAD_AMOUNT', 'المبلغ يجب أن يكون أكبر من صفر');
    const balance = balanceOf(db, cid);
    if (amount - balance > 0.5) throw new ErpError('OVERPAY', 'السداد (' + amount + ') أكبر من الرصيد (' + balance + ')');
    post(db, sess, { customer_id: cid, branch_id: a.branch_id ? String(a.branch_id) : null, kind: 'payment', credit: amount, note: str(a.note, 300) || ('سداد ' + (a.method === 'cash' ? 'نقدي' : a.method === 'card' ? 'بطاقة' : a.method === 'wallet' ? 'محفظة' : '')) });
    audit(db, sess.uid, 'customer.payment', 'customers', cid, { amount });
    return { ok: true, balance: balanceOf(db, cid) };
  } },
  // قيد يدوي: رصيد افتتاحي مديون أو دائن، أو تسوية
  'customers.entry': { need: 'customers.write', fn(ctx, a) {
    const { db, sess } = ctx;
    const cid = String(a.customer_id || '');
    if (!db.prepare('SELECT id FROM customers WHERE id = ? AND deleted_at IS NULL').get(cid)) throw new ErpError('NO_CUSTOMER', 'العميل غير موجود');
    const amount = round2(num(a.amount));
    if (!(amount > 0)) throw new ErpError('BAD_AMOUNT', 'المبلغ يجب أن يكون أكبر من صفر');
    const debit = a.type !== 'credit';
    post(db, sess, { customer_id: cid, branch_id: a.branch_id ? String(a.branch_id) : null, kind: a.kind === 'opening' ? 'opening' : 'manual', debit: debit ? amount : 0, credit: debit ? 0 : amount, note: str(a.note, 300) || (debit ? 'قيد مديون' : 'قيد دائن') });
    audit(db, sess.uid, 'customer.entry', 'customers', cid, { amount, debit });
    return { ok: true, balance: balanceOf(db, cid) };
  } },

  // استيراد عملاء «قائمة الأسعار» الحالية (قراءة فقط من المفاتيح العامة)
  'customers.importLegacy': { need: 'customers.write', fn(ctx) {
    const { db, sess } = ctx;
    let list = [];
    try { list = JSON.parse(require('../../db').getItem('pq5_c') || '[]'); if (!Array.isArray(list)) list = []; } catch (_) { list = []; }
    let imported = 0, skipped = 0;
    db.transaction(() => {
      for (const it of list) {
        const name = str(it && it.name, 160);
        if (!name) { skipped++; continue; }
        if (db.prepare('SELECT id FROM customers WHERE name = ? COLLATE NOCASE AND deleted_at IS NULL').get(name)) { skipped++; continue; }
        db.prepare('INSERT INTO customers(id,code,name,phone,email,address,tax_number,note,at,by) VALUES(?,?,?,?,?,?,?,?,?,?)')
          .run(uid(), str(it.code, 40) || null, name, str(it.phone, 60), str(it.email, 120), str(it.address, 300), str(it.taxNumber || it.tax_number, 40), str(it.notes || it.note, 500), now(), sess.uid);
        imported++;
      }
    })();
    audit(db, sess.uid, 'customer.importLegacy', 'customers', null, { imported, skipped });
    return { imported, skipped, total: list.length };
  } }
};

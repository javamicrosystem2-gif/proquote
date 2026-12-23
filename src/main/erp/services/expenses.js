'use strict';
// المصروفات: أصنافها وحركاتها مع صورة الإيصال (تُخزن داخل القاعدة) — لكل فرع ولكل يوم
const { ErpError, now, uid, outbox, audit } = require('../db');
const session = require('../session');
const { num, str, round2, bool, page, like, localDateStr } = require('./common');

const MAX_IMAGE = 600 * 1024;
const date = (a) => /^\d{4}-\d{2}-\d{2}$/.test(String(a && a.date || '')) ? String(a.date).slice(0, 10) : localDateStr(new Date());

module.exports = {
  'expenses.categories': { need: 'expenses.read', fn(ctx) {
    return ctx.db.prepare(`SELECT c.*, (SELECT COUNT(*) FROM expenses e WHERE e.category_id = c.id AND e.deleted_at IS NULL) AS n FROM expense_categories c ORDER BY c.name COLLATE NOCASE`).all();
  } },
  'expenses.categorySave': { need: 'expenses.write', fn(ctx, a) {
    const { db, sess } = ctx;
    const name = str(a.name, 120);
    if (!name) throw new ErpError('NAME_REQUIRED', 'اسم بند المصروف إلزامي');
    if (db.prepare('SELECT id FROM expense_categories WHERE name = ? COLLATE NOCASE AND id <> ?').get(name, a.id ? String(a.id) : '')) throw new ErpError('DUP_NAME', 'يوجد بند بهذا الاسم');
    if (a.id) {
      if (!db.prepare('SELECT id FROM expense_categories WHERE id = ?').get(String(a.id))) throw new ErpError('NO_CATEGORY', 'البند غير موجود');
      db.prepare('UPDATE expense_categories SET name = ? WHERE id = ?').run(name, String(a.id));
      return db.prepare('SELECT * FROM expense_categories WHERE id = ?').get(String(a.id));
    }
    const id = uid();
    db.prepare('INSERT INTO expense_categories(id,name,at,by) VALUES(?,?,?,?)').run(id, name, now(), sess.uid);
    return db.prepare('SELECT * FROM expense_categories WHERE id = ?').get(id);
  } },
  'expenses.categoryRemove': { need: 'expenses.write', fn(ctx, a) {
    const { db } = ctx;
    const id = String(a.id || '');
    if (db.prepare('SELECT COUNT(*) AS c FROM expenses WHERE category_id = ?').get(id).c) throw new ErpError('IN_USE', 'لهذا البند مصروفات مسجلة');
    if (!db.prepare('SELECT id FROM expense_categories WHERE id = ?').get(id)) throw new ErpError('NO_CATEGORY', 'البند غير موجود');
    db.prepare('DELETE FROM expense_categories WHERE id = ?').run(id);
    return { ok: true };
  } },

  'expenses.list': { need: 'expenses.read', fn(ctx, a) {
    const { db, sess } = ctx;
    const sc = session.branchScope(sess, a.branch_id, 'e.branch_id'); // جلسة محدودة الفروع: مصروفات فروعها فقط
    const w = ['e.deleted_at IS NULL'], args = sc.args.slice();
    if (sc.sql) w.push(sc.sql);
    if (a.category_id) { w.push('e.category_id = ?'); args.push(String(a.category_id)); }
    if (a.q) { const l = like(a.q); w.push("e.note LIKE ? ESCAPE '\\'"); args.push(l); }
    if (a.from) { w.push('e.date >= ?'); args.push(String(a.from).slice(0, 10)); }
    if (a.to) { w.push('e.date <= ?'); args.push(String(a.to).slice(0, 10)); }
    const { limit, offset } = page(a, 50, 1000);
    const where = 'WHERE ' + w.join(' AND ');
    const rows = db.prepare(`SELECT e.id, e.branch_id, e.category_id, e.amount, e.date, e.note, e.at, e.by, e.image IS NOT NULL AS has_image,
        c.name AS category_name, b.name AS branch_name FROM expenses e LEFT JOIN expense_categories c ON c.id = e.category_id LEFT JOIN branches b ON b.id = e.branch_id
      ${where} ORDER BY e.date DESC, e.at DESC LIMIT ? OFFSET ?`).all(...args, limit, offset);
    const t = db.prepare('SELECT COUNT(*) AS c, COALESCE(SUM(amount),0) AS v FROM expenses e ' + where).get(...args);
    return { rows, total: t.c, limit, sum: round2(t.v) };
  } },
  'expenses.get': { need: 'expenses.read', fn(ctx, a) {
    const e = ctx.db.prepare('SELECT * FROM expenses WHERE id = ? AND deleted_at IS NULL').get(String(a.id || ''));
    if (!e) throw new ErpError('NO_EXPENSE', 'المصروف غير موجود');
    return e;
  } },
  'expenses.save': { need: 'expenses.write', fn(ctx, a) {
    const { db, sess } = ctx;
    const amount = round2(Math.abs(num(a.amount)));
    if (!(amount > 0)) throw new ErpError('BAD_AMOUNT', 'المبلغ يجب أن يكون أكبر من صفر');
    const categoryId = a.category_id ? String(a.category_id) : null;
    if (categoryId && !db.prepare('SELECT id FROM expense_categories WHERE id = ?').get(categoryId)) throw new ErpError('NO_CATEGORY', 'بند المصروف غير موجود');
    const branchId = a.branch_id ? String(a.branch_id) : null;
    if (branchId && !session.inBranch(sess, branchId)) throw new ErpError('FORBIDDEN_BRANCH', 'لا تعمل على هذا الفرع');
    const d = date(a), note = str(a.note, 500);
    let id = a.id ? String(a.id) : null;
    if (id) {
      const old = db.prepare('SELECT * FROM expenses WHERE id = ? AND deleted_at IS NULL').get(id);
      if (!old) throw new ErpError('NO_EXPENSE', 'المصروف غير موجود');
      // الصورة: تُستبدل إن أُرسلت جديدة، وتبقى القديمة إن لم تُرسل
      const image = (typeof a.image === 'string' && /^data:image\/(png|jpe?g|webp);base64,/.test(a.image) && a.image.length <= MAX_IMAGE) ? a.image : (a.image === '' ? null : old.image);
      db.prepare('UPDATE expenses SET branch_id=?,category_id=?,amount=?,date=?,note=?,image=? WHERE id=?').run(branchId, categoryId, amount, d, note, image, id);
    } else {
      id = uid();
      const image = (typeof a.image === 'string' && /^data:image\/(png|jpe?g|webp);base64,/.test(a.image) && a.image.length <= MAX_IMAGE) ? a.image : null;
      db.prepare('INSERT INTO expenses(id,branch_id,category_id,amount,date,note,image,at,by) VALUES(?,?,?,?,?,?,?,?,?)').run(id, branchId, categoryId, amount, d, note, image, now(), sess.uid);
    }
    outbox(db, 'expenses', id, 'upsert', { id, amount, date: d });
    audit(db, sess.uid, a.id ? 'expense.update' : 'expense.create', 'expenses', id, { amount, date: d });
    return db.prepare('SELECT * FROM expenses WHERE id = ?').get(id);
  } },
  'expenses.remove': { need: 'expenses.write', fn(ctx, a) {
    const { db, sess } = ctx;
    const e = db.prepare('SELECT * FROM expenses WHERE id = ? AND deleted_at IS NULL').get(String(a.id || ''));
    if (!e) throw new ErpError('NO_EXPENSE', 'المصروف غير موجود');
    db.prepare('UPDATE expenses SET deleted_at = ? WHERE id = ?').run(now(), e.id);
    outbox(db, 'expenses', e.id, 'delete', { id: e.id });
    audit(db, sess.uid, 'expense.delete', 'expenses', e.id, { amount: e.amount });
    return { ok: true };
  } },

  // ملخص حسب البند والفرع واليوم (للتقارير واللوحة)
  'expenses.summary': { need: 'expenses.read', fn(ctx, a) {
    const { db, sess } = ctx;
    const sc = session.branchScope(sess, a.branch_id, 'e.branch_id');
    const bf = sc.sql ? ' AND ' + sc.sql : '';
    const args = sc.args.slice();
    // التاريخان أولاً (موضعهما في الاستعلام قبل الفرع)
    const argsRange = [String(a.from || '').slice(0, 10) || '0000-01-01', String(a.to || '').slice(0, 10) || '9999-12-31'].concat(args);
    const where = "WHERE e.deleted_at IS NULL AND e.date >= ? AND e.date <= ?" + bf;
    const byCategory = db.prepare(`SELECT COALESCE(c.name,'بدون بند') AS label, COALESCE(SUM(e.amount),0) AS value, COUNT(*) AS n FROM expenses e LEFT JOIN expense_categories c ON c.id = e.category_id ${where} GROUP BY e.category_id ORDER BY value DESC`).all(...argsRange);
    const byBranch = db.prepare(`SELECT COALESCE(b.name,'بدون فرع') AS label, COALESCE(SUM(e.amount),0) AS value FROM expenses e LEFT JOIN branches b ON b.id = e.branch_id ${where} GROUP BY e.branch_id ORDER BY value DESC`).all(...argsRange);
    const byDay = db.prepare(`SELECT e.date AS label, COALESCE(SUM(e.amount),0) AS value FROM expenses e ${where} GROUP BY e.date ORDER BY e.date`).all(...argsRange);
    for (const r of byCategory.concat(byBranch).concat(byDay)) r.value = round2(r.value);
    return { byCategory, byBranch, byDay, total: round2(byCategory.reduce((s, r) => s + r.value, 0)) };
  } }
};

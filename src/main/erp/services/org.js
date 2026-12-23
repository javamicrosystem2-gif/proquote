'use strict';
// الفروع ومستخدمو النظام: الفروع مواقع مشتركة بين أقسام المهن (لكل قسمٍ كل الفروع) —
// لم يعد لفرع مهنة. وكل مستخدم من مستخدمي الشركة (الذين في بيانات البرنامج
// العامة — تُقرأ فقط) له دور وفروع وحد خصم داخل ERP.
const { ErpError, now, uid, outbox, audit } = require('../db');
const registry = require('../registry');
const session = require('../session');
const { num, str, parse, round2, bool, like, page } = require('./common');

const branchView = (b) => Object.assign({}, b, { attrs: parse(b.attrs, null), active: !!b.active, typeName: '' });

module.exports = {
  'branches.list': { need: 'branches.read', fn(ctx, a) {
    const { db } = ctx;
    let rows = db.prepare(`SELECT b.* FROM branches b WHERE b.deleted_at IS NULL ORDER BY b.code, b.name`).all().map(branchView);
    // المستخدم المحصور في فروع بعينها لا يرى غيرها
    if (ctx.sess && ctx.sess.branches && ctx.sess.branches.indexOf('*') < 0) rows = rows.filter(b => ctx.sess.branches.indexOf(b.id) >= 0);
    if (a && a.q) { const q = String(a.q).toLowerCase(); rows = rows.filter(b => (b.name || '').toLowerCase().includes(q) || (b.code || '').toLowerCase().includes(q)); }
    return { rows, total: rows.length };
  } },
  'branches.get': { need: 'branches.read', fn(ctx, a) {
    const b = ctx.db.prepare('SELECT * FROM branches WHERE id = ? AND deleted_at IS NULL').get(String(a.id || ''));
    if (!b) throw new ErpError('NO_BRANCH', 'الفرع غير موجود');
    return branchView(b);
  } },
  'branches.save': { need: 'branches.write', fn(ctx, a) {
    const { db, sess } = ctx;
    const name = str(a.name, 120);
    if (!name) throw new ErpError('NAME_REQUIRED', 'اسم الفرع إلزامي');
    // العمود محفوظ لأغراض التوافق فقط (الفرع بلا مهنة): يبقى ما كان للفرع، وللجديد قيمة محايدة
    const bt = (a.id ? (db.prepare('SELECT business_type FROM branches WHERE id = ?').get(String(a.id)) || {}) : {}).business_type || registry.DEFAULT_TYPE;
    const code = str(a.code, 20);
    const id = a.id ? String(a.id) : null;
    let attrs = null, rid = id;
    try { attrs = a.attrs && typeof a.attrs === 'object' ? JSON.stringify(a.attrs).slice(0, 2000) : null; } catch (_) { attrs = null; }
    if (id) {
      if (!db.prepare('SELECT id FROM branches WHERE id = ? AND deleted_at IS NULL').get(id)) throw new ErpError('NO_BRANCH', 'الفرع غير موجود');
      if (code && db.prepare('SELECT id FROM branches WHERE code = ? AND id <> ? AND deleted_at IS NULL').get(code, id)) throw new ErpError('DUP_CODE', 'كود الفرع مستخدم');
      db.prepare('UPDATE branches SET code=?,name=?,business_type=?,address=?,phone=?,manager_name=?,active=?,attrs=? WHERE id=?')
        .run(code || null, name, bt, str(a.address, 300), str(a.phone, 60), str(a.manager_name, 120), a.active == null ? 1 : (bool(a.active) ? 1 : 0), attrs, id);
    } else {
      if (code && db.prepare('SELECT id FROM branches WHERE code = ? AND deleted_at IS NULL').get(code)) throw new ErpError('DUP_CODE', 'كود الفرع مستخدم');
      rid = uid();
      db.prepare('INSERT INTO branches(id,code,name,business_type,address,phone,manager_name,active,attrs,at,by) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
        .run(rid, code || null, name, bt, str(a.address, 300), str(a.phone, 60), str(a.manager_name, 120), a.active == null ? 1 : (bool(a.active) ? 1 : 0), attrs, now(), sess.uid);
    }
    const row = db.prepare('SELECT * FROM branches WHERE id = ?').get(rid);
    outbox(db, 'branches', row.id, 'upsert', { id: row.id, name });
    audit(db, sess.uid, id ? 'branch.update' : 'branch.create', 'branches', row.id, { name, business_type: bt });
    return branchView(row);
  } },
  'branches.remove': { need: 'branches.write', fn(ctx, a) {
    const { db, sess } = ctx;
    const id = String(a.id || '');
    const b = db.prepare('SELECT * FROM branches WHERE id = ? AND deleted_at IS NULL').get(id);
    if (!b) throw new ErpError('NO_BRANCH', 'الفرع غير موجود');
    if (db.prepare('SELECT COUNT(*) AS c FROM branches WHERE deleted_at IS NULL').get().c <= 1) throw new ErpError('LAST_BRANCH', 'لا يُحذف آخر فرع');
    const mv = db.prepare('SELECT COUNT(*) AS c FROM stock_moves WHERE branch_id = ?').get(id).c;
    const sl = db.prepare('SELECT COUNT(*) AS c FROM sales WHERE branch_id = ?').get(id).c;
    if (mv || sl) throw new ErpError('IN_USE', 'للفرع حركات مخزون أو مبيعات — أوقفه بدل حذفه');
    db.prepare('UPDATE branches SET deleted_at = ?, active = 0 WHERE id = ?').run(now(), id);
    outbox(db, 'branches', id, 'delete', { id });
    audit(db, sess.uid, 'branch.delete', 'branches', id, b.name);
    return { ok: true };
  } },

  // كل مستخدمي الشركة كما يعرفهم البرنامج، مع دوره في ERP (أو بلا دور)
  'users.list': { need: 'users.read', fn(ctx) {
    const { db } = ctx;
    const roles = db.prepare('SELECT * FROM erp_users').all();
    const byId = {}; for (const r of roles) byId[r.user_id] = r;
    const host = session.hostUsers();
    const rows = host.map(u => {
      const r = byId[u.id];
      return { user_id: u.id, name: u.name || u.username || '', username: u.username || '', hostRole: u.role || '', active: u.active !== false,
        role: r ? r.role : null, roleLabel: r ? (session.ROLES[r.role] || r.role) : 'بلا دور', branches: r ? parse(r.branches, ['*']) : ['*'], max_discount: r ? r.max_discount : 0 };
    });
    // أدوار لمستخدمين حُذفوا من البرنامج: تُعرض ليحذفها المدير
    const gone = roles.filter(r => !host.some(u => u.id === r.user_id)).map(r => ({ user_id: r.user_id, name: '(محذوف من البرنامج)', username: r.user_id, hostRole: '', active: false, role: r.role, roleLabel: session.ROLES[r.role] || r.role, branches: parse(r.branches, ['*']), max_discount: r.max_discount, orphan: true }));
    return { rows: rows.concat(gone), roles: session.ROLES, current: ctx.sess.uid };
  } },
  'users.save': { need: 'users.write', fn(ctx, a) {
    const { db, sess } = ctx;
    const userId = String(a.user_id || '');
    if (!session.hostUsers().some(u => u.id === userId)) throw new ErpError('NO_USER', 'المستخدم غير موجود في بيانات الشركة');
    const role = String(a.role || '');
    if (!session.ROLES[role]) throw new ErpError('BAD_ROLE', 'اختر دوراً');
    let branches = Array.isArray(a.branches) ? a.branches.map(String).filter(Boolean) : ['*'];
    if (!branches.length || branches.indexOf('*') >= 0) branches = ['*'];
    else {
      const known = db.prepare('SELECT id FROM branches WHERE deleted_at IS NULL').all().map(b => b.id);
      branches = branches.filter(b => known.indexOf(b) >= 0);
      if (!branches.length) throw new ErpError('NO_BRANCH', 'اختر فرعاً واحداً على الأقل');
    }
    const maxDiscount = Math.max(0, Math.min(100, num(a.max_discount)));
    const old = db.prepare('SELECT * FROM erp_users WHERE user_id = ?').get(userId);
    // آخر مالك أو مدير لا يُنزع منه الدور ولا يُحذف
    const chiefs = db.prepare("SELECT user_id FROM erp_users WHERE role IN ('owner','manager')").all().map(r => r.user_id);
    const wasChief = old && (old.role === 'owner' || old.role === 'manager');
    const willBeChief = role === 'owner' || role === 'manager';
    if (wasChief && !willBeChief && chiefs.length <= 1) throw new ErpError('LAST_CHIEF', 'لا يمكن نزع الدور عن آخر مالك أو مدير في النظام');
    if (old) db.prepare('UPDATE erp_users SET role = ?, branches = ?, max_discount = ? WHERE user_id = ?').run(role, JSON.stringify(branches), maxDiscount, userId);
    else db.prepare('INSERT INTO erp_users(user_id,role,branches,max_discount,at,by) VALUES(?,?,?,?,?,?)').run(userId, role, JSON.stringify(branches), maxDiscount, now(), sess.uid);
    outbox(db, 'erp_users', userId, 'upsert', { user_id: userId, role, branches, max_discount: maxDiscount });
    audit(db, sess.uid, 'user.role', 'erp_users', userId, { role, branches });
    return { ok: true };
  } },
  'users.remove': { need: 'users.write', fn(ctx, a) {
    const { db, sess } = ctx;
    const userId = String(a.user_id || '');
    const old = db.prepare('SELECT * FROM erp_users WHERE user_id = ?').get(userId);
    if (!old) throw new ErpError('NO_USER', 'لا دور لهذا المستخدم');
    if (old.role === 'owner' || old.role === 'manager') {
      const chiefs = db.prepare("SELECT COUNT(*) AS c FROM erp_users WHERE role IN ('owner','manager')").get().c;
      if (chiefs <= 1) throw new ErpError('LAST_CHIEF', 'لا يمكن حذف آخر مالك أو مدير في النظام');
    }
    db.prepare('DELETE FROM erp_users WHERE user_id = ?').run(userId);
    outbox(db, 'erp_users', userId, 'delete', { user_id: userId });
    audit(db, sess.uid, 'user.roleRemove', 'erp_users', userId, { role: old.role });
    return { ok: true };
  } }
};

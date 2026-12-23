'use strict';
// ============================================================
// موافقات المدير — خصم فوق الحد وإلغاء فاتورة ومرتجع وإلغاء طلب أُرسل للمطبخ:
// من دوره يحتاج موافقة (session.APPROVABLE) لا تُنفَّذ عمليته إلا بعد أن يدخل مدير
// رمز دخوله. الرمز يُتحقق منه في الخلفية ولا يُخزن ولا يُسجَّل ولا يُرسل لأي مكان،
// وتُسجَّل الموافقة باسم من طلبها ومن وافق وعن أي عملية وبأي مبلغ وسبب.
// الموافقة صالحة دقيقتين، وللعملية نفسها، ولطالبها نفسه، ومرة واحدة.
// ============================================================
const crypto = require('crypto');
const { ErpError, now, uid, nextSeq, deviceId, audit } = require('../db');
const session = require('../session');

const TTL_MS = 2 * 60 * 1000;
const MAX_FAILS = 5, LOCK_MS = 60 * 1000;
const ACTIONS = ['discount', 'void', 'return', 'cancel'];
const ACTION_LABELS = { discount: 'خصم فوق الحد', void: 'إلغاء فاتورة', return: 'مرتجع', cancel: 'إلغاء طلب من المطبخ' };
const MSG = {
  discount: 'الخصم فوق الحد المسموح يحتاج موافقة مدير', void: 'إلغاء فاتورة يحتاج موافقة مدير',
  return: 'المرتجع يحتاج موافقة مدير', cancel: 'إلغاء طلب أُرسل للمطبخ يحتاج موافقة مدير'
};
const fails = new Map(); // معرّف الجلسة ← أوقات المحاولات الفاشلة الأخيرة

// رمز الدخول كما يجزئه البرنامج: SHA-256 للملح + الرمز (وبديله القديم النادر FNV)
function pinMatches(user, pin) {
  const stored = String((user && user.pinHash) || ''), p = String(pin == null ? '' : pin);
  if (!stored || !p) return false;
  const base = String(user.salt || '') + p;
  if (stored === crypto.createHash('sha256').update(base, 'utf8').digest('hex')) return true;
  if (stored[0] !== 'f') return false;
  let h = 0x811c9dc5;
  for (let i = 0; i < base.length; i++) { h ^= base.charCodeAt(i); h = (h * 16777619) >>> 0; }
  return stored === 'f' + h.toString(16);
}

// هل الجلسة موقوفة عن المحاولة لكثرة الأخطاء؟
function lockState(sess) {
  const t = now(), arr = (fails.get(sess.sid) || []).filter(x => t - x < LOCK_MS);
  fails.set(sess.sid, arr);
  return { locked: arr.length >= MAX_FAILS, retryIn: arr.length ? Math.ceil((LOCK_MS - (t - arr[0])) / 1000) : 0 };
}

// فروع دور مستخدم (من عمود الفروع في سطر دوره)
function branchesList(json) { try { const a = JSON.parse(json || '["*"]'); return Array.isArray(a) ? a : ['*']; } catch (_) { return ['*']; } }

// من يحق له الموافقة على عملية في فرع (لقائمة نافذة الموافقة): المالك والمدير دائماً، ومدير الفرع في فروعه
function approversFor(db, branchId) {
  const byId = {}; for (const r of db.prepare('SELECT * FROM erp_users').all()) byId[r.user_id] = r;
  const rank = (role) => role === 'owner' ? 0 : role === 'manager' ? 1 : 2;
  return session.hostUsers()
    .filter(u => u.active !== false && byId[u.id] && session.canApprove(byId[u.id].role) &&
      (!branchId || session.inBranch({ branches: branchesList(byId[u.id].branches) }, branchId)))
    .map(u => ({ user_id: u.id, name: u.name || u.username || '', role: byId[u.id].role, roleLabel: session.ROLES[byId[u.id].role] }))
    .sort((a, b) => rank(a.role) - rank(b.role) || a.name.localeCompare(b.name));
}

module.exports = {
  TTL_MS, ACTIONS, ACTION_LABELS, MSG, pinMatches, lockState, approversFor,

  // هل تُنفَّذ هذه العملية؟ يعيد سطر الموافقة (لاستخدامه مرة واحدة) أو null إن كان الدور لا يحتاج موافقة
  require(ctx, action, a) {
    const { db, sess } = ctx;
    const list = session.APPROVABLE[sess.role] || [];
    if (list.indexOf(action) < 0) return null;
    const id = a && a.approval_id ? String(a.approval_id) : '';
    const row = id ? db.prepare('SELECT * FROM approvals WHERE id = ?').get(id) : null;
    if (!row || row.used_at || row.action !== action || row.requested_by !== sess.uid || (now() - row.at) > TTL_MS)
      throw new ErpError('NEED_APPROVAL', MSG[action] || 'هذه العملية تحتاج موافقة مدير', { action });
    return row;
  },
  // استعمال الموافقة: تُوسم مستعملة وتُربط بالعملية التي أُجيزت بها
  consume(db, row, refType, refId) {
    if (!row) return;
    db.prepare('UPDATE approvals SET used_at = ?, ref_type = ?, ref_id = ? WHERE id = ?').run(now(), refType || null, refId || null, row.id);
  },

  'approvals.approvers': { need: 'meta', fn(ctx, a) {
    return { rows: approversFor(ctx.db, a.branch_id ? String(a.branch_id) : null) };
  } },

  // طلب موافقة: يدخل الكاشير اسم المدير ورمز دخوله — فتصدر موافقة لعملية واحدة
  'approvals.grant': { need: 'meta', fn(ctx, a) {
    const { db, sess } = ctx;
    if (!sess || !sess.role) throw new ErpError('NO_SESSION', 'افتح قسم ERP أولاً');
    const action = String(a.action || '');
    if (ACTIONS.indexOf(action) < 0) throw new ErpError('BAD_ACTION', 'عملية غير معروفة');
    const lk = lockState(sess);
    if (lk.locked) throw new ErpError('APPROVAL_LOCKED', 'محاولات كثيرة — انتظر ' + lk.retryIn + ' ثانية ثم أعد المحاولة');
    const approver = String(a.user_id || '');
    const hu = session.hostUsers().find(u => u.id === approver) || null;
    const fail = (why) => {
      const arr = (fails.get(sess.sid) || []); arr.push(now()); fails.set(sess.sid, arr);
      audit(db, sess.uid, 'approval.fail', 'approvals', null, { action, approver, reason: why });
      throw new ErpError('BAD_PIN', 'رمز المدير غير صحيح أو لا يملك الموافقة');
    };
    if (!hu || hu.active === false) return fail('no-user');
    const row = db.prepare('SELECT * FROM erp_users WHERE user_id = ?').get(hu.id);
    if (!row || !session.canApprove(row.role)) return fail('not-approver');
    const branchId = a.branch_id ? String(a.branch_id) : null;
    if (branchId && !session.inBranch({ branches: branchesList(row.branches) }, branchId)) return fail('other-branch');
    if (!pinMatches(hu, a.pin)) return fail('bad-pin');
    fails.delete(sess.sid);
    const id = uid(), at = now();
    const amount = Number(a.amount);
    db.prepare(`INSERT INTO approvals(id,seq,device_id,branch_id,action,amount,reason,requested_by,approved_by,at)
      VALUES(?,?,?,?,?,?,?,?,?,?)`)
      .run(id, nextSeq(db), deviceId(db), branchId, action, Number.isFinite(amount) ? Math.round(amount * 100) / 100 : null, a.reason ? String(a.reason).slice(0, 300) : null, sess.uid, hu.id, at);
    audit(db, sess.uid, 'approval.grant', 'approvals', id, { action, amount: Number.isFinite(amount) ? amount : null, approved_by: hu.id });
    return { approval_id: id, action, expires_in: Math.round(TTL_MS / 1000) };
  } },

  // سجل الموافقات (تقرير الخصومات والإلغاءات والمرتجعات)
  'approvals.list': { need: 'reports.read', fn(ctx, a) {
    const { db, sess } = ctx;
    const names = {}; for (const u of session.hostUsers()) names[u.id] = u.name || u.username || u.id;
    const w = ['1 = 1'], args = [];
    const sc = session.branchScope(sess, a.branch_id, 'ap.branch_id');
    if (sc.sql) { w.push(sc.sql); args.push.apply(args, sc.args); }
    if (a.action) { w.push('ap.action = ?'); args.push(String(a.action)); }
    if (a.from || a.to) { const r = require('./common').dayRange(a.from, a.to); w.push('ap.at >= ?'); args.push(r.a); w.push('ap.at <= ?'); args.push(r.b); }
    const { limit, offset } = require('./common').page(a, 500, 5000);
    const rows = db.prepare(`SELECT ap.* FROM approvals ap WHERE ${w.join(' AND ')} ORDER BY ap.at DESC LIMIT ? OFFSET ?`).all(...args, limit, offset)
      .map(r => Object.assign(r, { actionLabel: ACTION_LABELS[r.action] || r.action, requested_name: names[r.requested_by] || r.requested_by || '—', approved_name: names[r.approved_by] || r.approved_by || '—', used: !!r.used_at }));
    return { rows, labels: ACTION_LABELS };
  } }
};

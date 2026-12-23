'use strict';
// ============================================================
// جلسات نظام ERP وأدوارها — الصلاحيات تُنفَّذ في الخلفية عند كل أمر،
// لا في الواجهة وحدها. الجلسة تُنشأ عند فتح القسم للمستخدم الحالي في
// البرنامج (المستخدمون أنفسهم في بيانات الشركة العامة — تُقرأ فقط).
// ============================================================
const { ErpError, get, now, uid } = require('./db');

const ROLES = { owner: 'مالك', manager: 'مدير', branchmgr: 'مدير فرع', accountant: 'محاسب', cashier: 'كاشير', kitchen: 'مطبخ', viewer: 'مشاهد' };

// ما يملكه كل دور: نطاق كامل («catalog») أو مستوى محدد («sales.read»)، و«all» كل شيء
const ROLE_PERMS = {
  owner: 'all',
  manager: 'all',
  // مدير فرع: المخزون والمشتريات والورديات وتقارير فرعه وطلبات مطعم فرعه والموافقة على عمليات كاشيريه —
  // وبلا مستخدمين أو فروع أو إعدادات. فروعه تقيّد كل أمر (inBranch للعمليات، وbranchScope للتقارير والقوائم)
  branchmgr: ['catalog.read', 'recipes.read', 'stock', 'purchasing', 'transfers', 'counts', 'wastes', 'restaurant',
    'pos.sell', 'sales.read', 'sales.own', 'sales.return', 'sales.void', 'sales.hold', 'kitchen.read', // يرى شاشة مطبخ فرعه ولا يغيّر حالتها (ذلك للمطبخ)
    'shifts.own', 'shifts.read', 'reports.read', 'branches.read', 'customers.read', 'customers.create'],
  accountant: ['catalog', 'stock', 'purchasing', 'transfers', 'counts', 'expenses', 'customers', 'suppliers',
    'reports', 'sales.read', 'shifts.read', 'branches.read', 'users.read', 'settings.read', 'audit.read',
    'recipes.read', 'wastes', 'restaurant.read'],
  // كاشير: البيع والتحصيل. الإلغاء والمرتجع والخصم فوق حدّه له أيضاً — لكن بموافقة مدير (APPROVABLE)
  cashier: ['pos.sell', 'catalog.read', 'stock.read', 'customers.read', 'customers.create',
    'sales.own', 'sales.return', 'sales.void', 'sales.hold', 'shifts.own', 'shifts.read', 'branches.read'],
  // مطبخ: شاشة الطلبات فقط
  kitchen: ['kitchen.read', 'kitchen.act'],
  viewer: ['*.read']
};

// ما يحتاج موافقة مدير من هذا الدور: لا يُنفَّذ إلا برمز موافقة سليم (services/approvals)
const APPROVABLE = { cashier: ['discount', 'void', 'return', 'cancel'] };
// من يحق له الموافقة برمز دخوله
const APPROVER_ROLES = ['owner', 'manager', 'branchmgr'];
const canApprove = (role) => APPROVER_ROLES.indexOf(role) >= 0;

function can(role, need) {
  if (!need || need === 'all' || need === 'meta') return true;
  // تعديل سعر البيع: للمالك والمدير ومدير الفرع
  if (need === 'pos.priceEdit') return role === 'owner' || role === 'manager' || role === 'branchmgr';
  // إدارة المستخدمين والفروع والإعدادات: للمالك والمدير وحدهما
  if (need === 'users.write' || need === 'branches.write' || need === 'settings.write') return role === 'owner' || role === 'manager';
  if (role === 'owner' || role === 'manager') return true;
  const list = ROLE_PERMS[role] || [];
  const dot = need.lastIndexOf('.');
  if (dot < 0) return can(role, need + '.read') || can(role, need + '.own');
  const domain = need.slice(0, dot), level = need.slice(dot + 1);
  for (const e of list) {
    if (e === need) return true;
    if (e === '*.read' && level === 'read') return true;
    if (e === domain) return true;
  }
  return false;
}

// المالك والمدير: من لا يحتاج موافقة على شيء ويدير وردية غيره
const isManager = (role) => role === 'owner' || role === 'manager';
// رؤساء الفروع (المالك والمدير ومدير الفرع): من يفتح موافقة ولا يُسأل عنها
const isChief = (role) => APPROVER_ROLES.indexOf(role) >= 0;

function branchesOf(row) { try { const a = JSON.parse(row.branches || '["*"]'); return Array.isArray(a) ? a : ['*']; } catch (_) { return ['*']; } }
// هل تشمل صلاحيات الجلسة هذا الفرع؟ («*» = كل الفروع)
function inBranch(sess, branchId) {
  if (!sess || !sess.branches || sess.branches.indexOf('*') >= 0) return true;
  return sess.branches.indexOf(String(branchId)) >= 0;
}
// نطاق الفروع في الأوامر التي تعرض بيانات عدة فروع (تقارير وقوائم): جلسة محدودة الفروع لا تتجاوزها —
// إن طُلب فرع خارج نطاقها رُفض، وإن لم يُحدد فرع قُيّدت النتيجة بفروعها هي.
// column: اسم عمود الفرع في الاستعلام (مثل s.branch_id). يعيد { sql, args }
function branchScope(sess, branchId, column) {
  const col = column || 'branch_id';
  if (!sess || !sess.branches || sess.branches.indexOf('*') >= 0) return branchId ? { sql: col + ' = ?', args: [String(branchId)] } : { sql: '', args: [] };
  const list = sess.branches.slice();
  if (branchId) {
    if (list.indexOf(String(branchId)) < 0) throw new ErpError('FORBIDDEN_BRANCH', 'لا تعمل على هذا الفرع');
    return { sql: col + ' = ?', args: [String(branchId)] };
  }
  return { sql: col + ' IN (' + list.map(() => '?').join(',') + ')', args: list };
}

const DEFAULT_EXPENSE_CATEGORIES = ['إيجار', 'مرتبات', 'كهرباء ومياه', 'نقل', 'صيانة', 'تسويق', 'رسوم حكومية', 'أخرى'];

// أول استخدام: فرع رئيسي وأصناف مصروفات أساسية ونسبة ضريبية افتراضية من إعدادات الشركة،
// ومن فتح القسم أول مرة يصبح مالكه إن لم يكن هناك مالك
function bootstrap(db, hostUser) {
  const kv = require('../db');
  const hasBranch = db.prepare('SELECT COUNT(*) AS c FROM branches').get().c > 0;
  if (!hasBranch) {
    db.prepare('INSERT INTO branches(id,code,name,business_type,active,at,by) VALUES(?,?,?,?,1,?,?)')
      .run(uid(), '01', 'الفرع الرئيسي', require('./registry').DEFAULT_TYPE, now(), hostUser ? hostUser.id : null);
  }
  const hasOwner = db.prepare("SELECT COUNT(*) AS c FROM erp_users WHERE role IN ('owner','manager')").get().c > 0;
  const opener = hostUser && hostUser.id ? hostUser.id : null;
  if (!hasOwner && opener) {
    db.prepare('INSERT INTO erp_users(user_id,role,branches,max_discount,at,by) VALUES(?,?,?,0,?,?) ON CONFLICT(user_id) DO NOTHING')
      .run(opener, 'owner', '["*"]', now(), opener);
  }
  const hasCats = db.prepare('SELECT COUNT(*) AS c FROM expense_categories').get().c > 0;
  if (!hasCats) for (const n of DEFAULT_EXPENSE_CATEGORIES) db.prepare('INSERT INTO expense_categories(id,name,at,by) VALUES(?,?,?,?)').run(uid(), n, now(), opener);
  const hasTax = db.prepare('SELECT COUNT(*) AS c FROM erp_settings WHERE key = ?').get('tax').c > 0;
  if (!hasTax) {
    let rate = 0;
    try { const s = JSON.parse(kv.getItem('pq5_s') || 'null'); rate = Number(s && s.taxRate); if (!Number.isFinite(rate) || rate < 0) rate = 0; } catch (_) { rate = 0; }
    db.prepare('INSERT INTO erp_settings(key,value) VALUES(\'tax\',?)').run(JSON.stringify({ pricesIncludeTax: true, defaultRate: rate }));
  }
}

// فتح جلسة لنافذة الواجهة الحالية. ctx: { uid, perm } — perm صلاحية القسم في البرنامج
function open(senderId, ctx) {
  const kv = require('../db');
  const { db } = get();
  let hostUsers = [];
  try { hostUsers = JSON.parse(kv.getItem('pq5_usr') || '[]'); if (!Array.isArray(hostUsers)) hostUsers = []; } catch (_) { hostUsers = []; }
  const hu = ctx && ctx.uid ? hostUsers.find(u => u.id === ctx.uid) || null : null;
  bootstrap(db, hu);
  const row = hu ? db.prepare('SELECT * FROM erp_users WHERE user_id = ?').get(hu.id) : null;
  let role = row ? row.role : null;
  if (role && !ROLES[role]) role = null;
  if (!role) {
    if (hu && hu.role === 'manager') role = 'owner';       // مدير البرنامج = مالك النظام
    else if (!hostUsers.length) role = 'owner';            // شركة بلا مستخدمين: لا شاشة دخول أصلاً
  }
  const readOnly = !!(ctx && ctx.perm === 'view');
  if (!role) {
    return { ok: true, role: null, message: 'لم يُخصَّص لك دور في نظام ERP — اطلب من المدير إضافته من «المستخدمون والأدوار».' };
  }
  const chief = isChief(role);
  const sess = {
    sid: uid(), senderId, uid: hu ? hu.id : null, name: hu ? (hu.name || hu.username || '') : '',
    hostRole: hu ? hu.role : null, role, readOnly,
    branches: row ? branchesOf(row) : ['*'],
    // الرؤساء يخصمون ما يشاؤون ويوافقون على غيرهم؛ وما عداهم ضمن حدّه فقط (أو بموافقة)
    maxDiscount: chief ? 100 : Math.max(0, Math.min(100, Number(row && row.max_discount) || 0)),
    openedAt: now()
  };
  return {
    ok: true, sid: sess.sid, role, roleLabel: ROLES[role], name: sess.name, readOnly, uid: sess.uid, branchList: sess.branches,
    allBranches: sess.branches.indexOf('*') >= 0, branches: sess.branches.indexOf('*') >= 0 ? null : sess.branches,
    maxDiscount: sess.maxDiscount,
    // ما يحتاج موافقة من هذا الدور، وهل يحق له الموافقة على طلبات غيره
    approvable: APPROVABLE[role] || [], canApprove: canApprove(role),
    // ما يملك المستخدم قراءته: تُظهر الواجهة تبويبه وفقها (الكتابة في can أدناه)
    view: {
      catalog: can(role, 'catalog.read'), stock: can(role, 'stock.read'), purchasing: can(role, 'purchasing.read'), expenses: can(role, 'expenses.read'),
      shifts: can(role, 'shifts.read'), reports: can(role, 'reports.read'), customers: can(role, 'customers.read'),
      sales: can(role, 'sales.read') || can(role, 'sales.own'), users: can(role, 'users.read'), branches: can(role, 'branches.read'),
      settings: can(role, 'settings.read'), audit: can(role, 'audit.read'),
      kds: can(role, 'kitchen.read'), recipes: can(role, 'recipes.read') || can(role, 'catalog.write'),
      wastes: can(role, 'wastes.read') || can(role, 'wastes.write'), restaurant: can(role, 'restaurant.read') || can(role, 'pos.sell')
    },
    can: {
      sell: can(role, 'pos.sell') && !readOnly, voidSale: can(role, 'sales.void') && !readOnly, priceEdit: can(role, 'pos.priceEdit') && !readOnly,
      reports: can(role, 'reports.read'), settings: can(role, 'settings.write') && !readOnly,
      catalog: can(role, 'catalog.write') && !readOnly, stock: can(role, 'stock.write') && !readOnly,
      purchasing: can(role, 'purchasing.write') && !readOnly, customers: can(role, 'customers.write') && !readOnly,
      expenses: can(role, 'expenses.write') && !readOnly, shifts: can(role, 'shifts.own') && !readOnly,
      users: can(role, 'users.write') && !readOnly, branches: can(role, 'branches.write') && !readOnly,
      // شاشة المطبخ تعمل لدور المطبخ ولو كانت صلاحية القسم في البرنامج «مشاهدة» — فلا يملك غيرها
      kitchenAct: can(role, 'kitchen.act') && (!readOnly || role === 'kitchen'),
      recipes: can(role, 'catalog.write') && !readOnly, wastes: can(role, 'wastes.write') && !readOnly,
      restaurant: can(role, 'restaurant.write') && !readOnly, approve: canApprove(role)
    }
  };
}

// المستخدمون كما يعرفهم البرنامج (قراءة فقط من بيانات الشركة العامة)
function hostUsers() {
  const kv = require('../db');
  try { const a = JSON.parse(kv.getItem('pq5_usr') || '[]'); return Array.isArray(a) ? a : []; } catch (_) { return []; }
}

module.exports = { ROLES, ROLE_PERMS, APPROVABLE, APPROVER_ROLES, can, canApprove, isManager, isChief, inBranch, branchScope, open, bootstrap, hostUsers };

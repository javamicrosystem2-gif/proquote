'use strict';
// ============================================================
// المطعم — أقسام المطبخ، مناطق الطاولات وطاولاتها، وطلبات الصالة والسفري
// والتوصيل من فتحها إلى دفعها أو إلغائها، وشاشة المطبخ تقرأ حالتها وتغيرها.
// الدفع نفسه في services/sales (معاملة واحدة مع المخزون) ويعود هنا ليُوسم
// الطلب مدفوعاً. إلغاء بند بعد بدء تحضيره يسجّل مكونات وصفته هالكاً بسببه.
// ============================================================
const { ErpError, now, uid, outbox, audit, nextNumber, nextSeq, deviceId } = require('../db');
const session = require('../session');
const settings = require('./settings');
const recipes = require('./recipes');
const approvals = require('./approvals');
const bus = require('../bus');
const { num, str, parse, round2, branchMust, productMust, page } = require('./common');

const TYPES = { dine_in: 'صالة', takeaway: 'سفري', delivery: 'توصيل' };
const STATUS = { open: 'مفتوح', sent: 'أُرسل للمطبخ', preparing: 'قيد التحضير', ready: 'جاهز', paid: 'مدفوع', cancelled: 'ملغي' };
const ITEM_STATUS = { new: 'جديد', preparing: 'قيد التحضير', ready: 'جاهز', served: 'مُسلَّم', paid: 'مدفوع', cancelled: 'ملغي' };
const LIVE = ['open', 'sent', 'preparing', 'ready']; // الطلب قائم: لم يُدفع كله ولم يُلغ
const touch = () => bus.emit('kds');

function userName(id) { if (!id) return null; const u = session.hostUsers().find(x => x.id === id); return u ? (u.name || u.username || null) : null; }
function getOrder(db, id) {
  const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(String(id || ''));
  if (!o) throw new ErpError('NO_ORDER', 'الطلب غير موجود');
  return o;
}
function mustLive(ctx, o) {
  if (!session.inBranch(ctx.sess, o.branch_id)) throw new ErpError('FORBIDDEN_BRANCH', 'لا تعمل على هذا الفرع');
  if (LIVE.indexOf(o.status) < 0) throw new ErpError('BAD_STATUS', 'هذا الطلب ' + (STATUS[o.status] || o.status));
}
// أقدم طلب قائم على طاولة (أو null إن كانت حرة)
function openOrderOnTable(db, tableId, exceptId) {
  return db.prepare("SELECT id FROM orders WHERE table_id = ? AND status IN ('open','sent','preparing','ready')" + (exceptId ? ' AND id <> ?' : '') + ' ORDER BY opened_at LIMIT 1').get(...(exceptId ? [tableId, exceptId] : [tableId])) || null;
}
const itemsOf = (db, orderId) => db.prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY line, rowid').all(orderId)
  .map(i => Object.assign(i, { addons: parse(i.addons, []) || [], combo: parse(i.combo, []) || [] }));

// الطلب كما يُعرض: بنوده وإجمالياته (الكلي وغير المدفوع)
function orderView(db, o) {
  if (!o) return null;
  const items = itemsOf(db, o.id);
  const live = items.filter(i => i.status !== 'cancelled');
  const unpaid = live.filter(i => !i.sale_id);
  const t = o.table_id ? db.prepare('SELECT name FROM tables WHERE id = ?').get(o.table_id) : null;
  // تقسيم بالتساوي جارٍ على هذا الطلب: عدد أقساطه وكم دُفع منها
  const sp = db.prepare("SELECT json_extract(attrs, '$.split.of') AS n, COUNT(*) AS c FROM sales WHERE order_id = ? AND type = 'sale' AND status = 'paid' AND json_extract(attrs, '$.split.of') IS NOT NULL GROUP BY n ORDER BY n DESC LIMIT 1").get(o.id);
  // أقساط «تقسيم بالتساوي» المدفوعة تُخصم من غير المدفوع ما دام في الطلب بند غير مدفوع (بنوده لا تُوسم إلا بآخر قسم)
  const splitPaid = sp ? (Number(db.prepare("SELECT COALESCE(SUM(total),0) AS s FROM sales WHERE order_id = ? AND type = 'sale' AND status = 'paid' AND json_extract(attrs, '$.split.of') IS NOT NULL").get(o.id).s) || 0) : 0;
  const sizeSt = db.prepare('SELECT name FROM product_sizes WHERE id = ?');
  return Object.assign({}, o, {
    typeLabel: TYPES[o.type] || o.type, statusLabel: STATUS[o.status] || o.status, table_name: t ? t.name : null, split: sp ? { of: sp.n, paid: sp.c } : null,
    items: items.map(i => Object.assign(i, { statusLabel: ITEM_STATUS[i.status] || i.status, lineTotal: round2(i.qty * i.unit_price), size_name: i.size_id ? (sizeSt.get(i.size_id) || {}).name || null : null,
      combo: (parse(i.combo, []) || []).map(c => { const p = db.prepare('SELECT name FROM products WHERE id = ?').get(c.product_id); return Object.assign({}, c, { name: p ? p.name : null, size_name: c.size_id ? (sizeSt.get(c.size_id) || {}).name || null : null }); }) })),
    total: round2(live.reduce((s, i) => s + i.qty * i.unit_price, 0) + (o.delivery_fee || 0)),
    unpaid_total: unpaid.length ? round2(Math.max(0, unpaid.reduce((s, i) => s + i.qty * i.unit_price, 0) - splitPaid)) : 0,
    paid_total: round2(live.filter(i => i.sale_id).reduce((s, i) => s + i.qty * i.unit_price, 0) + (unpaid.length ? splitPaid : 0)),
    n: live.length, nUnpaid: unpaid.length,
    by_name: userName(o.user_id), cancelled_by_name: userName(o.cancelled_by)
  });
}

// حالة الطلب تتبع بنوده القائمة: أقرب مرحلة لم تُنجز (جديد ← قيد التحضير ← جاهز) — ومدفوع حين دُفع آخر بند
function recomputeStatus(db, o, at) {
  const rows = db.prepare("SELECT status, sale_id FROM order_items WHERE order_id = ? AND status <> 'cancelled'").all(o.id);
  const active = rows.filter(r => !r.sale_id && r.status !== 'served');
  let st = o.status;
  if (rows.length && rows.every(r => r.sale_id)) st = 'paid';
  else if (active.some(r => r.status === 'new')) st = 'sent';
  else if (active.some(r => r.status === 'preparing')) st = 'preparing';
  else if (active.some(r => r.status === 'ready')) st = 'ready';
  else if (!rows.length && o.status !== 'open') st = 'cancelled'; // كل بنوده أُلغيت؛ وطلب أُنشئ للتو بلا بنود يبقى مفتوحاً
  else if (st === 'open') st = 'sent';
  if (st !== o.status) {
    db.prepare('UPDATE orders SET status = ?, ready_at = CASE WHEN ? = \'ready\' THEN COALESCE(ready_at, ?) ELSE ready_at END WHERE id = ?').run(st, st, at, o.id);
    o.status = st;
  }
  return st;
}

// بند جديد في طلب: يُتحقق من صنفه وخيارات المنيو منه لا مما أرسله الكاشير، وسعره منها
function buildItem(ctx, o, it) {
  const { db, sess } = ctx;
  const product = productMust(db, it.product_id);
  if (product.business_type !== o.business_type) throw new ErpError('OTHER_SECTION', 'الصنف «' + product.name + '» من قسم آخر');
  if (!product.active) throw new ErpError('INACTIVE', 'الصنف «' + product.name + '» موقوف');
  const qty = num(it.qty);
  if (!(qty > 0)) throw new ErpError('BAD_QTY', 'كمية غير صالحة للصنف «' + product.name + '»');
  const mods = recipes.resolveModifiers(ctx, product, it);
  let unitPrice = mods.unitPrice;
  if (it.price != null && it.price !== '' && Math.abs(num(it.price) - unitPrice) > 0.0049) {
    if (!session.can(sess.role, 'pos.priceEdit')) throw new ErpError('PRICE_FORBIDDEN', 'لا تملك صلاحية تعديل سعر البيع');
    unitPrice = num(it.price);
  }
  if (!(unitPrice >= 0)) throw new ErpError('BAD_PRICE', 'سعر غير صالح للصنف «' + product.name + '»');
  const discount = Math.max(0, num(it.discount));
  if (discount > sess.maxDiscount + 1e-9) throw new ErpError('DISCOUNT_LIMIT', 'خصم السطر تجاوز الحد المسموح (' + sess.maxDiscount + '%)');
  const station = product.category_id ? (db.prepare('SELECT station_id FROM categories WHERE id = ?').get(product.category_id) || {}).station_id : null;
  return { product, qty, unitPrice: round2(unitPrice), mods, note: str(it.note, 200), discount, station_id: station || null };
}
function insertItems(ctx, o, list, at) {
  const { db, sess } = ctx;
  let maxLine = db.prepare('SELECT COALESCE(MAX(line), 0) AS m FROM order_items WHERE order_id = ?').get(o.id).m;
  const ins = db.prepare('INSERT INTO order_items(id,order_id,line,product_id,name,size_id,qty,unit_price,addons,combo,note,station_id,status,discount,at,by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
  for (const b of list) {
    maxLine++;
    ins.run(uid(), o.id, maxLine, b.product.id, b.product.name, b.mods.size_id, round2(b.qty), b.unitPrice,
      b.mods.addons.length ? JSON.stringify(b.mods.addons) : null,
      b.mods.combo.length ? JSON.stringify(b.mods.combo) : null,
      b.note, b.station_id, 'new', b.discount, at, sess.uid);
  }
  return list.length;
}

// طلب يُدفع عنه: بنوده غير المدفوعة (كلها أو المختار منها) — تُبنى منها أسطر الفاتورة في services/sales
function payableOrder(ctx, a) {
  const { db, sess } = ctx;
  const o = getOrder(db, a.order_id);
  mustLive(ctx, o);
  const all = db.prepare("SELECT * FROM order_items WHERE order_id = ? AND status <> 'cancelled' AND sale_id IS NULL ORDER BY line, rowid").all(o.id);
  const want = Array.isArray(a.order_item_ids) && a.order_item_ids.length ? a.order_item_ids.map(String) : null;
  let rows = want ? all.filter(r => want.indexOf(r.id) >= 0) : all;
  if (!rows.length) throw new ErpError('BAD_STATUS', 'لا بنود غير مدفوعة في هذا الطلب');
  if (want && rows.length !== want.length) throw new ErpError('BAD_ORDER', 'من البنود المختارة ما دُفع أو أُلغي — حدّث الطلب واختر من جديد');
  // تقسيم الفاتورة بالتساوي على عدد الأشخاص: كل دفعة حصتها من كل بند (الكمية ÷ العدد)، وآخر دفعة تأخذ الباقي فلا يضيع كسر
  let split = null;
  const parts = parseInt(a.split_of, 10);
  if (!want && parts >= 2 && parts <= 20) {
    const paid = db.prepare("SELECT COUNT(*) AS c FROM sales WHERE order_id = ? AND type = 'sale' AND status = 'paid' AND json_extract(attrs, '$.split.of') = ?").get(o.id, parts).c;
    if (paid >= parts) throw new ErpError('BAD_STATUS', 'دُفعت كل أجزاء هذا الطلب');
    const part = paid + 1;
    rows = rows.map(r => Object.assign({}, r, { qty: part < parts ? r.qty / parts : r.qty - (parts - 1) * (r.qty / parts) }));
    split = { of: parts, part };
  }
  // رسوم التوصيل تُحصَّل مع الدفعة الأخيرة فقط: آخر قسم في التقسيم بالتساوي، أو الدفعة التي لا يبقى بعدها بند غير مدفوع
  const rest = all.filter(r => rows.indexOf(r) < 0);
  const full = split ? split.part >= split.of : !rest.length;
  return { order: o, rows, full, split };
}
// بعد الفاتورة: بنود الطلب المدفوعة تُوسم بها، والطلب يصير مدفوعاً حين لا يبقى فيه بند غير مدفوع
function markOrderPaid(db, sess, o, itemIds, saleId, at) {
  if (!itemIds.length) return;
  db.prepare("UPDATE order_items SET sale_id = ?, status = 'paid' WHERE id IN (SELECT value FROM json_each(?)) AND sale_id IS NULL AND status <> 'cancelled'").run(saleId, JSON.stringify(itemIds));
  recomputeStatus(db, o, at);
  db.prepare('UPDATE orders SET sale_id = ?, paid_at = COALESCE(paid_at, ?) WHERE id = ?').run(saleId, at, o.id);
  outbox(db, 'orders', o.id, 'update', { id: o.id, status: o.status, sale: saleId });
  audit(db, sess.uid, 'order.pay', 'orders', o.id, { number: o.number, sale: saleId, closed: o.status === 'paid' });
}
// فاتورة طلب أُلغيت: بنوده تعود غير مدفوعة جاهزة للدفع من جديد في طلبها (إن كان قائماً)
function unmarkOrderPaid(db, sess, orderId, saleId, at) {
  const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
  if (!o) return;
  db.prepare("UPDATE order_items SET sale_id = NULL, status = 'ready' WHERE sale_id = ?").run(saleId);
  recomputeStatus(db, o, at);
  db.prepare('UPDATE orders SET sale_id = NULL WHERE id = ? AND sale_id = ?').run(o.id, saleId);
  outbox(db, 'orders', o.id, 'update', { id: o.id, status: o.status });
  audit(db, sess.uid, 'order.unpay', 'orders', o.id, { number: o.number, sale: saleId });
}

// إلغاء بند كان قد بدأ تحضيره: مكونات وصفته خرجت فعلاً من المخزن — تُسجل هالكاً بسببه
function wastePrepared(ctx, o, it, reason, at) {
  const sales = require('./sales');
  const l = { product: productMust(ctx.db, it.product_id), qty: it.qty, qtyBase: it.qty, mods: { size_id: it.size_id, addons: parse(it.addons, []) || [], combo: parse(it.combo, []) || [] } };
  const needs = sales.stockNeeds(ctx, l, o.branch_id);
  if (!needs.length) return;
  require('./waste').post(ctx, { branch_id: o.branch_id, reason: 'order_cancel', note: reason + ' — ' + it.name + ' (طلب ' + o.number + ')', items: needs.map(n => ({ product_id: n.product.id, qty: n.qty, cost: n.product.cost })), at, ref_type: 'order_item' });
}

module.exports = {
  TYPES, STATUS, ITEM_STATUS, LIVE, orderView, payableOrder, markOrderPaid, unmarkOrderPaid,

  // ---------- أقسام المطبخ: كل تصنيف يُربط بقسم، فتُرسل طلبات أصنافه إلى شاشته ----------
  'stations.list': { need: 'catalog.read|kitchen.read|settings.read', fn(ctx) {
    return ctx.db.prepare('SELECT * FROM stations WHERE deleted_at IS NULL ORDER BY sort, name').all();
  } },
  'stations.save': { need: 'settings.write', fn(ctx, a) {
    const { db, sess } = ctx;
    const name = str(a.name, 60);
    if (!name) throw new ErpError('NAME_REQUIRED', 'اسم القسم إلزامي');
    const id = a.id ? String(a.id) : null;
    if (db.prepare('SELECT id FROM stations WHERE name = ? COLLATE NOCASE AND deleted_at IS NULL AND id <> ?').get(name, id || '')) throw new ErpError('DUP_NAME', 'يوجد قسم مطبخ بهذا الاسم');
    const rid = id || uid(), sort = parseInt(a.sort, 10) || 0;
    if (id) db.prepare('UPDATE stations SET name = ?, sort = ? WHERE id = ?').run(name, sort, id);
    else db.prepare('INSERT INTO stations(id,name,sort,at,by) VALUES(?,?,?,?,?)').run(rid, name, sort, now(), sess.uid);
    audit(db, sess.uid, id ? 'station.update' : 'station.create', 'stations', rid, { name });
    return db.prepare('SELECT * FROM stations WHERE id = ?').get(rid);
  } },
  'stations.remove': { need: 'settings.write', fn(ctx, a) {
    const { db, sess } = ctx;
    const id = String(a.id || '');
    const s = db.prepare('SELECT * FROM stations WHERE id = ? AND deleted_at IS NULL').get(id);
    if (!s) throw new ErpError('NO_STATION', 'قسم المطبخ غير موجود');
    db.transaction(() => {
      db.prepare('UPDATE stations SET deleted_at = ? WHERE id = ?').run(now(), id);
      db.prepare('UPDATE categories SET station_id = NULL WHERE station_id = ?').run(id);
    })();
    audit(db, sess.uid, 'station.delete', 'stations', id, { name: s.name });
    return { ok: true };
  } },

  // ---------- خريطة الطاولات: مناطق الفرع وطاولاته وحالة كل طاولة ----------
  'restaurant.map': { need: 'restaurant.read|pos.sell', fn(ctx, a) {
    const { db, sess } = ctx;
    const branchId = String(a.branch_id || '');
    if (!branchId) throw new ErpError('NO_BRANCH', 'اختر فرعاً');
    session.branchScope(sess, branchId, 'x');
    const areas = db.prepare('SELECT * FROM areas WHERE branch_id = ? AND deleted_at IS NULL ORDER BY sort, name').all(branchId);
    const tables = db.prepare('SELECT * FROM tables WHERE branch_id = ? AND deleted_at IS NULL ORDER BY sort, name').all(branchId);
    const live = db.prepare(`SELECT o.id, o.table_id, o.status, o.type, o.opened_at,
        (SELECT COALESCE(SUM(i.qty * i.unit_price), 0) FROM order_items i WHERE i.order_id = o.id AND i.status <> 'cancelled' AND i.sale_id IS NULL) AS unpaid
      FROM orders o WHERE o.branch_id = ? AND o.status IN ('open','sent','preparing','ready') AND o.table_id IS NOT NULL ORDER BY o.opened_at`).all(branchId);
    const byTable = {}; for (const o of live) if (!byTable[o.table_id]) byTable[o.table_id] = o; // أقدم طلب قائم
    const tv = (t) => { const o = byTable[t.id]; return { id: t.id, name: t.name, seats: t.seats, area_id: t.area_id, sort: t.sort, status: !o ? 'free' : (o.status === 'ready' ? 'ready' : 'busy'), order_id: o ? o.id : null, order_status: o ? o.status : null, unpaid: o ? round2(o.unpaid) : 0, type: o ? o.type : null }; };
    const known = {};
    for (const x of areas) known[x.id] = 1;
    return { areas: areas.map(x => Object.assign({}, x, { tables: tables.filter(t => t.area_id === x.id).map(tv) }))
      .concat(tables.some(t => !known[t.area_id]) ? [{ id: '', name: 'بلا منطقة', sort: 9999, tables: tables.filter(t => !known[t.area_id]).map(tv) }] : []) };
  } },
  'restaurant.areaSave': { need: 'restaurant.write', fn(ctx, a) {
    const { db, sess } = ctx;
    const branch = branchMust(db, a.branch_id);
    if (!session.inBranch(sess, branch.id)) throw new ErpError('FORBIDDEN_BRANCH', 'لا تعمل على هذا الفرع');
    const name = str(a.name, 60);
    if (!name) throw new ErpError('NAME_REQUIRED', 'اسم المنطقة إلزامي');
    const id = a.id ? String(a.id) : null, sort = parseInt(a.sort, 10) || 0, at = now();
    const rid = id || uid();
    if (id) db.prepare('UPDATE areas SET name = ?, sort = ? WHERE id = ? AND branch_id = ?').run(name, sort, id, branch.id);
    else db.prepare('INSERT INTO areas(id,branch_id,name,sort,at,by) VALUES(?,?,?,?,?,?)').run(rid, branch.id, name, sort, at, sess.uid);
    audit(db, sess.uid, id ? 'area.update' : 'area.create', 'areas', rid, { name, branch: branch.id });
    return db.prepare('SELECT * FROM areas WHERE id = ?').get(rid);
  } },
  'restaurant.areaRemove': { need: 'restaurant.write', fn(ctx, a) {
    const { db, sess } = ctx;
    const x = db.prepare('SELECT * FROM areas WHERE id = ? AND deleted_at IS NULL').get(String(a.id || ''));
    if (!x) throw new ErpError('NO_AREA', 'المنطقة غير موجودة');
    if (!session.inBranch(sess, x.branch_id)) throw new ErpError('FORBIDDEN_BRANCH', 'لا تعمل على هذا الفرع');
    if (db.prepare('SELECT COUNT(*) AS c FROM tables WHERE area_id = ? AND deleted_at IS NULL').get(x.id).c) throw new ErpError('IN_USE', 'في المنطقة طاولات — انقلها أو احذفها أولاً');
    db.prepare('UPDATE areas SET deleted_at = ? WHERE id = ?').run(now(), x.id);
    audit(db, sess.uid, 'area.delete', 'areas', x.id, { name: x.name });
    return { ok: true };
  } },
  'restaurant.tableSave': { need: 'restaurant.write', fn(ctx, a) {
    const { db, sess } = ctx;
    const branch = branchMust(db, a.branch_id);
    if (!session.inBranch(sess, branch.id)) throw new ErpError('FORBIDDEN_BRANCH', 'لا تعمل على هذا الفرع');
    const name = str(a.name, 40);
    if (!name) throw new ErpError('NAME_REQUIRED', 'اسم الطاولة إلزامي');
    const id = a.id ? String(a.id) : null;
    if (db.prepare('SELECT id FROM tables WHERE branch_id = ? AND name = ? COLLATE NOCASE AND deleted_at IS NULL AND id <> ?').get(branch.id, name, id || '')) throw new ErpError('DUP_NAME', 'يوجد طاولة بهذا الاسم في الفرع');
    const areaId = a.area_id ? String(a.area_id) : null;
    if (areaId && !db.prepare('SELECT id FROM areas WHERE id = ? AND branch_id = ? AND deleted_at IS NULL').get(areaId, branch.id)) throw new ErpError('NO_AREA', 'المنطقة غير موجودة في هذا الفرع');
    const sort = parseInt(a.sort, 10) || 0, seats = Math.max(0, parseInt(a.seats, 10) || 0), at = now();
    const rid = id || uid();
    if (id) db.prepare('UPDATE tables SET name = ?, area_id = ?, seats = ?, sort = ? WHERE id = ? AND branch_id = ?').run(name, areaId, seats, sort, id, branch.id);
    else db.prepare('INSERT INTO tables(id,branch_id,area_id,name,seats,sort,at,by) VALUES(?,?,?,?,?,?,?,?)').run(rid, branch.id, areaId, name, seats, sort, at, sess.uid);
    audit(db, sess.uid, id ? 'table.update' : 'table.create', 'tables', rid, { name, branch: branch.id });
    return db.prepare('SELECT * FROM tables WHERE id = ?').get(rid);
  } },
  'restaurant.tableRemove': { need: 'restaurant.write', fn(ctx, a) {
    const { db, sess } = ctx;
    const t = db.prepare('SELECT * FROM tables WHERE id = ? AND deleted_at IS NULL').get(String(a.id || ''));
    if (!t) throw new ErpError('NO_TABLE', 'الطاولة غير موجودة');
    if (!session.inBranch(sess, t.branch_id)) throw new ErpError('FORBIDDEN_BRANCH', 'لا تعمل على هذا الفرع');
    if (openOrderOnTable(db, t.id)) throw new ErpError('IN_USE', 'لهذه الطاولة طلب قائم — لا تُحذف');
    db.prepare('UPDATE tables SET deleted_at = ? WHERE id = ?').run(now(), t.id);
    audit(db, sess.uid, 'table.delete', 'tables', t.id, { name: t.name });
    return { ok: true };
  } },

  // ---------- الطلبات ----------
  'orders.create': { need: 'pos.sell', fn(ctx, a) {
    const { db, sess } = ctx;
    const branch = branchMust(db, a.branch_id);
    if (!session.inBranch(sess, branch.id)) throw new ErpError('FORBIDDEN_BRANCH', 'لا تعمل على هذا الفرع');
    const type = String(a.type || '');
    if (!TYPES[type]) throw new ErpError('BAD_TYPE', 'نوع الطلب غير معروف');
    if (!a.business_type) throw new ErpError('NO_PROFESSION', 'اختر القسم أولاً');
    let tableId = null;
    if (type === 'dine_in') {
      tableId = a.table_id ? String(a.table_id) : null;
      const t = tableId ? db.prepare('SELECT * FROM tables WHERE id = ? AND deleted_at IS NULL').get(tableId) : null;
      if (!t || t.branch_id !== branch.id) throw new ErpError('NO_TABLE', 'اختر طاولة لهذا الفرع');
      if (openOrderOnTable(db, tableId)) throw new ErpError('TABLE_BUSY', 'لهذه الطاولة طلب قائم — ادفعه أو انقله أو ألغه أولاً');
    } else if (a.table_id) throw new ErpError('BAD_TYPE', 'الطاولة لطلبات الصالة فقط');
    const custName = str(a.customer_name, 160), phone = str(a.customer_phone, 40), address = str(a.address, 300);
    if (type === 'delivery' && (!custName || !phone)) throw new ErpError('NEED_CUSTOMER', 'طلب التوصيل يحتاج اسم العميل وهاتفه');
    const at = now(), id = uid(), number = nextNumber(db, 'order', branch.id, 'O');
    const built = Array.isArray(a.items) && a.items.length ? a.items.map(it => buildItem(ctx, { business_type: String(a.business_type) }, it)) : [];
    const res = db.transaction(() => {
      db.prepare(`INSERT INTO orders(id,number,seq,device_id,branch_id,type,table_id,status,persons,customer_id,customer_name,customer_phone,address,user_id,note,delivery_fee,total,opened_at,business_type)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .run(id, number, nextSeq(db), deviceId(db), branch.id, type, tableId, 'open', parseInt(a.persons, 10) || null, a.customer_id ? String(a.customer_id) : null, custName || null, phone || null, address || null,
          sess.uid, str(a.note, 500), Math.max(0, round2(num(a.delivery_fee))), 0, at, String(a.business_type));
      if (built.length) {
        insertItems(ctx, { id, business_type: String(a.business_type) }, built, at);
        db.prepare("UPDATE orders SET status = 'sent', sent_at = ? WHERE id = ?").run(at, id);
      }
      outbox(db, 'orders', id, 'insert', { id, number, branch_id: branch.id, type, sent: !!built.length });
      audit(db, sess.uid, 'order.create', 'orders', id, { number, type, table: tableId, items: built.length });
      return { id };
    })();
    touch();
    return orderView(db, getOrder(db, res.id));
  } },
  // إضافة بنود إلى طلب قائم وإرسالها للمطبخ: الجديد منها يظهر فوراً على شاشته حتى لو كان الطلب قيد التحضير
  'orders.send': { need: 'pos.sell', fn(ctx, a) {
    const { db, sess } = ctx;
    const o = getOrder(db, a.id);
    mustLive(ctx, o);
    const inItems = Array.isArray(a.items) ? a.items : [];
    if (!inItems.length || inItems.length > 200) throw new ErpError('BAD_ITEMS', 'أدخل من بند إلى 200 بند');
    const built = inItems.map(it => buildItem(ctx, o, it));
    const at = now();
    db.transaction(() => {
      insertItems(ctx, o, built, at);
      db.prepare('UPDATE orders SET sent_at = COALESCE(sent_at, ?) WHERE id = ?').run(at, o.id);
      recomputeStatus(db, o, at);
      audit(db, sess.uid, 'order.send', 'orders', o.id, { number: o.number, items: built.length });
    })();
    touch();
    return orderView(db, getOrder(db, o.id));
  } },
  'orders.get': { need: 'pos.sell|sales.read|kitchen.read', fn(ctx, a) {
    const o = getOrder(ctx.db, a.id);
    if (!session.inBranch(ctx.sess, o.branch_id)) throw new ErpError('FORBIDDEN_BRANCH', 'لا تعمل على هذا الفرع');
    return orderView(ctx.db, o);
  } },
  // الطلبات القائمة لفرع (لقائمة «الطلبات المفتوحة» في الكاشير): صالة وسفري وتوصيل لم تُدفع
  'orders.list': { need: 'pos.sell|sales.read', fn(ctx, a) {
    const { db, sess } = ctx;
    const sc = session.branchScope(sess, a.branch_id, 'o.branch_id');
    const w = [sc.sql || '1 = 1'], args = sc.args.slice();
    const st = a.status ? [].concat(a.status) : LIVE;
    w.push('o.status IN (' + st.map(() => '?').join(',') + ')'); args.push.apply(args, st.map(String));
    if (a.type) { w.push('o.type = ?'); args.push(String(a.type)); }
    if (a.business_type) { w.push('o.business_type = ?'); args.push(String(a.business_type)); }
    const total = db.prepare('SELECT COUNT(*) AS c FROM orders o LEFT JOIN tables t ON t.id = o.table_id WHERE ' + w.join(' AND ')).get(...args).c;
    const { limit, offset } = page(a, 100, 500);
    const rows = db.prepare(`SELECT o.*, t.name AS table_name,
        (SELECT COALESCE(SUM(i.qty * i.unit_price), 0) FROM order_items i WHERE i.order_id = o.id AND i.status <> 'cancelled' AND i.sale_id IS NULL) AS unpaid,
        (SELECT COUNT(*) FROM order_items i WHERE i.order_id = o.id AND i.status <> 'cancelled' AND i.sale_id IS NULL) AS nUnpaid,
        (SELECT COUNT(*) FROM order_items i WHERE i.order_id = o.id AND i.status <> 'cancelled') AS n
      FROM orders o LEFT JOIN tables t ON t.id = o.table_id WHERE ${w.join(' AND ')} ORDER BY o.opened_at DESC LIMIT ? OFFSET ?`).all(...args, limit, offset);
    return { rows: rows.map(r => Object.assign(r, { typeLabel: TYPES[r.type] || r.type, statusLabel: STATUS[r.status] || r.status, unpaid: round2(r.unpaid), by_name: userName(r.user_id) })), limit, total };
  } },
  'orders.update': { need: 'pos.sell', fn(ctx, a) {
    const { db, sess } = ctx;
    const o = getOrder(db, a.order_id);
    mustLive(ctx, o);
    const sets = [], vals = [];
    if (a.persons !== undefined) { sets.push('persons = ?'); vals.push(parseInt(a.persons, 10) || null); }
    if (a.note !== undefined) { sets.push('note = ?'); vals.push(str(a.note, 500) || null); }
    if (a.customer_name !== undefined) { sets.push('customer_name = ?'); vals.push(str(a.customer_name, 160) || null); }
    if (a.customer_phone !== undefined) { sets.push('customer_phone = ?'); vals.push(str(a.customer_phone, 40) || null); }
    if (a.address !== undefined) { sets.push('address = ?'); vals.push(str(a.address, 300) || null); }
    if (a.customer_id !== undefined) { sets.push('customer_id = ?'); vals.push(a.customer_id ? String(a.customer_id) : null); }
    if (a.delivery_fee !== undefined) { sets.push('delivery_fee = ?'); vals.push(Math.max(0, round2(num(a.delivery_fee)))); }
    if (!sets.length) return orderView(db, o);
    vals.push(o.id);
    db.prepare('UPDATE orders SET ' + sets.join(', ') + ' WHERE id = ?').run(...vals);
    audit(db, sess.uid, 'order.update', 'orders', o.id, { number: o.number, fields: sets.length });
    return orderView(db, getOrder(db, o.id));
  } },
  // نقل طلب صالة إلى طاولة أخرى حرة (كرهُ، أو انضمام ضيوف إلى طاولة أكبر)
  'orders.transfer': { need: 'pos.sell', fn(ctx, a) {
    const { db, sess } = ctx;
    const o = getOrder(db, a.order_id);
    mustLive(ctx, o);
    if (o.type !== 'dine_in') throw new ErpError('BAD_TYPE', 'ينقل طلب الصالة فقط');
    const t = db.prepare('SELECT * FROM tables WHERE id = ? AND deleted_at IS NULL').get(String(a.table_id || ''));
    if (!t || t.branch_id !== o.branch_id) throw new ErpError('NO_TABLE', 'الطاولة غير موجودة في هذا الفرع');
    const busy = openOrderOnTable(db, t.id, o.id);
    if (busy) throw new ErpError('TABLE_BUSY', 'الطاولة الهدف لها طلب قائم');
    const from = o.table_id;
    db.prepare('UPDATE orders SET table_id = ? WHERE id = ?').run(t.id, o.id);
    audit(db, sess.uid, 'order.transfer', 'orders', o.id, { number: o.number, from, to: t.id });
    return orderView(db, getOrder(db, o.id));
  } },
  // إلغاء بند: قبل الإرسال حر. وبعده بسبب، وبموافقة مدير إن كان كاشيراً.
  // وما كان قد بدأ تحضيره تُسجل مكونات وصفته هالكاً — فقد خرجت من المخزن فعلاً
  'orders.cancelItem': { need: 'pos.sell', fn(ctx, a) {
    const { db, sess } = ctx;
    const o = getOrder(db, a.order_id);
    mustLive(ctx, o);
    const it = db.prepare('SELECT * FROM order_items WHERE id = ? AND order_id = ?').get(String(a.item_id || ''), o.id);
    if (!it) throw new ErpError('NO_ITEM', 'بند الطلب غير موجود');
    if (it.status === 'cancelled') throw new ErpError('ALREADY_CANCEL', 'هذا البند ملغي');
    if (it.sale_id) throw new ErpError('BAD_STATUS', 'هذا البند مدفوع — يُرجع كمرتجع');
    const sent = o.status !== 'open';
    const reason = str(a.reason, 200);
    if (sent && !reason) throw new ErpError('REASON_REQUIRED', 'اكتب سبب الإلغاء');
    const appr = sent ? approvals.require(ctx, 'cancel', a) : null;
    const at = now();
    db.transaction(() => {
      db.prepare("UPDATE order_items SET status = 'cancelled', cancel_reason = ?, cancelled_at = ? WHERE id = ?").run(reason || 'إلغاء قبل الإرسال', at, it.id);
      if (it.status === 'preparing' || it.status === 'ready') wastePrepared(ctx, o, it, 'إلغاء بعد بدء التحضير: ' + reason, at);
      recomputeStatus(db, o, at);
      approvals.consume(db, appr, 'order_item', it.id);
      audit(db, sess.uid, 'order.cancelItem', 'orders', o.id, Object.assign({ number: o.number, item: it.name, reason, prepared: it.status !== 'new' }, appr ? { approved_by: appr.approved_by } : {}));
    })();
    touch();
    return orderView(db, getOrder(db, o.id));
  } },
  // إلغاء الطلب كله (ما لم يُدفع من بنوده)
  'orders.cancel': { need: 'pos.sell', fn(ctx, a) {
    const { db, sess } = ctx;
    const o = getOrder(db, a.order_id);
    mustLive(ctx, o);
    const rows = db.prepare("SELECT * FROM order_items WHERE order_id = ? AND status <> 'cancelled' AND sale_id IS NULL").all(o.id);
    // طلب صالة فُتح بلمس الطاولة ولم يُرسل فيه شيء: يُلغى (بلا سبب ولا موافقة) فتتحرر طاولته
    if (!rows.length && o.status !== 'open') throw new ErpError('BAD_STATUS', 'لا بنود غير مدفوعة في هذا الطلب');
    const sent = o.status !== 'open';
    const reason = str(a.reason, 300);
    if (sent && !reason) throw new ErpError('REASON_REQUIRED', 'اكتب سبب الإلغاء');
    const appr = sent ? approvals.require(ctx, 'cancel', a) : null;
    const at = now();
    db.transaction(() => {
      for (const it of rows) {
        db.prepare("UPDATE order_items SET status = 'cancelled', cancel_reason = ?, cancelled_at = ? WHERE id = ?").run(reason || 'إلغاء قبل الإرسال', at, it.id);
        if (it.status === 'preparing' || it.status === 'ready') wastePrepared(ctx, o, it, 'إلغاء الطلب بعد بدء التحضير: ' + reason, at);
      }
      db.prepare("UPDATE orders SET status = 'cancelled', cancel_reason = ?, cancelled_by = ?, cancelled_at = ? WHERE id = ?").run(reason || 'إلغاء قبل الإرسال', sess.uid, at, o.id);
      approvals.consume(db, appr, 'order', o.id);
      outbox(db, 'orders', o.id, 'update', { id: o.id, status: 'cancelled' });
      audit(db, sess.uid, 'order.cancel', 'orders', o.id, Object.assign({ number: o.number, items: rows.length, reason }, appr ? { approved_by: appr.approved_by } : {}));
    })();
    touch();
    return orderView(db, getOrder(db, o.id));
  } },
  // الفاتورة المبدئية (قبل الدفع): ما طُلب وقيمته من غير أن يكون فاتورة
  'orders.precheck': { need: 'pos.sell|sales.read', fn(ctx, a) {
    const o = getOrder(ctx.db, a.order_id);
    if (!session.inBranch(ctx.sess, o.branch_id)) throw new ErpError('FORBIDDEN_BRANCH', 'لا تعمل على هذا الفرع');
    return require('./receipt').buildPrecheck(ctx, orderView(ctx.db, o));
  } },

  // ---------- شاشة المطبخ ----------
  'kds.state': { need: 'kitchen.read', fn(ctx, a) {
    const { db, sess } = ctx;
    const kd = settings.get(db, 'kds');
    const sc = session.branchScope(sess, a.branch_id, 'o.branch_id');
    const args = sc.args.slice();
    let sql = "SELECT o.* FROM orders o WHERE " + (sc.sql || '1 = 1') + " AND o.status IN ('sent','preparing','ready')";
    if (a.station_id) {
      sql += " AND EXISTS (SELECT 1 FROM order_items i WHERE i.order_id = o.id AND i.station_id = ? AND i.status IN ('new','preparing','ready'))";
      args.push(String(a.station_id));
    }
    sql += ' ORDER BY o.sent_at, o.opened_at';
    const stations = db.prepare('SELECT id, name FROM stations WHERE deleted_at IS NULL ORDER BY sort, name').all();
    const stName = {}; for (const s of stations) stName[s.id] = s.name;
    const orders = db.prepare(sql).all(...args).map(o => kdsOrder(ctx, o, kd, a.station_id ? String(a.station_id) : null, stName)).filter(Boolean);
    return { now: now(), warnMin: kd.warnMin, alarmMin: kd.alarmMin, sound: !!kd.sound, orders, stations, station_id: a.station_id || '', counts: { new: orders.filter(o => o.col === 'new').length, preparing: orders.filter(o => o.col === 'preparing').length, ready: orders.filter(o => o.col === 'ready').length } };
  } },
  'kds.start': { need: 'kitchen.act', fn(ctx, a) { return kdsAct(ctx, a, 'preparing'); } },
  'kds.ready': { need: 'kitchen.act', fn(ctx, a) { return kdsAct(ctx, a, 'ready'); } },
  'kds.served': { need: 'kitchen.act', fn(ctx, a) { return kdsAct(ctx, a, 'served'); } },
  // نافذة المطبخ المنفصلة (توضع على شاشة ثانية): تُفتح لجلسة النافذة التي طلبتها وتتحدث حالتها من الخلفية
  'kds.openWindow': { need: 'kitchen.read', fn(ctx, a) { return require('../index').openKds(ctx, a); } }
};

// تغيير حالة بنود طلب على شاشة المطبخ: من حالة إلى حالة (ولكل بند قائم في الطلب أو المختار منه)
function kdsAct(ctx, a, to) {
  const { db, sess } = ctx;
  const o = getOrder(db, a.order_id);
  if (!session.inBranch(sess, o.branch_id)) throw new ErpError('FORBIDDEN_BRANCH', 'لا تعمل على هذا الفرع');
  const allowed = to === 'preparing' ? ['new'] : to === 'ready' ? ['new', 'preparing'] : ['ready'];
  const rows = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(o.id)
    .filter(r => allowed.indexOf(r.status) >= 0 && !r.sale_id && (!Array.isArray(a.item_ids) || !a.item_ids.length || a.item_ids.map(String).indexOf(r.id) >= 0));
  if (!rows.length) throw new ErpError('BAD_STATUS', 'لا بنود في حالة تسمح بهذا التغيير');
  const at = now();
  db.transaction(() => {
    const st = db.prepare('UPDATE order_items SET status = ? WHERE id = ?');
    for (const r of rows) st.run(to, r.id);
    recomputeStatus(db, o, at);
    outbox(db, 'orders', o.id, 'update', { id: o.id, status: o.status, items: rows.length });
    audit(db, sess.uid, 'kds.' + to, 'orders', o.id, { number: o.number, items: rows.length });
  })();
  touch();
  return orderView(db, getOrder(db, o.id));
}

// الطلب كما يُعرض على شاشة المطبخ: بنوده القائمة بمحطتها ومؤقته ومرتبته (طبيعي · تحذير · تأخر متأخر)
function kdsOrder(ctx, o, kd, stationId, stName) {
  const { db } = ctx;
  let items = db.prepare("SELECT i.*, c.name AS category_name FROM order_items i JOIN products p ON p.id = i.product_id LEFT JOIN categories c ON c.id = p.category_id WHERE i.order_id = ? AND i.status IN ('new','preparing','ready') ORDER BY i.line, i.rowid").all(o.id);
  if (stationId) items = items.filter(i => i.station_id === stationId);
  if (!items.length) return null;
  const t = now(), since = o.sent_at || o.opened_at;
  const min = Math.max(0, Math.floor((t - since) / 60000));
  const level = (m) => m >= kd.alarmMin ? 'alarm' : m >= kd.warnMin ? 'warn' : 'ok';
  let lv = 'ok';
  for (const i of items) { const l = level(min); if (l === 'alarm' || (l === 'warn' && lv !== 'alarm')) lv = l; }
  const col = items.some(i => i.status === 'new') ? 'new' : items.some(i => i.status === 'preparing') ? 'preparing' : 'ready';
  const tb = o.table_id ? db.prepare('SELECT name FROM tables WHERE id = ?').get(o.table_id) : null;
  const sizeSt = db.prepare('SELECT name FROM product_sizes WHERE id = ?');
  return { id: o.id, number: o.number, type: o.type, typeLabel: TYPES[o.type] || o.type, table_name: tb ? tb.name : null, persons: o.persons,
    customer_name: o.customer_name, address: o.address, note: o.note, since, minutes: min, level: lv, col, status: o.status,
    items: items.map(i => ({ id: i.id, name: i.name, size: i.size_id ? (sizeSt.get(i.size_id) || {}).name || null : null, qty: round2(i.qty),
      addons: (parse(i.addons, []) || []).map(x => x.name).filter(Boolean), combo: (parse(i.combo, []) || []).map(x => x.name).filter(Boolean),
      note: i.note, status: i.status, statusLabel: ITEM_STATUS[i.status] || i.status, station: stName[i.station_id] || null, category: i.category_name, line: i.line })) };
}

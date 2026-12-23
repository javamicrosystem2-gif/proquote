'use strict';
// التقارير: كلها تقرأ السجلات الإلحاقية (المبيعات المسددة فقط، والملغاة مستبعدة بحكم حالتها)
const { ErpError } = require('../db');
const session = require('../session');
const { num, str, round2, page, dayRange, parseDay, localDateStr } = require('./common');
const fs = require('fs');

// نطاق موحّد: مدفوعة، بين تاريخين، وفرع اختياري — والوسائط بترتيب مواضعها في الاستعلام.
// جلسة محدودة الفروع (مدير فرع) لا ترى إلا فروعها حين لم يُختر فرع
function range(ctx, a) {
  const r = dayRange(a.from, a.to);
  const branch = a.branch_id ? String(a.branch_id) : null;
  const sc = session.branchScope(ctx && ctx.sess, branch, 's.branch_id');
  const scope = !branch && sc.sql ? ' AND ' + sc.sql : '';
  return { a: r.a, b: r.b, aDay: r.aDay, bDay: r.bDay, branch, days: Math.round((parseDay(r.bDay) - parseDay(r.aDay)) / 86400000) + 1,
    cond: "s.status = 'paid' AND s.at >= ? AND s.at <= ?" + (branch ? ' AND s.branch_id = ?' : '') + scope,
    scope, args: (branch ? [r.a, r.b, branch] : [r.a, r.b]).concat(!branch ? sc.args : []) };
}
// شرط نطاق على جدول آخر (alias.column) بنفس قواعد النطاق: فرع مختار أو فروع الجلسة
function scopeOf(ctx, a, col) {
  const sc = session.branchScope(ctx && ctx.sess, a && a.branch_id, col);
  return sc.sql ? { sql: ' AND ' + sc.sql, args: sc.args.slice() } : { sql: '', args: [] };
}
const r2 = (rows) => rows.map(x => { for (const k of ['v', 'total', 'cost', 'profit', 'qty', 'amount', 'value', 'tax', 'discount', 'margin', 'returns', 'sales', 'foodCost']) if (x[k] != null) x[k] = round2(x[k]); return x; });
// اسم الكاشير من مستخدمي البرنامج؛ فإن لم يُعرف أُشير إليه بعلمته (unknown) لعرض الواجهة عبارة مفهومة بدل المعرّف الخام
function userNames(db, rows, key) {
  const session = require('../session'), us = session.hostUsers();
  for (const r of rows) { r.rawId = r[key] || null; r.name = r.rawId ? (us.find(u => u.id === r.rawId) || {}).name || null : null; r.label = r.name || r.rawId || ''; r.unknown = !r.name; }
  return rows;
}
const userName = (id) => { const u = require('../session').hostUsers().find(x => x.id === id); return u ? (u.name || u.username || null) : null; };
// أسطر الفاتورة بأصل منتجها: سطر مكوّن الوجبة التابع يُنسب إلى صنف وجبته (فيُحسب ربحها من مكوناتها)
const ITEM_JOIN = "JOIN sale_items si ON si.sale_id = s.id LEFT JOIN sale_items par ON par.id = json_extract(si.attrs, '$.parent') JOIN products p ON p.id = COALESCE(par.product_id, si.product_id)";
const ITEM_QTY = "SUM(CASE WHEN json_extract(si.attrs, '$.combo') = 1 THEN 0 ELSE si.qty END)";
const ITEM_QTYB = "SUM(CASE WHEN json_extract(si.attrs, '$.combo') = 1 THEN 0 ELSE si.qty_base END)";
function toCsv(rows, columns) {
  const q = (v) => { const s = String(v == null ? '' : v); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  return '\uFEFF' + [columns.map(c => q(c.label)).join(',')].concat(rows.map(r => columns.map(c => q(r[c.key])).join(','))).join('\r\n');
}

module.exports = {
  // لوحة المدير: بطاقات ورسوم وتنبيهات لفترة وفرع (أو كل الفروع)
  'reports.dashboard': { need: 'reports.read', fn(ctx, a) {
    const { db, sess } = ctx;
    const R = range(ctx, a);
    const types = db.prepare(`SELECT s.type, COUNT(*) AS n, COALESCE(SUM(s.total),0) AS total, COALESCE(SUM(s.tax),0) AS tax, COALESCE(SUM(s.discount),0) AS discount
      FROM sales s WHERE ${R.cond} GROUP BY s.type`).all(...R.args);
    // الربح: أسطر المرتجع موجبة كما سُجلت — فتُخصم قيمتها وتكلفتها لا تُجمع
    const signed = (v) => `COALESCE(SUM(CASE WHEN s.type = 'return' THEN -(${v}) ELSE (${v}) END),0)`;
    const gross = db.prepare(`SELECT ${signed('si.line_total - si.qty_base * si.cost')} AS profit, ${signed('si.qty_base * si.cost')} AS cost
      FROM sale_items si JOIN sales s ON s.id = si.sale_id WHERE ${R.cond}`).get(...R.args);
    const pick = (rows, type, k) => (rows.find(x => x.type === type) || {})[k] || 0;
    const sales = pick(types, 'sale', 'total'), count = pick(types, 'sale', 'n'), ret = pick(types, 'return', 'total'), retCount = pick(types, 'return', 'n');
    const kpi = {
      sales: round2(sales), returns: round2(ret), net: round2(sales + ret), count, returnCount: retCount, avg: count ? round2(sales / count) : 0,
      tax: round2(pick(types, 'sale', 'tax') + pick(types, 'return', 'tax')), discount: round2(pick(types, 'sale', 'discount') + pick(types, 'return', 'discount')),
      profit: round2(gross.profit), cost: round2(gross.cost)
    };
    kpi.margin = kpi.net > 0 ? Math.round(kpi.profit / kpi.net * 1000) / 10 : 0;
    const expenses = require('./expenses')['expenses.summary'].fn(ctx, { from: R.aDay, to: R.bDay, branch_id: R.branch });
    // سلسلة زمنية: يومية حتى 62 يوماً (بزيادة أيام تقويمية فلا تُفسد التوقيت الصيفي)، ثم شهرية
    const series = [];
    if (R.days <= 62) {
      const rows = db.prepare(`SELECT date(s.at/1000,'unixepoch','localtime') AS d, s.type, COALESCE(SUM(s.total),0) AS v FROM sales s WHERE ${R.cond} GROUP BY d, s.type`).all(...R.args);
      const prof = db.prepare(`SELECT date(s.at/1000,'unixepoch','localtime') AS d, ${signed('si.line_total - si.qty_base * si.cost')} AS v FROM sale_items si JOIN sales s ON s.id = si.sale_id WHERE ${R.cond} GROUP BY d`).all(...R.args);
      const map = {}, pm = {};
      for (const r of rows) (map[r.d] = map[r.d] || {})[r.type] = (map[r.d][r.type] || 0) + r.v;
      for (const r of prof) pm[r.d] = r.v;
      const y0 = Number(R.aDay.slice(0, 4)), m0 = Number(R.aDay.slice(5, 7)) - 1, d0 = Number(R.aDay.slice(8, 10));
      for (let i = 0; i < R.days; i++) {
        const d = localDateStr(new Date(y0, m0, d0 + i)), m = map[d] || {};
        series.push({ label: d.slice(5), sale: round2(m.sale || 0), return: round2(m.return || 0), profit: round2(pm[d] || 0) });
      }
    } else {
      const rows = db.prepare(`SELECT strftime('%Y-%m', s.at/1000, 'unixepoch', 'localtime') AS d, s.type, COALESCE(SUM(s.total),0) AS v FROM sales s WHERE ${R.cond} GROUP BY d, s.type`).all(...R.args);
      const map = {}; for (const r of rows) (map[r.d] = map[r.d] || {})[r.type] = r.v;
      for (const d of Object.keys(map).sort()) series.push({ label: d, sale: round2(map[d].sale || 0), return: round2(map[d].return || 0), profit: 0 });
    }
    const saleCond = R.cond + " AND s.type = 'sale'";
    const byBranch = r2(db.prepare(`SELECT s.branch_id AS id, COALESCE(b.name, '؟') AS label, COUNT(*) AS n, COALESCE(SUM(s.total),0) AS v FROM sales s LEFT JOIN branches b ON b.id = s.branch_id WHERE ${saleCond} GROUP BY s.branch_id ORDER BY v DESC`).all(...R.args));
    const byCategory = r2(db.prepare(`SELECT COALESCE(c.name, 'بدون تصنيف') AS label, COALESCE(SUM(si.line_total),0) AS v FROM sale_items si JOIN sales s ON s.id = si.sale_id
      LEFT JOIN products p ON p.id = si.product_id LEFT JOIN categories c ON c.id = p.category_id WHERE ${saleCond} GROUP BY p.category_id ORDER BY v DESC LIMIT 8`).all(...R.args));
    const topItems = r2(db.prepare(`SELECT si.name AS label, COALESCE(SUM(si.qty),0) AS qty, COALESCE(SUM(si.line_total),0) AS v FROM sale_items si JOIN sales s ON s.id = si.sale_id WHERE ${saleCond} GROUP BY si.product_id ORDER BY v DESC LIMIT 10`).all(...R.args));
    const byHour = r2(db.prepare(`SELECT strftime('%H', s.at/1000, 'unixepoch', 'localtime') AS label, COUNT(*) AS n, COALESCE(SUM(s.total),0) AS v FROM sales s WHERE ${saleCond} GROUP BY label ORDER BY label`).all(...R.args));
    const byPayment = r2(db.prepare(`SELECT p.method AS label, COALESCE(SUM(p.amount),0) AS v FROM sale_payments p JOIN sales s ON s.id = p.sale_id WHERE ${R.cond} GROUP BY p.method ORDER BY v DESC`).all(...R.args));
    const byUser = userNames(db, r2(db.prepare(`SELECT s.by AS id, COUNT(*) AS n, COALESCE(SUM(s.total),0) AS v FROM sales s WHERE ${saleCond} GROUP BY s.by ORDER BY v DESC LIMIT 8`).all(...R.args)), 'id');
    const stock = require('./stock');
    const low = stock['stock.lowStock'].fn(ctx, { branch_id: R.branch }).count;
    const near = stock['stock.nearExpiry'].fn(ctx, { branch_id: R.branch });
    const openShifts = db.prepare("SELECT sh.id, sh.number, sh.opened_at, b.name AS branch_name FROM shifts sh LEFT JOIN branches b ON b.id = sh.branch_id WHERE sh.status = 'open' ORDER BY sh.opened_at").all();
    const voids = db.prepare(`SELECT s.number, s.total, s.void_at, s.void_reason, s.by FROM sales s WHERE s.void_at >= ? AND s.void_at <= ? ${R.branch ? 'AND s.branch_id = ?' : ''}${R.scope} ORDER BY s.void_at DESC LIMIT 10`).all(...R.args);
    // تذكير الجرد الدوري: لكل فرع كم يوماً مضى على آخر جرد — وبعد المدة المضبوطة يصير مستحقاً
    const countRows = [];
    const reminder = Number(require('./settings').get(db, 'general').countReminderDays) || 0;
    if (reminder > 0) {
      const cs = session.branchScope(sess, null, 'b.id');
      const brs = db.prepare('SELECT b.id, b.name FROM branches b WHERE b.deleted_at IS NULL' + (cs.sql ? ' AND ' + cs.sql : '') + ' ORDER BY b.code').all(...cs.args);
      for (const b of brs) {
        const tracked = db.prepare("SELECT COUNT(*) AS c FROM stock_moves WHERE branch_id = ? AND reason IN ('purchase','opening','adjust_in')").get(b.id).c;
        if (!tracked) continue; // فرع لم يدخله مخزون بعد
        const last = db.prepare('SELECT MAX(applied_at) AS t FROM stock_counts WHERE branch_id = ?').get(b.id).t;
        const age = last ? Math.floor((Date.now() - last) / 86400000) : null;
        if (age === null || age >= reminder) countRows.push({ id: b.id, name: b.name, last, age, days: reminder });
      }
    }
    return { kpi, expenses: expenses.total, series, byBranch, byCategory, topItems, byHour, byPayment, byUser,
      alerts: { lowStock: low, nearExpiry: near.count, expired: near.expired, openShifts: openShifts.length, voids: voids.length, countDue: countRows.length },
      lowRows: stock['stock.lowStock'].fn(ctx, { branch_id: R.branch, limit: 6 }).rows, nearRows: near.rows.slice(0, 6), openShiftRows: openShifts.slice(0, 6), voidRows: voids, countRows,
      from: R.aDay, to: R.bDay };
  } },

  // تقرير المبيعات مجمّعاً: باليوم أو الشهر أو الساعة أو الصنف أو التصنيف أو الكاشير أو الفرع أو طريقة الدفع أو العميل —
  // وبمرشحات الصنف والتصنيف ونوع الطلب (صالة/سفري/توصيل) والطاولة
  'reports.sales': { need: 'reports.read', fn(ctx, a) {
    const { db } = ctx;
    const R = range(ctx, a);
    const g = String(a.group_by || 'day');
    const items = g === 'item' || g === 'category';
    const G = {
      day: ["date(s.at/1000,'unixepoch','localtime')", ''], month: ["strftime('%Y-%m', s.at/1000, 'unixepoch', 'localtime')", ''], hour: ["strftime('%H', s.at/1000, 'unixepoch', 'localtime')", ''],
      item: ['p.name', ITEM_JOIN], category: ["COALESCE(c.name, 'بدون تصنيف')", ITEM_JOIN],
      cashier: ['COALESCE(s.by, \'\')', ''], branch: ['COALESCE(b.name, \'\')', 'LEFT JOIN branches b ON b.id = s.branch_id'],
      payment: ['p.method', 'JOIN sale_payments p ON p.sale_id = s.id'], customer: ["COALESCE(c.name, 'بدون عميل')", 'LEFT JOIN customers c ON c.id = s.customer_id']
    }[g];
    if (!G) throw new ErpError('BAD_GROUP', 'تجميع غير معروف');
    // مرشح الصنف/التصنيف يقيس مبيعات ما يطابقه من أسطر الفواتير لا الفاتورة كلها (وسطر مكوّن الوجبة يُنسب لوجبته):
    // على الأسطر حين يكون التجميع بالأسطر، وعلى أسطر الفواتير حين يكون بالوقت أو الكاشير أو الفرع أو العميل
    const cond = [], cargs = [];
    if (a.product_id) { cond.push('COALESCE(par.product_id, si.product_id) = ?'); cargs.push(String(a.product_id)); }
    if (a.category_id) { cond.push('p.category_id = ?'); cargs.push(String(a.category_id)); }
    let join = G[1], extra = '', exArgs = [];
    if (cond.length) {
      if (g === 'payment') throw new ErpError('BAD_GROUP', 'لا يُجمع بالطريقة مع مرشح صنف أو تصنيف');
      if (join.indexOf('sale_items si') < 0) join = join + ' ' + ITEM_JOIN;
      extra = ' AND ' + cond.join(' AND '); exArgs = cargs;
    }
    if (g === 'category') join += ' LEFT JOIN categories c ON c.id = p.category_id';
    if (a.order_type) { extra += ' AND s.order_type = ?'; exArgs.push(String(a.order_type)); }
    if (a.table_id) { extra += ' AND s.table_id = ?'; exArgs.push(String(a.table_id)); }
    const args = R.args.concat(exArgs, a.user_id && g !== 'cashier' ? [String(a.user_id)] : []);
    const userExtra = a.user_id && g !== 'cashier' ? ' AND s.by = ?' : '';
    const typeCond = a.type === 'sale' || a.type === 'return' ? ' AND s.type = ?' : '';
    if (typeCond) args.push(a.type);
    const order = ' ORDER BY ' + (g === 'day' || g === 'month' || g === 'hour' ? 'label' : 'total DESC');
    let rows;
    if (items) {
      rows = db.prepare(`SELECT ${G[0]} AS label, COUNT(DISTINCT s.id) AS count, COALESCE(${ITEM_QTY},0) AS qty, COALESCE(SUM(si.line_total),0) AS total, COALESCE(SUM(si.qty_base * si.cost),0) AS cost
        FROM sales s ${join} WHERE ${R.cond}${extra}${userExtra}${typeCond} GROUP BY ${G[0]}${order}`).all(...args);
      for (const r of rows) r.profit = round2(r.total - r.cost);
    } else if (cond.length) {
      rows = db.prepare(`SELECT ${G[0]} AS label, COUNT(DISTINCT s.id) AS count, COALESCE(SUM(si.line_total),0) AS total FROM sales s ${join} WHERE ${R.cond}${extra}${userExtra}${typeCond} GROUP BY ${G[0]}${order}`).all(...args);
    } else {
      rows = db.prepare(`SELECT ${G[0]} AS label, COUNT(*) AS count, COALESCE(SUM(s.total),0) AS total FROM sales s ${join} WHERE ${R.cond}${extra}${userExtra}${typeCond} GROUP BY ${G[0]}${order}`).all(...args);
    }
    if (g === 'cashier') userNames(db, rows, 'label');
    if (g === 'payment') for (const r of rows) r.label = ({ cash: 'نقدي', card: 'بطاقة', wallet: 'محفظة إلكترونية', instapay: 'InstaPay', credit: 'آجل', other: 'أخرى' })[r.label] || r.label;
    return { rows: r2(rows), group: g, from: R.aDay, to: R.bDay, total: round2(rows.reduce((s, r) => s + r.total, 0)), count: rows.reduce((s, r) => s + r.count, 0) };
  } },

  'reports.movements': { need: 'stock.read', fn(ctx, a) {
    const stock = require('./stock');
    const res = stock['stock.moves'].fn(ctx, { branch_id: a.branch_id, product_id: a.product_id, reason: a.reason, from: a.from, to: a.to, limit: a.limit, page: a.page, business_type: a.business_type });
    const { db } = ctx;
    const r = dayRange(a.from, a.to), args = [r.a, r.b];
    let bf = '';
    if (a.branch_id) { bf = ' AND m.branch_id = ?'; args.push(String(a.branch_id)); }
    if (a.business_type) { bf += ' AND m.product_id IN (SELECT id FROM products WHERE business_type = ?)'; args.push(String(a.business_type)); } // حركات القسم المفتوح
    res.summary = r2(db.prepare(`SELECT m.reason AS reason, COUNT(*) AS n, COALESCE(SUM(CASE WHEN m.qty > 0 THEN m.qty ELSE 0 END),0) AS qty_in, COALESCE(SUM(CASE WHEN m.qty < 0 THEN -m.qty ELSE 0 END),0) AS qty_out
      FROM stock_moves m WHERE m.at >= ? AND m.at <= ?${bf} GROUP BY m.reason ORDER BY n DESC`).all(...args));
    return res;
  } },

  'reports.purchases': { need: 'purchasing.read', fn(ctx, a) {
    const rows = require('./purchasing')['purchasing.list'].fn(ctx, { branch_id: a.branch_id, supplier_id: a.supplier_id, from: a.from, to: a.to, limit: a.limit || 1000, page: 1 }).rows;
    const { db } = ctx;
    const args = [String(a.from || '').slice(0, 10) || '0000-01-01', String(a.to || '').slice(0, 10) || '9999-12-31'];
    const bf = scopeOf(ctx, a, 'p.branch_id');
    const t = db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(p.subtotal),0) AS subtotal, COALESCE(SUM(p.discount),0) AS discount, COALESCE(SUM(p.tax),0) AS tax, COALESCE(SUM(p.total),0) AS total, COALESCE(SUM(p.paid),0) AS paid
      FROM purchases p WHERE p.void_at IS NULL AND p.date >= ? AND p.date <= ?${bf.sql}`).get(...args, ...bf.args);
    const bySupplier = r2(db.prepare(`SELECT COALESCE(s.name, 'بدون مورد') AS label, COUNT(*) AS n, COALESCE(SUM(p.total),0) AS v FROM purchases p LEFT JOIN suppliers s ON s.id = p.supplier_id
      WHERE p.void_at IS NULL AND p.date >= ? AND p.date <= ?${bf.sql} GROUP BY p.supplier_id ORDER BY v DESC LIMIT 50`).all(...args, ...bf.args));
    return { rows, totals: r2([t])[0], bySupplier };
  } },
  'reports.supplierBalances': { need: 'purchasing.read', fn(ctx, a) {
    return require('./purchasing')['purchasing.suppliers'].fn(ctx, a);
  } },
  'reports.expenses': { need: 'expenses.read', fn(ctx, a) {
    const s = require('./expenses')['expenses.summary'].fn(ctx, a);
    const rows = require('./expenses')['expenses.list'].fn(ctx, { branch_id: a.branch_id, from: a.from, to: a.to, category_id: a.category_id, limit: 2000 }).rows;
    return Object.assign(s, { rows });
  } },
  'reports.shifts': { need: 'shifts.read', fn(ctx, a) {
    return require('./shifts')['shifts.list'].fn(ctx, { branch_id: a.branch_id, limit: a.limit || 500 });
  } },
  'reports.stock': { need: 'stock.read', fn(ctx, a) { return require('./stock')['stock.valuation'].fn(ctx, a); } },

  'reports.vat': { need: 'reports.read', fn(ctx, a) {
    const { db } = ctx;
    const R = range(ctx, a);
    const s = db.prepare(`SELECT s.type, COALESCE(SUM(s.tax),0) AS tax, COALESCE(SUM(s.total),0) AS total, COALESCE(SUM(s.subtotal - s.discount),0) AS net FROM sales s WHERE ${R.cond} GROUP BY s.type`).all(...R.args);
    const args = [R.aDay, R.bDay];
    const bf = scopeOf(ctx, a, 'p.branch_id');
    const p = db.prepare('SELECT COALESCE(SUM(p.tax),0) AS tax, COALESCE(SUM(p.subtotal - p.discount),0) AS net FROM purchases p WHERE p.void_at IS NULL AND p.date >= ? AND p.date <= ?' + bf.sql).get(...args, ...bf.args);
    const sale = s.find(x => x.type === 'sale') || {}, ret = s.find(x => x.type === 'return') || {};
    const outTax = round2((sale.tax || 0) + (ret.tax || 0));
    return { salesTax: outTax, purchasesTax: round2(p.tax), netTax: round2(outTax - p.tax), salesNet: round2((sale.net || 0) + (ret.net || 0)), purchasesNet: round2(p.net), from: R.aDay, to: R.bDay };
  } },
  'reports.customers': { need: 'customers.read', fn(ctx, a) {
    const rows = ctx.db.prepare(`SELECT c.id, c.name, c.phone, COALESCE((SELECT SUM(debit) - SUM(credit) FROM customer_ledger WHERE customer_id = c.id),0) AS v
      FROM customers c WHERE c.deleted_at IS NULL ORDER BY v DESC`).all();
    return { rows: rows.filter(r => Math.abs(r.v) > 0.004).map(r => Object.assign(r, { v: round2(r.v) })), total: round2(rows.reduce((s, r) => s + r.v, 0)) };
  } },

  // هامش الربح لكل صنف في فترة: بيعه ومرتجعه وتكلفة ما بيع وهامشه، ونسبة تكلفة الطعام من وصفته الآن
  'reports.margins': { need: 'reports.read', fn(ctx, a) {
    const { db } = ctx;
    const r = dayRange(a.from, a.to);
    const sc = scopeOf(ctx, a, 's.branch_id');
    const f = [], fa = [];
    if (a.business_type) { f.push('p.business_type = ?'); fa.push(String(a.business_type)); }
    if (a.category_id) { f.push('p.category_id = ?'); fa.push(String(a.category_id)); }
    if (a.q) { f.push('(p.name LIKE ? ESCAPE \'\\\' OR p.sku LIKE ? ESCAPE \'\\\')'); const l = '%' + str(a.q, 60).replace(/[%_]/g, '\\$&') + '%'; fa.push(l, l); }
    const fs2 = f.length ? ' AND ' + f.join(' AND ') : '';
    const rows = db.prepare(`SELECT p.id, p.name, p.sku, p.unit, p.price, p.tax_rate, p.cost AS avg_cost, p.kind, c.name AS category_name,
        COALESCE(SUM(CASE WHEN s.type = 'sale' THEN si.line_total ELSE 0 END),0) AS sales,
        COALESCE(SUM(CASE WHEN s.type = 'return' THEN si.line_total ELSE 0 END),0) AS ret,
        COALESCE(SUM(CASE WHEN json_extract(si.attrs, '$.combo') = 1 THEN 0 WHEN s.type = 'sale' THEN si.qty ELSE -si.qty END),0) AS qty,
        COALESCE(SUM(CASE WHEN s.type = 'sale' THEN si.qty_base * si.cost ELSE -(si.qty_base * si.cost) END),0) AS cost
      FROM sale_items si JOIN sales s ON s.id = si.sale_id LEFT JOIN sale_items par ON par.id = json_extract(si.attrs, '$.parent')
      JOIN products p ON p.id = COALESCE(par.product_id, si.product_id) LEFT JOIN categories c ON c.id = p.category_id
      WHERE s.status = 'paid' AND s.at >= ? AND s.at <= ?${sc.sql}${fs2} GROUP BY p.id ORDER BY sales DESC`).all(r.a, r.b, ...sc.args, ...fa);
    const recipes = require('./recipes');
    for (const x of rows) {
      const rec = recipes.findRecipe(db, x.id, null, null, null);
      x.recipe_cost = rec ? recipes.costOf(db, rec).cost : null; // تكلفة الوصفة الآن (بأسعار شراء اليوم)
      x.returns = round2(x.ret); x.net = round2(x.sales - x.ret); x.profit = round2(x.net - x.cost);
      x.margin = x.net > 0 ? Math.round(x.profit / x.net * 1000) / 10 : 0;
      const ex = recipes.priceExTax(db, x.price, x.tax_rate);
      x.food_cost = x.recipe_cost != null && ex > 0 ? Math.round(x.recipe_cost / ex * 1000) / 10 : null; // نسبة تكلفة الطعام = تكلفة الخامات ÷ سعر البيع بلا الضريبة
    }
    const t = rows.reduce((o, x) => ({ sales: o.sales + x.sales, ret: o.ret + x.ret, cost: o.cost + x.cost }), { sales: 0, ret: 0, cost: 0 });
    return { rows: r2(rows), totals: r2([Object.assign(t, { net: t.sales - t.ret, profit: t.sales - t.ret - t.cost })])[0], from: r.aDay, to: r.bDay };
  } },

  // الهالك في فترة: قيمة أسطره بسببه وبصنفه وبفرعه — وقائمة سجلاته
  'reports.waste': { need: 'wastes.read', fn(ctx, a) {
    const { db } = ctx;
    const r = dayRange(a.from, a.to);
    const sc = scopeOf(ctx, a, 'w.branch_id');
    const args = [r.a, r.b].concat(sc.args);
    const waste = require('./waste');
    const byReason = db.prepare(`SELECT w.reason AS id, COALESCE(SUM(l.qty * l.cost),0) AS v, COUNT(DISTINCT w.id) AS n, COALESCE(SUM(l.qty),0) AS qty FROM wastes w JOIN waste_lines l ON l.waste_id = w.id
      WHERE w.at >= ? AND w.at <= ?${sc.sql} GROUP BY w.reason ORDER BY v DESC`).all(...args).map(x => Object.assign(r2([x])[0], { label: waste.REASONS[x.id] || x.id }));
    const byProduct = r2(db.prepare(`SELECT l.product_id AS id, p.name, p.sku, p.unit, COALESCE(SUM(l.qty),0) AS qty, COALESCE(SUM(l.qty * l.cost),0) AS v, COUNT(*) AS n FROM wastes w JOIN waste_lines l ON l.waste_id = w.id JOIN products p ON p.id = l.product_id
      WHERE w.at >= ? AND w.at <= ?${sc.sql} GROUP BY l.product_id ORDER BY v DESC LIMIT 300`).all(...args));
    const byBranch = r2(db.prepare(`SELECT COALESCE(b.name, '؟') AS label, COUNT(*) AS n, COALESCE(SUM(w.cost_total),0) AS v FROM wastes w LEFT JOIN branches b ON b.id = w.branch_id
      WHERE w.at >= ? AND w.at <= ?${sc.sql} GROUP BY w.branch_id ORDER BY v DESC`).all(...args));
    const list = waste['wastes.list'].fn(ctx, Object.assign({}, a, { limit: 500, page: 1 }));
    return { byReason, byProduct, byBranch, rows: list.rows, total: list.total, costTotal: list.costTotal, labels: waste.REASONS, reasons: waste.REASONS, from: r.aDay, to: r.bDay };
  } },

  // فروق الجرد: كل جرد بقيمة فرقه (ما نقص سالب وما زاد موجب) وأكبر بنوده فرقاً
  'reports.countVar': { need: 'counts.read', fn(ctx, a) {
    const { db } = ctx;
    const r = dayRange(a.from, a.to);
    const sc = scopeOf(ctx, a, 'c.branch_id');
    const args = [r.a, r.b].concat(sc.args);
    const rows = db.prepare(`SELECT c.id, c.number, c.status, c.note, c.at, c.applied_at, c.by, b.name AS branch_name,
        (SELECT COUNT(*) FROM stock_count_items i WHERE i.count_id = c.id) AS n,
        (SELECT COUNT(*) FROM stock_count_items i WHERE i.count_id = c.id AND ABS(i.counted_qty - i.system_qty) > 0.0001) AS n_var,
        (SELECT COALESCE(SUM(m.qty * m.cost),0) FROM stock_moves m WHERE m.ref_type = 'count' AND m.ref_id = c.id) AS value
      FROM stock_counts c LEFT JOIN branches b ON b.id = c.branch_id WHERE c.at >= ? AND c.at <= ?${sc.sql} ORDER BY c.at DESC LIMIT 500`).all(...args);
    const users = session.hostUsers();
    for (const x of rows) x.by_name = (users.find(u => u.id === x.by) || {}).name || null;
    const lines = r2(db.prepare(`SELECT i.count_id, c.number, p.id AS product_id, p.name, p.unit, p.sku, i.system_qty, i.counted_qty, (i.counted_qty - i.system_qty) AS diff,
        ((i.counted_qty - i.system_qty) * p.cost) AS v
      FROM stock_count_items i JOIN stock_counts c ON c.id = i.count_id JOIN products p ON p.id = i.product_id
      WHERE c.at >= ? AND c.at <= ?${sc.sql} AND ABS(i.counted_qty - i.system_qty) > 0.0001 ORDER BY ABS(i.counted_qty - i.system_qty) DESC LIMIT 300`).all(...args));
    return { rows: r2(rows), lines, total: round2(rows.reduce((s, x) => s + x.value, 0)), from: r.aDay, to: r.bDay };
  } },

  // الخصومات والإلغاءات والمرتجعات: بمن نفذها وبمن وافق عليها ولماذا
  'reports.discounts': { need: 'reports.read', fn(ctx, a) {
    const { db } = ctx;
    const r = dayRange(a.from, a.to);
    const sc = scopeOf(ctx, a, 's.branch_id'), ap = scopeOf(ctx, a, 'ap.branch_id');
    const users = session.hostUsers();
    const name = (id) => (users.find(u => u.id === id) || {}).name || null;
    const approvalsLib = require('./approvals');
    const approvals = db.prepare(`SELECT ap.* FROM approvals ap WHERE ap.at >= ? AND ap.at <= ?${ap.sql} ORDER BY ap.at DESC LIMIT 1000`).all(r.a, r.b, ...ap.args)
      .map(x => Object.assign(x, { actionLabel: approvalsLib.ACTION_LABELS[x.action] || x.action, requested_name: name(x.requested_by), approved_name: name(x.approved_by), used: !!x.used_at }));
    const voids = db.prepare(`SELECT s.id, s.number, s.total, s.type, s.void_at, s.void_reason, s.by, s.approval_id, s.order_type FROM sales s WHERE s.void_at >= ? AND s.void_at <= ?${sc.sql} ORDER BY s.void_at DESC LIMIT 1000`)
      .all(r.a, r.b, ...sc.args).map(x => Object.assign(x, { by_name: name(x.by), approved_by: null }));
    for (const v of voids) { const ar = v.approval_id ? approvals.find(x => x.id === v.approval_id) : null; v.approved_by = ar ? ar.approved_by : null; v.approved_name = ar ? ar.approved_name : null; }
    const returns = db.prepare(`SELECT s.id, s.number, s.ref_sale_id, s.total, s.at, s.by, s.note, s.approval_id, b.name AS branch_name FROM sales s LEFT JOIN branches b ON b.id = s.branch_id
      WHERE s.status = 'paid' AND s.type = 'return' AND s.at >= ? AND s.at <= ?${sc.sql} ORDER BY s.at DESC LIMIT 1000`).all(r.a, r.b, ...sc.args)
      .map(x => Object.assign(x, { by_name: name(x.by), approved_name: name(x.approval_id ? (approvals.find(y => y.id === x.approval_id) || {}).approved_by : null) }));
    const t = db.prepare(`SELECT COALESCE(SUM(s.discount),0) AS discount, COALESCE(SUM(s.total),0) AS total, COUNT(*) AS n FROM sales s WHERE ${range(ctx, a).cond} AND s.type = 'sale'`).get(...range(ctx, a).args);
    return { approvals, voids, returns, labels: approvalsLib.ACTION_LABELS,
      totals: r2([{ discount: t.discount, salesTotal: t.total, voids: voids.reduce((s, x) => s + x.total, 0), voidsCount: voids.length,
        returns: -returns.reduce((s, x) => s + x.total, 0), returnsCount: returns.length, approvedAmount: approvals.filter(x => x.used_at && x.amount != null).reduce((s, x) => s + x.amount, 0), approvalsCount: approvals.length }])[0],
      from: r.aDay, to: r.bDay };
  } },

  // الاستهلاك والفرق لكل مكوّن وفرع: فعلي = أول المدة + مشتريات + وارد − صادر − آخر المدة، ونظري = ما خصمته
  // الوصفات (والبيع) في الفترة، والفرق بينهما إلى جانب الهالك وفروق الجرد والتعديلات ليُفسَّر
  'reports.consumption': { need: 'stock.read|reports.read', fn(ctx, a) {
    const { db, sess } = ctx;
    const r = dayRange(a.from, a.to);
    const sc = session.branchScope(sess, a.branch_id, 'm.branch_id');
    const bf = sc.sql ? ' AND ' + sc.sql : '';
    const one = [r.a].concat(sc.args, [r.b], sc.args, [r.a, r.b], sc.args); // بترتيب مواضعها: أول المدة ثم آخرها ثم الفترة
    const f = [], fa = [];
    if (a.business_type) { f.push('p.business_type = ?'); fa.push(String(a.business_type)); }
    if (a.category_id) { f.push('p.category_id = ?'); fa.push(String(a.category_id)); }
    if (a.product_id) { f.push('p.id = ?'); fa.push(String(a.product_id)); }
    if (a.q) { f.push('(p.name LIKE ? ESCAPE \'\\\' OR p.sku LIKE ? ESCAPE \'\\\')'); const l = '%' + str(a.q, 60).replace(/[%_]/g, '\\$&') + '%'; fa.push(l, l); }
    const fs2 = f.length ? ' AND ' + f.join(' AND ') : '';
    // المكوّنات: ما دخل في وصفة، أو صنف معلَّم «مكوّن خام»، أو له حركة بيع (فقد بيع مباشرة) — أو كل متتبع بطلب صريح
    const kindSql = a.all ? 'p.track_stock = 1' : "(p.kind = 'ingredient' OR p.id IN (SELECT ingredient_id FROM recipe_lines rl JOIN recipes rc ON rc.id = rl.recipe_id WHERE rc.deleted_at IS NULL) OR EXISTS (SELECT 1 FROM stock_moves x WHERE x.product_id = p.id AND x.reason IN ('sale','sale_return','sale_void')))";
    const rows = db.prepare(`SELECT p.id AS product_id, p.name, p.sku, p.unit, p.cost, p.kind,
        COALESCE((SELECT SUM(m.qty) FROM stock_moves m WHERE m.product_id = p.id AND m.at < ?${bf}),0) AS opening,
        COALESCE((SELECT SUM(m.qty) FROM stock_moves m WHERE m.product_id = p.id AND m.at <= ?${bf}),0) AS closing,
        i.purchases, i.tin, i.tout, i.theo, i.waste, i.count_adj, i.adjust, i.opening_in
      FROM products p JOIN (
        SELECT m.product_id,
          SUM(CASE WHEN m.reason IN ('purchase','purchase_void') THEN m.qty ELSE 0 END) AS purchases,
          SUM(CASE WHEN m.reason = 'transfer_in' OR (m.reason = 'transfer_void' AND m.qty > 0) THEN m.qty ELSE 0 END) AS tin,
          SUM(CASE WHEN m.reason = 'transfer_out' OR (m.reason = 'transfer_void' AND m.qty < 0) THEN -m.qty ELSE 0 END) AS tout,
          SUM(CASE WHEN m.reason IN ('sale','sale_return','sale_void') THEN -m.qty ELSE 0 END) AS theo,
          SUM(CASE WHEN m.reason = 'waste' THEN -m.qty ELSE 0 END) AS waste,
          SUM(CASE WHEN m.reason = 'count' THEN m.qty ELSE 0 END) AS count_adj,
          SUM(CASE WHEN m.reason IN ('adjust_in','adjust_out') THEN m.qty ELSE 0 END) AS adjust,
          SUM(CASE WHEN m.reason = 'opening' THEN m.qty ELSE 0 END) AS opening_in
        FROM stock_moves m WHERE m.at >= ? AND m.at <= ?${bf} GROUP BY m.product_id
      ) i ON i.product_id = p.id
      WHERE p.deleted_at IS NULL AND ${kindSql}${fs2} ORDER BY p.name COLLATE NOCASE`).all(...one, ...fa);
    for (const x of rows) {
      // ما دخل في الفترة من رصيد افتتاحي دليل («رصيد أول المدة» مسجل متأخراً) يدخل مع المشتريات كي لا يظهر فرقاً كاذباً
      const purch = x.purchases + x.opening_in;
      x.actual = round2(x.opening + purch + x.tin - x.tout - x.closing); // ما خرج فعلاً من المخزن في الفترة
      x.diff = round2(x.actual - x.theo);
      x.value = round2(x.diff * x.cost);
      x.waste = round2(x.waste); x.count_adj = round2(x.count_adj); x.adjust = round2(x.adjust);
    }
    const sum = (k) => round2(rows.reduce((s, x) => s + x[k], 0));
    return { rows, totals: { actual: sum('actual'), theo: sum('theo'), diff: sum('diff'), waste: sum('waste'), count_adj: sum('count_adj'), adjust: sum('adjust'), value: sum('value') }, from: r.aDay, to: r.bDay };
  } },

  // تصدير تقرير إلى CSV (نافذة الحفظ كما في Excel وPDF — أو مجلد الفحص الآلي) — بترميز UTF-8 مع BOM ليُقرأ في إكسل بالعربية
  'reports.exportCsv': { need: 'reports.read', fn(ctx, a) {
    const columns = (Array.isArray(a.columns) ? a.columns : []).filter(c => c && c.key).map(c => ({ key: String(c.key), label: String(c.label || c.key) }));
    const rows = Array.isArray(a.rows) ? a.rows : [];
    if (!columns.length || !rows.length) throw new ErpError('EMPTY', 'لا بيانات للتصدير');
    const text = toCsv(rows, columns);
    const file = require('./exports').saveTarget(ctx, a.filename, 'csv', 'CSV');
    if (!file) return { saved: false };
    fs.writeFileSync(file, text, 'utf8');
    return { saved: true, path: file, rows: rows.length };
  } }
};

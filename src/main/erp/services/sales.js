'use strict';
// ============================================================
// المبيعات والكاشير — كل عملية بيع معاملة واحدة: لا تُسجَّل فاتورة ولا ينقص
// مخزون أحدهما دون الآخر. السجلات إلحاقية تحمل device_id و seq، والرصيد
// (مخزون وعميل) دائماً مجموع الحركات.
// في المطاعم: سطر البيع يحمل اختيارات المنيو (حجم وإضافات ووجبة)، والصنف ذو
// الوصفة تُخصم مكوناته بمقدار ما بيع منه ولا يُخصم هو — والدفع عن طلب
// (صالة أو سفري أو توصيل) يمر من هنا أيضاً، فيُوسم مدفوعاً بعد الفاتورة نفسها.
// ============================================================
const { ErpError, now, uid, outbox, audit, nextNumber, nextSeq, deviceId } = require('../db');
const session = require('../session');
const settings = require('./settings');
const recipes = require('./recipes');
const approvals = require('./approvals');
const { num, str, parse, round2, qtyOf, branchMust, productMust, postMove, allocateFefo, checkAllocation, page, dayRange } = require('./common');

const METHODS = ['cash', 'card', 'wallet', 'instapay', 'credit', 'other'];
const METHOD_LABELS = { cash: 'نقدي', card: 'بطاقة', wallet: 'محفظة إلكترونية', instapay: 'InstaPay', credit: 'آجل', other: 'أخرى' };
const bus = require('../bus');

// وصفة السطر: لحجمه إن كانت له، وإلا الوصفة العامة للصنف
function baseRecipe(db, l, branchId) {
  return recipes.findRecipe(db, l.product.id, l.mods.size_id, null, branchId) || recipes.findRecipe(db, l.product.id, null, null, branchId);
}
const prodRow = (db, id) => db.prepare('SELECT * FROM products WHERE id = ?').get(id);

// ما يحتاجه سطر البيع من المخزون بوحدة الصنف الأساس: وصفة الصنف (لحجمه)، ووصفات إضافاته،
// ومكونات وجبته (وصفة المكون أو هو إن لم تكن له وصفة) — أو الصنف نفسه إن لم تكن له وصفة ولا مكونات
function stockNeeds(ctx, l, branchId) {
  const { db } = ctx;
  const needs = [];
  if (!l.product) return needs;
  const addRecipe = (recipe, mult) => {
    if (!recipe) return;
    for (const rl of recipes.linesOf(db, recipe.id)) if (rl.factor != null) needs.push({ product: prodRow(db, rl.ingredient_id), qty: rl.qty * rl.factor * mult });
  };
  const base = baseRecipe(db, l, branchId);
  if (base) addRecipe(base, l.qtyBase);
  else if (!l.mods.combo.length && l.product.track_stock) needs.push({ product: l.product, qty: l.qtyBase, self: true });
  for (const ad of l.mods.addons) addRecipe(recipes.findRecipe(db, l.product.id, null, ad.id, branchId), l.qtyBase);
  for (const c of l.mods.combo) {
    const cp = prodRow(db, c.product_id);
    const crec = recipes.findRecipe(db, cp.id, c.size_id, null, branchId) || recipes.findRecipe(db, cp.id, null, null, branchId);
    if (crec) addRecipe(crec, l.qtyBase * c.qty);
    else if (cp.track_stock) needs.push({ product: cp, qty: l.qtyBase * c.qty });
  }
  return needs;
}

// تكلفة سطر البيع للوحدة: من وصفته ووصفات إضافاته بمتوسط شراء المكونات وقت البيع — أو متوسط شراء الصنف
// إن لم تكن له وصفة. مكونات الوجبة أسطر تابعة تحمل تكلفتها هي، فلا تُحسب على سطر الوجبة مرة ثانية
function unitCostOf(ctx, l, branchId) {
  const { db } = ctx;
  if (!l.product) return 0;
  const addonsCost = () => l.mods.addons.reduce((s, ad) => s + recipes.costOf(db, recipes.findRecipe(db, l.product.id, null, ad.id, branchId)).cost, 0);
  const base = baseRecipe(db, l, branchId);
  if (base) return round2(recipes.costOf(db, base).cost + addonsCost());
  if (l.mods.combo.length) return 0; // سعر الوجبة ثابت وتكلفتها على أسطر مكوناتها
  return round2((Number(l.product.cost) || 0) + addonsCost());
}
// تكلفة مكوّن وجبة للوحدة: من وصفته أو متوسط شرائه
function componentCost(ctx, c, branchId) {
  const { db } = ctx;
  const cp = prodRow(db, c.product_id);
  if (!cp) return 0;
  const crec = recipes.findRecipe(db, cp.id, c.size_id, null, branchId) || recipes.findRecipe(db, cp.id, null, null, branchId);
  return (crec ? recipes.costOf(db, crec).cost : (Number(cp.cost) || 0)) * (Number(c.qty) || 1);
}

// يحسب أسطر الفاتورة (وحدة × كمية × سعر − خصم السطر − خصم الفاتورة + الضريبة) بلا لمس المخزون.
// strict (تعليق السلة): خصم فوق الحد يُرفض فوراً. وفي البيع يتأخر: يعيد overLimit ليطلب موافقة المدير
function computeLines(ctx, a, refPrices, taxIncl, strict) {
  const { db, sess } = ctx;
  const tax = { pricesIncludeTax: typeof taxIncl === 'boolean' ? taxIncl : settings.get(db, 'tax').pricesIncludeTax };
  const items = Array.isArray(a.items) ? a.items : [];
  if (!items.length) throw new ErpError('EMPTY_SALE', 'السلة فارغة');
  if (items.length > 200) throw new ErpError('TOO_MANY', 'كثير من الأسطر في فاتورة واحدة');
  const approvableDisc = (session.APPROVABLE[sess.role] || []).indexOf('discount') >= 0;
  let overLimit = false;
  const demand = () => {
    if (!strict) return;
    throw new ErpError('DISCOUNT_LIMIT', approvableDisc ? 'الخصم فوق الحد المسموح (' + sess.maxDiscount + '%) يحتاج موافقة مدير' : 'الخصم تجاوز الحد المسموح (' + sess.maxDiscount + '%)',
      approvableDisc ? { needsApproval: true, action: 'discount' } : undefined);
  };
  const lines = [];
  const branchId = a.branch_id ? String(a.branch_id) : null;
  for (const it of items) {
    const product = productMust(db, it.product_id);
    // كل قسم مستقل: الفاتورة تبيع أصناف قسمها فقط
    if (a.business_type && product.business_type !== String(a.business_type)) throw new ErpError('OTHER_SECTION', 'الصنف «' + product.name + '» من قسم آخر');
    if (!product.active && !(refPrices && refPrices.has(product.id))) throw new ErpError('INACTIVE', 'الصنف «' + product.name + '» موقوف');
    const qty = num(it.qty);
    if (!(qty > 0)) throw new ErpError('BAD_QTY', 'كمية غير صالحة للصنف «' + product.name + '»');
    // وحدة البيع: الوحدة الأساس، أو وحدة معرفة للصنف (الكرتون = عدد قطع)، أو مساحة (م²) لمهن القص.
    // سعر الوحدة سعر المنيو (بحجمه وإضافاته) × معاملها، أو سعرها الخاص إن حُدد
    const mods = recipes.resolveModifiers(ctx, product, it);
    let factor = 1, unit = product.unit, unitPrice = it.area ? product.price : mods.unitPrice;
    if (it.area) { factor = 1; unit = it.unit ? str(it.unit, 30) : 'م²'; }
    else if (it.unit && it.unit !== product.unit) {
      const u = db.prepare('SELECT * FROM product_units WHERE product_id = ? AND name = ?').get(product.id, String(it.unit));
      if (!u) throw new ErpError('BAD_UNIT', 'وحدة غير معرفة للصنف «' + product.name + '»');
      factor = u.factor || 1; unit = u.name;
      unitPrice = u.price != null ? u.price : unitPrice * factor;
    }
    if (it.price != null && it.price !== '') {
      const p = num(it.price);
      // في المرتجع ودفع الطلب: السعر الأصلي مقبول بلا صلاحية تعديل السعر
      const refOk = !!(refPrices && refPrices.has(product.id) && refPrices.get(product.id).some(x => Math.abs(x - p) < 0.0049));
      if (Math.abs(p - unitPrice) > 0.0049) {
        if (!refOk && !a.from_order && !session.can(sess.role, 'pos.priceEdit')) throw new ErpError('PRICE_FORBIDDEN', 'لا تملك صلاحية تعديل سعر البيع');
        unitPrice = p;
      }
    }
    if (!(unitPrice >= 0)) throw new ErpError('BAD_PRICE', 'سعر غير صالح للصنف «' + product.name + '»');
    const discount = Math.max(0, num(it.discount));
    if (discount > sess.maxDiscount + 1e-9) { overLimit = true; demand(); }
    const gross = qty * unitPrice;
    lines.push({ product, qty, qtyBase: qty * factor, factor, unit, unitPrice, discount, gross, lineNet: gross * (1 - discount / 100),
      r: product.tax_rate / 100, attrs: it.attrs && typeof it.attrs === 'object' ? it.attrs : null, batch_id: it.batch_id || null, area: !!it.area,
      cost: Number(product.cost) || 0, mods, note: it.note ? str(it.note, 200) : '', order_item_id: it.order_item_id ? String(it.order_item_id) : null });
  }
  // رسوم التوصيل بند بلا صنف ولا مخزون (تُضريب بالنسبة الافتراضية)
  const fee = num(a.delivery_fee);
  if (fee > 0) {
    lines.push({ product: null, fee: true, qty: 1, qtyBase: 1, factor: 1, unit: '', unitPrice: fee, discount: 0, gross: fee, lineNet: fee,
      r: num(settings.get(db, 'tax').defaultRate) / 100, attrs: null, batch_id: null, area: false, cost: 0, mods: recipes.resolveModifiers(ctx, { id: '', name: '', price: 0 }, null), note: '', order_item_id: null });
  }
  const netSum = lines.reduce((s, l) => s + l.lineNet, 0);
  const orderDiscount = Math.max(0, Math.min(num(a.discount), netSum));
  if (netSum > 0 && (orderDiscount / netSum) * 100 > sess.maxDiscount + 1e-9) { overLimit = true; demand(); }
  let taxTotal = 0, total = 0;
  for (const l of lines) {
    const share = netSum > 0 ? l.lineNet / netSum : 0;
    const net = l.lineNet - orderDiscount * share;
    l.net = net;
    if (tax.pricesIncludeTax) { l.tax = net * l.r / (1 + l.r); l.lineTotal = net; }
    else { l.tax = net * l.r; l.lineTotal = net + l.tax; }
    taxTotal += l.tax; total += l.lineTotal;
    // تكلفة السطر من وصفته بمتوسط أسعار شراء مكوناته وقت البيع — فيصير الربح صحيحاً للأصناف المحضرة
    l.unitCost = unitCostOf(ctx, l, branchId);
  }
  return { lines, subtotal: round2(lines.reduce((s, l) => s + l.gross, 0)),
    discount: round2(lines.reduce((s, l) => s + l.gross - l.lineNet, 0) + orderDiscount), tax: round2(taxTotal), total: round2(total), overLimit };
}

// المدفوعات: تُدمج بالطريقة، ومجموعها يساوي الإجمالي (بفارق لا يتجاوز نصف قرش يُضاف للنقدي)
function normalizePayments(list, total) {
  const out = [], sign = total < 0 ? -1 : 1;
  for (const p of (Array.isArray(list) ? list : [])) {
    const method = METHODS.indexOf(String(p && p.method)) >= 0 ? String(p.method) : null;
    const amount = round2(Math.abs(num(p && p.amount)));
    if (!method || !(amount > 0)) continue;
    const same = out.find(x => x.method === method);
    if (same) same.amount = round2(same.amount + amount);
    else out.push({ method, amount, reference: p && p.reference ? str(p.reference, 100) : null });
  }
  const sum = round2(out.reduce((s, p) => s + p.amount, 0));
  const diff = round2(Math.abs(total) - sum);
  if (Math.abs(diff) > 0.5) throw new ErpError('PAYMENT_MISMATCH', 'مجموع المدفوع (' + sum + ') لا يساوي الإجمالي (' + round2(Math.abs(total)) + ')', { total: round2(Math.abs(total)), paid: sum });
  if (diff !== 0 && out.length) { const first = out.find(x => x.method === 'cash') || out[0]; first.amount = round2(first.amount + diff); }
  for (const p of out) p.amount = sign * p.amount;
  return out;
}

function ledger(db, e) {
  const id = uid();
  db.prepare('INSERT INTO customer_ledger(id,seq,device_id,customer_id,branch_id,kind,ref_type,ref_id,debit,credit,note,at,by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(id, nextSeq(db), deviceId(db), e.customer_id, e.branch_id || null, e.kind, e.ref_type || null, e.ref_id || null, round2(e.debit || 0), round2(e.credit || 0), e.note || null, e.at || now(), e.by || null);
  outbox(db, 'customer_ledger', id, 'insert', { id, customer_id: e.customer_id, debit: round2(e.debit || 0), credit: round2(e.credit || 0), at: e.at || now() });
  return id;
}

function userName(db, id) { if (!id) return null; const u = session.hostUsers().find(x => x.id === id); return u ? (u.name || u.username || null) : null; }

function view(db, id) {
  const s = db.prepare('SELECT * FROM sales WHERE id = ?').get(id);
  if (!s) throw new ErpError('NO_SALE', 'الفاتورة غير موجودة');
  s.attrs = parse(s.attrs, null);
  s.items = db.prepare('SELECT si.*, p.sku, bt.batch_no, bt.expiry_date FROM sale_items si LEFT JOIN products p ON p.id = si.product_id LEFT JOIN batches bt ON bt.id = si.batch_id WHERE si.sale_id = ? ORDER BY si.rowid').all(id)
    .map(i => Object.assign(i, { attrs: parse(i.attrs, null), addons: parse(i.addons, []) }));
  s.payments = db.prepare('SELECT * FROM sale_payments WHERE sale_id = ? ORDER BY rowid').all(id);
  s.customer_name = (db.prepare('SELECT name FROM customers WHERE id = ?').get(s.customer_id) || {}).name || null;
  s.branch_name = (db.prepare('SELECT name, code FROM branches WHERE id = ?').get(s.branch_id) || {}).name || null;
  s.by_name = userName(db, s.by);
  s.methodLabels = s.payments.map(p => METHOD_LABELS[p.method] || p.method);
  return s;
}

function createSale(ctx, a, isReturn) {
  const { db, sess } = ctx;
  // دفع طلب: الفرع من سجل الطلب نفسه إن لم يحدده الكاشير مع رقمه (الكاشير يدفع من لوح الطلب برقمه وحده)
  if (!isReturn && a.order_id && !a.branch_id) {
    const ob = db.prepare('SELECT branch_id FROM orders WHERE id = ?').get(String(a.order_id));
    if (ob && ob.branch_id) a = Object.assign({}, a, { branch_id: ob.branch_id });
  }
  const branch = branchMust(db, a.branch_id);
  if (!session.inBranch(sess, branch.id)) throw new ErpError('FORBIDDEN_BRANCH', 'لا تعمل على هذا الفرع');
  const pos = settings.get(db, 'pos'), gen = settings.get(db, 'general');
  // مرتجع الكاشير بموافقة مدير: لا يُنفَّذ إلا برمز موافقة سليم لعملية المرتجع
  const apprRet = isReturn ? approvals.require(ctx, 'return', a) : null;
  // أسعار الفاتورة الأصلية: تُقبل في المرتجع كما كانت — وطريقة احتساب الضريبة وقت البيع أيضاً،
  // فيرجع المرتجع بمبلغ الفاتورة الأصلية نفسه وإن تغيّر الإعداد بعدها
  let refPrices = null, taxIncl = settings.get(db, 'tax').pricesIncludeTax;
  if (isReturn && a.ref_sale_id) {
    const ref = db.prepare('SELECT * FROM sales WHERE id = ?').get(String(a.ref_sale_id));
    if (!ref) throw new ErpError('NO_SALE', 'الفاتورة الأصلية غير موجودة');
    refPrices = new Map();
    for (const r of db.prepare('SELECT product_id, unit_price FROM sale_items WHERE sale_id = ?').all(ref.id)) {
      if (!refPrices.has(r.product_id)) refPrices.set(r.product_id, []);
      refPrices.get(r.product_id).push(r.unit_price);
    }
    const ra = parse(ref.attrs, null);
    if (ra && typeof ra.taxInclusive === 'boolean') taxIncl = ra.taxInclusive;
  }
  // دفع طلب مطعم: بنوده المختارة تُبنى من سجل الطلب نفسه (سعره وأحجامه وإضافاته كما أُرسلت) لا مما أرسله الكاشير
  let ord = null, ordSplit = null;
  if (!isReturn && a.order_id) {
    const r = require('./restaurant').payableOrder(ctx, a);
    ord = r.order; ordSplit = r.split;
    if (String(branch.id) !== ord.branch_id) throw new ErpError('BAD_ORDER', 'الطلب يخص فرعاً آخر');
    a = Object.assign({}, a, { items: r.rows.map(rowItem), from_order: true, business_type: ord.business_type, delivery_fee: r.full ? ord.delivery_fee : a.delivery_fee });
    // بيانات عميل الطلب (اسم التوصيل أو عميله) تنتقل إلى فاتورته إن لم يحددها الكاشير
    if (!a.customer_id && ord.customer_id) a.customer_id = ord.customer_id;
    if (!a.customer_name && ord.customer_name) { a.customer_name = ord.customer_name; a.customer_phone = ord.customer_phone; }
    if (r.split) a = Object.assign({}, a, { attrs: Object.assign({}, a.attrs && typeof a.attrs === 'object' ? a.attrs : {}, { split: r.split }) }); // قسط من تقسيم بالتساوي
  }
  const c = computeLines(ctx, a, refPrices, taxIncl, false);
  // خصم فوق حد الكاشير: بموافقة مدير فعلاً (ولا موافقة لمن دوره لا يحتاجها)
  const apprDisc = c.overLimit ? approvals.require(ctx, 'discount', a) : null;
  const appr = apprDisc || apprRet;
  const sign = isReturn ? -1 : 1, total = sign * c.total;
  // المخزون: ما يحتاجه كل سطر (وصفاته أو هو) يُوزع على التشغيلات الأقرب صلاحية أولاً،
  // مع احتساب ما استهلكته أسطر سابقة من الفاتورة نفسها. المرتجع يعيد المكونات بلا تشغيلة
  const shortages = [], linePlans = [], used = {};
  c.lines.forEach(l => {
    const plans = [];
    for (const need of stockNeeds(ctx, l, branch.id)) {
      let alloc;
      if (isReturn) alloc = [{ batch_id: null, qty: need.qty }];
      else {
        alloc = allocateFefo(db, branch.id, need.product, need.qty, need.self ? l.batch_id : null);
        for (const al of alloc) {
          const k = need.product.id + '|' + (al.batch_id || '');
          const have = qtyOf(db, branch.id, need.product.id, al.batch_id) - (used[k] || 0);
          if (have + 1e-9 < al.qty) shortages.push({ product_id: need.product.id, name: need.product.name, need: round2(al.qty), have: round2(Math.max(0, have)) });
          used[k] = (used[k] || 0) + al.qty;
        }
      }
      plans.push({ need, alloc });
    }
    linePlans.push(plans);
  });
  if (shortages.length) {
    if (pos.negativeStock === 'block') throw new ErpError('NEGATIVE_STOCK', 'المخزون لا يكفي: ' + shortages.map(s => s.name).join('، '), { shortages });
    if (pos.negativeStock === 'warn' && !a.allowNegative) throw new ErpError('NEGATIVE_CONFIRM', 'المخزون لا يكفي لبعض الأصناف — هل تتابع بالسالب؟', { shortages });
  }
  const given = Array.isArray(a.payments) && a.payments.length ? a.payments : (a.method ? [{ method: a.method, amount: c.total }] : []);
  const pays = normalizePayments(given, total);
  let customerId = null;
  if (a.customer_id) { const cu = db.prepare('SELECT id, name FROM customers WHERE id = ? AND deleted_at IS NULL').get(String(a.customer_id)); if (cu) customerId = cu.id; }
  const needCustomer = !customerId && a.customer_name && str(a.customer_name, 160);
  const creditAmt = pays.filter(p => p.method === 'credit').reduce((s, p) => s + p.amount, 0);
  if (creditAmt !== 0 && !customerId && !needCustomer) throw new ErpError('CREDIT_NEEDS_CUSTOMER', 'البيع الآجل يحتاج اختيار عميل');
  // الوردية: المفتوحة على هذا الجهاز في هذا الفرع، أو وردية يحددها الطلب
  let shift = null;
  if (a.shift_id) {
    shift = db.prepare('SELECT * FROM shifts WHERE id = ?').get(String(a.shift_id));
    if (!shift || shift.status !== 'open' || shift.branch_id !== branch.id) throw new ErpError('NO_SHIFT', 'الوردية المغلقة أو تخص فرعاً آخر');
  } else shift = db.prepare("SELECT * FROM shifts WHERE branch_id = ? AND device_id = ? AND status = 'open' ORDER BY opened_at DESC").get(branch.id, deviceId(db)) || null;
  if (!shift && !isReturn && pos.requireShift) throw new ErpError('NO_SHIFT', 'افتح وردية أولاً');
  return db.transaction(() => {
    const id = uid(), at = now();
    // عميل سريع باسمه فقط (يُنشأ داخل المعاملة فلا يبقى إن فشلت)
    if (needCustomer) {
      const cid = uid();
      db.prepare('INSERT INTO customers(id,name,phone,business_type,at,by) VALUES(?,?,?,?,?,?)').run(cid, needCustomer, a.customer_phone ? str(a.customer_phone, 40) : null, a.business_type ? String(a.business_type) : null, at, sess.uid);
      outbox(db, 'customers', cid, 'insert', { id: cid, name: needCustomer });
      customerId = cid;
    }
    const number = isReturn ? nextNumber(db, 'return', branch.id, gen.returnPrefix) : nextNumber(db, 'sale', branch.id, gen.salePrefix);
    const paidAmt = round2(pays.reduce((s, p) => s + p.amount, 0));
    const cashPaid = pays.filter(p => p.method === 'cash').reduce((s, p) => s + p.amount, 0);
    const cashReceived = a.cash_received != null && a.cash_received !== '' ? num(a.cash_received) : null;
    const change = !isReturn && cashReceived != null && cashReceived > cashPaid ? round2(cashReceived - cashPaid) : 0;
    const feeAmt = num(a.delivery_fee) > 0 ? num(a.delivery_fee) : 0;
    db.prepare(`INSERT INTO sales(id,number,seq,device_id,branch_id,shift_id,user_id,customer_id,type,status,attrs,subtotal,discount,tax,total,paid,change,note,at,by,ref_sale_id,business_type,
        order_id,order_type,table_id,delivery_fee,approval_id)
      VALUES(@id,@number,@seq,@device_id,@branch_id,@shift_id,@user_id,@customer_id,@type,@status,@attrs,@subtotal,@discount,@tax,@total,@paid,@change,@note,@at,@by,@ref_sale_id,@business_type,
        @order_id,@order_type,@table_id,@delivery_fee,@approval_id)`)
      .run({ id, number, seq: nextSeq(db), device_id: deviceId(db), branch_id: branch.id, shift_id: shift ? shift.id : null, user_id: sess.uid, customer_id: customerId,
        type: isReturn ? 'return' : 'sale', status: 'paid',
        attrs: JSON.stringify(Object.assign({}, a.attrs && typeof a.attrs === 'object' && !Array.isArray(a.attrs) ? a.attrs : {}, { taxInclusive: !!taxIncl })),
        subtotal: sign * c.subtotal, discount: sign * c.discount, tax: sign * c.tax, total, paid: paidAmt, change, note: str(a.note, 500), at, by: sess.uid,
        ref_sale_id: isReturn && a.ref_sale_id ? String(a.ref_sale_id) : null, business_type: a.business_type ? String(a.business_type) : null,
        order_id: ord ? ord.id : null, order_type: ord ? ord.type : null, table_id: ord ? ord.table_id : null, delivery_fee: sign * feeAmt, approval_id: appr ? appr.id : null });
    const insItem = db.prepare('INSERT INTO sale_items(id,sale_id,product_id,name,qty,qty_base,unit,unit_price,cost,discount,tax,line_total,batch_id,attrs,size_id,addons,order_item_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
    c.lines.forEach((l, li) => {
      // سطر صنف متتبع بلا منيو ولا وصفة يُقسم على تشغيلاته كما كان (لكل جزء تشغيلته)
      const plans = linePlans[li] || [];
      const legacy = !!l.product && !l.mods.size_id && !l.mods.addons.length && !l.mods.combo.length && plans.length === 1 && plans[0].need.self;
      const parts = legacy ? plans[0].alloc : [{ batch_id: l.batch_id || null, qty: l.qtyBase }];
      let parentId = null;
      const name = l.product ? l.product.name + (l.mods.size_name ? ' — ' + l.mods.size_name : '') : 'رسوم توصيل';
      const attrs = Object.assign({}, l.attrs || {}, l.mods.size_name ? { size: l.mods.size_name } : {}, l.note ? { note: l.note } : {});
      parts.forEach((al, pi) => {
        const part = l.qtyBase > 0 ? al.qty / l.qtyBase : 0;
        const itemId = uid();
        if (pi === 0) parentId = itemId;
        insItem.run(itemId, id, l.product ? l.product.id : null, name, round2(part * l.qty), round2(al.qty), l.unit, l.unitPrice, l.unitCost, l.discount, round2(l.tax * part), round2(l.lineTotal * part), al.batch_id,
          Object.keys(attrs).length ? JSON.stringify(attrs) : null, l.mods.size_id, l.mods.addons.length ? JSON.stringify(l.mods.addons) : null, l.order_item_id || null);
        if (legacy) {
          // البيع ينقص المخزون والمرتجع يزيده
          postMove(db, { branch_id: branch.id, product_id: l.product.id, batch_id: isReturn ? (l.batch_id || null) : al.batch_id, qty: -sign * al.qty, cost: l.unitCost,
            reason: isReturn ? 'sale_return' : 'sale', ref_type: isReturn ? 'return' : 'sale', ref_id: id, at, by: sess.uid });
        }
      });
      // مكونات الوجبة: أسطر تابعة بلا سعر تحمل تكلفتها (فيصير ربح الوجبة من مكوناتها)
      for (const x of l.mods.combo) {
        const cp = prodRow(db, x.product_id);
        const sz = x.size_id ? db.prepare('SELECT name FROM product_sizes WHERE id = ?').get(x.size_id) : null;
        insItem.run(uid(), id, x.product_id, cp.name + (sz ? ' — ' + sz.name : ''), round2(l.qty * x.qty), round2(l.qtyBase * x.qty), cp.unit, 0, componentCost(ctx, x, branch.id), 0, 0, 0, null,
          JSON.stringify({ combo: true, parent: parentId, group: x.group }), x.size_id || null, null, l.order_item_id || null);
      }
      // حركات الوصفات: كل مكون بمقدار ما احتاجه السطر — البيع ينقصه والمرتجع يزيده
      if (!legacy) for (const p of plans) for (const al of p.alloc) {
        postMove(db, { branch_id: branch.id, product_id: p.need.product.id, batch_id: isReturn ? null : al.batch_id, qty: -sign * al.qty, cost: p.need.product.cost,
          reason: isReturn ? 'sale_return' : 'sale', ref_type: isReturn ? 'return' : 'sale', ref_id: id, at, by: sess.uid });
      }
    });
    const insPay = db.prepare('INSERT INTO sale_payments(id,sale_id,method,amount,reference) VALUES(?,?,?,?,?)');
    for (const p of pays) insPay.run(uid(), id, p.method, p.amount, p.reference);
    // رصيد العميل: الآجل يزيد عليه، ومرتجع «على الحساب» ينقص عنه
    if (customerId && creditAmt !== 0) {
      ledger(db, { customer_id: customerId, branch_id: branch.id, kind: isReturn ? 'return' : 'sale', ref_type: isReturn ? 'return' : 'sale', ref_id: id,
        debit: creditAmt > 0 ? creditAmt : 0, credit: creditAmt < 0 ? -creditAmt : 0, note: (isReturn ? 'مرتجع على الحساب ' : 'بيع آجل ') + number, at, by: sess.uid });
    }
    if (a.held_id) {
      db.prepare('DELETE FROM sale_items WHERE sale_id = ?').run(String(a.held_id));
      db.prepare("DELETE FROM sales WHERE id = ? AND status = 'held'").run(String(a.held_id));
    }
    // دفع طلب: بنوده المدفوعة تُوسم بفاتورتها، والطلب يُغلق مدفوعاً حين لا يبقى فيه بند غير مدفوع.
    // وفي التقسيم بالتساوي لا تُوسم البنود ولا يُغلق الطلب إلا مع الدفعة الأخيرة
    if (ord && (!ordSplit || ordSplit.part >= ordSplit.of)) require('./restaurant').markOrderPaid(db, sess, ord, c.lines.filter(l => l.order_item_id).map(l => l.order_item_id), id, at);
    else if (ord) { outbox(db, 'orders', ord.id, 'update', { id: ord.id, part: ordSplit.part }); audit(db, sess.uid, 'order.partPay', 'orders', ord.id, { number: ord.number, sale: id, part: ordSplit.part, of: ordSplit.of }); }
    // الفاتورة الضريبية الإلكترونية لهذا البيع (رقمه ورقمه ورمزه) داخل المعاملة نفسها — إن كانت الجهة مضبوطة
    require('./einvoice').issue(db, sess, view(db, id));
    outbox(db, 'sales', id, 'insert', { id, number, branch_id: branch.id, type: isReturn ? 'return' : 'sale', total, at });
    // الموافقة تُوسم مستعملة وترتبط بالفاتورة التي أُجيزت بها — وعملية منفذها باسم طالبها
    approvals.consume(db, appr, isReturn ? 'return' : 'sale', id);
    audit(db, sess.uid, isReturn ? 'sale.return' : 'sale.create', 'sales', id, Object.assign({ number, total }, appr ? { approved_by: appr.approved_by, approval: appr.action } : {}));
    return { sale: view(db, id), change, cashReceived };
  })();
}

// سطر بيع من سجل بند طلب: كما أُرسل (كميته وحجمه وإضافاته ومكونات وجبته وسعره وخصمه وملاحظته)
function rowItem(r) {
  return { product_id: r.product_id, qty: r.qty, size_id: r.size_id || undefined, addons: (parse(r.addons, []) || []).map(x => x.id), combo: parse(r.combo, []) || [],
    price: r.unit_price, discount: Number(r.discount) || undefined, note: r.note || undefined, order_item_id: r.id };
}

function ownFilter(ctx, a) {
  const { db, sess } = ctx;
  const w = ["s.status <> 'held'"], args = []; // المسددة والملغاة معاً (بشارة)، والمعلقة لا
  const own = !session.can(sess.role, 'sales.read');
  if (own) { w.push('s.by = ?'); args.push(sess.uid); }
  if (a.branch_id) { const sc = session.branchScope(sess, a.branch_id, 's.branch_id'); w.push(sc.sql); args.push.apply(args, sc.args); } // فرع خارج فروع الجلسة: مرفوض
  else { const sc = session.branchScope(sess, null, 's.branch_id'); if (sc.sql) { w.push(sc.sql); args.push.apply(args, sc.args); } } // جلسة محدودة الفروع: فواتير فروعها فقط
  if (a.type) { w.push('s.type = ?'); args.push(String(a.type)); }
  if (a.business_type) { w.push('s.business_type = ?'); args.push(String(a.business_type)); } // فواتير القسم المفتوح
  if (a.customer_id) { w.push('s.customer_id = ?'); args.push(String(a.customer_id)); }
  if (a.user_id && !own) { w.push('s.by = ?'); args.push(String(a.user_id)); }
  if (a.order_type) { w.push('s.order_type = ?'); args.push(String(a.order_type)); }
  if (a.q) { w.push('(s.number LIKE ? OR s.id = ?)'); const q = '%' + str(a.q, 60) + '%'; args.push(q, String(a.q)); }
  if (a.from || a.to) { const r = dayRange(a.from, a.to); w.push('s.at >= ?'); args.push(r.a); w.push('s.at <= ?'); args.push(r.b); }
  return { where: 'WHERE ' + w.join(' AND '), args, own };
}

module.exports = {
  METHODS, METHOD_LABELS, computeLines, stockNeeds, unitCostOf, componentCost, rowItem,

  'sales.create': { need: 'pos.sell', fn(ctx, a) { const r = createSale(ctx, a, false); require('./einvoice').afterSale(ctx, r.sale); return r; } },

  // مرتجع: فاتورة سالبة تعيد المخزون ومكونات الوصفات وتُعيد النقد أو تخصم من حساب العميل
  'sales.return': { need: 'sales.return', fn(ctx, a) { return createSale(ctx, a, true); } },

  // تعليق السلة: يُحفظ مدخل السلة كما هو ليعود عند الاسترجاع — بلا حركة مخزون ولا رقم فاتورة
  'sales.hold': { need: 'sales.hold', fn(ctx, a) {
    const { db, sess } = ctx;
    const branch = branchMust(db, a.branch_id);
    if (!session.inBranch(sess, branch.id)) throw new ErpError('FORBIDDEN_BRANCH', 'لا تعمل على هذا الفرع');
    // في التعليق لا موافقة: خصم فوق الحد يُرفض فوراً (الموافقة عند الدفع)
    const c = computeLines(ctx, a, null, undefined, true);
    return db.transaction(() => {
      const id = uid();
      db.prepare(`INSERT INTO sales(id,number,branch_id,user_id,customer_id,type,status,attrs,subtotal,discount,tax,total,note,at,by,business_type)
        VALUES(?,NULL,?,?,?,'sale','held',?,?,?,?,?,?,?,?,?)`)
        .run(id, branch.id, sess.uid, a.customer_id ? String(a.customer_id) : null, JSON.stringify({ cart: a, customer_name: a.customer_name || null }), c.subtotal, c.discount, c.tax, c.total, str(a.note, 500), now(), sess.uid, a.business_type ? String(a.business_type) : null);
      const ins = db.prepare('INSERT INTO sale_items(id,sale_id,product_id,name,qty,qty_base,unit,unit_price,cost,discount,tax,line_total,batch_id,attrs,size_id,addons) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
      for (const l of c.lines) ins.run(uid(), id, l.product ? l.product.id : null, l.product ? l.product.name : 'رسوم توصيل', l.qty, l.qtyBase, l.unit, l.unitPrice, l.unitCost, l.discount, l.tax, l.lineTotal, l.batch_id || null, l.attrs ? JSON.stringify(l.attrs) : null, l.mods.size_id, l.mods.addons.length ? JSON.stringify(l.mods.addons) : null);
      audit(db, sess.uid, 'sale.hold', 'sales', id, { total: c.total });
      return { id, total: c.total, items: c.lines.length };
    })();
  } },
  'sales.held': { need: 'sales.hold', fn(ctx, a) {
    // السلات المعلقة تُعرض لقسمها: كل قسم يرى سلاته هو
    const bt = a.business_type ? String(a.business_type) : null;
    const rows = ctx.db.prepare("SELECT s.id, s.at, s.total, s.subtotal, s.by, s.branch_id, s.customer_id, (SELECT COUNT(*) FROM sale_items WHERE sale_id = s.id) AS n FROM sales s WHERE s.status = 'held'" + (a.branch_id ? ' AND s.branch_id = ?' : '') + (bt ? ' AND s.business_type = ?' : '') + ' ORDER BY s.at DESC')
      .all(...(a.branch_id ? [String(a.branch_id)] : []).concat(bt ? [bt] : []));
    return rows.map(r => Object.assign(r, { by_name: userName(ctx.db, r.by), customer_name: (ctx.db.prepare('SELECT name FROM customers WHERE id = ?').get(r.customer_id) || {}).name || null }));
  } },
  'sales.recall': { need: 'sales.hold', fn(ctx, a) {
    const { db } = ctx;
    const s = db.prepare("SELECT * FROM sales WHERE id = ? AND status = 'held'").get(String(a.id || ''));
    if (!s) throw new ErpError('NO_SALE', 'الفاتورة المعلقة غير موجودة');
    db.transaction(() => { db.prepare('DELETE FROM sale_items WHERE sale_id = ?').run(s.id); db.prepare("DELETE FROM sales WHERE id = ? AND status = 'held'").run(s.id); })();
    audit(db, ctx.sess.uid, 'sale.recall', 'sales', s.id, { total: s.total });
    return { cart: parse(s.attrs, {}).cart || null, items: [], total: s.total };
  } },
  'sales.discard': { need: 'sales.hold', fn(ctx, a) {
    const { db } = ctx;
    const s = db.prepare("SELECT * FROM sales WHERE id = ? AND status = 'held'").get(String(a.id || ''));
    if (!s) throw new ErpError('NO_SALE', 'الفاتورة المعلقة غير موجودة');
    db.transaction(() => { db.prepare('DELETE FROM sale_items WHERE sale_id = ?').run(s.id); db.prepare("DELETE FROM sales WHERE id = ? AND status = 'held'").run(s.id); })();
    audit(db, ctx.sess.uid, 'sale.discard', 'sales', s.id, { total: s.total });
    return { ok: true };
  } },

  // إلغاء فاتورة: يعكس حركات المخزون (ومكونات الوصفات) ورصيد العميل ويُبقي أثر الفاتورة ملغاة بتسبيب —
  // بموافقة مدير إن كان المنفذ كاشيراً
  'sales.void': { need: 'sales.void', fn(ctx, a) {
    const { db, sess } = ctx;
    const s = db.prepare('SELECT * FROM sales WHERE id = ?').get(String(a.id || ''));
    if (!s) throw new ErpError('NO_SALE', 'الفاتورة غير موجودة');
    if (s.void_at || s.status === 'void') throw new ErpError('ALREADY_VOID', 'الفاتورة ملغاة بالفعل');
    if (s.status !== 'paid') throw new ErpError('BAD_STATUS', 'لا تُلغى إلا فاتورة مسددة');
    if (!session.inBranch(sess, s.branch_id)) throw new ErpError('FORBIDDEN_BRANCH', 'لا تعمل على هذا الفرع');
    const reason = str(a.reason, 300);
    if (!reason) throw new ErpError('REASON_REQUIRED', 'اكتب سبب الإلغاء');
    // إلغاء الكاشير بموافقة مدير: لا يُنفَّذ إلا برمز موافقة سليم لعملية الإلغاء
    const appr = approvals.require(ctx, 'void', a);
    const at = now();
    db.transaction(() => {
      const rt = s.type === 'return' ? 'return' : 'sale';
      for (const m of db.prepare('SELECT * FROM stock_moves WHERE ref_type = ? AND ref_id = ?').all(rt, s.id)) {
        postMove(db, { branch_id: m.branch_id, product_id: m.product_id, batch_id: m.batch_id, qty: -m.qty, cost: m.cost, reason: 'sale_void', ref_type: rt, ref_id: s.id, note: reason, at, by: sess.uid });
      }
      if (s.customer_id) {
        const d = db.prepare('SELECT COALESCE(SUM(debit),0) AS d, COALESCE(SUM(credit),0) AS c FROM customer_ledger WHERE ref_type = ? AND ref_id = ?').get(rt, s.id);
        if (Math.abs(d.d - d.c) > 0.004) ledger(db, { customer_id: s.customer_id, branch_id: s.branch_id, kind: 'void', ref_type: rt, ref_id: s.id, debit: d.c, credit: d.d, note: 'إلغاء ' + (s.number || ''), at, by: sess.uid });
      }
      // الحالة «ملغاة» تُخرجها من كل التقارير وأرصدة الورديات — وتُعرض في القوائم بشارة الإلغاء
      db.prepare("UPDATE sales SET status = 'void', void_at = ?, void_by = ?, void_reason = ?, approval_id = ? WHERE id = ?").run(at, sess.uid, reason, appr ? appr.id : null, s.id);
      outbox(db, 'sales', s.id, 'void', { id: s.id, reason });
      approvals.consume(db, appr, 'sale', s.id);
      // فاتورة طلب أُلغيت: بنوده تعود غير مدفوعة في طلبها (إن كان قائماً)
      if (s.order_id) require('./restaurant').unmarkOrderPaid(db, sess, s.order_id, s.id, at);
      audit(db, sess.uid, 'sale.void', 'sales', s.id, Object.assign({ number: s.number, total: s.total, reason }, appr ? { approved_by: appr.approved_by } : {}));
    })();
    bus.emit('kds');
    return view(db, s.id);
  } },

  'sales.list': { need: 'sales.read|sales.own', fn(ctx, a) {
    const { db } = ctx;
    const f = ownFilter(ctx, a);
    const { limit, offset } = page(a, 50, 500);
    const rows = db.prepare(`SELECT s.id, s.number, s.type, s.status, s.total, s.subtotal, s.discount, s.tax, s.paid, s.change, s.at, s.by, s.branch_id, s.customer_id, s.shift_id, s.void_at, s.ref_sale_id, s.business_type, s.order_type, s.table_id, s.delivery_fee,
        b.name AS branch_name, c.name AS customer_name FROM sales s LEFT JOIN branches b ON b.id = s.branch_id LEFT JOIN customers c ON c.id = s.customer_id
      ${f.where} ORDER BY s.at DESC LIMIT ? OFFSET ?`).all(...f.args, limit, offset);
    const total = db.prepare('SELECT COUNT(*) AS c FROM sales s ' + f.where).get(...f.args).c;
    return { rows: rows.map(r => Object.assign(r, { by_name: userName(db, r.by) })), total, limit, own: f.own };
  } },
  'sales.get': { need: 'sales.read|sales.own', fn(ctx, a) {
    const s = view(ctx.db, String(a.id || ''));
    if (!session.can(ctx.sess.role, 'sales.read') && s.by !== ctx.sess.uid) throw new ErpError('FORBIDDEN', 'لا تملك صلاحية عرض هذه الفاتورة');
    return s;
  } }
};

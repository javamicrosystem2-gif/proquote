// ============================================================
// ProQuote — فاحص نظام ERP (--probe-erp) على مجلد بيانات معزول
// الجزء الأول: الخلفية عبر الجسر الحقيقي (قناة erp:call) — قاعدة وترحيل،
// سجل المهن، الفروع، الأصناف، المشتريات والمخزون، المبيعات والكاشير،
// الورديات، العملاء، المصروفات، التقارير، الطباعة، الصلاحيات، النسخ
// الاحتياطي وحذف الشركة، وإثبات أن كل ذلك لا يمس المفاتيح العامة (kv).
// الجزء الثاني (الواجهة): في shoot/probe-erp-ui.js — يُستدعى بعد فحص الخلفية على البيانات نفسها.
// ============================================================
'use strict';

const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');

const REPORT = path.join(os.tmpdir(), 'pq-probe-erp-report.txt');

function isolate() {
  const dir = path.join(os.tmpdir(), 'pq-probe-erp-data');
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {}
  fs.mkdirSync(dir, { recursive: true });
  app.setPath('userData', dir);
}

// رمز دخول مدير الفحص: بيانات فحص معزولة فقط — يُجزَّأ كما يجزئه البرنامج، ولا يُطبع ولا يُسجَّل في أي تقرير
const PIN = '2468';
const USERS = [
  { id: 'u_mgr', name: 'مدير الفحص', username: 'mgr', role: 'manager', active: true, at: 1, salt: 's7', pinHash: crypto.createHash('sha256').update('s7' + PIN).digest('hex') },
  { id: 'u_cas', name: 'كاشير الفحص', username: 'cas', role: 'employee', active: true, at: 1 },
  { id: 'u_acc', name: 'محاسب الفحص', username: 'acc', role: 'employee', active: true, at: 1 },
  { id: 'u_viw', name: 'مشاهد الفحص', username: 'viw', role: 'employee', active: true, at: 1 }
];

async function run() {
  const out = [];
  const log = (s) => { out.push(s); console.log(s); };
  const R = (name, ok, extra) => log((ok ? '✅ ' : '✗ ') + name + (extra ? ' — ' + extra : ''));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const companies = require('../src/main/companies');
  const db = require('../src/main/db');
  const erpDb = require('../src/main/erp/db');
  const lic = require('../src/main/license');
  const erp = require('../src/main/erp');
  const timer = setTimeout(() => { log('✗ انتهت مهلة الفاحص'); try { fs.writeFileSync(REPORT, out.join('\n'), 'utf8'); } catch (_) {} app.exit(2); }, 540000);
  const A = (cond, msg) => { if (!cond) { const st = String(new Error().stack).split('\n'); const m = /probe-erp(?:-ui)?\.js:(\d+):(\d+)/.exec(st[2] || ''); throw new Error((msg || 'لم يتحقق الشرط') + (m ? ' @سطر ' + m[1] : '')); } };
  const E = (r, code) => r && r.ok === false && r.error && r.error.code === code;
  const near = (a, b) => Math.abs(Number(a) - Number(b)) < 0.011;

  async function T(name, fn) {
    try { const extra = await fn(); R(name, true, extra); }
    catch (e) { const m = /probe-erp(?:-ui)?\.js:(\d+):\d+/.exec(String(e && e.stack || '')); R(name, false, (e && e.message ? String(e.message).slice(0, 1400) : String(e)) + (e && e.code === undefined && m ? ' @سطر ' + m[1] : '')); }
  }

  try {
    // ---------- التمهيد: شركة في مجلد معزول، ونافذة خفية تحمل الجسر الحقيقي ----------
    const active = companies.active();
    const cid = String(active.id);
    const erpFile = path.join(os.tmpdir(), 'pq-probe-erp-data', 'companies', 'c' + cid + '.erp.db');
    R('قاعدة ERP لا تُنشأ لمجرد بدء البرنامج — إلا عند فتح قسمها', !erpDb.hasFile(cid) && !fs.existsSync(erpFile));
    // كما في بدء التشغيل الفعلي: خطوة بدء واحدة محمية تسجّل قناة النظام
    let bootErr = null;
    try { erp.register(); } catch (e) { bootErr = e; }
    R('خطوة البدء «نظام ERP» تُسجّل القناة بلا خطأ', !bootErr, bootErr ? bootErr.message : '');

    const win = new BrowserWindow({ width: 900, height: 700, show: false, webPreferences: { preload: path.join(__dirname, '..', 'src', 'main', 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false, spellcheck: false } });
    const wc = win.webContents;
    const js = (code) => wc.executeJavaScript(code, true);
    await wc.loadURL('data:text/html;charset=utf-8,<html><body>probe</body></html>');
    await sleep(300);

    db.setItem('pq5_usr', JSON.stringify(USERS));
    db.setItem('pq5_p', JSON.stringify([{ id: 'pr1', code: 'PR-1', name: 'منتج قديم أول', price: 20, unit: 'قطعة' }, { id: 'pr2', code: 'PR-2', name: 'منتج قديم ثان', price: 30, unit: 'متر' }]));
    db.setItem('pq5_s', JSON.stringify({ companyName: active.name, taxNumber: '123-456-789', phone: '01000000000', address: 'القاهرة' }));
    const snap0 = JSON.stringify(db.getAll());

    // جلسة بجسر حقيقي: كل أمر يمر بـ ipcMain كما في التشغيل الفعلي
    const open = (uid, perm) => js(`window.proquote.erp.open(${JSON.stringify({ uid, perm })})`);
    const call = (method, args) => js(`window.proquote.erp.call(${JSON.stringify(method)}, ${JSON.stringify(args || {})})`);
    const as = (uid, perm) => ({ open: () => open(uid, perm), call: async (m, a) => { await open(uid, perm); return call(m, a); } });
    const M = as('u_mgr', 'edit'), C = as('u_cas', 'edit'), AC = as('u_acc', 'edit'), V = as('u_viw', 'edit');
    // موافقة مدير لعملية يطلبها أحد (كما من نافذة الموافقة): تعيد رقمها الصالح لدقيقتين ولعملية واحدة
    const grant = async (S, action, extra) => { const g = await S.call('approvals.grant', Object.assign({ action, user_id: 'u_mgr', pin: PIN }, extra || {})); A(g.ok && g.data.approval_id, 'approval ' + action + ': ' + JSON.stringify(g.error)); return g.data.approval_id; };

    let r = await call('meta.registry');
    R('لا أمر قبل فتح جلسة: NO_SESSION', E(r, 'NO_SESSION'), r && r.error ? r.error.code : '');
    r = await M.open();
    R('أول فتح: الجلسة تُنشأ ومدير البرنامج يصبح مالك النظام', r && r.ok && r.data && r.data.role === 'owner' && r.data.can.sell === true);
    R('قاعدة ERP تُنشأ ملفاً مستقلاً c<id>.erp.db عند أول فتح', erpDb.hasFile(cid) && fs.existsSync(erpFile));
    const store = erpDb.get(cid), d = store.db;
    const tables = erpDb.listTables(d);
    R('المخطط يُرحَّل مرة واحدة (user_version = 4) وبجداوله الكاملة', erpDb.schemaVersion(d) === 4 && tables.length >= 29 && tables.includes('professions') && tables.includes('recipes') && tables.includes('orders') && tables.includes('einvoices'), tables.length + ' جدولاً');
    const fk = d.pragma('foreign_keys', { simple: true });
    R('القاعدة تُفتح بقيود المراجع المفعلة', fk === 1);
    R('الملف لا يضع أي مفتاح في المفاتيح العامة (kv) عند الإنشاء', JSON.stringify(db.getAll()) === snap0);

    // وضع تطوير سريع (PQ_PROBE_FAST=catalog): أدوات شاشة الأصناف وحدها — خلفية ثم واجهة — بلا بقية الفحص
    if (process.env.PQ_PROBE_FAST === 'catalog') {
      // أدوار مستخدمي الفحص (في السير العادي يضعها فحصُ الأدوار قبل هنا): تُوضع هنا إن لم توجد
      for (const [u, r] of [['u_viw', 'viewer'], ['u_cas', 'cashier']]) d.prepare("INSERT INTO erp_users(user_id,role,branches,max_discount,at,by) VALUES(?,?,'[\"*\"]',0,?,NULL) ON CONFLICT(user_id) DO NOTHING").run(u, r, Date.now());
      try { await require('./probe-erp-catalog').run({ T, A, E, M, as, d }); } catch (e) { R('أدوات الأصناف في الخلفية بلا استثناء', false, String(e && e.message).slice(0, 300)); }
      try { await require('./probe-erp-ui').run({ R, T, sleep, db, cid, d: erpDb.get(cid).db }); } catch (e) { R('أدوات الأصناف في الواجهة بلا استثناء', false, String(e && e.message).slice(0, 300)); }
      const pass = out.filter((l) => l.startsWith('✅')).length, fail = out.filter((l) => l.startsWith('✗')).length;
      log('===== PROBE ERP FAST (catalog tools): ' + pass + ' PASS / ' + fail + ' FAIL =====');
      clearTimeout(timer);
      try { win.destroy(); } catch (_) {}
      await sleep(300);
      app.exit(fail ? 1 : 0);
      return;
    }

    await T('سجل المهن: 20 مهنة، لكل منها حقول صنف وعميل وسطر بيع ومسميات مستندات', async () => {
      const x = await M.call('meta.registry');
      A(x.ok && x.data.professions.length === 20, 'عدد المهن ' + (x.data && x.data.professions.length));
      for (const p of x.data.professions) { A(Array.isArray(p.fields.product) && Array.isArray(p.fields.customer) && Array.isArray(p.fields.sale) && p.doc && p.doc.sale && p.doc.customer && p.familyName, p.id); }
      const cl = x.data.professions.find(p => p.id === 'clothing');
      A(cl.variants && cl.variants.sizes.length && cl.flags.variants === true && !cl.flags.tables && cl.pending.length === 0, 'clothing');
      const res = x.data.professions.find(p => p.id === 'restaurant');
      A(res.flags.tables === true && res.flags.recipes === true && res.flags.modifiers === true && res.pending.length === 0, 'restaurant flags/pending: ' + JSON.stringify(res.flags) + ' ' + JSON.stringify(res.pending));
      return Object.keys(x.data.families).length + ' عائلات';
    });
    await T('أول استخدام: لا أقسام بعد — لا صنف بلا قسم ولا بقسم غير مفعّل، والمالك ينشئ الأقسام', async () => {
      const reg = await M.call('meta.registry');
      A(reg.ok && Array.isArray(reg.data.enabled) && reg.data.enabled.length === 0, 'enabled ' + JSON.stringify(reg.data.enabled));
      const no = await M.call('catalog.save', { name: 'بلا قسم', price: 1 });
      A(E(no, 'NO_PROFESSION'), JSON.stringify(no.error));
      const dis = await M.call('catalog.save', { name: 'قسم غير مفعّل', price: 1, business_type: 'bakery' });
      A(E(dis, 'PROF_DISABLED'), JSON.stringify(dis.error));
      const bad = await M.call('professions.enable', { id: 'no_such' }); A(E(bad, 'NO_PROFESSION'), JSON.stringify(bad.error));
      for (const id of ['supermarket', 'pharmacy', 'clothing', 'glass']) { const x = await M.call('professions.enable', { id }); A(x.ok, id + ': ' + JSON.stringify(x.error)); }
      const again = await M.call('professions.enable', { id: 'pharmacy' }); A(again.ok, 're-enable idempotent');
      const reg2 = await M.call('meta.registry');
      A(reg2.data.enabled.join(',') === 'supermarket,pharmacy,clothing,glass', JSON.stringify(reg2.data.enabled));
      const l = await M.call('professions.list');
      A(l.ok && l.data.length === 4 && l.data[0].id === 'supermarket' && l.data[0].name === 'سوبر ماركت' && l.data[0].active === true && l.data[0].view && l.data[0].view.fields.product.length >= 1, 'list: ' + JSON.stringify(l.data && l.data.map(x => x.id)));
      A(l.data.every(x => x.products === 0 && x.customers === 0 && x.sales === 0), 'counts zero');
      return reg2.data.enabled.join('، ');
    });
    await T('التمهيد الأول: فرع رئيسي واحد و8 بنود مصروفات ونسبة ضريبة من إعدادات الشركة', async () => {
      const b = d.prepare('SELECT * FROM branches WHERE deleted_at IS NULL').all();
      A(b.length === 1 && b[0].name === 'الفرع الرئيسي' && b[0].business_type === 'supermarket', JSON.stringify(b.map(x => x.name)));
      A(d.prepare('SELECT COUNT(*) AS c FROM expense_categories').get().c === 8, 'expense categories');
      const x = await M.call('meta.context');
      A(x.ok && typeof x.data.companyName === 'string' && x.data.companyActive && x.data.companyActive.name === active.name && x.data.settings.tax, 'context');
      return x.data.companyName;
    });
    await T('الترخيص: قسم erp يدخل الباقة الشاملة والتجربة والباقات الكاملة، وباقة مستقلة erp', async () => {
      A(lic.TIER_SECTIONS.full.includes('erp') && lic.TIER_SECTIONS.trial.includes('erp'), 'full/trial');
      for (const t of ['solo', 'small', 'med', 'ulim', 'basic', 'professional', 'enterprise']) A(lic.TIER_SECTIONS[t].includes('erp'), t);
      A(!lic.TIER_SECTIONS.quotes.includes('erp') && !lic.TIER_SECTIONS.system.includes('erp'), 'quotes/system');
      A(lic.TIER_SECTIONS.erp.includes('erp') && lic.TIER_SECTIONS.erp.indexOf('quotes') < 0 && lic.TIER_MAX_USERS.erp === 0, 'erp tier');
      return lic.tierDisplayName('erp');
    });

    // ---------- الأدوار ----------
    await T('المالك يخصّص الأدوار: كاشير بحد خصم 5%، محاسب، مشاهد', async () => {
      for (const u of [['u_cas', 'cashier', 5], ['u_acc', 'accountant', 0], ['u_viw', 'viewer', 0]]) {
        const x = await M.call('users.save', { user_id: u[0], role: u[1], max_discount: u[2] });
        A(x.ok, u[0] + ': ' + JSON.stringify(x.error));
      }
      const x = await M.call('users.list');
      A(x.ok && x.data.rows.length === 4 && x.data.rows.find(u => u.user_id === 'u_cas').roleLabel === 'كاشير', 'list');
      return x.data.rows.length + ' مستخدمين';
    });
    await T('كاشير لا يخصّص أدواراً (users.write مرفوض)', async () => { const x = await C.call('users.save', { user_id: 'u_viw', role: 'owner' }); A(E(x, 'FORBIDDEN')); });

    // ---------- الفروع ----------
    let B_MAIN, B_PHARM, B_REST;
    await T('الفروع: مواقع مشتركة بلا مهنة — إضافة صيدلية ومطعم وكود مكرر مرفوض', async () => {
      const l = await M.call('branches.list');
      B_MAIN = l.data.rows[0].id;
      const p = await M.call('branches.save', { code: '02', name: 'صيدلية النيل', business_type: 'pharmacy', address: 'شارع النيل', phone: '0100', manager_name: 'أحمد' });
      A(p.ok && p.data.name === 'صيدلية النيل' && p.data.typeName === '' && p.data.manager_name === 'أحمد', JSON.stringify(p.error));
      B_PHARM = p.data.id;
      const q = await M.call('branches.save', { code: '03', name: 'مطعم الكوربة', business_type: 'restaurant' });
      A(q.ok, JSON.stringify(q.error)); B_REST = q.data.id;
      const rm0 = await M.call('branches.remove', { id: q.data.id });
      A(rm0.ok, 'remove fresh: ' + JSON.stringify(rm0.error));
      const q2 = await M.call('branches.save', { code: '03', name: 'مطعم الكوربة', business_type: 'restaurant' });
      A(q2.ok, JSON.stringify(q2.error)); B_REST = q2.data.id;
      const dup = await M.call('branches.save', { code: '02', name: 'فرع مكرر' });
      A(E(dup, 'DUP_CODE'), JSON.stringify(dup.error));
      const bad = await M.call('branches.save', { name: 'فرع بلا مهنة صالحة', business_type: 'no_such' });
      A(bad.ok && bad.data.business_type === 'supermarket', JSON.stringify(bad.error));
      const l2 = await M.call('branches.list');
      A(l2.data.rows.length === 4, 'count ' + l2.data.rows.length);
      const g = await C.call('branches.get', { id: B_PHARM });
      A(g.ok && g.data.id === B_PHARM && g.data.phone === '0100', 'cashier read');
      return l2.data.rows.map(b => b.name).join('، ');
    });

    // ---------- الأصناف ----------
    let CAT_DRINK, P1, P2, P3, P5;
    await T('التصنيفات: إنشاء وترتيب، والاسم المكرر مرفوض', async () => {
      const a = await M.call('catalog.categorySave', { name: 'مشروبات' });
      A(a.ok, JSON.stringify(a.error)); CAT_DRINK = a.data.id;
      const b = await M.call('catalog.categorySave', { name: 'أدوية' });
      A(b.ok, JSON.stringify(b.error));
      const dup = await M.call('catalog.categorySave', { name: 'مشروبات' });
      A(E(dup, 'DUP_NAME'), JSON.stringify(dup.error));
      const l = await M.call('catalog.categories');
      A(l.ok && l.data.length === 2 && l.data[0].n === 0, 'categories');
      return l.data.length + ' تصنيفات';
    });
    await T('صنف بوحدات متعددة (قطعة/كرتون) وباركود إضافي', async () => {
      const x = await M.call('catalog.save', { name: 'مياه معدنية 500مل', sku: 'w-500', barcode: '6221001', category_id: CAT_DRINK, unit: 'قطعة', price: 10, cost: 4, tax_rate: 0, min_stock: 5,
        units: [{ name: 'كرتون', factor: 12, price: 108 }], barcodes: ['6221001999'], business_type: 'supermarket', attrs: { brand: 'نيل' } });
      A(x.ok, JSON.stringify(x.error)); P1 = x.data.id;
      A(x.data.units.length === 1 && x.data.units[0].factor === 12 && x.data.barcodes.length === 1 && x.data.attrs.brand === 'نيل', 'units/barcodes');
      return P1;
    });
    await T('الباركود المكرر والكود المكرر (حتى بحروف مختلفة) مرفوضان', async () => {
      const x = await M.call('catalog.save', { name: 'مياه مقلدة', barcode: '6221001', business_type: 'supermarket' });
      A(E(x, 'DUP_BARCODE'), JSON.stringify(x.error));
      const y = await M.call('catalog.save', { name: 'مياه مقلدة 2', barcode: '6221001999', business_type: 'supermarket' });
      A(E(y, 'DUP_BARCODE'), JSON.stringify(y.error));
      const z = await M.call('catalog.save', { name: 'مياه مقلدة 3', sku: 'W-500', business_type: 'supermarket' });
      A(E(z, 'DUP_SKU'), JSON.stringify(z.error));
    });
    await T('صنف عصير للمخزون', async () => {
      const x = await M.call('catalog.save', { name: 'عصير برتقال 1ل', barcode: '6221002', unit: 'علبة', price: 15, cost: 8, category_id: CAT_DRINK, business_type: 'supermarket' });
      A(x.ok, JSON.stringify(x.error)); P2 = x.data.id;
    });
    await T('الحقول الديناميكية تُتحقق منها الخلفية: حقل إلزامي وخيار خارج القائمة', async () => {
      const a = await M.call('catalog.save', { name: 'دواء بلا اسم علمي', business_type: 'pharmacy', price: 20 });
      A(E(a, 'BAD_ATTRS') && /الاسم العلمي/.test(a.error.message), JSON.stringify(a.error));
      const b = await M.call('catalog.save', { name: 'دواء بالاسم العلمي فقط', business_type: 'pharmacy', price: 20, attrs: { scientificName: ' X ' } });
      A(b.ok && b.data.attrs.scientificName === ' X ', 'optional fields: ' + JSON.stringify(b.error));
      const c = await M.call('catalog.save', { name: 'دواء بشكل خاطئ 2', business_type: 'pharmacy', price: 20, attrs: { scientificName: 'باراسيتامول', form: 'شراب خاطئ' } });
      A(E(c, 'BAD_ATTRS'), JSON.stringify(c.error));
      const ok = await M.call('catalog.save', { name: 'شراب فيتامين', business_type: 'pharmacy', price: 20, attrs: { scientificName: 'فيتامين د', form: 'شراب' } });
      A(ok.ok && ok.data.attrs.scientificName === 'فيتامين د' && ok.data.attrs.form === 'شراب', JSON.stringify(ok.error));
      const no = await M.call('catalog.save', { name: 'شراب فيتامين', business_type: 'pharmacy', price: 20 });
      A(E(no, 'BAD_ATTRS'), 'second without required');
    });
    await T('نسخ المقاس واللون: صنف قائم بذاته لكل نسخة (ملابس وأحذية)', async () => {
      const x = await M.call('catalog.variants', { name: 'قميص قطني', sku: 'SH-01', business_type: 'clothing', unit: 'قطعة', price: 250, cost: 120, sizes: ['M', 'L'], colors: ['أبيض', 'أسود'] });
      A(x.ok && x.data.made === 4, JSON.stringify(x.error));
      const g = await M.call('catalog.get', { id: x.data.ids[0] });
      A(g.ok && g.data.name === 'قميص قطني - أبيض / M' && g.data.attrs.size === 'M' && g.data.attrs.color === 'أبيض' && g.data.sku === 'SH-01-11', JSON.stringify(g.data));
      return x.data.made + ' نسخ';
    });
    await T('صنف صيدلاني بتشغيلات وضريبة 14% وصنف بالوزن', async () => {
      const x = await M.call('catalog.save', { name: 'بانادول اكسترا 24 قرص', barcode: '6222001', business_type: 'pharmacy', unit: 'علبة', price: 30, cost: 18, tax_rate: 14, use_batches: true, attrs: { scientificName: 'باراسيتامول', form: 'أقراص' } });
      A(x.ok, JSON.stringify(x.error)); P3 = x.data.id;
      const y = await M.call('catalog.save', { name: 'جبنة بيضاء', sku: 'cheese', unit: 'كجم', price: 180, cost: 100, sell_by: 2, business_type: 'supermarket' });
      A(y.ok, JSON.stringify(y.error)); P5 = y.data.id;
    });
    await T('بحث الكاشير: باركود ثم كود بحروف مختلفة ثم باركود إضافي، والمجهول بلا خطأ', async () => {
      const a = await C.call('catalog.lookup', { code: '6221001', branch_id: B_MAIN });
      A(a.ok && a.data.found && a.data.id === P1 && a.data.units.length === 1 && a.data.qty === 0, JSON.stringify(a.data));
      const b = await C.call('catalog.lookup', { code: 'W-500', branch_id: B_MAIN });
      A(b.ok && b.data.found && b.data.id === P1, 'sku nocase');
      const c = await C.call('catalog.lookup', { code: '6221001999' });
      A(c.ok && c.data.found && c.data.id === P1, 'extra barcode');
      const n = await C.call('catalog.lookup', { code: '000000' });
      A(n.ok && n.data.found === false, 'unknown');
      return a.data.name;
    });
    await T('القائمة تبحث بالاسم والباركود وتعرض رصيد الفرع', async () => {
      const x = await M.call('catalog.list', { q: 'مياه', branch_id: B_MAIN });
      A(x.ok && x.data.total >= 1 && x.data.rows[0].id === P1 && x.data.rows[0].image === undefined, 'list');
      const y = await C.call('catalog.list', { q: '999xyz' });
      A(y.ok && y.data.total === 0, 'empty');
    });
    await T('صنف له رصيد لا يُحذف', async () => {
      d.prepare('INSERT INTO stock_moves(id,branch_id,product_id,qty,reason,at) VALUES(?,?,?,?,?,?)').run('m_probe_y', B_MAIN, P5, 1, 'probe', Date.now());
      const x = await M.call('catalog.remove', { id: P5 });
      A(E(x, 'STOCK_EXISTS'), JSON.stringify(x.error));
      d.prepare('DELETE FROM stock_moves WHERE id = ?').run('m_probe_y');
    });
    await T('استيراد الأصناف الحالية من «قائمة الأسعار» (قراءة فقط) — والتكرار لا يعيد الاستيراد', async () => {
      const x = await M.call('catalog.importLegacy', { business_type: 'supermarket' });
      A(x.ok && x.data.imported === 2 && x.data.total === 2, JSON.stringify(x.data));
      const y = await M.call('catalog.importLegacy', { business_type: 'supermarket' });
      A(y.ok && y.data.imported === 0 && y.data.skipped === 2, JSON.stringify(y.data));
      const l = await M.call('catalog.list', { q: 'منتج قديم' });
      A(l.data.total === 2 && l.data.rows[0].price === 20, 'legacy rows');
      return x.data.imported + ' صنفاً';
    });
    await T('استيراد CSV بترويسة عربية وBOM وأسماء بفاصلة وعلامات تنصيص — والمكرر يُتخطى', async () => {
      const csv = '\uFEFFالكود,الاسم,الباركود,التصنيف,الوحدة,التكلفة,السعر,الضريبة,الحد الأدنى\r\nSKU-1,"لبن, خالي الدسم",6223001,ألبان,كرتون,48,60,5,3\r\n,مكرر باركود,6221001,,قطعة,1,2,,\r\n,,,,,,,,\r\n';
      const x = await M.call('catalog.importCsv', { text: csv, business_type: 'supermarket' });
      A(x.ok && x.data.imported === 1 && x.data.skipped === 1, JSON.stringify(x.data));
      const l = await M.call('catalog.list', { q: 'لبن' });
      const p = l.data.rows[0];
      A(p && p.name === 'لبن, خالي الدسم' && p.unit === 'كرتون' && p.cost === 48 && p.price === 60 && p.tax_rate === 5 && p.min_stock === 3 && p.category_name === 'ألبان' && p.sku === 'SKU-1', JSON.stringify(p));
      return x.data.imported + ' صنفاً';
    });
    await T('كاشير لا يعدّل الأصناف، والمشاهد يقرأ فقط', async () => {
      const x = await C.call('catalog.save', { name: 'x' }); A(E(x, 'FORBIDDEN'), JSON.stringify(x.error));
      const y = await V.call('catalog.list'); A(y.ok && y.data.total >= 9, 'viewer list');
      const z = await V.call('catalog.save', { name: 'x' }); A(E(z, 'FORBIDDEN'), JSON.stringify(z.error));
    });
    await T('تصدير CSV للأصناف بترويسة عربية', async () => {
      const x = await M.call('catalog.exportCsv');
      A(x.ok && x.data.count >= 9 && x.data.text.indexOf('الكود,الاسم,الباركود') === 1 && x.data.text.indexOf('مياه معدنية 500مل') > 0, 'csv');
      return x.data.count + ' صنفاً';
    });

    // ---------- الموردون والمشتريات والمخزون ----------
    let SUP, PUR1, BATCH_A, BATCH_B;
    const qty = (pid, bid) => d.prepare('SELECT COALESCE(SUM(qty),0) AS q FROM stock_moves WHERE product_id = ? AND branch_id = ?').get(pid, bid || B_MAIN).q;
    await T('الموردون: إنشاء ورصيد صفر', async () => {
      const x = await M.call('purchasing.supplierSave', { name: 'شركة النيل للأغذية', phone: '0100000000' });
      A(x.ok && x.data.balance === 0, JSON.stringify(x.error)); SUP = x.data.id;
      const l = await M.call('purchasing.suppliers');
      A(l.ok && l.data.rows.length === 1 && l.data.owed === 0, 'list');
    });
    await T('فاتورة شراء تستقبل المخزون وتخصم المدفوع من رصيد المورد', async () => {
      const x = await M.call('purchasing.create', { branch_id: B_MAIN, supplier_id: SUP, date: '2026-12-01', paid: 30, pay_method: 'cash',
        items: [{ product_id: P1, qty: 10, cost: 5 }, { product_id: P2, qty: 20, cost: 3 }] });
      A(x.ok, JSON.stringify(x.error)); PUR1 = x.data.id;
      A(x.data.total === 110 && x.data.paid === 30 && /^P-\d{4}-00001$/.test(x.data.number), JSON.stringify({ t: x.data.total, n: x.data.number }));
      A(qty(P1) === 10 && qty(P2) === 20, 'qty');
      const s = await M.call('purchasing.supplierGet', { id: SUP });
      A(s.data.balance === 80, 'balance ' + s.data.balance);
      return x.data.number;
    });
    await T('التكلفة المتوسطة المرجحة: 10×5 ثم 10×7 = 6', async () => {
      const x = await M.call('purchasing.create', { branch_id: B_MAIN, supplier_id: SUP, items: [{ product_id: P1, qty: 10, cost: 7 }] });
      A(x.ok && qty(P1) === 20, JSON.stringify(x.error));
      const g = await M.call('catalog.get', { id: P1 });
      A(near(g.data.cost, 6), 'cost ' + g.data.cost);
      return 'cost=' + g.data.cost;
    });
    await T('شراء بتشغيلات: رقم التشغيلة وتاريخ الصلاحية يُنشآن ويُربطان', async () => {
      const a = await M.call('purchasing.create', { branch_id: B_MAIN, supplier_id: SUP, items: [{ product_id: P3, qty: 5, cost: 18, batch_no: 'A-01', expiry: '2027-03-01' }] });
      A(a.ok, JSON.stringify(a.error)); BATCH_A = a.data.items[0].batch_id;
      const b = await M.call('purchasing.create', { branch_id: B_MAIN, supplier_id: SUP, items: [{ product_id: P3, qty: 5, cost: 18, batch_no: 'B-01', expiry: '2027-09-01' }] });
      A(b.ok, JSON.stringify(b.error)); BATCH_B = b.data.items[0].batch_id;
      A(BATCH_A && BATCH_B && BATCH_A !== BATCH_B && a.data.items[0].batch_no === 'A-01' && a.data.items[0].expiry_date === '2027-03-01', 'batches');
      A(qty(P3) === 10, 'qty');
      const det = await M.call('stock.detail', { id: P3, branch_id: B_MAIN });
      A(det.ok && det.data.batches.length === 2, 'detail');
    });
    await T('رصيد المخزون وقيمته بالتكلفة، وجدول الفروع', async () => {
      const x = await M.call('stock.balance', { branch_id: B_MAIN });
      const r1 = x.data.rows.find(p => p.id === P1), r2 = x.data.rows.find(p => p.id === P2);
      A(x.ok && r1 && r1.qty === 20 && near(r1.value, 120) && r1.low === false && r2 && r2.qty === 20 && r2.low === false, JSON.stringify(r1));
      A(x.data.lowCount >= 0 && x.data.sumValue > 0, 'sums');
      const y = await M.call('stock.byBranch', { q: 'مياه' });
      A(y.ok && y.data.branches.length === 4 && y.data.rows[0].total === 20, 'byBranch: ' + JSON.stringify(y.data && y.data.rows.map(r => r.per)) + ' branches=' + (y.data && y.data.branches.length));
      return 'value=' + x.data.sumValue;
    });
    await T('تعديل يدوي: زيادة ثم نقص', async () => {
      const x = await M.call('stock.adjust', { branch_id: B_MAIN, items: [{ product_id: P2, qty: 2 }, { product_id: P2, qty: -1 }], note: 'فحص' });
      A(x.ok && x.data.moves === 2 && qty(P2) === 21, JSON.stringify(x.error));
      const mv = await M.call('stock.moves', { branch_id: B_MAIN, product_id: P2, reason: 'adjust_out' });
      A(mv.ok && mv.data.total === 1 && mv.data.reasons.adjust_out === 'نقص يدوي', 'moves');
    });
    await T('لا يُحذف فرع له حركات مخزون أو مبيعات — أوقفه بدل حذفه', async () => {
      const x = await M.call('branches.remove', { id: B_MAIN });
      A(E(x, 'IN_USE'), JSON.stringify(x.error));
      const l = await M.call('branches.list');
      A(l.ok && l.data.rows.length === 4, 'still 4: ' + l.data.rows.length);
    });
    await T('التحويل بين الفروع: صادر ووارد — والمخزون غير الكافي مرفوض — والإلغاء يعكس', async () => {
      const x = await M.call('transfers.create', { from_branch: B_MAIN, to_branch: B_PHARM, items: [{ product_id: P1, qty: 3 }, { product_id: P2, qty: 2 }], note: 'فحص' });
      A(x.ok && x.data.status === 'sent' && /^TR-\d{4}-00001$/.test(x.data.number), JSON.stringify(x.error));
      A(qty(P1, B_MAIN) === 17 && qty(P1, B_PHARM) === 3 && qty(P2, B_MAIN) === 19 && qty(P2, B_PHARM) === 2, 'qtys');
      const bad = await M.call('transfers.create', { from_branch: B_PHARM, to_branch: B_MAIN, items: [{ product_id: P1, qty: 100 }] });
      A(E(bad, 'NEGATIVE_STOCK'), JSON.stringify(bad.error));
      const same = await M.call('transfers.create', { from_branch: B_MAIN, to_branch: B_MAIN, items: [{ product_id: P1, qty: 1 }] });
      A(E(same, 'SAME_BRANCH'), JSON.stringify(same.error));
      const rc = await M.call('transfers.receive', { id: x.data.id });
      A(rc.ok && rc.data.status === 'received', JSON.stringify(rc.error));
      const late = await M.call('transfers.cancel', { id: x.data.id, reason: 'متأخر' });
      A(E(late, 'BAD_STATUS'), JSON.stringify(late.error));
      const y = await M.call('transfers.create', { from_branch: B_MAIN, to_branch: B_PHARM, items: [{ product_id: P1, qty: 2 }] });
      const cx = await M.call('transfers.cancel', { id: y.data.id, reason: 'خطأ إدخال' });
      A(cx.ok && cx.data.status === 'cancelled' && qty(P1, B_MAIN) === 17 && qty(P1, B_PHARM) === 3, 'cancel');
      const l = await M.call('transfers.list');
      A(l.ok && l.data.total === 2, 'list');
      return x.data.number;
    });
    await T('الجرد: ورقة برصيد النظام، والفرق يُثبت حركة «فرق جرد»', async () => {
      const sh = await M.call('counts.sheet', { branch_id: B_MAIN });
      A(sh.ok && sh.data.rows.some(p => p.id === P1 && p.qty === 17), 'sheet');
      const c = await M.call('counts.create', { branch_id: B_MAIN, items: [{ product_id: P1, counted_qty: 18 }, { product_id: P2, counted_qty: 19 }], note: 'جرد شهري' });
      A(c.ok && c.data.status === 'applied' && c.data.changes === 1 && qty(P1) === 18 && qty(P2) === 19, JSON.stringify(c.data && c.data.changes));
      const mv = await M.call('stock.moves', { branch_id: B_MAIN, reason: 'count' });
      A(mv.ok && mv.data.total === 1, 'count moves');
      return c.data.number;
    });
    await T('تنبيهات: النواقص تحت الحد الأدنى، وقرب انتهاء الصلاحية', async () => {
      const low = await M.call('stock.lowStock', { branch_id: B_MAIN });
      A(low.ok && Array.isArray(low.data.rows), 'low');
      const near = await M.call('stock.nearExpiry', { branch_id: B_MAIN, days: 400 });
      A(near.ok && near.data.count === 2 && near.data.expired === 0 && near.data.rows[0].batch_no === 'A-01', JSON.stringify(near.data.rows.map(x => x.batch_no)));
      const none = await M.call('stock.nearExpiry', { branch_id: B_MAIN, days: 10 });
      A(none.ok && none.data.count === 0, 'none');
      return low.data.count + ' نواقص';
    });
    await T('سداد لمورد يخصم من رصيده', async () => {
      const s0 = (await M.call('purchasing.supplierGet', { id: SUP })).data.balance;
      const x = await M.call('purchasing.payment', { supplier_id: SUP, amount: 50, date: '2026-12-05', method: 'bank' });
      A(x.ok && x.data.balance === s0 - 50, JSON.stringify(x.data));
      const ps = await M.call('purchasing.payments', { supplier_id: SUP });
      A(ps.ok && ps.data.total === 2, 'payments ' + ps.data.total);
      const rm = await M.call('purchasing.paymentRemove', { id: ps.data.rows[0].id });
      A(rm.ok && rm.data.balance === s0, 'remove');
      return 'balance ' + s0;
    });
    await T('إلغاء فاتورة شراء يعكس مخزونها ومدفوعاتها', async () => {
      const q0 = qty(P1), b0 = (await M.call('purchasing.supplierGet', { id: SUP })).data.balance;
      const bad = await M.call('purchasing.void', { id: PUR1, reason: '' });
      A(E(bad, 'REASON_REQUIRED'), JSON.stringify(bad.error));
      const x = await M.call('purchasing.void', { id: PUR1, reason: 'خطأ إدخال' });
      A(x.ok && x.data.void_at > 0 && x.data.paid === 0, JSON.stringify(x.error));
      A(qty(P1) === q0 - 10 && qty(P2) === 19 - 20, 'qty after void: ' + qty(P1) + '/' + qty(P2));
      const s = await M.call('purchasing.supplierGet', { id: SUP });
      A(s.data.balance === b0 - 80, 'balance ' + s.data.balance + ' expected ' + (b0 - 80));
      const again = await M.call('purchasing.void', { id: PUR1, reason: 'ثانية' });
      A(E(again, 'ALREADY_VOID'), JSON.stringify(again.error));
      const l = await M.call('purchasing.list', { supplier_id: SUP });
      A(l.ok && l.data.total === 3, 'list ' + l.data.total);
    });
    await T('المحاسب يدير المشتريات والمخزون، والكاشير لا', async () => {
      const x = await AC.call('stock.adjust', { branch_id: B_MAIN, items: [{ product_id: P2, qty: 1 }], note: 'محاسب' });
      A(x.ok, JSON.stringify(x.error));
      const y = await C.call('stock.adjust', { branch_id: B_MAIN, items: [{ product_id: P2, qty: 1 }] });
      A(E(y, 'FORBIDDEN'), JSON.stringify(y.error));
      await M.call('stock.adjust', { branch_id: B_MAIN, items: [{ product_id: P2, qty: -1 }], note: 'ترجيح' });
      const z = await C.call('purchasing.list'); A(E(z, 'FORBIDDEN'), 'cashier purchasing');
    });

    // ---------- المبيعات والكاشير ----------
    let S1, S3, CUST;
    await M.call('purchasing.create', { branch_id: B_MAIN, supplier_id: SUP, items: [{ product_id: P1, qty: 100, cost: 6 }, { product_id: P2, qty: 50, cost: 3 }] }); // تجديد رصيد البيع
    await T('البيع النقدي: ينقص المخزون ويسجل الدفعات والباقي ويُرقَّم', async () => {
      const q0 = qty(P1);
      const x = await C.call('sales.create', { branch_id: B_MAIN, method: 'cash', cash_received: 100, items: [{ product_id: P1, qty: 2 }] });
      A(x.ok, JSON.stringify(x.error)); S1 = x.data.sale.id;
      const s = x.data.sale;
      A(s.total === 20 && s.paid === 20 && x.data.change === 80 && s.change === 80 && /^S-\d{4}-00001$/.test(s.number), JSON.stringify({ t: s.total, c: x.data.change, n: s.number }));
      A(qty(P1) === q0 - 2 && s.items[0].qty === 2 && s.items[0].qty_base === 2 && s.payments.length === 1 && s.payments[0].method === 'cash', 'stock/items');
      A(s.by_name === 'كاشير الفحص' && s.user_id === 'u_cas', 'by_name');
      A(d.prepare('SELECT COUNT(*) AS c FROM outbox WHERE entity = ? AND synced_at IS NULL').get('sales').c === 1, 'outbox');
      return s.number;
    });
    await T('البيع بالوحدة الكبيرة (كرتون = 12): الكمية الأساس 12 والسعر 108', async () => {
      const q0 = qty(P1);
      const x = await C.call('sales.create', { branch_id: B_MAIN, method: 'card', items: [{ product_id: P1, qty: 1, unit: 'كرتون' }] });
      A(x.ok && x.data.sale.total === 108 && qty(P1) === q0 - 12 && x.data.sale.items[0].qty_base === 12 && x.data.sale.items[0].unit === 'كرتون', JSON.stringify(x.error || x.data.sale));
      const bad = await C.call('sales.create', { branch_id: B_MAIN, method: 'cash', items: [{ product_id: P1, qty: 1, unit: 'طن' }] });
      A(E(bad, 'BAD_UNIT'), JSON.stringify(bad.error));
      A(qty(P1) === q0 - 12, 'no change after error');
    });
    await T('الضريبة داخل السعر: 30 ج بـ14% = ضريبة 3.68 — وخارج السعر = 4.20', async () => {
      const a = await M.call('sales.create', { branch_id: B_MAIN, method: 'cash', items: [{ product_id: P3, qty: 1 }] });
      A(a.ok && a.data.sale.total === 30 && near(a.data.sale.tax, 3.68), JSON.stringify(a.data.sale));
      const s = await M.call('settings.save', { tax: { pricesIncludeTax: false } });
      A(s.ok && s.data.tax.pricesIncludeTax === false, 'settings');
      const b = await M.call('sales.create', { branch_id: B_MAIN, method: 'cash', items: [{ product_id: P3, qty: 1 }] });
      A(b.ok && near(b.data.sale.total, 34.2) && near(b.data.sale.tax, 4.2), JSON.stringify(b.data.sale));
      await M.call('settings.save', { tax: { pricesIncludeTax: true } });
      // المرتجعان يعيدان المخزون
      const r1 = await M.call('sales.return', { branch_id: B_MAIN, ref_sale_id: a.data.sale.id, items: [{ product_id: P3, qty: 1, price: 30, batch_id: a.data.sale.items[0].batch_id }], method: 'cash' });
      const r2 = await M.call('sales.return', { branch_id: B_MAIN, ref_sale_id: b.data.sale.id, items: [{ product_id: P3, qty: 1, price: 30, batch_id: b.data.sale.items[0].batch_id }], method: 'cash' });
      A(r1.ok && r1.data.sale.total === -30 && /^R-\d{4}-00001$/.test(r1.data.sale.number) && r2.ok && r2.data.sale.total === -34.2, JSON.stringify([r1.ok ? { t: r1.data.sale.total, n: r1.data.sale.number } : r1, r2.ok ? { t: r2.data.sale.total, n: r2.data.sale.number } : r2]));
      return 'tax=' + a.data.sale.tax;
    });
    await T('الأقرب صلاحية أولاً: 5 من التشغيلة الأسبق ثم 2 من التالية', async () => {
      const q0 = qty(P3);
      const x = await M.call('sales.create', { branch_id: B_MAIN, method: 'cash', items: [{ product_id: P3, qty: 7 }] });
      A(x.ok, JSON.stringify(x.error)); S3 = x.data.sale.id;
      const mv = d.prepare('SELECT batch_id, SUM(qty) AS q FROM stock_moves WHERE ref_type = ? AND ref_id = ? GROUP BY batch_id').all('sale', S3);
      const a = mv.find(m => m.batch_id === BATCH_A), b = mv.find(m => m.batch_id === BATCH_B);
      A(mv.length === 2 && a && a.q === -5 && b && b.q === -2 && qty(P3) === q0 - 7, JSON.stringify(mv));
      const det = await M.call('stock.detail', { id: P3, branch_id: B_MAIN });
      A(det.data.batches.length === 1 && det.data.batches[0].batch_no === 'B-01' && det.data.batches[0].qty === 3, JSON.stringify(det.data.batches));
      return 'A: 5، B: 2';
    });
    await T('الدفعات: 100 نقد + 8 بطاقة = 108، والمبلغ لا يطابق الإجمالي مرفوض', async () => {
      const q0 = qty(P1);
      const x = await C.call('sales.create', { branch_id: B_MAIN, payments: [{ method: 'cash', amount: 100 }, { method: 'card', amount: 8 }], items: [{ product_id: P1, qty: 1, unit: 'كرتون' }] });
      A(x.ok && x.data.sale.paid === 108 && x.data.sale.payments.length === 2, JSON.stringify(x.error));
      const bad = await C.call('sales.create', { branch_id: B_MAIN, payments: [{ method: 'cash', amount: 100 }], items: [{ product_id: P1, qty: 1, unit: 'كرتون' }] });
      A(E(bad, 'PAYMENT_MISMATCH'), JSON.stringify(bad.error));
      A(qty(P1) === q0 - 12, 'no change on mismatch');
      const wk = await C.call('sales.create', { branch_id: B_MAIN, payments: [{ method: 'wallet', amount: 9.9 }, { method: 'cash', amount: 0.1 }], items: [{ product_id: P1, qty: 1 }] });
      A(wk.ok && wk.data.sale.total === 10, 'wallet');
    });
    await T('الخصم وتعديل السعر ضمن حد الكاشير — وفوق حد الكاشير بموافقة مدير فقط (مرة واحدة، وبالرمز الصحيح)', async () => {
      const ok = await C.call('sales.create', { branch_id: B_MAIN, method: 'cash', items: [{ product_id: P1, qty: 1, discount: 5 }] });
      A(ok.ok && ok.data.sale.total === 9.5 && ok.data.sale.discount === 0.5, JSON.stringify(ok.error || ok.data.sale));
      const over = await C.call('sales.create', { branch_id: B_MAIN, method: 'cash', items: [{ product_id: P1, qty: 1, discount: 10 }] });
      A(E(over, 'NEED_APPROVAL') && over.error.extra && over.error.extra.action === 'discount', JSON.stringify(over.error));
      const ord = await C.call('sales.create', { branch_id: B_MAIN, method: 'cash', discount: 2, items: [{ product_id: P1, qty: 2 }] });
      A(E(ord, 'NEED_APPROVAL'), JSON.stringify(ord.error));
      const price = await C.call('sales.create', { branch_id: B_MAIN, method: 'cash', items: [{ product_id: P1, qty: 1, price: 9 }] });
      A(E(price, 'PRICE_FORBIDDEN'), JSON.stringify(price.error));
      const mgr = await M.call('sales.create', { branch_id: B_MAIN, method: 'cash', discount: 5, items: [{ product_id: P1, qty: 2, price: 9, discount: 50 }] });
      A(mgr.ok && mgr.data.sale.total === 4, JSON.stringify(mgr.error || mgr.data.sale));
      // رمز خاطئ مرفوض ولا يُنشئ موافقة — والرقم المجهول لا يُجيز شيئاً
      const wrong = await C.call('approvals.grant', { action: 'discount', user_id: 'u_mgr', pin: '0000' });
      A(E(wrong, 'BAD_PIN'), JSON.stringify(wrong.error));
      const notApprover = await C.call('approvals.grant', { action: 'discount', user_id: 'u_viw', pin: PIN });
      A(E(notApprover, 'BAD_PIN'), JSON.stringify(notApprover.error));
      const ghost = await C.call('sales.create', { branch_id: B_MAIN, method: 'cash', approval_id: 'no-such', items: [{ product_id: P1, qty: 1, discount: 10 }] });
      A(E(ghost, 'NEED_APPROVAL'), JSON.stringify(ghost.error));
      const n0 = d.prepare("SELECT COUNT(*) AS c FROM sales WHERE type = 'sale'").get().c;
      const aid = await grant(C, 'discount', { branch_id: B_MAIN, amount: 10, reason: 'عميل دائم' });
      // الموافقة لعمليتها فقط: لا تُجيز مرتجعاً ولا تُجيز تعديل سعر
      const otherAct = await C.call('sales.return', { branch_id: B_MAIN, approval_id: aid, items: [{ product_id: P1, qty: 1, price: 10 }], method: 'cash' });
      A(E(otherAct, 'NEED_APPROVAL'), JSON.stringify(otherAct.error));
      const withA = await C.call('sales.create', { branch_id: B_MAIN, method: 'cash', approval_id: aid, items: [{ product_id: P1, qty: 1, discount: 10 }] });
      A(withA.ok && withA.data.sale.total === 9, JSON.stringify(withA.error || withA.data.sale));
      const row = d.prepare('SELECT approval_id, by FROM sales WHERE id = ?').get(withA.data.sale.id);
      A(row.approval_id === aid && row.by === 'u_cas', 'approval linked, done by requester: ' + JSON.stringify(row));
      A(d.prepare('SELECT used_at, ref_id, approved_by, requested_by FROM approvals WHERE id = ?').get(aid).ref_id === withA.data.sale.id, 'consumed');
      // الموافقة مرة واحدة: الثانية بلا موافقة
      const reuse = await C.call('sales.create', { branch_id: B_MAIN, method: 'cash', approval_id: aid, items: [{ product_id: P1, qty: 1, discount: 10 }] });
      A(E(reuse, 'NEED_APPROVAL'), JSON.stringify(reuse.error));
      A(d.prepare('SELECT COUNT(*) AS c FROM sales WHERE type = \'sale\'').get().c === n0 + 1, 'no sale without approval');
      // خمسة أخطاء في الدقيقة توقف المحاولة في الجلسة نفسها
      await C.open();
      for (let i = 0; i < 5; i++) await call('approvals.grant', { action: 'discount', user_id: 'u_mgr', pin: '0000' });
      const locked = await call('approvals.grant', { action: 'discount', user_id: 'u_mgr', pin: PIN });
      A(E(locked, 'APPROVAL_LOCKED') && locked.error.message.indexOf('ثانية') > 0, JSON.stringify(locked.error));
      const aud = d.prepare("SELECT detail FROM audit_log WHERE action = 'approval.fail' ORDER BY rowid DESC LIMIT 1").get();
      A(aud && aud.detail.indexOf(PIN) < 0 && aud.detail.indexOf('0000') < 0, 'pin never audited: ' + aud.detail);
      const ap = await M.call('approvals.list', {});
      A(ap.ok && ap.data.rows.length === 1 && ap.data.rows[0].requested_name === 'كاشير الفحص' && ap.data.rows[0].approved_name === 'مدير الفحص' && ap.data.rows[0].used === true && ap.data.rows[0].amount === 10, JSON.stringify(ap.data.rows));
      const who = await C.call('approvals.approvers', { branch_id: B_MAIN });
      A(who.ok && who.data.rows.length === 1 && who.data.rows[0].user_id === 'u_mgr', JSON.stringify(who.data));
      return 'موافقة ' + aid.slice(0, 8);
    });
    await T('سياسة المخزون السالب: منع ← تحذير يؤكد ← سماح', async () => {
      const pv = d.prepare("SELECT id FROM products WHERE sku = 'SH-01-11'").get().id;
      await M.call('settings.save', { pos: { negativeStock: 'block' } });
      try {
      const a = await C.call('sales.create', { branch_id: B_MAIN, method: 'cash', items: [{ product_id: pv, qty: 1 }] });
      A(E(a, 'NEGATIVE_STOCK'), JSON.stringify(a.error));
      await M.call('settings.save', { pos: { negativeStock: 'warn' } });
      const b = await C.call('sales.create', { branch_id: B_MAIN, method: 'cash', items: [{ product_id: pv, qty: 1 }] });
      A(E(b, 'NEGATIVE_CONFIRM') && b.error.extra && b.error.extra.shortages.length === 1, JSON.stringify(b.error));
      const c = await C.call('sales.create', { branch_id: B_MAIN, method: 'cash', allowNegative: true, items: [{ product_id: pv, qty: 1 }] });
      A(c.ok && c.data.sale.total === 250 && qty(pv, B_MAIN) === -1, JSON.stringify(c.error));
      await M.call('settings.save', { pos: { negativeStock: 'allow' } });
      const e = await C.call('sales.create', { branch_id: B_MAIN, method: 'cash', items: [{ product_id: pv, qty: 1 }] });
      A(e.ok && qty(pv, B_MAIN) === -2, 'allow');
      return 'warn/block/allow';
      } finally { await M.call('settings.save', { pos: { negativeStock: 'warn' } }); }
    });
    await T('البيع الآجل: يقيّد على العميل، والسداد يخصم من رصيده', async () => {
      const c = await M.call('customers.save', { name: 'شركة الأمل للتجارة', phone: '0101', business_type: 'supermarket' });
      A(c.ok, JSON.stringify(c.error)); CUST = c.data.id;
      const x = await C.call('sales.create', { branch_id: B_MAIN, customer_id: CUST, method: 'credit', items: [{ product_id: P2, qty: 1 }] });
      A(x.ok && x.data.sale.paid === 15, JSON.stringify(x.error));
      const g = await M.call('customers.get', { id: CUST });
      A(g.data.balance === 15, 'balance ' + g.data.balance);
      const noCust = await C.call('sales.create', { branch_id: B_MAIN, method: 'credit', items: [{ product_id: P2, qty: 1 }] });
      A(E(noCust, 'CREDIT_NEEDS_CUSTOMER'), JSON.stringify(noCust.error));
      const pay = await M.call('customers.pay', { customer_id: CUST, amount: 15 });
      A(pay.ok && pay.data.balance === 0, JSON.stringify(pay.data));
      const lg = await M.call('customers.ledger', { customer_id: CUST });
      A(lg.ok && lg.data.rows.length === 2 && lg.data.rows[0].debit === 15 && lg.data.rows[1].credit === 15 && lg.data.rows[1].run === 0, JSON.stringify(lg.data.rows));
      return x.data.sale.number;
    });
    await T('عميل سريع من الكاشير بالاسم فقط', async () => {
      const x = await C.call('customers.quick', { name: 'عميل عابر' });
      A(x.ok && /^C\d{5}$/.test(x.data.code), JSON.stringify(x.data));
      const y = await C.call('customers.quick', { name: 'عميل عابر' });
      A(y.ok && y.data.id === x.data.id, 'same id');
      const s = await C.call('sales.create', { branch_id: B_MAIN, customer_name: 'عميل بالاسم من السلة', method: 'cash', items: [{ product_id: P1, qty: 1 }] });
      A(s.ok && s.data.sale.customer_name === 'عميل بالاسم من السلة', JSON.stringify(s.error));
      return x.data.code;
    });
    await T('التعليق والاسترجاع: السلة تعود كما كانت وبلا حركة مخزون', async () => {
      const q0 = qty(P1);
      const h = await C.call('sales.hold', { branch_id: B_MAIN, items: [{ product_id: P1, qty: 3 }, { product_id: P2, qty: 2, unit: 'علبة' }], note: 'طاولة 3' });
      A(h.ok && h.data.total === 60 && h.data.items === 2, JSON.stringify(h.data));
      const l = await C.call('sales.held', { branch_id: B_MAIN });
      A(l.ok && l.data.length === 1 && l.data[0].n === 2 && l.data[0].by_name === 'كاشير الفحص', JSON.stringify(l.data));
      A(qty(P1) === q0 && d.prepare('SELECT number FROM sales WHERE id = ?').get(h.data.id).number === null, 'no stock/no number');
      const rc = await C.call('sales.recall', { id: h.data.id });
      A(rc.ok && rc.data.cart && rc.data.cart.items.length === 2 && rc.data.cart.note === 'طاولة 3', JSON.stringify(rc.data));
      const e = await C.call('sales.held');
      A(e.ok && e.data.length === 0, 'held empty');
      const h2 = await C.call('sales.hold', { branch_id: B_MAIN, items: [{ product_id: P1, qty: 3 }] });
      const s = await C.call('sales.create', { branch_id: B_MAIN, method: 'cash', held_id: h2.data.id, items: [{ product_id: P1, qty: 3 }] });
      A(s.ok && qty(P1) === q0 - 3 && d.prepare('SELECT COUNT(*) AS c FROM sales WHERE id = ?').get(h2.data.id).c === 0, JSON.stringify(s.error));
      const h3 = await C.call('sales.hold', { branch_id: B_MAIN, items: [{ product_id: P1, qty: 1 }] });
      const dc = await C.call('sales.discard', { id: h3.data.id });
      A(dc.ok && d.prepare('SELECT COUNT(*) AS c FROM sale_items WHERE sale_id = ?').get(h3.data.id).c === 0, 'discard');
    });
    await T('المرتجع يعيد المخزون ويُرقَّم ببادئة R: الكاشير بموافقة مدير، وسعر الفاتورة الأصلية مقبول بلا صلاحية', async () => {
      const q0 = qty(P1);
      const need = await C.call('sales.return', { branch_id: B_MAIN, ref_sale_id: S1, items: [{ product_id: P1, qty: 1, price: 10 }], method: 'cash' });
      A(E(need, 'NEED_APPROVAL'), JSON.stringify(need.error));
      const aid = await grant(C, 'return', { branch_id: B_MAIN, amount: 10, reason: 'صنف تالف' });
      // الموافقة لا تُجيز سعراً غير سعر الفاتورة الأصلية
      const fp = await C.call('sales.return', { branch_id: B_MAIN, approval_id: aid, items: [{ product_id: P1, qty: 1, price: 7 }], method: 'cash' });
      A(E(fp, 'PRICE_FORBIDDEN'), JSON.stringify(fp.error));
      const x = await C.call('sales.return', { branch_id: B_MAIN, approval_id: aid, ref_sale_id: S1, items: [{ product_id: P1, qty: 1, price: 10 }], method: 'cash' });
      A(x.ok && x.data.sale.total === -10 && /^R-/.test(x.data.sale.number) && qty(P1) === q0 + 1, JSON.stringify(x.error || x.data.sale));
      A(x.data.sale.payments[0].amount === -10 && x.data.sale.ref_sale_id === S1, 'payments');
    });
    await T('سلامة المعاملة: فشل في منتصف البيع لا يترك فاتورة بلا مخزون ولا العكس', async () => {
      const q0 = qty(P1), n0 = d.prepare('SELECT COUNT(*) AS c FROM sales').get().c, o0 = d.prepare('SELECT COUNT(*) AS c FROM outbox').get().c;
      d.exec("CREATE TRIGGER probe_fail BEFORE INSERT ON sale_payments WHEN NEW.method = 'card' BEGIN SELECT RAISE(ABORT, 'probe'); END");
      const x = await C.call('sales.create', { branch_id: B_MAIN, method: 'card', items: [{ product_id: P1, qty: 2 }] });
      d.exec('DROP TRIGGER probe_fail');
      A(!x.ok, 'should fail');
      A(qty(P1) === q0 && d.prepare('SELECT COUNT(*) AS c FROM sales').get().c === n0 && d.prepare('SELECT COUNT(*) AS c FROM outbox').get().c === o0, 'nothing changed');
      const ok = await C.call('sales.create', { branch_id: B_MAIN, method: 'card', items: [{ product_id: P1, qty: 2 }] });
      A(ok.ok && qty(P1) === q0 - 2, 'works after');
      return x.error.message.slice(0, 60);
    });
    await T('قائمة المبيعات: المالك يراها كلها والكاشير فواتيره فقط', async () => {
      const all = await M.call('sales.list', {});
      const own = await C.call('sales.list', {});
      A(all.ok && own.ok && all.data.own === false && own.data.own === true, 'flags');
      A(own.data.rows.every(s => s.by === 'u_cas') && own.data.total < all.data.total, 'cashier rows ' + own.data.total + '/' + all.data.total);
      const g = await C.call('sales.get', { id: S3 });
      A(E(g, 'FORBIDDEN'), JSON.stringify(g.error));
      const gm = await M.call('sales.get', { id: S3 });
      A(gm.ok && gm.data.items.length === 2, 'manager get');
    });
    await T('الإلغاء: يعكس المخزون ويتطلب تسبيباً ولا يتكرر — والكاشير لا يلغي إلا بموافقة مدير', async () => {
      const q0 = qty(P3);
      const c = await C.call('sales.void', { id: S3, reason: 'خطأ' });
      A(E(c, 'NEED_APPROVAL'), JSON.stringify(c.error));
      const nr = await M.call('sales.void', { id: S3, reason: '' });
      A(E(nr, 'REASON_REQUIRED'), JSON.stringify(nr.error));
      const x = await M.call('sales.void', { id: S3, reason: 'إدخال خاطئ' });
      A(x.ok && x.data.void_at > 0 && x.data.void_reason === 'إدخال خاطئ' && qty(P3) === q0 + 7, JSON.stringify(x.error));
      const mv = d.prepare("SELECT qty FROM stock_moves WHERE ref_type = 'sale' AND ref_id = ?").all(S3);
      A(mv.length === 4 && mv.reduce((s, m) => s + m.qty, 0) === 0, JSON.stringify(mv));
      const again = await M.call('sales.void', { id: S3, reason: 'ثانية' });
      A(E(again, 'ALREADY_VOID'), JSON.stringify(again.error));
      const paid = d.prepare("SELECT COUNT(*) AS c FROM sales s JOIN sale_payments p ON p.sale_id = s.id WHERE s.id = ? AND s.status = 'paid'").get(S3).c;
      A(paid === 0, 'not counted as paid');
      // كاشير بموافقة: الإلغاء ينفَّذ باسمه ويُسجَّل باسم من وافق
      const s2 = await C.call('sales.create', { branch_id: B_MAIN, method: 'cash', items: [{ product_id: P1, qty: 1 }] });
      const q1 = qty(P1);
      const noReason = await C.call('sales.void', { id: s2.data.sale.id, reason: '' });
      A(E(noReason, 'REASON_REQUIRED'), JSON.stringify(noReason.error));
      const aid = await grant(C, 'void', { branch_id: B_MAIN, amount: 10, reason: 'إلغاء بأمر المدير' });
      const cv = await C.call('sales.void', { id: s2.data.sale.id, reason: 'أخطأ الكاشير', approval_id: aid });
      A(cv.ok && cv.data.void_reason === 'أخطأ الكاشير' && qty(P1) === q1 + 1, JSON.stringify(cv.error || cv.data));
      A(d.prepare('SELECT void_by, approval_id FROM sales WHERE id = ?').get(s2.data.sale.id).approval_id === aid, 'void approval linked');
      return qty(P3) + ' علبة';
    });
    await T('إلغاء بيع آجل يعكس قيد العميل', async () => {
      const c = await M.call('customers.save', { name: 'عميل الإلغاء', business_type: 'supermarket' });
      const s = await M.call('sales.create', { branch_id: B_MAIN, customer_id: c.data.id, method: 'credit', items: [{ product_id: P2, qty: 2 }] });
      const g1 = await M.call('customers.get', { id: c.data.id });
      A(g1.data.balance === 30, 'before ' + g1.data.balance);
      const v = await M.call('sales.void', { id: s.data.sale.id, reason: 'إلغاء آجل' });
      const g2 = await M.call('customers.get', { id: c.data.id });
      A(v.ok && g2.data.balance === 0, 'after ' + g2.data.balance);
      const lg = await M.call('customers.ledger', { customer_id: c.data.id });
      A(lg.data.rows.length === 2 && lg.data.rows[1].kind === 'void', JSON.stringify(lg.data.rows.map(x => x.kind)));
    });
    await T('بيع بخصائص مساحة (مهن القص): الكمية مساحة والوحدة م²', async () => {
      const g = await M.call('catalog.save', { name: 'زجاج عادي 6م', business_type: 'glass', unit: 'م²', price: 300, track_stock: false, attrs: { thickness: '6' } });
      A(g.ok, JSON.stringify(g.error));
      const s = await M.call('sales.create', { branch_id: B_MAIN, method: 'cash', items: [{ product_id: g.data.id, qty: 1.2, area: true, unit: 'م²', attrs: { width: 120, height: 100 } }] });
      A(s.ok && near(s.data.sale.total, 360) && s.data.sale.items[0].unit === 'م²' && s.data.sale.items[0].attrs.width === 120, JSON.stringify(s.error || s.data.sale));
      return s.data.sale.total;
    });

    // ---------- الأقسام (المهن): كل قسم مستقل بأدواته وحقوله وأصنافه وعملائه ----------
    await T('كل قسم يرى أصنافه وتصنيفاته وعملائه فقط — والكاشير لا يبيع صنف قسم آخر', async () => {
      const sup = await M.call('catalog.list', { business_type: 'supermarket', limit: 500 });
      const pha = await M.call('catalog.list', { business_type: 'pharmacy', limit: 500 });
      const all = await M.call('catalog.list', { limit: 500 });
      A(sup.ok && pha.ok && sup.data.total + pha.data.total < all.data.total && sup.data.rows.every(p => p.business_type === 'supermarket') && pha.data.rows.every(p => p.business_type === 'pharmacy'), JSON.stringify([sup.data.total, pha.data.total, all.data.total]));
      A(pha.data.rows.some(p => p.id === P3) && sup.data.rows.some(p => p.id === P1), 'membership');
      const look = await C.call('catalog.lookup', { code: '6222001', branch_id: B_MAIN, business_type: 'supermarket' });
      A(look.ok && look.data.found === false && look.data.otherSection === 'صيدلية', JSON.stringify(look.data));
      const own = await C.call('catalog.lookup', { code: '6222001', branch_id: B_MAIN, business_type: 'pharmacy' });
      A(own.ok && own.data.found && own.data.id === P3, 'own section lookup');
      const other = await C.call('sales.create', { branch_id: B_MAIN, business_type: 'pharmacy', method: 'cash', items: [{ product_id: P1, qty: 1 }] });
      A(E(other, 'OTHER_SECTION'), JSON.stringify(other.error));
      const q0 = qty(P3);
      const ok = await C.call('sales.create', { branch_id: B_MAIN, business_type: 'pharmacy', method: 'cash', items: [{ product_id: P3, qty: 1 }] });
      A(ok.ok && ok.data.sale.business_type === 'pharmacy' && qty(P3) === q0 - 1, JSON.stringify(ok.error || ok.data.sale.business_type));
      const rc = await M.call('print.receipt', { id: ok.data.sale.id });
      A(rc.ok && rc.data.html.indexOf('فاتورة بيع') > 0, 'receipt label by section');
      const sl = await M.call('sales.list', { business_type: 'pharmacy', limit: 500 });
      A(sl.ok && sl.data.rows.length === 1 && sl.data.rows.every(s => s.business_type === 'pharmacy'), 'sales list by section: ' + sl.data.rows.length);
      const cusS = await M.call('customers.save', { name: 'زبون سوبر', business_type: 'supermarket' });
      const cusP = await M.call('customers.save', { name: 'مريض صيدلية', business_type: 'pharmacy' });
      A(cusS.ok && cusP.ok && cusS.data.business_type === 'supermarket' && cusP.data.business_type === 'pharmacy', JSON.stringify(cusS.error || cusP.error));
      const lp = await M.call('customers.list', { business_type: 'pharmacy', q: 'مريض صيدلية' });
      A(lp.ok && lp.data.total === 1 && lp.data.rows[0].id === cusP.data.id, 'customers by section');
      const qk = await C.call('customers.quick', { name: 'زبون سريع', business_type: 'pharmacy' });
      A(qk.ok && qk.data.business_type === 'pharmacy', 'quick customer in section');
      const catP = await M.call('catalog.categorySave', { name: 'أدوية', business_type: 'pharmacy' });
      const catS = await M.call('catalog.categorySave', { name: 'أدوية', business_type: 'supermarket' });
      A(catP.ok && catS.ok, 'same name in two sections: ' + JSON.stringify(catP.error || catS.error));
      const dupCat = await M.call('catalog.categorySave', { name: 'أدوية', business_type: 'pharmacy' });
      A(E(dupCat, 'DUP_NAME'), 'dup within section: ' + JSON.stringify(dupCat.error));
      const catsP = await M.call('catalog.categories', { business_type: 'pharmacy' });
      A(catsP.ok && catsP.data.length === 1 && catsP.data[0].name === 'أدوية', 'categories by section: ' + JSON.stringify(catsP.data));
      const bal = await M.call('stock.balance', { business_type: 'pharmacy', limit: 500 });
      A(bal.ok && bal.data.rows.length > 0 && bal.data.rows.every(p => p.business_type === 'pharmacy'), 'stock by section');
      return sup.data.total + ' + ' + pha.data.total + ' من ' + all.data.total;
    });
    await T('إيقاف قسم فيه أصناف مرفوض، وإيقاف قسم فارغ يُخفيه ويعود بتفعيله', async () => {
      const inUse = await M.call('professions.disable', { id: 'clothing' });
      A(E(inUse, 'IN_USE') && /صنفاً/.test(inUse.error.message), JSON.stringify(inUse.error));
      const en = await M.call('professions.enable', { id: 'bakery' }); A(en.ok, JSON.stringify(en.error));
      const l = await M.call('professions.list');
      A(l.data.find(x => x.id === 'bakery').products === 0, 'empty');
      const dis = await M.call('professions.disable', { id: 'bakery' }); A(dis.ok, JSON.stringify(dis.error));
      const reg = await M.call('meta.registry');
      A(reg.data.enabled.indexOf('bakery') < 0 && reg.data.enabled.length === 4, JSON.stringify(reg.data.enabled));
      const after = await M.call('catalog.save', { name: 'خبز', business_type: 'bakery', price: 1 });
      A(E(after, 'PROF_DISABLED'), JSON.stringify(after.error));
      const c = await C.call('professions.disable', { id: 'bakery' }); A(E(c, 'FORBIDDEN'), 'cashier cannot disable');
      const re = await M.call('professions.enable', { id: 'bakery' }); A(re.ok && re.data.row.active === 1, 're-enable');
      await M.call('professions.disable', { id: 'bakery' });
    });
    await T('ترقية قاعدة قديمة: مهن الأصناف والعملاء القائمة تصير أقساماً، وما بلا قسم يلحق بأولها', async () => {
      const c5 = companies.create('شركة الأقسام');
      A(c5.ok, JSON.stringify(c5));
      try {
        const d5 = erpDb.get(String(c5.id)).db, prof = require('../src/main/erp/professions');
        A(d5.prepare('SELECT COUNT(*) AS c FROM professions').get().c === 0, 'fresh: none');
        const ins = d5.prepare("INSERT INTO products(id,name,business_type,unit,price,at) VALUES(?,?,?,'قطعة',1,1)");
        ins.run('x1', 'صنف قديم 1', 'pharmacy'); ins.run('x2', 'صنف قديم 2', 'pharmacy'); ins.run('x3', 'صنف قديم 3', 'clothing'); ins.run('x4', 'صنف بلا نوع', null);
        d5.prepare("INSERT INTO customers(id,code,name,at) VALUES('k1','C1','عميل قديم',1)").run();
        prof.seed(d5); // كما يوم الترقية: لا جدول أقسام بعد — تُستعاد من البيانات
        A(prof.enabledIds(d5).join(',') === 'pharmacy,clothing', JSON.stringify(prof.enabledIds(d5)));
        A(d5.prepare("SELECT business_type FROM products WHERE id = 'x4'").get().business_type === 'pharmacy', 'attached to first');
        A(d5.prepare("SELECT business_type FROM customers WHERE id = 'k1'").get().business_type === 'pharmacy', 'customer attached');
      } finally { companies.remove(c5.id); }
      const c6 = companies.create('شركة أول قسم');
      try {
        const d6 = erpDb.get(String(c6.id)).db, prof = require('../src/main/erp/professions');
        d6.prepare("INSERT INTO products(id,name,unit,price,at) VALUES('y1','مستورد بلا نوع','قطعة',1,1)").run();
        prof.enable(d6, 'glass', null);
        A(d6.prepare("SELECT business_type FROM products WHERE id = 'y1'").get().business_type === 'glass', 'first section attaches');
      } finally { companies.remove(c6.id); }
    });

    // ---------- الورديات ----------
    let SHIFT;
    await T('الوردية: المتوقع = الافتتاحي + النقدية − المرتجع + الإيداع − الصرف، والإغلاق يثبت فرق العد', async () => {
      const o = await M.call('shifts.open', { branch_id: B_MAIN, opening_float: 100 });
      A(o.ok && o.data.status === 'open' && /^SH-\d{4}-00001$/.test(o.data.number), JSON.stringify(o.error)); SHIFT = o.data.id;
      const dup = await M.call('shifts.open', { branch_id: B_MAIN, opening_float: 0 });
      A(E(dup, 'SHIFT_OPEN'), JSON.stringify(dup.error));
      const cur = await C.call('shifts.current', { branch_id: B_MAIN });
      A(cur.ok && cur.data.open === true && cur.data.mine === false, JSON.stringify(cur.data.mine));
      await C.call('sales.create', { branch_id: B_MAIN, method: 'cash', items: [{ product_id: P2, qty: 1 }] });
      await C.call('sales.create', { branch_id: B_MAIN, method: 'card', items: [{ product_id: P2, qty: 1 }] });
      await C.call('sales.create', { branch_id: B_MAIN, customer_id: CUST, method: 'credit', items: [{ product_id: P2, qty: 1 }] });
      let x = await M.call('shifts.xReport', { id: SHIFT });
      A(x.data.summary.expectedCash === 115 && x.data.summary.sales === 45 && x.data.summary.count === 3, JSON.stringify(x.data.summary));
      const nr = await M.call('shifts.cashMove', { id: SHIFT, type: 'in', amount: 20 });
      A(E(nr, 'REASON_REQUIRED'), JSON.stringify(nr.error));
      const i = await M.call('shifts.cashMove', { id: SHIFT, type: 'in', amount: 20, reason: 'زيادة رصيد' });
      A(i.ok && i.data.summary.expectedCash === 135, 'in ' + i.data.summary.expectedCash);
      const o2 = await M.call('shifts.cashMove', { id: SHIFT, type: 'out', amount: 30, reason: 'مصروف' });
      A(o2.ok && o2.data.summary.expectedCash === 105, 'out ' + o2.data.summary.expectedCash);
      // المرتجع في وردية الكاشير: يحتاج موافقة — فيُنفَّذ هنا بالمدير مباشرة
      const retNeed = await C.call('sales.return', { branch_id: B_MAIN, items: [{ product_id: P2, qty: 1, price: 15 }], method: 'cash' });
      A(E(retNeed, 'NEED_APPROVAL'), JSON.stringify(retNeed.error));
      const ret = await M.call('sales.return', { branch_id: B_MAIN, items: [{ product_id: P2, qty: 1, price: 15 }], method: 'cash' });
      A(ret.ok, JSON.stringify(ret.error));
      x = await M.call('shifts.xReport', { id: SHIFT });
      A(x.data.summary.expectedCash === 90 && x.data.summary.returns === -15 && x.data.summary.net === 30, JSON.stringify(x.data.summary));
      const bad = await M.call('shifts.close', { id: SHIFT });
      A(E(bad, 'COUNT_REQUIRED'), JSON.stringify(bad.error));
      const cl = await M.call('shifts.close', { id: SHIFT, counted_cash: 88, note: 'fr' });
      A(cl.ok && cl.data.status === 'closed' && cl.data.summary.diff === -2 && cl.data.summary.countedCash === 88, JSON.stringify(cl.data.summary));
      const none = await C.call('shifts.current', { branch_id: B_MAIN });
      A(none.ok && none.data.open === false, 'closed');
      const l = await M.call('shifts.list', { branch_id: B_MAIN });
      A(l.ok && l.data.total === 1 && l.data.rows[0].user_name === 'مدير الفحص', 'list');
      return 'diff=' + cl.data.summary.diff;
    });
    await T('وردية مستخدم آخر لا تُغلق ولا تُدار إلا بالمالك أو المدير', async () => {
      const o = await M.call('shifts.open', { branch_id: B_MAIN, opening_float: 0 });
      const c = await C.call('shifts.close', { id: o.data.id, counted_cash: 0 });
      A(E(c, 'FORBIDDEN'), JSON.stringify(c.error));
      const mv = await C.call('shifts.cashMove', { id: o.data.id, type: 'in', amount: 1, reason: 'x' });
      A(E(mv, 'FORBIDDEN'), JSON.stringify(mv.error));
      const v = await V.call('shifts.open', { branch_id: B_MAIN });
      A(E(v, 'FORBIDDEN'), JSON.stringify(v.error));
      const own = await C.call('shifts.open', { branch_id: B_PHARM, opening_float: 10 });
      A(own.ok, JSON.stringify(own.error));
      const cl = await M.call('shifts.close', { id: own.data.id, counted_cash: 10 });
      A(cl.ok && cl.data.summary.diff === 0, JSON.stringify(cl.error));
      await M.call('shifts.close', { id: o.data.id, counted_cash: 0 });
    });
    await T('اشتراط وردية مفتوحة للبيع', async () => {
      await M.call('settings.save', { pos: { requireShift: true } });
      try {
        const x = await C.call('sales.create', { branch_id: B_MAIN, method: 'cash', items: [{ product_id: P1, qty: 1 }] });
        A(E(x, 'NO_SHIFT'), JSON.stringify(x));
        const o = await M.call('shifts.open', { branch_id: B_MAIN, opening_float: 0 });
        const y = await C.call('sales.create', { branch_id: B_MAIN, method: 'cash', items: [{ product_id: P1, qty: 1 }] });
        A(y.ok && y.data.sale.shift_id === o.data.id, 'with open shift: ' + JSON.stringify(y.error));
        await M.call('shifts.close', { id: o.data.id, counted_cash: 15 });
      } finally { await M.call('settings.save', { pos: { requireShift: false } }); }
    });

    // ---------- العملاء والمصروفات ----------
    await T('العميل: حقول ديناميكية إلزامية بحسب المهنة، ولا يُحذف ورصيده غير مسدد', async () => {
      const c = await M.call('customers.save', { name: 'مريض', phone: '02', business_type: 'supermarket' });
      const e1 = await M.call('customers.entry', { customer_id: c.data.id, amount: 500, type: 'debit', kind: 'opening' });
      A(e1.ok && e1.data.balance === 500, JSON.stringify(e1.data));
      const over = await M.call('customers.pay', { customer_id: c.data.id, amount: 600 });
      A(E(over, 'OVERPAY'), JSON.stringify(over.error));
      const rm = await M.call('customers.remove', { id: c.data.id });
      A(E(rm, 'HAS_BALANCE'), JSON.stringify(rm.error));
      const l = await M.call('customers.list', { q: 'مريض' });
      A(l.ok && l.data.rows[0].balance === 500, 'list balance');
      await M.call('customers.pay', { customer_id: c.data.id, amount: 500 });
      const rm2 = await M.call('customers.remove', { id: c.data.id });
      A(rm2.ok, JSON.stringify(rm2.error));
      const lc = await M.call('customers.lookup', { q: 'الأمل' });
      A(lc.ok && lc.data.length === 1, 'lookup');
    });
    await T('استيراد العملاء الحاليين من «قائمة الأسعار»', async () => {
      db.setItem('pq5_c', JSON.stringify([{ id: 'c1', name: 'عميل قديم', phone: '010', address: 'القاهرة' }]));
      const x = await AC.call('customers.importLegacy');
      A(x.ok && x.data.imported === 1, JSON.stringify(x.data));
    });
    await T('المصروفات: بند وحركة بصورة، ولا يُحذف بند له مصروفات', async () => {
      const k = await M.call('expenses.categorySave', { name: 'وقود' });
      A(k.ok, JSON.stringify(k.error));
      const dup = await M.call('expenses.categorySave', { name: 'وقود' });
      A(E(dup, 'DUP_NAME') || (dup.ok === false), JSON.stringify(dup.error));
      const x = await M.call('expenses.save', { branch_id: B_MAIN, category_id: k.data.id, amount: 150, date: '2026-12-08', note: 'بنزين', image: 'data:image/png;base64,iVBORw0KGgo=' });
      A(x.ok && x.data.has_image !== false && x.data.amount === 150, JSON.stringify(x.error));
      const l = await M.call('expenses.list', { branch_id: B_MAIN, from: '2026-12-01', to: '2026-12-31' });
      A(l.ok && l.data.sum === 150 && l.data.rows[0].category_name === 'وقود', JSON.stringify(l.data));
      const inUse = await M.call('expenses.categoryRemove', { id: k.data.id });
      A(E(inUse, 'IN_USE'), JSON.stringify(inUse.error));
      const no = await C.call('expenses.list'); A(E(no, 'FORBIDDEN'), JSON.stringify(no.error));
      const img = await M.call('expenses.get', { id: x.data.id });
      A(img.ok && img.data.image && img.data.image.indexOf('data:image/png;base64') === 0, 'image stored');
      await M.call('expenses.remove', { id: x.data.id });
      const after = await M.call('expenses.list', { branch_id: B_MAIN });
      A(after.ok && after.data.total === 0, 'soft removed');
    });

    // ---------- التقارير ----------
    await T('لوحة المدير تطابق أرقام قاعدة البيانات (مبيعات، صافي، ربح، مصروفات، فروع)', async () => {
      const x = await M.call('reports.dashboard', { from: '2026-01-01', to: '2026-12-31' });
      A(x.ok, JSON.stringify(x.error));
      const k = x.data.kpi;
      const exp = d.prepare("SELECT COALESCE(SUM(total),0) AS t, COUNT(*) AS n FROM sales WHERE status = 'paid' AND type = 'sale'").get();
      const ret = d.prepare("SELECT COALESCE(SUM(total),0) AS t, COUNT(*) AS n FROM sales WHERE status = 'paid' AND type = 'return'").get();
      A(near(k.sales, exp.t) && k.count === exp.n && near(k.returns, ret.t) && near(k.net, exp.t + ret.t), JSON.stringify({ k, exp: exp.t, ret: ret.t }));
      // ربح المرتجع (أسطره موجبة كما سُجلت) يُخصم لا يُجمع
      const pr = d.prepare("SELECT COALESCE(SUM(CASE WHEN s.type = 'return' THEN -(si.line_total - si.qty_base * si.cost) ELSE (si.line_total - si.qty_base * si.cost) END),0) AS p FROM sale_items si JOIN sales s ON s.id = si.sale_id WHERE s.status = 'paid'").get().p;
      A(near(k.profit, pr), 'profit ' + k.profit + ' vs ' + pr);
      A(x.data.expenses === 0, 'expenses ' + x.data.expenses);
      const bs = x.data.byBranch.reduce((s, b) => s + b.v, 0);
      A(near(bs, exp.t), 'byBranch');
      A(x.data.series.length >= 1 && x.data.series.length <= 12 && /^\d{4}-\d{2}$/.test(x.data.series[0].label), 'series monthly ' + x.data.series.length + ' ' + JSON.stringify(x.data.series[0]));
      const y = await M.call('reports.dashboard', {});
      A(y.ok && y.data.series.length === 1, 'today series ' + y.data.series.length);
      A(y.data.alerts.openShifts === 0 && Array.isArray(y.data.byPayment) && y.data.byPayment.some(p => p.label === 'cash'), 'alerts');
      return 'sales=' + k.sales + ' profit=' + k.profit;
    });
    await T('تقرير المبيعات مجمّعاً: بالصنف واليوم والكاشير وطريقة الدفع', async () => {
      for (const g of ['item', 'day', 'cashier', 'payment', 'branch', 'hour', 'customer']) {
        const x = await M.call('reports.sales', { group_by: g, from: '2026-01-01', to: '2026-12-31' });
        A(x.ok && x.data.rows.length > 0 && x.data.rows.every(r => typeof r.total === 'number'), g + ': ' + JSON.stringify(x.error));
        if (g === 'item') A(typeof x.data.rows[0].profit === 'number' && typeof x.data.rows[0].qty === 'number', 'item fields');
        if (g === 'cashier') A(x.data.rows.some(r => r.name === 'كاشير الفحص'), 'cashier names');
      }
      const bad = await M.call('reports.sales', { group_by: 'nope' });
      A(E(bad, 'BAD_GROUP'), JSON.stringify(bad.error));
      const f = await M.call('reports.sales', { group_by: 'payment', from: '2026-01-01', to: '2026-12-31', type: 'return' });
      A(f.ok && f.data.rows.every(r => r.total < 0), 'returns negative');
    });
    await T('تقارير المخزون والمشتريات والموردين والضريبة والعملاء والورديات', async () => {
      const v = await M.call('reports.stock', { branch_id: B_MAIN });
      A(v.ok && v.data.items > 0 && v.data.totalCost > 0 && v.data.byCategory.length > 0, 'valuation');
      const m = await M.call('reports.movements', { branch_id: B_MAIN, from: '2026-01-01', to: '2026-12-31' });
      A(m.ok && m.data.summary.some(s => s.reason === 'sale'), 'movements');
      const p = await M.call('reports.purchases', { from: '2026-01-01', to: '2026-12-31' });
      A(p.ok && p.data.totals && p.data.rows.length === 4, 'purchases ' + p.data.rows.length);
      const sb = await M.call('reports.supplierBalances');
      A(sb.ok && sb.data.rows.length === 1, 'supplier balances');
      const vat = await M.call('reports.vat', { from: '2026-01-01', to: '2026-12-31' });
      const expTax = d.prepare("SELECT COALESCE(SUM(tax),0) AS t FROM sales WHERE status = 'paid'").get().t;
      A(vat.ok && near(vat.data.salesTax, expTax), 'vat ' + vat.data.salesTax + ' vs ' + expTax);
      const cu = await M.call('reports.customers');
      A(cu.ok && typeof cu.data.total === 'number', 'customers');
      const sh = await M.call('reports.shifts', { branch_id: B_MAIN });
      A(sh.ok && sh.data.rows.length === 3 && sh.data.rows[0].summary, 'shifts ' + sh.data.rows.length);
      const ex = await M.call('reports.expenses', { from: '2026-01-01', to: '2026-12-31' });
      A(ex.ok && ex.data.total === 0, 'expenses');
      const denied = await C.call('reports.dashboard');
      A(E(denied, 'FORBIDDEN'), JSON.stringify(denied.error));
    });
    await T('سجل التدقيق وإحصاءات النظام', async () => {
      const x = await M.call('meta.audit', { q: 'sale.void' });
      A(x.ok && x.data.total >= 1 && x.data.rows[0].action === 'sale.void', JSON.stringify(x.data && x.data.rows[0]));
      const s = await M.call('meta.stats');
      A(s.ok && s.data.products > 9 && s.data.branches === 4 && s.data.sales > 15 && s.data.schema === 4 && s.data.pendingSync > 0, JSON.stringify([s.data.products, s.data.branches, s.data.sales, d.prepare('SELECT name FROM branches').all().map(b => b.name)]));
      const dv = await C.call('meta.audit'); A(E(dv, 'FORBIDDEN'), JSON.stringify(dv.error));
      return s.data.pendingSync + ' سجلاً جاهزة للمزامنة';
    });

    // ---------- الطباعة ----------
    await T('الإيصال: بيانات الشركة والفرع والكاشير والبنود والإجمالي والضريبة، بعرض 80 و58', async () => {
      const x = await M.call('print.receipt', { id: S1 });
      A(x.ok && x.data.width === 80 && x.data.html.indexOf(active.name) > 0 && x.data.html.indexOf('مياه معدنية 500مل') > 0 && x.data.html.indexOf('S-') > 0 && x.data.html.indexOf('20.00') > 0 && x.data.html.indexOf('الباقي') > 0 && x.data.html.indexOf('كاشير الفحص') > 0 && x.data.html.indexOf('الفرع الرئيسي') > 0, 'html');
      A(x.data.html.indexOf('<!--PQERP_QR-->') > 0, 'qr slot');
      const y = await M.call('print.receipt', { id: S3, width: 58 });
      A(y.ok && y.data.width === 58 && y.data.html.indexOf('@page{size:58mm auto') > 0 && y.data.html.indexOf('بانادول اكسترا 24 قرص') > 0, '58mm');
      const cf = await C.call('print.receipt', { id: S3 });
      A(E(cf, 'FORBIDDEN'), JSON.stringify(cf.error));
      const own = await C.call('print.receipt', { id: S1 });
      A(own.ok && own.data.html.indexOf('<script') < 0, 'own receipt');
      return x.data.html.length + ' حرفاً';
    });
    await T('تقرير الوردية X و Z', async () => {
      const x = await M.call('print.shift', { id: SHIFT, title: 'تقرير Z — إغلاق الوردية' });
      A(x.ok && x.data.html.indexOf('تقرير Z') > 0 && x.data.html.indexOf('النقدية المتوقعة') > 0 && x.data.html.indexOf('فرق العد') > 0 && x.data.html.indexOf('-2.00') > 0, 'z');
      const l = await M.call('shifts.list', { branch_id: B_MAIN });
      const y = await M.call('print.shift', { id: l.data.rows[0].id });
      A(y.ok && y.data.html.indexOf('تقرير ') > 0 && y.data.html.indexOf('النقدية المتوقعة') > 0, 'report');
    });
    await T('فتح الدرج: أمر خام ESC p في الوضع الجاف، ورسالة واضحة بلا طابعة', async () => {
      process.env.PQ_ERP_RAW_DRY = '1';
      const x = await C.call('print.drawer', { printer: 'X' });
      A(x.ok && x.data && x.data.dry === true && x.data.bytes.join(',') === '27,112,0,25,250', JSON.stringify(x));
      delete process.env.PQ_ERP_RAW_DRY;
      const y = await C.call('print.drawer', {});
      A(y.ok && y.data && y.data.ok === false && /طابعة/.test(y.data.error), JSON.stringify(y));
      const denied = await AC.call('print.drawer', { printer: 'X' }); A(E(denied, 'FORBIDDEN'), JSON.stringify(denied.error));
    });
    await T('عامل الطباعة الخام يشتغل ويرد (بطابعة غير موجودة: خطأ واضح بلا تعليق)', async () => {
      const r = await Promise.race([require('../src/main/erp/rawprint').send('PQ-PROBE-NO-PRINTER', [27, 112, 0, 25, 250]), sleep(20000).then(() => ({ ok: true, timeout: true }))]);
      require('../src/main/erp/rawprint').stop();
      A(r && r.ok === false && !r.timeout && /OpenPrinter/.test(r.error || ''), JSON.stringify(r));
      return r.error;
    });

    // ---------- الصلاحيات والعزل ----------
    await T('المحاسب: يدير الأصناف والمخزون ولا يبيع ولا يلغي ولا يفتح وردية', async () => {
      const s = await AC.open();
      A(s.data.role === 'accountant' && s.data.can.sell === false && s.data.can.catalog === true, 'role');
      const a = await AC.call('sales.create', { branch_id: B_MAIN, method: 'cash', items: [{ product_id: P1, qty: 1 }] });
      A(E(a, 'FORBIDDEN'), JSON.stringify(a.error));
      const b = await AC.call('sales.void', { id: S1, reason: 'x' }); A(E(b, 'FORBIDDEN'), JSON.stringify(b.error));
      const c = await AC.call('shifts.open', { branch_id: B_MAIN }); A(E(c, 'FORBIDDEN'), JSON.stringify(c.error));
      const d1 = await AC.call('settings.save', { pos: { requireShift: true } }); A(E(d1, 'FORBIDDEN'), JSON.stringify(d1.error));
      const e = await AC.call('branches.save', { name: 'x' }); A(E(e, 'FORBIDDEN'), JSON.stringify(e.error));
      const f = await AC.call('reports.dashboard'); A(f.ok, 'accountant reports');
    });
    await T('الكاشير: يبيع ولا يلغي ولا يرى التقارير ولا الإعدادات', async () => {
      const v = await C.call('sales.void', { id: S1, reason: 'x' }); A(E(v, 'NEED_APPROVAL'), JSON.stringify(v.error));
      const rp = await C.call('reports.sales', { group_by: 'day' }); A(E(rp, 'FORBIDDEN'), JSON.stringify(rp.error));
      const st = await C.call('settings.save', { tax: { defaultRate: 1 } }); A(E(st, 'FORBIDDEN'), JSON.stringify(st.error));
      const us = await C.call('users.list'); A(E(us, 'FORBIDDEN'), JSON.stringify(us.error));
      const ex = await C.call('expenses.save', { amount: 1 }); A(E(ex, 'FORBIDDEN'), JSON.stringify(ex.error));
      const pr = await C.call('purchasing.payment', { supplier_id: SUP, amount: 1 }); A(E(pr, 'FORBIDDEN'), JSON.stringify(pr.error));
      const ok = await C.call('sales.create', { branch_id: B_MAIN, method: 'cash', items: [{ product_id: P1, qty: 1 }] });
      A(ok.ok, 'cashier sells');
    });
    await T('تقييد الكاشير بفروع بعينها: لا يبيع في فرع خارجها', async () => {
      const u = await M.call('users.save', { user_id: 'u_cas', role: 'cashier', branches: [B_PHARM], max_discount: 5 });
      A(u.ok, JSON.stringify(u.error));
      const o = await C.open();
      A(o.ok && o.data.allBranches === false && o.data.branches.length === 1 && o.data.branches[0] === B_PHARM, JSON.stringify(o.data.branches));
      const x = await C.call('sales.create', { branch_id: B_MAIN, method: 'cash', items: [{ product_id: P1, qty: 1 }] });
      A(E(x, 'FORBIDDEN_BRANCH'), JSON.stringify(x.error));
      const y = await C.call('sales.create', { branch_id: B_PHARM, method: 'cash', items: [{ product_id: P1, qty: 1 }] });
      A(y.ok, 'in own branch: ' + JSON.stringify(y.error));
      const l = await C.call('branches.list');
      A(l.ok && l.data.rows.length === 1 && l.data.rows[0].id === B_PHARM, 'sees own branch only');
      await M.call('users.save', { user_id: 'u_cas', role: 'cashier', max_discount: 5 });
    });
    await T('المشاهد: قراءة كل شيء وكتابة لا شيء', async () => {
      const o = await V.open();
      A(o.data.role === 'viewer' && o.data.can.sell === false && o.data.can.catalog === false, 'role');
      for (const [m, a] of [['catalog.save', { name: 'x' }], ['sales.create', {}], ['stock.adjust', {}], ['customers.pay', {}], ['branches.save', {}], ['settings.save', {}], ['transfers.create', {}], ['counts.create', {}]]) {
        const x = await V.call(m, a); A(E(x, 'FORBIDDEN'), m + ' ' + JSON.stringify(x.error));
      }
      const l = await V.call('sales.list'); A(l.ok && l.data.own === false, 'viewer sales list');
      const k = await V.call('settings.get'); A(k.ok && k.data.pos, 'viewer settings read');
      const st = await V.call('stock.balance', { branch_id: B_MAIN }); A(st.ok, 'viewer stock');
    });
    await T('مستخدم بلا دور في ERP: رسالة تطلب من المدير تخصيصه، ولا أمر يُنفَّذ', async () => {
      const o = await open('u_none', 'edit');
      A(o.ok && o.data.ok === true && o.data.role === null && /المدير/.test(o.data.message), JSON.stringify(o.data));
      const x = await call('catalog.list');
      A(E(x, 'NO_SESSION'), JSON.stringify(x.error));
      const uc = await call('meta.registry'); A(E(uc, 'NO_SESSION'), 'old session gone');
      await M.open();
    });
    await T('صلاحية القسم «مشاهدة» في البرنامج: القسم كله للقراءة فقط', async () => {
      const o = await open('u_mgr', 'view');
      A(o.ok && o.data.readOnly === true && o.data.can.sell === false, 'readOnly');
      const x = await call('catalog.save', { name: 'x' }); A(E(x, 'FORBIDDEN'), JSON.stringify(x.error));
      const y = await call('sales.create', { branch_id: B_MAIN, method: 'cash', items: [{ product_id: P1, qty: 1 }] }); A(E(y, 'FORBIDDEN'), JSON.stringify(y.error));
      const z = await call('catalog.list'); A(z.ok && z.data.total > 9, 'read ok');
      await M.open();
    });
    await T('أمر مجهول مرفوض، ولا يُنزع الدور عن آخر مالك', async () => {
      const x = await M.call('no.such.method', {}); A(E(x, 'NO_METHOD'), JSON.stringify(x.error));
      const y = await M.call('users.save', { user_id: 'u_mgr', role: 'cashier' }); A(E(y, 'LAST_CHIEF'), JSON.stringify(y.error));
      const z = await M.call('users.remove', { user_id: 'u_mgr' }); A(E(z, 'LAST_CHIEF'), JSON.stringify(z.error));
      const s = await M.call('settings.save', { pos: { negativeStock: 'wrong' } });
      A(s.ok && s.data.pos.negativeStock !== 'wrong', 'enum rejected: ' + s.data.pos.negativeStock);
    });

    // ---------- النسخ الاحتياطي وحذف الشركة ----------
    await T('النسخة الاحتياطية تضم بيانات ERP مضغوطة في حقل ext، والاستعادة تعيد السجلات', async () => {
      const bak = path.join(os.tmpdir(), 'pq-probe-erp-bak.pqbak');
      const before = d.prepare('SELECT COUNT(*) AS c FROM sales').get().c;
      db.createBackup(bak, false);
      const raw = JSON.parse(fs.readFileSync(bak, 'utf8'));
      A(raw.ext && raw.ext.erp && typeof raw.ext.erp.snap === 'string' && raw.meta.companyId === Number(cid), 'ext.erp');
      const snap = erpDb.unpack(raw.ext.erp.snap);
      A(snap.v === 4 && snap.tables.sales.length === before && snap.tables.products.length > 9 && Array.isArray(snap.tables.einvoices), 'snapshot v ' + snap.v);
      d.prepare('DELETE FROM sale_items').run(); d.prepare('DELETE FROM sale_payments').run(); d.prepare('DELETE FROM sales').run(); d.prepare('DELETE FROM stock_moves').run(); const gp = d.prepare("SELECT id FROM products WHERE name = 'زجاج عادي 6م'").get().id; d.prepare('DELETE FROM products WHERE id = ?').run(gp);
      A(d.prepare('SELECT COUNT(*) AS c FROM sales').get().c === 0, 'deleted');
      db.restoreBackup(bak);
      A(d.prepare('SELECT COUNT(*) AS c FROM sales').get().c === before && !!d.prepare('SELECT id FROM products WHERE id = ?').get(gp), 'restored ' + before + '/' + d.prepare('SELECT COUNT(*) AS c FROM sales').get().c);
      const g = await M.call('catalog.lookup', { code: '6221001', branch_id: B_MAIN });
      A(g.ok && g.data.found, 'works after restore');
      return before + ' فاتورة';
    });
    await T('استعادة نسخة أقدم من الأقسام (بلا جدول المهن): الأقسام تُستعاد من الأصناف والعملاء', async () => {
      const snap = erpDb.snapshot(cid);
      const before = d.prepare("SELECT COUNT(*) AS c FROM professions WHERE active = 1").get().c;
      delete snap.tables.professions;
      erpDb.restore(cid, snap);
      const after = d.prepare("SELECT COUNT(*) AS c FROM professions WHERE active = 1").get().c;
      A(before === 4 && after === 4, before + '/' + after);
      const reg = await M.call('meta.registry');
      A(reg.data.enabled.length === 4, JSON.stringify(reg.data.enabled));
      return after + ' أقسام';
    });
    await T('نسخة أقدم من ERP (بلا حقل ext): تُستعاد بيانات البرنامج وتبقى بيانات ERP كما هي', async () => {
      const bak = path.join(os.tmpdir(), 'pq-probe-erp-bak.pqbak'), old = path.join(os.tmpdir(), 'pq-probe-erp-old.pqbak');
      const raw = JSON.parse(fs.readFileSync(bak, 'utf8'));
      delete raw.ext; delete raw.checksum;
      raw.checksum = crypto.createHash('sha256').update(JSON.stringify(raw, null, 2)).digest('hex');
      fs.writeFileSync(old, JSON.stringify(raw, null, 2), 'utf8');
      const before = d.prepare('SELECT COUNT(*) AS c FROM sales').get().c, pb = d.prepare('SELECT COUNT(*) AS c FROM products').get().c, mb = d.prepare('SELECT COUNT(*) AS c FROM stock_moves').get().c;
      db.restoreBackup(old);
      const after = d.prepare('SELECT COUNT(*) AS c FROM sales').get().c, pa = d.prepare('SELECT COUNT(*) AS c FROM products').get().c, ma = d.prepare('SELECT COUNT(*) AS c FROM stock_moves').get().c;
      A(after === before && pa === pb && ma === mb, before + '/' + after + ' ' + pb + '/' + pa + ' ' + mb + '/' + ma);
      return after + ' فاتورة باقية';
    });
    await T('قبل التراجع التلقائي: لقطة من بيانات ERP كما هي تُحفظ بجانب ملفها (فلا تُهدر مبيعات ما بعد النسخة)', async () => {
      const dir = path.dirname(erpDb.erpFile(cid)), pre = () => fs.readdirSync(dir).filter(f => f.indexOf('c' + cid + '.erp.db.pre-rollback-') === 0);
      for (const f of pre()) fs.unlinkSync(path.join(dir, f));
      const ext = require('../src/main/extensions');
      const n0 = d.prepare('SELECT COUNT(*) AS c FROM sales').get().c, p0 = d.prepare('SELECT COUNT(*) AS c FROM products').get().c;
      ext.notifyBeforeRestore({ kvFile: db.getDataPath() });
      const files = pre();
      let kept = null;
      try { kept = erpDb.unpack(JSON.parse(fs.readFileSync(path.join(dir, files[0]), 'utf8')).erp.snap); } catch (_) {}
      A(files.length === 1, 'ملف: ' + files.join(','));
      A(!!kept && kept.tables.sales.length === n0 && kept.tables.products.length === p0, 'snapshot ' + n0 + '/' + p0);
      A(d.prepare('SELECT COUNT(*) AS c FROM sales').get().c === n0, 'live data untouched');
      // شركة لم تُستخدم فيها ERP: لا يُنشئ الحفظ شيئاً
      const c4 = companies.create('شركة بلا ERP');
      ext.notifyBeforeRestore({ kvFile: path.join(dir, 'c' + c4.id + '.db') });
      A(!fs.readdirSync(dir).some(f => f.indexOf('c' + c4.id + '.erp') === 0), 'nothing for company without ERP');
      companies.remove(c4.id);
      for (const f of pre()) fs.unlinkSync(path.join(dir, f));
      return n0 + ' فاتورة في اللقطة';
    });
    await T('حذف شركة يحذف قاعدة ERP وملفاتها المرافقة', async () => {
      const c2 = companies.create('شركة الفحص الثانية');
      A(c2.ok, JSON.stringify(c2));
      const s2 = erpDb.get(String(c2.id));
      s2.db.prepare("INSERT INTO branches(id,code,name,business_type,active,at) VALUES('b2','01','فرع ثان','supermarket',1,1)").run();
      const f2 = s2.file;
      fs.writeFileSync(f2 + '.pre-rollback-1', '{}');
      A(fs.existsSync(f2), 'file exists');
      const d2 = () => erpDb.get(cid).db.prepare('SELECT COUNT(*) AS c FROM branches').get().c;
      const bBefore = d2();
      const rm = companies.remove(c2.id);
      A(rm.ok, JSON.stringify(rm));
      A(!fs.existsSync(f2) && !erpDb.hasFile(String(c2.id)) && !fs.existsSync(f2 + '.pre-rollback-1'), 'file removed');
      const still = erpDb.hasFile(cid) && d2() === bBefore;
      A(still, 'first company intact: ' + bBefore + '/' + d2());
      return path.basename(f2);
    });
    await T('آخر فرع في الشركة لا يُحذف (القاعدة تُختبر على شركة مؤقتة)', async () => {
      const c3 = companies.create('شركة الفحص الثالثة');
      const s3 = erpDb.get(String(c3.id));
      s3.db.prepare("INSERT INTO branches(id,code,name,business_type,active,at) VALUES('bx','01','الوحيد','supermarket',1,1)").run();
      let err = null;
      try { require('../src/main/erp/services/org')['branches.remove'].fn({ db: s3.db, sess: { uid: 'u_mgr', role: 'owner', branches: ['*'] } }, { id: 'bx' }); } catch (e) { err = e; }
      A(err && err.code === 'LAST_BRANCH', JSON.stringify(err && err.code));
      A(!!s3.db.prepare("SELECT id FROM branches WHERE id = 'bx' AND deleted_at IS NULL").get(), 'branch kept');
      const rm = companies.remove(c3.id);
      A(rm.ok && !erpDb.hasFile(String(c3.id)), JSON.stringify(rm));
    });
    await T('إثبات العزل: كل عمليات ERP السابقة لم تغيّر أي مفتاح في بيانات البرنامج (kv)', async () => {
      const now = db.getAll(), was = JSON.parse(snap0);
      const keys = new Set(Object.keys(now).concat(Object.keys(was)));
      const diff = Array.from(keys).filter(k => JSON.stringify(now[k]) !== JSON.stringify(was[k]) && k !== 'pq5_c');
      A(diff.length === 0, 'مفاتيح تغيّرت: ' + diff.join(', '));
      A(!Object.keys(now).some(k => /erp/i.test(k)), 'erp keys in kv');
      return Object.keys(now).length + ' مفتاحاً كما هي';
    });

    // ---------- المطاعم: أوامر الشراء والوحدات، الوصفات والمنيو، الطلبات والطاولات والمطبخ، الأدوار، التقارير، الفاتورة الإلكترونية ----------
    let ING_MEAT, ING_BREAD, ING_CHEESE, BURG, COMBO, FRIES, COLA, ONION, SZ_N, SZ_L, AD_CH, CAT_R, CAT_R2, AREA, T1, T2, T3, SUPR, PO, ST_GRILL, ST_DRINK;
    const rq = (pid, bid) => d.prepare('SELECT COALESCE(SUM(qty),0) AS q FROM stock_moves WHERE product_id = ? AND branch_id = ?').get(pid, bid || B_REST).q;
    const near4 = (a, b) => Math.abs(Number(a) - Number(b)) < 0.0006;
    await T('المطعم ـ التمهيد: القسم وأصنافه (مكوّنات بوحدات ومحضَّرة ومباعة كما هي) وأقسام المطبخ والطاولات', async () => {
      const en = await M.call('professions.enable', { id: 'restaurant' }); A(en.ok, JSON.stringify(en.error));
      const reg = await M.call('meta.registry');
      A(reg.data.enabled.indexOf('restaurant') >= 0, JSON.stringify(reg.data.enabled));
      const s1 = await M.call('stations.save', { name: 'المشوي' }), s2 = await M.call('stations.save', { name: 'مشروبات البار' });
      A(s1.ok && s2.ok, JSON.stringify(s1.error || s2.error)); ST_GRILL = s1.data.id; ST_DRINK = s2.data.id;
      const dup = await M.call('stations.save', { name: 'المشوي' }); A(E(dup, 'DUP_NAME'), JSON.stringify(dup.error));
      const c1 = await M.call('catalog.categorySave', { name: 'ساندويتشات', business_type: 'restaurant', station_id: ST_GRILL });
      const c2 = await M.call('catalog.categorySave', { name: 'مشروبات البار', business_type: 'restaurant', station_id: ST_DRINK });
      A(c1.ok && c2.ok, JSON.stringify(c1.error || c2.error)); CAT_R = c1.data.id; CAT_R2 = c2.data.id;
      const mk = async (o) => { const x = await M.call('catalog.save', Object.assign({ business_type: 'restaurant' }, o)); A(x.ok, o.name + ': ' + JSON.stringify(x.error)); return x.data.id; };
      ING_MEAT = await mk({ name: 'لحم بقري مفروم', sku: 'RS-MEAT', unit: 'كجم', price: 0, kind: 'ingredient', track_stock: false, min_stock: 2, category_id: CAT_R, units: [{ name: 'جرام', factor: 0.001 }, { name: 'كيس', factor: 25 }] });
      ING_BREAD = await mk({ name: 'خبز برجر', sku: 'RS-BREAD', unit: 'قطعة', price: 0, kind: 'ingredient', category_id: CAT_R });
      ING_CHEESE = await mk({ name: 'جبنة شيدر', sku: 'RS-CHZ', unit: 'كجم', price: 0, kind: 'ingredient', category_id: CAT_R, units: [{ name: 'جرام', factor: 0.001 }] });
      ONION = await mk({ name: 'بصل', sku: 'RS-ONION', unit: 'كجم', price: 0, kind: 'ingredient', category_id: CAT_R, min_stock: 5 });
      BURG = await mk({ name: 'برجر لحم', sku: 'RS-BURG', unit: 'قطعة', price: 100, kind: 'sold', track_stock: true, category_id: CAT_R, einvoice_code: 'EGS-123456-BURG' });
      COMBO = await mk({ name: 'وجبة برجر', sku: 'RS-COMBO', unit: 'قطعة', price: 160, category_id: CAT_R });
      FRIES = await mk({ name: 'بطاطس مقلية', sku: 'RS-FRIES', unit: 'قطعة', price: 40, cost: 10, track_stock: true, category_id: CAT_R });
      COLA = await mk({ name: 'كولا', sku: 'RS-COLA', unit: 'قطعة', price: 25, cost: 8, track_stock: true, category_id: CAT_R2 });
      // المكوّن يتتبع المخزون ولو أُرسل «لا يتتبع»؛ والمبيع كما هو يتتبع كما أُرسل
      A(d.prepare('SELECT track_stock FROM products WHERE id = ?').get(ING_MEAT).track_stock === 1 && d.prepare('SELECT track_stock FROM products WHERE id = ?').get(BURG).track_stock === 1 && (d.prepare('SELECT kind FROM products WHERE id = ?').get(COMBO).kind || 'sold') === 'sold', 'track flags by kind ' + JSON.stringify([d.prepare('SELECT kind, track_stock FROM products WHERE id = ?').get(ING_MEAT), d.prepare('SELECT kind, track_stock FROM products WHERE id = ?').get(BURG)]));
      const sup = await M.call('purchasing.supplierSave', { name: 'مورد المطعم' }); A(sup.ok, JSON.stringify(sup.error)); SUPR = sup.data.id;
      const pu = await M.call('purchasing.create', { branch_id: B_REST, supplier_id: SUPR, items: [
        { product_id: ING_MEAT, qty: 10, cost: 300 }, { product_id: ING_BREAD, qty: 100, cost: 2 }, { product_id: ING_CHEESE, qty: 2, cost: 300 }, { product_id: FRIES, qty: 20, cost: 10 }, { product_id: COLA, qty: 30, cost: 8 }] });
      A(pu.ok && near(pu.data.total, 4240), JSON.stringify(pu.error || pu.data.total));
      const ar = await M.call('restaurant.areaSave', { branch_id: B_REST, name: 'الصالة' }); A(ar.ok, JSON.stringify(ar.error)); AREA = ar.data.id;
      const tb = async (name, seats) => { const t = await M.call('restaurant.tableSave', { branch_id: B_REST, area_id: AREA, name, seats }); A(t.ok, JSON.stringify(t.error)); return t.data.id; };
      T1 = await tb('1', 4); T2 = await tb('2', 2); T3 = await tb('3', 6);
      const dupT = await M.call('restaurant.tableSave', { branch_id: B_REST, area_id: AREA, name: '1' }); A(E(dupT, 'DUP_NAME'), JSON.stringify(dupT.error));
      const busyArea = await M.call('restaurant.areaRemove', { id: AREA }); A(E(busyArea, 'IN_USE'), JSON.stringify(busyArea.error));
      const noWrite = await C.call('restaurant.tableSave', { branch_id: B_REST, name: '9' }); A(E(noWrite, 'FORBIDDEN'), JSON.stringify(noWrite.error));
      return reg.data.enabled.length + ' أقسام مفعّلة';
    });
    await T('أوامر الشراء: اقتراح من النواقص ← أمر بوحدة الشراء (كيس = 25 كجم) ← إرسال ← استلام جزئي ينشئ فاتورة ويحدّث المستلَم ← إغلاق', async () => {
      const sgAll = await M.call('purchasing.poSuggest', { branch_id: B_REST });
      A(sgAll.ok && sgAll.data.rows.length === 3, 'all sections: ' + JSON.stringify(sgAll.data.rows.map(x => x.name)));
      const sg0 = await M.call('purchasing.poSuggest', { branch_id: B_REST, business_type: 'restaurant' });
      A(sg0.ok && sg0.data.rows.length === 1 && sg0.data.rows[0].product_id === ONION && sg0.data.rows[0].suggest === 10 && !sg0.data.rows.some(x => x.product_id === ING_MEAT), JSON.stringify(sg0.data.rows.map(x => [x.name, x.qty, x.min_stock, x.suggest])));
      const badU = await M.call('purchasing.poSave', { branch_id: B_REST, items: [{ product_id: ING_BREAD, qty: 1, unit: 'كيس' }] }); A(E(badU, 'BAD_UNIT'), JSON.stringify(badU.error));
      const n0 = d.prepare('SELECT COUNT(*) AS c FROM purchases').get().c;
      const sv = await M.call('purchasing.poSave', { branch_id: B_REST, supplier_id: SUPR, expected_date: '2026-12-25', note: 'توريد الأسبوع', items: [{ product_id: ING_BREAD, qty: 200, cost: 2 }, { product_id: ING_MEAT, qty: 2, unit: 'كيس', cost: 7500 }, { product_id: ONION, qty: 10, cost: 4 }] });
      A(sv.ok && /^PO-\d{4}-00001$/.test(sv.data.number) && sv.data.status === 'open' && sv.data.total === 15440 && sv.data.items[1].qty_base === 50 && sv.data.items[1].unit === 'كيس' && sv.data.items[2].qty_base === 10, JSON.stringify(sv.error || [sv.data.number, sv.data.total, sv.data.items]));
      PO = sv.data.id;
      const sg2 = await M.call('purchasing.poSuggest', { branch_id: B_REST, business_type: 'restaurant' });
      A(sg2.ok && sg2.data.rows.length === 0, 'open orders cover the shortages: ' + JSON.stringify(sg2.data.rows.map(x => x.name)));
            const sn = await M.call('purchasing.poSend', { id: PO }); A(sn.ok && sn.data.status === 'sent', JSON.stringify(sn.data.status));
      const m0 = rq(ING_MEAT);
      const r1 = await M.call('purchasing.poReceive', { id: PO, date: '2026-12-20', items: [{ po_item_id: sv.data.items[1].id, qty: 1 }] });
      A(r1.ok && r1.data.po.status === 'partial' && r1.data.purchase.total === 7500 && near4(rq(ING_MEAT), m0 + 25) && near(r1.data.purchase.items[0].cost, 300) && r1.data.purchase.items[0].unit === 'كيس' && r1.data.po.items[1].received_base === 25, JSON.stringify(r1.error || [r1.data.po.status, r1.data.purchase.items[0], rq(ING_MEAT) - m0]));
      const over = await M.call('purchasing.poReceive', { id: PO, items: [{ po_item_id: sv.data.items[1].id, qty: 2 }] }); A(E(over, 'OVER_RECEIVE'), JSON.stringify(over.error));
      const r2 = await M.call('purchasing.poReceive', { id: PO, paid: 5000, items: [{ po_item_id: sv.data.items[1].id, qty: 1 }, { po_item_id: sv.data.items[0].id, qty: 200 }] });
      A(r2.ok && r2.data.po.status === 'partial' && r2.data.purchase.total === 7900 && r2.data.purchase.paid === 5000 && near4(rq(ING_MEAT), m0 + 50) && rq(ING_BREAD) === 300 && rq(ONION) === 0, JSON.stringify(r2.error || [r2.data.po.status, r2.data.purchase.total, rq(ING_BREAD)]));
      const notYet = await M.call('purchasing.poCancel', { id: PO, reason: 'بعد استلام' }); A(E(notYet, 'HAS_RECEIPTS'), JSON.stringify(notYet.error));
      const shut = await M.call('purchasing.poClose', { id: PO }); A(shut.ok && shut.data.status === 'closed', JSON.stringify(shut.data.status));
      A(d.prepare('SELECT COUNT(*) AS c FROM purchases').get().c === n0 + 2, 'two purchase invoices');
      const pl = await M.call('purchasing.poList', { branch_id: B_REST });
      A(pl.ok && pl.data.rows.length === 1 && pl.data.rows[0].progress === 96 && pl.data.rows[0].statusLabel === 'مغلق', JSON.stringify(pl.data.rows));
      const closed = await M.call('purchasing.poCancel', { id: PO, reason: 'x' }); A(E(closed, 'BAD_STATUS'), JSON.stringify(closed.error));
      const edit = await M.call('purchasing.poSave', { id: PO, items: [{ product_id: ING_BREAD, qty: 1 }] }); A(E(edit, 'BAD_STATUS'), JSON.stringify(edit.error));
      // أمر آخر يُلغى بسببه قبل الاستلام
      const sv2 = await M.call('purchasing.poSave', { branch_id: B_REST, items: [{ product_id: FRIES, qty: 5, cost: 10 }, { product_id: COLA, qty: 5, cost: 8 }] });
      const noR = await M.call('purchasing.poCancel', { id: sv2.data.id, reason: '' }); A(E(noR, 'REASON_REQUIRED'), JSON.stringify(noR.error));
      const cx = await M.call('purchasing.poCancel', { id: sv2.data.id, reason: 'المورد لا يورّد' });
      A(cx.ok && cx.data.status === 'cancelled', JSON.stringify(cx.data.status));
      const all2 = await M.call('purchasing.poList', { branch_id: B_REST }); A(all2.ok && all2.data.rows.length === 2, 'two orders');
      const own = await C.call('purchasing.poList'); A(E(own, 'FORBIDDEN'), JSON.stringify(own.error));
      // الشراء المباشر بوحدة الشراء أيضاً: كيس واحد = 25 كجم
      const direct = await M.call('purchasing.create', { branch_id: B_REST, items: [{ product_id: ING_MEAT, qty: 1, unit: 'كيس', cost: 7500 }] });
      A(direct.ok && direct.data.items[0].qty === 25 && direct.data.items[0].unit === 'كيس' && near(direct.data.items[0].cost, 300), JSON.stringify(direct.error || direct.data.items[0]));
      await M.call('purchasing.void', { id: direct.data.id, reason: 'فحص' });
      return sv.data.number + ' — استلام جزئي ثم إغلاق';
    });
    await T('المطعم ـ الوصفات: نوع الصنف يصير «يُحضَّر» ولا يُخصم من مخزونه، والتكلفة من وصفته بمتوسط الشراء، ونسبة تكلفة الطعام', async () => {
      const sz = await M.call('recipes.sizesSave', { product_id: BURG, sizes: [{ name: 'عادي', price: 100 }, { name: 'كبير', price: 150 }] });
      A(sz.ok && sz.data.menu.sizes.length === 2, JSON.stringify(sz.error)); SZ_N = sz.data.menu.sizes[0].id; SZ_L = sz.data.menu.sizes[1].id;
      const ad = await M.call('recipes.addonsSave', { product_id: BURG, addons: [{ name: 'جبنة إضافية', price: 15 }] });
      A(ad.ok && ad.data.menu.addons.length === 1, JSON.stringify(ad.error)); AD_CH = ad.data.menu.addons[0].id;
      const rec = async (o) => { const x = await M.call('recipes.save', o); A(x.ok, JSON.stringify(x.error)); return x.data; };
      const r1 = await rec({ product_id: BURG, lines: [{ ingredient_id: ING_MEAT, qty: 200, unit: 'جرام' }, { ingredient_id: ING_BREAD, qty: 2 }] });
      A(r1.cost === 64 && d.prepare('SELECT kind FROM products WHERE id = ?').get(BURG).kind === 'made' && d.prepare('SELECT track_stock FROM products WHERE id = ?').get(BURG).track_stock === 0, 'cost ' + r1.cost);
      await rec({ product_id: BURG, size_id: SZ_L, lines: [{ ingredient_id: ING_MEAT, qty: 300, unit: 'جرام' }, { ingredient_id: ING_BREAD, qty: 3 }] });
      await rec({ product_id: BURG, addon_id: AD_CH, lines: [{ ingredient_id: ING_CHEESE, qty: 30, unit: 'جرام' }] });
      const cb = await M.call('recipes.comboSave', { product_id: COMBO, groups: [
        { name: 'الساندويتش', pick_min: 1, pick_max: 1, items: [{ product_id: BURG, size_id: SZ_N, qty: 1 }] },
        { name: 'اختر معه', pick_min: 1, pick_max: 1, items: [{ product_id: FRIES, qty: 1 }, { product_id: COLA, qty: 1 }] }] });
      A(cb.ok && cb.data.combo.length === 2 && d.prepare('SELECT kind FROM products WHERE id = ?').get(COMBO).kind === 'made', JSON.stringify(cb.error));
      const l = await M.call('recipes.list', { business_type: 'restaurant' });
      const b = l.data.rows.find(x => x.id === BURG), m = l.data.rows.find(x => x.id === ING_MEAT), f = l.data.rows.find(x => x.id === FRIES), cm = l.data.rows.find(x => x.id === COMBO);
      A(b.has_recipe === true && b.kind === 'made' && near(b.recipe_cost, 64) && near(b.cost_now, 64) && near(b.food_cost, 64) && b.track_stock === false && b.sizes.length === 2, JSON.stringify(b));
      A(m.kind === 'ingredient' && m.has_recipe === false && cm.kind === 'made' && cm.has_recipe === false, JSON.stringify([m.kind, cm.kind, cm.has_recipe]));
      A(f.kind === 'sold' && near(f.cost_now, 10) && f.food_cost === 25, 'sold: ' + JSON.stringify([f.cost_now, f.food_cost]));
      const c = await M.call('recipes.cost', { product_id: BURG, size_id: SZ_L });
      A(c.ok && near(c.data.cost, 96) && c.data.lines.length === 2 && near(c.data.lines[0].lineCost, 90) && c.data.lines[0].factor === 0.001, JSON.stringify(c.data));
      const a = await M.call('recipes.cost', { product_id: BURG, addon_id: AD_CH });
      A(near(a.data.cost, 9) && near(a.data.lines[0].lineCost, 9), JSON.stringify(a.data));
      const other = await M.call('recipes.save', { product_id: BURG, lines: [{ ingredient_id: P1, qty: 1 }] }); A(E(other, 'OTHER_SECTION'), JSON.stringify(other.error));
      const badUnit = await M.call('recipes.save', { product_id: COMBO, lines: [{ ingredient_id: ING_MEAT, qty: 1, unit: 'طن' }] }); A(E(badUnit, 'BAD_UNIT'), JSON.stringify(badUnit.error));
      const self = await M.call('recipes.save', { product_id: BURG, lines: [{ ingredient_id: BURG, qty: 1 }] }); A(E(self, 'BAD_LINES'), JSON.stringify(self.error));
      const g = await M.call('recipes.get', { product_id: BURG });
      A(g.ok && g.data.lines.length === 2 && g.data.cost === 64 && g.data.product.kind === 'made', JSON.stringify(g.data.lines));
      const noWrite = await C.call('recipes.save', { product_id: BURG, lines: [{ ingredient_id: ING_MEAT, qty: 1 }] }); A(E(noWrite, 'FORBIDDEN'), JSON.stringify(noWrite.error));
      return 'تكلفة البرجر ' + b.recipe_cost + ' — نسبة التكلفة ' + b.food_cost + '%';
    });
    await T('البند 1 ـ شاشة المخزون: افتراضياً المتتبع فقط، و«إظهار بلا تتبع» يعرض المحضَّر، مع عدّاد لما لا يتبع المخزون ولما يُحضَّر بلا وصفة', async () => {
      const def = await M.call('stock.balance', { branch_id: B_REST, business_type: 'restaurant' });
      A(def.ok && def.data.rows.some(r => r.id === ING_MEAT) && !def.data.rows.some(r => r.id === BURG), JSON.stringify(def.data.rows.map(r => r.name)));
      const all = await M.call('stock.balance', { branch_id: B_REST, business_type: 'restaurant', include_untracked: true });
      const b = all.data.rows.find(r => r.id === BURG), cm = all.data.rows.find(r => r.id === COMBO);
      A(b && !b.track_stock && b.has_recipe === 1 && b.kind === 'made' && cm && cm.kind === 'made' && !cm.has_recipe && b.qty === 0, JSON.stringify(b));
      A(all.data.untracked === 2 && all.data.madeNoRecipe === 0 && all.data.all === 8, JSON.stringify([all.data.untracked, all.data.madeNoRecipe, all.data.all]));
      const empty = await M.call('stock.balance', { branch_id: B_REST, business_type: 'clothing' });
      A(empty.ok && !empty.data.rows.some(r => r.id === BURG || r.id === COLA), 'other section never mixes in');
      return all.data.untracked + ' بلا تتبع — الوجبة المجمعة تخصم مكوناتها بوصفاتها فلا تُعدّ «بلا وصفة»';
    });
    await T('رصيد افتتاحي، ونقل صنف إلى قسم آخر', async () => {
      const op = await M.call('stock.opening', { branch_id: B_REST, items: [{ product_id: ONION, qty: 5, cost: 5 }, { product_id: ING_MEAT, qty: 1, cost: 300 }], note: 'جرد افتتاحي' });
      A(op.ok && op.data.moves === 1 && op.data.skipped.length === 1 && rq(ONION) === 5, JSON.stringify(op.data));
      A(d.prepare('SELECT reason FROM stock_moves WHERE product_id = ? AND branch_id = ?').get(ONION, B_REST).reason === 'opening', 'opening reason');
      const bad = await M.call('stock.opening', { branch_id: B_REST, items: [{ product_id: BURG, qty: 1 }] }); A(E(bad, 'NO_TRACK') || (bad.ok && bad.data.moves === 0 && bad.data.skipped.length === 1), JSON.stringify(bad.error || bad.data));
      const mv = await M.call('catalog.moveSection', { ids: [ONION], to: 'supermarket' });
      A(mv.ok && d.prepare('SELECT business_type FROM products WHERE id = ?').get(ONION).business_type === 'supermarket', JSON.stringify(mv.error || mv.data));
      const back = await M.call('catalog.moveSection', { ids: [ONION], to: 'restaurant' });
      A(back.ok && d.prepare('SELECT business_type FROM products WHERE id = ?').get(ONION).business_type === 'restaurant', 'back');
      const noMove = await C.call('catalog.moveSection', { ids: [ONION], to: 'supermarket' }); A(E(noMove, 'FORBIDDEN'), JSON.stringify(noMove.error));
      const noSec = await M.call('catalog.moveSection', { ids: [ONION], to: 'no_such' }); A(!noSec.ok, JSON.stringify(noSec.error));
    });
    await T('المطعم ـ البيع يخصم مكونات الوصفة (لا الصنف المحضَّر) بحجمه وإضافاته ومكونات وجبته، وتكلفة السطر من وصفته وقت البيع', async () => {
      const m0 = rq(ING_MEAT), b0 = rq(ING_BREAD), c0 = rq(ING_CHEESE), f0 = rq(FRIES);
      const sell = (items, extra) => M.call('sales.create', Object.assign({ branch_id: B_REST, business_type: 'restaurant', method: 'cash', items }, extra || {}));
      const s1 = await sell([{ product_id: BURG, qty: 2, size_id: SZ_N }]);
      A(s1.ok && s1.data.sale.total === 200 && near4(rq(ING_MEAT), m0 - 0.4) && rq(ING_BREAD) === b0 - 4 && s1.data.sale.items[0].cost === 64 && s1.data.sale.items[0].size_id === SZ_N && s1.data.sale.items[0].qty_base === 2, JSON.stringify(s1.error || [s1.data.sale.items[0].cost, rq(ING_MEAT) - m0, rq(ING_BREAD) - b0]));
      A(!d.prepare('SELECT 1 FROM stock_moves WHERE product_id = ?').get(BURG), 'prepared item itself never moves');
      const s2 = await sell([{ product_id: BURG, qty: 1, size_id: SZ_L }]);
      A(s2.ok && s2.data.sale.total === 150 && near4(rq(ING_MEAT), m0 - 0.7) && rq(ING_BREAD) === b0 - 7 && s2.data.sale.items[0].cost === 96, JSON.stringify(s2.error || [s2.data.sale.total, s2.data.sale.items[0].cost]));
      const s3 = await sell([{ product_id: BURG, qty: 1, size_id: SZ_N, addons: [AD_CH], note: 'بدون بصل' }]);
      A(s3.ok && s3.data.sale.total === 115 && near4(rq(ING_MEAT), m0 - 0.9) && near4(rq(ING_CHEESE), c0 - 0.03) && s3.data.sale.items[0].cost === 73 && s3.data.sale.items[0].attrs.note === 'بدون بصل', JSON.stringify(s3.error || s3.data.sale.items[0]));
      const G = (await M.call('recipes.menu', { product_id: COMBO })).data.combo;
      const s4 = await sell([{ product_id: COMBO, qty: 1, combo: [{ group_id: G[0].id, product_id: BURG, size_id: SZ_N }, { group_id: G[1].id, product_id: FRIES }] }]);
      A(s4.ok && s4.data.sale.total === 160 && rq(FRIES) === f0 - 1 && near4(rq(ING_MEAT), m0 - 1.1) && rq(ING_BREAD) === b0 - 11, JSON.stringify(s4.error || [s4.data.sale.total, rq(FRIES) - f0, rq(ING_MEAT) - m0, rq(ING_BREAD) - b0]));
      const kids = s4.data.sale.items.filter(i => i.attrs && i.attrs.combo);
      A(s4.data.sale.items.length === 3 && kids.length === 2 && s4.data.sale.items[0].cost === 0 && near(kids.reduce((s, i) => s + i.cost, 0), 74), 'combo cost ' + JSON.stringify(s4.data.sale.items.map(i => [i.name, i.cost])));
      const noPick = await sell([{ product_id: COMBO, qty: 1 }]); A(E(noPick, 'BAD_COMBO'), JSON.stringify(noPick.error));
      const badPick = await sell([{ product_id: COMBO, qty: 1, combo: [{ group_id: G[0].id, product_id: FRIES }, { group_id: G[1].id, product_id: FRIES }] }]); A(E(badPick, 'BAD_COMBO'), JSON.stringify(badPick.error));
      const notCombo = await sell([{ product_id: COLA, qty: 1, combo: [{ group_id: G[0].id, product_id: BURG }] }]); A(E(notCombo, 'BAD_COMBO'), JSON.stringify(notCombo.error));
      const badSize = await sell([{ product_id: COLA, qty: 1, size_id: SZ_N }]); A(E(badSize, 'BAD_SIZE'), JSON.stringify(badSize.error));
      const badAdd = await sell([{ product_id: COLA, qty: 1, addons: [AD_CH] }]); A(E(badAdd, 'BAD_ADDON'), JSON.stringify(badAdd.error));
      // مرتجع بيع وصفة يعيد مكوناته، والإلغاء يعكسها
      const r1 = await M.call('sales.return', { branch_id: B_REST, ref_sale_id: s1.data.sale.id, items: [{ product_id: BURG, qty: 1, price: 100, size_id: SZ_N }], method: 'cash' });
      A(r1.ok && r1.data.sale.total === -100 && near4(rq(ING_MEAT), m0 - 0.9) && rq(ING_BREAD) === b0 - 9, JSON.stringify(r1.error || [rq(ING_MEAT) - m0, rq(ING_BREAD) - b0]));
      const v = await M.call('sales.void', { id: s4.data.sale.id, reason: 'خطأ طلب' });
      A(v.ok && rq(FRIES) === f0 && near4(rq(ING_MEAT), m0 - 0.7) && rq(ING_BREAD) === b0 - 7, JSON.stringify(v.error || [rq(FRIES) - f0, rq(ING_MEAT) - m0, rq(ING_BREAD) - b0]));
      // الإيصال يذكر الحجم والإضافة تحت الصنف، وأسطر مكونات الوجبة لا تُطبع
      const rc = await M.call('print.receipt', { id: s3.data.sale.id });
      A(rc.ok && rc.data.html.indexOf('كبير') < 0 && rc.data.html.indexOf('جبنة إضافية') > 0 && rc.data.html.indexOf('بدون بصل') > 0 && rc.data.html.indexOf('115.00') > 0, 'receipt modifiers');
      // المخزون لا يكفي: بنفس سياسة المخزون السالب — على مكونات الوصفة (الخبز هنا دون اللحم)
      await M.call('purchasing.create', { branch_id: B_REST, items: [{ product_id: ING_MEAT, qty: 10, cost: 300 }] });
      await M.call('settings.save', { pos: { negativeStock: 'block' } });
      try {
        const big = await sell([{ product_id: BURG, qty: 200, size_id: SZ_L }]);
        A(E(big, 'NEGATIVE_STOCK') && big.error.extra.shortages.length === 1 && big.error.extra.shortages[0].product_id === ING_BREAD, JSON.stringify(big.error));
        await M.call('settings.save', { pos: { negativeStock: 'warn' } });
        const warn = await sell([{ product_id: BURG, qty: 200, size_id: SZ_L }]);
        A(E(warn, 'NEGATIVE_CONFIRM') && warn.error.extra.shortages.length === 1 && warn.error.extra.shortages[0].product_id === ING_BREAD, JSON.stringify(warn.error));
        const go = await sell([{ product_id: BURG, qty: 200, size_id: SZ_L }], { allowNegative: true });
        A(go.ok && go.data.sale.items[0].cost === 96 && rq(ING_BREAD) < 0, 'negative allowed on confirm');
      } finally { await M.call('settings.save', { pos: { negativeStock: 'warn' } }); }
      await M.call('purchasing.create', { branch_id: B_REST, items: [{ product_id: ING_BREAD, qty: 400, cost: 2 }] }); // يُعاد المخزون لموجبه لبقية الفحوص
      // كاشير القسم: لا يبيع صنف قسم آخر من الكاشير
      const cross = await C.call('sales.create', { branch_id: B_REST, business_type: 'restaurant', method: 'cash', items: [{ product_id: P1, qty: 1 }] }); A(E(cross, 'OTHER_SECTION'), JSON.stringify(cross.error));
      return 'تكلفة السطر من الوصفة: 64 · 96 · 73 · وجبة 74';
    });
    await T('المطبخ ـ طلب صالة: طاولة ← أصناف بحجم وملاحظة ← يظهر فوراً بقسمه ← بدء تحضير ← جاهز ← إلغاء بعد التحضير يسجّل هالكاً ← تقسيم بالأسطر ← نقل الطاولة', async () => {
      const o = await C.call('orders.create', { branch_id: B_REST, business_type: 'restaurant', type: 'dine_in', table_id: T1, persons: 2, items: [
        { product_id: BURG, qty: 2, size_id: SZ_N }, { product_id: COLA, qty: 2 }, { product_id: FRIES, qty: 1, note: 'بدون ملح' }] });
      A(o.ok && o.data.status === 'sent' && /^O-\d{4}-/.test(o.data.number) && o.data.n === 3 && o.data.unpaid_total === 290 && o.data.table_name === '1', JSON.stringify(o.error || [o.data.status, o.data.unpaid_total]));
      const busy = await C.call('orders.create', { branch_id: B_REST, business_type: 'restaurant', type: 'dine_in', table_id: T1 }); A(E(busy, 'TABLE_BUSY'), JSON.stringify(busy.error));
      const noTable = await C.call('orders.create', { branch_id: B_REST, business_type: 'restaurant', type: 'dine_in' }); A(E(noTable, 'NO_TABLE'), JSON.stringify(noTable.error));
      const noSec = await C.call('orders.create', { branch_id: B_REST, type: 'takeaway' }); A(E(noSec, 'NO_PROFESSION'), JSON.stringify(noSec.error));
      const map = await C.call('restaurant.map', { branch_id: B_REST });
      const tab = (mp, id) => mp.data.areas[0].tables.find(t => t.id === id);
      A(map.ok && map.data.areas[0].tables.length === 3 && tab(map, T1).status === 'busy' && tab(map, T1).order_id === o.data.id && near(tab(map, T1).unpaid, 290) && tab(map, T2).status === 'free', JSON.stringify(map.data.areas[0].tables));
      const kds = await M.call('kds.state', { branch_id: B_REST });
      const card = kds.data.orders.find(x => x.id === o.data.id);
      A(card && card.col === 'new' && card.table_name === '1' && card.persons === 2 && card.items.length === 3 && card.items[0].station === 'المشوي' && card.items[0].size === 'عادي' && card.items[1].station === 'مشروبات البار' && card.items[2].note === 'بدون ملح' && card.level === 'ok' && kds.data.counts.new === 1, JSON.stringify(card));
      const onlyBar = await M.call('kds.state', { branch_id: B_REST, station_id: ST_DRINK });
      A(onlyBar.ok && onlyBar.data.orders.length === 1 && onlyBar.data.orders[0].items.length === 1 && onlyBar.data.stations.length === 2, 'station filter');
      // إضافة أصناف لاحقاً إلى الطلب نفسه: تظهر للمطبخ فوراً
      const more = await C.call('orders.send', { id: o.data.id, items: [{ product_id: BURG, qty: 1, size_id: SZ_L, addons: [AD_CH] }] });
      A(more.ok && more.data.n === 4 && more.data.unpaid_total === 455, JSON.stringify(more.error || more.data.unpaid_total));
      // إلغاء بند أُرسل: كاشير يحتاج سبباً وموافقة، وبالموافقة يُلغى
      const cola = more.data.items.find(i => i.product_id === COLA);
      const nr = await C.call('orders.cancelItem', { order_id: o.data.id, item_id: cola.id, reason: '' }); A(E(nr, 'REASON_REQUIRED'), JSON.stringify(nr.error));
      const need = await C.call('orders.cancelItem', { order_id: o.data.id, item_id: cola.id, reason: 'العميل غيّر طلبه' }); A(E(need, 'NEED_APPROVAL'), JSON.stringify(need.error));
      const aid = await grant(C, 'cancel', { branch_id: B_REST, reason: 'العميل غيّر طلبه' });
      const cx = await C.call('orders.cancelItem', { order_id: o.data.id, item_id: cola.id, reason: 'العميل غيّر طلبه', approval_id: aid });
      A(cx.ok && cx.data.n === 3 && cx.data.unpaid_total === 405 && cx.data.items.find(i => i.id === cola.id).status === 'cancelled', JSON.stringify(cx.error || cx.data.unpaid_total));
      const twice = await C.call('orders.cancelItem', { order_id: o.data.id, item_id: cola.id, reason: 'مرة ثانية' }); A(E(twice, 'ALREADY_CANCEL'), JSON.stringify(twice.error));
      // المطبخ: بدء التحضير ← جاهز
      const k1 = await M.call('kds.start', { order_id: o.data.id });
      A(k1.ok && k1.data.status === 'preparing' && k1.data.items.filter(i => i.status !== 'cancelled').every(i => i.status === 'preparing'), k1.data.status);
      const k2 = await M.call('kds.state', { branch_id: B_REST });
      const card2 = k2.data.orders.find(x => x.id === o.data.id);
      A(card2.col === 'preparing' && typeof card2.minutes === 'number' && card2.level === 'ok' && k2.data.counts.preparing === 1 && k2.data.warnMin === 10 && k2.data.alarmMin === 15 && k2.data.sound === true, JSON.stringify([card2.col, card2.level, k2.data.counts]));
      const badStep = await M.call('kds.served', { order_id: o.data.id }); A(E(badStep, 'BAD_STATUS'), JSON.stringify(badStep.error));
      const kf = await M.call('kds.state', { branch_id: B_MAIN }); A(kf.ok && !kf.data.orders.some(x => x.id === o.data.id), 'other branch empty');
      // إلغاء بند بعد بدء تحضيره: ما خرج من المخزن يُسجَّل هالكاً بسببه
      const fries = k1.data.items.find(i => i.product_id === FRIES);
      const f1 = rq(FRIES);
      const cx2 = await M.call('orders.cancelItem', { order_id: o.data.id, item_id: fries.id, reason: 'خطأ المطعم' });
      A(cx2.ok && rq(FRIES) === f1 - 1 && cx2.data.unpaid_total === 365, JSON.stringify(cx2.error || [rq(FRIES) - f1, cx2.data.unpaid_total]));
      const w = await M.call('wastes.list', { branch_id: B_REST });
      A(w.ok && w.data.rows.length === 1 && w.data.rows[0].reason === 'order_cancel' && near(w.data.rows[0].cost_total, 10), JSON.stringify(w.data.rows));
      const ready = await M.call('kds.ready', { order_id: o.data.id });
      A(ready.ok && ready.data.status === 'ready', ready.data.status);
      const map2 = await C.call('restaurant.map', { branch_id: B_REST });
      A(tab(map2, T1).status === 'ready' && near(tab(map2, T1).unpaid, 365), 'table ready to pay');
      // الفاتورة المبدئية قبل الدفع
      const pre = await C.call('orders.precheck', { order_id: o.data.id });
      A(pre.ok && pre.data.html.indexOf('فاتورة مبدئية') > 0 && pre.data.html.indexOf('365.00') > 0 && pre.data.html.indexOf('رسوم توصيل') < 0, 'precheck html');
      // تقسيم الفاتورة بالأسطر: دفع البرجر العادي فقط والباقي يبقى مفتوحاً
      const burg2 = o.data.items.find(i => i.product_id === BURG && i.size_id === SZ_N);
      const p1 = await C.call('sales.create', { branch_id: B_REST, order_id: o.data.id, order_item_ids: [burg2.id], method: 'cash' });
      A(p1.ok && p1.data.sale.total === 200 && p1.data.sale.order_type === 'dine_in' && p1.data.sale.table_id === T1 && p1.data.sale.delivery_fee === 0, JSON.stringify(p1.error || [p1.data.sale.total, p1.data.sale.order_type]));
      const after = await C.call('orders.get', { id: o.data.id });
      A(after.data.status === 'ready' && after.data.nUnpaid === 1 && after.data.paid_total === 200 && after.data.unpaid_total === 165, JSON.stringify([after.data.status, after.data.nUnpaid, after.data.paid_total]));
      const gone = await C.call('sales.create', { branch_id: B_REST, order_id: o.data.id, order_item_ids: [burg2.id], method: 'cash' }); A(E(gone, 'BAD_STATUS'), JSON.stringify(gone.error));
      // نقل الطلب إلى طاولة أخرى حرة، والقديمة تتحرر
      const tr = await C.call('orders.transfer', { order_id: o.data.id, table_id: T3 });
      A(tr.ok && tr.data.table_id === T3 && tr.data.table_name === '3', JSON.stringify(tr.error || tr.data.table_id));
      const map3 = await C.call('restaurant.map', { branch_id: B_REST });
      A(tab(map3, T1).status === 'free' && tab(map3, T3).order_id === o.data.id, 'map after transfer');
      const toBusy = await C.call('orders.create', { branch_id: B_REST, business_type: 'restaurant', type: 'dine_in', table_id: T1, items: [{ product_id: COLA, qty: 1 }] });
      const noMove = await C.call('orders.transfer', { order_id: o.data.id, table_id: T1 }); A(E(noMove, 'TABLE_BUSY'), JSON.stringify(noMove.error));
      await M.call('orders.cancel', { order_id: toBusy.data.id, reason: 'تنظيف' });
      // دفع الباقي: الطلب يُغلق مدفوعاً والطاولة تتحرر، والمكونات تُخصم بالمجمل مرة واحدة
      const m0 = rq(ING_MEAT), b0 = rq(ING_BREAD), c0 = rq(ING_CHEESE);
      const p2 = await C.call('sales.create', { branch_id: B_REST, order_id: o.data.id, method: 'card' });
      A(p2.ok && p2.data.sale.total === 165 && near4(rq(ING_MEAT), m0 - 0.3) && rq(ING_BREAD) === b0 - 3 && near4(rq(ING_CHEESE), c0 - 0.03), JSON.stringify(p2.error || [p2.data.sale.total, rq(ING_MEAT) - m0, rq(ING_BREAD) - b0, rq(ING_CHEESE) - c0]));
      const fin = await C.call('orders.get', { id: o.data.id });
      A(fin.data.status === 'paid' && fin.data.nUnpaid === 0 && fin.data.paid_total === 365, JSON.stringify([fin.data.status, fin.data.paid_total]));
      const map4 = await C.call('restaurant.map', { branch_id: B_REST });
      A(map4.data.areas[0].tables.every(t => t.status === 'free'), 'tables free');
      const again = await C.call('sales.create', { branch_id: B_REST, order_id: o.data.id, method: 'cash' }); A(E(again, 'BAD_STATUS'), JSON.stringify(again.error));
      // إلغاء فاتورة دُفعت عن طلب: يُعاده مفتوحاً ببند غير مدفوع
      const v = await M.call('sales.void', { id: p2.data.sale.id, reason: 'خطأ' });
      const back = await M.call('orders.get', { id: o.data.id });
      A(v.ok && back.data.status === 'ready' && back.data.nUnpaid === 1, JSON.stringify([back.data.status, back.data.nUnpaid]));
      const p3 = await C.call('sales.create', { branch_id: B_REST, order_id: o.data.id, method: 'card' });
      A(p3.ok && p3.data.sale.total === 165, JSON.stringify(p3.error));
      return o.data.number + ' — مدفوع على دفعتين 200 + 165';
    });
    await T('المطعم ـ سفري وتوصيل: دفع فوري أو لاحقاً، ورسوم توصيل مع الدفعة، وتقسيم بالتساوي على الأشخاص، وإلغاء الطلب كله', async () => {
      const k0 = rq(COLA);
      const t = await C.call('orders.create', { branch_id: B_REST, business_type: 'restaurant', type: 'takeaway', items: [{ product_id: COLA, qty: 2 }] });
      A(t.ok && t.data.status === 'sent' && t.data.typeLabel === 'سفري' && t.data.table_id === null, JSON.stringify(t.error || t.data.status));
      const tp = await C.call('sales.create', { branch_id: B_REST, order_id: t.data.id, method: 'cash' });
      A(tp.ok && tp.data.sale.total === 50 && near4(rq(COLA), k0 - 2) && tp.data.sale.order_type === 'takeaway', JSON.stringify(tp.error || tp.data.sale));
      const noCust = await M.call('orders.create', { branch_id: B_REST, business_type: 'restaurant', type: 'delivery', items: [{ product_id: BURG, qty: 1 }] }); A(E(noCust, 'NEED_CUSTOMER'), JSON.stringify(noCust.error));
      const withTable = await M.call('orders.create', { branch_id: B_REST, business_type: 'restaurant', type: 'delivery', table_id: T3, customer_name: 'عميل', customer_phone: '0100' }); A(E(withTable, 'BAD_TYPE'), JSON.stringify(withTable.error));
      const badType = await M.call('orders.create', { branch_id: B_REST, business_type: 'restaurant', type: 'party' }); A(E(badType, 'BAD_TYPE'), JSON.stringify(badType.error));
      const dl = await C.call('orders.create', { branch_id: B_REST, business_type: 'restaurant', type: 'delivery', customer_name: 'أم كلثوم', customer_phone: '0111', address: '5 شارع النيل', delivery_fee: 20, items: [{ product_id: BURG, qty: 2, size_id: SZ_N }, { product_id: COLA, qty: 2 }] });
      A(dl.ok && dl.data.total === 270 && dl.data.unpaid_total === 250 && dl.data.customer_phone === '0111', JSON.stringify(dl.error || [dl.data.total, dl.data.unpaid_total]));
      const lst = await C.call('orders.list', { branch_id: B_REST, type: 'delivery' });
      A(lst.ok && lst.data.rows.length === 1 && lst.data.rows[0].unpaid === 250 && lst.data.rows[0].typeLabel === 'توصيل', JSON.stringify(lst.data.rows.map(x => x.unpaid)));
      const upd = await C.call('orders.update', { order_id: dl.data.id, address: '7 شارع النيل', delivery_fee: 30, persons: 4 });
      A(upd.ok && upd.data.address === '7 شارع النيل' && upd.data.delivery_fee === 30 && upd.data.persons === 4, JSON.stringify(upd.data));
      const dp = await C.call('sales.create', { branch_id: B_REST, order_id: dl.data.id, method: 'cash' });
      A(dp.ok && dp.data.sale.total === 280 && dp.data.sale.delivery_fee === 30 && dp.data.sale.items.length === 3 && dp.data.sale.items[2].name === 'رسوم توصيل' && dp.data.sale.customer_name === 'أم كلثوم', JSON.stringify(dp.error || dp.data.sale.items.map(i => [i.name, i.line_total])));
      // تقسيم بالتساوي على 3: ثلاث دفعات متساوية، والطلب يُغلق مع الأخيرة، والمخزون يُخصم كله مرة
      const sp = await C.call('orders.create', { branch_id: B_REST, business_type: 'restaurant', type: 'dine_in', table_id: T3, persons: 3, items: [{ product_id: BURG, qty: 3, size_id: SZ_N }, { product_id: COLA, qty: 3 }] });
      A(sp.ok && sp.data.unpaid_total === 375, JSON.stringify(sp.data && sp.data.unpaid_total));
      const m1 = rq(ING_MEAT), k1 = rq(COLA);
      const parts = [];
      for (let i = 1; i <= 3; i++) { const p = await C.call('sales.create', { branch_id: B_REST, order_id: sp.data.id, split_of: 3, method: 'cash' }); A(p.ok, JSON.stringify(p.error)); parts.push(p.data.sale.total); }
      A(parts[0] === 125 && parts[1] === 125 && parts[2] === 125 && parts.reduce((a, b) => a + b, 0) === 375, JSON.stringify(parts));
      A(near4(rq(ING_MEAT), m1 - 0.6) && near4(rq(COLA), k1 - 3), 'stock by full quantities ' + [rq(ING_MEAT) - m1, rq(COLA) - k1]);
      const spf = await C.call('orders.get', { id: sp.data.id });
      A(spf.data.status === 'paid' && spf.data.paid_total === 375, JSON.stringify([spf.data.status, spf.data.paid_total]));
      const extra = await C.call('sales.create', { branch_id: B_REST, order_id: sp.data.id, split_of: 3, method: 'cash' }); A(E(extra, 'BAD_STATUS'), JSON.stringify(extra.error));
      // إلغاء الطلب كله: سبب وموافقة، ويعتق الطاولة
      const co = await C.call('orders.create', { branch_id: B_REST, business_type: 'restaurant', type: 'dine_in', table_id: T1, items: [{ product_id: BURG, qty: 1, size_id: SZ_N }] });
      const c1 = await C.call('orders.cancel', { order_id: co.data.id, reason: '' }); A(E(c1, 'REASON_REQUIRED'), JSON.stringify(c1.error));
      const c2 = await C.call('orders.cancel', { order_id: co.data.id, reason: 'ضيف انصرف' }); A(E(c2, 'NEED_APPROVAL'), JSON.stringify(c2.error));
      const aid2 = await grant(C, 'cancel', { branch_id: B_REST, reason: 'ضيف انصرف' });
      const c3 = await C.call('orders.cancel', { order_id: co.data.id, reason: 'ضيف انصرف', approval_id: aid2 });
      A(c3.ok && c3.data.status === 'cancelled' && c3.data.cancel_reason === 'ضيف انصرف', JSON.stringify(c3.error || c3.data.status));
      const mp = await C.call('restaurant.map', { branch_id: B_REST }); A(mp.data.areas[0].tables.every(t => t.status === 'free'), 'all free');
      // طلب بلا بنود يبقى مفتوحاً ولا يظهر للمطبخ حتى يُرسل
      const empty = await C.call('orders.create', { branch_id: B_REST, business_type: 'restaurant', type: 'takeaway' });
      A(empty.ok && empty.data.status === 'open', JSON.stringify(empty.data.status));
      const ks = await M.call('kds.state', { branch_id: B_REST }); A(ks.ok && ks.data.orders.length === 0, 'kds empty');
      const add = await C.call('orders.send', { id: empty.data.id, items: [{ product_id: FRIES, qty: 1 }] });
      A(add.ok && add.data.status === 'sent', JSON.stringify(add.data.status));
      const ks2 = await M.call('kds.state', { branch_id: B_REST }); A(ks2.data.orders.length === 1, 'kds one');
      await M.call('orders.cancel', { order_id: empty.data.id, reason: 'تنظيف' });
      return parts.join('+') + ' = 375';
    });
    await T('الهالك: يُسجل بسببه وملاحظته حركة بالتكلفة، وقراءته في تقريره', async () => {
      const b0 = rq(ING_BREAD), o0 = rq(ONION);
      const bad = await M.call('wastes.create', { branch_id: B_REST, reason: 'nope', items: [{ product_id: ING_BREAD, qty: 1 }] }); A(E(bad, 'BAD_REASON'), JSON.stringify(bad.error));
      const noTrack = await M.call('wastes.create', { branch_id: B_REST, reason: 'spoilage', items: [{ product_id: COMBO, qty: 1 }] }); A(E(noTrack, 'NO_TRACK'), JSON.stringify(noTrack.error));
      const w = await M.call('wastes.create', { branch_id: B_REST, reason: 'spoilage', note: 'تلف بالتبريد', items: [{ product_id: ING_BREAD, qty: 3 }, { product_id: ONION, qty: 1 }] });
      A(w.ok && /^W-\d{4}-00002$/.test(w.data.number) && near(w.data.cost_total, 11) && rq(ING_BREAD) === b0 - 3 && rq(ONION) === o0 - 1, JSON.stringify(w.error || w.data));
      const g = await M.call('wastes.get', { id: w.data.id });
      A(g.ok && g.data.reasonLabel === 'تلف' && g.data.items.length === 2 && g.data.branch_name === 'مطعم الكوربة', JSON.stringify(g.data.items));
      const wl = await M.call('wastes.list', { branch_id: B_REST, reason: 'spoilage' }); A(wl.ok && wl.data.rows.length === 1 && wl.data.rows[0].by_name === 'مدير الفحص', JSON.stringify(wl.data.rows));
      const noW = await C.call('wastes.list'); A(E(noW, 'FORBIDDEN'), JSON.stringify(noW.error));
      const accW = await AC.call('wastes.list', { branch_id: B_REST }); A(accW.ok && accW.data.rows.length === 2, 'accountant reads waste: ' + JSON.stringify(accW.error));
    });
    await T('الاستهلاك والفرق: فعلي = أول المدة + مشتريات + وارد − صادر − آخر المدة، ونظري = ما خصمته الوصفات، والفرق يُفسَّر بالهالك وفروق الجرد', async () => {
      const buy = await M.call('purchasing.create', { branch_id: B_REST, supplier_id: SUPR, items: [{ product_id: ONION, qty: 10, cost: 5 }] }); A(buy.ok, JSON.stringify(buy.error));
      const rep = await M.call('reports.consumption', { branch_id: B_REST, from: '2026-01-01', to: '2026-12-31', product_id: ONION });
      const o = rep.data.rows[0];
      A(o && o.opening === 0 && o.purchases === 10 && o.opening_in === 5 && o.closing === 14 && o.actual === 1 && o.theo === 0 && o.diff === 1 && o.waste === 1 && o.value === 5, JSON.stringify(o));
      const cnt = await M.call('counts.create', { branch_id: B_REST, items: [{ product_id: ONION, counted_qty: 12 }] }); A(cnt.ok && cnt.data.changes === 1, JSON.stringify(cnt.error || cnt.data.changes));
      const o2 = (await M.call('reports.consumption', { branch_id: B_REST, from: '2026-01-01', to: '2026-12-31', product_id: ONION })).data.rows[0];
      A(o2.closing === 12 && o2.actual === 3 && o2.diff === 3 && o2.count_adj === -2, JSON.stringify(o2));
      // مكوّن بيع بالوصفة: فعله = نظره (لا فرق)
      const mr = (await M.call('reports.consumption', { branch_id: B_REST, from: '2026-01-01', to: '2026-12-31', q: 'لحم' })).data.rows[0];
      A(mr && mr.theo > 1 && near4(mr.actual, mr.theo) && near4(mr.diff, 0), JSON.stringify(mr));
      const allc = await M.call('reports.consumption', { branch_id: B_REST, from: '2026-01-01', to: '2026-12-31' });
      A(allc.ok && allc.data.rows.some(r => r.product_id === ING_BREAD) && !allc.data.rows.some(r => r.product_id === BURG || r.product_id === P1), 'ingredients of this branch only');
      return 'البصل: فرق ' + o2.diff + ' = هالك 1 + فرق جرد 2';
    });
    await T('التقارير الجديدة: هامش ربح كل صنف، الهالك، فروق الجرد، الخصومات والإلغاءات والمرتجعات بمن نفذها ووافق عليها، ومرشحات المبيعات', async () => {
      const G = (await M.call('recipes.menu', { product_id: COMBO })).data.combo;
      await M.call('sales.create', { branch_id: B_REST, business_type: 'restaurant', method: 'cash', items: [{ product_id: COMBO, qty: 2, combo: [{ group_id: G[0].id, product_id: BURG, size_id: SZ_N }, { group_id: G[1].id, product_id: COLA }] }] });
      const mg = await M.call('reports.margins', { business_type: 'restaurant', from: '2026-01-01', to: '2026-12-31' });
      const b = mg.data.rows.find(x => x.id === BURG), cm = mg.data.rows.find(x => x.id === COMBO);
      A(b && near(b.food_cost, 64) && b.cost > 0 && near(b.profit, b.net - b.cost) && b.margin > 0, JSON.stringify(b));
      A(cm && cm.qty === 2 && near(cm.cost, 144) && cm.net === 320 && near(cm.profit, 176) && !mg.data.rows.some(x => x.kind === 'sold' && x.name === 'كولا' && x.cost === 0), 'combo cost rolled up: ' + JSON.stringify(cm));
      A(mg.data.rows.length === 3 && near(mg.data.totals.profit, mg.data.totals.net - mg.data.totals.cost), JSON.stringify([mg.data.rows.map(x => x.name), mg.data.totals]));
      const wr = await M.call('reports.waste', { branch_id: B_REST, from: '2026-01-01', to: '2026-12-31' });
      A(wr.ok && wr.data.byProduct.some(x => x.id === ONION) && wr.data.byReason.some(x => x.id === 'spoilage') && wr.data.labels.spoilage === 'تلف' && wr.data.total === 2, JSON.stringify(wr.data.byReason));
      const cv = await M.call('reports.countVar', { branch_id: B_REST, from: '2026-01-01', to: '2026-12-31' });
      A(cv.ok && cv.data.rows.length === 1 && cv.data.rows[0].n_var === 1 && near(cv.data.rows[0].value, -10) && cv.data.lines[0].diff === -2, JSON.stringify(cv.data));
      const ds = await M.call('reports.discounts', { from: '2026-01-01', to: '2026-12-31' });
      A(ds.ok && ds.data.approvals.filter(a => a.used).length >= 5 && ds.data.voids.some(v => v.number && v.by_name) && ds.data.returns.length >= 2 && ds.data.approvals.filter(a => a.used).every(a => a.requested_name && a.approved_name && a.actionLabel), JSON.stringify([ds.data.approvals.length, ds.data.totals]));
      const f1 = await M.call('reports.sales', { group_by: 'day', from: '2026-01-01', to: '2026-12-31', product_id: COLA });
      const f2 = await M.call('reports.sales', { group_by: 'item', from: '2026-01-01', to: '2026-12-31', product_id: COLA });
      const colaTotal = d.prepare("SELECT COALESCE(SUM(si.line_total),0) AS t FROM sale_items si JOIN sales s ON s.id = si.sale_id WHERE s.status = 'paid' AND si.product_id = ?").get(COLA).t;
      A(f1.ok && f2.ok && near(f1.data.total, colaTotal) && f2.data.rows.length === 1 && f2.data.rows[0].label === 'كولا', JSON.stringify([f1.data.total, colaTotal, f2.data.rows]));
      const f3 = await M.call('reports.sales', { group_by: 'day', from: '2026-01-01', to: '2026-12-31', order_type: 'delivery' });
      const dlTotal = d.prepare("SELECT COALESCE(SUM(total),0) AS t FROM sales WHERE status = 'paid' AND type = 'sale' AND order_type = 'delivery'").get().t;
      A(f3.ok && near(f3.data.total, dlTotal) && dlTotal > 0, JSON.stringify([f3.data.total, dlTotal]));
      const f4 = await M.call('reports.sales', { group_by: 'day', from: '2026-01-01', to: '2026-12-31', category_id: CAT_R });
      const catTotal = d.prepare("SELECT COALESCE(SUM(si.line_total),0) AS t FROM sale_items si JOIN sales s ON s.id = si.sale_id LEFT JOIN sale_items par ON par.id = json_extract(si.attrs,'$.parent') JOIN products p ON p.id = COALESCE(par.product_id, si.product_id) WHERE s.status = 'paid' AND p.category_id = ?").get(CAT_R).t;
      A(f4.ok && near(f4.data.total, catTotal) && catTotal > 0, JSON.stringify([f4.data.total, catTotal]));
      // بالتصنيف: سطر مكوّن الوجبة يُنسب لوجبته فلا يصنع صفاً صفرياً لتصنيفه هو
      const f5 = await M.call('reports.sales', { group_by: 'category', from: '2026-01-01', to: '2026-12-31', product_id: COMBO });
      A(f5.ok && f5.data.rows.length === 1 && f5.data.rows[0].label === 'ساندويتشات' && f5.data.rows[0].total === 320, JSON.stringify(f5.data.rows));
      const f6 = await M.call('reports.sales', { group_by: 'cashier', from: '2026-01-01', to: '2026-12-31', product_id: COLA });
      A(f6.ok && near(f6.data.total, colaTotal) && f6.data.rows.length >= 1, JSON.stringify(f6.data.rows));
      const f7 = await M.call('reports.sales', { group_by: 'payment', product_id: COLA }); A(E(f7, 'BAD_GROUP'), JSON.stringify(f7.error));
      const f8 = await M.call('reports.sales', { group_by: 'category', from: '2026-01-01', to: '2026-12-31' }); A(f8.ok && f8.data.rows.length >= 2, JSON.stringify(f8.data.rows.map(r => [r.label, r.total])));
      // ربح اللوحة: أسطر المرتجع تُخصم ولا تُجمع
      const dash = await M.call('reports.dashboard', { from: '2026-01-01', to: '2026-12-31' });
      const pr = d.prepare("SELECT COALESCE(SUM(CASE WHEN s.type = 'return' THEN -(si.line_total - si.qty_base * si.cost) ELSE (si.line_total - si.qty_base * si.cost) END),0) AS p FROM sale_items si JOIN sales s ON s.id = si.sale_id WHERE s.status = 'paid'").get().p;
      const naive = d.prepare("SELECT COALESCE(SUM(si.line_total - si.qty_base * si.cost),0) AS p FROM sale_items si JOIN sales s ON s.id = si.sale_id WHERE s.status = 'paid'").get().p;
      A(near(dash.data.kpi.profit, pr) && pr < naive - 0.5, 'profit ' + dash.data.kpi.profit + ' vs naive ' + naive);
      // تذكير الجرد الدوري: فرع جُرد منذ قليل لا يُذكَّر، وما لم يُجرد قط يُذكَّر
      await M.call('settings.save', { general: { countReminderDays: 0 } });
      const d0 = await M.call('reports.dashboard', {}); A(d0.ok && d0.data.alerts.countDue === 0, 'no reminder when off');
      await M.call('settings.save', { general: { countReminderDays: 30 } });
      // آخر جرد في الفرع الرئيسي يُؤرَّخ 40 يوماً (محاكاة مرور المدة): فيصير مستحقاً بالتذكير،
      // وفرع جُرد منذ قليل (المطعم) لا يُذكَّر، وما عداهما بلا مخزون فلا يُذكَّر
      const aged = Date.now() - 40 * 86400000, mainLast = d.prepare('SELECT MAX(applied_at) AS t FROM stock_counts WHERE branch_id = ?').get(B_MAIN).t;
      d.prepare('UPDATE stock_counts SET applied_at = ? WHERE branch_id = ? AND applied_at = ?').run(aged, B_MAIN, mainLast);
      let d2;
      try { d2 = await M.call('reports.dashboard', {}); } finally { d.prepare('UPDATE stock_counts SET applied_at = ? WHERE branch_id = ? AND applied_at = ?').run(mainLast, B_MAIN, aged); }
      const due = d2.ok && d2.data.countRows.find(r => r.id === B_MAIN);
      A(due && d2.data.alerts.countDue === 1 && due.age >= 39 && due.age <= 41 && !d2.data.countRows.some(r => r.id === B_REST), JSON.stringify(d2.data && d2.data.countRows));
      await M.call('settings.save', { general: { countReminderDays: 36500 } });
      const d3 = await M.call('reports.dashboard', {}); A(d3.ok && d3.data.general === undefined && (await M.call('settings.get')).data.general.countReminderDays === 30, 'out-of-range rejected');
      await M.call('settings.save', { general: { countReminderDays: 0 } });
    });
    await T('الأدوار: «مطبخ» يرى شاشة الطلبات ويعملها فقط (ولو كان القسم للقراءة) — و«مدير فرع» على فروعه فقط بلا مستخدمين ولا إعدادات، ويوافق في فرعه', async () => {
      const base = JSON.parse(db.getItem('pq5_usr'));
      const ext = base.concat([{ id: 'u_kit', name: 'طباخ الفحص', username: 'kit', role: 'employee', active: true, at: 1 }, { id: 'u_bm', name: 'مدير فرع الفحص', username: 'bm', role: 'employee', active: true, at: 1, salt: 's9', pinHash: crypto.createHash('sha256').update('s9' + PIN).digest('hex') }]);
      db.setItem('pq5_usr', JSON.stringify(ext));
      try {
        const kr = await M.call('users.save', { user_id: 'u_kit', role: 'kitchen' }); A(kr.ok, JSON.stringify(kr.error));
        const br = await M.call('users.save', { user_id: 'u_bm', role: 'branchmgr', branches: [B_REST], max_discount: 20 }); A(br.ok, JSON.stringify(br.error));
        const ul = await M.call('users.list');
        A(ul.ok && ul.data.rows.find(u => u.user_id === 'u_kit').roleLabel === 'مطبخ' && ul.data.rows.find(u => u.user_id === 'u_bm').roleLabel === 'مدير فرع', JSON.stringify(ul.data.rows.map(u => u.roleLabel)));
        const K = as('u_kit', 'view'), BM = as('u_bm', 'edit');
        const ko = await K.open();
        A(ko.ok && ko.data.role === 'kitchen' && ko.data.readOnly === true && ko.data.can && ko.data.can.kitchenAct === true, JSON.stringify(ko.data));
        const fo = await M.call('orders.create', { branch_id: B_REST, business_type: 'restaurant', type: 'takeaway', items: [{ product_id: BURG, qty: 1, size_id: SZ_N }, { product_id: COLA, qty: 1 }] });
        const st = await K.call('kds.state', { branch_id: B_REST }); A(st.ok && st.data.orders.some(x => x.id === fo.data.id), 'kitchen kds');
        const kt = await K.call('kds.start', { order_id: fo.data.id, item_ids: [fo.data.items[1].id] }); A(kt.ok, 'kitchen start: ' + JSON.stringify(kt.error));
        const kr2 = await K.call('kds.ready', { order_id: fo.data.id, item_ids: [fo.data.items[1].id] }); A(kr2.ok, 'kitchen ready: ' + JSON.stringify(kr2.error));
        const st2 = await K.call('kds.state', { branch_id: B_REST });
        const c2 = st2.data.orders.find(x => x.id === fo.data.id);
        A(c2.items.map(i => i.status).join(',') === 'new,ready', JSON.stringify(c2.items.map(i => [i.name, i.status])));
        for (const [m, a] of [['sales.create', { branch_id: B_REST, method: 'cash', items: [{ product_id: COLA, qty: 1 }] }], ['reports.dashboard', {}], ['catalog.list', {}], ['sales.list', {}], ['settings.save', { pos: {} }], ['orders.cancel', { order_id: fo.data.id, reason: 'x' }], ['stock.balance', {}]]) {
          const x = await K.call(m, a); A(E(x, 'FORBIDDEN'), m + ' → ' + JSON.stringify(x.error || x.data));
        }
        // مدير الفرع: يرى فروعه فقط في التقارير والقوائم، ولا يتجاوزها بطلب صريح، ولا يدير المستخدمين والإعدادات
        const bo = await BM.open();
        A(bo.ok && bo.data.role === 'branchmgr' && bo.data.allBranches === false && bo.data.branches.length === 1 && bo.data.can && bo.data.can.approve === true && bo.data.maxDiscount === 100 && bo.data.can.kitchenAct === false && bo.data.view.kds === true && bo.data.can.settings === false && bo.data.can.users === false, JSON.stringify(bo.data));
        const dash = await BM.call('reports.dashboard', { from: '2026-01-01', to: '2026-12-31' });
        const all = await M.call('reports.dashboard', { from: '2026-01-01', to: '2026-12-31' });
        const restSales = d.prepare("SELECT COALESCE(SUM(total),0) AS t FROM sales WHERE status = 'paid' AND type = 'sale' AND branch_id = ?").get(B_REST).t;
        A(dash.ok && near(dash.data.kpi.sales, restSales) && all.data.kpi.sales > dash.data.kpi.sales && dash.data.byBranch.length === 1 && dash.data.byBranch[0].id === B_REST, JSON.stringify([dash.data.kpi.sales, restSales, all.data.kpi.sales]));
        const sl = await BM.call('sales.list', {}); A(sl.ok && sl.data.rows.length > 0 && sl.data.rows.every(s => s.branch_id === B_REST), 'sales scoped');
        const other = await BM.call('sales.list', { branch_id: B_MAIN }); A(E(other, 'FORBIDDEN_BRANCH'), JSON.stringify(other.error));
        const other2 = await BM.call('reports.sales', { group_by: 'day', branch_id: B_PHARM }); A(E(other2, 'FORBIDDEN_BRANCH'), JSON.stringify(other2.error));
        const sh = await BM.call('shifts.list', {}); A(sh.ok && sh.data.rows.length === 0, 'shifts scoped ' + JSON.stringify(sh.data.rows.length));
        const bl = await BM.call('branches.list'); A(bl.ok && bl.data.rows.length === 1 && bl.data.rows[0].id === B_REST, 'sees own branch only');
        for (const [m, a] of [['users.save', { user_id: 'u_kit', role: 'viewer' }], ['settings.save', { pos: {} }], ['branches.save', { name: 'x' }], ['sales.create', { branch_id: B_MAIN, method: 'cash', items: [{ product_id: P1, qty: 1 }] }], ['expenses.list', { branch_id: B_MAIN }]]) {
          const x = await BM.call(m, a); A(E(x, 'FORBIDDEN') || E(x, 'FORBIDDEN_BRANCH'), m + ' → ' + JSON.stringify(x.error || x.data));
        }
        // يدير مخزون فرعه وفتحاته، ويوافق على عمليات الكاشير في فرعه لا في فرع آخر
        const adj = await BM.call('stock.adjust', { branch_id: B_REST, items: [{ product_id: ONION, qty: 1 }], note: 'زيادة فحص' }); A(adj.ok, 'adjust by branch manager: ' + JSON.stringify(adj.error));
        // رصيد المخزون لفرعه: كل صنف بكميته في فرعه هو لا مجموع الفروع
      const bal = await BM.call('stock.balance', { branch_id: B_REST });
      A(bal.ok && bal.data.rows.length > 0 && bal.data.rows.every(r => near4(r.qty, d.prepare('SELECT COALESCE(SUM(qty),0) AS q FROM stock_moves WHERE product_id = ? AND branch_id = ?').get(r.id, B_REST).q)), 'stock scoped ' + JSON.stringify(bal.data.rows.slice(0, 3)));
      const balOther = await BM.call('stock.balance', { branch_id: B_MAIN }); A(E(balOther, 'FORBIDDEN_BRANCH'), JSON.stringify(balOther.error));
        const g1 = await C.call('approvals.approvers', { branch_id: B_REST }); A(g1.ok && g1.data.rows.some(x => x.user_id === 'u_bm') && g1.data.rows.some(x => x.user_id === 'u_mgr'), 'approvers: ' + JSON.stringify(g1.error || g1.data));
        const g2 = await C.call('approvals.approvers', { branch_id: B_MAIN }); A(g2.ok && !g2.data.rows.some(x => x.user_id === 'u_bm'), 'not in other branch');
        const g3 = await C.call('approvals.grant', { action: 'void', user_id: 'u_bm', pin: PIN, branch_id: B_MAIN }); A(E(g3, 'BAD_PIN'), JSON.stringify(g3.error));
        const g4 = await C.call('approvals.grant', { action: 'void', user_id: 'u_bm', pin: PIN, branch_id: B_REST }); A(g4.ok && g4.data.expires_in === 120, JSON.stringify(g4.error || g4.data));
        await M.call('orders.cancel', { order_id: fo.data.id, reason: 'تنظيف' });
        await M.call('stock.adjust', { branch_id: B_REST, items: [{ product_id: ONION, qty: -1 }], note: 'تراجع فحص' });
      } finally { db.setItem('pq5_usr', JSON.stringify(base)); }
    });
    await T('الفاتورة الإلكترونية: رقم معرِّف وسلسلة ورمز QR بالحقول الخمسة يُطبع على الإيصال (السعودية)، ومصر تُرسل عبر ملف الربط مع طابور عند انقطاع الشبكة', async () => {
      const keys = ['ei_profiles_v1', 'ei_logs_v1'], keep = {}; keys.forEach(k => { keep[k] = db.getItem(k); });
      const http = require('http');
      let mode = 'down', lastDoc = null;
      const server = http.createServer((req, res) => {
        let body = ''; req.on('data', (c) => { body += c; });
        req.on('end', () => {
          if (mode === 'down') { req.socket.destroy(); return; }
          res.setHeader('Content-Type', 'application/json');
          if (req.url.indexOf('token') >= 0) return res.end(JSON.stringify({ access_token: 'probe-token', expires_in: 3600 }));
          lastDoc = JSON.parse(body).documents[0];
          if (mode === 'reject') return res.end(JSON.stringify({ submissionId: 'S-9', rejectedDocuments: [{ uuid: lastDoc.uuid, errors: [{ code: '4000', message: 'خطأ في المستند' }] }] }));
          res.end(JSON.stringify({ submissionId: 'S-1', acceptedDocuments: [{ uuid: lastDoc.uuid }] }));
        });
      });
      await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
      const url = 'http://127.0.0.1:' + server.address().port;
      const expDir = path.join(os.tmpdir(), 'pq-export-' + Date.now()); fs.mkdirSync(expDir, { recursive: true });
      const prevExp = process.env.PQ_ERP_EXPORT_DIR;
      const einvoice = require('../src/main/erp/services/einvoice');
      const ex = require('../src/main/erp/services/exports');
      const rowOf = (id) => d.prepare('SELECT * FROM einvoices WHERE id = ?').get(id);
      try {
        // 1) بلا جهة: لا شيء يُصدر
        await M.call('settings.save', { tax: { authority: 'none' } });
        const pizza = await M.call('catalog.save', { name: 'بيتزا', sku: 'RS-PIZZA', unit: 'قطعة', price: 114, tax_rate: 14, kind: 'sold', track_stock: false, business_type: 'restaurant', category_id: CAT_R, einvoice_code: 'EGS-999-PIZZA' });
        const s0 = await M.call('sales.create', { branch_id: B_REST, method: 'cash', items: [{ product_id: pizza.data.id, qty: 2 }] });
        const e0 = await M.call('einvoice.get', { sale_id: s0.data.sale.id }); A(e0.ok && e0.data === null, 'no einvoice when none');
        // 2) السعودية: رقم وسلسلة ورمز بالحقول الخمسة — صادر محلياً
        await M.call('settings.save', { tax: { authority: 'sa', vatNumber: '310123456700003' } });
        const s1 = await M.call('sales.create', { branch_id: B_REST, method: 'cash', items: [{ product_id: pizza.data.id, qty: 2 }] });
        A(s1.ok && s1.data.sale.total === 228 && near(s1.data.sale.tax, 28), JSON.stringify(s1.error || [s1.data.sale.total, s1.data.sale.tax]));
        const e1 = await M.call('einvoice.get', { sale_id: s1.data.sale.id });
        A(e1.ok && e1.data && e1.data.authority === 'sa' && e1.data.status === 'issued' && /^[0-9a-f-]{36}$/.test(e1.data.uuid) && e1.data.icv === 1 && e1.data.irn, JSON.stringify(e1.data && [e1.data.authority, e1.data.status, e1.data.icv]));
        const f = einvoice.decodeQr(e1.data.qr);
        A(f.length === 5 && f[0][0] === 1 && f[0][1] === active.name && f[1][1] === '310123456700003' && f[3][1] === '228.00' && f[4][1] === '28.00' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(f[2][1]), JSON.stringify(f));
        const rc = await M.call('print.receipt', { id: s1.data.sale.id });
        A(rc.ok && rc.data.html.indexOf('فاتورة ضريبية مبسطة') > 0 && rc.data.html.indexOf(e1.data.uuid) > 0 && rc.data.qrText === e1.data.qr && rc.data.einvoice && rc.data.einvoice.authority === 'sa', 'receipt');
        // 3) مصر بالإرسال التلقائي: الشبكة مقطوعة ← يبقى في الطابور ← ثم يُقبل
        const prof = require('../src/main/einvoice').saveProfile({ authorityId: 'generic', env: 'pre', label: 'منظومة فحص', taxNumber: '123-456-789', activityCode: '5610', creds: { clientId: 'probe-id', clientSecret: 'probe-secret' }, customUrls: { pre: { authUrl: url + '/token', apiUrl: url + '/submit' } } });
        await M.call('settings.save', { tax: { authority: 'eg', vatNumber: '' }, einvoice: { autoSubmit: true } });
        const meta = await M.call('einvoice.meta'); A(meta.ok && meta.data.profiles.length === 1 && meta.data.profiles[0].id === prof.id && meta.data.queued === 0, JSON.stringify(meta.data.profiles));
        const s2 = await M.call('sales.create', { branch_id: B_REST, method: 'cash', items: [{ product_id: pizza.data.id, qty: 1 }] });
        const e2 = await M.call('einvoice.get', { sale_id: s2.data.sale.id });
        A(e2.ok && e2.data.authority === 'eg' && e2.data.icv === 2, JSON.stringify(e2.data && [e2.data.authority, e2.data.icv]));
        await sleep(3000);
        const q = rowOf(e2.data.id);
        A(q.status === 'queued' && q.tries >= 1 && /تعذر/.test(q.response || ''), 'queued offline: ' + JSON.stringify(q && [q.status, q.tries, q.response]));
        await sleep(16000); // مهلة الإعادة الأولى (15 ثانية)
        mode = 'ok';
        const fl = await M.call('einvoice.flush'); A(fl.ok && fl.data.processed >= 1 && fl.data.remaining === 0, JSON.stringify(fl.data));
        const acc = rowOf(e2.data.id);
        A(acc.status === 'accepted' && JSON.parse(acc.response).submissionId === 'S-1', JSON.stringify(acc.status));
        const doc = JSON.parse(acc.document);
        A(doc.issuer.id === '123-456-789' && doc.issuer.name === active.name && doc.invoiceLines[0].itemCode === 'EGS-999-PIZZA' && doc.invoiceType.invoiceTypeCode === '0100000' && doc.totals.totalAmount === 114 && doc.invoiceLines[0].taxableItems[0].amount === 14, JSON.stringify([doc.issuer, doc.invoiceLines[0], doc.totals]));
        A(lastDoc && Array.isArray(lastDoc.signatures) && lastDoc.signatures.length === 1 && lastDoc.uuid === e2.data.uuid, 'sent as signed document');
        // رفض المنظومة: لا يُعاد تلقائياً ويُعاد يدوياً
        mode = 'reject';
        const s4 = await M.call('sales.create', { branch_id: B_REST, method: 'cash', items: [{ product_id: pizza.data.id, qty: 1 }] });
        await sleep(3000);
        const rj = rowOf((await M.call('einvoice.get', { sale_id: s4.data.sale.id })).data.id);
        A(rj.status === 'rejected' && /خطأ في المستند/.test(rj.response), 'rejected: ' + JSON.stringify(rj && [rj.status, rj.response]));
        const busy = await M.call('einvoice.flush'); A(busy.ok && busy.data.remaining === 0 && rowOf(rj.id).status === 'rejected', 'not retried automatically');
        const retry = await M.call('einvoice.retry', { id: rj.id }); A(retry.ok && retry.data.status === 'queued', JSON.stringify(retry.data && retry.data.status));
        mode = 'ok'; await sleep(1000);
        const fl2 = await M.call('einvoice.flush'); A(fl2.ok && fl2.data.processed === 1 && rowOf(rj.id).status === 'accepted', JSON.stringify(fl2.data));
        // 4) الإرسال التلقائي متوقف: يُصدر محلياً، والمرتجع له إشعار دائن برقمه
        await M.call('settings.save', { einvoice: { autoSubmit: false } });
        const s5 = await M.call('sales.create', { branch_id: B_REST, method: 'cash', items: [{ product_id: pizza.data.id, qty: 1 }] });
        const e5 = await M.call('einvoice.get', { sale_id: s5.data.sale.id }); A(e5.ok && e5.data.status === 'issued', 'issued locally');
        const r5 = await M.call('sales.return', { branch_id: B_REST, ref_sale_id: s5.data.sale.id, items: [{ product_id: pizza.data.id, qty: 1, price: 114 }], method: 'cash' });
        const er5 = await M.call('einvoice.get', { sale_id: r5.data.sale.id });
        const fr = einvoice.decodeQr(er5.data.qr);
        A(er5.data.authority === 'eg' && fr[3][1] === '114.00' && fr[4][1] === '14.00' && er5.data.icv > e5.data.icv, 'return note ' + JSON.stringify(fr));
        const docR = JSON.parse(rowOf(er5.data.id).document);
        A(docR.documentType === 'r' && docR.invoiceType.invoiceTypeCode === '0200000', 'credit note');
        const lst = await M.call('einvoice.list', {});
        A(lst.ok && lst.data.rows.length === 5 && lst.data.counts.queued === 0 && lst.data.rows.every(r => r.document === undefined && r.statusLabel), JSON.stringify([lst.data.rows.length, lst.data.counts]));
        const own = await C.call('einvoice.list', {}); A(E(own, 'FORBIDDEN'), JSON.stringify(own.error));
        // تصدير Excel حقيقي (xlsx يُقرأ دفعة ZIP وورقته) وPDF من محرك الطباعة
        process.env.PQ_ERP_EXPORT_DIR = expDir;
        const mg = await M.call('reports.margins', { business_type: 'restaurant' });
        const x = await M.call('reports.exportXlsx', { columns: [{ key: 'name', label: 'الصنف' }, { key: 'net', label: 'صافي المبيعات' }, { key: 'margin', label: 'هامش %' }], rows: mg.data.rows, filename: 'هوامش <فحص>.xlsx', sheet: 'هوامش' });
        A(x.ok && x.data.saved && fs.existsSync(x.data.path) && /[<>]/.test(x.data.path) === false, JSON.stringify(x.error || x.data));
        const buf = fs.readFileSync(x.data.path);
        const readZip = (b, name) => { let i = 0; while (i + 30 <= b.length && b.readUInt32LE(i) === 0x04034b50) { const n = b.readUInt16LE(i + 26), ex2 = b.readUInt16LE(i + 28), size = b.readUInt32LE(i + 18), crc = b.readUInt32LE(i + 14); const nm = b.slice(i + 30, i + 30 + n).toString(); if (nm === name) { const data = b.slice(i + 30 + n + ex2, i + 30 + n + ex2 + size); A(ex.crc32(data) === crc, 'crc ' + name); return data.toString('utf8'); } i += 30 + n + ex2 + size; } return null; };
        const sheet = readZip(buf, 'xl/worksheets/sheet1.xml'), wb = readZip(buf, 'xl/workbook.xml'), ct = readZip(buf, '[Content_Types].xml');
        A(sheet && sheet.indexOf('rightToLeft="1"') > 0 && sheet.indexOf('<t xml:space="preserve">الصنف</t>') > 0 && sheet.indexOf('هامش %') > 0 && sheet.indexOf('s="1"') > 0 && wb && wb.indexOf('هوامش') > 0 && ct && ct.indexOf('spreadsheetml.sheet.main') > 0, 'xlsx content');
        A(/<c r="B\d+"( s="1")?><v>-?\d/.test(sheet) && !/<c r="A\d+"( s="1")?><v>/.test(sheet) && sheet.indexOf('inlineStr') > 0, 'numbers numeric, names text');
        const pdf = await M.call('reports.exportPdf', { html: '<html dir="rtl"><head><meta charset="utf-8"></head><body style="font-family:Tahoma"><h1>تقرير فحص PDF</h1><table border="1"><tr><td>الصنف</td><td>القيمة</td></tr><tr><td>كولا</td><td>25.00</td></tr></table></body></html>', filename: 'تقرير فحص' });
        A(pdf.ok && pdf.data.saved && fs.readFileSync(pdf.data.path).slice(0, 4).toString() === '%PDF' && pdf.data.bytes > 1000 && /\.pdf$/.test(pdf.data.path), JSON.stringify(pdf.error || pdf.data));
        const emptyX = await M.call('reports.exportXlsx', { columns: [{ key: 'a', label: 'A' }], rows: [] }); A(E(emptyX, 'EMPTY'), JSON.stringify(emptyX.error));
        const noExp = await C.call('reports.exportXlsx', { columns: [{ key: 'a', label: 'A' }], rows: [{ a: 1 }] }); A(E(noExp, 'FORBIDDEN'), JSON.stringify(noExp.error));
        await M.call('settings.save', { tax: { authority: 'none' }, einvoice: { autoSubmit: false } });
        return lst.data.rows.length + ' مستندات — رمز QR بخمسة حقول';
      } finally {
        if (prevExp) process.env.PQ_ERP_EXPORT_DIR = prevExp; else delete process.env.PQ_ERP_EXPORT_DIR;
        server.close();
        keys.forEach(k => db.setItem(k, keep[k] == null ? '[]' : keep[k]));
        try { fs.rmSync(expDir, { recursive: true, force: true }); } catch (_) {}
        await M.call('settings.save', { tax: { authority: 'none' }, einvoice: { autoSubmit: false } });
      }
    });

    // ---------- أدوات شاشة الأصناف في الخلفية: مصغّر الصورة، توليد كود/باركود غير مكررين، بحث الماسح ----------
    try { await require('./probe-erp-catalog').run({ T, A, E, M, as, d }); }
    catch (e) { R('أدوات الأصناف في الخلفية بلا استثناء', false, String(e && e.message).slice(0, 300)); }

    // ---------- الجزء الثاني: الواجهة الحقيقية على البيانات نفسها (shoot/probe-erp-ui.js) ----------
    await T('════════ الجزء الثاني: واجهة ERP ════════', async () => {
      const usersBefore = db.getItem('pq5_usr');
      try { await require('./probe-erp-ui').run({ R, T, sleep, db, cid, d: erpDb.get(cid).db }); }
      finally { db.setItem('pq5_usr', usersBefore); }
      return '';
    });
    await T('مخطط جديد يُطبَّق مرة واحدة ولا يُعيد الترقيم (محاكاة ترحيل 002)', async () => {
      const dir = path.join(__dirname, '..', 'src', 'main', 'erp', 'migrations');
      const f = path.join(dir, '999_probe.sql');
      fs.writeFileSync(f, 'CREATE TABLE probe_tmp (id TEXT);');
      try {
        erpDb.close(cid);
        const st = erpDb.get(cid);
        A(erpDb.schemaVersion(st.db) === 999 && !!st.db.prepare("SELECT name FROM sqlite_master WHERE name = 'probe_tmp'").get(), 'applied');
        A(st.db.prepare('SELECT COUNT(*) AS c FROM sales').get().c > 0, 'data kept');
        erpDb.close(cid);
        const again = erpDb.get(cid);
        A(erpDb.schemaVersion(again.db) === 999, 'not reapplied');
      } finally { fs.unlinkSync(f); }
      return '';
    });
    await T('الخروج: إغلاق القاعدة يحرر ملفها', async () => {
      erp.shutdown();
      const st = erpDb.get(cid);
      A(st.db.prepare('SELECT COUNT(*) AS c FROM sales').get().c > 0, 'reopen');
      A(erpDb.schemaVersion(st.db) === 999, 'version stays (ترحيل الفحص أُزيل لاحقاً بملف 999 فقط)');
    });

    win.destroy();
    const pass = out.filter((l) => l.startsWith('✅')).length;
    const fail = out.filter((l) => l.startsWith('✗')).length;
    log('===== PROBE ERP (backend + UI): ' + pass + ' PASS / ' + fail + ' FAIL =====');
    clearTimeout(timer);
    try { fs.writeFileSync(REPORT, out.join('\n'), 'utf8'); } catch (_) {}
    await sleep(300);
    app.exit(fail ? 1 : 0);
  } catch (e) {
    log('✗ فشل الفاحص: ' + (e && e.stack ? e.stack : e));
    const fail = out.filter((l) => l.startsWith('✗')).length;
    try { fs.writeFileSync(REPORT, out.join('\n'), 'utf8'); } catch (_) {}
    await sleep(200);
    app.exit(1);
  }
}

module.exports = { isolate, run };

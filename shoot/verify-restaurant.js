// فحص مسار مطعم كامل من نافذة حقيقية: npx electron shoot/verify-restaurant.js
// على مجلد بيانات معزول (لا يمس بيانات البرنامج) وبلا طباعة ورقية (الطباعة الجافة للبرنامج، وPDF فعلي بنافذة قياس):
// 1) التهيئة عبر الجسر الحقيقي (قناة erp:call): قسم مطعم وفرع ومنطقة وطاولات وأقسام مطبخ، وأصناف مكوّنة بوحدات
//    (جرام/كجم/كيس) برصيد افتتاحي، ووصفات لصنف وحجم وإضافة، وأحجام وإضافات ووجبة مجمعة، وجهة ضريبية مصرية.
// 2) من صفحة البرنامج الفعلية: طلب صالة (طاولة ← حجم وإضافة وملاحظة ووجبة ← إرسال للمطبخ)، شاشة المطبخ
//    المنفصلة تبدأ التحضير ثم تعلن الجاهز، دفع مجزأ نقدي + بطاقة يخصم مكونات الوصفات، وإيصال بفاتورة ضريبية
//    مبسطة (رمز QR بالحقول الخمسة يُفك ويطابق) يُخرج إلى PDF فعلي بعرض 80 مم، وتقرير A4 إلى PDF فعلي.
//    اللقطات وملفات PDF تُحفظ في %TEMP%\pq-verify-restaurant للمراجعة البصرية.
'use strict';
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');

const RESULT = path.join(os.tmpdir(), 'pq-verify-restaurant.txt');
const OUT = path.join(os.tmpdir(), 'pq-verify-restaurant');
const out = [];
function W(s) { try { fs.writeFileSync(RESULT, s, 'utf8'); } catch (_) {} }
const log = (s) => { out.push(s); W(out.join('\n')); console.log(s); };
const R = (name, ok, extra) => log((ok ? '✅ ' : '✗ ') + name + (extra ? ' — ' + extra : ''));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// كل انتظار بمهلة: تعليق الفحص نفسه يُبلَّغ عنه ولا يبقى صامتاً
const T = (p, ms, what) => Promise.race([p, sleep(ms).then(() => { throw new Error('TIMEOUT ' + what); })]);
setTimeout(() => { R('الفحص لم يكتمل في الوقت (عُلِّق)', false, out.length + ' سطراً قبله'); app.exit(2); }, 300000);
// نافذة التمهيد تُغلق قبل إنشاء نافذة الصفحة: بلا معالج يغلق Electron التطبيق تلقائياً لحظة عدم وجود نوافذ
app.on('window-all-closed', () => {});

// نفس مساعدات فاحص الواجهة (النقر والكتابة كما يفعل المستخدم)
const HELPERS = [
  'window.__pt = {',
  '  q: function (s) { return document.querySelector(s); },',
  '  qa: function (s) { return Array.prototype.slice.call(document.querySelectorAll(s)); },',
  '  set: function (el, v) { if (!el) return false; el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); return true; },',
  '  md: function () { var a = this.qa("#p-erp .ov"); return a.length ? a[a.length - 1] : null; },',
  '  fbtn: function (txt) { var m = this.md(); if (!m) return null; var b = m.querySelectorAll(".md-f button"); for (var i = 0; i < b.length; i++) if (b[i].textContent.indexOf(txt) >= 0) return b[i]; return null; },',
  '  ok: function () { var m = this.md(); if (!m) return false; var b = m.querySelector(".md-f .qb.p"); if (!b) return false; b.click(); return true; },',
  '  exact: function (sel, txt) { var a = this.qa(sel); for (var i = 0; i < a.length; i++) if (a[i].textContent.trim() === txt) return a[i]; return null; },',
  '  tab: function (name) { var t = this.exact("#p-erp .pqe-tabs .pqe-tab", name); if (!t) return false; t.click(); return true; },',
  '  tile: function (txt) { var a = this.qa("#p-erp .tile"); for (var i = 0; i < a.length; i++) if (a[i].textContent.indexOf(txt) >= 0) return a[i]; return null; }',
  '}; true'
].join('\n');

function isolate() {
  const dir = path.join(os.tmpdir(), 'pq-verify-restaurant-data');
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {}
  fs.mkdirSync(dir, { recursive: true });
  app.setPath('userData', dir);
  try { fs.rmSync(OUT, { recursive: true, force: true }); } catch (_) {}
  fs.mkdirSync(OUT, { recursive: true });
}

function pdfPages(buf) { return (Buffer.from(buf).toString('latin1').match(/\/Type\s*\/Page(?![s\w])/g) || []).length; }
// مقاس الصفحة بالنقاط (عرض وارتفاع) من أول /MediaBox سليم في الملف (قد يقع في وسطه، لا في أوله)
function pdfSizePt(buf) {
  const re = /\/MediaBox\s*\[\s*(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s*\]/g;
  const s = Buffer.from(buf).toString('latin1');
  let m;
  while ((m = re.exec(s))) { const w = Number(m[3]) - Number(m[1]), h = Number(m[4]) - Number(m[2]); if (Number.isFinite(w) && Number.isFinite(h) && w > 30 && w < 3000 && h > 30 && h < 3000) return { w: Math.round(w * 100) / 100, h: Math.round(h * 100) / 100 }; }
  return { w: 0, h: 0 };
}
const A4 = (sz) => (Math.abs(sz.w - 595.28) < 0.6 && Math.abs(sz.h - 841.92) < 0.6) || (Math.abs(sz.w - 841.92) < 0.6 && Math.abs(sz.h - 595.28) < 0.6); // طولي أو عرضي

// يعرض مستند HTML في نافذة خفية بعرض محدد بالمليمتر ويخرجه PDF فعلياً (ولقطة للمراجعة)
async function toPdf(html, widthMm, name) {
  const PX = Math.round(widthMm * 96 / 25.4);
  const tmp = path.join(app.getPath('userData'), 'pq-vr-' + Date.now() + '.html');
  fs.writeFileSync(tmp, html, 'utf8');
  const w = new BrowserWindow({ show: false, width: PX, height: 900, useContentSize: true, webPreferences: { sandbox: false, backgroundThrottling: false } });
  try {
    await T(w.webContents.loadFile(tmp), 30000, 'pdf-window load');
    await Promise.race([w.webContents.executeJavaScript('document.fonts && document.fonts.ready ? document.fonts.ready.then(function(){return 1}) : 1', true).catch(() => 1), sleep(2500)]);
    w.webContents.debugger.attach('1.3');
    await w.webContents.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width: PX, height: 900, deviceScaleFactor: 2, mobile: false });
    await sleep(400);
    const h = await w.webContents.executeJavaScript('Math.max(document.documentElement.scrollHeight, document.body.scrollHeight)', true);
    const shot = await w.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, name + '.png'), shot.toPNG());
    // مقاس الصفحة من قاعدة @page في المستند نفسه: (80 مم للإيصال، وA4 من قاعدة التقرير نفسه كما يفعل مصدِّر البرنامج).
    // مقاس ممرَّر رقمياً إلى printToPDF في هذه النسخة من Electron يخرج بصفحة أكبر 25400 مرة، و«auto» في CSS لا يعمل
    // في الطباعة إلى PDF — فيُكتب ارتفاع المحتوى صريحاً في قاعدة @page أخيرة (للإيصال وحده)
    if (widthMm !== 210) await w.webContents.executeJavaScript('(function(){ var st = document.createElement("style"); st.textContent = "@page{size:' + widthMm + 'mm ' + (Math.ceil(h * 25.4 / 96 * 10) / 10) + 'mm;margin:0}"; document.head.appendChild(st); return true; })()', true);
    const pdf = await w.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true, margins: { top: 0, bottom: 0, left: 0, right: 0 } });
    fs.writeFileSync(path.join(OUT, name + '.pdf'), pdf);
    return { pages: pdfPages(pdf), size: pdfSizePt(pdf), bytes: pdf.length, heightPx: h };
  } finally { try { w.webContents.debugger.detach(); } catch (_) {} try { w.destroy(); } catch (_) {} try { fs.unlinkSync(tmp); } catch (_) {} }
}

async function run() {
  log('STEP البدء');
  process.env.PQ_PRINT_DRY = '1'; process.env.PQ_ERP_RAW_DRY = '1';
  try { require('../src/main/bootstore').registerIpc(); } catch (e) { log('bootstore: ' + e.message); }
  try { require('../src/main/docblobs').registerIpc(); } catch (e) { log('docblobs: ' + e.message); }
  try { require('../src/main/erp').register(); log('STEP erp'); } catch (e) { log('erp: ' + e.message); }
  const db = require('../src/main/db');
  const companies = require('../src/main/companies');
  const cid = String(companies.active().id);
  const d = () => require('../src/main/erp/db').get(cid).db;
  const near = (a, b) => Math.abs(Number(a) - Number(b)) < 0.011;
  const qty = (pid) => d().prepare('SELECT COALESCE(SUM(qty),0) AS q FROM stock_moves WHERE product_id = ?').get(pid).q;

  // ---------- 1) التهيئة بالجسر الحقيقي من نافذة خفية ----------
  const prep = new BrowserWindow({ width: 900, height: 700, show: false, webPreferences: { preload: path.join(__dirname, '..', 'src', 'main', 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false, spellcheck: false } });
  await prep.webContents.loadURL('data:text/html;charset=utf-8,<html><body>prep</body></html>');
  await sleep(300);
  const pjs = (c) => prep.webContents.executeJavaScript(c, true);
  const call = async (m, a) => JSON.parse(await pjs(`window.proquote.erp.call(${JSON.stringify(m)}, ${JSON.stringify(a || {})}).then(function (r) { return JSON.stringify(r); })`));
  let r = JSON.parse(await pjs('window.proquote.erp.open({}).then(function (r) { return JSON.stringify(r); })'));
  db.setItem('pq5_s', JSON.stringify({ companyName: 'مطعم التحقق للأغذية', taxNumber: '300-111-222', phone: '01000000000', address: '15 شارع النيل — القاهرة' }));
  const must = async (m, a, what) => { const x = await call(m, a); if (!x.ok) throw new Error(what + ': ' + JSON.stringify(x.error)); return x.data; };
  R('الجلسة تُفتح لمالك بلا مستخدمين (شركة بلا شاشة دخول)', r.ok && r.data && r.data.role === 'owner');
  await must('professions.enable', { id: 'restaurant' }, 'تمكين القسم');
  await must('settings.save', { tax: { pricesIncludeTax: true, defaultRate: 14, authority: 'eg', vatNumber: '300-111-222' } }, 'الإعدادات الضريبية');
  const BR = (await must('branches.save', { code: 'R1', name: 'مطعم التحقق', business_type: 'restaurant' }, 'الفرع')).id;
  const ST_G = (await must('stations.save', { name: 'المشوي' }, 'قسم مطبخ')).id, ST_B = (await must('stations.save', { name: 'مشروبات البار' }, 'قسم مطبخ 2')).id;
  const CAT_S = (await must('catalog.categorySave', { name: 'ساندويتشات', business_type: 'restaurant', station_id: ST_G }, 'تصنيف')).id;
  const CAT_D = (await must('catalog.categorySave', { name: 'مشروبات', business_type: 'restaurant', station_id: ST_B }, 'تصنيف 2')).id;
  const mk = async (o) => (await must('catalog.save', Object.assign({ business_type: 'restaurant' }, o), 'صنف ' + o.name)).id;
  const MEAT = await mk({ name: 'لحم بقري مفروم', sku: 'VR-MEAT', unit: 'كجم', price: 0, kind: 'ingredient', min_stock: 2, category_id: CAT_S, units: [{ name: 'جرام', factor: 0.001 }, { name: 'كيس', factor: 25 }] });
  const BREAD = await mk({ name: 'خبز برجر', sku: 'VR-BREAD', unit: 'قطعة', price: 0, kind: 'ingredient', category_id: CAT_S });
  const CHEESE = await mk({ name: 'جبنة شيدر', sku: 'VR-CHZ', unit: 'كجم', price: 0, kind: 'ingredient', category_id: CAT_S, units: [{ name: 'جرام', factor: 0.001 }] });
  const BURG = await mk({ name: 'برجر لحم', sku: 'VR-BURG', unit: 'قطعة', price: 100, category_id: CAT_S });
  const COLA = await mk({ name: 'كولا', sku: 'VR-COLA', unit: 'قطعة', price: 25, cost: 8, track_stock: true, category_id: CAT_D });
  const FRIES = await mk({ name: 'بطاطس مقلية', sku: 'VR-FRIES', unit: 'قطعة', price: 40, cost: 10, track_stock: true, category_id: CAT_S });
  const COMBO = await mk({ name: 'وجبة برجر', sku: 'VR-COMBO', unit: 'قطعة', price: 160, category_id: CAT_S });
  const op = await must('stock.opening', { branch_id: BR, items: [{ product_id: MEAT, qty: 10, cost: 300 }, { product_id: BREAD, qty: 200, cost: 2 }, { product_id: CHEESE, qty: 2, cost: 300 }, { product_id: COLA, qty: 50, cost: 8 }, { product_id: FRIES, qty: 20, cost: 10 }], note: 'رصيد افتتاحي' }, 'الرصيد الافتتاحي');
  const sz = await must('recipes.sizesSave', { product_id: BURG, sizes: [{ name: 'عادي', price: 100 }, { name: 'كبير', price: 150 }] }, 'الأحجام');
  const SZ_L = sz.menu.sizes[1].id;
  const ad = await must('recipes.addonsSave', { product_id: BURG, addons: [{ name: 'جبنة إضافية', price: 15 }] }, 'الإضافات');
  const AD = ad.menu.addons[0].id;
  const rc = await must('recipes.save', { product_id: BURG, lines: [{ ingredient_id: MEAT, qty: 200, unit: 'جرام' }, { ingredient_id: BREAD, qty: 2 }] }, 'الوصفة الأساسية');
  const rcL = await must('recipes.save', { product_id: BURG, size_id: SZ_L, lines: [{ ingredient_id: MEAT, qty: 300, unit: 'جرام' }, { ingredient_id: BREAD, qty: 3 }] }, 'وصفة الحجم');
  await must('recipes.save', { product_id: BURG, addon_id: AD, lines: [{ ingredient_id: CHEESE, qty: 30, unit: 'جرام' }] }, 'وصفة الإضافة');
  await must('recipes.comboSave', { product_id: COMBO, groups: [{ name: 'الساندويتش', pick_min: 1, pick_max: 1, items: [{ product_id: BURG, size_id: sz.menu.sizes[0].id, qty: 1 }] }, { name: 'اختر معه', pick_min: 1, pick_max: 1, items: [{ product_id: FRIES, qty: 1 }, { product_id: COLA, qty: 1 }] }] }, 'الوجبة');
  const AREA = (await must('restaurant.areaSave', { branch_id: BR, name: 'الصالة' }, 'المنطقة')).id;
  for (const [n, s] of [['1', 4], ['2', 2], ['3', 6]]) await must('restaurant.tableSave', { branch_id: BR, area_id: AREA, name: n, seats: s }, 'طاولة ' + n);
  R('التهيئة بالجسر الحقيقي: قسم وفرع وطاولات وأقسام مطبخ وأصناف بوحدات ووصفات وأحجام وإضافات ووجبة ورصيد افتتاحي', op.moves === 5 && rc.cost === 64 && rcL.cost === 96 && near(qty(MEAT), 10) && near(qty(BREAD), 200), 'تكلفة عادي ' + rc.cost + ' وكبير ' + rcL.cost + ' · ' + op.moves + ' حركات افتتاحية');
  try { prep.destroy(); } catch (_) {}

  // ---------- 2) صفحة البرنامج الفعلية ----------
  const win = new BrowserWindow({ width: 1366, height: 820, show: true, webPreferences: { preload: path.join(__dirname, '..', 'src', 'main', 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false, spellcheck: false } });
  const wc = win.webContents;
  let finishing = false;
  win.on('close', (e) => { if (!finishing) e.preventDefault(); }); // إغلاقها بالزر أثناء الفحص يقطع المسار: يُهمل
  const errors = [];
  wc.on('console-message', (_e, level, message) => { if (level >= 2 && !/Deprecation|Electron Security Warning|favicon|Autofill|ERR_FILE_NOT_FOUND|No handler registered|remote method/.test(message)) errors.push(String(message).slice(0, 300)); });
  const js = (c) => wc.executeJavaScript(c, true);
  const shot = async (name) => { await sleep(450); try { fs.writeFileSync(path.join(OUT, name + '.png'), (await wc.capturePage()).toPNG()); } catch (_) {} };
  const waitFor = async (expr, ms) => { const t0 = Date.now(); while (Date.now() - t0 < (ms || 8000)) { try { if (await js(expr)) return true; } catch (_) {} await sleep(120); } return false; };
  const click = (expr) => js('(function(){ var e = ' + expr + '; if (!e) return false; e.click(); return true; })()');
  const set = (expr, v) => js('(function(){ return __pt.set(' + expr + ', ' + JSON.stringify(String(v)) + '); })()');
  const modal = () => waitFor('!!__pt.md()', 6000);
  wc.on('did-fail-load', (_e, code, desc, url, isMain) => { if (isMain) log('did-fail-load ' + code + ' ' + desc + ' ' + String(url).slice(-60)); });
  wc.on('render-process-gone', (_e, d) => log('render-process-gone ' + JSON.stringify(d)));
  await T(wc.loadFile(path.join(__dirname, '..', 'src', 'renderer', 'index.html')), 30000, 'loadFile');
  await sleep(4000); await js(HELPERS);
  await js('go("erp"); true');
  await T(waitFor('!!(window.PQERP && window.PQERP.S && window.PQERP.S.ready)', 20000), 25000, 'erp ready');
  await js('PQERP.setProf("restaurant"); true'); await sleep(900);
  await js('PQERP.setBranch(' + JSON.stringify(BR) + '); true'); await sleep(500);
  const tabs = JSON.parse(await js('JSON.stringify(__pt.qa("#p-erp .pqe-tabs .pqe-tab").map(function (e) { return e.textContent.trim(); }))'));
  R('الصفحة الفعلية: قسم المطعم بتبويبات أدواته وفرعه', tabs.length === 14 && tabs.indexOf('الطاولات والطلبات') >= 0 && tabs.indexOf('شاشة المطبخ') >= 0 && (await js('PQERP.S.branchId')) === BR, tabs.join('، '));

  // ---------- طلب صالة ----------
  await js('__pt.tab("الكاشير"); true'); await T(waitFor('__pt.qa("#p-erp .tile").length >= 4', 10000), 12000, 'tiles');
  await click('__pt.exact("#p-erp .omodes button", "صالة")'); await T(modal(), 8000, 'table map');
  await T(waitFor('__pt.qa("#p-erp .ov .tmap .tm").length === 3', 10000), 12000, 'map tables');
  await click('(function () { var a = __pt.qa("#p-erp .ov .tmap .tm"); for (var i = 0; i < a.length; i++) if (a[i].querySelector("b").textContent.trim() === "2") return a[i]; })()');
  await T(waitFor('!!__pt.q("#p-erp .ord") && !__pt.md()', 10000), 12000, 'order panel');
  // برجر كبير + جبنة إضافية + ملاحظة
  await click('__pt.tile("برجر لحم")'); await T(modal(), 8000, 'modifier');
  await click('__pt.exact("#p-erp .ov .gap .qb", "كبير · 150.00")');
  await click('__pt.exact("#p-erp .ov .gap .qb", "جبنة إضافية +15.00")');
  await set('__pt.md().querySelector("input[placeholder]")', 'بدون بصل — زيادة صلصة');
  await shot('01-modifier');
  await click('__pt.fbtn("إضافة للسلة")'); await sleep(400);
  // وجبة مجمعة: ساندويتش عادي + بطاطس
  await click('__pt.tile("وجبة برجر")'); await T(modal(), 8000, 'combo modifier');
  const comboBtnDisabled = await js('__pt.fbtn("إضافة للسلة").disabled');
  await click('__pt.exact("#p-erp .ov .gap .qb", "برجر لحم · عادي")');
  await click('__pt.exact("#p-erp .ov .gap .qb", "بطاطس مقلية")');
  await shot('02-combo');
  await click('__pt.fbtn("إضافة للسلة")'); await sleep(400);
  await click('__pt.tile("كولا")'); await sleep(500);
  const cart = JSON.parse(await js('JSON.stringify({ n: __pt.qa("#p-erp table.ct tbody tr").length, total: (document.querySelector("#p-erp .tot .big") || { textContent: "" }).textContent, mods: Array.prototype.map.call(__pt.qa("#p-erp .cart-mod"), function (e) { return e.textContent.trim(); }) })'));
  R('الطلب: الحجم إلزامي، والإضافة والملاحظة والوجبة بمكوناتها تُختار عند لمس الصنف', comboBtnDisabled === true && cart.n === 3 && /350\.00/.test(cart.total) && cart.mods.length === 2 && /كبير/.test(cart.mods[0]) && /جبنة إضافية/.test(cart.mods[0]) && /بدون بصل/.test(cart.mods[0]) && /برجر لحم/.test(cart.mods[1]) && /بطاطس/.test(cart.mods[1]), JSON.stringify(cart));
  await shot('03-pos-cart');
  const stock0 = { meat: qty(MEAT), bread: qty(BREAD), cheese: qty(CHEESE), cola: qty(COLA), fries: qty(FRIES) };
  await click('__pt.q("#p-erp .keys .qb.y.wide")');
  await T(waitFor('__pt.qa("#p-erp table.ct tbody tr").length === 0 && !!__pt.q("#p-erp .ord")', 10000), 12000, 'send');
  const ord = d().prepare('SELECT id, number, status FROM orders ORDER BY opened_at DESC LIMIT 1').get();
  const stockSent = { meat: qty(MEAT), bread: qty(BREAD), cheese: qty(CHEESE), cola: qty(COLA), fries: qty(FRIES) };
  R('الإرسال للمطبخ: الطلب «أُرسل» بثلاثة بنود — والمخزون لا يُخصم قبل الدفع', ord.status === 'sent' && Object.keys(stock0).every(k => near(stock0[k], stockSent[k])), ord.number + ' ' + ord.status);
  await shot('04-pos-sent');

  // ---------- شاشة المطبخ المنفصلة ----------
  await js('__pt.tab("شاشة المطبخ"); true');
  const CARD = '(function () { return Array.prototype.filter.call(__pt.qa("#p-erp .kds-card"), function (c) { return (c.querySelector(".kds-num") || { textContent: "" }).textContent.trim() === ' + JSON.stringify(ord.number) + '; })[0]; })()';
  await T(waitFor('!!' + CARD, 12000), 14000, 'order on kds tab');
  const cardTxt = await js(CARD + '.textContent');
  await shot('05-kds-tab');
  await click('__pt.exact("#p-erp .kds-tools button", "فتح في نافذة منفصلة")');
  let kw = null;
  for (let i = 0; i < 80 && !kw; i++) { kw = BrowserWindow.getAllWindows().find(w => w !== win && w !== prep && !w.isDestroyed() && /kds\.html/.test(w.webContents.getURL())) || null; if (!kw) await sleep(250); }
  const kj = (c) => kw ? kw.webContents.executeJavaScript(c, true) : Promise.resolve(false);
  const KNUM = '(function () { var a = document.querySelectorAll("#p-erp .kds-num"); for (var i = 0; i < a.length; i++) if (a[i].textContent.trim() === ' + JSON.stringify(ord.number) + ') return a[i].closest(".kds-card"); return null; })()';
  await T(kj('!!(window.pqKds && document.querySelectorAll("#p-erp .kds-col").length === 3)'), 20000, 'kds page');
  await T(kj('!!' + KNUM), 12000, 'order pushed to kds window');
  const kTxt = await kj(KNUM + '.textContent');
  try { kw.moveTop(); await sleep(400); fs.writeFileSync(path.join(OUT, '06-kds-window.png'), (await kw.webContents.capturePage()).toPNG()); } catch (_) {}
  // بدء التحضير ثم «جاهز» من النافذة المنفصلة
  const a1 = await kj('window.pqKds.act("start", { order_id: ' + JSON.stringify(ord.id) + ' })');
  await T(kj('!!' + KNUM + ' && ' + KNUM + '.closest(".kds-col").querySelector(".kds-ch").textContent.indexOf("قيد التحضير") >= 0'), 12000, 'kds preparing');
  const a2 = await kj('window.pqKds.act("ready", { order_id: ' + JSON.stringify(ord.id) + ' })');
  await T(kj('!!' + KNUM + ' && ' + KNUM + '.closest(".kds-col").querySelector(".kds-ch").textContent.indexOf("جاهز") >= 0'), 12000, 'kds ready');
  try { kw.moveTop(); await sleep(400); fs.writeFileSync(path.join(OUT, '07-kds-window-ready.png'), (await kw.webContents.capturePage()).toPNG()); win.moveTop(); } catch (_) {}
  R('شاشة المطبخ المنفصلة: تستقبل الطلب ببنوده وحجمه وإضافته وملاحظته ومكونات وجبته وقسم كل بند، وتبدأ تحضيره ثم تعلن جاهزيته', !!kw && a1 && a1.ok && a2 && a2.ok && d().prepare('SELECT status FROM orders WHERE id = ?').get(ord.id).status === 'ready' && /برجر لحم/.test(kTxt) && /كبير/.test(kTxt) && /جبنة إضافية/.test(kTxt) && /بدون بصل/.test(kTxt) && /كولا/.test(kTxt) && /وجبة/.test(kTxt) && /بطاطس/.test(kTxt) && /مشروبات البار/.test(kTxt), String(kTxt).replace(/\s+/g, ' ').slice(0, 160));
  // أمر الإغلاق لا يُنتظر رده: النافذة تُغلق بالرسالة نفسها فقد لا ترد قبل أن تزول (فيبقى الوعد معلقاً)
  kj('window.pqKds.close(); true').catch(() => {});
  for (let i = 0; i < 40 && kw && !kw.isDestroyed(); i++) await sleep(250);
  R('نافذة المطبخ تُغلق بأمرها بنفسها (بلا وصول للقاعدة وبلا أثر على نافذة البرنامج)', !!kw && kw.isDestroyed() && !win.isDestroyed());
  try { if (kw && !kw.isDestroyed()) kw.destroy(); } catch (_) {}

  // ---------- الدفع المجزأ ----------
  await js('__pt.tab("الكاشير"); true');
  await js('document.dispatchEvent(new KeyboardEvent("keydown", { key: "F6", code: "F6", keyCode: 117, bubbles: true, cancelable: true })); true');
  await T(modal(), 8000, 'open orders');
  await T(waitFor('__pt.qa("#p-erp .ov tbody tr").length === 1', 10000), 12000, 'open orders list');
  await click('__pt.q("#p-erp .ov tbody .qb.xs.p")');
  await T(waitFor('!!__pt.q("#p-erp .ord") && !__pt.md()', 10000), 12000, 'order restored');
  await click('__pt.q("#p-erp .ord-f .qb.p")'); await T(modal(), 8000, 'pay modal');
  await click('__pt.exact("#p-erp .ov .paym button", "مجزأ")');
  await T(waitFor('__pt.qa("#p-erp .ov .payrow input.qi").length === 2', 5000), 7000, 'split rows');
  // عنوان النافذة للدفع بعدة طرق («المتبقي من الطلب» لا «قسط من» الخاصة بتقسيم الفاتورة على أشخاص) وطرقاها قابلة للتعديل
  const payHead = await js('(__pt.q("#p-erp .ov .done .muted") || { textContent: "" }).textContent.trim()');
  R('نافذة الدفع بعدة طرق بعنوان «المتبقي من الطلب» وبصفَّي طرق (نقد وبطاقة) قابلتين للتعديل', payHead === 'المتبقي من الطلب' && (await js('__pt.qa("#p-erp .ov .payrow select.qi").every(function (s) { return !s.disabled; })')) === true, payHead);
  await set('__pt.qa("#p-erp .ov .payrow input.qi")[0]', '200');
  await set('__pt.qa("#p-erp .ov .payrow input.qi")[1]', '150');
  await shot('08-pay-split');
  await js('__pt.ok(); true');
  await T(waitFor('!!document.querySelector("#p-erp .done") && !__pt.md()', 14000), 16000, 'paid');
  const sale = d().prepare('SELECT id, total, tax, status, order_id FROM sales WHERE order_id = ? ORDER BY at DESC LIMIT 1').get(ord.id);
  const pays = d().prepare('SELECT method, amount FROM sale_payments WHERE sale_id = ? ORDER BY rowid').all(sale.id);
  const stock1 = { meat: qty(MEAT), bread: qty(BREAD), cheese: qty(CHEESE), cola: qty(COLA), fries: qty(FRIES) };
  // كبير: 0.3 كجم لحم + 3 خبز + 30 جرام جبنة؛ الوجبة: عادي 0.2 كجم + 2 خبز + بطاطس؛ كولا
  R('الدفع المجزأ نقدي + بطاقة: 350 شاملة الضريبة (42.98)، وتُخصم مكونات الوصفات مرة واحدة فقط (لا ازدواج مع الوجبة) ويغلق الطلب', sale.total === 350 && near(sale.tax, 42.98) && d().prepare('SELECT status FROM orders WHERE id = ?').get(ord.id).status === 'paid' && pays.length === 2 && pays[0].method === 'cash' && pays[0].amount === 200 && pays[1].method === 'card' && pays[1].amount === 150 && near(stock1.meat, stock0.meat - 0.5) && near(stock1.bread, stock0.bread - 5) && near(stock1.cheese, stock0.cheese - 0.03) && near(stock1.cola, stock0.cola - 1) && near(stock1.fries, stock0.fries - 1), JSON.stringify({ sale, pays, stock1 }));
  const map = JSON.parse(await js('PQERP.call("restaurant.map", { branch_id: ' + JSON.stringify(BR) + ' }).then(function (r) { return JSON.stringify(r.areas.reduce(function (s, a) { return s.concat(a.tables); }, []).filter(function (t) { return t.name === "2"; })[0].status); })'));
  R('الطاولة تحرر بعد الدفع', map === 'free', map);

  // ---------- الإيصال بفاتورة ضريبية مبسطة → PDF فعلي ----------
  const rec = JSON.parse(await js('PQERP.receiptHtml(' + JSON.stringify(sale.id) + ').then(function (r) { return JSON.stringify(r); })'));
  const ei = JSON.parse(await js('PQERP.call("einvoice.get", { sale_id: ' + JSON.stringify(sale.id) + ' }).then(function (r) { return JSON.stringify(r); }, function (e) { return JSON.stringify({ err: e.code || e.message }); })'));
  const fields = ei && ei.qr ? require('../src/main/erp/services/einvoice').decodeQr(ei.qr) : [];
  const F = {}; for (const [t, v] of fields) F[t] = v;
  R('الفاتورة الضريبية الإلكترونية المصرية: تُصدر لكل بيع برقم UUID وتسلسل، ورمز QR بخمسة حقول مطابقة (البائع · الرقم الضريبي · التوقيت · الإجمالي · الضريبة)', !!ei.uuid && ei.icv === 1 && ei.authority === 'eg' && fields.length === 5 && F[1] === 'مطعم التحقق للأغذية' && F[2] === '300-111-222' && /^\d{4}-\d{2}-\d{2}T/.test(F[3] || '') && near(F[4], 350) && near(F[5], 42.98) && ei.status === 'issued', JSON.stringify(F));
  const pdf = await toPdf(rec.html, 80, '09-receipt');
  R('الإيصال يُخرج إلى PDF فعلي بعرض 80 مم وصفحة واحدة: عنوان الفاتورة الضريبية ورقمها المعرفي ورمز QR وبنود المنيو', rec.width === 80 && /فاتورة ضريبية مبسطة/.test(rec.html) && /UUID: /.test(rec.html) && (rec.html.match(/<img[^>]+src="data:image\/(png|gif|jpeg);base64,/g) || []).length === 1 && /كبير/.test(rec.html) && /جبنة إضافية/.test(rec.html) && /بدون بصل/.test(rec.html) && /وجبة برجر/.test(rec.html) && pdf.pages === 1 && Math.abs(pdf.size.w - 226.77) < 0.6 && pdf.bytes > 4000, JSON.stringify(pdf));

  // ---------- تقرير A4 → PDF فعلي ----------
  await js('window.__printed = null; var o = PQERP.print; PQERP.print = function (k, h) { window.__printed = { k: k, h: h }; return o.apply(this, arguments); }; true');
  await js('__pt.tab("التقارير"); true');
  await T(waitFor('__pt.qa("#p-erp .pqe-card .pqe-tab").length >= 15', 10000), 12000, 'reports');
  await click('__pt.exact("#p-erp .pqe-card .pqe-tab", "الاستهلاك والفرق")'); await sleep(1200);
  await click('__pt.exact("#p-erp .pqe-bar button.qb", "طباعة")'); await sleep(600);
  const printed = JSON.parse(await js('JSON.stringify(window.__printed || {})'));
  const rows0 = JSON.parse(await js('JSON.stringify(__pt.qa("#p-erp table.qt tbody tr:first-child td").map(function (e) { return e.textContent.trim(); }))'));
  const pdfA4 = printed.h ? await toPdf(printed.h, 210, '10-report-a4') : { pages: 0, bytes: 0 };
  R('تقرير «الاستهلاك والفرق» يُطبع A4 ببياناته (الفرق = 0 لِما خُصم بوصفاته) إلى PDF فعلي', printed.k === 'report' && rows0.length >= 8 && rows0.every(c => !c || printed.h.indexOf(c) >= 0) && /<td class="n">0(\.0+)?<\/td>/.test(printed.h) && pdfA4.pages === 1 && A4(pdfA4.size) && pdfA4.bytes > 5000, JSON.stringify({ pdfA4, row0: rows0.slice(0, 6) }));
  await shot('11-reports');

  R('لا أخطاء في كونسول الصفحة طوال المسار', errors.length === 0, errors.slice(0, 4).join(' | ').slice(0, 600));
  const passed = out.filter((l) => l.startsWith('✅')).length;
  log('===== VERIFY RESTAURANT: ' + passed + ' PASS / ' + (out.filter((l) => l.startsWith('✗')).length) + ' FAIL =====');
  finishing = true;
  try { win.destroy(); } catch (_) {}
  app.exit(passed === out.filter((l) => /^(✅|✗)/.test(l)).length ? 0 : 1);
}

// يُقاد بشرط: تحت Electron لا يساوي require.main الوحدة (تُحمَّل السكربت عبر غلاف ESM)
isolate();
app.whenReady().then(run).catch((e) => { R('الفحص نفسه رمى خطأ', false, String(e && e.stack || e).slice(0, 900)); app.exit(1); });
process.on('unhandledRejection', (e) => { R('وعد بلا معالج', false, String(e && e.stack || e).slice(0, 500)); app.exit(1); });

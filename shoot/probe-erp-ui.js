// ============================================================
// ProQuote — فاحص واجهة نظام ERP (الجزء الثاني من --probe-erp)
// يفتح الواجهة الحقيقية بملفها الفعلي على مجلد البيانات المعزول نفسه الذي
// جرى عليه فحص الخلفية، ويقود القسم بالنقر والكتابة كما يفعل المستخدم:
// التحميل عند أول فتح فقط، كل شاشة، الأصناف بحقولها الديناميكية، المشتريات
// والمخزون، الكاشير (نقر وماسح ووحدات وتعليق واسترجاع ومرتجع واختصارات
// لوحة المفاتيح)، الوردية، الطباعة الجافة، دخول بكاشير بصلاحياته وقراءة
// فقط والخروج، وعزل القسم عند تعطل تحميله.
// ============================================================
'use strict';

const path = require('path');
const fs = require('fs');

const TABS_ALL = ['لوحة المدير', 'الكاشير', 'الأصناف', 'المخزون', 'المشتريات', 'الورديات', 'العملاء', 'المصروفات', 'التقارير', 'الفروع والمستخدمون', 'إعدادات ERP'];
const CAS_TABS = ['الكاشير', 'الأصناف', 'المخزون', 'الورديات', 'العملاء', 'الفروع والمستخدمون'];
const RO_TABS = ['الأصناف', 'المخزون', 'الورديات', 'العملاء', 'الفروع والمستخدمون'];
// ما يجب أن يظهر في كل شاشة: المحدد وأقل عدد له
const NEED = { 'لوحة المدير': ['.pqe-kpi', 8], 'الكاشير': ['.tile', 1], 'الأصناف': ['table.qt tbody tr', 1], 'المخزون': ['.pqe-kpi', 4], 'المشتريات': ['table.qt tbody tr', 1],
  'الورديات': ['.pqe-card', 1], 'العملاء': ['table.qt tbody tr', 1], 'المصروفات': ['.pqe-kpi', 2], 'التقارير': ['.pqe-card .pqe-tab', 10],
  'الفروع والمستخدمون': ['table.qt tbody tr', 1], 'إعدادات ERP': ['.pqe-card', 5] };

const HELPERS_SRC = [
  'window.__pt = {',
  '  q: function (s) { return document.querySelector(s); },',
  '  qa: function (s) { return Array.prototype.slice.call(document.querySelectorAll(s)); },',
  '  set: function (el, v) { if (!el) return false; el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); return true; },',
  '  enter: function (el) { el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, bubbles: true })); el.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", code: "Enter", keyCode: 13, bubbles: true })); },',
  '  md: function () { var a = this.qa("#p-erp .ov"); return a.length ? a[a.length - 1] : null; },',
  '  fld: function (txt) { var m = this.md(); if (!m) return null; var l = this.qa("#p-erp .ov label.qk"); for (var i = l.length - 1; i >= 0; i--) { if (!m.contains(l[i])) continue; if (l[i].textContent.indexOf(txt) >= 0) return l[i].parentElement.querySelector("input,select,textarea"); } return null; },',
  '  chk: function (txt) { var l = this.qa("#p-erp label.qck"); for (var i = 0; i < l.length; i++) if (l[i].textContent.indexOf(txt) >= 0) return l[i].querySelector("input"); return null; },',
  '  btn: function (txt) { var b = this.qa("#p-erp button"); for (var i = 0; i < b.length; i++) { if (b[i].closest(".ov")) continue; if (b[i].textContent.indexOf(txt) >= 0) return b[i]; } return null; },',
  '  fbtn: function (txt) { var m = this.md(); if (!m) return null; var b = m.querySelectorAll(".md-f button"); for (var i = 0; i < b.length; i++) if (b[i].textContent.indexOf(txt) >= 0) return b[i]; return null; },',
  '  ok: function () { var m = this.md(); if (!m) return false; var b = m.querySelector(".md-f .qb.p"); if (!b) return false; b.click(); return true; },',
  '  close: function () { var m = this.md(); if (!m) return false; var b = m.querySelector(".md-x"); if (!b) return false; b.click(); return true; },',
  '  exact: function (sel, txt) { var a = this.qa(sel); for (var i = 0; i < a.length; i++) if (a[i].textContent.trim() === txt) return a[i]; return null; },',
  '  tab: function (name) { var t = this.exact("#p-erp .pqe-tabs .pqe-tab", name); if (!t) return false; t.click(); return true; },',
  '  tabs: function () { return this.qa("#p-erp .pqe-tabs .pqe-tab").map(function (e) { return e.textContent.trim(); }); },',
  '  rowBtn: function (txt, where) { var rs = this.qa("#p-erp table.qt tbody tr"); for (var i = 0; i < rs.length; i++) { if (rs[i].closest(".ov")) continue; if (where && rs[i].textContent.indexOf(where) < 0) continue; var b = rs[i].querySelectorAll("button"); for (var j = 0; j < b.length; j++) if (b[j].textContent.trim() === txt) return b[j]; } return null; },',
  '  tile: function (txt) { var a = this.qa("#p-erp .tile"); for (var i = 0; i < a.length; i++) if (a[i].textContent.indexOf(txt) >= 0) return a[i]; return null; }',
  '}; true'
].join('\n');

module.exports = { run };

async function run(ctx) {
  const { R, T, sleep, db } = ctx;
  const J = JSON.stringify;
  const { BrowserWindow } = require('electron');
  let MAIN; // معرِّف الفرع الرئيسي — تُوجَّه إليه اختبارات المخزون والكاشير والوردية
  if (!ctx.d) throw new Error('فاحص الواجهة يحتاج مقبض قاعدة ERP مفتوحاً (ctx.d)');

  const win = new BrowserWindow({ width: 1366, height: 820, show: true, webPreferences: { preload: path.join(__dirname, '..', 'src', 'main', 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false, spellcheck: false } });
  const wc = win.webContents;
  // النافذة معروضة ليُرسم كل شيء كما في التشغيل الفعلي؛ إغلاقها أثناء التجربة (زر X) يُفسد كل ما بعده، فيُهمل ويُسجَّل
  let closing = false, closeTries = 0;
  win.on('close', (e) => { if (!closing) { closeTries++; e.preventDefault(); } });
  const errors = [];
  let collect = false;
  wc.on('console-message', (_e, level, message) => {
    if (!collect || level < 2) return;
    if (/Deprecation|Electron Security Warning|favicon|Autofill|ERR_FILE_NOT_FOUND/.test(message)) return;
    errors.push(String(message).slice(0, 300));
  });
  wc.on('render-process-gone', (_e, d) => errors.push('render process gone: ' + J(d)));

  // بلا «إيماءة مستخدم»: رمي خطأ داخل الصفحة يعيد نصه الحقيقي لا رسالة عامة
  const js = (code) => wc.executeJavaScript(code);
  const waitFor = async (expr, ms) => { const t0 = Date.now(); while (Date.now() - t0 < (ms || 8000)) { try { if (await js(expr)) return true; } catch (_) {} await sleep(120); } return false; };
  const errDelta = async (fn) => { const n = errors.length; await fn(); return errors.slice(n); };
  const load = async () => { await wc.loadFile(path.join(__dirname, '..', 'src', 'renderer', 'index.html')); await sleep(3800); await js(HELPERS_SRC); };
  // تسجيل دخول بالرمز 1234 — ويعيد نص خطأ الشاشة إن رُفض
  const login = async (user) => { const err = await js('(async function(){ document.getElementById("loginU").value = ' + J(user) + '; document.getElementById("loginP").value = "1234"; await loginTry(); return (document.getElementById("loginErr") || {}).textContent || ""; })()'); await sleep(1300); return err; };
  const ready = () => waitFor('!!(window.PQERP && window.PQERP.S && window.PQERP.S.ready)', 20000);
  const modal = () => waitFor('!!__pt.md()', 6000);
  const noModal = () => waitFor('!__pt.md()', 7000);
  const count = (sel, n) => waitFor('__pt.qa(' + J('#p-erp ' + sel) + ').length >= ' + n, 9000);
  const has = (expr, ms) => waitFor('!!(' + expr + ')', ms || 7000);
  // ينقر تعبيراً؛ إن كان التعبير نقر بنفسه وأعاد صح/خطأ (مثل __pt.tab) يُمرَّر كما هو
  const click = (expr) => js('(function(){ var e = ' + expr + '; if (typeof e === "boolean") return e; if (!e) return false; e.click(); return true; })()');
  const set = (expr, v) => js('(function(){ return __pt.set(' + expr + ', ' + J(String(v)) + '); })()');
  const scan = async (sel, code) => { await set('__pt.q(' + J(sel) + ')', code); await js('__pt.enter(__pt.q(' + J(sel) + ')); true'); };
  const LINE_INPUTS = '#p-erp .ov table.qt tbody tr:first-child input.qi';
  const tabs = async () => JSON.parse(await js('JSON.stringify(__pt.tabs())'));
  const toastEr = () => js('(Array.prototype.slice.call(document.querySelectorAll("#p-erp .toast.er")).pop() || { textContent: "" }).textContent');
  // عند فشل شرط: تُرفق صورة القسم (رسالة الخطأ وتنبيهاته وآخر نافذة وآخر ما سُجل في الكونسول) لتشخيص السبب
  const diag = async () => { try { return await js('JSON.stringify({ err: (document.querySelector("#p-erp .err") || { textContent: "" }).textContent.slice(0, 400), toasts: __pt.qa("#p-erp .toast").map(function (t) { return t.textContent.slice(0, 140); }), md: (__pt.md() || { textContent: "" }).textContent.slice(0, 160) })'); } catch (_) { return ''; } };
  const A = async (cond, msg) => { if (!cond) throw new Error((msg || 'لم يتحقق الشرط') + ' ⟪' + await diag() + '⟫' + (errors.length ? ' | كونسول: ' + errors.slice(-3).join(' ‖ ').slice(0, 700) : '')); };
  const KEYS = { Escape: 27, F2: 113, F4: 115, F5: 116, F8: 119, F9: 120 };
  const key = (k, target) => js('(' + (target || 'window') + ').dispatchEvent(new KeyboardEvent("keydown", { key: ' + J(k) + ', code: ' + J(k) + ', keyCode: ' + (KEYS[k] || 0) + ', bubbles: true, cancelable: true })); true');
  // لقطات للمراجعة البصرية فقط (PQ_ERP_SHOTS=1): تُحفظ في مجلد مؤقت ولا تدخل في حكم الفحص
  const SHOTS = process.env.PQ_ERP_SHOTS === '1';
  const SHOT_DIR = path.join(require('os').tmpdir(), 'pq-erp-shots');
  const SHOT_ID = { 'لوحة المدير': 'dashboard', 'الكاشير': 'pos', 'الأصناف': 'catalog', 'المخزون': 'stock', 'المشتريات': 'purchasing', 'الورديات': 'shifts', 'العملاء': 'customers', 'المصروفات': 'expenses', 'التقارير': 'reports', 'الفروع والمستخدمون': 'org', 'إعدادات ERP': 'settings' };
  const shot = async (name) => { if (!SHOTS) return; await sleep(450); const img = await wc.capturePage(); fs.writeFileSync(path.join(SHOT_DIR, name + '.png'), img.toPNG()); };
  if (SHOTS) { try { fs.rmSync(SHOT_DIR, { recursive: true, force: true }); } catch (_) {} fs.mkdirSync(SHOT_DIR, { recursive: true }); }

  const q1 = (sql, ...a) => ctx.d.prepare(sql).get(...a);
  const E2 = (n) => Math.round(Number(n) * 100) / 100;
  const salesN = () => q1("SELECT COUNT(*) AS c FROM sales WHERE status = 'paid' AND type = 'sale'").c;
  const returnsN = () => q1("SELECT COUNT(*) AS c FROM sales WHERE status = 'paid' AND type = 'return'").c;
  const heldN = () => q1("SELECT COUNT(*) AS c FROM sales WHERE status = 'held'").c;
  const qty = (pid, bid) => q1('SELECT COALESCE(SUM(qty),0) AS q FROM stock_moves WHERE product_id = ? AND branch_id = ?', pid, bid).q;
  const P1 = () => q1('SELECT id FROM products WHERE barcode = ?', '6221001').id;
  const openShifts = () => q1("SELECT COUNT(*) AS c FROM shifts WHERE status = 'open'").c;
  const posBranch = () => js('window.PQERP.S.branchId');
  // يفرّغ سلة الكاشير إن كانت الشاشة مفتوحة (بقايا اختبار سابق لا تخلط مع التالي)
  const cleanCart = async () => { await js('(function () { var d = document.querySelector("#p-erp .done"); if (d) { var b = Array.prototype.filter.call(d.querySelectorAll(".keys button"), function (x) { return /فاتورة جديدة/.test(x.textContent); })[0]; if (b) b.click(); return; } var c = document.querySelector("#p-erp .keys .qb.d"); if (c && !c.disabled) c.click(); })()'); await sleep(200); };
  // يضبط الفرع الرئيسي من الشريط العلوي إن لم يكن مختاراً (اختيار الجلسة يُحفظ لكل صفحة على حدة)
  const useMain = async () => { if ((await js('window.PQERP.S.branchId')) !== MAIN) { await A(await set('__pt.q("#p-erp .pqe-top select.pqe-branch")', MAIN), 'no branch select'); await A((await js('window.PQERP.S.branchId')) === MAIN, 'branch not set'); } await cleanCart(); };
  // يفتح شاشة المخزون على تبويبها الفرعي المطلوب (الشاشة قد تكون مفتوحة على تبويب آخر من اختبار سابق)
  const openStock = async (sub) => { await click('__pt.tab("المخزون")'); await sleep(350); await A(await click('__pt.exact("#p-erp .pqe-sub button", ' + J(sub) + ')'), 'no stock sub ' + sub); await sleep(350); };
  const cartName = () => js('(document.querySelector("#p-erp .cart-nm") || { textContent: "" }).textContent.trim()');
  // أوامر تُرسل من صفحة المستخدم الحالي: كل واحدة تعيد رمز الخطأ أو ALLOWED إن نُفِّذت
  const deniedCodes = (list) => js('Promise.all(' + J(list) + '.map(function (x) { return PQERP.call(x[0], x[1]).then(function () { return "ALLOWED"; }, function (e) { return e.code; }); })).then(function (a) { return JSON.stringify(a); })');
  const callOk = (method, args, pick) => js('PQERP.call(' + J(method) + ', ' + J(args || {}) + ').then(function (r) { return ' + pick + '; }, function (e) { return "ERR " + e.code; })');
  // بيع نقدي ببلاطة «مياه» من صفحة الكاشير الحالية — ويعيد معرف الفاتورة
  const sellTile = async () => {
    await click('__pt.tile("مياه معدنية")'); await count('table.ct tbody tr', 1);
    await click('__pt.q("#p-erp .keys .qb.p")'); await A(await modal(), 'pay modal');
    await js('__pt.ok(); true');
    await A(await waitFor('!!document.querySelector("#p-erp .done")', 9000), 'no success panel');
    const id = q1("SELECT id FROM sales WHERE status = 'paid' ORDER BY at DESC LIMIT 1").id;
    await click('__pt.btn("فاتورة جديدة")');
    return id;
  };

  try {
    // ---------- التمهيد: طابعة القسم في الوضع الجاف، وبلا مستخدمين للبرنامج → القسم يفتح كمالك (شركة بلا شاشة دخول) ----------
    process.env.PQ_PRINT_DRY = '1';
    process.env.PQ_ERP_RAW_DRY = '1';
    ctx.d.prepare("INSERT INTO erp_settings(key,value) VALUES('printers',?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(J({ receipt: 'PQ-PROBE', label: 'PQ-PROBE', report: 'PQ-PROBE' }));
    // أي وردية تركها فحص الخلفية مفتوحة تُغلق هنا لتبدأ تجربة الواجهة من حالة نظيفة
    ctx.d.prepare("UPDATE shifts SET status = 'closed', closed_at = ? WHERE status = 'open'").run(Date.now());
    db.removeKeys(['pq5_usr']);
    await load();
    // لقطة مفاتيح البرنامج بعد إقلاع الصفحة وقبل أول تعامل مع القسم: لا يجوز أن يتغير بعدها شيء
    const snapKv = J(db.getAll());

    await T('الواجهة: لا يُحمَّل أي ملف من قسم ERP قبل فتحه', async () => {
      const o = JSON.parse(await js('JSON.stringify({ n: document.querySelectorAll("script[src^=\\"erp/\\"]").length, pq: typeof window.PQERP, boot: typeof window.erpBoot, kids: document.getElementById("p-erp").children.length })'));
      await A(o.n === 0 && o.pq === 'undefined' && o.boot === 'function' && o.kids === 0, J(o));
      return 'erpBoot موجود بلا تحميل';
    });

    await T('الواجهة: فتح القسم يحمّل ملفاته مرة واحدة ويثبّته داخل حاويته (مالك، 11 تبويباً، لوحة بمؤشرات)', async () => {
      errors.length = 0; collect = true;
      await js('go("erp"); true');
      await A(await ready(), 'لم يجهز القسم: ' + errors.slice(0, 4).join(' | ').slice(0, 700));
      const o = JSON.parse(await js('JSON.stringify({ n: document.querySelectorAll("script[src^=\\"erp\\"],link[href^=\\"erp\\"]").length, pqe: document.querySelectorAll("script[src^=\\"erp/\\"]").length, css: document.querySelectorAll("link[href^=\\"erp/\\"]").length, vue: typeof window.Vue, on: document.getElementById("p-erp").classList.contains("on"), tabs: document.querySelectorAll("#p-erp .pqe-tabs .pqe-tab").length, kpis: document.querySelectorAll("#p-erp .pqe-kpi").length, role: window.PQERP.S.session.role, list: Array.prototype.map.call(document.querySelectorAll("script[src^=\\"erp/\\"]"), function (e) { return e.getAttribute("src"); }).join(" "), side: (function () { var it = Array.prototype.filter.call(document.querySelectorAll(".sb-it"), function (e) { return (e.getAttribute("onclick") || "").indexOf("erp") >= 0; })[0]; return it ? it.className : "none"; })() })'));
      await A(o.pqe === 21 && o.css === 1 && o.on && o.tabs === 11 && o.kpis >= 8 && o.role === 'owner' && /(^| )on( |$)/.test(o.side), J(o));
      // كل قواعد تنسيق القسم محصورة بـ #p-erp — لا تسرب إلى صفحات البرنامج
      const leak = await js('(function () { var out = []; var walk = function (r) { var rules; try { rules = r.cssRules; } catch (e) { return; } for (var i = 0; i < rules.length; i++) { var rule = rules[i]; if (rule.cssRules) walk(rule); else if (rule.selectorText && rule.selectorText.indexOf("#p-erp") < 0) out.push(rule.selectorText); } }; for (var i = 0; i < document.styleSheets.length; i++) { try { if ((document.styleSheets[i].href || "").indexOf("/erp/erp.css") >= 0) walk(document.styleSheets[i]); } catch (e) {} } return JSON.stringify(out); })()');
      await A(JSON.parse(leak).length === 0, 'قواعد خارج نطاق القسم: ' + leak.slice(0, 200));
      const font = await js('getComputedStyle(document.body).fontFamily');
      await A(/Tajawal/.test(font), 'host font changed: ' + font);
      return '21 سكربتاً وملف تنسيق واحد';
    });

    // وضع تطوير سريع (PQ_PROBE_FAST=catalog، من --probe-erp): أدوات شاشة الأصناف وحدها — لا يدخل في الفحص الشامل
    if (process.env.PQ_PROBE_FAST === 'catalog') {
      await js('Promise.all([PQERP.call("catalog.save", { name: "مياه معدنية 500مل", sku: "W-500", barcode: "6221001", business_type: "supermarket", unit: "قطعة", price: 10 }), PQERP.call("catalog.save", { name: "باركود مولّد 1", barcode: "2770000000017", business_type: "supermarket", price: 1 })].map(function (p) { return p.then(function () { return 1; }, function () { return 0; }); })).then(function () { return true; })');
      await require('./probe-erp-ui-catalog').run({ T, A, js, J, set, click, waitFor, modal, noModal, count, sleep, q1 });
      return;
    }

    await T('الواجهة: كل شاشة تُرسم ببياناتها وبلا خطأ (11 شاشة)', async () => {
      for (const t of TABS_ALL) {
        const errs = await errDelta(async () => {
          await A(await click('__pt.tab(' + J(t) + ')'), 'no tab ' + t);
          await count(...NEED[t]);
          await sleep(900); // بعد استقرار التحميل: ما ظل يبقى (لا تُمسح بيانات الشاشة بتحديث متأخر)
          const n = await js('__pt.qa(' + J('#p-erp ' + NEED[t][0]) + ').length');
          await A(n >= NEED[t][1], t + ' emptied after load: ' + n);
          await shot(SHOT_ID[t]);
        });
        await A(errs.length === 0, t + ': ' + errs.join(' | ').slice(0, 500));
      }
      await A(errors.length === 0, 'أخطاء في الكونسول: ' + errors.slice(0, 4).join(' | ').slice(0, 700));
      return '11/11';
    });

    await T('الواجهة: بقية أقسام البرنامج تعمل قبل القسم وبعده، والعودة إليه لا تعيد تحميله', async () => {
      await js('go("quotes"); true'); await sleep(500);
      await A(await js('document.getElementById("p-quotes").classList.contains("on") && !document.getElementById("p-erp").classList.contains("on")'), 'quotes');
      await js('go("erp"); true'); await sleep(400);
      const o = JSON.parse(await js('JSON.stringify({ on: document.getElementById("p-erp").classList.contains("on"), n: document.querySelectorAll("script[src^=\\"erp/\\"]").length, tabs: document.querySelectorAll("#p-erp .pqe-tabs .pqe-tab").length })'));
      await A(o.on && o.n === 21 && o.tabs === 11, J(o));
      return 'القسم كما تُرك دون إعادة تحميل';
    });

    // ---------- الأقسام (المهن): أول استخدام، مفتاح الأقسام، ونافذة الإدارة ----------
    await T('الأقسام: أول استخدام — بطاقة اختيار المهنة بقائمة مجمّعة بالعائلة، وإضافة القسم تفتح شاشاته بأدواته', async () => {
      // تُفرَّغ الأقسام من حالة الواجهة (كقاعدة جديدة) لتظهر البطاقة — والتفعيل يجري في الخلفية كأول مرة
      await js('PQERP.S.enabled.splice(0, PQERP.S.enabled.length); true'); await sleep(300);
      await A(await has('__pt.exact("#p-erp h3", "اختر مهنتك لتبدأ")'), 'first-run card');
      await A(await js('__pt.qa("#p-erp .pqe-tabs .pqe-tab").length === 0 && __pt.qa("#p-erp .pqe-prof").length === 0'), 'tabs/switcher must be hidden before choosing');
      const opts = JSON.parse(await js('JSON.stringify(Array.prototype.map.call(__pt.qa("#p-erp .pqe-card select option"), function (o) { return o.textContent.trim(); }))'));
      const groups = await js('__pt.qa("#p-erp .pqe-card optgroup").length');
      await A(opts.length === 21 && opts[0] === 'اختر المهنة' && groups === 6, 'options ' + opts.length + ' groups ' + groups);
      const ADD = '(function () { return Array.prototype.filter.call(document.querySelectorAll("#p-erp .pqe-card button"), function (x) { return x.textContent.indexOf("إضافة القسم") >= 0; })[0]; })()';
      await A((await js(ADD + '.disabled')) === true, 'add must be disabled before choosing');
      await shot('erp-first-run');
      await set('__pt.q("#p-erp .pqe-card select")', 'pharmacy'); await sleep(200);
      await A((await js(ADD + '.disabled')) === false, 'add enabled after choosing');
      await click(ADD);
      await A(await waitFor('PQERP.S.enabled.length === 5 && PQERP.S.profId === "pharmacy"', 9000), 'section not added/opened: ' + await diag());
      await A(await has('__pt.tab("الكاشير")', 6000), 'tabs back');
      await js('PQERP.setProf("supermarket"); true'); await sleep(500);
      await A((await js('PQERP.S.profId')) === 'supermarket', 'back to supermarket');
      return '21 مهنة في 6 عائلات';
    });
    await T('الأقسام: مفتاح الأقسام في الشريط العلوي يفتح كل قسم بأصنافه فقط، ويُتذكر القسم، ونافذة الإدارة تعرض أدوات كل قسم وحقوله وأعداده', async () => {
      await click('__pt.tab("الأصناف")'); await count('table.qt tbody tr', 1);
      const names = JSON.parse(await js('JSON.stringify(Array.prototype.map.call(__pt.qa("#p-erp .pqe-prof option"), function (o) { return o.textContent.trim(); }))'));
      await A(names.length === 5 && names[0] === 'سوبر ماركت' && names.indexOf('صيدلية') >= 0, 'section options: ' + J(names));
      await A(await set('__pt.q("#p-erp .pqe-prof")', 'pharmacy'), 'no section select');
      await A(await waitFor('PQERP.S.profId === "pharmacy" && !!__pt.q("#p-erp .pqe-prof")', 6000), 'section not switched');
      await A((await js('localStorage.getItem("pqerp_prof:" + (PQERP.S.company.companyId || ""))')) === 'pharmacy', 'section not remembered');
      await count('table.qt tbody tr', 1); await sleep(400);
      await set('__pt.q("#p-erp .pqe-bar input.qi")', 'مياه معدنية'); await sleep(700);
      const sup = await js('__pt.qa("#p-erp table.qt tbody tr").length');
      await set('__pt.q("#p-erp .pqe-bar input.qi")', 'بانادول'); await sleep(700);
      const pha = await js('__pt.qa("#p-erp table.qt tbody tr").length');
      await A(sup === 0 && pha >= 1, 'pharmacy section shows supermarket product (' + sup + ') or hides its own (' + pha + ')');
      await set('__pt.q("#p-erp .pqe-bar input.qi")', '');
      await set('__pt.q("#p-erp .pqe-prof")', 'supermarket');
      await A(await waitFor('PQERP.S.profId === "supermarket"', 6000), 'not back');
      await sleep(400);
      await set('__pt.q("#p-erp .pqe-bar input.qi")', 'مياه معدنية'); await sleep(700);
      await A((await js('__pt.qa("#p-erp table.qt tbody tr").length')) >= 1, 'supermarket section hides its product');
      await set('__pt.q("#p-erp .pqe-bar input.qi")', '');
      await A(await click('__pt.q("#p-erp .pqe-top .qb[title*=المهن]")'), 'no manage button');
      await A(await waitFor('!!__pt.md() && __pt.qa("#p-erp .ov table.qt tbody tr").length === 5', 7000), 'manager modal rows');
      await A(await has('__pt.exact("#p-erp .ov th", "أدواته")') && await has('__pt.exact("#p-erp .ov th", "حقول إضافية")'), 'manager columns');
      const rowTxt = await js('(Array.prototype.filter.call(__pt.qa("#p-erp .ov table.qt tbody tr"), function (r) { return r.textContent.indexOf("صيدلية") >= 0; })[0] || { textContent: "" }).textContent');
      await A(/تشغيلات/.test(rowTxt) && /تواريخ صلاحية/.test(rowTxt), 'pharmacy tools: ' + rowTxt.slice(0, 120));
      await shot('erp-sections');
      await js('__pt.close(); true'); await A(await noModal(), 'modal closed');
      return names.join('، ');
    });
    // ---------- الفروع: الفرع المختار يوجّه الشاشات ----------
    await T('الفروع: اختيار فرع من الشريط العلوي يوجّه شاشات القسم إليه — رصيد بلاطة الكاشير من الفرع المختار لا مجموع الفروع', async () => {
      MAIN = q1("SELECT id FROM branches WHERE code = '01' AND deleted_at IS NULL").id;
      await A(await js('window.PQERP.S.branchId') === '' && (await js('window.PQERP.S.branches.length')) >= 2, 'should start in all-branches mode');
      await A(await set('__pt.q("#p-erp .pqe-top select.pqe-branch")', MAIN), 'no branch select');
      await A((await js('window.PQERP.S.branchId')) === MAIN && (await js('sessionStorage.getItem("pqerp_branch")')) === MAIN, 'branch not set');
      await A(await js('localStorage.getItem("pqerp_branch") === null'), 'branch leaked to localStorage');
      await click('__pt.tab("الكاشير")'); await A(await count('.tile', 1), 'tiles'); await sleep(600);
      // قائمة الفرع في رأس الكاشير تعرض الفرع الفعلي المختار — لا أول فرع في القائمة
      const shown = await js('(function () { var s = document.querySelector("#p-erp .pos-hd select"); return s ? s.options[s.selectedIndex].textContent.trim() : "none"; })()');
      await A(/الفرع الرئيسي/.test(shown) && (await js('document.querySelector("#p-erp .pqe-top select.pqe-branch").selectedOptions[0].textContent')).indexOf('الفرع الرئيسي') >= 0, 'branch selects show: ' + shown);
      const st = await js('(function () { var t = __pt.tile("مياه معدنية"); return t ? t.querySelector(".st").textContent.trim() : "none"; })()');
      const total = q1('SELECT COALESCE(SUM(qty),0) AS q FROM stock_moves WHERE product_id = ?', P1()).q;
      await A(st === String(Math.round(qty(P1(), MAIN) * 1000) / 1000) && total !== qty(P1(), MAIN), 'tile stock ' + st + ' vs branch ' + qty(P1(), MAIN) + ' (all ' + total + ')');
      return 'بلاطة ' + st + ' = فرع ' + qty(P1(), MAIN) + ' (كل الفروع ' + total + ')';
    });

    // ---------- الأصناف ----------
    let PU;
    await T('الأصناف: نموذج بحقول ديناميكية — الحقل الإلزامي يرفض الحفظ، ثم الحفظ يظهر في الجدول', async () => {
      await js('PQERP.setProf("pharmacy"); true'); await A(await waitFor('PQERP.S.profId === "pharmacy" && !!__pt.q("#p-erp .pqe-prof")', 6000), 'section not switched'); await sleep(400);
      await click('__pt.tab("الأصناف")'); await count('table.qt tbody tr', 1);
      await click('__pt.btn("إضافة صنف")'); await A(await modal(), 'no modal');
      await set('__pt.fld("اسم الصنف")', 'دواء الواجهة'); await set('__pt.fld("الباركود")', '6229001'); await set('__pt.fld("سعر البيع")', '12.5');
      await A(await js('!__pt.fld("مهنة الصنف")'), 'مهنة الصنف must not be chosen per product: ' + await diag()); await sleep(350);
      await A(await js('!!__pt.fld("الاسم العلمي")'), 'dynamic field not rendered');
      await js('__pt.ok(); true'); await sleep(500);
      await A(await js('!!__pt.md()'), 'should stay open without required field');
      const err = await toastEr();
      await A(/الاسم العلمي/.test(err), 'toast: ' + err);
      await set('__pt.fld("الاسم العلمي")', 'اختبار واجهة');
      await js('__pt.ok(); true'); await A(await noModal(), 'modal closed');
      PU = q1('SELECT id, attrs FROM products WHERE barcode = ?', '6229001');
      await A(PU && PU.attrs.indexOf('اختبار واجهة') >= 0, 'attrs not saved: ' + (PU && PU.attrs));
      await set('__pt.q("#p-erp .pqe-bar input.qi")', '6229001'); await count('table.qt tbody tr', 1); await sleep(500);
      const row = await js('document.querySelector("#p-erp table.qt tbody tr").textContent');
      await A(/دواء الواجهة/.test(row) && /12\.50/.test(row), row.slice(0, 140));
      return 'حقل «الاسم العلمي» من مهنة الصيدلية';
    });
    await T('الأصناف: تعديل السعر من الجدول يُحفظ، والحذف بتأكيد', async () => {
      await set('__pt.q("#p-erp .pqe-bar input.qi")', ''); await sleep(900);
      await A(await click('__pt.rowBtn("تعديل", "6229001")'), 'no edit btn'); await A(await modal(), 'modal');
      await set('__pt.fld("سعر البيع")', '20'); await js('__pt.ok(); true'); await A(await noModal(), 'closed');
      await A(q1('SELECT price FROM products WHERE id = ?', PU.id).price === 20, 'price');
      await A(await click('__pt.rowBtn("حذف", "6229001")'), 'no del btn'); await A(await modal(), 'confirm');
      await js('__pt.ok(); true'); await sleep(700);
      await A(!!q1('SELECT deleted_at FROM products WHERE id = ?', PU.id).deleted_at, 'not deleted');
      return '';
    });
    await T('الأصناف: ملصق الباركود يُرسم ويُطبع في الوضع الجاف بطابعة الملصقات', async () => {
      await js('PQERP.setProf("supermarket"); true'); await A(await waitFor('PQERP.S.profId === "supermarket"', 6000), 'section not switched'); await sleep(400);
      await click('__pt.tab("الأصناف")'); await count('table.qt tbody tr', 1);
      await set('__pt.q("#p-erp .pqe-bar input.qi")', '6221001'); await count('table.qt tbody tr', 1); await sleep(600);
      await A(await js('(function () { var r = Array.prototype.filter.call(document.querySelectorAll("#p-erp table.qt tbody tr"), function (x) { return x.textContent.indexOf("6221001") >= 0; })[0]; var b = r && r.querySelector("button[title=\\"طباعة ملصق\\"]"); if (!b) return false; b.click(); return true; })()'), 'no label btn');
      await A(await waitFor('/تمت الطباعة/.test((Array.prototype.filter.call(document.querySelectorAll("#p-erp .toast"), function (t) { return /PQ-PROBE/.test(t.textContent); }).pop() || { textContent: "" }).textContent)', 7000), 'print toast');
      await set('__pt.q("#p-erp .pqe-bar input.qi")', '');
      return '';
    });
    // أدوات شاشة الأصناف الجديدة: صورة في القائمة، توليد كود/باركود، ماسح الباركود (shoot/probe-erp-ui-catalog.js)
    try { await require('./probe-erp-ui-catalog').run({ T, A, js, J, set, click, waitFor, modal, noModal, count, sleep, q1 }); }
    catch (e) { await T('أدوات شاشة الأصناف بلا استثناء', async () => { throw e; }); }

    // ---------- المشتريات ----------
    await T('المشتريات: فاتورة شراء من الواجهة تستقبل المخزون وتُعرض، والإلغاء يتطلب تسبيباً ويعكس المخزون', async () => {
      await useMain();
      const p = P1(), b = await posBranch(), q0 = qty(p, b);
      await click('__pt.tab("المشتريات")'); await count('table.qt tbody tr', 1);
      await click('__pt.btn("فاتورة شراء")'); await A(await modal(), 'no modal');
      await scan('#p-erp .ov .pos-search input', '6221001');
      await A(await waitFor('__pt.qa("#p-erp .ov table.qt tbody tr").length === 1', 6000), 'line not added');
      await set('__pt.qa(' + J(LINE_INPUTS) + ')[0]', '4');
      await set('__pt.qa(' + J(LINE_INPUTS) + ')[1]', '5');
      await js('__pt.ok(); true'); await A(await modal(), 'view modal');
      const pur = q1('SELECT * FROM purchases ORDER BY at DESC LIMIT 1');
      await A(qty(p, b) === q0 + 4 && pur.total === 20, 'qty ' + qty(p, b) + ' total ' + pur.total);
      await js('__pt.close(); true'); await A(await noModal(), 'view closed'); await sleep(300);
      await A(await click('__pt.rowBtn("إلغاء", ' + J(pur.number) + ')'), 'no void btn'); await A(await modal(), 'void modal');
      await click('__pt.fbtn("إلغاء الفاتورة")'); await sleep(400);
      await A(await js('!!__pt.md()'), 'should require reason');
      await set('__pt.md().querySelector("textarea")', 'خطأ إدخال من الفحص');
      await click('__pt.fbtn("إلغاء الفاتورة")'); await A(await noModal(), 'void done'); await sleep(400);
      await A(!!q1('SELECT void_at FROM purchases WHERE id = ?', pur.id).void_at && qty(p, b) === q0, 'void');
      return pur.number;
    });

    // ---------- المخزون ----------
    await T('المخزون: تعديل رصيد وتحويل بين فرعين وجرد — كلها من الواجهة', async () => {
      await useMain();
      const p = P1(), b = await posBranch();
      const b2 = q1('SELECT id FROM branches WHERE deleted_at IS NULL AND id <> ? ORDER BY code LIMIT 1', b).id;
      await click('__pt.tab("المخزون")'); await count('.pqe-kpi', 4);
      // تعديل رصيد: زيادة 7
      await click('__pt.btn("تعديل رصيد")'); await A(await modal(), 'adj modal');
      const adjB = await js('__pt.qa("#p-erp .ov select.qi")[0].value'), qa0 = qty(p, adjB);
      await scan('#p-erp .ov .pos-search input', '6221001');
      await A(await waitFor('__pt.qa("#p-erp .ov table.qt tbody tr").length === 1', 6000), 'line not added');
      await set('__pt.qa(' + J(LINE_INPUTS) + ')[0]', '7');
      await js('__pt.ok(); true'); await A(await noModal(), 'adj saved'); await sleep(400);
      await A(qty(p, adjB) === qa0 + 7, 'adjust qty ' + qty(p, adjB) + ' (was ' + qa0 + ')');
      // تحويل 3 من الفرع المختار إلى فرع آخر
      await A(await click('__pt.exact("#p-erp .pqe-bar button", "تحويل")'), 'no transfer btn'); await A(await modal(), 'transfer modal');
      const from = await js('__pt.qa("#p-erp .ov select.qi")[0].value'), qf0 = qty(p, from), qt0 = qty(p, b2);
      await set('__pt.qa("#p-erp .ov select.qi")[1]', b2);
      await scan('#p-erp .ov .pos-search input', '6221001');
      await A(await waitFor('__pt.qa("#p-erp .ov table.qt tbody tr").length === 1', 6000), 'line not added');
      await set('__pt.qa(' + J(LINE_INPUTS) + ')[0]', '3');
      await js('__pt.ok(); true'); await A(await noModal(), 'transfer saved'); await sleep(400);
      await A(qty(p, from) === qf0 - 3 && qty(p, b2) === qt0 + 3, 'transfer qty ' + qty(p, from) + '/' + qty(p, b2));
      // جرد: العد الفعلي لصنف = رصيد النظام + 1 → حركة «فرق جرد»
      await A(await click('__pt.exact("#p-erp .pqe-sub button", "الجرد")'), 'no count sub'); await sleep(500);
      await click('__pt.btn("جرد جديد")'); await A(await modal(), 'count modal');
      await A(await waitFor('__pt.qa("#p-erp .ov table.qt tbody tr").length > 2', 7000), 'sheet rows');
      const qc0 = qty(p, b);
      await set('__pt.q("#p-erp .ov .pqe-bar input.qi")', 'w-500'); await sleep(300);
      const okSet = await js('(function () { var r = __pt.qa("#p-erp .ov table.qt tbody tr").filter(function (x) { return x.textContent.indexOf("w-500") >= 0; })[0]; if (!r) return false; return __pt.set(r.querySelector("input.qi"), ' + J(String(qc0 + 1)) + '); })()');
      await A(okSet, 'count row not found');
      await js('__pt.ok(); true'); await A(await noModal(), 'count saved'); await sleep(400);
      await A(qty(p, b) === qc0 + 1, 'count qty ' + qty(p, b) + ' (was ' + qc0 + ')');
      return 'رصيد ' + qty(p, b);
    });
    await T('المخزون: سجل الحركات يُصفى بالسبب من الشاشة', async () => {
      await useMain();
      await openStock('الحركات');
      await A(await waitFor('__pt.qa("#p-erp .pqe-bar select.qi option").length > 5', 8000), 'reason select');
      await set('__pt.q("#p-erp .pqe-bar select.qi")', 'sale'); await sleep(800);
      const tags = JSON.parse(await js('JSON.stringify(__pt.qa("#p-erp table.qt tbody tr td:nth-child(4) .tag").map(function (e) { return e.textContent.trim(); }))'));
      await A(tags.length > 0 && tags.every(x => x === 'بيع'), J(tags.slice(0, 8)));
      await set('__pt.q("#p-erp .pqe-bar select.qi")', '');
      return tags.length + ' حركة بيع فقط';
    });
    await T('المخزون: استلام تحويل مرسل من الشاشة، وإلغاء تحويل آخر يعكس المخزون', async () => {
      await useMain();
      const p = P1(), b = await posBranch();
      const b2 = q1('SELECT id FROM branches WHERE deleted_at IS NULL AND id <> ? ORDER BY code LIMIT 1', b).id;
      await openStock('التحويلات');
      // تحويل 2 وحدة: يبقى «مرسلاً» حتى الاستلام
      const q0 = qty(p, b), q02 = qty(p, b2);
      await click('__pt.btn("تحويل جديد")'); await A(await modal(), 'transfer modal');
      await set('__pt.qa("#p-erp .ov select.qi")[1]', b2);
      await scan('#p-erp .ov .pos-search input', '6221001');
      await A(await waitFor('__pt.qa("#p-erp .ov table.qt tbody tr").length === 1', 6000), 'line not added');
      await set('__pt.qa(' + J(LINE_INPUTS) + ')[0]', '2');
      await js('__pt.ok(); true'); await A(await noModal(), 'transfer saved'); await sleep(500);
      const t = q1('SELECT id, number, status FROM transfers ORDER BY at DESC LIMIT 1');
      await A(t.status === 'sent' && qty(p, b) === q0 - 2 && qty(p, b2) === q02 + 2, J(t) + ' ' + qty(p, b) + '/' + qty(p, b2));
      await A(await click('__pt.rowBtn("استلام", ' + J(t.number) + ')'), 'no receive btn'); await sleep(800);
      await A(q1('SELECT status FROM transfers WHERE id = ?', t.id).status === 'received' && qty(p, b) === q0 - 2 && qty(p, b2) === q02 + 2, 'receive');
      // تحويل آخر يُلغي: المخزون يعكس
      await click('__pt.btn("تحويل جديد")'); await A(await modal(), 'transfer modal');
      await set('__pt.qa("#p-erp .ov select.qi")[1]', b2);
      await scan('#p-erp .ov .pos-search input', '6221001');
      await A(await waitFor('__pt.qa("#p-erp .ov table.qt tbody tr").length === 1', 6000), 'line not added');
      await set('__pt.qa(' + J(LINE_INPUTS) + ')[0]', '1');
      await js('__pt.ok(); true'); await A(await noModal(), 'transfer saved'); await sleep(500);
      const t2 = q1('SELECT id, number, status FROM transfers ORDER BY at DESC LIMIT 1');
      await A(t2.status === 'sent' && qty(p, b) === q0 - 3, 'second transfer');
      await A(await click('__pt.rowBtn("إلغاء", ' + J(t2.number) + ')'), 'no cancel btn'); await A(await modal(), 'confirm');
      await js('__pt.ok(); true'); await sleep(800);
      await A(q1('SELECT status FROM transfers WHERE id = ?', t2.id).status === 'cancelled' && qty(p, b) === q0 - 2 && qty(p, b2) === q02 + 2, 'cancel: ' + qty(p, b) + '/' + qty(p, b2));
      return t.number + ' مستلم و' + t2.number + ' ملغى';
    });

    // ---------- الكاشير ----------
    await T('الكاشير: نقر صنف وتعديل الكمية والدفع النقدي — فاتورة في القاعدة ونقص في المخزون', async () => {
      await useMain();
      await click('__pt.tab("الكاشير")'); await A(await count('.tile', 1), 'no tiles'); await sleep(500);
      const b = await posBranch(), n0 = salesN();
      await A(await click('__pt.tile("مياه معدنية")'), 'no tile'); await A(await count('table.ct tbody tr', 1), 'line not added');
      const name = await cartName(), pid = q1('SELECT id FROM products WHERE name = ?', name).id, q0 = qty(pid, b);
      await set('__pt.q("#p-erp table.ct .qty input")', '2'); await sleep(200);
      await click('__pt.q("#p-erp .keys .qb.p")'); await A(await modal(), 'pay modal');
      await js('__pt.ok(); true');
      await A(await waitFor('!!document.querySelector("#p-erp .done")', 9000), 'no success panel');
      const done = await js('document.querySelector("#p-erp .done").textContent');
      await A(/تمت البيع/.test(done) && salesN() === n0 + 1 && qty(pid, b) === q0 - 2, done.slice(0, 80) + ' | sales ' + salesN() + '/' + (n0 + 1) + ' qty ' + qty(pid, b));
      return name;
    });
    await T('الكاشير: ماسح الباركود (Enter) واختيار وحدة البيع الكبيرة يغيّر السعر', async () => {
      await A(await click('__pt.btn("فاتورة جديدة")'), 'no new btn'); await A(await waitFor('!document.querySelector("#p-erp .done")', 5000), 'done panel stays');
      await scan('#p-erp .pos-l .pos-search input', '6221001');
      await A(await waitFor('/مياه/.test((document.querySelector("#p-erp .cart-nm") || { textContent: "" }).textContent)', 7000), 'scan: ' + await cartName());
      await A(await set('__pt.q("#p-erp table.ct select.qi")', 'كرتون'), 'no unit select'); await sleep(300);
      const tot = await js('document.querySelector("#p-erp .tot .big").textContent');
      await A(/108\.00/.test(tot), 'total ' + tot);
      await A(await click('__pt.q("#p-erp .keys .qb.d")'), 'no clear'); await A(await waitFor('__pt.qa("#p-erp table.ct tbody tr").length === 0', 4000), 'clear');
      return 'كرتون = 108.00';
    });
    await T('الكاشير: تعليق السلة (F4) ثم استرجاعها (F5) كما كانت', async () => {
      const h0 = heldN();
      await scan('#p-erp .pos-l .pos-search input', '6221001');
      await A(await waitFor('__pt.qa("#p-erp table.ct tbody tr").length === 1', 7000), 'scan');
      await set('__pt.q("#p-erp table.ct .qty input")', '3');
      await key('F4');
      await A(await waitFor('__pt.qa("#p-erp table.ct tbody tr").length === 0', 7000), 'cart not cleared');
      await A(heldN() === h0 + 1, 'held rows ' + heldN());
      await key('F5'); await A(await modal(), 'held modal');
      await A(await waitFor('__pt.qa("#p-erp .ov tbody .qb.p").length > 0', 6000), 'held list');
      await click('__pt.q("#p-erp .ov tbody .qb.p")');
      await A(await waitFor('!!__pt.q("#p-erp table.ct .qty input")', 8000), 'cart not restored');
      await A(await noModal(), 'held modal closed');
      const q = await js('__pt.q("#p-erp table.ct .qty input").value');
      await A(q === '3' && heldN() === h0, 'qty ' + q + ' held ' + heldN());
      await click('__pt.q("#p-erp .keys .qb.d")');
      return 'qty ' + q;
    });
    await T('الكاشير: مرتجع بالفاتورة الأصلية (F9) يعيد المخزون', async () => {
      const s = q1("SELECT id, branch_id FROM sales WHERE status = 'paid' AND type = 'sale' ORDER BY at DESC LIMIT 1");
      const pid = q1('SELECT product_id FROM sale_items WHERE sale_id = ? LIMIT 1', s.id).product_id;
      const q0 = qty(pid, s.branch_id), n0 = salesN(), r0 = returnsN();
      await key('F9'); await A(await modal(), 'return modal');
      await A(await waitFor('__pt.qa("#p-erp .ov tbody .qb.xs").length > 0', 7000), 'sales list');
      await A(await click('__pt.q("#p-erp .ov tbody .qb.xs")'), 'no pick');
      await A(await waitFor('!!__pt.q("#p-erp .ov tbody input.qi")', 7000), 'items');
      await set('__pt.q("#p-erp .ov tbody input.qi")', '1');
      await js('__pt.ok(); true');
      await A(await waitFor('!!document.querySelector("#p-erp .done")', 9000), 'no done');
      const done = await js('document.querySelector("#p-erp .done").textContent');
      await A(/تم المرتجع/.test(done) && salesN() === n0 && returnsN() === r0 + 1 && qty(pid, s.branch_id) === q0 + 1, done.slice(0, 60) + ' qty ' + qty(pid, s.branch_id) + '/' + (q0 + 1));
      await click('__pt.btn("فاتورة جديدة")');
      return '';
    });
    await T('الكاشير: اختصارات لوحة المفاتيح — F8 يفتح الدفع وEsc يغلق النافذة وF2 يركّز الماسح', async () => {
      await click('__pt.tile("مياه معدنية")'); await A(await count('table.ct tbody tr', 1), 'line');
      await key('F8'); await A(await modal(), 'F8');
      await key('Escape', 'document'); await A(await noModal(), 'Esc');
      await js('(function () { document.querySelector("#p-erp .pos-r .pos-search input").focus(); return true; })()');
      await key('F2');
      await A(await js('document.activeElement === document.querySelector("#p-erp .pos-l .pos-search input")'), 'F2 focus');
      await click('__pt.q("#p-erp .keys .qb.d")');
      return '';
    });
    // ---------- الكاشير: مسارات بيع إضافية ----------
    const payMethod = (name) => click('__pt.exact("#p-erp .ov .paym button", ' + J(name) + ')');
    const scanOne = async () => { await scan('#p-erp .pos-l .pos-search input', '6221001'); await A(await waitFor('__pt.qa("#p-erp table.ct tbody tr").length === 1', 7000), 'scan'); };
    // زر الدفع الرئيسي: نقدي في البيع العادي، وبلون المرتجع في وضع المرتجع
    const payNow = async (opened) => { if (!opened) { await click('__pt.q("#p-erp .keys .qb.p, #p-erp .keys .qb.w.wide")'); await A(await modal(), 'pay modal'); } await js('__pt.ok(); true'); await A(await waitFor('!!document.querySelector("#p-erp .done")', 9000), 'no success panel'); return js('document.querySelector("#p-erp .done").textContent'); };
    const big = () => js('document.querySelector("#p-erp .tot .big").textContent');
    await T('الكاشير: خصم على السطر داخل حد الكاشير، والنقدية المستلمة تحسب الباقي وتُطبعه الإيصال', async () => {
      await useMain();
      const n0 = salesN();
      await scanOne();
      await set('__pt.qa("#p-erp table.ct input.qi")[1]', '10'); await sleep(250);
      await A(/9\.00/.test(await big()), 'total after 10% line discount: ' + await big());
      await click('__pt.q("#p-erp .keys .qb.p")'); await A(await modal(), 'pay modal');
      await set('__pt.fld("النقدية المستلمة")', '50'); await sleep(250);
      await A(/41\.00/.test(await js('(document.querySelector("#p-erp .ov .tot .acc") || { textContent: "" }).textContent')), 'change preview');
      await shot('pos-pay');
      await js('__pt.ok(); true');
      await A(await waitFor('!!document.querySelector("#p-erp .done")', 9000), 'no done');
      const done = await js('document.querySelector("#p-erp .done").textContent');
      const s = q1('SELECT id, change, total FROM sales ORDER BY at DESC LIMIT 1');
      const li = q1('SELECT discount FROM sale_items WHERE sale_id = ?', s.id);
      await A(/41\.00/.test(done) && s.change === 41 && s.total === 9 && li.discount === 10 && salesN() === n0 + 1, done.slice(0, 120) + ' ' + J(Object.assign({ d: li.discount }, s)));
      await shot('pos-done');
      await click('__pt.btn("طباعة الإيصال")'); await sleep(900);
      await click('__pt.btn("فاتورة جديدة")');
      return 'الباقي 41.00';
    });
    await T('الكاشير: دفع مجزأ بين النقد والبطاقة بصفين مع مرجع للبطاقة', async () => {
      await useMain();
      await scanOne();
      await click('__pt.q("#p-erp .keys .qb.p")'); await A(await modal(), 'pay modal');
      await A(await payMethod('مجزأ'), 'no split btn');
      await A(await waitFor('__pt.qa("#p-erp .ov .payrow input.qi").length === 2', 4000), 'split rows');
      await set('__pt.qa("#p-erp .ov .payrow input.qi")[0]', '4');
      await set('__pt.qa("#p-erp .ov .payrow input.qi")[1]', '6');
      await set('__pt.fld("المرجع")', 'REF-UI-1');
      await shot('pos-split');
      await js('__pt.ok(); true');
      await A(await waitFor('!!document.querySelector("#p-erp .done")', 9000), 'no done');
      const done = await js('document.querySelector("#p-erp .done").textContent');
      const pays = ctx.d.prepare('SELECT method, amount, reference FROM sale_payments WHERE sale_id = (SELECT id FROM sales ORDER BY at DESC LIMIT 1) ORDER BY rowid').all();
      await A(/نقدي 4\.00/.test(done) && /بطاقة 6\.00/.test(done) && pays.length === 2 && pays[0].method === 'cash' && pays[0].amount === 4 && pays[1].method === 'card' && pays[1].amount === 6 && pays[1].reference === 'REF-UI-1', done.slice(0, 120) + ' ' + J(pays));
      await click('__pt.btn("فاتورة جديدة")');
      return '';
    });
    await T('الكاشير: البيع الآجل يحتاج عميلاً — والعميل يُضاف بالاسم من الشاشة ويظهر على الفاتورة ويُقيَّد عليه', async () => {
      await useMain();
      const n0 = salesN();
      await scanOne();
      await click('__pt.q("#p-erp .keys .qb.p")'); await A(await modal(), 'pay modal');
      await payMethod('آجل'); await js('__pt.ok(); true'); await sleep(400);
      await A(await js('!!__pt.md()') && /عميل/.test(await toastEr()), 'credit without customer: ' + await toastEr());
      await js('__pt.close(); true'); await A(await noModal(), 'closed');
      await A(await set('__pt.q("#p-erp .pos-r .pos-search input")', 'عميل آجل الواجهة'), 'no customer input');
      await sleep(350);
      await A(await click('__pt.q("#p-erp .pos-r button[title=\\"إضافة العميل بالاسم\\"]")'), 'no quick-add btn');
      await A(await waitFor('Array.prototype.filter.call(document.querySelectorAll("#p-erp .pos-r .pqe-chip"), function (e) { return e.textContent.indexOf("عميل آجل الواجهة") >= 0; }).length === 1', 6000), 'customer not shown on the sale');
      await click('__pt.q("#p-erp .keys .qb.p")'); await A(await modal(), 'pay modal');
      await payMethod('آجل');
      const done = await payNow(true);
      const s = q1('SELECT s.customer_id, c.name FROM sales s JOIN customers c ON c.id = s.customer_id ORDER BY s.at DESC LIMIT 1');
      const bal = q1('SELECT COALESCE(SUM(debit)-SUM(credit),0) AS v FROM customer_ledger WHERE customer_id = ?', s.customer_id).v;
      await A(/عميل آجل الواجهة/.test(done) && s.name === 'عميل آجل الواجهة' && bal === 10 && salesN() === n0 + 1, done.slice(0, 120) + ' bal ' + bal);
      await click('__pt.btn("فاتورة جديدة")');
      return 'رصيد العميل 10.00';
    });
    await T('الكاشير: إلغاء الفاتورة من الشاشة بسببه يعيد المخزون — وبلا سبب لا يُنفَّذ', async () => {
      await useMain();
      const b = await posBranch(), q0 = qty(P1(), b), n0 = salesN();
      await click('__pt.tile("مياه معدنية")'); await A(await count('table.ct tbody tr', 1), 'line');
      await set('__pt.q("#p-erp table.ct .qty input")', '2');
      const done = await payNow();
      await A(/تمت البيع/.test(done) && qty(P1(), b) === q0 - 2 && salesN() === n0 + 1, 'sale');
      await A(await click('__pt.q("#p-erp .pqe-chip.red")') && /إلغاء الفاتورة/.test(await js('document.querySelector("#p-erp .pqe-chip.red").textContent')), 'no void chip');
      await A(await modal() && await has('__pt.fld("سبب الإلغاء")'), 'reason modal: ' + await diag());
      // بلا سبب: النافذة تبقى وتنبه
      await click('__pt.fbtn("إلغاء")'); await sleep(400);
      await A(await js('!!__pt.md()') && /سبب الإلغاء/.test(await toastEr()), 'void without reason: ' + await toastEr());
      await set('__pt.md().querySelector("input.qi")', 'خطأ من الكاشير');
      await click('__pt.fbtn("إلغاء")');
      await A(await waitFor('!document.querySelector("#p-erp .done") && !__pt.md()', 9000), 'void done');
      const s = q1("SELECT status, void_reason, void_at FROM sales WHERE type = 'sale' ORDER BY at DESC LIMIT 1");
      // المالك هنا بلا مستخدم للبرنامج (شركة بلا شاشة دخول) فلا اسم له يُسجَّل — المهم الوقت والسبب
      await A(s.status === 'void' && s.void_reason === 'خطأ من الكاشير' && !!s.void_at && qty(P1(), b) === q0, J(s) + ' qty ' + qty(P1(), b));
      return '';
    });
    await T('الكاشير: مرتجع بلا فاتورة أصلية (وضع المرتجع) بسعر الصنف الحالي', async () => {
      await useMain();
      const b = await posBranch(), q0 = qty(P1(), b), r0 = returnsN();
      await key('F9'); await A(await modal(), 'return modal');
      await click('__pt.exact("#p-erp .ov .pqe-sub button", "بلا فاتورة")'); await sleep(300);
      await js('__pt.ok(); true');
      await A(await noModal(), 'closed');
      await A(/وضع المرتجع/.test(await js('document.querySelector("#p-erp .pos-r .pos-hd").textContent')), 'return mode not shown');
      await click('__pt.tile("مياه معدنية")'); await A(await count('table.ct tbody tr', 1), 'line');
      const done = await payNow();
      await A(/تم المرتجع/.test(done) && returnsN() === r0 + 1 && qty(P1(), b) === q0 + 1, done.slice(0, 80) + ' qty ' + qty(P1(), b));
      await click('__pt.btn("فاتورة جديدة")');
      return '';
    });
    await T('الكاشير: مهنة القص (زجاج) — نقر الصنف يفتح حاسبة المساحة والبيع بالمتر المربع', async () => {
      await js('PQERP.setProf("glass"); true'); await A(await waitFor('PQERP.S.profId === "glass" && !!__pt.q("#p-erp .pqe-prof")', 6000), 'section not switched'); await sleep(500);
      await useMain();
      const made = await callOk('catalog.save', { name: 'زجاج شفاف 6مم', unit: 'م²', price: 250, cost: 120, business_type: 'glass', track_stock: 0, use_batches: '', attrs: { thickness: '6' } }, 'r.id');
      await A(/^[a-z0-9-]{20,}$/.test(made), made);
      await set('__pt.q("#p-erp .pos-l .pos-search input")', 'زجاج شفاف'); // بحث بالاسم بلا Enter: البلاطات تُصفى
      await A(await waitFor('!!__pt.tile("زجاج شفاف 6مم")', 8000), 'tile not shown');
      await click('__pt.tile("زجاج شفاف 6مم")'); await A(await modal(), 'area modal');
      await set('__pt.fld("العرض")', '120'); await set('__pt.fld("الارتفاع")', '250'); await sleep(250);
      await shot('pos-area');
      await js('__pt.ok(); true'); await A(await noModal(), 'added to cart');
      await A(/750\.00/.test(await big()), 'cart total ' + await big());
      const done = await payNow();
      const it = q1('SELECT qty, unit, attrs FROM sale_items ORDER BY rowid DESC LIMIT 1');
      await A(/تمت البيع/.test(done) && it.qty === 3 && it.unit === 'م²' && it.attrs.indexOf('120') >= 0 && it.attrs.indexOf('250') >= 0, done.slice(0, 60) + ' ' + J(it));
      await click('__pt.btn("فاتورة جديدة")');
      await callOk('catalog.remove', { id: made }, 'true'); // صنف بلا مخزون: يُحذف ليبقى دليل الفحص نظيفاً
      await js('PQERP.setProf("supermarket"); true'); await sleep(500); // العودة إلى قسم السوبر ماركت لبقية اختبارات الكاشير
      return '120×250 سم = 3 م² × 250';
    });
    await T('الكاشير: حذف فاتورة معلقة من قائمة الاسترجاع', async () => {
      await useMain();
      const h0 = heldN();
      await scanOne(); await key('F4');
      await A(await waitFor('__pt.qa("#p-erp table.ct tbody tr").length === 0', 7000) && heldN() === h0 + 1, 'hold');
      await key('F5'); await A(await modal(), 'held modal');
      await A(await waitFor('__pt.qa("#p-erp .ov tbody .qb.d").length > 0', 6000), 'held list');
      await shot('pos-held');
      await click('__pt.q("#p-erp .ov tbody .qb.d")');
      await A(await waitFor('__pt.qa("#p-erp .ov tbody tr").length === 0', 7000) && heldN() === h0, 'discard');
      await js('__pt.close(); true');
      return '';
    });
    await T('الكاشير: في وضع «كل الفروع» لا بيع ولا تعليق حتى يُختار فرع البيع — واختياره من رأس شاشة الكاشير يكفي', async () => {
      await set('__pt.q("#p-erp .pqe-top select.pqe-branch")', '');
      await A((await js('window.PQERP.S.branchId')) === '', 'branch not cleared');
      await A(await js('!!document.querySelector("#p-erp .pos-hd select")'), 'no branch select in POS header');
      const n0 = salesN(), h0 = heldN();
      await click('__pt.tile("مياه معدنية")'); await A(await count('table.ct tbody tr', 1), 'line');
      await A(await js('document.querySelector("#p-erp .keys .qb.p").disabled === true && document.querySelector("#p-erp .keys .qb.w").disabled === true'), 'pay/hold enabled without branch');
      await js('document.querySelector("#p-erp .keys .qb.p").click(); document.querySelector("#p-erp .keys .qb.w").click(); true'); await sleep(500);
      await A(await js('!__pt.md()') && heldN() === h0 && salesN() === n0, 'disabled buttons did something');
      await A(await js('/لم يُختر فرع/.test((document.querySelector("#p-erp .pos .warnbox") || { textContent: "" }).textContent)'), 'no visible warning');
      // الاختصارات تعمل لكنها ترفض برسالة واضحة
      await key('F8'); await sleep(400);
      await A(await js('!__pt.md()') && /فرع/.test(await toastEr()), 'F8 without branch: ' + await toastEr());
      await key('F4'); await sleep(600);
      await A(heldN() === h0 && (await js('__pt.qa("#p-erp table.ct tbody tr").length')) === 1 && salesN() === n0, 'hold without branch');
      await A(await set('__pt.q("#p-erp .pos-hd select")', MAIN), 'no pos branch select');
      await A((await js('window.PQERP.S.branchId')) === MAIN && (await js('document.querySelector("#p-erp .pqe-top select.pqe-branch").value')) === MAIN, 'branch not set from POS');
      await A(/الفرع الرئيسي/.test(await js('(function () { var s = document.querySelector("#p-erp .pos-hd select"); return s.options[s.selectedIndex].textContent.trim(); })()')), 'POS header select shows wrong branch');
      await A(await waitFor('document.querySelector("#p-erp .keys .qb.p").disabled === false', 6000), 'pay still disabled');
      await js('__pt.q("#p-erp .keys .qb.d").click(); true');
      await sellTile();
      await A(salesN() === n0 + 1, 'sale after choosing branch');
      return 'الفرع اختير من رأس الشاشة';
    });
    await T('الكاشير: الإيصال يُبنى بخطوط الشركة والبنود ويُطبع في الوضع الجاف عبر طابعة القسم', async () => {
      const s = q1("SELECT id FROM sales WHERE status = 'paid' ORDER BY at DESC LIMIT 1");
      const html = await js('PQERP.call("print.receipt", { id: ' + J(s.id) + ', width: 80 }).then(function (r) { return r.html; })');
      await A(/مياه/.test(html) && /PQERP_QR/.test(html) && html.length > 800, 'receipt html len ' + html.length);
      const r = await js('PQERP.printReceipt(' + J(s.id) + ')');
      await A(r === true, 'print result ' + r);
      const dr = await js('PQERP.call("print.drawer", {})');
      await A(dr && dr.ok === true && dr.dry === true, 'drawer ' + J(dr));
      return 'طول الإيصال ' + html.length;
    });

    // ---------- الوردية ----------
    await T('الورديات: فتح وردية برصيد افتتاحي وإيداع نقدية وإغلاق بفرق عد — من الواجهة', async () => {
      await useMain();
      await click('__pt.tab("الورديات")'); await A(await has('__pt.btn("فتح وردية")'), 'no open btn');
      await click('__pt.btn("فتح وردية")'); await A(await modal(), 'open modal');
      await set('__pt.fld("رصيد افتتاحي")', '100'); await js('__pt.ok(); true');
      await A(await waitFor('!!__pt.btn("إيداع نقدية")', 9000), 'shift not open');
      await A(openShifts() === 1, 'open shifts ' + openShifts());
      await click('__pt.btn("إيداع نقدية")'); await A(await modal(), 'mv modal');
      await set('__pt.fld("المبلغ")', '20'); await set('__pt.fld("السبب")', 'زيادة'); await js('__pt.ok(); true');
      await A(await noModal(), 'mv saved');
      const big = () => js('(document.querySelector("#p-erp .tot .big") || { textContent: "" }).textContent');
      await A(await waitFor('/120\\.00/.test((document.querySelector("#p-erp .tot .big") || { textContent: "" }).textContent)', 9000), 'expected cash: ' + await big());
      // تقرير X يُطبع في الوضع الجاف دون إغلاق الوردية
      await A(await click('__pt.btn("تقرير X")'), 'no X btn'); await sleep(900);
      await A(await js('/تمت الطباعة/.test((Array.prototype.filter.call(document.querySelectorAll("#p-erp .toast"), function (t) { return /PQ-PROBE/.test(t.textContent); }).pop() || { textContent: "" }).textContent)'), 'X print toast');
      await A(openShifts() === 1, 'X report closed the shift');
      await shot('shifts-open');
      await click('__pt.btn("إغلاق الوردية")'); await A(await modal(), 'close modal');
      await set('__pt.fld("النقدية المعدودة")', '118'); await js('__pt.ok(); true');
      await A(await waitFor('!!__pt.btn("فتح وردية")', 12000), 'not closed');
      const last = q1('SELECT expected_cash, counted_cash, status FROM shifts ORDER BY opened_at DESC LIMIT 1');
      await A(openShifts() === 0 && last.status === 'closed' && last.expected_cash === 120 && last.counted_cash === 118, J(last));
      return 'المتوقع 120 والمعدود 118 (فرق −2)';
    });

    // ---------- العملاء والمصروفات ----------
    await T('العملاء: إضافة عميل وقيد وسداد وكشف حساب من الواجهة', async () => {
      await click('__pt.tab("العملاء")'); await count('table.qt tbody tr', 1);
      await click('__pt.btn("إضافة عميل")'); await A(await modal(), 'modal');
      await set('__pt.fld("الاسم")', 'عميل الواجهة'); await set('__pt.fld("الهاتف")', '01000000000'); await js('__pt.ok(); true');
      await A(await noModal(), 'saved');
      const c = q1('SELECT * FROM customers WHERE name = ?', 'عميل الواجهة');
      await A(!!c, 'customer not saved');
      await set('__pt.q("#p-erp .pqe-bar input.qi")', 'عميل الواجهة'); await sleep(900);
      const bal = () => q1('SELECT COALESCE(SUM(debit)-SUM(credit),0) AS v FROM customer_ledger WHERE customer_id = ?', c.id).v;
      await A(await click('__pt.rowBtn("قيد")'), 'no entry btn'); await A(await modal(), 'entry modal');
      await set('__pt.fld("المبلغ")', '500'); await js('__pt.ok(); true'); await A(await noModal(), 'entry saved');
      await A(bal() === 500, 'balance ' + bal());
      await A(await click('__pt.rowBtn("سداد")'), 'no pay btn'); await A(await modal(), 'pay modal');
      await set('__pt.fld("المبلغ")', '200'); await js('__pt.ok(); true'); await A(await noModal(), 'pay saved');
      await A(await click('__pt.rowBtn("كشف حساب")'), 'no ledger btn'); await A(await modal(), 'ledger modal');
      await A(await waitFor('__pt.qa("#p-erp .ov tbody tr").length === 2', 7000), 'ledger rows ' + await js('__pt.qa("#p-erp .ov tbody tr").length'));
      await A(bal() === 300, 'balance ' + bal());
      await js('__pt.close(); true');
      return c.code;
    });
    await T('المصروفات: حركة من الواجهة تُحفظ وتظهر في ملخص الفترة', async () => {
      await click('__pt.tab("المصروفات")'); await count('.pqe-kpi', 2); await sleep(600);
      const kpi = () => js('Number(document.querySelector("#p-erp .pqe-kpi b").textContent.replace(/[^0-9.]/g, ""))');
      const before = await kpi(), n0 = q1('SELECT COUNT(*) AS c FROM expenses WHERE deleted_at IS NULL').c;
      await click('__pt.btn("مصروف جديد")'); await A(await modal(), 'modal');
      await set('__pt.fld("المبلغ")', '75'); await set('__pt.fld("ملاحظة")', 'فحص واجهة'); await js('__pt.ok(); true'); await A(await noModal(), 'saved');
      await sleep(900);
      const after = await kpi();
      const e = q1('SELECT amount, note FROM expenses WHERE deleted_at IS NULL ORDER BY at DESC LIMIT 1');
      await A(e.amount === 75 && e.note === 'فحص واجهة' && q1('SELECT COUNT(*) AS c FROM expenses WHERE deleted_at IS NULL').c === n0 + 1 && Math.abs(after - before - 75) < 0.01, J({ before, after, e }));
      return before + ' → ' + after;
    });

    // ---------- التقارير والإعدادات والفروع ----------
    await T('التقارير: كل تقرير يُعرض من الواجهة ببياناته وبلا خطأ، وتقرير A4 يُطبع في الوضع الجاف', async () => {
      await click('__pt.tab("التقارير")'); await A(await count('.pqe-card .pqe-tab', 10), 'report tabs');
      // تقارير المطعم الجديدة مع القديمة
      const names = ['الربح', 'المخزون وقيمته', 'حركات المخزون', 'المشتريات', 'أرصدة الموردين', 'المصروفات', 'الورديات', 'الضريبة', 'أرصدة العملاء', 'المبيعات', 'هامش الربح لكل صنف', 'الاستهلاك والفرق', 'فروق الجرد', 'الهالك', 'الخصومات والإلغاءات'];
      const out = [];
      for (const r of names) {
        const errs = await errDelta(async () => { await A(await click('__pt.exact("#p-erp .pqe-card .pqe-tab", ' + J(r) + ')'), 'tab ' + r); await sleep(800); });
        await A(errs.length === 0, r + ': ' + errs.join(' | ').slice(0, 500));
        const hasRows = r === 'الضريبة' ? await js('__pt.qa("#p-erp .pqe-kpi").length === 3') : await js('__pt.qa("#p-erp table.qt tbody tr").length > 0');
        out.push((hasRows ? '+' : '∅') + r);
      }
      // المبيعات: مرشح صنف من نافذة الاختيار يقيس أسطر ذلك الصنف وحده (مجموعها = مجموع أسطره في القاعدة)
      await A((await js('__pt.qa("#p-erp .pqe-card .pqe-tab").length')) === 15, 'report tabs ' + await js('__pt.qa("#p-erp .pqe-card .pqe-tab").length'));
      await click('__pt.exact("#p-erp .pqe-card .pqe-tab", "المبيعات")'); await sleep(600);
      await A(await set('__pt.qa("#p-erp .pqe-bar select.qi")[1]', 'sale'), 'no type select'); await sleep(600);
      await click('__pt.q("#p-erp .pqe-bar button.qb .fa-filter")'); await A(await modal(), 'product picker');
      await scan('#p-erp .ov .pos-search input', '6221001');
      await A(await waitFor('__pt.qa("#p-erp .ov .gap .qb.sm").length >= 1', 7000), 'picker hits');
      await click('__pt.q("#p-erp .ov .gap .qb.sm")'); await A(await noModal(), 'picked'); await sleep(900);
      await A(/مياه معدنية/.test(await js('document.querySelector("#p-erp .pqe-bar button.qb .fa-filter").parentElement.textContent')), 'filter chip');
      const shown = JSON.parse(await js('JSON.stringify(__pt.qa("#p-erp table.qt tbody tr:not(.tot) td.n:last-child").map(function (e) { return e.textContent; }))'));
      const ms = new Date(); ms.setDate(1); ms.setHours(0, 0, 0, 0);
      const expT = q1("SELECT COALESCE(SUM(si.line_total),0) AS t FROM sale_items si JOIN sales s ON s.id = si.sale_id WHERE si.product_id = ? AND s.branch_id = ? AND s.status = 'paid' AND s.type = 'sale' AND s.at >= ?", P1(), await posBranch(), ms.getTime()).t; // التقرير بفرع الشريط العلوي
      const shownT = shown.reduce((s, x) => s + Number(String(x).replace(/[^0-9.]/g, '')), 0);
      await A(shown.length > 0 && Math.abs(shownT - expT) < 0.011, 'filtered total ' + shownT + ' vs db ' + expT);
      await set('__pt.qa("#p-erp .pqe-bar select.qi")[1]', ''); await sleep(500);
      // الطباعة تحمل البيانات فعلاً: خلايا الجدول المطبوع فيها قيم صفوف الشاشة لا فراغ
      await js('(function () { window.__printed = null; var o = PQERP.print; PQERP.print = function (k, h) { window.__printed = { k: k, h: h }; return o.apply(this, arguments); }; return true; })()');
      await sleep(700);
      const cells0 = JSON.parse(await js('JSON.stringify(__pt.qa("#p-erp table.qt tbody tr:first-child td").map(function (e) { return e.textContent.trim(); }))'));
      await click('__pt.exact("#p-erp .pqe-bar button.qb", "طباعة")'); await sleep(600); // زر «طباعة» بنصه (أول زر عادي في الشريط هو مرشح الصنف)
      const printed = JSON.parse(await js('JSON.stringify(window.__printed || {})'));
      await A(printed.k === 'report' && /<table>/.test(printed.h) && cells0.length >= 2 && printed.h.indexOf('<td') >= 0 && cells0.every(c => !c || printed.h.indexOf('>' + c.replace(/&/g, '&amp;').replace(/</g, '&lt;') + '<') >= 0), 'printed table lacks row values: ' + J(cells0) + ' ⟪' + String(printed.h || '').slice(0, 300) + '⟫');
      await A(/<td class="n">/.test(printed.h) && /class="tot"/.test(printed.h), 'numeric cells / total row missing in print');
      await js('delete window.__printed; true');
      // تصدير من أزرار الشاشة إلى مجلد الفحص: ملف Excel حقيقي (حزمة zip) وملف PDF
      const dir = path.join(require('os').tmpdir(), 'pq-erp-ui-export');
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {} fs.mkdirSync(dir, { recursive: true });
      const prevExp = process.env.PQ_ERP_EXPORT_DIR; process.env.PQ_ERP_EXPORT_DIR = dir;
      let xz = '', pdf = '';
      const waitFile = async (re) => { for (let i = 0; i < 80; i++) { const f = fs.readdirSync(dir).find(x => re.test(x)); if (f && fs.statSync(path.join(dir, f)).size > 0) return f; await sleep(250); } return null; };
      try {
        await click('__pt.q("#p-erp .pqe-bar button.qb.xs[title*=Excel]")');
        const xf = await waitFile(/\.xlsx$/i);
        await A(!!xf, 'xlsx not written: ' + fs.readdirSync(dir).join(','));
        await sleep(300);
        const xb = fs.readFileSync(path.join(dir, xf)); xz = xb.slice(0, 2).toString();
        await A(xz === 'PK' && xb.length > 1500 && /xl\/worksheets\/sheet1\.xml/.test(xb.toString('latin1')), 'xlsx content ' + xb.length);
        await click('__pt.q("#p-erp .pqe-bar button.qb.xs[title*=PDF]")');
        const pf = await waitFile(/\.pdf$/i);
        await A(!!pf, 'pdf not written: ' + fs.readdirSync(dir).join(','));
        await sleep(600);
        const pb = fs.readFileSync(path.join(dir, pf)); pdf = pb.slice(0, 5).toString();
        await A(pdf === '%PDF-' && pb.length > 800, 'pdf content ' + pb.length);
        await click('__pt.q("#p-erp .pqe-bar button.qb.xs[title*=CSV]")');
        const cf = await waitFile(/\.csv$/i);
        await A(!!cf, 'csv not written: ' + fs.readdirSync(dir).join(','));
        await sleep(300);
        const cb = fs.readFileSync(path.join(dir, cf));
        await A(cb.slice(0, 3).toString('hex') === 'efbbbf' && cb.length > 20 && /[\r\n]/.test(cb.toString('utf8').slice(3)), 'csv content ' + cb.length + ' ' + cb.slice(0, 3).toString('hex')); // BOM ليُقرأ بالعربية في Excel، وتحت الترويسة صف بيانات
      } finally { if (prevExp) process.env.PQ_ERP_EXPORT_DIR = prevExp; else delete process.env.PQ_ERP_EXPORT_DIR; try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {} }
      // الخصومات والإلغاءات: الملغاة بسببها وباسم من نفذها
      await click('__pt.exact("#p-erp .pqe-card .pqe-tab", "الخصومات والإلغاءات")'); await sleep(700);
      const disc = await js('document.querySelector("#p-erp .scr-reports, #p-erp").textContent');
      await A(/خطأ من الكاشير/.test(disc) && /فواتير ملغاة/.test(disc), 'voids not listed in discounts report');
      await click('__pt.exact("#p-erp .pqe-card .pqe-tab", "المبيعات")'); await sleep(500);
      const pr = await js('PQERP.print("report", PQERP.a4("تقرير الفحص", "فرعي", "<p>نص</p>"))');
      await A(pr === true, 'A4 print ' + pr);
      return out.join(' · ') + ' · مرشح الصنف ' + E2(shownT) + ' = القاعدة · Excel وPDF صحيحان';
    });
    await T('الإعدادات: تغيير يُحفظ في قاعدة النظام لا في إعدادات البرنامج، و«البيع يشترط وردية» يُنفَّذ في الكاشير', async () => {
      const s0 = J(db.getItem('pq5_s'));
      await click('__pt.tab("إعدادات ERP")'); await A(await count('.pqe-card', 5), 'cards'); await A(await count('.pqe-kpi', 6), 'stats');
      const tog = () => js('(function () { __pt.chk("البيع يشترط وردية").click(); return true; })()');
      await tog(); await sleep(200);
      await A(await click('__pt.btn("حفظ الإعدادات")'), 'no save btn'); await sleep(700);
      const v = JSON.parse(q1("SELECT value FROM erp_settings WHERE key = 'pos'").value);
      await A(v.requireShift === true && J(db.getItem('pq5_s')) === s0, J(v));
      await useMain();
      await click('__pt.tab("الكاشير")'); await A(await count('.tile', 1), 'tiles');
      await click('__pt.tile("مياه معدنية")'); await A(await count('table.ct tbody tr', 1), 'line');
      await click('__pt.q("#p-erp .keys .qb.p")'); await sleep(400);
      await A(await js('!__pt.md()'), 'pay modal opened without shift');
      await A(/وردية/.test(await toastEr()), 'no shift toast: ' + await toastEr());
      await click('__pt.q("#p-erp .keys .qb.d")');
      await click('__pt.tab("إعدادات ERP")'); await A(await count('.pqe-card', 5), 'cards');
      await tog(); await sleep(200); await A(await click('__pt.btn("حفظ الإعدادات")'), 'no save btn 2'); await sleep(700);
      await A(JSON.parse(q1("SELECT value FROM erp_settings WHERE key = 'pos'").value).requireShift === false, 'not restored');
      return 'pq5_s كما هو';
    });
    await T('الفروع والمستخدمون: إضافة فرع من الواجهة (بلا مهنة — الفروع مواقع مشتركة بين الأقسام) يظهر في قائمة الفروع العلوية', async () => {
      const n0 = q1('SELECT COUNT(*) AS c FROM branches WHERE deleted_at IS NULL').c;
      await click('__pt.tab("الفروع والمستخدمون")'); await count('table.qt tbody tr', 1);
      await click('__pt.btn("إضافة فرع")'); await A(await modal(), 'modal');
      await set('__pt.fld("اسم الفرع")', 'فرع الواجهة');
      await A(await js('!__pt.fld("مهنة الفرع")'), 'branch form must not have a profession field: ' + await diag());
      await js('__pt.ok(); true'); await A(await noModal(), 'saved');
      const b = q1('SELECT * FROM branches WHERE name = ?', 'فرع الواجهة');
      await A(b && !!b.id, 'not saved');
      await A(await waitFor('(document.querySelector("#p-erp .pqe-top select.pqe-branch") || { options: [] }).options.length >= ' + (n0 + 1), 7000), 'branch options');
      const soon = await js('(document.querySelector("#p-erp .pqe-soon") || { textContent: "" }).textContent');
      await A(!/الطاولات/.test(soon), 'soon chips must follow the open section only: ' + soon.slice(0, 100));
      return n0 + ' → ' + (n0 + 1) + ' فروع';
    });
    // ---------- مطاعم وكافيهات (مالك): تبويبات أدواتها وطاولاتها ووصفاتها، كاشير صالة وسفري وتوصيل، شاشة مطبخها ونافذتها، هالك ورصيد افتتاحي وأوامر شراء ----------
    const B_REST = q1("SELECT id FROM branches WHERE code = '03' AND deleted_at IS NULL").id;
    const SKU = (sku) => q1('SELECT id FROM products WHERE sku = ?', sku).id;
    const near = (a, b) => Math.abs(Number(a) - Number(b)) < 1e-6;
    const REST_TABS = ['لوحة المدير', 'الكاشير', 'الطاولات والطلبات', 'شاشة المطبخ', 'الأصناف', 'الوصفات والمنيو', 'المخزون', 'المشتريات', 'الورديات', 'العملاء', 'المصروفات', 'التقارير', 'الفروع والمستخدمون', 'إعدادات ERP'];
    const REST_NEED = { 'لوحة المدير': ['.pqe-kpi', 8], 'الكاشير': ['.tile', 1], 'الطاولات والطلبات': ['.tmap .tm', 3], 'شاشة المطبخ': ['.kds', 1], 'الأصناف': ['table.qt tbody tr', 1], 'الوصفات والمنيو': ['table.qt tbody tr', 1], 'المخزون': ['.pqe-kpi', 4], 'المشتريات': ['table.qt tbody tr', 1],
      'الورديات': ['.pqe-card', 1], 'العملاء': ['table.qt tbody tr', 1], 'المصروفات': ['.pqe-kpi', 2], 'التقارير': ['.pqe-card .pqe-tab', 10], 'الفروع والمستخدمون': ['table.qt tbody tr', 1], 'إعدادات ERP': ['.pqe-card', 5] };
    // قسم المطعم مفتوحاً على فرع المطعم — وأي نافذة تركها اختبار سابق مغلقة (لا تورّث حالتها لما بعدها)
    const useRest = async () => {
      for (let i = 0; i < 4 && (await js('!!__pt.md()')); i++) { await js('(function () { var m = __pt.md(); var x = m && m.querySelector(".md-x"); if (x) x.click(); return true; })()'); await sleep(350); }
      if ((await js('PQERP.S.profId')) !== 'restaurant') {
        await js('PQERP.setProf("restaurant"); true');
        await A(await waitFor('PQERP.S.profId === "restaurant" && !!__pt.q("#p-erp .pqe-prof") && !!__pt.q("#p-erp .pqe-tabs .pqe-tab")', 9000), 'restaurant section not opened');
      }
      if ((await posBranch()) !== B_REST) await A(await set('__pt.q("#p-erp .pqe-top select.pqe-branch")', B_REST), 'no branch select');
      await A((await posBranch()) === B_REST, 'restaurant branch not set');
      await cleanCart();
    };
    // قسم السوبر ماركت على الفرع الرئيسي ثانية (بقية الفحص فيه)
    const useMarket = async () => {
      if ((await js('PQERP.S.profId')) !== 'supermarket') {
        await js('PQERP.setProf("supermarket"); true');
        await A(await waitFor('PQERP.S.profId === "supermarket" && !!__pt.q("#p-erp .pqe-prof") && !!__pt.q("#p-erp .pqe-tabs .pqe-tab")', 9000), 'supermarket section not reopened');
      }
      await useMain();
    };
    // يلتقط سطر مستند بعد البحث: إما أُضيف مباشرة (باركود) أو من أول نتيجة بحث
    const pickLine = async () => {
      for (let i = 0; i < 30; i++) {
        if ((await js('__pt.qa("#p-erp .ov table.qt tbody tr").length')) >= 1) return true;
        if (await js('!!__pt.q("#p-erp .ov .gap .qb.sm")')) { await click('__pt.q("#p-erp .ov .gap .qb.sm")'); return true; }
        await sleep(200);
      }
      return false;
    };
    const PO_VIEW = '(/^أمر شراء /.test((__pt.md() && __pt.md().querySelector(".md-h b") || { textContent: "" }).textContent))';

    await T('المطاعم: القسم يفتح بأدواته — الطاولات والوصفات وشاشة المطبخ تبويبات عاملة بلا شارة «قريباً» — وكل شاشاته الأربعة عشر تُرسم ببياناتها وبلا خطأ', async () => {
      await useRest();
      await A(J(await tabs()) === J(REST_TABS), 'tabs: ' + J(await tabs()));
      const soon = await js('(document.querySelector("#p-erp .pqe-soon") || { textContent: "" }).textContent');
      await A(!soon || !/الطاولات|الوصفات|المطبخ|الأحجام|الإضافات/.test(soon), 'soon chips: ' + soon.slice(0, 100));
      for (const t of REST_TABS) {
        const errs = await errDelta(async () => {
          await A(await click('__pt.tab(' + J(t) + ')'), 'no tab ' + t);
          await count(...REST_NEED[t]);
          await sleep(900);
          const n = await js('__pt.qa(' + J('#p-erp ' + REST_NEED[t][0]) + ').length');
          await A(n >= REST_NEED[t][1], t + ' emptied after load: ' + n);
          await shot(t === 'الطاولات والطلبات' ? 'rest-tables' : (t === 'شاشة المطبخ' ? 'rest-kds' : (t === 'الوصفات والمنيو' ? 'rest-recipes' : 'rest-' + (SHOT_ID[t] || 'x'))));
        });
        await A(errs.length === 0, t + ': ' + errs.join(' | ').slice(0, 500));
      }
      await click('__pt.tab("لوحة المدير")');
      return REST_TABS.length + ' تبويباً';
    });
    await T('الطاولات: خريطة فرع المطعم بأقسام مطبخه وتصنيفاته، وإضافة طاولة من الشاشة تظهر في الخريطة وتُحذف ما دامت حرة', async () => {
      await useRest();
      await click('__pt.tab("الطاولات والطلبات")'); await A(await count('.tmap .tm', 3), 'map tables');
      await A(await has('__pt.exact("#p-erp .pqe-chip", "المشوي")') && await has('__pt.exact("#p-erp .pqe-chip", "مشروبات البار")'), 'station chips: ' + await diag());
      // تصنيف «مشروبات البار» مربوط بقسم مطبخه: طلباته تذهب إليه
      const picked = await js('(function () { var rs = __pt.qa("#p-erp table.qt tbody tr"); for (var i = 0; i < rs.length; i++) if (rs[i].children[0].textContent.trim() === "مشروبات البار") return rs[i].querySelector("select.qi").value; return "none"; })()');
      await A(picked === q1("SELECT id FROM stations WHERE name = 'مشروبات البار'").id, 'category station select: ' + picked);
      const n0 = q1('SELECT COUNT(*) AS c FROM tables WHERE deleted_at IS NULL').c;
      await click('__pt.exact("#p-erp .pqe-bar button", "طاولة")'); await A(await modal(), 'table modal');
      await set('__pt.fld("رقم أو اسم الطاولة")', '10'); await set('__pt.fld("عدد المقاعد")', '4');
      await js('__pt.ok(); true'); await A(await noModal(), 'saved');
      const tb = q1('SELECT * FROM tables WHERE name = ? AND branch_id = ? AND deleted_at IS NULL', '10', B_REST);
      await A(tb && tb.seats === 4 && !!tb.area_id && q1('SELECT COUNT(*) AS c FROM tables WHERE deleted_at IS NULL').c === n0 + 1, 'table not saved: ' + J(tb || {}));
      await A(await waitFor('__pt.qa("#p-erp .tmap .tm").length >= ' + (n0 + 1), 8000), 'map not updated');
      await shot('rest-tables');
      const del = await js('(function () { var a = __pt.qa("#p-erp .tmap .tm"); for (var i = 0; i < a.length; i++) if (a[i].querySelector("b").textContent.trim() === "10") { var b = a[i].querySelectorAll("button"); return b.length === 2 && !b[1].disabled ? (b[1].click(), true) : false; } return false; })()');
      await A(del, 'no delete button for the free table'); await A(await modal(), 'confirm');
      await js('__pt.ok(); true'); await sleep(800);
      await A(!!q1('SELECT deleted_at FROM tables WHERE id = ?', tb.id).deleted_at && q1('SELECT COUNT(*) AS c FROM tables WHERE deleted_at IS NULL').c === n0, 'table not removed');
      return 'الصالة: 3 طاولات · المشوي ومشروبات البار';
    });
    await T('الوصفات: محرر وصفة الحجم يفتح بمكوناته وتكلفته من أسعار شرائها، وتغيير الكمية يحدّث التكلفة ونسبة تكلفة الطعام، والحفظ يثبتها', async () => {
      await useRest();
      await click('__pt.tab("الوصفات والمنيو")'); await A(await count('table.qt tbody tr', 1), 'rows'); await sleep(500);
      const BURG = SKU('RS-BURG'), MEAT = SKU('RS-MEAT');
      const BIG = q1('SELECT s.id FROM product_sizes s WHERE s.product_id = ? AND s.name = ?', BURG, 'كبير').id;
      const rowB = '(function () { return Array.prototype.filter.call(__pt.qa("#p-erp table.qt tbody tr"), function (r) { return r.textContent.indexOf("RS-BURG") >= 0; })[0]; })()';
      await A(await js('(' + rowB + '.textContent.indexOf("عادي · كبير") >= 0) && (' + rowB + '.textContent.indexOf("64%") >= 0)'), 'sizes or food cost not listed: ' + await js(rowB + '.textContent'));
      await js(rowB + '.querySelectorAll("button")[0].click(); true'); await A(await modal(), 'pick modal');
      await A(await has('__pt.exact("#p-erp .ov .fm .qb", "حجم «كبير»")') && await has('__pt.exact("#p-erp .ov .fm .qb", "الوصفة الأساسية للصنف")') && await has('__pt.exact("#p-erp .ov .fm .qb", "إضافة «جبنة إضافية»")'), 'pick buttons: ' + await diag());
      await shot('rest-recipes-pick');
      await click('__pt.exact("#p-erp .ov .fm .qb", "حجم «كبير»")');
      await A(await waitFor('__pt.md() && __pt.qa("#p-erp .ov table.qt tbody tr").length === 2', 12000), 'recipe lines: ' + await js('(__pt.md() || { textContent: "" }).textContent.slice(0, 200)'));
      const kpis = () => js('JSON.stringify(__pt.qa("#p-erp .ov .pqe-kpi").map(function (k) { return k.querySelector("b").textContent.trim(); }))');
      const k0 = JSON.parse(await kpis());
      // 0.3 كجم × 300 + 3 × 2 = 96؛ نسبة تكلفة الطعام 96 ÷ 150 = 64%
      await A(k0.length === 3 && k0[0] === '96.00' && k0[1] === '150.00' && k0[2] === '64%', 'cost kpis: ' + J(k0));
      const unit = await js('JSON.stringify({ now: __pt.q("#p-erp .ov table.qt tbody tr:first-child select.qi").value, opts: Array.prototype.map.call(__pt.q("#p-erp .ov table.qt tbody tr:first-child select.qi").options, function (o) { return o.textContent.trim(); }) })');
      await A(/"now":"جرام"/.test(unit) && /0\.001/.test(unit), 'usage unit: ' + unit);
      await set('__pt.qa("#p-erp .ov table.qt tbody tr:first-child input.qi")[0]', '310'); await sleep(250);
      const k1 = JSON.parse(await kpis());
      // 0.31 × 300 = 93 + 6 = 99؛ 66%
      await A(k1[0] === '99.00' && k1[2] === '66%', 'cost kpis after: ' + J(k1));
      await shot('rest-recipe');
      await click('__pt.fbtn("حفظ الوصفة")'); await A(await noModal(), 'saved');
      const q1l = () => q1('SELECT rl.qty FROM recipe_lines rl JOIN recipes r ON r.id = rl.recipe_id WHERE r.product_id = ? AND r.size_id = ? AND rl.ingredient_id = ?', BURG, BIG, MEAT);
      await A(q1l().qty === 310, 'recipe not saved: ' + J(q1l()));
      // تُعاد كما كانت (بقية الفحص تحسب بها)
      await js(rowB + '.querySelectorAll("button")[0].click(); true'); await A(await modal(), 'pick modal 2');
      await click('__pt.exact("#p-erp .ov .fm .qb", "حجم «كبير»")');
      await A(await waitFor('__pt.md() && __pt.qa("#p-erp .ov table.qt tbody tr").length === 2', 12000), 'recipe lines 2');
      await set('__pt.qa("#p-erp .ov table.qt tbody tr:first-child input.qi")[0]', '300');
      await click('__pt.fbtn("حفظ الوصفة")'); await A(await noModal(), 'restored');
      await A(q1l().qty === 300, 'recipe not restored: ' + J(q1l()));
      return 'كبير: 96.00 (64%) ← 99.00 (66%) ثم أُعيدت';
    });
    let ORD = '', ORDN = '';
    await T('الكاشير (صالة): خريطة الطاولات تفتح طلباً لطاولة حرة، والصنف يُختار بحجمه وإضافته وملاحظته للمطبخ، وإرساله يظهر فوراً على شاشة المطبخ بقسم كل بند — والمخزون لا يُخصم قبل الدفع', async () => {
      await useRest();
      const BREAD = SKU('RS-BREAD'), MEAT = SKU('RS-MEAT'), COLA = SKU('RS-COLA'), BURG = SKU('RS-BURG');
      const BIG = q1('SELECT s.id FROM product_sizes s WHERE s.product_id = ? AND s.name = ?', BURG, 'كبير').id;
      const ADD = q1('SELECT a.id FROM product_addons a WHERE a.product_id = ?', BURG).id;
      const ST_BAR = q1("SELECT id FROM stations WHERE name = 'مشروبات البار'").id, ST_GRILL = q1("SELECT id FROM stations WHERE name = 'المشوي'").id;
      const qb = qty(BREAD, B_REST), qm = qty(MEAT, B_REST), qc = qty(COLA, B_REST), n0 = salesN();
      await click('__pt.tab("الكاشير")'); await A(await count('.tile', 1), 'tiles'); await sleep(500);
      await A(await has('__pt.exact("#p-erp .omodes button", "صالة")') && await has('__pt.exact("#p-erp .omodes button", "سفري")') && await has('__pt.exact("#p-erp .omodes button", "توصيل")') && await js('(document.querySelector("#p-erp .omodes button:last-child") || { textContent: "" }).textContent.trim().indexOf("الطلبات المفتوحة") === 0'), 'no restaurant modes bar: ' + await diag());
      await A(await has('__pt.tile("برجر لحم")') && await has('__pt.tile("كولا")') && await has('__pt.tile("وجبة برجر")'), 'restaurant tiles missing');
      await A(await js('!!__pt.tile("برجر لحم").querySelector(".tile-m") && !__pt.tile("كولا").querySelector(".tile-m")'), 'menu marker');
      // طاولة 2 حرة: لمسها يفتح طلب صالة باسمها
      await click('__pt.exact("#p-erp .omodes button", "صالة")'); await A(await modal(), 'table map');
      await A(await waitFor('__pt.qa("#p-erp .ov .tmap .tm").length >= 3', 9000) && await has('__pt.exact("#p-erp .ov .md-h b", "خريطة الطاولات")'), 'map: ' + await diag());
      await shot('rest-map');
      const freeN = await js('(function () { var a = __pt.qa("#p-erp .ov .tmap .tm"); var n = 0; for (var i = 0; i < a.length; i++) if (/حرة/.test(a[i].textContent)) n++; return n; })()');
      await A(freeN === 3, 'all tables must be free before the test: ' + freeN);
      await click('(function () { var a = __pt.qa("#p-erp .ov .tmap .tm"); for (var i = 0; i < a.length; i++) if (a[i].querySelector("b").textContent.trim() === "2") return a[i]; })()');
      await A(await waitFor('!!__pt.q("#p-erp .ord") && !__pt.md()', 9000), 'order panel: ' + await diag());
      const o = q1('SELECT id, number, type, status, table_id FROM orders ORDER BY opened_at DESC LIMIT 1');
      ORD = o.id; ORDN = o.number;
      await A(o.type === 'dine_in' && o.status === 'open' && o.table_id === q1("SELECT id FROM tables WHERE name = '2' AND deleted_at IS NULL").id, J(o));
      await A(/طاولة 2/.test(await js('document.querySelector("#p-erp .ord-h").textContent')), 'order header');
      // البرجر: الحجم إلزامي، ثم إضافة وملاحظة
      await click('__pt.tile("برجر لحم")'); await A(await modal(), 'modifier modal');
      await A(await js('__pt.fbtn("إضافة للسلة").disabled === true'), 'size must be required');
      await shot('rest-modifier');
      await click('__pt.exact("#p-erp .ov .gap .qb", "كبير · 150.00")');
      await click('__pt.exact("#p-erp .ov .gap .qb", "جبنة إضافية +15.00")');
      await set('__pt.md().querySelector("input[placeholder]")', 'بدون بصل — زيادة صلصة');
      await A(await js('__pt.fbtn("إضافة للسلة").disabled === false && /165\.00/.test(__pt.fbtn("إضافة للسلة").textContent)'), 'add button: ' + await js('__pt.fbtn("إضافة للسلة").textContent'));
      await click('__pt.fbtn("إضافة للسلة")'); await A(await noModal(), 'added'); await sleep(300);
      const modLine = await js('(document.querySelector("#p-erp .cart-mod") || { textContent: "" }).textContent');
      await A(/كبير/.test(modLine) && /جبنة إضافية/.test(modLine) && /بدون بصل/.test(modLine), 'cart mods line: ' + modLine);
      await click('__pt.tile("كولا")'); await A(await waitFor('__pt.qa("#p-erp table.ct tbody tr").length === 2 && !__pt.md()', 7000), 'cola line');
      await A(/190\.00/.test(await big()), 'cart total ' + await big());
      await shot('rest-pos');
      // إرسال للمطبخ
      await click('__pt.q("#p-erp .keys .qb.y.wide")');
      await A(await waitFor('__pt.qa("#p-erp table.ct tbody tr").length === 0 && !!__pt.q("#p-erp .ord") && !__pt.md()', 9000), 'not sent: ' + await diag());
      const its = ctx.d.prepare('SELECT i.product_id, i.qty, i.unit_price, i.size_id, i.addons, i.note, i.station_id, i.status FROM order_items i WHERE i.order_id = ? ORDER BY i.line').all(ORD);
      await A(q1('SELECT status FROM orders WHERE id = ?', ORD).status === 'sent' && its.length === 2 && its[0].product_id === BURG && its[0].unit_price === 165 && its[0].size_id === BIG && String(its[0].addons).indexOf(ADD) >= 0 && its[0].note === 'بدون بصل — زيادة صلصة' && its[0].station_id === ST_GRILL && its[1].product_id === COLA && its[1].unit_price === 25 && its[1].station_id === ST_BAR && salesN() === n0, J(its));
      await A(near(qty(BREAD, B_REST), qb) && near(qty(MEAT, B_REST), qm) && near(qty(COLA, B_REST), qc), 'stock moved before payment');
      // شاشة المطبخ: الطلب في عمود «جديد» ببنده وحجمه وإضافته وملاحظته وقسم كل بند
      await click('__pt.tab("شاشة المطبخ")');
      const CARD = '(function () { return Array.prototype.filter.call(__pt.qa("#p-erp .kds-card"), function (c) { return (c.querySelector(".kds-num") || { textContent: "" }).textContent.trim() === ' + J(ORDN) + '; })[0]; })()';
      await A(await waitFor('!!' + CARD, 12000), 'order not on the kitchen screen: ' + await diag());
      const cardTxt = await js(CARD + '.textContent');
      await A(/برجر لحم/.test(cardTxt) && /كبير/.test(cardTxt) && /جبنة إضافية/.test(cardTxt) && /بدون بصل/.test(cardTxt) && /كولا/.test(cardTxt) && /مشروبات البار/.test(cardTxt) && /المشوي/.test(cardTxt), 'card: ' + cardTxt.slice(0, 240));
      await A(await js(CARD + '.closest(".kds-col").querySelector(".kds-ch").textContent.indexOf("جديد") >= 0'), 'not in the new column');
      await A(await js('__pt.qa("#p-erp .kds-timer").length >= 1 && __pt.qa("#p-erp .kds-sel").length >= 1'), 'timers/filters');
      await shot('rest-kds');
      // بدء التحضير من اللوح: الطلب ينتقل إلى «قيد التحضير»
      await click(CARD + '.querySelector(".kds-act")');
      await A(await waitFor(CARD + ' && ' + CARD + '.closest(".kds-col").querySelector(".kds-ch").textContent.indexOf("قيد التحضير") >= 0', 12000), 'not moved to preparing: ' + await diag());
      await A(q1('SELECT status FROM orders WHERE id = ?', ORD).status === 'preparing', 'order status');
      return ORDN + ' على الشاشة بحجمه وإضافته وملاحظته';
    });
    await T('الكاشير (صالة): فاتورة مبدئية للعميل، ودفع البند المختار يخصم مكونات وصفته وحدها، ثم دفع الباقي يغلق الطلب ويحرر الطاولة — وسطر الفاتورة يحمل تكلفة وصفته', async () => {
      await useRest();
      const BREAD = SKU('RS-BREAD'), MEAT = SKU('RS-MEAT'), COLA = SKU('RS-COLA'), CHEESE = SKU('RS-CHZ'), BURG = SKU('RS-BURG');
      const BIG = q1('SELECT s.id FROM product_sizes s WHERE s.product_id = ? AND s.name = ?', BURG, 'كبير').id;
      const ADD = q1('SELECT a.id FROM product_addons a WHERE a.product_id = ?', BURG).id;
      const qb = qty(BREAD, B_REST), qm = qty(MEAT, B_REST), qc = qty(COLA, B_REST), qch = qty(CHEESE, B_REST), n0 = salesN();
      await click('__pt.tab("الكاشير")'); await A(await count('.tile', 1), 'tiles');
      await key('F6'); await A(await modal(), 'open orders');
      await A(await waitFor('__pt.qa("#p-erp .ov tbody tr").length === 1 && (document.querySelector("#p-erp .ov") || { textContent: "" }).textContent.indexOf(' + J(ORDN) + ') >= 0', 9000), 'open orders list: ' + await diag());
      await click('__pt.q("#p-erp .ov tbody .qb.xs.p")');
      await A(await waitFor('!!__pt.q("#p-erp .ord") && !__pt.md() && __pt.qa("#p-erp .ord-it").length === 2', 9000), 'order not restored: ' + await diag());
      await A(/قيد التحضير/.test(await js('document.querySelector("#p-erp .ord-h").textContent')) && /190\.00/.test(await js('document.querySelector("#p-erp .ord-t .acc").textContent')), 'status/unpaid');
      await shot('rest-order');
      // فاتورة مبدئية: معاينة على الشاشة قبل الدفع
      await click('__pt.q("#p-erp .ord-f .qb.w")'); await A(await modal(), 'precheck modal');
      await A(await waitFor('!!__pt.q("#p-erp .ov iframe")', 9000) && await has('__pt.exact("#p-erp .ov .md-h b", "فاتورة مبدئية")'), 'precheck iframe');
      await js('__pt.close(); true'); await A(await noModal(), 'precheck closed');
      // دفع المختار: البرجر وحده (الكولا تُترك لدفعة ثانية)
      const CHK = '#p-erp .ord-it input[type=checkbox]'; // بلا علامات اقتباس: القيمة تُمرَّر عبر JSON.stringify إلى الصفحة
      await A(await js('__pt.qa(' + J(CHK) + ').length === 2 && __pt.qa(' + J(CHK + ':checked') + ').length === 2'), 'items preselected');
      await js('__pt.qa(' + J(CHK) + ')[1].click(); true'); await sleep(300);
      await click('__pt.exact("#p-erp .ord-f button", "دفع المختار")'); await A(await modal(), 'pay modal');
      await A(/المختار من الطلب/.test(await js('document.querySelector("#p-erp .ov .done .muted").textContent')) && /165\.00/.test(await js('document.querySelector("#p-erp .ov .done .n").textContent')), 'pay modal amount');
      await js('__pt.ok(); true');
      await A(await waitFor('__pt.qa(' + J(CHK) + ').length === 1 && __pt.md() === null', 14000), 'partial payment: ' + await diag());
      const s1 = q1('SELECT id, total, status, approval_id FROM sales WHERE order_id = ? ORDER BY at ASC LIMIT 1', ORD);
      const li = q1('SELECT qty, unit_price, cost, size_id, addons FROM sale_items WHERE sale_id = ? AND product_id = ?', s1.id, BURG);
      // تكلفة السطر من وصفته: 96 (0.3 كجم لحم × 300 + 3 خبز × 2) + 9 (30 جرام جبنة × 300) = 105
      await A(s1.total === 165 && s1.status === 'paid' && li && li.unit_price === 165 && li.cost === 105 && li.size_id === BIG && String(li.addons).indexOf(ADD) >= 0 && salesN() === n0 + 1, J({ s1, li }));
      await A(near(qty(BREAD, B_REST), qb - 3) && near(qty(MEAT, B_REST), qm - 0.3) && near(qty(CHEESE, B_REST), qch - 0.03) && near(qty(COLA, B_REST), qc), 'recipe components not deducted correctly: bread ' + qty(BREAD, B_REST) + ' meat ' + qty(MEAT, B_REST) + ' cheese ' + qty(CHEESE, B_REST) + ' cola ' + qty(COLA, B_REST));
      await A(/25\.00/.test(await js('document.querySelector("#p-erp .ord-t .acc").textContent')) && !!q1('SELECT id FROM orders WHERE id = ? AND status <> ?', ORD, 'paid') && q1("SELECT COUNT(*) AS c FROM order_items WHERE order_id = ? AND sale_id IS NULL AND status <> 'cancelled'", ORD).c === 1, 'order must stay open with one unpaid item');
      // دفع الباقي: الطلب يغلق والطاولة تحرر
      await click('__pt.q("#p-erp .ord-f .qb.p")'); await A(await modal(), 'pay modal 2');
      await A(/25\.00/.test(await js('document.querySelector("#p-erp .ov .done .n").textContent')), 'rest amount');
      await js('__pt.ok(); true');
      await A(await waitFor('!!document.querySelector("#p-erp .done") && !__pt.md()', 14000), 'rest not paid: ' + await diag());
      await A(/تمت البيع/.test(await js('document.querySelector("#p-erp .done .b").textContent')), 'done panel');
      await A(q1('SELECT COUNT(*) AS c FROM sales WHERE order_id = ?', ORD).c === 2 && q1('SELECT status FROM orders WHERE id = ?', ORD).status === 'paid' && near(qty(COLA, B_REST), qc - 1) && near(qty(BREAD, B_REST), qb - 3) && salesN() === n0 + 2, 'final: cola ' + qty(COLA, B_REST) + ' sales ' + salesN());
      const map = JSON.parse(await callOk('restaurant.map', { branch_id: B_REST }, 'JSON.stringify(r.areas.reduce(function (s, a) { return s.concat(a.tables); }, []).filter(function (t) { return t.name === "2"; })[0].status)'));
      await A(map === 'free', 'table 2 status ' + map);
      await click('__pt.btn("فاتورة جديدة")');
      return 'دفعتان: 165 ثم 25 — الطاولة حرة';
    });
    await T('الكاشير (سفري وتوصيل): طلب سفري يُرسل ثم يُدفع لاحقاً من «الطلبات المفتوحة»، وطلب توصيل يُرفض بلا عميل وهاتف، ورسوم التوصيل تدخل في فاتورته', async () => {
      await useRest();
      const COLA = SKU('RS-COLA'), FRIES = SKU('RS-FRIES');
      const qc = qty(COLA, B_REST), qf = qty(FRIES, B_REST), n0 = salesN();
      await click('__pt.tab("الكاشير")'); await A(await count('.tile', 1), 'tiles');
      // سفري: إرسال ثم دفع لاحقاً
      await click('__pt.exact("#p-erp .omodes button", "سفري")'); await sleep(300);
      await A(await js('/سفري/.test(document.querySelector("#p-erp .omodes button.on").textContent) && !!__pt.q("#p-erp .keys .qb.y.wide") && !__pt.q("#p-erp .keys .qb.w")'), 'takeaway mode (no hold button)');
      await click('__pt.tile("كولا")'); await A(await count('table.ct tbody tr', 1), 'line');
      await click('__pt.q("#p-erp .keys .qb.y.wide")');
      const tk = q1("SELECT id, number, status FROM orders WHERE type = 'takeaway' ORDER BY opened_at DESC LIMIT 1");
      await A(await waitFor('__pt.qa("#p-erp table.ct tbody tr").length === 0 && !!__pt.q("#p-erp .ord")', 9000) && tk.status === 'sent', 'takeaway not sent: ' + await diag() + ' ' + J(tk));
      await key('F6'); await A(await modal(), 'open orders');
      await A(await waitFor('__pt.qa("#p-erp .ov tbody tr").length === 1', 9000) && (await js('document.querySelector("#p-erp .ov").textContent')).indexOf(tk.number) >= 0, 'takeaway not in open orders: ' + await diag());
      await shot('rest-open-orders');
      await js('__pt.close(); true'); await A(await noModal(), 'closed');
      // توصيل: بلا عميل وهاتف لا تُنشأ
      await click('__pt.exact("#p-erp .omodes button", "توصيل")'); await sleep(300);
      await A(await js('!!__pt.q("#p-erp .pos-hd .fm .c4 input.qi")'), 'delivery form');
      await click('__pt.tile("بطاطس مقلية")'); await A(await count('table.ct tbody tr', 1), 'line');
      await click('__pt.q("#p-erp .keys .qb.p.wide")'); await sleep(500);
      await A(await js('!__pt.md()') && /اسم العميل وهاتفه/.test(await toastEr()), 'delivery without customer: ' + await toastEr());
      await set('__pt.qa("#p-erp .pos-hd .fm .c4 input.qi")[0]', 'عميل توصيل الواجهة');
      await set('__pt.qa("#p-erp .pos-hd .fm .c4 input.qi")[1]', '01009990000');
      await set('__pt.qa("#p-erp .pos-hd .fm .c4 input.qi")[2]', '30');
      await set('__pt.q("#p-erp .pos-hd .fm .c12 input.qi")', '15 شارع النيل');
      await A(/70\.00/.test(await big()), 'total with delivery fee: ' + await big());
      await shot('rest-delivery');
      await click('__pt.q("#p-erp .keys .qb.p.wide")'); await A(await modal(), 'pay modal');
      await A(/70\.00/.test(await js('document.querySelector("#p-erp .ov .done .n").textContent')) && /شاملاً رسوم التوصيل/.test(await js('document.querySelector("#p-erp .ov").textContent')), 'pay modal (fee with this payment)');
      await js('__pt.ok(); true');
      await A(await waitFor('!!document.querySelector("#p-erp .done") && !__pt.md()', 14000), 'no done: ' + await diag());
      const dv = q1("SELECT id, status, type, customer_name, customer_phone, address, delivery_fee FROM orders WHERE type = 'delivery' ORDER BY opened_at DESC LIMIT 1");
      const dvS = q1('SELECT id, total, delivery_fee FROM sales WHERE order_id = ?', dv.id); // اسم عميل التوصيل وباقاته على سجل الطلب لا على الفاتورة
      await A(dv.status === 'paid' && dv.customer_name === 'عميل توصيل الواجهة' && dv.customer_phone === '01009990000' && dv.address === '15 شارع النيل' && dv.delivery_fee === 30 && dvS && dvS.total === 70 && dvS.delivery_fee === 30 && near(qty(FRIES, B_REST), qf - 1) && salesN() === n0 + 1, J({ dv, dvS }));
      await click('__pt.btn("فاتورة جديدة")');
      // السفري يُدفع لاحقاً من الطلبات المفتوحة
      await key('F6'); await A(await modal(), 'open orders 2');
      await click('__pt.q("#p-erp .ov tbody .qb.xs.p")');
      await A(await waitFor('!!__pt.q("#p-erp .ord") && !__pt.md() && __pt.qa("#p-erp .ord-it").length === 1', 9000), 'takeaway not restored');
      await click('__pt.q("#p-erp .ord-f .qb.p")'); await A(await modal(), 'pay modal 2');
      await js('__pt.ok(); true');
      await A(await waitFor('!!document.querySelector("#p-erp .done") && !__pt.md()', 14000), 'takeaway not paid: ' + await diag());
      const tkS = q1('SELECT total FROM sales WHERE order_id = ?', tk.id);
      await A(q1('SELECT status FROM orders WHERE id = ?', tk.id).status === 'paid' && tkS && tkS.total === 25 && near(qty(COLA, B_REST), qc - 1) && salesN() === n0 + 2, J({ tk, tkS }));
      await click('__pt.btn("فاتورة جديدة")');
      await A(JSON.parse(await callOk('orders.list', { branch_id: B_REST, business_type: 'restaurant' }, 'r.total')) === 0, 'open orders must be empty');
      return 'توصيل 70 (منها 30 رسوماً) وسفري 25 لاحقاً';
    });
    await T('الكاشير (صالة): تقسيم الفاتورة بالتساوي — كل قسم يُدفع بطريقته وعلى حدة (ولو كان الطلب بنداً واحداً بكمية أكثر)، وبينهما يظهر غير المدفوع ما بقي، وبآخر قسم يغلق الطلب وتحرر الطاولة', async () => {
      await useRest();
      const n0 = salesN();
      await click('__pt.tab("الكاشير")'); await A(await count('.tile', 1), 'tiles');
      await click('__pt.exact("#p-erp .omodes button", "صالة")'); await A(await modal(), 'table map');
      await A(await waitFor('__pt.qa("#p-erp .ov .tmap .tm").length >= 3', 9000), 'map: ' + await diag());
      await click('(function () { var a = __pt.qa("#p-erp .ov .tmap .tm"); for (var i = 0; i < a.length; i++) if (a[i].querySelector("b").textContent.trim() === "3" && /حرة/.test(a[i].textContent)) return a[i]; })()');
      await A(await waitFor('!!__pt.q("#p-erp .ord") && !__pt.md()', 9000), 'order panel: ' + await diag());
      const o = q1('SELECT id FROM orders ORDER BY opened_at DESC LIMIT 1').id;
      await click('__pt.tile("كولا")'); await sleep(400); await click('__pt.tile("كولا")'); await A(/50\.00/.test(await big()), 'cart ' + await big());
      await click('__pt.q("#p-erp .keys .qb.y.wide")');
      await A(await waitFor('__pt.qa("#p-erp table.ct tbody tr").length === 0 && /أُرسل/.test((__pt.q("#p-erp .ord-h") || { textContent: "" }).textContent)', 9000), 'not sent: ' + await diag());
      await A(await has('__pt.exact("#p-erp .ord-f button", "تقسيم بالتساوي…")', 6000), 'no split button for a single-line order: ' + await diag());
      await click('__pt.exact("#p-erp .ord-f button", "تقسيم بالتساوي…")'); await A(await modal(), 'split ask');
      await A(await has('__pt.exact("#p-erp .ov .md-h b", "تقسيم الفاتورة بالتساوي")', 4000), 'split title');
      await set('__pt.md().querySelector("input.qi")', '2'); await click('__pt.fbtn("دفع القسم الأول")');
      await A(await waitFor('!!__pt.q("#p-erp .ov .done .n")', 8000) && /قسط 1 من 2/.test(await js('document.querySelector("#p-erp .ov .done .muted").textContent')) && /25\.00/.test(await js('document.querySelector("#p-erp .ov .done .n").textContent')), 'first share: ' + await diag());
      await js('__pt.ok(); true');
      await A(await waitFor('!__pt.md() && !!__pt.q("#p-erp .ord")', 14000) && /1 \/ 2/.test(await js('document.querySelector("#p-erp .ord-t").textContent')) && /25\.00/.test(await js('document.querySelector("#p-erp .ord-t .acc").textContent')), 'order must stay open with split 1 of 2 and 25.00 left: ' + await diag());
      const s1 = q1('SELECT total FROM sales WHERE order_id = ? ORDER BY at ASC LIMIT 1', o);
      await A(s1 && s1.total === 25 && q1('SELECT status FROM orders WHERE id = ?', o).status !== 'paid', J(s1));
      await A(await has('__pt.exact("#p-erp .ord-f button", "دفع الجزء التالي F8")', 6000) && !(await has('__pt.exact("#p-erp .ord-f button", "تقسيم بالتساوي…")', 500)), 'next-share button / split started: ' + await diag());
      await click('__pt.exact("#p-erp .ord-f button", "دفع الجزء التالي F8")');
      await A(await waitFor('!!__pt.q("#p-erp .ov .done .n")', 8000) && /قسط 2 من 2/.test(await js('document.querySelector("#p-erp .ov .done .muted").textContent')) && /25\.00/.test(await js('document.querySelector("#p-erp .ov .done .n").textContent')), 'second share: ' + await diag());
      await js('__pt.ok(); true');
      await A(await waitFor('!!document.querySelector("#p-erp .done") && !__pt.md()', 14000), 'not closed: ' + await diag());
      await A(q1('SELECT COUNT(*) AS c FROM sales WHERE order_id = ?', o).c === 2 && q1('SELECT status FROM orders WHERE id = ?', o).status === 'paid' && salesN() === n0 + 2, 'final sales ' + salesN());
      const map3 = JSON.parse(await callOk('restaurant.map', { branch_id: B_REST }, 'JSON.stringify(r.areas.reduce(function (s, a) { return s.concat(a.tables); }, []).filter(function (t) { return t.name === "3"; })[0].status)'));
      await A(map3 === 'free', 'table 3 ' + map3);
      await click('__pt.btn("فاتورة جديدة")');
      return 'قسمان: 25 ثم 25 — الطاولة حرة';
    });
    await T('شاشة المطبخ المنفصلة: نافذة من الجهاز نفسه (لشاشة ثانية) تستقبل الطلب فور إرساله وتغيّر حالته وتصفّي بقسم المطبخ — بجلسة من فتحها وبلا وصول للقاعدة؛ وإلغاء طلب أُرسل يختفي به من الشاشة', async () => {
      await useRest();
      const COLA = SKU('RS-COLA'), qc = qty(COLA, B_REST), sales0 = salesN();
      const ST_BAR = q1("SELECT id FROM stations WHERE name = 'مشروبات البار'").id, ST_GRILL = q1("SELECT id FROM stations WHERE name = 'المشوي'").id;
      const prevHeadless = process.env.PQ_ERP_HEADLESS;
      process.env.PQ_ERP_HEADLESS = '1';
      let kw = null, o = null, pushMs = 0;
      try {
        await click('__pt.tab("شاشة المطبخ")'); await A(await count('.kds', 1), 'kds tab');
        await A(await has('__pt.exact("#p-erp .kds-tools button", "فتح في نافذة منفصلة")'), 'no detach button');
        const n0 = BrowserWindow.getAllWindows().length;
        await click('__pt.exact("#p-erp .kds-tools button", "فتح في نافذة منفصلة")');
        for (let i = 0; i < 80 && !kw; i++) { kw = BrowserWindow.getAllWindows().find(w => w !== win && !w.isDestroyed() && /kds\.html/.test(w.webContents.getURL())) || null; if (!kw) await sleep(250); }
        await A(!!kw && BrowserWindow.getAllWindows().length === n0 + 1, 'kds window not opened');
        const kj = (code) => kw.webContents.executeJavaScript(code);
        await A(await (async () => { for (let i = 0; i < 80; i++) { try { if (await kj('!!(window.pqKds && document.querySelectorAll("#p-erp .kds-col").length === 3)')) return true; } catch (_) {} await sleep(250); } return false; })(), 'kds page not rendered');
        // جسر النافذة أصغر ما تحتاجه: لا أمر عام (لا PQERP.call) ولا وصول للقاعدة ولا require
        const surface = await kj('JSON.stringify({ call: window.PQERP ? typeof window.PQERP.call : "none", req: typeof window.require, keys: Object.keys(window.pqKds || {}) })');
        await A(/"call":"undefined"/.test(surface) && /"req":"undefined"/.test(surface) && /state/.test(surface) && /act/.test(surface) && /conf/.test(surface) && /close/.test(surface), 'kds bridge surface: ' + surface);
        const conf = await kj('window.pqKds.conf()');
        await A(conf && conf.ok && conf.data.canAct === true && conf.data.lang === 'ar' && Array.isArray(conf.data.branches) && (conf.data.branches.length >= 2), 'conf: ' + J(conf).slice(0, 200));
        // طلب سفري جديد من الكاشير
        await click('__pt.tab("الكاشير")'); await A(await count('.tile', 1), 'tiles');
        await click('__pt.exact("#p-erp .omodes button", "سفري")'); await sleep(300);
        await click('__pt.tile("كولا")'); await A(await count('table.ct tbody tr', 1), 'line');
        await click('__pt.q("#p-erp .keys .qb.y.wide")');
        o = q1("SELECT id, number, status FROM orders WHERE type = 'takeaway' ORDER BY opened_at DESC LIMIT 1");
        await A(await waitFor('__pt.qa("#p-erp table.ct tbody tr").length === 0 && !!__pt.q("#p-erp .ord")', 9000) && o.status === 'sent', 'order not sent ' + J(o));
        // دُفعت حالته إلى النافذة فوراً (في ثوانٍ، لا بانتظار استعلامها الدوري)
        const t0 = Date.now();
        const NUM = '(function () { var a = document.querySelectorAll("#p-erp .kds-num"); for (var i = 0; i < a.length; i++) if (a[i].textContent.trim() === ' + J(o.number) + ') return a[i].closest(".kds-card"); return null; })()';
        const shown = await (async () => { for (let i = 0; i < 16; i++) { try { if (await kj('!!' + NUM)) return true; } catch (_) {} await sleep(250); } return false; })();
        pushMs = Date.now() - t0;
        await A(shown, 'order not pushed to the kitchen window');
        await A(await kj(NUM + '.closest(".kds-col").querySelector(".kds-ch").textContent.indexOf("جديد") >= 0'), 'not in the new column of the window');
        // فعل من النافذة: بدء التحضير بجلسة من فتحها، ويُسجَّل باسمه
        const act = await kj('window.pqKds.act("start", { order_id: ' + J(o.id) + ' })');
        await A(act && act.ok === true && q1('SELECT status FROM orders WHERE id = ?', o.id).status === 'preparing' && (q1('SELECT by FROM audit_log WHERE action = ? AND entity_id = ?', 'kds.preparing', o.id) || {}).by === null, 'act: ' + J(act).slice(0, 200)); // بجلسة من فتحها (المالك بلا مستخدم: by = null)
        await A(await (async () => { for (let i = 0; i < 40; i++) { try { if (await kj(NUM + ' && ' + NUM + '.closest(".kds-col").querySelector(".kds-ch").textContent.indexOf("قيد التحضير") >= 0')) return true; } catch (_) {} await sleep(250); } return false; })(), 'kds window not refreshed after act');
        // تصفية بقسم المطبخ: قسم المشوي لا يعرض بند المشروبات، وقسم البار يعرضه
        await kj('window.pqKds.filter({ station_id: ' + J(ST_GRILL) + ' }); true'); await sleep(800);
        await A(await kj('!' + NUM), 'grill station must not show a bar item');
        await kj('window.pqKds.filter({ station_id: ' + J(ST_BAR) + ' }); true'); await sleep(800);
        await A(await kj('!!' + NUM), 'bar station must show it');
        await kj('window.pqKds.filter({}); true'); await sleep(500);
        // أفعال لا تخصها تُرفض
        const bad = await kj('window.pqKds.act("noop", {})');
        await A(!bad || bad.ok === false, 'unknown act accepted: ' + J(bad).slice(0, 120));
        kj('window.pqKds.close(); true').catch(() => {}); // لا يُنتظر رده: النافذة تُغلق بالرسالة نفسها فقد لا ترد قبل أن تزول
        await A(await (async () => { for (let i = 0; i < 40; i++) { if (kw.isDestroyed()) return true; await sleep(250); } return false; })(), 'kds window not closed');
      } finally {
        if (prevHeadless) process.env.PQ_ERP_HEADLESS = prevHeadless; else delete process.env.PQ_ERP_HEADLESS;
        if (kw && !kw.isDestroyed()) { try { kw.destroy(); } catch (_) {} }
      }
      // إلغاء الطلب بعد إرساله: بسببه — ويختفي من شاشة المطبخ
      await A(o && !!o.id && !!(await js('__pt.q("#p-erp .ord")')), 'order panel: ' + await diag());
      await click('__pt.q("#p-erp .ord-f .qb.d")'); await A(await modal(), 'cancel modal');
      await A(await has('__pt.exact("#p-erp .ov .md-h b", "إلغاء الطلب")'), 'cancel modal title: ' + await diag());
      await click('__pt.fbtn("إلغاء")'); await sleep(400);
      await A(await js('!!__pt.md()') && /سبب الإلغاء/.test(await toastEr()), 'cancel without reason: ' + await toastEr());
      await set('__pt.md().querySelector("input.qi")', 'عميل تراجع');
      await click('__pt.fbtn("إلغاء")');
      await A(await waitFor('!__pt.md() && !__pt.q("#p-erp .ord")', 9000), 'order not cancelled: ' + await diag());
      const cx = q1('SELECT status, cancel_reason, cancelled_by FROM orders WHERE id = ?', o.id);
      // الطلب كان قد بدأ تحضيره من النافذة: إلغاؤه يسجّل بندَه هالكاً بسببه (الكولا صنف يُباع كما هو)
      const wx = q1('SELECT reason, note FROM wastes ORDER BY at DESC LIMIT 1');
      await A(cx.status === 'cancelled' && cx.cancel_reason === 'عميل تراجع' && cx.cancelled_by === null && wx.reason === 'order_cancel' && /عميل تراجع/.test(wx.note) && near(qty(COLA, B_REST), qc - 1) && salesN() === sales0, J({ cx, wx, cola: qty(COLA, B_REST) }));
      await click('__pt.tab("شاشة المطبخ")');
      await A(await waitFor('__pt.qa("#p-erp .kds-card").length === 0', 12000), 'cancelled order still on the kitchen screen: ' + await js('document.querySelector("#p-erp .kds").textContent.slice(0, 200)'));
      return 'وصل الطلب للنافذة في ' + pushMs + ' ملي ثانية';
    });
    await T('المخزون (مطعم): تنبيه الأصناف بلا تتبع والمحضَّرة بلا وصفة و«إظهار بلا تتبع»، وتبويب الهالك يسجّل هالكاً بسببه وينقص المخزون، ورصيد افتتاحي يُدخل صنفاً لم يتحرك', async () => {
      await useRest();
      const ONION = SKU('RS-ONION'), qo = qty(ONION, B_REST), w0 = q1('SELECT COUNT(*) AS c FROM wastes').c;
      await click('__pt.tab("المخزون")'); await A(await count('.pqe-kpi', 4), 'kpis'); await sleep(500);
      // «لماذا لا يظهر الرصيد»: الأصناف المطفأة من التتبع معدودة ومنبَّه بها
      const notice = await js('Array.prototype.map.call(__pt.qa("#p-erp .pqe-chip.warn"), function (e) { return e.textContent; }).join(" | ")');
      await A(/بلا تتبع المخزون/.test(notice), 'untracked notice missing: ' + await diag());
      await A(await js('Array.prototype.every.call(__pt.qa("#p-erp table.qt tbody tr"), function (r) { return !/برجر لحم/.test(r.textContent); })'), 'made item must not be listed as tracked');
      await click('__pt.chk("إظهار بلا تتبع")');
      await A(await waitFor('Array.prototype.some.call(__pt.qa("#p-erp table.qt tbody tr"), function (r) { return /برجر لحم/.test(r.textContent) && /بلا تتبع/.test(r.textContent); })', 9000), 'untracked made item not shown: ' + await diag());
      await shot('rest-stock');
      await click('__pt.chk("إظهار بلا تتبع")'); await sleep(700);
      await A(await js('Array.prototype.every.call(__pt.qa("#p-erp table.qt tbody tr"), function (r) { return !/برجر لحم/.test(r.textContent); })'), 'toggle back');
      // الهالك بسببه وملاحظته
      await click('__pt.exact("#p-erp .pqe-sub button", "الهالك")'); await sleep(600);
      const rowsBefore = await js('__pt.qa("#p-erp table.qt tbody tr").length');
      await click('__pt.exact("#p-erp .pqe-bar button", "تسجيل هالك")'); await A(await modal(), 'waste modal');
      const reasonOpts = await js('JSON.stringify(Array.prototype.map.call(__pt.qa("#p-erp .ov select.qi")[1].options, function (o) { return o.textContent.trim(); }))');
      await A(/تلف/.test(reasonOpts) && /انتهاء صلاحية/.test(reasonOpts) && /أخرى/.test(reasonOpts), 'waste reasons: ' + reasonOpts);
      await set('__pt.qa("#p-erp .ov select.qi")[1]', 'expired');
      await set('__pt.fld("ملاحظة")', 'كيس في الثلاجة رقم 2');
      await scan('#p-erp .ov .pos-search input', 'بصل');
      await A(await pickLine() && await waitFor('__pt.qa("#p-erp .ov table.qt tbody tr").length === 1', 6000), 'line not added');
      await set('__pt.qa(' + J(LINE_INPUTS) + ')[0]', '0.5');
      await js('__pt.ok(); true'); await A(await noModal(), 'waste saved'); await sleep(800);
      const w = q1('SELECT * FROM wastes ORDER BY at DESC LIMIT 1');
      // المالك هنا بلا مستخدم للبرنامج: لا اسم يُسجَّل باسمه (w.by = null)
      await A(w.reason === 'expired' && w.note === 'كيس في الثلاجة رقم 2' && near(w.cost_total, 2.5) && w.by === null && w.branch_id === B_REST && near(qty(ONION, B_REST), qo - 0.5) && q1('SELECT COUNT(*) AS c FROM wastes').c === w0 + 1 && (await js('__pt.qa("#p-erp table.qt tbody tr").length')) >= rowsBefore + 1 && (await js('document.querySelector("#p-erp table.qt tbody").textContent')).indexOf('كيس في الثلاجة رقم 2') >= 0, J(w));
      // رصيد افتتاحي لصنف لم يتحرك في الفرع: كمية وتكلفة
      const np = JSON.parse(await callOk('catalog.save', { name: 'صنف افتتاحي للفحص', sku: 'RS-OPEN-UI', unit: 'قطعة', price: 20, cost: 10, business_type: 'restaurant', track_stock: 1 }, 'JSON.stringify(r)'));
      await A(/^[a-z0-9-]{20,}$/.test(np.id || ''), 'product not created: ' + J(np).slice(0, 120));
      try {
        await click('__pt.exact("#p-erp .pqe-sub button", "الأرصدة")'); await sleep(400);
        await click('__pt.exact("#p-erp .pqe-bar button", "رصيد افتتاحي")'); await A(await modal(), 'opening modal');
        await scan('#p-erp .ov .pos-search input', 'RS-OPEN-UI');
        await A(await pickLine() && await waitFor('__pt.qa("#p-erp .ov table.qt tbody tr").length === 1', 6000), 'opening line');
        await set('__pt.qa(' + J(LINE_INPUTS) + ')[0]', '5');
        await set('__pt.qa(' + J(LINE_INPUTS) + ')[1]', '10');
        await js('__pt.ok(); true'); await A(await noModal(), 'opening saved'); await sleep(800);
        await A(near(qty(np.id, B_REST), 5), 'opening qty ' + qty(np.id, B_REST));
        await A(await js('Array.prototype.some.call(__pt.qa("#p-erp table.qt tbody tr"), function (r) { return /صنف افتتاحي للفحص/.test(r.textContent) && /50\.00/.test(r.textContent); })'), 'opening item not valued in balances');
        // الحركات: سبب الافتتاح وسبب الهالك معروضان
        await openStock('الحركات'); await sleep(600);
        const tags = await js('Array.prototype.map.call(__pt.qa("#p-erp table.qt tbody tr td:nth-child(4) .tag"), function (e) { return e.textContent.trim(); }).join(" | ")');
        await A(/افتتاح/.test(tags) && /هالك/.test(tags), 'move reasons: ' + tags.slice(0, 160));
      } finally {
        await callOk('stock.adjust', { branch_id: B_REST, items: [{ product_id: np.id, qty: -5 }], note: 'إخلاء بعد الفحص' }, 'true');
        await callOk('catalog.remove', { id: np.id }, 'true');
      }
      await A(!!q1('SELECT deleted_at FROM products WHERE id = ?', np.id).deleted_at, 'probe product not removed');
      return 'هالك 0.5 كجم بصل (2.50) وافتتاحي 5 × 10';
    });
    await T('أوامر الشراء (مطعم): من النواقص بكمية تبلغ ضعف الحد، ثم الإرسال للمورد واستلام جزء يفتح فاتورة شراء، ثم الإغلاق بما استُلم — وأمر بوحدة شراء (كيس = 25 كجم) يُستلم بكميته الأساس', async () => {
      await useRest();
      const ONION = SKU('RS-ONION'), MEAT = SKU('RS-MEAT'), qo0 = qty(ONION, B_REST), qm0 = qty(MEAT, B_REST);
      const SUP = q1("SELECT id FROM suppliers WHERE name = 'مورد المطعم'").id;
      // البصل تحت حده الأدنى (5): رصيده 2
      await callOk('stock.adjust', { branch_id: B_REST, items: [{ product_id: ONION, qty: 2 - qo0 }], note: 'تقصير للفحص' }, 'true');
      const p0 = q1('SELECT COUNT(*) AS c FROM purchase_orders').c, i0 = q1('SELECT COUNT(*) AS c FROM purchases').c;
      await click('__pt.tab("المشتريات")'); await count('table.qt tbody tr', 1);
      await click('__pt.exact("#p-erp .pqe-sub button", "أوامر الشراء")'); await sleep(600);
      await click('__pt.exact("#p-erp .pqe-bar button", "من النواقص")'); await A(await modal(), 'new PO modal');
      await A(await waitFor('__pt.qa("#p-erp .ov table.qt tbody tr").length >= 1', 9000), 'suggested lines');
      const sugg = await js('JSON.stringify(__pt.qa("#p-erp .ov table.qt tbody tr").map(function (r) { return r.textContent; }))');
      const suggQty = await js('(__pt.q("#p-erp .ov table.qt tbody tr:first-child input.qi") || { value: "" }).value');
      await A(/بصل/.test(sugg) && suggQty === '8' && (await js('__pt.qa("#p-erp .ov table.qt tbody tr").length')) === 1, 'suggestion: ' + sugg.slice(0, 200) + ' qty ' + suggQty); // البصل وحده تحت حده (5): ضعف الحد − الرصيد = 8
      await js('__pt.ok(); true'); // حفظ الأمر
      await A(await waitFor(PO_VIEW, 9000), 'PO not saved: ' + await diag());
      const po = q1('SELECT id, number, status FROM purchase_orders ORDER BY at DESC LIMIT 1');
      await A(po.status === 'open' && q1('SELECT COUNT(*) AS c FROM purchase_orders').c === p0 + 1 && q1('SELECT qty FROM purchase_order_items WHERE po_id = ?', po.id).qty === 8, J(po));
      await shot('rest-po');
      // مورد وملاحظة قبل الإرسال
      await click('__pt.fbtn("تعديل")'); await sleep(500); await A(await modal() && !(await js(PO_VIEW)), 'edit modal');
      await set('__pt.fld("المورد")', SUP); await set('__pt.fld("ملاحظة")', 'توريد الأسبوع من الواجهة');
      await click('__pt.fbtn("حفظ الأمر")');
      await A(await waitFor(PO_VIEW, 9000), 'view modal after edit');
      await A(q1('SELECT supplier_id, note FROM purchase_orders WHERE id = ?', po.id).supplier_id === SUP, 'supplier not saved');
      await click('__pt.fbtn("إرسال للمورد")');
      await A(await waitFor('/رسل/.test(__pt.md().textContent)', 9000) && q1('SELECT status FROM purchase_orders WHERE id = ?', po.id).status === 'sent', 'not sent');
      // استلام 5 فقط: فاتورة شراء بقيمتها والمتبقي في الأمر
      await click('__pt.fbtn("استلام")'); await A(await modal() && !(await js(PO_VIEW)), 'receive modal');
      await set('__pt.q("#p-erp .ov table.qt tbody tr:first-child input.qi")', '5');
      await A(/25\.00/.test(await js('document.querySelector("#p-erp .ov .md-f .b").textContent')), 'receive total');
      await js('__pt.ok(); true'); // تسجيل الاستلام
      await A(await waitFor(PO_VIEW, 14000), 'receive not done: ' + await diag());
      const pur = q1('SELECT * FROM purchases ORDER BY at DESC LIMIT 1');
      await A(pur && near(pur.total, 25) && pur.branch_id === B_REST && near(qty(ONION, B_REST), 7) && q1('SELECT status FROM purchase_orders WHERE id = ?', po.id).status === 'partial' && q1('SELECT received_base FROM purchase_order_items WHERE po_id = ?', po.id).received_base === 5 && q1('SELECT COUNT(*) AS c FROM purchases').c === i0 + 1, J(pur) + ' onion ' + qty(ONION, B_REST));
      // إغلاق بما استُلم
      await click('__pt.fbtn("إغلاق بما استُلم")'); await A(await modal() && !(await js(PO_VIEW)), 'confirm');
      await js('__pt.ok(); true');
      await A(await waitFor('/مغلق/.test(__pt.md().textContent) && ' + PO_VIEW, 9000) && q1('SELECT status FROM purchase_orders WHERE id = ?', po.id).status === 'closed', 'not closed: ' + await diag());
      await js('__pt.close(); true'); await A(await noModal(), 'view closed');
      // أمر بوحدة الشراء: كيس لحم = 25 كجم، والتكلفة تتحول للوحدة
      await click('__pt.exact("#p-erp .pqe-bar button", "أمر شراء")'); await A(await modal(), 'new PO modal 2');
      await scan('#p-erp .ov .pos-search input', 'لحم بقري');
      await A(await pickLine() && await waitFor('__pt.qa("#p-erp .ov table.qt tbody tr").length === 1', 6000), 'meat line');
      await A(await js('__pt.q("#p-erp .ov table.qt tbody tr:first-child input.qi").value === "1" && __pt.qa("#p-erp .ov table.qt tbody tr:first-child input.qi")[1].value === "300"'), 'base unit line');
      // تحويل الوحدة يحفظ الإجمالي: 1 كجم بـ 300 ← 0.04 كيس (كيس = 25 كجم) بـ 7500 للكيس
      await set('__pt.q("#p-erp .ov table.qt tbody tr:first-child select.qi")', 'كيس');
      await A(await js('__pt.q("#p-erp .ov table.qt tbody tr:first-child input.qi").value === "0.04" && __pt.qa("#p-erp .ov table.qt tbody tr:first-child input.qi")[1].value === "7500"'), 'unit switch must convert cost: ' + await js('__pt.qa("#p-erp .ov table.qt tbody tr:first-child input.qi").map(function (i) { return i.value; }).join("/")'));
      await set('__pt.q("#p-erp .ov table.qt tbody tr:first-child input.qi")', '1'); // كيس واحد
      await set('__pt.fld("المورد")', SUP);
      await js('__pt.ok(); true');
      await A(await waitFor(PO_VIEW, 9000), 'PO 2 not saved');
      const po2 = q1('SELECT id, status FROM purchase_orders ORDER BY at DESC LIMIT 1');
      const it2 = q1('SELECT qty, qty_base, unit, cost FROM purchase_order_items WHERE po_id = ?', po2.id);
      await A(po2.id !== po.id && po2.status === 'open' && it2.qty === 1 && it2.qty_base === 25 && it2.unit === 'كيس' && it2.cost === 7500, J(it2));
      await click('__pt.fbtn("إرسال للمورد")');
      await A(await waitFor('/رسل/.test(__pt.md().textContent)', 9000), 'PO 2 not sent');
      await click('__pt.fbtn("استلام")'); await A(await modal() && !(await js(PO_VIEW)), 'receive modal 2');
      await set('__pt.q("#p-erp .ov table.qt tbody tr:first-child input.qi")', '1');
      await A(/7,?500\.00/.test(await js('document.querySelector("#p-erp .ov .md-f .b").textContent')), 'receive total 2: ' + await js('(document.querySelector("#p-erp .ov .md-f .b") || { textContent: "" }).textContent'));
      await js('__pt.ok(); true');
      await A(await waitFor(PO_VIEW, 14000) && near(qty(MEAT, B_REST), qm0 + 25), 'receive 2: meat ' + qty(MEAT, B_REST));
      const pur2 = q1('SELECT * FROM purchases ORDER BY at DESC LIMIT 1');
      await A(near(pur2.total, 7500) && q1('SELECT status FROM purchase_orders WHERE id = ?', po2.id).status === 'closed' && near(q1('SELECT cost FROM products WHERE id = ?', MEAT).cost, 300) && q1('SELECT COUNT(*) AS c FROM purchases').c === i0 + 2, J(pur2));
      await js('__pt.close(); true'); await A(await noModal(), 'view closed 2');
      await A(await js('Array.prototype.some.call(__pt.qa("#p-erp table.qt tbody tr"), function (r) { return /100%/.test(r.textContent) && /مغلق/.test(r.textContent); })'), 'closed PO not listed with 100%');
      await useMarket();
      return 'بصل 8 ← استلام 5 ← إغلاق · كيس لحم 25 كجم بـ 7500';
    });
    await T('إثبات العزل: كل عمليات الواجهة السابقة لم تغيّر أي مفتاح في بيانات البرنامج (kv)', async () => {
      const now = db.getAll(), was = JSON.parse(snapKv);
      const diff = Array.from(new Set(Object.keys(now).concat(Object.keys(was)))).filter(k => J(now[k]) !== J(was[k]));
      await A(diff.length === 0, 'مفاتيح تغيّرت: ' + diff.join(', '));
      return Object.keys(now).length + ' مفتاحاً كما هي';
    });

    // ---------- أدوار المستخدمين واللغة (قبل دخول الكاشير) ----------
    const CAS_USER = { id: 'u_cas', name: 'كاشير الفحص', username: 'cas', role: 'employee', perms: { erp: 'edit' }, active: true, salt: 's1', at: 1 };
    await T('الفروع والمستخدمون: تعديل دور من الشاشة (حد خصم)، وتخصيص دور لمستخدم جديد في البرنامج', async () => {
      // الشاشة كانت مفتوحة قبل إضافة المستخدم: تُغلق ثم تُفتح فتقرأ المستخدمين من جديد
      await click('__pt.tab("لوحة المدير")'); await sleep(400);
      const h = await js('_usrHash("s1" + "1234")');
      await js('(async function () { sv("pq5_usr", ' + J([Object.assign({}, CAS_USER, { pinHash: h })]) + '); await window.__pqSyncNow(); return true; })()');
      await A(JSON.stringify(db.getItem('pq5_usr')).indexOf('u_cas') >= 0, 'host users not mirrored');
      await click('__pt.tab("الفروع والمستخدمون")'); await A(await count('table.qt tbody tr', 1), 'rows');
      const SUB = '__pt.exact("#p-erp .pqe-sub button", "المستخدمون والأدوار")';
      await A(await has(SUB), 'no users sub-tab');
      await click(SUB); await sleep(500);
      await shot('org-users');
      // لهذا المستخدم دور من فحص الخلفية: تعديل حد خصمه من الشاشة
      await A(await has('__pt.rowBtn("تعديل الدور", "كاشير الفحص")'), 'no edit-role btn');
      await A(await has('__pt.exact("#p-erp td .tag", "مالك")'), 'orphan roles of removed users not listed');
      await click('__pt.rowBtn("تعديل الدور", "كاشير الفحص")'); await A(await modal(), 'role modal');
      await A(await js('__pt.fld("الدور").value === "cashier" && __pt.fld("أقصى خصم").value === "5"'), 'role modal does not reflect saved role');
      await set('__pt.fld("أقصى خصم")', '7'); await js('__pt.ok(); true'); await A(await noModal(), 'saved');
      let row = q1('SELECT role, branches, max_discount FROM erp_users WHERE user_id = ?', 'u_cas');
      await A(row && row.role === 'cashier' && row.max_discount === 7 && JSON.parse(row.branches)[0] === '*', J(row));
      // مستخدم جديد للبرنامج بلا دور في النظام: تخصيص دور محاسب من الشاشة — والقائمة تُحدّث عند العودة إلى القسم
      await js('(async function () { var us = ld("pq5_usr"); us.push({ id: "u_new", name: "محاسب جديد", username: "acc2", role: "employee", perms: {}, active: true, salt: "s2", at: 1 }); sv("pq5_usr", us); await window.__pqSyncNow(); return true; })()');
      await js('go("quotes"); true'); await sleep(250); await js('go("erp"); true');
      await A(await has('__pt.rowBtn("تخصيص دور", "محاسب جديد")'), 'new host user not listed after returning to the section');
      await shot('org-users');
      await click('__pt.rowBtn("تخصيص دور", "محاسب جديد")'); await A(await modal(), 'role modal');
      await A(/محاسب جديد/.test(await js('__pt.md().textContent')), 'wrong user in modal');
      await set('__pt.fld("الدور")', 'accountant'); await sleep(250);
      await shot('org-role');
      await js('__pt.ok(); true'); await A(await noModal(), 'saved');
      row = q1('SELECT role, branches, max_discount FROM erp_users WHERE user_id = ?', 'u_new');
      await A(row && row.role === 'accountant' && JSON.parse(row.branches)[0] === '*', J(row));
      await A(await has('__pt.rowBtn("تعديل الدور", "محاسب جديد")') && await has('__pt.rowBtn("إزالة", "محاسب جديد")'), 'role not shown in list');
      // مدير للموافقات: مستخدم للبرنامج برمز دخول خاص بالفحص، ودور «مدير» من الشاشة — به تُختبر نافذة موافقة الكاشير لاحقاً
      const hm = await js('_usrHash("s7" + "2468")');
      await A(/^[0-9a-f]{64}$/.test(hm), 'hash format ' + String(hm).slice(0, 12));
      await js('(async function () { var us = ld("pq5_usr"); us.push({ id: "u_apr", name: "مدير الفحص", username: "mgr", role: "manager", perms: { erp: "edit" }, active: true, salt: "s7", pinHash: ' + J(hm) + ', at: 1 }); sv("pq5_usr", us); await window.__pqSyncNow(); return true; })()');
      await js('go("quotes"); true'); await sleep(250); await js('go("erp"); true');
      await A(await has('__pt.rowBtn("تخصيص دور", "مدير الفحص")'), 'approver not listed');
      await click('__pt.rowBtn("تخصيص دور", "مدير الفحص")'); await A(await modal(), 'role modal');
      await set('__pt.fld("الدور")', 'manager'); await js('__pt.ok(); true'); await A(await noModal(), 'saved');
      row = q1('SELECT role, branches FROM erp_users WHERE user_id = ?', 'u_apr');
      await A(row && row.role === 'manager' && JSON.parse(row.branches)[0] === '*', J(row));
      return 'خصم الكاشير 5% ← 7%، ومحاسب جديد بلا حد خصم، ومدير للموافقات';
    });
    await T('اللغة: القسم يتبع لغة البرنامج (الإنجليزية) بعناوين إنجليزية وبلا أخطاء ويعود إلى العربية', async () => {
      await useMarket(); // هذا الفحص على قسم السوبر ماركت بأي حال (لا يرث قسم اختبار سابق)
      await js('setLang("en"); true'); await sleep(400);
      await js('go("quotes"); true'); await sleep(200); await js('go("erp"); true'); await sleep(500);
      const en = await tabs();
      await A((await js('PQERP.S.lang')) === 'en' && en.length === 11 && J(en) !== J(TABS_ALL), 'tabs: ' + J(en));
      await A(en.every(x => !/[\u0600-\u06FF]/.test(x)), 'untranslated tabs: ' + J(en));
      // كل الشاشة بالإنجليزية: لا يبقى في عناوينها الثابتة (أعمدة وتسميات وتبويبات فرعية وملاحظات ومؤشرات) نص عربي
      const SEL = '#p-erp th, #p-erp label.qk, #p-erp .pqe-sub button, #p-erp .pqe-tab, #p-erp .pqe-kpi span, #p-erp .note, #p-erp .pqe-soon span';
      const left = [];
      const errs = await errDelta(async () => {
        for (let i = 0; i < TABS_ALL.length; i++) {
          await js('document.querySelectorAll("#p-erp .pqe-tabs .pqe-tab")[' + i + '].click(); true'); await sleep(750);
          const rows = JSON.parse(await js('JSON.stringify(Array.prototype.map.call(document.querySelectorAll(' + J(SEL) + '), function (e) { return e.textContent.trim(); }).filter(function (s) { return /[\\u0600-\\u06FF]/.test(s) && PQERP.S.branches.every(function (b) { return b.name !== s; }); }))'));
          for (const r of rows) left.push(TABS_ALL[i] + ': ' + r.slice(0, 60));
          if (i === 0 || i === 1) await shot('en-' + SHOT_ID[TABS_ALL[i]]);
        }
      });
      await A(errs.length === 0, errs.join(' | ').slice(0, 500));
      try { fs.mkdirSync(path.join(require('os').tmpdir(), 'pq-i18n'), { recursive: true }); fs.writeFileSync(path.join(require('os').tmpdir(), 'pq-i18n', 'leftovers.txt'), left.join('\n'), 'utf8'); } catch (_) {}
      await A(left.length === 0, 'Arabic left in the English UI (' + left.length + '): ' + left.slice(0, 12).join(' | '));
      await js('setLang("ar"); true'); await sleep(300);
      await js('go("quotes"); true'); await sleep(200); await js('go("erp"); true'); await sleep(400);
      await A(J(await tabs()) === J(TABS_ALL), 'not back to arabic: ' + J(await tabs()));
      await click('__pt.tab("لوحة المدير")');
      return en.join(' · ');
    });

    // ---------- دخول بكاشير ----------
    await T('دخول بكاشير: يرى تبويباته فقط (بلا لوحة ولا تقارير ولا إعدادات)، ولا تنفَّذ أوامر المدير من صفحته، ويبيع بنفسه', async () => {
      await A(q1('SELECT role FROM erp_users WHERE user_id = ?', 'u_cas').role === 'cashier', 'role from the screen was not kept');
      // اختيار الفرع ذاكرة جلسة لكل صفحة: تُمسّ ليبدأ الكاشير بلا فرع مختار كما أول دخول على جهاز جديد
      await js('sessionStorage.removeItem("pqerp_branch"); true');
      await wc.reload(); await sleep(4000); await js(HELPERS_SRC);
      await A(await js('getComputedStyle(document.getElementById("loginScreen")).display !== "none"'), 'login screen not shown');
      const lerr = await login('cas');
      await A(lerr === '', 'login error: ' + lerr);
      await A(await js('typeof _usrCur !== "undefined" && !!_usrCur && _usrCur.id === "u_cas"'), 'not logged in');
      await js('go("erp"); true'); await A(await ready(), 'ready: ' + errors.slice(-3).join(' | ').slice(0, 500));
      const o = JSON.parse(await js('JSON.stringify({ tabs: __pt.tabs(), role: PQERP.S.session.role, name: PQERP.S.session.name, ro: PQERP.S.session.readOnly, maxDisc: PQERP.S.session.maxDiscount })'));
      await A(o.role === 'cashier' && o.name === 'كاشير الفحص' && o.ro === false && o.maxDisc === 7 && J(o.tabs) === J(CAS_TABS), J(o)); // 7% = ما عُدِّل من شاشة الأدوار قبل قليل
      await click('__pt.tab("الأصناف")'); await count('table.qt tbody tr', 1);
      await A(await js('!__pt.btn("إضافة صنف") && !__pt.rowBtn("تعديل") && !__pt.rowBtn("حذف")'), 'cashier sees catalog write buttons');
      const denied = JSON.parse(await deniedCodes([['settings.save', {}], ['reports.dashboard', {}], ['catalog.save', { name: 'x' }], ['users.save', {}], ['branches.save', {}], ['purchasing.create', {}], ['stock.adjust', {}], ['recipes.save', {}], ['wastes.create', {}], ['stock.opening', {}], ['purchasing.poSave', {}]]));
      await A(denied.every(c => c === 'FORBIDDEN'), J(denied));
      // ما يفعله بموافقة مدير لا يُرفض عليه عنوة، لكنه لا يُنفَّذ بلا موافقة
      const gates = JSON.parse(await deniedCodes([['sales.return', { branch_id: MAIN, items: [{ product_id: P1(), qty: 1 }], method: 'cash' }], ['sales.create', { branch_id: MAIN, items: [{ product_id: P1(), qty: 1, discount: 50 }], payments: [{ method: 'cash', amount: 5 }] }]]));
      await A(gates.every(c => c === 'NEED_APPROVAL'), J(gates));
      const appr = JSON.parse(await callOk('approvals.approvers', { branch_id: MAIN }, 'JSON.stringify(r.rows.map(function (x) { return x.user_id; }))'));
      await A(J(appr) === J(['u_apr']), 'approvers list: ' + J(appr));
      await click('__pt.tab("الكاشير")'); await A(await count('.tile', 1), 'tiles');
      // الكاشير بدأ بلا فرع مختار (ذاكرة الجلسة لكل صفحة): يختار فرعه من رأس شاشة الكاشير
      await A((await js('window.PQERP.S.branchId')) === '', 'branch preset');
      await A(await set('__pt.q("#p-erp .pos-hd select")', MAIN), 'no pos branch select');
      await A((await js('window.PQERP.S.branchId')) === MAIN, 'branch not set by cashier');
      const n0 = salesN();
      const sid = await sellTile();
      await A(salesN() === n0 + 1 && q1('SELECT by FROM sales WHERE id = ?', sid).by === 'u_cas', 'sale by cashier');
      return CAS_TABS.join('، ');
    });
    // ---------- موافقة المدير في الكاشير: الرمز يُرسل إلى الخلفية ولا يُخزن ولا يُسجَّل ----------
    const PIN = '__pt.md().querySelector("input[type=password]")'; // في النافذة العليا
    const APPROV = '__pt.exact("#p-erp .ov .md-h b", "موافقة مدير مطلوبة")';
    const apprN = () => q1('SELECT COUNT(*) AS c FROM approvals').c;
    const apprFailN = () => q1("SELECT COUNT(*) AS c FROM audit_log WHERE action = 'approval.fail'").c;
    await T('كاشير: خصم فوق حده يُقبل في الشاشة ولا يُنفَّذ إلا بموافقة مدير برمز دخوله — الخاطئ يُرفض ويُمسح من الحقل، والرجوع لا ينفذ شيئاً، والصحيح ينفذ ويُسجَّل باسم من طلب ومن وافق', async () => {
      await useMain();
      const b = await posBranch(), q0 = qty(P1(), b), n0 = salesN(), a0 = apprN(), f0 = apprFailN();
      await A(await js('!__pt.md()'), 'a modal is open before the test');
      await click('__pt.tile("مياه معدنية")'); await A(await count('table.ct tbody tr', 1), 'line');
      await set('__pt.qa("#p-erp table.ct input.qi")[1]', '50'); await sleep(300);
      await A(/5\.00/.test(await big()), 'over-limit line discount was clamped: ' + await big()); // حد الكاشير 7% لكنه يقبل بموافقة
      await click('__pt.q("#p-erp .keys .qb.p")'); await A(await modal(), 'pay modal');
      await js('__pt.ok(); true'); // تأكيد الدفع
      await A(await has(APPROV, 12000), 'approval modal not shown: ' + await diag());
      // قائمة الموافقين تُحمَّل بعد فتح النافذة: مدير وحده ← لا قائمة اختيار ويُركَّز حقل الرمز.
      // النافذة مفتوحة فوق نافذة الدفع (تبقى تحتها للرجوع إليها): الشروط على النافذة العليا وحدها
      await A(await waitFor('!!' + PIN + ' && __pt.md().querySelectorAll("select.qi").length === 0 && __pt.md().querySelector(".md-f .qb.p").textContent.indexOf("موافقة") >= 0', 9000), 'the single approver must be preselected: ' + await diag());
      await A(/خصم فوق الحد/.test(await js('__pt.md().querySelector(".pqe-chip").textContent')), 'approval chip label');
      await shot('pos-approval');
      await set(PIN, '0000'); await click('__pt.fbtn("موافقة")');
      await A(await waitFor('/رمز المدير غير صحيح/.test((__pt.md().querySelector(".warnbox") || { textContent: "" }).textContent) && ' + PIN + '.value === ""', 9000), 'wrong pin: ' + await diag());
      await A(await js('!!__pt.md()'), 'modal closed after wrong pin');
      await A(salesN() === n0 && apprN() === a0 && apprFailN() === f0 + 1 && qty(P1(), b) === q0, 'wrong pin changed something');
      // الرمز لا يُسجَّل في أي مكان: لا في سجل التدقيق ولا في الموافقات
      await A(!/0000/.test(J(ctx.d.prepare("SELECT detail FROM audit_log WHERE action = 'approval.fail' ORDER BY rowid DESC LIMIT 1").get())), 'pin leaked into audit');
      await click('__pt.fbtn("رجوع")'); await sleep(500);
      await A(await js('!!__pt.md() && /تأكيد الدفع/.test(__pt.md().textContent)'), 'cancel must return to the pay modal: ' + await diag());
      await js('__pt.close(); true'); await A(await noModal(), 'pay modal closed');
      await A(salesN() === n0 && apprN() === a0 && qty(P1(), b) === q0 && (await js('__pt.qa("#p-erp table.ct tbody tr").length')) === 1, 'cancelled approval executed something');
      // الرمز الصحيح: تُنفَّذ الفاتورة باسم الكاشير، وتُسجَّل الموافقة باسم من طلبها ومن وافق وبالمبلغ
      await click('__pt.q("#p-erp .keys .qb.p")'); await A(await modal(), 'pay modal 2');
      await js('__pt.ok(); true');
      await A(await has(APPROV, 12000), 'approval modal 2: ' + await diag());
      await set(PIN, '2468'); await click('__pt.fbtn("موافقة")');
      await A(await waitFor('!!document.querySelector("#p-erp .done")', 14000), 'not executed: ' + await diag());
      const s = q1('SELECT id, total, discount, approval_id, by, void_at FROM sales WHERE type = ? ORDER BY at DESC LIMIT 1', 'sale');
      const ap = q1('SELECT action, requested_by, approved_by, amount, used_at, ref_id FROM approvals WHERE id = ?', s.approval_id);
      const au = q1('SELECT by, detail FROM audit_log WHERE action = ? AND entity_id = ? ORDER BY rowid DESC LIMIT 1', 'sale.create', s.id);
      await A(s.total === 5 && s.by === 'u_cas' && !s.void_at && salesN() === n0 + 1 && ap && ap.action === 'discount' && ap.requested_by === 'u_cas' && ap.approved_by === 'u_apr' && ap.amount === 5 && !!ap.used_at && ap.ref_id === s.id && au && au.by === 'u_cas' && /u_apr/.test(au.detail || '') && apprN() === a0 + 1 && apprFailN() === f0 + 1, J({ s, ap, au }));
      await A(/تمت البيع/.test(await js('document.querySelector("#p-erp .done").textContent')), 'done panel');
      await click('__pt.btn("فاتورة جديدة")');
      return 'خصم 50% نُفِّذ بموافقة «مدير الفحص»';
    });
    await T('كاشير: إلغاء الفاتورة والمرتجع لا يُنفَّذان إلا بموافقة مدير، ويُعاد المخزون ويُسجَّل المنفذ والموافق والسبب', async () => {
      await useMain();
      const b = await posBranch(), q0 = qty(P1(), b), n0 = salesN(), r0 = returnsN(), a0 = apprN();
      await click('__pt.tile("مياه معدنية")'); await A(await count('table.ct tbody tr', 1), 'line');
      const sid = (await payNow(), q1("SELECT id FROM sales WHERE status = 'paid' AND type = 'sale' ORDER BY at DESC LIMIT 1").id);
      await A(await click('__pt.q("#p-erp .pqe-chip.red")'), 'no void chip'); await A(await modal(), 'reason modal');
      await set('__pt.md().querySelector("input.qi")', 'خطأ من الكاشير');
      await click('__pt.fbtn("إلغاء")');
      await A(await has(APPROV, 12000), 'approval modal for void: ' + await diag());
      await A(/إلغاء فاتورة/.test(await js('__pt.md().querySelector(".pqe-chip").textContent')) && /خطأ من الكاشير/.test(await js('__pt.md().textContent')), 'void approval label/reason');
      await set(PIN, '2468'); await click('__pt.fbtn("موافقة")');
      await A(await waitFor('!document.querySelector("#p-erp .done") && !__pt.md()', 14000), 'void not done: ' + await diag());
      const s = q1('SELECT id, status, void_reason, void_by, approval_id FROM sales WHERE id = ?', sid);
      const ap = q1('SELECT action, requested_by, approved_by, ref_id, reason FROM approvals WHERE id = ?', s.approval_id);
      await A(s.status === 'void' && s.void_by === 'u_cas' && s.void_reason === 'خطأ من الكاشير' && ap && ap.action === 'void' && ap.requested_by === 'u_cas' && ap.approved_by === 'u_apr' && ap.ref_id === s.id && ap.reason === 'خطأ من الكاشير' && qty(P1(), b) === q0 && salesN() === n0 && apprN() === a0 + 1, J({ s, ap }));
      // مرتجع الفاتورة الأصلية (F9): موافقة باسم «مرتجع»
      await key('F9'); await A(await modal(), 'return modal');
      await A(await waitFor('__pt.qa("#p-erp .ov tbody .qb.xs").length > 0', 7000), 'sales list');
      await click('__pt.q("#p-erp .ov tbody .qb.xs")');
      await A(await waitFor('!!__pt.q("#p-erp .ov tbody input.qi")', 7000), 'items');
      await set('__pt.q("#p-erp .ov tbody input.qi")', '1');
      await js('__pt.ok(); true');
      await A(await has(APPROV, 12000), 'approval modal for return: ' + await diag());
      await set(PIN, '2468'); await click('__pt.fbtn("موافقة")');
      await A(await waitFor('!!document.querySelector("#p-erp .done")', 14000), 'return not done: ' + await diag());
      const r = q1('SELECT id, type, approval_id, by, ref_sale_id FROM sales WHERE type = ? ORDER BY at DESC LIMIT 1', 'return');
      const ap2 = q1('SELECT action, requested_by, approved_by, ref_id FROM approvals WHERE id = ?', r.approval_id);
      await A(/تم المرتجع/.test(await js('document.querySelector("#p-erp .done").textContent')) && returnsN() === r0 + 1 && salesN() === n0 && r.by === 'u_cas' && !!r.ref_sale_id && ap2 && ap2.action === 'return' && ap2.requested_by === 'u_cas' && ap2.approved_by === 'u_apr' && ap2.ref_id === r.id && apprN() === a0 + 2, J({ r, ap2 }));
      await click('__pt.btn("فاتورة جديدة")');
      return '';
    });
    await T('صلاحية القسم «مشاهدة فقط» للمستخدم: يفتح للقراءة وحدها وتُرفض الكتابة في الخلفية', async () => {
      // الصلاحية تُغيَّر في بيانات الشركة وفي نسخة المستخدم الحالي بذاكرة الصفحة (كما تصل إليه بعد مزامنة)
      await js('(async function () { var us = ld("pq5_usr"); us[0].perms = { erp: "vonly" }; _usrCur.perms = { erp: "vonly" }; sv("pq5_usr", us); await window.__pqSyncNow(); erpReset(); erpBoot(); return true; })()');
      await A(await ready(), 'ready');
      const o = JSON.parse(await js('JSON.stringify({ ro: PQERP.S.session.readOnly, chip: !!document.querySelector("#p-erp .pqe-ro"), tabs: __pt.tabs() })'));
      await A(o.ro === true && o.chip && J(o.tabs) === J(RO_TABS), J(o));
      await click('__pt.tab("الأصناف")'); await count('table.qt tbody tr', 1);
      await A(await js('!__pt.btn("إضافة صنف") && !__pt.btn("استيراد CSV") && !__pt.rowBtn("تعديل")'), 'add visible in read-only');
      const denied = JSON.parse(await deniedCodes([['catalog.save', { name: 'x' }], ['sales.create', { items: [] }], ['stock.adjust', {}], ['customers.pay', {}]]));
      await A(denied.every(c => c === 'FORBIDDEN'), J(denied));
      const okr = await callOk('catalog.list', { limit: 2 }, 'r.rows.length');
      await A(okr > 0, 'read allowed: ' + okr);
      await js('(async function () { var us = ld("pq5_usr"); us[0].perms = { erp: "edit" }; _usrCur.perms = { erp: "edit" }; sv("pq5_usr", us); await window.__pqSyncNow(); return true; })()');
      return RO_TABS.join('، ');
    });
    await T('الخروج من الحساب يفكّ واجهة القسم ويغلق جلسته', async () => {
      await js('usrLogout(); true'); await sleep(500);
      const o = JSON.parse(await js('JSON.stringify({ sess: window.PQERP ? window.PQERP.S.session : "x", ready: window.PQERP ? window.PQERP.S.ready : "x", kids: document.getElementById("p-erp").children.length })'));
      await A(o.sess === null && o.ready === false && o.kids === 0, J(o));
      await A(await js('getComputedStyle(document.getElementById("loginScreen")).display !== "none"'), 'login screen');
      return '';
    });

    // ---------- عزل التعطل: ملف مفقود من القسم لا يعطّل بقية البرنامج ----------
    await T('تعطل تحميل ملف من القسم: رسالة داخل القسم فقط، وبقية الأقسام تعمل، وزر إعادة المحاولة يشفيه', async () => {
      // الصفحة تُعاد تحميلها ليقرأ الملفات من القرص (ما حُمّل في الصفحة لا يُعاد)
      await js('(async function () { var us = ld("pq5_usr"); us[0].perms = { erp: "edit" }; sv("pq5_usr", us); await window.__pqSyncNow(); return true; })()');
      await wc.reload(); await sleep(4000); await js(HELPERS_SRC);
      await login('cas');
      await A(await js('!!_usrCur && _usrCur.id === "u_cas"'), 'login failed');
      const f = path.join(__dirname, '..', 'src', 'renderer', 'erp', '60-stock.js');
      fs.renameSync(f, f + '.bak');
      try {
        errors.length = 0;
        await js('go("erp"); true'); await sleep(3000);
        const o = JSON.parse(await js('JSON.stringify({ err: (document.getElementById("p-erp").textContent || "").indexOf("تعذر تحميل نظام ERP") >= 0, host: document.getElementById("p-erp").textContent.indexOf("بقية أقسام البرنامج تعمل") >= 0, sess: window.PQERP && window.PQERP.S ? window.PQERP.S.session : "x", tabs: document.querySelectorAll("#p-erp .pqe-tab").length, on: document.getElementById("p-erp").classList.contains("on"), retry: typeof window.erpRetry })'));
        await A(o.err && o.host && o.sess === null && o.tabs === 0 && o.on && o.retry === 'function', J(o));
        await js('go("quotes"); true'); await sleep(500);
        await A(await js('document.getElementById("p-quotes").classList.contains("on") && typeof rql === "function" && document.getElementById("loginScreen").style.display === "none"'), 'quotes broken');
        await js('go("dash"); true'); await sleep(400);
        await A(await js('document.getElementById("p-dash").classList.contains("on")'), 'dash broken');
      } finally { fs.renameSync(f + '.bak', f); }
      errors.length = 0;
      await js('go("erp"); erpRetry(); true');
      await A(await ready(), 'retry failed: ' + errors.slice(0, 3).join(' | ').slice(0, 500));
      const o2 = JSON.parse(await js('JSON.stringify({ tabs: __pt.tabs().length, n: document.querySelectorAll("script[src^=\\"erp/\\"]").length, on: document.getElementById("p-erp").classList.contains("on") })'));
      await A(o2.tabs === CAS_TABS.length && o2.n === 21 && o2.on, J(o2) + ' ⟪' + await js('Array.prototype.map.call(document.querySelectorAll("script[src^=\\"erp/\\"]"), function (e) { return e.getAttribute("src"); }).join(" ")') + '⟫');
      return 'أُعيد التحميل وبقي القسم بكاشيره';
    });

    R('الواجهة: لا أخطاء في الكونسول طوال التجربة', errors.length === 0, errors.length ? errors.slice(0, 6).join(' | ').slice(0, 1200) : '');
    if (closeTries) R('تنبيه: حُاول إغلاق نافذة الفاحص ' + closeTries + ' مرة أثناء التجربة — أُهملت واستمر الفحص', true, 'النافذة باقية: ' + !win.isDestroyed());
  } finally {
    closing = true; collect = false;
    try { win.destroy(); } catch (_) {}
    await sleep(300);
  }
}

// ============================================================
// ProQuote — فحص واجهة أدوات شاشة الأصناف (الجزء الثاني من --probe-erp)
// صورة الصنف في قائمة الأصناف، توليد كود وباركود من النموذج، وماسح الباركود (موجود · غير موجود ·
// من صورة · ببيانات خارجية من خادم محلي). يُستدعى من shoot/probe-erp-ui.js بمساعداته على القاعدة نفسها.
// ============================================================
'use strict';

const http = require('http');

async function run(H) {
  const { T, js, J, set, click, waitFor, modal, noModal, count, sleep, q1 } = H;
  // A محلي يذكر رقم السطر داخل هذا الملف (A العام يذكر أسطر ملفيه فقط)
  const A = (cond, msg) => { if (!cond) { const st = String(new Error('').stack).split('\n'); const m = /probe-erp-(?:ui-)?catalog\.js:(\d+)/.exec(st[2] || ''); throw new Error((msg || 'لم يتحقق الشرط') + (m ? ' @catalog:' + m[1] : '')); } };
  const toastsNow = () => js('__pt.qa("#p-erp .toast").map(function (t) { return t.textContent.slice(0, 120); }).join(" | ")');
  // قراءة لا ترمي عند غياب العنصر (وإلا ضاع نص التشخيص الحقيقي)
  const txt = (sel) => js('(function () { var e = ' + sel + '; return e ? String(e.textContent).slice(0, 200) : "<null>"; })()');
  const val = (label) => js('(function () { var e = __pt.fld(' + JSON.stringify(label) + '); return e ? String(e.value) : "<null>"; })()');
  const genVal = 'document.querySelector("#p-erp .ov .gen-val")';
  const res = 'document.querySelector("#p-erp .ov .scan-res")';
  const scanIn = '__pt.q("#p-erp .ov .scan-in")';
  const openScan = async () => { await click('__pt.btn("مسح باركود")'); await A(await waitFor('!!' + res, 7000), 'scan modal'); };
  // أخطاء الصفحة منذ بدء هذا الجزء (ما يمر على console.error وما لا يُلتقط بأحد): لا يُتوقع أيٌّ منها
  await js('(function () { window.__catErrs = []; var oe = console.error; console.error = function () { try { window.__catErrs.push(Array.prototype.map.call(arguments, function (a) { return a && a.stack ? String(a.stack).slice(0, 500) : String(a).slice(0, 300); }).join(" ")); } catch (e) {} oe.apply(console, arguments); }; window.addEventListener("error", function (e) { window.__catErrs.push("window.error: " + e.message); }); window.addEventListener("unhandledrejection", function (e) { window.__catErrs.push("unhandled: " + (e.reason && e.reason.stack ? String(e.reason.stack).slice(0, 500) : e.reason)); }); return true; })()');
  const noErrs = async () => { const e = JSON.parse(await js('JSON.stringify(window.__catErrs.splice(0))')); A(e.length === 0, 'page errors: ' + JSON.stringify(e)); };
  // صورة النوافذ المفتوحة وحقول نموذج الصنف وقت الفشل
  const snap = () => js('JSON.stringify({ ovs: __pt.qa("#p-erp .ov").map(function (o) { var h = o.querySelector(".md-h b"); return (h ? h.textContent : "?") + "/f" + o.querySelectorAll(".md-f button").length; }), gen: !!document.querySelector("#p-erp .ov .gen-val"), sku: !!__pt.fld("الكود"), bc: !!__pt.fld("الباركود"), name: !!__pt.fld("اسم الصنف"), genVal: (document.querySelector("#p-erp .ov .gen-val") || {}).textContent, res: (document.querySelector("#p-erp .ov .scan-res") || {}).textContent })');
  // ينقر زر تذييل النافذة العليا بالنص ويؤكد وجوده (مساعد الفاحص fbtn يبحث عنه ولا ينقره)
  const fclick = async (btn) => { A(await click('__pt.fbtn(' + J(btn) + ')'), 'footer button missing "' + btn + '" ' + await snap()); };

  await T('الأصناف: صورة الصنف تُحمَّل من النموذج وتظهر مصغّرة في قائمة الأصناف (كان عمود الصورة فارغاً دائماً)، والشفاف يُخزَّن بخلفية بيضاء', async () => {
    await js('PQERP.setProf("supermarket"); true'); await A(await waitFor('PQERP.S.profId === "supermarket"', 6000), 'section not switched'); await sleep(400);
    await click('__pt.tab("الأصناف")'); await count('table.qt tbody tr', 1);
    await click('__pt.btn("إضافة صنف")'); await A(await modal(), 'no modal');
    // صورة شفافة (قرص أحمر على شفاف) تُختار من حقل الصورة بالنموذج
    const th = await js(`(async function () { var c = document.createElement('canvas'); c.width = 300; c.height = 200; var x = c.getContext('2d'); x.fillStyle = '#e11'; x.beginPath(); x.arc(150, 100, 60, 0, 7); x.fill();
      var blob = await new Promise(function (r) { c.toBlob(r, 'image/png') }), f = new File([blob], 'pic.png', { type: 'image/png' });
      var inp = Array.prototype.filter.call(document.querySelectorAll('#p-erp .ov input[type=file]'), function (i) { return i.accept === 'image/*' })[0]; if (!inp) return 'no input';
      var dt = new DataTransfer(); dt.items.add(f); inp.files = dt.files; inp.dispatchEvent(new Event('change', { bubbles: true }));
      for (var i = 0; i < 40 && !(document.querySelector('#p-erp .ov .thumb img') && document.querySelector('#p-erp .ov .thumb img').naturalWidth); i++) await new Promise(function (r) { setTimeout(r, 100) });
      var im = document.querySelector('#p-erp .ov .thumb img'); return im ? im.naturalWidth + 'x' + im.naturalHeight + ' ' + im.getAttribute('src').slice(0, 22) : 'no thumb'; })()`);
    A(/^300x200 data:image\/jpeg;base64$/.test(th), 'form thumb: ' + th);
    await set('__pt.fld("اسم الصنف")', 'صنف بصورة واجهة'); await set('__pt.fld("الكود")', 'UI-PIC'); await set('__pt.fld("الباركود")', '6229501'); await set('__pt.fld("سعر البيع")', '9');
    await js('__pt.ok(); true'); await A(await noModal(), 'modal closed');
    const picId = q1('SELECT id FROM products WHERE sku = ?', 'UI-PIC').id;
    const row = q1('SELECT image, image_thumb FROM products WHERE id = ?', picId);
    A(/^data:image\/jpeg;base64,/.test(row.image) && /^data:image\/jpeg;base64,/.test(row.image_thumb) && row.image_thumb.length < row.image.length, 'stored');
    // صف القائمة: صورة مصغّرة محمَّلة فعلاً لا أيقونة الصندوق
    await set('__pt.q("#p-erp .pqe-bar input.qi")', 'UI-PIC'); await count('table.qt tbody tr', 1);
    const hasThumb = '(function () { var r = Array.prototype.filter.call(document.querySelectorAll("#p-erp table.qt tbody tr"), function (x) { return x.textContent.indexOf("صنف بصورة واجهة") >= 0; })[0]; var im = r && r.querySelector(".thumb img"); return !!(im && im.complete && im.naturalWidth > 0); })()';
    await A(await waitFor(hasThumb, 8000), 'list thumb not shown: ' + await js('(document.querySelector("#p-erp table.qt tbody tr .thumb") || {}).innerHTML'));
    const inf = JSON.parse(await js('(function () { var im = document.querySelector("#p-erp table.qt tbody tr .thumb img"); return JSON.stringify({ w: im.naturalWidth, h: im.naturalHeight, len: im.getAttribute("src").length }); })()'));
    A(inf.w <= 80 && inf.h <= 80 && inf.len === row.image_thumb.length, 'list thumb ' + JSON.stringify(inf));
    // الشفاف صار أبيض في الصورة المحفوظة (كان أسود): الركن أبيض ومركز القرص أحمر
    const px = JSON.parse(await js(`(function () { var im = new Image(); return new Promise(function (ok) { im.onload = function () { var c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight; var x = c.getContext('2d'); x.drawImage(im, 0, 0); var a = x.getImageData(2, 2, 1, 1).data, b = x.getImageData(Math.floor(im.naturalWidth / 2), Math.floor(im.naturalHeight / 2), 1, 1).data; ok(JSON.stringify({ corner: [a[0], a[1], a[2]], center: [b[0], b[1], b[2]] })); }; im.onerror = function () { ok('{}'); }; im.src = ${J(row.image)}; }); })()`));
    A(px.corner && px.corner.every(v => v >= 235) && px.center && px.center[0] > 180 && px.center[1] < 90, 'pixels ' + JSON.stringify(px));
    await set('__pt.q("#p-erp .pqe-bar input.qi")', '');
    await noErrs();
    return '';
  });

  await T('الأصناف: توليد كود وباركود من النموذج — زر بجوار كل حقل، والمقترح لا يتكرر ويتقدم، والباركود EAN-13 برقم تحققي صحيح يُرسم قبل استخدامه', async () => {
    const openGen = async (title) => { await click('__pt.q(\'#p-erp .ov button[title="' + title + '"]\')'); await A(await waitFor('!!' + genVal + ' && !/…/.test(' + genVal + '.textContent)', 7000), 'gen modal'); };
    const closeGen = async (btn) => { await fclick(btn); await A(await waitFor('!' + genVal, 5000), 'generator not closed after "' + btn + '" ' + await snap()); };
    await click('__pt.btn("إضافة صنف")'); await A(await modal(), 'no modal');
    // الكود: بادئة يكتبها المستخدم، والمقترح أول رقم بعدها
    await openGen('توليد كود تلقائي غير مكرر');
    await set('__pt.fld("البادئة")', 'UI-'); await A(await waitFor(genVal + '.textContent === "UI-00001"', 7000), 'sku preview: ' + await txt(genVal));
    await closeGen('استخدام');
    A((await val('الكود')) === 'UI-00001', 'sku filled: ' + await val('الكود') + ' ' + await snap());
    // الباركود: يبدأ بـ 2 وبرقم تحققي صحيح ويُرسم رمزاً
    await openGen('توليد باركود تلقائي غير مكرر');
    const bc = await txt(genVal);
    let s = 0; for (let i = 0; i < 12; i++) s += Number(bc[i]) * (i % 2 ? 3 : 1);
    A(/^\d{13}$/.test(bc) && bc.indexOf('200') === 0 && String((10 - (s % 10)) % 10) === bc[12], 'ean ' + bc);
    await A(await waitFor('document.querySelectorAll("#p-erp .ov svg rect").length > 20', 7000), 'barcode not drawn');
    await closeGen('استخدام');
    A((await val('الباركود')) === bc, 'barcode filled');
    await set('__pt.fld("اسم الصنف")', 'صنف مولّد');
    await js('__pt.ok(); true'); await sleep(700); const tSave = await toastsNow(); await A(await noModal(), 'closed — toasts: ' + tSave + ' — name=' + await val('اسم الصنف') + ' sku=' + await val('الكود') + ' bc=' + await val('الباركود'));
    const g = q1('SELECT id, sku, barcode FROM products WHERE sku = ?', 'UI-00001');
    A(g && g.barcode === bc, 'saved ' + JSON.stringify(g));
    // المرة التالية: البادئة تُذكر، والكود والباركود يتقدمان ولا يتكرران
    await click('__pt.btn("إضافة صنف")'); await A(await modal(), 'no modal');
    await openGen('توليد كود تلقائي غير مكرر');
    A((await txt(genVal)) === 'UI-00002' && (await val('البادئة')) === 'UI-', 'next sku ' + await txt(genVal) + ' pref=' + await js('localStorage.getItem("pqerp:gen")') + ' keys=' + await js('Object.keys(localStorage).filter(function (k) { return k.indexOf("pqerp") === 0; }).join()'));
    await closeGen('إلغاء');
    await openGen('توليد باركود تلقائي غير مكرر');
    const bc2 = await txt(genVal);
    A(bc2 !== bc && /^\d{13}$/.test(bc2), 'next barcode ' + bc2);
    await closeGen('إلغاء');
    A((await val('الباركود')) === '', 'cancel must not fill');
    await js('__pt.close(); true'); await noModal();
    await noErrs();
    return bc + ' → ' + bc2;
  });

  await T('الأصناف: ماسح الباركود — الموجود يُفتح للتعديل، وغير الموجود يُفتح نموذج إضافة بالباركود، ويُقرأ من صورة، وبالبيانات الخارجية (خادم محلي) يُملأ الاسم والصورة والتصنيف', async () => {
    await set('__pt.q("#p-erp .pqe-bar input.qi")', ''); await sleep(600);
    await js('__pt.qa("#p-erp .ov .md-x").forEach(function (x) { x.click(); }); true'); await sleep(300); await noModal();
    // 1) موجود: يُفتح للتعديل فلا يُضاف مكرراً
    await openScan();
    await set(scanIn, '6221001'); await js('__pt.enter(' + scanIn + '); true');
    await A(await waitFor('/موجود لديك/.test(' + res + '.textContent)', 8000), 'hit: ' + await txt(res));
    await fclick('تعديل الصنف'); await A(await waitFor('!' + res + ' && !!__pt.fld("الباركود")', 7000), 'edit form ' + await snap());
    A((await val('الباركود')) === '6221001', 'edit form barcode');
    await js('__pt.close(); true'); await noModal();
    // 2) غير موجود والبحث الخارجي معطّل: رسالة وزر إضافة، والنموذج يحمل الباركود وحده
    await openScan();
    await js('(function () { var c = document.querySelector("#p-erp .ov label.qck input"); if (c && c.checked) c.click(); return true; })()');
    await set(scanIn, '6229577'); await js('__pt.enter(' + scanIn + '); true');
    await A(await waitFor('/غير موجود لديك/.test(' + res + '.textContent)', 8000), 'not found: ' + await txt(res));
    await fclick('إضافة كصنف جديد'); await A(await waitFor('!' + res + ' && !!__pt.fld("اسم الصنف")', 7000), 'add form ' + await snap());
    A((await val('الباركود')) === '6229577' && (await js('__pt.fld("اسم الصنف").value')) === '', 'prefilled');
    await js('__pt.close(); true'); await noModal();
    // 3) من صورة: باركود مرسوم في صورة يُقرأ ويُبحث به
    const bcImg = q1('SELECT barcode FROM products WHERE barcode = ?', '2770000000017');
    A(!!bcImg, 'backend-generated barcode missing');
    await openScan();
    const sent = await js(`(async function () { var c = document.createElement('canvas'); c.width = 420; c.height = 160; JsBarcode(c, '2770000000017', { format: 'EAN13', width: 2, height: 100, displayValue: false, margin: 10 });
      var blob = await new Promise(function (r) { c.toBlob(r, 'image/png') }), f = new File([blob], 'scan.png', { type: 'image/png' });
      var inp = document.querySelector('#p-erp .ov .scan-file'); if (!inp) return 'no file input';
      var dt = new DataTransfer(); dt.items.add(f); inp.files = dt.files; inp.dispatchEvent(new Event('change', { bubbles: true })); return 'sent'; })()`);
    A(sent === 'sent', sent);
    await A(await waitFor('/موجود لديك/.test(' + res + '.textContent) && ' + scanIn + '.value === "2770000000017"', 12000), 'image decode: ' + await js(res + '.textContent + " | in=" + ' + scanIn + '.value'));
    await fclick('إغلاق'); await A(await waitFor('!' + res, 5000), 'scan modal not closed ' + await snap());
    // 4) بالبحث الخارجي (خادم محلي بدل القواعد العامة): الاسم والصورة والتصنيف المطابق
    if (!q1('SELECT id FROM categories WHERE name = ? AND business_type = ? AND deleted_at IS NULL', 'مشروبات', 'supermarket')) {
      await click('__pt.btn("التصنيفات")'); await A(await modal(), 'cats modal');
      await set('__pt.q("#p-erp .ov input.qi")', 'مشروبات'); await click('__pt.exact("#p-erp .ov button", "إضافة")');
      await A(await waitFor('__pt.qa("#p-erp .ov table.qt tbody tr").some(function (r) { return r.textContent.indexOf("مشروبات") >= 0; })', 5000), 'category not added');
      await click('__pt.close()'); await noModal();
    }
    const png = require('electron').nativeImage.createFromBitmap(Buffer.alloc(300 * 200 * 4, 220), { width: 300, height: 200 }).toPNG();
    const server = http.createServer((rq, rs) => { if (rq.url.indexOf('/img/') >= 0) { rs.setHeader('Content-Type', 'image/png'); return rs.end(png); } rs.setHeader('Content-Type', 'application/json'); rs.end(JSON.stringify({ status: 1, product: { product_name: 'عصير واجهة', brands: 'بسك', image_url: 'http://127.0.0.1:' + server.address().port + '/img/x.png', quantity: '250 ملل', categories_tags: ['en:beverages'] } })); });
    await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
    const prev = process.env.PQ_ERP_SCAN_HOSTS; process.env.PQ_ERP_SCAN_HOSTS = 'http://127.0.0.1:' + server.address().port;
    try {
      await openScan();
      await js('(function () { var c = document.querySelector("#p-erp .ov label.qck input"); if (c && !c.checked) c.click(); return true; })()');
      await set(scanIn, '6221234567892'); await js('__pt.enter(' + scanIn + '); true');
      await A(await waitFor('/عصير واجهة/.test(' + res + '.textContent)', 14000), 'info: ' + await txt(res));
      await A(await waitFor('(function () { var im = document.querySelector("#p-erp .ov .scan-res .thumb img"); return !!(im && im.complete && im.naturalWidth > 0); })()', 8000), 'info image');
      await fclick('إضافة كصنف جديد'); await A(await waitFor('!' + res + ' && !!__pt.fld("اسم الصنف")', 7000), 'add form ' + await snap());
      const f = JSON.parse(await js('JSON.stringify({ name: __pt.fld("اسم الصنف").value, barcode: __pt.fld("الباركود").value, cat: __pt.fld("التصنيف").value, img: (document.querySelector("#p-erp .ov .thumb img") || { getAttribute: function () { return ""; } }).getAttribute("src").slice(0, 23) })'));
      const catId = q1('SELECT id FROM categories WHERE name = ? AND business_type = ?', 'مشروبات', 'supermarket').id;
      A(f.name === 'عصير واجهة - بسك' && f.barcode === '6221234567892' && f.img === 'data:image/jpeg;base64,', 'form ' + JSON.stringify(f));
      A(f.cat === catId, 'category matched: ' + f.cat + ' vs ' + catId);
      await set('__pt.fld("سعر البيع")', '12'); await js('__pt.ok(); true'); await A(await noModal(), 'closed');
      const sv = q1('SELECT name, barcode, category_id, image, image_thumb FROM products WHERE barcode = ?', '6221234567892');
      A(sv && sv.name === 'عصير واجهة - بسك' && sv.category_id === catId && /^data:image\/jpeg;base64,/.test(sv.image) && /^data:image\/jpeg;base64,/.test(sv.image_thumb), 'saved ' + JSON.stringify(sv && [sv.name, sv.category_id]));
    } finally { if (prev === undefined) delete process.env.PQ_ERP_SCAN_HOSTS; else process.env.PQ_ERP_SCAN_HOSTS = prev; await new Promise((ok) => server.close(ok)); }
    // 5) بالكاميرا: جهاز تصوير وهمي (PQTEST_FAKE_CAM — يُولَّد بـ shoot/fake-cam.js) يعرض باركوداً بعد ثوانٍ خالية.
    //    كل مسار كاميرا طُلب من الصفحة يُسجَّل (بتغليف getUserMedia) ليُتحقق أن الكاميرا تُطفأ فعلاً بعد كل إيقاف —
    //    ولو لعنصر فُصل من الصفحة — وأن حلقة القراءة لا تبقى تعمل بعده (كانت تبقى: المكتبة لا تعيد مقبض إيقاف)
    const camBtn = '__pt.qa("#p-erp .ov button").filter(function (b) { return b.textContent.indexOf("كاميرا") >= 0; })[0]';
    await js('(function () { if (window.__camWrapped) return true; window.__camWrapped = true; window.__camStreams = []; window.__zxDecodes = 0; var md = navigator.mediaDevices, orig = md.getUserMedia.bind(md); md.getUserMedia = function (c) { return orig(c).then(function (s) { window.__camStreams.push(s); return s; }); }; var P = window.ZXing && ZXing.MultiFormatReader && ZXing.MultiFormatReader.prototype; if (P) { var od = P.decode; P.decode = function () { window.__zxDecodes++; return od.apply(this, arguments); }; } return true; })()');
    const STREAMS = 'window.__camStreams.map(function (s) { return s.getTracks().map(function (t) { return t.readyState; }).join(); }).join(" | ")';
    const NO_LIVE = 'window.__camStreams.length > 0 && window.__camStreams.every(function (s) { return s.getTracks().every(function (t) { return t.readyState === "ended"; }); })';
    const LAST_LIVE = 'window.__camStreams.length > 0 && window.__camStreams[window.__camStreams.length - 1].getVideoTracks().every(function (t) { return t.readyState === "live"; })';
    if (process.env.PQTEST_FAKE_CAM) {
      const path = require('path');
      A(/2770000000017/.test(path.basename(process.env.PQTEST_FAKE_CAM)), 'fake camera file must show 2770000000017: ' + process.env.PQTEST_FAKE_CAM);
      const playing = '__pt.qa("#p-erp .ov video").length === 1 && __pt.qa("#p-erp .ov video")[0].videoWidth > 0 && ' + LAST_LIVE;
      const errNow = () => js('JSON.stringify(window.__catErrs.splice(0))');
      // أ) تشغيل ثم إيقاف بالزر — بداية الفيديو خالية من أي رمز، فلا تقرأه الكاميرا قبل الإيقاف
      await openScan(); await A(await waitFor('!!' + camBtn, 8000), 'camera button not shown ' + await snap());
      await click(camBtn);
      await A(await waitFor(playing, 15000), 'camera video not playing: ' + await js('JSON.stringify(__pt.qa("#p-erp .ov video").map(function (v) { return [v.videoWidth, v.readyState, v.error && v.error.message]; }))') + ' streams=' + await js(STREAMS) + ' toasts ' + await toastsNow() + ' errs ' + await errNow());
      await click(camBtn); await A(await waitFor('__pt.qa("#p-erp .ov video").length === 0 && ' + NO_LIVE, 7000), 'camera not stopped by button: ' + await js(STREAMS));
      A((await js('window.__camStreams.length')) === 1, 'streams requested: ' + await js('window.__camStreams.length'));
      // ب) تشغيل ثانٍ ثم إغلاق النافذة بـ X وهي تعمل: الجهاز يُطفأ ولا يبقى مسار حياً
      await click(camBtn); await A(await waitFor(playing, 15000), 'camera not restarted: ' + await toastsNow());
      await js('__pt.close(); true'); await A(await noModal() && await waitFor(NO_LIVE, 7000), 'camera not stopped on close: ' + await js(STREAMS));
      // ج) إغلاق الماسح في أثناء بدء الكاميرا (بعد إعطاء الجهاز وقبل استقرار الفيديو): لا تبقى كاميرا مفتوحة ولا حلقة قراءة
      await openScan(); await A(await waitFor('!!' + camBtn, 8000), 'camera button 3 ' + await snap());
      await click(camBtn); await A(await waitFor('window.__camStreams.length === 3', 8000), 'stream 3 not requested: ' + await js(STREAMS));
      await js('__pt.close(); true'); await noModal();
      await sleep(2500); await A(await js(NO_LIVE), 'camera stayed on after closing during start: ' + await js(STREAMS));
      // د) حين يظهر الباركود في صورة الكاميرا يُقرأ: الصنف الموجود يُفتح للتعديل، والكاميرا تُطفأ بقراءته
      await openScan(); await A(await waitFor('!!' + camBtn, 8000), 'camera button 4 ' + await snap()); await click(camBtn);
      await A(await waitFor('/موجود لديك/.test(' + res + '.textContent) && ' + scanIn + '.value === "2770000000017"', 30000), 'camera decode: ' + await js(res + '.textContent + " | in=" + ' + scanIn + '.value + " | video=" + __pt.qa("#p-erp .ov video").length'));
      await A(await waitFor('__pt.qa("#p-erp .ov video").length === 0 && ' + NO_LIVE, 6000), 'camera not stopped after decode: ' + await js(STREAMS));
      await fclick('تعديل الصنف'); await A(await waitFor('!' + res + ' && !!__pt.fld("الباركود")', 7000), 'camera edit form ' + await snap());
      A((await val('الباركود')) === '2770000000017', 'camera edit form barcode');
      A(!(await js('!!document.querySelector("#p-erp video")')), 'camera element left');
      await js('__pt.close(); true'); await noModal();
      // لا حلقة قراءة تعمل بعد ذلك: عدد مرات فك الرمز لا يزيد خلال لحظة، وكل المسارات انتهت
      const d1 = await js('window.__zxDecodes'); await sleep(1800);
      A((await js('window.__zxDecodes')) === d1, 'decode loop still running after stop: ' + d1 + ' → ' + await js('window.__zxDecodes') + ' streams ' + await js(STREAMS));
      A(await js(NO_LIVE) && (await js('window.__camStreams.length')) === 4, 'streams at end: ' + await js(STREAMS));
    } else {
      // بلا PQTEST_FAKE_CAM: زر الكاميرا يظهر إذا وُجد جهاز تصوير فقط (وعلى جهاز بلا كاميرا لا يظهر)
      const hasCam = await js('navigator.mediaDevices.enumerateDevices().then(function (d) { return d.some(function (x) { return x.kind === "videoinput"; }); }, function () { return false; })');
      await openScan(); const shown = await waitFor('!!' + camBtn, 2500);
      await A(shown === hasCam, 'camera button shown ' + shown + ' but camera present ' + hasCam + ' ' + await snap());
      await fclick('إغلاق'); await waitFor('!' + res, 5000);
    }
    await noErrs();
    return process.env.PQTEST_FAKE_CAM ? 'camera ✓' : '';
  });
}

module.exports = { run };

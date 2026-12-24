// ============================================================
// ProQuote — فحص أدوات شاشة الأصناف في الخلفية (--probe-erp)
// مصغّر صورة الصنف مع القائمة، توليد كود وباركود غير مكررين، والبحث الخارجي للماسح بخادم محلي.
// يُستدعى من shoot/probe-erp.js بعد فحص الخلفية وعلى القاعدة نفسها (مجلد معزول).
// ============================================================
'use strict';

const http = require('http');

const THUMB_RE = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/;
const eanOk = (c) => { let s = 0; for (let i = 0; i < 12; i++) s += Number(c[i]) * (i % 2 ? 3 : 1); return /^\d{13}$/.test(c) && String((10 - (s % 10)) % 10) === c[12]; };

async function run({ T, E, M, as, d }) {
  const { nativeImage } = require('electron');
  // A محلي يذكر رقم السطر داخل هذا الملف (A العام يذكر أسطر ملفيه فقط)
const A = (cond, msg) => { if (!cond) { const st = String(new Error('').stack).split('\n'); const m = /probe-erp-(?:ui-)?catalog\.js:(\d+)/.exec(st[2] || ''); throw new Error((msg || 'لم يتحقق الشرط') + (m ? ' @catalog:' + m[1] : '')); } };

  await T('أصناف — مصغّر الصورة: يُحفظ مع الصنف، ويُرسل مع صف القائمة بدل الصورة الكاملة، ويُنشأ لما حفظ قبله عند العرض', async () => {
    const en = await M.call('professions.enable', { id: 'supermarket' }); A(en.ok, 'enable supermarket: ' + JSON.stringify(en.error));
    const buf = Buffer.alloc(40 * 30 * 4, 255); // أبيض معتم
    const png = 'data:image/png;base64,' + nativeImage.createFromBitmap(buf, { width: 40, height: 30 }).toPNG().toString('base64');
    const x = await M.call('catalog.save', { name: 'صنف بصورة', sku: 'IMG-1', price: 5, business_type: 'supermarket', image: png });
    A(x.ok, 'save ok: ' + JSON.stringify(x.error));
    A(x.data.image === png && THUMB_RE.test(x.data.image_thumb || ''), 'save fields: ' + JSON.stringify([x.data.image === png, x.data.image_thumb && x.data.image_thumb.slice(0, 40)]));
    const row = d.prepare('SELECT image, image_thumb FROM products WHERE id = ?').get(x.data.id);
    A(row && row.image === png && row.image_thumb === x.data.image_thumb, 'column not stored');
    let l = await M.call('catalog.list', { q: 'صنف بصورة', limit: 5 });
    let r0 = l.ok && l.data.rows.find(r => r.id === x.data.id);
    A(r0 && !Object.prototype.hasOwnProperty.call(r0, 'image') && r0.image_thumb === x.data.image_thumb, 'list row: ' + JSON.stringify(r0 && Object.keys(r0).filter(k => /image/.test(k))));
    // ما حفظ قبل المصغّرات (image_thumb فارغ): يُنشأ عند العرض ويُخزَّن لمن يملك الكتابة
    d.prepare('UPDATE products SET image_thumb = NULL WHERE id = ?').run(x.data.id);
    l = await M.call('catalog.list', { q: 'صنف بصورة', limit: 5 });
    r0 = l.ok && l.data.rows.find(r => r.id === x.data.id);
    A(r0 && THUMB_RE.test(r0.image_thumb || '') && THUMB_RE.test(d.prepare('SELECT image_thumb FROM products WHERE id = ?').get(x.data.id).image_thumb || ''), 'backfill by manager');
    // وقارئ فقط: يرى المصغّر من غير أن يكتب في القاعدة
    d.prepare('UPDATE products SET image_thumb = NULL WHERE id = ?').run(x.data.id);
    const VV = as('u_viw', 'view'); await VV.open();
    const lv = await VV.call('catalog.list', { q: 'صنف بصورة', limit: 5 });
    const rv = lv.ok && lv.data.rows.find(r => r.id === x.data.id);
    A(rv && THUMB_RE.test(rv.image_thumb || '') && d.prepare('SELECT image_thumb FROM products WHERE id = ?').get(x.data.id).image_thumb === null, 'read-only backfill: ' + JSON.stringify(lv.error || ''));
    // حذف الصورة يحذف مصغّرها، وصورة غير صالحة لا تُحفظ ولا مصغّر لها
    const y = await M.call('catalog.save', { id: x.data.id, name: 'صنف بصورة', sku: 'IMG-1', price: 5, business_type: 'supermarket', image: '' });
    A(y.ok && y.data.image === null && !y.data.image_thumb, 'cleared');
    const z = await M.call('catalog.save', { name: 'صنف بصورة رابعة', sku: 'IMG-4', price: 1, business_type: 'supermarket', image: 'data:text/plain;base64,QUJD', image_thumb: 'data:text/plain;base64,QUJD' });
    A(z.ok && z.data.image === null && !z.data.image_thumb, 'invalid ignored');
    return '';
  });

  await T('أصناف — توليد كود تلقائي: بعد آخر كود قائم ببادئته، متتابع، لا يتكرر مع صنف قائم (ولو بحروف مختلفة الحالة) أو محذوف، وبلا بادئة أيضاً', async () => {
    let a = await M.call('catalog.nextCode', { prefix: 'GEN-', width: 5 });
    A(a.ok && a.data.code === 'GEN-00001' && a.data.prefix === 'GEN-' && a.data.width === 5, JSON.stringify(a));
    a = await M.call('catalog.nextCode', { prefix: 'GEN-', width: 5 });
    A(a.data.code === 'GEN-00001', 'stable before saving: ' + a.data.code);
    const s1 = await M.call('catalog.save', { name: 'مولّد كود 1', sku: a.data.code, price: 1, business_type: 'supermarket' });
    A(s1.ok, JSON.stringify(s1.error));
    a = await M.call('catalog.nextCode', { prefix: 'GEN-', width: 5 });
    A(a.data.code === 'GEN-00002', 'after save: ' + a.data.code);
    const s7 = await M.call('catalog.save', { name: 'مولّد كود 7', sku: 'GEN-00007', price: 1, business_type: 'supermarket' });
    a = await M.call('catalog.nextCode', { prefix: 'GEN-', width: 5 });
    A(a.data.code === 'GEN-00008', 'after highest: ' + a.data.code);
    // كود صنف محذوف لا يُعاد استخدامه
    const q1 = await M.call('catalog.save', { name: 'مولّد كود X', sku: 'GX-00001', price: 1, business_type: 'supermarket' });
    const del = await M.call('catalog.remove', { id: q1.data.id }); A(del.ok, JSON.stringify(del.error));
    a = await M.call('catalog.nextCode', { prefix: 'GX-', width: 5 });
    A(a.data.code === 'GX-00002', 'deleted not reused: ' + a.data.code);
    // كود قائم بحروف مختلفة الحالة (المقارنة بلا حالة): يقفز عليه
    const low = await M.call('catalog.save', { name: 'مولّد كود صغير', sku: 'gx-00002', price: 1, business_type: 'supermarket' });
    A(low.ok, JSON.stringify(low.error));
    a = await M.call('catalog.nextCode', { prefix: 'GX-', width: 5 });
    A(a.data.code === 'GX-00003', 'case-insensitive skip: ' + a.data.code);
    // رموز خاصة ومسافات في البادئة: المسافات تُحذف والرموز لا تفسد المطابقة
    a = await M.call('catalog.nextCode', { prefix: 'A . B+', width: 4 });
    A(a.ok && a.data.code === 'A.B+0001' && a.data.prefix === 'A.B+', JSON.stringify(a));
    const sp = await M.call('catalog.save', { name: 'رموز خاصة', sku: 'A.B+0001', price: 1, business_type: 'supermarket' });
    a = await M.call('catalog.nextCode', { prefix: 'A.B+', width: 4 });
    A(a.data.code === 'A.B+0002', 'after special: ' + a.data.code);
    // بلا بادئة: رقم صريح بعرضه، لا يتكرر مع قائم
    a = await M.call('catalog.nextCode', { prefix: '', width: 6 });
    A(a.ok && /^\d{6}$/.test(a.data.code), a.data.code);
    let b = await M.call('catalog.nextCode', { prefix: '', width: 6 });
    A(b.data.code === a.data.code, 'stable');
    const n1 = await M.call('catalog.save', { name: 'رقم صريح', sku: a.data.code, price: 1, business_type: 'supermarket' });
    A(n1.ok, JSON.stringify(n1.error));
    b = await M.call('catalog.nextCode', { prefix: '', width: 6 });
    A(/^\d{6}$/.test(b.data.code) && b.data.code !== a.data.code, 'next numeric: ' + b.data.code);
    // الحفظ يرفض تكرار الكود المولّد لصنف آخر
    const dup = await M.call('catalog.save', { name: 'مكرر', sku: 'GEN-00001', price: 1, business_type: 'supermarket' });
    A(E(dup, 'DUP_SKU'), JSON.stringify(dup.error));
    // قارئ فقط يملك الأداة (قراءة)، وبادئة أطول من الكود ترفض برسالة
    const VV = as('u_viw', 'view'); await VV.open();
    const rv = await VV.call('catalog.nextCode', { prefix: 'RO-', width: 5 });
    A(rv.ok && rv.data.code === 'RO-00001', JSON.stringify(rv.error || rv.data));
    // بادئة أطول من المسموح تُقص لثلاثين حرفاً (أقصى ما يقبل حقل البادئة) فلا يخطئ الأمر
    const lng = await M.call('catalog.nextCode', { prefix: 'X'.repeat(80), width: 12 });
    A(lng.ok && lng.data.code === 'X'.repeat(30) + '000000000001', JSON.stringify(lng.error || lng.data));
    // عرض خانة واحدة: بعد نفاد أرقامها التسعة يستمر برقم أعرض بدل أن يكرر قائماً
    a = await M.call('catalog.nextCode', { prefix: 'W1-', width: 1 });
    A(a.ok && a.data.code === 'W1-1', a.data && a.data.code);
    for (let i = 1; i <= 9; i++) { const w = await M.call('catalog.save', { name: 'خانة واحدة ' + i, sku: 'W1-' + i, price: 1, business_type: 'supermarket' }); A(w.ok, JSON.stringify(w.error)); }
    a = await M.call('catalog.nextCode', { prefix: 'W1-', width: 1 });
    A(a.ok && a.data.code === 'W1-10', 'overflow: ' + a.data.code);
    return '';
  });

  await T('أصناف — توليد باركود تلقائي: EAN-13 صحيح الرقم التحققي يبدأ بـ 2، متتابع، لا يتكرر مع باركود قائم أو إضافي أو محذوف', async () => {
    let a = await M.call('catalog.nextBarcode', { prefix: '77' });
    A(a.ok && a.data.code === '2770000000017' && a.data.head === '277' && eanOk(a.data.code), JSON.stringify(a));
    a = await M.call('catalog.nextBarcode', { prefix: '77' });
    A(a.data.code === '2770000000017', 'stable before saving: ' + a.data.code);
    const s1 = await M.call('catalog.save', { name: 'باركود مولّد 1', barcode: a.data.code, price: 1, business_type: 'supermarket' });
    A(s1.ok, JSON.stringify(s1.error));
    a = await M.call('catalog.nextBarcode', { prefix: '77' });
    A(a.data.code === '2770000000024' && eanOk(a.data.code), 'after save: ' + a.data.code);
    // باركود إضافي لصنف آخر بالرقم التالي: يقفز عليه
    const s3 = await M.call('catalog.save', { name: 'باركود مولّد 3', barcode: '2999000000019', barcodes: ['2770000000031'], price: 1, business_type: 'supermarket' });
    A(s3.ok, JSON.stringify(s3.error));
    a = await M.call('catalog.nextBarcode', { prefix: '77' });
    A(a.data.code === '2770000000048' && eanOk(a.data.code), 'skips extra barcode: ' + a.data.code);
    // باركود صنف محذوف لا يُعاد استخدامه
    const q1 = await M.call('catalog.save', { name: 'باركود مولّد X', barcode: '2880000000013', price: 1, business_type: 'supermarket' });
    const del = await M.call('catalog.remove', { id: q1.data.id }); A(del.ok, JSON.stringify(del.error));
    a = await M.call('catalog.nextBarcode', { prefix: '88' });
    A(a.data.code === '2880000000020' && eanOk(a.data.code), 'deleted not reused: ' + a.data.code);
    // بادئة غير رقمية أو ناقصة أو غائبة: تُصحح — رقم واحد يُسبق بصفر، وما ليس رقماً يصير 00
    for (const p of [{}, { prefix: 'ab' }, { prefix: '7' }]) { a = await M.call('catalog.nextBarcode', p); A(a.ok && a.data.head === '2' + (p.prefix === '7' ? '07' : '00') && eanOk(a.data.code), JSON.stringify(a)); }
    // بادئات مختلفة لا تتداخل
    const b5 = await M.call('catalog.nextBarcode', { prefix: '55' });
    A(b5.ok && b5.data.code.indexOf('255') === 0 && eanOk(b5.data.code), b5.data.code);
    // الحفظ يرفض تكرار الباركود المولّد لصنف آخر
    const dup = await M.call('catalog.save', { name: 'مكرر', barcode: '2770000000017', price: 1, business_type: 'supermarket' });
    A(E(dup, 'DUP_BARCODE'), JSON.stringify(dup.error));
    return '';
  });

  await T('أصناف — ماسح الباركود: البحث الخارجي (بخادم محلي) يجلب الاسم والصورة المصغّرة والتصنيفات من القاعدة التي تجده، ولا يُرسل إلا رقم الباركود، وبلا شبكة أو لغير المووجد يعيد «غير موجود»', async () => {
    const png = nativeImage.createFromBitmap(Buffer.alloc(400 * 300 * 4, 200), { width: 400, height: 300 }).toPNG();
    const seen = []; let mode = 'ok';
    const server = http.createServer((req, res) => {
      seen.push(req.method + ' ' + req.url + ' | ' + (req.headers['content-length'] || 0));
      if (req.url.indexOf('/img/') >= 0) { res.setHeader('Content-Type', 'image/png'); return res.end(png); }
      if (mode === 'down') { req.socket.destroy(); return; }
      res.setHeader('Content-Type', 'application/json');
      const code = (/product\/(\d+)/.exec(req.url) || [])[1];
      if (req.url.indexOf('/food/') === 0 && code === '6221023000011') return res.end(JSON.stringify({ status: 1, product: { product_name: 'عصير برتقال', brands: 'جهينة, أخرى', image_url: 'http://127.0.0.1:' + server.address().port + '/img/juice.png', quantity: '1 لتر', categories_tags: ['en:beverages', 'en:juices'] } }));
      if (req.url.indexOf('/beauty/') === 0 && code === '6221023000028') return res.end(JSON.stringify({ status: 1, product: { product_name: 'شامبو', brands: '', categories_tags: ['en:hair'] } }));
      res.end(JSON.stringify({ status: 0, status_verbose: 'product not found' }));
    });
    await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
    const base = 'http://127.0.0.1:' + server.address().port;
    const prev = process.env.PQ_ERP_SCAN_HOSTS; process.env.PQ_ERP_SCAN_HOSTS = base + '/food,' + base + '/beauty';
    try {
      const r1 = await M.call('catalog.scanInfo', { code: '6221023000011' });
      A(r1.ok && r1.data.found && r1.data.name === 'عصير برتقال - جهينة' && r1.data.brand === 'جهينة' && r1.data.quantity === '1 لتر' && r1.data.source === 'food' && r1.data.categories.join() === 'en:beverages,en:juices', JSON.stringify(r1));
      A(THUMB_RE.test(r1.data.image || ''), 'image: ' + String(r1.data.image).slice(0, 40));
      const im = nativeImage.createFromBuffer(Buffer.from(r1.data.image.split(',')[1], 'base64'));
      A(im.getSize().width === 360 && im.getSize().height === 270, 'thumb size ' + JSON.stringify(im.getSize()));
      // ليست في القاعدة الأولى فتُوجد في الثانية، وبلا صورة
      const r2 = await M.call('catalog.scanInfo', { code: '6221023000028' });
      A(r2.ok && r2.data.found && r2.data.name === 'شامبو' && r2.data.source === 'beauty' && r2.data.image === '', JSON.stringify(r2));
      // غير موجود في أي قاعدة: يُسأل عنه كل مصدر بلا رمي خطأ
      seen.length = 0;
      const r3 = await M.call('catalog.scanInfo', { code: '6221023000035' });
      A(r3.ok && r3.data.found === false, JSON.stringify(r3));
      const q = '/api/v2/product/6221023000035?fields=product_name,brands,image_url,quantity,categories_tags';
      // كل طلب GET يحمل رقم الباركود وحده في مساره، بلا نص ولا بيانات أخرى (طول النص 0)
      A(seen.length === 4 && seen[0] === 'GET /food' + q + ' | 0' && seen[1] === 'GET /beauty' + q + ' | 0' && seen[2] === seen[0] && seen[3] === seen[1], 'requests: ' + JSON.stringify(seen));
      // كود داخلي ليس باركود منتج: لا يُبحث عنه خارجياً
      seen.length = 0;
      const r4 = await M.call('catalog.scanInfo', { code: 'PR-1' });
      A(r4.ok && r4.data.found === false && r4.data.reason === 'not-barcode' && seen.length === 0, JSON.stringify(r4));
      // الشبكة مقطوعة: «غير موجود» بلا رمي خطأ وبلا تعليق طويل
      mode = 'down'; const t0 = Date.now();
      const r5 = await M.call('catalog.scanInfo', { code: '6221023000011' });
      A(r5.ok && r5.data.found === false && Date.now() - t0 < 15000, JSON.stringify(r5) + ' ' + (Date.now() - t0) + 'ms');
      // قارئ فقط يملك الأمر
      const VV = as('u_viw', 'view'); await VV.open();
      const r6 = await VV.call('catalog.scanInfo', { code: 'ABC' });
      A(r6.ok && r6.data.found === false, JSON.stringify(r6.error || r6.data));
    } finally { if (prev === undefined) delete process.env.PQ_ERP_SCAN_HOSTS; else process.env.PQ_ERP_SCAN_HOSTS = prev; await new Promise((ok) => server.close(ok)); }
    return '';
  });

  await T('أصناف — تفضيلات ERP لذاكرة الجهاز (بادئة الكود المولّد، البحث الخارجي في الماسح، صوت شاشة المطبخ، القسم المفتوح أخيراً) محلية: لا تُخزَّن في قاعدة الشركة', async () => {
    const bs = require('../src/main/bootstore');
    // كان صوت شاشة المطبخ (pqerp:kds_sound) يُكتب في قاعدة الشركة: كل مفتاح يبدأ بـ pqerp_ أو pqerp: محلي
    for (const k of ['pqerp:gen', 'pqerp:scan', 'pqerp:kds_sound', 'pqerp_prof:1', 'pqerp_any_future_pref']) A(!bs.isRendererKey(k) && !bs.isBootKey(k), 'device key treated as company data: ' + k);
    for (const k of ['pq5_s', 'pq5_dc', 'pq5_f:abc', 'pq5_ft:abc', 'ei_test_x']) A(bs.isRendererKey(k), 'program key rejected: ' + k);
    A(bs.isBootKey('pq5_s') && !bs.isBootKey('pq5_f:abc'), 'boot keys');
    return '';
  });
}

module.exports = { run };

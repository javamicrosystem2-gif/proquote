'use strict';
// ============================================================
// مسح منتج جديد بالباركود — أداة «مسح باركود» في شاشة الأصناف.
// الصنف الموجود في القاعدة يُفتح للتعديل (فلا يُضاف مكرراً). وغير الموجود تُبحث بياناته
// الأساسية (الاسم والصورة والتصنيف والكمية) في قواعد بيانات المنتجات المفتوحة من مؤسسة
// Open Facts (أغذية · تجميل · أغذية حيوانات · منتجات عامة) ليُفتح نموذج الإضافة معبأداً بها.
// يُرسل رقم الباركود وحده — لا اسم ولا سعر ولا أي بيانات من النظام — ولا يُحفظ شيء إلا
// إذا حفظ المستخدم الصنف. بلا إنترنت أو دون نتيجة: يُفتح النموذج بالباركود وحده.
// ============================================================
const net = require('electron').net;
const { str, imageThumb } = require('./common');

const SOURCES = [
  { id: 'food', host: 'world.openfoodfacts.org' },
  { id: 'beauty', host: 'world.openbeautyfacts.org' },
  { id: 'pet', host: 'world.openpetfoodfacts.org' },
  { id: 'product', host: 'world.openproductsfacts.org' }
];
const FIELDS = 'product_name,brands,image_url,quantity,categories_tags';
const UA = 'ProQuote-Desktop (ERP product scanner)';
const MAX_JSON = 512 * 1024, MAX_IMG = 3 * 1024 * 1024;

// للفحص الآلي وحده: خادم محلي بدل القواعد العامة (PQ_ERP_SCAN_HOSTS)
function sources() {
  const env = process.env.PQ_ERP_SCAN_HOSTS;
  if (!env) return SOURCES;
  const hs = env.split(',').map(s => s.trim()).filter(Boolean);
  return hs.length ? SOURCES.map((s, i) => Object.assign({}, s, { host: hs[i % hs.length] })) : SOURCES;
}
function base(s) { return /^https?:\/\//.test(s.host) ? s.host : 'https://' + s.host; }

// جلب محدود الوقت والحجم: يعيد null إن فشل أو تجاوز
async function get(url, maxBytes, ms) {
  if (!(ms > 0)) return null;
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), ms);
  try {
    const res = await net.fetch(url, { signal: ac.signal, headers: { 'User-Agent': UA }, redirect: 'follow' });
    if (!res.ok) return null;
    if (Number(res.headers.get('content-length') || 0) > maxBytes) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.length <= maxBytes ? buf : null;
  } catch (_) { return null; } finally { clearTimeout(t); }
}

module.exports = {
  'catalog.scanInfo': { need: 'catalog.read', async fn(ctx, a) {
    // يُبحث خارجياً عن باركود حقيقي فقط (EAN-8 · UPC-12 · EAN-13 · GTIN-14)؛ كود داخلي لا يُبحث عنه
    const code = String((a && a.code) || '').replace(/\D/g, '');
    if (!/^(\d{8}|\d{12}|\d{13}|\d{14})$/.test(code)) return { found: false, reason: 'not-barcode' };
    const deadline = Date.now() + 20000;
    for (const s of sources()) {
      const left = deadline - Date.now();
      if (left <= 0) break;
      try {
        const buf = await get(base(s) + '/api/v2/product/' + code + '?fields=' + FIELDS, MAX_JSON, Math.min(9000, left));
        if (!buf) continue;
        const j = JSON.parse(buf.toString('utf8'));
        const p = j && j.product;
        if (!p || j.status !== 1 || typeof p.product_name !== 'string' || !p.product_name.trim()) continue;
        let image = '';
        // صورة المنتج تُصغَّر هنا إلى ما تقبله بطاقة الصنف قبل أن تصل الواجهة
        if (typeof p.image_url === 'string' && /^https?:\/\//i.test(p.image_url)) {
          const ib = await get(p.image_url, MAX_IMG, Math.min(10000, deadline - Date.now()));
          if (ib) image = imageThumb('data:image/jpeg;base64,' + ib.toString('base64'), 360) || '';
        }
        const name = str(p.product_name, 180);
        const brand = str(String(p.brands || '').split(',')[0], 60);
        return { found: true, name: brand && name.toLowerCase().indexOf(brand.toLowerCase()) < 0 ? name + ' - ' + brand : name, brand, quantity: str(p.quantity, 60),
          categories: Array.isArray(p.categories_tags) ? p.categories_tags.filter(x => typeof x === 'string').slice(0, 6) : [], image, source: s.id };
      } catch (_) { /* تعذر الوصول لهذه القاعدة: تُجرَّب التالية */ }
    }
    return { found: false };
  } }
};

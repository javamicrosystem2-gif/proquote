'use strict';
// ============================================================
// ProQuote — دمج مستندات ملف في PDF واحد («تحميل الكل» في قسم المستندات)
// ملفات PDF تُنسخ صفحاتها كما هي، وكل صورة تُلائم صفحة A4 (عرضية إن كانت أعرض منها
// طولاً) من وسطها. كانت صفحة الصورة بمقاس بكسلاتها (صفحة مسح 300dpi نحو 87×124 سم)
// فيُطبع PDF المدموج مقصوصاً بحجمه الحقيقي.
// الصيغة تُعرف من نوع الملف أو من بياناته إن لم يذكر نوعه (بعض أجهزة ويندوز لا تعطي
// الملفات نوعها)، وما لا يُدمج يُعَدّ فيُخبر به المستخدم لا أن يختفي بصمت.
// صور الهاتف ذات اتجاه EXIF والصيغ التي لا تقبلها PDF (WebP/GIF/BMP/SVG) تُعتدل
// وتُعاد ترميزها بمحرك العرض في الواجهة قبل الإرسال (_dcMergePrep).
// ============================================================
const { PDFDocument } = require('pdf-lib');

const A4W = 595.28, A4H = 841.89; // نقاط

async function mergeAll(payload) {
  const files = ((payload && payload.files) || []).filter(x => x && x.data);
  if (!files.length) return { ok: false, error: 'لا توجد ملفات للدمج' };
  const out = await PDFDocument.create();
  let pages = 0, skipped = 0;
  for (const x of files) {
    const data = String(x.data || '');
    // نسخة مستقلة تبدأ من الصفر: Node يوزّع الملفات الصغيرة من مستودع مشترك فيكون لكل منها إزاحة،
    // وقارئ JPEG في pdf-lib يقرأ من أول الذاكرة لا من إزاحة الملف فيرفضه («SOI not found»)
    const buf = Uint8Array.from(Buffer.from(data.split(',')[1] || '', 'base64'));
    const name = String(x.name || x.title || '');
    const mime = (x.type || (/^data:([^;,]+)[;,]/.exec(data) || [])[1] || '').toLowerCase();
    const isPdf = mime.includes('pdf') || /\.pdf$/i.test(name);
    const isPng = mime.includes('png') || /\.png$/i.test(name);
    const isJpg = /jpeg|jpg/.test(mime) || /\.jpe?g$/i.test(name);
    try {
      if (isPdf) {
        const src = await PDFDocument.load(buf, { ignoreEncryption: true });
        const cp = await out.copyPages(src, src.getPageIndices());
        cp.forEach(pg => { out.addPage(pg); pages++; });
      } else if (isPng || isJpg) {
        const img = isPng ? await out.embedPng(buf) : await out.embedJpg(buf);
        const land = img.width > img.height, pw = land ? A4H : A4W, ph = land ? A4W : A4H;
        const s = Math.min(pw / img.width, ph / img.height), w = img.width * s, h = img.height * s;
        const pg = out.addPage([pw, ph]);
        pg.drawImage(img, { x: (pw - w) / 2, y: (ph - h) / 2, width: w, height: h });
        pages++;
      } else skipped++;
    } catch (e) { skipped++; console.error('[dc-merge] skip', (x.title || x.name || ''), e.message); }
  }
  if (!pages) return { ok: false, error: 'تعذر دمج الملفات — الصيغ غير مدعومة للدمج' };
  const bytes = await out.save();
  return { ok: true, pages, skipped, b64: Buffer.from(bytes).toString('base64'), name: ((payload && payload.name) || 'folder') };
}

module.exports = { mergeAll };

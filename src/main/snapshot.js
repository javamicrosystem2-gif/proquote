// ============================================================
// ProQuote — لقطة بكسلية عالية الدقة لمحتوى الطباعة
// (ضمان «المطبوع = المعاينة»): نرندر الـHTML في نافذة خارج الشاشة
// (offscreen — بلا سقف لارتفاع الشاشة فالصفحات الطويلة تُلتقط كاملة)
// بنفس محرك المعاينة وخطوطها ثم capturePage → PNG يُطبع كصورة
// بأبعاد الصفحة بالضبط — بلا CSS طباعة ولا تحويلات
// ============================================================
'use strict';

const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const PXMM = 3.7795; // 96dpi → مم
const MAX_HMM = 1200; // سقف الطول التلقائي (مم)

// تجهيز HTML بوسم <base> إن لم يوجد (+ تكبير الصفحة بعامل الدقة إن طُلب) + ملف مؤقت
function prep(html, base, dpi) {
  let h = String(html || '');
  if (base && !/<base\s/i.test(h)) {
    if (/<head[^>]*>/i.test(h)) h = h.replace(/<head[^>]*>/i, m => m + '<base href="' + base.replace(/"/g, '%22') + '">');
    else h = '<base href="' + base.replace(/"/g, '%22') + '">' + h;
  }
  if (dpi) {
    // تكبير الصفحة بعامل الدقة: مقاسات mm في المحتوى تملأ نافذة الالتقاط (wpx×hpx) بالضبط
    const zoomCss = '<style>html{zoom:' + dpi + '}</style>';
    if (/<\/head>/i.test(h)) h = h.replace(/<\/head>/i, zoomCss + '</head>');
    else h = zoomCss + h;
  }
  const file = path.join(app.getPath('userData'), 'pq-snap-' + Date.now() + '-' + Math.round(Math.random() * 1e6) + '.html');
  fs.writeFileSync(file, h, 'utf8');
  return file;
}
const drop = (f) => { if (f) { try { fs.unlinkSync(f); } catch (_) {} } };
const OFFSCREEN = { sandbox: false, offscreen: true, backgroundThrottling: false };
const fontsReady = (wc) => Promise.race([
  wc.executeJavaScript('document.fonts && document.fonts.ready ? document.fonts.ready.then(() => 1) : 1', true).catch(() => 1),
  new Promise(r => setTimeout(r, 2500))
]);

async function snapshotCapture(opts) {
  const o = opts || {};
  if (process.env.PQ_PRINT_DRY === '1') {
    return { ok: true, dry: true, b64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==' };
  }
  let win = null, tmpFile = null, measureWin = null, measureFile = null;
  try {
    const dpi = Math.min(4, Math.max(2, parseFloat(o.dpi) || 3));
    const wmm = parseFloat(o.wmm) || 100;
    let hmm = parseFloat(o.hmm) || 0;
    const base = String(o.baseHref || '');
    // ===== الطول التلقائي: قياس ارتفاع المحتوى بلا تكبير في نافذة بعرض الصفحة نفسه =====
    // (نافذة قصيرة الارتفاع: scrollHeight لا يقل عن ارتفاع النافذة — بنافذة 600px كان الطول يُقاس 600 دائماً فيُطبع نصف الورقة فارغاً)
    if (hmm <= 0) {
      measureWin = new BrowserWindow({ show: false, width: Math.max(80, Math.round(wmm * PXMM)), height: 80, useContentSize: true, skipTaskbar: true, frame: false, webPreferences: { sandbox: false, backgroundThrottling: false } });
      measureFile = prep(o.html, base);
      await measureWin.webContents.loadFile(measureFile);
      await fontsReady(measureWin.webContents);
      await new Promise(r => setTimeout(r, 300));
      const px = await measureWin.webContents.executeJavaScript('Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0)', true);
      hmm = Math.min(MAX_HMM, Math.max(10, Math.round(((px / PXMM) + 0.3) * 10) / 10));
    }
    const wpx = Math.max(80, Math.round(wmm * PXMM * dpi));
    const hpx = Math.max(80, Math.round(hmm * PXMM * dpi));
    tmpFile = prep(o.html, base, dpi);
    // نافذة خارج الشاشة: تُحمّل أولاً بمقاس صغير ثم تُكبَّر للمقاس الكامل (لا سقف لارتفاع الشاشة)
    win = new BrowserWindow({ show: false, width: 800, height: 600, useContentSize: true, skipTaskbar: true, frame: false, webPreferences: OFFSCREEN });
    await win.webContents.loadFile(tmpFile);
    drop(tmpFile); tmpFile = null;
    win.setContentSize(wpx, hpx);
    await fontsReady(win.webContents);
    await new Promise(r => setTimeout(r, 450));
    const img = await win.webContents.capturePage();
    if (!img || img.isEmpty()) return { ok: false, error: 'لقطة فارغة' };
    const sz = img.getSize();
    if (sz.width !== wpx || sz.height !== hpx) return { ok: false, error: 'مقاس اللقطة ' + sz.width + '×' + sz.height + ' لا يطابق المطلوب ' + wpx + '×' + hpx };
    return { ok: true, b64: img.toPNG().toString('base64'), w: wpx, h: hpx, wmm: wmm, hmm: hmm };
  } catch (e) { return { ok: false, error: e.message }; }
  finally {
    drop(tmpFile); drop(measureFile);
    try { if (win) win.destroy(); } catch (_) {}
    try { if (measureWin) measureWin.destroy(); } catch (_) {}
  }
}

module.exports = { snapshotCapture };

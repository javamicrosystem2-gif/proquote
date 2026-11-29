// ============================================================
// ProQuote — لقطة بكسلية عالية الدقة لمحتوى الطباعة
// (الحل الجذري للطباعة الفارغة): نرندر الـHTML في نافذة مخفية
// خارج الشاشة بنفس محرك المعاينة (file: origin لتحميل الخطوط)
// ثم capturePage → PNG يُطبع كصورة بأبعاد الصفحة بالضبط —
// الورق يطابق المعاينة بكسلاً ببكسل بلا CSS طباعة ولا تحويلات scale
// ============================================================
'use strict';

const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const PXMM = 3.7795; // 96dpi → مم

async function snapshotCapture(opts) {
  const o = opts || {};
  if (process.env.PQ_PRINT_DRY === '1') {
    return { ok: true, dry: true, b64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==' };
  }
  let win = null, tmpFile = null;
  try {
    const dpi = Math.min(4, Math.max(2, parseFloat(o.dpi) || 3));
    const wmm = parseFloat(o.wmm) || 100, hmm = parseFloat(o.hmm) || 50;
    const wpx = Math.max(80, Math.round(wmm * PXMM * dpi));
    const hpx = Math.max(80, Math.round(hmm * PXMM * dpi));
    let html = String(o.html || '');
    const base = String(o.baseHref || '');
    if (base && !/<base\s/i.test(html)) {
      if (/<head[^>]*>/i.test(html)) html = html.replace(/<head[^>]*>/i, m => m + '<base href="' + base.replace(/"/g, '%22') + '">');
      else html = '<base href="' + base.replace(/"/g, '%22') + '">' + html;
    }
    tmpFile = path.join(app.getPath('userData'), 'pq-snap-' + Date.now() + '.html');
    // تكبير الصفحة بعامل الدقة: مقاسات mm في المحتوى تملأ نافذة الالتقاط (wpx×hpx) بالضبط
    const zoomCss = '<style>html{zoom:' + dpi + '}</style>';
    if (/<\/head>/i.test(html)) html = html.replace(/<\/head>/i, zoomCss + '</head>');
    else html = zoomCss + html;
    fs.writeFileSync(tmpFile, html, 'utf8');
    win = new BrowserWindow({ show: false, width: wpx, height: hpx, useContentSize: true, skipTaskbar: true, frame: false, webPreferences: { sandbox: false, backgroundThrottling: false } });
    try { win.setPosition(-32000, 0); win.showInactive(); } catch (_) {}
    await win.webContents.loadFile(tmpFile);
    try { await win.webContents.executeJavaScript('document.fonts&&document.fonts.ready?document.fonts.ready.then(()=>1):1', true); } catch (_) {}
    await new Promise(r => setTimeout(r, 500));
    const img = await win.webContents.capturePage();
    if (!img || img.isEmpty()) return { ok: false, error: 'لقطة فارغة' };
    return { ok: true, b64: img.toPNG().toString('base64'), w: wpx, h: hpx };
  } catch (e) { return { ok: false, error: e.message }; }
  finally {
    try { if (win) win.destroy(); } catch (_) {}
    try { if (tmpFile) fs.unlinkSync(tmpFile); } catch (_) {}
  }
}

module.exports = { snapshotCapture };

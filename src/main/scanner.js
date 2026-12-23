// ============================================================
// ProQuote — الماسح الضوئي (Windows Image Acquisition عبر PowerShell)
// يعيد الصور base64 مباشرة — الواجهة بلا Node (contextIsolation)
// ولا تستطيع قراءة الملفات بنفسها
// ============================================================
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { nativeImage } = require('electron');

// قراءة صفحات الماسح من القرص وإرجاعها base64 مع نوع كل صفحة.
// مسح 300dpi بصيغة PNG يبلغ 10–25MB للصفحة: يُحوَّل إلى JPEG (نحو 1–3MB) بلا فرق
// مرئي على الورق — وكان حفظ صفحات PNG بالحجم الكامل يمتلئ به مخزن الملفات سريعاً
function readAndCompress(files) {
  return new Promise((resolve) => {
    const filesB64 = [], types = [];
    for (const fp of files) {
      try {
        let type = 'image/png', buf = null;
        try {
          const img = nativeImage.createFromPath(fp);
          if (!img.isEmpty()) { const jpg = img.toJPEG(85); if (jpg && jpg.length) { buf = jpg; type = 'image/jpeg'; } }
        } catch (_) {}
        if (!buf) buf = fs.readFileSync(fp);
        types.push(type);
        filesB64.push(buf.toString('base64'));
        try { fs.unlinkSync(fp); } catch (_) {}
      } catch (e) { filesB64.push(null); types.push(null); }
    }
    const good = [], goodTypes = [];
    filesB64.forEach((b, i) => { if (b) { good.push(b); goodTypes.push(types[i]); } });
    if (!good.length) return resolve({ ok: false, error: 'تعذر قراءة الصور الممسوحة من القرص' });
    resolve({ ok: true, files: good, types: goodTypes });
  });
}

async function acquireScanner(cfg) {
  const c = cfg || {};
  // وضع الاختبار بلا عتاد (PQ_SCAN_MOCK=1): صفحة PNG واحدة عبر الجسر والواجهة حتى الحفظ
  if (process.env.PQ_SCAN_MOCK === '1') {
    return { ok: true, mock: true, files: ['iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='], types: ['image/png'] };
  }
  // وضع الاختبار الثاني (PQ_SCAN_MOCK=2): ملفات PNG جاهزة في PQ_SCAN_DIR تمثل مخرجات الماسح —
  // تمرّ بقراءة القرص وضغط الصور أنفسهما بلا عتاد
  if (process.env.PQ_SCAN_MOCK === '2') {
    const dir = process.env.PQ_SCAN_DIR || os.tmpdir();
    const fl = fs.readdirSync(dir).filter(f => f.toLowerCase().endsWith('.png')).sort().map(f => path.join(dir, f));
    if (!fl.length) return { ok: false, error: 'لا توجد صفحات مسح في مجلد الاختبار' };
    return readAndCompress(fl);
  }
  const outDir = c.outDir || os.tmpdir();
  const dpi = parseInt(c.dpi) || 300;
  const NL = '\n';
  const psLines = [
    '$ErrorActionPreference = "Stop"',
    'try {',
    '  $dm = New-Object -ComObject WIA.DeviceManager',
    '  if ($dm.DeviceInfos.Count -eq 0) { Write-Output "NOSCANNER"; exit }',
    '  $dev = $null',
    '  foreach ($info in $dm.DeviceInfos()) { if ($info.Type -eq 1) { $dev = $info.Connect(); break } }',
    '  if (-not $dev) { Write-Output "NOSCANNER"; exit }',
    '  $itm = $dev.Items(1)',
    '  $props = $itm.Properties',
    '  try { $props.Item("Horizontal Resolution").set_Value(' + dpi + ') } catch {}',
    '  try { $props.Item("Vertical Resolution").set_Value(' + dpi + ') } catch {}',
    '  try { $props.Item("Current Intent").set_Value(' + (c.color === 'gray' ? 2 : 1) + ') } catch {}',
    '  $imgs = $itm.Transfer()',
    '  $i = 0',
    '  foreach ($img in $imgs) {',
    '    $i++',
    '    $stamp = [DateTime]::Now.ToString("yyyyMMdd_HHmmss")',
    '    $fp = Join-Path \'' + outDir + '\' ("scan_" + $stamp + "_" + $i + ".png")',
    '    $img.SaveFile($fp)',
    '    Write-Output $fp',
    '  }',
    '} catch { Write-Output ("ERR:" + $_.Exception.Message) }'
  ];
  const ps = psLines.join(NL);
  return new Promise((resolve) => {
    const ps1 = path.join(os.tmpdir(), 'pq_scan.ps1');
    fs.writeFileSync(ps1, ps, 'utf8');
    execFile('powershell.exe', ['-ExecutionPolicy', 'Bypass', '-File', ps1], { timeout: 120000 }, (err, stdout) => {
      try { fs.unlinkSync(ps1); } catch (_) {}
      const lines = String(stdout || '').split(NL).map(l => l.trim()).filter(Boolean);
      if (lines.some(l => l === 'NOSCANNER')) return resolve({ ok: false, error: 'لم يُكتشف ماسح ضوئي متصل — تأكد من توصيله وتثبيت تعريفه' });
      const errLine = lines.find(l => l.startsWith('ERR:'));
      if (errLine) return resolve({ ok: false, error: errLine.slice(4) });
      const files = lines.filter(l => l.toLowerCase().endsWith('.png') && fs.existsSync(l));
      if (!files.length) return resolve({ ok: false, error: 'لم يُستلم ملف من الماسح' });
      // القراءة في العملية الرئيسية وإرجاع base64 — الواجهة بلا Node (contextIsolation) ولا تستطيع require('fs')
      readAndCompress(files).then(resolve);
    });
  });
}

module.exports = { acquireScanner, readAndCompress };

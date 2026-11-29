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

async function acquireScanner(cfg) {
  const c = cfg || {};
  // وضع الاختبار بلا عتاد (نمط PQ_PRINT_DRY): مسار كامل عبر الجسر والواجهة حتى الحفظ
  if (process.env.PQ_SCAN_MOCK === '1') {
    return { ok: true, mock: true, files: ['iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='] };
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
      const files = lines.filter(l => l.endsWith('.png') && fs.existsSync(l));
      if (!files.length) return resolve({ ok: false, error: 'لم يُستلم ملف من الماسح' });
      // القراءة في العملية الرئيسية وإرجاع base64 — الواجهة بلا Node (contextIsolation) ولا تستطيع require('fs')
      const filesB64 = [];
      for (const fp of files) {
        try {
          filesB64.push(fs.readFileSync(fp).toString('base64'));
          try { fs.unlinkSync(fp); } catch (_) {}
        } catch (e) { filesB64.push(null); }
      }
      const good = filesB64.filter(Boolean);
      if (!good.length) return resolve({ ok: false, error: 'تعذر قراءة الصور الممسوحة من القرص' });
      resolve({ ok: true, files: good });
    });
  });
}

module.exports = { acquireScanner };

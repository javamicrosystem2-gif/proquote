'use strict';
// ============================================================
// طباعة خام لأوامر الطابعة (فتح الدرج النقدي) بلا مكتبات أصلية: عامل PowerShell
// صغير يبقى في الذاكرة ويستدعي WritePrinter من ويندوز. العامل يتحدث معه بسطر
// JSON لكل أمر. في الفحص (PQ_ERP_RAW_DRY) يُعاد الأمر دون إرسال.
// ============================================================
const { execFile } = require('child_process');
const path = require('path');
const fs = require('fs');
const { app } = require('electron');

const WORKER_SRC = path.join(__dirname, 'rawprint-worker.ps1');
const DRAWER_BYTES = [27, 112, 0, 25, 250]; // ESC p m t1 t2 — نبضة 250 ملّي ثانية
let worker = null, seq = 0;
const pending = new Map();

function workerPath() {
  // يُنسخ خارج الحزمة (asar) إلى مجلد البيانات مرة واحدة — PowerShell لا يقرأ من داخل asar
  const dir = app.getPath('userData');
  const dst = path.join(dir, 'pq-erp-rawprint.ps1');
  let need = true;
  try { need = fs.readFileSync(dst, 'utf8') !== fs.readFileSync(WORKER_SRC, 'utf8'); } catch (_) { need = true; }
  if (need) { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(dst, fs.readFileSync(WORKER_SRC, 'utf8'), 'utf8'); }
  return dst;
}

function spawn() {
  const w = execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', workerPath()], { windowsHide: true });
  w.stdin.setEncoding('utf8');
  let buf = '';
  w.stdout.setEncoding('utf8');
  w.stdout.on('data', (chunk) => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line) continue;
      try {
        const r = JSON.parse(line), p = pending.get(r.id);
        if (p) { pending.delete(r.id); p.resolve({ ok: !!r.ok, error: r.error || null, printer: r.printer || null }); }
      } catch (_) {}
    }
  });
  const fail = (err) => { for (const p of pending.values()) p.resolve({ ok: false, error: err }); pending.clear(); };
  w.on('error', (e) => fail('تعذر تشغيل عامل الطباعة: ' + e.message));
  w.on('exit', () => { fail('انتهى عامل الطباعة'); if (worker === w) worker = null; });
  w.stderr.on('data', () => {});
  return w;
}

function send(printer, bytes) {
  return new Promise((resolve) => {
    const id = ++seq;
    const timer = setTimeout(() => { if (pending.has(id)) { pending.delete(id); resolve({ ok: false, error: 'انتهت مهلة أمر الطباعة' }); } }, 15000);
    pending.set(id, { resolve: (r) => { clearTimeout(timer); resolve(r); } });
    try {
      if (!worker || worker.exitCode !== null) worker = spawn();
      worker.stdin.write(JSON.stringify({ id, printer: String(printer || ''), bytes }) + '\n');
    } catch (e) { pending.delete(id); clearTimeout(timer); resolve({ ok: false, error: e.message }); }
  });
}

function kick(printer) {
  if (process.env.PQ_ERP_RAW_DRY === '1' || process.env.PQ_PRINT_DRY) return Promise.resolve({ ok: true, dry: true, bytes: DRAWER_BYTES.slice(), printer: printer || '' });
  if (!printer) return Promise.resolve({ ok: false, error: 'لم تُحدد طابعة إيصالات في إعدادات ERP', dry: false });
  return send(printer, DRAWER_BYTES);
}

function stop() { try { if (worker) worker.kill(); } catch (_) { worker = null; } }

module.exports = { kick, send, stop, DRAWER_BYTES };

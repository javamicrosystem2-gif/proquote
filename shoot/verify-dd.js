// ============================================================
// ProQuote — فحص سريع للقائمة المنسدلة بالبحث المدمج + لقطة الطباعة
// يشغّل مستقلاً: npx electron shoot/verify-dd.js
// النتائج تُكتب تدريجياً في TEMP/pq-verify-dd.txt
// ============================================================
'use strict';
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { snapshotCapture } = require('../src/main/snapshot');

const RESULT = 'C:/Users/java/AppData/Local/Temp/pq-verify-dd.txt';
function W(s) { try { fs.writeFileSync(RESULT, s, 'utf8'); } catch (_) {} }

function isolate() {
  const dir = path.join(os.tmpdir(), 'pq-verify-dd-data');
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {}
  fs.mkdirSync(dir, { recursive: true });
  app.setPath('userData', dir);
}

async function run() {
  const out = [];
  const log = (s) => { out.push(s); W(out.join('\n')); };
  const win = new BrowserWindow({
    width: 1380, height: 850, show: true,
    webPreferences: { preload: path.join(__dirname, '..', 'src', 'main', 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false, spellcheck: false }
  });
  const wc = win.webContents;
  const js = (c) => wc.executeJavaScript(c, true);
  await wc.loadFile(path.join(__dirname, '..', 'src', 'renderer', 'index.html'));
  await new Promise(r => setTimeout(r, 4000));

  // 1) قائمة العميل المدمجة — خطوة خطوة لتحديد أي عبارة ترمي
  try {
    const steps = [
      ['inject', `localStorage.setItem('pq5_c', JSON.stringify([{id:'c1',name:'عميل تجريبي',phone:'0100000000',code:'A1'},{id:'c2',name:'ثاني',phone:'0111111111',code:'A2'}]));return 'ok'`],
      ['init', `var sel=document.getElementById('qcl');if(!sel)return 'NO qcl';if(!sel._dd)return 'NO _dd';return 'ok'`],
      ['rebuild', `var sel=document.getElementById('qcl');sel.innerHTML='<option value="">-- اختر --</option><option value="c1">عميل تجريبي</option><option value="c2">ثاني</option>';return 'ok'`],
      ['setval', `var sel=document.getElementById('qcl');sel.value='c2';return sel._dd.btn.querySelector('.dd-txt').textContent`],
      ['open', `var sel=document.getElementById('qcl');sel._dd.btn.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true}));return JSON.stringify({opened:sel._dd.panel.style.display==='block',firstRow:sel._dd.panel.firstElementChild===sel._dd.inp})`],
      ['filter', `var sel=document.getElementById('qcl');sel._dd.inp.value='تجريبي';_ddFill(sel,'تجريبي');return String(sel._dd.list.querySelectorAll('.dd-item').length)`],
      ['pick', `var sel=document.getElementById('qcl');var it=sel._dd.list.querySelector('.dd-item');it.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true}));return JSON.stringify({val:sel.value,closed:!sel._dd.open,btnTxt:sel._dd.btn.querySelector('.dd-txt').textContent})`]
    ];
    for (const [nm, code] of steps) {
      let r;
      try { r = await js('(function(){try{' + code + '}catch(e){return "THROW:"+e.message}})()'); }
      catch (e) { r = 'EXEC-THROW:' + e.message; }
      log('DD-' + nm + ': ' + r);
    }
  } catch (e) { log('DD-CLIENT ERR: ' + e.message); }

  // 2) قائمة ربط بأمر توريد (من خيارات القائمة نفسها)
  try {
    const t = await js(`(function(){
var sel=document.getElementById('wbso');
if(!sel||!sel._dd)return 'NO wbso _dd';
sel.innerHTML='<option value="">-- بدون --</option><option value="s1">SO-0001 — عميل أ</option><option value="s2">SO-0002 — عميل ب</option>';
sel._dd.btn.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true}));
sel._dd.inp.value='0002';_ddFill(sel,'0002');
var items=sel._dd.list.querySelectorAll('.dd-item').length;
var fired=false;sel.addEventListener('change',function(){fired=true});
var it=sel._dd.list.querySelector('.dd-item');
it.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true}));
return JSON.stringify({items:items,val:sel.value,fired:fired,btnTxt:sel._dd.btn.querySelector('.dd-txt').textContent});
})()`);
    log('DD-SRC: ' + t);
  } catch (e) { log('DD-SRC ERR: ' + e.message); }

  // 3) إعادة الفتح + إغلاق Esc
  try {
    const t = await js(`(function(){
var sel=document.getElementById('qcl');
sel._dd.btn.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true}));
var open2=sel._dd.open;
sel._dd.inp.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
var closedByEsc=!sel._dd.open;
return JSON.stringify({reopen:open2,esc:closedByEsc});
})()`);
    log('DD-ESC: ' + t);
  } catch (e) { log('DD-ESC ERR: ' + e.message); }

  // 4) لقطة الطباعة الحقيقية — من وحدة snapshot مباشرة (بدون IPC)
  try {
    const html = '<html><head><meta charset="UTF-8"><style>body{margin:0}</style></head><body><div style="width:100mm;height:50mm;background:#e02020;color:#fff;font-size:42px;font-weight:900;display:flex;align-items:center;justify-content:center">لقطة اختبار</div></body></html>';
    const r = await snapshotCapture({ html, wmm: 100, hmm: 50, dpi: 2, baseHref: 'file:///' + __dirname.replace(/\\/g, '/') + '/../src/renderer/' });
    log('SNAPSHOT: ' + JSON.stringify({ ok: r.ok, len: r.b64 ? r.b64.length : 0, err: r.error || '', w: r.w || 0, h: r.h || 0 }));
    if (r.ok) { try { fs.writeFileSync(path.join(os.tmpdir(), 'pq-snap-test.png'), Buffer.from(r.b64, 'base64')); } catch (_) {} }
  } catch (e) { log('SNAPSHOT ERR: ' + e.message); }

  // 5) لقطة A4 كاملة
  try {
    const html = '<html><head><meta charset="UTF-8"><style>body{margin:0}</style></head><body><div style="width:210mm;height:297mm;background:#fff;color:#000;font-size:30px;padding:20mm;box-sizing:border-box">مستند A4 كامل بالعربية — اختبار اللقطة</div></body></html>';
    const r = await snapshotCapture({ html, wmm: 210, hmm: 297, dpi: 2, baseHref: 'file:///' + __dirname.replace(/\\/g, '/') + '/../src/renderer/' });
    log('SNAPSHOT-A4: ' + JSON.stringify({ ok: r.ok, len: r.b64 ? r.b64.length : 0, w: r.w || 0, h: r.h || 0 }));
  } catch (e) { log('SNAPSHOT-A4 ERR: ' + e.message); }

  W(out.join('\n'));
  app.exit(0);
}

app.whenReady().then(() => { isolate(); run(); });
process.on('unhandledRejection', (e) => { W('UNHANDLED: ' + (e && e.message)); app.exit(1); });

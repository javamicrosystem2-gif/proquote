// فحص سريع: نافذة إعدادات الماسح — npx electron shoot/verify-scan.js
'use strict';
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { acquireScanner } = require('../src/main/scanner');

const RESULT = 'C:/Users/java/AppData/Local/Temp/pq-verify-scan.txt';
function W(s) { try { fs.writeFileSync(RESULT, s, 'utf8'); } catch (_) {} }

function isolate() {
  const dir = path.join(os.tmpdir(), 'pq-verify-scan-data');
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
  const js = (c) => win.webContents.executeJavaScript(c, true);
  await win.webContents.loadFile(path.join(__dirname, '..', 'src', 'renderer', 'index.html'));
  await new Promise(r => setTimeout(r, 4000));

  const steps = [
    ['goto', `go('documents');return 'ok'`],
    ['open', `openScannerCfg();var m=document.getElementById('mScannerCfg');return JSON.stringify({modalExists:!!m,shown:!!(m&&m.classList.contains('show')),dpi:document.getElementById('scDpi')?document.getElementById('scDpi').value:null,color:document.getElementById('scColor')?document.getElementById('scColor').value:null,auto:document.getElementById('scAutoPrint')?document.getElementById('scAutoPrint').value:null})`],
    ['save', `document.getElementById('scDpi').value='600';document.getElementById('scColor').value='gray';document.getElementById('scAutoPrint').value='yes';saveScannerCfg();return JSON.stringify({closed:!document.getElementById('mScannerCfg').classList.contains('show'),cfg:ls().scannerCfg})`],
    ['reopen', `openScannerCfg();return JSON.stringify({dpi:document.getElementById('scDpi').value,color:document.getElementById('scColor').value,auto:document.getElementById('scAutoPrint').value})`],
    ['acquirePath', `return JSON.stringify({hasScannerApi:!!(window.proquote&&window.proquote.scanner&&window.proquote.scanner.acquire)})`]
  ];
  for (const [nm, code] of steps) {
    let r;
    try { r = await js('(function(){try{' + code + '}catch(e){return "THROW:"+e.message}})()'); }
    catch (e) { r = 'EXEC-THROW:' + e.message; }
    log('SCAN-' + nm + ': ' + r);
  }

  // محاكاة مسح كاملة عبر المسار الحقيقي (PQ_SCAN_MOCK=1): الجسر ← IPC ← المعالج ← الحفظ
  // السيناريو: ملف A ← فتحه ← مسح (يُحفظ داخله) ← مسح آخر (ترقيم متتابع) ← خروج ومسح بالجذر
  try {
    const t = await js(`(function(){
var msgs=[];
var _t0=window.toast;window.toast=function(m,k){msgs.push((k||'')+'|'+m);try{if(_t0)_t0(m,k)}catch(e){}};
var docs=ld(K.dc)||[];
docs.push({id:'fldA',name:'A',folder:true,parentId:null,files:[],at:1});
sv(K.dc,docs);
dcOpenFolder('fldA');
return scannerAcquire().then(function(){
return scannerAcquire();
}).then(function(){
var inA=((ld(K.dc)||[]).find(function(d){return d.id==='fldA'}).files||[]);
var a1=inA.some(function(x){return x.title==='مسح ضوئي 1'&&x.data&&x.data.indexOf('data:image/png;base64,')===0});
var a2=inA.some(function(x){return x.title==='مسح ضوئي 2'});
dcGoRoot();
return scannerAcquire().then(function(){
window.toast=_t0;
var root=(ld(K.dc)||[]).filter(function(x){return !x.folder});
var r1=root.some(function(x){return x.title==='مسح ضوئي 1'&&x.data&&x.data.indexOf('data:image/png;base64,')===0});
return JSON.stringify({inA:inA.length,t1:a1,t2:a2,rootScans:root.length,r1:r1,curFolderRestored:dcCurFolder===null,msgs:msgs.slice(0,2)});
});
}).catch(function(e){window.toast=_t0;return 'REJ:'+e.message});
})()`);
    log('SCAN-e2e: ' + t);
  } catch (e) { log('SCAN-e2e ERR: ' + e.message); }

  W(out.join('\n'));
  app.exit(0);
}

app.whenReady().then(() => {
  process.env.PQ_SCAN_MOCK = '1';
  ipcMain.handle('scanner:acquire', (_e, cfg) => acquireScanner(cfg));
  isolate(); run();
});
process.on('unhandledRejection', (e) => { W('UNHANDLED: ' + (e && e.message)); app.exit(1); });

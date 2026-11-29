// فحص سريع: نافذة إعدادات الماسح — npx electron shoot/verify-scan.js
'use strict';
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');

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

  W(out.join('\n'));
  app.exit(0);
}

app.whenReady().then(() => { isolate(); run(); });
process.on('unhandledRejection', (e) => { W('UNHANDLED: ' + (e && e.message)); app.exit(1); });

// فحص الماسح الضوئي ومستندات الملفات: npx electron shoot/verify-scan.js
// 1) نافذة إعدادات الماسح  2) مسح محاكى كامل (داخل ملف وبالجذر)  3) صفحات PNG كبيرة تُضغط JPEG عبر مسار الماسح
// 4) ملفات بأسماء عربية وطويلة ومختلطة داخل ملف وبالجذر: فتح/طباعة/حذف  5) ملف أكبر من سقف ذاكرة الصفحة القديم
// 6) ترحيل الملفات القديمة (بياناتها داخل pq5_dc) إلى سجلات مستقلة + النسخة الاحتياطية تشملها
'use strict';
const { app, BrowserWindow, ipcMain, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { acquireScanner } = require('../src/main/scanner');

const RESULT = path.join(os.tmpdir(), 'pq-verify-scan.txt');
const out = [];
function W(s) { try { fs.writeFileSync(RESULT, s, 'utf8'); } catch (_) {} }
const log = (s) => { out.push(s); W(out.join('\n')); console.log(s); };
const R = (name, ok, extra) => log((ok ? '✅ ' : '✗ ') + name + (extra ? ' — ' + extra : ''));

function isolate() {
  const dir = path.join(os.tmpdir(), 'pq-verify-scan-data');
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {}
  fs.mkdirSync(dir, { recursive: true });
  app.setPath('userData', dir);
}

async function run() {
  const win = new BrowserWindow({
    width: 1380, height: 850, show: true,
    webPreferences: { preload: path.join(__dirname, '..', 'src', 'main', 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false, spellcheck: false }
  });
  const js = (c) => win.webContents.executeJavaScript(c, true);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  await win.webContents.loadFile(path.join(__dirname, '..', 'src', 'renderer', 'index.html'));
  await sleep(4000);
  await js(`(function(){try{document.getElementById('loginScreen').style.display='none'}catch(e){} return true})()`);

  // ---------- 1) إعدادات الماسح ----------
  const steps = [
    ['goto', `go('documents');return 'ok'`],
    ['open', `openScannerCfg();var m=document.getElementById('mScannerCfg');return JSON.stringify({modalExists:!!m,shown:!!(m&&m.classList.contains('show')),dpi:document.getElementById('scDpi')?document.getElementById('scDpi').value:null,color:document.getElementById('scColor')?document.getElementById('scColor').value:null,auto:document.getElementById('scAutoPrint')?document.getElementById('scAutoPrint').value:null})`],
    ['save', `document.getElementById('scDpi').value='600';document.getElementById('scColor').value='gray';document.getElementById('scAutoPrint').value='yes';saveScannerCfg();return JSON.stringify({closed:!document.getElementById('mScannerCfg').classList.contains('show'),cfg:ls().scannerCfg})`],
    ['reopen', `openScannerCfg();return JSON.stringify({dpi:document.getElementById('scDpi').value,color:document.getElementById('scColor').value,auto:document.getElementById('scAutoPrint').value})`],
    ['acquirePath', `return JSON.stringify({hasScannerApi:!!(window.proquote&&window.proquote.scanner&&window.proquote.scanner.acquire),hasDocblobs:!!(window.proquote&&window.proquote.docblobs&&window.proquote.docblobs.put)})`]
  ];
  let rs = {};
  for (const [nm, code] of steps) {
    let r;
    try { r = await js('(function(){try{' + code + '}catch(e){return "THROW:"+e.message}})()'); }
    catch (e) { r = 'EXEC-THROW:' + e.message; }
    rs[nm] = r;
    log('SCAN-' + nm + ': ' + r);
  }
  const rOpen = JSON.parse(rs.open || '{}'), rSave = JSON.parse(rs.save || '{}'), rRe = JSON.parse(rs.reopen || '{}'), rApi = JSON.parse(rs.acquirePath || '{}');
  R('نافذة إعدادات الماسح تفتح بقيمها وتُغلق بالحفظ وتُعاد القيم عند الفتح ثانية', rOpen.modalExists && rOpen.shown && rSave.closed === true && rRe.dpi === '600' && rRe.color === 'gray' && rRe.auto === 'yes', rs.save);
  R('جسر الماسح وجسر سجلات الملفات متاحان في الواجهة', rApi.hasScannerApi === true && rApi.hasDocblobs === true, rs.acquirePath);

  // ---------- 2) مسح محاكى كامل عبر المسار الحقيقي: ملف A ← مسحتان داخله ← الجذر ← مسح ----------
  let t = await js(`(function(){
var msgs=[];var _t0=window.toast;window.toast=function(m,k){msgs.push((k||'')+'|'+m);try{if(_t0)_t0(m,k)}catch(e){}};
var docs=ld(K.dc)||[];docs.push({id:'fldA',name:'مستندات الشركة',folder:true,parentId:null,files:[],at:1});sv(K.dc,docs);
dcOpenFolder('fldA');
return scannerAcquire().then(function(){return scannerAcquire()}).then(function(){
var inA=((ld(K.dc)||[]).find(function(d){return d.id==='fldA'}).files||[]);
dcGoRoot();
return scannerAcquire().then(function(){
window.toast=_t0;
var root=(ld(K.dc)||[]).filter(function(x){return !x.folder});
var fls=inA.concat(root);
return Promise.all(fls.map(_dcData)).then(function(ds){
var okT=inA.length===2&&inA[0].title==='مسح ضوئي 1'&&inA[1].title==='مسح ضوئي 2'&&root.length===1&&root[0].title==='مسح ضوئي 1';
var okB=fls.every(function(x){return x.blob===x.id&&!x.data&&x.type==='image/png'&&/\\.png$/.test(x.name)});
var okD=ds.every(function(d){return d.indexOf('data:image/png;base64,')===0});
var inMem=fls.some(function(x){return localStorage.getItem('pq5_f:'+x.id)!==null});
var err=msgs.filter(function(m){return m.indexOf('er|')===0});
return JSON.stringify({okT:okT,okB:okB,okD:okD,inMem:inMem,dcLen:(localStorage.getItem('pq5_dc')||'').length,err:err,bootErr:localStorage.getItem('pq5_boot_err'),curFolderRestored:dcCurFolder===null,msg:msgs.slice(-1)});
});
});
}).catch(function(e){window.toast=_t0;return 'REJ:'+e.message});
})()`);
  let e2 = {};
  try { e2 = JSON.parse(t || '{}'); } catch (_) {}
  R('المسح داخل الملف ثم بالجذر: تسمية متتابعة، وكل صفحة في سجل مستقل بلا بيانات داخل القائمة', t[0] === '{' && e2.okT === true && e2.okB === true, t.slice(0, 200));
  R('بيانات الصفحات تُقرأ من سجلاتها سليمة، ولا شيء منها في ذاكرة الصفحة، وقائمة المستندات صغيرة', e2.okD === true && e2.inMem === false && e2.dcLen < 6000 && !e2.bootErr, 'dcLen=' + e2.dcLen + ' err=' + JSON.stringify(e2.err || []));

  // ---------- 3) صفحات PNG كبيرة (كمسح 300dpi) عبر مسار الماسح → JPEG ----------
  const pagesDir = path.join(os.tmpdir(), 'pq-scan-pages');
  try { fs.rmSync(pagesDir, { recursive: true, force: true }); } catch (_) {}
  fs.mkdirSync(pagesDir, { recursive: true });
  const PW = 1240, PH = 1754; // A4 بدقة 150 — تدرّج لوني بعيّنات خفيفة (كتدرّجات صورة المسح): PNG كبير وJPEG أصغر بكثير
  const px = Buffer.alloc(PW * PH * 4);
  let seed = 12345;
  for (let y = 0; y < PH; y++) for (let x = 0; x < PW; x++) {
    seed = (seed * 1103515245 + 12345) >>> 0; const n = ((seed >>> 16) & 31) - 16;
    const i = (y * PW + x) * 4;
    px[i] = Math.max(0, Math.min(255, Math.round(x * 255 / PW) + n)); px[i + 1] = Math.max(0, Math.min(255, Math.round(y * 255 / PH) + n)); px[i + 2] = Math.max(0, Math.min(255, 128 + n)); px[i + 3] = 255;
  }
  const pageImg = nativeImage.createFromBuffer(px, { width: PW, height: PH });
  const pngPages = [1, 2].map((n) => { const p = path.join(pagesDir, 'scan_page_' + n + '.png'); fs.writeFileSync(p, pageImg.toPNG()); return p; });
  const pngBytes = pngPages.reduce((a, p) => a + fs.statSync(p).size, 0);
  process.env.PQ_SCAN_MOCK = '2'; process.env.PQ_SCAN_DIR = pagesDir;
  let acq = null;
  try { acq = await acquireScanner({}); } catch (e) { acq = { ok: false, error: e.message }; }
  let jpgOk = false, jpgBytes = 0, dimOk = false;
  if (acq && acq.ok) {
    jpgOk = acq.types.length === 2 && acq.types.every((x) => x === 'image/jpeg');
    const dec = nativeImage.createFromBuffer(Buffer.from(acq.files[0], 'base64'));
    dimOk = !dec.isEmpty() && dec.getSize().width === PW && dec.getSize().height === PH;
    jpgBytes = acq.files.reduce((a, b) => a + Math.round(b.length * 0.75), 0);
  }
  R('الماسح يعيد الصفحات الكبيرة بصيغة JPEG أصغر بأضعاف (بلا تغيير الأبعاد)', !!(acq && acq.ok) && jpgOk && dimOk && jpgBytes * 2 < pngBytes, 'PNG ' + Math.round(pngBytes / 1048576) + 'MB → JPEG ' + Math.round(jpgBytes / 1048576) + 'MB ' + (acq && acq.error || ''));
  // حفظ الصفحات المضغوطة عبر الواجهة (الوضع نفسه): الأسماء والأنواع jpg
  fs.writeFileSync(pngPages[0], pageImg.toPNG()); // صفحة واحدة تكفي لمسار الواجهة
  t = await js(`(function(){return scannerAcquire().then(function(){
var root=(ld(K.dc)||[]).filter(function(x){return !x.folder&&x.type==='image/jpeg'});
var last=root[root.length-1];
return _dcData(last).then(function(d){return JSON.stringify({n:root.length,name:last.name,type:last.type,size:last.size,isJpg:d.indexOf('data:image/jpeg;base64,')===0,len:d.length})});
}).catch(function(e){return 'REJ:'+e.message})})()`);
  let r3 = {};
  try { r3 = JSON.parse(t || '{}'); } catch (_) {}
  R('صفحة الماسح المضغوطة تُحفظ من الواجهة باسم ونوع jpg وبياناتها سليمة', t[0] === '{' && r3.n >= 1 && /\.jpg$/.test(r3.name) && r3.type === 'image/jpeg' && r3.isJpg === true, t.slice(0, 200));
  process.env.PQ_SCAN_MOCK = '1'; delete process.env.PQ_SCAN_DIR;

  // ---------- 4) ملفات بأسماء عربية وطويلة ومختلطة: داخل ملف وبالجذر — فتح/طباعة/حذف ----------
  const pdfBytes = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n', 'latin1');
  const names = {
    ar: 'عقد التأسيس والسجل التجاري.pdf',
    long: 'تقرير_سنوي_2026_النسخة_النهائية_المعدلة_بعد_المراجعة_من_الإدارة_المالية_والقانونية_والفنية_للشركة copy (2) final.docx',
    mixed: 'Commercial Register شهادة السجل التجاري 2026-final v3.PDF'
  };
  t = await js(`(async function(){
var msgs=[];var _t0=window.toast;window.toast=function(m,k){msgs.push((k||'')+'|'+m);try{if(_t0)_t0(m,k)}catch(e){}};
var pdfB64='${pdfBytes.toString('base64')}';
var bytes=Uint8Array.from(atob(pdfB64),function(c){return c.charCodeAt(0)});
var mk=function(nm){return new File([bytes],nm,{type:'application/pdf'})};
var docs=ld(K.dc)||[];docs.push({id:'fldN',name:'مستندات رسمية — نسخة نهائية (مصدّقة) 2026',folder:true,parentId:null,files:[],at:1});sv(K.dc,docs);
var res={};
// الطباعة هنا بلا عتاد: تُستبدل دعوتها (وطاقة PDF المنبثقة) بعدّاد — الفحص لمسار القراءة لا للورق
var _pp=window.pqPrint,_wo=window.open,__pr=0;window.pqPrint=function(){__pr++;return Promise.resolve()};window.open=function(){return {print:function(){__pr++}}};
// داخل الملف
dcUploadDlg('fldN');dcFilePicked({target:{files:[mk(${JSON.stringify(names.ar)}),mk(${JSON.stringify(names.long)})]}});
await cfDcUpload();
var fl=((ld(K.dc)||[]).find(function(d){return d.id==='fldN'}).files||[]);
res.inTitles=fl.map(function(x){return x.title});
res.inBlobs=fl.every(function(x){return x.blob===x.id&&!x.data});
// بالجذر
dcUploadDlg('');dcFilePicked({target:{files:[mk(${JSON.stringify(names.mixed)})]}});
await cfDcUpload();
var root=(ld(K.dc)||[]).filter(function(x){return !x.folder&&x.type==='application/pdf'});
res.rootTitles=root.map(function(x){return x.title});
// فتح وطباعة أول ملف داخل المجلد
await dcvOpen('fldN',fl[0].id);
res.openOk=!!_dcvFile&&_dcvFile.title===${JSON.stringify(names.ar)}&&_dcvFile.data.indexOf('data:application/pdf;base64,')===0;
res.viewerShown=document.getElementById('mDcViewer').classList.contains('show');
await dcPrintFile('fldN',fl[1].id);
await new Promise(function(r){setTimeout(r,1100)}); // طلب طباعة PDF يصل بعد مهلة تحميل النافذة المنبثقة
res.printErr=msgs.filter(function(m){return m.indexOf('er|')===0});
res.printed=__pr;window.pqPrint=_pp;window.open=_wo;
// حذف الملف المختلط من الجذر (بكلمة المرور: يُستدعى رد الحذف مباشرة كما تفعل confirmPwd)
var rm=root[root.length-1];var rmId=rm.id;
dcDelFile('',rmId);var cb=_pwdCallback;_pwdCallback=null;cm('mPwd');cb();await new Promise(function(r){setTimeout(r,100)});
res.rootGone=(ld(K.dc)||[]).every(function(x){return x.id!==rmId});
res.blobGone=!(await window.proquote.docblobs.get(rmId));
// حذف الملف كله بمحتوياته
dcDelFolder('fldN');cb=_pwdCallback;_pwdCallback=null;cm('mPwd');cb();await new Promise(function(r){setTimeout(r,100)});
res.folderGone=(ld(K.dc)||[]).every(function(x){return x.id!=='fldN'});
var leftIds=fl.map(function(x){return x.id});
var left=await Promise.all(leftIds.map(function(id){return window.proquote.docblobs.get(id)}));
res.blobsGone=left.every(function(v){return !v});
window.toast=_t0;res.err=msgs.filter(function(m){return m.indexOf('er|')===0});
return JSON.stringify(res)})()`);
  let r4 = {};
  try { r4 = JSON.parse(t || '{}'); } catch (_) {}
  R('رفع ملفات بأسماء عربية وطويلة داخل ملف، ومختلطة عربية/إنجليزية بالجذر — كل ملف في سجل مستقل', t[0] === '{' && r4.inTitles && r4.inTitles[0] === names.ar && r4.inTitles[1] === names.long && r4.inBlobs === true && r4.rootTitles && r4.rootTitles[0] === names.mixed, t.slice(0, 220));
  R('فتح الملف ذي الاسم العربي (بياناته من سجله) وطباعة ملف آخر باسم طويل بلا خطأ', r4.openOk === true && r4.viewerShown === true && r4.printed >= 1 && (r4.err || []).length === 0 && (r4.printErr || []).length === 0, JSON.stringify(r4.err || []) + ' printed=' + r4.printed);
  R('حذف ملف بالجذر وحذف ملف بمحتوياته: يزيل المستندات وسجلات بياناتها', r4.rootGone === true && r4.blobGone === true && r4.folderGone === true && r4.blobsGone === true, t.slice(0, 220));

  // ---------- 5) ملف أكبر من سقف ذاكرة الصفحة القديم كله (14MB) ----------
  t = await js(`(async function(){
var chunk='QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVphYmNkZWZn',parts=[],need=Math.ceil(14*1024*1024/24);for(var i=0;i<need;i++)parts.push(chunk);var big=parts.join('');
var data='data:application/octet-stream;base64,'+big;parts=null;big=null;
var t0=Date.now();
var fl=await _dcNewFile({title:'فيديو تعريفي كبير جداً — نسخة أصلية.mp4',name:'intro_video_original_full HD (عربي) 2026.mp4',type:'video/mp4',size:Math.round(data.length*0.75),data:data});
var docs=ld(K.dc)||[];fl.folder=false;docs.push(fl);sv(K.dc,docs);
var back=await _dcData(fl);
var res={same:back===data,len:back.length,dcLen:(localStorage.getItem('pq5_dc')||'').length,bootErr:localStorage.getItem('pq5_boot_err'),ms:Date.now()-t0};
dcDelFile('',fl.id);var cb=_pwdCallback;_pwdCallback=null;cm('mPwd');cb();await new Promise(function(r){setTimeout(r,100)});
res.gone=!(await window.proquote.docblobs.get(fl.id));
return JSON.stringify(res)})()`);
  let r5 = {};
  try { r5 = JSON.parse(t || '{}'); } catch (_) {}
  R('ملف 14MB (أكبر من سقف ذاكرة الصفحة القديم كله) يُحفظ ويُقرأ سليماً بلا «تجاوز الحصة»', t[0] === '{' && r5.same === true && r5.dcLen < 6000 && !r5.bootErr && r5.gone === true, 'len=' + r5.len + ' dcLen=' + r5.dcLen + ' ' + r5.ms + 'ms ' + (t[0] === '{' ? '' : t.slice(0, 200)));

  // ---------- 6) ترحيل الملفات القديمة + النسخة الاحتياطية (العملية الرئيسية) ----------
  try {
    const db = require('../src/main/db');
    const docblobs = require('../src/main/docblobs');
    const bootstore = require('../src/main/bootstore');
    const oldPng = pageImg.toPNG();
    const oldDocs = [
      { id: 'oldf', title: 'مسح قديم', name: 'old_scan.png', type: 'image/png', size: oldPng.length, note: '', data: 'data:image/png;base64,' + oldPng.toString('base64'), at: 1, folder: false },
      { id: 'oldfld', name: 'ملف قديم', folder: true, parentId: null, files: [{ id: 'old2', title: 'pdf قديم', name: 'x.pdf', type: 'application/pdf', size: pdfBytes.length, data: 'data:application/pdf;base64,' + pdfBytes.toString('base64') }], at: 1 }
    ];
    db.setItem('pq5_dc', JSON.stringify(oldDocs));
    const n1 = docblobs.migrate();
    const after = JSON.parse(db.getItem('pq5_dc'));
    const got = docblobs.get('oldf');
    const rd = bootstore.rendererData();
    R('الملفات القديمة (بياناتها داخل القائمة) تنتقل إلى سجلات مستقلة — داخل ملف وبالجذر — والقائمة تصبح بلا بيانات', n1 === 2 && after.length === 2 && after[0].blob === 'oldf' && !after[0].data && after[1].files[0].blob === 'old2' && !after[1].files[0].data && db.getItem('pq5_dc').indexOf('"data":') < 0, 'n=' + n1);
    // المصغّر لم يعد يُصنع في العملية الرئيسية: يصنعه محرك العرض عند أول عرض للبطاقة (كان يُخزَّن
    // بترميز فاسد ويعبر هذا الفحص لأنه يطابق البادئة فقط) — فحصه في verify-docs
    R('المسح القديم PNG الكبير يُضغط عند الترحيل (نوع jpg واسمه وحجمه)', !!got && got.indexOf('data:image/jpeg;base64,') === 0 && after[0].type === 'image/jpeg' && /\.jpg$/.test(after[0].name) && after[0].size < oldPng.length, Math.round(oldPng.length / 1048576) + 'MB → ' + Math.round((got || '').length * 0.75 / 1048576) + 'MB');
    R('الترحيل يُعاد بلا أثر (لا ملف يحمل بياناته)', docblobs.migrate() === 0);
    R('تحميل الواجهة من القاعدة يجلب القائمة ولا يجلب سجلات بيانات الملفات أبداً', !!rd['pq5_dc'] && !Object.keys(rd).some((k) => k.indexOf('pq5_f:') === 0 || k.indexOf('pq5_ft:') === 0), Object.keys(rd).length + ' مفتاح');
    R('بيانات الملفات تدخل النسخة الاحتياطية وتعود مع الاستعادة', (() => { const p = path.join(os.tmpdir(), 'pq-verify-scan-bak.pqbak'); db.createBackup(p, true); docblobs.remove(['oldf', 'old2']); const gone = !docblobs.get('oldf'); db.restoreBackup(p); const back = docblobs.get('oldf'); try { fs.unlinkSync(p); } catch (_) {} return gone && !!back && back.indexOf('data:image/jpeg;base64,') === 0; })());
    R('حذف الكل يمسح سجلات بيانات الملفات من قاعدة الشركة', docblobs.keys().length > 0 && docblobs.removeAll() > 0 && docblobs.keys().length === 0, 'keys=' + docblobs.keys().length);
    // الواجهة تعرض الملفات المرحَّلة بالمصغّر
    db.setItem('pq5_dc', JSON.stringify([{ id: 'oldf', title: 'مسح قديم', name: 'old_scan.jpg', type: 'image/jpeg', size: 1, blob: 'oldf', at: 1, folder: false }]));
    docblobs.put('oldf', 'data:image/png;base64,' + Buffer.from(pageImg.resize({ width: 300, height: 424 }).toPNG()).toString('base64'), 'image/png');
    t = await js(`(async function(){localStorage.setItem('pq5_dc',JSON.stringify([{id:'oldf',title:'مسح قديم',name:'old_scan.jpg',type:'image/jpeg',size:1,blob:'oldf',at:1,folder:false}]));go('documents');await new Promise(function(r){setTimeout(r,1200)});var im=document.querySelectorAll('#dcView img');var ok=false;im.forEach(function(x){if((x.getAttribute('src')||'').indexOf('data:image/jpeg;base64,')===0&&x.complete&&x.naturalWidth>0)ok=true});var txt=document.getElementById('dcView').textContent;return JSON.stringify({thumb:ok,title:txt.indexOf('مسح قديم')>=0})})()`);
    let r6 = {};
    try { r6 = JSON.parse(t || '{}'); } catch (_) {}
    // يُشترط أن تكون صورة المصغّر محمَّلة فعلاً (naturalWidth>0) لا أن يبدأ عنوانها بالبادئة الصحيحة فقط
    R('بطاقة الملف في الواجهة تعرض مصغّراً محمَّلاً فعلاً من سجله (بلا تحميل الملف كاملاً) واسمه', r6.thumb === true && r6.title === true, t.slice(0, 160));
  } catch (e) { R('قسم الترحيل بلا خطأ', false, e.message); }

  try { fs.rmSync(pagesDir, { recursive: true, force: true }); } catch (_) {}
  const pass = out.filter((l) => l.startsWith('✅')).length, fail = out.filter((l) => l.startsWith('✗')).length;
  log('===== SCAN: ' + pass + ' PASS / ' + fail + ' FAIL =====');
  await sleep(300);
  try { win.destroy(); } catch (_) {}
  app.exit(fail ? 1 : 0);
}

app.whenReady().then(() => {
  process.env.PQ_SCAN_MOCK = '1';
  ipcMain.handle('scanner:acquire', (_e, cfg) => acquireScanner(cfg));
  isolate();
  // خلفية التخزين وسجلات الملفات كما يسجلها بدء البرنامج العادي
  try { require('../src/main/bootstore').registerIpc(); } catch (e) { log('✗ تسجيل قنوات التخزين: ' + e.message); }
  try { require('../src/main/docblobs').registerIpc(); } catch (e) { log('✗ تسجيل قنوات سجلات الملفات: ' + e.message); }
  run().catch((e) => { log('✗ فشل الفاحص: ' + (e && e.message)); app.exit(1); });
});
process.on('unhandledRejection', (e) => { log('UNHANDLED: ' + (e && e.message)); app.exit(1); });

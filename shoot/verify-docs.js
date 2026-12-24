// فحص قسم المستندات: npx electron shoot/verify-docs.js
// 1) الخلفية بلا واجهة: النوع من البيانات، ضغط PNG الشفافة الكبيرة فوق الأبيض، حذف المصغّرات الفاسدة
//    عند الإقلاع، تخزين المصغّر بشروطه، تغيّر الملف يحذف مصغّره القديم، الدمج في PDF (صفحات A4، صور
//    JPEG صغيرة كان قارئها يرفضها، ما لا يُدمج يُعَدّ)
// 2) الواجهة: رفع صور بصيغ مختلفة (منها نوعه فارغ) → مصغّر كل بطاقة محمَّل فعلاً ومعتدل الاتجاه والشفاف
//    فوق الأبيض، المعاينة، إصلاح المصغّر الفاسد عند الإقلاع، إعادة إنشاء المصغّر من سجل الملف، الدمج
//    (صور الهاتف وصيغ لا تقبلها PDF)، تهريب الأسماء، سقف الذاكرة المؤقتة
'use strict';
const { app, BrowserWindow, ipcMain, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');

const RESULT = path.join(os.tmpdir(), 'pq-verify-docs.txt');
const out = [];
function W(s) { try { fs.writeFileSync(RESULT, s, 'utf8'); } catch (_) {} }
const log = (s) => { out.push(s); W(out.join('\n')); console.log(s); };
const R = (name, ok, extra) => log((ok ? '✅ ' : '✗ ') + name + (extra ? ' — ' + extra : ''));

function isolate() {
  const dir = path.join(os.tmpdir(), 'pq-verify-docs-data');
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {}
  fs.mkdirSync(dir, { recursive: true });
  app.setPath('userData', dir);
}

// ---------- صور الفحص (تُبنى في الذاكرة: بلا ملفات ولا بيانات مستخدم) ----------
function bitmap(w, h, fn) {
  const b = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const p = fn(x, y), i = (y * w + x) * 4; b[i] = p[2]; b[i + 1] = p[1]; b[i + 2] = p[0]; b[i + 3] = p[3] === undefined ? 255 : p[3]; }
  return b;
}
// JPEG باتجاه EXIF (6 = لفّ 90° مع عقارب الساعة): يُدرج جزء APP1 بعد SOI مباشرة
function withExif(jpeg, orientation) {
  const tiff = Buffer.from([0x49, 0x49, 0x2A, 0x00, 8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, orientation, 0, 0, 0, 0, 0, 0, 0]);
  const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
  const seg = Buffer.concat([Buffer.from([0xFF, 0xE1, (body.length + 2) >> 8, (body.length + 2) & 255]), body]);
  return Buffer.concat([jpeg.slice(0, 2), seg, jpeg.slice(2)]);
}
const THUMB_RE = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/;

async function run() {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const db = require('../src/main/db');
  const docblobs = require('../src/main/docblobs');
  const bootstore = require('../src/main/bootstore');
  const { mergeAll } = require('../src/main/dc-merge');
  const { PDFDocument, rgb } = require('pdf-lib');
  ipcMain.handle('dc:mergeAll', (_e, payload) => mergeAll(payload));

  // صور: تدرّج أزرق مع مربع أبيض أعلى اليسار (لمعرفة الاتجاه)، قرص أحمر على شفاف
  const grad = (x, y) => (x < 120 && y < 120) ? [255, 255, 255] : [40 + Math.round(x / 8), 90, 220];
  const plainPng = nativeImage.createFromBitmap(bitmap(800, 500, grad), { width: 800, height: 500 }).toPNG();
  const alphaPng = nativeImage.createFromBitmap(bitmap(600, 600, (x, y) => ((x - 300) * (x - 300) + (y - 300) * (y - 300) < 200 * 200) ? [230, 30, 30] : [0, 0, 0, 0]), { width: 600, height: 600 }).toPNG();
  const phoneJpg = withExif(nativeImage.createFromBitmap(bitmap(1200, 900, grad), { width: 1200, height: 900 }).toJPEG(90), 6);
  const plainJpg = nativeImage.createFromBitmap(bitmap(300, 200, grad), { width: 300, height: 200 }).toJPEG(90);
  const W40 = 40, H24 = 24, row = ((W40 * 3 + 3) & ~3), off = 54, bmp = Buffer.alloc(off + row * H24, 0);
  bmp.write('BM'); bmp.writeUInt32LE(bmp.length, 2); bmp.writeUInt32LE(off, 10); bmp.writeUInt32LE(40, 14); bmp.writeInt32LE(W40, 18); bmp.writeInt32LE(H24, 22); bmp.writeUInt16LE(1, 26); bmp.writeUInt16LE(24, 28);
  for (let y = 0; y < H24; y++) for (let x = 0; x < W40; x++) { const i = off + y * row + x * 3; bmp[i] = x < W40 / 2 ? 255 : 0; bmp[i + 2] = x >= W40 / 2 ? 255 : 0; }
  const pd = await PDFDocument.create(); const pg = pd.addPage([300, 300]); pg.drawRectangle({ x: 50, y: 50, width: 200, height: 200, color: rgb(1, 0, 0) });
  const b64 = (buf, t) => 'data:' + t + ';base64,' + buf.toString('base64');
  const D = {
    plain: b64(plainPng, 'image/png'), alpha: b64(alphaPng, 'image/png'), exif: b64(phoneJpg, 'image/jpeg'), jpg: b64(plainJpg, 'image/jpeg'),
    webp: 'data:image/webp;base64,UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA',
    gif: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
    bmp: b64(bmp, 'image/bmp'),
    svg: 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="50"><rect width="80" height="50" fill="#07a"/></svg>').toString('base64'),
    pdf: b64(Buffer.from(await pd.save()), 'application/pdf')
  };
  const rawJpegLatin1 = 'data:image/jpeg;base64,' + plainJpg.toString('latin1'); // الشكل الفاسد الذي كان يُخزَّن: بايتات JPEG بعد البادئة

  // ---------- النافذة (مخفية) ----------
  const win = new BrowserWindow({
    width: 1380, height: 850, show: false,
    webPreferences: { preload: path.join(__dirname, '..', 'src', 'main', 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false, spellcheck: false }
  });
  const js = (c) => win.webContents.executeJavaScript(c, true);
  const J = async (c) => { try { return JSON.parse(await js(c) || '{}'); } catch (e) { return { __err: String(e && e.message).slice(0, 300) }; } };
  await win.webContents.loadFile(path.join(__dirname, '..', 'src', 'renderer', 'index.html'));
  await sleep(4000);
  await js(`(function(){try{document.getElementById('loginScreen').style.display='none'}catch(e){} return true})()`);
  await js('window.__D=' + JSON.stringify(D) + ';true');

  // PNG كبيرة شفافة يرمّزها محرك العرض (ترميز حقيقي لا اصطناعي): ضوضاء غير قابلة للضغط، شريط علوي
  // شفاف، ومربع نصف شفاف (200,100,50) بنسبة 50% داخل الشريط الشفاف — نتيجته فوق الأبيض (227,177,152)
  const bigData = await js(`(function(){var W=2400,H=1800,c=document.createElement('canvas');c.width=W;c.height=H;var x=c.getContext('2d'),im=x.createImageData(W,H),d=im.data,s=1234567;function rnd(){s^=s<<13;s^=s>>>17;s^=s<<5;return s&255}
    for(var i=0;i<d.length;i+=4){d[i]=rnd();d[i+1]=rnd();d[i+2]=rnd();d[i+3]=255}
    for(var y=0;y<300;y++)for(var xx=0;xx<W;xx++){var k=(y*W+xx)*4+3;d[k]=0}
    x.putImageData(im,0,0);x.fillStyle='rgba(200,100,50,0.5)';x.fillRect(1000,60,200,200);return c.toDataURL('image/png')})()`);

  // ---------- 1) الخلفية ----------
  let r = docblobs.put('t1', D.plain, '');
  R('النوع يُعرف من بيانات الملف حين لا يعرفه المرسل', r.ok === true && r.type === 'image/png' && r.typeChanged === true && docblobs.get('t1') === D.plain, JSON.stringify(r));

  r = docblobs.put('t2', bigData, 'image/png');
  const got2 = docblobs.get('t2'), img2 = nativeImage.createFromBuffer(Buffer.from(got2.split(',')[1], 'base64')), sz2 = img2.getSize(), bm2 = img2.toBitmap();
  const px2 = (x, y) => { const i = (y * sz2.width + x) * 4; return [bm2[i + 2], bm2[i + 1], bm2[i]]; };
  const white = px2(20, 20), half = px2(1100, 160);
  let dk = [0, 0, 0]; for (let y = sz2.height - 30; y < sz2.height - 10; y++) for (let x = sz2.width - 30; x < sz2.width - 10; x++) { const p = px2(x, y); dk[0] += p[0]; dk[1] += p[1]; dk[2] += p[2]; }
  const dark = dk.map(v => v / 400);
  const imgO = nativeImage.createFromBuffer(Buffer.from(bigData.split(',')[1], 'base64')), bmO = imgO.toBitmap(); const io = (1000 * imgO.getSize().width + 1100) * 4; const rawHalf = Array.from(bmO.slice(io, io + 4));
  R('PNG كبيرة شفافة تُضغط إلى JPEG: الشفاف أبيض لا أسود، ونصف الشفاف يمزج بالأبيض بلا قتامة، وتُعاد بياناتها للمرسل', bigData.length > 1.5 * 1024 * 1024 && r.type === 'image/jpeg' && r.data === got2 && got2.indexOf('data:image/jpeg;base64,') === 0 && got2.length < bigData.length * 0.8 && white.every(v => v >= 235) && half.every((v, i) => Math.abs(v - [227, 177, 152][i]) <= 28) && dark.every(v => v < 200), 'transparent ' + white.join(',') + ' · half ' + half.join(',') + ' (227,177,152) · noise ' + dark.join(',') + ' · ' + Math.round(bigData.length * 0.75 / 1048576) + 'MB → ' + Math.round(got2.length * 0.75 / 1048576) + 'MB');

  const thumbOk = D.jpg;
  R('المصغّر يُخزَّن فقط لملف موجود وبصورة صالحة صغيرة', docblobs.putThumb('none', thumbOk) === false && docblobs.putThumb('t1', rawJpegLatin1) === false && docblobs.putThumb('t1', 'data:text/plain;base64,QUJD') === false && docblobs.putThumb('t1', 'data:image/png;base64,' + 'A'.repeat(400 * 1024)) === false && docblobs.putThumb('t1', thumbOk) === true && docblobs.thumb('t1') === thumbOk);
  R('المصغّر لا يُنشأ في العملية الرئيسية: ملف جديد بلا مصغّر يعيد نصاً فارغاً حتى يصنعه محرك العرض', docblobs.thumb('t2') === '');
  docblobs.put('t1', D.alpha, 'image/png');
  R('تغيّر الملف يحذف مصغّره القديم ليُنشأ من نسخته الجديدة', docblobs.thumb('t1') === '');

  docblobs.put('t3', D.jpg, 'image/jpeg'); docblobs.put('t4', D.jpg, 'image/jpeg');
  db.setItem('pq5_ft:t2', rawJpegLatin1); db.setItem('pq5_ft:orphan', thumbOk); db.setItem('pq5_ft:t3', thumbOk); db.setItem('pq5_ft:t4', 'data:image/jpeg;base64,');
  const repaired = docblobs.repairThumbs();
  R('المصغّرات الفاسدة المخزَّنة (سبب تشوه البطاقات) تُحذف عند الإقلاع ومثلها مصغّرات بلا ملف، والصالحة تبقى', repaired === 3 && db.getItem('pq5_ft:t2') == null && db.getItem('pq5_ft:orphan') == null && db.getItem('pq5_ft:t4') == null && db.getItem('pq5_ft:t3') === thumbOk, 'repaired=' + repaired);
  db.setItem('pq5_ft:t3', rawJpegLatin1);
  R('المصغّر الفاسد لا يُعرض ولو وُجد مخزَّناً قبل الإقلاع (يفحص عند القراءة أيضاً)', docblobs.thumb('t3') === '');
  const rd = bootstore.rendererData();
  R('تحميل الواجهة عند الإقلاع يمرّ على الإصلاح ولا يجلب سجلات الملفات ولا مصغّراتها', db.getItem('pq5_ft:t3') == null && !Object.keys(rd).some(k => k.indexOf('pq5_f:') === 0 || k.indexOf('pq5_ft:') === 0));
  ['t1', 't2', 't3', 't4'].forEach(id => docblobs.remove([id]));

  const pd2 = await PDFDocument.create(); pd2.addPage([200, 200]); pd2.addPage([200, 200]);
  let m = await mergeAll({ files: [
    { name: 'p.png', type: 'image/png', data: b64(plainPng, 'image/png') },   // 800×500 عرضية
    { name: 'q.png', type: '', data: b64(alphaPng, 'image/png') },            // نوعه فارغ: يُعرف من بياناته
    { name: 'j.jpg', type: 'image/jpeg', data: D.jpg },                       // 300×200 — ملف صغير كان يُرفض
    { name: 'v.pdf', type: 'application/pdf', data: D.pdf },                  // صفحة كما هي
    { name: 's.jpg', type: 'text/plain', data: D.jpg },                       // النوع لا يطابق: من البيانات
    { name: 'x.webp', type: 'image/webp', data: D.webp },                     // لا تقبله PDF: تُعدّ لا تختفي
    { name: 't.txt', type: 'text/plain', data: 'data:text/plain;base64,aGk=' }
  ] });
  const mo = m.ok ? await PDFDocument.load(Uint8Array.from(Buffer.from(m.b64, 'base64'))) : null;
  const sizes = mo ? mo.getPages().map(p => Math.round(p.getWidth()) + 'x' + Math.round(p.getHeight())) : [];
  R('«تحميل الكل»: كل صورة في صفحة A4 (عرضية إن كانت أعرض) وملف PDF تُنسخ صفحاته، وصورة JPEG صغيرة تدخل (كان قارئها يرفضها فتسقط الصفحة بصمت)، والصيغة من البيانات إن لم يطابق نوعها', m.ok === true && m.pages === 5 && m.skipped === 2 && sizes.join(',') === '842x595,595x842,842x595,300x300,842x595', 'pages=' + m.pages + ' skipped=' + m.skipped + ' · ' + sizes.join(','));
  m = await mergeAll({ files: [{ name: 'x.webp', type: 'image/webp', data: D.webp }] });
  R('ما لا يُدمج وحده يعيد رسالة لا ملفاً فارغاً', m.ok === false && /تعذر/.test(m.error) && !m.b64, m.error);
  m = await mergeAll({ files: [] });
  R('دمج بلا ملفات يرفض بلغة واضحة', m.ok === false, m.error);

  // ---------- 2) الواجهة: دوال صغيرة ----------
  let t = await J(`(function(){
    var d=document.createElement('div');d.innerHTML='<button onclick="window.__got='+_dcQ("it's \\"q\\" <b>&x")+'">x</button>';var el=d.firstChild;document.body.appendChild(el);el.click();el.remove();
    return JSON.stringify({q:window.__got,esc:_ddEsc('<b>&"'),'_dcIsImg':[_dcIsImg({type:'',name:'a.PNG'}),_dcIsImg({type:'',name:'a',data:'data:image/png;base64,AA'}),_dcIsImg({type:'application/pdf',name:'a.pdf'}),_dcIsImg({type:'image/webp',name:'a'})],
      pdf:[_dcIsPdf({type:'',name:'a',data:'data:application/pdf;base64,AA'}),_dcIsPdf({type:'image/png',name:'a.png'})],
      exif:[_dcExifTurn(window.__D.exif),_dcExifTurn(window.__D.jpg),_dcExifTurn(window.__D.plain),_dcExifTurn(''),_dcExifTurn('data:image/jpeg;base64,/9j/')],
      delay:[_dcPdfPrintDelay('data:application/pdf;base64,QUJD'),_dcPdfPrintDelay('data:application/pdf;base64,'+'A'.repeat(40e6)),_dcPdfPrintDelay('')],
      icon:[dcFileIcon('.jpg'),dcFileIcon('image/png'),dcFileIcon('.pdf'),dcFileIcon('report.docx'),dcFileIcon('x')],
      fix:[_dcFixMime(window.__D.plain.replace('image/png','application/octet-stream'),'a.png'),_dcFixMime(window.__D.pdf.replace('application/pdf','application/octet-stream'),'a.pdf'),_dcFixMime('data:application/octet-stream;base64,'+window.__D.svg.split(',')[1],'a.svg'),_dcFixMime(window.__D.plain,'a.png')]})})()`);
  R('وسيط onclick يمرّر النص كما هو مهما كانت فيه علامات (لا حقن بمعرّف أو عنوان)', t.q === 'it\'s "q" <b>&x', JSON.stringify(t.q));
  R('كشف الصور/PDF بالنوع أو بالامتداد أو بالبيانات (صورة بنوع فارغ تُعرض لا أيقونة)', Array.isArray(t._dcIsImg) && t._dcIsImg.join() === 'true,true,false,true' && t.pdf.join() === 'true,false', JSON.stringify(t));
  R('اتجاه EXIF يُقرأ من بايتات JPEG: 6 لصورة الهاتف و0 لغيرها', Array.isArray(t.exif) && t.exif.join() === '6,0,0,0,0', JSON.stringify(t.exif));
  R('مهلة طباعة PDF تتناسب مع حجم الملف بين 0.9 و6 ثوان', Array.isArray(t.delay) && t.delay[0] === 900 && t.delay[1] === 6000 && t.delay[2] === 900, JSON.stringify(t.delay));
  R('أيقونة الملف تعرف الصورة من امتدادها إن كان نوعها فارغاً', Array.isArray(t.icon) && t.icon.join() === 'fa-image,fa-image,fa-file-pdf,fa-file-word,fa-file', JSON.stringify(t.icon));
  R('عنوان «تيار بيانات عام» يُصحح من توقيع البيانات: PNG وPDF وSVG (باسمها)، وغيره يبقى كما هو', Array.isArray(t.fix) && t.fix[0] === D.plain && t.fix[1] === D.pdf && t.fix[2] === D.svg && t.fix[3] === D.plain, JSON.stringify(t.fix));

  // 2a) رفع صيغ مختلفة من مسار الرفع الحقيقي
  t = await J(`(async function(){
    localStorage.setItem('pq5_dc', JSON.stringify([{id:'fld1',name:'ملف 1',folder:true,parentId:null,files:[],at:1}]));
    go('documents');
    var D=window.__D, mk=function(name,type,d){return new File([Uint8Array.from(atob(d.split(',')[1]),function(c){return c.charCodeAt(0)})],name,{type:type})};
    var XNAME='<img src=x onerror="window.__xss=1">.png';
    window.__xss=0;
    var files=[mk('plain.png','image/png',D.plain),mk('alpha.png','image/png',D.alpha),mk('phone.jpg','image/jpeg',D.exif),mk('notype.png','',D.plain),mk('small.webp','image/webp',D.webp),mk('dot.gif','image/gif',D.gif),mk('px.bmp','image/bmp',D.bmp),mk('pic.svg','image/svg+xml',D.svg),mk(XNAME,'image/png',D.plain),mk('doc.pdf','application/pdf',D.pdf),mk('notes.txt','text/plain','data:text/plain;base64,'+btoa('hi'))];
    dcUploadDlg('fld1'); dcFilePicked({target:{files:files}});
    var pl=document.getElementById('dcPickList');
    var listOk=pl.textContent.indexOf('plain.png')>=0&&pl.innerHTML.indexOf('<img src=x')<0;
    var inOrder=[]; var _rd0=window._dcNewFile; window._dcNewFile=function(o){inOrder.push(o.title);return _rd0(o)};
    await cfDcUpload(); window._dcNewFile=_rd0;
    var docs=JSON.parse(localStorage.getItem('pq5_dc')), fl=docs[0].files||[];
    var by={}; fl.forEach(function(f){by[f.name]=f});
    window.__by=by;
    return JSON.stringify({listOk:listOk,n:fl.length,order:inOrder.length===files.length&&inOrder.every(function(x,i){return x===files[i].name}),blobs:fl.every(function(f){return f.blob===f.id&&!f.data}),types:[by['notype.png'].type,by['small.webp'].type,by['notes.txt'].type],xss:window.__xss,modalClosed:!document.getElementById('mDcUpload').classList.contains('show'),ids:Object.keys(by).map(function(k){return k+':'+by[k].id}),stored:(await window.proquote.docblobs.get(by['notype.png'].id)).slice(0,30)})})()`);
  const by = {}; (t.ids || []).forEach(s => { const i = s.lastIndexOf(':'); by[s.slice(0, i)] = s.slice(i + 1); });
  R('رفع 11 ملفاً بصيغ مختلفة من مسار الرفع الحقيقي: كلها في سجلات مستقلة والقائمة بلا بيانات', t.listOk === true && t.n === 11 && t.blobs === true && t.modalClosed === true, JSON.stringify(t).slice(0, 240));
  R('كل ملف يُقرأ ويُحفظ واحداً بعد الآخر (لم تعد تُقرأ كلها دفعة واحدة)', t.order === true);
  R('ملف صورة نوعه فارغ: عنوان بياناته ونوعه يُصححان إلى PNG (كان يُحفظ «تيار بيانات عاماً» فلا يُعرض)', t.types && t.types[0] === 'image/png' && t.types[1] === 'image/webp' && t.types[2] === 'text/plain' && t.stored === 'data:image/png;base64,iVBORw0K', JSON.stringify(t.types) + ' · ' + t.stored);
  R('اسم ملف فيه وسوم HTML يُعرض نصاً ولا يُنفَّذ (لا حقن في صفحة البرنامج)', t.xss === 0, 'xss=' + t.xss);

  // 2b) البطاقات: مصغّر كل صورة محمَّل فعلاً، باتجاهه الصحيح، والشفاف فوق الأبيض
  t = await J(`(async function(){
    dcOpenFolder('fld1');
    for(var i=0;i<200&&(window._dcThumbBusy||window._dcThumbQ.length);i++)await new Promise(function(r){setTimeout(r,50)});
    await new Promise(function(r){setTimeout(r,300)});
    var by=window.__by, card={};
    function px(dataUrl,x,y){return new Promise(function(res){var im=new Image();im.onload=function(){var c=document.createElement('canvas');c.width=im.naturalWidth;c.height=im.naturalHeight;var g=c.getContext('2d');g.drawImage(im,0,0);var d=g.getImageData(x,y,1,1).data;res([d[0],d[1],d[2]])};im.onerror=function(){res(null)};im.src=dataUrl})}
    var names=['plain.png','alpha.png','phone.jpg','notype.png','small.webp','dot.gif','px.bmp','pic.svg','<img src=x onerror="window.__xss=1">.png'];
    for(var i=0;i<names.length;i++){var id=by[names[i]].id, th=await window.proquote.docblobs.thumb(id); if(!th){card[names[i]]={noThumb:true};continue}
      var im=new Image(); await new Promise(function(r){im.onload=r;im.onerror=r;im.src=th});
      var o={w:im.naturalWidth,h:im.naturalHeight,valid:/^data:image\\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(th)};
      if(names[i]==='phone.jpg'){o.tr=await px(th,im.naturalWidth-6,6);o.tl=await px(th,6,6)}
      if(names[i]==='alpha.png'){o.corner=await px(th,2,2);o.center=await px(th,Math.floor(im.naturalWidth/2),Math.floor(im.naturalHeight/2))}
      card[names[i]]=o}
    var shown=Array.from(document.querySelectorAll('#dcView img')).filter(function(x){return x.getAttribute('src')&&x.getAttribute('src').indexOf('data:image/')===0&&x.naturalWidth>0}).length;
    var xssTxt=document.getElementById('dcView').textContent.indexOf('<img src=x onerror="window.__xss=1">.png')>=0;
    var pdfIcon=document.querySelectorAll('#dcView .fa-file-pdf').length;
    return JSON.stringify({card:card,shown:shown,xssTxt:xssTxt,xss:window.__xss,pdfIcon:pdfIcon})})()`);
  const c = t.card || {};
  R('كل بطاقة صورة (PNG · JPEG · WebP · GIF · BMP · SVG · ونوعه فارغ) لها مصغّر صالح محمَّل فعلاً — بطاقات الصور لم تعد مشوهة', ['plain.png', 'notype.png', 'small.webp', 'dot.gif', 'px.bmp', 'pic.svg'].every(k => c[k] && c[k].valid && c[k].w > 0) && t.shown >= 7, JSON.stringify(Object.keys(c).map(k => k + ':' + (c[k].w || 0) + 'x' + (c[k].h || 0))) + ' · shown=' + t.shown);
  R('المصغّر بنفس أبعاد الصورة (800×500 → 260×163)', c['plain.png'] && c['plain.png'].w === 260 && c['plain.png'].h === 163, JSON.stringify(c['plain.png']));
  R('مصغّر صورة الهاتف (EXIF 6) معتدل: 900×1200 عمودي والمربع الأبيض أعلى اليمين كما يُعرض', c['phone.jpg'] && c['phone.jpg'].w === 195 && c['phone.jpg'].h === 260 && c['phone.jpg'].tr && c['phone.jpg'].tr.every(v => v >= 225) && c['phone.jpg'].tl && c['phone.jpg'].tl[2] > 150 && c['phone.jpg'].tl[0] < 120, JSON.stringify(c['phone.jpg']));
  R('مصغّر الصورة الشفافة بخلفية بيضاء (الركن أبيض والقرص أحمر) لا أسود', c['alpha.png'] && c['alpha.png'].corner && c['alpha.png'].corner.every(v => v >= 235) && c['alpha.png'].center && c['alpha.png'].center[0] > 180 && c['alpha.png'].center[1] < 90, JSON.stringify(c['alpha.png']));
  R('اسم الملف ذو الوسوم يظهر نصاً في بطاقته ولا يُنفَّذ', t.xssTxt === true && t.xss === 0);
  R('ملف PDF يبقى بأيقونته (لا مصغّر له) وبطاقة كاملة', t.pdfIcon >= 1 && c['doc.pdf'] === undefined);

  // 2c) المعاينة
  t = await J(`(async function(){
    var by=window.__by; await dcvOpen('fld1',by['notype.png'].id);
    var im=document.getElementById('dcvImg');
    var a={shown:im.style.display!=='none'&&im.complete&&im.naturalWidth===800,pdfHidden:document.getElementById('dcvPdf').style.display==='none'};
    await dcvOpen('fld1',by['notes.txt'].id);
    var b={other:document.getElementById('dcvOther').style.display!=='none',imgCleared:!document.getElementById('dcvImg').getAttribute('src'),title:document.getElementById('dcvTitle').textContent.indexOf('notes.txt')>=0};
    await dcvOpen('fld1',by['doc.pdf'].id);
    var c={pdf:document.getElementById('dcvPdf').style.display!=='none'&&document.getElementById('dcvPdf').getAttribute('src').indexOf('data:application/pdf')===0};
    cm('mDcViewer');return JSON.stringify({a:a,b:b,c:c})})()`);
  R('المعاينة تعرض صورة كان نوعها فارغاً كصورة (كانت «ملفاً آخر» بلا معاينة)', t.a && t.a.shown === true && t.a.pdfHidden === true, JSON.stringify(t.a));
  R('الانتقال بين معاينة صورة وملف آخر وPDF يفرّغ ما ليس معروضاً ويجهز التالي', t.b && t.b.other === true && t.b.imgCleared === true && t.b.title === true && t.c && t.c.pdf === true, JSON.stringify(t));

  // 2d) مصغّر فاسد مخزَّن (نسخة سابقة) → الإقلاع يحذفه → البطاقة تصنعه وتخزنه؛ وملف بلا مصغّر (مزامنة) → يُنشأ
  const idPhone = by['phone.jpg'], idAlpha = by['alpha.png'];
  db.setItem('pq5_ft:' + idPhone, rawJpegLatin1);
  db.removeKeys(['pq5_ft:' + idAlpha]);
  R('تمهيد: مصغّر فاسد لملف وآخر بلا مصغّر', docblobs.thumb(idPhone) === '' && docblobs.thumb(idAlpha) === '');
  bootstore.rendererData(); // ما يمرّ عليه كل إقلاع كامل للواجهة
  t = await J(`(async function(){
    window._dcThumbs={};window._dcDataCache={};window._dcCacheN=0;window._dcCacheBytes=0;
    dcOpenFolder('fld1');
    for(var i=0;i<200&&(window._dcThumbBusy||window._dcThumbQ.length);i++)await new Promise(function(r){setTimeout(r,50)});
    await new Promise(function(r){setTimeout(r,300)});
    var th=await window.proquote.docblobs.thumb(${JSON.stringify(idPhone)}), im=new Image(); await new Promise(function(r){im.onload=r;im.onerror=r;im.src=th});
    var vis=Array.from(document.querySelectorAll('#dcView img')).filter(function(x){return x.getAttribute('src')&&x.getAttribute('src').indexOf('data:image/')===0&&x.naturalWidth>0}).length;
    return JSON.stringify({th:!!th,w:im.naturalWidth,h:im.naturalHeight,vis:vis,busy:window._dcThumbBusy,q:window._dcThumbQ.length})})()`);
  const okTh = (id) => THUMB_RE.test(db.getItem('pq5_ft:' + id) || '');
  R('مصغّر فاسد مخزَّن من نسخة سابقة: يُحذف عند الإقلاع ثم تصنعه الواجهة معتدلاً وتخزنه صالحاً', okTh(idPhone) && okTh(idAlpha) && t.th === true && t.w === 195 && t.h === 260, JSON.stringify(t));
  R('ملف جاء بلا مصغّر (مزامنة أو ترحيل): يُنشأ من سجل الملف عند أول عرض ويُخزَّن', okTh(idAlpha));
  R('بعد إكمال المصغّرات لا يبقى طلب معلّق وكل بطاقات الصور ظاهرة', t.busy === false && t.q === 0 && t.vis >= 7, 'vis=' + t.vis);

  // 2e) «تحميل الكل» مع صورة الهاتف والصيغ التي لا تقبلها PDF
  t = await J(`(async function(){
    var by=window.__by, names=['phone.jpg','small.webp','px.bmp','dot.gif','pic.svg','alpha.png','plain.png','doc.pdf'];
    var docs=JSON.parse(localStorage.getItem('pq5_dc')), files=await _dcDataMany(names.map(function(n){return by[n]}));
    var prep=await _dcMergePrep(files.map(function(x){return {title:x.title,name:x.name,type:x.type,data:x.data}}));
    var info=prep.map(function(x){return x.name+':'+x.type});
    var im=new Image(); im.src=prep[0].data; await new Promise(function(r){im.onload=r;im.onerror=r});
    var r=await window.proquote.documents.mergeAll({files:prep,name:'x'});
    return JSON.stringify({info:info,phoneW:im.naturalWidth,phoneH:im.naturalHeight,ok:r.ok,pages:r.pages,skipped:r.skipped,b64:r.b64})})()`);
  const mo2 = t.b64 ? await PDFDocument.load(Uint8Array.from(Buffer.from(t.b64, 'base64'))) : null;
  const ps = mo2 ? mo2.getPages().map(p => Math.round(p.getWidth()) + 'x' + Math.round(p.getHeight())) : [];
  R('الدمج: صورة الهاتف تُعتدل قبل الدمج (900×1200)، وWebP/GIF/BMP/SVG تُعاد ترميزها فتدخل كلها في PDF (كانت تُتخطى بصمت)', t.ok === true && t.pages === 8 && t.skipped === 0 && t.phoneW === 900 && t.phoneH === 1200 && /^phone\.jpg:image\/jpeg$/.test(t.info && t.info[0]) && /^alpha\.png:image\/png$/.test(t.info && t.info[5]) && /^plain\.png:image\/png$/.test(t.info && t.info[6]) && /^doc\.pdf:application\/pdf$/.test(t.info && t.info[7]), JSON.stringify(t.info) + ' · pages=' + t.pages + ' skipped=' + t.skipped);
  R('صفحات PDF المدموج: صورة الهاتف صفحة A4 عمودية (معتدلة)، والعريضة عرضية، وملف PDF بصفحته', ps[0] === '595x842' && ps[2] === '842x595' && ps[4] === '842x595' && ps[6] === '842x595' && ps[7] === '300x300' && ps[1] === '595x842' && ps[3] === '595x842' && ps[5] === '595x842', ps.join(','));
  R('PDF المدموج صالح وحجمه معقول', mo2 !== null && t.b64.length > 2000 && t.b64.length < 12 * 1024 * 1024, Math.round(t.b64.length * 0.75 / 1024) + ' KB');

  // 2f) البحث ونصوصه تهرب
  t = await J(`(function(){dcGoRoot();var s=document.getElementById('sDc');s.value='<b id="zz">x</b>';rDcL();var zz=document.getElementById('zz');var bad=!!zz&&document.getElementById('dcView').contains(zz);var txt=document.getElementById('dcView').textContent.indexOf('<b id="zz">x</b>')>=0;s.value='';rDcL();return JSON.stringify({bad:bad,txt:txt})})()`);
  R('نص البحث يظهر نصاً ولا يُنفَّذ كوسوم', t.bad === false && t.txt === true, JSON.stringify(t));

  // 2g) الذاكرة المؤقتة لبيانات الملفات: سقف بالحجم والعدد
  t = await J(`(function(){_dcDataCache={};_dcCacheN=0;_dcCacheBytes=0;var big='x'.repeat(5*1024*1024);for(var i=0;i<20;i++)_dcCachePut('k'+i,big);var a={n:_dcCacheN,bytes:_dcCacheBytes,ok:_dcCacheBytes<=48*1024*1024&&_dcCacheN<=10&&_dcCacheBytes>0};var before=_dcCacheBytes;_dcDropCache('k'+(20-_dcCacheN));a.ok2=_dcCacheBytes===before-big.length;a.single=(_dcCachePut('s','y'.repeat(60*1024*1024)),_dcCacheN===1&&!!_dcDataCache['s']);_dcDataCache={};_dcCacheN=0;_dcCacheBytes=0;return JSON.stringify(a)})()`);
  R('ذاكرة البيانات المؤقتة مسقوفة بالحجم والعدد معاً (عشرة ملفات كبيرة لم تعد تُحفظ كلها)', t.ok === true && t.ok2 === true && t.single === true, JSON.stringify(t));

  // 2h) استيراد تصدير: النوع من البيانات والمصغّر
  t = await J(`(async function(){
    var D=window.__D;
    await _dcImportDocs({documents:[{id:'imp1',name:'مستورد',folder:true,parentId:null,files:[{id:'impf1',title:'صورة',name:'a.png',type:'',blob:'impf1'}]}],docBlobs:{impf1:D.plain}});
    for(var i=0;i<100&&(window._dcThumbBusy||window._dcThumbQ.length);i++)await new Promise(function(r){setTimeout(r,50)});
    var docs=JSON.parse(localStorage.getItem('pq5_dc')), f=docs[0].files[0], th=await window.proquote.docblobs.thumb('impf1');
    return JSON.stringify({type:f.type,th:th.indexOf('data:image/jpeg;base64,')===0})})()`);
  R('استيراد تصدير: نوع الصورة يُعرف من بياناتها ويُنشأ لها مصغّر', t.type === 'image/png' && t.th === true, JSON.stringify(t));

  await sleep(200);
  try { win.destroy(); } catch (_) {}
}

app.whenReady().then(() => {
  isolate();
  // خلفية التخزين وسجلات الملفات كما يسجلها بدء البرنامج العادي
  try { require('../src/main/bootstore').registerIpc(); } catch (e) { log('✗ تسجيل قنوات التخزين: ' + e.message); }
  try { require('../src/main/docblobs').registerIpc(); } catch (e) { log('✗ تسجيل قنوات سجلات الملفات: ' + e.message); }
  run().then(() => {
    const pass = out.filter((l) => l.startsWith('✅')).length, fail = out.filter((l) => l.startsWith('✗')).length;
    log('===== DOCS: ' + pass + ' PASS / ' + fail + ' FAIL =====');
    app.exit(fail ? 1 : 0);
  }).catch((e) => { log('✗ فشل الفاحص: ' + (e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : e)); app.exit(1); });
});
process.on('unhandledRejection', (e) => { log('UNHANDLED: ' + (e && e.message)); app.exit(1); });

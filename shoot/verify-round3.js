// ============================================================
// ProQuote — فحص الجولة: دفعة مستلمة (سجل الدفعات والإجراءات) + طباعة البوليصة (محرك القوالب)
// تشغيل: npx electron shoot/verify-round3.js [--shot]
// النتيجة: TEMP/pq-verify-round3.txt + لقطات TEMP/pq-r3-*.png
// ============================================================
'use strict';
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { nativeImage } = require('electron');
const { snapshotCapture } = require('../src/main/snapshot');

const T = os.tmpdir();
const RESULT = path.join(T, 'pq-verify-round3.txt');
const out = [];
const W = (s) => { out.push(s); try { fs.writeFileSync(RESULT, out.join('\n'), 'utf8'); } catch (_) {} };
const R = (name, ok, extra) => W((ok ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const PXMM = 3.7795;

function isolate() {
  const dir = path.join(T, 'pq-verify-round3-data');
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {}
  fs.mkdirSync(dir, { recursive: true });
  app.setPath('userData', dir);
}

async function run() {
  const win = new BrowserWindow({
    width: 1360, height: 940, show: true,
    webPreferences: { preload: path.join(__dirname, '..', 'src', 'main', 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false, spellcheck: false }
  });
  const wc = win.webContents;
  const js = (c) => wc.executeJavaScript(c, true);
  const SHOT = process.argv.includes('--shot');
  const shot = async (name) => { if (!SHOT) return; await sleep(650); fs.writeFileSync(path.join(T, name), (await wc.capturePage()).toPNG()); };
  await wc.loadFile(path.join(__dirname, '..', 'src', 'renderer', 'index.html'));
  await sleep(4500);
  await js(`(function(){try{document.getElementById('loginScreen').style.display='none'}catch(e){}return true})()`);

  // ================== البند 1: دفعة مستلمة ==================
  const so = await js(`(function(){try{
    var s=ls();s.companyName='شركة النور';sv(K.s,s);
    openSo();document.getElementById('socn').value='شركة الرواد للتجارة';addSoItem({productCode:'P-001',name:'خزانة ملفات معدنية',quantity:10,unitPrice:500});saveSo();
    var d=ld(K.so).slice(-1)[0];return JSON.stringify({id:d.id,total:d.totalAmount})}catch(e){return 'THROW:'+e.message}})()`);
  W('fixture so: ' + so);
  const soId = JSON.parse(so).id;
  let r = await js(`(function(){try{
    var dates=['2026-11-05','2026-11-18','2026-12-01'],amts=[1000,750,500];
    for(var i=0;i<3;i++){openSoRecvPay();document.getElementById('soRecvSo').value='${soId}';soRecvOnSo();document.getElementById('soRecvAmount').value=String(amts[i]);document.getElementById('soRecvDate').value=dates[i];document.getElementById('soRecvMethod').value=(i===1?'bank_transfer':'cash');document.getElementById('soRecvNote').value='دفعة '+(i+1);saveSoRecvPay()}
    openSoRecvPay();document.getElementById('soRecvSo').value='${soId}';soRecvOnSo();
    var tb=document.getElementById('soRecvTb');var rows=[...tb.querySelectorAll('tr')].map(function(tr){return [...tr.querySelectorAll('td')].map(function(td){return td.textContent.trim()}).slice(0,5)});
    var d=ld(K.so).find(function(x){return x.id==='${soId}'});
    return JSON.stringify({shown:document.getElementById('soRecvLedger').style.display!=='none',cnt:document.getElementById('soRecvCnt').textContent,sum:document.getElementById('soRecvSum').textContent,rows:rows,paid:d.paidAmount,status:d.paymentStatus,title:document.getElementById('mSoRecvPayTitle').textContent});
  }catch(e){return 'THROW:'+e.message}})()`);
  let o = JSON.parse(r);
  R('دفعة مستلمة: عند تحديد أمر التوريد يظهر سجل الدفعات — العدد 3 وتاريخ كل دفعة', o.shown && o.cnt === '3' && o.rows.length === 3 && o.rows[0][1] === '05/11/2026' && o.rows[1][1] === '18/11/2026' && o.rows[2][1] === '01/12/2026' && o.paid === 2250, r.slice(0, 420));
  await shot('pq-r3-sorecv-ledger.png');

  // كشف حساب = معاينة احترافية (نفس آلية مدفوعات خارجية) فوق النافذة
  r = await js(`(function(){try{soRecvStmt();var pv=document.getElementById('mP'),pr=document.getElementById('mSoRecvPay');var q=document.querySelector('#pvC #qPA');
    return JSON.stringify({pvShown:pv.classList.contains('show'),pvZ:parseInt(getComputedStyle(pv).zIndex),payZ:parseInt(getComputedStyle(pr).zIndex),kind:_pvCurDoc&&_pvCurDoc.kind,hasTitle:!!q&&q.innerHTML.indexOf('كشف حساب أمر توريد')>=0,hasClient:!!q&&q.innerHTML.indexOf('شركة الرواد')>=0,rows:document.querySelectorAll('#pvC tbody tr').length,toolbar:!!document.getElementById('shareWA')&&getComputedStyle(document.getElementById('shareWA')).display!=='none'})}catch(e){return 'THROW:'+e.message}})()`);
  o = JSON.parse(r);
  R('كشف حساب: معاينة احترافية بأدوات المشاركة تُفتح فوق نافذة الدفعة بكل دفعات الأمر', o.pvShown && o.pvZ > o.payZ && o.kind === 'sostmt' && o.hasTitle && o.hasClient && o.rows === 3, r);
  await shot('pq-r3-sorecv-stmt.png');
  r = await js(`(async function(){try{cm('mP');var saved=window.pqPrint,sd=window.dlPDF,s2=window.open;window.__pq=[];window.pqPrint=function(x){window.__pq.push(x);return Promise.resolve()};window.dlPDF=function(){return Promise.resolve()};window.__opened=null;window.open=function(u){window.__opened=u;return null};
    soRecvStmtPrint();await new Promise(function(r){setTimeout(r,750)});
    var printed=window.__pq[0]&&window.__pq[0].ctx,hasBody=!!(window.__pq[0]&&window.__pq[0].body&&window.__pq[0].body.indexOf('شركة الرواد')>=0);
    soRecvStmtWA();await new Promise(function(r){setTimeout(r,1100)});
    window.pqPrint=saved;window.dlPDF=sd;window.open=s2;cm('mP');
    return JSON.stringify({printCtx:printed,printHasBody:hasBody,waUrl:(window.__opened||'').indexOf('wa.me')>=0,waText:decodeURIComponent((window.__opened||'').split('text=')[1]||'').slice(0,90)})}catch(e){return 'THROW:'+e.message}})()`);
  o = JSON.parse(r);
  R('كشف حساب: «طباعة الكشف» و«واتساب» ينفّذان أداة المعاينة مباشرة', o.printCtx === 'a4' && o.printHasBody && o.waUrl && /كشف حساب أمر توريد/.test(o.waText), r);

  // تعديل دفعة
  r = await js(`(function(){try{soRecvEdit(1);var a0=document.getElementById('soRecvAmount').value,t0=document.getElementById('mSoRecvPayTitle').textContent;
    document.getElementById('soRecvAmount').value='777';document.getElementById('soRecvNote').value='دفعة معدلة';saveSoRecvPay();
    var d=ld(K.so).find(function(x){return x.id==='${soId}'});
    return JSON.stringify({loaded:a0,titleEdit:t0,open:document.getElementById('mSoRecvPay').classList.contains('show'),amt:d.payments[1].amount,note:d.payments[1].note,n:d.payments.length,paid:d.paidAmount,titleAfter:document.getElementById('mSoRecvPayTitle').textContent,cnt:document.getElementById('soRecvCnt').textContent})}catch(e){return 'THROW:'+e.message}})()`);
  o = JSON.parse(r);
  R('تعديل دفعة: النموذج يمتلئ بقيمها والتحديث يعدّل الدفعة نفسها ويحسب المستلم', o.loaded === '750' && /تعديل/.test(o.titleEdit) && o.open && o.amt === 777 && o.note === 'دفعة معدلة' && o.n === 3 && o.paid === 2277 && o.titleAfter === 'دفعة مستلمة — أمر توريد', r);

  // حذف دفعة
  r = await js(`(function(){try{soRecvDel(2);var c=document.getElementById('mCo');var shown=c.classList.contains('show');var msg=document.getElementById('coMsg').textContent;document.getElementById('coBtn').click();
    var d=ld(K.so).find(function(x){return x.id==='${soId}'});
    return JSON.stringify({confirmShown:shown,msg:msg,n:d.payments.length,paid:d.paidAmount,cnt:document.getElementById('soRecvCnt').textContent,rows:document.querySelectorAll('#soRecvTb tr').length})}catch(e){return 'THROW:'+e.message}})()`);
  o = JSON.parse(r);
  R('حذف دفعة: تأكيد ثم حذف وإعادة حساب المبلغ', o.confirmShown && o.n === 2 && o.paid === 1777 && o.cnt === '2' && o.rows === 2, r);

  // إيصال لهذه الدفعة
  r = await js(`(function(){try{soRecvRcpt(0);var rc=document.getElementById('mRcpt');
    return JSON.stringify({shown:rc.classList.contains('show'),amt:document.getElementById('rcptamt').value,so:document.getElementById('rcptso').value,cl:document.getElementById('rcptcl').value,title:document.getElementById('rcpttitle').value,zOk:parseInt(getComputedStyle(rc).zIndex)>parseInt(getComputedStyle(document.getElementById('mSoRecvPay')).zIndex)})}catch(e){return 'THROW:'+e.message}})()`);
  o = JSON.parse(r);
  R('إيصال: يفتح نموذج الإيصال معبأً (الأمر + المبلغ) فوق النافذة', o.shown && o.amt === '1000' && o.so === soId && o.zOk, r);
  await js(`(function(){cm('mRcpt');cm('mSoRecvPay');return true})()`);

  // ================== البند 2: طباعة البوليصة ==================
  await js(`(function(){try{
    var s=ls();s.companyName='شركة النور للأثاث المكتبي';s.phone='01001234567';sv(K.s,s);
    var wbs=[{id:'wbR3',number:'WB-0123',date:'2026-12-01',clientName:'شركة الرواد للتجارة',phone:'0501234567',address:'الرياض - حي الصحافة - شارع الملك فهد',supplyNumber:'PO-0001',notes:'يُرجى التعامل مع الحذر — بضاعة قابلة للكسر',showSize:true,showColor:true,extraCols:[],items:[{name:'خزانة ملفات معدنية 4 أدراج',size:'120×60',color:'أسود',qty:2},{name:'كرسي مكتب جلد',size:'',color:'بني',qty:4},{name:'مكتب تنفيذي',size:'180×90',color:' walnut',qty:1},{name:'صنف رابع',size:'',color:'',qty:3},{name:'صنف خامس',size:'',color:'',qty:6}],at:1}];
    sv(K.wb,wbs);localStorage.removeItem('pq5_s');var s2=ls();s2.companyName='شركة النور للأثاث المكتبي';s2.phone='01001234567';sv(K.s,s2);
    _pvCurDoc={kind:'waybill',id:'wbR3'};return true}catch(e){return 'THROW:'+e.message}})()`);
  r = await js(`(async function(){try{
    wbpOpenPrint();await new Promise(function(r){setTimeout(r,250)});
    var S=function(id){var e=document.getElementById(id);return e?getComputedStyle(e).display:'x'};
    var d0={lay:document.getElementById('wbpLayout').value,size:document.getElementById('wbpSize').value,exact:S('wbpExactOpts'),tpl:S('wbpTplOpts'),info:S('wbpInfoOpts')};
    document.getElementById('wbpLayout').value='label';wbpLayoutChange();
    var l0={size:document.getElementById('wbpSize').value,style:document.getElementById('wbpStyle').value,tpl:S('wbpTplOpts'),info:S('wbpInfoOpts'),exact:S('wbpExactOpts'),max:document.getElementById('wbpItemsMax').value};
    document.getElementById('wbpSize').value='70x40';wbpOnSize();document.getElementById('wbpStyle').value='plain';wbpPrev();document.getElementById('wbpShowTot').checked=false;wbpPrev();
    document.getElementById('wbpLayout').value='thermal';wbpLayoutChange();
    var t0={size:document.getElementById('wbpSize').value,style:document.getElementById('wbpStyle').value,sign:document.getElementById('wbpShowSign').checked};
    document.getElementById('wbpSize').value='58xauto';wbpOnSize();document.getElementById('wbpStyle').value='boxes';wbpPrev();
    document.getElementById('wbpLayout').value='label';wbpLayoutChange();
    var l1={size:document.getElementById('wbpSize').value,style:document.getElementById('wbpStyle').value,tot:document.getElementById('wbpShowTot').checked};
    document.getElementById('wbpLayout').value='thermal';wbpLayoutChange();
    var t1={size:document.getElementById('wbpSize').value,style:document.getElementById('wbpStyle').value,sign:document.getElementById('wbpShowSign').checked,tot:document.getElementById('wbpShowTot').checked};
    document.getElementById('wbpLayout').value='exact';wbpLayoutChange();
    var e1={size:document.getElementById('wbpSize').value,exact:S('wbpExactOpts'),tpl:S('wbpTplOpts'),info:S('wbpInfoOpts'),hint:S('wbpInfoHint')};
    return JSON.stringify({d0:d0,l0:l0,t0:t0,l1:l1,t1:t1,e1:e1})}catch(e){return 'THROW:'+e.message}})()`);
  o = JSON.parse(r);
  R('القوالب: افتراضياً «مطابق» A4 بمنزلقاته الخاصة فقط', o.d0.lay === 'exact' && o.d0.size === 'a4' && o.d0.exact !== 'none' && o.d0.tpl === 'none' && o.d0.info === 'none', r.slice(0, 300));
  R('«ليبل شحن»: مقاسه الافتراضي 100×50 بأشكال ومعلومات مستقلة', o.l0.size === '100x50' && o.l0.style === 'boxes' && o.l0.tpl !== 'none' && o.l0.info !== 'none' && o.l0.exact === 'none' && o.l0.max === '4', '');
  R('لكل قالب مقاسه وشكله المحفوظان عند التبديل ذهاباً وإياباً', o.t0.size === '80xauto' && o.l1.size === '70x40' && o.l1.style === 'plain' && o.l1.tot === false && o.t1.size === '58xauto' && o.t1.style === 'boxes' && o.t1.sign === true && o.t1.tot === true && o.e1.size === 'a4' && o.e1.hint !== 'none', JSON.stringify(o.t1) + ' ' + JSON.stringify(o.l1));

  // ضبط المعلومات يغيّر المحتوى فعلاً
  r = await js(`(function(){try{
    document.getElementById('wbpLayout').value='label';wbpLayoutChange();document.getElementById('wbpTpl').value='ship100x50';wbpApplyTpl();
    var d=_wbpCurDoc();var p=_wbpSet();var dims=_wbpDims(p);
    var full=_wbTplHtml(d,dims[0],dims[1],p,'label');
    var q=JSON.parse(JSON.stringify(p));q.qr=false;var noQr=_wbTplHtml(d,dims[0],dims[1],q,'label');
    q=JSON.parse(JSON.stringify(p));q.items=false;var noItems=_wbTplHtml(d,dims[0],dims[1],q,'label');
    q=JSON.parse(JSON.stringify(p));q.itemsMax=2;var two=_wbTplHtml(d,dims[0],dims[1],q,'label');
    q=JSON.parse(JSON.stringify(p));q.colSize=false;q.colColor=false;var noCols=_wbTplHtml(d,dims[0],dims[1],q,'label');
    q=JSON.parse(JSON.stringify(p));q.notes=false;var noNotes=_wbTplHtml(d,dims[0],dims[1],q,'label');
    q=JSON.parse(JSON.stringify(p));q.style='plain';q.border=false;var plain=_wbTplHtml(d,dims[0],dims[1],q,'label');
    q=JSON.parse(JSON.stringify(p));q.hdr='off';var noHdr=_wbTplHtml(d,dims[0],dims[1],q,'label');
    q=JSON.parse(JSON.stringify(p));q.align='center';q.fs=130;var ctr=_wbTplHtml(d,dims[0],dims[1],q,'label');
    return JSON.stringify({preset:{lay:document.getElementById('wbpLayout').value,size:document.getElementById('wbpSize').value},
      hasQr:full.indexOf('<img src="data:image')>=0,noQr:noQr.indexOf('<img src="data:image')<0,
      hasItems:full.indexOf('<table')>=0,noItems:noItems.indexOf('<table')<0,noItemsName:noItems.indexOf('خزانة ملفات')<0,
      two:two.indexOf('+3 أصناف أخرى')>=0&&two.indexOf('صنف خامس')<0,
      hasCols:full.indexOf('المقاس')>=0&&full.indexOf('اللون')>=0,noCols:noCols.indexOf('المقاس')<0&&noCols.indexOf('اللون')<0,
      hasNotes:full.indexOf('قابلة للكسر')>=0,noNotes:noNotes.indexOf('قابلة للكسر')<0,
      boxed:full.indexOf('border:1px solid #000')>=0,plain:plain.indexOf('border:1px solid #000')<0,
      hasHdr:full.indexOf('شركة النور للأثاث المكتبي')>=0,noHdr:noHdr.indexOf('شركة النور للأثاث المكتبي')<0,
      center:ctr.indexOf('text-align:center')>=0,fs130:ctr.length>full.length})}catch(e){return 'THROW:'+e.message}})()`);
  o = JSON.parse(r);
  R('ضبط المعلومات: QR / الأصناف / عمودا المقاس واللون / الملاحظات / الهيدر تظهر وتختفي فعلاً', o.hasQr && o.noQr && o.hasItems && o.noItems && o.noItemsName && o.two && o.hasCols && o.noCols && o.hasNotes && o.noNotes && o.hasHdr && o.noHdr, r.slice(0, 500));
  R('ضبط الشكل: النمط (مربعات/بسيط) والإطار والمحاذاة وحجم الخط تغيّر القالب', o.preset.lay === 'label' && o.preset.size === '100x50' && o.boxed && o.plain && o.center && o.fs130, '');
  await js(`(function(){document.getElementById('wbpTpl').value='ship100x150';wbpApplyTpl();return true})()`);
  await sleep(500);
  await shot('pq-r3-wbp-label.png');

  // الطباعة من لقطة = المعاينة: أبعاد اللقطة بالضبط لكل مقاس (ومقاس تلقائي)
  ipcMain.handle('print:snapshot', (_e, o) => snapshotCapture(o || {}));
  r = await js(`(async function(){try{
    var saved=window.pqPrint;window.__pq=[];window.__imgs=[];window.pqPrint=function(x){window.__pq.push(x);if(x.body){var m=x.body.match(/src="(data:image\\/png;base64,[^"]+)"/);if(m)window.__imgs.push(m[1])}return Promise.resolve()};
    var res=[];
    // 100×150 ثابت
    await wbpPrintNow();res.push({k:'label100x150',w:window.__pq[0].pageWmm,h:window.__pq[0].pageHmm});
    wbpOpenPrint();await new Promise(function(r){setTimeout(r,250)});
    document.getElementById('wbpTpl').value='thermal80';wbpApplyTpl();await new Promise(function(r){setTimeout(r,200)});await wbpPrintNow();
    res.push({k:'thermal80auto',w:window.__pq[1].pageWmm,h:window.__pq[1].pageHmm});
    wbpOpenPrint();await new Promise(function(r){setTimeout(r,250)});
    document.getElementById('wbpTpl').value='a4';wbpApplyTpl();await new Promise(function(r){setTimeout(r,200)});await wbpPrintNow();
    res.push({k:'exactA4',w:window.__pq[2].pageWmm,h:window.__pq[2].pageHmm});
    wbpOpenPrint();await new Promise(function(r){setTimeout(r,250)});
    document.getElementById('wbpTpl').value='ship100x50';wbpApplyTpl();await new Promise(function(r){setTimeout(r,200)});await wbpPrintNow();
    res.push({k:'label100x50',w:window.__pq[3].pageWmm,h:window.__pq[3].pageHmm});
    wbpOpenPrint();await new Promise(function(r){setTimeout(r,250)});
    document.getElementById('wbpTpl').value='ship70x40';wbpApplyTpl();await new Promise(function(r){setTimeout(r,200)});await wbpPrintNow();
    res.push({k:'label70x40',w:window.__pq[4].pageWmm,h:window.__pq[4].pageHmm});
    window.pqPrint=saved;
    return JSON.stringify({res:res,imgs:window.__imgs})}catch(e){return 'THROW:'+e.message}})()`);
  o = JSON.parse(r);
  const exp = (mm) => Math.round(mm * PXMM * 3);
  // أبعاد اللقطة من ترويسة PNG (IHDR) — القيمة كاملة data URL
  const strip = (u) => String(u).replace(/^data:image\/png;base64,/, '');
  const sizes = o.imgs.map(u => { const buf = Buffer.from(strip(u), 'base64'); return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }; });
  o.imgs = o.imgs.map(strip);
  o.imgs.forEach((b64, i) => { try { fs.writeFileSync(path.join(T, 'pq-r3-snap-' + i + '.png'), Buffer.from(b64, 'base64')); } catch (_) {} });
  const rs = o.res || [];
  R('الطباعة من لقطة بالأبعاد الدقيقة: ليبل 100×150', rs[0] && rs[0].w === 100 && rs[0].h === 150 && sizes[0].width === exp(100) && sizes[0].height === exp(150), JSON.stringify(rs[0]) + ' px=' + JSON.stringify(sizes[0]) + ' exp ' + exp(100) + 'x' + exp(150));
  R('الطباعة من لقطة: حراري 80مم بطول تلقائي — الطول يُقاس ويُطبع به', rs[1] && rs[1].w === 80 && rs[1].h > 30 && rs[1].h < 400 && sizes[1].width === exp(80) && Math.abs(sizes[1].height - exp(rs[1].h)) <= 4, JSON.stringify(rs[1]) + ' px=' + JSON.stringify(sizes[1]));
  R('الطباعة من لقطة: A4 مطابق', rs[2] && rs[2].w === 210 && rs[2].h === 297 && sizes[2].width === exp(210) && sizes[2].height === exp(297), JSON.stringify(rs[2]) + ' px=' + JSON.stringify(sizes[2]));

  // معاينة المستند تعرض الملاحظات الآن
  r = await js(`(function(){try{var d=_wbpCurDoc();var h=_wbDocHtml(d,1,1,1);return JSON.stringify({notes:h.indexOf('قابلة للكسر')>=0})}catch(e){return 'THROW:'+e.message}})()`);
  o = JSON.parse(r);
  R('ملاحظات البوليصة تظهر في معاينة المستند (وقالب «مطابق»)', o.notes === true, r);

  const pass = out.filter(l => l.startsWith('PASS')).length, fail = out.filter(l => l.startsWith('FAIL')).length;
  W('===== ROUND3: ' + pass + ' PASS / ' + fail + ' FAIL =====');
  app.exit(fail ? 1 : 0);
}

app.whenReady().then(() => { isolate(); run(); });
process.on('unhandledRejection', (e) => { W('UNHANDLED: ' + (e && e.message)); app.exit(1); });

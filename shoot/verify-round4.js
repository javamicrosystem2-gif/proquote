// ============================================================
// ProQuote — فحص الجولة: بحث الجهة بدفعات مستلمة + بحث أمر التوريد بإيصال نقدية
//            + كشف حساب دفعات مستلمة/مستحقات كمعاينة بأدوات المشاركة
// تشغيل: npx electron shoot/verify-round4.js [--shot]
// النتيجة: TEMP/pq-verify-round4.txt + لقطات TEMP/pq-r4-*.png
// ============================================================
'use strict';
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');

const T = os.tmpdir();
const RESULT = path.join(T, 'pq-verify-round4.txt');
const out = [];
const W = (s) => { out.push(s); try { fs.writeFileSync(RESULT, out.join('\n'), 'utf8'); } catch (_) {} };
const R = (name, ok, extra) => W((ok ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function isolate() {
  const dir = path.join(T, 'pq-verify-round4-data');
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {}
  fs.mkdirSync(dir, { recursive: true });
  app.setPath('userData', dir);
}

async function run() {
  const win = new BrowserWindow({
    width: 1280, height: 900, show: true,
    webPreferences: { preload: path.join(__dirname, '..', 'src', 'main', 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false, spellcheck: false }
  });
  const wc = win.webContents;
  const js = (c) => wc.executeJavaScript(c, true);
  const SHOT = process.argv.includes('--shot');
  const shot = async (name) => { if (!SHOT) return; await sleep(650); fs.writeFileSync(path.join(T, name), (await wc.capturePage()).toPNG()); };
  await wc.loadFile(path.join(__dirname, '..', 'src', 'renderer', 'index.html'));
  await sleep(4500);
  await js(`(function(){try{document.getElementById('loginScreen').style.display='none'}catch(e){}return true})()`);

  // ===== تجهيز: جهتان + أمرا توريد + دفعات مستلمة =====
  const fx = await js(`(function(){try{
    var s=ls();s.companyName='شركة النور';sv(K.s,s);
    sv(K.c,[{id:'cA',name:'شركة الرواد للتجارة',phone:'0100000001',code:'CL-0001',at:1},{id:'cB',name:'مؤسسة الأمانة للمقاولات',phone:'0100000002',code:'CL-0002',at:2},{id:'cC',name:'مكتب النور للاستشارات',phone:'0100000003',code:'CL-0003',at:3}]);
    openSo();document.getElementById('socn').value='شركة الرواد للتجارة';addSoItem({productCode:'P-001',name:'خزانة ملفات',quantity:10,unitPrice:500});saveSo();
    openSo();document.getElementById('socn').value='مؤسسة الأمانة للمقاولات';addSoItem({productCode:'P-002',name:'مكتب تنفيذي',quantity:2,unitPrice:1000});saveSo();
    var sos=ld(K.so);var idA=sos[0].id,idB=sos[1].id;
    [[idA,'2026-11-05',1000],[idA,'2026-11-18',750],[idB,'2026-12-01',300]].forEach(function(p){openSoRecvPay();document.getElementById('soRecvSo').value=p[0];soRecvOnSo();document.getElementById('soRecvAmount').value=String(p[2]);document.getElementById('soRecvDate').value=p[1];saveSoRecvPay()});
    return JSON.stringify({idA:idA,idB:idB,nA:sos[0].number,nB:sos[1].number})}catch(e){return 'THROW:'+e.message}})()`);
  W('fixtures: ' + fx);
  const F = JSON.parse(fx);

  // ===== بند 1: الجهة (عميل مسجل) بدفعات مستلمة — بحث داخل القائمة =====
  let r = await js(`(async function(){try{
    go('sorecv');await new Promise(function(r){setTimeout(r,200)});
    var sel=document.getElementById('sorecvClient');var d=sel&&sel._dd;
    if(!d)return JSON.stringify({hasDd:false});
    var opts=[...sel.options].map(function(o){return o.textContent});
    d.btn.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true}));
    await new Promise(function(r){setTimeout(r,120)});
    var opened=d.open,firstRowIsSearch=(d.panel.firstElementChild===d.inp),ph=d.inp.placeholder,allItems=d.list.querySelectorAll('.dd-item').length;
    return JSON.stringify({hasDd:true,nativeHidden:sel.style.display==='none',opts:opts,opened:opened,firstRowIsSearch:firstRowIsSearch,ph:ph,allItems:allItems})}catch(e){return 'THROW:'+e.message}})()`);
  let o = JSON.parse(r);
  R('الجهة (عميل مسجل): قائمة بحث — تنسدل وأول صف فيها أداة البحث بكل الجهات', o.hasDd && o.nativeHidden && o.opened && o.firstRowIsSearch && /جهة/.test(o.ph) && o.allItems === 3 && o.opts.indexOf('شركة الرواد للتجارة') >= 0, r);
  await shot('pq-r4-sorecv-client-open.png');
  r = await js(`(async function(){try{
    var sel=document.getElementById('sorecvClient'),d=sel._dd;var fired=0;sel.addEventListener('change',function(){fired++});
    d.inp.value='أمانة';d.inp.dispatchEvent(new Event('input'));await new Promise(function(r){setTimeout(r,80)});
    var its=[...d.list.querySelectorAll('.dd-item')].map(function(x){return x.textContent});
    d.list.querySelector('.dd-item').dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true}));
    await new Promise(function(r){setTimeout(r,250)});
    return JSON.stringify({filtered:its,val:sel.value,fired:fired,btnTxt:d.btn.querySelector('.dd-txt').textContent,closed:!d.open,stmtBtn:getComputedStyle(document.getElementById('sorecvStmtBtn')).display!=='none',sum:document.getElementById('sorecvStmtSum').textContent})}catch(e){return 'THROW:'+e.message}})()`);
  o = JSON.parse(r);
  R('الجهة: البحث يصفّي الجهات والاختيار يملأ القائمة ويطلق التغيير (يظهر زر كشف حساب الجهة)', o.filtered.length === 1 && o.val === 'مؤسسة الأمانة للمقاولات' && o.fired === 1 && o.btnTxt === o.val && o.closed && o.stmtBtn, r);
  await shot('pq-r4-sorecv-client-picked.png');

  // كشف حساب الجهة = معاينة احترافية بأدوات المشاركة
  r = await js(`(function(){try{openSoRecvStmt();var q=document.querySelector('#pvC #qPA');
    return JSON.stringify({shown:document.getElementById('mP').classList.contains('show'),kind:_pvCurDoc&&_pvCurDoc.kind,label:_pvCurDoc&&_pvCurDoc.label,hasClient:!!q&&q.innerHTML.indexOf('مؤسسة الأمانة للمقاولات')>=0,rows:document.querySelectorAll('#pvC tbody tr').length,info:(function(){var i=_getPvDocInfo();return i&&(i.label+'|'+i.clientName+'|'+i.phone)})()})}catch(e){return 'THROW:'+e.message}})()`);
  o = JSON.parse(r);
  R('كشف حساب الجهة (دفعات مستلمة): معاينة احترافية بمعلومات مشاركة صحيحة', o.shown && o.kind === 'sostmt' && o.label === 'كشف دفعات مستلمة' && o.hasClient && o.rows === 1 && /مؤسسة الأمانة للمقاولات\|0100000002/.test(o.info), r);
  await shot('pq-r4-sorecv-stmt-client.png');
  await js(`(function(){cm('mP');return true})()`);

  // ===== بند 2: مستحقات — كشف حساب أمر التوريد بأرصدة أوامر التوريد = معاينة =====
  r = await js(`(async function(){try{go('receivables');await new Promise(function(r){setTimeout(r,250)});
    var btn=document.querySelector('#soBalTb button[onclick^="openSoOrderStmt"]');
    if(btn)btn.click();await new Promise(function(r){setTimeout(r,200)});
    var q=document.querySelector('#pvC #qPA');
    return JSON.stringify({hasBtn:!!btn,shown:document.getElementById('mP').classList.contains('show'),kind:_pvCurDoc&&_pvCurDoc.kind,label:_pvCurDoc&&_pvCurDoc.label,number:_pvCurDoc&&_pvCurDoc.number,hasOrder:!!q&&q.innerHTML.indexOf('كشف حساب أمر توريد')>=0,left:!!q&&q.innerHTML.indexOf('المتبقي')>=0})}catch(e){return 'THROW:'+e.message}})()`);
  o = JSON.parse(r);
  R('مستحقات: «كشف حساب» بجدول أرصدة أوامر التوريد يفتح معاينة احترافية بأدوات المشاركة', o.hasBtn && o.shown && o.kind === 'sostmt' && o.label === 'كشف حساب أمر توريد' && o.hasOrder && o.left, r);
  await shot('pq-r4-receivables-stmt.png');
  await js(`(function(){cm('mP');return true})()`);

  // ===== بند 3: إيصال نقدية جديد — بحث أمر التوريد داخل القائمة =====
  r = await js(`(async function(){try{
    go('rcpt');openRcpt();await new Promise(function(r){setTimeout(r,200)});
    var sel=document.getElementById('rcptso');var d=sel&&sel._dd;if(!d)return JSON.stringify({hasDd:false});
    d.btn.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true}));
    await new Promise(function(r){setTimeout(r,120)});
    var firstRowIsSearch=(d.panel.firstElementChild===d.inp),allItems=d.list.querySelectorAll('.dd-item').length;
    var fired=0;sel.addEventListener('change',function(){fired++});
    d.inp.value='${F.nB}';d.inp.dispatchEvent(new Event('input'));await new Promise(function(r){setTimeout(r,80)});
    var its=[...d.list.querySelectorAll('.dd-item')].map(function(x){return x.textContent});
    d.list.querySelector('.dd-item').dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true}));
    await new Promise(function(r){setTimeout(r,250)});
    return JSON.stringify({hasDd:true,nativeHidden:sel.style.display==='none',opened:d.open||firstRowIsSearch,firstRowIsSearch:firstRowIsSearch,allItems:allItems,filtered:its,val:sel.value,fired:fired,btnTxt:d.btn.querySelector('.dd-txt').textContent,infoShown:getComputedStyle(document.getElementById('rcptInfo')).display!=='none',client:document.getElementById('rcptcl').value})}catch(e){return 'THROW:'+e.message}})()`);
  o = JSON.parse(r);
  R('إيصال نقدية: ربط بأمر توريد — بحث أول القائمة يصفّي أوامر التوريد والاختيار يملأ الإيصال', o.hasDd && o.nativeHidden && o.firstRowIsSearch && o.allItems === 2 && o.filtered.length === 1 && o.val === F.idB && o.fired === 1 && o.infoShown && o.client === 'مؤسسة الأمانة للمقاولات', r);
  await shot('pq-r4-rcpt-so-picked.png');
  // لقطة والقائمة مفتوحة
  await js(`(async function(){var sel=document.getElementById('rcptso'),d=sel._dd;d.btn.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true}));await new Promise(function(r){setTimeout(r,100)});return true})()`);
  await shot('pq-r4-rcpt-so-open.png');
  await js(`(function(){cm('mRcpt');return true})()`);

  const pass = out.filter(l => l.startsWith('PASS')).length, fail = out.filter(l => l.startsWith('FAIL')).length;
  W('===== ROUND4: ' + pass + ' PASS / ' + fail + ' FAIL =====');
  app.exit(fail ? 1 : 0);
}

app.whenReady().then(() => { isolate(); run(); });
process.on('unhandledRejection', (e) => { W('UNHANDLED: ' + (e && e.message)); app.exit(1); });

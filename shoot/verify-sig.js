// ============================================================
// ProQuote — فحص موضع أمضاء المسؤول وختم الشركة بكل المستندات
// تشغيل: npx electron shoot/verify-sig.js
// 1) قياس فعلي لموضع العنصر في المعاينة لكل مستند ولكل وضع
// 2) طباعة حقيقية (بنفس مسار print:html: ملف مؤقت + انتظار الخطوط → printToPDF) ثم عرض الصفحات
// 3) الإعدادات: معاينة حية + إزاحة Y
// النتيجة: TEMP/pq-verify-sig.txt + لقطات TEMP/pq-sig-*.png
// ============================================================
'use strict';
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');

const T = os.tmpdir();
const RESULT = path.join(T, 'pq-verify-sig.txt');
const RENDERER_URL = 'file:///' + path.join(__dirname, '..', 'src', 'renderer', 'index.html').replace(/\\/g, '/');
const out = [];
function W() { try { fs.writeFileSync(RESULT, out.join('\n'), 'utf8'); } catch (_) {} }
const log = (s) => { out.push(s); W(); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function isolate() {
  const dir = path.join(T, 'pq-verify-sig-data');
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {}
  fs.mkdirSync(dir, { recursive: true });
  app.setPath('userData', dir);
}

const STAMP = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle cx="50" cy="50" r="45" fill="none" stroke="#c0392b" stroke-width="5"/><circle cx="50" cy="50" r="34" fill="none" stroke="#c0392b" stroke-width="1.5"/><text x="50" y="58" font-size="17" font-weight="bold" text-anchor="middle" fill="#c0392b" font-family="Arial">ختم</text></svg>');
const SIG = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 100"><path d="M20 70 C60 10,90 95,130 55 S200 5,230 60 S270 90,285 40" fill="none" stroke="#1d4ed8" stroke-width="5" stroke-linecap="round"/></svg>');

// نفس مسار print:html حرفياً: ملف مؤقت (أصل file:) + انتظار الخطوط — ثم PDF بدل الطابعة
async function toPdf(html) {
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: false } });
  let tmp = null;
  try {
    let h = String(html);
    const base = RENDERER_URL.replace(/[^\/]*$/, '') + 'assets/';
    if (!/<base[\s>]/i.test(h)) h = h.replace(/<head[^>]*>/i, m => m + '<base href="' + base + '">');
    tmp = path.join(app.getPath('userData'), 'pq-verify-print-' + Date.now() + '.html');
    fs.writeFileSync(tmp, h, 'utf8');
    await win.webContents.loadFile(tmp);
    await Promise.race([
      win.webContents.executeJavaScript('document.fonts && document.fonts.ready ? document.fonts.ready.then(() => 1) : 1', true).catch(() => 1),
      sleep(2500)
    ]);
    await sleep(350);
    const st = await win.webContents.executeJavaScript('JSON.stringify({fonts:document.fonts.size,status:document.fonts.status,families:[...document.fonts].map(f=>f.family).filter((v,i,a)=>a.indexOf(v)===i)})', true).catch(() => '?');
    const data = await win.webContents.printToPDF({ printBackground: true, pageSize: 'A4', margins: { top: 0.4, bottom: 0.4, left: 0.4, right: 0.4 } });
    return { data, st };
  } finally { try { if (tmp) fs.unlinkSync(tmp); } catch (_) {} try { win.destroy(); } catch (_) {} }
}
// عرض صفحات PDF بعارض Chromium المدمج (نافذة ظاهرة — الالتقاط خارج الشاشة يعيد صورة فارغة) والتقاطها
async function pdfShots(pdfPath, prefix) {
  const win = new BrowserWindow({ show: true, width: 1000, height: 1180, webPreferences: { sandbox: false, backgroundThrottling: false } });
  const files = []; let prev = '';
  const url = (p) => 'file:///' + pdfPath.replace(/\\/g, '/') + '?p=' + p + '&t=' + Date.now() + '#page=' + p + '&zoom=70';
  try {
    for (let p = 1; p <= 9; p++) {
      await win.webContents.loadURL(url(p));
      let img = null, ok = false;
      for (let t = 0; t < 24; t++) { // انتظر حتى تُرسم الورقة (منطقة بيضاء) أو تنتهي المهلة
        await sleep(500);
        img = await win.webContents.capturePage();
        try { const bm = img.toBitmap(), sz = img.getSize(), i = (Math.floor(sz.height * 0.5) * sz.width + Math.floor(sz.width * 0.65)) * 4; ok = bm[i] > 200 && bm[i + 1] > 200 && bm[i + 2] > 200; } catch (_) {}
        if (ok) break;
      }
      if (!ok) { log('pdf page ' + p + ': not rendered'); break; }
      await sleep(700); img = await win.webContents.capturePage();
      const h = crypto.createHash('md5').update(img.toPNG()).digest('hex');
      if (h === prev) break; // الصفحة ما بعد الأخيرة تُعرض كتكرار للأخيرة
      prev = h;
      const f = path.join(T, prefix + '-p' + p + '.png');
      fs.writeFileSync(f, img.toPNG()); files.push(f);
    }
  } finally { try { win.destroy(); } catch (_) {} }
  return files;
}

async function run() {
  const win = new BrowserWindow({
    width: 1280, height: 1000, show: true,
    webPreferences: { preload: path.join(__dirname, '..', 'src', 'main', 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false, spellcheck: false }
  });
  const wc = win.webContents;
  const js = (c) => wc.executeJavaScript(c, true);
  await wc.loadFile(path.join(__dirname, '..', 'src', 'renderer', 'index.html'));
  await sleep(4500);
  await js(`(function(){try{document.getElementById('loginScreen').style.display='none'}catch(e){}return true})()`);

  // ===== تجهيز الإعدادات والمستندات عبر دوال التطبيق نفسها =====
  const mk = await js(`(async function(){
    var msgs=[];var _t=window.toast;window.toast=function(m,k){msgs.push((k||'')+'|'+m)};
    try{
      var s=ls();s.stamp=${JSON.stringify(STAMP)};s.sig=${JSON.stringify(SIG)};s.companyName='شركة النور للأثاث المكتبي';s.phone='01001234567';s.authSignerName='أحمد محمد';s.authSignerTitle='المدير العام';s.template='classic';sv(K.s,s);
      var ids={};
      newQ();document.getElementById('qcn').value='شركة الرواد للتجارة';
      addItem({productCode:'P-001',description:'خزانة ملفات معدنية 4 أدراج',quantity:2,unitPrice:1500});
      addItem({productCode:'P-002',description:'مكتب تنفيذي 180×90',quantity:1,unitPrice:3200});
      document.getElementById('qTStamp').checked=true;document.getElementById('qTSig').checked=true;saveQ();ids.q=ld(K.q).slice(-1)[0].id;
      openRc();document.getElementById('rccn').value='مؤسسة الأمانة';addRcItem({productCode:'P-003',name:'كرسي مكتب جلد',quantity:4,unitPrice:0});
      document.getElementById('rcTStamp').checked=true;document.getElementById('rcTSig').checked=true;saveRc();ids.rc=ld(K.rc).slice(-1)[0].id;
      openSo();document.getElementById('socn').value='شركة الرواد للتجارة';addSoItem({productCode:'P-001',name:'خزانة ملفات معدنية 4 أدراج',quantity:2});
      document.getElementById('soTStamp').checked=true;document.getElementById('soTSig').checked=true;saveSo();ids.so=ld(K.so).slice(-1)[0].id;
      openAu();document.getElementById('autgt').value='شركة البناء الإنجازية';document.getElementById('aucnt').value='نفوّب السيد/ أحمد محمد بإجراء واستلام الأصناف المبيّنة من مستودعات الشركة.';document.getElementById('auTStamp').checked=true;document.getElementById('auTSig').checked=true;saveAu();
      var au=ld(K.tc).filter(function(x){return x.kind==='auth'});ids.au=au[au.length-1].id;
      openCu();document.getElementById('cutitle').value='خطاب شكر وتقدير';document.getElementById('cutgt').value='شركة الرواد للتجارة';document.getElementById('cucontent').value='نتقدم لكم بخالص الشكر على ثقتكم المتواصلة، سعداء دائماً بخدمتكم.';document.getElementById('cuTStamp').checked=true;document.getElementById('cuTSig').checked=true;saveCu();
      var cu=ld(K.tc).filter(function(x){return x.kind!=='auth'});ids.cu=cu[cu.length-1].id;
      // عرض متعدد الصفحات (90 بنداً) لفحص موضع الطباعة بالصفحة الأخيرة
      newQ();document.getElementById('qcn').value='شركة الرواد للتجارة';for(var i=1;i<=90;i++){addItem({productCode:'P-0'+i,description:'صنف تجريبي رقم '+i+' — وصف تفصيلي للصنف',quantity:1,unitPrice:100})}document.getElementById('qTStamp').checked=true;document.getElementById('qTSig').checked=true;saveQ();ids.qLong=ld(K.q).slice(-1)[0].id;
    }catch(e){return 'THROW:'+e.message+' | '+msgs.slice(0,6).join(' ; ')}
    window.toast=_t;return JSON.stringify(ids)})()`);
  log('fixtures: ' + mk);
  if (!mk.startsWith('{')) { app.exit(1); return; }
  const ids = JSON.parse(mk);

  // ===== 1) قياس الموضع في المعاينة =====
  const kinds = [['q', 'vQ', 'عرض سعر'], ['rc', 'vRc', 'إذن استلام'], ['so', 'vSo', 'أمر توريد'], ['au', 'vAu', 'تفويض'], ['cu', 'vCu', 'عرض مخصص']];
  let allOk = true;
  for (const [key, fn, lbl] of kinds) {
    for (const pos of ['sig', 'br', 'bl']) {
      const r = await js(`(function(){
        var s=ls();s.sigPos='${pos}';s.stampPos='${pos}';sv(K.s,s);
        try{${fn}('${ids[key]}')}catch(e){return 'THROW:'+e.message}
        return new Promise(function(res){setTimeout(function(){
          try{
            var el=document.querySelector('#pvC .pq-sig');var st=document.querySelector('#pvC .pq-stamp');
            var root=document.querySelector('#pvC #qPA > div');
            if(!el||!root){res(JSON.stringify({hasEl:!!el,hasStamp:!!st,hasRoot:!!root}));return}
            var R=root.getBoundingClientRect(),E=el.getBoundingClientRect(),S=st?st.getBoundingClientRect():null;
            var cell=el.parentElement,C=cell.getBoundingClientRect();
            var o={pos:'${pos}',hasEl:true,hasStamp:!!st,rootPos:getComputedStyle(root).position,
              dxRight:Math.round(R.right-E.right),dxLeft:Math.round(E.left-R.left),
              stampDxRight:S?Math.round(R.right-S.right):null,stampDxLeft:S?Math.round(S.left-R.left):null,
              cellRel:(cell.getAttribute('style')||'').indexOf('position:relative')>=0,cellW:Math.round(C.width),
              centerOnCell:Math.round(((E.left+E.right)/2)-((C.left+C.right)/2)),lineGap:Math.round(C.top-E.bottom),cellText:cell.textContent.trim().slice(0,24)};
            res(JSON.stringify(o));
          }catch(e){res('THROW2:'+e.message)}
        },300)})})()`);
      let ok = false, o = null;
      try { o = JSON.parse(r); } catch (_) {}
      if (o && o.hasEl) {
        if (pos === 'sig') ok = o.cellRel && Math.abs(o.centerOnCell) <= 2 && o.lineGap >= -8 && o.lineGap <= 0 && o.cellW < 260;
        else if (pos === 'br') ok = o.dxRight >= 18 && o.dxRight <= 22 && o.dxLeft > 100;
        else if (pos === 'bl') ok = o.dxLeft >= 18 && o.dxLeft <= 22 && o.dxRight > 100;
      }
      if (!ok) allOk = false;
      log((ok ? 'PASS ' : 'FAIL ') + lbl + ' / sig=' + pos + ' — ' + r);
    }
  }

  // لقطات معاينة (بعد التمرير لصف التوقيع): فوق التوقيع ثم أسفل يمين/يسار
  const shotAt = async (id, spos, stpos, file) => {
    await js(`(function(){var s=ls();s.sigPos='${spos}';s.stampPos='${stpos}';sv(K.s,s);vQ('${id}');return true})()`);
    await sleep(600);
    await js(`(function(){var e=document.querySelector('#pvC .pq-sig');if(e)e.scrollIntoView({block:'center'});return true})()`);
    await sleep(450);
    fs.writeFileSync(path.join(T, file), (await wc.capturePage()).toPNG());
  };
  await shotAt(ids.q, 'sig', 'sig', 'pq-sig-shot-sig.png');
  await shotAt(ids.q, 'br', 'bl', 'pq-sig-shot-br.png');

  // ===== 2) إعدادات: معاينة حية + إزاحة Y =====
  await js(`(function(){cm('mP');return true})()`);
  await sleep(400);
  const cfg = await js(`(function(){try{
    go('settings');stab('sync');ldStampSig();
    var box=document.getElementById('sigPvBox');var root=box.firstElementChild;var R=root.getBoundingClientRect();
    var a=box.querySelector('.pq-sig').getBoundingClientRect();
    var inSig=Math.round(R.right-a.right);
    svSig('pos','bl');var b=box.querySelector('.pq-sig').getBoundingClientRect();var leftDx=Math.round(b.left-R.left);
    svSig('pos','br');var c=box.querySelector('.pq-sig').getBoundingClientRect();var rightDx=Math.round(R.right-c.right);
    svSig('pos','sig');var el=box.querySelector('.pq-sig');var e=el.getBoundingClientRect(),cell=el.parentElement.getBoundingClientRect();
    var center=Math.round(((e.left+e.right)/2)-((cell.left+cell.right)/2));
    var hasY=!!document.getElementById('sigOffYCtl')&&!!document.getElementById('stampOffYCtl')&&!!document.getElementById('stampPvBox').querySelector('.pq-stamp');
    svSig('offY',30);var ySaved=ls().sigOffY;svSig('offY',0);
    document.getElementById('sigZone').scrollIntoView({block:'center'});
    return JSON.stringify({inCellDxRight:inSig,leftDx:leftDx,rightDx:rightDx,centerOnCell:center,hasYAndStamp:hasY,ySaved:ySaved});
  }catch(e){return 'THROW:'+e.message}})()`);
  const cfgOk = (() => { try { const c = JSON.parse(cfg); return c.leftDx >= 18 && c.leftDx <= 22 && c.rightDx >= 18 && c.rightDx <= 22 && Math.abs(c.centerOnCell) <= 2 && c.hasYAndStamp && c.ySaved === 30; } catch (_) { return false; } })();
  if (!cfgOk) allOk = false;
  log((cfgOk ? 'PASS ' : 'FAIL ') + 'settings live preview — ' + cfg);
  await sleep(600);
  fs.writeFileSync(path.join(T, 'pq-sig-shot-settings.png'), (await wc.capturePage()).toPNG());

  // ===== 3) طباعة حقيقية: نفس مسار print:html ثم PDF ولقطات =====
  try {
    const cases = [['single-sig', ids.q, 'sig', 'sig'], ['single-br', ids.q, 'br', 'br'], ['long-bl', ids.qLong, 'bl', 'bl']];
    for (const [name, id, spos, stpos] of cases) {
      const html = await js(`(function(){var s=ls();s.sigPos='${spos}';s.stampPos='${stpos}';sv(K.s,s);vQ('${id}');return _prnWrap(document.getElementById('qPA').innerHTML,{})})()`);
      const { data: pdf, st } = await toPdf(html);
      const pf = path.join(T, 'pq-sig-' + name + '.pdf');
      fs.writeFileSync(pf, pdf);
      const shots = await pdfShots(pf, 'pq-sig-print-' + name);
      log('print ' + name + ': fonts=' + st + ' | pdf ' + Math.round(pdf.length / 1024) + 'KB | pages captured=' + shots.length);
    }
  } catch (e) { log('PRINT ERR: ' + e.message); }
  await js(`(function(){cm('mP');return true})()`);

  log(allOk ? '===== SIGNATURE POSITION: ALL PASS =====' : '===== SIGNATURE POSITION: FAILURES =====');
  W();
  app.exit(0);
}

app.whenReady().then(() => { isolate(); run(); });
process.on('unhandledRejection', (e) => { log('UNHANDLED: ' + (e && e.message)); app.exit(1); });

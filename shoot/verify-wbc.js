// ============================================================
// ProQuote — فحص ملصق الباركود: حجم خط الكود + عرض الباركود + بلا تكرار + معاينة = مطبوع
// تشغيل: npx electron shoot/verify-wbc.js [--shot]
// النتيجة: TEMP/pq-verify-wbc.txt (+ لقطة TEMP/pq-wbc-shot.png)
// ============================================================
'use strict';
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');

const RESULT = path.join(os.tmpdir(), 'pq-verify-wbc.txt');
const SHOT = path.join(os.tmpdir(), 'pq-wbc-shot.png');
const out = [];
const W = (s) => { out.push(s); try { fs.writeFileSync(RESULT, out.join('\n'), 'utf8'); } catch (_) {} };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const PXMM = 3.7795;

function isolate() {
  const dir = path.join(os.tmpdir(), 'pq-verify-wbc-data');
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {}
  fs.mkdirSync(dir, { recursive: true });
  app.setPath('userData', dir);
}
const R = (name, ok, extra) => W((ok ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));

async function run() {
  const win = new BrowserWindow({
    width: 1100, height: 900, show: true,
    webPreferences: { preload: path.join(__dirname, '..', 'src', 'main', 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false, spellcheck: false }
  });
  const js = (c) => win.webContents.executeJavaScript(c, true);
  await win.webContents.loadFile(path.join(__dirname, '..', 'src', 'renderer', 'index.html'));
  await sleep(4000);
  await js(`(function(){try{document.getElementById('loginScreen').style.display='none'}catch(e){}
    localStorage.setItem('pq5_wi', JSON.stringify([{id:'t1',code:'WH-0003',name:'صنف تجريبي',unit:'قطعة',minQty:0,at:1}]));return true})()`);
  await js(`(function(){try{whLabel('t1');return 'ok'}catch(e){return 'THROW:'+e.message}})()`);
  await sleep(500);

  // 1) المنزلقات موجودة
  let r = await js(`JSON.stringify({scale:!!document.getElementById('wbcScale'),cfs:!!document.getElementById('wbcCfs'),scaleLbl:!!document.getElementById('wbcScaleLbl'),cfsLbl:!!document.getElementById('wbcCfsLbl')})`);
  let o = JSON.parse(r);
  R('منزلقا «عرض الباركود» و«حجم خط الكود» موجودان بالنافذة', o.scale && o.cfs && o.scaleLbl && o.cfsLbl, r);

  // 2) الكود يظهر مرة واحدة (بلا نص داخل الـSVG)
  const measure = `var pv=document.getElementById('wbcPrev');var svg=pv.querySelector('svg');var codeDivs=0,codeEl=null;pv.querySelectorAll('div').forEach(function(d){if(d.children.length===0&&d.textContent.trim()==='WH-0003'){codeDivs++;codeEl=d}});`;
  r = await js(`(function(){try{${measure}return JSON.stringify({svgText:svg?svg.querySelectorAll('text').length:-1,codeDivs:codeDivs,svgW:svg?parseFloat(svg.getAttribute('width')):0,svgH:svg?parseFloat(svg.getAttribute('height')):0,cfs:getComputedStyle(codeEl).fontSize})}catch(e){return 'THROW:'+e.message}})()`);
  o = JSON.parse(r);
  const W0 = 40, expW = Math.round((W0 - 2) * PXMM);
  R('نص الكود يظهر مرة واحدة أسفل الأعمدة (بلا تكرار داخل الـSVG)', o.svgText === 0 && o.codeDivs === 1, r);
  R('الباركود 100% = عرض الملصق ناقص الحواف (' + expW + 'px)', Math.abs(o.svgW - expW) <= 1, 'svgW=' + o.svgW);

  // 3) منزلق عرض الباركود يغيّر العرض فعلياً وبنفس النسبة
  r = await js(`(function(){try{var e=document.getElementById('wbcScale');e.value='50';wbcPrev();${measure}var w50=parseFloat(svg.getAttribute('width')),h50=parseFloat(svg.getAttribute('height'));var lbl=document.getElementById('wbcScaleLbl').textContent;e.value='130';wbcPrev();${measure}var w130=parseFloat(svg.getAttribute('width'));return JSON.stringify({w50:w50,h50:h50,w130:w130,lbl:lbl})}catch(e){return 'THROW:'+e.message}})()`);
  o = JSON.parse(r);
  R('منزلق عرض الباركود يعمل (50% → نصف العرض، 130% → أعرض) والتسمية تتحدث', Math.abs(o.w50 - Math.round(expW * 0.5)) <= 2 && Math.abs(o.w130 - Math.round(expW * 1.3)) <= 2 && o.lbl === '50%', r);

  // 4) منزلق حجم خط الكود يغيّر حجم النص فعلياً
  r = await js(`(function(){try{var e=document.getElementById('wbcCfs');e.value='5';wbcPrev();${measure}var s5=getComputedStyle(codeEl).fontSize;e.value='16';wbcPrev();${measure}var s16=getComputedStyle(codeEl).fontSize;var lbl=document.getElementById('wbcCfsLbl').textContent;e.value='9';wbcPrev();return JSON.stringify({s5:s5,s16:s16,lbl:lbl})}catch(e){return 'THROW:'+e.message}})()`);
  o = JSON.parse(r);
  R('منزلق حجم خط الكود يعمل (5pt → ' + o.s5 + ' ، 16pt → ' + o.s16 + ')', parseFloat(o.s5) < 8 && parseFloat(o.s16) > 20 && o.lbl === '16', r);

  // 5) المطبوع = المعاينة: أبعاد الـSVG وحجم خط الكود ونص واحد
  r = await js(`(function(){try{
    document.getElementById('wbcScale').value='70';document.getElementById('wbcCfs').value='12';wbcPrev();${measure}
    var pvW=parseFloat(svg.getAttribute('width')),pvH=parseFloat(svg.getAttribute('height'));
    var saved=window.pqPrint;window.__last=null;window.pqPrint=function(x){window.__last=x};
    var okP='';try{whPrintLabels()}catch(e){okP='THROW:'+e.message}window.pqPrint=saved;
    var h=(window.__last&&window.__last.html)||'';
    var m=h.match(/<svg[^>]*\\swidth="(\\d+)"[^>]*\\sheight="(\\d+)"/)||h.match(/<svg[^>]*\\sheight="(\\d+)"[^>]*\\swidth="(\\d+)"/);
    var prW=m?parseFloat(m[1]):0,prH=m?parseFloat(m[2]):0;
    var cd=(h.match(/\\.cd\\{font-size:([\\d.]+)pt/)||[])[1];
    var svgNoText=!/<svg[\\s\\S]*?<text/.test(h);
    var codeCount=(h.match(/>WH-0003</g)||[]).length;
    var ctx=window.__last&&window.__last.ctx;
    return JSON.stringify({err:okP,pvW:pvW,pvH:pvH,prW:prW,prH:prH,cd:cd,svgNoText:svgNoText,codeCount:codeCount,ctx:ctx});
  }catch(e){return 'THROW:'+e.message}})()`);
  o = JSON.parse(r);
  R('المطبوع يطابق المعاينة: نفس أبعاد الباركود (بكسل) وحجم خط الكود ونص كود واحد', o.err === '' && o.prW === o.pvW && o.prH === o.pvH && o.cd === '12' && o.svgNoText && o.codeCount === 1 && o.ctx === 'wbc', r);

  // 6) التفضيلات تُحفظ وتُسترجع
  r = await js(`(function(){try{var p=ls().wbcPrefs||{};var before={cfs:p.cfs,scale:p.scale};document.getElementById('wbcCfs').value='7';document.getElementById('wbcScale').value='90';saved=window.pqPrint;window.pqPrint=function(){};whPrintLabels();window.pqPrint=saved;whLabel('t1');return JSON.stringify({before:before,after:{cfs:document.getElementById('wbcCfs').value,scale:document.getElementById('wbcScale').value}})}catch(e){return 'THROW:'+e.message}})()`);
  o = JSON.parse(r);
  R('إعدادات الحجم تُحفظ وتُسترجع عند إعادة فتح الملصق', o.after && o.after.cfs === '7' && o.after.scale === '90', r);

  // 7) لقطة للنافذة
  await js(`(function(){document.getElementById('wbcCfs').value='11';document.getElementById('wbcScale').value='100';wbcPrev();return true})()`);
  await sleep(400);
  if (process.argv.includes('--shot')) { fs.writeFileSync(SHOT, (await win.webContents.capturePage()).toPNG()); W('shot: ' + SHOT); }

  const pass = out.filter(l => l.startsWith('PASS')).length, fail = out.filter(l => l.startsWith('FAIL')).length;
  W('===== BARCODE LABEL: ' + pass + ' PASS / ' + fail + ' FAIL =====');
  app.exit(fail ? 1 : 0);
}

app.whenReady().then(() => { isolate(); run(); });
process.on('unhandledRejection', (e) => { W('UNHANDLED: ' + (e && e.message)); app.exit(1); });

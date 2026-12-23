// فحص الشروط والأحكام في الطباعة الحقيقية وورق الملصقات: npx electron shoot/verify-terms.js
// 1) العرض الفني وعروض الأسعار بمحتوى يملأ نحو 85% من أول صفحة ثم المعلومات الإضافية/الملاحظات ثم الشروط:
//    في مسار الطباعة (Chromium) ومسار تصدير PDF (html2pdf): الشروط تبدأ في الصفحة نفسها بلا فاصل صفحات،
//    وإن انتقل أحد صفوفها إلى الصفحة التالية فالفراغ لا يزيد على صف واحد، وعدد صفحات PDF الفعلي يطابق المحسوب.
// 2) ملصقات «ملصق ليبل»: ورق A4 متعدد الأوراق وملصق حراري/حر واحد في كل صفحة — عدد صفحات PDF الفعلي = عدد الأوراق.
'use strict';
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');

const RESULT = path.join(os.tmpdir(), 'pq-verify-terms.txt');
const out = [];
function W(s) { try { fs.writeFileSync(RESULT, s, 'utf8'); } catch (_) {} }
const log = (s) => { out.push(s); W(out.join('\n')); console.log(s); };
const R = (name, ok, extra) => log((ok ? '✅ ' : '✗ ') + name + (extra ? ' — ' + extra : ''));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// كل انتظار بمهلة: تعليق الفحص نفسه يُبلَّغ عنه ولا يبقى صامتاً
const T = (p, ms, what) => Promise.race([p, sleep(ms).then(() => { throw new Error('TIMEOUT ' + what); })]);
setTimeout(() => { R('الفحص لم يكتمل في الوقت (عُلِّق)', false, out.length + ' سطراً قبله'); app.exit(2); }, 240000);

const MM = 96 / 25.4;                                   // بكسل لكل مم (96dpi)
const PAGE_W = 210 * MM, PAGE_H = 297 * MM;             // A4
const MARGIN = 0.3937 * 96;                             // هوامش Chromium الافتراضية (1 سم من كل جهة)
const CW = PAGE_W - 2 * MARGIN, CH = PAGE_H - 2 * MARGIN; // مساحة الطباعة في كل صفحة

function isolate() {
  const dir = path.join(os.tmpdir(), 'pq-verify-terms-data');
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {}
  fs.mkdirSync(dir, { recursive: true });
  app.setPath('userData', dir);
}

function pdfPages(buf) {
  const s = Buffer.from(buf).toString('latin1');
  return (s.match(/\/Type\s*\/Page(?![s\w])/g) || []).length;
}

// يُنفَّذ في نافذة الطباعة بوسط print وبعرض الطباعة: مواضع كل عنصر «لا ينقسم» أو بفاصل صفحات، وكتلة الشروط
const MEASURE_JS = `(function(){
  function info(e){var r=e.getBoundingClientRect(),cs=getComputedStyle(e);var bi=cs.breakInside||cs.pageBreakInside||'',bb=cs.breakBefore||cs.pageBreakBefore||'',ba=cs.breakAfter||cs.pageBreakAfter||'';
    return {tag:e.tagName,cls:String(e.className||'').slice(0,40),top:Math.round((r.top+window.scrollY)*10)/10,bottom:Math.round((r.bottom+window.scrollY)*10)/10,h:Math.round(r.height*10)/10,
      avoid:/^(avoid|avoid-page)$/.test(bi),before:['always','page','left','right'].indexOf(bb)>=0,after:['always','page','left','right'].indexOf(ba)>=0,
      text:(e.children.length?'':(e.textContent||'').replace(/\\s+/g,' ').trim().slice(0,40))}}
  var t=document.querySelector('.pq-terms');
  var els=[].slice.call(document.body.querySelectorAll('*')).map(info).filter(function(x){return x.avoid||x.before||x.after});
  var anc=[];for(var e=t;e&&e!==document.body;e=e.parentElement)anc.push(info(e));
  var tb=document.body.querySelector('table');
  var title=t?[].slice.call(t.children).filter(function(x){return x.tagName==='DIV'&&(x.textContent||'').trim()})[0]:null;
  var pre=t?t.previousElementSibling:null;
  return JSON.stringify({docH:document.documentElement.scrollHeight,bodyW:document.body.clientWidth,hasTerms:!!t,terms:t?info(t):null,
    title:title?info(title):null,titleText:title?title.textContent.trim():'',pre:pre?info(pre):null,preText:pre?(pre.textContent||'').trim().slice(0,40):'',
    table:tb?info(tb):null,rows:t?[].slice.call(t.querySelectorAll('table tr')).map(info):[],els:els,anc:anc});
})()`;

// قياس مستند الطباعة: تخطيط الطباعة + PDF فعلي (عدد صفحاته) إن طُلب
async function measure(html, withPdf, pageSize, verbose) {
  const tmp = path.join(app.getPath('userData'), 'pq-vt-' + Date.now() + '-' + Math.round(Math.random() * 1e6) + '.html');
  fs.writeFileSync(tmp, html, 'utf8');
  const w = new BrowserWindow({ show: false, width: Math.round(CW), height: 1500, useContentSize: true, webPreferences: { sandbox: false, backgroundThrottling: false } });
  try {
    await T(w.webContents.loadFile(tmp), 30000, 'print-window load');
    if (verbose) log('STEP نافذة القياس حُمِّلت');
    await Promise.race([
      w.webContents.executeJavaScript('document.fonts && document.fonts.ready ? document.fonts.ready.then(function(){return 1}) : 1', true).catch(() => 1),
      sleep(2500)
    ]);
    w.webContents.debugger.attach('1.3');
    await w.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { media: 'print' });
    await sleep(350);
    // لا شريط تمرير في القياس (كالطباعة): يُخفى بأمر المحاكاة لا بـ CSS (CSS يغيّر تقسيم الصفحات)،
    // ثم يُضبط عرض النافذة حتى يكون عرض الصفحة هو عرض الطباعة
    // عرض القياس = عرض الطباعة تماماً وبلا شريط تمرير (محاكاة أبعاد الجهاز لا تعتمد على حجم النافذة)
    try {
      await w.webContents.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width: Math.round(CW), height: 1500, deviceScaleFactor: 1, mobile: false });
      await w.webContents.debugger.sendCommand('Emulation.setScrollbarsHidden', { hidden: true });
    } catch (_) {}
    await sleep(300);
    const r = JSON.parse(await T(w.webContents.executeJavaScript(MEASURE_JS, true), 15000, 'measure js'));
    if (verbose) log('STEP قيس التخطيط: docH=' + r.docH + ' bodyW=' + r.bodyW);
    if (withPdf) {
      const pdf = await w.webContents.printToPDF(Object.assign({ printBackground: true }, pageSize
        ? { pageSize: pageSize, margins: { top: 0, bottom: 0, left: 0, right: 0 } }
        : { pageSize: 'A4', margins: { top: 0.3937, bottom: 0.3937, left: 0.3937, right: 0.3937 } }));
      r.pdfPages = pdfPages(pdf);
      if (verbose) log('STEP PDF: ' + r.pdfPages + ' صفحة');
    }
    return r;
  } finally {
    try { w.webContents.debugger.detach(); } catch (_) {}
    try { w.destroy(); } catch (_) {}
    try { fs.unlinkSync(tmp); } catch (_) {}
  }
}

// تقسيم الصفحات: عنصر «لا ينقسم» يعترض حدّ صفحة ويسع صفحة ينتقل إلى بداية الصفحة التالية ويترك فراغاً بقدر ما تبقى
function paginate(els, docH) {
  let shift = 0; const moved = [];
  const list = els.filter((e) => e.avoid && e.h > 0 && e.h <= CH).sort((a, b) => a.top - b.top || a.bottom - b.bottom);
  for (const e of list) {
    const top = e.top + shift, bottom = e.bottom + shift;
    const pgTop = Math.floor(top / CH), pgBot = Math.ceil((bottom - 0.5) / CH) - 1;
    if (pgBot > pgTop) { const gap = (pgTop + 1) * CH - top; shift += gap; moved.push({ top: e.top, tag: e.tag, cls: e.cls, gap: Math.round(gap * 10) / 10, h: e.h, text: e.text }); }
  }
  return { shift, pages: Math.max(1, Math.ceil((docH + shift - 0.5) / CH)), moved };
}
const shiftBefore = (moved, y) => moved.filter((m) => m.top < y - 0.5).reduce((a, m) => a + m.gap, 0);

async function run() {
  log('STEP البدء');
  try { require('../src/main/bootstore').registerIpc(); log('STEP bootstore'); } catch (e) { log('bootstore: ' + e.message); }
  try { require('../src/main/docblobs').registerIpc(); log('STEP docblobs'); } catch (e) { log('docblobs: ' + e.message); }
  try { require('../src/main/erp').register(); log('STEP erp'); } catch (e) { log('erp: ' + e.message); }
  const win = new BrowserWindow({ width: 1380, height: 850, show: false, webPreferences: { preload: path.join(__dirname, '..', 'src', 'main', 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false, spellcheck: false } });
  const js = (c) => win.webContents.executeJavaScript(c, true);
  log('STEP تحميل الصفحة');
  await T(win.webContents.loadFile(path.join(__dirname, '..', 'src', 'renderer', 'index.html')), 30000, 'loadFile');
  await sleep(4000);
  await T(js(`(function(){try{document.getElementById('loginScreen').style.display='none'}catch(e){} return true})()`), 15000, 'hide login');
  log('STEP الصفحة جاهزة');

  const TERMS = { enabled: true, items: { t_pay: 'الدفع نقداً أو بالتحويل البنكي خلال 7 أيام من تاريخ اعتماد العرض.', t_del: 'التسليم خلال 15 يوم عمل من تاريخ اعتماد العرض واستلام دفعة مقدمة 50%.', t_war: 'الضمان سنة كاملة على مصنوعاتنا من تاريخ التسليم ولا يشمل سوء الاستخدام.', t_ret: 'لا تُرد البضائع المخصصة أو المصنعة بطلب العميل إلا لعيب صناعة.', t_dim: 'الأبعاد بالسنتيمتر تقريبية وتحتمل فرق التصنيع المعتاد ± 2 مم.', t_col: 'الألوان حسب العينة المعتمدة من العميل ويجوز فرق طفيف بسبب طبيعة الخامات.', t_gen: 'هذا العرض ساري لمدة 30 يوماً من تاريخه ولا يشمل تركيبات أو تعديلات خارج المواصفات.' }, labels: {} };

  // يبني مستنداً بعدد بنود ويفتح معاينته ثم يعيد HTML الطباعة كما يمرره زر الطباعة (prQ ← pqPrint)
  const build = (kind, n) => js(`(function(){try{
    var n=${Math.round(n)},items=[],i;
    for(i=1;i<=n;i++){var nm='بند تجريبي رقم '+i+' — وصف تفصيلي للبند يشمل المواصفات الفنية الأساسية والخامات المستخدمة في التصنيع';
      items.push(${kind === 'tf' ? "{name:nm,quantity:(i%4)+1,productCode:'TN-'+(6000+i)}" : "{productCode:'Q-'+(6000+i),description:nm,quantity:(i%4)+1,unitPrice:100+i,total:((i%4)+1)*(100+i),unit:'قطعة'}"});}
    var terms=JSON.parse(${JSON.stringify(JSON.stringify(TERMS))});
    ${kind === 'tf'
      ? "localStorage.setItem('pq5_tf',JSON.stringify([{id:'vtTf',number:'TF-VT-1',date:'2026-12-15',clientName:'عميل الفحص',currency:'ج.م',extraInfo:'معلومات إضافية: التركيب خلال أسبوعين من الاستلام، ويشمل الفحص والمعايرة وتدريب فريق التشغيل، وتبقى محتويات هذا البند ضمن نطاق العرض الحالي دون أي التزامات إضافية.',items:items,terms:terms}]));"
      : "var tot=items.reduce(function(a,x){return a+x.total},0);localStorage.setItem('pq5_q',JSON.stringify([{id:'vtQ',number:'QT-VT-1',date:'2026-12-15',expiry:'2027-01-14',status:'draft',currency:'ج.م',subject:'عرض سعر للفحص',clientName:'عميل الفحص',notes:'ملاحظات: الأسعار سارية 30 يوماً من تاريخ العرض، ولا تشمل أعمال التركيب إلا بموجب بند مستقل، ويُعد العرض لاغياً إذا تغيرت المواصفات.',items:items,extraCols:[],subtotal:tot,discount:0,tax:0,taxRate:0,shipping:0,total:tot,showCode:true,showTotal:true,terms:terms}]));"}
    var s=ls();s.companyName='شركة الفحص للتوريدات';s.logo='';try{localStorage.setItem('pq5_s',JSON.stringify(s))}catch(e){}
    go('quotes');${kind === 'tf' ? "vTf('vtTf')" : "vQ('vtQ')"};
    var c=document.getElementById('qPA').innerHTML;
    return JSON.stringify({html:_prnWrap(c,{pageWmm:210,pageHmm:297,marginMode:'default'}),len:c.length,terms:c.indexOf('class="pq-terms"')>=0})
  }catch(e){return JSON.stringify({err:e.message})}})()`);

  for (const kind of ['tf', 'q']) {
    const label = kind === 'tf' ? 'العرض الفني' : 'عرض السعر';
    let n = 30, builtN = -1, m = null, built = null, ok = true;
    for (let pass = 0; pass < 4 && ok; pass++) {
      log('STEP بناء ' + kind + ' بـ ' + n + ' بنداً');
    built = JSON.parse(await T(build(kind, n), 30000, 'build ' + kind)); builtN = n;
    log('STEP بُني ' + kind + ' (خطأ: ' + (built.err || 'لا') + ')');
      ok = !built.err && !!built.html; if (!ok) break;
      m = await T(measure(built.html, false, null, true), 60000, 'measure ' + kind);
      ok = m.hasTerms && !!m.pre && !!m.table; if (!ok) break;
      // اختيار عدد بنود يجعل ما قبل الشروط يملأ نحو 86% من أول صفحة (من ارتفاع السطر الثابت في التخطيط)
      const rowH = (m.table.bottom - m.table.top) / n, fixed = m.pre.bottom - n * rowH;
      const want = Math.max(3, Math.floor((0.86 * CH - fixed) / rowH));
      if (Math.abs(want - n) <= 1) break;
      n = want;
    }
    if (!ok || !m || !m.hasTerms) { R(label + ': بناء المستند وقياس تخطيط الطباعة', false, JSON.stringify({ err: built && built.err, hasTerms: m && m.hasTerms })); continue; }
    n = builtN;
    m = await T(measure(built.html, true, null, true), 60000, 'measure+pdf ' + kind);
    const sim = paginate(m.els, m.docH);
    const termsTop = m.terms.top + shiftBefore(sim.moved, m.terms.top), titleTop = m.title.top + shiftBefore(sim.moved, m.title.top);
    const fill = m.pre.bottom / CH;
    const movedInTerms = sim.moved.filter((x) => x.top >= m.terms.top - 0.5 && x.top < m.terms.bottom);
    const gapPage1 = sim.moved.filter((x) => x.top < CH - 0.5).reduce((a, x) => a + x.gap, 0);
    const maxRow = Math.max.apply(null, m.rows.map((r) => r.h).concat([0]));
    const ancBad = m.anc.filter((a) => a.avoid || a.before).map((a) => a.tag + '.' + a.cls);
    const breakBeforeTerms = m.els.some((e) => e.before && e.top >= m.pre.bottom - 1 && e.top <= m.terms.top + 1);
    const info = JSON.stringify({ items: n, fillPct: Math.round(fill * 100), pagePx: Math.round(CH), termsTop: Math.round(termsTop), titlePage: Math.floor(titleTop / CH) + 1, gapPage1: Math.round(gapPage1), maxRow: Math.round(maxRow), movedInTerms: movedInTerms.length, simPages: sim.pages, pdfPages: m.pdfPages, bodyW: m.bodyW, pre: m.preText.slice(0, 24), title: m.titleText });
    log('MEASURE ' + kind + ': ' + info);
    R(label + ': الشروط مبنية في تخطيط الطباعة مباشرة بعد «' + m.preText.slice(0, 16) + '»، ومحتوى ما قبلها يملأ أكثر من 75% من أول صفحة ولا يتسع معها', m.terms.top >= m.pre.bottom - 1 && fill >= 0.75 && m.pre.bottom < CH && m.pre.bottom + m.terms.h > CH, info);
    R(label + ': لا فاصل صفحات قبل الشروط، وكتلة الشروط وجدولها لا تمنع الانقسام (يُمنع فقط داخل الصنف الواحد)', !breakBeforeTerms && ancBad.length === 0 && m.rows.length >= 3 && m.rows.every((r) => r.avoid) && !m.terms.avoid, JSON.stringify({ breakBeforeTerms, ancBad }));
    R(label + ': الشروط تبدأ في الصفحة الأولى نفسها، والفراغ بها لا يزيد على صف واحد (لا فراغ كبير)', titleTop < CH && gapPage1 <= maxRow + 1 && gapPage1 <= 0.15 * CH && movedInTerms.every((x) => x.h <= maxRow + 1), JSON.stringify({ titlePage: Math.floor(titleTop / CH) + 1, gapPage1: Math.round(gapPage1), maxRow: Math.round(maxRow), moved: movedInTerms.map((x) => x.tag + ':' + Math.round(x.gap)) }));
    R(label + ': صفحات PDF الفعلي من محرك الطباعة تطابق التقسيم المحسوب', m.pdfPages === sim.pages && m.pdfPages >= 2, m.pdfPages + ' فعلي / ' + sim.pages + ' محسوب');

    // ---------- مسار تصدير PDF (html2pdf): لا حشوة تُدفع قبل كتلة الشروط، وما يُدفع من صفوفها لا يزيد على صف ----------
    log('STEP html2pdf ' + kind);
    const hp = JSON.parse(await T(js(`(async function(){try{
      ${kind === 'tf' ? "vTf('vtTf')" : "vQ('vtQ')"};
      var el=document.getElementById('qPA');
      var opt={margin:[10,10,10,10],image:{type:'jpeg',quality:.98},html2canvas:{scale:2,useCORS:true},jsPDF:{unit:'mm',format:'a4',orientation:'portrait'},pagebreak:{mode:['css','legacy'],before:'.page-break-before',after:'.page-break-after'}};
      var wk=html2pdf().set(opt).from(el).toContainer();
      var c=await wk.get('container'),t=(await wk.get('pageSize')).inner.px.height;
      function isSpacer(e){return e&&e.tagName==='DIV'&&!e.className&&/^display: ?block; ?height: ?[0-9.]+px;?$/.test(e.getAttribute('style')||'')}
      var terms=c.querySelector('.pq-terms'),pre=terms?terms.previousElementSibling:null;
      var gapBefore=0,x=pre;while(x&&x!==terms){x=x.nextElementSibling;if(isSpacer(x))gapBefore+=parseFloat((x.style.height))}
      var spacers=[].slice.call(terms.querySelectorAll('div')).filter(isSpacer).map(function(e){return parseFloat(e.style.height)});
      var rows=[].slice.call(terms.querySelectorAll('table tr')).map(function(e){return Math.round(e.getBoundingClientRect().height*10)/10});
      var anc=[];for(var e=terms;e&&e!==c;e=e.parentElement){var cs=getComputedStyle(e);if(/^(avoid|avoid-page)$/.test(cs.breakInside||cs.pageBreakInside||'')||['always','page'].indexOf(cs.breakBefore||cs.pageBreakBefore)>=0)anc.push(e.tagName+'.'+String(e.className||'').slice(0,20))}
      var titleTop=terms.firstElementChild?terms.firstElementChild.getBoundingClientRect().top-c.getBoundingClientRect().top:0;
      var uri=await wk.toPdf().outputPdf('datauristring');
      var cv=await wk.get('canvas'),sc=(opt.html2canvas||{}).scale||1;
      return JSON.stringify({t:Math.round(t),gapBefore:Math.round(gapBefore),spacers:spacers,rows:rows,anc:anc,titleTop:Math.round(titleTop),b64:uri.split(',')[1],canvasH:cv?cv.height:0,scale:sc})
    }catch(e){return JSON.stringify({err:e.message})}})()`), 90000, 'html2pdf ' + kind));
    log('STEP html2pdf ' + kind + ' تم');
    if (hp.err) { R(label + ': تصدير PDF (html2pdf)', false, hp.err); continue; }
    const pdfN = pdfPages(Buffer.from(hp.b64, 'base64'));
    const expectN = Math.ceil(hp.canvasH / (hp.t * hp.scale) - 1e-6); // لوحة الرسم (المستند + الهوامش) تُقطَّع صفحة صفحة بارتفاع الصفحة الداخلي
    const maxRowHp = Math.max.apply(null, hp.rows.concat([0]));
    R(label + ': تصدير PDF (html2pdf) — لا حشوة تُدفع قبل كتلة الشروط ولا فاصل بها، وصفوف الشروط وحدها قد تنتقل بفراغ لا يزيد على صف', hp.gapBefore <= 1 && hp.anc.length === 0 && hp.titleTop < hp.t && hp.spacers.every((s) => s <= maxRowHp + 1), JSON.stringify({ gapBefore: hp.gapBefore, spacers: hp.spacers.map((x) => Math.round(x)), maxRow: Math.round(maxRowHp), titleTop: hp.titleTop, t: hp.t, anc: hp.anc }));
    R(label + ': صفحات PDF الفعلي من مسار التصدير تطابق المحسوب', pdfN === expectN && pdfN >= 2, pdfN + ' فعلي / ' + expectN + ' محسوب');
    await js(`(function(){try{cm('mP')}catch(e){}return true})()`);
  }

  // ---------- ملصقات «ملصق ليبل»: عدد صفحات PDF الفعلي = عدد الأوراق ----------
  const N_ITEMS = 40;
  log('STEP الملصقات');
  const lbl = JSON.parse(await T(js(`(async function(){try{
    var items=[],i;for(i=1;i<=${N_ITEMS};i++)items.push({productCode:'P-'+(7000+i),description:'صنف ملصق رقم '+i+' — وصف تفصيلي للصنف',quantity:(i%3)+1,unitPrice:100+i,total:((i%3)+1)*(100+i),unit:'قطعة'});
    localStorage.setItem('pq5_q',JSON.stringify([{id:'vtL',number:'QT-VT-L',date:'2026-12-15',expiry:'2027-01-14',status:'draft',currency:'ج.م',subject:'عرض الملصقات',clientName:'عميل الملصقات',items:items,extraCols:[],subtotal:0,discount:0,tax:0,taxRate:0,shipping:0,total:0,showCode:true,showTotal:true}]));
    go('quotes');vQ('vtL');qlpOpen();
    document.getElementById('qlpCopies').value='2';var a4=_qlpBuild();
    var hA4=_prnWrap(_qlpPrintHtml(a4),{extraCss:'body{padding:0}'});
    document.getElementById('qlpCopies').value='1';document.getElementById('qlpSize').value='roll80';qlpOnSize();var r80=_qlpBuild();
    var h80=_prnWrap(_qlpPrintHtml(r80),{extraCss:'body{padding:0}'});
    document.getElementById('qlpSize').value='custom';document.getElementById('qlpW').value='50';document.getElementById('qlpH').value='30';qlpOnSize();var cu=_qlpBuild();
    var hCu=_prnWrap(_qlpPrintHtml(cu),{extraCss:'body{padding:0}'});
    try{cm('mQlp');cm('mP')}catch(e){}
    return JSON.stringify({a4:{n:a4.n,pages:a4.pages,per:a4.per,rows:a4.rows,W:a4.W,H:a4.H,labels:(a4.body.match(/class="qlp-lb"/g)||[]).length,sheets:(a4.body.match(/class="qlp-pg"/g)||[]).length,html:hA4},
      r80:{n:r80.n,pages:r80.pages,W:r80.W,H:r80.H,html:h80},cu:{n:cu.n,pages:cu.pages,W:cu.W,H:cu.H,html:hCu}})
  }catch(e){return JSON.stringify({err:e.message})}})()`), 30000, 'labels build'));
  if (lbl.err) { R('ملصق ليبل: بناء أوراق الملصقات', false, lbl.err); }
  else {
    const pa = await T(measure(lbl.a4.html, true, { width: 210 * 1000, height: 297 * 1000 }), 60000, 'labels a4');
    R('ملصق ليبل — ورق A4: ' + lbl.a4.n + ' ملصقاً في ' + lbl.a4.pages + ' أوراق (' + lbl.a4.per + ' ملصقاً للورقة) وPDF الطباعة بعدد الأوراق نفسه', lbl.a4.n === N_ITEMS * 2 && lbl.a4.pages === Math.ceil(lbl.a4.n / lbl.a4.per) && lbl.a4.sheets === lbl.a4.pages && lbl.a4.labels === lbl.a4.n && pa.pdfPages === lbl.a4.pages, JSON.stringify({ n: lbl.a4.n, per: lbl.a4.per, rows: lbl.a4.rows, sheets: lbl.a4.pages, pdfPages: pa.pdfPages, docH: pa.docH }));
    const p80 = await T(measure(lbl.r80.html, true, { width: lbl.r80.W * 1000, height: lbl.r80.H * 1000 }), 60000, 'labels 80');
    R('ملصق ليبل — حراري 80 مم: ملصق واحد في كل صفحة (' + lbl.r80.n + ' صفحات) وPDF الطباعة كذلك', lbl.r80.W === 80 && lbl.r80.pages === lbl.r80.n && p80.pdfPages === lbl.r80.n, JSON.stringify({ n: lbl.r80.n, W: lbl.r80.W, H: lbl.r80.H, pdfPages: p80.pdfPages }));
    const pc = await T(measure(lbl.cu.html, true, { width: lbl.cu.W * 1000, height: lbl.cu.H * 1000 }), 60000, 'labels custom');
    R('ملصق ليبل — مقاس حر 50×30 مم: ملصق واحد في كل صفحة وPDF الطباعة كذلك', lbl.cu.W === 50 && lbl.cu.H === 30 && lbl.cu.pages === lbl.cu.n && pc.pdfPages === lbl.cu.n, JSON.stringify({ n: lbl.cu.n, pdfPages: pc.pdfPages }));
  }

  const passed = out.filter((l) => l.startsWith('✅')).length;
  log('===== VERIFY TERMS + LABELS: ' + passed + ' PASS / ' + (out.filter((l) => l.startsWith('✗')).length) + ' FAIL =====');
  try { win.destroy(); } catch (_) {}
  app.exit(0);
}

// يُقلع بلا شرط: تحت Electron لا يساوي require.main الوحدة (يُحمَّل السكربت عبر غلاف ESM)
isolate();
app.whenReady().then(run).catch((e) => { R('الفحص نفسه رمى خطأ', false, String(e && e.stack || e).slice(0, 600)); app.exit(1); });
process.on('unhandledRejection', (e) => { R('وعد بلا معالج', false, String(e && e.stack || e).slice(0, 400)); app.exit(1); });

// فحص شامل لأدوات التوليد من المعاينة وأدوات المشاركة وسلامة الواجهة بعدها: npx electron shoot/verify-gen.js
// 1) أداة «ملصق ليبل»: معاينتها معزولة فلا تغيّر شيئاً في صفحة البرنامج (لون النصوص، صفحة واحدة ظاهرة، لا عناصر دخيلة)،
//    ونصوص نافذتها بلون الثيم لا أسود، وكل الأقسام تُفتح بعدها واحداً واحداً
// 2) التوليد من معاينة عرض السعر: عرض فني / إذن استلام / تفويض / عينات / أمر توريد — البيانات المحفوظة صحيحة،
//    والمعاينة تعرض المستند الجديد، والواجهة سليمة، والتوليد الثاني يسأل تأكيداً، والقسم الهدف يعرض المستند
// 3) التوليد من نموذج عرض السعر، وأمر تشغيل من معاينة أمر التوريد
// 4) المشاركة على كل مستند: واتساب وتيلجريم (نص صحيح + PDF حقيقي يُنشأ)، البريد (mailto صحيح)، PDF، الطباعة، QR
// 5) في النهاية: كل الأقسام تُفتح، وأنماط الصفحة كما كانت، ولا أخطاء غير معالجة
'use strict';
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');

const RESULT = path.join(os.tmpdir(), 'pq-verify-gen.txt');
const out = [];
function W(s) { try { fs.writeFileSync(RESULT, s, 'utf8'); } catch (_) {} }
const log = (s) => { out.push(s); W(out.join('\n')); console.log(s); };
const R = (name, ok, extra) => log((ok ? '✅ ' : '✗ ') + name + (extra ? ' — ' + extra : ''));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const T = (p, ms, what) => Promise.race([p, sleep(ms).then(() => { throw new Error('TIMEOUT ' + what); })]);
setTimeout(() => { R('الفحص لم يكتمل في الوقت (عُلِّق)', false, out.length + ' سطراً قبله'); app.exit(2); }, 280000);

function isolate() {
  const dir = path.join(os.tmpdir(), 'pq-verify-gen-data');
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {}
  fs.mkdirSync(dir, { recursive: true });
  app.setPath('userData', dir);
}

// ---------- أجزاء تُنفَّذ داخل الصفحة ----------
// سلامة الواجهة: صفحة قسم واحدة ظاهرة، ولا عنصر pg خارج الصفحات، ولا تنسيقات ملصق في ضوء الصفحة، وأنماط الجسم كما كانت
const HEALTH = `(function(){
  var pages=[].slice.call(document.querySelectorAll('.pg'));
  var on=pages.filter(function(p){return p.classList.contains('on')}).map(function(p){return p.id});
  var vis=pages.filter(function(p){return getComputedStyle(p).display!=='none'}).map(function(p){return p.id});
  var stray=pages.filter(function(p){return (p.id||'').indexOf('p-')!==0}).length;
  var styles=[].slice.call(document.querySelectorAll('style')).filter(function(s){return (s.textContent||'').indexOf('qlp-')>=0}).length;
  var bs=getComputedStyle(document.body), sb=document.querySelector('.sb-it'), ss=sb?getComputedStyle(sb):null;
  return JSON.stringify({on:on,vis:vis,modals:[].slice.call(document.querySelectorAll('.mo.show')).map(function(m){return m.id}),stray:stray,labelStyles:styles,color:bs.color,font:bs.fontFamily,margin:bs.margin,padding:bs.padding,sbMargin:ss?ss.margin:'',sbPad:ss?ss.padding:'',h:document.documentElement.scrollHeight,pages:pages.length});
})()`;
const NAV = `(function(){
  var secs=[];[].slice.call(document.querySelectorAll('.sb-it')).forEach(function(i){var oc=i.getAttribute('onclick')||'',k=null;['dash','quotes','tech','receipt','custom','full','clients','products','warehouse','tenders','shipping','auth','io','erp','mfg','notes','emp','rcpt','documents','samples','purchase','supply','returns','payments','receivables','sorecv','ei','company','adm','settings'].forEach(function(s){if(oc.indexOf("go('"+s+"')")>=0)k=s});
    if(k&&k!=='sub'&&secs.indexOf(k)<0&&i.style.display!=='none'&&!i.classList.contains('sec-locked'))secs.push(k)});
  var bad=[],okN=0;
  var step=function(){ if(!secs.length) return JSON.stringify({bad:bad,okN:okN}); var s=secs.shift(); okN++;
    try{go(s)}catch(e){bad.push({s:s,err:e.message});return step()}
    return new Promise(function(r){setTimeout(function(){var on=[].slice.call(document.querySelectorAll('.pg.on')).map(function(p){return p.id}),vis=[].slice.call(document.querySelectorAll('.pg')).filter(function(p){return getComputedStyle(p).display!=='none'}).map(function(p){return p.id});
      if(!(on.length===1&&vis.length===1&&on[0]==='p-'+s&&vis[0]==='p-'+s))bad.push({s:s,on:on,vis:vis}); r(step())},s==='erp'?1500:350)}) };
  return step();
})()`;
const TITLES = { tech: 'إنشاء عرض فني', receipt: 'إنشاء إذن استلام', auth: 'إنشاء تفويض', samples: 'إنشاء عينات', supply: 'إنشاء أمر توريد' };
// اسم نوع المستند في المعاينة (_pvCurDoc.kind) قد يخلف اسم الزر
const PVKIND = { tech: 'tech', receipt: 'receiptlist', auth: 'tc', samples: 'samples', supply: 'supply' };

async function run() {
  try { require('../src/main/bootstore').registerIpc(); } catch (_) {}
  try { require('../src/main/docblobs').registerIpc(); } catch (_) {}
  try { require('../src/main/erp').register(); } catch (_) {}
  const win = new BrowserWindow({ width: 1380, height: 850, show: false, webPreferences: { preload: path.join(__dirname, '..', 'src', 'main', 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false, spellcheck: false } });
  const wc = win.webContents;
  const js = (c) => wc.executeJavaScript(c, true);
  const errs = [], navs = [];
  wc.on('console-message', (_e, level, message) => { try { if (level >= 3 && !/Security Warning|No handler registered/.test(message)) errs.push(String(message).slice(0, 240)); } catch (_) {} });
  // البريد: مسار mailto يُلتقط هنا ولا يُترك يفتح برنامج البريد على هذا الجهاز
  wc.on('will-navigate', (e, url) => { navs.push(String(url)); e.preventDefault(); });
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  await wc.loadFile(path.join(__dirname, '..', 'src', 'renderer', 'index.html'));
  await sleep(4000);
  await js(`(function(){try{document.getElementById('loginScreen').style.display='none'}catch(e){} return true})()`);

  // بذور: عميل ومنتجات وعرض سعر بثلاثة بنود وشروط
  const seed = JSON.parse(await js(`(function(){try{
    var s=ls();s.companyName='شركة الفحص للتوريدات';s.logo='';try{localStorage.setItem('pq5_s',JSON.stringify(s))}catch(e){}
    localStorage.setItem('pq5_c',JSON.stringify([{id:'gc1',name:'عميل الفحص',phone:'01001234567',email:'client@test.example',at:1}]));
    var q={id:'gq1',number:'QT-G1',date:'2026-12-15',expiry:'2027-01-14',status:'draft',currency:'ج.م',subject:'توريد معدات',clientId:'gc1',clientName:'عميل الفحص',clientPhone:'01001234567',clientEmail:'client@test.example',
      items:[{productCode:'P-7001',description:'بند أول للمعدات',quantity:2,unitPrice:100,total:200,unit:'قطعة'},{productCode:'P-7002',description:'بند ثانٍ للقطع',quantity:3,unitPrice:50,total:150,unit:'قطعة'},{productCode:'',description:'بند ثالث بلا كود',quantity:1,unitPrice:30,total:30,unit:'قطعة'}],
      extraCols:[],subtotal:380,discount:0,tax:0,taxRate:0,shipping:0,total:380,showCode:true,showTotal:true,
      terms:{enabled:true,items:{t_pay:'الدفع نقداً خلال 7 أيام.',t_del:'التسليم خلال 15 يوم عمل.',t_war:'الضمان سنة كاملة.'},labels:{}}};
    localStorage.setItem('pq5_q',JSON.stringify([q]));
    return JSON.stringify({ok:true})}catch(e){return JSON.stringify({err:e.message})}})()`));
  if (seed.err) { R('بذور الفحص', false, seed.err); app.exit(1); return; }

  // ---------- 0) خط الأساس ----------
  const base = JSON.parse(await js(HEALTH));
  log('BASE: ' + JSON.stringify({ pages: base.pages, on: base.on, color: base.color, font: base.font, margin: base.margin, pagesVisible: base.vis }));
  const sameBase = (h) => h.color === base.color && h.font === base.font && h.margin === base.margin && h.padding === base.padding && h.sbMargin === base.sbMargin && h.sbPad === base.sbPad && h.pages === base.pages && h.stray === 0 && h.labelStyles === 0;
  const onlyPage = (h, id) => h.on.length === 1 && h.vis.length === 1 && h.on[0] === id && h.vis[0] === id;

  // ---------- 1) أداة «ملصق ليبل»: عزل المعاينة ----------
  const lbl = JSON.parse(await T(js(`(async function(){try{
    var wait=function(ms){return new Promise(function(r){setTimeout(r,ms)})};
    go('quotes');vQ('gq1');await wait(400);
    var btn=document.getElementById('pvLblBtn');var btnShown=!!btn&&btn.style.display!=='none';
    qlpOpen();await wait(500);
    var box=document.getElementById('qlpPrev'),root=box.shadowRoot;
    var sheets=root?root.querySelectorAll('.qlp-pg').length:0, firstDisp=root&&root.querySelector('.qlp-pg')?getComputedStyle(root.querySelector('.qlp-pg')).display:'';
    var lightKids=box.children.length;
    // تغييرات في المعاينة الحية: المقاس والنسخ والعناصر
    document.getElementById('qlpSize').value='roll80';qlpOnSize();qlpPrev();await wait(150);
    var rollN=root.querySelectorAll('.qlp-pg').length, rollD=getComputedStyle(root.querySelector('.qlp-pg')).display;
    document.getElementById('qlpSize').value='a4';qlpOnSize();document.getElementById('qlpCopies').value='3';qlpPrev();await wait(150);
    var a4N=root.querySelectorAll('.qlp-pg').length, a4D=getComputedStyle(root.querySelector('.qlp-pg')).display, lbls=root.querySelectorAll('.qlp-lb').length;
    // لون نصوص النافذة: بلون الثيم (var(--t2)) لا أسود
    var lab=document.getElementById('qlpLogo').parentNode, probe=document.createElement('span');probe.style.color='var(--t2)';document.body.appendChild(probe);
    var want=getComputedStyle(probe).color;probe.remove();
    var got=getComputedStyle(lab).color, itemLab=document.querySelector('#qlpItems label'), itemGot=itemLab?getComputedStyle(itemLab).color:'';
    return JSON.stringify({btnShown:btnShown,open:document.getElementById('mQlp').classList.contains('show'),sheets:sheets,firstDisp:firstDisp,lightKids:lightKids,rollN:rollN,rollD:rollD,a4N:a4N,a4D:a4D,lbls:lbls,want:want,got:got,itemGot:itemGot,h:JSON.parse(${HEALTH})})
  }catch(e){return JSON.stringify({err:e.message})}})()`), 30000, 'label tool'));
  if (lbl.err) { R('أداة ملصق ليبل: العزل', false, lbl.err); }
  else {
    R('«ملصق ليبل» في معاينة عرض السعر، ومعاينته الحية تُرسم في شجرة معزولة (A4 أوراق ملصقات، حراري ملصق لكل صفحة، النسخ تضاعف الملصقات)', lbl.btnShown && lbl.open && lbl.sheets === 1 && lbl.a4N === 1 && lbl.lbls === 9 && lbl.rollN === 3 && lbl.a4D === 'grid' && lbl.rollD === 'grid' && lbl.lightKids === 0, JSON.stringify({ btnShown: lbl.btnShown, sheets: lbl.sheets, lbls: lbl.lbls, rollN: lbl.rollN, a4D: lbl.a4D, lightKids: lbl.lightKids }));
    R('بعد فتح الأداة وتغيير معاييرها: صفحة واحدة ظاهرة (عروض الأسعار) ولا عنصر pg دخيل ولا تنسيقات ملصق في الصفحة، وأنماط الجسم كما كانت', sameBase(lbl.h) && onlyPage(lbl.h, 'p-quotes'), JSON.stringify({ on: lbl.h.on, vis: lbl.h.vis, color: lbl.h.color, stray: lbl.h.stray, labelStyles: lbl.h.labelStyles }));
    R('نصوص نافذة الأداة (شيكبوكسات «ما يظهر على الملصق» وقائمة البنود) بلون الثيم لا أسود', lbl.got === lbl.want && lbl.got !== 'rgb(0, 0, 0)' && lbl.itemGot === lbl.want && lbl.itemGot !== 'rgb(0, 0, 0)', JSON.stringify({ want: lbl.want, got: lbl.got, itemGot: lbl.itemGot }));
  }
  await js(`(function(){try{cm('mQlp');cm('mP')}catch(e){}return true})()`);
  await sleep(300);
  let nav = JSON.parse(await T(js(NAV), 60000, 'nav after label'));
  const h1 = JSON.parse(await js(HEALTH));
  R('بعد إغلاق الأداة: كل الأقسام (' + nav.okN + ') تُفتح واحداً واحداً بلا تداخل، وأنماط الصفحة كما كانت', nav.bad.length === 0 && sameBase(h1) && h1.on.length === 1, JSON.stringify({ opened: nav.okN, bad: nav.bad.slice(0, 3), color: h1.color }));
  await js(`go('quotes');true`);

  // ---------- 2) التوليد من معاينة عرض السعر لكل نوع + المشاركة ----------
  const KINDS = [['tech', 'K.tf'], ['receipt', 'K.rc'], ['auth', 'K.tc'], ['samples', 'K.sa'], ['supply', 'K.so']];
  for (const [kind, keyExpr] of KINDS) {
    const before = await js(`(ld(${keyExpr})||[]).length`);
    const gen = JSON.parse(await T(js(`(function(){try{
      go('quotes');vQ('gq1');
      var q=ld(K.q).find(function(x){return x.id==='gq1'});
      var btn=[].slice.call(document.querySelectorAll('#mP button')).find(function(b){return (b.getAttribute('title')||'')===${JSON.stringify(TITLES[kind])}});
      var hasBtn=!!btn;if(btn)btn.click();
      return new Promise(function(res){setTimeout(function(){try{
        var arr=ld(${keyExpr})||[],d=arr[arr.length-1],info=_getPvDocInfo()||{},html=document.getElementById('pvC').innerHTML;
        var h=JSON.parse(${HEALTH});
        res(JSON.stringify({hasBtn:hasBtn,added:arr.length-${before},d:d?{number:d.number,client:d.clientName!=null?d.clientName:d.targetName,n:(d.items||[]).length,names:(d.items||[]).map(function(x){return x.name}),codes:(d.items||[]).map(function(x){return x.productCode}),src:d.sourceQuoteId,kind:d.kind,total:d.totalAmount!=null?d.totalAmount:(d.total!=null?d.total:d.subtotal),termsN:d.terms?Object.keys(d.terms.items||{}).length:0}:null,
          mP:document.getElementById('mP').classList.contains('show'),curKind:(_pvCurDoc||{}).kind,info:info,htmlHas:(html.indexOf(q.clientName)>=0&&(${JSON.stringify(kind)}==='auth'||html.indexOf('بند أول للمعدات')>=0)),lblBtn:(document.getElementById('pvLblBtn')||{}).style.display,lblKind:${JSON.stringify(kind)}!=='auth',h:h}))
      }catch(e){res(JSON.stringify({err:e.message}))}},800)})
    }catch(e){return JSON.stringify({err:e.message})}})()`), 30000, 'gen ' + kind));
    if (gen.err) { R(kind + ': التوليد من المعاينة', false, gen.err); continue; }
    const d = gen.d || {};
    const priced = kind !== 'tech' && kind !== 'auth';
    const withTerms = kind === 'tech' || kind === 'samples' || kind === 'receipt' || kind === 'auth';
    const common = gen.hasBtn && gen.added === 1 && !!d.number && d.number === 'QT-G1' && d.client === 'عميل الفحص' && d.src === 'gq1';
    const docOk = common && (kind === 'auth'
      ? d.kind === 'auth' && d.termsN === 3
      : d.n === 3 && d.names[0] === 'بند أول للمعدات' && d.names[2] === 'بند ثالث بلا كود' && d.codes[0] === 'P-7001' && (!priced || Math.abs((Number(d.total) || 0) - 380) < 0.01) && (withTerms ? d.termsN === 3 : true));
    R(kind + ': التوليد من معاينة عرض السعر يحفظ مستنداً بعميله ورقم العرض ومصدره' + (kind === 'auth' ? ' وشروطه' : ' وبنوده وأكواده') + (priced ? ' وإجماليه' : '') + (kind === 'auth' ? '' : withTerms ? ' وشروطه' : ''), docOk, JSON.stringify({ hasBtn: gen.hasBtn, added: gen.added, d: d }));
    R(kind + ': المعاينة تعرض المستند الجديد (نوعه ' + kind + ') وزر الملصق ' + (kind === 'auth' ? 'مخفي' : 'ظاهر') + '، وصفحة واحدة ظاهرة وأنماط الصفحة كما كانت', gen.mP && gen.curKind === PVKIND[kind] && gen.htmlHas && (kind === 'auth' ? gen.lblBtn === 'none' : gen.lblBtn !== 'none') && sameBase(gen.h) && onlyPage(gen.h, 'p-quotes'), JSON.stringify({ mP: gen.mP, curKind: gen.curKind, htmlHas: gen.htmlHas, lblBtn: gen.lblBtn, on: gen.h && gen.h.on, vis: gen.h && gen.h.vis, color: gen.h && gen.h.color, pages: gen.h && gen.h.pages, basePages: base.pages, stray: gen.h && gen.h.stray, labelStyles: gen.h && gen.h.labelStyles, font: gen.h && gen.h.font, margin: gen.h && gen.h.margin, sbMargin: gen.h && gen.h.sbMargin }));

    // المشاركة على المستند الجديد: PDF حقيقي إلى ذاكرة، واتساب وتيلجرام (نص + رابط)، البريد (mailto)، الطباعة، QR
    navs.length = 0;
    const sh = JSON.parse(await T(js(`(async function(){try{
      var cap={opens:[]},_open=window.open,_pp=window.pqPrint,_h2p=window.html2pdf,_dl=window.dlPDF;
      window.open=function(u){cap.opens.push(String(u));return null};
      window.pqPrint=function(o){cap.print={ctx:o.ctx,W:o.pageWmm,H:o.pageHmm,m:o.marginMode,has:((o.html||o.body||'').indexOf('بند أول للمعدات')>=0)||((o.html||o.body||'').indexOf('عميل الفحص')>=0)};return Promise.resolve()};
      window.html2pdf=function(){var o={},api={set:function(x){o=x;return api},from:function(el){api.el=el;return api},save:function(){return _h2p().set(o).from(api.el).toPdf().outputPdf('datauristring').then(function(u){var b=atob(u.split(',')[1]);cap.pdf={bytes:b.length,pages:b.split('/Type /Page').length-1-(b.split('/Type /Pages').length-1)};cap.done=true;return api},function(e){cap.pdfErr=String(e&&e.message);cap.done=true;throw e})}};return api};
      // وعد dlPDF من نوع مكتبة html2pdf لا يُنتظر مباشرة: يُنتظر اكتمال التحويل بعلم
      dlPDF();
      window.dlPDF=function(){cap.dl=(cap.dl||0)+1;return Promise.resolve()};
      shareWA();shareTG();
      window.dlPDF=_dl;
      shareEM();
      prQ();
      pvToggleQr();cap.qrOff=document.getElementById('qPA').classList.contains('no-qr');pvToggleQr();cap.qrOn=!document.getElementById('qPA').classList.contains('no-qr');
      cap.info=_getPvDocInfo()||{};
      // روابط واتساب وتيلجرام تُفتح بعد اكتمال وعد dlPDF: تُستعاد الأدوات الأصلية بعد مهلة قصيرة
      window.pqPrint=_pp;window.html2pdf=_h2p;window.dlPDF=_dl;
      await new Promise(function(r){setTimeout(r,250)});
      window.open=_open;
      var chk=function(){return cap.done?JSON.stringify(cap):new Promise(function(r){setTimeout(function(){r(chk())},150)})};
      return chk();
    }catch(e){return JSON.stringify({err:e.message})}})()`), 60000, 'share ' + kind));
    if (sh.err) { R(kind + ': أدوات المشاركة', false, sh.err); }
    else {
      const dec = (u, k) => { try { return decodeURIComponent((String(u).split(k + '=')[1] || '').split('&')[0]); } catch (_) { return ''; } };
      const wa = sh.opens.find((u) => u.indexOf('https://wa.me/') === 0) || '', tg = sh.opens.find((u) => u.indexOf('https://t.me/share/url') === 0) || '';
      const waText = dec(wa, 'text'), tgText = dec(tg, 'text');
      const I = sh.info, amt = I.total != null && I.total > 0;
      const textOk = (txt) => txt.indexOf(I.label) >= 0 && String(txt).indexOf(I.number) >= 0 && txt.indexOf('عميل الفحص') >= 0 && (!amt || txt.indexOf(String(I.total).replace(/\\.0+$/, '')) >= 0);
      const mail = navs.find((u) => u.indexOf('mailto:') === 0) || '';
      const mailOk = /subject=/.test(mail) && decodeURIComponent(mail).indexOf(I.label) >= 0 && decodeURIComponent(mail).indexOf(I.number) >= 0;
      R(kind + ': المشاركة — واتساب وتيلجرام يفتحان برسالة صحيحة (المستند ورقمه والعميل' + (amt ? ' والمبلغ' : '') + ') بعد إنشاء PDF', !!wa && !!tg && textOk(waText) && textOk(tgText) && sh.dl === 2 && /^https:\/\/wa\.me\/\d*\?text=/.test(wa), JSON.stringify({ wa: waText.slice(0, 80), tg: tgText.slice(0, 60), dlCalls: sh.dl }));
      R(kind + ': البريد يفتح برسالة بموضوع المستند ورقمه', mailOk, decodeURIComponent(mail).slice(0, 110));
      R(kind + ': PDF حقيقي يُنشأ من المعاينة، والطباعة تمر بمقاس A4 ومحتوى المستند، وQR يُخفى ويظهر', !!sh.pdf && sh.pdf.pages >= 1 && sh.pdf.bytes > 5000 && !!sh.print && sh.print.ctx === 'a4' && sh.print.W === 210 && sh.print.H === 297 && sh.print.m === 'default' && sh.print.has && sh.qrOff === true && sh.qrOn === true, JSON.stringify({ pdf: sh.pdf, print: sh.print, qr: [sh.qrOff, sh.qrOn] }));
    }
    // التوليد الثاني من العرض نفسه: سؤال تأكيد ثم إنشاء
    const again = JSON.parse(await T(js(`(function(){try{
      vQ('gq1');
      var btn=[].slice.call(document.querySelectorAll('#mP button')).find(function(b){return (b.getAttribute('title')||'')==${JSON.stringify(TITLES[kind])}});btn.click();
      return new Promise(function(res){setTimeout(function(){try{
        var ask=document.getElementById('mDerive').classList.contains('show'),n0=(ld(${keyExpr})||[]).length;
        document.getElementById('deriveYes').click();
        setTimeout(function(){try{res(JSON.stringify({ask:ask,added:(ld(${keyExpr})||[]).length-n0,closed:!document.getElementById('mDerive').classList.contains('show'),mP:document.getElementById('mP').classList.contains('show')}))}catch(e){res(JSON.stringify({err:e.message}))}},800)
      }catch(e){res(JSON.stringify({err:e.message}))}},500)})
    }catch(e){return JSON.stringify({err:e.message})}})()`), 30000, 'derive ' + kind));
    R(kind + ': التوليد مرة أخرى من العرض نفسه يسأل تأكيداً ثم ينشئ ويغلق السؤال', !again.err && again.ask === true && again.added === 1 && again.closed === true && again.mP === true, JSON.stringify(again));
    await js(`(function(){try{cm('mP')}catch(e){}return true})()`);
  }

  // ---------- 3) القسم الهدف يعرض المستندات المولَّدة + التوليد من نموذج عرض السعر + أمر تشغيل من أمر التوريد ----------
  const lists = JSON.parse(await js(`(function(){try{
    var r={};go('supply');r.supply=document.getElementById('p-supply').textContent.indexOf('عميل الفحص')>=0;go('samples');r.samples=document.getElementById('p-samples').textContent.indexOf('عميل الفحص')>=0;go('receipt');r.receipt=document.getElementById('p-receipt').textContent.indexOf('عميل الفحص')>=0;go('tech');r.tech=document.getElementById('p-tech').textContent.indexOf('عميل الفحص')>=0;go('custom');r.auth=document.getElementById('p-custom').textContent.indexOf('عميل الفحص')>=0;
    return JSON.stringify(r)}catch(e){return JSON.stringify({err:e.message})}})()`));
  R('أقسام المستندات (أمر التوريد، العينات، إذن الاستلام، العرض الفني، المستندات المخصصة/التفويض) تعرض المستندات المولَّدة', !lists.err && Object.values(lists).every(Boolean), JSON.stringify(lists));

  for (const [fn, keyExpr, kind] of [['genTechFromQ', 'K.tf', 'tech'], ['genReceiptFromQ', 'K.rc', 'receipt'], ['genAuthFromQ', 'K.tc', 'auth'], ['genSamplesFromQ', 'K.sa', 'samples'], ['genSupplyFromQ', 'K.so', 'supply']]) {
    const ff = JSON.parse(await T(js(`(function(){try{
      go('quotes');var n0=(ld(${keyExpr})||[]).length;edQ('gq1');
      var btn=[].slice.call(document.querySelectorAll('#mQ button')).find(function(b){return (b.getAttribute('onclick')||'')==='${fn}()'});var has=!!btn;if(btn)btn.click();
      return new Promise(function(res){setTimeout(function(){try{
        var ask=document.getElementById('mDerive').classList.contains('show');if(ask)document.getElementById('deriveYes').click();
        setTimeout(function(){try{var arr=ld(${keyExpr})||[];res(JSON.stringify({has:has,ask:ask,added:arr.length-n0,qOpen:document.getElementById('mQ').classList.contains('show'),pOpen:document.getElementById('mP').classList.contains('show'),curKind:(_pvCurDoc||{}).kind,h:JSON.parse(${HEALTH})}))}catch(e){res(JSON.stringify({err:e.message}))}},900)
      }catch(e){res(JSON.stringify({err:e.message}))}},500)})
    }catch(e){return JSON.stringify({err:e.message})}})()`), 30000, 'gen from form ' + fn));
    R('التوليد من نموذج عرض السعر (' + TITLES[kind] + '): ' + (ff.ask ? 'يسأل تأكيداً ثم ' : '') + 'يُنشأ ويغلق النموذج وتُفتح معاينته، والواجهة سليمة', !ff.err && ff.has && ff.added === 1 && ff.qOpen === false && ff.pOpen === true && ff.curKind === PVKIND[kind] && sameBase(ff.h) && onlyPage(ff.h, 'p-quotes'), JSON.stringify(ff.err ? ff : { has: ff.has, ask: ff.ask, added: ff.added, qOpen: ff.qOpen, pOpen: ff.pOpen, curKind: ff.curKind }));
    await js(`(function(){try{cm('mP')}catch(e){}return true})()`);
  }

  const mfg = JSON.parse(await T(js(`(function(){try{
    var arr=ld(K.so)||[],d=arr[arr.length-1];vSo(d.id);
    var btn=document.getElementById('pvMfgBtn'),shown=!!btn&&btn.style.display!=='none';
    var m0=(ld(K.mfg)||[]).length;btn.click();
    return new Promise(function(res){setTimeout(function(){try{
      var ms=ld(K.mfg)||[],w=ms[ms.length-1];
      var open=[].slice.call(document.querySelectorAll('.mo.show')).map(function(m){return m.id});
      open.forEach(function(id){try{cm(id)}catch(e){}});
      res(JSON.stringify({shown:shown,added:ms.length-m0,w:w?{supply:w.supplyId===d.id,n:(w.items||[]).length,client:w.clientName}:null,openBefore:open,after:JSON.parse(${HEALTH})}))
    }catch(e){res(JSON.stringify({err:e.message}))}},1800)})
  }catch(e){return JSON.stringify({err:e.message})}})()`), 30000, 'mfg'));
  R('أمر تشغيل من معاينة أمر التوريد: يُنشأ بأمر التوريد وبنوده وعميله، وبعد إغلاق نوافذه الواجهة سليمة', !mfg.err && mfg.shown && mfg.added === 1 && !!mfg.w && mfg.w.supply && mfg.w.n === 3 && mfg.w.client === 'عميل الفحص' && mfg.openBefore.indexOf('mMfg') >= 0 && sameBase(mfg.after) && mfg.after.on.length === 1 && mfg.after.modals.length === 0, JSON.stringify(mfg.err ? mfg : { shown: mfg.shown, added: mfg.added, w: mfg.w, openBefore: mfg.openBefore, on: mfg.after.on, modals: mfg.after.modals }));

  // ---------- 4) الخاتمة: كل الأقسام، الأنماط، الأخطاء ----------
  nav = JSON.parse(await T(js(NAV), 60000, 'nav final'));
  const hf = JSON.parse(await js(HEALTH));
  R('في النهاية: كل الأقسام (' + nav.okN + ') تُفتح بلا تداخل بعد كل أدوات التوليد والمشاركة، وأنماط الصفحة كما كانت في البداية', nav.bad.length === 0 && sameBase(hf) && hf.on.length === 1 && hf.modals.length === 0, JSON.stringify({ opened: nav.okN, bad: nav.bad.slice(0, 3), color: hf.color, baseColor: base.color, modals: hf.modals }));
  const uncaught = errs.filter((e) => /Uncaught|TypeError|ReferenceError|SyntaxError/.test(e));
  R('لا أخطاء غير معالجة في كل الفحص', uncaught.length === 0, uncaught.slice(0, 4).join(' | ') || (errs.length ? errs.slice(0, 2).join(' | ') : 'بلا أخطاء'));

  const passed = out.filter((l) => l.startsWith('✅')).length;
  log('===== VERIFY GEN + SHARE + UI HEALTH: ' + passed + ' PASS / ' + (out.filter((l) => l.startsWith('✗')).length) + ' FAIL =====');
  try { win.destroy(); } catch (_) {}
  app.exit(0);
}

// يُقلع بلا شرط: تحت Electron لا يساوي require.main الوحدة
isolate();
app.whenReady().then(run).catch((e) => { R('الفحص نفسه رمى خطأ', false, String(e && e.stack || e).slice(0, 700)); app.exit(1); });
process.on('unhandledRejection', (e) => { R('وعد بلا معالج', false, String(e && e.stack || e).slice(0, 400)); app.exit(1); });

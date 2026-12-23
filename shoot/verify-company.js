// ============================================================
// ProQuote — فحص قسم الشركة بإعادة تشغيل حقيقية
// تشغيل: npx electron shoot/verify-company.js [--shot] [--diag]
//   --shot : لقطات شاشة إلى TEMP/pq-co-*.png
//   --diag : فحص الإقلاع فقط (لا خطأ غير معالج + النسخ التلقائي بعد 8 ثوانٍ) ثم خروج
// الفاحص هو نقطة الدخول: يعزل مجلد البيانات في TEMP ثم يحمّل main.js
// الحقيقي، فيمر تبديل الشركة بالمسار الفعلي كاملاً: الواجهة ← IPC ←
// setDefault ← app.relaunch ← إعادة الإقلاع والاسترجاع في الـ preload.
// تسع إطلاقات، كل مرحلة تُسجّل حالتها في مجلد البيانات المعزول لتُستأنف
// بعد إعادة التشغيل. النتيجة: TEMP/pq-verify-company.txt
// ============================================================
'use strict';
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const http = require('http');
const crypto = require('crypto');

const T = os.tmpdir();
const SHOT = process.argv.includes('--shot');
const DIAG = process.argv.includes('--diag');
const QUICK = process.argv.includes('--quick');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const q = JSON.stringify;

const ROOT = path.join(T, 'pq-verify-company-data');
const STATE = path.join(ROOT, '_probe-state.json');
const DATA = DIAG ? path.join(T, 'pq-verify-company-diag-data') : ROOT;
const RESULT = path.join(T, DIAG ? 'pq-verify-company-diag.txt' : 'pq-verify-company.txt');

const N_A = 'شركة ألف', N_B = 'شركة باء';
const N_A_DOC = 'شركة ألف للمقاولات', N_B_DOC = 'شركة باء للتجارة';
// علامات لا توجد إلا في بيانات الشركة أ — أي أثر لها في شركة أخرى تسرّب
const A_MARK = ['عميل ألف', 'شركة ألف', 'TAX-AAA', 'ملاحظة ألف', 'A-001', 'QT-1001', 'marker-A', 'alfmgr', 'منتج ألف', 'منظمة ألف'];
const B_MARK = ['عميل باء', 'شركة باء للتجارة', 'CL-B001'];

function W(s) { try { fs.appendFileSync(RESULT, s + '\n', 'utf8'); } catch (_) {} logf(s); }
// سجل تشغيل جانبي: الإطلاقات اللاحقة لإعادة التشغير لا يصل خرجها إلى الطرفية
function logf(s) { try { fs.appendFileSync(path.join(T, 'pq-co-run.log'), s + '\n', 'utf8'); } catch (_) {} console.log(s); }
function R(name, ok, extra) { W((ok ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : '')); }
function summary(tag) {
  let all = ''; try { all = fs.readFileSync(RESULT, 'utf8'); } catch (_) {}
  const p = (all.match(/^PASS /gm) || []).length, f = (all.match(/^FAIL /gm) || []).length;
  W('===== ' + tag + ': ' + p + ' PASS / ' + f + ' FAIL =====');
  return f;
}
function readState() { try { return JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch (_) { return { phase: 1 }; } }
function writeState(st) { try { fs.writeFileSync(STATE, JSON.stringify(st)); } catch (_) {} }

// العزل قبل تحميل main.js — لا يُلمس مجلد بيانات المستخدم إطلاقاً
function isolate(fresh) {
  if (fresh) { try { fs.rmSync(DATA, { recursive: true, force: true }); } catch (_) {} try { fs.unlinkSync(RESULT); } catch (_) {} }
  fs.mkdirSync(DATA, { recursive: true });
  app.setPath('userData', DATA);
}

// أخطاء غير معالجة في العملية الرئيسية — أي منها يوقف خطوات البدء بصمت
const UNHANDLED = [];
process.on('unhandledRejection', (e) => { UNHANDLED.push(String(e && e.message || e)); logf('[probe] UNHANDLED_REJECTION: ' + UNHANDLED[UNHANDLED.length - 1]); });
process.on('uncaughtException', (e) => { UNHANDLED.push('uncaught: ' + String(e && e.message || e)); logf('[probe] UNCAUGHT: ' + (e && e.stack || e)); });

function coDir() { return path.join(DATA, 'companies'); }
function hasPreRollback(id) { try { return fs.readdirSync(coDir()).some(f => f.indexOf('c' + id + '.db.pre-rollback-') === 0); } catch (_) { return false; } }
function bootFlagPath(id) { return path.join(DATA, '_boot-c' + id + '.flag'); }
function companies() { return require('../src/main/companies'); }

// ---------- أدوات مشتركة ----------
let win = null, wc = null, t0 = Date.now();
async function harness() {
  t0 = Date.now();
  require('../src/main/main.js');
  await app.whenReady();
  win = BrowserWindow.getAllWindows()[0];
  wc = win.webContents;
  watchConsole();
  if (!wc.getURL() || wc.isLoading()) await new Promise(r => wc.once('did-finish-load', r));
  await sleep(1800);
}
// رسائل وحدة تحكم الصفحة (الأخطاء والتحذيرات) تُسجَّل للتشخيص
let renderErrors = 0;
function watchConsole() {
  try {
    wc.on('console-message', (_e, level, message, line, sourceId) => {
      if (level < 2) return;
      renderErrors++;
      logf('[renderer L' + level + '] ' + String(message).slice(0, 400) + (line ? (' @' + String(sourceId || '').split(/[\\/]/).pop() + ':' + line) : ''));
    });
  } catch (_) {}
}
const js = async (c) => {
  try { return await wc.executeJavaScript(c, true); }
  catch (e) { logf('JS-ERROR: ' + String(e && e.message).slice(0, 160) + ' << ' + String(c).slice(0, 220)); throw e; }
};
async function shot(name, pre) { if (!SHOT) return; try { if (pre) await sleep(pre); fs.writeFileSync(path.join(T, 'pq-co-' + name + '.png'), (await wc.capturePage()).toPNG()); } catch (_) {} }
async function waitLoad() { await new Promise(r => wc.once('did-finish-load', r)); await sleep(1800); }
// ينفّذ كوداً يعيد تحميل الصفحة ثم ينتظر اكتمالها (إعادة التحميل تقتل سياق الكود فلا يُنتظر)
async function jsReload(code) { const p = new Promise(r => wc.once('did-finish-load', r)); wc.executeJavaScript(code, true).catch(() => {}); await p; await sleep(1800); }
async function hideLogin() { await js(`(function(){try{var l=document.getElementById('loginScreen');if(l)l.style.display='none'}catch(e){}return 1})()`); }
function parse(s) { try { return JSON.parse(s); } catch (_) { return { throw: String(s).slice(0, 200) }; } }

// أمر في نظام ERP عبر قناته الحقيقية (جلسة المستخدم في البرنامج ثم الأمر) —
// uid: مستخدم البرنامج الذي يفتح الجلسة، أو null لشركة بلا مستخدمين
const erpCall = (uid, method, args) => js(`(async function(){try{var PQ=window.proquote;var o=await PQ.erp.open({uid:${q(uid)},perm:'edit'});
if(!o||!o.ok||!o.data||!o.data.sid)return JSON.stringify({ok:false,why:'open:'+(o&&o.error&&o.error.message||(o&&o.data&&o.data.message)||JSON.stringify(o))});
var r=await PQ.erp.call(${q(method)},${q(args || {})});return JSON.stringify(r&&r.ok?{ok:true,data:r.data}:{ok:false,why:'call:'+JSON.stringify(r&&r.error)})}catch(e){return JSON.stringify({ok:false,why:'throw:'+e.message})}})()`);
// أسماء فروع ERP كما تراها الخلفية الآن
const erpBranches = async (uid) => { const r = parse(await erpCall(uid, 'branches.list')); return r.ok ? (r.data.rows || []).map(b => b.name) : ['ERR:' + r.why]; };
// أسماء فروع ERP داخل ملف نسخة احتياطية (حقل ext المضغوط) — أو { throw } إن لم يُقرأ
function bakErp(file) {
  try {
    const p = JSON.parse(fs.readFileSync(file, 'utf8')), e = p.ext && p.ext.erp;
    if (!e || !e.snap) return { names: [] };
    return { v: e.v, names: (require('../src/main/erp/db').unpack(e.snap).tables.branches || []).map(b => b.name) };
  } catch (e2) { return { throw: String(e2 && e2.message) }; }
}
const PRE_ERP = (id) => 'c' + id + '.erp.db.pre-rollback-';

// قراءة لقطة الذاكرة + بيانات الشركات كما تراها الواجهة
const MEM = (marks) => `(function(){try{
var out={cid:localStorage.getItem('pq5_cid')};
var s=ls();out.docName=s.companyName||'';out.tax=s.taxNumber||'';out.stampOffY=s.stampOffY;
out.clients=ld(K.c);out.products=ld(K.p);out.quotes=ld(K.q);out.notes=ld(K.nt);out.users=ld(K.usr);
out.n=localStorage.getItem(K.n);out.aOnly=localStorage.getItem('__a_only__');out.junk=localStorage.getItem('__junk__');
out.ei=localStorage.getItem('ei_profiles_v1');out.bootErr=localStorage.getItem('pq5_boot_err');
var bad=[];for(var i=0;i<localStorage.length;i++){var k=localStorage.key(i),v=String(localStorage.getItem(k)||'');if((${q(marks)}).some(function(m){return v.indexOf(m)>=0}))bad.push(k)}
out.leakKeys=bad;
out.badge=(document.getElementById('sbCompany')||{}).textContent||'';out.badgeShown=(document.getElementById('sbCompany')||{}).style?document.getElementById('sbCompany').style.display!=='none':false;
out.title=document.title;out.loginShown=(document.getElementById('loginScreen')||{}).style?document.getElementById('loginScreen').style.display==='flex':false;
return JSON.stringify(out)}catch(e){return JSON.stringify({throw:e.message})}})()`;
const names = (arr) => (Array.isArray(arr) ? arr.map(x => x && x.name) : arr);

// بعد التأكيد: العملية ستُغلق خلال أقل من ثانية — لا يُنتظر تنفيذ الكود بل يُلتقط في أثنائه
// (مشترك بين التبديل من قسم الشركة والخروج من شاشة الدخول)
async function confirmSwitch(tag, to, detail) {
  const ov = await Promise.race([
    wc.executeJavaScript(`(async function(){document.getElementById('coSwOk').click();await new Promise(function(r){setTimeout(r,330)});return document.getElementById('swOverlay').style.display+'|'+document.getElementById('swOvTxt').textContent})()`, true).catch(() => 'gone'),
    sleep(2500).then(() => 'timeout')
  ]);
  await shot(tag + '-overlay');
  R('غطاء التبديل يمنع أي إدخال من لحظة الحفظ حتى إعادة التشغيل (' + tag + ')', String(ov).indexOf('flex|') === 0, String(ov));
  await sleep(8000);
  R('التبديل إلى «' + (to || '?') + '» يُعيد تشغيل البرنامج فعلاً', false, 'لم تُغلق العملية خلال 10 ثوانٍ — ' + JSON.stringify(detail));
  summary('COMPANY'); app.exit(1);
}
// التبديل عبر مسار الواجهة الحقيقي: حوار ← تأكيد ← غطاء ← إعادة تشغيل
async function switchTo(id, tag) {
  const d = parse(await js(`(async function(){try{var p=setDefComp(${id});await new Promise(function(r){setTimeout(r,400)});return JSON.stringify({shown:document.getElementById('mCoSwitch').classList.contains('show'),from:document.getElementById('coSwFrom').textContent,to:document.getElementById('coSwTo').textContent})}catch(e){return JSON.stringify({throw:e.message})}})()`));
  await shot(tag + '-dialog');
  R('حوار التبديل: تأكيد داخل البرنامج باسمي الشركة الحالية والهدف (' + tag + ')', d.shown === true && !!d.from && !!d.to && d.from !== d.to, JSON.stringify(d));
  await confirmSwitch(tag, d.to, d);
}

// ============================================================
// المرحلة 1 — الشركة أ: بيانات مميزة، إنشاء باء من الواجهة، ثم التبديل الحقيقي
// ============================================================
async function phase1(st) {
  W('--- مرحلة 1: الشركة «' + N_A + '» — البذر وإنشاء «' + N_B + '» والتبديل ---');
  const rn = await seedA();
  R('الشركة أ: إعادة تسميتها ومفتاح تملكه العملية الرئيسية (فاتورة إلكترونية) في قاعدتها', rn === true, String(rn));
  // زر «الخروج واختيار شركة أخرى» على شاشة الدخول: لا يظهر ما دامت الشركة الواحدة فقط
  const one = parse(await js(`(async function(){try{window.__licKeep=_licSections;_licSections=new Set(Array.from(_licSections||[]).concat(['company']));usrBoot();await loginCoRefresh();return JSON.stringify({login:document.getElementById('loginScreen').style.display,row:document.getElementById('loginCoRow').style.display})}catch(e){return JSON.stringify({throw:e.message})}})()`));
  R('شاشة الدخول: زر الخروج إلى شركة أخرى لا يظهر ما دامت الشركة الواحدة فقط', one.login === 'flex' && one.row === 'none', JSON.stringify(one));
  await hideLogin();
  // إنشاء باء من مسار الواجهة نفسه (مودال شركة جديدة ← cfComp)
  const idB = await js(`(async function(){try{openCompM();document.getElementById('compName').value=${q(N_B)};await cfComp();var l=await window.proquote.companies.list();var b=l.find(function(x){return x.name===${q(N_B)}});return b?b.id:0}catch(e){return 'THROW:'+e.message}})()`);
  st.idA = 1; st.idB = idB; st.phase = 2; writeState(st);
  R('شركة جديدة تُنشأ من الواجهة', typeof idB === 'number' && idB > 0, 'id=' + idB);
  // وصارت شركة أخرى: يظهر على شاشة الدخول مع اسم الشركة الحالية
  const two = parse(await js(`(async function(){try{usrBoot();await loginCoRefresh();return JSON.stringify({login:document.getElementById('loginScreen').style.display,row:document.getElementById('loginCoRow').style.display,cur:(document.getElementById('loginCoCur')||{}).textContent||''})}catch(e){return JSON.stringify({throw:e.message})}})()`));
  R('شاشة الدخول: يظهر الزر مع اسم الشركة بمجرد وجود شركة أخرى', two.login === 'flex' && two.row === '' && two.cur === N_A, JSON.stringify(two));
  await shot('1-login-row');
  await hideLogin();
  const ib = parse(await js(`window.proquote.companies.inspect(${idB}).then(function(x){return JSON.stringify(x)})`));
  R('شركة جديدة تبدأ بإعداداتها الافتراضية واسمها مملوءاً — بلا أي بيانات من الشركة أ', ib.ok && ib.docName === N_B && ib.clients === 0 && ib.products === 0 && ib.quotes === 0 && ib.users === 0, JSON.stringify(ib));
  await js(`(async function(){try{await window.__pqSyncNow(true);go('company');return 1}catch(e){return 'THROW:'+e.message}})()`);
  await sleep(900);
  await shot('1-cards');
  const ca = String(await cardText(N_A)), cb = String(await cardText(N_B));
  R('بطاقة الشركة الحالية تعرض معلوماتها من بياناتها (الاسم بالمستندات · الرقم الضريبي · الأعداد)', ca.indexOf('الاسم بالمستندات: ' + N_A_DOC) >= 0 && ca.indexOf('TAX-AAA-111') >= 0 && ca.indexOf('قاعدة مستقلة') >= 0 && ca.indexOf('بلا نسخة احتياطية') >= 0, ca.slice(0, 240));
  R('بطاقة الشركة الجديدة لا تعرض شيئاً من الشركة السابقة ولا تنبيه «الاسم غير محدد»', cb.indexOf('قاعدة مستقلة') >= 0 && cb.indexOf('غير محدد') < 0 && cb.indexOf(N_A_DOC) < 0 && cb.indexOf('TAX-AAA-111') < 0 && cb.indexOf('ألف') < 0, cb.slice(0, 240));
  st.snapA = parse(await js(`JSON.stringify(Object.assign({}, localStorage))`));
  st.unhandled = (st.unhandled || 0) + UNHANDLED.length;
  writeState(st);
  R('اسم الشركة النشطة ظاهر في الشريط الجانبي وعنوان النافذة', /ProQuote/.test(await js('document.title')) && (await js(`(document.getElementById('sbCompany')||{}).textContent`)) === N_A, await js('document.title'));
  const d = await switchTo(idB, '1-to-b');
  return d;
}

// ============================================================
// المرحلة 2 — الشركة باء بعد إعادة التشغيل: عزل تام + سيناريوهات الخطر
// ============================================================
async function phase2(st) {
  W('--- مرحلة 2: الشركة «' + N_B + '» بعد إعادة التشغيل الحقيقية ---');
  const m = parse(await js(MEM(A_MARK)));
  R('بعد التبديل: الذاكرة ملك الشركة الجديدة (وسم المالك)', !m.throw && String(m.cid) === String(st.idB), 'cid=' + m.cid + ' المتوقع ' + st.idB + (m.throw ? ' ' + m.throw : ''));
  R('لا يظهر أي أثر لبيانات الشركة السابقة في أي مفتاح من الذاكرة', !m.throw && m.leakKeys.length === 0, 'مفاتيح متسرّبة: ' + JSON.stringify(m.leakKeys));
  R('الشركة الجديدة تعمل باسمها فقط وبإعداداتها هي (لا اسم ولا رقم ضريبي ولا إعدادات من غيرها)', m.docName === N_B && m.tax === '' && names(m.clients).length === 0, 'الاسم: ' + m.docName + ' · الرقم الضريبي: «' + m.tax + '»');
  R('قوائم الشركة الجديدة فارغة كما يجب (عملاء · أصناف · عروض · ملاحظات · مستخدمون)', m.clients.length === 0 && m.products.length === 0 && m.quotes.length === 0 && m.notes.length === 0 && m.users.length === 0, [m.clients.length, m.products.length, m.quotes.length, m.notes.length, m.users.length].join('/'));
  R('مفاتيح العملية الرئيسية لا تُسترجع للذاكرة ولا مفتاح خاص بالشركة السابقة', m.ei === null && m.aOnly === null, 'ei=' + m.ei + ' aOnly=' + m.aOnly);
  R('شاشة الدخول بحسب مستخدمي هذه الشركة (بلا مستخدمين = بلا شاشة)', m.loginShown === false, 'loginShown=' + m.loginShown);
  R('اسم الشركة النشطة في الشريط الجانبي وعنوان النافذة', m.badge === N_B && m.badgeShown && String(m.title).indexOf(N_B) >= 0, m.badge + ' | ' + m.title);
  R('لا تعثر في تحميل الشركة', m.bootErr === null, 'pq5_boot_err=' + m.bootErr);

  await js(`(async function(){try{go('company');return 1}catch(e){return 'THROW:'+e.message}})()`);
  await sleep(800);
  await shot('2-cards-in-b');
  const ia = parse(await js(`window.proquote.companies.inspect(${st.idA}).then(function(x){return JSON.stringify(x)})`));
  R('قاعدة الشركة السابقة سليمة في ملفها كما هي (تُقرأ من ملفها هي أثناء العمل بشركة أخرى)', ia.ok && ia.docName === N_A_DOC && ia.clients === 2 && ia.products === 1 && ia.quotes === 1 && ia.users === 1, JSON.stringify(ia));
  R('مغادرة شركة تأخذ لها نسخة احتياطية', ia.backups >= 1, 'نسخ الشركة أ: ' + ia.backups);
  const page = await js(`(document.getElementById('compList')||{}).innerText||''`);
  R('بطاقة الشركة غير النشطة تعرض معلوماتها من قاعدتها هي', String(page).indexOf(N_A_DOC) >= 0 && String(page).indexOf('TAX-AAA-111') >= 0, String(page).replace(/\s+/g, ' ').slice(0, 200));

  // سيناريو الخطر 1: بيانات شركة أخرى عالقة بالذاكرة مع وسم مالك خاطئ (كأن المسح لم يصل القرص)
  await jsReload(`(function(){try{localStorage.setItem('__a_only__','marker-A');localStorage.setItem('pq5_c',JSON.stringify([{id:'a_c1',name:'عميل ألف الأول',at:1}]));localStorage.setItem('pq5_cid',String(${st.idA}));location.reload();return 1}catch(e){return 'THROW:'+e.message}})()`);
  const m1 = parse(await js(MEM(A_MARK)));
  R('بيانات شركة أخرى عالقة بالذاكرة تُستبدل ببيانات الشركة النشطة عند الإقلاع (وسم مالك مختلف)', !m1.throw && String(m1.cid) === String(st.idB) && m1.aOnly === null && m1.clients.length === 0 && m1.leakKeys.length === 0 && m1.docName === N_B, JSON.stringify({ cid: m1.cid, aOnly: m1.aOnly, clients: (m1.clients || []).length, leak: m1.leakKeys }));

  // سيناريو الخطر 2: استرجاع معلّق + كتابات شاردة في الذاكرة (مؤقتات تُكتب بعد التبديل)
  await jsReload(`(async function(){try{await window.proquote.storage.reloadFromDb();localStorage.setItem('__junk__','x');sv(K.c,[{id:'junk',name:'JUNK-CLIENT',at:1}]);location.reload();return 1}catch(e){return 'THROW:'+e.message}})()`);
  const m2 = parse(await js(MEM(A_MARK)));
  R('كتابات شاردة بعد التبديل تُمسح: الذاكرة تُملأ من القاعدة كما هي', !m2.throw && m2.junk === null && m2.clients.length === 0 && m2.docName === N_B, JSON.stringify({ junk: m2.junk, clients: (m2.clients || []).length, doc: m2.docName }));

  // عزل المزامنة بين الأجهزة
  const p2 = parse(await js(`(function(){try{
var out={};var fake={name:'جهاز آخر',dc:null,state:'connected'};
p2pOnMsg(fake,{t:'kv',k:'pq5_c',v:JSON.stringify([{id:'fx',name:'FOREIGN-P2P',at:1}]),cid:'999999'});
out.foreignIgnored=ld(K.c).length===0;
p2pOnMsg({name:'قديم',dc:null},{t:'kv',k:'pq5_c',v:JSON.stringify([{id:'fx2',name:'OLD-P2P',at:1}])});
out.legacyIgnored=ld(K.c).length===0;
p2pOnMsg({name:'نفسي',dc:null},{t:'kv',k:'pq5_c',v:JSON.stringify([{id:'own1',name:'OWN-P2P',at:1}]),cid:_pqCid()});
out.ownApplied=ld(K.c).some(function(x){return x.name==='OWN-P2P'});
sv(K.c,[]);
var c0=localStorage.getItem('pq5_cid');p2pApplyKey('pq5_cid','zz');out.cidProtected=localStorage.getItem('pq5_cid')===c0;
out.keys=(_cldK('pq5_c')===('c'+_pqCid()+':pq5_c'))&&(_cldUn('c9:pq5_q')==='pq5_q')&&(_cldUn('pq5_q')==='pq5_q');
var ks=_cldKeys();var kk=Object.keys(ks);out.keysPrefixed=kk.length>0&&kk.every(function(k){return k.indexOf('c'+_pqCid()+':')===0})&&kk.indexOf('c'+_pqCid()+':pq5_cid')<0&&kk.indexOf('pq5_cid')<0;
return JSON.stringify(out)}catch(e){return JSON.stringify({throw:e.message})}})()`));
  R('المزامنة بين الأجهزة: رسائل جهاز بشركة أخرى (أو إصدار لا يعرف الشركة) تُتجاهل', p2.foreignIgnored === true && p2.legacyIgnored === true, JSON.stringify(p2));
  R('المزامنة بين الأجهزة: رسائل الشركة نفسها تعمل ووسم المالك محمي', p2.ownApplied === true && p2.cidProtected === true, JSON.stringify(p2));
  R('المزامنة السحابية: مفاتيح الشركة تُسبق برقمها (مساحة أسماء مستقلة بلا تغيير خطة السحابة)', p2.keys === true && p2.keysPrefixed === true, JSON.stringify(p2));

  // المزامنة السحابية أمام سيرفر محلي يعيد صفوف شركات أخرى (كأنه خادم قديم يتجاهل الفلتر)
  const mock = await startMockCloud([{ key: 'c' + st.idB + ':pq5_p', val: JSON.stringify([{ id: 'ownp', name: 'OWN-CLOUD', code: 'OC-1', at: 1 }]) }, { key: 'pq5_p', val: JSON.stringify([{ id: 'leg', name: 'LEGACY-CLOUD', code: 'LC-1', at: 1 }]) }, { key: 'c999999:pq5_p', val: JSON.stringify([{ id: 'for', name: 'FOREIGN-CLOUD', code: 'FC-1', at: 1 }]) }]);
  const cl = parse(await js(`(async function(){try{CLD.on=true;CLD.url='http://127.0.0.1:'+${mock.port};CLD.key='testkey';CLD.snap=null;CLD.busy=false;CLD.lastSync=null;await cloudPull();await cloudPush();CLD.on=false;
var nm=ld(K.p).map(function(x){return x.name});sv(K.p,[]);return JSON.stringify({names:nm})}catch(e){return JSON.stringify({throw:e.message})}})()`));
  stopMockCloud(mock);
  const postedKeys = mock.seen.postBody.flatMap(b => { try { return JSON.parse(b).map(r => r.key); } catch (_) { return []; } });
  const getUrl = mock.seen.get[0] || '';
  R('المزامنة السحابية: تُطبَّق صفوف هذه الشركة فقط — الصفوف القديمة وصفوف الشركات الأخرى تُتجاهل ولو أعادها الخادم', cl.names && cl.names.indexOf('OWN-CLOUD') >= 0 && cl.names.indexOf('FOREIGN-CLOUD') < 0 && cl.names.indexOf('LEGACY-CLOUD') < 0, JSON.stringify(cl));
  R('المزامنة السحابية: الجلب يطلب صفوف هذه الشركة فقط (مساحة أسمائها)', getUrl.indexOf('key=like.c' + st.idB) === 0 || getUrl.indexOf('&key=like.c' + st.idB) > 0, getUrl);
  R('المزامنة السحابية: الرفع يحمل مساحة أسماء الشركة فقط', postedKeys.length > 0 && postedKeys.every(k => String(k).indexOf('c' + st.idB + ':') === 0), JSON.stringify(postedKeys.slice(0, 8)));

  // بيانات الشركة باء ثم العودة
  await js(`(function(){try{sv(K.c,[{id:'b_c1',name:'عميل باء الأول',code:'CL-B001',at:1}]);var s=ls();s.companyName=${q(N_B_DOC)};sv(K.s,s);return window.__pqSyncNow(true)}catch(e){return 'THROW:'+e.message}})()`);
  // النسخ اليومي للشركة النشطة بعد 8 ثوانٍ من البدء
  await sleep(Math.max(0, 9500 - (Date.now() - t0)));
  const ib2 = parse(await js(`window.proquote.companies.inspect(${st.idB}).then(function(x){return JSON.stringify(x)})`));
  R('نسخة تلقائية يومية تُنشأ للشركة النشطة بعد 8 ثوانٍ من البدء', ib2.ok && ib2.lastBackup > 0, 'نسخ: ' + ib2.backups);
  st.phase = 3; st.unhandled = (st.unhandled || 0) + UNHANDLED.length; writeState(st);
  await switchTo(st.idA, '2-to-a');
}

// ============================================================
// المرحلات 3–7 — الشركة أ: خروج من شاشة الدخول + استعادة حرفية + بدءات سريعة + تراجع آمن
// ============================================================
async function assertAIntact(st, label) {
  const m = parse(await js(MEM(B_MARK)));
  const s = st.snapA || {};
  const same = m.clients && s['pq5_c'] === JSON.stringify(m.clients) && s['pq5_p'] === JSON.stringify(m.products) && s['pq5_q'] === JSON.stringify(m.quotes) && s['pq5_nt'] === JSON.stringify(m.notes) && s['pq5_usr'] === JSON.stringify(m.users);
  R(label + ': بيانات الشركة أ تعود حرفياً (عملاء · أصناف · عروض · ملاحظات · مستخدمون · العدّاد · مفتاح خاص)', !m.throw && String(m.cid) === String(st.idA) && same && String(m.n) === '5001' && m.aOnly === 'marker-A', JSON.stringify({ cid: m.cid, n: m.n, aOnly: m.aOnly, same: !!same, throw: m.throw }));
  R(label + ': إعدادات الشركة أ كما كانت (الاسم · الرقم الضريبي · موضع الختم · بلد الواتساب)', m.docName === N_A_DOC && m.tax === 'TAX-AAA-111' && m.stampOffY === 77, JSON.stringify({ doc: m.docName, tax: m.tax, stampOffY: m.stampOffY }));
  R(label + ': لا أثر للشركة الأخرى في الذاكرة', !m.throw && m.leakKeys.length === 0 && m.junk === null, 'مفاتيح: ' + JSON.stringify(m.leakKeys));
  return m;
}

// ============================================================
// المرحلة 3 — من نسي بيانات شركته: الخروج من شاشة الدخول إلى شركة أخرى
// ============================================================
async function phase3(st) {
  W('--- مرحلة 3: «' + N_A + '» — الخروج من شاشة الدخول إلى شركة أخرى ---');
  const s0 = parse(await js(`(function(){try{return JSON.stringify({login:document.getElementById('loginScreen').style.display,usr:!!_usrCur})}catch(e){return JSON.stringify({throw:e.message})}})()`));
  R('شاشة دخول الشركة أ ظاهرة ولا جلسة عمل (كمن نسي بياناته)', s0.login === 'flex' && s0.usr === false, JSON.stringify(s0));
  // كبقية قسم الشركة: مقفول بباقة لا تفتحه
  const lk = parse(await js(`(async function(){try{window.__licKeep=_licSections;_licSections=new Set(['dash','settings']);await loginCoRefresh();return JSON.stringify({row:document.getElementById('loginCoRow').style.display})}catch(e){return JSON.stringify({throw:e.message})}})()`));
  R('زر الخروج إلى شركة أخرى مقفول بباقة لا تفتح قسم الشركة (كبقية القسم)', lk.row === 'none', JSON.stringify(lk));
  // والباقة تفتح القسم: يظهر مع اسم الشركة
  const on = parse(await js(`(async function(){try{_licSections=new Set(Array.from(window.__licKeep||[]).concat(['company']));await loginCoRefresh();return JSON.stringify({row:document.getElementById('loginCoRow').style.display,cur:(document.getElementById('loginCoCur')||{}).textContent||'',login:document.getElementById('loginScreen').style.display})}catch(e){return JSON.stringify({throw:e.message})}})()`));
  R('وبباقة تفتح قسم الشركة: يظهر الزر على شاشة الدخول مع اسم الشركة', on.row === '' && on.cur === N_A && on.login === 'flex', JSON.stringify(on));
  await shot('3-login-row');
  // القائمة: أسماء الشركات فقط — لا عملاء ولا رقم ضريبي ولا مستخدمون
  const pk = parse(await js(`(async function(){try{document.querySelector('#loginCoRow button').click();await new Promise(function(r){setTimeout(r,400)});var el=document.getElementById('coPkList');return JSON.stringify({shown:document.getElementById('mCoPick').classList.contains('show'),cur:(document.getElementById('coPkCur')||{}).textContent||'',rows:el?el.children.length:-1,btns:el?el.querySelectorAll('button').length:-1,text:(el?el.innerText:'').replace(/\\s+/g,' ')})}catch(e){return JSON.stringify({throw:e.message})}})()`));
  await shot('3-login-pick');
  R('الخروج من شاشة الدخول يعرض قائمة الشركات بالأسماء فقط ويعلّم الشركة الحالية', pk.shown === true && pk.cur === N_A && pk.rows === 2 && pk.btns === 1 && pk.text.indexOf(N_A) >= 0 && pk.text.indexOf(N_B) >= 0 && pk.text.indexOf('مفتوحة الآن') >= 0 && ['عميل ألف', 'TAX-AAA-111', 'alfmgr', 'مدير ألف', 'ملاحظة ألف', 'QT-1001'].every(m => pk.text.indexOf(m) < 0), JSON.stringify(pk));
  // الاختيار يمر بتأكيد التبديل نفسه
  const cf = parse(await js(`(async function(){try{loginCoGo(${st.idB});await new Promise(function(r){setTimeout(r,400)});return JSON.stringify({pick:document.getElementById('mCoPick').classList.contains('show'),shown:document.getElementById('mCoSwitch').classList.contains('show'),from:document.getElementById('coSwFrom').textContent,to:document.getElementById('coSwTo').textContent})}catch(e){return JSON.stringify({throw:e.message})}})()`));
  R('اختيار شركة من شاشة الدخول يمر بتأكيد التبديل باسمي الشركتين', cf.pick === false && cf.shown === true && cf.from === N_A && cf.to === N_B, JSON.stringify(cf));
  // إلغاء: يبقى على شاشة الدخول كما هو
  const cx = parse(await js(`(async function(){try{document.querySelector('#mCoSwitch .btn-s').click();await new Promise(function(r){setTimeout(r,250)});return JSON.stringify({sw:document.getElementById('mCoSwitch').classList.contains('show'),login:document.getElementById('loginScreen').style.display,row:document.getElementById('loginCoRow').style.display,cid:localStorage.getItem('pq5_cid')})}catch(e){return JSON.stringify({throw:e.message})}})()`));
  R('إلغاء التبديل يبقي المستخدم على شاشة الدخول كما هي', cx.sw === false && cx.login === 'flex' && cx.row === '' && String(cx.cid) === String(st.idA), JSON.stringify(cx));
  // التأكيد: نفس مسار التبديل (حفظ كامل ← تبديل ← إعادة تشغيل حقيقية)
  await js(`(async function(){try{loginCoGo(${st.idB});await new Promise(function(r){setTimeout(r,300)});return 1}catch(e){return 'THROW:'+e.message}})()`);
  st.phase = 4; st.unhandled = (st.unhandled || 0) + UNHANDLED.length; writeState(st);
  await confirmSwitch('3-login-exit', N_B, cf);
}

// ============================================================
// المرحلة 4 — الشركة باء بعد الخروج من شاشة دخول الشركة أ
// ============================================================
async function phase4(st) {
  W('--- مرحلة 4: «' + N_B + '» بعد الخروج من شاشة دخول الشركة أ ---');
  const m = parse(await js(MEM(A_MARK)));
  R('الخروج من شاشة الدخول يعيد تشغيل البرنامج على الشركة المختارة فعلاً', !m.throw && String(m.cid) === String(st.idB), 'cid=' + m.cid + ' المتوقع ' + st.idB + (m.throw ? ' ' + m.throw : ''));
  R('بيانات الشركة المختارة سليمة كما كانت', !m.throw && m.docName === N_B_DOC && names(m.clients).indexOf('عميل باء الأول') >= 0, JSON.stringify({ doc: m.docName, clients: names(m.clients) }));
  R('لا أثر لبيانات الشركة التي خُرج منها', !m.throw && m.leakKeys.length === 0 && m.aOnly === null, 'مفاتيح: ' + JSON.stringify(m.leakKeys) + ' · aOnly=' + m.aOnly);
  R('لا تعثر في تحميل الشركة', !m.throw && m.bootErr === null, 'pq5_boot_err=' + m.bootErr);
  const lr = parse(await js(`(function(){try{return JSON.stringify({login:document.getElementById('loginScreen').style.display,row:document.getElementById('loginCoRow').style.display})}catch(e){return JSON.stringify({throw:e.message})}})()`));
  R('شاشة الدخول بحسب مستخدمي الشركة المختارة — وبلا شاشة دخول لا زر خروج', lr.login === 'none' && lr.row === 'none', JSON.stringify(lr));
  const ia = parse(await js(`window.proquote.companies.inspect(${st.idA}).then(function(x){return JSON.stringify(x)})`));
  R('الخروج من شاشة دخول شركة لا يغيّر بياناتها (تُقرأ من ملفها هي)', ia.ok && ia.docName === N_A_DOC && ia.clients === 2 && ia.products === 1 && ia.quotes === 1 && ia.users === 1, JSON.stringify(ia));
  st.phase = 5; st.unhandled = (st.unhandled || 0) + UNHANDLED.length; writeState(st);
  await switchTo(st.idA, '4-to-a');
}

// ============================================================
// المرحلة 5 — الشركة أ: العودة والاستعادة الحرفية
// ============================================================
async function phase5(st) {
  W('--- مرحلة 5: العودة إلى «' + N_A + '» بعد إعادة تشغيل حقيقية ---');
  const m = await assertAIntact(st, 'العودة');
  R('شاشة الدخول تظهر لمستخدمي الشركة أ (المستخدمون لكل شركة)', m.loginShown === true, 'loginShown=' + m.loginShown);
  R('اسم الشركة النشطة عاد إلى الشريط الجانبي وعنوان النافذة', m.badge === N_A && String(m.title).indexOf(N_A) >= 0, m.badge + ' | ' + m.title);
  await hideLogin();
  const ei = parse(await js(`(async function(){try{var l=await window.proquote.einvoice.list();return JSON.stringify({found:(l||[]).some(function(p){return p.id==='a_ei1'&&p.label==='منظمة ألف'}),count:(l||[]).length,inMem:localStorage.getItem('ei_profiles_v1')})}catch(e){return JSON.stringify({throw:e.message})}})()`));
  R('ملفات الفاتورة الإلكترونية للشركة أ سليمة في قاعدتها رغم التبديل ذهاباً وإياباً (ولا تمر عبر الذاكرة)', ei.found === true && ei.inMem === null, JSON.stringify(ei));
  const ib = parse(await js(`window.proquote.companies.inspect(${st.idB}).then(function(x){return JSON.stringify(x)})`));
  R('بيانات الشركة باء محفوظة في قاعدتها هي', ib.ok && ib.docName === N_B_DOC && ib.clients === 1, JSON.stringify(ib));
  // بطاقة الشركة النشطة تُنبّه إن بقي الاسم بالمستندات هو الاسم الافتراضي القديم (ثم يُعاد الاسم)
  const dh = parse(await js(`(async function(){try{var s=ls(),keep=s.companyName;s.companyName='ProQuote';sv(K.s,s);go('company');await rCompL();await new Promise(function(r){setTimeout(r,300)});var hint='';var cs=document.querySelectorAll('#compList .sc');for(var i=0;i<cs.length;i++){var t=cs[i].innerText||'';if(t.indexOf('ما زال الاسم الافتراضي')>=0)hint=t}s=ls();s.companyName=keep;sv(K.s,s);go('company');await window.__pqSyncNow(true);return JSON.stringify({has:hint.indexOf('ما زال الاسم الافتراضي')>=0,name:hint.indexOf('ProQuote')>=0,keep:keep})}catch(e){return JSON.stringify({throw:e.message})}})()`));
  R('بطاقة الشركة تُنبّه إن بقي الاسم بالمستندات هو الاسم الافتراضي القديم', dh.has === true && dh.name === true && dh.keep === N_A_DOC, JSON.stringify(dh));
  // بدء سريع 1: إعادة تشغيل مقصودة قبل 10 ثوانٍ من البدء (كما يفعل تبديل الشركة)
  st.phase = 6; st.unhandled = (st.unhandled || 0) + UNHANDLED.length; writeState(st);
  W('إعادة تشغيل سريعة 1 (t=' + Math.round((Date.now() - t0) / 1000) + ' ث)');
  wc.executeJavaScript(`window.proquote.relaunchApp()`, true).catch(() => {});
  await sleep(8000);
  R('إعادة التشغيل السريعة 1 تُنفَّذ', false, 'لم تُغلق العملية'); summary('COMPANY'); app.exit(1);
}

async function phase6(st) {
  W('--- مرحلة 6: بدء سريع 2 + ذاكرة قديمة على القرص (كحالة أول تشغيل بعد التحديث) ---');
  st.phase = 7; writeState(st);
  // على القرص ذاكرة لا تطابق قاعدة الشركة (نديم موجود عليها وسم مالك صحيح): كما
  // يحدث حين يتوقف ملف تخزين المتصفح عن الكتابة أياماً بينما القاعدة تتحدث.
  // الدفع إلى القاعدة ممنوع هنا كي تبقى القاعدة أحدث من الذاكرة.
  const dbMod = require('../src/main/db'); const realSetMany = dbMod.setMany;
  dbMod.setMany = () => { throw new Error('blocked-by-probe'); };
  const w = parse(await js(`(function(){try{localStorage.setItem('__stale__','STALE-OTHER-CO-XYZ');var s=ls();s.companyName='STALE-COMPANY-NAME';sv(K.s,s);sv(K.c,[{id:'st1',name:'STALE CLIENT',at:1}]);return JSON.stringify({cid:localStorage.getItem('pq5_cid')})}catch(e){return JSON.stringify({throw:e.message})}})()`));
  await sleep(8000);
  const lv = path.join(DATA, 'Local Storage', 'leveldb');
  let onDisk = false;
  try { for (const f of fs.readdirSync(lv)) if (f.endsWith('.log') && fs.readFileSync(path.join(lv, f)).indexOf(Buffer.from('STALE-OTHER-CO-XYZ')) >= 0) onDisk = true; } catch (_) {}
  R('تمهيد: ذاكرة قديمة (لا تطابق القاعدة) ثبتت على القرص مع وسم مالك صحيح', onDisk && !w.throw && String(w.cid) === String(st.idA), 'على القرص: ' + onDisk + ' · الوسم: ' + w.cid);
  dbMod.setMany = realSetMany;
  st.unhandled = (st.unhandled || 0) + UNHANDLED.length; writeState(st);
  wc.executeJavaScript(`window.proquote.relaunchApp()`, true).catch(() => {});
  await sleep(8000);
  R('إعادة التشغيل السريعة 2 تُنفَّذ', false, 'لم تُغلق العملية'); summary('COMPANY'); app.exit(1);
}

async function phase7(st) {
  W('--- مرحلة 7: بعد بدءتين سريعتين — لا تراجع ---');
  const flag = fs.existsSync(bootFlagPath(st.idA)) ? fs.readFileSync(bootFlagPath(st.idA), 'utf8') : null;
  R('بدءتان سريعتان متتاليتان (إعادة تشغيل مقصودة) لا تُرجعان نسخة احتياطية قديمة', !hasPreRollback(st.idA) && (flag === null || Number(flag) < 3), 'علم الإقلاع: ' + flag);
  await assertAIntact(st, 'بعد بدءتين سريعتين');
  const stl = parse(await js(`(function(){try{return JSON.stringify({stale:localStorage.getItem('__stale__'),cid:localStorage.getItem('pq5_cid'),bootErr:localStorage.getItem('pq5_boot_err')})}catch(e){return JSON.stringify({throw:e.message})}})()`));
  R('أول تحميل بعد بدء جديد: الذاكرة تُبنى من قاعدة الشركة النشطة ولا يُعتمد ما على القرص (ذاكرة قديمة بوسم صحيح)', stl.stale === null && String(stl.cid) === String(st.idA) && stl.bootErr === null, JSON.stringify(stl));
  await hideLogin();
  // بيانات ERP للشركة أ قبل أخذ النسخ (عبر قناة النظام نفسها)، ونسخة تلقائية حقيقية بعدها —
  // هي أحدث نسخة، فيستعملها التراجع في المرحلة 8 فتُختبر استعادة ERP مع القاعدة
  const eSeed = parse(await erpCall('a_u1', 'branches.save', { code: 'ERPA', name: 'فرع ألف ERP' }));
  const auto = parse(await js(`window.proquote.backup.auto().then(function(r){return JSON.stringify(r)})`));
  // تجهيز سيناريو تراجع حقيقي: نسخة يدوية، ثم بيانات بعدها، ثم علم إقلاع كأنها المحاولة الثالثة
  const bk = path.join(DATA, 'a-backup.pqbak');
  try { fs.unlinkSync(bk); } catch (_) {}
  const b = parse(await js(`window.proquote.backup.create(${q(bk)}).then(function(r){return JSON.stringify(r)})`));
  R('نسخة احتياطية يدوية للشركة أ (لملف خارجي)', b.success === true && fs.existsSync(bk), JSON.stringify(b));
  // +ERP: النسخة — اليدوية والتلقائية — تضم بيانات النظام مضغوطة في ملف واحد
  const eBak = bakErp(bk), eAuto = auto && auto.path ? bakErp(auto.path) : { throw: 'لا نسخة تلقائية' };
  R('نسخة الشركة الاحتياطية (اليدوية والتلقائية) تضم بيانات ERP داخل ملفها الواحد', eSeed.ok === true && eBak.v === 1 && eBak.names.indexOf('فرع ألف ERP') >= 0 && eAuto.v === 1 && eAuto.names.indexOf('فرع ألف ERP') >= 0,
    JSON.stringify({ seed: eSeed.ok ? eSeed.data.name : eSeed.why, manual: eBak.names, auto: eAuto.names || eAuto.throw }));
  await js(`window.proquote.storage.setItem('__after_backup__','1')`);
  // وفي ERP مثلها: فرع يُضاف بعد النسخ — يذهب بالتراجع ويبقى في لقطة ما قبل التراجع
  const eAfter = parse(await erpCall('a_u1', 'branches.save', { code: 'ERPX', name: 'فرع بعد النسخة' }));
  st.erpAfterOk = eAfter.ok === true;
  fs.writeFileSync(bootFlagPath(st.idA), '2');
  st.aBackup = bk; st.phase = 8; st.unhandled = (st.unhandled || 0) + UNHANDLED.length; writeState(st);
  W('إعادة تشغيل بلا خروج نظيف (محاكاة تعثر الإقلاع الثالث)');
  app.relaunch(); app.exit(0);
}

// ============================================================
// المرحلة 8 — تراجع آمن ثم التبديل إلى باء
// ============================================================
async function phase8(st) {
  W('--- مرحلة 8: تراجع تلقائي بعد 3 بدءات معطلة — بلا فقد ---');
  R('التراجع التلقائي يحفظ القاعدة كما كانت أولاً (ملف ما قبل التراجع)', hasPreRollback(st.idA), '');
  const after = await js(`window.proquote.storage.getItem('__after_backup__')`);
  R('التراجع التلقائي يعيد آخر نسخة فعلاً', after === null, '__after_backup__=' + after);
  R('علم الاسترجاع المعلّق يُمسح بعد اكتمال التحميل', companies().isRestorePending() === false, '');
  await assertAIntact(st, 'بعد التراجع');
  await hideLogin();
  // +ERP: بيانات النظام ترجع مع القاعدة إلى ما كان وقت النسخة، وما أُضيف بعدها محفوظ في لقطة ما قبل التراجع
  const e8 = await erpBranches('a_u1');
  R('التراجع التلقائي يعيد بيانات ERP مع قاعدة الشركة: ما كان وقت النسخة عاد وما أُضيف بعدها رُدّ',
    st.erpAfterOk === true && e8.indexOf('الفرع الرئيسي') >= 0 && e8.indexOf('فرع ألف ERP') >= 0 && e8.indexOf('فرع بعد النسخة') < 0, JSON.stringify(e8));
  const pre = fs.readdirSync(coDir()).filter(f => f.indexOf(PRE_ERP(st.idA)) === 0);
  let preNames = null;
  try { preNames = require('../src/main/erp/db').unpack(JSON.parse(fs.readFileSync(path.join(coDir(), pre[0]), 'utf8')).erp.snap).tables.branches.map(x => x.name); } catch (_) {}
  R('قبل التراجع تُحفظ بيانات ERP كما كانت (فلا تُهدر مبيعات ما بعد النسخة)', pre.length === 1 && Array.isArray(preNames) && preNames.indexOf('فرع بعد النسخة') >= 0 && preNames.indexOf('فرع ألف ERP') >= 0,
    JSON.stringify({ files: pre.length, names: preNames }));
  st.phase = 9; st.unhandled = (st.unhandled || 0) + UNHANDLED.length; writeState(st);
  await switchTo(st.idB, '8-to-b');
}

// ============================================================
// المرحلة 9 — الشركة باء: حذف الكل لا يعود + استعادة نسخة شركة أخرى محمية
// ============================================================
async function phase9(st) {
  W('--- مرحلة 9: «' + N_B + '» — حذف الكل والاستعادة المحمية ---');
  const m0 = parse(await js(MEM(A_MARK)));
  R('بيانات الشركة باء سليمة بعد التبديل (اكتُتبت في المرة السابقة)', m0.docName === N_B_DOC && names(m0.clients).indexOf('عميل باء الأول') >= 0, JSON.stringify({ doc: m0.docName, clients: names(m0.clients) }));
  // للشركة باء فرع من نظامها (عبر القناة نفسها): «حذف الكل» لا يمسه — قاعدة ERP مستقلة كما يذكر حوار الحذف
  const eB = parse(await erpCall(null, 'branches.save', { code: 'ERPB', name: 'فرع باء ERP' }));
  // حذف الكل: من الذاكرة ومن القاعدة (يعيد تحميل الصفحة)
  await jsReload(`(function(){try{doRstAll();return 1}catch(e){return 'THROW:'+e.message}})()`);
  const m1 = parse(await js(MEM(A_MARK)));
  const dbC = await js(`window.proquote.storage.getItem('pq5_c')`);
  const dbN = await js(`window.proquote.storage.getItem('pq5_nt')`);
  R('«حذف الكل» يمسح الذاكرة', m1.clients.length === 0 && m1.docName === '', JSON.stringify({ clients: (m1.clients || []).length, doc: m1.docName }));
  R('«حذف الكل» يمسح قاعدة الشركة فعلاً — فلا تعود البيانات المحذوفة بعد التبديل', dbC === null && dbN === null, 'pq5_c=' + dbC + ' pq5_nt=' + dbN);
  const eKeep = await erpBranches(null);
  R('«حذف الكل» لا يمس بيانات ERP (قاعدة مستقلة — كما يذكر حوار الحذف)', eB.ok === true && eKeep.indexOf('فرع باء ERP') >= 0, JSON.stringify(eKeep));
  // نسخة شركة أخرى: تُرفض حتى كتابة اسم الشركة الحالية
  const fr = parse(await js(`(async function(){try{pqForeignRestoreConfirm({backupCompany:'شركة ألف',currentCompany:document.getElementById('sbCompany').textContent});await new Promise(function(r){setTimeout(r,250)});
var out={shown:document.getElementById('mPqPrompt').classList.contains('show'),hint:document.getElementById('pqPromptHint').textContent};
document.getElementById('pqPromptInput').value='اسم خاطئ';pqPromptOk();await new Promise(function(r){setTimeout(r,500)});
out.c=localStorage.getItem('pq5_c');out.toast=(document.getElementById('TC')||{}).textContent||'';return JSON.stringify(out)}catch(e){return JSON.stringify({throw:e.message})}})()`));
  R('استعادة نسخة تخص شركة أخرى تُرفض دون كتابة اسم الشركة الحالية حرفياً', fr.shown === true && String(fr.hint).indexOf('شركة ألف') >= 0 && fr.c === null && String(fr.toast).indexOf('غير مطابق') >= 0, JSON.stringify(fr));
  const rj = parse(await js(`window.proquote.backup.restore(${q(st.aBackup)}).then(function(r){return JSON.stringify(r)})`));
  R('الخلفية نفسها ترفض نسخة شركة أخرى (حتى لو تجاوز أحدهم الواجهة)', rj.success === false && rj.foreign === true && (rj.backupCompany || '') === N_A, JSON.stringify(rj));
  // بالتأكيد الصريح (force) تُستعاد — ثم يُعاد تحميل الذاكرة من القاعدة
  const ok = parse(await js(`window.proquote.backup.restore(${q(st.aBackup)},{force:true}).then(function(r){return JSON.stringify(r)})`));
  R('بالتأكيد الصريح تُستعاد النسخة', ok.success === true && ok.keyCount > 0, JSON.stringify(ok));
  await jsReload(`(async function(){try{pqFinishRestore(${Number(ok.keyCount) || 0});return 1}catch(e){return 'THROW:'+e.message}})()`);
  const m2 = parse(await js(MEM([])));
  R('بعد الاستعادة تُملأ الذاكرة من القاعدة المستعادة (لا بمسح يدوي)', m2.docName === N_A_DOC && m2.clients.length === 2 && m2.bootErr === null, JSON.stringify({ doc: m2.docName, clients: (m2.clients || []).length, bootErr: m2.bootErr }));
  // +ERP: النسخة المستعادة تحمل بيانات نظام الشركة أ — فتحل محل بيانات النظام في الشركة الحالية مع بياناتها العامة
  // (ومستخدمو الشركة أ وأدوارهم في النظام عادوا معها: الجلسة تُفتح بمديرهم المستعاد)
  const e9 = await erpBranches('a_u1');
  R('استعادة نسخة بتأكيد صريح تعيد بيانات ERP مع بيانات الشركة: فرع النسخة يعود وفرع الشركة الحالية يذهب', e9.indexOf('فرع ألف ERP') >= 0 && e9.indexOf('فرع باء ERP') < 0, JSON.stringify(e9));
  R('لا أخطاء غير معالجة في كل الإطلاقات التسع', (st.unhandled || 0) + UNHANDLED.length === 0, 'عددها: ' + ((st.unhandled || 0) + UNHANDLED.length));
  const f = summary('COMPANY');
  try { fs.rmSync(STATE, { force: true }); } catch (_) {}
  app.exit(f ? 1 : 0);
}

// ============================================================
// سيرفر سحابة محلي وهمي (يتجاهل الفلتر عمداً — كخادم قديم)
// ============================================================
async function startMockCloud(rows) {
  const seen = { get: [], post: [], postBody: [] };
  const srv = http.createServer((req, res) => {
    const cors = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS', 'Access-Control-Allow-Private-Network': 'true' };
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
    if (req.method === 'POST') {
      let b = ''; req.on('data', c => { b += c; }); req.on('end', () => { seen.post.push(req.url); seen.postBody.push(b); res.writeHead(201, cors); res.end('{"success":true}'); });
      return;
    }
    seen.get.push(req.url);
    res.writeHead(200, cors); res.end(JSON.stringify(rows));
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  return { srv, seen, port: srv.address().port };
}
function stopMockCloud(m) { try { m.srv.close(); } catch (_) {} }

// ============================================================
// --quick : فحص مركّز لبطاقة الشركة الجديدة مباشرة بعد إنشائها (تشخيص فقط)
// ============================================================
async function runQuick() {
  isolate(true);
  try { fs.unlinkSync(RESULT); } catch (_) {}
  await harness();
  await seedA();
  const idB = await js(`(async function(){try{openCompM();document.getElementById('compName').value=${q(N_B)};await cfComp();var l=await window.proquote.companies.list();var b=l.find(function(x){return x.name===${q(N_B)}});return b?b.id:0}catch(e){return 'THROW:'+e.message}})()`);
  const i1 = parse(await js(`window.proquote.companies.inspect(${idB}).then(function(x){return JSON.stringify(x)})`));
  await js(`(async function(){try{await window.__pqSyncNow(true);go('company');return 1}catch(e){return 'THROW:'+e.message}})()`);
  await sleep(900);
  await shot('quick-cards');
  const i2 = parse(await js(`window.proquote.companies.inspect(${idB}).then(function(x){return JSON.stringify(x)})`));
  const cb = String(await cardText(N_B)), ca = String(await cardText(N_A));
  logf('QUICK inspect-early: ' + JSON.stringify(i1));
  logf('QUICK inspect-late : ' + JSON.stringify(i2));
  logf('QUICK card A: ' + ca);
  logf('QUICK card B: ' + cb);
  logf('QUICK RESULT: ' + (i1.docName === N_B && i2.docName === N_B && cb.indexOf('غير محدد') < 0 && cb.indexOf(N_A_DOC) < 0 ? 'OK' : 'MISMATCH'));
  app.exit(0);
}

// نص بطاقة شركة داخل قسم الشركة كما يقرأه المستخدم ('' إن لم توجد بطاقتها)
function cardText(name) {
  return js(`(function(){var cs=document.querySelectorAll('#compList .sc');for(var i=0;i<cs.length;i++){if((cs[i].innerText||'').indexOf(${q(name)})>=0)return cs[i].innerText.replace(/\\s+/g,' ')}return ''})()`);
}

// بذر بيانات مميزة للشركة أ (المرحلة 1 والفحص المركّز)
async function seedA() {
  await js(`(function(){try{
var s=ls();s.companyName=${q(N_A_DOC)};s.taxNumber='TAX-AAA-111';s.stampOffY=77;s.countryCode='966';sv(K.s,s);
sv(K.c,[{id:'a_c1',name:'عميل ألف الأول',phone:'0100000001',code:'CL-A001',at:1},{id:'a_c2',name:'عميل ألف الثاني',phone:'0100000002',code:'CL-A002',at:2}]);
sv(K.p,[{id:'a_p1',code:'A-001',name:'منتج ألف',price:10,unit:'قطعة',at:1}]);
sv(K.q,[{id:'a_q1',number:'QT-1001',clientName:'عميل ألف الأول',items:[],total:10,status:'draft',date:'2026-12-01',at:1}]);
sv(K.nt,[{id:'a_n1',text:'ملاحظة ألف السرية',at:1}]);
localStorage.setItem(K.n,'5001');localStorage.setItem('__a_only__','marker-A');
sv(K.usr,[{id:'a_u1',username:'alfmgr',name:'مدير ألف',role:'manager',active:true,salt:'s',pinHash:'h'}]);
return 1}catch(e){return 'THROW:'+e.message}})()`);
  const rn = await js(`(async function(){try{var PQ=window.proquote;var r=await PQ.companies.rename(1,${q(N_A)});await PQ.storage.setItem('ei_profiles_v1',JSON.stringify([{id:'a_ei1',label:'منظمة ألف',authorityId:'generic',env:'pre'}]));return !!(r&&r.ok)}catch(e){return 'THROW:'+e.message}})()`);
  return rn;
}

// ============================================================
// --diag : فحص الإقلاع فقط
// ============================================================
async function runDiag() {
  isolate(true);
  W('--- فحص الإقلاع (بيانات معزولة) ---');
  await harness();
  await sleep(1200);
  const flagAt3 = fs.readdirSync(DATA).some(f => /^_boot-c\d+\.flag$/.test(f));
  await sleep(9000);
  const flagAt13 = fs.readdirSync(DATA).some(f => /^_boot-c\d+\.flag$/.test(f));
  const cur = companies().active();
  const baks = cur ? backupsOf('c' + cur.id) : [];
  R('الإقلاع: لا خطأ غير معالج يوقف خطوات البدء', UNHANDLED.length === 0, UNHANDLED.join(' | ') || 'نظيف');
  R('حارس الإقلاع يعمل ويُمسح علمه بعد نجاح البدء', flagAt3 && !flagAt13, 'علم عند 3 ثوانٍ: ' + flagAt3 + ' · عند 13 ثانية: ' + flagAt13);
  R('نسخة تلقائية تُنشأ للشركة النشطة بعد 8 ثوانٍ من البدء', baks.length > 0, 'الشركة: ' + (cur && cur.name) + ' · نسخ: ' + baks.length);
  const f = summary('COMPANY-DIAG');
  app.exit(f ? 1 : 0);
}
function backupsOf(cFile) {
  const d = path.join(DATA, 'companies', cFile + '.backups');
  try { return fs.readdirSync(d).filter(f => f.endsWith('.pqbak')).sort(); } catch (_) { return []; }
}

// ============================================================
// الفحص الكامل: كل إطلاقة تستأنف مرحلتها من الحالة المحفوظة
// ============================================================
const PHASES = { 1: phase1, 2: phase2, 3: phase3, 4: phase4, 5: phase5, 6: phase6, 7: phase7, 8: phase8, 9: phase9 };
async function runPhase() {
  const fresh = !fs.existsSync(STATE);
  isolate(fresh);
  const st = readState();
  writeState(st);
  await harness();
  W('--- إطلاقة: مرحلة ' + st.phase + ' ---');
  const fn = PHASES[st.phase];
  if (!fn) { R('مرحلة معروفة', false, 'phase=' + st.phase); summary('COMPANY'); return app.exit(1); }
  await fn(st);
}

if (QUICK) runQuick().catch((e) => { logf('QUICK-THROW: ' + (e && e.stack || e)); app.exit(1); });
else if (DIAG) runDiag().catch((e) => { W('DIAG-THROW: ' + (e && e.stack || e)); summary('COMPANY-DIAG'); app.exit(1); });
else runPhase().catch((e) => { W('PHASE-THROW: ' + (e && e.stack || e)); const f = summary('COMPANY'); app.exit(1); });

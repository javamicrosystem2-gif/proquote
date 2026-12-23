// ============================================================
// ProQuote — فحص «نسخة واحدة» (قفل المثيل الواحد) بإطلاقات حقيقية
// تشغيل: npx electron shoot/verify-single.js
// الفاحص هو نقطة الدخول ويعمل بثلاثة أدوار عبر إعادة تشغيل حقيقية:
//   1) يحمّل main.js الحقيقي في مجلد بيانات معزول (النسخة العاملة)، ثم يشغّل
//      نسخاً ثانية بنفس المجلد: يجب أن تنقطع وتُظهر نافذته فقط (وإن كانت مخفية)
//   2) إعادة تشغيل بمسار البرنامج نفسه (تحرير القفل ثم relaunch) فتبدأ النسخة الجديدة
//   3) إعادة تشغيل بلا تحرير القفل (أسوأ حالة) فتبدأ رغم ذلك بعد مهلة قصيرة
//   4) إطلاقان في اللحظة نفسها: نسخة واحدة فقط تبقى
// لا يُلمس مجلد بيانات المستخدم إطلاقاً. النتيجة: TEMP/pq-verify-single.txt
// ============================================================
'use strict';
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');

const T = os.tmpdir();
const DATA = path.join(T, 'pq-verify-single-data');
const STATE = path.join(DATA, '_probe-state.json');
const RESULT = path.join(T, 'pq-verify-single.txt');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const q = JSON.stringify;
const APP_DIR = path.join(__dirname, '..');

function W(s) { try { fs.appendFileSync(RESULT, s + '\n', 'utf8'); } catch (_) {} console.log(s); }
function R(name, ok, extra) { W((ok ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : '')); }
function summary(tag) {
  let all = ''; try { all = fs.readFileSync(RESULT, 'utf8'); } catch (_) {}
  const p = (all.match(/^PASS /gm) || []).length, f = (all.match(/^FAIL /gm) || []).length;
  W('===== SINGLE: ' + tag + ': ' + p + ' PASS / ' + f + ' FAIL =====');
  return f;
}
const readState = () => { try { return JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch (_) { return { phase: 1 }; } };
const writeState = (st) => { try { fs.writeFileSync(STATE, JSON.stringify(st)); } catch (_) {} };

const phase = readState().phase;
if (phase === 1) { try { fs.rmSync(DATA, { recursive: true, force: true }); } catch (_) {} try { fs.unlinkSync(RESULT); } catch (_) {} }
fs.mkdirSync(DATA, { recursive: true });
app.setPath('userData', DATA);
const st = { phase };
if (phase === 1) writeState(st);

const UNHANDLED = [];
process.on('unhandledRejection', (e) => UNHANDLED.push(String(e && e.message || e)));
process.on('uncaughtException', (e) => UNHANDLED.push('uncaught: ' + String(e && e.message || e)));

// عدد مرات طلب القفل: 1 = فوراً، أكثر = بعد انتظار صاحب القفل السابق
let lockCalls = 0;
const _reqLock = app.requestSingleInstanceLock.bind(app);
app.requestSingleInstanceLock = function () { lockCalls++; return _reqLock(); };

// تشغيل نسخة أخرى من البرنامج نفسه على مجلد البيانات المعزول نفسه
function spawnOther() {
  return spawn(process.execPath, [APP_DIR], { env: Object.assign({}, process.env, { PQTEST_USERDATA: DATA }), stdio: 'ignore', windowsHide: true });
}
const waitExit = (child, ms) => new Promise((r) => {
  let done = false;
  const end = (v) => { if (!done) { done = true; r(v); } };
  child.on('exit', (code) => end(code));
  child.on('error', () => end('spawn-error'));
  setTimeout(() => end('timeout'), ms);
});

async function runPrimary(myPhase, nextPhase) {
  const t0 = Date.now();
  require('../src/main/main.js');
  await app.whenReady();
  const bootMs = Date.now() - t0;
  const win = BrowserWindow.getAllWindows()[0];
  await new Promise(r => win.webContents.once('did-finish-load', r));
  await sleep(1500);
  const held = app.hasSingleInstanceLock();
  R('النسخة الأولى تحمل القفل وتفتح نافذتها', held === true && win.isVisible() === true, 'قفل=' + held + ' · ظاهرة=' + win.isVisible() + ' · طلبات القفل ' + lockCalls + ' · بدء ' + bootMs + ' ملّي');

  if (myPhase === 1) {
    let notified = 0;
    app.on('second-instance', () => { notified++; });
    // 1) نسخة ثانية والنافذة ظاهرة: تنقطع وحدها ولا نافذة ثانية
    const t1 = Date.now();
    const b = spawnOther();
    const codeB = await waitExit(b, 15000);
    await sleep(600);
    R('نسخة ثانية على مجلد البيانات نفسه تنقطع من تلقاء نفسها', codeB !== 'timeout' && codeB !== 'spawn-error', 'خرجت بـ' + codeB + ' بعد ' + (Date.now() - t1) + ' ملّي');
    R('النسخة الأولى تبقى وحدها (بنفس القفل ونافذة واحدة) ويصلها طلب إظهار نافذتها', notified >= 1 && app.hasSingleInstanceLock() === true && BrowserWindow.getAllWindows().length === 1, 'طلبات=' + notified + ' · نوافذ=' + BrowserWindow.getAllWindows().length + ' · القفل=' + app.hasSingleInstanceLock());
    // 2) النسخة العاملة نافذتها مخفية (كأن أول عرض تعثر): النسخة الثانية تنقطع ونافذتها تُظهر
    win.hide();
    const hiddenBefore = win.isVisible() === false;
    const c = spawnOther();
    const codeC = await waitExit(c, 15000);
    await sleep(800);
    R('نافذة النسخة العاملة كانت مخفية فتُظهر عند تشغيل نسخة ثانية', hiddenBefore && codeC !== 'timeout' && win.isVisible() === true, 'كانت مخفية=' + hiddenBefore + ' · الثانية خرجت بـ' + codeC + ' · ظاهرة الآن=' + win.isVisible());

    // 3) إعادة التشغيل بمسار البرنامج نفسه (تبديل الشركة): تحرير القفل ثم relaunch
    st.phase = 2; st.boot1 = bootMs; writeState(st);
    win.webContents.executeJavaScript(`window.proquote.relaunchApp()`, true).catch(() => {});
    await sleep(10000);
    R('إعادة التشغيل بمسار البرنامج تُنفَّذ', false, 'لم تُغلق العملية'); summary('SINGLE'); app.exit(1);
  }

  if (myPhase === 2) {
    R('النسخة الجديدة بعد إعادة تشغيل البرنامج تأخذ القفل فوراً وتُظهر نافذتها', held === true && lockCalls === 1 && win.isVisible() === true, 'طلبات القفل ' + lockCalls + ' · بدء ' + bootMs + ' ملّي (كان ' + (readState().boot1 || 0) + ')');
    // 4) أسوأ حالة: إعادة تشغيل بلا تحرير القفل (متصلٌّ نسي التحرير)
    st.phase = 3; st.boot2 = bootMs; writeState(st);
    app.relaunch();
    app.exit(0);
  }

  if (myPhase === 3) {
    R('إعادة تشغيل بلا تحرير القفل: النسخة الجديدة تبدأ أيضاً بعد مهلة قصيرة', held === true && win.isVisible() === true && lockCalls <= 3, 'طلبات القفل ' + lockCalls + ' · بدء ' + bootMs + ' ملّي (السابقة ' + (readState().boot2 || 0) + ')');
    st.phase = 4; writeState(st);
    // إعادة تشغيل إلى مرحلة «إطلاقان معاً» (منسِّق بلا main.js حتى لا يمسك القفل)
    app.relaunch();
    app.exit(0);
  }
}

async function runRace() {
  // 5) إطلاقان في اللحظة نفسها على مجلد واحد: نسخة واحدة فقط تبقى
  await app.whenReady();
  const a = spawnOther(), b = spawnOther();
  // الحكم بحالة خروج العملية نفسها (exitCode) لا بفتح رقمها: جسم عملية خرجة قد يبقى مفتوحاً لحظة
  // فيُحسب حيّاً. الخاسر يخرج عادة خلال 3–6 ثوانٍ وقد يطول تحت الحمل (إقلاع فاحص آخر معه)،
  // فالمهلة 30 ثانية: بقاء الاثنتين بعدها هو العطل، وزمن خروج كل منهما يُسجَّل
  const out = { a: null, b: null };
  const t0 = Date.now();
  a.on('exit', (code) => { out.a = { code, at: Date.now() - t0 }; });
  b.on('exit', (code) => { out.b = { code, at: Date.now() - t0 }; });
  const running = (p) => p.exitCode === null && p.signalCode === null;
  while (Date.now() - t0 < 30000 && running(a) && running(b)) await sleep(250);
  await sleep(1500); // مهلة قصيرة: هل تتبع الثانية الأولى بالخروج؟
  const st = (x, p) => running(p) ? 'حيّة' : 'خرجت ' + p.exitCode + ' بعد ' + ((x && x.at) || '?') + ' ملّي';
  const n = (running(a) ? 1 : 0) + (running(b) ? 1 : 0);
  const loser = running(a) ? out.b : out.a;
  R('إطلاقان في اللحظة نفسها: تبقى نسخة واحدة فقط', n === 1 && !!loser && loser.code === 0, 'أحياء=' + n + ' · أ=' + st(out.a, a) + ' · ب=' + st(out.b, b));
  try { a.kill(); } catch (_) {}
  try { b.kill(); } catch (_) {}
  R('لا أخطاء غير معالجة', UNHANDLED.length === 0, 'عددها: ' + UNHANDLED.length + (UNHANDLED.length ? ' — ' + UNHANDLED[0] : ''));
  await sleep(500);
  try { fs.rmSync(DATA, { recursive: true, force: true }); } catch (_) {}
  summary('SINGLE');
  app.exit(0);
}

if (phase === 4) runRace();
else runPrimary(phase).catch((e) => { R('انقطع الفاحص: ' + (e && e.message), false); summary('SINGLE'); app.exit(1); });

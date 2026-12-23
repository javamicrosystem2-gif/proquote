// ============================================================
// ProQuote — فحص حد محاولات تسجيل الدخول وتجزئة الرمز البديلة
// يشغّل مستقلاً على مجلد معزول: npx electron shoot/verify-login.js
// النتائج: TEMP/pq-verify-login.txt  — الرمز لا يُطبع ولا يُسجَّل في أي ملف
// ============================================================
'use strict';
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');

const RESULT = path.join(os.tmpdir(), 'pq-verify-login.txt');
const J = (x) => JSON.stringify(x);
function W(s) { try { fs.writeFileSync(RESULT, s, 'utf8'); } catch (_) {} }
function isolate() {
  const dir = path.join(os.tmpdir(), 'pq-verify-login-data');
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {}
  fs.mkdirSync(dir, { recursive: true });
  app.setPath('userData', dir);
}

const PIN_OK = '2468', PIN_BAD = '0000';
const sha = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');
const LOCK_AR = 'محاولات دخول كثيرة — أُوقف الدخول مؤقتاً لهذا المستخدم. انتظر بضع دقائق ثم أعد المحاولة';
const WRONG_AR = 'الرمز السري غير صحيح';
const NOUSER_AR = 'اسم المستخدم غير موجود';

async function run() {
  const out = [];
  const log = (s) => { out.push(s); W(out.join('\n')); };
  const A = (cond, msg) => { if (!cond) throw new Error(msg || 'لم يتحقق الشرط'); };
  const T = async (name, fn) => { try { const x = await fn(); log('✅ ' + name + (x ? ' — ' + x : '')); } catch (e) { log('✗ ' + name + ' — ' + (e && e.message ? String(e.message).slice(0, 600) : String(e))); } };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  try { require('../src/main/bootstore').registerIpc(); } catch (e) { log('bootstore ' + e.message); }
  try { require('../src/main/docblobs').registerIpc(); } catch (e) { log('docblobs ' + e.message); }
  const throttle = require('../src/main/login-throttle');
  // القناة كما يسجلها main.js (هنا لا يُحمَّل main.js كاملاً)
  ipcMain.handle('auth:throttle', (_evt, action, name) => throttle.call(action, name));
  require('../src/main/db').getItem('pq5_usr');
  let win = null;

  // ---------- الخلفية ----------
  const realNow = Date.now;
  let shifted = 0;
  const advance = (ms) => { shifted = ms; Date.now = () => realNow() + shifted; };
  const unshift = () => { shifted = 0; Date.now = realNow; };
  try {
    await T('التسجيل: main.js يسجل قناة الحد والجسر يعرض loginThrottle (لا قناة عامة للرمز)', async () => {
      const main = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'main.js'), 'utf8');
      const pre = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'preload.js'), 'utf8');
      A(/ipcMain\.handle\('auth:throttle', \(_evt, action, name\) => require\('\.\/login-throttle'\)\.call\(action, name\)\)/.test(main), 'main.js handler missing');
      A(/loginThrottle: \(action, name\) => ipcRenderer\.invoke\('auth:throttle', action, name\)/.test(pre), 'preload bridge missing');
      return 'auth:throttle';
    });
    await T('الحد: أربع محاولات فاشلة لا توقف، والخامسة توقف خمس دقائق', async () => {
      throttle.reset();
      const r = [];
      for (let i = 0; i < 4; i++) r.push(throttle.call('fail', 'alice'));
      A(r.every(x => x.locked === false) && r.map(x => x.left).join() === '4,3,2,1', J(r));
      const l = throttle.call('fail', 'alice');
      A(l.locked === true && l.retryIn > 285 && l.retryIn <= 300, 'lock ' + J(l));
      const c = throttle.call('check', 'alice');
      A(c.locked === true && c.retryIn <= 300, 'check ' + J(c));
      return 'أُوقف لـ ' + l.retryIn + ' ثانية';
    });
    await T('الحد: كل اسم مستقل، والاسم يُوحَّد (مسافات وحروف كبيرة)، والنجاح يمسح عدّاده', async () => {
      throttle.reset();
      for (let i = 0; i < 5; i++) throttle.call('fail', 'bob');
      A(throttle.call('check', 'carol').locked === false, 'carol locked by bob');
      A(throttle.call('check', '  BOB ').locked === true, 'bob not locked after normalization');
      const ok = throttle.call('ok', 'Bob ');
      A(ok.locked === false && ok.left === 5, 'after ok ' + J(ok));
      return '';
    });
    await T('الحد: الحالة تُحفظ على الجهاز وتبقى بعد إعادة القراءة (لا تضيع بإعادة التشغيل) — وفي الملف أسماء وأوقات فقط', async () => {
      throttle.reset();
      for (let i = 0; i < 5; i++) throttle.call('fail', 'dave');
      const f = path.join(app.getPath('userData'), throttle.FILE);
      A(fs.existsSync(f), 'state file not written');
      throttle.reset(); // كما بعد إعادة تشغيل البرنامج: الذاكرة فارغة وتُقرأ من الملف
      const c = throttle.call('check', 'dave');
      A(c.locked === true, 'lock lost after reload: ' + J(c));
      const o = JSON.parse(fs.readFileSync(f, 'utf8'));
      const fields = new Set(); for (const k of Object.keys(o)) for (const x of Object.keys(o[k])) fields.add(x);
      A([...fields].sort().join() === 'f,l', 'fields ' + [...fields].join());
      A(!/pin|hash|pass/i.test(fs.readFileSync(f, 'utf8')), 'suspicious content');
      throttle.call('ok', 'dave');
      return 'ملف ' + throttle.FILE;
    });
    await T('الحد: بعد انتهاء الإيقاف يعود الدخول ويبدأ العد من جديد، والمحاولات تُنسى بعد عشر دقائق، وإيقاف «بعيد المنال» (ساعة رجعت) لا يبقى', async () => {
      throttle.reset();
      for (let i = 0; i < 5; i++) throttle.call('fail', 'erin');
      advance(5 * 60 * 1000 + 2000);
      const c1 = throttle.call('check', 'erin');
      A(c1.locked === false && c1.left === 5, 'after lock: ' + J(c1));
      unshift();
      throttle.reset();
      for (let i = 0; i < 4; i++) throttle.call('fail', 'frank');
      advance(10 * 60 * 1000 + 2000);
      const c2 = throttle.call('check', 'frank');
      A(c2.locked === false && c2.left === 5, 'after window: ' + J(c2));
      unshift();
      throttle.reset();
      for (let i = 0; i < 5; i++) throttle.call('fail', 'grace');
      const f = path.join(app.getPath('userData'), throttle.FILE);
      const o = JSON.parse(fs.readFileSync(f, 'utf8')); o.grace.l = realNow() + 365 * 24 * 3600 * 1000; fs.writeFileSync(f, JSON.stringify(o), 'utf8');
      throttle.reset();
      A(throttle.call('check', 'grace').locked === false, 'far-future lock kept');
      throttle.call('ok', 'grace');
      return '5 دقائق الإيقاف و10 دقائق النافذة';
    });
    await T('الحد: ملف تالف أو أمر غير معروف أو اسم فارغ لا يوقف الدخول (خطأ في الحد يفتح الطريق لا يغلقه) ولا يبقى ملف مؤقت', async () => {
      const f = path.join(app.getPath('userData'), throttle.FILE);
      fs.writeFileSync(f, '{not json', 'utf8');
      throttle.reset();
      const c1 = throttle.call('check', 'anyone'), c2 = throttle.call('bogus', 'anyone'), c3 = throttle.call('check', ''), c4 = throttle.call('fail', null);
      A(c1.locked === false && c2.locked === false && c3.locked === false && c4.locked === false, J([c1, c2, c3, c4]));
      for (let i = 0; i < 5; i++) throttle.call('fail', 'x');
      fs.writeFileSync(f, 'x', 'utf8'); throttle.reset();
      A(throttle.call('check', 'x').locked === false, 'unreadable state must not lock');
      const r = throttle.call('fail', 'y');
      A(r.locked === false && !fs.existsSync(f + '.tmp') && JSON.parse(fs.readFileSync(f, 'utf8')).y.f.length === 1, 'state after corrupt: ' + J(r));
      throttle.call('ok', 'y');
      return '';
    });
    await T('تجزئة الرمز: البديل المحلي في صفحة البرنامج يطابق مكتبة Node على عينات عربية ورموز خاصة وأطوال حدية', async () => {
      const html = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'index.html'), 'utf8');
      const m = /function _usrSha\(str\)\{[\s\S]*?\n(?=function _usrHash\()/.exec(html);
      A(!!m, 'function _usrSha not found in index.html');
      A(!/res\('f'\+h\.toString\(16\)\)/.test(html), 'weak fallback still present');
      const fn = new Function('str', m[0] + ';return _usrSha(str);');
      const samples = ['', 'abc', 'مرحبا', 's1' + PIN_OK, '😀 emoji', 'a'.repeat(55), 'a'.repeat(56), 'a'.repeat(63), 'a'.repeat(64), 'a'.repeat(65), 'a'.repeat(119), 'a'.repeat(128), 'x'.repeat(1000), 'تم ✓', '\ud800lone'];
      const bad = samples.filter(s => fn(s) !== sha(s));
      A(bad.length === 0, 'mismatch count ' + bad.length);
      return samples.length + ' عينات مطابقة';
    });

    // ---------- الواجهة: شاشة الدخول الحقيقية ----------
    win = new BrowserWindow({ width: 1200, height: 800, show: false, webPreferences: { preload: path.join(__dirname, '..', 'src', 'main', 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false, spellcheck: false } });
    const wc = win.webContents;
    const errors = [];
    // (القنوات التي يسجلها main.js وليست في هذا الفحص المستقل — كالترخيص والطابعات — ليست أخطاء برنامج)
    wc.on('console-message', (_e, level, message) => { if (level >= 2 && !/Deprecation|Electron Security Warning|favicon|Autofill|ERR_FILE_NOT_FOUND|No handler registered|invoking remote method/.test(message)) errors.push(String(message).slice(0, 300)); });
    const js = (c) => wc.executeJavaScript(c, true);
    await wc.loadFile(path.join(__dirname, '..', 'src', 'renderer', 'index.html'));
    await sleep(3800);
    throttle.reset();
    await js('localStorage.removeItem("pq5_nmig"); sv("pq5_usr", ' + JSON.stringify([{ id: 'u1', name: 'مدير الفحص', username: 'mgr', role: 'manager', active: true, salt: 's1', pinHash: sha('s1' + PIN_OK), perms: { dash: 'edit' }, at: 1 }]) + '); usrBoot(); true');
    await sleep(500);
    // محاولة دخول من الشاشة نفسها (بلا مكتبة التشفير إن طُلب ذلك) — ويعيد نص رسالتها
    const attempt = async (user, pin, noSubtle) => {
      const pre = noSubtle ? 'Object.defineProperty(window.crypto, "subtle", { value: undefined, configurable: true });' : '';
      const post = noSubtle ? 'delete window.crypto.subtle;' : '';
      const e = await js('(async function(){ ' + pre + ' try { document.getElementById("loginU").value = ' + JSON.stringify(user) + '; document.getElementById("loginP").value = ' + JSON.stringify(pin) + '; await loginTry(); } finally { ' + post + ' } return (document.getElementById("loginErr") || {}).textContent || ""; })()');
      await sleep(150);
      return e;
    };
    const logged = () => js('!!(typeof _usrCur !== "undefined" && _usrCur && _usrCur.id)');
    const state = async (u) => JSON.parse(await js('window.proquote.loginThrottle("check", ' + JSON.stringify(u) + ').then(function (x) { return JSON.stringify(x); })'));
    await T('شاشة الدخول: أربعة أخطاء تظهر «الرمز السري غير صحيح»، والخامس يوقف ويعلن ذلك — والرمز الصحيح لا ينفع أثناء الإيقاف', async () => {
      throttle.reset(); throttle.call('ok', 'mgr');
      const errs = [];
      for (let i = 0; i < 4; i++) errs.push(await attempt('mgr', PIN_BAD));
      A(errs.every(x => x === WRONG_AR), 'first four: ' + J(errs));
      const fifth = await attempt('mgr', PIN_BAD);
      A(fifth === LOCK_AR, 'fifth: ' + J(fifth));
      const st = await state('mgr');
      A(st.locked === true, 'state ' + J(st));
      const good = await attempt('mgr', PIN_OK);
      A(good === LOCK_AR && !(await logged()), 'correct pin while locked: ' + J(good));
      return 'بقي ' + st.retryIn + ' ثانية';
    });
    await T('شاشة الدخول: بعد انتهاء الإيقاف يدخل بالرمز الصحيح ويُمسى باسمه، وعدّاد المحاولات يبدأ من جديد', async () => {
      advance(5 * 60 * 1000 + 2000); // الساعة تمضي ولا ترجع (بعد الآن إلى نهاية التجربة): الإيقاف انتهى فعلاً
      const e = await attempt('mgr', PIN_OK);
      A(e === '' && (await logged()), 'not logged in after lock expiry: ' + J(e));
      const st = await state('mgr');
      A(st.locked === false && st.left === 5, 'state ' + J(st));
      const nm = await js('document.getElementById("usrBarName").textContent');
      A(nm === 'مدير الفحص', 'bar name ' + J(nm));
      await js('usrLogout(); true');
      return 'عداد جديد: ' + st.left + ' محاولات';
    });
    await T('شاشة الدخول: اسم مستخدم غير موجود يُعدّ محاولة فاشلة، وبعد خمسة يُوقف كغيره', async () => {
      throttle.reset();
      const errs = [];
      for (let i = 0; i < 4; i++) errs.push(await attempt('ghost', PIN_OK));
      A(errs.every(x => x === NOUSER_AR), J(errs));
      const l = await attempt('ghost', PIN_OK);
      A(l === LOCK_AR, 'fifth ghost: ' + J(l));
      throttle.call('ok', 'ghost');
      return '';
    });
    await T('شاشة الدخول: بلا مكتبة التشفير في الصفحة يعطي البديل المحلي التجزئة نفسها — فيُرفض الرمز الخطأ ويدخل الصحيح', async () => {
      const same = await js('(async function(){ Object.defineProperty(window.crypto, "subtle", { value: undefined, configurable: true }); try { return JSON.stringify({ sw: typeof window.crypto.subtle, a: await _usrHash("s1" + ' + JSON.stringify(PIN_OK) + '), b: await _usrHash("تم ✓😀") }); } finally { delete window.crypto.subtle; } return ""; })()');
      const o = JSON.parse(same);
      A(o.sw === 'undefined' && o.a === sha('s1' + PIN_OK) && o.b === sha('تم ✓😀'), 'fallback differs ' + J({ sw: o.sw, eq: o.a === sha('s1' + PIN_OK) }));
      throttle.reset();
      const bad = await attempt('mgr', PIN_BAD, true);
      A(bad === WRONG_AR, 'fallback wrong pin: ' + J(bad));
      throttle.reset(); throttle.call('ok', 'mgr');
      const okE = await attempt('mgr', PIN_OK, true);
      A(okE === '' && (await logged()), 'fallback login: ' + J(okE));
      await js('usrLogout(); true');
      return 'دخل بالبديل المحلي';
    });
    await T('رسالة الإيقاف لها نص إنجليزي في القاموس، وبلا أخطاء في الكونسول', async () => {
      const en = await js('(window.__I18N_DICT && window.__I18N_DICT.en && window.__I18N_DICT.en[' + JSON.stringify(LOCK_AR) + ']) || ""');
      A(/Too many sign-in attempts/.test(en), 'english: ' + J(en));
      A(errors.length === 0, 'console: ' + errors.slice(0, 4).join(' | ').slice(0, 500));
      return en;
    });
  } finally {
    Date.now = realNow;
    try { if (win) win.destroy(); } catch (_) {}
    try { require('../src/main/erp').shutdown(); } catch (_) {}
  }
  log('===== VERIFY LOGIN: ' + out.filter(l => l.startsWith('✅')).length + ' PASS / ' + out.filter(l => l.startsWith('✗')).length + ' FAIL =====');
  return out.some(l => l.startsWith('✗')) ? 1 : 0;
}

app.whenReady().then(async () => {
  isolate();
  const code = await run();
  await new Promise(r => setTimeout(r, 300));
  app.exit(code);
}).catch((e) => { try { W('✗ فشل الفحص: ' + (e && e.stack || e)); } catch (_) {} app.exit(1); });
setTimeout(() => { console.log('TIMEOUT'); app.exit(2); }, 150000);

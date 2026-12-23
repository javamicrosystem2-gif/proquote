// ============================================================
// ProQuote — فحص «الخروج وشاشة المطبخ مفتوحة» بإقلاع حقيقي للبرنامج الرئيسي
// تشغيل: npx electron shoot/verify-kds-exit.js        (مجلد بيانات معزول — لا يُلمس مجلد المستخدم)
// السيناريو: تُفتح شاشة المطبخ (نافذة مستقلة من الجهاز نفسه) ثم «الحفظ والخروج» من النافذة
// الرئيسية. يجب أن تُغلق شاشة المطبخ معها وتُغلق قاعدة ERP ويبدأ خروج البرنامج — وإلا بقي
// البرنامج عاملاً بها بعد «الخروج»: ظاهراً على الشاشة الثانية، أو خلف الكواليس ممسكاً بالقفل
// فلا يستجيب التشغيل التالي. (الإغلاق هنا كمسار الحفظ والخروج نفسه بعد التأكيد والحفظ.)
// app.quit يُعوَّض بعدّاد كي يُقاس بدء الخروج دون أن يخرج الفاحص قبل كتابة نتيجته.
// النتيجة: TEMP/pq-verify-kds-exit.txt
// ============================================================
'use strict';
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');

const T = os.tmpdir();
const DATA = path.join(T, 'pq-verify-kds-exit-data');
const RESULT = path.join(T, 'pq-verify-kds-exit.txt');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const q = JSON.stringify;
function W(s) { try { fs.appendFileSync(RESULT, s + '\n', 'utf8'); } catch (_) {} console.log(s); }
function R(name, ok, extra) { W((ok ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : '')); }
function summary(tag) {
  let all = ''; try { all = fs.readFileSync(RESULT, 'utf8'); } catch (_) {}
  const p = (all.match(/^PASS /gm) || []).length, f = (all.match(/^FAIL /gm) || []).length;
  W('===== KDS-EXIT: ' + tag + ': ' + p + ' PASS / ' + f + ' FAIL =====');
  app.exit(f ? 1 : 0);
}
try { fs.rmSync(DATA, { recursive: true, force: true }); } catch (_) {}
try { fs.unlinkSync(RESULT); } catch (_) {}
fs.mkdirSync(DATA, { recursive: true });
app.setPath('userData', DATA);
process.env.PQTEST_USERDATA = DATA;      // البرنامج الرئيسي نفسه يوجَّه إلى المجلد المعزول
process.env.PQ_ERP_HEADLESS = '1';       // شاشة المطبخ تُفتح مخفية (لشاشة ثانية) كالإعداد نفسه
process.env.PQ_PRINT_DRY = '1'; process.env.PQ_ERP_RAW_DRY = '1';
const UNHANDLED = [];
process.on('unhandledRejection', (e) => UNHANDLED.push(String(e && e.message || e)));
process.on('uncaughtException', (e) => UNHANDLED.push('uncaught: ' + String(e && e.message || e)));
// كل انتظار بمهلة: تعليق الفحص نفسه يُبلَّغ عنه
setTimeout(() => { R('الفحص لم يكتمل في الوقت (عُلِّق)', false); summary('TIMEOUT'); }, 120000);

// عدّاد بدء الخروج: معالج «إغلاق كل النوافذ» في البرنامج يستدعي app.quit — يُحسب ولا يُنفَّذ
let quitCalls = 0;
app.quit = function () { quitCalls++; };

require('../src/main/main.js'); // البرنامج الرئيسي الحقيقي كما يُقلع للمستخدم

const wins = () => BrowserWindow.getAllWindows();
const kdsWin = () => wins().find((w) => /kds\.html/.test(w.webContents.getURL()));
const until = async (fn, ms) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (await fn()) return true; } catch (_) {} await sleep(200); } return false; };

(async () => {
  await app.whenReady();
  await until(() => wins().length >= 1, 30000);
  const main = wins()[0];
  await until(() => main.webContents.isLoading() === false && /index\.html/.test(main.webContents.getURL()), 60000);
  await sleep(1500);
  const js = (c) => main.webContents.executeJavaScript(c, true);
  await js(`(function () { var l = document.getElementById('loginScreen'); if (l) l.style.display = 'none'; return true; })()`);
  R('البرنامج الرئيسي يُقلع بنافذته على مجلد معزول', wins().length === 1 && main.webContents.getURL().indexOf('index.html') >= 0, 'نوافذ=' + wins().length);

  // 1) فتح قسم ERP وإضافة قسم المطاعم، ثم شاشة المطبخ من الجلسة نفسها
  await js(`go('erp'); true`);
  const loaded = await until(() => js(`!!document.querySelector('#p-erp .pqe-card')`), 45000);
  R('قسم ERP يُحمَّل في النافذة الرئيسية', loaded === true);
  await js(`PQERP.vm.pick = 'restaurant'; true`);
  const added = await js(`PQERP.vm.addFirst().then(function () { return 'ok'; }, function (e) { return 'ERR ' + (e.code || e.message); })`);
  R('قسم المطاعم يُضاف من الاستخدام الأول', added === 'ok', added);
  await until(() => js(`document.querySelectorAll('#p-erp .pqe-tab').length >= 3`), 10000);
  const opened = await js(`PQERP.call('kds.openWindow', {}).then(function (r) { return JSON.stringify(r); }, function (e) { return 'ERR ' + (e.code || e.message); })`);
  const hasKds = await until(() => !!kdsWin() && !kdsWin().webContents.isLoading(), 20000);
  const k = kdsWin();
  R('شاشة المطبخ تُفتح نافذة مستقلة', hasKds && String(opened).indexOf('ERR') !== 0, 'أمر=' + opened + ' · نوافذ=' + wins().length);

  // 2) «الحفظ والخروج» من النافذة الرئيسية: مسار الإغلاق نفسه بعد التأكيد والحفظ (بلا حوار)
  const erpWal = path.join(DATA, 'companies', 'c1.erp.db-wal');
  const walBefore = fs.existsSync(erpWal);
  main.__forceClose = true;
  main.close();
  const allGone = await until(() => wins().length === 0, 8000);
  await sleep(800);
  const state = { windows: wins().length, kdsAlive: !!(k && !k.isDestroyed()), quitCalls: quitCalls, erpWalBefore: walBefore, erpWalAfter: fs.existsSync(erpWal) };
  R('بعد الحفظ والخروج لا تبقى نافذة (شاشة المطبخ تُغلق مع الرئيسية)', allGone && state.windows === 0 && state.kdsAlive === false, q(state));
  R('إغلاق كل النوافذ يبدأ خروج البرنامج (وليس برنامجاً يعمل خلف الكواليس)', quitCalls >= 1, 'app.quit استُدعي ' + quitCalls + ' مرة');
  R('قاعدة ERP تُغلق ويُحرَّر ملفها', state.erpWalAfter === false, 'wal قبل=' + walBefore + ' · بعد=' + state.erpWalAfter);
  R('لا أخطاء غير معالجة', UNHANDLED.length === 0, 'عددها: ' + UNHANDLED.length + (UNHANDLED.length ? ' — ' + UNHANDLED[0] : ''));
  // تنظيف مهما كانت النتيجة: ما بقي من نوافذ يُهدم، ومجلد البيانات المعزول يُحذف
  for (const w of wins()) { try { w.destroy(); } catch (_) {} }
  await sleep(400);
  try { fs.rmSync(DATA, { recursive: true, force: true }); } catch (_) {}
  summary('KDS-EXIT');
})().catch((e) => { R('الفحص تعطل', false, String(e && e.stack || e).slice(0, 300)); try { for (const w of wins()) w.destroy(); } catch (_) {} summary('ERROR'); });

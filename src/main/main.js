// ============================================================
// ProQuote — Electron Main Process
// العملية الرئيسية: إدارة النافذة، القوائم، وجسر IPC
// ============================================================

const { app, BrowserWindow, Menu, shell, ipcMain, dialog } = require('electron');
const path = require('path');
const fs = require('fs');

// ضمان اسم موحّد لمجلد بيانات المستخدم (ProQuote بحرف كبير)
app.setName('ProQuote');

// وضع حاصاد لقطات التسويق (--shoot): بيانات تجرية معزولة في TEMP — لا يلمس بيانات المستخدم
const SHOOT_MODE = process.argv.includes('--shoot');
if (SHOOT_MODE) {
  try { require('./shoot').isolateUserData(); } catch (e) { console.error('[shoot] isolation failed:', e.message); }
}

// وضع اختبار الواجهة التشغيلي (--uitest): مجلد معزول + سيناريوهات فعلية عبر دوال الواجهة
const UITEST_MODE = process.argv.includes('--uitest');
if (UITEST_MODE) {
  try { require('../../shoot/uitest').isolate(); } catch (e) { console.error('[uitest] isolation failed:', e.message); }
}

// وضع الفحص العملي للتراخيص (--probe-license): سيرفر وهمي + سيناريوهات تفعيل كاملة
const PROBE_LICENSE_MODE = process.argv.includes('--probe-license');
if (PROBE_LICENSE_MODE) {
  try { require('../../shoot/probe-license').isolate(); } catch (e) { console.error('[probe-license] isolation failed:', e.message); }
}

// معاينة حية لنظام التراخيص (--lic-preview): نفس إعداد الفحص والنافذة تبقى مفتوحة للتجربة
const LIC_PREVIEW_MODE = process.argv.includes('--lic-preview');
if (LIC_PREVIEW_MODE) {
  try { require('../../shoot/probe-license').isolate(); } catch (e) { console.error('[lic-preview] isolation failed:', e.message); }
}

// وضع فحص تجربة التحديث (--probe-upd)
const PROBE_UPD_MODE = process.argv.includes('--probe-upd');
if (PROBE_UPD_MODE) {
  try { require('../../shoot/probe-upd').isolate(); } catch (e) { console.error('[probe-upd] isolation failed:', e.message); }
}
// وضع فحص المستندات (--probe-dc)
const PROBE_DC_MODE = process.argv.includes('--probe-dc');
if (PROBE_DC_MODE) {
  try { require('../../shoot/probe-dc').isolate(); } catch (e) { console.error('[probe-dc] isolation failed:', e.message); }
}

// وضع فحص الطباعة بذاكرة الطابعات (--probe-print: تشغيل جاف بلا ورق)
const PROBE_PRINT_MODE = process.argv.includes('--probe-print');
if (PROBE_PRINT_MODE) {
  try { require('../../shoot/probe-print').isolate(); } catch (e) { console.error('[probe-print] isolation failed:', e.message); }
}

// وضع الفحص الحي لقسم المخزن والإدخال المتعدد (--probe-warehouse)
const PROBE_WAREHOUSE_MODE = process.argv.includes('--probe-warehouse');
if (PROBE_WAREHOUSE_MODE) {
  try { require('../../shoot/probe-warehouse').isolate(); } catch (e) { console.error('[probe-warehouse] isolation failed:', e.message); }
}

// وضع فحص نظام ERP (--probe-erp): قاعدة مستقلة وخدمات وكاشير وعزل على مجلد معزول
const PROBE_ERP_MODE = process.argv.includes('--probe-erp');
if (PROBE_ERP_MODE) {
  try { require('../../shoot/probe-erp').isolate(); } catch (e) { console.error('[probe-erp] isolation failed:', e.message); }
}

// وضع الفحص العملي للفاتورة الإلكترونية (--probe-einvoice): منظومة وهمية محلية
const PROBE_EINVOICE_MODE = process.argv.includes('--probe-einvoice');
if (PROBE_EINVOICE_MODE) {
  try { require('../../shoot/probe-einvoice').isolate(); } catch (e) { console.error('[probe-einvoice] isolation failed:', e.message); }
}

// معاينة حية للفاتورة الإلكترونية (--ei-preview): منظومة وهمية والنافذة تبقى مفتوحة
const EI_PREVIEW_MODE = process.argv.includes('--ei-preview');
if (EI_PREVIEW_MODE) {
  try { require('../../shoot/preview-einvoice').isolate(); } catch (e) { console.error('[ei-preview] isolation failed:', e.message); }
}

// وضع فحص التخزين (--dbtest): تشخيص بلا نافذة — ترحيل + تكافؤ + نسخ احتياطي ذهاباً وإياباً
// معزول افتراضياً في TEMP: الفحص يمسح القاعدة ويستعيدها، فلا يجوز أن يعمل على
// بيانات المستخدم أبداً. (PQTEST_USERDATA=<مجلد> يوجّهه لمجلد معزول آخر)
const DBTEST_MODE = process.argv.includes('--dbtest');
if (DBTEST_MODE) {
  try { require('./dbtest').isolate(); } catch (e) { console.error('[dbtest] isolation failed:', e.message); }
}

// للاختبار فقط: PQTEST_USERDATA=<مجلد> يوجّه البرنامج كله إلى مجلد بيانات معزول
// (لتجربة النسخة المبنية على بيانات وهمية دون أن تُلمس بيانات المستخدم)
if (process.env.PQTEST_USERDATA && !DBTEST_MODE) {
  try { fs.mkdirSync(process.env.PQTEST_USERDATA, { recursive: true }); app.setPath('userData', process.env.PQTEST_USERDATA); }
  catch (e) { console.error('[startup] تعذر عزل مجلد البيانات:', e.message); }
}

// ===== نسخة واحدة لكل مجلد بيانات =====
// برنامجان على مجلد البيانات نفسه يفسد أحدهما الآخر دون أن يظهر ذلك: كل واحد يعمل
// بشركة ويكتب في قاعدتها، ويمسك الأول ملف التخزين فيبقى الثاني بلا حفظ — فعادت
// بيانات شركة قديمة عند بدء أخرى. من يُشغَّل ثانياً لا يفتح نافذة جديدة: تُظهر
// النسخة العاملة نافذتها فقط. القفل يُطلب بعد تثبيت مجلد البيانات (أنماط الفحص
// المعزولة لكل منها مجلدها، فلا تتعارض مع بعضها ولا مع برنامج المستخدم).
let _singleLock = app.requestSingleInstanceLock();
app.on('second-instance', () => {
  try {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      // كانت مخفية ولم تُظهر بعد؟ تُظهر الآن بدل أن يبقى البرنامج غائباً عن الشاشة
      mainWindow.show();
      mainWindow.focus();
    }
  } catch (_) {}
});
// لغة التسطيب المختارة (يكتبها NSIS في lang.txt بجذر التثبيت)
// ===== جسر الفاتورة الإلكترونية (شبكة + توقيع خارجي) =====
const https = require('https');
ipcMain.handle('ei:request', async (_e, opts) => new Promise((resolve, reject) => {
  try {
    const u = new URL(opts.url);
    const req = https.request({ hostname: u.hostname, path: u.pathname + u.search, method: opts.method || 'GET', headers: opts.headers || {} }, (res) => {
      let b = '';
      res.on('data', (d) => { b += d; });
      res.on('end', () => resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, body: b }));
    });
    req.on('error', (e) => reject(e.message));
    if (opts.body) req.write(opts.body);
    req.end();
  } catch (e) { reject(e.message); }
}));
ipcMain.handle('ei:sign', async (_e, signerPath, docJson) => new Promise((resolve) => {
  try {
    const { execFile } = require('child_process');
    const os = require('os');
    const path = require('path');
    const tmp = path.join(os.tmpdir(), 'pq_ei_' + Date.now() + '.json');
    require('fs').writeFileSync(tmp, docJson, 'utf8');
    execFile(signerPath, [tmp], { timeout: 30000 }, (err, stdout) => {
      try { require('fs').unlinkSync(tmp); } catch (_) {}
      if (err) resolve({ ok: false, error: err.message }); else resolve({ ok: true, out: stdout });
    });
  } catch (e) { resolve({ ok: false, error: e.message }); }
}));

ipcMain.handle('app:install-lang', () => {
  try {
    const candidates = [path.join(app.getAppPath(), '..', '..', 'lang.txt'), path.join(process.resourcesPath || '', 'lang.txt')];
    for (const p of candidates) {
      try {
        const v = fs.readFileSync(p, "utf8").trim();
        if (v) {
          const n = parseInt(v, 10);
          if([1025,2049,3073,4097,5121,6145,7169,8193,9217,11265,12289,13313,14337,15361,16385,17417,18441].indexOf(n)>=0)return 'ar';return 'en';
          return "en";
        }
      } catch (_) {}
    }
  } catch (_) {}
  return null;
});


const db = require('./db');
const companies = require('./companies');
const migration = require('./migration');
const license = require('./license');
const updater = require('./updater');
const productImport = require('./product-import');
const filestore = require('./filestore');
const dataMigrations = require('./data-migrations');
const einvoice = require('./einvoice');
const { PDFDocument } = require('pdf-lib');
const bootstore = require('./bootstore');

// قبل إنشاء أي نافذة: الـ preload يستدعي storage:boot بشكل متزامن عند تحميل الصفحة
// ليملأ ذاكرة الواجهة من قاعدة الشركة النشطة قبل أي كود من صفحة البرنامج
bootstore.registerIpc();
// بيانات ملفات المستندات (سجل مستقل لكل ملف خارج ذاكرة الصفحة) — ترحيل الملفات القديمة يتم قبل كل تحميل كامل للواجهة
try { require('./docblobs').registerIpc(); } catch (e) { console.error('[startup] docblobs:', e.message); }

// آخر تراجع تلقائي حدث في هذا الإقلاع (يُخبر به المستخدم مرة واحدة بعد تحميل الواجهة)
let _rollbackNotice = null;

// منع فتح أكثر من نافذة رئيسية
let mainWindow = null;

// إعدادات النافذة الرئيسية
const WINDOW_CONFIG = {
  width: 1380,
  height: 850,
  minWidth: 1100,
  minHeight: 680,
  title: 'ProQuote — نظام عروض الأسعار',
  backgroundColor: '#060b14',
  show: false, // إظهار عند جاهزية التحميل (يمنع الوميض الأبيض)
  icon: path.join(__dirname, '..', '..', 'build', 'icon.ico'),
  autoHideMenuBar: true,
  webPreferences: {
    preload: path.join(__dirname, 'preload.js'),
    contextIsolation: true,      // عزل سياق المعالجة (أمان)
    nodeIntegration: false,      // تعطيل Node في الواجهة (أمان)
    sandbox: false,              // السماح للـ preload بالوصول لـ Node
    spellcheck: false,
    // وسية تحميل الشركة: الـ preload يعرف بها أن هذه نافذة البرنامج الحقيقية
    // (الفواحص المستقلة تنشئ نوافذها بلا قنوات التخزين)
    additionalArguments: ['--pq-company-boot'],
    webSecurity: true
  }
};

// فتح واتساب ديسكتوب (whatsapp://) إن كان مثبتاً، وإلا المتصفح
async function openTelegramLink(webUrl) {
  try {
    // تيليجرام سطح المكتب أولاً — إن كان مثبتاً يفتح tg://msg_url مباشرة
    const appName = await Promise.resolve(app.getApplicationNameForProtocol('tg://')).catch(() => '');
    if (appName && String(appName).trim()) {
      let text = '', u2 = '';
      try { const u = new URL(webUrl); text = u.searchParams.get('text') || ''; u2 = u.searchParams.get('url') || ''; } catch (_) {}
      const q = [];
      if (u2) q.push('url=' + encodeURIComponent(u2));
      if (text) q.push('text=' + encodeURIComponent(text));
      const tg = 'tg://msg_url' + (q.length ? '?' + q.join('&') : '');
      const ok = await shell.openExternal(tg).then(() => true).catch(() => false);
      if (ok) return;
    }
  } catch (_) {}
  // البديل: مشاركة web.telegram عبر المتصفح الافتراضي
  shell.openExternal(webUrl).catch(() => {});
}

async function openWhatsAppLink(webUrl) {
  try {
    let ph = '', txt = '';
    try { const u = new URL(webUrl); ph = (u.pathname || '').replace(/\D/g, ''); txt = u.searchParams.get('text') || ''; } catch (_) {}
    const q = [];
    if (ph) q.push('phone=' + ph);
    if (txt) q.push('text=' + encodeURIComponent(txt));
    const wa = 'whatsapp://send' + (q.length ? '?' + q.join('&') : '');
    const appName = await Promise.resolve(app.getApplicationNameForProtocol('whatsapp://')).catch(() => '');
    if (appName && String(appName).trim()) {
      const ok = await shell.openExternal(wa).then(() => true).catch(() => false);
      if (ok) return;
    }
  } catch (_) {}
  shell.openExternal(webUrl).catch(() => {});
}

function createMainWindow() {
  mainWindow = new BrowserWindow(WINDOW_CONFIG);

  // تحميل ملف الواجهة الرئيسي
  const indexPath = path.join(__dirname, '..', 'renderer', 'index.html');
  mainWindow.loadFile(indexPath);

  // إظهار النافذة عند اكتمال التحميل لتجنب الوميض
  const showMainWindow = () => {
    clearTimeout(showTimer);
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.show();
    if (process.env.NODE_ENV === 'development') {
      mainWindow.webContents.openDevTools({ mode: 'detach' });
    }
  };
  mainWindow.once('ready-to-show', showMainWindow);
  // شبكة أمان: إن تعثر أول رسم بقيت النافذة مخفية إلى ما لا نهاية — وُجدت نسخة
  // هكذا عالقة بلا نافذة ساعات كاملة. بعد مهلة قصيرة تُعرض على ما تحمله.
  const showTimer = setTimeout(showMainWindow, 4000);

  // بعد كل إعادة تحميل (بتبديل الشركة مثلاً): رفع حارس التبديل
  mainWindow.webContents.on('did-finish-load', () => {
    try { companies.setSwitchingDone(); } catch (_) {}
    // إخبار المستخدم مرة واحدة إن حدث تراجع تلقائي لآخر نسخة احتياطية في هذا الإقلاع
    if (_rollbackNotice) {
      const rb = _rollbackNotice; _rollbackNotice = null;
      setTimeout(() => {
        try {
          if (!mainWindow || mainWindow.isDestroyed()) return;
          mainWindow.webContents.executeJavaScript(
            `try{toast(${JSON.stringify('تعثر إقلاع البرنامج 3 مرات متتالية فاستُرجعت آخر نسخة احتياطية (' + rb.backup + '). بياناتك كما كانت قبل التراجع محفوظة في ملف بجانب قاعدة الشركة' + (rb.kept ? ' («' + require('path').basename(rb.kept) + '»)' : '') + '.')},'er')}catch(e){}`, true);
        } catch (_) {}
      }, 2500);
    }
  });

  // قائمة الزر الأيمن: نسخ / لصق / قص / تحديد الكل (تعمل بالفأرة في كل البرنامج)
  // داخل الحقول: القائمة الكاملة — وعلى نص محدد بالقوائم: نسخ وتحديد الكل
  mainWindow.webContents.on('context-menu', (_e, params) => {
    try {
      let _lang = 'ar';
      try { _lang = JSON.parse(db.getItem('pq5_s') || '{}').lang || 'ar'; } catch (_) {}
      const T = (ar, en) => (_lang === 'en' ? en : ar);
      const ef = params.editFlags || {};
      const tpl = [];
      if (params.isEditable && (ef.canUndo || ef.canRedo)) {
        tpl.push({ role: 'undo', label: T('تراجع', 'Undo'), enabled: !!ef.canUndo });
        tpl.push({ role: 'redo', label: T('إعادة', 'Redo'), enabled: !!ef.canRedo });
        tpl.push({ type: 'separator' });
      }
      const canCut = params.isEditable && !!ef.canCut;
      const canCopy = !!ef.canCopy;
      const canPaste = params.isEditable && !!ef.canPaste;
      if (canCut) tpl.push({ role: 'cut', label: T('قص', 'Cut') });
      if (canCopy) tpl.push({ role: 'copy', label: T('نسخ', 'Copy') });
      if (canPaste) tpl.push({ role: 'paste', label: T('لصق', 'Paste') });
      if ((canCut || canCopy || canPaste) && ef.canSelectAll) tpl.push({ type: 'separator' });
      if (ef.canSelectAll) tpl.push({ role: 'selectAll', label: T('تحديد الكل', 'Select All'), enabled: params.isEditable || canCopy });
      if (!tpl.length) return; // زر يمين بلا نص محدد ولا حقل — لا قائمة
      Menu.buildFromTemplate(tpl).popup({ window: mainWindow });
    } catch (err) { console.error('[context-menu]', err.message); }
  });

  // فتح الروابط الخارجية في المتصفح الافتراضي بدل نافذة Electron
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('whatsapp://')) { shell.openExternal(url).catch(() => {}); return { action: 'deny' }; }
    if (url.startsWith('tg://')) { shell.openExternal(url).catch(() => {}); return { action: 'deny' }; }
    if (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('mailto:') || url.startsWith('tel:')) {
      if (url.includes('wa.me')) { openWhatsAppLink(url); } else if (url.includes('t.me/') || url.includes('web.telegram.org')) { openTelegramLink(url); } else { shell.openExternal(url); }
      return { action: 'deny' };
    }
    return { action: 'allow' };
  });

  // الروابط المنطلقة من داخل الصفحة نفسها (أيقونات البريد mailto: وأزرار location.href)
  // بدون هذا المعالج تكون ميتة في Electron — will-navigate يُلغى ويُمرَّر للنظام
  mainWindow.webContents.on('will-navigate', (e, url) => {
    try {
      if (!url || url.startsWith('file://')) return; // تنقّل داخلي عادي داخل التطبيق
      e.preventDefault();
      if (url.startsWith('mailto:') || url.startsWith('tel:')) { shell.openExternal(url).catch(() => {}); return; }
      if (url.startsWith('http://') || url.startsWith('https://')) {
        if (url.includes('wa.me')) { openWhatsAppLink(url); }
        else if (url.includes('t.me/') || url.includes('web.telegram.org')) { openTelegramLink(url); }
        else { shell.openExternal(url).catch(() => {}); }
      }
    } catch (_) {}
  });

  // السماح بالكاميرا لقارئ QR في المزامنة (وسائط فقط)
  mainWindow.webContents.session.setPermissionRequestHandler((wc, permission, callback) => {
    callback(permission === 'media');
  });

  // رسالة الخروج: أنت الآن على وشك إغلاق البرنامج — الحفظ والخروج أو إلغاء الخروج
  mainWindow.on('close', (e) => {
    if (mainWindow.__forceClose) return;
    e.preventDefault();
    Promise.resolve()
      .then(async () => {
        const r = await dialog.showMessageBox(mainWindow, {
          type: 'question', title: 'إغلاق البرنامج',
          message: 'أنت الآن على وشك إغلاق البرنامج',
          detail: 'هل تود الحفظ والخروج أم إلغاء الخروج؟',
          buttons: ['الحفظ والخروج', 'إلغاء الخروج'], defaultId: 0, cancelId: 1, noLink: true
        });
        if (r.response !== 0) return; // إلغاء الخروج — البقاء في البرنامج
        // الحفظ والخروج: دفع كل بيانات الواجهة إلى قاعدة البيانات ثم حفظ نهائي وإغلاق
        try {
          // الحفظ والخروج: دفع كل بيانات الواجهة إلى قاعدة الشركة ثم حفظ نهائي وإغلاق
        // (المحرك الموحّد في الواجهة يدفع دفعة واحدة؛ والسطر البديل للتوافق مع صفحة قديمة)
        await mainWindow.webContents.executeJavaScript(`(async function(){var PQ=window.proquote;if(window.__pqSyncNow){await window.__pqSyncNow(true);return 1}if(!PQ||!PQ.storage)return 0;var ps=[];for(var i=0;i<localStorage.length;i++){var k=localStorage.key(i);var v=localStorage.getItem(k);if(v!==null)ps.push(PQ.storage.setItem(k,v))}await Promise.all(ps);return ps.length})()`, true).catch(() => {});
        } catch (_) {}
        try { db.forceFlush(); } catch (_) {}
        mainWindow.__forceClose = true;
        mainWindow.close();
      })
      .catch(() => { mainWindow.__forceClose = true; mainWindow.close(); });
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
    // شاشة المطبخ نافذة تابعة لهذه النافذة (بجلسة من فتحها): تُغلق معها. لولا ذلك لم يقع «إغلاق كل
    // النوافذ» بعد «الحفظ والخروج» وبقي البرنامج عاملاً بها — ظاهرة على الشاشة الثانية، أو خلف
    // الكواليس ممسكاً بالقفل فلا يستجيب التشغيل التالي. قاعدة ERP تُغلق هنا كذلك فتُحرَّر ملفاتها
    try { require('./erp').shutdown(); } catch (_) {}
  });
}

// القائمة العلوية (مبسّطة)
function buildMenu() {
  const isDev = process.env.NODE_ENV === 'development';
  const template = [
    {
      label: 'ملف',
      submenu: [
        { label: 'عرض جديد (Ctrl+N)', accelerator: 'Ctrl+N', click: () => mainWindow?.webContents.send('menu-new-quote') },
        { type: 'separator' },
        { role: 'quit', label: 'خروج' }
      ]
    },
    {
      label: 'تحرير',
      submenu: [
        { role: 'undo', label: 'تراجع' },
        { role: 'redo', label: 'إعادة' },
        { type: 'separator' },
        { role: 'cut', label: 'قص' },
        { role: 'copy', label: 'نسخ' },
        { role: 'paste', label: 'لصق' },
        { role: 'selectAll', label: 'تحديد الكل' }
      ]
    },
    {
      label: 'عرض',
      submenu: [
        { role: 'reload', label: 'إعادة تحميل' },
        { role: 'togglefullscreen', label: 'ملء الشاشة' },
        ...(isDev ? [{ role: 'toggleDevTools', label: 'أدوات المطور' }] : [])
      ]
    },
    {
      label: 'مساعدة',
      submenu: [
        { label: 'التحقق من التحديثات', click: async () => {
          const r = await updater.checkForUpdates();
          if (r.status === 'disabled') {
            const { dialog } = require('electron');
            dialog.showMessageBox(mainWindow, {
              type: 'info',
              title: 'التحديثات',
              message: 'التحديث التلقائي',
              detail: r.message + '\n\nلتفعيل التحديثات، يجب ربط التطبيق بخادم تحديثات عند التوزيع التجاري.',
              buttons: ['موافق']
            });
          } else if (r.status === 'checking') {
            // النتيجة تصل عبر IPC للواجهة
          }
        }},
        { type: 'separator' },
        { label: 'حول ProQuote', click: () => {
          const { dialog } = require('electron');
          dialog.showMessageBox(mainWindow, {
            type: 'info',
            title: 'حول ProQuote',
            message: 'ProQuote',
            detail: `نظام إدارة عروض الأسعار والمستندات\nالإصدار: ${app.getVersion()}\n\n© 2026 ProQuote`,
            buttons: ['موافق'],
            icon: path.join(__dirname, '..', '..', 'build', 'icon.ico')
          });
        }}
      ]
    }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ---------- دورة حياة التطبيق ----------
app.whenReady().then(async () => {
  // ليست هذه النسخة الأولى لمجلد بياناتها؟ لا تبدأ: نافذة النسخة العاملة قد أُظهرت للتو.
  // مهلة قصيرة قبل الانقطاع: صاحب القفل قد يكون نسخة سابقة لم تنتهِ من الخروج
  // بعد (إعادة تشغيل سريعة) — فإن انقطع أخذت مكانها.
  if (!_singleLock) {
    for (const wait of [400, 1200]) {
      await new Promise((r) => setTimeout(r, wait));
      _singleLock = app.requestSingleInstanceLock();
      if (_singleLock) break;
    }
    if (!_singleLock) { app.quit(); return; }
  }

  // وضع الالتقاط: نافذة مستقلة + جولتان (عربي/إنجليزي) ثم خروج — بلا أي أثر جانبي
  if (SHOOT_MODE) {
    require('./shoot').run();
    return;
  }

  // وضع فحص التخزين: بلا نافذة — تقرير نصي ثم خروج
  if (DBTEST_MODE) {
    try { require('./dbtest').run(); }
    catch (e) {
      try { require('fs').writeFileSync(require('path').join(app.getPath('userData'), 'dbtest-crash.txt'), String(e && e.stack || e), 'utf8'); } catch (_) {}
      console.error('[dbtest] fatal:', e);
      app.exit(1);
    }
    return;
  }

  // وضع اختبار الواجهة: مجلد معزول + سيناريوهات DOM فعلية ثم خروج
  if (UITEST_MODE) {
    require('../../shoot/uitest').run();
    return;
  }

  // وضع الفحص العملي للتراخيص: سيرفر وهمي + تفعيل + تراكم باقات ثم خروج
  if (PROBE_LICENSE_MODE) {
    require('../../shoot/probe-license').run();
    return;
  }

  // معاينة حية للتراخيص: نافذة مفتوحة للتجربة اليدوية
  if (LIC_PREVIEW_MODE) {
    require('../../shoot/probe-license').preview();
    return;
  }

  // فحص تجربة التحديث
  if (PROBE_UPD_MODE) {
    require('../../shoot/probe-upd').run();
    return;
  }

  // فحص المستندات: رفع + دمج PDF
  if (PROBE_DC_MODE) {
    require('../../shoot/probe-dc').run();
    return;
  }

  // فحص الطباعة الصامتة وذاكرة الطابعات (جاف)
  if (PROBE_PRINT_MODE) {
    require('../../shoot/probe-print').run();
    return;
  }

  // فحص المخزن: إدخال متعدد + منتقى موحد + إنشاء أصناف تلقائي
  if (PROBE_WAREHOUSE_MODE) {
    require('../../shoot/probe-warehouse').run();
    return;
  }

  // فحص نظام ERP: قاعدة وخدمات وصلاحيات ونسخ احتياطي، ثم الواجهة — ثم خروج
  if (PROBE_ERP_MODE) {
    require('../../shoot/probe-erp').run();
    return;
  }

  // فحص الفاتورة الإلكترونية: منظومة وهمية + سيناريوهات كاملة ثم خروج
  if (PROBE_EINVOICE_MODE) {
    require('../../shoot/probe-einvoice').run();
    return;
  }

  // معاينة حية للفاتورة الإلكترونية: نافذة مفتوحة للتجربة اليدوية
  if (EI_PREVIEW_MODE) {
    require('../../shoot/preview-einvoice').preview();
    return;
  }

  createMainWindow();

  // كل خطوة بدء في حماية مستقلة: عطلُ وحدةٍ واحدة لا يوقف ما بعدها.
  // (كان استثناءٌ واحدٌ من وحدةٍ غير مستخدمة يوقف — بصمت — النسخ التلقائي اليومي
  // وترحيلات البيانات وحارس الإقلاع منذ أسابيع دون أن يظهر أي خطأ)
  const bootStep = (name, fn) => { try { return fn(); } catch (e) { console.error('[startup] تعثرت خطوة «' + name + '» (وتابع البرنامج البدء):', e.message); } };
  bootStep('القائمة', () => buildMenu());

  // تهيئة التحديث التلقائي (خامل حتى يُحدَّد خادم التحديثات)
  // ضع رابط خادمك هنا عند التوفر، مثلاً:
  // updater.init(mainWindow, { provider: 'generic', url: 'https://yourserver.com/proquote/updates/' });
  // رابط التحديثات من إعدادات المستخدم (تبويب المزامنة) — اختياري
  // أي رابط github.com يُتجاهل: مزوّد GitHub المدمج يتولى الأمر بالصيغة الصحيحة
  let _updFeed = null;
  bootStep('إعدادات التحديث', () => {
    const _s = JSON.parse(db.getItem('pq5_s') || 'null');
    const _uf = _s && _s.updateFeed;
    if (_uf && /^https?:\/\//.test(_uf) && _uf.indexOf('github.com') === -1) _updFeed = { provider: 'generic', url: _uf };
  });
  bootStep('التحديث التلقائي', () => { updater.init(mainWindow, _updFeed); updater.registerIpc(); });
  // فحص تلقائي للتحديثات: بعد 10 ثوانٍ من الإقلاع ثم كل ساعة
  // (يظهر تنبيه «تحديث جديد متاح» لكل المستخدمين عند رفع إصدار جديد على GitHub)
  setTimeout(() => { updater.checkForUpdates().catch(() => {}); }, 10000);
  setInterval(() => { updater.checkForUpdates().catch(() => {}); }, 60 * 60 * 1000); // كل ساعة — كان 6 ساعات
  bootStep('استيراد المنتجات والعملاء', () => productImport.registerIpc());
  bootStep('ملفات', () => filestore.init());
  // نظام ERP: تسجيل قناته فقط — لا يُفتح قاعدته ولا يُحمَّل شيء من خدماته حتى يفتح المستخدم قسمه
  bootStep('نظام ERP', () => require('./erp').register());
  bootStep('ترحيلات البيانات', () => {
    const _dm = dataMigrations.init();
    console.log('[startup] data migrations:', JSON.stringify(_dm.health));
    // تراجع تلقائي حدث في هذا الإقلاع؟ يُخبر به المستخدم مرة واحدة بعد تحميل الواجهة
    if (_dm && _dm.rollback) _rollbackNotice = _dm.rollback;
  });

  // التحقق من وجود بيانات قديمة للترحيل (بعد إعداد النافذة بقليل)
  setTimeout(() => { try { migration.checkAndOffer(mainWindow); } catch (_) {} }, 1500);

  // نسخة احتياطية تلقائية: عند بدء التشغيل ثم كل ساعة (لكل شركة تحتاج)
  bootStep('النسخ التلقائي', () => scheduleAutoBackup());

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
});

// نسخة احتياطية تلقائية يومياً — لكل شركة وليس للنشطة فقط
// تتحقق من تاريخ آخر نسخة عند البدء ثم كل ساعة
function scheduleAutoBackup() {
  // انتظر 8 ثوانٍ بعد البدء لإعطاء الواجهة وقتاً لمزامنة localStorage → ملف البيانات
  setTimeout(() => {
    try { backupSweep(); } catch (err) { console.error('[main] فشل النسخ التلقائي عند البدء:', err.message); }
    // جدولة إعادة الفحص كل ساعة (في حال بقي التطبيق مفتوحاً عدة أيام)
    setInterval(() => {
      try { backupSweep(); } catch (e) { console.error('[main] فشل النسخ التلقائي المجدول:', e.message); }
    }, 60 * 60 * 1000); // كل ساعة
  }, 8000);
}

function backupSweep() {
  const today = new Date().toDateString();
  // 1) الشركة النشطة: نسخة كل يوم
  const hasToday = db.listBackups().some(b => b.name.startsWith('auto-') && new Date(b.mtime).toDateString() === today);
  if (!hasToday) {
    const p = db.autoBackup();
    console.log(p ? '[backup] نسخة تلقائية يومية للشركة النشطة: ' + path.basename(p) : '[backup] تعذر إنشاء النسخة التلقائية للشركة النشطة');
  }
  // 2) بقية الشركات: نسخة إن لم يكن لها واحدة أو تغيّرت قاعدتها بعد آخر نسخة —
  //    فلا تبقى شركة بلا حماية لمجرد أنها ليست المفتوحة الآن
  for (const c of companies.list()) {
    if (c.id === companies.active().id) continue;
    if (!companies.needsBackup(c.id)) continue;
    const p = companies.backupCompany(c.id);
    console.log(p ? '[backup] نسخة تلقائية للشركة «' + c.name + '»: ' + path.basename(p) : '[backup] تعذر نسخ الشركة «' + c.name + '»');
  }
}

// حفظ قبل الإغلاق — والخروج الطبيعي ليس تعثر إقلاع
app.on('before-quit', () => {
  try { dataMigrations.clearBootFlag(); } catch (_) {}
  try { require('./erp').shutdown(); } catch (_) {}
  try { db.forceFlush(); } catch {}
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// ---------- قناة IPC للجسر (تمهيد للمراحل القادمة) ----------
// إرجاع إصدار التطبيق
ipcMain.handle('app:get-version', () => app.getVersion());

// مسار بيانات المستخدم (للاستخدام المستقبلي في قاعدة البيانات والنسخ الاحتياطي)
ipcMain.handle('app:get-user-data-path', () => app.getPath('userData'));

// إعادة تشغيل البرنامج بالكامل (تُستخدم بعد تبديل الشركة الافتراضية)
// app.exit يتجاوز حوار الخروج — وrelaunch يعيد الفتح تلقائياً
ipcMain.handle('app:relaunch', () => {
  try { db.forceFlush(); } catch (_) {}
  // إعادة تشغيل مقصودة ليست تعثر إقلاع: حارس التراجع لا يحتسبها
  try { dataMigrations.clearBootFlag(); } catch (_) {}
  // إغلاق قواعد ERP قبل الخروج فتُحرَّر ملفاتها للنسخة الجديدة
  try { require('./erp').shutdown(); } catch (_) {}
  // تحرير القفل أولاً: النسخة الجديدة تبدأ قبل أن ينتهي خروج هذه، فلا تجده ممسوكاً
  try { app.releaseSingleInstanceLock(); } catch (_) {}
  app.relaunch();
  app.exit(0);
  return true;
});

// إظهار حوار حفظ ملف (للاستخدام في النسخ الاحتياطي/تصدير PDF لاحقاً)
ipcMain.handle('dialog:show-save', async (_evt, opts) => {
  const { dialog } = require('electron');
  const result = await dialog.showSaveDialog(mainWindow, opts || {});
  return result;
});

// إظهار حوار فتح ملف
ipcMain.handle('dialog:show-open', async (_evt, opts) => {
  const { dialog } = require('electron');
  const result = await dialog.showOpenDialog(mainWindow, opts || {});
  return result;
});

// ---------- قناة IPC للتخزين الدائم (db.js) ----------
// محاكاة localStorage على القرص — توافق تام مع دوال الواجهة الأصلية
// حارس التبديل: أثناء التبديل بين الشركات تُرفض الكتابات منعًا لأي اختلاط
ipcMain.handle('storage:getItem', (_evt, key) => db.getItem(key));
ipcMain.handle('storage:setItem', (_evt, key, value) => { if (companies.isSwitching()) return false; db.setItem(key, value); return true; });
ipcMain.handle('storage:removeItem', (_evt, key) => { if (companies.isSwitching()) return false; db.removeItem(key); return true; });
ipcMain.handle('storage:has', (_evt, key) => db.has(key));
ipcMain.handle('storage:keys', () => db.keys());
ipcMain.handle('storage:clear', () => { if (companies.isSwitching()) return false; db.clear(); return true; });
ipcMain.handle('storage:flush', () => db.forceFlush());
ipcMain.handle('storage:stats', () => db.stats());
ipcMain.handle('storage:getMeta', () => db.getMeta());

// ---------- قناتا الشركات (تعدد الشركات بعزل كامل) ----------
ipcMain.handle('companies:list', () => companies.list());
ipcMain.handle('companies:create', (_evt, name) => companies.create(name));
ipcMain.handle('companies:set-default', (_evt, id) => companies.setDefault(id));
ipcMain.handle('companies:current', () => companies.active());
ipcMain.handle('companies:delete', (_evt, id) => companies.remove(id));
ipcMain.handle('companies:rename', (_evt, id, name) => companies.rename(id, name));

// ---------- تصدير ملف سيرفر المزامنة للعميل (sync-server.js) ----------
// الملف مرفق مع البرنامج (extraResources) — الزر في نافذة مساعدة المزامنة
ipcMain.handle('sync:export-server', async () => {
  const candidates = [
    process.resourcesPath ? path.join(process.resourcesPath, 'sync-server.js') : null, // مرفق بالتثبيت
    path.join(app.getAppPath(), 'sync-server.js'),                                     // بيئة التطوير
    path.join(app.getAppPath(), '..', 'sync-server.js')
  ];
  let src = null;
  for (const p of candidates) { try { if (p && fs.existsSync(p)) { src = p; break; } } catch (_) {} }
  if (!src) return { ok: false, error: 'ملف السيرفر غير موجود في هذا التثبيت' };
  const r = await dialog.showSaveDialog(mainWindow, {
    title: 'حفظ ملف السيرفر — sync-server.js',
    defaultPath: 'sync-server.js',
    filters: [{ name: 'JavaScript', extensions: ['js'] }]
  });
  if (r.canceled || !r.filePath) return { canceled: true };
  try {
    fs.copyFileSync(src, r.filePath);
    return { ok: true, path: r.filePath };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

// ---------- النسخ الاحتياطي والاستعادة ----------
ipcMain.handle('backup:create', async (_evt, customPath) => {
  let destPath = customPath;
  if (!destPath) {
    const ts = new Date().toISOString().split('T')[0];
    const result = await require('electron').dialog.showSaveDialog(mainWindow, {
      title: 'حفظ نسخة احتياطية',
      defaultPath: `proquote_backup_${ts}.pqbak`,
      filters: [{ name: 'ProQuote Backup', extensions: ['pqbak'] }]
    });
    if (result.canceled || !result.filePath) return { canceled: true };
    destPath = result.filePath;
  }
  try {
    const res = db.createBackup(destPath, false);
    return { success: true, ...res };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// شركة النسخة الاحتياطية من ميتا الملف — null للملفات القديمة بلا ميتا
function readBackupMeta(filePath) {
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const meta = parsed && parsed.meta;
    return (meta && (meta.companyId != null || meta.company)) ? { company: meta.company || null, companyId: meta.companyId } : null;
  } catch (_) { return null; }
}

ipcMain.handle('backup:restore', async (_evt, srcPath, opts) => {
  let filePath = srcPath;
  if (!filePath) {
    const result = await require('electron').dialog.showOpenDialog(mainWindow, {
      title: 'استعادة من نسخة احتياطية',
      filters: [{ name: 'ProQuote Backup', extensions: ['pqbak'] }, { name: 'JSON', extensions: ['json'] }],
      properties: ['openFile']
    });
    if (result.canceled || !result.filePaths.length) return { canceled: true };
    filePath = result.filePaths[0];
  }
  // نسخة شركة أخرى لا تُستبدل بها بيانات الشركة الحالية بصمت: تُرفض حتى يكتب
  // المستخدم اسم الشركة الحالية تأكيداً (opts.force) — فلا يظهر لشركة ما ليس لها
  try {
    const meta = readBackupMeta(filePath);
    const cur = companies.active();
    const foreign = !!(meta && cur && meta.companyId != null
      && Number(meta.companyId) !== Number(cur.id)
      && String(meta.company || '') !== String(cur.name));
    if (foreign && !(opts && opts.force)) {
      return { success: false, foreign: true, backupCompany: meta.company || ('#' + meta.companyId), currentCompany: cur.name };
    }
    const res = db.restoreBackup(filePath);
    return { success: true, ...res, foreign };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('backup:list', () => db.listBackups());
ipcMain.handle('backup:auto', () => { const p = db.autoBackup(); return { success: !!p, path: p }; });

// ---------- الترحيل التلقائي (localStorage → ملف البيانات) ----------
ipcMain.handle('migration:check', () => migration.detectLegacyData());
ipcMain.handle('migration:run', (_evt, source) => migration.runMigration(source, mainWindow));
ipcMain.handle('migration:status', () => migration.getStatus());

// ---------- التصدير/الاستيراد (توافق مع expAll/impAll الأصليين) ----------
// يعمل على ملف البيانات الدائم مباشرة
ipcMain.handle('export:all', () => {
  const data = db.getAll();
  return data; // الواجهة تبني JSON الكامل وتُحمّله
});

ipcMain.handle('import:all', (_evt, dataObj) => {
  db.replaceAll(dataObj);
  return { success: true, keyCount: Object.keys(dataObj).length };
});

// ---------- الترخيص ----------
ipcMain.handle('license:getState', () => license.getState());
ipcMain.handle('license:isLicensed', () => license.isLicensed());
ipcMain.handle('license:activate', (_evt, key) => license.activate(key));
ipcMain.handle('license:deviceId', () => license.getShortDeviceId());
ipcMain.handle('license:hasFeature', (_evt, feature) => license.hasFeature(feature));
ipcMain.handle('license:getTier', () => license.getTier());
ipcMain.handle('license:features', () => license.getAvailableFeatures());
ipcMain.handle('license:sections', () => license.getAllowedSections());
ipcMain.handle('license:sectionAllowed', (_evt, sec) => license.sectionAllowed(sec));

// ===== حد محاولات تسجيل الدخول: خمس محاولات فاشلة خلال عشر دقائق لكل اسم مستخدم توقف دخوله خمس دقائق =====
// الحالة في الخلفية وعلى الجهاز وحده (لا في قاعدة الشركة ولا نسخها) — ويصلها اسم المستخدم لا الرمز
ipcMain.handle('auth:throttle', (_evt, action, name) => require('./login-throttle').call(action, name));

// ===== ذاكرة الطابعات: طباعة صامتة على طابعة محددة لكل قسم =====
// سرد طابعات النظام (نافذة مخفية مؤقتة)
ipcMain.handle('print:snapshot', async (_evt, o) => require('./snapshot').snapshotCapture(o || {}));

ipcMain.handle('print:getPrinters', async () => {
  try {
    const w = new BrowserWindow({ show: false, webPreferences: { sandbox: false } });
    try { return await w.webContents.getPrintersAsync(); }
    finally { try { w.destroy(); } catch (_) {} }
  } catch (e) { return []; }
});

// طباعة HTML صامتة على طابعة بعينها — baseHref يحفظ الخطوط والأصول النسبية (شعار/خطوط)
// PQ_PRINT_DRY=1: تشغيل جاف للفحص بلا استهلاك ورق (يعيد ما كان سيُطبع عليه)
ipcMain.handle('print:html', async (_evt, o) => {
  const opts = o || {};
  const pw = parseFloat(opts.pageWmm) || 0, ph = parseFloat(opts.pageHmm) || 0, pauto = opts.pageAuto === true;
  if (process.env.PQ_PRINT_DRY === '1') {
    return { ok: true, dry: true, deviceName: opts.printer || null, pageSize: { w: pw, h: ph, auto: pauto }, len: (opts.html || '').length };
  }
  let win = null, tmpFile = null;
  // ملف مؤقت يُحذف فور انتهاء المهمة (يضم محتوى المستند)
  const dropTmp = () => { if (tmpFile) { try { fs.unlinkSync(tmpFile); } catch (_) {} tmpFile = null; } };
  try {
    // «الطول التلقائي» يُقاس من scrollHeight وهو لا يقل عن ارتفاع النافذة — فنافذة قصيرة حتى لا يُحتسب طول النافذة (600px) طولاً للورقة
    win = new BrowserWindow({ show: false, width: 800, height: (pw > 0 && (pauto || ph <= 0)) ? 100 : 600, webPreferences: { sandbox: false, backgroundThrottling: false } });
    let html = String(opts.html || '');
    const base = String(opts.baseHref || '');
    // حقن <base> فقط إن لم يوجد (تجنب الازدواج)
    if (base && !/<base[\s>]/i.test(html)) {
      if (/<head[^>]*>/i.test(html)) html = html.replace(/<head[^>]*>/i, m => m + '<base href="' + base.replace(/"/g, '%22') + '">');
      else html = '<base href="' + base.replace(/"/g, '%22') + '">' + html;
    }
    // التحميل من ملف مؤقت (أصل file:) بدل data: URL — نافذة data: ذات أصل مغلق فيمنع Chromium تحميل
    // الخطوط وملفات CSS المحلية (Not allowed to load local resource) فكانت كل المطبوعات تخرج بخطوط النظام
    tmpFile = path.join(app.getPath('userData'), 'pq-print-' + Date.now() + '-' + Math.round(Math.random() * 1e6) + '.html');
    fs.writeFileSync(tmpFile, html, 'utf8');
    await win.webContents.loadFile(tmpFile);
    dropTmp();
    // انتظار تحميل الخطوط فعلياً (بمهلة قصوى) ثم استقرار صور QR
    await Promise.race([
      win.webContents.executeJavaScript('document.fonts && document.fonts.ready ? document.fonts.ready.then(() => 1) : 1', true).catch(() => 1),
      new Promise(r => setTimeout(r, 2500))
    ]);
    await new Promise(r => setTimeout(r, 350));
    // المقاس بالمايكرون (واجهة Electron) — «الطول التلقائي» يُقاس من المحتوى الفعلي
    let pageSize = null;
    if (pw > 0) {
      let hmm = ph;
      if (pauto || hmm <= 0) {
        try {
          const px = await win.webContents.executeJavaScript('Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0)', true);
          hmm = Math.max(10, Math.round((px / 96) * 25.4)); // px→مم (96dpi)
        } catch (_) { hmm = 100; }
      }
      pageSize = { width: Math.max(353, Math.round(pw * 1000)), height: Math.max(353, Math.round(hmm * 1000)) };
    }
    // PQ_PRINT_DRY=load: تحميل فعلي (ملف مؤقت + خطوط) وقياس ثم العودة بلا طباعة — للفحص الآلي
    if (process.env.PQ_PRINT_DRY === 'load') {
      let fonts = -1; try { fonts = await win.webContents.executeJavaScript('document.fonts ? document.fonts.size : -1', true); } catch (_) {}
      setTimeout(() => { try { win.destroy(); } catch (_) {} }, 100);
      return { ok: true, dry: true, fonts, pageSize, deviceName: opts.printer || null, len: html.length };
    }
    // الطابعة: deviceName (أي اسم آخر يُتجاهل بصمت) + callback حتى ترد الطابعة فعلياً
    // marginMode: 'none' للملصقات والبوليصة exact (القالب يضم حشواته)
    // 'default' لمستندات A4 — هوامش Chromium الافتراضية تمتص الحد غير القابل للطباعة (السلوك القديم السليم)
    const _mm = opts.marginMode || 'none';
    const printOpts = {
      deviceName: opts.printer || undefined,
      silent: opts.silent !== false,
      printBackground: true,
      landscape: !!opts.landscape,
      margins: { marginType: (_mm === 'default') ? 'default' : 'none' }
    };
    if (opts.scaleFactor && opts.scaleFactor > 0) printOpts.scaleFactor = opts.scaleFactor;
    if (pageSize) printOpts.pageSize = pageSize;
    const result = await new Promise((resolve) => {
      let done = false;
      const finish = (r) => { if (!done) { done = true; resolve(r); } };
      try {
        win.webContents.print(printOpts, (success, failureReason) => {
          if (success) finish({ ok: true, deviceName: opts.printer || null, pageSize: pageSize });
          else finish({ ok: false, error: failureReason || 'رفضت الطابعة المهمة' });
        });
      } catch (e) { finish({ ok: false, error: e.message }); }
      setTimeout(() => finish({ ok: false, error: 'انتهت مهلة رد الطابعة (60 ثانية) — تحقق أنها تعمل' }), 60000);
    });
    setTimeout(() => { try { if (win) win.destroy(); } catch (_) {} }, result.ok ? 1500 : 300);
    return result;
  } catch (e) {
    dropTmp();
    setTimeout(() => { try { if (win) win.destroy(); } catch (_) {} }, 300);
    return { ok: false, error: (e && e.message) || 'فشلت الطباعة' };
  }
});
// قنوات الفاتورة الإلكترونية v2 (منظومات متعددة + فحص اتصال + تقديم من الخلفية)
// ===== المستندات: دمج كل ملفات المجلد (صور + PDF) في ملف PDF واحد =====

// ===== الماسح الضوئي (Windows Image Acquisition عبر PowerShell) =====
ipcMain.handle('scanner:acquire', async (_evt, cfg) => require('./scanner').acquireScanner(cfg));

ipcMain.handle('dc:mergeAll', async (_evt, payload) => {
  try {
    const files = (payload && payload.files || []).filter(x => x && x.data);
    if (!files.length) return { ok: false, error: 'لا توجد ملفات للدمج' };
    const out = await PDFDocument.create();
    let pages = 0;
    for (const x of files) {
      const b64 = String(x.data || '').split(',')[1] || '';
      const buf = Buffer.from(b64, 'base64');
      const mime = String(x.type || '').toLowerCase();
      try {
        if (mime.includes('pdf')) {
          const src = await PDFDocument.load(buf, { ignoreEncryption: true });
          const cp = await out.copyPages(src, src.getPageIndices());
          cp.forEach(pg => { out.addPage(pg); pages++; });
        } else if (mime.includes('png')) {
          const img = await out.embedPng(buf);
          const pg = out.addPage([img.width, img.height]);
          pg.drawImage(img, { x: 0, y: 0, width: img.width, height: img.height });
          pages++;
        } else if (mime.includes('jpeg') || mime.includes('jpg')) {
          const img = await out.embedJpg(buf);
          const pg = out.addPage([img.width, img.height]);
          pg.drawImage(img, { x: 0, y: 0, width: img.width, height: img.height });
          pages++;
        }
      } catch (e) { console.error('[dc-merge] skip', (x.title || x.name || ''), e.message); }
    }
    if (!pages) return { ok: false, error: 'تعذر دمج الملفات — الصيغ غير مدعومة للدمج' };
    const bytes = await out.save();
    return { ok: true, pages, b64: Buffer.from(bytes).toString('base64'), name: ((payload && payload.name) || 'folder') };
  } catch (e) {
    return { ok: false, error: (e && e.message) || 'فشل الدمج' };
  }
});

ipcMain.handle('einvoice:authorities', () => einvoice.listAuthorities());
ipcMain.handle('einvoice:list', () => einvoice.listProfiles());
ipcMain.handle('einvoice:save', (_evt, p) => einvoice.saveProfile(p));
ipcMain.handle('einvoice:delete', (_evt, id) => einvoice.deleteProfile(id));
ipcMain.handle('einvoice:setDefault', (_evt, id) => einvoice.setDefaultProfile(id));
ipcMain.handle('einvoice:migrate', (_evt, legacyCfg) => einvoice.migrateLegacy(legacyCfg));
ipcMain.handle('einvoice:test', (_evt, id) => einvoice.testConnection(id));
ipcMain.handle('einvoice:signerStatus', (_evt, id) => einvoice.signerStatus(id));
ipcMain.handle('einvoice:submit', (_evt, profileId, doc) => einvoice.submitInvoice(profileId, doc));
ipcMain.handle('einvoice:logs', () => einvoice.logs());


// منع إنشاء نوافذ عرض إضافية غير مرغوبة تلقائياً
app.on('web-contents-created', (_event, contents) => {
  contents.on('will-attach-webview', (e) => e.preventDefault());
});

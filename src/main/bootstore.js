// ============================================================
// ProQuote — تحميل شركة الجهاز عند الإقلاع ومزامنة ذاكرة الواجهة مع قاعدتها
// ذاكرة الواجهة (localStorage) مخزن واحد مشترك بين كل الشركات، وقاعدة كل
// شركة ملف مستقل. هذا الموديول هو ما يجعل الذاكرة «ملك الشركة النشطة فقط»:
//   • storage:boot (متزامن): من الشركة النشطة، وهل هو أول تحميل لهذه النافذة
//     (فَتُبنى الذاكرة من القاعدة دوماً)، وهل ثمّة استرجاع معلّق
//   • storage:getAllSync (متزامن): بيانات الواجهة من قاعدة الشركة النشطة
//   • storage:bootDone: محو علم الاسترجاع بعد اكتمال التحميل
//   • storage:mirror / storage:removeKeys: دفع ما تغيّر ومسح ما حُذف
//   • storage:reloadFromDb: طلب إعادة تحميل من القاعدة عند الإقلاع القادم
// التحميل يتم في الـ preload قبل أي سطر من صفحة البرنامج.
// ============================================================
const { ipcMain } = require('electron');
const companies = require('./companies');
const db = require('./db');

// ---------- ملكية المفاتيح داخل قاعدة الشركة ----------
// الواجهة تملك كل مفتاح ما عدا المفاتيح المعروفة التي تكتبها العملية الرئيسية
// مباشرة: لا تُسترجع إلى الذاكرة ولا تُكتب منها فوق القاعدة — فكانت مزامنة
// الواجهة (القديمة) ترجع نسخة قديمة من ملفات الفاتورة الإلكترونية فوق ما
// تحفظه العملية الرئيسية بعد أي تعديل. (قائمة صريحة: كل ما عداها ملك الواجهة)
const MAIN_KEYS = ['ei_profiles_v1', 'ei_logs_v1', 'pq_files_index', '__data_version__', '__migrated__', '__migrated_date__'];
// هوية الشركة على هذا الجهاز وكل ما يختاره الجهاز من ERP — قسم ERP المفتوح أخيراً (pqerp_prof:…) وتفضيلات
// ذاكرة الجهاز (بادئة الكود المولّد pqerp:gen، البحث الخارجي في الماسح pqerp:scan، صوت شاشة المطبخ pqerp:kds_sound…)
// — محلية فقط، لا تُخزن في قاعدة الشركة ولا تذهب مع نسخها: فكل مفتاح يبدأ بـ pqerp_ أو pqerp: محلي
const LOCAL_KEY = /^(pq5_cid|pqerp_.*|pqerp:.*)$/;
// بيانات ملفات المستندات (سجل لكل ملف) — تبقى في القاعدة وحدها ولا تُحمَّل في ذاكرة الصفحة
// (سقفها نحو 10MB، وكانت الملفات كلها في مفتاح واحد تملؤه بعد صفحات مسح قليلة)
const docblobs = require('./docblobs');

function isMainKey(k) { return MAIN_KEYS.indexOf(String(k)) >= 0; }
function isRendererKey(k) { return !isMainKey(k) && !LOCAL_KEY.test(String(k)); }
// ما يُحمَّل في ذاكرة الواجهة من القاعدة: مفاتيح الواجهة دون سجلات الملفات
function isBootKey(k) { return isRendererKey(k) && !docblobs.isBlobKey(k); }

// بيانات الواجهة من قاعدة الشركة النشطة (المفاتيح التي تملكها الواجهة فقط)
// تُقرأ مفتاحاً مفتاحاً لا دفعة واحدة: بيانات الملفات الكبيرة لا تُجلب أصلاً
function rendererData() {
  try { docblobs.migrate(); } catch (_) {}
  const out = {};
  const ks = db.keys();
  for (let i = 0; i < ks.length; i++) if (isBootKey(ks[i])) out[ks[i]] = db.getItem(ks[i]);
  return out;
}

// النوافذ التي حمّلت في هذه العملية: أول تحميل لكل نافذة يُبنى من القاعدة دائماً
const _loaded = new WeakSet();

function registerIpc() {
  // ---------- الإقلاع (متزامن: الـ preload ينتظرها قبل أي كود للصفحة) ----------
  ipcMain.on('storage:boot', (e) => {
    try {
      const cur = companies.active();
      const first = !_loaded.has(e.sender);
      _loaded.add(e.sender);
      e.returnValue = {
        cid: cur ? String(cur.id) : null,
        name: cur ? cur.name : null,
        pending: companies.isRestorePending(),
        first
      };
    } catch (err) {
      e.returnValue = { cid: null, name: null, pending: false, first: true, error: err.message };
    }
  });
  ipcMain.on('storage:getAllSync', (e) => {
    try { e.returnValue = rendererData(); } catch (err) { e.returnValue = null; }
  });
  // إشارة (send) لا طلباً (invoke): الـ preload يخبر باكتمال التحميل فيمسح العلم —
  // وإلا تُعاد المحاولة في الإقلاع القادم
  ipcMain.on('storage:bootDone', () => { companies.clearRestorePending(); });
  ipcMain.handle('storage:reloadFromDb', () => { companies.setRestorePending(); return true; });

  // ---------- المزامنة ----------
  // دفعة واحدة في معاملة واحدة: المفاتيح المتغيرة فقط من الواجهة
  ipcMain.handle('storage:mirror', (_e, obj) => {
    if (!obj || typeof obj !== 'object') return { ok: false, error: 'bad-request' };
    if (companies.isSwitching()) return { ok: false, error: 'switching' };
    const clean = {};
    for (const k in obj) if (isBootKey(k)) clean[k] = obj[k];
    db.setMany(clean);
    return { ok: true, n: Object.keys(clean).length };
  });
  // مسح فعلي من القاعدة (وليس من الذاكرة فقط) — سجلات الملفات تُمسح بقناتها الخاصة
  ipcMain.handle('storage:removeKeys', (_e, keys) => {
    if (!Array.isArray(keys)) return false;
    if (companies.isSwitching()) return false;
    db.removeKeys(keys.filter(isBootKey));
    return true;
  });

  // ---------- معلومات وبذرة الشركات ----------
  ipcMain.handle('companies:inspect', (_e, id) => companies.inspect(id));
  ipcMain.handle('companies:seedSettings', (_e, id, json) => companies.seedSettings(id, json));
}

module.exports = { registerIpc, isMainKey, isRendererKey, isBootKey, rendererData };

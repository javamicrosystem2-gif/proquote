// ============================================================
// ProQuote — نظام ترحيل البيانات + فحص الصحة + التراجع التلقائي
// يضمن عدم فقد أي أدوات أو بيانات عند التحديثات المستقبلية
// ============================================================
const fs = require('fs');
const path = require('path');
const { app } = require('electron');
const db = require('./db');

const DATA_VERSION_KEY = '__data_version__';

// ---------- 1) سجل الترحيلات (يُضاف هنا مستقبلاً) ----------
// كل ترحيل: { from: '5.3', to: '5.4', run(data) { ... return data } }
const MIGRATIONS = [
  // مثال مستقبلي:
  // { from: '5.4.0', to: '5.5.0', run(data) { data.newKey = 'value'; return data } }
];

// ---------- 2) تشغيل الترحيلات عند اختلاف الإصدار ----------
function runDataMigrations() {
  try {
    const appVersion = app.getVersion() || '5.4.0';
    const storedVersion = db.getItem(DATA_VERSION_KEY);
    if (!storedVersion) {
      // أول مرة — تخزين الإصدار الحالي
      db.setItem(DATA_VERSION_KEY, appVersion);
      db.flush();
      console.log('[migration] Data version initialized:', appVersion);
      return { migrated: false, from: null, to: appVersion };
    }
    if (storedVersion === appVersion) {
      return { migrated: false, from: storedVersion, to: appVersion };
    }
    // الإصدار مختلف — تشغيل الترحيلات المناسبة
    console.log('[migration] Data version change detected:', storedVersion, '→', appVersion);
    let applied = 0;
    MIGRATIONS.forEach(m => {
      if (m.from === storedVersion) {
        try {
          const data = db.getAll();
          const newData = m.run(data);
          if (newData) db.replaceAll(newData);
          applied++;
          console.log('[migration] Applied:', m.from, '→', m.to);
        } catch (e) { console.error('[migration] Failed:', m.from, '→', m.to, e.message); }
      }
    });
    db.setItem(DATA_VERSION_KEY, appVersion);
    db.flush();
    return { migrated: true, from: storedVersion, to: appVersion, applied };
  } catch (e) {
    console.error('[migration] Error:', e.message);
    return { migrated: false, error: e.message };
  }
}

// ---------- 3) فحص صحة البيانات عند الإقلاع ----------
function healthCheck() {
  const results = { jsonValid: false, hasKeys: false, keyCount: 0, recovered: false };
  try {
    const dataPath = db.getDataPath();
    if (!fs.existsSync(dataPath)) {
      console.log('[health] Data file not found (first run?) — OK');
      results.jsonValid = true; results.hasKeys = true;
      return results;
    }
    // محرك SQLite: الفحص عبر فتح القاعدة وقراءة المفاتيح فعلياً
    // (فساد القاعدة يُعالج داخل db.open() بالاسترجاع من آخر نسخة)
    try {
      const n = db.keys().length;
      results.jsonValid = true;
      results.keyCount = n;
      results.hasKeys = n > 0;
      if (!results.hasKeys) console.warn('[health] Data store has 0 keys');
      console.log('[health] OK —', n, 'keys');
    } catch (dbErr) {
      console.error('[health] Data store corrupt:', dbErr.message);
      // محاولة الاستعادة من آخر نسخة احتياطية
      try {
        const backups = db.listBackups();
        if (backups && backups.length > 0) {
          const latest = backups[0]; // sorted by mtime desc
          console.log('[health] Attempting recovery from:', latest.name);
          const restoreResult = db.restoreBackup(latest.path);
          const n = (restoreResult && restoreResult.keyCount) || 0;
          if (n > 0) {
            results.recovered = true;
            results.jsonValid = true;
            results.keyCount = n;
            results.hasKeys = true;
            console.log('[health] Recovery successful —', n, 'keys restored');
          }
        }
      } catch (re) { console.error('[health] Recovery failed:', re.message); }
    }
  } catch (e) {
    console.error('[health] Unexpected error:', e.message);
  }
  return results;
}

// ---------- 4) آلية التراجع التلقائي (3 إخفاقات → استعادة) ----------
// العلم لكل شركة على حدة (فلا يتراكم التبديل بين الشركات)، ويُمسح عند نجاح البدء
// وعند إعادة التشغيل المقصودة والخروج الطبيعي — فلا يُحتسب إلا تعثر حقيقي:
// ثلاثة بدءات متتالية انتهت كلٌ منها قبل 10 ثوانٍ من غير خروج نظيف.
function bootFlagPath(cid) { return path.join(app.getPath('userData'), '_boot-c' + cid + '.flag'); }
function activeCid() { try { return String(require('./companies').active().id); } catch (_) { return 'x'; } }

function initBootFlag() {
  const cid = activeCid();
  const fp = bootFlagPath(cid);
  let count = 0;
  try {
    if (fs.existsSync(fp)) { count = parseInt(fs.readFileSync(fp, 'utf8')) || 0; }
    count++;
    fs.writeFileSync(fp, String(count));
    console.log('[boot] Startup count:', count);
  } catch (e) { console.error('[boot] Flag error:', e.message); return { count: 0, cid, rollback: null }; }
  let rollback = null;
  if (count >= 3) {
    console.warn('[boot] 3+ failed startups — rolling back to last backup');
    try {
      const backups = db.listBackups();
      if (backups && backups.length > 0) {
        // القاعدة الحالية تُحفظ أولاً كما هي — لا تُهدر بيانات أبداً ولو كان التراجع غير مطلوب
        let kept = null;
        try {
          const src = db.getDataPath();
          kept = src + '.pre-rollback-' + Date.now();
          fs.copyFileSync(src, kept);
          try { if (fs.existsSync(src + '-wal')) fs.copyFileSync(src + '-wal', kept + '-wal'); } catch (_) {}
        } catch (ce) { kept = null; console.error('[boot] تعذر حفظ نسخة ما قبل التراجع:', ce.message); }
        // وما تضيفه الوحدات الاختيارية (نظام ERP) يُحفظ كذلك قبل استبداله بما في النسخة
        try { require('./extensions').notifyBeforeRestore({ kvFile: db.getDataPath() }); } catch (_) {}
        db.restoreBackup(backups[0].path);
        rollback = { backup: backups[0].name, kept };
        console.log('[boot] Rolled back to:', backups[0].name, kept ? '(القاعدة السابقة محفوظة: ' + path.basename(kept) + ')' : '');
      }
    } catch (e) { console.error('[boot] Rollback failed:', e.message); }
    // إعادة العداد
    try { fs.writeFileSync(fp, '0'); } catch (_) {}
    // الذاكرة تُملأ من القاعدة المُرجَعة أيضاً — وإلا أعادتها المزامنة كما كانت
    if (rollback) { try { require('./companies').setRestorePending(); } catch (_) {} }
  }
  return { count, cid, rollback };
}

function clearBootFlag() {
  // علم الشركة النشطة + أي علم تراثي مشترك بين الشركات
  try { fs.unlinkSync(bootFlagPath(activeCid())); } catch (_) {}
  try { fs.unlinkSync(path.join(app.getPath('userData'), '_boot.flag')); } catch (_) {}
}

// ---------- 5) التهيئة الكاملة (تُستدعى من main.js) ----------
function init() {
  const flag = initBootFlag();
  const health = healthCheck();
  const migrationResult = runDataMigrations();
  // إذا وصلنا هنا — الإقلاع نجح
  setTimeout(() => { clearBootFlag(); }, 10000); // مسح العلامة بعد 10 ثوانٍ (تأكيد النجاح)
  return { bootCount: flag.count, cid: flag.cid, rollback: flag.rollback, health, migrationResult };
}

module.exports = { init, healthCheck, runDataMigrations, initBootFlag, clearBootFlag, DATA_VERSION_KEY };

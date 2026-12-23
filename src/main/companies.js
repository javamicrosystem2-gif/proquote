// ============================================================
// ProQuote — إدارة الشركات (Multi-tenancy بعزل ملفات كامل)
// السجل: companies/registry.db  → جدول companies
// بيانات كل شركة: companies/c<id>.db (مخزن kv مستقل تماماً)
// النسخ الاحتياطية: companies/c<id>.backups/
// عند أول تشغيل: تُنشأ شركة «شركتي» وتمتص البيانات الحالية
// (proquote.data.db القديم أو proquote.data.json) كما هي.
// ============================================================

const { app } = require('electron');
const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');
const { createKvStore } = require('./kvstore');

let _reg = null;            // اتصال سجل الشركات
let _activeId = null;       // الشركة النشطة حالياً
let _activeStore = null;    // مخزن الشركة النشطة
let _switching = false;     // حارس: نرفض كتابات التخزين أثناء التبديل

function companiesDir() { return path.join(app.getPath('userData'), 'companies'); }
function registryPath() { return path.join(companiesDir(), 'registry.db'); }
function legacyJsonPath() { return path.join(app.getPath('userData'), 'proquote.data.json'); }
function legacyDbPath() { return path.join(app.getPath('userData'), 'proquote.data.db'); }
function legacyBackupsDir() { return path.join(app.getPath('userData'), 'backups'); }

function companyDbFile(id) { return path.join(companiesDir(), 'c' + id + '.db'); }
function companyBackupDir(id) { return path.join(companiesDir(), 'c' + id + '.backups'); }
function pendingPath() { return path.join(companiesDir(), 'restore-pending.flag'); }

function registry() {
  if (_reg) return _reg;
  fs.mkdirSync(companiesDir(), { recursive: true });
  _reg = new Database(registryPath());
  _reg.pragma('journal_mode = WAL');
  _reg.pragma('busy_timeout = 5000');
  _reg.exec(`
    CREATE TABLE IF NOT EXISTS companies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL COLLATE NOCASE UNIQUE,
      is_default INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
  `);
  return _reg;
}

// ---------- علم «استرجاع معلّق» ----------
// يُكتب قبل التبديل، وعند الإقلاع التالي تُملأ ذاكرة الواجهة من قاعدة الشركة
// النشطة أياً كان فيها ثم يُمسح — فلا تُعتمد بيانات شركة أخرى عالقة بالذاكرة
// أبداً، مهما كان وصل القرص من مسح أو كتابة قبل إعادة التشغيل.
function setRestorePending() {
  try {
    fs.mkdirSync(companiesDir(), { recursive: true });
    fs.writeFileSync(pendingPath(), String(Date.now()));
  } catch (e) { console.error('[companies] تعذر كتابة علم الاسترجاع:', e.message); }
}
function clearRestorePending() { try { fs.unlinkSync(pendingPath()); } catch (_) {} }
function isRestorePending() { try { return fs.existsSync(pendingPath()); } catch (_) { return false; } }

// ---------- التهيئة (كسولة — تُنفَّذ قبل أي استخدام) ----------
function init() {
  const reg = registry();
  const rows = reg.prepare('SELECT * FROM companies ORDER BY is_default DESC, id ASC').all();
  if (!rows.length) {
    // أول تشغيل: شركة افتراضية «شركتي» تمتص أي بيانات موجودة كما هي
    const info = reg.prepare('INSERT INTO companies(name, is_default, created_at) VALUES (?, 1, ?)').run('شركتي', Date.now());
    const id = info.lastInsertRowid;
    absorbLegacyInto(id);
    console.log('[companies] أُنشئت الشركة الافتراضية «شركتي» (id=' + id + ')');
    _activeId = id;
    _activeStore = null;
  }
}

// نقل البيانات القديمة (قاعدة 9.8.0 الجذرية أو JSON الأقدم) إلى شركة id
function absorbLegacyInto(id) {
  const dbFile = companyDbFile(id);
  try {
    // 1) قاعدة الجذر من الإصدار 9.8.0 → نقل الملف كما هو (بلا أي إعادة كتابة)
    if (fs.existsSync(legacyDbPath()) && !fs.existsSync(dbFile)) {
      fs.mkdirSync(companiesDir(), { recursive: true });
      fs.renameSync(legacyDbPath(), dbFile);
      // ملفات WAL/SHM المرافقة إن وجدت
      for (const ext of ['-wal', '-shm']) {
        try { if (fs.existsSync(legacyDbPath() + ext)) fs.renameSync(legacyDbPath() + ext, dbFile + ext); } catch (_) {}
      }
      console.log('[companies] امتُصّت قاعدة البيانات الجذرية إلى الشركة c' + id);
    }
    // 2) نسخ احتياطية الجذر القديمة → مجلد نسخ الشركة (تظل قابلة للاستعادة)
    const legacyBak = legacyBackupsDir();
    const dstBak = companyBackupDir(id);
    if (fs.existsSync(legacyBak) && !fs.existsSync(dstBak)) {
      try {
        fs.mkdirSync(dstBak, { recursive: true });
        const baks = fs.readdirSync(legacyBak).filter(f => f.endsWith('.pqbak'));
        for (const f of baks) { try { fs.renameSync(path.join(legacyBak, f), path.join(dstBak, f)); } catch (_) {} }
        if (baks.length) console.log('[companies] نُقلت ' + baks.length + ' نسخة احتياطية قديمة إلى الشركة c' + id);
      } catch (_) {}
    }
    // 3) JSON التراثي (قبل 9.8.0) — يرحّله المخزن نفسه عند أول فتح
  } catch (err) {
    console.error('[companies] فشل استيعاب البيانات القديمة:', err.message);
  }
}

// ---------- الشركة النشطة ومخزنها ----------
function active() {
  init();
  const row = registry().prepare('SELECT * FROM companies WHERE id = ?').get(_activeIdOf());
  return row ? { id: row.id, name: row.name, isDefault: !!row.is_default, createdAt: row.created_at } : null;
}

function _activeIdOf() {
  if (_activeId != null) return _activeId;
  const row = registry().prepare('SELECT id FROM companies WHERE is_default = 1').get()
    || registry().prepare('SELECT id FROM companies ORDER BY id ASC LIMIT 1').get();
  if (!row) return null;
  _activeId = row.id;
  return _activeId;
}

// ملف JSON التراثي ملك الشركة الأولى فقط — لا ترثه الشركات الجديدة (عزل تام)
function _storeOpts(id) {
  return {
    dbFile: companyDbFile(id),
    backupDir: companyBackupDir(id),
    jsonLegacy: (Number(id) === 1) ? legacyJsonPath() : null
  };
}

function activeStore() {
  if (_activeStore) return _activeStore;
  init();
  const id = _activeIdOf();
  if (!id) throw new Error('لا توجد شركات مسجلة');
  _activeStore = createKvStore(_storeOpts(id));
  return _activeStore;
}

function isSwitching() { return _switching; }
function setSwitchingDone() { _switching = false; }

function _isActive(id) { return _activeId != null && Number(_activeId) === Number(id); }

function _hasAutoToday(store) {
  try {
    const today = new Date().toDateString();
    return store.listBackups().some(b => b.name.startsWith('auto-') && new Date(b.mtime).toDateString() === today);
  } catch (_) { return true; }
}

// ---------- العمليات ----------
function list() {
  init();
  return registry().prepare('SELECT id, name, is_default AS isDefault, created_at AS createdAt FROM companies ORDER BY is_default DESC, id ASC').all();
}

function create(name) {
  init();
  const clean = String(name || '').trim();
  if (!clean) return { ok: false, error: 'أدخل اسم الشركة' };
  if (clean.length > 60) return { ok: false, error: 'الاسم طويل جداً (60 حرفاً كحد أقصى)' };
  try {
    const info = registry().prepare('INSERT INTO companies(name, is_default, created_at) VALUES (?, 0, ?)').run(clean, Date.now());
    const id = info.lastInsertRowid;
    // فتح فوري لإنشاء الملف والجداول (شركة فارغة جاهزة)
    const s = createKvStore(Object.assign(_storeOpts(id), { jsonLegacy: null }));
    s.open(); s.forceFlush(); s.close();
    console.log('[companies] أُنشئت شركة: ' + clean + ' (id=' + id + ')');
    return { ok: true, id: Number(id), name: clean };
  } catch (e) {
    if (String(e.message).includes('UNIQUE')) return { ok: false, error: 'يوجد شركة بهذا الاسم بالفعل' };
    return { ok: false, error: e.message };
  }
}

// تعيين افتراضية + تبديل الاتصال — تُستدعى من IPC ثم يعيد المُرسل تحميل الواجهة
function setDefault(id) {
  init();
  const reg = registry();
  const row = reg.prepare('SELECT * FROM companies WHERE id = ?').get(id);
  if (!row) return { ok: false, error: 'الشركة غير موجودة' };
  if (row.is_default && _isActive(id) && _activeStore) return { ok: true, already: true };

  const prevId = _activeId;
  const prevHadStore = !!_activeStore;
  // حارس: منع أي كتابات جديدة على المخزن أثناء التبديل
  _switching = true;
  let pendingSet = false;
  try {
    if (_activeStore) {
      try { _activeStore.forceFlush(); } catch (_) {}
      // كل جلسة عمل تنتهي بنسخة: نسخة لليوم للشركة المغادرة إن لم تُؤخذ
      try { if (!_hasAutoToday(_activeStore)) _activeStore.autoBackup(); } catch (e) { console.error('[companies] تعذر نسخ الشركة المغادرة:', e.message); }
      _activeStore.close();
    }
    _activeStore = null;
    // قبل أي تغيير: علم استرجاع معلّق — الإقلاع القادم يملأ ذاكرة الواجهة من قاعدة الشركة النشطة
    setRestorePending();
    pendingSet = true;
    reg.transaction(() => {
      reg.prepare('UPDATE companies SET is_default = 0').run();
      reg.prepare('UPDATE companies SET is_default = 1 WHERE id = ?').run(id);
    })();
    _activeId = Number(id);
    _activeStore = createKvStore(_storeOpts(id));
    _activeStore.open();
    console.log('[companies] ↪ الاتصال الآن بشركة: ' + row.name + ' (c' + id + '.db)');
    return { ok: true, name: row.name };
  } catch (e) {
    // فشل التبديل: إرجاع السجل والمخزن كما كانا — فلا يُفقد شيء ويبقى العلم مرفوعاً عن موضع خطأ
    if (pendingSet) {
      try {
        reg.transaction(() => {
          reg.prepare('UPDATE companies SET is_default = 0').run();
          if (prevId != null && reg.prepare('SELECT id FROM companies WHERE id = ?').get(prevId)) {
            reg.prepare('UPDATE companies SET is_default = 1 WHERE id = ?').run(prevId);
          }
        })();
      } catch (_) {}
      clearRestorePending();
    }
    try { if (_activeStore) _activeStore.close(); } catch (_) {}
    _activeStore = null;
    _activeId = prevId;
    if (prevHadStore && prevId != null) {
      try { _activeStore = createKvStore(_storeOpts(prevId)); _activeStore.open(); } catch (_) { _activeStore = null; }
    }
    return { ok: false, error: e.message };
  } finally {
    _switching = false;
  }
}

function remove(id) {
  init();
  const reg = registry();
  const row = reg.prepare('SELECT * FROM companies WHERE id = ?').get(id);
  if (!row) return { ok: false, error: 'الشركة غير موجودة' };
  if (row.is_default) return { ok: false, error: 'لا يمكن حذف الشركة الافتراضية — عيّن غيرها أولاً' };
  const total = reg.prepare('SELECT COUNT(*) AS c FROM companies').get().c;
  if (total <= 1) return { ok: false, error: 'لا يمكن حذف الشركة الوحيدة' };
  try {
    reg.prepare('DELETE FROM companies WHERE id = ?').run(id);
    // الوحدات الاختيارية (نظام ERP): تغلق قواعدها أولاً كي يمكن حذف ملفاتها على ويندوز
    try { require('./extensions').notifyCompanyRemoved(id); } catch (_) {}
    // كل ما يخص الشركة: القاعدة وملفاتها المرافقة ونسخ ما قبل التراجع وعلم إقلاعها ومجلد النسخ — وقاعدة ERP الخاصة بها
    const base = 'c' + id + '.db', erp = 'c' + id + '.erp.db';
    for (const f of fs.readdirSync(companiesDir())) {
      if (f === base || f.indexOf(base + '.') === 0 || f.indexOf(erp) === 0 || f === '_boot-c' + id + '.flag') {
        try { fs.unlinkSync(path.join(companiesDir(), f)); } catch (_) {}
      }
    }
    try { fs.rmSync(companyBackupDir(id), { recursive: true, force: true }); } catch (_) {}
    console.log('[companies] حُذفت شركة: ' + row.name + ' (id=' + id + ')');
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

// تعديل اسم شركة (اسم فريد — بلا تغيير لبياناتها أو افتراضيتها)
function rename(id, newName) {
  init();
  const reg = registry();
  const clean = String(newName || '').trim();
  if (!clean) return { ok: false, error: 'أدخل الاسم الجديد' };
  if (clean.length > 60) return { ok: false, error: 'الاسم طويل جداً (60 حرفاً كحد أقصى)' };
  const row = reg.prepare('SELECT * FROM companies WHERE id = ?').get(id);
  if (!row) return { ok: false, error: 'الشركة غير موجودة' };
  try {
    const info = reg.prepare('UPDATE companies SET name = ? WHERE id = ?').run(clean, id);
    if (!info.changes) return { ok: false, error: 'تعذر التعديل' };
    // الاسم المطبوع بالمستندات يتبع اسم الشركة إن كان فارغاً أو مطابقاً للاسم القديم
    // (لا يُمسّ إن كان المستخدم وضع اسماً مختلفاً عمداً)
    let patched = null;
    try { patched = _patchDocName(id, row.name, clean); } catch (e) { console.error('[companies] تعذر تحديث الاسم بالمستندات:', e.message); }
    console.log('[companies] أُعيدت تسمية الشركة id=' + id + ' إلى: ' + clean);
    return Object.assign({ ok: true, id: Number(id), name: clean }, patched || {});
  } catch (e) {
    if (String(e.message).includes('UNIQUE')) return { ok: false, error: 'يوجد شركة أخرى بهذا الاسم' };
    return { ok: false, error: e.message };
  }
}

function _patchDocName(id, oldName, newName) {
  const isActive = _isActive(id);
  const s = isActive ? activeStore() : createKvStore(_storeOpts(id));
  try {
    if (!isActive) s.open();
    const raw = s.getItem('pq5_s');
    if (!raw) return null;
    const st = JSON.parse(raw);
    if (!st || typeof st !== 'object') return null;
    const cur = String(st.companyName || '').trim();
    if (cur && cur !== String(oldName).trim()) return null;
    st.companyName = newName;
    const out = JSON.stringify(st);
    s.setItem('pq5_s', out);
    return { patched: true, settings: out, active: isActive };
  } finally {
    if (!isActive) { try { s.forceFlush(); s.close(); } catch (_) {} }
  }
}

// ---------- معلومات الشركة لبطاقتها (من قاعدتها هي) ----------
// الشركات غير النشطة تُقرأ للقراءة فقط — بلا فتح ولا أثر جانبي
function inspect(id) {
  init();
  const row = registry().prepare('SELECT id, name, is_default, created_at FROM companies WHERE id = ?').get(id);
  if (!row) return { ok: false, error: 'الشركة غير موجودة' };
  const isActive = _isActive(id);
  const out = { ok: true, id: row.id, name: row.name, isDefault: !!row.is_default, createdAt: row.created_at, active: isActive };
  let s = null, own = false;
  try {
    if (isActive) s = activeStore();
    else { s = createKvStore(Object.assign(_storeOpts(id), { readonly: true })); s.open(); own = true; }
    try { out.keyCount = s.stats().keys; } catch (_) { out.keyCount = 0; }
    let settings = {};
    try { settings = JSON.parse(s.getItem('pq5_s') || '{}') || {}; } catch (_) {}
    out.docName = settings.companyName || '';
    out.taxNumber = settings.taxNumber || '';
    const count = (k) => { try { const v = JSON.parse(s.getItem(k) || '[]'); return Array.isArray(v) ? v.length : 0; } catch (_) { return 0; } };
    out.clients = count('pq5_c'); out.products = count('pq5_p'); out.quotes = count('pq5_q'); out.users = count('pq5_usr');
  } catch (e) {
    // فشل القراءة ليس «اسماً غير محدد»: البطاقة تُظهر تعذّر القراءة لا تنبيه اسم فارغ
    out.ok = false;
    out.error = e.message;
  }
  try { if (own) s.close(); } catch (_) {}
  try { out.fileBytes = fs.statSync(companyDbFile(id)).size; } catch (_) { out.fileBytes = 0; }
  try { out.backups = fs.readdirSync(companyBackupDir(id)).filter(f => f.endsWith('.pqbak')).length; } catch (_) { out.backups = 0; }
  try { const b = createKvStore(_storeOpts(id)).listBackups(); out.lastBackup = b[0] ? b[0].mtime : 0; } catch (_) { out.lastBackup = 0; }
  return out;
}

// ---------- نسخ الشركات غير النشطة (مسح عند البدء) ----------
// هل تحتاج الشركة نسخة؟ لا نسخة تلقائية، أو قاعدتها تغيّرت بعد آخر نسخة
function needsBackup(id) {
  try {
    const dir = companyBackupDir(id);
    let newest = 0;
    if (fs.existsSync(dir)) {
      for (const f of fs.readdirSync(dir)) {
        if (f.startsWith('auto-') && f.endsWith('.pqbak')) {
          const m = fs.statSync(path.join(dir, f)).mtimeMs;
          if (m > newest) newest = m;
        }
      }
    }
    if (!newest) return true;
    const f = companyDbFile(id);
    let changed = fs.existsSync(f) ? fs.statSync(f).mtimeMs : 0;
    try { if (fs.existsSync(f + '-wal') && fs.statSync(f + '-wal').size > 0) changed = Math.max(changed, fs.statSync(f + '-wal').mtimeMs); } catch (_) {}
    return changed > newest + 1000;
  } catch (_) { return false; }
}

function backupCompany(id) {
  init();
  if (!registry().prepare('SELECT id FROM companies WHERE id = ?').get(id)) return null;
  if (_isActive(id)) return _activeStore ? _activeStore.autoBackup() : null;
  const s = createKvStore(_storeOpts(id));
  try {
    s.open();
    return s.autoBackup();
  } catch (e) {
    console.error('[companies] تعذر نسخ الشركة c' + id + ':', e.message);
    return null;
  } finally {
    try { s.forceFlush(); s.close(); } catch (_) {}
  }
}

// ---------- بذرة إعدادات شركة جديدة ----------
// شركة جديدة تبدأ بإعداداتها الافتراضية واسمها مملوءاً — بلا أي إعداد من شركة أخرى.
function seedSettings(id, json) {
  init();
  if (!registry().prepare('SELECT id FROM companies WHERE id = ?').get(id)) return { ok: false, error: 'الشركة غير موجودة' };
  const isActive = _isActive(id);
  const s = isActive ? activeStore() : createKvStore(_storeOpts(id));
  try {
    if (!isActive) s.open();
    // إن كان للشركة إعدادات بالفعل فلا تُمسّ
    if (s.getItem('pq5_s')) return { ok: true, skipped: true };
    s.setItem('pq5_s', String(json || '{}'));
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message };
  } finally {
    if (!isActive) { try { s.forceFlush(); s.close(); } catch (_) {} }
  }
}

module.exports = {
  init, list, create, setDefault, remove, rename,
  active, activeStore, isSwitching, setSwitchingDone,
  companiesDir, companyDbFile, companyBackupDir,
  setRestorePending, clearRestorePending, isRestorePending,
  inspect, needsBackup, backupCompany, seedSettings
};

'use strict';
// ============================================================
// قاعدة بيانات نظام ERP — ملف علائقي مستقل لكل شركة: companies/c<id>.erp.db
// لا تُضاف إليها المفاتيح العامة (kv) ولا يُكتب فيها شيء خارج مجلد erp/.
// المخطط يرقّم نفسه بـ PRAGMA user_version: كل إضافة لاحقة ملف ترحيل جديد
// (002_…sql فصاعداً) يُطبَّق مرة واحدة، فلا يُمس جدول قائم.
// ============================================================
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const zlib = require('zlib');
const { app } = require('electron');

const MIGRATIONS_DIR = path.join(__dirname, 'migrations');
const _stores = new Map(); // رقم الشركة ← { cid, db, file }
let _Database = null;

class ErpError extends Error {
  constructor(code, message, extra) { super(message); this.code = code || 'ERP_ERROR'; if (extra) this.extra = extra; }
}
const now = () => Date.now();
const uid = () => crypto.randomUUID();

function activeCompanyId() { try { const a = require('../companies').active(); return a ? String(a.id) : null; } catch (_) { return null; } }
function erpFile(cid) { return path.join(app.getPath('userData'), 'companies', 'c' + cid + '.erp.db'); }
// رقم الشركة من مسار قاعدة المفاتيح العامة (…/c<id>.db) — للنسخ الاحتياطي لشركة غير نشطة
function companyIdOfKv(dbFile) { const m = /[\\/]c(\d+)\.db$/.exec(String(dbFile || '')); return m ? m[1] : null; }

function schemaVersion(db) { return db.pragma('user_version', { simple: true }); }
function listTables(db) {
  return db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(r => r.name);
}
function tableColumns(db, table) { return db.prepare('PRAGMA table_info("' + table + '")').all().map(c => c.name); }

function migrate(db) {
  let v = schemaVersion(db);
  const files = fs.readdirSync(MIGRATIONS_DIR).filter(f => /^\d{3}_.*\.sql$/.test(f)).sort();
  for (const file of files) {
    const n = parseInt(file.slice(0, 3), 10);
    if (!(n > v)) continue;
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
    db.transaction(() => { db.exec(sql); db.pragma('user_version = ' + n); })();
    v = n;
  }
  return v;
}

function metaGet(db, key) { try { return (db.prepare('SELECT value FROM erp_meta WHERE key = ?').get(key) || {}).value ?? null; } catch (_) { return null; } }
function metaSet(db, key, value) { db.prepare('INSERT INTO erp_meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, String(value)); }
// معرّف الجهاز: ثابت لكل قاعدة، تميّز به سجلاتها عند مزامنة الأجهزة لاحقاً
function deviceId(db) {
  let d = metaGet(db, 'device_id');
  if (!d) { d = uid(); metaSet(db, 'device_id', d); }
  return d;
}

// فتح مخزن الشركة (يُنشأ ملفه ومخططه عند أول استخدام) — والعملية كلها داخل القفل
function get(cid) {
  const id = cid != null ? String(cid) : activeCompanyId();
  if (id == null) throw new ErpError('NO_COMPANY', 'لا توجد شركة نشطة');
  const cached = _stores.get(id);
  if (cached) {
    try { cached.db.prepare('SELECT 1').get(); return cached; } catch (_) { _stores.delete(id); }
  }
  const file = erpFile(id);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (!_Database) _Database = require('better-sqlite3');
  const db = new _Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  const version = migrate(db);
  metaSet(db, 'schema_version', version);
  // أول فتح بعد الترقية: مهن الأصناف والعملاء القائمة تصير أقساماً مفعّلة (مرة لكل قاعدة)
  try { require('./professions').ensureSeeded(db); } catch (e) { console.error('[erp] تعذر تمكين أقسام المهن من البيانات القائمة:', e && e.message); }
  const store = { cid: id, db, file };
  _stores.set(id, store);
  return store;
}

function hasFile(cid) { try { return fs.existsSync(erpFile(cid)); } catch (_) { return false; } }

function close(cid) {
  const id = cid != null ? String(cid) : activeCompanyId();
  if (id == null) return;
  const st = _stores.get(id);
  if (!st) return;
  _stores.delete(id);
  try { st.db.pragma('wal_checkpoint(TRUNCATE)'); } catch (_) {}
  try { st.db.close(); } catch (_) {}
}
function closeAll() { for (const id of Array.from(_stores.keys())) close(id); }
// يُستدعى قبل حذف الشركة: إغلاق المخزن ثم إزالة الملف وملفاته المرافقة
function removeFiles(cid) { close(cid); for (const ext of ['', '-wal', '-shm']) { try { fs.unlinkSync(erpFile(cid) + ext); } catch (_) {} } }

// ---------- عدادات الترقيم والسلاسل الجاهزة للمزامنة ----------
const NUMBER_PREFIX = { sale: 'S', return: 'R', purchase: 'P', transfer: 'T', count: 'C', shift: 'SH' };
function nextNumber(db, kind, branchId, prefix) {
  const y = new Date().getFullYear();
  const key = 'n:' + kind + ':' + branchId + ':' + y;
  db.prepare('INSERT INTO counters(name,value) VALUES(?,0) ON CONFLICT(name) DO NOTHING').run(key);
  db.prepare('UPDATE counters SET value = value + 1 WHERE name = ?').run(key);
  const n = db.prepare('SELECT value FROM counters WHERE name = ?').get(key).value;
  return (prefix || NUMBER_PREFIX[kind] || 'X') + '-' + y + '-' + String(n).padStart(5, '0');
}
function nextSeq(db) {
  db.prepare('INSERT INTO counters(name,value) VALUES(\'seq\',0) ON CONFLICT(name) DO NOTHING').run();
  db.prepare('UPDATE counters SET value = value + 1 WHERE name = \'seq\'').run();
  return db.prepare('SELECT value FROM counters WHERE name = \'seq\'').get().value;
}
// كل سجل حركة يُسجَّل في الطابور مع محتواه، فتُرسل الأجهزة الجديدة/المزامنة لاحقاً ما فاتها بالترتيب
function outbox(db, entity, rowId, op, payload, at) {
  db.prepare('INSERT INTO outbox(id,device_id,seq,entity,row_id,op,payload,at,synced_at) VALUES(?,?,?,?,?,?,?,?,NULL)')
    .run(uid(), deviceId(db), nextSeq(db), entity, rowId, op || 'insert', JSON.stringify(payload || {}), at || now());
}
function audit(db, by, action, entity, id, detail) {
  db.prepare('INSERT INTO audit_log(at,by,action,entity,entity_id,detail) VALUES(?,?,?,?,?,?)')
    .run(now(), by || null, action, entity, id || null, detail ? JSON.stringify(detail) : null);
}

// ---------- النسخ والاستعادة (تُضم في ملف النسخة الاحتياطية للشركة) ----------
function snapshot(cid) {
  const { db } = get(cid);
  const tables = {};
  for (const t of listTables(db)) tables[t] = db.prepare('SELECT * FROM "' + t + '"').all();
  return { v: schemaVersion(db), at: now(), tables };
}
// مضغوطاً بـ base64 كي يبقى ملف النسخة واحداً وصغيراً
function pack(snap) { return zlib.deflateSync(Buffer.from(JSON.stringify(snap), 'utf8')).toString('base64'); }
function unpack(zip) { return JSON.parse(zlib.inflateSync(Buffer.from(String(zip), 'base64')).toString('utf8')); }

function restore(cid, snap) {
  if (!snap || typeof snap !== 'object' || !snap.tables) throw new ErpError('BAD_BACKUP', 'بيانات ERP في النسخة غير صالحة');
  const { db } = get(cid);
  const current = schemaVersion(db);
  if (Number(snap.v) > current) throw new ErpError('NEWER_BACKUP', 'نسخة ERP أحدث من هذا الإصدار — حدّث البرنامج أولاً');
  // معرّف الجهاز خاص بهذا الجهاز: لا يُستبدل بمعرّف جهاز آخر كان وقت أخذ النسخة
  const keepDevice = deviceId(db), keepSchema = metaGet(db, 'schema_version');
  const cols = {};
  for (const t of listTables(db)) cols[t] = tableColumns(db, t);
  db.pragma('foreign_keys = OFF');
  try {
    db.transaction(() => {
      for (const t of Object.keys(cols)) db.prepare('DELETE FROM "' + t + '"').run();
      for (const t of Object.keys(snap.tables)) {
        if (!cols[t] || !Array.isArray(snap.tables[t])) continue; // جدول مجهول في نسخة أحدث أو قديمة: يُتجاهل
        const rows = snap.tables[t];
        for (const r of rows) {
          const c = Object.keys(r).filter(k => cols[t].indexOf(k) >= 0);
          if (!c.length) continue;
          db.prepare('INSERT INTO "' + t + '" (' + c.map(x => '"' + x + '"').join(',') + ') VALUES (' + c.map(() => '?').join(',') + ')').run(c.map(k => r[k]));
        }
      }
      metaSet(db, 'device_id', keepDevice);
      metaSet(db, 'schema_version', keepSchema);
    })();
    // نسخة أقدم من الأقسام (بلا جدول professions): تُستعاد أقسامها من أصنافها وعملائها كما كانت
    try { if (!db.prepare('SELECT COUNT(*) AS c FROM professions').get().c) require('./professions').seed(db); } catch (_) {}
  } finally { db.pragma('foreign_keys = ON'); }
  return { tables: Object.keys(snap.tables).length };
}

module.exports = {
  ErpError, now, uid, get, hasFile, close, closeAll, removeFiles, erpFile,
  companyIdOfKv, schemaVersion, listTables, deviceId,
  nextNumber, nextSeq, outbox, audit, NUMBER_PREFIX,
  snapshot, pack, unpack, restore
};

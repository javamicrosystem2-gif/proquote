// ============================================================
// ProQuote — بيانات ملفات المستندات في سجل مستقل لكل ملف
// كانت ملفات «المستندات» (السجل التجاري، البطاقة الضريبية، المسح الضوئي…) كلها
// داخل مفتاح واحد pq5_dc يُحمَّل كله في ذاكرة الصفحة (localStorage) وسقفها نحو
// 10MB — فكانت تمتلئ بعد صفحات قليلة من المسح ويتعذر الحفظ. الآن:
//   • قائمة الملفات تبقى في pq5_dc (أسماء وأنواع وأحجام فقط، بلا بيانات)
//   • بيانات كل ملف في سجل مستقل بقاعدة الشركة pq5_f:<المعرّف> — لا يُحمَّل في
//     ذاكرة الصفحة أبداً (bootstore يستثنيها)، ويُجلب عند العرض أو الطباعة فقط
//   • معه مصغّر pq5_ft:<المعرّف> لبطاقة العرض
// فتدخل الملفات بذلك في النسخة الاحتياطية والاستعادة وحذف الشركة والمزامنة
// (مفاتيح pq5_ عادية) بلا أي خطوة إضافية.
// ============================================================
'use strict';

const { ipcMain, nativeImage } = require('electron');
const fs = require('fs');
const db = require('./db');
const companies = require('./companies');

const F = 'pq5_f:';   // بيانات الملف (data URL)
const T = 'pq5_ft:';  // المصغّر المعروض في بطاقة الملف

function isBlobKey(k) { return typeof k === 'string' && (k.indexOf(F) === 0 || k.indexOf(T) === 0); }

function b64Of(dataUrl) { const s = String(dataUrl || ''); const i = s.indexOf('base64,'); return i < 0 ? '' : s.slice(i + 7); }

function approxSize(dataUrl) { const s = String(dataUrl || ''); const i = s.indexOf(','); return Math.max(0, Math.round((i < 0 ? s.length : s.length - i - 1) * 0.75)); }

// صور PNG الكبيرة (مسح 300dpi يبلغ 10–25MB للصفحة) → JPEG أصغر بعشرات المرات
function shrinkPng(dataUrl) {
  try {
    const b64 = b64Of(dataUrl);
    if (b64.length < 1.5 * 1024 * 1024) return null;
    const img = nativeImage.createFromBuffer(Buffer.from(b64, 'base64'));
    if (img.isEmpty()) return null;
    const jpg = img.toJPEG(85);
    if (!jpg.length || jpg.length >= b64.length * 0.8) return null;
    return 'data:image/jpeg;base64,' + jpg.toString('base64');
  } catch (_) { return null; }
}

// مصغّر للعرض في البطاقات — بلا تحميل الملف كاملاً إلى الواجهة
function makeThumb(dataUrl) {
  try {
    const b64 = b64Of(dataUrl);
    if (!b64) return '';
    const img = nativeImage.createFromBuffer(Buffer.from(b64, 'base64'));
    if (img.isEmpty()) return '';
    const sz = img.getSize(), mx = Math.max(sz.width || 1, sz.height || 1);
    const sm = mx > 260 ? img.resize({ width: Math.max(1, Math.round(sz.width * 260 / mx)), height: Math.max(1, Math.round(sz.height * 260 / mx)) }) : img;
    return 'data:image/jpeg;base64,' + sm.toJPEG(72);
  } catch (_) { return ''; }
}

// حفظ بيانات ملف: يُعيد الحجم والنوع بعد الضغط (إن تغيّرا)
function put(id, dataUrl, type) {
  if (!id || typeof dataUrl !== 'string' || !dataUrl) return { ok: false, error: 'bad-request' };
  if (companies.isSwitching()) return { ok: false, error: 'switching' };
  let d = dataUrl, t = type || '', conv = false;
  if (/^image\/png/i.test(t) || /^data:image\/png/i.test(d)) {
    const j = shrinkPng(d);
    if (j) { d = j; t = 'image/jpeg'; conv = true; }
  }
  db.setItem(F + id, d);
  const th = /^data:image\//i.test(d) ? makeThumb(d) : '';
  if (th) db.setItem(T + id, th); else db.removeKeys([T + id]);
  // data يُعاد فقط إذا تغيّرت (ضغط PNG) ليعرف المرسِل النسخة المحفوظة فعلاً — بلا نقل الملف مرتين
  const r = { ok: true, size: approxSize(d), type: t };
  if (conv) r.data = d;
  return r;
}

function get(id) { if (!id) return null; try { return db.getItem(F + id); } catch (_) { return null; } }

function thumb(id) {
  if (!id) return '';
  let t = db.getItem(T + id);
  if (t) return t;
  const d = db.getItem(F + id);
  if (!d) return '';
  t = /^data:image\//i.test(d) ? makeThumb(d) : '';
  if (t) db.setItem(T + id, t);
  return t;
}

function remove(ids) {
  const ks = [];
  (Array.isArray(ids) ? ids : []).forEach(id => { if (id) ks.push(F + id, T + id); });
  if (ks.length) db.removeKeys(ks);
  return ks.length / 2;
}

function removeAll() { const ks = db.keys().filter(isBlobKey); if (ks.length) db.removeKeys(ks); return ks.length; }

function keys() { return db.keys().filter(k => k.indexOf(F) === 0).map(k => k.slice(F.length)); }

// بصمة قصيرة لقيمة كبيرة (الطول + عيّنات): لمقارنة نسخة السحابة بالمحفوظة بلا نقل الملف
function sig(s) {
  s = String(s || '');
  const st = Math.max(1, Math.floor(s.length / 4096));
  let h = 5381;
  for (let i = 0; i < s.length; i += st) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return s.length + ':' + h.toString(36);
}
function same(id, signature) { const v = get(id); return !!v && sig(v) === String(signature || ''); }

// الترحيل: الملفات القديمة التي بياناتها داخل pq5_dc تُنقل إلى سجلاتها — قبل كل
// تحميل كامل للواجهة (أول إقلاع، تبديل شركة، استعادة نسخة). يُعاد بلا أثر إن لم
// يبقَ ملف يحمل بياناته داخله.
function migrate() {
  const raw = db.getItem('pq5_dc');
  if (!raw || raw.indexOf('"data":') < 0) return 0;
  let docs;
  try { docs = JSON.parse(raw); } catch (_) { return 0; }
  if (!Array.isArray(docs)) return 0;
  let n = 0, changed = false;
  // نسخة أمان من القائمة كما كانت (بياناتها داخلها) بجانب ملف القاعدة قبل أول تغيير
  let kept = null;
  const take = (fl) => {
    if (!fl || typeof fl !== 'object') return;
    if (typeof fl.data !== 'string' || !fl.data) return;
    if (!fl.id) fl.id = 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    if (!kept) {
      kept = db.getDataPath() + '.pre-docblobs-' + Date.now();
      try { fs.writeFileSync(kept, raw, 'utf8'); } catch (_) { kept = null; }
    }
    const r = put(fl.id, fl.data, fl.type);
    if (!r.ok) return;
    if (r.type && r.type !== fl.type && /^image\/png$/i.test(fl.type || '')) {
      fl.type = r.type;
      fl.name = String(fl.name || '').replace(/\.png$/i, '.jpg');
    }
    if (r.size) fl.size = r.size;
    fl.blob = fl.id;
    delete fl.data;
    n++; changed = true;
  };
  docs.forEach(d => {
    if (!d || typeof d !== 'object') return;
    const files = Array.isArray(d.files) ? d.files : [];
    files.forEach(take);
    if (!d.folder) take(d); // ملف بالجذر (أو عنصر يتيم يحمل ملفات وبياته معاً)
  });
  if (changed) db.setItem('pq5_dc', JSON.stringify(docs));
  return n;
}

let _reg = false;
function registerIpc() {
  if (_reg) return;
  _reg = true;
  const h = (ch, fn) => { try { ipcMain.handle(ch, fn); } catch (_) {} };
  h('docblobs:put', (_e, id, data, type) => { try { return put(id, data, type); } catch (err) { return { ok: false, error: err.message }; } });
  h('docblobs:get', (_e, id) => get(id));
  h('docblobs:thumb', (_e, id) => { try { return thumb(id); } catch (_) { return ''; } });
  h('docblobs:remove', (_e, ids) => { try { return companies.isSwitching() ? 0 : remove(ids); } catch (_) { return 0; } });
  h('docblobs:removeAll', () => { try { return companies.isSwitching() ? 0 : removeAll(); } catch (_) { return 0; } });
  h('docblobs:keys', () => { try { return keys(); } catch (_) { return []; } });
  h('docblobs:same', (_e, id, signature) => { try { return same(id, signature); } catch (_) { return false; } });
}

module.exports = { F, T, isBlobKey, put, get, thumb, remove, removeAll, keys, migrate, sig, same, registerIpc };

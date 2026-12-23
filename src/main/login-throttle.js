'use strict';
// ============================================================
// ProQuote — حد محاولات تسجيل الدخول إلى البرنامج (يحمي رموز الدخول من التخمين)
// لكل اسم مستخدم: خمس محاولات فاشلة خلال عشر دقائق توقف دخوله خمس دقائق، ثم يبدأ العد من جديد.
// الحالة في الخلفية وعلى الجهاز وحده (ملف صغير في مجلد البيانات): لا تدخل قاعدة الشركة ولا نسخها
// الاحتياطية ولا المزامنة، وتبقى بعد إعادة التشغيل وتبديل الشركة (ذاكرة الصفحة تُفرَّغ عند كل إقلاع).
// يصلها اسم المستخدم وحده: الرمز لا يمر بها ولا يُكتب في ملفها أبداً.
// ============================================================
const { app } = require('electron');
const fs = require('fs');
const path = require('path');

const MAX_FAILS = 5, WINDOW_MS = 10 * 60 * 1000, LOCK_MS = 5 * 60 * 1000;
const MAX_NAMES = 500; // سقف الأسماء المحفوظة (رشّقات أسماء عشوائية لا تكبر الملف)
const FILE = 'login-throttle.json';

let map = null; // اسم المستخدم ← { f: [أوقات المحاولات الفاشلة داخل النافذة], l: وقت انتهاء الإيقاف }

function file() { try { return path.join(app.getPath('userData'), FILE); } catch (_) { return null; } }
function name(s) { return String(s == null ? '' : s).trim().toLowerCase().slice(0, 64); }
const now = () => Date.now();

function load() {
  if (map) return map;
  map = new Map();
  try {
    const f = file();
    if (f && fs.existsSync(f)) {
      const o = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (o && typeof o === 'object') {
        for (const k of Object.keys(o)) {
          const v = o[k];
          if (v && typeof v === 'object' && Array.isArray(v.f)) map.set(k, { f: v.f.filter(x => typeof x === 'number' && x > 0), l: Number(v.l) > 0 ? Number(v.l) : 0 });
        }
      }
    }
  } catch (_) { /* ملف تالف أو مقروء: يُبدأ من جديد */ }
  return map;
}

// يزيل ما انقضى (محاولات خارج النافذة وإيقاف انتهى) — ويُبقي الملف صغيراً
function prune(m) {
  const t = now();
  for (const [k, v] of m) {
    v.f = v.f.filter(x => t - x < WINDOW_MS);
    if (v.l && (v.l <= t || v.l - t > LOCK_MS + 60000)) v.l = 0; // ساعة الجهاز رجعت: إيقاف بعيد المنال لا يُحتسب
    if (!v.f.length && !v.l) m.delete(k);
  }
  while (m.size > MAX_NAMES) { // الأقدم أولاً
    let old = null, oldT = Infinity;
    for (const [k, v] of m) { const last = Math.max(v.l || 0, v.f.length ? v.f[v.f.length - 1] : 0); if (last < oldT) { oldT = last; old = k; } }
    if (!old) break;
    m.delete(old);
  }
}

function save(m) {
  const f = file();
  if (!f) return;
  try {
    const o = {};
    for (const [k, v] of m) o[k] = { f: v.f, l: v.l };
    const tmp = f + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(o), 'utf8');
    try { fs.renameSync(tmp, f); } catch (_) { try { fs.unlinkSync(tmp); } catch (__) {} }
  } catch (_) { /* تعذر الحفظ: يبقى الحد عاملاً في هذه الجلسة */ }
}

// حالة اسم مستخدم: locked و retryIn (ثوانٍ) عند الإيقاف، وإلا left = المحاولات المتبقية
function state(v) {
  const t = now();
  if (v && v.l > t) return { locked: true, retryIn: Math.ceil((v.l - t) / 1000) };
  return { locked: false, left: MAX_FAILS - (v ? v.f.length : 0) };
}

module.exports = {
  MAX_FAILS, WINDOW_MS, LOCK_MS, FILE,

  // الأوامر من شاشة الدخول: check قبل المحاولة · fail بعدها الفاشلة · ok عند نجاحها
  call(action, raw) {
    try {
      const m = load(), k = name(raw);
      if (!k) return { locked: false, left: MAX_FAILS };
      prune(m);
      const v = m.get(k);
      if (action === 'ok') { if (v) { m.delete(k); save(m); } return state(null); }
      if (action === 'fail') {
        const nv = v || { f: [], l: 0 };
        nv.f.push(now());
        if (nv.f.length >= MAX_FAILS) { nv.l = now() + LOCK_MS; nv.f = []; } // بعد انتهاء الإيقاف يبدأ العد من جديد
        m.set(k, nv); prune(m); save(m);
        return state(nv);
      }
      return state(v); // check
    } catch (_) { return { locked: false, left: MAX_FAILS }; } // خطأ في الحد نفسه لا يمنع الدخول
  },

  // للفحص: تفريغ ما في الذاكرة ليُقرأ من الملف مجدداً
  reset() { map = null; }
};

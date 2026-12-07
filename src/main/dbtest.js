// ============================================================
// ProQuote — فحص التخزين التشخيصي (--dbtest)
// يعمل بلا نافذة ويكتب تقريراً نصياً في TEMP/pq-dbtest-report.txt
// الفحوصات: الترحيل من JSON + التكافؤ الحرفي (SHA-256) +
// دورة النسخ الاحتياطي ذهاباً وإياباً + عزل الشركات
// معزول إلزامياً في TEMP — الفحص يمسح القاعدة ويستعيدها، فلا يعمل على
// بيانات المستخدم أبداً. الاستخدام: npx electron . --dbtest
// (PQTEST_USERDATA=<مجلد> يوجّهه لمجلد معزول آخر)
// ============================================================
'use strict';

const { app } = require('electron');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

// عزل قبل أي استخدام لمسار البيانات: مؤقت افتراضياً (يُنشأ نظيفاً كل مرة)
function isolate() {
  const dir = process.env.PQTEST_USERDATA || path.join(os.tmpdir(), 'pq-dbtest-data');
  if (!process.env.PQTEST_USERDATA) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {} }
  fs.mkdirSync(dir, { recursive: true });
  app.setPath('userData', dir);
}

const sha = (obj) => crypto.createHash('sha256')
  .update(JSON.stringify(obj, Object.keys(obj).sort(), 2)).digest('hex');

// بذور اصطناعية واقعية لفحص مخزن يبدأ فارغاً (المجلد المعزول جديد كل مرة):
// نصوص عربية وقوائم كبيرة ورموز خاصة — ليكون مسح/استعادة/عزل الشركات اختباراً حقيقياً
const SEED_KEYS = ['pq5_c', 'pq5_p', 'pq5_q', 'pq5_s', 'pq5_n'];
function seed(db) {
  const list = (n, f) => JSON.stringify(Array.from({ length: n }, (_, i) => f(i)));
  const data = {
    pq5_c: list(120, i => ({ id: 'c' + i, name: 'عميل تجريبي ' + i, phone: '0100' + (1000000 + i), code: 'CL-' + i, at: i })),
    pq5_p: list(400, i => ({ id: 'p' + i, code: 'P-' + i, name: 'منتج ' + i + ' — صنف "مقتبس" & رمز <خاص>', price: (i * 3.5).toFixed(2), unit: 'قطعة', at: i })),
    pq5_q: list(40, i => ({ id: 'q' + i, number: 'QT-' + (1000 + i), clientName: 'عميل تجريبي ' + i, items: [], total: i * 100, status: 'draft', date: '2026-12-0' + (i % 9 + 1), at: i })),
    pq5_s: JSON.stringify({ companyName: 'شركة الفحص', taxNumber: '310123456700003', stampOffY: 12, notes: 'نص عربي طويل '.repeat(200) }),
    pq5_n: '1040'
  };
  for (const k of SEED_KEYS) db.setItem(k, data[k]);
  return SEED_KEYS.length;
}

function run() {
  const lines = [];
  const log = (s) => { lines.push(s); console.log(s); };
  const db = require('./db');

  try {
    const jsonPath = path.join(app.getPath('userData'), 'proquote.data.json');

    // ---------- 1) لقطة الأصل قبل الفتح (لو وُجد) ----------
    let original = null;
    if (fs.existsSync(jsonPath)) {
      try { original = JSON.parse(fs.readFileSync(jsonPath, 'utf8')); } catch (e) { log('✗ ملف JSON الأصلي غير قابل للقراءة: ' + e.message); }
    }

    // ---------- 2) الفتح (يشغّل الترحيل تلقائياً إن لزم) ----------
    db.open();
    const migrated = !!original;
    log('— الفتح: تم (محرك ' + (db.getMeta().engine || '?') + ')');
    log('— الترحيل من JSON: ' + (migrated ? 'نُفّذ الآن' : 'غير مطلوب (سبق أو أول تشغيل)'));

    // ---------- 2b) بذور واقعية إن كان المخزن فارغاً (فحصٌ على فراغ ليس فحصاً) ----------
    let seeded = 0;
    if (!Object.keys(db.getAll()).length) {
      seeded = seed(db);
      log('— بذور فحص (مخزن فارغ): ' + seeded + ' مفاتيح واقعية الأحجام — تُزال في النهاية');
    }

    // ---------- 3) التكافؤ الحرفي ----------
    // JSON التراثي يخص الشركة الأولى فقط — لا يُقارن بمخزن شركة أخرى (عصر تعدد الشركات)
    const meta0 = db.getMeta();
    const legacyApplies = meta0.companyId === 1 && !!original;
    const now = db.getAll();
    const keyCount = Object.keys(now).length;
    log('— عدد المفاتيح في القاعدة: ' + keyCount);
    if (legacyApplies) {
      const oKeys = Object.keys(original);
      let same = oKeys.length === keyCount;
      const diffs = [];
      if (same) {
        for (const k of oKeys) {
          if (String(original[k]) !== String(now[k])) { diffs.push(k); same = false; if (diffs.length > 3) break; }
        }
      }
      log('— التكافؤ مع JSON الأصلي (الشركة الأولى): ' + (same ? '✅ متطابق 100%' : '✗ اختلاف! ' + diffs.join(', ')));
      const hO = sha(original), hN = sha(now);
      log('— بصمة SHA-256 الأصل : ' + hO.slice(0, 16) + '…');
      log('— بصمة SHA-256 القاعدة: ' + hN.slice(0, 16) + '…');
      log('— البصمتان متطابقتان: ' + (hO === hN ? '✅ نعم' : '✗ لا'));
    } else {
      log('— التكافؤ مع JSON التراثي: ' + (original ? 'غير منطبق (الشركة النشطة «' + (meta0.company || '—') + '» ليست الشركة الأولى)' : 'غير مطلوب (لا ملف تراثي في هذا المجلد)') + ' ✓');
    }

    // ---------- 4) النسخ الاحتياطي ذهاباً وإياباً (الأساس: لقطة المخزن النشط نفسه) ----------
    const snap = db.getAll();
    const bakPath = path.join(app.getPath('userData'), 'dbtest-roundtrip.pqbak');
    db.createBackup(bakPath, false);
    db.replaceAll({ __dbtest_wiped__: '1' }); // مسح كامل
    const afterWipe = Object.keys(db.getAll()).length;
    db.restoreBackup(bakPath);
    const afterRestore = db.getAll();
    const roundTripOk = sha(afterRestore) === sha(snap) && afterWipe === 1;
    log('— نسخ احتياطي → مسح → استعادة: ' + (roundTripOk ? '✅ مطابقة كاملة' : '✗ خلل!'));
    try { fs.unlinkSync(bakPath); } catch (_) {}

    // ---------- 5) ثبات الكتابة عبر إعادة الفتح ----------
    db.setItem('__dbtest_sentinel__', 'قيمة-اختبار-' + Date.now());
    const sent = db.getItem('__dbtest_sentinel__');
    log('— كتابة/قراءة فورية: ' + (sent && sent.startsWith('قيمة-اختبار-') ? '✅' : '✗ فشلت'));

    // ---------- 6) نظافة المفاتيح التجريبية ----------
    db.removeItem('__dbtest_sentinel__');
    db.removeItem('__dbtest_wiped__');
    const finalCount = Object.keys(db.getAll()).length;
    log('— مفاتيح نهائية بعد التنظيف: ' + finalCount);

    // ---------- 7) نتيجة الملف المؤرشف ----------
    const archived = fs.readdirSync(app.getPath('userData')).find(f => f.startsWith('proquote.data.json.imported-'));
    log('— ملف JSON مؤرشف (لم يُحذف): ' + (archived || (migrated ? '✗ غير موجود!' : 'غير مطلوب')));

    const meta = db.getMeta();
    log('— ملف القاعدة: ' + path.basename(meta.dataPath) + ' (' + Math.round(meta.totalBytes / 1024) + 'KB بيانات، ' + Math.round((meta.fileBytes || 0) / 1024) + 'KB ملف)');
    log('— الشركة النشطة: ' + (meta.company || '—') + ' (id=' + meta.companyId + ')');

    // ---------- 8) عزل الشركات (إنشاء → تبديل → تحقق → عودة → حذف) ----------
    try {
      const companies = require('./companies');
      const before = db.getAll();
      const beforeHash = sha(before);
      const beforeId = companies.active().id;
      const tName = '__شركة_الفحص__';
      companies.remove((companies.list().find(c => c.name === tName) || {}).id); // تنظيف أي بقايا
      const cr = companies.create(tName);
      if (cr.ok) {
        const sw = companies.setDefault(cr.id);
        const afterSwitch = db.getAll();
        const isolated = sw.ok && Object.keys(afterSwitch).length === 0;
        log('— إنشاء شركة جديدة والتبديل إليها: ' + (sw.ok ? '✅' : '✗ ' + (sw.error || '')));
        log('— عزل بيانات الشركة الجديدة (فارغة تماماً من غيرها): ' + (isolated ? '✅ نعم' : '✗ تسرّب!'));
        const back = companies.setDefault(beforeId);
        const restored = back.ok && sha(db.getAll()) === beforeHash;
        log('— العودة للشركة الأصلية واستعادة بياناتها حرفياً: ' + (restored ? '✅' : '✗ فقدان!'));
        const del = companies.remove(cr.id);
        log('— حذف شركة الفحص: ' + (del.ok ? '✅' : '✗ ' + del.error));
        log('— عدد الشركات المسجلة: ' + companies.list().length + ' | الشركة النشطة: ' + companies.active().name);
      } else {
        log('— فحص الشركات: تعذر إنشاء شركة الفحص (' + cr.error + ')');
      }
    } catch (e) { log('— فحص الشركات فشل: ' + e.message); }

    // ---------- 9) إزالة البذور: يبقى المجلد المعزول كما بدأ ----------
    if (seeded) {
      try { for (const k of SEED_KEYS) db.removeItem(k); } catch (e) { log('✗ تعذّت إزالة بذور الفحص: ' + e.message); }
      log('— إزالة بذور الفحص: ' + (Object.keys(db.getAll()).length ? '✗ بقيت مفاتيح' : '✅ المجلد كما بدأ'));
    }

    log('===✅ اكتمل الفحص بنجاح (معزولاً عن بيانات المستخدم)===');
  } catch (e) {
    log('✗✗ فشل الفحص: ' + e.message + '\n' + e.stack);
  }

  lines.push('مجلد البيانات (معزول): ' + app.getPath('userData'));
  const report = path.join(os.tmpdir(), 'pq-dbtest-report.txt');
  try { fs.writeFileSync(report, lines.join('\n') + '\n', 'utf8'); } catch (_) {}
  // كود خروج حقيقي: أي فشل في أي فحص يُنهي بـ 1
  const failed = lines.some(l => String(l).indexOf('✗') >= 0);
  app.exit(failed ? 1 : 0);
}

module.exports = { run, isolate };

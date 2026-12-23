'use strict';
// ============================================================
// نقاط ارتباط عامة — تسجّل فيها الوحدات الاختيارية (نظام ERP اليوم وغيره غداً)
// مشاركتها في أحداث دورة حياة البيانات: أخذ نسخة احتياطية، استعادتها، وحذف شركة.
// كل استدعاء محمي: تعطّل وحدة لا يعطّل النسخ الاحتياطي ولا حذف الشركة.
// ============================================================
const backupFns = [];
const restoreFns = [];
const beforeRestoreFns = [];
const removeFns = [];

function onBackup(fn) { if (typeof fn === 'function') backupFns.push(fn); }
function onRestore(fn) { if (typeof fn === 'function') restoreFns.push(fn); }
// قبل استبدال بيانات الوحدات بنسخة أقدم (التراجع التلقائي بعد تعثر الإقلاع): تحفظ كل وحدة بياناتها كما كانت
function onBeforeRestore(fn) { if (typeof fn === 'function') beforeRestoreFns.push(fn); }
function onCompanyRemove(fn) { if (typeof fn === 'function') removeFns.push(fn); }

// يجمع ما تضيفه الوحدات إلى ملف النسخة: { <اسم الوحدة>: <بياناتها> } أو undefined إن لم تضف شيئاً
function collectBackupExtras(ctx) {
  const ext = {};
  let any = false;
  for (const fn of backupFns) {
    try {
      const r = fn(ctx || {});
      if (r && r.name) { ext[r.name] = r.data; any = true; }
    } catch (e) { console.error('[extensions] تعذر جمع بيانات إضافة في النسخة الاحتياطية:', e && e.message); }
  }
  return any ? ext : undefined;
}

// يمرر على الوحدات ما وجد في حقل ext بالنسخة المستعادة — كل وحدة تأخذ ما يخصها
function applyBackupExtras(ext, ctx) {
  if (!ext || typeof ext !== 'object') return;
  for (const fn of restoreFns) {
    try { fn(ext, ctx || {}); } catch (e) { console.error('[extensions] تعذرت استعادة بيانات إضافة:', e && e.message); }
  }
}

// يُستدعى قبل التراجع إلى نسخة أقدم — تعطّل وحدة لا يوقف التراجع
function notifyBeforeRestore(ctx) {
  for (const fn of beforeRestoreFns) { try { fn(ctx || {}); } catch (e) { console.error('[extensions] تعذر حفظ بيانات إضافة قبل التراجع:', e && e.message); } }
}

function notifyCompanyRemoved(companyId) {
  for (const fn of removeFns) { try { fn(companyId); } catch (e) { console.error('[extensions] تعذر تنظيف إضافة عند حذف شركة:', e && e.message); } }
}

function reset() { backupFns.length = 0; restoreFns.length = 0; beforeRestoreFns.length = 0; removeFns.length = 0; }

module.exports = { onBackup, onRestore, onBeforeRestore, onCompanyRemove, collectBackupExtras, applyBackupExtras, notifyBeforeRestore, notifyCompanyRemoved, reset };

'use strict';
// أدوات مشتركة بين خدمات نظام ERP
const { ErpError, now, uid, outbox, nextSeq } = require('../db');

const num = (v, d) => { const n = Number(v); return Number.isFinite(n) ? n : (d || 0); };
const str = (v, max) => String(v == null ? '' : v).trim().slice(0, max || 300);
const parse = (v, d) => { if (v == null) return d; try { return JSON.parse(v); } catch (_) { return d; } };
const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const bool = (v) => v === true || v === 1 || v === '1' || v === 'true';
const pad2 = (n) => String(n).padStart(2, '0');

// رصيد صنف في فرع: الكل، أو تشغيلة بعينها، أو غير المُعرف بتشغيلة (null)
function qtyOf(db, branchId, productId, batchId) {
  if (batchId === undefined) return db.prepare('SELECT COALESCE(SUM(qty),0) AS q FROM stock_moves WHERE branch_id = ? AND product_id = ?').get(branchId, productId).q;
  if (batchId === null) return db.prepare('SELECT COALESCE(SUM(qty),0) AS q FROM stock_moves WHERE branch_id = ? AND product_id = ? AND batch_id IS NULL').get(branchId, productId).q;
  return db.prepare('SELECT COALESCE(SUM(qty),0) AS q FROM stock_moves WHERE branch_id = ? AND product_id = ? AND batch_id = ?').get(branchId, productId, batchId).q;
}
function totalQtyOf(db, productId) {
  return db.prepare('SELECT COALESCE(SUM(qty),0) AS q FROM stock_moves WHERE product_id = ?').get(productId).q;
}

function branchMust(db, id) {
  const b = id ? db.prepare('SELECT * FROM branches WHERE id = ? AND deleted_at IS NULL').get(String(id)) : null;
  if (!b) throw new ErpError('NO_BRANCH', 'الفرع غير موجود');
  return b;
}
function productMust(db, id) {
  const p = id ? db.prepare('SELECT * FROM products WHERE id = ? AND deleted_at IS NULL').get(String(id)) : null;
  if (!p) throw new ErpError('NO_PRODUCT', 'الصنف غير موجود');
  return p;
}

// تسجيل حركة مخزون (إلحاقية) — الرصيد دائماً مجموع الحركات
function postMove(db, m) {
  const id = uid();
  db.prepare('INSERT INTO stock_moves(id,seq,device_id,branch_id,product_id,batch_id,qty,cost,reason,ref_type,ref_id,note,at,by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(id, nextSeq(db), require('../db').deviceId(db), m.branch_id, m.product_id, m.batch_id || null, m.qty, num(m.cost), m.reason, m.ref_type || null, m.ref_id || null, m.note || null, m.at || now(), m.by || null);
  outbox(db, 'stock_moves', id, 'insert', { id, branch_id: m.branch_id, product_id: m.product_id, qty: m.qty, reason: m.reason, ref_type: m.ref_type, ref_id: m.ref_id });
  return id;
}

function findOrCreateBatch(db, productId, batchNo, expiry, by) {
  const no = str(batchNo, 80), ex = /^\d{4}-\d{2}-\d{2}$/.test(String(expiry || '')) ? String(expiry) : null;
  if (no) { const b = db.prepare('SELECT * FROM batches WHERE product_id = ? AND batch_no = ?').get(productId, no); if (b) return b.id; }
  const id = uid();
  db.prepare('INSERT INTO batches(id,product_id,batch_no,expiry_date,at,by) VALUES(?,?,?,?,?,?)').run(id, productId, no || null, ex, now(), by || null);
  outbox(db, 'batches', id, 'insert', { id, product_id: productId, batch_no: no || null, expiry_date: ex });
  return id;
}

// تشغيلات الصنف في فرع بكمياتها — الأقرب صلاحية أولاً
function batchesWithQty(db, branchId, productId) {
  return db.prepare(`SELECT b.id, b.batch_no, b.expiry_date,
      COALESCE((SELECT SUM(qty) FROM stock_moves m WHERE m.branch_id = ? AND m.product_id = b.product_id AND m.batch_id = b.id),0) AS qty
    FROM batches b WHERE b.product_id = ?
    ORDER BY CASE WHEN b.expiry_date IS NULL THEN 1 ELSE 0 END, b.expiry_date ASC, b.at ASC`).all(branchId, productId)
    .filter(r => r.qty > 1e-9);
}
// توزيع كمية على تشغيلات الصنف في فرع — الأقرب صلاحية أولاً، والباقي من غير المُشنَّن
function allocateFefo(db, branchId, product, need, batchId) {
  if (!product.use_batches) return [{ batch_id: null, qty: need }];
  if (batchId) return [{ batch_id: String(batchId), qty: need }];
  const out = []; let left = need;
  for (const b of batchesWithQty(db, branchId, product.id)) {
    if (left <= 1e-9) break;
    const take = Math.min(left, b.qty);
    out.push({ batch_id: b.id, qty: take });
    left -= take;
  }
  if (left > 1e-9) out.push({ batch_id: null, qty: left });
  return out;
}
// الكمية المتاحة فعلاً في الفرع بعد التوزيع (وليس الرصيد الكلي) — والنقص إن وُجد
function checkAllocation(db, branchId, product, alloc) {
  for (const al of alloc) {
    const have = qtyOf(db, branchId, product.id, al.batch_id);
    if (have + 1e-9 < al.qty) return { batch_id: al.batch_id, need: round2(al.qty), have: round2(have) };
  }
  return null;
}

function localDateStr(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
function parseDay(s) { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || '')); if (!m) return null; return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime(); }
// نطاق أيام بالملّي (من 'YYYY-MM-DD' أو تاريخ، شاملاً الطرفين) بتوقيت الجهاز
function dayRange(from, to) {
  const today = new Date();
  const a = from ? (parseDay(from) != null ? parseDay(from) : new Date(from).getTime()) : new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  let b = to ? (parseDay(to) != null ? parseDay(to) : new Date(to).getTime()) : a;
  b = new Date(b).setHours(23, 59, 59, 999);
  return { a, b, aDay: localDateStr(new Date(a)), bDay: localDateStr(new Date(b)) };
}
function page(a, defLimit, maxLimit) {
  const limit = Math.max(1, Math.min(maxLimit || 500, parseInt(a && a.limit, 10) || defLimit || 50));
  const p = Math.max(1, parseInt(a && a.page, 10) || 1);
  return { limit, offset: (p - 1) * limit };
}
function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
function like(q) { return '%' + str(q, 100).replace(/[%_]/g, '\\$&') + '%'; }
// حفظ نص في ملف عبر نافذة الحفظ (لتصدير CSV) — يعيد null إن أُلغيت
function saveCsv(ctx, filename, text) {
  const { dialog } = require('electron');
  const opts = { title: 'حفظ الملف', defaultPath: String(filename || 'export.csv').replace(/[\\/:*?"<>|]/g, '_'), filters: [{ name: 'CSV', extensions: ['csv'] }] };
  let file = null;
  try { file = ctx && ctx.win ? dialog.showSaveDialogSync(ctx.win, opts) : dialog.showSaveDialogSync(opts); } catch (_) { file = null; }
  if (!file) return { saved: false };
  require('fs').writeFileSync(file, text, 'utf8');
  return { saved: true, path: file };
}

// مصغّر JPEG (أطول ضلع max) لصورة محفوظة كعنوان بيانات — لعرض صورة الصنف في القائمة دون إرسال
// الصورة الكاملة مع كل صف. الشفاف يُرسم فوق الأبيض (JPEG لا يحمله، وكان يصير أسود): bitmap
// الصورة المفكوكة من Chromium مضروب الألفا مسبقاً فيُضاف إليه ما ينقصه من الأبيض. يعيد null إن لم تُفك
function imageThumb(dataUrl, max) {
  try {
    const s = String(dataUrl || ''), i = s.indexOf('base64,');
    if (i < 0) return null;
    const { nativeImage } = require('electron');
    let img = nativeImage.createFromBuffer(Buffer.from(s.slice(i + 7), 'base64'));
    if (img.isEmpty()) return null;
    const sz = img.getSize(), bm = img.toBitmap(); // BGRA
    let any = false;
    for (let k = 3; k < bm.length; k += 4) if (bm[k] < 255) { any = true; break; }
    if (any) {
      for (let k = 0; k < bm.length; k += 4) {
        const w = 255 - bm[k + 3];
        bm[k] = Math.min(255, bm[k] + w); bm[k + 1] = Math.min(255, bm[k + 1] + w); bm[k + 2] = Math.min(255, bm[k + 2] + w); bm[k + 3] = 255;
      }
      img = nativeImage.createFromBitmap(bm, { width: sz.width, height: sz.height });
    }
    const mx = Math.max(sz.width || 1, sz.height || 1);
    const sm = mx > max ? img.resize({ width: Math.max(1, Math.round(sz.width * max / mx)), height: Math.max(1, Math.round(sz.height * max / mx)) }) : img;
    const jpg = sm.toJPEG(76);
    return jpg.length ? 'data:image/jpeg;base64,' + jpg.toString('base64') : null;
  } catch (_) { return null; }
}

module.exports = { num, str, parse, round2, bool, pad2, qtyOf, totalQtyOf, branchMust, productMust, postMove, findOrCreateBatch, batchesWithQty, allocateFefo, checkAllocation, localDateStr, parseDay, dayRange, page, esc, like, saveCsv, imageThumb, ErpError, now, uid, outbox, nextNumber: require('../db').nextNumber };

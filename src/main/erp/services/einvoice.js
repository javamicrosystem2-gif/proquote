'use strict';
// ============================================================
// الفاتورة الضريبية الإلكترونية لكل بيع في نظام ERP — بجهة لكل شركة:
// بدون · مصر (مصلحة الضرائب) · السعودية (هيئة الزكاة والضريبة والجمارك).
// لكل بيع (ومرجعه) رقم معرِّف UUID وسلسلة متصلة (ICV) وطابع زمني ورمز QR
// بالحقول الخمسة (البائع · الرقم الضريبي · التاريخ · الإجمالي بالضريبة ·
// الضريبة) بصيغة TLV — وهي البنية المشتركة بين الجهتين — فيُطبع على الإيصال.
// مصر: يُبنى المستند بصيغة المنظومة ويُرسل عبر ملف الربط الموجود في البرنامج
// (الفاتورة الإلكترونية)؛ وعند انقطاع الإنترنت يبقى في طابور يُعاد إرساله
// تلقائياً. السعودية: يُصدر الرقم والرمز محلياً، والإرسال المُوقَّع يحتاج شهادات
// البائع من الهيئة ومراجعة مختص — فلا يُوصف شيء بأنه معتمد قبلها.
// ============================================================
const crypto = require('crypto');
const { ErpError, now, uid, nextSeq, deviceId } = require('../db');
const settings = require('./settings');
const { round2, str } = require('./common');

const LABELS = { none: 'بدون', eg: 'مصر — مصلحة الضرائب', sa: 'السعودية — هيئة الزكاة والضريبة والجمارك' };
const STATUS = { issued: 'صادر محلياً', queued: 'في طابور الإرسال', accepted: 'قُبلت من المنظومة', rejected: 'رفضتها المنظومة', failed: 'توقف الإرسال' };
const MAX_TRIES = 20, BATCH = 10;
// رموز وحدة الصنف في منظومة الضرائب المصرية (وما لا يعرف منها يُرسل «قطعة»)
const UNITS = { كجم: 'KG', كيلو: 'KG', جم: 'GM', جرام: 'GM', لتر: 'L', متر: 'M', 'م٢': 'M2', 'م2': 'M2', 'م²': 'M2' };
// رموز نسبة الضريبة في منظومة الضرائب المصرية (قائمة الرموز v1.x) — تُراجع مع مختص قبل الاعتماد الفعلي
const VAT_CODES = { 0: 'V001', 5: 'V002', 10: 'V003', 14: 'V009', 15: 'V004' };

// بيانات البائع من إعدادات البرنامج العامة (قراءة فقط): الاسم والرقم الضريبي والعنوان
function company() {
  let s = {};
  try { s = JSON.parse(require('../../db').getItem('pq5_s') || 'null') || {}; } catch (_) {}
  const address = str(s.address, 200);
  const parts = address.split(/[،,\-–—]/).map(x => x.trim()).filter(Boolean);
  return { name: s.companyName || '', taxNumber: s.taxNumber || '', address, city: parts[0] || '', street: parts.slice(1).join(' — ') || address };
}
const money = (n) => (Math.round(Number(n || 0) * 100) / 100).toFixed(2);
const stampOf = (at) => new Date(at).toISOString().slice(0, 19) + 'Z';

// رمز QR لفاتورة مبسطة بحقوله الخمسة ثم base64 — كما في مواصفات الهيئتين (وسم بايت + طول بايت + القيمة)
function tlvQr(fields) {
  const parts = [];
  for (const [tag, value] of fields) {
    const v = Buffer.from(String(value), 'utf8');
    if (v.length > 255) throw new ErpError('BAD_QR', 'أحد حقول الفاتورة أطول من أن يُرمَّز');
    parts.push(Buffer.from([tag, v.length]), v);
  }
  return Buffer.concat(parts).toString('base64');
}
// فك الرمز (للفحص والعرض)
function decodeQr(b64) {
  const buf = Buffer.from(String(b64), 'base64'), out = [];
  let i = 0;
  while (i + 2 <= buf.length) { const tag = buf[i], len = buf[i + 1]; out.push([tag, buf.slice(i + 2, i + 2 + len).toString('utf8')]); i += 2 + len; }
  return out;
}

function buildDocument(o) {
  const lines = o.items.filter(i => i.product_id && !i.is_combo_child).map((l, k) => {
    const rate = Math.round(Number(l.tax_rate || 0) * 100) / 100;
    const gross = round2(l.qty * l.unit_price), disc = round2(gross * (Number(l.discount) || 0) / 100);
    return {
      lineNumber: k + 1, description: str(l.name, 200), itemCode: l.einvoice_code || '',
      unitType: UNITS[String(l.unit || '').trim()] || 'EA', quantity: Math.round(Number(l.qty) * 1e6) / 1e6,
      unitValue: { currencySold: 'EGP', amountEGP: round2(l.unit_price), amountSold: round2(l.unit_price), currencyExchangeRate: { amount: 1, currency: 'EGP' } },
      salesTotal: gross, netTotal: round2(l.line_total - l.tax), total: round2(l.line_total), discount: { rate: Number(l.discount) || 0, amount: disc },
      taxableItems: [{ taxType: 'T1', subType: VAT_CODES[rate] || 'V001', rate, amount: round2(l.tax), spreadSheet: false }], itemsDiscount: 0
    };
  });
  return {
    uuid: o.uuid, // الرقم المعرِّف للمستند كما يطلبه الوصف (UUID v4)
    issuer: { type: 'B', id: o.vat, name: str(o.seller, 200), address: { country: 'EG', governate: str(o.city, 50) || '—', regionCity: str(o.city, 50) || '—', street: str(o.street, 100) || '—', buildingNumber: '0', postalCode: '', floor: '', room: '', landmark: '', additionalInformation: '' } },
    receiver: { type: 'P', id: '', name: str(o.customer || 'عميل نقدي', 200), address: { country: 'EG', governate: '—', regionCity: '—', street: '—', buildingNumber: '0', postalCode: '', floor: '', room: '', landmark: '', additionalInformation: '' } },
    documentType: o.isReturn ? 'r' : 'i', // فاتورة بيع أو إشعار دائن (مرتجع)
    // نوع المستند بقائمة رموز المنظومة: فاتورة ضريبة مبيعات 0100000، وإشعار دائن 0200000 — يُراجع مع مختص قبل الاعتماد الفعلي
    invoiceType: { invoiceTypeCode: o.isReturn ? '0200000' : '0100000', exportedGoods: false, GCDSC: false },
    dateIssued: o.stamp, taxpayerActivityCode: o.activityCode || '', internalID: o.number,
    invoiceLines: lines,
    totals: { currencySold: 'EGP', amountEGP: round2(o.total), amountSold: round2(o.total), currencyExchangeRate: { amount: 1, currency: 'EGP' },
      netSales: round2(o.subtotal), totalSales: round2(o.subtotal), totalAmount: round2(o.total), extraDiscountAmount: 0, totalItemsDiscountAmount: round2(o.discount), deductions: [] },
    taxDiscountWithholding: [], activityCode: o.activityCode || ''
  };
}

// يصدر الفاتورة الإلكترونية لبيع — داخل معاملة البيع نفسها — أو يعيد null إن كانت الجهة «بدون»
function issue(db, sess, sale) {
  const tax = settings.get(db, 'tax');
  if (!tax || tax.authority === 'none') return null;
  const c = company();
  const vat = tax.vatNumber || c.taxNumber || '';
  const at = Number(sale.at) || now();
  const icv = db.prepare('SELECT COALESCE(MAX(icv), 0) + 1 AS n FROM einvoices').get().n;
  const id = uid(), uuid = crypto.randomUUID(), stamp = stampOf(at);
  const qr = tlvQr([[1, c.name], [2, vat], [3, stamp], [4, money(Math.abs(sale.total))], [5, money(Math.abs(sale.tax))]]); // المرتجع (إشعار دائن) رمزه بمقداره الموجب
  // الرقم المرجعي: مشتق من رمز الفاتورة — مرجع محلي يعتمد نهائياً من الهيئة عند الإرسال المُوقَّع
  const irn = crypto.createHash('sha256').update(qr).digest('hex').slice(0, 32);
  const items = db.prepare('SELECT si.*, p.tax_rate, p.einvoice_code FROM sale_items si LEFT JOIN products p ON p.id = si.product_id WHERE si.sale_id = ? ORDER BY si.rowid').all(sale.id)
    .map(i => Object.assign(i, { is_combo_child: /"combo"\s*:\s*true/.test(i.attrs || '') }));
  const ei = settings.get(db, 'einvoice');
  let doc;
  if (tax.authority === 'eg') {
    const prof = profileFor(db, ei, false);
    doc = buildDocument({ vat, seller: c.name, city: c.city, street: c.street, customer: sale.customer_name || '', isReturn: sale.type === 'return', uuid, icv, stamp,
      number: sale.number, items, total: Math.abs(sale.total), subtotal: Math.abs(sale.subtotal), discount: Math.abs(sale.discount), activityCode: prof ? prof.activityCode || '' : '' });
  } else doc = { invoiceType: 'simplified', uuid, icv: Buffer.from([0, 0, 0, 0, 0, 0, 0, icv]).toString('base64'), invoiceCounterValue: icv, issueDate: stamp, invoiceSerialNumber: sale.number,
    sellerName: c.name, vatRegistrationNumber: vat, customerName: sale.customer_name || '', totalVAT: Math.abs(sale.tax), totalWithVAT: Math.abs(sale.total), qr };
  const status = tax.authority === 'eg' && ei.autoSubmit ? 'queued' : 'issued';
  db.prepare('INSERT INTO einvoices(id,seq,device_id,sale_id,authority,uuid,icv,irn,issued_at,total,vat,qr,status,document,at,by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(id, nextSeq(db), deviceId(db), sale.id, tax.authority, uuid, icv, irn, stamp, round2(Math.abs(sale.total)), round2(Math.abs(sale.tax)), qr, status, JSON.stringify(doc), now(), sess.uid);
  return { id, uuid, icv, qr, status, authority: tax.authority, irn };
}

// ملف الربط المستخدم للإرسال (من «الفاتورة الإلكترونية» في البرنامج): المحدد في الإعدادات أو الافتراضي
function profileFor(db, ei, strict) {
  const host = require('../../einvoice');
  const list = host.listProfiles();
  const want = ei && ei.profile_id ? String(ei.profile_id) : '';
  const p = want ? list.find(x => x.id === want) : null;
  if (p) return p;
  if (want && strict) return null;
  return list.find(x => x.isDefault) || list[0] || null;
}

// إرسال ما في الطابور إلى منظومة الضرائب المصرية — مستنداً مستنداً؛ ما تعذر بقية يُعاد لاحقاً بمهلة تتزايد
let flushing = false;
async function flush(ctx) {
  if (flushing) return { ok: true, busy: true, processed: 0 };
  flushing = true;
  let processed = 0;
  try {
    const erpDb = require('../db');
    if (!erpDb.hasFile(ctx.cid)) return { ok: false, error: 'قاعدة النظام غير مفتوحة' };
    const db = erpDb.get(ctx.cid).db;
    const rows = db.prepare("SELECT * FROM einvoices WHERE status = 'queued' AND tries < ? ORDER BY at LIMIT ?").all(MAX_TRIES, BATCH);
    for (const r of rows) {
      // مهلة بين محاولة وأخرى: ربع دقيقة تتضاعف حتى ساعة
      if (r.last_try_at && now() - r.last_try_at < Math.min(3600000, 15000 * Math.pow(2, Math.max(0, r.tries - 1)))) continue;
      const p = profileFor(db, settings.get(db, 'einvoice'), false);
      if (!p) {
        db.prepare("UPDATE einvoices SET status = 'failed', response = ? WHERE id = ?").run(JSON.stringify({ ok: false, error: 'لا يوجد ملف ربط بالمنظومة — اضبطه من «الفاتورة الإلكترونية» في البرنامج ثم أعد الإرسال' }), r.id);
        continue;
      }
      db.prepare('UPDATE einvoices SET tries = tries + 1, last_try_at = ? WHERE id = ?').run(now(), r.id);
      let res;
      try { res = await require('../../einvoice').submitInvoice(p.id, JSON.parse(r.document)); }
      catch (e) { res = { ok: false, error: 'تعذر الاتصال بالمنظومة — ' + String(e && e.message ? e.message : e).slice(0, 120) }; } // انقطع الاتصال: يبقى في الطابور
      processed++;
      if (res && res.ok && res.status === 'accepted') {
        db.prepare("UPDATE einvoices SET status = 'accepted', response = ? WHERE id = ?").run(JSON.stringify({ submissionId: res.submissionId || null, uuid: res.uuid || null, at: now() }), r.id);
        auditOk(db, r, 'accepted');
      } else if (res && res.ok && res.status === 'rejected') {
        db.prepare("UPDATE einvoices SET status = 'rejected', response = ? WHERE id = ?").run(JSON.stringify({ submissionId: res.submissionId || null, error: res.message || 'رفض' }), r.id);
      } else {
        const tries = db.prepare('SELECT tries FROM einvoices WHERE id = ?').get(r.id).tries;
        db.prepare('UPDATE einvoices SET status = ?, response = ? WHERE id = ?').run(tries >= MAX_TRIES ? 'failed' : 'queued', JSON.stringify({ error: (res && res.error) || 'تعذر الإرسال', at: now() }), r.id);
      }
    }
    return { ok: true, processed, remaining: db.prepare("SELECT COUNT(*) AS c FROM einvoices WHERE status = 'queued'").get().c };
  } catch (e) {
    return { ok: false, error: String(e && e.message ? e.message : e).slice(0, 200) };
  } finally { flushing = false; }
}
function auditOk(db, r, status) { try { require('../db').audit(db, r.by, 'einvoice.' + status, 'einvoices', r.id, { sale_id: r.sale_id }); } catch (_) {} }

// بعد كل بيع: ما في الطابور يُرسل في الخلفية إن كان الإرسال التلقائي مفعلاً — بلا أن ينتظر الكاشير النتيجة
function afterSale(ctx, sale) {
  try {
    const ei = settings.get(ctx.db, 'einvoice');
    if (!ei || !ei.autoSubmit || !ctx.db.prepare("SELECT COUNT(*) AS c FROM einvoices WHERE status = 'queued'").get().c) return;
    flush({ db: ctx.db, cid: ctx.cid }).catch(() => {});
  } catch (_) {}
}

const view = (r) => Object.assign({}, r, { statusLabel: STATUS[r.status] || r.status, authorityLabel: LABELS[r.authority] || r.authority, response: undefined, document: undefined, parsed: safeJson(r.response) });
function safeJson(s) { try { return JSON.parse(s || 'null'); } catch (_) { return null; } }

module.exports = {
  LABELS, STATUS, VAT_CODES, UNITS, tlvQr, decodeQr, issue, flush, afterSale, profileFor,

  'einvoice.list': { need: 'reports.read', fn(ctx, a) {
    const { db } = ctx;
    const w = ['1 = 1'], args = [];
    if (a.status) { w.push('e.status = ?'); args.push(String(a.status)); }
    if (a.q) { w.push('(s.number LIKE ? OR e.uuid LIKE ?)'); const q = '%' + str(a.q, 60) + '%'; args.push(q, q); }
    const { limit, offset } = require('./common').page(a, 50, 2000);
    const where = 'WHERE ' + w.join(' AND ');
    const rows = db.prepare(`SELECT e.id, e.sale_id, e.authority, e.uuid, e.icv, e.irn, e.issued_at, e.total, e.vat, e.status, e.tries, e.last_try_at, e.at, s.number AS sale_number, s.type AS sale_type
      FROM einvoices e LEFT JOIN sales s ON s.id = e.sale_id ${where} ORDER BY e.at DESC LIMIT ? OFFSET ?`).all(...args, limit, offset);
    return { rows: rows.map(view), total: db.prepare('SELECT COUNT(*) AS c FROM einvoices e ' + where).get(...args).c, limit, labels: STATUS, authorities: LABELS,
      counts: { queued: db.prepare("SELECT COUNT(*) AS c FROM einvoices WHERE status = 'queued'").get().c, rejected: db.prepare("SELECT COUNT(*) AS c FROM einvoices WHERE status = 'rejected'").get().c, failed: db.prepare("SELECT COUNT(*) AS c FROM einvoices WHERE status = 'failed'").get().c } };
  } },

  'einvoice.get': { need: 'sales.read|sales.own', fn(ctx, a) {
    const r = a.sale_id ? ctx.db.prepare('SELECT * FROM einvoices WHERE sale_id = ? ORDER BY at DESC LIMIT 1').get(String(a.sale_id))
      : ctx.db.prepare('SELECT * FROM einvoices WHERE id = ?').get(String(a.id || ''));
    return r ? view(r) : null;
  } },

  // إعادة مستند رُفض أو توقف إلى الطابور
  'einvoice.retry': { need: 'reports.read', fn(ctx, a) {
    const { db, sess } = ctx;
    const r = db.prepare('SELECT * FROM einvoices WHERE id = ?').get(String(a.id || ''));
    if (!r) throw new ErpError('NO_EINVOICE', 'المستند غير موجود');
    if (r.status === 'accepted' || r.status === 'queued') return view(r);
    db.prepare("UPDATE einvoices SET status = 'queued', tries = 0, last_try_at = NULL WHERE id = ?").run(r.id);
    require('../db').audit(db, sess.uid, 'einvoice.retry', 'einvoices', r.id, { sale_id: r.sale_id });
    return view(db.prepare('SELECT * FROM einvoices WHERE id = ?').get(r.id));
  } },

  // «أرسل الآن»: كل ما في الطابور
  'einvoice.flush': { need: 'reports.read', async fn(ctx) { return flush(ctx); } },

  // لبطاقة الإعدادات: الجهات وملفات الربط الموجودة في البرنامج (بلا أسرار)
  'einvoice.meta': { need: 'settings.read', fn(ctx) {
    const host = require('../../einvoice');
    const list = host.listProfiles().map(p => ({ id: p.id, label: p.label, authorityId: p.authorityId, authorityName: (host.EI_AUTHORITIES[p.authorityId] || {}).name || p.authorityId, env: p.env, isDefault: !!p.isDefault }));
    const queued = ctx.db.prepare("SELECT COUNT(*) AS c FROM einvoices WHERE status = 'queued'").get().c;
    return { profiles: list, authorities: LABELS, labels: STATUS, queued, note: 'الإرسال المُوقَّع يحتاج شهادات البائع من الهيئة ومراجعة مختص قبل الاعتماد الفعلي' };
  } }
};

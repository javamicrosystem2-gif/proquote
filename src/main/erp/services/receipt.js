'use strict';
// إيصال الكاشير وتقرير الوردية: يُبنيان HTML في الخلفية وتُطبعهما الواجهة عبر مسار
// الطباعة الصامتة القائم في البرنامج (print:html) بطابعة القسم وعرضه المحددين في إعداداته.
const { ErpError } = require('../db');
const registry = require('../registry');
const session = require('../session');
const settings = require('./settings');
const { esc, round2, localDateStr, pad2 } = require('./common');

const METHOD_LABELS = { cash: 'نقدي', card: 'بطاقة', wallet: 'محفظة إلكترونية', instapay: 'InstaPay', credit: 'آجل', other: 'أخرى' };
const QR_SLOT = '<!--PQERP_QR-->';

const money = (n) => (Math.round(Number(n || 0) * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
function dateTime(ms) { if (!ms) return ''; const d = new Date(ms); return localDateStr(d) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()); }

function css(width) {
  return `@page{size:${width}mm auto;margin:0}body{font-family:'Tajawal','Segoe UI',Tahoma,sans-serif;font-size:12px;line-height:1.45;color:#000;margin:0 auto;padding:2mm 3mm;width:${width - 6}mm;direction:rtl;text-align:center}
    h1{font-size:16px;margin:2px 0}.sub{font-size:10.5px;color:#222}img.logo{max-height:52px;max-width:${width - 10}mm;margin:0 auto 2px;display:block}
    table{width:100%;border-collapse:collapse;font-size:11.5px;text-align:right;margin:3px 0}th{border-bottom:1px solid #000;border-top:1px solid #000;padding:2px 0;font-size:10.5px;font-weight:700}
    td{padding:1.5px 0;vertical-align:top}td.n{text-align:left;direction:ltr;white-space:nowrap}
    .tot{border-top:1px solid #000;margin-top:3px;padding-top:3px;font-size:12px}.tot div{display:flex;justify-content:space-between}.big{font-size:15px;font-weight:700}
    hr{border:none;border-top:1px dashed #000;margin:4px 0}.foot{margin-top:6px;font-size:11px}.qr{margin-top:4px}.small{font-size:10px;color:#333}`;
}
const page = (width, body) => `<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><style>${css(width)}</style></head><body>${body}</body></html>`;

// بيانات الشركة من إعدادات البرنامج العامة (قراءة فقط)
function company() {
  let s = {};
  try { s = JSON.parse(require('../../db').getItem('pq5_s') || 'null') || {}; } catch (_) {}
  return { name: s.companyName || '', taxNumber: s.taxNumber || '', phone: s.phone || '', address: s.address || '', logo: typeof s.logo === 'string' ? s.logo : '' };
}

function head(c, width, s) {
  let h = '';
  if (s.receipt.showLogo && c.logo) h += `<img class="logo" src="${esc(c.logo)}" onerror="this.style.display=\x27none\x27">`;
  if (s.receipt.header) h += `<div class="sub">${esc(s.receipt.header).replace(/\n/g, '<br>')}</div>`;
  h += `<h1>${esc(c.name)}</h1>`;
  if (c.address || c.phone) h += `<div class="sub">${esc([c.address, c.phone].filter(Boolean).join(' — '))}</div>`;
  if (c.taxNumber) h += `<div class="sub">الرقم الضريبي: ${esc(c.taxNumber)}</div>`;
  return h;
}
const line = (l, v, big) => `<div${big ? ' class="big"' : ''}><span>${esc(l)}</span><span>${esc(v)}</span></div>`;

function buildReceipt(ctx, sale, o) {
  const { db } = ctx;
  const s = settings.get(db), c = company();
  const width = o.width === 58 || (o.width !== 80 && s.receipt.width === 58) ? 58 : 80;
  const isRet = sale.type === 'return';
  // اسم المستند من قسم الفاتورة (مهنتها) — وفاتورة قديمة سابقة للأقسام فمن نوع فرعها
  const branch = db.prepare('SELECT business_type FROM branches WHERE id = ?').get(sale.branch_id);
  const prof = registry.get(sale.business_type) || registry.get(branch && branch.business_type);
  const label = isRet ? 'مرتجع بيع' : (prof && prof.doc.sale) || 'فاتورة بيع';
  const customerLabel = (prof && prof.doc.customer) || 'العميل';
  const sign = isRet ? -1 : 1;
  const rows = sale.items.filter(i => !(i.attrs && i.attrs.combo)).map(i => { // أسطر مكونات الوجبة التابعة لا تُطبع (سعرها داخل الوجبة)
    // سطر المنيو: الحجم والإضافات ومكونات الوجبة وملاحظته تحت اسم الصنف
    const ad = (Array.isArray(i.addons) ? i.addons : []).map(x => x && x.name).filter(Boolean), cb = (Array.isArray(i.combo) ? i.combo : []).map(x => x && x.name).filter(Boolean);
    const sub = [i.attrs && i.attrs.size, ad.length ? '+ ' + ad.join('، ') : '', cb.join('، '), i.attrs && i.attrs.note].filter(Boolean).join(' · ');
    return `<tr><td>${esc(i.name)}${sub ? `<div class="small">${esc(sub)}</div>` : ''}${i.attrs && (i.attrs.width || i.attrs.height) ? `<div class="small">${esc(i.attrs.width || '')} × ${esc(i.attrs.height || '')}</div>` : ''}${i.batch_no ? `<div class="small">تشغيلة ${esc(i.batch_no)}${i.expiry_date ? ' — ' + esc(i.expiry_date) : ''}</div>` : ''}</td>` +
    `<td class="n">${money(i.qty)}${i.unit ? ' ' + esc(i.unit) : ''}</td><td class="n">${money(i.unit_price)}</td><td class="n">${money(sign * i.line_total)}</td></tr>`;
  }).join('');
  let totals = line('الإجمالي قبل الخصم', money(sign * sale.subtotal));
  if (sale.discount) totals += line('الخصم', money(-sign * sale.discount));
  if (sale.tax) totals += line('الضريبة', money(sign * sale.tax));
  totals += line('الإجمالي', money(sign * sale.total), true);
  const pays = sale.payments.filter(p => p.method !== 'change').map(p => `${METHOD_LABELS[p.method] || p.method}: ${money(p.amount)}`).join(' · ');
  let body = head(c, width, s) + '<hr>';
  body += `<div class="tot">${line(label, sale.number || '—')}${line('التاريخ', dateTime(sale.at))}${line('الفرع', sale.branch_name || '')}${line(customerLabel, sale.customer_name || 'نقدي')}${line('الكاشير', sale.by_name || '')}</div>`;
  body += `<table><thead><tr><th style="width:44%">الصنف</th><th>الكمية</th><th>السعر</th><th>الإجمالي</th></tr></thead><tbody>${rows}</tbody></table>`;
  body += `<div class="tot">${totals}${sale.change ? line('الباقي', money(sale.change)) : ''}${pays ? `<div class="small" style="text-align:center">${esc(pays)}</div>` : ''}</div>`;
  if (sale.note) body += `<div class="small">${esc(sale.note)}</div>`;
  // الفاتورة الضريبية الإلكترونية (إن كانت الجهة مضبوطة لشركة القسم): عنوانها ورقمها المعرفي وتاريخها ورمزها بالحقول الخمسة
  let qrText = s.receipt.showQr ? (s.receipt.qrText || (sale.number || sale.id)) : '';
  let eiv = null;
  try { eiv = settings.get(db, 'tax').authority === 'none' ? null : db.prepare('SELECT * FROM einvoices WHERE sale_id = ? ORDER BY at DESC LIMIT 1').get(sale.id) || null; } catch (_) { eiv = null; }
  if (eiv) {
    body += `<hr><div class="foot" style="margin-top:2px"><b>فاتورة ضريبية مبسطة</b><br>` +
      `<div style="direction:ltr;unicode-bidi:embed">UUID: ${esc(eiv.uuid)}</div>` +
      `<div>الرقم التسلسلي: ${esc(eiv.icv)}${eiv.authority === 'sa' ? ' · الرقم المرجعي: ' + esc(eiv.irn || '') : ''}</div>` +
      `<div style="direction:ltr;unicode-bidi:embed">${esc(eiv.issued_at)}</div></div>`;
    qrText = eiv.qr;
  }
  if (s.receipt.footer) body += `<div class="foot">${esc(s.receipt.footer).replace(/\n/g, '<br>')}</div>`;
  body += QR_SLOT;
  return { html: page(width, body), width, qrText, einvoice: eiv ? { uuid: eiv.uuid, icv: eiv.icv, authority: eiv.authority, status: eiv.status } : null };
}

// الفاتورة المبدئية لطلب مطعم قبل الدفع: ما طُلب وقيمته — وليست فاتورة ضريبية
function buildPrecheck(ctx, o) {
  const { db } = ctx;
  const s = settings.get(db), c = company();
  const width = 80;
  const live = (o.items || []).filter(i => i.status !== 'cancelled');
  const unpaid = live.filter(i => !i.sale_id);
  const sum = (rows) => round2(rows.reduce((t, i) => t + i.qty * i.unit_price, 0));
  const sizeName = db.prepare('SELECT name FROM product_sizes WHERE id = ?');
  const rows = unpaid.map(i => {
    const ad = (i.addons || []).map(x => x.name).filter(Boolean), cb = (i.combo || []).map(x => x.name).filter(Boolean);
    const sub = [i.size_id ? (sizeName.get(i.size_id) || {}).name : '', ad.length ? '+ ' + ad.join('، ') : '', cb.length ? cb.join('، ') : '', i.note ? 'ملاحظة: ' + i.note : ''].filter(Boolean);
    return `<tr><td>${esc(i.name)}${sub.length ? `<div class="small">${esc(sub.join(' · '))}</div>` : ''}</td><td class="n">${money(i.qty)}</td><td class="n">${money(i.unit_price)}</td><td class="n">${money(i.qty * i.unit_price)}</td></tr>`;
  }).join('');
  const total = round2(sum(unpaid) + (o.delivery_fee || 0));
  let body = head(c, width, s) + '<hr>';
  body += `<div class="tot">${line('فاتورة مبدئية — لم تُدفع بعد', o.number || '—')}${line('النوع', o.typeLabel || '')}${o.table_name ? line('الطاولة', o.table_name) : ''}${o.persons ? line('الأشخاص', o.persons) : ''}` +
    `${o.customer_name ? line('العميل', o.customer_name) : ''}${o.address ? line('العنوان', o.address) : ''}${line('الكاشير', o.by_name || '')}${line('التاريخ', dateTime(Date.now()))}</div>`;
  body += `<table><thead><tr><th style="width:44%">الصنف</th><th>الكمية</th><th>السعر</th><th>الإجمالي</th></tr></thead><tbody>${rows}</tbody></table>`;
  body += `<div class="tot">${line('الإجمالي', money(total), true)}${o.delivery_fee ? line('رسوم التوصيل', money(o.delivery_fee)) : ''}${o.paid_total ? line('دُفع سابقاً', money(o.paid_total)) : ''}${o.persons > 1 ? line('لكل شخص (' + o.persons + ')', money(round2(total / o.persons))) : ''}</div>`;
  body += '<div class="foot">هذه فاتورة مبدئية وليست فاتورة ضريبية — تُصدر الفاتورة عند الدفع</div>';
  return { html: page(width, body), width };
}

function buildShift(ctx, v, o) {
  const { db } = ctx;
  const s = settings.get(db), c = company();
  const width = 80;
  const sum = v.summary || {};
  let body = head(c, width, s) + '<hr>';
  body += `<div class="tot">${line(o && o.title ? o.title : (v.status === 'closed' ? 'تقرير Z — إغلاق الوردية' : 'تقرير X — الوردية'), v.number)}${line('الفرع', v.branch_name || '')}${line('المستخدم', v.user_name || '')}${line('الافتتاح', dateTime(v.opened_at))}${line('الإغلاق', dateTime(v.closed_at))}</div>`;
  body += '<table><thead><tr><th>طريقة الدفع</th><th>المبلغ</th></tr></thead><tbody>' + Object.keys(sum.byMethod || {}).map(m => `<tr><td>${esc(METHOD_LABELS[m] || m)}</td><td class="n">${money(sum.byMethod[m])}</td></tr>`).join('') + '</tbody></table>';
  body += `<div class="tot">${line('عدد الفواتير', sum.count || 0)}${line('المبيعات', money(sum.sales))}${line('المرتجعات', money(sum.returns))}${line('صافي المبيعات', money(sum.net))}${line('الضريبة', money(sum.tax))}${line('الخصومات', money(sum.discount))}${line('الربح', money(sum.profit))}</div>`;
  body += `<div class="tot">${line('رصيد الافتتاح', money(v.opening_float))}${line('مبيعات نقدية', money(sum.cashSales))}${line('إيداعات نقدية', money(sum.cashIn))}${line('مصروفات نقدية', money(-sum.cashOut))}${line('النقدية المتوقعة', money(sum.expectedCash), true)}`;
  if (v.status === 'closed') body += line('النقدية المعدودة', money(v.counted_cash)) + line('فرق العد', money(sum.diff));
  body += '</div>';
  if (v.byUser && v.byUser.length) body += '<div class="small" style="text-align:right">بالمستخدم: ' + v.byUser.map(u => `${esc(u.name || u.id || '—')} (${u.n} / ${money(u.total)})`).join(' · ') + '</div>';
  if (v.cashMoves && v.cashMoves.length) body += '<div class="small" style="text-align:right">حركات النقدية: ' + v.cashMoves.map(m => `${m.type === 'in' ? '+' : '−'}${money(m.amount)} ${esc(m.reason || '')}`).join(' · ') + '</div>';
  if (v.close_note) body += `<div class="small">${esc(v.close_note)}</div>`;
  return { html: page(width, body), width };
}

module.exports = {
  QR_SLOT, buildReceipt, buildShift, buildPrecheck,

  'print.receipt': { need: 'sales.read|sales.own', fn(ctx, a) {
    const sale = require('./sales')['sales.get'].fn(ctx, a);
    return buildReceipt(ctx, sale, a);
  } },
  'print.shift': { need: 'shifts.read', fn(ctx, a) {
    const v = require('./shifts')['shifts.get'].fn(ctx, a);
    return buildShift(ctx, v, a);
  } },
  // فتح الدرج النقدي بأمر خام (ESC p) إلى طابعة الإيصالات — بلا وضع جاف إلا في الفحص
  'print.drawer': { need: 'pos.sell', fn(ctx, a) {
    const printer = a.printer || settings.get(ctx.db, 'printers').receipt;
    return require('../rawprint').kick(printer);
  } }
};

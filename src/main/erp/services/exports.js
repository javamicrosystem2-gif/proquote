'use strict';
// ============================================================
// تصدير تقارير نظام ERP إلى ملفات حقيقية بلا مكتبات خارجية:
// Excel بصيغة xlsx (دفعة ZIP مكتوبة يدوياً: ورقة واحدة بالعربية من اليمين،
// بعنوان عريض) وPDF من HTML عبر محرك الطباعة المدمج. مكان الحفظ نافذة
// الحفظ — إلا في الفحص الآلي فمجلد مؤقت بمتغير بيئة ولا تُفتح نافذة.
// ============================================================
const fs = require('fs');
const path = require('path');
const { ErpError } = require('../db');

const MAX_ROWS = 200000, MAX_TEXT = 32000;

// ---------- CRC-32 (ZIP) ----------
const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1); t[n] = c >>> 0; } return t; })();
function crc32(buf) { let c = 0xFFFFFFFF; for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }

// ---------- دفعة ZIP بلا ضغط (تخزين مباشر) — يقرأها أي أداة ----------
function zip(files) {
  const parts = [], central = [];
  let offset = 0;
  const d = new Date();
  const time = ((d.getHours() & 31) << 11) | ((d.getMinutes() & 63) << 5) | ((d.getSeconds() >> 1) & 31);
  const date = (((d.getFullYear() - 1980) & 127) << 9) | (((d.getMonth() + 1) & 15) << 5) | (d.getDate() & 31);
  for (const f of files) {
    const name = Buffer.from(String(f.name), 'utf8'), data = Buffer.from(f.data), crc = crc32(data);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0, 6); lh.writeUInt16LE(0, 8);
    lh.writeUInt16LE(time, 10); lh.writeUInt16LE(date, 12); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(data.length, 22);
    lh.writeUInt16LE(name.length, 26);
    parts.push(lh, name, data);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0, 8); ch.writeUInt16LE(0, 10);
    ch.writeUInt16LE(time, 12); ch.writeUInt16LE(date, 14); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(data.length, 24);
    ch.writeUInt16LE(name.length, 28); ch.writeUInt32LE(offset, 42);
    central.push(ch, name);
    offset += 30 + name.length + data.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat(parts.concat([cd, end]));
}

const xesc = (s) => String(s == null ? '' : s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').slice(0, MAX_TEXT)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const colName = (i) => { let s = ''; for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };

// جدول (عناوين وصفوف) إلى ملف xlsx: نصوص كنصوص وأرقام كأرقام، والورقة من اليمين لليسار
function toXlsx(columns, rows, sheetName) {
  const cols = (Array.isArray(columns) ? columns : []).filter(c => c && c.key).slice(0, 160).map(c => ({ key: String(c.key), label: String(c.label || c.key) }));
  if (!cols.length) throw new ErpError('EMPTY', 'لا أعمدة للتصدير');
  if (!(Array.isArray(rows) && rows.length)) throw new ErpError('EMPTY', 'لا بيانات للتصدير');
  const data = rows.slice(0, MAX_ROWS);
  const widths = cols.map(c => Math.min(40, Math.max(8, c.label.length + 2)));
  const cell = (r, c, v, style) => {
    const ref = colName(c) + r;
    if (typeof v === 'number' && Number.isFinite(v)) return `<c r="${ref}"${style ? ` s="${style}"` : ''}><v>${Math.round(v * 1e6) / 1e6}</v></c>`;
    if (typeof v === 'boolean') return `<c r="${ref}"${style ? ` s="${style}"` : ''} t="b"><v>${v ? 1 : 0}</v></c>`;
    if (v && typeof v === 'object') v = JSON.stringify(v);
    const t = xesc(v);
    widths[c] = Math.max(widths[c], Math.min(40, String(v == null ? '' : v).length + 2));
    return `<c r="${ref}" t="inlineStr"${style ? ` s="${style}"` : ''}><is><t xml:space="preserve">${t}</t></is></c>`;
  };
  const head = `<row r="1">${cols.map((c, i) => cell(1, i, c.label, 1)).join('')}</row>`;
  const body = data.map((r, ri) => `<row r="${ri + 2}">${cols.map((c, ci) => cell(ri + 2, ci, r ? r[c.key] : '')).join('')}</row>`).join('');
  const colsXml = '<cols>' + widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('') + '</cols>';
  const name = String(sheetName || 'تقرير').replace(/[\[\]:*?\/\\]/g, ' ').slice(0, 31) || 'تقرير';
  const files = [
    { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>' },
    { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
    { name: 'xl/workbook.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${xesc(name)}" sheetId="1" r:id="rId1"/></sheets></workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>' },
    { name: 'xl/styles.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs></styleSheet>' },
    { name: 'xl/worksheets/sheet1.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0" rightToLeft="1"/></sheetViews>${colsXml}<sheetData>${head}${body}</sheetData></worksheet>` }
  ];
  return zip(files);
}

// مكان الحفظ: نافذة الحفظ باسم مقترح — أو مجلد الفحص الآلي إن حُدد (بلا أي نافذة)
function saveTarget(ctx, filename, ext, label) {
  const base = String(filename || ('تقرير.' + ext)).replace(/[\\/:*?"<>|]/g, '_');
  const dir = process.env.PQ_ERP_EXPORT_DIR;
  if (dir) return path.join(dir, /\.[a-z0-9]{2,5}$/i.test(base) ? base : base + '.' + ext);
  const { dialog } = require('electron');
  const opts = { title: 'تصدير ' + label, defaultPath: base, filters: [{ name: label, extensions: [ext] }] };
  let file = null;
  try { file = ctx && ctx.win ? dialog.showSaveDialogSync(ctx.win, opts) : dialog.showSaveDialogSync(opts); } catch (_) { file = null; }
  if (!file) return null;
  return new RegExp('\\.' + ext + '$', 'i').test(file) ? file : file + '.' + ext;
}

// HTML إلى PDF بنافذة خفية تطبع في ملف — تُغلق بعدها
async function htmlToPdf(html) {
  const { BrowserWindow } = require('electron');
  const win = new BrowserWindow({ show: false, width: 1000, height: 1400, webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false, offscreen: true } });
  try {
    await win.loadURL('about:blank');
    await win.webContents.executeJavaScript('document.open();document.write(' + JSON.stringify(String(html)) + ');document.close();', true);
    await new Promise((res) => setTimeout(res, 250));
    // هوامش الطباعة بالبوصة: نحو 10 مم أعلى وأسفل و8 مم جانباً
    return await win.webContents.printToPDF({ pageSize: 'A4', printBackground: true, margins: { top: 0.4, bottom: 0.5, left: 0.32, right: 0.32 } });
  } finally { try { win.destroy(); } catch (_) {} }
}

module.exports = {
  toXlsx, zip, crc32, saveTarget,

  'reports.exportXlsx': { need: 'reports.read', fn(ctx, a) {
    const buf = toXlsx(a.columns, a.rows, a.sheet);
    const file = saveTarget(ctx, a.filename, 'xlsx', 'Excel');
    if (!file) return { saved: false };
    fs.writeFileSync(file, buf);
    return { saved: true, path: file, bytes: buf.length, rows: Math.min(a.rows.length, MAX_ROWS), cols: a.columns.length };
  } },

  'reports.exportPdf': { need: 'reports.read', async fn(ctx, a) {
    const html = String(a.html || '');
    if (!html.length) throw new ErpError('EMPTY', 'لا محتوى للتصدير');
    if (html.length > 4 * 1024 * 1024) throw new ErpError('TOO_BIG', 'التقرير كبير — قلل الفترة أو صدّره إلى Excel');
    const file = saveTarget(ctx, a.filename, 'pdf', 'PDF');
    if (!file) return { saved: false };
    const data = await htmlToPdf(html);
    fs.writeFileSync(file, data);
    return { saved: true, path: file, bytes: data.length };
  } }
};

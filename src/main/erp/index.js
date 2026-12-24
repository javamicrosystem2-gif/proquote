'use strict';
// ============================================================
// نقطة دخول نظام ERP في العملية الرئيسية — عند الإقلاع يُسجَّل أمران فقط ولا
// تُحمَّل خدماته ولا تُفتح قاعدته قبل أول فتح لقسمه. قناة واحدة (erp:call) بقائمة
// أوامر محددة، لكل أمر صلاحية تُفحص هنا في الخلفية عند كل استدعاء. كل استدعاء
// يعيد {ok,data} أو {ok:false,error} ولا يرمي خطأ إلى الواجهة.
// ============================================================
const fs = require('fs');
const path = require('path');
const { ipcMain, BrowserWindow, app } = require('electron');
const erpDb = require('./db');
const session = require('./session');
const extensions = require('../extensions');
const bus = require('./bus');

const ErpError = erpDb.ErpError;
const sessions = new Map(); // معرّف نافذة الواجهة ← الجلسة
const kdsWins = new Map();  // معرّف نافذة الواجهة التي فتحتها ← نافذة شاشة المطبخ
let methods = null, registered = false;

function loadMethods() {
  if (methods) return methods;
  methods = Object.assign({},
    require('./services/meta'), require('./services/org'), require('./services/catalog'), require('./services/stock'), require('./services/purchasing'),
    require('./services/transfers'), require('./services/counts'), require('./services/customers'), require('./services/sales'), require('./services/shifts'),
    require('./services/expenses'), require('./services/reports'), require('./services/receipt'), require('./services/professions'),
    require('./services/approvals'), require('./services/recipes'), require('./services/restaurant'), require('./services/waste'),
    require('./services/purchase-orders'), require('./services/exports'), require('./services/einvoice'), require('./services/scans'));
  methods['settings.get'] = { need: 'settings.read', fn(ctx) { return require('./services/settings').get(ctx.db); } };
  methods['settings.save'] = { need: 'settings.write', fn(ctx, a) { return require('./services/settings').set(ctx.db, a); } };
  methods['session.end'] = { need: 'meta', fn(ctx) { sessions.delete(ctx.senderId); return { ok: true }; } };
  return methods;
}

function allowed(s, need) {
  if (!need || need === 'meta') return true;
  const parts = String(need).split('|').map(x => x.trim()).filter(Boolean);
  // صلاحية القسم في البرنامج «مشاهدة»: القراءة فقط — إلا كاشيراً يرى فواتيره
  if (s.readOnly) {
    // شاشة المطبخ لدور المطبخ تعمل كاملة (رؤية الطلبات وتغيير حالتها) ولو كانت صلاحية القسم «مشاهدة» — فلا يملك غيرها
    if (s.role === 'kitchen' && parts.some(n => n === 'kitchen.read' || n === 'kitchen.act')) return true;
    const ok = parts.some(n => n === 'sales.own' || session.can(s.role, n) && n.slice(n.lastIndexOf('.') + 1) === 'read');
    if (!ok) return false;
  }
  return parts.some(n => session.can(s.role, n));
}

function fail(e) {
  if (e instanceof ErpError) return { ok: false, error: { code: e.code, message: e.message, extra: e.extra || null } };
  console.error('[erp] خطأ غير متوقع في أمر:', e && e.stack ? e.stack : e);
  // قيود قاعدة البيانات تُصاغ بلغة يفهمها المستخدم
  let message = 'تعذر تنفيذ الأمر في نظام ERP';
  if (e && /UNIQUE constraint failed: products\.sku/.test(e.message)) message = 'كود الصنف مستخدم';
  else if (e && /UNIQUE constraint failed: products\.barcode/.test(e.message)) message = 'الباركود مستخدم';
  else if (e && /UNIQUE constraint failed: product_barcodes/.test(e.message)) message = 'الباركود مستخدم لصنف آخر';
  else if (e && e.message) message = String(e.message).slice(0, 300);
  return { ok: false, error: { code: 'ERP_ERROR', message } };
}

// ---------- شاشة المطبخ: نافذة منفصلة من نفس الجهاز (تُوضع على شاشة ثانية) ----------
// لا تفتح القاعدة ولا تحمل جلسة خاصة بها: الخلفية تدفع لها حالتها بجلسة نافذة
// الواجهة التي فتحتها، وأفعالها (بدء التحضير · جاهز · مُسلَّم) تُنفَّذ بتلك الجلسة وبصلاحيتها هي.
function openKds(ctx, a) {
  const f = a || {};
  let win = kdsWins.get(ctx.senderId);
  if (win && !win.isDestroyed()) { win._filter = f; kdsSend(ctx.senderId, win); try { win.show(); win.focus(); } catch (_) {} return { ok: true, existing: true }; }
  win = new BrowserWindow({ width: 1280, height: 800, minWidth: 720, minHeight: 480, title: 'شاشة المطبخ — ProQuote', autoHideMenuBar: true, backgroundColor: '#0b0f14', show: process.env.PQ_ERP_HEADLESS !== '1', // (في الفحص: بلا إظهار)
    webPreferences: { preload: path.join(__dirname, 'kds-preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false, spellcheck: false } });
  win.setMenuBarVisibility(false);
  win._main = ctx.senderId; win._filter = f;
  kdsWins.set(ctx.senderId, win);
  win.on('closed', () => { if (kdsWins.get(ctx.senderId) === win) kdsWins.delete(ctx.senderId); });
  win.webContents.on('did-finish-load', () => kdsSend(ctx.senderId, win));
  win.loadFile(path.join(__dirname, '..', '..', 'renderer', 'erp', 'kds.html')); // src/renderer/erp (مجلدان فوق مجلد الخلفية)
  return { ok: true };
}
function kdsCtxFor(mainId) {
  const s = sessions.get(mainId);
  if (!s || !s.role) return null;
  const store = erpDb.get();
  if (store.cid !== s.cid) return null;
  return { db: store.db, cid: store.cid, sess: s, senderId: mainId, win: null };
}
function kdsState(ctx, f) {
  try { return { ok: true, data: loadMethods()['kds.state'].fn(ctx, { branch_id: f.branch_id, station_id: f.station_id }) }; }
  catch (e) { return fail(e); }
}
function kdsSend(mainId, win) {
  if (!win || win.isDestroyed()) return;
  const ctx = kdsCtxFor(mainId);
  if (!ctx) { try { win.close(); } catch (_) {} return; } // انتهت جلسة نافذة الواجهة (خروج أو تبديل شركة): تُغلق الشاشة معها
  try { win.webContents.send('erp:kds', kdsState(ctx, win._filter || {})); } catch (_) { /* لم تُحمَّل النافذة بعد */ }
}
function kdsPush() { for (const entry of kdsWins) kdsSend(entry[0], entry[1]); }
function closeKds(mainId) { const win = kdsWins.get(mainId); if (win) { kdsWins.delete(mainId); try { win.close(); } catch (_) {} } }

function register() {
  if (registered) return;
  registered = true;

  ipcMain.handle('erp:open', (evt, ctx) => {
    try {
      const store = erpDb.get();
      const s = session.open(evt.sender.id, ctx || {});
      if (s.ok && s.sid) sessions.set(evt.sender.id, Object.assign(s, { cid: store.cid, senderId: evt.sender.id }));
      else sessions.delete(evt.sender.id);
      return { ok: true, data: s };
    } catch (e) { return fail(e); }
  });

  ipcMain.handle('erp:call', (evt, name, args) => {
    let run;
    try {
      const s = sessions.get(evt.sender.id);
      if (!s) return fail(new ErpError('NO_SESSION', 'افتح قسم ERP أولاً'));
      const store = erpDb.get();
      if (store.cid !== s.cid) { sessions.delete(evt.sender.id); return fail(new ErpError('STALE_SESSION', 'تغيرت الشركة — أعد فتح القسم')); }
      const m = loadMethods()[String(name || '')];
      if (!m) return fail(new ErpError('NO_METHOD', 'أمر غير معروف في نظام ERP'));
      if (!allowed(s, m.need)) return fail(new ErpError('FORBIDDEN', 'لا تملك صلاحية هذا الأمر في نظام ERP'));
      const ctx = { db: store.db, cid: store.cid, sess: s, senderId: evt.sender.id, win: BrowserWindow.fromWebContents(evt.sender) };
      run = Promise.resolve(m.fn(ctx, args || {}));
    } catch (e) { return fail(e); }
    return run.then(data => ({ ok: true, data: data === undefined ? null : data }), e => fail(e));
  });

  // شاشة المطبخ المنفصلة: تستقبل حالتها من الخلفية (erp:kds) وتؤدي أفعالها بجلسة النافذة التي فتحتها
  bus.on('kds', kdsPush);
  ipcMain.handle('erp:kdsAct', (evt, kind, a) => {
    let run;
    try {
      const win = BrowserWindow.fromWebContents(evt.sender);
      const ctx = win && win._main ? kdsCtxFor(win._main) : null;
      if (!ctx) return fail(new ErpError('NO_SESSION', 'انتهت جلسة القسم — أعد فتح شاشة المطبخ من البرنامج'));
      const f = win._filter || (win._filter = {});
      if (kind === 'state') return kdsState(ctx, f);
      if (kind === 'filter') {
        if (a && 'branch_id' in a) f.branch_id = a.branch_id || '';
        if (a && 'station_id' in a) f.station_id = a.station_id || '';
        kdsPush();
        return { ok: true, data: null };
      }
      if (['start', 'ready', 'served'].indexOf(String(kind)) < 0) return fail(new ErpError('NO_METHOD', 'أمر غير معروف'));
      const m = loadMethods()['kds.' + kind];
      if (!allowed(ctx.sess, m.need)) return fail(new ErpError('FORBIDDEN', 'لا تملك صلاحية هذا الأمر في نظام ERP'));
      run = Promise.resolve(m.fn(ctx, a || {}));
    } catch (e) { return fail(e); }
    return run.then(data => ({ ok: true, data: data === undefined ? null : data }), e => fail(e));
  });
  ipcMain.handle('erp:kdsConf', (evt) => {
    try {
      const win = BrowserWindow.fromWebContents(evt.sender);
      const ctx = win && win._main ? kdsCtxFor(win._main) : null;
      if (!ctx) return { ok: false };
      const kd = require('./services/settings').get(ctx.db, 'kds');
      const branches = require('./services/org')['branches.list'].fn(ctx, {});
      return { ok: true, data: { warnMin: kd.warnMin, alarmMin: kd.alarmMin, sound: !!kd.sound, canAct: allowed(ctx.sess, 'kitchen.act'), lang: (win._filter && win._filter.lang) || 'ar', branch_id: (win._filter && win._filter.branch_id) || '',
        stations: require('./services/restaurant')['stations.list'].fn(ctx, {}), branches: branches.rows.map(b => ({ id: b.id, name: b.name })) } };
    } catch (e) { return { ok: false, error: { message: String(e && e.message) } }; }
  });
  ipcMain.on('erp:kdsClose', (evt) => { try { BrowserWindow.fromWebContents(evt.sender).close(); } catch (_) {} });

  // زوال النافذة أو إعادة تحميلها يُنهي جلستها (وشاشة المطبخ التي فتحتها معها)
  app.on('web-contents-created', (e, wc) => {
    wc.on('destroyed', () => { sessions.delete(wc.id); closeKds(wc.id); });
    wc.on('did-start-navigation', (e2, url, isInPlace, isMainFrame) => { if (isMainFrame && !isInPlace) { sessions.delete(wc.id); closeKds(wc.id); } });
  });

  // مشاركة بيانات النظام في نسخة الشركة الاحتياطية واستعادتها (حقل ext) — وحذفها مع الشركة
  extensions.onBackup((ctx) => {
    const cid = ctx && ctx.kvFile ? erpDb.companyIdOfKv(ctx.kvFile) : null;
    if (!cid || !erpDb.hasFile(cid)) return undefined;
    return { name: 'erp', data: { v: 1, snap: erpDb.pack(erpDb.snapshot(cid)) } };
  });
  extensions.onRestore((ext, ctx) => {
    const cid = ctx && ctx.kvFile ? erpDb.companyIdOfKv(ctx.kvFile) : null;
    const d = ext && ext.erp;
    if (!cid || !d || !d.snap) return;
    erpDb.restore(cid, erpDb.unpack(d.snap));
  });
  // قبل التراجع التلقائي إلى نسخة أقدم: لقطة من بيانات النظام كما هي لحظتها تُحفظ بجانب ملفها —
  // فلا تُهدر مبيعات أُجريت بعد تلك النسخة (كما تُحفظ القاعدة العامة نفسها قبل التراجع). تُحذف مع الشركة.
  extensions.onBeforeRestore((ctx) => {
    const cid = ctx && ctx.kvFile ? erpDb.companyIdOfKv(ctx.kvFile) : null;
    if (!cid || !erpDb.hasFile(cid)) return;
    fs.writeFileSync(erpDb.erpFile(cid) + '.pre-rollback-' + Date.now(), JSON.stringify({
      app: 'ProQuote', kind: 'erp', companyId: Number(cid), at: new Date().toISOString(),
      erp: { v: 1, snap: erpDb.pack(erpDb.snapshot(cid)) }
    }));
  });
  extensions.onCompanyRemove((cid) => { try { erpDb.removeFiles(String(cid)); } catch (_) {} });
}

// إغلاق قواعد النظام قبل إعادة التشغيل أو الخروج
function shutdown() {
  try { require('./rawprint').stop(); } catch (_) {}
  try { for (const id of Array.from(kdsWins.keys())) closeKds(id); } catch (_) {}
  try { erpDb.closeAll(); } catch (_) {}
  sessions.clear();
}

module.exports = { register, shutdown, openKds };

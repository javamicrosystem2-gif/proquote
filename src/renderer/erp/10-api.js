// ============================================================
// نواة واجهة ERP: الجسر مع الخلفية (قناة واحدة)، الحالة المشتركة بين
// الشاشات، وأدوات الأرقام والتواريخ والطباعة. كل شيء داخل window.PQERP.
// ============================================================
(function () {
  const E = window.PQERP = window.PQERP || {};
  const V = window.Vue;
  const PQ = window.proquote;

  // كائنات النماذج في Vue «تفاعلية» (أغلفة وكيلة) وقناة البرنامج لا تنسخها: تُفكّ إلى بيانات عادية أولاً
  // (الأغلفة العادية والمصفوفات فقط — أي كائن آخر كالتاريخ يمر كما هو)
  const plain = (v) => {
    const r = V.toRaw(v);
    if (!r || typeof r !== 'object') return r;
    if (Array.isArray(r)) return r.map(plain);
    if (Object.getPrototypeOf(r) !== Object.prototype && Object.getPrototypeOf(r) !== null) return r;
    const o = {};
    for (const k of Object.keys(r)) o[k] = plain(r[k]);
    return o;
  };
  // أمر في الخلفية: النجاح يعيد البيانات، والفشل يرمي خطأً يحمل رمزه وتفاصيله
  E.call = async function (method, args) {
    const r = await PQ.erp.call(method, args ? plain(args) : {});
    if (!r || !r.ok) {
      const e = new Error((r && r.error && r.error.message) || 'تعذر تنفيذ الأمر');
      e.code = r && r.error && r.error.code; e.extra = (r && r.error && r.error.extra) || null;
      throw e;
    }
    return r.data;
  };

  // ---------- حالة مشتركة صغيرة: تنبيهات، انشغال، نوافذ الانتقاء والتأكيد ----------
  E.bus = V.reactive({ toasts: [], busy: 0, modals: 0, pick: null, confirm: null, seq: 0, show: 0, prof: 0, pm: false, approve: null });
  E.toast = function (msg, type) {
    const id = ++E.bus.seq;
    E.bus.toasts.push({ id, msg: String(msg), type: type || 'ok' });
    setTimeout(() => { const i = E.bus.toasts.findIndex(t => t.id === id); if (i >= 0) E.bus.toasts.splice(i, 1); }, type === 'er' ? 5200 : 2600);
  };
  E.err = function (e) {
    if (!e) return;
    if (e.code === 'APPROVAL_CANCELLED') return; // رفض الكاشير طلب الموافقة أو أغلقه: لا رسالة
    if (e.code === 'NO_SESSION' || e.code === 'STALE_SESSION') { E.toast('انتهت جلسة نظام ERP — أعد فتح القسم', 'er'); if (E.reopen) E.reopen(); return; }
    E.toast(e.message || String(e), 'er');
  };
  // ينفّذ الأمر ويُظهر خطأه إن وقع — يعيد النتيجة أو undefined
  E.run = async function (fn) {
    E.bus.busy++;
    try { return await fn(); } catch (e) { E.err(e); } finally { E.bus.busy--; }
  };
  E.confirm = (msg, title, okLabel) => new Promise((done) => { E.bus.confirm = { msg, title: title || 'تأكيد', ok: okLabel || 'تأكيد', done }; });
  E.pick = (list, title) => new Promise((done) => { E.bus.pick = { list, title, done }; });
  // موافقة المدير (خصم فوق الحد · إلغاء · مرتجع · إلغاء طلب): تفتح نافذة رمز الموافقة وتعيد معرّفها أو null إن أُلغيت
  E.requestApproval = (action, extra) => new Promise((done) => { E.bus.approve = Object.assign({ action, label: 'موافقة مدير', branch_id: '', amount: 0, reason: '', done }, extra || {}); });
  // ينفّذ الأمر، فإن طلبت الخلفية موافقة طلبها وأعاد الأمر بها. الرمز لا يمر من هنا ولا يُخزن
  E.callApproved = async function (method, args, extra) {
    try { return await E.call(method, args); }
    catch (e) {
      const action = e && e.extra && e.extra.action;
      if (e.code !== 'NEED_APPROVAL' || !action) throw e;
      const id = await E.requestApproval(action, Object.assign({ branch_id: args && args.branch_id }, extra || {}));
      if (!id) { const c = new Error('لم تُنفَّذ — لا موافقة'); c.code = 'APPROVAL_CANCELLED'; throw c; }
      return E.call(method, Object.assign({}, args, { approval_id: id }));
    }
  };

  // ---------- صياغة ----------
  const nf = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const nf3 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 });
  E.money = (n) => (n == null || isNaN(n) ? '—' : nf.format(n));
  E.num = (n) => { const x = Number(n); return isNaN(x) ? 0 : Math.round(x * 1000) / 1000; };
  E.today = (d) => { const x = d ? new Date(d) : new Date(); return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0'); };
  E.dt = (ms) => { if (!ms) return ''; const d = new Date(ms); return E.today(d) + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
  E.esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const pad = (n) => String(n).padStart(2, '0');
  E.addDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return E.today(d); };
  E.monthStart = () => { const d = new Date(); return E.today(new Date(d.getFullYear(), d.getMonth(), 1)); };
  // فترة سريعة: يوم / أسبوع / شهر / سنة
  E.range = (k) => k === 'day' ? { from: E.today(), to: E.today() } : k === 'week' ? { from: E.addDays(-6), to: E.today() } : k === 'month' ? { from: E.monthStart(), to: E.today() } : { from: new Date().getFullYear() + '-01-01', to: E.today() };

  // ---------- الحالة المشتركة بين الشاشات ----------
  // الأقسام = المهن المفعّلة: profId القسم المفتوح الآن — كل شاشة تعرض بيانات قسمها فقط
  E.S = V.reactive({ session: null, branches: [], branchId: '', professions: [], families: {}, flagLabels: {}, enabled: [], profId: '', profRows: [], settings: null, company: null, ctx: null, lang: 'ar', ready: false });
  E.prof = (id) => E.S.professions.find(p => p.id === id) || null;
  E.branch = () => E.S.branches.find(b => b.id === E.S.branchId) || null;
  E.profNow = () => E.prof(E.S.profId);
  E.enabledProfs = () => E.S.enabled.map(id => E.prof(id)).filter(Boolean);
  // المهن غير المفعّلة مجمّعة بعائلتها (لاختيار مهنة جديدة)
  E.availGroups = () => {
    const g = {};
    for (const p of E.S.professions) if (E.S.enabled.indexOf(p.id) < 0) (g[p.familyName] = g[p.familyName] || []).push(p);
    return Object.keys(g).map(k => ({ label: k, items: g[k] }));
  };
  E.can = () => (E.S.session && E.S.session.can) || {};
  E.view = (k) => !!(E.S.session && E.S.session.view && E.S.session.view[k]);
  E.isChief = () => /^(owner|manager|branchmgr)$/.test(E.S.session && E.S.session.role);

  // افتتاح الجلسة للمستخدم الحالي في البرنامج (صلاحية القسم فيه تحدد القراءة فقط)
  E.openSession = async function () {
    // بيانات مستخدمي البرنامج تصل من ذاكرة الصفحة إلى الخلفية بعد ثانية ونصف: تُدفع أولاً ليرى النظام أحدث المستخدمين
    try { if (typeof window.__pqSyncNow === 'function') await window.__pqSyncNow(); } catch (_) {}
    const ctx = { uid: (typeof _usrCur !== 'undefined' && _usrCur) ? _usrCur.id : null, perm: 'edit' };
    if (ctx.uid && typeof _usrPerm === 'function') ctx.perm = _usrPerm('erp');
    E.S.ctx = ctx;
    const r = await PQ.erp.open(ctx);
    if (!r || !r.ok) throw new Error((r && r.error && r.error.message) || 'تعذر فتح جلسة نظام ERP');
    E.S.session = r.data;
    return r.data;
  };
  // الفرع المختار: من إعداد الجهاز، ويتذكر آخر اختيار طيلة الجلسة
  E.pickBranch = function () {
    let id = '';
    try { id = sessionStorage.getItem('pqerp_branch') || ''; } catch (_) {}
    if (!id && E.S.settings) id = E.S.settings.general.defaultBranch || '';
    if (!E.S.branches.some(b => b.id === id)) id = E.S.branches.length === 1 ? E.S.branches[0].id : '';
    E.S.branchId = id;
  };
  E.setBranch = function (id) { E.S.branchId = id || ''; try { sessionStorage.setItem('pqerp_branch', E.S.branchId); } catch (_) {} };
  E.refreshBranches = async () => { const r = await E.call('branches.list'); E.S.branches = (r && Array.isArray(r.rows) ? r.rows : Array.isArray(r) ? r : []); if (!E.S.branches.some(b => b.id === E.S.branchId)) E.pickBranch(); };

  // ---------- الأقسام (المهن) ----------
  // سجل المهن كله + أيها مفعّل هنا
  E.refreshRegistry = async () => {
    const reg = await E.call('meta.registry');
    E.S.professions = reg.professions; E.S.families = reg.families; E.S.flagLabels = reg.flagLabels; E.S.enabled = Array.isArray(reg.enabled) ? reg.enabled : [];
  };
  // القسم المفتوح: يُتذكر لكل شركة على هذا الجهاز، وإلا أول قسم مفعّل — وبلا أقسام لا يُفتح شيء (بطاقة الاختيار)
  E.profKey = () => 'pqerp_prof:' + ((E.S.company && E.S.company.companyId) || '');
  E.pickProf = function () {
    let id = '';
    try { id = localStorage.getItem(E.profKey()) || ''; } catch (_) {}
    if (E.S.enabled.indexOf(id) < 0) id = E.S.enabled[0] || '';
    E.S.profId = id;
  };
  E.setProf = function (id) {
    E.S.profId = E.S.enabled.indexOf(id) >= 0 ? id : '';
    try { if (E.S.profId) localStorage.setItem(E.profKey(), E.S.profId); } catch (_) {}
    E.bus.prof++; // إشارة للشاشات المفتوحة تعيد قراءة بيانات القسم الجديد
  };
  // قائمة الأقسام المفعّلة بأعدادها (نافذة إدارة المهن)
  E.loadProfRows = async () => { const r = await E.call('professions.list'); E.S.profRows = Array.isArray(r) ? r : []; };
  // تفعيل مهنة = إنشاء قسمها بأدواتها وحقولها؛ وعنده يُفتح إن لم يكن هناك قسم مفتوح
  E.enableProf = async (id) => {
    await E.call('professions.enable', { id });
    await E.refreshRegistry();
    if (!E.S.profId) E.setProf(id);
    try { await E.loadProfRows(); } catch (_) {}
    E.toast('أُضيف قسم «' + ((E.prof(id) || {}).name || id) + '» بكافة أدواته وحقوله');
  };
  E.disableProf = async (id) => {
    await E.call('professions.disable', { id });
    await E.refreshRegistry();
    if (E.S.profId === id) E.pickProf();
    try { await E.loadProfRows(); } catch (_) {}
    E.toast('أُوقف القسم');
  };

  // ---------- اللغة ----------
  E.dic = {};
  E.lang = () => { try { return (typeof getLang === 'function' && getLang()) || 'ar'; } catch (_) { return 'ar'; } };
  E.t = (s) => (E.S.lang === 'en' && E.dic[s]) || s;

  // ---------- الطباعة (عبر مسار الطباعة الصامتة في البرنامج، بطابعات القسم الخاصة) ----------
  E.printerList = async () => {
    try { const r = await PQ.printers.list(); const a = Array.isArray(r) ? r : (r && r.printers) || []; return a.map(x => (typeof x === 'string' ? x : x && x.name)).filter(Boolean); } catch (_) { return []; }
  };
  E.print = async function (kind, html, opts) {
    const o = opts || {};
    const label = { receipt: 'إيصالات', label: 'ملصقات', report: 'تقارير' }[kind] || '';
    let name = (E.S.settings && E.S.settings.printers && E.S.settings.printers[kind]) || '';
    if (!name) {
      const list = await E.printerList();
      if (!list.length) { E.toast('لا توجد طابعات مثبتة على هذا الجهاز', 'er'); return false; }
      name = await E.pick(list, 'اختر طابعة ' + label + ' (يُحفظ في إعدادات ERP)');
      if (!name) return false;
      try { const patch = {}; patch[kind] = name; E.S.settings = await E.call('settings.save', { printers: patch }); } catch (e) { E.err(e); }
    }
    const r = await PQ.printers.printHtml({ html, printer: name, silent: true, baseHref: location.href, landscape: !!o.landscape, pageWmm: o.pageWmm, pageHmm: o.pageHmm,
      pageAuto: o.pageAuto, scaleFactor: o.scaleFactor, marginMode: o.marginMode });
    if (r && r.ok) { E.toast('تمت الطباعة' + (r.dry ? ' (تشغيل جاف)' : '') + ' على ' + name); return true; }
    E.toast('تعذرت الطباعة على «' + name + '» — تأكد من أنها تعمل', 'er');
    return false;
  };
  // إيصال الكاشير: يُبنى في الخلفية ويُضاف رمز QR هنا إن كان مفعلاً في الإعدادات (وللفاتورة الضريبية رمز حقولها الخمسة)
  E.receiptHtml = async function (saleId) {
    const r = await E.call('print.receipt', { id: saleId, width: E.S.settings.receipt.width });
    const qr = (r.qrText && typeof mkQR === 'function') ? mkQR(r.qrText, 4) : '';
    return { html: r.html.replace('<!--PQERP_QR-->', qr ? '<div class="qr"><img alt="" style="width:92px;height:92px" src="' + qr + '"></div>' : ''), width: r.width };
  };
  E.printReceipt = async function (saleId) {
    const r = await E.receiptHtml(saleId);
    return E.print('receipt', r.html, { pageWmm: r.width, pageAuto: true, marginMode: 'none' });
  };
  // فتح الدرج النقدي (اختياري: إن فشل لا يوقف البيع)
  E.drawer = async function () { try { const r = await E.call('print.drawer', {}); if (r && r.ok === false) E.toast(r.error || 'تعذر فتح الدرج', 'er'); } catch (e) { /* الدرج ميزة مساعدة */ } };
  // ما يعمل تلقائياً بعد العمليات (إيصال بعد كل بيع، فتح الدرج مع النقد، تقرير Z عند الإغلاق):
  // فقط بعد تحديد طابعة إيصالات في الإعدادات — وإلا لا تُفتح نافذة اختيار طابعة بعد كل عملية ولا تنبهم رسالة
  E.hasReceiptPrinter = () => !!(E.S.settings && E.S.settings.printers && E.S.settings.printers.receipt);
  E.autoReceipt = function (saleId) { if (E.hasReceiptPrinter() && E.S.settings.receipt.printAuto) E.printReceipt(saleId).catch(() => {}); };
  E.autoDrawer = function () { if (E.hasReceiptPrinter() && E.S.settings.pos.openDrawerOnCash) E.drawer(); };

  // مستند A4 (تقارير ومستندات) و جدول HTML
  E.a4 = function (title, sub, body, opts) {
    return '<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><style>@page{size:A4' + ((opts && opts.landscape) ? ' landscape' : '') + ';margin:12mm}' +
      'body{font-family:Tajawal,"Segoe UI",Tahoma,sans-serif;font-size:12px;color:#000;direction:rtl}h1{font-size:17px;margin:0 0 4px}.sub{color:#444;font-size:11.5px;margin-bottom:10px}' +
      'table{width:100%;border-collapse:collapse;font-size:11.5px}th,td{border:1px solid #999;padding:4px 6px;text-align:right}th{background:#eee}td.n,th.n{text-align:left;direction:ltr}' +
      '.tot td{font-weight:700;background:#f4f4f4}.foot{margin-top:10px;font-size:10.5px;color:#555}</style></head><body><h1>' + E.esc(title) + '</h1><div class="sub">' + E.esc(sub || '') + '</div>' + body + '</body></html>';
  };
  // جدول HTML للمستندات المطبوعة: الأعمدة بمفتاح key (ويُقبل k القديم) وقيمته من الصف — والرقمية بمحاذاة اليسار
  E.tableHtml = function (cols, rows, foot) {
    const K = (c) => (c.k != null ? c.k : c.key);
    let h = '<table><thead><tr>' + cols.map(c => '<th' + (c.n ? ' class="n"' : '') + '>' + E.esc(c.label) + '</th>').join('') + '</tr></thead><tbody>';
    for (const r of rows) h += '<tr>' + cols.map(c => '<td' + (c.n ? ' class="n"' : '') + '>' + E.esc(c.fmt ? c.fmt(r[K(c)], r) : (r[K(c)] == null ? '' : r[K(c)])) + '</td>').join('') + '</tr>';
    if (foot) h += '<tr class="tot">' + cols.map((c, i) => '<td' + (c.n ? ' class="n"' : '') + '>' + (i === 0 ? E.esc(foot.label || E.t('الإجمالي')) : (K(c) === (foot.key || 'total') ? E.esc(E.money(foot.total)) : '')) + '</td>').join('') + '</tr>';
    return h + '</tbody></table>';
  };
  E.reportPrint = (title, cols, rows, sub, foot) => E.print('report', E.a4(title, sub, E.tableHtml(cols, rows, foot), { landscape: cols.length > 6 }));
  // تصدير CSV عبر نافذة الحفظ
  E.saveCsv = (filename, cols, rows) => E.run(() => E.call('reports.exportCsv', { filename, columns: cols, rows }));
  // تصدير Excel (xlsx حقيقي) و PDF من الخلفية عبر نافذة الحفظ — بلا مكتبات خارجية
  E.saveXlsx = (filename, cols, rows, sheet) => E.run(() => E.call('reports.exportXlsx', { filename, columns: cols, rows, sheet }));
  E.exportPdf = (filename, title, sub, cols, rows, foot) => E.run(() => E.call('reports.exportPdf', { filename, html: E.a4(title, sub, E.tableHtml(cols, rows, foot), { landscape: cols.length > 6 }) }));
  // أزرار التصدير الثلاثة تحت كل تقرير (نسخة للشاشة تطبع بتنسيق البرنامج، وملف يُحفظ)
  // دوال التنسيق لا تعبر جسر الخلفية: ملفا Excel وCSV يأخذان أعمدة عارية وصفوفاً منسّقة مسبقاً —
  // والرقم يبقى رقماً في Excel ما دام المنسِّق يعرضه كما هو (437.50 ← 437.5)، وما ليس رقماً (تاريخ، نسبة) يُكتب نصاً كما يُعرض
  E.exportBar = (name, title, sub, cols, rows, foot) => {
    const xcols = cols.map(c => ({ key: c.key, label: c.label }));
    const xrows = rows.map(r => {
      const o = Object.assign({}, r);
      for (const c of cols) {
        if (!c.fmt || !c.key) continue;
        const raw = r[c.key], v = c.fmt(raw, r);
        o[c.key] = (typeof raw === 'number' && Number.isFinite(raw) && typeof v === 'string' && Number(String(v).replace(/,/g, '')) === raw) ? raw : (typeof v === 'number' ? v : String(v == null ? '' : v));
      }
      return o;
    });
    return [
      { l: 'طباعة A4', icon: 'fa-print', fn: () => E.reportPrint(title, cols, rows, sub, foot) },
      { l: 'Excel', icon: 'fa-file-excel', fn: () => E.saveXlsx(name + '.xlsx', xcols, xrows) },
      { l: 'PDF', icon: 'fa-file-pdf', fn: () => E.exportPdf(name + '.pdf', title, sub, cols, rows, foot) },
      { l: 'CSV', icon: 'fa-file-csv', fn: () => E.saveCsv(name + '.csv', xcols, xrows) }
    ];
  };

  // ---------- ملفات وصور ----------
  E.readText = (file) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => no(r.error); r.readAsText(file, 'utf-8'); });
  // الصورة تُصغَّر قبل حفظها (تُخزن داخل قاعدة النظام) فتبقى القاعدة خفيفة.
  // الشفاف يُرسم فوق الأبيض: كانت صورة شعار شفاف تُخزَّن بخلفية سوداء
  E.readImage = (file) => new Promise((ok) => {
    const r = new FileReader();
    r.onload = () => { const img = new Image(); img.onload = () => { const s = Math.min(1, 360 / Math.max(img.width, img.height, 1)); const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(img.width * s)); c.height = Math.max(1, Math.round(img.height * s)); const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height); ok(c.toDataURL('image/jpeg', 0.82)); }; img.onerror = () => ok(null); img.src = r.result; };
    r.onerror = () => ok(null);
    r.readAsDataURL(file);
  });
  // اختيار ملف: يعيد الملف أو null
  E.chooseFile = (accept) => new Promise((ok) => { const i = document.createElement('input'); i.type = 'file'; i.accept = accept || ''; i.onchange = () => ok(i.files[0] || null); i.oncancel = () => ok(null); i.click(); });
})();

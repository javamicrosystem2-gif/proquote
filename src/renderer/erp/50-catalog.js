// الأصناف: دليل مشترك لكل الفروع — بحث وفلاتر، نموذج بحقول ديناميكية من مهنة
// القسم المفتوح (لم يعد يُختار مع كل صنف: القسم وحده يحدد الحقول الإضافية)،
// نوع الصنف (يُباع كما هو · يُحضَّر من وصفة · مكوّن) يضبط تتبع المخزون، وكود الفاتورة
// الإلكترونية، باركودات ووحدات متعددة، صورة، ملصق باركود، استيراد (CSV أو من
// «الأصناف» الحالية) وتصدير، ونسخ المقاس واللون، ونقل أصناف إلى قسم آخر.
// كل قسم يرى أصنافه وتصنيفاته فقط.
(function () {
  const E = window.PQERP;
  E.screens = E.screens || {};
  // تصنيفات قواعد بيانات المنتجات المفتوحة (Open Facts) بأسمائها العربية الشائعة: عند مسح منتج جديد
  // يُختار منها التصنيف الموجود فعلاً في القسم بالاسم نفسه، وإلا يُترك التصنيف فارغاً
  const OFF_CATS = { 'beverages': 'مشروبات', 'waters': 'مياه', 'sodas': 'مشروبات غازية', 'juices': 'عصائر', 'dairies': 'ألبان وأجبان', 'milks': 'ألبان', 'cheeses': 'أجبان', 'yogurts': 'زبادي',
    'biscuits': 'بسكويت', 'cookies': 'بسكويت', 'chocolates': 'شوكولاتة', 'candies': 'حلويات', 'sweets': 'حلويات', 'snacks': 'وجبات خفيفة', 'chips': 'شيبسي', 'breads': 'خبز', 'bakery': 'مخبوزات',
    'meats': 'لحوم', 'fishes': 'أسماك', 'fruits': 'فواكه', 'vegetables': 'خضروات', 'coffees': 'قهوة', 'teas': 'شاي', 'spices': 'توابل', 'oils': 'زيوت', 'rices': 'أرز', 'pastas': 'مكرونة', 'sauces': 'صلصات',
    'ice-creams': 'آيس كريم', 'cleaning-products': 'منظفات', 'cosmetics': 'مستحضرات تجميل', 'hygiene': 'عناية شخصية', 'baby-foods': 'أغذية أطفال', 'frozen-foods': 'أغذية مجمدة', 'cereals': 'حبوب' };
  const blank = () => ({ id: null, name: '', sku: '', barcode: '', category_id: '', business_type: E.S.profId, unit: 'قطعة', cost: 0, price: 0, tax_rate: '', min_stock: 0,
    track_stock: 1, use_batches: '', active: 1, image: '', attrs: {}, barcodes: [], units: [], kind: 'sold', einvoice_code: '' });
  // قارئ كاميرا الماسح الجاري — خارج بيانات Vue: كائن المكتبة لا يُجعل تفاعلياً (فكانت مقارنته بنفسه تخطئ فيُطفئ الكاميرا فور تشغيلها)
  let camReader = null;
  E.screens.catalog = {
    data: () => ({ q: '', cat: '', act: 0, page: 1, limit: 40, res: { rows: [], total: 0 }, cats: [], m: null, cm: null, newCat: '', editCat: null,
      imp: null, vm: null, bc: '', um: { name: '', factor: '', price: '' }, stations: [], mv: null, gen: null, scan: null, _genSeq: 0 }),
    computed: {
      ro() { return E.S.session.readOnly || !E.can().catalog; },
      defs() { return this.m ? ((E.prof(this.m.business_type) || {}).fields || {}).product || [] : []; },
      hasVariants() { const p = E.profNow(); return !!(p && p.flags.variants); },
      hasRecipes() { const p = E.profNow(); return !!(p && p.flags && p.flags.recipes); },
      // في أقسام المطاعم يُربط كل تصنيف بقسم مطبخ فتُرسل طلبات أصنافه إلى شاشته
      hasTables() { const p = E.profNow(); return !!(p && p.flags && p.flags.tables); },
      attrDefs() { const d = {}, p = E.profNow(); for (const f of ((p && p.fields.product) || [])) d[f.key] = f.label; return d; }
    },
    watch: { q() { this.page = 1; this.list(); }, cat() { this.page = 1; this.list(); }, act() { this.page = 1; this.list(); }, 'E.S.branchId': 'list' },
    mounted() { this.list(); this.loadCats(); this.loadStations(); },
    beforeUnmount() { this.camStop(); },
    methods: {
      t(s) { return E.t(s); },
      async list() { this.res = (await E.run(() => E.call('catalog.list', { q: this.q, category_id: this.cat, active_only: this.act, branch_id: E.S.branchId, business_type: E.S.profId, page: this.page, limit: this.limit }))) || { rows: [], total: 0 }; },
      async loadCats() { this.cats = (await E.run(() => E.call('catalog.categories', { business_type: E.S.profId }))) || []; },
      async loadStations() { if (!this.hasTables) return; this.stations = (await E.run(() => E.call('stations.list'))) || []; },
      stationName(id) { const s = this.stations.find(x => x.id === id); return s ? s.name : ''; },
      async setStation(c) { const r = await E.run(() => E.call('catalog.categorySave', { id: c.id, name: c.name, business_type: E.S.profId, station_id: c.station_id || null })); if (r) E.toast('صُنّف «' + c.name + '» إلى ' + (c.station_id ? this.stationName(c.station_id) : 'بلا قسم مطبخ')); },
      attrTxt(p) { if (!p.attrs) return ''; const a = this.attrDefs, out = []; for (const k in p.attrs) if (p.attrs[k] !== '' && p.attrs[k] != null) out.push((a[k] || k) + ': ' + p.attrs[k]); return out.join(' · '); },
      async edit(p) {
        if (p) { const r = await E.run(() => E.call('catalog.get', { id: p.id, branch_id: E.S.branchId })); if (!r) return; this.m = Object.assign(blank(), r, { kind: r.kind || 'sold', attrs: Object.assign({}, r.attrs || {}), barcodes: (r.barcodes || []).map(b => b.barcode).filter(x => x !== r.barcode), units: (r.units || []).map(u => ({ name: u.name, factor: u.factor, price: u.price == null ? '' : u.price })) }); }
        else this.m = blank();
      },
      // نوع الصنف يضبط تتبع المخزون: «يُحضَّر» تُخصم مكونات وصفته لا هو، و«مكوّن» يُتابع مخزونه
      setKind() { const m = this.m; if (m.kind === 'made') m.track_stock = 0; else if (m.kind === 'ingredient') m.track_stock = 1; },
      addUnit() { const u = this.um; if (!u.name || !(Number(u.factor) > 0) || u.name === this.m.unit) return E.toast('أدخل اسم الوحدة ومعامل تحويل أكبر من صفر', 'er'); if (this.m.units.some(x => x.name === u.name)) return E.toast('الوحدة مكررة', 'er'); this.m.units.push({ name: u.name, factor: Number(u.factor), price: u.price === '' ? '' : Number(u.price) }); this.um = { name: '', factor: '', price: '' }; },
      addBarcode() { const c = this.bc.trim(); if (!c) return; if (c === this.m.barcode || this.m.barcodes.indexOf(c) >= 0) return E.toast(this.t('الباركود مكرر'), 'er'); this.m.barcodes.push(c); this.bc = ''; },
      async onImg(e) { const f = e.target.files[0]; if (f) this.m.image = (await E.readImage(f)) || this.m.image; e.target.value = ''; },
      async save() {
        const m = this.m;
        if (!m.name.trim()) return E.toast('اسم الصنف إلزامي', 'er');
        for (const k in m.attrs) if (m.attrs[k] === '') delete m.attrs[k];
        const r = await E.run(() => E.call('catalog.save', m));
        if (r) { E.toast(m.id ? 'تم تعديل الصنف' : 'تمت إضافة الصنف'); this.m = null; await this.loadCats(); this.list(); }
      },
      async del(p) {
        if (!(await E.confirm('حذف الصنف «' + p.name + '»؟', 'حذف صنف', 'حذف'))) return;
        const r = await E.run(() => E.call('catalog.remove', { id: p.id }));
        if (r) { E.toast('حُذف الصنف'); this.list(); }
      },
      async saveCat() {
        if (!this.newCat.trim()) return;
        const r = await E.run(() => E.call('catalog.categorySave', this.editCat ? { id: this.editCat, name: this.newCat, business_type: E.S.profId } : { name: this.newCat, business_type: E.S.profId }));
        if (r) { this.newCat = ''; this.editCat = null; await this.loadCats(); }
      },
      async delCat(c) { const r = await E.run(() => E.call('catalog.categoryRemove', { id: c.id })); if (r) { E.toast('حُذف التصنيف'); await this.loadCats(); } },
      startRename(c) { this.editCat = c.id; this.newCat = c.name; },
      async exportCsv() { await E.run(() => E.call('catalog.exportCsv', { save: true, business_type: E.S.profId })); },
      async doCsv() {
        const f = await E.chooseFile('.csv,text/csv');
        if (!f) return;
        const text = await E.readText(f);
        const r = await E.run(() => E.call('catalog.importCsv', { text, business_type: E.S.profId }));
        if (!r) return;
        this.imp = r;
        await this.loadCats(); this.list();
      },
      async importLegacy() {
        if (!(await E.confirm('استيراد أصناف «قائمة الأسعار» الحالية إلى قسم «' + ((E.profNow() || {}).name || '') + '»؟ لن تُعدّل بيانات البرنامج، والمكرر يُتخطى.', 'استيراد الأصناف'))) return;
        const r = await E.run(() => E.call('catalog.importLegacy', { business_type: E.S.profId }));
        if (r) { E.toast('استُورد ' + r.imported + ' صنفاً' + (r.skipped ? ' وتُخطي ' + r.skipped + ' مكرر' : '')); await this.loadCats(); this.list(); }
      },
      // ملصق باركود 40×30 مم باسم الصنف وسعره
      async label(p) {
        if (!p.barcode) return E.toast(this.t('لا باركود لهذا الصنف'), 'er');
        const host = document.createElement('div'); host.style.cssText = 'position:fixed;left:-9999px;top:0'; host.innerHTML = '<svg></svg>'; document.body.appendChild(host);
        let svg = '';
        try { JsBarcode(host.querySelector('svg'), p.barcode, { format: 'CODE128', height: 46, width: 1.4, displayValue: true, fontSize: 10, margin: 0 }); svg = host.querySelector('svg').outerHTML; } catch (e) { svg = ''; }
        host.remove();
        const html = '<!doctype html><html dir="rtl"><head><meta charset="utf-8"><link rel="stylesheet" href="assets/fonts/google-fonts.css"><style>@page{size:40mm 30mm;margin:0}body{font-family:Tajawal,sans-serif;margin:0;width:40mm;height:30mm;padding:1.5mm 2mm;text-align:center;direction:rtl}.n{font-size:8.5px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.p{font-size:10px;font-weight:800}.p b{font-size:13px}</style></head><body><div class="n">' + E.esc(p.name) + '</div>' + svg + '<div class="p">' + E.num(p.price) + ' <b>ج.م</b></div></body></html>';
        await E.print('label', html, { pageWmm: 40, pageHmm: 30, pageAuto: false, marginMode: 'none' });
      },
      async makeVariants() {
        const v = this.vm;
        if (!v.name.trim()) return E.toast('اسم الصنف إلزامي', 'er');
        const r = await E.run(() => E.call('catalog.variants', v));
        if (r) { E.toast('أُنشئت ' + r.made + ' نسخة'); this.vm = null; await this.loadCats(); this.list(); }
      },
      // ---------- توليد كود أو باركود تلقائي غير مكرر (أدوات نموذج الصنف) ----------
      // الكود: بادئة يختارها المستخدم + رقم متتابع بعد آخر كود قائم، والباركود: EAN-13 داخلي بعد آخر
      // رقم قائم — والقفز على كل كود مستخدم (ولو لصنف محذوف) في الخلفية (catalog.nextCode / nextBarcode)
      _genPref() { try { return JSON.parse(localStorage.getItem('pqerp:gen') || '{}') || {}; } catch (e) { return {}; } },
      openGen(kind) {
        const p = this._genPref(), sku = kind === 'sku';
        this.gen = { kind: kind, prefix: sku ? (p.prefix || '') : '', width: sku ? (p.width || 5) : 5, bc: sku ? '00' : (p.bc || '00'), value: '', busy: false };
        this.genPreview();
      },
      // يقترح الكود التالي كلما تغيّرت البادئة أو العرض، والطلب الأحدث وحده يُعتمد
      async genPreview() {
        const g = this.gen; if (!g) return;
        const seq = ++this._genSeq, sku = g.kind === 'sku';
        g.busy = true;
        const r = await E.run(() => E.call(sku ? 'catalog.nextCode' : 'catalog.nextBarcode', sku ? { prefix: g.prefix, width: g.width } : { prefix: g.bc }));
        if (this.gen !== g || seq !== this._genSeq) return;
        g.busy = false; g.value = r ? r.code : '';
        await this.$nextTick();
        const svg = this.$refs.genSvg;
        if (svg && g.value) { try { JsBarcode(svg, g.value, { format: 'EAN13', width: 2, height: 56, displayValue: true, fontSize: 13, margin: 4 }); } catch (e) {} }
      },
      genUse() {
        const g = this.gen; if (!g || !g.value) return;
        if (g.kind === 'sku') this.m.sku = g.value; else this.m.barcode = g.value;
        // تُذكر بادئة الكود وعرضه، أو بادئة الباركود — كلٌّ على حدة، فلا يمحو استخدام أحدهما ذاكرة الآخر
        const p = this._genPref();
        if (g.kind === 'sku') { p.prefix = g.prefix; p.width = g.width; } else p.bc = g.bc;
        try { localStorage.setItem('pqerp:gen', JSON.stringify(p)); } catch (e) {}
        this.gen = null;
      },

      // ---------- ماسح الباركود: بمسدس الباركود أو بالكتابة، ومن صورة، وبالكاميرا ----------
      // الموجود في القاعدة يُفتح للتعديل فلا يُضاف مكرراً. وغير الموجود تُجلب بياناته الأساسية من
      // قواعد بيانات المنتجات المفتوحة (إن سمح المستخدم — يُرسل رقم الباركود وحده) ليُفتح نموذج
      // الإضافة معبأداً بها، وإلا يُفتح بالباركود وحده. الكاميرا تُستخدم إن وُجد جهازها فقط
      _scanPref() { try { return JSON.parse(localStorage.getItem('pqerp:scan') || '{}') || {}; } catch (e) { return {}; } },
      openScan() {
        const p = this._scanPref();
        this.scan = { code: '', busy: false, hit: null, other: '', info: null, online: p.online !== false, cam: false, camAvail: null, msg: '' };
        this.camStop();
        if (navigator.mediaDevices && navigator.mediaDevices.enumerateDevices) navigator.mediaDevices.enumerateDevices().then((d) => { if (this.scan) this.scan.camAvail = d.some(x => x.kind === 'videoinput'); }, () => { if (this.scan) this.scan.camAvail = false; });
        else if (this.scan) this.scan.camAvail = false;
        this.$nextTick(() => { const el = this.$refs.scanIn; if (el) el.focus(); });
      },
      scanSave() { const s = this.scan; if (!s) return; try { localStorage.setItem('pqerp:scan', JSON.stringify({ online: !!s.online })); } catch (e) {} },
      async onScan(code) {
        const s = this.scan; if (!s || s.busy) return;
        code = String(code || '').trim(); if (!code) return;
        s.code = code; s.busy = true; s.hit = null; s.other = ''; s.info = null; s.msg = '';
        try {
          const r = await E.run(() => E.call('catalog.lookup', { code: code, business_type: E.S.profId, branch_id: E.S.branchId }));
          if (this.scan !== s) return;
          if (r && r.found) { s.hit = r; return; }
          if (r && r.otherSection) { s.other = r.otherSection; return; }
          if (!s.online) { s.msg = 'غير موجود لديك — أكمل بيانات الصنف'; return; }
          s.msg = 'غير موجود لديك — أبحث في قواعد بيانات المنتجات…';
          const info = await E.run(() => E.call('catalog.scanInfo', { code: code }));
          if (this.scan !== s) return;
          if (info && info.found) s.info = info;
          else s.msg = (info && info.reason === 'not-barcode') ? 'غير موجود لديك، وهذا ليس باركود منتج يُبحث عنه خارجياً — أكمل بيانات الصنف' : 'غير موجود لديك ولا في قواعد بيانات المنتجات — أكمل بيانات الصنف';
        } finally { if (this.scan === s) s.busy = false; }
      },
      // نموذج إضافة صنف جديد بالباركود الممسوح وبياناته إن وُجدت (والتصنيف إن طابق أحد تصنيفات القسم)
      scanAdd() {
        const s = this.scan; if (!s || this.ro) return;
        const f = s.info || {}, m = Object.assign(blank(), { barcode: s.code.trim(), name: f.name || '', image: f.image || '' });
        for (const tg of (f.categories || [])) { const nm = OFF_CATS[String(tg).replace(/^en:/, '')]; if (!nm) continue; const c = this.cats.find(x => String(x.name).trim() === nm); if (c) { m.category_id = c.id; break; } }
        this.scan = null; this.camStop(); this.m = m;
      },
      scanEdit() { const s = this.scan; if (!s || !s.hit) return; this.scan = null; this.camStop(); this.edit({ id: s.hit.id }); },
      scanClose() { this.scan = null; this.camStop(); },
      zx() { return window.ZXing || null; },
      // صيغ البيع بالتجزئة وحدها (EAN/UPC ورموز الكود الداخلي): قراءة الكاميرا تتكرر كل نصف ثانية، ومحاولة
      // كل الصيغ (مصفوفات البيانات وغيرها) أو «اقرأ أصعب» تجعل كل محاولة بلا رمز تستغرق ثانيتين فتتجمد الواجهة
      zxHints() { const Z = this.zx(), F = Z.BarcodeFormat, h = new Map(); h.set(Z.DecodeHintType.POSSIBLE_FORMATS, [F.EAN_13, F.EAN_8, F.UPC_A, F.UPC_E, F.CODE_128, F.CODE_39, F.ITF, F.CODABAR]); return h; },
      async scanFromImg(e) {
        const f = e.target.files && e.target.files[0]; e.target.value = '';
        if (!f || !this.zx()) return;
        const s = this.scan; if (!s) return;
        s.busy = true;
        try {
          const url = await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => ok(''); r.readAsDataURL(f); });
          const code = url ? await this.decodeImg(url) : '';
          if (this.scan !== s) return;
          s.busy = false;
          if (code) this.onScan(code); else E.toast(this.t('لم أقرأ باركوداً في الصورة — قرّب من الباركود وجرّب صورة أوضح'), 'er');
        } finally { if (this.scan === s) s.busy = false; }
      },
      // قراءة باركود من صورة: الصورة كلها مصغّرة، فإن لم يُقرأ فوسطها بدقة أعلى (صور الهاتف)
      decodeImg(url) {
        return new Promise((ok) => {
          try {
            const im = new Image();
            im.onload = async () => {
              try {
                const w = im.naturalWidth || im.width, h = im.naturalHeight || im.height;
                for (const c of [[0, 0, w, h], [w * 0.2, h * 0.2, w * 0.6, h * 0.6]]) {
                  const s = Math.min(1, 1600 / Math.max(c[2], c[3])), cv = document.createElement('canvas');
                  cv.width = Math.max(1, Math.round(c[2] * s)); cv.height = Math.max(1, Math.round(c[3] * s));
                  cv.getContext('2d').drawImage(im, c[0], c[1], c[2], c[3], 0, 0, cv.width, cv.height);
                  try { const r = await new (this.zx().BrowserMultiFormatReader)(this.zxHints()).decodeFromImageUrl(cv.toDataURL('image/jpeg', 0.92)); if (r) return ok(r.getText()); } catch (e2) {}
                }
                ok('');
              } catch (e) { ok(''); }
            };
            im.onerror = () => ok(''); im.src = url;
          } catch (e) { ok(''); }
        });
      },
      async camToggle() {
        const s = this.scan; if (!s) return;
        if (s.cam) return this.camStop();
        if (!this.zx()) return E.toast(this.t('مكتبة قراءة الباركود غير محمّلة'), 'er');
        let rd = null;
        try {
          s.cam = true;
          await this.$nextTick();
          const v = this.$refs.scanCam; if (!v) { s.cam = false; return; }
          // القارئ نفسه يُحفظ ليُوقف (reset): الإصدار 0.23 من المكتبة لا يعيد مقبض إيقاف من هذه الدعوة،
          // فبلا reset تبقى حلقة القراءة تعمل على الفيديو والكاميرا مفتوحة بعد إغلاق الماسح
          rd = new (this.zx().BrowserMultiFormatReader)(this.zxHints());
          camReader = rd;
          await rd.decodeFromConstraints({ video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } } }, v, (res) => {
            if (res && this.scan && !this.scan.busy && camReader === rd) { const code = res.getText(); this.camStop(); this.onScan(code); }
          });
          // أُغلق الماسح أثناء بدء الكاميرا: reset السابق سبق انطلاق الحلقة، فيُعاد بعدها
          if (camReader !== rd) { try { rd.reset(); } catch (e) {} }
        } catch (e) {
          if (camReader !== rd) return; // أُغلق الماسح أثناء بدء الكاميرا: لا رسالة ولا كاميرا
          this.camStop();
          E.toast(this.t(e && e.name === 'NotAllowedError' ? 'الوصول إلى الكاميرا مرفوض من النظام' : e && e.name === 'NotFoundError' ? 'لا توجد كاميرا على هذا الجهاز' : 'تعذر تشغيل الكاميرا — استخدم صورة أو مسدس الباركود'), 'er');
        }
      },
      camStop() {
        const rd = camReader; camReader = null;
        if (rd) { try { rd.reset(); } catch (e) {} } // يوقف الحلقة ومسار الفيديو (الكاميرا مطفأة فعلاً)
        if (this.scan) this.scan.cam = false;
      },

      // ---------- نقل أصناف إلى قسم آخر (ما استُورد قبل اختيار القسم أو أُدخل في قسم خطأ) ----------
      openMove() { this.mv = { q: '', hits: [], picked: [], to: '' }; },
      async mvSearch() { const q = this.mv.q.trim(); if (!q) return; const l = await E.run(() => E.call('catalog.list', { q, limit: 12, business_type: E.S.profId })); if (l) this.mv.hits = (l.rows || []).filter(p => !this.mv.picked.some(x => x.id === p.id)); },
      mvPick(p) { this.mv.picked.push({ id: p.id, name: p.name }); this.mv.hits = this.mv.hits.filter(x => x.id !== p.id); },
      async mvGo() {
        const v = this.mv;
        if (!v.picked.length) return E.toast('اختر أصنافاً تنقلها', 'er');
        if (!v.to) return E.toast('اختر القسم الهدف', 'er');
        if (!(await E.confirm('نقل ' + v.picked.length + ' صنفاً إلى قسم «' + ((E.prof(v.to) || {}).name || v.to) + '»؟ تظهر بعدها في القسم الهدف وحده.', 'نقل إلى قسم', 'نقل'))) return;
        const r = await E.run(() => E.call('catalog.moveSection', { ids: v.picked.map(x => x.id), to: v.to }));
        if (r) { E.toast('نُقل ' + (r.moved != null ? r.moved : v.picked.length) + ' صنفاً'); this.mv = null; await this.loadCats(); this.list(); }
      }
    },
    template: `<div>
      <div class="pqe-bar">
        <span class="grow" style="position:relative;display:block"><i class="fas fa-search muted" style="position:absolute;right:11px;top:50%;transform:translateY(-50%)"></i><input class="qi" style="width:100%;padding-right:32px" v-model="q" :placeholder="t('بحث بالاسم أو الكود أو الباركود')"></span>
        <select class="qi" v-model="cat" style="min-width:140px"><option value="">{{ t('كل التصنيفات') }}</option><option v-for="c in cats" :key="c.id" :value="c.id">{{ c.name }} ({{ c.n }})</option></select>
        <select class="qi" v-model="act" style="width:130px"><option :value="0">{{ t('الكل') }}</option><option :value="1">{{ t('نشط') }} {{ t('فقط') }}</option></select>
        <button class="qb" v-if="!ro" @click="cm = true"><i class="fas fa-folder-tree"></i> {{ t('التصنيفات') }}</button>
        <button class="qb" v-if="!ro" @click="edit(null)"><i class="fas fa-plus"></i> {{ t('إضافة صنف') }}</button>
        <button class="qb" @click="openScan"><i class="fas fa-barcode"></i> {{ t('مسح باركود') }}</button>
        <button class="qb" v-if="!ro && hasVariants" @click="vm = { name: '', sku: '', category_id: '', business_type: E.S.profId, unit: 'قطعة', cost: 0, price: 0, sizes: '', colors: '' }"><i class="fas fa-shirt"></i> {{ t('نسخ مقاس/لون') }}</button>
        <button class="qb" v-if="!ro" @click="doCsv"><i class="fas fa-file-import"></i> {{ t('استيراد CSV') }}</button>
        <button class="qb" v-if="!ro" @click="importLegacy"><i class="fas fa-arrow-down-wide-short"></i> {{ t('من الأصناف الحالية') }}</button>
        <button class="qb" v-if="!ro" @click="exportCsv"><i class="fas fa-file-export"></i> {{ t('تصدير CSV') }}</button>
        <button class="qb" v-if="!ro && E.enabledProfs().length > 1" @click="openMove" :title="t('ما استُورد قبل اختيار القسم أو أُدخل في قسم خطأ')"><i class="fas fa-arrow-right-arrow-left"></i> {{ t('نقل إلى قسم آخر') }}</button>
      </div>
      <div class="tbw"><table class="qt"><thead><tr><th style="width:46px"></th><th>{{ t('الصنف') }}</th><th>{{ t('الكود') }}</th><th>{{ t('الباركود') }}</th><th>{{ t('التصنيف') }}</th><th>{{ t('الوحدة') }}</th><th class="n">{{ t('التكلفة') }}</th><th class="n">{{ t('السعر') }}</th><th class="n">{{ t('الرصيد') }}</th><th></th><th v-if="!ro"></th></tr></thead>
        <tbody><tr v-for="p in res.rows" :key="p.id" :class="{ off: !p.active }">
          <td><ui-thumb :src="p.image_thumb"></ui-thumb></td>
          <td><div class="b">{{ p.name }}</div><div class="muted sm" v-if="attrTxt(p)">{{ attrTxt(p) }}</div><div class="gap" style="margin-top:3px"><span class="tag info" v-if="p.kind && p.kind !== 'sold'">{{ t(p.kindLabel) }}</span><span class="tag ok" v-if="p.has_recipe">{{ t('له وصفة') }}</span><span class="tag" v-if="p.use_batches">{{ t('تشغيلات وصلاحية') }}</span><span class="tag" v-if="p.sell_by === 2">{{ t('بالوزن') }}</span><span class="tag" v-if="!p.track_stock">{{ t('بلا مخزون') }}</span><span class="tag" v-if="p.units && p.units.length">{{ p.units.length }} {{ t('وحدة') }}</span></div></td>
          <td class="n muted">{{ p.sku }}</td><td class="n muted">{{ p.barcode }}</td><td>{{ p.category_name }}</td><td>{{ p.unit }}</td>
          <td class="n">{{ E.money(p.cost) }}</td><td class="n b">{{ E.money(p.price) }}</td>
          <td class="n"><b :class="p.qty <= p.min_stock ? 'red' : ''">{{ E.num(p.qty) }}</b> <span class="muted sm">{{ p.unit }}</span></td>
          <td><span class="tag" :class="p.active ? 'ok' : 'bad'">{{ p.active ? t('نشط') : t('موقوف') }}</span></td>
          <td class="now"><button class="qb xs" @click="label(p)" :title="t('طباعة ملصق')"><i class="fas fa-barcode"></i></button></td>
          <td class="now" v-if="!ro"><button class="qb xs" @click="edit(p)">{{ t('تعديل') }}</button> <button class="qb xs d" @click="del(p)">{{ t('حذف') }}</button></td></tr></tbody></table>
        <ui-empty v-if="!res.rows.length" :msg="t('لا أصناف بعد — أضف صنفاً أو استورد من الأصناف الحالية')"></ui-empty>
        <ui-pager :page="page" :total="res.total" :limit="limit" @go="page = $event; list()"></ui-pager></div>

      <ui-modal v-if="m" :title="m.id ? t('تعديل صنف') : t('إضافة صنف')" width="860px" @close="m = null">
        <div class="note" style="margin:-4px 0 8px"><i class="fas fa-tags" style="color:var(--acc);margin-left:5px"></i>{{ t('القسم') }}: <b>{{ t((E.prof(m.business_type) || {}).name) }}</b> — {{ t('يحدد الحقول الإضافية أدناه تلقائياً') }}</div>
        <div class="fm"><div class="row">
          <div class="c2" style="text-align:center"><label class="qk">{{ t('الصورة') }}</label><ui-thumb :src="m.image" style="width:74px;height:74px"></ui-thumb><div style="margin-top:5px"><label class="qb xs" style="cursor:pointer"><i class="fas fa-camera"></i> {{ t('اختيار') }}<input type="file" accept="image/*" style="display:none" @change="onImg"></label> <button class="qb xs" v-if="m.image" @click="m.image = ''"><i class="fas fa-times"></i></button></div></div>
          <div class="c10"><label class="qk">{{ t('اسم الصنف') }} <b>*</b></label><input class="qi" v-model="m.name" maxlength="200"></div>
          <div class="c3"><label class="qk">{{ t('الكود') }}</label><div class="gap"><input class="qi" v-model="m.sku" maxlength="80" style="flex:1;min-width:0"><button class="qb sm" @click="openGen('sku')" :title="t('توليد كود تلقائي غير مكرر')"><i class="fas fa-wand-magic-sparkles"></i></button></div></div>
          <div class="c3"><label class="qk">{{ t('الباركود') }}</label><div class="gap"><input class="qi" v-model="m.barcode" maxlength="80" style="flex:1;min-width:0"><button class="qb sm" @click="openGen('bc')" :title="t('توليد باركود تلقائي غير مكرر')"><i class="fas fa-barcode"></i></button></div></div>
          <div class="c6"><label class="qk">{{ t('التصنيف') }}</label><select class="qi" v-model="m.category_id"><option value="">{{ t('بدون') }}</option><option v-for="c in cats" :key="c.id" :value="c.id">{{ c.name }}</option></select></div>
          <div class="c2"><label class="qk">{{ t('الوحدة') }}</label><input class="qi" v-model="m.unit" maxlength="30"></div>
          <div class="c2"><label class="qk">{{ t('التكلفة') }}</label><input class="qi" type="number" min="0" step="any" v-model.number="m.cost"></div>
          <div class="c2"><label class="qk">{{ t('سعر البيع') }}</label><input class="qi" type="number" min="0" step="any" v-model.number="m.price"></div>
          <div class="c2"><label class="qk">{{ t('الضريبة') }} %</label><input class="qi" type="number" min="0" max="100" step="any" v-model.number="m.tax_rate" :placeholder="t('الافتراضي')"></div>
          <div class="c2"><label class="qk">{{ t('الحد الأدنى') }}</label><input class="qi" type="number" min="0" step="any" v-model.number="m.min_stock"></div>
          <div class="c2" style="display:flex;flex-direction:column;gap:6px;justify-content:flex-end"><label class="qck"><input type="checkbox" v-model="m.active" :true-value="1" :false-value="0">{{ t('نشط') }}</label><label class="qck" :title="m.kind === 'made' ? t('يُحضَّر من وصفة: تُخصم مكونات وصفته مع البيع لا هو من مخزونه') : ''"><input type="checkbox" v-model="m.track_stock" :true-value="1" :false-value="0" :disabled="m.kind !== 'sold'">{{ t('يتتبع المخزون') }}</label><label class="qck"><input type="checkbox" v-model="m.use_batches" true-value="1" false-value="">{{ t('تشغيلات وصلاحية') }}</label></div>
          <div class="c6" v-if="hasRecipes"><label class="qk">{{ t('نوع الصنف') }}</label><select class="qi" v-model="m.kind" @change="setKind"><option value="sold">{{ t('يُباع كما هو') }}</option><option value="made">{{ t('يُحضَّر من وصفة') }}</option><option value="ingredient">{{ t('مكوّن خام') }}</option></select>
            <div class="muted sm" style="margin-top:3px">{{ m.kind === 'made' ? t('تُخصم مكونات وصفته مع البيع لا هو — أضف وصفته من «الوصفات والمنيو»') : (m.kind === 'ingredient' ? t('يدخل في وصفات الأصناف ويُتابع مخزونه') : t('يُخصم من مخزونه هو مع البيع')) }}</div></div>
          <div class="c6"><label class="qk">{{ t('كود الصنف للفاتورة الإلكترونية') }} — {{ t('اختياري') }}</label><input class="qi" v-model="m.einvoice_code" maxlength="60" :placeholder="t('كما في منظومة الضرائب')"></div>
          <div class="c12"><label class="qk">{{ t('حقول إضافية') }} <span class="muted">— {{ t((E.prof(m.business_type) || {}).name) }}</span></label><ui-dyn :defs="defs" v-model="m.attrs"></ui-dyn></div>
          <div class="c12"><label class="qk">{{ t('باركودات إضافية') }}</label>
            <div class="gap"><input class="qi" v-model="bc" maxlength="80" :placeholder="t('باركود')" @keyup.enter="addBarcode"><button class="qb sm" @click="addBarcode"><i class="fas fa-plus"></i></button>
              <span class="tag" v-for="(c, i) in m.barcodes" :key="c">{{ c }} <i class="fas fa-times" style="cursor:pointer;margin-right:4px" @click="m.barcodes.splice(i, 1)"></i></span></div></div>
          <div class="c12"><label class="qk">{{ t('وحدات بيع أخرى') }} — {{ t('مثال: كرتون = 12 قطعة بسعر خاص') }}</label>
            <div class="gap"><input class="qi" v-model="um.name" :placeholder="t('اسم الوحدة')" style="width:130px"><input class="qi" type="number" min="0" step="any" v-model="um.factor" :placeholder="t('كم قطعة')" style="width:100px"><input class="qi" type="number" min="0" step="any" v-model="um.price" :placeholder="t('سعرها (اختياري)')" style="width:150px"><button class="qb sm" @click="addUnit"><i class="fas fa-plus"></i> {{ t('إضافة') }}</button></div>
            <div class="gap" style="margin-top:6px"><span class="tag info" v-for="(u, i) in m.units" :key="u.name">1 {{ u.name }} = {{ u.factor }} {{ m.unit }}<template v-if="u.price !== ''"> · {{ E.money(u.price) }}</template> <i class="fas fa-times" style="cursor:pointer;margin-right:4px" @click="m.units.splice(i, 1)"></i></span></div></div>
        </div></div>
        <template #f><button class="qb p" @click="save"><i class="fas fa-check"></i> {{ t('حفظ') }}</button><button class="qb" @click="m = null">{{ t('إلغاء') }}</button></template>
      </ui-modal>

      <ui-modal v-if="cm" :title="t('التصنيفات')" width="480px" @close="cm = false">
        <div class="gap"><input class="qi" style="flex:1" v-model="newCat" :placeholder="t('تصنيف جديد')" @keyup.enter="saveCat"><button class="qb p" @click="saveCat"><i class="fas fa-check"></i> {{ editCat ? t('حفظ') : t('إضافة') }}</button></div>
        <div class="tbw" style="margin-top:10px"><table class="qt"><tbody><tr v-for="c in cats" :key="c.id"><td class="b">{{ c.name }}</td><td class="muted sm">{{ c.n }} {{ t('صنف') }}</td>
            <td v-if="hasTables" style="min-width:170px"><select class="qi" v-model="c.station_id" @change="setStation(c)" style="padding:3px 8px;font-size:12px"><option value="">{{ t('بلا قسم مطبخ') }}</option><option v-for="s in stations" :key="s.id" :value="s.id">{{ s.name }}</option></select></td>
            <td class="now"><button class="qb xs" @click="startRename(c)"><i class="fas fa-pen"></i></button> <button class="qb xs d" @click="delCat(c)"><i class="fas fa-trash"></i></button></td></tr></tbody></table><ui-empty v-if="!cats.length"></ui-empty></div>
        <div class="note" v-if="hasTables" style="margin-top:6px">{{ t('قسم المطبخ: طلبات أصناف كل تصنيف تظهر على شاشة قسمة المربوط به. تدير الأقسام من «الطاولات والطلبات».') }}</div>
      </ui-modal>

      <ui-modal v-if="mv" :title="t('نقل إلى قسم آخر')" width="640px" @close="mv = null">
        <div class="note" style="margin-bottom:8px">{{ t('لكل قسم أصنافه وحدها. ما أُدخل في قسم خطأ أو استُورد قبل اختيار القسم يُنقل من هنا — تصنيفه يُطابق بالاسم في القسم الهدف أو يُنشأ فيه.') }}</div>
        <div class="fm"><div class="row">
          <div class="c12"><div class="pos-search"><input class="qi" v-model="mv.q" :placeholder="t('ابحث عن صنف في هذا القسم ثم Enter')" @keyup.enter="mvSearch"><button class="qb" @click="mvSearch"><i class="fas fa-search"></i></button></div>
            <div class="gap" style="margin-top:6px" v-if="mv.hits.length"><button class="qb sm" v-for="p in mv.hits" :key="p.id" @click="mvPick(p)">{{ p.name }} <span class="muted">{{ p.sku }}</span></button></div></div>
          <div class="c12"><div class="gap"><span class="pqe-chip" v-for="(p, i) in mv.picked" :key="p.id">{{ p.name }} <i class="fas fa-times" style="cursor:pointer;margin-right:4px" @click="mv.picked.splice(i, 1)"></i></span></div></div>
          <div class="c12"><label class="qk">{{ t('القسم الهدف') }} <b>*</b></label><select class="qi" v-model="mv.to"><option value="">{{ t('اختر') }}</option><option v-for="p in E.enabledProfs().filter(x => x.id !== E.S.profId)" :key="p.id" :value="p.id">{{ t(p.name) }}</option></select></div>
        </div></div>
        <template #f><button class="qb p" @click="mvGo" :disabled="!mv.picked.length || !mv.to"><i class="fas fa-check"></i> {{ t('نقل') }} ({{ mv.picked.length }})</button><button class="qb" @click="mv = null">{{ t('إلغاء') }}</button></template>
      </ui-modal>

      <ui-modal v-if="vm" :title="t('نسخ المقاس واللون')" width="620px" @close="vm = null">
        <div class="note" style="margin-bottom:10px">{{ t('يُنشأ صنف قائم بذاته لكل تركيبة (بالاسم والمقاس واللون في حقوله).') }}</div>
        <div class="fm"><div class="row">
          <div class="c6"><label class="qk">{{ t('اسم الصنف') }} <b>*</b></label><input class="qi" v-model="vm.name" :placeholder="t('قميص قطني')"></div>
          <div class="c3"><label class="qk">{{ t('الكود') }} ({{ t('بادئة') }})</label><input class="qi" v-model="vm.sku"></div>
          <div class="c3"><label class="qk">{{ t('التصنيف') }}</label><select class="qi" v-model="vm.category_id"><option value="">{{ t('بدون') }}</option><option v-for="c in cats" :key="c.id" :value="c.id">{{ c.name }}</option></select></div>
          <div class="c6"><label class="qk">{{ t('المقاسات') }} — {{ t('بفاصلة') }}</label><input class="qi" v-model="vm.sizes" placeholder="S, M, L, XL"></div>
          <div class="c6"><label class="qk">{{ t('الألوان') }} — {{ t('بفاصلة') }}</label><input class="qi" v-model="vm.colors" :placeholder="t('أبيض, أسود, أزرق')"></div>
          <div class="c2"><label class="qk">{{ t('الوحدة') }}</label><input class="qi" v-model="vm.unit"></div>
          <div class="c2"><label class="qk">{{ t('التكلفة') }}</label><input class="qi" type="number" min="0" step="any" v-model.number="vm.cost"></div>
          <div class="c3"><label class="qk">{{ t('سعر البيع') }}</label><input class="qi" type="number" min="0" step="any" v-model.number="vm.price"></div>
          <div class="c5"><label class="qk">{{ t('سيُنشأ') }}</label><div class="b acc">{{ vm.name ? vm.name : '…' }} × {{ Math.max(1, vm.sizes.split(/[،,]/).filter(x => x.trim()).length) * Math.max(1, vm.colors.split(/[،,]/).filter(x => x.trim()).length) }} {{ t('نسخة') }}</div></div>
        </div></div>
        <template #f><button class="qb p" @click="makeVariants"><i class="fas fa-check"></i> {{ t('إنشاء') }}</button><button class="qb" @click="vm = null">{{ t('إلغاء') }}</button></template>
      </ui-modal>

      <ui-modal v-if="gen" :title="gen.kind === 'sku' ? t('توليد كود للصنف') : t('توليد باركود للصنف')" width="460px" @close="gen = null">
        <div class="note">{{ gen.kind === 'sku' ? t('الكود = بادئة تحددها + رقم متتابع. يبدأ بعد آخر كود قائم بهذه البادئة ويتخطى أي كود مستخدم — ولو لصنف محذوف — فلا يتكرر.') : t('باركود داخلي بصيغة EAN-13 برقم تحققي صحيح، يبدأ بـ 2 (نطاق المتجر) فلا يتعارض مع باركودات المصنعين، ويتخطى أي باركود مستخدم — ولو لصنف محذوف.') }}</div>
        <div class="fm"><div class="row">
          <template v-if="gen.kind === 'sku'">
            <div class="c8"><label class="qk">{{ t('البادئة') }} — {{ t('اختياري') }}</label><input class="qi" v-model="gen.prefix" maxlength="30" :placeholder="t('مثال: PRD-')" @input="genPreview" style="direction:ltr;text-align:left"></div>
            <div class="c4"><label class="qk">{{ t('عدد الأرقام') }}</label><select class="qi" v-model.number="gen.width" @change="genPreview"><option :value="4">4</option><option :value="5">5</option><option :value="6">6</option><option :value="7">7</option></select></div>
          </template>
          <div v-else class="c12"><label class="qk">{{ t('بادئة داخلية') }} — {{ t('رقمان تختارهما لمتجرك') }}</label><input class="qi" v-model="gen.bc" maxlength="2" inputmode="numeric" @input="genPreview" style="direction:ltr;text-align:left"></div>
          <div class="c12"><label class="qk">{{ gen.kind === 'sku' ? t('الكود المقترح') : t('الباركود المقترح') }}</label>
            <div class="gen-val" style="direction:ltr;text-align:center;font-size:22px;font-weight:800;letter-spacing:1px;padding:8px;border:1px solid var(--brd);border-radius:8px;min-height:40px">{{ gen.value || '…' }}</div>
            <svg v-if="gen.kind !== 'sku'" ref="genSvg" style="width:100%;max-width:300px;display:block;margin:10px auto 0"></svg></div>
        </div></div>
        <template #f><button class="qb p" :disabled="!gen.value || gen.busy" @click="genUse"><i class="fas fa-check"></i> {{ t('استخدام') }}</button><button class="qb" @click="genPreview" :disabled="gen.busy"><i class="fas fa-rotate"></i> {{ t('آخر') }}</button><button class="qb" @click="gen = null">{{ t('إلغاء') }}</button></template>
      </ui-modal>

      <ui-modal v-if="scan" :title="t('مسح باركود')" width="580px" @close="scanClose">
        <div class="note"><i class="fas fa-barcode" style="color:var(--acc);margin-left:5px"></i>{{ t('امسح الباركود بالمسدس أو اكتبه ثم Enter. الصنف الموجود يُفتح للتعديل، وغير الموجود تُجلب بياناته الأساسية إن وجدت في قواعد بيانات المنتجات المفتوحة.') }}</div>
        <div class="gap" style="margin-top:10px"><input ref="scanIn" class="qi scan-in" v-model="scan.code" style="flex:1;min-width:0;font-size:16px;direction:ltr;text-align:center" :placeholder="t('امسح أو اكتب الباركود / الكود')" @keyup.enter="onScan(scan.code)" :disabled="scan.busy"><button class="qb p" @click="onScan(scan.code)" :disabled="scan.busy" :title="t('بحث')"><i class="fas fa-search"></i></button>
          <label class="qb" style="cursor:pointer" :title="t('صورة فيها الباركود (من الهاتف)')"><i class="fas fa-image"></i> {{ t('من صورة') }}<input type="file" accept="image/*" class="scan-file" style="display:none" @change="scanFromImg"></label>
          <button v-if="scan.camAvail" class="qb" @click="camToggle"><i class="fas fa-camera"></i> {{ scan.cam ? t('إيقاف الكاميرا') : t('كاميرا') }}</button></div>
        <video v-if="scan.cam" ref="scanCam" playsinline muted autoplay style="width:100%;max-height:260px;margin-top:8px;border-radius:8px;background:#000;display:block"></video>
        <label class="qck" style="margin-top:8px"><input type="checkbox" v-model="scan.online" @change="scanSave"> {{ t('إن لم يوجد لديك: ابحث في قواعد بيانات المنتجات المفتوحة (يُرسل رقم الباركود فقط)') }}</label>
        <div class="scan-res" style="margin-top:10px">
          <div v-if="scan.busy" class="muted"><i class="fas fa-spinner fa-spin"></i> {{ t('جارٍ البحث…') }}</div>
          <template v-else-if="scan.hit"><div class="note" style="background:rgba(0,212,170,.12)"><i class="fas fa-circle-check" style="color:var(--acc)"></i> {{ t('موجود لديك') }}: <b>{{ scan.hit.name }}</b><div class="muted sm" style="margin-top:4px">{{ t('الكود') }} {{ scan.hit.sku || '—' }} · {{ t('الباركود') }} {{ scan.hit.barcode || '—' }} · {{ t('السعر') }} {{ E.money(scan.hit.price) }} · {{ t('الرصيد') }} {{ E.num(scan.hit.qty) }}<span v-if="!scan.hit.active"> · <span class="tag bad">{{ t('موقوف') }}</span></span></div></div></template>
          <div v-else-if="scan.other" class="note" style="background:var(--yel2)"><i class="fas fa-triangle-exclamation" style="color:var(--yel)"></i> {{ t('هذا الكود لصنف في قسم آخر') }}: {{ t(scan.other) }}</div>
          <div v-else-if="scan.info" class="gap" style="align-items:flex-start"><ui-thumb :src="scan.info.image" style="width:64px;height:64px;flex:none"></ui-thumb><div style="flex:1"><div class="b">{{ scan.info.name }}</div><div class="muted sm">{{ scan.info.quantity }}<span v-if="scan.info.brand"> · {{ scan.info.brand }}</span> · {{ t('المصدر') }}: {{ scan.info.source === 'food' ? 'Open Food Facts' : scan.info.source === 'beauty' ? 'Open Beauty Facts' : scan.info.source === 'pet' ? 'Open Pet Food Facts' : 'Open Products Facts' }}</div><div class="muted sm">{{ t('السعر والتكلفة تُدخلهما أنت') }}</div></div></div>
          <div v-else-if="scan.msg" class="muted">{{ t(scan.msg) }}</div>
        </div>
        <template #f>
          <button v-if="!scan.busy && scan.hit && !ro" class="qb p" @click="scanEdit"><i class="fas fa-pen"></i> {{ t('تعديل الصنف') }}</button>
          <button v-else-if="!scan.busy && !scan.hit && !scan.other && scan.code.trim() && !ro" class="qb p" @click="scanAdd"><i class="fas fa-plus"></i> {{ t('إضافة كصنف جديد') }}</button>
          <button class="qb" @click="scanClose">{{ t('إغلاق') }}</button></template>
      </ui-modal>

      <ui-modal v-if="imp" :title="t('نتيجة الاستيراد')" width="440px" @close="imp = null">
        <div class="gap" style="flex-direction:column;align-items:stretch;font-size:14px"><span><i class="fas fa-circle-check acc"></i> {{ t('استُورد') }}: <b>{{ imp.imported }}</b></span><span><i class="fas fa-forward muted"></i> {{ t('تُخطي (مكرر أو ناقص)') }}: <b>{{ imp.skipped }}</b></span>
          <div class="muted sm" v-for="e in imp.errors" :key="e.row">{{ t('صف') }} {{ e.row }}: {{ e.message }}</div></div>
        <template #f><button class="qb p" @click="imp = null">{{ t('تم') }}</button></template>
      </ui-modal>
    </div>`
  };
})();

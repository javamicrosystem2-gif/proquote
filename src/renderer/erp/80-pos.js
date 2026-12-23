// الكاشير: بحث بماسح الباركود أو الاسم، شبكة أصناف بالتصنيفات، سلة بوحدات ووزن
// وخصم ضمن حد الكاشير (وفوقه بموافقة مدير)، دفع مجزأ (نقد وبطاقة ومحفظة وInstaPay
// وآجل) مع الباقي، تعليق واسترجاع، مرتجع، وردية، وإيصال — ويعمل بلا إنترنت لأن كل شيء محلي.
// وفي المطاعم: طلبات صالة (خريطة طاولات، إرسال للمطبخ، دفع كله أو مختاراً أو بالتساوي
// على عدد الأشخاص، نقل الطاولة، فاتورة مبدئية، إلغاء بسبب) وسفري وتوصيل وقائمة
// الطلبات المفتوحة — واختيار الحجم والإضافات ومكونات الوجبة وملاحظة المطبخ عند لمس الصنف.
(function () {
  const E = window.PQERP;
  E.screens = E.screens || {};
  const LIVE = ['open', 'sent', 'preparing', 'ready'];
  const ICLS = { new: 'info', preparing: 'mid', ready: 'ok', served: 'info', paid: 'ok', cancelled: 'bad' };
  E.screens.pos = {
    data: () => ({
      q: '', cat: '', cats: [], tiles: [], lines: [], customerId: '', customerName: '', custQ: '', custHits: [],
      disc: 0, note: '', attrs: {}, shift: null, heldN: 0, held: [], pay: null, heldOpen: false, ret: null, area: null, quick: null,
      lastSale: null, change: 0, mode: 'sale', sh: null, _t: null,
      // المطعم: نوع البيع الحالي والطلب المفتوح في لوحه
      otab: '', order: null, sel: [], map: null, ordersOpen: false, ordersList: [], liveN: 0, mod: null, voidM: null, rcpt: null, prev: null, splitAsk: null, cxl: null, partSale: null, dvyEdit: null, noteM: null,
      dvy: { name: '', phone: '', address: '', fee: '' }
    }),
    computed: {
      sess() { return E.S.session; },
      // فرع البيع صريح دائماً: المختار في الشريط العلوي أو من رأس شاشة الكاشير — وبلا فرع محدد لا بيع ولا تعليق ولا وردية
      br() { return E.S.branchId || (E.S.branches.length === 1 ? E.S.branches[0].id : ''); },
      // قائمة الفرع في رأس الشاشة (v-model ليطابق العرضُ الفرعَ الفعلي دائماً)
      brPick: { get() { return this.br; }, set(v) { E.setBranch(v); } },
      ro() { return !this.sess || this.sess.readOnly || !this.sess.can.sell; },
      maxDisc() { return (this.sess && this.sess.maxDiscount) || 0; },
      // خصم فوق الحد: يقبل من دور يحتاج موافقة (كاشير) ويطلب موافقة المدير عند الدفع
      overOk() { return ((this.sess && this.sess.approvable) || []).indexOf('discount') >= 0; },
      canPrice() { return !!(this.sess && this.sess.can.priceEdit); },
      canCatalog() { return !!(this.sess && this.sess.can.catalog); },
      prof() { return E.profNow(); },
      // قسم مطعم (علم الطاولات): طلبات صالة وسفري وتوصيل
      isRest() { const p = this.prof; return !!(p && p.flags && p.flags.tables); },
      saleFields() { return (this.prof && this.prof.fields.sale) || []; },
      gross() { return this.lines.reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.price) || 0), 0); },
      net() { return this.lines.reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.price) || 0) * (1 - (Number(l.discount) || 0) / 100), 0); },
      discAmt() { return Math.max(0, Math.min(Number(this.disc) || 0, this.net)); },
      // قيمة الخصم كله (على الأسطر وفي السلة): تُسجَّل في موافقة المدير بقيمتها الفعلية
      discTotal() { return Math.max(0, this.gross - this.net) + this.discAmt; },
      taxIncl() { return !!(E.S.settings && E.S.settings.tax.pricesIncludeTax); },
      taxEst() {
        if (this.taxIncl || !this.net) return 0;
        const t = this.lines.reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.price) || 0) * (1 - (Number(l.discount) || 0) / 100) * ((Number(l.tax_rate) || 0) / 100), 0);
        return t * (this.net - this.discAmt) / this.net;
      },
      total() { return Math.max(0, this.net - this.discAmt + this.taxEst); },
      fee() { return this.otab === 'delivery' ? Math.max(0, Number(this.dvy.fee) || 0) : 0; },
      count() { return this.lines.reduce((s, l) => s + (Number(l.qty) || 0), 0); },
      canShift() { return !!this.sess && !!this.sess.can.shifts; },
      shiftOpen() { return !!(this.shift && this.shift.open); },
      paidSum() { return this.pay ? this.pay.rows.reduce((s, r) => s + (Number(r.amount) || 0), 0) : 0; },
      cashPaid() { return this.pay ? this.pay.rows.filter(r => r.method === 'cash').reduce((s, r) => s + (Number(r.amount) || 0), 0) : 0; },
      // المطلوب في نافذة الدفع: الطلب (كله أو المختار أو جزء التقسيم، ورسوم التوصيل مع الدفعة الأخيرة) أو السلة
      payTotal() {
        const P = this.pay;
        if (!P) return 0;
        if (!P.order) return this.total;
        const o = this.order, all = this.ordUnpaid;
        const rows = P.ids ? all.filter(i => P.ids.indexOf(i.id) >= 0) : all;
        let sum = rows.reduce((s, i) => s + (Number(i.lineTotal) || 0), 0), last;
        if (P.split > 1) { const N = P.split; last = P.paid + 1 >= N; sum = last ? o.unpaid_total : o.unpaid_total / (N - P.paid); } // غير المدفوع هنا ما بقي بعد الأقساط المدفوعة: حصة القسم الباقية، وآخر قسم يأخذ الباقي كله
        else last = !all.some(i => rows.indexOf(i) < 0);
        if (last) sum += Number(o.delivery_fee) || 0;
        return E.num(sum);
      },
      payDiff() { return E.num(this.payTotal - this.paidSum); },
      // باقي النقدية المحتسب في نافذة الدفع (change المعهودة للعميل بعد البيع محفوظة في بيانات الشاشة)
      changeNow() { const c = Number(this.pay && this.pay.cashRec); return this.pay && this.pay.cashRec !== '' && !isNaN(c) && c > this.cashPaid ? E.num(c - this.cashPaid) : 0; },
      isCredit() { return this.pay && this.pay.rows.some(r => r.method === 'credit' && Number(r.amount) > 0); },
      // مبالغ نقدية سريعة: المبلغ بالضبط، ثم أكبر ورقة قريبة، ثم فئات شائعة
      quickCash() {
        const a = this.payTotal; if (!a) return [];
        const out = [{ k: 'exact', v: a }];
        const steps = a > 500 ? [100, 500] : a > 100 ? [50, 100] : [5, 10, 50, 100];
        for (const s of steps) { const v = Math.ceil(a / s - 1e-9) * s; if (v > a && !out.some(x => x.v === v)) out.push({ k: 'up' + s, v }); }
        for (const v of [200, 500]) if (v > a && !out.some(x => x.v === v)) out.push({ k: 'n' + v, v });
        return out.slice(0, 6);
      },
      sqm() { const a = this.area; return a ? (Number(a.w) || 0) * (Number(a.h) || 0) / 10000 : 0; },
      areaQty() { return E.num(this.sqm * (1 + (Number(this.area && this.area.waste) || 0) / 100)); },
      retTotal() { return this.ret && this.ret.ref ? this.ret.ref.items.reduce((s, i) => s + (Number(i.ret) || 0) * Number(i.unit_price), 0) : 0; },
      needShift() { return !!(E.S.settings && E.S.settings.pos.requireShift) && !this.shiftOpen && this.mode === 'sale'; },
      // ---------- لوح الطلب ----------
      ordItems() { return this.order ? (this.order.items || []).filter(i => i.status !== 'cancelled') : []; },
      ordUnpaid() { return this.ordItems.filter(i => !i.sale_id); },
      selAll() { return this.ordUnpaid.length > 0 && this.ordUnpaid.every(i => this.sel.indexOf(i.id) >= 0); },
      ordCls() { return this.order ? (this.order.status === 'ready' ? 'ok' : this.order.status === 'preparing' ? 'mid' : 'info') : ''; },
      persons: { get() { return this.order ? this.order.persons : null; }, set(v) { if (this.order) this.order.persons = v; } }
    },
    watch: {
      q() { clearTimeout(this._t); this._t = setTimeout(() => this.tilesLoad(), 220); },
      cat() { this.tilesLoad(); },
      'E.S.branchId'() { this.tilesLoad(); this.shiftLoad(); this.order = null; this.otab = ''; this.liveLoad(); },
      order(o) { this.sel = o ? (o.items || []).filter(i => i.status !== 'cancelled' && !i.sale_id).map(i => i.id) : []; this.partSale = null; }
    },
    mounted() {
      this.catsLoad(); this.tilesLoad(); this.shiftLoad(); this.liveLoad();
      this._hot = (e) => this.hot(e);
      window.addEventListener('keydown', this._hot, true);
      this._live = setInterval(() => { if (this.isRest && !this.ro) this.liveLoad(); }, 15000);
      setTimeout(() => { if (this.$refs.scan) this.$refs.scan.focus(); }, 150);
    },
    beforeUnmount() { window.removeEventListener('keydown', this._hot, true); clearTimeout(this._t); clearInterval(this._live); },
    methods: {
      t(s) { return E.t(s); },
      istCls(s) { return ICLS[s] || ''; },
      // ---------- الأصناف ----------
      async catsLoad() { this.cats = (await E.run(() => E.call('catalog.categories', { business_type: E.S.profId }))) || []; },
      async tilesLoad() {
        const r = await E.run(() => E.call('catalog.list', { q: this.q, category_id: this.cat, branch_id: this.br, active_only: 1, limit: 120, business_type: E.S.profId, with_menu: this.isRest || undefined }));
        this.tiles = (r && r.rows) || [];
      },
      // للصنف منيو (أحجام أو إضافات أو وجبة): يُختار منه عند اللمس، وسعره منه
      modsOf(p) { const m = p.menu; return m && ((m.sizes || []).length || (m.addons || []).length || (m.combo || []).length) ? m : null; },
      async withMenu(p) { if (!p.menu) p.menu = (await E.run(() => E.call('recipes.menu', { product_id: p.id }))) || {}; return p; },
      modPrice(p, m) {
        const menu = p.menu || {};
        if ((menu.combo || []).length) return Number(p.price) || 0; // الوجبة سعرها ثابت بمكوناتها
        const sz = (menu.sizes || []).find(s => s.id === m.size_id);
        let pr = Number(sz ? sz.price : p.price) || 0;
        for (const id of (m.addons || [])) { const a = (menu.addons || []).find(x => x.id === id); pr += Number(a && a.price) || 0; }
        return pr;
      },
      modNames(p, m) {
        const menu = p.menu || {};
        const sz = (menu.sizes || []).find(s => s.id === m.size_id);
        return { size_id: m.size_id || '', size_name: sz ? sz.name : '',
          addons: (m.addons || []).map(id => { const a = (menu.addons || []).find(x => x.id === id); return { id, name: a ? a.name : '' }; }),
          // مكونات الوجبة: بمعرِّفاتها (تُرسل بها إلى المطبخ والفاتورة) وأسمائها (تُعرض بها)
          combo: (m.combo || []).map(c => { const g = (menu.combo || []).find(x => x.id === c.group_id); const it = g && (g.items || []).find(x => x.product_id === c.product_id && (x.size_id || '') === (c.size_id || '')); return { group_id: c.group_id, product_id: c.product_id, size_id: c.size_id || undefined, name: it ? it.name : '', size_name: (it && it.size_name) || '' }; }),
          note: m.note || '' };
      },
      mkLine(p, qty, o) {
        o = o || {};
        const price = Number(o.price != null ? o.price : o.mods ? this.modPrice(p, o.mods) : p.price) || 0;
        const l = { product_id: p.id, name: p.name, qty: Number(qty) || 1, unit: o.unit || p.unit, base_unit: p.unit, factor: o.factor || 1, price, base_price: price, discount: 0,
          tax_rate: p.tax_rate || 0, baseUnitPrice: Number(p.price) || 0, stock: p.track_stock ? E.num(p.qty) : null, track: !!p.track_stock, units: p.units || [], area: !!o.area, attrs: o.attrs || null };
        if (o.mods) { l.mods = this.modNames(p, o.mods); if (o.note) l.mods.note = o.note; }
        return l;
      },
      isDim(p) { const pr = E.prof(p.business_type); return !!(pr && pr.flags.dimensions); },
      tile(p) {
        if (this.mode !== 'return' && this.isDim(p)) { this.area = { p, w: '', h: '', waste: 0 }; return; }
        if (this.modsOf(p)) { this.mod = p; return; }
        this.add(p, 1);
      },
      modOk(v) { const p = this.mod; this.mod = null; if (p && v) this.add(p, v.qty, { mods: v }); },
      // ملاحظة المطبخ لسطر في السلة
      editNote(l) { this.noteM = { l, note: (l.mods && l.mods.note) || '' }; },
      noteSave() { const N = this.noteM; if (!N.l.mods) N.l.mods = { size_id: '', size_name: '', addons: [], combo: [] }; N.l.mods.note = N.note.trim(); this.noteM = null; },
      add(p, qty, o) {
        if (this.ro) return;
        if (this.lastSale) this.lastSale = null;
        const l = this.mkLine(p, qty, o);
        // سطر بخياراته (حجم أو إضافات أو ملاحظة) يبقى وحده — للمطبخ والفاتورة
        if (l.mods) { this.lines.push(l); return; }
        const ex = this.lines.find(x => !x.area && !x.mods && x.product_id === l.product_id && x.unit === l.unit);
        if (ex) ex.qty = E.num(Number(ex.qty) + Number(l.qty)); else this.lines.push(l);
      },
      // ماسح الباركود يرسل الرقم ثم Enter
      async scan() {
        const code = this.q.trim();
        if (!code) return;
        const hit = await E.run(() => E.call('catalog.lookup', { code, branch_id: this.br, business_type: E.S.profId }));
        if (!hit) return;
        if (hit.otherSection) { this.q = ''; return E.toast('هذا الصنف في قسم «' + hit.otherSection + '» — بدّل إليه لبيعه', 'er'); }
        if (hit.found) {
          this.q = '';
          if (this.isRest) { await this.withMenu(hit); if (this.modsOf(hit)) { this.mod = hit; return; } }
          this.add(hit, 1); this.$refs.scan && this.$refs.scan.focus(); return;
        }
        if (this.tiles.length === 1 && this.tiles[0].barcode === code) { this.q = ''; this.add(this.tiles[0], 1); return; }
        E.toast('لا صنف بهذا الباركود', 'er');
        if (this.canCatalog) this.quick = { code, name: '', price: '' };
      },
      async quickSave() {
        const k = this.quick;
        if (!k.name.trim()) return E.toast('اكتب اسم الصنف', 'er');
        const r = await E.run(() => E.call('catalog.save', { name: k.name, barcode: k.code, unit: 'قطعة', price: Number(k.price) || 0, cost: 0, business_type: E.S.profId || undefined }));
        if (r) { E.toast('أُضيف الصنف'); this.quick = null; this.tilesLoad(); this.add(r, 1); }
      },
      areaAdd() { const a = this.area; if (!(this.areaQty > 0)) return E.toast('أدخل العرض والارتفاع', 'er'); this.add(a.p, this.areaQty, { area: true, unit: 'م²', attrs: { width: Number(a.w) || 0, height: Number(a.h) || 0 } }); this.area = null; },
      areaUnit() { const a = this.area; this.area = null; this.add(a.p, 1); },
      inc(l, d) { l.qty = E.num(Number(l.qty) + d); if (l.qty <= 0) this.lines.splice(this.lines.indexOf(l), 1); },
      baseQty(l) { return E.num(Number(l.qty) * (l.factor || 1)); },
      short(l) { return l.track && l.stock != null && this.baseQty(l) > l.stock + 1e-9; },
      // تغيير وحدة البيع: السعر من سعر الوحدة، أو سعر الوحدة الأساس × معاملها
      setUnit(l) {
        const u = l.units.find(x => x.name === l.unit);
        if (!u) { l.factor = 1; l.price = l.base_price = l.baseUnitPrice; return; }
        l.factor = u.factor;
        l.price = l.base_price = u.price != null ? Number(u.price) : E.num(l.baseUnitPrice * u.factor);
      },
      fixPrice(l) { if (!this.canPrice && Number(l.price) !== Number(l.base_price)) { l.price = l.base_price; E.toast('لا تملك صلاحية تعديل السعر', 'er'); } },
      // خصم فوق حد الدور: يُعاد إلى الحد، إلا لدور يُطلب منه موافقة المدير عند الدفع فيُقبل هنا
      clampDisc(l) {
        const m = this.maxDisc;
        if (!(Number(l.discount) > m)) return;
        if (!this.overOk) { l.discount = m; return E.toast('الحد الأقصى للخصم ' + m + '%', 'er'); }
        E.toast('خصم فوق حدك — يُنفَّذ بموافقة مدير عند الدفع', 'in');
      },
      clampOrder() { const pct = this.net > 0 ? (Number(this.disc) || 0) / this.net * 100 : 0; if (pct > this.maxDisc + 1e-9) { if (!this.overOk) { this.disc = E.num(this.net * this.maxDisc / 100); return E.toast('الحد الأقصى للخصم ' + this.maxDisc + '%', 'er'); } E.toast('خصم فوق حدك — يُنفَّذ بموافقة مدير عند الدفع', 'in'); } },
      // ---------- العميل ----------
      _ct: null,
      custSearch() { clearTimeout(this._ct); this._ct = setTimeout(async () => { const q = this.custQ.trim(); this.custHits = q ? ((await E.run(() => E.call('customers.lookup', { q }))) || []) : []; }, 200); },
      pickCust(c) { this.customerId = c.id; this.customerName = c.name; this.custQ = ''; this.custHits = []; if (this.otab === 'delivery' && !this.dvy.name.trim()) this.dvy.name = c.name; },
      custClear() { this.customerId = ''; this.customerName = ''; this.custQ = ''; this.custHits = []; },
      async quickCust() {
        const name = this.custQ.trim();
        if (!name) return E.toast('اكتب اسم العميل في خانة العميل أولاً', 'er');
        const c = await E.run(() => E.call('customers.quick', { name, business_type: E.S.profId }));
        if (c) { this.pickCust(c); E.toast('أُضيف العميل'); }
      },
      // ---------- الوردية ----------
      async shiftLoad() {
        if (!this.br) { this.shift = null; return; }
        this.shift = await E.run(() => E.call('shifts.current', { branch_id: this.br }));
        if (this.shift && this.shift.open) this.heldN = 0;
      },
      shiftAct() {
        if (!this.canShift) return;
        if (this.shiftOpen && this.shift.mine) { this.sh = { close: true, id: this.shift.shift.id, counted: '', note: '' }; }
        else if (!this.shiftOpen) this.sh = { close: false, opening: 0 };
        else E.toast('هذه وردية مستخدم آخر — يديرها المالك أو المدير', 'er');
      },
      async shSave() {
        const s = this.sh;
        const r = await E.run(() => E.call(s.close ? 'shifts.close' : 'shifts.open', s.close ? { id: s.id, counted_cash: s.counted, note: s.note } : { branch_id: this.br, opening_float: s.opening }));
        if (r) { E.toast(s.close ? 'أُغلقت الوردية' : 'فُتحت وردية جديدة'); this.sh = null; this.shiftLoad(); }
      },
      // ---------- المطعم: أنواع البيع والطلبات ----------
      async liveLoad() {
        if (!this.isRest || !this.br) { this.liveN = 0; return; }
        try { const r = await E.call('orders.list', { branch_id: this.br, business_type: E.S.profId, limit: 1 }); this.liveN = (r && r.total) || 0; } catch (_) { /* العد للشارة فقط */ }
      },
      // الانتقال من طلب أو سلة فيها أصناف لم تُرسل: تأكيد أولاً
      async leaveCurrent() {
        if (this.lines.length && (this.order || this.otab) && !(await E.confirm('في السلة أصناف لم تُرسل — تُترك عند الانتقال؟', 'تغيير الطلب', 'متابعة'))) return false;
        return true;
      },
      async directMode() { if (!(await this.leaveCurrent())) return; this.order = null; this.otab = ''; this.clearCart(); },
      async toGo(type) { if (type === this.otab) return; if (!(await this.leaveCurrent())) return; this.order = null; this.otab = type; this.clearCart(); },
      // خريطة الطاولات: طاولة حرة تفتح طلباً جديداً، وطاولة لها طلب تفتحه، وبالنقل تُنقل إليه
      async mapPick(t) {
        const mode = this.map;
        this.map = null;
        if (!t) return;
        if (mode === 'transfer') {
          const o = await E.run(() => E.call('orders.transfer', { order_id: this.order.id, table_id: t.id }));
          if (o) { this.order = o; E.toast('نُقل الطلب إلى طاولة ' + t.name); }
          return;
        }
        if (t.order_id) {
          const o = await E.run(() => E.call('orders.get', { id: t.order_id }));
          if (!o) return;
          if (!(await this.leaveCurrent())) return;
          this.order = o; this.otab = ''; this.clearCart();
          return;
        }
        if (!(await this.leaveCurrent())) return;
        const o = await E.run(() => E.call('orders.create', { branch_id: this.br, business_type: E.S.profId, type: 'dine_in', table_id: t.id, persons: t.seats || undefined }));
        if (o) { this.order = o; this.otab = ''; this.clearCart(); this.liveLoad(); }
      },
      async personsSave() { const o = await E.run(() => E.call('orders.update', { order_id: this.order.id, persons: this.order.persons || undefined })); if (o) this.order = o; },
      async openOrders() { this.ordersOpen = true; await this.ordersLoad(); },
      async ordersLoad() { const r = await E.run(() => E.call('orders.list', { branch_id: this.br || undefined, business_type: E.S.profId, limit: 200 })); if (r) { this.ordersList = r.rows; this.liveN = r.total || r.rows.length; } },
      async orderPick(row) {
        const o = await E.run(() => E.call('orders.get', { id: row.id }));
        if (!o || !(await this.leaveCurrent())) return;
        this.ordersOpen = false; this.order = o; this.otab = ''; this.clearCart();
      },
      // ما في السلة يُرسل إلى الطلب (فيظهر فوراً على شاشة المطبخ ولو كان قيد التحضير)
      async sendCart() {
        if (!this.order || !this.lines.length) return;
        const o = await E.run(() => E.call('orders.send', { id: this.order.id, items: this.itemsArg() }));
        if (o) { this.order = o; this.clearCart(); E.toast('أُرسل للمطبخ'); this.liveLoad(); }
        return !!o;
      },
      // سفري وتوصيل: الطلب يُنشأ بأصنافه (فتُرسل للمطبخ) ثم يُدفع فوراً أو لاحقاً من الطلبات المفتوحة
      toGoArgs() {
        return { branch_id: this.br, business_type: E.S.profId, type: this.otab, customer_id: this.customerId || undefined,
          customer_name: this.dvy.name.trim() || this.customerName || undefined, customer_phone: this.dvy.phone.trim() || undefined, address: this.dvy.address.trim() || undefined,
          delivery_fee: this.fee || undefined, note: this.note || undefined };
      },
      async toGoOrder(pay) {
        if (!this.lines.length) return E.toast('السلة فارغة', 'er');
        if (!this.br) return E.toast('اختر فرع البيع أولاً من أعلى شاشة الكاشير', 'er');
        if (this.otab === 'delivery' && (!this.dvy.name.trim() || !this.dvy.phone.trim())) return E.toast('طلب التوصيل يحتاج اسم العميل وهاتفه', 'er');
        const o = await E.run(() => E.call('orders.create', Object.assign(this.toGoArgs(), { items: this.itemsArg() })));
        if (!o) return;
        this.order = o; this.otab = ''; this.clearCart(); this.liveLoad();
        if (pay) this.payOrderOpen();
      },
      // بيانات التوصيل تُعدل في لوح الطلب نفسه — تُنسخ إليه عند فتحه
      editDvy() { this.dvyEdit = { name: this.order.customer_name || '', phone: this.order.customer_phone || '', address: this.order.address || '', fee: this.order.delivery_fee || 0 }; },
      async dvySave() {
        const d = this.dvyEdit;
        if (!String(d.name).trim() || !String(d.phone).trim()) return E.toast('طلب التوصيل يحتاج اسم العميل وهاتفه', 'er');
        const o = await E.run(() => E.call('orders.update', { order_id: this.order.id, customer_name: d.name, customer_phone: d.phone, address: d.address, delivery_fee: Number(d.fee) || 0 }));
        if (o) { this.order = o; this.dvyEdit = null; E.toast('حُفظت بيانات التوصيل'); }
      },
      // ---------- دفع الطلب ----------
      // دفع الطلب: ما في السلة يُرسل أولاً، ثم تُفتح نافذة الدفع لكل ما لم يُدفع (أو تكملة تقسيم بالتساوي بدأت من قبل)
      async payOrder() {
        if (!this.order) return;
        if (this.lines.length && !(await this.sendCart())) return;
        const sp = this.order.split && this.order.split.paid < this.order.split.of ? this.order.split.of : null;
        this.payOrderOpen(null, sp);
      },
      payOrderOpen(ids, split) {
        this.pay = { method: 'cash', multi: false, rows: [{ method: 'cash', amount: 0 }], cashRec: '', ref: '', order: true, ids: ids || null, split: split || null, paid: split ? ((this.order.split && this.order.split.paid) || 0) : 0 };
        this.payMethod('cash');
      },
      paySel() { this.payOrderOpen(this.sel.slice(), null); },
      askSplit() { this.splitAsk = { n: '' }; },
      splitGo() { const n = parseInt(this.splitAsk.n, 10); if (!(n >= 2 && n <= 20)) return E.toast('عدد الأشخاص من 2 إلى 20', 'er'); this.splitAsk = null; this.payOrderOpen(null, n); },
      async precheck() { const r = await E.run(() => E.call('orders.precheck', { order_id: this.order.id })); if (r) this.prev = { html: r.html, width: r.width }; },
      prevPrint() { E.print('receipt', this.prev.html, { pageWmm: this.prev.width, pageAuto: true, marginMode: 'none' }); },
      // إلغاء بند أو الطلب كله بسببه — بعد الإرسال بموافقة مدير إن كان المنفذ كاشيراً
      cancelItem(i) { this.cxl = { kind: 'item', item: i, reason: '' }; },
      cancelOrder() { this.cxl = { kind: 'order', reason: '' }; },
      async cxlGo() {
        const C = this.cxl, sent = this.order && this.order.status !== 'open';
        if (sent && !C.reason.trim()) return E.toast('اكتب سبب الإلغاء', 'er');
        const reason = C.reason.trim();
        const args = Object.assign({ order_id: this.order.id, reason: reason || undefined }, C.kind === 'item' ? { item_id: C.item.id } : {});
        const r = await E.run(() => E.callApproved(C.kind === 'item' ? 'orders.cancelItem' : 'orders.cancel', args, { label: C.kind === 'item' ? 'إلغاء بند من طلب' : 'إلغاء طلب', branch_id: this.br, reason }));
        this.cxl = null;
        if (r) { this.order = LIVE.indexOf(r.status) < 0 ? null : r; E.toast('أُلغي'); this.liveLoad(); }
      },
      // ---------- الدفع ----------
      itemsArg() {
        return this.lines.map(l => {
          const it = { product_id: l.product_id, qty: Number(l.qty) };
          if (l.unit !== l.base_unit) it.unit = l.unit;
          if (Number(l.price) !== Number(l.base_price)) it.price = Number(l.price);
          if (Number(l.discount) > 0) it.discount = Number(l.discount);
          if (l.area) { it.area = true; it.unit = l.unit; it.attrs = l.attrs; }
          if (l.mods) { if (l.mods.size_id) it.size_id = l.mods.size_id; if ((l.mods.addons || []).length) it.addons = l.mods.addons.map(a => a.id); const cb = (l.mods.combo || []).filter(c => c && c.group_id && c.product_id).map(c => ({ group_id: c.group_id, product_id: c.product_id, size_id: c.size_id || undefined })); if (cb.length) it.combo = cb; if (l.mods.note) it.note = l.mods.note; }
          return it;
        });
      },
      // يتحقق من شروط البيع قبل فتح الدفع أو إرسال الطلب
      preCheck() {
        if (this.ro) return false;
        if (!this.br) { E.toast('اختر فرع البيع أولاً من أعلى شاشة الكاشير', 'er'); return false; }
        if (this.needShift) { E.toast('افتح وردية أولاً من زر الوردية', 'er'); return false; }
        return true;
      },
      payOpen() {
        if (!this.preCheck()) return;
        if (this.order) return this.payOrder();
        if (this.otab) return this.toGoOrder(true);
        if (!this.lines.length) return E.toast('السلة فارغة', 'er');
        this.pay = { method: 'cash', multi: false, split: null, rows: [{ method: 'cash', amount: E.num(this.total) }], cashRec: '', ref: '' };
      },
      // multi: الدفع بعدة طرق معاً (نقد وبطاقة…) · split: عدد أقساط «تقسيم بالتساوي» لطلب الصالة
      payMethod(m) {
        this.pay.method = m; this.pay.multi = false;
        this.pay.rows = m === 'split' ? [{ method: 'cash', amount: 0 }, { method: 'card', amount: 0 }] : [{ method: m, amount: E.num(this.payTotal) }];
        if (m === 'split') this.pay.multi = true;
      },
      payFill(r) { r.amount = E.num(Math.max(0, this.payTotal - this.paidSum + (Number(r.amount) || 0))); },
      payAdd() { this.pay.rows.push({ method: 'card', amount: 0 }); },
      payRm(i) { if (this.pay.rows.length > 1) this.pay.rows.splice(i, 1); },
      // مبلغ نقدي سريع: يملأ الدفع نقداً بالمبلغ كاملاً والمستلم بالمبلغ المختار
      payQuick(v) { this.pay.method = 'cash'; this.pay.multi = false; this.pay.rows = [{ method: 'cash', amount: E.num(this.payTotal) }]; this.pay.cashRec = E.num(v); },
      async payConfirm() {
        const P = this.pay;
        if (this.isCredit && !this.customerId) return E.toast('البيع الآجل يحتاج عميلاً — اختره أو اكتب اسمه وأضفه', 'er');
        const rows = P.rows.filter(r => Number(r.amount) > 0);
        if (!rows.length) return E.toast('أدخل المبلغ المدفوع', 'er');
        if (Math.abs(this.payDiff) > 0.5) return E.toast('المجموع المدفوع لا يساوي الإجمالي (الفرق ' + E.money(this.payDiff) + ')', 'er');
        const payments = rows.map(r => ({ method: r.method, amount: Number(r.amount), reference: r.method === 'instapay' || r.method === 'card' ? (r.ref || P.ref) : undefined }));
        const cash = P.cashRec === '' ? undefined : Number(P.cashRec);
        // دفع طلب: بنوده من سجل الطلب نفسه؛ وإلا السلة (أو المرتجع بلا فاتورة أصلية)
        let method, args, label;
        if (P.order) {
          method = 'sales.create';
          args = { order_id: this.order.id, payments, cash_received: cash };
          if (P.ids && !this.selAll) args.order_item_ids = P.ids;
          if (P.split > 1) args.split_of = P.split;
          label = 'دفع طلب';
        } else if (this.mode === 'return') {
          method = 'sales.return';
          args = { branch_id: this.br, customer_id: this.customerId || undefined, note: this.note, business_type: E.S.profId, payments, cash_received: cash, attrs: Object.keys(this.attrs).length ? this.attrs : undefined, items: this.itemsArg() };
          label = 'مرتجع بيع';
        } else {
          method = 'sales.create';
          args = { branch_id: this.br, customer_id: this.customerId || undefined, note: this.note, business_type: E.S.profId, items: this.itemsArg(), discount: this.discAmt, payments, cash_received: cash, attrs: Object.keys(this.attrs).length ? this.attrs : undefined };
          if (this.otab) { args.type = this.otab; args.customer_name = this.dvy.name.trim() || undefined; args.customer_phone = this.dvy.phone.trim() || undefined; args.address = this.dvy.address.trim() || undefined; args.delivery_fee = this.fee || undefined; }
          label = 'خصم فوق الحد';
        }
        const appr = { label, branch_id: this.br, amount: this.mode === 'return' && !P.order ? this.total : this.discTotal, reason: this.note };
        const isCash = rows.some(r => r.method === 'cash');
        const done = await E.run(async () => {
          let r;
          try { r = await E.callApproved(method, args, appr); }
          catch (e) {
            if (e.code !== 'NEGATIVE_CONFIRM') throw e;
            const names = (e.extra && e.extra.shortages || []).map(s => s.name + ' (الموجود ' + s.have + ')').join('، ');
            if (!(await E.confirm('المخزون لا يكفي: ' + names + '. تتابع بالسالب؟', 'مخزون ناقص', 'تابع بالسالب'))) return null;
            r = await E.callApproved(method, Object.assign(args, { allowNegative: true }), appr);
          }
          return r;
        });
        if (!done) return;
        this.pay = null;
        this.change = done.change || 0;
        this.tilesLoad(); this.shiftLoad();
        if (P.order) {
          // الجزء يُدفع ويبقى الطلب مفتوحاً حتى آخر جزء
          const o = await E.run(() => E.call('orders.get', { id: this.order.id }));
          this.order = o && LIVE.indexOf(o.status) >= 0 ? o : null;
          if (this.order) { this.partSale = done.sale; E.toast('دُفع جزء من الطلب — المتبقي ' + E.money(this.order.unpaid_total)); }
          else this.lastSale = done.sale;
        } else { this.lastSale = done.sale; this.clearCart(); this.otab = ''; }
        this.liveLoad();
        if (E.S.settings.receipt.printAuto) E.autoReceipt(done.sale.id);
        if (isCash && E.S.settings.pos.openDrawerOnCash) E.autoDrawer();
      },
      // ---------- تعليق واسترجاع ----------
      async hold() {
        if (this.ro || !this.lines.length) return E.toast('السلة فارغة', 'er');
        if (!this.br) return E.toast('اختر فرع البيع أولاً من أعلى شاشة الكاشير', 'er');
        const r = await E.run(() => E.call('sales.hold', { branch_id: this.br, business_type: E.S.profId, items: this.itemsArg(), customer_id: this.customerId || undefined, customer_name: this.customerName || undefined, discount: this.discAmt, note: this.note }));
        if (r) { E.toast('عُلقت السلة'); this.heldN++; this.clearCart(); }
      },
      async heldLoad() { this.held = (await E.run(() => E.call('sales.held', { branch_id: this.br || undefined, business_type: E.S.profId }))) || []; this.heldN = this.held.length; },
      async recall(h) {
        const r = await E.run(() => E.call('sales.recall', { id: h.id }));
        if (!r) return;
        const cart = r.cart || {};
        this.mode = 'sale';
        this.clearCart();
        for (const it of (cart.items || [])) {
          const p = await E.run(() => E.call('catalog.lookup', { id: it.product_id, branch_id: this.br, business_type: E.S.profId }));
          if (!p || !p.found) { E.toast('صنف «' + (it.name || '') + '» لم يعد متاحاً — أُتخطي', 'er'); continue; }
          let l;
          if ((it.size_id || (it.addons && it.addons.length) || (it.combo && it.combo.length)) && (await this.withMenu(p))) l = this.mkLine(p, Number(it.qty), { mods: { size_id: it.size_id, addons: it.addons, combo: it.combo, note: it.note } });
          else l = this.mkLine(p, Number(it.qty), {});
          if (it.unit && it.unit !== p.unit && !l.mods) { l.unit = it.unit; this.setUnit(l); }
          if (it.price != null && Number(it.price) !== Number(l.price) && this.canPrice) l.price = l.base_price = Number(it.price);
          if (it.discount) l.discount = Number(it.discount);
          if (it.area) { l.area = true; l.unit = it.unit || 'م²'; l.attrs = it.attrs; }
          this.lines.push(l);
        }
        this.disc = Number(cart.discount) || 0; this.note = cart.note || ''; this.customerId = cart.customer_id || ''; this.customerName = cart.customer_name || (cart.customer_id ? h.customer_name : '') || '';
        this.attrs = cart.attrs || {};
        this.heldOpen = false; this.heldN = Math.max(0, this.heldN - 1);
        E.toast('استُرجعت السلة');
      },
      async discard(h) { const r = await E.run(() => E.call('sales.discard', { id: h.id })); if (r) { this.heldLoad(); } },
      // ---------- المرتجع ----------
      retOpen() { this.ret = { tab: 'ref', q: '', sales: [], ref: null, method: 'cash' }; this.retSearch(); },
      async retSearch() { const r = await E.run(() => E.call('sales.list', { q: this.ret.q, branch_id: this.br || undefined, business_type: E.S.profId, limit: 12 })); if (r) this.ret.sales = r.rows.filter(s => s.type === 'sale' && !s.void_at); },
      async retPick(s) {
        const r = await E.run(() => E.call('sales.get', { id: s.id }));
        if (r) this.ret.ref = Object.assign({}, r, { items: r.items.map(i => Object.assign({}, i, { ret: i.qty })) });
      },
      // أسطر الوجبة المجمعة تُعرض بصنفها لا بمكوناتها: مكوّن الوجبة يُرجع باسمها وبسعرها
      retRows() { const ref = this.ret && this.ret.ref; return ref ? ref.items.filter(i => !(i.attrs && (i.attrs.combo || i.attrs.parent))) : []; },
      async retDo() {
        const R = this.ret, ref = R.ref;
        const items = ref.items.filter(i => Number(i.ret) > 0 && !(i.attrs && (i.attrs.combo || i.attrs.parent))).map(i => ({ product_id: i.product_id, qty: Number(i.ret), price: i.unit_price, batch_id: i.batch_id || undefined,
          size_id: i.size_id || undefined, addons: (i.addons || []).map(a => a.id), combo: i.combo || [] }));
        if (!items.length) return E.toast('حدد كمية مرتجع صنف واحد على الأقل', 'er');
        const r = await E.run(() => E.callApproved('sales.return', { branch_id: ref.branch_id, ref_sale_id: ref.id, customer_id: ref.customer_id || undefined, items, method: R.method, note: 'مرتجع ' + (ref.number || '') }, { label: 'مرتجع ' + (ref.number || ''), branch_id: ref.branch_id, amount: this.retTotal }));
        if (r) { this.lastSale = r.sale; this.change = 0; this.ret = null; this.tilesLoad(); this.shiftLoad(); E.autoReceipt(r.sale.id); }
      },
      retDirect() { this.clearCart(); this.mode = 'return'; this.ret = null; E.toast('وضع المرتجع: اختر الأصناف والكميات ثم «مرتجع»'); },
      // ---------- أدوات ----------
      clearCart() { this.lines = []; this.disc = 0; this.note = ''; this.attrs = {}; this.mode = 'sale'; },
      clear() { if (this.lines.length && !this.ro) { this.clearCart(); } this.lastSale = null; },
      // إلغاء الفاتورة بسببه (كاشير بموافقة مدير) — يُعاد المخزون وتُلغى بحسب السبب
      voidAsk() { if (!this.sess.can.voidSale || !this.lastSale) return; this.voidM = { id: this.lastSale.id, number: this.lastSale.number, reason: '' }; },
      async voidGo() {
        const V = this.voidM;
        if (!V.reason.trim()) return E.toast('اكتب سبب الإلغاء', 'er');
        this.voidM = null;
        const r = await E.run(() => E.callApproved('sales.void', { id: V.id, reason: V.reason.trim() }, { label: 'إلغاء فاتورة ' + (V.number || ''), branch_id: this.br, reason: V.reason.trim() }));
        if (r) { E.toast('أُلغيت الفاتورة'); this.lastSale = null; this.tilesLoad(); this.shiftLoad(); if (this.order) this.order = await E.run(() => E.call('orders.get', { id: this.order.id })) || this.order; this.liveLoad(); }
      },
      hot(e) {
        if (E.S.tab !== 'pos' || this.ro) return;
        const k = e.key;
        if (k === 'F2') { e.preventDefault(); e.stopImmediatePropagation(); if (this.$refs.scan) this.$refs.scan.focus(); return; }
        if (E.bus.modals > 0) return;
        if (k === 'F4') { e.preventDefault(); e.stopImmediatePropagation(); this.hold(); }
        else if (k === 'F5') { e.preventDefault(); e.stopImmediatePropagation(); this.heldOpen = true; this.heldLoad(); }
        else if (k === 'F6' && this.isRest) { e.preventDefault(); e.stopImmediatePropagation(); this.openOrders(); }
        else if (k === 'F8' || k === 'F12') { e.preventDefault(); e.stopImmediatePropagation(); this.payOpen(); }
        else if (k === 'F9') { e.preventDefault(); e.stopImmediatePropagation(); this.retOpen(); }
      }
    },
    template: `<div>
      <div class="pos">
        <div class="pos-r">
          <div class="pos-hd">
            <div class="gap" style="justify-content:space-between">
              <b><i class="fas fa-cart-shopping acc"></i> {{ mode === 'return' ? t('وضع المرتجع') : (order ? t('أصناف تضاف للطلب') : t('السلة')) }} <span class="tag">{{ E.num(count) }}</span></b>
              <span class="gap">
                <select v-if="E.S.branches.length > 1" class="qi" style="max-width:200px;padding:3px 8px;font-size:12px" v-model="brPick" :title="t('فرع البيع')">
                  <option value="" disabled>{{ t('فرع البيع') }} — {{ t('اختر') }}</option>
                  <option v-for="b in E.S.branches" :key="b.id" :value="b.id">{{ b.name }}</option></select>
                <span v-if="sess.can.voidSale && lastSale" class="pqe-chip red" style="cursor:pointer" @click="voidAsk"><i class="fas fa-ban"></i> {{ t('إلغاء الفاتورة') }}</span>
                <span class="pqe-chip" :class="shiftOpen ? '' : 'warn'">{{ !br ? t('لم يُختر فرع') : (shift ? (shiftOpen ? t('وردية مفتوحة') : t('لا وردية مفتوحة')) : '…') }}</span>
                <button class="qb xs" v-if="canShift" @click="shiftAct">{{ shiftOpen ? t('إغلاق الوردية') : t('فتح وردية') }}</button>
              </span>
            </div>
            <!-- أنواع البيع في المطعم: صالة (طاولة) · سفري · توصيل · الطلبات المفتوحة -->
            <div class="pqe-sub omodes" v-if="isRest && mode === 'sale'">
              <button :class="{ on: !otab && !order }" @click="directMode">{{ t('بيع مباشر') }}</button>
              <button :class="{ on: !!order && order.type === 'dine_in' }" @click="map = 'new'"><i class="fas fa-chair"></i> {{ t('صالة') }}</button>
              <button :class="{ on: otab === 'takeaway' }" @click="toGo('takeaway')"><i class="fas fa-bag-shopping"></i> {{ t('سفري') }}</button>
              <button :class="{ on: otab === 'delivery' }" @click="toGo('delivery')"><i class="fas fa-motorcycle"></i> {{ t('توصيل') }}</button>
              <button :class="{ on: ordersOpen }" @click="openOrders"><i class="fas fa-list-ul"></i> {{ t('الطلبات المفتوحة') }} <span class="tag" v-if="liveN">{{ liveN }}</span> <span class="key">F6</span></button>
            </div>
            <div class="pos-search">
              <input class="qi" v-model="custQ" :placeholder="t('العميل (اختياري) — اكتب الاسم أو الهاتف')" @input="custSearch">
              <button class="qb sm" v-if="customerId" @click="custClear" :title="t('إزالة العميل')"><i class="fas fa-user-slash"></i></button>
              <button class="qb sm" v-if="custQ.trim() && !ro" @click="quickCust" :title="t('إضافة العميل بالاسم')"><i class="fas fa-user-plus"></i></button>
            </div>
            <div class="gap" style="justify-content:flex-start">
              <span class="pqe-chip blu" v-if="customerId" style="cursor:default"><i class="fas fa-user"></i> {{ customerName }}</span>
              <span class="muted sm" v-if="!customerId && mode !== 'return'">{{ t('عميل نقدي') }}</span>
            </div>
            <div class="gap" v-if="custHits.length"><button class="qb sm" v-for="c in custHits" :key="c.id" @click="pickCust(c)">{{ c.name }} <span :class="c.balance > 0 ? 'red' : 'muted'">{{ E.money(c.balance) }}</span></button></div>
            <div class="gap" v-if="saleFields.length"><span v-for="f in saleFields" :key="f.key" style="display:flex;flex-direction:column;flex:1;min-width:110px"><label class="qk" style="margin:0">{{ f.label }}</label><input class="qi" style="padding:5px 9px" :type="f.type === 'number' ? 'number' : 'text'" v-model="attrs[f.key]"></span></div>
            <!-- بيانات التوصيل قبل إنشاء الطلب -->
            <div class="fm" v-if="otab && !order"><div class="row">
              <template v-if="otab === 'delivery'">
                <div class="c4"><label class="qk">{{ t('اسم العميل') }} <b>*</b></label><input class="qi" v-model="dvy.name" style="width:100%"></div>
                <div class="c4"><label class="qk">{{ t('الهاتف') }} <b>*</b></label><input class="qi" v-model="dvy.phone" style="width:100%"></div>
                <div class="c4"><label class="qk">{{ t('رسوم التوصيل') }}</label><input class="qi" type="number" min="0" step="any" v-model.number="dvy.fee" style="width:100%"></div>
                <div class="c12"><label class="qk">{{ t('العنوان') }}</label><input class="qi" v-model="dvy.address" style="width:100%"></div>
              </template>
              <template v-else><div class="c6"><label class="qk">{{ t('اسم العميل (اختياري)') }}</label><input class="qi" v-model="dvy.name" style="width:100%"></div></template>
            </div></div>
          </div>

          <div class="cart" v-if="!lastSale">
            <!-- لوح الطلب المفتوح: بنوده وحالتها ودفع كله أو مختاراً أو بالتساوي -->
            <div class="ord" v-if="order">
              <div class="ord-h">
                <b><i class="fas" :class="order.type === 'dine_in' ? 'fa-chair' : (order.type === 'delivery' ? 'fa-motorcycle' : 'fa-bag-shopping')"></i> {{ order.typeLabel }}<template v-if="order.table_name"> · {{ t('طاولة') }} {{ order.table_name }}</template>
                  <span class="muted">· {{ order.number }}</span></b>
                <span class="tag" :class="ordCls">{{ order.statusLabel }}</span>
                <span v-if="order.type === 'dine_in'" class="gap" style="gap:4px"><label class="qk" style="margin:0">{{ t('أشخاص') }}</label><input class="qi" type="number" min="1" max="99" v-model.number="order.persons" @change="personsSave" style="width:56px;padding:2px 6px"></span>
                <span v-if="partSale" class="pqe-chip" style="cursor:pointer" @click="E.printReceipt(partSale.id)" :title="t('طباعة إيصال آخر دفعة')"><i class="fas fa-print"></i> {{ partSale.number }}</span>
                <button class="md-x" @click="order = null" :title="t('إغلاق لوح الطلب (يبقى مفتوحاً)')"><i class="fas fa-xmark"></i></button>
              </div>
              <div class="ord-ed" v-if="order.type === 'delivery' && !dvyEdit">
                <span class="muted sm">{{ order.customer_name }} · {{ order.customer_phone }}<template v-if="order.address"> · {{ order.address }}</template></span>
                <button class="qb xs" v-if="!ro" @click="editDvy"><i class="fas fa-pen"></i> {{ t('تعديل') }}</button>
              </div>
              <div class="fm" v-if="dvyEdit"><div class="row">
                <div class="c4"><label class="qk">{{ t('اسم العميل') }} <b>*</b></label><input class="qi" v-model="dvyEdit.name" style="width:100%"></div>
                <div class="c4"><label class="qk">{{ t('الهاتف') }} <b>*</b></label><input class="qi" v-model="dvyEdit.phone" style="width:100%"></div>
                <div class="c4"><label class="qk">{{ t('رسوم التوصيل') }}</label><input class="qi" type="number" min="0" step="any" v-model.number="dvyEdit.fee" style="width:100%"></div>
                <div class="c12"><label class="qk">{{ t('العنوان') }}</label><input class="qi" v-model="dvyEdit.address" style="width:100%"></div>
              </div><div class="gap" style="margin-top:6px"><button class="qb xs p" @click="dvySave">{{ t('حفظ') }}</button><button class="qb xs" @click="dvyEdit = null">{{ t('إلغاء') }}</button></div></div>
              <div class="ord-it" v-for="i in ordItems" :key="i.id" :class="i.status">
                <label class="qck" v-if="!i.sale_id"><input type="checkbox" v-model="sel" :value="i.id"></label><span v-else style="width:15px"></span>
                <span class="ord-q">{{ E.num(i.qty) }}</span>
                <span class="ord-nm"><b>{{ i.name }}</b><small v-if="i.size_name">{{ i.size_name }}</small><small v-for="m in (i.addons || [])" :key="m.id">+ {{ m.name }}</small><small v-for="(c, ci) in (i.combo || [])" :key="ci">{{ c.name || c.product_id }}<template v-if="c.size_name"> · {{ c.size_name }}</template></small><small v-if="i.note" class="yel"><i class="fas fa-comment-dots"></i> {{ i.note }}</small></span>
                <span class="tag" :class="istCls(i.status)">{{ i.statusLabel }}</span>
                <button class="md-x" v-if="!i.sale_id && !ro" @click="cancelItem(i)" :title="t('إلغاء البند')"><i class="fas fa-ban"></i></button>
              </div>
              <div class="ord-t">
                <span>{{ t('الإجمالي') }} <b>{{ E.money(order.total) }}</b></span>
                <span>{{ t('غير المدفوع') }} <b class="acc">{{ E.money(order.unpaid_total) }}</b></span>
                <span v-if="order.delivery_fee" class="muted">{{ t('رسوم التوصيل') }} {{ E.money(order.delivery_fee) }}</span>
                <span v-if="order.split" class="pqe-chip">{{ t('تقسيم') }} {{ order.split.paid }} / {{ order.split.of }}</span>
              </div>
              <div class="gap ord-f">
                <button class="qb sm p" @click="payOrder" :disabled="ro || !ordUnpaid.length"><i class="fas fa-cash-register"></i> {{ order.split && order.split.paid < order.split.of ? t('دفع الجزء التالي') : t('دفع الطلب') }} <span class="key">F8</span></button>
                <button class="qb sm" v-if="sel.length && !selAll" @click="paySel">{{ t('دفع المختار') }}</button>
                <!-- التقسيم بالتساوي على الإجمالي: يُعرض ما دام في الطلب غير مدفوع، ولو كان بنداً واحداً بكمية أكثر -->
                <button class="qb sm" v-if="!order.split && ordUnpaid.length" @click="askSplit" :disabled="ro">{{ t('تقسيم بالتساوي…') }}</button>
                <button class="qb sm w" @click="precheck"><i class="fas fa-receipt"></i> {{ t('فاتورة مبدئية') }}</button>
                <button class="qb sm" v-if="order.type === 'dine_in'" @click="map = 'transfer'"><i class="fas fa-arrow-right-arrow-left"></i> {{ t('نقل لطاولة') }}</button>
                <button class="qb sm d" v-if="!ro" @click="cancelOrder"><i class="fas fa-ban"></i> {{ t('إلغاء الطلب') }}</button>
              </div>
            </div>
            <table class="ct" v-if="lines.length"><thead><tr><th style="width:22px"></th><th>{{ t('الصنف') }}</th><th style="width:96px">{{ t('الكمية') }}</th><th style="width:78px">{{ t('السعر') }}</th><th style="width:56px">%</th><th style="width:70px" class="n">{{ t('الإجمالي') }}</th><th style="width:26px"></th></tr></thead>
              <tbody><tr v-for="(l, idx) in lines" :key="l.product_id + '|' + l.unit + '|' + ((l.area || l.mods) ? idx : '')">
                <td><button class="md-x" style="padding:0 2px" v-if="isRest && !l.area" @click="editNote(l)" :title="t('ملاحظة للمطبخ')"><i class="fas fa-comment-dots" :class="l.mods && l.mods.note ? 'yel' : ''"></i></button></td>
                <td><div class="cart-nm">{{ l.name }}</div>
                  <small v-if="l.mods && (l.mods.size_name || (l.mods.addons || []).length || (l.mods.combo || []).length || l.mods.note)" class="cart-mod">{{ l.mods.size_name }}<template v-for="a in (l.mods.addons || [])" :key="a.id"> · + {{ a.name }}</template><template v-for="c in (l.mods.combo || [])" :key="c.name + c.size_name"> · {{ c.name }}<template v-if="c.size_name"> ({{ c.size_name }})</template></template><template v-if="l.mods.note"> · <span class="yel">{{ l.mods.note }}</span></template></small>
                  <small v-if="l.area">{{ t('المساحة') }} {{ l.attrs.width }}×{{ l.attrs.height }} {{ t('سم') }}</small>
                  <select v-if="l.units.length && !l.mods" class="qi" style="padding:1px 6px;font-size:11px;margin-top:2px" v-model="l.unit" @change="setUnit(l)"><option :value="l.base_unit">{{ l.base_unit }}</option><option v-for="u in l.units" :key="u.name" :value="u.name">{{ u.name }} ({{ u.factor }})</option></select></td>
                <td><span class="qty"><button @click="inc(l, -1)">−</button><input type="number" step="any" min="0" v-model.number="l.qty"><button @click="inc(l, 1)">+</button></span><small class="red sm now" v-if="short(l)">{{ t('الموجود') }} {{ E.num(l.stock) }}</small></td>
                <td><input class="qi" type="number" min="0" step="any" v-model.number="l.price" @change="fixPrice(l)" style="padding:2px 6px;width:100%;font-size:12px" :disabled="!canPrice"></td>
                <td><input class="qi" type="number" min="0" step="any" v-model.number="l.discount" @change="clampDisc(l)" style="padding:2px 6px;width:100%;font-size:12px" :disabled="!maxDisc && !overOk"></td>
                <td class="n b">{{ E.money(Number(l.qty) * Number(l.price) * (1 - (Number(l.discount) || 0) / 100)) }}</td>
                <td><button class="md-x" style="padding:0 4px" @click="lines.splice(lines.indexOf(l), 1)"><i class="fas fa-xmark"></i></button></td></tr></tbody></table>
            <div class="empty" v-else-if="!order">{{ mode === 'return' ? t('اختر أصناف المرتجع من القائمة') : t('امسح باركوداً أو اختر صنفاً من القائمة') }}</div>
            <div class="note" v-else-if="order" style="padding:8px 12px">{{ ro ? t('لا تضيف أصنافاً — صلاحية القسم للقراءة') : t('أضف أصنافاً من القائمة ثم «إرسال للمطبخ» — أو دفع ما في الطلب مباشرة') }}</div>
          </div>
          <div class="cart done" v-else>
            <i class="fas fa-circle-check" style="font-size:44px;color:var(--acc)"></i>
            <div class="b" style="margin-top:8px">{{ lastSale.type === 'return' ? t('تم المرتجع') : t('تمت البيع') }} — {{ lastSale.number }}</div>
            <div class="n">{{ E.money(lastSale.total) }}</div>
            <div class="sm" v-if="change">/{{ t('الباقي للعميل') }}: <b class="yel">{{ E.money(change) }}</b></div>
            <div class="muted sm">{{ lastSale.customer_name || t('عميل نقدي') }} · {{ (lastSale.payments || []).map(p => $root.mLabel(p.method) + ' ' + E.money(p.amount)).join(' · ') }}</div>
            <div class="keys" style="margin-top:12px"><button class="qb p" @click="E.printReceipt(lastSale.id)"><i class="fas fa-print"></i> {{ t('طباعة الإيصال') }}</button><button class="qb" @click="rcpt = lastSale.id"><i class="fas fa-eye"></i> {{ t('معاينة الإيصال') }}</button><button class="qb" @click="lastSale = null">{{ t('فاتورة جديدة') }}</button></div>
          </div>

          <div class="tot" v-if="!lastSale">
            <div class="r" v-if="otab === 'delivery' && fee"><span>{{ t('رسوم التوصيل') }}</span><span>{{ E.money(fee) }}</span></div>
            <div class="r"><span>{{ t('الإجمالي قبل الخصم') }}</span><span>{{ E.money(gross) }}</span></div>
            <div class="r"><span>{{ t('خصم الفاتورة') }} <small class="muted" v-if="maxDisc && !overOk">(≤ {{ maxDisc }}%)</small><small class="muted" v-else-if="overOk">(≤ {{ maxDisc }}% {{ t('أو بموافقة مدير') }})</small></span><span class="qty" style="background:transparent"><input type="number" min="0" step="any" v-model.number="disc" @change="clampOrder" :disabled="!maxDisc && !overOk" style="width:64px"></span></div>
            <div class="r" v-if="!taxIncl && taxEst"><span>{{ t('الضريبة') }}</span><span>{{ E.money(taxEst) }}</span></div>
            <div class="r"><span class="b">{{ t('الإجمالي') }}</span><span class="big">{{ E.money(total + fee) }}</span></div>
            <div class="keys">
              <template v-if="order">
                <button class="qb y wide" @click="sendCart" :disabled="ro || !lines.length"><i class="fas fa-utensils"></i> {{ t('إرسال للمطبخ') }}</button>
                <button class="qb p wide" @click="payOrder" :disabled="ro || !ordUnpaid.length"><i class="fas fa-cash-register"></i> {{ order.split && order.split.paid < order.split.of ? t('دفع الجزء التالي') : t('دفع الطلب') }} <span class="key">F8</span></button>
              </template>
              <template v-else-if="otab">
                <button class="qb y wide" @click="toGoOrder(false)" :disabled="ro || !lines.length || !br"><i class="fas fa-utensils"></i> {{ t('إرسال ثم دفع لاحقاً') }}</button>
                <button class="qb p wide" @click="toGoOrder(true)" :disabled="ro || !lines.length || !br"><i class="fas fa-cash-register"></i> {{ t('دفع') }} <span class="key">F8</span></button>
              </template>
              <template v-else>
                <button class="qb wide" :class="mode === 'return' ? 'w' : 'p'" @click="payOpen" :disabled="ro || !lines.length || !br"><i class="fas fa-cash-register"></i> {{ mode === 'return' ? t('مرتجع') : t('دفع') }} <span class="key">F8</span></button>
              </template>
              <button class="qb y" @click="heldOpen = true; heldLoad()" :disabled="ro"><i class="fas fa-pause"></i> {{ t('استرجاع') }} <span class="key">F5</span> <span class="tag" v-if="heldN">{{ heldN }}</span></button>
              <button class="qb w" v-if="!order && !otab" @click="hold" :disabled="ro || !lines.length || mode === 'return' || !br"><i class="fas fa-bookmark"></i> {{ t('تعليق') }} <span class="key">F4</span></button>
              <button class="qb" v-if="!order && !otab" @click="retOpen" :disabled="ro"><i class="fas fa-rotate-left"></i> {{ t('مرتجع') }} <span class="key">F9</span></button>
              <button class="qb d" @click="clear" :disabled="ro"><i class="fas fa-broom"></i> {{ t('مسح') }}</button>
            </div>
            <div class="warnbox sm" style="margin-top:6px" v-if="!br"><i class="fas fa-map-pin"></i> {{ t('لم يُختر فرع البيع — لا تُسجَّل مبيعات ولا وردية حتى تختار الفرع من أعلى الشاشة.') }}</div>
            <div class="note" style="margin-top:6px">{{ t('الماسح: مرّر الباركود · F2 بحث · F4 تعليق · F5 استرجاع · F8 دفع · F9 مرتجع') }}<template v-if="isRest"> · {{ t('F6 الطلبات المفتوحة') }}</template></div>
          </div>
        </div>

        <div class="pos-l">
          <div class="pos-hd">
            <div class="pos-search"><input class="qi" ref="scan" v-model="q" :placeholder="t('امسح الباركود أو اكتب اسم الصنف ثم Enter')" @keydown.enter.prevent="scan"><button class="qb" @click="$refs.scan && $refs.scan.focus()" :title="'F2'"><i class="fas fa-barcode"></i></button></div>
            <div class="pos-cats"><button :class="{ on: !cat }" @click="cat = ''">{{ t('الكل') }}</button><button v-for="c in cats" :key="c.id" :class="{ on: cat === c.id }" @click="cat = c.id">{{ c.name }}</button></div>
          </div>
          <div class="pos-grid">
            <div class="tile" v-for="p in tiles" :key="p.id" @click="tile(p)">
              <span class="st" :class="{ low: p.track_stock && p.qty <= p.min_stock }">{{ p.track_stock ? E.num(p.qty) : '' }}</span>
              <b>{{ p.name }}</b><span class="pr">{{ E.money(p.price) }}<small class="muted"> / {{ p.unit }}</small></span>
              <span class="tile-m" v-if="modsOf(p)"><i class="fas fa-sliders"></i></span>
            </div>
            <div class="empty" v-if="!tiles.length" style="grid-column:1/-1"><i class="fas fa-box-open"></i>{{ t('لا أصناف — أضفها من شاشة الأصناف') }}</div>
          </div>
        </div>
      </div>

      <ui-modifier v-if="mod" :product="mod" @ok="modOk" @close="mod = null"></ui-modifier>
      <ui-tablemap v-if="map" :branch-id="br" :title="map === 'transfer' ? t('نقل الطلب إلى طاولة') : t('خريطة الطاولات')" :hint="map === 'transfer' ? t('اختر طاولة حرة') : t('المس طاولة حرة لطلب جديد، أو طاولة لها طلب لفتحه')" @pick="mapPick" @close="map = null"></ui-tablemap>
      <ui-receipt v-if="rcpt" :sale-id="rcpt" @close="rcpt = null"></ui-receipt>

      <ui-modal v-if="prev" :title="t('فاتورة مبدئية')" width="480px" @close="prev = null">
        <iframe :srcdoc="prev.html" style="width:100%;height:60vh;border:1px solid var(--brd);border-radius:8px;background:#fff"></iframe>
        <div class="note" style="margin-top:6px">{{ t('لم تُدفع بعد — لتقديمها للعميل قبل الدفع') }}</div>
        <template #f><button class="qb p" @click="prevPrint"><i class="fas fa-print"></i> {{ t('طباعة') }}</button><button class="qb" @click="prev = null">{{ t('إغلاق') }}</button></template>
      </ui-modal>

      <ui-modal v-if="ordersOpen" :title="t('الطلبات المفتوحة')" width="720px" @close="ordersOpen = false">
        <div class="tbw" style="max-height:60vh"><table class="qt"><thead><tr><th>{{ t('الرقم') }}</th><th>{{ t('النوع') }}</th><th>{{ t('الحالة') }}</th><th class="n">{{ t('غير المدفوع') }}</th><th>{{ t('الكاشير') }}</th><th></th></tr></thead>
          <tbody><tr v-for="o in ordersList" :key="o.id"><td class="n b muted">{{ o.number }}</td><td>{{ o.typeLabel }}<template v-if="o.table_name"> · {{ o.table_name }}</template><template v-if="o.customer_name"> · {{ o.customer_name }}</template></td>
            <td><span class="tag" :class="o.status === 'ready' ? 'ok' : (o.status === 'preparing' ? 'mid' : 'info')">{{ o.statusLabel }}</span></td><td class="n">{{ E.money(o.unpaid) }}</td><td>{{ o.by_name }}</td>
            <td class="now"><button class="qb xs p" @click="orderPick(o)">{{ t('فتح') }}</button></td></tr></tbody></table>
          <ui-empty v-if="!ordersList.length" :msg="t('لا طلبات مفتوحة')"></ui-empty></div>
        <template #f><button class="qb" @click="ordersLoad"><i class="fas fa-rotate"></i> {{ t('تحديث') }}</button><button class="qb" @click="ordersOpen = false">{{ t('إغلاق') }}</button></template>
      </ui-modal>

      <ui-modal v-if="pay" :title="t('الدفع')" width="520px" @close="pay = null">
        <div class="done" style="padding:4px 0 12px"><div class="muted sm">{{ pay.order ? (pay.split > 1 ? t('قسط') + ' ' + (pay.paid + 1) + ' ' + t('من') + ' ' + pay.split : (pay.ids ? t('المختار من الطلب') : t('المتبقي من الطلب'))) : t('المطلوب') }}</div><div class="n">{{ E.money(payTotal) }}</div>
          <div class="muted sm" v-if="pay.order && order.delivery_fee">{{ t('شاملاً رسوم التوصيل') }}</div></div>
        <div class="paym">
          <button class="qb" :class="{ on: pay.method === m }" v-for="m in ['cash','card','wallet','instapay','credit','split']" :key="m" @click="payMethod(m)"><i class="fas" :class="$root.mIcon(m)"></i> {{ $root.mLabel(m) }}</button>
        </div>
        <div class="gap" style="margin-top:8px" v-if="pay.method === 'cash'"><button class="qb xs" v-for="x in quickCash" :key="x.k" @click="payQuick(x.v)">{{ E.money(x.v) }}</button></div>
        <div v-if="pay.method === 'instapay'" class="warnbox" style="margin-top:10px">{{ t('يُعرض رمز الدفع على إيصال InstaPay أو تطبيق المحفظة — اكتب المرجع إن وجد.') }}</div>
        <div class="fm" style="margin-top:12px"><div class="row">
          <div class="c12"><div v-for="(r, i) in pay.rows" :key="i" class="payrow" style="margin-bottom:6px">
            <select class="qi" v-model="r.method" :disabled="!pay.multi"><option v-for="m in ['cash','card','wallet','instapay','credit','other']" :key="m" :value="m">{{ $root.mLabel(m) }}</option></select>
            <input class="qi" type="number" min="0" step="any" v-model.number="r.amount" @focus="pay.multi && payFill(r)">
            <button class="qb xs d" v-if="pay.multi && pay.rows.length > 1" @click="payRm(i)"><i class="fas fa-times"></i></button></div>
            <button class="qb xs" v-if="pay.multi" @click="payAdd" style="margin-top:2px"><i class="fas fa-plus"></i> {{ t('طريقة دفع أخرى') }}</button></div>
          <div class="c6" v-if="pay.rows.some(r => r.method === 'cash')"><label class="qk">{{ t('النقدية المستلمة من العميل') }}</label><input class="qi" type="number" min="0" step="any" v-model="pay.cashRec" :placeholder="t('اتركها فارغة إن لا يوجد باقٍ')"></div>
          <div class="c6" v-if="pay.rows.some(r => r.method === 'card' || r.method === 'instapay')"><label class="qk">{{ t('المرجع') }}</label><input class="qi" v-model="pay.ref"></div>
        </div></div>
        <div class="tot" style="border-radius:10px;margin-top:6px">
          <div class="r"><span>{{ t('المدفوع') }}</span><span>{{ E.money(paidSum) }}</span></div>
          <div class="r" v-if="Math.abs(payDiff) > 0.004"><span>{{ t('المتبقي') }}</span><b :class="payDiff > 0 ? 'yel' : 'red'">{{ E.money(payDiff) }}</b></div>
          <div class="r" v-if="changeNow"><span>{{ t('الباقي للعميل') }}</span><b class="acc">{{ E.money(changeNow) }}</b></div>
        </div>
        <template #f><button class="qb p" style="font-size:15px;padding:11px 20px" @click="payConfirm"><i class="fas fa-check"></i> {{ mode === 'return' && !pay.order ? t('تأكيد المرتجع') : t('تأكيد الدفع') }} ({{ E.money(payTotal) }})</button><button class="qb" @click="pay = null">{{ t('رجوع') }}</button></template>
      </ui-modal>

      <ui-modal v-if="splitAsk" :title="t('تقسيم الفاتورة بالتساوي')" width="420px" @close="splitAsk = null">
        <label class="qk">{{ t('عدد الأشخاص (أقساط)') }} <b>*</b></label><input class="qi" type="number" min="2" max="20" step="1" v-model="splitAsk.n" @keyup.enter="splitGo" style="width:100%">
        <div class="note" style="margin-top:8px">{{ t('كل شخص يدفع حصته متساوية، ورسوم التوصيل مع آخر قسم. يُدفع كل قسم بطريقته وعلى حدة.') }}</div>
        <template #f><button class="qb p" @click="splitGo"><i class="fas fa-check"></i> {{ t('دفع القسم الأول') }}</button><button class="qb" @click="splitAsk = null">{{ t('إلغاء') }}</button></template>
      </ui-modal>

      <ui-modal v-if="cxl" :title="cxl.kind === 'item' ? t('إلغاء بند من الطلب') : t('إلغاء الطلب')" width="460px" @close="cxl = null">
        <div class="sm" style="margin-bottom:8px"><b v-if="cxl.item">{{ cxl.item.name }}</b><template v-if="order"> — {{ order.number }}</template></div>
        <div class="warnbox" v-if="cxl.item && (cxl.item.status === 'preparing' || cxl.item.status === 'ready')">{{ t('هذا البند بدأ تحضيره — تُسجل مكوناته هالكاً بسبب الإلغاء.') }}</div>
        <label class="qk" style="margin-top:8px">{{ t('سبب الإلغاء') }} <b v-if="order && order.status !== 'open'">*</b></label><input class="qi" v-model="cxl.reason" @keyup.enter="cxlGo" style="width:100%">
        <div class="note" style="margin-top:6px">{{ t('الإلغاء بعد الإرسال يحتاج موافقة مدير إن كان المنفذ كاشيراً، ويُسجَّل باسمه وباسم من وافق.') }}</div>
        <template #f><button class="qb d" @click="cxlGo"><i class="fas fa-ban"></i> {{ t('إلغاء') }}</button><button class="qb" @click="cxl = null">{{ t('رجوع') }}</button></template>
      </ui-modal>

      <ui-modal v-if="voidM" :title="t('إلغاء فاتورة') + ' — ' + (voidM.number || '')" width="460px" @close="voidM = null">
        <label class="qk">{{ t('سبب الإلغاء') }} <b>*</b></label><input class="qi" v-model="voidM.reason" @keyup.enter="voidGo" style="width:100%">
        <div class="note" style="margin-top:6px">{{ t('يُعاد المخزون وتُلغى الفاتورة بحسب السبب، ويُسجَّل باسمك.') }}</div>
        <template #f><button class="qb d" @click="voidGo"><i class="fas fa-ban"></i> {{ t('إلغاء') }}</button><button class="qb" @click="voidM = null">{{ t('رجوع') }}</button></template>
      </ui-modal>

      <ui-modal v-if="heldOpen" :title="t('فواتير معلقة')" width="560px" @close="heldOpen = false">
        <div class="tbw"><table class="qt"><thead><tr><th>{{ t('الرقم') }}</th><th>{{ t('الوقت') }}</th><th>{{ t('الكاشير') }}</th><th class="n">{{ t('الإجمالي') }}</th><th></th></tr></thead>
          <tbody><tr v-for="h in held" :key="h.id"><td class="n muted">{{ h.id.slice(0, 6) }}</td><td class="now">{{ E.dt(h.at) }}</td><td>{{ h.by_name }}</td><td class="n b">{{ E.money(h.total) }}</td>
            <td class="now"><button class="qb xs p" @click="recall(h)">{{ t('استرجاع') }}</button> <button class="qb xs d" @click="discard(h)"><i class="fas fa-trash"></i></button></td></tr></tbody></table>
          <ui-empty v-if="!held.length" :msg="t('لا فواتير معلقة')"></ui-empty></div>
      </ui-modal>

      <ui-modal v-if="ret" :title="t('مرتجع')" width="760px" @close="ret = null">
        <div class="pqe-sub"><button :class="{ on: ret.tab === 'ref' }" @click="ret.tab = 'ref'">{{ t('بالفاتورة الأصلية') }}</button><button :class="{ on: ret.tab === 'dir' }" @click="ret.tab = 'dir'">{{ t('بلا فاتورة') }}</button></div>
        <div v-if="ret.tab === 'ref'">
          <div class="pqe-bar"><input class="qi grow" v-model="ret.q" :placeholder="t('رقم الفاتورة — اتركه فارغاً لأحدث الفواتير')" @keyup.enter="retSearch" @input="ret.ref = null"><button class="qb" @click="retSearch"><i class="fas fa-search"></i></button></div>
          <div class="tbw" v-if="!ret.ref" style="max-height:380px"><table class="qt"><thead><tr><th>{{ t('الرقم') }}</th><th>{{ t('التاريخ') }}</th><th>{{ t('العميل') }}</th><th class="n">{{ t('الإجمالي') }}</th><th></th></tr></thead>
            <tbody><tr v-for="s in ret.sales" :key="s.id"><td class="n b">{{ s.number }}</td><td class="now">{{ E.dt(s.at) }}</td><td>{{ s.customer_name || '—' }}</td><td class="n">{{ E.money(s.total) }}</td><td><button class="qb xs" @click="retPick(s)">{{ t('اختيار') }}</button></td></tr></tbody></table>
            <ui-empty v-if="!ret.sales.length" :msg="t('لا فواتير')"></ui-empty></div>
          <div v-else>
            <div class="gap sm" style="margin-bottom:8px"><span class="b">{{ ret.ref.number }}</span><span class="muted">{{ E.dt(ret.ref.at) }}</span><span>{{ ret.ref.customer_name || t('عميل نقدي') }}</span><button class="qb xs" @click="ret.ref = null">{{ t('تغيير') }}</button></div>
            <div class="tbw" style="max-height:340px"><table class="qt"><thead><tr><th>{{ t('الصنف') }}</th><th class="n">{{ t('الكمية') }}</th><th class="n">{{ t('السعر') }}</th><th style="width:110px">{{ t('مرتجع') }}</th></tr></thead>
              <tbody><tr v-for="i in retRows()" :key="i.id"><td>{{ i.name }}<small class="muted" v-if="i.size_id || (i.addons || []).length"> — <template v-if="i.size_id">{{ i.size_id }}</template><template v-for="a in (i.addons || [])" :key="a.id"> + {{ a.name }}</template></small></td><td class="n">{{ E.num(i.qty) }} {{ i.unit }}</td><td class="n">{{ E.money(i.unit_price) }}</td><td><input class="qi" type="number" min="0" :max="E.num(i.qty)" step="any" v-model.number="i.ret" style="width:100%"></td></tr></tbody></table></div>
            <div class="gap" style="justify-content:space-between;margin-top:10px"><span class="b">{{ t('إجمالي المرتجع') }}: <b class="acc">{{ E.money(retTotal) }}</b></span>
              <select class="qi" v-model="ret.method"><option v-for="m in ['cash','card','wallet','credit']" :key="m" :value="m">{{ $root.mLabel(m) }}</option></select></div>
          </div>
        </div>
        <div v-else class="done" style="padding:14px"><div class="warnbox" style="text-align:right">{{ t('يُرجع الصنف بسعره الحالي ويُضاف للمخزون. لمرتجع بسعر الفاتورة الأصلية استخدم «بالفاتورة الأصلية».') }}</div></div>
        <template #f><button class="qb p" v-if="ret.tab === 'ref' && ret.ref" @click="retDo"><i class="fas fa-rotate-left"></i> {{ t('تأكيد المرتجع') }}</button><button class="qb p" v-if="ret.tab === 'dir'" @click="retDirect">{{ t('اختيار الأصناف') }}</button><button class="qb" @click="ret = null">{{ t('إلغاء') }}</button></template>
      </ui-modal>

      <ui-modal v-if="area" :title="t('حاسبة المساحة') + ' — ' + area.p.name" width="460px" @close="area = null">
        <div class="fm"><div class="row">
          <div class="c4"><label class="qk">{{ t('العرض') }} ({{ t('سم') }})</label><input class="qi" type="number" min="0" step="any" v-model.number="area.w" style="width:100%"></div>
          <div class="c6"><label class="qk">{{ t('الارتفاع') }} ({{ t('سم') }})</label><input class="qi" type="number" min="0" step="any" v-model.number="area.h" style="width:100%"></div>
          <div class="c6"><label class="qk">{{ t('هالك/فائض') }} %</label><input class="qi" type="number" min="0" step="any" v-model.number="area.waste" style="width:100%"></div>
          <div class="c12"><div class="pqe-kpis" style="margin:0"><div class="pqe-kpi"><span>{{ t('المساحة') }} م²</span><b>{{ E.num(sqm) }}</b></div><div class="pqe-kpi up"><span>{{ t('الكمية') }} م² × {{ E.money(area.p.price) }}</span><b>{{ E.money(areaQty * area.p.price) }}</b></div></div></div>
        </div></div>
        <template #f><button class="qb p" @click="areaAdd"><i class="fas fa-plus"></i> {{ t('إضافة للسلة') }}</button><button class="qb" @click="areaUnit">{{ t('بيع بالقطعة') }}</button><button class="qb" @click="area = null">{{ t('إلغاء') }}</button></template>
      </ui-modal>

      <ui-modal v-if="quick" :title="t('صنف جديد — غير موجود بالباركود')" width="460px" @close="quick = null">
        <div class="fm"><div class="row">
          <div class="c12"><label class="qk">{{ t('الباركود') }}</label><input class="qi" :value="quick.code" disabled></div>
          <div class="c12"><label class="qk">{{ t('اسم الصنف') }} <b>*</b></label><input class="qi" v-model="quick.name" @keyup.enter="quickSave"></div>
          <div class="c12"><label class="qk">{{ t('سعر البيع') }}</label><input class="qi" type="number" min="0" step="any" v-model.number="quick.price"></div>
        </div></div>
        <template #f><button class="qb p" @click="quickSave"><i class="fas fa-check"></i> {{ t('إضافة') }}</button><button class="qb" @click="quick = null">{{ t('إلغاء') }}</button></template>
      </ui-modal>

      <ui-modal v-if="sh" :title="sh.close ? t('إغلاق الوردية') : t('فتح وردية')" width="460px" @close="sh = null">
        <div v-if="sh.close">
          <div class="note" style="margin-bottom:8px">{{ t('راجع العد قبل الإغلاق — فرق العد يُسجل في تقرير Z.') }}</div>
          <div class="pqe-kpis" style="grid-template-columns:1fr 1fr"><div class="pqe-kpi up"><span>{{ t('النقدية المتوقعة') }}</span><b>{{ E.money(shift && shift.shift && shift.shift.summary.expectedCash) }}</b></div><div class="pqe-kpi bl"><span>{{ t('مبيعات الوردية') }}</span><b>{{ E.money(shift && shift.shift && shift.shift.summary.net) }}</b></div></div>
          <label class="qk">{{ t('النقدية المعدودة فعلياً') }} <b>*</b></label><input class="qi" type="number" min="0" step="any" v-model.number="sh.counted" style="width:100%">
          <label class="qk" style="margin-top:8px">{{ t('ملاحظة') }}</label><input class="qi" v-model="sh.note" style="width:100%">
        </div>
        <div v-else><label class="qk">{{ t('رصيد النقدية الافتتاحي في الدرج') }}</label><input class="qi" type="number" min="0" step="any" v-model.number="sh.opening" style="width:100%"></div>
        <template #f><button class="qb p" @click="shSave"><i class="fas fa-check"></i> {{ sh.close ? t('إغلاق وتقرير Z') : t('فتح') }}</button><button class="qb" @click="sh = null">{{ t('إلغاء') }}</button></template>
      </ui-modal>

      <ui-modal v-if="noteM" :title="t('ملاحظة للمطبخ')" width="460px" @close="noteM = null">
        <input class="qi" v-model="noteM.note" @keyup.enter="noteSave" style="width:100%" :placeholder="t('مثال: بدون بصل — زيادة صلصة')">
        <template #f><button class="qb p" @click="noteSave"><i class="fas fa-check"></i> {{ t('حفظ') }}</button><button class="qb" @click="noteM = null">{{ t('إلغاء') }}</button></template>
      </ui-modal>
    </div>`
  };
})();

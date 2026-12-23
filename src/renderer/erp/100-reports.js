// التقارير: المبيعات (باليوم أو الصنف أو التصنيف أو الكاشير أو الفرع أو الساعة أو
// طريقة الدفع أو العميل — وبمرشح صنف أو تصنيف أو نوع طلب أو طاولة)، الربح، المخزون
// وقيمته، الحركات، المشتريات، أرصدة الموردين، المصروفات، الورديات، الضريبة، أرصدة
// العملاء — وهامش ربح كل صنف ونسبة تكلفة الطعام، والهالك، وفروق الجرد، والخصومات
// والإلغاءات والمرتجعات، والاستهلاك والفرق — تصدير CSV وExcel وPDF وطباعة A4.
(function () {
  const E = window.PQERP;
  E.screens = E.screens || {};
  const REPORTS = [
    { id: 'sales', l: 'المبيعات', icon: 'fa-cart-shopping' }, { id: 'profit', l: 'الربح', icon: 'fa-chart-line' },
    { id: 'margins', l: 'هامش الربح لكل صنف', icon: 'fa-chart-column' }, { id: 'stock', l: 'المخزون وقيمته', icon: 'fa-warehouse' }, { id: 'moves', l: 'حركات المخزون', icon: 'fa-arrows-turn-to-dots' },
    { id: 'consumption', l: 'الاستهلاك والفرق', icon: 'fa-flask', need: 'stock' }, { id: 'countVar', l: 'فروق الجرد', icon: 'fa-clipboard-check', need: 'stock' },
    { id: 'waste', l: 'الهالك', icon: 'fa-recycle', need: 'wastes' }, { id: 'purch', l: 'المشتريات', icon: 'fa-truck-fast' }, { id: 'sup', l: 'أرصدة الموردين', icon: 'fa-building' },
    { id: 'exp', l: 'المصروفات', icon: 'fa-receipt' }, { id: 'shifts', l: 'الورديات', icon: 'fa-clock' }, { id: 'vat', l: 'الضريبة', icon: 'fa-percent' },
    { id: 'discounts', l: 'الخصومات والإلغاءات', icon: 'fa-hand-holding-dollar' }, { id: 'cust', l: 'أرصدة العملاء', icon: 'fa-users' }
  ];
  const GROUPS = [['day', 'باليوم'], ['month', 'بالشهر'], ['item', 'بالصنف'], ['category', 'بالتصنيف'], ['cashier', 'بالكاشير'], ['branch', 'بالفرع'], ['hour', 'بالساعة'], ['payment', 'بطريقة الدفع'], ['customer', 'بالعميل']];
  const M = (k) => ({ key: k, fmt: (v) => E.money(v) }), N = (k) => ({ key: k, fmt: (v) => E.num(v) }), S = (k) => ({ key: k });
  const KIND = { sold: 'يُباع كما هو', made: 'يُحضَّر من وصفة', ingredient: 'مكوّن خام' };
  const OTYPES = [['dine_in', 'صالة'], ['takeaway', 'سفري'], ['delivery', 'توصيل']];
  const METHOD = { sales: 'reports.sales', profit: 'reports.sales', margins: 'reports.margins', stock: 'reports.stock', moves: 'reports.movements', consumption: 'reports.consumption', countVar: 'reports.countVar',
    waste: 'reports.waste', purch: 'reports.purchases', sup: 'reports.supplierBalances', exp: 'reports.expenses', shifts: 'reports.shifts', vat: 'reports.vat', discounts: 'reports.discounts', cust: 'reports.customers' };
  E.screens.reports = {
    data: () => ({ REPORTS, GROUPS, OTYPES, id: 'sales', from: E.monthStart(), to: E.today(), group: 'day', type: '', d: null,
      // مرشحات المبيعات: صنف وتصنيف ونوع طلب وطاولة
      fp: '', fpName: '', fc: '', fot: '', ft: '', cats: [], tables: [], pk: null, all: false }),
    computed: {
      // التقارير التي يملكها المستخدم (الهالك وفروق الجرد والاستهلاك لمن يرى المخزون)
      list() { return REPORTS.filter(r => !r.need || E.view(r.need) || (r.need === 'stock' && E.can().stock)); },
      title() { const r = REPORTS.find(x => x.id === this.id); return r ? r.l : ''; },
      hasRange() { return !['stock', 'sup', 'cust'].includes(this.id); },
      perItem() { return this.group === 'item' || this.group === 'category'; },
      // مرشح الصنف والتصنيف يقيس أسطر ما يطابقها، فلا يُعرض مع التجميع بطريقة الدفع
      canFilter() { return this.group !== 'payment'; },
      isRest() { const p = E.profNow(); return !!(p && p.flags && p.flags.tables); },
      // يحوّل بيانات التقرير إلى أعمدة صفوف موحدة (جدول + طباعة + تصدير)
      view() {
        const d = this.d;
        if (!d) return { cols: [], rows: [], sub: '' };
        const B = E.S.branchId && E.branch() ? ' — ' + E.branch().name : '';
        const R = this.from + ' ← ' + this.to;
        // كاشير مجهول الاسم (حُذف من البرنامج أو بيع بلا دخول): عبارة مفهومة بدل رمزه
        const rows = (d.rows || []).map(r => (this.group === 'cashier' && r.unknown) ? Object.assign({}, r, { label: E.t(r.rawId ? 'مستخدم محذوف' : 'بلا مستخدم') }) : r);
        switch (this.id) {
          case 'sales': return { sub: R + B, cols: [{ key: 'label', label: this.groupName() }, { key: 'count', label: 'الفواتير' }].concat(this.perItem ? [N('qty')] : []).concat([M('total')]).concat(this.perItem ? [M('cost'), M('profit')] : []), rows, foot: { total: d.total }, footKey: 'total' };
          case 'profit': return { sub: R + B, cols: [{ key: 'label', label: 'الصنف' }, N('qty'), M('total'), M('cost'), M('profit'), { key: 'margin', label: 'الهامش %', fmt: (v) => v + '%' }],
            rows: d.rows.map(r => Object.assign({}, r, { margin: r.total > 0 ? Math.round(r.profit / r.total * 1000) / 10 : 0 })) };
          // هامش ربح كل صنف من مبيعاته، وتكلفته الفعلية وقت البيع، ونسبة تكلفة الطعام من وصفته بأسعار اليوم
          case 'margins': return { sub: R + B, cols: [S('name'), S('sku'), { key: 'kind', label: 'النوع', fmt: (v) => E.t(KIND[v] || v || '—') }, N('qty'), M('sales'), M('returns'), M('net'), M('cost'), M('profit'), { key: 'margin', label: 'الهامش %', fmt: (v) => v + '%' },
              M('recipe_cost'), { key: 'food_cost', label: 'تكلفة الطعام %', fmt: (v) => v == null ? '—' : v + '%' }],
            rows: d.rows, foot: { total: d.totals.profit }, footKey: 'profit' };
          case 'stock': return { sub: (E.S.branchId && E.branch() ? E.branch().name : E.t('كل الفروع')) + ' · ' + E.today(), cols: [{ key: 'label', label: 'الصنف' }, S('sku'), S('unit'), N('qty'), M('cost'), M('value')],
            rows: d.rows.map(r => ({ label: r.name, sku: r.sku, unit: r.unit, qty: r.qty, cost: r.cost, value: r.value })), foot: { total: d.totalCost }, footKey: 'value' };
          case 'moves': return { sub: R + B, cols: [{ key: 'label', label: 'الحركة' }, { key: 'n', label: 'عدد' }, N('qty_in'), N('qty_out')],
            rows: (d.summary || []).map(s => ({ label: (d.reasons || {})[s.reason] || s.reason, n: s.n, qty_in: s.qty_in, qty_out: s.qty_out })) };
          case 'purch': return { sub: R + B, cols: [{ key: 'label', label: 'الفاتورة / المورد' }, S('date'), S('branch'), M('total'), M('paid')],
            rows: d.rows.map(r => ({ label: r.number + ' — ' + (r.supplier_name || '—'), date: r.date, branch: r.branch_name, total: r.total, paid: r.paid })), foot: { total: d.totals && d.totals.total }, footKey: 'total' };
          case 'sup': return { sub: E.today(), cols: [{ key: 'label', label: 'المورد' }, S('phone'), M('balance')], rows: d.rows.map(r => ({ label: r.name, phone: r.phone, balance: r.balance })), foot: { total: d.owed }, footKey: 'balance' };
          case 'exp': return { sub: R + B, cols: [S('date'), { key: 'label', label: 'البند' }, S('branch'), M('amount'), S('note')],
            rows: d.rows.map(r => ({ date: r.date, label: r.category_name || 'بدون بند', branch: r.branch_name, amount: r.amount, note: r.note })), foot: { total: d.total }, footKey: 'amount' };
          case 'shifts': return { sub: R + B, cols: [{ key: 'label', label: 'الوردية' }, S('branch'), S('user'), M('sales'), M('expected'), M('counted'), M('diff')],
            rows: d.rows.map(r => ({ label: r.number, branch: r.branch_name, user: r.user_name, sales: r.summary.net, expected: r.summary.expectedCash, counted: r.summary.countedCash, diff: r.summary.diff })) };
          case 'cust': return { sub: E.today(), cols: [{ key: 'label', label: 'العميل' }, S('phone'), M('balance')], rows: d.rows.map(r => ({ label: r.name, phone: r.phone, balance: r.v })), foot: { total: d.total }, footKey: 'balance' };
          // الاستهلاك: فعلي = أول المدة + مشتريات + وارد − صادر − آخر المدة، ونظري = ما خصمته الوصفات — والفرق بينهما
          case 'consumption': return { sub: R + B, cols: [S('name'), S('unit'), N('opening'), N('purchases'), N('tin'), N('tout'), N('theo'), N('closing'), N('actual'), N('diff'), N('waste'), N('count_adj'), N('adjust'), M('value')],
            rows: d.rows.map(r => Object.assign({}, r, { purchases: E.num((Number(r.purchases) || 0) + (Number(r.opening_in) || 0)) })), foot: { total: d.totals.value }, footKey: 'value' };
          case 'countVar': return { sub: R + B, cols: [{ key: 'label', label: 'الجرد' }, S('branch_name'), N('n'), N('n_var'), M('value'), S('by_name')],
            rows: d.rows.map(r => Object.assign({}, r, { label: r.number })), foot: { total: d.total }, footKey: 'value' };
          case 'waste': return { sub: R + B, cols: [{ key: 'label', label: 'السبب' }, { key: 'n', label: 'سجلات', fmt: (v) => E.num(v) }, N('qty'), M('v')], rows: d.byReason, foot: { total: d.costTotal }, footKey: 'v' };
          case 'discounts': return { sub: R + B, cols: [{ key: 'at', label: 'الوقت', fmt: (v) => E.dt(v) }, { key: 'actionLabel', label: 'العملية', fmt: (v) => E.t(v) }, S('requested_name'), S('approved_name'), M('amount'), S('reason'),
              { key: 'used', label: 'الحالة', fmt: (v, r) => E.t(r.used ? 'استُخدمت' : 'لم تُستخدم') }], rows: d.approvals };
          default: return { cols: [], rows: [], sub: '' };
        }
      }
    },
    watch: { 'E.S.branchId'() { this.tablesLoad(); this.load(); } },
    mounted() { this.tablesLoad(); this.load(); },
    methods: {
      t(s) { return E.t(s); },
      groupName() { const g = this.GROUPS.find(x => x[0] === this.group); return g ? g[1].slice(1) : ''; },
      rangeOf(k) { const r = E.range(k); this.from = r.from; this.to = r.to; this.load(); },
      async load() {
        const a = { from: this.from, to: this.to, branch_id: E.S.branchId };
        const id = this.id;
        const args = id === 'profit' ? Object.assign(a, { group_by: 'item' }) : id === 'sales' ? Object.assign(a, { group_by: this.group, type: this.type || undefined }) : a;
        if (id === 'sales' && this.canFilter) { if (this.fp) args.product_id = this.fp; if (this.fc) args.category_id = this.fc; }
        if (id === 'sales') { if (this.fot) args.order_type = this.fot; if (this.ft) args.table_id = this.ft; }
        if (id === 'margins' || id === 'consumption') args.business_type = E.S.profId;
        if (id === 'consumption' && this.all) args.all = true;
        this.d = await E.run(() => E.call(METHOD[id], args));
      },
      pick(id) { this.id = id; this.d = null; this.load(); },
      // ---------- مرشحات المبيعات ----------
      async catsLoad() { if (this.cats.length) return; this.cats = (await E.run(() => E.call('catalog.categories', { business_type: E.S.profId }))) || []; },
      async tablesLoad() {
        if (!this.isRest || !E.S.branchId) { this.tables = []; return; }
        try { const m = await E.call('restaurant.map', { branch_id: E.S.branchId }); this.tables = (m && m.areas || []).reduce((s, x) => s.concat(x.tables || []), []); } catch (_) { this.tables = []; }
      },
      openPick() { this.pk = { q: '', hits: [] }; },
      async pkSearch() { const q = this.pk.q.trim(); if (!q) return; const l = await E.run(() => E.call('catalog.list', { q, limit: 8, business_type: E.S.profId })); if (l) this.pk.hits = l.rows || []; },
      pkPick(p) { this.fp = p.id; this.fpName = p.name; this.pk = null; this.load(); },
      fpClear() { this.fp = ''; this.fpName = ''; this.load(); },
      // ---------- تصدير وطباعة ----------
      printCols() { const v = this.view; return v.cols.map(c => ({ key: c.key, label: E.t(c.label), n: !!c.fmt, fmt: c.fmt ? (x, r) => String(c.fmt(x, r)) : undefined })); },
      expBar() { const v = this.view; return E.exportBar(this.id + '-' + this.from, E.t(this.title), v.sub, this.printCols(), v.rows, v.foot ? { key: v.footKey, total: v.foot.total } : null); },
      async doExport() {
        const v = this.view;
        if (!v.rows.length) return E.toast('لا بيانات للتصدير', 'er');
        await E.saveCsv(this.title + ' ' + this.from + '.csv', v.cols.map(c => ({ key: c.key, label: E.t(c.label) })), v.rows);
      },
      async doPrint() {
        const v = this.view;
        if (!v.rows.length) return E.toast('لا بيانات للطباعة', 'er');
        await E.reportPrint(E.t(this.title), this.printCols(), v.rows, v.sub, v.foot ? { key: v.footKey, total: v.foot.total } : null);
      },
      mvTxt(m) { return ((this.d && this.d.reasons) || {})[m.reason] || m.reason; },
      sgn(v) { return E.num(v); }
    },
    template: `<div class="pqe-grid" style="grid-template-columns:210px minmax(0,1fr);align-items:start">
      <div class="pqe-card" style="padding:8px;display:flex;flex-direction:column;gap:3px">
        <button v-for="r in list" :key="r.id" class="pqe-tab" style="width:100%" :class="{ on: id === r.id }" @click="pick(r.id)"><i class="fas" :class="r.icon"></i>{{ t(r.l) }}</button>
      </div>
      <div>
        <div class="pqe-bar">
          <template v-if="hasRange"><input type="date" class="qi" style="width:150px" v-model="from" @change="load"><span class="muted">←</span><input type="date" class="qi" style="width:150px" v-model="to" @change="load">
            <button class="qb sm" @click="rangeOf('day')">{{ t('اليوم') }}</button><button class="qb sm" @click="rangeOf('month')">{{ t('هذا الشهر') }}</button><button class="qb sm" @click="rangeOf('year')">{{ t('هذا العام') }}</button></template>
          <template v-if="id === 'sales'"><select class="qi" v-model="group" @change="load"><option v-for="g in GROUPS" :key="g[0]" :value="g[0]">{{ t('تجميع') }} {{ t(g[1]) }}</option></select>
            <select class="qi" v-model="type" @change="load"><option value="">{{ t('مبيعات ومرتجعات') }}</option><option value="sale">{{ t('المبيعات فقط') }}</option><option value="return">{{ t('المرتجعات فقط') }}</option></select>
            <select class="qi" v-model="fot" @change="load" v-if="isRest"><option value="">{{ t('كل أنواع الطلبات') }}</option><option v-for="o in OTYPES" :key="o[0]" :value="o[0]">{{ t(o[1]) }}</option></select>
            <select class="qi" v-model="ft" @change="load" v-if="isRest && tables.length"><option value="">{{ t('كل الطاولات') }}</option><option v-for="x in tables" :key="x.id" :value="x.id">{{ x.name }}</option></select>
            <template v-if="canFilter && group !== 'category'"><select class="qi" v-model="fc" @change="load" @focus="catsLoad"><option value="">{{ t('كل التصنيفات') }}</option><option v-for="c in cats" :key="c.id" :value="c.id">{{ c.name }}</option></select>
              <button class="qb" @click="openPick"><i class="fas fa-filter"></i> {{ fp ? fpName : t('كل الأصناف') }}</button><button class="qb xs" v-if="fp" @click="fpClear" :title="t('إزالة المرشح')"><i class="fas fa-xmark"></i></button></template>
          </template>
          <label class="qck" v-if="id === 'consumption'"><input type="checkbox" v-model="all" @change="load">{{ t('كل الأصناف المتتبعة') }}</label>
          <span class="grow"></span>
          <button class="qb" @click="doPrint"><i class="fas fa-print"></i> {{ t('طباعة') }}</button>
          <span class="gap"><button class="qb xs" v-for="b in expBar()" :key="b.l" @click="b.fn" :title="t(b.l)" :disabled="!view.rows.length"><i class="fas" :class="b.icon"></i> {{ t(b.l) }}</button></span>
        </div>

        <template v-if="id === 'vat' && d">
          <div class="pqe-kpis">
            <div class="pqe-kpi up"><span>{{ t('ضريبة المخرجات (المبيعات)') }}</span><b>{{ E.money(d.salesTax) }}</b><small>{{ E.money(d.salesNet) }}</small></div>
            <div class="pqe-kpi bl"><span>{{ t('ضريبة المدخلات (المشتريات)') }}</span><b>{{ E.money(d.purchasesTax) }}</b><small>{{ E.money(d.purchasesNet) }}</small></div>
            <div class="pqe-kpi" :class="d.netTax >= 0 ? 'dn' : 'up'"><span>{{ t('الضريبة المستحقة') }}</span><b>{{ E.money(d.netTax) }}</b></div>
          </div>
          <div class="note">{{ t('صافي القيمة للبيع' ) }}: {{ E.money(d.salesNet) }} · {{ t('صافي القيمة للشراء') }}: {{ E.money(d.purchasesNet) }} · {{ t('الفترة') }}: {{ from }} ← {{ to }}</div>
        </template>
        <template v-else>
          <!-- الخصومات والإلغاءات: بطاقات ثم الموافقات ثم الملغيات ثم المرتجعات -->
          <template v-if="id === 'discounts' && d">
            <div class="pqe-kpis">
              <div class="pqe-kpi yl"><span>{{ t('خصومات الفواتير') }}</span><b>{{ E.money(d.totals.discount) }}</b><small>{{ E.money(d.totals.salesTotal) }}</small></div>
              <div class="pqe-kpi dn"><span>{{ t('فواتير ملغاة') }}</span><b>{{ E.money(d.totals.voids) }}</b><small>{{ d.totals.voidsCount }} {{ t('فاتورة') }}</small></div>
              <div class="pqe-kpi bl"><span>{{ t('المرتجعات') }}</span><b>{{ E.money(d.totals.returns) }}</b><small>{{ d.totals.returnsCount }}</small></div>
              <div class="pqe-kpi"><span>{{ t('موافقات') }}</span><b>{{ d.totals.approvalsCount }}</b><small>{{ E.money(d.totals.approvedAmount) }}</small></div>
            </div>
            <div class="b sm" style="margin:4px 0 6px">{{ t('الموافقات') }} — {{ t('من طلبها ومن وافق') }}</div>
          </template>
          <div class="tbw"><table class="qt"><thead><tr><th v-for="c in view.cols" :key="c.key" :class="{ n: !!c.fmt }">{{ t(c.label) }}</th></tr></thead>
            <tbody><tr v-for="(r, i) in view.rows" :key="i"><td v-for="c in view.cols" :key="c.key" :class="{ n: !!c.fmt }">{{ c.fmt ? c.fmt(r[c.key], r) : (r[c.key] == null ? '' : r[c.key]) }}</td></tr>
              <tr class="tot" v-if="view.foot && view.rows.length"><td v-for="(c, i) in view.cols" :key="c.key" :class="{ n: !!c.fmt }">{{ i === 0 ? t('الإجمالي') : (c.key === view.footKey ? E.money(view.foot.total) : '') }}</td></tr></tbody></table>
            <ui-empty v-if="d && !view.rows.length" :msg="t('لا بيانات في هذه الفترة')"></ui-empty></div>
          <div v-if="id === 'moves' && d && d.rows && d.rows.length" class="tbw" style="margin-top:12px"><table class="qt"><thead><tr><th>{{ t('التاريخ') }}</th><th>{{ t('الصنف') }}</th><th>{{ t('الفرع') }}</th><th>{{ t('الحركة') }}</th><th class="n">{{ t('الكمية') }}</th><th>{{ t('ملاحظة') }}</th></tr></thead>
            <tbody><tr v-for="m in d.rows.slice(0, 200)" :key="m.id"><td class="now muted">{{ E.dt(m.at) }}</td><td>{{ m.product_name }}</td><td>{{ m.branch_name }}</td><td><span class="tag" :class="m.qty >= 0 ? 'ok' : 'mid'">{{ mvTxt(m) }}</span></td><td class="n" :class="m.qty >= 0 ? 'acc' : 'red'">{{ m.qty > 0 ? '+' : '' }}{{ E.num(m.qty) }}</td><td class="muted sm">{{ m.note }}</td></tr></tbody></table></div>
          <template v-if="id === 'discounts' && d">
            <div class="b sm" style="margin:12px 0 6px">{{ t('الفواتير الملغاة') }}</div>
            <div class="tbw"><table class="qt"><thead><tr><th>{{ t('الفاتورة') }}</th><th>{{ t('الوقت') }}</th><th class="n">{{ t('القيمة') }}</th><th>{{ t('السبب') }}</th><th>{{ t('نفذها') }}</th><th>{{ t('وافق') }}</th></tr></thead>
              <tbody><tr v-for="v in d.voids" :key="v.id"><td class="n b">{{ v.number }}</td><td class="now">{{ E.dt(v.void_at) }}</td><td class="n">{{ E.money(v.total) }}</td><td>{{ v.void_reason }}</td><td>{{ v.by_name }}</td><td>{{ v.approved_name || '—' }}</td></tr></tbody></table><ui-empty v-if="!d.voids.length"></ui-empty></div>
            <div class="b sm" style="margin:12px 0 6px">{{ t('المرتجعات') }}</div>
            <div class="tbw"><table class="qt"><thead><tr><th>{{ t('الرقم') }}</th><th>{{ t('الفاتورة الأصلية') }}</th><th class="n">{{ t('المبلغ') }}</th><th>{{ t('نفذها') }}</th><th>{{ t('وافق') }}</th><th>{{ t('ملاحظة') }}</th></tr></thead>
              <tbody><tr v-for="r in d.returns" :key="r.id"><td class="n b">{{ r.number }}</td><td class="n muted">{{ r.ref_sale_id ? r.ref_sale_id.slice(0, 8) : '—' }}</td><td class="n">{{ E.money(-r.total) }}</td><td>{{ r.by_name }}</td><td>{{ r.approved_name || '—' }}</td><td class="muted sm">{{ r.note }}</td></tr></tbody></table><ui-empty v-if="!d.returns.length"></ui-empty></div>
          </template>
          <template v-if="id === 'countVar' && d">
            <div class="b sm" style="margin:12px 0 6px">{{ t('أكبر البنود فرقاً') }}</div>
            <div class="tbw"><table class="qt"><thead><tr><th>{{ t('الجرد') }}</th><th>{{ t('الصنف') }}</th><th class="n">{{ t('رصيد النظام') }}</th><th class="n">{{ t('العد الفعلي') }}</th><th class="n">{{ t('الفرق') }}</th><th class="n">{{ t('القيمة') }}</th></tr></thead>
              <tbody><tr v-for="l in d.lines" :key="l.count_id + l.product_id"><td class="n muted">{{ l.number }}</td><td>{{ l.name }}</td><td class="n">{{ E.num(l.system_qty) }}</td><td class="n">{{ E.num(l.counted_qty) }}</td><td class="n" :class="l.diff < 0 ? 'red' : 'acc'">{{ l.diff > 0 ? '+' : '' }}{{ E.num(l.diff) }} {{ l.unit }}</td><td class="n">{{ E.money(l.v) }}</td></tr></tbody></table></div>
          </template>
          <template v-if="id === 'waste' && d">
            <div class="b sm" style="margin:12px 0 6px">{{ t('بالأصناف') }}</div>
            <div class="tbw"><table class="qt"><thead><tr><th>{{ t('الصنف') }}</th><th class="n">{{ t('الكمية') }}</th><th class="n">{{ t('القيمة بالتكلفة') }}</th><th class="n">{{ t('مرات') }}</th></tr></thead>
              <tbody><tr v-for="x in d.byProduct" :key="x.id"><td>{{ x.name }} <span class="muted sm">{{ x.sku }}</span></td><td class="n">{{ E.num(x.qty) }} {{ x.unit }}</td><td class="n red b">{{ E.money(x.v) }}</td><td class="n">{{ x.n }}</td></tr></tbody></table></div>
            <div class="b sm" style="margin:12px 0 6px">{{ t('بالفرع') }}</div>
            <div class="tbw"><table class="qt"><thead><tr><th>{{ t('الفرع') }}</th><th class="n">{{ t('سجلات') }}</th><th class="n">{{ t('القيمة') }}</th></tr></thead>
              <tbody><tr v-for="(x, i) in d.byBranch" :key="i"><td>{{ x.label }}</td><td class="n">{{ x.n }}</td><td class="n">{{ E.money(x.v) }}</td></tr></tbody></table></div>
            <div class="b sm" style="margin:12px 0 6px">{{ t('السجلات') }}</div>
            <div class="tbw"><table class="qt"><thead><tr><th>{{ t('الرقم') }}</th><th>{{ t('التاريخ') }}</th><th>{{ t('السبب') }}</th><th>{{ t('الفرع') }}</th><th class="n">{{ t('القيمة') }}</th><th>{{ t('سجله') }}</th><th>{{ t('ملاحظة') }}</th></tr></thead>
              <tbody><tr v-for="w in d.rows.slice(0, 300)" :key="w.id"><td class="n b">{{ w.number }}</td><td class="now">{{ E.dt(w.at) }}</td><td>{{ t(w.reasonLabel) }}</td><td>{{ w.branch_name }}</td><td class="n">{{ E.money(w.cost_total) }}</td><td>{{ w.by_name }}</td><td class="muted sm">{{ w.note }}</td></tr></tbody></table></div>
          </template>
          <template v-if="id === 'consumption' && d && d.rows.length">
            <div class="pqe-kpis" style="margin-top:12px">
              <div class="pqe-kpi bl"><span>{{ t('الاستهلاك النظري') }}</span><b>{{ E.num(d.totals.theo) }}</b></div>
              <div class="pqe-kpi up"><span>{{ t('الاستهلاك الفعلي') }}</span><b>{{ E.num(d.totals.actual) }}</b></div>
              <div class="pqe-kpi" :class="Math.abs(d.totals.diff) > 0.004 ? 'dn' : ''"><span>{{ t('الفرق') }}</span><b>{{ E.num(d.totals.diff) }}</b><small>{{ E.money(d.totals.value) }}</small></div>
              <div class="pqe-kpi yl"><span>{{ t('منها هالك') }}</span><b>{{ E.num(d.totals.waste) }}</b></div>
              <div class="pqe-kpi"><span>{{ t('وفروق جرد') }}</span><b>{{ E.num(d.totals.count_adj) }}</b></div>
            </div>
            <div class="note">{{ t('الفعلي = رصيد أول المدة + المشتريات + الوارد − الصادر − رصيد آخر المدة. النظري = ما خصمته الوصفات والبيع. الفرق = الفعلي − النظري، ويُفسَّر بالهالك وفروق الجرد والتعديلات.') }}</div>
          </template>
        </template>
      </div>

      <ui-modal v-if="pk" :title="t('تصفية بصنف')" width="560px" @close="pk = null">
        <div class="pos-search"><input class="qi" v-model="pk.q" :placeholder="t('ابحث باسم الصنف أو الكود ثم Enter')" @keyup.enter="pkSearch" autofocus><button class="qb" @click="pkSearch"><i class="fas fa-search"></i></button></div>
        <div class="gap" style="margin-top:8px" v-if="pk.hits.length"><button class="qb sm" v-for="p in pk.hits" :key="p.id" @click="pkPick(p)">{{ p.name }} <span class="muted">{{ p.sku }}</span></button></div>
        <template #f><button class="qb" @click="pk = null">{{ t('إلغاء') }}</button></template>
      </ui-modal>
    </div>`
  };
})();

// المخزون: رصيد كل فرع وقيمته (المتتبع، أو كل أصناف القسم مع بلا تتبع)، رصيد
// افتتاحي، سجل الحركات، تحويل بين الفروع، جرد دوري وتذكيره، الهالك بسببه، وتنبيهات
(function () {
  const E = window.PQERP;
  E.screens = E.screens || {};
  const dt = (d) => d && d.length >= 10 ? d.slice(0, 10) : (d || '');
  E.screens.stock = {
    data: () => ({ sub: 'bal', q: '', cat: '', low: 0, incU: false, res: { rows: [] }, val: null, cats: [], mv: { rows: [], total: 0, reasons: {} }, mf: { from: E.addDays(-30), to: E.today(), reason: '', pq: '' },
      tr: { rows: [], total: 0 }, tm: null, adj: null, det: null, cnt: null, cl: [], showSys: 0, alerts: { low: [], near: [] }, rem: null,
      ws: { rows: [], total: 0, costTotal: 0, reasons: {}, from: E.addDays(-30), to: E.today(), reason: '' }, wst: null, wdet: null, op: null }),
    computed: {
      ro() { return E.S.session.readOnly || !E.can().stock; },
      canTr() { return E.can().stock; },
      canWaste() { return !E.S.session.readOnly && !!E.can().wastes; },
      allBr() { return !E.S.branchId; },
      allOne() { return E.S.branches.length <= 1; },
      // تبويبات المخزون: الهالك لمن يراه
      subs() {
        const s = [['bal', 'الأرصدة'], ['mv', 'الحركات'], ['tr', 'التحويلات'], ['cnt', 'الجرد']];
        if (E.view('wastes')) s.push(['ws', 'الهالك']);
        s.push(['al', 'التنبيهات']);
        return s;
      },
      hasRecipes() { const p = E.profNow(); return !!(p && p.flags && p.flags.recipes); },
      mvRows() { const p = this.mf.pq.trim(); return p ? this.mv.rows.filter(r => (r.product_name || '').includes(p) || (r.sku || '').includes(p)) : this.mv.rows; },
      expSub() { return (E.branch() ? E.branch().name : E.t('كل الفروع')) + ' · ' + E.today(); }
    },
    watch: { 'E.S.branchId'() { this.reload(); } },
    mounted() { this.reload(); this.reminder(); },
    methods: {
      t(s) { return E.t(s); },
      async reload() { await this.loadCats(); this.refresh(); },
      async loadCats() { this.cats = (await E.run(() => E.call('catalog.categories', { business_type: E.S.profId }))) || []; },
      async refresh() {
        if (this.sub === 'bal') { await this.bal(); }
        else if (this.sub === 'mv') await this.moves();
        else if (this.sub === 'tr') await this.transfers();
        else if (this.sub === 'cnt') await this.countsList();
        else if (this.sub === 'ws') await this.wastes();
        else if (this.sub === 'al') await this.alertsLoad();
      },
      async bal() {
        const a = { branch_id: E.S.branchId, q: this.q, category_id: this.cat, only_low: this.low, limit: 2000, business_type: E.S.profId, include_untracked: this.incU || undefined };
        const [r, v] = await Promise.all([E.run(() => E.call('stock.balance', a)), E.run(() => E.call('stock.valuation', a))]);
        this.res = r || { rows: [] }; this.val = v || null;
      },
      // تذكير الجرد الدوري (من تنبيهات اللوحة): الفروع التي حان موعد جردها
      async reminder() {
        if (!E.view('reports')) return;
        try { const d = await E.call('reports.dashboard', { from: E.today(), to: E.today() }); this.rem = (d && d.alerts && d.alerts.countDue) ? { n: d.alerts.countDue, rows: (d.countRows || []).slice(0, 4) } : null; }
        catch (_) { this.rem = null; }
      },
      // ملخص الحركات بالسبب مع التفاصيل
      cntDiff(r) { return r.counted_qty === '' || r.counted_qty == null ? null : E.num(Number(r.counted_qty) - Number(r.qty)); },
      async moves() { this.mv = (await E.run(() => E.call('reports.movements', { branch_id: E.S.branchId, from: this.mf.from, to: this.mf.to, reason: this.mf.reason, limit: 300, business_type: E.S.profId }))) || this.mv; },
      sum(list, key) { return list.reduce((s, r) => s + (Number(r[key]) || 0), 0); },
      async transfers() { this.tr = (await E.run(() => E.call('transfers.list', { limit: 200 }))) || { rows: [], total: 0 }; },
      openTr() { if (E.S.branches.length < 2) return E.toast('تحتاج فرعين على الأقل لتحويل', 'er'); this.tm = { from_branch: E.S.branchId || (E.S.branches[0] || {}).id, to_branch: '', note: '', lines: [] }; },
      async saveTr() {
        const t = this.tm;
        if (!t.from_branch || !t.to_branch) return E.toast('اختر الفرعين', 'er');
        const items = t.lines.filter(l => Number(l.qty) > 0).map(l => ({ product_id: l.product_id, qty: Number(l.qty) }));
        if (!items.length) return E.toast('أضف أصنافاً للتحويل', 'er');
        const r = await E.run(() => E.call('transfers.create', { from_branch: t.from_branch, to_branch: t.to_branch, items, note: t.note }));
        if (r) { E.toast('تم التحويل — ' + r.number); this.tm = null; this.transfers(); }
      },
      async receive(t) { const r = await E.run(() => E.call('transfers.receive', { id: t.id })); if (r) { E.toast('سُجل استلام التحويل'); this.transfers(); } },
      async cancelTr(t) {
        if (!(await E.confirm('إلغاء التحويل ' + t.number + '؟ تُعكس حركات المخزون.', 'إلغاء تحويل', 'إلغاء'))) return;
        const r = await E.run(() => E.call('transfers.cancel', { id: t.id, reason: 'إلغاء من المخزون' }));
        if (r) { E.toast('أُلغي التحويل'); this.transfers(); }
      },
      needBranch() { if (E.S.branchId || E.S.branches.length <= 1) return true; E.toast('اختر الفرع أولاً من الشريط العلوي', 'er'); return false; },
      openAdj() { this.adj = { branch_id: E.S.branchId || (E.S.branches[0] || {}).id, note: '', lines: [] }; },
      async saveAdj() {
        const a = this.adj;
        const items = a.lines.map(l => ({ product_id: l.product_id, qty: Number(l.qty) || 0, batch_no: l.batch_no, expiry: l.expiry })).filter(l => l.qty !== 0);
        if (!items.length) return E.toast('أدخل كمية (موجبة للزيادة وسالبة للنقص)', 'er');
        const r = await E.run(() => E.call('stock.adjust', { branch_id: a.branch_id, items, note: a.note }));
        if (r) { E.toast('سُجل التعديل (' + r.moves + ' حركة)'); this.adj = null; this.bal(); }
      },
      // ---------- رصيد افتتاحي: أول ما يملأ به المطعم أو المتجر مخزنه ----------
      openOp() { if (!this.needBranch()) return; this.op = { branch_id: E.S.branchId || (E.S.branches[0] || {}).id, note: '', lines: [] }; },
      async saveOp() {
        const o = this.op;
        const items = o.lines.filter(l => Number(l.qty) > 0).map(l => ({ product_id: l.product_id, qty: Number(l.qty), cost: Number(l.cost) > 0 ? Number(l.cost) : undefined }));
        if (!items.length) return E.toast('أدخل كمية صنف واحد على الأقل', 'er');
        const r = await E.run(() => E.call('stock.opening', { branch_id: o.branch_id, items, note: o.note }));
        if (r) { E.toast('سُجل رصيد افتتاحي لـ ' + r.moves + ' صنف' + (r.skipped && r.skipped.length ? ' — تُخطي ' + r.skipped.length + ': ' + r.skipped.slice(0, 3).join('، ') + (r.skipped.length > 3 ? '…' : '') : '')); this.op = null; this.bal(); }
      },
      // ---------- الهالك ----------
      async wastes() { this.ws = (await E.run(() => E.call('wastes.list', { branch_id: E.S.branchId, from: this.ws.from, to: this.ws.to, reason: this.ws.reason, limit: 300 }))) || this.ws; },
      async openWaste() { if (!this.needBranch()) return; if (!Object.keys(this.ws.reasons || {}).length) await this.wastes(); this.wst = { branch_id: E.S.branchId || (E.S.branches[0] || {}).id, reason: 'spoilage', note: '', lines: [] }; },
      async saveWaste() {
        const w = this.wst;
        const items = w.lines.filter(l => Number(l.qty) > 0).map(l => ({ product_id: l.product_id, qty: Number(l.qty), cost: Number(l.cost) || 0, batch_no: l.batch_no, expiry: l.expiry }));
        if (!items.length) return E.toast('أدخل كمية صنف واحد على الأقل', 'er');
        const r = await E.run(() => E.call('wastes.create', { branch_id: w.branch_id, reason: w.reason, note: w.note, items }));
        if (r) { E.toast('سُجل الهالك ' + r.number + ' — ' + E.money(r.cost_total)); this.wst = null; this.wastes(); this.bal(); }
      },
      async wasteGet(w) { this.wdet = await E.run(() => E.call('wastes.get', { id: w.id })); },
      async detail(p) { this.det = await E.run(() => E.call('stock.detail', { id: p.id, branch_id: E.S.branchId })); },
      // الجرد لفرع بعينه: بلا فرع محدد لا يُفترض أول فرع
      async openCount() {
        const bid = E.S.branchId;
        if (!bid) return E.toast('اختر الفرع أولاً من الشريط العلوي', 'er');
        const r = await E.run(() => E.call('counts.sheet', { branch_id: bid, category_id: this.cat, business_type: E.S.profId }));
        if (r) this.cnt = { branch_id: bid, branch_name: r.branch.name, note: '', rows: r.rows.map(x => Object.assign({}, x, { counted_qty: '' })) };
      },
      async saveCount() {
        const items = this.cnt.rows.filter(r => r.counted_qty !== '' && r.counted_qty != null).map(r => ({ product_id: r.id, counted_qty: Number(r.counted_qty) }));
        if (!items.length) return E.toast('أدخل العدّ الفعلي لصنف واحد على الأقل', 'er');
        const r = await E.run(() => E.call('counts.create', { branch_id: this.cnt.branch_id, items, note: this.cnt.note }));
        if (r) { E.toast('ثُبت الجرد ' + r.number + ' — فروق في ' + r.changes + ' صنف'); this.cnt = null; this.sub = 'cnt'; this.countsList(); this.reminder(); }
      },
      async countsList() { this.cl = (await E.run(() => E.call('counts.list', { limit: 30 }))) || { rows: [] }; },
      async alertsLoad() {
        const [l, n] = await Promise.all([E.run(() => E.call('stock.lowStock', { branch_id: E.S.branchId, limit: 200, business_type: E.S.profId })), E.run(() => E.call('stock.nearExpiry', { branch_id: E.S.branchId, business_type: E.S.profId }))]);
        this.alerts = { low: (l && l.rows) || [], near: (n && n.rows) || [] };
      },
      expTxt(d) { return d && d < E.today() ? 'منتهية' : d; },
      // تصدير الأرصدة: طباعة A4 وExcel وPDF وCSV
      balCols() { return [{ key: 'name', label: E.t('الصنف') }, { key: 'sku', label: E.t('الكود') }, { key: 'unit', label: E.t('الوحدة') }, { key: 'qty', label: E.t('الرصيد'), n: true }, { key: 'cost', label: E.t('التكلفة'), n: true }, { key: 'value', label: E.t('القيمة'), n: true }, { key: 'min', label: E.t('الحد الأدنى'), n: true }]; },
      balRows() {
        const c = this.balCols();
        return this.res.rows.filter(r => r.track_stock).map(r => { const o = { name: r.name, sku: r.sku, unit: r.unit, qty: E.num(r.qty), cost: E.money(r.cost), value: E.money(r.value), min: E.num(r.min_stock) }; for (const k of c) if (k.n) o[k.key] = Number(r[k.key]) || 0; return o; });
      },
      exportBal() { return E.saveCsv('stock.csv', this.balCols(), this.res.rows.map(r => ({ name: r.name, sku: r.sku, unit: r.unit, qty: r.qty, cost: r.cost, value: r.value, min: r.min_stock }))); }
    },
    template: `<div>
      <div class="pqe-sub">
        <button v-for="s in subs" :key="s[0]" :class="{ on: sub === s[0] }" @click="sub = s[0]; refresh()">{{ t(s[1]) }}</button>
      </div>
      <!-- تذكير الجرد الدوري -->
      <div class="warnbox sm" style="margin-bottom:10px;display:flex;gap:10px;align-items:center;flex-wrap:wrap" v-if="rem">
        <span><i class="fas fa-clipboard-check"></i> {{ t('حان موعد الجرد الدوري') }} — {{ rem.rows.map(r => r.name + (r.age == null ? '' : ' (' + t('آخر جرد منذ') + ' ' + r.age + ' ' + t('يوماً') + ')')).join('، ') }}<template v-if="rem.n > rem.rows.length"> …</template></span>
        <button class="qb xs" v-if="!ro" @click="openCount">{{ t('جرد جديد') }}</button></div>

      <template v-if="sub === 'bal'">
        <div class="pqe-bar">
          <span class="grow" style="position:relative;display:block"><i class="fas fa-search muted" style="position:absolute;right:11px;top:50%;transform:translateY(-50%)"></i><input class="qi" style="width:100%;padding-right:32px" v-model="q" @input="bal" :placeholder="t('بحث')"></span>
          <select class="qi" v-model="cat" @change="bal"><option value="">{{ t('كل التصنيفات') }}</option><option v-for="c in cats" :key="c.id" :value="c.id">{{ c.name }}</option></select>
          <label class="qck"><input type="checkbox" v-model="low" @change="bal">{{ t('النواقص فقط') }}</label>
          <label class="qck" :title="t('الأصناف المطفي عنها «يتتبع المخزون» في هذا القسم')"><input type="checkbox" v-model="incU" @change="bal">{{ t('إظهار بلا تتبع') }}</label>
          <button class="qb" v-if="!ro" @click="openOp"><i class="fas fa-warehouse"></i> {{ t('رصيد افتتاحي') }}</button>
          <button class="qb" v-if="!ro" @click="openAdj"><i class="fas fa-sliders"></i> {{ t('تعديل رصيد') }}</button>
          <button class="qb" v-if="!ro && E.S.branches.length > 1" @click="openTr"><i class="fas fa-arrow-right-arrow-left"></i> {{ t('تحويل') }}</button>
          <span class="gap" v-if="E.view('reports')"><button class="qb xs" v-for="b in E.exportBar('stock', t('أرصدة المخزون'), expSub, balCols(), balRows())" :key="b.l" @click="b.fn" :title="t(b.l)"><i class="fas" :class="b.icon"></i></button></span>
        </div>
        <!-- لماذا لا يظهر رصيد: أصناف بلا تتبع، أو محضَّرة بلا وصفة تخصم مكوناتها -->
        <div class="gap" style="margin-bottom:10px" v-if="res.untracked || res.madeNoRecipe">
          <span class="pqe-chip warn" v-if="res.untracked"><i class="fas fa-eye-slash"></i> {{ res.untracked }} {{ t('صنفاً بلا تتبع المخزون') }} — {{ t('لا يُخصم ولا يظهر له رصيد حتى تفعّل «يتتبع المخزون» له من شاشة الأصناف') }}</span>
          <span class="pqe-chip" v-if="res.madeNoRecipe"><i class="fas fa-blender"></i> {{ res.madeNoRecipe }} {{ t('صنفاً «يُحضَّر» بلا وصفة') }} — <a href="#" v-if="hasRecipes" @click.prevent="E.S.tab = 'recipes'" style="color:var(--acc)">{{ t('أضف وصفته ليُخصم من مخزونه') }}</a><template v-else>{{ t('أضف وصفته ليُخصم من مخزونه') }}</template></span>
        </div>
        <div class="pqe-kpis" v-if="val">
          <div class="pqe-kpi up"><span>{{ t('قيمة المخزون بالتكلفة') }}</span><b>{{ E.money(val.totalCost) }}</b></div>
          <div class="pqe-kpi bl"><span>{{ t('قيمة البيع') }}</span><b>{{ E.money(val.totalRetail) }}</b></div>
          <div class="pqe-kpi"><span>{{ t('أصناف لها رصيد') }}</span><b>{{ val.items }}</b></div>
          <div class="pqe-kpi dn"><span>{{ t('وحدة بالمخزون') }}</span><b>{{ E.num(res.sumQty) }}</b></div>
          <div class="pqe-kpi yl"><span>{{ t('تحت الحد الأدنى') }}</span><b>{{ res.lowCount }}</b></div>
        </div>
        <div class="tbw"><table class="qt"><thead><tr><th>{{ t('الصنف') }}</th><th>{{ t('الكود') }}</th><th>{{ t('التصنيف') }}</th><th>{{ t('الوحدة') }}</th><th class="n">{{ t('الرصيد') }}</th><th class="n" v-if="!allBr">{{ t('بكل الفروع') }}</th><th class="n">{{ t('التكلفة') }}</th><th class="n">{{ t('القيمة') }}</th><th class="n">{{ t('الحد الأدنى') }}</th><th></th></tr></thead>
          <tbody><tr v-for="p in res.rows" :key="p.id"><td class="b">{{ p.name }} <span class="tag" v-if="!p.track_stock" :title="t('صنف بلا تتبع المخزون')">{{ t('بلا تتبع') }}</span><span class="tag info" v-if="p.kind === 'made' && !p.has_recipe">{{ t('يُحضَّر') }}</span></td><td class="n muted">{{ p.sku }}</td><td>{{ p.category_name }}</td><td>{{ p.unit }}</td>
            <td class="n b" :class="p.low ? 'red' : ''">{{ p.track_stock ? E.num(p.qty) : '—' }}</td><td class="n muted" v-if="!allBr">{{ p.track_stock ? E.num(p.qty_total) : '—' }}</td>
            <td class="n">{{ E.money(p.cost) }}</td><td class="n">{{ p.track_stock ? E.money(p.value) : '—' }}</td><td class="n">{{ E.num(p.min_stock) }} <span class="tag bad" v-if="p.low">{{ t('ناقص') }}</span></td>
            <td class="now"><button class="qb xs" @click="detail(p)"><i class="fas fa-circle-info"></i> {{ t('تفاصيل') }}</button></td></tr></tbody></table>
          <ui-empty v-if="!res.rows.length" :msg="low ? t('لا نواقص — المخزون فوق الحدود') : (q || cat ? t('لا نتائج بهذه التصفية') : t('لا أصناف متتبعة في هذا القسم بعد — فعّل «إظهار بلا تتبع»، أو أدخل رصيداً افتتاحياً أو فاتورة شراء'))"></ui-empty></div>
      </template>

      <template v-else-if="sub === 'mv'">
        <div class="pqe-bar">
          <label class="gap" style="font-size:12px;color:var(--t2)">{{ t('من') }} <input type="date" class="qi" style="width:150px" v-model="mf.from" @change="moves"></label>
          <label class="gap" style="font-size:12px;color:var(--t2)">{{ t('إلى') }} <input type="date" class="qi" style="width:150px" v-model="mf.to" @change="moves"></label>
          <select class="qi" v-model="mf.reason" @change="moves"><option value="">{{ t('كل الحركات') }}</option><option v-for="(l, k) in mv.reasons" :key="k" :value="k">{{ l }}</option></select>
          <input class="qi" v-model="mf.pq" :placeholder="t('تصفية بصنف')" style="width:180px">
        </div>
        <div class="gap" style="margin-bottom:10px;flex-wrap:wrap"><span class="tag" v-for="s in mv.summary || []" :key="s.reason">{{ (mv.reasons || {})[s.reason] || s.reason }}: <b>{{ s.n }}</b> ({{ t('دخل') }} {{ E.num(s.qty_in) }} · {{ t('خرج') }} {{ E.num(s.qty_out) }})</span></div>
        <div class="tbw"><table class="qt"><thead><tr><th>{{ t('التاريخ') }}</th><th>{{ t('الصنف') }}</th><th>{{ t('الفرع') }}</th><th>{{ t('الحركة') }}</th><th>{{ t('تشغيلة') }}</th><th class="n">{{ t('الكمية') }}</th><th class="n">{{ t('التكلفة') }}</th><th>{{ t('ملاحظة') }}</th></tr></thead>
          <tbody><tr v-for="m in mvRows" :key="m.id"><td class="now muted">{{ E.dt(m.at) }}</td><td class="b">{{ m.product_name }}</td><td>{{ m.branch_name }}</td><td><span class="tag" :class="m.qty >= 0 ? 'ok' : 'mid'">{{ (mv.reasons || {})[m.reason] || m.reason }}</span></td><td class="muted sm">{{ m.batch_no || '' }}</td>
            <td class="n b" :class="m.qty >= 0 ? 'acc' : 'red'">{{ m.qty > 0 ? '+' : '' }}{{ E.num(m.qty) }}</td><td class="n">{{ E.money(m.cost) }}</td><td class="muted sm">{{ m.note }}</td></tr></tbody></table>
          <ui-empty v-if="!mvRows.length"></ui-empty></div>
      </template>

      <template v-else-if="sub === 'tr'">
        <div class="pqe-bar"><span class="grow"></span><button class="qb p" v-if="!ro && E.S.branches.length > 1" @click="openTr"><i class="fas fa-plus"></i> {{ t('تحويل جديد') }}</button></div>
        <div class="tbw"><table class="qt"><thead><tr><th>{{ t('الرقم') }}</th><th>{{ t('التاريخ') }}</th><th>{{ t('من فرع') }}</th><th>{{ t('إلى فرع') }}</th><th>{{ t('الحالة') }}</th><th>{{ t('ملاحظة') }}</th><th></th></tr></thead>
          <tbody><tr v-for="x in tr.rows" :key="x.id"><td class="n b">{{ x.number }}</td><td class="now">{{ E.dt(x.at) }}</td><td>{{ x.from_name }}</td><td>{{ x.to_name }}</td>
            <td><span class="tag" :class="x.status === 'received' ? 'ok' : x.status === 'cancelled' ? 'bad' : 'mid'">{{ x.status === 'received' ? t('مُستلم') : x.status === 'cancelled' ? t('ملغي') : t('مرسل') }}</span></td><td class="muted sm">{{ x.note }}</td>
            <td class="now"><button class="qb xs" v-if="!ro && x.status === 'sent'" @click="receive(x)"><i class="fas fa-check"></i> {{ t('استلام') }}</button> <button class="qb xs d" v-if="!ro && x.status === 'sent'" @click="cancelTr(x)">{{ t('إلغاء') }}</button></td></tr></tbody></table>
          <ui-empty v-if="!tr.rows.length"></ui-empty></div>
      </template>

      <template v-else-if="sub === 'cnt'">
        <div class="pqe-bar"><span v-if="!E.S.branchId && !allOne" class="muted sm">{{ t('الجرد لفرع محدد — اختر فرعاً من الشريط العلوي أولاً') }}</span><span class="grow"></span><button class="qb p" v-if="!ro" @click="openCount"><i class="fas fa-clipboard-check"></i> {{ t('جرد جديد') }}</button></div>
        <div class="tbw"><table class="qt"><thead><tr><th>{{ t('الرقم') }}</th><th>{{ t('التاريخ') }}</th><th>{{ t('الفرع') }}</th><th>{{ t('أصناف') }}</th><th>{{ t('ملاحظة') }}</th></tr></thead>
          <tbody><tr v-for="c in cl.rows" :key="c.id"><td class="n b">{{ c.number }}</td><td class="now">{{ E.dt(c.at) }}</td><td>{{ c.branch_name }}</td><td class="n">{{ c.n }}</td><td class="muted sm">{{ c.note }}</td></tr></tbody></table>
          <ui-empty v-if="!cl.rows || !cl.rows.length"></ui-empty></div>
      </template>

      <template v-else-if="sub === 'ws'">
        <div class="pqe-bar">
          <label class="gap" style="font-size:12px;color:var(--t2)">{{ t('من') }} <input type="date" class="qi" style="width:150px" v-model="ws.from" @change="wastes"></label>
          <label class="gap" style="font-size:12px;color:var(--t2)">{{ t('إلى') }} <input type="date" class="qi" style="width:150px" v-model="ws.to" @change="wastes"></label>
          <select class="qi" v-model="ws.reason" @change="wastes"><option value="">{{ t('كل الأسباب') }}</option><option v-for="(l, k) in ws.reasons" :key="k" :value="k">{{ t(l) }}</option></select>
          <span class="grow"></span><span class="pqe-chip red">{{ t('قيمة الهالك') }} {{ E.money(ws.costTotal) }}</span>
          <button class="qb p" v-if="canWaste" @click="openWaste"><i class="fas fa-plus"></i> {{ t('تسجيل هالك') }}</button>
        </div>
        <div class="tbw"><table class="qt"><thead><tr><th>{{ t('الرقم') }}</th><th>{{ t('التاريخ') }}</th><th>{{ t('السبب') }}</th><th class="n">{{ t('أصناف') }}</th><th class="n">{{ t('القيمة بالتكلفة') }}</th><th>{{ t('الفرع') }}</th><th>{{ t('سجله') }}</th><th>{{ t('ملاحظة') }}</th></tr></thead>
          <tbody><tr v-for="w in ws.rows" :key="w.id"><td class="n b"><a href="#" @click.prevent="wasteGet(w)" style="color:var(--acc)">{{ w.number }}</a></td><td class="now">{{ E.dt(w.at) }}</td><td>{{ t(w.reasonLabel) }}</td><td class="n">{{ w.n }}</td><td class="n red b">{{ E.money(w.cost_total) }}</td><td>{{ w.branch_name }}</td><td>{{ w.by_name }}</td><td class="muted sm">{{ w.note }}</td></tr></tbody></table>
          <ui-empty v-if="!ws.rows.length"></ui-empty></div>
      </template>

      <template v-else>
        <div class="pqe-grid" style="grid-template-columns:1fr 1fr">
          <div class="pqe-card"><h3><i class="fas fa-triangle-exclamation" style="color:var(--yel)"></i> {{ t('أصناف تحت الحد الأدنى') }} — {{ alerts.low.length }}</h3>
            <div class="tbw"><table class="qt"><thead><tr><th>{{ t('الصنف') }}</th><th class="n">{{ t('الرصيد') }}</th><th class="n">{{ t('الحد الأدنى') }}</th></tr></thead><tbody><tr v-for="p in alerts.low" :key="p.id"><td>{{ p.name }}</td><td class="n red b">{{ E.num(p.qty) }}</td><td class="n">{{ E.num(p.min_stock) }}</td></tr></tbody></table><ui-empty v-if="!alerts.low.length" :msg="t('لا نواقص')"></ui-empty></div></div>
          <div class="pqe-card"><h3><i class="fas fa-capsules" style="color:var(--red)"></i> {{ t('تشغيلات قاربت على الانتهاء') }} — {{ alerts.near.length }}</h3>
            <div class="tbw"><table class="qt"><thead><tr><th>{{ t('الصنف') }}</th><th>{{ t('الفرع') }}</th><th>{{ t('الصلاحية') }}</th><th class="n">{{ t('الكمية') }}</th></tr></thead><tbody><tr v-for="b in alerts.near" :key="b.batch_id + b.branch_id"><td>{{ b.name }} <span class="muted sm">{{ b.batch_no }}</span></td><td>{{ b.branch_name }}</td><td><span class="tag" :class="b.expired ? 'bad' : 'mid'">{{ b.expiry_date }}</span></td><td class="n">{{ E.num(b.qty) }} {{ b.unit }}</td></tr></tbody></table><ui-empty v-if="!alerts.near.length" :msg="t('لا تشغيلات قاربت على الانتهاء')"></ui-empty></div></div>
        </div>
      </template>

      <ui-modal v-if="det" :title="det.product.name" width="640px" @close="det = null">
        <div class="pqe-grid" style="grid-template-columns:1fr 1fr">
          <div><div class="b sm" style="margin-bottom:6px">{{ t('الرصيد بكل فرع') }}</div><div class="tbw"><table class="qt"><tbody><tr v-for="b in det.perBranch" :key="b.id"><td>{{ b.name }}</td><td class="n b">{{ E.num(b.qty) }}</td></tr></tbody></table></div></div>
          <div><div class="b sm" style="margin-bottom:6px">{{ t('التشغيلات') }} ({{ det.batches.length }})</div><div class="tbw"><table class="qt"><thead><tr><th>{{ t('تشغيلة') }}</th><th>{{ t('الصلاحية') }}</th><th class="n">{{ t('الكمية') }}</th></tr></thead><tbody><tr v-for="b in det.batches" :key="b.id"><td>{{ b.batch_no }}</td><td><span class="tag" :class="b.expiry_date < E.today() ? 'bad' : 'mid'">{{ b.expiry_date || '—' }}</span></td><td class="n">{{ E.num(b.qty) }}</td></tr></tbody></table></div>
            <div class="muted sm" style="margin-top:8px" v-if="det.units.length">{{ t('وحدات') }}: <span class="tag info" v-for="u in det.units" :key="u.name">1 {{ u.name }} = {{ u.factor }} {{ det.product.unit }}{{ u.price != null ? ' · ' + E.money(u.price) : '' }}</span></div></div>
        </div>
        <template #f><button class="qb" @click="det = null">{{ t('إغلاق') }}</button></template>
      </ui-modal>

      <ui-modal v-if="adj" :title="t('تعديل رصيد')" width="760px" @close="adj = null">
        <div class="note" style="margin-bottom:8px">{{ t('الكمية موجبة للزيادة وسالبة للنقص (مثال: -2).') }}</div>
        <div class="fm"><div class="row">
          <div class="c6"><label class="qk">{{ t('الفرع') }}</label><select class="qi" v-model="adj.branch_id"><option v-for="b in E.S.branches" :key="b.id" :value="b.id">{{ b.name }}</option></select></div>
          <div class="c6"><label class="qk">{{ t('سبب التعديل') }}</label><input class="qi" v-model="adj.note"></div>
          <div class="c12"><ui-lines v-model="adj.lines" :branch-id="adj.branch_id" batch></ui-lines></div>
        </div></div>
        <template #f><button class="qb p" @click="saveAdj"><i class="fas fa-check"></i> {{ t('تسجيل') }}</button><button class="qb" @click="adj = null">{{ t('إلغاء') }}</button></template>
      </ui-modal>

      <ui-modal v-if="op" :title="t('رصيد افتتاحي')" width="760px" @close="op = null">
        <div class="note" style="margin-bottom:8px">{{ t('أول ما تملأ به المخزون: كمية وتكلفة لكل صنف لم يتحرك مخزونه في الفرع. ما تحرك مخزونه يُعدل من «تعديل رصيد»، وما لا يتتبع المخزون يُتخطى ويُذكر بالاسم.') }}</div>
        <div class="fm"><div class="row">
          <div class="c6"><label class="qk">{{ t('الفرع') }}</label><select class="qi" v-model="op.branch_id"><option v-for="b in E.S.branches" :key="b.id" :value="b.id">{{ b.name }}</option></select></div>
          <div class="c6"><label class="qk">{{ t('ملاحظة') }}</label><input class="qi" v-model="op.note"></div>
          <div class="c12"><ui-lines v-model="op.lines" :branch-id="op.branch_id" cost></ui-lines></div>
        </div></div>
        <template #f><button class="qb p" @click="saveOp"><i class="fas fa-check"></i> {{ t('تسجيل الرصيد') }}</button><button class="qb" @click="op = null">{{ t('إلغاء') }}</button></template>
      </ui-modal>

      <ui-modal v-if="wst" :title="t('تسجيل هالك')" width="760px" @close="wst = null">
        <div class="fm"><div class="row">
          <div class="c6"><label class="qk">{{ t('الفرع') }}</label><select class="qi" v-model="wst.branch_id"><option v-for="b in E.S.branches" :key="b.id" :value="b.id">{{ b.name }}</option></select></div>
          <div class="c6"><label class="qk">{{ t('سبب الهالك') }} <b>*</b></label><select class="qi" v-model="wst.reason"><option v-for="(l, k) in ws.reasons" :key="k" :value="k">{{ t(l) }}</option></select></div>
          <div class="c12"><label class="qk">{{ t('ملاحظة') }}</label><input class="qi" v-model="wst.note" :placeholder="t('مثال: كيس البطاطس في الثلاجة رقم 2')"></div>
          <div class="c12"><ui-lines v-model="wst.lines" :branch-id="wst.branch_id" cost batch></ui-lines></div>
        </div></div>
        <div class="note">{{ t('تُخصم الكميات من المخزون وتُسجل قيمتها بالتكلفة في تقرير الهالك، ويُفسَّر بها الفرق في تقرير الاستهلاك.') }}</div>
        <template #f><button class="qb p" @click="saveWaste"><i class="fas fa-check"></i> {{ t('تسجيل') }}</button><button class="qb" @click="wst = null">{{ t('إلغاء') }}</button></template>
      </ui-modal>

      <ui-modal v-if="wdet" :title="t('سجل هالك') + ' ' + wdet.number" width="640px" @close="wdet = null">
        <div class="gap sm" style="margin-bottom:8px"><span class="b">{{ t(wdet.reasonLabel) }}</span><span class="muted">{{ E.dt(wdet.at) }} · {{ wdet.branch_name }}</span><span>{{ wdet.note }}</span></div>
        <div class="tbw"><table class="qt"><thead><tr><th>{{ t('الصنف') }}</th><th class="n">{{ t('الكمية') }}</th><th class="n">{{ t('التكلفة') }}</th><th class="n">{{ t('القيمة') }}</th></tr></thead>
          <tbody><tr v-for="i in wdet.items" :key="i.id"><td>{{ i.name }}</td><td class="n">{{ E.num(i.qty) }} {{ i.unit }}</td><td class="n">{{ E.money(i.cost) }}</td><td class="n b">{{ E.money(i.value) }}</td></tr></tbody></table></div>
        <template #f><button class="qb" @click="wdet = null">{{ t('إغلاق') }}</button></template>
      </ui-modal>

      <ui-modal v-if="tm" :title="t('تحويل بين فروع')" width="760px" @close="tm = null">
        <div class="fm"><div class="row">
          <div class="c6"><label class="qk">{{ t('من فرع') }}</label><select class="qi" v-model="tm.from_branch"><option v-for="b in E.S.branches" :key="b.id" :value="b.id" :disabled="b.id === tm.to_branch">{{ b.name }}</option></select></div>
          <div class="c6"><label class="qk">{{ t('إلى فرع') }}</label><select class="qi" v-model="tm.to_branch"><option value="" disabled>{{ t('اختر') }}</option><option v-for="b in E.S.branches" :key="b.id" :value="b.id" :disabled="b.id === tm.from_branch">{{ b.name }}</option></select></div>
          <div class="c12"><label class="qk">{{ t('ملاحظة') }}</label><input class="qi" v-model="tm.note"></div>
          <div class="c12"><ui-lines v-model="tm.lines" :branch-id="tm.from_branch"></ui-lines></div>
        </div></div>
        <template #f><button class="qb p" @click="saveTr"><i class="fas fa-check"></i> {{ t('تحويل') }}</button><button class="qb" @click="tm = null">{{ t('إلغاء') }}</button></template>
      </ui-modal>

      <ui-modal v-if="cnt" :title="t('جرد') + ' — ' + cnt.branch_name" width="900px" @close="cnt = null">
        <div class="pqe-bar"><input class="qi" v-model="q" :placeholder="t('بحث')" style="width:220px"><label class="qck"><input type="checkbox" v-model="showSys">{{ t('إظهار رصيد النظام') }}</label><input class="qi" v-model="cnt.note" :placeholder="t('ملاحظة')" style="width:220px"><span class="muted sm">{{ cnt.rows.length }} {{ t('صنف') }}</span></div>
        <div class="tbw" style="max-height:56vh"><table class="qt"><thead><tr><th>{{ t('الصنف') }}</th><th>{{ t('الوحدة') }}</th><th class="n" v-if="showSys">{{ t('رصيد النظام') }}</th><th style="width:130px">{{ t('العد الفعلي') }}</th><th class="n" v-if="showSys">{{ t('الفرق') }}</th></tr></thead>
          <tbody><tr v-for="r in cnt.rows" :key="r.id" v-show="!q || r.name.includes(q) || (r.sku || '').includes(q)"><td>{{ r.name }} <span class="muted sm">{{ r.sku }}</span></td><td>{{ r.unit }}</td><td class="n muted" v-if="showSys">{{ E.num(r.qty) }}</td>
            <td><input class="qi" type="number" step="any" v-model="r.counted_qty" style="width:100%" :placeholder="showSys ? '' : '؟'"></td><td class="n" v-if="showSys"><b :class="cntDiff(r) === 0 || cntDiff(r) === null ? 'muted' : 'yel'">{{ cntDiff(r) === null ? '' : (cntDiff(r) > 0 ? '+' : '') + E.num(cntDiff(r)) }}</b></td></tr></tbody></table></div>
        <template #f><button class="qb p" @click="saveCount"><i class="fas fa-check"></i> {{ t('تثبيت الجرد') }}</button><button class="qb" @click="cnt = null">{{ t('إلغاء') }}</button></template>
      </ui-modal>
    </div>`
  };
})();

// المشتريات والموردون: فاتورة شراء تستقبل المخزون بالتشغيلات وبوحدة الشراء (كيس = 25 كجم)،
// إلغاء بتسبيب، طباعة A4، أوامر شراء (من النواقص أو يدوياً: إرسال للمورد ثم استلام
// ينشئ فاتورة الشراء ويحدّث المستلَم)، ومورّدون بأرصدتهم وسداداتهم.
(function () {
  const E = window.PQERP;
  E.screens = E.screens || {};
  const POCLS = { open: '', sent: 'info', partial: 'mid', closed: 'ok', cancelled: 'bad' };
  E.screens.purchasing = {
    data: () => ({ sub: 'inv', q: '', f: { from: '', to: '', supplier: '' }, res: { rows: [], total: 0 }, page: 1, sup: { rows: [], owed: 0 }, pm: null, sm: null, view: null, sd: null, pay: null, vm: null,
      po: { rows: [], total: 0, status: '', labels: {} }, pov: null, pon: null, rcv: null, pcv: null }),
    computed: {
      ro() { return E.S.session.readOnly || !E.can().purchasing; },
      owed() { return this.sup.rows.filter(s => s.balance > 0.004); },
      iOwe() { return this.sup.rows.filter(s => s.balance < -0.004); },
      remaining() { return this.view ? E.num(this.view.total - this.view.paid) : 0; },
      // مستلم من أمر الشراء حتى الآن
      rcvTotal() { return this.rcv ? this.rcv.lines.reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.cost) || 0), 0) : 0; }
    },
    watch: { 'E.S.branchId': 'refresh' },
    mounted() { this.refresh(); },
    methods: {
      t(s) { return E.t(s); },
      dt(d) { return E.dt(d); },
      poCls(s) { return POCLS[s] || ''; },
      br0() { return E.S.branchId || (E.S.branches[0] || {}).id; },
      needBranch() { if (E.S.branchId || E.S.branches.length <= 1) return true; E.toast('اختر الفرع أولاً من الشريط العلوي', 'er'); return false; },
      // تحديث بحسب التبويب المفتوح
      async refresh() { if (this.sub === 'po') { await this.suppliers(); await this.poLoad(); } else await this.reload(); },
      async reload() { await this.suppliers(); await this.list(); },
      async list() { this.res = (await E.run(() => E.call('purchasing.list', { q: this.q, from: this.f.from, to: this.f.to, supplier_id: this.f.supplier, page: this.page, limit: 50 }))) || this.res; },
      async suppliers() { this.sup = (await E.run(() => E.call('purchasing.suppliers'))) || this.sup; },
      openP() { this.pm = { branch_id: this.br0(), supplier_id: this.f.supplier || '', date: E.today(), lines: [], discount: 0, tax: 0, paid: 0, pay_method: 'cash', note: '' }; },
      async saveP() {
        const p = this.pm;
        const items = p.lines.filter(l => Number(l.qty) > 0).map(l => ({ product_id: l.product_id, qty: Number(l.qty), cost: Number(l.cost) || 0, batch_no: l.batch_no, expiry: l.expiry, unit: l.unit && l.unit !== l.base ? l.unit : undefined }));
        if (!items.length) return E.toast('أضف أصنافاً للفاتورة', 'er');
        const r = await E.run(() => E.call('purchasing.create', { branch_id: p.branch_id, supplier_id: p.supplier_id || null, date: p.date, items, discount: Number(p.discount) || 0, tax: Number(p.tax) || 0, paid: Number(p.paid) || 0, pay_method: p.pay_method, note: p.note }));
        if (r) { E.toast('سُجلت فاتورة الشراء ' + r.number + ' — استُقبل المخزون'); this.pm = null; await this.reload(); this.openV(r.id); }
      },
      async openV(id) { this.view = await E.run(() => E.call('purchasing.get', { id })); },
      askVoid(p) { this.vm = { id: p.id, number: p.number, reason: '' }; },
      async doVoid() {
        if (!this.vm.reason.trim()) return E.toast('اكتب سبب الإلغاء', 'er');
        const r = await E.run(() => E.call('purchasing.void', { id: this.vm.id, reason: this.vm.reason }));
        if (r) { E.toast('أُلغيت الفاتورة وعُكس مخزونها'); this.vm = null; if (this.view && this.view.id === r.id) this.view = r; await this.reload(); }
      },
      printP(p) {
        const rows = p.items.map(i => ({ n: i.name, q: E.num(i.qty) + ' ' + (i.unit || ''), c: E.money(i.cost), t: E.money(i.qty * i.cost), b: i.batch_no ? (i.batch_no + (i.expiry_date ? ' · ' + i.expiry_date : '')) : '' }));
        let body = E.tableHtml([{ key: 'n', label: 'الصنف' }, { key: 'q', label: 'الكمية', n: true }, { key: 'c', label: 'التكلفة', n: true }, { key: 't', label: 'الإجمالي', n: true }, { key: 'b', label: 'تشغيلة' }], rows);
        const tot = [['الإجمالي قبل الخصم', E.money(p.subtotal)], ['الخصم', E.money(-p.discount)], ['الضريبة', E.money(p.tax)], ['الإجمالي', E.money(p.total)], ['المدفوع', E.money(p.paid)], ['المتبقي', E.money(p.total - p.paid)]]
          .map(x => '<tr><td style="border:none;text-align:left">' + x[0] + '</td><td class="n" style="border:none"><b>' + x[1] + '</b></td></tr>').join('');
        body += '<table style="width:280px;margin-right:auto;margin-top:8px">' + tot + '</table>';
        if (p.void_at) body += '<div style="color:#c00;font-weight:800;text-align:center;margin-top:8px;font-size:16px;border:2px solid #c00;padding:6px">فاتورة ملغاة' + (p.void_reason ? ' — ' + E.esc(p.void_reason) : '') + '</div>';
        const sub = E.t('رقم') + ' ' + p.number + ' · ' + E.t('التاريخ') + ' ' + p.date + ' · ' + E.t('الفرع') + ': ' + (p.branch_name || '') + ' · ' + E.t('المورد') + ': ' + (p.supplier_name || '—') + (p.note ? ' · ' + p.note : '');
        return E.print('report', E.a4(E.t('فاتورة شراء'), sub, body));
      },
      openS(row) { this.sm = row ? Object.assign({}, row) : { name: '', phone: '', address: '', tax_number: '', note: '' }; },
      async saveS() {
        if (!this.sm.name.trim()) return E.toast('اسم المورد إلزامي', 'er');
        const r = await E.run(() => E.call('purchasing.supplierSave', this.sm));
        if (r) { E.toast(this.sm.id ? 'تم تعديل المورد' : 'تمت إضافة المورد'); this.sm = null; await this.reload(); }
      },
      async delS(row) {
        if (!(await E.confirm('حذف المورد «' + row.name + '»؟', 'حذف مورد', 'حذف'))) return;
        const r = await E.run(() => E.call('purchasing.supplierRemove', { id: row.id }));
        if (r) { E.toast('حُذف المورد'); await this.reload(); }
      },
      async openD(row) {
        const [s, pays, ps] = await Promise.all([E.run(() => E.call('purchasing.supplierGet', { id: row.id })), E.run(() => E.call('purchasing.payments', { supplier_id: row.id })), E.run(() => E.call('purchasing.list', { supplier_id: row.id, limit: 100 }))]);
        if (s) this.sd = { s, pays: (pays && pays.rows) || [], inv: (ps && ps.rows) || [] };
      },
      openPay() { this.pay = { supplier_id: this.sd.s.id, amount: Math.max(0, E.num(this.sd.s.balance)), date: E.today(), method: 'cash', note: '' }; },
      async doPay() {
        const r = await E.run(() => E.call('purchasing.payment', this.pay));
        if (r) { E.toast('سُجل السداد — الرصيد ' + E.money(r.balance)); this.pay = null; await this.reload(); this.openD({ id: this.pay ? this.pay.supplier_id : this.sd.s.id }); }
      },
      async rmPay(p) {
        if (!(await E.confirm('حذف سداد ' + E.money(p.amount) + '؟', 'حذف سداد', 'حذف'))) return;
        const r = await E.run(() => E.call('purchasing.paymentRemove', { id: p.id }));
        if (r) { E.toast('حُذف السداد'); await this.reload(); this.openD({ id: this.sd.s.id }); }
      },
      // ---------- أوامر الشراء ----------
      async poLoad() { this.po = (await E.run(() => E.call('purchasing.poList', { branch_id: E.S.branchId, status: this.po.status, supplier_id: this.f.supplier, limit: 200 }))) || this.po; },
      async poOpen(p) { this.pov = await E.run(() => E.call('purchasing.poGet', { id: p.id })); },
      // أمر جديد: فارغاً، أو من النواقص (كل صنف تحت حده الأدنى بكمية تبلغ ضعفه، بعد خصم ما في أوامر قائمة)
      poNew(lines) { if (!this.needBranch()) return; this.pon = { id: '', branch_id: this.br0(), supplier_id: this.f.supplier || '', expected_date: '', note: '', lines: lines || [] }; },
      async poFromShort() {
        if (!this.needBranch()) return;
        const r = await E.run(() => E.call('purchasing.poSuggest', { branch_id: this.br0(), business_type: E.S.profId }));
        if (!r) return;
        if (!r.rows.length) return E.toast('لا نواقص تحت الحد الأدنى في هذا الفرع — أو ما نقص مغطى بأمر شراء قائم');
        this.poNew(r.rows.map(x => ({ product_id: x.product_id, name: x.name, unit: x.unit, base: x.unit, units: x.units || [], factor: 1, qty: E.num(x.suggest), cost: E.num(x.cost), stock: E.num(x.qty), batch_no: '', expiry: '', use_batches: false, track: true })));
      },
      // تعديل أمر لم يُرسل بعد
      poEdit(p) { this.pon = { id: p.id, branch_id: p.branch_id, supplier_id: p.supplier_id || '', expected_date: p.expected_date || '', note: p.note || '', lines: p.items.map(i => ({ product_id: i.product_id, name: i.name, unit: i.unit, base: i.base_unit, units: i.units || [], factor: (Number(i.qty) > 0 ? i.qty_base / i.qty : 1) || 1, qty: i.qty, cost: i.cost, stock: 0, batch_no: '', expiry: '', use_batches: false, track: true })) }; this.pov = null; },
      async poSave() {
        const P = this.pon;
        const items = P.lines.filter(l => Number(l.qty) > 0).map(l => ({ product_id: l.product_id, qty: Number(l.qty), cost: Number(l.cost) || 0, unit: l.unit && l.unit !== l.base ? l.unit : undefined }));
        if (!items.length) return E.toast('أضف أصنافاً للأمر', 'er');
        const r = await E.run(() => E.call('purchasing.poSave', { id: P.id || undefined, branch_id: P.branch_id, supplier_id: P.supplier_id || null, expected_date: P.expected_date, note: P.note, items }));
        if (r) { E.toast('حُفظ أمر الشراء ' + r.number); this.pon = null; this.pov = r; this.poLoad(); }
      },
      async poSend(p) { const r = await E.run(() => E.call('purchasing.poSend', { id: p.id })); if (r) { E.toast('أُرسل الأمر ' + r.number + ' للمورد'); this.poLoad(); if (this.pov && this.pov.id === r.id) this.pov = r; } },
      poCancel(p) { this.pcv = { id: p.id, number: p.number, reason: '' }; },
      async poCancelGo() {
        const C = this.pcv;
        if (!C.reason.trim()) return E.toast('اكتب سبب إلغاء أمر الشراء', 'er');
        const r = await E.run(() => E.call('purchasing.poCancel', { id: C.id, reason: C.reason.trim() }));
        this.pcv = null;
        if (r) { E.toast('أُلغي أمر الشراء ' + r.number); if (this.pov && this.pov.id === r.id) this.pov = r; this.poLoad(); }
      },
      // إغلاق الأمر بما استُلم منه (وما بقي لا يُستلم)
      async poClose(p) {
        if (!(await E.confirm('إغلاق أمر الشراء ' + p.number + ' بما استُلم منه؟ ما بقي منه لا يُستلم.', 'إغلاق أمر شراء', 'إغلاق'))) return;
        const r = await E.run(() => E.call('purchasing.poClose', { id: p.id }));
        if (r) { E.toast('أُغلق أمر الشراء ' + r.number); this.pov = r; this.poLoad(); }
      },
      // استلام: الكميات بوحدة الأمر (كيس) والتكلفة للوحدة، والتشغيلة لمن يستخدمها — ينشئ فاتورة الشراء
      async poReceive(p) {
        const g = await E.run(() => E.call('purchasing.poGet', { id: p.id }));
        if (!g) return;
        this.rcv = { id: g.id, number: g.number, date: E.today(), lines: g.items.filter(i => Number(i.remaining_base) > 0).map(i => ({ po_item_id: i.id, name: i.name, unit: i.unit, base_unit: i.base_unit, ordered: i.qty, done: i.received_unit,
          left: E.num(i.remaining_base / (Number(i.qty_base) > 0 && Number(i.qty) > 0 ? i.qty_base / i.qty : 1)), qty: '', cost: i.cost, batch_no: '', expiry: '', use_batches: !!i.use_batches })),
          discount: 0, tax: 0, paid: 0, pay_method: 'cash', note: '' };
      },
      rcvFill(l) { l.qty = E.num(Math.max(0, Number(l.left) || 0)); },
      async poReceiveGo() {
        const R = this.rcv;
        const items = R.lines.filter(l => Number(l.qty) > 0).map(l => ({ po_item_id: l.po_item_id, qty: Number(l.qty), cost: Number(l.cost) || undefined, batch_no: l.batch_no || undefined, expiry: l.expiry || undefined }));
        if (!items.length) return E.toast('أدخل كمية مستلمة لصنف واحد على الأقل', 'er');
        const r = await E.run(() => E.call('purchasing.poReceive', { id: R.id, date: R.date, items, discount: Number(R.discount) || 0, tax: Number(R.tax) || 0, paid: Number(R.paid) || 0, pay_method: R.pay_method, note: R.note }));
        if (r) { E.toast('سُجل الاستلام — فاتورة الشراء ' + r.purchase.number); this.rcv = null; this.pov = r.po; this.poLoad(); this.list(); }
      },
      // نسخة ورقية من أمر الشراء للمورد (A4)
      printPo(p) {
        const rows = p.items.map(i => ({ n: i.name, u: i.unit, q: E.num(i.qty), c: E.money(i.cost), t: E.money(i.qty * i.cost), r: E.num(i.received_unit) }));
        let body = E.tableHtml([{ key: 'n', label: E.t('الصنف') }, { key: 'u', label: E.t('الوحدة') }, { key: 'q', label: E.t('الكمية'), n: true }, { key: 'c', label: E.t('التكلفة'), n: true }, { key: 'r', label: E.t('المستلم'), n: true }, { key: 't', label: E.t('الإجمالي'), n: true }], rows, { label: E.t('الإجمالي'), total: p.total });
        if (p.note) body += '<div class="foot">' + E.esc(p.note) + '</div>';
        const sub = E.t('رقم') + ' ' + p.number + ' · ' + E.t('التاريخ') + ' ' + E.dt(p.at) + ' · ' + E.t('الفرع') + ': ' + (p.branch_name || '') + ' · ' + E.t('المورد') + ': ' + (p.supplier_name || '—') + (p.expected_date ? ' · ' + E.t('التاريخ المتوقع') + ': ' + p.expected_date : '');
        return E.print('report', E.a4(E.t('أمر شراء'), sub, body, { landscape: true }));
      }
    },
    template: `<div>
      <div class="pqe-sub"><button :class="{ on: sub === 'inv' }" @click="sub = 'inv'; reload()">{{ t('فواتير الشراء') }}</button><button :class="{ on: sub === 'po' }" @click="sub = 'po'; refresh()">{{ t('أوامر الشراء') }}</button><button :class="{ on: sub === 'sup' }" @click="sub = 'sup'; suppliers()">{{ t('الموردون') }}</button></div>

      <template v-if="sub === 'inv'">
        <div class="pqe-bar">
          <input class="qi grow" v-model="q" :placeholder="t('بحث برقم الفاتورة أو المورد أو صنف')" @keyup.enter="list">
          <input type="date" class="qi" style="width:150px" v-model="f.from" @change="list"><input type="date" class="qi" style="width:150px" v-model="f.to" @change="list">
          <select class="qi" v-model="f.supplier" @change="list"><option value="">{{ t('كل الموردين') }}</option><option v-for="s in sup.rows" :key="s.id" :value="s.id">{{ s.name }}</option></select>
          <span class="grow"></span><button class="qb p" v-if="!ro" @click="openP"><i class="fas fa-plus"></i> {{ t('فاتورة شراء') }}</button>
        </div>
        <div class="tbw"><table class="qt"><thead><tr><th>{{ t('الرقم') }}</th><th>{{ t('التاريخ') }}</th><th>{{ t('الفرع') }}</th><th>{{ t('المورد') }}</th><th class="n">{{ t('الإجمالي') }}</th><th class="n">{{ t('المدفوع') }}</th><th>{{ t('الحالة') }}</th><th></th></tr></thead>
          <tbody><tr v-for="p in res.rows" :key="p.id" :class="{ off: p.void_at }"><td class="n b">{{ p.number }}</td><td class="now">{{ p.date }}</td><td>{{ p.branch_name }}</td><td>{{ p.supplier_name || '—' }}</td>
            <td class="n b">{{ E.money(p.total) }}</td><td class="n">{{ E.money(p.paid) }}</td><td><span class="tag" :class="p.void_at ? 'bad' : 'ok'">{{ p.void_at ? t('ملغاة') : t('سارية') }}</span></td>
            <td class="now"><button class="qb xs" @click="openV(p.id)"><i class="fas fa-eye"></i></button> <button class="qb xs" @click="printP(p)" :title="t('طباعة')"><i class="fas fa-print"></i></button> <button class="qb xs d" v-if="!ro && !p.void_at" @click="askVoid(p)">{{ t('إلغاء') }}</button></td></tr></tbody></table>
          <ui-empty v-if="!res.rows.length"></ui-empty><ui-pager :page="page" :total="res.total" :limit="50" @go="page = $event; list()"></ui-pager></div>
      </template>

      <template v-else-if="sub === 'po'">
        <div class="pqe-bar">
          <select class="qi" v-model="po.status" @change="poLoad"><option value="">{{ t('كل الحالات') }}</option><option v-for="(l, k) in po.labels" :key="k" :value="k">{{ t(l) }}</option></select>
          <select class="qi" v-model="f.supplier" @change="poLoad"><option value="">{{ t('كل الموردين') }}</option><option v-for="s in sup.rows" :key="s.id" :value="s.id">{{ s.name }}</option></select>
          <span class="grow"></span>
          <button class="qb y" v-if="!ro" @click="poFromShort" :title="t('كل صنف تحت حده الأدنى بكمية تبلغ ضعفه، بعد خصم ما في أوامر قائمة')"><i class="fas fa-triangle-exclamation"></i> {{ t('من النواقص') }}</button>
          <button class="qb p" v-if="!ro" @click="poNew(null)"><i class="fas fa-plus"></i> {{ t('أمر شراء') }}</button>
        </div>
        <div class="tbw"><table class="qt"><thead><tr><th>{{ t('الرقم') }}</th><th>{{ t('التاريخ') }}</th><th>{{ t('الفرع') }}</th><th>{{ t('المورد') }}</th><th class="n">{{ t('الإجمالي') }}</th><th class="n">{{ t('الاستلام') }}</th><th>{{ t('الحالة') }}</th><th></th></tr></thead>
          <tbody><tr v-for="p in po.rows" :key="p.id" :class="{ off: p.status === 'cancelled' }"><td class="n b"><a href="#" @click.prevent="poOpen(p)" style="color:var(--acc)">{{ p.number }}</a></td><td class="now">{{ dt(p.at) }}</td><td>{{ p.branch_name }}</td><td>{{ p.supplier_name || '—' }}</td>
            <td class="n">{{ E.money(p.total) }}</td><td class="n"><span class="tag" :class="p.progress >= 100 ? 'ok' : (p.progress > 0 ? 'mid' : '')">{{ p.progress }}%</span></td>
            <td><span class="tag" :class="poCls(p.status)">{{ t(p.statusLabel) }}</span></td>
            <td class="now">
              <button class="qb xs p" v-if="!ro && (p.status === 'open' || p.status === 'sent' || p.status === 'partial')" @click="poReceive(p)"><i class="fas fa-truck"></i> {{ t('استلام') }}</button>
              <button class="qb xs" v-if="!ro && p.status === 'open'" @click="poSend(p)"><i class="fas fa-paper-plane"></i> {{ t('إرسال للمورد') }}</button>
              <button class="qb xs d" v-if="!ro && (p.status === 'open' || p.status === 'sent') && p.progress === 0" @click="poCancel(p)">{{ t('إلغاء') }}</button>
            </td></tr></tbody></table>
          <ui-empty v-if="!po.rows.length" :msg="t('لا أوامر شراء')"></ui-empty></div>
      </template>

      <template v-else>
        <div class="pqe-bar"><span class="grow"></span><span class="tag info">{{ t('مستحق للموردين') }}: <b>{{ E.money(sup.owed) }}</b></span><button class="qb p" v-if="!ro" @click="openS(null)"><i class="fas fa-plus"></i> {{ t('مورد') }}</button></div>
        <div class="tbw"><table class="qt"><thead><tr><th>{{ t('المورد') }}</th><th>{{ t('الهاتف') }}</th><th>{{ t('الرقم الضريبي') }}</th><th class="n">{{ t('الرصيد') }}</th><th></th></tr></thead>
          <tbody><tr v-for="s in sup.rows" :key="s.id"><td class="b">{{ s.name }}<div class="muted sm" style="font-weight:400">{{ s.address }}</div></td><td class="n">{{ s.phone }}</td><td class="n muted">{{ s.tax_number }}</td>
            <td class="n"><b :class="s.balance > 0.004 ? 'red' : 'acc'">{{ E.money(s.balance) }}</b> <span class="muted sm" v-if="s.balance > 0.004">{{ t('له') }}</span><span class="muted sm" v-else-if="s.balance < -0.004">{{ t('عليه') }}</span></td>
            <td class="now"><button class="qb xs" @click="openD(s)"><i class="fas fa-receipt"></i> {{ t('كشف') }}</button> <template v-if="!ro"><button class="qb xs" @click="openS(s)">{{ t('تعديل') }}</button> <button class="qb xs d" @click="delS(s)">{{ t('حذف') }}</button></template></td></tr></tbody></table>
          <ui-empty v-if="!sup.rows.length" :msg="t('لا موردون بعد')"></ui-empty></div>
      </template>

      <ui-modal v-if="pm" :title="t('فاتورة شراء جديدة')" width="860px" @close="pm = null">
        <div class="fm"><div class="row">
          <div class="c3"><label class="qk">{{ t('الفرع') }}</label><select class="qi" v-model="pm.branch_id"><option v-for="b in E.S.branches" :key="b.id" :value="b.id">{{ b.name }}</option></select></div>
          <div class="c3"><label class="qk">{{ t('التاريخ') }}</label><input type="date" class="qi" v-model="pm.date"></div>
          <div class="c6"><label class="qk">{{ t('المورد') }}</label><select class="qi" v-model="pm.supplier_id"><option value="">{{ t('بدون مورد') }}</option><option v-for="s in sup.rows" :key="s.id" :value="s.id">{{ s.name }}</option></select></div>
          <div class="c12"><ui-lines v-model="pm.lines" :branch-id="pm.branch_id" cost batch units></ui-lines></div>
          <div class="c2"><label class="qk">{{ t('خصم') }}</label><input class="qi" type="number" min="0" step="any" v-model.number="pm.discount"></div>
          <div class="c2"><label class="qk">{{ t('ضريبة') }}</label><input class="qi" type="number" min="0" step="any" v-model.number="pm.tax"></div>
          <div class="c3"><label class="qk">{{ t('مدفوع مع الفاتورة') }}</label><input class="qi" type="number" min="0" step="any" v-model.number="pm.paid"></div>
          <div class="c2"><label class="qk">{{ t('طريقة الدفع') }}</label><select class="qi" v-model="pm.pay_method"><option v-for="m in ['cash','bank','card','check']" :key="m" :value="m">{{ $root.mLabel(m) }}</option></select></div>
          <div class="c5"><label class="qk">{{ t('ملاحظة') }}</label><input class="qi" v-model="pm.note"></div>
        </div></div>
        <template #f><button class="qb p" @click="saveP"><i class="fas fa-check"></i> {{ t('حفظ واستقبال المخزون') }}</button><button class="qb" @click="pm = null">{{ t('إلغاء') }}</button></template>
      </ui-modal>

      <ui-modal v-if="view" :title="t('فاتورة شراء') + ' ' + view.number" width="720px" @close="view = null">
        <div class="gap sm" style="margin-bottom:8px;flex-wrap:wrap"><span class="muted">{{ t('التاريخ') }}:</span><span>{{ view.date }}</span><span class="muted">{{ t('الفرع') }}:</span><span>{{ view.branch_name }}</span><span class="muted">{{ t('المورد') }}:</span><span>{{ view.supplier_name || '—' }}</span><span class="tag" :class="view.void_at ? 'bad' : 'ok'">{{ view.void_at ? t('ملغاة') : t('سارية') }}</span></div>
        <div class="tbw"><table class="qt"><thead><tr><th>{{ t('الصنف') }}</th><th class="n">{{ t('الكمية') }}</th><th class="n">{{ t('التكلفة') }}</th><th>{{ t('تشغيلة') }}</th><th class="n">{{ t('الإجمالي') }}</th></tr></thead>
          <tbody><tr v-for="i in view.items" :key="i.id"><td>{{ i.name }}</td><td class="n">{{ E.num(i.qty) }} {{ i.unit }}</td><td class="n">{{ E.money(i.cost) }}</td><td class="muted sm">{{ i.batch_no || '' }} {{ i.expiry_date || '' }}</td><td class="n">{{ E.money(i.qty * i.cost) }}</td></tr>
          <tr class="tot"><td colspan="4">{{ t('الإجمالي') }} <span v-if="view.discount">({{ t('بعد خصم') }} {{ E.money(view.discount) }})</span> · {{ t('المدفوع') }} {{ E.money(view.paid) }} · {{ t('المتبقي') }} {{ E.money(remaining) }}</span></td><td class="n">{{ E.money(view.total) }}</td></tr></tbody></table></div>
        <div class="muted sm" style="margin-top:8px" v-if="view.note">{{ view.note }}</div>
        <div class="red sm b" style="margin-top:8px" v-if="view.void_at">{{ t('أُلغيت') }}: {{ view.void_reason }}</div>
        <template #f><button class="qb" @click="printP(view)"><i class="fas fa-print"></i> {{ t('طباعة') }}</button><button class="qb d" v-if="!ro && !view.void_at" @click="askVoid(view)">{{ t('إلغاء الفاتورة') }}</button><button class="qb" @click="view = null">{{ t('إغلاق') }}</button></template>
      </ui-modal>

      <ui-modal v-if="sm" :title="sm.id ? t('تعديل مورد') : t('إضافة مورد')" width="520px" @close="sm = null">
        <div class="fm"><div class="row">
          <div class="c12"><label class="qk">{{ t('اسم المورد') }} <b>*</b></label><input class="qi" v-model="sm.name" @keyup.enter="saveS"></div>
          <div class="c6"><label class="qk">{{ t('الهاتف') }}</label><input class="qi" v-model="sm.phone"></div>
          <div class="c6"><label class="qk">{{ t('الرقم الضريبي') }}</label><input class="qi" v-model="sm.tax_number"></div>
          <div class="c12"><label class="qk">{{ t('العنوان') }}</label><input class="qi" v-model="sm.address"></div>
          <div class="c12"><label class="qk">{{ t('ملاحظات') }}</label><textarea class="qi" v-model="sm.note"></textarea></div>
        </div></div>
        <template #f><button class="qb p" @click="saveS"><i class="fas fa-check"></i> {{ t('حفظ') }}</button><button class="qb" @click="sm = null">{{ t('إلغاء') }}</button></template>
      </ui-modal>

      <ui-modal v-if="sd" :title="sd.s.name" width="820px" @close="sd = null">
        <div class="pqe-kpis">
          <div class="pqe-kpi" :class="sd.s.balance > 0 ? 'dn' : 'up'"><span>{{ t('الرصيد') }}</span><b>{{ E.money(sd.s.balance) }}</b></div>
          <div class="pqe-kpi"><span>{{ t('فواتير') }}</span><b>{{ sd.inv.length }}</b></div>
        </div>
        <div class="gap" style="justify-content:flex-end;margin-bottom:6px"><button class="qb p" v-if="!ro" @click="openPay"><i class="fas fa-hand-holding-dollar"></i> {{ t('سداد للمورد') }}</button></div>
        <div class="pqe-grid" style="grid-template-columns:1fr 1fr">
          <div><div class="b sm" style="margin-bottom:5px">{{ t('الفواتير') }}</div><div class="tbw" style="max-height:300px"><table class="qt"><tbody><tr v-for="i in sd.inv" :key="i.id" :class="{ off: i.void_at }"><td class="n">{{ i.number }}</td><td class="muted sm">{{ i.date }}</td><td class="n">{{ E.money(i.total) }}</td></tr></tbody></table></div></div>
          <div><div class="b sm" style="margin-bottom:5px">{{ t('السدادات') }}</div><div class="tbw" style="max-height:300px"><table class="qt"><tbody><tr v-for="p in sd.pays" :key="p.id"><td class="muted sm now">{{ p.date }}</td><td class="n b">{{ E.money(p.amount) }}</td><td class="muted sm">{{ p.note }}</td><td><button class="qb xs d" v-if="!ro && !p.purchase_id" @click="rmPay(p)"><i class="fas fa-trash"></i></button></td></tr></tbody></table></div></div>
        </div>
        <template #f><button class="qb" @click="sd = null">{{ t('إغلاق') }}</button></template>
      </ui-modal>

      <ui-modal v-if="pay" :title="t('سداد للمورد')" width="440px" @close="pay = null">
        <div class="fm"><div class="row">
          <div class="c6"><label class="qk">{{ t('المبلغ') }}</label><input class="qi" type="number" min="0" step="any" v-model.number="pay.amount"></div>
          <div class="c6"><label class="qk">{{ t('التاريخ') }}</label><input type="date" class="qi" v-model="pay.date"></div>
          <div class="c6"><label class="qk">{{ t('الطريقة') }}</label><select class="qi" v-model="pay.method"><option v-for="m in ['cash','bank','card','check']" :key="m" :value="m">{{ $root.mLabel(m) }}</option></select></div>
          <div class="c6"><label class="qk">{{ t('ملاحظة') }}</label><input class="qi" v-model="pay.note"></div>
        </div></div>
        <template #f><button class="qb p" @click="doPay"><i class="fas fa-check"></i> {{ t('تسجيل') }}</button><button class="qb" @click="pay = null">{{ t('إلغاء') }}</button></template>
      </ui-modal>

      <ui-modal v-if="vm" :title="t('إلغاء فاتورة شراء') + ' ' + vm.number" width="480px" @close="vm = null">
        <div class="warnbox" style="margin-bottom:10px">{{ t('يُعكس مخزون الفاتورة ومدفوعها للمورد، وتُحفظ بسجل الإلغاء.') }}</div>
        <label class="qk">{{ t('سبب الإلغاء') }} <b>*</b></label><textarea class="qi" v-model="vm.reason" style="width:100%"></textarea>
        <template #f><button class="qb d" @click="doVoid"><i class="fas fa-ban"></i> {{ t('إلغاء الفاتورة') }}</button><button class="qb" @click="vm = null">{{ t('رجوع') }}</button></template>
      </ui-modal>

      <!-- أمر شراء جديد أو تعديل ما لم يُرسل منه -->
      <ui-modal v-if="pon" :title="pon.id ? t('تعديل أمر شراء') : t('أمر شراء جديد')" width="860px" @close="pon = null">
        <div class="fm"><div class="row">
          <div class="c3"><label class="qk">{{ t('الفرع') }}</label><select class="qi" v-model="pon.branch_id" :disabled="!!pon.id"><option v-for="b in E.S.branches" :key="b.id" :value="b.id">{{ b.name }}</option></select></div>
          <div class="c3"><label class="qk">{{ t('المورد') }}</label><select class="qi" v-model="pon.supplier_id"><option value="">{{ t('بدون مورد') }}</option><option v-for="s in sup.rows" :key="s.id" :value="s.id">{{ s.name }}</option></select></div>
          <div class="c3"><label class="qk">{{ t('التاريخ المتوقع') }}</label><input type="date" class="qi" v-model="pon.expected_date"></div>
          <div class="c3"><label class="qk">{{ t('ملاحظة') }}</label><input class="qi" v-model="pon.note"></div>
          <div class="c12"><ui-lines v-model="pon.lines" :branch-id="pon.branch_id" cost units></ui-lines></div>
        </div></div>
        <div class="note">{{ t('يُرسل للمورد ثم يُستلم منه — الاستلام ينشئ فاتورة الشراء ويحدّث ما استُلم. الكمية والتكلفة بوحدة الشراء (كيس = كم كجم).') }}</div>
        <template #f><button class="qb p" @click="poSave"><i class="fas fa-check"></i> {{ t('حفظ الأمر') }}</button><button class="qb" @click="pon = null">{{ t('إلغاء') }}</button></template>
      </ui-modal>

      <ui-modal v-if="pov" :title="t('أمر شراء') + ' ' + pov.number" width="860px" @close="pov = null">
        <div class="gap sm" style="margin-bottom:8px;flex-wrap:wrap"><span class="tag" :class="poCls(pov.status)">{{ t(pov.statusLabel) }}</span><span class="muted">{{ t('التاريخ') }}:</span><span>{{ dt(pov.at) }}</span><span class="muted">{{ t('الفرع') }}:</span><span>{{ pov.branch_name }}</span><span class="muted">{{ t('المورد') }}:</span><span>{{ pov.supplier_name || '—' }}</span><template v-if="pov.expected_date"><span class="muted">{{ t('التاريخ المتوقع') }}:</span><span>{{ pov.expected_date }}</span></template></div>
        <div class="tbw"><table class="qt"><thead><tr><th>{{ t('الصنف') }}</th><th>{{ t('الوحدة') }}</th><th class="n">{{ t('الكمية') }}</th><th class="n">{{ t('المستلم') }}</th><th class="n">{{ t('المتبقي') }}</th><th class="n">{{ t('التكلفة') }}</th><th class="n">{{ t('الإجمالي') }}</th></tr></thead>
          <tbody><tr v-for="i in pov.items" :key="i.id"><td>{{ i.name }}</td><td>{{ i.unit }}</td><td class="n">{{ E.num(i.qty) }}</td><td class="n acc">{{ E.num(i.received_unit) }}</td><td class="n" :class="i.remaining_base > 0 ? 'red' : 'muted'">{{ E.num(i.remaining_base / (Number(i.qty_base) > 0 && Number(i.qty) > 0 ? i.qty_base / i.qty : 1)) }}</td><td class="n">{{ E.money(i.cost) }}</td><td class="n">{{ E.money(i.total) }}</td></tr></tbody>
          <tr class="tot"><td colspan="6">{{ t('الإجمالي') }}</td><td class="n">{{ E.money(pov.total) }}</td></tr></tbody></table></div>
        <div class="gap" style="justify-content:space-between;margin-top:8px"><span class="muted sm">{{ t('قيمة المستلم') }}: <b>{{ E.money(pov.received_total) }}</b><template v-if="pov.supplier"> · {{ pov.supplier.phone }}</template></span><span class="muted sm">{{ pov.note }}</span></div>
        <div class="red sm" v-if="pov.cancel_reason">{{ t('سبب الإلغاء') }}: {{ pov.cancel_reason }}</div>
        <template #f>
          <button class="qb p" v-if="!ro && (pov.status === 'open' || pov.status === 'sent' || pov.status === 'partial')" @click="poReceive(pov)"><i class="fas fa-truck"></i> {{ t('استلام') }}</button>
          <button class="qb" v-if="!ro && pov.status === 'open'" @click="poEdit(pov)"><i class="fas fa-pen"></i> {{ t('تعديل') }}</button>
          <button class="qb w" v-if="!ro && pov.status === 'open'" @click="poSend(pov)"><i class="fas fa-paper-plane"></i> {{ t('إرسال للمورد') }}</button>
          <button class="qb d" v-if="!ro && (pov.status === 'open' || pov.status === 'sent') && pov.items.every(i => !(i.received_base > 0))" @click="poCancel(pov)">{{ t('إلغاء الأمر') }}</button>
          <button class="qb" v-if="!ro && (pov.status === 'sent' || pov.status === 'partial')" @click="poClose(pov)">{{ t('إغلاق بما استُلم') }}</button>
          <button class="qb" @click="printPo(pov)"><i class="fas fa-print"></i> {{ t('طباعة') }}</button>
          <button class="qb" @click="pov = null">{{ t('إغلاق') }}</button></template>
      </ui-modal>

      <ui-modal v-if="rcv" :title="t('استلام من أمر شراء') + ' ' + rcv.number" width="860px" @close="rcv = null">
        <div class="note" style="margin-bottom:8px">{{ t('الكمية بوحدة الأمر والتكلفة للوحدة — الاستلام ينشئ فاتورة الشراء ويُدخل المخزون بوحدته الأساس.') }}</div>
        <div class="fm"><div class="row">
          <div class="c3"><label class="qk">{{ t('تاريخ الفاتورة') }}</label><input type="date" class="qi" v-model="rcv.date"></div>
          <div class="c2"><label class="qk">{{ t('خصم') }}</label><input class="qi" type="number" min="0" step="any" v-model.number="rcv.discount"></div>
          <div class="c2"><label class="qk">{{ t('ضريبة') }}</label><input class="qi" type="number" min="0" step="any" v-model.number="rcv.tax"></div>
          <div class="c2"><label class="qk">{{ t('مدفوع مع الفاتورة') }}</label><input class="qi" type="number" min="0" step="any" v-model.number="rcv.paid"></div>
          <div class="c3"><label class="qk">{{ t('طريقة الدفع') }}</label><select class="qi" v-model="rcv.pay_method"><option v-for="m in ['cash','bank','card','check']" :key="m" :value="m">{{ $root.mLabel(m) }}</option></select></div>
          <div class="c12"><div class="tbw"><table class="qt"><thead><tr><th>{{ t('الصنف') }}</th><th class="n">{{ t('مطلوب') }}</th><th class="n">{{ t('مُستلم') }}</th><th style="width:110px">{{ t('الكمية المستلمة') }} *</th><th style="width:110px">{{ t('التكلفة للوحدة') }}</th><th>{{ t('تشغيلة') }}</th><th>{{ t('الصلاحية') }}</th><th class="n">{{ t('الإجمالي') }}</th></tr></thead>
            <tbody><tr v-for="l in rcv.lines" :key="l.po_item_id"><td class="b">{{ l.name }} <span class="muted sm">{{ l.unit }}</span></td><td class="n muted">{{ E.num(l.ordered) }}</td><td class="n muted">{{ E.num(l.done) }}</td>
              <td><input class="qi" type="number" min="0" step="any" v-model.number="l.qty" :max="l.left" style="width:100%" @focus="rcvFill(l)"></td>
              <td><input class="qi" type="number" min="0" step="any" v-model.number="l.cost" style="width:100%"></td>
              <td><input class="qi" v-model="l.batch_no" :disabled="!l.use_batches" style="width:100%" :placeholder="t('رقم')"></td>
              <td><input class="qi" type="date" v-model="l.expiry" :disabled="!l.use_batches" style="width:100%"></td>
              <td class="n">{{ E.money((Number(l.qty) || 0) * (Number(l.cost) || 0)) }}</td></tr></tbody></table></div></div>
          <div class="c12"><label class="qk">{{ t('ملاحظة') }}</label><input class="qi" v-model="rcv.note"></div>
        </div></div>
        <template #f><span class="b" style="margin-left:auto">{{ t('إجمالي المستلم') }}: <b class="acc">{{ E.money(rcvTotal) }}</b></span><button class="qb p" @click="poReceiveGo"><i class="fas fa-check"></i> {{ t('تسجيل الاستلام') }}</button><button class="qb" @click="rcv = null">{{ t('إلغاء') }}</button></template>
      </ui-modal>

      <ui-modal v-if="pcv" :title="t('إلغاء أمر شراء') + ' ' + pcv.number" width="480px" @close="pcv = null">
        <label class="qk">{{ t('سبب الإلغاء') }} <b>*</b></label><input class="qi" v-model="pcv.reason" @keyup.enter="poCancelGo" style="width:100%">
        <div class="note" style="margin-top:6px">{{ t('لا يُلغى أمر استُلم منه شيء — يُغلق بما استُلم.') }}</div>
        <template #f><button class="qb d" @click="poCancelGo"><i class="fas fa-ban"></i> {{ t('إلغاء الأمر') }}</button><button class="qb" @click="pcv = null">{{ t('رجوع') }}</button></template>
      </ui-modal>
    </div>`
  };
})();

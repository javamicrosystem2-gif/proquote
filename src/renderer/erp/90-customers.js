// العملاء: بيانات بحقول ديناميكية من مهنة الفرع، رصيد الآجل، كشف حساب بالرصيد
// الجارٍ، سداد، قيد يدوي، واستيراد عملاء «قائمة الأسعار» الحاليين.
(function () {
  const E = window.PQERP;
  E.screens = E.screens || {};
  const blank = () => ({ id: null, code: '', name: '', phone: '', email: '', address: '', tax_number: '', note: '', active: 1, attrs: {} });
  E.screens.customers = {
    data: () => ({ q: '', res: { rows: [], total: 0, totalReceivable: 0 }, page: 1, m: null, led: null, pay: null, ent: null }),
    computed: {
      ro() { return E.S.session.readOnly || !E.can().customers; },
      defs() { const p = E.profNow(); return (p && p.fields.customer) || []; },
      custLabel() { const p = E.profNow(); return (p && p.doc.customer) || 'العميل'; }
    },
    watch: { q() { this.page = 1; this.list(); }, 'E.S.branchId': 'list' },
    mounted() { this.list(); },
    methods: {
      async list() { this.res = (await E.run(() => E.call('customers.list', { q: this.q, page: this.page, limit: 50, business_type: E.S.profId }))) || this.res; },
      edit(c) { this.m = c ? Object.assign(blank(), c, { attrs: Object.assign({}, c.attrs || {}) }) : blank(); },
      async save() {
        if (!this.m.name.trim()) return E.toast('اسم العميل إلزامي', 'er');
        for (const k in this.m.attrs) if (this.m.attrs[k] === '') delete this.m.attrs[k];
        const r = await E.run(() => E.call('customers.save', Object.assign({}, this.m, { business_type: E.S.profId })));
        if (r) { E.toast(this.m.id ? 'تم تعديل العميل' : 'تمت إضافة العميل'); this.m = null; this.list(); }
      },
      async del(c) {
        if (!(await E.confirm('حذف العميل «' + c.name + '»؟', 'حذف عميل', 'حذف'))) return;
        const r = await E.run(() => E.call('customers.remove', { id: c.id }));
        if (r) { E.toast('حُذف العميل'); this.list(); }
      },
      async ledger(c) { this.led = await E.run(() => E.call('customers.ledger', { customer_id: c.id })); },
      printLed() {
        const L = this.led;
        const rows = L.rows.map(r => ({ d: E.dt(r.at), k: { sale: 'بيع آجل', return: 'مرتجع', payment: 'سداد', opening: 'رصيد افتتاحي', manual: 'قيد', void: 'إلغاء' }[r.kind] || r.kind, n: r.note || '', dr: E.money(r.debit), cr: E.money(r.credit), b: E.money(r.run) }));
        const cols = [{ key: 'd', label: 'التاريخ' }, { key: 'k', label: 'البيان' }, { key: 'n', label: 'ملاحظة' }, { key: 'dr', label: 'عليه', n: true }, { key: 'cr', label: 'له', n: true }, { key: 'b', label: 'الرصيد', n: true }];
        return E.reportPrint('كشف حساب — ' + L.customer.name, cols, rows, E.t('الهاتف') + ': ' + (L.customer.phone || '—') + ' · ' + E.t('الرصيد الحالي') + ': ' + E.money(L.balance));
      },
      askPay(c) { this.pay = { customer_id: c.id, amount: Math.max(0, E.num(c.balance)), note: '' }; },
      async doPay() { const r = await E.run(() => E.call('customers.pay', this.pay)); if (r) { E.toast('سُجل السداد — الرصيد ' + E.money(r.balance)); this.pay = null; this.list(); } },
      askEnt(c) { this.ent = { customer_id: c.id, type: 'debit', kind: 'opening', amount: '', note: '' }; },
      async doEnt() { const r = await E.run(() => E.call('customers.entry', this.ent)); if (r) { E.toast('قُيّد — الرصيد ' + E.money(r.balance)); this.ent = null; this.list(); } },
      async importLegacy() {
        if (!(await E.confirm('استيراد عملاء «قائمة الأسعار» الحاليين إلى ERP؟ المكرر بالاسم يُتخطى.', 'استيراد العملاء'))) return;
        const r = await E.run(() => E.call('customers.importLegacy'));
        if (r) { E.toast('استُورد ' + r.imported + ' عميل' + (r.skipped ? ' وتُخطي ' + r.skipped : '')); this.list(); }
      }
    },
    template: `<div>
      <div class="pqe-bar">
        <span class="grow" style="position:relative;display:block"><i class="fas fa-search muted" style="position:absolute;right:11px;top:50%;transform:translateY(-50%)"></i><input class="qi" style="width:100%;padding-right:32px" v-model="q" :placeholder="t('بحث بالاسم أو الهاتف أو الكود')"></span>
        <span class="tag info">{{ t('آجل على العملاء') }}: <b>{{ E.money(res.totalReceivable) }}</b></span><span class="grow"></span>
        <button class="qb" v-if="!ro" @click="importLegacy"><i class="fas fa-arrow-down-wide-short"></i> {{ t('من العملاء الحاليين') }}</button>
        <button class="qb p" v-if="!ro" @click="edit(null)"><i class="fas fa-plus"></i> {{ t('إضافة عميل') }}</button>
      </div>
      <div class="tbw"><table class="qt"><thead><tr><th>{{ t('الكود') }}</th><th>{{ t(custLabel) }}</th><th>{{ t('الهاتف') }}</th><th class="n">{{ t('الرصيد') }}</th><th></th></tr></thead>
        <tbody><tr v-for="c in res.rows" :key="c.id" :class="{ off: !c.active }"><td class="n muted">{{ c.code }}</td><td class="b">{{ c.name }}<div class="muted sm" style="font-weight:400">{{ c.address }}</div></td><td class="n">{{ c.phone }}</td>
          <td class="n"><b :class="c.balance > 0.004 ? 'red' : 'acc'">{{ E.money(c.balance) }}</b></td>
          <td class="now"><button class="qb xs" @click="ledger(c)"><i class="fas fa-receipt"></i> {{ t('كشف حساب') }}</button> <button class="qb xs w" v-if="!ro && c.balance > 0.004" @click="askPay(c)">{{ t('سداد') }}</button> <button class="qb xs" v-if="!ro" @click="askEnt(c)">{{ t('قيد') }}</button> <button class="qb xs" v-if="!ro" @click="edit(c)">{{ t('تعديل') }}</button> <button class="qb xs d" v-if="!ro" @click="del(c)">{{ t('حذف') }}</button></td></tr></tbody></table>
        <ui-empty v-if="!res.rows.length" :msg="t('لا عملاء بعد')"></ui-empty>
        <ui-pager :page="page" :total="res.total" :limit="50" @go="page = $event; list()"></ui-pager></div>

      <ui-modal v-if="m" :title="m.id ? t('تعديل عميل') : t('إضافة عميل')" width="640px" @close="m = null">
        <div class="fm"><div class="row">
          <div class="c8"><label class="qk">{{ t('الاسم') }} <b>*</b></label><input class="qi" v-model="m.name" @keyup.enter="save"></div>
          <div class="c4"><label class="qk">{{ t('الكود') }}</label><input class="qi" v-model="m.code" :placeholder="t('تلقائي')"></div>
          <div class="c6"><label class="qk">{{ t('الهاتف') }}</label><input class="qi" v-model="m.phone"></div>
          <div class="c6"><label class="qk">{{ t('البريد الإلكتروني') }}</label><input class="qi" v-model="m.email"></div>
          <div class="c6"><label class="qk">{{ t('الرقم الضريبي') }}</label><input class="qi" v-model="m.tax_number"></div>
          <div class="c6"><label class="qk">{{ t('العنوان') }}</label><input class="qi" v-model="m.address"></div>
          <div class="c12"><label class="qk">{{ t('ملاحظات') }}</label><textarea class="qi" v-model="m.note"></textarea></div>
          <div class="c12"><label class="qk">{{ t('حقول إضافية') }} <span class="muted" v-if="E.profNow()">— {{ t(E.profNow().name) }}</span></label><ui-dyn :defs="defs" v-model="m.attrs"></ui-dyn></div>
          <div class="c12"><label class="qck"><input type="checkbox" v-model="m.active" :true-value="1" :false-value="0">{{ t('العميل نشط') }}</label></div>
        </div></div>
        <template #f><button class="qb p" @click="save"><i class="fas fa-check"></i> {{ t('حفظ') }}</button><button class="qb" @click="m = null">{{ t('إلغاء') }}</button></template>
      </ui-modal>

      <ui-modal v-if="led" :title="t('كشف حساب') + ' — ' + led.customer.name" width="860px" @close="led = null">
        <div class="pqe-kpis"><div class="pqe-kpi"><span>{{ t('رصيد أول المدة') }}</span><b>{{ E.money(led.openBalance) }}</b></div><div class="pqe-kpi dn"><span>{{ t('عليه') }}</span><b>{{ E.money(led.totalDebit) }}</b></div><div class="pqe-kpi up"><span>{{ t('له') }}</span><b>{{ E.money(led.totalCredit) }}</b></div><div class="pqe-kpi" :class="led.balance >= 0 ? 'dn' : 'up'"><span>{{ t('الرصيد الحالي') }}</span><b>{{ E.money(led.balance) }}</b></div></div>
        <div class="tbw" style="max-height:52vh"><table class="qt"><thead><tr><th>{{ t('التاريخ') }}</th><th>{{ t('البيان') }}</th><th>{{ t('ملاحظة') }}</th><th class="n">{{ t('عليه') }}</th><th class="n">{{ t('له') }}</th><th class="n">{{ t('الرصيد') }}</th></tr></thead>
          <tbody><tr v-for="r in led.rows" :key="r.id"><td class="now muted">{{ E.dt(r.at) }}</td><td><span class="tag" :class="r.kind === 'payment' ? 'ok' : r.kind === 'void' ? 'bad' : 'info'">{{ { sale: t('بيع آجل'), return: t('مرتجع'), payment: t('سداد'), opening: t('رصيد افتتاحي'), manual: t('قيد'), void: t('إلغاء') }[r.kind] || r.kind }}</span></td><td class="muted sm">{{ r.note }}</td>
            <td class="n">{{ r.debit ? E.money(r.debit) : '' }}</td><td class="n">{{ r.credit ? E.money(r.credit) : '' }}</td><td class="n b">{{ E.money(r.run) }}</td></tr></tbody></table>
          <ui-empty v-if="!led.rows.length" :msg="t('لا قيود')"></ui-empty></div>
        <template #f><button class="qb" @click="printLed"><i class="fas fa-print"></i> {{ t('طباعة') }}</button><button class="qb" @click="led = null">{{ t('إغلاق') }}</button></template>
      </ui-modal>

      <ui-modal v-if="pay" :title="t('سداد من العميل')" width="440px" @close="pay = null">
        <div class="fm"><div class="row">
          <div class="c6"><label class="qk">{{ t('المبلغ') }}</label><input class="qi" type="number" min="0" step="any" v-model.number="pay.amount" style="width:100%"></div>
          <div class="c6"><label class="qk">{{ t('ملاحظة') }}</label><input class="qi" v-model="pay.note" style="width:100%"></div>
        </div></div>
        <template #f><button class="qb p" @click="doPay"><i class="fas fa-check"></i> {{ t('تسجيل') }}</button><button class="qb" @click="pay = null">{{ t('إلغاء') }}</button></template>
      </ui-modal>

      <ui-modal v-if="ent" :title="t('قيد يدوي')" width="460px" @close="ent = null">
        <div class="note" style="margin-bottom:8px">{{ t('رصيد افتتاحي أو تسوية: «عليه» يزيد دين العميل و«له» ينقصه.') }}</div>
        <div class="fm"><div class="row">
          <div class="c6"><label class="qk">{{ t('النوع') }}</label><select class="qi" v-model="ent.type" style="width:100%"><option value="debit">{{ t('عليه (مديون)') }}</option><option value="credit">{{ t('له (دائن)') }}</option></select></div>
          <div class="c6"><label class="qk">{{ t('نوع القيد') }}</label><select class="qi" v-model="ent.kind" style="width:100%"><option value="opening">{{ t('رصيد افتتاحي') }}</option><option value="manual">{{ t('قيد يدوي') }}</option></select></div>
          <div class="c6"><label class="qk">{{ t('المبلغ') }}</label><input class="qi" type="number" min="0" step="any" v-model.number="ent.amount" style="width:100%"></div>
          <div class="c6"><label class="qk">{{ t('ملاحظة') }}</label><input class="qi" v-model="ent.note" style="width:100%"></div>
        </div></div>
        <template #f><button class="qb p" @click="doEnt"><i class="fas fa-check"></i> {{ t('تقييد') }}</button><button class="qb" @click="ent = null">{{ t('إلغاء') }}</button></template>
      </ui-modal>
    </div>`
  };
})();

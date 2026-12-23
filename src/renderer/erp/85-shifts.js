// الورديات: الحالية (ملخص بطريقة الدفع والنقدية المتوقعة وحركات النقدية) مع تقرير X،
// وإغلاق بتقرير Z وفرق العد، وسجل الورديات السابقة.
(function () {
  const E = window.PQERP;
  E.screens = E.screens || {};
  E.screens.shifts = {
    data: () => ({ sub: 'now', cur: null, list: { rows: [] }, mv: null, cl: null, op: null, det: null }),
    computed: {
      ro() { return E.S.session.readOnly || !E.can().shifts; },
      canUse() { return !!E.can().shifts; },
      // الوردية لفرع بعينه: بلا فرع محدد (كل الفروع) تُختار الفرع أولاً لا أن يُفترض أول فرع
      br() { return E.S.branchId || (E.S.branches.length === 1 ? E.S.branches[0].id : ''); },
      rows() { return this.list.rows || []; }
    },
    watch: { 'E.S.branchId'() { this.reload(); } },
    mounted() { this.reload(); },
    methods: {
      async reload() { await this.loadCur(); await this.loadList(); },
      async loadCur() { if (!this.br) { this.cur = null; return; } this.cur = await E.run(() => E.call('shifts.current', { branch_id: this.br })); },
      async loadList() { this.list = (await E.run(() => E.call('shifts.list', { branch_id: this.br || undefined, limit: 60 }))) || { rows: [] }; },
      s() { return this.cur && this.cur.shift ? this.cur.shift : null; },
      pickBranch(e) { E.setBranch(e.target.value); },
      openAsk() { this.op = { opening: 0, note: '' }; },
      async openDo() {
        const r = await E.run(() => E.call('shifts.open', { branch_id: this.br, opening_float: this.op.opening, note: this.op.note }));
        if (r) { E.toast('فُتحت الوردية ' + r.number); this.op = null; this.reload(); }
      },
      askMv(type) { this.mv = { id: this.s().id, type, amount: '', reason: '' }; },
      async mvDo() {
        if (!this.mv.reason.trim()) return E.toast('اكتب السبب', 'er');
        const r = await E.run(() => E.call('shifts.cashMove', this.mv));
        if (r) { E.toast('سُجلت حركة النقدية'); this.mv = null; this.loadCur(); }
      },
      askClose() { const x = this.s(); this.cl = { id: x.id, counted: x.summary.expectedCash, note: '' }; },
      async closeDo() {
        const r = await E.run(() => E.call('shifts.close', { id: this.cl.id, counted_cash: this.cl.counted, note: this.cl.note }));
        if (r) { E.toast('أُغلقت الوردية — فرق العد ' + E.money(r.summary.diff)); this.cl = null; this.reload(); if (E.hasReceiptPrinter()) this.print(r, true); }
      },
      async print(v, z) {
        const r = await E.run(() => E.call('print.shift', { id: v.id, title: z ? 'تقرير Z — إغلاق الوردية' : 'تقرير X — الوردية' }));
        if (r) await E.print('receipt', r.html, { pageWmm: 80, pageAuto: true, marginMode: 'none' });
      },
      async detail(row) { this.det = await E.run(() => E.call('shifts.get', { id: row.id })); }
    },
    template: `<div>
      <div class="pqe-sub"><button :class="{ on: sub === 'now' }" @click="sub = 'now'">{{ t('الوردية الحالية') }}</button><button :class="{ on: sub === 'hist' }" @click="sub = 'hist'">{{ t('سجل الورديات') }}</button></div>

      <template v-if="sub === 'now'">
        <div v-if="!br" class="pqe-card" style="max-width:560px;margin:40px auto;text-align:center">
          <i class="fas fa-code-branch" style="font-size:36px;color:var(--yel)"></i><h3 style="justify-content:center;margin-top:10px">{{ t('اختر الفرع أولاً') }}</h3>
          <p class="note">{{ t('الوردية لكل فرع على حدة — في وضع «كل الفروع» تُعرض سجلات الفروع معاً في «سجل الورديات».') }}</p>
          <div style="margin-top:12px"><select class="qi" style="max-width:280px" @change="pickBranch"><option value="" disabled>{{ t('الفرع') }}</option><option v-for="b in E.S.branches" :key="b.id" :value="b.id">{{ b.name }}</option></select></div>
        </div>
        <div v-else-if="cur && cur.open && cur.shift" class="pqe-grid" style="grid-template-columns:minmax(0,2fr) minmax(280px,1fr)">
          <div class="pqe-card">
            <h3><i class="fas fa-clock"></i>{{ t('وردية') }} {{ cur.shift.number }} — {{ cur.shift.branch_name }} <span class="tag ok">{{ t('مفتوحة') }}</span><span class="muted sm" style="font-weight:400">{{ cur.shift.user_name }} · {{ E.dt(cur.shift.opened_at) }}</span></h3>
            <div class="tbw"><table class="qt"><thead><tr><th>{{ t('طريقة الدفع') }}</th><th class="n">{{ t('المبيعات') }}</th><th class="n">{{ t('المرتجعات') }}</th><th class="n">{{ t('الصافي') }}</th></tr></thead>
              <tbody><tr v-for="(v, m) in cur.shift.summary.byMethod" :key="m"><td>{{ $root.mLabel(m) }}</td><td class="n">—</td><td class="n">—</td><td class="n b">{{ E.money(v) }}</td></tr>
              <tr v-if="!Object.keys(cur.shift.summary.byMethod).length"><td colspan="4" class="muted">{{ t('لا مبيعات بعد في هذه الوردية') }}</td></tr></tbody></table></div>
            <div class="pqe-kpis" style="margin-top:10px">
              <div class="pqe-kpi up"><span>{{ t('صافي المبيعات') }}</span><b>{{ E.money(cur.shift.summary.net) }}</b></div>
              <div class="pqe-kpi"><span>{{ t('عدد الفواتير') }}</span><b>{{ cur.shift.summary.count }}</b></div>
              <div class="pqe-kpi bl"><span>{{ t('الربح') }}</span><b>{{ E.money(cur.shift.summary.profit) }}</b></div>
              <div class="pqe-kpi yl"><span>{{ t('الضريبة') }} · {{ t('الخصم') }}</span><b>{{ E.money(cur.shift.summary.tax) }} · {{ E.money(cur.shift.summary.discount) }}</b></div>
            </div>
            <div class="gap" style="margin-top:4px"><button class="qb" v-if="cur.mine" @click="print(cur.shift, false)"><i class="fas fa-print"></i> {{ t('تقرير X') }}</button>
              <template v-if="canUse && cur.mine"><button class="qb w" @click="askMv('in')"><i class="fas fa-arrow-down"></i> {{ t('إيداع نقدية') }}</button><button class="qb y" @click="askMv('out')"><i class="fas fa-arrow-up"></i> {{ t('صرف نقدية') }}</button><button class="qb p" @click="askClose"><i class="fas fa-lock"></i> {{ t('إغلاق الوردية') }}</button></template>
              <span class="muted sm" v-if="!cur.mine">{{ t('هذه وردية مستخدم آخر — يغلقها صاحبها أو المالك/المدير') }}</span></div>
          </div>
          <div class="pqe-card">
            <h3><i class="fas fa-vault"></i>{{ t('النقدية في الدرج') }}</h3>
            <div class="hlist">
              <div class="hl"><span>{{ t('رصيد الافتتاح') }}</span><span></span><b class="n">{{ E.money(cur.shift.opening_float) }}</b></div>
              <div class="hl"><span>{{ t('مبيعات نقدية') }}</span><span></span><b class="n acc">{{ E.money(cur.shift.summary.cashSales) }}</b></div>
              <div class="hl"><span>{{ t('إيداعات') }}</span><span></span><b class="n acc">{{ E.money(cur.shift.summary.cashIn) }}</b></div>
              <div class="hl"><span>{{ t('مصروفات نقدية') }}</span><span></span><b class="n red">{{ E.money(-cur.shift.summary.cashOut) }}</b></div>
            </div>
            <div class="tot" style="border-radius:10px;margin-top:10px"><div class="r"><span class="b">{{ t('النقدية المتوقعة') }}</span><span class="big">{{ E.money(cur.shift.summary.expectedCash) }}</span></div></div>
            <div class="muted sm b" style="margin:12px 0 6px">{{ t('حركات النقدية') }}</div>
            <div class="tbw" style="max-height:220px"><table class="qt"><tbody><tr v-for="m in cur.shift.cashMoves" :key="m.id"><td><span class="tag" :class="m.type === 'in' ? 'ok' : 'mid'">{{ m.type === 'in' ? t('إيداع') : t('صرف') }}</span></td><td class="n b" :class="m.type === 'in' ? 'acc' : 'red'">{{ m.type === 'in' ? '+' : '−' }}{{ E.money(m.amount) }}</td><td class="muted sm">{{ m.reason }}</td></tr></tbody></table><ui-empty v-if="!cur.shift.cashMoves.length" :msg="t('لا حركات')"></ui-empty></div>
          </div>
        </div>
        <div v-else class="pqe-card" style="max-width:520px;margin:40px auto;text-align:center">
          <i class="fas fa-clock" style="font-size:36px;color:var(--yel)"></i><h3 style="justify-content:center;margin-top:10px">{{ cur ? t('لا وردية مفتوحة في هذا الجهاز') : '…' }}</h3>
          <p class="note">{{ E.S.settings && E.S.settings.pos.requireShift ? t('البيع هنا يشترط وردية مفتوحة — افتحها أولاً.') : t('يمكن البيع دون وردية، لكن فتحها يتيح تقرير X والنقدية المتوقعة وإغلاق Z.') }}</p>
          <div style="margin-top:12px"><button class="qb p" v-if="canUse && !E.S.session.readOnly" @click="openAsk"><i class="fas fa-play"></i> {{ t('فتح وردية') }}</button><span class="muted sm" v-else>{{ t('لا تملك صلاحية فتح وردية') }}</span></div>
        </div>
      </template>

      <template v-else>
        <div class="tbw"><table class="qt"><thead><tr><th>{{ t('الرقم') }}</th><th>{{ t('الفرع') }}</th><th>{{ t('المستخدم') }}</th><th>{{ t('الافتتاح') }}</th><th>{{ t('الإغلاق') }}</th><th class="n">{{ t('المبيعات') }}</th><th class="n">{{ t('النقدية المتوقعة') }}</th><th class="n">{{ t('المعدودة') }}</th><th class="n">{{ t('فرق العد') }}</th><th></th></tr></thead>
          <tbody><tr v-for="r in rows" :key="r.id"><td class="n b">{{ r.number }}</td><td>{{ r.branch_name }}</td><td>{{ r.user_name }}</td><td class="now">{{ E.dt(r.opened_at) }}</td><td class="now muted">{{ E.dt(r.closed_at) }}</td>
            <td class="n">{{ E.money(r.summary.net) }}</td><td class="n">{{ E.money(r.summary.expectedCash) }}</td><td class="n">{{ r.summary.countedCash == null ? '—' : E.money(r.summary.countedCash) }}</td>
            <td class="n"><b :class="!r.summary.diff ? 'muted' : r.summary.diff > 0 ? 'acc' : 'red'">{{ r.summary.diff == null ? '—' : E.money(r.summary.diff) }}</b></td>
            <td class="now"><span class="tag" :class="r.status === 'open' ? 'ok' : 'info'">{{ r.status === 'open' ? t('مفتوحة') : t('مغلقة') }}</span> <button class="qb xs" @click="detail(r)"><i class="fas fa-eye"></i></button></td></tr></tbody></table>
          <ui-empty v-if="!rows.length" :msg="t('لا ورديات مسجلة بعد')"></ui-empty></div>
      </template>

      <ui-modal v-if="mv" :title="mv.type === 'in' ? t('إيداع نقدية') : t('صرف نقدية')" width="440px" @close="mv = null">
        <div class="fm"><div class="row">
          <div class="c6"><label class="qk">{{ t('المبلغ') }} <b>*</b></label><input class="qi" type="number" min="0" step="any" v-model.number="mv.amount" style="width:100%"></div>
          <div class="c12"><label class="qk">{{ t('السبب') }} <b>*</b></label><input class="qi" v-model="mv.reason" style="width:100%"></div>
        </div></div>
        <template #f><button class="qb p" @click="mvDo"><i class="fas fa-check"></i> {{ t('تسجيل') }}</button><button class="qb" @click="mv = null">{{ t('إلغاء') }}</button></template>
      </ui-modal>

      <ui-modal v-if="op" :title="t('فتح وردية')" width="440px" @close="op = null">
        <div class="fm"><div class="row">
          <div class="c6"><label class="qk">{{ t('رصيد افتتاحي') }}</label><input class="qi" type="number" min="0" step="any" v-model.number="op.opening" style="width:100%"></div>
          <div class="c6"><label class="qk">{{ t('ملاحظة') }}</label><input class="qi" v-model="op.note" style="width:100%"></div>
        </div></div>
        <template #f><button class="qb p" @click="openDo"><i class="fas fa-play"></i> {{ t('فتح') }}</button><button class="qb" @click="op = null">{{ t('إلغاء') }}</button></template>
      </ui-modal>

      <ui-modal v-if="cl" :title="t('إغلاق الوردية')" width="460px" @close="cl = null">
        <div class="warnbox" style="margin-bottom:10px">{{ t('عدّ النقدية في الدرج فعلياً — الفرق عن المتوقع يُسجل في تقرير Z.') }}</div>
        <label class="qk">{{ t('النقدية المعدودة') }} <b>*</b></label><input class="qi" type="number" min="0" step="any" v-model.number="cl.counted" style="width:100%">
        <div class="muted sm" style="margin-top:6px">{{ t('المتوقع') }}: {{ E.money(s() && s().summary.expectedCash) }} · {{ t('الفرق') }}: <b>{{ E.money((Number(cl.counted) || 0) - (s() ? s().summary.expectedCash : 0)) }}</b></div>
        <label class="qk" style="margin-top:8px">{{ t('ملاحظة الإغلاق') }}</label><input class="qi" v-model="cl.note" style="width:100%">
        <template #f><button class="qb p" @click="closeDo"><i class="fas fa-lock"></i> {{ t('إغلاق وتقرير Z') }}</button><button class="qb" @click="cl = null">{{ t('إلغاء') }}</button></template>
      </ui-modal>

      <ui-modal v-if="det" :title="t('وردية') + ' ' + det.number" width="640px" @close="det = null">
        <div class="gap sm" style="margin-bottom:8px"><span>{{ det.branch_name }}</span><span class="muted">{{ det.user_name }}</span><span>{{ E.dt(det.opened_at) }} → {{ E.dt(det.closed_at) }}</span><span class="tag" :class="det.status === 'open' ? 'ok' : 'info'">{{ det.status === 'open' ? t('مفتوحة') : t('مغلقة') }}</span></div>
        <div class="tbw"><table class="qt"><tbody><tr v-for="(v, m) in det.summary.byMethod" :key="m"><td>{{ $root.mLabel(m) }}</td><td class="n b">{{ E.money(v) }}</td></tr>
          <tr><td>{{ t('النقدية المتوقعة') }}</td><td class="n">{{ E.money(det.summary.expectedCash) }}</td></tr><tr><td>{{ t('النقدية المعدودة') }}</td><td class="n">{{ E.money(det.summary.countedCash) }}</td></tr>
          <tr class="tot"><td>{{ t('فرق العد') }}</td><td class="n">{{ E.money(det.summary.diff) }}</td></tr></tbody></table></div>
        <div class="b sm" style="margin:10px 0 5px">{{ t('بالكاشير') }}</div>
        <div class="gap"><span class="tag" v-for="u in det.byUser" :key="u.id">{{ u.name || '—' }}: {{ u.n }} {{ t('فاتورة') }} · {{ E.money(u.total) }}</span></div>
        <template #f><button class="qb" @click="print(det, det.status !== 'open')"><i class="fas fa-print"></i> {{ t('طباعة') }}</button><button class="qb" @click="det = null">{{ t('إغلاق') }}</button></template>
      </ui-modal>
    </div>`
  };
})();

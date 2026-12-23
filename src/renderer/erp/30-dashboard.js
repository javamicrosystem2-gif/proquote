// لوحة المدير: بطاقات ومؤشرات ورسوم وتنبيهات لفترة وفرع (أو كل الفروع)
(function () {
  const E = window.PQERP;
  E.screens = E.screens || {};
  E.screens.dash = {
    data: () => ({ from: E.monthStart(), to: E.today(), quick: 'month', d: null }),
    computed: {
      series() { return ((this.d && this.d.series) || []).map(s => ({ label: s.label, v: s.sale, ret: s.return })); },
      byHour() { return ((this.d && this.d.byHour) || []).map(h => ({ label: h.label + ':00', v: h.v })); },
      // أسماء الكاشيرية: مجهول المعرّف يُعرض بعبارة مفهومة لا برمزه الخام
      byUser() { return ((this.d && this.d.byUser) || []).map(u => ({ label: u.unknown ? this.t(u.rawId ? 'مستخدم محذوف' : 'بلا مستخدم') : u.label, v: u.v })); },
      named() { return ((this.d && this.d.byUser) || []).some(u => !u.unknown); },
      kpis() {
        const k = this.d && this.d.kpi;
        if (!k) return [];
        return [
          { l: 'المبيعات', v: k.sales, c: 'up' }, { l: 'المرتجعات', v: k.returns, c: 'dn' }, { l: 'صافي المبيعات', v: k.net, c: 'up' }, { l: 'عدد الفواتير', v: k.count, n: true },
          { l: 'متوسط الفاتورة', v: k.avg }, { l: 'الربح', v: k.profit, c: 'bl', s: k.margin + '%' }, { l: 'التكلفة', v: k.cost }, { l: 'المصروفات', v: this.d.expenses, c: 'yl' }
        ];
      },
      clean() { const a = (this.d && this.d.alerts) || {}; return !a.lowStock && !a.nearExpiry && !a.openShifts && !a.voids && !a.countDue; }
    },
    watch: { 'E.S.branchId': 'load' },
    mounted() { this.load(); },
    methods: {
      setQuick(k) { this.quick = k; const r = E.range(k); this.from = r.from; this.to = r.to; this.load(); },
      async load() { this.d = await E.run(() => E.call('reports.dashboard', { from: this.from, to: this.to, branch_id: E.S.branchId })); },
      go(tab) { E.S.tab = tab; }
    },
    template: `<div>
      <div class="pqe-bar">
        <button v-for="q in [['day','اليوم'],['week','7 أيام'],['month','هذا الشهر'],['year','هذا العام']]" :key="q[0]" class="qb sm" :class="{ on: quick === q[0] }" @click="setQuick(q[0])">{{ t(q[1]) }}</button>
        <span class="grow"></span>
        <label class="gap" style="font-size:12px;color:var(--t2)">{{ t('من') }} <input type="date" class="qi" style="width:150px" v-model="from" @change="quick = ''; load()"></label>
        <label class="gap" style="font-size:12px;color:var(--t2)">{{ t('إلى') }} <input type="date" class="qi" style="width:150px" v-model="to" @change="quick = ''; load()"></label>
      </div>
      <template v-if="d">
        <div class="pqe-kpis"><div class="pqe-kpi" :class="k.c" v-for="k in kpis" :key="k.l"><span>{{ t(k.l) }}</span><b>{{ k.n ? k.v : E.money(k.v) }}</b><small v-if="k.s">{{ k.s }}</small></div></div>
        <div class="pqe-grid" style="grid-template-columns:minmax(0,2fr) minmax(260px,1fr)">
          <div class="pqe-card"><h3><i class="fas fa-chart-column"></i>{{ t('المبيعات باليوم') }}</h3><ui-bars :items="series"></ui-bars>
            <div class="legend"><span><i style="background:var(--acc)"></i>{{ t('مبيعات') }}</span><span><i style="background:var(--red)"></i>{{ t('مرتجعات') }}</span></div></div>
          <div class="pqe-card"><h3><i class="fas fa-code-branch"></i>{{ t('المبيعات بالفرع') }}</h3><ui-donut :items="d.byBranch" :center="t('فروع')"></ui-donut></div>
        </div>
        <div class="pqe-grid" style="grid-template-columns:repeat(4,minmax(0,1fr));margin-top:12px">
          <div class="pqe-card"><h3><i class="fas fa-star"></i>{{ t('أعلى الأصناف') }}</h3><ui-hlist :items="d.topItems"></ui-hlist></div>
          <div class="pqe-card"><h3><i class="fas fa-wallet"></i>{{ t('طرق الدفع') }}</h3><ui-donut :items="d.byPayment" :center="t('دفع')"></ui-donut></div>
          <div class="pqe-card"><h3><i class="fas fa-folder-open"></i>{{ t('التصنيفات') }}</h3><ui-hlist :items="d.byCategory"></ui-hlist></div>
          <div class="pqe-card"><h3><i class="fas fa-user-check"></i>{{ t('بالكاشير') }}</h3><ui-hlist v-if="named" :items="byUser"></ui-hlist>
            <div v-else class="note">{{ t('ليعرف النظام كل بيع بكاشيره: فعّل نظام المستخدمين في البرنامج وسجّل دخول كل كاشير برمزه.') }}</div></div>
        </div>
        <div class="pqe-grid" style="grid-template-columns:minmax(0,2fr) minmax(260px,1fr);margin-top:12px">
          <div class="pqe-card"><h3><i class="fas fa-clock"></i>{{ t('المبيعات بالساعة') }}</h3><ui-bars :items="byHour" color="var(--blu)"></ui-bars></div>
          <div class="pqe-card"><h3><i class="fas fa-bell"></i>{{ t('تنبيهات') }}</h3>
            <div class="gap" style="flex-direction:column;align-items:stretch">
              <div class="warnbox gap" style="justify-content:space-between;cursor:pointer" v-if="d.alerts.lowStock" @click="go('stock')"><span><i class="fas fa-triangle-exclamation"></i> {{ d.alerts.lowStock }} {{ t('صنف تحت الحد الأدنى') }}</span><b>{{ t('المخزون') }} ›</b></div>
              <div class="warnbox gap" style="justify-content:space-between;cursor:pointer" v-if="d.alerts.nearExpiry" @click="go('stock')"><span><i class="fas fa-capsules"></i> {{ d.alerts.nearExpiry }} {{ t('تشغيلة قاربت على الانتهاء') }}<template v-if="d.alerts.expired"> ({{ t('منتهية') }}: {{ d.alerts.expired }})</template></span><b>{{ t('المخزون') }} ›</b></div>
              <div class="warnbox gap" style="justify-content:space-between;cursor:pointer" v-if="d.alerts.openShifts" @click="go('shifts')"><span><i class="fas fa-clock"></i> {{ d.alerts.openShifts }} {{ t('وردية مفتوحة') }}</span><b>{{ t('الورديات') }} ›</b></div>
              <div class="warnbox gap" style="justify-content:space-between;cursor:pointer" v-if="d.alerts.voids" @click="go('reports')"><span><i class="fas fa-ban"></i> {{ d.alerts.voids }} {{ t('إلغاء فاتورة في الفترة') }}</span><b>{{ t('التقارير') }} ›</b></div>
              <div class="warnbox gap" style="justify-content:space-between;cursor:pointer" v-if="d.alerts.countDue" @click="go('stock')"><span><i class="fas fa-clipboard-check"></i> {{ d.alerts.countDue }} {{ t('فرع حان موعد جرده الدوري') }} — {{ (d.countRows || []).map(r => r.name + (r.age == null ? '' : ' (' + t('منذ') + ' ' + r.age + ' ' + t('يوماً') + ')')).join('، ') }}</span><b>{{ t('المخزون') }} ›</b></div>
              <div class="acc sm" v-if="clean"><i class="fas fa-circle-check"></i> {{ t('لا تنبيهات — كل شيء على ما يرام') }}</div>
              <div class="gap" style="flex-direction:column;align-items:stretch;margin-top:4px" v-if="d.lowRows.length">
                <div class="muted sm b">{{ t('أكثر النواقص') }}</div>
                <div class="gap" style="justify-content:space-between" v-for="r in d.lowRows" :key="r.id"><span class="now">{{ r.name }}</span><span class="red sm">{{ E.num(r.qty) }} {{ r.unit }}</span></div>
              </div>
            </div></div>
        </div>
      </template>
    </div>`
  };
})();

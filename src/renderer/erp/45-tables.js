// الطاولات والطلبات: مناطق الفرع وطاولاته وحالة كل طاولة (حرة · لها طلب · جاهزة
// للدفع)، وأقسام المطبخ التي تُرسل إليها طلبات كل تصنيف. الطلب نفسه يُنشأ
// ويدفع من الكاشير؛ هنا تُدار الخريطة.
(function () {
  const E = window.PQERP;
  E.screens = E.screens || {};
  const STATUS = { free: 'حرة', busy: 'له طلب', ready: 'جاهزة للدفع' };
  E.screens.tables = {
    // STATUS هنا ليصل إليه القالب (الثوابت خارج المكون لا تُرى فيه)
    data: () => ({ STATUS, map: { areas: [] }, stations: [], cats: [], catSt: {}, area: null, table: null, st: null }),
    computed: {
      brPick: { get() { return E.S.branchId; }, set(v) { E.setBranch(v); } },
      // الفرع المعروض: المختار، أو الوحيد
      bid() { return E.S.branchId || (E.S.branches.length === 1 ? E.S.branches[0].id : ''); },
      brName() { const b = E.S.branches.find(x => x.id === this.bid); return b ? b.name : ''; },
      ro() { return E.S.session.readOnly || !E.can().restaurant; },
      canSet() { return !E.S.session.readOnly && !!E.can().settings; }
    },
    watch: { 'E.S.branchId'() { this.load(); } },
    mounted() { this.load(); this._t = setInterval(() => { if (E.S.tab === 'tables' && this.bid) this.load(true); }, 8000); },
    beforeUnmount() { clearInterval(this._t); },
    methods: {
      async load(quiet) {
        if (!this.bid) { this.map = { areas: [] }; return; }
        const r = await E.run(() => E.call('restaurant.map', { branch_id: this.bid }));
        if (r) this.map = r;
        if (quiet) return;
        const [st, c] = await Promise.all([E.run(() => E.call('stations.list')), E.run(() => E.call('catalog.categories', { business_type: E.S.profId }))]);
        this.stations = Array.isArray(st) ? st : [];
        this.cats = c || [];
        this.catSt = {};
        for (const x of this.cats) this.catSt[x.id] = x.station_id || '';
      },
      stName(id) { const s = this.stations.find(x => x.id === id); return s ? s.name : ''; },
      openArea(a) { this.area = a ? { id: a.id, name: a.name } : { id: '', name: '' }; },
      async saveArea() {
        const a = this.area;
        if (!a.name.trim()) return E.toast('اكتب اسم المنطقة', 'er');
        const r = await E.run(() => E.call('restaurant.areaSave', { id: a.id || undefined, branch_id: this.bid, name: a.name }));
        if (r) { E.toast('حُفظت المنطقة'); this.area = null; this.load(); }
      },
      async rmArea(a) {
        if (!(await E.confirm('حذف منطقة «' + a.name + '»؟', 'حذف منطقة', 'حذف'))) return;
        const r = await E.run(() => E.call('restaurant.areaRemove', { id: a.id }));
        if (r) { E.toast('حُذفت المنطقة'); this.load(); }
      },
      openTable(tb, areaId) { this.table = tb ? { id: tb.id, name: tb.name, seats: tb.seats, area_id: tb.area_id } : { id: '', name: '', seats: '', area_id: areaId || ((this.map.areas[0] || {}).id || '') }; },
      async saveTable() {
        const t = this.table;
        if (!t.name.trim()) return E.toast('اكتب رقم أو اسم الطاولة', 'er');
        const r = await E.run(() => E.call('restaurant.tableSave', { id: t.id || undefined, branch_id: this.bid, area_id: t.area_id || undefined, name: t.name, seats: Number(t.seats) || 0 }));
        if (r) { E.toast('حُفظت الطاولة'); this.table = null; this.load(); }
      },
      async rmTable(tb) {
        if (!(await E.confirm('حذف الطاولة «' + tb.name + '»؟', 'حذف طاولة', 'حذف'))) return;
        const r = await E.run(() => E.call('restaurant.tableRemove', { id: tb.id }));
        if (r) { E.toast('حُذفت الطاولة'); this.load(); }
      },
      // ---------- أقسام المطبخ ----------
      openSt(s) { this.st = s ? { id: s.id, name: s.name } : { id: '', name: '' }; },
      async saveSt() {
        const s = this.st;
        if (!s.name.trim()) return E.toast('اكتب اسم قسم المطبخ', 'er');
        const r = await E.run(() => E.call('stations.save', { id: s.id || undefined, name: s.name }));
        if (r) { E.toast('حُفظ قسم المطبخ'); this.st = null; this.load(); }
      },
      async rmSt(s) {
        if (!(await E.confirm('حذف قسم المطبخ «' + s.name + '»؟ تصنيفاته تبقى بلا قسم.', 'حذف قسم', 'حذف'))) return;
        const r = await E.run(() => E.call('stations.remove', { id: s.id }));
        if (r) { E.toast('حُذف قسم المطبخ'); this.load(); }
      },
      async setCat(c) {
        const r = await E.run(() => E.call('catalog.categorySave', { id: c.id, name: c.name, station_id: this.catSt[c.id] || null }));
        if (r) { c.station_id = this.catSt[c.id] || null; E.toast('طلبات تصنيف «' + c.name + '» تذهب إلى ' + (this.stName(c.station_id) || 'بلا قسم')); }
      }
    },
    template: `<div>
      <div class="pqe-bar">
        <i class="fas fa-chair acc"></i>
        <select v-if="E.S.branches.length > 1" class="qi" v-model="brPick" :title="t('الفرع')"><option value="">{{ t('كل الفروع') }}</option><option v-for="b in E.S.branches" :key="b.id" :value="b.id">{{ b.name }}</option></select>
        <b v-else>{{ brName }}</b>
        <span class="pqe-chip" v-if="bid">{{ map.areas.reduce((s, a) => s + a.tables.length, 0) }} {{ t('طاولة') }} · {{ map.areas.reduce((s, a) => s + a.tables.filter(x => x.status !== 'free').length, 0) }} {{ t('لها طلب') }}</span>
        <span class="gap" style="margin-right:auto">
          <button class="qb" @click="openArea(null)" :disabled="ro || !bid"><i class="fas fa-plus"></i> {{ t('منطقة') }}</button>
          <button class="qb" @click="openTable(null)" :disabled="ro || !bid || !map.areas.length"><i class="fas fa-plus"></i> {{ t('طاولة') }}</button>
        </span>
      </div>
      <div class="warnbox" v-if="!E.S.branches.length">{{ t('أضف فرعاً أولاً من «الفروع والمستخدمون»') }}</div>
      <div class="warnbox" v-else-if="!bid">{{ t('اختر الفرع أولاً من الشريط العلوي') }}</div>
      <div class="pqe-grid" v-else>
        <div class="pqe-card" v-for="a in map.areas" :key="a.id">
          <h3><i class="fas fa-location-dot"></i> {{ a.name }} <span class="tag">{{ a.tables.length }}</span>
            <span class="gap" style="margin-right:auto">
              <button class="qb xs" @click="openTable(null, a.id)" :disabled="ro"><i class="fas fa-plus"></i> {{ t('طاولة') }}</button>
              <button class="qb xs" @click="openArea(a)" :disabled="ro" :title="t('تعديل')"><i class="fas fa-pen"></i></button>
              <button class="qb xs d" @click="rmArea(a)" :disabled="ro || a.tables.length" :title="t('لا تُحذف منطقة فيها طاولات')"><i class="fas fa-trash"></i></button></span></h3>
          <div class="tmap big">
            <div class="tm" :class="tb.status" v-for="tb in a.tables" :key="tb.id">
              <b>{{ tb.name }}</b><small v-if="tb.seats">{{ tb.seats }} {{ t('أشخاص') }}</small>
              <span class="tm-st">{{ t(STATUS[tb.status]) }}</span>
              <small v-if="tb.status !== 'free'" class="n">{{ E.money(tb.unpaid) }}</small>
              <span class="gap" style="margin-top:4px;justify-content:center">
                <button class="qb xs" @click="openTable(tb)" :disabled="ro" :title="t('تعديل')"><i class="fas fa-pen"></i></button>
                <button class="qb xs d" @click="rmTable(tb)" :disabled="ro || tb.status !== 'free'" :title="tb.status !== 'free' ? t('لا تُحذف طاولة لها طلب قائم') : t('حذف')"><i class="fas fa-trash"></i></button></span>
            </div>
            <span v-if="!a.tables.length" class="muted sm">{{ t('لا طاولات في هذه المنطقة بعد') }}</span>
          </div>
        </div>
        <div class="pqe-card" v-if="!map.areas.length"><div class="empty"><i class="fas fa-chair"></i>{{ t('لا مناطق أو طاولات بعد — أضف منطقة (صالة · تراس · خارجي) ثم طاولاتها، ولمس الطاولة الحرة من الكاشير يفتح طلب صالة') }}</div></div>

        <div class="pqe-card">
          <h3><i class="fas fa-fire-burner"></i> {{ t('أقسام المطبخ') }} <span class="muted sm" style="font-weight:400">{{ t('طلبات كل تصنيف تظهر على شاشة قسمه') }}</span>
            <button class="qb xs" style="margin-right:auto" @click="openSt(null)" :disabled="!canSet"><i class="fas fa-plus"></i> {{ t('قسم مطبخ') }}</button></h3>
          <div class="gap" style="margin-bottom:10px">
            <span class="pqe-chip" v-for="s in stations" :key="s.id">{{ s.name }} <i v-if="canSet" class="fas fa-xmark" style="cursor:pointer;opacity:.7" :title="t('حذف')" @click="rmSt(s)"></i></span>
            <span v-if="!stations.length" class="muted sm">{{ t('لا أقسام مطبخ بعد — أضف «مشوي» و«مشروبات» مثلاً') }}</span>
          </div>
          <div class="tbw"><table class="qt"><thead><tr><th>{{ t('التصنيف') }}</th><th style="width:240px">{{ t('قسم المطبخ') }}</th></tr></thead>
            <tbody><tr v-for="c in cats" :key="c.id"><td>{{ c.name }}</td><td><select class="qi" v-model="catSt[c.id]" :disabled="!canSet" @change="setCat(c)" style="width:100%"><option value="">{{ t('— بلا قسم —') }}</option><option v-for="s in stations" :key="s.id" :value="s.id">{{ s.name }}</option></select></td></tr>
              <tr v-if="!cats.length"><td colspan="2" class="muted">{{ t('لا تصنيفات في هذا القسم بعد') }}</td></tr></tbody></table></div>
        </div>
      </div>

      <ui-modal v-if="area" :title="area.id ? t('تعديل المنطقة') : t('منطقة جديدة')" width="420px" @close="area = null">
        <div class="fm"><div><label class="qk">{{ t('اسم المنطقة') }} <b>*</b></label><input class="qi" v-model="area.name" :placeholder="t('مثال: الصالة · التراس · الخارجي')" style="width:100%" @keyup.enter="saveArea"></div></div>
        <template #f><button class="qb p" @click="saveArea"><i class="fas fa-check"></i> {{ t('حفظ') }}</button><button class="qb" @click="area = null">{{ t('إلغاء') }}</button></template>
      </ui-modal>
      <ui-modal v-if="table" :title="table.id ? t('تعديل الطاولة') : t('طاولة جديدة')" width="460px" @close="table = null">
        <div class="fm"><div class="row">
          <div class="c6"><label class="qk">{{ t('المنطقة') }}</label><select class="qi" v-model="table.area_id" style="width:100%"><option v-for="a in map.areas" :key="a.id" :value="a.id">{{ a.name }}</option></select></div>
          <div class="c6"><label class="qk">{{ t('رقم أو اسم الطاولة') }} <b>*</b></label><input class="qi" v-model="table.name" style="width:100%" @keyup.enter="saveTable"></div>
          <div class="c6"><label class="qk">{{ t('عدد المقاعد') }}</label><input class="qi" type="number" min="0" step="1" v-model.number="table.seats" style="width:100%"></div>
        </div></div>
        <template #f><button class="qb p" @click="saveTable"><i class="fas fa-check"></i> {{ t('حفظ') }}</button><button class="qb" @click="table = null">{{ t('إلغاء') }}</button></template>
      </ui-modal>
      <ui-modal v-if="st" :title="st.id ? t('تعديل قسم المطبخ') : t('قسم مطبخ جديد')" width="420px" @close="st = null">
        <div class="fm"><div><label class="qk">{{ t('اسم القسم') }} <b>*</b></label><input class="qi" v-model="st.name" :placeholder="t('مثال: المشوي · المقبلات · المشروبات')" style="width:100%" @keyup.enter="saveSt"></div>
          <div class="note">{{ t('لكل تصنيف قسم مطبخ، فتظهر طلبات أصنافه على شاشته وحدها.') }}</div></div>
        <template #f><button class="qb p" @click="saveSt"><i class="fas fa-check"></i> {{ t('حفظ') }}</button><button class="qb" @click="st = null">{{ t('إلغاء') }}</button></template>
      </ui-modal>
    </div>`
  };
})();

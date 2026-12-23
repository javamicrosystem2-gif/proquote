// المصروفات: بنود وحركات لكل فرع ويوم مع صورة الإيصال، وملخص بالبند والفرع
(function () {
  const E = window.PQERP;
  E.screens = E.screens || {};
  const blank = () => ({ id: null, branch_id: E.S.branchId || '', category_id: '', amount: '', date: E.today(), note: '', image: '' });
  E.screens.expenses = {
    data: () => ({ f: { from: E.monthStart(), to: E.today(), cat: '' }, res: { rows: [], total: 0, sum: 0 }, cats: [], m: null, cm: null, catName: '', sum: null, img: null }),
    computed: {
      ro() { return E.S.session.readOnly || !E.can().expenses; },
      canCats() { return !!E.can().expenses; },
      byCat() { return ((this.sum && this.sum.byCategory) || []).map(x => ({ label: x.label, v: x.value })); }
    },
    watch: { 'E.S.branchId'() { this.reload(); } },
    mounted() { this.reload(); },
    methods: {
      async reload() { await this.loadCats(); await this.list(); },
      async loadCats() { this.cats = (await E.run(() => E.call('expenses.categories'))) || []; },
      async list() {
        const a = { branch_id: E.S.branchId, from: this.f.from, to: this.f.to, category_id: this.f.cat, limit: 1000 };
        const [r, s] = await Promise.all([E.run(() => E.call('expenses.list', a)), E.run(() => E.call('expenses.summary', a))]);
        this.res = r || this.res; this.sum = s || null;
      },
      edit(e) { this.m = e ? { id: e.id, branch_id: e.branch_id || '', category_id: e.category_id || '', amount: e.amount, date: e.date, note: e.note || '', image: '' } : blank(); },
      async onImg(e) { const f = e.target.files[0]; if (f) this.m.image = (await E.readImage(f)) || this.m.image; e.target.value = ''; },
      async save() {
        const r = await E.run(() => E.call('expenses.save', this.m));
        if (r) { E.toast(this.m.id ? 'تم تعديل المصروف' : 'سُجل المصروف'); this.m = null; this.list(); }
      },
      async del(e) {
        if (!(await E.confirm('حذف المصروف (' + E.money(e.amount) + ')؟', 'حذف مصروف', 'حذف'))) return;
        const r = await E.run(() => E.call('expenses.remove', { id: e.id }));
        if (r) { E.toast('حُذف المصروف'); this.list(); }
      },
      async saveCat() { if (!this.catName.trim()) return; const r = await E.run(() => E.call('expenses.categorySave', { name: this.catName })); if (r) { this.catName = ''; this.loadCats(); } },
      async delCat(c) { const r = await E.run(() => E.call('expenses.categoryRemove', { id: c.id })); if (r) { E.toast('حُذف البند'); this.loadCats(); } },
      async viewImg(e) { const r = await E.run(() => E.call('expenses.get', { id: e.id })); if (r) this.img = r.image; },
      exportCsv() {
        const rows = this.res.rows.map(r => ({ date: r.date, branch: r.branch_name, cat: r.category_name, amount: r.amount, note: r.note }));
        return E.saveCsv('expenses.csv', [{ key: 'date', label: 'التاريخ' }, { key: 'branch', label: 'الفرع' }, { key: 'cat', label: 'البند' }, { key: 'amount', label: 'المبلغ' }, { key: 'note', label: 'ملاحظة' }], rows);
      }
    },
    template: `<div>
      <div class="pqe-bar">
        <label class="gap" style="font-size:12px;color:var(--t2)">{{ t('من') }} <input type="date" class="qi" style="width:150px" v-model="f.from" @change="list"></label>
        <label class="gap" style="font-size:12px;color:var(--t2)">{{ t('إلى') }} <input type="date" class="qi" style="width:150px" v-model="f.to" @change="list"></label>
        <select class="qi" v-model="f.cat" @change="list"><option value="">{{ t('كل البنود') }}</option><option v-for="c in cats" :key="c.id" :value="c.id">{{ c.name }}</option></select>
        <span class="grow"></span>
        <button class="qb" v-if="E.view('reports')" @click="exportCsv"><i class="fas fa-file-export"></i> CSV</button>
        <button class="qb" v-if="canCats" @click="cm = true"><i class="fas fa-list"></i> {{ t('البنود') }}</button>
        <button class="qb p" v-if="!ro" @click="edit(null)"><i class="fas fa-plus"></i> {{ t('مصروف جديد') }}</button>
      </div>
      <div class="pqe-kpis">
        <div class="pqe-kpi yl"><span>{{ t('إجمالي المصروفات في الفترة') }}</span><b>{{ E.money(sum ? sum.total : 0) }}</b></div>
        <div class="pqe-kpi"><span>{{ t('عدد الحركات') }}</span><b>{{ res.total }}</b></div>
        <div class="pqe-kpi" v-for="b in (sum ? sum.byBranch.slice(0, 3) : [])" :key="b.label"><span>{{ b.label }}</span><b>{{ E.money(b.value) }}</b></div>
      </div>
      <div class="pqe-grid" style="grid-template-columns:minmax(0,2fr) minmax(280px,1fr)">
        <div class="tbw"><table class="qt"><thead><tr><th>{{ t('التاريخ') }}</th><th>{{ t('الفرع') }}</th><th>{{ t('البند') }}</th><th class="n">{{ t('المبلغ') }}</th><th>{{ t('ملاحظة') }}</th><th></th></tr></thead>
          <tbody><tr v-for="e in res.rows" :key="e.id"><td class="now">{{ e.date }}</td><td>{{ e.branch_name || '—' }}</td><td><span class="tag mid">{{ e.category_name || t('بدون بند') }}</span></td><td class="n b">{{ E.money(e.amount) }}</td><td class="muted sm">{{ e.note }}</td>
            <td class="now"><button class="qb xs" v-if="e.has_image" @click="viewImg(e)" :title="t('صورة الإيصال')"><i class="fas fa-image"></i></button> <button class="qb xs" v-if="!ro" @click="edit(e)">{{ t('تعديل') }}</button> <button class="qb xs d" v-if="!ro" @click="del(e)"><i class="fas fa-trash"></i></button></td></tr></tbody></table>
          <ui-empty v-if="!res.rows.length" :msg="t('لا مصروفات في هذه الفترة')"></ui-empty></div>
        <div class="pqe-card"><h3><i class="fas fa-chart-pie"></i>{{ t('المصروفات بالبند') }}</h3><ui-donut :items="byCat" :center="t('بنود')"></ui-donut></div>
      </div>

      <ui-modal v-if="m" :title="m.id ? t('تعديل مصروف') : t('مصروف جديد')" width="520px" @close="m = null">
        <div class="fm"><div class="row">
          <div class="c4"><label class="qk">{{ t('المبلغ') }} <b>*</b></label><input class="qi" type="number" min="0" step="any" v-model.number="m.amount"></div>
          <div class="c4"><label class="qk">{{ t('التاريخ') }}</label><input type="date" class="qi" v-model="m.date"></div>
          <div class="c4"><label class="qk">{{ t('الفرع') }}</label><select class="qi" v-model="m.branch_id"><option value="">{{ t('عام') }}</option><option v-for="b in E.S.branches" :key="b.id" :value="b.id">{{ b.name }}</option></select></div>
          <div class="c6"><label class="qk">{{ t('البند') }}</label><select class="qi" v-model="m.category_id"><option value="">{{ t('بدون بند') }}</option><option v-for="c in cats" :key="c.id" :value="c.id">{{ c.name }}</option></select></div>
          <div class="c6"><label class="qk">{{ t('ملاحظة') }}</label><input class="qi" v-model="m.note"></div>
          <div class="c12"><label class="qk">{{ t('صورة الإيصال') }}</label><div class="gap"><label class="qb" style="cursor:pointer"><i class="fas fa-camera"></i> {{ m.image ? t('تغيير الصورة') : t('اختيار صورة') }}<input type="file" accept="image/*" style="display:none" @change="onImg"></label><span v-if="m.image" class="tag ok">{{ t('ستُحفظ الصورة') }}</span></div></div>
        </div></div>
        <template #f><button class="qb p" @click="save"><i class="fas fa-check"></i> {{ t('حفظ') }}</button><button class="qb" @click="m = null">{{ t('إلغاء') }}</button></template>
      </ui-modal>

      <ui-modal v-if="cm" :title="t('بنود المصروفات')" width="460px" @close="cm = false">
        <div class="gap"><input class="qi" style="flex:1" v-model="catName" :placeholder="t('بند جديد')" @keyup.enter="saveCat"><button class="qb p" @click="saveCat"><i class="fas fa-plus"></i> {{ t('إضافة') }}</button></div>
        <div class="tbw" style="margin-top:10px"><table class="qt"><tbody><tr v-for="c in cats" :key="c.id"><td class="b">{{ c.name }}</td><td class="muted sm">{{ c.n }} {{ t('حركة') }}</td><td class="now"><button class="qb xs d" @click="delCat(c)"><i class="fas fa-trash"></i></button></td></tr></tbody></table></div>
      </ui-modal>

      <ui-modal v-if="img" :title="t('صورة الإيصال')" width="460px" @close="img = null"><img :src="img" alt="" style="display:block;max-width:100%;margin:0 auto;border-radius:8px"></ui-modal>
    </div>`
  };
})();

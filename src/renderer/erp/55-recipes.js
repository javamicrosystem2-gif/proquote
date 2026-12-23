// الوصفات والمنيو: تكلفة كل صنف من وصفته بمتوسط سعر شراء مكوناته ونسبة تكلفة
// الطعام، ومحرر الوصفة لكل صنف وحجم وإضافة (مكوّنات القسم نفسه بوحدة الاستخدام)،
// وأحجام الصنف وإضافاته ووجباته المجمعة. الصنف ذو الوصفة تُخصم مكوناته مع البيع.
(function () {
  const E = window.PQERP;
  E.screens = E.screens || {};
  E.screens.recipes = {
    data: () => ({ rows: [], q: '', kind: '', pick: null, rec: null, sz: null, ad: null, cb: null }),
    computed: {
      // أدوات المنيو (أحجام وإضافات ووجبات) لأقسام ذات علمها؛ والوصفات لأقسام ذات علمها
      hasMods() { return !!(E.profNow() && E.profNow().flags && E.profNow().flags.modifiers); },
      ro() { return E.S.session.readOnly || !E.can().recipes; },
      canWrite() { return !E.S.session.readOnly && !!E.can().catalog; },
      list() { const q = this.q.trim(); return this.rows.filter(r => (!this.kind || r.kind === this.kind) && (!q || (r.name || '').includes(q) || (r.sku || '').includes(q))); },
      nRec() { return this.rows.filter(r => r.has_recipe).length; },
      noRec() { return this.rows.filter(r => r.kind === 'made' && !r.has_recipe && !(r.n_groups > 0)).length; },
      recPrice() { const R = this.rec; if (!R) return 0; const sz = R.size_id && (R.menu.sizes || []).find(s => s.id === R.size_id); const ad = R.addon_id && (R.menu.addons || []).find(a => a.id === R.addon_id); return ad ? Number(ad.price) || 0 : Number(sz ? sz.price : R.r.price) || 0; }
    },
    mounted() { this.load(); },
    methods: {
      async load() { const r = await E.run(() => E.call('recipes.list', { business_type: E.S.profId })); if (r) this.rows = r.rows; },
      fc(r) { return r.food_cost == null ? '—' : E.num(r.food_cost) + '%'; },
      fcCls(r) { return r.food_cost == null ? '' : r.food_cost > 45 ? 'red' : (r.food_cost > 30 ? 'yel' : 'acc'); },
      async setKind(r, e) {
        const x = await E.run(() => E.call('recipes.kindSave', { product_id: r.id, kind: e.target.value }));
        if (x) { r.kind = x.kind; r.kindLabel = x.kindLabel; r.track_stock = x.track_stock; E.toast('نوع الصنف: ' + x.kindLabel); }
        else e.target.value = r.kind;
      },
      // أي وصفة تُعدَّل: أساسية أو لحجم أو لإضافة
      async openPick(r) {
        const m = await E.run(() => E.call('recipes.menu', { product_id: r.id }));
        if (!m) return;
        if (!(m.sizes || []).length && !(m.addons || []).length) return this.openRec(r);
        this.pick = { r, menu: m };
      },
      async openRec(r, sizeId, addonId) {
        this.pick = null;
        const R = { r, size_id: sizeId || '', addon_id: addonId || '', lines: [], q: '', hits: [], cost: 0, note: '' };
        const g = await E.run(() => E.call('recipes.get', { product_id: r.id, size_id: R.size_id || undefined, addon_id: R.addon_id || undefined }));
        if (!g) return;
        R.menu = g.menu; R.note = (g.recipe && g.recipe.note) || ''; R.exists = !!g.recipe;
        R.lines = [];
        for (const l of (g.lines || [])) {
          const line = { ingredient_id: l.ingredient_id, name: l.name, qty: l.qty, unit: l.unit || l.base_unit, base_unit: l.base_unit, cost: l.cost, units: [] };
          const p = await E.run(() => E.call('catalog.get', { id: l.ingredient_id }));
          if (p) { line.units = p.units || []; line.base_unit = p.unit; line.cost = p.cost; }
          R.lines.push(line);
        }
        this.rec = R;
        this.recCost();
      },
      factor(l) { if (!l.unit || l.unit === l.base_unit) return 1; const u = (l.units || []).find(x => x.name === l.unit); return u ? (Number(u.factor) || 1) : 0; },
      recCost() { const R = this.rec; R.cost = R.lines.reduce((s, l) => s + (Number(l.qty) || 0) * this.factor(l) * (Number(l.cost) || 0), 0); },
      async recSearch() { const q = this.rec.q.trim(); if (!q) return; const l = await E.run(() => E.call('catalog.list', { q, limit: 8, business_type: E.S.profId })); if (l) this.rec.hits = l.rows || []; },
      recAdd(p) {
        const R = this.rec;
        if (p.id === R.r.id) return E.toast('الصنف لا يكون مكوناً في وصفته هو', 'er');
        if (R.lines.some(l => l.ingredient_id === p.id)) return E.toast('المكوّن مضاف بالفعل — زد كميته', 'er');
        R.lines.push({ ingredient_id: p.id, name: p.name, qty: 1, unit: p.unit, base_unit: p.unit, cost: p.cost, units: p.units || [] });
        R.q = ''; R.hits = []; this.recCost();
      },
      recRm(i) { this.rec.lines.splice(i, 1); this.recCost(); },
      async recSave() {
        const R = this.rec;
        const lines = R.lines.map(l => ({ ingredient_id: l.ingredient_id, qty: Number(l.qty), unit: l.unit }));
        const r = await E.run(() => E.call('recipes.save', { product_id: R.r.id, size_id: R.size_id || undefined, addon_id: R.addon_id || undefined, note: R.note, lines }));
        if (r) { E.toast('حُفظت الوصفة — التكلفة ' + E.money(r.cost) + (r.missing ? ' (' + r.missing + ' ' + E.t('سطر بوحدة غير معرفة') + ')' : '')); this.rec = null; this.load(); }
      },
      async recDel() {
        const R = this.rec;
        if (!(await E.confirm('حذف هذه الوصفة؟ يعود الصنف يُخصم من مخزونه هو عند البيع.', 'حذف وصفة', 'حذف'))) return;
        const r = await E.run(() => E.call('recipes.remove', { product_id: R.r.id, size_id: R.size_id || undefined, addon_id: R.addon_id || undefined }));
        if (r) { E.toast('حُذفت الوصفة'); this.rec = null; this.load(); }
      },
      // ---------- الأحجام ----------
      async openSz(r) {
        const m = await E.run(() => E.call('recipes.menu', { product_id: r.id }));
        if (m) this.sz = { r, sizes: (m.sizes || []).map(s => ({ id: s.id, name: s.name, price: s.price })) };
      },
      async saveSz() {
        const S = this.sz;
        const sizes = S.sizes.filter(s => s.name.trim()).map(s => ({ id: s.id || undefined, name: s.name, price: Number(s.price) || 0 }));
        const r = await E.run(() => E.call('recipes.sizesSave', { product_id: S.r.id, sizes }));
        if (r) { E.toast('حُفظت الأحجام'); this.sz = null; this.load(); }
      },
      // ---------- الإضافات: خاصة بالصنف وعامة للجميع ----------
      async openAd(r) {
        const m = await E.run(() => E.call('recipes.menu', { product_id: r ? r.id : '' }));
        if (!m) return;
        const all = m.addons || [];
        this.ad = { r, own: all.filter(a => !a.generic).map(a => ({ id: a.id, name: a.name, price: a.price })), gen: all.filter(a => a.generic).map(a => ({ id: a.id, name: a.name, price: a.price })) };
      },
      async saveAd() {
        const A = this.ad;
        const clean = (list) => list.filter(a => a.name.trim()).map(a => ({ id: a.id || undefined, name: a.name, price: Number(a.price) || 0 }));
        const one = A.r ? await E.run(() => E.call('recipes.addonsSave', { product_id: A.r.id, addons: clean(A.own) })) : { ok: true };
        if (A.r && !one) return;
        const two = await E.run(() => E.call('recipes.addonsSave', { addons: clean(A.gen) }));
        if (two) { E.toast('حُفظت الإضافات'); this.ad = null; this.load(); }
      },
      // ---------- الوجبة المجمعة ----------
      async openCb(r) {
        const m = await E.run(() => E.call('recipes.menu', { product_id: r.id }));
        if (!m) return;
        this.cb = { r, groups: (m.combo || []).map(g => ({ id: g.id, name: g.name, min: g.pick_min, max: g.pick_max, q: '', hits: [], items: (g.items || []).map(it => ({ product_id: it.product_id, name: it.name, size_id: it.size_id || '', qty: it.qty, sizes: [] })) })) };
      },
      cbAdd(g, p) {
        if (g.items.some(it => it.product_id === p.id)) return E.toast('الصنف مضاف للمجموعة', 'er');
        g.items.push({ product_id: p.id, name: p.name, size_id: '', qty: 1, sizes: ((p.menu && p.menu.sizes) || []).map(s => ({ id: s.id, name: s.name })) });
        g.q = ''; g.hits = [];
      },
      async cbSearch(g) { const q = g.q.trim(); if (!q) return; const l = await E.run(() => E.call('catalog.list', { q, limit: 8, business_type: E.S.profId, with_menu: true })); if (l) g.hits = l.rows || []; },
      async saveCb() {
        const C = this.cb;
        const groups = C.groups.filter(g => g.name.trim() && g.items.length).map(g => ({ id: g.id || undefined, name: g.name, pick_min: Number(g.min) || 1, pick_max: Math.max(Number(g.min) || 1, Number(g.max) || 1), items: g.items.map(it => ({ product_id: it.product_id, size_id: it.size_id || null, qty: Number(it.qty) || 1 })) }));
        const r = await E.run(() => E.call('recipes.comboSave', { product_id: C.r.id, groups }));
        if (r) { E.toast(groups.length ? 'حُفظت الوجبة' : 'حُذفت الوجبة'); this.cb = null; this.load(); }
      }
    },
    template: `<div>
      <div class="pqe-bar">
        <input class="qi grow" v-model="q" :placeholder="t('ابحث باسم الصنف أو الكود')">
        <select class="qi" v-model="kind"><option value="">{{ t('كل الأنواع') }}</option><option value="sold">{{ t('يُباع كما هو') }}</option><option value="made">{{ t('يُحضَّر من وصفة') }}</option><option value="ingredient">{{ t('مكوّن خام') }}</option></select>
        <span class="pqe-chip">{{ rows.length }} {{ t('صنفاً') }}</span>
        <span class="pqe-chip">{{ nRec }} {{ t('لها وصفة') }}</span>
        <span class="pqe-chip warn" v-if="noRec">{{ noRec }} {{ t('محضَّر بلا وصفة') }}</span>
      </div>
      <div class="note" style="margin-bottom:8px">{{ t('الصنف «يُحضَّر من وصفة» تُخصم مكوناته مع البيع لا هو من مخزونه. التكلفة من متوسط أسعار شراء المكونات، ونسبة تكلفة الطعام = التكلفة ÷ سعر البيع بلا الضريبة.') }}</div>
      <div class="tbw" style="max-height:calc(100vh - 230px)"><table class="qt"><thead><tr><th>{{ t('الصنف') }}</th><th style="width:150px">{{ t('النوع') }}</th><th class="n" style="width:92px">{{ t('التكلفة') }}</th><th class="n" style="width:92px">{{ t('السعر') }}</th><th class="n" style="width:104px">{{ t('نسبة التكلفة') }}</th><th style="width:270px"></th></tr></thead>
        <tbody><tr v-for="r in list" :key="r.id">
          <td><div class="b">{{ r.name }}</div><div class="muted sm now">{{ r.sku }}<template v-if="r.sizes.length"> · {{ r.sizes.join(' · ') }}</template><template v-if="r.n_groups"> · {{ t('وجبة') }}</template></div></td>
          <td><select class="qi" :value="r.kind" :disabled="!canWrite" @change="setKind(r, $event)" style="width:100%;padding:4px 8px"><option value="sold">{{ t('يُباع كما هو') }}</option><option value="made">{{ t('يُحضَّر من وصفة') }}</option><option value="ingredient">{{ t('مكوّن خام') }}</option></select>
            <div class="muted sm" style="margin-top:2px">{{ r.track_stock ? t('يتتبع المخزون') : t('لا يُخصم من مخزونه') }}</div></td>
          <td class="n">{{ r.cost_now > 0 ? E.money(r.cost_now) : '—' }}<div class="muted sm" v-if="r.has_recipe && r.cost_missing">{{ r.cost_missing }} !</div></td>
          <td class="n">{{ E.money(r.price) }}</td>
          <td class="n b" :class="fcCls(r)">{{ fc(r) }}</td>
          <td class="now"><span class="gap">
            <button class="qb xs" :class="{ p: !r.has_recipe }" @click="openPick(r)" :disabled="ro"><i class="fas fa-blender"></i> {{ t('الوصفة') }}</button>
            <button class="qb xs" v-if="hasMods" @click="openSz(r)" :disabled="!canWrite"><i class="fas fa-ruler"></i> {{ t('أحجام') }}</button>
            <button class="qb xs" v-if="hasMods" @click="openAd(r)" :disabled="!canWrite"><i class="fas fa-plus"></i> {{ t('إضافات') }}</button>
            <button class="qb xs" v-if="hasMods" @click="openCb(r)" :disabled="!canWrite"><i class="fas fa-utensils"></i> {{ t('وجبة') }}</button></span></td></tr>
          <tr v-if="!list.length"><td colspan="6" class="muted">{{ t('لا أصناف — أضفها من شاشة الأصناف') }}</td></tr></tbody></table></div>
      <div class="gap" style="margin-top:10px" v-if="hasMods && !ro"><button class="qb sm" @click="openAd(null)"><i class="fas fa-plus"></i> {{ t('إضافات عامة لكل الأصناف') }}</button></div>

      <ui-modal v-if="pick" :title="pick.r.name + ' — ' + t('أي وصفة؟')" width="480px" @close="pick = null">
        <div class="fm">
          <button class="qb" style="justify-content:flex-start" @click="openRec(pick.r)"><i class="fas fa-blender"></i> {{ t('الوصفة الأساسية للصنف') }}</button>
          <template v-for="s in pick.menu.sizes || []" :key="'s' + s.id"><button class="qb" style="justify-content:flex-start" @click="openRec(pick.r, s.id)"><i class="fas fa-ruler"></i> {{ t('حجم') }} «{{ s.name }}»</button></template>
          <template v-for="a in pick.menu.addons || []" :key="'a' + a.id"><button class="qb" style="justify-content:flex-start" @click="openRec(pick.r, '', a.id)"><i class="fas fa-plus"></i> {{ t('إضافة') }} «{{ a.name }}»</button></template>        </div>
        <template #f><button class="qb" @click="pick = null">{{ t('إلغاء') }}</button></template>
      </ui-modal>

      <ui-modal v-if="rec" :title="t('وصفة') + ' — ' + rec.r.name + (rec.size_id ? ' · ' + ((rec.menu.sizes || []).find(s => s.id === rec.size_id) || {}).name : '') + (rec.addon_id ? ' · ' + ((rec.menu.addons || []).find(a => a.id === rec.addon_id) || {}).name : '')" width="760px" @close="rec = null">
        <div class="pqe-kpis" style="grid-template-columns:1fr 1fr 1fr;margin-bottom:10px">
          <div class="pqe-kpi"><span>{{ t('تكلفة الوصفة') }}</span><b>{{ E.money(rec.cost) }}</b></div>
          <div class="pqe-kpi"><span>{{ t('سعر البيع') }}</span><b>{{ E.money(recPrice) }}</b></div>
          <div class="pqe-kpi" :class="recPrice ? (rec.cost / recPrice * 100 > 45 ? 'dn' : 'up') : ''"><span>{{ t('نسبة تكلفة الطعام') }}</span><b>{{ recPrice ? E.num(rec.cost / recPrice * 100) + '%' : '—' }}</b></div>
        </div>
        <div class="pos-search"><input class="qi" v-model="rec.q" :placeholder="t('ابحث عن مكوّن ثم Enter — مكوّنات القسم نفسه')" @keyup.enter="recSearch"><button class="qb" @click="recSearch"><i class="fas fa-plus"></i> {{ t('إضافة') }}</button></div>
        <div class="gap" style="margin-top:6px" v-if="rec.hits.length"><button class="qb sm" v-for="p in rec.hits" :key="p.id" @click="recAdd(p)">{{ p.name }} <span class="muted">{{ E.money(p.cost) }} / {{ p.unit }}</span></button></div>
        <div class="tbw" style="margin-top:8px;max-height:320px"><table class="qt"><thead><tr><th>{{ t('المكوّن') }}</th><th style="width:110px">{{ t('الكمية') }}</th><th style="width:130px">{{ t('الوحدة') }}</th><th class="n" style="width:90px">{{ t('سعر الشراء') }}</th><th class="n" style="width:100px">{{ t('التكلفة') }}</th><th style="width:34px"></th></tr></thead>
          <tbody><tr v-for="(l, i) in rec.lines" :key="l.ingredient_id">
            <td>{{ l.name }}</td>
            <td><input class="qi" type="number" min="0" step="any" v-model.number="l.qty" @input="recCost" style="width:100%;padding:4px 8px"></td>
            <td><select class="qi" v-model="l.unit" @change="recCost" style="width:100%;padding:4px 8px"><option :value="l.base_unit">{{ l.base_unit }}</option><option v-for="u in l.units" :key="u.name" :value="u.name">{{ u.name }} ({{ u.factor }} {{ l.base_unit }})</option></select></td>
            <td class="n muted">{{ E.money(l.cost) }}</td>
            <td class="n b">{{ E.money((Number(l.qty) || 0) * factor(l) * (Number(l.cost) || 0)) }}</td>
            <td><button class="qb xs d" @click="recRm(i)"><i class="fas fa-trash"></i></button></td></tr>
            <tr v-if="!rec.lines.length"><td colspan="6" class="muted">{{ t('أضف مكونات الوصفة أولاً') }}</td></tr></tbody></table></div>
        <label class="qk" style="margin-top:8px">{{ t('ملاحظة') }}</label><input class="qi" v-model="rec.note" style="width:100%">
        <div class="note" style="margin-top:6px">{{ t('الوحدات (جرام · كجم · كيس) تُعرَّف للصنف المكون من شاشة الأصناف — تستخدمها الوصفة بوحدة الاستخدام والشراء بوحدة الشراء.') }}</div>
        <template #f>
          <button class="qb p" @click="recSave" :disabled="!rec.lines.length"><i class="fas fa-check"></i> {{ t('حفظ الوصفة') }}</button>
          <button class="qb d" v-if="rec.exists" @click="recDel"><i class="fas fa-trash"></i> {{ t('حذف') }}</button>
          <button class="qb" @click="rec = null">{{ t('إلغاء') }}</button></template>
      </ui-modal>

      <ui-modal v-if="sz" :title="t('أحجام') + ' — ' + sz.r.name" width="520px" @close="sz = null">
        <div class="note" style="margin-bottom:8px">{{ t('لكل حجم سعره ووصفته (من «الوصفة»). حذف حجم يحذف وصفته.') }}</div>
        <div class="tbw"><table class="qt"><thead><tr><th>{{ t('الحجم') }}</th><th style="width:120px">{{ t('السعر') }}</th><th style="width:34px"></th></tr></thead>
          <tbody><tr v-for="(s, i) in sz.sizes" :key="i"><td><input class="qi" v-model="s.name" style="width:100%;padding:4px 8px"></td><td><input class="qi" type="number" min="0" step="any" v-model.number="s.price" style="width:100%;padding:4px 8px"></td><td><button class="qb xs d" @click="sz.sizes.splice(i, 1)"><i class="fas fa-trash"></i></button></td></tr></tbody></table></div>
        <button class="qb sm" style="margin-top:8px" @click="sz.sizes.push({ id: '', name: '', price: '' })"><i class="fas fa-plus"></i> {{ t('حجم') }}</button>
        <template #f><button class="qb p" @click="saveSz"><i class="fas fa-check"></i> {{ t('حفظ') }}</button><button class="qb" @click="sz = null">{{ t('إلغاء') }}</button></template>
      </ui-modal>

      <ui-modal v-if="ad" :title="t('إضافات') + ' — ' + (ad.r ? ad.r.name : t('عامة لكل الأصناف'))" width="620px" @close="ad = null">
        <div class="note" style="margin-bottom:8px">{{ t('الإضافة سعر إضافي، ويمكن أن يكون لها وصفة تُخصم مكوناتها مع البيع (من «الوصفة»).') }}</div>
        <template v-if="ad.r">
          <div class="sm b t2" style="margin-bottom:4px">{{ t('إضافات هذا الصنف') }}</div>
          <div class="tbw"><table class="qt"><thead><tr><th>{{ t('الإضافة') }}</th><th style="width:120px">{{ t('السعر') }}</th><th style="width:34px"></th></tr></thead>
            <tbody><tr v-for="(a, i) in ad.own" :key="i"><td><input class="qi" v-model="a.name" style="width:100%;padding:4px 8px"></td><td><input class="qi" type="number" min="0" step="any" v-model.number="a.price" style="width:100%;padding:4px 8px"></td><td><button class="qb xs d" @click="ad.own.splice(i, 1)"><i class="fas fa-trash"></i></button></td></tr></tbody></table></div>
          <button class="qb sm" style="margin:6px 0 10px" @click="ad.own.push({ id: '', name: '', price: '' })"><i class="fas fa-plus"></i> {{ t('إضافة') }}</button>
        </template>
        <div class="sm b t2" style="margin-bottom:4px">{{ t('إضافات عامة تظهر لكل الأصناف') }}</div>
        <div class="tbw"><table class="qt"><thead><tr><th>{{ t('الإضافة') }}</th><th style="width:120px">{{ t('السعر') }}</th><th style="width:34px"></th></tr></thead>
          <tbody><tr v-for="(a, i) in ad.gen" :key="i"><td><input class="qi" v-model="a.name" style="width:100%;padding:4px 8px"></td><td><input class="qi" type="number" min="0" step="any" v-model.number="a.price" style="width:100%;padding:4px 8px"></td><td><button class="qb xs d" @click="ad.gen.splice(i, 1)"><i class="fas fa-trash"></i></button></td></tr></tbody></table></div>
        <button class="qb sm" style="margin-top:8px" @click="ad.gen.push({ id: '', name: '', price: '' })"><i class="fas fa-plus"></i> {{ t('إضافة') }}</button>
        <template #f><button class="qb p" @click="saveAd"><i class="fas fa-check"></i> {{ t('حفظ') }}</button><button class="qb" @click="ad = null">{{ t('إلغاء') }}</button></template>
      </ui-modal>

      <ui-modal v-if="cb" :title="t('وجبة مجمعة') + ' — ' + cb.r.name" width="760px" @close="cb = null">
        <div class="note" style="margin-bottom:8px">{{ t('الوجبة سعرها ثابت (سعر الصنف) وله مجموعات يختار العميل منها (مثال: ساندويتش + طبق جانبي + مشروب). مكوناتها تُخصم من مخزونها أو وصفاتها مع البيع.') }}</div>
        <div v-for="(g, gi) in cb.groups" :key="gi" class="pqe-card" style="margin-bottom:10px;padding:10px">
          <div class="pqe-bar" style="margin-bottom:6px">
            <input class="qi" v-model="g.name" :placeholder="t('اسم المجموعة — مثال: اختر المشروب')" style="flex:1;min-width:180px">
            <label class="qck" style="display:flex;align-items:center;gap:4px">{{ t('اختر من') }} <input class="qi" type="number" min="1" step="1" v-model.number="g.min" style="width:58px;padding:4px 6px"></label>
            <label class="qck" style="display:flex;align-items:center;gap:4px">{{ t('إلى') }} <input class="qi" type="number" min="1" step="1" v-model.number="g.max" style="width:58px;padding:4px 6px"></label>
            <button class="qb xs d" @click="cb.groups.splice(gi, 1)"><i class="fas fa-trash"></i></button>
          </div>
          <div class="gap" style="margin-bottom:6px">
            <span class="pqe-chip" v-for="(it, ii) in g.items" :key="ii">{{ it.qty > 1 ? it.qty + '× ' : '' }}{{ it.name }}<template v-if="it.size_id"> · {{ (it.sizes.find(s => s.id === it.size_id) || {}).name }}</template>
              <select v-if="it.sizes.length" class="qi" v-model="it.size_id" style="padding:0 4px;font-size:11px;max-width:90px;background:transparent;border:none;color:inherit"><option value="">—</option><option v-for="s in it.sizes" :key="s.id" :value="s.id">{{ s.name }}</option></select>
              <input v-if="false" class="qi" type="number" min="0.01" step="any" v-model.number="it.qty" style="width:44px;padding:0 4px;font-size:11px">
              <i class="fas fa-xmark" style="cursor:pointer;opacity:.7" @click="g.items.splice(ii, 1)"></i></span>
          </div>
          <div class="pos-search"><input class="qi" v-model="g.q" :placeholder="t('ابحث عن صنف يُضاف للمجموعة ثم Enter')" @keyup.enter="cbSearch(g)"><button class="qb" @click="cbSearch(g)"><i class="fas fa-plus"></i></button></div>
          <div class="gap" style="margin-top:6px" v-if="g.hits.length"><button class="qb sm" v-for="p in g.hits" :key="p.id" @click="cbAdd(g, p)">{{ p.name }}</button></div>
        </div>
        <button class="qb sm" @click="cb.groups.push({ id: '', name: '', min: 1, max: 1, q: '', hits: [], items: [] })"><i class="fas fa-plus"></i> {{ t('مجموعة') }}</button>
        <template #f><button class="qb p" @click="saveCb"><i class="fas fa-check"></i> {{ t('حفظ') }}</button><button class="qb" @click="cb = null">{{ t('إلغاء') }}</button></template>
      </ui-modal>
    </div>`
  };
})();

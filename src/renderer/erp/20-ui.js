// ============================================================
// مكونات واجهة ERP المشتركة: نافذة، ترقيم صفحات، رسوم بيانية بلا مكتبات
// (أعمدة ودائرة)، حقول ديناميكية من سجل المهن، ومحرر أسطر للمستندات.
// ============================================================
(function () {
  const E = window.PQERP;
  const PAL = ['#00d4aa', '#4da6ff', '#ffb347', '#ff4d6a', '#b388ff', '#f06292', '#80cbc4', '#e57373'];
  E.PAL = PAL;
  E.ui = {
    // نافذة حوار: زر Esc يغلق العليا منها فقط
    'ui-modal': {
      props: { title: String, width: { type: String, default: '620px' } },
      emits: ['close'],
      template: `<div class="ov" @mousedown.self="$emit('close')"><div class="md" :style="{ maxWidth: width }">
        <div class="md-h"><b>{{ title }}</b><button class="md-x" @click="$emit('close')"><i class="fas fa-xmark"></i></button></div>
        <div class="md-b"><slot></slot></div>
        <div class="md-f" v-if="$slots.f"><slot name="f"></slot></div></div></div>`,
      mounted() {
        this._lvl = ++E.bus.modals;
        this._k = (e) => { if (e.key === 'Escape' && E.bus.modals === this._lvl) { e.preventDefault(); e.stopImmediatePropagation(); this.$emit('close'); } };
        document.addEventListener('keydown', this._k, true);
      },
      beforeUnmount() { E.bus.modals--; document.removeEventListener('keydown', this._k, true); }
    },

    'ui-pager': {
      props: { page: Number, total: Number, limit: Number },
      emits: ['go'],
      computed: {
        pages() { return Math.max(1, Math.ceil(this.total / this.limit)); },
        from() { return this.total ? (this.page - 1) * this.limit + 1 : 0; },
        to() { return Math.min(this.total, this.page * this.limit); },
        nums() { const p = []; for (let i = 1; i <= this.pages; i++) if (i <= 2 || Math.abs(i - this.page) <= 1 || i >= this.pages - 1) p.push(i); return p.filter((v, i, a) => a.indexOf(v) === i); }
      },
      template: `<div class="pager" v-if="total > limit"><span>{{ from }}–{{ to }} {{ t('من') }} {{ total }}</span><span class="gap">
        <button class="qb xs" :disabled="page <= 1" @click="$emit('go', page - 1)">‹</button>
        <button v-for="n in nums" :key="n" class="qb xs" :class="{ on: n === page }" @click="$emit('go', n)">{{ n }}</button>
        <button class="qb xs" :disabled="page >= pages" @click="$emit('go', page + 1)">›</button></span></div>`
    },

    'ui-empty': { props: { msg: String, icon: String }, template: `<div class="empty"><i class="fas" :class="icon || 'fa-inbox'"></i>{{ msg || 'لا توجد بيانات' }}</div>` },

    'ui-thumb': { props: { src: String }, template: `<span class="thumb"><img v-if="src" :src="src" alt="" style="width:100%;height:100%;object-fit:cover;border-radius:6px"><i v-else class="fas fa-box"></i></span>` },

    // أعمدة بسيطة: القيمة فوق العمود والتسمية تحته — بلا مكتبة رسوم
    'ui-bars': {
      props: { items: { type: Array, default: () => [] }, color: { type: String, default: 'var(--acc)' }, money: { type: Boolean, default: true }, top: { type: Number, default: 31 } },
      computed: { rows() { return this.items.slice(-this.top); }, max() { return Math.max(1, ...this.rows.map(i => Math.abs(i.v || 0))); } },
      methods: { h(v) { return (Math.max(2, Math.round(Math.abs(v || 0) / this.max * 108))) + 'px'; }, fmt(v) { return this.money ? E.money(v) : E.num(v); } },
      template: `<div class="bars"><div v-for="(i, k) in rows" :key="k"><b class="sm">{{ fmt(i.v) }}</b><div class="col" :class="{ neg: i.v < 0 }" :style="{ height: h(i.v), background: i.v < 0 ? 'var(--red)' : color }"></div><span :title="i.label">{{ i.label }}</span></div></div>`
    },

    // دائرة نسب (طرق دفع، فروع، بنود) بمسارات SVG
    'ui-donut': {
      props: { items: { type: Array, default: () => [] }, center: String },
      computed: {
        total() { return this.items.reduce((s, i) => s + Math.abs(i.v || 0), 0) || 1; },
        arcs() {
          let off = 0;
          return this.items.filter(i => Math.abs(i.v || 0) > 0.0001).map((i, idx) => {
            const len = Math.abs(i.v) / this.total * 264;
            const a = { len, off: -off, color: i.color || PAL[idx % PAL.length], label: i.label, v: i.v, pct: Math.round(Math.abs(i.v) / this.total * 100) };
            off += len; return a;
          });
        }
      },
      template: `<div class="gap" style="align-items:center;flex-wrap:nowrap"><svg viewBox="0 0 100 100" width="122" height="122" style="flex:none">
        <circle cx="50" cy="50" r="42" fill="none" stroke="var(--bg3)" stroke-width="13"></circle>
        <circle v-for="(a, i) in arcs" :key="i" cx="50" cy="50" r="42" fill="none" :stroke="a.color" stroke-width="13" :stroke-dasharray="a.len + ' ' + (264 - a.len)" :stroke-dashoffset="a.off" transform="rotate(-90 50 50)"></circle>
        <text x="50" y="54" text-anchor="middle" font-size="10" fill="currentColor">{{ center }}</text></svg>
        <div class="legend" style="margin:0;flex:1;min-width:0"><div v-for="(a, i) in arcs" :key="i"><i :style="{ background: a.color }"></i>{{ a.label }} <b class="t2">{{ a.pct }}%</b></div></div></div>`
    },

    // قائمة أفقية بنسبة من الأعلى (أصناف، كاشير، بنود)
    'ui-hlist': {
      props: { items: { type: Array, default: () => [] }, money: { type: Boolean, default: true }, key: { type: String, default: 'v' } },
      computed: { max() { return Math.max(1, ...this.items.map(i => Math.abs(i[this.key] || 0))); } },
      methods: { w(i) { return Math.max(3, Math.round(Math.abs(i[this.key] || 0) / this.max * 100)) + '%'; }, fmt(v) { return this.money ? E.money(v) : E.num(v); } },
      template: `<div class="hlist"><div class="hl" v-for="(i, k) in items" :key="k"><span class="now" style="overflow:hidden;text-overflow:ellipsis" :title="i.label">{{ i.label }}</span><span class="tr"><i :style="{ width: w(i) }"></i></span><b class="n sm">{{ fmt(i[this.key]) }}</b></div><div v-if="!items.length" class="muted sm">{{ t('لا بيانات في هذه الفترة') }}</div></div>`
    },

    // الحقول الديناميكية: تُرسم بحسب تعريفها في مهنة الصنف أو العميل (نوع وإلزام وخيارات)
    'ui-dyn': {
      props: { defs: { type: Array, default: () => [] }, modelValue: { type: Object, default: () => ({}) }, ro: Boolean },
      emits: ['update:modelValue'],
      methods: { set(k, v) { const o = Object.assign({}, this.modelValue); o[k] = v; this.$emit('update:modelValue', o); } },
      template: `<div v-if="defs.length" class="fm"><div class="row"><div v-for="d in defs" :key="d.key" :class="d.type === 'textarea' ? 'c12' : 'c4'">
        <label v-if="d.type === 'checkbox'" class="qck" style="margin-top:20px"><input type="checkbox" :checked="!!modelValue[d.key]" :disabled="ro" @change="set(d.key, $event.target.checked)">{{ d.label }}</label>
        <template v-else>
          <label class="qk">{{ d.label }}<b v-if="d.req"> *</b></label>
          <textarea v-if="d.type === 'textarea'" class="qi" :value="modelValue[d.key]" :disabled="ro" @input="set(d.key, $event.target.value)"></textarea>
          <select v-else-if="d.type === 'select'" class="qi" :value="modelValue[d.key]" :disabled="ro" @change="set(d.key, $event.target.value)"><option value="">{{ t('— اختر —') }}</option><option v-for="o in d.options" :key="o" :value="o">{{ o }}</option></select>
          <input v-else class="qi" :type="d.type === 'number' ? 'number' : (d.type === 'date' ? 'date' : 'text')" :value="modelValue[d.key]" :disabled="ro" @input="set(d.key, $event.target.value)">
        </template></div></div></div>
        <div v-else class="muted sm">{{ t('لا حقول إضافية لهذه المهنة') }}</div>`
    },

    // محرر أسطر مستند (شراء أو تحويل أو جرد): بحث بصنف أو باركود، كمية وتكلفة وتشغيلة —
    // وبوحدات الشراء حين يُطلب (كيس = 25 كجم): الكمية والتكلفة بالوحدة المختارة وتتحولان معها
    'ui-lines': {
      props: { modelValue: { type: Array, default: () => [] }, branchId: String, cost: Boolean, batch: Boolean, units: Boolean, ro: Boolean },
      emits: ['update:modelValue'],
      data: () => ({ q: '', hits: [] }),
      computed: {
        total() { return this.modelValue.reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.cost) || 0), 0); },
        sum() { return this.modelValue.reduce((s, l) => s + (Number(l.qty) || 0), 0); }
      },
      methods: {
        async search() {
          const q = this.q.trim();
          if (!q) { this.hits = []; return; }
          const hit = await E.run(() => E.call('catalog.lookup', { code: q, branch_id: this.branchId, business_type: E.S.profId }));
          if (hit && hit.found) { this.add(hit); return; }
          if (hit && hit.otherSection) { this.hits = []; return E.toast('هذا الصنف في قسم «' + hit.otherSection + '»', 'er'); }
          const l = await E.run(() => E.call('catalog.list', { q, limit: 8, branch_id: this.branchId, business_type: E.S.profId }));
          this.hits = (l && l.rows) || [];
        },
        add(p) {
          const arr = this.modelValue.slice();
          const ex = arr.find(l => l.product_id === p.id && l.unit === p.unit);
          if (ex) ex.qty = (Number(ex.qty) || 0) + 1;
          else arr.push({ product_id: p.id, name: p.name, unit: p.unit, base: p.unit, units: p.units || [], factor: 1, qty: 1, cost: this.cost ? E.num(p.cost) : 0, stock: E.num(p.qty), batch_no: '', expiry: '', use_batches: !!p.use_batches, track: p.track_stock !== 0 && p.track_stock !== false });
          this.$emit('update:modelValue', arr);
          this.q = ''; this.hits = [];
        },
        remove(i) { const arr = this.modelValue.slice(); arr.splice(i, 1); this.$emit('update:modelValue', arr); },
        // تغيير وحدة السطر (كجم ⟷ كيس): الكمية والتكلفة تتحولان فلا يتغير الإجمالي
        setUnit(l) {
          const u = l.units.find(x => x.name === l.unit);
          const f = u ? (Number(u.factor) || 1) : 1, old = Number(l.factor) || 1;
          if (old !== f) { l.qty = E.num((Number(l.qty) || 0) * old / f); l.cost = E.num((Number(l.cost) || 0) * f / old); }
          l.factor = f;
        }
      },
      template: `<div>
        <div class="pos-search"><input class="qi" v-model="q" :placeholder="t('ابحث بصنف أو باركود ثم Enter')" @keyup.enter="search" :disabled="ro"><button class="qb" @click="search" :disabled="ro || !q"><i class="fas fa-plus"></i> {{ t('إضافة') }}</button></div>
        <div class="gap" style="margin-top:6px" v-if="hits.length"><button class="qb sm" v-for="h in hits" :key="h.id" @click="add(h)">{{ h.name }} <span class="muted">{{ E.money(h.price) }}</span></button></div>
        <div class="tbw" style="margin-top:8px"><table class="qt"><thead><tr><th>{{ t('الصنف') }}</th><th style="width:90px">{{ t('الكمية') }}</th><th v-if="units" style="width:120px">{{ t('الوحدة') }}</th><th v-if="cost" style="width:100px">{{ t('التكلفة') }}</th><th v-if="batch" style="width:130px">{{ t('تشغيلة') }}</th><th v-if="batch" style="width:140px">{{ t('الصلاحية') }}</th><th style="width:90px" class="n">{{ t('الإجمالي') }}</th><th style="width:34px"></th></tr></thead>
        <tbody><tr v-for="(l, i) in modelValue" :key="i"><td><div class="b">{{ l.name }}</div><div class="muted sm">{{ l.unit }}<template v-if="l.track"> · {{ t('الرصيد') }} {{ E.num(l.stock) }} {{ l.base }}</template></div></td>
          <td><input class="qi" type="number" min="0" step="any" v-model.number="l.qty" :disabled="ro" style="width:100%"></td>
          <td v-if="units"><select v-if="l.units.length" class="qi" v-model="l.unit" @change="setUnit(l)" :disabled="ro" style="width:100%;padding:3px 6px"><option :value="l.base">{{ l.base }}</option><option v-for="u in l.units" :key="u.name" :value="u.name">{{ u.name }} ({{ u.factor }} {{ l.base }})</option></select><span v-else class="muted">{{ l.base }}</span></td>
          <td v-if="cost"><input class="qi" type="number" min="0" step="any" v-model.number="l.cost" :disabled="ro" style="width:100%"></td>
          <td v-if="batch"><input class="qi" v-model="l.batch_no" :disabled="ro || !l.use_batches" style="width:100%" :placeholder="t('رقم')"></td>
          <td v-if="batch"><input class="qi" type="date" v-model="l.expiry" :disabled="ro || !l.use_batches" style="width:100%"></td>
          <td class="n">{{ E.money((Number(l.qty) || 0) * (Number(l.cost) || 0)) }}</td>
          <td><button class="qb xs d" @click="remove(i)" :disabled="ro"><i class="fas fa-trash"></i></button></td></tr></tbody></table>
        <div v-if="!modelValue.length" class="muted sm" style="padding:10px">{{ t('لم تُضف أصناف بعد') }}</div></div>
        <div class="gap" style="justify-content:space-between;margin-top:8px" v-if="modelValue.length"><span class="muted sm">{{ modelValue.length }} {{ t('صنفاً') }} · {{ E.num(sum) }} {{ t('وحدة') }}</span><b v-if="cost">{{ E.money(total) }}</b></div></div>`
    }
  };
})();

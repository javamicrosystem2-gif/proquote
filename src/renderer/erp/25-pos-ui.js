// ============================================================
// مكونات المطعم في الواجهة: اختيار الحجم والإضافات ومكونات الوجبة عند لمس
// الصنف، خريطة الطاولات (اختيار طاولة أو نقل إليها)، نافذة موافقة المدير
// (برمز دخوله — يُرسل إلى الخلفية ولا يُخزن ولا يُسجَّل ولا يُطبع)،
// ومعاينة الإيصال على الشاشة قبل طباعته.
// ============================================================
(function () {
  const E = window.PQERP;
  E.ui = E.ui || {};

  // اختيار ما يُباع من صنف له منيو: حجم وإضافات ومكونات وجبة وملاحظة للمطبخ
  E.ui['ui-modifier'] = {
    props: { product: { type: Object, required: true } },
    emits: ['ok', 'close'],
    // ما اختاره المستخدم (picked للإضافات): اسم غير addons حتى لا يحجب الخاصية المحسوبة addons (قائمة الإضافات)
    data: () => ({ qty: 1, sizeId: '', picked: {}, combo: {}, note: '' }),
    computed: {
      menu() { return this.product.menu || { sizes: [], addons: [], combo: null }; },
      sizes() { return this.menu.sizes || []; },
      addons() { return this.menu.addons || []; },
      groups() { return this.menu.combo || []; },
      price() {
        if (this.groups.length) return Number(this.product.price) || 0; // الوجبة سعرها ثابت بمكوناتها
        const sz = this.sizes.find(s => s.id === this.sizeId);
        let p = Number(sz ? sz.price : this.product.price) || 0;
        for (const id of Object.keys(this.picked)) if (this.picked[id]) { const a = this.addons.find(x => x.id === id); p += Number(a && a.price) || 0; }
        return p;
      },
      valid() {
        if (this.sizes.length && !this.sizeId) return false;
        for (const g of this.groups) { const n = (this.combo[g.id] || []).length; if (n < g.pick_min || n > g.pick_max) return false; }
        return (Number(this.qty) || 0) > 0;
      }
    },
    methods: {
      pickSize(s) { this.sizeId = s.id; },
      togAddon(a) { this.picked[a.id] = !this.picked[a.id]; },
      keyOf(it) { return it.product_id + '|' + (it.size_id || ''); },
      togItem(g, it) {
        const cur = (this.combo[g.id] || []).slice();
        const i = cur.indexOf(this.keyOf(it));
        if (i >= 0) cur.splice(i, 1);
        else { if (cur.length >= g.pick_max) cur.shift(); cur.push(this.keyOf(it)); }
        this.combo[g.id] = cur;
      },
      hasItem(g, it) { return (this.combo[g.id] || []).indexOf(this.keyOf(it)) >= 0; },
      ok() {
        if (!this.valid) return;
        const combo = [];
        for (const g of this.groups) for (const k of (this.combo[g.id] || [])) { const p = k.split('|'); combo.push({ group_id: g.id, product_id: p[0], size_id: p[1] || undefined }); }
        this.$emit('ok', { qty: Number(this.qty) || 1, size_id: this.sizeId || undefined, addons: Object.keys(this.picked).filter(k => this.picked[k]), combo, note: this.note.trim() || undefined });
      }
    },
    template: `<ui-modal :title="product.name" width="580px" @close="$emit('close')">
      <div v-if="sizes.length"><label class="qk">{{ t('الحجم') }} <b>*</b></label>
        <div class="gap"><button class="qb" :class="{ on: sizeId === s.id }" v-for="s in sizes" :key="s.id" @click="pickSize(s)">{{ s.name }} · {{ E.money(s.price) }}</button></div></div>
      <div v-for="g in groups" :key="g.id" :style="{ marginTop: '10px' }"><label class="qk">{{ g.name }} <b>*</b> <small class="muted" v-if="g.pick_max > g.pick_min">({{ t('اختر من') }} {{ g.pick_min }} {{ t('إلى') }} {{ g.pick_max }})</small></label>
        <div class="gap"><button class="qb" :class="{ on: hasItem(g, it) }" v-for="it in g.items" :key="keyOf(it)" @click="togItem(g, it)">{{ it.name }}<small v-if="it.size_name"> · {{ it.size_name }}</small><small v-if="it.qty > 1"> ×{{ it.qty }}</small></button></div></div>
      <div v-if="addons.length" style="margin-top:10px"><label class="qk">{{ t('الإضافات') }}</label>
        <div class="gap"><button class="qb" :class="{ on: picked[a.id] }" v-for="a in addons" :key="a.id" @click="togAddon(a)">{{ a.name }}<small v-if="a.price"> +{{ E.money(a.price) }}</small></button></div></div>
      <div class="fm" style="margin-top:12px"><div class="row">
        <div class="c4"><label class="qk">{{ t('الكمية') }}</label><input class="qi" type="number" min="0" step="any" v-model.number="qty" style="width:100%"></div>
        <div class="c8"><label class="qk">{{ t('ملاحظة للمطبخ') }}</label><input class="qi" v-model="note" :placeholder="t('مثال: بدون بصل — زيادة صلصة')" style="width:100%"></div>
      </div></div>
      <template #f><button class="qb p" :disabled="!valid" @click="ok"><i class="fas fa-check"></i> {{ t('إضافة للسلة') }} · {{ E.money(price * ((Number(qty) || 0))) }}</button><button class="qb" @click="$emit('close')">{{ t('إلغاء') }}</button></template>
    </ui-modal>`
  };

  // خريطة طاولات فرع: حرة أو لها طلب أو جاهزة للدفع — تلمس الطاولة فتُختار
  E.ui['ui-tablemap'] = {
    props: { branchId: String, title: String, hint: String },
    emits: ['pick', 'close'],
    data: () => ({ map: null, loading: true }),
    async mounted() {
      await this.load();
      this._t = setInterval(() => { if (!this.loading) this.load(); }, 8000);
    },
    beforeUnmount() { clearInterval(this._t); },
    methods: {
      async load() { try { this.map = await E.call('restaurant.map', { branch_id: this.branchId }); } catch (e) { E.err(e); } this.loading = false; },
      click(t) { this.$emit('pick', t); }
    },
    template: `<ui-modal :title="title || t('خريطة الطاولات')" width="860px" @close="$emit('close')">
      <div v-if="hint" class="note" style="margin-bottom:8px">{{ hint }}</div>
      <div v-if="loading" class="empty"><i class="fas fa-spinner fa-spin"></i></div>
      <div v-for="a in (map && map.areas) || []" :key="a.id" style="margin-bottom:12px">
        <div class="sm b t2" style="margin-bottom:6px"><i class="fas fa-location-dot"></i> {{ a.name }}</div>
        <div class="tmap">
          <!-- متغير الحلقة tb لا t: فالاسم t لدالة الترجمة في القالب -->
          <button class="tm" :class="tb.status" v-for="tb in a.tables" :key="tb.id" @click="click(tb)">
            <b>{{ tb.name }}</b><small v-if="tb.seats">{{ tb.seats }} {{ t('أشخاص') }}</small>
            <span class="tm-st">{{ tb.status === 'free' ? t('حرة') : (tb.status === 'ready' ? t('جاهزة للدفع') : t('له طلب')) }}</span>
            <small v-if="tb.status !== 'free'" class="n">{{ E.money(tb.unpaid) }}</small>
          </button>
          <span v-if="!a.tables.length" class="muted sm">{{ t('لا طاولات في هذه المنطقة — أضفها من تبويب «الطاولات والطلبات»') }}</span>
        </div></div>
      <div v-if="map && !map.areas.length" class="warnbox">{{ t('لا مناطق أو طاولات لهذا الفرع بعد — أضفها من تبويب «الطاولات والطلبات»') }}</div>
      <div class="legend" style="margin-top:4px"><span><i style="background:var(--acc)"></i>{{ t('حرة') }}</span><span><i style="background:var(--yel)"></i>{{ t('له طلب') }}</span><span><i style="background:var(--blu)"></i>{{ t('جاهزة للدفع') }}</span></div>
      <template #f><button class="qb" @click="$emit('close')">{{ t('إلغاء') }}</button></template>
    </ui-modal>`
  };

  // موافقة المدير: يختار الكاشير من يوافق ثم يدخل رمز دخوله — يُتحقق منه في الخلفية
  E.ui['ui-approval'] = {
    data: () => ({ userId: '', pin: '', err: '', busy: false, approvers: [] }),
    computed: { A() { return E.bus.approve; } },
    async mounted() {
      try { const r = await E.call('approvals.approvers', { branch_id: (this.A && this.A.branch_id) || '' }); this.approvers = (r && r.rows) || []; if (this.approvers.length === 1) this.userId = this.approvers[0].user_id; }
      catch (e) { this.err = e.message; }
      setTimeout(() => { const el = this.approvers.length === 1 ? this.$refs.pin : this.$refs.sel; if (el) el.focus(); }, 150);
    },
    methods: {
      cancel() { const a = E.bus.approve; E.bus.approve = null; a.done(null); },
      async go() {
        const a = E.bus.approve;
        if (!this.userId) { this.err = E.t('اختر من يوافق أولاً'); return; }
        if (!this.pin) { this.err = E.t('اكتب رمز الدخول'); return; }
        this.busy = true; this.err = '';
        const sent = this.pin; this.pin = ''; // يُنسى من الحقل فور الإرسال
        try {
          const r = await E.call('approvals.grant', { action: a.action, user_id: this.userId, pin: sent, branch_id: a.branch_id || undefined, amount: a.amount, reason: a.reason });
          E.bus.approve = null; a.done(r.approval_id);
        } catch (e) { this.err = e.message; }
        this.busy = false;
      }
    },
    template: `<ui-modal :title="t('موافقة مدير مطلوبة')" width="440px" @close="cancel">
      <div class="note" style="margin-bottom:10px">{{ t('هذه العملية تحتاج موافقة مدير — يُنفَّذ باسمك ويُسجَّل من وافق عليها.') }}</div>
      <div class="pqe-chip" style="margin-bottom:8px"><i class="fas fa-user-shield"></i> {{ A.label }}</div>
      <div v-if="A.reason" class="sm t2" style="margin-top:6px">{{ t('السبب') }}: {{ A.reason }}</div>
      <div v-if="A.amount" class="sm t2">{{ t('القيمة') }}: {{ E.money(A.amount) }}</div>
      <div class="fm" style="margin-top:12px">
        <div v-if="approvers.length !== 1"><label class="qk">{{ t('المدير الموافق') }}</label>
          <select class="qi" ref="sel" v-model="userId" style="width:100%"><option value="">{{ t('— اختر —') }}</option><option v-for="u in approvers" :key="u.user_id" :value="u.user_id">{{ u.name }} ({{ u.roleLabel }})</option></select></div>
        <div><label class="qk">{{ t('رمز دخول المدير') }}</label>
          <input class="qi" ref="pin" type="password" autocomplete="off" spellcheck="false" v-model="pin" @keyup.enter="go" :disabled="busy" style="width:100%;letter-spacing:4px;text-align:center;font-size:16px" :placeholder="t('••••')"></div>
        <div v-if="err" class="warnbox"><i class="fas fa-triangle-exclamation"></i> {{ err }}</div>
      </div>
      <template #f><button class="qb p" :disabled="busy" @click="go"><i class="fas fa-check"></i> {{ t('موافقة') }}</button><button class="qb" @click="cancel">{{ t('رجوع') }}</button></template>
    </ui-modal>`
  };

  // معاينة الإيصال على الشاشة (كما يُطبع) قبل طباعته
  E.ui['ui-receipt'] = {
    props: { saleId: { type: String, required: true } },
    emits: ['close'],
    data: () => ({ html: '', loading: true }),
    async mounted() { try { const r = await E.receiptHtml(this.saleId); this.html = r.html; } catch (e) { E.err(e); } this.loading = false; },
    methods: { async print() { await E.printReceipt(this.saleId); } },
    template: `<ui-modal :title="t('معاينة الإيصال')" width="480px" @close="$emit('close')">
      <div v-if="loading" class="empty"><i class="fas fa-spinner fa-spin"></i></div>
      <iframe v-else :srcdoc="html" style="width:100%;height:62vh;border:1px solid var(--brd);border-radius:8px;background:#fff"></iframe>
      <template #f><button class="qb p" @click="print"><i class="fas fa-print"></i> {{ t('طباعة') }}</button><button class="qb" @click="$emit('close')">{{ t('إغلاق') }}</button></template>
    </ui-modal>`
  };
})();

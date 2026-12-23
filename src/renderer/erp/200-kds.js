// ============================================================
// شاشة المطبخ — لوح الطلبات (مكوّن) وتبويبه داخل النظام.
// اللوح يعرض ما يستلمه من حالته فقط: ثلاثة أعمدة (جديد · قيد التحضير ·
// جاهز) وبطاقة لكل طلب ببنوده وحجمه وإضافاته وملاحظاته وقسم المطبخ،
// ومؤقت لكل طلب يتلون عند التأخر (أصفر ثم أحمر) وصوت للطلب الجديد.
// وأفعاله (بدء التحضير · جاهز · مُسلَّم) حدث يرسله إلى من ركّبه: التبويب
// ينفذه بجلسة القسم، والنافذة المنفصلة (kds.html) بجسرها هي.
// ============================================================
(function () {
  const E = window.PQERP;
  E.ui = E.ui || {}; E.screens = E.screens || {};
  const V = window.Vue;
  const COLS = [
    { id: 'new', l: 'جديد', act: 'بدء التحضير', icon: 'fa-play' },
    { id: 'preparing', l: 'قيد التحضير', act: 'جاهز', icon: 'fa-check' },
    { id: 'ready', l: 'جاهز', act: 'مُسلَّم', icon: 'fa-check-double' }
  ];
  const ITEM_ACT = { new: 'start', preparing: 'ready', ready: 'served' };
  const ITEM_ICON = { new: 'fa-play', preparing: 'fa-check', ready: 'fa-check-double' };
  const ITEM_LABEL = { new: 'بدء التحضير', preparing: 'جاهز', ready: 'مُسلَّم' };
  const pad = (n) => String(n).padStart(2, '0');
  const fq = (n) => String(Math.round(Number(n) * 1000) / 1000);
  const soundPref = () => { try { return localStorage.getItem('pqerp:kds_sound') !== '0'; } catch (_) { return true; } };

  E.ui['kds-board'] = {
    props: {
      st: { type: Object, default: () => null }, branches: { type: Array, default: () => [] },
      branchId: { type: String, default: '' }, stationId: { type: String, default: '' },
      canAct: { type: Boolean, default: true }, canDetach: { type: Boolean, default: false }, err: { type: String, default: '' }
    },
    emits: ['act', 'filter', 'detach'],
    data: () => ({ cols: COLS, tick: 0, sound: soundPref(), full: false }),
    computed: {
      clock() { this.tick; const d = new Date(); return pad(d.getHours()) + ':' + pad(d.getMinutes()); },
      // الطلبات في أعمدتها
      byCol() { const m = { new: [], preparing: [], ready: [] }; for (const o of (this.st && this.st.orders) || []) (m[o.col] || m.new).push(o); return m; },
      counts() { return { new: this.byCol.new.length, preparing: this.byCol.preparing.length, ready: this.byCol.ready.length }; },
      itemSum() { return this.byCol.new.length + this.byCol.preparing.length + this.byCol.ready.length; }
    },
    watch: {
      // الطلب الجديد يُعلَن بصوتاً (ما ظهر الآن في حالة «جديد» ولم يكن في الحالة السابقة)
      st(v, old) {
        if (!v) return;
        const now = new Set(), fresh = [];
        for (const o of v.orders) for (const i of o.items) { now.add(i.id); if (!this._seen.has(i.id) && i.status === 'new') fresh.push(i.id); }
        this._seen = now;
        if (old && fresh.length && this.sound && v.sound !== false) this.beep(fresh.length);
      }
    },
    methods: {
      t(s) { return E.t(s); },
      fq,
      mins(o) { this.tick; return Math.max(0, Math.floor((Date.now() - o.since) / 60000)); },
      lv(o) { const m = this.mins(o), st = this.st; return m >= st.alarmMin ? 'alarm' : m >= st.warnMin ? 'warn' : 'ok'; },
      // زر البطاقة يقدّم كل بنودها القائمة في هذا العرض (وفي عرض قسم مطبخ: بنود هذا القسم فقط)
      go(o) { if (!this.canAct) return; const kind = ITEM_ACT[o.col]; if (kind) this.$emit('act', { kind, order_id: o.id, item_ids: this.stationId ? o.items.map(i => i.id) : null }); },
      itemGo(o, i) { if (!this.canAct) return; const kind = ITEM_ACT[i.status]; if (kind) this.$emit('act', { kind, order_id: o.id, item_ids: [i.id] }); },
      itemTitle(i) { return this.t(ITEM_LABEL[i.status] || '') + ' — ' + i.name; },
      itemIcon(i) { return ITEM_ICON[i.status] || 'fa-check'; },
      filt(kind, ev) { this.$emit('filter', kind === 'branch' ? { branch_id: ev.target.value } : { station_id: ev.target.value }); },
      toggleSound() { this.sound = !this.sound; try { localStorage.setItem('pqerp:kds_sound', this.sound ? '1' : '0'); } catch (_) {} },
      // نغمة قصيرة بمكوّن الصوت في المتصفح (بلا ملفات) — لا تعمل قبل أول لمسة في النافذة إن منع المتصفح الصوت التلقائي
      beep(n) {
        try {
          const AC = window.AudioContext || window.webkitAudioContext;
          if (!AC) return;
          this._ac = this._ac || new AC();
          if (this._ac.state === 'suspended') this._ac.resume().catch(() => {});
          const t0 = this._ac.currentTime;
          for (let k = 0; k < Math.min(3, n); k++) {
            const o = this._ac.createOscillator(), g = this._ac.createGain();
            o.type = 'sine'; o.frequency.value = 880; o.connect(g); g.connect(this._ac.destination);
            const at = t0 + k * 0.28;
            g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(0.18, at + 0.02); g.gain.exponentialRampToValueAtTime(0.001, at + 0.22);
            o.start(at); o.stop(at + 0.24);
          }
        } catch (_) { /* الصون ميزة مساعدة */ }
      },
      unlock() { try { if (this._ac && this._ac.state === 'suspended') this._ac.resume().catch(() => {}); } catch (_) {} },
      fullScreen() {
        try { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen(); } catch (_) {}
      },
      onFs() { this.full = !!document.fullscreenElement; }
    },
    created() { this._seen = new Set(); },
    mounted() {
      this._timer = setInterval(() => { this.tick++; }, 1000);
      document.addEventListener('fullscreenchange', this.onFs);
    },
    beforeUnmount() { clearInterval(this._timer); document.removeEventListener('fullscreenchange', this.onFs); },
    template: `<div class="kds" @pointerdown="unlock">
      <div class="kds-bar">
        <div class="kds-brand"><i class="fas fa-kitchen-set"></i><b>{{ t('شاشة المطبخ') }}</b><span class="kds-clock">{{ clock }}</span>
          <span class="kds-sum" v-if="st">{{ itemSum }} {{ t('صنف قائم') }}</span></div>
        <div class="kds-filters">
          <select v-if="branches.length > 1" class="qi kds-sel" :value="branchId" @change="filt('branch', $event)" :title="t('الفرع')">
            <option value="">{{ t('كل الفروع') }}</option><option v-for="b in branches" :key="b.id" :value="b.id">{{ b.name }}</option></select>
          <select v-if="st && st.stations.length" class="qi kds-sel" :value="stationId" @change="filt('station', $event)" :title="t('قسم المطبخ')">
            <option value="">{{ t('كل أقسام المطبخ') }}</option><option v-for="s in st.stations" :key="s.id" :value="s.id">{{ s.name }}</option></select>
          <span class="kds-counts" v-if="st"><span class="kds-cnt n">{{ t('جديد') }} {{ counts.new }}</span><span class="kds-cnt p">{{ t('قيد التحضير') }} {{ counts.preparing }}</span><span class="kds-cnt r">{{ t('جاهز') }} {{ counts.ready }}</span></span>
        </div>
        <div class="kds-tools">
          <button class="qb sm kds-tb" @click="toggleSound" :title="t('صوت الطلب الجديد')"><i class="fas" :class="sound ? 'fa-volume-high' : 'fa-volume-xmark'"></i></button>
          <button class="qb sm kds-tb" @click="fullScreen" :title="t('ملء الشاشة')"><i class="fas" :class="full ? 'fa-compress' : 'fa-expand'"></i></button>
          <button v-if="canDetach" class="qb sm p" @click="$emit('detach')"><i class="fas fa-up-right-from-square"></i> {{ t('فتح في نافذة منفصلة') }}</button>
        </div>
      </div>
      <div class="kds-err" v-if="err"><i class="fas fa-triangle-exclamation"></i> {{ err }}</div>
      <div class="kds-cols" v-if="st">
        <div class="kds-col" v-for="c in cols" :key="c.id">
          <div class="kds-ch" :class="c.id"><span>{{ t(c.l) }}</span><span class="kds-n">{{ counts[c.id] }}</span></div>
          <div class="kds-cards">
            <div class="kds-card" :class="[o.level, 'lv-' + lv(o)]" v-for="o in byCol[c.id]" :key="o.id">
              <div class="kds-h">
                <span class="kds-num">{{ o.number }}</span>
                <span class="kds-tbl" v-if="o.table_name"><i class="fas fa-chair"></i> {{ o.table_name }}<template v-if="o.persons"> · {{ o.persons }}</template></span>
                <span class="kds-tbl" v-else><i class="fas" :class="o.type === 'delivery' ? 'fa-motorcycle' : 'fa-bag-shopping'"></i> {{ t(o.typeLabel) }}<template v-if="o.customer_name"> · {{ o.customer_name }}</template></span>
                <span class="kds-timer" :class="'lv-' + lv(o)"><i class="fas fa-stopwatch"></i> {{ mins(o) }} {{ t('د') }}</span>
              </div>
              <div class="kds-cust" v-if="o.type === 'delivery' && o.address">{{ o.customer_phone }} · {{ o.address }}</div>
              <div class="kds-note" v-if="o.note"><i class="fas fa-comment-dots"></i> {{ o.note }}</div>
              <div class="kds-item" :class="i.status" v-for="i in o.items" :key="i.id">
                <span class="kds-q">{{ fq(i.qty) }}</span>
                <span class="kds-in"><b>{{ i.name }}</b><span class="kds-mod" v-if="i.size">{{ i.size }}</span><span class="kds-mod" v-for="m in i.addons.concat(i.combo || [])" :key="m">+ {{ m }}</span>
                  <span class="kds-inote" v-if="i.note">{{ i.note }}</span></span>
                <span class="kds-stn" v-if="st.stations.length && !stationId">{{ i.station || t('بدون قسم مطبخ') }}</span>
                <button v-if="canAct && i.status !== 'cancelled'" class="kds-go" :class="i.status" :title="itemTitle(i)" @click="itemGo(o, i)"><i class="fas" :class="itemIcon(i)"></i></button>
              </div>
              <div class="kds-f" v-if="canAct"><button class="kds-act" :class="c.id" @click="go(o)"><i class="fas" :class="c.icon"></i> {{ t(c.act) }}</button></div>
            </div>
            <div class="kds-empty" v-if="!counts[c.id]"><i class="fas fa-bell-slash"></i>{{ t('لا طلبات') }}</div>
          </div>
        </div>
      </div>
      <div class="kds-empty big" v-else-if="!err"><i class="fas fa-spinner fa-spin"></i>{{ t('جارٍ التحميل…') }}</div>
    </div>`
  };

  // التبويب داخل النظام: يقرأ حالته بجلسة القسم كل بضع ثوان (ومن جديد بعد كل فعل)،
  // ويستطيع فتح النافذة المنفصلة التي تُوضع على شاشة ثانية وتتحدث من الخلفية عند أي تغيير
  E.screens.kds = {
    data: () => ({ st: null, stationId: '', err: '' }),
    computed: {
      S() { return E.S; },
      branchId() { return E.S.branchId; },
      branches() { return E.S.branches; },
      canAct() { return !!E.can().kitchenAct; },
      canDetach() { return true; }
    },
    methods: {
      async load() {
        try { this.st = await E.call('kds.state', { branch_id: this.S.branchId, station_id: this.stationId }); this.err = ''; }
        catch (e) { this.err = (e && e.message) || String(e); }
      },
      async act(a) {
        try { await E.call('kds.' + a.kind, { order_id: a.order_id, item_ids: a.item_ids }); } catch (e) { E.err(e); }
        await this.load();
      },
      // فرع اللوح يتبع اختياره في شريطه (وهو فرع الشريط العلوي نفسه) — وقسم المطبخ عرض له وحده
      async filt(f) { if ('branch_id' in f) return E.setBranch(f.branch_id || ''); this.stationId = f.station_id || ''; await this.load(); },
      detach() { E.run(() => E.call('kds.openWindow', { branch_id: this.S.branchId, station_id: this.stationId, lang: this.S.lang })); }
    },
    watch: { branchId() { this.load(); } },
    mounted() { this._timer = setInterval(() => { this.load(); }, 4000); this.load(); },
    beforeUnmount() { clearInterval(this._timer); },
    template: `<kds-board :st="st" :branches="branches" :branch-id="branchId" :station-id="stationId" :can-act="canAct" can-detach :err="err" @act="act" @filter="filt" @detach="detach" />`
  };
})();

// ============================================================
// تطبيق واجهة ERP: الشاش الرئيسي (الشريط العلوي وتبويبات الشاشات بحسب
// صلاحيات المستخدم)، الأقسام (المهن) ومفتاحها ونافذة إدارتها وبطاقة أول
// استخدام، التنبيهات ونوافذ التأكيد والانتقاء، والتركيب والفك.
// ============================================================
(function () {
  const E = window.PQERP;
  const V = window.Vue;
  const PQ = window.proquote;
  E.screens = E.screens || {};

  // أدوات المطعم (الطاولات والوصفات وشاشة المطبخ) تظهر في الأقسام ذات علمها فقط (flag)
  const TABS = [
    { id: 'dash', l: 'لوحة المدير', icon: 'fa-gauge-high', ok: (s) => !!s.can.reports },
    { id: 'pos', l: 'الكاشير', icon: 'fa-cash-register', ok: (s) => !!s.can.sell },
    { id: 'tables', l: 'الطاولات والطلبات', icon: 'fa-chair', flag: 'tables', ok: (s) => !!s.view.restaurant },
    { id: 'kds', l: 'شاشة المطبخ', icon: 'fa-kitchen-set', flag: 'tables', ok: (s) => !!s.view.kds },
    { id: 'catalog', l: 'الأصناف', icon: 'fa-boxes-stacked', ok: (s) => s.view.catalog },
    { id: 'recipes', l: 'الوصفات والمنيو', icon: 'fa-blender', flag: 'recipes', ok: (s) => !!s.view.recipes },
    { id: 'stock', l: 'المخزون', icon: 'fa-warehouse', ok: (s) => s.view.stock },
    { id: 'purchasing', l: 'المشتريات', icon: 'fa-truck-fast', ok: (s) => s.view.purchasing },
    { id: 'shifts', l: 'الورديات', icon: 'fa-clock', ok: (s) => s.view.shifts },
    { id: 'customers', l: 'العملاء', icon: 'fa-users', ok: (s) => s.view.customers },
    { id: 'expenses', l: 'المصروفات', icon: 'fa-receipt', ok: (s) => s.view.expenses },
    { id: 'reports', l: 'التقارير', icon: 'fa-chart-line', ok: (s) => !!s.can.reports },
    { id: 'org', l: 'الفروع والمستخدمون', icon: 'fa-sitemap', ok: (s) => s.view.users || s.view.branches },
    { id: 'settings', l: 'إعدادات ERP', icon: 'fa-gear', ok: (s) => s.view.settings }
  ];
  const METHOD = { cash: 'نقدي', card: 'بطاقة', wallet: 'محفظة إلكترونية', instapay: 'InstaPay', credit: 'آجل', other: 'أخرى', bank: 'تحويل بنكي', check: 'شيك', split: 'مجزأ' };
  const ICON = { cash: 'fa-money-bill-wave', card: 'fa-credit-card', wallet: 'fa-wallet', instapay: 'fa-bolt', credit: 'fa-handshake', other: 'fa-circle-question', bank: 'fa-building-columns', check: 'fa-money-check', split: 'fa-code-branch' };

  const Root = {
    data: () => ({ bootErr: null, pick: '', pmPick: '' }),
    computed: {
      S() { return E.S; },
      bus() { return E.bus; },
      // التبويبات بحسب صلاحيات المستخدم، وأدوات المطعم كذلك بعلم القسم المفتوح
      tabs() { const s = this.S.session, f = (E.profNow() || {}).flags || {}; return (s && s.role) ? TABS.filter(t => t.ok(s) && (!t.flag || f[t.flag])) : []; },
      // الفرع المختار في الشريط العلوي (v-model ليطابق العرض الاختيار الفعلي دائماً)
      branchPick: { get() { return this.S.branchId; }, set(v) { E.setBranch(v); } },
      // القسم (المهنة) المفتوح في الشريط العلوي
      profPick: { get() { return this.S.profId; }, set(v) { if (v && v !== this.S.profId) E.setProf(v); } },
      profOptions() { return E.enabledProfs(); },
      // ما هو معرَّف في مهنة القسم المفتوح ويظهر «قريباً» حتى مرحلته
      soon() { const p = E.profNow(), out = []; if (p) for (const x of p.pending) out.push(x.label); return out; },
      // المهن التي لم تُفعَّل بعد، مجمّعة بعائلتها
      avail() { return E.availGroups(); },
      canManage() { return !!(this.S.session && this.S.session.can && this.S.session.can.settings); }
    },
    // تغيّر القسم (أو صلاحيات المستخدم): تبويب مفتوح لم يعد يصلح يُغلق إلى أول تبويب صالح
    watch: { tabs() { this.fixTab(); } },
    methods: {
      t(s) { return E.t(s); },
      mLabel(m) { return E.t(METHOD[m] || m); },
      mIcon(m) { return ICON[m] || 'fa-circle-question'; },
      go(id) { this.S.tab = id; },
      confirmYes() { const c = this.bus.confirm; this.bus.confirm = null; c.done(true); },
      confirmNo() { const c = this.bus.confirm; this.bus.confirm = null; c.done(false); },
      pickIt(n) { const p = this.bus.pick; this.bus.pick = null; p.done(n); },
      pickClose() { const p = this.bus.pick; this.bus.pick = null; p.done(null); },
      // فتح الجلسة وتحميل ما تشترك فيه الشاشات
      async boot() {
        this.S.lang = E.lang();
        this.S.session = null; this.S.ready = false; this.bootErr = null;
        try {
          const s = await E.openSession();
          if (!s.role) return; // مستخدم بلا دور: تظهر له رسالة الإرشاد
          const [reg, ctx] = await Promise.all([E.call('meta.registry'), E.call('meta.context').catch(() => null)]);
          this.S.professions = reg.professions; this.S.families = reg.families; this.S.flagLabels = reg.flagLabels; this.S.enabled = Array.isArray(reg.enabled) ? reg.enabled : [];
          this.S.company = ctx;
          this.S.settings = (ctx && ctx.settings) || await E.call('settings.get');
          await E.refreshBranches();
          E.pickBranch();
          E.pickProf();
          this.S.ready = true;
          this.fixTab();
        } catch (e) { this.bootErr = (e && e.message) || String(e); }
      },
      fixTab() { if (!this.tabs.some(t => t.id === this.S.tab)) this.S.tab = this.tabs.length ? this.tabs[0].id : ''; },
      // أول استخدام: اختيار المهنة ينشئ قسمها بأدواتها وحقولها كاملة ويفتحه
      async addFirst() {
        const id = this.pick;
        if (!id) return E.toast('اختر المهنة أولاً', 'er');
        await E.run(async () => { await E.enableProf(id); E.setProf(id); this.fixTab(); });
      },
      async openPm() { this.pmPick = ''; await E.run(() => E.loadProfRows()); this.bus.pm = true; },
      async addProf() {
        const id = this.pmPick;
        if (!id) return E.toast('اختر المهنة أولاً', 'er');
        await E.run(async () => { await E.enableProf(id); this.pmPick = ''; });
      },
      async stopProf(row) {
        if (!(await E.confirm('إيقاف قسم «' + row.name + '»؟ يختفي من الشريط وفواتيره القديمة تبقى في التقارير. لا يُوقف وفيه أصناف أو عملاء أو تصنيفات.', 'إيقاف قسم', 'إيقاف'))) return;
        await E.run(() => E.disableProf(row.id));
      },
      tools(row) { const v = row.view; return v ? Object.keys(v.flags).filter(k => v.flags[k]).map(k => (E.S.flagLabels || {})[k] || k) : []; },
      nFields(row) { const v = row.view; return v ? ((v.fields.product || []).length + (v.fields.customer || []).length + (v.fields.sale || []).length) : 0; }
    },
    template: `<div>
      <div class="pqe-top">
        <div class="pqe-title"><i class="fas fa-diagram-project"></i><b>{{ t('نظام ERP') }}</b>
          <span class="pqe-chip" v-if="S.session && S.session.role">{{ t(S.session.roleLabel) }}<template v-if="S.session.name"> · {{ S.session.name }}</template></span>
          <span class="pqe-ro" v-if="S.session && S.session.readOnly">{{ t('قراءة فقط') }}</span>
          <span class="pqe-chip blu" v-if="S.company && S.company.companyActive">{{ S.company.companyActive.name }}</span>
        </div>
        <div class="gap">
          <template v-if="profOptions.length"><i class="fas fa-tags muted" :title="t('القسم (المهنة)')"></i>
            <select class="qi pqe-prof" v-model="profPick" :title="t('القسم (المهنة) — كل قسم بأدواته وحقوله وأصنافه')"><option v-for="p in profOptions" :key="p.id" :value="p.id">{{ t(p.name) }}</option></select>
            <button class="qb sm" @click="openPm" :title="t('إدارة المهن والأقسام')"><i class="fas fa-gear"></i></button></template>
          <select class="qi pqe-branch" v-if="S.branches.length > 1" v-model="branchPick"><option value="">{{ t('كل الفروع') }}</option><option v-for="b in S.branches" :key="b.id" :value="b.id">{{ b.name }}</option></select>
          <button class="qb sm" @click="boot" :title="t('تحديث')"><i class="fas fa-rotate"></i></button>
        </div>
      </div>
      <div class="err" v-if="bootErr"><i class="fas fa-triangle-exclamation" style="font-size:28px;display:block;margin-bottom:8px"></i>{{ bootErr }}<div style="margin-top:10px"><button class="qb" @click="boot"><i class="fas fa-rotate-right"></i> {{ t('إعادة المحاولة') }}</button></div></div>
      <div class="empty" v-else-if="!S.session"><i class="fas fa-spinner fa-spin"></i>{{ t('جارٍ فتح النظام…') }}</div>
      <div v-else-if="S.session.role === null" class="pqe-card" style="max-width:560px;margin:60px auto;text-align:center"><i class="fas fa-user-lock" style="font-size:34px;color:var(--yel)"></i>
        <h3 style="justify-content:center;margin-top:10px">{{ S.session.message }}</h3><p class="note">{{ t('يضيف المدير الأدوار من «الفروع والمستخدمون» بعد فتحه للقسم.') }}</p></div>
      <div v-else-if="!S.ready" class="empty"><i class="fas fa-spinner fa-spin"></i>{{ t('جارٍ التحميل…') }}</div>
      <template v-else>
        <!-- أول استخدام: لا أقسام بعد — اختر المهنة لتُنشأ بأدواتها وحقولها كاملة -->
        <div v-if="!S.enabled.length" class="pqe-card" style="max-width:680px;margin:40px auto;text-align:center">
          <i class="fas fa-store" style="font-size:40px;color:var(--acc)"></i>
          <h3 style="justify-content:center;margin-top:12px">{{ t('اختر مهنتك لتبدأ') }}</h3>
          <p class="note" style="max-width:560px;margin:0 auto">{{ t('لكل مهنة قسم مستقل بأدواتها وحقولها الإضافية وتصنيفاتها وأصنافها وعملائها — وتضيف مهنة أخرى متى شئت من إعدادات ERP.') }}</p>
          <div class="gap" style="justify-content:center;margin-top:14px;flex-wrap:wrap">
            <select class="qi" v-model="pick" style="min-width:300px"><option value="">{{ t('اختر المهنة') }}</option><optgroup v-for="g in avail" :key="g.label" :label="t(g.label)"><option v-for="p in g.items" :key="p.id" :value="p.id">{{ t(p.name) }}</option></optgroup></select>
            <button class="qb p" :disabled="!pick" @click="addFirst"><i class="fas fa-plus"></i> {{ t('إضافة القسم') }}</button></div>
        </div>
        <template v-else>
          <div class="pqe-tabs">
            <button v-for="tb in tabs" :key="tb.id" class="pqe-tab" :class="{ on: S.tab === tb.id }" @click="go(tb.id)"><i class="fas" :class="tb.icon"></i>{{ t(tb.l) }}</button>
            <span class="pqe-soon" v-if="soon.length">{{ t('قريباً') }}: <span v-for="x in soon" :key="x">{{ t(x) }}</span></span>
          </div>
          <component :is="'scr-' + S.tab" :key="S.tab + '|' + S.profId"></component>
        </template>
      </template>
      <div class="spin" v-if="bus.busy"><i class="fas fa-spinner fa-spin"></i> {{ t('جارٍ التنفيذ') }}</div>
      <div class="toasts"><div class="toast" :class="x.type" v-for="x in bus.toasts" :key="x.id"><i class="fas" :class="x.type === 'er' ? 'fa-circle-exclamation' : 'fa-circle-check'"></i>{{ x.msg }}</div></div>
      <ui-modal v-if="bus.confirm" :title="bus.confirm.title" width="420px" @close="confirmNo"><div style="font-size:14px;line-height:1.8">{{ bus.confirm.msg }}</div>
        <template #f><button class="qb p" @click="confirmYes">{{ bus.confirm.ok }}</button><button class="qb" @click="confirmNo">{{ t('إلغاء') }}</button></template></ui-modal>
      <ui-modal v-if="bus.pick" :title="bus.pick.title" width="460px" @close="pickClose"><div class="gap" style="flex-direction:column;align-items:stretch">
        <button class="qb" style="justify-content:flex-start" v-for="n in bus.pick.list" :key="n" @click="pickIt(n)"><i class="fas fa-print"></i> {{ n }}</button></div></ui-modal>
      <!-- موافقة المدير على عمليات تحتاجها (برمز دخوله — لا يُخزن ولا يُسجَّل) -->
      <ui-approval v-if="bus.approve"></ui-approval>

      <!-- إدارة المهن والأقسام: كل قسم بأدواته وحقوله وأعداده، وإضافة مهنة أو إيقاف قسم -->
      <ui-modal v-if="bus.pm" :title="t('المهن والأقسام')" width="820px" @close="bus.pm = false">
        <div class="note" style="margin-bottom:10px">{{ t('كل مهنة مفعّلة قسم مستقل بأدواتها وحقولها الإضافية وأصنافها وعملائها. الفروع مواقع مشتركة تظهر في كل الأقسام.') }}</div>
        <div class="tbw"><table class="qt"><thead><tr><th>{{ t('القسم') }}</th><th>{{ t('أدواته') }}</th><th class="n">{{ t('حقول إضافية') }}</th><th class="n">{{ t('أصناف') }}</th><th class="n">{{ t('عملاء') }}</th><th class="n">{{ t('فواتير') }}</th><th v-if="canManage"></th></tr></thead>
          <tbody><tr v-for="r in S.profRows.filter(x => x.active)" :key="r.id"><td class="b"><i class="fas" :class="r.icon" style="margin-left:6px;color:var(--acc)"></i>{{ t(r.name) }}<div class="muted sm" style="font-weight:400">{{ t((E.prof(r.id) || {}).familyName) }}</div></td>
            <td class="sm"><span class="tag ok" v-for="x in tools(r)" :key="x" style="margin:1px">{{ t(x) }}</span></td><td class="n">{{ nFields(r) }}</td><td class="n">{{ r.products }}</td><td class="n">{{ r.customers }}</td><td class="n">{{ r.sales }}</td>
            <td class="now" v-if="canManage"><button class="qb xs d" @click="stopProf(r)">{{ t('إيقاف') }}</button></td></tr></tbody></table></div>
        <div class="gap" style="margin-top:14px" v-if="canManage && avail.length"><select class="qi" v-model="pmPick" style="flex:1"><option value="">{{ t('إضافة مهنة أخرى…') }}</option><optgroup v-for="g in avail" :key="g.label" :label="t(g.label)"><option v-for="p in g.items" :key="p.id" :value="p.id">{{ t(p.name) }}</option></optgroup></select>
          <button class="qb p" :disabled="!pmPick" @click="addProf"><i class="fas fa-plus"></i> {{ t('إضافة') }}</button></div>
        <template #f><button class="qb" @click="bus.pm = false">{{ t('تم') }}</button></template>
      </ui-modal>
    </div>`
  };

  E.mount = async function (host) {
    const app = V.createApp(Root);
    for (const k in E.ui) app.component(k, E.ui[k]);
    for (const k in E.screens) app.component('scr-' + k, E.screens[k]);
    app.config.globalProperties.E = E;
    app.config.globalProperties.t = (s) => E.t(s);
    app.config.errorHandler = (e, _vm, info) => { console.error('[erp] خطأ في الواجهة:', e && e.message, info); };
    E.app = app;
    E.vm = app.mount(host);
    // بعد التركيب لا تحتاج الشاشات المكتبة العالمية (كلٌّ منها تحتفظ بمرجعها)؛
    // ومكتبة Vue تُعرِّف نفسها بـ var فتبقى خاصية غير قابلة للحذف — لا يستخدمها البرنامج ولا تتعارض معه
    try { delete window.Vue; } catch (_) {}
    await E.vm.boot();
  };
  E.unmount = function () {
    try { PQ.erp.call('session.end', {}); } catch (_) {}
    try { E.app && E.app.unmount(); } catch (_) {}
    E.S.session = null; E.S.ready = false;
  };
  // عند العودة إلى القسم: تحديث اللغة، وإشارة للشاشات لتُحدّث بياناتها (كمستخدمي البرنامج)، وإن انتهت الجلسة تُفتح من جديد
  E.show = function () { E.S.lang = E.lang(); E.bus.show++; if (!E.S.session && !E.vm.bootErr) E.vm.boot(); };
  E.reopen = function () { if (E.vm) E.vm.boot(); };
})();

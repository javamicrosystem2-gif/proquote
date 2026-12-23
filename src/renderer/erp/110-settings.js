// إعدادات ERP: الإيصال والكاشير والضريبة والفاتورة الإلكترونية وشاشة المطبخ والطابعات
// والعام — كلها في قاعدة النظام الخاصة لا في إعدادات البرنامج العامة. ومعها حالة
// النظام وسجل التدقيق.
(function () {
  const E = window.PQERP;
  E.screens = E.screens || {};
  const copy = (o) => JSON.parse(JSON.stringify(o || {}));
  E.screens.settings = {
    data: () => ({ f: null, stats: null, audit: null, aq: '', ei: null, eil: null, eis: '' }),
    computed: {
      ro() { return E.S.session.readOnly || !E.can().settings; },
      canAudit() { return E.view('audit'); },
      canEi() { return E.view('reports'); },
      dirty() { return this.f && JSON.stringify(this.f) !== JSON.stringify(E.S.settings); }
    },
    mounted() { this.f = copy(E.S.settings); this.load(); this.eiLoad(); },
    methods: {
      async load() {
        const [s, a] = await Promise.all([E.run(() => E.call('meta.stats')), E.view('audit') ? E.run(() => E.call('meta.audit', { q: this.aq, limit: 30 })) : null]);
        this.stats = s || null; this.audit = a || null;
      },
      // بطاقة الفاتورة الإلكترونية: ملفات الربط الموجودة (بلا أسرار) وطابور الإرسال وآخر الفواتير
      async eiLoad() {
        if (!this.canEi) return;
        const [m, l] = await Promise.all([E.run(() => E.call('einvoice.meta')), E.run(() => E.call('einvoice.list', { status: this.eis || undefined, limit: 30 }))]);
        this.ei = m || null; this.eil = l || null;
      },
      eiStatus(s) { return s === 'accepted' || s === 'issued' ? 'ok' : s === 'queued' ? 'mid' : 'bad'; },
      async eiFlush() {
        const r = await E.run(() => E.call('einvoice.flush'));
        if (r && r.ok) { E.toast('عولج من الطابور ' + r.processed + ' — المتبقي ' + r.remaining); this.eiLoad(); }
      },
      async eiRetry(row) { const r = await E.run(() => E.call('einvoice.retry', { id: row.id })); if (r) { E.toast('أُعيد للطابور'); this.eiLoad(); } },
      async save() {
        const r = await E.run(() => E.call('settings.save', this.f));
        if (r) { E.S.settings = r; this.f = copy(r); E.toast('حُفظت إعدادات ERP'); }
      },
      async pickP(kind) {
        const list = await E.printerList();
        if (!list.length) return E.toast('لا توجد طابعات مثبتة على هذا الجهاز', 'er');
        const n = await E.pick(list, 'اختر الطابعة');
        if (n) { this.f.printers[kind] = n; this.save(); }
      },
      forget(kind) { this.f.printers[kind] = ''; this.save(); },
      auditGo() { this.load(); },
      // نافذة إدارة المهن والأقسام في الشاش الرئيسي
      openPm() { if (E.vm && E.vm.openPm) E.vm.openPm(); }
    },
    template: `<div v-if="f">
      <div class="pqe-bar"><span class="muted sm">{{ t('إعدادات نظام ERP خاصة به ولا تمس إعدادات بقية البرنامج') }}<span v-if="dirty"> · <b class="yel">{{ t('تغييرات غير محفوظة') }}</b></span></span><span class="grow"></span>
        <button class="qb" v-if="dirty" @click="f = JSON.parse(JSON.stringify(E.S.settings))">{{ t('تراجع') }}</button><button class="qb p" v-if="!ro && dirty" @click="save"><i class="fas fa-check"></i> {{ t('حفظ الإعدادات') }}</button></div>
      <div class="pqe-grid" style="grid-template-columns:repeat(auto-fit,minmax(380px,1fr))">
        <div class="pqe-card"><h3><i class="fas fa-tags"></i>{{ t('المهن والأقسام') }}</h3>
          <div class="note" style="margin-bottom:8px">{{ t('كل مهنة مفعّلة قسم مستقل بأدواتها وحقولها الإضافية وأصنافها وعملائها — أضف مهنة أخرى أو أوقف قسماً.') }}</div>
          <div class="gap" style="flex-wrap:wrap"><span class="tag ok" v-for="p in E.enabledProfs()" :key="p.id" style="font-size:12px"><i class="fas" :class="p.icon" style="margin-left:4px"></i>{{ t(p.name) }}</span></div>
          <div style="margin-top:10px"><button class="qb" @click="openPm"><i class="fas fa-gear"></i> {{ t('إدارة المهن والأقسام') }}</button></div>
        </div>
        <div class="pqe-card"><h3><i class="fas fa-receipt"></i>{{ t('إيصال الكاشير') }}</h3><div class="fm"><div class="row">
          <div class="c6"><label class="qk">{{ t('عرض الورق') }}</label><select class="qi" v-model.number="f.receipt.width" :disabled="ro"><option :value="80">80 {{ t('مم') }}</option><option :value="58">58 {{ t('مم') }}</option></select></div>
          <div class="c12"><label class="qk">{{ t('ترويسة (سطر فوق اسم الشركة)') }}</label><textarea class="qi" v-model="f.receipt.header" :disabled="ro"></textarea></div>
          <div class="c12"><label class="qk">{{ t('تذييل') }}</label><textarea class="qi" v-model="f.receipt.footer" :disabled="ro"></textarea></div>
          <div class="c4"><label class="qck"><input type="checkbox" v-model="f.receipt.showLogo" :disabled="ro">{{ t('شعار الشركة') }}</label></div>
          <div class="c4"><label class="qck"><input type="checkbox" v-model="f.receipt.printAuto" :disabled="ro">{{ t('طباعة بعد كل بيع') }}</label><div class="muted sm" style="margin:2px 0 0 22px" v-if="!f.printers.receipt">{{ t('تتطلب تحديد طابعة للإيصالات') }}</div></div>
          <div class="c4"><label class="qck"><input type="checkbox" v-model="f.receipt.showQr" :disabled="ro">{{ t('رمز QR على الإيصال') }}</label></div>
          <div class="c12" v-if="f.receipt.showQr"><label class="qk">{{ t('نص رمز QR') }} — {{ t('اتركه فارغاً لرقم الفاتورة') }}</label><input class="qi" v-model="f.receipt.qrText" :disabled="ro"></div>
        </div></div></div>

        <div class="pqe-card"><h3><i class="fas fa-cash-register"></i>{{ t('الكاشير') }}</h3><div class="fm"><div class="row">
          <div class="c12"><label class="qck"><input type="checkbox" v-model="f.pos.requireShift" :disabled="ro">{{ t('البيع يشترط وردية مفتوحة') }}</label></div>
          <div class="c12"><label class="qk">{{ t('سياسة البيع عند نقص المخزون') }}</label><select class="qi" v-model="f.pos.negativeStock" :disabled="ro"><option value="block">{{ t('منع البيع') }}</option><option value="warn">{{ t('تحذير ويمكن المتابعة') }}</option><option value="allow">{{ t('سماح بلا تحذير') }}</option></select></div>
          <div class="c12"><label class="qck"><input type="checkbox" v-model="f.pos.openDrawerOnCash" :disabled="ro">{{ t('فتح الدرج النقدي عند الدفع النقدي') }}</label></div>
          <div class="c12"><div class="note">{{ t('حد الخصم لكل كاشير يُضبط من «الفروع والمستخدمون».') }}</div></div>
        </div></div></div>

        <div class="pqe-card"><h3><i class="fas fa-percent"></i>{{ t('الضريبة') }}</h3><div class="fm"><div class="row">
          <div class="c12"><label class="qck"><input type="checkbox" v-model="f.tax.pricesIncludeTax" :disabled="ro">{{ t('الأسعار تشمل الضريبة') }}</label></div>
          <div class="c12" v-if="!f.tax.pricesIncludeTax"><div class="warnbox sm">{{ t('الأسعار المعروضة بلا ضريبة، وتُضاف على الفاتورة.') }}</div></div>
          <div class="c6"><label class="qk">{{ t('نسبة الضريبة الافتراضية للأصناف الجديدة') }} %</label><input class="qi" type="number" min="0" max="100" step="any" v-model.number="f.tax.defaultRate" :disabled="ro"></div>
          <div class="c6"><label class="qk">{{ t('الرقم الضريبي للبائع') }}</label><input class="qi" v-model="f.tax.vatNumber" :disabled="ro" maxlength="30" :placeholder="t('يُستخدم رقم الشركة العام إن تُرك فارغاً')"></div>
        </div></div></div>

        <div class="pqe-card"><h3><i class="fas fa-file-invoice"></i>{{ t('الفاتورة الإلكترونية') }}</h3><div class="fm"><div class="row">
          <div class="c12"><label class="qk">{{ t('جهة الفاتورة الإلكترونية') }}</label><select class="qi" v-model="f.tax.authority" :disabled="ro"><option value="none">{{ t('بدون') }}</option><option value="eg">{{ t('مصر — مصلحة الضرائب') }}</option><option value="sa">{{ t('السعودية — هيئة الزكاة والضريبة والجمارك') }}</option></select></div>
          <div class="c12"><label class="qck"><input type="checkbox" v-model="f.einvoice.auto" :disabled="ro">{{ t('ختم كل فاتورة برقمها ورمز QR الضريبي وطباعته على الإيصال') }}</label></div>
          <div class="c12" v-if="f.tax.authority === 'eg'"><label class="qck"><input type="checkbox" v-model="f.einvoice.autoSubmit" :disabled="ro">{{ t('الإرسال التلقائي للمنظومة المصرية بعد كل بيع') }}</label>
            <div class="muted sm" style="margin:2px 0 0 22px">{{ t('عند انقطاع الإنترنت تبقى الفاتورة في طابور وتُرسل تلقائياً عند العودة.') }}</div></div>
          <div class="c12" v-if="f.tax.authority !== 'none'"><label class="qk">{{ t('ملف الربط بالمنظومة') }}</label><select class="qi" v-model="f.einvoice.profile_id" :disabled="ro"><option value="">{{ t('الملف الافتراضي في البرنامج') }}</option><option v-for="p in (ei && ei.profiles) || []" :key="p.id" :value="p.id">{{ p.label }} — {{ p.authorityName }} ({{ p.env }})</option></select></div>
          <div class="c12" v-if="f.tax.authority !== 'none'"><div class="warnbox sm">{{ t('قبل البيع لأي منشأة: راجع متطلبات الفاتورة الإلكترونية مع مختص. الإرسال المُوقَّع يحتاج شهادات البائع من الهيئة، وما هنا يُعد مستنداً مبسطاً ورمزاً ضريبياً حتى تُراجع.') }}</div></div>
        </div></div>
        <div class="pqe-card" v-if="canEi && ei"><h3><i class="fas fa-paper-plane"></i>{{ t('طابور الفاتورة الإلكترونية') }} <span class="tag mid" v-if="ei.queued">{{ ei.queued }} {{ t('بانتظار الإرسال') }}</span></h3>
          <div class="gap" style="margin-bottom:8px"><select class="qi" v-model="eis" @change="eiLoad"><option value="">{{ t('كل الحالات') }}</option><option v-for="(l, k) in ei.labels" :key="k" :value="k">{{ t(l) }}</option></select>
            <button class="qb" v-if="!ro" @click="eiFlush"><i class="fas fa-paper-plane"></i> {{ t('إرسال ما في الطابور الآن') }}</button></div>
          <div class="tbw" style="max-height:260px"><table class="qt"><thead><tr><th>{{ t('الفاتورة') }}</th><th>{{ t('الوقت') }}</th><th class="n">{{ t('الإجمالي') }}</th><th>{{ t('الحالة') }}</th><th></th></tr></thead>
            <tbody><tr v-for="r in (eil && eil.rows) || []" :key="r.id"><td class="n b">{{ r.sale_number }}</td><td class="now muted">{{ E.dt(r.issued_at || r.at) }}</td><td class="n">{{ E.money(r.total) }}</td>
              <td><span class="tag" :class="eiStatus(r.status)">{{ t(r.statusLabel) }}</span><span class="muted sm" v-if="r.tries"> · {{ r.tries }}</span></td>
              <td class="now"><button class="qb xs" v-if="!ro && (r.status === 'failed' || r.status === 'rejected')" @click="eiRetry(r)">{{ t('إعادة المحاولة') }}</button></td></tr></tbody></table>
            <ui-empty v-if="eil && !eil.rows.length" :msg="t('لا فواتير إلكترونية بعد')"></ui-empty></div>
          <div class="note" style="margin-top:6px">{{ t(ei.note) }}</div></div>

        <div class="pqe-card"><h3><i class="fas fa-kitchen-set"></i>{{ t('شاشة المطبخ') }}</h3><div class="fm"><div class="row">
          <div class="c6"><label class="qk">{{ t('تحذير التأخير بعد') }} ({{ t('دقيقة') }})</label><input class="qi" type="number" min="1" max="600" step="1" v-model.number="f.kds.warnMin" :disabled="ro"></div>
          <div class="c6"><label class="qk">{{ t('تأخر متأخر بعد') }} ({{ t('دقيقة') }})</label><input class="qi" type="number" min="1" max="600" step="1" v-model.number="f.kds.alarmMin" :disabled="ro"></div>
          <div class="c12"><label class="qck"><input type="checkbox" v-model="f.kds.sound" :disabled="ro">{{ t('صوت عند الطلب الجديد') }}</label></div>
          <div class="c12"><div class="note">{{ t('أقسام المطبخ تُدار من «الطاولات والطلبات»، وكل تصنيف يُربط بقسمه من شاشة الأصناف.') }}</div></div>
        </div></div></div>

        <div class="pqe-card"><h3><i class="fas fa-print"></i>{{ t('الطابعات') }}</h3><div class="fm"><div class="row">
          <div class="c12" v-for="p in [['receipt','إيصالات'],['label','ملصقات'],['report','تقارير A4']]" :key="p[0]"><div class="gap" style="justify-content:space-between"><span>{{ t(p[1]) }}: <b class="acc">{{ f.printers[p[0]] || t('غير محددة') }}</b></span>
            <span class="gap"><button class="qb xs" v-if="!ro" @click="pickP(p[0])"><i class="fas fa-print"></i> {{ t('اختيار') }}</button><button class="qb xs d" v-if="!ro && f.printers[p[0]]" @click="forget(p[0])"><i class="fas fa-times"></i></button></span></div></div>
          <div class="c12"><div class="note">{{ t('إن لم تُحدد طابعة، يُسأل المستخدم عند أول طباعة وتُحفظ هنا.') }}</div></div>
        </div></div></div>

        <div class="pqe-card"><h3><i class="fas fa-sliders"></i>{{ t('عام') }}</h3><div class="fm"><div class="row">
          <div class="c12"><label class="qk">{{ t('الفرع الافتراضي لهذا الجهاز') }}</label><select class="qi" v-model="f.general.defaultBranch" :disabled="ro"><option value="">{{ t('تذكر آخر اختيار') }}</option><option v-for="b in E.S.branches" :key="b.id" :value="b.id">{{ b.name }}</option></select></div>
          <div class="c4"><label class="qk">{{ t('بادئة رقم البيع') }}</label><input class="qi" v-model="f.general.salePrefix" maxlength="6" :disabled="ro"></div>
          <div class="c4"><label class="qk">{{ t('بادئة رقم المرتجع') }}</label><input class="qi" v-model="f.general.returnPrefix" maxlength="6" :disabled="ro"></div>
          <div class="c4"><label class="qk">{{ t('تنبيه الصلاحية قبل') }} ({{ t('يوم') }})</label><input class="qi" type="number" min="1" max="365" v-model.number="f.general.nearExpiryDays" :disabled="ro"></div>
          <div class="c4"><label class="qk">{{ t('تذكير الجرد الدوري كل') }} ({{ t('يوم') }})</label><input class="qi" type="number" min="0" max="365" step="1" v-model.number="f.general.countReminderDays" :disabled="ro"><div class="muted sm">{{ t('صفر = بلا تذكير') }}</div></div>
        </div></div></div>
      </div>

      <div class="pqe-grid" style="grid-template-columns:repeat(auto-fit,minmax(380px,1fr));margin-top:12px" v-if="stats">
        <div class="pqe-card"><h3><i class="fas fa-database"></i>{{ t('حالة النظام') }}</h3>
          <div class="pqe-kpis" style="margin:0">
            <div class="pqe-kpi"><span>{{ t('أصناف') }}</span><b>{{ stats.products }}</b></div><div class="pqe-kpi"><span>{{ t('فروع') }}</span><b>{{ stats.branches }}</b></div><div class="pqe-kpi"><span>{{ t('فواتير') }}</span><b>{{ stats.sales }}</b></div><div class="pqe-kpi"><span>{{ t('عملاء') }}</span><b>{{ stats.customers }}</b></div>
            <div class="pqe-kpi"><span>{{ t('مستخدمون بأدوار') }}</span><b>{{ stats.users }}</b></div><div class="pqe-kpi yl"><span>{{ t('فواتير معلقة') }}</span><b>{{ stats.held }}</b></div>
          </div>
          <div class="note" style="margin-top:8px">{{ t('إصدار المخطط') }}: {{ stats.schema }} · {{ t('سجلات جاهزة للمزامنة') }}: {{ stats.pendingSync }} — {{ t(stats.outboxNote) }}</div></div>
        <div class="pqe-card" v-if="canAudit && audit"><h3><i class="fas fa-clipboard-list"></i>{{ t('سجل التدقيق') }} <span class="muted sm" style="font-weight:400">({{ audit.total }})</span></h3>
          <div class="gap" style="margin-bottom:8px"><input class="qi" style="flex:1" v-model="aq" :placeholder="t('بحث بالعملية')" @keyup.enter="auditGo"><button class="qb sm" @click="auditGo"><i class="fas fa-search"></i></button></div>
          <div class="tbw" style="max-height:300px"><table class="qt"><tbody><tr v-for="a in audit.rows" :key="a.id"><td class="now muted sm">{{ E.dt(a.at) }}</td><td><span class="tag info">{{ a.action }}</span></td><td class="muted sm">{{ a.entity }}</td></tr></tbody></table></div></div>
      </div>
    </div>`
  };
})();

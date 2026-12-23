// ============================================================
// شاشة المطبخ المنفصلة — صفحة مستقلة تُفتح من تبويب المطبخ وتوضع على شاشة
// ثانية. لا تفتح القاعدة ولا تحمل جلسة خاصة بها: تستقبل حالتها من
// الخلفية عند أي تغيير في الطلبات (و تستعلمها احتياطياً كل عشر ثوان)،
// وتؤدي أفعالها (بدء التحضير · جاهز · مُسلَّم) بجلسة نافذة القسم التي
// فتحتها — فلا ترى إلا ما يراه من فتحها ولا تفعل ما لا يفعله.
// ============================================================
(function () {
  const E = window.PQERP, V = window.Vue, K = window.pqKds;
  const app = V.createApp({
    data: () => ({ st: null, conf: null, branchId: '', stationId: '', err: '' }),
    computed: {
      branches() { return (this.conf && this.conf.branches) || []; },
      // أزرار الأفعال لا تظهر إلا بعد معرفة صلاحية الجلسة التي فتحت النافذة
      canAct() { return !!(this.conf && this.conf.canAct !== false); }
    },
    methods: {
      t(s) { return E.t(s); },
      msg(r) { return (r && r.error && (r.error.message || r.error.code)) || 'تعذر تحميل حالة الطلبات'; },
      async load() {
        const r = await K.state();
        if (!r) return;
        if (!r.ok) { this.err = this.msg(r); return; }
        this.st = r.data; this.err = '';
      },
      // الحالة تدفعها الخلفية عند أي تغيير (طلب جديد أو تحضير أو دفع أو إلغاء)
      onState(r) { if (r && r.ok) { this.st = r.data; this.err = ''; } else this.err = this.msg(r); },
      async act(a) {
        const r = await K.act(a.kind, { order_id: a.order_id, item_ids: a.item_ids });
        if (!r || !r.ok) { this.flash(this.msg(r)); return; }
        await this.load();
      },
      async filt(f) {
        if ('branch_id' in f) this.branchId = f.branch_id;
        if ('station_id' in f) this.stationId = f.station_id;
        await K.filter(f); // الخلفية تحفظ الاختيار لهذه النافذة وتدفع الحالة الجديدة
      },
      // خطأ فعل (تعارض حالة أو انتهت صلاحية): يظهر فوق اللوح ثم تُقرأ الحالة من جديد
      flash(m) { this.err = m; clearTimeout(this._fl); this._fl = setTimeout(() => { this.load(); }, 3500); }
    },
    // الصفحة المستقلة بلا قالب في DOM: اللوح هو جذرها (يعرض التحميل حتى تصل حالته الأولى)
    template: `<kds-board :st="st" :branches="branches" :branch-id="branchId" :station-id="stationId" :can-act="canAct" :err="err" @act="act" @filter="filt"></kds-board>`,
    mounted() {
      K.onState((r) => this.onState(r));
      K.conf().then((r) => {
        if (!r || !r.ok) return;
        this.conf = r.data; this.branchId = r.data.branch_id || '';
        if (r.data.lang) { E.S.lang = r.data.lang; document.documentElement.lang = r.data.lang; }
      });
      this.load();
      this._timer = setInterval(() => { this.load(); }, 10000);
    },
    beforeUnmount() { clearInterval(this._timer); }
  });
  app.component('kds-board', E.ui['kds-board']);
  app.config.globalProperties.t = (s) => E.t(s);
  app.config.errorHandler = (e) => { console.error('[kds] خطأ في الواجهة:', e && e.message); };
  app.mount('#p-erp');
})();

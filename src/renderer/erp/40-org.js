// الفروع والمستخدمون: الفروع مواقع مشتركة بين أقسام المهن (لكل قسمٍ كل الفروع)
// ولم يعد لفرع مهنة. ولكل مستخدم من مستخدمي الشركة (الذين في البرنامج) دور
// وفروع وحد خصم داخل ERP.
(function () {
  const E = window.PQERP;
  E.screens = E.screens || {};
  const HOST_ROLE = { manager: 'مسؤول', supervisor: 'مشرف', employee: 'موظف', viewer: 'مشاهدة' };
  E.screens.org = {
    data: () => ({ sub: 'branches', rows: [], users: null, b: null, u: null }),
    computed: {
      canB() { return E.can().branches; },
      allB() { return !!(this.u && this.u.branches.indexOf('*') >= 0); },
      roleNote() {
        if (!this.u) return '';
        return { owner: 'كل شيء: البيع والإلغاء والتقارير والإعدادات والمستخدمون والفروع', manager: 'مثل المالك',
          branchmgr: 'فروعه فقط: المخزون والمشتريات والتحويلات والجرد والوردية وتقارير فرعه والبيع — ويوافق على عمليات الكاشير في فرعه. بلا مستخدمين ولا فروع ولا إعدادات',
          accountant: 'الأصناف والمخزون والمشتريات والتحويلات والجرد والمصروفات والتقارير — دون كاشير',
          cashier: 'البيع والتحصيل وتعليق السلة وورديته. الخصم فوق حده والإلغاء والمرتجع تُنفَّذ بموافقة مدير (برمز دخوله) وتُسجَّل باسمه',
          kitchen: 'شاشة طلبات المطبخ فقط: يرى الطلبات ويغير حالتها (بدء التحضير · جاهز · مُسلَّم)',
          viewer: 'قراءة كل شيء بلا تعديل' }[this.u.role] || '';
      }
    },
    // مستخدمو البرنامج قد يُضافون أو يُعدَّلون في البرنامج والقسم مفتوح: تُعاد قراءتهم عند كل عودة إلى القسم
    watch: { 'E.bus.show'() { this.load(); } },
    mounted() { this.load(); },
    methods: {
      async load() {
        const r = await E.run(() => E.call('branches.list'));
        this.rows = (r && r.rows) || [];
        if (E.view('users')) this.users = await E.run(() => E.call('users.list'));
      },
      editB(row) { this.b = row ? Object.assign({}, row, { attrs: Object.assign({}, row.attrs || {}) }) : { code: '', name: '', address: '', phone: '', manager_name: '', active: 1, attrs: {} }; },
      async saveB() {
        await E.run(async () => {
          await E.call('branches.save', this.b);
          E.toast(this.b.id ? 'تم تعديل الفرع' : 'تمت إضافة الفرع');
          this.b = null;
          await E.refreshBranches();
          this.load();
        });
      },
      async delB(row) {
        if (!(await E.confirm('حذف الفرع «' + row.name + '»؟ لا يُحذف فرع له حركات مخزون أو مبيعات — أوقفه بدل حذفه.', 'حذف فرع', 'حذف'))) return;
        await E.run(async () => { await E.call('branches.remove', { id: row.id }); E.toast('حُذف الفرع'); await E.refreshBranches(); this.load(); });
      },
      editU(row) {
        this.u = { user_id: row.user_id, name: row.name, role: row.role || 'cashier', branches: (row.branches || ['*']).slice(), max_discount: row.max_discount || 0, orphan: !!row.orphan };
      },
      setAll(v) { this.u.branches = v ? ['*'] : []; },
      togB(id) { const a = this.u.branches.filter(x => x !== '*'); const i = a.indexOf(id); if (i >= 0) a.splice(i, 1); else a.push(id); this.u.branches = a; },
      async saveU() {
        await E.run(async () => {
          await E.call('users.save', { user_id: this.u.user_id, role: this.u.role, branches: this.u.branches, max_discount: this.u.max_discount });
          E.toast('تم حفظ دور المستخدم');
          this.u = null; this.load();
        });
      },
      async delU(row) {
        if (!(await E.confirm('إزالة دور «' + (row.roleLabel || row.role) + '» من ' + row.name + '؟', 'إزالة الدور', 'إزالة'))) return;
        await E.run(async () => { await E.call('users.remove', { user_id: row.user_id }); E.toast('أُزيح الدور'); this.u = null; this.load(); });
      },
      hostRole(r) { return HOST_ROLE[r] || r || '—'; }
    },
    template: `<div>
      <div class="pqe-sub"><button :class="{ on: sub === 'branches' }" @click="sub = 'branches'">{{ t('الفروع') }}</button><button v-if="users" :class="{ on: sub === 'users' }" @click="sub = 'users'">{{ t('المستخدمون والأدوار') }}</button></div>

      <template v-if="sub === 'branches'">
        <div class="pqe-bar"><span class="muted sm">{{ rows.length }} {{ t('فرع') }}</span><span class="grow"></span><button class="qb p" v-if="canB" @click="editB(null)"><i class="fas fa-plus"></i> {{ t('إضافة فرع') }}</button></div>
        <div class="tbw"><table class="qt"><thead><tr><th>{{ t('الكود') }}</th><th>{{ t('الفرع') }}</th><th>{{ t('مدير الفرع') }}</th><th>{{ t('الهاتف') }}</th><th>{{ t('الحالة') }}</th><th v-if="canB"></th></tr></thead>
          <tbody><tr v-for="b in rows" :key="b.id"><td class="n muted">{{ b.code }}</td><td class="b">{{ b.name }}<div class="muted sm" style="font-weight:400">{{ b.address }}</div></td>
            <td>{{ b.manager_name }}</td><td class="n">{{ b.phone }}</td><td><span class="tag" :class="b.active ? 'ok' : 'bad'">{{ b.active ? t('يعمل') : t('موقوف') }}</span></td>
            <td class="now" v-if="canB"><button class="qb xs" @click="editB(b)">{{ t('تعديل') }}</button> <button class="qb xs d" @click="delB(b)">{{ t('حذف') }}</button></td></tr></tbody></table>
          <ui-empty v-if="!rows.length"></ui-empty></div>
      </template>

      <template v-else-if="users">
        <div class="note" style="margin-bottom:8px">{{ t('المستخدمون هم مستخدمو الشركة في البرنامج — هنا يُحدَّد دور كل منهم داخل ERP وفروعه وحد خصمه.') }}</div>
        <div class="tbw"><table class="qt"><thead><tr><th>{{ t('المستخدم') }}</th><th>{{ t('دور البرنامج') }}</th><th>{{ t('دور ERP') }}</th><th>{{ t('الفروع') }}</th><th>{{ t('حد الخصم') }}</th><th v-if="canB"></th></tr></thead>
          <tbody><tr v-for="u in users.rows" :key="u.user_id" :class="{ off: !u.active }"><td class="b">{{ u.name }} <span class="muted sm">{{ u.username }}</span><span class="tag mid" v-if="u.user_id === users.current" style="margin-right:6px">{{ t('أنت') }}</span></td>
            <td>{{ hostRole(u.hostRole) }}</td><td><span class="tag" :class="u.role ? 'ok' : 'mid'">{{ t(u.roleLabel) }}</span></td>
            <td class="sm">{{ !u.role || !u.branches || u.branches.indexOf('*') >= 0 ? t('كل الفروع') : u.branches.map(id => (rows.find(b => b.id === id) || {}).name || id).join('، ') }}</td>
            <td class="n">{{ u.role ? u.max_discount + '%' : '—' }}</td>
            <td class="now" v-if="canB"><button class="qb xs" @click="editU(u)">{{ u.role ? t('تعديل الدور') : t('تخصيص دور') }}</button> <button class="qb xs d" v-if="u.role" @click="delU(u)">{{ t('إزالة') }}</button></td></tr></tbody></table></div>
      </template>

      <ui-modal v-if="b" :title="b.id ? t('تعديل فرع') : t('إضافة فرع')" width="560px" @close="b = null">
        <div class="fm"><div class="row">
          <div class="c4"><label class="qk">{{ t('الكود') }}</label><input class="qi" v-model="b.code" maxlength="20"></div>
          <div class="c8"><label class="qk">{{ t('اسم الفرع') }} <b>*</b></label><input class="qi" v-model="b.name" maxlength="120" @keyup.enter="saveB"></div>
          <div class="c12"><div class="note" style="margin-top:2px">{{ t('الفرع موقع مشترك يظهر في كل الأقسام (المهن) — الأقسام تُدار من إعدادات ERP.') }}</div></div>
          <div class="c6"><label class="qk">{{ t('مدير الفرع') }}</label><input class="qi" v-model="b.manager_name" maxlength="120"></div>
          <div class="c6"><label class="qk">{{ t('الهاتف') }}</label><input class="qi" v-model="b.phone" maxlength="60"></div>
          <div class="c12"><label class="qk">{{ t('العنوان') }}</label><input class="qi" v-model="b.address" maxlength="300"></div>
          <div class="c12"><label class="qck" style="margin-top:4px"><input type="checkbox" v-model="b.active" :true-value="1" :false-value="0">{{ t('الفرع يعمل') }}</label></div>
        </div></div>
        <template #f><button class="qb p" @click="saveB"><i class="fas fa-check"></i> {{ t('حفظ') }}</button><button class="qb" @click="b = null">{{ t('إلغاء') }}</button></template>
      </ui-modal>

      <ui-modal v-if="u" :title="t('دور المستخدم في ERP')" width="520px" @close="u = null">
        <div class="fm"><div class="row">
          <div class="c12"><b>{{ u.name }}</b></div>
          <div class="c12"><label class="qk">{{ t('الدور') }}</label><select class="qi" v-model="u.role"><option v-for="(l, k) in users.roles" :key="k" :value="k">{{ t(l) }}</option></select>
            <div class="note">{{ t(roleNote) }}</div></div>
          <div class="c12"><label class="qk">{{ t('الفروع التي يعمل عليها') }}</label>
            <div class="gap"><label class="qck"><input type="checkbox" :checked="allB" @change="setAll($event.target.checked)">{{ t('كل الفروع') }}</label></div>
            <div class="gap" style="margin-top:6px" v-if="!allB"><label class="qck" v-for="b in rows" :key="b.id"><input type="checkbox" :checked="u.branches.indexOf(b.id) >= 0" @change="togB(b.id)">{{ b.name }}</label></div></div>
          <div class="c12" v-if="u.role !== 'owner' && u.role !== 'manager'"><label class="qk">{{ t('أقصى خصم مسوح به') }} (%)</label><input class="qi" type="number" min="0" max="100" v-model.number="u.max_discount"></div>
          <div class="c12" v-if="u.role === 'branchmgr' || u.role === 'cashier'"><div class="note">{{ t('الموافقة على عمليات الكاشير (خصم فوق الحد · إلغاء · مرتجع · إلغاء طلب) تتم برمز دخول المدير في البرنامج — المالك والمدير ومدير الفرع من يحق لها، وشرطها أن يكون له رمز دخول.') }}</div></div>
        </div></div>
        <template #f><button class="qb p" @click="saveU"><i class="fas fa-check"></i> {{ t('حفظ') }}</button><button class="qb d" v-if="u.role && !u.orphan" @click="delU(u)">{{ t('إزالة الدور') }}</button><button class="qb" @click="u = null">{{ t('إلغاء') }}</button></template>
      </ui-modal>
    </div>`
  };
})();

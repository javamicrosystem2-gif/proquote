-- ============================================================
-- نظام ERP — الترحيل 001: المخطط الأولي (ملف مستقل لكل شركة c<id>.erp.db)
-- اصطلاح موحد: id (UUID) و at و by في كل جدول، وdeleted_at للمسح اللطيف.
-- سجلات الحركة (مبيعات · مخزون · نقد · شراء) إلحاقية: تحمل device_id و seq
-- ولا تُعدل — فهي قابلة للمزامنة بين الأجهزة لاحقاً بلا تعارض.
-- لا يُعدَّل هذا الملف بعد صدوره؛ كل إضافة لاحقة ملف ترحيل جديد 002_…sql
-- ============================================================

-- معلومات القاعدة نفسها (رقم المخطط ومعرّف الجهاز) وإعدادات النظام
CREATE TABLE erp_meta (
  key TEXT PRIMARY KEY,
  value TEXT
);
CREATE TABLE erp_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- الفروع: لكل فرع مهنته من سجل المهن — والأعلام تُشكّل شاشاته
CREATE TABLE branches (
  id TEXT PRIMARY KEY,
  code TEXT,
  name TEXT NOT NULL,
  business_type TEXT NOT NULL,
  address TEXT,
  phone TEXT,
  manager_name TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  attrs TEXT,
  at INTEGER NOT NULL,
  by TEXT,
  deleted_at INTEGER
);

-- أدوار مستخدمي الشركة داخل ERP (المستخدمون أنفسهم في بيانات الشركة العامة — قراءة فقط)
CREATE TABLE erp_users (
  user_id TEXT PRIMARY KEY,
  role TEXT NOT NULL,
  branches TEXT NOT NULL DEFAULT '["*"]',
  max_discount REAL NOT NULL DEFAULT 0,
  at INTEGER NOT NULL,
  by TEXT
);

-- الأصناف: دليل مشترك لكل الفروع (المخزون لكل فرع على حدة)
CREATE TABLE categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  parent_id TEXT REFERENCES categories(id),
  sort INTEGER NOT NULL DEFAULT 0,
  at INTEGER NOT NULL,
  by TEXT,
  deleted_at INTEGER
);
CREATE TABLE products (
  id TEXT PRIMARY KEY,
  sku TEXT,
  name TEXT NOT NULL,
  barcode TEXT,
  category_id TEXT REFERENCES categories(id),
  business_type TEXT,
  unit TEXT NOT NULL DEFAULT 'قطعة',
  cost REAL NOT NULL DEFAULT 0,
  price REAL NOT NULL DEFAULT 0,
  tax_rate REAL NOT NULL DEFAULT 0,
  track_stock INTEGER NOT NULL DEFAULT 1,
  min_stock REAL NOT NULL DEFAULT 0,
  use_batches INTEGER NOT NULL DEFAULT 0,
  sell_by INTEGER NOT NULL DEFAULT 1,
  attrs TEXT,
  image TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0,
  at INTEGER NOT NULL,
  by TEXT,
  updated_at INTEGER,
  deleted_at INTEGER
);
CREATE UNIQUE INDEX products_sku ON products(sku) WHERE sku IS NOT NULL AND sku <> '' AND deleted_at IS NULL;

CREATE TABLE product_barcodes (
  product_id TEXT NOT NULL REFERENCES products(id),
  barcode TEXT NOT NULL,
  unit TEXT,
  PRIMARY KEY (product_id, barcode)
);
CREATE UNIQUE INDEX product_barcodes_barcode ON product_barcodes(barcode);

CREATE TABLE product_units (
  product_id TEXT NOT NULL REFERENCES products(id),
  name TEXT NOT NULL,
  factor REAL NOT NULL,
  price REAL,
  PRIMARY KEY (product_id, name)
);

-- التشغيلات: تعريف عام (رقم التشغيلة وتاريخ صلاحيته) والكميات في حركات المخزون لكل فرع
CREATE TABLE batches (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products(id),
  batch_no TEXT,
  expiry_date TEXT,
  at INTEGER NOT NULL,
  by TEXT
);
CREATE INDEX batches_product ON batches(product_id, expiry_date);

-- حركات المخزون: الرصيد = مجموع الكميات — لا عمود رصيد يُعدل
CREATE TABLE stock_moves (
  id TEXT PRIMARY KEY,
  seq INTEGER,
  device_id TEXT,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  product_id TEXT NOT NULL REFERENCES products(id),
  batch_id TEXT REFERENCES batches(id),
  qty REAL NOT NULL,
  cost REAL NOT NULL DEFAULT 0,
  reason TEXT NOT NULL,
  ref_type TEXT,
  ref_id TEXT,
  note TEXT,
  at INTEGER NOT NULL,
  by TEXT
);
CREATE INDEX sm_branch_product ON stock_moves(branch_id, product_id);
CREATE INDEX sm_product ON stock_moves(product_id);
CREATE INDEX sm_ref ON stock_moves(ref_type, ref_id);
CREATE INDEX sm_at ON stock_moves(at);

-- المشتريات والموردون
CREATE TABLE suppliers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT,
  address TEXT,
  tax_number TEXT,
  note TEXT,
  at INTEGER NOT NULL,
  by TEXT,
  deleted_at INTEGER
);
CREATE TABLE purchases (
  id TEXT PRIMARY KEY,
  number TEXT NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  supplier_id TEXT REFERENCES suppliers(id),
  date TEXT NOT NULL,
  subtotal REAL NOT NULL DEFAULT 0,
  discount REAL NOT NULL DEFAULT 0,
  tax REAL NOT NULL DEFAULT 0,
  total REAL NOT NULL DEFAULT 0,
  paid REAL NOT NULL DEFAULT 0,
  note TEXT,
  at INTEGER NOT NULL,
  by TEXT,
  void_at INTEGER,
  void_by TEXT,
  void_reason TEXT
);
CREATE INDEX purchases_branch ON purchases(branch_id, date);
CREATE TABLE purchase_items (
  id TEXT PRIMARY KEY,
  purchase_id TEXT NOT NULL REFERENCES purchases(id),
  product_id TEXT NOT NULL REFERENCES products(id),
  qty REAL NOT NULL,
  cost REAL NOT NULL DEFAULT 0,
  batch_id TEXT REFERENCES batches(id),
  line_total REAL NOT NULL DEFAULT 0
);
CREATE INDEX purchase_items_purchase ON purchase_items(purchase_id);
CREATE TABLE supplier_payments (
  id TEXT PRIMARY KEY,
  supplier_id TEXT NOT NULL REFERENCES suppliers(id),
  branch_id TEXT,
  purchase_id TEXT,
  amount REAL NOT NULL,
  date TEXT NOT NULL,
  method TEXT NOT NULL DEFAULT 'cash',
  note TEXT,
  at INTEGER NOT NULL,
  by TEXT
);
CREATE INDEX sp_supplier ON supplier_payments(supplier_id);

-- التحويلات بين الفروع والجرد
CREATE TABLE transfers (
  id TEXT PRIMARY KEY,
  number TEXT NOT NULL,
  from_branch TEXT NOT NULL REFERENCES branches(id),
  to_branch TEXT NOT NULL REFERENCES branches(id),
  status TEXT NOT NULL,
  note TEXT,
  at INTEGER NOT NULL,
  by TEXT,
  received_at INTEGER,
  received_by TEXT
);
CREATE TABLE transfer_items (
  id TEXT PRIMARY KEY,
  transfer_id TEXT NOT NULL REFERENCES transfers(id),
  product_id TEXT NOT NULL REFERENCES products(id),
  batch_id TEXT REFERENCES batches(id),
  qty REAL NOT NULL
);
CREATE TABLE stock_counts (
  id TEXT PRIMARY KEY,
  number TEXT NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  status TEXT NOT NULL,
  note TEXT,
  at INTEGER NOT NULL,
  by TEXT,
  applied_at INTEGER
);
CREATE TABLE stock_count_items (
  id TEXT PRIMARY KEY,
  count_id TEXT NOT NULL REFERENCES stock_counts(id),
  product_id TEXT NOT NULL REFERENCES products(id),
  batch_id TEXT REFERENCES batches(id),
  system_qty REAL NOT NULL DEFAULT 0,
  counted_qty REAL
);

-- العملاء ورصيدهم
CREATE TABLE customers (
  id TEXT PRIMARY KEY,
  code TEXT,
  name TEXT NOT NULL,
  phone TEXT,
  email TEXT,
  address TEXT,
  tax_number TEXT,
  attrs TEXT,
  note TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  at INTEGER NOT NULL,
  by TEXT,
  updated_at INTEGER,
  deleted_at INTEGER
);
CREATE TABLE customer_ledger (
  id TEXT PRIMARY KEY,
  seq INTEGER,
  device_id TEXT,
  customer_id TEXT NOT NULL REFERENCES customers(id),
  branch_id TEXT,
  kind TEXT NOT NULL,
  ref_type TEXT,
  ref_id TEXT,
  debit REAL NOT NULL DEFAULT 0,
  credit REAL NOT NULL DEFAULT 0,
  note TEXT,
  at INTEGER NOT NULL,
  by TEXT
);
CREATE INDEX cl_customer ON customer_ledger(customer_id, at);

-- المبيعات والكاشير
CREATE TABLE sales (
  id TEXT PRIMARY KEY,
  number TEXT,
  seq INTEGER,
  device_id TEXT,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  shift_id TEXT,
  user_id TEXT,
  customer_id TEXT REFERENCES customers(id),
  type TEXT NOT NULL DEFAULT 'sale',
  status TEXT NOT NULL DEFAULT 'paid',
  attrs TEXT,
  subtotal REAL NOT NULL DEFAULT 0,
  discount REAL NOT NULL DEFAULT 0,
  tax REAL NOT NULL DEFAULT 0,
  total REAL NOT NULL DEFAULT 0,
  paid REAL NOT NULL DEFAULT 0,
  change REAL NOT NULL DEFAULT 0,
  note TEXT,
  at INTEGER NOT NULL,
  by TEXT,
  void_at INTEGER,
  void_by TEXT,
  void_reason TEXT,
  ref_sale_id TEXT
);
CREATE INDEX sales_branch_at ON sales(branch_id, at);
CREATE INDEX sales_status ON sales(status);
CREATE INDEX sales_customer ON sales(customer_id);
CREATE TABLE sale_items (
  id TEXT PRIMARY KEY,
  sale_id TEXT NOT NULL REFERENCES sales(id),
  product_id TEXT,
  name TEXT NOT NULL,
  qty REAL NOT NULL,
  qty_base REAL NOT NULL DEFAULT 0,
  unit TEXT,
  unit_price REAL NOT NULL DEFAULT 0,
  cost REAL NOT NULL DEFAULT 0,
  discount REAL NOT NULL DEFAULT 0,
  tax REAL NOT NULL DEFAULT 0,
  line_total REAL NOT NULL DEFAULT 0,
  batch_id TEXT,
  attrs TEXT
);
CREATE INDEX sale_items_sale ON sale_items(sale_id);
CREATE INDEX sale_items_product ON sale_items(product_id);
CREATE TABLE sale_payments (
  id TEXT PRIMARY KEY,
  sale_id TEXT NOT NULL REFERENCES sales(id),
  method TEXT NOT NULL,
  amount REAL NOT NULL,
  reference TEXT
);
CREATE INDEX sale_payments_sale ON sale_payments(sale_id);

-- الورديات وحركات النقدية
CREATE TABLE shifts (
  id TEXT PRIMARY KEY,
  number TEXT NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  device_id TEXT,
  user_id TEXT,
  opening_float REAL NOT NULL DEFAULT 0,
  opened_at INTEGER NOT NULL,
  closed_at INTEGER,
  counted_cash REAL,
  expected_cash REAL,
  status TEXT NOT NULL,
  note TEXT,
  close_note TEXT
);
CREATE INDEX shifts_branch ON shifts(branch_id, opened_at);
CREATE TABLE cash_moves (
  id TEXT PRIMARY KEY,
  seq INTEGER,
  device_id TEXT,
  shift_id TEXT NOT NULL REFERENCES shifts(id),
  branch_id TEXT NOT NULL,
  type TEXT NOT NULL,
  amount REAL NOT NULL,
  reason TEXT,
  at INTEGER NOT NULL,
  by TEXT
);

-- المصروفات
CREATE TABLE expense_categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  at INTEGER NOT NULL,
  by TEXT
);
CREATE TABLE expenses (
  id TEXT PRIMARY KEY,
  branch_id TEXT REFERENCES branches(id),
  category_id TEXT REFERENCES expense_categories(id),
  amount REAL NOT NULL,
  date TEXT NOT NULL,
  note TEXT,
  image TEXT,
  at INTEGER NOT NULL,
  by TEXT,
  deleted_at INTEGER
);
CREATE INDEX expenses_date ON expenses(date);

-- التشغيل: العدادات وطابور المزامنة (جاهز لمرحلة الأجهزة المتعددة) وسجل التدقيق
CREATE TABLE counters (
  name TEXT PRIMARY KEY,
  value INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE outbox (
  id TEXT PRIMARY KEY,
  device_id TEXT,
  seq INTEGER,
  entity TEXT NOT NULL,
  row_id TEXT NOT NULL,
  op TEXT NOT NULL,
  payload TEXT,
  at INTEGER NOT NULL,
  synced_at INTEGER
);
CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  by TEXT,
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT,
  detail TEXT
);

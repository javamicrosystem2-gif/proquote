-- ============================================================
-- نظام ERP — الترحيل 003: نظام المطاعم
-- أقسام المطبخ · الطاولات والطلبات · المنيو (أحجام وإضافات ووجبات مجمعة)
-- الوصفات والمكونات · أوامر الشراء · الهالك · موافقات المدير · الفاتورة الإلكترونية
-- إضافات فقط: لا يُمس جدول قائم إلا بإضافة أعمدة، فلا يتغير أمام مستخدم القديم شيء.
-- ============================================================

-- نوع الصنف: sold يُباع كما هو · made يُحضَّر من وصفة (تُخصم مكوناته لا هو) · ingredient مكوّن خام.
-- والكود الإلكتروني للصنف (EGS عند مصلحة الضرائب) للفاتورة الإلكترونية.
ALTER TABLE products ADD COLUMN kind TEXT;
ALTER TABLE products ADD COLUMN einvoice_code TEXT;

-- قسم المطبخ الذي تُرسل إليه طلبات أصناف هذا التصنيف
ALTER TABLE categories ADD COLUMN station_id TEXT;

-- أسطر الفاتورة: الحجم والإضافات وسطر الطلب الذي خرجت منه
ALTER TABLE sale_items ADD COLUMN size_id TEXT;
ALTER TABLE sale_items ADD COLUMN addons TEXT;
ALTER TABLE sale_items ADD COLUMN order_item_id TEXT;

-- الفاتورة: طلب المطعم الذي دفعت عنه ورسوم التوصيل والموافقة التي أُجيزت بها
ALTER TABLE sales ADD COLUMN order_id TEXT;
ALTER TABLE sales ADD COLUMN order_type TEXT;
ALTER TABLE sales ADD COLUMN table_id TEXT;
ALTER TABLE sales ADD COLUMN delivery_fee REAL NOT NULL DEFAULT 0;
ALTER TABLE sales ADD COLUMN approval_id TEXT;

-- أسطر الشراء: وحدة الشراء التي استُلم بها السطر (كيس 50 كجم) وسطر أمر الشراء الذي جاء منه
ALTER TABLE purchase_items ADD COLUMN unit TEXT;
ALTER TABLE purchase_items ADD COLUMN po_item_id TEXT;

-- أقسام المطبخ (مشوي · مقبلات · مشروبات…) — مشتركة بين أقسام المهن ذات الطاولات
CREATE TABLE stations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0,
  at INTEGER NOT NULL,
  by TEXT,
  deleted_at INTEGER
);

-- مناطق الطاولات (صالة · تراس · خارجي) والطاولات داخلها — لكل فرع
CREATE TABLE areas (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  name TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0,
  at INTEGER NOT NULL,
  by TEXT,
  deleted_at INTEGER
);
CREATE TABLE tables (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  area_id TEXT REFERENCES areas(id),
  name TEXT NOT NULL,
  seats INTEGER NOT NULL DEFAULT 0,
  sort INTEGER NOT NULL DEFAULT 0,
  at INTEGER NOT NULL,
  by TEXT,
  deleted_at INTEGER
);
CREATE INDEX tables_branch ON tables(branch_id, deleted_at);

-- المنيو: أحجام الصنف وإضافاته (الإضافة بلا صنف عامة للجميع) والوجبات المجمعة بمجموعاتها
CREATE TABLE product_sizes (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products(id),
  name TEXT NOT NULL,
  price REAL NOT NULL DEFAULT 0,
  sort INTEGER NOT NULL DEFAULT 0,
  at INTEGER NOT NULL,
  by TEXT,
  deleted_at INTEGER
);
CREATE TABLE product_addons (
  id TEXT PRIMARY KEY,
  product_id TEXT REFERENCES products(id),
  name TEXT NOT NULL,
  price REAL NOT NULL DEFAULT 0,
  sort INTEGER NOT NULL DEFAULT 0,
  at INTEGER NOT NULL,
  by TEXT,
  deleted_at INTEGER
);
CREATE TABLE combo_groups (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products(id),
  name TEXT NOT NULL,
  pick_min INTEGER NOT NULL DEFAULT 1,
  pick_max INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0,
  at INTEGER NOT NULL,
  by TEXT,
  deleted_at INTEGER
);
CREATE TABLE combo_items (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES combo_groups(id),
  product_id TEXT NOT NULL REFERENCES products(id),
  size_id TEXT,
  qty REAL NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0
);

-- الوصفات: لكل صنف، ولكل حجم من أحجامها، ولكل إضافة — وكل وصفة أسطر من المكونات.
-- الصنف ذو الوصفة تُخصم مكوناته مع البيع ولا يُخصم هو من مخزونه.
CREATE TABLE recipes (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products(id),
  size_id TEXT,
  addon_id TEXT,
  branch_id TEXT,
  note TEXT,
  at INTEGER NOT NULL,
  by TEXT,
  deleted_at INTEGER
);
CREATE UNIQUE INDEX recipes_owner ON recipes(product_id, COALESCE(size_id, ''), COALESCE(addon_id, ''), COALESCE(branch_id, '')) WHERE deleted_at IS NULL;
CREATE TABLE recipe_lines (
  id TEXT PRIMARY KEY,
  recipe_id TEXT NOT NULL REFERENCES recipes(id),
  line INTEGER NOT NULL DEFAULT 0,
  ingredient_id TEXT NOT NULL REFERENCES products(id),
  qty REAL NOT NULL,
  unit TEXT,
  at INTEGER NOT NULL,
  by TEXT
);
CREATE INDEX recipe_lines_recipe ON recipe_lines(recipe_id);

-- طلبات المطعم: صالة (بطاولة) · سفري · توصيل — من فتحها حتى دفعها أو إلغائها
CREATE TABLE orders (
  id TEXT PRIMARY KEY,
  number TEXT,
  seq INTEGER,
  device_id TEXT,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  type TEXT NOT NULL,
  table_id TEXT REFERENCES tables(id),
  status TEXT NOT NULL,
  persons INTEGER,
  customer_id TEXT REFERENCES customers(id),
  customer_name TEXT,
  customer_phone TEXT,
  address TEXT,
  user_id TEXT,
  note TEXT,
  delivery_fee REAL NOT NULL DEFAULT 0,
  total REAL NOT NULL DEFAULT 0,
  opened_at INTEGER NOT NULL,
  sent_at INTEGER,
  ready_at INTEGER,
  paid_at INTEGER,
  sale_id TEXT,
  cancel_reason TEXT,
  cancelled_by TEXT,
  cancelled_at INTEGER,
  business_type TEXT
);
CREATE INDEX orders_branch_status ON orders(branch_id, status);
CREATE TABLE order_items (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id),
  line INTEGER NOT NULL,
  product_id TEXT NOT NULL REFERENCES products(id),
  name TEXT NOT NULL,
  size_id TEXT,
  qty REAL NOT NULL DEFAULT 1,
  unit_price REAL NOT NULL DEFAULT 0,
  addons TEXT,
  combo TEXT,
  note TEXT,
  station_id TEXT,
  status TEXT NOT NULL DEFAULT 'new',
  discount REAL NOT NULL DEFAULT 0,
  sale_id TEXT,
  cancel_reason TEXT,
  cancelled_at INTEGER,
  at INTEGER NOT NULL,
  by TEXT
);
CREATE INDEX order_items_order ON order_items(order_id);
CREATE INDEX order_items_status ON order_items(status);

-- أوامر الشراء: من نواقص المخزون أو يدوياً — والاستلام منها ينشئ فاتورة الشراء
CREATE TABLE purchase_orders (
  id TEXT PRIMARY KEY,
  number TEXT NOT NULL,
  seq INTEGER,
  device_id TEXT,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  supplier_id TEXT REFERENCES suppliers(id),
  status TEXT NOT NULL,
  expected_date TEXT,
  note TEXT,
  at INTEGER NOT NULL,
  by TEXT,
  sent_at INTEGER,
  closed_at INTEGER,
  cancel_reason TEXT
);
CREATE TABLE purchase_order_items (
  id TEXT PRIMARY KEY,
  po_id TEXT NOT NULL REFERENCES purchase_orders(id),
  product_id TEXT NOT NULL REFERENCES products(id),
  unit TEXT,
  qty REAL NOT NULL,
  qty_base REAL NOT NULL,
  cost REAL NOT NULL DEFAULT 0,
  received_base REAL NOT NULL DEFAULT 0
);
CREATE INDEX purchase_order_items_po ON purchase_order_items(po_id);

-- الهالك مع سببه: حركة مخزون سالبة بقيمتها بالتكلفة
CREATE TABLE wastes (
  id TEXT PRIMARY KEY,
  number TEXT NOT NULL,
  seq INTEGER,
  device_id TEXT,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  reason TEXT NOT NULL,
  note TEXT,
  cost_total REAL NOT NULL DEFAULT 0,
  at INTEGER NOT NULL,
  by TEXT
);
CREATE TABLE waste_lines (
  id TEXT PRIMARY KEY,
  waste_id TEXT NOT NULL REFERENCES wastes(id),
  product_id TEXT NOT NULL REFERENCES products(id),
  qty REAL NOT NULL,
  cost REAL NOT NULL DEFAULT 0,
  batch_id TEXT
);
CREATE INDEX waste_lines_waste ON waste_lines(waste_id);

-- موافقات المدير: من طلب (الكاشير) ومن وافق (برمز دخوله) وعن أي عملية وبأي مبلغ — والرمز نفسه لا يُخزن
CREATE TABLE approvals (
  id TEXT PRIMARY KEY,
  seq INTEGER,
  device_id TEXT,
  branch_id TEXT,
  action TEXT NOT NULL,
  amount REAL,
  reason TEXT,
  requested_by TEXT,
  approved_by TEXT,
  at INTEGER NOT NULL,
  used_at INTEGER,
  ref_type TEXT,
  ref_id TEXT
);

-- الفاتورة الضريبية الإلكترونية لكل بيع: الرقم التعريفي والتسلسلي ورمز QR، وطابور الإرسال
CREATE TABLE einvoices (
  id TEXT PRIMARY KEY,
  seq INTEGER,
  device_id TEXT,
  sale_id TEXT NOT NULL,
  authority TEXT NOT NULL,
  uuid TEXT NOT NULL,
  icv INTEGER NOT NULL,
  irn TEXT,
  issued_at TEXT NOT NULL,
  total REAL NOT NULL,
  vat REAL NOT NULL,
  qr TEXT NOT NULL,
  status TEXT NOT NULL,
  document TEXT,
  response TEXT,
  tries INTEGER NOT NULL DEFAULT 0,
  last_try_at INTEGER,
  at INTEGER NOT NULL,
  by TEXT
);
CREATE INDEX einvoices_sale ON einvoices(sale_id);
CREATE INDEX einvoices_status ON einvoices(status);

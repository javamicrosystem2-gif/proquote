-- المهن أقسام من الدرجة الأولى: كل مهنة مفعّلة في نظام ERP قسم مستقل بأدواتها وحقولها.
-- تُختار عند أول استخدام وتُدار من إعدادات ERP؛ تمكينها من البيانات القائمة يتم
-- برمجياً عند فتح القاعدة (professions.js) لا في هذا الملف.
CREATE TABLE professions (
  id TEXT PRIMARY KEY,
  pos INTEGER NOT NULL DEFAULT 10,
  active INTEGER NOT NULL DEFAULT 1,
  at INTEGER NOT NULL,
  by TEXT
);

-- الفاتورة تعرف قسمها (أسماء مستنداتها وتقاريرها) بدل نوع الفرع — الفروع مواقع مشتركة بين الأقسام
ALTER TABLE sales ADD COLUMN business_type TEXT;

-- التصنيفات تخص قسمها فلا تختلط أقسمة قسم بآخر
ALTER TABLE categories ADD COLUMN business_type TEXT;

-- العملاء من قسمهم (حقولهم الإضافية وملفهم من مهنة القسم)
ALTER TABLE customers ADD COLUMN business_type TEXT;

// Stock2sure — MVP server (Express + SQLite)
// Stock rules (no negative stock, movement history, dashboard totals) are enforced here,
// inside database transactions, so the UI can never bypass them.
const express = require('express');
const cookieParser = require('cookie-parser');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');

const PORT = process.env.PORT || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const SESSION_DAYS = 30;
const PLAN_LIMITS = { starter: 50, growth: Infinity };
const DEMO_EMAIL = 'yel-demo@stock2sure.app';
const DEMO_PASSWORD = 'YELDemo2026';

fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new Database(path.join(DATA_DIR, 'stock2sure.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_name TEXT NOT NULL,
  owner_name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT '$',
  plan TEXT NOT NULL DEFAULT 'starter',
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'General',
  sku TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  purchase_cost REAL NOT NULL DEFAULT 0 CHECK (purchase_cost >= 0),
  selling_price REAL NOT NULL DEFAULT 0 CHECK (selling_price >= 0),
  low_stock_threshold INTEGER NOT NULL DEFAULT 5 CHECK (low_stock_threshold >= 0),
  deleted_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_products_sku ON products(user_id, sku) WHERE deleted_at IS NULL;
CREATE TABLE IF NOT EXISTS stock_ins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_cost REAL NOT NULL CHECK (unit_cost >= 0),
  received_date TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS sales (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price REAL NOT NULL CHECK (unit_price >= 0),
  total REAL NOT NULL,
  sale_date TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS movements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  type TEXT NOT NULL,
  quantity_change INTEGER NOT NULL,
  balance_after INTEGER NOT NULL,
  unit_cost REAL NOT NULL DEFAULT 0,
  unit_price REAL NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  movement_date TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_movements_user ON movements(user_id, id);
`);

// ---------- helpers ----------
class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const today = () => new Date().toISOString().slice(0, 10);
const round2 = (n) => Math.round(n * 100) / 100;
const str = (v, max = 120) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const toNum = (v) => (typeof v === 'number' ? v : (typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN));
function whole(v, label, min = 0) {
  const n = toNum(v);
  if (!Number.isInteger(n) || n < min) throw new HttpError(400, `${label} must be a whole number${min > 0 ? ` of ${min} or more` : ' (0 or more)'}.`);
  return n;
}
function money(v, label) {
  const n = toNum(v);
  if (!Number.isFinite(n) || n < 0) throw new HttpError(400, `${label} must be a number of 0 or more.`);
  return round2(n);
}
function dateOnly(v, label) {
  const d = typeof v === 'string' && v ? v : today();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || isNaN(Date.parse(d))) throw new HttpError(400, `${label} is not a valid date.`);
  // Allow one day of slack so users in timezones ahead of UTC are not rejected at local midnight.
  if (d > new Date(Date.now() + 864e5).toISOString().slice(0, 10)) throw new HttpError(400, `${label} cannot be in the future.`);
  return d;
}
const publicUser = (u) => ({
  id: u.id, business_name: u.business_name, owner_name: u.owner_name, email: u.email,
  currency: u.currency, plan: u.plan, is_demo: !!u.is_demo, product_limit: PLAN_LIMITS[u.plan] === Infinity ? null : PLAN_LIMITS[u.plan],
});

function insertMovement({ user_id, product_id, type, change, balance, unit_cost = 0, unit_price = 0, notes = '', date }) {
  db.prepare(`INSERT INTO movements (user_id, product_id, type, quantity_change, balance_after, unit_cost, unit_price, notes, movement_date)
              VALUES (?,?,?,?,?,?,?,?,?)`).run(user_id, product_id, type, change, balance, unit_cost, unit_price, notes, date);
}
function getActiveProduct(userId, id) {
  const p = db.prepare('SELECT * FROM products WHERE id = ? AND user_id = ? AND deleted_at IS NULL').get(Number(id), userId);
  if (!p) throw new HttpError(404, 'That product could not be found.');
  return p;
}
function activeCount(userId) {
  return db.prepare('SELECT COUNT(*) AS c FROM products WHERE user_id = ? AND deleted_at IS NULL').get(userId).c;
}
function skuExists(userId, sku, exceptId = 0) {
  return !!db.prepare('SELECT id FROM products WHERE user_id = ? AND sku = ? COLLATE NOCASE AND deleted_at IS NULL AND id != ?').get(userId, sku, exceptId);
}
function generateSku(userId) {
  let n = db.prepare('SELECT COUNT(*) AS c FROM products WHERE user_id = ?').get(userId).c + 1;
  while (skuExists(userId, `S2S-${String(n).padStart(4, '0')}`)) n++;
  return `S2S-${String(n).padStart(4, '0')}`;
}
function validateProductBody(userId, b, exceptId = 0) {
  const name = str(b.name);
  if (name.length < 2) throw new HttpError(400, 'Product name must be at least 2 characters.');
  const category = str(b.category, 60) || 'General';
  let sku = str(b.sku, 40);
  if (!sku) sku = generateSku(userId);
  if (skuExists(userId, sku, exceptId)) throw new HttpError(409, `SKU "${sku}" is already used by another product.`);
  return {
    name, category, sku,
    purchase_cost: money(b.purchase_cost ?? 0, 'Purchase cost per unit'),
    selling_price: money(b.selling_price ?? 0, 'Selling price per unit'),
    low_stock_threshold: whole(b.low_stock_threshold ?? 5, 'Low-stock threshold'),
  };
}

// ---------- core transactions ----------
const createProduct = db.transaction((user, b) => {
  if (activeCount(user.id) >= (PLAN_LIMITS[user.plan] ?? 50)) {
    throw new HttpError(403, `Your ${user.plan === 'growth' ? 'Growth' : 'Starter'} plan allows ${PLAN_LIMITS[user.plan]} products. Upgrade to add more.`);
  }
  const v = validateProductBody(user.id, b);
  const opening = whole(b.opening_quantity ?? 0, 'Opening quantity');
  const date = today();
  const info = db.prepare(`INSERT INTO products (user_id, name, category, sku, quantity, purchase_cost, selling_price, low_stock_threshold)
    VALUES (?,?,?,?,?,?,?,?)`).run(user.id, v.name, v.category, v.sku, opening, v.purchase_cost, v.selling_price, v.low_stock_threshold);
  if (opening > 0) insertMovement({ user_id: user.id, product_id: info.lastInsertRowid, type: 'opening', change: opening, balance: opening, unit_cost: v.purchase_cost, notes: 'Opening stock', date });
  return info.lastInsertRowid;
});

const updateProduct = db.transaction((user, id, b) => {
  const p = getActiveProduct(user.id, id);
  const v = validateProductBody(user.id, b, p.id);
  db.prepare(`UPDATE products SET name=?, category=?, sku=?, purchase_cost=?, selling_price=?, low_stock_threshold=?, updated_at=datetime('now') WHERE id=?`)
    .run(v.name, v.category, v.sku, v.purchase_cost, v.selling_price, v.low_stock_threshold, p.id);
  return p.id;
});

const recordStockIn = db.transaction((user, b) => {
  const p = getActiveProduct(user.id, b.product_id);
  const qty = whole(b.quantity, 'Quantity received', 1);
  const unitCost = money(b.unit_cost, 'Purchase cost per unit');
  const date = dateOnly(b.received_date, 'Date received');
  const notes = str(b.notes, 300);
  const newQty = p.quantity + qty;
  // Weighted-average cost keeps "quantity × unit cost" correct after mixed-price deliveries.
  const avgCost = newQty > 0 ? round2((p.quantity * p.purchase_cost + qty * unitCost) / newQty) : unitCost;
  db.prepare(`UPDATE products SET quantity=?, purchase_cost=?, updated_at=datetime('now') WHERE id=?`).run(newQty, avgCost, p.id);
  const info = db.prepare(`INSERT INTO stock_ins (user_id, product_id, quantity, unit_cost, received_date, notes) VALUES (?,?,?,?,?,?)`)
    .run(user.id, p.id, qty, unitCost, date, notes);
  insertMovement({ user_id: user.id, product_id: p.id, type: 'stock_in', change: qty, balance: newQty, unit_cost: unitCost, notes: notes || 'Stock received', date });
  return { stock_in_id: info.lastInsertRowid, product: p.name, new_quantity: newQty };
});

const recordSale = db.transaction((user, b) => {
  const p = getActiveProduct(user.id, b.product_id);
  const qty = whole(b.quantity, 'Quantity sold', 1);
  const price = money(b.unit_price, 'Selling price per unit');
  const date = dateOnly(b.sale_date, 'Sale date');
  const notes = str(b.notes, 300);
  if (qty > p.quantity) {
    throw new HttpError(409, p.quantity === 0
      ? `"${p.name}" is out of stock. Record stock in before selling.`
      : `Not enough stock. Only ${p.quantity} unit(s) of "${p.name}" are available.`);
  }
  const newQty = p.quantity - qty;
  db.prepare(`UPDATE products SET quantity=?, updated_at=datetime('now') WHERE id=?`).run(newQty, p.id);
  const total = round2(qty * price);
  const info = db.prepare(`INSERT INTO sales (user_id, product_id, quantity, unit_price, total, sale_date, notes) VALUES (?,?,?,?,?,?,?)`)
    .run(user.id, p.id, qty, price, total, date, notes);
  insertMovement({ user_id: user.id, product_id: p.id, type: 'sale', change: -qty, balance: newQty, unit_price: price, notes: notes || 'Sale', date });
  return { sale_id: info.lastInsertRowid, product: p.name, total, new_quantity: newQty };
});

const recordAdjustment = db.transaction((user, id, b) => {
  const p = getActiveProduct(user.id, id);
  const counted = whole(b.counted_quantity, 'Counted quantity');
  const reason = str(b.reason, 300);
  if (!reason) throw new HttpError(400, 'Please give a reason for the stock count correction.');
  const change = counted - p.quantity;
  if (change === 0) throw new HttpError(400, 'The counted quantity matches the system. Nothing to change.');
  db.prepare(`UPDATE products SET quantity=?, updated_at=datetime('now') WHERE id=?`).run(counted, p.id);
  insertMovement({ user_id: user.id, product_id: p.id, type: 'adjustment', change, balance: counted, unit_cost: p.purchase_cost, notes: reason, date: today() });
  return { new_quantity: counted, change };
});

function deleteProduct(user, id) {
  const p = getActiveProduct(user.id, id);
  // Soft delete: history and past sales stay intact for reports.
  db.prepare(`UPDATE products SET deleted_at = datetime('now') WHERE id = ?`).run(p.id);
  return p.name;
}

// ---------- YEL demo mode ----------
// One clearly labelled demo account with sample data only (no real customers).
// Preloads the YEL Track F scenario: School Bag registered with 20 units,
// 10 units received, 8 sold => 22 remaining. Reset restores exactly this state.
const YEL_DEMO = {
  business_name: 'Demo Retail Store', owner_name: 'YEL Judge Demo', currency: '₦', plan: 'growth',
  product: { name: 'School Bag', category: 'Bags and Accessories', sku: 'SB-001',
    purchase_cost: 5000, selling_price: 7500, low_stock_threshold: 25, opening_quantity: 20 },
};

function resetDemoData(user) {
  db.prepare('DELETE FROM movements WHERE user_id = ?').run(user.id);
  db.prepare('DELETE FROM sales WHERE user_id = ?').run(user.id);
  db.prepare('DELETE FROM stock_ins WHERE user_id = ?').run(user.id);
  db.prepare('DELETE FROM products WHERE user_id = ?').run(user.id);
  const pid = createProduct(user, YEL_DEMO.product);
  const p = YEL_DEMO.product;
  recordStockIn(user, { product_id: pid, quantity: 10, unit_cost: p.purchase_cost, notes: 'Demo: 10 units received' });
  recordSale(user, { product_id: pid, quantity: 8, unit_price: p.selling_price, notes: 'Demo: sale of 8 units' });
}
const resetDemoTx = db.transaction((user) => resetDemoData(user));

function ensureDemo() {
  // Retire the earlier generic demo account so only the YEL account exists.
  const old = db.prepare("SELECT id FROM users WHERE email = 'demo@stock2sure.app'").get();
  if (old) {
    db.prepare('DELETE FROM movements WHERE user_id = ?').run(old.id);
    db.prepare('DELETE FROM sales WHERE user_id = ?').run(old.id);
    db.prepare('DELETE FROM stock_ins WHERE user_id = ?').run(old.id);
    db.prepare('DELETE FROM products WHERE user_id = ?').run(old.id);
    db.prepare('DELETE FROM users WHERE id = ?').run(old.id);
  }
  let user = db.prepare('SELECT * FROM users WHERE email = ?').get(DEMO_EMAIL);
  if (!user) {
    const info = db.prepare(`INSERT INTO users (business_name, owner_name, email, password_hash, currency, plan, is_demo)
      VALUES (?,?,?,?,?,?,1)`).run(YEL_DEMO.business_name, YEL_DEMO.owner_name, DEMO_EMAIL, bcrypt.hashSync(DEMO_PASSWORD, 10), YEL_DEMO.currency, YEL_DEMO.plan);
    user = db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);
  }
  if (db.prepare('SELECT COUNT(*) AS c FROM products WHERE user_id = ?').get(user.id).c === 0) resetDemoTx(user);
  console.log(`YEL demo ready: ${DEMO_EMAIL} / ${DEMO_PASSWORD}`);
}

// ---------- app ----------
const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '100kb' }));
app.use(cookieParser());
app.use(express.static(path.join(__dirname, 'public'), { setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache') }));

// SameSite=None + Secure lets the session survive when the app is shown inside another site's frame (the preview panel).
const COOKIE = { httpOnly: true, sameSite: 'none', secure: true, maxAge: SESSION_DAYS * 864e5, path: '/' };
function createSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?,?,?)').run(token, userId, Date.now() + SESSION_DAYS * 864e5);
  return token;
}
function requireAuth(req, res, next) {
  const token = req.cookies.sid;
  const row = token && db.prepare(`SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token = ? AND s.expires_at > ?`).get(token, Date.now());
  if (!row) return next(new HttpError(401, 'Please log in to continue.'));
  req.user = row;
  next();
}

// Auth
app.post('/api/auth/register', (req, res) => {
  const b = req.body || {};
  const business_name = str(b.business_name, 120);
  const owner_name = str(b.owner_name, 80);
  const email = str(b.email, 120).toLowerCase();
  const password = typeof b.password === 'string' ? b.password : '';
  if (business_name.length < 2) throw new HttpError(400, 'Please enter your business name.');
  if (owner_name.length < 2) throw new HttpError(400, 'Please enter your name.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Please enter a valid email address.');
  if (password.length < 6) throw new HttpError(400, 'Password must be at least 6 characters.');
  if (db.prepare('SELECT id FROM users WHERE email = ?').get(email)) throw new HttpError(409, 'An account with this email already exists. Please log in.');
  const info = db.prepare(`INSERT INTO users (business_name, owner_name, email, password_hash) VALUES (?,?,?,?)`)
    .run(business_name, owner_name, email, bcrypt.hashSync(password, 10));
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);
  res.cookie('sid', createSession(user.id), COOKIE);
  res.status(201).json({ user: publicUser(user) });
});

app.post('/api/auth/login', (req, res) => {
  const email = str((req.body || {}).email, 120).toLowerCase();
  const password = typeof (req.body || {}).password === 'string' ? req.body.password : '';
  const user = email && db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  if (!user || !bcrypt.compareSync(password, user.password_hash)) throw new HttpError(401, 'Email or password is incorrect.');
  res.cookie('sid', createSession(user.id), COOKIE);
  res.json({ user: publicUser(user) });
});

app.post('/api/auth/logout', (req, res) => {
  if (req.cookies.sid) db.prepare('DELETE FROM sessions WHERE token = ?').run(req.cookies.sid);
  res.clearCookie('sid', { path: '/' });
  res.json({ ok: true });
});

app.get('/api/auth/me', requireAuth, (req, res) => res.json({ user: publicUser(req.user) }));

// Settings
app.put('/api/settings', requireAuth, (req, res) => {
  const b = req.body || {};
  const business_name = str(b.business_name, 120);
  const owner_name = str(b.owner_name, 80);
  const currency = str(b.currency, 8) || '$';
  if (business_name.length < 2) throw new HttpError(400, 'Business name must be at least 2 characters.');
  if (owner_name.length < 2) throw new HttpError(400, 'Your name must be at least 2 characters.');
  db.prepare('UPDATE users SET business_name=?, owner_name=?, currency=? WHERE id=?').run(business_name, owner_name, currency, req.user.id);
  res.json({ user: publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id)) });
});

app.post('/api/settings/password', requireAuth, (req, res) => {
  const { current = '', next = '' } = req.body || {};
  if (!bcrypt.compareSync(String(current), req.user.password_hash)) throw new HttpError(400, 'Your current password is incorrect.');
  if (String(next).length < 6) throw new HttpError(400, 'New password must be at least 6 characters.');
  db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(bcrypt.hashSync(String(next), 10), req.user.id);
  res.json({ ok: true });
});

// Products
app.get('/api/categories', requireAuth, (req, res) => {
  const rows = db.prepare(`SELECT DISTINCT category FROM products WHERE user_id=? AND deleted_at IS NULL ORDER BY category`).all(req.user.id);
  res.json({ categories: rows.map((r) => r.category) });
});

app.get('/api/products', requireAuth, (req, res) => {
  const where = ['p.user_id = ?', 'p.deleted_at IS NULL'];
  const args = [req.user.id];
  const q = str(req.query.q, 80);
  if (q) { where.push('(p.name LIKE ? OR p.sku LIKE ? OR p.category LIKE ?)'); args.push(`%${q}%`, `%${q}%`, `%${q}%`); }
  if (req.query.category && req.query.category !== 'all') { where.push('p.category = ?'); args.push(String(req.query.category)); }
  if (req.query.status === 'low') where.push('p.quantity <= p.low_stock_threshold');
  if (req.query.status === 'out') where.push('p.quantity = 0');
  const rows = db.prepare(`SELECT p.*, ROUND(p.quantity * p.purchase_cost, 2) AS stock_value,
      CASE WHEN p.quantity <= p.low_stock_threshold THEN 1 ELSE 0 END AS is_low
    FROM products p WHERE ${where.join(' AND ')} ORDER BY p.name COLLATE NOCASE`).all(...args);
  res.json({ products: rows, count: rows.length });
});

app.post('/api/products', requireAuth, (req, res) => {
  const id = createProduct(req.user, req.body || {});
  res.status(201).json({ id });
});

app.put('/api/products/:id', requireAuth, (req, res) => {
  updateProduct(req.user, req.params.id, req.body || {});
  res.json({ ok: true });
});

app.delete('/api/products/:id', requireAuth, (req, res) => {
  const name = deleteProduct(req.user, req.params.id);
  res.json({ ok: true, name });
});

app.post('/api/products/:id/adjust', requireAuth, (req, res) => {
  res.json(recordAdjustment(req.user, req.params.id, req.body || {}));
});

// Stock in / sales
app.post('/api/stock-ins', requireAuth, (req, res) => res.status(201).json(recordStockIn(req.user, req.body || {})));
app.post('/api/sales', requireAuth, (req, res) => res.status(201).json(recordSale(req.user, req.body || {})));

app.get('/api/stock-ins', requireAuth, (req, res) => {
  const rows = db.prepare(`SELECT s.*, p.name AS product_name, p.sku FROM stock_ins s JOIN products p ON p.id = s.product_id
    WHERE s.user_id = ? ORDER BY s.received_date DESC, s.id DESC LIMIT ?`).all(req.user.id, Math.min(Number(req.query.limit) || 50, 200));
  res.json({ stock_ins: rows });
});

app.get('/api/sales', requireAuth, (req, res) => {
  const rows = db.prepare(`SELECT s.*, p.name AS product_name, p.sku FROM sales s JOIN products p ON p.id = s.product_id
    WHERE s.user_id = ? ORDER BY s.sale_date DESC, s.id DESC LIMIT ?`).all(req.user.id, Math.min(Number(req.query.limit) || 50, 200));
  res.json({ sales: rows });
});

// Movement history
app.get('/api/movements', requireAuth, (req, res) => {
  const where = ['m.user_id = ?'];
  const args = [req.user.id];
  if (req.query.product_id) { where.push('m.product_id = ?'); args.push(Number(req.query.product_id)); }
  if (req.query.type && req.query.type !== 'all') { where.push('m.type = ?'); args.push(String(req.query.type)); }
  if (req.query.from) { where.push('m.movement_date >= ?'); args.push(String(req.query.from)); }
  if (req.query.to) { where.push('m.movement_date <= ?'); args.push(String(req.query.to)); }
  const limit = Math.min(Number(req.query.limit) || 100, 1000);
  const rows = db.prepare(`SELECT m.*, p.name AS product_name, p.sku FROM movements m JOIN products p ON p.id = m.product_id
    WHERE ${where.join(' AND ')} ORDER BY m.movement_date DESC, m.id DESC LIMIT ?`).all(...args, limit);
  res.json({ movements: rows });
});

// Dashboard
app.get('/api/dashboard', requireAuth, (req, res) => {
  const uid = req.user.id;
  const totals = db.prepare(`SELECT COUNT(*) AS products, COALESCE(SUM(quantity),0) AS units,
      COALESCE(ROUND(SUM(quantity * purchase_cost),2),0) AS inventory_value,
      COALESCE(SUM(CASE WHEN quantity <= low_stock_threshold THEN 1 ELSE 0 END),0) AS low_stock,
      COALESCE(SUM(CASE WHEN quantity = 0 THEN 1 ELSE 0 END),0) AS out_of_stock
    FROM products WHERE user_id = ? AND deleted_at IS NULL`).get(uid);
  const sales = db.prepare(`SELECT COALESCE(ROUND(SUM(total),2),0) AS revenue, COALESCE(SUM(quantity),0) AS units_sold,
      COALESCE(ROUND(SUM(CASE WHEN sale_date >= ? THEN total ELSE 0 END),2),0) AS revenue_30d
    FROM sales WHERE user_id = ?`).get(new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10), uid);
  const low = db.prepare(`SELECT id, name, sku, quantity, low_stock_threshold FROM products
    WHERE user_id = ? AND deleted_at IS NULL AND quantity <= low_stock_threshold ORDER BY quantity ASC LIMIT 6`).all(uid);
  const movements = db.prepare(`SELECT m.*, p.name AS product_name FROM movements m JOIN products p ON p.id = m.product_id
    WHERE m.user_id = ? ORDER BY m.id DESC LIMIT 8`).all(uid);
  const recentSales = db.prepare(`SELECT s.*, p.name AS product_name FROM sales s JOIN products p ON p.id = s.product_id
    WHERE s.user_id = ? ORDER BY s.id DESC LIMIT 5`).all(uid);
  res.json({ totals, sales, low_stock: low, recent_movements: movements, recent_sales: recentSales });
});

// Reports
app.get('/api/reports', requireAuth, (req, res) => {
  const uid = req.user.id;
  const from = /^\d{4}-\d{2}-\d{2}$/.test(req.query.from || '') ? req.query.from : '0000-01-01';
  const to = /^\d{4}-\d{2}-\d{2}$/.test(req.query.to || '') ? req.query.to : '9999-12-31';
  const stock = db.prepare(`SELECT name, sku, category, quantity, purchase_cost, selling_price, low_stock_threshold,
      ROUND(quantity*purchase_cost,2) AS stock_value, CASE WHEN quantity <= low_stock_threshold THEN 1 ELSE 0 END AS is_low
    FROM products WHERE user_id = ? AND deleted_at IS NULL ORDER BY name COLLATE NOCASE`).all(uid);
  const inventory = db.prepare(`SELECT COALESCE(ROUND(SUM(quantity*purchase_cost),2),0) AS value, COALESCE(SUM(quantity),0) AS units FROM products WHERE user_id=? AND deleted_at IS NULL`).get(uid);
  const salesSummary = db.prepare(`SELECT COALESCE(ROUND(SUM(total),2),0) AS revenue, COALESCE(SUM(quantity),0) AS units_sold,
      COUNT(*) AS transactions FROM sales WHERE user_id = ? AND sale_date BETWEEN ? AND ?`).get(uid, from, to);
  const received = db.prepare(`SELECT COALESCE(SUM(quantity),0) AS units, COALESCE(ROUND(SUM(quantity*unit_cost),2),0) AS cost
    FROM stock_ins WHERE user_id = ? AND received_date BETWEEN ? AND ?`).get(uid, from, to);
  const soldByProduct = db.prepare(`SELECT p.name, p.sku, SUM(s.quantity) AS units_sold, ROUND(SUM(s.total),2) AS revenue
    FROM sales s JOIN products p ON p.id = s.product_id WHERE s.user_id = ? AND s.sale_date BETWEEN ? AND ?
    GROUP BY s.product_id ORDER BY revenue DESC`).all(uid, from, to);
  const movements = db.prepare(`SELECT m.*, p.name AS product_name, p.sku FROM movements m JOIN products p ON p.id = m.product_id
    WHERE m.user_id = ? AND m.movement_date BETWEEN ? AND ? ORDER BY m.movement_date DESC, m.id DESC LIMIT 500`).all(uid, from, to);
  res.json({ from: from === '0000-01-01' ? null : from, to: to === '9999-12-31' ? null : to, stock, inventory, sales: salesSummary, received, sold_by_product: soldByProduct, movements, plan: req.user.plan });
});

// CSV export (Growth plan)
app.get('/api/reports/export', requireAuth, (req, res) => {
  if (req.user.plan !== 'growth') throw new HttpError(403, 'CSV export is a Growth plan feature.');
  const type = req.query.type;
  const csv = (rows, cols) => [cols.join(','), ...rows.map((r) => cols.map((c) => `"${String(r[c] ?? '').replace(/"/g, '""')}"`).join(','))].join('\n');
  let body, name;
  if (type === 'stock') {
    body = csv(db.prepare(`SELECT name, sku, category, quantity, purchase_cost, selling_price, low_stock_threshold FROM products WHERE user_id=? AND deleted_at IS NULL ORDER BY name`).all(req.user.id),
      ['name', 'sku', 'category', 'quantity', 'purchase_cost', 'selling_price', 'low_stock_threshold']);
    name = 'stock-levels';
  } else if (type === 'movements') {
    body = csv(db.prepare(`SELECT m.movement_date, p.name AS product, p.sku, m.type, m.quantity_change, m.balance_after, m.unit_cost, m.unit_price, m.notes FROM movements m JOIN products p ON p.id=m.product_id WHERE m.user_id=? ORDER BY m.id`).all(req.user.id),
      ['movement_date', 'product', 'sku', 'type', 'quantity_change', 'balance_after', 'unit_cost', 'unit_price', 'notes']);
    name = 'movement-history';
  } else if (type === 'sales') {
    body = csv(db.prepare(`SELECT s.sale_date, p.name AS product, p.sku, s.quantity, s.unit_price, s.total, s.notes FROM sales s JOIN products p ON p.id=s.product_id WHERE s.user_id=? ORDER BY s.id`).all(req.user.id),
      ['sale_date', 'product', 'sku', 'quantity', 'unit_price', 'total', 'notes']);
    name = 'sales';
  } else throw new HttpError(400, 'Unknown export type.');
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', `attachment; filename="stock2sure-${name}-${today()}.csv"`);
  res.send(body);
});

// Errors
// Demo reset: demo account only, restores the YEL starting figures.
app.post('/api/demo/reset', requireAuth, (req, res) => {
  if (!req.user.is_demo) throw new HttpError(403, 'Only the demo account can be reset.');
  resetDemoTx(req.user);
  res.json({ ok: true });
});

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));
app.use((err, req, res, next) => {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  if (err instanceof SyntaxError && err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid request.' });
  console.error(err);
  res.status(500).json({ error: 'Something went wrong on our side. Please try again.' });
});
// Single-page app: any other route serves the app shell
app.get('/{*splat}', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

ensureDemo();
app.listen(PORT, '0.0.0.0', () => console.log(`Stock2sure running on http://0.0.0.0:${PORT}`));
module.exports = { db };

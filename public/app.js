/* Stock2sure front end — vanilla JS single-page app talking to the Express API. */
(function () {
  'use strict';

  const TAGLINE = 'Know Your Stock. Control Your Sales. Protect Your Profit.';
  const CURRENCIES = ['$', '£', '€', '₦', 'GH₵', 'KSh', 'R', 'TSh', 'UGX', 'FCFA'];
  const state = { user: null, authMode: 'login', renderToken: 0, byId: {}, productFilter: { q: '', category: 'all', status: 'all' }, reportTab: 'summary', reportFilter: null };

  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const todayLocal = () => new Date().toLocaleDateString('en-CA');
  const n = (v) => (v === '' || v == null ? NaN : Number(v));
  const isInt = (v) => Number.isInteger(v);
  const units = (x) => Number(x || 0).toLocaleString('en-US');
  function money(x) {
    const c = (state.user && state.user.currency) || '$';
    const sep = /[A-Za-z]$/.test(c) ? ' ' : '';
    return c + sep + (Number(x) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function fmtDate(d) {
    if (!d) return '';
    const dt = new Date(d.length <= 10 ? d + 'T00:00:00' : d.replace(' ', 'T') + 'Z');
    return dt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  const ICONS = {
    dash: '<path d="M3 13h8V3H3zM13 21h8V11h-8zM3 21h8v-6H3zM13 3v6h8V3z"/>',
    box: '<path d="M21 8l-9-5-9 5v8l9 5 9-5zM3 8l9 5 9-5M12 13v8"/>',
    down: '<path d="M12 3v12m0 0l-5-5m5 5l5-5M4 21h16"/>',
    chart: '<path d="M3 3v18h18M7 14l4-4 3 3 5-6"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M19 12a7 7 0 00-.1-1.2l2-1.5-2-3.4-2.3.9a7 7 0 00-2-1.2L14 3h-4l-.6 2.6a7 7 0 00-2 1.2l-2.3-.9-2 3.4 2 1.5A7 7 0 005 12c0 .4 0 .8.1 1.2l-2 1.5 2 3.4 2.3-.9a7 7 0 002 1.2L10 21h4l.6-2.6a7 7 0 002-1.2l2.3.9 2-3.4-2-1.5c.1-.4.1-.8.1-1.2z"/>',
    logout: '<path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4M16 17l5-5-5-5M21 12H9"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    edit: '<path d="M12 20h9M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4z"/>',
    trash: '<path d="M3 6h18M8 6V4h8v2M6 6l1 15h10l1-15"/>',
    alert: '<path d="M10.3 3.9L1.8 18a2 2 0 001.7 3h17a2 2 0 001.7-3L13.7 3.9a2 2 0 00-3.4 0zM12 9v4M12 17h.01"/>',
    check: '<path d="M20 6L9 17l-5-5"/>',
    count: '<path d="M9 11l3 3L22 4M21 12v7a2 2 0 01-2 2H5a2 2 0 01-2-2V5a2 2 0 012-2h11"/>',
    cart: '<circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.7 13.4a2 2 0 002 1.6h9.7a2 2 0 002-1.6L23 6H6"/>',
    lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 018 0v4"/>',
    x: '<path d="M18 6L6 18M6 6l12 12"/>',
  };
  const svg = (name, size = 18) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;
  const LOGO = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#38BDF8" stroke-width="2.6" stroke-linecap="round"><path d="M5 7h14M5 12h10M5 17h12"/></svg>';
  const brand = (cls = '') => `<div class="brand ${cls}"><div class="brand-mark">${LOGO}</div><div class="brand-name">Stock<span>2sure</span></div></div>`;

  // ---------- API ----------
  async function api(method, url, body) {
    const res = await fetch(url, {
      method, credentials: 'same-origin',
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
    let data = {};
    try { data = await res.json(); } catch (e) { /* non-JSON (e.g. CSV) */ }
    if (res.status === 401 && state.user) {
      state.user = null;
      toast('Your session has ended. Please log in again.', 'warn');
      navigate('login');
    }
    if (!res.ok) { const err = new Error(data.error || 'Something went wrong. Please try again.'); err.status = res.status; throw err; }
    return data;
  }

  // ---------- UI helpers ----------
  function toast(msg, type = 'success') {
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = msg;
    $('#toast-host').appendChild(el);
    setTimeout(() => el.remove(), 4500);
  }
  function openModal(html) {
    closeModal();
    const o = document.createElement('div');
    o.className = 'overlay';
    o.id = 'overlay';
    o.innerHTML = html;
    o.addEventListener('click', (e) => { if (e.target === o) closeModal(); });
    document.body.appendChild(o);
    const first = o.querySelector('input, select, textarea, button.btn');
    if (first && window.innerWidth > 860) first.focus();
    return o;
  }
  function closeModal() { const o = $('#overlay'); if (o) o.remove(); }
  function showErr(form, msg) { const el = form.querySelector('.form-error'); if (el) { el.textContent = msg; el.classList.add('show'); el.scrollIntoView({ block: 'nearest' }); } }
  function clearErr(form) { const el = form.querySelector('.form-error'); if (el) el.classList.remove('show'); }
  function setBusy(form, busy, label) {
    const b = form.querySelector('button[type=submit]');
    if (!b) return;
    if (!b.dataset.label) b.dataset.label = b.innerHTML;
    b.disabled = busy;
    b.innerHTML = busy ? 'Saving…' : (label || b.dataset.label);
  }
  const statusBadge = (p) => p.quantity === 0 ? '<span class="badge badge-out">Out of stock</span>' : (p.is_low ? '<span class="badge badge-low">Low stock</span>' : '<span class="badge badge-ok">In stock</span>');
  const typeBadge = (t) => ({
    opening: '<span class="badge badge-neutral">Opening</span>',
    stock_in: '<span class="badge badge-in">Stock in</span>',
    sale: '<span class="badge badge-info">Sale</span>',
    adjustment: '<span class="badge badge-low">Count fix</span>',
  })[t] || `<span class="badge badge-neutral">${esc(t)}</span>`;
  const change = (c) => `<span style="color:${c >= 0 ? 'var(--green)' : 'var(--red)'};font-weight:700">${c >= 0 ? '+' : '−'}${units(Math.abs(c))}</span>`;
  const stat = (icon, label, value, note, cls = '') => `<div class="card stat ${cls}"><div class="icon">${svg(icon)}</div><div class="label">${label}</div><div class="value">${value}</div><div class="note">${note}</div></div>`;
  const empty = (icon, text) => `<div class="empty"><div>${svg(icon, 28)}</div><div>${text}</div></div>`;
  const productOptions = (list, selectedId, forSale) => list.map((p) => {
    const out = p.quantity === 0;
    const label = `${p.name} (${p.sku}) — ${units(p.quantity)} in stock`;
    return `<option value="${p.id}" data-qty="${p.quantity}" data-cost="${p.purchase_cost}" data-price="${p.selling_price}" ${String(p.id) === String(selectedId) ? 'selected' : ''} ${forSale && out ? 'disabled' : ''}>${esc(label)}${forSale && out ? ' — out of stock' : ''}</option>`;
  }).join('');

  // ---------- Router ----------
  const ROUTES = { dashboard: renderDashboard, products: renderProducts, 'stock-in': renderStockIn, sales: renderSales, reports: renderReports, settings: renderSettings };
  const currentRoute = () => (location.hash.replace(/^#\/?/, '') || 'dashboard').split('?')[0];
  function navigate(r) { location.hash = '#/' + r; }

  async function route() {
    const r = currentRoute();
    if (!state.user) { if (r !== 'login') return navigate('login'); return renderAuth(); }
    if (r === 'login') return navigate('dashboard');
    if (!ROUTES[r]) return navigate('dashboard');
    const token = ++state.renderToken;
    shell(r, '<div class="boot">Loading…</div>');
    try { await ROUTES[r](token); }
    catch (e) { if (token === state.renderToken) shell(r, `<div class="alert alert-error">${svg('alert')}<div>${esc(e.message)}</div></div>`); }
  }
  const setMain = (token, html) => { if (token === state.renderToken) { const m = $('#main'); if (m) m.innerHTML = html; } };

  function shell(r, content) {
    const u = state.user;
    if (!u) return; // session ended mid-render
    const items = [['dashboard', 'Dashboard', 'dash'], ['products', 'Products', 'box'], ['stock-in', 'Stock In', 'down'], ['sales', 'Sales', 'cart'], ['reports', 'Inventory Reports', 'chart'], ['settings', 'Settings', 'gear']];
    const nav = items.map(([k, l, ic]) => `<a href="#/${k}" class="${r === k ? 'active' : ''}" ${r === k ? 'aria-current="page"' : ''}>${svg(ic)}<span>${l}</span></a>`).join('');
    const mob = items.map(([k, l, ic]) => `<a href="#/${k}" class="${r === k ? 'active' : ''}">${svg(ic, 20)}<span>${l.replace('Inventory ', '')}</span></a>`).join('');
    $('#app').innerHTML = `
      <div class="shell">
        <aside class="sidebar">
          ${brand()}
          <div class="tagline">${TAGLINE}</div>
          <nav class="nav">
            ${nav}
            <button class="logout" data-action="logout">${svg('logout')}<span>Logout</span></button>
          </nav>
          <div class="sidebar-foot">${esc(u.business_name)}<br>${u.plan === 'growth' ? 'Growth' : 'Starter'} plan${u.is_demo ? ' · <b>Demo account</b>' : ''}</div>
        </aside>
        <div style="min-width:0">
          <header class="topbar">${brand()}<button class="icon-btn" data-action="logout" aria-label="Logout">${svg('logout')}</button></header>
          <main class="main" id="main">${content}</main>
        </div>
        <nav class="mobile-nav">${mob}</nav>
      </div>`;
  }

  // ---------- Auth ----------
  function renderAuth() {
    const isLogin = state.authMode === 'login';
    $('#app').innerHTML = `
      <div class="auth-wrap">
        <section class="auth-hero">
          ${brand()}
          <h1>Know exactly what is on your shelves.</h1>
          <p>Stock2sure helps small retailers track stock in, sales and low-stock items, without notebooks or guesswork.</p>
          <ul>
            <li>Record stock received and sales in seconds</li>
            <li>Stock updates automatically — no negative stock</li>
            <li>Low-stock warnings before you run out</li>
            <li>Your business records are private to your account</li>
          </ul>
          <p class="small" style="margin-top:1.5rem;color:#94A3B8">${TAGLINE}</p>
        </section>
        <section class="auth-card" aria-label="${isLogin ? 'Log in' : 'Create account'}">
          <div class="auth-tabs" role="tablist">
            <button role="tab" aria-selected="${isLogin}" class="${isLogin ? 'active' : ''}" data-action="auth-mode" data-mode="login">Log in</button>
            <button role="tab" aria-selected="${!isLogin}" class="${!isLogin ? 'active' : ''}" data-action="auth-mode" data-mode="register">Create account</button>
          </div>
          <div class="form-error" role="alert"></div>
          ${isLogin ? `
          <form id="login-form" novalidate>
            <div class="field"><label for="l-email">Email</label><input class="input" id="l-email" name="email" type="email" autocomplete="email" required /></div>
            <div class="field"><label for="l-pass">Password</label><input class="input" id="l-pass" name="password" type="password" autocomplete="current-password" required /></div>
            <button class="btn btn-block" type="submit">Log in</button>
          </form>
          <div class="demo-box">
            <b>YEL judge demo account</b><br>
            Email <code>yel-demo@stock2sure.app</code> · Password <code>YELDemo2026</code><br>
            Demo Retail Store · School Bag · sample data only, no real customers<br>
            <button class="btn btn-secondary btn-sm" style="margin-top:.6rem" data-action="demo-login">Use demo account</button>
          </div>` : `
          <form id="register-form" novalidate>
            <div class="field"><label for="r-biz">Business name</label><input class="input" id="r-biz" name="business_name" placeholder="e.g. Amara's Fashion Hub" required /></div>
            <div class="field"><label for="r-owner">Your name</label><input class="input" id="r-owner" name="owner_name" required /></div>
            <div class="field"><label for="r-email">Email</label><input class="input" id="r-email" name="email" type="email" autocomplete="email" required /></div>
            <div class="field"><label for="r-pass">Password</label><input class="input" id="r-pass" name="password" type="password" autocomplete="new-password" required /><span class="hint">At least 6 characters.</span></div>
            <div class="field"><label for="r-pass2">Confirm password</label><input class="input" id="r-pass2" name="confirm" type="password" autocomplete="new-password" required /></div>
            <button class="btn btn-block" type="submit">Create my business account</button>
          </form>`}
        </section>
      </div>`;
    const f = $(isLogin ? '#login-form' : '#register-form');
    f.addEventListener('submit', (e) => { e.preventDefault(); isLogin ? doLogin(f) : doRegister(f); });
  }

  async function doLogin(f) {
    clearErr(f);
    const email = f.email.value.trim(), password = f.password.value;
    if (!email || !password) return showErr(f, 'Please enter your email and password.');
    setBusy(f, true);
    try {
      const r = await api('POST', '/api/auth/login', { email, password });
      state.user = r.user;
      toast(`Welcome back, ${r.user.owner_name.split(' ')[0]}.`);
      navigate('dashboard'); route();
    } catch (e) { showErr(f, e.message); setBusy(f, false); }
  }
  async function doRegister(f) {
    clearErr(f);
    const v = { business_name: f.business_name.value.trim(), owner_name: f.owner_name.value.trim(), email: f.email.value.trim(), password: f.password.value };
    if (v.business_name.length < 2) return showErr(f, 'Please enter your business name.');
    if (v.owner_name.length < 2) return showErr(f, 'Please enter your name.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email)) return showErr(f, 'Please enter a valid email address.');
    if (v.password.length < 6) return showErr(f, 'Password must be at least 6 characters.');
    if (v.password !== f.confirm.value) return showErr(f, 'The two passwords do not match.');
    setBusy(f, true);
    try {
      const r = await api('POST', '/api/auth/register', v);
      state.user = r.user;
      toast('Account created. Add your first product to get started.');
      navigate('products'); route();
    } catch (e) { showErr(f, e.message); setBusy(f, false); }
  }

  // ---------- Dashboard ----------
  async function renderDashboard(t) {
    const d = await api('GET', '/api/dashboard');
    const tt = d.totals;
    const first = (state.user.owner_name || '').split(' ')[0];
    const demoBar = state.user.is_demo ? `<div class="alert alert-info" style="align-items:center;justify-content:space-between;flex-wrap:wrap;gap:.6rem"><div><b>YEL demo mode.</b> Sample data only. Start figures: School Bag 20 + 10 received − 8 sold = 22 units.</div><button class="btn btn-secondary btn-sm" data-action="reset-demo">Reset demo data</button></div>` : '';
    const low = d.low_stock.length
      ? `<div class="alert alert-low">${svg('alert')}<div><b>${d.low_stock.length} product${d.low_stock.length > 1 ? 's' : ''} at or below the low-stock level.</b> Restock soon to avoid lost sales.</div></div>` : '';
    const movements = d.recent_movements.length ? `
      <div class="table-wrap"><table><thead><tr><th>Date</th><th>Product</th><th>Type</th><th class="num">Change</th><th class="num">Balance</th></tr></thead><tbody>
      ${d.recent_movements.map((m) => `<tr><td>${fmtDate(m.movement_date)}</td><td>${esc(m.product_name)}</td><td>${typeBadge(m.type)}</td><td class="num">${change(m.quantity_change)}</td><td class="num">${units(m.balance_after)}</td></tr>`).join('')}
      </tbody></table></div>` : empty('box', 'No stock movements yet. Record stock in to start your history.');
    const lowList = d.low_stock.length ? d.low_stock.map((p) => `<li style="display:flex;justify-content:space-between;gap:.5rem;padding:.5rem 0;border-bottom:1px solid var(--line)"><span>${esc(p.name)}<span class="sub muted small" style="display:block">${esc(p.sku)} · alert at ${units(p.low_stock_threshold)}</span></span><span class="badge ${p.quantity === 0 ? 'badge-out' : 'badge-low'}" style="align-self:center">${units(p.quantity)} left</span></li>`).join('')
      : empty('check', 'Everything is above its low-stock level.');
    const sales = d.recent_sales.length ? d.recent_sales.map((s) => `<li style="display:flex;justify-content:space-between;gap:.5rem;padding:.5rem 0;border-bottom:1px solid var(--line)"><span>${esc(s.product_name)}<span class="sub muted small" style="display:block">${fmtDate(s.sale_date)} · ${units(s.quantity)} × ${money(s.unit_price)}</span></span><b style="align-self:center">${money(s.total)}</b></li>`).join('')
      : empty('cart', 'No sales recorded yet.');
    setMain(t, `
      <div class="page-head">
        <div><h1>Dashboard</h1><p>Welcome back${first ? ', ' + esc(first) : ''}. Here is where your stock stands right now.</p></div>
        <div class="toolbar" style="margin:0">
          <a class="btn btn-success" href="#/stock-in">${svg('down')} Stock in</a>
          <a class="btn" href="#/sales">${svg('cart')} Record sale</a>
        </div>
      </div>
      ${demoBar}${low}
      <div class="grid stats">
        ${stat('box', 'Products', units(tt.products), 'Registered products')}
        ${stat('box', 'Units in stock', units(tt.units), `${units(tt.out_of_stock)} product(s) out of stock`)}
        ${stat('chart', 'Inventory cost value', money(tt.inventory_value), 'Units × purchase cost')}
        ${stat('alert', 'Low-stock products', units(tt.low_stock), 'At or below threshold', tt.low_stock ? 'warn' : 'good')}
      </div>
      <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(240px,1fr));margin-top:1rem">
        ${stat('cart', 'Sales revenue (all time)', money(d.sales.revenue), `${units(d.sales.units_sold)} units sold · this is revenue, not profit`)}
        ${stat('cart', 'Sales revenue (last 30 days)', money(d.sales.revenue_30d), 'Selling value of goods sold')}
      </div>
      <div class="grid two-col" style="margin-top:1rem">
        <section class="card">
          <div class="card-head"><h2>Recent stock movements</h2><a class="small" href="#/reports">Full history →</a></div>
          ${movements}
        </section>
        <div class="grid" style="align-content:start">
          <section class="card"><div class="card-head"><h2>Low-stock products</h2><a class="small" href="#/products?status=low">View all →</a></div><ul style="list-style:none;padding:0;margin:0">${lowList}</ul></section>
          <section class="card"><div class="card-head"><h2>Recent sales</h2><a class="small" href="#/sales">All sales →</a></div><ul style="list-style:none;padding:0;margin:0">${sales}</ul></section>
        </div>
      </div>`);
  }

  // ---------- Products ----------
  async function renderProducts(t) {
    const cats = (await api('GET', '/api/categories')).categories;
    state.categories = cats;
    const f = state.productFilter;
    const data = await loadProducts();
    setMain(t, `
      <div class="page-head">
        <div><h1>Products</h1><p>Add the items you sell and set when to reorder them.</p></div>
        <button class="btn" data-action="new-product">${svg('plus')} Add product</button>
      </div>
      <section class="card">
        <div class="toolbar">
          <div class="search">${svg('search', 18)}<input class="input" id="p-search" type="search" placeholder="Search by name, SKU or category" value="${esc(f.q)}" aria-label="Search products" /></div>
          <select class="input" id="p-cat" aria-label="Filter by category">
            <option value="all">All categories</option>
            ${cats.map((c) => `<option ${f.category === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}
          </select>
        </div>
        <div class="chips" role="group" aria-label="Stock status">
          ${[['all', 'All'], ['low', 'Low stock'], ['out', 'Out of stock']].map(([k, l]) => `<button class="chip ${f.status === k ? 'active' : ''}" data-action="p-status" data-status="${k}">${l}</button>`).join('')}
        </div>
        <div id="product-table">${productTable(data)}</div>
      </section>`);
    const search = $('#p-search');
    let timer;
    search.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => { f.q = search.value.trim(); refreshProducts(); }, 250); });
    $('#p-cat').addEventListener('change', (e) => { f.category = e.target.value; refreshProducts(); });
    const st = new URLSearchParams(location.hash.split('?')[1] || '').get('status');
    if (st === 'low') { f.status = 'low'; refreshProducts(); }
  }

  async function loadProducts() {
    const f = state.productFilter;
    const qs = new URLSearchParams({ q: f.q, category: f.category, status: f.status });
    const data = await api('GET', '/api/products?' + qs.toString());
    data.products.forEach((p) => { state.byId[p.id] = p; });
    return data;
  }
  async function refreshProducts() {
    const data = await loadProducts();
    const host = $('#product-table');
    if (host) host.innerHTML = productTable(data);
    document.querySelectorAll('[data-action="p-status"]').forEach((c) => c.classList.toggle('active', c.dataset.status === state.productFilter.status));
  }
  function productTable(data) {
    if (!data.products.length) {
      const hasAny = state.productFilter.q || state.productFilter.category !== 'all' || state.productFilter.status !== 'all';
      return hasAny ? empty('box', 'No products match your search or filter.') : `<div class="empty"><div>${svg('box', 32)}</div><p style="margin:.5rem 0">No products yet. Add your first product to start tracking stock.</p><button class="btn" data-action="new-product">${svg('plus')} Add your first product</button></div>`;
    }
    return `<div class="table-wrap"><table>
      <thead><tr><th>Product</th><th class="num">Qty</th><th class="num m-hide">Cost / unit</th><th class="num m-hide">Price / unit</th><th class="num m-hide">Stock value</th><th class="num m-hide">Alert at</th><th>Status</th><th class="num">Actions</th></tr></thead>
      <tbody>${data.products.map((p) => `<tr class="${p.is_low ? 'row-low' : ''}">
        <td><b>${esc(p.name)}</b><span class="sub">${esc(p.sku)} · ${esc(p.category)}</span></td>
        <td class="num"><b>${units(p.quantity)}</b></td>
        <td class="num m-hide">${money(p.purchase_cost)}</td>
        <td class="num m-hide">${money(p.selling_price)}</td>
        <td class="num m-hide">${money(p.stock_value)}</td>
        <td class="num m-hide">${units(p.low_stock_threshold)}</td>
        <td>${statusBadge(p)}</td>
        <td class="num"><div class="actions">
          <button class="icon-btn" title="Count stock" aria-label="Count stock for ${esc(p.name)}" data-action="count-product" data-id="${p.id}">${svg('count')}</button>
          <button class="icon-btn" title="Edit" aria-label="Edit ${esc(p.name)}" data-action="edit-product" data-id="${p.id}">${svg('edit')}</button>
          <button class="icon-btn" title="Delete" aria-label="Delete ${esc(p.name)}" data-action="delete-product" data-id="${p.id}" style="color:var(--red)">${svg('trash')}</button>
        </div></td></tr>`).join('')}
      </tbody></table></div>
      <p class="small muted" style="margin:.6rem 0 0">${units(data.count)} product${data.count === 1 ? '' : 's'} shown.</p>`;
  }

  function productModal(p) {
    const isNew = !p;
    const cats = state.categories || [];
    const o = openModal(`
      <div class="modal" role="dialog" aria-modal="true" aria-labelledby="pm-title">
        <div class="modal-head"><h2 id="pm-title">${isNew ? 'Add a product' : 'Edit product'}</h2><button class="icon-btn" data-action="close-modal" aria-label="Close">${svg('x')}</button></div>
        <form id="product-form" novalidate>
          <div class="form-error" role="alert"></div>
          <div class="form-grid">
            <div class="field full"><label for="pf-name">Product name *</label><input class="input" id="pf-name" name="name" placeholder="e.g. School Bag" value="${esc(p?.name)}" required /></div>
            <div class="field"><label for="pf-cat">Category</label><input class="input" id="pf-cat" name="category" list="cat-list" placeholder="e.g. Bags" value="${esc(p?.category || '')}" /><datalist id="cat-list">${cats.map((c) => `<option value="${esc(c)}">`).join('')}</datalist><span class="hint">Pick one or type a new category.</span></div>
            <div class="field"><label for="pf-sku">SKU / product code</label><input class="input" id="pf-sku" name="sku" placeholder="Leave blank to auto-generate" value="${esc(p?.sku || '')}" /></div>
            ${isNew ? `<div class="field"><label for="pf-open">Opening quantity *</label><input class="input" id="pf-open" name="opening_quantity" type="number" min="0" step="1" inputmode="numeric" value="0" required /><span class="hint">Units you already have on the shelf.</span></div>` : `<div class="field"><label>Current quantity</label><input class="input" value="${units(p.quantity)}" disabled /><span class="hint">Change stock with Stock In, Sales or Count stock.</span></div>`}
            <div class="field"><label for="pf-cost">Purchase cost per unit *</label><input class="input" id="pf-cost" name="purchase_cost" type="number" min="0" step="0.01" inputmode="decimal" value="${p ? p.purchase_cost : ''}" placeholder="0.00" required /></div>
            <div class="field"><label for="pf-price">Selling price per unit *</label><input class="input" id="pf-price" name="selling_price" type="number" min="0" step="0.01" inputmode="decimal" value="${p ? p.selling_price : ''}" placeholder="0.00" required /><span class="hint" id="pf-warn"></span></div>
            <div class="field full"><label for="pf-low">Low-stock alert level *</label><input class="input" id="pf-low" name="low_stock_threshold" type="number" min="0" step="1" inputmode="numeric" value="${p ? p.low_stock_threshold : 5}" required /><span class="hint">You will see a warning when stock is at or below this number.</span></div>
          </div>
          <div class="form-actions"><button class="btn btn-secondary" type="button" data-action="close-modal">Cancel</button><button class="btn" type="submit">${isNew ? 'Add product' : 'Save changes'}</button></div>
        </form>
      </div>`);
    const f = o.querySelector('#product-form');
    const warn = () => { const c = n(f.purchase_cost.value), s = n(f.selling_price.value); f.querySelector('#pf-warn').innerHTML = (isFinite(c) && isFinite(s) && s > 0 && s < c) ? '<span style="color:var(--amber)">⚠ Selling price is below cost — you would lose money on each sale.</span>' : ''; };
    f.purchase_cost.addEventListener('input', warn); f.selling_price.addEventListener('input', warn); warn();
    f.addEventListener('submit', async (e) => {
      e.preventDefault(); clearErr(f);
      const v = { name: f.name.value.trim(), category: f.category.value.trim() || 'General', sku: f.sku.value.trim(), purchase_cost: n(f.purchase_cost.value), selling_price: n(f.selling_price.value), low_stock_threshold: n(f.low_stock_threshold.value) };
      if (v.name.length < 2) return fieldFail(f, 'pf-name', 'Product name must be at least 2 characters.');
      if (!isFinite(v.purchase_cost) || v.purchase_cost < 0) return fieldFail(f, 'pf-cost', 'Enter the purchase cost per unit (0 or more).');
      if (!isFinite(v.selling_price) || v.selling_price < 0) return fieldFail(f, 'pf-price', 'Enter the selling price per unit (0 or more).');
      if (!isInt(v.low_stock_threshold) || v.low_stock_threshold < 0) return fieldFail(f, 'pf-low', 'Low-stock level must be a whole number (0 or more).');
      if (isNew) {
        v.opening_quantity = n(f.opening_quantity.value);
        if (!isInt(v.opening_quantity) || v.opening_quantity < 0) return fieldFail(f, 'pf-open', 'Opening quantity must be a whole number (0 or more).');
      }
      setBusy(f, true);
      try {
        if (isNew) { await api('POST', '/api/products', v); toast(`"${v.name}" added.`); }
        else { await api('PUT', `/api/products/${p.id}`, v); toast(`"${v.name}" updated.`); }
        closeModal(); refreshAfterChange();
      } catch (err) { showErr(f, err.message); setBusy(f, false); }
    });
  }
  function fieldFail(f, id, msg) { showErr(f, msg); const el = f.querySelector('#' + id); if (el) { el.classList.add('invalid'); el.focus(); el.addEventListener('input', () => el.classList.remove('invalid'), { once: true }); } return false; }

  function countModal(p) {
    const o = openModal(`
      <div class="modal" role="dialog" aria-modal="true" aria-labelledby="cm-title">
        <div class="modal-head"><h2 id="cm-title">Count stock: ${esc(p.name)}</h2><button class="icon-btn" data-action="close-modal" aria-label="Close">${svg('x')}</button></div>
        <p class="muted">Use this when the shelf count does not match the system. The difference is saved in the movement history.</p>
        <form id="count-form" novalidate>
          <div class="form-error" role="alert"></div>
          <div class="calc-box"><span>System quantity: <b id="cc-sys">${units(p.quantity)}</b></span><span>Difference: <b id="cc-diff">0</b></span></div>
          <div class="field"><label for="cc-qty">Counted quantity on shelf *</label><input class="input" id="cc-qty" type="number" min="0" step="1" inputmode="numeric" value="${p.quantity}" required /></div>
          <div class="field"><label for="cc-reason">Reason *</label><input class="input" id="cc-reason" placeholder="e.g. Damaged, stolen, counting error" required /></div>
          <div class="form-actions"><button class="btn btn-secondary" type="button" data-action="close-modal">Cancel</button><button class="btn" type="submit">Save count</button></div>
        </form>
      </div>`);
    const f = o.querySelector('#count-form');
    f.querySelector('#cc-qty').addEventListener('input', (e) => { const d = n(e.target.value) - p.quantity; o.querySelector('#cc-diff').textContent = isFinite(d) ? (d > 0 ? '+' : '') + units(d) : '—'; });
    f.addEventListener('submit', async (e) => {
      e.preventDefault(); clearErr(f);
      const counted = n(f.querySelector('#cc-qty').value), reason = f.querySelector('#cc-reason').value.trim();
      if (!isInt(counted) || counted < 0) return showErr(f, 'Counted quantity must be a whole number (0 or more).');
      if (!reason) return showErr(f, 'Please give a reason for the correction.');
      if (counted === p.quantity) return showErr(f, 'The count matches the system. Nothing to change.');
      setBusy(f, true);
      try { await api('POST', `/api/products/${p.id}/adjust`, { counted_quantity: counted, reason }); closeModal(); toast(`${p.name} now shows ${units(counted)} units.`); refreshAfterChange(); }
      catch (err) { showErr(f, err.message); setBusy(f, false); }
    });
  }

  function confirmDelete(p) {
    openModal(`
      <div class="modal" role="dialog" aria-modal="true" aria-labelledby="dm-title">
        <div class="modal-head"><h2 id="dm-title">Delete product?</h2><button class="icon-btn" data-action="close-modal" aria-label="Close">${svg('x')}</button></div>
        <p>Delete <b>${esc(p.name)}</b> (${esc(p.sku)})? It will be removed from your product list.</p>
        <div class="alert alert-info">${svg('check')}<div>Past sales and stock history are kept so your reports stay accurate.</div></div>
        <div class="form-actions"><button class="btn btn-secondary" data-action="close-modal">Cancel</button><button class="btn btn-danger" id="confirm-del">Delete product</button></div>
      </div>`);
    $('#confirm-del').addEventListener('click', async (e) => {
      e.target.disabled = true;
      try { await api('DELETE', `/api/products/${p.id}`); closeModal(); toast(`"${p.name}" deleted.`, 'warn'); refreshAfterChange(); }
      catch (err) { closeModal(); toast(err.message, 'error'); }
    });
  }

  function refreshAfterChange() {
    const r = currentRoute();
    if (r === 'products') refreshProducts();
    else route();
  }

  // ---------- Stock In ----------
  async function renderStockIn(t) {
    const [pl, hist] = await Promise.all([api('GET', '/api/products'), api('GET', '/api/stock-ins?limit=30')]);
    pl.products.forEach((p) => { state.byId[p.id] = p; });
    const list = pl.products;
    setMain(t, `
      <div class="page-head"><div><h1>Stock In</h1><p>Record goods you have received. Your stock goes up automatically.</p></div></div>
      <div class="grid split-2">
        <section class="card">
          <h2>Record stock received</h2>
          ${list.length ? `
          <form id="stockin-form" novalidate>
            <div class="form-error" role="alert"></div>
            <div class="field"><label for="si-prod">Product *</label><select class="input" id="si-prod" name="product_id">${productOptions(list, '', false)}</select></div>
            <div class="form-grid">
              <div class="field"><label for="si-qty">Quantity received *</label><input class="input" id="si-qty" name="quantity" type="number" min="1" step="1" inputmode="numeric" placeholder="e.g. 10" required /></div>
              <div class="field"><label for="si-cost">Purchase cost per unit *</label><input class="input" id="si-cost" name="unit_cost" type="number" min="0" step="0.01" inputmode="decimal" required /><span class="hint">Pre-filled from the product. Change it if this delivery cost more or less.</span></div>
              <div class="field"><label for="si-date">Date received *</label><input class="input" id="si-date" name="received_date" type="date" max="${todayLocal()}" value="${todayLocal()}" required /></div>
              <div class="field"><label for="si-notes">Notes (optional)</label><input class="input" id="si-notes" name="notes" maxlength="300" placeholder="e.g. Supplier name, invoice no." /></div>
            </div>
            <div class="calc-box" id="si-calc"></div>
            <div class="form-actions"><button class="btn btn-success" type="submit">${svg('down')} Record stock in</button></div>
          </form>` : `<div class="alert alert-info">${svg('box')}<div>You have no products yet. <a href="#/products">Add a product</a> first, then record stock.</div></div>`}
        </section>
        <section class="card">
          <div class="card-head"><h2>Recent stock received</h2></div>
          ${hist.stock_ins.length ? `<div class="table-wrap"><table><thead><tr><th>Date</th><th>Product</th><th class="num">Qty</th><th class="num m-hide">Cost</th><th class="m-hide">Notes</th></tr></thead><tbody>
            ${hist.stock_ins.map((s) => `<tr><td>${fmtDate(s.received_date)}</td><td><b>${esc(s.product_name)}</b><span class="sub">${esc(s.sku)}</span></td><td class="num"><span class="badge badge-in">+${units(s.quantity)}</span></td><td class="num m-hide">${money(s.unit_cost)}</td><td class="m-hide muted small">${esc(s.notes)}</td></tr>`).join('')}
          </tbody></table></div>` : empty('down', 'No stock has been received yet.')}
        </section>
      </div>`);
    const f = $('#stockin-form');
    if (!f) return;
    const sel = f.product_id, qty = f.quantity, cost = f.unit_cost;
    const prefill = () => { const o = sel.selectedOptions[0]; cost.value = o.dataset.cost; calc(); };
    const calc = () => {
      const p = state.byId[sel.value], q = n(qty.value), c = n(cost.value);
      const box = $('#si-calc');
      if (!p) return (box.innerHTML = '');
      const after = p.quantity + (isInt(q) && q > 0 ? q : 0);
      box.innerHTML = `<span>Stock now: <b>${units(p.quantity)}</b></span><span>After receiving: <b style="color:var(--green)">${units(after)}</b></span><span>Value received: <b>${money((isFinite(q) && q > 0 && isFinite(c) ? q * c : 0))}</b></span>`;
    };
    sel.addEventListener('change', prefill);
    [qty, cost].forEach((el) => el.addEventListener('input', calc));
    prefill();
    f.addEventListener('submit', async (e) => {
      e.preventDefault(); clearErr(f);
      const q = n(qty.value), c = n(cost.value);
      if (!sel.value) return showErr(f, 'Please choose a product.');
      if (!isInt(q) || q < 1) return fieldFail(f, 'si-qty', 'Quantity received must be a whole number of 1 or more.');
      if (!isFinite(c) || c < 0) return fieldFail(f, 'si-cost', 'Enter the purchase cost per unit (0 or more).');
      if (!f.received_date.value || f.received_date.value > todayLocal()) return fieldFail(f, 'si-date', 'Date received cannot be in the future.');
      setBusy(f, true, 'Record stock in');
      try {
        const r = await api('POST', '/api/stock-ins', { product_id: Number(sel.value), quantity: q, unit_cost: c, received_date: f.received_date.value, notes: f.notes.value.trim() });
        toast(`${units(q)} unit(s) of ${r.product} received. Stock is now ${units(r.new_quantity)}.`);
        route();
      } catch (err) { showErr(f, err.message); setBusy(f, false, 'Record stock in'); }
    });
  }

  // ---------- Sales ----------
  async function renderSales(t) {
    const [pl, hist] = await Promise.all([api('GET', '/api/products'), api('GET', '/api/sales?limit=30')]);
    pl.products.forEach((p) => { state.byId[p.id] = p; });
    const list = pl.products;
    const sellable = list.filter((p) => p.quantity > 0);
    setMain(t, `
      <div class="page-head"><div><h1>Sales</h1><p>Record what you sold. Stock is deducted automatically.</p></div></div>
      <div class="grid split-2">
        <section class="card">
          <h2>Record a sale</h2>
          ${list.length ? `
          <form id="sale-form" novalidate>
            <div class="form-error" role="alert"></div>
            ${sellable.length ? '' : `<div class="alert alert-low">${svg('alert')}<div>Every product is out of stock. Record stock in before you can sell.</div></div>`}
            <div class="field"><label for="sa-prod">Product *</label><select class="input" id="sa-prod" name="product_id">${productOptions(list, sellable[0]?.id, true)}</select></div>
            <div class="form-grid">
              <div class="field"><label for="sa-qty">Quantity sold *</label><input class="input" id="sa-qty" name="quantity" type="number" min="1" step="1" inputmode="numeric" placeholder="e.g. 8" required /><span class="hint" id="sa-avail"></span></div>
              <div class="field"><label for="sa-price">Selling price per unit *</label><input class="input" id="sa-price" name="unit_price" type="number" min="0" step="0.01" inputmode="decimal" required /><span class="hint">Pre-filled from the product. Change it for discounts.</span></div>
              <div class="field"><label for="sa-date">Date of sale *</label><input class="input" id="sa-date" name="sale_date" type="date" max="${todayLocal()}" value="${todayLocal()}" required /></div>
              <div class="field"><label for="sa-notes">Notes (optional)</label><input class="input" id="sa-notes" name="notes" maxlength="300" placeholder="e.g. Customer name, discount" /></div>
            </div>
            <div class="calc-box" id="sa-calc"></div>
            <div class="form-actions"><button class="btn" type="submit" ${sellable.length ? '' : 'disabled'}>${svg('cart')} Record sale</button></div>
          </form>` : `<div class="alert alert-info">${svg('box')}<div>You have no products yet. <a href="#/products">Add a product</a> first.</div></div>`}
        </section>
        <section class="card">
          <div class="card-head"><h2>Recent sales</h2></div>
          ${hist.sales.length ? `<div class="table-wrap"><table><thead><tr><th>Date</th><th>Product</th><th class="num">Qty</th><th class="num">Total</th></tr></thead><tbody>
            ${hist.sales.map((s) => `<tr><td>${fmtDate(s.sale_date)}</td><td><b>${esc(s.product_name)}</b><span class="sub">${money(s.unit_price)} each</span></td><td class="num">${units(s.quantity)}</td><td class="num"><b>${money(s.total)}</b></td></tr>`).join('')}
          </tbody></table></div>` : empty('cart', 'No sales recorded yet.')}
        </section>
      </div>`);
    const f = $('#sale-form');
    if (!f) return;
    const sel = f.product_id, qty = f.quantity, price = f.unit_price;
    const prefill = () => { const o = sel.selectedOptions[0]; if (!o) return; price.value = o.dataset.price; qty.max = o.dataset.qty; calc(); };
    const calc = () => {
      const p = state.byId[sel.value], q = n(qty.value), pr = n(price.value);
      if (!p) return;
      $('#sa-avail').textContent = `${units(p.quantity)} available`;
      const over = isInt(q) && q > p.quantity;
      qty.classList.toggle('invalid', over);
      const left = p.quantity - (isInt(q) && q > 0 && !over ? q : 0);
      $('#sa-calc').innerHTML = `<span>Sale total: <b>${money(isFinite(q) && isFinite(pr) && q > 0 ? q * pr : 0)}</b></span><span>Stock left after sale: <b style="color:${over ? 'var(--red)' : 'var(--navy)'}">${over ? 'Not enough stock' : units(left)}</b></span>`;
    };
    sel.addEventListener('change', prefill);
    [qty, price].forEach((el) => el.addEventListener('input', calc));
    prefill();
    f.addEventListener('submit', async (e) => {
      e.preventDefault(); clearErr(f);
      const p = state.byId[sel.value], q = n(qty.value), pr = n(price.value);
      if (!p) return showErr(f, 'Please choose a product.');
      if (!isInt(q) || q < 1) return fieldFail(f, 'sa-qty', 'Quantity sold must be a whole number of 1 or more.');
      if (q > p.quantity) return fieldFail(f, 'sa-qty', p.quantity === 0 ? `${p.name} is out of stock.` : `Not enough stock. Only ${units(p.quantity)} unit(s) are available.`);
      if (!isFinite(pr) || pr < 0) return fieldFail(f, 'sa-price', 'Enter the selling price per unit (0 or more).');
      if (!f.sale_date.value || f.sale_date.value > todayLocal()) return fieldFail(f, 'sa-date', 'Date of sale cannot be in the future.');
      setBusy(f, true, 'Record sale');
      try {
        const r = await api('POST', '/api/sales', { product_id: Number(sel.value), quantity: q, unit_price: pr, sale_date: f.sale_date.value, notes: f.notes.value.trim() });
        toast(`Sale recorded: ${units(q)} × ${r.product} = ${money(r.total)}. Stock left: ${units(r.new_quantity)}.`);
        route();
      } catch (err) { showErr(f, err.message); setBusy(f, false, 'Record sale'); }
    });
  }

  // ---------- Reports ----------
  async function renderReports(t) {
    const f = state.reportFilter || { from: '', to: '', type: 'all' };
    state.reportFilter = f;
    const qs = new URLSearchParams(); if (f.from) qs.set('from', f.from); if (f.to) qs.set('to', f.to);
    const d = await api('GET', '/api/reports?' + qs.toString());
    const growth = d.plan === 'growth';
    const tabs = [['summary', 'Summary'], ['stock', 'Stock levels'], ['movements', 'Movement history'], ['sold', 'Products sold'], ['low', 'Low stock']];
    const tab = state.reportTab;
    const periodLabel = d.from || d.to ? `${d.from ? fmtDate(d.from) : 'start'} to ${d.to ? fmtDate(d.to) : 'today'}` : 'All time';
    let body = '';
    if (tab === 'summary') {
      body = `
        <div class="grid stats">
          ${stat('cart', 'Sales revenue', money(d.sales.revenue), `${units(d.sales.transactions)} sale(s) · selling value, not profit`)}
          ${stat('chart', 'Inventory cost value', money(d.inventory.value), `${units(d.inventory.units)} units on hand (today)`)}
          ${stat('cart', 'Units sold', units(d.sales.units_sold), 'In the selected period')}
          ${stat('down', 'Stock received', units(d.received.units), `Cost ${money(d.received.cost)} in the period`)}
        </div>
        <div class="alert alert-info" style="margin-top:1rem">${svg('alert')}<div><b>Sales revenue is not profit.</b> Revenue = quantity sold × selling price. Inventory cost value = units on hand × purchase cost. They measure different things, so do not compare them as profit.</div></div>`;
    } else if (tab === 'stock') {
      body = d.stock.length ? `<div class="table-wrap"><table><thead><tr><th>Product</th><th class="num">Qty</th><th class="num m-hide">Cost / unit</th><th class="num">Inventory cost value</th><th class="num m-hide">Sell price</th><th>Status</th></tr></thead><tbody>
        ${d.stock.map((p) => `<tr class="${p.is_low ? 'row-low' : ''}"><td><b>${esc(p.name)}</b><span class="sub">${esc(p.sku)} · ${esc(p.category)}</span></td><td class="num"><b>${units(p.quantity)}</b></td><td class="num m-hide">${money(p.purchase_cost)}</td><td class="num">${money(p.stock_value)}</td><td class="num m-hide">${money(p.selling_price)}</td><td>${p.quantity === 0 ? '<span class="badge badge-out">Out</span>' : p.is_low ? '<span class="badge badge-low">Low</span>' : '<span class="badge badge-ok">OK</span>'}</td></tr>`).join('')}
        <tr><td><b>Total</b></td><td class="num"><b>${units(d.inventory.units)}</b></td><td class="m-hide"></td><td class="num"><b>${money(d.inventory.value)}</b></td><td class="m-hide"></td><td></td></tr>
      </tbody></table></div>` : empty('box', 'No products yet.');
    } else if (tab === 'movements') {
      const rows = d.movements.filter((m) => f.type === 'all' || m.type === f.type);
      body = `<div class="toolbar">
          <select class="input" id="rf-type" aria-label="Movement type" style="flex:0 1 200px">
            ${[['all', 'All movement types'], ['opening', 'Opening stock'], ['stock_in', 'Stock in'], ['sale', 'Sales'], ['adjustment', 'Count corrections']].map(([k, l]) => `<option value="${k}" ${f.type === k ? 'selected' : ''}>${l}</option>`).join('')}
          </select></div>
        ${rows.length ? `<div class="table-wrap"><table><thead><tr><th>Date</th><th>Product</th><th>Type</th><th class="num">Change</th><th class="num">Balance after</th><th class="m-hide">Notes</th></tr></thead><tbody>
          ${rows.map((m) => `<tr><td>${fmtDate(m.movement_date)}</td><td><b>${esc(m.product_name)}</b><span class="sub">${esc(m.sku)}</span></td><td>${typeBadge(m.type)}</td><td class="num">${change(m.quantity_change)}</td><td class="num">${units(m.balance_after)}</td><td class="m-hide muted small">${esc(m.notes)}</td></tr>`).join('')}
        </tbody></table></div>` : empty('box', 'No movements in this period.')}`;
    } else if (tab === 'sold') {
      body = d.sold_by_product.length ? `<div class="table-wrap"><table><thead><tr><th>Product</th><th class="num">Units sold</th><th class="num">Sales revenue</th></tr></thead><tbody>
        ${d.sold_by_product.map((s) => `<tr><td><b>${esc(s.name)}</b><span class="sub">${esc(s.sku)}</span></td><td class="num">${units(s.units_sold)}</td><td class="num"><b>${money(s.revenue)}</b></td></tr>`).join('')}
      </tbody></table></div><p class="small muted" style="margin-top:.6rem">Sales revenue, not profit.</p>` : empty('cart', 'No sales in this period.');
    } else if (tab === 'low') {
      const low = d.stock.filter((p) => p.is_low);
      body = low.length ? `<div class="table-wrap"><table><thead><tr><th>Product</th><th class="num">Qty now</th><th class="num">Alert at</th><th>Status</th></tr></thead><tbody>
        ${low.map((p) => `<tr class="row-low"><td><b>${esc(p.name)}</b><span class="sub">${esc(p.sku)}</span></td><td class="num"><b>${units(p.quantity)}</b></td><td class="num">${units(p.low_stock_threshold)}</td><td>${p.quantity === 0 ? '<span class="badge badge-out">Out of stock</span>' : '<span class="badge badge-low">Restock</span>'}</td></tr>`).join('')}
      </tbody></table></div>` : `<div class="alert alert-ok">${svg('check')}<div>No products are at or below their low-stock level.</div></div>`;
    }
    const showDates = tab === 'movements' || tab === 'sold' || tab === 'summary';
    setMain(t, `
      <div class="page-head"><div><h1>Inventory Reports</h1><p>Stock levels, movements and sales. Period: ${esc(periodLabel)}.</p></div>
        <div class="toolbar" style="margin:0">
          ${growth ? `<a class="btn btn-secondary btn-sm" href="/api/reports/export?type=stock">Export stock CSV</a><a class="btn btn-secondary btn-sm" href="/api/reports/export?type=movements">Export movements CSV</a><a class="btn btn-secondary btn-sm" href="/api/reports/export?type=sales">Export sales CSV</a>`
            : `<span class="badge badge-neutral" style="padding:.5rem .8rem">${svg('lock', 14)} CSV export: Growth plan</span>`}
        </div>
      </div>
      ${showDates ? `<section class="card" style="margin-bottom:1rem"><div class="toolbar" style="margin:0">
        <div class="field" style="margin:0;flex:1 1 180px"><label for="rf-from">From</label><input class="input" type="date" id="rf-from" value="${f.from}" max="${todayLocal()}" /></div>
        <div class="field" style="margin:0;flex:1 1 180px"><label for="rf-to">To</label><input class="input" type="date" id="rf-to" value="${f.to}" max="${todayLocal()}" /></div>
        <button class="btn btn-secondary" data-action="report-clear" style="align-self:flex-end">Show all time</button>
      </div></section>` : `<div class="note-box" style="margin-bottom:1rem">Stock levels and low-stock items always show the current position.</div>`}
      <section class="card">
        <div class="tabs" role="tablist">${tabs.map(([k, l]) => `<button role="tab" class="tab ${tab === k ? 'active' : ''}" data-action="report-tab" data-tab="${k}">${l}</button>`).join('')}</div>
        ${body}
      </section>`);
    const from = $('#rf-from'), to = $('#rf-to');
    if (from) {
      const reload = () => { f.from = from.value; f.to = to.value; if (f.from && f.to && f.from > f.to) { toast('"From" date must be before "To" date.', 'warn'); return; } route(); };
      from.addEventListener('change', reload); to.addEventListener('change', reload);
    }
    const rt = $('#rf-type'); if (rt) rt.addEventListener('change', () => { f.type = rt.value; route(); });
  }

  // ---------- Settings ----------
  async function renderSettings(t) {
    const u = state.user;
    const growth = u.plan === 'growth';
    setMain(t, `
      <div class="page-head"><div><h1>Settings</h1><p>Your business profile, password and plan.</p></div></div>
      <div class="grid split-2">
        <section class="card">
          <h2>Business profile</h2>
          <form id="settings-form" novalidate>
            <div class="form-error" role="alert"></div>
            <div class="field"><label for="st-biz">Business name *</label><input class="input" id="st-biz" name="business_name" maxlength="120" value="${esc(u.business_name)}" required /></div>
            <div class="field"><label for="st-owner">Your name *</label><input class="input" id="st-owner" name="owner_name" maxlength="80" value="${esc(u.owner_name)}" required /></div>
            <div class="field"><label for="st-cur">Currency symbol</label><select class="input" id="st-cur" name="currency">${CURRENCIES.map((c) => `<option ${c === u.currency ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select><span class="hint">Used on all amounts in the app.</span></div>
            <div class="field"><label>Email (login)</label><input class="input" value="${esc(u.email)}" disabled /></div>
            <div class="form-actions"><button class="btn" type="submit">Save profile</button></div>
          </form>
        </section>
        <section class="card">
          <h2>Change password</h2>
          <form id="password-form" novalidate>
            <div class="form-error" role="alert"></div>
            <div class="field"><label for="pw-cur">Current password *</label><input class="input" id="pw-cur" type="password" autocomplete="current-password" required /></div>
            <div class="field"><label for="pw-new">New password *</label><input class="input" id="pw-new" type="password" autocomplete="new-password" required /><span class="hint">At least 6 characters.</span></div>
            <div class="field"><label for="pw-new2">Confirm new password *</label><input class="input" id="pw-new2" type="password" autocomplete="new-password" required /></div>
            <div class="form-actions"><button class="btn" type="submit">Update password</button></div>
          </form>
        </section>
      </div>
      <section class="card" style="margin-top:1rem">
        <div class="card-head"><h2>Plan</h2><span class="badge badge-info">Current: ${growth ? 'Growth' : 'Starter'}</span></div>
        <div class="grid split-2">
          <div class="plan ${!growth ? 'current' : ''}"><h3>Starter</h3><div class="price">Free</div>
            <ul><li>Up to 50 products</li><li>Stock-in and sales recording</li><li>Automatic stock updates</li><li>Basic dashboard and stock reports</li><li>Low-stock warnings</li></ul></div>
          <div class="plan ${growth ? 'current' : ''}"><h3>Growth</h3><div class="price">Coming soon</div>
            <ul><li>Unlimited products</li><li>Advanced reports and full movement history</li><li>Low-stock notifications</li><li>Exportable CSV reports</li></ul></div>
        </div>
        <p class="small muted" style="margin-top:.8rem">Payments are not live yet. Your plan is set by Stock2sure during the pilot, and the upgrade button will appear when subscriptions open.</p>
      </section>`);
    $('#settings-form').addEventListener('submit', async (e) => {
      e.preventDefault(); const f = e.target; clearErr(f);
      const v = { business_name: f.business_name.value.trim(), owner_name: f.owner_name.value.trim(), currency: f.currency.value };
      if (v.business_name.length < 2) return showErr(f, 'Business name must be at least 2 characters.');
      if (v.owner_name.length < 2) return showErr(f, 'Your name must be at least 2 characters.');
      setBusy(f, true);
      try { const r = await api('PUT', '/api/settings', v); state.user = r.user; toast('Business profile saved.'); route(); }
      catch (err) { showErr(f, err.message); setBusy(f, false); }
    });
    $('#password-form').addEventListener('submit', async (e) => {
      e.preventDefault(); const f = e.target; clearErr(f);
      if (f['pw-new'].value.length < 6) return showErr(f, 'New password must be at least 6 characters.');
      if (f['pw-new'].value !== f['pw-new2'].value) return showErr(f, 'The new passwords do not match.');
      setBusy(f, true);
      try { await api('POST', '/api/settings/password', { current: f['pw-cur'].value, next: f['pw-new'].value }); toast('Password updated.'); f.reset(); setBusy(f, false); }
      catch (err) { showErr(f, err.message); setBusy(f, false); }
    });
  }

  // ---------- Actions ----------
  async function logout() {
    try { await api('POST', '/api/auth/logout'); } catch (e) { /* ignore */ }
    state.user = null; state.byId = {};
    toast('You have logged out.');
    navigate('login'); route();
  }

  const actions = {
    logout: () => logout(),
    'auth-mode': (el) => { state.authMode = el.dataset.mode; renderAuth(); },
    'demo-login': async () => {
      const f = $('#login-form');
      f.email.value = 'yel-demo@stock2sure.app'; f.password.value = 'YELDemo2026';
      doLogin(f);
    },
    'reset-demo': async (el) => {
      if (!confirm('Reset the demo to its starting figures (School Bag: 22 units, ₦110,000 stock value, ₦60,000 sales)?')) return;
      el.disabled = true;
      try { await api('POST', '/api/demo/reset'); toast('Demo reset to starting figures.'); route(); }
      catch (e) { toast(e.message, 'error'); el.disabled = false; }
    },
    'close-modal': () => closeModal(),
    'new-product': () => productModal(null),
    'edit-product': (el) => productModal(state.byId[el.dataset.id]),
    'count-product': (el) => countModal(state.byId[el.dataset.id]),
    'delete-product': (el) => confirmDelete(state.byId[el.dataset.id]),
    'p-status': (el) => { state.productFilter.status = el.dataset.status; refreshProducts(); },
    'report-tab': (el) => { state.reportTab = el.dataset.tab; route(); },
    'report-clear': () => { state.reportFilter = { from: '', to: '', type: 'all' }; route(); },
  };
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-action]');
    if (!el || el.disabled) return;
    const fn = actions[el.dataset.action];
    if (fn) { e.preventDefault(); fn(el); }
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });

  // ---------- Boot ----------
  (async function init() {
    try { state.user = (await api('GET', '/api/auth/me')).user; } catch (e) { state.user = null; }
    if (!location.hash) location.hash = state.user ? '#/dashboard' : '#/login';
    window.addEventListener('hashchange', () => { closeModal(); route(); });
    route();
  })();
})();

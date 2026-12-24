// ============================================================================
// XC MEN Customer Storefront — Home, Catalog & Product Detail Views
// Flipkart-inspired high-clarity shelves, filters, sticky PDP & reviews.
// Each colour is an independent product document (no colourway grouping).
// ============================================================================

import {
  db, COLLECTIONS, collection, query, where, getDocs, addDoc, serverTimestamp, friendlyError
} from './firebase.js';
import {
  esc, safeUrl, icon, fmtDate, fmtNum, sortSizes, totalStockOf,
  computeProductPricing, checkPincode, buildWhatsAppUrl, debounce
} from './utils.js';

// ---------- Reusable Product Card ----------
export function renderProductCard(p, app) {
  const { state, fmtMoney } = app;
  const img = safeUrl((p.images || [])[0] || '');
  const pricing = computeProductPricing(p, state.marketing);
  const stock = totalStockOf(p);
  const wished = app.isWishlisted(p.id);
  const rev = app.getProductRating(p.id);

  return `
    <article class="prod-card" data-pid="${esc(p.id)}">
      <button type="button" class="wish-fab ${wished ? 'active' : ''}" data-wish="${esc(p.id)}" aria-label="${wished ? 'Remove from wishlist' : 'Add to wishlist'}">
        ${icon('heart', 16, wished)}
      </button>
      ${pricing.flashName ? `<span class="deal-tag">${esc(pricing.flashName)}</span>` : ''}
      <a href="#product/${esc(p.id)}" class="prod-card-media">
        ${img ? `<img src="${esc(img)}" alt="${esc(p.title)}" loading="lazy" />` : `<span class="prod-ph">NO IMAGE</span>`}
        ${stock <= 0 ? `<span class="oos-tag">OUT OF STOCK</span>` : ''}
      </a>
      <a href="#product/${esc(p.id)}" class="prod-card-body">
        <div class="prod-brand truncate">${esc(p.brandName || p.categoryName || app.storeName())}</div>
        <div class="prod-title clamp-2" title="${esc(p.title)}">${esc(p.title)}</div>
        <div class="prod-meta-row">
          ${rev.count ? `<span class="rating-pill">${rev.avg.toFixed(1)} ${icon('star', 11)}</span><span>(${rev.count})</span>` : `<span class="style-code-badge">${esc((p.styleCode || 'XC').toUpperCase())}</span>`}
          <span class="truncate"><span class="swatch-dot" style="background:${esc(p.colourHex || '#141619')}"></span>${esc(p.colour || 'Standard')}</span>
        </div>
        <div class="prod-price-row">
          <span class="price-val">${esc(fmtMoney(pricing.price))}</span>
          ${pricing.originalPrice > pricing.price ? `<span class="price-mrp">${esc(fmtMoney(pricing.originalPrice))}</span>` : ''}
          ${pricing.discountPct > 0 ? `<span class="price-off">${pricing.discountPct}% off</span>` : ''}
        </div>
      </a>
    </article>`;
}

export function bindProductCardActions(container, app) {
  container.querySelectorAll('[data-wish]').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      await app.toggleWishlist(btn.dataset.wish, btn);
    });
  });
}

// ---------- Home View ----------
export async function renderHome(root, { app }) {
  const { state, fmtMoney } = app;
  const hp = state.homepage;
  const store = state.store;
  const products = state.products;
  const categories = state.categories;
  const hero = hp.hero || {};
  const heroImg = safeUrl(hero.imageUrl || '');
  const freeAt = Number(store.freeShippingThreshold ?? 1499);
  const retDays = Number(store.returnWindowDays ?? 7);

  // Flash sale products
  const today = new Date().toISOString().slice(0, 10);
  const activeFlash = (state.marketing?.flashSales || []).filter(fs => {
    if (!fs || fs.active === false) return false;
    if (fs.startDate && fs.startDate > today) return false;
    if (fs.endDate && fs.endDate < today) return false;
    return true;
  });
  const flashProducts = activeFlash.length
    ? products.filter(p => computeProductPricing(p, state.marketing).flashName).slice(0, 10)
    : [];

  // Curated collection helper
  const pickSection = (key, fallbackList) => {
    const tokens = (state.marketing?.collections?.[key] || []).map(v => String(v || '').toUpperCase());
    if (tokens.length) {
      const matched = products.filter(p => tokens.includes(String(p.styleCode || '').toUpperCase()) || tokens.includes(String(p.id).toUpperCase()));
      if (matched.length) return matched;
    }
    return fallbackList;
  };

  const featuredProds = products.filter(p => p.featured);
  const newestProds = [...products].sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
  const trendingList = pickSection('trending', featuredProds.length ? featuredProds : products);
  const newList = pickSection('newArrivals', newestProds);
  const bestList = pickSection('bestsellers', products);

  const featuredCats = (hp.featuredCategoryIds || []).length
    ? categories.filter(c => hp.featuredCategoryIds.includes(c.id))
    : categories.slice(0, 9);

  const activeBans = (hp.banners || []).filter(b => b.active !== false);
  const sectionsCfg = hp.sections || {};

  const renderShelfSection = (key, defaultTitle, items, linkSort = 'newest') => {
    const cfg = sectionsCfg[key] || { heading: defaultTitle, visible: true, limit: 8 };
    if (cfg.visible === false || !items.length) return '';
    const slice = items.slice(0, Math.max(2, Number(cfg.limit || 8)));
    return `
      <section class="section-block">
        <div class="section-head">
          <div>
            <h2>${esc(cfg.heading || defaultTitle)}</h2>
            <div class="section-sub">${slice.length} picked style${slice.length === 1 ? '' : 's'}</div>
          </div>
          <a href="#catalog?sort=${encodeURIComponent(linkSort)}" class="view-all-btn">VIEW ALL</a>
        </div>
        <div class="prod-grid">${slice.map(p => renderProductCard(p, app)).join('')}</div>
      </section>`;
  };

  root.innerHTML = `
    ${hero.active !== false ? `
      <section class="hero-banner ${heroImg ? 'has-img' : ''}" style="${heroImg ? `background-image:url('${esc(heroImg)}')` : ''}">
        <div class="hero-scrim"></div>
        <div class="hero-content">
          ${hero.eyebrow ? `<span class="hero-eyebrow">${esc(hero.eyebrow)}</span>` : ''}
          <h1>${esc(hero.headline || 'Everyday Menswear, Upgraded.')}</h1>
          ${hero.subheadline ? `<p>${esc(hero.subheadline)}</p>` : ''}
          <div class="btn-row">
            <a href="${esc(safeUrl(hero.ctaUrl || '#catalog') || '#catalog')}" class="btn btn-amber btn-lg">${esc(hero.ctaText || 'Shop Collection')}</a>
            <a href="#catalog?stock=in" class="btn btn-outline btn-lg" style="background:rgba(255,255,255,0.12);color:#fff;border-color:rgba(255,255,255,0.45)">In Stock Now</a>
          </div>
        </div>
      </section>` : ''}

    <section class="trust-strip">
      <div class="trust-item"><div class="trust-ico">${icon('truck', 18)}</div><div><strong>Fast India Delivery</strong><span>${esc(fmtMoney(store.flatShippingFee ?? 99))} KL · ${esc(fmtMoney(store.outsideKeralaShippingFee ?? 199))} outside</span></div></div>
      <div class="trust-item"><div class="trust-ico">${icon('return', 18)}</div><div><strong>Strict ${retDays}-Day Returns</strong><span>Unused &amp; tags intact</span></div></div>
      <div class="trust-item"><div class="trust-ico">${icon('shield', 18)}</div><div><strong>COD &amp; Manual UPI</strong><span>Verified safe orders</span></div></div>
      <div class="trust-item"><div class="trust-ico">${icon('tag', 18)}</div><div><strong>Free Shipping</strong><span>${freeAt > 0 ? `Above ${esc(fmtMoney(freeAt))}` : 'On all orders'}</span></div></div>
    </section>

    ${flashProducts.length ? `
      <section class="section-block">
        <div class="section-head flash-head">
          <div>
            <h2>Top Flash Deals <span class="flash-badge">${icon('bolt', 12)} LIVE</span></h2>
            <div class="section-sub">Limited-time discounts applied automatically</div>
          </div>
          <a href="#catalog?deals=1" class="view-all-btn">VIEW ALL</a>
        </div>
        <div class="prod-shelf">${flashProducts.map(p => renderProductCard(p, app)).join('')}</div>
      </section>` : ''}

    ${featuredCats.length ? `
      <section class="section-block">
        <div class="section-head">
          <div><h2>Shop by Category</h2><div class="section-sub">Browse our core menswear essentials</div></div>
          <a href="#catalog" class="view-all-btn">ALL ITEMS</a>
        </div>
        <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(125px,1fr));gap:10px;padding:14px 16px">
          ${featuredCats.map(c => {
            const cImg = safeUrl(c.imageUrl || c.image || '');
            return `<a href="#catalog?cat=${encodeURIComponent(c.id)}" style="display:flex;flex-direction:column;align-items:center;gap:6px;padding:10px 6px;border:1px solid var(--border-light);border-radius:4px;text-align:center;background:#fff">
              <div class="cat-chip-img" style="width:62px;height:62px">${cImg ? `<img src="${esc(cImg)}" alt="${esc(c.name)}" />` : esc((c.name || 'X').replace(/[^A-Za-z0-9]/g, '').slice(0, 2).toUpperCase())}</div>
              <span class="fw-600 text-sm truncate" style="max-width:100%">${esc(c.name)}</span>
            </a>`;
          }).join('')}
        </div>
      </section>` : ''}

    ${activeBans.length ? `
      <section class="promo-grid">
        ${activeBans.map(b => {
          const bImg = safeUrl(b.imageUrl || '');
          return `<a href="${esc(safeUrl(b.ctaUrl || '#catalog') || '#catalog')}" class="promo-card" style="${bImg ? `background-image:url('${esc(bImg)}')` : ''}">
            <h3>${esc(b.heading || 'Featured Offer')}</h3>
            ${b.description ? `<p>${esc(b.description)}</p>` : ''}
            ${b.ctaText ? `<span class="promo-cta">${esc(b.ctaText)} →</span>` : ''}
          </a>`;
        }).join('')}
      </section>` : ''}

    ${renderShelfSection('trending', 'Trending Now', trendingList, 'featured')}
    ${renderShelfSection('newArrivals', 'New Arrivals', newList, 'newest')}
    ${renderShelfSection('bestsellers', 'Bestsellers', bestList, 'price_asc')}

    ${!products.length ? `
      <section class="section-block">
        <div class="empty-state">
          <h3>Catalog is being stocked</h3>
          <p>No active products are published yet. Check back shortly!</p>
        </div>
      </section>` : ''}
  `;

  bindProductCardActions(root, app);
}

// ---------- Catalog View (Filters + Search + Sort + Grid) ----------
let catalogUi = { page: 1, mobileFilter: false };

export async function renderCatalog(root, { app, queryParams = {} }) {
  const { state, fmtMoney } = app;
  const q = (queryParams.q || '').trim();
  const cat = queryParams.cat || '';
  const brand = queryParams.brand || '';
  const size = (queryParams.size || '').toUpperCase();
  const stock = queryParams.stock || '';
  const deals = queryParams.deals === '1';
  const maxPrice = queryParams.maxPrice ? Number(queryParams.maxPrice) : 0;
  const sort = queryParams.sort || 'featured';

  const allSizes = sortSizes([...new Set(state.products.flatMap(p => Object.keys(p.sizeStock || {})))]);

  let list = state.products.filter(p => {
    if (q) {
      const hay = [p.title, p.styleCode, p.colour, p.categoryName, p.brandName, p.fabric, p.fit, ...(p.tags || [])].join(' ').toLowerCase();
      if (!hay.includes(q.toLowerCase())) return false;
    }
    if (cat && p.categoryId !== cat && p.categoryName !== cat && p.category !== cat) return false;
    if (brand && p.brandId !== brand && p.brandName !== brand && p.brand !== brand) return false;
    if (size) {
      const qty = Number(p.sizeStock?.[size] ?? 0);
      if (qty <= 0) return false;
    }
    if (stock === 'in' && totalStockOf(p) <= 0) return false;
    if (deals && !computeProductPricing(p, state.marketing).flashName) return false;
    if (maxPrice > 0 && computeProductPricing(p, state.marketing).price > maxPrice) return false;
    return true;
  });

  list.sort((a, b) => {
    const pa = computeProductPricing(a, state.marketing).price;
    const pb = computeProductPricing(b, state.marketing).price;
    if (sort === 'price_asc') return pa - pb;
    if (sort === 'price_desc') return pb - pa;
    if (sort === 'newest') return (b.createdAtMs || 0) - (a.createdAtMs || 0);
    return (b.featured ? 1 : 0) - (a.featured ? 1 : 0) || (b.createdAtMs || 0) - (a.createdAtMs || 0);
  });

  const pageSize = 20;
  const totalPages = Math.max(1, Math.ceil(list.length / pageSize));
  const page = Math.min(Math.max(1, catalogUi.page), totalPages);
  const pageRows = list.slice((page - 1) * pageSize, page * pageSize);

  const buildUrl = (patch = {}) => {
    const next = { q, cat, brand, size, stock, deals: deals ? '1' : '', maxPrice: maxPrice || '', sort, ...patch };
    const sp = new URLSearchParams();
    Object.entries(next).forEach(([k, v]) => { if (v) sp.set(k, String(v)); });
    const qs = sp.toString();
    return `#catalog${qs ? `?${qs}` : ''}`;
  };

  const activeCatName = state.categories.find(c => c.id === cat || c.name === cat)?.name || cat;

  root.innerHTML = `
    <div class="breadcrumbs">
      <a href="#home">Home</a> <span>›</span>
      <span>${esc(q ? `Search: "${q}"` : (activeCatName || (deals ? 'Flash Deals' : 'All Products')))}</span>
    </div>

    <div class="catalog-layout">
      <aside class="filter-panel ${catalogUi.mobileFilter ? 'mobile-open' : ''}" id="cat-filter-panel">
        <div class="filter-head">
          <h3>Filters</h3>
          <div class="btn-row" style="gap:6px">
            <a href="#catalog" class="text-xs fw-700 text-brand">CLEAR ALL</a>
            <button type="button" class="btn btn-sm btn-outline mobile-filter-btn" id="close-filters">${icon('close', 14)}</button>
          </div>
        </div>

        <div class="filter-group">
          <h4>Category</h4>
          <label class="filter-check"><input type="radio" name="f-cat" value="" ${!cat ? 'checked' : ''} /> All Categories</label>
          ${state.categories.map(c => `<label class="filter-check"><input type="radio" name="f-cat" value="${esc(c.id)}" ${cat === c.id ? 'checked' : ''} /> ${esc(c.name)}</label>`).join('')}
        </div>

        ${state.brands.length ? `
          <div class="filter-group">
            <h4>Brand</h4>
            <label class="filter-check"><input type="radio" name="f-brand" value="" ${!brand ? 'checked' : ''} /> All Brands</label>
            ${state.brands.map(b => `<label class="filter-check"><input type="radio" name="f-brand" value="${esc(b.id)}" ${brand === b.id ? 'checked' : ''} /> ${esc(b.name)}</label>`).join('')}
          </div>` : ''}

        ${allSizes.length ? `
          <div class="filter-group">
            <h4>Size (In Stock)</h4>
            <div class="size-filter-grid">
              ${allSizes.map(sz => `<button type="button" class="size-chip-btn ${size === sz ? 'active' : ''}" data-fsize="${esc(sz)}">${esc(sz)}</button>`).join('')}
            </div>
          </div>` : ''}

        <div class="filter-group">
          <h4>Max Price</h4>
          <select id="f-maxprice" style="width:100%;height:34px;border:1px solid var(--border);border-radius:3px;padding:0 8px">
            <option value="">Any Price</option>
            ${[499, 999, 1499, 1999, 2999, 4999].map(v => `<option value="${v}" ${maxPrice === v ? 'selected' : ''}>Under ${esc(fmtMoney(v))}</option>`).join('')}
          </select>
        </div>

        <div class="filter-group" style="border-bottom:0">
          <h4>Availability &amp; Offers</h4>
          <label class="filter-check"><input type="checkbox" id="f-instock" ${stock === 'in' ? 'checked' : ''} /> Exclude Out of Stock</label>
          <label class="filter-check"><input type="checkbox" id="f-deals" ${deals ? 'checked' : ''} /> Flash Deals Only</label>
        </div>
      </aside>

      <section class="card-box">
        <div class="catalog-topbar">
          <div>
            <strong style="font-size:15.5px">${esc(q ? `Results for "${q}"` : (activeCatName || (deals ? 'Flash Deals' : 'Menswear Collection')))}</strong>
            <span class="text-xs text-muted" style="margin-left:8px">(Showing ${pageRows.length} of ${list.length})</span>
          </div>
          <div class="btn-row">
            <button type="button" class="btn btn-sm btn-outline mobile-filter-btn" id="open-filters">${icon('filter', 13)} Filters</button>
            <div class="sort-tabs">
              <span class="text-xs fw-700 text-muted">Sort By</span>
              ${[['featured', 'Popularity'], ['newest', 'Newest First'], ['price_asc', 'Price -- Low to High'], ['price_desc', 'Price -- High to Low']].map(([k, lbl]) =>
                `<button type="button" class="sort-tab ${sort === k ? 'active' : ''}" data-sort="${k}">${lbl}</button>`).join('')}
            </div>
          </div>
        </div>

        ${pageRows.length ? `
          <div class="prod-grid tight">${pageRows.map(p => renderProductCard(p, app)).join('')}</div>
          ${totalPages > 1 ? `
            <div style="padding:14px 16px;border-top:1px solid var(--border-light);display:flex;justify-content:center;align-items:center;gap:12px">
              <button type="button" class="btn btn-sm btn-outline" id="pg-prev" ${page <= 1 ? 'disabled' : ''}>Prev</button>
              <span class="text-sm fw-600">Page ${page} of ${totalPages}</span>
              <button type="button" class="btn btn-sm btn-outline" id="pg-next" ${page >= totalPages ? 'disabled' : ''}>Next</button>
            </div>` : ''}
        ` : `
          <div class="empty-state">
            <h3>No products match your filters</h3>
            <p>Try clearing a filter or searching with a different keyword or style code.</p>
            <a href="#catalog" class="btn btn-primary btn-sm mt-2">View All Products</a>
          </div>`}
      </section>
    </div>
  `;

  const go = (patch) => { catalogUi.page = 1; catalogUi.mobileFilter = false; app.navigate(buildUrl(patch)); };
  root.querySelectorAll('[name="f-cat"]').forEach(el => el.onchange = () => go({ cat: el.value }));
  root.querySelectorAll('[name="f-brand"]').forEach(el => el.onchange = () => go({ brand: el.value }));
  root.querySelectorAll('[data-fsize]').forEach(el => el.onclick = () => go({ size: size === el.dataset.fsize ? '' : el.dataset.fsize }));
  root.querySelector('#f-maxprice').onchange = (e) => go({ maxPrice: e.target.value });
  root.querySelector('#f-instock').onchange = (e) => go({ stock: e.target.checked ? 'in' : '' });
  root.querySelector('#f-deals').onchange = (e) => go({ deals: e.target.checked ? '1' : '' });
  root.querySelectorAll('[data-sort]').forEach(el => el.onclick = () => go({ sort: el.dataset.sort }));
  root.querySelector('#pg-prev')?.addEventListener('click', () => { catalogUi.page = page - 1; renderCatalog(root, { app, queryParams }); window.scrollTo(0, 0); });
  root.querySelector('#pg-next')?.addEventListener('click', () => { catalogUi.page = page + 1; renderCatalog(root, { app, queryParams }); window.scrollTo(0, 0); });
  root.querySelector('#open-filters')?.addEventListener('click', () => { root.querySelector('#cat-filter-panel').classList.add('mobile-open'); });
  root.querySelector('#close-filters')?.addEventListener('click', () => { root.querySelector('#cat-filter-panel').classList.remove('mobile-open'); });

  bindProductCardActions(root, app);
}

// ---------- Product Detail Page (Sticky Flipkart 2-Col) ----------
export async function renderProductDetail(root, { app, productId }) {
  const { state, fmtMoney } = app;
  const p = state.products.find(x => x.id === productId);
  if (!p) {
    root.innerHTML = `<div class="card-box empty-state"><h3>Product not found</h3><p>This product may be unavailable or removed.</p><a href="#catalog" class="btn btn-primary btn-sm mt-2">Browse Catalog</a></div>`;
    return;
  }

  const imgs = (p.images || []).map(safeUrl).filter(Boolean);
  const sizes = sortSizes(Object.keys(p.sizeStock || {}));
  let selectedSize = sizes.find(sz => Number(p.sizeStock[sz] || 0) > 0) || sizes[0] || '';
  const pricing = computeProductPricing(p, state.marketing);
  const totalStock = totalStockOf(p);
  const wished = app.isWishlisted(p.id);
  const revSummary = app.getProductRating(p.id);
  const productReviews = state.reviews.filter(r => r.productId === p.id).sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
  const related = state.products.filter(x => x.id !== p.id && x.categoryId === p.categoryId).slice(0, 4);
  const retDays = Number(state.store.returnWindowDays ?? 7);

  const waPhone = state.store.supportWhatsApp || state.store.supportPhone || '';
  const buildWaOrderLink = () => buildWhatsAppUrl(
    waPhone,
    `Hi ${app.storeName()}, I would like to order:\n• Product: ${p.title}\n• Style Code: ${(p.styleCode || '').toUpperCase()}\n• Colour: ${p.colour || 'Standard'}\n• Size: ${selectedSize || 'Standard'}\n• Price: ${fmtMoney(pricing.price)}\nPlease confirm availability.`
  );

  root.innerHTML = `
    <div class="breadcrumbs">
      <a href="#home">Home</a> <span>›</span>
      <a href="#catalog?cat=${encodeURIComponent(p.categoryId || '')}">${esc(p.categoryName || 'Catalog')}</a> <span>›</span>
      <span>${esc(p.title)}</span>
    </div>

    <div class="pdp-card">
      <div class="pdp-left">
        <div class="pdp-gallery">
          <div class="pdp-thumbs" id="pdp-thumbs">
            ${imgs.map((src, i) => `<button type="button" class="pdp-thumb ${i === 0 ? 'active' : ''}" data-img="${i}"><img src="${esc(src)}" alt="View ${i + 1}" /></button>`).join('')}
          </div>
          <div class="pdp-main-img">
            <button type="button" class="wish-fab ${wished ? 'active' : ''}" id="pdp-wish" aria-label="Toggle wishlist">${icon('heart', 17, wished)}</button>
            ${imgs.length ? `<img id="pdp-main" src="${esc(imgs[0])}" alt="${esc(p.title)}" />` : `<span class="prod-ph">NO IMAGE</span>`}
          </div>
        </div>

        <div class="pdp-cta-grid">
          <button type="button" class="btn btn-amber btn-lg" id="pdp-add-cart" ${totalStock <= 0 ? 'disabled' : ''}>ADD TO CART</button>
          <button type="button" class="btn btn-orange btn-lg" id="pdp-buy-now" ${totalStock <= 0 ? 'disabled' : ''}>BUY NOW</button>
        </div>
        ${waPhone ? `<a href="${esc(buildWaOrderLink())}" target="_blank" rel="noopener" class="btn btn-whatsapp btn-lg pdp-wa-btn" id="pdp-wa-btn">${icon('chat', 16)} Order on WhatsApp</a>` : ''}
      </div>

      <div class="pdp-right">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <span class="style-code-badge">${esc((p.styleCode || 'UNASSIGNED').toUpperCase())}</span>
          ${p.brandName ? `<span class="text-xs fw-700 text-muted" style="text-transform:uppercase">${esc(p.brandName)}</span>` : ''}
          ${pricing.flashName ? `<span class="badge badge-amber">${icon('bolt', 11)} ${esc(pricing.flashName)}</span>` : ''}
        </div>

        <h1 class="pdp-title">${esc(p.title)}</h1>

        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
          ${revSummary.count ? `<span class="rating-pill">${revSummary.avg.toFixed(1)} ${icon('star', 11)}</span><span class="text-sm text-muted">${revSummary.count} Rating${revSummary.count === 1 ? '' : 's'} &amp; Review${revSummary.count === 1 ? '' : 's'}</span>` : `<span class="text-xs text-muted">Be the first to review this product</span>`}
          <span class="text-xs text-secondary">· Colour: <span class="swatch-dot" style="background:${esc(p.colourHex || '#141619')}"></span><strong>${esc(p.colour || 'Standard')}</strong></span>
        </div>

        <div class="pdp-price-bar">
          <span class="pdp-price-big tabular">${esc(fmtMoney(pricing.price))}</span>
          ${pricing.originalPrice > pricing.price ? `<span class="price-mrp" style="font-size:15px">${esc(fmtMoney(pricing.originalPrice))}</span>` : ''}
          ${pricing.discountPct > 0 ? `<span class="price-off" style="font-size:15px">${pricing.discountPct}% off</span>` : ''}
          <span class="text-xs text-muted">${state.store.taxInclusive !== false ? 'Inclusive of all taxes' : `+ ${Number(state.store.taxRate || 0)}% GST at checkout`}</span>
        </div>

        <div class="pdp-section">
          <div class="pdp-label-row">
            <span class="pdp-label">Select Size</span>
            <button type="button" class="btn btn-sm btn-outline" id="pdp-size-guide">${icon('ruler', 13)} Size Guide</button>
          </div>
          <div class="size-select-grid" id="pdp-sizes">
            ${sizes.length ? sizes.map(sz => {
              const qty = Math.max(0, Number(p.sizeStock[sz] || 0));
              return `<button type="button" class="pdp-size-btn ${sz === selectedSize ? 'active' : ''}" data-sz="${esc(sz)}" ${qty <= 0 ? 'disabled' : ''}>
                <strong>${esc(sz)}</strong>
                <small>${qty <= 0 ? 'Out' : (qty <= 5 ? `${qty} left` : 'In Stock')}</small>
              </button>`;
            }).join('') : `<span class="text-sm text-muted">No sizes configured.</span>`}
          </div>
          <div class="text-xs text-muted mt-2" id="pdp-sku-hint">${selectedSize && p.sizeSkus?.[selectedSize] ? `SKU: <span class="mono">${esc(p.sizeSkus[selectedSize])}</span>` : ''}</div>
        </div>

        <div class="pdp-section">
          <div class="pdp-label-row"><span class="pdp-label">${icon('pin', 14)} Check Delivery &amp; Serviceability</span></div>
          <div class="pin-check-box">
            <input id="pdp-pin-input" type="text" maxlength="6" placeholder="Enter 6-digit PIN code" value="${esc(localStorage.getItem('xcmen_pin') || '')}" />
            <button type="button" class="btn btn-sm btn-primary" id="pdp-pin-btn">Check</button>
          </div>
          <div id="pdp-pin-result" class="text-sm mt-2 text-muted">Default shipping: ${esc(fmtMoney(state.store.flatShippingFee ?? 99))} (Kerala) · ${esc(fmtMoney(state.store.outsideKeralaShippingFee ?? 199))} (Rest of India).</div>
        </div>

        <div class="pdp-section">
          <div class="pdp-label mb-2">Highlights &amp; Specifications</div>
          <table class="spec-table">
            <tbody>
              <tr><td>Style Code</td><td class="mono fw-600">${esc((p.styleCode || '—').toUpperCase())}</td></tr>
              <tr><td>Colour</td><td><span class="swatch-dot" style="background:${esc(p.colourHex || '#141619')}"></span>${esc(p.colour || 'Standard')}</td></tr>
              <tr><td>Category</td><td>${esc(p.categoryName || '—')}</td></tr>
              ${p.brandName ? `<tr><td>Brand</td><td>${esc(p.brandName)}</td></tr>` : ''}
              ${p.fabric ? `<tr><td>Fabric</td><td>${esc(p.fabric)}</td></tr>` : ''}
              ${p.fit ? `<tr><td>Fit</td><td>${esc(p.fit)}</td></tr>` : ''}
              <tr><td>Returns Policy</td><td><strong>Strict ${retDays}-day return</strong> from delivery (unused, tags intact)</td></tr>
              <tr><td>Payment Options</td><td>${state.store.codEnabled !== false ? 'Cash on Delivery' : ''}${state.store.codEnabled !== false && state.store.upiEnabled !== false ? ' · ' : ''}${state.store.upiEnabled !== false ? 'Manual UPI (verified)' : ''}</td></tr>
            </tbody>
          </table>
        </div>

        ${p.description ? `
          <div class="pdp-section">
            <div class="pdp-label mb-2">Description</div>
            <div class="text-sm text-secondary" style="white-space:pre-wrap;line-height:1.6">${esc(p.description)}</div>
          </div>` : ''}

        <!-- Customer Reviews -->
        <div class="pdp-section" id="pdp-reviews">
          <div class="pdp-label-row">
            <span class="pdp-label">Ratings &amp; Reviews (${productReviews.length})</span>
            <button type="button" class="btn btn-sm btn-outline" id="pdp-write-review">Rate Product</button>
          </div>
          ${productReviews.length ? productReviews.map(r => `
            <div style="padding:12px 0;border-bottom:1px solid var(--border-light)">
              <div style="display:flex;align-items:center;gap:8px;margin-bottom:4px">
                <span class="rating-pill">${Math.min(5, Math.max(1, Number(r.rating || 5)))} ${icon('star', 10)}</span>
                <strong class="text-sm">${esc(r.customerName || 'Verified Buyer')}</strong>
                <span class="text-xs text-muted">${esc(fmtDate(r.createdAt || r.createdAtMs))}</span>
              </div>
              <p style="margin:0;font-size:13.5px;color:var(--ink-secondary)">${esc(r.comment || r.text || '')}</p>
            </div>`).join('') : `<p class="text-sm text-muted">No approved reviews yet.</p>`}
        </div>
      </div>
    </div>

    ${related.length ? `
      <section class="section-block mt-3">
        <div class="section-head">
          <h2>Similar Products</h2>
          <a href="#catalog?cat=${encodeURIComponent(p.categoryId || '')}" class="view-all-btn">VIEW ALL</a>
        </div>
        <div class="prod-grid">${related.map(rp => renderProductCard(rp, app)).join('')}</div>
      </section>` : ''}
  `;

  // Thumbnails
  root.querySelectorAll('#pdp-thumbs [data-img]').forEach(btn => {
    btn.onclick = () => {
      root.querySelectorAll('#pdp-thumbs .pdp-thumb').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      root.querySelector('#pdp-main').src = imgs[Number(btn.dataset.img)];
    };
  });

  // Size selection
  root.querySelectorAll('#pdp-sizes [data-sz]').forEach(btn => {
    btn.onclick = () => {
      selectedSize = btn.dataset.sz;
      root.querySelectorAll('#pdp-sizes .pdp-size-btn').forEach(b => b.classList.toggle('active', b.dataset.sz === selectedSize));
      const hint = root.querySelector('#pdp-sku-hint');
      hint.innerHTML = p.sizeSkus?.[selectedSize] ? `SKU: <span class="mono">${esc(p.sizeSkus[selectedSize])}</span>` : '';
      const waBtn = root.querySelector('#pdp-wa-btn');
      if (waBtn) waBtn.href = buildWaOrderLink();
    };
  });

  root.querySelector('#pdp-size-guide').onclick = () => app.openSizeGuideModal();
  root.querySelector('#pdp-wish').onclick = async (e) => { await app.toggleWishlist(p.id, e.currentTarget); };

  const addSelected = (goCheckout = false) => {
    if (!selectedSize) return app.toast('Please select an available size.', 'warning');
    const ok = app.addToCart(p, selectedSize, 1);
    if (!ok) return;
    if (goCheckout) {
      if (!state.user) {
        app.toast('Please sign in or register to continue to checkout.', 'info');
        app.openAuthModal({ onSuccess: () => app.navigate('#checkout') });
        return;
      }
      app.navigate('#checkout');
    } else {
      app.openCartDrawer();
    }
  };
  root.querySelector('#pdp-add-cart').onclick = () => addSelected(false);
  root.querySelector('#pdp-buy-now').onclick = () => addSelected(true);

  // PIN code check
  const runPinCheck = () => {
    const pin = root.querySelector('#pdp-pin-input').value.trim();
    const out = root.querySelector('#pdp-pin-result');
    const res = checkPincode(pin, state.shippingZones, state.store);
    if (!res.valid) { out.className = 'text-sm mt-2 text-red'; out.textContent = res.message; return; }
    localStorage.setItem('xcmen_pin', pin);
    if (!res.serviceable) { out.className = 'text-sm mt-2 text-red fw-600'; out.textContent = res.message; return; }
    out.className = 'text-sm mt-2 text-green fw-600';
    out.textContent = `${res.message} · Shipping: ${fmtMoney(res.fee)} (Free above ${fmtMoney(res.freeThreshold)})`;
  };
  root.querySelector('#pdp-pin-btn').onclick = runPinCheck;
  root.querySelector('#pdp-pin-input').onkeydown = (e) => { if (e.key === 'Enter') runPinCheck(); };
  if (localStorage.getItem('xcmen_pin')) runPinCheck();

  // Write Review
  root.querySelector('#pdp-write-review').onclick = () => {
    if (!state.user) {
      app.toast('Please sign in to submit a product review.', 'info');
      app.openAuthModal({ onSuccess: () => root.querySelector('#pdp-write-review').click() });
      return;
    }
    app.openModal({
      title: `Review — ${p.title}`,
      subtitle: 'Reviews appear publicly after moderation approval.',
      body: `
        <div class="field mb-2">
          <label>Rating (1–5 Stars)</label>
          <select id="rv-rating">
            <option value="5">5 ★ — Excellent</option>
            <option value="4">4 ★ — Good</option>
            <option value="3">3 ★ — Average</option>
            <option value="2">2 ★ — Below Average</option>
            <option value="1">1 ★ — Poor</option>
          </select>
        </div>
        <div class="field"><label>Your Review *</label><textarea id="rv-comment" rows="4" placeholder="Share feedback on fabric, fit, sizing, and quality…"></textarea></div>
      `,
      footer: `<button type="button" class="btn btn-outline" id="rv-cancel">Cancel</button><button type="button" class="btn btn-primary" id="rv-submit">Submit Review</button>`,
      onMount: (mb, mf) => {
        mf.querySelector('#rv-cancel').onclick = app.closeModal;
        mf.querySelector('#rv-submit').onclick = async (e) => {
          const comment = mb.querySelector('#rv-comment').value.trim();
          const rating = Number(mb.querySelector('#rv-rating').value || 5);
          if (comment.length < 5) return app.toast('Please write a short review (at least 5 characters).', 'warning');
          const btn = e.currentTarget;
          btn.disabled = true; btn.textContent = 'Submitting…';
          try {
            await addDoc(collection(db, COLLECTIONS.reviews), {
              productId: p.id,
              productTitle: p.title,
              userId: state.user.uid,
              customerName: state.userDoc?.name || state.user.displayName || state.user.email,
              rating,
              comment,
              status: 'pending',
              createdAt: serverTimestamp(),
              createdAtMs: Date.now()
            });
            app.closeModal();
            app.toast('Thank you! Your review has been submitted for approval.', 'success');
          } catch (err) {
            app.toast(friendlyError(err), 'error');
            btn.disabled = false; btn.textContent = 'Submit Review';
          }
        };
      }
    });
  };

  bindProductCardActions(root, app);
}

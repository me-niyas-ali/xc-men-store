// ============================================================================
// XC Men Customer Storefront — Home, Catalog & Product Detail Views
// Matches user's minimalist monochrome studio UI mockup with live Firestore data.
// Each colour is an independent product document (no colourway grouping).
// ============================================================================

import {
  db, COLLECTIONS, collection, addDoc, serverTimestamp, friendlyError
} from './firebase.js';
import {
  esc, safeUrl, icon, categoryIcon, fmtDate, sortSizes, totalStockOf,
  computeProductPricing, getApplicableProductPromos, getOrderedCollections,
  resolveCollectionProducts, checkPincode, lookupPostalPin, buildWhatsAppUrl
} from './utils.js';

// ---------- Product Card (Exact Mockup Design) ----------
export function renderProductCard(p, app, opts = {}) {
  const { state, fmtMoney } = app;
  const img = safeUrl((p.images || [])[0] || '');
  const pricing = computeProductPricing(p, state.marketing);
  const stock = totalStockOf(p);
  const wished = app.isWishlisted(p.id);
  const rev = app.getProductRating(p.id);
  const isFlash = opts.mode === 'flash' || Boolean(pricing.flashName);

  // Bottom-left pill inside image
  let bottomPill = '';
  if (stock <= 0) {
    bottomPill = `<span class="card-pill-bottom urgent">Out of stock</span>`;
  } else if (opts.mode === 'flash') {
    if (stock <= 5) bottomPill = `<span class="card-pill-bottom urgent">Only ${stock} left</span>`;
    else bottomPill = `<span class="card-pill-bottom">Selling fast</span>`;
  } else if (opts.mode === 'best' && rev.count) {
    bottomPill = `<span class="card-pill-bottom"><span class="material-symbols-outlined star-ico">star</span><span>${rev.avg.toFixed(1)} (${rev.count})</span></span>`;
  } else if (p.featured) {
    bottomPill = `<span class="card-pill-bottom">Best Seller</span>`;
  } else if (opts.mode === 'new') {
    bottomPill = `<span class="card-pill-bottom">New In</span>`;
  } else if (rev.count) {
    bottomPill = `<span class="card-pill-bottom"><span class="material-symbols-outlined star-ico">star</span><span>${rev.avg.toFixed(1)} (${rev.count})</span></span>`;
  }

  return `
    <article class="prod-card" data-pid="${esc(p.id)}">
      <a href="#product/${esc(p.id)}" class="prod-media">
        ${img ? `<img src="${esc(img)}" alt="${esc(p.title)}" loading="lazy" />` : `<span class="prod-ph">NO IMAGE</span>`}
        ${pricing.discountPct > 0 && isFlash ? `<span class="card-pill-top">-${pricing.discountPct}%</span>` : ''}
        ${bottomPill}
      </a>
      <button type="button" class="card-wish-btn ${wished ? 'active' : ''}" data-wish="${esc(p.id)}" aria-label="${wished ? 'Remove from wishlist' : 'Add to wishlist'}">
        ${icon('heart', 18, wished)}
      </button>
      <div class="prod-card-foot">
        <a href="#product/${esc(p.id)}" class="prod-info">
          <div class="prod-title" title="${esc(p.title)}">${esc(p.title)}</div>
          <div class="prod-price-line">
            <span class="price-val ${isFlash ? 'sale' : ''}">${esc(fmtMoney(pricing.price))}</span>
            ${pricing.originalPrice > pricing.price ? `<span class="price-mrp">${esc(fmtMoney(pricing.originalPrice))}</span>` : ''}
          </div>
        </a>
        <button type="button" class="quick-add-btn" data-qadd="${esc(p.id)}" aria-label="Quick add ${esc(p.title)}" ${stock <= 0 ? 'disabled' : ''}>
          ${icon('add', 20)}
        </button>
      </div>
    </article>`;
}

export function renderProductListCard(p, app, opts = {}) {
  const { state, fmtMoney } = app;
  const img = safeUrl((p.images || [])[0] || '');
  const pricing = computeProductPricing(p, state.marketing);
  const stock = totalStockOf(p);
  const wished = app.isWishlisted(p.id);
  const rev = app.getProductRating(p.id);
  const isFlash = opts.mode === 'flash' || Boolean(pricing.flashName);

  return `
    <article class="prod-list-card" data-pid="${esc(p.id)}">
      <a href="#product/${esc(p.id)}" class="prod-list-media">
        ${img ? `<img src="${esc(img)}" alt="${esc(p.title)}" loading="lazy" />` : `<span class="prod-ph">NO IMAGE</span>`}
        ${pricing.discountPct > 0 && isFlash ? `<span class="card-pill-top">-${pricing.discountPct}%</span>` : ''}
      </a>
      <div class="prod-list-body">
        <div class="prod-list-meta">
          <span class="style-code-badge">${esc((p.styleCode || 'XC').toUpperCase())}</span>
          ${p.colour ? `<span class="text-xs text-muted"><span class="swatch-dot" style="background:${esc(p.colourHex || '#181818')}"></span>${esc(p.colour)}</span>` : ''}
          ${rev.count ? `<span class="text-xs text-muted">· ★ ${rev.avg.toFixed(1)} (${rev.count})</span>` : ''}
        </div>
        <a href="#product/${esc(p.id)}" class="prod-list-title clamp-2">${esc(p.title)}</a>
        <div class="prod-price-line">
          <span class="price-val ${isFlash ? 'sale' : ''}">${esc(fmtMoney(pricing.price))}</span>
          ${pricing.originalPrice > pricing.price ? `<span class="price-mrp">${esc(fmtMoney(pricing.originalPrice))}</span>` : ''}
          ${stock <= 0 ? `<span class="badge badge-red">Out of stock</span>` : (stock <= 5 ? `<span class="badge badge-amber">Only ${stock} left</span>` : '')}
        </div>
      </div>
      <div class="prod-list-actions">
        <button type="button" class="prod-list-wish ${wished ? 'active' : ''}" data-wish="${esc(p.id)}" aria-label="${wished ? 'Remove from wishlist' : 'Add to wishlist'}">
          ${icon('heart', 17, wished)}
        </button>
        <button type="button" class="quick-add-btn" data-qadd="${esc(p.id)}" aria-label="Quick add ${esc(p.title)}" ${stock <= 0 ? 'disabled' : ''}>
          ${icon('add', 19)}
        </button>
      </div>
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
  container.querySelectorAll('[data-qadd]').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      app.openQuickAddModal(btn.dataset.qadd);
    });
  });
}

// ---------- Carousel & Strip Timers Cleanup ----------
let heroTimer = null;
let flashTimer = null;
function clearHomeTimers() {
  if (heroTimer) { clearInterval(heroTimer); heroTimer = null; }
  if (flashTimer) { clearInterval(flashTimer); flashTimer = null; }
}

// ---------- Home View (Exact Mockup Structure) ----------
export async function renderHome(root, { app }) {
  clearHomeTimers();
  const { state, fmtMoney } = app;
  const hp = state.homepage || {};
  const store = state.store || {};
  const products = state.products || [];
  const categories = state.categories || [];
  const freeAt = Number(store.freeShippingThreshold ?? 1499);
  const retDays = Number(store.returnWindowDays ?? 7);

  // Build Hero Slides from settings/homepage.hero + active banners
  const fallbackProd = products.find(p => p.featured && (p.images || []).length) || products.find(p => (p.images || []).length) || products[0] || null;
  const slides = [];
  const hero = hp.hero || {};
  if (hero.active !== false) {
    slides.push({
      badge: hero.eyebrow || 'New In',
      tag: 'XC STUDIO',
      headline: hero.headline || 'Essentials Built For Everyday',
      subheadline: hero.subheadline || 'Refined menswear crafted for comfort and durability.',
      imageUrl: safeUrl(hero.imageUrl || '') || safeUrl((fallbackProd?.images || [])[0] || ''),
      ctaText: hero.ctaText || 'Shop Now',
      ctaUrl: safeUrl(hero.ctaUrl || '#catalog') || '#catalog',
      featuredProd: fallbackProd
    });
  }
  (hp.banners || []).filter(b => b.active !== false).forEach((b, idx) => {
    const refProd = products[(idx + 1) % Math.max(1, products.length)] || fallbackProd;
    slides.push({
      badge: 'Featured',
      tag: `DROP 0${idx + 1}`,
      headline: b.heading || 'Season Edit',
      subheadline: b.description || 'Explore curated picks for everyday wear.',
      imageUrl: safeUrl(b.imageUrl || '') || safeUrl((refProd?.images || [])[0] || ''),
      ctaText: b.ctaText || 'Explore',
      ctaUrl: safeUrl(b.ctaUrl || '#catalog') || '#catalog',
      featuredProd: refProd
    });
  });

  // Flash Sale products & live countdown
  const today = new Date().toISOString().slice(0, 10);
  const activeFlashDeals = (state.marketing?.flashSales || []).filter(fs => {
    if (!fs || fs.active === false) return false;
    if (fs.startDate && fs.startDate > today) return false;
    if (fs.endDate && fs.endDate < today) return false;
    return true;
  });
  const flashItems = activeFlashDeals.length
    ? products.filter(p => computeProductPricing(p, state.marketing).flashName).slice(0, 10)
    : [];
  const flashEndIso = activeFlashDeals.map(f => f.endDate).filter(Boolean).sort()[0] || '';

  // Active Bundles & Buy X Get Y offers
  const activeOfferCards = [
    ...(state.marketing?.bundles || []).filter(b => b && b.active !== false && Number(b.discountValue || 0) > 0).map(b => ({
      kind: 'bundle',
      tag: 'Bundle',
      title: b.title || `Buy ${b.minQty || 2}+ & Save`,
      sub: `Min ${Math.max(2, Number(b.minQty || 2))} item(s) · ${b.discountType === 'flat' ? `${fmtMoney(b.discountValue)} off` : `${b.discountValue}% off`}`
    })),
    ...(state.marketing?.bxgy || []).filter(r => r && r.active !== false && Number(r.buyQty || 0) > 0 && Number(r.getQty || 0) > 0).map(r => ({
      kind: 'bxgy',
      tag: `Buy ${r.buyQty} Get ${r.getQty}`,
      title: r.title || `Buy ${r.buyQty} Get ${r.getQty} Free`,
      sub: `Auto-applied in cart & checkout`
    }))
  ];

  // Dynamic ordered collections (Grid or List view)
  const sectionsCfg = hp.sections || {};
  const orderedCollections = getOrderedCollections(state.marketing, sectionsCfg);

  // Featured categories for strip
  const stripCats = (hp.featuredCategoryIds || []).length
    ? categories.filter(c => hp.featuredCategoryIds.includes(c.id))
    : categories;

  // Dynamic "Prices Under" dark cards derived from real categories/catalog
  const priceTiers = (() => {
    const baseTiers = [
      { label: categories[0]?.name || 'Shirts', cat: categories[0]?.id || '', max: 999, prod: products.find(p => p.categoryId === categories[0]?.id) || products[0] },
      { label: categories[1]?.name || 'T-shirts', cat: categories[1]?.id || '', max: 1999, prod: products.find(p => p.categoryId === categories[1]?.id) || products[1] || products[0] },
      { label: categories[2]?.name || 'Pants & Denim', cat: categories[2]?.id || '', max: 2999, prod: products.find(p => p.categoryId === categories[2]?.id) || products[2] || products[0] },
      { label: 'All Menswear', cat: '', max: 4999, prod: products[3] || products[0] }
    ];
    return baseTiers.map(t => ({
      ...t,
      img: safeUrl((t.prod?.images || [])[0] || '')
    }));
  })();

  const renderStripSection = ({ id, title, seeAllUrl, items, mode = 'default', badgeHtml = '' }) => {
    if (!items.length) return '';
    return `
      <section class="section-stack">
        <div class="section-head-row">
          <div class="section-title-group">
            <h2>${esc(title)}</h2>
            ${badgeHtml}
            <a href="${seeAllUrl}" class="see-all-link"><span>See all</span>${icon('next', 16)}</a>
          </div>
          <div class="strip-arrows">
            <button type="button" class="circle-arrow" data-scroll="${id}:-1" aria-label="Scroll left">${icon('prev', 17)}</button>
            <button type="button" class="circle-arrow" data-scroll="${id}:1" aria-label="Scroll right">${icon('next', 17)}</button>
          </div>
        </div>
        <div class="h-strip" id="${id}">
          ${items.map(p => renderProductCard(p, app, { mode })).join('')}
        </div>
      </section>`;
  };

  const renderCollectionSection = (col) => {
    if (col.visible === false) return '';
    const items = resolveCollectionProducts(col.key, products, state.marketing).slice(0, col.limit);
    if (!items.length) return '';
    const mode = col.key === 'sale' ? 'flash' : (col.key === 'bestsellers' ? 'best' : (col.key === 'newArrivals' ? 'new' : 'default'));
    const isList = col.layout === 'list';
    return `
      <section class="section-stack" data-collection-section="${esc(col.key)}" data-layout="${esc(col.layout)}">
        <div class="section-head-row">
          <div class="section-title-group">
            <h2>${esc(col.label)}</h2>
            <a href="#catalog?collection=${encodeURIComponent(col.key)}" class="see-all-link"><span>See all</span>${icon('next', 16)}</a>
          </div>
        </div>
        <div class="${isList ? 'prod-list' : 'prod-grid'}" id="col-${esc(col.key)}">
          ${items.map(p => isList ? renderProductListCard(p, app, { mode }) : renderProductCard(p, app, { mode })).join('')}
        </div>
      </section>`;
  };

  root.innerHTML = `
    <!-- Mobile Search Pill -->
    <form class="mobile-search-pill" id="mobile-search-form" autocomplete="off">
      ${icon('search', 19)}
      <input id="mobile-search-input" type="search" placeholder="Search for brands, styles..." aria-label="Search styles" />
      <a href="#catalog" class="mobile-filter-fab" aria-label="Filter and sort">${icon('filter', 18)}</a>
    </form>

    <!-- Editorial Hero Carousel -->
    ${slides.length ? `
      <section class="hero-carousel" id="hero-carousel" aria-label="Featured collections">
        ${slides.map((sl, i) => {
          const fp = sl.featuredProd;
          const fpImg = fp ? safeUrl((fp.images || [])[0] || '') : '';
          const fpPrice = fp ? computeProductPricing(fp, state.marketing).price : 0;
          return `
            <div class="hero-slide ${sl.imageUrl ? '' : 'no-img'} ${i === 0 ? '' : 'hidden'}" data-hslide="${i}">
              ${sl.imageUrl ? `<img class="hero-img" src="${esc(sl.imageUrl)}" alt="${esc(sl.headline)}" /><div class="hero-grad"></div>` : ''}
              <div class="hero-content">
                <div class="hero-pills">
                  <span class="hero-badge">${esc(sl.badge)}</span>
                  <span class="hero-tag">${esc(sl.tag)}</span>
                </div>
                ${i === 0 ? `<h1>${esc(sl.headline)}</h1>` : `<h2>${esc(sl.headline)}</h2>`}
                <p>${esc(sl.subheadline)}</p>
                <div class="hero-actions">
                  <a href="${esc(sl.ctaUrl)}" class="btn btn-primary">${esc(sl.ctaText)} ${icon('arrow', 16)}</a>
                  ${fp ? `<a href="#product/${esc(fp.id)}" class="btn btn-outline">View Look</a>` : ''}
                </div>
              </div>
              ${fp ? `
                <a href="#product/${esc(fp.id)}" class="hero-float-card">
                  ${fpImg ? `<img src="${esc(fpImg)}" alt="${esc(fp.title)}" />` : ''}
                  <div class="hero-float-meta">
                    <small>Featured Pick</small>
                    <strong class="truncate">${esc(fp.title)}</strong>
                    <strong class="tabular">${esc(fmtMoney(fpPrice))}</strong>
                  </div>
                  ${icon('next', 18)}
                </a>` : ''}
            </div>`;
        }).join('')}

        ${slides.length > 1 ? `
          <div class="hero-controls">
            <div class="hero-dots">
              ${slides.map((_, i) => `<button type="button" class="hero-dot ${i === 0 ? 'active' : ''}" data-hdot="${i}" aria-label="Slide ${i + 1}"></button>`).join('')}
            </div>
            <button type="button" class="circle-arrow light" id="hero-prev" aria-label="Previous slide">${icon('prev', 16)}</button>
            <button type="button" class="circle-arrow light" id="hero-next" aria-label="Next slide">${icon('next', 16)}</button>
          </div>` : ''}
      </section>` : ''}

    <!-- Category Strip -->
    <section class="section-stack">
      <div class="section-head-row">
        <div class="section-title-group">
          <h2>Category</h2>
          <a href="#catalog" class="see-all-link"><span>See all</span>${icon('next', 16)}</a>
        </div>
        <div class="strip-arrows">
          <button type="button" class="circle-arrow" data-scroll="cat-strip:-1" aria-label="Previous categories">${icon('prev', 17)}</button>
          <button type="button" class="circle-arrow" data-scroll="cat-strip:1" aria-label="Next categories">${icon('next', 17)}</button>
        </div>
      </div>
      <div class="h-strip" id="cat-strip">
        <a href="#catalog?sort=newest" class="cat-tile dark">
          <div class="cat-tile-box">${icon('newIn', 26)}</div>
          <span class="cat-label">New In</span>
        </a>
        ${stripCats.map(c => {
          const cImg = safeUrl(c.imageUrl || c.image || '');
          return `<a href="#catalog?cat=${encodeURIComponent(c.id)}" class="cat-tile">
            <div class="cat-tile-box">${cImg ? `<img src="${esc(cImg)}" alt="${esc(c.name)}" />` : `<span class="material-symbols-outlined">${categoryIcon(c.name)}</span>`}</div>
            <span class="cat-label">${esc(c.name)}</span>
          </a>`;
        }).join('')}
      </div>
    </section>

    <!-- Active Bundle & BXGY Offers -->
    ${activeOfferCards.length ? `
      <section class="section-stack" aria-label="Active offers">
        <div class="offers-strip">
          ${activeOfferCards.map(of => `
            <a href="#catalog" class="offer-pill-card">
              <span class="offer-tag ${of.kind === 'bxgy' ? 'bxgy' : ''}">${esc(of.tag)}</span>
              <div>
                <strong>${esc(of.title)}</strong><br/>
                <span class="offer-sub">${esc(of.sub)}</span>
              </div>
            </a>`).join('')}
        </div>
      </section>` : ''}

    <!-- Flash Sale -->
    ${flashItems.length ? renderStripSection({
      id: 'flash-strip',
      title: 'Flash Sale',
      seeAllUrl: '#catalog?deals=1',
      items: flashItems,
      mode: 'flash',
      badgeHtml: `<span class="flash-pill"><span class="material-symbols-outlined mat-fill">bolt</span><span id="flash-timer">--:--:--</span></span>`
    }) : ''}

    <!-- Dynamic Ordered Collection Sections (Grid or List View) -->
    ${orderedCollections.map(renderCollectionSection).join('')}

    <!-- Prices Under Dark Cards -->
    <section class="section-stack">
      <div class="section-head-row">
        <div class="section-title-group"><h2>Prices Under</h2></div>
        <div class="strip-arrows">
          <button type="button" class="circle-arrow" data-scroll="price-strip:-1" aria-label="Previous price tiers">${icon('prev', 17)}</button>
          <button type="button" class="circle-arrow" data-scroll="price-strip:1" aria-label="Next price tiers">${icon('next', 17)}</button>
        </div>
      </div>
      <div class="h-strip" id="price-strip">
        ${priceTiers.map(t => `
          <a href="#catalog?${t.cat ? `cat=${encodeURIComponent(t.cat)}&` : ''}maxPrice=${t.max}" class="price-tier-card">
            ${t.img ? `<img src="${esc(t.img)}" alt="${esc(t.label)}" />` : ''}
            <div class="price-tier-grad"></div>
            <div class="price-tier-body">
              <div>
                <small>${esc(t.label)}</small>
                <small style="opacity:0.65">Under</small>
                <div class="price-tier-amt">${esc(fmtMoney(t.max))}</div>
              </div>
              <span class="price-tier-cta">Shop now ${icon('arrow', 15)}</span>
            </div>
          </a>`).join('')}
      </div>
    </section>

    <!-- Store Info Strip -->
    <section class="trust-strip">
      <div class="trust-item"><div class="trust-ico">${icon('truck', 18)}</div><div><strong>Pan-India Delivery</strong><span>${esc(fmtMoney(store.flatShippingFee ?? 99))} KL · ${esc(fmtMoney(store.outsideKeralaShippingFee ?? 199))} outside</span></div></div>
      <div class="trust-item"><div class="trust-ico">${icon('return', 18)}</div><div><strong>Easy ${retDays}-Day Returns</strong><span>Unused &amp; tags intact</span></div></div>
      <div class="trust-item"><div class="trust-ico">${icon('shield', 18)}</div><div><strong>COD &amp; Manual UPI</strong><span>Admin-verified payments</span></div></div>
      <div class="trust-item"><div class="trust-ico">${icon('tag', 18)}</div><div><strong>Free Shipping</strong><span>${freeAt > 0 ? `Above ${esc(fmtMoney(freeAt))}` : 'On all orders'}</span></div></div>
    </section>

    ${!products.length ? `<div class="card-box empty-state"><h3>Collection dropping soon</h3><p>Active products published in Admin will appear here automatically.</p></div>` : ''}
  `;

  // Mobile search submit
  root.querySelector('#mobile-search-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const val = root.querySelector('#mobile-search-input').value.trim();
    app.navigate(`#catalog?q=${encodeURIComponent(val)}`);
  });

  // Strip scrolling
  root.querySelectorAll('[data-scroll]').forEach(btn => {
    btn.onclick = () => {
      const [id, dir] = btn.dataset.scroll.split(':');
      const el = root.querySelector(`#${id}`);
      if (el) el.scrollBy({ left: Number(dir) * Math.max(240, el.clientWidth * 0.7), behavior: 'smooth' });
    };
  });

  // Hero Carousel Controls
  if (slides.length > 1) {
    let cur = 0;
    const goSlide = (next) => {
      cur = (next + slides.length) % slides.length;
      root.querySelectorAll('[data-hslide]').forEach((el, i) => el.classList.toggle('hidden', i !== cur));
      root.querySelectorAll('[data-hdot]').forEach((el, i) => el.classList.toggle('active', i === cur));
    };
    root.querySelector('#hero-prev')?.addEventListener('click', () => goSlide(cur - 1));
    root.querySelector('#hero-next')?.addEventListener('click', () => goSlide(cur + 1));
    root.querySelectorAll('[data-hdot]').forEach(d => d.addEventListener('click', () => goSlide(Number(d.dataset.hdot))));
    const car = root.querySelector('#hero-carousel');
    const startTimer = () => {
      if (heroTimer) clearInterval(heroTimer);
      heroTimer = setInterval(() => {
        if (!document.body.contains(car)) { clearHomeTimers(); return; }
        goSlide(cur + 1);
      }, 5000);
    };
    car.addEventListener('mouseenter', () => { if (heroTimer) clearInterval(heroTimer); });
    car.addEventListener('mouseleave', startTimer);
    startTimer();
  }

  // Live Flash Countdown
  const timerEl = root.querySelector('#flash-timer');
  if (timerEl) {
    const updateClock = () => {
      if (!document.body.contains(timerEl)) { clearInterval(flashTimer); return; }
      const target = flashEndIso ? new Date(`${flashEndIso}T23:59:59`).getTime() : (new Date().setHours(23, 59, 59, 999));
      const remSec = Math.max(0, Math.floor((target - Date.now()) / 1000));
      const hrs = String(Math.floor(remSec / 3600)).padStart(2, '0');
      const mins = String(Math.floor((remSec % 3600) / 60)).padStart(2, '0');
      const secs = String(remSec % 60).padStart(2, '0');
      timerEl.textContent = `${hrs}:${mins}:${secs}`;
    };
    updateClock();
    flashTimer = setInterval(updateClock, 1000);
  }

  bindProductCardActions(root, app);
}

// ---------- Catalog View ----------
let catalogUi = { page: 1 };

export async function renderCatalog(root, { app, queryParams = {} }) {
  clearHomeTimers();
  const { state, fmtMoney } = app;
  const q = (queryParams.q || '').trim();
  const cat = queryParams.cat || '';
  const brand = queryParams.brand || '';
  const size = (queryParams.size || '').toUpperCase();
  const stock = queryParams.stock || '';
  const deals = queryParams.deals === '1';
  const colKey = (queryParams.collection || '').trim();
  const maxPrice = queryParams.maxPrice ? Number(queryParams.maxPrice) : 0;
  const sort = queryParams.sort || 'featured';

  const allSizes = sortSizes([...new Set(state.products.flatMap(p => Object.keys(p.sizeStock || {})))]);
  const colMeta = colKey ? getOrderedCollections(state.marketing, state.homepage?.sections).find(c => c.key === colKey) : null;
  const colSet = colKey ? new Set(resolveCollectionProducts(colKey, state.products, state.marketing).map(p => p.id)) : null;

  let list = state.products.filter(p => {
    if (colSet && !colSet.has(p.id)) return false;
    if (q) {
      const hay = [p.title, p.styleCode, p.colour, p.categoryName, p.brandName, p.fabric, p.fit, ...(p.tags || [])].join(' ').toLowerCase();
      if (!hay.includes(q.toLowerCase())) return false;
    }
    if (cat && p.categoryId !== cat && p.categoryName !== cat && p.category !== cat) return false;
    if (brand && p.brandId !== brand && p.brandName !== brand && p.brand !== brand) return false;
    if (size && Number(p.sizeStock?.[size] ?? 0) <= 0) return false;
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
    const next = { q, cat, brand, size, stock, deals: deals ? '1' : '', collection: colKey, maxPrice: maxPrice || '', sort, ...patch };
    const sp = new URLSearchParams();
    Object.entries(next).forEach(([k, v]) => { if (v) sp.set(k, String(v)); });
    const qs = sp.toString();
    return `#catalog${qs ? `?${qs}` : ''}`;
  };
  const activeCatName = state.categories.find(c => c.id === cat || c.name === cat)?.name || cat;
  const crumbLabel = q
    ? `Search: "${q}"`
    : (colMeta?.label || colKey || activeCatName || (deals ? 'Flash Sale' : 'All Styles'));

  root.innerHTML = `
    <div class="breadcrumbs">
      <a href="#home">Home</a> <span>/</span>
      <span>${esc(crumbLabel)}</span>
    </div>

    <div class="catalog-layout">
      <aside class="filter-panel" id="cat-filter-panel">
        <div class="filter-head">
          <h3>Filters</h3>
          <div class="btn-row" style="gap:6px">
            <a href="#catalog" class="text-xs fw-600 text-brand">Clear</a>
            <button type="button" class="btn btn-sm btn-outline mobile-filter-btn" id="close-filters">${icon('close', 15)}</button>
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
          <select id="f-maxprice" style="width:100%;height:36px;border:1px solid var(--border);border-radius:var(--r-full);padding:0 12px;background:#fff">
            <option value="">Any Price</option>
            ${[499, 999, 1499, 1999, 2999, 4999].map(v => `<option value="${v}" ${maxPrice === v ? 'selected' : ''}>Under ${esc(fmtMoney(v))}</option>`).join('')}
          </select>
        </div>
        <div class="filter-group" style="border-bottom:0">
          <h4>Availability</h4>
          <label class="filter-check"><input type="checkbox" id="f-instock" ${stock === 'in' ? 'checked' : ''} /> In Stock Only</label>
          <label class="filter-check"><input type="checkbox" id="f-deals" ${deals ? 'checked' : ''} /> Flash Sale Only</label>
        </div>
      </aside>

      <section class="section-stack">
        <div class="card-box">
          <div class="catalog-topbar">
            <div>
              <strong style="font-size:16px">${esc(q ? `Results for "${q}"` : (activeCatName || (deals ? 'Flash Sale' : 'All Styles')))}</strong>
              <span class="text-xs text-muted" style="margin-left:8px">${list.length} item${list.length === 1 ? '' : 's'}</span>
            </div>
            <div class="btn-row">
              <button type="button" class="btn btn-sm btn-outline mobile-filter-btn" id="open-filters">${icon('filter', 15)} Filters</button>
              <div class="sort-tabs">
                ${[['featured', 'Popular'], ['newest', 'Newest'], ['price_asc', 'Price Low'], ['price_desc', 'Price High']].map(([k, lbl]) =>
                  `<button type="button" class="sort-tab ${sort === k ? 'active' : ''}" data-sort="${k}">${lbl}</button>`).join('')}
              </div>
            </div>
          </div>
          <div style="padding:16px">
            ${pageRows.length ? `
              <div class="prod-grid">${pageRows.map(p => renderProductCard(p, app, { mode: deals ? 'flash' : 'default' })).join('')}</div>
              ${totalPages > 1 ? `
                <div style="padding-top:18px;display:flex;justify-content:center;align-items:center;gap:12px">
                  <button type="button" class="btn btn-sm btn-outline" id="pg-prev" ${page <= 1 ? 'disabled' : ''}>Prev</button>
                  <span class="text-sm fw-600">Page ${page} of ${totalPages}</span>
                  <button type="button" class="btn btn-sm btn-outline" id="pg-next" ${page >= totalPages ? 'disabled' : ''}>Next</button>
                </div>` : ''}
            ` : `
              <div class="empty-state">
                <h3>No matching styles found</h3>
                <p>Try clearing a filter or searching by style code or colour.</p>
                <a href="#catalog" class="btn btn-primary btn-sm mt-2">View All Styles</a>
              </div>`}
          </div>
        </div>
      </section>
    </div>
  `;

  const go = (patch) => { catalogUi.page = 1; app.navigate(buildUrl(patch)); };
  root.querySelectorAll('[name="f-cat"]').forEach(el => el.onchange = () => go({ cat: el.value }));
  root.querySelectorAll('[name="f-brand"]').forEach(el => el.onchange = () => go({ brand: el.value }));
  root.querySelectorAll('[data-fsize]').forEach(el => el.onclick = () => go({ size: size === el.dataset.fsize ? '' : el.dataset.fsize }));
  root.querySelector('#f-maxprice').onchange = (e) => go({ maxPrice: e.target.value });
  root.querySelector('#f-instock').onchange = (e) => go({ stock: e.target.checked ? 'in' : '' });
  root.querySelector('#f-deals').onchange = (e) => go({ deals: e.target.checked ? '1' : '' });
  root.querySelectorAll('[data-sort]').forEach(el => el.onclick = () => go({ sort: el.dataset.sort }));
  root.querySelector('#pg-prev')?.addEventListener('click', () => { catalogUi.page = page - 1; renderCatalog(root, { app, queryParams }); window.scrollTo(0, 0); });
  root.querySelector('#pg-next')?.addEventListener('click', () => { catalogUi.page = page + 1; renderCatalog(root, { app, queryParams }); window.scrollTo(0, 0); });
  root.querySelector('#open-filters')?.addEventListener('click', () => root.querySelector('#cat-filter-panel').classList.add('mobile-open'));
  root.querySelector('#close-filters')?.addEventListener('click', () => root.querySelector('#cat-filter-panel').classList.remove('mobile-open'));

  bindProductCardActions(root, app);
}

// ---------- Product Detail Page ----------
export async function renderProductDetail(root, { app, productId }) {
  clearHomeTimers();
  const { state, fmtMoney } = app;
  const p = state.products.find(x => x.id === productId);
  if (!p) {
    root.innerHTML = `<div class="card-box empty-state"><h3>Style not found</h3><p>This item may be unavailable or removed.</p><a href="#catalog" class="btn btn-primary btn-sm mt-2">Browse Catalog</a></div>`;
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
      <a href="#home">Home</a> <span>/</span>
      <a href="#catalog?cat=${encodeURIComponent(p.categoryId || '')}">${esc(p.categoryName || 'Catalog')}</a> <span>/</span>
      <span>${esc(p.title)}</span>
    </div>

    <div class="pdp-card">
      <div class="pdp-left">
        <div class="pdp-gallery">
          <div class="pdp-thumbs" id="pdp-thumbs">
            ${imgs.map((src, i) => `<button type="button" class="pdp-thumb ${i === 0 ? 'active' : ''}" data-img="${i}"><img src="${esc(src)}" alt="View ${i + 1}" /></button>`).join('')}
          </div>
          <div class="pdp-main-img">
            <button type="button" class="card-wish-btn ${wished ? 'active' : ''}" id="pdp-wish" aria-label="Toggle wishlist">${icon('heart', 18, wished)}</button>
            ${pricing.discountPct > 0 && pricing.flashName ? `<span class="card-pill-top">-${pricing.discountPct}%</span>` : ''}
            ${imgs.length ? `<img id="pdp-main" src="${esc(imgs[0])}" alt="${esc(p.title)}" />` : `<span class="prod-ph">NO IMAGE</span>`}
          </div>
        </div>

        <div class="pdp-cta-grid">
          <button type="button" class="btn btn-amber btn-lg" id="pdp-add-cart" ${totalStock <= 0 ? 'disabled' : ''}>${icon('cart', 18)} Add to Bag</button>
          <button type="button" class="btn btn-primary btn-lg" id="pdp-buy-now" ${totalStock <= 0 ? 'disabled' : ''}>Buy Now ${icon('arrow', 16)}</button>
        </div>
        ${waPhone ? `<a href="${esc(buildWaOrderLink())}" target="_blank" rel="noopener" class="btn btn-whatsapp btn-lg pdp-wa-btn" id="pdp-wa-btn">${icon('chat', 17)} Order on WhatsApp</a>` : ''}
      </div>

      <div class="pdp-right">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <span class="style-code-badge">${esc((p.styleCode || 'XC').toUpperCase())}</span>
          ${p.brandName ? `<span class="text-xs fw-600 text-muted" style="text-transform:uppercase">${esc(p.brandName)}</span>` : ''}
          ${pricing.flashName ? `<span class="flash-pill">${icon('bolt', 13, true)} ${esc(pricing.flashName)}</span>` : ''}
        </div>

        <h1 class="pdp-title">${esc(p.title)}</h1>

        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
          ${revSummary.count ? `<span class="rating-pill">${icon('star', 13, true)} ${revSummary.avg.toFixed(1)} (${revSummary.count})</span>` : `<span class="text-xs text-muted">No reviews yet</span>`}
          <span class="text-xs text-secondary">· Colour: <span class="swatch-dot" style="background:${esc(p.colourHex || '#181818')}"></span><strong>${esc(p.colour || 'Standard')}</strong></span>
        </div>

        <div class="pdp-price-bar">
          <span class="pdp-price-big tabular ${pricing.flashName ? 'text-red' : ''}">${esc(fmtMoney(pricing.price))}</span>
          ${pricing.originalPrice > pricing.price ? `<span class="price-mrp" style="font-size:15px">${esc(fmtMoney(pricing.originalPrice))}</span>` : ''}
          ${pricing.discountPct > 0 ? `<span class="badge badge-red">${pricing.discountPct}% off</span>` : ''}
          <span class="text-xs text-muted">${state.store.taxInclusive !== false ? 'Inclusive of taxes' : `+ ${Number(state.store.taxRate || 0)}% GST`}</span>
        </div>
        ${(() => {
          const pPromos = getApplicableProductPromos(p, state.marketing);
          if (!pPromos.length) return '';
          return `<div class="pdp-offers-list">${pPromos.map(of => `<span class="pdp-offer-chip"><span class="offer-tag ${of.type === 'bxgy' ? 'bxgy' : ''}">${of.type === 'bxgy' ? 'BXGY' : 'Bundle'}</span>${esc(of.title)} <span class="text-muted">(${esc(of.detail)})</span></span>`).join('')}</div>`;
        })()}

        <div class="pdp-section">
          <div class="pdp-label-row">
            <span class="pdp-label">Select Size</span>
            <button type="button" class="btn btn-sm btn-outline" id="pdp-size-guide">${icon('ruler', 15)} Size Guide</button>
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
          <div class="pdp-label-row"><span class="pdp-label">Delivery Check</span></div>
          <div class="pin-check-box">
            <input id="pdp-pin-input" type="text" maxlength="6" placeholder="Enter 6-digit PIN code" value="${esc(localStorage.getItem('xcmen_pin') || '')}" />
            <button type="button" class="btn btn-sm btn-primary" id="pdp-pin-btn">Check</button>
          </div>
          <div id="pdp-pin-result" class="text-xs mt-2 text-muted">Shipping: ${esc(fmtMoney(state.store.flatShippingFee ?? 99))} Kerala · ${esc(fmtMoney(state.store.outsideKeralaShippingFee ?? 199))} outside Kerala.</div>
        </div>

        <div class="pdp-section">
          <div class="pdp-label mb-2">Specifications</div>
          <table class="spec-table">
            <tbody>
              <tr><td>Style Code</td><td class="mono fw-600">${esc((p.styleCode || '—').toUpperCase())}</td></tr>
              <tr><td>Colour</td><td><span class="swatch-dot" style="background:${esc(p.colourHex || '#181818')}"></span>${esc(p.colour || 'Standard')}</td></tr>
              <tr><td>Category</td><td>${esc(p.categoryName || '—')}</td></tr>
              ${p.brandName ? `<tr><td>Brand</td><td>${esc(p.brandName)}</td></tr>` : ''}
              ${p.fabric ? `<tr><td>Fabric</td><td>${esc(p.fabric)}</td></tr>` : ''}
              ${p.fit ? `<tr><td>Fit</td><td>${esc(p.fit)}</td></tr>` : ''}
              <tr><td>Returns</td><td><strong>Easy ${retDays}-day returns</strong> from delivery (unused, tags intact)</td></tr>
              <tr><td>Payments</td><td>${state.store.codEnabled !== false ? 'COD' : ''}${state.store.codEnabled !== false && state.store.upiEnabled !== false ? ' · ' : ''}${state.store.upiEnabled !== false ? 'Manual UPI' : ''}</td></tr>
            </tbody>
          </table>
        </div>

        ${p.description ? `<div class="pdp-section"><div class="pdp-label mb-2">Description</div><div class="text-sm text-secondary" style="white-space:pre-wrap;line-height:1.6">${esc(p.description)}</div></div>` : ''}

        <div class="pdp-section" id="pdp-reviews">
          <div class="pdp-label-row">
            <span class="pdp-label">Reviews (${productReviews.length})</span>
            <button type="button" class="btn btn-sm btn-outline" id="pdp-write-review">Write Review</button>
          </div>
          ${productReviews.length ? productReviews.map(r => `
            <div style="padding:12px 0;border-bottom:1px solid var(--surface-low)">
              <div style="display:flex;align-items:center;gap:8px;margin-bottom:4px">
                <span class="rating-pill">${icon('star', 12, true)} ${Math.min(5, Math.max(1, Number(r.rating || 5)))}</span>
                <strong class="text-sm">${esc(r.customerName || 'Buyer')}</strong>
                <span class="text-xs text-muted">${esc(fmtDate(r.createdAt || r.createdAtMs))}</span>
              </div>
              <p style="margin:0;font-size:13.5px;color:#4a4a4a">${esc(r.comment || r.text || '')}</p>
            </div>`).join('') : `<p class="text-sm text-muted">No approved reviews yet.</p>`}
        </div>
      </div>
    </div>

    ${related.length ? `
      <section class="section-stack">
        <div class="section-head-row">
          <div class="section-title-group">
            <h2>You May Also Like</h2>
            <a href="#catalog?cat=${encodeURIComponent(p.categoryId || '')}" class="see-all-link"><span>See all</span>${icon('next', 16)}</a>
          </div>
        </div>
        <div class="prod-grid">${related.map(rp => renderProductCard(rp, app)).join('')}</div>
      </section>` : ''}
  `;

  root.querySelectorAll('#pdp-thumbs [data-img]').forEach(btn => {
    btn.onclick = () => {
      root.querySelectorAll('#pdp-thumbs .pdp-thumb').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      root.querySelector('#pdp-main').src = imgs[Number(btn.dataset.img)];
    };
  });

  root.querySelectorAll('#pdp-sizes [data-sz]').forEach(btn => {
    btn.onclick = () => {
      selectedSize = btn.dataset.sz;
      root.querySelectorAll('#pdp-sizes .pdp-size-btn').forEach(b => b.classList.toggle('active', b.dataset.sz === selectedSize));
      root.querySelector('#pdp-sku-hint').innerHTML = p.sizeSkus?.[selectedSize] ? `SKU: <span class="mono">${esc(p.sizeSkus[selectedSize])}</span>` : '';
      const waBtn = root.querySelector('#pdp-wa-btn');
      if (waBtn) waBtn.href = buildWaOrderLink();
    };
  });

  root.querySelector('#pdp-size-guide').onclick = () => app.openSizeGuideModal();
  root.querySelector('#pdp-wish').onclick = async (e) => { await app.toggleWishlist(p.id, e.currentTarget); };

  const addSelected = (goCheckout = false) => {
    if (!selectedSize) return app.toast('Please select an available size.', 'warning');
    if (!app.addToCart(p, selectedSize, 1)) return;
    if (goCheckout) {
      if (!state.user) {
        app.toast('Please sign in or register to continue to checkout.', 'info');
        app.openAuthModal({ onSuccess: () => app.navigate('#checkout') });
        return;
      }
      app.navigate('#checkout');
    } else app.openCartDrawer();
  };
  root.querySelector('#pdp-add-cart').onclick = () => addSelected(false);
  root.querySelector('#pdp-buy-now').onclick = () => addSelected(true);

  const runPinCheck = async () => {
    const pin = root.querySelector('#pdp-pin-input').value.trim().replace(/\s+/g, '');
    const out = root.querySelector('#pdp-pin-result');
    const btn = root.querySelector('#pdp-pin-btn');
    if (!/^\d{6}$/.test(pin)) {
      out.className = 'text-xs mt-2 text-red';
      out.textContent = 'Enter a valid 6-digit PIN code.';
      return;
    }
    if (btn) { btn.disabled = true; btn.textContent = '…'; }
    out.className = 'text-xs mt-2 text-muted';
    out.textContent = 'Checking PIN…';
    try {
      const meta = await lookupPostalPin(pin);
      const res = checkPincode(pin, state.shippingZones, state.store, meta);
      if (!res.valid) { out.className = 'text-xs mt-2 text-red fw-600'; out.textContent = res.message; return; }
      localStorage.setItem('xcmen_pin', pin);
      if (!res.serviceable) { out.className = 'text-xs mt-2 text-red fw-600'; out.textContent = res.message; return; }
      out.className = 'text-xs mt-2 text-green fw-600';
      const fallbackNote = !meta.apiOk ? ' (offline check)' : '';
      const places = Array.isArray(meta.places) ? meta.places : [];
      const areaNote = places.length > 1
        ? `<div class="text-xs text-muted mt-1" style="font-weight:400" title="${esc(places.join(', '))}">Areas (${places.length}): ${esc(places.slice(0, 4).join(', '))}${places.length > 4 ? ` +${places.length - 4} more` : ''}</div>`
        : '';
      out.innerHTML = `${esc(res.message)}${esc(fallbackNote)} · Shipping: ${esc(fmtMoney(res.fee))} (Free above ${esc(fmtMoney(res.freeThreshold))})${areaNote}`;
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Check'; }
    }
  };
  root.querySelector('#pdp-pin-btn').onclick = runPinCheck;
  root.querySelector('#pdp-pin-input').onkeydown = (e) => { if (e.key === 'Enter') runPinCheck(); };
  if (localStorage.getItem('xcmen_pin')) runPinCheck();

  root.querySelector('#pdp-write-review').onclick = () => {
    if (!state.user) {
      app.toast('Please sign in to submit a review.', 'info');
      app.openAuthModal({ onSuccess: () => root.querySelector('#pdp-write-review').click() });
      return;
    }
    app.openModal({
      title: `Review — ${p.title}`,
      subtitle: 'Reviews appear publicly after moderation.',
      body: `
        <div class="field mb-2">
          <label>Rating</label>
          <select id="rv-rating">
            <option value="5">5 ★ — Excellent</option>
            <option value="4">4 ★ — Good</option>
            <option value="3">3 ★ — Average</option>
            <option value="2">2 ★ — Below Average</option>
            <option value="1">1 ★ — Poor</option>
          </select>
        </div>
        <div class="field"><label>Your Review *</label><textarea id="rv-comment" rows="4" placeholder="Share feedback on fabric, fit, sizing…"></textarea></div>`,
      footer: `<button type="button" class="btn btn-outline" id="rv-cancel">Cancel</button><button type="button" class="btn btn-primary" id="rv-submit">Submit Review</button>`,
      onMount: (mb, mf) => {
        mf.querySelector('#rv-cancel').onclick = app.closeModal;
        mf.querySelector('#rv-submit').onclick = async (e) => {
          const comment = mb.querySelector('#rv-comment').value.trim();
          if (comment.length < 5) return app.toast('Write at least 5 characters.', 'warning');
          const btn = e.currentTarget; btn.disabled = true; btn.textContent = 'Submitting…';
          try {
            await addDoc(collection(db, COLLECTIONS.reviews), {
              productId: p.id, productTitle: p.title, userId: state.user.uid,
              customerName: state.userDoc?.name || state.user.displayName || state.user.email,
              rating: Number(mb.querySelector('#rv-rating').value || 5),
              comment, status: 'pending', createdAt: serverTimestamp(), createdAtMs: Date.now()
            });
            app.closeModal();
            app.toast('Review submitted for approval.', 'success');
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

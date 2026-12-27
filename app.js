// ============================================================================
// XC Men Customer Storefront — Main Coordinator & Router
// Real-time Firestore sync with xc-men-admin (zero redeployment needed).
// ============================================================================

import {
  auth, db, googleProvider, COLLECTIONS, DEFAULT_STORE_SETTINGS, DEFAULT_HOMEPAGE,
  DEFAULT_SIZE_GUIDE, PRESET_POLICIES, signInWithEmailAndPassword,
  createUserWithEmailAndPassword, updateProfile, sendPasswordResetEmail,
  signInWithPopup, fbSignOut, onAuthStateChanged, setPersistence,
  browserLocalPersistence, collection, doc, getDoc, getDocs, setDoc, addDoc, updateDoc,
  query, where, onSnapshot, arrayUnion, arrayRemove, serverTimestamp, friendlyError
} from './firebase.js';
import {
  esc, safeUrl, money, toDate, fmtDate, debounce, sortSizes, computeProductPricing,
  buildWhatsAppUrl, badgeClassForOrder, icon
} from './utils.js';
import { renderHome, renderCatalog, renderProductDetail } from './views-shop.js';
import {
  renderCartPage, computeCartSummary, renderCheckout, renderAccount,
  renderPolicy, renderHelp, renderTrackOrder
} from './views-checkout.js';

// ---------- Global Store State ----------
const state = {
  store: { ...DEFAULT_STORE_SETTINGS },
  homepage: structuredClone(DEFAULT_HOMEPAGE),
  policies: { ...PRESET_POLICIES },
  marketing: { flashSales: [], bundles: [], collections: {} },
  categories: [],
  brands: [],
  products: [],
  shippingZones: [],
  reviews: [],
  user: null,
  userDoc: null,
  cart: loadLocalCart(),
  appliedCoupon: null,
  loaded: false
};

function loadLocalCart() {
  try {
    const raw = JSON.parse(localStorage.getItem('xcmen_cart') || '[]');
    return Array.isArray(raw) ? raw : [];
  } catch { return []; }
}

function persistCart() {
  try { localStorage.setItem('xcmen_cart', JSON.stringify(state.cart)); } catch {}
}

function storeName() {
  return (state.store?.storeName || 'XC Men').trim() || 'XC Men';
}

function fmtMoney(amount) {
  return money(amount, state.store?.currencySymbol || '₹');
}

// ---------- Toast (Bottom-Center, Slide-Up / Slide-Down, 4s Min) ----------
export function toast(message, type = 'info', duration = 4000) {
  const container = document.getElementById('toast-container');
  if (!container) return;
  const displayMs = duration === 0 ? 0 : Math.max(4000, Number(duration) || 4000);
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.innerHTML = `<span class="toast-msg">${esc(message)}</span><button type="button" class="toast-close" aria-label="Close notification">&times;</button>`;
  let closing = false;
  let timer = null;
  const close = () => {
    if (closing) return;
    closing = true;
    if (timer) clearTimeout(timer);
    el.classList.add('toast-exit');
    const done = () => el.remove();
    el.addEventListener('animationend', done, { once: true });
    setTimeout(done, 320);
  };
  el.querySelector('button').onclick = close;
  container.appendChild(el);
  if (displayMs > 0) timer = setTimeout(close, displayMs);
}

// ---------- Modal Primitive ----------
let modalCleanup = null;
export function openModal({ title, subtitle = '', body = '', footer = '', size = '', onMount = null, onClose = null }) {
  const overlay = document.getElementById('modal-overlay');
  const box = document.getElementById('modal-box');
  box.className = `modal-box ${size}`.trim();
  document.getElementById('modal-title').textContent = title || '';
  const sub = document.getElementById('modal-subtitle');
  sub.textContent = subtitle;
  sub.classList.toggle('hidden', !subtitle);
  const bodyEl = document.getElementById('modal-body');
  const footEl = document.getElementById('modal-footer');
  bodyEl.innerHTML = body;
  footEl.innerHTML = footer;
  footEl.classList.toggle('hidden', !footer);
  overlay.classList.remove('hidden');
  modalCleanup = onClose;
  if (onMount) onMount(bodyEl, footEl);
}

export function closeModal() {
  document.getElementById('modal-overlay').classList.add('hidden');
  if (modalCleanup) { const fn = modalCleanup; modalCleanup = null; fn(); }
}

document.getElementById('modal-close').onclick = closeModal;
document.getElementById('modal-overlay').addEventListener('click', (e) => {
  if (e.target.id === 'modal-overlay') closeModal();
});

// ---------- Cart State & Quick-Add Size Picker ----------
function addToCart(product, size, qty = 1) {
  const avail = Math.max(0, Number(product?.sizeStock?.[size] ?? 0));
  if (avail <= 0) {
    toast(`Size ${size} is currently out of stock.`, 'warning');
    return false;
  }
  const existing = state.cart.find(it => it.productId === product.id && it.size === size);
  const nextQty = (existing ? existing.quantity : 0) + qty;
  if (nextQty > avail) {
    toast(`Only ${avail} unit(s) available in size ${size}.`, 'warning');
    return false;
  }
  if (existing) existing.quantity = nextQty;
  else {
    state.cart.push({
      productId: product.id,
      styleCode: (product.styleCode || '').toUpperCase(),
      title: product.title || '',
      colour: product.colour || 'Standard',
      colourHex: product.colourHex || '#181818',
      category: product.categoryName || product.category || '',
      size,
      sku: product.sizeSkus?.[size] || '',
      image: safeUrl((product.images || [])[0] || ''),
      price: Number(product.price || 0),
      quantity: qty
    });
  }
  persistCart();
  updateHeaderCounts();
  toast(`Added ${product.title} (${size}) to bag.`, 'success');
  return true;
}

function openQuickAddModal(productId) {
  const p = state.products.find(x => x.id === productId);
  if (!p) return;
  const sizes = sortSizes(Object.keys(p.sizeStock || {}));
  const inStockSizes = sizes.filter(sz => Number(p.sizeStock[sz] || 0) > 0);
  if (!inStockSizes.length) {
    toast('This product is currently out of stock.', 'warning');
    return;
  }
  if (inStockSizes.length === 1) {
    addToCart(p, inStockSizes[0], 1);
    return;
  }
  const img = safeUrl((p.images || [])[0] || '');
  const pricing = computeProductPricing(p, state.marketing);
  let selected = inStockSizes[0];

  openModal({
    title: 'Select Size',
    subtitle: `${(p.styleCode || '').toUpperCase()} · ${p.colour || 'Standard'}`,
    body: `
      <div style="display:flex;gap:12px;align-items:center;margin-bottom:16px">
        ${img ? `<img src="${esc(img)}" alt="${esc(p.title)}" style="width:62px;height:76px;object-fit:cover;border-radius:10px;border:1px solid var(--border)" />` : ''}
        <div style="min-width:0">
          <div class="fw-600 clamp-2">${esc(p.title)}</div>
          <div class="fw-700 tabular mt-1">${esc(fmtMoney(pricing.price))}</div>
        </div>
      </div>
      <div class="size-select-grid" id="qa-sizes">
        ${sizes.map(sz => {
          const qty = Math.max(0, Number(p.sizeStock[sz] || 0));
          return `<button type="button" class="pdp-size-btn ${sz === selected ? 'active' : ''}" data-qsz="${esc(sz)}" ${qty <= 0 ? 'disabled' : ''}>
            <strong>${esc(sz)}</strong>
            <small>${qty <= 0 ? 'Out' : (qty <= 5 ? `${qty} left` : 'In Stock')}</small>
          </button>`;
        }).join('')}
      </div>`,
    footer: `
      <a href="#product/${esc(p.id)}" class="btn btn-outline" id="qa-details">View Details</a>
      <button type="button" class="btn btn-primary" id="qa-confirm">${icon('cart', 17)} Add to Bag</button>
    `,
    onMount: (mb, mf) => {
      mb.querySelectorAll('[data-qsz]').forEach(btn => {
        btn.onclick = () => {
          selected = btn.dataset.qsz;
          mb.querySelectorAll('[data-qsz]').forEach(x => x.classList.toggle('active', x.dataset.qsz === selected));
        };
      });
      mf.querySelector('#qa-details').onclick = closeModal;
      mf.querySelector('#qa-confirm').onclick = () => {
        if (addToCart(p, selected, 1)) closeModal();
      };
    }
  });
}

function updateCartQty(productId, size, delta) {
  const idx = state.cart.findIndex(it => it.productId === productId && it.size === size);
  if (idx === -1) return;
  const prod = state.products.find(p => p.id === productId);
  const avail = prod ? Math.max(0, Number(prod.sizeStock?.[size] ?? 0)) : 99;
  const next = state.cart[idx].quantity + delta;
  if (next <= 0) state.cart.splice(idx, 1);
  else if (next > avail) { toast(`Maximum ${avail} unit(s) available.`, 'warning'); return; }
  else state.cart[idx].quantity = next;
  persistCart();
  updateHeaderCounts();
}

function removeFromCart(productId, size) {
  state.cart = state.cart.filter(it => !(it.productId === productId && it.size === size));
  persistCart();
  updateHeaderCounts();
}

// ---------- Slide-Over Bag Drawer ----------
function openCartDrawer() {
  document.getElementById('cart-overlay').classList.remove('hidden');
  renderCartDrawerBody();
}

function closeCartDrawer() {
  document.getElementById('cart-overlay').classList.add('hidden');
}

function renderCartDrawerBody() {
  const sum = computeCartSummary(appApi, '', localStorage.getItem('xcmen_pin') || '');
  document.getElementById('cart-drawer-title').textContent = `Shopping Bag (${sum.itemCount})`;
  const body = document.getElementById('cart-drawer-body');
  const foot = document.getElementById('cart-drawer-foot');

  if (!sum.items.length) {
    body.innerHTML = `<div class="empty-state"><h3>Your bag is empty</h3><p>Explore shirts, tees, jeans, and everyday essentials.</p></div>`;
    foot.innerHTML = `<a href="#catalog" class="btn btn-primary" style="width:100%" id="cd-shop">Continue Shopping</a>`;
    foot.querySelector('#cd-shop').onclick = closeCartDrawer;
    return;
  }

  body.innerHTML = sum.items.map(it => `
    <div style="display:flex;gap:12px;padding:12px 0;border-bottom:1px solid var(--surface-low)">
      <a href="#product/${esc(it.productId)}" style="flex-shrink:0" data-cdlink>
        ${it.image ? `<img src="${esc(it.image)}" alt="${esc(it.title)}" style="width:64px;height:80px;object-fit:cover;border-radius:10px;border:1px solid var(--border)" />` : `<div style="width:64px;height:80px;background:var(--surface-low);border-radius:10px"></div>`}
      </a>
      <div style="min-width:0;flex:1">
        <a href="#product/${esc(it.productId)}" class="fw-600 text-sm clamp-2" data-cdlink>${esc(it.title)}</a>
        <div class="text-xs text-muted">${esc(it.colour)} · Size <strong>${esc(it.size)}</strong></div>
        <div class="fw-700 text-sm tabular mt-1">${esc(fmtMoney(it.unitPrice * it.quantity))}</div>
        <div style="display:flex;align-items:center;justify-content:space-between;margin-top:6px">
          <div class="qty-control">
            <button type="button" class="qty-btn" data-cdq="${esc(it.productId)}::${esc(it.size)}::-1">−</button>
            <span class="qty-val">${it.quantity}</span>
            <button type="button" class="qty-btn" data-cdq="${esc(it.productId)}::${esc(it.size)}::1">+</button>
          </div>
          <button type="button" class="text-xs text-red fw-600" style="border:0;background:none" data-cdr="${esc(it.productId)}::${esc(it.size)}">Remove</button>
        </div>
      </div>
    </div>`).join('');

  const waPhone = state.store.supportWhatsApp || state.store.supportPhone || '';
  const waUrl = buildWhatsAppUrl(
    waPhone,
    `Hi ${storeName()}, I want to order:\n${sum.items.map(i => `• ${i.title} (${i.size}) × ${i.quantity}`).join('\n')}\nTotal: ${fmtMoney(sum.total)}`
  );

  foot.innerHTML = `
    <div style="width:100%;display:grid;gap:8px">
      <div style="display:flex;justify-content:space-between;font-size:15px;font-weight:700"><span>Estimated Total</span><span class="tabular">${esc(fmtMoney(sum.total))}</span></div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
        <a href="#cart" class="btn btn-outline" id="cd-view-cart">View Bag</a>
        <button type="button" class="btn btn-primary" id="cd-checkout">Checkout</button>
      </div>
      ${waUrl ? `<a href="${esc(waUrl)}" target="_blank" rel="noopener" class="btn btn-whatsapp btn-sm" style="width:100%">${icon('chat', 15)} Order on WhatsApp</a>` : ''}
    </div>`;

  body.querySelectorAll('[data-cdlink]').forEach(a => a.onclick = closeCartDrawer);
  body.querySelectorAll('[data-cdq]').forEach(b => b.onclick = () => {
    const [pid, sz, d] = b.dataset.cdq.split('::');
    updateCartQty(pid, sz, Number(d));
    renderCartDrawerBody();
  });
  body.querySelectorAll('[data-cdr]').forEach(b => b.onclick = () => {
    const [pid, sz] = b.dataset.cdr.split('::');
    removeFromCart(pid, sz);
    renderCartDrawerBody();
  });
  foot.querySelector('#cd-view-cart').onclick = closeCartDrawer;
  foot.querySelector('#cd-checkout').onclick = () => {
    closeCartDrawer();
    if (!state.user) {
      toast('Please sign in or register to proceed to checkout.', 'info');
      openAuthModal({ onSuccess: () => navigate('#checkout') });
      return;
    }
    navigate('#checkout');
  };
}

document.getElementById('header-cart-btn').onclick = openCartDrawer;
document.getElementById('cart-drawer-close').onclick = closeCartDrawer;
document.getElementById('cart-overlay').addEventListener('click', (e) => {
  if (e.target.id === 'cart-overlay') closeCartDrawer();
});

// ---------- Wishlist (Saved in users/{uid}.wishlist) ----------
function isWishlisted(productId) {
  return Array.isArray(state.userDoc?.wishlist) && state.userDoc.wishlist.includes(productId);
}

async function toggleWishlist(productId, btnEl = null) {
  if (!state.user) {
    toast('Sign in to save items to your Wishlist.', 'info');
    openAuthModal({ onSuccess: () => toggleWishlist(productId, btnEl) });
    return;
  }
  const active = isWishlisted(productId);
  try {
    const ref = doc(db, COLLECTIONS.users, state.user.uid);
    if (active) {
      await updateDoc(ref, { wishlist: arrayRemove(productId), updatedAt: serverTimestamp() });
      state.userDoc.wishlist = (state.userDoc.wishlist || []).filter(id => id !== productId);
      toast('Removed from wishlist.', 'info');
    } else {
      await updateDoc(ref, { wishlist: arrayUnion(productId), updatedAt: serverTimestamp() });
      state.userDoc.wishlist = [...new Set([...(state.userDoc.wishlist || []), productId])];
      toast('Saved to wishlist!', 'success');
    }
    if (btnEl) {
      const nowActive = !active;
      btnEl.classList.toggle('active', nowActive);
      btnEl.innerHTML = icon('heart', 18, nowActive);
    }
    updateHeaderCounts();
  } catch (err) {
    toast(friendlyError(err), 'error');
  }
}

// ---------- Size Guide Modal ----------
function openSizeGuideModal() {
  const sg = state.store?.sizeGuide || DEFAULT_SIZE_GUIDE;
  const renderTable = (sec) => !sec ? '' : `
    <div class="mb-3">
      <h3 style="margin:0 0 8px;font-size:14px">${esc(sec.title)}</h3>
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr>${(sec.headers || []).map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead>
          <tbody>${(sec.rows || []).map(row => `<tr>${row.map((cell, i) => `<td class="${i === 0 ? 'fw-700' : 'tabular'}">${esc(cell)}</td>`).join('')}</tr>`).join('')}</tbody>
        </table>
      </div>
    </div>`;

  openModal({
    title: `${storeName()} — Size Guide`,
    subtitle: 'Standard menswear measurements (in inches)',
    size: 'lg',
    body: `${renderTable(sg.tops)}${renderTable(sg.bottoms)}${sg.tip ? `<div class="alert alert-info text-xs">${esc(sg.tip)}</div>` : ''}`
  });
}

// ---------- Auth Modal ----------
function openAuthModal({ mode = 'login', onSuccess = null } = {}) {
  let tab = mode;
  const draw = () => {
    openModal({
      title: tab === 'register' ? `Create ${storeName()} Account` : (tab === 'reset' ? 'Reset Password' : `Login to ${storeName()}`),
      subtitle: 'Orders, wishlist, saved addresses & strict 7-day returns.',
      body: `
        <div class="auth-tabs">
          <button type="button" class="auth-tab ${tab === 'login' ? 'active' : ''}" data-atab="login">Login</button>
          <button type="button" class="auth-tab ${tab === 'register' ? 'active' : ''}" data-atab="register">Create Account</button>
        </div>
        <div id="auth-err" class="alert alert-red hidden"></div>
        ${tab === 'reset' ? `
          <div class="field"><label>Account Email *</label><input id="au-email" type="email" placeholder="you@example.com" /></div>
          <button type="button" class="btn btn-primary mt-3" style="width:100%" id="au-go">Send Password Reset Email</button>
          <button type="button" class="btn btn-outline btn-sm mt-2" style="width:100%" id="au-back">Back to Login</button>
        ` : `
          <form id="auth-form" style="display:grid;gap:12px">
            ${tab === 'register' ? `<div class="field"><label>Full Name *</label><input id="au-name" type="text" required placeholder="Rahul Menon" /></div>` : ''}
            ${tab === 'register' ? `<div class="field"><label>Mobile Number *</label><input id="au-phone" type="tel" required placeholder="10-digit mobile" /></div>` : ''}
            <div class="field"><label>Email Address *</label><input id="au-email" type="email" required placeholder="you@example.com" /></div>
            <div class="field"><label>Password *</label><input id="au-pass" type="password" required minlength="6" placeholder="Minimum 6 characters" /></div>
            <button type="submit" class="btn btn-primary btn-lg" style="width:100%" id="au-go">${tab === 'register' ? 'Create Account' : 'Login'}</button>
          </form>
          ${tab === 'login' ? `<div style="text-align:right;margin-top:8px"><button type="button" class="text-xs text-brand fw-600" style="border:0;background:none" id="au-forgot">Forgot Password?</button></div>` : ''}
          <div class="auth-divider">OR</div>
          <button type="button" class="btn btn-outline" style="width:100%" id="au-google">Continue with Google</button>
        `}
      `,
      onMount: (mb) => {
        const showErr = (msg) => { const el = mb.querySelector('#auth-err'); el.textContent = msg; el.classList.remove('hidden'); };
        mb.querySelectorAll('[data-atab]').forEach(b => b.onclick = () => { tab = b.dataset.atab; draw(); });
        mb.querySelector('#au-forgot')?.addEventListener('click', () => { tab = 'reset'; draw(); });
        mb.querySelector('#au-back')?.addEventListener('click', () => { tab = 'login'; draw(); });

        if (tab === 'reset') {
          mb.querySelector('#au-go').onclick = async () => {
            const email = mb.querySelector('#au-email').value.trim();
            if (!email) return showErr('Enter your registered email address.');
            try { await sendPasswordResetEmail(auth, email); toast('Password reset link sent.', 'success'); closeModal(); }
            catch (err) { showErr(friendlyError(err)); }
          };
          return;
        }

        mb.querySelector('#auth-form').onsubmit = async (e) => {
          e.preventDefault();
          const btn = mb.querySelector('#au-go');
          const email = mb.querySelector('#au-email').value.trim();
          const pass = mb.querySelector('#au-pass').value;
          btn.disabled = true; btn.textContent = 'Please wait…';
          try {
            if (tab === 'register') {
              const name = mb.querySelector('#au-name').value.trim();
              const phone = mb.querySelector('#au-phone').value.trim();
              const cred = await createUserWithEmailAndPassword(auth, email, pass);
              await updateProfile(cred.user, { displayName: name });
              await ensureUserDoc(cred.user, { name, phone });
              toast(`Welcome to ${storeName()}, ${name}!`, 'success');
            } else {
              const cred = await signInWithEmailAndPassword(auth, email, pass);
              await ensureUserDoc(cred.user);
              toast('Signed in successfully!', 'success');
            }
            closeModal();
            if (onSuccess) onSuccess();
          } catch (err) {
            showErr(friendlyError(err));
            btn.disabled = false; btn.textContent = tab === 'register' ? 'Create Account' : 'Login';
          }
        };

        mb.querySelector('#au-google')?.addEventListener('click', async () => {
          try {
            const cred = await signInWithPopup(auth, googleProvider);
            await ensureUserDoc(cred.user);
            toast('Signed in with Google!', 'success');
            closeModal();
            if (onSuccess) onSuccess();
          } catch (err) { showErr(friendlyError(err)); }
        });
      }
    });
  };
  draw();
}

async function ensureUserDoc(user, extra = {}) {
  const ref = doc(db, COLLECTIONS.users, user.uid);
  const snap = await getDoc(ref);
  if (!snap.exists()) {
    const docData = {
      uid: user.uid,
      email: user.email || '',
      name: extra.name || user.displayName || '',
      phone: extra.phone || '',
      addresses: [],
      wishlist: [],
      createdAt: serverTimestamp(),
      createdAtMs: Date.now(),
      updatedAt: serverTimestamp()
    };
    await setDoc(ref, docData);
    state.userDoc = docData;
  } else {
    state.userDoc = { id: snap.id, ...snap.data() };
  }
  updateHeaderUser();
  updateHeaderCounts();
}

async function signOutUser() {
  await fbSignOut(auth);
  state.user = null;
  state.userDoc = null;
  document.getElementById('account-dropdown').classList.add('hidden');
  updateHeaderUser();
  updateHeaderCounts();
  toast('Signed out.', 'info');
  renderRoute();
}

function getProductRating(productId) {
  const list = state.reviews.filter(r => r.productId === productId);
  if (!list.length) return { avg: 0, count: 0 };
  const sum = list.reduce((s, r) => s + Math.min(5, Math.max(1, Number(r.rating || 5))), 0);
  return { avg: sum / list.length, count: list.length };
}

// ---------- Announcement Bar (Desktop Infinite Marquee + Mobile Seamless Slider) ----------
let annTimer = null;
let annResetTimer = null;
let annResizeBound = false;

function clearAnnTimers() {
  if (annTimer) { clearTimeout(annTimer); annTimer = null; }
  if (annResetTimer) { clearTimeout(annResetTimer); annResetTimer = null; }
}

function startMobileAnnouncementSlider() {
  clearAnnTimers();
  const track = document.getElementById('ann-mobile-track');
  if (!track) return;
  const totalSlides = Number(track.dataset.count || 0);
  const pauseDuration = Math.max(2, Number(state.homepage?.announcementDurationSec || 4)) * 1000;
  const slideDuration = 700;
  let currentSlide = 0;

  track.style.transition = 'none';
  track.style.transform = 'translateX(0)';

  const isMobile = () => window.matchMedia('(max-width: 600px)').matches;
  const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (totalSlides <= 1 || !isMobile() || reducedMotion()) return;

  const nextSlide = () => {
    if (!document.body.contains(track) || !isMobile()) { clearAnnTimers(); return; }
    currentSlide++;
    track.style.transition = `transform ${slideDuration}ms cubic-bezier(.22,.61,.36,1)`;
    track.style.transform = `translateX(-${currentSlide * 100}%)`;

    if (currentSlide === totalSlides) {
      annResetTimer = setTimeout(() => {
        track.style.transition = 'none';
        currentSlide = 0;
        track.style.transform = 'translateX(0)';
      }, slideDuration);
    }
    annTimer = setTimeout(nextSlide, pauseDuration + slideDuration);
  };

  annTimer = setTimeout(nextSlide, pauseDuration);
}

function renderAnnouncementBar() {
  const bar = document.getElementById('ann-bar-root');
  if (!bar) return;
  clearAnnTimers();

  const active = (state.homepage?.announcements || [])
    .filter(a => a.active !== false && String(a.text || '').trim())
    .map(a => String(a.text).trim());

  if (!active.length) {
    bar.innerHTML = '';
    bar.classList.add('hidden');
    return;
  }
  bar.classList.remove('hidden');

  // Repeat enough items inside each desktop group so -50% marquee fills ultra-wide screens seamlessly
  const repeated = [];
  while (repeated.length < Math.max(4, active.length * 2)) repeated.push(...active);
  const groupHtml = repeated
    .map(txt => `<span>${esc(txt)}</span><span class="marquee-star" aria-hidden="true">✦</span>`)
    .join('');

  const mobileSlides = active.length > 1
    ? [...active, active[0]]
        .map((txt, i) => `<div class="ann-mobile-slide"${i === active.length ? ' aria-hidden="true"' : ''}><span>${esc(txt)}</span></div>`)
        .join('')
    : `<div class="ann-mobile-slide"><span>${esc(active[0])}</span></div>`;

  bar.innerHTML = `
    <div class="marquee-mask">
      <div class="ann-desktop-track">
        <div class="ann-desktop-group">${groupHtml}</div>
        <div class="ann-desktop-group" aria-hidden="true">${groupHtml}</div>
      </div>
      <div class="ann-mobile-slider">
        <div class="ann-mobile-track" id="ann-mobile-track" data-count="${active.length}">${mobileSlides}</div>
      </div>
    </div>`;

  if (!annResizeBound) {
    window.addEventListener('resize', startMobileAnnouncementSlider);
    annResizeBound = true;
  }
  startMobileAnnouncementSlider();
}

// ---------- Dynamic Branding & Footer ----------
function applyBranding() {
  const name = storeName();
  document.title = `${name} — Menswear Store`;
  document.getElementById('header-store-name').textContent = name;
  document.getElementById('footer-brand-name').textContent = name;
  document.getElementById('maint-store-name').textContent = name;
  document.getElementById('footer-about').textContent = state.store.description || 'Modern menswear crafted for everyday confidence.';
  document.getElementById('footer-copy').textContent = `© ${new Date().getFullYear()} ${name}. All rights reserved.`;
  document.getElementById('footer-currency').textContent = `${state.store.currencyCode || 'INR'} (${state.store.currencySymbol || '₹'})`;

  const logoWrap = document.getElementById('brand-logo-wrap');
  const logoUrl = safeUrl(state.store.logoUrl || '');
  logoWrap.innerHTML = logoUrl ? `<img class="brand-logo-img" src="${esc(logoUrl)}" alt="${esc(name)}" />` : '';

  const st = state.store;
  const wa = buildWhatsAppUrl(st.supportWhatsApp || st.supportPhone, `Hi ${name}, I have an enquiry.`);
  document.getElementById('footer-contact').innerHTML = [
    st.supportPhone ? `Phone: <a href="tel:${esc(st.supportPhone)}" style="display:inline">${esc(st.supportPhone)}</a>` : '',
    st.supportEmail ? `Email: <a href="mailto:${esc(st.supportEmail)}" style="display:inline">${esc(st.supportEmail)}</a>` : '',
    wa ? `<a href="${esc(wa)}" target="_blank" rel="noopener" style="color:#86efac;font-weight:600;margin-top:4px;display:inline-block">Chat on WhatsApp →</a>` : '',
    st.supportHours ? `<div style="margin-top:4px;opacity:0.75">${esc(st.supportHours)}</div>` : ''
  ].filter(Boolean).join('<br/>') || 'Contact details coming soon.';

  document.getElementById('footer-address').innerHTML = [
    st.address ? esc(st.address) : `${esc(name)} Retail Store, Kerala, India`,
    st.gstNumber ? `GSTIN: <span class="mono">${esc(st.gstNumber)}</span>` : '',
    `Shipping: ${esc(fmtMoney(st.flatShippingFee ?? 99))} Kerala · ${esc(fmtMoney(st.outsideKeralaShippingFee ?? 199))} outside`
  ].filter(Boolean).join('<br/>');

  const gate = document.getElementById('maintenance-gate');
  gate.classList.toggle('hidden', !st.maintenanceMode);
  if (st.maintenanceMode) {
    document.getElementById('maint-actions').innerHTML = wa
      ? `<a href="${esc(wa)}" target="_blank" rel="noopener" class="btn btn-whatsapp">WhatsApp Support</a>`
      : '';
  }
}

function updateHeaderCounts() {
  const cartQty = state.cart.reduce((s, it) => s + Number(it.quantity || 0), 0);
  const cb = document.getElementById('cart-count');
  cb.textContent = cartQty;
  cb.classList.toggle('hidden', cartQty <= 0);

  const wishQty = (state.userDoc?.wishlist || []).length;
  const wb = document.getElementById('wish-count');
  wb.textContent = wishQty;
  wb.classList.toggle('hidden', wishQty <= 0);
}

function updateHeaderUser() {
  const btn = document.getElementById('header-auth-btn');
  if (state.user) {
    const first = (state.userDoc?.name || state.user.displayName || state.user.email || 'Account').split(/[\s@]/)[0];
    btn.textContent = `${first}`;
  } else {
    btn.textContent = 'Account';
  }
}

document.getElementById('header-auth-btn').onclick = (e) => {
  e.stopPropagation();
  if (!state.user) { openAuthModal(); return; }
  document.getElementById('account-dropdown').classList.toggle('hidden');
};
document.getElementById('dd-logout-btn').onclick = signOutUser;
document.addEventListener('click', (e) => {
  if (!e.target.closest('#account-wrap')) document.getElementById('account-dropdown').classList.add('hidden');
  if (!e.target.closest('#header-search-form')) document.getElementById('search-suggest').classList.add('hidden');
});

// Live Desktop Search Suggestions
const deskSearch = document.getElementById('header-search-input');
const suggestBox = document.getElementById('search-suggest');
deskSearch.addEventListener('input', debounce(() => {
  const q = deskSearch.value.trim().toLowerCase();
  if (q.length < 2) { suggestBox.classList.add('hidden'); return; }
  const hits = state.products.filter(p => [p.title, p.styleCode, p.colour, p.categoryName, p.brandName].join(' ').toLowerCase().includes(q)).slice(0, 6);
  if (!hits.length) suggestBox.innerHTML = `<div class="suggest-item text-muted">No matches for "${esc(q)}"</div>`;
  else {
    suggestBox.innerHTML = hits.map(p => {
      const img = safeUrl((p.images || [])[0] || '');
      const pr = computeProductPricing(p, state.marketing);
      return `<a href="#product/${esc(p.id)}" class="suggest-item" data-sug>
        ${img ? `<img src="${esc(img)}" alt="" />` : `<div style="width:36px;height:46px;background:var(--surface-low);border-radius:6px"></div>`}
        <div style="min-width:0;flex:1">
          <div class="fw-600 truncate">${esc(p.title)}</div>
          <div class="text-xs text-muted">${esc((p.styleCode || '').toUpperCase())} · ${esc(p.colour || '')} · <strong style="color:var(--ink)">${esc(fmtMoney(pr.price))}</strong></div>
        </div>
      </a>`;
    }).join('');
    suggestBox.querySelectorAll('[data-sug]').forEach(a => a.onclick = () => suggestBox.classList.add('hidden'));
  }
  suggestBox.classList.remove('hidden');
}, 180));

document.getElementById('header-search-form').onsubmit = (e) => {
  e.preventDefault();
  suggestBox.classList.add('hidden');
  navigate(`#catalog?q=${encodeURIComponent(deskSearch.value.trim())}`);
};

// ---------- Router ----------
function parseHash() {
  const raw = (location.hash || '#home').slice(1);
  const [pathPart, qs = ''] = raw.split('?');
  const parts = pathPart.split('/').filter(Boolean);
  const queryParams = Object.fromEntries(new URLSearchParams(qs).entries());
  return { route: parts[0] || 'home', arg: parts[1] || '', queryParams };
}

function navigate(hash) {
  if (location.hash === hash) renderRoute();
  else location.hash = hash;
}

const appApi = {
  state,
  storeName,
  fmtMoney,
  toast,
  openModal,
  closeModal,
  openAuthModal,
  openSizeGuideModal,
  openQuickAddModal,
  openCartDrawer,
  addToCart,
  updateCartQty,
  removeFromCart,
  persistCart,
  isWishlisted,
  toggleWishlist,
  getProductRating,
  updateHeaderCounts,
  updateHeaderUser,
  signOutUser,
  openSupportChat: () => setSupportChatOpen(true),
  navigate
};

async function renderRoute() {
  const root = document.getElementById('app-root');
  if (!state.loaded) return;
  const { route, arg, queryParams } = parseHash();

  const activeNavKey = route === 'home' ? 'home'
    : (['catalog', 'product'].includes(route) ? 'catalog'
    : (route === 'account' && queryParams.tab === 'wishlist' ? 'wishlist'
    : (['account', 'track'].includes(route) ? 'account' : '')));

  document.querySelectorAll('[data-dnav]').forEach(el => el.classList.toggle('active', el.dataset.dnav === activeNavKey));
  document.querySelectorAll('[data-mnav]').forEach(el => el.classList.toggle('active', el.dataset.mnav === activeNavKey));

  window.scrollTo(0, 0);
  if (route === 'catalog') await renderCatalog(root, { app: appApi, queryParams });
  else if (route === 'product') await renderProductDetail(root, { app: appApi, productId: arg });
  else if (route === 'cart') await renderCartPage(root, { app: appApi });
  else if (route === 'checkout') await renderCheckout(root, { app: appApi });
  else if (route === 'account') await renderAccount(root, { app: appApi, queryParams });
  else if (route === 'policy') renderPolicy(root, { app: appApi, policyKey: arg });
  else if (route === 'help') renderHelp(root, { app: appApi });
  else if (route === 'track') renderTrackOrder(root, { app: appApi });
  else await renderHome(root, { app: appApi });
}

window.addEventListener('hashchange', renderRoute);

// ---------- Floating Support Tickets Chat Box ----------
let supportChatOpen = false;
let supportChatTickets = null;
let supportChatLoading = false;
let lastRaisedWa = null; // { id, url }

function buildTicketWhatsAppUrl(ticket) {
  const waPhone = state.store.supportWhatsApp || state.store.supportPhone || '';
  if (!waPhone) return '';
  const shortId = String(ticket.id || '').slice(0, 8).toUpperCase();
  const lines = [
    `Hi ${storeName()}, I just raised a support ticket.`,
    '',
    ...(shortId ? [`Ticket ID: #${shortId}`] : []),
    `Name: ${ticket.customerName || state.userDoc?.name || state.user?.displayName || 'Customer'}`,
    ...(ticket.customerPhone ? [`Phone: ${ticket.customerPhone}`] : []),
    `Category: ${ticket.category || 'General'}`,
    ...(ticket.orderRef ? [`Order ID: ${ticket.orderRef}`] : []),
    `Message: ${ticket.message || ''}`
  ];
  return buildWhatsAppUrl(waPhone, lines.join('\n'));
}

async function fetchOpenSupportTickets() {
  if (!state.user) { supportChatTickets = []; return; }
  supportChatLoading = true;
  try {
    const snap = await getDocs(query(collection(db, COLLECTIONS.supportTickets), where('userId', '==', state.user.uid)));
    supportChatTickets = snap.docs
      .map(d => ({ id: d.id, ...d.data() }))
      .filter(t => !['resolved', 'closed'].includes(String(t.status || 'Open').toLowerCase()))
      .sort((a, b) => (toDate(b.createdAt || b.createdAtMs)?.getTime() || 0) - (toDate(a.createdAt || a.createdAtMs)?.getTime() || 0));
  } catch {
    supportChatTickets = [];
  }
  supportChatLoading = false;
}

function renderSupportChatBody() {
  const body = document.getElementById('support-chat-body');
  const sub = document.getElementById('support-chat-sub');
  if (!body) return;
  if (sub) {
    sub.textContent = state.store.supportHours || 'We reply on WhatsApp during support hours';
  }
  const waPhone = state.store.supportWhatsApp || state.store.supportPhone || '';
  const waUrl = buildWhatsAppUrl(waPhone, `Hi ${storeName()}, I need help with my order / enquiry.`);

  if (!state.user) {
    body.innerHTML = `
      <div style="text-align:center;padding:8px 2px">
        <p class="text-sm text-muted" style="margin:0 0 12px">Sign in to raise a support ticket, view open tickets, and continue directly on WhatsApp.</p>
        <button type="button" class="btn btn-primary btn-sm" style="width:100%" id="sc-login-btn">Login / Create Account</button>
        ${waUrl ? `<a href="${esc(waUrl)}" target="_blank" rel="noopener" class="btn btn-whatsapp btn-sm mt-2" style="width:100%">${icon('chat', 15)} Chat on WhatsApp</a>` : ''}
      </div>`;
    body.querySelector('#sc-login-btn').onclick = () => {
      openAuthModal({ onSuccess: async () => { await fetchOpenSupportTickets(); renderSupportChatBody(); } });
    };
    return;
  }

  const openTickets = supportChatTickets || [];
  body.innerHTML = `
    ${lastRaisedWa?.url ? `
      <div class="support-wa-handoff">
        <div class="text-xs"><strong>Ticket #${esc(lastRaisedWa.id)} raised.</strong> Continue on WhatsApp with your details prefilled:</div>
        <a href="${esc(lastRaisedWa.url)}" target="_blank" rel="noopener noreferrer" class="btn btn-whatsapp btn-sm" style="width:100%">${icon('chat', 15)} Continue on WhatsApp →</a>
      </div>` : ''}

    <form id="sc-ticket-form" style="display:grid;gap:8px">
      <div class="field">
        <label>Category</label>
        <select id="sc-cat">
          <option>Order Status</option>
          <option>Sizing &amp; Fit</option>
          <option>Returns &amp; Exchange</option>
          <option>Payment / UPI</option>
          <option>Other</option>
        </select>
      </div>
      <div class="field">
        <label>Order ID (Optional)</label>
        <input id="sc-ref" type="text" placeholder="e.g. XC261224-1234" />
      </div>
      <div class="field">
        <label>Message *</label>
        <textarea id="sc-msg" rows="3" required placeholder="How can we help you?"></textarea>
      </div>
      <button type="submit" class="btn btn-whatsapp btn-sm" id="sc-send">${icon('chat', 15)} Raise Ticket &amp; Open WhatsApp</button>
    </form>

    <div style="border-top:1px solid var(--border);padding-top:10px;display:grid;gap:8px">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
        <strong class="text-xs" style="text-transform:uppercase;letter-spacing:0.04em;color:var(--muted)">Open Tickets (${openTickets.length})</strong>
      </div>
      ${supportChatLoading
        ? `<div class="text-xs text-muted">Loading open tickets…</div>`
        : (openTickets.length ? `<div class="support-open-list">${openTickets.map(t => {
          const tWa = buildTicketWhatsAppUrl(t);
          return `
          <div class="support-mini-ticket">
            <div class="support-mini-ticket-head">
              <strong>#${esc(String(t.id).slice(0, 8).toUpperCase())} · ${esc(t.category || 'General')}</strong>
              <span class="badge ${badgeClassForOrder(t.status)}">${esc(t.status || 'Open')}</span>
            </div>
            <div class="support-mini-msg">${esc(t.message)}</div>
            <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap">
              <span class="text-xs text-muted">${esc(fmtDate(t.createdAt || t.createdAtMs, true))}${t.orderRef ? ` · #${esc(t.orderRef)}` : ''}</span>
              ${tWa ? `<a href="${esc(tWa)}" target="_blank" rel="noopener noreferrer" class="text-xs fw-600" style="color:var(--wa);text-decoration:underline">WhatsApp →</a>` : ''}
            </div>
          </div>`;
        }).join('')}</div>` : `<div class="text-xs text-muted">No open tickets right now.</div>`)}
    </div>`;

  body.querySelector('#sc-ticket-form').onsubmit = async (e) => {
    e.preventDefault();
    const btn = body.querySelector('#sc-send');
    const msg = body.querySelector('#sc-msg').value.trim();
    if (msg.length < 5) return toast('Please enter a short message (min 5 chars).', 'warning');
    btn.disabled = true;
    btn.textContent = 'Opening WhatsApp…';
    const payload = {
      userId: state.user.uid,
      customerName: state.userDoc?.name || state.user.displayName || 'Customer',
      customerPhone: state.userDoc?.phone || '',
      customerEmail: state.user.email || '',
      category: body.querySelector('#sc-cat').value,
      orderRef: body.querySelector('#sc-ref').value.trim(),
      message: msg,
      status: 'Open',
      createdAt: serverTimestamp(),
      createdAtMs: Date.now()
    };
    try {
      const ref = await addDoc(collection(db, COLLECTIONS.supportTickets), payload);
      const tWa = buildTicketWhatsAppUrl({ id: ref?.id || '', ...payload });
      if (tWa) {
        lastRaisedWa = { id: String(ref?.id || '').slice(0, 8).toUpperCase() || 'NEW', url: tWa };
        window.open(tWa, '_blank', 'noopener,noreferrer');
        toast('Ticket raised! Redirecting to WhatsApp with your details.', 'success');
      } else {
        lastRaisedWa = null;
        toast('Ticket saved, but store WhatsApp number is not configured yet.', 'warning');
      }
      await fetchOpenSupportTickets();
      renderSupportChatBody();
    } catch (err) {
      toast(friendlyError(err), 'error');
      btn.disabled = false;
      btn.innerHTML = `${icon('chat', 15)} Raise Ticket &amp; Open WhatsApp`;
    }
  };
}

async function setSupportChatOpen(open) {
  const panel = document.getElementById('support-chat-panel');
  const fab = document.getElementById('support-fab');
  const ico = document.getElementById('support-fab-ico');
  if (!panel || !fab) return;
  supportChatOpen = Boolean(open);
  panel.classList.toggle('hidden', !supportChatOpen);
  fab.setAttribute('aria-expanded', String(supportChatOpen));
  if (ico) ico.textContent = supportChatOpen ? 'close' : 'chat';
  if (supportChatOpen) {
    renderSupportChatBody();
    if (state.user) {
      supportChatLoading = true;
      renderSupportChatBody();
      await fetchOpenSupportTickets();
      if (supportChatOpen) renderSupportChatBody();
    }
  }
}

function initSupportChatWidget() {
  const fab = document.getElementById('support-fab');
  const closeBtn = document.getElementById('support-chat-close');
  if (!fab || fab.dataset.bound) return;
  fab.dataset.bound = '1';
  fab.onclick = () => setSupportChatOpen(!supportChatOpen);
  if (closeBtn) closeBtn.onclick = () => setSupportChatOpen(false);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && supportChatOpen) setSupportChatOpen(false);
  });
}

// ---------- Bootstrap ----------
async function init() {
  initSupportChatWidget();
  await setPersistence(auth, browserLocalPersistence).catch(() => {});

  onAuthStateChanged(auth, async (user) => {
    state.user = user || null;
    supportChatTickets = null;
    lastRaisedWa = null;
    if (user) { try { await ensureUserDoc(user); } catch {} }
    else { state.userDoc = null; updateHeaderUser(); updateHeaderCounts(); }
    if (supportChatOpen) {
      if (state.user) await fetchOpenSupportTickets();
      renderSupportChatBody();
    }
    if (state.loaded && ['checkout', 'account', 'track'].includes(parseHash().route)) renderRoute();
  });

  onSnapshot(doc(db, COLLECTIONS.settings, 'store'), (snap) => {
    state.store = { ...DEFAULT_STORE_SETTINGS, ...(snap.exists() ? snap.data() : {}) };
    applyBranding();
  }, () => {});

  onSnapshot(doc(db, COLLECTIONS.settings, 'homepage'), (snap) => {
    state.homepage = { ...DEFAULT_HOMEPAGE, ...(snap.exists() ? snap.data() : {}) };
    renderAnnouncementBar();
    if (state.loaded && parseHash().route === 'home') renderRoute();
  }, () => {});

  onSnapshot(doc(db, COLLECTIONS.settings, 'policies'), (snap) => {
    state.policies = { ...PRESET_POLICIES, ...(snap.exists() ? snap.data() : {}) };
    if (state.loaded && parseHash().route === 'policy') renderRoute();
  }, () => {});

  onSnapshot(doc(db, COLLECTIONS.settings, 'marketing'), (snap) => {
    state.marketing = snap.exists() ? snap.data() : { flashSales: [], bundles: [], collections: {} };
    if (state.loaded && ['home', 'catalog', 'product'].includes(parseHash().route)) renderRoute();
  }, () => {});

  try {
    const [catSnap, brandSnap, prodSnap, zoneSnap, revSnap] = await Promise.all([
      getDocs(query(collection(db, COLLECTIONS.categories), where('active', '==', true))),
      getDocs(query(collection(db, COLLECTIONS.brands), where('active', '==', true))),
      getDocs(query(collection(db, COLLECTIONS.products), where('active', '==', true))),
      getDocs(query(collection(db, COLLECTIONS.shippingZones), where('active', '==', true))),
      getDocs(query(collection(db, COLLECTIONS.reviews), where('status', '==', 'approved')))
    ]);

    state.categories = catSnap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => Number(a.sortOrder ?? 99) - Number(b.sortOrder ?? 99));
    state.brands = brandSnap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => Number(a.sortOrder ?? 99) - Number(b.sortOrder ?? 99));
    state.products = prodSnap.docs.map(d => ({ id: d.id, ...d.data() }));
    state.shippingZones = zoneSnap.docs.map(d => ({ id: d.id, ...d.data() }));
    state.reviews = revSnap.docs.map(d => ({ id: d.id, ...d.data() }));
  } catch (err) {
    toast(friendlyError(err), 'error', 6000);
  }

  applyBranding();
  renderAnnouncementBar();
  updateHeaderCounts();
  state.loaded = true;
  await renderRoute();
}

init();

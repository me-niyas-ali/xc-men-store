// ============================================================================
// XC MEN Customer Storefront — Cart, Checkout, Account, Orders, Policies & Help
// Strict rules compliance:
//   - No guest orders (signed-in customer required for checkout)
//   - Coupons validated via EXACT getDoc('coupons/UPPER_CODE') only
//   - Orders created as status='Pending', paymentVerified=false, stockDeducted=false
//   - Cancel requests update ONLY ['cancellationRequest', 'updatedAt']
//   - Strict 7-day return window from delivery (unused, tags intact)
// ============================================================================

import {
  db, COLLECTIONS, PRESET_POLICIES, collection, doc, getDoc, getDocs, addDoc, updateDoc,
  query, where, serverTimestamp, friendlyError
} from './firebase.js';
import {
  esc, safeUrl, icon, toDate, fmtDate, generateOrderId, interpolate, buildWhatsAppUrl,
  badgeClassForOrder, isPendingCancelRequest, effectivePaymentStatus,
  getReturnWindowInfo, computeProductPricing, checkPincode,
  computeShippingFee, lookupPostalPin, normalizeIndianState, INDIAN_STATES
} from './utils.js';
import { renderProductCard, bindProductCardActions } from './views-shop.js';

// ---------- Coupon Validation (Exact Document Read Only) ----------
export async function validateCouponCode(rawCode, cartItems, subtotal, state) {
  const code = String(rawCode || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  if (!code) return { ok: false, message: 'Enter a coupon code.' };
  try {
    const snap = await getDoc(doc(db, COLLECTIONS.coupons, code));
    if (!snap.exists()) return { ok: false, message: `Coupon "${code}" is invalid or inactive.` };
    const c = { id: snap.id, ...snap.data() };
    if (c.active === false) return { ok: false, message: `Coupon "${code}" is currently inactive.` };
    if (c.expiryDate) {
      const today = new Date().toISOString().slice(0, 10);
      if (String(c.expiryDate) < today) return { ok: false, message: `Coupon "${code}" expired on ${c.expiryDate}.` };
    }
    const minOrder = Number(c.minOrderValue || 0);
    if (subtotal < minOrder) {
      return { ok: false, message: `Minimum order value for "${code}" is ₹${minOrder.toFixed(2)}.` };
    }
    const usageLimit = Number(c.usageLimit || 0);
    const usedCount = Number(c.usedCount || 0);
    if (usageLimit > 0 && usedCount >= usageLimit) {
      return { ok: false, message: `Coupon "${code}" has reached its usage limit.` };
    }

    const appCats = (c.applicableCategories || []).map(x => String(x || '').trim().toLowerCase()).filter(Boolean);
    const eligibleSubtotal = appCats.length
      ? cartItems.reduce((sum, it) => {
          const p = state.products.find(x => x.id === it.productId);
          const catName = String(p?.categoryName || p?.category || it.category || '').toLowerCase();
          return appCats.includes(catName) ? sum + it.unitPrice * it.quantity : sum;
        }, 0)
      : subtotal;

    if (eligibleSubtotal <= 0) {
      return { ok: false, message: `Coupon "${code}" does not apply to items in your cart.` };
    }

    let discount = 0;
    if (c.discountType === 'flat') discount = Math.min(eligibleSubtotal, Number(c.discountValue || 0));
    else {
      discount = (eligibleSubtotal * Number(c.discountValue || 0)) / 100;
      const cap = Number(c.maxDiscount || 0);
      if (cap > 0) discount = Math.min(discount, cap);
    }
    discount = Math.round(Math.min(discount, subtotal) * 100) / 100;
    if (discount <= 0) return { ok: false, message: `Coupon "${code}" yields no discount.` };
    return { ok: true, coupon: c, code, discount, message: `Applied "${code}" — saved ₹${discount.toFixed(2)}!` };
  } catch (err) {
    return { ok: false, message: friendlyError(err) };
  }
}

export function computeCartSummary(app, stateName = '', pin = '') {
  const { state } = app;
  const resolved = state.cart.map(it => {
    const p = state.products.find(x => x.id === it.productId);
    const pricing = p ? computeProductPricing(p, state.marketing) : { price: it.price || 0, originalPrice: 0, discountPct: 0 };
    const avail = p ? Math.max(0, Number(p.sizeStock?.[it.size] ?? 0)) : 0;
    return {
      ...it,
      product: p || null,
      title: p?.title || it.title || 'Product',
      styleCode: (p?.styleCode || it.styleCode || '').toUpperCase(),
      colour: p?.colour || it.colour || 'Standard',
      colourHex: p?.colourHex || it.colourHex || '#141619',
      category: p?.categoryName || p?.category || it.category || '',
      sku: p?.sizeSkus?.[it.size] || it.sku || '',
      image: safeUrl((p?.images || [])[0] || it.image || ''),
      unitPrice: pricing.price,
      mrp: pricing.originalPrice > pricing.price ? pricing.originalPrice : pricing.price,
      avail
    };
  });

  const itemCount = resolved.reduce((s, it) => s + it.quantity, 0);
  const mrpTotal = resolved.reduce((s, it) => s + it.mrp * it.quantity, 0);
  const subtotal = resolved.reduce((s, it) => s + it.unitPrice * it.quantity, 0);
  const mrpSavings = Math.max(0, mrpTotal - subtotal);

  let couponDiscount = 0;
  let couponCode = '';
  if (state.appliedCoupon) {
    const c = state.appliedCoupon;
    couponCode = c.code;
    if (subtotal >= Number(c.minOrderValue || 0)) {
      if (c.discountType === 'flat') couponDiscount = Math.min(subtotal, Number(c.discountValue || 0));
      else {
        couponDiscount = (subtotal * Number(c.discountValue || 0)) / 100;
        if (Number(c.maxDiscount || 0) > 0) couponDiscount = Math.min(couponDiscount, Number(c.maxDiscount));
      }
      couponDiscount = Math.round(Math.min(couponDiscount, subtotal) * 100) / 100;
    }
  }

  const afterDisc = Math.max(0, subtotal - couponDiscount);
  const shippingFee = resolved.length ? computeShippingFee(afterDisc, stateName, pin, state.shippingZones, state.store) : 0;
  const taxRate = Number(state.store.taxRate || 0);
  const taxAmount = state.store.taxInclusive === false ? Math.round((afterDisc * taxRate) / 100 * 100) / 100 : 0;
  const total = Math.round((afterDisc + shippingFee + taxAmount) * 100) / 100;

  return {
    items: resolved,
    itemCount,
    mrpTotal,
    mrpSavings,
    subtotal,
    couponCode,
    couponDiscount,
    shippingFee,
    taxAmount,
    total
  };
}

function buildCartWaUrl(sum, app) {
  const waPhone = app.state.store.supportWhatsApp || app.state.store.supportPhone || '';
  if (!waPhone || !sum.items.length) return '';
  const lines = sum.items.map(it => `• ${it.title} (${it.styleCode} · ${it.colour} · ${it.size}) × ${it.quantity} = ${app.fmtMoney(it.unitPrice * it.quantity)}`);
  return buildWhatsAppUrl(
    waPhone,
    `Hi ${app.storeName()}, I want to order my cart:\n${lines.join('\n')}\nSubtotal: ${app.fmtMoney(sum.subtotal)}\n${sum.couponDiscount > 0 ? `Coupon (${sum.couponCode}): -${app.fmtMoney(sum.couponDiscount)}\n` : ''}Estimated Total: ${app.fmtMoney(sum.total)}`
  );
}

// ---------- Cart Page (2-Col Editorial Style) ----------
export async function renderCartPage(root, { app }) {
  const { state, fmtMoney } = app;
  const savedPin = localStorage.getItem('xcmen_pin') || '';
  const sum = computeCartSummary(app, '', savedPin);

  if (!sum.items.length) {
    root.innerHTML = `
      <div class="card-box empty-state">
        <h3>Your cart is empty</h3>
        <p>Add shirts, t-shirts, jeans, or essentials to start shopping.</p>
        <a href="#catalog" class="btn btn-primary mt-2">Shop Now</a>
      </div>`;
    return;
  }

  const waUrl = buildCartWaUrl(sum, app);

  root.innerHTML = `
    <div class="breadcrumbs"><a href="#home">Home</a> <span>›</span> <span>My Cart (${sum.itemCount})</span></div>
    <div class="split-layout">
      <div class="card-box">
        <div class="section-head">
          <h2>My Cart (${sum.itemCount} item${sum.itemCount === 1 ? '' : 's'})</h2>
          <span class="text-xs text-muted">Free shipping above ${esc(fmtMoney(state.store.freeShippingThreshold ?? 1499))}</span>
        </div>
        ${sum.items.map(it => `
          <div class="cart-item">
            <a href="#product/${esc(it.productId)}">
              ${it.image ? `<img src="${esc(it.image)}" alt="${esc(it.title)}" />` : `<div class="cart-item-ph"></div>`}
            </a>
            <div>
              <a href="#product/${esc(it.productId)}" class="fw-600 clamp-2">${esc(it.title)}</a>
              <div class="text-xs text-muted mt-1">
                <span class="style-code-badge">${esc(it.styleCode || 'XC')}</span>
                <span style="margin-left:6px"><span class="swatch-dot" style="background:${esc(it.colourHex)}"></span>${esc(it.colour)}</span>
                <span style="margin-left:6px">Size: <strong>${esc(it.size)}</strong></span>
              </div>
              <div class="prod-price-line mt-1">
                <span class="price-val">${esc(fmtMoney(it.unitPrice * it.quantity))}</span>
                ${it.mrp > it.unitPrice ? `<span class="price-mrp">${esc(fmtMoney(it.mrp * it.quantity))}</span>` : ''}
                ${it.avail <= 0 ? `<span class="badge badge-red">Out of stock</span>` : (it.avail < it.quantity ? `<span class="badge badge-amber">Only ${it.avail} left</span>` : '')}
              </div>
              <div class="btn-row mt-2">
                <div class="qty-control">
                  <button type="button" class="qty-btn" data-cqty="${esc(it.productId)}::${esc(it.size)}::-1">−</button>
                  <span class="qty-val tabular">${it.quantity}</span>
                  <button type="button" class="qty-btn" data-cqty="${esc(it.productId)}::${esc(it.size)}::1">+</button>
                </div>
                <button type="button" class="btn btn-sm btn-outline" data-cmove="${esc(it.productId)}::${esc(it.size)}">Save for Later</button>
                <button type="button" class="btn btn-sm btn-danger-outline" data-crem="${esc(it.productId)}::${esc(it.size)}">Remove</button>
              </div>
            </div>
          </div>`).join('')}
        <div style="padding:14px 16px;display:flex;justify-content:flex-end;gap:10px;background:#fafbfc;border-top:1px solid var(--border-light)">
          <button type="button" class="btn btn-orange btn-lg" id="cart-place-btn">PLACE ORDER</button>
        </div>
      </div>

      <aside class="price-card">
        <div class="price-card-head">Price Details</div>
        <div class="price-card-body">
          <div style="display:flex;gap:6px">
            <input id="cart-coupon-inp" type="text" placeholder="Coupon code (e.g. XCMEN10)" value="${esc(sum.couponCode)}" style="flex:1;height:34px;border:1px solid var(--border);border-radius:3px;padding:0 10px;text-transform:uppercase" />
            <button type="button" class="btn btn-sm btn-primary" id="cart-coupon-apply">Apply</button>
          </div>
          ${sum.couponCode ? `<div class="text-xs text-green fw-600">Coupon <strong>${esc(sum.couponCode)}</strong> applied <button type="button" id="cart-coupon-clear" class="text-red" style="border:0;background:none;font-weight:700;padding:0 4px">Remove</button></div>` : ''}

          <div class="price-line"><span>Price (${sum.itemCount} item${sum.itemCount === 1 ? '' : 's'})</span><span class="tabular">${esc(fmtMoney(sum.mrpTotal))}</span></div>
          ${sum.mrpSavings > 0 ? `<div class="price-line text-green"><span>Deal Discount</span><span class="tabular">−${esc(fmtMoney(sum.mrpSavings))}</span></div>` : ''}
          ${sum.couponDiscount > 0 ? `<div class="price-line text-green"><span>Coupon (${esc(sum.couponCode)})</span><span class="tabular">−${esc(fmtMoney(sum.couponDiscount))}</span></div>` : ''}
          <div class="price-line"><span>Delivery Charges (Est.)</span><span class="tabular ${sum.shippingFee === 0 ? 'text-green fw-600' : ''}">${sum.shippingFee === 0 ? 'FREE' : esc(fmtMoney(sum.shippingFee))}</span></div>
          ${sum.taxAmount > 0 ? `<div class="price-line"><span>GST (${Number(state.store.taxRate || 0)}%)</span><span class="tabular">${esc(fmtMoney(sum.taxAmount))}</span></div>` : ''}
          <div class="price-total"><span>Total Amount</span><span class="tabular">${esc(fmtMoney(sum.total))}</span></div>
          ${(sum.mrpSavings + sum.couponDiscount) > 0 ? `<div class="text-xs text-green fw-700">You save ${esc(fmtMoney(sum.mrpSavings + sum.couponDiscount))} on this order!</div>` : ''}
          <button type="button" class="btn btn-orange btn-lg" style="width:100%" id="cart-place-btn-2">Proceed to Checkout</button>
          ${waUrl ? `<a href="${esc(waUrl)}" target="_blank" rel="noopener" class="btn btn-whatsapp" style="width:100%">${icon('chat', 15)} Order on WhatsApp</a>` : ''}
          <p class="text-xs text-muted" style="margin:0">Final shipping adjusts at checkout: ${esc(fmtMoney(state.store.flatShippingFee ?? 99))} Kerala · ${esc(fmtMoney(state.store.outsideKeralaShippingFee ?? 199))} outside Kerala.</p>
        </div>
      </aside>
    </div>
  `;

  root.querySelectorAll('[data-cqty]').forEach(btn => {
    btn.onclick = () => {
      const [pid, sz, d] = btn.dataset.cqty.split('::');
      app.updateCartQty(pid, sz, Number(d));
      renderCartPage(root, { app });
    };
  });
  root.querySelectorAll('[data-crem]').forEach(btn => {
    btn.onclick = () => {
      const [pid, sz] = btn.dataset.crem.split('::');
      app.removeFromCart(pid, sz);
      renderCartPage(root, { app });
    };
  });
  root.querySelectorAll('[data-cmove]').forEach(btn => {
    btn.onclick = async () => {
      const [pid, sz] = btn.dataset.cmove.split('::');
      if (!app.isWishlisted(pid)) await app.toggleWishlist(pid);
      if (state.user) { app.removeFromCart(pid, sz); renderCartPage(root, { app }); }
    };
  });

  root.querySelector('#cart-coupon-apply').onclick = async (e) => {
    const btn = e.currentTarget;
    const code = root.querySelector('#cart-coupon-inp').value;
    btn.disabled = true; btn.textContent = '…';
    const res = await validateCouponCode(code, sum.items, sum.subtotal, state);
    btn.disabled = false; btn.textContent = 'Apply';
    if (!res.ok) return app.toast(res.message, 'warning');
    state.appliedCoupon = res.coupon;
    app.toast(res.message, 'success');
    renderCartPage(root, { app });
  };
  root.querySelector('#cart-coupon-clear')?.addEventListener('click', () => {
    state.appliedCoupon = null;
    app.toast('Coupon removed.', 'info');
    renderCartPage(root, { app });
  });

  const goCheckout = () => {
    if (!state.user) {
      app.toast('Registered account required to place an order. Please sign in or register.', 'info');
      app.openAuthModal({ onSuccess: () => app.navigate('#checkout') });
      return;
    }
    app.navigate('#checkout');
  };
  root.querySelector('#cart-place-btn').onclick = goCheckout;
  root.querySelector('#cart-place-btn-2').onclick = goCheckout;
}

// ---------- Checkout Page (Strictly Registered Users Only) ----------
export async function renderCheckout(root, { app }) {
  const { state, fmtMoney } = app;

  if (!state.user) {
    root.innerHTML = `
      <div class="card-box empty-state" style="max-width:520px;margin:24px auto">
        <h3>Sign in required for Checkout</h3>
        <p>Guest checkout is disabled for order security and live tracking. Please sign in or create an account to place your order.</p>
        <div class="btn-row" style="justify-content:center;margin-top:16px">
          <button type="button" class="btn btn-primary" id="ck-signin">Login / Register</button>
          <a href="#cart" class="btn btn-outline">Back to Cart</a>
        </div>
      </div>`;
    root.querySelector('#ck-signin').onclick = () => app.openAuthModal({ onSuccess: () => renderCheckout(root, { app }) });
    return;
  }

  if (!state.cart.length) {
    root.innerHTML = `<div class="card-box empty-state"><h3>Your cart is empty</h3><a href="#catalog" class="btn btn-primary mt-2">Continue Shopping</a></div>`;
    return;
  }

  const savedAddrs = Array.isArray(state.userDoc?.addresses) ? state.userDoc.addresses : [];
  let selectedAddrIdx = savedAddrs.length ? 0 : -1;
  let payMethod = state.store.codEnabled !== false ? 'COD' : 'UPI';

  const draw = () => {
    const chosenAddr = selectedAddrIdx >= 0 ? savedAddrs[selectedAddrIdx] : null;
    const activeState = chosenAddr?.state || root.querySelector('#ck-state')?.value || 'Kerala';
    const activePin = chosenAddr?.pincode || root.querySelector('#ck-pin')?.value || '';
    const sum = computeCartSummary(app, activeState, activePin);
    const pinCheck = activePin ? checkPincode(activePin, state.shippingZones, state.store) : null;
    const waUrl = buildCartWaUrl(sum, app);

    root.innerHTML = `
      <div class="breadcrumbs"><a href="#home">Home</a> <span>›</span> <a href="#cart">Cart</a> <span>›</span> <span>Checkout</span></div>
      <div class="split-layout">
        <div>
          <!-- Step 1: Account -->
          <div class="step-card">
            <div class="step-head"><span class="step-num">1</span><h3>Account Verified ${icon('check', 13)}</h3></div>
            <div class="step-body text-sm">
              <strong>${esc(state.userDoc?.name || state.user.displayName || 'Customer')}</strong> · ${esc(state.user.email)}
              ${state.userDoc?.phone ? ` · ${esc(state.userDoc.phone)}` : ''}
            </div>
          </div>

          <!-- Step 2: Delivery Address -->
          <div class="step-card">
            <div class="step-head active"><span class="step-num">2</span><h3>Delivery Address</h3></div>
            <div class="step-body">
              ${savedAddrs.map((a, i) => `
                <label class="addr-option ${selectedAddrIdx === i ? 'selected' : ''}">
                  <input type="radio" name="ck-addr" value="${i}" ${selectedAddrIdx === i ? 'checked' : ''} />
                  <div>
                    <strong>${esc(a.name)}</strong> <span class="text-muted text-xs">(${esc(a.phone)})</span>
                    <div class="text-sm text-secondary">${esc(a.line1)}${a.line2 ? `, ${esc(a.line2)}` : ''}, ${esc(a.city)}, ${esc(a.state)} — <span class="mono">${esc(a.pincode)}</span></div>
                  </div>
                </label>`).join('')}

              <label class="addr-option ${selectedAddrIdx === -1 ? 'selected' : ''}">
                <input type="radio" name="ck-addr" value="-1" ${selectedAddrIdx === -1 ? 'checked' : ''} />
                <strong>+ Add a new delivery address</strong>
              </label>

              ${selectedAddrIdx === -1 ? `
                <div class="form-grid mt-2">
                  <div class="field"><label>Full Name *</label><input id="ck-name" value="${esc(state.userDoc?.name || state.user.displayName || '')}" /></div>
                  <div class="field"><label>Mobile Number *</label><input id="ck-phone" type="tel" maxlength="15" value="${esc(state.userDoc?.phone || '')}" placeholder="10-digit mobile" /></div>
                  <div class="field col-span-2"><label>House / Flat / Street Address *</label><input id="ck-line1" placeholder="Building name, road, area" /></div>
                  <div class="field col-span-2"><label>Landmark (Optional)</label><input id="ck-line2" placeholder="Near landmark" /></div>
                  <div class="field"><label>City / Town *</label><input id="ck-city" /></div>
                  <div class="field"><label>State *</label><select id="ck-state">${INDIAN_STATES.map(s => `<option ${s === 'Kerala' ? 'selected' : ''}>${s}</option>`).join('')}</select></div>
                  <div class="field"><label>6-Digit PIN Code *</label><input id="ck-pin" inputmode="numeric" maxlength="6" placeholder="682001" /><small id="ck-pin-hint" class="text-xs text-muted"></small></div>
                  <div class="field hidden" id="ck-place-wrap"><label>Area / Post Office</label><select id="ck-place"></select></div>
                  <div class="field" style="justify-content:flex-end"><label class="check-label"><input type="checkbox" id="ck-save-addr" checked /> Save to my account</label></div>
                </div>` : ''}

              <div id="ck-pin-banner">${pinCheck && !pinCheck.serviceable ? `<div class="alert alert-red mt-2">${esc(pinCheck.message)}</div>` : (pinCheck && pinCheck.valid ? `<div class="alert alert-green mt-2">${esc(pinCheck.message)}</div>` : '')}</div>
            </div>
          </div>

          <!-- Step 3: Order Summary -->
          <div class="step-card">
            <div class="step-head"><span class="step-num">3</span><h3>Order Summary (${sum.itemCount} item${sum.itemCount === 1 ? '' : 's'})</h3></div>
            <div class="step-body">
              ${sum.items.map(it => `
                <div style="display:flex;justify-content:space-between;gap:10px;padding:7px 0;border-bottom:1px solid var(--border-light);font-size:13px">
                  <div>
                    <strong>${esc(it.title)}</strong>
                    <div class="text-xs text-muted">${esc(it.styleCode)} · ${esc(it.colour)} · Size ${esc(it.size)} × ${it.quantity}</div>
                  </div>
                  <strong class="tabular">${esc(fmtMoney(it.unitPrice * it.quantity))}</strong>
                </div>`).join('')}
            </div>
          </div>

          <!-- Step 4: Payment Options -->
          <div class="step-card">
            <div class="step-head active"><span class="step-num">4</span><h3>Payment Method</h3></div>
            <div class="step-body">
              ${state.store.codEnabled !== false ? `
                <label class="addr-option ${payMethod === 'COD' ? 'selected' : ''}">
                  <input type="radio" name="ck-pay" value="COD" ${payMethod === 'COD' ? 'checked' : ''} />
                  <div>
                    <strong>Cash on Delivery (COD)</strong>
                    <div class="text-xs text-muted">Pay cash at your doorstep when the order arrives.</div>
                  </div>
                </label>` : ''}

              ${state.store.upiEnabled !== false ? `
                <label class="addr-option ${payMethod === 'UPI' ? 'selected' : ''}">
                  <input type="radio" name="ck-pay" value="UPI" ${payMethod === 'UPI' ? 'checked' : ''} />
                  <div style="width:100%">
                    <strong>Manual UPI Payment</strong>
                    <div class="text-xs text-muted">Pay via GPay / PhonePe / Paytm and enter your 12-digit UTR for manual verification.</div>
                  </div>
                </label>` : ''}

              ${payMethod === 'UPI' && state.store.upiEnabled !== false ? `
                <div class="upi-box">
                  <div class="text-sm fw-700 mb-1">Pay ${esc(fmtMoney(sum.total))} to:</div>
                  <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                    <code class="mono fw-700" style="font-size:14px;background:#fff;padding:4px 10px;border:1px solid #c5dbfc;border-radius:3px">${esc(state.store.upiId || 'Configure UPI ID in Admin Settings')}</code>
                    ${state.store.upiId ? `<button type="button" class="btn btn-sm btn-outline" id="ck-copy-upi">Copy UPI ID</button>` : ''}
                    ${state.store.upiId ? `<a class="btn btn-sm btn-primary" href="upi://pay?pa=${encodeURIComponent(state.store.upiId)}&pn=${encodeURIComponent(state.store.upiAccountName || app.storeName())}&am=${encodeURIComponent(sum.total.toFixed(2))}&cu=INR">Open UPI App</a>` : ''}
                  </div>
                  <div class="text-xs text-muted mt-1">Account Name: <strong>${esc(state.store.upiAccountName || app.storeName())}</strong></div>
                  <div class="field mt-2">
                    <label>UTR / Transaction Reference Number *</label>
                    <input id="ck-utr" class="mono" placeholder="Enter 12-digit UTR after completing payment" />
                  </div>
                  <p class="text-xs text-muted mt-1" style="margin-bottom:0">Note: UPI orders stay <strong>Awaiting Verification</strong> until our team confirms funds received.</p>
                </div>` : ''}

              <div class="btn-row mt-3">
                <button type="button" class="btn btn-orange btn-lg" id="ck-submit-btn">PLACE ORDER · ${esc(fmtMoney(sum.total))}</button>
              </div>
              <p class="text-xs text-muted mt-2" style="margin-bottom:0">Stock is verified &amp; reserved when our team confirms your order. Strict ${Number(state.store.returnWindowDays ?? 7)}-day return policy (unused, tags intact).</p>
            </div>
          </div>
        </div>

        <aside class="price-card">
          <div class="price-card-head">Order Price Details</div>
          <div class="price-card-body">
            <div style="display:flex;gap:6px">
              <input id="ck-coupon-inp" placeholder="Coupon code" value="${esc(sum.couponCode)}" style="flex:1;height:34px;border:1px solid var(--border);border-radius:3px;padding:0 10px;text-transform:uppercase" />
              <button type="button" class="btn btn-sm btn-primary" id="ck-coupon-btn">Apply</button>
            </div>
            <div class="price-line"><span>Subtotal (${sum.itemCount})</span><span class="tabular">${esc(fmtMoney(sum.subtotal))}</span></div>
            ${sum.couponDiscount > 0 ? `<div class="price-line text-green"><span>Coupon (${esc(sum.couponCode)})</span><span class="tabular">−${esc(fmtMoney(sum.couponDiscount))}</span></div>` : ''}
            <div class="price-line"><span id="ck-ship-label">Shipping (${esc(activeState || 'India')})</span><span id="ck-ship-val" class="tabular ${sum.shippingFee === 0 ? 'text-green fw-600' : ''}">${sum.shippingFee === 0 ? 'FREE' : esc(fmtMoney(sum.shippingFee))}</span></div>
            ${sum.taxAmount > 0 ? `<div class="price-line"><span>GST (${Number(state.store.taxRate || 0)}%)</span><span id="ck-gst-val" class="tabular">${esc(fmtMoney(sum.taxAmount))}</span></div>` : ''}
            <div class="price-total"><span>Total Payable</span><span id="ck-total-val" class="tabular">${esc(fmtMoney(sum.total))}</span></div>
            ${waUrl ? `<a href="${esc(waUrl)}" target="_blank" rel="noopener" class="btn btn-whatsapp" style="width:100%">${icon('chat', 14)} Need Help? Order on WhatsApp</a>` : ''}
          </div>
        </aside>
      </div>
    `;

    const refreshSummaryInPlace = (stVal, pinVal, meta = null) => {
      const nextSum = computeCartSummary(app, stVal, pinVal);
      const lbl = root.querySelector('#ck-ship-label');
      const sVal = root.querySelector('#ck-ship-val');
      const gVal = root.querySelector('#ck-gst-val');
      const tVal = root.querySelector('#ck-total-val');
      if (lbl) lbl.textContent = `Shipping (${stVal || 'India'})`;
      if (sVal) {
        sVal.textContent = nextSum.shippingFee === 0 ? 'FREE' : fmtMoney(nextSum.shippingFee);
        sVal.className = `tabular ${nextSum.shippingFee === 0 ? 'text-green fw-600' : ''}`;
      }
      if (gVal && nextSum.taxAmount > 0) gVal.textContent = fmtMoney(nextSum.taxAmount);
      if (tVal) tVal.textContent = fmtMoney(nextSum.total);
      const banner = root.querySelector('#ck-pin-banner');
      if (banner && pinVal && /^\d{6}$/.test(pinVal)) {
        const res = checkPincode(pinVal, state.shippingZones, state.store, meta);
        banner.innerHTML = !res.valid || !res.serviceable
          ? `<div class="alert alert-red mt-2">${esc(res.message)}</div>`
          : `<div class="alert alert-green mt-2">${esc(res.message)}${meta && !meta.apiOk ? ' (offline check)' : ''}</div>`;
      } else if (banner && !pinVal) {
        banner.innerHTML = '';
      }
    };

    root.querySelectorAll('[name="ck-addr"]').forEach(el => el.onchange = () => { selectedAddrIdx = Number(el.value); draw(); });
    root.querySelectorAll('[name="ck-pay"]').forEach(el => el.onchange = () => { payMethod = el.value; draw(); });
    root.querySelector('#ck-state')?.addEventListener('change', (e) => {
      refreshSummaryInPlace(e.target.value, root.querySelector('#ck-pin')?.value.trim() || '');
    });

    let ckPinSeq = 0;
    root.querySelector('#ck-pin')?.addEventListener('input', async (e) => {
      const pin = e.target.value.replace(/\D/g, '').slice(0, 6);
      if (e.target.value !== pin) e.target.value = pin;
      const hint = root.querySelector('#ck-pin-hint');
      const placeWrap = root.querySelector('#ck-place-wrap');
      const placeSel = root.querySelector('#ck-place');
      if (pin.length < 6) {
        if (hint) { hint.className = 'text-xs text-muted'; hint.textContent = ''; }
        if (placeWrap) placeWrap.classList.add('hidden');
        if (placeSel) placeSel.innerHTML = '';
        return;
      }
      const seq = ++ckPinSeq;
      if (hint) { hint.className = 'text-xs text-muted'; hint.textContent = 'Checking PIN directory…'; }
      const meta = await lookupPostalPin(pin);
      if (seq !== ckPinSeq) return;
      if (meta.valid) {
        const cityEl = root.querySelector('#ck-city');
        const stateEl = root.querySelector('#ck-state');
        if (cityEl && meta.city) cityEl.value = meta.city;
        const normSt = normalizeIndianState(meta.state);
        if (stateEl && normSt && [...stateEl.options].some(o => o.value === normSt)) {
          stateEl.value = normSt;
        }
        const places = Array.isArray(meta.places) ? meta.places : [];
        if (placeWrap && placeSel) {
          if (places.length > 1) {
            placeSel.innerHTML = places.map(p => `<option value="${esc(p)}">${esc(p)}</option>`).join('');
            placeWrap.classList.remove('hidden');
          } else {
            placeSel.innerHTML = places.length ? `<option value="${esc(places[0])}">${esc(places[0])}</option>` : '';
            placeWrap.classList.add('hidden');
          }
        }
        if (hint) {
          hint.className = 'text-xs text-green';
          hint.textContent = places.length === 1
            ? `${places[0]} · ${meta.district || meta.city}, ${meta.state}`
            : `${meta.district || meta.city}, ${meta.state}${places.length > 1 ? ` · ${places.length} areas` : ''}`;
        }
      } else if (!meta.apiOk) {
        if (placeWrap) placeWrap.classList.add('hidden');
        if (hint) { hint.className = 'text-xs text-muted'; hint.textContent = 'Offline PIN check'; }
      } else {
        if (placeWrap) placeWrap.classList.add('hidden');
        if (hint) { hint.className = 'text-xs text-red'; hint.textContent = meta.error || 'PIN not found'; }
      }
      refreshSummaryInPlace(root.querySelector('#ck-state')?.value || 'Kerala', pin, meta);
    });

    root.querySelector('#ck-copy-upi')?.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(state.store.upiId); app.toast('UPI ID copied!', 'success'); }
      catch { app.toast('Copy failed — select UPI ID manually.', 'warning'); }
    });

    root.querySelector('#ck-coupon-btn').onclick = async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true; btn.textContent = '…';
      const res = await validateCouponCode(root.querySelector('#ck-coupon-inp').value, sum.items, sum.subtotal, state);
      btn.disabled = false; btn.textContent = 'Apply';
      if (!res.ok) return app.toast(res.message, 'warning');
      state.appliedCoupon = res.coupon;
      app.toast(res.message, 'success');
      draw();
    };

    root.querySelector('#ck-submit-btn').onclick = async (e) => {
      const btn = e.currentTarget;
      let addr = chosenAddr;
      if (!addr) {
        const pickedArea = root.querySelector('#ck-place')?.value.trim() || '';
        addr = {
          name: root.querySelector('#ck-name')?.value.trim() || '',
          phone: root.querySelector('#ck-phone')?.value.trim() || '',
          line1: root.querySelector('#ck-line1')?.value.trim() || '',
          line2: root.querySelector('#ck-line2')?.value.trim() || '',
          ...(pickedArea ? { area: pickedArea } : {}),
          city: root.querySelector('#ck-city')?.value.trim() || '',
          state: root.querySelector('#ck-state')?.value || 'Kerala',
          pincode: root.querySelector('#ck-pin')?.value.trim() || ''
        };
        if (!addr.name || !addr.phone || !addr.line1 || !addr.city || !/^\d{6}$/.test(addr.pincode)) {
          return app.toast('Please fill Name, Phone, Address, City, and a valid 6-digit PIN code.', 'warning');
        }
      }

      const prevBtnLabel = btn.textContent;
      const restoreBtn = () => { btn.disabled = false; btn.textContent = prevBtnLabel; };
      btn.disabled = true; btn.textContent = 'Validating PIN…';
      const pinMeta = await lookupPostalPin(addr.pincode);
      const pinRes = checkPincode(addr.pincode, state.shippingZones, state.store, pinMeta);
      if (!pinRes.valid || !pinRes.serviceable) {
        restoreBtn();
        return app.toast(pinRes.message || 'PIN code is not serviceable.', 'error');
      }

      const utr = payMethod === 'UPI' ? (root.querySelector('#ck-utr')?.value.trim() || '') : '';
      if (payMethod === 'UPI' && utr.length < 6) {
        restoreBtn();
        return app.toast('Please enter a valid UPI UTR / transaction reference number.', 'warning');
      }

      // Check cart availability against live cache
      const oosItem = sum.items.find(it => it.avail < it.quantity);
      if (oosItem) {
        restoreBtn();
        return app.toast(`"${oosItem.title}" (${oosItem.size}) only has ${oosItem.avail} unit(s) in stock.`, 'error');
      }

      const finalSum = computeCartSummary(app, addr.state, addr.pincode);
      const orderNumber = generateOrderId();
      const nowIso = new Date().toISOString();

      btn.disabled = true; btn.textContent = 'Placing Order…';
      try {
        // Save new address if opted in
        if (selectedAddrIdx === -1 && root.querySelector('#ck-save-addr')?.checked) {
          const nextAddrs = [...savedAddrs, addr];
          await updateDoc(doc(db, COLLECTIONS.users, state.user.uid), {
            addresses: nextAddrs,
            phone: state.userDoc?.phone || addr.phone,
            updatedAt: serverTimestamp()
          });
          if (state.userDoc) state.userDoc.addresses = nextAddrs;
        }

        const orderItems = finalSum.items.map(it => ({
          productId: it.productId,
          styleCode: it.styleCode,
          title: it.title,
          productTitle: it.title,
          colour: it.colour,
          category: it.category,
          size: it.size,
          sku: it.sku,
          image: it.image,
          quantity: it.quantity,
          cancelledQty: 0,
          unitPrice: it.unitPrice,
          price: it.unitPrice
        }));

        const orderDoc = {
          orderNumber,
          userId: state.user.uid,
          customerName: addr.name,
          customerPhone: addr.phone,
          customerEmail: state.user.email || '',
          shippingAddress: addr,
          items: orderItems,
          subtotal: finalSum.subtotal,
          discount: finalSum.couponDiscount,
          couponCode: finalSum.couponCode,
          shippingFee: finalSum.shippingFee,
          taxAmount: finalSum.taxAmount,
          total: finalSum.total,
          originalTotal: finalSum.total,
          refundedAmount: 0,
          paymentMethod: payMethod,
          paymentStatus: payMethod === 'UPI' ? 'Awaiting Verification' : 'Pending',
          paymentVerified: false,
          utr,
          status: 'Pending',
          stockDeducted: false,
          stockRestored: false,
          statusHistory: [{
            status: 'Pending',
            at: nowIso,
            by: state.user.email || state.user.uid,
            note: `Order placed via storefront (${payMethod})`
          }],
          createdAt: serverTimestamp(),
          createdAtMs: Date.now(),
          updatedAt: serverTimestamp()
        };

        const ref = await addDoc(collection(db, COLLECTIONS.orders), orderDoc);
        state.cart = [];
        state.appliedCoupon = null;
        app.persistCart();
        app.updateHeaderCounts();
        app.toast(`Order #${orderNumber} placed successfully!`, 'success');
        renderOrderConfirmed(root, { ...orderDoc, id: ref.id }, app);
      } catch (err) {
        app.toast(friendlyError(err), 'error');
        btn.disabled = false; btn.textContent = `PLACE ORDER · ${fmtMoney(finalSum.total)}`;
      }
    };
  };

  draw();
}

function renderOrderConfirmed(root, order, app) {
  const { fmtMoney, state } = app;
  const waPhone = state.store.supportWhatsApp || state.store.supportPhone || '';
  const waUrl = buildWhatsAppUrl(waPhone, `Hi ${app.storeName()}, I just placed order #${order.orderNumber} for ${fmtMoney(order.total)} (${order.paymentMethod}${order.utr ? `, UTR: ${order.utr}` : ''}).`);

  root.innerHTML = `
    <div class="card-box" style="max-width:720px;margin:18px auto;padding:28px">
      <div style="text-align:center;margin-bottom:20px">
        <span class="badge badge-green" style="font-size:13px;padding:6px 14px">${icon('check', 14)} ORDER PLACED</span>
        <h1 style="margin:10px 0 4px;font-size:24px">Thank you, ${esc(order.customerName)}!</h1>
        <p class="text-muted" style="margin:0;display:inline-flex;align-items:center;justify-content:center;gap:6px;flex-wrap:wrap">
          <span>Order ID:</span>
          <span class="order-id-copy-wrap">
            <strong class="mono" style="color:var(--ink)">${esc(order.orderNumber)}</strong>
            <button type="button" class="order-copy-btn no-print" id="oc-copy-id" aria-label="Copy Order ID" title="Copy Order ID">
              <span class="material-symbols-outlined" style="font-size:15px" aria-hidden="true">content_copy</span>
            </button>
          </span>
          <span>· ${esc(fmtDate(order.createdAtMs, true))}</span>
        </p>
      </div>
      <div class="alert ${order.paymentMethod === 'UPI' ? 'alert-amber' : 'alert-info'}">
        ${order.paymentMethod === 'UPI'
          ? `Your UPI payment (UTR: <strong class="mono">${esc(order.utr)}</strong>) is <strong>Awaiting Verification</strong>. Our team will verify and confirm shortly.`
          : `Order received with <strong>Cash on Delivery</strong>. Pay <strong>${esc(fmtMoney(order.total))}</strong> upon delivery.`}
      </div>
      <table class="data-table">
        <thead><tr><th>Item</th><th>Size</th><th>Qty</th><th style="text-align:right">Total</th></tr></thead>
        <tbody>
          ${(order.items || []).map(it => `<tr><td><strong>${esc(it.title)}</strong><div class="text-xs text-muted">${esc(it.styleCode)} · ${esc(it.colour)}</div></td><td>${esc(it.size)}</td><td>${it.quantity}</td><td class="num" style="text-align:right">${esc(fmtMoney(it.unitPrice * it.quantity))}</td></tr>`).join('')}
        </tbody>
      </table>
      <div style="margin-top:14px;display:grid;gap:6px;max-width:320px;margin-left:auto;font-size:13.5px">
        <div class="price-line"><span>Subtotal</span><span class="tabular">${esc(fmtMoney(order.subtotal))}</span></div>
        ${order.discount > 0 ? `<div class="price-line text-green"><span>Discount</span><span class="tabular">−${esc(fmtMoney(order.discount))}</span></div>` : ''}
        <div class="price-line"><span>Shipping</span><span class="tabular">${order.shippingFee === 0 ? 'FREE' : esc(fmtMoney(order.shippingFee))}</span></div>
        <div class="price-total"><span>Total</span><span class="tabular">${esc(fmtMoney(order.total))}</span></div>
      </div>
      <div class="btn-row no-print mt-3" style="justify-content:center">
        <button type="button" class="btn btn-outline" id="oc-print">${icon('print', 14)} Print Receipt</button>
        ${waUrl ? `<a href="${esc(waUrl)}" target="_blank" rel="noopener" class="btn btn-whatsapp">${icon('chat', 14)} Share on WhatsApp</a>` : ''}
        <a href="#account?tab=orders" class="btn btn-primary">Track My Orders</a>
      </div>
    </div>`;
  root.querySelector('#oc-print').onclick = () => window.print();
  const copyBtn = root.querySelector('#oc-copy-id');
  if (copyBtn) {
    copyBtn.onclick = async () => {
      const value = String(order.orderNumber || '');
      let ok = false;
      try {
        await navigator.clipboard.writeText(value);
        ok = true;
      } catch {
        try {
          const ta = document.createElement('textarea');
          ta.value = value;
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          ok = document.execCommand('copy');
          ta.remove();
        } catch {}
      }
      if (ok) {
        copyBtn.classList.add('copied');
        copyBtn.innerHTML = `<span class="material-symbols-outlined" style="font-size:15px" aria-hidden="true">check</span>`;
        app.toast(`Copied Order ID: ${value}`, 'success');
        setTimeout(() => {
          if (document.body.contains(copyBtn)) {
            copyBtn.classList.remove('copied');
            copyBtn.innerHTML = `<span class="material-symbols-outlined" style="font-size:15px" aria-hidden="true">content_copy</span>`;
          }
        }, 1800);
      } else {
        app.toast('Could not copy Order ID.', 'warning');
      }
    };
  }
}

// ---------- Account Page (Orders, Wishlist, Addresses, Profile, Support) ----------
export async function renderAccount(root, { app, queryParams = {} }) {
  const { state, fmtMoney } = app;
  const tab = queryParams.tab || 'orders';

  if (!state.user) {
    root.innerHTML = `
      <div class="card-box empty-state" style="max-width:480px;margin:24px auto">
        <h3>Login to your ${esc(app.storeName())} account</h3>
        <p>Track orders, manage your wishlist, save delivery addresses, and request returns.</p>
        <button type="button" class="btn btn-primary mt-2" id="acc-login-btn">Login / Create Account</button>
      </div>`;
    root.querySelector('#acc-login-btn').onclick = () => app.openAuthModal({ onSuccess: () => renderAccount(root, { app, queryParams }) });
    return;
  }

  const tabs = [
    ['orders', 'My Orders'],
    ['wishlist', `My Wishlist (${(state.userDoc?.wishlist || []).length})`],
    ['addresses', 'Saved Addresses'],
    ['profile', 'Profile Settings'],
    ['support', 'Support Tickets']
  ];

  root.innerHTML = `
    <div class="account-layout">
      <aside class="account-nav-card">
        <div class="account-hello">
          <div class="avatar-circle">${esc((state.userDoc?.name || state.user.displayName || state.user.email || 'U')[0].toUpperCase())}</div>
          <div style="min-width:0">
            <div class="text-xs text-muted">Hello,</div>
            <strong class="truncate" style="display:block">${esc(state.userDoc?.name || state.user.displayName || 'Customer')}</strong>
          </div>
        </div>
        ${tabs.map(([k, lbl]) => `<a href="#account?tab=${k}" class="acc-tab-btn ${tab === k ? 'active' : ''}">${lbl}</a>`).join('')}
        <button type="button" class="acc-tab-btn text-red" id="acc-logout">Logout</button>
      </aside>
      <section class="card-box" id="acc-panel" style="padding:18px"><div class="page-loader"><div class="spinner"></div></div></section>
    </div>`;

  root.querySelector('#acc-logout').onclick = () => app.signOutUser();
  const panel = root.querySelector('#acc-panel');

  if (tab === 'wishlist') {
    const wishIds = state.userDoc?.wishlist || [];
    const prods = state.products.filter(p => wishIds.includes(p.id));
    panel.innerHTML = `<h2 style="margin:0 0 14px;font-size:18px">My Wishlist (${prods.length})</h2>
      ${prods.length ? `<div class="prod-grid tight" style="padding:0">${prods.map(p => renderProductCard(p, app)).join('')}</div>`
        : `<div class="empty-state"><h3>Your wishlist is empty</h3><p>Tap the heart icon on any item to save it here.</p><a href="#catalog" class="btn btn-primary btn-sm mt-2">Explore Styles</a></div>`}`;
    bindProductCardActions(panel, app);
    return;
  }

  if (tab === 'profile') {
    panel.innerHTML = `
      <h2 style="margin:0 0 14px;font-size:18px">Profile Settings</h2>
      <div class="form-grid" style="max-width:520px">
        <div class="field col-span-2"><label>Full Name</label><input id="pf-name" value="${esc(state.userDoc?.name || state.user.displayName || '')}" /></div>
        <div class="field col-span-2"><label>Email Address (Read-only)</label><input value="${esc(state.user.email)}" disabled /></div>
        <div class="field col-span-2"><label>Mobile Number</label><input id="pf-phone" value="${esc(state.userDoc?.phone || '')}" placeholder="10-digit mobile" /></div>
      </div>
      <button type="button" class="btn btn-primary mt-3" id="pf-save">Save Profile</button>`;
    panel.querySelector('#pf-save').onclick = async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true; btn.textContent = 'Saving…';
      try {
        const name = panel.querySelector('#pf-name').value.trim();
        const phone = panel.querySelector('#pf-phone').value.trim();
        await updateDoc(doc(db, COLLECTIONS.users, state.user.uid), { name, phone, updatedAt: serverTimestamp() });
        if (state.userDoc) { state.userDoc.name = name; state.userDoc.phone = phone; }
        app.updateHeaderUser();
        app.toast('Profile updated!', 'success');
      } catch (err) { app.toast(friendlyError(err), 'error'); }
      btn.disabled = false; btn.textContent = 'Save Profile';
    };
    return;
  }

  if (tab === 'addresses') {
    const list = Array.isArray(state.userDoc?.addresses) ? [...state.userDoc.addresses] : [];
    const openAddressModal = (existingIdx = null) => {
      const isEdit = existingIdx !== null && list[existingIdx];
      const existing = isEdit ? list[existingIdx] : {};
      const selState = normalizeIndianState(existing.state || 'Kerala');
      app.openModal({
        title: isEdit ? 'Edit Delivery Address' : 'Add Delivery Address',
        body: `
          <div class="form-grid">
            <div class="field"><label>Name *</label><input id="na-name" value="${esc(isEdit ? (existing.name || '') : (state.userDoc?.name || ''))}" /></div>
            <div class="field"><label>Phone *</label><input id="na-phone" value="${esc(isEdit ? (existing.phone || '') : (state.userDoc?.phone || ''))}" /></div>
            <div class="field col-span-2"><label>Address Line 1 *</label><input id="na-line1" value="${esc(existing.line1 || '')}" /></div>
            <div class="field col-span-2"><label>Landmark</label><input id="na-line2" value="${esc(existing.line2 || '')}" /></div>
            <div class="field"><label>City *</label><input id="na-city" value="${esc(existing.city || '')}" /></div>
            <div class="field"><label>State *</label><select id="na-state">${INDIAN_STATES.map(s => `<option ${s === selState ? 'selected' : ''}>${s}</option>`).join('')}</select></div>
            <div class="field"><label>PIN Code *</label><input id="na-pin" inputmode="numeric" maxlength="6" placeholder="682016" value="${esc(existing.pincode || '')}" /><small id="na-pin-hint" class="text-xs text-muted"></small></div>
            <div class="field hidden" id="na-place-wrap"><label>Area / Post Office</label><select id="na-place"></select></div>
          </div>`,
        footer: `<button type="button" class="btn btn-outline" id="na-c">Cancel</button><button type="button" class="btn btn-primary" id="na-s">${isEdit ? 'Save Changes' : 'Save Address'}</button>`,
        onMount: (mb, mf) => {
          let naPinSeq = 0;
          const resolvePin = async (rawPin, { updateCityState = true, preferredArea = '' } = {}) => {
            const pin = String(rawPin || '').replace(/\D/g, '').slice(0, 6);
            const hint = mb.querySelector('#na-pin-hint');
            const placeWrap = mb.querySelector('#na-place-wrap');
            const placeSel = mb.querySelector('#na-place');
            if (pin.length < 6) {
              if (hint) { hint.className = 'text-xs text-muted'; hint.textContent = ''; }
              if (placeWrap) placeWrap.classList.add('hidden');
              if (placeSel) placeSel.innerHTML = '';
              return;
            }
            const seq = ++naPinSeq;
            if (hint) { hint.className = 'text-xs text-muted'; hint.textContent = 'Checking PIN directory…'; }
            const meta = await lookupPostalPin(pin);
            if (seq !== naPinSeq) return;
            if (meta.valid) {
              if (updateCityState) {
                if (meta.city) mb.querySelector('#na-city').value = meta.city;
                const normSt = normalizeIndianState(meta.state);
                const stateEl = mb.querySelector('#na-state');
                if (stateEl && normSt && [...stateEl.options].some(o => o.value === normSt)) stateEl.value = normSt;
              }
              const places = Array.isArray(meta.places) ? meta.places : [];
              if (placeWrap && placeSel) {
                if (places.length > 1) {
                  placeSel.innerHTML = places.map(p => `<option value="${esc(p)}" ${p === preferredArea ? 'selected' : ''}>${esc(p)}</option>`).join('');
                  if (preferredArea && places.includes(preferredArea)) placeSel.value = preferredArea;
                  placeWrap.classList.remove('hidden');
                } else {
                  placeSel.innerHTML = places.length ? `<option value="${esc(places[0])}">${esc(places[0])}</option>` : '';
                  placeWrap.classList.add('hidden');
                }
              }
              if (hint) {
                hint.className = 'text-xs text-green';
                hint.textContent = places.length === 1
                  ? `${places[0]} · ${meta.district || meta.city}, ${meta.state}`
                  : `${meta.district || meta.city}, ${meta.state}${places.length > 1 ? ` · ${places.length} areas` : ''}`;
              }
            } else if (!meta.apiOk) {
              if (placeWrap) placeWrap.classList.add('hidden');
              if (hint) { hint.className = 'text-xs text-muted'; hint.textContent = 'Offline check'; }
            } else {
              if (placeWrap) placeWrap.classList.add('hidden');
              if (hint) { hint.className = 'text-xs text-red'; hint.textContent = meta.error || 'PIN not found'; }
            }
          };

          mb.querySelector('#na-pin')?.addEventListener('input', (e) => {
            const pin = e.target.value.replace(/\D/g, '').slice(0, 6);
            if (e.target.value !== pin) e.target.value = pin;
            resolvePin(pin, { updateCityState: true });
          });

          if (isEdit && /^\d{6}$/.test(String(existing.pincode || ''))) {
            resolvePin(existing.pincode, { updateCityState: false, preferredArea: existing.area || '' });
          }

          mf.querySelector('#na-c').onclick = app.closeModal;
          mf.querySelector('#na-s').onclick = async () => {
            const pickedArea = mb.querySelector('#na-place')?.value.trim() || '';
            const a = {
              name: mb.querySelector('#na-name').value.trim(),
              phone: mb.querySelector('#na-phone').value.trim(),
              line1: mb.querySelector('#na-line1').value.trim(),
              line2: mb.querySelector('#na-line2').value.trim(),
              ...(pickedArea ? { area: pickedArea } : {}),
              city: mb.querySelector('#na-city').value.trim(),
              state: mb.querySelector('#na-state').value,
              pincode: mb.querySelector('#na-pin').value.trim()
            };
            if (!a.name || !a.phone || !a.line1 || !a.city || !/^\d{6}$/.test(a.pincode)) {
              return app.toast('Fill required fields with a valid 6-digit PIN.', 'warning');
            }
            const saveBtn = mf.querySelector('#na-s');
            saveBtn.disabled = true;
            saveBtn.textContent = 'Saving…';
            try {
              if (isEdit) list[existingIdx] = a;
              else list.push(a);
              await updateDoc(doc(db, COLLECTIONS.users, state.user.uid), { addresses: list, updatedAt: serverTimestamp() });
              if (state.userDoc) state.userDoc.addresses = list;
              app.closeModal();
              app.toast(isEdit ? 'Address updated.' : 'Address saved.', 'success');
              renderAccount(root, { app, queryParams });
            } catch (err) {
              app.toast(friendlyError(err), 'error');
              saveBtn.disabled = false;
              saveBtn.textContent = isEdit ? 'Save Changes' : 'Save Address';
            }
          };
        }
      });
    };

    panel.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;gap:10px;flex-wrap:wrap">
        <h2 style="margin:0;font-size:18px">Saved Addresses (${list.length})</h2>
        <button type="button" class="btn btn-sm btn-primary" id="addr-add-btn">+ Add Address</button>
      </div>
      ${list.length ? list.map((a, i) => `
        <div class="addr-option" style="justify-content:space-between;align-items:flex-start;flex-wrap:wrap;cursor:default">
          <div style="min-width:0;flex:1">
            <strong>${esc(a.name)}</strong> · <span class="text-xs text-muted">${esc(a.phone)}</span>
            <div class="text-sm text-secondary">${esc(a.line1)}${a.line2 ? `, ${esc(a.line2)}` : ''}${a.area ? `, ${esc(a.area)}` : ''}, ${esc(a.city)}, ${esc(a.state)} — <span class="mono">${esc(a.pincode)}</span></div>
          </div>
          <div class="btn-row" style="flex-shrink:0">
            <button type="button" class="btn btn-sm btn-outline" data-aedit="${i}">Edit</button>
            <button type="button" class="btn btn-sm btn-danger-outline" data-adel="${i}">Delete</button>
          </div>
        </div>`).join('') : `<p class="text-sm text-muted">No saved addresses yet.</p>`}`;
    panel.querySelectorAll('[data-aedit]').forEach(btn => btn.onclick = () => openAddressModal(Number(btn.dataset.aedit)));
    panel.querySelectorAll('[data-adel]').forEach(btn => btn.onclick = async () => {
      list.splice(Number(btn.dataset.adel), 1);
      await updateDoc(doc(db, COLLECTIONS.users, state.user.uid), { addresses: list, updatedAt: serverTimestamp() });
      if (state.userDoc) state.userDoc.addresses = list;
      app.toast('Address removed.', 'success');
      renderAccount(root, { app, queryParams });
    });
    panel.querySelector('#addr-add-btn').onclick = () => openAddressModal(null);
    return;
  }

  if (tab === 'support') {
    const snap = await getDocs(query(collection(db, COLLECTIONS.supportTickets), where('userId', '==', state.user.uid)));
    const tickets = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
    panel.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px">
        <h2 style="margin:0;font-size:18px">Support Tickets (${tickets.length})</h2>
        <button type="button" class="btn btn-sm btn-primary" id="tk-new">+ Raise Enquiry</button>
      </div>
      ${tickets.length ? tickets.map(t => `
        <div class="order-card">
          <div class="order-card-head">
            <div><span class="mono fw-600">#${esc(t.id.slice(0, 8))}</span> · <strong>${esc(t.category || 'General')}</strong>${t.orderRef ? ` · Order #${esc(t.orderRef)}` : ''}</div>
            <span class="badge ${badgeClassForOrder(t.status)}">${esc(t.status || 'Open')}</span>
          </div>
          <div class="order-card-body text-sm">
            <p style="margin:0">${esc(t.message)}</p>
            <div class="text-xs text-muted mt-1">${esc(fmtDate(t.createdAt || t.createdAtMs, true))}</div>
          </div>
        </div>`).join('') : `<p class="text-sm text-muted">No support enquiries raised yet.</p>`}`;
    panel.querySelector('#tk-new').onclick = () => openTicketModal(app, () => renderAccount(root, { app, queryParams }));
    return;
  }

  // Default: MY ORDERS (Paginated — max 5 orders per page, newest first)
  const [ordSnap, retSnap] = await Promise.all([
    getDocs(query(collection(db, COLLECTIONS.orders), where('userId', '==', state.user.uid))),
    getDocs(query(collection(db, COLLECTIONS.returns), where('userId', '==', state.user.uid)))
  ]);
  const orders = ordSnap.docs
    .map(d => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (toDate(b.createdAt || b.createdAtMs)?.getTime() || 0) - (toDate(a.createdAt || a.createdAtMs)?.getTime() || 0));
  const returns = retSnap.docs.map(d => ({ id: d.id, ...d.data() }));
  const retDays = Number(state.store.returnWindowDays ?? 7);
  const MY_ORDERS_PER_PAGE = 5;
  const requestedPage = Number(queryParams.page || 1);
  const totalPages = Math.max(1, Math.ceil(orders.length / MY_ORDERS_PER_PAGE));
  const currentPage = Math.min(Math.max(1, Number.isFinite(requestedPage) ? requestedPage : 1), totalPages);
  const startIdx = (currentPage - 1) * MY_ORDERS_PER_PAGE;
  const pageOrders = orders.slice(startIdx, startIdx + MY_ORDERS_PER_PAGE);

  panel.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:baseline;flex-wrap:wrap;gap:8px;margin-bottom:14px">
      <h2 style="margin:0;font-size:18px">My Orders (${orders.length})</h2>
      ${orders.length ? `<span class="text-xs text-muted">Showing ${startIdx + 1}–${Math.min(startIdx + MY_ORDERS_PER_PAGE, orders.length)} of ${orders.length}</span>` : ''}
    </div>
    ${pageOrders.length ? pageOrders.map(o => {
      const stages = ['Pending', 'Confirmed', 'Shipped', 'Delivered'];
      const curIdx = stages.indexOf(o.status);
      const retWin = getReturnWindowInfo(o, retDays);
      const ordRet = returns.find(r => r.orderId === o.id);
      const ship = o.shipment || {};
      const effPay = effectivePaymentStatus(o);
      const cancelPending = isPendingCancelRequest(o);
      const cancelDeclined = String(o.status || '').toLowerCase() !== 'cancelled' && String(o.cancellationRequest?.status || '').toLowerCase() === 'declined';
      const canCancel = o.status === 'Pending' && !cancelPending && !cancelDeclined;
      return `
        <div class="order-card">
          <div class="order-card-head">
            <div>
              <strong class="mono">${esc(o.orderNumber || o.id.slice(0, 10))}</strong>
              <span class="text-xs text-muted" style="margin-left:8px">${esc(fmtDate(o.createdAt || o.createdAtMs, true))}</span>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
              ${cancelPending ? `<span class="badge badge-amber">Cancellation Requested</span>` : ''}
              ${cancelDeclined ? `<span class="badge badge-grey">Cancellation Declined</span>` : ''}
              <span class="badge ${badgeClassForOrder(effPay)}">${esc(o.paymentMethod || 'COD')} · ${esc(effPay)}</span>
              <span class="badge ${badgeClassForOrder(o.status)}">${esc(o.status || 'Pending')}</span>
            </div>
          </div>
          <div class="order-card-body">
            ${cancelPending ? `
              <div class="alert alert-amber text-xs">
                <strong>Cancellation Requested</strong> — Our team is reviewing your request${o.cancellationRequest?.reason ? ` (${esc(o.cancellationRequest.reason)})` : ''}.
              </div>` : ''}
            ${curIdx >= 0 ? `
              <div class="order-stepper">
                ${stages.map((st, idx) => `<div class="ord-step ${idx < curIdx ? 'done' : (idx === curIdx ? 'current' : '')}"><div class="ord-step-dot">${idx <= curIdx ? '✓' : idx + 1}</div>${st}</div>`).join('')}
              </div>` : ''}

            ${(ship.courier || ship.trackingNumber || ship.riderNote) ? `
              <div class="alert alert-info text-xs">
                <strong>Shipment:</strong> ${esc(ship.courier || 'Courier')}${ship.trackingNumber ? ` · AWB: <strong class="mono">${esc(ship.trackingNumber)}</strong>` : ''}
                ${ship.trackingUrl ? ` · <a href="${esc(safeUrl(ship.trackingUrl))}" target="_blank" rel="noopener" style="text-decoration:underline;font-weight:700">Track Parcel →</a>` : ''}
                ${ship.riderNote ? `<div class="mt-1">Rider Note: ${esc(ship.riderNote)}</div>` : ''}
              </div>` : ''}

            ${(o.items || []).map(it => `
              <div style="display:flex;justify-content:space-between;padding:5px 0;font-size:13px;border-bottom:1px solid var(--border-light)">
                <span><strong>${esc(it.title || it.productTitle)}</strong> <span class="text-xs text-muted">(${esc(it.colour || '')} · Size ${esc(it.size)} × ${it.quantity})</span></span>
                <span class="tabular fw-600">${esc(fmtMoney(Number(it.unitPrice ?? it.price ?? 0) * Number(it.quantity || 1)))}</span>
              </div>`).join('')}

            <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-top:12px">
              <div><span class="text-xs text-muted">Total Payable</span><div class="fw-700 tabular" style="font-size:16px">${esc(fmtMoney(o.total || 0))}</div></div>
              <div class="btn-row">
                ${canCancel ? `<button type="button" class="btn btn-sm btn-danger-outline" data-cancel-ord="${esc(o.id)}">Request Cancel</button>` : ''}
                ${ordRet ? `<span class="badge badge-blue">${esc(ordRet.type)}: ${esc(ordRet.status)}</span>` : (o.status === 'Delivered' ? `<button type="button" class="btn btn-sm btn-outline" data-ret-ord="${esc(o.id)}" ${!retWin.eligible ? 'disabled title="' + esc(retWin.reason) + '"' : ''}>${retWin.eligible ? `Return / Exchange (${retWin.daysLeft}d left)` : 'Return Window Closed'}</button>` : '')}
              </div>
            </div>
          </div>
        </div>`;
    }).join('') : `<div class="empty-state"><h3>No orders yet</h3><p>Orders you place will appear here with live tracking.</p><a href="#catalog" class="btn btn-primary btn-sm mt-2">Start Shopping</a></div>`}
    ${totalPages > 1 ? `
      <div class="orders-pagination" role="navigation" aria-label="Orders pagination">
        <span class="text-xs text-muted">Page ${currentPage} of ${totalPages}</span>
        <div class="orders-page-btns">
          <button type="button" class="orders-page-btn" data-opage="${currentPage - 1}" ${currentPage <= 1 ? 'disabled' : ''}>← Prev</button>
          ${Array.from({ length: totalPages }, (_, i) => i + 1).map(p =>
            `<button type="button" class="orders-page-btn ${p === currentPage ? 'active' : ''}" data-opage="${p}" aria-current="${p === currentPage ? 'page' : 'false'}">${p}</button>`
          ).join('')}
          <button type="button" class="orders-page-btn" data-opage="${currentPage + 1}" ${currentPage >= totalPages ? 'disabled' : ''}>Next →</button>
        </div>
      </div>` : ''}`;

  panel.querySelectorAll('[data-opage]').forEach(btn => btn.onclick = () => {
    const next = Math.min(Math.max(1, Number(btn.dataset.opage)), totalPages);
    if (next === currentPage) return;
    renderAccount(root, { app, queryParams: { ...queryParams, tab: 'orders', page: String(next) } });
    panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  // Request Cancel (only updates cancellationRequest & updatedAt per firestore.rules!)
  panel.querySelectorAll('[data-cancel-ord]').forEach(btn => btn.onclick = () => {
    const o = orders.find(x => x.id === btn.dataset.cancelOrd);
    if (!o) return;
    app.openModal({
      title: `Cancel Order #${o.orderNumber || o.id}`,
      body: `<div class="field"><label>Reason for Cancellation *</label><textarea id="cn-reason" rows="3" placeholder="e.g. Ordered wrong size"></textarea></div>`,
      footer: `<button type="button" class="btn btn-outline" id="cn-no">Back</button><button type="button" class="btn btn-orange" id="cn-yes">Submit Cancellation Request</button>`,
      onMount: (mb, mf) => {
        mf.querySelector('#cn-no').onclick = app.closeModal;
        mf.querySelector('#cn-yes').onclick = async () => {
          const reason = mb.querySelector('#cn-reason').value.trim();
          if (!reason) return app.toast('Please provide a reason.', 'warning');
          try {
            await updateDoc(doc(db, COLLECTIONS.orders, o.id), {
              cancellationRequest: { reason, requestedAt: new Date().toISOString(), status: 'Requested' },
              updatedAt: serverTimestamp()
            });
            app.closeModal();
            app.toast('Cancellation request submitted.', 'success');
            renderAccount(root, { app, queryParams: { ...queryParams, tab: 'orders', page: String(currentPage) } });
          } catch (err) { app.toast(friendlyError(err), 'error'); }
        };
      }
    });
  });

  // Strict 7-day Return / Exchange
  panel.querySelectorAll('[data-ret-ord]').forEach(btn => btn.onclick = () => {
    const o = orders.find(x => x.id === btn.dataset.retOrd);
    if (!o) return;
    const itemOpts = (o.items || []).map((it, idx) => `<option value="${idx}">${esc(it.title || it.productTitle)} (${esc(it.colour)} · ${esc(it.size)})</option>`).join('');
    app.openModal({
      title: `Return / Exchange — #${o.orderNumber || o.id}`,
      subtitle: `Strict ${retDays}-day policy from delivery date`,
      body: `
        <div class="alert alert-amber text-xs">Items must be <strong>new, unused, unwashed, with all original tags &amp; packaging intact</strong>.</div>
        <div class="form-grid">
          <div class="field"><label>Request Type</label><select id="rt-type"><option value="Return">Return (Refund)</option><option value="Exchange">Exchange (Size)</option></select></div>
          <div class="field"><label>Item</label><select id="rt-item">${itemOpts}</select></div>
          <div class="field col-span-2"><label>Reason *</label><textarea id="rt-reason" rows="3" placeholder="Explain fit or quality issue…"></textarea></div>
          <div class="field col-span-2"><label class="check-label"><input type="checkbox" id="rt-intact" /> I confirm this item is unused, unwashed, and all original tags are intact.</label></div>
        </div>`,
      footer: `<button type="button" class="btn btn-outline" id="rt-no">Cancel</button><button type="button" class="btn btn-primary" id="rt-yes">Submit Request</button>`,
      onMount: (mb, mf) => {
        mf.querySelector('#rt-no').onclick = app.closeModal;
        mf.querySelector('#rt-yes').onclick = async () => {
          const reason = mb.querySelector('#rt-reason').value.trim();
          if (!reason) return app.toast('Please provide a reason.', 'warning');
          if (!mb.querySelector('#rt-intact').checked) return app.toast('Please confirm the item is unused with tags intact.', 'warning');
          const it = (o.items || [])[Number(mb.querySelector('#rt-item').value || 0)] || {};
          try {
            await addDoc(collection(db, COLLECTIONS.returns), {
              orderId: o.id,
              orderNumber: o.orderNumber || o.id,
              userId: state.user.uid,
              customerName: o.customerName || state.userDoc?.name || 'Customer',
              productId: it.productId || '',
              productTitle: it.title || it.productTitle || 'Item',
              size: it.size || '',
              quantity: Number(it.quantity || 1),
              type: mb.querySelector('#rt-type').value,
              reason,
              tagsIntactConfirmed: true,
              status: 'Requested',
              restocked: false,
              createdAt: serverTimestamp(),
              createdAtMs: Date.now()
            });
            app.closeModal();
            app.toast('Return/exchange request submitted.', 'success');
            renderAccount(root, { app, queryParams });
          } catch (err) { app.toast(friendlyError(err), 'error'); }
        };
      }
    });
  });
}

function openTicketModal(app, onDone = () => {}) {
  const { state } = app;
  if (!state.user) {
    app.toast('Please sign in to submit a support ticket.', 'info');
    app.openAuthModal({ onSuccess: () => openTicketModal(app, onDone) });
    return;
  }
  app.openModal({
    title: 'Raise Support Enquiry',
    body: `
      <div class="form-grid">
        <div class="field"><label>Category</label><select id="tk-cat"><option>Order Status</option><option>Sizing & Fit</option><option>Returns & Exchange</option><option>Payment / UPI</option><option>Other</option></select></div>
        <div class="field"><label>Order ID (Optional)</label><input id="tk-ref" placeholder="e.g. XC261224-1234" /></div>
        <div class="field col-span-2"><label>Message *</label><textarea id="tk-msg" rows="4" placeholder="How can we help you?"></textarea></div>
      </div>`,
    footer: `<button type="button" class="btn btn-outline" id="tk-no">Cancel</button><button type="button" class="btn btn-primary" id="tk-yes">Submit Enquiry</button>`,
    onMount: (mb, mf) => {
      mf.querySelector('#tk-no').onclick = app.closeModal;
      mf.querySelector('#tk-yes').onclick = async () => {
        const msg = mb.querySelector('#tk-msg').value.trim();
        if (msg.length < 5) return app.toast('Please enter your message.', 'warning');
        try {
          await addDoc(collection(db, COLLECTIONS.supportTickets), {
            userId: state.user.uid,
            customerName: state.userDoc?.name || state.user.displayName || 'Customer',
            customerPhone: state.userDoc?.phone || '',
            customerEmail: state.user.email || '',
            category: mb.querySelector('#tk-cat').value,
            orderRef: mb.querySelector('#tk-ref').value.trim(),
            message: msg,
            status: 'Open',
            createdAt: serverTimestamp(),
            createdAtMs: Date.now()
          });
          app.closeModal();
          app.toast('Enquiry submitted! Our team will respond shortly.', 'success');
          onDone();
        } catch (err) { app.toast(friendlyError(err), 'error'); }
      };
    }
  });
}

// ---------- Policy Viewer ----------
const POLICY_TITLES = {
  shipping: 'Shipping Policy',
  returns: 'Return Policy (7 Days)',
  refunds: 'Refund Policy',
  exchanges: 'Exchange Policy',
  privacy: 'Privacy Policy',
  terms: 'Terms & Conditions'
};

export function renderPolicy(root, { app, policyKey = 'shipping' }) {
  const { state } = app;
  const key = POLICY_TITLES[policyKey] ? policyKey : 'shipping';
  const raw = state.policies?.[key] || PRESET_POLICIES[key] || '';
  const body = interpolate(raw, {
    storeName: app.storeName(),
    currency: state.store.currencySymbol || '₹',
    supportPhone: state.store.supportPhone || 'N/A',
    supportEmail: state.store.supportEmail || 'N/A',
    returnWindowDays: Number(state.store.returnWindowDays ?? 7)
  });

  root.innerHTML = `
    <div class="breadcrumbs"><a href="#home">Home</a> <span>›</span> <span>${esc(POLICY_TITLES[key])}</span></div>
    <div class="card-box">
      <div class="section-head">
        <div>
          <h2>${esc(POLICY_TITLES[key])}</h2>
          <div class="section-sub">${esc(app.storeName())}${state.policies?.updatedAt ? ` · Updated ${esc(fmtDate(state.policies.updatedAt))}` : ''}</div>
        </div>
        <div class="btn-row">
          ${Object.entries(POLICY_TITLES).map(([k, lbl]) => `<a href="#policy/${k}" class="btn btn-sm ${k === key ? 'btn-primary' : 'btn-outline'}">${lbl.split(' ')[0]}</a>`).join('')}
        </div>
      </div>
      <div class="policy-body">${esc(body)}</div>
    </div>`;
}

// ---------- Help & Contact ----------
export function renderHelp(root, { app }) {
  const st = app.state.store;
  const wa = buildWhatsAppUrl(st.supportWhatsApp || st.supportPhone, `Hi ${app.storeName()}, I need help with my order / product enquiry.`);
  root.innerHTML = `
    <div class="breadcrumbs"><a href="#home">Home</a> <span>›</span> <span>Help &amp; Contact</span></div>
    <div class="card-box" style="padding:24px">
      <h2 style="margin:0 0 6px">${esc(app.storeName())} Customer Care</h2>
      <p class="text-muted" style="margin:0 0 18px">${esc(st.supportHours || 'Mon–Sat, 10:00 AM – 7:00 PM IST')}</p>
      <div class="trust-strip" style="grid-template-columns:repeat(auto-fit,minmax(210px,1fr))">
        <div class="trust-item"><div class="trust-ico">${icon('chat', 16)}</div><div><strong>WhatsApp Support</strong><span>${wa ? `<a href="${esc(wa)}" target="_blank" rel="noopener" class="text-brand fw-600">Chat on WhatsApp →</a>` : 'Not configured yet'}</span></div></div>
        <div class="trust-item"><div class="trust-ico">${icon('pin', 16)}</div><div><strong>Phone</strong><span>${st.supportPhone ? `<a href="tel:${esc(st.supportPhone)}" class="text-brand">${esc(st.supportPhone)}</a>` : '—'}</span></div></div>
        <div class="trust-item"><div class="trust-ico">${icon('tag', 16)}</div><div><strong>Email</strong><span>${st.supportEmail ? `<a href="mailto:${esc(st.supportEmail)}" class="text-brand">${esc(st.supportEmail)}</a>` : '—'}</span></div></div>
      </div>
      <div class="btn-row mt-3">
        <button type="button" class="btn btn-primary" id="help-ticket-btn">Raise a Support Ticket</button>
        <a href="#policy/returns" class="btn btn-outline">Read 7-Day Return Policy</a>
        <a href="#account?tab=orders" class="btn btn-outline">Track My Orders</a>
      </div>
    </div>`;
  root.querySelector('#help-ticket-btn').onclick = () => openTicketModal(app, () => app.navigate('#account?tab=support'));
}

// ---------- Track Order ----------
export function renderTrackOrder(root, { app }) {
  if (app.state.user) {
    renderAccount(root, { app, queryParams: { tab: 'orders' } });
    return;
  }
  root.innerHTML = `
    <div class="card-box empty-state" style="max-width:500px;margin:24px auto">
      <h3>Track Your Order</h3>
      <p>Orders are linked securely to your account. Sign in to view live shipment status, courier AWB, and delivery updates.</p>
      <button type="button" class="btn btn-primary mt-2" id="tr-login">Sign In to Track Orders</button>
    </div>`;
  root.querySelector('#tr-login').onclick = () => app.openAuthModal({ onSuccess: () => app.navigate('#account?tab=orders') });
}

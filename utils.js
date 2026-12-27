// XC MEN Customer Storefront — Utilities, Pricing, PIN Validation & Shipping Rules

export const SIZE_ORDER = ['XS', 'S', 'M', 'L', 'XL', 'XXL', '2XL', '3XL', '4XL', 'FS'];

export const INDIAN_STATES = [
  'Kerala', 'Andaman and Nicobar Islands', 'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar',
  'Chandigarh', 'Chhattisgarh', 'Dadra and Nagar Haveli and Daman and Diu', 'Delhi', 'Goa', 'Gujarat',
  'Haryana', 'Himachal Pradesh', 'Jammu and Kashmir', 'Jharkhand', 'Karnataka', 'Ladakh', 'Lakshadweep',
  'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha', 'Puducherry',
  'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal'
];

export function esc(str) {
  return String(str ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[ch]);
}

export function safeUrl(url) {
  const s = String(url || '').trim();
  if (!s) return '';
  if (/^(https?:\/\/|\/|#)/i.test(s)) return s;
  return '';
}

export function toDate(val) {
  if (!val) return null;
  if (val instanceof Date) return val;
  if (typeof val?.toDate === 'function') return val.toDate();
  if (typeof val === 'number') return new Date(val);
  const parsed = new Date(val);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function fmtDate(val, includeTime = false) {
  const d = toDate(val);
  if (!d) return '—';
  const cfg = includeTime
    ? { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }
    : { day: '2-digit', month: 'short', year: 'numeric' };
  return d.toLocaleDateString('en-IN', cfg);
}

export function money(amount, symbol = '₹') {
  const num = Number(amount || 0);
  const text = Math.abs(num).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
  return `${num < 0 ? '-' : ''}${symbol}${text}`;
}

export function fmtNum(n) {
  return Number(n || 0).toLocaleString('en-IN');
}

export function debounce(fn, delay = 200) {
  let id;
  return (...args) => {
    clearTimeout(id);
    id = setTimeout(() => fn(...args), delay);
  };
}

export function sizeRank(label) {
  const upper = String(label || '').trim().toUpperCase();
  const pos = SIZE_ORDER.indexOf(upper);
  if (pos !== -1) return pos;
  const n = Number(upper);
  return Number.isFinite(n) ? 100 + n : 500;
}

export function sortSizes(list) {
  return [...list].sort((a, b) => sizeRank(a) - sizeRank(b) || String(a).localeCompare(String(b)));
}

export function totalStockOf(prod) {
  if (prod?.sizeStock && Object.keys(prod.sizeStock).length) {
    return Object.values(prod.sizeStock).reduce((acc, qty) => acc + Math.max(0, Number(qty || 0)), 0);
  }
  return Math.max(0, Number(prod?.totalStock || 0));
}

export function generateOrderId() {
  const d = new Date();
  const stamp = [
    String(d.getFullYear()).slice(-2),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0')
  ].join('');
  return `XC${stamp}-${Math.floor(1000 + Math.random() * 9000)}`;
}

export function interpolate(template, vars = {}) {
  return String(template || '').replace(/\{\{(\w+)\}\}/g, (_, key) => String(vars[key] ?? ''));
}

export function buildWhatsAppUrl(phone, text) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return '';
  const target = digits.length === 10 ? `91${digits}` : digits;
  return `https://wa.me/${target}?text=${encodeURIComponent(text)}`;
}

export function badgeClassForOrder(status) {
  const s = String(status || '').toLowerCase();
  if (['delivered', 'verified', 'paid', 'approved', 'completed', 'resolved'].includes(s)) return 'badge-green';
  if (['shipped', 'confirmed', 'in progress'].includes(s)) return 'badge-blue';
  if (['pending', 'awaiting verification', 'requested', 'open'].includes(s)) return 'badge-amber';
  if (['cancelled', 'rejected', 'rto'].includes(s)) return 'badge-red';
  return 'badge-grey';
}

export function isPendingCancelRequest(order) {
  return String(order?.status || '').toLowerCase() !== 'cancelled'
    && ['requested', 'pending'].includes(String(order?.cancellationRequest?.status || '').toLowerCase());
}

export function effectivePaymentStatus(order) {
  const paySt = String(order?.paymentStatus || '').trim();
  const lowPay = paySt.toLowerCase();
  if (String(order?.status || '').toLowerCase() === 'cancelled' && !order?.paymentVerified && ['pending', 'awaiting verification', ''].includes(lowPay)) {
    return 'Cancelled';
  }
  return paySt || (String(order?.paymentMethod || '').toUpperCase() === 'UPI' ? 'Awaiting Verification' : 'Pending');
}

export function getReturnWindowInfo(order, days = 7) {
  if (String(order?.status || '') !== 'Delivered') {
    return { eligible: false, reason: 'Available after delivery', daysLeft: 0 };
  }
  const delivered = toDate(order.deliveredAt || order.deliveredAtMs || order.updatedAt);
  if (!delivered) return { eligible: true, reason: `${days}-day window`, daysLeft: days };
  const remaining = days * 86400000 - (Date.now() - delivered.getTime());
  if (remaining <= 0) {
    return { eligible: false, reason: `${days}-day return window closed`, daysLeft: 0 };
  }
  const left = Math.ceil(remaining / 86400000);
  return { eligible: true, reason: `${left} day${left === 1 ? '' : 's'} remaining`, daysLeft: left };
}

export function computeProductPricing(product, marketing) {
  const base = Math.max(0, Number(product?.price || 0));
  const mrp = Math.max(base, Number(product?.mrp || product?.compareAtPrice || 0));
  const today = new Date().toISOString().slice(0, 10);
  const style = String(product?.styleCode || '').toUpperCase();
  const pid = String(product?.id || '').toUpperCase();

  let bestPct = 0;
  let flashName = '';

  (marketing?.flashSales || []).forEach(deal => {
    if (!deal || deal.active === false) return;
    if (deal.startDate && deal.startDate > today) return;
    if (deal.endDate && deal.endDate < today) return;
    const list = (deal.styleCodes || []).map(v => String(v || '').toUpperCase());
    const hit = !list.length || list.includes(style) || list.includes(pid);
    const pct = Number(deal.discount || 0);
    if (hit && pct > bestPct && pct < 100) {
      bestPct = pct;
      flashName = deal.name || 'Flash Deal';
    }
  });

  if (bestPct > 0) {
    const finalPrice = Math.max(0, Math.round(base * (1 - bestPct / 100) * 100) / 100);
    const refPrice = Math.max(mrp, base);
    const pctOff = refPrice > finalPrice ? Math.round(((refPrice - finalPrice) / refPrice) * 100) : bestPct;
    return { price: finalPrice, originalPrice: refPrice, discountPct: pctOff, flashName };
  }

  const pctOff = mrp > base ? Math.round(((mrp - base) / mrp) * 100) : 0;
  return { price: base, originalPrice: mrp > base ? mrp : 0, discountPct: pctOff, flashName: '' };
}

function itemMatchesPromoCodes(item, codes) {
  const list = (codes || []).map(v => String(v || '').trim().toUpperCase()).filter(Boolean);
  if (!list.length) return true;
  const style = String(item?.styleCode || '').trim().toUpperCase();
  const pid = String(item?.productId || item?.id || '').trim().toUpperCase();
  return (style && list.includes(style)) || (pid && list.includes(pid));
}

export function getApplicableProductPromos(product, marketing) {
  const out = [];
  (marketing?.bundles || []).forEach(b => {
    if (!b || b.active === false) return;
    if (!itemMatchesPromoCodes(product, b.styleCodes)) return;
    const minQty = Math.max(2, Number(b.minQty || 2));
    const val = Number(b.discountValue || 0);
    if (val <= 0) return;
    const desc = b.discountType === 'flat' ? `Save ₹${val.toFixed(2)}` : `${val}% off`;
    out.push({ type: 'bundle', title: b.title || `Buy ${minQty}+`, detail: `Buy ${minQty}+ · ${desc}` });
  });
  (marketing?.bxgy || []).forEach(r => {
    if (!r || r.active === false) return;
    if (!itemMatchesPromoCodes(product, r.styleCodes)) return;
    const buyQty = Math.max(1, Number(r.buyQty || 1));
    const getQty = Math.max(1, Number(r.getQty || 1));
    out.push({ type: 'bxgy', title: r.title || `Buy ${buyQty} Get ${getQty}`, detail: `Buy ${buyQty} Get ${getQty} Free` });
  });
  return out;
}

export function computeCartPromos(cartItems, marketing) {
  const items = Array.isArray(cartItems) ? cartItems : [];
  const hints = [];

  // Best Bundle Offer
  let bestBundle = null;
  (marketing?.bundles || []).forEach(b => {
    if (!b || b.active === false) return;
    const minQty = Math.max(2, Number(b.minQty || 2));
    const val = Number(b.discountValue || 0);
    if (val <= 0) return;
    const matched = items.filter(it => itemMatchesPromoCodes(it, b.styleCodes));
    const qty = matched.reduce((s, it) => s + Number(it.quantity || 0), 0);
    if (qty <= 0) return;
    if (qty < minQty) {
      const rem = minQty - qty;
      hints.push(`Add ${rem} more eligible item${rem === 1 ? '' : 's'} to unlock "${b.title || `Buy ${minQty}+`}".`);
      return;
    }
    const eligibleSubtotal = matched.reduce((s, it) => s + Number(it.unitPrice || 0) * Number(it.quantity || 0), 0);
    const rawDisc = b.discountType === 'flat'
      ? Math.min(eligibleSubtotal, val)
      : Math.min(eligibleSubtotal, (eligibleSubtotal * Math.min(100, val)) / 100);
    const discount = Math.round(Math.max(0, rawDisc) * 100) / 100;
    if (discount > 0 && (!bestBundle || discount > bestBundle.discount)) {
      bestBundle = {
        type: 'bundle',
        title: b.title || `Bundle (${minQty}+ items)`,
        discount,
        itemKeys: new Set(matched.map(it => it.productId))
      };
    }
  });

  // Best Buy X Get Y Offer (cheapest eligible unit(s) free)
  let bestBxgy = null;
  (marketing?.bxgy || []).forEach(r => {
    if (!r || r.active === false) return;
    const buyQty = Math.max(1, Number(r.buyQty || 1));
    const getQty = Math.max(1, Number(r.getQty || 1));
    const groupSize = buyQty + getQty;
    const matched = items.filter(it => itemMatchesPromoCodes(it, r.styleCodes));
    const unitPrices = [];
    matched.forEach(it => {
      const q = Math.max(0, Number(it.quantity || 0));
      const p = Math.max(0, Number(it.unitPrice || 0));
      for (let i = 0; i < q; i++) unitPrices.push(p);
    });
    if (!unitPrices.length) return;
    const freeCount = Math.floor(unitPrices.length / groupSize) * getQty;
    const rem = unitPrices.length % groupSize;
    if (rem >= buyQty) {
      const need = groupSize - rem;
      hints.push(`Add ${need} more eligible item${need === 1 ? '' : 's'} to get ${getQty} free (${r.title || `Buy ${buyQty} Get ${getQty}`})!`);
    } else if (freeCount === 0 && rem > 0) {
      const need = groupSize - rem;
      hints.push(`Add ${need} more eligible item${need === 1 ? '' : 's'} for "${r.title || `Buy ${buyQty} Get ${getQty}`}".`);
    }
    if (freeCount <= 0) return;
    unitPrices.sort((a, b) => a - b);
    const discount = Math.round(unitPrices.slice(0, freeCount).reduce((s, p) => s + p, 0) * 100) / 100;
    if (discount > 0 && (!bestBxgy || discount > bestBxgy.discount)) {
      bestBxgy = {
        type: 'bxgy',
        title: r.title || `Buy ${buyQty} Get ${getQty} Free`,
        discount,
        itemKeys: new Set(matched.map(it => it.productId))
      };
    }
  });

  // Apply both if their eligible product sets are disjoint; otherwise apply the larger discount
  const applied = [];
  if (bestBundle && bestBxgy) {
    let overlaps = false;
    bestBundle.itemKeys.forEach(k => { if (bestBxgy.itemKeys.has(k)) overlaps = true; });
    if (!overlaps) {
      applied.push(bestBundle, bestBxgy);
    } else {
      applied.push(bestBxgy.discount >= bestBundle.discount ? bestBxgy : bestBundle);
    }
  } else if (bestBundle) {
    applied.push(bestBundle);
  } else if (bestBxgy) {
    applied.push(bestBxgy);
  }

  const appliedPromos = applied.map(({ type, title, discount }) => ({ type, title, discount }));
  const promoDiscount = Math.round(appliedPromos.reduce((s, p) => s + p.discount, 0) * 100) / 100;
  return { appliedPromos, promoDiscount, hints: hints.slice(0, 2) };
}

export const DEFAULT_COLLECTION_CONFIGS = [
  { key: 'trending', label: 'Trending Now', layout: 'list', visible: true, limit: 8, builtin: true },
  { key: 'bestsellers', label: 'Bestsellers', layout: 'grid', visible: true, limit: 8, builtin: true },
  { key: 'newArrivals', label: 'New Arrivals', layout: 'list', visible: true, limit: 8, builtin: true },
  { key: 'sale', label: 'Sale', layout: 'grid', visible: true, limit: 8, builtin: true },
  { key: 'featured', label: 'Featured', layout: 'grid', visible: true, limit: 8, builtin: true },
  { key: 'limitedStock', label: 'Limited Stock', layout: 'list', visible: true, limit: 8, builtin: true }
];

export function getOrderedCollections(marketing, hpSections = {}) {
  const builtinKeys = new Set(DEFAULT_COLLECTION_CONFIGS.map(c => c.key));
  const saved = Array.isArray(marketing?.collectionConfigs) ? marketing.collectionConfigs : [];
  const out = [];
  const seen = new Set();

  saved.forEach(raw => {
    if (!raw || !raw.key || seen.has(raw.key)) return;
    seen.add(raw.key);
    const base = DEFAULT_COLLECTION_CONFIGS.find(d => d.key === raw.key);
    out.push({
      key: String(raw.key),
      label: String(raw.label || hpSections?.[raw.key]?.heading || base?.label || raw.key).trim(),
      layout: raw.layout === 'list' ? 'list' : 'grid',
      visible: raw.visible !== false,
      limit: Math.min(24, Math.max(2, Number(raw.limit || hpSections?.[raw.key]?.limit || base?.limit || 8))),
      builtin: builtinKeys.has(raw.key)
    });
  });

  DEFAULT_COLLECTION_CONFIGS.forEach(def => {
    if (seen.has(def.key)) return;
    seen.add(def.key);
    const hpCfg = hpSections?.[def.key];
    out.push({
      ...def,
      label: hpCfg?.heading || def.label,
      visible: hpCfg ? hpCfg.visible !== false : def.visible,
      limit: Math.min(24, Math.max(2, Number(hpCfg?.limit || def.limit)))
    });
  });

  Object.keys(marketing?.collections || {}).forEach(k => {
    if (seen.has(k)) return;
    seen.add(k);
    out.push({
      key: k,
      label: k.replace(/[-_]+/g, ' ').replace(/\b\w/g, ch => ch.toUpperCase()),
      layout: 'grid',
      visible: true,
      limit: 8,
      builtin: false
    });
  });

  return out;
}

export function resolveCollectionProducts(key, products, marketing) {
  const tokens = (marketing?.collections?.[key] || []).map(v => String(v || '').trim().toUpperCase()).filter(Boolean);
  if (tokens.length) {
    return products.filter(p =>
      tokens.includes(String(p.styleCode || '').toUpperCase()) ||
      tokens.includes(String(p.id || '').toUpperCase())
    );
  }
  const featured = products.filter(p => p.featured);
  if (key === 'trending') return featured.length ? featured : products;
  if (key === 'bestsellers') return products;
  if (key === 'newArrivals') return [...products].sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
  if (key === 'sale') return products.filter(p => computeProductPricing(p, marketing).discountPct > 0);
  if (key === 'featured') return featured;
  if (key === 'limitedStock') return products.filter(p => { const s = totalStockOf(p); return s > 0 && s <= 10; });
  return [];
}

const STATE_ALIASES = {
  'pondicherry': 'Puducherry',
  'orissa': 'Odisha',
  'uttaranchal': 'Uttarakhand',
  'nct of delhi': 'Delhi',
  'new delhi': 'Delhi',
  'delhi': 'Delhi',
  'jammu & kashmir': 'Jammu and Kashmir',
  'j&k': 'Jammu and Kashmir',
  'andaman & nicobar islands': 'Andaman and Nicobar Islands',
  'andaman & nicobar': 'Andaman and Nicobar Islands',
  'dadra & nagar haveli': 'Dadra and Nagar Haveli and Daman and Diu',
  'dadra and nagar haveli': 'Dadra and Nagar Haveli and Daman and Diu',
  'daman & diu': 'Dadra and Nagar Haveli and Daman and Diu',
  'daman and diu': 'Dadra and Nagar Haveli and Daman and Diu',
  'telengana': 'Telangana',
  'westbengal': 'West Bengal'
};

export function normalizeIndianState(raw = '') {
  const s = String(raw || '').trim().replace(/\s+/g, ' ');
  if (!s) return '';
  const low = s.toLowerCase();
  if (STATE_ALIASES[low]) return STATE_ALIASES[low];
  const exact = INDIAN_STATES.find(st => st.toLowerCase() === low);
  return exact || s;
}

const pinMemCache = new Map();
const pinShardCache = new Map();
const PIN_BASE_URL = new URL('./data/pins/', import.meta.url);
const VALID_PIN_PREFIXES = new Set(['11','12','13','14','15','16','17','18','19','20','21','22','23','24','25','26','27','28','30','31','32','33','34','36','37','38','39','40','41','42','43','44','45','46','47','48','49','50','51','52','53','56','57','58','59','60','61','62','63','64','67','68','69','70','71','72','73','74','75','76','77','78','79','80','81','82','83','84','85','90']);

function readPinCache(pin) {
  return pinMemCache.get(pin) || null;
}

async function loadPinShard(prefix) {
  if (!VALID_PIN_PREFIXES.has(prefix)) return {};
  if (pinShardCache.has(prefix)) return pinShardCache.get(prefix);
  try {
    const res = await fetch(`${PIN_BASE_URL}${prefix}.json`);
    if (res.status === 404) {
      pinShardCache.set(prefix, {});
      return {};
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const map = data && typeof data === 'object' ? data : {};
    pinShardCache.set(prefix, map);
    return map;
  } catch {
    return null;
  }
}

export async function lookupPostalPin(rawPin) {
  const pin = String(rawPin || '').trim().replace(/\s+/g, '');
  if (!/^\d{6}$/.test(pin)) {
    return { valid: false, apiOk: false, pin, places: [], error: 'Enter a valid 6-digit PIN code.' };
  }
  const cached = pinMemCache.get(pin);
  if (cached) return cached;

  const shard = await loadPinShard(pin.slice(0, 2));
  if (shard === null) {
    return { valid: null, apiOk: false, pin, places: [], error: 'PIN directory unavailable — using offline zone check.' };
  }
  const row = shard[pin];
  if (!Array.isArray(row)) {
    const invalid = { valid: false, apiOk: true, source: 'local', pin, places: [], error: 'PIN code not found in India Post directory.' };
    pinMemCache.set(pin, invalid);
    return invalid;
  }
  const [rawDist = '', rawState = '', rawPlaces = []] = row;
  const places = Array.isArray(rawPlaces) ? rawPlaces.filter(Boolean) : [];
  const data = {
    valid: true,
    apiOk: true,
    source: 'local',
    pin,
    postOffice: places[0] || '',
    places,
    city: String(rawDist || '').trim(),
    district: String(rawDist || '').trim(),
    state: normalizeIndianState(rawState || '')
  };
  pinMemCache.set(pin, data);
  return data;
}

export function checkPincode(rawPin, zones = [], store = {}, pinMeta = null) {
  const pin = String(rawPin || '').trim().replace(/\s+/g, '');
  if (!/^\d{6}$/.test(pin)) {
    return { valid: false, serviceable: false, rule: 'Invalid Format', message: 'Enter a valid 6-digit PIN code.' };
  }
  const meta = pinMeta || readPinCache(pin);
  if (meta && meta.apiOk && meta.valid === false) {
    return { valid: false, serviceable: false, rule: 'Invalid PIN', pinMeta: meta, message: meta.error || 'PIN code not found in India Post directory.' };
  }

  const active = (zones || []).filter(z => z.active !== false);
  const metaState = normalizeIndianState(meta?.state || '');
  const metaDist = String(meta?.district || meta?.city || '').trim().toLowerCase();
  const inferredKerala = /^(67|68|69)/.test(pin);
  const stateForMatch = metaState || (inferredKerala ? normalizeIndianState(store.homeState || 'Kerala') : '');
  const stateLow = stateForMatch.toLowerCase();

  const hasPins = (z) => (z.supportedPins || []).length > 0;
  const hasDists = (z) => (z.districts || []).length > 0;
  const hasStates = (z) => (z.states || []).length > 0;
  const hasBlocked = (z) => (z.blockedPins || []).length > 0;

  const blocked = active.find(z => (z.blockedPins || []).map(String).includes(pin));
  if (blocked) {
    return { valid: true, serviceable: false, zone: blocked, rule: 'Blocked PIN', pinMeta: meta, message: `Not serviceable for PIN ${pin}.` };
  }

  let match = null;
  let rule = '';
  const exactPin = active.find(z => (z.supportedPins || []).map(String).includes(pin));
  if (exactPin) { match = exactPin; rule = 'Exact PIN'; }
  if (!match && metaDist) {
    const distMatch = active.find(z => (z.districts || []).some(d => String(d || '').trim().toLowerCase() === metaDist));
    if (distMatch) { match = distMatch; rule = 'District'; }
  }
  if (!match && stateLow) {
    const stateMatch = active.find(z => (z.states || []).some(s => normalizeIndianState(s).toLowerCase() === stateLow));
    if (stateMatch) { match = stateMatch; rule = 'State'; }
  }
  if (!match) {
    const catchAll = active.find(z => !hasPins(z) && !hasDists(z) && !hasStates(z) && !hasBlocked(z));
    if (catchAll) { match = catchAll; rule = 'All-India Zone'; }
  }

  const locLabel = [meta?.district || meta?.city, metaState].filter(Boolean).join(', ');
  if (match) {
    const eta = match.eta || '3–7 business days';
    return {
      valid: true,
      serviceable: true,
      zone: match,
      rule,
      pinMeta: meta,
      fee: Number(match.shippingFee ?? store.flatShippingFee ?? 99),
      freeThreshold: Number(match.freeThreshold ?? store.freeShippingThreshold ?? 1499),
      eta,
      message: `Delivery available${locLabel ? ` to ${locLabel}` : ''} • Est. ${eta}`
    };
  }

  const keralaPin = metaState ? metaState.toLowerCase() === normalizeIndianState(store.homeState || 'Kerala').toLowerCase() : inferredKerala;
  const fee = keralaPin ? Number(store.flatShippingFee ?? 99) : Number(store.outsideKeralaShippingFee ?? 199);
  const eta = keralaPin ? '2–4 business days' : '4–7 business days';
  return {
    valid: true,
    serviceable: true,
    zone: null,
    rule: 'Store Default',
    pinMeta: meta,
    fee,
    freeThreshold: Number(store.freeShippingThreshold ?? 1499),
    eta,
    isKerala: keralaPin,
    message: `Delivery available (${locLabel || (keralaPin ? 'Kerala' : 'Rest of India')}) • Est. ${eta}`
  };
}

export function computeShippingFee(subtotal, stateName = '', pin = '', zones = [], store = {}, pinMeta = null) {
  const freeAt = Number(store.freeShippingThreshold ?? 1499);
  const home = normalizeIndianState(store.homeState || 'Kerala').toLowerCase();
  const resolvedState = normalizeIndianState(stateName || pinMeta?.state || readPinCache(String(pin || '').trim())?.state || '');
  const inKerala = resolvedState
    ? resolvedState.toLowerCase() === home
    : /^(67|68|69)/.test(String(pin || '').trim());

  if (pin && /^\d{6}$/.test(String(pin).trim())) {
    const info = checkPincode(pin, zones, store, pinMeta);
    if (info.zone) {
      return info.freeThreshold > 0 && subtotal >= info.freeThreshold ? 0 : info.fee;
    }
  }
  if (freeAt > 0 && subtotal >= freeAt) return 0;
  return inKerala ? Number(store.flatShippingFee ?? 99) : Number(store.outsideKeralaShippingFee ?? 199);
}

// Material Symbols Outlined icons matching mockup design
const MAT_MAP = {
  search: 'search',
  cart: 'shopping_bag',
  heart: 'favorite',
  user: 'person',
  star: 'star',
  close: 'close',
  prev: 'chevron_left',
  next: 'chevron_right',
  check: 'check',
  arrow: 'arrow_forward',
  truck: 'local_shipping',
  shield: 'verified_user',
  return: 'autorenew',
  pin: 'location_on',
  bolt: 'bolt',
  ruler: 'straighten',
  chat: 'chat',
  print: 'print',
  filter: 'tune',
  tag: 'sell',
  add: 'add',
  newIn: 'new_releases'
};

export function icon(name, size = 18, filled = false) {
  const sym = MAT_MAP[name] || name;
  return `<span class="material-symbols-outlined ${filled ? 'mat-fill' : ''}" style="font-size:${size}px" aria-hidden="true">${sym}</span>`;
}

export function categoryIcon(name = '') {
  const s = String(name || '').toLowerCase();
  if (s.includes('shirt') && !s.includes('t-shirt') && !s.includes('tshirt')) return 'styler';
  if (s.includes('t-shirt') || s.includes('tshirt') || s.includes('tee') || s.includes('polo')) return 'apparel';
  if (s.includes('hoodie') || s.includes('sweat')) return 'dry_cleaning';
  if (s.includes('jacket') || s.includes('coat') || s.includes('outer')) return 'checkroom';
  if (s.includes('jean') || s.includes('denim') || s.includes('pant') || s.includes('trouser') || s.includes('chino')) return 'hiking';
  if (s.includes('short')) return 'directions_run';
  if (s.includes('sock') || s.includes('shoe') || s.includes('sneaker')) return 'footprint';
  if (s.includes('under') || s.includes('brief') || s.includes('inner')) return 'laundry';
  if (s.includes('sport') || s.includes('gym') || s.includes('active')) return 'fitness_center';
  if (s.includes('watch')) return 'watch';
  if (s.includes('bag') || s.includes('wallet')) return 'wallet';
  return 'checkroom';
}

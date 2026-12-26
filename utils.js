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
  if (['delivered', 'verified', 'paid', 'approved', 'completed'].includes(s)) return 'badge-green';
  if (['shipped', 'confirmed', 'in progress'].includes(s)) return 'badge-blue';
  if (['pending', 'awaiting verification', 'requested'].includes(s)) return 'badge-amber';
  if (['cancelled', 'rejected', 'rto'].includes(s)) return 'badge-red';
  return 'badge-grey';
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

const PIN_CACHE_KEY = 'xcmen_pin_meta_v1';
const PIN_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const pinMemCache = new Map();

function readPinCache(pin) {
  if (pinMemCache.has(pin)) return pinMemCache.get(pin);
  try {
    const raw = JSON.parse(localStorage.getItem(PIN_CACHE_KEY) || '{}');
    const hit = raw?.[pin];
    if (hit && Date.now() - Number(hit.ts || 0) < PIN_CACHE_TTL_MS) {
      pinMemCache.set(pin, hit.data);
      return hit.data;
    }
  } catch {}
  return null;
}

function writePinCache(pin, data) {
  pinMemCache.set(pin, data);
  try {
    const raw = JSON.parse(localStorage.getItem(PIN_CACHE_KEY) || '{}');
    raw[pin] = { ts: Date.now(), data };
    const keys = Object.keys(raw);
    if (keys.length > 200) {
      keys.sort((a, b) => (raw[a].ts || 0) - (raw[b].ts || 0)).slice(0, keys.length - 200).forEach(k => delete raw[k]);
    }
    localStorage.setItem(PIN_CACHE_KEY, JSON.stringify(raw));
  } catch {}
}

export async function lookupPostalPin(rawPin, timeoutMs = 3500) {
  const pin = String(rawPin || '').trim().replace(/\s+/g, '');
  if (!/^\d{6}$/.test(pin)) {
    return { valid: false, apiOk: false, pin, error: 'Enter a valid 6-digit PIN code.' };
  }
  const cached = readPinCache(pin);
  if (cached) return cached;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`https://api.postalpincode.in/pincode/${pin}`, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    const row = Array.isArray(json) ? json[0] : null;
    if (!row || row.Status !== 'Success' || !Array.isArray(row.PostOffice) || !row.PostOffice.length) {
      const invalid = { valid: false, apiOk: true, pin, error: 'PIN code not found in India Post directory.' };
      writePinCache(pin, invalid);
      return invalid;
    }
    const po = row.PostOffice.find(x => String(x.DeliveryStatus || '').toLowerCase() === 'delivery') || row.PostOffice[0];
    const data = {
      valid: true,
      apiOk: true,
      pin,
      postOffice: String(po.Name || '').trim(),
      city: String(po.District || po.Block || po.Region || '').trim(),
      district: String(po.District || '').trim(),
      region: po.Region && po.Region !== 'NA' ? String(po.Region).trim() : '',
      state: normalizeIndianState(po.State || '')
    };
    writePinCache(pin, data);
    return data;
  } catch {
    return { valid: null, apiOk: false, pin, error: 'Postal lookup unavailable — using offline zone check.' };
  } finally {
    clearTimeout(timer);
  }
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

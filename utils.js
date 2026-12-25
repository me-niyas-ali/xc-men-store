// XC MEN Customer Storefront — Utilities, Pricing, PIN Validation & Shipping Rules

export const SIZE_ORDER = ['XS', 'S', 'M', 'L', 'XL', 'XXL', '2XL', '3XL', '4XL', 'FS'];

export const INDIAN_STATES = [
  'Kerala', 'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chhattisgarh',
  'Delhi', 'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jammu and Kashmir',
  'Jharkhand', 'Karnataka', 'Ladakh', 'Madhya Pradesh', 'Maharashtra', 'Manipur',
  'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha', 'Puducherry', 'Punjab', 'Rajasthan',
  'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal'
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

export function checkPincode(rawPin, zones = [], store = {}) {
  const pin = String(rawPin || '').trim().replace(/\s+/g, '');
  if (!/^\d{6}$/.test(pin)) {
    return { valid: false, serviceable: false, message: 'Enter a valid 6-digit PIN code.' };
  }
  const active = (zones || []).filter(z => z.active !== false);
  const blocked = active.find(z => (z.blockedPins || []).map(String).includes(pin));
  if (blocked) {
    return { valid: true, serviceable: false, zone: blocked, message: `Not serviceable for PIN ${pin}.` };
  }
  const match = active.find(z => (z.supportedPins || []).map(String).includes(pin))
    || active.find(z => !(z.supportedPins || []).length);

  if (match) {
    const eta = match.eta || '3–7 business days';
    return {
      valid: true,
      serviceable: true,
      zone: match,
      fee: Number(match.shippingFee ?? store.flatShippingFee ?? 99),
      freeThreshold: Number(match.freeThreshold ?? store.freeShippingThreshold ?? 1499),
      eta,
      message: `Delivery available • Est. ${eta}`
    };
  }

  const keralaPin = /^(67|68|69)/.test(pin);
  const fee = keralaPin ? Number(store.flatShippingFee ?? 99) : Number(store.outsideKeralaShippingFee ?? 199);
  const eta = keralaPin ? '2–4 business days' : '4–7 business days';
  return {
    valid: true,
    serviceable: true,
    zone: null,
    fee,
    freeThreshold: Number(store.freeShippingThreshold ?? 1499),
    eta,
    isKerala: keralaPin,
    message: `Delivery available (${keralaPin ? 'Kerala' : 'Rest of India'}) • Est. ${eta}`
  };
}

export function computeShippingFee(subtotal, stateName = '', pin = '', zones = [], store = {}) {
  const freeAt = Number(store.freeShippingThreshold ?? 1499);
  const home = String(store.homeState || 'Kerala').trim().toLowerCase();
  const inKerala = String(stateName || '').trim().toLowerCase() === home
    || (!stateName && /^(67|68|69)/.test(String(pin || '').trim()));

  if (pin && /^\d{6}$/.test(String(pin).trim())) {
    const info = checkPincode(pin, zones, store);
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

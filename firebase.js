// ============================================================================
// XC MEN Customer Storefront — Firebase Service Layer
// Zero-build ES module (Firebase JS SDK v10.14.1 CDN) for GitHub Pages.
// Shares exact Firebase project & Firestore schema with xc-men-admin.
// ============================================================================

import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import {
  getAuth,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  updateProfile,
  sendPasswordResetEmail,
  GoogleAuthProvider,
  signInWithPopup,
  signOut as fbSignOut,
  onAuthStateChanged,
  setPersistence,
  browserLocalPersistence
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  addDoc,
  updateDoc,
  query,
  where,
  onSnapshot,
  arrayUnion,
  arrayRemove,
  serverTimestamp,
  Timestamp
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';

export const FIREBASE_CONFIG = {
  apiKey: "AIzaSyAV7EED0T_6Ss7GBub3LcdTUjTKBO2Z2uio",
  authDomain: "us-fabi-store.firebaseapp.com",
  projectId: "us-fabi-store",
  storageBucket: "us-fabi-store.firebasestorage.app",
  messagingSenderId: "558884106591",
  appId: "1:558884106591:web:5dcaea4c8ffe71d2e106ea"
};

export const fbApp = initializeApp(FIREBASE_CONFIG);
export const auth = getAuth(fbApp);
export const db = getFirestore(fbApp);
export const googleProvider = new GoogleAuthProvider();

export {
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  updateProfile,
  sendPasswordResetEmail,
  signInWithPopup,
  fbSignOut,
  onAuthStateChanged,
  setPersistence,
  browserLocalPersistence,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  addDoc,
  updateDoc,
  query,
  where,
  onSnapshot,
  arrayUnion,
  arrayRemove,
  serverTimestamp,
  Timestamp
};

// Public-facing & customer-owned collections (never touches product_private / admin collections)
export const COLLECTIONS = {
  settings: 'settings',
  products: 'products',
  categories: 'categories',
  brands: 'brands',
  users: 'users',
  orders: 'orders',
  coupons: 'coupons',
  reviews: 'reviews',
  returns: 'returns',
  notifications: 'notifications',
  supportTickets: 'support_tickets',
  shippingZones: 'shipping_zones'
};

export const DEFAULT_STORE_SETTINGS = {
  storeName: 'XC MEN',
  logoUrl: '',
  description: 'Modern menswear crafted for everyday confidence.',
  address: '',
  supportPhone: '',
  supportWhatsApp: '',
  supportEmail: '',
  supportHours: 'Mon–Sat, 10:00 AM – 7:00 PM IST',
  currencyCode: 'INR',
  currencySymbol: '₹',
  codEnabled: true,
  upiEnabled: true,
  upiId: '',
  upiAccountName: 'XC MEN',
  freeShippingThreshold: 1499,
  flatShippingFee: 99,
  outsideKeralaShippingFee: 199,
  homeState: 'Kerala',
  returnWindowDays: 7,
  shippingPolicySummary: '₹99 inside Kerala, ₹199 outside Kerala. Dispatched within 24–48 business hours. Estimated delivery 3–7 days.',
  deliveryInfo: 'Pan-India delivery available on serviceable PIN codes.',
  taxRate: 5,
  taxInclusive: true,
  gstNumber: '',
  invoiceFooter: 'Thank you for shopping with us.',
  maintenanceMode: false
};

export const DEFAULT_HOMEPAGE = {
  announcements: [
    { text: 'Free shipping on orders above ₹1,499.00', active: true },
    { text: 'Strict 7-day easy returns from delivery date • Unused with tags intact', active: true },
    { text: 'Cash on Delivery & Manual UPI accepted across India', active: true }
  ],
  announcementDurationSec: 4,
  hero: {
    eyebrow: 'NEW SEASON DROP',
    headline: 'Everyday Menswear, Upgraded.',
    subheadline: 'Crisp shirts, heavyweight tees, tailored chinos & denim crafted for comfort and durability.',
    imageUrl: '',
    ctaText: 'Shop All Styles',
    ctaUrl: '#catalog',
    active: true
  },
  banners: [],
  featuredCategoryIds: [],
  sections: {
    trending: { heading: 'Trending Now', visible: true, limit: 8 },
    newArrivals: { heading: 'New Arrivals', visible: true, limit: 8 },
    bestsellers: { heading: 'Bestsellers', visible: true, limit: 8 }
  }
};

export const DEFAULT_SIZE_GUIDE = {
  tops: {
    title: 'Shirts, T-shirts, Hoodies & Jackets (Inches)',
    headers: ['Size', 'Chest', 'Shoulder', 'Length', 'Sleeve'],
    rows: [
      ['XS', '36', '16.5', '26.5', '23.5'],
      ['S', '38', '17.2', '27.5', '24.0'],
      ['M', '40', '18.0', '28.5', '24.5'],
      ['L', '42', '18.8', '29.5', '25.0'],
      ['XL', '44', '19.5', '30.5', '25.5'],
      ['XXL', '46', '20.2', '31.5', '26.0'],
      ['3XL', '48', '21.0', '32.0', '26.5']
    ]
  },
  bottoms: {
    title: 'Pants, Jeans & Shorts (Inches)',
    headers: ['Size', 'Waist', 'Hip', 'Inseam', 'Outseam'],
    rows: [
      ['28 / XS', '28', '35', '30', '39.5'],
      ['30 / S', '30', '37', '30.5', '40.0'],
      ['32 / M', '32', '39', '31', '40.5'],
      ['34 / L', '34', '41', '31', '41.0'],
      ['36 / XL', '36', '43', '31.5', '41.5'],
      ['38 / XXL', '38', '45', '31.5', '42.0'],
      ['40 / 3XL', '40', '47', '32', '42.5']
    ]
  },
  tip: 'Measure a garment that fits you well flat across the chest or waist. If you are between sizes, size up for a relaxed fit.'
};

export const PRESET_POLICIES = {
  shipping: `{{storeName}} — Shipping Policy

We ship orders across India to serviceable PIN codes.

1. Dispatch Time
• Orders are processed within 24–48 business hours after confirmation (and UPI verification, if applicable).

2. Shipping Charges
• Inside Kerala: {{currency}}99.00 flat shipping fee.
• Outside Kerala: {{currency}}199.00 flat shipping fee.
• Free shipping applies automatically when your order meets the active free-shipping threshold.

3. Delivery Estimates
• Inside Kerala: 2–4 business days after dispatch.
• Outside Kerala: 4–7 business days after dispatch.`,
  returns: `{{storeName}} — Return Policy

• Strict {{returnWindowDays}}-day return window from the date of delivery.
• Items must be NEW, UNUSED, unwashed, with all original tags and packaging intact.
• Requests past {{returnWindowDays}} days from delivery cannot be accepted.`,
  refunds: `{{storeName}} — Refund Policy

• Refunds are processed after the returned item passes physical quality inspection.
• Approved refunds are sent to your original payment method or bank/UPI account within 5–7 business days.`,
  exchanges: `{{storeName}} — Exchange Policy

• Size exchanges may be requested within {{returnWindowDays}} days of delivery, subject to stock availability.
• Returned items must be unused with all original tags intact.`,
  privacy: `{{storeName}} — Privacy Policy

• We collect only the details necessary to fulfil your orders, verify deliveries, and support your account.
• We never sell or share your personal data with third parties for advertising.`,
  terms: `{{storeName}} — Terms & Conditions

• All prices include applicable taxes unless noted otherwise at checkout.
• Orders are subject to stock availability and payment verification.
• {{storeName}} reserves the right to cancel unverified or unserviceable orders.`
};

export function friendlyError(err) {
  const code = err?.code || '';
  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
    return 'Invalid email or password. Please try again.';
  }
  if (code === 'auth/email-already-in-use') return 'An account with this email already exists. Try signing in.';
  if (code === 'auth/weak-password') return 'Password must be at least 6 characters long.';
  if (code === 'auth/invalid-email') return 'Please enter a valid email address.';
  if (code === 'auth/popup-closed-by-user') return 'Sign-in popup was closed before completing.';
  if (code === 'auth/unauthorized-domain') return 'This domain is not authorized in Firebase Auth settings yet.';
  if (code === 'permission-denied') return 'Access denied by Firestore security rules.';
  if (code === 'unavailable') return 'Network unavailable. Please check your connection.';
  return err?.message || 'Something went wrong. Please try again.';
}

# XC MEN — Customer Storefront

Zero-build, mobile-friendly **minimalist editorial customer storefront** built with pure HTML/CSS/ES modules and Firebase JS SDK v10.14.1 (CDN), deployable directly to GitHub Pages.

Connected to the exact same Firebase project (`us-fabi-store`) and Firestore schema as **[`xc-men-admin`](https://github.com/me-niyas-ali/xc-men-admin)** so every update in Admin appears live on the storefront without redeployment.

## Features

- **Dynamic Branding & CMS** (`settings/store`, `settings/homepage`, `settings/policies`, `settings/marketing`): store name, logo, infinite announcement marquee, editorial hero carousel with featured-product floating card, category icon strip, Trending Now / Flash Sale (live countdown) / Best Selling / Prices Under shelves, dynamic policies, and maintenance mode gate.
- **Studio Shopping Experience**: clean monochrome `#181818` / `#FFFFFF` / `#F4F3F3` palette (`Instrument Sans` + `Spline Sans Mono`), inline pill navigation, floating pill mobile bottom nav, live search suggestions, sticky catalog filters + mobile filter drawer, Quick-Add size picker modal (`+` button), sticky 2-column Product Detail Page, XS–3XL size picker, and Wishlist heart synced to `users/{uid}.wishlist`.
- **Independent Product Documents**: every colour is rendered as an independent product card (no colourway grouping). Never reads `product_private` (`costPrice`).
- **Size Guide Modal**: reads `settings/store.sizeGuide` with a built-in menswear chart fallback (`DEFAULT_SIZE_GUIDE`).
- **PIN Code Serviceability & Shipping Rules**: validates active `shipping_zones` (supported/blocked PINs & ETA), defaulting to **₹99 inside Kerala** and **₹199 outside Kerala** (with free-shipping threshold).
- **Coupons (Exact Document Read Only)**: validates via `getDoc('coupons/UPPER_CODE')` — never runs public `list` queries.
- **Registered Checkout Only (No Guest Orders)**: Email/Password + Google Sign-In + Password Reset; saved addresses in `users/{uid}.addresses`.
- **Client-Only MVP Checkout**: COD and Manual UPI (with UPI ID copy, `upi://pay` link, and UTR submission — always `Awaiting Verification`, never auto-verified). Creates `Pending` orders with `stockDeducted: false` matching `xc-men-admin`.
- **WhatsApp Quick Order**: one-tap order message buttons on Product Detail, Cart Drawer, Cart Page, Checkout, and Order Confirmation.
- **Customer Account & Support**: My Orders (5 per page) with 4-step tracking stepper, courier/AWB/tracking URL/rider note, Pending cancellation requests (`cancellationRequest` only), strict **7-day return/exchange** requests (unused, tags intact), Wishlist, Editable Addresses, and Profile; floating bottom-right Support Chat box showing open tickets and opening WhatsApp with prefilled ticket details when raised.
- **Approved Reviews Only**: queries `status == 'approved'`; new reviews submit as `pending` for moderation in Admin.

## Deploy to GitHub Pages

1. In GitHub **Settings → Pages**, select branch **`main`** and folder **`/ (root)`**.
2. In **Firebase Console → Authentication → Settings → Authorized domains**, make sure `<your-username>.github.io` is listed (already required for `xc-men-admin`).
3. Ensure `firestore.rules` from `xc-men-admin` is deployed.

## Note on Client-Only MVP vs Production Backend

Under client-only MVP mode, customers create `Pending` orders directly (`stockDeducted: false`), and Admins verify/confirm them. For tamper-proof automatic price checks, coupon `usedCount` increments, and atomic stock deduction on order placement, add the `placeOrder` Cloud Function documented in `xc-men-admin/README.md`.

const SHOPIFY_SHOP_DOMAIN =
  process.env.NEXT_PUBLIC_SHOPIFY_STORE_DOMAIN || "tonicliving.ca";

export async function addToWishlist(productId, opts = {}) {
  const guestId =
    (typeof window !== "undefined" &&
      (localStorage.getItem("wishlistGuestId") ||
       localStorage.getItem("wlsp_guest_id"))) ||
    "25e243e1-4ccd-4bac-9876-5568643fd5cb";

  // Relative URL → next.config.ts rewrite proxies to Shopify
  const res = await fetch("/apps/wlsp/wishlist/guest/toggle", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "*/*" },
    body: JSON.stringify({
      shop: SHOPIFY_SHOP_DOMAIN,
      productId: String(productId).replace(/[^0-9]/g, ""),
      productHandle: opts.productHandle || "",
      sourcePage: "moodboard",
      variantId: opts.variantId || "",
      customerId: null,
      guestId,
      customerEmail: null,
      currentWishlistState: false,
      consent: { analytics: false, marketing: false }
    })
  });

  return { status: res.status, data: await res.json().catch(() => null) };
}

// /lib/utils/wishlist.ts

export interface AddToWishlistParams {
  productId: string | number
  variantId?: string | number
  productHandle?: string
}

/**
 * Strips Shopify GID prefix → returns numeric product id.
 * "gid://shopify/Product/9532397125889" → "9532397125889"
 */
export function normalizeProductId(id: string | number): string {
  if (!id) return ""
  return String(id).replace(/[^0-9]/g, "")
}

/**
 * The Shopify storefront domain that hosts the Wishlist Suite app proxy.
 * The moodboard itself can live on any domain (Netlify, etc.) — but the
 * wishlist API only works when hit against the real Shopify shop URL,
 * because /apps/wlsp/* is a Shopify App Proxy path that only exists
 * on the storefront.
 *
 * Prefer env var NEXT_PUBLIC_SHOPIFY_SHOP_DOMAIN if set; otherwise
 * fall back to the tonicliving.ca production domain.
 */
const SHOPIFY_SHOP_DOMAIN =
  process.env.NEXT_PUBLIC_SHOPIFY_STORE_DOMAIN || "tli-cad-dev2026.myshopify.com"

// Full storefront origin used for the actual fetch — must be HTTPS.
const SHOPIFY_STOREFRONT_ORIGIN = `https://www.${SHOPIFY_SHOP_DOMAIN}`

export async function addToWishlistSuite({
  productId,
  variantId = "",
  productHandle = "",
}: AddToWishlistParams) {
  const numericId = normalizeProductId(productId)
  if (!numericId) {
    console.warn("addToWishlistSuite: no valid productId supplied", productId)
    return null
  }

  let guestId: string | null = null
  if (typeof window !== "undefined") {
    guestId =
      localStorage.getItem("wlsp_guest_id") ||
      localStorage.getItem("guestId")
  }
  if (!guestId) {
    guestId = "25e243e1-4ccd-4bac-9876-5568643fd5cb" // fallback session
  }

  const payload = {
    shop: SHOPIFY_SHOP_DOMAIN, // 👈 the REAL Shopify shop domain
    productId: numericId,
    productHandle,
    sourcePage: "moodboard",
    variantId: String(variantId ?? ""),
    customerId:
      (typeof window !== "undefined" &&
        (window as any).meta?.page?.customerId) ||
      null,
    guestId,
    customerEmail: null,
    currentWishlistState: false, // false → ADD (toggle ON)
    consent: { analytics: false, marketing: false },
  }

  try {
    // 👇 Hit the Shopify storefront, NOT location.hostname.
    // /apps/wlsp/* is a Shopify App Proxy path and only resolves
    // when sent to the shop's own domain.
    const response = await fetch(
      `${SHOPIFY_STOREFRONT_ORIGIN}/apps/wlsp/wishlist/guest/toggle`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "*/*" },
        body: JSON.stringify(payload),
      }
    )
    const result = await response.json()
    console.log("Wishlist Response:", result)
    return result
  } catch (error) {
    console.error("Failed to update wishlist:", error)
    return null
  }
}

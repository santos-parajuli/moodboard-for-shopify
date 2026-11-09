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

export async function addToWishlistSuite({
  productId,
  variantId = "",
  productHandle = "",
}: AddToWishlistParams) {
  // Shopify injects window.Shopify on storefront pages; cast to any
  // since the global isn't typed in this Next.js project.
  const shopDomain =
    (typeof window !== "undefined" && (window as any).Shopify?.shop) ||
    (typeof window !== "undefined" && location.hostname) ||
    ""

  let guestId: string | null = null
  if (typeof window !== "undefined") {
    guestId =
      localStorage.getItem("wlsp_guest_id") ||
      localStorage.getItem("guestId")
  }
  if (!guestId) {
    guestId = "25e243e1-4ccd-4bac-9876-5568643fd5cb" // fallback session
  }

  const numericId = normalizeProductId(productId)
  if (!numericId) {
    console.warn("addToWishlistSuite: no valid productId supplied", productId)
    return null
  }

  const payload = {
    shop: shopDomain,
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
    const response = await fetch(`/apps/wlsp/wishlist/guest/toggle`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "*/*" },
      body: JSON.stringify(payload),
    })
    const result = await response.json()
    console.log("Wishlist Response:", result)
    return result
  } catch (error) {
    console.error("Failed to update wishlist:", error)
    return null
  }
}

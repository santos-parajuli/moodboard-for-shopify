import type { CanvasImageItem } from "@/lib/types";
import { normalizeShopifyProductId } from "@/lib/shopify/product-id";
function httpOrigin(value: string): string {
  try {
    const url = new URL(value);
    if ((url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password) {
      return url.origin;
    }
  } catch {}
  return "";
}
export function resolveProjectParentOrigin(embedded: boolean, requestedOrigin: string, referrer: string): string {
  if (!embedded) return "";
  return httpOrigin(referrer) || httpOrigin(requestedOrigin);
}
export type ProjectProduct = {
  productId: string;
  variantId: string;
  title: string;
  handle: string;
  image: string;
  variantTitle: string;
  productType: string;
  quantity: number;
  url: string;
  transparentImageUrl?: string;
};
export type ProjectIdentity = { productId: string; variantId: string; handle?: string };
export function normalizeVariantId(value: unknown): string {
  return /^(?:gid:\/\/shopify\/ProductVariant\/)?(\d+)$/.exec(String(value ?? ""))?.[1] ?? "";
}
export function projectKey(productId: unknown, variantId: unknown): string {
  return JSON.stringify([normalizeShopifyProductId(productId), normalizeVariantId(variantId)]);
}
export function canvasIdentity(image: CanvasImageItem): ProjectIdentity | null {
  const productId = normalizeShopifyProductId(image.productId);
  if (!productId) return null;
  const variantId = normalizeVariantId(image.projectVariantId ?? image.withInsertID ?? image.withoutInsertID);
  let handle = "";
  try {
    const url = new URL(image.pillowUrl || "", "https://www.tonicliving.ca");
    handle = decodeURIComponent(/\/products\/([^/]+)\/?$/.exec(url.pathname)?.[1] ?? "");
  } catch {}
  return { productId, variantId, handle };
}
export function canvasMembership(images: CanvasImageItem[]) {
  const result = new Map<string, ProjectIdentity>();
  for (const image of images) {
    const item = canvasIdentity(image);
    if (item) result.set(projectKey(item.productId, item.variantId), item);
  }
  return result;
}
export function projectCategory(product: ProjectProduct) {
  const text = (product.productType + " " + product.title).toLowerCase();
  if (/hardware|curtain ring|drapery rod|finial|bracket|track/.test(text)) return "hardware" as const;
  if (/fabric|yardage|textile/.test(text)) return "fabric" as const;
  if (/ottoman/.test(text)) return "ottoman" as const;
  if (/throw|blanket/.test(text)) return "throw" as const;
  if (/pillow|cushion/.test(text)) return "pillow" as const;
  return "other" as const;
}

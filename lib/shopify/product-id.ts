export function normalizeShopifyProductId(value: unknown): string {
  if (typeof value !== "string" && typeof value !== "number") return "";
  return /^(?:gid:\/\/shopify\/Product\/)?(\d+)$/.exec(String(value))?.[1] ?? "";
}

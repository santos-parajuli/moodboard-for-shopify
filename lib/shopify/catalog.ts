import { create } from "zustand";
import useMoodboardStore from "@/lib/store/moodboardstore";
import { mapShopifyProductToPillowItem, type PillowItem } from "@/lib/types";
import { fetchShopifyProductPage } from "./client";

const categoryQueries = {
  pillow: "status:active AND (tag:pillow AND title:*Pillow*)",
  ottoman: "status:active AND (tag:ottoman AND title:*Ottoman*)",
  throw: "status:active AND (tag:throw AND title:*Throw*)",
  fabric: "status:active AND (tag:fabric AND title:*Fabric*)",
  hardware: "status:active AND tag:hardware",
};

export type CatalogCategory = keyof typeof categoryQueries;
type CatalogStatus = "idle" | "loading" | "complete" | "error";

export const useCatalogStatus = create<Partial<Record<CatalogCategory, CatalogStatus>>>(
  () => ({}),
);

async function loadShopifyCategory(category: CatalogCategory) {
  let cursor: string | null = null;
  do {
    const page = await fetchShopifyProductPage(categoryQueries[category], cursor, 50);
    const products = page.nodes
      .filter((product) => product.featuredImage?.url || product.images?.nodes?.[0]?.url)
      .map((product) => ({ ...mapShopifyProductToPillowItem(product), category }));
    useMoodboardStore.getState().mergeCatalogProducts(products);
    cursor = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
  } while (cursor);
}

async function loadCustomPillows() {
  const response = await fetch("/api/custom-pillows", {
    signal: AbortSignal.timeout(15_000),
  });
  if (response.status === 400) return; // The optional feed is unconfigured.
  if (!response.ok) throw new Error("Custom pillow feed could not be loaded.");
  const data: { pillows: PillowItem[] } = await response.json();
  useMoodboardStore.getState().mergeCatalogProducts(data.pillows);
}

export async function loadCatalogCategory(category: CatalogCategory) {
  const status = useCatalogStatus.getState()[category];
  if (status === "loading" || status === "complete") return;

  useCatalogStatus.setState({ [category]: "loading" });
  const requests = [loadShopifyCategory(category)];
  if (category === "pillow") requests.push(loadCustomPillows());
  const results = await Promise.allSettled(requests);
  const failed = results.some((result) => result.status === "rejected");
  useCatalogStatus.setState({ [category]: failed ? "error" : "complete" });
}

import { mapShopifyProductToPillowItem, type PillowItem } from "@/lib/types";

const PRODUCT_FIELDS = `
id
title
handle
tags
onlineStoreUrl
pattern: metafield(namespace: "custom", key: "pattern") {
  value
}
colour: metafield(namespace: "custom", key: "colour") {
  value
}
FabricMaterial: metafield(namespace: "custom", key: "fabric_material") {
  value
}
transparentImage: metafield(namespace: "custom", key: "transparent_image") {
  reference {
    ... on MediaImage {
      image {
        url(transform: { maxWidth: 500 })
      }
    }
  }
}
featuredImage {
  url
  thumbnailUrl: url(transform: { maxWidth: 64, maxHeight: 64 })
}
variants(first: 10) {
  nodes {
    id
    title
  }
}
`;

export const SHOPIFY_GRAPHQL_PRODUCTS_QUERY = `
  query GetProducts($first: Int!, $after: String, $query: String = "status:active") {
    products(first: $first, after: $after, query: $query, sortKey: TITLE) {
      pageInfo { hasNextPage endCursor }
      nodes { ${PRODUCT_FIELDS} }
    }
  }
`;

const SHOPIFY_PRODUCTS_BY_ID_QUERY = `
  query GetProductsById($ids: [ID!]!) {
    nodes(ids: $ids) {
      ... on Product { ${PRODUCT_FIELDS} }
    }
  }
`;

export const SHOPIFY_RECOMMENDATIONS_QUERY = `
  query GetProductRecommendations($productId: ID!, $intent: ProductRecommendationIntent = RELATED) {
    productRecommendations(productId: $productId, intent: $intent) {
      id
      title
      handle
      availableForSale
      onlineStoreUrl
      transparentImage: metafield(namespace: "custom", key: "transparent_image") {
        reference {
          ... on MediaImage {
            image {
              url
              altText
            }
          }
        }
      }
      featuredImage {
        url
        altText
      }
      variants(first: 5) {
        nodes {
          id
          title
          availableForSale
        }
      }
    }
  }
`;

export async function shopifyFetch<T = any>(
  query: string,
  variables: Record<string, unknown> = {},
  signal: AbortSignal = AbortSignal.timeout(15_000),
): Promise<T> {
  const domain = process.env.NEXT_PUBLIC_SHOPIFY_STORE_DOMAIN || "";
  const token = process.env.NEXT_PUBLIC_SHOPIFY_STOREFRONT_ACCESS_TOKEN || "";

  if (!domain || !token) {
    throw new Error("Shopify Storefront API is not configured.");
  }

  const endpoint = `https://${domain}/api/2026-07/graphql.json`;

  const res = await fetch(endpoint, {
    method: "POST",
    signal,
    headers: {
      "Content-Type": "application/json",
      "X-Shopify-Storefront-Access-Token": token,
    },
    body: JSON.stringify({ query, variables }),
  });

  if (!res.ok) {
    throw new Error(
      `Shopify Storefront API error: ${res.status} ${res.statusText}`,
    );
  }

  const json = await res.json();
  if (json.errors) {
    console.log("Shopify GraphQL errors:", json);
    throw new Error(`Shopify GraphQL error: ${JSON.stringify(json.errors)}`);
  }

  return json.data;
}

type ProductPage = {
  nodes: Parameters<typeof mapShopifyProductToPillowItem>[0][];
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
};

export async function fetchShopifyProductPage(
  query: string,
  after: string | null,
  first: number,
): Promise<ProductPage> {
  const data = await shopifyFetch<{ products: ProductPage }>(
    SHOPIFY_GRAPHQL_PRODUCTS_QUERY,
    { first, query, after },
  );
  if (data.products.pageInfo.hasNextPage &&
      (!data.products.pageInfo.endCursor || data.products.pageInfo.endCursor === after)) {
    throw new Error("Shopify returned an invalid product cursor.");
  }
  return data.products;
}

export async function fetchShopifyProductsById(
  ids: string[],
  signal: AbortSignal,
): Promise<PillowItem[]> {
  const products: PillowItem[] = [];
  for (let index = 0; index < ids.length; index += 50) {
    const data = await shopifyFetch<{ nodes: (ProductPage["nodes"][number] | null)[] }>(
      SHOPIFY_PRODUCTS_BY_ID_QUERY,
      { ids: ids.slice(index, index + 50).map((id) => `gid://shopify/Product/${id}`) },
      AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
    );
    products.push(...data.nodes.filter((product) => product?.id).map(mapShopifyProductToPillowItem));
  }
  return products;
}

/**
 * Fetches a single product from Shopify by its ID or GID string using shopifyFetch.
 */
export async function fetchShopifyProductById(id: string): Promise<any | null> {
  if (!id || !id.trim()) return null;

  // 1. Extract purely the numeric ID (e.g., "gid://shopify/Product/8123456789" -> "8123456789")
  const numericId = id.replace(/[^0-9]/g, "");
  if (!numericId) return null;

  try {
    // 2. Query Shopify products filtering specifically by numeric ID
    const data: any = await shopifyFetch(SHOPIFY_GRAPHQL_PRODUCTS_QUERY, {
      first: 1,
      query: `id:${numericId}`,
    });

    const products = data?.products?.nodes || [];
    return products[0] || null;
  } catch (err) {
    console.error(`Error fetching Shopify product by ID (${id}):`, err);
    return null;
  }
}

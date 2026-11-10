
"use client";

import MainContent from "@/components/canvas/maincontent";
import Header from "@/components/header/header";
import SubHeader from "@/components/subheader/subheader";
import { useRef, useEffect, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import {
  CanvasRefActions,
  mapShopifyProductToPillowItem,
  PillowItem,
} from "@/lib/types";
import { fetchAllShopifyProducts } from "@/lib/shopify/client";
import useMoodboardStore from "@/lib/store/moodboardstore";

type MoodboardWindow = Window & {
  __moodboardInitialized?: boolean;
};

const wait = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

function HomeContent() {
  const canvasRef = useRef<CanvasRefActions>(null);
  const searchParams = useSearchParams();

  // Support both single and multiple product parameters.
  const productId = searchParams.get("product_id");
  const productIdsParam = searchParams.get("product_ids");

  // Normalize Shopify product IDs into GIDs.
  const productIds = Array.from(
    new Set(
      [
        ...(productIdsParam ? productIdsParam.split(",") : []),
        ...(productId ? [productId] : []),
      ]
        .map((id) => id.trim())
        .filter(Boolean)
        .map((id) => {
          const numericId = id.replace(/[^0-9]/g, "");

          return numericId
            ? `gid://shopify/Product/${numericId}`
            : "";
        })
        .filter(Boolean)
    )
  );

  const productIdsKey = productIds.join(",");

  // Prevent duplicate processing in React Strict Mode.
  const hasProcessed = useRef(false);

  const setallPillowData = useMoodboardStore(
    (state) => state.setallPillowData
  );

  useEffect(() => {
    if (productIds.length === 0 || hasProcessed.current) {
      return;
    }

    hasProcessed.current = true;

    // Do not publish an incomplete canvas.
    (window as MoodboardWindow).__moodboardInitialized = false;

    const markInitialized = () => {
      (window as MoodboardWindow).__moodboardInitialized = true;

      window.dispatchEvent(
        new Event("moodboard-initialized")
      );

      console.log(
        "[Moodboard] Initialization completed. Canvas sync enabled."
      );
    };

    const fetchAndSelectProducts = async () => {
      try {
        // Start with products already in the Zustand store.
        const existingProducts =
          useMoodboardStore.getState().allPillowData;

        const productMap = new Map<string, PillowItem>(
          existingProducts.map((product) => [
            product.id,
            product,
          ])
        );

        // Fetch products not already loaded.
        await Promise.all(
          productIds.map(async (gid) => {
            if (productMap.has(gid)) return;

            try {
              const numericId = gid.replace(/[^0-9]/g, "");

              const products = await fetchAllShopifyProducts(
                `id:${numericId}`
              );

              if (products && products.length > 0) {
                const mappedProduct =
                  mapShopifyProductToPillowItem(products[0]);

                mappedProduct.id = gid;

                productMap.set(gid, mappedProduct);
              } else {
                console.warn(
                  `[Moodboard] Product not found: ${gid}`
                );
              }
            } catch (error) {
              console.error(
                `[Moodboard] Failed to fetch product ${gid}:`,
                error
              );
            }
          })
        );

        // Merge loaded products into the store.
        const allProducts = Array.from(
          productMap.values()
        );

        setallPillowData(allProducts);

        // Preserve URL product order.
        const resolvedProducts = productIds
          .map((gid) => productMap.get(gid))
          .filter(
            (product): product is PillowItem =>
              product !== undefined
          );

        // If any requested product failed, do not initialize
        // synchronization with an incomplete canvas.
        if (resolvedProducts.length !== productIds.length) {
          console.error(
            "[Moodboard] Some requested products could not be loaded. " +
            "Wishlist synchronization remains disabled."
          );
          return;
        }

        // Add products to favorites and gallery selection.
        for (const product of resolvedProducts) {
          const state = useMoodboardStore.getState();

          if (!state.favoritePillows.includes(product.id)) {
            state.setFavoritePillows([
              ...state.favoritePillows,
              product.id,
            ]);
          }

          const activeMoodboard = state.moodboards.find(
            (moodboard) =>
              moodboard.id === state.activeMoodboardId
          );

          if (
            activeMoodboard &&
            !activeMoodboard.selectedGalleryItems.includes(
              product.id
            )
          ) {
            state.setSelectedGalleryItems([
              ...activeMoodboard.selectedGalleryItems,
              product.id,
            ]);
          }
        }

        // Wait for the Canvas component to be available.
        let canvasReady = false;

        for (let attempt = 0; attempt < 50; attempt++) {
          if (
            canvasRef.current &&
            document.getElementById("canvasDiv")
          ) {
            canvasReady = true;
            break;
          }

          await wait(100);
        }

        if (!canvasReady) {
          console.error(
            "[Moodboard] Canvas was not ready. " +
            "Wishlist synchronization remains disabled."
          );
          return;
        }

        // Add products sequentially to preserve spacing
        // and avoid batched canvas updates.
        for (const [index, product] of resolvedProducts.entries()) {
          if (index > 0) {
            await wait(150);
          }

          const canvasElement =
            document.getElementById("canvasDiv");

          const canvasActions = canvasRef.current;

          if (!canvasElement || !canvasActions) {
            console.error(
              "[Moodboard] Canvas became unavailable."
            );
            return;
          }

          const rect =
            canvasElement.getBoundingClientRect();

          // Extract dimensions from product name.
          const sizeMatch = (product.name || "").match(
            /(\d+)\s*x\s*(\d+)/i
          );

          let itemWidth = 100;
          let itemHeight = 100;

          if (sizeMatch) {
            itemWidth =
              parseInt(sizeMatch[1], 10) * 10;

            itemHeight =
              parseInt(sizeMatch[2], 10) * 10;
          }

          // Three-column grid with 40px spacing.
          const gap = 40;
          const col = index % 3;
          const row = Math.floor(index / 3);

          const targetX =
            50 + col * (itemWidth + gap);

          const targetY =
            50 + row * (itemHeight + gap);

          const dropPosition = {
            x: rect.left + targetX + itemWidth / 2,
            y: rect.top + targetY + itemHeight / 2,
          };

          // Preserve Shopify product ID on canvas items.
          canvasActions.addImageToCanvas(
            {
              productId: product.id,
              image: product.image_url,
              transparentImageUrl:
                product.transparent_image_url,
              title: product.name,
              url: product.pillow_url,
              withInsertID: product.with_insert_id,
              withoutInsertID: product.cover_only_id,
            },
            dropPosition
          );
        }

        // Verify every requested product is on the active canvas.
        // The store records each image synchronously.
        const state = useMoodboardStore.getState();

        const activeMoodboard = state.moodboards.find(
          (board) => board.id === state.activeMoodboardId
        );

        const canvasProductIds = new Set(
          (activeMoodboard?.canvasImages || [])
            .map((image) => image.productId)
            .filter(Boolean)
        );

        const allProductsAdded = productIds.every(
          (id) => canvasProductIds.has(id)
        );

        if (!allProductsAdded) {
          console.error(
            "[Moodboard] Canvas verification failed. " +
            "Wishlist synchronization remains disabled."
          );
          return;
        }

        // All requested products are now present.
        markInitialized();
      } catch (error) {
        console.error(
          "[Moodboard] Failed to initialize products:",
          error
        );
      }
    };

    void fetchAndSelectProducts();
  }, [productIdsKey, setallPillowData]);

  const hasProductParameters = productIds.length > 0;

  return (
    <div className="flex h-screen w-screen flex-col">
      {/* Hide header when URL products are provided. */}
      {!hasProductParameters && <Header />}

      <SubHeader />

      <MainContent ref={canvasRef} />
    </div>
  );
}

export default function Page() {
  return (
    <Suspense
      fallback={
        <div className="flex h-screen w-screen items-center justify-center text-sm text-muted-foreground">
          Loading...
        </div>
      }
    >
      <HomeContent />
    </Suspense>
  );
}

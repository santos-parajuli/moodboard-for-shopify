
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

type WishlistProductsMessage = {
  type: "MOODBOARD_WISHLIST_PRODUCTS";
  wishlistId: string;
  productIds: string[];
};

const SHOPIFY_ORIGIN =
  "https://tli-cad-dev2026.myshopify.com";

const wait = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

function normalizeProductId(value: unknown): string {
  const match = String(value ?? "").match(/(\d+)$/);
  return match ? match[1] : "";
}

function HomeContent() {
  const canvasRef = useRef<CanvasRefActions>(null);
  const searchParams = useSearchParams();

  const wishlistId = searchParams.get("wishlist_id");
  const parentOrigin = searchParams.get("parent_origin");

  const setallPillowData = useMoodboardStore(
    (state) => state.setallPillowData
  );

  useEffect(() => {
    if (!wishlistId) return;

    const moodboardWindow = window as MoodboardWindow;
    moodboardWindow.__moodboardInitialized = false;

    // Only communicate with our Shopify store.
    if (
      parentOrigin !== SHOPIFY_ORIGIN ||
      window.parent === window
    ) {
      console.error(
        "[Moodboard] Invalid or missing Shopify parent origin."
      );
      return;
    }

    let cancelled = false;
    let processing = false;
    let initialized = false;

    const markInitialized = () => {
      if (cancelled) return;

      initialized = true;
      moodboardWindow.__moodboardInitialized = true;

      window.dispatchEvent(
        new Event("moodboard-initialized")
      );

      console.log(
        "[Moodboard] Wishlist initialization completed."
      );
    };

    const reconcileWishlist = async (
      incomingProductIds: string[]
    ) => {
      if (processing || cancelled || initialized) return;

      processing = true;

      try {
        const productIds = [
          ...new Set(
            incomingProductIds
              .map(normalizeProductId)
              .filter(Boolean)
          ),
        ];

        console.log(
          "[Moodboard] Received wishlist products:",
          productIds
        );

        const state = useMoodboardStore.getState();

        const productMap = new Map<string, PillowItem>(
          state.allPillowData.map((product) => [
            product.id,
            product,
          ])
        );

        // Load any products not already available.
        await Promise.all(
          productIds.map(async (numericId) => {
            const gid =
              `gid://shopify/Product/${numericId}`;

            if (productMap.has(gid)) return;

            const products = await fetchAllShopifyProducts(
              `id:${numericId}`
            );

            if (!products || products.length === 0) {
              throw new Error(
                `Product not found: ${numericId}`
              );
            }

            const product =
              mapShopifyProductToPillowItem(products[0]);

            product.id = gid;
            productMap.set(gid, product);
          })
        );

        if (cancelled) return;

        setallPillowData(
          Array.from(productMap.values())
        );

        const resolvedProducts = productIds.map(
          (numericId) => {
            const gid =
              `gid://shopify/Product/${numericId}`;

            return productMap.get(gid);
          }
        );

        if (resolvedProducts.some((product) => !product)) {
          throw new Error(
            "Some wishlist products could not be resolved."
          );
        }

        // Wait for canvas actions and DOM.
        let canvasReady = false;

        for (let attempt = 0; attempt < 50; attempt++) {
          if (cancelled) return;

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
          throw new Error("Canvas was not ready.");
        }

        // Only add products that are not already on the canvas.
        let addedCount = 0;

        for (const product of resolvedProducts) {
          if (cancelled || !product) return;

          const currentState =
            useMoodboardStore.getState();

          const activeBoard =
            currentState.moodboards.find(
              (board) =>
                board.id === currentState.activeMoodboardId
            );

          if (!activeBoard) {
            throw new Error(
              "No active moodboard found."
            );
          }

          const alreadyOnCanvas =
            activeBoard.canvasImages.some(
              (image) =>
                normalizeProductId(image.productId) ===
                normalizeProductId(product.id)
            );

          // Preserve existing images and their positions.
          if (alreadyOnCanvas) continue;

          if (
            !currentState.favoritePillows.includes(
              product.id
            )
          ) {
            currentState.setFavoritePillows([
              ...currentState.favoritePillows,
              product.id,
            ]);
          }

          if (
            !activeBoard.selectedGalleryItems.includes(
              product.id
            )
          ) {
            currentState.setSelectedGalleryItems([
              ...activeBoard.selectedGalleryItems,
              product.id,
            ]);
          }

          const canvasElement =
            document.getElementById("canvasDiv");

          if (!canvasElement || !canvasRef.current) {
            throw new Error(
              "Canvas became unavailable."
            );
          }

          const rect =
            canvasElement.getBoundingClientRect();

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

          const gap = 40;
          const col = addedCount % 3;
          const row = Math.floor(addedCount / 3);

          const targetX =
            50 + col * (itemWidth + gap);

          const targetY =
            50 + row * (itemHeight + gap);

          canvasRef.current.addImageToCanvas(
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
            {
              x: rect.left + targetX + itemWidth / 2,
              y: rect.top + targetY + itemHeight / 2,
            }
          );

          addedCount++;
          await wait(150);
        }

        if (cancelled) return;

        // Verify the wishlist products are on the canvas.
        const finalState =
          useMoodboardStore.getState();

        const finalBoard =
          finalState.moodboards.find(
            (board) =>
              board.id === finalState.activeMoodboardId
          );

        if (!finalBoard) {
          throw new Error(
            "Active moodboard disappeared."
          );
        }

        const canvasIds = new Set(
          finalBoard.canvasImages
            .map((image) =>
              normalizeProductId(image.productId)
            )
            .filter(Boolean)
        );

        const allPresent = productIds.every(
          (id) => canvasIds.has(id)
        );

        if (!allPresent) {
          throw new Error(
            "Canvas verification failed."
          );
        }

        // Step 3 currently preserves existing items.
        // Removal of outdated canvas products will be
        // implemented with the store's removal action next.
        markInitialized();

        console.log(
          "[Moodboard] Added missing wishlist products:",
          addedCount
        );
      } catch (error) {
        console.error(
          "[Moodboard] Wishlist initialization failed:",
          error
        );
      } finally {
        processing = false;
      }
    };

    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== SHOPIFY_ORIGIN) return;
      if (event.source !== window.parent) return;

      const message = event.data as
        | WishlistProductsMessage
        | undefined;

      if (
        !message ||
        message.type !== "MOODBOARD_WISHLIST_PRODUCTS"
      ) {
        return;
      }

      if (String(message.wishlistId) !== wishlistId) {
        return;
      }

      if (!Array.isArray(message.productIds)) {
        return;
      }

      void reconcileWishlist(message.productIds);
    };

    window.addEventListener("message", handleMessage);

    // Announce readiness after registering the listener.
    window.parent.postMessage(
      {
        type: "MOODBOARD_READY",
        wishlistId,
      },
      SHOPIFY_ORIGIN
    );

    console.log(
      "[Moodboard] Requested products for wishlist:",
      wishlistId
    );

    return () => {
      cancelled = true;
      window.removeEventListener(
        "message",
        handleMessage
      );
    };
  }, [wishlistId, parentOrigin, setallPillowData]);

  return (
    <div className="flex h-screen w-screen flex-col">
      {/* Hide header when opened from Project Planner. */}
      {!wishlistId && <Header />}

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

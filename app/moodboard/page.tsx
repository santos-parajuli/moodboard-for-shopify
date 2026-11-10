
"use client";

import MainContent from "@/components/canvas/maincontent";
import Header from "@/components/header/header";
import SubHeader from "@/components/subheader/subheader";
import { useRef, useEffect, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import {
  CanvasImageItem,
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

// Keep existing image objects unchanged so their
// position, size, rotation, and other properties survive.
function reconcileCanvasImages(
  currentImages: CanvasImageItem[],
  wishlistProductIds: string[]
): CanvasImageItem[] {
  const allowedIds = new Set(
    wishlistProductIds
      .map(normalizeProductId)
      .filter(Boolean)
  );

  return currentImages.filter((image) => {
    const productId = normalizeProductId(image.productId);

    // Preserve non-product canvas images.
    if (!productId) return true;

    // Remove products no longer in Project Planner.
    return allowedIds.has(productId);
  });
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
    
      // Tell Shopify that initial wishlist reconciliation
      // has completed successfully.
      window.parent.postMessage(
        {
          type: "MOODBOARD_INITIALIZED",
          wishlistId,
        },
        SHOPIFY_ORIGIN
      );
    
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

        // Fetch missing product information from Shopify.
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
          (numericId) =>
            productMap.get(
              `gid://shopify/Product/${numericId}`
            )
        );

        if (resolvedProducts.some((product) => !product)) {
          throw new Error(
            "Some wishlist products could not be resolved."
          );
        }

        // Wait until Canvas.tsx is mounted.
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

        // Add missing products without modifying existing ones.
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

          if (alreadyOnCanvas) continue;

          // Add missing products to favorites.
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

          // Add missing products to gallery selection.
          const refreshedState =
            useMoodboardStore.getState();

          const refreshedBoard =
            refreshedState.moodboards.find(
              (board) =>
                board.id === refreshedState.activeMoodboardId
            );

          if (
            refreshedBoard &&
            !refreshedBoard.selectedGalleryItems.includes(
              product.id
            )
          ) {
            refreshedState.setSelectedGalleryItems([
              ...refreshedBoard.selectedGalleryItems,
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

        // Remove canvas products absent from the wishlist.
        const latestState =
          useMoodboardStore.getState();

        const latestBoard =
          latestState.moodboards.find(
            (board) =>
              board.id === latestState.activeMoodboardId
          );

        if (!latestBoard) {
          throw new Error(
            "Active moodboard not found."
          );
        }

        const reconciledImages = reconcileCanvasImages(
          latestBoard.canvasImages,
          productIds
        );

        if (
          reconciledImages.length !==
          latestBoard.canvasImages.length
        ) {
          latestState.setCanvasImages(reconciledImages);
        }

        // Verify the final canvas matches the wishlist.
        const verifiedState =
          useMoodboardStore.getState();

        const verifiedBoard =
          verifiedState.moodboards.find(
            (board) =>
              board.id === verifiedState.activeMoodboardId
          );

        if (!verifiedBoard) {
          throw new Error(
            "Canvas verification failed."
          );
        }

        const finalProductIds = new Set(
          verifiedBoard.canvasImages
            .map((image) =>
              normalizeProductId(image.productId)
            )
            .filter(Boolean)
        );

        const expectedProductIds = new Set(productIds);

        const isSynchronized =
          finalProductIds.size === expectedProductIds.size &&
          [...expectedProductIds].every(
            (id) => finalProductIds.has(id)
          );

        if (!isSynchronized) {
          throw new Error(
            "Canvas does not match the selected Project Planner."
          );
        }

        markInitialized();

        console.log(
          "[Moodboard] Wishlist reconciliation completed.",
          {
            wishlistId,
            addedCount,
            productIds,
          }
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

    // Request the latest wishlist from Shopify.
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
      {/* Hide main header when opened from Project Planner. */}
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

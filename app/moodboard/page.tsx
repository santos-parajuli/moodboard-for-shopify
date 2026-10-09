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

function HomeContent() {
  const canvasRef = useRef<CanvasRefActions>(null);
  const searchParams = useSearchParams();
  const productId = searchParams.get("product_id");

  // Prevents React 18 Strict Mode from running the effect twice and adding duplicate items
  const hasProcessed = useRef(false);

  const setallPillowData = useMoodboardStore((state) => state.setallPillowData);

  useEffect(() => {
    if (!productId || hasProcessed.current) return;
    hasProcessed.current = true; // Mark as processed

    // Normalize productId to ensure full GID format
    const formattedGid = productId.startsWith("gid://shopify/Product/")
      ? productId
      : `gid://shopify/Product/${productId.replace(/[^0-9]/g, "")}`;

    console.log("Formatted Product GID from URL:", formattedGid);

    const processProduct = (product: PillowItem) => {
      const state = useMoodboardStore.getState();

      // 1. Add to favoritePillows in Zustand store (for Gallery side panel)
      if (!state.favoritePillows.includes(product.id)) {
        state.setFavoritePillows([...state.favoritePillows, product.id]);
      }

      // 2. Add to active moodboard selectedGalleryItems
      const activeMb = state.moodboards.find(
        (m) => m.id === state.activeMoodboardId,
      );
      if (activeMb && !activeMb.selectedGalleryItems.includes(product.id)) {
        state.setSelectedGalleryItems([
          ...activeMb.selectedGalleryItems,
          product.id,
        ]);
      }

      // 3. Calculate Top Center coordinates of the Canvas
      let dropPosition;
      const canvasEl = document.getElementById("canvasDiv");
      if (canvasEl) {
        const rect = canvasEl.getBoundingClientRect();
        dropPosition = {
          x: rect.left + rect.width / 10, // Horizontal center of the canvas
          y: rect.top + rect.height / 6, // Vertical center of the canvas
        };
      }

      // 4. Add directly to Canvas at the calculated position
      if (canvasRef.current) {
        canvasRef.current.addImageToCanvas(
          {
            image: product.image_url,
            transparentImageUrl: product.transparent_image_url,
            title: product.name,
            url: product.pillow_url,
            withInsertID: product.with_insert_id,
            withoutInsertID: product.cover_only_id,
          },
          dropPosition,
        ); // Passing dropPosition overrides the default Top-Right placement
      }
    };

    const existingProduct = useMoodboardStore
      .getState()
      .allPillowData.find((p) => p.id === formattedGid);

    if (existingProduct) {
      processProduct(existingProduct);
      return;
    }

    // Fetch from Shopify if not found in local store
    const fetchAndSelect = async () => {
      try {
        const numericId = formattedGid.replace(/[^0-9]/g, "");
        const query = `id:${numericId}`;

        const products = await fetchAllShopifyProducts(query);

        if (products && products.length > 0) {
          const mappedProduct = mapShopifyProductToPillowItem(products[0]);
          mappedProduct.id = formattedGid;

          // Merge fetched product into global data store
          const currentData = useMoodboardStore.getState().allPillowData;
          const mergedMap = new Map();
          currentData.forEach((item) => mergedMap.set(item.id, item));
          mergedMap.set(mappedProduct.id, mappedProduct);

          setallPillowData(Array.from(mergedMap.values()));
          processProduct(mappedProduct);
        } else {
          console.warn(`Product with ID ${formattedGid} not found in Shopify.`);
        }
      } catch (error) {
        console.error("Failed to fetch product from Shopify:", error);
      }
    };

    fetchAndSelect();
  }, [productId, setallPillowData]);

  return (
    <div className="flex h-screen w-screen flex-col">
      {/* Hide Header if product_id exists in URL */}
      {!productId && <Header />}
      <SubHeader />
      <MainContent ref={canvasRef} />
    </div>
  );
}

export default function Page() {
  return (
    // Suspense boundary is required by Next.js when using useSearchParams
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

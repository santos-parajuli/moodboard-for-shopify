"use client";

import MainContent from "@/components/canvas/maincontent";
import Header from "@/components/header/header";
import SubHeader from "@/components/subheader/subheader";
import { Button } from "@/components/ui/button";
import { useRef, useEffect, useState, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import type { CanvasImageItem, CanvasRefActions } from "@/lib/types";
import { fetchShopifyProductsById } from "@/lib/shopify/client";
import { normalizeShopifyProductId } from "@/lib/shopify/product-id";
import useMoodboardStore from "@/lib/store/moodboardstore";

const SHOPIFY_ORIGIN = "https://tli-cad-dev2026.myshopify.com";

function getProductIds(images: CanvasImageItem[]) {
  return [...new Set(
    images.map((image) => normalizeShopifyProductId(image.productId)).filter(Boolean),
  )].sort();
}

function HomeContent() {
  const canvasRef = useRef<CanvasRefActions>(null);
  const retryImport = useRef<(() => void) | null>(null);
  const [importFailure, setImportFailure] = useState<{ wishlistId: string; message: string } | null>(null);
  const searchParams = useSearchParams();
  const wishlistId = searchParams.get("wishlist_id");
  const parentOrigin = searchParams.get("parent_origin");
  const importError = parentOrigin !== SHOPIFY_ORIGIN
    ? "Open this moodboard from Shopify Project Planner to load its products."
    : importFailure?.wishlistId === wishlistId ? importFailure?.message : null;

  useEffect(() => {
    if (!wishlistId || parentOrigin !== SHOPIFY_ORIGIN) return;
    const setImportError = (message: string | null) => {
      setImportFailure(message ? { wishlistId, message } : null);
    };
    if (window.parent === window) {
      const timer = setTimeout(() => {
        setImportError("Open this moodboard from Shopify Project Planner to load its products.");
      }, 0);
      return () => clearTimeout(timer);
    }

    const boardId = useMoodboardStore.getState().activeMoodboardId;
    const controller = new AbortController();
    let processing = false;
    let initialized = false;
    let lastProductIds: string[] | undefined;
    let pendingResponse: ReturnType<typeof setTimeout>;
    let lastSignature = "";

    const reconcileWishlist = async (productIds: string[]) => {
      if (processing || initialized || controller.signal.aborted) return;
      processing = true;
      setImportError(null);

      try {
        const state = useMoodboardStore.getState();
        const catalog = new Map(state.allPillowData.map((product) => [product.id, product]));
        const missingIds = productIds.filter((id) => !catalog.has(`gid://shopify/Product/${id}`));
        const fetched = await fetchShopifyProductsById(missingIds, controller.signal);
        if (controller.signal.aborted) return;

        for (const product of fetched) catalog.set(product.id, product);
        state.mergeCatalogProducts(fetched);
        const products = productIds.map((id) => catalog.get(`gid://shopify/Product/${id}`))
          .filter((product) => product !== undefined);
        if (products.length !== productIds.length) {
          setImportError("Some Project Planner products are unavailable. Check the list in Shopify, then retry.");
          return;
        }

        if (!boardId || !canvasRef.current?.importWishlist(boardId, productIds, products)) {
          setImportError("The original moodboard is unavailable. Reopen it from Project Planner.");
          return;
        }

        lastSignature = [...productIds].sort().join(",");
        initialized = true;
        window.parent.postMessage({ type: "MOODBOARD_INITIALIZED", wishlistId }, SHOPIFY_ORIGIN);
      } catch (error) {
        if (!controller.signal.aborted) {
          console.error("Project Planner import failed:", error);
          setImportError("Could not load products from Shopify. Try again.");
        }
      } finally {
        processing = false;
      }
    };

    const requestWishlist = () => {
      clearTimeout(pendingResponse);
      window.parent.postMessage({ type: "MOODBOARD_READY", wishlistId }, SHOPIFY_ORIGIN);
      pendingResponse = setTimeout(() => {
        setImportError("Project Planner did not respond. Try again.");
      }, 10_000);
    };

    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== SHOPIFY_ORIGIN || event.source !== window.parent) return;
      const message = event.data;
      if (message?.type !== "MOODBOARD_WISHLIST_PRODUCTS" ||
          String(message.wishlistId) !== wishlistId ||
          !Array.isArray(message.productIds)) return;

      const normalizedIds = message.productIds.map(normalizeShopifyProductId);
      clearTimeout(pendingResponse);
      if (normalizedIds.some((id: string) => !id)) {
        if (!processing && !initialized) setImportError("Project Planner sent an invalid product list. Try again.");
        return;
      }
      lastProductIds = [...new Set<string>(normalizedIds)];
      void reconcileWishlist(lastProductIds);
    };

    const unsubscribe = useMoodboardStore.subscribe((state, previous) => {
      if (!initialized || state.moodboards === previous.moodboards) return;
      const images = state.moodboards.find((board) => board.id === boardId)?.canvasImages;
      const previousImages = previous.moodboards.find((board) => board.id === boardId)?.canvasImages;
      if (!images || images === previousImages ||
          (images.length === previousImages?.length &&
           images.every((image, index) => image.productId === previousImages[index].productId))) return;

      const productIds = getProductIds(images);
      const signature = productIds.join(",");
      if (signature === lastSignature) return;

      lastSignature = signature;
      window.parent.postMessage(
        { type: "MOODBOARD_CANVAS_CHANGED", wishlistId, initialized: true, productIds },
        SHOPIFY_ORIGIN,
      );
    });

    retryImport.current = () => {
      if (lastProductIds) void reconcileWishlist(lastProductIds);
      else {
        setImportError(null);
        requestWishlist();
      }
    };
    window.addEventListener("message", handleMessage);
    requestWishlist();

    return () => {
      controller.abort();
      clearTimeout(pendingResponse);
      window.removeEventListener("message", handleMessage);
      unsubscribe();
      retryImport.current = null;
    };
  }, [wishlistId, parentOrigin]);

  return (
    <div className="flex h-screen w-screen flex-col">
      {!wishlistId && <Header />}
      {wishlistId && importError && (
        <div role="alert" className="flex items-center gap-3 bg-muted px-4 py-2 text-sm">
          {importError}
          {parentOrigin === SHOPIFY_ORIGIN && (
            <Button variant="outline" size="sm" onClick={() => retryImport.current?.()}>Retry</Button>
          )}
        </div>
      )}
      <SubHeader />
      <MainContent ref={canvasRef} />
    </div>
  );
}

export default function Page() {
  return (
    <Suspense fallback={
      <div className="flex h-screen w-screen items-center justify-center text-sm text-muted-foreground">
        Loading…
      </div>
    }>
      <HomeContent />
    </Suspense>
  );
}

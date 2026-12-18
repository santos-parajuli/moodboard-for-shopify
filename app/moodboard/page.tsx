"use client";
import MainContent from "@/components/canvas/maincontent";
import Header from "@/components/header/header";
import SubHeader from "@/components/subheader/subheader";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { useRef, useEffect, useState, useSyncExternalStore, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import type { CanvasRefActions, Moodboard, PillowItem } from "@/lib/types";
import { fetchShopifyProductsById } from "@/lib/shopify/client";
import { resolveProjectParentOrigin, canvasIdentity, projectKey, projectCategory, type ProjectProduct } from "@/lib/project-bridge";
import useMoodboardStore from "@/lib/store/moodboardstore";
type WishlistProduct = ProjectProduct & { variantSku?: string };
type Snapshot = {
  type: "PROJECT_SNAPSHOT";
  project: string;
  reason: "ready" | "external" | "sync";
  requestId?: string;
  name: string;
  products: WishlistProduct[];
  board?: Moodboard | null;
  errors?: string[];
};
function syncsCanvasQuantity(product: WishlistProduct) {
  const label = product.variantTitle ?? "";
  const sku = (product.variantSku ?? "").split(":").pop()?.trim() ?? "";
  if (/\b(swatch|sample)\b/i.test(label) || /^SWA-/i.test(sku)) return true;
  // The Shopify host keeps planned yardage independent of the number of canvas copies.
  return !(/^F-YAR-/i.test(sku) || /\b(fabrics?|yardage|textiles?)\b/i.test(product.productType + " " + product.title) || /\b(yards?|yds?)\b/i.test(label));
}
function ProjectContent({ project, parentOrigin, onUseStandalone }: {
  project: string;
  parentOrigin: string;
  onUseStandalone: () => void;
}) {
  const canvasRef = useRef<CanvasRefActions>(null);
  const retryRef = useRef<(() => void) | null>(null);
  const [message, setMessage] = useState("Connecting to Project Planner…");
  const [locked, setLocked] = useState(true);
  const [canRetry, setCanRetry] = useState(false);
  useEffect(() => {
    const boardId = "project:" + project;
    const controller = new AbortController();
    let initialized = false;
    let applying = false;
    let pending = "";
    let baseline = new Map<string, WishlistProduct>();
    let lastUpdateState = "";
    let work = Promise.resolve();
    let responseTimer: ReturnType<typeof setTimeout> | undefined;
    let saveTimer: ReturnType<typeof setTimeout> | undefined;
    let lastLayout = "";
    let renderFrame = 0;
    let renderAnnounced = false;
    const post = (type: string, data: Record<string, unknown> = {}) => {
      if (!controller.signal.aborted) window.parent.postMessage({ type, project, ...data }, parentOrigin);
    };
    const board = () => useMoodboardStore.getState().moodboards.find(b => b.id === boardId);
    const wishlistChanges = () => {
      const items = new Map<string, { productId: string; variantId: string; handle?: string; quantity: number }>();
      for (const image of board()?.canvasImages ?? []) {
        const identity = canvasIdentity(image);
        if (!identity) continue;
        const key = projectKey(identity.productId, identity.variantId);
        const existing = items.get(key);
        if (existing) existing.quantity++;
        else items.set(key, { ...identity, quantity: 1 });
      }
      const add = [];
      const quantities = [];
      for (const [key, { quantity, ...item }] of items) {
        const saved = baseline.get(key);
        if (!saved) add.push(item);
        if (!saved || (syncsCanvasQuantity(saved) && quantity !== saved.quantity)) {
          quantities.push({ productId: item.productId, variantId: item.variantId, quantity });
        }
      }
      const remove = [...baseline].filter(([key]) => !items.has(key)).map(([, item]) => ({ productId: item.productId, variantId: item.variantId }));
      return { add, remove, quantities, dirty: Boolean(add.length || remove.length || quantities.length) };
    };
    const reportUpdateState = (force = false) => {
      const busy = Boolean(pending);
      const dirty = initialized && wishlistChanges().dirty;
      const signature = String(busy) + ":" + String(dirty);
      if (!force && signature === lastUpdateState) return;
      lastUpdateState = signature;
      post("PROJECT_UPDATE_STATE", { busy, dirty });
    };
    const showError = (text: string) => {
      pending = "";
      clearTimeout(responseTimer);
      reportUpdateState();
      if (initialized) {
        toast.error(text);
        return;
      }
      setLocked(true);
      setCanRetry(true);
      setMessage(text);
      if (!renderAnnounced) {
        cancelAnimationFrame(renderFrame);
        post("PROJECT_RENDER_ERROR", { message: text });
      }
    };
    const wait = () => {
      clearTimeout(responseTimer);
      responseTimer = setTimeout(() => showError(pending ? "Wishlist update timed out. Try Update wishlist again." : "Project Planner did not respond. Reload the project to try again."), 60000);
    };
    const request = () => {
      pending = "";
      setCanRetry(false);
      setLocked(true);
      setMessage("Loading project…");
      post("PROJECT_READY");
      wait();
    };
    retryRef.current = request;
    const save = () => {
      clearTimeout(saveTimer);
      const b = board();
      if (!b || !initialized || applying || controller.signal.aborted) return;
      const layout = {
        ...b,
        selectedGalleryItems: useMoodboardStore.getState().favoritePillows,
        canvasImages: b.canvasImages.map(image => ({ ...image, isProcessing: false })),
      };
      try {
        const signature = JSON.stringify(layout);
        if (signature === lastLayout) return;
        lastLayout = signature;
        post("PROJECT_SAVE", { board: layout });
      } catch {
        toast.error("This layout contains data that could not be saved.");
      }
    };
    const updateWishlist = () => {
      if (!initialized || applying || pending || controller.signal.aborted) return;
      const { dirty, add, remove, quantities } = wishlistChanges();
      if (!dirty) {
        reportUpdateState(true);
        return;
      }
      save();
      pending = crypto.randomUUID();
      reportUpdateState();
      post("PROJECT_SYNC", { requestId: pending, add, remove, quantities });
      wait();
    };
    const hydrate = async (products: ProjectProduct[]) => {
      const state = useMoodboardStore.getState();
      const catalog = new Map(state.allPillowData.map(p => [p.id, p]));
      const ids = [...new Set(products.map(p => p.productId))].filter(id => !catalog.has("gid://shopify/Product/" + id));
      if (ids.length) {
        try {
          const fetched = await fetchShopifyProductsById(ids, controller.signal);
          for (const p of fetched) catalog.set(p.id, p);
        } catch (error) {
          if (!controller.signal.aborted) console.warn("Optional catalog enrichment failed:", error);
        }
      }
      const prepared = products.map(p => {
        const existing = catalog.get("gid://shopify/Product/" + p.productId);
        return { ...p, image: p.image || existing?.image_url || "", transparentImageUrl: existing?.transparent_image_url };
      });
      const gallery: PillowItem[] = [];
      const seen = new Set<string>();
      for (const p of prepared) {
        if (seen.has(p.productId)) continue;
        seen.add(p.productId);
        const gid = "gid://shopify/Product/" + p.productId;
        const existing = catalog.get(gid);
        gallery.push({
          ...existing,
          id: gid, name: p.title, image_url: p.image || existing?.image_url || "/Placeholder.svg",
          transparent_image_url: p.transparentImageUrl, pillow_url: p.url || existing?.pillow_url || "",
          with_insert_id: existing?.with_insert_id || (p.variantId ? "gid://shopify/ProductVariant/" + p.variantId : undefined),
          cover_only_id: existing?.cover_only_id, is_online: existing?.is_online ?? true,
          category: p.productType ? projectCategory(p) : existing?.category || projectCategory(p),
        });
      }
      return { prepared, gallery };
    };
    const apply = async (snapshot: Snapshot) => {
      if (controller.signal.aborted) return;
      const incoming = new Map(snapshot.products.map(product => [projectKey(product.productId, product.variantId), product]));
      if (snapshot.reason === "sync") {
        if (!pending || snapshot.requestId !== pending) return;
        clearTimeout(responseTimer);
        pending = "";
        baseline = incoming;
        reportUpdateState();
        if (snapshot.errors?.length) toast.error(snapshot.errors.join(" "));
        else toast.success("Wishlist updated.");
        return;
      }
      if (initialized) {
        if (snapshot.reason !== "external" || pending) return;
        // Only import new wishlist activity while the current canvas is being edited.
        const additions = [...incoming].filter(([key, product]) =>
          product.quantity > (baseline.get(key)?.quantity ?? 0),
        ).map(([, product]) => product);
        if (additions.length) {
          applying = true;
          try {
            const { prepared, gallery } = await hydrate(additions);
            if (controller.signal.aborted) return;
            if (!canvasRef.current?.importWishlist(boardId, prepared)) {
              throw new Error("The canvas could not import new wishlist products.");
            }
            useMoodboardStore.getState().mergeCatalogProducts(gallery);
          } finally {
            applying = false;
            save();
          }
        }
        baseline = incoming;
        reportUpdateState();
        return;
      }
      if (snapshot.reason !== "ready") return;
      applying = true;
      clearTimeout(responseTimer);
      setCanRetry(false);
      try {
        const { prepared, gallery } = await hydrate([...incoming.values()]);
        if (controller.signal.aborted) return;
        const state = useMoodboardStore.getState();
        const saved = snapshot.board?.id === boardId ? snapshot.board : null;
        const restored: Moodboard = saved ? { ...saved, name: snapshot.name, canvasImages: saved.canvasImages.map(image => ({ ...image, isProcessing: false })) } : {
          id: boardId, name: snapshot.name, canvasImages: [], canvasTexts: [], selectedGalleryItems: [], selectedComboboxItem: "",
        };
        state.setLoadedMoodboards([restored], boardId);
        if (saved) {
          const known = new Set(gallery.map(product => product.id));
          for (const image of restored.canvasImages) {
            const identity = canvasIdentity(image);
            if (!identity) continue;
            const id = "gid://shopify/Product/" + identity.productId;
            if (known.has(id)) continue;
            known.add(id);
            gallery.push({
              id, name: image.alt || "Saved product", image_url: image.originalSrc || image.src,
              transparent_image_url: image.transparentImageUrl, pillow_url: image.pillowUrl || "",
              with_insert_id: image.withInsertID || undefined, cover_only_id: image.withoutInsertID || undefined,
              is_online: true,
            });
          }
        }
        state.mergeCatalogProducts(gallery);
        const favorites = saved ? restored.selectedGalleryItems : gallery.map(product => product.id);
        state.setFavoritePillows(favorites);
        state.setMoodboardState({ selectedGalleryItems: favorites });
        if (!canvasRef.current?.importWishlist(boardId, prepared)) {
          throw new Error("The canvas could not import all saved products. Retry.");
        }
        baseline = incoming;
        initialized = true;
        reportUpdateState();
        if (snapshot.errors?.length) toast.error(snapshot.errors.join(" "));
        setMessage("");
        setLocked(false);
        cancelAnimationFrame(renderFrame);
        renderFrame = requestAnimationFrame(() => {
          renderFrame = requestAnimationFrame(() => {
            if (controller.signal.aborted) return;
            renderAnnounced = true;
            post("PROJECT_RENDERED");
          });
        });
      } catch (error) {
        if (!controller.signal.aborted) showError(error instanceof Error ? error.message : "Unable to import project.");
      } finally {
        applying = false;
        save();
      }
    };
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== parentOrigin || event.source !== window.parent || event.data?.project !== project) return;
      const m = event.data;
      if (m.type === "PROJECT_UPDATE_WISHLIST") {
        work = work.then(updateWishlist).catch(error => showError(String(error)));
      } else if (m.type === "PROJECT_SNAPSHOT" && Array.isArray(m.products)) {
        work = work.then(() => apply(m as Snapshot)).catch(error => showError(String(error)));
      } else if (m.type === "PROJECT_ERROR") {
        showError(String(m.message || "Project Planner could not complete the request."));
      } else if (m.type === "PROJECT_SAVE_ERROR") {
        lastLayout = "";
        toast.error(String(m.message || "Layout storage is unavailable."));
      }
    };
    const unsubscribe = useMoodboardStore.subscribe((state, previous) => {
      if (!initialized || applying || controller.signal.aborted) return;
      const current = state.moodboards.find(b => b.id === boardId);
      const before = previous.moodboards.find(b => b.id === boardId);
      if (!current || (current === before && state.favoritePillows === previous.favoritePillows)) return;
      if (current.canvasImages !== before?.canvasImages) reportUpdateState();
      clearTimeout(saveTimer);
      saveTimer = setTimeout(save, 120);
    });
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") save();
    };
    window.addEventListener("message", onMessage);
    window.addEventListener("pagehide", save);
    document.addEventListener("visibilitychange", onVisibilityChange);
    request();
    return () => {
      controller.abort();
      cancelAnimationFrame(renderFrame);
      clearTimeout(responseTimer);
      clearTimeout(saveTimer);
      window.removeEventListener("message", onMessage);
      window.removeEventListener("pagehide", save);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      unsubscribe();
      retryRef.current = null;
    };
  }, [project, parentOrigin]);
  return (
    <div className="relative flex h-dvh w-full flex-col overflow-hidden bg-white">
      {(message || canRetry) && (
        <div className="absolute inset-x-0 top-0 z-10 flex min-h-12 items-center justify-between gap-3 border-b bg-white px-4 py-2 text-sm" role={canRetry ? "alert" : "status"}>
          {message && <p className="text-xs text-muted-foreground">{message}</p>}
          <div className="flex shrink-0 gap-2">
            {canRetry && <Button variant="outline" size="sm" onClick={() => retryRef.current?.()}>Reload project</Button>}
            {locked && <Button variant="ghost" size="sm" onClick={onUseStandalone}>Use without sync</Button>}
          </div>
        </div>
      )}
      <div className="flex min-h-0 flex-1 flex-col" inert={locked} aria-busy={locked}>
        <SubHeader />
        <MainContent ref={canvasRef} />
      </div>
    </div>
  );
}
function subscribeToParentOrigin() {
  return () => {};
}
function getServerParentOrigin() {
  return "";
}
function HomeContent() {
  const params = useSearchParams();
  const project = params.get("project") || params.get("wishlist_id");
  const requestedOrigin = params.get("parent_origin") || "";
  const parentOrigin = useSyncExternalStore(
    subscribeToParentOrigin,
    () => resolveProjectParentOrigin(window.parent !== window, requestedOrigin, document.referrer),
    getServerParentOrigin,
  );
  const [skipSyncFor, setSkipSyncFor] = useState<string | null>(null);
  const canvasRef = useRef<CanvasRefActions>(null);
  if (project && /^[-a-zA-Z0-9_]{1,128}$/.test(project) && parentOrigin) {
    const connection = JSON.stringify([project, parentOrigin]);
    if (skipSyncFor !== connection) {
      return <ProjectContent key={connection} project={project} parentOrigin={parentOrigin} onUseStandalone={() => setSkipSyncFor(connection)} />;
    }
  }
  return <div className="flex h-screen w-screen flex-col"><Header /><SubHeader /><MainContent ref={canvasRef} /></div>;
}
export default function Page() {
  return <Suspense fallback={<div className="flex h-screen w-screen items-center justify-center text-sm text-muted-foreground">Loading…</div>}><HomeContent /></Suspense>;
}

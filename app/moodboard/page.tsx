"use client";
import MainContent from "@/components/canvas/maincontent";
import Header from "@/components/header/header";
import SubHeader from "@/components/subheader/subheader";
import { Button } from "@/components/ui/button";
import { useRef, useEffect, useState, useSyncExternalStore, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import type { CanvasImageItem, CanvasRefActions, Moodboard, PillowItem } from "@/lib/types";
import { fetchShopifyProductsById } from "@/lib/shopify/client";
import { resolveProjectParentOrigin, canvasIdentity, canvasMembership, projectKey, projectCategory, type ProjectProduct } from "@/lib/project-bridge";
import useMoodboardStore from "@/lib/store/moodboardstore";
type Snapshot = {
  type: "PROJECT_SNAPSHOT";
  project: string;
  reason: "ready" | "external" | "sync";
  requestId?: string;
  name: string;
  products: ProjectProduct[];
  board?: Moodboard | null;
  errors?: string[];
};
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
    let blocked = false;
    let pending = "";
    let baseline = new Map<string, ProjectProduct>();
    let remembered = new Map<string, CanvasImageItem[]>();
    let work = Promise.resolve();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let responseTimer: ReturnType<typeof setTimeout> | undefined;
    let saveTimer: ReturnType<typeof setTimeout> | undefined;
    let lastLayout = "";
    let renderFrame = 0;
    let renderAnnounced = false;
    const post = (type: string, data: Record<string, unknown> = {}) => {
      if (!controller.signal.aborted) window.parent.postMessage({ type, project, ...data }, parentOrigin);
    };
    const board = () => useMoodboardStore.getState().moodboards.find(b => b.id === boardId);
    const showError = (text: string) => {
      blocked = true;
      pending = "";
      clearTimeout(responseTimer);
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
      responseTimer = setTimeout(() => showError("Project Planner did not respond. Retry to reload the current wishlist."), 60000);
    };
    const request = () => {
      blocked = false;
      pending = "";
      setCanRetry(false);
      setLocked(true);
      setMessage("Loading project…");
      post("PROJECT_READY");
      wait();
    };
    retryRef.current = request;
    const remember = (b: Moodboard) => {
      const next = new Map<string, CanvasImageItem[]>();
      for (const image of b.canvasImages) {
        const identity = canvasIdentity(image);
        if (!identity) continue;
        const key = projectKey(identity.productId, identity.variantId);
        next.set(key, [...(next.get(key) || []), image]);
      }
      remembered = next;
    };
    const save = () => {
      clearTimeout(saveTimer);
      const b = board();
      if (!b || !initialized || applying || pending || blocked) return;
      // The original product source remains usable if background processing was interrupted.
      const layout = { ...b, canvasImages: b.canvasImages.map(i => ({ ...i, isProcessing: false })) };
      try {
        const signature = JSON.stringify(layout);
        if (signature === lastLayout) return;
        lastLayout = signature;
        post("PROJECT_SAVE", { board: layout });
      } catch {
        setMessage("This layout contains data that could not be saved.");
      }
    };
    const flush = () => {
      clearTimeout(timer);
      if (!initialized || applying || pending || blocked || controller.signal.aborted) return;
      const b = board();
      if (!b) return;
      const membership = canvasMembership(b.canvasImages);
      const add = [...membership].filter(([k]) => !baseline.has(k)).map(([, v]) => v);
      const remove = [...baseline].filter(([k]) => !membership.has(k)).map(([, v]) => ({ productId: v.productId, variantId: v.variantId }));
      if (!add.length && !remove.length) {
        remember(b);
        clearTimeout(saveTimer);
        saveTimer = setTimeout(save, 180);
        return;
      }
      pending = crypto.randomUUID();
      setLocked(true);
      setMessage("Synchronizing wishlist…");
      post("PROJECT_SYNC", { requestId: pending, add, remove });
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
      if (snapshot.reason === "sync" && snapshot.requestId !== pending) return;
      if (snapshot.reason === "external") {
        if (pending || blocked) return;
        flush();
        if (pending) return;
      }
      applying = true;
      clearTimeout(responseTimer);
      clearTimeout(timer);
      clearTimeout(saveTimer);
      setLocked(true);
      setCanRetry(false);
      try {
        const { prepared, gallery } = await hydrate(snapshot.products);
        if (controller.signal.aborted) return;
        const state = useMoodboardStore.getState();
        if (!initialized) {
          const saved = snapshot.board?.id === boardId ? snapshot.board : null;
          const restored: Moodboard = saved ? { ...saved, name: snapshot.name, canvasImages: saved.canvasImages.map(i => ({ ...i, isProcessing: false })) } : {
            id: boardId, name: snapshot.name, canvasImages: [], canvasTexts: [], selectedGalleryItems: [], selectedComboboxItem: "",
          };
          state.setLoadedMoodboards([restored], boardId);
          remember(restored);
        }
        const current = board();
        if (!current) throw new Error("The project canvas is unavailable.");
        const incoming = new Set(prepared.map(p => projectKey(p.productId, p.variantId)));
        const existing = canvasMembership(current.canvasImages);
        const restore = [...incoming].filter(k => !existing.has(k)).flatMap(k => remembered.get(k) || []);
        if (restore.length) state.setMoodboardState({ canvasImages: [...current.canvasImages, ...restore] });
        state.mergeCatalogProducts(gallery);
        state.setFavoritePillows(gallery.map(p => p.id));
        state.setMoodboardState({ name: snapshot.name, selectedGalleryItems: gallery.map(p => p.id) });
        if (!canvasRef.current?.importWishlist(boardId, prepared)) throw new Error("The canvas could not import all saved products. Retry.");
        baseline = new Map(prepared.map(p => [projectKey(p.productId, p.variantId), p]));
        pending = "";
        initialized = true;
        blocked = false;
        const updated = board();
        if (updated) remember(updated);
        setMessage(snapshot.errors?.length ? snapshot.errors.join(" ") : "");
        setLocked(false);
        setCanRetry(false);
        if (!renderAnnounced) {
          cancelAnimationFrame(renderFrame);
          renderFrame = requestAnimationFrame(() => {
            renderFrame = requestAnimationFrame(() => {
              if (controller.signal.aborted || blocked) return;
              renderAnnounced = true;
              post("PROJECT_RENDERED");
            });
          });
        }
      } catch (error) {
        if (!controller.signal.aborted) showError(error instanceof Error ? error.message : "Unable to import project.");
      } finally {
        applying = false;
        if (!blocked) save();
      }
    };
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== parentOrigin || event.source !== window.parent || event.data?.project !== project) return;
      const m = event.data;
      if (m.type === "PROJECT_SNAPSHOT" && Array.isArray(m.products)) {
        work = work.then(() => apply(m as Snapshot)).catch(error => showError(String(error)));
      } else if (m.type === "PROJECT_ERROR") {
        showError(String(m.message || "Project Planner could not complete the request."));
      } else if (m.type === "PROJECT_SAVE_ERROR") {
        lastLayout = "";
        setMessage(String(m.message || "Layout storage is unavailable."));
      }
    };
    const unsubscribe = useMoodboardStore.subscribe((state, previous) => {
      if (!initialized || applying || blocked || controller.signal.aborted) return;
      const current = state.moodboards.find(b => b.id === boardId);
      const before = previous.moodboards.find(b => b.id === boardId);
      if (!current || current === before) return;
      clearTimeout(timer);
      timer = setTimeout(flush, 80);
    });
    const pagehide = () => { flush(); save(); };
    window.addEventListener("message", onMessage);
    window.addEventListener("pagehide", pagehide);
    request();
    return () => {
      controller.abort();
      cancelAnimationFrame(renderFrame);
      clearTimeout(timer);
      clearTimeout(responseTimer);
      clearTimeout(saveTimer);
      window.removeEventListener("message", onMessage);
      window.removeEventListener("pagehide", pagehide);
      unsubscribe();
      retryRef.current = null;
    };
  }, [project, parentOrigin]);
  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden">
      {(message || canRetry) && (
        <div className="flex shrink-0 items-center justify-between gap-3 border-b bg-white px-4 py-2 text-sm" role={canRetry || !locked ? "alert" : "status"}>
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

"use client";

import { useState, useEffect, useMemo, useRef, type PointerEvent } from "react";
import { defaultFilter } from "cmdk";
import { Check, ImageOff, Search, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Command,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { loadCatalogCategory, useCatalogStatus, type CatalogCategory } from "@/lib/shopify/catalog";
import useMoodboardStore from "@/lib/store/moodboardstore";

import {
  PillowSelectorProps,
} from "@/lib/types";

function ProductImage({ src, preview = false }: { src: string; preview?: boolean }) {
  const [status, setStatus] = useState<"loading" | "loaded" | "error">("loading");
  return (
    <div
      className={cn(
        "relative overflow-hidden rounded-md",
        preview ? "aspect-square w-full" : "size-8 shrink-0 border bg-muted",
      )}
      aria-busy={status === "loading"}
    >
      {status === "loading" && (
        <Skeleton aria-hidden="true" className="absolute inset-0 motion-reduce:animate-none" />
      )}
      {status === "error" ? (
        <div role="img" aria-label="Image unavailable" className="grid h-full place-items-center text-muted-foreground">
          <ImageOff className={preview ? "size-6" : "size-4"} aria-hidden="true" />
        </div>
      ) : (
        <img
          src={src}
          alt=""
          loading={preview ? "eager" : "lazy"}
          onLoad={() => setStatus("loaded")}
          onError={() => setStatus("error")}
          className={cn(
            "h-full w-full",
            preview ? "object-contain" : "object-cover",
            status === "loading" && "opacity-0",
          )}
        />
      )}
    </div>
  );
}

export function PillowSelector({
  selectedPillows,
  onChange,
  maxSelections,
  showSelectedPillows = true,
}: PillowSelectorProps) {
  const [openPopover, setOpenPopover] = useState(false);
  const [activeCategory, setActiveCategory] = useState<CatalogCategory>("pillow");
  const [search, setSearch] = useState("");
  const [hoveredProduct, setHoveredProduct] = useState<{
    id: string;
    side: "left" | "right";
    width: number;
  } | null>(null);
  const [visibleCount, setVisibleCount] = useState(50);
  const popoverRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const allPillowData = useMoodboardStore((state) => state.allPillowData);
  const filterPatterns = useMoodboardStore((state) => state.filterPatterns);
  const filterColours = useMoodboardStore((state) => state.filterColours);
  const filterMaterials = useMoodboardStore((state) => state.filterMaterials);
  const status = useCatalogStatus((state) => state[activeCategory] ?? "idle");
  const isLoading = status === "idle" || status === "loading";

  const resetResults = () => {
    setHoveredProduct(null);
    setVisibleCount(50);
    listRef.current?.scrollTo({ top: 0 });
  };

  const handleOpenChange = (open: boolean) => {
    setOpenPopover(open);
    setHoveredProduct(null);
    if (open) {
      setActiveCategory("pillow");
      setSearch("");
      resetResults();
    }
  };

  const handleCategoryChange = (category: CatalogCategory) => {
    setActiveCategory(category);
    resetResults();
  };

  useEffect(() => {
    if (openPopover) void loadCatalogCategory(activeCategory);
  }, [openPopover, activeCategory]);

  // Apply category tab filter AND active pattern/colour/material filters
  const filteredProducts = useMemo(() => {
    if (!openPopover) return [];

    const selectedFilters = [filterPatterns, filterColours, filterMaterials];
    return allPillowData
      .filter((item) => {
        if (item.category !== activeCategory) return false;
        const values = [item.pattern, item.colour, item.fabricMaterial];
        return selectedFilters.every((selected, index) =>
          !selected.length || values[index]?.some((value) => selected.includes(value.trim())),
        );
      })
      .map((item) => ({ item, score: search ? defaultFilter(item.name, search) : 1 }))
      .filter(({ score }) => score > 0)
      .sort((a, b) => b.score - a.score)
      .map(({ item }) => item);
  }, [openPopover, allPillowData, activeCategory, filterPatterns, filterColours, filterMaterials, search]);

  const previewProduct = hoveredProduct
    ? filteredProducts.find((product) => product.id === hoveredProduct.id)
    : undefined;

  const handleProductHover = (event: PointerEvent<HTMLDivElement>, id: string) => {
    if (event.pointerType === "touch" || !popoverRef.current) return;
    const bounds = popoverRef.current.getBoundingClientRect();
    const leftSpace = bounds.left;
    const rightSpace = document.documentElement.clientWidth - bounds.right;
    const side = rightSpace >= leftSpace ? "right" : "left";
    const width = Math.min(240, Math.max(leftSpace, rightSpace) - 16);
    setHoveredProduct(width >= 120 ? { id, side, width } : null);
  };

  const isMaxReached =
    maxSelections !== undefined && selectedPillows.length >= maxSelections;

  const handlePillowSelect = (pillowId: string) => {
    const isAlreadySelected = selectedPillows.includes(pillowId);
    if (isAlreadySelected) {
      onChange(selectedPillows.filter((id) => id !== pillowId));
    } else {
      if (isMaxReached) {
        toast.error(
          `Maximum ${maxSelections} items can be selected for this moodboard`,
        );
        return;
      }
      onChange([...selectedPillows, pillowId]);
    }
  };

  return (
    <Popover open={openPopover} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        {/* No longer disabled while loading — opens instantly, content streams in after */}
        <Button
          variant="outline"
          role="combobox"
          aria-expanded={openPopover}
          className="flex h-auto min-h-12 w-full flex-col items-start justify-center gap-2 rounded-xl border-muted-foreground/20 px-3 py-2 text-left font-normal hover:bg-background"
        >
          {showSelectedPillows && selectedPillows.length > 0 && (
            <div className="flex w-full flex-wrap gap-1.5">
              {selectedPillows.map((id) => {
                const matchedPillow = allPillowData.find((p) => p.id === id);
                return (
                  <Badge
                    key={id}
                    variant="secondary"
                    className="gap-1 rounded-md border bg-secondary py-0.5 pr-1 pl-1.5 text-[11px] font-medium text-secondary-foreground"
                  >
                    {matchedPillow?.name || "Item"}
                    <span
                      onClick={(e) => {
                        e.stopPropagation();
                        handlePillowSelect(id);
                      }}
                      className="cursor-pointer rounded-sm p-0.5 hover:bg-muted-foreground/20"
                    >
                      <X className="h-3 w-3" />
                    </span>
                  </Badge>
                );
              })}
            </div>
          )}
          <div className="flex w-full items-center justify-between border-t border-dashed border-transparent pt-0.5 text-xs text-muted-foreground">
            <div className="flex items-center gap-2 text-gray-800">
              <Search className="h-3.5 w-3.5 shrink-0" />
              <span className="font-medium">
                {isMaxReached
                  ? "Maximum selection reached"
                  : "Click here to search / add items..."}
              </span>
            </div>
            <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
              {selectedPillows.length}
              {maxSelections ? `/${maxSelections}` : ""} Chosen
            </span>
          </div>
        </Button>
      </PopoverTrigger>
      <PopoverContent
        ref={popoverRef}
        className="w-[min(calc(100vw-24px),380px)] gap-0 overflow-visible rounded-2xl border p-0 shadow-xl"
        align="start"
      >
        <Command className="min-w-0 rounded-2xl" shouldFilter={false}>
          <CommandInput
            placeholder={`Type name to filter ${
              activeCategory === "pillow"
                ? "pillows"
                : activeCategory === "ottoman"
                  ? "ottomans"
                  : activeCategory === "throw"
                    ? "throws"
                    : activeCategory === "fabric"
                      ? "fabrics"
                      : "hardware"
            } instantly...`}
            className="h-11 text-xs"
            value={search}
            onValueChange={(value) => {
              setSearch(value);
              resetResults();
            }}
          />
          <div className="flex items-center gap-1.5 overflow-hidden border-b px-3 py-2 text-xs">
            <Badge
              onClick={() => handleCategoryChange("pillow")}
              className={cn(
                "cursor-pointer transition-colors select-none",
                activeCategory === "pillow"
                  ? "bg-primary text-primary-foreground"
                  : "bg-secondary text-secondary-foreground hover:bg-secondary/80",
              )}
            >
              Pillows
            </Badge>
            <Badge
              onClick={() => handleCategoryChange("ottoman")}
              className={cn(
                "cursor-pointer transition-colors select-none",
                activeCategory === "ottoman"
                  ? "bg-primary text-primary-foreground"
                  : "bg-secondary text-secondary-foreground hover:bg-secondary/80",
              )}
            >
              Ottomans
            </Badge>
            <Badge
              onClick={() => handleCategoryChange("throw")}
              className={cn(
                "cursor-pointer transition-colors select-none",
                activeCategory === "throw"
                  ? "bg-primary text-primary-foreground"
                  : "bg-secondary text-secondary-foreground hover:bg-secondary/80",
              )}
            >
              Throws
            </Badge>
            <Badge
              onClick={() => handleCategoryChange("fabric")}
              className={cn(
                "cursor-pointer transition-colors select-none",
                activeCategory === "fabric"
                  ? "bg-primary text-primary-foreground"
                  : "bg-secondary text-secondary-foreground hover:bg-secondary/80",
              )}
            >
              Fabrics
            </Badge>
            <Badge
              onClick={() => handleCategoryChange("hardware")}
              className={cn(
                "cursor-pointer transition-colors select-none",
                activeCategory === "hardware"
                  ? "bg-primary text-primary-foreground"
                  : "bg-secondary text-secondary-foreground hover:bg-secondary/80",
              )}
            >
              Hardware
            </Badge>
          </div>
          <CommandList ref={listRef} className="max-h-56">
            {isLoading && !filteredProducts.length ? (
              // Skeleton rows shown instantly while data streams in
              <div className="space-y-1 p-2">
                {Array.from({ length: 6 }).map((_, i) => (
                  <div
                    key={i}
                    className="flex items-center gap-3 rounded-md px-3 py-2"
                  >
                    <Skeleton className="h-8 w-8 shrink-0 rounded-md" />
                    <div className="flex flex-1 flex-col gap-1.5">
                      <Skeleton className="h-3 w-24" />
                      <Skeleton className="h-2 w-14" />
                    </div>
                    <Skeleton className="h-4 w-4 shrink-0 rounded-md" />
                  </div>
                ))}
              </div>
            ) : (
              <>
                {status === "complete" && !filteredProducts.length && (
                  <p className="p-4 text-center text-xs text-muted-foreground">
                    No matching products.
                  </p>
                )}
                <CommandGroup>
                  {filteredProducts.slice(0, visibleCount).map((pillow) => {
                    const isSelected = selectedPillows.includes(pillow.id);
                    const thumbnail = pillow.thumbnail_url || pillow.image_url;
                    return (
                      <CommandItem
                        key={pillow.id}
                        value={pillow.id}
                        onPointerEnter={(event) => handleProductHover(event, pillow.id)}
                        onPointerLeave={() => setHoveredProduct((current) => current?.id === pillow.id ? null : current)}
                        onSelect={() => handlePillowSelect(pillow.id)}
                        className="flex cursor-pointer items-center justify-between px-3 py-2"
                      >
                        <div className="flex items-center gap-3">
                          {thumbnail && <ProductImage key={thumbnail} src={thumbnail} />}
                          <div className="flex flex-col text-left">
                            <span className="text-xs font-medium text-foreground">
                              {pillow.name}
                            </span>
                          </div>
                        </div>
                        <div
                          className={cn(
                            "flex h-4 w-4 shrink-0 items-center justify-center rounded-md border transition-colors",
                            isSelected
                              ? "border-primary bg-primary text-primary-foreground"
                              : "border-muted-foreground/30",
                          )}
                        >
                          {isSelected && (
                            <Check className="h-2.5 w-2.5 stroke-3" />
                          )}
                        </div>
                      </CommandItem>
                    );
                  })}
                </CommandGroup>
                {filteredProducts.length > visibleCount && (
                  <CommandItem value="load-more-products" onSelect={() => setVisibleCount((count) => count + 50)}>
                    Show more products
                  </CommandItem>
                )}
                {isLoading && (
                  <p role="status" className="p-2 text-xs text-muted-foreground">Loading more products…</p>
                )}
                {status === "error" && (
                  <CommandItem value="retry-catalog" onSelect={() => void loadCatalogCategory(activeCategory)}>
                    Product loading failed. Retry
                  </CommandItem>
                )}
              </>
            )}
          </CommandList>
        </Command>
        {hoveredProduct && previewProduct?.image_url && (
          <aside
            className={cn(
              "pointer-events-none absolute top-0 rounded-2xl border bg-popover p-3 shadow-xl",
              hoveredProduct.side === "right" ? "left-full ml-2" : "right-full mr-2",
            )}
            style={{ width: hoveredProduct.width }}
          >
            <figure>
              <ProductImage key={previewProduct.image_url} src={previewProduct.image_url} preview />
              <figcaption className="mt-2 text-center text-xs text-muted-foreground">{previewProduct.name}</figcaption>
            </figure>
          </aside>
        )}
      </PopoverContent>
    </Popover>
  );
}

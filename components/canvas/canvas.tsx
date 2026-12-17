"use client"

import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  useCallback,
} from "react"
import useMoodboardStore from "@/lib/store/moodboardstore"
import { normalizeShopifyProductId } from "@/lib/shopify/product-id"
import { canvasIdentity, projectKey, normalizeVariantId, projectCategory, type ProjectProduct } from "@/lib/project-bridge"
import useCanvasStore from "@/lib/store/canvasStore"
import DraggableImage from "./draggableimage"
import DraggableText from "./draggabletext"
import { VisualCropper } from "./visualcropper"
import { getImageRotation, PIXELS_PER_UNIT, readCustomImageSize, rotateImageClockwise, unrotateCrop } from "@/lib/utils/canvasImageGeometry"
import { toast } from "sonner"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import {
  CanvasImageItem,
  CanvasTextItem,
  DropPosition,
  AddImagePayload,
  CanvasRefActions,
  PillowItem,
} from "@/lib/types"
import {
  downscaleImageForApi,
  autocropTransparentImage,
  removeWhiteBackground,
} from "@/lib/utils/imageOptimizer"

const DEFAULT_INITIAL_CANVAS_IMAGE_SIZE = 100

const EMPTY_IMAGES: CanvasImageItem[] = []
const EMPTY_TEXTS: CanvasTextItem[] = []

function productDimensions(label: string) {
  const size = label.match(/(?<![\d./])(\d+(?:\.\d+)?)\s*["″”]?\s*[x×]\s*(\d+(?:\.\d+)?)(?![\d./])/i)
  if (!size) return
  const first = Number(size[1])
  const second = Number(size[2])
  if (!Number.isFinite(first) || !Number.isFinite(second) || first <= 0 || second <= 0) return
  return { width: Math.max(first, second), height: Math.min(first, second) }
}

function createCanvasImage(item: AddImagePayload, variantTitle = ""): CanvasImageItem | undefined {
  const transparentUrl = item.transparentImageUrl
  const source = transparentUrl || item.image || item.src
  if (!source) return

  const src = source.startsWith("//") ? "https:" + source : source
  const dimensions = productDimensions(item.title || item.alt || "") ?? productDimensions(variantTitle)
  const defaultSize = item.uploadedFromSubheader ? 30 : DEFAULT_INITIAL_CANVAS_IMAGE_SIZE / PIXELS_PER_UNIT
  const hasCustomSize = item.customWidth && item.customHeight
  const width = (hasCustomSize ? Number(item.customWidth) : dimensions?.width ?? defaultSize) * PIXELS_PER_UNIT
  const height = (hasCustomSize ? Number(item.customHeight) : dimensions?.height ?? defaultSize) * PIXELS_PER_UNIT

  return {
    id: crypto.randomUUID?.() ?? `image-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    productId: item.productId,
    src,
    originalSrc: src,
    transparentImageUrl: transparentUrl,
    alt: item.title || item.alt || "Pillow Asset",
    x: 0,
    y: 0,
    originalWidth: width,
    originalHeight: height,
    baseWidth: width,
    baseHeight: height,
    currentWidth: width,
    currentHeight: height,
    pillowUrl: item.url,
    withInsertID: item.withInsertID,
    withoutInsertID: item.withoutInsertID,
    uploadedFromSubheader: Boolean(item.uploadedFromSubheader),
    isProcessing: !item.uploadedFromSubheader,
  }
}

async function prepareCanvasImages(boardId: string, images: CanvasImageItem[]) {
  for (const image of images) {
    try {
      const source = image.transparentImageUrl
        ? image.src
        : await removeWhiteBackground(await downscaleImageForApi(image.src, 500))
      const src = await autocropTransparentImage(source)
      useMoodboardStore.getState().finishCanvasImageProcessing(boardId, image, src)
    } catch (error) {
      console.warn("Canvas image processing failed:", error)
      useMoodboardStore.getState().finishCanvasImageProcessing(boardId, image)
    }
  }
}

const Canvas = forwardRef<CanvasRefActions>((_props, ref) => {
  // Pull states & explicit setters directly matching your global store architecture
  const getMoodboardState = useMoodboardStore(
    (state) => state.getMoodboardState
  )
  const setMoodboardState = useMoodboardStore(
    (state) => state.setMoodboardState
  )
  const selectedItemIds = useMoodboardStore((state) => state.selectedItemIds)
  const setSelectedItemIds = useMoodboardStore(
    (state) => state.setSelectedItemIds
  )
  const clearSelectedItems = useMoodboardStore(
    (state) => state.clearSelectedItems
  )
  const addCanvasImage = useMoodboardStore((state) => state.addCanvasImage)
  const deleteCanvasItem = useMoodboardStore((state) => state.deleteCanvasItem)
  const updateCanvasImage = useMoodboardStore(
    (state) => state.updateCanvasImage
  )
  const updateCanvasText = useMoodboardStore((state) => state.updateCanvasText)
  const addCanvasText = useMoodboardStore((state) => state.addCanvasText)
  const isTextMode = useMoodboardStore((state) => state.isTextMode)
  const setIsTextMode = useMoodboardStore((state) => state.setIsTextMode)
  const groupSelectedItems = useMoodboardStore(
    (state) => state.groupSelectedItems
  )
  const ungroupSelectedItems = useMoodboardStore(
    (state) => state.ungroupSelectedItems
  )
  const undo = useMoodboardStore((state) => state.undo)
  const redo = useMoodboardStore((state) => state.redo)
  const resizingImageId = useMoodboardStore((state) => state.resizingImageId)
  const setResizingImageId = useMoodboardStore(
    (state) => state.setResizingImageId
  )

  const setCanvasRef = useCanvasStore((state) => state.setCanvasRef)

  const activeMoodboard = useMoodboardStore((state) =>
    state.moodboards.find((board) => board.id === state.activeMoodboardId)
  )
  const canvasImages = activeMoodboard?.canvasImages ?? EMPTY_IMAGES
  const canvasTexts = activeMoodboard?.canvasTexts ?? EMPTY_TEXTS
  const canvasRef = useRef<HTMLDivElement>(null)
  const commandRef = useRef<CanvasRefActions>(null)

  // Internal clipboard buffer for copying/pasting canvas elements
  const copiedItemsRef = useRef<{
    images: CanvasImageItem[]
    texts: CanvasTextItem[]
  }>({
    images: [],
    texts: [],
  })

  // Crop state variables
  const [cropItem, setCropItem] = useState<CanvasImageItem | null>(null)
  const [cropLeft, setCropLeft] = useState(0)
  const [cropRight, setCropRight] = useState(0)
  const [cropTop, setCropTop] = useState(0)
  const [cropBottom, setCropBottom] = useState(0)

  const startCrop = (id: string | number) => {
    const item = canvasImages.find((img) => img.id === id)
    if (item) {
      setCropItem(item)
      setCropLeft(0)
      setCropRight(0)
      setCropTop(0)
      setCropBottom(0)
    }
  }

  const applyCrop = () => {
    if (!cropItem) return

    const imageElement = new Image()
    imageElement.crossOrigin = "anonymous"
    imageElement.onerror = () => toast.error("Could not open this image for cropping.")

    imageElement.onload = () => {
      const naturalWidth = imageElement.naturalWidth
      const naturalHeight = imageElement.naturalHeight

      const crop = unrotateCrop({ left: cropLeft, right: cropRight, top: cropTop, bottom: cropBottom }, getImageRotation(cropItem.rotation))
      const x = (crop.left / 100) * naturalWidth
      const y = (crop.top / 100) * naturalHeight
      const width = ((100 - crop.left - crop.right) / 100) * naturalWidth
      const height = ((100 - crop.top - crop.bottom) / 100) * naturalHeight

      const canvas = document.createElement("canvas")
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext("2d")

      if (ctx) {
        ctx.drawImage(imageElement, x, y, width, height, 0, 0, width, height)

        const croppedDataUrl = canvas.toDataURL("image/png")

        const prevWidth = cropItem.currentWidth || 100
        const prevHeight = cropItem.currentHeight || 100
        const newWidth = prevWidth * ((100 - cropLeft - cropRight) / 100)
        const newHeight = prevHeight * ((100 - cropTop - cropBottom) / 100)

        updateCanvasImage(cropItem.id, {
          src: croppedDataUrl,
          dataUrl: croppedDataUrl,
          currentWidth: newWidth,
          currentHeight: newHeight,
          baseWidth: newWidth,
          baseHeight: newHeight,
        })

        toast.success("Image cropped successfully")
      }
      setCropItem(null)
    }
    imageElement.src = cropItem.src
  }

  // Helper to get all element IDs in the same group
  const getGroupMemberIds = (id: number | string): (number | string)[] => {
    const imgItem = canvasImages.find((img) => img.id === id)
    const txtItem = canvasTexts.find((txt) => txt.id === id)
    const groupId = imgItem?.groupId || txtItem?.groupId
    if (!groupId) return [id]

    const imgGroupIds = canvasImages
      .filter((img) => img.groupId === groupId)
      .map((img) => img.id)
    const txtGroupIds = canvasTexts
      .filter((txt) => txt.groupId === groupId)
      .map((txt) => txt.id)
    return [...imgGroupIds, ...txtGroupIds]
  }

  const addImageToCanvas = (
    item: AddImagePayload,
    dropPosition?: DropPosition
  ) => {
    const boardId = useMoodboardStore.getState().activeMoodboardId
    const image = createCanvasImage(item)
    if (!boardId || !image) return
    if (boardId.startsWith("project:") && normalizeShopifyProductId(image.productId)) {
      const existing = useMoodboardStore.getState().getMoodboardState()?.canvasImages.find(i => normalizeShopifyProductId(i.productId) === normalizeShopifyProductId(image.productId))
      image.projectVariantId = existing ? canvasIdentity(existing)?.variantId ?? "" : normalizeVariantId(item.withInsertID || item.withoutInsertID)
    }
    const rect = canvasRef.current?.getBoundingClientRect()
    if (rect) {
      const x = dropPosition ? dropPosition.x - rect.left - image.currentWidth / 2 : rect.width - image.currentWidth - 50
      const y = dropPosition ? dropPosition.y - rect.top - image.currentHeight / 2 : 50
      image.x = Math.max(0, x)
      image.y = Math.max(0, y)
    }

    addCanvasImage(image)
    setSelectedItemIds([image.id])
    if (image.isProcessing) void prepareCanvasImages(boardId, [image])
  }

  const addCustomImageToCanvas = async (src: string, title: string, dropPosition?: DropPosition) => {
    const boardId = useMoodboardStore.getState().activeMoodboardId
    if (!boardId) throw new Error("No active moodboard.")
    let source = src
    if (src.startsWith("blob:")) {
      const blob = await (await fetch(src)).blob()
      source = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result))
        reader.onerror = () => reject(reader.error)
        reader.readAsDataURL(blob)
      })
    }
    const { width, height } = await readCustomImageSize(source)
    if (useMoodboardStore.getState().activeMoodboardId !== boardId) throw new Error("The active moodboard changed.")
    addImageToCanvas({
      src: source,
      title,
      uploadedFromSubheader: true,
      customWidth: width / PIXELS_PER_UNIT,
      customHeight: height / PIXELS_PER_UNIT,
    }, dropPosition)
  }
  const rotateImage = (id: string | number) => {
    const item = getMoodboardState()?.canvasImages.find(image => image.id === id)
    if (!item) return
    setResizingImageId(null)
    updateCanvasImage(id, rotateImageClockwise(item))
  }
  const importWishlist = (boardId: string, products: ProjectProduct[]) => {
    const state = useMoodboardStore.getState()
    const board = state.getMoodboardState()
    const element = canvasRef.current
    if (board?.id !== boardId || !element) return false
    const wanted = new Set(products.map(p => projectKey(p.productId, p.variantId)))
    const retained = board.canvasImages.filter(image => {
      const identity = canvasIdentity(image)
      return !identity || wanted.has(projectKey(identity.productId, identity.variantId))
    })
    const existing = new Set(retained.flatMap(image => {
      const identity = canvasIdentity(image)
      return identity ? [projectKey(identity.productId, identity.variantId)] : []
    }))
    const missing = products.filter(p => !existing.has(projectKey(p.productId, p.variantId)))
    const images: CanvasImageItem[] = []
    const gap = 12
    const viewport = element.parentElement ?? element
    const width = Math.max(120, viewport.clientWidth - 4)
    const height = Math.max(120, viewport.clientHeight - 4)
    const initial = retained.length === 0 && board.canvasTexts.length === 0
    let rowX = gap
    let rowY = gap
    let rowHeight = 0
    const occupied = [
      ...retained.map(i => ({ x: i.x, y: i.y, w: i.currentWidth, h: i.currentHeight })),
      ...board.canvasTexts.map(t => ({ x: t.x, y: t.y, w: Math.max(40, t.text.length * t.fontSize * .65), h: t.fontSize * 1.5 })),
    ]
    const free = (x: number, y: number, w: number, h: number) => !occupied.some(o =>
      x < o.x + o.w + gap && x + w + gap > o.x && y < o.y + o.h + gap && y + h + gap > o.y)
    for (const product of missing) {
      const image = createCanvasImage({
        productId: "gid://shopify/Product/" + product.productId,
        image: product.image || "/Placeholder.svg",
        transparentImageUrl: product.transparentImageUrl,
        title: product.title,
        url: product.url,
        withInsertID: product.variantId || undefined,
      }, product.variantTitle)
      if (!image) return false
      image.projectVariantId = product.variantId
      image.projectQuantity = product.quantity
      image.isProcessing = Boolean(product.transparentImageUrl) || (projectCategory(product) === "pillow" && Boolean(product.image))
      if (initial) {
        if (rowX > gap && rowX + image.currentWidth + gap > width) {
          rowX = gap
          rowY += rowHeight + gap
          rowHeight = 0
        }
        image.x = rowX
        image.y = rowY
        rowX += image.currentWidth + gap
        rowHeight = Math.max(rowHeight, image.currentHeight)
      } else {
        let placed = false
        for (let y = gap; y + image.currentHeight + gap <= height && !placed; y += 12) {
          for (let x = gap; x + image.currentWidth + gap <= width; x += 12) {
            if (free(x, y, image.currentWidth, image.currentHeight)) { image.x = x; image.y = y; placed = true; break }
          }
        }
        if (!placed) {
          image.x = gap
          image.y = Math.max(gap, ...occupied.map(o => o.y + o.h + gap))
        }
      }
      occupied.push({ x: image.x, y: image.y, w: image.currentWidth, h: image.currentHeight })
      images.push(image)
    }
    const byKey = new Map(products.map(p => [projectKey(p.productId, p.variantId), p]))
    const next = retained.map(image => {
      const identity = canvasIdentity(image)
      const product = identity && byKey.get(projectKey(identity.productId, identity.variantId))
      return product && (image.projectQuantity !== product.quantity || image.pillowUrl !== product.url) ? { ...image, projectQuantity: product.quantity, pillowUrl: product.url || image.pillowUrl } : image
    })
    if (images.length || next.length !== board.canvasImages.length || next.some((i, index) => i !== board.canvasImages[index])) {
      state.setMoodboardState({ canvasImages: [...next, ...images] })
    }
    void prepareCanvasImages(boardId, images.filter(i => i.isProcessing))
    return true
  }

  const handleRemoveBackground = async (id: number | string, src: string) => {
    updateCanvasImage(id, { isProcessing: true }, true)
    try {
      const optimizedSrc = await downscaleImageForApi(src, 500)
      const base64data = await removeWhiteBackground(optimizedSrc)
      const trimmedDataUrl = await autocropTransparentImage(base64data)
      updateCanvasImage(id, {
        src: trimmedDataUrl,
        dataUrl: trimmedDataUrl,
        isProcessing: false,
      })
    } catch (error) {
      console.error("Failed to remove background:", error)
      updateCanvasImage(id, { isProcessing: false })
    }
  }

  const getCanvasCommands = () => ({
    addImageToCanvas,
    addCustomImageToCanvas,
    rotateImage,
    handleRemoveBackground,
    importWishlist,
    startCrop,
  })
  useImperativeHandle(ref, getCanvasCommands)
  useImperativeHandle(commandRef, getCanvasCommands)

  useEffect(() => {
    if (resizingImageId) {
      const isStillSelected = selectedItemIds.some(
        (selId) => String(selId) === String(resizingImageId)
      )
      if (!isStillSelected) {
        setResizingImageId(null)
      }
    }
  }, [selectedItemIds, resizingImageId, setResizingImageId])

  const handleCanvasItemClick = useCallback(
    (e: React.MouseEvent, id: number | string) => {
      e.stopPropagation()
      const memberIds = getGroupMemberIds(id)
      if (e.shiftKey || e.metaKey || e.ctrlKey) {
        const isSelected = selectedItemIds.includes(id)
        if (isSelected) {
          setSelectedItemIds(
            selectedItemIds.filter((x) => !memberIds.includes(x))
          )
        } else {
          setSelectedItemIds([...new Set([...selectedItemIds, ...memberIds])])
        }
      } else {
        setSelectedItemIds(memberIds)
      }
    },
    [selectedItemIds, setSelectedItemIds]
  )

  const handleCanvasClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (isTextMode) {
      const rect = canvasRef.current!.getBoundingClientRect()
      const x = e.clientX - rect.left
      const y = e.clientY - rect.top
      const newText = {
        id: `text-${Date.now()}`,
        text: "Text",
        x,
        y,
        fontWeight: "normal",
        fontSize: 14,
      }
      addCanvasText(newText)
      setIsTextMode(false)
      return
    }
    clearSelectedItems()
  }

  const dragOrigin = useRef<{
    boardId: string
    itemId: string | number
    anchor: DropPosition
    positions: Map<string | number, DropPosition>
  } | null>(null)

  const moveSelection = (
    event: MouseEvent | TouchEvent,
    position: DropPosition,
    id: string | number,
    stopped: boolean,
  ) => {
    const state = useMoodboardStore.getState()
    const board = state.getMoodboardState()
    if (!board) return

    let origin = dragOrigin.current
    const wasDragging = Boolean(origin && origin.boardId === board.id && origin.itemId === id)
    if (!origin || origin.boardId !== board.id || origin.itemId !== id) {
      const items = [...board.canvasImages, ...board.canvasTexts]
      const anchor = items.find((item) => item.id === id)
      if (!anchor) return
      const modified = event.shiftKey || event.ctrlKey || event.metaKey
      const selection = state.selectedItemIds.includes(id) || modified
        ? [...new Set([...state.selectedItemIds, id])]
        : items.filter((item) => item.id === id || (anchor.groupId && anchor.groupId === item.groupId))
            .map((item) => item.id)
      const positions = new Map(
        items.filter((item) => selection.includes(item.id))
          .map((item) => [item.id, { x: item.x, y: item.y }])
      )
      origin = { boardId: board.id, itemId: id, anchor, positions }
      if (!stopped && !modified && !state.selectedItemIds.includes(id)) {
        state.setSelectedItemIds(selection)
      }
    }

    dragOrigin.current = stopped ? null : origin
    const dx = position.x - origin.anchor.x
    const dy = position.y - origin.anchor.y
    const moved = dx !== 0 || dy !== 0
    if (stopped && !moved && !wasDragging) return

    const positions = new Map<string | number, DropPosition>()
    for (const [itemId, start] of origin.positions) {
      positions.set(itemId, { x: start.x + dx, y: start.y + dy })
    }
    state.moveCanvasItems(positions, stopped && moved)
  }

  const handleDrag = (event: MouseEvent | TouchEvent, position: DropPosition, id: string | number) =>
    moveSelection(event, position, id, false)
  const handleDragStop = (event: MouseEvent | TouchEvent, position: DropPosition, id: string | number) =>
    moveSelection(event, position, id, true)

  const handleResizeStop = useCallback(
    (id: number | string, newWidth: number, newHeight: number) => {
      updateCanvasImage(id, {
        currentWidth: newWidth,
        currentHeight: newHeight,
        baseWidth: newWidth,
        baseHeight: newHeight,
      })
    },
    [updateCanvasImage]
  )

  const handleDeleteItem = useCallback(
    (id: string | number) => {
      deleteCanvasItem(id)
      clearSelectedItems()
    },
    [deleteCanvasItem, clearSelectedItems]
  )

  const handleDuplicate = useCallback(
    (targetId?: string | number) => {
      const idsToDuplicate = (() => {
        if (targetId !== undefined) {
          const item =
            canvasImages.find((img) => img.id === targetId) ||
            canvasTexts.find((txt) => txt.id === targetId)
          if (item?.groupId) {
            const groupImgs = canvasImages
              .filter((img) => img.groupId === item.groupId)
              .map((img) => img.id)
            const groupTxts = canvasTexts
              .filter((txt) => txt.groupId === item.groupId)
              .map((txt) => txt.id)
            return [...new Set([...groupImgs, ...groupTxts])]
          }
          return [targetId]
        }
        return selectedItemIds
      })()

      if (idsToDuplicate.length === 0) return

      const groupIdMap = new Map<string, string>()
      const getNewGroupId = (oldGroupId?: string) => {
        if (!oldGroupId) return undefined
        if (!groupIdMap.has(oldGroupId)) {
          groupIdMap.set(
            oldGroupId,
            `group-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`
          )
        }
        return groupIdMap.get(oldGroupId)
      }

      const newSelectedIds: (string | number)[] = []

      canvasImages
        .filter((img) => idsToDuplicate.includes(img.id))
        .forEach((img) => {
          const newId = `image-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`
          const duplicate: CanvasImageItem = {
            ...JSON.parse(JSON.stringify(img)),
            id: newId,
            x: img.x + 20,
            y: img.y + 20,
            groupId: getNewGroupId(img.groupId),
          }
          addCanvasImage(duplicate, true)
          newSelectedIds.push(newId)
        })

      canvasTexts
        .filter((txt) => idsToDuplicate.includes(txt.id))
        .forEach((txt) => {
          const newId = `text-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`
          const duplicate: CanvasTextItem = {
            ...JSON.parse(JSON.stringify(txt)),
            id: newId,
            x: txt.x + 20,
            y: txt.y + 20,
            groupId: getNewGroupId(txt.groupId),
          }
          addCanvasText(duplicate)
          newSelectedIds.push(newId)
        })

      if (newSelectedIds.length > 0) {
        setSelectedItemIds(newSelectedIds)
        toast.success(
          `Duplicated ${newSelectedIds.length} item${newSelectedIds.length > 1 ? "s" : ""}`
        )
      }
    },
    [
      canvasImages,
      canvasTexts,
      selectedItemIds,
      addCanvasImage,
      addCanvasText,
      setSelectedItemIds,
    ]
  )

  const handleResetSize = useCallback(
    (id: string | number) => {
      const item = canvasImages.find((img) => img.id === id)
      if (!item) return
      const origW = item.originalWidth || item.baseWidth
      const origH = item.originalHeight || item.baseHeight
      updateCanvasImage(id, {
        currentWidth: origW,
        currentHeight: origH,
        baseWidth: origW,
        baseHeight: origH,
      })
    },
    [canvasImages, updateCanvasImage]
  )

  const handleUpdateText = useCallback(
    (id: string, newProps: Partial<CanvasTextItem>) => {
      updateCanvasText(id, newProps)
    },
    [updateCanvasText]
  )

  const handleImageDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    // Handle OS files dropped onto the canvas
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      const dropPosition = { x: e.clientX, y: e.clientY }
      const files = Array.from(e.dataTransfer.files)
      const imageFiles = files.filter((file) => file.type.startsWith("image/"))
      for (const file of imageFiles) {
        // Create a temporary local URL to feed into the compressor
        const objectUrl = URL.createObjectURL(file)
        try {
          const hasAlpha =
            file.type === "image/png" || file.type === "image/webp"
          // Enforce max 4000px and < 1MB
          const compressedSrc = await downscaleImageForApi(
            objectUrl,
            4000,
            hasAlpha
          )

          await addCustomImageToCanvas(compressedSrc, file.name, dropPosition)
          toast.success(`Loaded dropped file: ${file.name}`)
        } catch (err) {
          console.error("Failed to process dropped file:", err)
          toast.error(`Failed to load dropped file: ${file.name}`)
        } finally {
          // Clean up memory
          URL.revokeObjectURL(objectUrl)
        }
      }
      return
    }

    const sourceType = e.dataTransfer.getData("source/type")
    if (sourceType !== "gallery") return

    const transparentImageUrl = e.dataTransfer.getData("transparentImageUrl")

    const item: AddImagePayload = {
      image: e.dataTransfer.getData("image/src"),
      productId:
        e.dataTransfer.getData("productId") || undefined,
      transparentImageUrl: transparentImageUrl || undefined,
      title: e.dataTransfer.getData("image/alt"),
      withInsertID: e.dataTransfer.getData("withInsertID"),
      withoutInsertID: e.dataTransfer.getData("withoutInsertID"),
      url:
        e.dataTransfer.getData("pillowUrl") ||
        e.dataTransfer.getData("pillowURL"),
    }
    
    addImageToCanvas(item, {
      x: e.clientX,
      y: e.clientY,
    })
  }
  const addToCart = (id: string | number) => {
    const cartUrl = `https://www.tonicliving.ca/cart/add?id=${id}&quantity=1`
    const newTab = window.open(cartUrl, "_blank", "noopener")
    if (newTab) {
      setTimeout(() => {
        newTab.close()
      }, 1500)
    } else {
      console.error("Failed to open tab (popup blocker?)")
    }
  }

  const bringToFront = (id: number | string) => {
    const activeMB = getMoodboardState()
    if (!activeMB) return
    const imageToMove = activeMB.canvasImages.find((img: any) => img.id === id)
    if (!imageToMove) return
    const filteredImages = activeMB.canvasImages.filter(
      (img: any) => img.id !== id
    )
    setMoodboardState({ canvasImages: [...filteredImages, imageToMove] })
  }

  const sendToBack = (id: number | string) => {
    const activeMB = getMoodboardState()
    if (!activeMB) return
    const imageToMove = activeMB.canvasImages.find((img: any) => img.id === id)
    if (!imageToMove) return
    const filteredImages = activeMB.canvasImages.filter(
      (img: any) => img.id !== id
    )
    setMoodboardState({ canvasImages: [imageToMove, ...filteredImages] })
  }
  useEffect(() => {
    if (selectedItemIds.length > 0 && canvasRef.current) {
      canvasRef.current.focus()
    }
  }, [selectedItemIds])

  useEffect(() => {
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isTextMode) {
        setIsTextMode(false)
      }
    }
    window.addEventListener("keydown", handleEscape)
    return () => window.removeEventListener("keydown", handleEscape)
  }, [isTextMode, setIsTextMode])

  useEffect(() => {
    const MOVE_AMOUNT = 5
    const SMALL_MOVE_AMOUNT = 1

    const handleKeyDown = (e: KeyboardEvent) => {
      const activeEl = document.activeElement
      const isEditingText =
        activeEl &&
        (activeEl.tagName === "INPUT" || activeEl.tagName === "TEXTAREA")
      if (isEditingText) return

      if (e.metaKey || e.ctrlKey) {
        if (e.key.toLowerCase() === "z") {
          e.preventDefault()
          if (e.shiftKey) {
            redo()
          } else {
            undo()
          }
          return
        }
        if (e.key.toLowerCase() === "y") {
          e.preventDefault()
          redo()
          return
        }
      }

      if (!selectedItemIds || selectedItemIds.length === 0) return

      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault()
        selectedItemIds.forEach((id) => {
          deleteCanvasItem(id)
        })
        clearSelectedItems()
        return
      }

      if (e.metaKey || e.ctrlKey) {
        if (e.key.toLowerCase() === "g") {
          e.preventDefault()
          if (e.shiftKey) {
            ungroupSelectedItems()
          } else {
            groupSelectedItems()
          }
          return
        }

        if (e.key.toLowerCase() === "d") {
          e.preventDefault()
          handleDuplicate()
          return
        }

        if (e.key.toLowerCase() === "c") {
          e.preventDefault()
          const selectedImages = canvasImages.filter((img) =>
            selectedItemIds.includes(img.id)
          )
          const selectedTexts = canvasTexts.filter((txt) =>
            selectedItemIds.includes(txt.id)
          )

          if (selectedImages.length > 0 || selectedTexts.length > 0) {
            copiedItemsRef.current = {
              images: JSON.parse(JSON.stringify(selectedImages)),
              texts: JSON.parse(JSON.stringify(selectedTexts)),
            }
            navigator.clipboard.writeText("__canvas_copy__").catch((err) => {
              console.warn("Failed to write to system clipboard:", err)
            })
            toast.success(
              `Copied ${selectedImages.length + selectedTexts.length} items`
            )
          }
          return
        }

        selectedItemIds.forEach((id) => {
          const isText = typeof id === "string" && id.startsWith("text-")
          if (isText) {
            e.preventDefault()
            const txtItem = canvasTexts.find((text) => text.id === id)
            if (!txtItem) return

            if (e.key === "b") {
              updateCanvasText(id, {
                fontWeight: txtItem.fontWeight === "bold" ? "normal" : "bold",
              })
            } else if (e.key === "=" || e.key === "+") {
              updateCanvasText(id, { fontSize: txtItem.fontSize + 2 })
            } else if (e.key === "-" || e.key === "_") {
              updateCanvasText(id, {
                fontSize: Math.max(8, txtItem.fontSize - 2),
              })
            }
          }
        })
        return
      }

      const moveBy = e.shiftKey ? SMALL_MOVE_AMOUNT : MOVE_AMOUNT
      const isArrowKey = [
        "ArrowUp",
        "ArrowDown",
        "ArrowLeft",
        "ArrowRight",
      ].includes(e.key)

      if (isArrowKey) {
        e.preventDefault()
        selectedItemIds.forEach((id) => {
          const img = canvasImages.find((img) => img.id === id)
          if (img) {
            let newX = img.x
            let newY = img.y
            if (e.key === "ArrowUp") newY -= moveBy
            if (e.key === "ArrowDown") newY += moveBy
            if (e.key === "ArrowLeft") newX -= moveBy
            if (e.key === "ArrowRight") newX += moveBy
            updateCanvasImage(id, { x: newX, y: newY })
          }

          const txt = canvasTexts.find((txt) => txt.id === id)
          if (txt) {
            let newX = txt.x
            let newY = txt.y
            if (e.key === "ArrowUp") newY -= moveBy
            if (e.key === "ArrowDown") newY += moveBy
            if (e.key === "ArrowLeft") newX -= moveBy
            if (e.key === "ArrowRight") newX += moveBy
            updateCanvasText(id, { x: newX, y: newY })
          }
        })
      }
    }

    window.addEventListener("keydown", handleKeyDown)
    return () => {
      window.removeEventListener("keydown", handleKeyDown)
    }
  }, [
    selectedItemIds,
    canvasImages,
    canvasTexts,
    deleteCanvasItem,
    updateCanvasImage,
    updateCanvasText,
    clearSelectedItems,
    groupSelectedItems,
    ungroupSelectedItems,
    undo,
    redo,
    handleDuplicate,
  ])

  useEffect(() => {
    setCanvasRef(commandRef)
    return () => setCanvasRef(null)
  }, [setCanvasRef])

  // Paste event listener for direct pasting
  useEffect(() => {
    const handlePaste = async (e: ClipboardEvent) => {
      const activeEl = document.activeElement as HTMLElement | null
      if (
        activeEl &&
        (activeEl.tagName === "INPUT" ||
          activeEl.tagName === "TEXTAREA" ||
          activeEl.getAttribute("contenteditable") === "true")
      ) {
        return
      }

      const isCanvasPaste =
        e.clipboardData?.getData("text/plain") === "__canvas_copy__"
      if (
        isCanvasPaste &&
        (copiedItemsRef.current.images.length > 0 ||
          copiedItemsRef.current.texts.length > 0)
      ) {
        e.preventDefault()
        const newSelectedIds: (string | number)[] = []
        const groupIdMap = new Map<string, string>()
        const getNewGroupId = (oldGroupId?: string) => {
          if (!oldGroupId) return undefined
          if (!groupIdMap.has(oldGroupId)) {
            groupIdMap.set(
              oldGroupId,
              `group-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`
            )
          }
          return groupIdMap.get(oldGroupId)
        }

        copiedItemsRef.current.images.forEach((img) => {
          const newId = `image-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`
          const pastedImg = {
            ...img,
            id: newId,
            x: img.x + 20,
            y: img.y + 20,
            groupId: getNewGroupId(img.groupId),
          }
          addCanvasImage(pastedImg)
          newSelectedIds.push(newId)
        })

        copiedItemsRef.current.texts.forEach((txt) => {
          const newId = `text-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`
          const pastedTxt = {
            ...txt,
            id: newId,
            x: txt.x + 20,
            y: txt.y + 20,
            groupId: getNewGroupId(txt.groupId),
          }
          addCanvasText(pastedTxt)
          newSelectedIds.push(newId)
        })

        setSelectedItemIds(newSelectedIds)
        toast.success(
          `Pasted ${newSelectedIds.length} item${newSelectedIds.length > 1 ? "s" : ""}`
        )
        return
      }

      const items = e.clipboardData?.items
      if (!items) return

      for (const item of Array.from(items)) {
        if (item.type.startsWith("image/")) {
          const file = item.getAsFile()
          if (file) {
            // Replace FileReader with Compression Pipeline
            const objectUrl = URL.createObjectURL(file)
            try {
              const hasAlpha =
                file.type === "image/png" || file.type === "image/webp"
              // Enforce max 4000px and < 1MB
              const compressedSrc = await downscaleImageForApi(
                objectUrl,
                4000,
                hasAlpha
              )

              await addCustomImageToCanvas(compressedSrc, "Pasted Image")
              toast.success("Image pasted to canvas!")
            } catch (err) {
              console.error("Failed to process pasted file:", err)
              toast.error("Failed to paste image")
            } finally {
              URL.revokeObjectURL(objectUrl)
            }
          }
          e.preventDefault()
          return
        }
        if (item.type === "text/plain") {
          item.getAsString((text) => {
            const isUrl =
              text.startsWith("http://") || text.startsWith("https://")
            if (isUrl) {
              void addCustomImageToCanvas(text, "Pasted Link")
                .then(() => toast.success("Image URL pasted to canvas!"))
                .catch(() => toast.error("The image URL could not be opened."))
            }
          })
        }
      }
    }

    window.addEventListener("paste", handlePaste)
    return () => window.removeEventListener("paste", handlePaste)
  }, [canvasImages, canvasTexts])

  return (
    <>
      <div
        ref={canvasRef}
        id="canvasDiv"
        className="relative h-full grow overflow-hidden rounded-lg border-2 border-dashed border-gray-400"
        style={{ cursor: isTextMode ? "text" : "default", ...(activeMoodboard?.id.startsWith("project:") ? { minWidth: Math.max(0, ...canvasImages.map(i => i.x + i.currentWidth + 16)), minHeight: Math.max(0, ...canvasImages.map(i => i.y + i.currentHeight + 16), ...canvasTexts.map(t => t.y + t.fontSize * 2 + 16)), flexShrink: 0 } : {}) }}
        onDrop={handleImageDrop}
        onDragOver={(e) => e.preventDefault()}
        onClick={handleCanvasClick}
        tabIndex={0}
      >
        {canvasImages.length === 0 && canvasTexts.length === 0 && (
          <div className="flex h-full items-center justify-center text-gray-400">
            Drop images here
          </div>
        )}
        {canvasImages.map((img) => (
          <DraggableImage
            key={img.id}
            img={img}
            onStop={handleDragStop}
            onDrag={handleDrag}
            onClick={handleCanvasItemClick}
            isSelected={selectedItemIds.includes(img.id)}
            isResizing={
              resizingImageId !== null &&
              String(resizingImageId) === String(img.id)
            }
            setIsResizing={(active: boolean) =>
              setResizingImageId(active ? img.id : null)
            }
            onBringToFront={bringToFront}
            onSendToBack={sendToBack}
            onDeleteItem={handleDeleteItem}
            addToCart={addToCart}
            onResizeStop={handleResizeStop}
            onCrop={startCrop}
            onRotate={rotateImage}
            onDuplicate={handleDuplicate}
            onResetSize={handleResetSize}
          />
        ))}
        {Array.isArray(canvasTexts) &&
          canvasTexts.map((text) => (
            <DraggableText
              key={text.id}
              text={text}
              onStop={handleDragStop}
              onDrag={handleDrag}
              onClick={handleCanvasItemClick}
              isSelected={selectedItemIds.includes(text.id)}
              onUpdateText={handleUpdateText}
              onDeleteItem={handleDeleteItem}
            />
          ))}
      </div>

      {/* Crop Dialog Modal */}
      {cropItem && (
        <Dialog
          open={!!cropItem}
          onOpenChange={(open) => {
            if (!open) setCropItem(null)
          }}
        >
          <DialogContent className="rounded-lg bg-white p-6 shadow-xl ring-1 ring-black/5 sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="text-lg font-semibold text-gray-900">
                Crop Canvas Image
              </DialogTitle>
              <DialogDescription className="mt-1 text-sm text-gray-500">
                Adjust top, bottom, left, and right sliders to crop the active
                selection.
              </DialogDescription>
            </DialogHeader>

            <div className="py-2">
              <VisualCropper
                src={cropItem.src}
                rotation={getImageRotation(cropItem.rotation)}
                crop={{
                  top: cropTop,
                  bottom: cropBottom,
                  left: cropLeft,
                  right: cropRight,
                }}
                onChange={(newCrop) => {
                  setCropTop(newCrop.top)
                  setCropBottom(newCrop.bottom)
                  setCropLeft(newCrop.left)
                  setCropRight(newCrop.right)
                }}
              />
            </div>

            <DialogFooter className="flex justify-end gap-2">
              <Button
                variant="outline"
                className="text-xs"
                onClick={() => setCropItem(null)}
              >
                Cancel
              </Button>
              <Button
                onClick={applyCrop}
                className="rounded bg-primary px-4 py-2 text-xs font-medium text-white hover:bg-blue-700"
              >
                Apply Crop
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  )
});

Canvas.displayName = "Canvas"

export default Canvas

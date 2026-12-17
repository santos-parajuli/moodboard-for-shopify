import type { CanvasImageItem } from "@/lib/types"
export const PIXELS_PER_UNIT = 10
export const DEFAULT_PRODUCT_SIZE = 20
const MIN_IMAGE_SIDE = 20 * PIXELS_PER_UNIT
const MAX_IMAGE_SIDE = 40 * PIXELS_PER_UNIT
export function fitCustomImage(width: number, height: number) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new Error("Invalid image dimensions.")
  }
  const scale = Math.min(MIN_IMAGE_SIDE / Math.min(width, height), MAX_IMAGE_SIDE / Math.max(width, height))
  return { width: width * scale, height: height * scale }
}
export async function readCustomImageSize(src: string) {
  const image = new Image()
  image.src = src
  await image.decode()
  return fitCustomImage(image.naturalWidth, image.naturalHeight)
}
export type ImageRotation = 0 | 90 | 180 | 270
export function getImageRotation(rotation?: number): ImageRotation {
  const degrees = ((rotation ?? 0) % 360 + 360) % 360
  return degrees === 90 || degrees === 180 || degrees === 270 ? degrees : 0
}
export function isQuarterTurn(rotation: ImageRotation) {
  return rotation === 90 || rotation === 270
}
export function rotateImageClockwise(image: CanvasImageItem): Partial<CanvasImageItem> {
  return {
    rotation: getImageRotation(getImageRotation(image.rotation) + 90),
    x: Math.max(0, image.x + (image.currentWidth - image.currentHeight) / 2),
    y: Math.max(0, image.y + (image.currentHeight - image.currentWidth) / 2),
    currentWidth: image.currentHeight,
    currentHeight: image.currentWidth,
    baseWidth: image.baseHeight,
    baseHeight: image.baseWidth,
    originalWidth: image.originalHeight || image.baseHeight,
    originalHeight: image.originalWidth || image.baseWidth,
  }
}
export function rotatedMediaStyle(width: number, height: number, rotation: ImageRotation) {
  const swapped = isQuarterTurn(rotation)
  return {
    width: swapped ? `${height / width * 100}%` : "100%",
    height: swapped ? `${width / height * 100}%` : "100%",
    transform: `translate(-50%, -50%) rotate(${rotation}deg)`,
  }
}
type CropInsets = { top: number; right: number; bottom: number; left: number }
export function unrotateCrop({ top, right, bottom, left }: CropInsets, rotation: ImageRotation): CropInsets {
  switch (rotation) {
    case 90: return { top: right, right: bottom, bottom: left, left: top }
    case 180: return { top: bottom, right: left, bottom: top, left: right }
    case 270: return { top: left, right: top, bottom: right, left: bottom }
    default: return { top, right, bottom, left }
  }
}

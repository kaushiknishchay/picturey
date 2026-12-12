export function isHeicFile(file: File): boolean {
  const type = file.type.toLowerCase();
  if (
    type === 'image/heic' ||
    type === 'image/heif' ||
    type === 'image/heic-sequence' ||
    type === 'image/heif-sequence'
  ) {
    return true;
  }
  return /\.(heic|heif)$/i.test(file.name);
}

export function isSupportedImageFile(file: File): boolean {
  return file.type.startsWith('image/') || isHeicFile(file);
}

async function decodeViaHtmlImage(file: File): Promise<ImageBitmap> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Browser could not render image'));
      img.src = url;
    });
    return await createImageBitmap(img);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Decodes any browser-supported image or HEIC/HEIF file into a full-resolution
 * ImageBitmap (1:1 native pixel dimensions, zero downscaling).
 */
export async function decodeImageFileToBitmap(
  file: File
): Promise<ImageBitmap> {
  if (!isHeicFile(file)) {
    try {
      return await createImageBitmap(file);
    } catch {
      return await decodeViaHtmlImage(file);
    }
  }

  // Try native browser decoding first (e.g., Safari on macOS/iOS)
  try {
    return await createImageBitmap(file);
  } catch {
    // Fallback to client-side libheif WASM/JS via heic2any
    try {
      const { default: heic2any } = await import('heic2any');
      const result = await heic2any({
        blob: file,
        toType: 'image/png',
      });
      const pngBlob = Array.isArray(result) ? result[0] : result;
      return await createImageBitmap(pngBlob);
    } catch {
      // Final fallback in case a JPEG/PNG was saved with a .heic extension
      return await decodeViaHtmlImage(file);
    }
  }
}

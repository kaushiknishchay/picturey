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

/**
 * Decodes any browser-supported image or HEIC/HEIF file into a full-resolution
 * ImageBitmap (1:1 native pixel dimensions, zero downscaling).
 */
export async function decodeImageFileToBitmap(
  file: File
): Promise<ImageBitmap> {
  if (!isHeicFile(file)) {
    return await createImageBitmap(file);
  }

  // Try native browser decoding first (e.g., Safari on macOS/iOS)
  try {
    return await createImageBitmap(file);
  } catch {
    // Fallback to client-side libheif WASM/JS via heic2any
    const { default: heic2any } = await import('heic2any');
    const result = await heic2any({
      blob: file,
      toType: 'image/png',
    });
    const pngBlob = Array.isArray(result) ? result[0] : result;
    return await createImageBitmap(pngBlob);
  }
}

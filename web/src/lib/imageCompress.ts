export interface CompressedReceiptImage {
  blob: Blob;
  filename: string;
  mimeType: string;
  originalBytes: number;
  compressedBytes: number;
}

const MAX_DIMENSION = 1600;
const SOFT_TARGET_BYTES = 8 * 1024 * 1024;
const HARD_MAX_BYTES = 10 * 1024 * 1024;
const FALLBACK_QUALITIES = [0.72, 0.62, 0.5] as const;
const ALLOWED_IMAGE_EXT_RE = /\.(webp|png|jpe?g|heic|heif|bmp|gif)$/i;

interface DecodedImage {
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}

function validateInputFile(file: File): void {
  const lowerType = (file.type || '').toLowerCase();
  const lowerName = (file.name || '').toLowerCase();

  if (lowerType === 'image/svg+xml' || lowerName.endsWith('.svg')) {
    throw new Error('Không hỗ trợ tệp SVG. Vui lòng chọn ảnh định dạng WebP, PNG hoặc JPEG.');
  }

  const hasImageMime = lowerType.startsWith('image/');
  const hasImageExt = !lowerType && ALLOWED_IMAGE_EXT_RE.test(lowerName);
  if (!hasImageMime && !hasImageExt) {
    throw new Error('Tệp đã chọn không phải là hình ảnh. Chỉ hỗ trợ ảnh WebP, PNG hoặc JPEG.');
  }

  if (file.size <= 0) {
    throw new Error('Tệp ảnh rỗng hoặc bị lỗi. Vui lòng chọn ảnh biên lai khác.');
  }
}

async function decodeImageFile(file: File): Promise<DecodedImage> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => bitmap.close(),
      };
    } catch {
      // Fallback to HTMLImageElement decoding below.
    }
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Không thể đọc dữ liệu hình ảnh từ tệp đã chọn.'));
      el.src = objectUrl;
    });

    return {
      source: img,
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      cleanup: () => {
        // Object URL is revoked in finally right after decoding.
      },
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function encodeCanvas(canvas: HTMLCanvasElement, mimeType: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mimeType, quality);
  });
}

function buildOutputFilename(originalName: string, mimeType: string): string {
  const ext = mimeType === 'image/webp' ? '.webp' : '.jpg';
  const trimmed = originalName.trim();
  if (!trimmed) {
    return `receipt${ext}`;
  }
  const base = trimmed.replace(/\.[^.]+$/, '') || 'receipt';
  return `${base}${ext}`;
}

/**
 * Formats a byte size cleanly for UI compression summaries (e.g., "1.8 MB", "240 KB").
 */
export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  const kb = Math.max(1, Math.round(bytes / 1024));
  return `${kb} KB`;
}

/**
 * Compresses and resizes a receipt image purely in-browser via native Canvas API.
 * Prefers WebP (0.82) with automatic fallback to JPEG (0.84) when WebP encoding is unavailable.
 */
export async function compressReceiptImage(file: File): Promise<CompressedReceiptImage> {
  validateInputFile(file);

  const decoded = await decodeImageFile(file);
  try {
    if (decoded.width <= 0 || decoded.height <= 0) {
      throw new Error('Kích thước ảnh không hợp lệ. Vui lòng chọn ảnh khác.');
    }

    const scale = Math.min(1, MAX_DIMENSION / Math.max(decoded.width, decoded.height));
    const targetWidth = Math.max(1, Math.round(decoded.width * scale));
    const targetHeight = Math.max(1, Math.round(decoded.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Trình duyệt không hỗ trợ xử lý ảnh Canvas để nén biên lai.');
    }

    // Fill white background so transparent PNGs stay readable if encoded as JPEG.
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, targetWidth, targetHeight);
    ctx.drawImage(decoded.source, 0, 0, targetWidth, targetHeight);

    let chosenMime = 'image/webp';
    let blob = await encodeCanvas(canvas, 'image/webp', 0.82);

    if (!blob || blob.type !== 'image/webp') {
      chosenMime = 'image/jpeg';
      blob = await encodeCanvas(canvas, 'image/jpeg', 0.84);
    }

    if (!blob) {
      throw new Error('Không thể nén ảnh biên lai trên trình duyệt này.');
    }

    if (blob.size > SOFT_TARGET_BYTES) {
      for (const quality of FALLBACK_QUALITIES) {
        const nextBlob = await encodeCanvas(canvas, chosenMime, quality);
        if (nextBlob) {
          blob = nextBlob;
          if (blob.size <= SOFT_TARGET_BYTES) {
            break;
          }
        }
      }
    }

    if (blob.size > HARD_MAX_BYTES) {
      throw new Error(
        `Ảnh sau khi nén vẫn lớn hơn 10 MB (${formatByteSize(blob.size)}). Vui lòng cắt gọn hoặc chọn ảnh nhẹ hơn.`,
      );
    }

    return {
      blob,
      filename: buildOutputFilename(file.name, chosenMime),
      mimeType: chosenMime,
      originalBytes: file.size,
      compressedBytes: blob.size,
    };
  } finally {
    decoded.cleanup();
  }
}

export const MAX_RECEIPT_IMAGES = 5;

export async function compressReceiptImages(files: File[]) {
  if (files.length > MAX_RECEIPT_IMAGES) throw new Error('Mỗi giao dịch tối đa 5 ảnh.');
  const images: CompressedReceiptImage[] = [];
  let compressedBytes = 0;
  // Decode one bitmap at a time on mobile.
  for (const file of files) {
    const image = await compressReceiptImage(file);
    compressedBytes += image.compressedBytes;
    if (compressedBytes > HARD_MAX_BYTES) throw new Error('Tổng dung lượng sau nén vượt quá 10 MB. Hãy chọn ít ảnh hơn.');
    images.push(image);
  }
  return images;
}

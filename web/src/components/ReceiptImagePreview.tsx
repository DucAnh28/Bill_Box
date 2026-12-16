import { useEffect, useState } from 'react';
import { ApiError, fetchAttachmentBlob } from '../lib/api';
import { AlertIcon, CloseIcon, ImageIcon, RefreshIcon, ZoomInIcon } from './Icons';

export function ReceiptGallery({ ids, ...props }: Omit<ReceiptImagePreviewProps, 'attachmentId'> & { ids: string[] }) {
  const [index, setIndex] = useState(0);
  const current = ids[index] ?? ids[0];
  return (
    <>
      <ReceiptImagePreview key={current} attachmentId={current} {...props} />
      {ids.length > 1 && (
        <div role="group" aria-label="Chọn ảnh biên lai" className="flex flex-wrap justify-center gap-1">
          {ids.map((id, i) => (
            <button key={id} type="button" aria-label={`Ảnh ${i + 1} trên ${ids.length}`}
              className="h-11 w-11 cursor-pointer rounded-full bg-surface-muted font-bold hover:text-accent aria-pressed:bg-sun aria-pressed:text-ink"
              aria-pressed={current === id} onClick={() => setIndex(i)}>{i + 1}</button>
          ))}
        </div>
      )}
    </>
  );
}

interface ReceiptImagePreviewProps {
  attachmentId: string;
  compact?: boolean;
  alt?: string;
}

function ReceiptImagePreview({
  attachmentId,
  compact = false,
  alt = 'Ảnh biên lai đính kèm',
}: ReceiptImagePreviewProps) {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState<number>(0);
  const [lightboxOpen, setLightboxOpen] = useState<boolean>(false);

  useEffect(() => {
    const controller = new AbortController();
    let createdUrl: string | null = null;

    setLoading(true);
    setError(null);
    setObjectUrl(null);
    setLightboxOpen(false);

    void fetchAttachmentBlob(attachmentId, controller.signal)
      .then((blob) => {
        if (controller.signal.aborted) return;
        createdUrl = URL.createObjectURL(blob);
        setObjectUrl(createdUrl);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setError(
          err instanceof ApiError
            ? err.message
            : 'Tạm thời chưa tải được ảnh biên lai. Vui lòng thử lại.',
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => {
      controller.abort();
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [attachmentId, reloadTick]);

  useEffect(() => {
    if (!lightboxOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setLightboxOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [lightboxOpen]);

  if (loading) {
    return (
      <div
        role="status"
        aria-live="polite"
        className={`flex flex-col items-center justify-center gap-2 rounded-[16px] border border-[#EAE2D6] bg-[#F5F0E8] px-4 text-center text-[#6B6175] motion-safe:animate-pulse ${
          compact ? 'h-40' : 'h-56 sm:h-64'
        }`}
      >
        <ImageIcon size={22} className="text-[#86592A]" />
        <span className="text-[13px] font-semibold">Đang tải ảnh biên lai...</span>
      </div>
    );
  }

  if (error || !objectUrl) {
    return (
      <div
        role="alert"
        className="flex flex-col items-start gap-2.5 rounded-[16px] border border-[#EAE2D6] bg-[#F5F0E8] p-3.5 text-[#4E4557]"
      >
        <div className="flex items-start gap-2 text-[13.5px] font-semibold text-[#A8475B]">
          <AlertIcon size={17} className="mt-0.5 shrink-0" />
          <span className="min-w-0 break-words">
            {error ?? 'Không hiển thị được ảnh biên lai.'}
          </span>
        </div>
        <button
          type="button"
          onClick={() => setReloadTick((prev) => prev + 1)}
          className="bb-btn-secondary min-h-[38px] px-3.5 py-1.5 text-[13px]"
        >
          <RefreshIcon size={14} />
          <span>Tải lại ảnh</span>
        </button>
      </div>
    );
  }

  return (
    <>
      <div className="overflow-hidden rounded-[16px] border border-[#EAE2D6] bg-[#F5F0E8]">
        <button
          type="button"
          onClick={() => setLightboxOpen(true)}
          aria-label="Phóng to ảnh biên lai"
          className="group relative flex w-full items-center justify-center bg-[#F5F0E8] p-2 transition hover:bg-[#F3EDE4] cursor-pointer"
        >
          <img
            src={objectUrl}
            alt={alt}
            className={`w-full rounded-[12px] object-contain ${
              compact ? 'max-h-[210px]' : 'max-h-[300px] sm:max-h-[360px]'
            }`}
          />
          <span className="pointer-events-none absolute right-3 bottom-3 inline-flex items-center gap-1.5 rounded-full bg-[#FFFFFF]/95 px-3 py-1 text-[12px] font-bold text-[#3A3142] shadow-[0_3px_0_rgba(59,42,74,0.12)] transition group-hover:bg-[#F1D592]">
            <ZoomInIcon size={14} />
            <span>Phóng to</span>
          </span>
        </button>
      </div>

      {lightboxOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Xem ảnh biên lai phóng to"
          onClick={() => setLightboxOpen(false)}
          className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#3A3142]/80 p-4 backdrop-blur-[2px]"
        >
          <div
            onClick={(event) => event.stopPropagation()}
            className="flex max-h-[92dvh] w-full max-w-[920px] flex-col gap-3 rounded-[24px] bg-[#FAF7F2] p-3.5 shadow-[0_18px_40px_rgba(24,14,34,0.45)] sm:p-4"
          >
            <div className="flex items-center justify-between gap-3 px-1">
              <div className="flex min-w-0 items-center gap-2">
                <ImageIcon size={18} className="shrink-0 text-[#B0574C]" />
                <span className="truncate font-display text-[17px] font-bold text-[#3A3142]">
                  {alt}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setLightboxOpen(false)}
                className="bb-btn-secondary min-h-[38px] shrink-0 px-3.5 py-1.5 text-[13.5px]"
              >
                <CloseIcon size={15} />
                <span>Đóng</span>
              </button>
            </div>

            <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto rounded-[16px] border border-[#EAE2D6] bg-[#F5F0E8] p-2">
              <img
                src={objectUrl}
                alt={alt}
                className="max-h-[76dvh] max-w-full rounded-[12px] object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </>
  );
}

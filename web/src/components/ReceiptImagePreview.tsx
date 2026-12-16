import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { ApiError, fetchAttachmentBlob } from '../lib/api';
import { AlertIcon, ChevronLeftIcon, ChevronRightIcon, CloseIcon, ImageIcon, RefreshIcon, ZoomInIcon } from './Icons';

interface ReceiptGalleryProps {
  ids: string[];
  compact?: boolean;
  alt?: string;
}

export function ReceiptGallery({ ids, compact = false, alt = 'Ảnh biên lai đính kèm' }: ReceiptGalleryProps) {
  const [selected, setSelected] = useState(0);
  const index = selected < ids.length ? selected : 0;
  const current = ids[index];
  const dialog = useRef<HTMLDialogElement>(null);
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);
  const slide = useRef<HTMLImageElement>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [error, setError] = useState<{ id: string; message: string } | null>(null);
  const [images, setImages] = useState<Record<string, string>>({});
  const urls = useRef<string[]>([]);
  const objectUrl = images[current];
  const multiple = ids.length > 1;

  // Keep visited pages for this transaction only. Do not restore unseen pages from Drive.
  useEffect(() => {
    if (!current || objectUrl) return;
    const controller = new AbortController();
    void fetchAttachmentBlob(current, controller.signal)
      .then(blob => {
        if (controller.signal.aborted) return;
        const url = URL.createObjectURL(blob);
        urls.current.push(url);
        setImages(prev => ({ ...prev, [current]: url }));
      })
      .catch(err => {
        if (controller.signal.aborted) return;
        setError({ id: current, message: err instanceof ApiError
          ? err.message : 'Tạm thời chưa tải được ảnh biên lai. Vui lòng thử lại.' });
      });
    return () => controller.abort();
  }, [current, objectUrl, reloadTick]);

  useEffect(() => {
    const owned = urls.current;
    return () => owned.forEach(url => URL.revokeObjectURL(url));
  }, []);

  function move(step: number) {
    setSelected(prev => Math.max(0, Math.min(ids.length - 1, prev + step)));
  }

  function cancelDrag() {
    drag.current = null;
    if (slide.current) slide.current.style.translate = '';
  }

  function startDrag(event: PointerEvent<HTMLDivElement>) {
    if (!multiple || !event.isPrimary || event.button !== 0 || (window.visualViewport?.scale ?? 1) > 1 ||
        (event.target as HTMLElement).closest('button')) {
      cancelDrag();
      return;
    }
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function trackDrag(event: PointerEvent<HTMLDivElement>) {
    const start = drag.current;
    if (!start || start.id !== event.pointerId || !slide.current) return;
    const dx = event.clientX - start.x;
    const edge = dx > 0 ? index === 0 : index === ids.length - 1;
    slide.current.style.translate = `${dx * (edge ? 0.12 : 0.65)}px`;
  }

  function finishDrag(event: PointerEvent<HTMLDivElement>) {
    const start = drag.current;
    cancelDrag();
    if (!start || start.id !== event.pointerId) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (Math.abs(dx) >= 44 && Math.abs(dx) > Math.abs(dy) * 1.25) move(dx < 0 ? 1 : -1);
  }

  if (!current) return null;

  const placeholder = error?.id === current ? (
    <div role="alert" className="flex flex-col items-start gap-2.5 rounded-[16px] bg-surface-muted p-3.5 text-ink-2">
      <div className="flex items-start gap-2 text-[13.5px] font-semibold text-expense">
        <AlertIcon size={17} className="mt-0.5 shrink-0" />
        <span className="min-w-0 break-words">{error.message}</span>
      </div>
      <button type="button" className="bb-btn-secondary min-h-11 px-3.5 text-[13px]"
        onClick={() => { setError(null); setReloadTick(prev => prev + 1); }}>
        <RefreshIcon size={14} />
        Tải lại ảnh
      </button>
    </div>
  ) : (
    <div role="status" className={`flex flex-col items-center justify-center gap-2 rounded-[16px] bg-surface-muted px-4 text-center text-muted motion-safe:animate-pulse ${compact ? 'h-40' : 'h-56 sm:h-64'}`}>
      <ImageIcon size={22} className="text-draft" />
      <span className="text-[13px] font-semibold">Đang tải ảnh biên lai...</span>
    </div>
  );

  return (
    <>
      {objectUrl ? (
        <div className="overflow-hidden rounded-[16px] border border-border bg-surface-muted">
          <button type="button" onClick={() => dialog.current?.showModal()} aria-label="Phóng to ảnh biên lai"
            className="group relative flex w-full cursor-pointer items-center justify-center bg-surface-muted p-2 transition hover:bg-sidebar">
            <img src={objectUrl} alt={alt}
              className={`w-full rounded-[12px] object-contain ${compact ? 'max-h-[210px]' : 'max-h-[300px] sm:max-h-[360px]'}`} />
            <span className="pointer-events-none absolute right-3 bottom-3 inline-flex items-center gap-1.5 rounded-full bg-white/95 px-3 py-1 text-[12px] font-bold text-ink shadow-[0_3px_0_rgba(59,42,74,0.12)] transition group-hover:bg-sun">
              <ZoomInIcon size={14} />
              <span>Phóng to</span>
            </span>
          </button>
        </div>
      ) : placeholder}
      {multiple && (
        <div role="group" aria-label="Chọn ảnh biên lai" className="flex flex-wrap justify-center gap-1">
          {ids.map((id, i) => (
            <button key={id} type="button" aria-label={`Ảnh ${i + 1} trên ${ids.length}`}
              className="h-11 w-11 cursor-pointer rounded-full bg-surface-muted font-bold hover:text-accent aria-pressed:bg-sun aria-pressed:text-ink"
              aria-pressed={current === id} onClick={() => setSelected(i)}>{i + 1}</button>
          ))}
        </div>
      )}

      <dialog ref={dialog} aria-label="Xem ảnh biên lai phóng to" className="receipt-lightbox" onClose={cancelDrag}
        onClick={event => { if (event.target === event.currentTarget) event.currentTarget.close(); }}
        onKeyDown={event => {
          if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
            event.preventDefault();
            move(event.key === 'ArrowLeft' ? -1 : 1);
          }
        }}>
        <div className="flex h-full max-h-[92dvh] w-full max-w-[920px] min-h-0 flex-col gap-2 rounded-[24px] bg-canvas p-3 sm:p-4">
          <div className="flex items-center justify-between gap-3 px-1">
            <div className="flex min-w-0 items-center gap-2">
              <ImageIcon size={18} className="shrink-0 text-accent" />
              <span className="truncate font-display text-[17px] font-bold">
                <span className="sm:hidden">Ảnh biên lai</span>
                <span className="hidden sm:inline">{alt}</span>
              </span>
            </div>
            <button type="button" onClick={() => dialog.current?.close()}
              className="bb-btn-secondary min-h-[44px] shrink-0 px-3.5 text-[13.5px]">
              <CloseIcon size={15} />
              Đóng
            </button>
          </div>
          <div className={`flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-[16px] border border-border bg-surface-muted p-1 select-none ${multiple ? 'cursor-grab [touch-action:pan-y_pinch-zoom] active:cursor-grabbing' : ''}`}
            onPointerDown={startDrag} onPointerMove={trackDrag} onPointerUp={finishDrag} onPointerCancel={cancelDrag}>
            {objectUrl ? <img key={current} ref={slide} src={objectUrl} alt={alt} draggable={false}
              className="h-full w-full rounded-[12px] object-contain" /> : placeholder}
          </div>
          {multiple && (
            <div className="flex items-center justify-center gap-4">
              <button type="button" className="bb-btn-secondary size-[44px]" aria-label="Ảnh trước"
                disabled={index === 0} onClick={() => move(-1)}>
                <ChevronLeftIcon size={21} />
              </button>
              <span aria-live="polite" aria-atomic="true" className="bb-num min-w-14 text-center font-semibold">
                {index + 1} / {ids.length}
              </span>
              <button type="button" className="bb-btn-secondary size-[44px]" aria-label="Ảnh tiếp theo"
                disabled={index === ids.length - 1} onClick={() => move(1)}>
                <ChevronRightIcon size={21} />
              </button>
            </div>
          )}
        </div>
      </dialog>
    </>
  );
}

import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { isNativeAndroid } from '../lib/api';

export function LedgerDetailPanel({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const sideBySide = matchMedia('(min-width: 80rem)');
    const present = () => {
      if (dialog.open) dialog.close();
      if (sideBySide.matches && !isNativeAndroid()) dialog.open = true;
      else dialog.showModal();
    };
    present();
    sideBySide.addEventListener('change', present);
    return () => {
      sideBySide.removeEventListener('change', present);
      dialog.close();
    };
  }, []);

  return (
    <dialog ref={ref} aria-label="Chi tiết giao dịch" className="ledger-detail-panel"
      onCancel={event => {
        // Cancelling the file picker also bubbles a cancel event to the dialog.
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        onClose();
      }}
      onClick={event => {
        if (event.target === ref.current && ref.current.matches(':modal')) onClose();
      }}>
      <div className="bb-card flex min-w-0 flex-col gap-4 p-5">{children}</div>
    </dialog>
  );
}

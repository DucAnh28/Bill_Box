import React from 'react';
import type { Attachment, ReceiptVisualMeta } from '../../types/billbox';
import { formatFullDateVi, formatVnd } from '../../data/mockBillBox';
import { CloudDriveIcon } from './Icons';

interface ReceiptPreviewCardProps {
  title: string;
  amountVnd?: number;
  occurredAt: string;
  meta?: ReceiptVisualMeta;
  attachment?: Attachment;
  isFailed?: boolean;
  isColdRestoring?: boolean;
  onSimulateColdLoad?: () => void;
}

export function ReceiptPreviewCard({
  title,
  amountVnd,
  occurredAt,
  meta,
  attachment,
  isFailed = false,
  isColdRestoring = false,
  onSimulateColdLoad,
}: ReceiptPreviewCardProps) {
  const storageLabel =
    attachment?.storageState === 'hot_local'
      ? 'NVMe Hot'
      : attachment?.storageState === 'synced'
        ? 'NVMe + Drive'
        : attachment?.storageState === 'cold_drive_only'
          ? 'Google Drive (90d+)'
          : 'Ảnh WebP';

  const sizeKb = attachment ? Math.max(1, Math.round(attachment.byteSize / 1024)) : 42;

  return (
    <div className={`bb-receipt-mock ${isFailed ? 'is-failed' : ''}`}>
      <div className="bb-receipt-mock-top">
        <span className="bb-receipt-vendor">{meta?.bankOrVendor ?? 'Chứng từ WebP'}</span>
        <span className={`bb-storage-chip state-${attachment?.storageState ?? 'hot_local'}`}>
          <CloudDriveIcon size={12} />
          {storageLabel}
        </span>
      </div>

      <div className="bb-receipt-slip">
        <div className="bb-receipt-slip-head">
          <div className="bb-receipt-qr" aria-hidden="true">
            <svg width="38" height="38" viewBox="0 0 38 38" fill="none">
              <rect x="2" y="2" width="12" height="12" rx="2" stroke="currentColor" strokeWidth="2.2" />
              <rect x="6" y="6" width="4" height="4" fill="currentColor" />
              <rect x="24" y="2" width="12" height="12" rx="2" stroke="currentColor" strokeWidth="2.2" />
              <rect x="28" y="6" width="4" height="4" fill="currentColor" />
              <rect x="2" y="24" width="12" height="12" rx="2" stroke="currentColor" strokeWidth="2.2" />
              <rect x="6" y="28" width="4" height="4" fill="currentColor" />
              <path d="M18 5h3v4h-3zM18 14h4v3h-4zM18 22h6v3h-6zM25 18h4v5h-4zM31 24h5v4h-5zM24 30h8v5h-8z" fill="currentColor" />
            </svg>
          </div>
          <div className="bb-receipt-slip-title">
            <strong>{title}</strong>
            <span>{meta?.channel ?? 'WebP nén phía client'}</span>
          </div>
        </div>

        <div className={`bb-receipt-amount-box ${isFailed ? 'is-blurry' : ''}`}>
          <span className="bb-receipt-amount-label">Số tiền ghi nhận</span>
          <strong className="bb-mono-num">
            {isFailed ? '???.000 ₫ (mờ ký tự)' : amountVnd ? formatVnd(amountVnd) : '—'}
          </strong>
        </div>

        <dl className="bb-receipt-kv">
          <div>
            <dt>Mã giao dịch</dt>
            <dd className="bb-mono-num">{meta?.refCode ?? 'N/A'}</dd>
          </div>
          <div>
            <dt>Thời gian</dt>
            <dd className="bb-mono-num">{formatFullDateVi(occurredAt)}</dd>
          </div>
          <div>
            <dt>Chi tiết OCR</dt>
            <dd>{meta?.lineSummary ?? 'Biên lai chuyển khoản'}</dd>
          </div>
          <div>
            <dt>Địa điểm</dt>
            <dd>{meta?.location ?? 'Việt Nam'}</dd>
          </div>
        </dl>

        {attachment?.storageState === 'cold_drive_only' && onSimulateColdLoad && (
          <div className="bb-cold-banner">
            <p>Bản gốc đã chuyển sang Google Drive sau 90 ngày để tiết kiệm NVMe.</p>
            <button type="button" className="bb-btn bb-btn-secondary bb-btn-xs" onClick={onSimulateColdLoad}>
              {isColdRestoring ? 'Đang tải từ gog drive...' : 'Nạp lại xem ảnh từ Drive'}
            </button>
          </div>
        )}
      </div>

      <div className="bb-receipt-mock-foot">
        <span className="bb-mono-num">{attachment?.mimeType ?? 'image/webp'} · {sizeKb} KB</span>
        <span className="bb-mono-num" title={attachment?.localRelPath || attachment?.driveFileId}>
          {attachment?.localRelPath ? attachment.localRelPath.split('/').pop() : attachment?.driveFileId}
        </span>
      </div>
    </div>
  );
}

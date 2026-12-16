import { TransactionImages } from './TransactionImages';
import { compressReceiptImages } from '../lib/imageCompress';
import { useState, type FormEvent } from 'react';
import type { Category, Transaction, TransactionType } from '../types/api';
import { ApiError, deleteTransaction, updateTransaction } from '../lib/api';
import {
  formatCounterpartyAccount,
  formatDateTimeVi,
  formatSignedVnd,
  formatVnd,
  fromVietnamDateTimeLocalValue,
  parsePositiveVndInput,
  toVietnamDateTimeLocalValue,
} from '../lib/format';
import { AlertIcon, CheckIcon, CloseIcon, EditIcon, TrashIcon } from './Icons';
import { personalAmount, ReceiptSplit } from './ReceiptSplit';
import { ReceiptGallery } from './ReceiptImagePreview';

interface TransactionDetailsProps {
  transaction: Transaction;
  categories: Category[];
  savingEdit: boolean;
  setSavingEdit: (saving: boolean) => void;
  onClose: () => void;
  onUpdated: (transaction: Transaction) => void;
  onDeleted: () => void;
}

export function TransactionDetails({
  transaction, categories, savingEdit, setSavingEdit, onClose, onUpdated, onDeleted,
}: TransactionDetailsProps) {
  const [files, setFiles] = useState<File[]>([]);
  const [editing, setEditing] = useState(false);
  const [editType, setEditType] = useState<TransactionType>('expense');
  const [editAmount, setEditAmount] = useState<string>('');
  const [people, setPeople] = useState<string | null>(null);
  const [editCategoryId, setEditCategoryId] = useState<string>('');
  const [editMerchant, setEditMerchant] = useState<string>('');
  const [editCounterpartyBank, setEditCounterpartyBank] = useState<string>('');
  const [editCounterpartyAccount, setEditCounterpartyAccount] = useState<string>('');
  const [editOccurredAt, setEditOccurredAt] = useState<string>('');
  const [editNote, setEditNote] = useState<string>('');
  const [editError, setEditError] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState<boolean>(false);

  const startEditing = () => {
    setFiles([]);
    setEditType(transaction.type);
    setEditAmount(String(transaction.receiptTotalVnd ?? transaction.amountVnd));
    setPeople(transaction.receiptTotalVnd ? String(transaction.splitCount) : null);
    setEditCategoryId(transaction.categoryId ?? '');
    setEditMerchant(transaction.merchantOrCounterparty);
    setEditCounterpartyBank(transaction.counterpartyBank ?? '');
    setEditCounterpartyAccount(transaction.counterpartyAccount ?? '');
    setEditOccurredAt(toVietnamDateTimeLocalValue(transaction.occurredAt));
    setEditNote(transaction.note);
    setEditError(null);
    setConfirmingDelete(false);
    setEditing(true);
  };

  const handleEditTypeChange = (nextType: TransactionType) => {
    setEditType(nextType);
    if (editCategoryId) {
      const cat = categories.find(c => c.id === editCategoryId);
      if (cat && cat.type !== nextType) {
        setEditCategoryId('');
      }
    }
  };

  const submitEdit = async (confirmDraft: boolean) => {
    setEditError(null);

    const parsedAmount = parsePositiveVndInput(editAmount);
    if (parsedAmount === null) {
      setEditError('Số tiền phải là số nguyên dương lớn hơn 0 VND.');
      return;
    }

    const split = editType === 'expense' ? people : null;
    const share = personalAmount(parsedAmount, split);
    if (share === null) {
      setEditError('Kiểm tra lại số người chia hóa đơn.');
      return;
    }
    setSavingEdit(true);
    try {
      const wasDraft = transaction.status === 'draft_ai';
      const resp = await updateTransaction(transaction.id, {
        type: editType,
        amountVnd: share,
        splitCount: transaction.attachmentId && (split !== null || transaction.receiptTotalVnd) ? Number(split ?? 1) : undefined,
        receiptTotalVnd: split !== null ? parsedAmount : undefined,
        categoryId: editCategoryId ? editCategoryId : null,
        merchantOrCounterparty: editMerchant.trim(),
        counterpartyBank: editCounterpartyBank.trim(),
        counterpartyAccount: editCounterpartyAccount.trim(),
        note: editNote.trim(),
        occurredAt: fromVietnamDateTimeLocalValue(editOccurredAt),
        ...(confirmDraft && wasDraft ? { status: 'confirmed' as const } : {}),
      }, await compressReceiptImages(files));
      setFiles([]);

      onUpdated(resp.transaction);
      setEditing(false);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Không thể cập nhật giao dịch.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleSaveEditSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitEdit(transaction.status === 'draft_ai');
  };

  const handleDeleteSelected = async () => {
    setSavingEdit(true);
    setEditError(null);
    try {
      await deleteTransaction(transaction.id);
      onDeleted();
    } catch (err) {
      setEditError(err instanceof ApiError ? err.message : 'Không thể xóa giao dịch.');
    } finally {
      setSavingEdit(false);
    }
  };

  const editCategories = categories.filter(c => c.type === editType);
  const parsedEditPreview = parsePositiveVndInput(editAmount);

  return (
    <>
      <div className="flex items-start justify-between gap-2 border-b border-[#EAE2D6] pb-3">
        <div className="min-w-0">
          <h2 className="font-display text-[18px] font-bold text-[#3A3142]">
            {editing ? 'Chỉnh sửa giao dịch' : 'Chi tiết giao dịch'}
          </h2>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex rounded-full px-2.5 py-0.5 text-[12px] font-bold ${
                transaction.status === 'confirmed'
                  ? 'bg-[#E2F0E8] text-[#2F7559]'
                  : 'bg-[#F5EAD4] text-[#86592A]'
              }`}
            >
              {transaction.status === 'confirmed' ? 'Đã xác nhận' : 'Nháp AI'}
            </span>
            <span className="bb-num text-[12.5px] text-[#6B6175]">
              {formatDateTimeVi(transaction.occurredAt)}
            </span>
            {transaction.status === 'draft_ai' &&
              transaction.suggestionSource === 'account_memory' && (
                <span className="inline-flex rounded-full bg-[#E2F0E8] px-2.5 py-0.5 text-[12px] font-bold text-[#2F7559]">
                  Gợi ý từ lịch sử STK
                </span>
              )}
          </div>
        </div>
        <button
          type="button"
          onClick={editing ? () => setEditing(false) : startEditing}
          disabled={savingEdit}
          className="bb-btn-secondary ml-auto min-h-[44px] shrink-0 px-3 text-[13.5px]"
        >
          {editing ? 'Hủy sửa' : <><EditIcon size={16} /> Sửa</>}
        </button>
        <button
          type="button"
          aria-label="Đóng khung chi tiết"
          onClick={onClose}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[#6B6175] hover:bg-[#F5F0E8] hover:text-[#3A3142] cursor-pointer"
        >
          <CloseIcon size={17} />
        </button>
      </div>

      {editing && editError && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-[14px] bg-[#F7E6EA] px-3.5 py-3 text-[13.5px] font-semibold text-[#A8475B]"
        >
          <AlertIcon size={17} className="mt-0.5 shrink-0" />
          <span>{editError}</span>
        </div>
      )}

      {!editing && (
        <dl className="flex min-w-0 flex-col gap-3">
          <div>
            <dt className="text-[13.5px] font-semibold text-[#4E4557]">
              {transaction.type === 'income' ? 'Khoản thu' : 'Khoản chi'}
            </dt>
            <dd className={`bb-num font-display text-[22px] font-bold ${transaction.type === 'income' ? 'text-[#2F7559]' : 'text-[#A8475B]'}`}>
              {formatSignedVnd(transaction.amountVnd, transaction.type)}
            </dd>
          </div>
          {[
            ['Chia đều', transaction.receiptTotalVnd && `${formatVnd(transaction.receiptTotalVnd)} · ${transaction.splitCount} người`],
            ['Nơi chi / Đối tác', transaction.merchantOrCounterparty],
            ['Danh mục', categories.find(c => c.id === transaction.categoryId)?.name ?? 'Chưa phân loại'],
            ['Tài khoản đối tác', formatCounterpartyAccount(transaction.counterpartyBank, transaction.counterpartyAccount)],
            ['Ghi chú', transaction.note],
          ].filter(([, value]) => value).map(([label, value]) => (
            <div key={label}>
              <dt className="text-[13.5px] font-semibold text-[#4E4557]">{label}</dt>
              <dd className="whitespace-pre-wrap wrap-anywhere text-[15px]">{value}</dd>
            </div>
          ))}
        </dl>
      )}

      {transaction.attachmentId && (
        <div className="flex min-w-0 flex-col gap-2">
          <span className="text-[13.5px] font-semibold text-[#4E4557]">
            Ảnh biên lai đính kèm
          </span>
          <ReceiptGallery
            key={transaction.id}
            ids={transaction.attachmentIds ?? [transaction.attachmentId]}
            compact
            alt={`Ảnh biên lai của ${transaction.merchantOrCounterparty || 'giao dịch'}`}
          />
        </div>
      )}

      {editing && (
        <form onSubmit={handleSaveEditSubmit} className="flex flex-col gap-3.5" noValidate>
          <div className="grid grid-cols-2 rounded-full border border-[#DDD2C3] bg-[#F5F0E8] p-1">
            <button
              type="button"
              disabled={savingEdit}
              onClick={() => handleEditTypeChange('expense')}
              className={`min-h-[38px] rounded-full text-[13.5px] font-bold transition cursor-pointer ${
                editType === 'expense' ? 'bg-[#F1D592] text-[#3A3142]' : 'text-[#4E4557]'
              }`}
            >
              Khoản chi
            </button>
            <button
              type="button"
              disabled={savingEdit}
              onClick={() => handleEditTypeChange('income')}
              className={`min-h-[38px] rounded-full text-[13.5px] font-bold transition cursor-pointer ${
                editType === 'income' ? 'bg-[#F1D592] text-[#3A3142]' : 'text-[#4E4557]'
              }`}
            >
              Khoản thu
            </button>
          </div>

          <label className="flex flex-col gap-1.5">
            <span className="text-[13.5px] font-semibold text-[#4E4557]">{people !== null && editType === 'expense' ? 'Tổng hóa đơn (VND)' : 'Số tiền (VND)'}</span>
            <input
              type="text"
              inputMode="numeric"
              className="bb-input bb-num font-semibold"
              value={editAmount}
              onChange={(e) => setEditAmount(e.target.value)}
              disabled={savingEdit}
              required
            />
            <span className="bb-num text-[12.5px] text-[#6B6175]">
              {parsedEditPreview !== null
                ? people !== null && editType === 'expense'
                  ? formatVnd(parsedEditPreview)
                  : formatSignedVnd(parsedEditPreview, editType)
                : 'Nhập số nguyên dương > 0'}
            </span>
          </label>

          {transaction.attachmentId && editType === 'expense' && (
            <ReceiptSplit people={people} onChange={setPeople} total={parsedEditPreview} disabled={savingEdit} />
          )}

          <label className="flex flex-col gap-1.5">
            <span className="text-[13.5px] font-semibold text-[#4E4557]">Danh mục</span>
            <select
              className="bb-input"
              value={editCategoryId}
              onChange={(e) => setEditCategoryId(e.target.value)}
              disabled={savingEdit}
            >
              <option value="">Chưa phân loại (bỏ danh mục)</option>
              {editCategories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="text-[13.5px] font-semibold text-[#4E4557]">Nơi chi / Đối tác</span>
            <input
              type="text"
              className="bb-input"
              value={editMerchant}
              onChange={(e) => setEditMerchant(e.target.value)}
              maxLength={160}
              disabled={savingEdit}
            />
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="text-[13.5px] font-semibold text-[#4E4557]">
              Thời gian phát sinh (UTC+7)
            </span>
            <input
              type="datetime-local"
              className="bb-input bb-num"
              value={editOccurredAt}
              onChange={(e) => setEditOccurredAt(e.target.value)}
              disabled={savingEdit}
              required
            />
          </label>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1.5">
              <span className="text-[13.5px] font-semibold text-[#4E4557]">Ngân hàng nhận</span>
              <input
                type="text"
                className="bb-input"
                value={editCounterpartyBank}
                onChange={(e) => setEditCounterpartyBank(e.target.value)}
                placeholder="TCB, VCB, MB..."
                maxLength={32}
                disabled={savingEdit}
              />
            </label>

            <label className="flex flex-col gap-1.5">
              <span className="text-[13.5px] font-semibold text-[#4E4557]">
                Số tài khoản nhận (đầy đủ)
              </span>
              <input
                type="text"
                className="bb-input bb-num font-semibold"
                value={editCounterpartyAccount}
                onChange={(e) => setEditCounterpartyAccount(e.target.value)}
                placeholder="19036868123456"
                maxLength={40}
                disabled={savingEdit}
              />
            </label>
          </div>

          <label className="flex flex-col gap-1.5">
            <span className="text-[13.5px] font-semibold text-[#4E4557]">Ghi chú</span>
            <input
              type="text"
              className="bb-input"
              value={editNote}
              onChange={(e) => setEditNote(e.target.value)}
              maxLength={500}
              disabled={savingEdit}
            />
          </label>

          <TransactionImages files={files} onChange={setFiles} disabled={savingEdit}
            existing={transaction.attachmentIds?.length ?? (transaction.attachmentId ? 1 : 0)} />

          <div className="flex flex-col gap-2 pt-1">
            <button
              type="submit"
              disabled={savingEdit}
              className="bb-btn-primary min-h-[44px] w-full px-4 py-2.5 text-[14.5px]"
            >
              <CheckIcon size={16} />
              <span>
                {savingEdit
                  ? 'Đang lưu...'
                  : transaction.status === 'draft_ai'
                    ? 'Lưu & Xác nhận vào sổ'
                    : 'Lưu thay đổi'}
              </span>
            </button>

            {transaction.status === 'draft_ai' && (
              <button
                type="button"
                disabled={savingEdit}
                onClick={() => void submitEdit(false)}
                className="bb-btn-secondary min-h-[40px] w-full px-4 py-2 text-[13.5px]"
              >
                Chỉ lưu sửa (giữ trạng thái nháp)
              </button>
            )}

            <div className="mt-1 border-t border-[#EAE2D6] pt-3">
              {confirmingDelete ? (
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    disabled={savingEdit}
                    onClick={() => void handleDeleteSelected()}
                    className="bb-btn-danger min-h-[40px] flex-1 px-3.5 py-2 text-[13.5px]"
                  >
                    <TrashIcon size={15} />
                    <span>Xác nhận xóa</span>
                  </button>
                  <button
                    type="button"
                    disabled={savingEdit}
                    onClick={() => setConfirmingDelete(false)}
                    className="bb-btn-secondary min-h-[40px] px-3.5 py-2 text-[13.5px]"
                  >
                    Hủy
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={savingEdit}
                  onClick={() => setConfirmingDelete(true)}
                  className="bb-btn-danger min-h-[40px] w-full px-4 py-2 text-[13.5px]"
                >
                  <TrashIcon size={15} />
                  <span>Xóa giao dịch ({formatVnd(transaction.amountVnd)})</span>
                </button>
              )}
            </div>
          </div>
        </form>
      )}
    </>
  );
}

import React, { useState } from 'react';
import { z } from 'zod';
import { createComponentImplementation, useA2uiSurface } from '@a2ui/react';
import { CommonSchemas } from '@a2ui/web_core/v1_0';
import type {
  Attachment,
  BillBoxUser,
  Category,
  HealthResponse,
  TransactionType,
  UserInvite,
} from '../../types/billbox';
import { formatDateTimeVi } from '../../data/mockBillBox';
import { emitA2uiAction } from '../actionHelper';
import { CloudDriveIcon, PlusIcon, SettingsShieldIcon, TrashIcon } from './Icons';

export const SettingsViewApi = {
  name: 'BillBoxSettings',
  schema: z
    .object({
      categories: CommonSchemas.DynamicValue,
      attachments: CommonSchemas.DynamicValue,
      users: CommonSchemas.DynamicValue,
      invites: CommonSchemas.DynamicValue,
      health: CommonSchemas.DynamicValue,
    })
    .strict(),
};

export const SettingsView = createComponentImplementation(SettingsViewApi, ({ props, context }) => {
  const surface = useA2uiSurface();

  const categories = (Array.isArray(props.categories) ? props.categories : []) as Category[];
  const attachments = (Array.isArray(props.attachments) ? props.attachments : []) as Attachment[];
  const users = (Array.isArray(props.users) ? props.users : []) as BillBoxUser[];
  const invites = (Array.isArray(props.invites) ? props.invites : []) as UserInvite[];
  const health = (props.health ?? { status: 'ok', app: 'BillBox', dbSchema: 'billbox_prod', dbConnected: true }) as HealthResponse;

  const [catName, setCatName] = useState('');
  const [catType, setCatType] = useState<TransactionType>('expense');
  const [catColor, setCatColor] = useState('#0F766E');
  const [inviteEmail, setInviteEmail] = useState('');

  const hotCount = attachments.filter((a) => a.storageState === 'hot_local').length;
  const syncedCount = attachments.filter((a) => a.storageState === 'synced').length;
  const coldCount = attachments.filter((a) => a.storageState === 'cold_drive_only').length;
  const totalBytes = attachments.reduce((s, a) => s + a.byteSize, 0);

  const handleAddCategory = (e: React.FormEvent) => {
    e.preventDefault();
    if (!catName.trim()) return;
    emitA2uiAction(surface, context, 'add_category', {
      name: catName.trim(),
      type: catType,
      color: catColor,
    });
    setCatName('');
  };

  const handleSendInvite = (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteEmail.trim()) return;
    emitA2uiAction(surface, context, 'create_invite', {
      email: inviteEmail.trim(),
    });
    setInviteEmail('');
  };

  return (
    <div className="bb-stack-lg">
      {/* Row 1: Categories + Hybrid Storage & Zero-Peek Health */}
      <div className="bb-two-col">
        <section className="bb-panel">
          <div className="bb-panel-head">
            <div>
              <h2>Danh mục cá nhân</h2>
              <p>Phạm vi riêng từng user_id · Không dùng chung giữa các thành viên</p>
            </div>
          </div>

          <form className="bb-cat-add-form" onSubmit={handleAddCategory}>
            <input
              type="text"
              className="bb-input"
              placeholder="Tên danh mục mới..."
              value={catName}
              onChange={(e) => setCatName(e.target.value)}
              required
            />
            <select
              className="bb-select-sm"
              value={catType}
              onChange={(e) => setCatType(e.target.value as TransactionType)}
            >
              <option value="expense">Chi</option>
              <option value="income">Thu</option>
            </select>
            <input
              type="color"
              className="bb-color-input"
              value={catColor}
              onChange={(e) => setCatColor(e.target.value)}
              aria-label="Chọn màu danh mục"
            />
            <button type="submit" className="bb-btn bb-btn-primary bb-btn-sm">
              <PlusIcon size={14} />
              <span>Thêm</span>
            </button>
          </form>

          <div className="bb-cat-list">
            {categories.map((cat) => (
              <div key={cat.id} className="bb-cat-row">
                <div className="bb-cat-row-left">
                  <i className="bb-dot" style={{ backgroundColor: cat.color }} />
                  <strong>{cat.name}</strong>
                  <span className={`bb-mini-chip ${cat.type === 'income' ? 'is-income' : ''}`}>
                    {cat.type === 'income' ? 'Thu' : 'Chi'}
                  </span>
                </div>
                <button
                  type="button"
                  className="bb-icon-btn"
                  title="Xóa danh mục"
                  aria-label={`Xóa danh mục ${cat.name}`}
                  onClick={() => emitA2uiAction(surface, context, 'delete_category', { id: cat.id })}
                >
                  <TrashIcon size={14} />
                </button>
              </div>
            ))}
          </div>
        </section>

        <section className="bb-panel">
          <div className="bb-panel-head">
            <div>
              <h2>Kho hóa đơn lai &amp; Hệ thống</h2>
              <p>90 ngày NVMe nóng + lưu trữ lạnh Google Drive qua gog drive</p>
            </div>
          </div>

          <div className="bb-lifecycle-grid">
            <div className="bb-lifecycle-step">
              <span className="bb-storage-chip state-hot_local">hot_local</span>
              <strong className="bb-mono-num">{hotCount} tệp</strong>
              <p>Mới upload WebP lên NVMe, chờ worker đồng bộ Drive.</p>
            </div>
            <div className="bb-lifecycle-step">
              <span className="bb-storage-chip state-synced">synced</span>
              <strong className="bb-mono-num">{syncedCount} tệp</strong>
              <p>Đọc tức thì từ NVMe và đã sao lưu an toàn lên Google Drive.</p>
            </div>
            <div className="bb-lifecycle-step">
              <span className="bb-storage-chip state-cold_drive_only">cold_drive_only</span>
              <strong className="bb-mono-num">{coldCount} tệp</strong>
              <p>Sau 90 ngày xóa bản NVMe, tự nạp lại từ Drive khi xem.</p>
            </div>
          </div>

          <dl className="bb-health-dl">
            <div>
              <dt>API Health</dt>
              <dd className="bb-mono-num is-income">{health.status.toUpperCase()} · {health.app}</dd>
            </div>
            <div>
              <dt>Schema PostgreSQL</dt>
              <dd className="bb-mono-num">{health.dbSchema}</dd>
            </div>
            <div>
              <dt>Tổng dung lượng WebP</dt>
              <dd className="bb-mono-num">{Math.round(totalBytes / 1024)} KB</dd>
            </div>
            <div>
              <dt>Chứng từ</dt>
              <dd>
                <CloudDriveIcon size={13} /> {attachments.length} tệp
              </dd>
            </div>
          </dl>
        </section>
      </div>

      {/* Row 2: Zero-Peek Admin Invites & User Lifecycle */}
      <section className="bb-panel">
        <div className="bb-panel-head">
          <div>
            <h2>Quản lý lời mời 48h &amp; Tài khoản (Admin Zero-Peek)</h2>
            <p>
              Ranh giới bảo mật: Admin chỉ cấp/thu hồi lời mời email và bật/tắt tài khoản — không
              thể truy vấn giao dịch, số dư hay ảnh hóa đơn của bất kỳ thành viên nào.
            </p>
          </div>
          <span className="bb-zero-pill">
            <SettingsShieldIcon size={12} /> Zero-Peek Enforced
          </span>
        </div>

        <form className="bb-invite-form" onSubmit={handleSendInvite}>
          <input
            type="email"
            className="bb-input"
            placeholder="Nhập email người thân / thành viên để gửi lời mời 48h..."
            value={inviteEmail}
            onChange={(e) => setInviteEmail(e.target.value)}
            required
          />
          <button type="submit" className="bb-btn bb-btn-primary bb-btn-sm">
            <PlusIcon size={14} />
            <span>Gửi lời mời 48h</span>
          </button>
        </form>

        <div className="bb-two-col bb-admin-lists">
          <div>
            <h3 className="bb-subhead">Lời mời đã phát hành</h3>
            <div className="bb-admin-stack">
              {invites.map((inv) => {
                const isAccepted = Boolean(inv.acceptedAt);
                return (
                  <div key={inv.id} className="bb-admin-row">
                    <div>
                      <strong>{inv.email}</strong>
                      <span>
                        {isAccepted
                          ? `Đã kích hoạt lúc ${formatDateTimeVi(inv.acceptedAt!)}`
                          : `Hết hạn: ${formatDateTimeVi(inv.expiresAt)}`}
                      </span>
                    </div>
                    {isAccepted ? (
                      <span className="bb-status-pill status-confirmed">Đã nhận</span>
                    ) : (
                      <button
                        type="button"
                        className="bb-btn bb-btn-ghost bb-btn-xs"
                        onClick={() =>
                          emitA2uiAction(surface, context, 'revoke_invite', { id: inv.id })
                        }
                      >
                        Thu hồi
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div>
            <h3 className="bb-subhead">Tài khoản thành viên</h3>
            <div className="bb-admin-stack">
              {users.map((u) => (
                <div key={u.id} className="bb-admin-row">
                  <div>
                    <strong>
                      {u.displayName}{' '}
                      <small className="bb-role-tag">{u.role}</small>
                    </strong>
                    <span>{u.email}</span>
                  </div>
                  <button
                    type="button"
                    className={`bb-btn bb-btn-xs ${
                      u.status === 'active' ? 'bb-btn-secondary' : 'bb-btn-primary'
                    }`}
                    onClick={() =>
                      emitA2uiAction(surface, context, 'toggle_user_status', { id: u.id })
                    }
                  >
                    {u.status === 'active' ? 'Đang hoạt động' : 'Đã khóa · Mở lại'}
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
});

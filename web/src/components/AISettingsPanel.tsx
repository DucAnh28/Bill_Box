import { useEffect, useState, type FormEvent } from 'react';
import { ApiError, getAISettings, saveAISettings, type AISettings } from '../lib/api';
import { SparkReceiptIcon } from './Icons';
import { SettingsGroup } from './SettingsLayout';

export function AISettingsPanel({ onNotify }: { onNotify: (kind: 'success', text: string) => void }) {
  const [saved, setSaved] = useState<AISettings | null>(null);
  const [baseUrl, setBaseUrl] = useState('');
  const [model, setModel] = useState('');
  const [key, setKey] = useState('');
  const [removeKey, setRemoveKey] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);

  function showValues(config: AISettings) {
    setSaved(config);
    setBaseUrl(config.baseUrl);
    setModel(config.model);
    setKey('');
    setRemoveKey(false);
  }

  useEffect(() => {
    const controller = new AbortController();
    setError('');
    getAISettings(controller.signal).then(config => {
      if (!controller.signal.aborted) showValues(config);
    }).catch(() => {
      if (!controller.signal.aborted) setError('Không tải được cấu hình AI.');
    });
    return () => controller.abort();
  }, [retry]);

  const changedGateway = saved?.hasApiKey && baseUrl.trim().replace(/\/+$/, '') !== saved.baseUrl;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!saved || saving) return;
    if (changedGateway && !key.trim() && !removeKey) {
      setError('Hãy nhập khóa mới hoặc xóa khóa cũ khi đổi địa chỉ máy chủ AI.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const config = await saveAISettings({
        baseUrl: baseUrl.trim(), model: model.trim(),
        apiKey: removeKey ? '' : key.trim() || undefined,
      });
      showValues(config);
      onNotify('success', 'Đã lưu cấu hình AI cho lần quét tiếp theo.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Không lưu được cấu hình AI.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <SettingsGroup title="AI đọc hóa đơn" value={saved?.model || (saved ? 'Chưa thiết lập' : 'Cấu hình máy chủ')} icon={<SparkReceiptIcon />}>
      <form className="bb-card grid min-w-0 gap-3 p-4 text-[14px]" onSubmit={submit}>
        <p className="text-muted">Dùng chung cho mọi tài khoản. Khi quét, BillBox gửi ảnh và tên danh mục đến máy chủ đã lưu.</p>
        {error && <p role="alert" className="text-expense">{error}</p>}
        {!saved ? (error
          ? <button type="button" className="bb-btn-secondary min-h-11" onClick={() => setRetry(r => r + 1)}>Thử lại</button>
          : <p role="status">Đang tải cấu hình…</p>) : (
          <fieldset disabled={saving} className="grid min-w-0 gap-3">
            <label className="grid min-w-0 gap-1 font-semibold">Địa chỉ API
              <input className="bb-input" type="url" autoComplete="off" required maxLength={1024}
                placeholder="https://api.openai.com/v1" value={baseUrl} onChange={e => setBaseUrl(e.target.value)} />
            </label>
            <label className="grid min-w-0 gap-1 font-semibold">Mô hình AI
              <input className="bb-input" list="receipt-models" autoComplete="off" required maxLength={256}
                placeholder="Nhập hoặc chọn mã mô hình" value={model} onChange={e => setModel(e.target.value)} />
              <datalist id="receipt-models">
                <option value="gemini/gemini-3.5-flash-lite" />
                <option value="gpt-4o-mini" />
                <option value="gpt-4.1-mini" />
              </datalist>
            </label>
            <p className="text-[13px] text-muted">Dùng mô hình đọc được ảnh qua 9router hoặc API tương thích OpenAI Chat Completions.</p>
            <label className="grid min-w-0 gap-1 font-semibold">Khóa API
              <input className="bb-input" type="password" maxLength={4096} autoComplete="new-password" disabled={removeKey}
                placeholder={saved.hasApiKey ? 'Đã lưu khóa · Để trống để giữ nguyên' : 'Tùy máy chủ'}
                value={key} onChange={e => setKey(e.target.value)} />
            </label>
            {saved.hasApiKey && <label className="flex min-h-11 items-center gap-2">
              <input type="checkbox" checked={removeKey} onChange={e => { setRemoveKey(e.target.checked); setKey(''); }} />
              Xóa khóa đã lưu
            </label>}
            <button className="bb-btn-primary min-h-11 px-5 justify-self-start" disabled={!model.trim() || !baseUrl.trim()}>
              {saving ? 'Đang lưu…' : 'Lưu cấu hình AI'}
            </button>
          </fieldset>
        )}
      </form>
    </SettingsGroup>
  );
}

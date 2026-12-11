import type { ReactNode } from 'react';
import { ChevronRightIcon } from './Icons';

export function SettingsGroup({ title, value, icon, children }: {
  title: string;
  value?: string;
  icon: ReactNode;
  children: ReactNode;
}) {
  return (
    <details className="settings-group">
      <summary>
        <span className="settings-symbol" aria-hidden="true">{icon}</span>
        <span className="settings-group-label"><strong>{title}</strong>{value && <small>{value}</small>}</span>
        <ChevronRightIcon size={17} />
      </summary>
      <div className="settings-group-body">{children}</div>
    </details>
  );
}

export function ReminderTimeFields({ hour, minute, onHour, onMinute, disabled }: {
  hour: string;
  minute: string;
  onHour: (value: string) => void;
  onMinute: (value: string) => void;
  disabled: boolean;
}) {
  function field(label: string, value: string, change: (value: string) => void, range: string) {
    return (
      <label>
        <span>{label} ({range})</span>
        <input type="text" inputMode="numeric" maxLength={2} autoComplete="off" value={value}
          placeholder="00" onChange={e => change(e.target.value)}
          onFocus={e => e.target.select()}
          onBlur={() => { if (/^\d$/.test(value)) change(value.padStart(2, '0')); }} />
      </label>
    );
  }
  return (
    <fieldset className="settings-time" disabled={disabled}>
      <legend>Giờ nhắc mỗi ngày · 24 giờ</legend>
      <div>{field('Giờ', hour, onHour, '0–23')}<b aria-hidden="true">:</b>{field('Phút', minute, onMinute, '0–59')}</div>
    </fieldset>
  );
}

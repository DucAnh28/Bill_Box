import { LocalNotifications } from '@capacitor/local-notifications';
import { isNativeAndroid } from './mobile';
import { listDeposits } from './api';
import { depositDay } from './deposits';

// Serialize reconciliation so a logout or a second save cannot leave an old alarm behind.
let queue: Promise<unknown> = Promise.resolve();
export function syncDepositReminders(
  owner: string | null,
  ask = false,
): Promise<boolean> {
  if (!isNativeAndroid()) return Promise.resolve(true);
  const task = queue.then(async () => {
    const deposits = owner ? await listDeposits() : [];
    const today = depositDay();
    const active = deposits.filter((d) => !d.decision && d.maturity >= today);
    const { notifications } = await LocalNotifications.getPending();
    const pending = notifications.filter((n) => n.extra?.kind === 'deposit');
    const wanted = new Map(active.map((d) => [d.reminderId, d.id]));
    const obsolete = pending.filter(
      (n) => n.extra.owner !== owner || wanted.get(n.id) !== n.extra.depositId,
    );
    if (obsolete.length)
      await LocalNotifications.cancel({
        notifications: obsolete.map(({ id }) => ({ id })),
      });
    const key = 'billbox.deposit.alarms';
    if (!owner) {
      localStorage.removeItem(key);
      return true;
    }
    if (!active.length && !ask) return true;
    let { display } = await LocalNotifications.checkPermissions();
    if (ask && display !== 'granted')
      ({ display } = await LocalNotifications.requestPermissions());
    if (display !== 'granted' || !(await LocalNotifications.areEnabled()).value)
      return false;
    const previous = new Set<string>(
      JSON.parse(localStorage.getItem(key) || '[]'),
    );
    const existing = new Set(
      pending
        .filter((n) => n.extra.owner === owner)
        .map((n) => n.extra.depositId),
    );
    const toSchedule = active.filter((d) => {
      if (existing.has(d.id)) return false;
      // A one-shot alarm already delivered this morning must not repeat on resume.
      return !(
        previous.has(d.id) &&
        Date.parse(d.maturity + 'T09:00:00+07:00') <= Date.now()
      );
    });
    if (toSchedule.length)
      await LocalNotifications.schedule({
        notifications: toSchedule.map((d) => ({
          id: d.reminderId,
          title: 'Sổ tiền gửi đến hạn',
          body: 'Mở BillBox để chọn gửi tiếp hoặc tất toán.',
          smallIcon: 'ic_stat_billbox',
          extra: { kind: 'deposit', owner, depositId: d.id },
          schedule: {
            at: new Date(
              Math.max(
                Date.now() + 1500,
                Date.parse(d.maturity + 'T09:00:00+07:00'),
              ),
            ),
            allowWhileIdle: true,
          },
        })),
      });
    localStorage.setItem(key, JSON.stringify(active.map((d) => d.id)));
    return true;
  });
  queue = task.catch(() => undefined);
  return task;
}
export function listenDepositTaps(open: (owner: string, id: string) => void) {
  if (!isNativeAndroid()) return;
  const listener = LocalNotifications.addListener(
    'localNotificationActionPerformed',
    (event) => {
      const data = event.notification.extra;
      if (data?.kind === 'deposit') open(data.owner, data.depositId);
    },
  );
  return () => {
    void listener.then((handle) => handle.remove());
  };
}

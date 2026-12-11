export function parseReminderTime(hourText: string, minuteText: string) {
  if (!/^\d{1,2}$/.test(hourText) || !/^\d{1,2}$/.test(minuteText)) return null;
  const hour = Number(hourText);
  const minute = Number(minuteText);
  return hour < 24 && minute < 60 ? { hour, minute } : null;
}

export function dailyReminderSchedule(hour: number, minute: number) {
  return { on: { hour, minute, second: 0 }, allowWhileIdle: true };
}

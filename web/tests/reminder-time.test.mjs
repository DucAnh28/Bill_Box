import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dailyReminderSchedule, parseReminderTime } from '../src/lib/reminderTime.ts';

test('reminders accept a 24-hour clock, midnight and individual minutes', () => {
  assert.deepEqual(parseReminderTime('0', '00'), { hour: 0, minute: 0 });
  assert.deepEqual(parseReminderTime('09', '3'), { hour: 9, minute: 3 });
  assert.deepEqual(parseReminderTime('23', '59'), { hour: 23, minute: 59 });
});

test('incomplete, non-numeric and out-of-range times cannot be scheduled', () => {
  for (const [h, m] of [['24','00'], ['12','60'], ['','00'], ['11',''], ['1x','4'], ['-1','0'], ['1','3.5']]) {
    assert.equal(parseReminderTime(h, m), null);
  }
});

test('Android receives a wall-clock trigger at the selected minute without an interval override', () => {
  for (const [hour, minute] of [[0, 0], [23, 59]]) {
    const schedule = dailyReminderSchedule(hour, minute);
    assert.equal(schedule.every, undefined);
    assert.deepEqual(schedule.on, { hour, minute, second: 0 });
  }
});

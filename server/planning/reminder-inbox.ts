import { all, db, run } from '../db.ts'

db.exec(`
  CREATE TABLE IF NOT EXISTS reminder_notices (
    reminder TEXT NOT NULL REFERENCES draft_reminders(id) ON DELETE CASCADE,
    due INTEGER NOT NULL, uid INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
    created INTEGER NOT NULL, seen_at INTEGER, PRIMARY KEY(reminder,due)
  );
  CREATE INDEX IF NOT EXISTS reminder_notice_owner ON reminder_notices(uid,created);
`)

const indiaOffset = 330 * 60_000

/** Publish up to one durable inbox entry per occurrence, including overdue occurrences from downtime. */
export function deliverDueReminders(now = Date.now()) {
  const hour = new Date(now + indiaOffset).getUTCHours()
  return run(
    `INSERT OR IGNORE INTO reminder_notices(reminder,due,uid,created)
     SELECT r.id,r.due,r.uid,? FROM draft_reminders r
     JOIN reminder_settings s ON s.uid=r.uid
     WHERE r.status='active' AND r.due<=? AND json_extract(s.body,'$.enabled')=1
       AND NOT EXISTS(SELECT 1 FROM reminder_notices n WHERE n.reminder=r.id AND n.due=r.due)
       AND NOT (
         CASE WHEN json_extract(s.body,'$.quietStart') > json_extract(s.body,'$.quietEnd')
           THEN ? >= json_extract(s.body,'$.quietStart') OR ? < json_extract(s.body,'$.quietEnd')
           ELSE ? >= json_extract(s.body,'$.quietStart') AND ? < json_extract(s.body,'$.quietEnd')
         END
       )
     ORDER BY r.due,r.id LIMIT 100`,
    now,
    now,
    hour,
    hour,
    hour,
    hour,
  ).changes
}

export function reminderInbox(uid: number) {
  return all<{
    id: string
    due: number
    received: number
    seen: number | null
    label: string
    actionable: number
  }>(
    `SELECT n.reminder id,n.due,n.created received,n.seen_at seen,r.label,
       (r.status='active' AND r.due=n.due) actionable
     FROM reminder_notices n JOIN draft_reminders r ON r.id=n.reminder AND r.uid=n.uid
     WHERE n.uid=? ORDER BY n.created DESC,n.due DESC,n.reminder LIMIT 50`,
    uid,
  )
}

export function acknowledgeReminder(uid: number, id: string, due: number, now = Date.now()) {
  return run(
    'UPDATE reminder_notices SET seen_at=COALESCE(seen_at,MAX(created,?)) WHERE uid=? AND reminder=? AND due=?',
    now,
    uid,
    id,
    due,
  ).changes
}

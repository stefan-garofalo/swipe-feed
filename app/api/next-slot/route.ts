import { ownerRoute } from '@/lib/route';
import { json } from '@/lib/http';
import { nextAutoSlot } from '@/lib/schedule/service';
import { scheduleInfo } from '@/lib/feed/requests';

/** The time "Schedule" would pick right now, shown in the post sheet before you confirm. */
export const GET = ownerRoute(async (_req, db) => json({ at: (await nextAutoSlot(db)).toISOString(), schedule: await scheduleInfo(db) }));

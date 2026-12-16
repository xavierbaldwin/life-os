import { addDaysOff, getState, logWeek, removeDayOff, setSchool, setWeekNote, siteHours } from '@/lib/apprentice';
import { isDateStr } from '@/lib/time';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

const reply = async () => {
  const [state, site] = await Promise.all([getState(), siteHours().catch(() => ({}))]);
  return Response.json({ state, site }, { headers: { 'Cache-Control': 'no-store' } });
};

export async function GET() {
  return reply();
}

export async function POST(req: Request) {
  const b = await req.json().catch(() => ({}));
  try {
    switch (b.action) {
      case 'week':
        if (!isDateStr(b.date)) throw new Error('date required');
        await logWeek(b.date, b.hours === null || b.hours === '' ? null : Number(b.hours), typeof b.note === 'string' ? b.note : undefined);
        break;
      case 'note':
        if (!isDateStr(b.date)) throw new Error('date required');
        await setWeekNote(b.date, String(b.note || ''));
        break;
      case 'dayoff':
        if (!isDateStr(b.from)) throw new Error('from date required');
        await addDaysOff(b.from, isDateStr(b.to) ? b.to : b.from, String(b.label || 'Day off').slice(0, 60));
        break;
      case 'removeDayoff':
        if (!isDateStr(b.day)) throw new Error('day required');
        await removeDayOff(b.day);
        break;
      case 'school':
        if (![1, 2, 3, 4].includes(Number(b.level))) throw new Error('level 1–4');
        await setSchool(Number(b.level), isDateStr(b.start) ? b.start : null, isDateStr(b.end) ? b.end : null);
        break;
      default:
        throw new Error('unknown action');
    }
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
  return reply();
}

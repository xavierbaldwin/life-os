import { redirect } from 'next/navigation';
import { localDate } from '@/lib/time';

export const dynamic = 'force-dynamic';

export default function Home() {
  redirect(`/day/${localDate()}`);
}

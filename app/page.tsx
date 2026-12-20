import { redirect } from 'next/navigation';
import { isOwner } from '@/lib/auth';
import FeedApp from '@/components/FeedApp';

export const dynamic = 'force-dynamic';

export default async function Page() {
  if (!(await isOwner())) redirect('/login');
  return <FeedApp />;
}

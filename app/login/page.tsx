import { redirect } from 'next/navigation';
import { isOwner } from '@/lib/auth';
import LoginForm from './LoginForm';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Sign in · Feed' };

export default async function LoginPage() {
  if (await isOwner()) redirect('/');
  return <LoginForm />;
}

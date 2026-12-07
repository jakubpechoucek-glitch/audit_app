'use client';
import { Alert, Button, Card, CardContent, CardHeader, CardTitle } from '@audit/ui';
import { useQuery } from '@tanstack/react-query';
import { ShieldCheck } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { api, ApiError } from '@/lib/api';

function Login() {
  const router = useRouter();
  const next = useSearchParams().get('next') || '/';
  const cfg = useQuery({ queryKey: ['auth-config'], queryFn: () => api<any>('/auth/config') });
  const users = useQuery({
    queryKey: ['dev-users'],
    queryFn: () => api<any[]>('/auth/dev/users'),
    enabled: cfg.data?.mode === 'dev',
  });
  const [err, setErr] = useState('');
  const devLogin = async (email: string) => {
    try {
      await api('/auth/dev/login', { body: { email } });
      router.replace(next.startsWith('/') ? next : '/');
    } catch (e) {
      setErr((e as ApiError).message);
    }
  };
  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center space-y-5 p-4">
      <div className="space-y-3 text-center">
        <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-primary text-white shadow-lg shadow-indigo-500/30">
          <ShieldCheck className="h-7 w-7" aria-hidden />
        </span>
        <h1 className="text-2xl font-semibold tracking-tight">Internal Audit Management Platform</h1>
        <p className="text-sm text-muted-foreground">Annual risk-based audit planning</p>
      </div>
      {cfg.data?.devAuthWarning && (
        <Alert tone="danger" title={cfg.data.devAuthWarning}>
          This identity provider exists for local development only and cannot be enabled in production.
        </Alert>
      )}
      {err && <Alert tone="danger">{err}</Alert>}
      {cfg.data?.mode === 'oidc' && (
        <Card>
          <CardHeader>
            <CardTitle>Sign in</CardTitle>
          </CardHeader>
          <CardContent>
            <Button asChild>
              <a href="/api/auth/oidc/login">Sign in with your organisation account</a>
            </Button>
          </CardContent>
        </Card>
      )}
      {cfg.data?.mode === 'dev' && (
        <Card>
          <CardHeader>
            <CardTitle>Choose a demo user</CardTitle>
          </CardHeader>
          <CardContent>
            {users.isLoading && <p>Loading…</p>}
            {users.data?.length === 0 && (
              <p className="text-sm">
                No demo users found. Run <code>pnpm db:seed</code>.
              </p>
            )}
            <ul className="space-y-2">
              {users.data?.map((u) => (
                <li
                  key={u.id}
                  className="flex items-center justify-between gap-3 rounded-xl border bg-background p-3 transition-colors hover:bg-accent/40"
                >
                  <span className="text-sm">
                    <b>{u.display_name}</b>
                    <br />
                    <span className="text-muted-foreground">{u.roles.join(', ') || 'no role'}</span>
                  </span>
                  <Button size="sm" onClick={() => devLogin(u.email)}>
                    Sign in
                  </Button>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </main>
  );
}
export default function Page() {
  return (
    <Suspense>
      <Login />
    </Suspense>
  );
}

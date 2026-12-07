'use client';
import { useQuery } from '@tanstack/react-query';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useContext, useEffect } from 'react';
import { api, ApiError, setCsrf } from './api';

export interface Me {
  id: string;
  email: string;
  displayName: string;
  timezone: string;
  roles: string[];
  permissions: string[];
  csrfToken: string;
  authMethod: string;
}
const Ctx = createContext<Me | null>(null);
export const useMe = () => {
  const m = useContext(Ctx);
  if (!m) throw new Error('useMe outside AuthGate');
  return m;
};
export const useCan = () => {
  const m = useMe();
  return (p: string) => m.permissions.includes(p);
};

export function AuthGate({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const path = usePathname();
  const q = useQuery({
    queryKey: ['me'],
    queryFn: () => api<Me>('/auth/me'),
    retry: false,
    staleTime: 60_000,
  });
  useEffect(() => {
    if (q.data) setCsrf(q.data.csrfToken);
  }, [q.data]);
  useEffect(() => {
    if (q.error instanceof ApiError && q.error.status === 401)
      router.replace(`/login?next=${encodeURIComponent(path)}`);
  }, [q.error, router, path]);
  if (q.isLoading)
    return (
      <p role="status" className="p-8 text-sm">
        Loading…
      </p>
    );
  if (!q.data)
    return (
      <p role="status" className="p-8 text-sm">
        Redirecting to sign-in…
      </p>
    );
  setCsrf(q.data.csrfToken);
  return <Ctx.Provider value={q.data}>{children}</Ctx.Provider>;
}

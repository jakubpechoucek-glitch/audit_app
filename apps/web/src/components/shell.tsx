'use client';
import { Alert, Button, cn } from '@audit/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, Menu, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useCan, useMe } from '@/lib/auth';
import { fmtDateTime } from '@/lib/format';

const NAV: Array<{ href: string; label: string; perm?: string | string[] }> = [
  { href: '/', label: 'Dashboard', perm: 'dashboard.view' },
  { href: '/cycles', label: 'Audit cycles', perm: 'cycle.view' },
  { href: '/universe', label: 'Audit universe', perm: ['universe.view.all', 'universe.view.own'] },
  { href: '/assessments', label: 'Risk assessments', perm: 'assessment.view' },
  { href: '/calibration', label: 'Calibration', perm: 'assessment.review' },
  { href: '/approvals', label: 'Approvals' },
  { href: '/plans', label: 'Annual plan', perm: 'plan.view' },
  { href: '/audit-log', label: 'Audit log', perm: 'auditlog.view' },
  { href: '/config', label: 'Configuration', perm: 'config.view' },
  { href: '/admin/users', label: 'Users & access', perm: 'admin.users' },
  { href: '/admin/modules', label: 'Modules', perm: 'admin.modules.view' },
  { href: '/help', label: 'Help' },
];

export function Shell({ children }: { children: React.ReactNode }) {
  const me = useMe();
  const can = useCan();
  const path = usePathname();
  const router = useRouter();
  const qc = useQueryClient();
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => setMenuOpen(false), [path]); // close the drawer after navigating
  const cfg = useQuery({ queryKey: ['auth-config'], queryFn: () => api<any>('/auth/config') });
  const inbox = useQuery({
    queryKey: ['inbox-count'],
    queryFn: () => api<any[]>('/approvals/inbox'),
    refetchInterval: 60_000,
  });
  const pending = inbox.data?.filter((i) => i.canDecide).length ?? 0;
  const logout = async () => {
    await api('/auth/logout', { method: 'POST', body: {} });
    qc.clear();
    router.replace('/login');
  };
  return (
    <div className="min-h-screen">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-background focus:p-2"
      >
        Skip to content
      </a>
      {cfg.data?.devAuthWarning && (
        <div className="bg-red-700 px-3 py-1 text-center text-xs font-semibold text-white" role="alert">
          {cfg.data.devAuthWarning}
        </div>
      )}
      <header className="flex items-center justify-between gap-2 border-b bg-primary px-3 py-2 text-primary-foreground md:px-4">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            aria-label={menuOpen ? 'Close menu' : 'Open menu'}
            aria-expanded={menuOpen}
            aria-controls="main-nav"
            className="rounded p-1 hover:bg-white/10 md:hidden"
            onClick={() => setMenuOpen((o) => !o)}
          >
            {menuOpen ? <X className="h-6 w-6" /> : <Menu className="h-6 w-6" />}
          </button>
          <span className="truncate font-semibold">
            <span className="md:hidden">Audit Platform</span>
            <span className="hidden md:inline">Internal Audit Management Platform</span>
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-2 text-sm md:gap-3">
          <Notifications />
          <span title={me.roles.join(', ')} className="hidden md:inline">
            {me.displayName} <span className="opacity-75">· {me.roles.join(', ') || 'no role'}</span>
          </span>
          <Button size="sm" variant="secondary" onClick={logout}>
            Sign out
          </Button>
        </div>
      </header>
      <div className="flex">
        {menuOpen && (
          <div
            className="fixed inset-0 z-30 bg-black/40 md:hidden"
            aria-hidden
            onClick={() => setMenuOpen(false)}
          />
        )}
        <nav
          id="main-nav"
          aria-label="Main"
          className={cn(
            'w-52 shrink-0 border-r bg-muted/40 p-2',
            // phones: slide-over drawer under the header; ≥ md: permanent sidebar
            menuOpen
              ? 'fixed bottom-0 left-0 top-[4.75rem] z-40 block w-64 overflow-y-auto bg-background shadow-xl'
              : 'hidden',
            'md:static md:block md:w-52 md:bg-muted/40 md:shadow-none',
          )}
        >
          <div className="mb-2 border-b px-3 pb-2 text-xs md:hidden">
            <p className="font-medium">{me.displayName}</p>
            <p className="text-muted-foreground">{me.roles.join(', ') || 'no role'}</p>
          </div>
          <ul className="space-y-0.5">
            {NAV.filter((n) => !n.perm || [n.perm].flat().some((p) => can(p))).map((n) => {
              const active = n.href === '/' ? path === '/' : path.startsWith(n.href);
              return (
                <li key={n.href}>
                  <Link
                    href={n.href}
                    aria-current={active ? 'page' : undefined}
                    className={cn(
                      'flex items-center justify-between rounded px-3 py-1.5 text-sm hover:bg-accent',
                      active && 'bg-accent font-semibold',
                    )}
                  >
                    {n.label}
                    {n.href === '/approvals' && pending > 0 && (
                      <span
                        className="rounded-full bg-primary px-2 text-xs text-primary-foreground"
                        aria-label={`${pending} pending`}
                      >
                        {pending}
                      </span>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
        <main id="main" className="min-w-0 flex-1 p-3 md:p-5">
          {children}
        </main>
      </div>
    </div>
  );
}

function Notifications() {
  const [open, setOpen] = useState(false);
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['notifications'],
    queryFn: () => api<any[]>('/notifications'),
    refetchInterval: 60_000,
  });
  const unread = q.data?.filter((n) => !n.read_at).length ?? 0;
  const read = async (id: string) => {
    await api(`/notifications/${id}/read`, { method: 'POST', body: {} });
    qc.invalidateQueries({ queryKey: ['notifications'] });
  };
  return (
    <div className="relative">
      <button
        aria-label={`Notifications (${unread} unread)`}
        aria-expanded={open}
        className="relative rounded p-1 hover:bg-white/10"
        onClick={() => setOpen((o) => !o)}
      >
        <Bell className="h-5 w-5" />
        {unread > 0 && (
          <span className="absolute -right-1 -top-1 rounded-full bg-red-600 px-1 text-[10px]">{unread}</span>
        )}
      </button>
      {open && (
        <div className="absolute right-0 z-30 mt-2 w-80 rounded-md border bg-background p-2 text-foreground shadow-lg">
          {!q.data?.length && <p className="p-2 text-sm text-muted-foreground">No notifications.</p>}
          <ul className="max-h-80 space-y-1 overflow-auto">
            {q.data?.map((n) => (
              <li key={n.id} className={cn('rounded p-2 text-sm', !n.read_at && 'bg-accent')}>
                <p className="font-medium">{n.title}</p>
                {n.body && <p className="text-xs text-muted-foreground">{n.body}</p>}
                <p className="mt-1 flex items-center justify-between text-xs text-muted-foreground">
                  {fmtDateTime(n.created_at)}
                  <span className="space-x-2">
                    {n.link && (
                      <Link className="underline" href={n.link} onClick={() => setOpen(false)}>
                        Open
                      </Link>
                    )}
                    {!n.read_at && (
                      <button className="underline" onClick={() => read(n.id)}>
                        Mark read
                      </button>
                    )}
                  </span>
                </p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
export { Alert };

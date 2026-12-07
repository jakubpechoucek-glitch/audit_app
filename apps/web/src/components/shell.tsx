'use client';
import { Alert, Button, cn } from '@audit/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bell,
  CalendarDays,
  CalendarRange,
  CircleHelp,
  ClipboardCheck,
  Building2,
  LayoutDashboard,
  ListChecks,
  Menu,
  ScrollText,
  Scale,
  Settings2,
  ShieldCheck,
  Boxes,
  Users,
  X,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useCan, useMe } from '@/lib/auth';
import { fmtDateTime } from '@/lib/format';

const NAV: Array<{ href: string; label: string; icon: LucideIcon; perm?: string | string[] }> = [
  { href: '/', label: 'Dashboard', icon: LayoutDashboard, perm: 'dashboard.view' },
  { href: '/cycles', label: 'Audit cycles', icon: CalendarRange, perm: 'cycle.view' },
  {
    href: '/universe',
    label: 'Audit universe',
    icon: Building2,
    perm: ['universe.view.all', 'universe.view.own'],
  },
  { href: '/assessments', label: 'Risk assessments', icon: ClipboardCheck, perm: 'assessment.view' },
  { href: '/calibration', label: 'Calibration', icon: Scale, perm: 'assessment.review' },
  { href: '/approvals', label: 'Approvals', icon: ListChecks },
  { href: '/plans', label: 'Annual plan', icon: CalendarDays, perm: 'plan.view' },
  { href: '/audit-log', label: 'Audit log', icon: ScrollText, perm: 'auditlog.view' },
  { href: '/config', label: 'Configuration', icon: Settings2, perm: 'config.view' },
  { href: '/admin/users', label: 'Users & access', icon: Users, perm: 'admin.users' },
  { href: '/admin/modules', label: 'Modules', icon: Boxes, perm: 'admin.modules.view' },
  { href: '/help', label: 'Help', icon: CircleHelp },
];

const initials = (name: string) =>
  name
    .replace(/^Demo\s+/i, '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');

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
  const roles = me.roles.join(', ') || 'no role';
  return (
    <div className="min-h-screen md:flex">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-background focus:p-2"
      >
        Skip to content
      </a>
      {menuOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-900/50 backdrop-blur-sm md:hidden"
          aria-hidden
          onClick={() => setMenuOpen(false)}
        />
      )}
      <nav
        id="main-nav"
        aria-label="Main"
        className={cn(
          'w-64 shrink-0 flex-col bg-[hsl(var(--sidebar))] text-slate-300',
          // phones: slide-over drawer; ≥ md: permanent sidebar
          menuOpen ? 'fixed inset-y-0 left-0 z-40 flex overflow-y-auto shadow-2xl' : 'hidden',
          'md:sticky md:top-0 md:flex md:h-screen md:w-60 md:overflow-y-auto',
        )}
      >
        <div className="flex items-center justify-between gap-2 px-4 py-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary text-white shadow-lg shadow-indigo-900/40">
              <ShieldCheck className="h-5 w-5" aria-hidden />
            </span>
            <span className="leading-tight">
              <span className="block text-sm font-semibold text-white">Audit Platform</span>
              <span className="block text-[11px] text-slate-400">Internal Audit</span>
            </span>
          </div>
          <button
            type="button"
            aria-label="Close menu"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white md:hidden"
            onClick={() => setMenuOpen(false)}
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <ul className="flex-1 space-y-0.5 px-3 pb-3">
          {NAV.filter((n) => !n.perm || [n.perm].flat().some((p) => can(p))).map((n) => {
            const active = n.href === '/' ? path === '/' : path.startsWith(n.href);
            const Icon = n.icon;
            return (
              <li key={n.href}>
                <Link
                  href={n.href}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors hover:bg-white/10 hover:text-white md:py-2',
                    active && 'bg-white/10 text-white shadow-inner',
                  )}
                >
                  <Icon
                    className={cn(
                      'h-[18px] w-[18px] shrink-0',
                      active ? 'text-indigo-300' : 'text-slate-400',
                    )}
                    aria-hidden
                  />
                  <span className="flex-1">{n.label}</span>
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
        <div className="m-3 flex items-center gap-3 rounded-xl bg-white/5 p-3 md:hidden">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-white">
            {initials(me.displayName)}
          </span>
          <div className="min-w-0 text-xs">
            <p className="truncate font-medium text-white">{me.displayName}</p>
            <p className="truncate text-slate-400">{roles}</p>
          </div>
        </div>
      </nav>
      <div className="flex min-w-0 flex-1 flex-col">
        {cfg.data?.devAuthWarning && (
          <div className="bg-red-700 px-3 py-1 text-center text-xs font-semibold text-white" role="alert">
            {cfg.data.devAuthWarning}
          </div>
        )}
        <header className="sticky top-0 z-20 flex items-center justify-between gap-2 border-b bg-card/85 px-3 py-2 backdrop-blur md:px-6">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              aria-label="Open menu"
              aria-expanded={menuOpen}
              aria-controls="main-nav"
              className="rounded-lg p-2 text-foreground hover:bg-accent md:hidden"
              onClick={() => setMenuOpen(true)}
            >
              <Menu className="h-6 w-6" />
            </button>
            <span className="truncate text-sm font-semibold md:text-base">
              <span className="md:hidden">Audit Platform</span>
              <span className="hidden md:inline">Internal Audit Management Platform</span>
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1 text-sm md:gap-3">
            <Notifications />
            <span title={roles} className="hidden items-center gap-2 md:flex">
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-accent text-xs font-semibold text-accent-foreground">
                {initials(me.displayName)}
              </span>
              <span className="leading-tight">
                <span className="block text-sm font-medium">{me.displayName}</span>
                <span className="block text-xs text-muted-foreground">{roles}</span>
              </span>
            </span>
            <Button size="sm" variant="outline" onClick={logout}>
              Sign out
            </Button>
          </div>
        </header>
        <main id="main" className="mx-auto w-full min-w-0 max-w-[1400px] flex-1 p-3 md:p-6">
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
        className="relative rounded-lg p-2 text-muted-foreground hover:bg-accent hover:text-accent-foreground"
        onClick={() => setOpen((o) => !o)}
      >
        <Bell className="h-5 w-5" />
        {unread > 0 && (
          <span className="absolute -right-1 -top-1 rounded-full bg-red-600 px-1 text-[10px] text-white">
            {unread}
          </span>
        )}
      </button>
      {open && (
        <div className="absolute right-0 z-50 mt-2 w-[min(20rem,calc(100vw-1.5rem))] rounded-xl border bg-card p-2 text-foreground shadow-xl">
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

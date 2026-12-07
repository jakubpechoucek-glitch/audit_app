'use client';
import { Alert, Badge, Spinner } from '@audit/ui';
import { ApiError } from '@/lib/api';
import { label, statusTone } from '@/lib/format';

export const StatusBadge = ({ status }: { status?: string | null }) => (
  <Badge tone={statusTone(status)}>{label(status)}</Badge>
);

export function QueryState({
  q,
  children,
}: {
  q: { isLoading: boolean; error: unknown };
  children: React.ReactNode;
}) {
  if (q.isLoading) return <Spinner />;
  if (q.error) return <ErrorAlert error={q.error} />;
  return <>{children}</>;
}
export function ErrorAlert({ error }: { error: unknown }) {
  const e = error as ApiError;
  if (e?.status === 403 || e?.status === 404)
    return (
      <Alert tone="warning" title={e.status === 403 ? 'Access denied' : 'Not found'}>
        {e.status === 403
          ? 'You do not have permission to view this.'
          : 'The record does not exist or you do not have access to it.'}
      </Alert>
    );
  return (
    <Alert tone="danger" title="Something went wrong">
      {e?.message ?? 'Unexpected error'}
      {(e as any)?.code ? ` (${(e as any).code})` : ''}
    </Alert>
  );
}
export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold tracking-tight md:text-2xl">{title}</h1>
        {subtitle && <p className="mt-0.5 text-sm text-muted-foreground">{subtitle}</p>}
      </div>
      <div className="flex flex-wrap gap-2">{actions}</div>
    </div>
  );
}
export const DemoWarning = ({ text }: { text?: string | null }) =>
  text ? (
    <Alert tone="danger" title={text} className="mb-3">
      Scoring rules in use are demonstration rules. Production approval is blocked while they are active.
    </Alert>
  ) : null;

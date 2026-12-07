'use client';
import {
  Alert,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Dialog,
  DialogClose,
  DialogContent,
  DialogTrigger,
  Field,
  Textarea,
} from '@audit/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { DemoWarning, ErrorAlert, PageHeader, QueryState, StatusBadge } from '@/components/common';
import { History, WorkflowActions } from '@/components/workflow';
import { api, ApiError, idemKey } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDateTime, label } from '@/lib/format';

export default function CycleDetail() {
  const { id } = useParams<{ id: string }>();
  const can = useCan();
  const qc = useQueryClient();
  const router = useRouter();
  const q = useQuery({ queryKey: ['cycle', id], queryFn: () => api<any>(`/cycles/${id}`) });
  const c = q.data;
  const run = useMutation({
    mutationFn: ({ action, comment }: { action: string; comment?: string }) =>
      api(`/cycles/${id}/transition`, {
        body: { action, comment, expectedVersion: c.version },
        idempotencyKey: idemKey(),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['cycle', id] });
      qc.invalidateQueries({ queryKey: ['cycles'] });
      qc.invalidateQueries({ queryKey: ['inbox-count'] });
    },
  });
  const [reason, setReason] = useState('');
  const revise = useMutation({
    mutationFn: () => api<any>(`/cycles/${id}/revisions`, { body: { reason } }),
    onSuccess: (r) => router.push(`/cycles/${r.id}`),
  });
  return (
    <QueryState q={q}>
      {c && (
        <>
          <PageHeader
            title={`${c.name} – revision ${c.revision}`}
            subtitle={`Year ${c.year} · scoring rules ${c.rule_set_name} v${c.rule_set_version}`}
            actions={<StatusBadge status={c.status} />}
          />
          <DemoWarning text={c.demoRulesWarning} />
          {c.status === 'APPROVED' || c.status === 'LOCKED' ? (
            <Alert tone="info" className="mb-3" title="Approved – read only">
              Approved data cannot be edited in place. Create a revision with a reason; the revision follows
              the same approval trail.
            </Alert>
          ) : null}
          {c.blockers?.length > 0 && (
            <Alert tone="warning" className="mb-3" title="Blocking approval">
              {
                <ul className="list-disc pl-5">
                  {c.blockers.map((b: any) => (
                    <li key={b.code}>{b.message}</li>
                  ))}
                </ul>
              }
            </Alert>
          )}
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <WorkflowActions
              actions={c.actions}
              busy={run.isPending}
              run={(action, comment) => run.mutateAsync({ action, comment })}
            />
            {['APPROVED', 'LOCKED'].includes(c.status) && can('cycle.manage') && (
              <Dialog>
                <DialogTrigger asChild>
                  <Button size="sm" variant="outline">
                    Create revision
                  </Button>
                </DialogTrigger>
                <DialogContent
                  title="Create cycle revision"
                  description="Approved assessments are carried forward. A reason is mandatory and part of the audit trail."
                >
                  <Field label="Reason for revision">
                    <Textarea value={reason} onChange={(e) => setReason(e.target.value)} />
                  </Field>
                  {revise.error && <Alert tone="danger">{(revise.error as ApiError).message}</Alert>}
                  <div className="flex justify-end gap-2">
                    <DialogClose asChild>
                      <Button variant="outline">Cancel</Button>
                    </DialogClose>
                    <Button disabled={reason.trim().length < 5} onClick={() => revise.mutate()}>
                      Create revision
                    </Button>
                  </div>
                </DialogContent>
              </Dialog>
            )}
            <Link className="text-sm underline" href={`/assessments?cycleId=${id}`}>
              Assessments
            </Link>
            {can('plan.view') && (
              <Link className="text-sm underline" href={`/plans/${id}`}>
                Annual plan
              </Link>
            )}
          </div>
          {run.error && (
            <div className="mb-3">
              <ErrorAlert error={run.error} />
            </div>
          )}
          <div className="grid gap-4 md:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Assessments by status</CardTitle>
              </CardHeader>
              <CardContent>
                <ul className="space-y-1 text-sm">
                  {Object.entries(c.assessmentCounts ?? {}).map(([s, n]) => (
                    <li key={s} className="flex justify-between">
                      <StatusBadge status={s} />
                      <b>{n as number}</b>
                    </li>
                  ))}
                </ul>
                {!Object.keys(c.assessmentCounts ?? {}).length && (
                  <p className="text-sm text-muted-foreground">No assessments yet.</p>
                )}
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Approval trail</CardTitle>
              </CardHeader>
              <CardContent>
                {c.approvals?.length ? (
                  <ul className="space-y-2 text-sm">
                    {c.approvals.map((a: any) => (
                      <li key={a.id}>
                        <b>{label(a.status)}</b> – {a.summary}
                        <ul className="text-muted-foreground">
                          {a.steps.map((s: any) => (
                            <li key={s.step_no}>
                              {s.name}: {label(s.status)}
                              {s.decided_by_name ? ` by ${s.decided_by_name}` : ''}{' '}
                              {s.comment && `– “${s.comment}”`} {s.decided_at && fmtDateTime(s.decided_at)}
                            </li>
                          ))}
                        </ul>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-muted-foreground">No approvals requested yet.</p>
                )}
              </CardContent>
            </Card>
          </div>
          <Card className="mt-4">
            <CardHeader>
              <CardTitle>Status history</CardTitle>
            </CardHeader>
            <CardContent>
              <History rows={c.history} />
            </CardContent>
          </Card>
        </>
      )}
    </QueryState>
  );
}

'use client';
import {
  Badge,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  RatingBadge,
  Table,
  TBody,
  TD,
  TH,
  THead,
  TR,
} from '@audit/ui';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { PageHeader, QueryState, StatusBadge } from '@/components/common';
import { api } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { label } from '@/lib/format';

export default function Dashboard() {
  const can = useCan();
  const q = useQuery({
    queryKey: ['dashboard'],
    queryFn: () => api<any>('/dashboard'),
    enabled: can('dashboard.view'),
  });
  const d = q.data;
  if (!can('dashboard.view'))
    return <PageHeader title="Welcome" subtitle="Use the navigation to open the areas you have access to." />;
  return (
    <>
      <PageHeader title="Dashboard" subtitle="Figures only include records you are authorised to see." />
      <QueryState q={q}>
        {d && (
          <div className="grid gap-4 md:grid-cols-2">
            {d.cycles && (
              <Card>
                <CardHeader>
                  <CardTitle>Audit cycles</CardTitle>
                </CardHeader>
                <CardContent>
                  {d.cycles.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No cycles yet.</p>
                  ) : (
                    <ul className="space-y-1 text-sm">
                      {d.cycles.map((c: any) => (
                        <li key={c.id} className="flex items-center justify-between gap-2">
                          <Link className="underline" href={`/cycles/${c.id}`}>
                            {c.name} (rev {c.revision})
                          </Link>
                          <span className="flex gap-1">
                            {c.demo_rules && <Badge tone="danger">DEMO rules</Badge>}
                            <StatusBadge status={c.status} />
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </CardContent>
              </Card>
            )}
            {d.assessmentsByStatus && (
              <Card>
                <CardHeader>
                  <CardTitle>Assessments by status</CardTitle>
                </CardHeader>
                <CardContent>
                  {Object.keys(d.assessmentsByStatus).length === 0 ? (
                    <p className="text-sm text-muted-foreground">Nothing to show.</p>
                  ) : (
                    <ul className="grid grid-cols-2 gap-1 text-sm">
                      {Object.entries(d.assessmentsByStatus).map(([s, n]) => (
                        <li key={s} className="flex justify-between">
                          <StatusBadge status={s} />
                          <b>{n as number}</b>
                        </li>
                      ))}
                    </ul>
                  )}
                </CardContent>
              </Card>
            )}
            {d.ratingDistribution && (
              <Card>
                <CardHeader>
                  <CardTitle>Final composite ratings (approved)</CardTitle>
                </CardHeader>
                <CardContent>
                  <ul className="space-y-1 text-sm">
                    {Object.entries(d.ratingDistribution).map(([r, n]) => (
                      <li key={r} className="flex items-center justify-between">
                        <RatingBadge code={r} label={label(r)} />
                        <b>{n as number}</b>
                      </li>
                    ))}
                  </ul>
                  {Object.keys(d.ratingDistribution).length === 0 && (
                    <p className="text-sm text-muted-foreground">No approved assessments yet.</p>
                  )}
                </CardContent>
              </Card>
            )}
            {d.pendingApprovals && (
              <Card>
                <CardHeader>
                  <CardTitle>Approvals</CardTitle>
                </CardHeader>
                <CardContent className="text-sm">
                  <p>
                    <Link className="underline" href="/approvals">
                      <b>{d.pendingApprovals.count}</b> awaiting your decision
                    </Link>
                  </p>
                  {d.pendingApprovals.blockedBySod > 0 && (
                    <p className="text-muted-foreground">
                      {d.pendingApprovals.blockedBySod} blocked by segregation of duties
                    </p>
                  )}
                </CardContent>
              </Card>
            )}
            {d.myAssessments && (
              <Card>
                <CardHeader>
                  <CardTitle>My open assessments</CardTitle>
                </CardHeader>
                <CardContent>
                  {d.myAssessments.length === 0 ? (
                    <p className="text-sm text-muted-foreground">None.</p>
                  ) : (
                    <ul className="space-y-1 text-sm">
                      {d.myAssessments.map((a: any) => (
                        <li key={a.id} className="flex justify-between">
                          <Link className="underline" href={`/assessments/${a.id}`}>
                            {a.entity_name}
                          </Link>
                          <StatusBadge status={a.status} />
                        </li>
                      ))}
                    </ul>
                  )}
                </CardContent>
              </Card>
            )}
            {d.overdueAssessments && (
              <Card>
                <CardHeader>
                  <CardTitle>Stalled for more than {d.overdueAssessments.thresholdDays} days</CardTitle>
                </CardHeader>
                <CardContent>
                  {d.overdueAssessments.items.length === 0 ? (
                    <p className="text-sm text-muted-foreground">None.</p>
                  ) : (
                    <Table>
                      <THead>
                        <TR>
                          <TH>Entity</TH>
                          <TH>Status</TH>
                        </TR>
                      </THead>
                      <TBody>
                        {d.overdueAssessments.items.map((a: any) => (
                          <TR key={a.id}>
                            <TD>
                              <Link className="underline" href={`/assessments/${a.id}`}>
                                {a.entity_name}
                              </Link>
                            </TD>
                            <TD>
                              <StatusBadge status={a.status} />
                            </TD>
                          </TR>
                        ))}
                      </TBody>
                    </Table>
                  )}
                </CardContent>
              </Card>
            )}
            {d.plans && (
              <Card>
                <CardHeader>
                  <CardTitle>Annual plans</CardTitle>
                </CardHeader>
                <CardContent>
                  {d.plans.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No plans yet.</p>
                  ) : (
                    <ul className="space-y-1 text-sm">
                      {d.plans.map((p: any) => (
                        <li key={p.version_id} className="flex justify-between">
                          <Link className="underline" href={`/plans/${p.cycle_id}`}>
                            {p.name} v{p.version_no}
                          </Link>
                          <StatusBadge status={p.status} />
                        </li>
                      ))}
                    </ul>
                  )}
                </CardContent>
              </Card>
            )}
          </div>
        )}
      </QueryState>
    </>
  );
}

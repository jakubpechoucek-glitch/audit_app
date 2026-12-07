'use client';
import {
  Alert,
  Badge,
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
  Input,
  RatingBadge,
  Select,
  Table,
  TBody,
  TD,
  TH,
  THead,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  TR,
  Textarea,
} from '@audit/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { DemoWarning, ErrorAlert, PageHeader, QueryState, StatusBadge } from '@/components/common';
import { PlanItemDialog } from '@/components/plan-item-dialog';
import { History, WorkflowActions } from '@/components/workflow';
import { api, ApiError, idemKey } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDateTime, label } from '@/lib/format';

const COLS: Array<{ key: string; title: string; match: (i: any) => boolean }> = [
  { key: 'Q1', title: 'Q1', match: (i) => i.decision === 'INCLUDED' && i.planned_quarter === 'Q1' },
  { key: 'Q2', title: 'Q2', match: (i) => i.decision === 'INCLUDED' && i.planned_quarter === 'Q2' },
  { key: 'Q3', title: 'Q3', match: (i) => i.decision === 'INCLUDED' && i.planned_quarter === 'Q3' },
  { key: 'Q4', title: 'Q4', match: (i) => i.decision === 'INCLUDED' && i.planned_quarter === 'Q4' },
  {
    key: 'UNSCHEDULED',
    title: 'Included – no quarter',
    match: (i) => i.decision === 'INCLUDED' && !i.planned_quarter,
  },
  { key: 'PENDING', title: 'Candidates to decide', match: (i) => i.decision === 'PENDING' },
  { key: 'EXCLUDED', title: 'Excluded', match: (i) => i.decision === 'EXCLUDED' },
];

export default function PlanPage() {
  const { cycleId } = useParams<{ cycleId: string }>();
  const can = useCan();
  const qc = useQueryClient();
  const router = useRouter();
  const plan = useQuery({
    queryKey: ['plan-cycle', cycleId],
    queryFn: () => api<any>(`/plans/by-cycle/${cycleId}`),
  });
  const [chosen, setChosen] = useState('');
  const versionId = chosen || plan.data?.versions?.[0]?.id;
  const v = useQuery({
    queryKey: ['plan-version', versionId],
    queryFn: () => api<any>(`/plans/versions/${versionId}`),
    enabled: !!versionId,
  });
  const d = v.data;
  const [edit, setEdit] = useState<any>(null);
  const [name, setName] = useState('');
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['plan-version'] });
    qc.invalidateQueries({ queryKey: ['plan-cycle'] });
    qc.invalidateQueries({ queryKey: ['inbox-count'] });
    qc.invalidateQueries({ queryKey: ['dashboard'] });
  };
  const generate = useMutation({
    mutationFn: () =>
      api<any>('/plans', {
        body: { cycleId, name, capacityDaysByQuarter: { Q1: 0, Q2: 0, Q3: 0, Q4: 0 } },
        idempotencyKey: idemKey(),
      }),
    onSuccess: refresh,
  });
  const run = useMutation({
    mutationFn: ({ action, comment }: { action: string; comment?: string }) =>
      api(`/plans/versions/${versionId}/transition`, {
        body: { action, comment, expectedVersion: d.version },
        idempotencyKey: idemKey(),
      }),
    onSuccess: refresh,
  });
  const [cap, setCap] = useState<Record<string, string> | null>(null);
  const saveCap = useMutation({
    mutationFn: () =>
      api(`/plans/versions/${versionId}/capacity`, {
        method: 'PUT',
        body: {
          expectedVersion: d.version,
          capacityDaysByQuarter: Object.fromEntries(
            Object.entries(cap!).map(([k, x]) => [k, Number(x) || 0]),
          ),
        },
      }),
    onSuccess: () => {
      setCap(null);
      refresh();
    },
  });
  const [reason, setReason] = useState('');
  const revise = useMutation({
    mutationFn: () => api<any>(`/plans/versions/${versionId}/revise`, { body: { reason } }),
    onSuccess: (r) => {
      setChosen(r.id);
      refresh();
    },
  });
  const [cmpWith, setCmpWith] = useState('');
  const cmp = useQuery({
    queryKey: ['plan-compare', versionId, cmpWith],
    queryFn: () => api<any>(`/plans/versions/${versionId}/compare?with=${cmpWith}`),
    enabled: !!cmpWith && !!versionId,
  });
  const patchItem = async (item: any, patch: Record<string, unknown>) => {
    await api(`/plans/items/${item.id}`, {
      method: 'PATCH',
      body: { expectedVersion: item.version, ...patch },
    });
    refresh();
  };

  if (plan.isLoading)
    return (
      <p role="status" className="p-4">
        Loading…
      </p>
    );
  if (plan.error) return <ErrorAlert error={plan.error} />;
  if (!plan.data) {
    return (
      <>
        <PageHeader title="Annual audit plan" subtitle="No plan exists for this cycle yet." />
        {can('plan.create') ? (
          <Card>
            <CardContent className="space-y-3 pt-4">
              <p className="text-sm">
                A plan is generated from the <b>approved</b> risk assessments in this cycle. Recommendations
                are suggestions only – every inclusion or exclusion is a human decision.
              </p>
              <Field label="Plan name">
                <Input value={name} onChange={(e) => setName(e.target.value)} className="max-w-md" />
              </Field>
              {generate.error && <Alert tone="danger">{(generate.error as ApiError).message}</Alert>}
              <Button
                disabled={name.trim().length < 2 || generate.isPending}
                onClick={() => generate.mutate()}
              >
                Generate plan
              </Button>
            </CardContent>
          </Card>
        ) : (
          <Alert tone="info">There is no approved plan to show.</Alert>
        )}
      </>
    );
  }
  const s = d?.summary;
  const exportLink = (fmt: string) => `/api/plans/versions/${versionId}/export?format=${fmt}`;
  return (
    <>
      <PageHeader
        title={`${plan.data.name}`}
        subtitle={d ? `Version ${d.version_no} · cycle ${d.cycle.name}` : undefined}
        actions={
          <>
            <Select
              aria-label="Plan version"
              value={versionId ?? ''}
              onChange={(e) => setChosen(e.target.value)}
              className="w-48"
            >
              {plan.data.versions.map((x: any) => (
                <option key={x.id} value={x.id}>
                  v{x.version_no} – {label(x.status)}
                </option>
              ))}
            </Select>
            {d && <StatusBadge status={d.status} />}
          </>
        }
      />
      <QueryState q={v}>
        {d && (
          <>
            <DemoWarning text={d.demoRulesWarning} />
            {d.status !== 'APPROVED' && (
              <Alert tone="warning" className="mb-3">
                This plan version is <b>{label(d.status)}</b> – not an approved plan. Exports are watermarked
                accordingly.
              </Alert>
            )}
            {d.hiddenItemCount > 0 && (
              <Alert tone="info" className="mb-3">
                {d.hiddenItemCount} candidate(s) are hidden because you do not have access to the underlying
                entities.
              </Alert>
            )}
            <div className="mb-3 flex flex-wrap items-center gap-3">
              <WorkflowActions
                actions={d.actions}
                busy={run.isPending}
                run={(action, comment) => run.mutateAsync({ action, comment })}
              />
              {d.status === 'APPROVED' && can('plan.create') && (
                <Dialog>
                  <DialogTrigger asChild>
                    <Button size="sm" variant="outline">
                      Revise plan…
                    </Button>
                  </DialogTrigger>
                  <DialogContent
                    title="Revise approved plan"
                    description="Creates an editable copy as a new version. The approved version stays in force until the revision is approved."
                  >
                    <Field label="Reason (mandatory)">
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
              {can('plan.export') && (
                <>
                  <Button asChild size="sm" variant="outline">
                    <a href={exportLink('xlsx')}>Export XLSX</a>
                  </Button>
                  <Button asChild size="sm" variant="outline">
                    <a href={exportLink('html')} target="_blank" rel="noreferrer">
                      PDF-ready HTML
                    </a>
                  </Button>
                </>
              )}
            </div>
            {run.error && (
              <div className="mb-3">
                <ErrorAlert error={run.error} />
              </div>
            )}
            <div className="mb-3 grid grid-cols-2 gap-3 md:grid-cols-6">
              {[
                ['Candidates', s.totalCandidates],
                ['Included', s.included],
                ['Excluded', s.excluded],
                ['Pending', s.pending],
                ['Planned days', s.totalPlannedDays],
                ['Capacity days', s.totalCapacityDays],
              ].map(([t, n]) => (
                <Card key={t as string}>
                  <CardContent className="p-3">
                    <p className="text-xs text-muted-foreground">{t}</p>
                    <p className="text-xl font-semibold">{n as any}</p>
                  </CardContent>
                </Card>
              ))}
            </div>
            <Tabs defaultValue="board">
              <TabsList>
                <TabsTrigger value="board">Planning board</TabsTrigger>
                <TabsTrigger value="table">Table</TabsTrigger>
                <TabsTrigger value="coverage">Capacity & coverage</TabsTrigger>
                <TabsTrigger value="compare">Compare versions</TabsTrigger>
                <TabsTrigger value="history">History & approvals</TabsTrigger>
              </TabsList>
              <TabsContent value="board">
                <div className="grid gap-3 lg:grid-cols-4">
                  {COLS.map((c) => {
                    const items = d.items.filter(c.match);
                    const q = s.byQuarter.find((x: any) => x.quarter === c.key);
                    return (
                      <section key={c.key} aria-label={c.title} className="rounded-lg border bg-muted/30 p-2">
                        <h3 className="mb-2 flex items-center justify-between text-sm font-semibold">
                          {c.title}
                          <span className="text-xs font-normal text-muted-foreground">
                            {items.length}
                            {q ? ` · ${q.plannedDays}/${q.capacityDays} d` : ''}
                          </span>
                        </h3>
                        {q?.overCapacity && (
                          <Alert tone="danger" className="mb-2 py-1 text-xs">
                            Over capacity by {-q.remainingDays} days
                          </Alert>
                        )}
                        <ul className="space-y-2">
                          {items.map((i: any) => (
                            <li key={i.id} className="rounded border bg-background p-2 text-sm">
                              <div className="flex items-start justify-between gap-1">
                                <button
                                  className="text-left font-medium underline-offset-2 hover:underline"
                                  onClick={() => setEdit(i)}
                                >
                                  {i.entity_name}
                                </button>
                                <RatingBadge
                                  code={i.final_composite_code}
                                  label={label(i.final_composite_code)}
                                />
                              </div>
                              <p className="text-xs text-muted-foreground">
                                {i.department_name ?? '—'}
                                {i.est_effort_days ? ` · ${i.est_effort_days} d` : ''}
                                {i.priority ? ` · P${i.priority}` : ''}
                              </p>
                              {i.recommended && i.decision === 'PENDING' && (
                                <p className="mt-1">
                                  <Badge tone="info">Recommended</Badge>{' '}
                                  <span className="text-xs text-muted-foreground">
                                    {i.recommendation_reason}
                                  </span>
                                </p>
                              )}
                              {i.exclusion_justification && (
                                <p className="mt-1 text-xs italic">“{i.exclusion_justification}”</p>
                              )}
                              {d.canEdit && (
                                <label className="mt-1 block text-xs">
                                  Move to{' '}
                                  <Select
                                    aria-label={`Move ${i.entity_name}`}
                                    className="mt-1 h-7 py-0 text-xs"
                                    value=""
                                    onChange={async (e) => {
                                      const t = e.target.value;
                                      if (!t) return;
                                      if (t === 'EXCLUDED') return setEdit({ ...i, decision: 'EXCLUDED' });
                                      if (t === 'PENDING') await patchItem(i, { decision: 'PENDING' });
                                      else
                                        await patchItem(i, {
                                          decision: 'INCLUDED',
                                          plannedQuarter: t === 'UNSCHEDULED' ? null : t,
                                        }).catch((x) => alert(x.message));
                                    }}
                                  >
                                    <option value="">…</option>
                                    {['Q1', 'Q2', 'Q3', 'Q4'].map((x) => (
                                      <option key={x} value={x}>
                                        Include in {x}
                                      </option>
                                    ))}
                                    <option value="EXCLUDED">Exclude…</option>
                                    <option value="PENDING">Back to pending</option>
                                  </Select>
                                </label>
                              )}
                            </li>
                          ))}
                          {items.length === 0 && <li className="p-2 text-xs text-muted-foreground">Empty</li>}
                        </ul>
                      </section>
                    );
                  })}
                </div>
              </TabsContent>
              <TabsContent value="table">
                <Table>
                  <THead>
                    <TR>
                      <TH>Entity</TH>
                      <TH>Final</TH>
                      <TH>Decision</TH>
                      <TH>Quarter</TH>
                      <TH>P</TH>
                      <TH>Days</TH>
                      <TH>Type</TH>
                      <TH>Manager / team</TH>
                      <TH>
                        <span className="sr-only">Edit</span>
                      </TH>
                    </TR>
                  </THead>
                  <TBody>
                    {d.items.map((i: any) => (
                      <TR key={i.id}>
                        <TD>
                          {i.entity_code} – {i.entity_name}
                        </TD>
                        <TD>
                          <RatingBadge code={i.final_composite_code} label={label(i.final_composite_code)} />
                        </TD>
                        <TD>
                          <StatusBadge status={i.decision} />
                        </TD>
                        <TD>{i.planned_quarter ?? '—'}</TD>
                        <TD>{i.priority ?? '—'}</TD>
                        <TD>{i.est_effort_days ?? '—'}</TD>
                        <TD>{label(i.audit_type)}</TD>
                        <TD>{i.assigned_manager_name ?? i.assigned_team ?? '—'}</TD>
                        <TD>
                          {d.canEdit && (
                            <Button size="sm" variant="outline" onClick={() => setEdit(i)}>
                              Edit
                            </Button>
                          )}
                        </TD>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              </TabsContent>
              <TabsContent value="coverage">
                <div className="grid gap-4 md:grid-cols-2">
                  <Card>
                    <CardHeader>
                      <CardTitle>Capacity by quarter (days)</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <Table>
                        <THead>
                          <TR>
                            <TH>Quarter</TH>
                            <TH>Audits</TH>
                            <TH>Planned</TH>
                            <TH>Capacity</TH>
                            <TH>Remaining</TH>
                          </TR>
                        </THead>
                        <TBody>
                          {s.byQuarter.map((q: any) => (
                            <TR key={q.quarter}>
                              <TD>{q.quarter}</TD>
                              <TD>{q.audits}</TD>
                              <TD>{q.plannedDays}</TD>
                              <TD>
                                {cap ? (
                                  <Input
                                    aria-label={`Capacity ${q.quarter}`}
                                    type="number"
                                    min={0}
                                    className="h-7 w-20"
                                    value={cap[q.quarter] ?? ''}
                                    onChange={(e) => setCap({ ...cap, [q.quarter]: e.target.value })}
                                  />
                                ) : (
                                  q.capacityDays
                                )}
                              </TD>
                              <TD className={q.overCapacity ? 'font-semibold text-destructive' : ''}>
                                {q.remainingDays}
                                {q.overCapacity ? ' ⚠ over' : ''}
                              </TD>
                            </TR>
                          ))}
                        </TBody>
                      </Table>
                      {d.canEdit &&
                        (cap ? (
                          <div className="mt-2 flex gap-2">
                            <Button size="sm" onClick={() => saveCap.mutate()}>
                              Save capacity
                            </Button>
                            <Button size="sm" variant="outline" onClick={() => setCap(null)}>
                              Cancel
                            </Button>
                          </div>
                        ) : (
                          <Button
                            className="mt-2"
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              setCap(
                                Object.fromEntries(
                                  s.byQuarter.map((q: any) => [q.quarter, String(q.capacityDays)]),
                                ),
                              )
                            }
                          >
                            Edit capacity
                          </Button>
                        ))}
                      {saveCap.error && (
                        <Alert tone="danger" className="mt-2">
                          {(saveCap.error as ApiError).message}
                        </Alert>
                      )}
                    </CardContent>
                  </Card>
                  <Card>
                    <CardHeader>
                      <CardTitle>Coverage by final rating</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <Table>
                        <THead>
                          <TR>
                            <TH>Rating</TH>
                            <TH>Candidates</TH>
                            <TH>Included</TH>
                          </TR>
                        </THead>
                        <TBody>
                          {Object.entries(s.coverageByRating).map(([r, x]: any) => (
                            <TR key={r}>
                              <TD>
                                <RatingBadge code={r} label={label(r)} />
                              </TD>
                              <TD>{x.candidates}</TD>
                              <TD>{x.included}</TD>
                            </TR>
                          ))}
                        </TBody>
                      </Table>
                      <p className="mt-2 text-sm">
                        High / moderate-high candidates: <b>{s.highRiskCoverage.highRiskCandidates}</b> ·
                        included <b>{s.highRiskCoverage.highRiskIncluded}</b> · excluded{' '}
                        <b>{s.highRiskCoverage.highRiskExcluded}</b>
                      </p>
                    </CardContent>
                  </Card>
                  <Card>
                    <CardHeader>
                      <CardTitle>Included audits by department</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <ul className="text-sm">
                        {Object.entries(s.includedByDepartment).map(([k, n]) => (
                          <li key={k} className="flex justify-between">
                            <span>{k === 'UNSPECIFIED' ? 'Unspecified' : k}</span>
                            <b>{n as number}</b>
                          </li>
                        ))}
                        {!Object.keys(s.includedByDepartment).length && (
                          <li className="text-muted-foreground">None yet.</li>
                        )}
                      </ul>
                    </CardContent>
                  </Card>
                  <Card>
                    <CardHeader>
                      <CardTitle>Included audits by classification</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <ul className="text-sm">
                        {Object.entries(s.includedByClassification).map(([k, n]) => (
                          <li key={k} className="flex justify-between">
                            <span>{label(k)}</span>
                            <b>{n as number}</b>
                          </li>
                        ))}
                        {!Object.keys(s.includedByClassification).length && (
                          <li className="text-muted-foreground">None yet.</li>
                        )}
                      </ul>
                    </CardContent>
                  </Card>
                </div>
              </TabsContent>
              <TabsContent value="compare">
                <Field label="Compare this version with">
                  <Select value={cmpWith} onChange={(e) => setCmpWith(e.target.value)} className="max-w-xs">
                    <option value="">Select a version…</option>
                    {plan.data.versions
                      .filter((x: any) => x.id !== versionId)
                      .map((x: any) => (
                        <option key={x.id} value={x.id}>
                          v{x.version_no} – {label(x.status)}
                        </option>
                      ))}
                  </Select>
                </Field>
                {cmp.data && (
                  <Table className="mt-3">
                    <THead>
                      <TR>
                        <TH>Entity</TH>
                        <TH>Change</TH>
                        <TH>Details</TH>
                      </TR>
                    </THead>
                    <TBody>
                      {cmp.data.rows.map((r: any) => (
                        <TR
                          key={r.entity_id}
                          className={r.change === 'UNCHANGED' ? 'text-muted-foreground' : 'bg-amber-50'}
                        >
                          <TD>
                            {r.entity_code} – {r.entity_name}
                          </TD>
                          <TD>{label(r.change)}</TD>
                          <TD>
                            {r.changes
                              .map((c: any) => `${label(c.field)}: ${c.from ?? '—'} → ${c.to ?? '—'}`)
                              .join('; ')}
                          </TD>
                        </TR>
                      ))}
                    </TBody>
                  </Table>
                )}
              </TabsContent>
              <TabsContent value="history">
                <div className="grid gap-4 md:grid-cols-2">
                  <Card>
                    <CardContent className="pt-4">
                      <h3 className="mb-2 font-semibold">Status history</h3>
                      <History rows={d.history} />
                    </CardContent>
                  </Card>
                  <Card>
                    <CardContent className="pt-4">
                      <h3 className="mb-2 font-semibold">Approval history</h3>
                      {d.approvals.length === 0 && (
                        <p className="text-sm text-muted-foreground">No approvals requested.</p>
                      )}
                      <ul className="space-y-2 text-sm">
                        {d.approvals.map((p: any) => (
                          <li key={p.id} className="rounded border p-2">
                            <b>{label(p.status)}</b> – {p.summary}
                            <ul className="text-muted-foreground">
                              {p.steps.map((st: any) => (
                                <li key={st.step_no}>
                                  {st.name}: {label(st.status)}
                                  {st.decided_by_name && ` by ${st.decided_by_name}`}
                                  {st.comment && ` – “${st.comment}”`}
                                  {st.decided_at && ` · ${fmtDateTime(st.decided_at)}`}
                                </li>
                              ))}
                            </ul>
                          </li>
                        ))}
                      </ul>
                    </CardContent>
                  </Card>
                </div>
              </TabsContent>
            </Tabs>
            {edit && (
              <PlanItemDialog
                key={edit.id + edit.decision}
                item={edit}
                open
                onOpenChange={(o) => !o && setEdit(null)}
                onSave={async (p) => {
                  await patchItem(edit, p);
                }}
              />
            )}
          </>
        )}
      </QueryState>
    </>
  );
}

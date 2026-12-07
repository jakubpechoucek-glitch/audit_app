'use client';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Field,
  Input,
  RatingBadge,
  Select,
  Table,
  TBody,
  TD,
  TH,
  THead,
  TR,
  Textarea,
} from '@audit/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { PageHeader, QueryState, StatusBadge } from '@/components/common';
import { api, ApiError } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { label } from '@/lib/format';

export default function Calibration() {
  const can = useCan();
  const qc = useQueryClient();
  const cycles = useQuery({ queryKey: ['cycles'], queryFn: () => api<any[]>('/cycles') });
  const [cycleId, setCycle] = useState('');
  const sessions = useQuery({
    queryKey: ['calib-sessions', cycleId],
    queryFn: () => api<any[]>(`/calibration/sessions${cycleId ? `?cycleId=${cycleId}` : ''}`),
  });
  const [sid, setSid] = useState('');
  const detail = useQuery({
    queryKey: ['calib', sid],
    queryFn: () => api<any>(`/calibration/sessions/${sid}`),
    enabled: !!sid,
  });
  const [name, setName] = useState('');
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['calib', sid] });
    qc.invalidateQueries({ queryKey: ['calib-sessions'] });
  };
  const create = useMutation({
    mutationFn: () => api<any>('/calibration/sessions', { body: { cycleId, name } }),
    onSuccess: (r) => {
      setName('');
      setSid(r.id);
      refresh();
    },
  });
  const decide = useMutation({
    mutationFn: (v: { id: string; decision: 'ACCEPT' | 'REJECT' }) =>
      api(`/calibration/changes/${v.id}/decision`, { body: { decision: v.decision } }),
    onSuccess: refresh,
  });
  const close = useMutation({
    mutationFn: () => api(`/calibration/sessions/${sid}/close`, { body: {} }),
    onSuccess: refresh,
  });
  const [form, setForm] = useState({
    assessmentId: '',
    itemId: '',
    field: 'inherent',
    proposedValue: '',
    rationale: '',
  });
  const target = useQuery({
    queryKey: ['assessment', form.assessmentId],
    queryFn: () => api<any>(`/assessments/${form.assessmentId}`),
    enabled: !!form.assessmentId,
  });
  const propose = useMutation({
    mutationFn: () => api(`/calibration/sessions/${sid}/changes`, { body: form }),
    onSuccess: () => {
      setForm({ ...form, proposedValue: '', rationale: '' });
      refresh();
    },
  });
  const options =
    form.field === 'inherent'
      ? target.data?.ruleSet.scales.INHERENT
      : form.field === 'control'
        ? target.data?.ruleSet.scales.CONTROL
        : null;
  const d = detail.data;
  return (
    <>
      <PageHeader
        title="Calibration workspace"
        subtitle="Compare submitted assessments, propose rating changes with a rationale and decide them in the session."
      />
      <div className="mb-4 flex flex-wrap items-end gap-2">
        <Field label="Cycle">
          <Select
            value={cycleId}
            onChange={(e) => {
              setCycle(e.target.value);
              setSid('');
            }}
          >
            <option value="">All cycles</option>
            {cycles.data?.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} (rev {c.revision})
              </option>
            ))}
          </Select>
        </Field>
        {can('assessment.review') && cycleId && (
          <>
            <Field label="New session name">
              <Input value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Button disabled={name.trim().length < 2} onClick={() => create.mutate()}>
              Create session
            </Button>
          </>
        )}
      </div>
      {create.error && (
        <Alert tone="danger" className="mb-3">
          {(create.error as ApiError).message}
        </Alert>
      )}
      <div className="grid gap-4 lg:grid-cols-[18rem_1fr]">
        <QueryState q={sessions}>
          <ul className="space-y-1">
            {sessions.data?.map((s) => (
              <li key={s.id}>
                <button
                  onClick={() => setSid(s.id)}
                  className={`w-full rounded border p-2 text-left text-sm hover:bg-accent ${sid === s.id ? 'border-primary bg-accent' : ''}`}
                >
                  <b>{s.name}</b>
                  <br />
                  <span className="text-xs text-muted-foreground">
                    {s.facilitator_name} · {s.open_changes}/{s.changes} open
                  </span>{' '}
                  <StatusBadge status={s.status} />
                </button>
              </li>
            ))}
            {sessions.data?.length === 0 && (
              <li className="text-sm text-muted-foreground">No sessions yet.</li>
            )}
          </ul>
        </QueryState>
        <div>
          {!sid ? (
            <p className="text-sm text-muted-foreground">Select a session.</p>
          ) : (
            <QueryState q={detail}>
              {d && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <h2 className="text-lg font-semibold">
                      {d.name} <StatusBadge status={d.status} />
                    </h2>
                    {d.status === 'OPEN' && can('assessment.review') && (
                      <Button size="sm" variant="outline" onClick={() => close.mutate()}>
                        Close session
                      </Button>
                    )}
                  </div>
                  {close.error && <Alert tone="danger">{(close.error as ApiError).message}</Alert>}
                  <Card>
                    <CardHeader>
                      <CardTitle>Assessments under calibration</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <Table>
                        <THead>
                          <TR>
                            <TH>Entity</TH>
                            <TH>Status</TH>
                            <TH>H / MH / M / L</TH>
                            <TH>Score</TH>
                            <TH>Calculated</TH>
                            <TH>Assessor</TH>
                          </TR>
                        </THead>
                        <TBody>
                          {d.assessments.map((a: any) => (
                            <TR key={a.id}>
                              <TD>
                                <Link className="underline" href={`/assessments/${a.id}`}>
                                  {a.entity_name}
                                </Link>
                              </TD>
                              <TD>
                                <StatusBadge status={a.status} />
                              </TD>
                              <TD>
                                {a.count_high} / {a.count_moderate_high} / {a.count_moderate} / {a.count_low}
                              </TD>
                              <TD>{a.composite_score ?? '—'}</TD>
                              <TD>
                                <RatingBadge
                                  code={a.calculated_composite_code}
                                  label={label(a.calculated_composite_code)}
                                />
                              </TD>
                              <TD>{a.assessor_name}</TD>
                            </TR>
                          ))}
                        </TBody>
                      </Table>
                    </CardContent>
                  </Card>
                  <Card>
                    <CardHeader>
                      <CardTitle>Proposed changes</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <Table>
                        <THead>
                          <TR>
                            <TH>Assessment</TH>
                            <TH>Category</TH>
                            <TH>Field</TH>
                            <TH>Old → proposed</TH>
                            <TH>Rationale</TH>
                            <TH>Status</TH>
                            <TH>
                              <span className="sr-only">Decide</span>
                            </TH>
                          </TR>
                        </THead>
                        <TBody>
                          {d.changes.map((c: any) => (
                            <TR key={c.id}>
                              <TD>
                                {d.assessments.find((a: any) => a.id === c.assessment_id)?.entity_name ?? '—'}
                              </TD>
                              <TD>{c.category_name}</TD>
                              <TD>{label(c.field)}</TD>
                              <TD>
                                {c.old_value} → <b>{c.proposed_value}</b>
                              </TD>
                              <TD>
                                {c.rationale}
                                <br />
                                <span className="text-xs text-muted-foreground">by {c.proposed_by_name}</span>
                              </TD>
                              <TD>
                                <StatusBadge status={c.status} />
                              </TD>
                              <TD>
                                {c.status === 'PROPOSED' &&
                                  d.status === 'OPEN' &&
                                  can('assessment.review') && (
                                    <span className="flex gap-1">
                                      <Button
                                        size="sm"
                                        onClick={() => decide.mutate({ id: c.id, decision: 'ACCEPT' })}
                                      >
                                        Accept
                                      </Button>
                                      <Button
                                        size="sm"
                                        variant="outline"
                                        onClick={() => decide.mutate({ id: c.id, decision: 'REJECT' })}
                                      >
                                        Reject
                                      </Button>
                                    </span>
                                  )}
                              </TD>
                            </TR>
                          ))}
                        </TBody>
                      </Table>
                      {decide.error && (
                        <Alert tone="danger" className="mt-2">
                          {(decide.error as ApiError).message}
                        </Alert>
                      )}
                      {d.changes.length === 0 && (
                        <p className="text-sm text-muted-foreground">No proposals yet.</p>
                      )}
                    </CardContent>
                  </Card>
                  {d.status === 'OPEN' && can('assessment.review') && (
                    <Card>
                      <CardHeader>
                        <CardTitle>Propose a change</CardTitle>
                      </CardHeader>
                      <CardContent className="grid gap-3 md:grid-cols-2">
                        <Field label="Assessment">
                          <Select
                            value={form.assessmentId}
                            onChange={(e) => setForm({ ...form, assessmentId: e.target.value, itemId: '' })}
                          >
                            <option value="">Select…</option>
                            {d.assessments.map((a: any) => (
                              <option key={a.id} value={a.id}>
                                {a.entity_name}
                              </option>
                            ))}
                          </Select>
                        </Field>
                        <Field label="Category">
                          <Select
                            value={form.itemId}
                            onChange={(e) => setForm({ ...form, itemId: e.target.value })}
                          >
                            <option value="">Select…</option>
                            {target.data?.items.map((i: any) => (
                              <option key={i.id} value={i.id}>
                                {i.category_name}
                              </option>
                            ))}
                          </Select>
                        </Field>
                        <Field label="Field">
                          <Select
                            value={form.field}
                            onChange={(e) => setForm({ ...form, field: e.target.value, proposedValue: '' })}
                          >
                            <option value="inherent">Inherent rating</option>
                            <option value="control">Control effectiveness</option>
                            <option value="applicable">Applicability</option>
                          </Select>
                        </Field>
                        <Field label="Proposed value">
                          {options ? (
                            <Select
                              value={form.proposedValue}
                              onChange={(e) => setForm({ ...form, proposedValue: e.target.value })}
                            >
                              <option value="">Select…</option>
                              {options
                                .filter((o: any) => !o.isNotApplicable)
                                .map((o: any) => (
                                  <option key={o.code} value={o.code}>
                                    {o.label}
                                  </option>
                                ))}
                            </Select>
                          ) : (
                            <Select
                              value={form.proposedValue}
                              onChange={(e) => setForm({ ...form, proposedValue: e.target.value })}
                            >
                              <option value="">Select…</option>
                              <option value="true">Applicable</option>
                              <option value="false">Not applicable</option>
                            </Select>
                          )}
                        </Field>
                        <div className="md:col-span-2">
                          <Field label="Rationale (min. 5 characters)">
                            <Textarea
                              value={form.rationale}
                              onChange={(e) => setForm({ ...form, rationale: e.target.value })}
                            />
                          </Field>
                        </div>
                        {propose.error && (
                          <Alert tone="danger" className="md:col-span-2">
                            {(propose.error as ApiError).message}
                          </Alert>
                        )}
                        <Button
                          disabled={
                            !form.itemId ||
                            !form.proposedValue ||
                            form.rationale.trim().length < 5 ||
                            propose.isPending
                          }
                          onClick={() => propose.mutate()}
                        >
                          Propose change
                        </Button>
                      </CardContent>
                    </Card>
                  )}
                </div>
              )}
            </QueryState>
          )}
        </div>
      </div>
    </>
  );
}

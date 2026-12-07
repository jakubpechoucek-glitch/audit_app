'use client';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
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
  cn,
} from '@audit/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AttachmentsPanel } from '@/components/attachments-panel';
import { CategoryEditor, type SaveState } from '@/components/category-editor';
import { DemoWarning, ErrorAlert, QueryState, StatusBadge } from '@/components/common';
import { History, WorkflowActions } from '@/components/workflow';
import { api, ApiError, idemKey } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDateTime, label } from '@/lib/format';

export default function AssessmentPage() {
  const { id } = useParams<{ id: string }>();
  const can = useCan();
  const qc = useQueryClient();
  const router = useRouter();
  const key = ['assessment', id];
  const q = useQuery({ queryKey: key, queryFn: () => api<any>(`/assessments/${id}`) });
  const a = q.data;
  const [sel, setSel] = useState(0);
  const [tab, setTab] = useState('assessment');
  const [drafts, setDrafts] = useState<Record<string, Record<string, any>>>({});
  const [states, setStates] = useState<Record<string, SaveState>>({});
  const draftsRef = useRef(drafts);
  draftsRef.current = drafts;
  const versions = useRef<Record<string, number>>({});
  const timers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const [saveError, setSaveError] = useState('');

  useEffect(() => {
    a?.items.forEach((i: any) => {
      if (!draftsRef.current[i.id]) versions.current[i.id] = i.version;
    });
  }, [a]);

  const flush = useCallback(
    async (itemId: string) => {
      clearTimeout(timers.current[itemId]);
      const d = draftsRef.current[itemId];
      if (!d || !Object.keys(d).length) return;
      setStates((s) => ({ ...s, [itemId]: 'saving' }));
      try {
        const res = await api<any>(`/assessments/${id}/items/${itemId}`, {
          method: 'PATCH',
          body: { ...d, expectedVersion: versions.current[itemId] },
        });
        versions.current[itemId] = res.item.version;
        const sent = d;
        setDrafts((cur) => {
          const rest = { ...(cur[itemId] ?? {}) };
          for (const k of Object.keys(sent)) if (rest[k] === sent[k]) delete rest[k];
          return { ...cur, [itemId]: rest };
        });
        const stillDirty = Object.keys(draftsRef.current[itemId] ?? {}).some(
          (k) => !(k in sent) || draftsRef.current[itemId]![k] !== sent[k],
        );
        setStates((s) => ({ ...s, [itemId]: stillDirty ? 'dirty' : 'saved' }));
        if (stillDirty) timers.current[itemId] = setTimeout(() => flush(itemId), 300);
        setSaveError('');
        qc.setQueryData(
          key,
          (old: any) =>
            old && {
              ...old,
              ...res.assessment,
              items: old.items.map((i: any) => (i.id === itemId ? { ...i, ...res.item } : i)),
              validation: res.validation,
            },
        );
      } catch (e) {
        const err = e as ApiError;
        setStates((s) => ({ ...s, [itemId]: err.code === 'STALE_VERSION' ? 'conflict' : 'error' }));
        setSaveError(
          err.code === 'STALE_VERSION'
            ? 'Someone else changed this category. Reload to see the latest version – your unsaved text is kept in the form until you reload.'
            : err.message,
        );
      }
    },
    [id, qc],
  );

  const change = (itemId: string, patch: Record<string, unknown>) => {
    setDrafts((cur) => ({ ...cur, [itemId]: { ...(cur[itemId] ?? {}), ...patch } }));
    setStates((s) => ({ ...s, [itemId]: 'dirty' }));
    clearTimeout(timers.current[itemId]);
    timers.current[itemId] = setTimeout(() => flush(itemId), 900);
  };
  const dirtyIds = Object.entries(states)
    .filter(([, s]) => s === 'dirty' || s === 'saving' || s === 'error')
    .map(([k]) => k);
  const flushAll = async () => {
    await Promise.all(Object.keys(timers.current).map((k) => flush(k)));
  };
  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => {
      if (dirtyIds.length) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  });
  useEffect(
    () => () => {
      Object.values(timers.current).forEach(clearTimeout);
    },
    [],
  );

  const select = async (i: number) => {
    const cur = a?.items[sel];
    if (cur) await flush(cur.id);
    setSel(Math.max(0, Math.min(i, (a?.items.length ?? 1) - 1)));
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.altKey && e.key === 'ArrowDown') {
      e.preventDefault();
      select(sel + 1);
    }
    if (e.altKey && e.key === 'ArrowUp') {
      e.preventDefault();
      select(sel - 1);
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      flushAll();
    }
  };

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: key });
    qc.invalidateQueries({ queryKey: ['assessments'] });
    qc.invalidateQueries({ queryKey: ['inbox-count'] });
    qc.invalidateQueries({ queryKey: ['dashboard'] });
  };
  const transition = useMutation({
    mutationFn: async ({ action, comment }: { action: string; comment?: string }) => {
      await flushAll();
      const fresh = await api<any>(`/assessments/${id}`);
      return api(`/assessments/${id}/transition`, {
        body: { action, comment, expectedVersion: fresh.version },
        idempotencyKey: idemKey(),
      });
    },
    onSuccess: invalidate,
  });
  const [reason, setReason] = useState('');
  const revise = useMutation({
    mutationFn: () => api<any>(`/assessments/${id}/revise`, { body: { reason } }),
    onSuccess: (r) => router.push(`/assessments/${r.id}`),
  });
  const [ov, setOv] = useState({ newRating: '', reason: '' });
  const override = useMutation({
    mutationFn: () =>
      api(`/assessments/${id}/overrides`, {
        body: { ...ov, expectedVersion: a.version },
        idempotencyKey: idemKey(),
      }),
    onSuccess: () => {
      setOv({ newRating: '', reason: '' });
      invalidate();
    },
  });
  const addComment = async (itemId: string | null, body: string) => {
    await api(`/assessments/${id}/comments`, { body: { itemId, body, kind: 'REVIEW' } });
    invalidate();
  };

  return (
    <QueryState q={q}>
      {a &&
        (() => {
          const item = a.items[sel];
          const editable = a.canEdit;
          const issues = a.validation as any[];
          const prev = a.revisions?.find((r: any) => r.revision === a.revision - 1);
          return (
            <div onKeyDown={onKey}>
              <div className="sticky top-0 z-20 -mx-5 -mt-5 mb-4 border-b bg-background/95 px-5 py-3 backdrop-blur">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h1 className="text-lg font-semibold">
                      {a.entity.name}{' '}
                      <span className="text-sm font-normal text-muted-foreground">
                        {a.entity.code} · {a.cycle.year} · revision {a.revision}
                      </span>
                    </h1>
                    <p className="text-xs text-muted-foreground">
                      {a.entity.segment_name ?? '—'} / {a.entity.department_name ?? '—'} · Owner:{' '}
                      {a.entity.owner_name ?? '—'} · Assessor: {a.assessor?.display_name} ·{' '}
                      <Badge>{a.entity.classification}</Badge>
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusBadge status={a.status} />
                    {dirtyIds.length > 0 && (
                      <span className="text-xs font-semibold text-amber-700">Unsaved changes</span>
                    )}
                  </div>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-3">
                  <WorkflowActions
                    actions={a.actions}
                    busy={transition.isPending}
                    run={(action, comment) => transition.mutateAsync({ action, comment })}
                  />
                  {['APPROVED', 'LOCKED'].includes(a.status) && can('assessment.create') && (
                    <Dialog>
                      <DialogTrigger asChild>
                        <Button size="sm" variant="outline">
                          Revise…
                        </Button>
                      </DialogTrigger>
                      <DialogContent
                        title="Create a revision"
                        description="Approved data is never edited in place. The revision needs a reason and goes through the approval trail again."
                      >
                        <Field label="Reason">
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
                  {prev && (
                    <Link className="text-sm underline" href={`/assessments/${id}/compare?with=${prev.id}`}>
                      Compare with revision {prev.revision}
                    </Link>
                  )}
                </div>
              </div>
              <DemoWarning text={a.ruleSet.warning} />
              {transition.error && (
                <div className="mb-3">
                  <ErrorAlert error={transition.error} />
                </div>
              )}
              {saveError && (
                <Alert tone="danger" className="mb-3" title="Autosave problem">
                  {saveError}{' '}
                  {states[item?.id] === 'conflict' && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setDrafts({});
                        setStates({});
                        setSaveError('');
                        invalidate();
                      }}
                    >
                      Reload
                    </Button>
                  )}
                </Alert>
              )}

              <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-6">
                {[
                  ['High', a.count_high],
                  ['Moderate-high', a.count_moderate_high],
                  ['Moderate', a.count_moderate],
                  ['Low', a.count_low],
                  ['Applicable', a.applicable_count],
                  ['Score', a.composite_score ?? '—'],
                ].map(([t, v]) => (
                  <Card key={t as string}>
                    <CardContent className="p-3">
                      <p className="text-xs text-muted-foreground">{t}</p>
                      <p className="text-xl font-semibold">{v as any}</p>
                    </CardContent>
                  </Card>
                ))}
                <Card className="col-span-2 md:col-span-3">
                  <CardContent className="flex flex-wrap items-center gap-2 p-3 text-sm">
                    <span>Calculated</span>
                    <RatingBadge
                      code={a.calculated_composite_code}
                      label={label(a.calculated_composite_code)}
                    />
                    <span>→ Final</span>
                    <RatingBadge code={a.final_composite_code} label={label(a.final_composite_code)} />
                    {a.final_composite_code !== a.calculated_composite_code && (
                      <Badge tone="info">Override applied</Badge>
                    )}
                  </CardContent>
                </Card>
                <Card className="col-span-2 md:col-span-3">
                  <CardContent className="p-3 text-sm">
                    Scoring rules: {a.ruleSet.name} v{a.ruleSet.version} · calc. rule{' '}
                    {a.ruleSet.calculationRuleVersion} · {label(a.ruleSet.strategy)}
                  </CardContent>
                </Card>
              </div>

              {issues.length > 0 && editable && (
                <Alert
                  tone="warning"
                  className="mb-3"
                  title={`${issues.length} item(s) to complete before submission`}
                >
                  <ul className="list-disc pl-5">
                    {issues.slice(0, 8).map((i, n) => (
                      <li key={n}>
                        <button
                          className="underline"
                          onClick={() => {
                            const idx = a.items.findIndex((x: any) => x.id === i.itemId);
                            if (idx >= 0) {
                              setTab('assessment');
                              select(idx);
                            }
                          }}
                        >
                          {i.category}
                        </button>
                        : {i.message}
                      </li>
                    ))}
                    {issues.length > 8 && <li>…and {issues.length - 8} more</li>}
                  </ul>
                </Alert>
              )}

              <Tabs value={tab} onValueChange={setTab}>
                <TabsList>
                  <TabsTrigger value="assessment">Assessment</TabsTrigger>
                  <TabsTrigger value="review">Review & overrides</TabsTrigger>
                  <TabsTrigger value="attachments">Attachments</TabsTrigger>
                  <TabsTrigger value="history">History & approvals</TabsTrigger>
                </TabsList>
                <TabsContent value="assessment">
                  <p className="mb-2 text-xs text-muted-foreground">
                    Keyboard: <kbd>Alt</kbd>+<kbd>↑</kbd>/<kbd>↓</kbd> switch category · <kbd>Ctrl</kbd>+
                    <kbd>S</kbd> save now. Changes autosave.
                  </p>
                  <div className="grid gap-4 lg:grid-cols-[22rem_1fr]">
                    <nav aria-label="Risk categories">
                      <ul className="space-y-1">
                        {a.items.map((i: any, n: number) => {
                          const bad = issues.some((x) => x.itemId === i.id);
                          return (
                            <li key={i.id}>
                              <button
                                aria-current={n === sel}
                                onClick={() => select(n)}
                                className={cn(
                                  'flex w-full items-center justify-between gap-2 rounded border px-2 py-1.5 text-left text-sm hover:bg-accent',
                                  n === sel && 'border-primary bg-accent',
                                )}
                              >
                                <span className="min-w-0 truncate">
                                  {n + 1}. {i.category_name}
                                </span>
                                <span className="flex shrink-0 items-center gap-1">
                                  {!i.applicable && <Badge>N/A</Badge>}
                                  {i.applicable && (
                                    <RatingBadge code={i.inherent_code} label={i.inherent_code ?? '—'} />
                                  )}
                                  {i.applicable && (
                                    <RatingBadge
                                      code={i.calculated_residual_code}
                                      label={
                                        i.calculated_residual_code ? label(i.calculated_residual_code) : '—'
                                      }
                                    />
                                  )}
                                  {bad && (
                                    <span
                                      aria-label="incomplete"
                                      title="Incomplete"
                                      className="text-amber-600"
                                    >
                                      ●
                                    </span>
                                  )}
                                  {states[i.id] && states[i.id] !== 'saved' && (
                                    <span className="text-xs text-muted-foreground">✎</span>
                                  )}
                                </span>
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    </nav>
                    <Card>
                      <CardContent className="pt-4">
                        {item && (
                          <CategoryEditor
                            key={item.id}
                            item={item}
                            draft={drafts[item.id] ?? {}}
                            scales={a.ruleSet.scales}
                            readOnly={!editable}
                            state={states[item.id]}
                            issues={issues.filter((x) => x.itemId === item.id)}
                            onChange={(p) => change(item.id, p)}
                            onRetry={() => flush(item.id)}
                            comments={a.comments.filter((c: any) => c.item_id === item.id)}
                            onSaveControls={async (c) => {
                              await api(`/assessments/${id}/items/${item.id}/controls`, {
                                method: 'PUT',
                                body: { controls: c },
                              });
                              invalidate();
                            }}
                            onComment={(b) => addComment(item.id, b)}
                          />
                        )}
                      </CardContent>
                    </Card>
                  </div>
                  <h2 className="mb-1 mt-6 text-sm font-semibold">Matrix overview</h2>
                  <Table>
                    <THead>
                      <TR>
                        <TH>#</TH>
                        <TH>Category</TH>
                        <TH>Inherent</TH>
                        <TH>Control</TH>
                        <TH>Residual</TH>
                      </TR>
                    </THead>
                    <TBody>
                      {a.items.map((i: any, n: number) => (
                        <TR key={i.id} className="cursor-pointer" onClick={() => select(n)}>
                          <TD>{n + 1}</TD>
                          <TD>{i.category_name}</TD>
                          <TD>{i.applicable ? label(i.inherent_code) : 'N/A'}</TD>
                          <TD>{i.applicable ? label(i.control_code) : 'N/A'}</TD>
                          <TD>
                            <RatingBadge
                              code={i.calculated_residual_code}
                              label={i.applicable ? label(i.calculated_residual_code) : 'N/A'}
                            />
                          </TD>
                        </TR>
                      ))}
                    </TBody>
                  </Table>
                </TabsContent>
                <TabsContent value="review">
                  <div className="grid gap-4 md:grid-cols-2">
                    <Card>
                      <CardContent className="space-y-2 pt-4">
                        <h3 className="font-semibold">Comments</h3>
                        <ul className="space-y-1 text-sm">
                          {a.comments.map((c: any) => (
                            <li key={c.id} className="rounded border p-2">
                              <b>{c.author_name}</b>{' '}
                              <span className="text-xs text-muted-foreground">
                                {label(c.kind)} · {fmtDateTime(c.created_at)}
                              </span>
                              <p>{c.body}</p>
                            </li>
                          ))}
                          {!a.comments.length && <li className="text-muted-foreground">No comments.</li>}
                        </ul>
                        <GeneralComment onSend={(b) => addComment(null, b)} />
                      </CardContent>
                    </Card>
                    <Card>
                      <CardContent className="space-y-2 pt-4">
                        <h3 className="font-semibold">Composite rating overrides</h3>
                        <p className="text-xs text-muted-foreground">
                          An override never replaces the calculated rating; it is stored separately with
                          reason, actor and approval.
                        </p>
                        <Table>
                          <THead>
                            <TR>
                              <TH>Old → new</TH>
                              <TH>Status</TH>
                              <TH>Requested by</TH>
                              <TH>Reason</TH>
                            </TR>
                          </THead>
                          <TBody>
                            {a.overrides.map((o: any) => (
                              <TR key={o.id}>
                                <TD>
                                  {label(o.old_rating)} → <b>{label(o.new_rating)}</b>
                                </TD>
                                <TD>
                                  <StatusBadge status={o.status} />
                                </TD>
                                <TD>
                                  {o.requested_by_name}
                                  <br />
                                  <span className="text-xs text-muted-foreground">
                                    {fmtDateTime(o.requested_at)}
                                  </span>
                                </TD>
                                <TD>{o.reason}</TD>
                              </TR>
                            ))}
                          </TBody>
                        </Table>
                        {!a.overrides.length && (
                          <p className="text-sm text-muted-foreground">No overrides.</p>
                        )}
                        {can('assessment.override.request') &&
                          ['IN_REVIEW', 'CALIBRATED', 'APPROVED'].includes(a.status) && (
                            <div className="space-y-2 rounded border p-3">
                              <h4 className="text-sm font-medium">Request an override</h4>
                              <Field label="New composite rating">
                                <Select
                                  value={ov.newRating}
                                  onChange={(e) => setOv({ ...ov, newRating: e.target.value })}
                                >
                                  <option value="">Select…</option>
                                  {a.ruleSet.scales.COMPOSITE.filter(
                                    (s: any) => !s.isNotApplicable && s.code !== a.final_composite_code,
                                  ).map((s: any) => (
                                    <option key={s.code} value={s.code}>
                                      {s.label}
                                    </option>
                                  ))}
                                </Select>
                              </Field>
                              <Field label="Justification (mandatory, min. 10 characters)">
                                <Textarea
                                  value={ov.reason}
                                  onChange={(e) => setOv({ ...ov, reason: e.target.value })}
                                />
                              </Field>
                              {override.error && (
                                <Alert tone="danger">{(override.error as ApiError).message}</Alert>
                              )}
                              <Button
                                size="sm"
                                disabled={!ov.newRating || ov.reason.trim().length < 10 || override.isPending}
                                onClick={() => override.mutate()}
                              >
                                Submit override for approval
                              </Button>
                            </div>
                          )}
                      </CardContent>
                    </Card>
                  </div>
                </TabsContent>
                <TabsContent value="attachments">
                  <AttachmentsPanel linkedType="ASSESSMENT" linkedId={id} />
                </TabsContent>
                <TabsContent value="history">
                  <div className="grid gap-4 md:grid-cols-2">
                    <Card>
                      <CardContent className="pt-4">
                        <h3 className="mb-2 font-semibold">Status history</h3>
                        <History rows={a.history} />
                      </CardContent>
                    </Card>
                    <Card>
                      <CardContent className="pt-4">
                        <h3 className="mb-2 font-semibold">Approvals</h3>
                        {a.approvals.length === 0 && (
                          <p className="text-sm text-muted-foreground">No approvals requested.</p>
                        )}
                        <ul className="space-y-2 text-sm">
                          {a.approvals.map((p: any) => (
                            <li key={p.id} className="rounded border p-2">
                              <b>{label(p.status)}</b> – {p.summary}
                              <ul className="text-muted-foreground">
                                {p.steps.map((s: any) => (
                                  <li key={s.step_no}>
                                    {s.name}: {label(s.status)}
                                    {s.decided_by_name && ` by ${s.decided_by_name}`}
                                    {s.comment && ` – “${s.comment}”`}
                                  </li>
                                ))}
                              </ul>
                            </li>
                          ))}
                        </ul>
                        <p className="mt-2 text-xs text-muted-foreground">
                          Approvers decide in the{' '}
                          <Link className="underline" href="/approvals">
                            approval inbox
                          </Link>
                          .
                        </p>
                        <h3 className="mb-1 mt-4 font-semibold">Revisions</h3>
                        <ul className="text-sm">
                          {a.revisions.map((r: any) => (
                            <li key={r.id}>
                              <Link className="underline" href={`/assessments/${r.id}`}>
                                Revision {r.revision}
                              </Link>{' '}
                              – <StatusBadge status={r.status} />{' '}
                              {r.revision_reason && (
                                <span className="text-muted-foreground">“{r.revision_reason}”</span>
                              )}
                            </li>
                          ))}
                        </ul>
                      </CardContent>
                    </Card>
                  </div>
                </TabsContent>
              </Tabs>
            </div>
          );
        })()}
    </QueryState>
  );
}

function GeneralComment({ onSend }: { onSend: (b: string) => Promise<void> }) {
  const [v, setV] = useState('');
  return (
    <div className="flex gap-2">
      <Input
        aria-label="General comment"
        value={v}
        onChange={(e) => setV(e.target.value)}
        placeholder="Add a general comment…"
      />
      <Button
        size="sm"
        disabled={!v.trim()}
        onClick={async () => {
          await onSend(v);
          setV('');
        }}
      >
        Send
      </Button>
    </div>
  );
}

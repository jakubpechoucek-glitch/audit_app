'use client';
import {
  Alert,
  Badge,
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogTrigger,
  Field,
  Input,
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
import { useState } from 'react';
import { PageHeader, QueryState, StatusBadge } from '@/components/common';
import { api, ApiError } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDate, label } from '@/lib/format';

function Categories() {
  const can = useCan();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['categories'], queryFn: () => api<any[]>('/config/categories') });
  const [edit, setEdit] = useState<any>(null);
  const save = useMutation({
    mutationFn: (c: any) =>
      c.id
        ? api(`/config/categories/${c.id}`, {
            method: 'PUT',
            body: {
              name: c.name,
              description: c.description || null,
              isActive: c.is_active,
              sortOrder: Number(c.sort_order),
            },
          })
        : api('/config/categories', {
            body: {
              code: c.code,
              name: c.name,
              description: c.description || null,
              isActive: true,
              sortOrder: Number(c.sort_order),
            },
          }),
    onSuccess: () => {
      setEdit(null);
      qc.invalidateQueries({ queryKey: ['categories'] });
    },
  });
  return (
    <>
      <Alert tone="info" className="mb-3">
        Categories are versioned. Changing one creates a new version; existing assessments keep the version
        they were created with.
      </Alert>
      {can('config.manage') && (
        <Button
          className="mb-2"
          size="sm"
          onClick={() =>
            setEdit({
              code: '',
              name: '',
              description: '',
              sort_order: (q.data?.length ?? 0) * 10 + 10,
              is_active: true,
            })
          }
        >
          Add category
        </Button>
      )}
      <QueryState q={q}>
        <Table>
          <THead>
            <TR>
              <TH>#</TH>
              <TH>Code</TH>
              <TH>Name</TH>
              <TH>Version</TH>
              <TH>Active</TH>
              <TH>
                <span className="sr-only">Edit</span>
              </TH>
            </TR>
          </THead>
          <TBody>
            {q.data?.map((c) => (
              <TR key={c.id}>
                <TD>{c.sort_order}</TD>
                <TD>
                  <code>{c.code}</code>
                </TD>
                <TD>
                  {c.name}
                  <br />
                  <span className="text-xs text-muted-foreground">{c.description}</span>
                </TD>
                <TD>v{c.version_no}</TD>
                <TD>{c.is_active ? 'Yes' : <Badge>No</Badge>}</TD>
                <TD>
                  {can('config.manage') && (
                    <Button size="sm" variant="outline" onClick={() => setEdit(c)}>
                      Edit
                    </Button>
                  )}
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </QueryState>
      <Dialog open={!!edit} onOpenChange={(o) => !o && setEdit(null)}>
        {edit && (
          <DialogContent title={edit.id ? `Edit ${edit.code} (new version)` : 'New category'}>
            {!edit.id && (
              <Field label="Code (A–Z, 0–9, _)">
                <Input
                  value={edit.code}
                  onChange={(e) => setEdit({ ...edit, code: e.target.value.toUpperCase() })}
                />
              </Field>
            )}
            <Field label="Name">
              <Input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
            </Field>
            <Field label="Description">
              <Textarea
                value={edit.description ?? ''}
                onChange={(e) => setEdit({ ...edit, description: e.target.value })}
              />
            </Field>
            <Field label="Sort order">
              <Input
                type="number"
                value={edit.sort_order}
                onChange={(e) => setEdit({ ...edit, sort_order: e.target.value })}
              />
            </Field>
            {edit.id && (
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={edit.is_active}
                  onChange={(e) => setEdit({ ...edit, is_active: e.target.checked })}
                />{' '}
                Active
              </label>
            )}
            {save.error && <Alert tone="danger">{(save.error as ApiError).message}</Alert>}
            <div className="flex justify-end gap-2">
              <DialogClose asChild>
                <Button variant="outline">Cancel</Button>
              </DialogClose>
              <Button
                disabled={edit.name.trim().length < 2 || save.isPending}
                onClick={() => save.mutate(edit)}
              >
                Save
              </Button>
            </div>
          </DialogContent>
        )}
      </Dialog>
    </>
  );
}

function RuleSets() {
  const can = useCan();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['rule-sets'], queryFn: () => api<any[]>('/config/rule-sets') });
  const [open, setOpen] = useState('');
  const detail = useQuery({
    queryKey: ['rule-set', open],
    queryFn: () => api<any>(`/config/rule-sets/${open}`),
    enabled: !!open,
  });
  const clone = useMutation({
    mutationFn: (id: string) => api(`/config/rule-sets/${id}/clone`, { body: {} }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['rule-sets'] }),
  });
  const [reason, setReason] = useState('');
  const activate = useMutation({
    mutationFn: (id: string) => api(`/config/rule-sets/${id}/activate`, { body: { reason } }),
    onSuccess: () => {
      setReason('');
      qc.invalidateQueries({ queryKey: ['rule-sets'] });
      qc.invalidateQueries({ queryKey: ['rule-set'] });
    },
  });
  const d = detail.data;
  const inh = d?.values.filter((v: any) => v.scaleCode === 'INHERENT' && !v.isNotApplicable) ?? [];
  const ctl = d?.values.filter((v: any) => v.scaleCode === 'CONTROL' && !v.isNotApplicable) ?? [];
  return (
    <>
      <QueryState q={q}>
        <Table>
          <THead>
            <TR>
              <TH>Name</TH>
              <TH>Ver.</TH>
              <TH>Status</TH>
              <TH>Composite</TH>
              <TH>Cycles</TH>
              <TH>Activated</TH>
              <TH>
                <span className="sr-only">Actions</span>
              </TH>
            </TR>
          </THead>
          <TBody>
            {q.data?.map((r) => (
              <TR key={r.id}>
                <TD>
                  {r.name} {r.is_demo && <Badge tone="danger">DEMO – NOT APPROVED FOR PRODUCTION</Badge>}
                </TD>
                <TD>{r.version}</TD>
                <TD>
                  <StatusBadge status={r.status} />
                </TD>
                <TD>{label(r.composite_strategy)}</TD>
                <TD>{r.cycles_using}</TD>
                <TD>{fmtDate(r.activated_at)}</TD>
                <TD className="space-x-1">
                  <Button size="sm" variant="outline" onClick={() => setOpen(r.id)}>
                    View
                  </Button>
                  {can('config.manage') && (
                    <Button size="sm" variant="outline" onClick={() => clone.mutate(r.id)}>
                      Clone as draft
                    </Button>
                  )}
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </QueryState>
      {clone.error && (
        <Alert tone="danger" className="mt-2">
          {(clone.error as ApiError).message}
        </Alert>
      )}
      <Dialog open={!!open} onOpenChange={(o) => !o && setOpen('')}>
        {d && (
          <DialogContent
            title={`${d.name} v${d.version}`}
            description={d.warning ?? 'Scoring rule set'}
            className="max-h-[90vh] max-w-4xl overflow-auto"
          >
            {d.warning && (
              <Alert tone="danger" title={d.warning}>
                Demonstration matrix. Cells marked ASSUMED are not confirmed by the business.
              </Alert>
            )}
            {d.problems?.length > 0 && (
              <Alert tone="warning" title="Validation problems">
                <ul className="list-disc pl-5">
                  {d.problems.map((p: any, i: number) => (
                    <li key={i}>{p.message ?? String(p)}</li>
                  ))}
                </ul>
              </Alert>
            )}
            <h4 className="font-semibold">Residual risk matrix (inherent × control)</h4>
            <Table>
              <THead>
                <TR>
                  <TH>Inherent \ Control</TH>
                  {ctl.map((c: any) => (
                    <TH key={c.code}>{c.label}</TH>
                  ))}
                </TR>
              </THead>
              <TBody>
                {inh.map((i: any) => (
                  <TR key={i.code}>
                    <TD className="font-medium">{i.label}</TD>
                    {ctl.map((c: any) => {
                      const m = d.matrix.find(
                        (x: any) => x.inherentCode === i.code && x.controlCode === c.code,
                      );
                      return (
                        <TD key={c.code}>
                          {m ? label(m.residualCode) : '—'}
                          {m?.provenance === 'ASSUMED' && (
                            <Badge tone="warning" className="ml-1">
                              assumed
                            </Badge>
                          )}
                        </TD>
                      );
                    })}
                  </TR>
                ))}
              </TBody>
            </Table>
            <h4 className="font-semibold">Weights and composite thresholds</h4>
            <p className="text-sm">
              Weights:{' '}
              {d.values
                .filter((v: any) => v.scaleCode === 'RESIDUAL' && !v.isNotApplicable)
                .map((v: any) => `${v.label} = ${v.weight}`)
                .join(' · ')}
            </p>
            <p className="text-sm">
              Thresholds (minimum score):{' '}
              {d.thresholds.map((t: any) => `${label(t.ratingCode)} ≥ ${t.minScore}`).join(' · ')}
            </p>
            {can('config.manage') && d.status === 'DRAFT' && (
              <div className="space-y-2 rounded border p-3">
                <Field label="Reason for activation">
                  <Input value={reason} onChange={(e) => setReason(e.target.value)} />
                </Field>
                {activate.error && <Alert tone="danger">{(activate.error as ApiError).message}</Alert>}
                <Button disabled={reason.trim().length < 5} onClick={() => activate.mutate(d.id)}>
                  Activate this rule set
                </Button>
              </div>
            )}
          </DialogContent>
        )}
      </Dialog>
    </>
  );
}

function Settings() {
  const can = useCan();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['settings'], queryFn: () => api<any[]>('/config/settings') });
  const [edit, setEdit] = useState<{ key: string; text: string } | null>(null);
  const [err, setErr] = useState('');
  const save = useMutation({
    mutationFn: () =>
      api(`/config/settings/${edit!.key}`, { method: 'PUT', body: { value: JSON.parse(edit!.text) } }),
    onSuccess: () => {
      setEdit(null);
      qc.invalidateQueries({ queryKey: ['settings'] });
    },
    onError: (e) => setErr((e as Error).message),
  });
  return (
    <QueryState q={q}>
      <ul className="space-y-2">
        {q.data?.map((s) => (
          <li key={s.key} className="rounded border p-3 text-sm">
            <div className="flex items-center justify-between">
              <b>{s.key}</b>
              {can('config.manage') && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setErr('');
                    setEdit({ key: s.key, text: JSON.stringify(s.value, null, 2) });
                  }}
                >
                  Edit
                </Button>
              )}
            </div>
            <p className="text-muted-foreground">{s.description}</p>
            <pre className="mt-1 overflow-auto rounded bg-muted p-2 text-xs">{JSON.stringify(s.value)}</pre>
          </li>
        ))}
      </ul>
      <Dialog open={!!edit} onOpenChange={(o) => !o && setEdit(null)}>
        {edit && (
          <DialogContent
            title={`Edit ${edit.key}`}
            description="Value is JSON. The change is audited with before/after values."
          >
            <Textarea
              className="min-h-[160px] font-mono text-xs"
              value={edit.text}
              onChange={(e) => setEdit({ ...edit, text: e.target.value })}
            />
            {err && <Alert tone="danger">{err}</Alert>}
            <div className="flex justify-end gap-2">
              <DialogClose asChild>
                <Button variant="outline">Cancel</Button>
              </DialogClose>
              <Button onClick={() => save.mutate()}>Save</Button>
            </div>
          </DialogContent>
        )}
      </Dialog>
    </QueryState>
  );
}

function Workflows() {
  const [code, setCode] = useState('ASSESSMENT');
  const q = useQuery({ queryKey: ['workflow', code], queryFn: () => api<any>(`/config/workflows/${code}`) });
  return (
    <>
      <Select
        aria-label="Workflow"
        value={code}
        onChange={(e) => setCode(e.target.value)}
        className="mb-3 max-w-xs"
      >
        <option value="ASSESSMENT">Risk assessment</option>
        <option value="CYCLE">Audit cycle</option>
        <option value="PLAN">Annual plan</option>
      </Select>
      <Alert tone="info" className="mb-3">
        This approval workflow is a documented default (NEEDS_BUSINESS_CONFIRMATION) and is data-driven, so it
        can be changed without code changes.
      </Alert>
      <QueryState q={q}>
        {q.data && (
          <Table>
            <THead>
              <TR>
                <TH>From</TH>
                <TH>Action</TH>
                <TH>To</TH>
                <TH>Permission</TH>
                <TH>Rules</TH>
              </TR>
            </THead>
            <TBody>
              {q.data.transitions.map((t: any, i: number) => (
                <TR key={i}>
                  <TD>{label(t.from_state)}</TD>
                  <TD>{label(t.action)}</TD>
                  <TD>{label(t.to_state)}</TD>
                  <TD>
                    <code className="text-xs">{t.required_permission ?? 'via approval'}</code>
                  </TD>
                  <TD className="text-xs">
                    {[
                      t.requires_comment && 'comment required',
                      t.creates_approval && 'creates approval',
                      t.via_approval && 'approval decision',
                      t.sod_forbidden_actors?.length && `SoD: not ${t.sod_forbidden_actors.join('/')}`,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </QueryState>
    </>
  );
}

export default function Config() {
  return (
    <>
      <PageHeader
        title="Configuration"
        subtitle="Risk categories, scoring rules, settings and workflow definitions are versioned data – not code."
      />
      <Tabs defaultValue="categories">
        <TabsList>
          <TabsTrigger value="categories">Risk categories</TabsTrigger>
          <TabsTrigger value="rules">Scoring rules</TabsTrigger>
          <TabsTrigger value="settings">Settings</TabsTrigger>
          <TabsTrigger value="workflows">Workflows</TabsTrigger>
        </TabsList>
        <TabsContent value="categories">
          <Categories />
        </TabsContent>
        <TabsContent value="rules">
          <RuleSets />
        </TabsContent>
        <TabsContent value="settings">
          <Settings />
        </TabsContent>
        <TabsContent value="workflows">
          <Workflows />
        </TabsContent>
      </Tabs>
    </>
  );
}

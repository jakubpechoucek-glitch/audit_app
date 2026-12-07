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
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Table,
  TBody,
  TD,
  TH,
  THead,
  TR,
} from '@audit/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { useState } from 'react';
import { AttachmentsPanel } from '@/components/attachments-panel';
import { PageHeader, QueryState, StatusBadge } from '@/components/common';
import { EntityForm } from '@/components/entity-form';
import { api, ApiError } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDate, fmtDateTime, label } from '@/lib/format';

const List = ({ items }: { items?: string[] }) =>
  items?.length ? (
    <ul className="list-disc pl-5">
      {items.map((i) => (
        <li key={i}>{i}</li>
      ))}
    </ul>
  ) : (
    <span className="text-muted-foreground">—</span>
  );

export default function EntityDetail() {
  const { id } = useParams<{ id: string }>();
  const can = useCan();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['entity', id], queryFn: () => api<any>(`/entities/${id}`) });
  const versions = useQuery({
    queryKey: ['entity-versions', id],
    queryFn: () => api<any[]>(`/entities/${id}/versions`),
  });
  const assessments = useQuery({
    queryKey: ['entity-assessments', id],
    queryFn: () => api<any>(`/assessments?entityId=${id}&pageSize=50`),
    enabled: can('assessment.view'),
  });
  const [editing, setEditing] = useState(false);
  const [reason, setReason] = useState('');
  const e = q.data;
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['entity', id] });
    qc.invalidateQueries({ queryKey: ['entity-versions', id] });
    qc.invalidateQueries({ queryKey: ['entities'] });
  };
  const archive = useMutation({
    mutationFn: () => api(`/entities/${id}/archive`, { body: { expectedVersion: e.version, reason } }),
    onSuccess: refresh,
  });
  return (
    <QueryState q={q}>
      {e && (
        <>
          <PageHeader
            title={`${e.code} – ${e.name}`}
            subtitle={`Version ${e.version}`}
            actions={
              <>
                <Badge tone={e.classification === 'INTERNAL' ? 'neutral' : 'warning'}>
                  {label(e.classification)}
                </Badge>
                {e.is_archived && <Badge>Archived</Badge>}
                {can('universe.manage') && !e.is_archived && (
                  <Button size="sm" variant="outline" onClick={() => setEditing(!editing)}>
                    {editing ? 'Cancel edit' : 'Edit'}
                  </Button>
                )}
                {can('universe.manage') && !e.is_archived && (
                  <Dialog>
                    <DialogTrigger asChild>
                      <Button size="sm" variant="outline">
                        Archive
                      </Button>
                    </DialogTrigger>
                    <DialogContent
                      title="Archive entity"
                      description="Archived entities cannot be assessed. History is kept."
                    >
                      <Field label="Reason">
                        <Input value={reason} onChange={(x) => setReason(x.target.value)} />
                      </Field>
                      {archive.error && <Alert tone="danger">{(archive.error as ApiError).message}</Alert>}
                      <div className="flex justify-end gap-2">
                        <DialogClose asChild>
                          <Button variant="outline">Cancel</Button>
                        </DialogClose>
                        <Button
                          variant="destructive"
                          disabled={reason.trim().length < 3}
                          onClick={() => archive.mutate()}
                        >
                          Archive
                        </Button>
                      </div>
                    </DialogContent>
                  </Dialog>
                )}
              </>
            }
          />
          {editing ? (
            <EntityForm
              mode="edit"
              initial={e}
              onSubmit={async (v) => {
                await api(`/entities/${id}`, { method: 'PATCH', body: { ...v, expectedVersion: e.version } });
                setEditing(false);
                refresh();
              }}
            />
          ) : (
            <Tabs defaultValue="details">
              <TabsList>
                <TabsTrigger value="details">Details</TabsTrigger>
                <TabsTrigger value="assessments">Assessments</TabsTrigger>
                <TabsTrigger value="attachments">Attachments</TabsTrigger>
                <TabsTrigger value="versions">Version history</TabsTrigger>
              </TabsList>
              <TabsContent value="details">
                <Card>
                  <CardContent className="grid gap-4 pt-4 text-sm md:grid-cols-2">
                    <div>
                      <b>Segment</b>
                      <p>{e.segment_name ?? '—'}</p>
                    </div>
                    <div>
                      <b>Department</b>
                      <p>{e.department_name ?? '—'}</p>
                    </div>
                    <div>
                      <b>Owner</b>
                      <p>{e.owner_user_name ?? e.owner_name ?? '—'}</p>
                    </div>
                    <div>
                      <b>Last audit / frequency</b>
                      <p>
                        {fmtDate(e.previous_audit_date)} ·{' '}
                        {e.audit_frequency_months ? `${e.audit_frequency_months} months` : '—'}
                      </p>
                    </div>
                    <div className="md:col-span-2">
                      <b>Description</b>
                      <p>{e.description ?? '—'}</p>
                    </div>
                    <div>
                      <b>Key IT applications</b>
                      <List items={e.key_it_applications} />
                    </div>
                    <div>
                      <b>Key products & services</b>
                      <List items={e.key_products_services} />
                    </div>
                    <div>
                      <b>Key regulations</b>
                      <List items={e.key_regulations} />
                    </div>
                    <div>
                      <b>Key strategies / projects</b>
                      <List items={e.key_strategies_projects} />
                    </div>
                  </CardContent>
                </Card>
              </TabsContent>
              <TabsContent value="assessments">
                {assessments.data?.items.length ? (
                  <Table>
                    <THead>
                      <TR>
                        <TH>Cycle</TH>
                        <TH>Rev.</TH>
                        <TH>Status</TH>
                        <TH>Final rating</TH>
                      </TR>
                    </THead>
                    <TBody>
                      {assessments.data.items.map((a: any) => (
                        <TR key={a.id}>
                          <TD>
                            <Link className="underline" href={`/assessments/${a.id}`}>
                              {a.cycle_year}
                            </Link>
                          </TD>
                          <TD>{a.revision}</TD>
                          <TD>
                            <StatusBadge status={a.status} />
                          </TD>
                          <TD>{label(a.final_composite_code)}</TD>
                        </TR>
                      ))}
                    </TBody>
                  </Table>
                ) : (
                  <p className="text-sm text-muted-foreground">No assessments yet.</p>
                )}
              </TabsContent>
              <TabsContent value="attachments">
                <AttachmentsPanel linkedType="ENTITY" linkedId={id} />
              </TabsContent>
              <TabsContent value="versions">
                <QueryState q={versions}>
                  <Table>
                    <THead>
                      <TR>
                        <TH>Version</TH>
                        <TH>Name</TH>
                        <TH>Class.</TH>
                        <TH>Changed by</TH>
                        <TH>When</TH>
                        <TH>Reason</TH>
                      </TR>
                    </THead>
                    <TBody>
                      {versions.data?.map((v) => (
                        <TR key={v.version_no}>
                          <TD>{v.version_no}</TD>
                          <TD>{v.name}</TD>
                          <TD>{v.classification}</TD>
                          <TD>{v.changed_by_name ?? '—'}</TD>
                          <TD>{fmtDateTime(v.created_at)}</TD>
                          <TD>{v.change_reason ?? '—'}</TD>
                        </TR>
                      ))}
                    </TBody>
                  </Table>
                </QueryState>
              </TabsContent>
            </Tabs>
          )}
        </>
      )}
    </QueryState>
  );
}

'use client';
import {
  Alert,
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogTrigger,
  Input,
  Table,
  TBody,
  TD,
  TH,
  THead,
  TR,
} from '@audit/ui';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { PageHeader, QueryState } from '@/components/common';
import { api, qs } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDateTime } from '@/lib/format';

export default function AuditLog() {
  const can = useCan();
  const [f, setF] = useState({ action: '', entityType: '', entityId: '', correlationId: '' });
  const [applied, setApplied] = useState(f);
  const [page, setPage] = useState(1);
  const q = useQuery({
    queryKey: ['audit', applied, page],
    queryFn: () => api<any>(`/audit-events${qs({ ...applied, page, pageSize: 50 })}`),
  });
  const verify = useMutation({ mutationFn: () => api<any>('/audit-events/verify') });
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <>
      <PageHeader
        title="Audit log"
        subtitle="Immutable, hash-chained record of every material action. Viewing this log is itself logged."
        actions={
          <>
            <Button variant="outline" onClick={() => verify.mutate()} disabled={verify.isPending}>
              Verify hash chain
            </Button>
            {can('auditlog.export') && (
              <Button asChild variant="outline">
                <a href={`/api/audit-events/export${qs(applied)}`}>Export CSV</a>
              </Button>
            )}
          </>
        }
      />
      {verify.data && (
        <Alert
          tone={verify.data.ok ? 'success' : 'danger'}
          className="mb-3"
          title={verify.data.ok ? 'Chain intact' : 'CHAIN BROKEN'}
        >
          {verify.data.checked} events verified
          {verify.data.ok ? '.' : ` – first problem at event ${verify.data.brokenAt ?? '?'}.`}
        </Alert>
      )}
      <form
        className="mb-3 flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setApplied(f);
          setPage(1);
        }}
      >
        <Input
          aria-label="Action"
          placeholder="Action (e.g. PLAN_APPROVED)"
          value={f.action}
          onChange={set('action')}
          className="max-w-[16rem]"
        />
        <Input
          aria-label="Entity type"
          placeholder="Entity type"
          value={f.entityType}
          onChange={set('entityType')}
          className="max-w-[10rem]"
        />
        <Input
          aria-label="Entity id"
          placeholder="Entity id"
          value={f.entityId}
          onChange={set('entityId')}
          className="max-w-xs"
        />
        <Input
          aria-label="Correlation id"
          placeholder="Correlation id"
          value={f.correlationId}
          onChange={set('correlationId')}
          className="max-w-xs"
        />
        <Button type="submit">Filter</Button>
      </form>
      <QueryState q={q}>
        <Table>
          <THead>
            <TR>
              <TH>#</TH>
              <TH>When</TH>
              <TH>Actor</TH>
              <TH>Action</TH>
              <TH>Entity</TH>
              <TH>Changed</TH>
              <TH>Reason</TH>
              <TH>
                <span className="sr-only">Detail</span>
              </TH>
            </TR>
          </THead>
          <TBody>
            {q.data?.items.map((e: any) => (
              <TR key={e.id}>
                <TD>{e.seq}</TD>
                <TD>{fmtDateTime(e.occurred_at)}</TD>
                <TD>{e.actor_name ?? 'system'}</TD>
                <TD>
                  <Badge>{e.action}</Badge>
                </TD>
                <TD className="text-xs">
                  {e.entity_type}
                  <br />
                  <code>{e.entity_id?.slice(0, 8)}</code>
                </TD>
                <TD className="text-xs">{(e.changed_fields ?? []).join(', ')}</TD>
                <TD className="max-w-xs truncate">{e.reason}</TD>
                <TD>
                  <Dialog>
                    <DialogTrigger asChild>
                      <Button size="sm" variant="ghost">
                        Details
                      </Button>
                    </DialogTrigger>
                    <DialogContent title={`Event ${e.seq}: ${e.action}`} className="max-w-3xl">
                      <pre className="max-h-96 overflow-auto rounded bg-muted p-3 text-xs">
                        {JSON.stringify(
                          {
                            before: e.before_json,
                            after: e.after_json,
                            metadata: e.metadata,
                            correlationId: e.correlation_id,
                            sourceIp: e.source_ip,
                            prevHash: e.prev_hash,
                            eventHash: e.event_hash,
                          },
                          null,
                          2,
                        )}
                      </pre>
                    </DialogContent>
                  </Dialog>
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
        <div className="mt-3 flex items-center justify-between text-sm">
          <span>{q.data?.total} events</span>
          <span className="space-x-2">
            <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>
              Newer
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={!q.data || page * 50 >= q.data.total}
              onClick={() => setPage(page + 1)}
            >
              Older
            </Button>
          </span>
        </div>
      </QueryState>
    </>
  );
}

'use client';
import {
  Alert,
  Badge,
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogTrigger,
  Empty,
  Field,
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
import { PageHeader, QueryState } from '@/components/common';
import { api, ApiError, idemKey } from '@/lib/api';
import { fmtDateTime, label } from '@/lib/format';

function Decide({ item, decision }: { item: any; decision: 'APPROVE' | 'REJECT' }) {
  const qc = useQueryClient();
  const [comment, setComment] = useState('');
  const [open, setOpen] = useState(false);
  const m = useMutation({
    mutationFn: () =>
      api(`/approvals/${item.request_id}/steps/${item.step_id}/decision`, {
        body: { decision, comment: comment || undefined, expectedSubjectVersion: item.subject_version },
        idempotencyKey: idemKey(),
      }),
    onSuccess: () => {
      setOpen(false);
      qc.invalidateQueries();
    },
  });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant={decision === 'APPROVE' ? 'default' : 'outline'} disabled={!item.canDecide}>
          {decision === 'APPROVE' ? 'Approve' : 'Reject'}
        </Button>
      </DialogTrigger>
      <DialogContent
        title={`${label(decision)}: ${item.summary}`}
        description={
          decision === 'REJECT'
            ? 'A comment is required when rejecting.'
            : 'Your decision and comment are stored in the approval trail and the audit log.'
        }
      >
        <Field label={decision === 'REJECT' ? 'Comment (required)' : 'Comment (optional)'}>
          <Textarea value={comment} onChange={(e) => setComment(e.target.value)} />
        </Field>
        {m.error && (
          <Alert tone="danger">
            {(m.error as ApiError).message}
            {(m.error as ApiError).code === 'STALE_APPROVAL'
              ? ' – the record changed after approval was requested; review the latest version.'
              : ''}
          </Alert>
        )}
        <div className="flex justify-end gap-2">
          <DialogClose asChild>
            <Button variant="outline">Cancel</Button>
          </DialogClose>
          <Button
            disabled={m.isPending || (decision === 'REJECT' && !comment.trim())}
            variant={decision === 'REJECT' ? 'destructive' : 'default'}
            onClick={() => m.mutate()}
          >
            Confirm {decision.toLowerCase()}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export default function Approvals() {
  const q = useQuery({ queryKey: ['inbox'], queryFn: () => api<any[]>('/approvals/inbox') });
  return (
    <>
      <PageHeader
        title="Approval inbox"
        subtitle="Steps waiting for a decision you are permitted to make. Segregation-of-duties conflicts are shown but cannot be decided by you."
      />
      <QueryState q={q}>
        {q.data?.length === 0 ? (
          <Empty>Nothing is waiting for your approval.</Empty>
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Type</TH>
                <TH>Request</TH>
                <TH>Requested by</TH>
                <TH>Step</TH>
                <TH>Since</TH>
                <TH>
                  <span className="sr-only">Decision</span>
                </TH>
              </TR>
            </THead>
            <TBody>
              {q.data?.map((i) => (
                <TR key={i.step_id}>
                  <TD>
                    <Badge>{label(i.subject_type)}</Badge>
                  </TD>
                  <TD>
                    <Link className="underline" href={i.link}>
                      {i.summary}
                    </Link>
                  </TD>
                  <TD>{i.requested_by_name}</TD>
                  <TD>{i.step_name}</TD>
                  <TD>{fmtDateTime(i.requested_at)}</TD>
                  <TD>
                    {i.canDecide ? (
                      <span className="flex gap-2">
                        <Decide item={i} decision="APPROVE" />
                        <Decide item={i} decision="REJECT" />
                      </span>
                    ) : (
                      <span className="text-xs text-amber-800">{i.blockedReason}</span>
                    )}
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

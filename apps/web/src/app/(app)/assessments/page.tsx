'use client';
import {
  Alert,
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogTrigger,
  Field,
  Progress,
  RatingBadge,
  Select,
  Table,
  TBody,
  TD,
  TH,
  THead,
  TR,
} from '@audit/ui';
import { useMutation, useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { PageHeader, QueryState, StatusBadge } from '@/components/common';
import { api, ApiError, qs } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { label } from '@/lib/format';

function List() {
  const sp = useSearchParams();
  const router = useRouter();
  const can = useCan();
  const [cycleId, setCycle] = useState(sp.get('cycleId') ?? '');
  const [status, setStatus] = useState('');
  const [mine, setMine] = useState(false);
  const cycles = useQuery({
    queryKey: ['cycles'],
    queryFn: () => api<any[]>('/cycles'),
    enabled: can('cycle.view'),
  });
  const q = useQuery({
    queryKey: ['assessments', cycleId, status, mine],
    queryFn: () => api<any>(`/assessments${qs({ cycleId, status, mine: mine || undefined, pageSize: 100 })}`),
  });
  const [entityId, setEntity] = useState('');
  const entities = useQuery({
    queryKey: ['entities-all'],
    queryFn: () => api<any>('/entities?pageSize=100'),
  });
  const create = useMutation({
    mutationFn: () => api<any>('/assessments', { body: { cycleId, entityId } }),
    onSuccess: (r) => router.push(`/assessments/${r.id}`),
  });
  return (
    <>
      <PageHeader
        title="Risk assessments"
        actions={
          can('assessment.create') &&
          cycleId && (
            <Dialog>
              <DialogTrigger asChild>
                <Button>New assessment</Button>
              </DialogTrigger>
              <DialogContent
                title="New risk assessment"
                description="One row is created per active risk category (14 by default)."
              >
                <Field label="Auditable entity">
                  <Select value={entityId} onChange={(e) => setEntity(e.target.value)}>
                    <option value="">Select…</option>
                    {entities.data?.items.map((e: any) => (
                      <option key={e.id} value={e.id}>
                        {e.code} – {e.name}
                      </option>
                    ))}
                  </Select>
                </Field>
                {create.error && <Alert tone="danger">{(create.error as ApiError).message}</Alert>}
                <div className="flex justify-end gap-2">
                  <DialogClose asChild>
                    <Button variant="outline">Cancel</Button>
                  </DialogClose>
                  <Button disabled={!entityId || create.isPending} onClick={() => create.mutate()}>
                    Create
                  </Button>
                </div>
              </DialogContent>
            </Dialog>
          )
        }
      />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Select
          aria-label="Cycle"
          className="max-w-xs"
          value={cycleId}
          onChange={(e) => setCycle(e.target.value)}
        >
          <option value="">All cycles</option>
          {cycles.data?.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name} (rev {c.revision})
            </option>
          ))}
        </Select>
        <Select
          aria-label="Status"
          className="max-w-[12rem]"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value="">All statuses</option>
          {[
            'DRAFT',
            'SUBMITTED',
            'IN_REVIEW',
            'RETURNED',
            'CALIBRATED',
            'PENDING_APPROVAL',
            'APPROVED',
            'LOCKED',
            'SUPERSEDED',
          ].map((s) => (
            <option key={s} value={s}>
              {label(s)}
            </option>
          ))}
        </Select>
        <label className="flex items-center gap-1 text-sm">
          <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> Assigned to me
        </label>
      </div>
      <QueryState q={q}>
        <Table>
          <THead>
            <TR>
              <TH>Entity</TH>
              <TH>Cycle</TH>
              <TH>Rev.</TH>
              <TH>Status</TH>
              <TH>Progress</TH>
              <TH>H / MH / M / L</TH>
              <TH>Calculated</TH>
              <TH>Final</TH>
              <TH>Assessor</TH>
            </TR>
          </THead>
          <TBody>
            {q.data?.items.map((a: any) => (
              <TR key={a.id}>
                <TD>
                  <Link className="underline" href={`/assessments/${a.id}`}>
                    {a.entity_name}
                  </Link>
                </TD>
                <TD>{a.cycle_year}</TD>
                <TD>{a.revision}</TD>
                <TD>
                  <StatusBadge status={a.status} />
                </TD>
                <TD>
                  <Progress value={a.completed_items} max={a.total_items} />
                </TD>
                <TD>
                  {a.count_high} / {a.count_moderate_high} / {a.count_moderate} / {a.count_low}
                </TD>
                <TD>
                  <RatingBadge
                    code={a.calculated_composite_code}
                    label={label(a.calculated_composite_code)}
                  />
                </TD>
                <TD>
                  <RatingBadge code={a.final_composite_code} label={label(a.final_composite_code)} />
                </TD>
                <TD>{a.assessor_name}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
        {q.data?.items.length === 0 && (
          <p className="p-6 text-center text-sm text-muted-foreground">No assessments match.</p>
        )}
      </QueryState>
    </>
  );
}
export default function Page() {
  return (
    <Suspense>
      <List />
    </Suspense>
  );
}

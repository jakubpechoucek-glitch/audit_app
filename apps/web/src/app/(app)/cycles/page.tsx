'use client';
import { cycleCreate } from '@audit/contracts';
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
  TR,
} from '@audit/ui';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { PageHeader, QueryState, StatusBadge } from '@/components/common';
import { api, ApiError } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDate } from '@/lib/format';

type F = z.infer<typeof cycleCreate>;

export default function Cycles() {
  const can = useCan();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['cycles'], queryFn: () => api<any[]>('/cycles') });
  const rs = useQuery({
    queryKey: ['rule-sets'],
    queryFn: () => api<any[]>('/config/rule-sets'),
    enabled: can('config.view'),
  });
  const [open, setOpen] = useState(false);
  const form = useForm<F>({
    resolver: zodResolver(cycleCreate),
    defaultValues: { year: new Date().getFullYear() + 1, name: '', isProduction: true } as any,
  });
  const create = useMutation({
    mutationFn: (b: F) => api('/cycles', { body: b }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['cycles'] });
      setOpen(false);
      form.reset();
    },
  });
  return (
    <>
      <PageHeader
        title="Audit cycles"
        actions={
          can('cycle.manage') && (
            <Dialog open={open} onOpenChange={setOpen}>
              <DialogTrigger asChild>
                <Button>New cycle</Button>
              </DialogTrigger>
              <DialogContent title="New audit cycle">
                <form className="space-y-3" onSubmit={form.handleSubmit((v) => create.mutate(v))} noValidate>
                  <Field label="Year" error={form.formState.errors.year?.message}>
                    <Input type="number" {...form.register('year', { valueAsNumber: true })} />
                  </Field>
                  <Field label="Name" error={form.formState.errors.name?.message}>
                    <Input {...form.register('name')} />
                  </Field>
                  <Field label="Scoring rule set" error={form.formState.errors.scoringRuleSetId?.message}>
                    <Select {...form.register('scoringRuleSetId')}>
                      <option value="">Select…</option>
                      {rs.data
                        ?.filter((r) => r.status === 'ACTIVE')
                        .map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.name}
                            {r.is_demo ? ' – DEMO' : ''}
                          </option>
                        ))}
                    </Select>
                  </Field>
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" {...form.register('isProduction')} /> Production cycle (blocks
                    approval while demo rules are active)
                  </label>
                  {create.error && <Alert tone="danger">{(create.error as ApiError).message}</Alert>}
                  <div className="flex justify-end gap-2">
                    <DialogClose asChild>
                      <Button type="button" variant="outline">
                        Cancel
                      </Button>
                    </DialogClose>
                    <Button type="submit" disabled={create.isPending}>
                      Create
                    </Button>
                  </div>
                </form>
              </DialogContent>
            </Dialog>
          )
        }
      />
      <QueryState q={q}>
        <Table>
          <THead>
            <TR>
              <TH>Year</TH>
              <TH>Name</TH>
              <TH>Revision</TH>
              <TH>Status</TH>
              <TH>Scoring rules</TH>
              <TH>Approved</TH>
            </TR>
          </THead>
          <TBody>
            {q.data?.map((c) => (
              <TR key={c.id}>
                <TD>{c.year}</TD>
                <TD>
                  <Link className="underline" href={`/cycles/${c.id}`}>
                    {c.name}
                  </Link>
                </TD>
                <TD>{c.revision}</TD>
                <TD>
                  <StatusBadge status={c.status} />
                </TD>
                <TD>
                  {c.rule_set_name} v{c.rule_set_version}{' '}
                  {c.rule_set_is_demo && <Badge tone="danger">DEMO</Badge>}
                </TD>
                <TD>{fmtDate(c.approved_at)}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </QueryState>
    </>
  );
}

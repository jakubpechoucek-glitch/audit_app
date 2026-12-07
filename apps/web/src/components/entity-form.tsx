'use client';
import { entityInput } from '@audit/contracts';
import { Alert, Button, Field, Input, Select, Textarea } from '@audit/ui';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { api, ApiError } from '@/lib/api';

const schema = entityInput.extend({
  keyItApplications: z.string(),
  keyProductsServices: z.string(),
  keyRegulations: z.string(),
  keyStrategiesProjects: z.string(),
  auditFrequencyMonths: z.union([z.number().int().min(1).max(120), z.nan(), z.null()]).optional(),
  reason: z.string().trim().max(1000).optional(),
}) as unknown as z.ZodType<any>;
const lines = (s: string) =>
  s
    .split('\n')
    .map((x) => x.replace(/^[-•\s]+/, '').trim())
    .filter(Boolean);

export function EntityForm({
  initial,
  onSubmit,
  mode,
}: {
  initial?: any;
  mode: 'create' | 'edit';
  onSubmit: (v: any) => Promise<unknown>;
}) {
  const depts = useQuery({ queryKey: ['departments'], queryFn: () => api<any[]>('/departments') });
  const [err, setErr] = useState<string | null>(null);
  const arr = (a?: string[]) => (a ?? []).join('\n');
  const f = useForm<any>({
    resolver: zodResolver(schema),
    defaultValues: initial
      ? {
          ...initial,
          keyItApplications: arr(initial.key_it_applications),
          keyProductsServices: arr(initial.key_products_services),
          keyRegulations: arr(initial.key_regulations),
          keyStrategiesProjects: arr(initial.key_strategies_projects),
          segmentId: initial.segment_id ?? '',
          departmentId: initial.department_id ?? '',
          ownerName: initial.owner_name ?? '',
          description: initial.description ?? '',
          previousAuditDate: initial.previous_audit_date?.slice(0, 10) ?? '',
          auditFrequencyMonths: initial.audit_frequency_months ?? null,
        }
      : {
          code: '',
          name: '',
          classification: 'INTERNAL',
          status: 'ACTIVE',
          relatedDepartmentIds: [],
          keyItApplications: '',
          keyProductsServices: '',
          keyRegulations: '',
          keyStrategiesProjects: '',
        },
  });
  const e = f.formState.errors as any;
  const submit = f.handleSubmit(async (v: any) => {
    setErr(null);
    const clean = (x: any) => (x === '' || Number.isNaN(x) ? null : x);
    const body = {
      ...v,
      keyItApplications: lines(v.keyItApplications),
      keyProductsServices: lines(v.keyProductsServices),
      keyRegulations: lines(v.keyRegulations),
      keyStrategiesProjects: lines(v.keyStrategiesProjects),
      segmentId: clean(v.segmentId),
      departmentId: clean(v.departmentId),
      previousAuditDate: clean(v.previousAuditDate),
      auditFrequencyMonths: clean(v.auditFrequencyMonths),
      ownerName: clean(v.ownerName),
      description: clean(v.description),
    };
    try {
      await onSubmit(body);
    } catch (x) {
      setErr(
        (x as ApiError).message +
          ((x as ApiError).code === 'DUPLICATE_ENTITY'
            ? ' – change the name/code or confirm it is not a duplicate.'
            : ''),
      );
    }
  });
  return (
    <form onSubmit={submit} noValidate className="max-w-3xl space-y-3">
      {err && <Alert tone="danger">{err}</Alert>}
      <div className="grid gap-3 md:grid-cols-2">
        <Field label="Code" error={e.code?.message}>
          <Input {...f.register('code')} disabled={mode === 'edit'} placeholder="E.g. DEMO-E-010" />
        </Field>
        <Field label="Auditable entity name" error={e.name?.message}>
          <Input {...f.register('name')} />
        </Field>
        <Field label="Segment / business unit">
          <Select {...f.register('segmentId')}>
            <option value="">—</option>
            {depts.data?.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Division / department">
          <Select {...f.register('departmentId')}>
            <option value="">—</option>
            {depts.data?.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Owner">
          <Input {...f.register('ownerName')} />
        </Field>
        <Field label="Classification">
          <Select {...f.register('classification')}>
            <option>INTERNAL</option>
            <option>CONFIDENTIAL</option>
            <option>RESTRICTED</option>
          </Select>
        </Field>
        <Field label="Previous audit date" error={e.previousAuditDate?.message}>
          <Input type="date" {...f.register('previousAuditDate')} />
        </Field>
        <Field label="Audit frequency (months)">
          <Input
            type="number"
            {...f.register('auditFrequencyMonths', {
              setValueAs: (v) => (v === '' || v == null ? null : Number(v)),
            })}
          />
        </Field>
      </div>
      <Field label="Description / background">
        <Textarea {...f.register('description')} />
      </Field>
      <div className="grid gap-3 md:grid-cols-2">
        <Field label="Key IT applications" hint="One per line">
          <Textarea {...f.register('keyItApplications')} />
        </Field>
        <Field label="Key products & services" hint="One per line">
          <Textarea {...f.register('keyProductsServices')} />
        </Field>
        <Field label="Key regulations" hint="One per line">
          <Textarea {...f.register('keyRegulations')} />
        </Field>
        <Field label="Key strategies / projects / initiatives" hint="One per line">
          <Textarea {...f.register('keyStrategiesProjects')} />
        </Field>
      </div>
      {mode === 'edit' && (
        <Field label="Reason for change (mandatory – creates a new version)" error={e.reason?.message}>
          <Input {...f.register('reason')} />
        </Field>
      )}
      <Button type="submit" disabled={f.formState.isSubmitting}>
        {mode === 'create' ? 'Create entity' : 'Save new version'}
      </Button>
    </form>
  );
}

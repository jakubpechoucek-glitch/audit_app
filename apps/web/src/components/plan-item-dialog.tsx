'use client';
import { Alert, Button, Dialog, DialogClose, DialogContent, Field, Input, Select, Textarea } from '@audit/ui';
import { useState } from 'react';
import { ApiError } from '@/lib/api';

const AUDIT_TYPES = ['FULL_SCOPE', 'THEMATIC', 'FOLLOW_UP', 'ADVISORY', 'CONTINUOUS_MONITORING'];
const CLASSES = ['MANDATORY', 'RISK_DRIVEN', 'CYCLICAL', 'TARGETED', 'PROJECT', 'ONGOING_MONITORING'];

/** Edits one plan candidate. Excluding requires a justification (also enforced by the API and the database). */
export function PlanItemDialog({
  item,
  open,
  onOpenChange,
  onSave,
}: {
  item: any;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onSave: (patch: Record<string, unknown>) => Promise<void>;
}) {
  const [f, setF] = useState<any>({
    decision: item.decision,
    exclusionJustification: item.exclusion_justification ?? '',
    plannedQuarter: item.planned_quarter ?? '',
    priority: item.priority ?? '',
    estEffortDays: item.est_effort_days ?? '',
    auditType: item.audit_type ?? '',
    classification: item.classification ?? '',
    requiredSkills: (item.required_skills ?? []).join(', '),
    assignedTeam: item.assigned_team ?? '',
    rationale: item.rationale ?? '',
    estStart: item.est_start?.slice(0, 10) ?? '',
    estEnd: item.est_end?.slice(0, 10) ?? '',
  });
  const [err, setErr] = useState('');
  const set = (k: string) => (e: React.ChangeEvent<any>) => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    setErr('');
    const nul = (v: any) => (v === '' ? null : v);
    try {
      await onSave({
        decision: f.decision,
        exclusionJustification: f.decision === 'EXCLUDED' ? f.exclusionJustification : null,
        plannedQuarter: nul(f.plannedQuarter),
        priority: f.priority === '' ? null : Number(f.priority),
        estEffortDays: f.estEffortDays === '' ? null : Number(f.estEffortDays),
        auditType: nul(f.auditType),
        classification: nul(f.classification),
        requiredSkills: f.requiredSkills
          .split(',')
          .map((s: string) => s.trim())
          .filter(Boolean),
        assignedTeam: nul(f.assignedTeam),
        rationale: nul(f.rationale),
        estStart: nul(f.estStart),
        estEnd: nul(f.estEnd),
        expectedVersion: item.version,
      });
      onOpenChange(false);
    } catch (e) {
      setErr((e as ApiError).message);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={`${item.entity_code} – ${item.entity_name}`}
        description={`Final rating ${item.final_composite_code ?? '—'}${item.recommended ? ` · Recommended: ${item.recommendation_reason}` : ''}`}
        className="max-h-[90vh] max-w-2xl overflow-auto"
      >
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="Decision">
            <Select value={f.decision} onChange={set('decision')}>
              <option value="PENDING">Pending</option>
              <option value="INCLUDED">Include in plan</option>
              <option value="EXCLUDED">Exclude</option>
            </Select>
          </Field>
          <Field label="Planned quarter">
            <Select value={f.plannedQuarter} onChange={set('plannedQuarter')}>
              <option value="">—</option>
              {['Q1', 'Q2', 'Q3', 'Q4'].map((q) => (
                <option key={q}>{q}</option>
              ))}
            </Select>
          </Field>
          {f.decision === 'EXCLUDED' && (
            <div className="md:col-span-2">
              <Field label="Exclusion justification (required)">
                <Textarea value={f.exclusionJustification} onChange={set('exclusionJustification')} />
              </Field>
            </div>
          )}
          <Field label="Audit type">
            <Select value={f.auditType} onChange={set('auditType')}>
              <option value="">—</option>
              {AUDIT_TYPES.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </Select>
          </Field>
          <Field label="Classification">
            <Select value={f.classification} onChange={set('classification')}>
              <option value="">—</option>
              {CLASSES.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </Select>
          </Field>
          <Field label="Priority (1 = highest)">
            <Select value={f.priority} onChange={set('priority')}>
              <option value="">—</option>
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n}>{n}</option>
              ))}
            </Select>
          </Field>
          <Field label="Estimated effort (days)">
            <Input type="number" min={0} value={f.estEffortDays} onChange={set('estEffortDays')} />
          </Field>
          <Field label="Start">
            <Input type="date" value={f.estStart} onChange={set('estStart')} />
          </Field>
          <Field label="End">
            <Input type="date" value={f.estEnd} onChange={set('estEnd')} />
          </Field>
          <Field label="Required skills" hint="Comma separated">
            <Input value={f.requiredSkills} onChange={set('requiredSkills')} />
          </Field>
          <Field label="Assigned team">
            <Input value={f.assignedTeam} onChange={set('assignedTeam')} />
          </Field>
          <div className="md:col-span-2">
            <Field label="Rationale">
              <Textarea value={f.rationale} onChange={set('rationale')} />
            </Field>
          </div>
        </div>
        {err && <Alert tone="danger">{err}</Alert>}
        <div className="flex justify-end gap-2">
          <DialogClose asChild>
            <Button variant="outline">Cancel</Button>
          </DialogClose>
          <Button onClick={save}>Save</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

'use client';
import { Alert, Button, Field, Input, RatingBadge, Select, Textarea } from '@audit/ui';
import { useState } from 'react';
import { label } from '@/lib/format';

export type SaveState = 'saved' | 'dirty' | 'saving' | 'error' | 'conflict';

export function SaveIndicator({ state }: { state?: SaveState }) {
  const t = {
    saved: 'All changes saved',
    dirty: 'Unsaved changes…',
    saving: 'Saving…',
    error: 'Save failed – retry',
    conflict: 'Conflict – reload',
  }[state ?? 'saved'];
  return (
    <span
      aria-live="polite"
      className={
        state === 'error' || state === 'conflict'
          ? 'text-xs font-semibold text-destructive'
          : 'text-xs text-muted-foreground'
      }
    >
      {t}
    </span>
  );
}

/** Editor for one risk category. Values shown are draft overrides on top of the persisted item; every change is autosaved by the parent. */
export function CategoryEditor({
  item,
  draft,
  scales,
  readOnly,
  state,
  issues,
  onChange,
  onSaveControls,
  comments,
  onComment,
  onRetry,
}: {
  item: any;
  draft: Record<string, any>;
  scales: any;
  readOnly: boolean;
  state?: SaveState;
  issues: Array<{ field: string; message: string }>;
  onChange: (patch: Record<string, unknown>) => void;
  onSaveControls: (c: any[]) => Promise<void>;
  comments: any[];
  onComment: (body: string) => Promise<void>;
  onRetry: () => void;
}) {
  const v = (k: string, col: string) => (k in draft ? draft[k] : item[col]);
  const applicable: boolean = 'applicable' in draft ? draft.applicable : item.applicable;
  const inherent = v('inherentCode', 'inherent_code') ?? '';
  const control = v('controlCode', 'control_code') ?? '';
  const err = (f: string) => issues.find((i) => i.field === f)?.message;
  const [controls, setControls] = useState<any[]>(item.controls ?? []);
  const [ctlMsg, setCtlMsg] = useState('');
  const [note, setNote] = useState('');
  const residual = scales.RESIDUAL.find((r: any) => r.code === item.calculated_residual_code);
  const na = (x: any) => x.isNotApplicable;
  return (
    <div className="space-y-4" aria-label={`Category editor: ${item.category_name}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">{item.category_name}</h2>
        <span className="flex items-center gap-2">
          <SaveIndicator state={state} />
          {state === 'error' && (
            <Button size="sm" variant="outline" onClick={onRetry}>
              Retry
            </Button>
          )}
        </span>
      </div>
      {readOnly && <Alert tone="info">This assessment is read only in its current status.</Alert>}
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          disabled={readOnly}
          checked={applicable}
          onChange={(e) => onChange({ applicable: e.target.checked })}
        />{' '}
        This category applies to the entity
      </label>
      <div className="grid gap-3 md:grid-cols-2">
        {applicable && (
          <>
            <Field label="Inherent risk rating" error={err('inherentCode')}>
              <Select
                disabled={readOnly}
                value={inherent}
                aria-invalid={!!err('inherentCode')}
                onChange={(e) => onChange({ inherentCode: e.target.value || null })}
              >
                <option value="">Select…</option>
                {scales.INHERENT.filter((s: any) => !na(s)).map((s: any) => (
                  <option key={s.code} value={s.code}>
                    {s.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Control effectiveness" error={err('controlCode')}>
              <Select
                disabled={readOnly}
                value={control}
                aria-invalid={!!err('controlCode')}
                onChange={(e) => onChange({ controlCode: e.target.value || null })}
              >
                <option value="">Select…</option>
                {scales.CONTROL.filter((s: any) => !na(s)).map((s: any) => (
                  <option key={s.code} value={s.code}>
                    {s.label}
                  </option>
                ))}
              </Select>
            </Field>
          </>
        )}
      </div>
      <Field
        label={applicable ? 'Inherent risk rationale' : 'Why is this category not applicable?'}
        error={err('inherentRationale')}
      >
        <Textarea
          disabled={readOnly}
          value={v('inherentRationale', 'inherent_rationale') ?? ''}
          aria-invalid={!!err('inherentRationale')}
          onChange={(e) => onChange({ inherentRationale: e.target.value })}
        />
      </Field>
      {applicable && (
        <>
          <Field label="Control rationale" error={err('controlRationale')}>
            <Textarea
              disabled={readOnly}
              value={v('controlRationale', 'control_rationale') ?? ''}
              aria-invalid={!!err('controlRationale')}
              onChange={(e) => onChange({ controlRationale: e.target.value })}
            />
          </Field>
          <div className="flex items-center gap-2 rounded border bg-muted/40 p-3 text-sm">
            <b>Calculated residual risk:</b>{' '}
            {residual ? (
              <RatingBadge code={residual.code} label={residual.label} />
            ) : (
              <span className="text-muted-foreground">Complete both ratings to calculate</span>
            )}
            <span className="text-xs text-muted-foreground">
              (read only – derived from the scoring matrix)
            </span>
          </div>
          <Field label="Residual risk comment (optional)">
            <Textarea
              disabled={readOnly}
              value={v('residualRationale', 'residual_rationale') ?? ''}
              onChange={(e) => onChange({ residualRationale: e.target.value })}
            />
          </Field>
          <fieldset className="space-y-2 rounded border p-3">
            <legend className="px-1 text-sm font-medium">Identified controls</legend>
            {controls.map((c, i) => (
              <div key={i} className="grid gap-2 md:grid-cols-[8rem_1fr_10rem_auto]">
                <Input
                  disabled={readOnly}
                  aria-label="Control reference"
                  placeholder="Ref."
                  value={c.reference ?? ''}
                  onChange={(e) =>
                    setControls(controls.map((x, j) => (j === i ? { ...x, reference: e.target.value } : x)))
                  }
                />
                <Input
                  disabled={readOnly}
                  aria-label="Control description"
                  placeholder="Description"
                  value={c.description ?? ''}
                  onChange={(e) =>
                    setControls(controls.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)))
                  }
                />
                <Input
                  disabled={readOnly}
                  aria-label="Control owner"
                  placeholder="Owner"
                  value={c.owner ?? ''}
                  onChange={(e) =>
                    setControls(controls.map((x, j) => (j === i ? { ...x, owner: e.target.value } : x)))
                  }
                />
                {!readOnly && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setControls(controls.filter((_, j) => j !== i))}
                  >
                    Remove
                  </Button>
                )}
              </div>
            ))}
            {!readOnly && (
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setControls([...controls, { reference: '', description: '', owner: '' }])}
                >
                  Add control
                </Button>
                <Button
                  size="sm"
                  onClick={async () => {
                    try {
                      await onSaveControls(controls.filter((c) => c.description?.trim()));
                      setCtlMsg('Controls saved');
                    } catch (e: any) {
                      setCtlMsg(e.message);
                    }
                  }}
                >
                  Save controls
                </Button>
                <span className="text-xs text-muted-foreground" aria-live="polite">
                  {ctlMsg}
                </span>
              </div>
            )}
          </fieldset>
        </>
      )}
      <section aria-label="Comments" className="space-y-2">
        <h3 className="text-sm font-semibold">Review comments</h3>
        {comments.length === 0 && (
          <p className="text-sm text-muted-foreground">No comments on this category.</p>
        )}
        <ul className="space-y-1 text-sm">
          {comments.map((c) => (
            <li key={c.id} className="rounded border p-2">
              <b>{c.author_name}</b>{' '}
              <span className="text-xs text-muted-foreground">
                {label(c.kind)} · {new Date(c.created_at).toLocaleString('en-GB')}
              </span>
              <p>{c.body}</p>
            </li>
          ))}
        </ul>
        <div className="flex gap-2">
          <Input
            aria-label="New comment"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Add a comment…"
          />
          <Button
            size="sm"
            disabled={!note.trim()}
            onClick={async () => {
              await onComment(note);
              setNote('');
            }}
          >
            Comment
          </Button>
        </div>
      </section>
    </div>
  );
}

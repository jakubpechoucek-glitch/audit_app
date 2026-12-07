'use client';
import { Alert, Button, Dialog, DialogClose, DialogContent, Field, Textarea } from '@audit/ui';
import { useState } from 'react';
import { ApiError } from '@/lib/api';
import { label } from '@/lib/format';

export interface WorkflowAction {
  action: string;
  to: string;
  requiresComment: boolean;
  allowed: boolean;
}

/** Renders the transitions the API says are available; disallowed ones are shown disabled with the reason being server-side enforcement. */
export function WorkflowActions({
  actions,
  run,
  busy,
}: {
  actions: WorkflowAction[];
  run: (action: string, comment?: string) => Promise<unknown>;
  busy?: boolean;
}) {
  const [pending, setPending] = useState<WorkflowAction | null>(null);
  const [comment, setComment] = useState('');
  const [err, setErr] = useState('');
  const go = async (a: WorkflowAction, c?: string) => {
    setErr('');
    try {
      await run(a.action, c);
      setPending(null);
      setComment('');
    } catch (e) {
      setErr((e as ApiError).message);
    }
  };
  const visible = actions.filter((a) => a.allowed);
  if (!visible.length && !err) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {visible.map((a) => (
        <Button
          key={a.action}
          size="sm"
          disabled={busy}
          variant={['return', 'return_to_draft'].includes(a.action) ? 'outline' : 'default'}
          onClick={() => (a.requiresComment ? (setErr(''), setPending(a)) : go(a))}
        >
          {label(a.action)}
        </Button>
      ))}
      {err && !pending && (
        <Alert tone="danger" className="w-full">
          {err}
        </Alert>
      )}
      <Dialog open={!!pending} onOpenChange={(o) => !o && setPending(null)}>
        {pending && (
          <DialogContent
            title={label(pending.action)}
            description="A comment is required and is stored in the workflow history and audit log."
          >
            <Field label="Comment">
              <Textarea
                autoFocus
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                aria-label="Comment"
              />
            </Field>
            {err && <Alert tone="danger">{err}</Alert>}
            <div className="flex justify-end gap-2">
              <DialogClose asChild>
                <Button variant="outline">Cancel</Button>
              </DialogClose>
              <Button disabled={!comment.trim() || busy} onClick={() => go(pending, comment)}>
                Confirm
              </Button>
            </div>
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
}

export function History({ rows }: { rows: any[] }) {
  if (!rows?.length) return <p className="text-sm text-muted-foreground">No history yet.</p>;
  return (
    <ol className="space-y-1 text-sm">
      {rows.map((h) => (
        <li key={h.id} className="rounded border p-2">
          <b>{label(h.action)}</b>: {h.from_status ? `${label(h.from_status)} → ` : ''}
          {label(h.to_status)}{' '}
          <span className="text-muted-foreground">
            · {h.actor_name ?? 'system'} · {new Date(h.occurred_at).toLocaleString('en-GB')}
          </span>
          {h.comment && <p className="text-muted-foreground">“{h.comment}”</p>}
        </li>
      ))}
    </ol>
  );
}

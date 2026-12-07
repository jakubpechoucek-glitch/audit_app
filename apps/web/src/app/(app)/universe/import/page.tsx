'use client';
import { Alert, Badge, Button, Input, Table, TBody, TD, TH, THead, TR } from '@audit/ui';
import { useMutation } from '@tanstack/react-query';
import Link from 'next/link';
import { useRef, useState } from 'react';
import { PageHeader } from '@/components/common';
import { api, ApiError } from '@/lib/api';

const tone = (s: string) =>
  (({ VALID: 'success', WARNING: 'warning', REJECTED: 'danger', DUPLICATE: 'orange' }) as const)[
    s as 'VALID'
  ] ?? 'neutral';

export default function ImportPage() {
  const file = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<any>(null);
  const [done, setDone] = useState<any>(null);
  const pv = useMutation({
    mutationFn: () => {
      const f = file.current?.files?.[0];
      if (!f) throw new Error('Choose a .xlsx or .csv file');
      const form = new FormData();
      form.set('file', f);
      return api<any>('/entities/import/preview', { form });
    },
    onSuccess: (r) => {
      setPreview(r);
      setDone(null);
    },
  });
  const commit = useMutation({
    mutationFn: () => api<any>(`/entities/import/${preview.jobId}/commit`, { body: {} }),
    onSuccess: setDone,
  });
  return (
    <>
      <PageHeader
        title="Import auditable entities"
        subtitle="Preview first: nothing is saved until you confirm. Rejected rows are reported and skipped."
      />
      <div className="mb-4 flex items-end gap-2">
        <Input ref={file} type="file" accept=".xlsx,.csv" aria-label="Import file" className="max-w-sm" />
        <Button onClick={() => pv.mutate()} disabled={pv.isPending}>
          Preview
        </Button>
      </div>
      {pv.error && <Alert tone="danger">{(pv.error as ApiError).message}</Alert>}
      {done && (
        <Alert tone="success" title="Import committed">
          {done.created} created, {done.skipped} skipped.{' '}
          <Link className="underline" href="/universe">
            Open the audit universe
          </Link>
        </Alert>
      )}
      {preview && !done && (
        <>
          <p className="mb-2 flex flex-wrap gap-2 text-sm">
            {Object.entries(preview.summary).map(([k, v]) => (
              <Badge key={k}>
                {k}: {v as number}
              </Badge>
            ))}
          </p>
          <Table>
            <THead>
              <TR>
                <TH>Row</TH>
                <TH>Status</TH>
                <TH>Name</TH>
                <TH>Issues</TH>
              </TR>
            </THead>
            <TBody>
              {preview.rows.map((r: any) => (
                <TR key={r.rowNumber}>
                  <TD>{r.rowNumber}</TD>
                  <TD>
                    <Badge tone={tone(r.status)}>{r.status}</Badge>
                  </TD>
                  <TD>{r.data?.name ?? '—'}</TD>
                  <TD>{[...(r.errors ?? []), ...(r.warnings ?? [])].join('; ')}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
          <div className="mt-3 flex gap-2">
            <Button
              disabled={commit.isPending || preview.summary.valid + preview.summary.warning === 0}
              onClick={() => commit.mutate()}
            >
              Commit valid rows
            </Button>
            {preview.summary.rejected + preview.summary.duplicate > 0 && (
              <Button asChild variant="outline">
                <a href={`/api/entities/import/${preview.jobId}/errors.csv`}>Download rejected-row report</a>
              </Button>
            )}
          </div>
          {commit.error && (
            <Alert tone="danger" className="mt-2">
              {(commit.error as ApiError).message}
            </Alert>
          )}
        </>
      )}
    </>
  );
}

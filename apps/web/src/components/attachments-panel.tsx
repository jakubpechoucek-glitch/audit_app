'use client';
import { Alert, Badge, Button, Field, Input, Select, Table, TBody, TD, TH, THead, TR } from '@audit/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { StatusBadge } from '@/components/common';
import { api, ApiError } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDateTime } from '@/lib/format';

/** Evidence panel: uploads are scanned server-side; downloads use short-lived signed URLs and are logged. */
export function AttachmentsPanel({
  linkedType,
  linkedId,
  canUpload = true,
}: {
  linkedType: 'ENTITY' | 'ASSESSMENT' | 'ASSESSMENT_ITEM';
  linkedId: string;
  canUpload?: boolean;
}) {
  const can = useCan();
  const qc = useQueryClient();
  const key = ['attachments', linkedType, linkedId];
  const q = useQuery({
    queryKey: key,
    queryFn: () => api<any[]>(`/attachments?linkedType=${linkedType}&linkedId=${linkedId}`),
    enabled: can('attachment.view'),
  });
  const file = useRef<HTMLInputElement>(null);
  const [classification, setClassification] = useState('INTERNAL');
  const [msg, setMsg] = useState<{ tone: 'success' | 'danger' | 'warning'; text: string } | null>(null);
  const upload = useMutation({
    mutationFn: async () => {
      const f = file.current?.files?.[0];
      if (!f) throw new Error('Choose a file first');
      const form = new FormData();
      form.set('file', f);
      form.set('linkedType', linkedType);
      form.set('linkedId', linkedId);
      form.set('classification', classification);
      return api<any>('/attachments', { form });
    },
    onSuccess: (r) => {
      setMsg(
        r.quarantined
          ? { tone: 'warning', text: `File was quarantined (${r.scanStatus}) and cannot be downloaded.` }
          : { tone: 'success', text: `Uploaded. SHA-256 ${r.sha256.slice(0, 16)}…` },
      );
      if (file.current) file.current.value = '';
      qc.invalidateQueries({ queryKey: key });
    },
    onError: (e) => setMsg({ tone: 'danger', text: (e as ApiError).message }),
  });
  const download = async (id: string) => {
    const r = await api<{ url: string }>(`/attachments/${id}/download-url`, { method: 'POST', body: {} });
    window.location.assign(r.url);
  };
  if (!can('attachment.view')) return null;
  return (
    <section aria-label="Attachments" className="space-y-3">
      {canUpload && can('attachment.upload') && (
        <div className="flex flex-wrap items-end gap-2 rounded border p-3">
          <Field label="File (PDF, image, Office, text – max 25 MB)">
            <Input ref={file} type="file" aria-label="File" />
          </Field>
          <Field label="Classification">
            <Select value={classification} onChange={(e) => setClassification(e.target.value)}>
              <option>INTERNAL</option>
              <option>CONFIDENTIAL</option>
              <option>RESTRICTED</option>
            </Select>
          </Field>
          <Button onClick={() => upload.mutate()} disabled={upload.isPending}>
            Upload
          </Button>
        </div>
      )}
      {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
      {q.data?.length === 0 ? (
        <p className="text-sm text-muted-foreground">No attachments.</p>
      ) : (
        <Table>
          <THead>
            <TR>
              <TH>File</TH>
              <TH>Size</TH>
              <TH>Scan</TH>
              <TH>Class.</TH>
              <TH>Uploaded</TH>
              <TH>SHA-256</TH>
              <TH>
                <span className="sr-only">Actions</span>
              </TH>
            </TR>
          </THead>
          <TBody>
            {q.data?.map((a) => (
              <TR key={a.id}>
                <TD>{a.original_filename}</TD>
                <TD>{Math.ceil(a.size_bytes / 1024)} KB</TD>
                <TD>
                  <StatusBadge status={a.scan_status} />
                </TD>
                <TD>
                  <Badge>{a.classification}</Badge>
                </TD>
                <TD>
                  {a.uploaded_by_name}
                  <br />
                  <span className="text-xs text-muted-foreground">{fmtDateTime(a.uploaded_at)}</span>
                </TD>
                <TD>
                  <code className="text-xs">{a.sha256.slice(0, 12)}…</code>
                </TD>
                <TD>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={a.scan_status !== 'CLEAN'}
                    onClick={() => download(a.id)}
                  >
                    Download
                  </Button>
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
    </section>
  );
}

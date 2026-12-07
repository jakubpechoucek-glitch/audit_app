'use client';
import { Badge, Button, Input, Select, Table, TBody, TD, TH, THead, TR } from '@audit/ui';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { PageHeader, QueryState } from '@/components/common';
import { api, qs } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDate, label } from '@/lib/format';

export default function Universe() {
  const can = useCan();
  const [q, setQ] = useState('');
  const [classification, setC] = useState('');
  const [page, setPage] = useState(1);
  const query = useQuery({
    queryKey: ['entities', q, classification, page],
    queryFn: () => api<any>(`/entities${qs({ q, classification, page, pageSize: 25 })}`),
  });
  return (
    <>
      <PageHeader
        title="Audit universe"
        subtitle="Auditable entities you are authorised to see"
        actions={
          <>
            {can('universe.export') && (
              <Button asChild variant="outline">
                <a href="/api/entities/export?format=xlsx">Export XLSX</a>
              </Button>
            )}
            {can('universe.import') && (
              <Button asChild variant="outline">
                <Link href="/universe/import">Import</Link>
              </Button>
            )}
            {can('universe.manage') && (
              <Button asChild>
                <Link href="/universe/new">New entity</Link>
              </Button>
            )}
          </>
        }
      />
      <div className="mb-3 flex gap-2">
        <Input
          placeholder="Search name or code…"
          aria-label="Search"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setPage(1);
          }}
          className="max-w-xs"
        />
        <Select
          aria-label="Classification"
          value={classification}
          onChange={(e) => {
            setC(e.target.value);
            setPage(1);
          }}
          className="max-w-[12rem]"
        >
          <option value="">All classifications</option>
          <option>INTERNAL</option>
          <option>CONFIDENTIAL</option>
          <option>RESTRICTED</option>
        </Select>
      </div>
      <QueryState q={query}>
        <Table>
          <THead>
            <TR>
              <TH>Code</TH>
              <TH>Auditable entity</TH>
              <TH>Segment</TH>
              <TH>Department</TH>
              <TH>Class.</TH>
              <TH>Last audit</TH>
              <TH>Ver.</TH>
            </TR>
          </THead>
          <TBody>
            {query.data?.items.map((e: any) => (
              <TR key={e.id}>
                <TD>{e.code}</TD>
                <TD>
                  <Link className="underline" href={`/universe/${e.id}`}>
                    {e.name}
                  </Link>
                  {e.is_archived && <Badge className="ml-2">Archived</Badge>}
                </TD>
                <TD>{e.segment_name ?? '—'}</TD>
                <TD>{e.department_name ?? '—'}</TD>
                <TD>
                  <Badge tone={e.classification === 'INTERNAL' ? 'neutral' : 'warning'}>
                    {label(e.classification)}
                  </Badge>
                </TD>
                <TD>{fmtDate(e.previous_audit_date)}</TD>
                <TD>{e.version}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
        <div className="mt-3 flex items-center justify-between text-sm">
          <span>{query.data?.total} entities</span>
          <span className="space-x-2">
            <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>
              Previous
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={!query.data || page * 25 >= query.data.total}
              onClick={() => setPage(page + 1)}
            >
              Next
            </Button>
          </span>
        </div>
      </QueryState>
    </>
  );
}

'use client';
import { Badge, Table, TBody, TD, TH, THead, TR } from '@audit/ui';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { PageHeader, QueryState, StatusBadge } from '@/components/common';
import { api } from '@/lib/api';

export default function PlansIndex() {
  const q = useQuery({ queryKey: ['cycles'], queryFn: () => api<any[]>('/cycles') });
  return (
    <>
      <PageHeader
        title="Annual audit plans"
        subtitle="One plan per audit cycle. Open a cycle to generate or review its plan."
      />
      <QueryState q={q}>
        <Table>
          <THead>
            <TR>
              <TH>Cycle</TH>
              <TH>Status</TH>
              <TH>Scoring rules</TH>
            </TR>
          </THead>
          <TBody>
            {q.data?.map((c) => (
              <TR key={c.id}>
                <TD>
                  <Link className="underline" href={`/plans/${c.id}`}>
                    {c.name} (rev {c.revision})
                  </Link>
                </TD>
                <TD>
                  <StatusBadge status={c.status} />
                </TD>
                <TD>{c.rule_set_is_demo ? <Badge tone="danger">DEMO</Badge> : 'Approved rules'}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </QueryState>
    </>
  );
}

'use client';
import { Badge, RatingBadge, Table, TBody, TD, TH, THead, TR } from '@audit/ui';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { PageHeader, QueryState } from '@/components/common';
import { api } from '@/lib/api';
import { label } from '@/lib/format';

const Cell = ({ v }: { v: any }) =>
  v ? (
    <span>
      {v.applicable ? (
        <>
          {label(v.inherent)} / {label(v.control)} /{' '}
          <RatingBadge code={v.residual} label={label(v.residual)} />
        </>
      ) : (
        'Not applicable'
      )}
    </span>
  ) : (
    <span className="text-muted-foreground">—</span>
  );

function Compare() {
  const { id } = useParams<{ id: string }>();
  const other = useSearchParams().get('with');
  const q = useQuery({
    queryKey: ['compare', id, other],
    queryFn: () => api<any>(`/assessments/${id}/compare?with=${other}`),
    enabled: !!other,
  });
  const d = q.data;
  return (
    <>
      <PageHeader
        title="Compare assessment revisions"
        subtitle="Changed rows are highlighted; unchanged rows are muted."
        actions={
          <Link className="text-sm underline" href={`/assessments/${id}`}>
            Back to assessment
          </Link>
        }
      />
      <QueryState q={q}>
        {d && (
          <>
            <p className="mb-2 flex gap-4 text-sm">
              <span>
                Left: revision {d.left.revision} <Badge>{label(d.left.status)}</Badge> final{' '}
                {label(d.left.finalComposite)} (score {d.left.score ?? '—'})
              </span>
              <span>
                Right: revision {d.right.revision} <Badge>{label(d.right.status)}</Badge> final{' '}
                {label(d.right.finalComposite)} (score {d.right.score ?? '—'})
              </span>
            </p>
            <Table>
              <THead>
                <TR>
                  <TH>Category</TH>
                  <TH>Revision {d.left.revision} (inherent / control / residual)</TH>
                  <TH>Revision {d.right.revision}</TH>
                  <TH>Changed</TH>
                </TR>
              </THead>
              <TBody>
                {d.rows.map((r: any) => (
                  <TR key={r.category} className={r.changed ? 'bg-amber-50' : 'text-muted-foreground'}>
                    <TD>{r.category}</TD>
                    <TD>
                      <Cell v={r.left} />
                    </TD>
                    <TD>
                      <Cell v={r.right} />
                    </TD>
                    <TD>{r.changed ? <b>Yes</b> : 'No'}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </>
        )}
      </QueryState>
    </>
  );
}
export default function Page() {
  return (
    <Suspense>
      <Compare />
    </Suspense>
  );
}

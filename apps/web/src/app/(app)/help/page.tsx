'use client';
import { Alert, Card, Spinner } from '@audit/ui';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { PageHeader } from '@/components/common';
import { useMe } from '@/lib/auth';

const GUIDES: Array<{ file: string; title: string; roles: string[] }> = [
  { file: 'process-overview', title: 'Process overview', roles: [] },
  { file: 'head-of-internal-audit', title: 'Head of Internal Audit', roles: ['HEAD_OF_IA'] },
  { file: 'audit-manager', title: 'Audit Manager', roles: ['AUDIT_MANAGER'] },
  { file: 'audit-team-lead', title: 'Audit Team Lead', roles: ['AUDIT_TEAM_LEAD'] },
  { file: 'auditor', title: 'Auditor', roles: ['AUDITOR'] },
  { file: 'read-only-reviewer', title: 'Read-only Reviewer', roles: ['READ_ONLY_REVIEWER'] },
  { file: 'audit-committee-viewer', title: 'Audit Committee Viewer', roles: ['AUDIT_COMMITTEE_VIEWER'] },
  { file: 'system-administrator', title: 'System Administrator', roles: ['SYSTEM_ADMIN'] },
  { file: 'audit-client', title: 'Audit Client / Business Owner', roles: ['AUDIT_CLIENT'] },
  { file: 'issue-owner', title: 'Issue Owner', roles: ['ISSUE_OWNER'] },
  { file: 'action-owner', title: 'Action Owner', roles: ['ACTION_OWNER'] },
];

function Guide({ file }: { file: string }) {
  const q = useQuery({
    queryKey: ['guide', file],
    queryFn: async () => {
      const r = await fetch(`/guides/${file}.md`);
      if (!r.ok) throw new Error('not found');
      return r.text();
    },
  });
  if (q.isLoading) return <Spinner />;
  if (q.error || !q.data)
    return (
      <Alert tone="warning" title="Guide not found">
        This guide is not available.
      </Alert>
    );
  return (
    <article className="max-w-3xl space-y-3 text-sm leading-relaxed">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          table: (p) => (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs" {...p} />
            </div>
          ),
          th: (p) => <th className="border border-border bg-muted px-2 py-1.5 font-semibold" {...p} />,
          td: (p) => <td className="border border-border px-2 py-1.5 align-top" {...p} />,
          h1: (p) => <h2 className="text-xl font-semibold" {...p} />,
          h2: (p) => <h3 className="mt-6 text-lg font-semibold" {...p} />,
          h3: (p) => <h4 className="mt-4 font-semibold" {...p} />,
          ul: (p) => <ul className="list-disc space-y-1 pl-5" {...p} />,
          ol: (p) => <ol className="list-decimal space-y-1 pl-5" {...p} />,
          img: ({ src, alt }) => (
            <img
              src={typeof src === 'string' && src.startsWith('img/') ? `/guides/${src}` : src}
              alt={alt ?? ''}
              loading="lazy"
              className="my-2 max-w-full rounded-xl border border-border shadow-sm"
            />
          ),
          a: ({ href, children }) => {
            const m = href?.match(/^([a-z-]+)\.md$/);
            if (href?.startsWith('../')) return <>{children}</>;
            if (m)
              return (
                <Link className="underline" href={`/help?guide=${m[1]}`}>
                  {children}
                </Link>
              );
            if (href === 'README.md')
              return (
                <Link className="underline" href="/help">
                  {children}
                </Link>
              );
            if (href?.startsWith('..')) return <>{children}</>;
            return (
              <a className="underline" href={href}>
                {children}
              </a>
            );
          },
        }}
      >
        {q.data}
      </ReactMarkdown>
    </article>
  );
}

function HelpInner() {
  const me = useMe();
  const sp = useSearchParams();
  const mine = GUIDES.filter((g) => g.roles.some((r) => me.roles.includes(r)));
  const wanted = sp.get('guide');
  const current = GUIDES.find((g) => g.file === wanted) ?? GUIDES[0];
  return (
    <>
      <PageHeader title="Help" subtitle="What the application offers from the point of view of each role" />
      <div className="mb-4 flex flex-wrap gap-2" aria-label="Guides">
        {GUIDES.map((g) => (
          <Link
            key={g.file}
            href={`/help?guide=${g.file}`}
            className={`rounded-full border px-3 py-1.5 text-xs font-medium ${
              current?.file === g.file
                ? 'border-primary bg-primary text-primary-foreground shadow-sm'
                : 'border-border bg-card hover:bg-accent'
            }`}
          >
            {g.title}
            {mine.includes(g) ? ' (your role)' : ''}
          </Link>
        ))}
      </div>
      <Card>{current ? <Guide file={current.file} /> : <p className="text-sm">Select a guide.</p>}</Card>
    </>
  );
}

export default function Help() {
  return (
    <Suspense fallback={<Spinner />}>
      <HelpInner />
    </Suspense>
  );
}

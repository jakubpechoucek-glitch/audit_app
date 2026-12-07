'use client';
import { Alert, Badge, Button, Table, TBody, TD, TH, THead, TR } from '@audit/ui';
import { useMutation, useQuery } from '@tanstack/react-query';
import { PageHeader, QueryState } from '@/components/common';
import { api, ApiError } from '@/lib/api';
import { label } from '@/lib/format';

export default function Modules() {
  const q = useQuery({ queryKey: ['modules'], queryFn: () => api<any>('/admin/modules') });
  const test = useMutation({
    mutationFn: (code: string) => api<any>(`/admin/integrations/${code}/test`, { body: {} }),
  });
  return (
    <>
      <PageHeader
        title="Modules & integrations"
        subtitle="Only visible to administrators. Future modules are placeholders; integrations are mock adapters."
      />
      <QueryState q={q}>
        {q.data && (
          <div className="grid gap-6 lg:grid-cols-2">
            <section>
              <h2 className="mb-2 font-semibold">Future modules</h2>
              <Table>
                <THead>
                  <TR>
                    <TH>Module</TH>
                    <TH>Status</TH>
                  </TR>
                </THead>
                <TBody>
                  {q.data.modules.map((m: any) => (
                    <TR key={m.code}>
                      <TD>{label(m.code.replace(/-/g, '_'))}</TD>
                      <TD>
                        <Badge tone={m.enabled ? 'success' : 'neutral'}>{m.label}</Badge>
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
              <p className="mt-2 text-xs text-muted-foreground">
                No functionality exists for these modules in this release.
              </p>
            </section>
            <section>
              <h2 className="mb-2 font-semibold">Integrations (mock adapters)</h2>
              <Table>
                <THead>
                  <TR>
                    <TH>Integration</TH>
                    <TH>Mode</TH>
                    <TH>Status</TH>
                    <TH>
                      <span className="sr-only">Test</span>
                    </TH>
                  </TR>
                </THead>
                <TBody>
                  {q.data.integrations.map((i: any) => (
                    <TR key={i.code}>
                      <TD>{i.name}</TD>
                      <TD>
                        <Badge tone="warning">{i.mode}</Badge>
                      </TD>
                      <TD>{i.enabled ? 'Enabled' : 'Not enabled'}</TD>
                      <TD>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={!i.enabled}
                          onClick={() => test.mutate(i.code)}
                        >
                          Test
                        </Button>
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
              {test.data && (
                <Alert tone="success" className="mt-2">
                  {test.data.message}
                </Alert>
              )}
              {test.error && (
                <Alert tone="danger" className="mt-2">
                  {(test.error as ApiError).message}
                </Alert>
              )}
            </section>
          </div>
        )}
      </QueryState>
    </>
  );
}

'use client';
import {
  Alert,
  Badge,
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogTrigger,
  Field,
  Input,
  Table,
  TBody,
  TD,
  TH,
  THead,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  TR,
} from '@audit/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { PageHeader, QueryState } from '@/components/common';
import { api, ApiError } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDate, fmtDateTime } from '@/lib/format';

function Users() {
  const qc = useQueryClient();
  const users = useQuery({ queryKey: ['admin-users'], queryFn: () => api<any[]>('/admin/users') });
  const roles = useQuery({ queryKey: ['admin-roles'], queryFn: () => api<any[]>('/admin/roles') });
  const [editing, setEditing] = useState<any>(null);
  const [sel, setSel] = useState<string[]>([]);
  const refresh = () => qc.invalidateQueries({ queryKey: ['admin-users'] });
  const setRoles = useMutation({
    mutationFn: () => api(`/admin/users/${editing.id}/roles`, { method: 'PUT', body: { roleCodes: sel } }),
    onSuccess: () => {
      setEditing(null);
      refresh();
    },
  });
  const toggle = useMutation({
    mutationFn: (u: any) =>
      api(`/admin/users/${u.id}`, { method: 'PATCH', body: { isActive: !u.is_active } }),
    onSuccess: refresh,
  });
  const revoke = useMutation({
    mutationFn: (u: any) => api(`/admin/users/${u.id}/revoke-sessions`, { body: {} }),
    onSuccess: refresh,
  });
  const [nu, setNu] = useState({ email: '', displayName: '' });
  const create = useMutation({
    mutationFn: () => api('/admin/users', { body: nu }),
    onSuccess: () => {
      setNu({ email: '', displayName: '' });
      refresh();
    },
  });
  return (
    <>
      <Dialog>
        <DialogTrigger asChild>
          <Button className="mb-2" size="sm">
            Add user
          </Button>
        </DialogTrigger>
        <DialogContent
          title="Add user"
          description="Users normally sign in through the identity provider; new users get no role until assigned here."
        >
          <Field label="E-mail">
            <Input type="email" value={nu.email} onChange={(e) => setNu({ ...nu, email: e.target.value })} />
          </Field>
          <Field label="Display name">
            <Input value={nu.displayName} onChange={(e) => setNu({ ...nu, displayName: e.target.value })} />
          </Field>
          {create.error && <Alert tone="danger">{(create.error as ApiError).message}</Alert>}
          <div className="flex justify-end gap-2">
            <DialogClose asChild>
              <Button variant="outline">Close</Button>
            </DialogClose>
            <Button disabled={!nu.email || nu.displayName.length < 2} onClick={() => create.mutate()}>
              Create
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      <QueryState q={users}>
        <Table>
          <THead>
            <TR>
              <TH>Name</TH>
              <TH>E-mail</TH>
              <TH>Roles</TH>
              <TH>Last sign-in</TH>
              <TH>Status</TH>
              <TH>
                <span className="sr-only">Actions</span>
              </TH>
            </TR>
          </THead>
          <TBody>
            {users.data?.map((u) => (
              <TR key={u.id}>
                <TD>
                  {u.display_name} {u.is_dev_user && <Badge tone="warning">dev</Badge>}
                </TD>
                <TD>{u.email}</TD>
                <TD>{u.roles.join(', ') || <span className="text-muted-foreground">none</span>}</TD>
                <TD>{fmtDateTime(u.last_login_at)}</TD>
                <TD>{u.is_active ? 'Active' : <Badge tone="danger">Inactive</Badge>}</TD>
                <TD className="space-x-1">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setEditing(u);
                      setSel(u.roles);
                    }}
                  >
                    Roles
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => toggle.mutate(u)}>
                    {u.is_active ? 'Deactivate' : 'Reactivate'}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => revoke.mutate(u)}>
                    Revoke sessions
                  </Button>
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </QueryState>
      {(toggle.error || revoke.error) && (
        <Alert tone="danger" className="mt-2">
          {((toggle.error || revoke.error) as ApiError).message}
        </Alert>
      )}
      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)}>
        {editing && (
          <DialogContent
            title={`Roles for ${editing.display_name}`}
            description="Role changes are audited. You cannot change your own roles."
          >
            <ul className="space-y-1">
              {roles.data?.map((r) => (
                <li key={r.code}>
                  <label className="flex items-start gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={sel.includes(r.code)}
                      onChange={(e) =>
                        setSel(e.target.checked ? [...sel, r.code] : sel.filter((x) => x !== r.code))
                      }
                    />
                    <span>
                      <b>{r.name}</b>
                      <br />
                      <span className="text-xs text-muted-foreground">{r.description}</span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            {setRoles.error && <Alert tone="danger">{(setRoles.error as ApiError).message}</Alert>}
            <div className="flex justify-end gap-2">
              <DialogClose asChild>
                <Button variant="outline">Cancel</Button>
              </DialogClose>
              <Button onClick={() => setRoles.mutate()}>Save roles</Button>
            </div>
          </DialogContent>
        )}
      </Dialog>
    </>
  );
}

function RolesMatrix() {
  const roles = useQuery({ queryKey: ['admin-roles'], queryFn: () => api<any[]>('/admin/roles') });
  const perms = useQuery({ queryKey: ['admin-perms'], queryFn: () => api<any[]>('/admin/permissions') });
  return (
    <QueryState q={roles}>
      <div className="overflow-auto">
        <Table>
          <THead>
            <TR>
              <TH>Permission</TH>
              {roles.data?.map((r) => (
                <TH key={r.code} className="whitespace-nowrap">
                  {r.name}
                </TH>
              ))}
            </TR>
          </THead>
          <TBody>
            {perms.data?.map((p) => (
              <TR key={p.code}>
                <TD>
                  <code className="text-xs">{p.code}</code>
                  <br />
                  <span className="text-xs text-muted-foreground">{p.description}</span>
                </TD>
                {roles.data?.map((r) => (
                  <TD key={r.code} className="text-center">
                    {r.permissions.includes(p.code) ? (
                      <span aria-label="granted">●</span>
                    ) : (
                      <span className="text-muted-foreground" aria-label="not granted">
                        –
                      </span>
                    )}
                  </TD>
                ))}
              </TR>
            ))}
          </TBody>
        </Table>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        Role names and the permission matrix are documented defaults – NEEDS_BUSINESS_CONFIRMATION.
      </p>
    </QueryState>
  );
}

function Access() {
  const qc = useQueryClient();
  const grants = useQuery({ queryKey: ['admin-grants'], queryFn: () => api<any[]>('/admin/grants') });
  const review = useQuery({ queryKey: ['access-review'], queryFn: () => api<any>('/admin/access-review') });
  const revoke = useMutation({
    mutationFn: (id: string) =>
      api(`/admin/grants/${id}`, { method: 'DELETE', body: { reason: 'Revoked during access review' } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin-grants'] });
    },
  });
  return (
    <div className="space-y-6">
      <section>
        <h2 className="mb-2 font-semibold">Access review</h2>
        <QueryState q={review}>
          {review.data && (
            <>
              <p className="mb-2 text-sm">
                {review.data.dormantUsers} dormant user(s) (no sign-in for 90+ days) ·{' '}
                {review.data.grantsWithoutExpiry} grant(s) without expiry ·{' '}
                {review.data.grantsExpiringWithin30Days.length} expiring within 30 days
              </p>
              <Table>
                <THead>
                  <TR>
                    <TH>User</TH>
                    <TH>Roles</TH>
                    <TH>Grants</TH>
                    <TH>Last sign-in</TH>
                    <TH>Flags</TH>
                  </TR>
                </THead>
                <TBody>
                  {review.data.users.map((u: any) => (
                    <TR key={u.id}>
                      <TD>{u.display_name}</TD>
                      <TD>{u.roles.join(', ') || '—'}</TD>
                      <TD>{u.active_grants}</TD>
                      <TD>{fmtDate(u.last_login_at)}</TD>
                      <TD>
                        {u.dormant && <Badge tone="warning">dormant</Badge>}
                        {!u.is_active && <Badge tone="danger">inactive</Badge>}
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </>
          )}
        </QueryState>
      </section>
      <section>
        <h2 className="mb-2 font-semibold">Resource access grants (restricted entities)</h2>
        <QueryState q={grants}>
          <Table>
            <THead>
              <TR>
                <TH>User</TH>
                <TH>Entity</TH>
                <TH>Level</TH>
                <TH>Reason</TH>
                <TH>Expires</TH>
                <TH>
                  <span className="sr-only">Revoke</span>
                </TH>
              </TR>
            </THead>
            <TBody>
              {grants.data?.map((g) => (
                <TR key={g.id}>
                  <TD>{g.user_name}</TD>
                  <TD>{g.entity_code ?? g.resource_id.slice(0, 8)}</TD>
                  <TD>{g.access_level}</TD>
                  <TD>{g.reason}</TD>
                  <TD>{g.expires_at ? fmtDate(g.expires_at) : <Badge tone="warning">never</Badge>}</TD>
                  <TD>
                    <Button size="sm" variant="outline" onClick={() => revoke.mutate(g.id)}>
                      Revoke
                    </Button>
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
          {grants.data?.length === 0 && <p className="text-sm text-muted-foreground">No active grants.</p>}
        </QueryState>
      </section>
    </div>
  );
}

export default function AdminUsers() {
  const can = useCan();
  return (
    <>
      <PageHeader
        title="Users & access"
        subtitle="System administrators manage identities and access – they have no access to audit content."
      />
      <Tabs defaultValue="users">
        <TabsList>
          <TabsTrigger value="users">Users</TabsTrigger>
          {can('admin.roles') && <TabsTrigger value="roles">Roles & permissions</TabsTrigger>}
          {can('admin.access_review') && <TabsTrigger value="access">Access review & grants</TabsTrigger>}
        </TabsList>
        <TabsContent value="users">
          <Users />
        </TabsContent>
        {can('admin.roles') && (
          <TabsContent value="roles">
            <RolesMatrix />
          </TabsContent>
        )}
        {can('admin.access_review') && (
          <TabsContent value="access">
            <Access />
          </TabsContent>
        )}
      </Tabs>
    </>
  );
}

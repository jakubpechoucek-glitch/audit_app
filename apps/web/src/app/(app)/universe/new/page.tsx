'use client';
import { useRouter } from 'next/navigation';
import { PageHeader } from '@/components/common';
import { EntityForm } from '@/components/entity-form';
import { api } from '@/lib/api';

export default function NewEntity() {
  const router = useRouter();
  return (
    <>
      <PageHeader title="New auditable entity" />
      <EntityForm
        mode="create"
        onSubmit={async (v) => {
          const r = await api<any>('/entities', { body: v });
          router.push(`/universe/${r.id}`);
        }}
      />
    </>
  );
}

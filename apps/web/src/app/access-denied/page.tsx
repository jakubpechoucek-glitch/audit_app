import { Alert } from '@audit/ui';
import Link from 'next/link';
export default function AccessDenied() {
  return (
    <main className="mx-auto mt-16 max-w-xl space-y-3 p-4">
      <Alert tone="warning" title="Access denied">
        You do not have permission to view this page. The attempt may be recorded in the audit log.
      </Alert>
      <Link className="underline" href="/">
        Back to the dashboard
      </Link>
    </main>
  );
}

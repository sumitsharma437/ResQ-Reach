import { useEffect, useState } from 'react';
import { Button } from './ui/button';
import { config } from '../config/environment';

interface LocalTestLoginProps {
  portal: 'citizen' | 'government' | 'rescue-center';
  identifierLabel: string;
  onFill: (identifier: string, password: string) => void;
}

interface TestAccount {
  identifier: string;
  password: string;
}

export function LocalTestLogin({ portal, identifierLabel, onFill }: LocalTestLoginProps) {
  const [account, setAccount] = useState<TestAccount | null>(null);

  useEffect(() => {
    if (!import.meta.env.DEV || !['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)) return;
    const controller = new AbortController();
    const base = config.api.baseUrl.replace(/\/$/, '');

    fetch(`${base}/auth/local-test-account/${portal}`, { signal: controller.signal, cache: 'no-store' })
      .then((response) => response.ok ? response.json() : null)
      .then((data) => {
        if (!controller.signal.aborted && typeof data?.identifier === 'string' && typeof data?.password === 'string') {
          setAccount(data);
        }
      })
      .catch(() => {});

    return () => controller.abort();
  }, [portal]);

  if (!account) return null;

  return (
    <section className="mt-6 space-y-2 rounded-lg border border-gray-200 bg-gray-50 p-4 text-sm text-gray-800">
      <h2 className="font-medium">Local test account</h2>
      <dl className="space-y-2">
        <div>
          <dt className="text-gray-600">{identifierLabel}</dt>
          <dd className="break-all font-mono">{account.identifier}</dd>
        </div>
        <div>
          <dt className="text-gray-600">Password</dt>
          <dd className="break-all font-mono">{account.password}</dd>
        </div>
      </dl>
      <Button type="button" variant="outline" size="sm" onClick={() => onFill(account.identifier, account.password)}>
        Fill test credentials
      </Button>
    </section>
  );
}

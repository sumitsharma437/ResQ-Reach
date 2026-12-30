import type { ReactNode } from 'react';
import { AlertCircle, RefreshCw } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../ui/dialog';
import { titleCase } from './commandData';

export function CommandMessage({ loading, error, empty, retry }: { loading?: boolean; error?: string; empty?: string; retry?: () => void }) {
  if (error) return <div className="gov-message gov-error" role="alert"><AlertCircle aria-hidden="true" /><span>{error}</span>
    {retry && <button type="button" className="gov-button" onClick={retry}><RefreshCw aria-hidden="true" /> Retry</button>}</div>;
  if (loading) return <p className="gov-message" role="status">Loading…</p>;
  return empty ? <p className="gov-message">{empty}</p> : null;
}

export function CommandBadge({ value, children }: { value: string; children?: ReactNode }) {
  return <span className="gov-badge" data-kind={value}>{children ?? titleCase(value)}</span>;
}

export function CommandDrawer({ title, description, close, children }: { title: string; description: string; close: () => void; children: ReactNode }) {
  return <Dialog open onOpenChange={(open) => { if (!open) close(); }}>
    <DialogContent className="gov-drawer">
      <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{description}</DialogDescription></DialogHeader>
      {children}
    </DialogContent>
  </Dialog>;
}

export function CommandPages({ page, total, limit, setPage, busy }: { page: number; total: number; limit: number; setPage: (page: number) => void; busy: boolean }) {
  const last = Math.max(1, Math.ceil(total / limit));
  return <nav className="gov-pagination" aria-label="Results pages">
    <span>{total} records · Page {page} of {Math.max(page, last)}</span>
    <button type="button" className="gov-button" disabled={busy || page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
    <button type="button" className="gov-button" disabled={busy || page >= last} onClick={() => setPage(page + 1)}>Next</button>
  </nav>;
}

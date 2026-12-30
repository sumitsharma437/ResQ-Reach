import { lazy, Suspense, useState, type ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';
import { useAuth } from './AuthContext';
import type { Coordinates, ReliefCamp } from '../services/campApi';
import type { EmergencyCategory } from '../services/emergencyRequestApi';

const EmergencyRequestDialog = lazy(() => import('./EmergencyRequestDialog').then((module) => ({ default: module.EmergencyRequestDialog })));

export type AssistanceRequest = {
  category: EmergencyCategory;
  location?: Coordinates & { accuracy?: number };
} & ({ camp: ReliefCamp; facility?: never } | { facility: string; camp?: never });

export function AssistanceDialog({ request, onClose }: { request?: AssistanceRequest; onClose: () => void }) {
  const { user, userRole } = useAuth();
  const location = request?.location;
  const contact = request?.facility && userRole === 'citizen' && user ? {
    name: [user.firstName, user.lastName].filter(Boolean).join(' '),
    phone: user.mobile ?? '',
  } : undefined;
  return (
    <Suspense fallback={<p className="request-loading" role="status">Opening assistance form…</p>}>
      <EmergencyRequestDialog
        open
        onOpenChange={(open) => { if (!open) onClose(); }}
        initialCategory={request?.category}
        selectedCamp={request?.camp?._id}
        selectedCampName={request?.camp?.name}
        preferredFacility={request?.facility}
        initialContact={contact}
        initialLocation={location && { latitude: location.latitude, longitude: location.longitude, accuracyMeters: location.accuracy ?? null }}
      />
    </Suspense>
  );
}

export function EmergencyRequestLauncher({ className = 'home-button-call', children = 'Send SOS' }: {
  className?: string;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)}><AlertTriangle aria-hidden="true" />{children}</button>
      {open && <AssistanceDialog onClose={() => setOpen(false)} />}
    </>
  );
}

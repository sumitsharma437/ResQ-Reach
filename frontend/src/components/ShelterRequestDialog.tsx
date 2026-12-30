import React, { FormEvent, useRef, useState } from 'react';
import { BedDouble, ShieldCheck } from 'lucide-react';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from './ui/dialog';
import { makeRequestCredentials, requestShelter } from '../services/emergencyRequestApi';

interface ShelterRequestDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  campId: string;
  campName: string;
}

export const ShelterRequestDialog: React.FC<ShelterRequestDialogProps> = ({
  open,
  onOpenChange,
  campId,
  campName,
}) => {
  const [step, setStep] = useState<'details' | 'confirm' | 'received'>('details');
  const [familySize, setFamilySize] = useState('1');
  const [contactName, setContactName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [error, setError] = useState('');
  const [storageWarning, setStorageWarning] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<{ requestId: string; trackingToken: string } | null>(null);
  const credentialsRef = useRef(makeRequestCredentials());

  const review = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const count = Number(familySize);
    if (!Number.isInteger(count) || count < 1 || count > 30) {
      setError('Family size must be from 1 to 30.');
      return;
    }
    setError('');
    setStep('confirm');
  };

  const submit = async () => {
    setSubmitting(true);
    setError('');
    try {
      const request = await requestShelter(campId, {
        familySize: Number(familySize),
        contactName,
        contactPhone,
      }, credentialsRef.current);
      const trackingToken = request.trackingToken || credentialsRef.current.trackingToken;
      try {
        sessionStorage.setItem(`resq-shelter-${request.requestId}`, trackingToken);
      } catch {
        setStorageWarning('Save the private shelter-request tracking link before closing this dialog.');
      }
      setResult({ requestId: request.requestId, trackingToken });
      setStep('received');
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : 'The server did not confirm the shelter request.');
    } finally {
      setSubmitting(false);
    }
  };

  const reset = () => {
    setStep('details');
    setFamilySize('1');
    setContactName('');
    setContactPhone('');
    setError('');
    setStorageWarning('');
    setResult(null);
    credentialsRef.current = makeRequestCredentials();
  };

  const close = (nextOpen: boolean) => {
    if (!nextOpen) reset();
    onOpenChange(nextOpen);
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="home-dialog phase05-request-dialog">
        {step === 'details' && (
          <>
            <DialogHeader>
              <span className="home-dialog-status"><BedDouble aria-hidden="true" /> Shelter request</span>
              <DialogTitle>Request shelter at {campName}</DialogTitle>
              <DialogDescription>
                This sends a request to the camp. Beds are not reserved until the camp manager approves it.
              </DialogDescription>
            </DialogHeader>
            <form className="phase05-form" onSubmit={review}>
              <label>
                People in your group
                <input type="number" min="1" max="30" step="1" required value={familySize}
                  onChange={(event) => setFamilySize(event.target.value)} />
              </label>
              <label>
                Contact name <span className="phase05-optional">(optional)</span>
                <input maxLength={100} value={contactName} onChange={(event) => setContactName(event.target.value)} />
              </label>
              <label>
                Contact phone <span className="phase05-optional">(optional)</span>
                <input type="tel" maxLength={40} value={contactPhone} onChange={(event) => setContactPhone(event.target.value)} />
              </label>
              <p className="phase05-disclaimer">Camp capacity and availability can change. A request is not a reservation or guarantee of space.</p>
              {error && <p className="phase05-error" role="alert">{error}</p>}
              <DialogFooter>
                <DialogClose asChild><button type="button" className="home-dialog-close">Cancel</button></DialogClose>
                <button type="submit" className="home-button-call">Review request</button>
              </DialogFooter>
            </form>
          </>
        )}
        {step === 'confirm' && (
          <>
            <DialogHeader>
              <span className="home-dialog-status"><ShieldCheck aria-hidden="true" /> Confirm shelter request</span>
              <DialogTitle>Send request to {campName}?</DialogTitle>
              <DialogDescription>Space is not held unless the camp manager approves this request.</DialogDescription>
            </DialogHeader>
            <div className="phase05-review-summary">
              <p><strong>People requesting space:</strong> {familySize}</p>
              {contactPhone && <p><strong>Contact phone:</strong> {contactPhone}</p>}
            </div>
            {error && <p className="phase05-error" role="alert">{error}</p>}
            <DialogFooter>
              <button type="button" className="home-dialog-close" onClick={() => setStep('details')}>Go back</button>
              <button type="button" className="home-button-call" onClick={() => void submit()} disabled={submitting}>
                {submitting ? 'Sending…' : 'Confirm shelter request'}
              </button>
            </DialogFooter>
          </>
        )}
        {step === 'received' && result && (
          <>
            <DialogHeader>
              <span className="home-dialog-status"><ShieldCheck aria-hidden="true" /> Server confirmed receipt</span>
              <DialogTitle>Shelter request received</DialogTitle>
              <DialogDescription>Space is not reserved yet. Wait for the camp manager's decision.</DialogDescription>
            </DialogHeader>
            <div className="phase05-review-summary">
              <p><strong>Request ID:</strong> {result.requestId}</p>
              {storageWarning && <p className="phase05-warning" role="status">{storageWarning}</p>}
            </div>
            <DialogFooter>
              <a className="home-button-call" href={`/shelter-requests/${encodeURIComponent(result.requestId)}#${result.trackingToken}`}>
                Track shelter request
              </a>
              <button type="button" className="home-dialog-close" onClick={() => close(false)}>Done</button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
};

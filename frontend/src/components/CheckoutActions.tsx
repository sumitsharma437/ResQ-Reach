import { Button } from './ui/button';

export function CheckoutActions({ notifiedAt, busy, onNotify, onConfirm }: {
  notifiedAt?: string | null;
  busy: boolean;
  onNotify: () => void;
  onConfirm: () => void;
}) {
  return (
    <div className="guest-intake-actions">
      {notifiedAt ? (
        <>
          <p>Government notice sent <time dateTime={notifiedAt}>{new Date(notifiedAt).toLocaleString()}</time>. Confirm when the guests have departed.</p>
          <Button type="button" variant="accent" disabled={busy} onClick={onConfirm}>Confirm checkout and release beds</Button>
        </>
      ) : (
        <>
          <p>Send the government team an advance checkout notice. The beds stay occupied until you confirm departure.</p>
          <Button type="button" variant="outline" disabled={busy} onClick={onNotify}>Notify government of checkout</Button>
        </>
      )}
    </div>
  );
}

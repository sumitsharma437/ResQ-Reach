import React, { FormEvent, useEffect, useRef, useState } from 'react';
import L, { CircleMarker, Map as LeafletMap } from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { AlertTriangle, Crosshair, MapPin, PhoneCall, Search, ShieldCheck } from 'lucide-react';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from './ui/dialog';
import {
  EmergencyCategory,
  makeRequestCredentials,
  submitEmergencyRequest,
} from '../services/emergencyRequestApi';
import { geocodePlace, type GeocodeResult } from '../services/campApi';

type Location = { latitude: number; longitude: number; accuracyMeters: number | null };
type Step = 'details' | 'confirm' | 'received';

interface EmergencyRequestDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialCategory?: EmergencyCategory;
  selectedCamp?: string;
  selectedCampName?: string;
  preferredFacility?: string;
  initialContact?: { name: string; phone: string };
  initialLocation?: Location;
}

const categories: Array<{ value: EmergencyCategory; label: string }> = [
  { value: 'medical', label: 'Medical emergency' },
  { value: 'trapped', label: 'Trapped person' },
  { value: 'flood', label: 'Flood or immediate danger' },
  { value: 'food', label: 'Food or water shortage' },
  { value: 'shelter', label: 'Shelter assistance' },
  { value: 'other', label: 'Other assistance' },
];

export const EmergencyRequestDialog: React.FC<EmergencyRequestDialogProps> = ({
  open,
  onOpenChange,
  initialCategory = 'other',
  selectedCamp,
  selectedCampName,
  preferredFacility,
  initialContact,
  initialLocation,
}) => {
  const [step, setStep] = useState<Step>('details');
  const [category, setCategory] = useState<EmergencyCategory>(initialCategory);
  const [affectedPeople, setAffectedPeople] = useState('1');
  const [description, setDescription] = useState('');
  const [contactName, setContactName] = useState(initialContact?.name.slice(0, 100) ?? '');
  const [contactPhone, setContactPhone] = useState(initialContact?.phone.slice(0, 40) ?? '');
  const [location, setLocation] = useState<Location | null>(initialLocation ?? null);
  const [address, setAddress] = useState('');
  const [results, setResults] = useState<GeocodeResult[]>([]);
  const [loadingLocation, setLoadingLocation] = useState(false);
  const [searching, setSearching] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [storageWarning, setStorageWarning] = useState('');
  const [receivedRequest, setReceivedRequest] = useState<{ requestId: string; trackingToken: string; centerName?: string } | null>(null);
  const credentialsRef = useRef(makeRequestCredentials());
  const [mapElement, setMapElement] = useState<HTMLDivElement | null>(null);
  const mapRef = useRef<LeafletMap | null>(null);
  const markerRef = useRef<CircleMarker | null>(null);
  const facilityNote = preferredFacility ? `Preferred facility: ${preferredFacility.slice(0, 300)}` : '';
  const descriptionLimit = facilityNote ? 1000 - facilityNote.length - 2 : 1000;

  useEffect(() => {
    setCategory(initialCategory);
  }, [initialCategory, open]);

  useEffect(() => {
    if (!open || !mapElement || mapRef.current) return undefined;
    const map = L.map(mapElement, { zoomControl: true }).setView([20.5937, 78.9629], 4);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);
    map.on('click', (event) => {
      setLocation({ latitude: event.latlng.lat, longitude: event.latlng.lng, accuracyMeters: null });
      setError('');
    });
    mapRef.current = map;
    requestAnimationFrame(() => map.invalidateSize());
    return () => {
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
    };
  }, [mapElement, open]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !location) return;
    const point: L.LatLngExpression = [location.latitude, location.longitude];
    if (markerRef.current) markerRef.current.setLatLng(point);
    else {
      markerRef.current = L.circleMarker(point, {
        radius: 8,
        color: '#b42318',
        weight: 3,
        fillColor: '#dc2626',
        fillOpacity: 0.9,
      }).addTo(map);
    }
    map.setView(point, Math.max(map.getZoom(), 12));
  }, [location, mapElement]);

  const useMyLocation = () => {
    if (!navigator.geolocation) {
      setError('GPS is unavailable in this browser. Search for an address or select a point on the map.');
      return;
    }
    setLoadingLocation(true);
    setError('');
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setLocation({
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracyMeters: position.coords.accuracy,
        });
        setLoadingLocation(false);
      },
      (gpsError) => {
        const message = gpsError.code === gpsError.PERMISSION_DENIED
          ? 'Location permission was denied. Search for an address or select a point on the map.'
          : gpsError.code === gpsError.TIMEOUT
            ? 'GPS timed out. Try again, search for an address, or select a point on the map.'
            : 'Your location is unavailable. Search for an address or select a point on the map.';
        setError(message);
        setLoadingLocation(false);
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 10000 },
    );
  };

  const searchAddress = async () => {
    if (address.trim().length < 3) {
      setError('Enter at least 3 characters to search for an address.');
      return;
    }
    setSearching(true);
    setError('');
    try {
      const { data } = await geocodePlace(address.trim(), AbortSignal.timeout(10000));
      setResults(data);
      if (!data.length) setError('No matching address was found.');
    } catch (searchError) {
      setError(searchError instanceof Error ? searchError.message : 'Address search is unavailable.');
      setResults([]);
    } finally {
      setSearching(false);
    }
  };

  const chooseAddress = (result: GeocodeResult) => {
    setLocation({ latitude: result.latitude, longitude: result.longitude, accuracyMeters: null });
    setAddress(result.label);
    setResults([]);
    setError('');
  };

  const reviewRequest = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const count = Number(affectedPeople);
    if (!location) {
      setError('Choose a location using GPS, address search, or the map pin.');
      return;
    }
    if (!Number.isInteger(count) || count < 1 || count > 100) {
      setError('Affected people must be between 1 and 100.');
      return;
    }
    setError('');
    setStep('confirm');
  };

  const submitRequest = async () => {
    if (!location) return;
    setSubmitting(true);
    setError('');
    try {
      const result = await submitEmergencyRequest({
        category,
        affectedPeople: Number(affectedPeople),
        description: [description.trim(), facilityNote].filter(Boolean).join('\n\n'),
        contactName,
        contactPhone,
        location,
        selectedCamp,
      }, credentialsRef.current);
      const trackingToken = result.trackingToken || credentialsRef.current.trackingToken;
      try {
        sessionStorage.setItem(`resq-emergency-${result.requestId}`, trackingToken);
      } catch {
        setStorageWarning('Browser storage is unavailable. Save the private tracking link before closing this dialog.');
      }
      setReceivedRequest({ requestId: result.requestId, trackingToken, centerName: result.receivingCenter?.name });
      setStep('received');
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : 'The server did not confirm receipt. Try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const reset = () => {
    setStep('details');
    setAffectedPeople('1');
    setDescription('');
    setContactName('');
    setContactPhone('');
    setLocation(null);
    setAddress('');
    setResults([]);
    setError('');
    setStorageWarning('');
    setReceivedRequest(null);
    credentialsRef.current = makeRequestCredentials();
  };

  const closeDialog = (nextOpen: boolean) => {
    if (!nextOpen) reset();
    onOpenChange(nextOpen);
  };

  return (
    <Dialog open={open} onOpenChange={closeDialog}>
      <DialogContent className="home-dialog phase05-request-dialog">
        {step === 'details' && (
          <>
            <DialogHeader>
              <span className="home-dialog-status"><AlertTriangle aria-hidden="true" /> Emergency assistance</span>
              <DialogTitle>Request help from ResQ-Reach</DialogTitle>
              <DialogDescription>
                This sends a request to the ResQ-Reach platform, not to official emergency services. Call 112 in India for immediate danger.
              </DialogDescription>
            </DialogHeader>
            <form className="phase05-form" onSubmit={reviewRequest}>
              {preferredFacility && <p className="phase05-coordinate-note"><strong>Preferred facility:</strong> {preferredFacility}</p>}
              <label>
                Emergency category
                <select value={category} onChange={(event) => setCategory(event.target.value as EmergencyCategory)}>
                  {categories.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                </select>
              </label>
              <label>
                People needing assistance
                <input type="number" min="1" max="100" step="1" value={affectedPeople}
                  onChange={(event) => setAffectedPeople(event.target.value)} required />
              </label>
              <label>
                Short description <span className="phase05-optional">(optional)</span>
                <textarea maxLength={descriptionLimit} rows={2} value={description}
                  onChange={(event) => setDescription(event.target.value)} />
              </label>
              <div className="phase05-location-controls">
                <button type="button" className="phase04-secondary-button" onClick={useMyLocation} disabled={loadingLocation}>
                  <Crosshair aria-hidden="true" /> {loadingLocation ? 'Finding location…' : 'Use my location'}
                </button>
                {location && (
                  <span className="phase05-coordinate-note">
                    <MapPin aria-hidden="true" />
                    {location.latitude.toFixed(5)}, {location.longitude.toFixed(5)}
                    {location.accuracyMeters !== null && ` · ±${Math.round(location.accuracyMeters)} m`}
                  </span>
                )}
              </div>
              <div className="phase05-address-search">
                <label htmlFor="phase05-address">Search or enter an address</label>
                <div>
                  <input id="phase05-address" value={address} onChange={(event) => setAddress(event.target.value)}
                    placeholder="City, area, or address" />
                  <button type="button" className="phase04-secondary-button" onClick={() => void searchAddress()} disabled={searching}>
                    <Search aria-hidden="true" /> {searching ? 'Searching…' : 'Search'}
                  </button>
                </div>
              </div>
              {results.length > 0 && (
                <ul className="phase05-geocode-results">
                  {results.slice(0, 4).map((result, index) => (
                    <li key={`${result.latitude}-${result.longitude}-${index}`}>
                      <button type="button" onClick={() => chooseAddress(result)}>{result.label}</button>
                    </li>
                  ))}
                </ul>
              )}
              <details className="phase05-map-picker">
                <summary onClick={() => requestAnimationFrame(() => mapRef.current?.invalidateSize())}>Or select the location on a map</summary>
                <div ref={setMapElement} className="phase05-picker-map" aria-label="Select emergency location on map" />
                <small>Map tiles © OpenStreetMap contributors. Click the map to place the location pin.</small>
              </details>
              <div className="phase05-contact-fields">
                <label>
                  Contact name <span className="phase05-optional">(optional)</span>
                  <input value={contactName} maxLength={100} onChange={(event) => setContactName(event.target.value)} />
                </label>
                <label>
                  Contact phone <span className="phase05-optional">(optional)</span>
                  <input type="tel" value={contactPhone} maxLength={40} onChange={(event) => setContactPhone(event.target.value)} />
                </label>
              </div>
              {error && <p className="phase05-error" role="alert">{error}</p>}
              <DialogFooter>
                <DialogClose asChild><button type="button" className="home-dialog-close">Cancel</button></DialogClose>
                <button type="submit" className="home-button-call">Review request</button>
              </DialogFooter>
            </form>
          </>
        )}

        {step === 'confirm' && location && (
          <>
            <DialogHeader>
              <span className="home-dialog-status"><ShieldCheck aria-hidden="true" /> Confirm before sending</span>
              <DialogTitle>Send this assistance request?</DialogTitle>
              <DialogDescription>
                Your request will be stored by ResQ-Reach. It does not call emergency services or confirm that help has been dispatched.
              </DialogDescription>
            </DialogHeader>
            <div className="phase05-review-summary">
              {selectedCampName && <p><strong>Relief camp:</strong> {selectedCampName}</p>}
              {preferredFacility && <p><strong>Preferred facility:</strong> {preferredFacility}</p>}
              <p><strong>Category:</strong> {categories.find((item) => item.value === category)?.label}</p>
              <p><strong>People:</strong> {affectedPeople}</p>
              <p><strong>Location:</strong> {location.latitude.toFixed(5)}, {location.longitude.toFixed(5)}</p>
              {preferredFacility && contactName && <p><strong>Contact name:</strong> {contactName}</p>}
              {preferredFacility && contactPhone && <p><strong>Contact phone:</strong> {contactPhone}</p>}
            </div>
            {storageWarning && <p className="phase05-warning" role="status">{storageWarning}</p>}
            {error && <p className="phase05-error" role="alert">{error}</p>}
            <DialogFooter>
              <button type="button" className="home-dialog-close" onClick={() => setStep('details')}>Go back</button>
              <button type="button" className="home-button-call" onClick={() => void submitRequest()} disabled={submitting}>
                {submitting ? 'Sending…' : 'Confirm and send to ResQ-Reach'}
              </button>
            </DialogFooter>
            <a className="phase05-official-call" href="tel:112"><PhoneCall aria-hidden="true" /> Call 112 (India) directly</a>
          </>
        )}

        {step === 'received' && receivedRequest && (
          <>
            <DialogHeader>
              <span className="home-dialog-status"><ShieldCheck aria-hidden="true" /> Server confirmed receipt</span>
              <DialogTitle>Request received by ResQ-Reach</DialogTitle>
              <DialogDescription>
                {receivedRequest.centerName
                  ? `Sent to ${receivedRequest.centerName} for verification. The government team can also see this request.`
                  : 'Sent to the government assistance queue. The government team will review it and assign a rescue center.'}
              </DialogDescription>
            </DialogHeader>
            <div className="phase05-review-summary">
              <p><strong>Request ID:</strong> {receivedRequest.requestId}</p>
              <p>Track this request to see when a responder verifies it and posts progress.</p>
            </div>
            <DialogFooter>
              <a className="home-button-call" href={`/requests/${encodeURIComponent(receivedRequest.requestId)}#${receivedRequest.trackingToken}`}>
                Track request
              </a>
              <button type="button" className="home-dialog-close" onClick={() => closeDialog(false)}>Done</button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
};

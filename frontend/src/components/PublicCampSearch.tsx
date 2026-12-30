import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, LocateFixed, Search } from 'lucide-react';
import { geocodePlace, getNearbyCamps, searchVerifiedCamps, type Coordinates, type GeocodeResult, type ReliefCamp } from '../services/campApi';
import { observeUpdates } from '../services/liveUpdates';
import { ReliefCampCard } from './ReliefCampCard';
import { AssistanceDialog } from './EmergencyRequestLauncher';
import { ShelterRequestDialog } from './ShelterRequestDialog';

type SearchArea = { text: string } | { point: Coordinates; label: string };

export function PublicCampSearch({ onBack }: { onBack: () => void }) {
  const [query, setQuery] = useState('');
  const [area, setArea] = useState<SearchArea | null>(null);
  const [camps, setCamps] = useState<ReliefCamp[]>([]);
  const [places, setPlaces] = useState<GeocodeResult[]>([]);
  const [busy, setBusy] = useState(false);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState('');
  const [shelter, setShelter] = useState<ReliefCamp | null>(null);
  const [rescue, setRescue] = useState<ReliefCamp | null>(null);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (!area) return;
    let controller: AbortController;
    const refresh = async () => {
      controller?.abort();
      const { signal } = (controller = new AbortController());
      setBusy(true);
      setError('');
      try {
        const result = 'point' in area
          ? await getNearbyCamps(area.point, 25, {}, signal)
          : await searchVerifiedCamps(area.text, signal);
        if (signal.aborted) return;
        setCamps(result.data);
        if ('text' in area && !result.data.length && area.text.length >= 3) {
          const locations = await geocodePlace(area.text, signal);
          if (!signal.aborted) setPlaces(locations.data);
        } else {
          setPlaces([]);
        }
      } catch (cause) {
        if (!signal.aborted) setError(cause instanceof Error ? cause.message : 'Camp search is unavailable.');
      } finally {
        if (!signal.aborted) setBusy(false);
      }
    };
    setCamps([]);
    setPlaces([]);
    void refresh();
    const stop = observeUpdates(['camp_updated'], () => void refresh());
    return () => {
      controller.abort();
      stop();
    };
  }, [area]);

  const search = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const text = query.trim();
    if (text) setArea({ text });
  };

  const useLocation = () => {
    if (!navigator.geolocation) {
      setError('Location is unavailable. Search by place or camp name.');
      return;
    }
    setLocating(true);
    setError('');
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      if (!mounted.current) return;
      setArea({ point: coords, label: 'your location' });
      setLocating(false);
    }, () => {
      if (!mounted.current) return;
      setLocating(false);
      setError('Could not access your location. Search by place or camp name.');
    }, { timeout: 10000, maximumAge: 30000 });
  };

  return (
    <main className="public-camp-search">
      <button type="button" className="phase04-secondary-button" onClick={onBack}><ArrowLeft aria-hidden="true" /> Home</button>
      <h1>Find nearby shelter</h1>
      <p>Search for verified relief camps. You can request shelter without signing in.</p>
      <form className="public-camp-search-form" onSubmit={search}>
        <label htmlFor="camp-place">Place or camp name</label>
        <div>
          <input id="camp-place" type="search" value={query} maxLength={100} required onChange={(event) => setQuery(event.target.value)} />
          <button className="phase04-primary-button" type="submit" disabled={busy || locating}><Search aria-hidden="true" /> Search</button>
          <button className="phase04-secondary-button" type="button" onClick={useLocation} disabled={locating}>
            <LocateFixed aria-hidden="true" /> {locating ? 'Getting location…' : 'Use my location'}
          </button>
        </div>
      </form>
      {error && <p className="phase04-error" role="alert">{error}</p>}
      {busy && <p role="status">Checking camps…</p>}
      {places.length > 0 && (
        <ul className="phase04-address-results" aria-label="Matching places">
          {places.map((place) => <li key={`${place.label}${place.latitude}${place.longitude}`}>
            <button type="button" onClick={() => setArea({ point: place, label: place.label })}>{place.label}</button>
          </li>)}
        </ul>
      )}
      {area && !busy && !error && places.length === 0 && camps.length === 0 && (
        <p className="phase04-empty">No verified open camps matched this search. Try another place or camp name.</p>
      )}
      {camps.length > 0 && (
        <section aria-label="Verified relief camps">
          <h2>{area && 'point' in area ? `Verified camps within 25 km of ${area.label}` : 'Verified relief camps'}</h2>
          <div className="public-camp-results">
            {camps.map((camp) => <ReliefCampCard key={camp.campId} camp={camp} onShelter={() => setShelter(camp)} onRescue={() => setRescue(camp)} />)}
          </div>
        </section>
      )}
      {shelter && <ShelterRequestDialog open onOpenChange={(open) => { if (!open) setShelter(null); }} campId={shelter._id} campName={shelter.name} />}
      {rescue && <AssistanceDialog request={{ category: 'other', camp: rescue, location: area && 'point' in area ? area.point : undefined }} onClose={() => setRescue(null)} />}
    </main>
  );
}

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import L from 'leaflet';
import { MarkerClusterGroup } from 'leaflet.markercluster';
import 'leaflet/dist/leaflet.css';
import 'leaflet.markercluster/dist/MarkerCluster.Default.css';
import {
  AlertTriangle,
  ArrowLeft,
  Activity,
  Building2,
  CarFront,
  ChevronDown,
  LocateFixed,
  Footprints,
  MapPin,
  Maximize2,
  Minimize2,
  Moon,
  Navigation,
  Crosshair,
  Phone,
  RefreshCw,
  Search,
  ShieldCheck,
  StopCircle,
  Sun,
  X,
} from 'lucide-react';
import { useAuth } from './AuthContext';
import { AssistanceDialog, type AssistanceRequest } from './EmergencyRequestLauncher';
import { ReliefCampCard } from './ReliefCampCard';
import { requestEnvelope } from '../services/emergencyRequestApi';
import { CAMP_ALLOCATIONS, CAMP_RADII, allocationLabels, geocodePlace, getManagedCamps, getNearbyCamps, readableDistance, type CampResource, type Coordinates, type GeocodeResult, type ReliefCamp } from '../services/campApi';
import { observeUpdates } from '../services/liveUpdates';
import { ShelterRequestDialog } from './ShelterRequestDialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './ui/tabs';

interface EmergencyFacility {
  id: string;
  name: string | null;
  category: 'hospital' | 'police' | 'fire' | 'pharmacy' | 'osm-shelter';
  latitude: number;
  longitude: number;
  distanceMeters: number;
  address: string | null;
  phone: string | null;
}

interface Position {
  latitude: number;
  longitude: number;
  accuracy?: number;
  source: 'gps' | 'address' | 'pin';
}

type RouteProfile = 'driving' | 'walking';

interface RouteResult {
  profile: RouteProfile;
  distanceMeters: number;
  durationSeconds: number;
  geometry: { type: 'LineString'; coordinates: number[][] };
  provider: string;
  sourceUrl: string;
  disasterSafe: false;
  notice: string;
  generatedAt: string;
}

interface CampManagementDraft {
  name: string;
  address: string;
  operationalStatus: ReliefCamp['operationalStatus'];
  verificationStatus: ReliefCamp['verificationStatus'];
  total: string;
  occupied: string;
  expectedLastUpdated: string;
  allocationEdits: Partial<Record<typeof CAMP_ALLOCATIONS[number], string>>;
  food: CampResource['status'];
  foodQuantity: string;
  water: CampResource['status'];
  waterQuantity: string;
  medicine: CampResource['status'];
  medicineQuantity: string;
  shelter: CampResource['status'];
  shelterQuantity: string;
  foodUnit: string;
  waterUnit: string;
  medicineUnit: string;
  shelterUnit: string;
  foodDailyUse: string;
  waterDailyUse: string;
  waterStorage: string;
  powerStatus: CampResource['status'];
  backupHours: string;
}

interface LiveMapExplorerProps {
  embedded?: boolean;
  showManagement?: boolean;
  onBack?: () => void;
  theme?: 'light' | 'dark';
  onToggleTheme?: () => void;
}

const DEFAULT_MAP_CENTER: L.LatLngExpression = [20.5937, 78.9629];

const facilityLabels: Record<EmergencyFacility['category'], string> = {
  hospital: 'Hospital', police: 'Police station', fire: 'Fire station', pharmacy: 'Pharmacy', 'osm-shelter': 'Mapped shelter',
};

const facilityName = (facility: EmergencyFacility) => facility.name?.trim() || facilityLabels[facility.category];

const facilityAssistanceCategory = (category: EmergencyFacility['category']) => {
  if (category === 'hospital' || category === 'pharmacy') return 'medical';
  return category === 'osm-shelter' ? 'shelter' : 'other';
};

const campCoordinates = (camp: ReliefCamp): Coordinates => {
  const [longitude, latitude] = camp.location.coordinates;
  return { latitude, longitude };
};

const popupContent = (title: string, lines: string[]) => {
  const container = document.createElement('div');
  const heading = document.createElement('strong');
  heading.textContent = title;
  container.appendChild(heading);
  for (const line of lines) {
    const paragraph = document.createElement('p');
    paragraph.textContent = line;
    container.appendChild(paragraph);
  }
  return container;
};

const markerIcon = (kind: 'camp' | EmergencyFacility['category'], selected = false) =>
  L.divIcon({
    className: `phase04-marker phase04-marker-${kind}${selected ? ' is-selected' : ''}`,
    html: '<span aria-hidden="true"></span>',
    iconSize: [26, 26],
    iconAnchor: [13, 13],
  });

const fetchJson = <T,>(url: string, signal?: AbortSignal, init: RequestInit = {}) =>
  requestEnvelope<T>(url, { ...init, signal });

const campManagementDraft = (camp: ReliefCamp): CampManagementDraft => ({
  name: camp.name,
  address: camp.address,
  operationalStatus: camp.operationalStatus,
  verificationStatus: camp.verificationStatus,
  total: String(camp.capacity.total),
  occupied: String(camp.capacity.total - camp.capacity.available - (camp.capacity.reserved || 0)),
  expectedLastUpdated: camp.lastUpdated,
  allocationEdits: {},
  food: camp.resources.food.status,
  foodQuantity: camp.resources.food.quantity === null ? '' : String(camp.resources.food.quantity),
  water: camp.resources.water.status,
  waterQuantity: camp.resources.water.quantity === null ? '' : String(camp.resources.water.quantity),
  medicine: camp.resources.medicine.status,
  medicineQuantity: camp.resources.medicine.quantity === null ? '' : String(camp.resources.medicine.quantity),
  shelter: camp.resources.shelter.status,
  shelterQuantity: camp.resources.shelter.quantity === null ? '' : String(camp.resources.shelter.quantity),
  foodUnit: camp.resources.food.unit || '',
  waterUnit: camp.resources.water.unit || '',
  medicineUnit: camp.resources.medicine.unit || '',
  shelterUnit: camp.resources.shelter.unit || '',
  foodDailyUse: camp.resources.food.dailyUse?.toString() || '',
  waterDailyUse: camp.resources.water.dailyUse?.toString() || '',
  waterStorage: camp.resources.water.storageCapacity?.toString() || '',
  powerStatus: camp.power?.status || 'unknown',
  backupHours: camp.power?.backupHours?.toString() || '',
});

const parseOperationalStatus = (value: string): ReliefCamp['operationalStatus'] => {
  if (value === 'open' || value === 'closed') return value;
  return 'unknown';
};

const parseVerificationStatus = (value: string): ReliefCamp['verificationStatus'] => {
  if (value === 'pending' || value === 'verified' || value === 'rejected') return value;
  return 'unverified';
};

const parseResourceStatus = (value: string): CampResource['status'] => {
  if (value === 'available' || value === 'limited' || value === 'unavailable') return value;
  return 'unknown';
};

export const LiveMapExplorer: React.FC<LiveMapExplorerProps> = ({
  embedded = false,
  showManagement = false,
  onBack,
  theme = 'light',
  onToggleTheme,
}) => {
  const { isAuthenticated, userRole } = useAuth();
  const reduceMotion = useReducedMotion();
  const canManageCamps = showManagement && isAuthenticated && (userRole === 'government' || userRole === 'rescue-center');
  const [resultsTab, setResultsTab] = useState('camps');
  const [expandedMap, setExpandedMap] = useState(false);
  const [position, setPosition] = useState<Position | null>(null);
  const positionRef = useRef<Position | null>(null);
  const [tracking, setTracking] = useState(false);
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState('');
  const [campError, setCampError] = useState('');
  const [campStale, setCampStale] = useState(false);
  const [campUpdatedAt, setCampUpdatedAt] = useState('');
  const [campQueryCompleted, setCampQueryCompleted] = useState(false);
  const [camps, setCamps] = useState<ReliefCamp[]>([]);
  const [facilities, setFacilities] = useState<EmergencyFacility[]>([]);
  const [facilitiesError, setFacilitiesError] = useState('');
  const [facilitiesQueryCompleted, setFacilitiesQueryCompleted] = useState(false);
  const [facilitiesUpdatedAt, setFacilitiesUpdatedAt] = useState('');
  const [facilitiesStale, setFacilitiesStale] = useState(false);
  const [selectedCamp, setSelectedCamp] = useState<ReliefCamp | null>(null);
  const [selectedFacility, setSelectedFacility] = useState<EmergencyFacility | null>(null);
  const [emergencyRequest, setEmergencyRequest] = useState<AssistanceRequest | null>(null);
  const [pickingLocation, setPickingLocation] = useState(false);
  const [shelterRequestCamp, setShelterRequestCamp] = useState<ReliefCamp | null>(null);
  const [radiusKm, setRadiusKm] = useState(10);
  const [resourceFilters, setResourceFilters] = useState<Record<string, string>>({});
  const [serviceFilters, setServiceFilters] = useState<Record<string, boolean>>({});
  const [addressQuery, setAddressQuery] = useState('');
  const [addressResults, setAddressResults] = useState<GeocodeResult[]>([]);
  const [searchingAddress, setSearchingAddress] = useState(false);
  const [routeProfile, setRouteProfile] = useState<RouteProfile>('driving');
  const [routeResult, setRouteResult] = useState<RouteResult | null>(null);
  const [routeError, setRouteError] = useState('');
  const [loadingRoute, setLoadingRoute] = useState(false);
  const [loadingCamps, setLoadingCamps] = useState(false);
  const [loadingFacilities, setLoadingFacilities] = useState(false);
  const [managedCamps, setManagedCamps] = useState<ReliefCamp[]>([]);
  const [managementDrafts, setManagementDrafts] = useState<Record<string, CampManagementDraft>>({});
  const [managementError, setManagementError] = useState('');
  const [managementMessage, setManagementMessage] = useState('');
  const [loadingManagedCamps, setLoadingManagedCamps] = useState(false);
  const [savingCamp, setSavingCamp] = useState(false);
  const [newCamp, setNewCamp] = useState({
    name: '',
    address: '',
    latitude: '',
    longitude: '',
    total: '',
    phone: '',
  });
  const mapElementRef = useRef<HTMLDivElement>(null);
  const routePanelRef = useRef<HTMLElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const campMarkersRef = useRef(new Map<string, L.Marker>());
  const facilityMarkersRef = useRef(new Map<string, L.Marker>());
  const facilityDetailsRef = useRef<HTMLElement>(null);
  const addressAbortRef = useRef<AbortController | null>(null);
  const campClusterRef = useRef<MarkerClusterGroup | null>(null);
  const serviceClusterRef = useRef<MarkerClusterGroup | null>(null);
  const userMarkerRef = useRef<L.CircleMarker | null>(null);
  const accuracyCircleRef = useRef<L.Circle | null>(null);
  const routeLayerRef = useRef<L.FeatureGroup | null>(null);
  const gpsWatchRef = useRef<number | null>(null);
  const lastNearbyQueryRef = useRef<Position | null>(null);
  const campsAbortRef = useRef<AbortController | null>(null);
  const managedAbortRef = useRef<AbortController | null>(null);
  const boundsAbortRef = useRef<AbortController | null>(null);
  const facilitiesAbortRef = useRef<AbortController | null>(null);
  const routeAbortRef = useRef<AbortController | null>(null);
  const boundsTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const resourceFiltersRef = useRef(resourceFilters);
  const destinationRef = useRef<Coordinates | null>(null);
  const campsRef = useRef<ReliefCamp[]>([]);
  const refreshForMapRef = useRef<() => void>(() => undefined);
  const refreshManagedRef = useRef<() => void>(() => undefined);
  const suppressBoundsOnceRef = useRef(false);
  const loadNearbyRef = useRef<(point: Position, selectedRadius?: number) => Promise<void>>(async () => undefined);
  const loadFacilitiesRef = useRef<(point: Position, selectedRadius?: number) => Promise<void>>(async () => undefined);
  const routeProfileRef = useRef(routeProfile);
  const routeWasRequestedRef = useRef(false);

  const clearRoute = useCallback(() => {
    routeAbortRef.current?.abort();
    routeWasRequestedRef.current = false;
    setRouteResult(null);
    setRouteError('');
    setLoadingRoute(false);
  }, []);

  const loadRoute = useCallback(async (origin: Coordinates, destination: Coordinates, profile: RouteProfile) => {
    routeAbortRef.current?.abort();
    const controller = new AbortController();
    routeAbortRef.current = controller;
    routeWasRequestedRef.current = true;
    routeProfileRef.current = profile;
    setRouteProfile(profile);
    setRouteError('');
    setRouteResult(null);
    setLoadingRoute(true);
    const params = new URLSearchParams({
      originLat: String(origin.latitude),
      originLng: String(origin.longitude),
      destinationLat: String(destination.latitude),
      destinationLng: String(destination.longitude),
      profile,
    });
    try {
      const response = await fetchJson<RouteResult>(`/api/routes?${params}`, controller.signal);
      if (!controller.signal.aborted) setRouteResult(response.data);
    } catch (error) {
      if (!controller.signal.aborted) setRouteError(error instanceof Error ? error.message : 'Directions are unavailable.');
    } finally {
      if (!controller.signal.aborted) setLoadingRoute(false);
    }
  }, []);

  useEffect(() => {
    destinationRef.current = selectedFacility ?? (selectedCamp ? campCoordinates(selectedCamp) : null);
    if (!destinationRef.current && routeWasRequestedRef.current) clearRoute();
  }, [clearRoute, selectedCamp, selectedFacility]);

  const selectFacility = useCallback((facility: EmergencyFacility, fromList = true) => {
    clearRoute();
    setSelectedCamp(null);
    setSelectedFacility(facility);
    setResultsTab('services');
    destinationRef.current = facility;
    mapRef.current?.panInside([facility.latitude, facility.longitude], { animate: false });
    if (positionRef.current) void loadRoute(positionRef.current, facility, routeProfileRef.current);
    if (fromList) {
      window.requestAnimationFrame(() => {
        facilityDetailsRef.current?.focus({ preventScroll: true });
        facilityDetailsRef.current?.scrollIntoView({ block: 'nearest' });
      });
    }
  }, [clearRoute, loadRoute]);

  const selectCamp = useCallback((camp: ReliefCamp, showPopup = true) => {
    clearRoute();
    setSelectedFacility(null);
    setSelectedCamp(camp);
    setResultsTab('camps');
    const destination = campCoordinates(camp);
    destinationRef.current = destination;
    const marker = campMarkersRef.current.get(camp.campId);
    if (positionRef.current) {
      mapRef.current?.closePopup();
      void loadRoute(positionRef.current, destination, routeProfileRef.current);
    } else if (showPopup && marker) {
      campClusterRef.current?.zoomToShowLayer(marker, () => marker.openPopup());
    }
  }, [clearRoute, loadRoute]);

  const fitRoute = useCallback(() => {
    const map = mapRef.current;
    const bounds = routeLayerRef.current?.getBounds();
    if (!map || !bounds?.isValid()) return;
    for (const point of [positionRef.current, destinationRef.current]) {
      if (point) bounds.extend([point.latitude, point.longitude]);
    }
    map.fitBounds(bounds, { padding: [44, 44], maxZoom: 17, animate: !reduceMotion });
  }, [reduceMotion]);

  useEffect(() => {
    campsRef.current = camps;
  }, [camps]);

  resourceFiltersRef.current = resourceFilters;

  const loadNearby = useCallback(async (point: Position, selectedRadius = radiusKm) => {
    boundsAbortRef.current?.abort();
    campsAbortRef.current?.abort();
    const controller = new AbortController();
    campsAbortRef.current = controller;
    lastNearbyQueryRef.current = point;
    setLoadingCamps(true);
    setCampError('');
    try {
      const response = await getNearbyCamps(point, selectedRadius, resourceFilters, controller.signal);
      if (controller.signal.aborted) return;
      setCamps(response.data);
      setCampQueryCompleted(true);
      setCampUpdatedAt(response.meta?.fetchedAt || '');
      setCampStale(false);
      setSelectedCamp((previous) =>
        previous && response.data.some((camp) => camp.campId === previous.campId)
          ? response.data.find((camp) => camp.campId === previous.campId) || previous
          : null
      );
    } catch (error) {
      if (controller.signal.aborted) return;
      setCampError(error instanceof Error ? error.message : 'Unable to load verified camps');
      setCampStale(campsRef.current.length > 0);
    } finally {
      if (!controller.signal.aborted) setLoadingCamps(false);
    }
  }, [radiusKm, resourceFilters]);

  const loadFacilities = useCallback(async (point: Position, selectedRadius = radiusKm) => {
    facilitiesAbortRef.current?.abort();
    const controller = new AbortController();
    facilitiesAbortRef.current = controller;
    setLoadingFacilities(true);
    setFacilitiesError('');
    try {
      const params = new URLSearchParams({
        lat: String(point.latitude),
        lng: String(point.longitude),
        radius: String(selectedRadius),
      });
      const response = await fetchJson<EmergencyFacility[]>(
        `/api/emergency-services/nearby?${params}`,
        controller.signal
      );
      setFacilities(response.data);
      setFacilitiesQueryCompleted(true);
      setFacilitiesUpdatedAt(response.meta?.fetchedAt || '');
      setFacilitiesStale(Boolean(response.meta?.stale));
    } catch (error) {
      if (!controller.signal.aborted) {
        setFacilities([]);
        setFacilitiesUpdatedAt('');
        setFacilitiesStale(false);
        setFacilitiesQueryCompleted(true);
        setFacilitiesError(error instanceof Error ? error.message : 'Nearby service search unavailable');
      }
    } finally {
      if (!controller.signal.aborted) setLoadingFacilities(false);
    }
  }, [radiusKm]);

  loadNearbyRef.current = loadNearby;
  loadFacilitiesRef.current = loadFacilities;

  const loadManagedCamps = useCallback(async () => {
    if (!canManageCamps) return;
    managedAbortRef.current?.abort();
    const controller = new AbortController();
    managedAbortRef.current = controller;
    setLoadingManagedCamps(true);
    setManagementError('');
    try {
      const response = await getManagedCamps(controller.signal);
      if (controller.signal.aborted) return;
      setManagedCamps(response.data);
    } catch (error) {
      if (!controller.signal.aborted) {
        setManagementError(error instanceof Error ? error.message : 'Unable to load managed camps');
      }
    } finally {
      if (!controller.signal.aborted) setLoadingManagedCamps(false);
    }
  }, [canManageCamps]);

  refreshManagedRef.current = () => { void loadManagedCamps(); };

  useEffect(() => {
    if (!canManageCamps) return;
    void loadManagedCamps();
    return () => managedAbortRef.current?.abort();
  }, [canManageCamps, loadManagedCamps]);

  const createCamp = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSavingCamp(true);
    setManagementError('');
    setManagementMessage('');
    try {
      const response = await fetchJson<ReliefCamp>('/api/camps', undefined, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: newCamp.name.trim(),
          address: newCamp.address.trim(),
          location: {
            type: 'Point',
            coordinates: [Number(newCamp.longitude), Number(newCamp.latitude)],
          },
          contact: { phone: newCamp.phone.trim() },
          capacity: { total: Number(newCamp.total) },
        }),
      });
      setManagementMessage('Camp created. It remains hidden from public results until an administrator verifies it.');
      setNewCamp({
        name: '',
        address: '',
        latitude: '',
        longitude: '',
        total: '',
        phone: '',
      });
      setManagedCamps((current) => [
        response.data,
        ...current.filter((camp) => camp.campId !== response.data.campId),
      ]);
      void loadManagedCamps();
      refreshForMapRef.current();
    } catch (error) {
      setManagementError(error instanceof Error ? error.message : 'Unable to create camp');
    } finally {
      setSavingCamp(false);
    }
  };

  const saveManagedCamp = async (campId: string) => {
    const draft = managementDrafts[campId];
    if (!draft) return;
    if (!draft.total.trim() || !draft.occupied.trim()) {
      setManagementError('Enter total capacity and the occupied bed count before saving.');
      return;
    }
    const allocationEntries = Object.entries(draft.allocationEdits);
    if (allocationEntries.some(([, value]) => value.trim() === '' || !Number.isSafeInteger(Number(value)) || Number(value) < 0)) {
      setManagementError('Enter a non-negative whole number for each edited allocation.');
      return;
    }
    setSavingCamp(true);
    setManagementError('');
    setManagementMessage('');
    try {
      const nullableNumber = (value: string) => value === '' ? null : Number(value);
      const updates: Record<string, unknown> = {
        name: draft.name,
        address: draft.address,
        operationalStatus: draft.operationalStatus,
        expectedLastUpdated: draft.expectedLastUpdated,
        capacity: { total: Number(draft.total), occupied: Number(draft.occupied) },
        resources: {
          food: { status: draft.food, quantity: nullableNumber(draft.foodQuantity), unit: draft.foodUnit, dailyUse: nullableNumber(draft.foodDailyUse) },
          water: { status: draft.water, quantity: nullableNumber(draft.waterQuantity), unit: draft.waterUnit, dailyUse: nullableNumber(draft.waterDailyUse), storageCapacity: nullableNumber(draft.waterStorage) },
          medicine: { status: draft.medicine, quantity: nullableNumber(draft.medicineQuantity), unit: draft.medicineUnit },
          shelter: { status: draft.shelter, quantity: nullableNumber(draft.shelterQuantity), unit: draft.shelterUnit },
        },
        power: { status: draft.powerStatus, backupHours: nullableNumber(draft.backupHours) },
      };
      if (allocationEntries.length) {
        updates.admissionAllocations = Object.fromEntries(allocationEntries.map(([key, value]) => [key, Number(value)]));
      }
      if (userRole === 'government') updates.verificationStatus = draft.verificationStatus;
      await fetchJson<ReliefCamp>(`/api/camps/${encodeURIComponent(campId)}`, undefined, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updates),
      });
      setManagementDrafts((current) => {
        const next = { ...current };
        delete next[campId];
        return next;
      });
      setManagementMessage('Camp details and reported resources were saved.');
      await loadManagedCamps();
      refreshForMapRef.current();
    } catch (error) {
      setManagementError(error instanceof Error ? error.message : 'Unable to update camp');
    } finally {
      setSavingCamp(false);
    }
  };

  const loadBounds = useCallback(async (map: L.Map) => {
    if (map.getZoom() < 8 || positionRef.current) return;
    boundsAbortRef.current?.abort();
    const controller = new AbortController();
    boundsAbortRef.current = controller;
    setLoadingCamps(true);
    setCampError('');
    const bounds = map.getBounds();
    const params = new URLSearchParams({
      west: String(bounds.getWest()),
      south: String(bounds.getSouth()),
      east: String(bounds.getEast()),
      north: String(bounds.getNorth()),
      limit: '100',
    });
    Object.entries(resourceFiltersRef.current).forEach(([key, value]) => { if (value) params.set(key, value); });
    try {
      const response = await fetchJson<ReliefCamp[]>(`/api/camps/bounds?${params}`, controller.signal);
      if (controller.signal.aborted) return;
      setCamps(response.data);
      setSelectedCamp((previous) => response.data.find((camp) => previous?.campId === camp.campId) ?? null);
      setCampQueryCompleted(true);
      setCampUpdatedAt(response.meta?.fetchedAt || '');
      setCampStale(false);
    } catch (error) {
      if (!controller.signal.aborted) {
        setCampError(error instanceof Error ? error.message : 'Unable to load camps in this map area');
        setCampStale(campsRef.current.length > 0);
      }
    } finally {
      if (!controller.signal.aborted) setLoadingCamps(false);
    }
  }, []);

  refreshForMapRef.current = () => {
    if (positionRef.current) {
      void loadNearby(positionRef.current);
    } else if (mapRef.current) {
      void loadBounds(mapRef.current);
    }
  };

  useEffect(() => {
    if (!mapElementRef.current || mapRef.current) return;
    const animateMap = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const map = L.map(mapElementRef.current, {
      zoomControl: true,
      attributionControl: true,
      scrollWheelZoom: true,
      zoomAnimation: animateMap,
      fadeAnimation: animateMap,
    }).setView(DEFAULT_MAP_CENTER, 5);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
    }).addTo(map);

    const campCluster = new MarkerClusterGroup({
      chunkedLoading: true,
      maxClusterRadius: 50,
      showCoverageOnHover: false,
      animate: animateMap,
    });
    const serviceCluster = new MarkerClusterGroup({
      chunkedLoading: true,
      maxClusterRadius: 55,
      showCoverageOnHover: false,
      animate: animateMap,
    });
    campCluster.addTo(map);
    serviceCluster.addTo(map);
    mapRef.current = map;
    campClusterRef.current = campCluster;
    serviceClusterRef.current = serviceCluster;

    const handleMoveEnd = () => {
      if (suppressBoundsOnceRef.current) {
        suppressBoundsOnceRef.current = false;
        return;
      }
      if (boundsTimeoutRef.current) clearTimeout(boundsTimeoutRef.current);
      boundsTimeoutRef.current = setTimeout(() => {
        if (map.getZoom() >= 8) void loadBounds(map);
      }, 350);
    };
    map.on('moveend', handleMoveEnd);
    const resizeObserver = new ResizeObserver(() => map.invalidateSize({ pan: false, debounceMoveend: true }));
    resizeObserver.observe(mapElementRef.current);

    return () => {
      resizeObserver.disconnect();
      map.off('moveend', handleMoveEnd);
      if (boundsTimeoutRef.current) clearTimeout(boundsTimeoutRef.current);
      campsAbortRef.current?.abort();
      boundsAbortRef.current?.abort();
      facilitiesAbortRef.current?.abort();
      routeAbortRef.current?.abort();
      addressAbortRef.current?.abort();
      if (gpsWatchRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(gpsWatchRef.current);
        gpsWatchRef.current = null;
      }
      map.remove();
      mapRef.current = null;
      campClusterRef.current = null;
      serviceClusterRef.current = null;
      userMarkerRef.current = null;
      accuracyCircleRef.current = null;
      routeLayerRef.current = null;
    };
  }, [loadBounds]);

  useEffect(() => {
    const cluster = campClusterRef.current;
    if (!cluster) return;
    cluster.clearLayers();
    campMarkersRef.current.clear();
    const markers = camps.map((camp) => {
      const [longitude, latitude] = camp.location.coordinates;
      const marker = L.marker([latitude, longitude], { icon: markerIcon('camp'), title: camp.name });
      campMarkersRef.current.set(camp.campId, marker);
      marker.bindPopup(popupContent(camp.name, [
        'Verified relief camp',
        `Availability: ${camp.capacity.available} of ${camp.capacity.total} beds reported`,
        camp.address,
        readableDistance(camp.distanceMeters) || 'Distance not available',
      ]));
      marker.on('click', () => selectCamp(camp, false));
      return marker;
    });
    cluster.addLayers(markers);
  }, [camps, selectCamp]);

  useEffect(() => {
    for (const [campId, marker] of campMarkersRef.current) {
      const selected = campId === selectedCamp?.campId;
      marker.setIcon(markerIcon('camp', selected));
      marker.setZIndexOffset(selected ? 500 : 0);
    }
  }, [camps, selectedCamp?.campId]);

  useEffect(() => {
    const cluster = serviceClusterRef.current;
    if (!cluster) return;
    cluster.clearLayers();
    facilityMarkersRef.current.clear();
    const markers = facilities.filter(({ category }) => serviceFilters[category] !== false).map((facility) => {
      const marker = L.marker(
        [facility.latitude, facility.longitude],
        { icon: markerIcon(facility.category), title: facilityName(facility) }
      );
      marker.bindPopup(popupContent(facilityName(facility), [
        facilityLabels[facility.category],
        readableDistance(facility.distanceMeters),
        'Call ahead to confirm availability.',
      ]));
      marker.on('click', () => selectFacility(facility, false));
      facilityMarkersRef.current.set(facility.id, marker);
      return marker;
    });
    cluster.addLayers(markers);
  }, [facilities, selectFacility, serviceFilters]);

  useEffect(() => {
    for (const facility of facilities) {
      const marker = facilityMarkersRef.current.get(facility.id);
      const selected = facility.id === selectedFacility?.id;
      marker?.setIcon(markerIcon(facility.category, selected));
      marker?.setZIndexOffset(selected ? 400 : 0);
    }
  }, [facilities, selectedFacility?.id, serviceFilters]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !position) return;
    const latLng: L.LatLngExpression = [position.latitude, position.longitude];
    if (!userMarkerRef.current) {
      userMarkerRef.current = L.circleMarker(latLng, {
        radius: 8,
        color: '#ffffff',
        weight: 3,
        fillColor: '#2563eb',
        fillOpacity: 1,
      }).bindPopup(position.source === 'gps' ? 'Your device location' : 'Selected address');
      userMarkerRef.current.addTo(map);
    } else {
      userMarkerRef.current.setLatLng(latLng);
      userMarkerRef.current.setPopupContent(position.source === 'gps' ? 'Your device location' : 'Selected address');
    }
    if (position.source === 'gps' && Number.isFinite(position.accuracy)) {
      if (!accuracyCircleRef.current) {
        accuracyCircleRef.current = L.circle(latLng, {
          radius: position.accuracy,
          color: '#1d4ed8',
          weight: 1,
          fillColor: '#60a5fa',
          fillOpacity: 0.14,
        }).addTo(map);
      } else {
        accuracyCircleRef.current.setLatLng(latLng).setRadius(position.accuracy || 0);
      }
    } else if (accuracyCircleRef.current) {
      accuracyCircleRef.current.remove();
      accuracyCircleRef.current = null;
    }
  }, [position]);

  useEffect(() => {
    const map = mapRef.current;
    if (routeLayerRef.current) routeLayerRef.current.remove();
    routeLayerRef.current = null;
    if (map && routeResult) {
      const geometry = routeResult.geometry as GeoJSON.GeoJsonObject;
      const outline = L.geoJSON(geometry, { style: { color: '#fff', weight: 9, opacity: 0.98, interactive: false } });
      const line = L.geoJSON(geometry, { style: { color: '#1557d6', weight: 5, interactive: false,
        className: 'relief-route-line', dashArray: routeResult.profile === 'walking' ? '7 9' : undefined } });
      routeLayerRef.current = L.featureGroup([outline, line]).addTo(map);
      userMarkerRef.current?.bringToFront();
      fitRoute();
    }
  }, [routeResult, fitRoute]);

  const applyPosition = useCallback((next: Position, recenter: boolean) => {
    const previous = positionRef.current;
    positionRef.current = next;
    setPosition(next);
    setLocationError('');

    if (recenter && mapRef.current) {
      const map = mapRef.current;
      const target = L.latLng(next.latitude, next.longitude);
      const targetZoom = 14;
      if (map.getCenter().distanceTo(target) > 1 || map.getZoom() !== targetZoom) {
        suppressBoundsOnceRef.current = true;
        map.once('moveend', () => { suppressBoundsOnceRef.current = false; });
        map.setView(target, targetZoom, { animate: !reduceMotion });
      }
    }

    const lastQuery = lastNearbyQueryRef.current;
    const movedMeters = lastQuery
      ? L.latLng(lastQuery.latitude, lastQuery.longitude)
        .distanceTo(L.latLng(next.latitude, next.longitude))
      : Number.POSITIVE_INFINITY;
    if (recenter || movedMeters >= 100 || !lastQuery) {
      void loadNearbyRef.current(next);
      void loadFacilitiesRef.current(next);
    }

    const originChanged = previous && (previous.latitude !== next.latitude || previous.longitude !== next.longitude);
    if (destinationRef.current && (!previous || (originChanged && (recenter || movedMeters >= 100) && routeWasRequestedRef.current))) {
      void loadRoute(next, destinationRef.current, routeProfileRef.current);
    }
  }, [loadRoute, reduceMotion]);

  const handleLocationFailure = useCallback((error: GeolocationPositionError) => {
    if (!mapRef.current) return;
    setLocating(false);
    setLocationError(error.code === error.PERMISSION_DENIED
      ? 'Location permission was denied. Search for an address or use a map location instead.'
      : error.code === error.TIMEOUT
        ? 'Location request timed out. Try again or search for an address.'
        : 'Your device location is unavailable. Try again or search for an address.');
  }, []);

  const useMyLocation = useCallback(() => {
    if (!navigator.geolocation) {
      setLocationError('This browser does not support GPS. Search for an address instead.');
      return;
    }
    setLocating(true);
    setLocationError('');
    navigator.geolocation.getCurrentPosition(
      (result) => {
        if (!mapRef.current) return;
        setLocating(false);
        applyPosition({
          latitude: result.coords.latitude,
          longitude: result.coords.longitude,
          accuracy: result.coords.accuracy,
          source: 'gps',
        }, true);
      },
      handleLocationFailure,
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 }
    );
  }, [applyPosition, handleLocationFailure]);

  const startTracking = useCallback(() => {
    if (!navigator.geolocation) {
      setLocationError('This browser does not support GPS tracking.');
      return;
    }
    if (gpsWatchRef.current !== null) return;
    setLocationError('');
    gpsWatchRef.current = navigator.geolocation.watchPosition(
      (result) => {
        if (gpsWatchRef.current === null || !mapRef.current) return;
        applyPosition({
          latitude: result.coords.latitude,
          longitude: result.coords.longitude,
          accuracy: result.coords.accuracy,
          source: 'gps',
        }, positionRef.current?.source !== 'gps');
      },
      (error) => {
        if (gpsWatchRef.current === null) return;
        if (error.code === error.PERMISSION_DENIED) {
          navigator.geolocation.clearWatch(gpsWatchRef.current);
          gpsWatchRef.current = null;
          setTracking(false);
        }
        handleLocationFailure(error);
      },
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 5000 }
    );
    setTracking(true);
  }, [applyPosition, handleLocationFailure]);

  const stopTracking = useCallback(() => {
    if (gpsWatchRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(gpsWatchRef.current);
      gpsWatchRef.current = null;
    }
    setTracking(false);
  }, []);

  const searchAddress = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const query = addressQuery.trim();
    if (query.length < 3) {
      setLocationError('Enter at least 3 characters to search for a location.');
      return;
    }
    addressAbortRef.current?.abort();
    const controller = new AbortController();
    addressAbortRef.current = controller;
    setSearchingAddress(true);
    setLocationError('');
    try {
      const response = await geocodePlace(query, controller.signal);
      if (controller.signal.aborted) return;
      setAddressResults(response.data);
      if (!response.data.length) setLocationError('No matching address was found.');
    } catch (error) {
      if (controller.signal.aborted) return;
      setLocationError(error instanceof Error ? error.message : 'Address search is unavailable.');
      setAddressResults([]);
    } finally {
      if (!controller.signal.aborted) setSearchingAddress(false);
    }
  };

  const chooseAddress = (result: GeocodeResult) => {
    stopTracking();
    setPickingLocation(false);
    const next = {
      latitude: result.latitude,
      longitude: result.longitude,
      source: 'address' as const,
    };
    applyPosition(next, true);
    setAddressQuery(result.label);
    setAddressResults([]);
  };

  const visibleFacilities = facilities.filter((facility) => serviceFilters[facility.category] !== false)
    .sort((a, b) => a.distanceMeters - b.distanceMeters);

  useEffect(() => {
    const currentPosition = positionRef.current;
    if (!currentPosition) {
      if (mapRef.current) void loadBounds(mapRef.current);
      return;
    }
    void loadNearby(currentPosition);
  }, [loadBounds, loadNearby]);

  useEffect(() => {
    if (positionRef.current) void loadFacilities(positionRef.current);
  }, [loadFacilities]);

  useEffect(() => {
    const refresh = () => {
      refreshForMapRef.current();
      refreshManagedRef.current();
    };
    const stop = observeUpdates(['camp_updated'], refresh);
    const timer = window.setInterval(refresh, 45000);
    return () => { stop(); window.clearInterval(timer); };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!pickingLocation || !map) return;
    const choosePoint = ({ latlng }: L.LeafletMouseEvent) => {
      setPickingLocation(false);
      applyPosition({ latitude: latlng.lat, longitude: latlng.lng, source: 'pin' }, true);
    };
    map.on('click', choosePoint);
    return () => { map.off('click', choosePoint); };
  }, [applyPosition, pickingLocation]);

  const nearestHospital = visibleFacilities.find(({ category }) => category === 'hospital');
  const nearestService = nearestHospital ?? visibleFacilities[0];
  const alternatives = selectedFacility ? visibleFacilities.filter((facility) => (
    facility.id !== selectedFacility.id && facility.category === selectedFacility.category
  )).slice(0, 3) : [];

  const directions = (name: string, destination: Coordinates) => (
    <div className="relief-map-directions">
      <div className="relief-map-directions-modes" aria-label={`Travel mode to ${name}`}>
        {(['driving', 'walking'] as const).map((profile) => (
          <button key={profile} type="button" className="phase04-secondary-button"
            aria-pressed={routeProfile === profile && (loadingRoute || Boolean(routeResult))}
            disabled={!position} onClick={() => position && void loadRoute(position, destination, profile)}>
            {profile === 'driving' ? <CarFront aria-hidden="true" /> : <Footprints aria-hidden="true" />}
            {profile === 'driving' ? 'Driving route' : 'Walking route'}
          </button>
        ))}
      </div>
      {!position && <p>Set your starting location by searching for a place, using GPS, or picking a point on the map.</p>}
      {loadingRoute && <p role="status">Finding a route to {name}…</p>}
      {routeResult && <div className="relief-map-route-summary" role="status">
        <strong>{readableDistance(routeResult.distanceMeters)} · about {Math.max(1, Math.round(routeResult.durationSeconds / 60))} min</strong>
        <p>{routeResult.notice}</p>
        <a href={routeResult.sourceUrl} target="_blank" rel="noopener noreferrer">Directions by OSRM</a>
      </div>}
      {routeError && <div className="relief-map-route-summary" role="status">
        <p>{routeError}</p>
        {position && <a className="phase04-contact-link"
          href={`https://www.google.com/maps/dir/?${new URLSearchParams({ api: '1', origin: `${position.latitude},${position.longitude}`, destination: `${destination.latitude},${destination.longitude}`, travelmode: routeProfile })}`}
          target="_blank" rel="noopener noreferrer">Open directions in Google Maps</a>}
      </div>}
    </div>
  );

  const locateButton = (
    <button type="button" className="phase04-primary-button" onClick={() => { setPickingLocation(false); stopTracking(); useMyLocation(); }} disabled={locating}>
      <LocateFixed aria-hidden="true" /> {locating ? 'Getting location…' : 'Use my location'}
    </button>
  );
  const locationErrorMessage = locationError && (
    <p className="phase04-error" role="status"><AlertTriangle aria-hidden="true" />{locationError}</p>
  );
  const locationPrivacy = (
    <p className="phase04-privacy-note">
      This page holds your precise location while it is open. Nearby searches send coordinates to ResQ-Reach.
      Route requests send the endpoints to OSRM.
    </p>
  );
  const destinationName = selectedCamp?.name ?? (selectedFacility && facilityName(selectedFacility));
  const destination = selectedCamp ? campCoordinates(selectedCamp) : selectedFacility;
  const radiusSelector = (
    <label>
      Search radius
      <select value={radiusKm} onChange={(event) => setRadiusKm(Number(event.target.value))}>
        {CAMP_RADII.map((radius) => <option key={radius} value={radius}>{radius} km</option>)}
      </select>
    </label>
  );

  return (
    <section className={`phase04-map phase04-map-full${embedded ? ' phase04-map-embedded' : ''}${expandedMap ? ' is-map-expanded' : ''}`} aria-label="Live relief map">
        <motion.div
          className="relief-map-page"
          initial={reduceMotion ? false : { opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: reduceMotion ? 0 : 0.32, ease: [0.2, 0.65, 0.3, 1] }}
        >
          {!embedded && <header className="relief-map-heading">
            <div className="relief-map-heading-tools">
              {onBack && (
                <button type="button" className="relief-map-heading-button" onClick={onBack}>
                  <ArrowLeft aria-hidden="true" /> Back
                </button>
              )}
              {onToggleTheme && (
                <button
                  type="button"
                  className="relief-map-heading-button relief-map-theme"
                  onClick={onToggleTheme}
                  aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
                >
                  {theme === 'dark' ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}
                </button>
              )}
            </div>
            <h1>Live relief map</h1>
            <p>Find verified relief camps and nearby emergency services.</p>
          </header>}

          <div className="relief-map-workspace">
            <section className="relief-map-map-panel" aria-label="Map and location controls">
              <div className="relief-map-toolbar">
                <form className="phase04-address-search" onSubmit={searchAddress}>
                  <label className="relief-map-sr-only" htmlFor="phase04-address">Search for a place or address</label>
                  <div className="relief-map-search-field">
                    <Search aria-hidden="true" />
                    <input
                      id="phase04-address"
                      type="search"
                      value={addressQuery}
                      onChange={(event) => setAddressQuery(event.target.value)}
                      placeholder="Address or place"
                      maxLength={200}
                    />
                    <button type="submit" className="phase04-secondary-button" disabled={searchingAddress}>
                      {searchingAddress ? 'Searching…' : 'Search'}
                    </button>
                  </div>
                  {addressResults.length > 0 && (
                    <ul className="phase04-address-results" aria-label="Address search results">
                      {addressResults.map((result) => (
                        <li key={result.label + result.latitude + result.longitude}>
                          <button type="button" onClick={() => chooseAddress(result)}>{result.label}</button>
                        </li>
                      ))}
                    </ul>
                  )}
                </form>
                {locateButton}
              </div>
              {locationErrorMessage}
              {pickingLocation && <p className="relief-map-pick-note" role="status">Select a point on the map to search nearby.</p>}
              <div className="relief-map-stage">
                <div className={'phase04-map-canvas' + (pickingLocation ? ' is-picking-location' : '')} ref={mapElementRef}
                  role="region" aria-label="Interactive relief map" />
                <div className="relief-map-view-actions">
                  <button type="button" className="phase04-secondary-button" aria-pressed={expandedMap} onClick={() => setExpandedMap(!expandedMap)}>
                    {expandedMap ? <Minimize2 aria-hidden="true" /> : <Maximize2 aria-hidden="true" />}
                    {expandedMap ? 'Restore layout' : 'Expand map'}
                  </button>
                  {routeResult && <button type="button" className="phase04-secondary-button" onClick={fitRoute}>
                    <Navigation aria-hidden="true" /> Fit route
                  </button>}
                </div>
              </div>
              <div className="relief-map-status">
                <span role="status" className={tracking ? 'is-tracking' : undefined}>
                  <MapPin aria-hidden="true" />
                  {tracking ? 'Live tracking on' : position?.source === 'gps' ? 'GPS location set' : position?.source === 'pin' ? 'Map point selected' : position ? 'Search location set' : 'Location not set'}
                </span>
                <div className="relief-map-status-actions">
                  <button type="button" className="phase04-secondary-button" aria-pressed={pickingLocation} onClick={() => {
                    stopTracking();
                    setPickingLocation(!pickingLocation);
                  }}><Crosshair aria-hidden="true" /> Pick on map</button>
                  <button type="button" className="phase04-secondary-button" onClick={() => { setPickingLocation(false); if (tracking) stopTracking(); else startTracking(); }}>
                    {tracking ? <StopCircle aria-hidden="true" /> : <Navigation aria-hidden="true" />}
                    {tracking ? 'Stop tracking' : 'Start tracking'}
                  </button>
                  <button
                    type="button"
                    className="phase04-secondary-button"
                    onClick={() => position && mapRef.current?.setView([position.latitude, position.longitude], 14, { animate: !reduceMotion })}
                    disabled={!position}
                  >
                    <RefreshCw aria-hidden="true" /> Recenter
                  </button>
                </div>
              </div>
              {destinationName && destination && (
                <section className="relief-map-journey" ref={routePanelRef} tabIndex={-1} aria-labelledby="relief-map-journey-title">
                  <div className="relief-map-journey-heading">
                    <div><p><span /> {position?.source === 'gps' ? 'Your location' : position ? 'Selected starting point' : 'Choose a starting point'}</p>
                      <h3 id="relief-map-journey-title"><MapPin aria-hidden="true" /> {destinationName}</h3></div>
                    <button type="button" className="phase04-secondary-button relief-map-clear-route" aria-label="Clear destination"
                      onClick={() => { setSelectedCamp(null); setSelectedFacility(null); clearRoute(); }}><X aria-hidden="true" /></button>
                  </div>
                  {directions(destinationName, destination)}
                </section>
              )}
              <details className="relief-map-privacy">
                <summary>Location privacy and map sources <ChevronDown aria-hidden="true" /></summary>
                {locationPrivacy}
                <p className="phase04-source-time">
                  Maps and search use OpenStreetMap.
                  {' '}<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">Attribution and licence</a>
                </p>
              </details>
            </section>

            <aside className="relief-map-results" aria-labelledby="relief-map-results-title">
              <h2 id="relief-map-results-title">Nearby results</h2>
              <Tabs value={resultsTab} onValueChange={setResultsTab} className="relief-map-tabs">
                <TabsList className="relief-map-tab-list" aria-label="Result layers">
                  <TabsTrigger value="camps"><ShieldCheck aria-hidden="true" /> Relief camps</TabsTrigger>
                  <TabsTrigger value="services"><Activity aria-hidden="true" /> Services</TabsTrigger>
                </TabsList>
                <TabsContent value="camps" className="relief-map-tab-panel">
                  <div className="relief-map-result-tools">
                    {radiusSelector}
                    <fieldset className="camp-quick-needs">
                      <legend>Find a camp that meets your needs</legend>
                      <label>Confirmed stock
                        <select value={CAMP_ALLOCATIONS.filter((resource) => resourceFilters[resource] === 'in_stock').join(',')}
                          onChange={(event) => {
                            const selected = event.target.value.split(',');
                            setResourceFilters((current) => ({
                              minBeds: current.minBeds || '',
                              ...Object.fromEntries(selected.filter(Boolean).map((resource) => [resource, 'in_stock'])),
                            }));
                          }}>
                          <option value="">Any camp</option>
                          <option value="food">Food</option>
                          <option value="water">Water</option>
                          <option value="medicine">Medical supplies</option>
                          <option value="food,water">Food and water</option>
                          <option value="food,medicine">Food and medical supplies</option>
                          <option value="water,medicine">Water and medical supplies</option>
                          <option value="food,water,medicine">Food, water and medical supplies</option>
                        </select>
                      </label>
                      <label>Beds needed
                        <input type="number" min={1} step={1} value={resourceFilters.minBeds || ''} placeholder="Any"
                          onChange={(event) => setResourceFilters((current) => ({ ...current, minBeds: event.target.validity.valid ? event.target.value : '' }))} />
                      </label>
                    </fieldset>
                  </div>
                  {loadingCamps && !camps.length && <p className="phase04-source-time" role="status">Loading camps…</p>}
                  <div className="relief-map-result-list">
                    {campError && <p className="phase04-error" role="status"><AlertTriangle aria-hidden="true" />{campError}</p>}
                    {campStale && <p className="phase04-stale">Showing previously loaded camp data. Refresh time: {campUpdatedAt || 'unknown'}.</p>}
                    {!campQueryCompleted && !campError && !loadingCamps && (
                      <p className="phase04-empty">Search for a place, use your location, or zoom in to find verified camps.</p>
                    )}
                    {campQueryCompleted && !campError && !loadingCamps && camps.length === 0 && (
                      <p className="phase04-empty">{Object.values(resourceFilters).some(Boolean)
                        ? 'No verified open camps match these needs. Try a larger radius or change your filters.'
                        : 'No verified open relief camps were found in this area.'}</p>
                    )}
                    {Object.values(resourceFilters).some(Boolean) && <button className="phase04-secondary-button" type="button" onClick={() => setResourceFilters({})}>Clear camp filters</button>}
                    {camps.map((camp, index) => (
                      <ReliefCampCard
                        key={camp.campId}
                        camp={camp}
                        selected={selectedCamp?.campId === camp.campId}
                        closest={Boolean(position && index === 0)}
                        onFindFood={position && index === 0 && resourceFilters.food !== 'in_stock'
                          ? () => setResourceFilters((current) => ({ minBeds: current.minBeds || '', food: 'in_stock' })) : undefined}
                        onSelect={() => selectCamp(camp)}
                        onDirections={() => {
                          selectCamp(camp, false);
                          window.requestAnimationFrame(() => {
                            routePanelRef.current?.focus({ preventScroll: true });
                            routePanelRef.current?.scrollIntoView({ block: 'nearest', behavior: reduceMotion ? 'instant' : 'smooth' });
                          });
                        }}
                        onShelter={() => setShelterRequestCamp(camp)}
                        onRescue={() => setEmergencyRequest({ category: 'other', camp, location: position ?? undefined })}
                        onMedical={() => setEmergencyRequest({ category: 'medical', camp, location: position ?? undefined })}
                      />
                    ))}
                    {campUpdatedAt && <p className="phase04-source-time">Camp data checked {new Date(campUpdatedAt).toLocaleString()}.</p>}
                  </div>
                </TabsContent>
                <TabsContent value="services" className="relief-map-tab-panel">
                  <div className="relief-map-result-tools">{radiusSelector}</div>
                  <details className="relief-map-filters">
                    <summary>Facility types <ChevronDown aria-hidden="true" /></summary>
                    <div className="phase04-service-filters" aria-label="Emergency service categories">
                      {(Object.keys(facilityLabels) as EmergencyFacility['category'][]).map((category) => (
                        <label key={category}>
                          <input
                            type="checkbox"
                            checked={serviceFilters[category] !== false}
                            onChange={(event) => {
                              const checked = event.target.checked;
                              setServiceFilters((current) => ({ ...current, [category]: checked }));
                              if (!checked && selectedFacility?.category === category) {
                                setSelectedFacility(null);
                                clearRoute();
                              }
                            }}
                          />
                          {facilityLabels[category]}
                        </label>
                      ))}
                    </div>
                  </details>
                  {loadingFacilities && <p className="phase04-source-time" role="status">Loading services?</p>}
                  <div className="relief-map-result-list">
                    {visibleFacilities.length > 0 && <p className="phase04-disclaimer">Select a facility for directions. Call ahead to confirm its services and availability.</p>}
                    {facilitiesStale && <p className="phase04-stale">Showing cached provider results.</p>}
                    {facilitiesError && <p className="phase04-error" role="status"><AlertTriangle aria-hidden="true" />{facilitiesError}</p>}
                    {!facilitiesQueryCompleted && visibleFacilities.length === 0 && !loadingFacilities && !facilitiesError && (
                      <p className="phase04-empty">Choose “Use my location” to search for mapped emergency facilities.</p>
                    )}
                    {facilitiesQueryCompleted && facilities.length === 0 && !loadingFacilities && !facilitiesError && (
                      <div className="relief-map-destination">
                        <p>No emergency facilities were found within {radiusKm} km.</p>
                        <button type="button" className="phase04-secondary-button" onClick={() => setResultsTab('camps')}>View verified relief camps</button>
                      </div>
                    )}
                    {facilitiesQueryCompleted && facilities.length > 0 && visibleFacilities.length === 0 && !loadingFacilities && (
                      <p className="phase04-empty">All facility categories are hidden. Select a category above to show results.</p>
                    )}
                    {!selectedFacility && position && nearestService && (
                      <button type="button" className="phase04-primary-button" onClick={() => selectFacility(nearestService)}>
                        <Navigation aria-hidden="true" /> {nearestHospital ? 'Directions to nearest mapped hospital' : 'Directions to nearest mapped service'}
                      </button>
                    )}
                    {selectedFacility && (
                      <section className="relief-map-destination" ref={facilityDetailsRef} tabIndex={-1} aria-label={`Directions to ${facilityName(selectedFacility)}`}>
                        <div>
                          <span className="relief-map-facility-type">{facilityLabels[selectedFacility.category]}</span>
                          <h3>{facilityName(selectedFacility)}</h3>
                          {selectedFacility.address && <p>{selectedFacility.address}</p>}
                        </div>
                        <div className="relief-map-destination-actions">
                          <button type="button" className="phase04-primary-button" onClick={() => setEmergencyRequest({
                            category: facilityAssistanceCategory(selectedFacility.category),
                            facility: [facilityName(selectedFacility), selectedFacility.address].filter(Boolean).join(' · '),
                            location: position ?? undefined,
                          })}>Request help</button>
                          {selectedFacility.phone && <a className="phase04-secondary-button"
                            href={`tel:${encodeURIComponent(selectedFacility.phone)}`}><Phone aria-hidden="true" /> Call facility</a>}
                        </div>
                        {alternatives.length > 0 && (
                          <div className="relief-map-alternatives">
                            <h4>Nearby alternatives</h4>
                            <ul>
                              {alternatives.map((facility) => <li key={facility.id}>
                                <button type="button" onClick={() => selectFacility(facility)}>
                                  <span>{facilityName(facility)}</span><small>{readableDistance(facility.distanceMeters)}</small>
                                </button>
                              </li>)}
                            </ul>
                          </div>
                        )}
                        {alternatives.length === 0 && !loadingFacilities && !facilitiesError && (
                          <p className="phase04-source-time">No other facilities of this type were found within {radiusKm} km. Try a larger search radius.</p>
                        )}
                        {selectedFacility.category === 'osm-shelter' && <button type="button" className="phase04-secondary-button"
                          onClick={() => setResultsTab('camps')}>View verified relief camps</button>}
                      </section>
                    )}
                    {visibleFacilities.slice(0, 30).map((facility) => (
                      <button type="button" className="phase04-facility-card" key={facility.id}
                        aria-pressed={selectedFacility?.id === facility.id} onClick={() => selectFacility(facility)}>
                        <span className="relief-map-facility-copy">
                          <strong>{facilityName(facility)}</strong>
                          <small>{facilityLabels[facility.category]} · {readableDistance(facility.distanceMeters)} straight line</small>
                          {facility.address && <small>{facility.address}</small>}
                        </span>
                        <Navigation aria-hidden="true" />
                      </button>
                    ))}
                    {facilitiesUpdatedAt && <p className="phase04-source-time">Provider data checked {new Date(facilitiesUpdatedAt).toLocaleString()}.</p>}
                  </div>
                </TabsContent>
              </Tabs>
            </aside>
          </div>
          {canManageCamps && (
            <section className="phase04-results-panel phase04-management-panel" aria-labelledby="phase04-management-title">
              <div className="phase04-panel-heading">
                <div>
                  <h2 id="phase04-management-title">Manage relief camps</h2>
                </div>
                {loadingManagedCamps && <span>Loading…</span>}
              </div>
              <p className="phase04-disclaimer">
                New camps stay hidden from public results until Government staff verify them. Reported resource levels are not a live guarantee.
              </p>
              {managementError && <p className="phase04-error" role="alert"><AlertTriangle aria-hidden="true" />{managementError}</p>}
              {managementMessage && <p className="phase04-stale" role="status">{managementMessage}</p>}

              <form className="phase04-management-form" onSubmit={createCamp}>
                <h3>Add a camp</h3>
                <div className="phase04-management-fields">
                  <label>
                    Camp name
                    <input required maxLength={160} value={newCamp.name}
                      onChange={(event) => setNewCamp((current) => ({ ...current, name: event.target.value }))} />
                  </label>
                  <label>
                    Address
                    <input required maxLength={500} value={newCamp.address}
                      onChange={(event) => setNewCamp((current) => ({ ...current, address: event.target.value }))} />
                  </label>
                  <label>
                    Latitude
                    <input required type="number" min="-90" max="90" step="any" value={newCamp.latitude}
                      onChange={(event) => setNewCamp((current) => ({ ...current, latitude: event.target.value }))} />
                  </label>
                  <label>
                    Longitude
                    <input required type="number" min="-180" max="180" step="any" value={newCamp.longitude}
                      onChange={(event) => setNewCamp((current) => ({ ...current, longitude: event.target.value }))} />
                  </label>
                  <label>
                    Total capacity
                    <input required type="number" min="0" step="1" value={newCamp.total}
                      onChange={(event) => setNewCamp((current) => ({ ...current, total: event.target.value }))} />
                  </label>
                  <label>
                    Contact phone
                    <input type="tel" maxLength={40} value={newCamp.phone}
                      onChange={(event) => setNewCamp((current) => ({ ...current, phone: event.target.value }))} />
                  </label>
                </div>
                <div className="phase04-location-actions">
                  <button type="button" className="phase04-secondary-button" disabled={!position}
                    onClick={() => position && setNewCamp((current) => ({
                      ...current,
                      latitude: String(position.latitude),
                      longitude: String(position.longitude),
                    }))}>
                    Use selected map location
                  </button>
                  <button type="submit" className="phase04-primary-button" disabled={savingCamp}>
                    {savingCamp ? 'Saving…' : 'Create unverified camp'}
                  </button>
                </div>
              </form>

              {managedCamps.length === 0 && !loadingManagedCamps && !managementError && (
                <p className="phase04-empty">No camps are assigned to this account yet.</p>
              )}
              {managedCamps.map((camp) => {
                const draft = managementDrafts[camp.campId] || campManagementDraft(camp);
                const updateDraft = <K extends keyof CampManagementDraft>(field: K, value: CampManagementDraft[K]) => {
                  setManagementDrafts((current) => ({
                    ...current,
                    [camp.campId]: { ...(current[camp.campId] || campManagementDraft(camp)), [field]: value },
                  }));
                };
                return (
                  <details className="phase04-managed-camp" key={camp.campId}>
                    <summary>
                      <strong>{camp.name}</strong>
                      <span>{camp.verificationStatus} · {camp.operationalStatus}</span>
                    </summary>
                    <div className="phase04-management-fields">
                      <label>
                        Camp name
                        <input required maxLength={160} value={draft.name} onChange={(event) => updateDraft('name', event.target.value)} />
                      </label>
                      <label>
                        Address
                        <input required maxLength={500} value={draft.address} onChange={(event) => updateDraft('address', event.target.value)} />
                      </label>
                      <label>
                        Operational status
                        <select value={draft.operationalStatus} onChange={(event) => updateDraft('operationalStatus', parseOperationalStatus(event.target.value))}>
                          <option value="unknown">Unknown</option>
                          <option value="open">Open</option>
                          <option value="closed">Closed</option>
                        </select>
                      </label>
                      {userRole === 'government' && (
                        <label>
                          Verification
                          <select value={draft.verificationStatus} onChange={(event) => updateDraft('verificationStatus', parseVerificationStatus(event.target.value))}>
                            <option value="unverified">Unverified</option>
                            <option value="pending">Pending</option>
                            <option value="verified">Verified</option>
                            <option value="rejected">Rejected</option>
                          </select>
                        </label>
                      )}
                      <label>
                        Total capacity
                        <input required type="number" min="0" step="1" value={draft.total} onChange={(event) => updateDraft('total', event.target.value)} />
                      </label>
                      <label>
                        Occupied beds (physical headcount)
                        <input required type="number" min="0" step="1" value={draft.occupied} onChange={(event) => updateDraft('occupied', event.target.value)} />
                      </label>
                    </div>
                    <fieldset className="phase04-management-fields camp-management-allocations">
                      <legend>Remaining check-in allocations</legend>
                      {CAMP_ALLOCATIONS.map((resource) => (
                        <label key={resource}>{allocationLabels[resource]}
                          <input type="number" min="0" step="1"
                            value={draft.allocationEdits[resource] ?? (camp.admissionAllocations?.[resource] ?? camp.capacity.available + (camp.capacity.reserved ?? 0))}
                            onChange={(event) => updateDraft('allocationEdits', { ...draft.allocationEdits, [resource]: event.target.value })} />
                        </label>
                      ))}
                    </fieldset>
                    <details className="camp-reported-stock">
                      <summary>Report actual stock and utilities</summary>
                      <div className="phase04-management-fields">
                      {(['food', 'water', 'medicine', 'shelter'] as const).map((resource) => (
                        <React.Fragment key={resource}>
                          <label>
                            {resource} status
                            <select value={draft[resource]} onChange={(event) => updateDraft(resource, parseResourceStatus(event.target.value))}>
                              <option value="unknown">Not reported</option>
                              <option value="available">Available</option>
                              <option value="limited">Limited</option>
                              <option value="unavailable">Unavailable</option>
                            </select>
                          </label>
                          <label>
                            {resource} quantity (optional)
                            <input type="number" min="0" step="1" value={draft[`${resource}Quantity`]}
                              onChange={(event) => updateDraft(`${resource}Quantity`, event.target.value)} />
                          </label>
                          <label>{resource} unit
                            <input maxLength={30} placeholder={resource === 'water' ? 'Liters' : resource === 'food' ? 'Meals' : 'Stock units'}
                              value={draft[`${resource}Unit`]} onChange={(event) => updateDraft(`${resource}Unit`, event.target.value)} />
                          </label>
                        </React.Fragment>
                      ))}
                      <label>Water storage capacity (same unit as water stock)
                        <input type="number" min="0" step="1" value={draft.waterStorage} onChange={(event) => updateDraft('waterStorage', event.target.value)} />
                      </label>
                      <label>Food used per day (same unit as food stock)
                        <input type="number" min="0.01" step="any" value={draft.foodDailyUse} onChange={(event) => updateDraft('foodDailyUse', event.target.value)} />
                      </label>
                      <label>Water used per day (same unit as water stock)
                        <input type="number" min="0.01" step="any" value={draft.waterDailyUse} onChange={(event) => updateDraft('waterDailyUse', event.target.value)} />
                      </label>
                      <label>Electricity status
                        <select value={draft.powerStatus} onChange={(event) => updateDraft('powerStatus', parseResourceStatus(event.target.value))}>
                          <option value="unknown">Not reported</option><option value="available">Available</option>
                          <option value="limited">Limited</option><option value="unavailable">Unavailable</option>
                        </select>
                      </label>
                      <label>Estimated backup power hours
                        <input type="number" min="0" step="any" value={draft.backupHours} onChange={(event) => updateDraft('backupHours', event.target.value)} />
                      </label>
                      </div>
                    </details>
                    <button type="button" className="phase04-primary-button" disabled={savingCamp || !managementDrafts[camp.campId]}
                      onClick={() => void saveManagedCamp(camp.campId)}>
                      {savingCamp ? 'Saving…' : 'Save camp and resource updates'}
                    </button>
                    {managementDrafts[camp.campId] && <button type="button" className="phase04-secondary-button" disabled={savingCamp}
                      onClick={() => setManagementDrafts((current) => {
                        const next = { ...current };
                        delete next[camp.campId];
                        return next;
                      })}>Discard edits</button>}
                  </details>
                );
              })}
            </section>
          )}
        </motion.div>
      {emergencyRequest && <AssistanceDialog request={emergencyRequest} onClose={() => setEmergencyRequest(null)} />}
      {shelterRequestCamp && (
        <ShelterRequestDialog
          open={Boolean(shelterRequestCamp)}
          onOpenChange={(open) => { if (!open) setShelterRequestCamp(null); }}
          campId={shelterRequestCamp._id}
          campName={shelterRequestCamp.name}
        />
      )}
    </section>
  );
};

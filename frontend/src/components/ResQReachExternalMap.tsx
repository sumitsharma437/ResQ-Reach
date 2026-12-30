import React, { useState, useEffect, useRef } from 'react';
import L from 'leaflet';
import { MapPin, Navigation, Locate, Shield, Phone, AlertTriangle } from 'lucide-react';
import { Button } from './ui/button';
import { Card, CardContent, CardHeader, CardTitle } from './ui/card';
import { Badge } from './ui/badge';
import { Alert, AlertDescription } from './ui/alert';
import { isDemoRescueCenter, useUnifiedDatabase } from './UnifiedDatabaseContext';
import type { RescueCenter } from './UnifiedDatabaseContext';
import { toast } from 'sonner@2.0.3';

interface ResQReachExternalMapProps {
  selectedShelter: RescueCenter | null;
  onShelterSelect: (shelter: RescueCenter) => void;
  autoLocate?: boolean;
  publicMode?: boolean;
}

interface UserLocation {
  lat: number;
  lng: number;
  accuracy?: number;
}

export const ResQReachExternalMap: React.FC<ResQReachExternalMapProps> = ({ 
  selectedShelter, 
  onShelterSelect,
  autoLocate = true,
  publicMode = false,
}) => {
  const { rescueCenters, rescueCenterDataSource, loading } = useUnifiedDatabase();
  const mapCenters = publicMode
    ? rescueCenters.filter((center) => !isDemoRescueCenter(center))
    : rescueCenters;
  
  const [userLocation, setUserLocation] = useState<UserLocation | null>(null);
  const [isLocating, setIsLocating] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [nearestShelter, setNearestShelter] = useState<RescueCenter | null>(null);
  const [manualEntryOpen, setManualEntryOpen] = useState(false);
  const [manualLatitude, setManualLatitude] = useState('');
  const [manualLongitude, setManualLongitude] = useState('');
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);

  useEffect(() => {
    const updateOnlineState = () => setIsOnline(navigator.onLine);
    window.addEventListener('online', updateOnlineState);
    window.addEventListener('offline', updateOnlineState);
    return () => {
      window.removeEventListener('online', updateOnlineState);
      window.removeEventListener('offline', updateOnlineState);
    };
  }, []);

  // Calculate distance using Haversine formula
  const calculateDistance = (lat1: number, lng1: number, lat2: number, lng2: number): number => {
    const R = 6371; // Earth's radius in kilometers
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLng = (lng2 - lng1) * Math.PI / 180;
    const a = Math.sin(dLat/2) * Math.sin(dLat/2) +
              Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
              Math.sin(dLng/2) * Math.sin(dLng/2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
    return R * c;
  };

  // Initialize and update Leaflet map
  useEffect(() => {
    if (!userLocation || !mapContainerRef.current) return;

    // Clean up existing map
    if (mapInstanceRef.current) {
      mapInstanceRef.current.remove();
      mapInstanceRef.current = null;
    }

    // Create new map
    const map = L.map(mapContainerRef.current).setView([userLocation.lat, userLocation.lng], 12);
    
    // Add tile layer
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '© OpenStreetMap contributors'
    }).addTo(map);

    // Create custom icons
    const redIcon = new L.Icon({
      iconUrl: 'https://raw.githubusercontent.com/pointhi/leaflet-color-markers/master/img/marker-icon-red.png',
      shadowUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-shadow.png',
      iconSize: [25, 41],
      iconAnchor: [12, 41],
      popupAnchor: [1, -34],
      shadowSize: [41, 41]
    });

    const greenIcon = new L.Icon({
      iconUrl: 'https://raw.githubusercontent.com/pointhi/leaflet-color-markers/master/img/marker-icon-2x-green.png',
      shadowUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-shadow.png',
      iconSize: [25, 41],
      iconAnchor: [12, 41],
      popupAnchor: [1, -34],
      shadowSize: [41, 41]
    });

    const blueIcon = new L.Icon({
      iconUrl: 'https://raw.githubusercontent.com/pointhi/leaflet-color-markers/master/img/marker-icon-2x-blue.png',
      shadowUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-shadow.png',
      iconSize: [25, 41],
      iconAnchor: [12, 41],
      popupAnchor: [1, -34],
      shadowSize: [41, 41]
    });

    // Add user location marker
    L.marker([userLocation.lat, userLocation.lng], { icon: redIcon })
      .addTo(map)
      .bindPopup('📍 You are here')
      .openPopup();

    // Calculate distances and find nearest shelter
    const sheltersWithDistance = mapCenters.map(shelter => ({
      ...shelter,
      distance: calculateDistance(userLocation.lat, userLocation.lng, shelter.lat, shelter.lng)
    }));

    // Find nearest available shelter
    let nearest = null;
    let minDistance = Infinity;
    
    sheltersWithDistance.forEach(shelter => {
      if ((publicMode || shelter.availableCapacity > 0) && shelter.distance < minDistance) {
        minDistance = shelter.distance;
        nearest = shelter;
      }
    });

    setNearestShelter(nearest);

    // Add shelter markers
    sheltersWithDistance.forEach(shelter => {
      const isNearest = !publicMode && nearest && shelter.id === nearest.id;
      const isSelected = selectedShelter && shelter.id === selectedShelter.id;
      const isFull = !publicMode && shelter.availableCapacity <= 0;
      
      let icon = blueIcon; // Default blue for regular shelters
      if (isNearest) icon = greenIcon; // Green for nearest available
      if (isFull) icon = redIcon; // Red for full shelters

      const capacity = `${shelter.currentGuests}/${shelter.totalCapacity}`;
      const status = shelter.availableCapacity > 0 ? 'Available' : 'Full';
      const resources = `Water: ${shelter.waterLevel}% | Food: ${shelter.foodLevel}%`;
      const popupContent = publicMode
        ? `
        <div class="shelter-popup">
          <h4 style="margin: 0 0 8px 0; font-weight: bold;">${shelter.name}</h4>
          <p style="margin: 2px 0; font-size: 12px;">Saved center record. Confirm details and availability directly before traveling.</p>
        </div>
      `
        : `
        <div class="shelter-popup">
          <h4 style="margin: 0 0 8px 0; font-weight: bold; color: ${isFull ? '#dc2626' : '#059669'}">
            ${shelter.name}
          </h4>
          <p style="margin: 2px 0; font-size: 12px;"><strong>Status:</strong> ${status}</p>
          <p style="margin: 2px 0; font-size: 12px;"><strong>Capacity:</strong> ${capacity}</p>
          <p style="margin: 2px 0; font-size: 12px;"><strong>Distance:</strong> ${shelter.distance.toFixed(2)} km</p>
          <p style="margin: 2px 0; font-size: 12px;">${resources}</p>
          <p style="margin: 4px 0 0 0; font-size: 10px; color: #666;">
            ${isNearest ? '⭐ Nearest Available Shelter' : ''}
            ${isSelected ? '📍 Currently Selected' : ''}
          </p>
        </div>
      `;

      const marker = L.marker([shelter.lat, shelter.lng], { icon })
        .addTo(map)
        .bindPopup(popupContent);

      // Handle marker click
      marker.on('click', () => {
        onShelterSelect(shelter);
        toast.success(`Selected: ${shelter.name}`);
      });
    });

    mapInstanceRef.current = map;

    // Auto-select nearest shelter if none selected
    if (!selectedShelter && nearest) {
      onShelterSelect(nearest);
    }

    return () => {
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
      }
    };
  }, [userLocation, mapCenters, publicMode]);

  // Handle user location on mount and save to localStorage
  useEffect(() => {
    if (!autoLocate) return;
    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const newLocation: UserLocation = {
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            accuracy: pos.coords.accuracy,
          };
          setUserLocation(newLocation);
          if (!publicMode) {
            localStorage.setItem('lastLocation', JSON.stringify(newLocation));
          }
        },
        (err) => {
          console.warn('Location error:', err.message || err.code || 'Unknown location error');
          let errorMessage = 'Failed to get location';
          
          switch (err.code) {
            case err.PERMISSION_DENIED:
              errorMessage = 'Location access denied by user';
              break;
            case err.POSITION_UNAVAILABLE:
              errorMessage = 'Location information unavailable';
              break;
            case err.TIMEOUT:
              errorMessage = 'Location request timed out';
              break;
            default:
              errorMessage = err.message || 'Unknown location error';
          }
          
          setLocationError(errorMessage);
          setManualEntryOpen(true);
          
          const saved = publicMode ? null : localStorage.getItem('lastLocation');
          if (saved) {
            try {
              const savedLocation = JSON.parse(saved);
              setUserLocation(savedLocation);
              console.log('Using saved location:', savedLocation);
            } catch (e) {
              console.error('Error parsing saved location:', e);
            }
          }
        },
        {
          enableHighAccuracy: true,
          timeout: 15000,
          maximumAge: 60000
        }
      );
    }
  }, [autoLocate, publicMode]);

  // Get current location
  const getCurrentLocation = () => {
    if (!navigator.geolocation) {
      setLocationError('Location access is unavailable in this browser. Enter coordinates manually instead.');
      setManualEntryOpen(true);
      toast.info('You can enter coordinates manually to view the map.');
      return;
    }

    setIsLocating(true);
    setLocationError(null);

    navigator.geolocation.getCurrentPosition(
      (position) => {
        const newLocation: UserLocation = {
          lat: position.coords.latitude,
          lng: position.coords.longitude,
          accuracy: position.coords.accuracy,
        };
        
        setUserLocation(newLocation);
        setIsLocating(false);
        if (!publicMode) {
          localStorage.setItem('lastLocation', JSON.stringify(newLocation));
        }
        
        toast.success(`Location found (±${Math.round(newLocation.accuracy || 0)}m accuracy)`);
      },
      (error) => {
        setIsLocating(false);
        let errorMessage = 'Failed to get location';
        
        switch (error.code) {
          case error.PERMISSION_DENIED:
            errorMessage = 'Location access denied. Enter coordinates below to use the map without GPS.';
            break;
          case error.POSITION_UNAVAILABLE:
            errorMessage = 'Location is unavailable. Check GPS signal or enter coordinates below.';
            break;
          case error.TIMEOUT:
            errorMessage = 'Location request timed out. Enter coordinates below to continue without GPS.';
            break;
        }
        
        setLocationError(errorMessage);
        setManualEntryOpen(true);
        toast.error(errorMessage);
      },
      {
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 60000
      }
    );
  };

  const applyManualLocation = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const latitude = Number(manualLatitude);
    const longitude = Number(manualLongitude);

    if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) {
      setLocationError('Enter a latitude between -90 and 90.');
      return;
    }

    if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
      setLocationError('Enter a longitude between -180 and 180.');
      return;
    }

    setLocationError(null);
    setUserLocation({ lat: latitude, lng: longitude });
    toast.info('Map centered on the coordinates you entered. They were not saved.');
  };

  // Find nearest available shelter
  const findNearestShelter = () => {
    if (mapCenters.length === 0) {
      toast.info('No relief-center records are available in this view.');
      return;
    }

    if (!userLocation) {
      toast.error('Location required to find nearest shelter');
      getCurrentLocation();
      return;
    }

    if (nearestShelter) {
      onShelterSelect(nearestShelter);
      const distance = calculateDistance(
        userLocation.lat, 
        userLocation.lng, 
        nearestShelter.lat, 
        nearestShelter.lng
      );
      if (publicMode) {
        toast.info(`Closest saved center record: ${nearestShelter.name} (${distance.toFixed(1)} km away). Confirm before traveling.`);
      } else {
        toast.success(`Nearest available shelter: ${nearestShelter.name} (${distance.toFixed(1)} km away)`);
      }
    } else {
      toast.info(publicMode ? 'No saved relief-center records are available.' : 'No available shelters found in your area');
    }
  };

  // Start navigation
  const startNavigation = () => {
    if (!selectedShelter) {
      toast.error('Please select a shelter first');
      return;
    }

    if (!userLocation) {
      toast.error('Location required for navigation');
      getCurrentLocation();
      return;
    }

    // Open in external maps app
    const mapsUrl = `https://www.google.com/maps/dir/${userLocation.lat},${userLocation.lng}/${selectedShelter.lat},${selectedShelter.lng}`;
    window.open(mapsUrl, '_blank');
    
    toast.success(`Navigation started to ${selectedShelter.name}`);
  };

  // Emergency contact
  const handleEmergencyCall = () => {
    if (publicMode) {
      window.location.href = 'tel:112';
      return;
    }

    if (selectedShelter?.phone) {
      window.open(`tel:${selectedShelter.phone}`, '_self');
    } else {
      // General emergency number
      window.open('tel:112', '_self');
    }
  };

  // Guide to nearest shelter using Google Maps
  const guideToNearestShelter = () => {
    const targetShelter = selectedShelter || nearestShelter;
    
    if (!targetShelter) {
      toast.error('No shelter selected. Please select a shelter first.');
      return;
    }

    if (!userLocation) {
      toast.error('Location required for navigation');
      getCurrentLocation();
      return;
    }

    const origin = `${userLocation.lat},${userLocation.lng}`;
    const destination = `${targetShelter.lat},${targetShelter.lng}`;
    const url = `https://www.google.com/maps/dir/?api=1&origin=${origin}&destination=${destination}&travelmode=driving`;
    window.open(url, '_blank');
    
    toast.success(`Navigation started to ${targetShelter.name}`);
  };

  if (loading) {
    return (
      <Card className="w-full">
        <CardContent className="p-6">
          <div className="animate-pulse space-y-4">
            <div className="bg-gradient-to-r from-blue-600 to-blue-700 text-white p-4 rounded">
              <h3 className="flex items-center gap-2">
                <MapPin className="h-5 w-5" />
                ResQ Reach - Loading...
              </h3>
            </div>
            <div className="h-96 bg-gray-200 rounded"></div>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="w-full">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2">
          <Shield className="h-6 w-6 text-blue-600" />
          {publicMode ? 'Nearby relief map' : 'ResQ Reach - External Map Integration'}
        </CardTitle>
      </CardHeader>

      <CardContent className="p-0">
        {/* Location Error Alert */}
        {locationError && (
          <Alert className="m-4 border-red-200 bg-red-50">
            <AlertTriangle className="h-4 w-4 text-red-600" />
            <AlertDescription className="text-red-700">
              {locationError}
            </AlertDescription>
          </Alert>
        )}

        {publicMode && (
          <Alert className="m-4 border-amber-200 bg-amber-50">
            <AlertTriangle className="h-4 w-4 text-amber-700" />
            <AlertDescription className="text-amber-900">
              {mapCenters.length > 0
                ? 'These are saved local records, not verified live availability. Sample locations are hidden; confirm directly before traveling.'
                : rescueCenterDataSource === 'demo'
                  ? 'Verified relief-center locations are not connected. Sample locations are hidden.'
                  : 'No relief-center records are available on this device.'}
            </AlertDescription>
          </Alert>
        )}

        {!isOnline && (
          <Alert className="m-4 border-gray-300 bg-gray-50">
            <AlertTriangle className="h-4 w-4 text-gray-600" />
            <AlertDescription className="text-gray-700">
              You are offline. Map tiles and remote updates may not load; any saved records may be out of date.
            </AlertDescription>
          </Alert>
        )}

        {/* Leaflet Map Container */}
        <div className="relative">
          <div 
            ref={mapContainerRef}
            id="resq-map"
            className="h-96 w-full rounded-lg border border-gray-200"
          />
          
          {/* Map Loading Overlay */}
          {!userLocation && (
            <div className="absolute inset-0 bg-gradient-to-br from-green-200 via-blue-200 to-indigo-200 flex items-center justify-center rounded-lg">
              <div className="text-center p-8">
                <Shield className="h-16 w-16 text-blue-600 mx-auto mb-4" />
                <h3 className="text-xl font-semibold text-gray-800 mb-2">
                  {autoLocate ? 'Finding your location' : 'Choose a location to view the map'}
                </h3>
                <p className="text-gray-600 mb-4">
                  {autoLocate
                    ? 'Getting your location to show nearby shelters'
                    : 'Choose “Use my location” or enter coordinates manually. Your location is not requested automatically.'}
                </p>
                <div className="flex items-center justify-center gap-2 text-sm text-gray-500">
                  <MapPin className="h-4 w-4" />
                  {mapCenters.length > 0
                    ? `${mapCenters.length} saved center records; confirm details before travel.`
                    : 'No verified relief-center records are available.'}
                </div>
              </div>
            </div>
          )}

          {/* Guide Me Button - Positioned over map */}
          {userLocation && (nearestShelter || selectedShelter) && (
            <div className="absolute bottom-4 left-1/2 transform -translate-x-1/2 z-10">
              <Button
                onClick={guideToNearestShelter}
                className={publicMode
                  ? "bg-blue-700 hover:bg-blue-800 text-white shadow-lg"
                  : "bg-green-600 hover:bg-green-700 text-white shadow-lg"}
              >
                <Navigation className="h-4 w-4 mr-2" aria-hidden="true" />
                {publicMode
                  ? `View route to ${selectedShelter ? 'saved' : 'closest saved'} record`
                  : `Guide Me to ${selectedShelter ? 'Selected' : 'Nearest'} Shelter`}
              </Button>
            </div>
          )}
        </div>

        {/* Controls */}
        <div className="p-4 space-y-3 bg-gray-50">
          <div className="grid grid-cols-2 gap-3">
            <Button
              onClick={getCurrentLocation}
              variant="outline"
              disabled={isLocating}
              className="flex items-center gap-2"
            >
              <Locate className={`h-4 w-4 ${isLocating ? 'animate-spin' : ''}`} />
              {isLocating ? 'Locating...' : 'Use my location'}
            </Button>
            
            <Button
              onClick={findNearestShelter}
              variant="outline"
              disabled={!userLocation || mapCenters.length === 0}
              className="flex items-center gap-2"
            >
              <MapPin className="h-4 w-4" />
              Find Nearest
            </Button>
          </div>

          <details
            className="map-manual-location"
            open={manualEntryOpen}
            onToggle={(event) => setManualEntryOpen(event.currentTarget.open)}
          >
            <summary>Enter coordinates manually</summary>
            <p>Use coordinates from a map or another trusted source. They are used for this map session only.</p>
            <form onSubmit={applyManualLocation}>
              <label>
                Latitude
                <input
                  className="map-manual-input"
                  type="number"
                  min="-90"
                  max="90"
                  step="any"
                  inputMode="decimal"
                  value={manualLatitude}
                  onChange={(event) => setManualLatitude(event.target.value)}
                  required
                />
              </label>
              <label>
                Longitude
                <input
                  className="map-manual-input"
                  type="number"
                  min="-180"
                  max="180"
                  step="any"
                  inputMode="decimal"
                  value={manualLongitude}
                  onChange={(event) => setManualLongitude(event.target.value)}
                  required
                />
              </label>
              <Button type="submit" className="map-manual-submit">Show this location</Button>
            </form>
          </details>
          
          {!publicMode && (
            <div className="grid grid-cols-2 gap-3">
              <Button
                onClick={guideToNearestShelter}
                className="bg-green-600 hover:bg-green-700 text-white"
                disabled={(!selectedShelter && !nearestShelter) || !userLocation}
              >
                <Navigation className="h-4 w-4 mr-2" />
                Guide Me
              </Button>

              <Button onClick={handleEmergencyCall} variant="destructive" className="bg-red-600 hover:bg-red-700">
                <Phone className="h-4 w-4 mr-2" />
                Emergency Call
              </Button>
            </div>
          )}

          {/* Nearest Shelter Info */}
          {nearestShelter && (
            <div className="pt-3 border-t">
              <div className="flex items-center justify-between text-sm mb-2">
                <span className="text-gray-600">{publicMode ? 'Closest saved center record:' : 'Nearest Available Shelter:'}</span>
                {publicMode
                  ? <Badge variant="outline">{nearestShelter.distance?.toFixed(1)} km away</Badge>
                  : <Badge variant="default" className="bg-green-600">{nearestShelter.distance?.toFixed(1)} km away</Badge>}
              </div>
              <p className="text-sm font-medium text-gray-900">{nearestShelter.name}</p>
              <p className="text-xs text-gray-500">{nearestShelter.address}</p>
            </div>
          )}

          {/* Selected shelter info */}
          {selectedShelter && (
            <div className="pt-3 border-t">
              <div className="flex items-center justify-between mb-2">
                <h4 className="font-medium text-gray-900">{selectedShelter.name}</h4>
                {publicMode
                  ? <Badge variant="outline">Saved record - verify first</Badge>
                  : <Badge variant={selectedShelter.availableCapacity > 0 ? "default" : "destructive"}>
                      {selectedShelter.availableCapacity > 0 ? 'Available' : 'Full'}
                    </Badge>}
              </div>
              
              <div className={`grid ${publicMode ? 'grid-cols-1' : 'grid-cols-3'} gap-2 text-xs`}>
                <div className="bg-white p-2 rounded">
                  <div className="text-gray-600">{publicMode ? 'Saved address - confirm before travel' : 'Capacity'}</div>
                  <div className="font-medium">
                    {publicMode ? selectedShelter.address : `${selectedShelter.currentGuests}/${selectedShelter.totalCapacity}`}
                  </div>
                </div>
                {!publicMode && <div className="bg-white p-2 rounded">
                  <div className="text-gray-600">Water</div>
                  <div className="font-medium">{selectedShelter.waterLevel}%</div>
                </div>}
                {!publicMode && <div className="bg-white p-2 rounded">
                  <div className="text-gray-600">Food</div>
                  <div className="font-medium">{selectedShelter.foodLevel}%</div>
                </div>}
              </div>
              
              {userLocation && (
                <div className="mt-2 text-xs text-gray-600">
                  Distance: {calculateDistance(
                    userLocation.lat, 
                    userLocation.lng, 
                    selectedShelter.lat, 
                    selectedShelter.lng
                  ).toFixed(1)} km
                </div>
              )}
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
};
import type { GeAddonSdk, OsmSettingsRecord } from '../types';

export interface LocatedAddress {
  label: string;
  lat: number;
  lon: number;
  provider?: string;
}

/**
 * Requests approximate device location via the browser Geolocation API and reverse-geocodes it
 * through GE-Automotive's `/api/addons/automotive/osm/reverse` endpoint (Photon → Nominatim → coords).
 */
export async function locateCurrentAddress(
  sdk: GeAddonSdk,
  osmSettings?: Pick<OsmSettingsRecord, 'photonUrl' | 'allowPublicFallback'>,
): Promise<LocatedAddress> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    throw new Error('Location services are not supported in this browser.');
  }

  const pos = await new Promise<GeolocationPosition>((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      resolve,
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          reject(new Error('Location permission denied. Enable location access for this site in your browser settings.'));
        } else if (err.code === err.POSITION_UNAVAILABLE) {
          reject(new Error('Could not determine your current location.'));
        } else if (err.code === err.TIMEOUT) {
          reject(new Error('Location request timed out. Try again or type the address manually.'));
        } else {
          reject(new Error(err.message || 'Location lookup failed.'));
        }
      },
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 60_000 },
    );
  });

  const lat = pos.coords.latitude;
  const lon = pos.coords.longitude;
  try {
    const res = await sdk.addonFetch<LocatedAddress>('osm/reverse', {
      method: 'POST',
      body: {
        lat,
        lon,
        photonUrl: osmSettings?.photonUrl || undefined,
        allowPublicFallback: osmSettings?.allowPublicFallback ?? true,
      },
    });
    if (res?.label) return res;
  } catch {
    // Fall back to coordinates if reverse geocoding is unreachable
  }
  return { label: `${lat.toFixed(5)}, ${lon.toFixed(5)}`, lat, lon, provider: 'coords' };
}

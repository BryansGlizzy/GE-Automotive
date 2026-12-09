import type { GeAddonSdk, OsmSettingsRecord } from '../types';
import { reverseGeocodeCoords } from './osm';

export interface LocatedAddress {
  label: string;
  lat: number;
  lon: number;
  provider?: string;
}

/**
 * Requests approximate device location via the GlassExpense host SDK (so iOS Safari / WebKit
 * top-level site permissions apply cleanly inside the sandboxed iframe), then reverse-geocodes it
 * through GlassExpense's SSRF-guarded declarative OSM proxies (Photon → Nominatim → coords).
 */
export async function locateCurrentAddress(
  sdk: GeAddonSdk,
  osmSettings?: Pick<OsmSettingsRecord, 'photonUrl' | 'allowPublicFallback'>,
): Promise<LocatedAddress> {
  let lat: number;
  let lon: number;

  if (sdk.location?.getCurrentPosition) {
    const coords = await sdk.location.getCurrentPosition({
      enableHighAccuracy: false,
      timeout: 12_000,
      maximumAge: 60_000,
    });
    lat = coords.lat;
    lon = coords.lon;
  } else {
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
        { enableHighAccuracy: false, timeout: 12_000, maximumAge: 60_000 },
      );
    });
    lat = pos.coords.latitude;
    lon = pos.coords.longitude;
  }

  return reverseGeocodeCoords(sdk, lat, lon, osmSettings);
}

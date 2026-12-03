import React, { useEffect, useMemo, useState } from 'react';
import { LiveMap } from '../../../components/location/LiveMap';
import type { LatLng, LivePlace } from '../../../components/location/liveMapTypes';
import type { Place } from '../../../services/truck.service';
import { roadRoute } from '../../buyer/components/route';

/** A trip on the app's own map (native and web): the stops, the road between them, and the truck once it is moving. */
export function TripRouteMap({
  pickup,
  dropoff,
  truck,
  truckName,
  height = 240,
}: {
  pickup: Place | null;
  dropoff?: Place | null;
  truck?: LatLng | null;
  truckName?: string;
  height?: number;
}) {
  const [found, setFound] = useState<{ key: string; path: LatLng[] }>({ key: '', path: [] });
  const key = `${pickup?.lat},${pickup?.lng}>${dropoff?.lat},${dropoff?.lng}`;
  useEffect(() => {
    if (!pickup || !dropoff) return;
    let live = true;
    roadRoute(pickup, dropoff).then((path) => live && setFound({ key, path }));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by the coordinates on purpose
  }, [key]);
  const road = found.key === key ? found.path : [];
  const places = useMemo(
    () =>
      [pickup && { ...pickup, kind: 'pickup' }, dropoff && { ...dropoff, kind: 'dropoff' }].filter(
        Boolean,
      ) as LivePlace[],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by the coordinates on purpose
    [key],
  );
  if (!places.length) return null;
  return (
    <LiveMap truck={truck} truckName={truckName} places={places} route={road} height={height} />
  );
}

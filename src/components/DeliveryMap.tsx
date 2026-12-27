import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useEffect, useRef } from 'react';
import { remainingPath, type Point } from '../rider/route';

export interface MapPin {
  id: string;
  kind: 'store' | 'home' | 'rider';
  at: Point;
  label: string;
}

interface Props {
  tileUrl: string;
  attribution: string;
  pins: MapPin[];
}

const ICON_TEXT: Record<MapPin['kind'], string> = { store: '🏬', home: '🏠', rider: '🛵' };

/**
 * A Leaflet map with pins drawn as text icons (no image files to bundle). A solid line shows the way the rider still
 * has to go, so it gets shorter as they ride. The map fits the pins when they first appear
 * and when a pin is added or removed, but not when the rider merely moves, so the viewer can pan and zoom while
 * following the ride.
 */
export function DeliveryMap({ tileUrl, attribution, pins }: Props) {
  const element = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const markers = useRef(new Map<string, L.Marker>());
  const line = useRef<L.Polyline | null>(null);
  const fittedFor = useRef('');

  useEffect(() => {
    if (element.current === null) {
      return undefined;
    }
    const created = L.map(element.current, { zoomControl: true, attributionControl: true });
    L.tileLayer(tileUrl, { attribution, maxZoom: 19 }).addTo(created);
    created.setView([12.9716, 77.6412], 14);
    line.current = L.polyline([], { color: '#0c831f', weight: 6, opacity: 0.9 }).addTo(created);
    map.current = created;
    const current = markers.current;
    return () => {
      created.remove();
      map.current = null;
      current.clear();
      fittedFor.current = '';
    };
  }, [tileUrl, attribution]);

  useEffect(() => {
    const target = map.current;
    if (target === null) {
      return;
    }
    const seen = new Set<string>();
    for (const pin of pins) {
      seen.add(pin.id);
      const existing = markers.current.get(pin.id);
      if (existing) {
        existing.setLatLng([pin.at.latitude, pin.at.longitude]);
      } else {
        const icon = L.divIcon({
          className: `pin pin-${pin.kind}`,
          html: `<span aria-hidden="true">${ICON_TEXT[pin.kind]}</span>`,
          iconSize: [36, 36],
          iconAnchor: [18, 18],
        });
        markers.current.set(
          pin.id,
          L.marker([pin.at.latitude, pin.at.longitude], {
            icon,
            title: pin.label,
            alt: pin.label,
            // The rider stays on top where pins overlap, at the store and at the door
            zIndexOffset: pin.kind === 'rider' ? 1000 : 0,
          }).addTo(target),
        );
      }
    }
    for (const [id, marker] of markers.current) {
      if (!seen.has(id)) {
        marker.remove();
        markers.current.delete(id);
      }
    }
    const key = pins
      .map((pin) => pin.id)
      .sort()
      .join(',');
    if (pins.length > 0 && key !== fittedFor.current) {
      fittedFor.current = key;
      const bounds = L.latLngBounds(pins.map((pin) => [pin.at.latitude, pin.at.longitude] as [number, number]));
      target.fitBounds(bounds.pad(0.3), { maxZoom: 16 });
    }
  }, [pins]);

  useEffect(() => {
    const rider = pins.find((pin) => pin.kind === 'rider');
    const home = pins.find((pin) => pin.kind === 'home');
    const way = rider && home ? remainingPath(rider.at, home.at) : [];
    line.current?.setLatLngs(way.map((point) => [point.latitude, point.longitude] as [number, number]));
  }, [pins]);

  return <div className="map" ref={element} role="region" aria-label="Delivery map" />;
}

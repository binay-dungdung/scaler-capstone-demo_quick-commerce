import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as api from '../api/endpoints';
import { ApiError } from '../api/problems';
import type { Session } from '../api/session';
import type { Rider, RiderDelivery, RiderDeliveryUpdate } from '../api/types';
import { DeliveryMap, type MapPin } from '../components/DeliveryMap';
import { StreamBadge } from '../components/StreamBadge';
import type { DemoConfig } from '../config';
import { describe } from '../customer/CustomerPanel';
import { formatDistance, formatMoney, label, orderNumber } from '../format';
import { useLiveStream } from '../live/useLiveStream';
import { distanceMeters, drivingPath, type Point } from './route';

/** A rider's phone sends its location about this often while riding. */
const RIDING_INTERVAL_MS = 2_000;
/** And this often while waiting at the store. */
const WAITING_INTERVAL_MS = 15_000;
/** Close enough to the door to hand the order over. */
const ARRIVED_WITHIN_METERS = 30;

const SPEEDS = [
  { kmph: 20, text: 'City speed (20 km/h)' },
  { kmph: 60, text: 'Fast forward (60 km/h)' },
];

/**
 * The rider: goes on shift, gets orders from the live stream, picks them up and rides to the customer. The ride is
 * simulated: the panel moves the rider along the streets from the store to the address and sends each point to the
 * API, as the rider app would send the phone's GPS.
 */
export function RiderPanel({ session, config }: { session: Session; config: DemoConfig }) {
  const [rider, setRider] = useState<Rider | null>(null);
  const [current, setCurrent] = useState<RiderDelivery | null>(null);
  const [position, setPosition] = useState<Point | null>(null);
  const [trail, setTrail] = useState<Point[]>([]);
  const [speed, setSpeed] = useState(SPEEDS[0]!.kmph);
  const [riding, setRiding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const knownDelivery = useRef('');

  const onShift = rider !== null && rider.status !== 'OFF_DUTY';

  useEffect(() => {
    api.me(session).then(setRider, (e: unknown) => setError(riderError(e)));
  }, [session]);

  const loadCurrent = useCallback(async () => {
    try {
      const delivery = await api.currentDelivery(session);
      setCurrent(delivery);
      setPosition((at) => at ?? delivery.store);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'NO_CURRENT_DELIVERY') {
        setCurrent(null);
      } else {
        setError(describe(e));
      }
    }
  }, [session]);

  const status = useLiveStream(session, onShift ? api.riderUpdatesPath : null, (name, data) => {
    if (name !== 'current-delivery') {
      return;
    }
    const update = (data as RiderDeliveryUpdate).delivery;
    const key = update === null ? '' : `${update.orderId}:${update.status}`;
    if (key === knownDelivery.current) {
      return;
    }
    knownDelivery.current = key;
    if (update === null) {
      setCurrent(null);
      setRiding(false);
      setTrail([]);
      void api.me(session).then(setRider, () => undefined);
      return;
    }
    // The stream says which order and its status; the address and items come from the delivery endpoint
    void loadCurrent();
    void api.me(session).then(setRider, () => undefined);
  });

  // While waiting at the store, the phone still says where it is now and then, as a real one would
  useEffect(() => {
    if (!onShift || riding || position === null) {
      return undefined;
    }
    const timer = setInterval(() => {
      api.sendLocation(session, position.latitude, position.longitude).catch(() => undefined);
    }, WAITING_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [session, onShift, riding, position]);

  // The ride: one point of the path every RIDING_INTERVAL_MS, each sent to the API
  const path = useMemo(
    () => (current && riding ? drivingPath(current.store, current.deliveryAddress, speed, RIDING_INTERVAL_MS) : []),
    [current, riding, speed],
  );
  useEffect(() => {
    if (path.length === 0) {
      return undefined;
    }
    let index = 0;
    const timer = setInterval(() => {
      const point = path[index];
      if (point === undefined) {
        clearInterval(timer);
        setRiding(false);
        return;
      }
      index++;
      setPosition(point);
      setTrail((points) => [...points, point]);
      api.sendLocation(session, point.latitude, point.longitude).catch((e: unknown) => setError(describe(e)));
    }, RIDING_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [session, path]);

  const act = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(riderError(e));
    } finally {
      setBusy(false);
    }
  };

  const delivery = current?.delivery;
  const arrived =
    current !== null && position !== null && distanceMeters(position, current.deliveryAddress) <= ARRIVED_WITHIN_METERS;

  const pins = useMemo<MapPin[]>(() => {
    if (current === null) {
      return [];
    }
    const result: MapPin[] = [
      { id: 'store', kind: 'store', at: current.store, label: current.store.name },
      { id: 'home', kind: 'home', at: current.deliveryAddress, label: 'Customer' },
    ];
    if (position) {
      result.push({ id: 'rider', kind: 'rider', at: position, label: 'You' });
    }
    return result;
  }, [current, position]);

  return (
    <div className="stack">
      <div className="card">
        <div className="card-header">
          <span>{rider ? label(rider.status) : 'Loading…'}</span>
          {onShift && <StreamBadge status={status} />}
        </div>
        {rider && rider.status === 'OFF_DUTY' && (
          <button type="button" disabled={busy} onClick={() => void act(async () => setRider(await api.startShift(session)))}>
            Start shift
          </button>
        )}
        {rider && rider.status === 'AVAILABLE' && (
          <>
            <p className="muted">Waiting for an order. The store's packed orders are given to riders every few seconds.</p>
            <button type="button" className="secondary" disabled={busy} onClick={() => void act(async () => setRider(await api.endShift(session)))}>
              End shift
            </button>
          </>
        )}
        {error && <p className="error">{error}</p>}
      </div>

      {current && delivery && (
        <div className="card">
          <div className="card-header">
            <h3>Order #{orderNumber(delivery.orderId)}</h3>
            <span className="status">{label(delivery.status)}</span>
          </div>
          <p>
            <strong>Pick up:</strong> {current.store.name}
            <br />
            <span className="muted small">{current.store.address}</span>
          </p>
          <p>
            <strong>Deliver to:</strong> {current.deliveryAddress.address}
          </p>
          <p className="small">
            {current.items.map((item) => `${item.quantity} × ${item.name} (${item.packSize})`).join(', ')}
          </p>
          {current.cashToCollect && (
            <p>
              <strong>Collect {formatMoney(current.cashToCollect)} in cash</strong>
            </p>
          )}
          {position && delivery.status === 'PICKED_UP' && (
            <p className="small">{formatDistance(distanceMeters(position, current.deliveryAddress))} to go</p>
          )}

          {delivery.status === 'ASSIGNED' && (
            <button type="button" disabled={busy} onClick={() => void act(() => api.pickUp(session, delivery.orderId))}>
              Picked up
            </button>
          )}
          {delivery.status === 'PICKED_UP' && !riding && !arrived && (
            <div className="row-actions">
              <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))} aria-label="Ride speed">
                {SPEEDS.map((option) => (
                  <option key={option.kmph} value={option.kmph}>
                    {option.text}
                  </option>
                ))}
              </select>
              <button type="button" onClick={() => setRiding(true)}>
                Start the ride
              </button>
            </div>
          )}
          {riding && (
            <button type="button" className="secondary" onClick={() => setRiding(false)}>
              Stop
            </button>
          )}
          {delivery.status === 'PICKED_UP' && (
            <button
              type="button"
              disabled={busy || riding}
              className={arrived ? '' : 'secondary'}
              onClick={() => void act(() => api.deliver(session, delivery.orderId))}
            >
              {arrived ? 'Handed over' : 'Handed over (skip the ride)'}
            </button>
          )}
          <DeliveryMap tileUrl={config.map.tileUrl} attribution={config.map.attribution} pins={pins} trail={trail} />
        </div>
      )}
    </div>
  );
}

function riderError(error: unknown): string {
  if (error instanceof ApiError) {
    switch (error.code) {
      case 'RIDER_NOT_FOUND':
        return 'This account is not a rider at any store. Run npm run seed, or add the rider to a store.';
      case 'RIDER_ON_DELIVERY':
        return 'Deliver the current order before ending the shift.';
      default:
        break;
    }
  }
  return describe(error);
}

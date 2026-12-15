import { useCallback, useEffect, useMemo, useReducer, useState } from 'react';
import * as api from '../api/endpoints';
import { ApiError } from '../api/problems';
import type { Session } from '../api/session';
import type { Availability, Order, OrderStatus, ProductItem, ServingStore } from '../api/types';
import { DeliveryMap, type MapPin } from '../components/DeliveryMap';
import { StreamBadge } from '../components/StreamBadge';
import type { DemoConfig } from '../config';
import { formatDistance, formatMoney, formatTime, label, minutesUntil, orderNumber } from '../format';
import { useLiveStream } from '../live/useLiveStream';
import { distanceMeters } from '../rider/route';
import { applyOrderEvent, emptyTracking, headlineOf, stepsOf, type OrderTracking } from './orderTracking';

interface Props {
  session: Session;
  config: DemoConfig;
}

/** The customer: places a cash-on-delivery order and follows it live, with the rider on the map. */
export function CustomerPanel({ session, config }: Props) {
  const [followed, setFollowed] = useState<string | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [error, setError] = useState<string | null>(null);

  const loadOrders = useCallback(async () => {
    try {
      setOrders((await api.myOrders(session)).orders);
    } catch (e) {
      setError(describe(e));
    }
  }, [session]);

  useEffect(() => {
    void loadOrders();
  }, [loadOrders]);

  const updateListedStatus = useCallback((orderId: string, status: OrderStatus) => {
    setOrders((list) =>
      list.some((order) => order.id === orderId && order.status !== status)
        ? list.map((order) => (order.id === orderId ? { ...order, status } : order))
        : list,
    );
  }, []);

  return (
    <div className="stack">
      <Shop
        session={session}
        config={config}
        onPlaced={(order) => {
          setFollowed(order.id);
          void loadOrders();
        }}
      />
      <div className="card">
        <h3>My orders</h3>
        {orders.length === 0 && <p className="muted">No orders yet.</p>}
        <ul className="orders">
          {orders.map((order) => (
            <li key={order.id}>
              <button
                type="button"
                className={order.id === followed ? 'row selected' : 'row'}
                onClick={() => setFollowed(order.id)}
              >
                <span>#{orderNumber(order.id)}</span>
                <span className="muted">{formatTime(order.placedAt)}</span>
                <span>{formatMoney(order.total)}</span>
                <span className={`status status-${order.status}`}>{label(order.status)}</span>
              </button>
            </li>
          ))}
        </ul>
        {error && <p className="error">{error}</p>}
      </div>
      {followed && (
        <Tracking
          key={followed}
          session={session}
          config={config}
          orderId={followed}
          onStatus={updateListedStatus}
        />
      )}
    </div>
  );
}

function Shop({ session, config, onPlaced }: Props & { onPlaced(order: Order): void }) {
  const [store, setStore] = useState<ServingStore | null>(null);
  const [eta, setEta] = useState<number | null>(null);
  const [products, setProducts] = useState<ProductItem[]>([]);
  const [stock, setStock] = useState<Record<string, Availability>>({});
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const serving = await api.servingStore(session, config.deliveryAddress);
      if (cancelled) {
        return;
      }
      setStore(serving);
      if (!serving.serviceable || serving.storeId === undefined) {
        return;
      }
      const estimate = await api.deliveryEstimate(session, config.deliveryAddress);
      const subcategories = (await api.categories(session)).categories.flatMap((category) => category.subcategories);
      const pages = await Promise.all(subcategories.map((category) => api.categoryProducts(session, category.id)));
      const found = pages.flatMap((page) => page.products);
      const available =
        found.length === 0 ? { products: [] } : await api.availability(session, serving.storeId, found.map((p) => p.id));
      if (!cancelled) {
        setEta(estimate.estimatedDeliveryMinutes ?? null);
        setProducts(found);
        setStock(Object.fromEntries(available.products.map((p) => [p.productId, p.availability])));
      }
    })().catch((e: unknown) => !cancelled && setError(describe(e)));
    return () => {
      cancelled = true;
    };
  }, [session, config.deliveryAddress]);

  const chosen = Object.entries(quantities).filter(([, quantity]) => quantity > 0);

  const placeOrder = async () => {
    if (store?.storeId === undefined) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      // The cart is the server's; it is set to exactly what is chosen here, then checked out and ordered
      await api.emptyCart(session);
      for (const [productId, quantity] of chosen) {
        await api.setCartItem(session, store.storeId, productId, quantity);
      }
      const checkout = await api.startCheckout(session, config.deliveryAddress);
      onPlaced(await api.placeCashOrder(session, checkout.id));
      setQuantities({});
    } catch (e) {
      setError(describe(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card">
      <h3>Order groceries</h3>
      <p className="muted">To {config.deliveryAddress.address}</p>
      {store && !store.serviceable && (
        <p className="error">
          {store.reason === 'STORE_CLOSED' ? `${store.storeName} is closed now.` : 'No store delivers here yet.'} Run
          npm run seed to set one up.
        </p>
      )}
      {store?.serviceable && (
        <p>
          From <strong>{store.storeName}</strong>
          {eta !== null && <> · about {eta} min</>}
        </p>
      )}
      <ul className="products">
        {products.map((product) => {
          const availability = stock[product.id] ?? 'OUT_OF_STOCK';
          const quantity = quantities[product.id] ?? 0;
          const set = (next: number) => setQuantities({ ...quantities, [product.id]: Math.max(0, Math.min(5, next)) });
          return (
            <li key={product.id}>
              <span className="grow">
                {product.name} <span className="muted">{product.packSize}</span>
              </span>
              <span>{formatMoney(product.price)}</span>
              {availability === 'OUT_OF_STOCK' ? (
                <span className="muted">{label(availability)}</span>
              ) : (
                <span className="stepper">
                  <button type="button" aria-label={`One less ${product.name}`} onClick={() => set(quantity - 1)}>
                    −
                  </button>
                  <span aria-live="polite">{quantity}</span>
                  <button type="button" aria-label={`One more ${product.name}`} onClick={() => set(quantity + 1)}>
                    +
                  </button>
                </span>
              )}
            </li>
          );
        })}
      </ul>
      <button type="button" disabled={busy || chosen.length === 0} onClick={() => void placeOrder()}>
        {busy ? 'Placing…' : 'Place order · cash on delivery'}
      </button>
      {error && <p className="error">{error}</p>}
    </div>
  );
}

interface TrackingProps extends Props {
  orderId: string;
  /** Told when the order's status changes, so the order list beside it stays current too. */
  onStatus(orderId: string, status: OrderStatus): void;
}

function Tracking({ session, config, orderId, onStatus }: TrackingProps) {
  const [tracking, apply] = useReducer(
    (state: OrderTracking, event: { name: string; data: unknown }) => applyOrderEvent(state, event.name, event.data),
    emptyTracking,
  );
  const [order, setOrder] = useState<Order | null>(null);
  const status = useLiveStream(session, api.orderUpdatesPath(orderId), (name, data) => apply({ name, data }), ['end']);

  useEffect(() => {
    api.order(session, orderId).then(setOrder, () => setOrder(null));
  }, [session, orderId]);

  const liveStatus = tracking.order?.status;
  useEffect(() => {
    if (liveStatus !== undefined) {
      onStatus(orderId, liveStatus);
    }
  }, [orderId, liveStatus, onStatus]);

  const steps = stepsOf(tracking);
  const rider = tracking.riderTrail[tracking.riderTrail.length - 1];
  const riderOnTheWay = tracking.delivery?.status === 'PICKED_UP' && rider !== undefined;
  const home = order?.deliveryAddress;

  const pins = useMemo<MapPin[]>(() => {
    const result: MapPin[] = [];
    if (home) {
      result.push({ id: 'home', kind: 'home', at: home, label: 'Delivery address' });
    }
    if (riderOnTheWay && rider) {
      result.push({ id: 'rider', kind: 'rider', at: rider, label: 'Your rider' });
    }
    return result;
  }, [home, riderOnTheWay, rider]);

  return (
    <div className="card">
      <div className="card-header">
        <h3>Order #{orderNumber(orderId)}</h3>
        <StreamBadge status={status} />
      </div>
      <p className="headline">{headlineOf(tracking)}</p>
      {tracking.order?.promisedBy && !tracking.finalStatus && (
        <p className="muted">
          Arriving by {formatTime(tracking.order.promisedBy)} (in about {minutesUntil(tracking.order.promisedBy)} min)
        </p>
      )}
      {riderOnTheWay && home && rider && (
        <p>
          Rider is {formatDistance(distanceMeters(rider, home))} away · last seen {formatTime(rider.recordedAt)}
        </p>
      )}
      <ol className="steps">
        {steps.map((step) => (
          <li key={step.key} className={`step step-${step.state}`}>
            <span>{step.label}</span>
            <span className="muted">{formatTime(step.at)}</span>
          </li>
        ))}
      </ol>
      <DeliveryMap
        tileUrl={config.map.tileUrl}
        attribution={config.map.attribution}
        pins={pins}
        trail={tracking.riderTrail}
      />
      {order && (
        <p className="muted small">
          {order.items.map((item) => `${item.quantity} × ${item.name}`).join(', ')} · {formatMoney(order.total)}{' '}
          {order.paymentMethod === 'CASH_ON_DELIVERY' ? 'to pay the rider' : 'paid online'}
        </p>
      )}
    </div>
  );
}

export function describe(error: unknown): string {
  if (error instanceof ApiError) {
    switch (error.code) {
      case 'STORE_BUSY':
        return `The store is busy; try again in ${error.retryAfterSeconds ?? 60} seconds.`;
      case 'NOT_SERVICEABLE':
        return 'No store delivers to this address.';
      default:
        return `${error.message} (${error.code})`;
    }
  }
  return error instanceof Error ? error.message : String(error);
}

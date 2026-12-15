import { useEffect, useReducer, useState } from 'react';
import * as api from '../api/endpoints';
import type { Session } from '../api/session';
import type { DarkStore, OrderStatus } from '../api/types';
import { StreamBadge } from '../components/StreamBadge';
import { describe } from '../customer/CustomerPanel';
import { formatMoney, formatTime, label, orderNumber } from '../format';
import { useLiveStream } from '../live/useLiveStream';
import {
  applyStoreEvent,
  fromDelivery,
  fromOrder,
  mergeDelivery,
  mergeOrder,
  nextStoreStatus,
  ordersIn,
  type Board,
  type BoardOrder,
  type Column,
} from './storeBoard';

const COLUMNS: { column: Column; title: string }[] = [
  { column: 'new', title: 'New' },
  { column: 'picking', title: 'Picking' },
  { column: 'packed', title: 'Packed' },
  { column: 'out', title: 'Out for delivery' },
  { column: 'done', title: 'Done' },
];

/** Statuses whose lists are loaded when the board opens; delivered and cancelled orders come from the stream. */
const OPEN_STATUSES: OrderStatus[] = ['CONFIRMED', 'PICKING', 'PACKED', 'OUT_FOR_DELIVERY'];

type BoardAction =
  | { kind: 'event'; name: string; data: unknown }
  | { kind: 'loaded'; board: Board }
  | { kind: 'reset' };

function reduce(board: Board, action: BoardAction): Board {
  switch (action.kind) {
    case 'event':
      return applyStoreEvent(board, action.name, action.data);
    case 'loaded': {
      let merged = board;
      for (const order of Object.values(action.board)) {
        merged = mergeOrder(merged, order);
        if (order.delivery) {
          merged = mergeDelivery(merged, order.orderId, order.delivery);
        }
      }
      return merged;
    }
    case 'reset':
      return {};
  }
}

/** The store's dashboard: orders move across the board live, and the operator picks and packs them. */
export function StorePanel({ session }: { session: Session }) {
  const [stores, setStores] = useState<DarkStore[] | null>(null);
  const [storeId, setStoreId] = useState<string | null>(null);
  const [board, dispatch] = useReducer(reduce, {});
  const [error, setError] = useState<string | null>(null);
  const status = useLiveStream(session, storeId ? api.storeUpdatesPath(storeId) : null, (name, data) =>
    dispatch({ kind: 'event', name, data }),
  );

  useEffect(() => {
    api.myStores(session).then(
      (found) => {
        setStores(found);
        setStoreId(found[0]?.id ?? null);
      },
      (e: unknown) => setError(describe(e)),
    );
  }, [session]);

  // The stream has no snapshot: once it is live, load the lists and keep whichever of each order is newer
  useEffect(() => {
    if (storeId === null || status.state !== 'live') {
      return;
    }
    let cancelled = false;
    (async () => {
      const pages = await Promise.all(OPEN_STATUSES.map((s) => api.storeOrders(session, storeId, s)));
      const deliveries = await api.storeDeliveries(session, storeId);
      const loaded: Board = {};
      for (const order of pages.flatMap((page) => page.orders)) {
        loaded[order.id] = fromOrder(order);
      }
      for (const delivery of deliveries) {
        const order = loaded[delivery.orderId];
        if (order) {
          loaded[delivery.orderId] = { ...order, delivery: fromDelivery(delivery) };
        }
      }
      if (!cancelled) {
        dispatch({ kind: 'loaded', board: loaded });
      }
    })().catch((e: unknown) => !cancelled && setError(describe(e)));
    return () => {
      cancelled = true;
    };
  }, [session, storeId, status.state]);

  const move = async (order: BoardOrder, to: OrderStatus) => {
    setError(null);
    try {
      // The board changes when the stream says so, the same way it does for a change made on another screen
      await api.changeOrderStatus(session, order.orderId, to);
    } catch (e) {
      setError(describe(e));
    }
  };

  if (stores !== null && stores.length === 0) {
    return <p className="error">This account runs no store. Run npm run seed, or add the operator to a store.</p>;
  }

  return (
    <div className="stack">
      <div className="card-header">
        {stores && stores.length > 1 ? (
          <select
            value={storeId ?? ''}
            onChange={(e) => {
              dispatch({ kind: 'reset' });
              setStoreId(e.target.value);
            }}
          >
            {stores.map((store) => (
              <option key={store.id} value={store.id}>
                {store.name}
              </option>
            ))}
          </select>
        ) : (
          <strong>{stores?.[0]?.name ?? 'Loading…'}</strong>
        )}
        <StreamBadge status={status} />
      </div>
      {error && <p className="error">{error}</p>}
      <div className="board">
        {COLUMNS.map(({ column, title }) => {
          const orders = ordersIn(board, column, column === 'done' ? 5 : 50);
          return (
            <div key={column} className="column">
              <h4>
                {title} <span className="muted">{orders.length}</span>
              </h4>
              {orders.map((order) => {
                const next = nextStoreStatus(order.status);
                return (
                  <div key={order.orderId} className="ticket">
                    <div className="ticket-top">
                      <strong>#{orderNumber(order.orderId)}</strong>
                      <span className="muted">{formatTime(order.placedAt)}</span>
                    </div>
                    <div className="muted small">
                      {order.units} units · {formatMoney(order.total)}
                      {order.paymentMethod === 'CASH_ON_DELIVERY' ? ' · cash' : ' · paid'}
                    </div>
                    {order.promisedBy && column !== 'done' && (
                      <div className="small">Promised by {formatTime(order.promisedBy)}</div>
                    )}
                    {order.delivery && column !== 'done' && (
                      <div className="small">{label(order.delivery.status)}</div>
                    )}
                    {column === 'done' && <div className="small">{label(order.status)}</div>}
                    {next && (
                      <button type="button" onClick={() => void move(order, next)}>
                        {next === 'PICKING' ? 'Start picking' : 'Packed'}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}

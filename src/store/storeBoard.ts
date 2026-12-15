import type { Delivery, Order, OrderStatus, StoreDeliveryUpdate, StoreOrderUpdate } from '../api/types';

/** One order on the store's board. */
export interface BoardOrder {
  orderId: string;
  status: OrderStatus;
  /** How many status changes the order has had: the length of its history. Higher is newer. */
  changes: number;
  units: number;
  total: { amount: number; currency: string };
  paymentMethod: 'CASH_ON_DELIVERY' | 'ONLINE';
  placedAt: string;
  promisedBy: string | null;
  changedAt: string;
  delivery: BoardDelivery | null;
}

export interface BoardDelivery {
  status: StoreDeliveryUpdate['status'];
  riderId: string | null;
  /** Goes up by one with every change of the delivery. Higher is newer. */
  version: number;
}

export type Board = Record<string, BoardOrder>;

/**
 * The store stream has no snapshot: the screen opens the stream first, then loads the lists, and for each order keeps
 * whichever it heard of last by the API's counters (more status changes, a higher delivery version), so neither a
 * list that was read a moment too early nor an event that came before the list can move an order backwards.
 */
export function mergeOrder(board: Board, update: BoardOrder): Board {
  const current = board[update.orderId];
  if (current !== undefined && current.changes >= update.changes) {
    return board;
  }
  return { ...board, [update.orderId]: { ...update, delivery: current?.delivery ?? update.delivery } };
}

export function mergeDelivery(board: Board, orderId: string, delivery: BoardDelivery): Board {
  const current = board[orderId];
  if (current === undefined || (current.delivery !== null && current.delivery.version >= delivery.version)) {
    return board;
  }
  return { ...board, [orderId]: { ...current, delivery } };
}

export function fromStreamOrder(update: StoreOrderUpdate): BoardOrder {
  return {
    orderId: update.orderId,
    status: update.status,
    changes: update.changes,
    units: update.units,
    total: update.total,
    paymentMethod: update.paymentMethod,
    placedAt: update.placedAt,
    promisedBy: update.promisedBy,
    changedAt: update.changedAt,
    delivery: null,
  };
}

export function fromOrder(order: Order): BoardOrder {
  const last = order.history[order.history.length - 1];
  return {
    orderId: order.id,
    status: order.status,
    changes: order.history.length,
    units: order.items.reduce((sum, item) => sum + item.quantity, 0),
    total: order.total,
    paymentMethod: order.paymentMethod,
    placedAt: order.placedAt,
    promisedBy: order.promisedBy,
    changedAt: last?.changedAt ?? order.placedAt,
    delivery: null,
  };
}

export function fromDelivery(delivery: Delivery | StoreDeliveryUpdate): BoardDelivery {
  return { status: delivery.status, riderId: delivery.riderId, version: delivery.version };
}

export function applyStoreEvent(board: Board, name: string, data: unknown): Board {
  if (name === 'order') {
    return mergeOrder(board, fromStreamOrder(data as StoreOrderUpdate));
  }
  if (name === 'delivery') {
    const delivery = data as StoreDeliveryUpdate;
    return mergeDelivery(board, delivery.orderId, fromDelivery(delivery));
  }
  return board;
}

export type Column = 'new' | 'picking' | 'packed' | 'out' | 'done';

/** Which column an order is in; null for orders the board does not show (waiting for payment). */
export function columnOf(order: BoardOrder): Column | null {
  switch (order.status) {
    case 'CONFIRMED':
      return 'new';
    case 'PICKING':
      return 'picking';
    case 'PACKED':
      return order.delivery?.status === 'PICKED_UP' ? 'out' : 'packed';
    case 'OUT_FOR_DELIVERY':
      return 'out';
    case 'DELIVERED':
    case 'CANCELLED':
      return 'done';
    default:
      return null;
  }
}

/** The next status the store moves an order to, if the store moves it at all. */
export function nextStoreStatus(status: OrderStatus): OrderStatus | null {
  if (status === 'CONFIRMED') {
    return 'PICKING';
  }
  return status === 'PICKING' ? 'PACKED' : null;
}

/** The board's orders in one column, oldest first (the order the store works through them), done ones newest first. */
export function ordersIn(board: Board, column: Column, limit = 50): BoardOrder[] {
  const orders = Object.values(board).filter((order) => columnOf(order) === column);
  orders.sort((a, b) =>
    column === 'done'
      ? Date.parse(b.changedAt) - Date.parse(a.changedAt)
      : Date.parse(a.placedAt) - Date.parse(b.placedAt),
  );
  return orders.slice(0, limit);
}

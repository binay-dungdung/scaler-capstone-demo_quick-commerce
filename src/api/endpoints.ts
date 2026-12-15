import type { Session } from './session';
import type {
  Address,
  AvailabilityResponse,
  CartResponse,
  CategoriesResponse,
  CheckoutResponse,
  DarkStore,
  Delivery,
  DeliveryEstimate,
  MyAccount,
  Order,
  OrderPage,
  OrderStatus,
  ProductPage,
  Rider,
  RiderDelivery,
  ServingStore,
} from './types';

// The API calls the three panels make, one function per endpoint.

const query = (params: Record<string, string | number>) =>
  new URLSearchParams(Object.entries(params).map(([key, value]) => [key, String(value)])).toString();

export const myAccount = (session: Session) => session.json<MyAccount>('/api/v1/accounts/me');

// Customer

export const servingStore = (session: Session, at: Address) =>
  session.json<ServingStore>(`/api/v1/stores/serving?${query({ latitude: at.latitude, longitude: at.longitude })}`);

export const deliveryEstimate = (session: Session, at: Address) =>
  session.json<DeliveryEstimate>(
    `/api/v1/deliveries/estimate?${query({ latitude: at.latitude, longitude: at.longitude })}`,
  );

export const categories = (session: Session) => session.json<CategoriesResponse>('/api/v1/categories');

export const categoryProducts = (session: Session, categoryId: string) =>
  session.json<ProductPage>(`/api/v1/categories/${categoryId}/products?${query({ size: 50 })}`);

export const availability = (session: Session, storeId: string, productIds: string[]) => {
  const params = new URLSearchParams(productIds.map((id) => ['productIds', id]));
  return session.json<AvailabilityResponse>(`/api/v1/stores/${storeId}/availability?${params.toString()}`);
};

export const cart = (session: Session) => session.json<CartResponse>('/api/v1/cart');

export const emptyCart = (session: Session) => session.json<void>('/api/v1/cart', { method: 'DELETE' });

export const setCartItem = (session: Session, storeId: string, productId: string, quantity: number) =>
  session.json<CartResponse>(`/api/v1/cart/items/${productId}`, {
    method: 'PUT',
    body: JSON.stringify({ storeId, quantity }),
  });

export const startCheckout = (session: Session, address: Address) =>
  session.json<CheckoutResponse>('/api/v1/checkouts', {
    method: 'POST',
    body: JSON.stringify(address),
  });

/** The checkout id is the API's idempotency key, so retrying after a lost answer never orders twice. */
export const placeCashOrder = (session: Session, checkoutId: string) =>
  session.json<Order>('/api/v1/orders', {
    method: 'POST',
    body: JSON.stringify({ checkoutId, paymentMethod: 'CASH_ON_DELIVERY' }),
  });

export const myOrders = (session: Session) => session.json<OrderPage>(`/api/v1/orders?${query({ size: 10 })}`);

export const order = (session: Session, orderId: string) => session.json<Order>(`/api/v1/orders/${orderId}`);

export const orderUpdatesPath = (orderId: string) => `/api/v1/orders/${orderId}/updates`;

// Store

export const myStores = (session: Session) => session.json<DarkStore[]>('/api/v1/admin/my-stores');

export const storeOrders = (session: Session, storeId: string, status: OrderStatus) =>
  session.json<OrderPage>(`/api/v1/admin/orders?${query({ storeId, status, size: 50 })}`);

export const storeDeliveries = (session: Session, storeId: string) =>
  session.json<Delivery[]>(`/api/v1/admin/deliveries?${query({ storeId })}`);

export const changeOrderStatus = (session: Session, orderId: string, status: OrderStatus) =>
  session.json<Order>(`/api/v1/admin/orders/${orderId}/status`, {
    method: 'POST',
    body: JSON.stringify({ status }),
  });

export const storeUpdatesPath = (storeId: string) => `/api/v1/admin/orders/updates?${query({ storeId })}`;

// Rider

export const me = (session: Session) => session.json<Rider>('/api/v1/riders/me');

export const startShift = (session: Session) => session.json<Rider>('/api/v1/riders/me/shift/start', { method: 'POST' });

export const endShift = (session: Session) => session.json<Rider>('/api/v1/riders/me/shift/end', { method: 'POST' });

export const currentDelivery = (session: Session) => session.json<RiderDelivery>('/api/v1/riders/me/delivery');

export const pickUp = (session: Session, orderId: string) =>
  session.json<Delivery>(`/api/v1/riders/me/deliveries/${orderId}/pickup`, { method: 'POST' });

export const deliver = (session: Session, orderId: string) =>
  session.json<Delivery>(`/api/v1/riders/me/deliveries/${orderId}/deliver`, { method: 'POST' });

export const sendLocation = (session: Session, latitude: number, longitude: number) =>
  session.json<void>('/api/v1/riders/me/location', {
    method: 'POST',
    body: JSON.stringify({ latitude, longitude }),
  });

export const riderUpdatesPath = '/api/v1/riders/me/updates';

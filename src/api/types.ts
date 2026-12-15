// The API's JSON, as far as the demo reads it. Instants are ISO-8601 strings in UTC.

export type OrderStatus =
  | 'PAYMENT_PENDING'
  | 'CONFIRMED'
  | 'PICKING'
  | 'PACKED'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'CANCELLED';

export type DeliveryStatus = 'WAITING_FOR_RIDER' | 'ASSIGNED' | 'PICKED_UP' | 'DELIVERED';

export type RiderStatus = 'OFF_DUTY' | 'AVAILABLE' | 'ON_DELIVERY';

export type Availability = 'IN_STOCK' | 'FEW_LEFT' | 'OUT_OF_STOCK';

export interface Money {
  amount: number;
  currency: string;
}

export interface TokenResponse {
  tokenType: string;
  accessToken: string;
  accessTokenExpiresAt: string;
  refreshToken: string;
  refreshTokenExpiresAt: string;
}

export interface MyAccount {
  id: string;
  email: string | null;
  displayName: string;
  roles: string[];
}

export interface ServingStore {
  serviceable: boolean;
  reason?: 'NOT_SERVICEABLE' | 'STORE_CLOSED';
  storeId?: string;
  storeName?: string;
  distanceMeters?: number;
  opensAt?: string;
}

export interface DeliveryEstimate {
  serviceable: boolean;
  estimatedDeliveryMinutes?: number;
  storeBusy?: boolean;
}

export interface Category {
  id: string;
  name: string;
}

/** Top-level categories, each with its subcategories, which hold the products. */
export interface CategoriesResponse {
  categories: (Category & { subcategories: Category[] })[];
}

export interface ProductItem {
  id: string;
  name: string;
  brand?: string;
  packSize: string;
  mrp: Money;
  price: Money;
}

export interface ProductPage {
  products: ProductItem[];
  page: number;
  size: number;
  hasMore: boolean;
}

export interface AvailabilityResponse {
  storeId: string;
  products: { productId: string; availability: Availability }[];
}

export interface CartResponse {
  storeId: string | null;
  items: { productId: string; quantity: number }[];
  total: Money;
}

export interface CheckoutResponse {
  id: string;
  storeId: string;
  total: Money;
  expiresAt: string;
  estimatedDeliveryMinutes?: number;
}

export interface Address {
  address: string;
  latitude: number;
  longitude: number;
}

export interface StatusChange {
  status: OrderStatus;
  changedAt: string;
}

export interface OrderItem {
  productId: string;
  name: string;
  packSize: string;
  quantity: number;
  price: Money;
  lineTotal: Money;
}

export interface Order {
  id: string;
  storeId: string;
  status: OrderStatus;
  items: OrderItem[];
  total: Money;
  paymentMethod: 'CASH_ON_DELIVERY' | 'ONLINE';
  deliveryAddress: Address;
  placedAt: string;
  promisedBy: string | null;
  history: StatusChange[];
}

export interface OrderPage {
  orders: Order[];
  page: number;
  size: number;
  hasMore: boolean;
}

export interface DarkStore {
  id: string;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
}

export interface Delivery {
  orderId: string;
  storeId: string;
  status: DeliveryStatus;
  riderId: string | null;
  packedAt: string;
  assignedAt: string | null;
  pickedUpAt: string | null;
  deliveredAt: string | null;
  version: number;
}

export interface Rider {
  accountId: string;
  storeId: string;
  status: RiderStatus;
  statusChangedAt: string;
}

export interface RiderDelivery {
  delivery: Delivery;
  store: { name: string; address: string; latitude: number; longitude: number };
  deliveryAddress: Address;
  items: { name: string; packSize: string; quantity: number }[];
  paymentMethod: 'CASH_ON_DELIVERY' | 'ONLINE';
  cashToCollect: { amount: number; currency: string } | null;
}

// Live update events (server-sent events), by event name

/** "order" on a customer's stream. */
export interface OrderUpdate {
  orderId: string;
  status: OrderStatus;
  placedAt: string;
  promisedBy: string | null;
  history: StatusChange[];
}

/** "delivery" on a customer's stream. */
export interface DeliveryUpdate {
  orderId: string;
  status: DeliveryStatus;
  packedAt: string;
  assignedAt: string | null;
  pickedUpAt: string | null;
  deliveredAt: string | null;
}

/** "rider-location" on a customer's stream. */
export interface RiderLocationUpdate {
  latitude: number;
  longitude: number;
  recordedAt: string;
}

/** "end" on a customer's stream. */
export interface OrderEndUpdate {
  status: OrderStatus;
}

/** "current-delivery" on a rider's stream. */
export interface RiderDeliveryUpdate {
  delivery: {
    orderId: string;
    storeId: string;
    status: DeliveryStatus;
    packedAt: string;
    assignedAt: string | null;
    pickedUpAt: string | null;
  } | null;
}

/** "order" on a store's stream. */
export interface StoreOrderUpdate {
  orderId: string;
  status: OrderStatus;
  previousStatus: OrderStatus | null;
  changedAt: string;
  changes: number;
  paymentMethod: 'CASH_ON_DELIVERY' | 'ONLINE';
  total: Money;
  units: number;
  placedAt: string;
  promisedBy: string | null;
}

/** "delivery" on a store's stream. */
export interface StoreDeliveryUpdate {
  orderId: string;
  status: DeliveryStatus;
  riderId: string | null;
  packedAt: string;
  assignedAt: string | null;
  pickedUpAt: string | null;
  deliveredAt: string | null;
  version: number;
}

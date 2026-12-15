#!/usr/bin/env node
// Sets up what the demo needs on a running backend, through its API: a platform admin, a dark store that delivers to
// the demo address, a few products with stock, and a customer, a store operator and a rider for the three panels.
// It can run again: whatever is already there is kept.
//
//   npm run seed                                          # the Docker stack: API on :8000, Mailpit on :8025
//   API_BASE_URL=http://localhost:8080 npm run seed       # a server started with mvn spring-boot:run
//
// Settings (environment variables):
//   API_BASE_URL     the API (default http://localhost:8000)
//   MAILPIT_URL      Mailpit, which catches the sign-up emails (default http://localhost:8025)
//   DEMO_PASSWORD    the password of the demo accounts (default live-delivery-demo)
//   COMPOSE_FILE     the backend's compose file, whose postgres gets the first platform admin (default: the backend
//                    repo cloned next to this one, ../scaler-capstone-backend_quick-commerce/compose.yaml)
//
// The first platform admin cannot be made through the API, so that one role goes in with SQL through
// `docker compose exec postgres psql`, as postman/run.sh does and as an operator would do once in production.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(readFileSync(resolve(here, '../public/config.json'), 'utf8'));
const api = (process.env.API_BASE_URL ?? 'http://localhost:8000').replace(/\/+$/, '');
const mailpit = (process.env.MAILPIT_URL ?? 'http://localhost:8025').replace(/\/+$/, '');
const password = process.env.DEMO_PASSWORD ?? 'live-delivery-demo';
const composeFile = resolve(here, '..', process.env.COMPOSE_FILE ?? '../scaler-capstone-backend_quick-commerce/compose.yaml');

const ADMIN = 'binay.demo.admin@example.com';
const STORE = {
  name: 'Indiranagar 100 Feet Road',
  address: '100 Feet Road, HAL 2nd Stage, Indiranagar, Bengaluru 560038',
  latitude: 12.9784,
  longitude: 77.6408,
  serviceRadiusMeters: 3000,
  timeZone: 'Asia/Kolkata',
  openingHours: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'].map((day) => ({
    day,
    opensAt: '00:00',
    closesAt: '00:00',
  })),
};
const CATEGORY = 'Dairy, Bread & Eggs';
const SUBCATEGORY = 'Milk';
const PRODUCTS = [
  { name: 'Amul Taaza Toned Milk', brand: 'Amul', packSize: '500 ml', mrp: 29.0, price: 27.0, maxPerOrder: 5 },
  { name: 'Amul Gold Full Cream Milk', brand: 'Amul', packSize: '1 l', mrp: 70.0, price: 68.0, maxPerOrder: 4 },
  { name: 'Nandini Toned Milk', brand: 'Nandini', packSize: '500 ml', mrp: 24.0, price: 24.0, maxPerOrder: 6 },
];
/** Stock is topped up to this many units when a product shows as few left or out of stock. */
const STOCK_TOP_UP = 200;

class ApiError extends Error {
  constructor(status, code, message) {
    super(`${status} ${code}: ${message}`);
    this.status = status;
    this.code = code;
  }
}

async function call(method, path, { token, body } = {}) {
  const headers = { Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let response;
  try {
    response = await fetch(`${api}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch (error) {
    throw new Error(`Cannot reach the API at ${api} (${error.cause?.code ?? error.message}). Is the backend running?`);
  }
  const text = await response.text();
  const json = text ? JSON.parse(text) : undefined;
  if (!response.ok) {
    throw new ApiError(response.status, json?.code ?? `HTTP_${response.status}`, json?.detail ?? text);
  }
  return json;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Logs in, signing the account up first (register, then the link from the email in Mailpit) if it is not there. */
async function accountToken(email, displayName) {
  try {
    return (await call('POST', '/api/v1/auth/login', { body: { email, password } })).accessToken;
  } catch (error) {
    if (!(error instanceof ApiError) || error.code !== 'INVALID_CREDENTIALS') throw error;
  }
  const sentAfter = Date.now() - 2000;
  await call('POST', '/api/v1/auth/register', { body: { email, password, displayName } });
  const registrationToken = await confirmationToken(email, sentAfter);
  return (await call('POST', '/api/v1/auth/register/confirm', { body: { token: registrationToken } })).accessToken;
}

async function confirmationToken(email, sentAfter) {
  const query = encodeURIComponent(`to:"${email}" subject:"Confirm your email"`);
  for (let attempt = 0; attempt < 30; attempt++) {
    const response = await fetch(`${mailpit}/api/v1/message/latest?query=${query}`).catch(() => null);
    if (response?.ok) {
      const message = await response.json();
      const match = /register\/confirm#token=([A-Za-z0-9_-]+)/.exec(message.Text ?? '');
      if (match && Date.parse(message.Date) >= sentAfter) return match[1];
    }
    await sleep(1000);
  }
  throw new Error(
    `No confirmation email reached ${email} in Mailpit (${mailpit}). If the account already exists with another ` +
      'password, set DEMO_PASSWORD to it.',
  );
}

async function accountId(adminToken, email) {
  return (await call('GET', `/api/v1/admin/accounts?email=${encodeURIComponent(email)}`, { token: adminToken })).id;
}

function grantFirstAdmin(email) {
  const sql = `INSERT INTO identity.account_roles (account_id, role)
SELECT id, 'PLATFORM_ADMIN' FROM identity.accounts WHERE email = :'email'
ON CONFLICT DO NOTHING;`;
  execFileSync(
    'docker',
    ['compose', '-f', composeFile, 'exec', '-T', 'postgres', 'psql', '-q', '-v', 'ON_ERROR_STOP=1', '-v', `email=${email}`,
      '-U', 'quick_commerce', '-d', 'quick_commerce'],
    { input: sql, stdio: ['pipe', 'inherit', 'inherit'] },
  );
}

async function main() {
  console.log(`Seeding the live delivery demo on ${api}`);

  // A platform admin; a role change takes effect on the next login
  let admin = await accountToken(ADMIN, 'Binay (demo admin)');
  const me = await call('GET', '/api/v1/accounts/me', { token: admin });
  if (!me.roles.includes('PLATFORM_ADMIN')) {
    grantFirstAdmin(ADMIN);
    admin = await accountToken(ADMIN, 'Binay (demo admin)');
  }

  // The store that delivers to the demo address
  const at = config.deliveryAddress;
  const serving = await call('GET', `/api/v1/stores/serving?latitude=${at.latitude}&longitude=${at.longitude}`);
  const storeId = serving.storeId ?? (await call('POST', '/api/v1/admin/stores', { token: admin, body: STORE })).id;
  console.log(`  store       ${serving.storeName ?? STORE.name} (${storeId})`);

  // Milk, with stock
  const { categories } = await call('GET', '/api/v1/categories');
  const listedParent = categories.find((c) => c.name === CATEGORY);
  const parent =
    listedParent ?? (await call('POST', '/api/v1/admin/categories', { token: admin, body: { name: CATEGORY } }));
  const milk =
    listedParent?.subcategories.find((c) => c.name === SUBCATEGORY) ??
    (await call('POST', '/api/v1/admin/categories', { token: admin, body: { name: SUBCATEGORY, parentId: parent.id } }));
  const listed = (await call('GET', `/api/v1/categories/${milk.id}/products?size=50`)).products;
  const productIds = [];
  for (const product of PRODUCTS) {
    const found = listed.find((p) => p.name === product.name);
    const id = found?.id ?? (await call('POST', '/api/v1/admin/products', { token: admin, body: { ...product, categoryId: milk.id } })).id;
    productIds.push(id);
  }
  const query = productIds.map((id) => `productIds=${id}`).join('&');
  const stock = await call('GET', `/api/v1/stores/${storeId}/availability?${query}`);
  for (const { productId, availability } of stock.products) {
    if (availability !== 'IN_STOCK') {
      await call('POST', '/api/v1/admin/inventory/receipts', { token: admin, body: { storeId, productId, quantity: STOCK_TOP_UP } });
    }
  }
  console.log(`  products    ${PRODUCTS.length} in ${CATEGORY} > ${SUBCATEGORY}, in stock`);

  // The three demo accounts
  await accountToken(config.accounts.customer, 'Binay');
  await accountToken(config.accounts.store, 'Binay (demo store)');
  await accountToken(config.accounts.rider, 'Binay (demo rider)');
  const operatorId = await accountId(admin, config.accounts.store);
  const riderId = await accountId(admin, config.accounts.rider);
  await call('PUT', `/api/v1/admin/accounts/${operatorId}/roles/STORE_OPERATOR`, { token: admin });
  await call('PUT', `/api/v1/admin/stores/${storeId}/operators/${operatorId}`, { token: admin });
  await call('PUT', `/api/v1/admin/accounts/${riderId}/roles/RIDER`, { token: admin });
  try {
    await call('PUT', `/api/v1/admin/stores/${storeId}/riders/${riderId}`, { token: admin });
  } catch (error) {
    if (!(error instanceof ApiError) || error.code !== 'RIDER_AT_ANOTHER_STORE') throw error;
    console.warn(`  The rider works at another store; the demo store's orders will not reach them.`);
  }

  console.log(`  customer    ${config.accounts.customer}`);
  console.log(`  store       ${config.accounts.store}`);
  console.log(`  rider       ${config.accounts.rider}`);
  console.log(`  password    ${password === 'live-delivery-demo' ? 'live-delivery-demo' : '(DEMO_PASSWORD)'}`);
  console.log('Done. Open the demo, log in on each panel, start the rider\'s shift and place an order.');
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});

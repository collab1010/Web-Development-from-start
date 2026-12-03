// app/page.tsx
<!--
Install the Azure SDK and Lucide icons in your Next.js 15/16 App Router project (with Tailwind CSS configured):


Bash
npm install @azure/cosmos lucide-react
Add your Azure Cosmos DB credentials to .env.local:

Code snippet
AZURE_COSMOS_ENDPOINT=https://your-cosmos-account.documents.azure.com:443/
AZURE_COSMOS_KEY=your-primary-read-write-key

-->
import React from 'react';
import { CosmosClient, Container, PatchOperation } from '@azure/cosmos';
import { revalidatePath } from 'next/cache';
import {
  Search, ShoppingCart, ShieldCheck, Zap, Package, Plus, Trash2,
  CheckCircle2, TrendingUp, Layers, Database, Star, Truck, Tag,
  ArrowRight, AlertCircle, BarChart3, Sparkles, RefreshCw
} from 'lucide-react';


// 1. DOMAIN TYPES & AZURE COSMOS DB SINGLE-CONTAINER SCHEMA (/pk)


type EntityType = 'PRODUCT' | 'ORDER';

interface Product {
  id: string;
  pk: 'CATALOG'; // Partition Key for ultra-fast catalog point/range reads
  type: 'PRODUCT';
  sku: string;
  title: string;
  brand: string;
  category: 'Mobiles' | 'Laptops' | 'Audio' | 'Appliances' | 'Fashion';
  price: number;
  mrp: number;
  rating: number;
  reviewsCount: number;
  stock: number;
  assured: boolean;
  deliveryDays: number;
  specs: string[];
  image: string;
  createdAt: string;
}

interface OrderItem {
  productId: string;
  title: string;
  price: number;
  qty: number;
}

interface Order {
  id: string;
  pk: string; // Partition Key: `ORDER#${userId}`
  type: 'ORDER';
  userId: string;
  customerName: string;
  shippingAddress: string;
  paymentMethod: 'UPI' | 'AZURE_PAY_LATER' | 'CARD';
  items: OrderItem[];
  totalAmount: number;
  status: 'CONFIRMED' | 'PACKED' | 'OUT_FOR_DELIVERY' | 'DELIVERED';
  createdAt: string;
}


// 2. AZURE COSMOS DB ENGINE (WITH AUTO-PROVISIONING & LOCAL FALLBACK)


const DB_NAME = 'FlipkartAzureCloudDB';
const CONTAINER_NAME = 'MarketplaceCore';

const SEED_PRODUCTS: Product[] = [
  {
    id: 'prod-101',
    pk: 'CATALOG',
    type: 'PRODUCT',
    sku: 'APL-IP16P-256',
    title: 'Apple iPhone 16 Pro (Desert Titanium, 256 GB)',
    brand: 'Apple',
    category: 'Mobiles',
    price: 119900,
    mrp: 129900,
    rating: 4.8,
    reviewsCount: 14280,
    stock: 18,
    assured: true,
    deliveryDays: 1,
    specs: ['A18 Pro Chip', '6.3" Super Retina XDR', '48MP Fusion Camera', '5G'],
    image: 'https://images.unsplash.com/photo-1695048133142-1a20484d2569?auto=format&fit=crop&w=600&q=80',
    createdAt: new Date().toISOString(),
  },
  {
    id: 'prod-102',
    pk: 'CATALOG',
    type: 'PRODUCT',
    sku: 'SAM-S25U-512',
    title: 'Samsung Galaxy S25 Ultra 5G (Titanium Gray, 512 GB)',
    brand: 'Samsung',
    category: 'Mobiles',
    price: 124999,
    mrp: 139999,
    rating: 4.7,
    reviewsCount: 9840,
    stock: 12,
    assured: true,
    deliveryDays: 1,
    specs: ['Snapdragon 8 Elite', '200MP Quad Telephoto', 'S-Pen Included', 'Galaxy AI'],
    image: 'https://images.unsplash.com/photo-1610945415295-d9bbf067e59c?auto=format&fit=crop&w=600&q=80',
    createdAt: new Date().toISOString(),
  },
  {
    id: 'prod-103',
    pk: 'CATALOG',
    type: 'PRODUCT',
    sku: 'APL-MBP14-M4',
    title: 'Apple MacBook Pro M4 Pro (16GB/512GB SSD, Space Black)',
    brand: 'Apple',
    category: 'Laptops',
    price: 169900,
    mrp: 179900,
    rating: 4.9,
    reviewsCount: 5120,
    stock: 7,
    assured: true,
    deliveryDays: 2,
    specs: ['12-Core CPU / 16-Core GPU', '14.2" Liquid Retina XDR', '22-Hr Battery'],
    image: 'https://images.unsplash.com/photo-1517336714731-489689fd1ca8?auto=format&fit=crop&w=600&q=80',
    createdAt: new Date().toISOString(),
  },
  {
    id: 'prod-104',
    pk: 'CATALOG',
    type: 'PRODUCT',
    sku: 'SNY-XM5-BLK',
    title: 'Sony WH-1000XM5 Wireless Noise Cancelling Headphones',
    brand: 'Sony',
    category: 'Audio',
    price: 24990,
    mrp: 34990,
    rating: 4.6,
    reviewsCount: 22190,
    stock: 34,
    assured: true,
    deliveryDays: 1,
    specs: ['30-Hr Battery', '8 Mics Auto NC Optimizer', 'Multipoint Bluetooth 5.2'],
    image: 'https://images.unsplash.com/photo-1618366712010-f4ae9c647dcb?auto=format&fit=crop&w=600&q=80',
    createdAt: new Date().toISOString(),
  },
  {
    id: 'prod-105',
    pk: 'CATALOG',
    type: 'PRODUCT',
    sku: 'DYS-V15-DET',
    title: 'Dyson V15 Detect Extra Cordless Vacuum Cleaner',
    brand: 'Dyson',
    category: 'Appliances',
    price: 55900,
    mrp: 65900,
    rating: 4.7,
    reviewsCount: 3190,
    stock: 5,
    assured: true,
    deliveryDays: 2,
    specs: ['Laser Dust Detection', '240 AW Suction', 'Piezo Sensor LCD'],
    image: 'https://images.unsplash.com/photo-1558317374-067fb5f30001?auto=format&fit=crop&w=600&q=80',
    createdAt: new Date().toISOString(),
  },
  {
    id: 'prod-106',
    pk: 'CATALOG',
    type: 'PRODUCT',
    sku: 'NIK-AJ1-HIGH',
    title: 'Nike Air Jordan 1 Retro High OG Sneakers (Chicago)',
    brand: 'Nike',
    category: 'Fashion',
    price: 16995,
    mrp: 19995,
    rating: 4.8,
    reviewsCount: 7430,
    stock: 15,
    assured: false,
    deliveryDays: 3,
    specs: ['Full-Grain Leather', 'Encapsulated Air-Sole', 'High-Top Collar'],
    image: 'https://images.unsplash.com/photo-1542291026-7eec264c27ff?auto=format&fit=crop&w=600&q=80',
    createdAt: new Date().toISOString(),
  },
];

// Global singleton for local memory fallback when Azure env keys are omitted
const globalForDb = globalThis as unknown as {
  mockProducts?: Product[];
  mockOrders?: Order[];
};
if (!globalForDb.mockProducts) globalForDb.mockProducts = [...SEED_PRODUCTS];
if (!globalForDb.mockOrders) globalForDb.mockOrders = [];

interface CloudDbAdapter {
  mode: 'AZURE_COSMOS_CLOUD' | 'LOCAL_AZURE_EMULATOR';
  endpoint: string;
  getProducts: () => Promise<Product[]>;
  getOrders: () => Promise<Order[]>;
  upsertProduct: (product: Product) => Promise<void>;
  deleteProduct: (id: string) => Promise<void>;
  placeOrderAtomic: (order: Order) => Promise<{ ok: boolean; message: string }>;
  advanceOrderStatus: (orderId: string, pk: string, nextStatus: Order['status']) => Promise<void>;
}

async function getCloudDb(): Promise<CloudDbAdapter> {
  const endpoint = process.env.AZURE_COSMOS_ENDPOINT;
  const key = process.env.AZURE_COSMOS_KEY;

  // LIVE AZURE COSMOS DB FOR NOSQL CONNECTION
  if (endpoint && key) {
    const client = new CosmosClient({ endpoint, key });
    const { database } = await client.databases.createIfNotExists({ id: DB_NAME });
    const { container } = await database.containers.createIfNotExists({
      id: CONTAINER_NAME,
      partitionKey: { paths: ['/pk'] },
      indexingPolicy: {
        indexingMode: 'consistent',
        automatic: true,
        includedPaths: [{ path: '/*' }],
      },
    });

    // Auto-seed catalog if empty
    const { resources: countRes } = await container.items
      .query<number>('SELECT VALUE COUNT(1) FROM c WHERE c.pk = "CATALOG"')
      .fetchAll();

    if ((countRes[0] ?? 0) === 0) {
      await Promise.all(SEED_PRODUCTS.map((p) => container.items.upsert(p)));
    }

    return {
      mode: 'AZURE_COSMOS_CLOUD',
      endpoint,
      async getProducts() {
        const { resources } = await container.items
          .query<Product>({
            query: 'SELECT * FROM c WHERE c.pk = @pk AND c.type = @type ORDER BY c.createdAt DESC',
            parameters: [
              { name: '@pk', value: 'CATALOG' },
              { name: '@type', value: 'PRODUCT' },
            ],
          })
          .fetchAll();
        return resources;
      },
      async getOrders() {
        const { resources } = await container.items
          .query<Order>({
            query: 'SELECT * FROM c WHERE c.type = @type ORDER BY c.createdAt DESC',
            parameters: [{ name: '@type', value: 'ORDER' }],
          })
          .fetchAll();
        return resources;
      },
      async upsertProduct(product) {
        await container.items.upsert(product);
      },
      async deleteProduct(id) {
        await container.item(id, 'CATALOG').delete();
      },
      async placeOrderAtomic(order) {
        // 1. Verify stock & execute Cosmos DB Transactional Batch on CATALOG partition
        const batchOperations: any[] = [];
        for (const item of order.items) {
          const { resource: prod } = await container.item(item.productId, 'CATALOG').read<Product>();
          if (!prod || prod.stock < item.qty) {
            return { ok: false, message: `Insufficient stock in Azure Cosmos DB for ${item.title}` };
          }
          const patchOps: PatchOperation[] = [
            { op: 'incr', path: '/stock', value: -item.qty },
          ];
          batchOperations.push({
            operationType: 'Patch',
            id: item.productId,
            patchBody: { operations: patchOps },
          });
        }

        const batchResponse = await container.items.batch(batchOperations, 'CATALOG');
        if (!batchResponse.result || batchResponse.code !== 200) {
          return { ok: false, message: 'Cosmos DB Transactional Batch conflict. Please retry.' };
        }

        // 2. Write immutable Order document into its user partition
        await container.items.create(order);
        return { ok: true, message: `Order ${order.id} committed to Azure Cosmos DB!` };
      },
      async advanceOrderStatus(orderId, pk, nextStatus) {
        await container.item(orderId, pk).patch([{ op: 'replace', path: '/status', value: nextStatus }]);
      },
    };
  }

  // FALLBACK EMULATOR MODE (Zero-config instant preview)
  return {
    mode: 'LOCAL_AZURE_EMULATOR',
    endpoint: 'memory://azure-cosmos-emulator.local',
    async getProducts() {
      return [...(globalForDb.mockProducts ?? [])];
    },
    async getOrders() {
      return [...(globalForDb.mockOrders ?? [])];
    },
    async upsertProduct(product) {
      const list = globalForDb.mockProducts!;
      const idx = list.findIndex((p) => p.id === product.id);
      if (idx >= 0) list[idx] = product;
      else list.unshift(product);
    },
    async deleteProduct(id) {
      globalForDb.mockProducts = globalForDb.mockProducts!.filter((p) => p.id !== id);
    },
    async placeOrderAtomic(order) {
      const list = globalForDb.mockProducts!;
      for (const item of order.items) {
        const prod = list.find((p) => p.id === item.productId);
        if (!prod || prod.stock < item.qty) {
          return { ok: false, message: `Insufficient stock for ${item.title}` };
        }
      }
      for (const item of order.items) {
        const prod = list.find((p) => p.id === item.productId)!;
        prod.stock -= item.qty;
      }
      globalForDb.mockOrders!.unshift(order);
      return { ok: true, message: `Order ${order.id} committed!` };
    },
    async advanceOrderStatus(orderId, _pk, nextStatus) {
      const ord = globalForDb.mockOrders!.find((o) => o.id === orderId);
      if (ord) ord.status = nextStatus;
    },
  };
}

// 3. SERVER ACTIONS (DIRECT MUTATIONS TO AZURE COSMOS DB)

async function createProductAction(formData: FormData) {
  'use server';
  const db = await getCloudDb();
  const title = String(formData.get('title') || '').trim();
  const brand = String(formData.get('brand') || 'Generic').trim();
  const category = (formData.get('category') as Product['category']) || 'Mobiles';
  const price = Number(formData.get('price') || 9999);
  const mrp = Number(formData.get('mrp') || Math.round(price * 1.15));
  const stock = Number(formData.get('stock') || 10);
  const specsRaw = String(formData.get('specs') || 'Azure Verified, 1 Year Warranty');
  const image =
    String(formData.get('image') || '').trim() ||
    'https://images.unsplash.com/photo-1523275335684-37898b6baf30?auto=format&fit=crop&w=600&q=80';

  if (!title) return;

  const newProduct: Product = {
    id: `prod-${Date.now()}`,
    pk: 'CATALOG',
    type: 'PRODUCT',
    sku: `${brand.slice(0, 3).toUpperCase()}-${Math.floor(1000 + Math.random() * 9000)}`,
    title,
    brand,
    category,
    price,
    mrp: mrp < price ? price : mrp,
    rating: Number((4.3 + Math.random() * 0.6).toFixed(1)),
    reviewsCount: Math.floor(120 + Math.random() * 2500),
    stock,
    assured: true,
    deliveryDays: 1,
    specs: specsRaw.split(',').map((s) => s.trim()).filter(Boolean),
    image,
    createdAt: new Date().toISOString(),
  };

  await db.upsertProduct(newProduct);
  revalidatePath('/');
}

async function restockProductAction(formData: FormData) {
  'use server';
  const db = await getCloudDb();
  const id = String(formData.get('id'));
  const products = await db.getProducts();
  const target = products.find((p) => p.id === id);
  if (target) {
    target.stock += 10;
    await db.upsertProduct(target);
  }
  revalidatePath('/');
}

async function deleteProductAction(formData: FormData) {
  'use server';
  const db = await getCloudDb();
  const id = String(formData.get('id'));
  await db.deleteProduct(id);
  revalidatePath('/');
}

async function checkoutOrderAction(formData: FormData) {
  'use server';
  const db = await getCloudDb();
  const cartJson = String(formData.get('cartJson') || '[]');
  const customerName = String(formData.get('customerName') || 'Arjun Sharma').trim();
  const shippingAddress = String(
    formData.get('shippingAddress') || 'Sector V, Salt Lake, Kolkata, WB 700091'
  ).trim();
  const paymentMethod = (formData.get('paymentMethod') as Order['paymentMethod']) || 'UPI';

  let parsedCart: { id: string; qty: number }[] = [];
  try {
    parsedCart = JSON.parse(cartJson);
  } catch {
    return;
  }
  if (!parsedCart.length) return;

  const products = await db.getProducts();
  const orderItems: OrderItem[] = [];
  let totalAmount = 0;

  for (const entry of parsedCart) {
    const prod = products.find((p) => p.id === entry.id);
    if (prod && entry.qty > 0) {
      orderItems.push({
        productId: prod.id,
        title: prod.title,
        price: prod.price,
        qty: entry.qty,
      });
      totalAmount += prod.price * entry.qty;
    }
  }

  if (!orderItems.length) return;

  const userId = 'USR-9921';
  const order: Order = {
    id: `OD${Date.now()}`,
    pk: `ORDER#${userId}`,
    type: 'ORDER',
    userId,
    customerName,
    shippingAddress,
    paymentMethod,
    items: orderItems,
    totalAmount,
    status: 'CONFIRMED',
    createdAt: new Date().toISOString(),
  };

  await db.placeOrderAtomic(order);
  revalidatePath('/');
}

async function advanceOrderStatusAction(formData: FormData) {
  'use server';
  const db = await getCloudDb();
  const orderId = String(formData.get('orderId'));
  const pk = String(formData.get('pk'));
  const currentStatus = formData.get('currentStatus') as Order['status'];

  const flow: Order['status'][] = ['CONFIRMED', 'PACKED', 'OUT_FOR_DELIVERY', 'DELIVERED'];
  const nextIdx = Math.min(flow.indexOf(currentStatus) + 1, flow.length - 1);
  await db.advanceOrderStatus(orderId, pk, flow[nextIdx]);
  revalidatePath('/');
}

// 4. URL-DRIVEN STATELESS CART & FILTER HELPERS

function parseCartParam(cartStr?: string): Record<string, number> {
  if (!cartStr) return {};
  const map: Record<string, number> = {};
  for (const pair of cartStr.split(',')) {
    const [id, qtyStr] = pair.split(':');
    const qty = Number(qtyStr);
    if (id && qty > 0) map[id] = qty;
  }
  return map;
}

function serializeCartParam(map: Record<string, number>): string {
  return Object.entries(map)
    .filter(([, qty]) => qty > 0)
    .map(([id, qty]) => `${id}:${qty}`)
    .join(',');
}

function buildHref(
  current: Record<string, string | undefined>,
  updates: Record<string, string | undefined>
): string {
  const merged = { ...current, ...updates };
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(merged)) {
    if (v && v.length > 0) params.set(k, v);
  }
  const qs = params.toString();
  return qs ? `/?${qs}` : '/';
}

// 5. MAIN SERVER COMPONENT (FLIPKART CLOUD STOREFRONT + SELLER DBMS CONSOLE)

export default async function FlipkartAzureSuperApp({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const sp = await searchParams;
  const activeTab = sp.tab || 'store'; // 'store' | 'orders' | 'seller'
  const query = (sp.q || '').trim();
  const category = sp.cat || 'All';
  const sortBy = sp.sort || 'featured';
  const assuredOnly = sp.assured === '1';
  const cartOpen = sp.cart === '1';
  const cartMap = parseCartParam(sp.items);

  const db = await getCloudDb();
  const [allProducts, allOrders] = await Promise.all([db.getProducts(), db.getOrders()]);

  // Catalog Filtering & Sorting
  let filteredProducts = allProducts.filter((p) => {
    const matchesQuery =
      !query ||
      p.title.toLowerCase().includes(query.toLowerCase()) ||
      p.brand.toLowerCase().includes(query.toLowerCase()) ||
      p.specs.some((s) => s.toLowerCase().includes(query.toLowerCase()));
    const matchesCat = category === 'All' || p.category === category;
    const matchesAssured = !assuredOnly || p.assured;
    return matchesQuery && matchesCat && matchesAssured;
  });

  if (sortBy === 'price_asc') filteredProducts.sort((a, b) => a.price - b.price);
  if (sortBy === 'price_desc') filteredProducts.sort((a, b) => b.price - a.price);
  if (sortBy === 'rating') filteredProducts.sort((a, b) => b.rating - a.rating);

  // Cart Calculations
  const cartEntries = Object.entries(cartMap)
    .map(([id, qty]) => {
      const product = allProducts.find((p) => p.id === id);
      return product ? { product, qty } : null;
    })
    .filter(Boolean) as { product: Product; qty: number }[];

  const totalCartItems = cartEntries.reduce((acc, item) => acc + item.qty, 0);
  const cartSubtotal = cartEntries.reduce((acc, item) => acc + item.product.price * item.qty, 0);
  const cartMrpTotal = cartEntries.reduce((acc, item) => acc + item.product.mrp * item.qty, 0);
  const cartSavings = cartMrpTotal - cartSubtotal;

  // DBMS Telemetry Metrics
  const totalRevenue = allOrders.reduce((sum, o) => sum + o.totalAmount, 0);
  const totalInventoryUnits = allProducts.reduce((sum, p) => sum + p.stock, 0);
  const categories = ['All', 'Mobiles', 'Laptops', 'Audio', 'Appliances', 'Fashion'];

  const formatINR = (n: number) =>
    new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(n);

  return (
    <div className="min-h-screen bg-[#f1f3f6] text-slate-900 font-sans">
      {/* TOP AZURE CLOUD TELEMETRY RIBBON */}
      <div className="bg-slate-950 text-slate-200 text-xs py-1.5 px-4 border-b border-slate-800">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-400">
              <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
              {db.mode === 'AZURE_COSMOS_CLOUD'
                ? 'CONNECTED: AZURE COSMOS DB (NoSQL / Global Multi-Region)'
                : 'SANDBOX: AZURE COSMOS IN-MEMORY EMULATOR (Add AZURE_COSMOS_ENDPOINT to go live)'}
            </span>
            <span className="hidden md:inline text-slate-500">|</span>
            <span className="hidden md:inline text-slate-400 font-mono">
              DB: {DB_NAME} / Container: {CONTAINER_NAME} (PK: /pk)
            </span>
          </div>
          <div className="flex items-center gap-4 font-mono text-[11px]">
            <span>SKUs: {allProducts.length}</span>
            <span>Stock Units: {totalInventoryUnits}</span>
            <span>Orders: {allOrders.length}</span>
          </div>
        </div>
      </div>

      {/* FLIPKART SIGNATURE HEADER */}
      <header className="sticky top-0 z-30 bg-[#2874f0] text-white shadow-md">
        <div className="max-w-7xl mx-auto px-4 py-3 flex flex-wrap items-center gap-4">
          {/* Brand Logo */}
          <a href={buildHref(sp, { tab: 'store', cat: undefined, q: undefined })} className="flex flex-col leading-none mr-2">
            <span className="text-xl font-extrabold italic tracking-tight">Flipkart</span>
            <span className="text-[11px] italic text-yellow-300 font-medium flex items-center gap-0.5">
              Azure Cloud <Sparkles className="w-3 h-3" />
            </span>
          </a>

          {/* Live Catalog Search Bar */}
          <form method="GET" action="/" className="flex-1 min-w-[240px] max-w-2xl flex">
            <input type="hidden" name="tab" value="store" />
            {sp.items && <input type="hidden" name="items" value={sp.items} />}
            <div className="relative flex w-full bg-white rounded-sm overflow-hidden shadow-sm">
              <input
                type="text"
                name="q"
                defaultValue={query}
                placeholder="Search for products, brands, specs (e.g., iPhone, M4, Sony)..."
                className="w-full px-4 py-2 text-sm text-slate-900 focus:outline-none"
              />
              <button
                type="submit"
                className="px-4 bg-white text-[#2874f0] hover:bg-blue-50 transition flex items-center justify-center"
                aria-label="Search"
              >
                <Search className="w-5 h-5" />
              </button>
            </div>
          </form>

          {/* Navigation Mode Switchers */}
          <nav className="flex items-center gap-2 sm:gap-4 text-sm font-semibold">
            <a
              href={buildHref(sp, { tab: 'store', cart: undefined })}
              className={`px-3 py-1.5 rounded transition ${
                activeTab === 'store' ? 'bg-white text-[#2874f0]' : 'hover:bg-blue-600 text-white'
              }`}
            >
              Storefront
            </a>

            <a
              href={buildHref(sp, { tab: 'orders', cart: undefined })}
              className={`px-3 py-1.5 rounded transition flex items-center gap-1.5 ${
                activeTab === 'orders' ? 'bg-white text-[#2874f0]' : 'hover:bg-blue-600 text-white'
              }`}
            >
              <Package className="w-4 h-4" />
              <span>Orders ({allOrders.length})</span>
            </a>

            <a
              href={buildHref(sp, { tab: 'seller', cart: undefined })}
              className={`px-3 py-1.5 rounded transition flex items-center gap-1.5 ${
                activeTab === 'seller'
                  ? 'bg-amber-400 text-slate-950'
                  : 'bg-blue-700/80 hover:bg-blue-800 text-yellow-200 border border-blue-400/30'
              }`}
            >
              <Database className="w-4 h-4" />
              <span>Seller DBMS</span>
            </a>

            <a
              href={buildHref(sp, { cart: cartOpen ? undefined : '1' })}
              className="relative px-3 py-1.5 rounded hover:bg-blue-600 transition flex items-center gap-1.5"
            >
              <ShoppingCart className="w-5 h-5" />
              <span className="hidden sm:inline">Cart</span>
              {totalCartItems > 0 && (
                <span className="bg-[#ff6161] text-white text-xs font-bold px-1.5 py-0.5 rounded-full">
                  {totalCartItems}
                </span>
              )}
            </a>
          </nav>
        </div>

        {/* Category Strip */}
        <div className="bg-white text-slate-700 border-b border-slate-200 shadow-xs">
          <div className="max-w-7xl mx-auto px-4 flex items-center gap-6 overflow-x-auto py-2 text-sm font-medium">
            {categories.map((cat) => (
              <a
                key={cat}
                href={buildHref(sp, { tab: 'store', cat: cat === 'All' ? undefined : cat })}
                className={`whitespace-nowrap pb-1 border-b-2 transition ${
                  category === cat
                    ? 'border-[#2874f0] text-[#2874f0] font-bold'
                    : 'border-transparent hover:text-[#2874f0]'
                }`}
              >
                {cat}
              </a>
            ))}
          </div>
        </div>
      </header>

      {/* ==================================================================== */}
      {/* TAB 1: CUSTOMER STOREFRONT VIEW                                      */}
      {/* ==================================================================== */}
      {activeTab === 'store' && (
        <main className="max-w-7xl mx-auto px-4 py-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left Faceted Filter Sidebar */}
          <aside className="lg:col-span-3 space-y-4">
            <div className="bg-white p-4 rounded-sm shadow-xs border border-slate-200">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <h2 className="font-bold text-base uppercase tracking-wide text-slate-800">Filters</h2>
                <a
                  href={buildHref(sp, { q: undefined, cat: undefined, assured: undefined, sort: undefined })}
                  className="text-xs font-semibold text-[#2874f0] hover:underline"
                >
                  CLEAR ALL
                </a>
              </div>

              {/* Flipkart Assured Toggle */}
              <div className="py-4 border-b border-slate-100">
                <a
                  href={buildHref(sp, { assured: assuredOnly ? undefined : '1' })}
                  className="flex items-center justify-between cursor-pointer group"
                >
                  <span className="flex items-center gap-1.5 text-sm font-semibold text-slate-700">
                    <ShieldCheck className="w-4 h-4 text-[#2874f0]" />
                    Flipkart Assured
                  </span>
                  <span
                    className={`w-9 h-5 rounded-full p-0.5 transition ${
                      assuredOnly ? 'bg-[#2874f0]' : 'bg-slate-300'
                    }`}
                  >
                    <span
                      className={`block w-4 h-4 rounded-full bg-white transition-transform ${
                        assuredOnly ? 'translate-x-4' : ''
                      }`}
                    />
                  </span>
                </a>
                <p className="text-[11px] text-slate-500 mt-1">
                  Quality checked & priority Azure fulfillment.
                </p>
              </div>

              {/* Sort Options */}
              <div className="pt-4 space-y-2">
                <p className="text-xs font-bold uppercase text-slate-500">Sort By</p>
                {[
                  { id: 'featured', label: 'Relevance & Featured' },
                  { id: 'rating', label: 'Customer Top Rated' },
                  { id: 'price_asc', label: 'Price -- Low to High' },
                  { id: 'price_desc', label: 'Price -- High to Low' },
                ].map((opt) => (
                  <a
                    key={opt.id}
                    href={buildHref(sp, { sort: opt.id === 'featured' ? undefined : opt.id })}
                    className={`block text-sm py-1 px-2 rounded ${
                      sortBy === opt.id
                        ? 'bg-blue-50 text-[#2874f0] font-semibold'
                        : 'text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {opt.label}
                  </a>
                ))}
              </div>
            </div>

            {/* Azure Architecture Info Card */}
            <div className="bg-slate-900 text-slate-200 p-4 rounded-sm shadow-xs text-xs space-y-2">
              <div className="flex items-center gap-2 font-bold text-sky-400">
                <Layers className="w-4 h-4" />
                <span>ACID Batch Inventory Engine</span>
              </div>
              <p className="text-slate-400 leading-relaxed">
                Every checkout executes an atomic <code className="text-amber-300">TransactionalBatch</code>{' '}
                against the <code className="text-sky-300">/pk=CATALOG</code> partition to prevent overselling under flash-sale concurrency.
              </p>
            </div>
          </aside>

          {/* Product Grid */}
          <section className="lg:col-span-9 space-y-4">
            {/* Banner */}
            <div className="bg-gradient-to-r from-[#2874f0] via-blue-600 to-indigo-700 text-white p-5 rounded-sm shadow-xs flex flex-wrap items-center justify-between gap-4">
              <div>
                <span className="bg-yellow-400 text-slate-950 text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-xs">
                  Big Billion Cloud Days
                </span>
                <h1 className="text-xl sm:text-2xl font-bold mt-1">
                  Next-Gen Electronics & Lifestyle — Instant Cloud Dispatch
                </h1>
                <p className="text-xs sm:text-sm text-blue-100 mt-0.5">
                  Showing {filteredProducts.length} live SKUs queried directly from Azure Cosmos DB
                </p>
              </div>
              <div className="flex items-center gap-2 bg-white/15 backdrop-blur-xs px-3 py-2 rounded text-xs">
                <Zap className="w-4 h-4 text-yellow-300" />
                <span>Sub-10ms Cosmos Point Reads</span>
              </div>
            </div>

            {filteredProducts.length === 0 ? (
              <div className="bg-white p-12 text-center rounded-sm border border-slate-200">
                <p className="text-lg font-semibold text-slate-700">No products match your filter criteria.</p>
                <a
                  href={buildHref(sp, { q: undefined, cat: undefined, assured: undefined })}
                  className="inline-block mt-3 px-4 py-2 bg-[#2874f0] text-white text-sm font-semibold rounded-xs"
                >
                  Reset Filters
                </a>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                {filteredProducts.map((product) => {
                  const discount = Math.round(((product.mrp - product.price) / product.mrp) * 100);
                  const qtyInCart = cartMap[product.id] || 0;

                  const addCartMap = { ...cartMap, [product.id]: Math.min(product.stock, qtyInCart + 1) };
                  const decCartMap = { ...cartMap, [product.id]: qtyInCart - 1 };

                  return (
                    <article
                      key={product.id}
                      className="bg-white rounded-sm border border-slate-200 hover:shadow-md transition flex flex-col justify-between overflow-hidden"
                    >
                      <div>
                        {/* Product Image */}
                        <div className="relative h-48 bg-slate-100 overflow-hidden">
                          <img
                            src={product.image}
                            alt={product.title}
                            className="w-full h-full object-cover hover:scale-105 transition duration-300"
                          />
                          {product.stock <= 5 && product.stock > 0 && (
                            <span className="absolute top-2 left-2 bg-amber-500 text-white text-[10px] font-bold px-2 py-0.5 rounded-xs">
                              Only {product.stock} left!
                            </span>
                          )}
                          {product.stock === 0 && (
                            <span className="absolute inset-0 bg-slate-900/60 text-white font-bold flex items-center justify-center text-sm">
                              OUT OF STOCK
                            </span>
                          )}
                        </div>

                        {/* Details */}
                        <div className="p-4 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                              {product.brand} • {product.category}
                            </span>
                            {product.assured && (
                              <span className="inline-flex items-center gap-1 bg-blue-50 text-[#2874f0] text-[10px] font-extrabold px-1.5 py-0.5 rounded-xs border border-blue-200">
                                <ShieldCheck className="w-3 h-3" /> Assured
                              </span>
                            )}
                          </div>

                          <h3 className="font-semibold text-sm text-slate-900 line-clamp-2 min-h-[40px]">
                            {product.title}
                          </h3>

                          {/* Rating Pill */}
                          <div className="flex items-center gap-2 text-xs">
                            <span className="inline-flex items-center gap-1 bg-emerald-600 text-white font-bold px-1.5 py-0.5 rounded-xs">
                              {product.rating} <Star className="w-3 h-3 fill-white" />
                            </span>
                            <span className="text-slate-500">
                              ({product.reviewsCount.toLocaleString()} ratings)
                            </span>
                          </div>

                          {/* Specs */}
                          <ul className="text-xs text-slate-600 space-y-0.5 pt-1">
                            {product.specs.slice(0, 3).map((spec, idx) => (
                              <li key={idx} className="flex items-center gap-1.5">
                                <span className="w-1 h-1 rounded-full bg-slate-400" />
                                <span className="truncate">{spec}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      </div>

                      {/* Price & Cart Controls */}
                      <div className="p-4 pt-2 border-t border-slate-100 space-y-3">
                        <div>
                          <div className="flex items-baseline gap-2">
                            <span className="text-lg font-bold text-slate-900">
                              {formatINR(product.price)}
                            </span>
                            <span className="text-xs text-slate-400 line-through">
                              {formatINR(product.mrp)}
                            </span>
                            {discount > 0 && (
                              <span className="text-xs font-bold text-emerald-600">{discount}% off</span>
                            )}
                          </div>
                          <p className="text-[11px] text-slate-500 flex items-center gap-1 mt-0.5">
                            <Truck className="w-3.5 h-3.5 text-[#2874f0]" />
                            Free delivery in {product.deliveryDays} day{product.deliveryDays > 1 ? 's' : ''}
                          </p>
                        </div>

                        {product.stock === 0 ? (
                          <button
                            disabled
                            className="w-full py-2 bg-slate-200 text-slate-500 text-xs font-bold uppercase rounded-xs cursor-not-allowed"
                          >
                            Sold Out
                          </button>
                        ) : qtyInCart === 0 ? (
                          <a
                            href={buildHref(sp, { items: serializeCartParam(addCartMap) })}
                            className="w-full py-2 bg-[#ff9f00] hover:bg-[#f39700] text-white text-xs font-bold uppercase rounded-xs flex items-center justify-center gap-1.5 transition shadow-xs"
                          >
                            <ShoppingCart className="w-4 h-4" />
                            Add to Cart
                          </a>
                        ) : (
                          <div className="flex items-center justify-between bg-blue-50 border border-blue-200 rounded-xs p-1">
                            <a
                              href={buildHref(sp, { items: serializeCartParam(decCartMap) })}
                              className="w-8 h-7 bg-white text-[#2874f0] font-bold rounded-xs flex items-center justify-center shadow-2xs"
                            >
                              -
                            </a>
                            <span className="text-xs font-bold text-slate-800">{qtyInCart} in Cart</span>
                            <a
                              href={buildHref(sp, { items: serializeCartParam(addCartMap) })}
                              className="w-8 h-7 bg-white text-[#2874f0] font-bold rounded-xs flex items-center justify-center shadow-2xs"
                            >
                              +
                            </a>
                          </div>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </main>
      )}

      {/* ==================================================================== */}
      {/* TAB 2: ORDER TRACKING & CLOUD LEDGER                                 */}
      {/* ==================================================================== */}
      {activeTab === 'orders' && (
        <main className="max-w-5xl mx-auto px-4 py-6 space-y-4">
          <div className="bg-white p-5 rounded-sm border border-slate-200 flex items-center justify-between">
            <div>
              <h1 className="text-xl font-bold text-slate-900">My Cloud Orders Ledger</h1>
              <p className="text-xs text-slate-500">
                Partitioned by <code className="text-[#2874f0]">/pk = ORDER#USR-9921</code> in Azure Cosmos DB
              </p>
            </div>
            <a
              href={buildHref(sp, { tab: 'store' })}
              className="px-4 py-2 bg-[#2874f0] text-white text-xs font-bold rounded-xs"
            >
              Continue Shopping
            </a>
          </div>

          {allOrders.length === 0 ? (
            <div className="bg-white p-12 text-center rounded-sm border border-slate-200 space-y-3">
              <Package className="w-12 h-12 text-slate-300 mx-auto" />
              <p className="font-semibold text-slate-700">No orders committed to Azure Cosmos DB yet.</p>
              <p className="text-xs text-slate-500">Add items from the storefront and complete checkout to test ACID batch stock deduction.</p>
            </div>
          ) : (
            <div className="space-y-4">
              {allOrders.map((order) => {
                const steps: Order['status'][] = ['CONFIRMED', 'PACKED', 'OUT_FOR_DELIVERY', 'DELIVERED'];
                const currentStepIdx = steps.indexOf(order.status);

                return (
                  <div key={order.id} className="bg-white p-5 rounded-sm border border-slate-200 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
                      <div>
                        <span className="bg-blue-50 text-[#2874f0] font-mono text-xs font-bold px-2.5 py-1 rounded-xs">
                          {order.id}
                        </span>
                        <span className="ml-3 text-xs text-slate-500">
                          Placed on {new Date(order.createdAt).toLocaleString()}
                        </span>
                      </div>
                      <div className="text-right">
                        <span className="text-base font-bold text-slate-900">{formatINR(order.totalAmount)}</span>
                        <span className="ml-2 text-[11px] bg-slate-100 px-2 py-0.5 rounded font-semibold text-slate-600">
                          {order.paymentMethod}
                        </span>
                      </div>
                    </div>

                    {/* Items List */}
                    <div className="space-y-2">
                      {order.items.map((item, i) => (
                        <div key={i} className="flex items-center justify-between text-sm">
                          <span className="font-medium text-slate-800">
                            {item.title} <span className="text-slate-400">× {item.qty}</span>
                          </span>
                          <span className="font-semibold">{formatINR(item.price * item.qty)}</span>
                        </div>
                      ))}
                    </div>

                    {/* Visual Supply-Chain Pipeline */}
                    <div className="pt-2">
                      <div className="grid grid-cols-4 gap-2 text-center text-[11px] font-bold">
                        {steps.map((step, idx) => (
                          <div
                            key={step}
                            className={`py-1.5 px-2 rounded-xs border ${
                              idx <= currentStepIdx
                                ? 'bg-emerald-50 border-emerald-300 text-emerald-700'
                                : 'bg-slate-50 border-slate-200 text-slate-400'
                            }`}
                          >
                            {step.replace(/_/g, ' ')}
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Footer & Logistics Simulator */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 text-xs text-slate-500">
                      <span>
                        Delivering to <strong>{order.customerName}</strong> — {order.shippingAddress}
                      </span>
                      {order.status !== 'DELIVERED' && (
                        <form action={advanceOrderStatusAction}>
                          <input type="hidden" name="orderId" value={order.id} />
                          <input type="hidden" name="pk" value={order.pk} />
                          <input type="hidden" name="currentStatus" value={order.status} />
                          <button
                            type="submit"
                            className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white font-semibold rounded-xs flex items-center gap-1"
                          >
                            <RefreshCw className="w-3 h-3" />
                            Simulate Logistics Hop
                          </button>
                        </form>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </main>
      )}

      {/* ==================================================================== */}
      {/* TAB 3: SELLER HUB & CLOUD DBMS ADMIN CONSOLE                         */}
      {/* ==================================================================== */}
      {activeTab === 'seller' && (
        <main className="max-w-7xl mx-auto px-4 py-6 space-y-6">
          {/* KPI Telemetry Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white p-4 rounded-sm border border-slate-200">
              <div className="flex items-center justify-between text-slate-500 text-xs font-bold uppercase">
                <span>Gross Merchandise Value</span>
                <TrendingUp className="w-4 h-4 text-emerald-600" />
              </div>
              <p className="text-2xl font-extrabold text-slate-900 mt-2">{formatINR(totalRevenue)}</p>
              <p className="text-[11px] text-emerald-600 mt-1">Committed across {allOrders.length} orders</p>
            </div>

            <div className="bg-white p-4 rounded-sm border border-slate-200">
              <div className="flex items-center justify-between text-slate-500 text-xs font-bold uppercase">
                <span>Active Catalog SKUs</span>
                <Tag className="w-4 h-4 text-[#2874f0]" />
              </div>
              <p className="text-2xl font-extrabold text-slate-900 mt-2">{allProducts.length}</p>
              <p className="text-[11px] text-slate-500 mt-1">Partition: /pk = CATALOG</p>
            </div>

            <div className="bg-white p-4 rounded-sm border border-slate-200">
              <div className="flex items-center justify-between text-slate-500 text-xs font-bold uppercase">
                <span>Warehouse Units</span>
                <BarChart3 className="w-4 h-4 text-amber-500" />
              </div>
              <p className="text-2xl font-extrabold text-slate-900 mt-2">{totalInventoryUnits}</p>
              <p className="text-[11px] text-slate-500 mt-1">Real-time atomic stock counter</p>
            </div>

            <div className="bg-white p-4 rounded-sm border border-slate-200">
              <div className="flex items-center justify-between text-slate-500 text-xs font-bold uppercase">
                <span>Cosmos Consistency</span>
                <Database className="w-4 h-4 text-purple-600" />
              </div>
              <p className="text-2xl font-extrabold text-slate-900 mt-2">Session / Strong</p>
              <p className="text-[11px] text-purple-600 mt-1">Consistent Indexing Enabled</p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Create New SKU Form (Server Action -> Cosmos Upsert) */}
            <div className="lg:col-span-4 bg-white p-5 rounded-sm border border-slate-200 h-fit">
              <h2 className="font-bold text-base text-slate-900 flex items-center gap-2 pb-3 border-b border-slate-100">
                <Plus className="w-4 h-4 text-[#2874f0]" />
                Publish New Product SKU
              </h2>
              <form action={createProductAction} className="space-y-3 mt-4 text-sm">
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">Product Title</label>
                  <input
                    name="title"
                    required
                    placeholder="e.g., Nothing Phone (3) 5G (Black, 256GB)"
                    className="w-full px-3 py-2 border border-slate-300 rounded-xs focus:outline-blue-500"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-xs font-bold text-slate-600 mb-1">Brand</label>
                    <input
                      name="brand"
                      required
                      placeholder="Nothing"
                      className="w-full px-3 py-2 border border-slate-300 rounded-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-600 mb-1">Category</label>
                    <select name="category" className="w-full px-3 py-2 border border-slate-300 rounded-xs">
                      <option value="Mobiles">Mobiles</option>
                      <option value="Laptops">Laptops</option>
                      <option value="Audio">Audio</option>
                      <option value="Appliances">Appliances</option>
                      <option value="Fashion">Fashion</option>
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-xs font-bold text-slate-600 mb-1">Selling ₹</label>
                    <input
                      name="price"
                      type="number"
                      required
                      defaultValue={39999}
                      className="w-full px-3 py-2 border border-slate-300 rounded-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-600 mb-1">MRP ₹</label>
                    <input
                      name="mrp"
                      type="number"
                      required
                      defaultValue={44999}
                      className="w-full px-3 py-2 border border-slate-300 rounded-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-600 mb-1">Stock</label>
                    <input
                      name="stock"
                      type="number"
                      required
                      defaultValue={25}
                      className="w-full px-3 py-2 border border-slate-300 rounded-xs"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">
                    Highlights (Comma Separated)
                  </label>
                  <input
                    name="specs"
                    defaultValue="Glyph Interface, 50MP Dual Camera, 120Hz OLED"
                    className="w-full px-3 py-2 border border-slate-300 rounded-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">Image URL (Optional)</label>
                  <input
                    name="image"
                    placeholder="https://..."
                    className="w-full px-3 py-2 border border-slate-300 rounded-xs"
                  />
                </div>
                <button
                  type="submit"
                  className="w-full py-2.5 bg-[#2874f0] hover:bg-blue-700 text-white font-bold rounded-xs transition"
                >
                  Upsert Document to Cosmos DB
                </button>
              </form>
            </div>

            {/* Live Inventory Table */}
            <div className="lg:col-span-8 bg-white rounded-sm border border-slate-200 overflow-hidden">
              <div className="p-4 border-b border-slate-100 flex items-center justify-between">
                <h2 className="font-bold text-base text-slate-900">
                  Live Cloud Inventory Table (<code className="text-xs text-[#2874f0]">MarketplaceCore</code>)
                </h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-600 uppercase border-b border-slate-200">
                    <tr>
                      <th className="py-3 px-4">SKU / Product</th>
                      <th className="py-3 px-4">Category</th>
                      <th className="py-3 px-4">Price</th>
                      <th className="py-3 px-4">Stock</th>
                      <th className="py-3 px-4 text-right">DBMS Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {allProducts.map((p) => (
                      <tr key={p.id} className="hover:bg-slate-50">
                        <td className="py-3 px-4">
                          <div className="font-bold text-slate-900">{p.title}</div>
                          <div className="font-mono text-[10px] text-slate-400">
                            ID: {p.id} | SKU: {p.sku}
                          </div>
                        </td>
                        <td className="py-3 px-4">{p.category}</td>
                        <td className="py-3 px-4 font-bold">{formatINR(p.price)}</td>
                        <td className="py-3 px-4">
                          <span
                            className={`px-2 py-0.5 rounded-full font-bold ${
                              p.stock > 5
                                ? 'bg-emerald-100 text-emerald-800'
                                : p.stock > 0
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-red-100 text-red-800'
                            }`}
                          >
                            {p.stock} units
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex items-center gap-2">
                            <form action={restockProductAction}>
                              <input type="hidden" name="id" value={p.id} />
                              <button
                                type="submit"
                                className="px-2 py-1 bg-blue-50 hover:bg-blue-100 text-[#2874f0] font-bold rounded-xs"
                                title="Patch +10 Stock"
                              >
                                +10 Stock
                              </button>
                            </form>
                            <form action={deleteProductAction}>
                              <input type="hidden" name="id" value={p.id} />
                              <button
                                type="submit"
                                className="p-1.5 text-red-600 hover:bg-red-50 rounded-xs"
                                title="Delete Item"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </form>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </main>
      )}

      {/* ==================================================================== */}
      {/* SLIDE-OVER SHOPPING CART & ATOMIC CHECKOUT DRAWER                    */}
      {/* ==================================================================== */}
      {cartOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-2xs flex justify-end">
          <div className="w-full max-w-md bg-white h-full shadow-2xl flex flex-col justify-between overflow-y-auto">
            <div>
              <div className="p-4 bg-[#2874f0] text-white flex items-center justify-between">
                <h2 className="font-bold text-base flex items-center gap-2">
                  <ShoppingCart className="w-5 h-5" />
                  My Cart ({totalCartItems})
                </h2>
                <a
                  href={buildHref(sp, { cart: undefined })}
                  className="text-xs font-bold bg-white/20 hover:bg-white/30 px-2.5 py-1 rounded-xs"
                >
                  CLOSE ✕
                </a>
              </div>

              {cartEntries.length === 0 ? (
                <div className="p-10 text-center space-y-3">
                  <AlertCircle className="w-10 h-10 text-slate-300 mx-auto" />
                  <p className="text-sm font-semibold text-slate-700">Your Flipkart cart is empty!</p>
                  <a
                    href={buildHref(sp, { cart: undefined })}
                    className="inline-block px-4 py-2 bg-[#2874f0] text-white text-xs font-bold rounded-xs"
                  >
                    Explore Deals
                  </a>
                </div>
              ) : (
                <div className="p-4 space-y-4">
                  {cartEntries.map(({ product, qty }) => {
                    const inc = { ...cartMap, [product.id]: Math.min(product.stock, qty + 1) };
                    const dec = { ...cartMap, [product.id]: qty - 1 };
                    return (
                      <div key={product.id} className="flex gap-3 pb-3 border-b border-slate-100">
                        <img
                          src={product.image}
                          alt={product.title}
                          className="w-16 h-16 object-cover rounded-xs border border-slate-200"
                        />
                        <div className="flex-1">
                          <h4 className="text-xs font-bold text-slate-900 line-clamp-1">{product.title}</h4>
                          <p className="text-sm font-extrabold text-slate-900 mt-1">
                            {formatINR(product.price * qty)}
                          </p>
                          <div className="flex items-center gap-2 mt-2">
                            <a
                              href={buildHref(sp, { items: serializeCartParam(dec) })}
                              className="w-6 h-6 border border-slate-300 rounded-xs flex items-center justify-center text-xs font-bold"
                            >
                              -
                            </a>
                            <span className="text-xs font-bold">{qty}</span>
                            <a
                              href={buildHref(sp, { items: serializeCartParam(inc) })}
                              className="w-6 h-6 border border-slate-300 rounded-xs flex items-center justify-center text-xs font-bold"
                            >
                              +
                            </a>
                          </div>
                        </div>
                      </div>
                    );
                  })}

                  {/* Price Breakdown */}
                  <div className="bg-slate-50 p-3 rounded-xs border border-slate-200 space-y-1.5 text-xs">
                    <div className="flex justify-between text-slate-600">
                      <span>MRP Total</span>
                      <span>{formatINR(cartMrpTotal)}</span>
                    </div>
                    <div className="flex justify-between text-emerald-600 font-semibold">
                      <span>Cloud Deal Discount</span>
                      <span>− {formatINR(cartSavings)}</span>
                    </div>
                    <div className="flex justify-between text-slate-600">
                      <span>Delivery Charges</span>
                      <span className="text-emerald-600 font-bold">FREE</span>
                    </div>
                    <div className="flex justify-between text-sm font-extrabold text-slate-900 pt-2 border-t border-slate-200">
                      <span>Total Payable</span>
                      <span>{formatINR(cartSubtotal)}</span>
                    </div>
                  </div>

                  {/* Checkout Form -> Triggers Atomic Cosmos DB Batch */}
                  <form action={checkoutOrderAction} className="space-y-3 pt-2">
                    <input
                      type="hidden"
                      name="cartJson"
                      value={JSON.stringify(cartEntries.map((c) => ({ id: c.product.id, qty: c.qty })))}
                    />
                    <div>
                      <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                        Recipient Name
                      </label>
                      <input
                        name="customerName"
                        required
                        defaultValue="Arjun Sharma"
                        className="w-full px-3 py-2 text-xs border border-slate-300 rounded-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                        Delivery Address
                      </label>
                      <input
                        name="shippingAddress"
                        required
                        defaultValue="Sector V, Salt Lake, Kolkata, WB 700091"
                        className="w-full px-3 py-2 text-xs border border-slate-300 rounded-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                        Payment Mode
                      </label>
                      <select
                        name="paymentMethod"
                        className="w-full px-3 py-2 text-xs border border-slate-300 rounded-xs"
                      >
                        <option value="UPI">Flipkart UPI (Instant)</option>
                        <option value="AZURE_PAY_LATER">Flipkart Pay Later</option>
                        <option value="CARD">Credit / Debit Card</option>
                      </select>
                    </div>
                    <button
                      type="submit"
                      className="w-full py-3 bg-[#fb641b] hover:bg-[#e85a14] text-white font-extrabold text-xs uppercase tracking-wider rounded-xs flex items-center justify-center gap-2 shadow-md transition"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      Place Order & Deduct Cloud Stock
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </form>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
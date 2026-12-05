'use client';

import React, { useState, useMemo } from 'react';
import {
  useReactTable,
  getCoreRowModel,
  getSortedRowModel,
  flexRender,
  createColumnHelper,
  SortingState,
} from '@tanstack/react-table';
import {
  Warehouse,
  Package,
  AlertTriangle,
  ArrowRightLeft,
  Truck,
  History,
  Search,
  ChevronRight,
  RotateCcw,
  CheckCircle2,
  Database,
  Layers,
} from 'lucide-react';
// 1. NORMALIZED 3NF TYPES (Mirroring PostgreSQL Schema & Kysely Interfaces)
interface WarehouseEntity {
  id: string;
  code: string;
  name: string;
  region: string;
}

interface StockItemEntity {
  id: string;
  sku: string;
  name: string;
  category: string;
  reorder_threshold: number;
  unit_cost_cents: number;
}

type MovementType = 'INBOUND_PO' | 'OUTBOUND_ORDER' | 'TRANSFER_IN' | 'TRANSFER_OUT' | 'ADJUSTMENT';

interface StockMovementEntity {
  id: string;
  warehouse_id: string;
  stock_item_id: string;
  movement_type: MovementType;
  quantity_delta: number;
  reference_code: string;
  created_at: string;
}

interface OrderItemEntity {
  id: string;
  order_id: string;
  stock_item_id: string;
  quantity_ordered: number;
}

interface OrderEntity {
  id: string;
  order_number: string;
  customer: string;
  status: 'PENDING' | 'PARTIALLY_FULFILLED' | 'FULFILLED';
  created_at: string;
}

interface OrderFulfillmentEntity {
  id: string;
  order_item_id: string;
  warehouse_id: string;
  quantity_shipped: number;
  tracking_number: string;
  shipped_at: string;
}

// Materialized View Row Shape (mv_warehouse_stock_levels)
interface MaterializedStockRow {
  composite_key: string;
  warehouse_id: string;
  warehouse_code: string;
  warehouse_name: string;
  stock_item_id: string;
  sku: string;
  item_name: string;
  category: string;
  reorder_threshold: number;
  current_stock: number;
  last_movement_at: string | null;
}

// 2. INITIAL SEED DATA (3NF Normalized Tables)

const INITIAL_WAREHOUSES: WarehouseEntity[] = [
  { id: 'wh-1', code: 'US-EAST-01', name: 'Newark Fulfillment Hub', region: 'North America' },
  { id: 'wh-2', code: 'EU-CENT-02', name: 'Frankfurt Logistics Center', region: 'Europe' },
  { id: 'wh-3', code: 'AP-SOUTH-01', name: 'Mumbai Distribution Center', region: 'Asia-Pacific' },
];

const INITIAL_ITEMS: StockItemEntity[] = [
  { id: 'item-1', sku: 'SRV-NVME-4TB', name: 'Enterprise NVMe SSD 4TB', category: 'Storage', reorder_threshold: 25, unit_cost_cents: 42000 },
  { id: 'item-2', sku: 'NET-SFP28-100G', name: '100GbE QSFP28 Optical Transceiver', category: 'Networking', reorder_threshold: 40, unit_cost_cents: 18500 },
  { id: 'item-3', sku: 'CPU-EPYC-9654', name: 'AMD EPYC 96-Core Processor', category: 'Compute', reorder_threshold: 10, unit_cost_cents: 650000 },
  { id: 'item-4', sku: 'RAM-DDR5-128G', name: '128GB ECC DDR5-4800 RDIMM', category: 'Memory', reorder_threshold: 30, unit_cost_cents: 54000 },
  { id: 'item-5', sku: 'PWR-PSU-1600W', name: '1600W Titanium Redundant PSU', category: 'Power', reorder_threshold: 15, unit_cost_cents: 31000 },
  { id: 'item-6', sku: 'CBL-DAC-3M', name: '3m Twinax Direct Attach Copper Cable', category: 'Networking', reorder_threshold: 50, unit_cost_cents: 4500 },
];

const INITIAL_MOVEMENTS: StockMovementEntity[] = [
  { id: 'mov-1', warehouse_id: 'wh-1', stock_item_id: 'item-1', movement_type: 'INBOUND_PO', quantity_delta: 80, reference_code: 'PO-2026-881', created_at: '2026-12-01T09:00:00Z' },
  { id: 'mov-2', warehouse_id: 'wh-1', stock_item_id: 'item-1', movement_type: 'OUTBOUND_ORDER', quantity_delta: -62, reference_code: 'ORD-9012', created_at: '2026-12-03T14:20:00Z' },
  { id: 'mov-3', warehouse_id: 'wh-2', stock_item_id: 'item-1', movement_type: 'INBOUND_PO', quantity_delta: 45, reference_code: 'PO-2026-882', created_at: '2026-12-02T11:15:00Z' },
  { id: 'mov-4', warehouse_id: 'wh-3', stock_item_id: 'item-1', movement_type: 'INBOUND_PO', quantity_delta: 12, reference_code: 'PO-2026-883', created_at: '2026-12-02T16:40:00Z' },
  { id: 'mov-5', warehouse_id: 'wh-1', stock_item_id: 'item-2', movement_type: 'INBOUND_PO', quantity_delta: 120, reference_code: 'PO-2026-885', created_at: '2026-12-01T10:30:00Z' },
  { id: 'mov-6', warehouse_id: 'wh-2', stock_item_id: 'item-2', movement_type: 'INBOUND_PO', quantity_delta: 28, reference_code: 'PO-2026-886', created_at: '2026-12-02T08:00:00Z' },
  { id: 'mov-7', warehouse_id: 'wh-3', stock_item_id: 'item-2', movement_type: 'INBOUND_PO', quantity_delta: 65, reference_code: 'PO-2026-887', created_at: '2026-12-03T09:10:00Z' },
  { id: 'mov-8', warehouse_id: 'wh-1', stock_item_id: 'item-3', movement_type: 'INBOUND_PO', quantity_delta: 18, reference_code: 'PO-2026-890', created_at: '2026-12-01T13:00:00Z' },
  { id: 'mov-9', warehouse_id: 'wh-2', stock_item_id: 'item-3', movement_type: 'INBOUND_PO', quantity_delta: 6, reference_code: 'PO-2026-891', created_at: '2026-12-02T15:00:00Z' },
  { id: 'mov-10', warehouse_id: 'wh-1', stock_item_id: 'item-4', movement_type: 'INBOUND_PO', quantity_delta: 95, reference_code: 'PO-2026-892', created_at: '2026-12-03T10:00:00Z' },
  { id: 'mov-11', warehouse_id: 'wh-3', stock_item_id: 'item-4', movement_type: 'INBOUND_PO', quantity_delta: 22, reference_code: 'PO-2026-893', created_at: '2026-12-04T07:30:00Z' },
  { id: 'mov-12', warehouse_id: 'wh-2', stock_item_id: 'item-5', movement_type: 'INBOUND_PO', quantity_delta: 34, reference_code: 'PO-2026-895', created_at: '2026-12-04T11:00:00Z' },
  { id: 'mov-13', warehouse_id: 'wh-1', stock_item_id: 'item-6', movement_type: 'INBOUND_PO', quantity_delta: 210, reference_code: 'PO-2026-899', created_at: '2026-12-04T12:45:00Z' },
  { id: 'mov-14', warehouse_id: 'wh-3', stock_item_id: 'item-6', movement_type: 'INBOUND_PO', quantity_delta: 35, reference_code: 'PO-2026-900', created_at: '2026-12-04T16:00:00Z' },
];

const INITIAL_ORDERS: OrderEntity[] = [
  { id: 'ord-1', order_number: 'ORD-2026-9041', customer: 'Apex Cloud Systems', status: 'PARTIALLY_FULFILLED', created_at: '2026-12-04T09:15:00Z' },
  { id: 'ord-2', order_number: 'ORD-2026-9042', customer: 'Vanguard AI Labs', status: 'PENDING', created_at: '2026-12-05T02:40:00Z' },
];

const INITIAL_ORDER_ITEMS: OrderItemEntity[] = [
  { id: 'oi-1', order_id: 'ord-1', stock_item_id: 'item-1', quantity_ordered: 30 },
  { id: 'oi-2', order_id: 'ord-1', stock_item_id: 'item-2', quantity_ordered: 50 },
  { id: 'oi-3', order_id: 'ord-2', stock_item_id: 'item-3', quantity_ordered: 12 },
  { id: 'oi-4', order_id: 'ord-2', stock_item_id: 'item-4', quantity_ordered: 40 },
];

const INITIAL_FULFILLMENTS: OrderFulfillmentEntity[] = [
  { id: 'ful-1', order_item_id: 'oi-1', warehouse_id: 'wh-1', quantity_shipped: 10, tracking_number: '1Z999AA10123456784', shipped_at: '2026-12-04T15:00:00Z' },
];

// 3. MAIN APPLICATION COMPONENT (Single-File Full-Stack Simulation)

const columnHelper = createColumnHelper<MaterializedStockRow>();

export default function DistributedInventorySystem() {
  // Normalized State Tables
  const [warehouses] = useState<WarehouseEntity[]>(INITIAL_WAREHOUSES);
  const [stockItems] = useState<StockItemEntity[]>(INITIAL_ITEMS);
  const [movements, setMovements] = useState<StockMovementEntity[]>(INITIAL_MOVEMENTS);
  const [orders, setOrders] = useState<OrderEntity[]>(INITIAL_ORDERS);
  const [orderItems] = useState<OrderItemEntity[]>(INITIAL_ORDER_ITEMS);
  const [fulfillments, setFulfillments] = useState<OrderFulfillmentEntity[]>(INITIAL_FULFILLMENTS);

  // URL-Simulated Query & Keyset Cursor Pagination State
  const [warehouseFilter, setWarehouseFilter] = useState<string>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [lowStockOnly, setLowStockOnly] = useState<boolean>(false);
  const [cursorKey, setCursorKey] = useState<string | null>(null);
  const [sorting, setSorting] = useState<SortingState>([]);
  const PAGE_SIZE = 6;

  // Interactive Drawer / Modal States
  const [activeTab, setActiveTab] = useState<'INVENTORY' | 'FULFILLMENT' | 'TRANSFER'>('INVENTORY');
  const [selectedAuditTarget, setSelectedAuditTarget] = useState<{ warehouseId: string; itemId: string } | null>(null);
  const [toastMessage, setToastMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Partial Fulfillment Form State
  const [selectedOrderItemId, setSelectedOrderItemId] = useState<string>('oi-1');
  const [shipWarehouseId, setShipWarehouseId] = useState<string>('wh-2');
  const [shipQty, setShipQty] = useState<number>(10);

  // Inter-Warehouse Transfer Form State
  const [transferItemId, setTransferItemId] = useState<string>('item-1');
  const [fromWhId, setFromWhId] = useState<string>('wh-2');
  const [toWhId, setToWhId] = useState<string>('wh-3');
  const [transferQty, setTransferQty] = useState<number>(15);

  const showToast = (type: 'success' | 'error', text: string) => {
    setToastMessage({ type, text });
    setTimeout(() => setToastMessage(null), 4000);
  };

  // MATERIALIZED VIEW COMPUTATION (mv_warehouse_stock_levels)
  // Aggregates CROSS JOIN(warehouses, stock_items) LEFT JOIN stock_movements
  const materializedStockView = useMemo<MaterializedStockRow[]>(() => {
    const rows: MaterializedStockRow[] = [];

    for (const wh of warehouses) {
      for (const item of stockItems) {
        const itemMovements = movements.filter(
          (m) => m.warehouse_id === wh.id && m.stock_item_id === item.id
        );
        const currentStock = itemMovements.reduce((sum, m) => sum + m.quantity_delta, 0);
        const lastMovement =
          itemMovements.length > 0
            ? itemMovements.reduce((latest, m) =>
                m.created_at > latest ? m.created_at : latest
              , itemMovements[0].created_at)
            : null;

        rows.push({
          composite_key: `${item.sku}::${wh.code}`,
          warehouse_id: wh.id,
          warehouse_code: wh.code,
          warehouse_name: wh.name,
          stock_item_id: item.id,
          sku: item.sku,
          item_name: item.name,
          category: item.category,
          reorder_threshold: item.reorder_threshold,
          current_stock: currentStock,
          last_movement_at: lastMovement,
        });
      }
    }

    // Sort deterministically for Keyset Cursor Pagination: (sku ASC, warehouse_code ASC)
    return rows.sort((a, b) => a.composite_key.localeCompare(b.composite_key));
  }, [warehouses, stockItems, movements]);

  // FILTERING & KEYSET (CURSOR) PAGINATION ENGINE (No OFFSET!)
  const { paginatedItems, nextCursor, totalFilteredCount, lowStockCount } = useMemo(() => {
    const lowCount = materializedStockView.filter(
      (r) => r.current_stock <= r.reorder_threshold
    ).length;

    const filtered = materializedStockView.filter((row) => {
      if (warehouseFilter !== 'ALL' && row.warehouse_id !== warehouseFilter) return false;
      if (categoryFilter !== 'ALL' && row.category !== categoryFilter) return false;
      if (lowStockOnly && row.current_stock > row.reorder_threshold) return false;
      if (searchQuery.trim() !== '') {
        const q = searchQuery.toLowerCase();
        if (!row.sku.toLowerCase().includes(q) && !row.item_name.toLowerCase().includes(q)) {
          return false;
        }
      }
      return true;
    });

    // Keyset Cursor Filter: WHERE (sku, warehouse_code) > cursorKey
    const afterCursor = cursorKey
      ? filtered.filter((row) => row.composite_key > cursorKey)
      : filtered;

    const pageSlice = afterCursor.slice(0, PAGE_SIZE);
    const hasMore = afterCursor.length > PAGE_SIZE;
    const next = hasMore && pageSlice.length > 0 ? pageSlice[pageSlice.length - 1].composite_key : null;

    return {
      paginatedItems: pageSlice,
      nextCursor: next,
      totalFilteredCount: filtered.length,
      lowStockCount: lowCount,
    };
  }, [materializedStockView, warehouseFilter, categoryFilter, lowStockOnly, searchQuery, cursorKey]);

  // CTE RUNNING BALANCE AUDIT TRAIL QUERY
  const auditTrail = useMemo(() => {
    if (!selectedAuditTarget) return [];
    const relevant = movements
      .filter(
        (m) =>
          m.warehouse_id === selectedAuditTarget.warehouseId &&
          m.stock_item_id === selectedAuditTarget.itemId
      )
      .sort((a, b) => a.created_at.localeCompare(b.created_at));

    let running = 0;
    const withBalance = relevant.map((m) => {
      running += m.quantity_delta;
      return { ...m, running_balance: running };
    });

    return withBalance.reverse();
  }, [movements, selectedAuditTarget]);
  // TRANSACTIONAL ACTION 1: PARTIAL ORDER FULFILLMENT
  const handleShipPartialOrder = (e: React.FormEvent) => {
    e.preventDefault();
    const targetOrderItem = orderItems.find((oi) => oi.id === selectedOrderItemId);
    if (!targetOrderItem) return;

    const alreadyShipped = fulfillments
      .filter((f) => f.order_item_id === targetOrderItem.id)
      .reduce((sum, f) => sum + f.quantity_shipped, 0);
    const remainingToShip = targetOrderItem.quantity_ordered - alreadyShipped;

    if (shipQty <= 0 || shipQty > remainingToShip) {
      showToast('error', `Invalid quantity. Remaining unshipped units: ${remainingToShip}`);
      return;
    }

    // Verify warehouse stock availability (Row-level lock check simulation)
    const stockRow = materializedStockView.find(
      (r) => r.warehouse_id === shipWarehouseId && r.stock_item_id === targetOrderItem.stock_item_id
    );
    if (!stockRow || stockRow.current_stock < shipQty) {
      showToast(
        'error',
        `Insufficient stock in ${stockRow?.warehouse_code ?? 'warehouse'} (Available: ${stockRow?.current_stock ?? 0})`
      );
      return;
    }

    const parentOrder = orders.find((o) => o.id === targetOrderItem.order_id)!;
    const newFulfillmentId = `ful-${Date.now()}`;
    const tracking = `1Z999AA${Math.floor(100000000 + Math.random() * 900000000)}`;
    const nowIso = new Date().toISOString();

    // 1. Insert order_fulfillments record
    const updatedFulfillments: OrderFulfillmentEntity[] = [
      ...fulfillments,
      {
        id: newFulfillmentId,
        order_item_id: targetOrderItem.id,
        warehouse_id: shipWarehouseId,
        quantity_shipped: shipQty,
        tracking_number: tracking,
        shipped_at: nowIso,
      },
    ];
    setFulfillments(updatedFulfillments);

    // 2. Append immutable negative stock_movement
    setMovements((prev) => [
      ...prev,
      {
        id: `mov-${Date.now()}`,
        warehouse_id: shipWarehouseId,
        stock_item_id: targetOrderItem.stock_item_id,
        movement_type: 'OUTBOUND_ORDER',
        quantity_delta: -shipQty,
        reference_code: `${parentOrder.order_number} (${tracking.slice(0, 10)}...)`,
        created_at: nowIso,
      },
    ]);

    // 3. Recalculate Parent Order Status (PARTIALLY_FULFILLED vs FULFILLED)
    const allItemsForOrder = orderItems.filter((oi) => oi.order_id === parentOrder.id);
    const totalOrdered = allItemsForOrder.reduce((s, oi) => s + oi.quantity_ordered, 0);
    const totalShippedAfter = allItemsForOrder.reduce((s, oi) => {
      const shippedForLine = updatedFulfillments
        .filter((f) => f.order_item_id === oi.id)
        .reduce((ls, f) => ls + f.quantity_shipped, 0);
      return s + shippedForLine;
    }, 0);

    setOrders((prev) =>
      prev.map((o) =>
        o.id === parentOrder.id
          ? { ...o, status: totalShippedAfter >= totalOrdered ? 'FULFILLED' : 'PARTIALLY_FULFILLED' }
          : o
      )
    );

    showToast('success', `Shipped ${shipQty} units from ${stockRow.warehouse_code} • Tracking: ${tracking}`);
  };
  // TRANSACTIONAL ACTION 2: DOUBLE-ENTRY INTER-WAREHOUSE TRANSFER
  const handleWarehouseTransfer = (e: React.FormEvent) => {
    e.preventDefault();
    if (fromWhId === toWhId) {
      showToast('error', 'Source and destination warehouses must be different.');
      return;
    }

    const sourceStock = materializedStockView.find(
      (r) => r.warehouse_id === fromWhId && r.stock_item_id === transferItemId
    );
    if (!sourceStock || sourceStock.current_stock < transferQty || transferQty <= 0) {
      showToast('error', `Insufficient stock in source warehouse (Available: ${sourceStock?.current_stock ?? 0}).`);
      return;
    }

    const transferRef = `TRF-${Math.floor(1000 + Math.random() * 9000)}`;
    const nowIso = new Date().toISOString();

    setMovements((prev) => [
      ...prev,
      {
        id: `mov-${Date.now()}-out`,
        warehouse_id: fromWhId,
        stock_item_id: transferItemId,
        movement_type: 'TRANSFER_OUT',
        quantity_delta: -transferQty,
        reference_code: transferRef,
        created_at: nowIso,
      },
      {
        id: `mov-${Date.now()}-in`,
        warehouse_id: toWhId,
        stock_item_id: transferItemId,
        movement_type: 'TRANSFER_IN',
        quantity_delta: transferQty,
        reference_code: transferRef,
        created_at: nowIso,
      },
    ]);

    showToast('success', `Transferred ${transferQty} units (${transferRef}) & refreshed materialized view.`);
  };
  // TANSTACK TABLE CONFIGURATION
  const columns = useMemo(
    () => [
      columnHelper.accessor('sku', {
        header: 'SKU',
        cell: (info) => (
          <span className="font-mono text-xs font-semibold text-slate-900 bg-slate-100 px-2 py-1 rounded">
            {info.getValue()}
          </span>
        ),
      }),
      columnHelper.accessor('item_name', {
        header: 'Product Name',
        cell: (info) => <span className="font-medium text-slate-800">{info.getValue()}</span>,
      }),
      columnHelper.accessor('warehouse_code', {
        header: 'Warehouse',
        cell: (info) => (
          <div className="flex flex-col">
            <span className="font-semibold text-xs text-indigo-700">{info.getValue()}</span>
            <span className="text-[11px] text-slate-500">{info.row.original.warehouse_name}</span>
          </div>
        ),
      }),
      columnHelper.accessor('category', {
        header: 'Category',
        cell: (info) => (
          <span className="text-xs text-slate-600 border border-slate-200 px-2 py-0.5 rounded-full">
            {info.getValue()}
          </span>
        ),
      }),
      columnHelper.accessor('current_stock', {
        header: 'Live Stock',
        cell: (info) => {
          const stock = info.getValue();
          const threshold = info.row.original.reorder_threshold;
          const isLow = stock <= threshold;
          return (
            <div className="flex items-center gap-2">
              <span
                className={`px-2.5 py-0.5 rounded-full text-xs font-bold ${
                  stock === 0
                    ? 'bg-red-100 text-red-800'
                    : isLow
                    ? 'bg-amber-100 text-amber-800'
                    : 'bg-emerald-100 text-emerald-800'
                }`}
              >
                {stock} units
              </span>
              {isLow && (
                <span className="text-[11px] text-amber-700 font-medium">
                  (Min: {threshold})
                </span>
              )}
            </div>
          );
        },
      }),
      columnHelper.display({
        id: 'actions',
        header: 'Ledger Audit',
        cell: (info) => (
          <button
            onClick={() =>
              setSelectedAuditTarget({
                warehouseId: info.row.original.warehouse_id,
                itemId: info.row.original.stock_item_id,
              })
            }
            className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:text-indigo-800 hover:underline"
          >
            <History className="w-3.5 h-3.5" />
            CTE Audit
          </button>
        ),
      }),
    ],
    []
  );

  const table = useReactTable({
    data: paginatedItems,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    manualPagination: true,
    manualFiltering: true,
  });

  // Simulated URL Query String Preview
  const simulatedUrl = useMemo(() => {
    const params = new URLSearchParams();
    if (warehouseFilter !== 'ALL') params.set('warehouse', warehouseFilter);
    if (categoryFilter !== 'ALL') params.set('category', categoryFilter);
    if (lowStockOnly) params.set('lowStock', 'true');
    if (searchQuery) params.set('search', searchQuery);
    if (cursorKey) params.set('cursor', cursorKey);
    const qs = params.toString();
    return `/inventory${qs ? `?${qs}` : ''}`;
  }, [warehouseFilter, categoryFilter, lowStockOnly, searchQuery, cursorKey]);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 font-sans">
      {/* Top Enterprise Header */}
      <header className="bg-slate-900 text-white border-b border-slate-800 px-6 py-4">
        <div className="max-w-7xl mx-auto flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-indigo-600 rounded-lg">
              <Warehouse className="w-6 h-6 text-white" />
            </div>
            <div>
              <h1 className="text-lg font-bold tracking-tight">
                Distributed Inventory & Warehouse Order Fulfillment
              </h1>
              <p className="text-xs text-slate-400">
                3NF Immutable Ledger • Materialized View • Keyset Cursor Pagination
              </p>
            </div>
          </div>

          {/* Live URL State Indicator */}
          <div className="bg-slate-800 border border-slate-700 rounded-md px-3 py-1.5 flex items-center gap-2 text-xs font-mono text-emerald-400 overflow-x-auto">
            <Database className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <span className="text-slate-400">URL:</span>
            <span>{simulatedUrl}</span>
          </div>
        </div>
      </header>

      {/* Toast Notification */}
      {toastMessage && (
        <div className="max-w-7xl mx-auto px-6 pt-4">
          <div
            className={`p-3 rounded-lg border text-sm flex items-center gap-2 ${
              toastMessage.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-red-50 border-red-200 text-red-800'
            }`}
          >
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{toastMessage.text}</span>
          </div>
        </div>
      )}

      <main className="max-w-7xl mx-auto p-6 space-y-6">
        {/* KPI Summary Strip */}
        <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
            <div className="flex items-center justify-between text-slate-500 text-xs font-medium">
              <span>ACTIVE WAREHOUSES</span>
              <Warehouse className="w-4 h-4 text-indigo-600" />
            </div>
            <p className="text-2xl font-bold mt-1">{warehouses.length}</p>
            <p className="text-xs text-slate-400 mt-1">US-EAST, EU-CENT, AP-SOUTH</p>
          </div>

          <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
            <div className="flex items-center justify-between text-slate-500 text-xs font-medium">
              <span>TOTAL PHYSICAL UNITS</span>
              <Package className="w-4 h-4 text-emerald-600" />
            </div>
            <p className="text-2xl font-bold mt-1">
              {materializedStockView.reduce((acc, r) => acc + r.current_stock, 0).toLocaleString()}
            </p>
            <p className="text-xs text-slate-400 mt-1">Aggregated from {movements.length} ledger rows</p>
          </div>

          <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
            <div className="flex items-center justify-between text-slate-500 text-xs font-medium">
              <span>LOW STOCK ALERTS</span>
              <AlertTriangle className="w-4 h-4 text-amber-500" />
            </div>
            <p className="text-2xl font-bold text-amber-600 mt-1">{lowStockCount}</p>
            <p className="text-xs text-slate-400 mt-1">Partial index: current_stock &lt;= threshold</p>
          </div>

          <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
            <div className="flex items-center justify-between text-slate-500 text-xs font-medium">
              <span>OPEN CUSTOMER ORDERS</span>
              <Truck className="w-4 h-4 text-blue-600" />
            </div>
            <p className="text-2xl font-bold mt-1">
              {orders.filter((o) => o.status !== 'FULFILLED').length}
            </p>
            <p className="text-xs text-slate-400 mt-1">Supports multi-warehouse split shipments</p>
          </div>
        </section>

        {/* Navigation Tabs */}
        <div className="flex border-b border-slate-200 gap-6">
          <button
            onClick={() => setActiveTab('INVENTORY')}
            className={`pb-3 text-sm font-semibold border-b-2 transition-colors flex items-center gap-2 ${
              activeTab === 'INVENTORY'
                ? 'border-indigo-600 text-indigo-600'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Layers className="w-4 h-4" />
            Materialized Stock View
          </button>
          <button
            onClick={() => setActiveTab('FULFILLMENT')}
            className={`pb-3 text-sm font-semibold border-b-2 transition-colors flex items-center gap-2 ${
              activeTab === 'FULFILLMENT'
                ? 'border-indigo-600 text-indigo-600'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Truck className="w-4 h-4" />
            Partial Order Fulfillment
          </button>
          <button
            onClick={() => setActiveTab('TRANSFER')}
            className={`pb-3 text-sm font-semibold border-b-2 transition-colors flex items-center gap-2 ${
              activeTab === 'TRANSFER'
                ? 'border-indigo-600 text-indigo-600'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <ArrowRightLeft className="w-4 h-4" />
            Inter-Warehouse Stock Transfer
          </button>
        </div>

        {/* ================================================================== */}
        {/* TAB 1: MATERIALIZED VIEW & TANSTACK DATA TABLE                     */}
        {/* ================================================================== */}
        {activeTab === 'INVENTORY' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className={`${selectedAuditTarget ? 'lg:col-span-2' : 'lg:col-span-3'} space-y-4`}>
              {/* Filter Bar */}
              <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm flex flex-wrap gap-3 items-center justify-between">
                <div className="flex flex-wrap gap-3 items-center">
                  <div className="relative">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                    <input
                      type="text"
                      placeholder="Search SKU or item..."
                      value={searchQuery}
                      onChange={(e) => {
                        setSearchQuery(e.target.value);
                        setCursorKey(null);
                      }}
                      className="pl-9 pr-3 py-1.5 border border-slate-300 rounded-lg text-sm w-56 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>

                  <select
                    value={warehouseFilter}
                    onChange={(e) => {
                      setWarehouseFilter(e.target.value);
                      setCursorKey(null);
                    }}
                    className="border border-slate-300 rounded-lg px-3 py-1.5 text-sm bg-white"
                  >
                    <option value="ALL">All Warehouses</option>
                    {warehouses.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.code} ({w.region})
                      </option>
                    ))}
                  </select>

                  <select
                    value={categoryFilter}
                    onChange={(e) => {
                      setCategoryFilter(e.target.value);
                      setCursorKey(null);
                    }}
                    className="border border-slate-300 rounded-lg px-3 py-1.5 text-sm bg-white"
                  >
                    <option value="ALL">All Categories</option>
                    {Array.from(new Set(stockItems.map((i) => i.category))).map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>

                  <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={lowStockOnly}
                      onChange={(e) => {
                        setLowStockOnly(e.target.checked);
                        setCursorKey(null);
                      }}
                      className="rounded text-indigo-600"
                    />
                    Low Stock Only
                  </label>
                </div>

                <span className="text-xs text-slate-500">
                  Matching rows: <strong>{totalFilteredCount}</strong>
                </span>
              </div>

              {/* TanStack Table */}
              <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-sm text-left">
                    <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-500">
                      {table.getHeaderGroups().map((hg) => (
                        <tr key={hg.id}>
                          {hg.headers.map((header) => (
                            <th
                              key={header.id}
                              onClick={header.column.getToggleSortingHandler()}
                              className="px-4 py-3 font-semibold cursor-pointer select-none hover:bg-slate-100"
                            >
                              <div className="flex items-center gap-1">
                                {flexRender(header.column.columnDef.header, header.getContext())}
                                {{ asc: ' ▲', desc: ' ▼' }[header.column.getIsSorted() as string] ?? null}
                              </div>
                            </th>
                          ))}
                        </tr>
                      ))}
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {table.getRowModel().rows.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="px-4 py-8 text-center text-slate-400">
                            No warehouse inventory records match your filter criteria.
                          </td>
                        </tr>
                      ) : (
                        table.getRowModel().rows.map((row) => (
                          <tr key={row.id} className="hover:bg-slate-50/80 transition-colors">
                            {row.getVisibleCells().map((cell) => (
                              <td key={cell.id} className="px-4 py-3">
                                {flexRender(cell.column.columnDef.cell, cell.getContext())}
                              </td>
                            ))}
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                {/* Keyset Cursor Pagination Footer */}
                <div className="bg-slate-50 px-4 py-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="text-slate-500 font-mono">
                    {cursorKey ? `WHERE (sku, wh) > ('${cursorKey}')` : 'WHERE TRUE (Page 1)'}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => setCursorKey(null)}
                      disabled={!cursorKey}
                      className="inline-flex items-center gap-1 px-3 py-1.5 bg-white border border-slate-300 rounded-md font-medium text-slate-700 disabled:opacity-40 hover:bg-slate-50"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      First Page
                    </button>
                    <button
                      onClick={() => nextCursor && setCursorKey(nextCursor)}
                      disabled={!nextCursor}
                      className="inline-flex items-center gap-1 px-3 py-1.5 bg-indigo-600 text-white rounded-md font-medium disabled:opacity-40 hover:bg-indigo-700"
                    >
                      Next Cursor Page
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* CTE Running Balance Audit Drawer */}
            {selectedAuditTarget && (
              <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 space-y-4 h-fit">
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <div>
                    <h3 className="font-bold text-sm text-slate-900">CTE Ledger Running Balance</h3>
                    <p className="text-xs text-slate-500 font-mono">
                      SUM(quantity_delta) OVER (ORDER BY created_at)
                    </p>
                  </div>
                  <button
                    onClick={() => setSelectedAuditTarget(null)}
                    className="text-xs text-slate-400 hover:text-slate-700"
                  >
                    Close ✕
                  </button>
                </div>

                <div className="space-y-2 max-h-96 overflow-y-auto">
                  {auditTrail.length === 0 ? (
                    <p className="text-xs text-slate-400 py-4 text-center">
                      No movements recorded for this SKU at this warehouse.
                    </p>
                  ) : (
                    auditTrail.map((entry) => (
                      <div
                        key={entry.id}
                        className="p-2.5 rounded-lg border border-slate-100 bg-slate-50 text-xs flex items-center justify-between"
                      >
                        <div>
                          <span
                            className={`font-bold ${
                              entry.quantity_delta > 0 ? 'text-emerald-700' : 'text-rose-700'
                            }`}
                          >
                            {entry.quantity_delta > 0 ? `+${entry.quantity_delta}` : entry.quantity_delta}
                          </span>{' '}
                          <span className="font-semibold text-slate-700">{entry.movement_type}</span>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            Ref: {entry.reference_code}
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="text-[11px] text-slate-400">Balance</div>
                          <div className="font-mono font-bold text-slate-900">
                            {entry.running_balance}
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* ================================================================== */}
        {/* TAB 2: PARTIAL ORDER FULFILLMENT                                   */}
        {/* ================================================================== */}
        {activeTab === 'FULFILLMENT' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Order Status Cards */}
            <div className="lg:col-span-2 space-y-4">
              {orders.map((order) => {
                const lines = orderItems.filter((oi) => oi.order_id === order.id);
                return (
                  <div
                    key={order.id}
                    className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-4"
                  >
                    <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-bold text-sm">{order.order_number}</span>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                              order.status === 'FULFILLED'
                                ? 'bg-emerald-100 text-emerald-800'
                                : order.status === 'PARTIALLY_FULFILLED'
                                ? 'bg-blue-100 text-blue-800'
                                : 'bg-slate-100 text-slate-700'
                            }`}
                          >
                            {order.status}
                          </span>
                        </div>
                        <p className="text-xs text-slate-500 mt-0.5">Customer: {order.customer}</p>
                      </div>
                    </div>

                    <div className="space-y-3">
                      {lines.map((line) => {
                        const item = stockItems.find((i) => i.id === line.stock_item_id)!;
                        const lineFulfillments = fulfillments.filter(
                          (f) => f.order_item_id === line.id
                        );
                        const shippedSum = lineFulfillments.reduce(
                          (s, f) => s + f.quantity_shipped,
                          0
                        );
                        const pct = Math.min(100, Math.round((shippedSum / line.quantity_ordered) * 100));

                        return (
                          <div key={line.id} className="p-3 rounded-lg bg-slate-50 border border-slate-100 space-y-2">
                            <div className="flex justify-between text-xs">
                              <span className="font-semibold text-slate-800">
                                {item.sku} — {item.name}
                              </span>
                              <span className="font-mono font-bold">
                                {shippedSum} / {line.quantity_ordered} shipped ({pct}%)
                              </span>
                            </div>
                            <div className="w-full bg-slate-200 h-2 rounded-full overflow-hidden">
                              <div
                                className="bg-indigo-600 h-full transition-all"
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                            {lineFulfillments.length > 0 && (
                              <div className="text-[11px] text-slate-500 space-y-1 pt-1">
                                {lineFulfillments.map((f) => {
                                  const wh = warehouses.find((w) => w.id === f.warehouse_id);
                                  return (
                                    <div key={f.id} className="flex justify-between">
                                      <span>
                                        • Shipped <strong>{f.quantity_shipped}</strong> from{' '}
                                        <strong>{wh?.code}</strong>
                                      </span>
                                      <span className="font-mono">{f.tracking_number}</span>
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Dispatch Partial Shipment Form */}
            <form
              onSubmit={handleShipPartialOrder}
              className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-4 h-fit"
            >
              <h3 className="font-bold text-sm text-slate-900 border-b border-slate-100 pb-3">
                Dispatch Partial Shipment
              </h3>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Order Line Item
                </label>
                <select
                  value={selectedOrderItemId}
                  onChange={(e) => setSelectedOrderItemId(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-xs bg-white"
                >
                  {orderItems.map((oi) => {
                    const ord = orders.find((o) => o.id === oi.order_id)!;
                    const item = stockItems.find((i) => i.id === oi.stock_item_id)!;
                    const shipped = fulfillments
                      .filter((f) => f.order_item_id === oi.id)
                      .reduce((s, f) => s + f.quantity_shipped, 0);
                    return (
                      <option key={oi.id} value={oi.id}>
                        {ord.order_number} | {item.sku} ({shipped}/{oi.quantity_ordered} shipped)
                      </option>
                    );
                  })}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Fulfilling Warehouse
                </label>
                <select
                  value={shipWarehouseId}
                  onChange={(e) => setShipWarehouseId(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-xs bg-white"
                >
                  {warehouses.map((w) => {
                    const selectedLine = orderItems.find((oi) => oi.id === selectedOrderItemId);
                    const stock = materializedStockView.find(
                      (r) =>
                        r.warehouse_id === w.id &&
                        r.stock_item_id === selectedLine?.stock_item_id
                    );
                    return (
                      <option key={w.id} value={w.id}>
                        {w.code} — Available: {stock?.current_stock ?? 0} units
                      </option>
                    );
                  })}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Quantity to Ship
                </label>
                <input
                  type="number"
                  min={1}
                  value={shipQty}
                  onChange={(e) => setShipQty(Number(e.target.value))}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
              </div>

              <button
                type="submit"
                className="w-full bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-xs py-2.5 rounded-lg transition-colors"
              >
                Commit Shipment & Refresh View
              </button>
            </form>
          </div>
        )}

        {/* ================================================================== */}
        {/* TAB 3: DOUBLE-ENTRY STOCK TRANSFER                                 */}
        {/* ================================================================== */}
        {activeTab === 'TRANSFER' && (
          <div className="max-w-xl bg-white rounded-xl border border-slate-200 shadow-sm p-6">
            <h3 className="font-bold text-base text-slate-900 mb-1">
              Atomic Inter-Warehouse Stock Transfer
            </h3>
            <p className="text-xs text-slate-500 mb-4">
              Inserts paired <code className="text-rose-600">TRANSFER_OUT</code> and{' '}
              <code className="text-emerald-600">TRANSFER_IN</code> rows inside a single transaction.
            </p>

            <form onSubmit={handleWarehouseTransfer} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">SKU</label>
                <select
                  value={transferItemId}
                  onChange={(e) => setTransferItemId(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
                >
                  {stockItems.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.sku} — {item.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Source Warehouse
                  </label>
                  <select
                    value={fromWhId}
                    onChange={(e) => setFromWhId(e.target.value)}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
                  >
                    {warehouses.map((w) => {
                      const st = materializedStockView.find(
                        (r) => r.warehouse_id === w.id && r.stock_item_id === transferItemId
                      );
                      return (
                        <option key={w.id} value={w.id}>
                          {w.code} ({st?.current_stock ?? 0} avail)
                        </option>
                      );
                    })}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Destination Warehouse
                  </label>
                  <select
                    value={toWhId}
                    onChange={(e) => setToWhId(e.target.value)}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
                  >
                    {warehouses.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.code}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Transfer Quantity
                </label>
                <input
                  type="number"
                  min={1}
                  value={transferQty}
                  onChange={(e) => setTransferQty(Number(e.target.value))}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
              </div>

              <button
                type="submit"
                className="w-full bg-slate-900 hover:bg-slate-800 text-white font-semibold text-xs py-2.5 rounded-lg transition-colors"
              >
                Execute Double-Entry Ledger Transfer
              </button>
            </form>
          </div>
        )}
      </main>
    </div>
  );
}
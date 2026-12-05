'use client';

import React, { useState, useMemo, useCallback } from 'react';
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
  DollarSign,
  Plus,
  Download,
  Sparkles,
  Copy,
  Check,
  SlidersHorizontal,
  BarChart3,
  Undo2,
  ClipboardCheck,
  X,
  ArrowDownToLine,
  ShieldCheck,
  Activity,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';


interface WarehouseEntity {
  id: string;
  code: string;
  name: string;
  region: string;
  capacity_units: number;
}

interface StockItemEntity {
  id: string;
  sku: string;
  name: string;
  category: string;
  reorder_threshold: number;
  unit_cost_cents: number;
}

type MovementType =
  | 'INBOUND_PO'
  | 'OUTBOUND_ORDER'
  | 'TRANSFER_IN'
  | 'TRANSFER_OUT'
  | 'ADJUSTMENT';

interface StockMovementEntity {
  id: string;
  warehouse_id: string;
  stock_item_id: string;
  movement_type: MovementType;
  quantity_delta: number;
  reference_code: string;
  notes?: string;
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
  priority: 'STANDARD' | 'EXPEDITED' | 'CRITICAL';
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

type HealthStatus = 'HEALTHY' | 'LOW_STOCK' | 'STOCKOUT' | 'OVERSTOCK';

interface MaterializedStockRow {
  composite_key: string;
  warehouse_id: string;
  warehouse_code: string;
  warehouse_name: string;
  warehouse_region: string;
  stock_item_id: string;
  sku: string;
  item_name: string;
  category: string;
  reorder_threshold: number;
  unit_cost_cents: number;
  current_stock: number;
  allocated_stock: number;
  atp_stock: number;
  valuation_cents: number;
  health_status: HealthStatus;
  last_movement_at: string | null;
}

const INITIAL_WAREHOUSES: WarehouseEntity[] = [
  {
    id: 'wh-1',
    code: 'US-EAST-01',
    name: 'Newark Fulfillment Hub',
    region: 'North America',
    capacity_units: 600,
  },
  {
    id: 'wh-2',
    code: 'EU-CENT-02',
    name: 'Frankfurt Logistics Center',
    region: 'Europe',
    capacity_units: 450,
  },
  {
    id: 'wh-3',
    code: 'AP-SOUTH-01',
    name: 'Mumbai Distribution Center',
    region: 'Asia-Pacific',
    capacity_units: 400,
  },
];

const INITIAL_ITEMS: StockItemEntity[] = [
  {
    id: 'item-1',
    sku: 'SRV-NVME-4TB',
    name: 'Enterprise NVMe SSD 4TB',
    category: 'Storage',
    reorder_threshold: 25,
    unit_cost_cents: 42000,
  },
  {
    id: 'item-2',
    sku: 'NET-SFP28-100G',
    name: '100GbE QSFP28 Optical Transceiver',
    category: 'Networking',
    reorder_threshold: 40,
    unit_cost_cents: 18500,
  },
  {
    id: 'item-3',
    sku: 'CPU-EPYC-9654',
    name: 'AMD EPYC 96-Core Processor',
    category: 'Compute',
    reorder_threshold: 10,
    unit_cost_cents: 650000,
  },
  {
    id: 'item-4',
    sku: 'RAM-DDR5-128G',
    name: '128GB ECC DDR5-4800 RDIMM',
    category: 'Memory',
    reorder_threshold: 30,
    unit_cost_cents: 54000,
  },
  {
    id: 'item-5',
    sku: 'PWR-PSU-1600W',
    name: '1600W Titanium Redundant PSU',
    category: 'Power',
    reorder_threshold: 15,
    unit_cost_cents: 31000,
  },
  {
    id: 'item-6',
    sku: 'CBL-DAC-3M',
    name: '3m Twinax Direct Attach Copper Cable',
    category: 'Networking',
    reorder_threshold: 50,
    unit_cost_cents: 4500,
  },
];

const INITIAL_MOVEMENTS: StockMovementEntity[] = [
  { id: 'mov-1', warehouse_id: 'wh-1', stock_item_id: 'item-1', movement_type: 'INBOUND_PO', quantity_delta: 80, reference_code: 'PO-2026-881', notes: 'Initial supplier dock receipt', created_at: '2026-12-01T09:00:00Z' },
  { id: 'mov-2', warehouse_id: 'wh-1', stock_item_id: 'item-1', movement_type: 'OUTBOUND_ORDER', quantity_delta: -62, reference_code: 'ORD-9012', notes: 'Bulk enterprise deployment', created_at: '2026-12-03T14:20:00Z' },
  { id: 'mov-3', warehouse_id: 'wh-2', stock_item_id: 'item-1', movement_type: 'INBOUND_PO', quantity_delta: 45, reference_code: 'PO-2026-882', notes: 'EMEA restock container', created_at: '2026-12-02T11:15:00Z' },
  { id: 'mov-4', warehouse_id: 'wh-3', stock_item_id: 'item-1', movement_type: 'INBOUND_PO', quantity_delta: 12, reference_code: 'PO-2026-883', notes: 'APAC regional allocation', created_at: '2026-12-02T16:40:00Z' },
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
  {
    id: 'ord-1',
    order_number: 'ORD-2026-9041',
    customer: 'Apex Cloud Systems',
    priority: 'EXPEDITED',
    status: 'PARTIALLY_FULFILLED',
    created_at: '2026-12-04T09:15:00Z',
  },
  {
    id: 'ord-2',
    order_number: 'ORD-2026-9042',
    customer: 'Vanguard AI Labs',
    priority: 'CRITICAL',
    status: 'PENDING',
    created_at: '2026-12-05T02:40:00Z',
  },
];

const INITIAL_ORDER_ITEMS: OrderItemEntity[] = [
  { id: 'oi-1', order_id: 'ord-1', stock_item_id: 'item-1', quantity_ordered: 30 },
  { id: 'oi-2', order_id: 'ord-1', stock_item_id: 'item-2', quantity_ordered: 50 },
  { id: 'oi-3', order_id: 'ord-2', stock_item_id: 'item-3', quantity_ordered: 12 },
  { id: 'oi-4', order_id: 'ord-2', stock_item_id: 'item-4', quantity_ordered: 40 },
];

const INITIAL_FULFILLMENTS: OrderFulfillmentEntity[] = [
  {
    id: 'ful-1',
    order_item_id: 'oi-1',
    warehouse_id: 'wh-1',
    quantity_shipped: 10,
    tracking_number: '1Z999AA10123456784',
    shipped_at: '2026-12-04T15:00:00Z',
  },
];



const formatUsdFromCents = (cents: number): string => {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: cents % 100 === 0 ? 0 : 2,
  }).format(cents / 100);
};

const formatTimestamp = (iso: string | null): string => {
  if (!iso) return 'No activity';
  const d = new Date(iso);
  return d.toLocaleString('en-US', {
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
};

const columnHelper = createColumnHelper<MaterializedStockRow>();


export default function App() {
  const [warehouses] = useState<WarehouseEntity[]>(INITIAL_WAREHOUSES);
  const [stockItems] = useState<StockItemEntity[]>(INITIAL_ITEMS);
  const [movements, setMovements] = useState<StockMovementEntity[]>(INITIAL_MOVEMENTS);
  const [orders, setOrders] = useState<OrderEntity[]>(INITIAL_ORDERS);
  const [orderItems, setOrderItems] = useState<OrderItemEntity[]>(INITIAL_ORDER_ITEMS);
  const [fulfillments, setFulfillments] = useState<OrderFulfillmentEntity[]>(INITIAL_FULFILLMENTS);
  const [warehouseFilter, setWarehouseFilter] = useState<string>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [healthFilter, setHealthFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [lowStockOnly, setLowStockOnly] = useState<boolean>(false);
  const [cursorKey, setCursorKey] = useState<string | null>(null);
  const [sorting, setSorting] = useState<SortingState>([]);
  const PAGE_SIZE = 8;
  const [activeTab, setActiveTab] = useState<
    'INVENTORY' | 'FULFILLMENT' | 'TRANSFER' | 'LEDGER'
  >('INVENTORY');
  const [showAnalyticsPanel, setShowAnalyticsPanel] = useState<boolean>(true);
  const [selectedAuditTarget, setSelectedAuditTarget] = useState<{
    warehouseId: string;
    itemId: string;
  } | null>(null);
  const [toastMessage, setToastMessage] = useState<{
    type: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);
  const [copiedQuery, setCopiedQuery] = useState<boolean>(false);
  const [adjDelta, setAdjDelta] = useState<number>(-1);
  const [adjReason, setAdjReason] = useState<string>('CYCLE_COUNT_VARIANCE');
  const [adjRef, setAdjRef] = useState<string>('ADJ-2026-101');
  const [selectedOrderItemId, setSelectedOrderItemId] = useState<string>('oi-1');
  const [shipWarehouseId, setShipWarehouseId] = useState<string>('wh-2');
  const [shipQty, setShipQty] = useState<number>(20);
  const [showNewOrderForm, setShowNewOrderForm] = useState<boolean>(false);
  const [newOrderCustomer, setNewOrderCustomer] = useState<string>('Nebula Hyperscale Inc.');
  const [newOrderPriority, setNewOrderPriority] = useState<'STANDARD' | 'EXPEDITED' | 'CRITICAL'>('EXPEDITED');
  const [newOrderSkuId, setNewOrderSkuId] = useState<string>('item-1');
  const [newOrderQty, setNewOrderQty] = useState<number>(15);
  const [transferItemId, setTransferItemId] = useState<string>('item-1');
  const [fromWhId, setFromWhId] = useState<string>('wh-2');
  const [toWhId, setToWhId] = useState<string>('wh-3');
  const [transferQty, setTransferQty] = useState<number>(15);
  const [transferCarrier, setTransferCarrier] = useState<string>('DHL Express Freight');
  const [poWarehouseId, setPoWarehouseId] = useState<string>('wh-1');
  const [poItemId, setPoItemId] = useState<string>('item-1');
  const [poQty, setPoQty] = useState<number>(50);
  const [poReference, setPoReference] = useState<string>('PO-2026-910');
  const [poNotes, setPoNotes] = useState<string>('Scheduled replenishment delivery');
  const [ledgerTypeFilter, setLedgerTypeFilter] = useState<string>('ALL');
  const [ledgerSearch, setLedgerSearch] = useState<string>('');
  const showToast = useCallback(
    (type: 'success' | 'error' | 'info', text: string) => {
      setToastMessage({ type, text });
      setTimeout(() => {
        setToastMessage((prev) => (prev?.text === text ? null : prev));
      }, 4500);
    },
    []
  );
  const handleResetDemoState = () => {
    setMovements(INITIAL_MOVEMENTS);
    setOrders(INITIAL_ORDERS);
    setOrderItems(INITIAL_ORDER_ITEMS);
    setFulfillments(INITIAL_FULFILLMENTS);
    setWarehouseFilter('ALL');
    setCategoryFilter('ALL');
    setHealthFilter('ALL');
    setSearchQuery('');
    setLowStockOnly(false);
    setCursorKey(null);
    setSelectedAuditTarget(null);
    showToast('info', 'Control Tower state reset to baseline 3NF ledger snapshot.');
  };
  const unfulfilledDemandBySku = useMemo(() => {
    const map = new Map<string, number>();
    for (const oi of orderItems) {
      const shipped = fulfillments
        .filter((f) => f.order_item_id === oi.id)
        .reduce((s, f) => s + f.quantity_shipped, 0);
      const remaining = Math.max(0, oi.quantity_ordered - shipped);
      map.set(oi.stock_item_id, (map.get(oi.stock_item_id) || 0) + remaining);
    }
    return map;
  }, [orderItems, fulfillments]);

  const materializedStockView = useMemo<MaterializedStockRow[]>(() => {
    const totalSkuStock = new Map<string, number>();
    for (const m of movements) {
      totalSkuStock.set(m.stock_item_id, (totalSkuStock.get(m.stock_item_id) || 0) + m.quantity_delta);
    }

    const rows: MaterializedStockRow[] = [];

    for (const wh of warehouses) {
      for (const item of stockItems) {
        const itemMovements = movements.filter(
          (m) => m.warehouse_id === wh.id && m.stock_item_id === item.id
        );
        const currentStock = itemMovements.reduce((sum, m) => sum + m.quantity_delta, 0);
        const lastMovement =
          itemMovements.length > 0
            ? itemMovements.reduce(
                (latest, m) => (m.created_at > latest ? m.created_at : latest),
                itemMovements[0].created_at
              )
            : null;
        const skuTotal = totalSkuStock.get(item.id) || 0;
        const skuDemand = unfulfilledDemandBySku.get(item.id) || 0;
        const allocatedStock =
          skuTotal > 0 && currentStock > 0
            ? Math.min(currentStock, Math.round((currentStock / skuTotal) * skuDemand))
            : 0;
        const atpStock = Math.max(0, currentStock - allocatedStock);
        const valuationCents = currentStock * item.unit_cost_cents;

        let healthStatus: HealthStatus = 'HEALTHY';
        if (currentStock === 0) {
          healthStatus = 'STOCKOUT';
        } else if (currentStock <= item.reorder_threshold) {
          healthStatus = 'LOW_STOCK';
        } else if (currentStock >= item.reorder_threshold * 3.5) {
          healthStatus = 'OVERSTOCK';
        }

        rows.push({
          composite_key: `${item.sku}::${wh.code}`,
          warehouse_id: wh.id,
          warehouse_code: wh.code,
          warehouse_name: wh.name,
          warehouse_region: wh.region,
          stock_item_id: item.id,
          sku: item.sku,
          item_name: item.name,
          category: item.category,
          reorder_threshold: item.reorder_threshold,
          unit_cost_cents: item.unit_cost_cents,
          current_stock: currentStock,
          allocated_stock: allocatedStock,
          atp_stock: atpStock,
          valuation_cents: valuationCents,
          health_status: healthStatus,
          last_movement_at: lastMovement,
        });
      }
    }

    return rows.sort((a, b) => a.composite_key.localeCompare(b.composite_key));
  }, [warehouses, stockItems, movements, unfulfilledDemandBySku]);
  const analyticsSummary = useMemo(() => {
    const totalPhysicalUnits = materializedStockView.reduce((s, r) => s + r.current_stock, 0);
    const totalValuationCents = materializedStockView.reduce((s, r) => s + r.valuation_cents, 0);
    const lowOrStockoutCount = materializedStockView.filter(
      (r) => r.health_status === 'LOW_STOCK' || r.health_status === 'STOCKOUT'
    ).length;
    const stockoutCount = materializedStockView.filter(
      (r) => r.health_status === 'STOCKOUT'
    ).length;

    const totalOrderedUnits = orderItems.reduce((s, oi) => s + oi.quantity_ordered, 0);
    const totalShippedUnits = fulfillments.reduce((s, f) => s + f.quantity_shipped, 0);
    const fulfillmentRatePct =
      totalOrderedUnits > 0 ? Math.round((totalShippedUnits / totalOrderedUnits) * 100) : 100;

    // Warehouse breakdown
    const byWarehouse = warehouses.map((wh) => {
      const whRows = materializedStockView.filter((r) => r.warehouse_id === wh.id);
      const units = whRows.reduce((s, r) => s + r.current_stock, 0);
      const valCents = whRows.reduce((s, r) => s + r.valuation_cents, 0);
      const utilizationPct = Math.min(100, Math.round((units / wh.capacity_units) * 100));
      return {
        ...wh,
        units,
        valCents,
        utilizationPct,
      };
    });
    const categories = Array.from(new Set(stockItems.map((i) => i.category)));
    const byCategory = categories
      .map((cat) => {
        const catRows = materializedStockView.filter((r) => r.category === cat);
        const units = catRows.reduce((s, r) => s + r.current_stock, 0);
        const valCents = catRows.reduce((s, r) => s + r.valuation_cents, 0);
        const sharePct =
          totalValuationCents > 0 ? Math.round((valCents / totalValuationCents) * 100) : 0;
        return { category: cat, units, valCents, sharePct };
      })
      .sort((a, b) => b.valCents - a.valCents);

    return {
      totalPhysicalUnits,
      totalValuationCents,
      lowOrStockoutCount,
      stockoutCount,
      fulfillmentRatePct,
      byWarehouse,
      byCategory,
    };
  }, [materializedStockView, warehouses, stockItems, orderItems, fulfillments]);
  const { paginatedItems, nextCursor, totalFilteredCount } = useMemo(() => {
    const filtered = materializedStockView.filter((row) => {
      if (warehouseFilter !== 'ALL' && row.warehouse_id !== warehouseFilter) return false;
      if (categoryFilter !== 'ALL' && row.category !== categoryFilter) return false;
      if (healthFilter !== 'ALL' && row.health_status !== healthFilter) return false;
      if (lowStockOnly && row.current_stock > row.reorder_threshold) return false;
      if (searchQuery.trim() !== '') {
        const q = searchQuery.toLowerCase();
        if (
          !row.sku.toLowerCase().includes(q) &&
          !row.item_name.toLowerCase().includes(q) &&
          !row.warehouse_code.toLowerCase().includes(q)
        ) {
          return false;
        }
      }
      return true;
    });

    const afterCursor = cursorKey
      ? filtered.filter((row) => row.composite_key > cursorKey)
      : filtered;

    const pageSlice = afterCursor.slice(0, PAGE_SIZE);
    const hasMore = afterCursor.length > PAGE_SIZE;
    const next =
      hasMore && pageSlice.length > 0 ? pageSlice[pageSlice.length - 1].composite_key : null;

    return {
      paginatedItems: pageSlice,
      nextCursor: next,
      totalFilteredCount: filtered.length,
    };
  }, [
    materializedStockView,
    warehouseFilter,
    categoryFilter,
    healthFilter,
    lowStockOnly,
    searchQuery,
    cursorKey,
  ]);
  const simulatedUrl = useMemo(() => {
    const params = new URLSearchParams();
    if (warehouseFilter !== 'ALL') params.set('warehouse', warehouseFilter);
    if (categoryFilter !== 'ALL') params.set('category', categoryFilter);
    if (healthFilter !== 'ALL') params.set('health', healthFilter);
    if (lowStockOnly) params.set('lowStock', 'true');
    if (searchQuery) params.set('search', searchQuery);
    if (cursorKey) params.set('cursor', cursorKey);
    const qs = params.toString();
    return `/api/v1/inventory${qs ? `?${qs}` : ''}`;
  }, [warehouseFilter, categoryFilter, healthFilter, lowStockOnly, searchQuery, cursorKey]);

  const simulatedSqlWhere = useMemo(() => {
    const clauses: string[] = [];
    if (warehouseFilter !== 'ALL') clauses.push(`warehouse_id = '${warehouseFilter}'`);
    if (categoryFilter !== 'ALL') clauses.push(`category = '${categoryFilter}'`);
    if (lowStockOnly) clauses.push(`current_stock <= reorder_threshold`);
    if (cursorKey) {
      const [skuPart, whPart] = cursorKey.split('::');
      clauses.push(`(sku, warehouse_code) > ('${skuPart}', '${whPart}')`);
    }
    return clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : 'WHERE TRUE';
  }, [warehouseFilter, categoryFilter, lowStockOnly, cursorKey]);

  const handleCopySql = () => {
    const fullSql = `SELECT * FROM mv_warehouse_stock ${simulatedSqlWhere} ORDER BY sku ASC, warehouse_code ASC LIMIT ${PAGE_SIZE};`;
    navigator.clipboard?.writeText(fullSql);
    setCopiedQuery(true);
    setTimeout(() => setCopiedQuery(false), 2000);
    showToast('info', 'Copied parameterized keyset SQL query to clipboard.');
  };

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

  const selectedAuditMetadata = useMemo(() => {
    if (!selectedAuditTarget) return null;
    return (
      materializedStockView.find(
        (r) =>
          r.warehouse_id === selectedAuditTarget.warehouseId &&
          r.stock_item_id === selectedAuditTarget.itemId
      ) || null
    );
  }, [selectedAuditTarget, materializedStockView]);

  const handlePostCycleCountAdjustment = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedAuditTarget || !selectedAuditMetadata) return;
    if (adjDelta === 0) {
      showToast('error', 'Adjustment delta cannot be 0.');
      return;
    }
    if (selectedAuditMetadata.current_stock + adjDelta < 0) {
      showToast(
        'error',
        `Adjustment would result in negative physical stock (${selectedAuditMetadata.current_stock + adjDelta}).`
      );
      return;
    }

    const nowIso = new Date().toISOString();
    setMovements((prev) => [
      ...prev,
      {
        id: `mov-${Date.now()}`,
        warehouse_id: selectedAuditTarget.warehouseId,
        stock_item_id: selectedAuditTarget.itemId,
        movement_type: 'ADJUSTMENT',
        quantity_delta: adjDelta,
        reference_code: adjRef.trim() || `ADJ-${Date.now().toString().slice(-4)}`,
        notes: adjReason,
        created_at: nowIso,
      },
    ]);

    showToast(
      'success',
      `Posted ${adjDelta > 0 ? `+${adjDelta}` : adjDelta} cycle count adjustment for ${selectedAuditMetadata.sku} at ${selectedAuditMetadata.warehouse_code}.`
    );
  };

  const handleExportCsv = () => {
    const headers = [
      'SKU',
      'Product Name',
      'Category',
      'Warehouse Code',
      'Warehouse Name',
      'Unit Cost USD',
      'Physical Stock',
      'Allocated',
      'Available To Promise',
      'Valuation USD',
      'Reorder Threshold',
      'Health Status',
    ];
    const csvRows = [
      headers.join(','),
      ...materializedStockView.map((r) =>
        [
          r.sku,
          `"${r.item_name}"`,
          r.category,
          r.warehouse_code,
          `"${r.warehouse_name}"`,
          (r.unit_cost_cents / 100).toFixed(2),
          r.current_stock,
          r.allocated_stock,
          r.atp_stock,
          (r.valuation_cents / 100).toFixed(2),
          r.reorder_threshold,
          r.health_status,
        ].join(',')
      ),
    ];

    const blob = new Blob([csvRows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `materialized_inventory_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    showToast('success', 'Exported Materialized Stock View to CSV.');
  };

  const handleAutoReplenishLowStock = () => {
    const lowRows = materializedStockView.filter((r) => r.current_stock <= r.reorder_threshold);
    if (lowRows.length === 0) {
      showToast('info', 'All warehouse SKUs are currently above reorder thresholds.');
      return;
    }

    const nowIso = new Date().toISOString();
    const poBatch = `PO-AUTO-${Math.floor(1000 + Math.random() * 9000)}`;
    const newMovements: StockMovementEntity[] = lowRows.map((row, idx) => {
      const targetStock = Math.ceil(row.reorder_threshold * 1.8);
      const replenishQty = Math.max(10, targetStock - row.current_stock);
      return {
        id: `mov-auto-${Date.now()}-${idx}`,
        warehouse_id: row.warehouse_id,
        stock_item_id: row.stock_item_id,
        movement_type: 'INBOUND_PO',
        quantity_delta: replenishQty,
        reference_code: poBatch,
        notes: 'Automated MRP low-stock replenishment receipt',
        created_at: nowIso,
      };
    });

    setMovements((prev) => [...prev, ...newMovements]);
    showToast(
      'success',
      `Auto-replenished ${lowRows.length} low-stock SKU/warehouse positions via ${poBatch}.`
    );
  };

  const handleSmartAutoAllocate = () => {
    const targetOrderItem = orderItems.find((oi) => oi.id === selectedOrderItemId);
    if (!targetOrderItem) return;

    const alreadyShipped = fulfillments
      .filter((f) => f.order_item_id === targetOrderItem.id)
      .reduce((sum, f) => sum + f.quantity_shipped, 0);
    const remainingToShip = targetOrderItem.quantity_ordered - alreadyShipped;

    if (remainingToShip <= 0) {
      showToast('info', 'This order line is already 100% fulfilled.');
      return;
    }

    const candidateWarehouses = materializedStockView
      .filter((r) => r.stock_item_id === targetOrderItem.stock_item_id && r.current_stock > 0)
      .sort((a, b) => b.current_stock - a.current_stock);

    if (candidateWarehouses.length === 0) {
      showToast('error', 'Zero physical stock available across all global hubs for this SKU.');
      return;
    }

    const bestHub = candidateWarehouses[0];
    const optimalQty = Math.min(remainingToShip, bestHub.current_stock);
    setShipWarehouseId(bestHub.warehouse_id);
    setShipQty(optimalQty);

    if (bestHub.current_stock >= remainingToShip) {
      showToast(
        'info',
        `Smart Solver selected ${bestHub.warehouse_code} (${bestHub.current_stock} avail) to fulfill all ${optimalQty} remaining units.`
      );
    } else {
      showToast(
        'info',
        `Split-Shipment Recommended: ${bestHub.warehouse_code} has highest stock (${optimalQty} of ${remainingToShip} needed). Ship this leg first, then split remainder.`
      );
    }
  };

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

    const stockRow = materializedStockView.find(
      (r) =>
        r.warehouse_id === shipWarehouseId && r.stock_item_id === targetOrderItem.stock_item_id
    );
    if (!stockRow || stockRow.current_stock < shipQty) {
      showToast(
        'error',
        `Insufficient stock in ${stockRow?.warehouse_code ?? 'warehouse'} (Available: ${
          stockRow?.current_stock ?? 0
        })`
      );
      return;
    }

    const parentOrder = orders.find((o) => o.id === targetOrderItem.order_id)!;
    const newFulfillmentId = `ful-${Date.now()}`;
    const tracking = `1Z999AA${Math.floor(100000000 + Math.random() * 900000000)}`;
    const nowIso = new Date().toISOString();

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

    setMovements((prev) => [
      ...prev,
      {
        id: `mov-${Date.now()}`,
        warehouse_id: shipWarehouseId,
        stock_item_id: targetOrderItem.stock_item_id,
        movement_type: 'OUTBOUND_ORDER',
        quantity_delta: -shipQty,
        reference_code: `${parentOrder.order_number}`,
        notes: `Parcel tracking ${tracking}`,
        created_at: nowIso,
      },
    ]);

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

    showToast(
      'success',
      `Shipped ${shipQty} units from ${stockRow.warehouse_code} • Tracking: ${tracking}`
    );
  };

  const handleCreateNewOrder = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newOrderCustomer.trim() || newOrderQty <= 0) {
      showToast('error', 'Please enter a valid customer name and positive quantity.');
      return;
    }

    const newOrderId = `ord-${Date.now()}`;
    const newOrderItemId = `oi-${Date.now()}`;
    const orderNum = `ORD-2026-${Math.floor(9043 + Math.random() * 900)}`;

    setOrders((prev) => [
      {
        id: newOrderId,
        order_number: orderNum,
        customer: newOrderCustomer.trim(),
        priority: newOrderPriority,
        status: 'PENDING',
        created_at: new Date().toISOString(),
      },
      ...prev,
    ]);

    setOrderItems((prev) => [
      ...prev,
      {
        id: newOrderItemId,
        order_id: newOrderId,
        stock_item_id: newOrderSkuId,
        quantity_ordered: newOrderQty,
      },
    ]);

    setSelectedOrderItemId(newOrderItemId);
    setShipQty(newOrderQty);
    setShowNewOrderForm(false);
    showToast('success', `Created customer order ${orderNum} for ${newOrderCustomer}.`);
  };

  const transferPreview = useMemo(() => {
    const sourceRow = materializedStockView.find(
      (r) => r.warehouse_id === fromWhId && r.stock_item_id === transferItemId
    );
    const destRow = materializedStockView.find(
      (r) => r.warehouse_id === toWhId && r.stock_item_id === transferItemId
    );
    const sourceBefore = sourceRow?.current_stock ?? 0;
    const destBefore = destRow?.current_stock ?? 0;
    const sourceAfter = sourceBefore - transferQty;
    const destAfter = destBefore + transferQty;
    const willTriggerSourceLowStock =
      sourceRow && sourceAfter >= 0 && sourceAfter <= sourceRow.reorder_threshold;

    return {
      sourceRow,
      destRow,
      sourceBefore,
      sourceAfter,
      destBefore,
      destAfter,
      willTriggerSourceLowStock,
    };
  }, [materializedStockView, fromWhId, toWhId, transferItemId, transferQty]);

  const handleWarehouseTransfer = (e: React.FormEvent) => {
    e.preventDefault();
    if (fromWhId === toWhId) {
      showToast('error', 'Source and destination warehouses must be different.');
      return;
    }

    if (
      !transferPreview.sourceRow ||
      transferPreview.sourceBefore < transferQty ||
      transferQty <= 0
    ) {
      showToast(
        'error',
        `Insufficient stock in source warehouse (Available: ${transferPreview.sourceBefore}).`
      );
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
        notes: `To ${transferPreview.destRow?.warehouse_code} via ${transferCarrier}`,
        created_at: nowIso,
      },
      {
        id: `mov-${Date.now()}-in`,
        warehouse_id: toWhId,
        stock_item_id: transferItemId,
        movement_type: 'TRANSFER_IN',
        quantity_delta: transferQty,
        reference_code: transferRef,
        notes: `From ${transferPreview.sourceRow?.warehouse_code} via ${transferCarrier}`,
        created_at: nowIso,
      },
    ]);

    showToast(
      'success',
      `Executed atomic double-entry transfer ${transferRef} (${transferQty} units) & refreshed materialized view.`
    );
  };

  const pairedTransfers = useMemo(() => {
    const outMovs = movements.filter((m) => m.movement_type === 'TRANSFER_OUT');
    return outMovs
      .map((outM) => {
        const inM = movements.find(
          (m) => m.movement_type === 'TRANSFER_IN' && m.reference_code === outM.reference_code
        );
        const isReversed = movements.some(
          (m) => m.reference_code === `REV-${outM.reference_code}`
        );
        const item = stockItems.find((i) => i.id === outM.stock_item_id);
        const fromWh = warehouses.find((w) => w.id === outM.warehouse_id);
        const toWh = inM ? warehouses.find((w) => w.id === inM.warehouse_id) : undefined;
        return {
          ref: outM.reference_code,
          qty: Math.abs(outM.quantity_delta),
          item,
          fromWh,
          toWh,
          created_at: outM.created_at,
          notes: outM.notes,
          isReversed,
        };
      })
      .reverse();
  }, [movements, stockItems, warehouses]);

  const handleRollbackTransfer = (trf: (typeof pairedTransfers)[0]) => {
    if (!trf.fromWh || !trf.toWh || !trf.item || trf.isReversed) return;
    const currentDest = materializedStockView.find(
      (r) => r.warehouse_id === trf.toWh!.id && r.stock_item_id === trf.item!.id
    );
    if (!currentDest || currentDest.current_stock < trf.qty) {
      showToast(
        'error',
        `Cannot rollback ${trf.ref}: ${trf.toWh.code} only has ${
          currentDest?.current_stock ?? 0
        } units left.`
      );
      return;
    }

    const revRef = `REV-${trf.ref}`;
    const nowIso = new Date().toISOString();
    setMovements((prev) => [
      ...prev,
      {
        id: `mov-${Date.now()}-rev-out`,
        warehouse_id: trf.toWh!.id,
        stock_item_id: trf.item!.id,
        movement_type: 'TRANSFER_OUT',
        quantity_delta: -trf.qty,
        reference_code: revRef,
        notes: `Compensating rollback of ${trf.ref}`,
        created_at: nowIso,
      },
      {
        id: `mov-${Date.now()}-rev-in`,
        warehouse_id: trf.fromWh!.id,
        stock_item_id: trf.item!.id,
        movement_type: 'TRANSFER_IN',
        quantity_delta: trf.qty,
        reference_code: revRef,
        notes: `Compensating rollback of ${trf.ref}`,
        created_at: nowIso,
      },
    ]);

    showToast('info', `Posted compensating double-entry rollback ${revRef} for ${trf.qty} units.`);
  };

  const handleReceiveInboundPo = (e: React.FormEvent) => {
    e.preventDefault();
    if (poQty <= 0 || !poReference.trim()) {
      showToast('error', 'Please specify a valid PO reference and positive quantity.');
      return;
    }

    const wh = warehouses.find((w) => w.id === poWarehouseId);
    const item = stockItems.find((i) => i.id === poItemId);
    const nowIso = new Date().toISOString();

    setMovements((prev) => [
      ...prev,
      {
        id: `mov-${Date.now()}`,
        warehouse_id: poWarehouseId,
        stock_item_id: poItemId,
        movement_type: 'INBOUND_PO',
        quantity_delta: poQty,
        reference_code: poReference.trim(),
        notes: poNotes.trim() || 'Dock receipt verified',
        created_at: nowIso,
      },
    ]);

    setPoReference(`PO-2026-${Math.floor(911 + Math.random() * 88)}`);
    showToast(
      'success',
      `Received +${poQty} units of ${item?.sku} into ${wh?.code} (${poReference}).`
    );
  };

  const filteredGlobalLedger = useMemo(() => {
    return [...movements]
      .reverse()
      .filter((m) => {
        if (ledgerTypeFilter !== 'ALL' && m.movement_type !== ledgerTypeFilter) return false;
        if (ledgerSearch.trim() !== '') {
          const q = ledgerSearch.toLowerCase();
          const item = stockItems.find((i) => i.id === m.stock_item_id);
          const wh = warehouses.find((w) => w.id === m.warehouse_id);
          if (
            !m.reference_code.toLowerCase().includes(q) &&
            !(item?.sku.toLowerCase().includes(q) ?? false) &&
            !(wh?.code.toLowerCase().includes(q) ?? false) &&
            !(m.notes?.toLowerCase().includes(q) ?? false)
          ) {
            return false;
          }
        }
        return true;
      });
  }, [movements, ledgerTypeFilter, ledgerSearch, stockItems, warehouses]);

  const columns = useMemo(
    () => [
      columnHelper.accessor('sku', {
        header: 'SKU',
        cell: (info) => (
          <span className="font-mono text-xs font-semibold text-slate-900 bg-slate-100 border border-slate-200/80 px-2 py-1 rounded">
            {info.getValue()}
          </span>
        ),
      }),
      columnHelper.accessor('item_name', {
        header: 'Product Name',
        cell: (info) => (
          <div>
            <div className="font-medium text-slate-900">{info.getValue()}</div>
            <div className="text-[11px] text-slate-400">
              Unit Cost: <span className="tabular-nums">{formatUsdFromCents(info.row.original.unit_cost_cents)}</span>
            </div>
          </div>
        ),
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
          <span className="text-xs text-slate-600 bg-slate-50 border border-slate-200 px-2 py-0.5 rounded-full">
            {info.getValue()}
          </span>
        ),
      }),
      columnHelper.accessor('current_stock', {
        header: 'Physical / ATP',
        cell: (info) => {
          const row = info.row.original;
          return (
            <div className="space-y-0.5 tabular-nums">
              <div className="flex items-center gap-1.5">
                <span className="font-bold text-slate-900">{row.current_stock}</span>
                <span className="text-[11px] text-slate-400">/ Min {row.reorder_threshold}</span>
              </div>
              <div className="text-[11px] text-slate-500">
                ATP: <strong className="text-indigo-700">{row.atp_stock}</strong>
                {row.allocated_stock > 0 && (
                  <span className="text-amber-600 ml-1">({row.allocated_stock} rsv)</span>
                )}
              </div>
            </div>
          );
        },
      }),
      columnHelper.accessor('valuation_cents', {
        header: 'Valuation',
        cell: (info) => (
          <span className="font-mono text-xs font-semibold text-slate-800 tabular-nums">
            {formatUsdFromCents(info.getValue())}
          </span>
        ),
      }),
      columnHelper.accessor('health_status', {
        header: 'Status',
        cell: (info) => {
          const status = info.getValue();
          const styles: Record<HealthStatus, string> = {
            HEALTHY: 'bg-emerald-50 text-emerald-700 border-emerald-200',
            LOW_STOCK: 'bg-amber-50 text-amber-800 border-amber-200',
            STOCKOUT: 'bg-rose-50 text-rose-800 border-rose-200',
            OVERSTOCK: 'bg-sky-50 text-sky-700 border-sky-200',
          };
          const labels: Record<HealthStatus, string> = {
            HEALTHY: 'Healthy',
            LOW_STOCK: 'Low Stock',
            STOCKOUT: 'Stockout',
            OVERSTOCK: 'Overstock',
          };
          return (
            <span
              className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold border ${styles[status]}`}
            >
              {labels[status]}
            </span>
          );
        },
      }),
      columnHelper.display({
        id: 'actions',
        header: 'Ledger Audit',
        cell: (info) => {
          const isSelected =
            selectedAuditTarget?.warehouseId === info.row.original.warehouse_id &&
            selectedAuditTarget?.itemId === info.row.original.stock_item_id;
          return (
            <button
              onClick={() =>
                setSelectedAuditTarget({
                  warehouseId: info.row.original.warehouse_id,
                  itemId: info.row.original.stock_item_id,
                })
              }
              className={`inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-md transition-colors ${
                isSelected
                  ? 'bg-indigo-600 text-white'
                  : 'text-indigo-600 bg-indigo-50/70 hover:bg-indigo-100'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              CTE Audit
            </button>
          );
        },
      }),
    ],
    [selectedAuditTarget]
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
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 font-sans pb-12">
      {/* Sticky Top Enterprise Control Tower Header */}
      <header className="sticky top-0 z-30 bg-slate-900 text-white border-b border-slate-800 px-4 sm:px-6 py-3.5 shadow-md">
        <div className="max-w-7xl mx-auto flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-indigo-600 rounded-lg shadow-inner">
                <Warehouse className="w-5 h-5 text-white" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h1 className="text-base sm:text-lg font-bold tracking-tight">
                    Distributed Inventory & Fulfillment Control Tower
                  </h1>
                  <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono font-semibold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                    <ShieldCheck className="w-3 h-3" /> 3NF ACID LEDGER
                  </span>
                </div>
                <p className="text-xs text-slate-400">
                  Materialized View • Keyset Cursor Pagination • Multi-Hub ATP & Split Fulfillment
                </p>
              </div>
            </div>
          </div>

          {/* Right Header Controls: Live URL Query & Reset */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="bg-slate-800/90 border border-slate-700 rounded-lg px-3 py-1.5 flex items-center gap-2 text-xs font-mono text-emerald-400 max-w-full overflow-x-auto">
              <Database className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span className="text-slate-400 shrink-0">GET</span>
              <span className="truncate">{simulatedUrl}</span>
              <button
                onClick={handleCopySql}
                title="Copy Equivalent SQL Query"
                className="ml-1 p-1 rounded hover:bg-slate-700 text-slate-300 hover:text-white transition-colors shrink-0"
              >
                {copiedQuery ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
            </div>

            <button
              onClick={handleResetDemoState}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-200 transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset State
            </button>
          </div>
        </div>
      </header>

      {/* Dismissible Toast Banner */}
      {toastMessage && (
        <div className="max-w-7xl mx-auto px-4 sm:px-6 pt-4">
          <div
            className={`p-3 rounded-xl border text-sm flex items-center justify-between gap-3 shadow-sm ${
              toastMessage.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : toastMessage.type === 'error'
                ? 'bg-rose-50 border-rose-200 text-rose-900'
                : 'bg-indigo-50 border-indigo-200 text-indigo-900'
            }`}
          >
            <div className="flex items-center gap-2.5">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span className="font-medium">{toastMessage.text}</span>
            </div>
            <button
              onClick={() => setToastMessage(null)}
              className="p-1 rounded-md hover:bg-black/5 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      <main className="max-w-7xl mx-auto px-4 sm:px-6 pt-6 space-y-6">
        {/* KPI Summary Strip */}
        <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
          <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
            <div className="flex items-center justify-between text-slate-500 text-[11px] font-bold tracking-wider">
              <span>ACTIVE HUBS</span>
              <Warehouse className="w-4 h-4 text-indigo-600" />
            </div>
            <p className="text-2xl font-bold mt-1 tabular-nums">{warehouses.length}</p>
            <p className="text-xs text-slate-500 mt-1">NA • EMEA • APAC Regions</p>
          </div>

          <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
            <div className="flex items-center justify-between text-slate-500 text-[11px] font-bold tracking-wider">
              <span>PHYSICAL UNITS</span>
              <Package className="w-4 h-4 text-emerald-600" />
            </div>
            <p className="text-2xl font-bold mt-1 tabular-nums">
              {analyticsSummary.totalPhysicalUnits.toLocaleString()}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              From {movements.length} immutable ledger rows
            </p>
          </div>

          <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
            <div className="flex items-center justify-between text-slate-500 text-[11px] font-bold tracking-wider">
              <span>INVENTORY VALUE</span>
              <DollarSign className="w-4 h-4 text-teal-600" />
            </div>
            <p className="text-2xl font-bold mt-1 tabular-nums text-slate-900">
              {formatUsdFromCents(analyticsSummary.totalValuationCents)}
            </p>
            <p className="text-xs text-slate-500 mt-1">Weighted unit cost valuation</p>
          </div>

          <button
            onClick={() => {
              setActiveTab('INVENTORY');
              setLowStockOnly((prev) => !prev);
              setCursorKey(null);
            }}
            className={`text-left p-4 rounded-xl border shadow-sm transition-all ${
              lowStockOnly
                ? 'bg-amber-50 border-amber-400 ring-2 ring-amber-200'
                : 'bg-white border-slate-200 hover:border-amber-300'
            }`}
          >
            <div className="flex items-center justify-between text-slate-500 text-[11px] font-bold tracking-wider">
              <span>REPLENISHMENT ALERTS</span>
              <AlertTriangle className="w-4 h-4 text-amber-500" />
            </div>
            <div className="flex items-baseline gap-2 mt-1">
              <p className="text-2xl font-bold text-amber-600 tabular-nums">
                {analyticsSummary.lowOrStockoutCount}
              </p>
              {analyticsSummary.stockoutCount > 0 && (
                <span className="text-xs font-semibold text-rose-600">
                  ({analyticsSummary.stockoutCount} stockout)
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-1">
              {lowStockOnly ? 'Showing low stock (click to clear)' : 'Click to filter low-stock SKUs'}
            </p>
          </button>

          <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
            <div className="flex items-center justify-between text-slate-500 text-[11px] font-bold tracking-wider">
              <span>ORDER FULFILLMENT</span>
              <Truck className="w-4 h-4 text-blue-600" />
            </div>
            <div className="flex items-baseline gap-2 mt-1">
              <p className="text-2xl font-bold tabular-nums">
                {analyticsSummary.fulfillmentRatePct}%
              </p>
              <span className="text-xs text-slate-500">
                ({orders.filter((o) => o.status !== 'FULFILLED').length} open)
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-1">Multi-hub split fulfillment active</p>
          </div>
        </section>
        <section className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          <button
            onClick={() => setShowAnalyticsPanel((prev) => !prev)}
            className="w-full px-5 py-3 bg-slate-50/70 hover:bg-slate-50 flex items-center justify-between text-left transition-colors"
          >
            <div className="flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-indigo-600" />
              <span className="text-xs font-bold uppercase tracking-wider text-slate-700">
                Regional Hub Utilization & Category Valuation Breakdown
              </span>
            </div>
            <span className="text-xs text-slate-500 flex items-center gap-1">
              {showAnalyticsPanel ? (
                <>
                  Collapse <ChevronUp className="w-4 h-4" />
                </>
              ) : (
                <>
                  Expand <ChevronDown className="w-4 h-4" />
                </>
              )}
            </span>
          </button>

          {showAnalyticsPanel && (
            <div className="p-5 grid grid-cols-1 lg:grid-cols-2 gap-6 border-t border-slate-100">
              {/* Regional Hub Capacity */}
              <div className="space-y-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Warehouse Capacity & Valuation Distribution
                </h3>
                <div className="space-y-3">
                  {analyticsSummary.byWarehouse.map((wh) => (
                    <div key={wh.id} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <div>
                          <span className="font-bold text-slate-800">{wh.code}</span>
                          <span className="text-slate-500 ml-1.5">({wh.region})</span>
                        </div>
                        <div className="tabular-nums text-slate-700">
                          <span className="font-semibold">{formatUsdFromCents(wh.valCents)}</span>
                          <span className="text-slate-400 mx-1.5">•</span>
                          <span>
                            {wh.units} / {wh.capacity_units} units ({wh.utilizationPct}%)
                          </span>
                        </div>
                      </div>
                      <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${
                            wh.utilizationPct > 85
                              ? 'bg-amber-500'
                              : 'bg-indigo-600'
                          }`}
                          style={{ width: `${wh.utilizationPct}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
              <div className="space-y-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Inventory Capital Allocation by Hardware Category
                </h3>
                <div className="space-y-2.5">
                  {analyticsSummary.byCategory.map((cat) => (
                    <div key={cat.category} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-slate-800">{cat.category}</span>
                        <span className="tabular-nums text-slate-600">
                          <strong>{formatUsdFromCents(cat.valCents)}</strong> ({cat.units} units •{' '}
                          {cat.sharePct}%)
                        </span>
                      </div>
                      <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-emerald-500 rounded-full transition-all duration-300"
                          style={{ width: `${Math.max(4, cat.sharePct)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </section>
        <div className="flex flex-wrap border-b border-slate-200 gap-2 sm:gap-6">
          <button
            onClick={() => setActiveTab('INVENTORY')}
            className={`pb-3 px-1 text-sm font-semibold border-b-2 transition-colors flex items-center gap-2 ${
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
            className={`pb-3 px-1 text-sm font-semibold border-b-2 transition-colors flex items-center gap-2 ${
              activeTab === 'FULFILLMENT'
                ? 'border-indigo-600 text-indigo-600'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Truck className="w-4 h-4" />
            Order Fulfillment & Smart Allocation
            <span className="px-1.5 py-0.5 text-[11px] rounded-full bg-slate-200 text-slate-700 tabular-nums">
              {orders.filter((o) => o.status !== 'FULFILLED').length}
            </span>
          </button>

          <button
            onClick={() => setActiveTab('TRANSFER')}
            className={`pb-3 px-1 text-sm font-semibold border-b-2 transition-colors flex items-center gap-2 ${
              activeTab === 'TRANSFER'
                ? 'border-indigo-600 text-indigo-600'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <ArrowRightLeft className="w-4 h-4" />
            Inter-Warehouse Stock Transfer
          </button>

          <button
            onClick={() => setActiveTab('LEDGER')}
            className={`pb-3 px-1 text-sm font-semibold border-b-2 transition-colors flex items-center gap-2 ${
              activeTab === 'LEDGER'
                ? 'border-indigo-600 text-indigo-600'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <ArrowDownToLine className="w-4 h-4" />
            Inbound PO & Global Ledger Stream
            <span className="px-1.5 py-0.5 text-[11px] rounded-full bg-slate-200 text-slate-700 tabular-nums">
              {movements.length}
            </span>
          </button>
        </div>
        {activeTab === 'INVENTORY' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className={`${selectedAuditTarget ? 'lg:col-span-2' : 'lg:col-span-3'} space-y-4`}>
              {/* Filter & Operational Toolbar */}
              <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm space-y-3">
                <div className="flex flex-wrap gap-3 items-center justify-between">
                  <div className="flex flex-wrap gap-2.5 items-center">
                    <div className="relative">
                      <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                      <input
                        type="text"
                        placeholder="Search SKU, product, hub..."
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

                    <select
                      value={healthFilter}
                      onChange={(e) => {
                        setHealthFilter(e.target.value);
                        setCursorKey(null);
                      }}
                      className="border border-slate-300 rounded-lg px-3 py-1.5 text-sm bg-white"
                    >
                      <option value="ALL">All Health States</option>
                      <option value="HEALTHY">Healthy</option>
                      <option value="LOW_STOCK">Low Stock</option>
                      <option value="STOCKOUT">Stockout</option>
                      <option value="OVERSTOCK">Overstock</option>
                    </select>

                    <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer select-none px-2 py-1.5 rounded-lg border border-slate-200 bg-slate-50">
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

                  {/* Quick Actions: Auto-Replenish & CSV Export */}
                  <div className="flex items-center gap-2">
                    <button
                      onClick={handleAutoReplenishLowStock}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-xs font-semibold transition-colors"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      Auto-Replenish Low Stock
                    </button>

                    <button
                      onClick={handleExportCsv}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 text-xs font-semibold transition-colors"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Export CSV
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between text-xs text-slate-500 pt-2 border-t border-slate-100">
                  <span>
                    Showing <strong>{paginatedItems.length}</strong> of{' '}
                    <strong>{totalFilteredCount}</strong> matching materialized warehouse-SKU rows
                  </span>
                  <span className="font-mono text-[11px] text-slate-400">
                    Composite Key Index: (sku, warehouse_code)
                  </span>
                </div>
              </div>
              <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-sm text-left">
                    <thead className="bg-slate-50 border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500">
                      {table.getHeaderGroups().map((hg) => (
                        <tr key={hg.id}>
                          {hg.headers.map((header) => (
                            <th
                              key={header.id}
                              onClick={header.column.getToggleSortingHandler()}
                              className="px-4 py-3 font-bold cursor-pointer select-none hover:bg-slate-100 whitespace-nowrap"
                            >
                              <div className="flex items-center gap-1">
                                {flexRender(header.column.columnDef.header, header.getContext())}
                                {{ asc: ' ▲', desc: ' ▼' }[
                                  header.column.getIsSorted() as string
                                ] ?? null}
                              </div>
                            </th>
                          ))}
                        </tr>
                      ))}
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {table.getRowModel().rows.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="px-4 py-10 text-center text-slate-400">
                            No warehouse inventory records match your current filter criteria.
                          </td>
                        </tr>
                      ) : (
                        table.getRowModel().rows.map((row) => {
                          const isSelected =
                            selectedAuditTarget?.warehouseId === row.original.warehouse_id &&
                            selectedAuditTarget?.itemId === row.original.stock_item_id;
                          return (
                            <tr
                              key={row.id}
                              className={`transition-colors ${
                                isSelected ? 'bg-indigo-50/50' : 'hover:bg-slate-50/80'
                              }`}
                            >
                              {row.getVisibleCells().map((cell) => (
                                <td key={cell.id} className="px-4 py-3 whitespace-nowrap">
                                  {flexRender(cell.column.columnDef.cell, cell.getContext())}
                                </td>
                              ))}
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
                <div className="bg-slate-50 px-4 py-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="text-slate-600 font-mono bg-white px-2.5 py-1 rounded border border-slate-200">
                    {simulatedSqlWhere}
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
            {selectedAuditTarget && selectedAuditMetadata && (
              <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 space-y-4 h-fit">
                <div className="flex items-start justify-between border-b border-slate-100 pb-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-bold bg-indigo-50 text-indigo-700 px-2 py-0.5 rounded">
                        {selectedAuditMetadata.sku}
                      </span>
                      <span className="text-xs font-semibold text-slate-600">
                        @ {selectedAuditMetadata.warehouse_code}
                      </span>
                    </div>
                    <h3 className="font-bold text-sm text-slate-900 mt-1">
                      CTE Ledger Running Balance
                    </h3>
                    <p className="text-[11px] text-slate-500 font-mono">
                      SUM(quantity_delta) OVER (ORDER BY created_at)
                    </p>
                  </div>
                  <button
                    onClick={() => setSelectedAuditTarget(null)}
                    className="p-1 text-slate-400 hover:text-slate-700 rounded"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                {auditTrail.length > 0 && (
                  <div className="bg-slate-50 border border-slate-100 rounded-lg p-3">
                    <div className="flex items-center justify-between text-[11px] text-slate-500 mb-1.5">
                      <span>Historical Stock Trajectory</span>
                      <span className="font-mono font-bold text-slate-800">
                        Current: {selectedAuditMetadata.current_stock} units
                      </span>
                    </div>
                    {(() => {
                      const chronological = [...auditTrail].reverse();
                      const maxVal = Math.max(
                        10,
                        ...chronological.map((c) => c.running_balance)
                      );
                      const width = 260;
                      const height = 44;
                      const points = chronological
                        .map((entry, i) => {
                          const x =
                            chronological.length === 1
                              ? width / 2
                              : (i / (chronological.length - 1)) * width;
                          const y = height - (entry.running_balance / maxVal) * (height - 8) - 4;
                          return `${x},${y}`;
                        })
                        .join(' ');
                      return (
                        <svg
                          viewBox={`0 0 ${width} ${height}`}
                          className="w-full h-11 overflow-visible"
                        >
                          <polyline
                            fill="none"
                            stroke="#4f46e5"
                            strokeWidth="2.2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            points={points}
                          />
                          {chronological.map((entry, i) => {
                            const x =
                              chronological.length === 1
                                ? width / 2
                                : (i / (chronological.length - 1)) * width;
                            const y =
                              height - (entry.running_balance / maxVal) * (height - 8) - 4;
                            return (
                              <circle
                                key={entry.id}
                                cx={x}
                                cy={y}
                                r="3"
                                fill={entry.quantity_delta >= 0 ? '#10b981' : '#f43f5e'}
                              />
                            );
                          })}
                        </svg>
                      );
                    })()}
                  </div>
                )}
                <form
                  onSubmit={handlePostCycleCountAdjustment}
                  className="bg-slate-50 border border-slate-200/80 rounded-lg p-3 space-y-2.5"
                >
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                    <SlidersHorizontal className="w-3.5 h-3.5 text-indigo-600" />
                    Post Cycle Count / Adjustment
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-0.5">
                        Delta (+/-)
                      </label>
                      <input
                        type="number"
                        value={adjDelta}
                        onChange={(e) => setAdjDelta(Number(e.target.value))}
                        className="w-full border border-slate-300 rounded px-2 py-1 text-xs bg-white font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-0.5">
                        Ref Code
                      </label>
                      <input
                        type="text"
                        value={adjRef}
                        onChange={(e) => setAdjRef(e.target.value)}
                        className="w-full border border-slate-300 rounded px-2 py-1 text-xs bg-white font-mono"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-0.5">
                      Reason Code
                    </label>
                    <select
                      value={adjReason}
                      onChange={(e) => setAdjReason(e.target.value)}
                      className="w-full border border-slate-300 rounded px-2 py-1 text-xs bg-white"
                    >
                      <option value="CYCLE_COUNT_VARIANCE">CYCLE_COUNT_VARIANCE</option>
                      <option value="DAMAGED_IN_RACK">DAMAGED_IN_RACK</option>
                      <option value="RMA_RESTOCK_VERIFIED">RMA_RESTOCK_VERIFIED</option>
                      <option value="AUDIT_RECONCILIATION">AUDIT_RECONCILIATION</option>
                    </select>
                  </div>
                  <button
                    type="submit"
                    className="w-full bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold py-1.5 rounded-md transition-colors"
                  >
                    Append Immutable Adjustment
                  </button>
                </form>

                {/* Ledger Entries List */}
                <div className="space-y-2 max-h-80 overflow-y-auto pr-0.5">
                  {auditTrail.length === 0 ? (
                    <p className="text-xs text-slate-400 py-4 text-center">
                      No movements recorded for this SKU at this warehouse.
                    </p>
                  ) : (
                    auditTrail.map((entry) => (
                      <div
                        key={entry.id}
                        className="p-2.5 rounded-lg border border-slate-100 bg-white text-xs flex items-center justify-between shadow-2xs"
                      >
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`font-mono font-bold tabular-nums ${
                                entry.quantity_delta > 0 ? 'text-emerald-700' : 'text-rose-700'
                              }`}
                            >
                              {entry.quantity_delta > 0
                                ? `+${entry.quantity_delta}`
                                : entry.quantity_delta}
                            </span>
                            <span className="font-semibold text-slate-800">
                              {entry.movement_type}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono">
                            {entry.reference_code} • {formatTimestamp(entry.created_at)}
                          </div>
                          {entry.notes && (
                            <div className="text-[11px] text-slate-400 italic">{entry.notes}</div>
                          )}
                        </div>
                        <div className="text-right shrink-0 pl-2">
                          <div className="text-[10px] uppercase text-slate-400">Balance</div>
                          <div className="font-mono font-bold text-slate-900 tabular-nums">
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
        {activeTab === 'FULFILLMENT' && (
          <div className="space-y-4">
            {/* Top Action Bar for Creating New Orders */}
            <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  Customer Order Fulfillment Queue
                </h2>
                <p className="text-xs text-slate-500">
                  Split shipments across global hubs with automated inventory deduction & tracking.
                </p>
              </div>
              <button
                onClick={() => setShowNewOrderForm((prev) => !prev)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold transition-colors"
              >
                <Plus className="w-4 h-4" />
                {showNewOrderForm ? 'Close Order Builder' : 'New Customer Order'}
              </button>
            </div>
            {showNewOrderForm && (
              <form
                onSubmit={handleCreateNewOrder}
                className="bg-indigo-50/60 border border-indigo-200 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-5 gap-3 items-end"
              >
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Customer Account
                  </label>
                  <input
                    type="text"
                    value={newOrderCustomer}
                    onChange={(e) => setNewOrderCustomer(e.target.value)}
                    className="w-full border border-slate-300 rounded-lg px-3 py-1.5 text-sm bg-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    SKU Line Item
                  </label>
                  <select
                    value={newOrderSkuId}
                    onChange={(e) => setNewOrderSkuId(e.target.value)}
                    className="w-full border border-slate-300 rounded-lg px-3 py-1.5 text-sm bg-white"
                  >
                    {stockItems.map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.sku}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Qty & Priority
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      type="number"
                      min={1}
                      value={newOrderQty}
                      onChange={(e) => setNewOrderQty(Number(e.target.value))}
                      className="w-20 border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm bg-white"
                    />
                    <select
                      value={newOrderPriority}
                      onChange={(e) =>
                        setNewOrderPriority(
                          e.target.value as 'STANDARD' | 'EXPEDITED' | 'CRITICAL'
                        )
                      }
                      className="flex-1 border border-slate-300 rounded-lg px-2 py-1.5 text-xs bg-white"
                    >
                      <option value="STANDARD">STD</option>
                      <option value="EXPEDITED">EXP</option>
                      <option value="CRITICAL">CRIT</option>
                    </select>
                  </div>
                </div>
                <button
                  type="submit"
                  className="bg-slate-900 hover:bg-slate-800 text-white font-semibold text-xs py-2 px-4 rounded-lg transition-colors"
                >
                  Submit Order
                </button>
              </form>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {/* Orders List */}
              <div className="lg:col-span-2 space-y-4">
                {orders.map((order) => {
                  const lines = orderItems.filter((oi) => oi.order_id === order.id);
                  return (
                    <div
                      key={order.id}
                      className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-4"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-bold text-sm text-slate-900">
                              {order.order_number}
                            </span>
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
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                order.priority === 'CRITICAL'
                                  ? 'bg-rose-100 text-rose-700'
                                  : order.priority === 'EXPEDITED'
                                  ? 'bg-amber-100 text-amber-800'
                                  : 'bg-slate-100 text-slate-600'
                              }`}
                            >
                              {order.priority}
                            </span>
                          </div>
                          <p className="text-xs text-slate-500 mt-1">
                            Customer: <strong className="text-slate-700">{order.customer}</strong> •
                            Created {formatTimestamp(order.created_at)}
                          </p>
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
                          const pct = Math.min(
                            100,
                            Math.round((shippedSum / line.quantity_ordered) * 100)
                          );

                          return (
                            <div
                              key={line.id}
                              onClick={() => {
                                setSelectedOrderItemId(line.id);
                                const rem = Math.max(1, line.quantity_ordered - shippedSum);
                                setShipQty(rem);
                              }}
                              className={`p-3.5 rounded-lg border cursor-pointer transition-all space-y-2 ${
                                selectedOrderItemId === line.id
                                  ? 'bg-indigo-50/40 border-indigo-300'
                                  : 'bg-slate-50 border-slate-100 hover:border-slate-300'
                              }`}
                            >
                              <div className="flex justify-between text-xs">
                                <span className="font-semibold text-slate-800">
                                  <span className="font-mono text-indigo-700">{item.sku}</span> —{' '}
                                  {item.name}
                                </span>
                                <span className="font-mono font-bold tabular-nums">
                                  {shippedSum} / {line.quantity_ordered} shipped ({pct}%)
                                </span>
                              </div>
                              <div className="w-full bg-slate-200 h-2 rounded-full overflow-hidden">
                                <div
                                  className={`h-full transition-all ${
                                    pct === 100 ? 'bg-emerald-500' : 'bg-indigo-600'
                                  }`}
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
                                        <span className="font-mono text-slate-600">
                                          {f.tracking_number}
                                        </span>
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
              <form
                onSubmit={handleShipPartialOrder}
                className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-4 h-fit"
              >
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <h3 className="font-bold text-sm text-slate-900">Dispatch Partial Shipment</h3>
                  <button
                    type="button"
                    onClick={handleSmartAutoAllocate}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-semibold transition-colors"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    Smart Auto-Allocate
                  </button>
                </div>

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
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm tabular-nums"
                  />
                </div>

                <button
                  type="submit"
                  className="w-full bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-xs py-2.5 rounded-lg transition-colors shadow-xs"
                >
                  Commit Shipment & Refresh View
                </button>
              </form>
            </div>
          </div>
        )}
        {activeTab === 'TRANSFER' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Transfer Execution Card */}
            <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-6 h-fit">
              <h3 className="font-bold text-base text-slate-900 mb-1">
                Atomic Inter-Warehouse Stock Transfer
              </h3>
              <p className="text-xs text-slate-500 mb-4">
                Inserts paired <code className="text-rose-600 font-semibold">TRANSFER_OUT</code> and{' '}
                <code className="text-emerald-600 font-semibold">TRANSFER_IN</code> rows inside a
                single ACID transaction.
              </p>

              <form onSubmit={handleWarehouseTransfer} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Hardware SKU
                  </label>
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

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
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
                      {warehouses.map((w) => {
                        const st = materializedStockView.find(
                          (r) => r.warehouse_id === w.id && r.stock_item_id === transferItemId
                        );
                        return (
                          <option key={w.id} value={w.id}>
                            {w.code} ({st?.current_stock ?? 0} current)
                          </option>
                        );
                      })}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Transfer Quantity
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={transferQty}
                      onChange={(e) => setTransferQty(Number(e.target.value))}
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Freight Carrier
                    </label>
                    <select
                      value={transferCarrier}
                      onChange={(e) => setTransferCarrier(e.target.value)}
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
                    >
                      <option value="DHL Express Freight">DHL Express Freight</option>
                      <option value="FedEx Trade Networks">FedEx Trade Networks</option>
                      <option value="Maersk Air Cargo">Maersk Air Cargo</option>
                    </select>
                  </div>
                </div>
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-2">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Double-Entry Impact Preview
                  </div>
                  <div className="grid grid-cols-2 gap-3 text-xs tabular-nums">
                    <div className="p-2.5 bg-white rounded border border-slate-200">
                      <div className="text-slate-500 font-semibold">
                        {transferPreview.sourceRow?.warehouse_code} (Source)
                      </div>
                      <div className="mt-1 font-mono font-bold text-sm">
                        {transferPreview.sourceBefore} →{' '}
                        <span
                          className={
                            transferPreview.sourceAfter < 0
                              ? 'text-rose-600'
                              : transferPreview.willTriggerSourceLowStock
                              ? 'text-amber-600'
                              : 'text-slate-900'
                          }
                        >
                          {transferPreview.sourceAfter}
                        </span>
                      </div>
                      {transferPreview.willTriggerSourceLowStock && (
                        <div className="text-[10px] text-amber-700 font-medium mt-0.5">
                          Drops below threshold ({transferPreview.sourceRow?.reorder_threshold})
                        </div>
                      )}
                    </div>

                    <div className="p-2.5 bg-white rounded border border-slate-200">
                      <div className="text-slate-500 font-semibold">
                        {transferPreview.destRow?.warehouse_code} (Dest)
                      </div>
                      <div className="mt-1 font-mono font-bold text-sm">
                        {transferPreview.destBefore} →{' '}
                        <span className="text-emerald-600">{transferPreview.destAfter}</span>
                      </div>
                      <div className="text-[10px] text-slate-400 mt-0.5">
                        +{transferQty} inbound leg
                      </div>
                    </div>
                  </div>
                </div>

                <button
                  type="submit"
                  className="w-full bg-slate-900 hover:bg-slate-800 text-white font-semibold text-xs py-2.5 rounded-lg transition-colors"
                >
                  Execute Double-Entry Ledger Transfer
                </button>
              </form>
            </div>

            {/* Paired Inter-Warehouse Transfers Audit & Rollback Log */}
            <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-6 space-y-4 h-fit">
              <div>
                <h3 className="font-bold text-base text-slate-900">
                  Inter-Warehouse Transfer Journal
                </h3>
                <p className="text-xs text-slate-500">
                  Paired double-entry transfer records with compensating rollback support.
                </p>
              </div>

              {pairedTransfers.length === 0 ? (
                <div className="p-8 text-center border border-dashed border-slate-200 rounded-xl text-xs text-slate-400">
                  No inter-warehouse transfers executed yet in this session.
                </div>
              ) : (
                <div className="space-y-3 max-h-96 overflow-y-auto">
                  {pairedTransfers.map((trf) => (
                    <div
                      key={trf.ref}
                      className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/60 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-bold text-slate-900">{trf.ref}</span>
                          <span className="font-mono text-indigo-700 font-semibold">
                            {trf.item?.sku}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-slate-200/80 font-bold tabular-nums">
                            {trf.qty} units
                          </span>
                        </div>
                        <div className="text-slate-600">
                          <strong>{trf.fromWh?.code}</strong> → <strong>{trf.toWh?.code}</strong> •{' '}
                          <span className="text-slate-400">{formatTimestamp(trf.created_at)}</span>
                        </div>
                        {trf.notes && <div className="text-[11px] text-slate-500">{trf.notes}</div>}
                      </div>

                      {trf.isReversed ? (
                        <span className="px-2.5 py-1 rounded-md bg-slate-200 text-slate-600 font-semibold text-[11px]">
                          Rolled Back
                        </span>
                      ) : (
                        <button
                          onClick={() => handleRollbackTransfer(trf)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-white hover:bg-rose-50 text-rose-700 border border-slate-300 hover:border-rose-300 font-semibold text-[11px] transition-colors shrink-0"
                        >
                          <Undo2 className="w-3.5 h-3.5" />
                          Rollback
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
        {activeTab === 'LEDGER' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <form
              onSubmit={handleReceiveInboundPo}
              className="bg-white rounded-xl border border-slate-200 shadow-sm p-5 space-y-4 h-fit"
            >
              <div className="border-b border-slate-100 pb-3">
                <h3 className="font-bold text-sm text-slate-900 flex items-center gap-2">
                  <ClipboardCheck className="w-4 h-4 text-emerald-600" />
                  Receive Inbound Purchase Order
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Appends an <code className="text-emerald-700 font-semibold">INBOUND_PO</code>{' '}
                  receipt to the 3NF ledger.
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Destination Hub
                </label>
                <select
                  value={poWarehouseId}
                  onChange={(e) => setPoWarehouseId(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-xs bg-white"
                >
                  {warehouses.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.code} — {w.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Hardware SKU
                </label>
                <select
                  value={poItemId}
                  onChange={(e) => setPoItemId(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-xs bg-white"
                >
                  {stockItems.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.sku} — {i.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Received Qty
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={poQty}
                    onChange={(e) => setPoQty(Number(e.target.value))}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    PO Reference
                  </label>
                  <input
                    type="text"
                    value={poReference}
                    onChange={(e) => setPoReference(e.target.value)}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Dock Inspection Notes
                </label>
                <input
                  type="text"
                  value={poNotes}
                  onChange={(e) => setPoNotes(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-xs"
                />
              </div>

              <button
                type="submit"
                className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs py-2.5 rounded-lg transition-colors"
              >
                Post Inbound PO Receipt
              </button>
            </form>

            {/* Global Chronological Ledger Stream */}
            <div className="lg:col-span-2 bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
              <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-slate-50/70">
                <div className="flex items-center gap-2">
                  <Activity className="w-4 h-4 text-indigo-600" />
                  <h3 className="font-bold text-sm text-slate-900">
                    Global Immutable Stock Movement Ledger ({filteredGlobalLedger.length})
                  </h3>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    placeholder="Filter ref, SKU, hub..."
                    value={ledgerSearch}
                    onChange={(e) => setLedgerSearch(e.target.value)}
                    className="border border-slate-300 rounded-lg px-2.5 py-1 text-xs bg-white w-44"
                  />
                  <select
                    value={ledgerTypeFilter}
                    onChange={(e) => setLedgerTypeFilter(e.target.value)}
                    className="border border-slate-300 rounded-lg px-2.5 py-1 text-xs bg-white"
                  >
                    <option value="ALL">All Event Types</option>
                    <option value="INBOUND_PO">INBOUND_PO</option>
                    <option value="OUTBOUND_ORDER">OUTBOUND_ORDER</option>
                    <option value="TRANSFER_IN">TRANSFER_IN</option>
                    <option value="TRANSFER_OUT">TRANSFER_OUT</option>
                    <option value="ADJUSTMENT">ADJUSTMENT</option>
                  </select>
                </div>
              </div>

              <div className="overflow-x-auto max-h-[520px]">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 border-b border-slate-200 text-[11px] uppercase text-slate-500 sticky top-0">
                    <tr>
                      <th className="px-4 py-2.5 font-bold">Timestamp</th>
                      <th className="px-4 py-2.5 font-bold">Event Type</th>
                      <th className="px-4 py-2.5 font-bold">Hub</th>
                      <th className="px-4 py-2.5 font-bold">SKU</th>
                      <th className="px-4 py-2.5 font-bold text-right">Delta</th>
                      <th className="px-4 py-2.5 font-bold">Reference & Notes</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredGlobalLedger.map((mov) => {
                      const wh = warehouses.find((w) => w.id === mov.warehouse_id);
                      const item = stockItems.find((i) => i.id === mov.stock_item_id);
                      return (
                        <tr key={mov.id} className="hover:bg-slate-50">
                          <td className="px-4 py-2.5 font-mono text-slate-500 whitespace-nowrap">
                            {formatTimestamp(mov.created_at)}
                          </td>
                          <td className="px-4 py-2.5 whitespace-nowrap">
                            <span
                              className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold ${
                                mov.movement_type === 'INBOUND_PO'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : mov.movement_type === 'OUTBOUND_ORDER'
                                  ? 'bg-blue-100 text-blue-800'
                                  : mov.movement_type.startsWith('TRANSFER')
                                  ? 'bg-purple-100 text-purple-800'
                                  : 'bg-amber-100 text-amber-800'
                              }`}
                            >
                              {mov.movement_type}
                            </span>
                          </td>
                          <td className="px-4 py-2.5 font-semibold text-indigo-700 whitespace-nowrap">
                            {wh?.code}
                          </td>
                          <td className="px-4 py-2.5 font-mono font-semibold text-slate-800 whitespace-nowrap">
                            {item?.sku}
                          </td>
                          <td
                            className={`px-4 py-2.5 font-mono font-bold text-right tabular-nums whitespace-nowrap ${
                              mov.quantity_delta > 0 ? 'text-emerald-600' : 'text-rose-600'
                            }`}
                          >
                            {mov.quantity_delta > 0
                              ? `+${mov.quantity_delta}`
                              : mov.quantity_delta}
                          </td>
                          <td className="px-4 py-2.5">
                            <div className="font-mono font-semibold text-slate-800">
                              {mov.reference_code}
                            </div>
                            {mov.notes && (
                              <div className="text-[11px] text-slate-400">{mov.notes}</div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

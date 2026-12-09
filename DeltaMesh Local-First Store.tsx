import http from 'node:http';
import crypto from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';
import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import { MongoClient, Binary, Db, Collection } from 'mongodb';
import Redis from 'ioredis';
// 1. CONFIGURATION & CLI FLAGS
const args = new Set(process.argv.slice(2));
const PORT = Number(process.env.PORT ?? 4000);
const MONGO_URL = process.env.MONGO_URL ?? 'mongodb://localhost:27017';
const MONGO_DB_NAME = process.env.MONGO_DB_NAME ?? 'collab_crdt_db';
const REDIS_URL = process.env.REDIS_URL ?? 'redis://localhost:6379';
const JWT_SECRET = process.env.JWT_SECRET ?? 'dev-secret-change-in-production';

const COMPACTION_THRESHOLD = 100;
const BATCH_FLUSH_MS = 20;
const BATCH_MAX_SIZE = 32;
const ROOM_IDLE_TTL_MS = 30_000;
const HEARTBEAT_MS = 15_000;
const MAX_WS_BUFFERED_BYTES = 1_048_576; // 1 MB

const MSG_SYNC = 0;
const MSG_AWARENESS = 1;
// 2. MONGODB & REDIS CLIENTS
const mongoClient = new MongoClient(MONGO_URL, {
  maxPoolSize: 20,
  minPoolSize: 2,
  serverSelectionTimeoutMS: 5_000,
});

const redisPub = new Redis(REDIS_URL, {
  maxRetriesPerRequest: 2,
  lazyConnect: true,
  retryStrategy: (times) => (times > 5 ? null : Math.min(times * 200, 1500)),
});
const redisSub = new Redis(REDIS_URL, {
  maxRetriesPerRequest: 2,
  lazyConnect: true,
  retryStrategy: (times) => (times > 5 ? null : Math.min(times * 200, 1500)),
});

redisPub.on('error', (err) => console.error('[Redis Pub Error]', err.message));
redisSub.on('error', (err) => console.error('[Redis Sub Error]', err.message));
// 3. PER-DOCUMENT SERIAL EXECUTOR
class KeyedMutex {
  private tails = new Map<string, Promise<unknown>>();

  runExclusive<T>(key: string, task: () => Promise<T>): Promise<T> {
    const prev = this.tails.get(key) ?? Promise.resolve();
    const next = prev.catch(() => {}).then(task);
    const tracked = next.catch(() => {});
    this.tails.set(key, tracked);

    void tracked.finally(() => {
      if (this.tails.get(key) === tracked) {
        this.tails.delete(key);
      }
    });

    return next;
  }
}

const docMutex = new KeyedMutex();
// 4. SAFE HS256 JWT AUTH
interface AuthPayload {
  userId: string;
  docId: string;
  role: 'OWNER' | 'EDITOR' | 'VIEWER';
  exp: number;
}

function signToken(payload: Omit<AuthPayload, 'exp'>, ttlSeconds = 3600): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const fullPayload: AuthPayload = {
    ...payload,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const body = Buffer.from(JSON.stringify(fullPayload)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', JWT_SECRET)
    .update(`${header}.${body}`)
    .digest('base64url');
  return `${header}.${body}.${sig}`;
}

function verifyToken(token: string): AuthPayload | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [header, body, sig] = parts;
    if (!header || !body || !sig) return null;

    const expectedSig = crypto
      .createHmac('sha256', JWT_SECRET)
      .update(`${header}.${body}`)
      .digest('base64url');

    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }

    const decodedJson = Buffer.from(body, 'base64url').toString('utf8');
    const parsed = JSON.parse(decodedJson) as Partial<AuthPayload>;

    if (
      !parsed ||
      typeof parsed.userId !== 'string' ||
      typeof parsed.docId !== 'string' ||
      (parsed.role !== 'OWNER' && parsed.role !== 'EDITOR' && parsed.role !== 'VIEWER') ||
      typeof parsed.exp !== 'number'
    ) {
      return null;
    }

    if (parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed as AuthPayload;
  } catch {
    return null;
  }
}
// 5. CRDT JSON DOCUMENT HELPERS (Y.MAP <-> PLAIN JSON)
type JsonPrimitive = string | number | boolean | null;
type JsonValue = JsonPrimitive | JsonObject | JsonArray;
interface JsonObject {
  [key: string]: JsonValue;
}
type JsonArray = JsonValue[];

function isPlainObject(val: unknown): val is JsonObject {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function syncJsonObjectToYMap(ymap: Y.Map<unknown>, nextObj: JsonObject): void {
  const nextKeys = new Set(Object.keys(nextObj));

  for (const key of Array.from(ymap.keys())) {
    if (!nextKeys.has(key)) {
      ymap.delete(key);
    }
  }

  for (const [key, val] of Object.entries(nextObj)) {
    if (isPlainObject(val)) {
      const existing = ymap.get(key);
      if (existing instanceof Y.Map) {
        syncJsonObjectToYMap(existing, val);
      } else {
        const childMap = new Y.Map<unknown>();
        syncJsonObjectToYMap(childMap, val);
        ymap.set(key, childMap);
      }
    } else if (Array.isArray(val)) {
      const existing = ymap.get(key);
      if (existing instanceof Y.Array) {
        syncJsonArrayToYArray(existing, val);
      } else {
        const childArr = new Y.Array<unknown>();
        syncJsonArrayToYArray(childArr, val);
        ymap.set(key, childArr);
      }
    } else if (ymap.get(key) !== val) {
      ymap.set(key, val);
    }
  }
}

function syncJsonArrayToYArray(yarr: Y.Array<unknown>, nextArr: JsonArray): void {
  const currentJson = yarr.toJSON();
  if (JSON.stringify(currentJson) === JSON.stringify(nextArr)) return;

  yarr.delete(0, yarr.length);
  const mapped = nextArr.map((item) => {
    if (isPlainObject(item)) {
      const m = new Y.Map<unknown>();
      syncJsonObjectToYMap(m, item);
      return m;
    }
    if (Array.isArray(item)) {
      const a = new Y.Array<unknown>();
      syncJsonArrayToYArray(a, item);
      return a;
    }
    return item;
  });
  if (mapped.length > 0) {
    yarr.insert(0, mapped);
  }
}

function setJsonPath(root: Y.Map<unknown>, dotPath: string, value: JsonValue): void {
  const parts = dotPath.split('.').map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) return;

  let curr: Y.Map<unknown> = root;
  for (let i = 0; i < parts.length - 1; i++) {
    const seg = parts[i];
    let next = curr.get(seg);
    if (!(next instanceof Y.Map)) {
      next = new Y.Map<unknown>();
      curr.set(seg, next);
    }
    curr = next;
  }

  const leafKey = parts[parts.length - 1];
  if (isPlainObject(value)) {
    const m = new Y.Map<unknown>();
    syncJsonObjectToYMap(m, value);
    curr.set(leafKey, m);
  } else if (Array.isArray(value)) {
    const a = new Y.Array<unknown>();
    syncJsonArrayToYArray(a, value);
    curr.set(leafKey, a);
  } else {
    curr.set(leafKey, value);
  }
}
// 6. MONGODB CRDT WAL + SNAPSHOT COMPACTOR + JSON DOCUMENT STORE
interface CrdtDocRecord {
  _id: string;
  title: string;
  ownerId: string;
  snapshot: Binary | null;
  stateVector: Binary | null;
  compactionVersion: number;
  createdAt: Date;
  updatedAt: Date;
}

interface CrdtUpdateRecord {
  docId: string;
  compactionVersion: number;
  updateBlob: Binary;
  createdAt: Date;
}

interface CrdtJsonDocRecord {
  _id: string;
  data: JsonObject;
  revision: number;
  updatedAt: Date;
}

interface PendingUpdate {
  docId: string;
  blob: Uint8Array;
}

class MongoStorageEngine {
  private db!: Db;
  private docsCol!: Collection<CrdtDocRecord>;
  private updatesCol!: Collection<CrdtUpdateRecord>;
  private jsonCol!: Collection<CrdtJsonDocRecord>;
  private initialized = false;

  private queue: PendingUpdate[] = [];
  private flushTimer: NodeJS.Timeout | null = null;
  private flushing = false;
  private jsonProjectionTimers = new Map<string, NodeJS.Timeout>();

  async connectAndInit(): Promise<void> {
    if (this.initialized) return;
    await mongoClient.connect();
    this.db = mongoClient.db(MONGO_DB_NAME);
    this.docsCol = this.db.collection<CrdtDocRecord>('crdt_documents');
    this.updatesCol = this.db.collection<CrdtUpdateRecord>('crdt_updates');
    this.jsonCol = this.db.collection<CrdtJsonDocRecord>('crdt_json_docs');

    await this.updatesCol.createIndex({ docId: 1, compactionVersion: 1, _id: 1 });
    await this.jsonCol.createIndex({ updatedAt: -1 });
    this.initialized = true;
  }

  async ensureDoc(docId: string, ownerId = 'user-system'): Promise<void> {
    await this.connectAndInit();
    const now = new Date();

    await this.docsCol.updateOne(
      { _id: docId },
      {
        $setOnInsert: {
          _id: docId,
          title: `Document ${docId}`,
          ownerId,
          snapshot: null,
          stateVector: null,
          compactionVersion: 0,
          createdAt: now,
          updatedAt: now,
        },
      },
      { upsert: true }
    );

    await this.jsonCol.updateOne(
      { _id: docId },
      {
        $setOnInsert: {
          _id: docId,
          data: {},
          revision: 0,
          updatedAt: now,
        },
      },
      { upsert: true }
    );
  }

  async hydrate(docId: string, ydoc: Y.Doc): Promise<void> {
    await this.connectAndInit();
    const doc = await this.docsCol.findOne({ _id: docId });
    if (!doc) return;

    if (doc.snapshot) {
      const snapBytes =
        doc.snapshot instanceof Binary
          ? doc.snapshot.buffer
          : new Uint8Array(doc.snapshot as unknown as ArrayBuffer);
      if (snapBytes.byteLength > 0) {
        Y.applyUpdate(ydoc, snapBytes, 'db-hydrate');
      }
    }

    const deltaRows = await this.updatesCol
      .find({ docId, compactionVersion: doc.compactionVersion })
      .sort({ _id: 1 })
      .toArray();

    if (deltaRows.length > 0) {
      ydoc.transact(() => {
        for (const row of deltaRows) {
          const bytes =
            row.updateBlob instanceof Binary
              ? row.updateBlob.buffer
              : new Uint8Array(row.updateBlob as unknown as ArrayBuffer);
          Y.applyUpdate(ydoc, bytes, 'db-hydrate');
        }
      }, 'db-hydrate');
    }
  }

  enqueueUpdate(docId: string, update: Uint8Array): void {
    this.queue.push({ docId, blob: new Uint8Array(update) });

    if (this.queue.length >= BATCH_MAX_SIZE && !this.flushing) {
      void this.flush();
      return;
    }

    if (!this.flushTimer) {
      this.flushTimer = setTimeout(() => {
        this.flushTimer = null;
        void this.flush();
      }, BATCH_FLUSH_MS);
    }
  }

  scheduleJsonProjection(docId: string, ydoc: Y.Doc, isDestroyed?: () => boolean): void {
    const existing = this.jsonProjectionTimers.get(docId);
    if (existing) clearTimeout(existing);

    const timer = setTimeout(() => {
      this.jsonProjectionTimers.delete(docId);
      if (isDestroyed?.()) return;

      const rawJson = ydoc.getMap('json').toJSON();
      const safeData: JsonObject = isPlainObject(rawJson) ? rawJson : {};

      void docMutex.runExclusive(docId, async () => {
        await this.connectAndInit();
        await this.jsonCol.updateOne(
          { _id: docId },
          {
            $set: { data: safeData, updatedAt: new Date() },
            $inc: { revision: 1 },
          },
          { upsert: true }
        );
      });
    }, 40);

    this.jsonProjectionTimers.set(docId, timer);
  }

  cancelJsonProjection(docId: string): void {
    const timer = this.jsonProjectionTimers.get(docId);
    if (timer) {
      clearTimeout(timer);
      this.jsonProjectionTimers.delete(docId);
    }
  }

  clearAllTimers(): void {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    for (const timer of this.jsonProjectionTimers.values()) {
      clearTimeout(timer);
    }
    this.jsonProjectionTimers.clear();
  }

  async getJsonDoc(docId: string): Promise<{ data: JsonObject; revision: number; updatedAt: Date } | null> {
    await this.connectAndInit();
    const record = await this.jsonCol.findOne({ _id: docId });
    if (!record) return null;
    return {
      data: record.data,
      revision: record.revision,
      updatedAt: record.updatedAt,
    };
  }

  async flush(): Promise<void> {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.flushing || this.queue.length === 0) return;

    this.flushing = true;
    const batch = this.queue.splice(0, this.queue.length);

    try {
      await this.connectAndInit();
      const grouped = new Map<string, Uint8Array[]>();
      for (const item of batch) {
        const list = grouped.get(item.docId) ?? [];
        list.push(item.blob);
        grouped.set(item.docId, list);
      }

      await Promise.all(
        Array.from(grouped.entries()).map(([docId, blobs]) =>
          docMutex.runExclusive(docId, async () => {
            const doc = await this.docsCol.findOne(
              { _id: docId },
              { projection: { compactionVersion: 1 } }
            );
            if (!doc) return;

            const version = doc.compactionVersion;
            const now = new Date();
            const ops: CrdtUpdateRecord[] = blobs.map((b) => ({
              docId,
              compactionVersion: version,
              updateBlob: new Binary(Buffer.from(b)),
              createdAt: now,
            }));

            await this.updatesCol.insertMany(ops, { ordered: true });

            const uncompactedCount = await this.updatesCol.countDocuments({
              docId,
              compactionVersion: version,
            });

            if (uncompactedCount >= COMPACTION_THRESHOLD) {
              await this.compactLocked(docId);
            }
          })
        )
      );
    } catch (err) {
      console.error('[Mongo WAL Flush Failed]', (err as Error).message);
      if (this.queue.length < 5_000) {
        this.queue.unshift(...batch);
      }
    } finally {
      this.flushing = false;
      if (this.queue.length > 0 && !this.flushTimer) {
        this.flushTimer = setTimeout(() => {
          this.flushTimer = null;
          void this.flush();
        }, BATCH_FLUSH_MS);
      }
    }
  }

  private async compactLocked(docId: string): Promise<void> {
    const doc = await this.docsCol.findOne({ _id: docId });
    if (!doc) return;

    const version = doc.compactionVersion;
    const rows = await this.updatesCol
      .find({ docId, compactionVersion: version })
      .sort({ _id: 1 })
      .toArray();

    if (rows.length < COMPACTION_THRESHOLD) return;

    const toMerge: Uint8Array[] = [];
    if (doc.snapshot) {
      const snapBytes =
        doc.snapshot instanceof Binary
          ? doc.snapshot.buffer
          : new Uint8Array(doc.snapshot as unknown as ArrayBuffer);
      if (snapBytes.byteLength > 0) toMerge.push(snapBytes);
    }

    for (const r of rows) {
      const bytes =
        r.updateBlob instanceof Binary
          ? r.updateBlob.buffer
          : new Uint8Array(r.updateBlob as unknown as ArrayBuffer);
      toMerge.push(bytes);
    }

    const merged = Y.mergeUpdates(toMerge);
    const stateVector = Y.encodeStateVectorFromUpdate(merged);
    const nextVersion = version + 1;
    const maxId = rows[rows.length - 1]._id;

    await this.docsCol.updateOne(
      { _id: docId },
      {
        $set: {
          snapshot: new Binary(Buffer.from(merged)),
          stateVector: new Binary(Buffer.from(stateVector)),
          compactionVersion: nextVersion,
          updatedAt: new Date(),
        },
      }
    );

    await this.updatesCol.deleteMany({
      docId,
      compactionVersion: version,
      _id: { $lte: maxId },
    });
  }

  async close(): Promise<void> {
    await mongoClient.close().catch(() => {});
  }
}
const storageEngine = new MongoStorageEngine();
// 7. ROOM MANAGER (TEXT CRDT + JSON CRDT + BACKPRESSURE + REDIS PUB/SUB)
interface ClientMeta {
  userId: string;
  role: 'OWNER' | 'EDITOR' | 'VIEWER';
  isAlive: boolean;
}

interface Room {
  docId: string;
  doc: Y.Doc;
  awareness: awarenessProtocol.Awareness;
  clients: Map<WebSocket, ClientMeta>;
  evictTimer: NodeJS.Timeout | null;
  destroyed: boolean;
}

const rooms = new Map<string, Room>();
const hydratingRooms = new Map<string, Promise<Room>>();
let redisReady = false;

redisSub.on('messageBuffer', (channelBuf: Buffer, payloadBuf: Buffer) => {
  const channel = channelBuf.toString('utf8');
  if (!channel.startsWith('crdt:doc:')) return;
  const docId = channel.slice('crdt:doc:'.length);
  const room = rooms.get(docId);
  if (!room || room.destroyed) return;
  Y.applyUpdate(room.doc, new Uint8Array(payloadBuf), 'redis-remote');
});

function safeSend(ws: WebSocket, frame: Uint8Array): void {
  if (ws.readyState !== WebSocket.OPEN) return;
  if (ws.bufferedAmount > MAX_WS_BUFFERED_BYTES) return;
  ws.send(frame);
}

async function getRoom(docId: string): Promise<Room> {
  const existing = rooms.get(docId);
  if (existing && !existing.destroyed) {
    if (existing.evictTimer) {
      clearTimeout(existing.evictTimer);
      existing.evictTimer = null;
    }
    return existing;
  }

  const inflight = hydratingRooms.get(docId);
  if (inflight) return inflight;

  const promise = (async (): Promise<Room> => {
    try {
      await storageEngine.ensureDoc(docId);

      const doc = new Y.Doc();
      const awareness = new awarenessProtocol.Awareness(doc);
      const clients = new Map<WebSocket, ClientMeta>();

      await docMutex.runExclusive(docId, () => storageEngine.hydrate(docId, doc));

      const room: Room = {
        docId,
        doc,
        awareness,
        clients,
        evictTimer: null,
        destroyed: false,
      };

      doc.on('update', (update: Uint8Array, origin: unknown) => {
        if (room.destroyed) return;
        if (origin !== 'db-hydrate' && origin !== 'redis-remote') {
          storageEngine.enqueueUpdate(docId, update);
          storageEngine.scheduleJsonProjection(docId, doc, () => room.destroyed);
          if (redisReady) {
            void redisPub.publishBuffer(`crdt:doc:${docId}`, Buffer.from(update)).catch(() => {});
          }
        }

        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, MSG_SYNC);
        syncProtocol.writeUpdate(encoder, update);
        const frame = encoding.toUint8Array(encoder);

        for (const [ws] of room.clients) {
          if (ws !== origin) safeSend(ws, frame);
        }
      });

      awareness.on(
        'update',
        (
          { added, updated, removed }: { added: number[]; updated: number[]; removed: number[] },
          origin: unknown
        ) => {
          if (room.destroyed) return;
          const changed = added.concat(updated, removed);
          if (changed.length === 0) return;

          const encoder = encoding.createEncoder();
          encoding.writeVarUint(encoder, MSG_AWARENESS);
          encoding.writeVarUint8Array(
            encoder,
            awarenessProtocol.encodeAwarenessUpdate(awareness, changed)
          );
          const frame = encoding.toUint8Array(encoder);

          for (const [ws] of room.clients) {
            if (ws !== origin) safeSend(ws, frame);
          }
        }
      );

      if (redisReady) {
        await redisSub.subscribe(`crdt:doc:${docId}`).catch(() => {});
      }

      rooms.set(docId, room);
      return room;
    } finally {
      hydratingRooms.delete(docId);
    }
  })();

  hydratingRooms.set(docId, promise);
  return promise;
}

function scheduleRoomEviction(room: Room): void {
  if (room.clients.size > 0 || room.evictTimer || room.destroyed) return;
  room.evictTimer = setTimeout(async () => {
    if (room.clients.size > 0 || room.destroyed) return;
    room.destroyed = true;
    rooms.delete(room.docId);
    storageEngine.cancelJsonProjection(room.docId);
    await storageEngine.flush();
    if (redisReady) {
      await redisSub.unsubscribe(`crdt:doc:${room.docId}`).catch(() => {});
    }
    room.awareness.destroy();
    room.doc.destroy();
  }, ROOM_IDLE_TTL_MS);
}
// 8. HTTP + JSON DB ENDPOINTS + PLAYGROUND + WEBSOCKET SERVER
async function readJsonBody(req: http.IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  return raw ? JSON.parse(raw) : {};
}

function renderPlaygroundHtml(defaultDocId: string, editorToken: string): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>MongoDB + CRDT JSON Store Playground</title>
  <style>
    body { font-family: ui-sans-serif, system-ui, sans-serif; margin: 0; background: #09090b; color: #f4f4f5; }
    .top { display: flex; justify-content: space-between; align-items: center; padding: 12px 20px; border-bottom: 1px solid #27272a; background: #111114; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; padding: 16px; height: calc(100vh - 64px); box-sizing: border-box; }
    .pane { display: flex; flex-direction: column; border: 1px solid #27272a; border-radius: 10px; overflow: hidden; background: #141418; }
    .pane-hdr { display: flex; justify-content: space-between; align-items: center; padding: 10px 14px; background: #18181d; border-bottom: 1px solid #27272a; font-size: 13px; }
    textarea { flex: 1; width: 100%; border: 0; outline: 0; resize: none; padding: 14px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13px; line-height: 1.5; background: #0f0f13; color: #e4e4e7; box-sizing: border-box; }
    button { cursor: pointer; border: 1px solid #3f3f46; background: #27272a; color: #f4f4f5; border-radius: 6px; padding: 5px 10px; font-size: 12px; }
    button.active { background: #dc2626; border-color: #ef4444; }
    .badge { font-size: 11px; padding: 2px 8px; border-radius: 999px; background: #27272a; }
  </style>
</head>
<body>
  <div class="top">
    <div><strong>MongoDB + CRDT JSON Store</strong> — Doc: <code>${defaultDocId}</code></div>
    <div style="font-size:12px;color:#a1a1aa;">Left: CRDT Text + Offline Sync | Right: Live CRDT JSON Store (Y.Map -> MongoDB)</div>
  </div>
  <div class="grid" id="app"></div>
  <script type="module">
    import * as Y from 'https://esm.sh/yjs@13.6.24';
    import { IndexeddbPersistence } from 'https://esm.sh/y-indexeddb@9.0.12?deps=yjs@13.6.24';
    import * as syncProtocol from 'https://esm.sh/y-protocols@1.0.6/sync';
    import * as encoding from 'https://esm.sh/lib0@0.2.99/encoding';
    import * as decoding from 'https://esm.sh/lib0@0.2.99/decoding';

    const DOC_ID = ${JSON.stringify(defaultDocId)};
    const TOKEN = ${JSON.stringify(editorToken)};

    const app = document.getElementById('app');
    app.innerHTML = \`
      <div class="pane">
        <div class="pane-hdr">
          <div><strong>Collaborative Text (Y.Text)</strong> <span class="badge" id="st">connecting</span></div>
          <button id="offBtn">Go Offline</button>
        </div>
        <textarea id="txtArea" placeholder="Edit text collaboratively (works offline)..."></textarea>
      </div>
      <div class="pane">
        <div class="pane-hdr">
          <div><strong>CRDT JSON Store (Y.Map -> MongoDB)</strong></div>
          <button id="applyJsonBtn">Replace JSON Object</button>
        </div>
        <textarea id="jsonArea" spellcheck="false"></textarea>
      </div>
    \`;

    const txtArea = document.getElementById('txtArea');
    const jsonArea = document.getElementById('jsonArea');
    const badge = document.getElementById('st');
    const offBtn = document.getElementById('offBtn');
    const applyJsonBtn = document.getElementById('applyJsonBtn');

    const ydoc = new Y.Doc();
    const ytext = ydoc.getText('content');
    const yjson = ydoc.getMap('json');
    const idb = new IndexeddbPersistence(DOC_ID + ':mongo-unified', ydoc);

    let manualOffline = false;
    let ws = null;

    function connect() {
      if (manualOffline) return;
      const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
      ws = new WebSocket(\`\${proto}//\${location.host}/\${DOC_ID}?token=\${TOKEN}\`);
      ws.binaryType = 'arraybuffer';

      ws.onopen = () => {
        badge.textContent = 'online';
        const enc = encoding.createEncoder();
        encoding.writeVarUint(enc, 0);
        syncProtocol.writeSyncStep1(enc, ydoc);
        ws.send(encoding.toUint8Array(enc));
      };

      ws.onmessage = (ev) => {
        const dec = decoding.createDecoder(new Uint8Array(ev.data));
        if (decoding.readVarUint(dec) === 0) {
          const resp = encoding.createEncoder();
          encoding.writeVarUint(resp, 0);
          syncProtocol.readSyncMessage(dec, resp, ydoc, 'remote');
          if (encoding.length(resp) > 1 && ws.readyState === WebSocket.OPEN) {
            ws.send(encoding.toUint8Array(resp));
          }
        }
      };

      ws.onclose = () => {
        badge.textContent = manualOffline ? 'offline (local)' : 'reconnecting...';
        if (!manualOffline) setTimeout(connect, 1000);
      };
    }

    ydoc.on('update', (update, origin) => {
      if (origin !== 'remote' && ws && ws.readyState === WebSocket.OPEN && !manualOffline) {
        const enc = encoding.createEncoder();
        encoding.writeVarUint(enc, 0);
        syncProtocol.writeUpdate(enc, update);
        ws.send(encoding.toUint8Array(enc));
      }
    });

    ytext.observe(() => {
      const val = ytext.toString();
      if (txtArea.value !== val) {
        const pos = txtArea.selectionStart;
        txtArea.value = val;
        txtArea.setSelectionRange(pos, pos);
      }
    });

    yjson.observeDeep(() => {
      if (document.activeElement !== jsonArea) {
        jsonArea.value = JSON.stringify(yjson.toJSON(), null, 2);
      }
    });

    txtArea.addEventListener('input', () => {
      const cur = ytext.toString();
      const next = txtArea.value;
      if (cur === next) return;
      ydoc.transact(() => {
        ytext.delete(0, cur.length);
        ytext.insert(0, next);
      }, 'local-text');
    });

    applyJsonBtn.addEventListener('click', () => {
      try {
        const parsed = JSON.parse(jsonArea.value);
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
          alert('Root JSON value must be an object {}');
          return;
        }
        ydoc.transact(() => {
          const keys = new Set(Object.keys(parsed));
          for (const k of Array.from(yjson.keys())) {
            if (!keys.has(k)) yjson.delete(k);
          }
          for (const [k, v] of Object.entries(parsed)) {
            yjson.set(k, v);
          }
        }, 'local-json');
      } catch (e) {
        alert('Invalid JSON: ' + e.message);
      }
    });

    offBtn.addEventListener('click', () => {
      manualOffline = !manualOffline;
      offBtn.classList.toggle('active', manualOffline);
      offBtn.textContent = manualOffline ? 'Reconnect' : 'Go Offline';
      if (manualOffline) {
        badge.textContent = 'offline (local)';
        if (ws) ws.close();
      } else {
        badge.textContent = 'connecting';
        connect();
      }
    });

    idb.whenSynced.then(() => {
      txtArea.value = ytext.toString();
      jsonArea.value = JSON.stringify(yjson.toJSON(), null, 2);
      connect();
    });
  </script>
</body>
</html>`;
}

async function runDiagnostics(): Promise<void> {
  console.log('Checking MongoDB connection...');
  await storageEngine.ensureDoc('demo-doc');
  console.log('MongoDB OK & collections/indexes verified.');

  console.log('Checking Redis connection...');
  await redisPub.connect();
  await redisPub.ping();
  redisPub.disconnect();
  console.log('Redis OK.');
}

async function start(): Promise<void> {
  if (args.has('--check')) {
    await runDiagnostics();
    await storageEngine.close();
    return;
  }

  await storageEngine.ensureDoc('demo-doc');

  try {
    await redisPub.connect();
    await redisSub.connect();
    redisReady = true;
    console.log('[Redis] Connected');
  } catch {
    redisReady = false;
    console.warn('[Redis] Unavailable — single-node mode');
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);

      if (url.pathname === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            ok: true,
            db: 'mongodb',
            dbName: MONGO_DB_NAME,
            activeRooms: rooms.size,
            redisReady,
          })
        );
        return;
      }

      if (url.pathname === '/api/token') {
        const docId = url.searchParams.get('docId') || 'demo-doc';
        const userId = url.searchParams.get('userId') || crypto.randomUUID();
        const roleParam = (url.searchParams.get('role') || 'EDITOR').toUpperCase();
        const role: AuthPayload['role'] =
          roleParam === 'OWNER' || roleParam === 'VIEWER' ? roleParam : 'EDITOR';

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ docId, userId, role, token: signToken({ userId, docId, role }) }));
        return;
      }

      const jsonMatch = url.pathname.match(/^\/api\/json\/([^/]+)(\/path)?$/);
      if (jsonMatch) {
        const docId = decodeURIComponent(jsonMatch[1]);
        const isPathPatch = Boolean(jsonMatch[2]);

        if (req.method === 'GET') {
          await getRoom(docId);
          const record = await storageEngine.getJsonDoc(docId);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ docId, ...(record ?? { data: {}, revision: 0 }) }));
          return;
        }

        if (req.method === 'PUT' && !isPathPatch) {
          const body = await readJsonBody(req);
          if (!isPlainObject(body)) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Body must be a JSON object' }));
            return;
          }
          const room = await getRoom(docId);
          room.doc.transact(() => {
            syncJsonObjectToYMap(room.doc.getMap('json'), body);
          }, 'rest-put');

          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ docId, data: room.doc.getMap('json').toJSON() }));
          return;
        }

        if (req.method === 'PATCH' && isPathPatch) {
          const body = (await readJsonBody(req)) as { path?: string; value?: JsonValue };
          if (!body.path || typeof body.path !== 'string' || body.value === undefined) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Provide { "path": "a.b.c", "value": ... }' }));
            return;
          }
          const room = await getRoom(docId);
          room.doc.transact(() => {
            setJsonPath(room.doc.getMap('json'), body.path!, body.value!);
          }, 'rest-patch');

          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ docId, data: room.doc.getMap('json').toJSON() }));
          return;
        }
      }

      if (url.pathname === '/' || url.pathname === '/playground') {
        const docId = url.searchParams.get('docId') || 'demo-doc';
        const editorToken = signToken({ userId: 'user-editor', docId, role: 'EDITOR' });
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(renderPlaygroundHtml(docId, editorToken));
        return;
      }

      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Not Found' }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: (err as Error).message }));
    }
  });

  const wss = new WebSocketServer({ noServer: true });

  const heartbeatInterval = setInterval(() => {
    for (const room of rooms.values()) {
      for (const [ws, meta] of room.clients) {
        if (!meta.isAlive) {
          room.clients.delete(ws);
          ws.terminate();
          scheduleRoomEviction(room);
          continue;
        }
        meta.isAlive = false;
        ws.ping();
      }
    }
  }, HEARTBEAT_MS);

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    const docId = url.pathname.replace(/^\/+|\/+$/g, '');
    const token = url.searchParams.get('token') ?? '';

    if (!docId || docId === 'api') {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      socket.destroy();
      return;
    }

    const auth = verifyToken(token);
    if (!auth || auth.docId !== docId) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, docId, auth);
    });
  });

  wss.on('connection', async (ws: WebSocket, docId: string, auth: AuthPayload) => {
    let room: Room;
    try {
      room = await getRoom(docId);
    } catch (err) {
      console.error(`[Room Load Failed ${docId}]`, (err as Error).message);
      ws.close(1011, 'Failed to load document');
      return;
    }

    room.clients.set(ws, { userId: auth.userId, role: auth.role, isAlive: true });
    ws.on('pong', () => {
      const m = room.clients.get(ws);
      if (m) m.isAlive = true;
    });

    const initEnc = encoding.createEncoder();
    encoding.writeVarUint(initEnc, MSG_SYNC);
    syncProtocol.writeSyncStep1(initEnc, room.doc);
    safeSend(ws, encoding.toUint8Array(initEnc));

    ws.on('message', (rawData: WebSocket.RawData) => {
      try {
        const bytes =
          rawData instanceof ArrayBuffer
            ? new Uint8Array(rawData)
            : Array.isArray(rawData)
            ? new Uint8Array(Buffer.concat(rawData))
            : new Uint8Array(rawData.buffer, rawData.byteOffset, rawData.byteLength);

        const decoder = decoding.createDecoder(bytes);
        const msgType = decoding.readVarUint(decoder);

        if (msgType === MSG_SYNC) {
          const syncType = decoding.peekVarUint(decoder);
          if ((syncType === 1 || syncType === 2) && auth.role === 'VIEWER') {
            return;
          }

          const respEnc = encoding.createEncoder();
          encoding.writeVarUint(respEnc, MSG_SYNC);
          syncProtocol.readSyncMessage(decoder, respEnc, room.doc, ws);
          if (encoding.length(respEnc) > 1) {
            safeSend(ws, encoding.toUint8Array(respEnc));
          }
        } else if (msgType === MSG_AWARENESS) {
          const awarenessUpdate = decoding.readVarUint8Array(decoder);
          awarenessProtocol.applyAwarenessUpdate(room.awareness, awarenessUpdate, ws);
        }
      } catch (err) {
        console.error('[WS Message Error]', (err as Error).message);
      }
    });

    ws.on('close', () => {
      room.clients.delete(ws);
      scheduleRoomEviction(room);
    });

    ws.on('error', () => {
      room.clients.delete(ws);
      scheduleRoomEviction(room);
    });
  });

  const shutdown = async (signal: string) => {
    console.log(`\n[${signal}] Flushing WAL & closing MongoDB/Redis...`);
    clearInterval(heartbeatInterval);
    storageEngine.clearAllTimers();
    wss.close();
    server.close();
    await storageEngine.flush();
    await storageEngine.close();
    redisPub.disconnect();
    redisSub.disconnect();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('unhandledRejection', (reason) => {
    console.error('[Unhandled Rejection]', reason);
  });

  server.listen(PORT, () => {
    console.log(`Server:     http://localhost:${PORT}`);
    console.log(`Playground: http://localhost:${PORT}/playground`);
    console.log(`JSON Store: http://localhost:${PORT}/api/json/demo-doc`);
  });
}

void start();

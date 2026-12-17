import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { MongoClient, type Db } from 'mongodb';
import type { DepositStatus, EventConfig, WaitlistEntry, WaitlistStatus } from '../src/types/event.ts';

interface OrganizerAuthRecord {
  salt: string;
  hash: string;
  claimedAt: string;
}

interface LocalStoreFile {
  config: EventConfig;
  entries: WaitlistEntry[];
  organizerAuth: OrganizerAuthRecord | null;
}

export interface StorageStatus {
  mode: 'mongodb' | 'local-preview';
  databaseName: string;
  connectionError?: string;
}

const DEFAULT_EVENT_CONFIG: EventConfig = {
  title: 'NOCTURNE',
  subtitle:
    'An after-hours warehouse and rooftop sound session in Addis Ababa. Join the guestlist early—capacity is strictly capped for floor comfort.',
  dateLabel: 'Saturday, Dec 26',
  timeLabel: '9:00 PM – 3:30 AM',
  venueNeighborhood: 'Bole Atlas · Addis Ababa',
  entryPolicy: '21+ · Flash Monochrome Dress',
  totalCapacity: 250,
  conversionRatePct: 80,
  avgBarSpendPerGuest: 1200,
  contingencyPct: 10,
  tiers: [
    {
      id: 'early-release',
      name: 'Early Release',
      price: 800,
      capacity: 90,
      description: 'First wave guestlist allocation with guaranteed entry before 10:30 PM.',
      perks: ['Priority door before 10:30 PM', '1 welcome pour included', 'Main floor & terrace access'],
    },
    {
      id: 'general-entry',
      name: 'At Door Entrance',
      price: 2000,
      capacity: 160,
      description: 'Door-rate admission across the main sound room and open-air Bole terrace.',
      perks: ['Pay on arrival at the door', 'Main room + rooftop lounge', 'Digital flash photo archive'],
    },
  ],
  expenses: [
    { id: 'exp-venue', category: 'Venue', label: 'Bole Warehouse & Terrace Buyout', amount: 120000 },
    { id: 'exp-sound', category: 'Production', label: 'Line-Array Sound & Subwoofers', amount: 55000 },
    { id: 'exp-lighting', category: 'Production', label: 'Strobe Rig, Haze & Visuals', amount: 35000 },
    { id: 'exp-talent', category: 'Talent', label: 'Headliner & Support DJs (3 Sets)', amount: 50000 },
    { id: 'exp-staff', category: 'Operations', label: 'Security, Door Host & Wristbands', amount: 25000 },
    { id: 'exp-bar', category: 'Hospitality', label: 'Initial Bar Stock, Mixers & Ice', amount: 45000 },
  ],
};

const LOCAL_DATA_DIR = path.resolve(process.cwd(), '.data');
const LOCAL_STORE_PATH = path.join(LOCAL_DATA_DIR, 'waitlist-store.json');

let mongoClient: MongoClient | null = null;
let mongoDb: Db | null = null;
let mongoInitAttempted = false;
let storageStatus: StorageStatus = {
  mode: 'local-preview',
  databaseName: process.env.MONGODB_DB_NAME?.trim() || 'nocturne_party',
};

function readLocalStore(): LocalStoreFile {
  if (!fs.existsSync(LOCAL_STORE_PATH)) {
    fs.mkdirSync(LOCAL_DATA_DIR, { recursive: true });
    const initial: LocalStoreFile = {
      config: structuredClone(DEFAULT_EVENT_CONFIG),
      entries: [],
      organizerAuth: null,
    };
    fs.writeFileSync(LOCAL_STORE_PATH, JSON.stringify(initial, null, 2), 'utf8');
    return initial;
  }
  const raw = fs.readFileSync(LOCAL_STORE_PATH, 'utf8');
  return JSON.parse(raw) as LocalStoreFile;
}

function writeLocalStore(data: LocalStoreFile): void {
  fs.mkdirSync(LOCAL_DATA_DIR, { recursive: true });
  fs.writeFileSync(LOCAL_STORE_PATH, JSON.stringify(data, null, 2), 'utf8');
}

async function getMongoDb(): Promise<Db | null> {
  if (mongoDb) return mongoDb;
  if (mongoInitAttempted) return null;
  mongoInitAttempted = true;

  const uri = process.env.MONGODB_URI?.trim();
  const dbName = process.env.MONGODB_DB_NAME?.trim() || 'nocturne_party';

  if (!uri) {
    storageStatus = { mode: 'local-preview', databaseName: dbName };
    return null;
  }

  try {
    const client = new MongoClient(uri, {
      serverSelectionTimeoutMS: 5000,
      family: 4,
    });
    await client.connect();
    const db = client.db(dbName);

    // Ensure unique email index and seed collections if empty
    const entriesCol = db.collection<WaitlistEntry>('waitlist_entries');
    await entriesCol.createIndex({ email: 1 }, { unique: true });

    const configCol = db.collection<{ _id: string; config: EventConfig }>('event_config');
    const existingConfig = await configCol.findOne({ _id: 'primary' });
    if (!existingConfig) {
      await configCol.insertOne({
        _id: 'primary',
        config: structuredClone(DEFAULT_EVENT_CONFIG),
      });
    } else if (existingConfig.config?.venueNeighborhood === 'Warehouse 4B · Arts District') {
      await configCol.updateOne(
        { _id: 'primary' },
        { $set: { config: structuredClone(DEFAULT_EVENT_CONFIG) } }
      );
    } else if (
      existingConfig.config?.tiers?.some(
        (t) =>
          (t.id === 'general-entry' && t.name === 'General Entry' && t.price === 1500) ||
          t.id === 'backstage-vip'
      )
    ) {
      const updatedTiers = existingConfig.config.tiers
        .filter((t) => t.id !== 'backstage-vip')
        .map((t) =>
          t.id === 'general-entry' && t.name === 'General Entry' && t.price === 1500
            ? structuredClone(DEFAULT_EVENT_CONFIG.tiers[1])
            : t
        );
      await configCol.updateOne(
        { _id: 'primary' },
        { $set: { 'config.tiers': updatedTiers } }
      );
      await entriesCol.updateMany(
        { tierId: 'backstage-vip' },
        { $set: { tierId: 'general-entry' } }
      );
    }

    mongoClient = client;
    mongoDb = db;
    storageStatus = { mode: 'mongodb', databaseName: dbName };
    console.log(`[store] Connected to MongoDB database "${dbName}"`);
    return db;
  } catch (err) {
    const rawMessage = err instanceof Error ? err.message : 'Unable to connect to MongoDB';
    const isTlsAlert80 =
      rawMessage.includes('alert internal error') || rawMessage.includes('SSL alert number 80');
    const friendlyMessage = isTlsAlert80
      ? 'MongoDB Atlas rejected the TLS handshake (allow 0.0.0.0/0 under Atlas Network Access).'
      : 'MongoDB Atlas is currently unreachable; using local preview store.';
    console.info(`[store] ${friendlyMessage}`);
    storageStatus = {
      mode: 'local-preview',
      databaseName: dbName,
      connectionError: friendlyMessage,
    };
    return null;
  }
}

export async function reconnectMongoDb(): Promise<StorageStatus> {
  if (mongoClient) {
    try {
      await mongoClient.close();
    } catch {
      // ignore close errors
    }
    mongoClient = null;
  }
  mongoDb = null;
  mongoInitAttempted = false;
  await getMongoDb();
  return storageStatus;
}

export async function initStore(): Promise<void> {
  const db = await getMongoDb();
  if (!db) {
    readLocalStore();
  }
}

export function getStorageStatus(): StorageStatus {
  return storageStatus;
}

export async function getEventConfig(): Promise<EventConfig> {
  const db = await getMongoDb();
  if (db) {
    const doc = await db
      .collection<{ _id: string; config: EventConfig }>('event_config')
      .findOne({ _id: 'primary' });
    return doc?.config ?? structuredClone(DEFAULT_EVENT_CONFIG);
  }
  return readLocalStore().config;
}

export async function saveEventConfig(config: EventConfig): Promise<EventConfig> {
  const db = await getMongoDb();
  if (db) {
    await db
      .collection<{ _id: string; config: EventConfig }>('event_config')
      .updateOne(
        { _id: 'primary' },
        { $set: { config } },
        { upsert: true }
      );
    return config;
  }
  const store = readLocalStore();
  store.config = config;
  writeLocalStore(store);
  return config;
}

export async function listWaitlistEntries(): Promise<WaitlistEntry[]> {
  const db = await getMongoDb();
  if (db) {
    const docs = await db
      .collection<WaitlistEntry>('waitlist_entries')
      .find({}, { projection: { _id: 0 } })
      .sort({ createdAt: -1 })
      .toArray();
    return docs;
  }
  const store = readLocalStore();
  return [...store.entries].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function createWaitlistEntry(
  input: Omit<WaitlistEntry, 'id' | 'status' | 'createdAt'>
): Promise<{ ok: true; entry: WaitlistEntry; position: number } | { ok: false; code: 'DUPLICATE'; error: string }> {
  const normalizedEmail = input.email.trim().toLowerCase();
  const entry: WaitlistEntry = {
    id: `wl-${crypto.randomUUID().slice(0, 8)}`,
    name: input.name,
    email: normalizedEmail,
    handleOrPhone: input.handleOrPhone,
    tierId: input.tierId,
    partySize: input.partySize,
    referralSource: input.referralSource,
    note: input.note,
    status: 'pending',
    depositStatus: 'unpaid',
    depositAmount: 50,
    createdAt: new Date().toISOString(),
  };

  const db = await getMongoDb();
  if (db) {
    const col = db.collection<WaitlistEntry>('waitlist_entries');
    const existing = await col.findOne({ email: normalizedEmail });
    if (existing) {
      return {
        ok: false,
        code: 'DUPLICATE',
        error: 'This email is already on the waitlist.',
      };
    }
    await col.insertOne({ ...entry });
    const position = await col.countDocuments({ status: { $ne: 'declined' } });
    return { ok: true, entry, position };
  }

  const store = readLocalStore();
  const duplicate = store.entries.find((e) => e.email === normalizedEmail);
  if (duplicate) {
    return {
      ok: false,
      code: 'DUPLICATE',
      error: 'This email is already on the waitlist.',
    };
  }
  store.entries.unshift(entry);
  writeLocalStore(store);
  const position = store.entries.filter((e) => e.status !== 'declined').length;
  return { ok: true, entry, position };
}

export async function getWaitlistEntryById(id: string): Promise<WaitlistEntry | null> {
  const db = await getMongoDb();
  if (db) {
    const doc = await db
      .collection<WaitlistEntry>('waitlist_entries')
      .findOne({ id }, { projection: { _id: 0 } });
    return doc ?? null;
  }
  const store = readLocalStore();
  return store.entries.find((e) => e.id === id) ?? null;
}

export async function getWaitlistEntryByTxRef(txRef: string): Promise<WaitlistEntry | null> {
  const db = await getMongoDb();
  if (db) {
    const doc = await db
      .collection<WaitlistEntry>('waitlist_entries')
      .findOne({ depositTxRef: txRef }, { projection: { _id: 0 } });
    return doc ?? null;
  }
  const store = readLocalStore();
  return store.entries.find((e) => e.depositTxRef === txRef) ?? null;
}

export async function getWaitlistEntryByEmail(rawEmail: string): Promise<WaitlistEntry | null> {
  const email = rawEmail.trim().toLowerCase();
  if (!email) return null;
  const db = await getMongoDb();
  if (db) {
    const doc = await db
      .collection<WaitlistEntry>('waitlist_entries')
      .findOne({ email }, { projection: { _id: 0 } });
    return doc ?? null;
  }
  const store = readLocalStore();
  return store.entries.find((e) => e.email.toLowerCase() === email) ?? null;
}

export async function getWaitlistPosition(id: string): Promise<number> {
  const entries = await listWaitlistEntries();
  const activeChronological = [...entries]
    .filter((e) => e.status !== 'declined')
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const idx = activeChronological.findIndex((e) => e.id === id);
  return idx >= 0 ? idx + 1 : activeChronological.length;
}

export async function updateWaitlistEntryDeposit(
  id: string,
  update: {
    depositStatus: DepositStatus;
    depositAmount?: number;
    depositTxRef?: string;
    depositChannel?: string;
    depositPaidAt?: string;
    depositReceipt?: string;
    depositGatewayRef?: string;
  }
): Promise<WaitlistEntry | null> {
  const fields: Partial<WaitlistEntry> = {
    depositStatus: update.depositStatus,
  };
  if (update.depositAmount !== undefined) fields.depositAmount = update.depositAmount;
  if (update.depositTxRef !== undefined) fields.depositTxRef = update.depositTxRef;
  if (update.depositChannel !== undefined) fields.depositChannel = update.depositChannel;
  if (update.depositPaidAt !== undefined) fields.depositPaidAt = update.depositPaidAt;
  if (update.depositReceipt !== undefined) fields.depositReceipt = update.depositReceipt;
  if (update.depositGatewayRef !== undefined) fields.depositGatewayRef = update.depositGatewayRef;

  const db = await getMongoDb();
  if (db) {
    const col = db.collection<WaitlistEntry>('waitlist_entries');
    const result = await col.findOneAndUpdate(
      { id },
      { $set: fields },
      { returnDocument: 'after', projection: { _id: 0 } }
    );
    return result ?? null;
  }

  const store = readLocalStore();
  const idx = store.entries.findIndex((e) => e.id === id);
  if (idx === -1) return null;
  store.entries[idx] = { ...store.entries[idx], ...fields };
  writeLocalStore(store);
  return store.entries[idx];
}

export async function updateWaitlistEntryStatus(
  id: string,
  status: WaitlistStatus
): Promise<WaitlistEntry | null> {
  const db = await getMongoDb();
  if (db) {
    const col = db.collection<WaitlistEntry>('waitlist_entries');
    const result = await col.findOneAndUpdate(
      { id },
      { $set: { status } },
      { returnDocument: 'after', projection: { _id: 0 } }
    );
    return result ?? null;
  }
  const store = readLocalStore();
  const idx = store.entries.findIndex((e) => e.id === id);
  if (idx === -1) return null;
  store.entries[idx] = { ...store.entries[idx], status };
  writeLocalStore(store);
  return store.entries[idx];
}

export async function deleteWaitlistEntry(id: string): Promise<boolean> {
  const db = await getMongoDb();
  if (db) {
    const res = await db.collection<WaitlistEntry>('waitlist_entries').deleteOne({ id });
    return res.deletedCount > 0;
  }
  const store = readLocalStore();
  const prevLen = store.entries.length;
  store.entries = store.entries.filter((e) => e.id !== id);
  if (store.entries.length === prevLen) return false;
  writeLocalStore(store);
  return true;
}

export async function getOrganizerAuthRecord(): Promise<OrganizerAuthRecord | null> {
  const db = await getMongoDb();
  if (db) {
    const doc = await db
      .collection<{ _id: string; auth: OrganizerAuthRecord }>('organizer_auth')
      .findOne({ _id: 'primary' });
    return doc?.auth ?? null;
  }
  return readLocalStore().organizerAuth;
}

export async function claimOrganizerPasscode(
  passcode: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  const envPasscode = process.env.ORGANIZER_PASSCODE?.trim();
  if (envPasscode) {
    return {
      ok: false,
      error: 'Organizer passcode is already configured via environment secrets.',
    };
  }

  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(passcode, salt, 64).toString('hex');
  const authRecord: OrganizerAuthRecord = {
    salt,
    hash,
    claimedAt: new Date().toISOString(),
  };

  const db = await getMongoDb();
  if (db) {
    const col = db.collection<{ _id: string; auth: OrganizerAuthRecord }>('organizer_auth');
    try {
      await col.insertOne({ _id: 'primary', auth: authRecord });
      return { ok: true };
    } catch {
      return { ok: false, error: 'Organizer passcode has already been claimed.' };
    }
  }

  const store = readLocalStore();
  if (store.organizerAuth) {
    return { ok: false, error: 'Organizer passcode has already been claimed.' };
  }
  store.organizerAuth = authRecord;
  writeLocalStore(store);
  return { ok: true };
}

export async function verifyOrganizerPasscode(passcode: string): Promise<boolean> {
  const trimmed = passcode.trim();
  if (!trimmed) return false;

  const envPasscode = process.env.ORGANIZER_PASSCODE?.trim();
  if (envPasscode) {
    const a = Buffer.from(trimmed, 'utf8');
    const b = Buffer.from(envPasscode, 'utf8');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  const record = await getOrganizerAuthRecord();
  if (!record) return false;
  const derived = crypto.scryptSync(trimmed, record.salt, 64);
  const stored = Buffer.from(record.hash, 'hex');
  return derived.length === stored.length && crypto.timingSafeEqual(derived, stored);
}

export async function closeStore(): Promise<void> {
  if (mongoClient) {
    await mongoClient.close();
    mongoClient = null;
    mongoDb = null;
  }
}

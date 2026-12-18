#!/usr/bin/env node
/**
 * Convert the city analytics archive after converted ingest is live.
 * From Meridian/backend (dry run is the default):
 *   node migrations/convertJustGoAnalyticsEvents.js
 *   node migrations/convertJustGoAnalyticsEvents.js --apply
 *   node migrations/convertJustGoAnalyticsEvents.js --apply --backup-dir=/path/to/backups
 *
 * Apply exports each complete collection as canonical Extended JSON before any
 * writes to that city. Updates read that backup, so every changed row is backed
 * up. No Mongoose schema casting: legacy_event must survive on stored rows.
 */
const fs = require('node:fs/promises');
const { createReadStream } = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { createInterface } = require('node:readline');
const { EJSON } = require('mongoose').mongo.BSON;
const { convertJustGoAnalyticsEvent } = require('../utilities/justGoAnalyticsEvents');

const TAG = '[convert:justgo-analytics]';
const DEFAULT_BACKUP_DIR = path.resolve(__dirname, '../dump/justgo-analytics');

function parseArgs(argv) {
  const options = { apply: false };
  for (const arg of argv) {
    if (arg === '--apply') options.apply = true;
    else if (arg === '--dry-run') continue;
    else if (arg.startsWith('--backup-dir=') && arg.slice(13)) options.backupDir = path.resolve(arg.slice(13));
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (options.apply && argv.includes('--dry-run')) throw new Error('Choose --apply or --dry-run, not both.');
  return options;
}

async function exportCollection(collection, tenantKey, backupDir) {
  await fs.mkdir(backupDir, { recursive: true, mode: 0o700 });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const safeKey = encodeURIComponent(tenantKey);
  const backupPath = path.join(backupDir, `${safeKey}-analytics_events-${stamp}-${randomUUID()}.json`);
  const partialPath = `${backupPath}.partial`;
  const file = await fs.open(partialPath, 'wx', 0o600);
  const cursor = collection.find({}, { promoteValues: false }).sort({ _id: 1 });
  try {
    await file.writeFile('[\n');
    let first = true;
    for await (const event of cursor) {
      await file.writeFile(`${first ? '' : ',\n'}${EJSON.stringify(event, { relaxed: false })}`);
      first = false;
    }
    await file.writeFile('\n]\n');
    await file.sync();
  } finally {
    try { await cursor.close(); } finally { await file.close(); }
  }
  // Partial exports are never used for migration writes.
  await fs.rename(partialPath, backupPath);
  return backupPath;
}

async function* readBackup(backupPath) {
  const stream = createReadStream(backupPath, { encoding: 'utf8' });
  const lines = createInterface({ input: stream, crlfDelay: Infinity });
  try {
    for await (const line of lines) {
      if (!line || line === '[' || line === ']') continue;
      yield EJSON.parse(line.replace(/,$/, ''), { relaxed: false });
    }
  } finally {
    lines.close();
    stream.destroy();
  }
}

async function migrateCity(collection, tenantKey, {
  apply = false, backupDir = DEFAULT_BACKUP_DIR, batchSize = 200, log = console.log,
} = {}) {
  if (!Number.isInteger(batchSize) || batchSize < 1) throw new Error('batchSize must be a positive integer.');
  const result = { tenantKey, scanned: 0, convertible: 0, modified: 0,
    byOldName: Object.create(null), byNewName: Object.create(null), backupPath: null };
  if (apply) {
    result.backupPath = await exportCollection(collection, tenantKey, backupDir);
    log(`${TAG} city=${tenantKey} backup=${result.backupPath}`);
  }
  let batch = [];
  async function flush() {
    if (!batch.length) return;
    const written = await collection.bulkWrite(batch, { ordered: false });
    result.modified += written.modifiedCount;
    batch = [];
  }

  const events = apply ? readBackup(result.backupPath) : collection.find({}, { promoteValues: false });
  try {
    for await (const event of events) {
      const converted = convertJustGoAnalyticsEvent(event);
      result.scanned += 1;
      for (const [counts, name] of [[result.byOldName, event.event], [result.byNewName, converted.event]]) {
        counts[name] = (counts[name] || 0) + 1;
      }
      if (converted === event) continue;
      result.convertible += 1;
      if (!apply) continue;
      batch.push({ updateOne: {
        // An interrupted/repeated run cannot overwrite an already converted row.
        // Also avoid overwriting properties edited since the export.
        filter: { _id: event._id, event: event.event, legacy_event: { $exists: false },
          properties: Object.hasOwn(event, 'properties') ? event.properties : { $exists: false } },
        update: { $set: { event: converted.event, legacy_event: converted.legacy_event,
          properties: converted.properties } },
      } });
      if (batch.length >= batchSize) await flush();
    }
    if (apply) await flush();
  } finally {
    if (!apply) await events.close();
  }

  log(`${TAG} city=${tenantKey} mode=${apply ? 'apply' : 'dry-run'} scanned=${result.scanned} convertible=${result.convertible} modified=${result.modified}`);
  for (const [label, counts] of [['old', result.byOldName], ['new', result.byNewName]]) {
    for (const name of Object.keys(counts).sort()) log(`${TAG} city=${tenantKey} ${label}=${name} count=${counts[name]}`);
  }
  return result;
}

async function run(options = {}, dependencies) {
  if (!dependencies) {
    require('dotenv').config();
    dependencies = { ...require('../connectionsManager'), ...require('../services/tenantConfigService') };
  }
  const { connectToGlobalDatabase, connectToDatabase, syncTenantUriCache, getMergedTenants } = dependencies;
  const globalDb = await connectToGlobalDatabase();
  const req = { globalDb };
  await syncTenantUriCache(req);
  // Same city enumeration as backfillPivotCrewJoinCodes, including legacy pilots.
  const tenants = (await getMergedTenants(req)).filter(row => row.tenantType === 'pivot' || row.pivotPilot === true);
  const results = [];
  for (const tenantKey of new Set(tenants.map(row => row.tenantKey))) {
    const connection = await connectToDatabase(tenantKey);
    await connection.asPromise();
    results.push(await migrateCity(connection.db.collection('analytics_events'), tenantKey, options));
  }
  return results;
}

if (require.main === module) {
  Promise.resolve().then(() => run(parseArgs(process.argv.slice(2))))
    .catch(error => { console.error(`${TAG} failed:`, error); process.exitCode = 1; })
    .finally(async () => { await require('mongoose').disconnect(); });
}

module.exports = { parseArgs, migrateCity, run };

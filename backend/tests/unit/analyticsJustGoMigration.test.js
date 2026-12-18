const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const mongoose = require('mongoose');
const { EJSON, Long } = mongoose.mongo.BSON;
const { createMongoMemoryConnection } = require('../helpers/mongoMemory');
const { run, migrateCity, parseArgs } = require('../../migrations/convertJustGoAnalyticsEvents');

describe('Just Go analytics conversion migration (real in-memory Mongo)', () => {
  let mongo;
  let backupDir;
  let cities;
  let collections;
  let dependencies;
  let log;
  const collection = city => collections[city];
  const allRows = city => collection(city).find({}).sort({ _id: 1 }).toArray();

  beforeAll(async () => { mongo = await createMongoMemoryConnection(); });
  afterAll(async () => { await mongo?.cleanup(); });
  beforeEach(async () => {
    cities = Object.fromEntries(['nyc', 'sf', 'rpi'].map(key => [key, mongo.connection.useDb(key)]));
    await Promise.all(Object.values(cities).map(connection => connection.dropDatabase()));
    collections = {};
    for (const [key, connection] of Object.entries(cities)) {
      const getCollection = connection.db.collection.bind(connection.db);
      collections[key] = getCollection('analytics_events');
      // Reuse the native collection handle so failure-injection spies also see run().
      jest.spyOn(connection.db, 'collection').mockImplementation(name =>
        name === 'analytics_events' ? collections[key] : getCollection(name));
    }
    backupDir = await fs.mkdtemp(path.join(os.tmpdir(), 'justgo-migration-'));
    log = jest.fn();
    dependencies = {
      connectToGlobalDatabase: jest.fn().mockResolvedValue(mongo.connection),
      syncTenantUriCache: jest.fn().mockResolvedValue(undefined),
      getMergedTenants: jest.fn().mockResolvedValue([
        { tenantKey: 'nyc', tenantType: 'pivot' },
        { tenantKey: 'sf', pivotPilot: true },
        { tenantKey: 'rpi', tenantType: 'campus' },
        { tenantKey: 'nyc', tenantType: 'pivot' },
      ]),
      connectToDatabase: jest.fn(async key => cities[key]),
    };
  });
  afterEach(async () => {
    jest.restoreAllMocks();
    await fs.rm(backupDir, { recursive: true, force: true });
  });

  async function seed() {
    for (const key of Object.keys(cities)) {
      await collection(key).insertMany([
        { event_id: `${key}-card`, event: 'pivot_card_view', app: 'justgo',
          ts: new Date('2026-12-01'), user_id: new mongoose.Types.ObjectId(),
          sequence: Long.fromString('9007199254740993'),
          properties: { tenantKey: key, batchWeek: '2026-W49', eventId: 'event-1' } },
        { event_id: `${key}-ritual`, event: 'pivot_ritual_funnel', app: 'justgo',
          properties: { step: 'dashboard', batchWeek: '2026-W49' } },
        { event_id: `${key}-duplicate`, event: 'pivot_explore_entry', properties: { from: 'deck_done' } },
        { event_id: `${key}-campus`, event: 'logout', app: 'meridian' },
        { event_id: `${key}-new`, event: 'deck:card_pass', properties: { event_id: 'event-2' } },
      ]);
    }
  }

  it('defaults to a read-only dry run, reports names for every city and skips campus databases', async () => {
    await seed();
    const before = await Promise.all(Object.keys(cities).map(allRows));
    const results = await run({ backupDir, log }, dependencies);
    expect(results.map(row => row.tenantKey)).toEqual(['nyc', 'sf']);
    for (const result of results) {
      expect(result).toMatchObject({ scanned: 5, convertible: 2, modified: 0, backupPath: null,
        byOldName: { pivot_card_view: 1, pivot_ritual_funnel: 1 },
        byNewName: { 'deck:card_view': 1, 'ritual:dashboard_view': 1 } });
      expect(log).toHaveBeenCalledWith(expect.stringContaining(`city=${result.tenantKey} old=pivot_card_view count=1`));
      expect(log).toHaveBeenCalledWith(expect.stringContaining(`city=${result.tenantKey} new=deck:card_view count=1`));
    }
    expect(await Promise.all(Object.keys(cities).map(allRows))).toEqual(before);
    expect(await fs.readdir(backupDir)).toEqual([]);
    expect(dependencies.syncTenantUriCache).toHaveBeenCalledWith({ globalDb: mongo.connection });
    expect(dependencies.connectToDatabase.mock.calls).toEqual([['nyc'], ['sf']]);
  });

  it('backs up whole collections before batch writes, preserves BSON and changes nothing on a second apply', async () => {
    await seed();
    const before = { nyc: await allRows('nyc'), sf: await allRows('sf'), rpi: await allRows('rpi') };
    const originalWrite = collection('nyc').bulkWrite.bind(collection('nyc'));
    const write = jest.spyOn(collection('nyc'), 'bulkWrite').mockImplementation(async (batch, options) => {
      const files = (await fs.readdir(backupDir)).filter(name => name.startsWith('nyc-') && name.endsWith('.json'));
      expect(files).toHaveLength(1);
      const saved = EJSON.parse(await fs.readFile(path.join(backupDir, files[0]), 'utf8'), { relaxed: false });
      expect(saved).toEqual(before.nyc);
      expect(batch).toHaveLength(1);
      return originalWrite(batch, options);
    });
    const results = await run({ apply: true, backupDir, batchSize: 1, log }, dependencies);
    expect(write).toHaveBeenCalledTimes(2);
    write.mockRestore();
    for (const result of results) {
      expect(result).toMatchObject({ scanned: 5, convertible: 2, modified: 2 });
      expect(path.basename(result.backupPath)).toMatch(/analytics_events-\d{4}-\d{2}-\d{2}T.*\.json$/);
      expect(EJSON.parse(await fs.readFile(result.backupPath, 'utf8'), { relaxed: false })).toEqual(before[result.tenantKey]);
      const rows = await allRows(result.tenantKey);
      expect(rows[0]).toEqual({ ...before[result.tenantKey][0], event: 'deck:card_view', legacy_event: 'pivot_card_view',
        properties: { tenantKey: result.tenantKey, batch_week: '2026-W49', event_id: 'event-1' } });
      expect(rows[1]).toMatchObject({ event: 'ritual:dashboard_view', legacy_event: 'pivot_ritual_funnel',
        properties: { batch_week: '2026-W49' } });
      expect(rows.slice(2)).toEqual(before[result.tenantKey].slice(2));
    }
    expect(await allRows('rpi')).toEqual(before.rpi);
    const after = await Promise.all(['nyc', 'sf'].map(allRows));
    const second = await run({ apply: true, backupDir, batchSize: 1, log }, dependencies);
    expect(second.map(row => [row.convertible, row.modified])).toEqual([[0, 0], [0, 0]]);
    expect(await Promise.all(['nyc', 'sf'].map(allRows))).toEqual(after);
    expect(await fs.readdir(backupDir)).toHaveLength(4);
  });

  it('never writes if the backup cannot be completed', async () => {
    await seed();
    const before = await allRows('nyc');
    const blocker = path.join(backupDir, 'file');
    await fs.writeFile(blocker, 'not a directory');
    const write = jest.spyOn(collection('nyc'), 'bulkWrite');
    await expect(migrateCity(collection('nyc'), 'nyc', { apply: true, backupDir: blocker, log })).rejects.toThrow();
    expect(write).not.toHaveBeenCalled();
    expect(await allRows('nyc')).toEqual(before);
  });

  it('can resume after interruption between batches', async () => {
    await seed();
    const originalWrite = collection('nyc').bulkWrite.bind(collection('nyc'));
    const write = jest.spyOn(collection('nyc'), 'bulkWrite')
      .mockImplementationOnce(originalWrite)
      .mockRejectedValueOnce(new Error('interrupted'));
    await expect(migrateCity(collection('nyc'), 'nyc', { apply: true, backupDir, batchSize: 1, log }))
      .rejects.toThrow('interrupted');
    write.mockRestore();
    expect(await collection('nyc').countDocuments({ legacy_event: { $exists: true } })).toBe(1);
    const resumed = await migrateCity(collection('nyc'), 'nyc', { apply: true, backupDir, batchSize: 1, log });
    expect(resumed).toMatchObject({ convertible: 1, modified: 1 });
    expect(await collection('nyc').countDocuments({ legacy_event: { $exists: true } })).toBe(2);
  });

  it('does not overwrite a row edited after export', async () => {
    await seed();
    const originalWrite = collection('nyc').bulkWrite.bind(collection('nyc'));
    jest.spyOn(collection('nyc'), 'bulkWrite').mockImplementationOnce(async (batch, options) => {
      await collection('nyc').updateOne({ event_id: 'nyc-card' }, { $set: { 'properties.eventId': 'edited' } });
      return originalWrite(batch, options);
    });
    const result = await migrateCity(collection('nyc'), 'nyc', { apply: true, backupDir, log });
    expect(result).toMatchObject({ convertible: 2, modified: 1 });
    expect(await collection('nyc').findOne({ event_id: 'nyc-card' })).toMatchObject({
      event: 'pivot_card_view', properties: { eventId: 'edited' },
    });
  });

  it('handles an empty collection with a valid empty backup', async () => {
    const result = await migrateCity(collection('nyc'), 'nyc', { apply: true, backupDir, log });
    expect(result).toMatchObject({ scanned: 0, convertible: 0, modified: 0 });
    expect(JSON.parse(await fs.readFile(result.backupPath, 'utf8'))).toEqual([]);
  });

  it('requires the explicit apply flag and rejects ambiguous or unknown arguments', () => {
    expect(parseArgs([])).toEqual({ apply: false });
    expect(parseArgs(['--dry-run'])).toEqual({ apply: false });
    expect(parseArgs(['--apply'])).toEqual({ apply: true });
    expect(parseArgs(['--backup-dir=/tmp/backups'])).toEqual({ apply: false, backupDir: '/tmp/backups' });
    expect(() => parseArgs(['--apply', '--dry-run'])).toThrow();
    expect(() => parseArgs(['--apply=true'])).toThrow();
  });
});

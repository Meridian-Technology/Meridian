const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

jest.mock('../../aws-config', () => ({ getSignedUrlPromise: jest.fn(), headObject: jest.fn(), deleteObject: jest.fn() }));

const getGlobalModels = require('../../services/getGlobalModelService');
const admin = require('../../services/justGoHack/hackAdminService');
const { createHackService } = require('../../services/justGoHack/hackService');
const { GAP_MS, createDemoOpenNotifier } = require('../../services/justGoHack/hackDemoOpens');

const ADA = { deviceId: 'device-ada-0001', address: '10.0.0.1' };
const BEA = { deviceId: 'device-bea-0002', address: '10.0.0.1' };

jest.setTimeout(120000);

describe('demo night opens, on a real Mongo', () => {
  let server;
  let globalDb;
  let clock;
  let push;
  const now = () => clock;
  const req = () => ({ globalDb, user: { globalUserId: 'admin-1' } });
  const notifier = (options = {}) => createDemoOpenNotifier({ now, push, ...options });
  const seen = (phone) => ({ eventId: 'demo-night', title: 'Night Hack', ...phone });
  const bodies = () => push.mock.calls.map(([, build]) => build('ExponentPushToken[a]').body);

  beforeAll(async () => {
    server = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    globalDb = await mongoose.createConnection(server.getUri()).asPromise();
    await getGlobalModels({ globalDb }, 'JustGoHackOpen').JustGoHackOpen.init();
  }, 60000);

  afterAll(async () => {
    await globalDb?.close();
    await server?.stop();
  });

  beforeEach(async () => {
    await Promise.all(Object.values(globalDb.collections).map((collection) => collection.deleteMany({})));
    clock = Date.parse('2026-12-18T03:00:00Z');
    push = jest.fn().mockResolvedValue({ pushed: true, sent: 1 });
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => jest.restoreAllMocks());

  it('pushes once for an open, however long the phone polls', async () => {
    const demoSeen = notifier();
    for (let poll = 0; poll < 80; poll += 1) {
      await demoSeen(req(), seen(ADA));
      clock += 15 * 1000;
    }
    expect(clock - Date.parse('2026-12-18T03:00:00Z')).toBeGreaterThan(GAP_MS);
    expect(bodies()).toEqual(['Night Hack · first time on this phone']);
  });

  it('pushes again when the phone comes back later, and for another phone', async () => {
    const demoSeen = notifier();
    await demoSeen(req(), seen(ADA));
    clock += GAP_MS - 1000;
    await demoSeen(req(), seen(ADA));
    expect(push).toHaveBeenCalledTimes(1);
    clock += GAP_MS;
    await demoSeen(req(), seen(ADA));
    await demoSeen(req(), seen(BEA));
    expect(bodies()).toEqual([
      'Night Hack · first time on this phone',
      'Night Hack · open #2 on this phone',
      'Night Hack · first time on this phone',
    ]);
  });

  it('pushes once when two dynos see the same open', async () => {
    await Promise.all([notifier()(req(), seen(ADA)), notifier()(req(), seen(ADA))]);
    expect(push).toHaveBeenCalledTimes(1);
  });

  it('caps pushes a minute, and never rejects', async () => {
    const capped = notifier({ limits: { pushesPerMinute: 1 } });
    await capped(req(), seen(ADA));
    await capped(req(), seen(BEA));
    expect(push).toHaveBeenCalledTimes(1);

    push.mockRejectedValue(new Error('expo is down'));
    await expect(notifier()(req(), seen({ ...ADA, deviceId: 'device-cy-00003' }))).resolves.toBe(false);
  });

  it('is told about demo nights only, and only by phones', async () => {
    const onDemoSeen = jest.fn();
    const hack = createHackService({ cacheMs: 0, onDemoSeen });
    const event = { title: 'Night Hack', host: 'Founders, Inc.' };
    await admin.saveHackEvent(req(), 'real-night', { event, status: 'open', create: true });
    await admin.saveHackEvent(req(), 'demo-night', { event: { ...event, demo: true }, status: 'open', create: true });

    expect((await hack.snapshot(req(), 'real-night', ADA)).status).toBe(200);
    expect((await hack.snapshot(req(), 'demo-night')).status).toBe(200);
    expect(onDemoSeen).not.toHaveBeenCalled();

    expect((await hack.snapshot(req(), 'demo-night', ADA)).status).toBe(200);
    expect(onDemoSeen).toHaveBeenCalledTimes(1);
    expect(onDemoSeen).toHaveBeenCalledWith(expect.anything(), seen(ADA));
  });
});

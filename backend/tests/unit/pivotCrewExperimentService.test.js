const {
  getPivotCrewExperiments,
  parseCrewFlagKeys,
  resetPivotCrewExperimentCache,
} = require('../../services/pivotCrewExperimentService');

const CREW_ID = '64b7f0c2a1b2c3d4e5f60718';

function fakeClient(results = {}) {
  return {
    groupIdentify: jest.fn(),
    getFeatureFlagResult: jest.fn(async (key) => {
      const value = results[key];
      if (value instanceof Error) throw value;
      return value;
    }),
  };
}

function member() {
  return jest.fn(async () => ({ crewObjectId: CREW_ID, tenantKey: 'nyc', userId: 'tenant-user' }));
}

const req = { user: { globalUserId: 'global-1', userId: 'tenant-user' } };

beforeEach(() => resetPivotCrewExperimentCache());

describe('parseCrewFlagKeys', () => {
  it('accepts justgo-crew- keys and drops repeats', () => {
    expect(parseCrewFlagKeys('justgo-crew-quorum, justgo-crew-quorum,justgo-crew-feed-mix'))
      .toEqual({ keys: ['justgo-crew-quorum', 'justgo-crew-feed-mix'] });
  });

  it.each([
    ['', 'none'],
    ['justgo-onboarding-variant', 'a person-level flag'],
    ['justgo-crew-', 'an empty name'],
    ['justgo-crew-Quorum', 'capitals'],
    [Array.from({ length: 11 }, (_, i) => `justgo-crew-k${i}`).join(','), 'more than ten'],
  ])('rejects %s (%s)', (raw) => {
    expect(parseCrewFlagKeys(raw)).toEqual(expect.objectContaining({ status: 400, code: 'VALIDATION_ERROR' }));
  });
});

describe('getPivotCrewExperiments', () => {
  it('evaluates each flag with the crew as the group and returns variant and payload', async () => {
    const client = fakeClient({
      'justgo-crew-quorum': { enabled: true, variant: 'lower', payload: { minSwipeParticipation: 0.5 } },
      'justgo-crew-feed-mix': { enabled: true, variant: 'control', payload: null },
    });
    const result = await getPivotCrewExperiments(
      req,
      { crewId: CREW_ID, keys: 'justgo-crew-quorum,justgo-crew-feed-mix' },
      { client, requireMembership: member(), now: () => 1000 },
    );
    expect(result).toEqual({
      data: {
        experiments: {
          'justgo-crew-quorum': { variant: 'lower', payload: { minSwipeParticipation: 0.5 } },
          'justgo-crew-feed-mix': { variant: 'control', payload: null },
        },
      },
    });
    expect(client.getFeatureFlagResult).toHaveBeenCalledWith('justgo-crew-quorum', 'global-1', {
      groups: { crew: CREW_ID },
      groupProperties: { crew: { tenant_key: 'nyc' } },
      sendFeatureFlagEvents: true,
    });
    // The crew is a group with only its city; no member-written name.
    expect(client.groupIdentify).toHaveBeenCalledWith({
      groupType: 'crew', groupKey: CREW_ID, properties: { tenant_key: 'nyc' }, distinctId: 'global-1',
    });
  });

  it('gives every member of a crew the cached variant without asking PostHog again', async () => {
    const client = fakeClient({ 'justgo-crew-quorum': { enabled: true, variant: 'lower', payload: null } });
    const deps = { client, requireMembership: member(), now: () => 1000 };
    await getPivotCrewExperiments(req, { crewId: CREW_ID, keys: 'justgo-crew-quorum' }, deps);
    const other = await getPivotCrewExperiments(
      { user: { globalUserId: 'global-2' } },
      { crewId: CREW_ID, keys: 'justgo-crew-quorum' },
      deps,
    );
    expect(other.data.experiments['justgo-crew-quorum'].variant).toBe('lower');
    expect(client.getFeatureFlagResult).toHaveBeenCalledTimes(1);
    expect(client.groupIdentify).toHaveBeenCalledTimes(1);
  });

  it('asks again once the cached answer expires', async () => {
    const client = fakeClient({ 'justgo-crew-quorum': { enabled: true, variant: 'lower', payload: null } });
    let now = 1000;
    const deps = { client, requireMembership: member(), now: () => now };
    await getPivotCrewExperiments(req, { crewId: CREW_ID, keys: 'justgo-crew-quorum' }, deps);
    now += 5 * 60 * 1000 + 1;
    await getPivotCrewExperiments(req, { crewId: CREW_ID, keys: 'justgo-crew-quorum' }, deps);
    expect(client.getFeatureFlagResult).toHaveBeenCalledTimes(2);
  });

  it('leaves out flags that are off, missing or failing, and keeps the rest', async () => {
    const client = fakeClient({
      'justgo-crew-off': { enabled: false, variant: undefined, payload: undefined },
      'justgo-crew-boom': new Error('timeout'),
      'justgo-crew-ok': { enabled: true, variant: 'test', payload: null },
    });
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const result = await getPivotCrewExperiments(
      req,
      { crewId: CREW_ID, keys: 'justgo-crew-off,justgo-crew-missing,justgo-crew-boom,justgo-crew-ok' },
      { client, requireMembership: member(), now: () => 1000 },
    );
    spy.mockRestore();
    expect(result.data.experiments).toEqual({ 'justgo-crew-ok': { variant: 'test', payload: null } });
  });

  it('stays on control without a PostHog key or a global account', async () => {
    const noClient = await getPivotCrewExperiments(
      req,
      { crewId: CREW_ID, keys: 'justgo-crew-quorum' },
      { client: null, requireMembership: member() },
    );
    expect(noClient).toEqual({ data: { experiments: {} } });

    const client = fakeClient({ 'justgo-crew-quorum': { enabled: true, variant: 'lower' } });
    const legacy = await getPivotCrewExperiments(
      { user: { userId: 'tenant-user' } },
      { crewId: CREW_ID, keys: 'justgo-crew-quorum' },
      { client, requireMembership: member() },
    );
    expect(legacy).toEqual({ data: { experiments: {} } });
    expect(client.getFeatureFlagResult).not.toHaveBeenCalled();
  });

  it('answers only members, and checks the keys before membership', async () => {
    const client = fakeClient();
    const forbidden = { error: 'You are not a member of this crew.', status: 403, code: 'FORBIDDEN' };
    const requireMembership = jest.fn(async () => forbidden);
    expect(await getPivotCrewExperiments(
      req, { crewId: CREW_ID, keys: 'justgo-crew-quorum' }, { client, requireMembership },
    )).toBe(forbidden);
    expect(client.getFeatureFlagResult).not.toHaveBeenCalled();

    const invalid = await getPivotCrewExperiments(req, { crewId: CREW_ID, keys: 'other' }, { client, requireMembership });
    expect(invalid.status).toBe(400);
    expect(requireMembership).toHaveBeenCalledTimes(1);
  });
});

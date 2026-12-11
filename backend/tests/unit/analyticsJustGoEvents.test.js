const { convertJustGoAnalyticsEvent: convert, JUST_GO_ANALYTICS_EVENTS } = require('../../utilities/justGoAnalyticsEvents');

// Independent inventory from the brief's Event map, including many-to-one renames.
const renames = [
  ['pivot_auth_attempt', 'auth:start'],
  ['pivot_auth_failed', 'auth:fail'],
  ['pivot_auth_mfa_attempt', 'auth:mfa_submit'],
  ['pivot_auth_mfa_failed', 'auth:mfa_fail'],
  ['pivot_auth_completed', 'auth:complete'],
  ['logout', 'account:log_out'],
  ['account_deleted', 'account:delete'],
  ['pivot_onboarding_variant_assigned', 'onboarding:variant_assign'],
  ['pivot_onboarding_step_view', 'onboarding:step_view'],
  ['pivot_onboarding_step_completed', 'onboarding:step_complete'],
  ['pivot_onboarding_step_back', 'onboarding:step_back'],
  ['pivot_onboarding_completed', 'onboarding:complete'],
  ['pivot_onboarding_existing_account', 'onboarding:account_check'],
  ['pivot_onboarding_new_account_from_sign_in', 'onboarding:account_check'],
  ['pivot_calendar_onboarding_completed', 'permission:respond'],
  ['pivot_interests_onboarding_completed', 'interests:update'],
  ['pivot_interests_updated', 'interests:update'],
  ['pivot_contacts_onboarding_add_friend', 'friend:request_send'],
  ['pivot_contacts_onboarding_add_crew', 'crew:member_add'],
  ['pivot_contacts_onboarding_open_settings', 'permission:settings_open'],
  ['pivot_city_search_results', 'city:search'],
  ['pivot_city_selected', 'city:select'],
  ['pivot_city_entry_completed', 'city:join'],
  ['pivot_city_entry_failed', 'city:join_fail'],
  ['pivot_city_waitlist_joined', 'city:waitlist_join'],
  ['pivot_city_waitlist_failed', 'city:waitlist_join_fail'],
  ['pivot_card_view', 'deck:card_view'],
  ['pivot_card_pass', 'deck:card_pass'],
  ['pivot_card_interested', 'deck:card_interested'],
  ['pivot_external_open', 'event:ticket_open'],
  ['pivot_confirm_registered', 'event:registration_confirm'],
  ['pivot_feedback_submit', 'event:feedback_submit'],
  ['pivot_event_share', 'event:share'],
  ['pivot_calendar_add', 'event:calendar_add'],
  ['pivot_detail_open', 'event:detail_open'],
  ['pivot_dwell', 'event:dwell'],
  ['pivot_detail_dwell', 'event:dwell'],
  ['pivot_explore_open', 'explore:open'],
  ['pivot_explore_filter', 'explore:filter_change'],
  ['pivot_explore_row_impression', 'explore:row_view'],
  ['pivot_cross_crew_surface_view', 'crew:overlap_badge_view'],
  ['pivot_circle_intro_view', 'crew:intro_view'],
  ['pivot_circle_intro_try', 'crew:intro_click'],
  ['pivot_friends_tab_view', 'friend:tab_view'],
  ['pivot_friends_tab_add', 'friend:request_send'],
  ['pivot_friend_request_accept', 'friend:request_accept'],
  ['pivot_contacts_match_result', 'contacts:match'],
  ['pivot_invite_share', 'invite:share'],
  ['pivot_invite_copy', 'invite:link_copy'],
  ['pivot_invite_accepted', 'invite:accept'],
  ['pivot_referral_redeemed', 'referral:redeem'],
  ['pivot_invite_pass_open', 'invite:pass_view'],
  ['justgo_clip_handoff_boot', 'app_clip:handoff_receive'],
  ['justgo_clip_handoff_imported', 'app_clip:handoff_import'],
  ['pivot_notification_opened', 'notification:open'],
  ['pivot_notification_received_foreground', 'notification:receive'],
  ['pivot_notification_navigation_dispatched', 'notification:navigate'],
  ['pivot_notification_navigation_failed', 'notification:navigate'],
  ['api_error', 'system:api_error'],
  ['pivot_copy_pack_fallback', 'system:copy_pack_fallback'],
  ['pivot_crew_config_fallback', 'system:crew_config_fallback'],
];

function row(event, properties = {}) {
  return { event, properties, app: 'justgo', event_id: 'ack-id', ts: new Date('2026-12-01'),
    user_id: 'user-id', context: { screen: 'OriginalScreen' } };
}

describe('convertJustGoAnalyticsEvent', () => {
  it.each(renames)('converts %s to %s without changing metadata and is idempotent', (oldName, newName) => {
    const input = row(oldName, { eventId: 'event-id', batchWeek: '2026-W49', tenantKey: 'nyc' });
    const snapshot = structuredClone(input);
    const output = convert(input);
    expect(output).toMatchObject({ ...input, event: newName, legacy_event: oldName,
      properties: { event_id: 'event-id', batch_week: '2026-W49', tenantKey: 'nyc' } });
    expect(output.properties).not.toHaveProperty('eventId');
    expect(input).toEqual(snapshot);
    expect(convert(output)).toBe(output);
  });

  it.each([
    ['dashboard', 'ritual:dashboard_view'], ['deck_complete', 'ritual:deck_complete'],
    ['decide_open', 'ritual:decide_open'], ['decide_complete', 'ritual:decide_complete'],
    ['recap', 'ritual:recap_view'],
  ])('splits ritual %s', (step, event) => {
    const output = convert(row('pivot_ritual_funnel', { step, completeReason: 'confirm', crewId: 'crew' }));
    expect(output).toMatchObject({ event, legacy_event: 'pivot_ritual_funnel',
      properties: { complete_reason: 'confirm', crew_id: 'crew' } });
    expect(output.properties).not.toHaveProperty('step');
    expect(convert(output)).toBe(output);
  });

  it.each([
    [{ linkKind: 'personal', tenantKey: 'nyc' }, 'invite:link_open'],
    [{ cohortId: 'cohort' }, 'referral:link_open'],
  ])('splits invite links with %j', (properties, event) => {
    const output = convert(row('pivot_invite_deep_link_open', properties));
    expect(output).toMatchObject({ event, legacy_event: 'pivot_invite_deep_link_open' });
    expect(convert(output)).toBe(output);
  });

  it.each(['knock', 'calendar', 'contacts'].flatMap(tile =>
    [['on', 'granted'], ['off', 'denied'], ['blocked', 'blocked'], ['failed', 'failed']]
      .map(([result, expected]) => [tile, result, expected])))('converts permission %s / %s', (tile, result, expected) => {
    const output = convert(row('pivot_journey_permission', { tile, result }));
    expect(output).toMatchObject({ event: 'permission:respond', legacy_event: 'pivot_journey_permission',
      properties: { permission: tile === 'knock' ? 'notifications' : tile,
        result: expected, surface: 'onboarding_journey' } });
    expect(output.properties).not.toHaveProperty('tile');
    expect(convert(output)).toBe(output);
  });

  it.each([
    'pivot_journey_circle', 'pivot_crew_judgement_confirm', 'pivot_explore_entry',
    'pivot_contacts_match_submit', 'pivot_explore_row_tap', 'pivot_contacts_permission',
    'pivot_contacts_onboarding_denied', 'pivot_contacts_onboarding_scan',
    'pivot_contacts_onboarding_continue', 'pivot_contacts_onboarding_skip',
    'pivot_crew_onboarding_skip', 'pivot_crew_onboarding_created', 'pivot_crew_onboarding_share',
    'pivot_crew_onboarding_continue', 'pivot_notification_preprompt_view',
    'pivot_notification_preprompt_result', 'pivot_crew_judgement_swap',
    'pivot_cross_crew_surface_click', 'login_completed', 'signup_completed',
    'app_open', 'first_app_open', 'session_start', 'app_foreground', 'screen_view',
    'signup_started', 'onboarding_completed', 'search_performed', 'room_viewed',
    'event_viewed', 'event_register', 'unknown_event', 'deck:card_view',
  ])('leaves %s untouched', name => {
    const input = row(name, { batchWeek: '2026-W49', step: 'nameIt' });
    expect(convert(input)).toBe(input);
  });

  it.each(['logout', 'account_deleted', 'api_error'])('only converts shared %s for Just Go', name => {
    for (const app of ['meridian', undefined, 'other']) {
      const input = { ...row(name), app };
      expect(convert(input)).toBe(input);
    }
    expect(convert(row(name)).legacy_event).toBe(name);
  });

  it('converts Just Go trackers sent by campus installs', () => {
    expect(convert({ ...row('pivot_card_view'), app: 'meridian' }).event).toBe('deck:card_view');
  });

  it.each(['whatIs', 'thatsTheWeek', 'theOne', 'nameIt', 'welcomeBack', 'makeItStick'])('normalizes onboarding step %s', step => {
    const expected = { whatIs: 'what_is', thatsTheWeek: 'thats_the_week', theOne: 'the_one',
      nameIt: 'name_it', welcomeBack: 'welcome_back', makeItStick: 'make_it_stick' }[step];
    expect(convert(row('pivot_onboarding_step_view', { step, stepIndex: 2 })).properties)
      .toEqual({ step: expected, step_index: 2 });
    expect(convert(row('pivot_onboarding_completed', { atStep: step })).properties.at_step).toBe(expected);
  });

  it('normalizes nested keys without changing identifiers or arbitrary text', () => {
    const properties = Object.freeze({ tenantKey: 'NYC', eventId: 'CaseSensitiveId',
      nestedList: Object.freeze([Object.freeze({ someKey: 'SomeText' })]) });
    expect(convert(row('pivot_card_view', properties)).properties).toEqual({ tenantKey: 'NYC',
      event_id: 'CaseSensitiveId', nested_list: [{ some_key: 'SomeText' }] });
  });

  it('flattens Explore filters and preserves false and null', () => {
    expect(convert(row('pivot_explore_filter', { filters: { tags: ['music'], night: null,
      friendsOnly: false, excludePassed: true, queryLength: 0, sort: 'for_you' } })).properties)
      .toEqual({ filter_tags: ['music'], filter_night: null, filter_friends_only: false,
        filter_exclude_passed: true, query_length: 0, sort: 'for_you' });
  });

  it.each([
    ['pivot_onboarding_existing_account', {}, { result: 'existing' }],
    ['pivot_onboarding_new_account_from_sign_in', {}, { result: 'new' }],
    ['pivot_interests_onboarding_completed', {}, { surface: 'onboarding_classic' }],
    ['pivot_interests_updated', {}, { surface: 'profile' }],
    ['pivot_contacts_onboarding_add_friend', {}, { surface: 'onboarding_classic' }],
    ['pivot_contacts_onboarding_add_crew', {}, { surface: 'onboarding_classic' }],
    ['pivot_contacts_onboarding_open_settings', {}, { surface: 'onboarding_classic' }],
    ['pivot_friends_tab_add', {}, { surface: 'friends_tab' }],
    ['pivot_calendar_onboarding_completed', { granted: true }, { permission: 'calendar', result: 'granted', surface: 'onboarding_classic' }],
    ['pivot_calendar_onboarding_completed', { granted: false }, { result: 'denied' }],
    ['pivot_notification_received_foreground', {}, { app_state: 'foreground' }],
    ['pivot_notification_navigation_dispatched', {}, { result: 'dispatched' }],
    ['pivot_notification_navigation_failed', {}, { result: 'failed' }],
  ])('preserves known semantics for %s', (name, properties, expected) => {
    expect(convert(row(name, properties)).properties).toMatchObject(expected);
  });

  it('leaves unknown ritual steps and previously marked rows alone', () => {
    for (const input of [row('pivot_ritual_funnel', { step: 'future_step' }),
      { ...row('pivot_card_view'), legacy_event: 'previous_name' }, null, undefined]) {
      expect(convert(input)).toBe(input);
    }
  });

  it.each([
    ['contact', 'in_contacts'], ['joined with you', 'cohort'], ['3 mutual', 'mutual'],
  ])('recovers a stable reason from known historical label %s', (source, reason) => {
    expect(convert(row('pivot_friends_tab_add', { source })).properties)
      .toEqual({ reason, surface: 'friends_tab' });
  });

  it('retains unrecognized historical copy rather than inventing a reason', () => {
    expect(convert(row('pivot_friends_tab_add', { source: 'Remote copy' })).properties)
      .toEqual({ source: 'Remote copy', surface: 'friends_tab' });
  });

  it('replaces object IDs, UUIDs and numeric IDs in API paths', () => {
    const endpoint = '/v1/events/507f1f77bcf86cd799439011/users/123/550e8400-e29b-41d4-a716-446655440000?mode=read';
    expect(convert(row('api_error', { endpoint })).properties.endpoint)
      .toBe('/v1/events/:id/users/:id/:id?mode=read');
    expect(convert(row('api_error', { endpoint: '/v1/events/search' })).properties.endpoint)
      .toBe('/v1/events/search');
  });

  it('exports the complete set of names read by backend readers', () => {
    expect(Object.values(JUST_GO_ANALYTICS_EVENTS)).toEqual([
      'deck:card_view', 'deck:card_pass', 'deck:card_interested', 'event:ticket_open',
      'event:registration_confirm', 'event:feedback_submit', 'event:calendar_add',
      'invite:share', 'invite:link_copy', 'crew:overlap_badge_view',
    ]);
  });
});

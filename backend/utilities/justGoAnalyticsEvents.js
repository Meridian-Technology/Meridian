/** Historical and incoming Just Go analytics share this conversion contract. */
const RENAMES = Object.freeze({
  pivot_auth_attempt: 'auth:start',
  pivot_auth_failed: 'auth:fail',
  pivot_auth_mfa_attempt: 'auth:mfa_submit',
  pivot_auth_mfa_failed: 'auth:mfa_fail',
  pivot_auth_completed: 'auth:complete',
  logout: 'account:log_out',
  account_deleted: 'account:delete',
  pivot_onboarding_variant_assigned: 'onboarding:variant_assign',
  pivot_onboarding_step_view: 'onboarding:step_view',
  pivot_onboarding_step_completed: 'onboarding:step_complete',
  pivot_onboarding_step_back: 'onboarding:step_back',
  pivot_onboarding_completed: 'onboarding:complete',
  pivot_onboarding_existing_account: 'onboarding:account_check',
  pivot_onboarding_new_account_from_sign_in: 'onboarding:account_check',
  pivot_calendar_onboarding_completed: 'permission:respond',
  pivot_interests_onboarding_completed: 'interests:update',
  pivot_interests_updated: 'interests:update',
  pivot_contacts_onboarding_add_friend: 'friend:request_send',
  pivot_contacts_onboarding_add_crew: 'crew:member_add',
  pivot_contacts_onboarding_open_settings: 'permission:settings_open',
  pivot_city_search_results: 'city:search',
  pivot_city_selected: 'city:select',
  pivot_city_entry_completed: 'city:join',
  pivot_city_entry_failed: 'city:join_fail',
  pivot_city_waitlist_joined: 'city:waitlist_join',
  pivot_city_waitlist_failed: 'city:waitlist_join_fail',
  pivot_card_view: 'deck:card_view',
  pivot_card_pass: 'deck:card_pass',
  pivot_card_interested: 'deck:card_interested',
  pivot_external_open: 'event:ticket_open',
  pivot_confirm_registered: 'event:registration_confirm',
  pivot_feedback_submit: 'event:feedback_submit',
  pivot_event_share: 'event:share',
  pivot_calendar_add: 'event:calendar_add',
  pivot_detail_open: 'event:detail_open',
  pivot_dwell: 'event:dwell',
  pivot_detail_dwell: 'event:dwell',
  pivot_explore_open: 'explore:open',
  pivot_explore_filter: 'explore:filter_change',
  pivot_explore_row_impression: 'explore:row_view',
  pivot_cross_crew_surface_view: 'crew:overlap_badge_view',
  pivot_circle_intro_view: 'crew:intro_view',
  pivot_circle_intro_try: 'crew:intro_click',
  pivot_friends_tab_view: 'friend:tab_view',
  pivot_friends_tab_add: 'friend:request_send',
  pivot_friend_request_accept: 'friend:request_accept',
  pivot_contacts_match_result: 'contacts:match',
  pivot_invite_share: 'invite:share',
  pivot_invite_copy: 'invite:link_copy',
  pivot_invite_accepted: 'invite:accept',
  pivot_referral_redeemed: 'referral:redeem',
  pivot_invite_pass_open: 'invite:pass_view',
  justgo_clip_handoff_boot: 'app_clip:handoff_receive',
  justgo_clip_handoff_imported: 'app_clip:handoff_import',
  pivot_notification_opened: 'notification:open',
  pivot_notification_received_foreground: 'notification:receive',
  pivot_notification_navigation_dispatched: 'notification:navigate',
  pivot_notification_navigation_failed: 'notification:navigate',
  api_error: 'system:api_error',
  pivot_copy_pack_fallback: 'system:copy_pack_fallback',
  pivot_crew_config_fallback: 'system:crew_config_fallback',
});

const RITUAL_STEPS = Object.freeze({
  dashboard: 'ritual:dashboard_view',
  deck_complete: 'ritual:deck_complete',
  decide_open: 'ritual:decide_open',
  decide_complete: 'ritual:decide_complete',
  recap: 'ritual:recap_view',
});

// Public names for the backend readers; keep their queries on this contract.
const JUST_GO_ANALYTICS_EVENTS = Object.freeze({
  CARD_VIEW: RENAMES.pivot_card_view,
  CARD_PASS: RENAMES.pivot_card_pass,
  CARD_INTERESTED: RENAMES.pivot_card_interested,
  TICKET_OPEN: RENAMES.pivot_external_open,
  REGISTRATION_CONFIRM: RENAMES.pivot_confirm_registered,
  FEEDBACK_SUBMIT: RENAMES.pivot_feedback_submit,
  CALENDAR_ADD: RENAMES.pivot_calendar_add,
  INVITE_SHARE: RENAMES.pivot_invite_share,
  INVITE_LINK_COPY: RENAMES.pivot_invite_copy,
  OVERLAP_BADGE_VIEW: RENAMES.pivot_cross_crew_surface_view,
});

function snakeCase(value) {
  return value.replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[\s-]+/g, '_').toLowerCase();
}

function normalizeProperties(value) {
  if (Array.isArray(value)) return value.map(normalizeProperties);
  if (!value || Object.getPrototypeOf(value) !== Object.prototype) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [
    key === 'tenantKey' ? key : snakeCase(key), normalizeProperties(item),
  ]));
}

/**
 * Convert only events with a defined historical replacement. Duplicate moments,
 * deleted trackers, lifecycle events and campus-only events pass through by identity.
 * Never infer missing historical facts (auth mode, overlap, etc.).
 */
function convertJustGoAnalyticsEvent(event) {
  if (!event || Object.hasOwn(event, 'legacy_event')) return event;
  const oldName = event.event;
  if (['logout', 'account_deleted', 'api_error'].includes(oldName) && event.app !== 'justgo') {
    return event;
  }
  let newName = Object.hasOwn(RENAMES, oldName) ? RENAMES[oldName] : undefined;
  const original = event.properties || {};
  if (oldName === 'pivot_ritual_funnel') {
    newName = Object.hasOwn(RITUAL_STEPS, original.step) ? RITUAL_STEPS[original.step] : undefined;
  } else if (oldName === 'pivot_invite_deep_link_open') {
    newName = original.linkKind ? 'invite:link_open' : 'referral:link_open';
  } else if (oldName === 'pivot_journey_permission') {
    newName = 'permission:respond';
  }
  if (!newName) return event;

  const properties = normalizeProperties(original);
  if (newName.startsWith('onboarding:')) {
    for (const key of ['step', 'at_step']) {
      if (typeof properties[key] === 'string') properties[key] = snakeCase(properties[key]);
    }
  }
  if (oldName === 'pivot_ritual_funnel') delete properties.step;
  if (oldName === 'pivot_journey_permission') {
    properties.permission = properties.tile === 'knock' ? 'notifications' : properties.tile;
    properties.result = ({ on: 'granted', off: 'denied' })[properties.result] || properties.result;
    properties.surface = 'onboarding_journey';
    delete properties.tile;
  }
  if (oldName === 'pivot_calendar_onboarding_completed') {
    properties.permission = 'calendar';
    properties.result = properties.granted ? 'granted' : 'denied';
    properties.surface = 'onboarding_classic';
  }
  if (newName === 'onboarding:account_check') {
    properties.result = oldName === 'pivot_onboarding_existing_account' ? 'existing' : 'new';
  }
  if (oldName === 'pivot_interests_updated') properties.surface = 'profile';
  if (oldName === 'pivot_interests_onboarding_completed' || oldName.startsWith('pivot_contacts_onboarding_')) {
    properties.surface = 'onboarding_classic';
  }
  if (oldName === 'pivot_explore_filter' && properties.filters) {
    const { tags, night, friends_only, exclude_passed, query_length, sort } = properties.filters;
    const flattened = { filter_tags: tags, filter_night: night, filter_friends_only: friends_only,
      filter_exclude_passed: exclude_passed, query_length, sort };
    for (const [key, value] of Object.entries(flattened)) {
      if (value !== undefined) properties[key] = value;
    }
    delete properties.filters;
  }
  if (oldName === 'pivot_friends_tab_add') {
    properties.surface = 'friends_tab';
    // Known old default labels are recoverable; remote/localized copy is not.
    const source = properties.source;
    const reason = source === 'contact' ? 'in_contacts'
      : source === 'joined with you' ? 'cohort'
        : typeof source === 'string' && /^\d+ mutual$/.test(source) ? 'mutual' : undefined;
    if (reason) {
      properties.reason = reason;
      delete properties.source;
    }
  }
  if (oldName === 'pivot_notification_received_foreground') properties.app_state = 'foreground';
  if (newName === 'notification:navigate') {
    properties.result = oldName.endsWith('_dispatched') ? 'dispatched' : 'failed';
  }
  if (newName === 'system:api_error' && typeof properties.endpoint === 'string') {
    properties.endpoint = properties.endpoint.replace(
      /\/(?:[a-f\d]{24}|[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}|\d+)(?=\/|[?#]|$)/gi,
      '/:id',
    );
  }
  return { ...event, event: newName, legacy_event: oldName, properties };
}

module.exports = { convertJustGoAnalyticsEvent, JUST_GO_ANALYTICS_EVENTS };

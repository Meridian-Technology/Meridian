/**
 * Mobile analytics event names behind the journey funnel and path explorer.
 * Those two views still read analytics_events; journey KPIs come from domain records.
 */

const { JUST_GO_ANALYTICS_EVENTS: EVENTS } = require('./justGoAnalyticsEvents');

/** Plan aliases → real mobile analytics event names (MVP Task 4.2). */
const FUNNEL_STEP_ALIASES = {
  deck_open: EVENTS.CARD_VIEW,
  card_view: EVENTS.CARD_VIEW,
  card_interested: EVENTS.CARD_INTERESTED,
  interested: EVENTS.CARD_INTERESTED,
  external_open: EVENTS.TICKET_OPEN,
  registered: EVENTS.REGISTRATION_CONFIRM,
  confirm_registered: EVENTS.REGISTRATION_CONFIRM,
};

const DEFAULT_FUNNEL_STEPS = [
  'deck_open',
  'card_interested',
  'external_open',
  'registered',
];

const PIVOT_ANALYTICS_EVENTS = [
  EVENTS.CARD_VIEW,
  EVENTS.CARD_PASS,
  EVENTS.CARD_INTERESTED,
  EVENTS.TICKET_OPEN,
  EVENTS.REGISTRATION_CONFIRM,
  EVENTS.FEEDBACK_SUBMIT,
  EVENTS.CALENDAR_ADD,
  EVENTS.INVITE_SHARE,
  EVENTS.INVITE_LINK_COPY,
];

module.exports = {
  FUNNEL_STEP_ALIASES,
  DEFAULT_FUNNEL_STEPS,
  PIVOT_ANALYTICS_EVENTS,
};

const { createApp } = require('./app');
const { getLiveHub, liveDisabled } = require('./services/justGoLive/liveHub');
const { startPivotCrewWeekStateScheduler } = require('./services/pivotCrewWeekStateScheduler');
const { sweepPendingAutoApplyComputeJobs } = require('./services/pivotComputeAutoApplyService');
const {
  startMeridianJobWorkerLoop,
  stopMeridianJobWorkerLoop,
} = require('./services/meridianJobWorkerLoop');
const { shutdownJustGoPostHogClient } = require('./services/justGoPostHogServer');

process.once('SIGTERM', () => stopMeridianJobWorkerLoop());
process.once('SIGINT', () => stopMeridianJobWorkerLoop());
// Send queued crew-experiment exposures before the dyno stops.
process.once('SIGTERM', () => {
  shutdownJustGoPostHogClient().catch((error) => console.error('[posthog] shutdown failed', error.message));
});

// Dev and preview may override the listen port. Production must bind the platform PORT.
const PORT = process.env.NODE_ENV === 'production'
  ? (process.env.PORT || 5001)
  : (process.env.MERIDIAN_API_PORT || process.env.PORT || 5001);

const { server } = createApp();
// Just Go Live's sockets share this server with socket.io. One dyno only:
// each live event's state lives in this process. JUSTGO_LIVE_DISABLED=1
// turns it off (its routes answer 404).
if (!liveDisabled()) {
  const liveHub = getLiveHub();
  liveHub.attach(server);
  process.once('SIGTERM', () => {
    liveHub.stop().catch((error) => console.error('[live] stop failed', error.message));
  });
}
server.listen(PORT, () => {
  console.log(`Backend server is running on http://localhost:${PORT}`);
  startPivotCrewWeekStateScheduler();
  if (process.env.NODE_ENV !== 'test' && process.env.DISABLE_MERIDIAN_JOB_WORKER !== 'true') {
    startMeridianJobWorkerLoop();
  }
  if (process.env.NODE_ENV !== 'test') {
    sweepPendingAutoApplyComputeJobs().catch((error) => {
      console.error('[pivotComputeAutoApply] startup sweep failed', error);
    });
  }
});

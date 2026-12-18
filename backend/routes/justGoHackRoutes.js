const express = require('express');
const { clientAddress } = require('../services/justGoLive/liveHub');
const { getHackService } = require('../services/justGoHack/hackService');

/**
 * Just Go Hack for the clip, mounted at /pivot/hack. Plain HTTP; the
 * contract is `docs/just-go-hack.md`. The clip names itself with
 * `X-JustGo-Device`; reads work without it, writes don't.
 *
 * `JUSTGO_HACK_DISABLED=1` turns every route off.
 */
function createJustGoHackRouter(service = getHackService(), { disabled = process.env.JUSTGO_HACK_DISABLED === '1' } = {}) {
  const router = express.Router();

  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  if (disabled) {
    router.use((req, res) => res.status(404).json({ success: false, message: 'we couldn’t find this event.', code: 'HACK_NOT_FOUND' }));
    return router;
  }

  const context = (req) => ({ deviceId: req.get('x-justgo-device') || '', address: clientAddress(req) });

  const send = (label, run) => async (req, res) => {
    try {
      const result = await run(req);
      if (result.error) {
        return res.status(result.status || 400).json({ success: false, message: result.error, code: result.code });
      }
      return res.status(result.status || 200).json({ success: true, data: result.data });
    } catch (error) {
      console.error(`[hack] ${label} failed`, { name: error.name, code: error.code, message: error.message });
      return res.status(503).json({ success: false, message: 'something went sideways. try again.', code: 'HACK_UNAVAILABLE' });
    }
  };

  router.get('/:eventId', send('snapshot', (req) => service.snapshot(req, req.params.eventId, context(req))));
  router.post('/:eventId/votes', send('vote', (req) => service.vote(req, req.params.eventId, req.body, context(req))));
  router.post('/:eventId/teams', send('check-in', (req) => service.createTeam(req, req.params.eventId, req.body, context(req))));
  router.post('/:eventId/teams/join', send('join', (req) => service.joinTeam(req, req.params.eventId, req.body, context(req))));
  router.post('/:eventId/teams/leave', send('leave', (req) => service.leaveTeam(req, req.params.eventId, req.body, context(req))));
  router.post('/:eventId/reports', send('report', (req) => service.report(req, req.params.eventId, req.body, context(req))));

  return router;
}

module.exports = { createJustGoHackRouter };

const express = require('express');
const multer = require('multer');
const { verifyToken } = require('../middlewares/verifyToken');
const { requirePlatformAdmin } = require('../middlewares/requirePlatformAdmin');
const {
  listHackEvents,
  getHackEvent,
  saveHackEvent,
  setHackLive,
  createHackTeam,
  updateHackTeam,
  deleteHackTeam,
  reorderHackTeams,
  createHackVideoUpload,
  attachHackVideo,
  removeHackVideo,
  uploadHackImage,
  resolveHackReport,
} = require('../services/justGoHack/hackAdminService');

// Mounted at /admin/pivot/hack-events: Just Go Hack nights aren't tied to a city.
const router = express.Router();
router.use(verifyToken, requirePlatformAdmin);

const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 12 * 1024 * 1024 },
}).single('image');

function receiveImage(req, res, next) {
  imageUpload(req, res, (error) => {
    if (!error) return next();
    const message = error.code === 'LIMIT_FILE_SIZE'
      ? 'Images must be 12 MB or smaller.'
      : 'That upload could not be read.';
    return res.status(400).json({ success: false, message, code: 'INVALID_HACK_EVENT' });
  });
}

function handle(service) {
  return async (req, res) => {
    try {
      const result = await service(req);
      if (result.error) {
        return res.status(result.status || 400).json({
          success: false,
          message: result.error,
          code: result.code,
          errors: result.errors,
        });
      }
      return res.status(result.status || 200).json({ success: true, data: result.data });
    } catch (error) {
      console.error('[hack-admin] request failed', { name: error.name, code: error.code, message: error.message });
      if (error.status && error.status < 500) {
        return res.status(error.status).json({ success: false, message: error.message, code: error.code });
      }
      return res.status(503).json({ success: false, message: 'Hack events are temporarily unavailable. Please retry.', code: 'HACK_ADMIN_UNAVAILABLE' });
    }
  };
}

const eventId = (req) => req.params.eventId;
const teamId = (req) => req.params.teamId;

router.get('/', handle((req) => listHackEvents(req)));
router.get('/:eventId', handle((req) => getHackEvent(req, eventId(req))));
router.put('/:eventId', handle((req) => saveHackEvent(req, eventId(req), req.body)));
router.put('/:eventId/live', handle((req) => setHackLive(req, eventId(req), req.body)));
router.post('/:eventId/image', receiveImage, handle((req) => uploadHackImage(req, eventId(req), req.file)));
router.post('/:eventId/teams', handle((req) => createHackTeam(req, eventId(req), req.body)));
router.post('/:eventId/teams/reorder', handle((req) => reorderHackTeams(req, eventId(req), req.body)));
router.put('/:eventId/teams/:teamId', handle((req) => updateHackTeam(req, eventId(req), teamId(req), req.body)));
router.delete('/:eventId/teams/:teamId', handle((req) => deleteHackTeam(req, eventId(req), teamId(req))));
router.post('/:eventId/teams/:teamId/video/upload', handle((req) => createHackVideoUpload(req, eventId(req), teamId(req), req.body)));
router.post('/:eventId/teams/:teamId/video', handle((req) => attachHackVideo(req, eventId(req), teamId(req), req.body)));
router.delete('/:eventId/teams/:teamId/video', handle((req) => removeHackVideo(req, eventId(req), teamId(req))));
router.post('/:eventId/reports/:reportId/resolve', handle((req) => resolveHackReport(req, eventId(req), req.params.reportId)));

module.exports = router;

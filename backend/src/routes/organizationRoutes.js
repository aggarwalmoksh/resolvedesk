import express from 'express';
import { store } from '../db/store.js';
import { authMiddleware } from '../middleware/authMiddleware.js';
import { requireRole } from '../middleware/rbacMiddleware.js';

const router = express.Router();

router.patch('/', authMiddleware, requireRole(['owner', 'admin']), async (req, res, next) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  if (!name || [...name].length > 255 || /[\u0000-\u001f\u007f]/u.test(name)) {
    return res.status(400).json({ error: 'Enter an organization name of 1–255 characters on one line.' });
  }

  try {
    const organization = name === req.org.name ? req.org : await store.updateOrg(req.org.id, { name });
    if (!organization) return res.status(404).json({ error: 'Organization could not be found.' });
    return res.json({ data: { id: organization.id, name: organization.name } });
  } catch (error) {
    return next(error);
  }
});

export default router;

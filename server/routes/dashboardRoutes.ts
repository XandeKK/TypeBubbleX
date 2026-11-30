import { Router } from 'express';
import { getDashboard } from '../controllers/dashboardController.ts';

export const dashboardRouter = Router();

dashboardRouter.get('/', getDashboard);

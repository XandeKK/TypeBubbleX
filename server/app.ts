import cors from 'cors';
import express, { type Express } from 'express';
import { errorHandler } from './middleware/errorHandler.ts';
import { apiRouter } from './routes/index.ts';

export function createExpressApp(): Express {
  const app = express();

  app.disable('x-powered-by');
  app.use(cors());
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true }));

  app.use('/api', apiRouter);

  return app;
}

export function attachErrorMiddleware(app: Express): void {
  app.use(errorHandler);
}

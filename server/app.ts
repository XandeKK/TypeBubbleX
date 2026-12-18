import cors from 'cors';
import express, { type Express } from 'express';
import { errorHandler } from './middleware/errorHandler.ts';
import { apiRouter } from './routes/index.ts';

function isLoopbackOrigin(origin: string): boolean {
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
  } catch {
    return false;
  }
}

function getAllowedCorsOriginsFromEnv(): Set<string> {
  const raw = process.env.CORS_ALLOWED_ORIGINS || '';
  return new Set(
    raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  );
}

export function createExpressApp(): Express {
  const app = express();

  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    next();
  });
  app.use(
    cors((req, cb) => {
      const origin = req.headers.origin;
      if (!origin) {
        cb(null, { origin: false });
        return;
      }

      const forwardedHost = typeof req.headers['x-forwarded-host'] === 'string'
        ? req.headers['x-forwarded-host'].split(',')[0]?.trim().toLowerCase()
        : '';
      const requestHost = (forwardedHost || req.headers.host || '').toLowerCase();
      let isSameHost = false;
      try {
        const parsedOrigin = new URL(origin);
        isSameHost = Boolean(requestHost) && parsedOrigin.host.toLowerCase() === requestHost;
      } catch {
        isSameHost = false;
      }

      const configuredOrigins = getAllowedCorsOriginsFromEnv();
      const allowed = isSameHost || isLoopbackOrigin(origin) || configuredOrigins.has(origin);
      cb(null, { origin: allowed });
    })
  );
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true }));

  app.use('/api', apiRouter);

  return app;
}

export function attachErrorMiddleware(app: Express): void {
  app.use(errorHandler);
}

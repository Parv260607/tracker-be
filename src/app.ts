import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import { env } from './config/env';
import routes from './routes';
import { errorHandler, notFoundHandler } from './middleware/error';

export function createApp() {
  const app = express();
  app.set('trust proxy', 1); // behind Render's proxy: req.ip must be the real client address
  app.use(helmet());
  app.use(cors({ origin: env.corsOrigin, exposedHeaders: ['Content-Disposition'], allowedHeaders: ['Content-Type', 'Authorization', 'X-View-As'] }));
  app.use(express.json({ limit: '1mb' }));
  if (env.nodeEnv !== 'test') app.use(morgan('dev'));
  app.use('/api', routes);
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

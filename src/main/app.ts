import * as path from 'path';

import * as bodyParser from 'body-parser';
import config from 'config';
import cookieParser from 'cookie-parser';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { glob } from 'glob';

import { HTTPError } from './HttpError';
import { serializeJourneyMutation } from './journey/session-mutation';
import { AppInsights } from './modules/appinsights';
import { Helmet } from './modules/helmet';
import { callbackPath, idamBrowserOrigin } from './modules/idam';
import { Nunjucks } from './modules/nunjucks';
import { PropertiesVolume } from './modules/properties-volume';
import { createSession } from './modules/session';

const { Logger } = require('@hmcts/nodejs-logging');

const { setupDev } = require('./development');

const env = process.env.NODE_ENV || 'development';
const developmentMode = env === 'development';

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100, // max 100 requests per windowMs
});

export const app = express();
app.locals.ENV = env;

const logger = Logger.getLogger('app');

new PropertiesVolume().enable(env);
const { middleware: journeySession, redis: sessionRedis, isReady } = createSession();
export { sessionRedis };
app.locals.serializeJourneyMutation = serializeJourneyMutation(sessionRedis);

app.locals.sessionStoreReady = isReady;
if (!config.get<boolean>('localDevelopment')) {
  app.set('trust proxy', 1);
}
new AppInsights(callbackPath).enable();
new Nunjucks(developmentMode).enableFor(app);
// secure the application by adding various HTTP headers to its responses
new Helmet(developmentMode, idamBrowserOrigin()).enableFor(app);

app.get('/favicon.ico', limiter, (req, res) => {
  res.sendFile(path.join(__dirname, '/public/assets/images/favicon.ico'));
});

app.use(bodyParser.json());
app.use(bodyParser.urlencoded({ extended: false }));
app.use(cookieParser());
setupDev(app, developmentMode);
app.use(express.static(path.join(__dirname, 'public')));
app.use(journeySession);
app.use((req, res, next) => {
  res.setHeader('Cache-Control', 'no-cache, max-age=0, must-revalidate, no-store');
  next();
});

glob
  .sync(__dirname + '/routes/**/*.+(ts|js)')
  .map(filename => require(filename))
  .forEach(route => route.default(app));

// returning "not found" page for requests with paths not resolved by the router
app.use((req, res) => {
  res.status(404);
  res.render('not-found');
});

// error handler
app.use((err: HTTPError, req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (err.status === 404) {
    res.status(404).render('not-found');
    return;
  }
  logger.error(`${err.stack || err}`);

  // set locals, only providing error in development
  res.locals.message = err.message;
  res.locals.error = env === 'development' ? err : {};
  res.status(err.status || 500);
  res.render('error');
});

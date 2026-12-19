import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';
import { handleChatRequest } from './server/chatRoute.ts';
import {
  APP_VERSION,
  BUILD_RESULTS_PATH,
  CHAT_MODEL,
  NEARBY_ENABLED,
  SELFCHECK_BUILD_ENABLED,
  VERIFIER_MODEL,
} from './server/config.ts';
import { getLoadedKb, type LoadedKb } from './server/kb.ts';
import { handleLiveRequest } from './server/liveRoute.ts';
import { handleNearbyRequest } from './server/nearbyRoute.ts';
import { handlePlanRequest } from './server/planRoute.ts';
import { RouteRateLimiter } from './server/rateLimit.ts';
import { handleSearchRequest } from './server/searchRoute.ts';
import { runTranslatePipeline } from './server/translatePipeline.ts';
import { createGeminiVerifier } from './server/verifier.ts';
import {
  type BuildResults,
  BuildResultsSchema,
  ChatRequestSchema,
  LiveRequestBodySchema,
  NearbyRequestBodySchema,
  PlanRequestSchema,
  SearchRequestBodySchema,
  TranslateRequestSchema,
} from './src/shared/types.ts';

function readStoredBuildResults(filePath: string = BUILD_RESULTS_PATH): BuildResults {
  if (!fs.existsSync(filePath)) {
    return { updatedAt: '', rows: [] };
  }
  try {
    return BuildResultsSchema.parse(JSON.parse(fs.readFileSync(filePath, 'utf8')));
  } catch {
    return { updatedAt: '', rows: [] };
  }
}

async function loadBuildChecksRunner(): Promise<(loaded: LoadedKb) => Promise<BuildResults>> {
  const bundledPath = path.resolve(process.cwd(), 'dist/_server/buildChecks.mjs');
  if (process.env.NODE_ENV === 'production' && fs.existsSync(bundledPath)) {
    const mod = (await import(pathToFileURL(bundledPath).href)) as {
      runAllBuildChecks: (loaded: LoadedKb) => Promise<BuildResults>;
    };
    return mod.runAllBuildChecks;
  }
  const mod = (await import('./tests/buildChecks.ts')) as {
    runAllBuildChecks: (loaded: LoadedKb) => Promise<BuildResults>;
  };
  return mod.runAllBuildChecks;
}

function clientIp(req: express.Request): string {
  return req.ip || req.socket.remoteAddress || 'unknown';
}

async function startServer() {
  const loadedKb = getLoadedKb();
  const verifier = createGeminiVerifier();

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '256kb' }));

  const buildLimiter = new RouteRateLimiter(2, 5 * 60 * 1000);
  const chatLimiter = new RouteRateLimiter(20, 5 * 60 * 1000);
  const translateLimiter = new RouteRateLimiter(20, 5 * 60 * 1000);
  const liveLimiter = new RouteRateLimiter(20, 5 * 60 * 1000);
  const searchLimiter = new RouteRateLimiter(6, 5 * 60 * 1000);
  const nearbyLimiter = new RouteRateLimiter(6, 5 * 60 * 1000);
  const planLimiter = new RouteRateLimiter(20, 5 * 60 * 1000);

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      kbVersion: loadedKb.kb.meta.version,
      kbSha12: loadedKb.sha12,
      kbSha256: loadedKb.sha256,
      chatModel: CHAT_MODEL,
      verifierModel: VERIFIER_MODEL,
      appVersion: APP_VERSION,
      nearbyEnabled: NEARBY_ENABLED,
    });
  });

  app.get('/api/kb', (_req, res) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.send(loadedKb.rawJson);
  });

  app.post('/api/chat', async (req, res) => {
    const rate = chatLimiter.check(clientIp(req));
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      res.status(429).json({ error: 'rate_limited', retryAfter: rate.retryAfterSec });
      return;
    }

    const parsed = ChatRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid_request' });
      return;
    }

    try {
      let quota429 = false;
      const reply = await handleChatRequest(parsed.data, loadedKb.kb, verifier, undefined, {
        onQuota429: () => {
          quota429 = true;
        },
      });
      if (quota429) {
        res.setHeader('X-StarMate-Quota-429', '1');
      }
      res.json(reply);
    } catch {
      res.status(500).json({ error: 'chat_failed' });
    }
  });

  app.post('/api/translate', async (req, res) => {
    const rate = translateLimiter.check(clientIp(req));
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      res.status(429).json({ error: 'rate_limited', retryAfter: rate.retryAfterSec });
      return;
    }

    const parsed = TranslateRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid_request' });
      return;
    }

    try {
      const response = await runTranslatePipeline(
        parsed.data.locale,
        parsed.data.refs,
        loadedKb.kb,
        loadedKb.sha256,
        verifier,
      );
      res.json(response);
    } catch {
      res.status(500).json({ error: 'translate_failed' });
    }
  });

  app.post('/api/live', async (req, res) => {
    const rate = liveLimiter.check(clientIp(req));
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      res.status(429).json({ error: 'rate_limited', retryAfter: rate.retryAfterSec });
      return;
    }

    const parsed = LiveRequestBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid_request' });
      return;
    }

    try {
      const outcome = await handleLiveRequest(parsed.data, loadedKb.kb, verifier);
      if (!outcome.ok) {
        if (outcome.quotaExceeded) {
          res.setHeader('X-StarMate-Quota-429', '1');
        }
        res.status(outcome.status).json({
          error: outcome.error,
          quotaExceeded: outcome.quotaExceeded ?? false,
        });
        return;
      }
      res.json(outcome.response);
    } catch {
      res.status(500).json({ error: 'live_failed' });
    }
  });

  app.post('/api/search', async (req, res) => {
    const rate = searchLimiter.check(clientIp(req));
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      res.status(429).json({ error: 'rate_limited', retryAfter: rate.retryAfterSec });
      return;
    }

    const parsed = SearchRequestBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid_request' });
      return;
    }

    try {
      let quota429 = false;
      const result = await handleSearchRequest(parsed.data, {
        onQuota429: () => {
          quota429 = true;
        },
      });
      if (quota429) {
        res.setHeader('X-StarMate-Quota-429', '1');
      }
      res.json(result);
    } catch {
      res.status(500).json({ error: 'search_failed' });
    }
  });

  app.post('/api/nearby', async (req, res) => {
    if (!NEARBY_ENABLED) {
      res.status(503).json({ error: 'nearby_disabled' });
      return;
    }

    const rate = nearbyLimiter.check(clientIp(req));
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      res.status(429).json({ error: 'rate_limited', retryAfter: rate.retryAfterSec });
      return;
    }

    const parsed = NearbyRequestBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid_request' });
      return;
    }

    try {
      const result = await handleNearbyRequest(parsed.data, loadedKb.kb);
      res.json(result);
    } catch {
      res.status(500).json({ error: 'nearby_failed' });
    }
  });

  app.post('/api/plan', async (req, res) => {
    const rate = planLimiter.check(clientIp(req));
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      res.status(429).json({ error: 'rate_limited', retryAfter: rate.retryAfterSec });
      return;
    }

    const parsed = PlanRequestSchema.safeParse(req.body);
    if (!parsed.success || !parsed.data.profile.area || !parsed.data.profile.ageBand) {
      res.status(400).json({ error: 'invalid_request' });
      return;
    }

    try {
      const outcome = await handlePlanRequest(parsed.data, loadedKb.kb, verifier);
      if (outcome.quotaExceeded) {
        res.setHeader('X-StarMate-Plan-Fallback', 'quota_429');
        res.setHeader('X-StarMate-Quota-429', '1');
      }
      res.json(outcome.plan);
    } catch {
      res.status(500).json({ error: 'plan_failed' });
    }
  });

  app.get('/api/selfcheck/build', (_req, res) => {
    res.json(readStoredBuildResults());
  });

  app.post('/api/selfcheck/build', async (req, res) => {
    if (!SELFCHECK_BUILD_ENABLED) {
      res.status(403).json({ error: 'disabled' });
      return;
    }

    const rate = buildLimiter.check(clientIp(req));
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      res.status(429).json({ error: 'rate_limited', retryAfter: rate.retryAfterSec });
      return;
    }

    try {
      const runAllBuildChecks = await loadBuildChecksRunner();
      const results = await runAllBuildChecks(loadedKb);
      res.json(results);
    } catch (err) {
      res.status(500).json({
        error: 'build_check_failed',
        message: err instanceof Error ? err.message : 'Unknown error',
      });
    }
  });

  // Block uploaded chat attachments and internal server bundles from being served publicly
  app.use('/assets/aistudio', (_req, res) => {
    res.status(404).end();
  });
  app.use('/_server', (_req, res) => {
    res.status(404).end();
  });

  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Not built');
      }
    });
  }

  const PORT = Number(process.env.PORT) || 3000;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `StarMate server listening on port ${PORT} (KB ${loadedKb.kb.meta.version}, sha12 ${loadedKb.sha12})`,
    );
  });
}

startServer().catch((err) => {
  console.error('Failed to start StarMate server:', err);
  process.exit(1);
});

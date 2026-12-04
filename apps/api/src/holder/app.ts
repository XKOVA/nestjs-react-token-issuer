import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import {
  Controller,
  Get,
  Post,
  HttpCode,
  Param,
  Req,
  Res,
  Module,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import {
  json,
  static as serveStatic,
  type Request,
  type Response,
  type NextFunction,
} from 'express';
import helmet from 'helmet';
import pg from 'pg';
import { z } from 'zod';
import { holderWorkspace } from '@starter/contracts';
import { createHolderService } from './service.js';
import type { HolderSettings } from './config.js';
import { HolderErrors, trackClientAbort } from './errors.js';

const empty = z.object({}).strict();
/** Separate holder HTTPS BFF; preview and workforce routes are not mounted in this process. */
export async function createHolderApp(
  settings: HolderSettings,
  httpsOptions?: { key: Buffer; cert: Buffer },
  options: { fetchImpl?: typeof fetch; webRoot?: string } = {},
) {
  if (
    settings.origin !== 'https://localhost:5646' ||
    settings.starter !== 'token-issuer-holder'
  )
    throw new Error('Use the isolated holder origin');
  const pool = new pg.Pool({
    connectionString: settings.databaseUrl,
    max: 12,
    connectionTimeoutMillis: 5000,
    statement_timeout: 10_000,
  });
  const { auth, transfers } = createHolderService(
    settings,
    pool,
    options.fetchImpl,
  );
  try {
    await pool.query('SELECT namespace FROM helper_records LIMIT 0');
    await auth.initialize();
  } catch {
    await pool.end();
    throw new Error('Holder database or registration preflight failed');
  }
  @Controller('api')
  class HolderController {
    @Get('runtime') runtime() {
      return {
        mode: 'sandbox',
        identity: 'holder',
        starter: 'token-issuer',
        apiOrigin: settings.apiUrl,
        signingOrigin: settings.signingOrigin,
        tenantId: settings.tenantId,
        workspaceId: settings.workspaceId,
        providers: settings.providers.map((p) => p.id),
        chainRef: settings.chainRef,
        liveQualification: 'unverified',
      };
    }
    @Get('holder/session') async session(
      @Req() req: Request,
      @Res({ passthrough: true }) res: Response,
    ) {
      const status = await auth.sessionStatus(req.headers.cookie);
      if (status.clearCookie) res.setHeader('Set-Cookie', status.clearCookie);
      return status.body;
    }
    @Post('auth/:provider/start') @HttpCode(200) async login(
      @Param('provider') provider: string,
      @Req() req: Request,
      @Res() res: Response,
    ) {
      empty.parse(req.body ?? {});
      const start = await auth.begin(provider, req.headers.cookie);
      res.setHeader('Set-Cookie', start.cookie);
      res.json({ authorizationUrl: start.url });
    }
    @Get('auth/:provider/callback') async callback(
      @Param('provider') provider: string,
      @Req() req: Request,
      @Res() res: Response,
    ) {
      const result = await auth.complete(
        provider,
        new URL(req.originalUrl, settings.origin).href,
        req.headers.cookie,
      );
      if (result.complete)
        res.setHeader('Set-Cookie', [result.cookie, result.clearedFlow]);
      else if (result.cookie) res.setHeader('Set-Cookie', result.cookie);
      res.redirect(
        303,
        result.complete
          ? '/'
          : `/?login=${result.recoverable ? 'recoverable' : 'failed'}&provider=${encodeURIComponent(provider)}`,
      );
    }
    @Post('auth/:provider/retry') @HttpCode(200) async retry(
      @Param('provider') provider: string,
      @Req() req: Request,
      @Res() res: Response,
    ) {
      empty.parse(req.body ?? {});
      const result = await auth.retry(provider, req.headers.cookie);
      if (result.complete)
        res.setHeader('Set-Cookie', [result.cookie, result.clearedFlow]);
      else if (result.cookie) res.setHeader('Set-Cookie', result.cookie);
      res.json({ complete: result.complete });
    }
    @Post('holder/logout') @HttpCode(204) async logout(
      @Req() req: Request,
      @Res() res: Response,
    ) {
      empty.parse(req.body ?? {});
      res.setHeader('Set-Cookie', await auth.logout(req));
      res.status(204).end();
    }
    @Post('holder/refresh') @HttpCode(200) async refresh(@Req() req: Request) {
      empty.parse(req.body ?? {});
      return auth.refresh(req);
    }
    @Get('holder/workspace') async workspace(@Req() req: Request) {
      return holderWorkspace.parse(
        await transfers.workspace(await auth.require(req)),
      );
    }
    @Post('holder/wallet/provision') @HttpCode(200) async provision(
      @Req() req: Request,
    ) {
      empty.parse(req.body ?? {});
      return auth.ensureWallet(req);
    }
    @Post('holder/transfers') @HttpCode(200) async prepare(
      @Req() req: Request,
    ) {
      return transfers.prepare(await auth.require(req, true), req.body);
    }
    @Get('holder/transfers/:reference') async read(
      @Param('reference') reference: string,
      @Req() req: Request,
    ) {
      return transfers.read(await auth.require(req), z.uuid().parse(reference));
    }
    @Post('holder/transfers/:reference/build') @HttpCode(200) async build(
      @Param('reference') reference: string,
      @Req() req: Request,
    ) {
      empty.parse(req.body ?? {});
      return transfers.build(
        await auth.require(req, true),
        z.uuid().parse(reference),
      );
    }
    @Get('holder/transfers/:reference/hosted')
    async hostedStatus(
      @Param('reference') reference: string,
      @Req() req: Request,
    ) {
      return transfers.hostedStatus(
        await auth.require(req),
        z.uuid().parse(reference),
      );
    }

    @Post('holder/transfers/:reference/hosted')
    @HttpCode(200)
    async hosted(@Param('reference') reference: string, @Req() req: Request) {
      empty.parse(req.body ?? {});
      return transfers.beginHosted(
        await auth.require(req, true),
        z.uuid().parse(reference),
      );
    }

    @Post('holder/transfers/:reference/relay')
    @HttpCode(200)
    async relay(@Param('reference') reference: string, @Req() req: Request) {
      empty.parse(req.body ?? {});
      return transfers.relay(
        await auth.require(req, true),
        z.uuid().parse(reference),
      );
    }

    @Post('holder/transfers/:reference/reconcile')
    @HttpCode(200)
    async reconcile(
      @Param('reference') reference: string,
      @Req() req: Request,
    ) {
      empty.parse(req.body ?? {});
      return transfers.reconcile(
        await auth.require(req, true),
        z.uuid().parse(reference),
      );
    }
  }
  @Module({
    controllers: [HolderController],
    providers: [
      {
        provide: 'holder-pool',
        useValue: { onApplicationShutdown: () => pool.end() },
      },
    ],
  })
  class HolderModule {}
  let app: NestExpressApplication;
  try {
    app = await NestFactory.create<NestExpressApplication>(HolderModule, {
      logger: false,
      bodyParser: false,
      httpsOptions,
    });
  } catch {
    await pool.end();
    throw new Error('Holder HTTP initialization failed');
  }
  app.disable('x-powered-by');
  app.use(
    helmet({
      referrerPolicy: { policy: 'no-referrer' },
      crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'"],
          connectSrc: ["'self'"],
          frameSrc: ["'none'"],
          objectSrc: ["'none'"],
          frameAncestors: ["'none'"],
        },
      },
    }),
  );
  const rates = new Map<string, { count: number; until: number }>();
  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Request-Id', randomUUID());
    res.setHeader('Cache-Control', 'no-store');
    trackClientAbort(req, res);
    if (
      req.path.startsWith('/api') &&
      !req.path.endsWith('/callback') &&
      Object.keys(req.query).length
    ) {
      res.status(400).json({
        code: 'UNEXPECTED_QUERY',
        message: 'Unexpected request fields',
      });
      return;
    }
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      if (req.get('Origin') !== settings.origin) {
        res.status(403).json({
          code: 'ORIGIN_REJECTED',
          message: 'Use the exact holder application origin',
        });
        return;
      }
      const now = Date.now();
      for (const [key, value] of rates)
        if (value.until <= now) rates.delete(key);
      const key = `${req.ip}:${req.path.startsWith('/api/auth/') ? 'login' : 'write'}`,
        entry = rates.get(key) ?? { count: 0, until: now + 60_000 };
      entry.count++;
      rates.set(key, entry);
      if (
        entry.count > (req.path.startsWith('/api/auth/') ? 20 : 100) ||
        rates.size > 10000
      ) {
        res.setHeader('Retry-After', '60');
        res
          .status(429)
          .json({ code: 'RATE_LIMIT', message: 'Wait before retrying' });
        return;
      }
    }
    next();
  });
  app.use(json({ limit: '32kb' }));
  app.use(
    (error: unknown, _req: Request, res: Response, next: NextFunction) => {
      if (!error) {
        next();
        return;
      }
      res
        .status((error as { status?: number }).status === 413 ? 413 : 400)
        .json({
          code: 'INVALID_BODY',
          message: 'Use a valid bounded JSON request',
        });
    },
  );
  app.useGlobalFilters(
    new HolderErrors(undefined, (cookie) => auth.endSession(cookie)),
  );
  const server = app.getHttpAdapter().getInstance(),
    webRoot = options.webRoot ?? resolve('apps/web/dist');
  server.get('/health/live', (_req: Request, res: Response) =>
    res.json({ status: 'ok', mode: 'sandbox', identity: 'holder' }),
  );
  server.get('/health/ready', (_req: Request, res: Response) =>
    res.json({
      status: 'configuration-validated',
      persistence: 'postgresql',
      liveQualification: 'unverified',
    }),
  );
  for (const route of ['/', '/index.html', '/holder.html'])
    server.get(route, (_req: Request, res: Response) =>
      res.sendFile(resolve(webRoot, 'holder.html')),
    );
  app.use(serveStatic(webRoot, { index: false }));
  app.enableShutdownHooks();
  try {
    await app.init();
  } catch {
    await app.close();
    throw new Error('Holder routes could not initialize');
  }
  return app;
}

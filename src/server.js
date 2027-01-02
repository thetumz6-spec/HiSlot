import path from 'node:path';
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import fastifyCookie from '@fastify/cookie';
import fastifyJwt from '@fastify/jwt';
import fastifyCors from '@fastify/cors';

import { config, ROOT_DIR } from './config/env.js';
import { closePool, query } from './db/pool.js';
import { ensureSlotTablesAndSeed } from './db/migrations.js';
import authRoutes from './routes/auth.routes.js';
import masterRoutes from './routes/master.routes.js';
import slotsRoutes from './routes/slots.routes.js';
import dashboardRoutes from './routes/dashboard.routes.js';
import oappRoutes from './routes/oapp.routes.js';
import settingsRoutes from './routes/settings.routes.js';
import serviceReportRoutes from './routes/service-report.routes.js';

const fastify = Fastify({
  trustProxy: config.trustProxy,
  logger: {
    level: config.logLevel,
  },
});

if (config.nodeEnv === 'production' && config.jwtSecret === 'hislot-enterprise-jwt-secret-2026') {
  fastify.log.warn('[HiSlot] WARNING: Using default JWT_SECRET in production! Please set a strong JWT_SECRET in .env');
}

await fastify.register(fastifyCors, {
  origin: true,
  credentials: true,
});

await fastify.register(fastifyCookie);
await fastify.register(fastifyJwt, {
  secret: config.jwtSecret,
});

// Serve static frontend files (including local Tabulator vendor assets)
await fastify.register(fastifyStatic, {
  root: path.join(ROOT_DIR, 'public'),
  prefix: '/',
  setHeaders: (res, filePath) => {
    if (/\.(js|css|html)$/i.test(filePath)) {
      res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    }
  },
});

// Register API routes
await fastify.register(authRoutes);
await fastify.register(masterRoutes);
await fastify.register(slotsRoutes);
await fastify.register(dashboardRoutes);
await fastify.register(oappRoutes);
await fastify.register(settingsRoutes);
await fastify.register(serviceReportRoutes);

// Page routes
fastify.get('/login', async (request, reply) => {
  return reply.sendFile('login.html');
});

// Legacy Direct GET Route (NO LOGIN REQUIRED): /appoint?vn=...&hn=...&cln=...
fastify.get('/appoint', async (request, reply) => {
  return reply.sendFile('appoint.html');
});
fastify.get('/oapp', async (request, reply) => {
  return reply.sendFile('appoint.html');
});

// Health endpoint (supports optional ?db=1 readiness check)
fastify.get('/api/health', async (request, reply) => {
  const base = {
    status: 'ok',
    service: 'HiSlot',
    uptimeSec: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
  };
  if (request.query?.db === '1') {
    try {
      await query('SELECT 1 AS ok');
      return { ...base, database: 'connected' };
    } catch (err) {
      return reply.code(503).send({
        ...base,
        status: 'degraded',
        database: 'disconnected',
        error: err.message,
      });
    }
  }
  return base;
});

// Initialize hi.slot_clinic and hi.slot_setup tables on startup
try {
  await ensureSlotTablesAndSeed(fastify.log);
  fastify.log.info('[HiSlot] HIS MariaDB slot_clinic & slot_setup tables verified.');
} catch (err) {
  fastify.log.error({ err }, '[HiSlot] Failed to initialize HIS slot tables on startup (check .env or Settings)');
}

// Graceful shutdown for Docker (SIGTERM) and PM2 (SIGINT/SIGTERM)
let isShuttingDown = false;
async function gracefulShutdown(signal) {
  if (isShuttingDown) return;
  isShuttingDown = true;
  fastify.log.info(`[HiSlot] Received ${signal}, shutting down gracefully...`);
  try {
    await fastify.close();
    await closePool();
    fastify.log.info('[HiSlot] Shutdown complete.');
    process.exit(0);
  } catch (err) {
    fastify.log.error({ err }, '[HiSlot] Error during graceful shutdown');
    process.exit(1);
  }
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

try {
  await fastify.listen({ port: config.port, host: config.host });
  if (typeof process.send === 'function') {
    process.send('ready');
  }
  console.log(`\n=======================================================`);
  console.log(`  HiSlot Enterprise Appointment System (Fastify 5)`);
  console.log(`  Web App:      http://localhost:${config.port}`);
  console.log(`  Login Page:   http://localhost:${config.port}/login`);
  console.log(`  Legacy GET:   http://localhost:${config.port}/appoint?vn=...&hn=...&cln=...`);
  console.log(`=======================================================\n`);
} catch (err) {
  fastify.log.error(err);
  process.exit(1);
}

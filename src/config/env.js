import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const ROOT_DIR = path.resolve(__dirname, '../..');
export const ENV_PATH = process.env.ENV_PATH
  ? path.resolve(process.env.ENV_PATH)
  : path.join(ROOT_DIR, '.env');

dotenv.config({ path: ENV_PATH });

function parseRegisterBeforeMins(val, fallback = 30) {
  if (val === undefined || val === null || String(val).trim() === '') return fallback;
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(180, Math.max(0, Math.round(n)));
}

export const config = {
  port: Number(process.env.PORT || 3080),
  host: process.env.HOST || '0.0.0.0',
  nodeEnv: process.env.NODE_ENV || 'production',
  logLevel: process.env.LOG_LEVEL || 'info',
  trustProxy: process.env.TRUST_PROXY !== '0',
  jwtSecret: process.env.JWT_SECRET || 'hislot-enterprise-jwt-secret-2026',
  adminDctCodes: (process.env.ADMIN_DCT_CODES || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean),
  adminPassword: process.env.ADMIN_PASSWORD || '',
  defaultDctFormat: process.env.DEFAULT_DCT_FORMAT || '4',
  allowOtherClinicBooking: process.env.ALLOW_OTHER_CLINIC_BOOKING === '1',
  registerBeforeMins: parseRegisterBeforeMins(process.env.REGISTER_BEFORE_MINS, 30),
  his: {
    host: process.env.HIS_HOST || '192.168.8.2',
    port: Number(process.env.HIS_PORT || 3306),
    user: process.env.HIS_USER || 'hiuser',
    password: process.env.HIS_PASSWORD || '',
    database: process.env.HIS_DATABASE || 'hi',
    connectionLimit: Number(process.env.HIS_POOL_LIMIT || 15),
  },
  morprom: {
    enabled: process.env.MORPROM_ENABLED === '1',
    tokenApiUrl: process.env.MORPROM_TOKEN_API_URL || 'http://192.168.8.107:3329/v1/covid_vaccine/getToken',
    user: process.env.MORPROM_USER || '',
    passwordHash: process.env.MORPROM_PASSWORD_HASH || '',
    hospitalCode: process.env.MORPROM_HOSPITAL_CODE || '10954',
    sendUrl: process.env.MORPROM_SEND_URL || 'https://morpromt2c.moph.go.th/api/v2/send-message/send-now/',
    logoUrl: process.env.MORPROM_LOGO_URL || 'https://www.warin.go.th/hospital_warin/assets/img/logo_warin.png',
    hospName: process.env.MORPROM_HOSP_NAME || 'โรงพยาบาลวารินชำราบ',
  },
};

export function updateEnvValues(updates) {
  let content = fs.existsSync(ENV_PATH) ? fs.readFileSync(ENV_PATH, 'utf8') : '';
  const lines = content ? content.split(/\r?\n/) : [];
  const handled = new Set();

  const updatedLines = lines.map(line => {
    const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (!match) return line;
    const key = match[1];
    if (Object.prototype.hasOwnProperty.call(updates, key)) {
      handled.add(key);
      return `${key}=${updates[key] ?? ''}`;
    }
    return line;
  });

  for (const [key, value] of Object.entries(updates)) {
    if (!handled.has(key)) {
      updatedLines.push(`${key}=${value ?? ''}`);
    }
  }

  fs.writeFileSync(ENV_PATH, updatedLines.join('\n').replace(/\n+$/, '\n'), 'utf8');

  if (updates.HIS_HOST !== undefined) config.his.host = updates.HIS_HOST;
  if (updates.HIS_PORT !== undefined) config.his.port = Number(updates.HIS_PORT);
  if (updates.HIS_USER !== undefined) config.his.user = updates.HIS_USER;
  if (updates.HIS_PASSWORD !== undefined) config.his.password = updates.HIS_PASSWORD;
  if (updates.HIS_DATABASE !== undefined) config.his.database = updates.HIS_DATABASE;
  if (updates.DEFAULT_DCT_FORMAT !== undefined) config.defaultDctFormat = updates.DEFAULT_DCT_FORMAT;
  if (updates.ALLOW_OTHER_CLINIC_BOOKING !== undefined) {
    config.allowOtherClinicBooking = String(updates.ALLOW_OTHER_CLINIC_BOOKING) === '1';
  }
  if (updates.REGISTER_BEFORE_MINS !== undefined) {
    config.registerBeforeMins = parseRegisterBeforeMins(updates.REGISTER_BEFORE_MINS, 30);
  }
  if (updates.ADMIN_DCT_CODES !== undefined) {
    config.adminDctCodes = String(updates.ADMIN_DCT_CODES)
      .split(',')
      .map(s => s.trim())
      .filter(Boolean);
  }
  if (updates.MORPROM_ENABLED !== undefined) config.morprom.enabled = String(updates.MORPROM_ENABLED) === '1';
  if (updates.MORPROM_TOKEN_API_URL !== undefined) config.morprom.tokenApiUrl = String(updates.MORPROM_TOKEN_API_URL);
  if (updates.MORPROM_USER !== undefined) config.morprom.user = String(updates.MORPROM_USER);
  if (updates.MORPROM_PASSWORD_HASH !== undefined) config.morprom.passwordHash = String(updates.MORPROM_PASSWORD_HASH);
  if (updates.MORPROM_HOSPITAL_CODE !== undefined) config.morprom.hospitalCode = String(updates.MORPROM_HOSPITAL_CODE);
  if (updates.MORPROM_SEND_URL !== undefined) config.morprom.sendUrl = String(updates.MORPROM_SEND_URL);
  if (updates.MORPROM_LOGO_URL !== undefined) config.morprom.logoUrl = String(updates.MORPROM_LOGO_URL);
  if (updates.MORPROM_HOSP_NAME !== undefined) config.morprom.hospName = String(updates.MORPROM_HOSP_NAME);
}

const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const execFileAsync = promisify(execFile);

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_BACKUP_DIR = 'C:\\MSI LAPTOP FILES 10-30-2026\\CTO COMPILATION BACKUPS FROM SYSTEM';
const BACKUP_NAME = /^CTO-DSO-backup-\d{4}-\d{2}-\d{2}\.zip$/;

function localDateKey(date) {
  const pad = value => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function parseBackupTime(value) {
  const match = String(value || '15:00').match(/^(\d{1,2}):(\d{2})$/);
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) return { hour:15, minute:0 };
  return { hour:Number(match[1]), minute:Number(match[2]) };
}

function pruneOldBackups(directory, now = Date.now()) {
  const cutoff = now - 10 * DAY_MS;
  const stagingCutoff = now - DAY_MS;
  for (const entry of fs.readdirSync(directory, { withFileTypes:true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory() && entry.name.startsWith('.tracker-backup-')) {
      if (fs.statSync(file).mtimeMs < stagingCutoff) fs.rmSync(file, { recursive:true, force:true });
      continue;
    }
    if (entry.isFile() && /^CTO-DSO-backup-\d{4}-\d{2}-\d{2}\.tmp\.zip$/.test(entry.name)) {
      if (fs.statSync(file).mtimeMs < stagingCutoff) fs.unlinkSync(file);
      continue;
    }
    if (!entry.isFile() || !BACKUP_NAME.test(entry.name)) continue;
    if (fs.statSync(file).mtimeMs < cutoff) fs.unlinkSync(file);
  }
}

function jsonValue(value) {
  if (Buffer.isBuffer(value)) return { encoding:'base64', data:value.toString('base64') };
  if (Array.isArray(value)) return value.map(jsonValue);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, jsonValue(item)]));
  return value;
}

async function writePostgresSnapshot(pool, destination) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const tables = {};
    for (const table of ['users', 'sessions', 'records', 'usage', 'leave_types', 'employee_leave_allocations', 'leave_transactions', 'leave_audit']) {
      const result = await client.query(`SELECT * FROM ${table}`);
      tables[table] = result.rows.map(jsonValue);
    }
    await client.query('COMMIT');
    fs.writeFileSync(destination, JSON.stringify({ format:'tracker-postgresql-json-v1', createdAt:new Date().toISOString(), tables }, null, 2));
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch { /* retain the original failure */ }
    throw error;
  } finally { client.release(); }
}

async function createBackup({ sqlite, pool, isPg, dbPath, attachmentsPath, backupDir }) {
  const now = new Date(), key = localDateKey(now);
  fs.mkdirSync(backupDir, { recursive:true });
  pruneOldBackups(backupDir, now.getTime());
  const archive = path.join(backupDir, `CTO-DSO-backup-${key}.zip`);
  if (fs.existsSync(archive)) return false;

  const stage = fs.mkdtempSync(path.join(backupDir, '.tracker-backup-'));
  const temporaryArchive = path.join(backupDir, `CTO-DSO-backup-${key}.tmp.zip`);
  try {
    if (isPg) {
      const snapshot = path.join(stage, 'database-postgres.json');
      await writePostgresSnapshot(pool, snapshot);
      if (fs.existsSync(attachmentsPath)) fs.cpSync(attachmentsPath, path.join(stage, 'attachments'), { recursive:true });
      writeManifest(stage, now, 'PostgreSQL logical JSON snapshot');
      await compress(stage, temporaryArchive);
      fs.renameSync(temporaryArchive, archive);
      pruneOldBackups(backupDir);
      return true;
    }
    sqlite.exec('PRAGMA wal_checkpoint(FULL)');
    fs.copyFileSync(dbPath, path.join(stage, 'tracker.sqlite3'));
    if (fs.existsSync(attachmentsPath)) fs.cpSync(attachmentsPath, path.join(stage, 'attachments'), { recursive:true });
    writeManifest(stage, now, 'SQLite database file');
    await compress(stage, temporaryArchive);
    fs.renameSync(temporaryArchive, archive);
    pruneOldBackups(backupDir);
    return true;
  } catch (error) {
    if (fs.existsSync(temporaryArchive)) fs.rmSync(temporaryArchive, { force:true });
    throw error;
  } finally {
    fs.rmSync(stage, { recursive:true, force:true });
  }
}

function writeManifest(stage, createdAt, databaseFormat) {
  fs.writeFileSync(path.join(stage, 'manifest.json'), JSON.stringify({
    createdAt:createdAt.toISOString(), databaseFormat,
    includesUploadedDocuments:fs.existsSync(path.join(stage, 'attachments'))
  }, null, 2));
}

async function compress(sourceDirectory, destination) {
  const command = "$source = Join-Path $env:TRACKER_BACKUP_STAGE '*'; Compress-Archive -Path $source -DestinationPath $env:TRACKER_BACKUP_ARCHIVE -CompressionLevel Optimal -Force";
  await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], {
    windowsHide:true, stdio:'pipe', maxBuffer:4 * 1024 * 1024,
    env:{ ...process.env, TRACKER_BACKUP_STAGE:sourceDirectory, TRACKER_BACKUP_ARCHIVE:destination }
  });
}

function startBackupScheduler(options = {}) {
  const backupDir = process.env.TRACKER_BACKUP_DIR || options.backupDir || DEFAULT_BACKUP_DIR;
  const { hour, minute } = parseBackupTime(process.env.TRACKER_BACKUP_TIME || '15:00');
  let running = false;
  try { fs.mkdirSync(backupDir, { recursive:true }); pruneOldBackups(backupDir); }
  catch (error) { console.error(`Backup destination is not available yet: ${error.message}`); }

  async function runBackup() {
    if (running) return false;
    running = true;
    try {
      const created = await createBackup({ ...options, backupDir });
      if (created) console.log(`Daily tracker backup created: ${path.join(backupDir, `CTO-DSO-backup-${localDateKey(new Date())}.zip`)}`);
      return true;
    } catch (error) { console.error(`Daily tracker backup failed: ${error.message}`); return false; }
    finally { running = false; }
  }

  function scheduleRetry() {
    const timer = setTimeout(async () => { if (!await runBackup()) scheduleRetry(); }, 60 * 60 * 1000);
    timer.unref?.();
  }

  function scheduleNext() {
    const now = new Date(), target = new Date(now);
    target.setHours(hour, minute, 0, 0);
    if (target <= now) target.setDate(target.getDate() + 1);
    const timer = setTimeout(async () => { if (!await runBackup()) scheduleRetry(); scheduleNext(); }, Math.max(1000, target.getTime() - now.getTime()));
    timer.unref?.();
  }

  const now = new Date(), targetToday = new Date(now);
  targetToday.setHours(hour, minute, 0, 0);
  const todaysArchive = path.join(backupDir, `CTO-DSO-backup-${localDateKey(now)}.zip`);
  if (now >= targetToday && !fs.existsSync(todaysArchive)) void runBackup().then(success => { if (!success) scheduleRetry(); });
  scheduleNext();
  return { runBackup };
}

module.exports = { startBackupScheduler };

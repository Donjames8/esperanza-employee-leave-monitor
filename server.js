#!/usr/bin/env node
// School LAN server for the Esperanza Employee Leave Monitoring System (SQLite or PostgreSQL).
const http = require('node:http');
const https = require('node:https');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { URL } = require('node:url');
const { DatabaseSync } = require('node:sqlite');
const readline = require('node:readline/promises');
const { startBackupScheduler } = require('./backup.js');

const ROOT = __dirname, HTML = path.join(ROOT, 'frontend', 'main.html');
const ASSETS = path.join(ROOT, 'frontend', 'assets'), MODULES = path.join(ROOT, 'frontend', 'modules'), DATA = path.join(ROOT, 'data');
const FILES = path.join(DATA, 'attachments'), DB_PATH = path.join(DATA, 'tracker.sqlite3');
const SESSION_SECONDS = 12 * 60 * 60, MAX_BODY = 44 * 1024 * 1024, MAX_FILE = 30 * 1024 * 1024;
const mime = { '.html':'text/html; charset=utf-8', '.css':'text/css; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.png':'image/png', '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.jpe':'image/jpeg', '.jfif':'image/jpeg', '.gif':'image/gif', '.webp':'image/webp', '.avif':'image/avif', '.bmp':'image/bmp', '.tif':'image/tiff', '.tiff':'image/tiff', '.ico':'image/x-icon', '.svg':'image/svg+xml', '.pdf':'application/pdf' };
const DEFAULT_LEAVE_TYPES = [
  ['SL','Sick Leave','Annual entitlement is configured for each employee and year.',0],
  ['VL','Vacation Leave','Annual entitlement is configured for each employee and year.',0],
  ['WELLNESS','Wellness Leave','Five days per employee each calendar year; unused days do not carry over.',0],
  ['SOLO-PARENT','Solo Parent Leave','Requires administrator-verified eligibility and supporting documentation.',1],
  ['FORCED','Mandatory / Forced Leave','Annual entitlement, compliance minimum, deadline, and exemptions are configurable.',0],
  ['SPECIAL-PRIVILEGE','Special Privilege Leave','Requires administrator-verified eligibility and supporting documentation.',1]
];

function loadEnv() {
  const file = path.join(ROOT, '.env'); if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.trim().match(/^([^#=\s]+)\s*=\s*(.*)$/); if (!m) continue;
    let v = m[2].trim(); if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (process.env[m[1]] === undefined) process.env[m[1]] = v;
  }
}
loadEnv();
const DATABASE_URL = (process.env.TRACKER_DATABASE_URL || '').trim();
if (DATABASE_URL && !/^postgres(?:ql)?:\/\//i.test(DATABASE_URL)) throw new Error('TRACKER_DATABASE_URL must start with postgres:// or postgresql://');
fs.mkdirSync(FILES, { recursive: true });

let sqlite, pool, isPg = Boolean(DATABASE_URL);
if (isPg) {
  try { const { Pool } = require('pg'); pool = new Pool({ connectionString: DATABASE_URL }); }
  catch { throw new Error('PostgreSQL is configured, but the pg package is missing. Run npm install.'); }
} else {
  sqlite = new DatabaseSync(DB_PATH); sqlite.exec('PRAGMA foreign_keys=ON');
}
function sqlForPg(sql) { let i = 0; return sql.replace(/\?/g, () => `$${++i}`); }
async function query(sql, args = []) {
  if (isPg) { const r = await pool.query(sqlForPg(sql), args); return { rows:r.rows, changes:r.rowCount || 0 }; }
  const stmt = sqlite.prepare(sql), rows = /^\s*(SELECT|PRAGMA)/i.test(sql);
  if (rows) return { rows:stmt.all(...args), changes:0 };
  const result = stmt.run(...args); return { rows:[], changes:Number(result.changes) };
}
async function initDb() {
  if (isPg) {
    await query(`CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,email TEXT UNIQUE NOT NULL,name TEXT NOT NULL,role TEXT NOT NULL CHECK(role IN ('admin','personnel')),staff_type TEXT NOT NULL DEFAULT 'teaching',salt BYTEA NOT NULL,password_hash BYTEA NOT NULL,active INTEGER NOT NULL DEFAULT 1,created BIGINT NOT NULL)`);
    await query("ALTER TABLE users ADD COLUMN IF NOT EXISTS staff_type TEXT NOT NULL DEFAULT 'teaching'");
    await query('CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,expires BIGINT NOT NULL)');
    await query("CREATE TABLE IF NOT EXISTS records(id TEXT PRIMARY KEY,owner_id TEXT NOT NULL REFERENCES users(id),employee TEXT NOT NULL,ref TEXT NOT NULL,date TEXT NOT NULL,date_end TEXT NOT NULL DEFAULT '',days DOUBLE PRECISION NOT NULL,note TEXT NOT NULL DEFAULT '',file_name TEXT NOT NULL,file_path TEXT NOT NULL,created BIGINT NOT NULL)");
    await query("CREATE TABLE IF NOT EXISTS usage(id TEXT PRIMARY KEY,record_id TEXT NOT NULL REFERENCES records(id) ON DELETE CASCADE,user_id TEXT NOT NULL REFERENCES users(id),date TEXT NOT NULL,date_end TEXT NOT NULL DEFAULT '',days DOUBLE PRECISION NOT NULL,reason TEXT NOT NULL DEFAULT '',created BIGINT NOT NULL)");
    await query("ALTER TABLE usage ADD COLUMN IF NOT EXISTS date_end TEXT NOT NULL DEFAULT ''");
  } else {
    sqlite.exec(`CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,email TEXT UNIQUE NOT NULL,name TEXT NOT NULL,role TEXT NOT NULL CHECK(role IN ('admin','personnel')),staff_type TEXT NOT NULL DEFAULT 'teaching',salt BLOB NOT NULL,password_hash BLOB NOT NULL,active INTEGER NOT NULL DEFAULT 1,created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS records(id TEXT PRIMARY KEY,owner_id TEXT NOT NULL REFERENCES users(id),employee TEXT NOT NULL,ref TEXT NOT NULL,date TEXT NOT NULL,date_end TEXT NOT NULL DEFAULT '',days REAL NOT NULL,note TEXT NOT NULL DEFAULT '',file_name TEXT NOT NULL,file_path TEXT NOT NULL,created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS usage(id TEXT PRIMARY KEY,record_id TEXT NOT NULL REFERENCES records(id) ON DELETE CASCADE,user_id TEXT NOT NULL REFERENCES users(id),date TEXT NOT NULL,date_end TEXT NOT NULL DEFAULT '',days REAL NOT NULL,reason TEXT NOT NULL DEFAULT '',created INTEGER NOT NULL);`);
    if (!sqlite.prepare('PRAGMA table_info(users)').all().some(x => x.name === 'staff_type')) sqlite.exec("ALTER TABLE users ADD COLUMN staff_type TEXT NOT NULL DEFAULT 'teaching'");
    if (!sqlite.prepare('PRAGMA table_info(usage)').all().some(x => x.name === 'date_end')) sqlite.exec("ALTER TABLE usage ADD COLUMN date_end TEXT NOT NULL DEFAULT ''");
  }
  await query(`CREATE TABLE IF NOT EXISTS leave_types(
    id TEXT PRIMARY KEY, code TEXT UNIQUE NOT NULL, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
    eligibility_required INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, created BIGINT NOT NULL)`);
  await query(`CREATE TABLE IF NOT EXISTS employee_leave_allocations(
    id TEXT PRIMARY KEY, employee_id TEXT NOT NULL REFERENCES users(id), leave_type_id TEXT NOT NULL REFERENCES leave_types(id),
    year INTEGER NOT NULL, entitlement DOUBLE PRECISION NOT NULL DEFAULT 0, entitlement_configured INTEGER NOT NULL DEFAULT 0,
    eligible INTEGER NOT NULL DEFAULT 1, eligibility_verified INTEGER NOT NULL DEFAULT 1, exempt INTEGER NOT NULL DEFAULT 0,
    exemption_reason TEXT NOT NULL DEFAULT '', mandatory_days DOUBLE PRECISION NOT NULL DEFAULT 0, deadline TEXT NOT NULL DEFAULT '',
    supporting_file_name TEXT NOT NULL DEFAULT '', supporting_file_path TEXT NOT NULL DEFAULT '', updated_by TEXT NOT NULL DEFAULT '',
    created BIGINT NOT NULL, updated BIGINT NOT NULL, UNIQUE(employee_id,leave_type_id,year))`);
  await query(`CREATE TABLE IF NOT EXISTS leave_transactions(
    id TEXT PRIMARY KEY, employee_id TEXT NOT NULL REFERENCES users(id), leave_type_id TEXT NOT NULL REFERENCES leave_types(id),
    allocation_year INTEGER NOT NULL, start_date TEXT NOT NULL, end_date TEXT NOT NULL, days DOUBLE PRECISION NOT NULL,
    period_type TEXT NOT NULL DEFAULT 'actual', status TEXT NOT NULL DEFAULT 'pending', reason TEXT NOT NULL DEFAULT '',
    override_balance INTEGER NOT NULL DEFAULT 0, created_by TEXT NOT NULL, approved_by TEXT NOT NULL DEFAULT '',
    created BIGINT NOT NULL, updated BIGINT NOT NULL)`);
  await query(`CREATE TABLE IF NOT EXISTS leave_audit(
    id TEXT PRIMARY KEY, actor_id TEXT NOT NULL, entity_type TEXT NOT NULL, entity_id TEXT NOT NULL,
    action TEXT NOT NULL, before_json TEXT NOT NULL DEFAULT '', after_json TEXT NOT NULL DEFAULT '', created BIGINT NOT NULL)`);
  for (const [code,name,description,eligibility] of DEFAULT_LEAVE_TYPES) {
    const {rows}=await query('SELECT id FROM leave_types WHERE code=?',[code]);
    if (!rows[0]) await query('INSERT INTO leave_types(id,code,name,description,eligibility_required,active,created) VALUES(?,?,?,?,?,1,?)',[id(),code,name,description,eligibility,Date.now()]);
  }
}
const id = () => crypto.randomBytes(16).toString('hex');
const token = n => crypto.randomBytes(n).toString('base64url');
const sha = s => crypto.createHash('sha256').update(s).digest();
const tokenHash = s => sha(s).toString('hex');
function passwordHash(password, salt = crypto.randomBytes(16)) { return { salt, hash:crypto.pbkdf2Sync(String(password), salt, 310000, 32, 'sha256') }; }
const same = (a,b) => a && b && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
function publicRole(r) { return r.role === 'admin' ? 'admin' : (r.staff_type || 'teaching'); }
function normalizeRole(r) { if (r === 'personnel') return 'teaching'; return ['admin','teaching','non-teaching'].includes(r) ? r : null; }
function roleFields(r) { return r === 'admin' ? ['admin','teaching'] : ['personnel',r]; }
function expiryDate(start, type) {
  if (type !== 'non-teaching' || !/^\d{4}-\d{2}-\d{2}$/.test(String(start))) return null;
  const [y,m,d] = start.split('-').map(Number), date = new Date(Date.UTC(y,m-1,d));
  if (date.toISOString().slice(0,10) !== start) return null;
  date.setUTCFullYear(y+1); if (date.getUTCMonth() !== m-1) date.setUTCDate(0);
  return date.toISOString().slice(0,10);
}
function safeLabel(s) { return String(s || 'User').replace(/[<>:"/\\|?*\x00-\x1f]+/g,'-').replace(/\s+/g,' ').trim().replace(/^[ ._-]+|[ ._-]+$/g,'').slice(0,80).replace(/[ ._-]+$/g,'') || 'User'; }
function userFolder(uid,name) { return `${safeLabel(name)}--${String(uid).slice(0,8)}`; }
function safeFilename(ref, source, folder, exclude='') {
  let stem=String(ref || 'CTO-DSO').replace(/[<>:"/\\|?*\x00-\x1f]+/g,'-').replace(/\s+/g,' ').trim().replace(/^[ ._-]+|[ ._-]+$/g,'').slice(0,140).replace(/[ ._-]+$/g,'') || 'CTO-DSO';
  const ext=(path.extname(String(source || 'attachment')).slice(0,12) || '.pdf'); let name=stem+ext, n=2;
  while (fs.existsSync(path.join(folder,name)) && name !== exclude) name=`${stem} (${n++})${ext}`; return name;
}
async function renameAttachments() {
  const {rows}=await query("SELECT r.id,r.owner_id,r.ref,r.file_name,r.file_path,u.name owner_name FROM records r JOIN users u ON u.id=r.owner_id WHERE r.file_path<>'' ORDER BY r.created,r.id");
  for (const r of rows) {
    const old=path.resolve(FILES,r.file_path); if (!old.startsWith(FILES+path.sep) || !fs.existsSync(old)) continue;
    const folder=path.join(FILES,userFolder(r.owner_id,r.owner_name)); fs.mkdirSync(folder,{recursive:true});
    const name=safeFilename(r.ref,r.file_name || r.file_path,folder,path.dirname(old)===folder?path.basename(old):''); const target=path.join(folder,name);
    if (target===old) continue;
    try { fs.renameSync(old,target); await query('UPDATE records SET file_name=?,file_path=? WHERE id=?',[name,path.relative(FILES,target).split(path.sep).join('/'),r.id]); }
    catch(e) { console.error(`Could not rename attachment ${path.basename(old)}: ${e.message}`); }
  }
}
function send(res,status,body='',type='application/json',headers={}) {
  const data=Buffer.isBuffer(body)?body:(typeof body==='string'?Buffer.from(body):Buffer.from(JSON.stringify(body)));
  res.writeHead(status,{'Content-Type':type,'Content-Length':data.length,'X-Content-Type-Options':'nosniff','Cache-Control':'no-store',...headers});res.end(data);
}
function cookie(req) { const m=(req.headers.cookie||'').match(/(?:^|;\s*)sid=([^;]+)/);return m?m[1]:null; }
async function current(req) {
  const c=cookie(req);if(!c)return null;const {rows}=await query('SELECT u.*,s.expires FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=?',[tokenHash(c)]),r=rows[0];
  if(!r || Number(r.expires)<Math.floor(Date.now()/1000) || !r.active) {await query('DELETE FROM sessions WHERE token_hash=?',[tokenHash(c)]);return null;}
  return {id:r.id,email:r.email,name:r.name,role:publicRole(r)};
}
async function body(req) {
  const chunks=[];let size=0;for await(const c of req){size+=c.length;if(size>MAX_BODY)throw Object.assign(new Error('Request is too large.'),{status:413});chunks.push(c);}
  try{return JSON.parse(Buffer.concat(chunks).toString('utf8')||'{}')}catch{throw Object.assign(new Error('Invalid request.'),{status:400});}
}
function originOk(req) { const origin=req.headers.origin;if(origin && new URL(origin).host!==req.headers.host)return false;return true; }
function err(res,status,message) { send(res,status,{error:message}); }
async function requireUser(req,res,admin=false) { const u=await current(req);if(!u){err(res,401,'Please sign in.');return null;}if(admin && u.role!=='admin'){err(res,403,'Administrator access required.');return null;}return u; }
function recordJson(r) { return {id:r.id,ownerId:r.owner_id,employee:r.employee,ref:r.ref,date:r.date,dateEnd:r.date_end,DSOs:Number(r.days),note:r.note,expiresOn:expiryDate(r.date,r.owner_staff_type),file:r.file_name?{name:r.file_name,url:'/api/files/'+r.id}:null,created:Number(r.created)}; }
function legacyUsageJson(r) { return {id:r.id,recordId:r.record_id,userId:r.user_id,date:r.date,dateEnd:r.date_end||r.date,days:Number(r.days),reason:r.reason,created:Number(r.created)}; }
const server=http.createServer(async(req,res)=>{
  try {
    const url=new URL(req.url,'http://localhost'), p=decodeURIComponent(url.pathname), method=req.method;
    if(method==='HEAD')return send(res,200,'OK','text/plain');
    if(method==='GET' && p==='/'){res.writeHead(302,{Location:'/app'});return res.end();}
    if(method==='GET' && p==='/app')return fs.existsSync(HTML)?send(res,200,fs.readFileSync(HTML),'text/html; charset=utf-8'):err(res,404,'App page is missing.');
    if(method==='GET' && p.startsWith('/assets/')) { const f=path.resolve(ASSETS,p.slice(8));if(!f.startsWith(ASSETS+path.sep)||!fs.existsSync(f)||!fs.statSync(f).isFile())return err(res,404,'File not found.');return send(res,200,fs.readFileSync(f),mime[path.extname(f).toLowerCase()]||'application/octet-stream'); }
    if(method==='GET' && p.startsWith('/modules/')) { const f=path.resolve(MODULES,p.slice(9));if(!f.startsWith(MODULES+path.sep)||!fs.existsSync(f)||!fs.statSync(f).isFile())return err(res,404,'File not found.');return send(res,200,fs.readFileSync(f),mime[path.extname(f).toLowerCase()]||'application/octet-stream'); }
    if(method==='GET' && p==='/api/me')return send(res,200,{user:await current(req)});
    if(['POST','PATCH','DELETE'].includes(method)&&!originOk(req))return err(res,403,'Request origin rejected.');
    if(method==='POST' && p==='/api/login') {
      let d;try{d=await body(req)}catch(e){return err(res,e.status||400,'Invalid request.');}
      const {rows}=await query('SELECT * FROM users WHERE email=? AND active=1',[String(d.email||'').trim().toLowerCase()]),r=rows[0];if(!r)return err(res,401,'Incorrect email or password.');
      if(!same(passwordHash(String(d.password||''),r.salt).hash,r.password_hash))return err(res,401,'Incorrect email or password.');
      const t=token(32);await query('INSERT INTO sessions VALUES(?,?,?)',[tokenHash(t),r.id,Math.floor(Date.now()/1000)+SESSION_SECONDS]);
      return send(res,200,{user:{id:r.id,email:r.email,name:r.name,role:publicRole(r)}},'application/json',{'Set-Cookie':`sid=${t}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_SECONDS}`});
    }
    if(method==='POST' && p==='/api/logout') {const c=cookie(req);if(c)await query('DELETE FROM sessions WHERE token_hash=?',[tokenHash(c)]);return send(res,200,{ok:true},'application/json',{'Set-Cookie':'sid=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0'});}
    if(method==='POST' && p==='/api/signup') {
      let d;try{d=await body(req)}catch(e){return err(res,e.status||400,'Invalid request.');}
      const email=String(d.email||'').trim().toLowerCase(),name=String(d.name||'').trim(),pw=String(d.password||''),role=normalizeRole(d.role||'teaching');
      if(!email||!name||pw.length<5||!['teaching','non-teaching'].includes(role))return err(res,400,'Provide your name, a valid email, a staff type, and a password of at least 5 characters.');
      const h=passwordHash(pw);try{await query("INSERT INTO users(id,email,name,role,staff_type,salt,password_hash,active,created) VALUES(?,?,?,'personnel',?,?,?,0,?)",[id(),email,name,role,h.salt,h.hash,Math.floor(Date.now()/1000)]);}catch(e){if(e.code==='SQLITE_CONSTRAINT_UNIQUE'||e.code==='23505')return err(res,409,'That email is already registered.');throw e;}
      return send(res,201,{ok:true,message:'Sign-up submitted. An administrator must enable your account before you can sign in.'});
    }
    if(method==='POST' && p==='/api/password/change') {
      const u=await requireUser(req,res);if(!u)return;let d;try{d=await body(req)}catch(e){return err(res,e.status||400,'Invalid request.');}
      const pw=String(d.newPassword||'');if(pw.length<5)return err(res,400,'The new password must have at least 5 characters.');
      const {rows}=await query('SELECT salt,password_hash FROM users WHERE id=? AND active=1',[u.id]),r=rows[0];if(!r||!same(passwordHash(String(d.currentPassword||''),r.salt).hash,r.password_hash))return err(res,400,'Your current password is incorrect.');
      const h=passwordHash(pw),c=cookie(req),keep=c?tokenHash(c):'';await query('UPDATE users SET salt=?,password_hash=? WHERE id=?',[h.salt,h.hash,u.id]);await query('DELETE FROM sessions WHERE user_id=? AND token_hash<>?',[u.id,keep]);return send(res,200,{ok:true,message:'Password changed. Other signed-in sessions were signed out.'});
    }
    if(method==='GET') {
      const u=await requireUser(req,res);if(!u)return;
      if(p==='/api/leave') {
        await ensureCurrentWellnessAllocations();
        const selectedYear=Number(url.searchParams.get('year'))||new Date().getFullYear();
        if(!Number.isInteger(selectedYear)||selectedYear<2000||selectedYear>2200)return err(res,400,'Choose a valid leave year.');
        const {rows:typeRows}=await query('SELECT * FROM leave_types ORDER BY active DESC,name');
        const {rows:employeeRows}=await query("SELECT id,name,email,staff_type,active FROM users WHERE role='personnel'"+(u.role==='admin'?'':' AND id=?')+' ORDER BY name',u.role==='admin'?[]:[u.id]);
        const ownerFilter=u.role==='admin'?'':' AND a.employee_id=?', ownerArgs=u.role==='admin'?[selectedYear]:[selectedYear,u.id];
        const {rows:allocationRows}=await query('SELECT a.*,u.name employee_name FROM employee_leave_allocations a JOIN users u ON u.id=a.employee_id WHERE a.year=?'+ownerFilter+' ORDER BY u.name,a.leave_type_id',ownerArgs);
        const transactionFilter=u.role==='admin'?'':' AND t.employee_id=?', transactionArgs=u.role==='admin'?[selectedYear]:[selectedYear,u.id];
        const {rows:transactionRows}=await query(`SELECT t.*,u.name employee_name,l.name leave_type_name,l.code leave_type_code
          FROM leave_transactions t JOIN users u ON u.id=t.employee_id JOIN leave_types l ON l.id=t.leave_type_id
          WHERE t.allocation_year=?${transactionFilter} ORDER BY t.created DESC`,transactionArgs);
        const {rows:auditRows}=u.role==='admin'?await query('SELECT a.*,u.name actor_name FROM leave_audit a LEFT JOIN users u ON u.id=a.actor_id ORDER BY a.created DESC LIMIT 200'): {rows:[]};
        return send(res,200,{year:selectedYear,types:typeRows.map(leaveTypeJson),employees:employeeRows.map(row=>({id:row.id,name:row.name,email:row.email,role:row.staff_type,active:Boolean(row.active)})),allocations:allocationRows.map(leaveAllocationJson),transactions:transactionRows.map(leaveTransactionJson),audit:auditRows.map(row=>({id:row.id,actorId:row.actor_id,actorName:row.actor_name||row.actor_id,entityType:row.entity_type,entityId:row.entity_id,action:row.action,before:row.before_json?JSON.parse(row.before_json):null,after:row.after_json?JSON.parse(row.after_json):null,created:Number(row.created)}))});
      }
      const lf=p.match(/^\/api\/leave-files\/([A-Za-z0-9_-]+)$/);if(lf){const {rows}=await query('SELECT a.employee_id,a.supporting_file_name,a.supporting_file_path FROM employee_leave_allocations a WHERE a.id=?',[lf[1]]),fileRow=rows[0];if(!fileRow||(u.role!=='admin'&&fileRow.employee_id!==u.id)||!fileRow.supporting_file_path)return err(res,404,'Eligibility document not found.');const file=path.resolve(FILES,fileRow.supporting_file_path);if(!file.startsWith(FILES+path.sep)||!fs.existsSync(file))return err(res,404,'Eligibility document not found.');return send(res,200,fs.readFileSync(file),mime[path.extname(fileRow.supporting_file_name).toLowerCase()]||'application/octet-stream',{'Content-Disposition':`attachment; filename="${path.basename(fileRow.supporting_file_name).replaceAll('"','')}"`});}
      if(p==='/api/records') {const {rows}=await query('SELECT r.*,u.name owner_name,u.staff_type owner_staff_type FROM records r JOIN users u ON u.id=r.owner_id'+(u.role==='admin'?'':' WHERE r.owner_id=?')+' ORDER BY r.created DESC',u.role==='admin'?[]:[u.id]);return send(res,200,rows.map(recordJson));}
      if(p==='/api/usage') {const {rows}=await query('SELECT g.*,r.owner_id FROM usage g JOIN records r ON r.id=g.record_id'+(u.role==='admin'?'':' WHERE r.owner_id=?')+' ORDER BY g.created DESC',u.role==='admin'?[]:[u.id]);return send(res,200,rows.map(x=>({id:x.id,recordId:x.record_id,userId:x.user_id,date:x.date,dateEnd:x.date_end||x.date,DSOs:Number(x.days),reason:x.reason,created:Number(x.created)})));}
      if(p==='/api/users') {if(u.role!=='admin')return err(res,403,'Administrator access required.');const {rows}=await query('SELECT * FROM users ORDER BY name');return send(res,200,rows.map(x=>({id:x.id,email:x.email,name:x.name,role:publicRole(x),active:Boolean(x.active)})));}
      const fm=p.match(/^\/api\/files\/([A-Za-z0-9_-]+)$/);if(fm){const {rows}=await query('SELECT * FROM records WHERE id=?',[fm[1]]),r=rows[0];if(!r||(u.role!=='admin'&&r.owner_id!==u.id))return err(res,404,'File not found.');const f=path.resolve(FILES,r.file_path);if(!f.startsWith(FILES+path.sep)||!fs.existsSync(f))return err(res,404,'File not found.');return send(res,200,fs.readFileSync(f),mime[path.extname(r.file_name).toLowerCase()]||'application/octet-stream',{'Content-Disposition':`inline; filename="${path.basename(r.file_name).replaceAll('"','')}"`});}
    }
    if(method==='POST') {
      if(p==='/api/users' || /^\/api\/users\/[\w-]+\/reset-password$/.test(p)) {const u=await requireUser(req,res,true);if(!u)return;
        const rm=p.match(/^\/api\/users\/([A-Za-z0-9_-]+)\/reset-password$/);if(rm){if(rm[1]===u.id)return err(res,400,'Use Change password to update your own password.');const {rows}=await query('SELECT id FROM users WHERE id=?',[rm[1]]);if(!rows[0])return err(res,404,'User account not found.');const temp=token(12),h=passwordHash(temp);await query('UPDATE users SET salt=?,password_hash=? WHERE id=?',[h.salt,h.hash,rm[1]]);await query('DELETE FROM sessions WHERE user_id=?',[rm[1]]);return send(res,200,{ok:true,temporaryPassword:temp,message:'Temporary password created. The user must sign in again.'});}
        let d;try{d=await body(req)}catch(e){return err(res,e.status||400,'Invalid request.');}const email=String(d.email||'').trim().toLowerCase(),name=String(d.name||'').trim(),pw=String(d.password||''),role=normalizeRole(d.role||'teaching');if(!email||!name||pw.length<5||!['admin','teaching','non-teaching'].includes(role))return err(res,400,'Provide a name, valid email, role, and password of at least 5 characters.');const h=passwordHash(pw),[dbrole,staff]=roleFields(role);try{await query('INSERT INTO users(id,email,name,role,staff_type,salt,password_hash,active,created) VALUES(?,?,?,?,?,?,?,1,?)',[id(),email,name,dbrole,staff,h.salt,h.hash,Math.floor(Date.now()/1000)]);}catch(e){if(e.code==='SQLITE_CONSTRAINT_UNIQUE'||e.code==='23505')return err(res,409,'That email is already registered.');throw e;}return send(res,201,{ok:true});
      }
      const u=await requireUser(req,res);if(!u)return;
      if(p==='/api/leave/types') {
        if(u.role!=='admin')return err(res,403,'Administrator access required.');
        const d=await body(req),code=String(d.code||'').trim().toUpperCase().replace(/\s+/g,'-'),name=String(d.name||'').trim(),description=String(d.description||'').trim();
        if(!/^[A-Z0-9-]{2,24}$/.test(code)||!name)return err(res,400,'Enter a short leave code and leave type name.');
        if(DEFAULT_LEAVE_TYPES.some(row=>row[0]===code))return err(res,400,'That code is reserved for a built-in leave type.');
        const typeId=id();await query('INSERT INTO leave_types(id,code,name,description,eligibility_required,active,created) VALUES(?,?,?,?,?,1,?)',[typeId,code,name,description,d.eligibilityRequired?1:0,Date.now()]);
        const {rows}=await query('SELECT * FROM leave_types WHERE id=?',[typeId]);await leaveAudit(u.id,'leave_type',typeId,'created',null,leaveTypeJson(rows[0]));return send(res,201,{type:leaveTypeJson(rows[0])});
      }
      if(p==='/api/leave/allocations') {
        if(u.role!=='admin')return err(res,403,'Administrator access required.');
        const d=await body(req),employeeId=String(d.employeeId||''),typeId=String(d.leaveTypeId||''),year=Number(d.year),entitlement=Number(d.entitlement);
        if(!Number.isInteger(year)||year<2000||year>2200||!Number.isFinite(entitlement)||entitlement<0)return err(res,400,'Enter a valid year and a non-negative annual entitlement.');
        const {rows:people}=await query("SELECT id FROM users WHERE id=? AND role='personnel'",[employeeId]),{rows:types}=await query('SELECT * FROM leave_types WHERE id=?',[typeId]);
        if(!people[0]||!types[0])return err(res,400,'Choose an employee and leave type.');
        const leaveType=types[0];
        if(leaveType.code==='WELLNESS'&&Math.abs(entitlement-5)>1e-9)return err(res,400,'Wellness Leave is fixed at 5 days per employee per year.');
        const eligible=leaveType.eligibility_required?Boolean(d.eligible):true,verified=leaveType.eligibility_required?Boolean(d.eligibilityVerified):true;
        let supportingName='',supportingPath='';
        const {rows:existing}=await query('SELECT * FROM employee_leave_allocations WHERE employee_id=? AND leave_type_id=? AND year=?',[employeeId,typeId,year]);
        let old=existing[0]||null;
        if(leaveType.code==='WELLNESS') { await ensureWellnessAllocation(employeeId,year);const {rows:wellness}=await query('SELECT * FROM employee_leave_allocations WHERE employee_id=? AND leave_type_id=? AND year=?',[employeeId,typeId,year]);old=wellness[0]||old; }
        supportingName=old?.supporting_file_name||'';supportingPath=old?.supporting_file_path||'';
        if(d.supportingDocument?.data) {
          const raw=String(d.supportingDocument.data);if(raw.length>MAX_FILE*2)return err(res,413,'Supporting document is too large (maximum 30 MB).');
          let blob;try{blob=Buffer.from(raw,'base64');if(blob.toString('base64').replace(/=+$/,'')!==raw.replace(/=+$/,''))throw Error();}catch{return err(res,400,'Invalid supporting document.');}
          if(blob.length>MAX_FILE)return err(res,413,'Supporting document is too large (maximum 30 MB).');
          const folder=path.join(FILES,'leave-eligibility',employeeId);fs.mkdirSync(folder,{recursive:true});
          supportingName=safeFilename(`${leaveType.code}-${year}`,d.supportingDocument.name,folder);fs.writeFileSync(path.join(folder,supportingName),blob);supportingPath=path.relative(FILES,path.join(folder,supportingName)).split(path.sep).join('/');
        }
        const now=Date.now(),allocationId=old?.id||id(),exempt=leaveType.code==='FORCED'&&d.exempt?1:0;
        const mandatoryDays=leaveType.code==='FORCED'?Math.max(0,Number(d.mandatoryDays||0)):0;
        const deadline=leaveType.code==='FORCED'?String(d.deadline||''):'';
        if(!Number.isFinite(mandatoryDays))return err(res,400,'Enter a valid mandatory leave minimum.');
        if(deadline&&!validDate(deadline))return err(res,400,'Enter a valid mandatory leave deadline.');
        const values=[entitlement,1,eligible?1:0,verified?1:0,exempt,String(d.exemptionReason||''),mandatoryDays,deadline,supportingName,supportingPath,u.id,now];
        if(old)await query(`UPDATE employee_leave_allocations SET entitlement=?,entitlement_configured=?,eligible=?,eligibility_verified=?,exempt=?,exemption_reason=?,mandatory_days=?,deadline=?,supporting_file_name=?,supporting_file_path=?,updated_by=?,updated=? WHERE id=?`,[...values.slice(0,11),now,allocationId]);
        else await query(`INSERT INTO employee_leave_allocations(id,employee_id,leave_type_id,year,entitlement,entitlement_configured,eligible,eligibility_verified,exempt,exemption_reason,mandatory_days,deadline,supporting_file_name,supporting_file_path,updated_by,created,updated)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,[allocationId,employeeId,typeId,year,entitlement,1,eligible?1:0,verified?1:0,exempt,String(d.exemptionReason||''),mandatoryDays,deadline,supportingName,supportingPath,u.id,now,now]);
        const {rows:updatedRows}=await query('SELECT a.*,u.name employee_name FROM employee_leave_allocations a JOIN users u ON u.id=a.employee_id WHERE a.id=?',[allocationId]);
        const allocation=leaveAllocationJson(updatedRows[0]);await leaveAudit(u.id,'allocation',allocationId,old?'updated':'created',old,allocation);return send(res,200,{allocation});
      }
      if(p==='/api/leave/transactions') {
        const d=await body(req),employeeId=u.role==='admin'?String(d.employeeId||''):u.id,typeId=String(d.leaveTypeId||''),startDate=String(d.startDate||''),endDate=String(d.endDate||startDate),days=Number(d.days),periodType=d.periodType==='scheduled'?'scheduled':'actual';
        const status=u.role==='admin'&&['pending','approved','rejected','cancelled'].includes(d.status)?d.status:'pending';
        if(!Number.isFinite(days)||days<=0||!validDate(startDate)||!validDate(endDate)||endDate<startDate)return err(res,400,'Enter valid leave dates and a positive number of days.');
        const year=Number(startDate.slice(0,4));if(Number(endDate.slice(0,4))!==year)return err(res,400,'Split a leave transaction that crosses calendar years into separate annual transactions.');
        const {rows:people}=await query("SELECT id FROM users WHERE id=? AND role='personnel'",[employeeId]),{rows:types}=await query('SELECT * FROM leave_types WHERE id=? AND active=1',[typeId]);
        if(!people[0]||!types[0])return err(res,400,'Choose an active employee and leave type.');
        const leaveType=types[0];if(leaveType.code==='WELLNESS')await ensureWellnessAllocation(employeeId,year);
        const {rows:allocations}=await query('SELECT * FROM employee_leave_allocations WHERE employee_id=? AND leave_type_id=? AND year=?',[employeeId,typeId,year]),allocation=allocations[0];
        if(!allocation||!allocation.entitlement_configured)return err(res,400,'An administrator must configure this employee’s entitlement for the selected year first.');
        if(leaveType.eligibility_required&&(!allocation.eligible||!allocation.eligibility_verified))return err(res,400,'Eligibility must be verified by an administrator before this leave can be requested or approved.');
        const override=u.role==='admin'&&leaveType.code==='WELLNESS'&&Boolean(d.overrideBalance);
        const {rows:usedRows}=await query("SELECT COALESCE(SUM(days),0) n FROM leave_transactions WHERE employee_id=? AND leave_type_id=? AND allocation_year=? AND status='approved'",[employeeId,typeId,year]);
        const available=Number(allocation.entitlement)-Number(usedRows[0].n);
        if(days>available+1e-9&&!override)return err(res,400,'This transaction exceeds the employee’s remaining annual entitlement.');
        const now=Date.now(),transactionId=id(),reason=String(d.reason||'').trim(),approvedBy=status==='approved'&&u.role==='admin'?u.id:'';
        await query(`INSERT INTO leave_transactions(id,employee_id,leave_type_id,allocation_year,start_date,end_date,days,period_type,status,reason,override_balance,created_by,approved_by,created,updated)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,[transactionId,employeeId,typeId,year,startDate,endDate,days,periodType,status,reason,override?1:0,u.id,approvedBy,now,now]);
        const {rows:createdRows}=await query(`SELECT t.*,u.name employee_name,l.name leave_type_name,l.code leave_type_code FROM leave_transactions t JOIN users u ON u.id=t.employee_id JOIN leave_types l ON l.id=t.leave_type_id WHERE t.id=?`,[transactionId]);
        const transaction=leaveTransactionJson(createdRows[0]);await leaveAudit(u.id,'transaction',transactionId,'created',null,transaction);return send(res,201,{transaction});
      }
      if(p==='/api/records') {
        const d=await body(req),rid=String(d.id||id());let old=null;({rows:[old]}=await query('SELECT r.*,u.staff_type owner_staff_type FROM records r JOIN users u ON u.id=r.owner_id WHERE r.id=?',[rid]));if(!d.id)old=null;if(old&&u.role!=='admin'&&old.owner_id!==u.id)return err(res,403,'You may only edit your own records.');
        let owner=old?old.owner_id:u.id;if(u.role==='admin'&&d.ownerId)owner=d.ownerId;else if(u.role==='admin'&&!old){const key=String(d.employee||'').trim().replace(/\s+/g,' ').toLocaleLowerCase();if(key){const {rows}=await query("SELECT id,name FROM users WHERE role='personnel'");const match=rows.find(x=>x.name.trim().replace(/\s+/g,' ').toLocaleLowerCase()===key);if(match)owner=match.id;}}
        const {rows:owners}=await query('SELECT name,staff_type FROM users WHERE id=?',[owner]);if(!owners[0])return err(res,400,'The selected document owner does not exist.');const folder=path.join(FILES,userFolder(owner,owners[0].name));fs.mkdirSync(folder,{recursive:true});
        const file=d.file||(old&&old.file_name?{name:old.file_name,path:old.file_path}:null);if(!file)return err(res,400,'A PDF or image attachment is required.');let name=path.basename(String(file.name||'attachment')),fpath='';
        if(file.data){if(file.data.length>MAX_BODY*2)return err(res,413,'Attachment is too large (maximum 30 MB).');let blob;try{blob=Buffer.from(file.data,'base64');if(blob.toString('base64').replace(/=+$/,'')!==String(file.data).replace(/=+$/,''))throw Error();}catch{return err(res,400,'Invalid attachment.');}if(blob.length>MAX_FILE)return err(res,413,'Attachment is too large (maximum 30 MB).');const oldPath=old?.file_path?path.resolve(FILES,old.file_path):null;const exclude=oldPath&&path.dirname(oldPath)===folder?path.basename(oldPath):'';name=safeFilename(d.ref,name,folder,exclude);fs.writeFileSync(path.join(folder,name),blob);fpath=path.relative(FILES,path.join(folder,name)).split(path.sep).join('/');}else fpath=file.path||(old?.file_path||'');
        const days=Number(d.DSOs||0);if(!Number.isFinite(days))return err(res,400,'Invalid days amount.');const {rows:usedRows}=await query('SELECT COALESCE(SUM(days),0) n FROM usage WHERE record_id=?',[rid]);if(days<=0||days+1e-9<Number(usedRows[0].n))return err(res,400,'Awarded days cannot be less than days already used.');
        const employee=u.role==='admin'?String(d.employee||'').trim():u.name,date=String(d.date||''),end=String(d.dateEnd||''),ref=String(d.ref||'').trim();if(!employee||!ref||!date)return err(res,400,'Employee, reference number, and start date are required.');if(!validDate(date)||(end&&!validDate(end)))return err(res,400,'Enter a valid CTO / DSO date.');if(end&&end<date)return err(res,400,'The end date must be the same as or later than the start date.');
        await query("INSERT INTO records(owner_id,employee,ref,date,date_end,days,note,file_name,file_path,created,id) VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET owner_id=excluded.owner_id,employee=excluded.employee,ref=excluded.ref,date=excluded.date,date_end=excluded.date_end,days=excluded.days,note=excluded.note,file_name=excluded.file_name,file_path=excluded.file_path",[owner,employee,ref,date,end,days,String(d.note||''),name,fpath,old?Number(old.created):Date.now(),rid]);await renameAttachments();
        const {rows:savedRows}=await query('SELECT r.*,u.name owner_name,u.staff_type owner_staff_type FROM records r JOIN users u ON u.id=r.owner_id WHERE r.id=?',[rid]);
        await leaveAudit(u.id,'ctods_record',rid,old?'updated':'created',old?recordJson(old):null,recordJson(savedRows[0]));return send(res,200,{ok:true,id:rid});
      }
      if(p==='/api/usage') {
        const d=await body(req),{rows}=await query('SELECT * FROM records WHERE id=?',[d.recordId]),r=rows[0];
        if(!r||(u.role!=='admin'&&r.owner_id!==u.id))return err(res,404,'Record not found.');
        if(u.role==='admin'&&d.ownerId&&String(d.ownerId)!==r.owner_id)return err(res,400,'The selected employee does not own this CTO / DSO record.');
        const {rows:owner}=await query('SELECT staff_type FROM users WHERE id=?',[r.owner_id]),expires=expiryDate(r.date,owner[0]?.staff_type||'');
        const date=String(d.date||''),dateEnd=String(d.dateEnd||date);
        if(!validDate(date)||!validDate(dateEnd))return err(res,400,'Enter valid usage start and end dates.');
        if(dateEnd<date)return err(res,400,'Usage end date must be the same as or later than the start date.');
        const today=new Date().toISOString().slice(0,10);
        if(expires&&today>expires)return err(res,400,`This Non-teaching CTO / DSO expired on ${expires} and can no longer be used.`);
        const days=Number(d.DSOs||0),{rows:sum}=await query('SELECT COALESCE(SUM(days),0) n FROM usage WHERE record_id=?',[r.id]);
        const {rows:existing}=d.id?await query('SELECT * FROM usage WHERE id=?',[d.id]):{rows:[]};
        const used=Number(sum[0].n);
        if(!Number.isFinite(days)||days<=0||days>Number(r.days)-used+1e-9)return err(res,400,'Usage exceeds the remaining balance.');
        const usageId=existing[0]?.id||String(d.id||id()),created=existing[0]?.created||Date.now();
        if(existing[0])await query('UPDATE usage SET record_id=?,user_id=?,date=?,date_end=?,days=?,reason=? WHERE id=?',[r.id,u.id,date,dateEnd,days,String(d.reason||''),usageId]);
        else await query('INSERT INTO usage(id,record_id,user_id,date,date_end,days,reason,created) VALUES(?,?,?,?,?,?,?,?)',[usageId,r.id,u.id,date,dateEnd,days,String(d.reason||''),created]);
        await leaveAudit(u.id,'ctods_usage',usageId,existing[0]?'updated':'created',existing[0]?legacyUsageJson(existing[0]):null,legacyUsageJson({id:usageId,record_id:r.id,user_id:u.id,date,date_end:dateEnd,days,reason:String(d.reason||''),created}));
        return send(res,201,{ok:true});
      }
    }
    if(method==='DELETE') {
      const u=await requireUser(req,res);if(!u)return;const m=p.match(/^\/api\/(records|usage|users)\/([A-Za-z0-9_-]+)$/);if(!m)return err(res,404,'Not found.');const [,table,key]=m;if(table==='users'&&u.role!=='admin')return err(res,403,'Administrator access required.');
      if(table==='usage'&&u.role!=='admin'){const {rows}=await query('SELECT r.owner_id FROM usage g JOIN records r ON r.id=g.record_id WHERE g.id=?',[key]);if(!rows[0]||rows[0].owner_id!==u.id)return err(res,403,'You may only undo your own usage.');}
      if(table==='records') {
        const {rows}=await query('SELECT r.*,u.name owner_name,u.staff_type owner_staff_type FROM records r JOIN users u ON u.id=r.owner_id WHERE r.id=?',[key]),record=rows[0];
        if(!record||(u.role!=='admin'&&record.owner_id!==u.id))return err(res,404,'CTO / DSO record not found.');
        const {rows:recordUses}=await query('SELECT * FROM usage WHERE record_id=?',[key]);
        if(record.file_path) {
          const file=path.resolve(FILES,record.file_path);
          if(!file.startsWith(FILES+path.sep))return err(res,500,'The uploaded document path is invalid; the record was not deleted.');
          if(fs.existsSync(file))try{fs.unlinkSync(file);}catch{return err(res,500,'Could not remove the uploaded document; the record was not deleted.');}
        }
        for(const use of recordUses)await leaveAudit(u.id,'ctods_usage',use.id,'deleted',legacyUsageJson(use),null);
        await query('DELETE FROM records WHERE id=?',[key]);await leaveAudit(u.id,'ctods_record',key,'deleted',recordJson(record),null);return send(res,200,{ok:true});
      }
      if(table==='usage') {const {rows}=await query('SELECT g.* FROM usage g JOIN records r ON r.id=g.record_id WHERE g.id=?',[key]);if(!rows[0])return err(res,404,'Usage record not found.');await query('DELETE FROM usage WHERE id=?',[key]);await leaveAudit(u.id,'ctods_usage',key,'deleted',legacyUsageJson(rows[0]),null);return send(res,200,{ok:true});}
      if(table==='users'&&key===u.id)return err(res,400,'You cannot delete your own admin account.');
      if(table==='users'){const {rows}=await query('SELECT id FROM users WHERE id=?',[key]);if(!rows[0])return err(res,404,'User account not found.');const {rows:count}=await query('SELECT (SELECT COUNT(*) FROM records WHERE owner_id=?) + (SELECT COUNT(*) FROM employee_leave_allocations WHERE employee_id=?) + (SELECT COUNT(*) FROM leave_transactions WHERE employee_id=?) n',[key,key,key]);if(Number(count[0].n))return err(res,409,'This account owns leave records. Disable it instead to preserve those records.');}
      await query(`DELETE FROM ${table} WHERE id=?`,[key]);return send(res,200,{ok:true});
    }
    if(method==='PATCH') {
      if(p.startsWith('/api/leave/')) {
        const u=await requireUser(req,res);if(!u)return;
        const typeMatch=p.match(/^\/api\/leave\/types\/([A-Za-z0-9_-]+)$/);
        if(typeMatch) {
          if(u.role!=='admin')return err(res,403,'Administrator access required.');
          const {rows}=await query('SELECT * FROM leave_types WHERE id=?',[typeMatch[1]]),old=rows[0];if(!old)return err(res,404,'Leave type not found.');
          const d=await body(req),name=String(d.name||'').trim();if(!name)return err(res,400,'Enter a leave type name.');
          const required=DEFAULT_LEAVE_TYPES.some(type=>type[0]===old.code)?Number(old.eligibility_required):d.eligibilityRequired?1:0;
          await query('UPDATE leave_types SET name=?,description=?,eligibility_required=?,active=? WHERE id=?',[name,String(d.description||'').trim(),required,d.active?1:0,old.id]);
          const {rows:updated}=await query('SELECT * FROM leave_types WHERE id=?',[old.id]);const result=leaveTypeJson(updated[0]);await leaveAudit(u.id,'leave_type',old.id,'updated',leaveTypeJson(old),result);return send(res,200,{type:result});
        }
        const transactionMatch=p.match(/^\/api\/leave\/transactions\/([A-Za-z0-9_-]+)$/);
        if(transactionMatch) {
          const {rows}=await query('SELECT * FROM leave_transactions WHERE id=?',[transactionMatch[1]]),old=rows[0];
          if(!old||(u.role!=='admin'&&(old.employee_id!==u.id||old.status!=='pending')))return err(res,404,'Editable leave request not found.');
          const d=await body(req),employeeId=u.role==='admin'?String(d.employeeId||''):u.id,typeId=String(d.leaveTypeId||old.leave_type_id);
          const startDate=String(d.startDate||''),endDate=String(d.endDate||startDate),days=Number(d.days),periodType=d.periodType==='scheduled'?'scheduled':'actual';
          const status=u.role==='admin'&&['pending','approved','rejected','cancelled'].includes(d.status)?d.status:old.status;
          if(!Number.isFinite(days)||days<=0||!validDate(startDate)||!validDate(endDate)||endDate<startDate)return err(res,400,'Enter valid leave dates and a positive number of days.');
          const year=Number(startDate.slice(0,4));if(Number(endDate.slice(0,4))!==year)return err(res,400,'Split a leave transaction that crosses calendar years into separate annual transactions.');
          const {rows:people}=await query("SELECT id FROM users WHERE id=? AND role='personnel'",[employeeId]),{rows:types}=await query('SELECT * FROM leave_types WHERE id=? AND active=1',[typeId]);
          if(!people[0]||!types[0])return err(res,400,'Choose an active employee and leave type.');
          const leaveType=types[0];if(leaveType.code==='WELLNESS')await ensureWellnessAllocation(employeeId,year);
          const {rows:allocations}=await query('SELECT * FROM employee_leave_allocations WHERE employee_id=? AND leave_type_id=? AND year=?',[employeeId,typeId,year]),allocation=allocations[0];
          if(!allocation||!allocation.entitlement_configured)return err(res,400,'An administrator must configure this employee’s entitlement for the selected year first.');
          if(leaveType.eligibility_required&&(!allocation.eligible||!allocation.eligibility_verified))return err(res,400,'Eligibility must be verified by an administrator before this leave can be requested or approved.');
          const override=u.role==='admin'&&leaveType.code==='WELLNESS'&&Boolean(d.overrideBalance);
          const {rows:usedRows}=await query("SELECT COALESCE(SUM(days),0) n FROM leave_transactions WHERE employee_id=? AND leave_type_id=? AND allocation_year=? AND status='approved' AND id<>?",[employeeId,typeId,year,old.id]);
          const available=Number(allocation.entitlement)-Number(usedRows[0].n);
          if(days>available+1e-9&&!override)return err(res,400,'This transaction exceeds the employee’s remaining annual entitlement.');
          const approvedBy=status==='approved'&&u.role==='admin'?u.id:(status==='approved'?old.approved_by:''),now=Date.now();
          await query('UPDATE leave_transactions SET employee_id=?,leave_type_id=?,allocation_year=?,start_date=?,end_date=?,days=?,period_type=?,status=?,reason=?,override_balance=?,approved_by=?,updated=? WHERE id=?',[
            employeeId,typeId,year,startDate,endDate,days,periodType,status,String(d.reason||'').trim(),override?1:0,approvedBy,now,old.id
          ]);
          const {rows:updated}=await query(`SELECT t.*,u.name employee_name,l.name leave_type_name,l.code leave_type_code FROM leave_transactions t JOIN users u ON u.id=t.employee_id JOIN leave_types l ON l.id=t.leave_type_id WHERE t.id=?`,[old.id]);
          const transaction=leaveTransactionJson(updated[0]);await leaveAudit(u.id,'transaction',old.id,status!==old.status?`status:${old.status}->${status}`:'updated',leaveTransactionJson({...old,employee_name:(await query('SELECT name FROM users WHERE id=?',[old.employee_id])).rows[0]?.name,leave_type_name:(await query('SELECT name FROM leave_types WHERE id=?',[old.leave_type_id])).rows[0]?.name,leave_type_code:(await query('SELECT code FROM leave_types WHERE id=?',[old.leave_type_id])).rows[0]?.code}),transaction);
          return send(res,200,{transaction});
        }
        return err(res,404,'Not found.');
      }
      const u=await requireUser(req,res,true);if(!u)return;const m=p.match(/^\/api\/users\/([A-Za-z0-9_-]+)$/);if(!m)return err(res,404,'Not found.');const d=await body(req),role=normalizeRole(d.role||'teaching');if(!['admin','teaching','non-teaching'].includes(role))return err(res,400,'Choose Admin, Teaching, or Non-teaching.');const [dbrole,staff]=roleFields(role);await query('UPDATE users SET name=?,role=?,staff_type=?,active=? WHERE id=?',[String(d.name||'').trim(),dbrole,staff,d.active?1:0,m[1]]);return send(res,200,{ok:true});
    }
    return err(res,404,'Not found.');
  } catch(e) { console.error(e);if(!res.headersSent)err(res,e.status||500,e.status?e.message:'Server error.');else res.destroy(); }
});
function validDate(s) { if(!/^\d{4}-\d{2}-\d{2}$/.test(s))return false;const d=new Date(`${s}T00:00:00Z`);return !Number.isNaN(d.valueOf())&&d.toISOString().slice(0,10)===s; }
async function ensureWellnessAllocation(employeeId,year) {
  const {rows:types}=await query("SELECT id FROM leave_types WHERE code='WELLNESS'");
  if (!types[0]) return;
  const {rows:existing}=await query('SELECT id FROM employee_leave_allocations WHERE employee_id=? AND leave_type_id=? AND year=?',[employeeId,types[0].id,year]);
  if (!existing[0]) {
    const now=Date.now();
    await query(`INSERT INTO employee_leave_allocations(id,employee_id,leave_type_id,year,entitlement,entitlement_configured,eligible,eligibility_verified,created,updated)
      VALUES(?,?,?,?,5,1,1,1,?,?) ON CONFLICT(employee_id,leave_type_id,year) DO NOTHING`,[id(),employeeId,types[0].id,year,now,now]);
  }
}
async function ensureCurrentWellnessAllocations() {
  const year=new Date().getFullYear(),{rows}=await query("SELECT id FROM users WHERE role='personnel'");
  for (const user of rows) await ensureWellnessAllocation(user.id,year);
}
async function leaveAudit(actorId,entityType,entityId,action,before,after) {
  await query('INSERT INTO leave_audit(id,actor_id,entity_type,entity_id,action,before_json,after_json,created) VALUES(?,?,?,?,?,?,?,?)',[
    id(),actorId,entityType,entityId,action,before?JSON.stringify(before):'',after?JSON.stringify(after):'',Date.now()
  ]);
}
function leaveTypeJson(row) {
  return {id:row.id,code:row.code,name:row.name,description:row.description,eligibilityRequired:Boolean(row.eligibility_required),active:Boolean(row.active),created:Number(row.created)};
}
function leaveAllocationJson(row) {
  return {id:row.id,employeeId:row.employee_id,employeeName:row.employee_name,leaveTypeId:row.leave_type_id,year:Number(row.year),entitlement:Number(row.entitlement),entitlementConfigured:Boolean(row.entitlement_configured),eligible:Boolean(row.eligible),eligibilityVerified:Boolean(row.eligibility_verified),exempt:Boolean(row.exempt),exemptionReason:row.exemption_reason,mandatoryDays:Number(row.mandatory_days),deadline:row.deadline,supportingFileName:row.supporting_file_name,supportingFileUrl:row.supporting_file_name?`/api/leave-files/${row.id}`:null,updatedBy:row.updated_by,created:Number(row.created),updated:Number(row.updated)};
}
function leaveTransactionJson(row) {
  return {id:row.id,employeeId:row.employee_id,employeeName:row.employee_name,leaveTypeId:row.leave_type_id,leaveTypeName:row.leave_type_name,leaveTypeCode:row.leave_type_code,year:Number(row.allocation_year),startDate:row.start_date,endDate:row.end_date,days:Number(row.days),periodType:row.period_type,status:row.status,reason:row.reason,overrideBalance:Boolean(row.override_balance),createdBy:row.created_by,approvedBy:row.approved_by,created:Number(row.created),updated:Number(row.updated)};
}
async function prompt(label) { const rl=readline.createInterface({input:process.stdin,output:process.stdout});try{return (await rl.question(label)).trim();}finally{rl.close();} }
async function promptSecret(label) {
  if (!process.stdin.isTTY || !process.stdin.setRawMode) return prompt(label);
  process.stdout.write(label);process.stdin.setRawMode(true);process.stdin.resume();let value='';
  return new Promise((resolve,reject)=>{
    const done=(error)=>{process.stdin.setRawMode(false);process.stdin.pause();process.stdin.removeListener('data',onData);process.stdout.write('\n');error?reject(error):resolve(value);};
    const onData=chunk=>{for(const ch of chunk.toString('utf8')){if(ch==='\u0003')return done(new Error('Cancelled.'));if(ch==='\r'||ch==='\n')return done();if(ch==='\u007f'||ch==='\b')value=value.slice(0,-1);else if(ch>=' ')value+=ch;}};
    process.stdin.on('data',onData);
  });
}
async function cli() {
  await initDb();await ensureCurrentWellnessAllocations();const [cmd,...args]=process.argv.slice(2);
  if(cmd==='create-admin') {const email=args.includes('--email')?args[args.indexOf('--email')+1]:await prompt('Admin email: '),name=args.includes('--name')?args[args.indexOf('--name')+1]:'School Administrator',pw=await promptSecret('Password (5+ characters): ');if(pw.length<5)throw Error('Use a password with at least 5 characters.');const h=passwordHash(pw);try{await query("INSERT INTO users(id,email,name,role,staff_type,salt,password_hash,active,created) VALUES(?,?,?,'admin','teaching',?,?,1,?)",[id(),email.toLowerCase(),name,h.salt,h.hash,Math.floor(Date.now()/1000)]);}catch(e){if(e.code==='SQLITE_CONSTRAINT_UNIQUE'||e.code==='23505')throw Error('That email already exists.');throw e;}console.log(`Admin account created for ${email}.`);return;}
  if(cmd==='set-admin') {const old=(await prompt('Current admin email: ')).toLowerCase(),newEmail=(args.includes('--new-email')?args[args.indexOf('--new-email')+1]:await prompt('New admin email: ')).toLowerCase();if(!old||!newEmail)throw Error('Both current and new admin emails are required.');const pw=await promptSecret('New admin password (5+ characters): '),confirm=await promptSecret('Confirm new admin password: ');if(pw.length<5)throw Error('Use a password with at least 5 characters.');if(pw!==confirm)throw Error('The passwords did not match.');const {rows}=await query("SELECT id FROM users WHERE email=? AND role='admin'",[old]);if(!rows[0])throw Error('No administrator account was found with that current email.');const h=passwordHash(pw);try{await query('UPDATE users SET email=?,salt=?,password_hash=?,active=1 WHERE id=?',[newEmail,h.salt,h.hash,rows[0].id]);}catch(e){if(e.code==='SQLITE_CONSTRAINT_UNIQUE'||e.code==='23505')throw Error('That new email is already used by another account.');throw e;}await query('DELETE FROM sessions WHERE user_id=?',[rows[0].id]);console.log(`Administrator account updated to ${newEmail}. Sign in again with the new credentials.`);return;}
  if(cmd==='migrate-sqlite') {if(!isPg)throw Error('Set TRACKER_DATABASE_URL in .env to PostgreSQL before migrating.');if(!fs.existsSync(DB_PATH))throw Error(`No SQLite database found at ${DB_PATH}`);const source=new DatabaseSync(DB_PATH);try{for(const table of ['users','sessions','records','usage']){const rows=source.prepare(`SELECT * FROM ${table}`).all();for(const r of rows){const cols=Object.keys(r);await query(`INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(()=>'?').join(',')}) ON CONFLICT DO NOTHING`,cols.map(k=>r[k]));}console.log(`Migrated ${rows.length} ${table} rows (existing IDs are skipped).`);}}finally{source.close();}console.log('Migration finished. Attachments remain in data/attachments.');return;}
  await renameAttachments();
  const cert=process.env.TRACKER_TLS_CERT,key=process.env.TRACKER_TLS_KEY;
  const listener=cert&&key?https.createServer({cert:fs.readFileSync(cert),key:fs.readFileSync(key)},server):server;
  if(cert&&key)console.log('HTTPS enabled.');
  listener.listen(8000,'0.0.0.0',()=>{console.log('Employee Leave Monitoring System on port 8000. Use this computer\'s LAN IP from staff devices. Press Ctrl+C to stop.');startBackupScheduler({sqlite,pool,isPg,dbPath:DB_PATH,attachmentsPath:FILES});});
}
cli().catch(e=>{console.error(e.message);process.exitCode=1;});

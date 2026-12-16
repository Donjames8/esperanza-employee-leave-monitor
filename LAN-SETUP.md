# Esperanza Employee Leave Monitoring System — School Network Setup

## Requirements
- Node.js 22.13 or newer, including npm
- A school computer that can stay on and connected to the school network
- The app uses the configured PostgreSQL database; SQLite is available when no database URL is configured.

## First run
1. Install Node.js 22.13 or newer, including npm, then open this project folder in PowerShell or VS Code.
2. Install project dependencies with `npm install` (the configured PostgreSQL connection uses the `pg` package).
3. Create the first administrator: `node server.js create-admin`.
4. Start the shared app by double-clicking `START-TRACKER.bat` or running `node server.js`.
5. On the server computer, open `http://localhost:8000/app`.
6. On staff computers, open `http://<server-computer-LAN-IP>:8000/app`.
7. Sign in as admin and create Personnel accounts in the app.

Admins can reset a staff member's password from **User Accounts → Reset password**. The app displays a temporary password once; share it privately. The staff member can sign in with it and use **Change password** in the top bar to set a new password. Resetting a password signs out the user's other sessions.

Account roles are **Admin**, **Teaching**, and **Non-teaching**. Existing Personnel accounts are classified as Teaching by default; an admin can change their role from User Accounts.

For records owned by Non-teaching personnel, the app calculates an expiration date one calendar year after the CTO / DSO start date (the start date is used when the document lists a range). The records and dashboard show the expiration date and days remaining. Expired balances are excluded from available days, and usage is blocked after expiration. On leap-year dates that cannot be represented the following year, the expiration date is February 28.

To update the administrator email and password, stop the server and run `node server.js set-admin --new-email admin@deped.gov.ph`. Enter the current admin email when prompted, then enter and confirm the new password. Password input is hidden. The account's other sessions are signed out; start the server again afterward.

The server computer's LAN address can be found with `ipconfig` (IPv4 Address). Allow Node.js through Windows Firewall on the Private network when prompted. Keep the server computer powered on for staff access.

## Leave monitoring
The **Leave Monitoring** area brings annual leave entitlements, approved and scheduled leave, eligibility, forced-leave compliance, and transaction history into one view. Existing CTO / DSO credits, attachments, and usage continue to use the original records and remain available in the unified view and the original CTO / DSO pages. The upgrade adds leave tables without deleting or rewriting those existing records.

Wellness Leave is allocated automatically at 5 days per employee for each calendar year. Each year's allocation is separate, so unused credits are not carried forward. Other leave entitlements are not prefilled: an administrator must configure the amount for each employee and year based on the current applicable policy. Solo Parent and Special Privilege Leave remain unavailable until an administrator records and verifies eligibility. Supporting documents can be attached to eligibility records. Forced Leave minimums, deadlines, and exemptions are also configured per employee and year so policy changes and documented exceptions can be handled without hard-coded assumptions.

Employees submit leave transactions for administrator review. Approved scheduled days reserve balance; approved actual leave is shown as used. Administrators can record actual dates, edit or approve transactions, and use the Wellness balance override when authorized. The Leave Monitoring page can download the selected annual summary as CSV. Backups include the new leave tables as part of the existing database backup.

## Automatic backups
The running server creates a ZIP backup every day at **3:00 PM server-computer local time** in `C:\MSI LAPTOP FILES 10-30-2026\CTO COMPILATION BACKUPS FROM SYSTEM`. Each archive includes the tracker database snapshot and uploaded documents. Backups older than 10 days are automatically deleted. If the server starts after 3:00 PM and today's backup is missing, it creates one on startup. The server must be running for the scheduled backup; Windows must also be awake and able to write to the backup drive.

Backup time and destination can be changed with `TRACKER_BACKUP_TIME` (`HH:mm`) and `TRACKER_BACKUP_DIR` environment variables. PostgreSQL archives contain a JSON snapshot of the tracker tables; SQLite archives contain `tracker.sqlite3`.

Attachments up to 30 MB are stored under `data/attachments/<staff name>--<account ID>`, named after their CTO / DSO number (slashes are replaced with hyphens for Windows compatibility). On startup, the server automatically moves existing attachments into the matching user's folder. They are included in the automatic backups. Do not delete `data/attachments` to update the app.

## Database
The current `.env` config selects PostgreSQL. Keep `.env` private; it contains the database password. For a new PostgreSQL installation, create the app role and database in pgAdmin:

```sql
CREATE ROLE esperanza_tracker LOGIN PASSWORD 'REPLACE_WITH_A_STRONG_PASSWORD';
CREATE DATABASE esperanza_tracker OWNER esperanza_tracker;
```

Set `TRACKER_DATABASE_URL` in `.env` to the PostgreSQL URL. If PostgreSQL is on another computer, replace `localhost` with that computer's address. Run `npm install` to install the PostgreSQL driver. The first startup creates the tables automatically. For an empty database, create the admin with `node server.js create-admin`.

To move records from an existing SQLite database, stop the app, configure the PostgreSQL URL, then run `node server.js migrate-sqlite`. The migration keeps existing account passwords and record IDs; attachments remain in `data/attachments`.

PostgreSQL only needs to accept connections from the app server. Do not expose port 5432 to the public internet. The automatic backup archives contain a logical PostgreSQL table snapshot and the `data/attachments` folder.

## Security
Accounts use hashed passwords and role checks on the server. Personnel can access their own records; Admin can access all records and manage accounts. For an actual school network, use HTTPS with a school-managed certificate by setting `TRACKER_TLS_CERT` and `TRACKER_TLS_KEY` before starting the server. HTTP sends data across the LAN without encryption. Keep the server computer physically secured and back up `data/`.

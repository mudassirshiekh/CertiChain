/**
 * Read-only integrity check of a RESTORED backup: recomputes every certificate's data fingerprint
 * and PDF fingerprint from the restored bytes and compares them with the stored values.
 *
 * Connection settings come from the standard PG* variables (PGHOST, PGPORT, PGUSER, PGPASSWORD,
 * PGDATABASE). It refuses anything but a local database named certichain_restore*, so it can never
 * be pointed at a live or development database. It reads no .env file and prints no personal data.
 */
import { certificateDataHash, sha256Bytes } from '@certichain/shared';
import pg from 'pg';

const host = process.env.PGHOST ?? '';
const database = process.env.PGDATABASE ?? '';
if (!['localhost', '127.0.0.1', '::1'].includes(host)) {
  throw new Error('PGHOST must be localhost: only a local restore is checked');
}
if (!/^certichain_restore[a-z0-9_]*$/.test(database)) {
  throw new Error('PGDATABASE must be a restore copy named certichain_restore*');
}

interface Row {
  id: string;
  code: string;
  institution_id: string;
  recipient_name: string;
  title: string;
  description: string | null;
  grade: string | null;
  issue_date: string;
  expiry_date: string | null;
  salt: string;
  data_hash: string | null;
  file_hash: string | null;
}

const client = new pg.Client();
await client.connect();
try {
  await client.query('BEGIN TRANSACTION READ ONLY');
  const { rows } = await client.query<Row>(
    `SELECT id, code, institution_id, recipient_name, title, description, grade,
            issue_date::text, expiry_date::text, salt, data_hash, file_hash
     FROM certificates ORDER BY code`,
  );
  let data = 0;
  let files = 0;
  const problems: string[] = [];
  for (const c of rows) {
    if (c.data_hash) {
      const computed = certificateDataHash({
        code: c.code,
        institutionId: c.institution_id,
        recipientName: c.recipient_name,
        title: c.title,
        description: c.description,
        grade: c.grade,
        issueDate: c.issue_date,
        expiryDate: c.expiry_date,
        salt: c.salt,
      });
      if (computed === c.data_hash) data++;
      else problems.push(`${c.code}: data fingerprint differs`);
    }
    if (c.file_hash) {
      // One file at a time, so memory stays flat however many PDFs there are
      const file = await client.query<{ content: Buffer }>(
        'SELECT content FROM certificate_files WHERE certificate_id = $1',
        [c.id],
      );
      if (!file.rows[0]) problems.push(`${c.code}: PDF is missing`);
      else if (sha256Bytes(file.rows[0].content) === c.file_hash) files++;
      else problems.push(`${c.code}: PDF fingerprint differs`);
    }
  }
  console.log(
    `Certificates: ${rows.length}. Data fingerprints verified: ${data}. PDFs verified: ${files}.`,
  );
  if (problems.length > 0) {
    console.error(`FAILED: ${problems.length} problem(s)`);
    for (const p of problems.slice(0, 20)) console.error(`  ${p}`);
    process.exitCode = 1;
  } else {
    console.log('OK: every stored fingerprint matches the restored data.');
  }
  await client.query('ROLLBACK');
} finally {
  await client.end();
}

import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { createHolderApp } from './app.js';
import { loadHolderSettings } from './config.js';

/** Explicit holder-only listener. An occupied port fails without stopping another application. */
async function start() {
  const tls = z
    .object({
      HOLDER_TLS_KEY_FILE: z.string().min(1),
      HOLDER_TLS_CERT_FILE: z.string().min(1),
    })
    .parse(process.env);
  const settings = await loadHolderSettings(process.env);
  const app = await createHolderApp(settings, {
    key: await readFile(tls.HOLDER_TLS_KEY_FILE),
    cert: await readFile(tls.HOLDER_TLS_CERT_FILE),
  });
  try {
    await app.listen(5646, '127.0.0.1');
    process.stdout.write(
      'Token issuer holder sandbox: https://localhost:5646. Actual provider/signing/settlement qualification remains separate.\n',
    );
  } catch {
    await app.close();
    throw new Error('The holder listener is unavailable');
  }
}
start().catch(() => {
  process.stderr.write(
    'Holder startup failed. Check the explicit private configuration, migrated database and unused HTTPS listener.\n',
  );
  process.exitCode = 1;
});

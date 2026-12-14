// Usage: npm run dashboard [-- --host ADDR] [--port N] [--personal DIR]
//        [--community DIR] [--audit FILE] [--requests DIR] [--web DIR]
// Serves the dashboard: the audit log and the personal rules. It never reads
// config.yaml and never imports the mailbox code, so it holds no IMAP secrets.
// There is no login: bind it to localhost, or put a reverse proxy with
// authentication in front of it.
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { parseArgs } from 'node:util';
import { serve } from '@hono/node-server';
import { createDashboard } from '../dashboard.ts';

const { values } = parseArgs({
  options: {
    host: { type: 'string', default: '127.0.0.1' },
    port: { type: 'string', default: '8787' },
    personal: { type: 'string', default: 'rules/personal' },
    community: { type: 'string', default: 'rules/community' },
    audit: { type: 'string', default: 'data/audit.jsonl' },
    requests: { type: 'string', default: 'data/requests' },
    web: { type: 'string', default: 'web/dist' },
  },
});
const port = Number(values.port);
if (!Number.isInteger(port) || port < 0 || port > 65535)
  throw new Error('--port must be a port number');

mkdirSync(dirname(values.audit), { recursive: true, mode: 0o700 });
const app = createDashboard({
  personalDir: values.personal,
  communityDir: values.community,
  auditPath: values.audit,
  requestsDir: values.requests,
  webDir: values.web,
});
serve({ fetch: app.fetch, hostname: values.host, port }, (info) =>
  console.log(`dashboard on http://${values.host}:${info.port}`),
);

// Plesk/Passenger-compatible startup entry point.
// The API implementation stays in server/index.js.
import { createServer } from './server/index.js';

const port = Number(process.env.PORT || 3105);
const host = process.env.HOST || '0.0.0.0';

createServer().listen(port, host, () => {
  console.log(`SyndaMorph POC listening at http://${host}:${port}`);
});

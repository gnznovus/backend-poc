// Plesk/Passenger-compatible startup entry point.
// The API implementation stays in server/index.js.
import { createServer } from './server/index.js';

const port = Number(process.env.PORT || 3105);
const host = process.env.HOST || '0.0.0.0';
const passenger = globalThis.PhusionPassenger;

// Name the public server explicitly so Passenger leaves the renderer's
// separate loopback listener under Node's normal TCP binding behavior.
passenger?.configure({ autoInstall: false });
const server = createServer();
if (passenger) {
  server.listen('passenger');
} else {
  server.listen(port, host, () => {
    console.log(`SyndaMorph POC listening at http://${host}:${port}`);
  });
}

# SyndaMorph Hub architecture POC

Standalone React dashboard and Node.js API, using a deterministic mock Source Intake → Designer → Developer → Validator pipeline. See source files for implementation.

Run with Node 22+: `npm install && npm run build && npm test && npm start`. Set `SYNDAMORPH_POC_API_KEY` to a random value of 24+ characters. The server defaults to `127.0.0.1:3105`.

POC only. No real AI, durable jobs, or production security guarantees.

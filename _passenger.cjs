// Passenger on some Plesk versions loads the startup entry with require().
// Use CommonJS to bridge to our ES-module app.
import('./app.js').catch(error => {
  console.error('SyndaMorph POC startup failed:', error);
  process.exitCode = 1;
});

// The shared backend brokers an existing capture worker. The worker continues
// to enforce its source/resource policy and own the sealed archive.
const limits = new Map([
  ['/healthz', 2048],
  ['/capture', 24000000],
  ['/production-source', 2400000],
  ['/production-touch', 2600000],
]);

export function captureCapabilityPath(path, method) {
  return limits.has(path) && method === (path === '/healthz' ? 'GET' : 'POST');
}

export function captureConfiguration(env = process.env) {
  const origin = env.SYNDAMORPH_POC_CAPTURE_ORIGIN;
  const token = env.SYNDAMORPH_POC_CAPTURE_TOKEN;
  const owner = env.SYNDAMORPH_POC_CAPTURE_CONSUMER;
  if (!['http://capture:3100', 'http://127.0.0.1:3100'].includes(origin) ||
      !/^[!-~]{32,256}$/.test(token ?? '') || !/^[a-z][a-z0-9_-]{2,63}$/.test(owner ?? '')) return null;
  return {origin, token, owner};
}

export async function captureCapability(path, method, input, config, fetchImpl = fetch) {
  if (!captureCapabilityPath(path, method)) return {status:404, data:{error:'capture_route_forbidden'}};
  const limit = limits.get(path);
  try {
    const response = await fetchImpl(config.origin + path, {
      method,
      headers: {
        'x-syndamorph-token': config.token,
        accept: 'application/json',
        ...(method === 'POST' ? {'content-type':'application/json'} : {}),
      },
      body: method === 'POST' ? JSON.stringify(input) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(path === '/healthz' ? 4000 : 115000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      // Keep the upstream status and suppress any internal source/credential details.
      return {status:response.status, data:{error:'capture_request_rejected'}};
    }
    if (!(response.headers.get('content-type') ?? '').startsWith('application/json') ||
        Number(response.headers.get('content-length')) > limit) {
      await response.body?.cancel();
      return {status:502, data:{error:'capture_response_invalid'}};
    }
    const chunks = [];
    let length = 0;
    for await (const chunk of response.body) {
      length += chunk.length;
      if (length > limit) return {status:502, data:{error:'capture_response_limit'}};
      chunks.push(chunk);
    }
    const body = Buffer.concat(chunks, length);
    const data = JSON.parse(body);
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return {status:502, data:{error:'capture_response_invalid'}};
    }
    return {status:response.status, body};
  } catch {
    return {status:502, data:{error:'capture_unavailable'}};
  }
}

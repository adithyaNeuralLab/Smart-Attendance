const zlib = require('zlib');
const compression = require('compression');

const gzipMiddleware = compression({
  threshold: 1024,
  filter: (req, res) => {
    if (req.headers['x-no-compression']) return false;
    const accept = String(req.headers.accept || '');
    if (accept.includes('text/event-stream')) return false;
    if (req.path.includes('/stream')) return false;
    return compression.filter(req, res);
  }
});

/**
 * Brotli + Gzip HTTP Compression Middleware for Low-Bandwidth Performance.
 * Uses native Node zlib Brotli when client advertises `Accept-Encoding: br` on compressible responses,
 * and falls back cleanly to `compression` (gzip/deflate). Never compresses SSE event streams.
 */
function brotliOrGzipCompression(req, res, next) {
  if (
    req.headers['x-no-compression'] ||
    String(req.headers.accept || '').includes('text/event-stream') ||
    req.path.includes('/stream')
  ) {
    return next();
  }

  const acceptEnc = String(req.headers['accept-encoding'] || '');
  if (!/\bbr\b/i.test(acceptEnc)) {
    return gzipMiddleware(req, res, next);
  }

  // Intercept JSON / text responses for Brotli compression
  const origJson = res.json.bind(res);
  res.json = (body) => {
    if (res.headersSent) return origJson(body);
    const jsonStr = JSON.stringify(body);
    if (Buffer.byteLength(jsonStr, 'utf8') < 1024) {
      return origJson(body);
    }
    try {
      const compressed = zlib.brotliCompressSync(Buffer.from(jsonStr, 'utf8'), {
        params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 }
      });
      res.setHeader('Content-Encoding', 'br');
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Vary', 'Accept-Encoding');
      res.removeHeader('Content-Length');
      return res.send(compressed);
    } catch (_err) {
      return origJson(body);
    }
  };

  return gzipMiddleware(req, res, next);
}

module.exports = { brotliOrGzipCompression };

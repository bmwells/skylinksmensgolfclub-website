// server/utils/rateLimit.js
// Minimal in-memory, per-IP rate limiter (no extra dependency).
// Note: on Vercel each serverless instance keeps its own counters, so this
// slows down brute-force / spam rather than giving an exact global limit.

function rateLimit({ windowMs, max, message = 'Too many requests. Please try again later.' }) {
    const hits = new Map(); // ip -> { count, resetAt }

    return function rateLimitMiddleware(req, res, next) {
        const now = Date.now();
        const key = req.ip || req.socket?.remoteAddress || 'unknown';

        // Opportunistic cleanup so the map can't grow without bound
        if (hits.size > 5000) {
            for (const [k, v] of hits) {
                if (v.resetAt <= now) hits.delete(k);
            }
        }

        let entry = hits.get(key);
        if (!entry || entry.resetAt <= now) {
            entry = { count: 0, resetAt: now + windowMs };
            hits.set(key, entry);
        }

        entry.count += 1;

        if (entry.count > max) {
            res.setHeader('Retry-After', Math.ceil((entry.resetAt - now) / 1000));
            return res.status(429).json({ error: message });
        }

        next();
    };
}

module.exports = { rateLimit };

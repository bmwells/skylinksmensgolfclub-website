// server/routes/admin.js
const express = require('express');
const router = express.Router();
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { JWT_SECRET, TOKEN_EXPIRY, requireAdmin } = require('../auth');
const { rateLimit } = require('../utils/rateLimit');

// 10 login attempts per 15 minutes per IP
const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 10, message: 'Too many login attempts. Please try again later.' });

// Constant-time password comparison
function passwordMatches(input) {
    const expected = process.env.ADMIN_PW;
    if (!expected || typeof input !== 'string') return false;
    const a = crypto.createHash('sha256').update(input).digest();
    const b = crypto.createHash('sha256').update(expected).digest();
    return crypto.timingSafeEqual(a, b);
}

// ADMIN LOGIN WITH JWT
router.post('/login', loginLimiter, (req, res) => {
    const { password } = req.body || {};

    if (passwordMatches(password)) {
        // Create JWT token that expires in 24 hours
        const token = jwt.sign(
            { 
                admin: true, 
                timestamp: Date.now(),
                role: 'admin'
            },
            JWT_SECRET,
            { expiresIn: TOKEN_EXPIRY }
        );
        
        return res.json({ 
            success: true, 
            token,
            expiresIn: TOKEN_EXPIRY
        });
    }

    res.status(401).json({ error: 'Invalid password' });
});

// Token validation endpoint
router.get('/validate', requireAdmin, (req, res) => {
    res.json({ 
        valid: true, 
        user: req.user,
        expiresIn: TOKEN_EXPIRY,
        timestamp: new Date().toISOString() 
    });
});

module.exports = router;
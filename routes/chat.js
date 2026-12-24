const express = require('express');
const router = express.Router();
const rag = require('../lib/rag');

const MAX_CHARS = 500;
const MAX_HISTORY = 6;

// Best-effort limits to protect the EVREN quota. Kept in memory, so on Vercel
// they apply per running instance, not globally.
const WINDOW_MS = 10 * 60 * 1000;
const PER_IP = 15;
const hits = new Map();

function limited(ip, now = Date.now()) {
    if (hits.size > 5000) hits.clear();
    const recent = (hits.get(ip) || []).filter((t) => now - t < WINDOW_MS);
    if (recent.length >= PER_IP) return true;
    hits.set(ip, [...recent, now]);
    return false;
}

// Accept only user/assistant turns, so a visitor cannot inject a system message.
function clean(messages) {
    if (!Array.isArray(messages)) return null;
    const turns = messages.slice(-MAX_HISTORY);
    const valid = turns.every((m) =>
        m && ['user', 'assistant'].includes(m.role) && typeof m.content === 'string' && m.content.trim());
    if (!valid || turns.at(-1)?.role !== 'user' || turns.at(-1).content.length > MAX_CHARS) return null;
    return turns.map(({ role, content }) => ({ role, content: content.slice(0, 2000) }));
}

router.post('/', async (req, res) => {
    const messages = clean(req.body?.messages);
    if (!messages) return res.status(400).json({ error: 'invalid_request' });
    if (!rag.isConfigured()) return res.status(503).json({ error: 'not_configured' });

    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress).split(',')[0].trim();
    if (limited(ip)) return res.status(429).json({ error: 'rate_limited' });

    try {
        res.json({ reply: await rag.answer(messages) });
    } catch (err) {
        console.error('Chat error:', err.message);
        res.status(502).json({ error: 'upstream' });
    }
});

module.exports = router;

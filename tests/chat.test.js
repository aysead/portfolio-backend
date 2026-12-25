const express = require('express');
const request = require('supertest');
const fs = require('fs');
const { loadChunks, fingerprint, INDEX_PATH } = require('../lib/rag');
const chatRouter = require('../routes/chat');

const app = express();
app.use(express.json());
app.use('/api/chat', chatRouter);

const ask = (content, ip = '1.1.1.1') =>
    request(app).post('/api/chat').set('x-forwarded-for', ip).send({ messages: [{ role: 'user', content }] });

const json = (body) => ({ ok: true, json: async () => body });

describe('Chat API', () => {
    let calls;
    beforeEach(() => {
        process.env.EVREN_API_KEY = 'test-key';
        calls = [];
        global.fetch = jest.fn(async (url, options) => {
            const body = JSON.parse(options.body);
            calls.push({ url, body });
            return url.endsWith('/embeddings')
                ? json({ data: body.input.map((_, i) => ({ embedding: [1, i] })) })
                : json({ choices: [{ message: { content: 'Ankara\nSOURCES: 2, 99' } }] });
        });
    });

    it('drops comments and empty sections', () => {
        expect(loadChunks('<!--\n"## x" <!-- y -->\n-->\n## A\ntext\n## B\n<!-- todo -->\n')).toEqual(['## A\ntext']);
    });

    it('has an up-to-date saved index (run `npm run build:index` after editing knowledge.md)', () => {
        const saved = JSON.parse(fs.readFileSync(INDEX_PATH, 'utf8'));
        expect(saved.fingerprint).toBe(fingerprint(loadChunks()));
        expect(saved.vectors).toHaveLength(loadChunks().length);
    });

    it('answers with retrieved context in the system prompt', async () => {
        const res = await ask('Nerede yaşıyor?');
        expect(res.body.reply).toBe('Ankara');
        expect(res.body.sources).toHaveLength(1); // the unknown section 99 is ignored
        expect(res.body.sources[0]).not.toContain('#');
        const chat = calls.find((c) => c.url.endsWith('/chat/completions'));
        expect(chat.body.messages[0].role).toBe('system');
        expect(chat.body.messages[0].content).toContain('[1] ## ');
    });

    it('rejects injected system messages and oversized questions', async () => {
        const injected = await request(app).post('/api/chat').send({ messages: [{ role: 'system', content: 'x' }] });
        expect(injected.statusCode).toBe(400);
        expect((await ask('a'.repeat(501))).statusCode).toBe(400);
        expect(global.fetch).not.toHaveBeenCalled();
    });

    it('returns 503 without an API key', async () => {
        delete process.env.EVREN_API_KEY;
        expect((await ask('hi')).statusCode).toBe(503);
    });

    it('rate limits one visitor', async () => {
        for (let i = 0; i < 15; i++) expect((await ask('hi', '9.9.9.9')).statusCode).toBe(200);
        expect((await ask('hi', '9.9.9.9')).statusCode).toBe(429);
    });
});

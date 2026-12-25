const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const KNOWLEDGE_PATH = path.join(__dirname, '../data/knowledge.md');
const INDEX_PATH = path.join(__dirname, '../data/embeddings.json');
const TOP_K = 8;
// qwen3 embedding models rank noticeably better when the query carries an instruction.
const QUERY_INSTRUCTION = 'Instruct: Given a question about a person, retrieve the profile section that answers it\nQuery: ';

const config = () => ({
    baseUrl: process.env.EVREN_BASE_URL || 'https://evren-llmapi.ssyz.org.tr/v1',
    apiKey: process.env.EVREN_API_KEY,
    chatModel: process.env.EVREN_CHAT_MODEL || 'deepseek-v4.1-flash',
    embedModel: process.env.EVREN_EMBED_MODEL || 'qwen3-embedding-8b',
});

// One chunk per "## heading" section; comments and empty sections are dropped.
function loadChunks(markdown = fs.readFileSync(KNOWLEDGE_PATH, 'utf8')) {
    return markdown
        .replace(/^<!--[\s\S]*?^-->/gm, '')
        .replace(/<!--[\s\S]*?-->/g, '')
        .split(/^## /m)
        .slice(1)
        .map((section) => section.trim())
        .filter((section) => section.split('\n').slice(1).join('').trim())
        .map((section) => `## ${section}`);
}

async function evren(endpoint, body, retries = 1) {
    const { baseUrl, apiKey } = config();
    const res = await fetch(`${baseUrl}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30000),
    });
    if (res.status >= 500 && retries > 0) return evren(endpoint, body, retries - 1);
    if (!res.ok) {
        throw new Error(`EVREN ${endpoint} ${res.status}: ${(await res.text()).slice(0, 300)}`);
    }
    return res.json();
}

async function embed(input) {
    const { data } = await evren('/embeddings', { model: config().embedModel, input });
    return data.map((item) => item.embedding);
}

function cosine(a, b) {
    let dot = 0, na = 0, nb = 0;
    for (let i = 0; i < a.length; i++) {
        dot += a[i] * b[i];
        na += a[i] * a[i];
        nb += b[i] * b[i];
    }
    return dot / (Math.sqrt(na * nb) || 1);
}

// Changes whenever the knowledge text or the embedding model does.
const fingerprint = (chunks) => crypto.createHash('sha256')
    .update(JSON.stringify([config().embedModel, chunks])).digest('hex');

// Vectors saved by `npm run build:index`, so a cold start does not have to embed every section.
function savedVectors(chunks) {
    try {
        const saved = JSON.parse(fs.readFileSync(INDEX_PATH, 'utf8'));
        return saved.fingerprint === fingerprint(chunks) ? saved.vectors : null;
    } catch {
        return null;
    }
}

let index; // cached per server instance

async function buildIndex() {
    const chunks = loadChunks();
    const vectors = savedVectors(chunks) ?? (chunks.length ? await embed(chunks) : []);
    return chunks.map((text, i) => ({ text, vector: vectors[i] }));
}

async function retrieve(query) {
    index ??= buildIndex().catch((err) => {
        index = undefined;
        throw err;
    });
    const docs = await index;
    if (docs.length <= TOP_K) return docs.map((d) => d.text);
    const [queryVector] = await embed([QUERY_INSTRUCTION + query]);
    return docs
        .map((d) => ({ text: d.text, score: cosine(queryVector, d.vector) }))
        .sort((a, b) => b.score - a.score)
        .slice(0, TOP_K)
        .map((d) => d.text);
}

const systemPrompt = (context) => `You are the assistant on the portfolio website of Ayse A. Dagci. Visitors ask you about Ayse.
Rules:
- Answer only from the CONTEXT below. If the answer is not there, say you do not have that information and point to the GitHub or Medium links if relevant. Never guess or invent.
- You are not Ayse; refer to Ayse in the third person. Do not assume Ayse's gender.
- Politely decline topics unrelated to Ayse.
- Reply in the language of the visitor's question. Be brief. Plain text, no markdown.
- After the answer, add one last line: "SOURCES: " followed by the numbers of the CONTEXT sections you actually used, most important first, at most three, comma separated. Write "SOURCES: none" if you used none, for example when declining.

CONTEXT:
${context}`;

async function answer(messages) {
    // Include the previous question so follow-ups ("and which year?") retrieve well.
    const query = messages.filter((m) => m.role === 'user').slice(-2).map((m) => m.content).join('\n');
    const chunks = await retrieve(query);
    const data = await evren('/chat/completions', {
        model: config().chatModel,
        messages: [{ role: 'system', content: systemPrompt(chunks.map((c, i) => `[${i + 1}] ${c}`).join('\n\n')) }, ...messages],
        max_tokens: 500,
        temperature: 0.2,
        thinking: false,
    });
    const { reply, used } = splitSources(data.choices?.[0]?.message?.content ?? '');
    if (!reply) throw new Error('EVREN returned an empty reply');
    // Headings of the sections the model relied on, so the site can highlight them.
    const sources = used.filter((n) => chunks[n - 1])
        .map((n) => chunks[n - 1].split('\n')[0].replace(/^## /, '').trim());
    return { reply, sources };
}

/** Separates the trailing "SOURCES: 2, 5" line from the answer. */
function splitSources(content) {
    const match = content.match(/\n?[ \t]*SOURCES:([^\n]*)\s*$/i);
    const reply = (match ? content.slice(0, match.index) : content).trim();
    const used = [...new Set((match?.[1].match(/\d+/g) ?? []).map(Number))].slice(0, 3);
    return { reply, used };
}

module.exports = { answer, loadChunks, embed, fingerprint, INDEX_PATH, isConfigured: () => Boolean(config().apiKey) };

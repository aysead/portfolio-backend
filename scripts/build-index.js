// Embeds data/knowledge.md into data/embeddings.json. Run after editing the knowledge file.
const fs = require('fs');
require('dotenv').config({ quiet: true });
const { loadChunks, embed, fingerprint, INDEX_PATH } = require('../lib/rag');

(async () => {
    const chunks = loadChunks();
    const vectors = (await embed(chunks)).map((v) => v.map((n) => Number(n.toFixed(6))));
    fs.writeFileSync(INDEX_PATH, JSON.stringify({ fingerprint: fingerprint(chunks), vectors }));
    console.log(`Indexed ${chunks.length} sections.`);
})().catch((err) => {
    console.error(err.message);
    process.exit(1);
});

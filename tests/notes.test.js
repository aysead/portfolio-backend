const request = require('supertest');
const app = require('../server'); 
const mongoose = require('mongoose');
const Note = require('../models/Note');

// Tek bir tanımlama yapıyoruz ve JSON serileştirme ile tarihleri string'e sabitliyoruz
const fallbackNotes = JSON.parse(JSON.stringify(require('../data/fallbackNotes')));

describe('Notes API Resilience Tests', () => {
    
    it('SITUATION: MongoDB disconnected - EXPECTATION: Return Fallback Data', async () => {
        const res = await request(app)
            .get('/api/notes')
            .set('x-test-disconnect', 'true'); // Route içindeki kontrolü tetikler

        expect(res.statusCode).toBe(200);
        
        // Body'yi stringify yaparak tarih formatı farklarını tamamen ortadan kaldırıyoruz
        expect(JSON.stringify(res.body)).toBe(JSON.stringify(fallbackNotes));
        
        console.log("✅ Resilience Test Passed: Handled disconnection gracefully.");
    });

    it('SITUATION: MongoDB connected - EXPECTATION: Return Database Notes', async () => {
        const dbNotes = [{ _id: '1', question: 'From DB?' }];
        Object.defineProperty(mongoose.connection, 'readyState', { value: 1, configurable: true });
        jest.spyOn(Note, 'find').mockReturnValue({ sort: jest.fn().mockResolvedValue(dbNotes) });

        const res = await request(app).get('/api/notes');

        expect(res.statusCode).toBe(200);
        expect(res.body).toEqual(dbNotes);

        delete mongoose.connection.readyState;
        jest.restoreAllMocks();
    });
});
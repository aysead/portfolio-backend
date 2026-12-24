const express = require('express');
const request = require('supertest');
const mongoose = require('mongoose');
const Note = require('../models/Note');
const notesRouter = require('../routes/notes');

const app = express();
app.use('/api/notes', notesRouter);

describe('GET /api/notes with MongoDB connected', () => {
    afterEach(() => {
        mongoose.connection.readyState = 0;
        jest.restoreAllMocks();
    });

    it('returns the notes from the database', async () => {
        mongoose.connection.readyState = 1;
        jest.spyOn(Note, 'find').mockReturnValue({ sort: async () => [{ question: 'q' }] });

        const res = await request(app).get('/api/notes');

        expect(res.statusCode).toBe(200);
        expect(res.body).toEqual([{ question: 'q' }]);
    });
});

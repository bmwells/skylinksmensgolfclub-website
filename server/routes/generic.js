// server/routes/generic.js 
const express = require('express');
const router = express.Router();
const { readData, writeData } = require('../../db');
const { requireAdmin, isAdminRequest } = require('../auth');
const { rateLimit } = require('../utils/rateLimit');
const { allowedTeesForPlayer } = require('../utils/tee');
const { connectDB } = require('../../db');
const { 
    parseMembersExcelFile, 
    parseMembersCsvTsvFile, 
    createMembersExcelWorkbook, 
    createMembersCsvTsvText 
} = require('../utils/memberImportExport');

// MEMBER AUTOCOMPLETE API
router.get('/members/search', async (req, res) => {
    try {
        const q = (req.query.q || '').toLowerCase();
        if (q.length < 2) return res.json([]);

        const members = await readData('members');

        const matches = members
            .filter(m =>
                `${m.firstName} ${m.lastName}`.toLowerCase().includes(q)
            )
            .slice(0, 10);

        // Admins get full records. The public gets the fields the
        // membership/tournament forms autofill (name, GHIN, email, phone).
        if (isAdminRequest(req)) {
            return res.json(matches);
        }
        res.json(matches.map(m => ({
            firstName: m.firstName,
            lastName: m.lastName,
            ghin: m.ghin,
            email: m.email,
            phoneNum: m.phoneNum
        })));
    } catch (error) {
        console.error('Error searching members:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// TEE OPTIONS FOR A TOURNAMENT SIGN-UP
// Returns only which tees Player 1 may choose (never the birthdate itself).
// Rate limited so it can't be used to sweep through members' age groups.
const teeLookupLimiter = rateLimit({ windowMs: 60 * 1000, max: 30 });
router.post('/members/allowed-tees', teeLookupLimiter, async (req, res) => {
    try {
        const { name, email, ghin } = req.body || {};
        const tees = await allowedTeesForPlayer(await connectDB(), { name, email, ghin });
        res.json({ tees });
    } catch (error) {
        console.error('Error looking up allowed tees:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// MEMBER IMPORT/EXPORT ENDPOINTS
router.post('/members/import', requireAdmin, async (req, res) => {
    try {
        if (!req.files || !req.files.file) {
            return res.status(400).json({ error: 'No file uploaded' });
        }
        
        const file = req.files.file;
        const fileName = file.name.toLowerCase();
        const format = req.body.format || '';
        
        if (!fileName.endsWith('.xlsx') && !fileName.endsWith('.csv') && !fileName.endsWith('.tsv')) {
            return res.status(400).json({ error: 'Invalid file type. Only .xlsx, .csv, and .tsv files are allowed.' });
        }
        
        const db = await connectDB();
        const collection = db.collection('members');
        
        let members = [];
        
        if (fileName.endsWith('.xlsx')) {
            members = await parseMembersExcelFile(file.data);
        } else if (fileName.endsWith('.csv') || fileName.endsWith('.tsv')) {
            const delimiter = fileName.endsWith('.tsv') ? '\t' : ',';
            members = parseMembersCsvTsvFile(file.data, delimiter);
        }
        
        await collection.deleteMany({});
        
        if (members.length > 0) {
            await collection.insertMany(members);
        }
        
        res.json({ 
            success: true, 
            importedCount: members.length,
            message: `Successfully imported ${members.length} members`
        });
        
    } catch (error) {
        console.error('Error importing member data:', error);
        res.status(500).json({ error: 'Error importing file: ' + error.message });
    }
});

router.get('/members/export', requireAdmin, async (req, res) => {
    try {
        const format = req.query.format || 'xlsx';
        
        if (!['xlsx', 'csv', 'tsv'].includes(format)) {
            return res.status(400).json({ error: 'Invalid format. Must be xlsx, csv, or tsv.' });
        }
        
        const db = await connectDB();
        const collection = db.collection('members');
        
        const members = await collection.find({}).toArray();
        
        if (format === 'xlsx') {
            const buffer = await createMembersExcelWorkbook(members);
            
            const timestamp = new Date().toISOString().split('T')[0];
            res.setHeader('Content-Disposition', `attachment; filename="members-${timestamp}.${format}"`);
            res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
            res.send(buffer);
            
        } else if (format === 'csv' || format === 'tsv') {
            const delimiter = format === 'tsv' ? '\t' : ',';
            
            const csvData = createMembersCsvTsvText(members, delimiter);
            
            const timestamp = new Date().toISOString().split('T')[0];
            res.setHeader('Content-Disposition', `attachment; filename="members-${timestamp}.${format}"`);
            res.setHeader('Content-Type', format === 'csv' ? 'text/csv' : 'text/tab-separated-values');
            res.send(csvData);
        }
        
    } catch (error) {
        console.error('Error exporting member data:', error);
        res.status(500).json({ error: 'Error exporting file: ' + error.message });
    }
});

// GENERIC DATA ROUTES - UPDATED with rich text support
[
    'results',
    'meeting-minutes',
    'schedule',
    'presidents-letter',
    'who-we-are',
    'members',
    'images'
].forEach(key => {
    // Member list contains contact details: admin only
    const readGuard = key === 'members'
        ? requireAdmin
        : (req, res, next) => next();

    router.get(`/${key}`, readGuard, async (req, res) => {
        try {
            const data = await readData(key);
            
            // For schedule, ensure backward compatibility with rich text
            if (key === 'schedule' && Array.isArray(data)) {
                // Ensure each event has detailsHtml field
                const updatedData = data.map(event => {
                    // If detailsHtml doesn't exist but details array does, convert it
                    if (!event.detailsHtml && event.details && Array.isArray(event.details)) {
                        // Convert details array to HTML
                        let html = event.details.map(line => {
                            let trimmed = line.trim();
                            if (trimmed.startsWith('•')) {
                                return `<li>${trimmed.substring(1).trim()}</li>`;
                            }
                            return `<p>${line}</p>`;
                        }).join('');
                        
                        // Wrap in ul if all bullets
                        if (html.includes('<li>') && !html.includes('<p>')) {
                            html = `<ul>${html}</ul>`;
                        }
                        
                        event.detailsHtml = html || '<p></p>';
                    }
                    
                    // If detailsHtml doesn't exist at all, set default
                    if (!event.detailsHtml) {
                        event.detailsHtml = '<p></p>';
                    }
                    
                    return event;
                });
                
                return res.json(updatedData);
            }
            
            res.json(data);
        } catch (error) {
            console.error(`Error reading ${key}:`, error);
            res.status(500).json({ error: 'Internal server error' });
        }
    });

    router.post(`/${key}`, requireAdmin, async (req, res) => {
        try {
            // Log rich text saves for schedule
            if (key === 'schedule' && Array.isArray(req.body)) {
                console.log(`📝 Saving schedule with ${req.body.length} events (rich text enabled)`);
                
                // Validate that each event has detailsHtml
                req.body.forEach((event, index) => {
                    if (!event.detailsHtml && event.details) {
                        console.log(`⚠️ Event ${index} missing detailsHtml, converting from details array`);
                        // Convert details array to HTML
                        let html = event.details.map(line => {
                            let trimmed = line.trim();
                            if (trimmed.startsWith('•')) {
                                return `<li>${trimmed.substring(1).trim()}</li>`;
                            }
                            return `<p>${line}</p>`;
                        }).join('');
                        
                        if (html.includes('<li>') && !html.includes('<p>')) {
                            html = `<ul>${html}</ul>`;
                        }
                        
                        event.detailsHtml = html || '<p></p>';
                    }
                    
                    // Ensure detailsHtml always exists
                    if (!event.detailsHtml) {
                        event.detailsHtml = '<p></p>';
                    }
                });
            }
            
            await writeData(key, req.body);
            res.json({ success: true });
        } catch (error) {
            console.error(`Error writing ${key}:`, error);
            res.status(500).json({ error: 'Internal server error' });
        }
    });
});

// IMAGES API ROUTES
router.get('/images', async (req, res) => {
    try {
        const data = await readData('images');
        res.json(data);
    } catch (error) {
        console.error('Error reading images:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

router.post('/images', requireAdmin, async (req, res) => {
    try {
        await writeData('images', req.body);
        res.json({ success: true });
    } catch (error) {
        console.error('Error writing images:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

module.exports = router;
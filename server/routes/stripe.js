// server/routes/stripe.js
const express = require('express');
const router = express.Router();
const Stripe = require('stripe');
const stripe = Stripe(process.env.STRIPE_SECRET_KEY);
const { connectDB } = require('../../db');
const { priceCartItems, PricingError } = require('../utils/pricing');
const { normalizeBirthdate, birthdateError } = require('../utils/birthdate');
const { normalizeTee, allowedTeesForPlayer, teeNotAllowedMessage } = require('../utils/tee');

// Helper function to format name as "N. Name"
function formatShortName(fullName) {
    if (!fullName) return '';
    
    const nameParts = fullName.trim().split(' ');
    if (nameParts.length === 0) return '';
    
    if (nameParts.length === 1) {
        // Single name, return as-is
        return nameParts[0];
    }
    
    // Get first initial and last name
    const firstName = nameParts[0];
    const lastName = nameParts.slice(1).join(' '); // Handle multi-word last names
    
    return `${firstName.charAt(0)}. ${lastName}`;
}

// Price the cart for display on the cart page, using the same logic as
// checkout (including the board member price). Each item is priced on its own
// so one stale item doesn't hide prices for the rest; failed items are null.
router.post('/cart/price', async (req, res) => {
    try {
        const rawCartItems = req.body && req.body.cartItems;
        if (!Array.isArray(rawCartItems) || rawCartItems.length > 50) {
            return res.status(400).json({ error: 'Invalid cart' });
        }
        const db = await connectDB();
        const items = await Promise.all(rawCartItems.map(async (raw) => {
            try {
                const [priced] = await priceCartItems([raw], db);
                return {
                    price: priced.price,
                    boardPrice: priced.boardPriceApplied || 0,
                    boardPlayers: priced.boardPricePlayers || []
                };
            } catch (err) {
                if (err instanceof PricingError) return null;
                throw err;
            }
        }));
        res.json({ items });
    } catch (error) {
        console.error('Error pricing cart:', error);
        res.status(500).json({ error: 'Failed to price cart' });
    }
});

// Create checkout session
router.post('/create-checkout-session', async (req, res) => {
    try {
        const { cartItems: rawCartItems, customerEmail, customerName } = req.body;
        
        // Get DOMAIN from env and ensure it has a protocol
        let DOMAIN = process.env.FRONTEND_DOMAIN;
        
        console.log('Raw DOMAIN from env:', DOMAIN); // Debug logging
        
        if (!DOMAIN) {
            return res.status(500).json({ 
                error: 'Server configuration error: FRONTEND_DOMAIN is not set',
                message: 'Please set the FRONTEND_DOMAIN environment variable'
            });
        }
        
        // Clean and ensure proper protocol
        DOMAIN = DOMAIN.trim().replace(/\/$/, ''); // Remove trailing slash
        
        // Add protocol if missing
        if (!DOMAIN.startsWith('http://') && !DOMAIN.startsWith('https://')) {
            // For production, default to https
            const isProduction = process.env.NODE_ENV === 'production';
            const protocol = isProduction ? 'https://' : 'http://';
            DOMAIN = protocol + DOMAIN;
            console.log('Added protocol to DOMAIN:', DOMAIN);
        }
        
        console.log('Final DOMAIN for checkout:', DOMAIN);
        
        if (!Array.isArray(rawCartItems) || rawCartItems.length === 0) {
            return res.status(400).json({ error: 'Cart is empty' });
        }

        // Never trust prices from the browser: recompute from server-side data
        let cartItems;
        try {
            cartItems = await priceCartItems(rawCartItems, await connectDB());
        } catch (err) {
            if (err instanceof PricingError) {
                return res.status(400).json({ error: err.message });
            }
            throw err;
        }

        // New memberships need a valid birthdate (carts made before the
        // birthdate field existed are sent back to the cart to add one)
        for (const item of cartItems) {
            if (item.type !== 'membership' || item.name !== 'New Membership') continue;
            const form = item.form || {};
            const who = form.name ? ` for ${form.name}` : '';
            const problem = form.birthdate ? birthdateError(form.birthdate) : 'Birthdate is required';
            if (problem) {
                return res.status(400).json({
                    error: `${problem}${who}. Use Edit Details on the New Membership in your cart to fix it.`
                });
            }
        }

        // Each player's tee must suit their age (under 60: Blue; 60-69:
        // Blue/White; 70+, no birthdate saved, or not a member: any tee)
        for (const item of cartItems) {
            if (item.type !== 'tournament') continue;
            const form = item.form || {};
            const players = [form];
            const player2 = Array.isArray(form.additionalPlayers) ? form.additionalPlayers[0] : null;
            if (player2 && String(player2.name || '').trim()) players.push(player2);
            for (const player of players) {
                const tee = normalizeTee(player.tee);
                const allowed = await allowedTeesForPlayer(await connectDB(), player);
                if (!allowed.includes(tee)) {
                    return res.status(400).json({
                        error: `${teeNotAllowedMessage(tee, player.name)} Use Edit Details on ${item.name} in your cart to choose another tee.`
                    });
                }
            }
        }

        // Prepare line items for Stripe
        const lineItems = cartItems.map(item => {
            // Product name (shown on first line in Stripe)
            const productName = item.name;
            
            // Description (shown on second line in Stripe)
            let description = '';
            
            if (item.type === 'tournament') {
                const form = item.form || {};
                
                // Start building player list
                let playerList = [];
                
                // Main player (Player 1)
                if (form.name) {
                    const shortName = formatShortName(form.name);
                    let mainPlayerText = `1: ${shortName}`;
                    
                    if (form.ghin) mainPlayerText += `, ${form.ghin}`;
                    
                    mainPlayerText += `, ${normalizeTee(form.tee)} Tee`;
                    if (form.startingTime) mainPlayerText += `, ${form.startingTime}`;
                    
                    let addons = [];
                    if (form.sidePots) addons.push('+SP');
                    if (form.roulette) addons.push('+RL');
                    if (addons.length > 0) {
                        mainPlayerText += `, ${addons.join(', ')}`;
                    }
                    
                    playerList.push(mainPlayerText);
                }
                
                // Additional players
                if (form.additionalPlayers && form.additionalPlayers.length > 0) {
                    form.additionalPlayers.forEach((player, idx) => {
                        const playerName = player.name || '';
                        if (playerName) {
                            const shortPlayerName = formatShortName(playerName);
                            let formattedName = `${idx + 2}: ${shortPlayerName}`;
                            
                            if (player.ghin) formattedName += `, ${player.ghin}`;
                            if (idx === 0) formattedName += `, ${normalizeTee(player.tee)} Tee`;
                            
                            // Add sidepot indicator for Player 2
                            if (idx === 0 && player.sidePots) {
                                formattedName += `, +SP`;
                            }
                            if (idx === 0 && player.roulette) {
                                formattedName += `, +RL`;
                            }
                            
                            playerList.push(formattedName);
                        }
                    });
                }
                
                if (playerList.length > 0) {
                    description = playerList.join('. ') + '.';
                }
                
                // Show the board member price on the Stripe line item
                // e.g. "Board member price $100.00 (Player 1, Player 2)."
                if (item.boardPriceApplied > 0) {
                    const who = (item.boardPricePlayers || []).map(n => `Player ${n}`).join(', ');
                    description = `${description} Board member price $${item.boardPriceApplied.toFixed(2)}${who ? ` (${who})` : ''}.`.trim();
                }
                
            } else if (item.type === 'membership') {
                const form = item.form || {};
                if (form.name) {
                    const shortName = formatShortName(form.name);
                    description = shortName;
                    
                    if (form.email) description += `, ${form.email}`;
                    if (form.phone) description += `, ${form.phone}`;
                    if (form.ghin) description += `, GHIN: ${form.ghin}`;
                }
            }

            return {
                price_data: {
                    currency: 'usd',
                    product_data: {
                        name: productName,
                        description: description || 'Player details',
                    },
                    unit_amount: Math.round(item.price * 100),
                },
                quantity: 1,
            };
        });

        // Prepare metadata
        const metadata = {
            customerName: customerName || '',
            customerEmail: customerEmail || '',
            itemsCount: cartItems.length.toString(),
            timestamp: new Date().toISOString(),
        };

        // Store item data - MINIMAL VERSION to stay under 500 chars
        cartItems.forEach((item, index) => {
            if (item.type === 'tournament') {
                const form = item.form || {};
                
                // Create minimal main player object
                const mainPlayer = {
                    name: form.name || '',
                    email: form.email || '',
                    phone: form.phone || '',
                    ghin: form.ghin || '',
                    startingTime: form.startingTime || '',
                    tee: normalizeTee(form.tee),
                    sidePots: (form.sidePots || false).toString(),
                    roulette: (form.roulette || false).toString()
                };
                
                // Create minimal additional players array - FIXED to include sidePots for Player 2
                const additionalPlayers = [];
                if (form.additionalPlayers && form.additionalPlayers.length > 0) {
                    form.additionalPlayers.forEach((player, playerIndex) => {
                        // Player data with sidePots included (only for Player 2)
                        const playerData = {
                            name: player.name || '',
                            email: player.email || '',
                            phone: player.phone || '',
                            ghin: player.ghin || ''
                        };
                        
                        // Only include sidePots and tee for Player 2 (index 0)
                        if (playerIndex === 0) {
                            playerData.sidePots = (player.sidePots || false).toString();
                            playerData.roulette = (player.roulette === true || player.roulette === 'true').toString();
                            playerData.tee = normalizeTee(player.tee);
                        }
                        
                        additionalPlayers.push(playerData);
                    });
                }
                
                // Store only essential data
                metadata[`item_${index}_type`] = 'tournament';
                metadata[`item_${index}_name`] = item.name;
                metadata[`item_${index}_price`] = item.price.toString();
                metadata[`item_${index}_basePrice`] = (item.basePrice || 0).toString();
                if (item.boardPriceApplied > 0) {
                    metadata[`item_${index}_boardPrice`] = item.boardPriceApplied.toString();
                    // Which players paid the board price, e.g. "1,2"
                    metadata[`item_${index}_boardPlayers`] = (item.boardPricePlayers || []).join(',');
                }
                metadata[`item_${index}_tournamentId`] = item.tournamentId || '';
                
                // Store minimal main player as string
                metadata[`item_${index}_mp`] = JSON.stringify(mainPlayer);
                
                // Store additional players only if they exist
                if (additionalPlayers.length > 0) {
                    metadata[`item_${index}_ap`] = JSON.stringify(additionalPlayers);
                }
                
                // Store notes
                metadata[`item_${index}_notes`] = form.notes || '';
                
            } else if (item.type === 'membership') {
                const form = item.form || {};
                
                // Minimal member data
                const member = {
                    name: form.name || '',
                    email: form.email || '',
                    phone: form.phone || '',
                    ghin: form.ghin || ''
                };
                if (item.name === 'New Membership') {
                    member.birthdate = normalizeBirthdate(form.birthdate);
                }
                
                metadata[`item_${index}_type`] = 'membership';
                metadata[`item_${index}_name`] = item.name;
                metadata[`item_${index}_price`] = item.price.toString();
                metadata[`item_${index}_m`] = JSON.stringify(member);
            }
        });

        // Create Stripe checkout session
        const session = await stripe.checkout.sessions.create({
            payment_method_types: ['card'],
            line_items: lineItems,
            mode: 'payment',
            success_url: `${DOMAIN}/success?session_id={CHECKOUT_SESSION_ID}`,
            cancel_url: `${DOMAIN}/cart`,
            customer_email: customerEmail || undefined,
            metadata: metadata,
            billing_address_collection: 'required',
            shipping_address_collection: {
                allowed_countries: ['US'],
            },
        });

        res.json({ sessionId: session.id, url: session.url });
    } catch (error) {
        console.error('Error creating checkout session:', error);
        res.status(500).json({ error: error.message });
    }
});

// Get session details for success page
router.get('/checkout-session/:sessionId', async (req, res) => {
    try {
        const session = await stripe.checkout.sessions.retrieve(req.params.sessionId, {
            expand: ['line_items']
        });
        
        // Parse and organize metadata
        const formattedMetadata = {
            customerName: session.metadata.customerName || '',
            customerEmail: session.metadata.customerEmail || '',
            itemsCount: session.metadata.itemsCount || '0',
            timestamp: session.metadata.timestamp || '',
            items: []
        };
        
        // Parse structured metadata
        const items = [];
        const itemCount = parseInt(session.metadata.itemsCount || '0');
        
        for (let i = 0; i < itemCount; i++) {
            const itemKey = `item_${i}`;
            
            if (session.metadata[`item_${i}_type`]) {
                const item = {
                    type: session.metadata[`item_${i}_type`],
                    name: session.metadata[`item_${i}_name`] || '',
                    price: session.metadata[`item_${i}_price`] || '0',
                    basePrice: session.metadata[`item_${i}_basePrice`] || '0',
                    boardPrice: session.metadata[`item_${i}_boardPrice`] || '0',
                    tournamentId: session.metadata[`item_${i}_tournamentId`] || ''
                };
                
                // Parse JSON strings for player/member data
                if (item.type === 'tournament') {
                    try {
                        if (session.metadata[`item_${i}_mp`]) {
                            item.mainPlayer = JSON.parse(session.metadata[`item_${i}_mp`]);
                        }
                        if (session.metadata[`item_${i}_ap`]) {
                            item.additionalPlayers = JSON.parse(session.metadata[`item_${i}_ap`]);
                        }
                        item.notes = session.metadata[`item_${i}_notes`] || '';
                    } catch (e) {
                        console.error('Error parsing player data:', e);
                    }
                } else if (item.type === 'membership') {
                    try {
                        if (session.metadata[`item_${i}_m`]) {
                            item.member = JSON.parse(session.metadata[`item_${i}_m`]);
                        }
                    } catch (e) {
                        console.error('Error parsing member data:', e);
                    }
                }
                
                items.push(item);
            }
        }
        
        formattedMetadata.items = items;
        
        res.json({
            id: session.id,
            amount_total: session.amount_total,
            customer_email: session.customer_email,
            payment_status: session.payment_status,
            created: new Date(session.created * 1000).toISOString(),
            line_items: session.line_items?.data || [],
            metadata: formattedMetadata
        });
    } catch (error) {
        console.error('Error retrieving session:', error);
        res.status(500).json({ error: error.message });
    }
});

module.exports = router;
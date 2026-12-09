// server/utils/pricing.js
// Server-side price calculation. The browser shows prices, but the amount
// charged is always recomputed here from the database / fixed product list,
// so a tampered cart cannot change what Stripe charges.

// Keep in sync with public/js/product.js and public/js/new-member-modal.js
const MEMBERSHIP_PRODUCTS = {
    'membership-renewal': { name: 'Membership Renewal', price: 89.00 },
    'new-membership': { name: 'New Membership', price: 109.00 }
};

const CART_OPTION_PRICE = 9.00;
const MAX_ADDITIONAL_PLAYERS = 1; // Player 2 only
const DEFAULT_SIDE_POT_PRICE = 25;
const DEFAULT_ROULETTE_PRICE = 30;

class PricingError extends Error {}

function toNumber(value, fallback) {
    const n = parseFloat(value);
    return Number.isFinite(n) ? n : fallback;
}

function isChecked(value) {
    return value === true || value === 'true';
}

function priceMembership(item) {
    let product = MEMBERSHIP_PRODUCTS[item.productId];
    if (!product) {
        // Older carts may lack productId; match on the product name instead
        product = Object.values(MEMBERSHIP_PRODUCTS).find(p => p.name === item.name);
    }
    if (!product) {
        throw new PricingError('Unknown membership product');
    }
    return { name: product.name, price: product.price, basePrice: product.price };
}

function priceTournament(item, tournament) {
    if (!tournament) {
        throw new PricingError('Tournament not found');
    }

    const form = item.form || {};
    const basePrice = toNumber(tournament.price, NaN);
    if (!Number.isFinite(basePrice) || basePrice < 0) {
        throw new PricingError(`Tournament "${tournament.title || tournament.id}" has no valid price`);
    }

    const sidePotPrice = toNumber(tournament.sidePot, DEFAULT_SIDE_POT_PRICE);
    const roulettePrice = toNumber(tournament.roulette, DEFAULT_ROULETTE_PRICE);
    const sidePotEnabled = tournament.sidePotOption !== false;
    const rouletteEnabled = tournament.rouletteOption !== false;

    let total = basePrice;

    if (sidePotEnabled && isChecked(form.sidePots)) total += sidePotPrice;
    if (rouletteEnabled && isChecked(form.roulette)) total += roulettePrice;
    if (tournament.cartOption === true && form.cartOption === 'Cart') total += CART_OPTION_PRICE;

    // Only Player 2 is allowed; extra players (e.g. from an old saved cart)
    // are dropped so they are neither charged nor registered
    const additionalPlayers = Array.isArray(form.additionalPlayers)
        ? form.additionalPlayers.slice(0, MAX_ADDITIONAL_PLAYERS)
        : [];

    additionalPlayers.forEach((player, idx) => {
        if (!player || !String(player.name || '').trim()) return;
        if (idx === 0 && sidePotEnabled && isChecked(player.sidePots)) total += sidePotPrice;
        if (isChecked(player.payForPlayer)) total += basePrice;
    });

    return {
        name: tournament.title || item.name,
        price: Math.round(total * 100) / 100,
        basePrice,
        form: { ...form, additionalPlayers }
    };
}

/**
 * Returns a copy of each cart item with name/price/basePrice set from
 * server-side data. Throws PricingError for anything that can't be priced.
 */
async function priceCartItems(cartItems, db) {
    const tournamentIds = [...new Set(
        cartItems
            .filter(i => i && i.type === 'tournament')
            .map(i => String(i.tournamentId || ''))
    )];

    const tournaments = tournamentIds.length
        ? await db.collection('tournaments').find({ id: { $in: tournamentIds } }).toArray()
        : [];
    const byId = new Map(tournaments.map(t => [t.id, t]));

    return cartItems.map(item => {
        if (!item || typeof item !== 'object') {
            throw new PricingError('Invalid cart item');
        }
        let priced;
        if (item.type === 'tournament') {
            priced = priceTournament(item, byId.get(String(item.tournamentId || '')));
        } else if (item.type === 'membership') {
            priced = priceMembership(item);
        } else {
            throw new PricingError('Unknown cart item type');
        }
        return { ...item, ...priced };
    });
}

module.exports = { priceCartItems, PricingError, MEMBERSHIP_PRODUCTS };

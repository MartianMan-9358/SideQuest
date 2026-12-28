"use strict";

/**
 * bbegShield.js — Phase 3 rotating 8-sector annular shield (standalone).
 *
 * Design:
 *  - Anchored at the exact arena center (800, 450); NOT an NPC.
 *  - Rotates at BASE_ROT_SPEED rad/s; direction flips on every damaging BBEG hit.
 *  - 4 corner switches map to BBEGBits; each held switch disables a pair of
 *    opposite sectors (cumulative XOR). Effect persists 3s after stepping off.
 *  - State reconstructs deterministically on every client from the boss's
 *    pose extras (aa/ad) + BBEGBits — zero per-frame traffic, no RTDB node.
 */

const BBEG_SHIELD = {
    INNER_RADIUS:  1.1 * TILE_SIZE,//1.3125 * TILE_SIZE, // 84px  — open interior, also body proximity edge
    OUTER_RADIUS:  1.4 * TILE_SIZE, //1.75 * TILE_SIZE,   // 112px — ring wall, contact/pushout radius
    SECTOR_COUNT:  8,
    SECTOR_RADIANS: TAU / 8,          // PI / 4
    BASE_ROT_SPEED: TAU / 2,          // rad per second
    BASE_BIT_VALUE: 255,              // 0b11111111 — all 8 sectors blocking
    SWITCH_HOLD_SECONDS: 3.0,         // solo fallback: seconds a switch stays ON after stepping off
    SWITCH_HOLD_BY_PLAYERS: {
        1: 3.0,
        2: 1.25,
        3: 0.75,
        4: 0.25
    }
};

function getBBEGSwitchHoldSeconds() {
    const rawCount = (typeof getSessionPlayerCount === 'function') ? getSessionPlayerCount() : 1;
    const count = Math.max(1, Math.min(4, rawCount | 0));
    return BBEG_SHIELD.SWITCH_HOLD_BY_PLAYERS[count] ?? BBEG_SHIELD.SWITCH_HOLD_SECONDS;
}


// Sector palette: pairs (0,4)=green, (1,5)=magenta, (2,6)=cyan, (3,7)=yellow
// Sector palette: pairs (0,4)=green, (1,5)=magenta, (2,6)=cyan, (3,7)=yellow
const BBEG_SECTOR_PALETTE_KEYS = ['BBEG_GRN', 'BBEG_MAG', 'BBEG_CYN', 'BBEG_YEL'];


// Switch sid (1..4) -> 8-bit sector mask it disables: 17, 34, 68, 136
function bbegSwitchClearMask(sid) {
    return 17 << (sid - 1);
}

// BBEGBits (synced by net02 occupancy pipeline) -> current blocking mask
function bbegSectorMaskFromBits(bits) {
    let clear = 0;
    for (let sid = 1; sid <= 4; sid++) {
        if (bits & (1 << (sid - 1))) clear |= bbegSwitchClearMask(sid);
    }
    return BBEG_SHIELD.BASE_BIT_VALUE ^ clear;
}

class BBEGShield {
    constructor(boss, roomObj) {
        this.boss = boss;
        this.roomId = (roomObj && roomObj.roomId) ? roomObj.roomId : boss.roomId;
        this.roomObjRef = roomObj || null;

        // Rotation anchor — deterministically reconstructable by every client
        this.anchorAngle = 0;
        this.anchorTs = serverNow();
        this.rotDir = 1;
        this._pausedAngle = null;
        this._seenAa = undefined;
        this._seenAd = undefined;
        this.dead = false;
    }

    getCenter() {
        return this.boss ? { x: this.boss.x, y: this.boss.y } : { x: 0, y: 0 };
    }

    getShieldRotation(now = serverNow()) {
        if (GameState.isGlobalPaused) {
            if (this._pausedAngle === null) {
                const elapsedSec = Math.max(0, (now - this.anchorTs) / 1000);
                this._pausedAngle = normalizeAngle(this.anchorAngle + this.rotDir * BBEG_SHIELD.BASE_ROT_SPEED * elapsedSec);
            }
            return this._pausedAngle;
        }
        if (this._pausedAngle !== null) {
            this.anchorAngle = this._pausedAngle;
            this.anchorTs = now;
            this._pausedAngle = null;
        }
        const elapsedSec = Math.max(0, (now - this.anchorTs) / 1000);
        return normalizeAngle(this.anchorAngle + this.rotDir * BBEG_SHIELD.BASE_ROT_SPEED * elapsedSec);
    }

    getBlockingSectorMask() {
        return bbegSectorMaskFromBits(BBEGBits.get());
    }

    applyAnchor(aa, ad, ts) {
        if (typeof aa !== 'number' || typeof ad !== 'number') return;
        if (aa === this._seenAa && ad === this._seenAd) return;
        this._seenAa = aa;
        this._seenAd = ad;
        this.anchorAngle = aa;
        this.rotDir = ad;
        this.anchorTs = (typeof ts === 'number') ? ts : serverNow();
        this._pausedAngle = null;
    }

    flipRotation() {
        const now = serverNow();
        this.anchorAngle = this.getShieldRotation(now);
        this.rotDir *= -1;
        this.anchorTs = now;
        this._pausedAngle = null;
        if (this.boss && typeof publishNpcDescriptor === 'function') {
            publishNpcDescriptor(this.boss, this.roomId);
        }
    }

    isDead() {
        return this.dead || !this.boss ||
               this.boss.aiState === 'dead' || this.boss.active !== true;
    }

    remove() {
        this.dead = true;
        this.boss = null;
        if (this.roomObjRef && this.roomObjRef.bbegShield === this) {
            this.roomObjRef.bbegShield = null;
        }
    }

    draw() {
        drawBBEGShield(this);
    }
}

function drawBBEGShield(shield) {
    if (!shield || shield.isDead()) return;
    const mask = shield.getBlockingSectorMask();
    const rot = shield.getShieldRotation();
    const half = BBEG_SHIELD.SECTOR_RADIANS / 2;
    const c = shield.getCenter();
    const ageSec = serverNow() / 1000;

    for (let s = 0; s < BBEG_SHIELD.SECTOR_COUNT; s++) {
        const isActive = (mask & (1 << s)) !== 0;
        const center = normalizeAngle(rot + (s + 0.5) * BBEG_SHIELD.SECTOR_RADIANS);
        const start = center - half;
        const end = center + half;

        if (isActive) {
            const palette = SHIELD_PALETTES[BBEG_SECTOR_PALETTE_KEYS[s % 4]];
            drawAnnularShieldVisual(
                c.x, c.y,
                BBEG_SHIELD.INNER_RADIUS, BBEG_SHIELD.OUTER_RADIUS,
                start, end,
                palette, ageSec, 1.0, false
            );
        } else {
            // Disabled sector: clear interior with white outline (still permeable in engine.js)
            ctx.save();
            traceAnnularSectorPath(c.x, c.y, BBEG_SHIELD.INNER_RADIUS, BBEG_SHIELD.OUTER_RADIUS, start, end);
            ctx.globalAlpha = 0.75;
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 1.5;
            ctx.stroke();
            ctx.restore();
        }
    }
}



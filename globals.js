//globals.js
"use strict";

let testPzl_1 = 'W04H04[020](004)s15-2g00-1:26647CF0266AAFF31ABEEAB30DCFCAA3'
let testPzl_2 = 'W04H05[025](004)s19-1g00-2:199CE890299DFAB11EF57BA32DE767720EC64653'
//let testPzl_3 = 'W05H05[026](006)s24-1g00-2:1DE47458903DEABB95613BB65FD9923BA75DD9910FCEC98DD1'
let testPzl_3 = 'W06H04[022](040)s23-2g00-1:3AB8ACFCDCE027577EFBA5722EE55FDBA653064A8DCDCAA1'
//'W05H05[026](006)s24-2g00-1:3AA46CD8901B967AA9A12DF55BB6523667799B910FC64FC9A1'//



const DEBUG_MODE = false;//<-Change to false before deploying
//const DEBUG_LOCKS = true//<- (SHD) delete if never called

// Canvas & Viewport Constants
const CV_WIDTH = 1600;
const CV_HEIGHT = 900;
const TILE_SIZE = 64;
const TILE_COUNT = 14;
const ROOM_WARP_TILES = 11.75; // Player doorway cross-room shift in tiles

// Viewport Layout (Triple-sidebar setup)
const OFFSET_PLAY_X = 352;    // ← Start of play area
const OFFSET_PLAY_Y = 2;
const PLAY_WIDTH = 896;       // 14 × 64 tiles
const PLAY_HEIGHT = 896;

const OFFSET_HUD_X = 1248;    // ← Start of HUD (352 + 896)
const OFFSET_HUD_Y = 2;
const HUD_WIDTH = 352;
const HUD_HEIGHT = 896;

const OFFSET_AUTOMAP_X = 0;   // ← Start of left sidebar
const OFFSET_AUTOMAP_Y = 2;
const OFFSET_AUTOMAP_WIDTH = 352;
const OFFSET_AUTOMAP_HEIGHT = 896;

//Direction constants
const DIR_N = 0
const DIR_E = 1
const DIR_S = 2
const DIR_W = 3
const OPP_DIR = [2, 3, 0, 1]




// Phase Enum
const PHASE = {
    LOBBY: 0,
    EXPLORATION: 1,
    STATE_PUZZLE: 2,
    BOSS: 3,
    GALLERY: 4,
    NONE: 99    
};

// Movement Configuration
const MOVEMENT = {
    SPEED: 512,//256,           // Pixels per second
    ACCELERATION: 0,      // Instant movement (set >0 for smooth acceleration)
    FRICTION: 0           // No friction (set >0 for coasting)
};

// Fountain Regeneration Rates (HP/MP per second)
const FOUNTAIN_HEAL_RATE_HP_PER_SEC = 5;
const FOUNTAIN_REGEN_MP_RATE_PER_SEC = 5;


// Mutable Game State (these get reset each phase)
const GameState = {
    phase: PHASE.NONE, //<- (SHD) should I set this to LOBBY
    nextPendingPhase: null,
    currentRoomIndex: 0,
    currentParsedPuzzle: null,
    roomObjArr: [],
    player: null,
    playerArr: [],
    isGlobalPaused: false,
    inputAllowed: true
};





let visitedRooms = {};//(SHD) - for the automap

let playerCountDEBUG = 1 //(SHD) replaced with actual GameState.playerArr.length after coding to poplulate it.

// Input State
// Input State
const InputState = {
    keys: {},
    mouse: {
        x: 0,
        y: 0,
        leftDown: false,
        justClicked: false,
        justReleased: false,
        mouseDownAt: 0,
        mouseIsHeld: false
    },
    getChargeMode(now) {
        if (!this.mouse.mouseIsHeld) return CHARGE_MODE.NONE;
        const held = now - this.mouse.mouseDownAt;
        if (held >= CHARGE.SPARK_AT_MS) return CHARGE_MODE.SPARK;
        if (held >= CHARGE.RING_AT_MS)  return CHARGE_MODE.RING;
        return CHARGE_MODE.CHARGING;
    },
    clearClickEdges() {
        this.mouse.justClicked = false;
        this.mouse.justReleased = false;
    },
    cancelMouseHold() {
        this.mouse.mouseIsHeld = false;
        this.mouse.mouseDownAt = 0;
        this.clearClickEdges();
    }
};


// ==============================================================================
// BITFIELD FACTORY & INSTANCES (Part 1.3)
// ==============================================================================
function createBitfield(name, { min = 0, max = 15 } = {}) {
    let raw = 0;
    return {
        name,
        setRaw(val) {
            if (typeof val !== 'number' || !Number.isInteger(val) ||
                val < min || val > max) {
                console.warn(`[${name}] Rejected invalid raw value:`, val);
                return false;
            }
            raw = val;
            return true;
        },
        setBit(id, on) {
            const bit = Math.pow(2, id - 1);
            raw = on ? (raw | bit) : (raw & ~bit);
        },
        get()     { return raw; },
        isOn(id)  { return (raw & Math.pow(2, id - 1)) !== 0; },
        toArray() { return [1, 2, 3, 4].map(id => this.isOn(id)); },
        reset()   { raw = 0; }
    };
}

const SwitchBits    = createBitfield('SwitchBits');
const GlyphBits     = createBitfield('GlyphBits');
const MapButtonBits = createBitfield('MapButtonBits');
const BBEGBits      = createBitfield('BBEGBits');

// Per-shape Phase 2 discovery state (index 1..4: triangle, diamond, star, circle)
// 0 = none, 1 = lock found, 2 = key found, 3 = both found, 4 = unlocked
const Phase2Found = [0, 0, 0, 0, 0];

function resetPhase2Found() {
    Phase2Found.fill(0);
}



// Player conditions encoded
const CONDITION_BITS = {
    BLIND:     1 << 0, // 1
    PETRIFIED: 1 << 1, // 2
    TRAPPED:   1 << 2, // 4
    VERTIGO:   1 << 3, // 8
    EXHAUSTED: 1 << 4, // 16
    FROZEN:    1 << 5, // 32
    CHARGING:  1 << 6, // 64
    CHARGED:   1 << 7,  // 128
    DYING:     1 << 8,  // 256
    SILENCED:  1 << 9   // 512
};


// --- Switch Bits Public Wrappers ---
function setSwitchBit(sid, on) { SwitchBits.setBit(sid, on); }
function getSwitchArr()        { return SwitchBits.toArray(); }
function isSwitchOn(sid)       { return SwitchBits.isOn(sid); }

// --- Glyph Bits Public Wrappers ---
function setGlyphBit(lid)      { GlyphBits.setBit(lid, true); }
function getGlyphArr()         { return GlyphBits.toArray(); }
function isGlyphOn(lid)        { return GlyphBits.isOn(lid); }

// --- Map Button Bits Public Wrappers ---
function setMapButtonBit(mapId, on) { MapButtonBits.setBit(mapId, on); }
function getMapButtonArr()          { return MapButtonBits.toArray(); }
function isMapButtonOn(mapId)       { return MapButtonBits.isOn(mapId); }

// --- BBEG Switch Bits Public Wrappers ---
function setBBEGSwitchBit(sid, on) { BBEGBits.setBit(sid, on); }
function getBBEGSwitchArr()        { return BBEGBits.toArray(); }
function isBBEGSwitchOn(sid)       { return BBEGBits.isOn(sid); }




// ==============================================================================
// CHARGE & PROJECTILE VARIANT CONFIGURATION
// ==============================================================================
const CHARGE_MODE = {
    NONE: 0,
    CHARGING: 1,
    RING: 2,
    SPARK: 3
};

const CHARGE = {
    RING_AT_MS: 1000,          // 1.0s hold -> shield ring visual
    SPARK_AT_MS: 2000,         // 2.0s hold -> charged shot spark visual
    RING_RADIUS_MULT: 1.1
};

// ==============================================================================
// PROJECTILE STYLE SYSTEM
// ==============================================================================
const PSTYLE = {
    ORB:      0,   // existing standard shot
    CHARGED:  1,   // existing charged shot
    TRAP:     2,   // existing trap volley
    FIREBALL: 3,
    LASER:    4,
    VOID:     5,
    ICE:      6,
    ARROW:    7,
    SAWBLADE: 8,
    VOID_GRN: 9,
    VOID_MAG: 10,
    VOID_CYN: 11,
    VOID_YEL: 12,
    BUBBLE:   13,
    STAR_RADIANT:  14,   // Fat 5-point star with radiating rainbow
    STAR_TRAIL:    15    // Large 5-point star with trailing rainbow
};


// trail: 'dot' | 'ribbon' | 'spark' | 'none'
// pulse: glow strength (0 = off, e.g. 0.2 subtle, 0.4 dramatic)
// rotation: 'facing' | 'spin' | 'none'
const PROJECTILE_STYLES = {
    [PSTYLE.ORB]:      { name: 'orb',      trail: 'dot',    trailColor: 'rgba(0, 140, 255, 0.75)', pulse: 0.15, rotation: 'none',   scale: 1.4, glow: 12, glowColor: '#00ddff' },
    [PSTYLE.CHARGED]:  { name: 'charged',  trail: 'ribbon', trailColor: 'rgba(0, 160, 255, 0.85)', pulse: 0.3,  rotation: 'facing', scale: 1.2, glow: 20, glowColor: '#00ddff' },
    [PSTYLE.TRAP]:     { name: 'trap',     trail: 'none',   trailColor: null,                      pulse: 0,    rotation: 'none',   scale: 1.0, glow: 0,  glowColor: null      },
    [PSTYLE.FIREBALL]: { name: 'fireball', trail: 'ribbon', trailColor: 'rgba(255, 85, 0, 0.85)',  pulse: 0.2,  rotation: 'facing', scale: 1.3, glow: 16, glowColor: '#ff6600' },
    [PSTYLE.LASER]:    { name: 'laser',    trail: 'ribbon', trailColor: 'rgba(210, 0, 230, 0.85)', pulse: 0.2,  rotation: 'facing', scale: 1.2, glow: 12, glowColor: '#ff00ff' },
    [PSTYLE.VOID]:     { name: 'void',     trail: 'spark',  trailColor: 'rgba(130, 20, 220, 0.9)', pulse: 0.4,  rotation: 'facing', scale: 1.2, glow: 22, glowColor: '#bc4fff' },
    [PSTYLE.ICE]:      { name: 'ice',      trail: 'ribbon', trailColor: 'rgba(0, 175, 230, 0.8)',  pulse: 0,    rotation: 'facing', scale: 1.4, glow: 10, glowColor: '#80e5ff' },
    [PSTYLE.ARROW]:    { name: 'arrow',    trail: 'ribbon', trailColor: 'rgba(40, 40, 50, 0.7)',   pulse: 0,    rotation: 'facing', scale: 1.5, glow: 0,  glowColor: null      },
    //[PSTYLE.SAWBLADE]: { name: 'sawblade', trail: 'ribbon', trailColor: 'rgba(50, 50, 60, 0.75)',  pulse: 0,    rotation: 'spin',   scale: 1.4, glow: 0,  glowColor: null      }
    [PSTYLE.SAWBLADE]: { name: 'sawblade', trail: 'none',   trailColor: null,                        pulse: 0,    rotation: 'spin',   scale: 1.4, glow: 0,  glowColor: null      },
    [PSTYLE.VOID_GRN]: { name: 'void_grn', trail: 'spark',  trailColor: 'rgba(57, 211, 83, 0.9)',    pulse: 0.4,  rotation: 'facing', scale: 1.2, glow: 22, glowColor: '#39d353' },
    [PSTYLE.VOID_MAG]: { name: 'void_mag', trail: 'spark',  trailColor: 'rgba(225, 77, 218, 0.9)',   pulse: 0.4,  rotation: 'facing', scale: 1.2, glow: 22, glowColor: '#e14dda' },
    [PSTYLE.VOID_CYN]: { name: 'void_cyn', trail: 'spark',  trailColor: 'rgba(49, 200, 232, 0.9)',   pulse: 0.4,  rotation: 'facing', scale: 1.2, glow: 22, glowColor: '#31c8e8' },
    [PSTYLE.VOID_YEL]: { name: 'void_yel', trail: 'spark',  trailColor: 'rgba(232, 212, 49, 0.9)',   pulse: 0.4,  rotation: 'facing', scale: 1.2, glow: 22, glowColor: '#e8d431' },
    [PSTYLE.BUBBLE]:   { name: 'bubble',   trail: 'none',   trailColor: null,                        pulse: 0,    rotation: 'none',   scale: 1.0, glow: 0,  glowColor: null      },
    [PSTYLE.STAR_RADIANT]: { name: 'star_radiant', trail: 'none',    trailColor: null, pulse: 0, rotation: 'spin', scale: 1.0, glow: 18, glowColor: '#ffffff' },
    [PSTYLE.STAR_TRAIL]:   { name: 'star_trail',   trail: 'rainbow', trailColor: null, pulse: 0, rotation: 'spin', scale: 1.0, glow: 14, glowColor: '#ffdd44' }
};




// ==============================================================================
// PROJECTILE VARIANTS (extended)
// ==============================================================================
const PROJECTILE_VARIANTS = {
    standard:      { speed: 600,  damage: 10, radius: 5,  maxLifetime: 3.0, kbPower: 220, projectileStyle: PSTYLE.ORB       },
    charged:       { speed: 1320, damage: 30, radius: 14, maxLifetime: 3.0, kbPower: 480, projectileStyle: PSTYLE.CHARGED   },
    trap:          { speed: 420,  damage: 10, radius: 8,  maxLifetime: 2.5, kbPower: 220, projectileStyle: PSTYLE.SAWBLADE  },
    fireball:      { speed: 500,  damage: 12, radius: 9,  maxLifetime: 3.0, kbPower: 260, projectileStyle: PSTYLE.FIREBALL  },
    laser:         { speed: 1000, damage: 8,  radius: 4,  maxLifetime: 2.0, kbPower: 140, projectileStyle: PSTYLE.LASER     },
    laserBlind:    { speed: 1000, damage: 8,  radius: 4,  maxLifetime: 2.0, kbPower: 140, projectileStyle: PSTYLE.LASER, blindSec: 3.5 },
    void:          { speed: 700,  damage: 15, radius: 10, maxLifetime: 3.0, kbPower: 380, projectileStyle: PSTYLE.VOID      },
    voidBBEG:      { speed: 700,  damage: 15, radius: 10, maxLifetime: 3.0, kbPower: 380, projectileStyle: PSTYLE.VOID,     blindSec: 5.0     },
    voidMinionGrn: { speed: 700,  damage: 15, radius: 10, maxLifetime: 3.0, kbPower: 380, projectileStyle: PSTYLE.VOID_GRN, exhaustSec: 5.0   },
    voidMinionMag: { speed: 700,  damage: 15, radius: 10, maxLifetime: 3.0, kbPower: 380, projectileStyle: PSTYLE.VOID_MAG, vertigoSec: 5.0   },
    voidMinionCyn: { speed: 700,  damage: 15, radius: 10, maxLifetime: 3.0, kbPower: 380, projectileStyle: PSTYLE.VOID_CYN, frozenSec: 5.0    },
    //voidMinionYel: { speed: 700,  damage: 15, radius: 10, maxLifetime: 3.0, kbPower: 380, projectileStyle: PSTYLE.VOID_YEL, petrifiedSec: 5.0 },
    voidMinionYel: { speed: 700,  damage: 15, radius: 10, maxLifetime: 3.0, kbPower: 380, projectileStyle: PSTYLE.VOID_YEL, trappedSec: 10.0 },
    ice:           { speed: 650,  damage: 8,  radius: 7,  maxLifetime: 3.0, kbPower: 200, projectileStyle: PSTYLE.ICE       },
    arrow:         { speed: 900,  damage: 10, radius: 5,  maxLifetime: 2.5, kbPower: 180, projectileStyle: PSTYLE.ARROW     },
    sawblade:      { speed: 750,  damage: 14, radius: 9,  maxLifetime: 4.0, kbPower: 320, projectileStyle: PSTYLE.SAWBLADE  },
    grotesque:     { speed: 480, damage: 12, radius: 7,  maxLifetime: 2.5, kbPower: 220, projectileStyle: PSTYLE.FIREBALL  },
    bubble:        { speed: 400, damage: 5,  radius: 24, maxLifetime: 6.0, kbPower: 0,   projectileStyle: PSTYLE.BUBBLE, trappedSec: 15.0 },
    starRadiant: { speed: 600,  damage: 20, radius: 5,  maxLifetime: 3.0, kbPower: 220, projectileStyle: PSTYLE.STAR_RADIANT },
    starTrail:   { speed: 1320, damage: 60, radius: 14, maxLifetime: 3.0, kbPower: 480, projectileStyle: PSTYLE.STAR_TRAIL   },
};


const CHARGED_COOLDOWN_SECONDS = 1.25; // D5: independent charged shot cooldown

const TRAP = {
    SPREAD_COUNT: 48,
    BUBBLE_SPREAD_COUNT: 16,
    SPREAD_SPEED: 420   // kept in sync with PROJECTILE_VARIANTS.trap.speed
};

const BUBBLE = {
    SPEED_MULT: 0.5,          // 0.5 * MOVEMENT.SPEED (256 px/s)
    SPIN_RATE: Math.PI / 2    // 0.25 TAU rad/s (TAU is defined later in math.js)
};




const SHIELD = {
    DURATION_SECONDS: 10.0,          // tune: how long a deployed shield lives
    OUTER_RADIUS: 64,                // tune: playtest reach vs. projectile speed
    INNER_RADIUS: 38,                // keep synced with player.radius(32) + spwnOffSet(2)
    ARC_RADIANS: Math.PI / 2,        // facing sector width
    REPLACEMENT_FLASH_SECONDS: 0.35  // redeploy FX (child_changed distinction)
};


const SHIELD_PALETTES = {
    Bayul:  { inner: "rgba(255, 155, 245, 0.58)", outer: "rgba(145, 20, 185, 0.30)", border: "#a814c8", wave: "rgba(255, 140, 240, 0.55)" }, // High-Contrast Magenta-Violet
    Fenix:  { inner: "rgba(180, 255, 235, 0.55)", outer: "rgba(0, 150, 115, 0.25)",  border: "#009673", wave: "rgba(160, 255, 225, 0.55)" }, // Green / Turquoise
    Furn:   { inner: "rgba(255, 240, 165, 0.55)", outer: "rgba(190, 125, 0, 0.25)",  border: "#be7d00", wave: "rgba(255, 235, 145, 0.55)" }, // Gold
    SixBit: { inner: "rgba(140, 240, 255, 0.58)", outer: "rgba(0, 115, 215, 0.30)",  border: "#008cff", wave: "rgba(120, 235, 255, 0.55)" }, // High-Contrast Cyan-Blue

    NPC_1:    { inner: "rgba(255, 180, 180, 0.55)", outer: "rgba(190, 20, 20, 0.25)",   border: "#cc1111", wave: "rgba(255, 160, 160, 0.55)" }, // Red (NPC Default)
    BBEG_GRN: { inner: "rgba(130, 255, 160, 0.55)", outer: "rgba(30, 160, 60, 0.25)",  border: "#39d353", wave: "rgba(150, 255, 175, 0.55)" }, // Green
    BBEG_MAG: { inner: "rgba(255, 150, 245, 0.55)", outer: "rgba(180, 35, 170, 0.25)", border: "#e14dda", wave: "rgba(255, 170, 250, 0.55)" }, // Magenta
    BBEG_CYN: { inner: "rgba(150, 240, 255, 0.55)", outer: "rgba(25, 150, 185, 0.25)", border: "#31c8e8", wave: "rgba(170, 245, 255, 0.55)" }, // Cyan
    BBEG_YEL: { inner: "rgba(255, 245, 145, 0.55)", outer: "rgba(185, 165, 20, 0.25)", border: "#e8d431", wave: "rgba(255, 250, 170, 0.55)" }  // Yellow
};




// Knockback configuration 
const KNOCKBACK = {
    DECAY_SECONDS: 0.25,
    MIN_SPEED: 6,
    MAX_SPEED: 420,
    GLOBAL_SCALE: 1.0,          // single live-tuning multiplier for EVERYTHING
    PEER_MIN_IMPACT_SPEED: 260, // px/s relative speed needed before a peer collision shoves
    PEER_SHOVE_POWER: 90
};


// ==============================================================================
// UNIVERSAL NPC SHARED CONFIGURATION (Rev 3.0 §4)
// ==============================================================================
const NPC_CONFIG = {
    crimic: {
        // Combat / lifecycle
        hp: 60,                      // exactly two charged shots (30 dmg each)
        radius: 32,
        contactDamage: 15,
        contactKbPower: 260,
        contactCooldownSec: 1.0,     // per-victim
        contactSkinPx: 4,            // reliable trigger despite peer-pass settling
        hitFlashSec: 0.12,
        deathSound: 'woodBreak',
        deathVolume: 0.6,
        deathColor: '#ff8833',

        // Universal FSM perception/combat
        aggroRadius: 2.00 * TILE_SIZE, // matches legacy WAKE_RADIUS (~60.8px) for Phase 1 parity
        leashRadius: 480,
        attackRange: 28,
        attackCooldownSec: 1.0
    },

    slime: {
        // Combat / lifecycle
        hp: 40,
        radius: 15,
        contactDamage: 12,
        contactKbPower: 200,
        contactCooldownSec: 1.5,
        contactSkinPx: 4,
        hitFlashSec: 0.12,
        deathSound: 'slimeDeath',
        deathVolume: 0.6,

        // Universal FSM perception/combat
        aggroRadius: 2 * TILE_SIZE,   // 128 px — IDLE -> PURSUIT (requires LOS) Debug value  0.5* TILE_SIZE,
        leashRadius: 2.5 * TILE_SIZE, // 160 px — hysteresis exit  Debug value  0.75 * TILE_SIZE
        attackRange: 21,
        attackCooldownSec: 1.5
    },
    grotesque: {
        // Combat / lifecycle (TOUGH: requires charged shots)
        hp: 60,
        radius: 28,
        contactDamage: 0,
        contactKbPower: 0,
        contactCooldownSec: 1.0,
        contactSkinPx: 0,
        hitFlashSec: 0.12,
        deathSound: 'stoneBreak',
        deathVolume: 0.6,

        // Universal FSM perception/combat
        aggroRadius: 8 * TILE_SIZE,
        leashRadius: 12 * TILE_SIZE,
        attackRange: 12 * TILE_SIZE,
        attackCooldownSec: 2.0
    },
     doppelganger: {
        hp: 60,                      // damaged by BOTH standard and charged shots
        radius: 32,
        contactDamage: 0,
        contactKbPower: 0,
        contactCooldownSec: 1.0,
        contactSkinPx: 0,
        hitFlashSec: 0.12,
        deathSound: 'dfltDeath',
        deathVolume: null,

        aggroRadius: 14 * TILE_SIZE,
        leashRadius: 18 * TILE_SIZE,
        attackRange: 14 * TILE_SIZE,
        attackCooldownSec: 0.25
    },
     boollusion: {
        hp: 60,                      // damaged by BOTH standard and charged shots
        radius: 32,
        contactDamage: 0,
        contactKbPower: 0,
        contactCooldownSec: 1.0,
        contactSkinPx: 0,
        hitFlashSec: 0.12,
        deathSound: 'dfltDeath',
        deathVolume: null,

        aggroRadius: 14 * TILE_SIZE,
        leashRadius: 18 * TILE_SIZE,
        attackRange: 14 * TILE_SIZE,
        attackCooldownSec: 0.25
    },
      bbeg: {
        hp: 600,
        radius: 0.875 * TILE_SIZE,  // 56px body hitbox (matches 1.75-tile sprite); 112px ring is roomObj.bbegShield
        contactDamage: 15,
        contactKbPower: 260,
        contactCooldownSec: 1.0,    // per-victim
        contactSkinPx: 4,
        hitFlashSec: 0.12,
        deathSound: 'bbegDeath',
        deathVolume: 0.6,
        aggroRadius: 8 * TILE_SIZE,   // unused until boss AI exists
        leashRadius: 12 * TILE_SIZE,
        attackRange: 12 * TILE_SIZE,
        attackCooldownSec: 2.0
    },
    bbegMinion: {
        hp: 99999,                    // effectively invulnerable; never decremented
        radius: 0.46875 * TILE_SIZE,  // 30px — projectiles collide with shield outer radius
        contactDamage: 0,             // strictly ranged
        contactKbPower: 0,
        contactCooldownSec: 1.0,
        contactSkinPx: 0,
        hitFlashSec: 0.12,
        deathSound: null,
        deathVolume: 0,
        aggroRadius: TILE_SIZE,
        attackRange: 12 * TILE_SIZE,
        attackCooldownSec: 0.25
    },
    blueKnight: {
        hp: 2,                        // overridden at spawn: 2 * active player count
        radius: 0.5 * TILE_SIZE,      // 32px
        contactDamage: 0,             // strictly ranged
        contactKbPower: 0,
        contactCooldownSec: 1.0,
        contactSkinPx: 0,
        hitFlashSec: 0.12,
        deathSound: 'dfltDeath',
        deathVolume: 0.6,
        aggroRadius: 18 * TILE_SIZE,
        leashRadius: 24 * TILE_SIZE,
        attackRange: 14 * TILE_SIZE,
        attackCooldownSec: 1.25
    }
};


// ==============================================================================
// BBEG MINION SPECIES-OWNED CONSTANTS (Phase 3 arena guardians)
// ==============================================================================
const BBEG_MINION = {
    COUNT: 4,
    SPAWN_TILES: { 1: 65, 2: 135, 3: 130, 4: 60 },          // Green/Magenta/Cyan/Yellow
    ALLOWED_TILES: {
        1: [20, 21, 22, 23, 24, 34, 35, 36, 37, 38, 48, 49, 50, 51, 52, 54, 62, 63, 64, 65, 66, 67, 68, 76, 77, 78, 79, 80, 81, 82, 92, 93, 94, 95, 96, 106, 107, 108, 109, 110],
        2: [92, 93, 94, 95, 96, 106, 107, 108, 109, 110, 118, 119, 120, 121, 122, 123, 124, 132, 133, 134, 135, 136, 137, 138, 146, 147, 148, 149, 150, 151, 152, 160, 161, 162, 163, 164, 165, 174, 175, 176, 177, 178],
        3: [85, 86, 87, 88, 89, 99, 100, 101, 102, 103, 113, 114, 115, 116, 117, 118, 119, 127, 128, 129, 130, 131, 132, 133, 141, 142, 143, 144, 145, 146, 147, 156, 157, 158, 159, 160, 161, 171, 172, 173, 174, 175],
        4: [17, 18, 19, 20, 21, 30, 31, 32, 33, 34, 35, 43, 44, 45, 46, 47, 48, 49, 57, 58, 59, 60, 61, 62, 63, 71, 72, 73, 74, 75, 76, 77, 85, 86, 87, 88, 89, 99, 100, 101, 102, 103]
    },

    
    SPRITES:     { 1: 'colorMinionGrn', 2: 'colorMinionMag', 3: 'colorMinionCyn', 4: 'colorMinionYel' },
    OVERLAY:     'Minon',
    VARIANTS:    { 1: 'voidMinionGrn',  2: 'voidMinionMag',  3: 'voidMinionCyn',  4: 'voidMinionYel'  },
    SWITCH_AGGRO_RADIUS: 0.25 * TILE_SIZE,                   // 16px initial wake-up radius around swt tile
    P1_AGGRO_SEC: 4.0,                                       // independent P1 switch-defense persistence timer
    FIRE_INTERVAL_SEC: 0.25,                                 // 4 shots/sec
    ALERT_SEC: 8.0,                                          // room-wide P2 relay timer
    MOVE_SPEED_MULT: 0.5,                                    // 0.5 × player speed
    TURN_RATE: Math.PI * 2,                                  // TAU rad/s (1 full rotation/sec)
    BODY_RADIUS: 0.3125 * TILE_SIZE,                         // 20px sprite body radius for wall/barrier clearance
    AURA_OUTER_R: 0.46875 * TILE_SIZE                        // 30px Layer-1 disk (projectile shield hitbox)
};

// ==============================================================================
// BLUE KNIGHT SPECIES-OWNED CONSTANTS (Phase 3 outer-edge guardians)
// ==============================================================================
const BLUE_KNIGHT = {
    PATROL_TILES:  [30, 90, 105, 165, 39, 91, 104, 156],  // BFS figure-8 waypoints (flat tile idx)
    MOVE_SPEED_MULT: 0.5,             // 0.5 * PC speed
    LASER_SPREAD_RAD: 0.1974,         // pursuit fan: Math.atan2(1, 5)
    LASER_COOLDOWN_SEC: 1.25,
    LASER_WINDUP_SEC: 0.5,
    BUBBLE_COUNT: 12,                 // TAU/12 bubble nova on hit
    SPAWN_TILE: 30,                   // PATROL_TILES[0]
    AURA_OUTER_R: 0.625 * TILE_SIZE   // 40px Layer-1 subdivided aura disk
};



// ==============================================================================
// CRIMIC SPECIES-OWNED CONSTANTS (Phase 2)
// ==============================================================================
const CRIMIC = {
    HOP_DURATION_SECONDS: 0.55,
    HOP_ANTICIPATION_SECONDS: 0.15,  // wind-up beat before the lurch
    LUNGE_DURATION_SECONDS: 0.34,    // brisk 2-tile ambush leap (~375 px/s, slower than PC)
    LUNGE_ANTICIPATION_SECONDS: 0.22,// ~1/4s audio + crouch telegraph so PC can react
    REPATH_SECONDS: 0.40,
    CRIMICS_PER_ROOM: 2,
    EXCLUSION_CHEBYSHEV_TILES: 2     // keep clear of switch wall zones
};

// ==============================================================================
// SLIME SPECIES-OWNED CONSTANTS (Species #2)
// ==============================================================================

const DECORATIVE_GRATE_TILES =[45, 52, 143, 150];
const SLIME_GRATE_CONFIG = {
    45:  { holeTile: 45,  coverTile: 58,  angleDeg: 26  },
    52:  { holeTile: 52,  coverTile: 67,  angleDeg: 141 },
    143: { holeTile: 143, coverTile: 128, angleDeg: 243 },
    150: { holeTile: 150, coverTile: 137, angleDeg: 232 }
};


const SLIME = {
    SPAWN_TILES: DECORATIVE_GRATE_TILES,
    SLIMES_PER_ROOM: 2,                    // <-- Set desired max slimes per room (up to 4)
    MOVE_DURATION_SECONDS: 0.45,
    PURSUIT_MOVE_DURATION_SECONDS: 0.25, // fast hop while pursuing or retreating
    RETREAT_TILES: 2,
    CONDITION_SECONDS: 15.0,
    VARIANTS: {
        green:   { condition: 'isExhausted', durationSec: 10.0, tint: '#4dff66',
                   grad: ['#39ff14', '#13b300', '#0b6600'], stroke: '#052200' },
        magenta: { condition: 'isVertigo',   durationSec: 10.0, tint: '#ff44ff',
                   grad: ['#ff00aa', '#aa00aa', '#440044'], stroke: '#220022' },
        grey:    { condition: 'isPetrified', durationSec: 5.0,  tint: '#b8b8b8',
                   grad: ['#d8d8d8', '#888888', '#444444'], stroke: '#1a1a1a' },
        blue:    { condition: 'isFrozen',    durationSec: 5.0,  tint: '#48b5e8',
                   grad: ['#66e0ff', '#1589cc', '#0a3d66'], stroke: '#041e33' },
        orange:  { condition: 'isSilenced',  durationSec: 7.0, tint: '#ff8822',
                   grad: ['#ffaa33', '#e65c00', '#662200'], stroke: '#331100' }
    }

};



// ==============================================================================
// DOPPELGANGER SPECIES-OWNED CONSTANTS (Phase 1 Switch Rooms)
// ==============================================================================

const DOPPELGANGER = {
    SWITCH_ROOM_SPAWNS: {
        1: 189, // Switch 1 room -> South doorway threshold (col 7, row 13)
        2: 97,  // Switch 2 room -> East doorway threshold (col 13, row 6)
        3: 6,   // Switch 3 room -> North doorway threshold (col 6, row 0)
        4: 98   // Switch 4 room -> West doorway threshold (col 0, row 7)
    },
    BURST_COUNT: 3,               // 3 standard shots per burst
    BURST_INTERVAL_SEC: 0.30,
    // Evade circle, ordered COUNTERCLOCKWISE on screen:
    // 39 upper-R → 20 top → 30 upper-L → 85 mid-L → 156 lower-L → 175 bottom → 165 lower-R → 110 mid-R
    EVADE_POOL: [39, 20, 30, 85, 156, 175, 165, 110],
    EVADE_RETRY_SEC: 0.25,        // re-decide cadence when every corridor is blocked
    WAKE_MIN_DIST_TILES: 3.0,
    MOVE_SPEED_MULT: 0.75,
    CHARGED_WINDUP_SEC: 0.6,
    HIT_STAGGER_SEC: 0.30,
    CLEAR_SHOT_OFFSET_PX: 32      // half-tile: guarantees a 1-tile-wide shot corridor
};

// ==============================================================================
// BOOLLUSION SPECIES-OWNED CONSTANTS (Phase 2 Lock Rooms)
// ==============================================================================
const BOOLLUSION = {
    FADE_IN_SEC: 1.0,
    LOCK_ROOM_SPAWNS: {
        1: 30,   // Lock 1 room -> Upper-Left interior corner (col 2, row 2)
        2: 39,   // Lock 2 room -> Upper-Right interior corner (col 11, row 2)
        3: 165,  // Lock 3 room -> Lower-Right interior corner (col 11, row 11)
        4: 156   // Lock 4 room -> Lower-Left interior corner (col 2, row 11)
    },
    // Evade circle, ordered CLOCKWISE on screen:
    // 110 mid-R → 165 lower-R → 175 bottom → 156 lower-L → 85 mid-L → 30 upper-L → 20 top → 39 upper-R
    EVADE_POOL: [110, 165, 175, 156, 85, 30, 20, 39]
};




// ==============================================================================
// GROTESQUE SPECIES-OWNED CONSTANTS (Wall-mounted teleporting turret)
// Note: tiles, dirs, and aims are positionally paired [DIR_N, DIR_E, DIR_S, DIR_W]
// ==============================================================================
const GROTESQUE = {
    CYCLE_DURATION: 2.0,
    STAGGER_OFFSET_B: 1.0,
    FADE_IN_START: 0.25,
    FADE_IN_END: 0.75,
    FIRE_AT: 1.00,
    FADE_OUT_START: 1.25,
    FADE_OUT_END: 1.75,
    GROUPS: {
        A: {
            tiles: [ 2, 41, 193, 154 ],
            dirs: [ DIR_N, DIR_E, DIR_S, DIR_W ],
            aims: [
                [ 169, 170, 171 ],   // DIR_N (tile 2)
                [ 15, 29, 43 ],      // DIR_E (tile 41)
                [ 24, 25, 26 ],      // DIR_S (tile 193)
                [ 152, 166, 180 ]    // DIR_W (tile 154)
            ]
        },
        B: {
            tiles: [ 11, 167, 184, 28 ],
            dirs: [ DIR_N, DIR_E, DIR_S, DIR_W ],
            aims: [
                [ 178, 179, 180 ],   // DIR_N (tile 11)
                [ 141, 155, 169 ],   // DIR_E (tile 167)
                [ 15, 16, 17 ],      // DIR_S (tile 184)
                [ 26, 40, 54 ]       // DIR_W (tile 28)
            ]
        }
    }
};



// ==============================================================================
// TERMINAL / SPECIAL ROOM DEFINITIONS
// ==============================================================================
const TERMINAL_ROOMS = ['Entrance', 'Glyph', 'BBEG'];
function isTerminalRoom(roomId) { return TERMINAL_ROOMS.indexOf(roomId) !== -1; }

// Named tokens + specific-room predicates (Safari-safe, no Set dependency)
const TERMINAL = {
    ENTRANCE: 'Entrance',
    GLYPH:    'Glyph',
    BBEG:     'BBEG'
};
function isEntranceRoom(roomId) { return roomId === TERMINAL.ENTRANCE; }
function isGlyphRoom(roomId)    { return roomId === TERMINAL.GLYPH; }
function isBBEGRoom(roomId)     { return roomId === TERMINAL.BBEG; }

//Phase completion variables (may need to move to another js file)

//(SHD) may update this to include ang (radians) to assist with placement
const PHASE_1_SWITCH_CONFIG = {
    1: { direction: 0, swt: 25,  sws: 11,  swl: 10  }, // North Wall
    2: { direction: 1, swt: 166, sws: 167, swl: 153 }, // East Wall
    3: { direction: 2, swt: 170, sws: 184, swl: 185 }, // South Wall
    4: { direction: 3, swt: 29,  sws: 28,  swl: 42  }  // West Wall
};


//PHASE_2 CONFIGURATION (corrected)
const PHASE_2_LOCK_CONFIG = { 
    1: { name: 'triangle', lkt_tx: 2, lkt_ty: 1, lks_tx: 2, lks_ty: 0, requiredState: 2, bitValue: 1, ang: 0 },
    2: { name: 'diamond', lkt_tx: 12, lkt_ty: 2, lks_tx: 13, lks_ty: 2, requiredState: 1, bitValue: 2, ang: Math.PI/2 },
    3: { name: 'star', lkt_tx: 11, lkt_ty: 12, lks_tx: 11, lks_ty: 13, requiredState: 2, bitValue: 4, ang: Math.PI },
    4: { name: 'circle', lkt_tx: 1, lkt_ty: 11, lks_tx: 0, lks_ty: 11, requiredState: 1, bitValue: 8, ang: 3*Math.PI/2 }
};

const PHASE_2_KEY_CONFIG = {
    1: { name: 'triangle', debug_tx: 2,  debug_ty: 12, state: 1, hiddenIn: 'boollusion' },
    2: { name: 'diamond',  debug_tx: 1,  debug_ty: 2,  state: 2, hiddenIn: 'crimic' },
    3: { name: 'star',     debug_tx: 11, debug_ty: 1,  state: 1, hiddenIn: 'crate' },
    4: { name: 'circle',   debug_tx: 12, debug_ty: 11, state: 2, hiddenIn: 'bubble' }
};



const GLYPH_CONFIG = {
    1: { name: 'triangle', tx: 1, ty: 1, tw: 4, th: 4, bitValue: 1, offSprite: 'GlyphTriangleOFF', onSprite: 'GlyphTriangleON' },
    2: { name: 'diamond', tx: 9, ty: 1, tw: 4, th: 4, bitValue: 2, offSprite: 'GlyphDiamondOFF', onSprite: 'GlyphDiamondON' },
    3: { name: 'star', tx: 1, ty: 9, tw: 4, th: 4, bitValue: 4, offSprite: 'GlyphStarOFF', onSprite: 'GlyphStarON' },
    4: { name: 'circle', tx: 9, ty: 9, tw: 4, th: 4, bitValue: 8, offSprite: 'GlyphCircleOFF', onSprite: 'GlyphCircleON' }
};



// ==============================================================================
// PHASE 1 MAP BUTTON CONFIGURATION
// ==============================================================================
const PHASE_1_MAP_BUTTON_CONFIG = {
    1: { btn_tx: 3,  btn_ty: 3,  grt_tx: 10, grt_ty: 10, sld_tx: 11, sld_ty: 10, isMinRow: true,  isMinCol: true  }, // r:0, c:0
    2: { btn_tx: 3,  btn_ty: 10, grt_tx: 10, grt_ty: 3,  sld_tx: 10, sld_ty: 2,  isMinRow: false, isMinCol: true  }, // r:rows-1, c:0
    3: { btn_tx: 10, btn_ty: 10, grt_tx: 3,  grt_ty: 3,  sld_tx: 2,  sld_ty: 3,  isMinRow: true,  isMinCol: false }, // r:0, c:cols-1
    4: { btn_tx: 10, btn_ty: 3,  grt_tx: 3,  grt_ty: 10, sld_tx: 3,  sld_ty: 11, isMinRow: false, isMinCol: false }  // r:rows-1, c:cols-1
};



const PHASE_3_BBEG_SWITCH_CONFIG = {
    1: { direction: DIR_N, angle: 0,           swt: 26,  sws: 12,  swl: 27  }, // Green  (NE)
    2: { direction: DIR_E, angle: Math.PI / 2, swt: 180, sws: 181, swl: 194 }, // Magenta (SE)
    3: { direction: DIR_S, angle: Math.PI,     swt: 169, sws: 183, swl: 168 }, // Cyan   (SW)
    4: { direction: DIR_W, angle: 3*Math.PI/2, swt: 15,  sws: 14,  swl: 1   }  // Yellow (NW)
};



// The 20 documentation-enforced tile placement coordinates for procedural room perimeter crates
// The 20 documentation-enforced tile placement coordinates for procedural room perimeter crates
const CRATE_SPAWN_POOL = [
    15, 17, 18, 23, 24, 26,     // North inner wall line runs
    54, 68, 138, 152, 180,      // East inner column vertical drops
    178, 177, 172, 171, 169,    // South inner wall line runs
    141, 127, 57, 43            // West inner column vertical rises
];

const PHASE_1_CRATE_POOL =[60, 65, 130, 135];

const CRATE_PHASE_CONFIG = {
    [PHASE.EXPLORATION]:  { pool: PHASE_1_CRATE_POOL, counts: [2, 3], allowTraps: false, seedOffset: 100 },
    [PHASE.STATE_PUZZLE]: { pool: CRATE_SPAWN_POOL,   minCount: 8, maxCount: 10, allowTraps: true, seedOffset: 0 }
};

// ============================================
// CRATE DROP TABLES (Phase 2 Loot Pool)
// ============================================

//(SHD) - useful items that can be found in crates
const CRATE_LOOT_TABLE = [
    { name: 'Banana',  label: 'BNNA', heal: 10,  magic: 50, weight: 24 },
    { name: 'Apple',   label: 'APPL', heal: 20,  magic: 30, weight: 19 },
    { name: 'Chicken', label: 'CHKN', heal: 30,  magic: 20, weight: 14 },
    { name: 'Ham',     label: 'MEAT', heal: 50,  magic: 10, weight: 9  },
    { name: 'Cupcake', label: 'CPCK', heal: 75,  magic: 75, weight: 4  }
];




// Permanent Wall Boundaries (tile coordinates in 14×14 grid)
const WALL_DATA = [
    { tx: 0, ty: 0, tw: 6, th: 1 },        // wall_0: Top West wing edge
    { tx: 0, ty: 1, tw: 1, th: 5 },        // wall_1: West North wing edge
    { tx: 0, ty: 8, tw: 1, th: 6 },        // wall_2: West South wing edge
    { tx: 1, ty: 13, tw: 5, th: 1 },       // wall_3: Bottom West wing edge
    { tx: 8, ty: 13, tw: 6, th: 1 },       // wall_4: Bottom East wing edge
    { tx: 13, ty: 8, tw: 1, th: 5 },       // wall_5: East South wing edge
    { tx: 8, ty: 0, tw: 5, th: 1 },        // wall_6: Top East wing edge
    { tx: 13, ty: 0, tw: 1, th: 6 }        // wall_7: Northeast extreme corner block
];

//Barrier that either permits or prohibits a player from traveling to an adjacent room, depending on player's current state.
const GATE_WALL_DATA = {
    n: { tx: 6, ty: 0, tw: 2, th: 1 },     // North structural portal wall block
    e: { tx: 13, ty: 6, tw: 1, th: 2 },     // East structural portal wall block
    s: { tx: 6, ty: 13, tw: 2, th: 1 },    // South structural portal wall block
    w: { tx: 0, ty: 6, tw: 1, th: 2 }     // West structural portal wall block
};
// When a player enters one of these zones, they'll transition to the adjacent room
const ROOM_TRANSITION_ZONES = [
    { dir: 0, tx: 6,  ty: 0,    tw: 2,   th: 0.5 },    // North = 0
    { dir: 1, tx: 13.5, ty: 6,    tw: 0.5, th: 2   },  // East = 1
    { dir: 2, tx: 6,  ty: 13.5,   tw: 2,   th: 0.5 },  // South = 2
    { dir: 3, tx: 0,  ty: 6,    tw: 0.5, th: 2   }     // West = 3
]

//Neutral barrier objects sprinkled throughout a room
const ROOM_BARRIERS =[
    "", "3C_3D_3E_3F_40_41_4A_4B_4C_4D_4E_4F_58_59_5A_5B_5C_5D_66_67_68_69_6A_6B_74_75_76_77_78_79_82_83_84_85_86_87", 
    "3E_3F_58_5D_66_6B_84_85", "3E_3F_59_5C_67_6A_84_85", "4C_4D_58_5D_66_6B_76_77", "3D_40_4C_4D_76_77_83_86", "3E_3F_4A_4F_74_79_84_85", 
    "3D_40_58_5D_66_6B_83_86", "4A_4F_59_5C_67_6A_74_79", "3F_4C_58_5C_67_6B_77_84", "3E_4D_59_5D_66_6A_76_85", "3E_4B_4E_58_6B_75_78_85", 
    "3F_4B_4E_5D_66_75_78_84", "4B_4E_58_5D_66_6B_75_78", "3E_3F_4B_4E_75_78_84_85", "3E_3F_4B_5C_67_78_84_85", "3E_3F_4E_59_6A_75_84_85", 
    "3F_4D_58_59_6A_6B_76_84", "3E_4C_5C_5D_66_67_77_85", "4B_4D_58_5D_66_6B_76_78", "4C_4E_58_5D_66_6B_75_77", "3D_40_4A_4F_74_79_83_86", 
    "4A_4C_4E_5D_6B_74_76_78", "3E_3F_4B_4E_67_6A_83_86", "4B_4D_4F_58_66_75_77_79", "3D_40_59_5C_75_78_84_85", "3D_40_4C_4D_67_6A_83_86", 
    "4A_4C_4F_5C_6A_74_76_79", "3D_40_59_5C_76_77_83_86", "4A_4D_4F_59_67_74_77_79"
]

const BBEG_ROOM_BARRIERS = "1E_1F_27_35_8E_9C_A4_A5";

const GLYPH_ROOM_BARRIERS = "13_16_21_24_2F_32_3D_40_47_48_49_4A_4B_4E_4F_50_51_52_71_72_73_74_75_78_79_7A_7B_7C_83_86_91_94_9F_A2_AD_B0";




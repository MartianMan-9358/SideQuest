//playerObj.js
"use strict";

// (SHD) need status-timer decay loop for  Status Conditions 
// Create method - updateConditions(dtSeconds) and add it to engine.js updateMovementAndCollision()

/**
 * playerObj.js - Pure Data Component Framework
 * Tracks session variables, circular bounds, inventory items, and dynamic status conditions.
 */
class Player extends Actor {
    /**
     * @param {string} uid - Unique identifier from Firebase Authentication / RTDB slot tracking
     * @param {string} name - Registered user display profile text
     * @param {string} character - Selected character body sprite token ('bayul', 'fenix', etc.)
     * @param {boolean} isHost - Network master validation authority execution flag
     * @param {number} startX - Pixel coordinate position mapping center X
     * @param {number} startY - Pixel coordinate position mapping center Y
     */
    constructor(uid, name, character, isHost, startX, startY) {
        super(startX, startY, 32);

        // --- Network & Session Identifiers ---
        this.uid = uid;                         // Unique Firebase connection lookup key
        this.name = name;                       // Visible identification string
        this.character = character;             // Selected character visual skin configuration
        this.isHost = isHost;                   // Master cluster network priority tag

        this.aimX = startX;                     // Projectile trajectory alignment cursor coordinate X
        this.aimY = startY;                     // Projectile trajectory alignment cursor coordinate Y

        // --- Gameplay State Mechanics ---
        this.state = 3;                         // Tri-State configuration tracking index: 1, 2, or 3 (Starts at 3 out of entrance)
        this.hp = 100;                          // Health points metric pool bounds
        this.mp = 100;                          // Magic points
        this.mpRegen = 1;                       //(SHD) Magic points regen rate. Will need later when projectiles are coded to deplete this.mp.
        this.hasMap = false;
        this.hasWand = false
        this.onSwitches = [false, false, false, false];
        this.heldKey = null;

        // --- Status Conditions ---
        this.isBlind = false;                   // Restricts visible context viewports to a tight radius
        this.isPetrified = false;               // Absolute lock preventing physics execution
        this.isTrapped = false;                 // Bubble-Blight floating state condition sequence
        this.isVertigo = false;                 // Inverts directional movement vectors
        this.isExhausted = false;               // Player moves at half speed
        this.isFrozen = false;
        this.isSilenced = false;                // Prevents firing projectiles

        this.isCharging = false;

        this.isCharged = false;
        
        
        this.isDying = false;

        
        
        // --- Status Conditions Timers ---
        this.blindTimer = 0;
        this.petrifiedTimer = 0;
        this.trappedTimer = 0;
        this.trapDir = { x: 0, y: 0 };
        this.trapAngle = 0;
        this.vertigoTimer = 0;
        this.exhaustedTimer = 0;
        this.frozenTimer = 0;
        this.silencedTimer = 0;
        this.flashTimer = 0;
        this.chargeProgress = 0;
        this.dyingTimer = 0;


    }

    triggerHitFlash(duration = 0.24) {
        this.flashTimer = Math.max(this.flashTimer || 0, duration);
    }

    /**
     * Per-frame status condition timer decay.
     */
    updateConditions(dt) {
        if (this.isDying) {
            this.dyingTimer = Math.max(0, this.dyingTimer - dt);
            if (this.dyingTimer <= 0) {
                this.completeRespawn();
            }
            return;
        }
        if (this.isVertigo) {

            this.vertigoTimer = Math.max(0, this.vertigoTimer - dt);
            if (this.vertigoTimer <= 0) this.isVertigo = false;
        }
        if (this.isExhausted) {
            this.exhaustedTimer = Math.max(0, this.exhaustedTimer - dt);
            if (this.exhaustedTimer <= 0) this.isExhausted = false;
        }
        if (this.isPetrified && this.petrifiedTimer > 0) {
            this.petrifiedTimer = Math.max(0, this.petrifiedTimer - dt);
            if (this.petrifiedTimer <= 0) this.isPetrified = false;
        }
        if (this.isBlind && this.blindTimer > 0) {
            this.blindTimer = Math.max(0, this.blindTimer - dt);
            if (this.blindTimer <= 0) this.isBlind = false;
        }
        if (this.isFrozen) {
            this.frozenTimer = Math.max(0, this.frozenTimer - dt);
            if (this.frozenTimer <= 0) this.isFrozen = false;
        }
        if (this.isSilenced) {
            this.silencedTimer = Math.max(0, this.silencedTimer - dt);
            if (this.silencedTimer <= 0) this.isSilenced = false;
        }

        if (this.isTrapped && this.trappedTimer > 0) {
            this.trappedTimer = Math.max(0, this.trappedTimer - dt);
            if (this.trappedTimer <= 0) {
                clearPlayerCondition(this, 'isTrapped');
                triggerAudioFx('bubblePop', 0.5);
            }
        }
        if (this.flashTimer > 0) {
            this.flashTimer = Math.max(0, this.flashTimer - dt);
        }
    }


    /**
     * True while the player cannot take voluntary actions (petrified, frozen, or trapped):
     * zero manual input, no firing/shielding.
     */
    isIncapacitated() {
        return !!(this.isDying || this.isPetrified || this.isFrozen || this.isTrapped);
    }


    
    /**
     * Resets state variables to default parameters upon local player health depletion events.
     * Prepares configuration vectors for Entrance Room baseline extraction loops.
     */
    handleDeath() {
        if (this.isDying) return;
        console.log("💀PC DIED💀");

        // 1. Immediately release any held key so teammates don't wait on the death animation
        if (this.heldKey && this.heldKey.uid) {
            const keyRoomId = this.heldKey.originRoomId || this.roomId;
            if (typeof applyRemoteKeyReturn === 'function') {
                applyRemoteKeyReturn(keyRoomId, this.heldKey.uid);
            }
            if (keyRoomId && typeof isNetworkReady === 'function' && isNetworkReady()) {
                const itemRef = firebase.database().ref(PATHS.item(keyRoomId, this.heldKey.uid));
                cancelDisconnect(itemRef);
                itemRef.remove()
                    .catch(err => console.error("[DEATH-NET] Failed to release held key node:", err));
            }
        }
        this.heldKey = null;


        // 2. Enter dying state, halt movement, and trigger local burst FX
        this.isDying = true;
        this.dyingTimer = 1.0;
        this.velocity.x = 0;
        this.velocity.y = 0;
        this.knockback.x = 0;
        this.knockback.y = 0;
        this.knockbackTimer = 0;
        this.isCharging = false;
        this.isCharged = false;
        this.chargeProgress = 0;
        InputState.cancelMouseHold();

        const roomObj = getCurrentRoom();
        if (roomObj && typeof spawnPlayerDeathFX === 'function') {
            spawnPlayerDeathFX(roomObj, this);
        }
        playPlayerDeathSound();
    }

    completeRespawn() {
        this.isDying = false;
        this.dyingTimer = 0;

        // 1. Reposition to Entrance room via shared spawn helper
        const spawn = getEntranceSpawnPosition(this.uid);
        const prevRoomIdx = GameState.currentRoomIndex;

        this.x = spawn.x;
        this.y = spawn.y;
        this.velocity.x = 0;
        this.velocity.y = 0;
        this.knockback.x = 0;
        this.knockback.y = 0;
        this.knockbackTimer = 0;

        this.roomId = spawn.roomId;
        this.roomIdx = spawn.roomIdx;
        GameState.currentRoomIndex = spawn.roomIdx;

        // 2. Reset vitals and status conditions
        this.hp = 100;
        this.mp = 100;
        this.state = 3; // Returns to clear white baseline state

        this.isBlind = false;
        this.isPetrified = false;
        this.isTrapped = false;
        this.isVertigo = false;
        this.isExhausted = false; 
        this.isFrozen = false;
        this.isSilenced = false;
        this.isCharging = false;
        this.isCharged = false;

        this.blindTimer = 0;
        this.petrifiedTimer = 0;
        this.trappedTimer = 0;
        this.trapDir = { x: 0, y: 0 };
        this.trapAngle = 0;

        this.vertigoTimer = 0;
        this.exhaustedTimer = 0;
        this.frozenTimer = 0;
        this.silencedTimer = 0;
        this.flashTimer = 0;
        this.chargeProgress = 0;

        InputState.cancelMouseHold();

        // 3. Re-sync room subscriptions, occupancy caches, combat entities, and automap if moved from another room
        if (prevRoomIdx !== spawn.roomIdx) {
            if (typeof clearLocalOccupancyOnRoomExit === 'function') {
                clearLocalOccupancyOnRoomExit();
            }
            if (typeof cleanupRoomCombatEntities === 'function') {
                cleanupRoomCombatEntities(GameState.roomObjArr[prevRoomIdx]);
            }
            if (typeof checkNetworkVectorTransmission === 'function') {
                checkNetworkVectorTransmission();
            }
            if (typeof subscribeToCurrentRoomVectors === 'function') {
                subscribeToCurrentRoomVectors();
            }
            if (typeof updateAutoMapVisit === 'function') {
                updateAutoMapVisit(spawn.roomIdx);
            }
            const entranceRoom = GameState.roomObjArr[spawn.roomIdx];
            if (entranceRoom) {
                entranceRoom.colliders = assembleStaticColliders(entranceRoom, GameState.phase);
            }
        }
    }
}

function packPlayerConditions(player) {
    let bits = 0;
    if (player.isBlind)     bits |= CONDITION_BITS.BLIND;
    if (player.isPetrified) bits |= CONDITION_BITS.PETRIFIED;
    if (player.isTrapped)   bits |= CONDITION_BITS.TRAPPED;
    if (player.isVertigo)   bits |= CONDITION_BITS.VERTIGO;
    if (player.isExhausted) bits |= CONDITION_BITS.EXHAUSTED;
    if (player.isFrozen)    bits |= CONDITION_BITS.FROZEN;
     if (player.isCharging)  bits |= CONDITION_BITS.CHARGING;
    if (player.isCharged)   bits |= CONDITION_BITS.CHARGED;
    if (player.isDying)     bits |= CONDITION_BITS.DYING;
    if (player.isSilenced)  bits |= CONDITION_BITS.SILENCED;
    return bits;
}

function applyPlayerConditionsMask(player, bits) {
    const mask = bits | 0;
    player.isBlind     = (mask & CONDITION_BITS.BLIND)     !== 0;
    player.isPetrified = (mask & CONDITION_BITS.PETRIFIED) !== 0;
    player.isTrapped   = (mask & CONDITION_BITS.TRAPPED)   !== 0;
    player.isVertigo   = (mask & CONDITION_BITS.VERTIGO)   !== 0;
    player.isExhausted = (mask & CONDITION_BITS.EXHAUSTED) !== 0;
    player.isFrozen    = (mask & CONDITION_BITS.FROZEN)    !== 0;
    player.isCharging  = (mask & CONDITION_BITS.CHARGING)  !== 0;
    player.isCharged   = (mask & CONDITION_BITS.CHARGED)   !== 0;
    player.isDying     = (mask & CONDITION_BITS.DYING)     !== 0;
    player.isSilenced  = (mask & CONDITION_BITS.SILENCED)  !== 0;
}



// Condition key → per-condition duration timer field on Player
const CONDITION_DURATION_FIELD = {
    isPetrified: 'petrifiedTimer',
    isFrozen:    'frozenTimer',
    isVertigo:   'vertigoTimer',
    isExhausted: 'exhaustedTimer',
    isBlind:     'blindTimer',
    isTrapped:   'trappedTimer',
    isSilenced:  'silencedTimer'
};



/**
 * Single write-path for applying a timed condition to the LOCAL player.
 * Contract:
 *  - Local player only; remote peers receive flags via applyPlayerConditionsMask().
 *  - durationSec <= 0 is rejected — every condition must always expire.
 *  - Non-stacking refresh: refreshes the timer only if the new duration is longer,
 *    and assigns the timer BEFORE flipping the flag so updateConditions() can
 *    never observe a flag with a zero/dead timer mid-frame.
 */
function setPlayerCondition(player, conditionKey, durationSec) {
    if (!isLocalPlayer(player)) return;
    const timerField = CONDITION_DURATION_FIELD[conditionKey];
    if (!timerField) return;
    if (typeof durationSec !== 'number' || durationSec <= 0) return;

    player[timerField] = Math.max(player[timerField] || 0, durationSec);
    player[conditionKey] = true;

    if (typeof InputState !== 'undefined' && InputState.cancelMouseHold) {
        InputState.cancelMouseHold();
    }
}

/**
 * Single write-path for manually clearing a condition on the LOCAL player.
 */
function clearPlayerCondition(player, conditionKey) {
    if (!isLocalPlayer(player)) return;
    const timerField = CONDITION_DURATION_FIELD[conditionKey];
    if (!timerField) return;
    player[conditionKey] = false;
    player[timerField] = 0;
    if (conditionKey === 'isTrapped') {
        player.trapDir = { x: 0, y: 0 };
        player.trapAngle = 0;
    }
}


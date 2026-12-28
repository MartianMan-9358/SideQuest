// =============================================================================
// net02_sync.js — ROOM STATE SYNC (loads THIRD: after net00_core.js, net01_lobby.js)
// =============================================================================
// Contains: switch/button/BBEG occupancy publishing + host mask aggregation,
// puzzle-bit listeners + global pause RX, remote player interpolation,
// projectile/shield/crate/trap TX+RX, room-scoped listener table + resync chain,
// and the entire items/keys subsystem with its two load-bearing invariants.
//
// LOAD ORDER: net00_core.js -> net01_lobby.js -> net02_sync.js -> net03_NPC.js
//
// DEPENDS ON (net00_core.js): PATHS, OCCUPANCY_TX_CACHE, AGG_TX_CACHE,
//   remoteSwitchOccupancy, remoteButtonOccupancy, lastBroadcastGlyphBits,
//   remotePlayersData, remoteRxAt, remoteNpcPoses, remoteNpcRxAt, currentRoomId,
//   HEARTBEAT_TIMEOUT_MS, isNetworkReady, isHostClient, serverNow (extern),
//   attachListener, detachListenersByScope, cancelDisconnect, publishEphemeralNode
//
// CALLS ACROSS FILES AT RUNTIME (safe — all scripts parsed before any runs):
//   -> net01_lobby.js: refreshHostAuthority (indirectly)
//   -> net03_NPC.js:   isRoomNpcAuthority, applyRemoteNpcDeath,
//                      handleNpcCycleAnchorsSnapshot, resyncRoomNPCs
//   -> engine/globals: GameState, LobbyState, PHASE, SwitchBits, MapButtonBits,
//                      GlyphBits, BBEGBits, PROJECTILE_VARIANTS, SHIELD,
//                      Projectile, Player, getRoomByRoomName, getCurrentRoom,
//                      getCurrentRoomId, getNpcByUid, findPickupInRoom,
//                      forEachInteractor, playSwitchSound, spawnCrateDropItem,
//                      fireTrapSpread, triggerAudioFx, applyPlayerConditionsMask,
//                      packPlayerConditions, bitsToBinary, isMissing, lerp,
//                      computeInitialSwitchBits, checkPhaseTransitions,
//                      InputState
// =============================================================================

"use strict";

// ==============================================================================
// SWITCH INTERACTOR STAMPING
// ==============================================================================

//(SHD) Syncs SwitchInteractor.isPressed flags with authoritative SWITCH_BITS (multiplayer)
//let lastSyncedSwitchBits = null;  // Add this beside other caches near top of network.js
function syncSwitchInteractorsWithBits() {
    if (!GameState.roomObjArr) return;

    const incomingBits = SwitchBits.get();
    for (const room of GameState.roomObjArr) {
        forEachInteractor(room, 'switch', function(int) {

            const mask = Math.pow(2, int.sid - 1);
            const incomingState = (incomingBits & mask) !== 0;

            // ← This is the key: we capture OLD state before overwriting
            const previousState = int.isPressed;

            // ALWAYS stamp authoritative state
            int.isPressed = incomingState;

            // Audio edge detection compares old vs new
            if (previousState !== incomingState) {
                playSwitchSound(room.roomId, incomingState);
            }
        });
    }
}

// ==============================================================================
// OCCUPANCY PUBLISHING (client side — onChange gate, per system)
// ==============================================================================

/**
 * 0i(a): Resets local occupancy publish caches and writes 0 to RTDB on room exit
 * so stale button/switch presses never linger while transitioning rooms.
 */
function clearLocalOccupancyOnRoomExit() {
    if (GameState.player && Array.isArray(GameState.player.onSwitches)) {
        GameState.player.onSwitches = [false, false, false, false];
    }

    const leavingRoom = getCurrentRoom();
    if (leavingRoom) {
        forEachInteractor(leavingRoom, 'button', function(int) {
            if (!int.forceEnabled) {
                int.isPressed = false;
                int.holdUntil = 0;
            }
        });
    }

    OCCUPANCY_TX_CACHE.switch = 0;

    OCCUPANCY_TX_CACHE.button = 0;
    OCCUPANCY_TX_CACHE.bbeg = 0;

    if (!isNetworkReady() || !GameState.player || !GameState.player.uid) return;

    firebase.database().ref(PATHS.switchOccupant(GameState.player.uid)).set(0);
    firebase.database().ref(PATHS.gamePlayer(GameState.player.uid)).update({
        buttonOccupancy: 0,
        bbegSwitchOccupancy: 0
    });
}

/**
 * 0i(b): Clears phase-bound occupancy fields on the local player's RTDB record
 * during phase transitions so inactive fields cannot contaminate later merges.
 */
function clearPlayerPhaseOccupancyFields() {
    OCCUPANCY_TX_CACHE.switch = null;
    OCCUPANCY_TX_CACHE.button = null;
    OCCUPANCY_TX_CACHE.bbeg = null;

    if (!isNetworkReady() || !GameState.player || !GameState.player.uid) return;

    firebase.database().ref(PATHS.switchOccupant(GameState.player.uid)).remove();
    firebase.database().ref(PATHS.gamePlayer(GameState.player.uid)).update({
        buttonOccupancy: null,
        bbegSwitchOccupancy: null
    });
}

/**
 * Generic occupancy publisher. Fires every frame; writes to the RTDB only
 * when the system's computed bits change (onChange gate), and arms
 * onDisconnect().remove() so the node self-cleans on abrupt exit.
 * @param {Object} cfg - {cacheKey, compute, refFn, phaseGate?}
 */
function publishMyOccupancy(cfg) {
    if (!isNetworkReady() || !GameState.player || !GameState.player.uid) return;
    if (cfg.phaseGate && GameState.phase !== cfg.phaseGate) return;

    const bits = cfg.compute();
    if (bits === OCCUPANCY_TX_CACHE[cfg.cacheKey]) return;   // onChange gate
    OCCUPANCY_TX_CACHE[cfg.cacheKey] = bits;

    const ref = cfg.refFn();
    ref.set(bits);
    ref.onDisconnect().remove();   // self-clean on disconnect — must not be dropped
}

/**
 * Compiles local player switch presses into an un-shifted 4-bit mask
 */
function computeMySwitchOccupancy() {
    const p = GameState.player;
    if (!p.onSwitches) p.onSwitches = [false, false, false, false];

    let bits = 0;
    for (let i = 0; i < 4; i++) {
        if (p.onSwitches[i]) bits |= (1 << i);
    }
    return bits;
}

// ============================================================================
// HOST OCCUPANCY AGGREGATION (Phase 3)
// ============================================================================

/**
 * Generic host-authoritative mask aggregator. Merges baseline + local presses +
 * remote occupancy, updates the engine's local bits immediately (zero latency),
 * and writes to the RTDB only when online AND the mask genuinely changed.
 * @param {Object} cfg - {cacheKey, label, requiresNetwork?, phaseGate?,
 *                        baseline?, localBits, remoteBits?, applyLocal, ref}
 */
function aggregateAndBroadcastMask(cfg) {
    if (!GameState.player) return;
    const online = isNetworkReady();

    if (cfg.requiresNetwork && !online) return;      // e.g. switches have no offline path
    if (online && !GameState.player.isHost) return;  // host authority online
    if (cfg.phaseGate && GameState.phase !== cfg.phaseGate) return;

    let combined = (typeof cfg.baseline === 'function') ? (cfg.baseline() | 0) : 0;
    combined |= (cfg.localBits() | 0);               // my own presses — zero latency

    if (online && typeof cfg.remoteBits === 'function') {
        combined |= (cfg.remoteBits() | 0);
    }

    if (combined === AGG_TX_CACHE[cfg.cacheKey]) return;   // onChange gate
    AGG_TX_CACHE[cfg.cacheKey] = combined;

    cfg.applyLocal(combined);                        // mirror into engine state

    if (online) {
        cfg.ref().set(combined);
        console.log(`[${cfg.label}] Bits updated: ${combined} (binary: ${bitsToBinary(combined)})`);
    }
}

// One row per watched bits node. Callback order per event:
// assign → echoGate → afterAssign → fireTransition (matches original block order).
const PUZZLE_BITS_LISTENERS = [
    {
        label: 'Switch',
        path: () => PATHS.gameSwitchBits(),
        assign: (val) => { SwitchBits.setRaw(val); },
        afterAssign: syncSwitchInteractorsWithBits,
        fireTransition: true
    },
    {
        label: 'MapButton',
        path: () => PATHS.gameMapButtonBits(),
        assign: (val) => { MapButtonBits.setRaw(val); }
    },
    {
        label: 'Glyph',
        path: () => PATHS.gameGlyphBits(),
        assign: (val) => { GlyphBits.setRaw(val); },
        echoGate: (val) => { lastBroadcastGlyphBits = val; },
        fireTransition: true
    },
    {
        label: 'BBEG',
        path: () => PATHS.gameBBEGBits(),
        assign: (val) => { BBEGBits.setRaw(val); },
        fireTransition: true
    }
];

function subscribePuzzleBitsListener(listenerConfig) {
    attachListener(firebase.database().ref(listenerConfig.path()), 'value', function(snapshot) {
        const val = snapshot.val();
        if (val === null) return;                    // preserve original null-guard

        listenerConfig.assign(val);
        if (listenerConfig.echoGate) listenerConfig.echoGate(val);
        if (listenerConfig.afterAssign) listenerConfig.afterAssign();
        if (listenerConfig.fireTransition && typeof checkPhaseTransitions === 'function') {
            checkPhaseTransitions();
        }
    }, 'global');
}

function subscribeToGlobalPuzzleBits() {
    if (!isNetworkReady()) return;

    // Execute the table-driven configuration array pass (Blocks 1-4)
    for (const l of PUZZLE_BITS_LISTENERS) {
        subscribePuzzleBitsListener(l);
    }

    // ==========================================
    // GLOBAL PAUSE (Block 5 - Retained Hand-Written)
    // ==========================================
    attachListener(firebase.database().ref(PATHS.gamePaused()), 'value', function(snapshot) {
        const val = snapshot.val();
        const resolved = (val === true);

        // 🎵 AUDIBLE EDGE DETECTION: Only fire sound when the pause state actually shifts
        if (resolved !== GameState.isGlobalPaused) {
            // Guard: Prevent audio firing if players are still sitting in the character selection lobby
            if (typeof GameState.phase !== 'undefined' && GameState.phase !== PHASE.LOBBY) {
                if (resolved === true) {
                    triggerAudioFx('menuSelect1', 0.4); // ⏸️ Sound when game freezes
                } else {
                    triggerAudioFx('menuSelect2', 0.4); // ▶️ Sound when game resumes
                }
            }
        }

        GameState.isGlobalPaused = resolved;

        console.log(`[PAUSE] Remote pause state received: ${resolved}`);
    }, 'global');
}

const MASK_AGGREGATORS = {
    switch: {
        cacheKey: 'switch',
        label: 'Switch',
        requiresNetwork: true,
        baseline: () => computeInitialSwitchBits(getSessionPlayerCount()),
        localBits: computeMySwitchOccupancy,
        remoteBits: function() {
            let mask = 0;
            const myUid = GameState.player.uid;
            for (const uid in remoteSwitchOccupancy) {
                if (uid === myUid) continue;
                if (!Object.prototype.hasOwnProperty.call(GAME_PLAYERS_LIST, uid)) continue;
                if (GAME_PLAYERS_LIST[uid].active === false) continue;
                mask |= (remoteSwitchOccupancy[uid] | 0);
            }
            return mask;
        },
        applyLocal: (v) => SwitchBits.setRaw(v),
        ref: () => firebase.database().ref(PATHS.gameSwitchBits())
    },
    mapButtons: {
        cacheKey: 'mapButtons',
        label: 'MapButton',
        beforeRun: updateRemoteButtonOccupancyCache,
        localBits: () => computeInteractorOccupancy('button', 'mapId'),
        remoteBits: function() {
            let mask = 0;
            const myUid = GameState.player.uid;
            for (const uid in remoteButtonOccupancy) {
                if (uid === myUid) continue;
                mask |= (remoteButtonOccupancy[uid] | 0);
            }
            return mask;
        },
        applyLocal: (v) => MapButtonBits.setRaw(v),
        ref: () => firebase.database().ref(PATHS.gameMapButtonBits())
    },
    bbeg: {
        cacheKey: 'bbeg',
        label: 'BBEG Switch',
        phaseGate: PHASE.BOSS,
        localBits: () => computeInteractorOccupancy('bbeg_switch', 'sid'),
        remoteBits: function() {
            let mask = 0;
            const myUid = GameState.player.uid;
            for (const uid in GAME_PLAYERS_LIST) {
                if (uid === myUid) continue;
                if (!Object.prototype.hasOwnProperty.call(GAME_PLAYERS_LIST, uid)) continue;
                if (GAME_PLAYERS_LIST[uid].active === false) continue;
                const playerData = GAME_PLAYERS_LIST[uid];
                if (playerData && playerData.bbegSwitchOccupancy !== undefined) {
                    mask |= (playerData.bbegSwitchOccupancy | 0);
                }
            }
            return mask;
        },
        applyLocal: (v) => BBEGBits.setRaw(v),
        ref: () => firebase.database().ref(PATHS.gameBBEGBits())
    }
};

function runMaskAggregator(key) {
    const cfg = MASK_AGGREGATORS[key];
    if (typeof cfg.beforeRun === 'function') cfg.beforeRun();
    aggregateAndBroadcastMask(cfg);
}

function aggregateAndBroadcastSwitchBits() { runMaskAggregator('switch'); }
function aggregateAndBroadcastMapButtons() { runMaskAggregator('mapButtons'); }
function aggregateAndBroadcastBBEGBits()   { runMaskAggregator('bbeg'); }

/**
 * Client-side occupancy broadcaster.
 * Fires every frame but only writes to Firebase when my onSwitches changes.
 * Must run AFTER checkPhaseInteractions() so the latest state ships.
 */
// network.js — CONFIGURATION WRAPPERS

function computeInteractorOccupancy(type, idField) {
    let bits = 0;
    const roomObj = getCurrentRoom();
    if (!roomObj || !roomObj.interactors) return bits;

    for (let i = 0; i < roomObj.interactors.length; i++) {
        const int = roomObj.interactors[i];
        if (int.type === type && int.isPressed) {
            bits |= (1 << (int[idField] - 1));
        }
    }
    return bits;
}

const OCCUPANCY_PUBLISHERS = {
    switch: {
        cacheKey: 'switch',
        compute: computeMySwitchOccupancy,
        refFn: () => firebase.database().ref(PATHS.switchOccupant(GameState.player.uid))
    },
    button: {
        cacheKey: 'button',
        compute: () => computeInteractorOccupancy('button', 'mapId'),
        refFn: () => firebase.database().ref(PATHS.gamePlayer(GameState.player.uid)).child('buttonOccupancy')
    },
    bbeg: {
        cacheKey: 'bbeg',
        phaseGate: PHASE.BOSS,
        compute: () => computeInteractorOccupancy('bbeg_switch', 'sid'),
        refFn: () => firebase.database().ref(PATHS.gamePlayer(GameState.player.uid)).child('bbegSwitchOccupancy')
    }
};

function broadcastMySwitchOccupancy()     { publishMyOccupancy(OCCUPANCY_PUBLISHERS.switch); }
function broadcastMyButtonOccupancy()     { publishMyOccupancy(OCCUPANCY_PUBLISHERS.button); }
function broadcastMyBBEGSwitchOccupancy() { publishMyOccupancy(OCCUPANCY_PUBLISHERS.bbeg); }

// ==============================================================================
// BUTTON OCCUPANCY COMPILING HELPERS
// ==============================================================================

// Updates the local button occupancy cache for all active peers
function updateRemoteButtonOccupancyCache() {
    for (const uid in GAME_PLAYERS_LIST) {
        const playerData = GAME_PLAYERS_LIST[uid];
        if (!playerData || playerData.active === false) continue;
        
        if (playerData.buttonOccupancy !== undefined) {
            remoteButtonOccupancy[uid] = playerData.buttonOccupancy;
        } else if (remoteButtonOccupancy[uid] !== undefined) {
            // Player left this room or stopped publishing buttons
            delete remoteButtonOccupancy[uid];
        }
    }
}

// ==============================================================================
// REMOTE PLAYER RECONCILIATION
// ==============================================================================

/**
 * Custom kinematic position solver for remote players based on data snapshots
 * Uses receive-time measurement for latency estimation (immune to clock skew)
 */
function computeRemotePlayerMovement(peer, serverData, dtSeconds) {
    const vx = serverData.vx || 0;
    const vy = serverData.vy || 0;

    // Packet age measured on OUR monotonic clock — immune to sender clock skew
    const rxAt = remoteRxAt[peer.uid];
    const packetAgeSeconds = (rxAt !== undefined)
        ? Math.max(0, (performance.now() - rxAt) / 1000)
        : 0;

    // Explicit multi-step validation checks (no ?? operator for legacy browser safety)
    const baseOriginX = !isMissing(serverData.originX) ? serverData.originX : peer.x;
    const baseOriginY = !isMissing(serverData.originY) ? serverData.originY : peer.y;

    const targetPos = predictExtrapolatedPosition(baseOriginX, baseOriginY, vx, vy, packetAgeSeconds);
    const extrapolatedTargetX = targetPos.x;
    const extrapolatedTargetY = targetPos.y;


    // Local step simulation
    peer.x += vx * dtSeconds;
    peer.y += vy * dtSeconds;

    // Elastic correction lerp
    const lerpFactor = 1 - Math.pow(1 - 0.12, dtSeconds * 60);
    peer.x = lerp(peer.x, extrapolatedTargetX, lerpFactor);
    peer.y = lerp(peer.y, extrapolatedTargetY, lerpFactor);

    // Mirror velocity for future use (trail rendering, sprite facing, etc.)
    peer.velocity.x = vx;
    peer.velocity.y = vy;
}

/**
 * Per-peer reconciliation (staleness gate, lazy instantiation, room isolation, and lerp).
 */
function updateRemotePeer(uid, serverData, myRoomId, dtSeconds) {
    let peer = GameState.playerArr.find(p => p.uid === uid);

    const profile = GAME_PLAYERS_LIST[uid];
    const hbAge = serverNow() - ((profile && profile.lastSeen) || 0);
    if (hbAge > HEARTBEAT_TIMEOUT_MS) {

        if (peer) peer.active = false;
        return;
    }

    if (!peer) {
        peer = new Player(
            uid,
            "Guest_" + uid.substring(0, 5),
            serverData.character || "Bayul",
            false,
            serverData.originX,
            serverData.originY
        );
        GameState.playerArr.push(peer);
    }

    peer.state = serverData.state;
    const wasDying = !!peer.isDying;
    if (typeof serverData.conditions === 'number') {
        applyPlayerConditionsMask(peer, serverData.conditions);
    }
    if (!wasDying && peer.isDying && serverData.currentRoom === myRoomId) {
        const roomObj = getRoomByRoomName(myRoomId);
        const myState = GameState.player ? GameState.player.state : 3;
        const isIllusion = (myState !== 3 && peer.state !== 3 && peer.state !== myState);
        if (roomObj && typeof spawnPlayerDeathFX === 'function') {
            spawnPlayerDeathFX(roomObj, peer, isIllusion ? 'Boollusion' : null);
            playPlayerDeathSound();
        }

    }


    if (serverData.character && serverData.character !== peer.character) {
        peer.character = serverData.character;
    }

    const previousRoomId = peer.roomId;
    const wasInactive = (peer.active !== true);

    peer.roomId = serverData.currentRoom;
    const matchedRoom = getRoomByRoomName(serverData.currentRoom);
    peer.roomIdx = matchedRoom ? matchedRoom.index : -1;

    if (serverData.currentRoom !== myRoomId) {
        peer.active = false;
        return;
    }

    peer.active = true;
    const jumped = wasInactive || (previousRoomId !== null && previousRoomId !== peer.roomId);

    if (jumped) {
        peer.x = !isMissing(serverData.originX) ? serverData.originX : peer.x;
        peer.y = !isMissing(serverData.originY) ? serverData.originY : peer.y;
        peer.velocity.x = serverData.vx || 0;
        peer.velocity.y = serverData.vy || 0;
    } else {
        computeRemotePlayerMovement(peer, serverData, dtSeconds);
    }
}

function interpolateRemotePlayers(dtSeconds) {
    if (!GameState.playerArr || !GameState.player) return;

    const myUid = GameState.player.uid;

    GameState.playerArr = GameState.playerArr.filter(p => {
        if (p.uid === myUid) return true;
        const profile = GAME_PLAYERS_LIST[p.uid];
        return profile && profile.active === true;
    });

    for (const peer of GameState.playerArr) {
        if (peer.uid === myUid) continue;
        if (!(peer.uid in remotePlayersData)) {
            peer.active = false;
        }
    }

    const myRoomId = getCurrentRoomId();
    Object.keys(remotePlayersData).forEach(uid => {
        if (uid === myUid) return;
        const serverData = remotePlayersData[uid];
        if (!serverData) return;

        updateRemotePeer(uid, serverData, myRoomId, dtSeconds);
    });
}

function handleRoomVectorsSnapshot(snapshot) {
    const data = snapshot.val() || {};
    const now = performance.now();
    const prev = remotePlayersData;

    Object.keys(data).forEach(function(uid) {
        const incoming = data[uid];
        const previous = prev[uid];

        const changed = !previous
            || incoming.timestamp !== previous.timestamp
            || incoming.originX   !== previous.originX
            || incoming.originY   !== previous.originY
            || incoming.vx        !== previous.vx
            || incoming.vy        !== previous.vy;

        if (changed) remoteRxAt[uid] = now;
    });

    Object.keys(remoteRxAt).forEach(function(uid) {
        if (!Object.prototype.hasOwnProperty.call(data, uid)) {
            delete remoteRxAt[uid];
        }
    });

    remotePlayersData = data;
}

// ==============================================================================
// PROJECTILES — TX + RX
// ==============================================================================

/**
 * Packages and broadcasts a fire-and-forget projectile spawn event to the RTDB.
 * @param {Projectile} proj - The local projectile class instance
 * @param {string} roomId - The current room ID string
 * @param {number} roomIdx - The flat index of the current room
 */
function broadcastProjectileSpawn(proj, roomId, roomIdx) {
    if (!isNetworkReady()) return;

    const roomProjRef = firebase.database().ref(PATHS.roomProjectiles(roomId));
    const projId = roomProjRef.push().key;
    
    const payload = {
        originX: proj.x,
        originY: proj.y,
        vx: proj.vx,
        vy: proj.vy,
        radius: proj.radius,
        speed: proj.speed,
        damage: proj.damage,
        variant: proj.variantKey || 'standard',
        ownerType: proj.ownerType,
        state: GameState.player.state,
        timestamp: firebase.database.ServerValue.TIMESTAMP,
        ownerUid: GameState.player.uid,
        roomIdx: roomIdx
    };

    // NPC shots: host-exclusive broadcast, 'npc:'-stamped owner so RTDB rules
    // route their lifecycle through host authority, not player ownership.
    if (payload.ownerType === 'NPC') {
        if (!isHostClient()) return;          // guests simulate locally, never publish
        payload.ownerUid = proj.ownerID;      // actual 'npc:<npcUid>' — matches shield.ownerUid everywhere
    }


    // Persistent by design: no onDisconnect() arm. The node dies by TTL
    // (timestamp + maxLifetime), reclaimed by the simulating client or the
    // host pruner — never by the author's connection state.
    firebase.database().ref(PATHS.roomProjectile(roomId, projId)).set(payload)
        .catch(err => console.error("[PROJ-TX] Failed to broadcast spawn:", err));

    proj.projId = projId;

}

/**
 * Spawns a remote projectile as a Projectile class instance using calibrated clock offset
 * @param {string} projId - RTDB auto-generated projectile key
 * @param {Object} spawnData - originX, originY, vx, vy, state, timestamp, ownerUid
 * @returns {Projectile|null} Full Projectile class instance, or null if malformed/stale
*/

/**
 * Validates incoming remote projectile payload and checks staleness.
 */
function validateAndCalibrateRemoteShot(projId, spawnData) {
    if (!spawnData || typeof spawnData.timestamp !== 'number') {
        console.warn(`[PROJ-RX] Missing or invalid numeric timestamp for ${projId}`);
        return null;
    }
    if (isMissing(spawnData.originX) || isMissing(spawnData.originY) ||
        isMissing(spawnData.vx) || isMissing(spawnData.vy)) {
        console.warn(`[PROJ-RX] Malformed position or velocity data for ${projId}`);
        return null;
    }

    const baseVariant = PROJECTILE_VARIANTS[spawnData.variant] || PROJECTILE_VARIANTS.standard;
    const maxAge = baseVariant.maxLifetime || 3.0;
    const elapsedSeconds = Math.max(0, (serverNow() - spawnData.timestamp) / 1000);

    if (elapsedSeconds > maxAge) {
        console.log(`[PROJ-RX] Stale projectile (${elapsedSeconds.toFixed(1)}s old), skipping`);
        return null;
    }

    return { baseVariant, elapsedSeconds };
}

function spawnRemoteProjectile(projId, spawnData) {
    const calibrated = validateAndCalibrateRemoteShot(projId, spawnData);
    if (!calibrated) return null;

    const { baseVariant, elapsedSeconds } = calibrated;
    const remoteVariant = {
        speed: (typeof spawnData.speed === 'number') ? spawnData.speed : baseVariant.speed,
        damage: (typeof spawnData.damage === 'number') ? spawnData.damage : baseVariant.damage,
        radius: (typeof spawnData.radius === 'number') ? spawnData.radius : baseVariant.radius,
        maxLifetime: baseVariant.maxLifetime,
        kbPower: baseVariant.kbPower || 0,
        blindSec: baseVariant.blindSec || 0,
        exhaustSec: baseVariant.exhaustSec || 0,
        vertigoSec: baseVariant.vertigoSec || 0,
        frozenSec: baseVariant.frozenSec || 0,
        petrifiedSec: baseVariant.petrifiedSec || 0,
        trappedSec: baseVariant.trappedSec || 0,
        projectileStyle: baseVariant.projectileStyle
    };

    const x = spawnData.originX + spawnData.vx * elapsedSeconds;
    const y = spawnData.originY + spawnData.vy * elapsedSeconds;

    const proj = new Projectile(
        GameState.currentRoomIndex,
        x, y,
        spawnData.vx, spawnData.vy,
        spawnData.ownerUid,
        spawnData.ownerType || "Remote",
        remoteVariant,
        spawnData.variant || 'standard'
    );

    proj.lifetime = elapsedSeconds;
    proj.trail = [];
    proj.projId = projId;
    proj.spawnTimestamp = spawnData.timestamp;
    proj.state = (typeof spawnData.state === 'number') ? spawnData.state : 3;
    return proj;
}

// ==============================================================================
// SHIELDS — TX + RX (D14: one shield per player, deterministic per-owner slot)
// ==============================================================================

/**
 * Publishes or replaces the local player's active shield in the room's deterministic per-owner slot.
 * Overwriting room_shields/<roomId>/<ownerUid> enforces the one-shield-per-player rule (D14).
 */
function broadcastShieldDeploy(shield, roomId) {
    if (!isNetworkReady()) return;

    const payload = {
        ownerUid: shield.ownerUid,
        cx: shield.cx,
        cy: shield.cy,
        facingAngle: shield.facingAngle,
        innerR: shield.innerR,
        outerR: shield.outerR,
        arcRadians: shield.arcRadians,
        deployedAt: firebase.database.ServerValue.TIMESTAMP,
        duration: (typeof shield.duration === 'number') ? shield.duration : SHIELD.DURATION_SECONDS
    };

    // Persistent by design: no onDisconnect() arm. Shields expire by
    // deployedAt + duration; the host pruner sweeps the record afterward.
    firebase.database().ref(PATHS.roomShield(roomId, shield.ownerUid)).set(payload)
        .catch(err => console.error("[SHIELD-TX] Failed to broadcast deploy:", err));
}


/* Reconciles incoming RTDB shield records into targetRoom.shields (both owner re-entry and remote peers). */
function applyRemoteShield(targetRoom, ownerUid, data, arrivedViaChanged) {
    if (!ownerUid || !data || typeof data.deployedAt !== "number") return;
    if (!Array.isArray(targetRoom.shields)) targetRoom.shields = [];

    if (ownerUid === LobbyState.uid) {
        const localShield = targetRoom.shields.find(s => s.ownerUid === ownerUid);
        if (localShield) {
            localShield.deployedAt = data.deployedAt;
            return;
        }
        // Own shield vanished locally (room re-entry wiped it) but the record
        // is alive on the RTDB — rebuild it instead of early-returning.
    }

    targetRoom.shields = targetRoom.shields.filter(s => s.ownerUid !== ownerUid);

    targetRoom.shields.push({
        ownerUid: ownerUid,
        cx: data.cx,
        cy: data.cy,
        facingAngle: data.facingAngle,
        innerR: data.innerR ?? SHIELD.INNER_RADIUS,
        outerR: data.outerR ?? SHIELD.OUTER_RADIUS,
        arcRadians: data.arcRadians ?? SHIELD.ARC_RADIANS,
        deployedAt: data.deployedAt,
        duration: data.duration ?? SHIELD.DURATION_SECONDS,
        replacement: arrivedViaChanged
    });

    // Audible for NPC and PC shields alike, on BOTH child_added and
    // child_changed — a redeploy overwrites the per-owner slot, which the
    // RTDB reports as child_changed, not child_added. Dedupe by deployedAt
    // so the host's two delivery paths (room-scoped listener + global
    // mirror) for the same deploy only ever play one cue.
    if (ownerUid !== LobbyState.uid &&
        (serverNow() - data.deployedAt) < 800 &&
        transitionState === "none") {
        if (!applyRemoteShield.lastCueAt) applyRemoteShield.lastCueAt = {};
        if (applyRemoteShield.lastCueAt[ownerUid] !== data.deployedAt) {
            applyRemoteShield.lastCueAt[ownerUid] = data.deployedAt;
            playShieldSound(targetRoom.roomId);
        }
    }

    console.log(`🛡️ [NET-RX] Remote shield ${arrivedViaChanged ? "replaced" : "deployed"} by ${ownerUid}`);
}


/**
 * Reconciles a room's full shield map into roomObj.shields for the host.
 * Hoisted to module scope so both the global mirror and host-takeover adopt use it.
 */
function syncRoomShields(roomId, shieldsMap, allowReplacementFlash) {
    if (!isHostClient()) return;
    const roomObj = getRoomByRoomName(roomId);
    if (!roomObj) return;

    const map = shieldsMap || {};
    const prevByOwner = {};
    if (Array.isArray(roomObj.shields)) {
        for (let i = 0; i < roomObj.shields.length; i++) {
            const s = roomObj.shields[i];
            if (s && s.ownerUid) prevByOwner[s.ownerUid] = s;
        }
        roomObj.shields = roomObj.shields.filter(s => Object.prototype.hasOwnProperty.call(map, s.ownerUid));
    }

    for (const uid in map) {
        const incoming = map[uid];
        const prev = prevByOwner[uid];
        const wasReplaced = allowReplacementFlash && prev && incoming && prev.deployedAt !== incoming.deployedAt;
        applyRemoteShield(roomObj, uid, incoming, wasReplaced);
    }
}

/**
 * Keeps the host's local roomObj.shields arrays fed across ALL rooms so
 * headless NPC projectile collisions respect shields deployed while the host
 * is standing in another room.
 */
function subscribeGlobalShieldMirror() {
    if (!isNetworkReady()) return;

    attachListener(firebase.database().ref(PATHS.shieldsRoot()), 'child_added', (snap) => {
        syncRoomShields(snap.key, snap.val(), false);
    }, 'global');

    attachListener(firebase.database().ref(PATHS.shieldsRoot()), 'child_changed', (snap) => {
        syncRoomShields(snap.key, snap.val(), true);
    }, 'global');

    attachListener(firebase.database().ref(PATHS.shieldsRoot()), 'child_removed', (snap) => {
        if (!isHostClient()) return;
        const roomObj = getRoomByRoomName(snap.key);
        if (roomObj) roomObj.shields = [];
    }, 'global');
}

// ==============================================================================
// CRATES & TRAPS — TX + RX (persistent-by-design, 800ms freshness gate)
// ==============================================================================

/**
 * Packages and broadcasts a fire-and-forget crate break event to the RTDB.
 * @param {Room} roomObj - The current active room object context
 * @param {Crate} crate - The targeted crate data instance being shattered
 */
function broadcastCrateBreak(roomObj, crate) {
    if (!isNetworkReady() || !roomObj || !roomObj.roomId) return;

    // ⚠️ Persistent by design: no onDisconnect() arm. Broken crates must survive
    // their breaker disconnecting — resyncRoomItems reconciles against these nodes.
    firebase.database().ref(PATHS.brokenCrate(roomObj.roomId, crate.uid))
        .set(firebase.database.ServerValue.TIMESTAMP)
        .catch(err => console.error("[CRATE-TX] Failed to broadcast crate break:", err));
}

/**
 * Authoritatively processes a remote crate break message and executes state repairs.
 * Handles catch-up replays silently, while granting audio cues to real-time witnesses.
 * @param {string} roomId - Flat string identity of the target room
 * @param {string} crateUid - Unique registration ID string of the broken object instance
 * @param {number} brokeAt - True server timestamp record when the break occurred
 */

function applyTimedEvent(roomId, listKey, flagKey, uid, ts, onFresh) {
    const roomObj = getRoomByRoomName(roomId);
    const list = roomObj && roomObj[listKey];
    if (!list) return;

    const entity = list.find(function(item) { return item && item.uid === uid; });
    if (!entity || entity[flagKey]) return;

    entity[flagKey] = true;

    const isFresh = (serverNow() - ts) < 800 && transitionState === "none";
    if (typeof onFresh === 'function') {
        onFresh(roomObj, entity, isFresh);
    }
}

function applyRemoteCrateBreak(roomId, crateUid, brokeAt) {
    applyTimedEvent(roomId, 'crates', 'isBroken', crateUid, brokeAt, function(roomObj, crate, isFresh) {
        spawnCrateDropItem(roomObj, crate);
        if (isFresh) {
            triggerAudioFx('woodBreak', 0.6, roomId);
        } else {
            console.log(`[CRATE-NET] Silent state repair for ${crateUid} (replay).`);
        }
    });
}

function applyRemoteTrapSpring(roomId, trapUid, sprangAt) {
    applyTimedEvent(roomId, 'traps', 'isSprung', trapUid, sprangAt, function(roomObj, trap, isFresh) {
        if (isFresh) {
            fireTrapSpread(roomObj, trap);
            triggerAudioFx('woodBreak', 0.6, roomId);
        }
    });
}

/**
 * Applies a remote trap spring event with idempotency protection and
 * an 800ms freshness gate so late arrivals don't trigger ghost volleys.
 */

/**
 * Persistent record: writes trap UID + ServerValue.TIMESTAMP to RTDB.
 * Do NOT use publishEphemeralNode — no onDisconnect() arm.
 */
function broadcastTrapSpring(roomObj, trap) {
    if (!isNetworkReady() || !roomObj || !roomObj.roomId) return;
    const sprangAt = firebase.database.ServerValue.TIMESTAMP;
    firebase.database().ref(PATHS.sprungTraps(roomObj.roomId)).child(trap.uid).set(sprangAt);
}

function resyncRoomTraps(roomId) {
    if (!isNetworkReady()) return;
    firebase.database().ref(PATHS.sprungTraps(roomId)).once('value').then((snap) => {
        snap.forEach(child => applyRemoteTrapSpring(roomId, child.key, child.val()));
    });
}

// ==============================================================================
// BUBBLE POPS — TX + RX (trapped-condition release; victim is sole authority)
// ==============================================================================

// A pop event older than this is treated as a stale replay (e.g. room
// resubscribe echo) and must NEVER clear a freshly acquired trap.
const BUBBLE_POP_ACCEPT_WINDOW_MS = 2000;

/**
 * Records that a PC projectile popped a REMOTE trapped player's bubble.
 * Persistent-by-design (no onDisconnect arm): the victim consumes and
 * deletes the node; the host pruner sweeps it if the victim never does.
 */
function broadcastBubblePop(roomId, victimUid) {
    if (!isNetworkReady() || !roomId || !victimUid) return;

    const ref = firebase.database().ref(PATHS.bubblePops(roomId)).push();
    ref.set({
        victimUid: victimUid,
        poppedAt: firebase.database.ServerValue.TIMESTAMP
    }).catch(err => console.error("[BUBBLE-TX] Failed to broadcast pop:", err));
}

/**
 * Victim-side consumption. Only the victim acts; everyone else ignores.
 * A fresh pop (<= accept window) clears an ACTIVE trap. Stale replays and
 * no-op pops (already cleared locally) still delete the node.
 */
function applyRemoteBubblePop(roomId, popId, data) {
    const ref = firebase.database().ref(PATHS.bubblePop(roomId, popId));

    if (!data || !data.victimUid || typeof data.poppedAt !== 'number') {
        ref.remove().catch(() => {});
        return;
    }

    const me = GameState.player;
    if (!me || me.uid !== data.victimUid) return;   // not my bubble — leave it for the victim

    if (me.isTrapped && (serverNow() - data.poppedAt) <= BUBBLE_POP_ACCEPT_WINDOW_MS) {
        clearPlayerCondition(me, 'isTrapped');
        triggerAudioFx('bubblePop', 0.5);
        console.log(`[BUBBLE-RX] Remote PC shot popped my bubble (${popId}).`);
    }

    ref.remove().catch(() => {});   // victim self-cleans the record
}

/**
 * Reconciles projectiles from the persistent RTDB records on room (re-)entry.
 * spawnRemoteProjectile's staleness gate naturally drops expired nodes, and
 * in-flight shots are reconstructed mid-trajectory from elapsed time.
 */
function resyncRoomProjectiles(roomId) {
    if (!isNetworkReady() || !roomId) return;
    const roomObj = getRoomByRoomName(roomId);
    if (!roomObj || !Array.isArray(roomObj.projectiles)) return;

    firebase.database().ref(PATHS.roomProjectiles(roomId)).once('value').then((snap) => {
        snap.forEach(child => {
            const spawnData = child.val();
            if (!spawnData) return;
            const projKey = child.key;
            if (roomObj.projectiles.some((p) => p.projId === projKey)) return;

            const remoteProj = spawnRemoteProjectile(projKey, spawnData);
            if (remoteProj) {
                roomObj.projectiles.push(remoteProj);
                console.log(`📦 [NET-RESYNC] Projectile ${projKey} reconstructed.`);
            }
        });
    }).catch(err => console.warn("[PROJ-RESYNC] Failed:", err));
}

/**
 * Reconciles shields from the persistent RTDB records on room (re-)entry.
 * updateShields() wall-clock TTL filter drops expired ones.
 */
function resyncRoomShields(roomId) {
    if (!isNetworkReady() || !roomId) return;
    const roomObj = getRoomByRoomName(roomId);
    if (!roomObj) return;

    firebase.database().ref(PATHS.roomShields(roomId)).once('value').then((snap) => {
        snap.forEach(child => {
            applyRemoteShield(roomObj, child.key, child.val(), false);
        });
    }).catch(err => console.warn("[SHIELD-RESYNC] Failed:", err));
}

// ==============================================================================
// ⚠️ INVARIANT NOTICE — "No node ≠ on the ground"
// A key sitting inside a SEALED crate has no RTDB claim node either; a node is
// only created when someone picks the key up. Therefore absence from the items
// tree must NEVER alone be treated as "key is on the ground" — the reconcile
// also requires the owning crate to be broken. This assumes the crate-hidden
// pickup pattern. If future item types arrive (mimics/bubbles per the
// PHASE_2_KEY_CONFIG `hiddenIn` fields in globals.js), their reconcile branches
// need the same discipline: no claim node + container actually opened.
// The child_removed → applyRemoteKeyReturn path carries the same assumption.
// ==============================================================================
/**
 * Repairs crate break states from the authoritative RTDB snapshot.
 */
function repairRoomCrateStates(roomObj, brokenMap) {
    for (let i = 0; i < roomObj.crates.length; i++) {
        const crate = roomObj.crates[i];
        const wasBroken = crate.isBroken;
        crate.isBroken = (brokenMap[crate.uid] === true) ||
                         (typeof brokenMap[crate.uid] === 'number');

        if (crate.isBroken && !wasBroken) {
            spawnCrateDropItem(roomObj, crate);
        }
    }
}

/**
 * Reconciles crate keys against RTDB claim state (no claim node + broken crate = on ground).
 */
function reconcileContainerKey(roomObj, container, isOpened, cloudItems) {
    const key = container.drop;
    if (!key || key.type !== 'key') return;

    const shouldBeActive = isMissing(cloudItems[key.uid]) && isOpened;

    if (shouldBeActive && !key.active) {
        key.remoteTaken = false;
        key.active = true;
        key.cx = container.cx;
        key.cy = container.cy;
        if (roomObj.pickups.indexOf(key) === -1) roomObj.pickups.push(key);
        console.log(`[ITEMS] Reconcile: key ${key.uid} restored to ground.`);
    } else if (!shouldBeActive && key.active) {
        key.active = false;
    }
}

function reconcileCrateKeys(roomObj, cloudItems) {
    for (let i = 0; i < roomObj.crates.length; i++) {
        const crate = roomObj.crates[i];
        reconcileContainerKey(roomObj, crate, crate.isBroken, cloudItems);
    }

    const npcs = roomObj.NPCs || [];
    for (let i = 0; i < npcs.length; i++) {
        const npc = npcs[i];
        if (npc && typeof npc.isContainerOpened === 'function') {
            reconcileContainerKey(roomObj, npc, npc.isContainerOpened(), cloudItems);
        }
    }
}

function resyncRoomItems(roomId) {
    if (!isNetworkReady()) return;

    Promise.all([
        firebase.database().ref(PATHS.items(roomId)).once('value'),
        firebase.database().ref(PATHS.brokenCrates(roomId)).once('value')
    ]).then(function(results) {
        const cloudItems = results[0].val() || {};
        const brokenMap  = results[1].val() || {};
        const roomObj    = getRoomByRoomName(roomId);
        if (!roomObj) return;

        // Reconcile dropped wands from dead Blue Knights.
        // Wand is "on the ground" iff items/ node is ABSENT (see WandPickup onCommitted
        // invariant — claims persist forever; deleting one resurrects the wand).
        const npcs = roomObj.NPCs || [];
        for (let i = 0; i < npcs.length; i++) {
            const npc = npcs[i];
            if (npc && npc.npcType === 'blueKnight' && npc.drop && npc.drop.type === 'wand') {
                const wand = npc.drop;
                const shouldBeActive = isMissing(cloudItems[wand.uid]) && (npc.aiState === 'dead');
                if (shouldBeActive && !wand.active) {
                    wand.remoteTaken = false;
                    wand.active = true;
                    wand.cx = npc.x;
                    wand.cy = npc.y;
                    if (roomObj.pickups.indexOf(wand) === -1) roomObj.pickups.push(wand);
                } else if (!shouldBeActive && wand.active) {
                    wand.active = false;
                }
            }
        }

        if (!roomObj.crates) return;
        repairRoomCrateStates(roomObj, brokenMap);
        reconcileCrateKeys(roomObj, cloudItems);
    }).catch(function(err) {


        console.warn("[ITEMS] Reconcile failed:", err);
    });
}

// ==============================================================================
// ITEM CLAIM ARBITRATION (optimistic, transactional)
// ==============================================================================

/**
 * Data-driven player snapshot/restore for optimistic item claims.
 */
function preparePlayerSnapshot(player) {
    if (player.hp === undefined) player.hp = 100;
    if (player.mp === undefined) player.mp = 100;
    return {
        hp: player.hp,
        mp: player.mp,
        hasMap: player.hasMap,
        hasWand: player.hasWand,
        heldMap: player.heldMap,
        heldKey: player.heldKey
    };
}

function restorePlayerSnapshot(player, item, snap, isConsumable) {
    if (item.remoteTaken) return;
    item.active = true;

    if (isConsumable) {
        player.hp = snap.hp;
        player.mp = snap.mp;
    } else if (item.type === 'map') {
        player.hasMap = snap.hasMap;
        player.heldMap = snap.heldMap;
    } else if (item.type === 'key') {
        player.heldKey = snap.heldKey;
    } else if (item.type === 'wand') {
        player.hasWand = snap.hasWand;
    }
}

function runItemArbitrationTransaction(ref, player, claimExtras, onRollback, onCommitted) {
    ref.transaction(function(currentData) {
        if (currentData === null) {
            return Object.assign({
                takenBy: player.uid,
                takenAt: firebase.database.ServerValue.TIMESTAMP
            }, claimExtras || {});
        }
        return;
    }, function(error, committed) {
        if (error) {
            console.error("[PICKUP-NET] Transaction exception dropped connection:", error);
            onRollback();
            return;
        }
        if (!committed) {
            console.log(`[PICKUP-NET] Claim lost for ${ref.key}. Reverting stats.`);
            onRollback();
        } else if (typeof onCommitted === 'function') {
            onCommitted(ref);
        }
    });
}

/**
 * Optimistically claims a consumable pickup via atomic database arbitration.
 * Handles instant local perception layers with network-tick transactional rollbacks.
 * @param {Room} roomObj - The current active room object context
 * @param {Food|MapPickup} item - The specific pickup object instance being touched
 * @param {Player} player - The local player data instance
 * @param {Function} [applyEffects] - Optional custom mutation routine (Used for Map objects)
 * @param {Object} [claimExtras] - Additional metadata fields to bake directly into the database payload
 * @param {Function} [onCommitted] - Callback executed *only* if the transaction definitively wins the claim
 */
function attemptItemPickup(roomObj, item, player, applyEffects, claimExtras, onCommitted) {
    if (!roomObj || !item || !player) return;

    const snapshot = preparePlayerSnapshot(player);
    const isConsumable = !applyEffects;

    function applyConsumableState() {
        item.active = false;
        player.hp = Math.min(100, player.hp + item.healAmount);
        player.mp = Math.min(100, player.mp + item.magicAmount);
        console.log(`[FOOD] Picked up ${item.value} (${item.label}). HP: ${Math.floor(player.hp)}, MP: ${Math.floor(player.mp)}`);
        triggerAudioFx('foodEat', 0.075);
    }

    const executeEffects = applyEffects || applyConsumableState;
    executeEffects();

    if (!isNetworkReady()) return;

    const ref = firebase.database().ref(PATHS.item(roomObj.roomId, item.uid));
    runItemArbitrationTransaction(
        ref,
        player,
        claimExtras,
        () => restorePlayerSnapshot(player, item, snapshot, isConsumable),
        onCommitted
    );
}

/**
 * Authoritatively processes a remote item pickup and executes state deactivations.
 * @param {string} roomId - Flat string identity of the target room
 * @param {string} itemUid - Unique registration ID string of the item instance
 * @param {Object} data - The raw snapshot values retrieved from the database
 */
function applyRemoteItemPickup(roomId, itemUid, data) {
    const item = findPickupInRoom(roomId, itemUid);
    if (!item) return;

    // Race Protection Guard
    item.remoteTaken = true; 
    if (item.active === false) return; // Already claimed locally

    item.active = false;
    console.log(`[PICKUP-NET] Remote pickup applied. Item ${itemUid} disabled.`);
}

// ==============================================================================
// PHASE 2 PROGRESSION KEYS - DISCONNECT RECOVERY SYSTEMS
// ==============================================================================

// ==============================================================================
// ⚠️ INVARIANT NOTICE — Used keys must PERSIST in the items tree
// Deliberately leaves {state:'used'} in RTDB and cancels the disconnect
// trigger, instead of deleting the node. Two systems depend on this:
//   1. resyncRoomItems(): a key is "on the ground" ONLY if its node is ABSENT.
//      Deleting used-key nodes here would resurrect spent keys at their
//      origin crates after a room re-subscribe. Silent, nasty bug.
//   2. applyRemoteKeyReturn() (child_removed): reacts to node DELETION.
//      A held key deletes on holder disconnect → respawn. A used key must
//      never delete → stays spent forever. The asymmetry is load-bearing.
// Do NOT "tidy up" this path by removing used-key nodes at phase transitions,
// match end, or anywhere else, without rewriting both consumers above.
// ==============================================================================
function consumeKeyAtLock(roomObj, keyUid) {
    if (!isNetworkReady() || !roomObj) return;


    const itemRef = firebase.database().ref(PATHS.item(roomObj.roomId, keyUid));
    
    // 🔒 THE ARM-CANCEL TRAP REMEDY: Cancel onDisconnect so the spent key doesn't respawn on logout
    cancelDisconnect(itemRef);
    //🟢 INVARIANT GUARD: MUST remain .update({ state: 'used' }) — NEVER replace with .remove().
    //🟢 Removing this node triggers child_removed -> applyRemoteKeyReturn() and causes
    //🟢 resyncRoomItems() to respawn a spent key back at its origin crate.
    itemRef.update({ state: 'used' });
    
    console.log(`[KEY-NET] Key ${keyUid} authoritatively used. Disconnect trigger lifted.`);
}

/**
 * Recovers a key's original drop reference from its spawning crate if missing from roomObj.pickups.
 */
function recoverKeyFromCrate(roomObj, itemUid) {
    if (!roomObj) return null;
    const containers = (roomObj.crates || []).concat(roomObj.NPCs || []);

    for (let i = 0; i < containers.length; i++) {
        const drop = containers[i].drop;
        if (drop && drop.uid === itemUid) {
            if (roomObj.pickups && roomObj.pickups.indexOf(drop) === -1) {
                roomObj.pickups.push(drop);
            }
            return drop;
        }
    }
    return null;
}

/**
 * Respawns a dropped key item back inside its original crate layout.
 * @param {string} roomId - String identity of the room
 * @param {string} itemUid - Registration database identifier key of the dropped item
 */
function applyRemoteKeyReturn(roomId, itemUid) {
    const roomObj = getRoomByRoomName(roomId);
    if (!roomObj) return;

    const item = findPickupInRoom(roomId, itemUid) || recoverKeyFromCrate(roomObj, itemUid);
    if (!item || item.active === true) return;

    item.remoteTaken = false;
    item.active = true;
    console.log(`📡 [NET-RX] Holder disconnected. Key ${item.value.toUpperCase()} respawned at its origin crate.`);
}

// ==============================================================================
// ROOM-SCOPED LISTENER TABLE + SUBSCRIPTION
// (The npc-related handlers below call into net03_NPC.js at runtime — safe.)
// ==============================================================================

/**
 * Modular room-scoped listener attachers.
 */
const ROOM_SCOPED_LISTENERS = [
    {
        path: (roomId) => PATHS.roomVectors(roomId),
        event: 'value',
        handler: (snapshot) => handleRoomVectorsSnapshot(snapshot)
    },
    {
        path: (roomId) => PATHS.roomShields(roomId),
        event: 'child_added',
        handler: (snapshot, activeRoom) => {
            if (activeRoom) applyRemoteShield(activeRoom, snapshot.key, snapshot.val(), false);
        }
    },
    {
        path: (roomId) => PATHS.roomShields(roomId),
        event: 'child_changed',
        handler: (snapshot, activeRoom) => {
            if (activeRoom) applyRemoteShield(activeRoom, snapshot.key, snapshot.val(), true);
        }
    },
    {
        path: (roomId) => PATHS.roomProjectiles(roomId),
        event: 'child_added',
        handler: (snapshot, activeRoom, roomId) => {
            const spawnData = snapshot.val();
            if (!spawnData || spawnData.ownerUid === LobbyState.uid || !activeRoom) return;

            const projKey = snapshot.key;
            if (activeRoom.projectiles.some((p) => p.projId === projKey)) return;
            const remoteProj = spawnRemoteProjectile(projKey, spawnData);
            if (remoteProj) {
                activeRoom.projectiles.push(remoteProj);
                const isFreshShot = (serverNow() - spawnData.timestamp) < 800 && transitionState === "none";
                if (isFreshShot && spawnData.ownerType !== 'NPC') {
                    playProjectileFireSound(spawnData.variant, null, roomId);
                } else if (isFreshShot && spawnData.ownerType === 'NPC' &&
                           typeof isRoomNpcAuthority === 'function' && !isRoomNpcAuthority(roomId)) {
                    // Host already played this cue locally in fire*(); guests
                    // reconstruct it from the spawn event.
                    playNpcProjectileFireSound(spawnData.variant, roomId, spawnData.ownerUid);
                }


                console.log(`📦 [NET-RX] Remote projectile spawned: ${projKey}`);
            }

        }
    },

    {
        path: (roomId) => PATHS.roomProjectiles(roomId),
        event: 'child_removed',
        handler: (snapshot, activeRoom) => {
            if (!activeRoom || !Array.isArray(activeRoom.projectiles)) return;
            const projKey = snapshot.key;
            for (let i = 0; i < activeRoom.projectiles.length; i++) {
                if (activeRoom.projectiles[i].projId === projKey) {
                    activeRoom.projectiles[i].active = false;
                    activeRoom.projectiles[i].projId = null;  // node already gone — skip redundant reclaim
                }
            }
        }
    },

    {
        path: (roomId) => PATHS.brokenCrates(roomId),
        event: 'child_added',
        handler: (snapshot, _activeRoom, roomId) => {
            const brokeAt = snapshot.val();
            if (typeof brokeAt === 'number') applyRemoteCrateBreak(roomId, snapshot.key, brokeAt);
        }
    },
    {
        path: (roomId) => PATHS.sprungTraps(roomId),
        event: 'child_added',
        handler: (snapshot, _activeRoom, roomId) => {
            applyRemoteTrapSpring(roomId, snapshot.key, snapshot.val());
        }
    },

    {
        path: (roomId) => PATHS.bubblePops(roomId),
        event: 'child_added',
        handler: (snapshot, _activeRoom, roomId) => {
            applyRemoteBubblePop(roomId, snapshot.key, snapshot.val());
        }
    },

    {
        path: (roomId) => PATHS.roomNpcs(roomId),
        event: 'value',
        handler: (snapshot, activeRoom) => {
            const incoming = snapshot.val() || {};
            const now = performance.now();
            const roomObj = activeRoom || getCurrentRoom();
    
            if (!roomObj || !isRoomNpcAuthority(roomObj.roomId)) {
                for (const uid in incoming) {
                    const next = incoming[uid];
                    const npc = roomObj ? getNpcByUid(roomObj, uid) : null;
                    if (npc) {
                        const prev = remoteNpcPoses[uid];
                        if (!prev || next.ts !== prev.ts) {
                            remoteNpcRxAt[uid] = now;
                            if (typeof enqueueNpcPose === 'function') {
                                enqueueNpcPose(uid, next);
                            } else {
                                npc.applyNpcDescriptor(next);
                            }
                        }

                    }
                }
            }
            remoteNpcPoses = incoming;
        }
    },

    {
        path: (roomId) => PATHS.killedNpcs(roomId),
        event: 'child_added',
        handler: (snapshot, _activeRoom, roomId) => {
            const rec = snapshot.val();
            const diedAt = (rec && typeof rec.diedAt === 'number') ? rec.diedAt : 0;
            applyRemoteNpcDeath(roomId, snapshot.key, rec, diedAt, false);
        }
    },
    {
        path: (roomId) => PATHS.npcCycleAnchors(roomId),
        event: 'value',
        handler: (snapshot, _activeRoom, roomId) => {
            handleNpcCycleAnchorsSnapshot(roomId, snapshot);
        }
    },

    {
        // 🟢 INVARIANT GUARD: Detach listeners ONLY — never call .remove() on items/<roomId>
        path: (roomId) => PATHS.items(roomId),
        event: 'child_added',
        handler: (snapshot, _activeRoom, roomId) => {
            applyRemoteItemPickup(roomId, snapshot.key, snapshot.val());
        }
    },
    {
        path: (roomId) => PATHS.items(roomId),
        event: 'child_removed',
        handler: (snapshot, _activeRoom, roomId) => {
            if (typeof applyRemoteKeyReturn === 'function') {
                applyRemoteKeyReturn(roomId, snapshot.key);
            }
        }
    }
];

function subscribeToCurrentRoomVectors() {
    if (!isNetworkReady()) return;

    detachListenersByScope('room');

    const activeRoom = GameState.roomObjArr[GameState.currentRoomIndex];
    const newRoomId = (activeRoom && activeRoom.roomId) ? activeRoom.roomId : null;
    if (!newRoomId) return;

    currentRoomId = newRoomId;
    remotePlayersData = {};
    remoteRxAt = {};
    remoteNpcPoses = {};
    remoteNpcRxAt = {};
    if (typeof clearNpcPoseBuffers === 'function') clearNpcPoseBuffers();


    for (let i = 0; i < ROOM_SCOPED_LISTENERS.length; i++) {
        const entry = ROOM_SCOPED_LISTENERS[i];
        attachListener(
            firebase.database().ref(entry.path(currentRoomId)),
            entry.event,
            function(snapshot) { entry.handler(snapshot, activeRoom, currentRoomId); },
            'room'
        );
    }

    console.log(`📡 [NET-RX] Subscribed: room_vectors/${currentRoomId}`);
    resyncRoomNPCs(currentRoomId).then(function() {
        resyncRoomItems(currentRoomId);
    });
    resyncRoomTraps(currentRoomId);
    resyncRoomShields(currentRoomId);
    resyncRoomProjectiles(currentRoomId);
}
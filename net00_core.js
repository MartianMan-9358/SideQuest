// =============================================================================
// net00_core.js — NETWORK CORE (loads FIRST: before net01_lobby.js, net02_sync.js, net03_NPC.js)
// =============================================================================
// Contains: Firebase config/init, PATHS, listener registry, clock sync state,
// heartbeat, readiness/host helpers, shared mutable state (declared ONCE here),
// vector serialization + transmission, focus recovery, host pruner, teardown.
//
// LOAD ORDER: net00_core.js -> net01_lobby.js -> net02_sync.js -> net03_NPC.js
//
// EXTERNAL DEPENDENCIES (defined elsewhere, called at runtime — safe with flat
// global scope as long as those files load at some point):
//   serverNow(), isOnline(), getCurrentRoom(), getCurrentRoomId(),
//   getRoomByRoomName(), isMissing(), GameState, LobbyState, PHASE,
//   PROJECTILE_VARIANTS, SHIELD (globals.js / engine.js / playerObj.js)
//
// MIGRATION MAP (what went where — remove these from the monolith as you cut):
//   net01_lobby.js: beginAuthFlow, switchToOfflineMode, attachGlobalSessionListeners,
//                   initializeLobbyOnline, resolveInitialLobbyPhase, subscribeToPhaseChanges,
//                   joinLiveGame, reseedLivePuzzleBits, restoreRejoinerPossession, enterLiveGame,
//                   handleConnectionChange, lockRefFor, attemptClaimTransaction,
//                   commitSelectionToServer, commitConfirmationToServer, releaseCharacterOnServer,
//                   handlePlayersUpdate, getSortedPlayers, refreshHostAuthority,
//                   processCharacterStates, pause block, detachLobbyListeners,
//                   aggregateAndBroadcastGlyphBits
//   net02_sync.js:  occupancy publishers/aggregators, puzzle-bit listeners, remote peers,
//                   projectiles, shields, crates/traps, items/keys, ROOM_SCOPED_LISTENERS,
//                   subscribeToCurrentRoomVectors, all resyncRoom* functions
//   net03_NPC.js:   descriptors, authority/election, headless sim, deaths/anchors,
//                   guest mirror, handleAllRoomVectorsSnapshot, npc events, resyncRoomNPCs
// =============================================================================

"use strict";

// ==============================================================================
// SHARED SESSION STATE — declared ONCE here. Later files READ/WRITE these but
// must NEVER re-declare them (duplicate let/const at top level = SyntaxError).
// ==============================================================================

let myPlayerRef = null;
let allPlayersRef = null;
let serverTimeOffset = 0;
let serverTimeOffsetResolved = false;

let authReady = false;
let myAuthUid = null;

const AUTH_TIMEOUT_MS = 3000;


// ==============================================================================
// CENTRALIZED FIREBASE LISTENER REGISTRY (Part 1 #1)
// ==============================================================================
const LISTENER_REGISTRY = [];

/**
 * Attaches a Firebase listener and records it in LISTENER_REGISTRY under a scope tag.
 * @param {firebase.database.Reference} ref - Target RTDB reference
 * @param {string} event - Event type ('value', 'child_added', 'child_changed', 'child_removed')
 * @param {Function} cb - Listener callback
 * @param {string} [scope='global'] - Lifecycle scope ('global' | 'lobby' | 'room')
 * @returns {firebase.database.Reference}
 */
function attachListener(ref, event, cb, scope = 'global') {
    if (!ref) return null;
    ref.on(event, cb);
    LISTENER_REGISTRY.push({ ref: ref, event: event, cb: cb, scope: scope });
    return ref;
}

/**
 * Detaches all listeners matching a given scope (or all listeners if scope is omitted).
 * @param {string} [scope] - Optional scope filter ('global' | 'lobby' | 'room')
 */
function detachListenersByScope(scope = null) {
    for (let i = LISTENER_REGISTRY.length - 1; i >= 0; i--) {
        const entry = LISTENER_REGISTRY[i];
        if (scope && entry.scope !== scope) continue;
        if (entry.ref) {
            entry.ref.off(entry.event, entry.cb);
        }
        LISTENER_REGISTRY.splice(i, 1);
    }
}


// ==============================================================================
// FIREBASE CLOUD CONFIGURATION & INITIALIZATION
// ==============================================================================
const firebaseConfig = {
    apiKey: "AIzaSyBob6ih_J7KlpYen9sG3kaVq4LKtmGOcts",
    authDomain: "logicmazemultiplayer.firebaseapp.com",
    databaseURL: "https://logicmazemultiplayer-default-rtdb.firebaseio.com",
    projectId: "logicmazemultiplayer",
    storageBucket: "logicmazemultiplayer.firebasestorage.app",
    messagingSenderId: "424603743682",
    appId: "1:424603743682:web:a0af70704158c49544d25b"
};

// Safely initialize the cloud transaction pipeline exactly once when file executes
if (typeof firebase !== 'undefined') {
    firebase.initializeApp(firebaseConfig);
    console.log("[Firebase] Cloud connection pipeline linked successfully.");
}

//const rtdb = firebase.database();

// PATHS.js - Minimal active firebase.database paths only
const PATHS = {
    //Host 
    hostUID:           ()=> 'hostUid',
    // --- LOBBY ---
    lobbyPlayers:       () => 'lobby/players',
    lobbyPlayer:        (playerUid) => `lobby/players/${playerUid}`,     // leaf = auth uid (owner-scoped)
    
    lobbyLocks:         () => 'lobby/character_locks',
    lobbyLock:          (charName) => `lobby/character_locks/${charName}`,
    
    // --- GAME STATE (root level, matching current code literals) ---
    gamePhase:          () => 'game/phase',
    gameSwitchBits:     () => 'game/switchBits',
    gameMapButtonBits:  () => 'game/mapButtonBits',
    gameGlyphBits:      () => 'game/glyphBits',
    gameBBEGBits:       () => 'game/BBEGBits',
    gamePlayers:        () => 'game/players',   
    gamePlayer:         (playerUid) => `game/players/${playerUid}`,      // leaf = auth uid (owner-scoped)
    
    // --- GLOBAL PAUSE (Multi-Client Open Authority System) ---
    gamePaused:          () => 'game/paused',

    // --- FORCE GROUP REFRESH (Debug hard-reset broadcast token) ---
    gameForceRefresh:    () => 'game/forceRefresh',


    // --- SWITCH OCCUPANCY (per-player physical press state) ---
    switchOccupancy:    () => 'game/switchOccupancy',
    switchOccupant:     (playerUid) => `game/switchOccupancy/${playerUid}`, // leaf = auth uid (owner-scoped)
    
    // --- SPATIAL TRACKING (root level, matching current code) ---
    roomVectors:        (roomId) => `room_vectors/${roomId}`,                          // container — room-level subscription
    roomRouting:        (roomId) => `room_routing/${roomId}`,                          // container
    roomVector:         (roomId, playerUid) => `room_vectors/${roomId}/${playerUid}`,  // leaf = player uid
    roomRouter:         (roomId, playerUid) => `room_routing/${roomId}/${playerUid}`,  // leaf = player uid

    // --- PROJECTILE SPAWN EVENTS (NEW) ---
    roomProjectiles:    (roomId) => `room_projectiles/${roomId}`,
    roomProjectile:     (roomId, projId) => `room_projectiles/${roomId}/${projId}`,

    // --- CRATE & TRAP SYNCHRONIZATION ---  (leaf keys are CRATE uids + break timestamps)
    brokenCrates:       (roomId) => `rooms/game/broken_crates/${roomId}`,
    brokenCrate:        (roomId, crateUid) => `rooms/game/broken_crates/${roomId}/${crateUid}`,
    sprungTraps:        (roomId) => `rooms/game/sprung_traps/${roomId}`,

    // --- BUBBLE POP EVENTS --- (trapped-condition release, PC-projectile authored; victim consumes + deletes)
    bubblePops:         (roomId) => `rooms/game/bubble_pops/${roomId}`,
    bubblePop:          (roomId, popId) => `rooms/game/bubble_pops/${roomId}/${popId}`,

    // --- NPC DEATH SYNCHRONIZATION --- (leaf keys are NPC uids + death records)
    killedNpcs:         (roomId) => `rooms/game/killed_npcs/${roomId}`,
    killedNpc:          (roomId, npcUid) => `rooms/game/killed_npcs/${roomId}/${npcUid}`,

    // --- NPC CYCLE CLOCK ANCHORS --- (persisted absolute wrapAt server timestamp)
    npcCycleAnchors:    (roomId) => `npc_cycle_anchors/${roomId}`,
    npcCycleAnchor:     (roomId, uid) => `npc_cycle_anchors/${roomId}/${uid}`,

    // --- ITEM PICKUP SYNCHRONIZATION ---
    itemsRoot:          () => 'items',
    items:              (roomId) => `items/${roomId}`,
    item:               (roomId, itemUid) => `items/${roomId}/${itemUid}`,  // ⚠️ leaf = ITEM uid, NOT a player uid!

    // --- PERSISTENT MECHANICS POSSESSION STORAGE (Volatilization Shields) ---
    possession:         (playerUid) => `game/possession/${playerUid}`,      // leaf = auth uid (owner-scoped)
    possessionRoot:     () => 'game/possession',

    // --- SHIELD DEPLOYMENT EVENTS (Per-Owner Slot) ---
    shieldsRoot:        () => 'room_shields',
    roomShields:        (roomId) => `room_shields/${roomId}`,
    roomShield:         (roomId, ownerUid) => `room_shields/${roomId}/${ownerUid}`,

    // --- FIREBASE INFRASTRUCTURE --These are temporary placeholders until NPC infrastrucure is in place.
    roomNpcs:    function(roomId) { return "room_npcs/" + roomId; },            // container (room-level subscription)
    roomNpc:     function(roomId, npcUid) { return "room_npcs/" + roomId + "/" + npcUid; },  // leaf
    npcEventsRoot: () => 'npc_events',
    npcEvents:     (roomId) => `npc_events/${roomId}`,
    npcEvent:      (roomId, eventId) => `npc_events/${roomId}/${eventId}`,

    // --- FIREBASE INFRASTRUCTURE ---
    connectionInfo:     () => '.info/connected'
};


// ==============================================================================
// GAME PLAYERS ROSTER CACHE + SESSION COUNT
// ==============================================================================

// Add global listener storage
let GAME_PLAYERS_LIST = {};
function getSessionPlayerCount() {
    
    // 1. Try the game roster first
    if (typeof firebase !== 'undefined' && isNetworkReady()) {
        // This will come from listener below
        if (GAME_PLAYERS_LIST && Object.keys(GAME_PLAYERS_LIST).length > 0) {
            let activeCount = 0;
            for (const uid in GAME_PLAYERS_LIST) {
                if (GAME_PLAYERS_LIST[uid].active !== false) activeCount++;
            }
            // Never return 0 from a populated roster — a transient all-inactive
            // state (backgrounded tab's socket parked, onDisconnect fired) must
            // not collapse the count. Fall through to the cached list instead.
            if (activeCount > 0) return activeCount;
        }
    }

    // 2. Fallback to cachedPlayerList (stale but better than nothing)
    if (typeof LobbyState !== 'undefined' && LobbyState.cachedPlayerList
        && LobbyState.cachedPlayerList.length > 0) {
        return LobbyState.cachedPlayerList.length;
    }

    // 3. Ultimate fallback
    if (GameState.playerArr && GameState.playerArr.length > 0) {
        return GameState.playerArr.length;
    }

    return 1;
}


// ==============================================================================
// HEARTBEAT
// ==============================================================================

let lastHeartbeatTime = 0;
const HEARTBEAT_RATE = 2000; // 2 seconds
const HEARTBEAT_TIMEOUT_MS = 10000; // 10 seconds before a peer is considered stale


function updateGamePlayerHeartbeat() {
    if (!isNetworkReady() || !GameState.player || !GameState.player.uid) return;
    if (performance.now() - lastHeartbeatTime < HEARTBEAT_RATE) return;

    const playerRef = firebase.database().ref(PATHS.gamePlayer(GameState.player.uid));
    
    playerRef.update({
        character: GameState.player.character || "Bayul",
        lastSeen: firebase.database.ServerValue.TIMESTAMP,
        active: true,
        currentRoom: getCurrentRoomId()
    });

    // Soft-disconnect preserves identity fields (character, uid) while marking peer inactive
    playerRef.onDisconnect().update({ active: false });


    lastHeartbeatTime = performance.now();
}


// ==============================================================================
// NETWORK READINESS / HOST AUTHORITY HELPERS
// (getHostID moved here from the old Section 5 — it is plumbing used everywhere)
// ==============================================================================

// True only when the Firebase SDK is present AND the session is online
function isNetworkReady() {
    return typeof firebase !== 'undefined' && isOnline();
}

// True only when this client is the authoritative host in an online session
function isHostClient() {
    return !!(GameState.player && GameState.player.isHost && isNetworkReady());
}

//(SHD) - alternative function to consider to avoid NPC related errors
// True only when this client is the authoritative host in an online session
/*
function isHostClient() {
    if (typeof npcSessionGraceUntil === 'number' && performance.now() < npcSessionGraceUntil) {
        return false;
    }
    return !!(GameState.player && GameState.player.isHost && isNetworkReady());
}
*/

/**
 * Authoritative host lookup that works across all phases.
 * Uses ONLY the roster — no baked-in flags, no broadcasts.
 * @returns {string|null} The unique Firebase UID of the current host player
 */
function getHostID() {
    // Single source of truth: the sorted roster, valid in every phase
    if (LobbyState && LobbyState.cachedPlayerList && LobbyState.cachedPlayerList.length > 0) {
        return LobbyState.cachedPlayerList[0].uid;
    }
    return null;
}


// ==============================================================================
// EPHEMERAL NODE + DISCONNECT HOOK UTILITIES
// ==============================================================================

// Set-and-forget broadcast: writes payload and arms removal on disconnect.
// ⚠️ EPHEMERAL ONLY — for records that should vanish when their author leaves.
// Projectiles and shields NO LONGER use this (they are persistent-by-design
// with TTL expiry). Persistent records (broken_crates, items) must NOT
// use this — resyncRoomItems reconciles against those surviving nodes.
function publishEphemeralNode(ref, payload) {
    ref.onDisconnect().remove();
    ref.set(payload);
}


function cancelDisconnect(refOrPath) {
    if (typeof firebase === 'undefined' || !refOrPath) return;
    const ref = (typeof refOrPath === 'string')
        ? firebase.database().ref(refOrPath)
        : refOrPath;
    ref.onDisconnect().cancel();
}


// ==============================================================================
// SHARED TX/RX CACHES & TIMING REGISTERS
// Declared once here; mutated freely by net01/net02/net03 (flat global scope).
// ==============================================================================

// Centralized transmit caches for occupancy publishers (echo-gate per system)
const OCCUPANCY_TX_CACHE = {
    switch: null,
    button: null,
    bbeg: null,
    reset() {
        this.switch = null;
        this.button = null;
        this.bbeg = null;
    }
};

// Centralized host-aggregator echo gates (onChange gate per system)
const AGG_TX_CACHE = {
    switch: null,
    mapButtons: null,
    bbeg: null,
    reset() {
        this.switch = null;
        this.mapButtons = null;
        this.bbeg = null;
    }
};

let remoteSwitchOccupancy = {};       // Host: uid -> occupancy bits from all peers
let remoteButtonOccupancy = {};       // uid -> button occupancy bits (populated from GAME_PLAYERS_LIST)
let lastBroadcastGlyphBits = null;    // Echo gate: prevent publish-loop feedback

let remotePlayersData = {};  // Local clean cache memory for remote observer reads
let remoteRxAt = {};         // uid -> performance.now() when that peer's packet last changed

let remoteAllRoomVectors = {};   // room_vectors snapshot across ALL rooms (NPC targeting)
let remoteAllRoomRxAt = {};      // uid -> performance.now() for cross-room extrapolation

let remoteNpcPoses = {};         // NPC guest mirror layer state
let remoteNpcRxAt = {};

let lastNetworkTxTime = 0;
const NETWORK_TX_RATE = 100; // Cap ROUTINE vector updates at 10x per second (urgent lane bypasses)
const VECTOR_DRIFT_PX = 12;                                  // dead-reckoning correction bound
const VECTOR_DRIFT_SQ_PX = VECTOR_DRIFT_PX * VECTOR_DRIFT_PX;

// Per-frame velocity jump that counts as "urgent" (deliberate input).
// ~37% of the 512px/s move speed: keyboard 8-way turns produce deltas >= ~392,
// curved slides produce ~60/frame at 60fps. Tune if move speed changes.
const VECTOR_URGENT_JUMP_PX = 192;
const VECTOR_URGENT_JUMP_SQ_PX = VECTOR_URGENT_JUMP_PX * VECTOR_URGENT_JUMP_PX;

let lastSwitchBroadcastTime = 0;
const SWITCH_BROADCAST_RATE = 100; // Throttle host broadcasts to 10x per second max

// Per-frame velocity tracker (updated EVERY frame, independent of sends)
let netCache_prevFrameVx = 0;
let netCache_prevFrameVy = 0;

// Persistent Vector State Tracking Caches
let netCache_lastSentX = NaN;
let netCache_lastSentY = NaN;
let netCache_lastSentAt = 0;
let netCache_lastSentVx = 0;
let netCache_lastSentVy = 0;
let netCache_lastSentState = 3;
let netCache_lastSentRoom = null;
let netCache_lastSentCond = 0;



// ─── HOISTED REALTIME REFERENCES ───
//let currentVectorsRef = null;
//let currentProjectileRef = null;   // ✅ Now persistent across room hops
//let currentShieldRef = null;
//let currentBrokenCratesRef = null; // ✅ Track broken crates across room hops
//let currentItemsRef = null;
let currentRoomId = null;


// ==============================================================================
// SERIALIZATION LAYER FOR CONDITIONAL REMOTE TRANSMISSIONS
// ==============================================================================

function packageRoomTransitionPayload(player) {
    return {
        uid: player.uid,
        currentRoom: getCurrentRoomId(), // Refactored
        timestamp: serverNow()
    };
}

function packageVectorChangePayload(player) {
    return {
        uid: player.uid,
        character: player.character || "Bayul",
        originX: Math.round(player.x),
        originY: Math.round(player.y),
        vx: Math.round(player.velocity.x),
        vy: Math.round(player.velocity.y),
        state: player.state,
        conditions: packPlayerConditions(player),
        currentRoom: getCurrentRoomId(),
        timestamp: serverNow()
    };
}


/**
 * Checks your resolved movement states and fires structural packets cleanly.
 * Dispatched on every update tick safely after local positions have resolved.
 */
function checkNetworkVectorTransmission() {
    if (!isNetworkReady() || typeof LobbyState === 'undefined') return;

    const p = GameState.player;
    const currentRoomId = getCurrentRoomId(); // 👑 DRY Refactor Retained

    // 🔍 Has our room location changed?
    if (currentRoomId !== netCache_lastSentRoom) {
        const transitionPayload = packageRoomTransitionPayload(p);
        const routerRef = firebase.database().ref(PATHS.roomRouter(currentRoomId, p.uid));
        
        routerRef.set(transitionPayload);
        
        // 🔒 DISCONNECT FIX: Remove transition payload on unexpected dropout
        routerRef.onDisconnect().remove();
        firebase.database().ref(PATHS.gamePlayer(p.uid)).child('currentRoom').set(currentRoomId);

        if (netCache_lastSentRoom) {
            firebase.database().ref(PATHS.roomRouter(netCache_lastSentRoom, p.uid)).remove();
            firebase.database().ref(PATHS.roomVector(netCache_lastSentRoom, p.uid)).remove();
        }
        resetVectorTxCaches();
        netCache_lastSentRoom = currentRoomId;
    }

    // 🔍 Compare rounded velocity + dead-reckoned prediction against true local state
    const nowMs = performance.now();
    const roundVx = Math.round(p.velocity.x);
    const roundVy = Math.round(p.velocity.y);

    // Per-frame jump: separates discrete input turns (large instant deltas)
    // from curved-contact slides (small continuous deltas).
    const frameJumpSq = getSquaredDistance(netCache_prevFrameVx, netCache_prevFrameVy, roundVx, roundVy);
    netCache_prevFrameVx = roundVx;
    netCache_prevFrameVy = roundVy;

    const elapsedSec = Math.max(0, (nowMs - netCache_lastSentAt) / 1000);
    const pred = isNaN(netCache_lastSentX)
        ? { x: p.x, y: p.y }
        : predictExtrapolatedPosition(netCache_lastSentX, netCache_lastSentY,
                                      netCache_lastSentVx, netCache_lastSentVy, elapsedSec);
    const posDrifted = (getSquaredDistance(p.x, p.y, pred.x, pred.y) > VECTOR_DRIFT_SQ_PX);

    const currentCond  = packPlayerConditions(p);
    const vxChanged    = (roundVx !== netCache_lastSentVx);
    const vyChanged    = (roundVy !== netCache_lastSentVy);
    const stateChanged = (p.state !== netCache_lastSentState);
    const condChanged  = (currentCond !== netCache_lastSentCond);

    // URGENT lane — ships immediately, ignores NETWORK_TX_RATE:
    //   • full stops / starts from rest
    //   • large instant velocity jumps (keyboard turns, knockback impulses)
    //   • state / condition flips
    // ROUTINE lane — capped at NETWORK_TX_RATE (10Hz): curved slides and
    // dead-reckoning drift corrections.
    const stopped    = (roundVx === 0 && roundVy === 0);
    const wasStopped = (netCache_lastSentVx === 0 && netCache_lastSentVy === 0);
    const urgent = (stopped !== wasStopped)
        || (frameJumpSq > VECTOR_URGENT_JUMP_SQ_PX)
        || stateChanged
        || condChanged;
    const txAllowed = urgent || (nowMs - lastNetworkTxTime >= NETWORK_TX_RATE);

    if ((vxChanged || vyChanged || stateChanged || condChanged || posDrifted) && txAllowed) {
        lastNetworkTxTime = nowMs;
        netCache_lastSentX = Math.round(p.x);
        netCache_lastSentY = Math.round(p.y);
        netCache_lastSentAt = nowMs;
        netCache_lastSentVx = roundVx;
        netCache_lastSentVy = roundVy;
        netCache_lastSentState = p.state;
        netCache_lastSentCond = currentCond;

        const vectorPayload = packageVectorChangePayload(p);

        const vectorRef = firebase.database().ref(PATHS.roomVector(currentRoomId, p.uid));
        
        vectorRef.set(vectorPayload);
        
        // 🔒 DISCONNECT FIX: Scrub orphaned vector paths instantly if client crashes mid-room
        vectorRef.onDisconnect().remove();
        
        console.log(`📡 [NET-TX] On-Change Vector Fired: (${p.velocity.x}, ${p.velocity.y})`);
    }
}


// ==============================================================================
// FOCUS RECOVERY — Time-Discontinuity Resync
// Runs when the local tab regains visibility after being throttled.
// ==============================================================================

/**
 * Focus recovery sub-routines.
 */
function purgeStaleRemoteProjectiles(roomObj) {
    if (!roomObj || !roomObj.projectiles) return;
    const trueServerNow = serverNow();
    roomObj.projectiles = roomObj.projectiles.filter(function(p) {
        if (!p || p.ownerType !== 'Remote') return true;
        if (typeof p.spawnTimestamp !== 'number') return false;
        return (trueServerNow - p.spawnTimestamp) < ((p.maxLifetime || 3.0) * 1000);
    });
}

let combatPruneTimerId = null;
const COMBAT_PRUNE_INTERVAL_MS = 5000;

/**
 * Host-only sweep: removes persistent projectile/shield records whose TTL has
 * clearly passed, so abandoned rooms don't accumulate dead nodes. Generous
 * grace margins avoid racing live gameplay or RTDB security rule windows.
 */
function pruneExpiredCombatRecords() {
    if (!isHostClient()) return;
    for (let i = 0; i < GameState.roomObjArr.length; i++) {
        const roomObj = GameState.roomObjArr[i];
        if (!roomObj || !roomObj.roomId) continue;

        firebase.database().ref(PATHS.roomProjectiles(roomObj.roomId)).once('value')
            .then(snap => {
                snap.forEach(child => {
                    const d = child.val();
                    if (!d || typeof d.timestamp !== 'number') return;
                    const variant = PROJECTILE_VARIANTS[d.variant] || PROJECTILE_VARIANTS.standard;
                    const ttlMs = ((variant.maxLifetime || 3.0) + 8) * 1000; // > 10s rule window
                    if (serverNow() - d.timestamp > ttlMs) {
                        child.ref.remove().catch(() => {});
                    }
                });
            })
            .catch(() => {});

        firebase.database().ref(PATHS.bubblePops(roomObj.roomId)).once('value')
            .then(snap => {
                snap.forEach(child => {
                    const d = child.val();
                    if (!d || typeof d.poppedAt !== 'number') return;
                    if (serverNow() - d.poppedAt > 30000) {   // >> 2s accept window; unmistakably stale
                        child.ref.remove().catch(() => {});
                    }
                });
            })
            .catch(() => {});

        firebase.database().ref(PATHS.roomShields(roomObj.roomId)).once('value')
            .then(snap => {
                snap.forEach(child => {
                    const d = child.val();
                    if (!d || typeof d.deployedAt !== 'number') return;
                    const dur = (typeof d.duration === 'number') ? d.duration : SHIELD.DURATION_SECONDS;
                    const ttlMs = (dur + 22) * 1000; // > 30s rule window
                    if (serverNow() - d.deployedAt > ttlMs) {
                        child.ref.remove().catch(() => {});
                    }
                });
            })
            .catch(() => {});
    }
}

function startCombatRecordPruner() {
    if (combatPruneTimerId !== null) return;
    combatPruneTimerId = setInterval(pruneExpiredCombatRecords, COMBAT_PRUNE_INTERVAL_MS);
    console.log('[COMBAT-NET] Persistent record pruner started.');
}


function resetVectorTxCaches() {
    netCache_prevFrameVx = 0;
    netCache_prevFrameVy = 0;
    netCache_lastSentX = NaN;
    netCache_lastSentY = NaN;
    netCache_lastSentAt = 0;
    netCache_lastSentVx = NaN;
    netCache_lastSentVy = NaN;
    netCache_lastSentState = null;
    netCache_lastSentRoom = null;
    netCache_lastSentCond = null;
    lastNetworkTxTime = 0;
}


function resyncAfterBackgroundReturn() {
    console.log("🎮 [FOCUS] Tab regained focus. Re-synchronizing real-time world space.");
    // Re-assert presence before the next aggregation pass reads the roster.
    lastHeartbeatTime = 0;                 // bypass the HEARTBEAT_RATE throttle
    if (typeof updateGamePlayerHeartbeat === 'function') updateGamePlayerHeartbeat();
    purgeStaleRemoteProjectiles(getCurrentRoom());
    resetVectorTxCaches();

    if (typeof subscribeToCurrentRoomVectors === 'function') {
        subscribeToCurrentRoomVectors();
    }
}


// ==============================================================================
// GLOBAL TEARDOWN
// ==============================================================================

function detachNetworkListeners() {
    if (!isNetworkReady()) return;

    detachListenersByScope(); // Detaches 'room', 'lobby', and 'global' listeners cleanly

    myPlayerRef = null;
    allPlayersRef = null;
    remoteNpcPoses = {};
    remoteNpcRxAt = {};

    // Server disconnect cleanup hooks
    cancelDisconnect(PATHS.hostUID());
    cancelDisconnect(PATHS.gamePaused());

    console.log("[Network] All active server listeners cleanly detached.");
}
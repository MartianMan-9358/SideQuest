// =============================================================================
// net03_NPC.js — NPC NETWORK LAYER (loads LAST: after net00, net01, net02)
// =============================================================================
// Contains: cross-room vector snapshot (for out-of-room NPC targeting), NPC
// hit/event pipeline, pose descriptors, host-authority election + session grace,
// headless 10 Hz simulation driver, adoption/publication, death records + cycle
// anchors, and the guest mirror layer (pose RX + room reconcile).
//
// LOAD ORDER: net00_core.js -> net01_lobby.js -> net02_sync.js -> net03_NPC.js
//
// DEPENDS ON (net00_core.js): PATHS, isNetworkReady, isHostClient, attachListener,
//   cancelDisconnect, remoteAllRoomVectors, remoteAllRoomRxAt, remoteNpcPoses,
//   remoteNpcRxAt, currentRoomId, GAME_PLAYERS_LIST
//   (⚠️ remoteNpcPoses / remoteNpcRxAt are DECLARED IN NET00 — do not re-declare here)
//
// STATE WRITTEN BY OTHER FILES: refreshHostAuthority (net01) writes
//   npcSessionGraceUntil, headlessAdoptedRooms, npcDescSigCache, adoptingRooms.
//   Those variables are declared ONCE, here.
//
// CALLS ACROSS FILES AT RUNTIME (safe — all scripts parsed before any runs):
//   <- net01_lobby.js: attachGlobalSessionListeners wires handleAllRoomVectorsSnapshot
//                      and processAllNpcEventsFromRoot
//   <- net02_sync.js:  ROOM_SCOPED_LISTENERS wire the roomNpcs/killedNpcs/anchors
//                      handlers; subscribeToCurrentRoomVectors calls resyncRoomNPCs
//   -> engine/npcObjs: GameState, LobbyState, PHASE, getRoomByRoomName,
//                      getCurrentRoom, getNpcByUid, getTileCenterPx, transitionState,
//                      spawnCrateDropItem, triggerAudioFx, applyPlayerConditionsMask,
//                      serverNow, npc methods (applyNpcDescriptor, describeMove,
//                      wake, applyDamage, applyCycleAnchor, isContainerOpened)
// =============================================================================

"use strict";

// ==============================================================================
// CROSS-ROOM VECTOR SNAPSHOT (global feed — out-of-room NPC extrapolation)
// ==============================================================================

/**
 * Updates global cross-room player vectors and records monotonic receive timestamps
 * for out-of-room NPC extrapolation.
 */
function handleAllRoomVectorsSnapshot(snapshot) {
    const incomingAll = snapshot.val() || {};
    const now = performance.now();

    for (const roomKey in incomingAll) {
        const roomVecs = incomingAll[roomKey] || {};
        const prevRoomVecs = remoteAllRoomVectors[roomKey] || {};
        for (const uid in roomVecs) {
            const inc = roomVecs[uid];
            const prv = prevRoomVecs[uid];
            if (!prv || inc.timestamp !== prv.timestamp || inc.originX !== prv.originX || inc.originY !== prv.originY) {
                remoteAllRoomRxAt[uid] = now;
            }
        }
    }
    remoteAllRoomVectors = incomingAll;
}

// ==============================================================================
// NPC HIT / EVENT PIPELINE (guests push events; host authority consumes them)
// ==============================================================================

function reportNpcHitToAuthority(roomId, npcUid, damage) {
    if (!isNetworkReady() || !roomId || !npcUid) return;

    firebase.database().ref(PATHS.npcEvents(roomId)).push({
        type: 'hit',
        npcUid: npcUid,
        dmg: damage || 0,
        byUid: LobbyState.uid
    }).catch(function(err) {
        console.error("[NPC-EVT] Push failed:", err);
    });
}

function processNpcEventSnapshot(roomId, snapshot) {
    const ev = snapshot.val();
    if (!ev || !ev.npcUid) {
        snapshot.ref.remove();
        return;
    }

    const roomObj = getRoomByRoomName(roomId);
    if (!roomObj || !roomObj.NPCs) return;

    const npc = roomObj.NPCs.find(function(n) { return n && n.uid === ev.npcUid; });
    if (npc && npc.active && npc.aiState !== 'dead') {
        if (npc.aiState === 'idle' && typeof npc.wake === 'function') {
            npc.wake();
        }
        
        if (typeof ev.dmg === 'number' && ev.dmg > 0 && typeof npc.applyDamage === 'function') {
            npc.applyDamage(ev.dmg, ev.byUid);
        } else if (typeof npc.onRemoteHit === 'function') {
            npc.onRemoteHit(ev.byUid);
        }


        touchNpcDescriptor(npc, roomId);
    }


    snapshot.ref.remove().catch(function(err) {
        console.warn("[NPC-EVT] Cleanup failed:", err);
    });
}

function processAllNpcEventsFromRoot(rootVal) {
    if (!isNetworkReady()) return;
    for (const roomId in rootVal) {
        if (!isRoomNpcAuthority(roomId)) continue;   // guests ignore every room
        const events = rootVal[roomId];
        if (!events) continue;
        for (const evtId in events) {
            const key = roomId + '/' + evtId;
            if (processedNpcEventKeys[key]) continue;
            processedNpcEventKeys[key] = true;
            processNpcEventSnapshot(roomId, {
                key: evtId,
                val: function() { return events[evtId]; },
                ref: firebase.database().ref(PATHS.npcEvent(roomId, evtId))
            });
        }
    }
    for (const key in processedNpcEventKeys) {
        const slash = key.indexOf('/');
        const roomId = key.substring(0, slash);
        const evtId  = key.substring(slash + 1);
        if (!rootVal[roomId] || !rootVal[roomId][evtId]) delete processedNpcEventKeys[key];
    }
}

// ==============================================================================
// NPC POSE TRANSMISSION (host-authoritative, mirrors the vector TX pattern)
// ==============================================================================

const npcDescSigCache = {};

function buildNpcDescriptor(npc, move) {
    const settled = !move;
    const d = {
        fx: settled ? npc.tx : move.fx,
        fy: settled ? npc.ty : move.fy,
        tx: settled ? npc.tx : move.toTx,
        ty: settled ? npc.ty : move.toTy,
        t0: (!settled && typeof move.startTs === 'number') ? move.startTs : firebase.database.ServerValue.TIMESTAMP,
        dur: settled ? 100 : clamp(move.durationMs, 80, 5000),
        s: npc.aiState,
        hp: npc.hp,
        ts: firebase.database.ServerValue.TIMESTAMP,
        wu: (move && move.windupMs) ? move.windupMs : null,
        tp: (move && move.tp) ? true : null,
        ln: (move && move.linear) ? true : null
    };
    const extras = (typeof npc.getNpcPoseExtras === 'function') ? npc.getNpcPoseExtras() : null;
    if (extras) {
        // RTDB .set() rejects payloads containing undefined — strip them so
        // uninitialized extras never drop the whole position/state/hp descriptor.
        for (const k in extras) {
            if (extras[k] !== undefined) d[k] = extras[k];
        }
    }
    return d;

}

function publishNpcDescriptor(npc, roomId) {
    if (!isNetworkReady() || !isRoomNpcAuthority(roomId)) return;
    if (npc.aiState === 'dead') return;
    const move = (typeof npc.describeMove === 'function') ? npc.describeMove() : null;
    const d = buildNpcDescriptor(npc, move);
    const sig = [d.s, d.hp, d.fx, d.fy, d.tx, d.ty, d.dur, d.wu, d.tp, d.ln,
                 d.fa ?? '', d.tu ?? '', d.tc ?? '', d.cw ?? '',
                 d.aa ?? '', d.ad ?? '',
                 d.fs ?? '', d.da ?? '', d.fv ?? '', d.ft0 ?? '',
                 d.px0 ?? '', d.py0 ?? '', d.px1 ?? '', d.py1 ?? '',
                 d.bkTrk ?? '', d.bkAtt ?? '', d.bkMaxHp ?? ''].join('|');

    if (npcDescSigCache[npc.uid] === sig) return;
    npcDescSigCache[npc.uid] = sig;
    firebase.database().ref(PATHS.roomNpc(roomId, npc.uid)).set(d);
}


function touchNpcDescriptor(npc, roomId) {
    if (!isNetworkReady() || !isRoomNpcAuthority(roomId)) return;
    if (npc.aiState === 'dead') return;
    const pose = (typeof npc.getNpcPoseExtras === 'function')
        ? (npc.getNpcPoseExtras() || {})
        : {};
    firebase.database().ref(PATHS.roomNpc(roomId, npc.uid)).update(Object.assign({
        hp: npc.hp,
        s: npc.aiState,
        ts: firebase.database.ServerValue.TIMESTAMP
    }, pose));
}


// ==============================================================================
// AUTHORITY ELECTION, GRACE WINDOW, HEADLESS DRIVER STATE
// ==============================================================================

const NPC_SESSION_GRACE_MS = 1000;   // settle window ONLY on a host swap
const NPC_HEADLESS_TICK_MS = 100;    // 10 Hz background sim cadence
let npcSessionGraceUntil = 0;
let npcHeadlessTimerId = null;
let npcLastHeadlessTick = 0;
const headlessAdoptedRooms = {};     // roomId -> true once adopted this session
const processedNpcEventKeys = {};    // "roomId/evtId" dedupe for the root event listener
let isHeadlessSimTick = false;       // true while the host simulates rooms it isn't in (mutes audio)


function getRoomOccupantsSorted(roomId) {
    if (!roomId) return [];
    if (!isNetworkReady()) {
        return (GameState.player && GameState.player.roomId === roomId) ? [GameState.player.uid] : [];
    }

    const roster = (typeof LobbyState !== 'undefined' && Array.isArray(LobbyState.cachedPlayerList))
        ? LobbyState.cachedPlayerList
        : [];
    const occupants = [];

    for (let i = 0; i < roster.length; i++) {
        const uid = roster[i].uid;
        if (uid === LobbyState.uid) {
            if (GameState.player && GameState.player.roomId === roomId) {
                occupants.push(uid);
            }
        } else {
            const prof = GAME_PLAYERS_LIST[uid];
            if (prof && prof.active !== false && prof.currentRoom === roomId) {
                occupants.push(uid);
            }
        }
    }
    return occupants;
}

function disarmNpcDisconnectHooks(roomId) {
    if (!isNetworkReady() || !roomId) return;
    const roomObj = getRoomByRoomName(roomId);
    if (!roomObj || !roomObj.NPCs) return;

    for (let i = 0; i < roomObj.NPCs.length; i++) {
        const npc = roomObj.NPCs[i];
        if (npc && npc.uid) {
            cancelDisconnect(PATHS.roomNpc(roomId, npc.uid));
        }
    }
}



const adoptingRooms = {};      // roomId -> true while initial RTDB adoption read is in flight

function isRoomNpcAuthority(roomId) {
    if (!roomId) return false;
    if (!isNetworkReady()) return true;                          // offline: local is boss
    if (adoptingRooms[roomId]) return false;
    if (performance.now() < npcSessionGraceUntil) return false;  // only after a HOST swap
    return isHostClient();                                       // one election per SESSION
}




function broadcastNpcPoses(roomObj, bypassThrottle = false) {
    if (!isNetworkReady() || !roomObj || !roomObj.NPCs) return;
    if (!isRoomNpcAuthority(roomObj.roomId)) return;

    for (let i = 0; i < roomObj.NPCs.length; i++) {
        const npc = roomObj.NPCs[i];
        if (!npc || npc.aiState === 'dead') continue;
        if (bypassThrottle) delete npcDescSigCache[npc.uid];
        publishNpcDescriptor(npc, roomObj.roomId);
    }
}


function runHeadlessNpcSimulation() {
    if (!GameState.player || GameState.phase === PHASE.LOBBY) return;
    if (GameState.isGlobalPaused) return;
    if (transitionState !== 'none') return;
    if (!isHostClient()) return;

    const now = performance.now();
    const dtSeconds = (npcLastHeadlessTick > 0)
        ? Math.min(0.5, (now - npcLastHeadlessTick) / 1000)
        : NPC_HEADLESS_TICK_MS / 1000;
    npcLastHeadlessTick = now;

    isHeadlessSimTick = true;
    try {
        for (let i = 0; i < GameState.roomObjArr.length; i++) {
            const roomObj = GameState.roomObjArr[i];
            if (!roomObj || !roomObj.NPCs || roomObj.NPCs.length === 0) continue;
            if (roomObj.roomId === currentRoomId) continue;             // viewed room: 60fps in engine loop
            if (!isRoomObservedByAnyPlayer(roomObj.roomId)) continue;   // empty classroom: don't grade

            // First touch this session: adopt deaths, anchors, and poses BEFORE simulating
            if (!headlessAdoptedRooms[roomObj.roomId]) {
                headlessAdoptedRooms[roomObj.roomId] = true;
                resyncRoomNPCs(roomObj.roomId).then(function() {
                    forcePublishAllNpcPoses(roomObj);
                });
                continue;
            }
            if (adoptingRooms[roomObj.roomId]) continue;

            for (let j = 0; j < roomObj.NPCs.length; j++) {

                const npc = roomObj.NPCs[j];
                if (!npc || !npc.active) continue;
                npc.update(dtSeconds, roomObj);
            }
            broadcastNpcPoses(roomObj);
        }
    } finally {
        isHeadlessSimTick = false;
    }
}



function startHeadlessNpcDriver() {
    if (npcHeadlessTimerId !== null) return;
    npcLastHeadlessTick = 0;
    npcHeadlessTimerId = setInterval(runHeadlessNpcSimulation, NPC_HEADLESS_TICK_MS);
    console.log('[NPC-NET] Headless host sim driver started (all occupied rooms).');
}


function isStaleMovingNpcDescriptor(d) {
    if (!d || typeof d.t0 !== 'number') return true;
    const isSettled = (typeof d.tx === 'number' && typeof d.ty === 'number' &&
                       d.fx === d.tx && d.fy === d.ty);
    if (isSettled) return false;
    return serverTimeOffsetResolved && (serverNow() - d.t0) > NPC_POSE_STALE_MS;
}

/**
 * Hard-snaps local NPC state from the RTDB pose snapshot.
 * Never lerps, kills in-flight hops/knockback, and sets the staleness watermark.
 */
function adoptNpcStateFromRoomPoses(roomId, cb) {

    if (!isNetworkReady() || !roomId) {
        if (cb) cb();
        return;
    }

    adoptingRooms[roomId] = true;

    firebase.database().ref(PATHS.roomNpcs(roomId)).once('value').then(function(snap) {
        const roomObj = getRoomByRoomName(roomId);
        if (roomObj && roomObj.NPCs) {
            const descriptors = snap.val() || {};
            for (let i = 0; i < roomObj.NPCs.length; i++) {
                const npc = roomObj.NPCs[i];
                if (!npc || npc.aiState === 'dead') continue;

                const desc = descriptors[npc.uid];
                if (!desc) continue;
                // Stale-session guard: allow settled poses (fx === tx && fy === ty) at any age;
                // only reject ancient in-motion descriptors.
                if (isStaleMovingNpcDescriptor(desc)) continue;

                npc.lastDescMoveKey = null;

                npc.lastAdoptTs = 0;
                npc.applyNpcDescriptor(desc);


                // Promote in-flight guest tween into live authority hop so it finishes smoothly
                if (npc.remoteHop) {
                    npc.hop = {
                        t: npc.remoteHop.t,
                        duration: npc.remoteHop.duration,
                        fromX: npc.remoteHop.fromX,
                        fromY: npc.remoteHop.fromY,
                        toX: npc.remoteHop.toX,
                        toY: npc.remoteHop.toY,
                        toTx: npc.remoteHop.toTx,
                        toTy: npc.remoteHop.toTy,
                        tp: !!npc.remoteHop.tp
                    };
                    npc.remoteHop = null;
                }
            }
        }
        adoptingRooms[roomId] = false;
        if (cb) cb();
    }).catch(function(err) {
        console.warn("[NPC-NET] Adopt failed:", err);
        adoptingRooms[roomId] = false;
        if (cb) cb();
    });
}



/**
 * Publishes every live NPC's pose once, bypassing rate/dedupe caches,
 * so mirrors converge immediately upon authority acquisition.
 */
function forcePublishAllNpcPoses(roomObj) {
    if (!roomObj || !roomObj.NPCs) return;
    resetNpcTxCaches();
    broadcastNpcPoses(roomObj, true);
}


/**
 * Persists final settled NPC poses before leaving a room and resets local authority cache.
 * Must be called BEFORE GameState.currentRoomIndex changes.
 */
function persistFinalNpcPoses(roomId) {
    if (!roomId) return;
    if (!isNetworkReady() || !isRoomNpcAuthority(roomId)) return;

    const roomObj = getRoomByRoomName(roomId);
    if (!roomObj || !roomObj.NPCs) return;

    for (let i = 0; i < roomObj.NPCs.length; i++) {
        const npc = roomObj.NPCs[i];
        if (!npc || npc.aiState === 'dead') continue;

        if (npc.hop) {
            if (typeof npc.hop.toTx === 'number') npc.tx = npc.hop.toTx;
            if (typeof npc.hop.toTy === 'number') npc.ty = npc.hop.toTy;
            const c = getTileCenterPx(npc.tx, npc.ty);
            npc.x = c.x; npc.y = c.y; npc.cx = c.x; npc.cy = c.y;
            npc.hop = null;
        }
        const d = buildNpcDescriptor(npc, null);   // d.s = live aiState
        d.hp = npc.hp;

        const ref = firebase.database().ref(PATHS.roomNpc(roomId, npc.uid));
        cancelDisconnect(ref);
        ref.set(d);
    }
    console.log(`[NPC-NET] Final settled descriptors persisted for ${roomId}`);
}



function resetNpcTxCaches() {
    for (const k in npcDescSigCache) delete npcDescSigCache[k];
    const roomObj = typeof getCurrentRoom === 'function' ? getCurrentRoom() : null;
    if (roomObj && roomObj.NPCs) {
        for (let i = 0; i < roomObj.NPCs.length; i++) {
            const n = roomObj.NPCs[i];
            if (n) {
                n.lastDescMoveKey = null;
                n.lastAdoptTs = 0;
            }
        }
    }
}


// ==============================================================================
// SIMULATION TARGETING HELPERS (in-room players + out-of-room ghosts)
// ==============================================================================

/**
 * Iterates every connected player physically located in roomId.
 * Locals/in-room peers come from GameState.playerArr; out-of-room players are
 * lightweight ghosts extrapolated from the global room_vectors snapshot.
 */
function buildGhostPlayerFromVector(uid, d) {
    const age = Math.max(0, (performance.now() - (remoteAllRoomRxAt[uid] || performance.now())) / 1000);
    const ghost = {
        uid: uid,
        x: d.originX + (d.vx || 0) * age,
        y: d.originY + (d.vy || 0) * age,
        radius: 32,    // <-MAGIC NUMBER matches Player constructor radius (playerObj.js)
        active: true,
        isGhost: true
    };
    if (typeof d.conditions === 'number') {
        applyPlayerConditionsMask(ghost, d.conditions);
    }
    return ghost;
}

function forEachPlayerInRoom(roomId, fn) {
    const seenUids = new Set();

    if (GameState.player && GameState.player.roomId === roomId) {
        seenUids.add(GameState.player.uid);
        fn(GameState.player);
    }

    // In-room peers with full fidelity
    if (GameState.playerArr) {
        for (let i = 0; i < GameState.playerArr.length; i++) {
            const p = GameState.playerArr[i];
            if (!p || seenUids.has(p.uid)) continue;
            if (p.active === true && p.roomId === roomId) {
                seenUids.add(p.uid);
                fn(p);
            }
        }
    }

    // Out-of-room ghosts (host-wide sim targeting only)
    if (isNetworkReady() && remoteAllRoomVectors) {
        const roomVecs = remoteAllRoomVectors[roomId] || {};
        for (const uid in roomVecs) {
            if (seenUids.has(uid) || !roomVecs[uid]) continue;
            seenUids.add(uid);
            fn(buildGhostPlayerFromVector(uid, roomVecs[uid]));
        }
    }
}


/**
 * True if any connected player is currently in roomId.
 * Reads the global roster — NOT peer.active, which means "in MY room".
 */
function isRoomObservedByAnyPlayer(roomId) {
    if (GameState.player && GameState.player.roomId === roomId) return true;
    if (!isNetworkReady()) return false;
    for (const uid in GAME_PLAYERS_LIST) {
        const prof = GAME_PLAYERS_LIST[uid];
        if (prof && prof.active !== false && prof.currentRoom === roomId) return true;
    }
    return false;
}


// ==============================================================================
// DEATH RECORDS & CYCLE ANCHORS (persistent — no onDisconnect)
// ==============================================================================

/**
 * Persistent death record — the Crimic equivalent of broadcastCrateBreak().
 * NO onDisconnect arm: a killed Crimic must stay dead across host swaps and re-joins.
 * Stores the death position so replays draw the CrateDestroyed residue in the right spot.
 */

function broadcastNpcDeath(roomObj, npc) {
    if (!isNetworkReady() || !roomObj || !npc) return;
    if (!isRoomNpcAuthority(roomObj.roomId)) return;

    cancelDisconnect(PATHS.roomNpc(roomObj.roomId, npc.uid));

    firebase.database().ref(PATHS.roomNpc(roomObj.roomId, npc.uid)).remove();

    firebase.database().ref(PATHS.killedNpc(roomObj.roomId, npc.uid))
        .set({
            diedAt: firebase.database.ServerValue.TIMESTAMP,
            x: Math.round(npc.x),
            y: Math.round(npc.y)
        })
        .catch(function(err) { console.error("[NPC-TX] Failed to broadcast death:", err); });
}

// Persistent anchor: the NPC's cycle wraps at absolute server time `wrapAt`.
// No onDisconnect — an anchor is as durable as the pose it describes, and
// adoption/late-join resync reads it back.
function publishNpcCycleAnchor(roomId, npcUid, wrapAt) {
    if (!isNetworkReady() || !isRoomNpcAuthority(roomId)) return;
    firebase.database().ref(PATHS.npcCycleAnchor(roomId, npcUid))
        .set({ wrapAt: wrapAt })
        .catch(function(err) { console.error("[NPC-ANCHOR-TX]", err); });
}

function handleNpcCycleAnchorsSnapshot(roomId, snap) {
    const roomObj = getRoomByRoomName(roomId);
    if (!roomObj || !roomObj.NPCs) return;
    snap.forEach(function(child) {
        const data = child.val();
        const npc = roomObj.NPCs.find(function(n) { return n && n.uid === child.key; });
        if (npc && typeof npc.applyCycleAnchor === 'function') {
            npc.applyCycleAnchor(data && data.wrapAt);
        }
    });
}


// ==============================================================================
// NPC POSE RECEPTION (guest mirror layer)
// ⚠️ remoteNpcPoses / remoteNpcRxAt are DECLARED IN NET00_CORE — shared with
// net02's roomNpcs listener handler and net02's subscribeToCurrentRoomVectors
// reset. Do NOT re-declare them here.
// ==============================================================================

function isRemoteNpcPoseFresh(npcUid) {
    const d = remoteNpcPoses[npcUid];
    return !!(d && typeof d.fx === 'number' && typeof d.t0 === 'number' &&
              d.s && d.s !== 'idle' && d.s !== 'dead');
}


// ── Buffered entity interpolation (pose-stream NPCs) ─────────────────────
// Guests render NPC poses NPC_RENDER_DELAY_MS behind server time. Descriptors
// are queued on arrival (net02 roomNpcs listener -> enqueueNpcPose); a
// per-frame sampler (sampleBufferedNpcPose, called from updateRemoteVisuals)
// adopts whichever queued descriptor is active at (serverNow - delay).
// Converts RTDB arrival jitter into a uniform playback delay instead of snaps.
// ──────────────────────────────────────────────────────────────────────────

const NPC_RENDER_DELAY_MS = 130;
const NPC_POSE_BUFFER_MAX = 5;
const NPC_POSE_STALE_MS = 5000;      // older than this = dead-session leftover
const npcPoseBuffers = {};   // npcUid -> [{ key, d }] oldest-first

function npcPoseKey(d) {
    return [d.fx, d.fy, d.tx, d.ty, d.t0, d.dur].join('|');
}

function enqueueNpcPose(npcUid, d) {
    if (!d || typeof d.t0 !== 'number' || typeof d.fx !== 'number') return;
    if (isStaleMovingNpcDescriptor(d)) return;
    let buf = npcPoseBuffers[npcUid];

    if (!buf) buf = npcPoseBuffers[npcUid] = [];
    const key = npcPoseKey(d);
    const last = buf[buf.length - 1];
    if (last && last.key === key) return;   // duplicate snapshot — no new info
    buf.push({ key: key, d: d });
    if (buf.length > NPC_POSE_BUFFER_MAX) buf.shift();
}

function clearNpcPoseBuffers() {
    for (const uid in npcPoseBuffers) delete npcPoseBuffers[uid];
}

function sampleBufferedNpcPose(npc) {
    if (!serverTimeOffsetResolved) return false;
    const buf = npcPoseBuffers[npc.uid];
    if (!buf || buf.length === 0) return false;

    const delay = (typeof npc.getRenderDelayMs === 'function')
        ? npc.getRenderDelayMs() : NPC_RENDER_DELAY_MS;
    const renderT = serverNow() - delay;


    // Newest descriptor whose t0 has already "happened" in render-time.
    // Before the first t0 (cold start), hold the oldest segment.
    let seg = buf[0].d;
    for (let i = 0; i < buf.length; i++) {
        if (renderT >= buf[i].d.t0) seg = buf[i].d;
    }

    npc.applyNpcDescriptor(seg, renderT);
    return true;
}



function subscribeRoomKilledNpcs(roomId) {
    attachListener(
        firebase.database().ref(PATHS.killedNpcs(roomId)),
        'child_added',
        function(snapshot) {
            const rec = snapshot.val();
            const diedAt = (rec && typeof rec.diedAt === 'number') ? rec.diedAt : 0;
            applyRemoteNpcDeath(roomId, snapshot.key, rec, diedAt, false);
        },
        'room'
    );
}

function applyRemoteNpcDeath(roomId, npcUid, rec, diedAt, silent) {
    const roomObj = getRoomByRoomName(roomId);
    if (!roomObj || !roomObj.NPCs) return;

    const npc = getNpcByUid(roomObj, npcUid);
    if (!npc || npc.aiState === 'dead') return;

    if (rec && typeof rec.x === 'number') {
        npc.x = rec.x;
        npc.y = rec.y;
        npc.cx = rec.x;
        npc.cy = rec.y;
    }
    npc.hop = null;
    npc.aiState = 'dead';
    npc.active = false;
    if (Array.isArray(roomObj.shields)) {
        roomObj.shields = roomObj.shields.filter(function(s) { return s.ownerUid !== ('npc:' + npcUid); });
    }
    if (roomObj.bbegShield && typeof roomObj.bbegShield.remove === 'function') {
        roomObj.bbegShield.remove();
    }



    if (npc.drop && roomObj.pickups.indexOf(npc.drop) === -1) {
        spawnCrateDropItem(roomObj, npc);
    }

    const isFresh = !silent && (serverNow() - diedAt) < 800 && transitionState === "none";
    if (isFresh) {
        if (typeof spawnNpcDeathFX === 'function') {
            spawnNpcDeathFX(roomObj, npc);
        }
        if (npc.deathSound) {
            triggerAudioFx(npc.deathSound, npc.deathVolume, roomId);
        }
    }

}





function resyncRoomNPCs(roomId) {
    if (!isNetworkReady()) return Promise.resolve();

    adoptingRooms[roomId] = true;

    const killedSnap  = firebase.database().ref(PATHS.killedNpcs(roomId)).once('value');
    const descSnap    = firebase.database().ref(PATHS.roomNpcs(roomId)).once('value');
    const anchorsSnap = firebase.database().ref(PATHS.npcCycleAnchors(roomId)).once('value');

    return Promise.all([killedSnap, descSnap, anchorsSnap]).then(function(results) {
        const killed      = results[0].val() || {};
        const descriptors = results[1].val() || {};
        if (results[2]) handleNpcCycleAnchorsSnapshot(roomId, results[2]);


        const roomObj = getRoomByRoomName(roomId);
        if (roomObj && roomObj.NPCs) {
            for (let i = 0; i < roomObj.NPCs.length; i++) {
                const npc = roomObj.NPCs[i];
                if (!npc) continue;

                if (killed[npc.uid] !== undefined) {
                    applyRemoteNpcDeath(
                        roomId,
                        npc.uid,
                        killed[npc.uid],
                        (killed[npc.uid] && killed[npc.uid].diedAt) || 0,
                        true
                    );
                    continue;
                }

                const desc = descriptors[npc.uid];
                if (!desc) continue;

                // Stale-session guard: allow settled poses (fx === tx && fy === ty) at any age;
                // only reject ancient in-motion descriptors.
                if (isStaleMovingNpcDescriptor(desc)) continue;

                npc.lastDescMoveKey = null;
                npc.lastAdoptTs = 0;
                npc.applyNpcDescriptor(desc);

            }
        }
        adoptingRooms[roomId] = false;
        headlessAdoptedRooms[roomId] = true;
        console.log(`[NPC-NET] Room reconcile: ${Object.keys(killed).length} killed, ${Object.keys(descriptors).length} descriptors.`);

    }).catch(function(err) {
        adoptingRooms[roomId] = false;
        console.warn("[NPC-NET] Reconcile failed:", err);
    });
}
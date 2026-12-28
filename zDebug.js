// zDebug.js
"use strict"

// =====================
// DEBUG CHEATS (Copy/paste these when testing)
// =====================

/**
 * Force a map button to stay ON permanently (testing helper)
 * Call from console: forceMapButtonOn(1)
 */

function forceMapButtonOn(mapId) {
    console.log(`🔍 [FORCE] Starting forceMapButtonOn(${mapId})...`);
    
    // 1. Update the bitfield
    setMapButtonBit(mapId, true);
    
    // 2. Update ButtonInteractors AND set force flag
    const roomObj = GameState.roomObjArr[GameState.currentRoomIndex];
    if (roomObj) {
        forEachInteractor(roomObj, 'button', function(int) {
                if (int.mapId === mapId) {
                int.isPressed = true;
                int.forceEnabled = true;  // 🔥 PREVENTS auto-release when stepping off
                console.log(`🔍 [FORCE] ✅ Found button #${mapId}, set forceEnabled=true`);
            }
        });
    }
    
    // 3. Sync remote clients
    if (typeof aggregateAndBroadcastMapButtons === 'function') {
        aggregateAndBroadcastMapButtons();
    }
    
    // 4. Animation snap
    if (typeof grateAnimations !== 'undefined' && grateAnimations[mapId]) {
        const anim = grateAnimations[mapId];
        anim.lastState = true;
        anim.currentProgress = 1;
        anim.active = false;
        console.log(`🔍 [FORCE] Grate ${mapId} snapped to progress=${anim.currentProgress}`);
    }
    
    console.log(`✅ Force Map ${mapId} BUTTON ON (grate stays open - immune to player stepping)`);
}
/**
 * Release ALL forced buttons at once (testing cleanup helper)
 * Call from console: releaseAllForcedButtons()
 */
/**
 * Release ALL forced buttons at once (testing cleanup helper)
 * Call from console: releaseAllForcedButtons()
 */
function releaseAllForcedButtons() {
    const roomObj = getCurrentRoom();
    if (roomObj && roomObj.interactors) {
        for (let int of roomObj.interactors) {
            if (int.type === 'button') {
                int.forceEnabled = false;
                int.isPressed = false;
                int.holdUntil = 0;
            }
        }
    }

    MapButtonBits.reset();

    // Sync reset to server/aggregator cache if online
    if (typeof aggregateAndBroadcastMapButtons === 'function') {
        aggregateAndBroadcastMapButtons();
    }

    for (let i = 1; i <= 4; i++) {
        if (typeof grateAnimations !== 'undefined' && grateAnimations[i]) {
            grateAnimations[i].lastState = false;
            grateAnimations[i].currentProgress = 0;
            grateAnimations[i].active = false;
        }
    }

    console.log("✅ All buttons released - back to normal physics");
}

/**
 * Force a map button OFF
 */
function forceMapButtonOff(mapId) {
    setMapButtonBit(mapId, false);
    const roomObj = GameState.roomObjArr[GameState.currentRoomIndex];
    forEachInteractor(roomObj, 'button', function(int) {
    if (int.mapId === mapId) {
            int.isPressed = false;
        }
    });
    if (typeof aggregateAndBroadcastMapButtons === 'function') {
        aggregateAndBroadcastMapButtons();
    }
    console.log(`❌ Force Map ${mapId} BUTTON OFF (grate will close)`);
}


function forceTrapSpring() {
    const roomObj = getCurrentRoom();
    if (!roomObj || !roomObj.traps || roomObj.traps.length === 0) return console.warn("No trap in this room");
    const trap = roomObj.traps[0];
    if (trap.isSprung) return console.log("Trap already sprung");
    trap.isSprung = true;
    fireTrapSpread(roomObj, trap);
    broadcastTrapSpring(roomObj, trap);
    console.log(`🪤 Force-sprung trap ${trap.uid} (tile ${trap.flatHexToken})`);
}


/**
 * Teleport a map pickup to player's feet for easy collection
 */
function teleportMapToPlayer(mapId) {
    // 🔒 SAFARI-SAFE: No optional chaining
    const roomObj = GameState.roomObjArr[GameState.currentRoomIndex];
    let mapPickup = null;
    
    if (roomObj && roomObj.pickups) {
        // ✅ SAFARI-SAFE: Replaced arrow function with standard anonymous function syntax
        mapPickup = roomObj.pickups.find(function(p) {
            return p.type === 'map' && p.mapId === mapId && p.active;
        });
    }
    
    if (!mapPickup) {
        console.warn(`⚠️  Map ${mapId} not found or inactive`);
        return;
    }
    
    // Explicit guard checks to ensure local player profile exists before reading fields
    if (GameState.player) {
        mapPickup.cx = GameState.player.x;
        mapPickup.cy = GameState.player.y;
        mapPickup.circle.x = GameState.player.x;
        mapPickup.circle.y = GameState.player.y;
    }
    
    console.log(`✅ Map ${mapId} teleported to your feet`);
}


/**
 * Instantly grant a map (skip mechanics entirely)
 */
function grantMapInstant(mapId) {
    // ✅ Safely unrolled optional chaining for complete legacy Safari compatibility
    const currentRoom = GameState.roomObjArr[GameState.currentRoomIndex];
    let mapPickup = null;

    if (currentRoom && currentRoom.pickups) {
        mapPickup = currentRoom.pickups.find(function(p) {
            return p.type === 'map' && p.mapId === mapId && p.active;
        });
    }
    
    if (mapPickup) {
        mapPickup.active = false;
    }
    
    // Explicit guard to ensure player object exists before property assignment
    if (GameState.player) {
        GameState.player.hasMap = true;
        GameState.player.heldMap = mapId;
    }
    
    console.log(`🎒 INSTANT MAP ${mapId} GRANTED (check HUD UI)`);
}

function grantWandInstant() {
    if (GameState.player) {
        GameState.player.hasWand = true;
    }
    console.log("🪄 INSTANT MAGIC WAND GRANTED (check HUD UI)");
}


/**
 * Full diagnostic snapshot dump
 */
function dumpPhase1State() {
    console.group("🎮 PHASE 1 DIAGNOSTIC SNAPSHOT");
    console.log("Phase:", GameState.phase);
    console.log("SWITCH_BITS:", SwitchBits.get(), "(binary:", bitsToBinary(SwitchBits.get()), ")");
    console.log("MAPBUTTON_BITS:", MapButtonBits.get(), "(binary:", bitsToBinary(MapButtonBits.get()), ")");

    console.log("Player hasMap:", GameState.player.hasMap);
    console.log("Player heldMap:", GameState.player.heldMap);
    
    console.log("\nButton States:");
    console.log("- Button 1:", isMapButtonOn(1) ? "ON" : "OFF");
    console.log("- Button 2:", isMapButtonOn(2) ? "ON" : "OFF");
    console.log("- Button 3:", isMapButtonOn(3) ? "ON" : "OFF");
    console.log("- Button 4:", isMapButtonOn(4) ? "ON" : "OFF");
    
    console.log("\nGrate Animations:");
    for (let i = 1; i <= 4; i++) {
        const anim = grateAnimations[i];
        console.log(`- Grate ${i}: progress=${anim.currentProgress.toFixed(2)}, active=${anim.active}, lastState=${anim.lastState}`);
    }
    
    console.log("\nPickups in current room:");
    // 🔒 SAFARI-SAFE: No optional chaining
    const currentRoom = GameState.roomObjArr[GameState.currentRoomIndex];
    let pickups = [];
    if (currentRoom && currentRoom.pickups) {
        pickups = currentRoom.pickups;
    }
    
    pickups.forEach(p => {
        if (p.type === 'map') {
            console.log(`- MAP #${p.mapId} active=${p.active} @ (${p.cx.toFixed(0)}, ${p.cy.toFixed(0)})`);
        }
    });
    
    console.log("\nPlayer position:", GameState.player.x.toFixed(0), ",", GameState.player.y.toFixed(0));
    console.groupEnd();
}

function verifyPlayerExists() {
    const hasPlayer = !!GameState.player;
    const arrLen = GameState.playerArr ? GameState.playerArr.length : 0;
    const rosterLen = (typeof LobbyState !== 'undefined' && LobbyState.cachedPlayerList)
        ? LobbyState.cachedPlayerList.length : 0;

    console.log("GameState.player:", hasPlayer ? "✓ " + GameState.player.name : "✗ null");
    console.log("GameState.playerArr.length:", arrLen);
    console.log("LobbyState.cachedPlayerList.length:", rosterLen);

    return { hasPlayer: hasPlayer, playerArr: arrLen, roster: rosterLen };
}

verifyPlayerExists()

function netStats() {
    const hostStr = LobbyState.hostUid ? LobbyState.hostUid.substring(0, 8) : "none";
    const playerCount = GameState.playerArr ? GameState.playerArr.length : 0;
    console.log(`📊 [NETWORK STATS]`);
    console.log(`  - Mode: ${LobbyState.mode}`);
    console.log(`  - Host: ${hostStr}`);
    console.log(`  - Players: ${playerCount}`);
    console.log(`  - Remote Data Entries: ${Object.keys(remotePlayersData || {}).length}`);
}


function syncHealth() {
    const diff = Math.abs(performance.now() - lastNetworkTxTime);
    console.log(`⏱️  Last TX: ${diff.toFixed(0)}ms ago`);
    console.log(`🎯 Target TX Rate: ${NETWORK_TX_RATE}ms`);
}


function setKbScale(scale) {
    KNOCKBACK.GLOBAL_SCALE = scale;
    console.log(`[KB] GLOBAL_SCALE = ${scale}`);
}

function setKbPower(variantName, power) {
    if (PROJECTILE_VARIANTS[variantName]) {
        PROJECTILE_VARIANTS[variantName].kbPower = power;
        console.log(`[KB] ${variantName}.kbPower = ${power}`);
    }
}


function tryProj(variantKey) {
    return tryFireProjectile(PROJECTILE_VARIANTS[variantKey] ? variantKey : 'standard');
}


function forceNpcWake(npcType = null) {
    const roomObj = getCurrentRoom();
    if (!roomObj || !roomObj.NPCs || roomObj.NPCs.length === 0) return console.warn("No NPCs in this room");
    let woken = 0;
    roomObj.NPCs.forEach(function(n) {
        if (!n || !n.active || n.aiState === 'dead') return;
        if (npcType && n.npcType !== npcType) return;
        if (n.aiState === 'idle' && typeof n.wake === 'function') {
            n.wake();
            woken++;
        }
    });
    console.log(`🔍 [FORCE] Woke ${woken} ${npcType || 'NPC'}(s)`);
}

function forceNpcKill(npcType = null) {
    const roomObj = getCurrentRoom();
    if (!roomObj || !roomObj.NPCs || roomObj.NPCs.length === 0) return console.warn("No NPCs in this room");
    let killed = 0;
    roomObj.NPCs.forEach(function(n) {
        if (!n || !n.active || n.aiState === 'dead') return;
        if (npcType && n.npcType !== npcType) return;
        if (typeof n.die === 'function') {
            n.die(roomObj);
            killed++;
        }
    });
    console.log(`💀 [FORCE] Killed ${killed} ${npcType || 'NPC'}(s)`);
}

function StateSwitch(){
    if( GameState.player.state === 1){
        GameState.player.state = 2
    } else if( GameState.player.state === 2){
        GameState.player.state = 1
    }
}

function forceCrimicWake() {
    forceNpcWake('crimic');
}


function forceSlimeWake() {
    forceNpcWake('slime');
}

function forceBoollusionWake() {
    forceNpcWake('boollusion');
}

function setBBEGHp(hp) {
    const bbegRoom = getRoomByRoomName('BBEG');
    const boss = bbegRoom && bbegRoom.NPCs ? bbegRoom.NPCs.find(n => n && n.npcType === 'bbeg') : null;
    if (!boss) return console.warn('BBEG not found');
    boss.hp = hp;
    if (typeof publishNpcDescriptor === 'function') publishNpcDescriptor(boss, boss.roomId);
    console.log(`[DEBUG] BBEG HP set to ${boss.hp}`);
}

function teleportToBlueKnightRoom(slotId = 1) {
    const pzl = GameState.currentParsedPuzzle;
    if (!pzl) return console.warn('[BK-DEBUG] No puzzle loaded');
    const idxMap = (typeof getBlueKnightRoomIndices === 'function')
        ? getBlueKnightRoomIndices(pzl.width, pzl.height) : {};
    const roomIdx = idxMap[slotId];
    const roomObj = GameState.roomObjArr[roomIdx];
    if (!roomObj) return console.warn(`[BK-DEBUG] No room for slot ${slotId}`);

    const c = getTileCenterPx(7, 7);
    GameState.player.x = c.x;
    GameState.player.y = c.y;
    GameState.currentRoomIndex = roomIdx;
    GameState.player.roomId = roomObj.roomId;
    GameState.player.roomIdx = roomIdx;

    if (typeof checkNetworkVectorTransmission === 'function') checkNetworkVectorTransmission();
    if (typeof subscribeToCurrentRoomVectors === 'function') subscribeToCurrentRoomVectors();
    console.log(`[BK-DEBUG] Teleported to ${roomObj.roomId}`);
}

function dumpBlueKnightState() {
    const roomObj = getCurrentRoom();
    if (!roomObj || !roomObj.NPCs) return console.warn('[BK-DEBUG] No NPCs here');
    roomObj.NPCs.forEach(function(n) {
        if (!n || n.npcType !== 'blueKnight') return;
        console.log(`[BK] ${n.uid} hp=${n.hp}/${n.maxHp} aiState=${n.aiState} tracked=[${n.trackedUids.join(',')}] lastAttacker=${n.lastAttackerUid}`);
    });
}




/**
 * HOST-ONLY console helper: kicks one lobby player and frees their character lock.
 * Usage: kickPlayer('<their uid>')
 */
function kickPlayer(uid) {
    if (LobbyState.mode !== 'online' || !LobbyState.isHost) {
        return console.warn('[KICK] Host only.');
    }
    const playerRef = firebase.database().ref(PATHS.lobbyPlayer(uid));
    playerRef.once('value', function(snap) {
        const prof = snap.val();
        if (prof && prof.character) {
            firebase.database().ref(PATHS.lobbyLock(prof.character)).remove();
        }
        playerRef.remove();
        console.log('[KICK] Removed', uid,
            (prof && prof.character) ? ('(freed ' + prof.character + ')') : '');
    });
}


// =====================
// HOST CLAIM ON BOOT (companion to ForceGroupRefresh / NukeRTDB)
// =====================
const HOST_CLAIM_FLAG = 'sq_claimHostOnBoot';

function armHostClaim() {
    try { sessionStorage.setItem(HOST_CLAIM_FLAG, '1'); }
    catch (e) { /* private-mode etc. — refresh still works, claim just doesn't */ }
}

function consumeHostClaim() {
    try {
        if (sessionStorage.getItem(HOST_CLAIM_FLAG) === '1') {
            sessionStorage.removeItem(HOST_CLAIM_FLAG);
            return true;
        }
    } catch (e) {}
    return false;
}

function ForceGroupRefresh() {
    if (typeof firebase === 'undefined' || !firebase.database) {
        return console.warn('[FORCE-REFRESH] Firebase unavailable — no signal sent');
    }
    armHostClaim();   // Initiator wins post-refresh host election deterministically
    const token = Date.now();
    firebase.database().ref(PATHS.gameForceRefresh()).set(token)
        .then(function() { console.log(`[FORCE-REFRESH] Token ${token} broadcast.`); })
        .catch(function(err) { console.error('[FORCE-REFRESH] Token write failed:', err); });
}


/**
 * Host-only debug helper: launches the match from Lobby straight into targetPhase
 * (e.g. PHASE.STATE_PUZZLE = 2, PHASE.BOSS = 3) for all confirmed players.
 * Usage: jumpToPhaseFromLobby(PHASE.BOSS)
 */
function jumpToPhaseFromLobby(targetPhase) {//(SHD) 12/20/2026 review this function before using
    if (GameState.phase !== PHASE.LOBBY) {
        return console.warn('[DEBUG] jumpToPhaseFromLobby must be called while in PHASE.LOBBY');
    }
    if (!evaluateStartConditions()) {
        return console.warn('[DEBUG] Cannot start: ensure host is confirmed and no duplicate characters exist');
    }

    if (isOnline()) {
        const updates = {};
        updates[PATHS.hostUID()] = LobbyState.uid;
        updates[PATHS.gamePhase()] = targetPhase;
        firebase.database().ref().update(updates)
            .then(() => console.log(`[DEBUG] Broadcast jump to Phase ${targetPhase}`))
            .catch(err => console.error('[DEBUG] Failed to broadcast phase jump:', err));
    } else {
        initiatePhaseTransition(PHASE.LOBBY, targetPhase);
    }
}


function NukeRTDB() {
    armHostClaim();   // Initiator wins post-nuke host election deterministically
    const paths = [

        'hostUid',
        'lobby',
        'game',
        'room_vectors',
        'room_routing',
        'room_projectiles',
        'rooms',
        // 🟢 Full DB nuke is safe ONLY for hard-resetting a test session.
        // Scoped cleanup must preserve {state:'used'} nodes under items/.
        'items',
        'room_shields',
        'room_npcs',
        'npc_events',
        'npc_cycle_anchors'
    ];

    const removals = [];
    for (let i = 0; i < paths.length; i++) {
        removals.push(firebase.database().ref(paths[i]).remove());
    }

    Promise.all(removals)
        .then(function() {
            console.log('[NUKE] RTDB wipe committed. Broadcasting force-refresh...');
            ForceGroupRefresh();
        })
        .catch(function(err) {
            console.error('[NUKE] Wipe failed; NOT broadcasting refresh.', err);
        });
}
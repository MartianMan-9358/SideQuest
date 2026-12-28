// phaseManager.js
"use strict";

// Visual transition overlay state variables
let transitionAlpha = 0;
let transitionState = "none"; // "none" | "fadingToWhite" | "fadingFromWhite"
let transitionStartTime = 0;
const TRANSITION_FADE_MS = 2000; // 2 seconds to fade to white, 2 seconds to fade out


function computeInitialSwitchBits(playerCount) {   // PURE — no assignment
    // A live session always has at least the local player. A transient 0 (e.g. every roster record momentarily marked active:false while a
    // backgrounded tab's socket is parked) would otherwise yield 15 and falsely satisfy the SwitchBits === 15 EXPLORATION → STATE_PUZZLE test.
    const safeCount = Math.max(1, Math.min(4, playerCount | 0));
    const switchesToDeactivate = Math.max(0, 4 - safeCount);
    let bits = 0;
    for (let sid = 1; sid <= 4; sid++) {
        if (sid > (4 - switchesToDeactivate)) {
            bits |= Math.pow(2, sid - 1);
        }
    }
    return bits;
}

function calculateInitialSwitchBits(playerCount) {
    const initial = computeInitialSwitchBits(playerCount);
    SwitchBits.setRaw(initial);
    return SwitchBits.get();
}


function initiatePhaseTransition(fromPhase, toPhase) {
    if (transitionState !== "none") return; // Prevent double-trigger crashes
    
    console.log(`[Phase Manager] Transition triggered: Phase ${fromPhase} → ${toPhase}`);
    
    // Structural lock: immediately freeze character inputs
    GameState.inputAllowed = false;
    InputState.cancelMouseHold();

    transitionAlpha = 0;
    transitionState = "fadingToWhite";
    transitionStartTime = performance.now();
    
    // Store target phase property context to process safely when screen goes solid white
    GameState.nextPendingPhase = toPhase;
    // Broadcast target phase & purge stale server phase state immediately so all players fade together (SHD) 12/22/2026 
    purgeServerForPhase(fromPhase, toPhase);
}

/**
 * High-frequency update loop processing visual alphas over time.
 * Hooked directly to gameLoop() in engine.js.
 */
function updatePhaseTransitionAnimation(currentTime) {
    if (transitionState === "none") return;

    let elapsed = currentTime - transitionStartTime;
    let progress = Math.min(1, elapsed / TRANSITION_FADE_MS);

    if (transitionState === "fadingToWhite") {
        // Fade In: alpha 0.0 → 1.0
        transitionAlpha = progress;

        if (progress >= 1) {
            transitionAlpha = 1;
            
            // 🌟 SCREEN IS SOLID WHITE: Swap states and reconstruct the world safely!
            processPhaseStateSwap();
            
            // Advance timeline to screen clear reveal
            transitionState = "fadingFromWhite";
            transitionStartTime = currentTime;
        }
    }
    else if (transitionState === "fadingFromWhite") {
        // Fade Out: alpha 1.0 → 0.0
        transitionAlpha = Math.max(0, 1 - progress);

        if (progress >= 1) {
            transitionAlpha = 0;
            transitionState = "none";
            
            // Release movement controls
            GameState.inputAllowed = true;
            console.log(`[Phase Manager] Transition Complete. Now playing Phase ${GameState.phase}.`);
        }
    }
}


// =====================
// PHASE SETUP HELPERS
// =====================

function setupPhase1Exploration() {
    resetPhaseVariables();
    
    //const activeCount = getPlayerCount();
    const activeCount = getSessionPlayerCount();
    calculateInitialSwitchBits(activeCount);

    // Reset grate animations to closed baseline
    for (let mapId = 1; mapId <= 4; mapId++) {
        grateAnimations[mapId] = {
            active: false,
            currentProgress: 0,
            lastState: false,
            startPosition: { tx: 0, ty: 0 },
            endPosition: { tx: 0, ty: 0 }
        };
    }
}

function setupPhase2StatePuzzle() {
    resetPhaseVariables();
    // Player position preserved - no teleport
}

// =====================
// PLAYER & AUTOMAP SETUP
// =====================

/**
 * Computes the deterministic Entrance room index and pixel spawn coordinates
 * for a given player UID based on their roster slot.
 * @param {string} uid - Player's unique identifier
 * @returns {{ roomIdx: number, roomId: string, x: number, y: number }}
 */
function getEntranceSpawnPosition(uid) {
    const entranceIdx = getRoomIndexByRoomName(TERMINAL.ENTRANCE);
    const targetRoomIdx = (entranceIdx !== -1) ? entranceIdx : 0;
    const entranceRoom = GameState.roomObjArr[targetRoomIdx];

    const spawnMatrix = [
        { tx: 6, ty: 6 }, { tx: 7, ty: 6 },
        { tx: 6, ty: 7 }, { tx: 7, ty: 7 }
    ];

    const roster = (typeof LobbyState !== 'undefined' && Array.isArray(LobbyState.cachedPlayerList))
        ? LobbyState.cachedPlayerList
        : [];

    let slotIdx = roster.findIndex(p => p && p.uid === uid);
    if (slotIdx < 0 || slotIdx >= spawnMatrix.length) slotIdx = 0;

    const slotCoords = spawnMatrix[slotIdx];
    const pixelAnchor = getTileCenterPx(slotCoords.tx, slotCoords.ty);

    // Apply sub-pixel displacement for the local player to prevent divide-by-zero NaN normals
    const isMe = (typeof LobbyState !== 'undefined' && uid === LobbyState.uid) ||
                 (GameState.player && uid === GameState.player.uid);
    if (isMe) {
        pixelAnchor.x += Math.random() - 0.5;
        pixelAnchor.y += Math.random() - 0.5;
    }

    return {
        roomIdx: targetRoomIdx,
        roomId: entranceRoom ? entranceRoom.roomId : TERMINAL.ENTRANCE,
        x: pixelAnchor.x,
        y: pixelAnchor.y
    };
}


/**
 * Instantiates the local player (once) and distributes spawn positions
 * in a compact 2x2 cluster around the Entrance room center.
 * Only runs when leaving the LOBBY.
 */
/**
 * 1.6: Seeds the local player's RTDB game record and arms disconnect cleanup.
 */
function initializeMyServerPlayerRecord(pData, spawn) {
    if (!isNetworkReady()) return;

    const playerRef = firebase.database().ref(PATHS.gamePlayer(pData.uid));
    playerRef.set({
        uid: pData.uid,
        character: pData.character,
        x: Math.round(spawn.x),
        y: Math.round(spawn.y),
        vx: 0,
        vy: 0,
        state: 3,
        currentRoom: spawn.roomId,
        active: true,
        hasMap: false,
        heldMap: 0,
        heldKey: null,
        lastSeen: firebase.database.ServerValue.TIMESTAMP
    });
    playerRef.onDisconnect().update({ active: false });
}

function spawnPlayersFromLobby() {
    let currentRoster = [];

    if (typeof LobbyState !== 'undefined' && LobbyState.mode === 'online') {
        currentRoster = LobbyState.cachedPlayerList || [];
    }

    if (typeof LobbyState !== 'undefined' && LobbyState.mode === 'offline') {
        const localUid = LobbyState.uid || "local_dev_player";
        const localChar = LobbyState.myCharacter || "Bayul"; 
        currentRoster = [{
            uid: localUid,
            character: localChar,
            confirmed: true,
            joinedAt: LobbyState.joinedAt || Date.now()
        }];
        LobbyState.cachedPlayerList = currentRoster;
    }

    const currentHostUid = getHostID() || currentRoster[0].uid;

    GameState.playerArr = [];
    GameState.player = null;

    for (let i = 0; i < currentRoster.length; i++) {
        const pData = currentRoster[i];
        // Confirmed-only spawning: unconfirmed roster entries never enter the game world
        if (!pData || !pData.character || pData.confirmed !== true) continue;


        const isMe = (pData.uid === LobbyState.uid);
        const displayName = isMe ? "YOU" : "Player_" + pData.uid.substring(0, 4);
        const isThisClientHost = (pData.uid === currentHostUid);

        const spawn = getEntranceSpawnPosition(pData.uid);

        const pInstance = new Player(pData.uid, displayName, pData.character, isThisClientHost, spawn.x, spawn.y);
        pInstance.state = 3; 
        pInstance.roomId = spawn.roomId;
        pInstance.roomIdx = spawn.roomIdx;
        GameState.playerArr.push(pInstance);

        if (isMe) {
            GameState.player = pInstance;
            initializeMyServerPlayerRecord(pData, spawn);
        }
    }

    // OFFLINE DEV ONLY — an online client must never adopt another player's instance
    if (!GameState.player && !isNetworkReady() && GameState.playerArr.length > 0) {
        GameState.player = GameState.playerArr[0];
        GameState.player.isHost = true;
    }

}






/**
 * ✅ ISSUE 3 FIXED: Snapshots the Entrance room into the automap cache
 * AFTER the world rebuild, guaranteeing correct Phase 1 byteVals
 * (all-open gates) instead of stale LOBBY raw gate data.
 */
function snapshotInitialRoomForAutomap() {
    //const entranceIdx = GameState.roomObjArr.findIndex(r => r.roomId === "Entrance");
    const entranceIdx = getRoomIndexByRoomName(TERMINAL.ENTRANCE);
    GameState.currentRoomIndex = (entranceIdx !== -1) ? entranceIdx : 0;
     updateAutoMapVisit(GameState.currentRoomIndex);
}

// =====================
// MAIN SWAP ORCHESTRATOR
// =====================
// ==============================================================================
// STAGE 1: PHASE SWAP SUB-ROUTINES (Part 3)
// ==============================================================================

/**
 * 1.1: Clears stale RTDB occupancy fields, projectiles, shields, and phase-specific
 * server nodes before rebuilding the world.
 */
/**
 * Resets Phase 2 progression bits and clears stale room entities/items on fresh Phase 2 start.
 */
function purgePhase2ServerState() {
    firebase.database().ref(PATHS.gameGlyphBits()).set(0);
    firebase.database().ref('rooms/game/broken_crates').remove();
    firebase.database().ref('rooms/game/sprung_traps').remove();
    firebase.database().ref('rooms/game/killed_npcs').remove();
    firebase.database().ref('npc_cycle_anchors').remove();
    firebase.database().ref('room_npcs').remove();
    firebase.database().ref(PATHS.npcEventsRoot()).remove();

    //🟢 INVARIANT GUARD: Full wipe is ONLY safe here because this is a fresh Phase 2 start.
    //🟢 Never delete individual {state:'used'} key nodes mid-phase — resyncRoomItems() and
    //🟢 child_removed (applyRemoteKeyReturn) will resurrect spent keys at their crates.
    firebase.database().ref(PATHS.itemsRoot()).remove(); // ✅ Unified source path clear
}

/**
 * 1.1: Clears stale RTDB occupancy fields, projectiles, shields, and phase-specific
 * server nodes before rebuilding the world.
 */
function purgeServerForPhase(oldPhase, targetPhase) {
    // Clear stale phase-specific occupancy fields on our RTDB player record
    if (typeof clearPlayerPhaseOccupancyFields === 'function') {
        clearPlayerPhaseOccupancyFields();
    }

    if (!isHostClient()) return;

    // Purge stale spawn events so the new phase starts completely clean.
    // This prevents Phase 1 projectiles from replaying as child_added events during Phase 2 re-subscription.
    firebase.database().ref('room_projectiles').remove();
    firebase.database().ref('room_shields').remove();

    // Update RTDB phase before clients observe world state changes
    firebase.database().ref(PATHS.gamePhase()).set(targetPhase);

    // Wipe stale server bits so fresh Phase 2 matches start at 0
    if (targetPhase === PHASE.STATE_PUZZLE) {
        purgePhase2ServerState();
    }
}


/**
 * 1.2: Runs phase-specific local variable and animation resets.
 */
function setupPhase(targetPhase) {
    if (targetPhase === PHASE.EXPLORATION) {
        setupPhase1Exploration();
    } else if (targetPhase === PHASE.STATE_PUZZLE) {
        setupPhase2StatePuzzle();
    } else if (targetPhase === PHASE.GALLERY) {
        if (typeof setupPhase4Gallery === 'function') setupPhase4Gallery();
    }
}

/**
 * 1.3: Rebuilds the room graph and applies phase lockdowns.
 * @returns {boolean} False if puzzle structure is missing (aborts swap).
 */
function rebuildWorldForPhase(phase) {
    if (phase === PHASE.GALLERY) {
        if (typeof buildGalleryRooms !== 'function') {
            console.error("[Phase Manager] endGallery.js not loaded.");
            return false;
        }
        GameState.galleryPuzzle = GameState.galleryPuzzle || buildGalleryGraph();
        GameState.currentParsedPuzzle = GameState.galleryPuzzle;
        GameState.roomObjArr = buildGalleryRooms();
        console.log(`[Phase Manager] Gallery rebuild: ${GameState.roomObjArr.length} rooms.`);
        return true;
    }

    const pzlObj = GameState.currentParsedPuzzle;
    if (!pzlObj) {
        console.error("[Phase Manager] Error: GameState.currentParsedPuzzle structure missing.");
        return false;
    }

    GameState.roomObjArr = buildroomObjects(pzlObj, phase);
    applyPhaseLockdowns(GameState.roomObjArr, phase); // Lock down BBEG room prior to Phase 3
    console.log(`[Phase Manager] Rebuild successful. Graph holds ${GameState.roomObjArr.length} clean rooms.`);
    return true;
}


/**
 * 1.4: Spawns players from lobby roster, initializes automap, and seeds host RTDB state.
 */
function onEnterGameFromLobby() {
    //if (typeof detachLobbyListeners === 'function') detachLobbyListeners();
    spawnPlayersFromLobby();
    snapshotInitialRoomForAutomap();
    if (typeof subscribeToCurrentRoomVectors === 'function') subscribeToCurrentRoomVectors();
    calculateInitialSwitchBits(GameState.playerArr.length);

    // Host seeds the server with authoritative, count-adjusted values
    if (isHostClient()) {
        firebase.database().ref(PATHS.gameSwitchBits()).set(SwitchBits.get());
        firebase.database().ref(PATHS.gameMapButtonBits()).set(0);
        firebase.database().ref('npc_cycle_anchors').remove();

        //🟢 INVARIANT GUARD: Full match-boot wipe only. Mid-game cleanup helpers must exempt
        //🟢 {state:'used'} key records so spent keys never respawn on room re-entry.
        firebase.database().ref(PATHS.itemsRoot()).remove();
        firebase.database().ref(PATHS.possessionRoot()).remove();
    }


    if (typeof refreshHostAuthority === 'function') refreshHostAuthority();
}

/**
 * 1.5: Main Swap Orchestrator
 */
function processPhaseStateSwap() {
    const targetPhase = GameState.nextPendingPhase;
    const oldPhase = GameState.phase;
    GameState.phase = targetPhase;

    console.log(`[Phase Manager] Swapping world configurations to Phase ${targetPhase}...`);

    //purgeServerForPhase(oldPhase, targetPhase); //(SHD) Removed to allow players to transition together 12/22/2026
    setupPhase(targetPhase);

    if (!rebuildWorldForPhase(GameState.phase)) return;

    if (targetPhase === PHASE.GALLERY && typeof repositionPlayersForGallery === 'function') {
        repositionPlayersForGallery();
        if (typeof checkNetworkVectorTransmission === 'function') {
            checkNetworkVectorTransmission();
        }
    }

    for (const k in headlessAdoptedRooms) delete headlessAdoptedRooms[k];


    //🟢 Merged duplicate EXPLORATION -> STATE_PUZZLE blocks into a single block
    if (oldPhase === PHASE.EXPLORATION && targetPhase === PHASE.STATE_PUZZLE) {
        updateAutoMapVisit(GameState.currentRoomIndex);

        for (let i = 0; i < GameState.playerArr.length; i++) {
            const p = GameState.playerArr[i];
            if (!p) continue;

            const roomObj = getRoomByRoomName(p.roomId);
            if (!roomObj) continue;

            p.state = isTerminalRoom(roomObj.roomId) ? 3 : deriveStateAtRoom(roomObj.index);
        }

        console.log(`[Phase Manager] Derived Phase 2 states for ${GameState.playerArr.length} players.`);
    }

    if (targetPhase >= PHASE.BOSS) {
        if (GameState.player && GameState.player.heldKey) {
            const keyInfo = GameState.player.heldKey;
            const keyRoomId = keyInfo.originRoomId || GameState.player.roomId;
            if (keyRoomId && keyInfo.uid && isNetworkReady()) {
                const itemRef = firebase.database().ref(PATHS.item(keyRoomId, keyInfo.uid));
                cancelDisconnect(itemRef);
                itemRef.remove().catch(() => {});
            }
            GameState.player.heldKey = null;
        }
        if (Array.isArray(GameState.playerArr)) {
            for (let i = 0; i < GameState.playerArr.length; i++) {
                if (GameState.playerArr[i]) GameState.playerArr[i].heldKey = null;
            }
        }
    }

    if (oldPhase === PHASE.LOBBY) {
        onEnterGameFromLobby();
    }


    if (typeof subscribeToCurrentRoomVectors === 'function') {
        subscribeToCurrentRoomVectors();
    }

    console.log(`[Phase Manager] Phase ${targetPhase} swap complete.`);
}




//(SHD) keep an eye on this function. It may cause issues later with broadcasting for multiplayer

function resetPhaseVariables() {
    // 1. Core Bitfield Stores
    SwitchBits.reset();
    GlyphBits.reset();
    MapButtonBits.reset();
    BBEGBits.reset();
    if (typeof resetPhase2Found === 'function') resetPhase2Found();


    // 2. Host Aggregator & Client Occupancy Transmit Caches
    if (typeof AGG_TX_CACHE !== 'undefined') AGG_TX_CACHE.reset();
    if (typeof OCCUPANCY_TX_CACHE !== 'undefined') OCCUPANCY_TX_CACHE.reset();

    // 3. Isolated Glyph Publisher Guard & Peer Cache Structures
    if (typeof lastBroadcastGlyphBits !== 'undefined') lastBroadcastGlyphBits = null;
    if (typeof remoteSwitchOccupancy !== 'undefined') remoteSwitchOccupancy = {};
    if (typeof remoteButtonOccupancy !== 'undefined') remoteButtonOccupancy = {};
}






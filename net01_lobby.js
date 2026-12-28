// =============================================================================
// net01_lobby.js — LOBBY / SESSION LIFECYCLE (loads SECOND: after net00_core.js)
// =============================================================================
// Contains: auth flow + offline fallback, global session listeners, lobby join/
// rejoin flow, character lock transactions, roster/host authority, global pause,
// glyph bits publication, lobby-scoped teardown.
//
// LOAD ORDER: net00_core.js -> net01_lobby.js -> net02_sync.js -> net03_NPC.js
//
// DEPENDS ON (net00_core.js): attachListener, detachListenersByScope, PATHS,
//   AUTH_TIMEOUT_MS, isNetworkReady, isHostClient, cancelDisconnect,
//   detachNetworkListeners' siblings, HEARTBEAT consts (readiness helpers),
//   GAME_PLAYERS_LIST (shared state, declared in core)
//
// CALLS ACROSS FILES AT RUNTIME (safe: all scripts loaded before any of these
// functions execute):
//   -> net02_sync.js: subscribeGlobalShieldMirror, subscribeToGlobalPuzzleBits,
//                     subscribeToCurrentRoomVectors, resetVectorTxCaches (core)
//   -> net03_NPC.js:  handleAllRoomVectorsSnapshot, processAllNpcEventsFromRoot
//   -> engine/globals: GameState, LobbyState, PHASE, SwitchBits, GlyphBits,
//                     BBEGBits, createLocalUniqueId, initiatePhaseTransition,
//                     resetPhaseVariables, rebuildWorldForPhase,
//                     spawnPlayersFromLobby, snapshotInitialRoomForAutomap,
//                     updateAutoMapVisit, bitsToBinary, triggerAudioFx,
//                     InputState
// =============================================================================

"use strict";

// ==============================================================================
// AUTH & CONNECTION HANDLERS
// ==============================================================================

function beginAuthFlow() {
    if (typeof firebase === 'undefined') {  // ← ADD THIS GUARD
        switchToOfflineMode();
        return;
    }
    
    const timeoutId = setTimeout(function checkAuthTimeout() {
        if (authReady || LobbyState.mode !== 'connecting') return;
        if (document.hidden) {
            // Hidden-tab timer throttling + cold websocket make the 3s window a
            // false positive — extend the deadline instead of going offline.
            console.warn('[Network] Auth timeout deferred while tab is hidden.');
            setTimeout(checkAuthTimeout, AUTH_TIMEOUT_MS);
            return;
        }
        console.warn('[Network] Auth timeout. Falling back to offline mode.');
        switchToOfflineMode();
    }, AUTH_TIMEOUT_MS);


    firebase.auth().signInAnonymously().catch(function(err) {
        clearTimeout(timeoutId);
        if (err.code === 'network-request-failed' || err.code === 'failed-precondition') {
            console.warn('[Auth] Network failed, entering offline mode');
            if (!authReady) switchToOfflineMode();
        } else {
            console.error('[Auth] Error:', err);
            switchToOfflineMode();
        }
    });

    firebase.auth().onAuthStateChanged(function(user) {
        if (user && !authReady) {
            clearTimeout(timeoutId);
            myAuthUid = user.uid;
            authReady = true;
            initializeLobbyOnline();
        }
    });
}

function switchToOfflineMode() {
    if (authReady || LobbyState.mode !== 'connecting') return;

    LobbyState.uid = createLocalUniqueId();
    LobbyState.myCharacter = null;
    LobbyState.isConfirmed = false;
    LobbyState.reservedCharacters = [];
    LobbyState.isHost = true;
    LobbyState.hostUid = LobbyState.uid;
    LobbyState.mode = 'offline';
    LobbyState.joinedAt = Date.now();
    LobbyState.cachedPlayerList = [{
        uid: LobbyState.uid,
        character: LobbyState.myCharacter || "Bayul",  // ✅ Default value
        confirmed: LobbyState.isConfirmed,
        joinedAt: LobbyState.joinedAt
    }];

    console.log('[Network] Running in OFFLINE mode. UID:', LobbyState.uid);
    
    // Notify lobby UI that we're ready
    if (typeof initLobbyState === 'function') {
        LobbyState.statusMessage = 'Offline - Ready';
    }
}


// network.js — initializeLobbyOnline()
/**
 * 3.6a: Global session listener attachers for initializeLobbyOnline().
 */
// Token observed at listener-attach time; guards late-joining tabs against
// treating a leftover token as a fresh refresh signal.
let initialRefreshToken = undefined;

/**
 * Reloads immediately when the tab is visible; defers until visibilitychange when hidden.
 * Reloading a hidden tab boots with throttled timers and a slow cold-auth path
 * (the black-screen trap), so we wait for focus and then reload with healthy timers.
 */
function scheduleVisibleReload() {
    if (!document.hidden) {
        location.reload();
        return;
    }
    console.log('[FORCE-REFRESH] Tab hidden — reload deferred until the tab regains focus.');
    document.addEventListener('visibilitychange', function onForceRefreshVisibility() {
        if (!document.hidden) {
            document.removeEventListener('visibilitychange', onForceRefreshVisibility);
            location.reload();
        }
    });
}

/**
 * Updates global cross-room player vectors and records monotonic receive timestamps
 * for out-of-room NPC extrapolation.
 * (Handler body lives in net03_NPC.js — attached here with the other session listeners.)
 */
function attachGlobalSessionListeners() {


    if (typeof firebase === 'undefined' || !firebase.database) return;

    attachListener(firebase.database().ref(PATHS.gamePlayers()), 'value', function(snapshot) {
        GAME_PLAYERS_LIST = snapshot.val() || {};
        console.log(`📊 [GAME_PLAYERS_LIST SYNC] Updated population roster. Current size: ${Object.keys(GAME_PLAYERS_LIST).length}`);
    }, 'global');

    attachListener(firebase.database().ref(PATHS.switchOccupancy()), 'value', function(snapshot) {
        remoteSwitchOccupancy = snapshot.val() || {};
    }, 'global');

    attachListener(firebase.database().ref("/.info/serverTimeOffset"), 'value', function(snapshot) {
        serverTimeOffset = snapshot.val() || 0;
        if (!serverTimeOffsetResolved) {
            serverTimeOffsetResolved = true;
            const roomObj = typeof getCurrentRoom === 'function' ? getCurrentRoom() : null;
            if (roomObj && roomObj.NPCs) {
                for (let i = 0; i < roomObj.NPCs.length; i++) {
                    const n = roomObj.NPCs[i];
                    if (n && n.pendingColdStartDesc) {
                        const pending = n.pendingColdStartDesc;
                        n.pendingColdStartDesc = null;
                        n.applyNpcDescriptor(pending);
                    }
                }
            }
        }
        console.log(`⏱️ [CLOCK SYNC] Server offset calculated: ${serverTimeOffset}ms (Positional Error Margin: ${Math.abs((serverTimeOffset / 1000) * 600).toFixed(0)}px)`);
    }, 'global');


    attachListener(firebase.database().ref('room_vectors'), 'value', handleAllRoomVectorsSnapshot, 'global');

    attachListener(firebase.database().ref(PATHS.npcEventsRoot()), 'value', function(snapshot) {
        processAllNpcEventsFromRoot(snapshot.val() || {});
    }, 'global');

    attachListener(firebase.database().ref(PATHS.gameForceRefresh()), 'value', function(snapshot) {
        const token = snapshot.val();
        if (initialRefreshToken === undefined) {
            initialRefreshToken = token;
            return;
        }
        if (token === null) return;
        if (token === initialRefreshToken) return;
        initialRefreshToken = token;
        console.log(`[FORCE-REFRESH] Reset token ${token} received — reloading client.`);
        scheduleVisibleReload();
    }, 'global');

    subscribeGlobalShieldMirror();
}


function resolveInitialLobbyPhase() {
    firebase.database().ref(PATHS.gamePhase()).once('value', function(snapshot) {
        const livePhase = snapshot.val();
        if (livePhase !== null && livePhase !== PHASE.LOBBY) {
            LobbyState.rejoinMode = true;
            LobbyState.statusMessage = 'Game in progress — choose a character';
        }
        subscribeToPhaseChanges();
    });
}

function initializeLobbyOnline() {
    // Safety net: a late auth success can promote an OFFLINE fallback back to
    // ONLINE (covers hidden-tab reloads that timed out into offline mode).
    const recoveringFromOffline = (LobbyState.mode === 'offline');
    if (LobbyState.mode !== 'connecting' && !recoveringFromOffline) return;

    LobbyState.mode = 'online';
    LobbyState.uid = myAuthUid;

    LobbyState.joinedAt = firebase.database.ServerValue.TIMESTAMP;
    LobbyState.claimHostOnBoot = consumeHostClaim();   // Set by whoever ran ForceGroupRefresh/NukeRTDB


    myPlayerRef = firebase.database().ref(PATHS.lobbyPlayer(LobbyState.uid));
    allPlayersRef = firebase.database().ref(PATHS.lobbyPlayers());

    attachListener(firebase.database().ref(PATHS.connectionInfo()), 'value', handleConnectionChange, 'global');
    attachListener(allPlayersRef, 'value', handlePlayersUpdate, 'global');

    attachGlobalSessionListeners();
    resolveInitialLobbyPhase();
    subscribeToGlobalPuzzleBits();

    console.log('[Network] Online mode active. UID:', LobbyState.uid);

}



function subscribeToPhaseChanges() {
    if (LobbyState.mode !== 'online') return;

    attachListener(firebase.database().ref(PATHS.gamePhase()), 'value', function(snapshot) {
        if (LobbyState.rejoinMode) return;
        const newPhase = snapshot.val();
        if (newPhase !== null && newPhase !== GameState.phase) {
            // Unconfirmed players stay in the lobby and switch to the JOIN GAME path
            if (newPhase !== PHASE.LOBBY && !LobbyState.isConfirmed) {
                LobbyState.rejoinMode = true;
                LobbyState.statusMessage = 'Game in progress — choose a character';
                return;
            }
            initiatePhaseTransition(GameState.phase, newPhase);
        }
    }, 'lobby');

}



function joinLiveGame() {
    if (!LobbyState.rejoinMode) return;
    firebase.database().ref(PATHS.gamePhase()).once('value', function(snapshot) {
        const livePhase = snapshot.val();
        if (livePhase === null || livePhase === PHASE.LOBBY) {
            LobbyState.rejoinMode = false;   // game ended while we idled — back to normal
            return;
        }
        enterLiveGame(livePhase);
    });
}

/**
 * 3.6b: Rejoiner helper steps for enterLiveGame().
 */
function reseedLivePuzzleBits() {
    resetPhaseVariables();
    if (!isNetworkReady()) return;

    firebase.database().ref(PATHS.gameSwitchBits()).once('value', function(s) { if (s.val() !== null) SwitchBits.setRaw(s.val()); });
    firebase.database().ref(PATHS.gameGlyphBits()).once('value',  function(s) { if (s.val() !== null) GlyphBits.setRaw(s.val()); });
    firebase.database().ref(PATHS.gameBBEGBits()).once('value',   function(s) { if (s.val() !== null) BBEGBits.setRaw(s.val()); });
}

function restoreRejoinerPossession(livePhase) {
    if (livePhase >= 2 && GameState.player) {
        GameState.player.hasMap = true;
        console.log("[REJOIN] Phase 2+ detected: Authoritatively granted Map access to local player.");
    }
    snapshotInitialRoomForAutomap();

    if (isNetworkReady() && GameState.player) {
        const myUid = GameState.player.uid;
        Promise.all([
            firebase.database().ref(PATHS.possession(myUid)).once('value'),
            firebase.database().ref(PATHS.itemsRoot()).once('value')
        ]).then(function(results) {
            if (!GameState.player || GameState.player.uid !== myUid) return;
            const pos = results[0].val() || {};
            const itemsRoot = results[1].val() || {};

            if (pos.hasMap === true) {
                GameState.player.hasMap = true;
                GameState.player.heldMap = pos.heldMap || 1;
                updateAutoMapVisit(GameState.currentRoomIndex, true);
                console.log("[REJOIN] Map possession restored from possession record.");
            }

            let claimedWandInItems = false;
            for (const rId in itemsRoot) {
                const roomItems = itemsRoot[rId] || {};
                for (const itemUid in roomItems) {
                    const rec = roomItems[itemUid];
                    if (rec && rec.takenBy === myUid && rec.wandSlot !== undefined) {
                        claimedWandInItems = true;
                        break;
                    }
                }
                if (claimedWandInItems) break;
            }

            if (pos.hasWand === true || claimedWandInItems) {
                GameState.player.hasWand = true;
                if (pos.hasWand !== true) {
                    firebase.database().ref(PATHS.possession(myUid)).update({ hasWand: true });
                }
                console.log("[REJOIN] Magic Wand possession restored.");
            }
        }).catch(function(err) {
            console.warn("[REJOIN] Failed to restore possession:", err);
        });
    }

}

function enterLiveGame(livePhase) {
    GameState.phase = livePhase;

    if (!rebuildWorldForPhase(livePhase)) return;

    reseedLivePuzzleBits();

spawnPlayersFromLobby();
    if (typeof refreshHostAuthority === 'function') {
        refreshHostAuthority();
    }
    if (GameState.player) {
        GameState.player.heldKey = null;
    }

    restoreRejoinerPossession(livePhase);
    resetVectorTxCaches();

    if (typeof subscribeToCurrentRoomVectors === 'function') subscribeToCurrentRoomVectors();

    LobbyState.rejoinMode = false;
    console.log(`[REJOIN] Joined live game in phase ${livePhase}.`);
}



function handleConnectionChange(snap) {
    const isConnected = snap.val();
    
    if (!isConnected || LobbyState.mode !== 'online') return;

    myPlayerRef.onDisconnect().remove();
    
    myPlayerRef.once('value', function(userSnap) {
        let u = userSnap.val() || {};

        function writeProfile(charId, confirmed) {
            const jAt = LobbyState.claimHostOnBoot
                ? 0
                : (LobbyState.joinedAt || u.joinedAt || firebase.database.ServerValue.TIMESTAMP);
            myPlayerRef.set({
                uid: LobbyState.uid,
                joinedAt: jAt,
                character: charId || null,
                confirmed: confirmed === true
            });
        }

        const activeChar = u.character ||
            ((GameState.phase !== PHASE.LOBBY && GameState.player) ? GameState.player.character : null);
        const activeConfirmed = u.confirmed ||
            (GameState.phase !== PHASE.LOBBY && !!activeChar);

        if (activeChar) {

            let lockRef = lockRefFor(activeChar);
            attemptClaimTransaction(lockRef, LobbyState.uid).then(function(res) {
                let mine = !res.error && res.snapshotVal === LobbyState.uid;

                if (mine) {
                    lockRef.onDisconnect().remove();
                    writeProfile(activeChar, activeConfirmed);
                } else {
                    writeProfile(null, false);
                }
            });
        } else {
            writeProfile(null, false);
        }

        
        
    });
}

function lockRefFor(charId) {
    return firebase.database().ref(PATHS.lobbyLock(charId));
}

function attemptClaimTransaction(lockRef, claimOrNull) {
    return new Promise(function(resolve) {
        lockRef.transaction(function(cur) {
            if (claimOrNull === null) {
                return (cur === LobbyState.uid) ? null : cur;   // release path
            }
            return (cur === null || cur === LobbyState.uid) ? claimOrNull : cur; // claim path
        }, function(error, committed, snapshot) {
            resolve({
                committed: committed,
                snapshotVal: snapshot ? snapshot.val() : null,
                error: error
            });
        });
    });
}


function commitSelectionToServer(charId, confirmed) {
    if (LobbyState.mode !== 'online') return;

    const lockRef = lockRefFor(charId);
    cancelDisconnect(lockRef);

    attemptClaimTransaction(lockRef, LobbyState.uid).then(function(res) {
        if (res.error) {
            console.error('[Lock] Claim failed:', res.error);
            return;
        }

        if (res.snapshotVal !== LobbyState.uid) {
            console.log('[Lock] Character already claimed by another player.');
            return;
        }

        lockRef.onDisconnect().remove();

        // Build the profile field paths from the single source of truth
        const playerPath = PATHS.lobbyPlayer(LobbyState.uid);

        const payload = {};
        payload[playerPath + '/character'] = charId;
        payload[playerPath + '/confirmed'] = confirmed;


        firebase.database().ref().update(payload).catch(function(err) {
            console.error('[Write] Node write failed, rolling back lock:', err);
            cancelDisconnect(lockRef);
            attemptClaimTransaction(lockRef, null);
        });

    });
}


function commitConfirmationToServer() {
    if (LobbyState.mode !== 'online' || !LobbyState.myCharacter) return;

    myPlayerRef.update({ confirmed: true }).catch(function(err) {
        console.error('[Confirmation] Write failed:', err);
        LobbyState.isConfirmed = false;
    });
}

function releaseCharacterOnServer(charId) {
    if (LobbyState.mode !== 'online') return;

    const lockRef = lockRefFor(charId);
    cancelDisconnect(lockRef);

    attemptClaimTransaction(lockRef, null).then(function(res) {
        if (res.error || !res.committed) return;

        myPlayerRef.set({
            uid: LobbyState.uid,
            joinedAt: LobbyState.joinedAt || firebase.database.ServerValue.TIMESTAMP,
            character: null,
            confirmed: false
        });
    });
}



function handlePlayersUpdate(snapshot) {
    if (LobbyState.mode !== 'online') return;

    if (!snapshot.exists()) {
        LobbyState.isHost = true;
        LobbyState.hostUid = LobbyState.uid;
        LobbyState.reservedCharacters = [];
        LobbyState.myCharacter = null;
        LobbyState.isConfirmed = false;
        LobbyState.cachedPlayerList = [];
        return;
    }

    const players = Object.values(snapshot.val());

    // 1. Roster FIRST — it is the single source of truth for authority
    LobbyState.cachedPlayerList = getSortedPlayers(players);

    // 2. Lobby-only fields: freeze once gameplay begins
    if (GameState.phase === PHASE.LOBBY) {
        const chars = processCharacterStates(players, LobbyState.uid);
        LobbyState.reservedCharacters = chars.reservedCharacters;
        LobbyState.myCharacter = chars.myCharacter;
        LobbyState.isConfirmed = chars.isConfirmed;
        LobbyState.joinedAt = chars.joinedAt;
    }

    // 3. Derive authority from the FRESH roster
    refreshHostAuthority();

    if (LobbyState.isHost && LobbyState.uid) {


        const hostPath = firebase.database().ref(PATHS.hostUID());

        hostPath.transaction(function(dbHost) {
            if (dbHost === null || dbHost === LobbyState.uid ||
                !LobbyState.cachedPlayerList.some(function(p) { return p.uid === dbHost; })) {
                return LobbyState.uid;
            }
            return; // abort — a live host owns the label
        }).then(function(result) {
            // Arm the hook whenever the node points at ME —
            // whether I just claimed it or it was already mine (e.g., after a reload).
            if (result.snapshot && result.snapshot.val() === LobbyState.uid) {
                hostPath.onDisconnect().set(null);
            }
        }).catch(function(err) {
            console.error('[HOST-MIG] Transaction failed:', err);
        });
    }

    
    if (!LobbyState.rejoinMode) {
        LobbyState.statusMessage = (LobbyState.isHost ? 'HOST' : 'CLIENT') + ' - ' +
                                   (LobbyState.myCharacter || 'No char') + ' | ' +
                                   LobbyState.reservedCharacters.length + '/4 taken';
    }
}

function getSortedPlayers(players) {
    return [...players].sort(function(a, b) { // ← Copy first
        const timeA = (a.joinedAt !== undefined && a.joinedAt !== null) 
            ? a.joinedAt : Infinity;
        const timeB = (b.joinedAt !== undefined && b.joinedAt !== null) 
            ? b.joinedAt : Infinity;

        const timeDiff = timeA - timeB;
        if (timeDiff !== 0) return timeDiff;
        
        return String(a.uid || '').localeCompare(String(b.uid || ''));
    });
}



/**
 * Derives host identity from the live roster and reconciles local flags.
 * Pure derivation — no network writes, no broadcasts, no race windows.
 */
function refreshHostAuthority() {
    if (LobbyState.mode !== 'online') return;

    const roster = LobbyState.cachedPlayerList || [];
    if (roster.length === 0) return;

    const derivedHostUid = roster[0].uid;
    const iAmHost = (derivedHostUid === LobbyState.uid);

    const wasMeHost = (LobbyState.hostUid === LobbyState.uid);
    if (LobbyState.hostUid !== derivedHostUid) {
        console.log(`⚖️ [AUTHORITY] Host is now ${derivedHostUid} (was ${LobbyState.hostUid || 'none'})`);
        LobbyState.hostUid = derivedHostUid;
    }
    LobbyState.isHost = iAmHost;

    if (iAmHost && !wasMeHost) {
        npcSessionGraceUntil = performance.now() + NPC_SESSION_GRACE_MS;
        for (const k in headlessAdoptedRooms) delete headlessAdoptedRooms[k];
        for (const k in npcDescSigCache) delete npcDescSigCache[k];
        for (const k in adoptingRooms) delete adoptingRooms[k];
        console.log('[NPC-NET] Session host takeover — grace + adoption armed.');

        if (isNetworkReady()) {
            firebase.database().ref(PATHS.shieldsRoot()).once('value').then(function(snap) {
                const root = snap.val() || {};
                for (const roomId in root) syncRoomShields(roomId, root[roomId], false);
            }).catch(function(err) {
                console.warn('[SHIELD-NET] Host takeover hydrate failed:', err);
            });
        }
    }


    // Reconcile the runtime simulation flag without rebuilding the array
    if (GameState.playerArr) {
        for (let i = 0; i < GameState.playerArr.length; i++) {
            GameState.playerArr[i].isHost = (GameState.playerArr[i].uid === derivedHostUid);
        }
    }
}


function processCharacterStates(players, myUid) {
    const reserved = [];
    let myChar = null;
    let isConf = false;
    let joined = null;

    players.forEach(function(p) {
        if (p.character && p.confirmed === true && p.uid !== myUid) reserved.push(p.character);  // ← Only reserve after CONFIRM
        if (p.uid === myUid) {
            myChar = p.character;
            isConf = p.confirmed === true;
            joined = p.joinedAt || null;
        }
    });

    return { reservedCharacters: reserved, myCharacter: myChar, isConfirmed: isConf, joinedAt: joined };
}



// ==============================================================================
// GLYPH BITS PUBLICATION (any client, transaction OR-merge)
// ─── EDIT FUNCTION SIGNATURE + FULL BODY ───
// Any client publishes when its local GLYPH_BITS grows.
// Transaction OR-merge makes concurrent unlocks commutative (safe).
// ==============================================================================

function aggregateAndBroadcastGlyphBits() {
    if (!isNetworkReady() || !GameState.player) return;

    const current = GlyphBits.get();
    if (current === lastBroadcastGlyphBits) return;

    const outgoing = current;
    firebase.database().ref(PATHS.gameGlyphBits()).transaction(function(cur) {
        return (cur | 0) | outgoing;
    });

    lastBroadcastGlyphBits = outgoing;
    console.log(`[Glyph] Published bits: ${outgoing} (binary: ${bitsToBinary(outgoing)})`);
}


// =====================
// GLOBAL PAUSE 
// =====================
const PAUSE_TOGGLE_LOCKOUT_MS = 1500; //prevent pause spamming
//let lastBroadcastPaused = null;
let lastPauseToggleAt = 0; 

/**
 * 3Pause toggle sub-routines.
 */
function toggleOfflinePause() {
    const newValue = !GameState.isGlobalPaused;
    GameState.isGlobalPaused = newValue;

    if (typeof GameState.phase !== 'undefined' && GameState.phase !== PHASE.LOBBY) {
        triggerAudioFx(newValue ? 'menuSelect1' : 'menuSelect2', 0.4);
    }
    console.log(`[PAUSE] Local pause toggled offline: ${GameState.isGlobalPaused}`);
}

function isPauseToggleDebounced() {
    const now = Date.now();
    if (now - lastPauseToggleAt < PAUSE_TOGGLE_LOCKOUT_MS) {
        console.log('[PAUSE] Toggle request ignored (cooldown lockout window active).');
        return true;
    }
    lastPauseToggleAt = now;
    return false;
}

function publishPauseToServer(newValue) {
    GameState.isGlobalPaused = newValue;
    const ref = firebase.database().ref(PATHS.gamePaused());
    ref.set(newValue);

    if (newValue) {
        ref.onDisconnect().set(false);
    } else {
        cancelDisconnect(ref);
    }
}

function requestToggleGlobalPause() {
    InputState.cancelMouseHold();

    if (!isNetworkReady() || !GameState.player){
        toggleOfflinePause();
        return;
    }

    if (isPauseToggleDebounced()) return;
    publishPauseToServer(!GameState.isGlobalPaused);
}


function detachLobbyListeners() {
    if (typeof firebase === 'undefined') return;
    // Detaches only 'lobby'-scoped listeners (e.g. gamePhase); retains 'global' roster feed
    detachListenersByScope('lobby');
    console.log("[Network] Lobby listeners detached (roster feed retained).");
}
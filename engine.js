//engine.js
"use strict"

let lastTime = 0;
let fps = 60;
let gameTime = 0; 
// =====================
// GAME LOOP
// =====================



function initiateGameLoop(){
    
    GameState.currentParsedPuzzle = parsePuzzleString(testPzl_3);
    
    GameState.phase = PHASE.LOBBY;
    if (typeof initLobbyState === 'function') {
        initLobbyState(); 
    } else {
        console.warn("[ENGINE] initLobbyState() not found - lobby state may be uninitialized");
    }
    
    
    GameState.roomObjArr = buildroomObjects(GameState.currentParsedPuzzle, GameState.phase);

    //let entranceIdx = GameState.roomObjArr.findIndex(room => room.roomId === "Entrance");
    let entranceIdx = getRoomIndexByRoomName(TERMINAL.ENTRANCE);
    GameState.currentRoomIndex = (entranceIdx !== -1) ? entranceIdx : 0;
   
    lastTime = performance.now();
    requestAnimationFrame(gameLoop);
}

// engine.js -> gameLoop()
function gameLoop(timestamp) {
    const deltaTime = timestamp - lastTime;
    lastTime = timestamp;

    if (deltaTime > 0) {
        const rawFps = 1000 / deltaTime;
        fps = Math.round(fps + (rawFps - fps) * 0.1); 
    }

    const clampedDt = Math.min(deltaTime, 100);

    if (!GameState.isGlobalPaused) {
        gameTime += clampedDt / 1000;
    }
    
    // ✨ 1. UPDATE CINEMATIC OVERLAY TIMELINES UNCONDITIONALLY EACH FRAME TICK
    if (typeof updatePhaseTransitionAnimation === 'function') {
        updatePhaseTransitionAnimation(timestamp);
    }

    if (GameState.phase === PHASE.GALLERY && typeof updateGalleryCredits === 'function') {
        updateGalleryCredits(clampedDt / 1000);
    }

    // ✨ 2. FREEZE LOGICAL POSITION TASKS ONLY DURING THE ACTIVE FADE FLIP
    if (transitionState === "none") {
        update(clampedDt);
    }
    
    drawScene();
    requestAnimationFrame(gameLoop);
}



// =====================
// UPDATE SYSTEM
// =====================
/*
function updatePlayerPosition(movement, deltaTime) {
    if (!GameState.player || !GameState.inputAllowed || GameState.isGlobalPaused) {
        return;
    }

    //const movement = getPlayerMovementVector();
    
    // Apply movement scaled by deltaTime (for consistent speed across frame rates)
    const dtSeconds = deltaTime / 1000;
    //GameState.player.velocity = movement
    GameState.player.x += movement.x * dtSeconds;
    GameState.player.y += movement.y * dtSeconds;
    
    // Boundary checking (keep player in play area)
    applyPlayerBoundaries(); //<- (SHD) may replace with contingency to keep player from wandering off screen
}
*/

function applyPlayerBoundaries() {
    const p = GameState.player;
    const minX = OFFSET_PLAY_X + p.radius;
    const maxX = OFFSET_PLAY_X + PLAY_WIDTH - p.radius;
    const minY = OFFSET_PLAY_Y + p.radius;
    const maxY = OFFSET_PLAY_Y + PLAY_HEIGHT - p.radius;

    if (p.isTrapped) {
        if (p.x < minX) { p.x = minX; p.trapDir.x = Math.abs(p.trapDir.x); }
        else if (p.x > maxX) { p.x = maxX; p.trapDir.x = -Math.abs(p.trapDir.x); }

        if (p.y < minY) { p.y = minY; p.trapDir.y = Math.abs(p.trapDir.y); }
        else if (p.y > maxY) { p.y = maxY; p.trapDir.y = -Math.abs(p.trapDir.y); }
        return;
    }

    p.x = clamp(p.x, minX, maxX);
    p.y = clamp(p.y, minY, maxY);
}



/**
 * 2.4: Decomposed frame-update sub-routines.
 */
function updateLobby() {
    processLobbyInput();
    InputState.clearClickEdges();
}

/**
 * Single decoder for fountain colliders: (cx, cy, colliderRadius) per
 * 'fountain' interactor.
 */
function forEachFountainCollider(roomObj, fn) {
    if (!roomObj || !roomObj.interactors) return;
    for (let i = 0; i < roomObj.interactors.length; i++) {
        const item = roomObj.interactors[i];
        if (item && item.type === "fountain") {
            fn(item.cx, item.cy, item.colliderRadius, item);
        }
    }
}

function resolveEnvironmentCollisions(plyr, roomObj, barriers, velocity) {
    if (plyr.isTrapped) {
        const trapSpeed = MOVEMENT.SPEED * BUBBLE.SPEED_MULT;
        resolveTrappedRectBounce(plyr, barriers);
        forEachFountainCollider(roomObj, function (cx, cy, radius) {
            resolveTrappedCircleBounce(plyr, cx, cy, radius);
        });
        applyPlayerBoundaries();
        plyr.velocity.x = plyr.trapDir.x * trapSpeed;
        plyr.velocity.y = plyr.trapDir.y * trapSpeed;
        return;
    }

    resolveWallPass(plyr, barriers, velocity);
    forEachFountainCollider(roomObj, function (cx, cy, radius) {
        pushOutOfCircle(plyr, cx, cy, radius);
    });
    applyPlayerBoundaries();
}


function updateMovementAndCollision(deltaTime, dtSeconds) {
    const plyr = GameState.player;
    const roomObj = getCurrentRoom();
    if (!plyr || !roomObj) return;

    plyr.updateConditions(dtSeconds);
    if (plyr.isDying) {
        if (typeof interpolateRemotePlayers === 'function') {
            interpolateRemotePlayers(dtSeconds);
        }
        return;
    }

    let movement;

    if (plyr.isTrapped) {
        if (plyr.trapDir.x === 0 && plyr.trapDir.y === 0) {
            plyr.trapDir = { x: 1, y: 0 };
        }
        const trapSpeed = MOVEMENT.SPEED * BUBBLE.SPEED_MULT;
        movement = {
            x: plyr.trapDir.x * trapSpeed,
            y: plyr.trapDir.y * trapSpeed
        };
    } else {
        movement = getPlayerMovementVector();
        const kb = getKnockbackContribution(plyr);
        movement.x += kb.x;
        movement.y += kb.y;
    }
    updateKnockback(plyr, dtSeconds);

    if (typeof interpolateRemotePlayers === 'function') {
        interpolateRemotePlayers(dtSeconds);
    }

    if (!GameState.inputAllowed || GameState.isGlobalPaused) return;

    const barriers = buildActiveBarriers(roomObj, plyr.state);

    // Sub-step displacement so high knockback or lag spikes cannot tunnel through walls/barriers
    const totalDx = movement.x * dtSeconds;
    const totalDy = movement.y * dtSeconds;
    const dist = Math.hypot(totalDx, totalDy);
    const maxStep = Math.max(8, plyr.radius * 0.375); // ~12px max per step
    const steps = Math.max(1, Math.ceil(dist / maxStep));
    const stepDt = dtSeconds / steps;

    plyr.velocity = { x: movement.x, y: movement.y };

    for (let s = 0; s < steps; s++) {
        plyr.x += plyr.velocity.x * stepDt;
        plyr.y += plyr.velocity.y * stepDt;
        resolveEnvironmentCollisions(plyr, roomObj, barriers, plyr.velocity);
    }

    // Peer & awake-NPC circle separation, clamped to maxStep before trailing environment pass
    const peerCircles = collectPeerPlayerCircles(plyr, roomObj)
        .concat(collectPeerActorCircles(plyr, roomObj, getAwakeNPCActors(roomObj)));

    if (peerCircles.length > 0) {
        if (plyr.isTrapped) {
            const trapSpeed = MOVEMENT.SPEED * BUBBLE.SPEED_MULT;
            for (const c of peerCircles) {
                resolveTrappedCircleBounce(plyr, c.x, c.y, c.radius);
            }
            plyr.velocity.x = plyr.trapDir.x * trapSpeed;
            plyr.velocity.y = plyr.trapDir.y * trapSpeed;
            resolveEnvironmentCollisions(plyr, roomObj, barriers, plyr.velocity);
        } else {
            const prePushX = plyr.x;
            const prePushY = plyr.y;
            resolvePeerPass(plyr, peerCircles);

            const pushDx = plyr.x - prePushX;
            const pushDy = plyr.y - prePushY;
            const pushDist = Math.hypot(pushDx, pushDy);
            if (pushDist > maxStep) {
                const scale = maxStep / pushDist;
                plyr.x = prePushX + pushDx * scale;
                plyr.y = prePushY + pushDy * scale;
            }

            resolveEnvironmentCollisions(plyr, roomObj, barriers, plyr.velocity);
        }
    }

    processFountainPhysics(dtSeconds);
    processBBEGShieldPushout();
}

function updateChargePipeline(dtSeconds) {
    const p = GameState.player;
    fireCooldownTimer = Math.max(0, fireCooldownTimer - dtSeconds);
    chargedCooldownTimer = Math.max(0, chargedCooldownTimer - dtSeconds);

    // Incapacitated players cannot fire or shield. Cursor tracking (mousemove) stays live;
    // an in-flight hold is cancelled so releasing later can't smuggle a shield/charged shot.
    if (p && p.isIncapacitated()) {
        if (InputState.mouse.mouseIsHeld) InputState.cancelMouseHold();
        p.isCharging = false;
        p.isCharged = false;
        p.chargeProgress = 0;
        return;
    }

    const hasWand = !!(p && p.hasWand);

    if (InputState.mouse.justClicked) {
        const standardKey = hasWand ? 'starRadiant' : 'standard';

        if (tryFireProjectile(standardKey)) {
            InputState.mouse.mouseDownAt = performance.now();
            InputState.mouse.mouseIsHeld = true;
        }
    }

    if (InputState.mouse.mouseIsHeld && !InputState.mouse.justReleased && p) {
        const elapsed = performance.now() - InputState.mouse.mouseDownAt;
        const chargeDelayMs = FIRE_COOLDOWN_SECONDS * 1000; // 250ms — ignore rapid-fire taps
        if (elapsed < chargeDelayMs) {
            p.isCharging = false;
            p.isCharged = false;
            p.chargeProgress = 0;
        } else {
            p.chargeProgress = clamp((elapsed - chargeDelayMs) / (CHARGE.SPARK_AT_MS - chargeDelayMs), 0, 1);
            p.isCharged = (elapsed >= CHARGE.SPARK_AT_MS) && (chargedCooldownTimer <= 0);
            p.isCharging = !p.isCharged;
        }
    }



    if (InputState.mouse.justReleased) {
        if (InputState.mouse.mouseIsHeld) {
            const elapsed = performance.now() - InputState.mouse.mouseDownAt;

            if (elapsed < CHARGE.RING_AT_MS) {
                // < 1.0s: Standard shot already fired on press
            } else if (elapsed < CHARGE.SPARK_AT_MS) {
                deployShield();
                console.log(`[SHIELD-STUB] Would deploy shield, held ${(elapsed / 1000).toFixed(2)}s`);
            } else {
                if (chargedCooldownTimer <= 0) {
                    const chargedKey = hasWand ? 'starTrail' : 'charged';
                    if (tryFireProjectile(chargedKey)) {
                        chargedCooldownTimer = CHARGED_COOLDOWN_SECONDS;
                    }
                } else {
                    triggerAudioFx('menuSelect2', 0.2);
                    console.log(`[CHARGE] Charged shot on cooldown (${chargedCooldownTimer.toFixed(2)}s remaining)`);
                }
            }
        }

        if (p) {
            p.isCharging = false;
            p.isCharged = false;
            p.chargeProgress = 0;
        }
        InputState.mouse.mouseIsHeld = false;
        InputState.mouse.mouseDownAt = 0;
    }
}



function updateCombatSim(dtSeconds) {
    const currentRoom = getCurrentRoom();
    updateShields(dtSeconds);

    // Simulate projectiles in current room AND any headless rooms with active NPC shots
    for (let i = 0; i < GameState.roomObjArr.length; i++) {
        const r = GameState.roomObjArr[i];
        if (!r || !r.projectiles || r.projectiles.length === 0) continue;
        if (r !== currentRoom && !isHostClient()) continue;
        updateProjectilesForRoom(r, dtSeconds);
        checkProjectileCollisions(r);
    }

    updateRoomNPCs(dtSeconds);
    updateDeathFX(currentRoom, dtSeconds);
    updateGrateAnimations(dtSeconds);
}





function updateNetworkSync() {
    if (typeof aggregateAndBroadcastMapButtons === 'function') aggregateAndBroadcastMapButtons();
    if (typeof aggregateAndBroadcastGlyphBits === 'function') aggregateAndBroadcastGlyphBits();
    if (typeof updateGamePlayerHeartbeat === 'function') updateGamePlayerHeartbeat();
    checkNetworkVectorTransmission();
}

function update(deltaTime) {
    if (GameState.phase !== PHASE.LOBBY && GameState.player) {
        startHeadlessNpcDriver();
        startCombatRecordPruner();
    }
    if (GameState.phase === PHASE.LOBBY) {


        updateLobby();
        return;
    }

    if (!GameState.player) {
        InputState.clearClickEdges();
        return;
    }

    const dtSeconds = deltaTime / 1000;

    if (GameState.isGlobalPaused) {
        updateNetworkLifecycleOnly(dtSeconds);
        return;
    }

    updateMovementAndCollision(deltaTime, dtSeconds);

    checkPhaseInteractions(dtSeconds);
    if (typeof broadcastMySwitchOccupancy === 'function') broadcastMySwitchOccupancy();
    if (typeof broadcastMyButtonOccupancy === 'function') broadcastMyButtonOccupancy();
    
    if (typeof broadcastMyBBEGSwitchOccupancy === 'function') broadcastMyBBEGSwitchOccupancy();
    if (typeof aggregateAndBroadcastBBEGBits === 'function') aggregateAndBroadcastBBEGBits();
    
    
    if (typeof aggregateAndBroadcastSwitchBits === 'function') aggregateAndBroadcastSwitchBits();
    if (typeof syncSwitchInteractorsWithBits === 'function') syncSwitchInteractorsWithBits();

    checkPhaseTransitions();
    checkPlayerTransition();

    updateChargePipeline(dtSeconds);
    updateCombatSim(dtSeconds);
    updateNetworkSync();

    InputState.clearClickEdges();
}





/**
 * Keeps the network replication layers alive while bypassing active physics simulation.
 * Ensures player heartbeats, late-join convergence, and velocity resets ship smoothly.
 * @param {number} dtSeconds - Clamped frame delta time in seconds
 */
function updateNetworkLifecycleOnly(dtSeconds) {
    if (typeof interpolateRemotePlayers === 'function') {
        interpolateRemotePlayers(dtSeconds);  // late joiners converge; frozen peers settle
    }

    if (typeof updateGamePlayerHeartbeat === 'function') {
        updateGamePlayerHeartbeat();          // self-rate-limited via HEARTBEAT_RATE
    }

    if (GameState.player) {
        updateKnockback(GameState.player, dtSeconds);
    }
    // 🌟 ANIMATION FIX: Explicitly drop tracking vectors to zero so 
    // checkNetworkVectorTransmission correctly flags the change and idles peer sprites.
    if (GameState.player && GameState.player.velocity) {
        GameState.player.velocity.x = 0;
        GameState.player.velocity.y = 0;
    }

    if (typeof checkNetworkVectorTransmission === 'function') {
        checkNetworkVectorTransmission();     // ships the final stationary state packet
    }

    // Flush pending switch/button edge inputs captured right as the frame froze
    if (typeof broadcastMySwitchOccupancy === 'function')      broadcastMySwitchOccupancy();
    if (typeof broadcastMyButtonOccupancy === 'function')      broadcastMyButtonOccupancy();
    if (typeof broadcastMyBBEGSwitchOccupancy === 'function')  broadcastMyBBEGSwitchOccupancy();
    if (typeof aggregateAndBroadcastSwitchBits === 'function') aggregateAndBroadcastSwitchBits();
    if (typeof aggregateAndBroadcastMapButtons === 'function') aggregateAndBroadcastMapButtons();
    if (typeof aggregateAndBroadcastBBEGBits === 'function')   aggregateAndBroadcastBBEGBits();
    if (typeof aggregateAndBroadcastGlyphBits === 'function')  aggregateAndBroadcastGlyphBits();

    //InputState.mouse.justClicked = false;  // swallow cursor clicks during freeze
    //InputState.mouse.justReleased = false;
    InputState.clearClickEdges();  // swallow cursor clicks during freeze

}

/**
 * Builds the active barrier list for a given room and actor state.
 * (NPC-KEEP: general signature serves as the injection seam for NPC obstacles.)
 */

function buildActiveBarriers(roomObj, actorState) {
    const barriers = [];

    for (const c of roomObj.colliders) {
        if (c.type === 'wall') {
            barriers.push(c);
        } else if (c.type === 'gate') {
            const canPass = canPlayerPass(roomObj, c.dir, actorState);
            if (!canPass) {
                barriers.push(c);
            }
        }
    }
    if ((GameState.phase === PHASE.EXPLORATION || GameState.phase === PHASE.STATE_PUZZLE) && roomObj.crates) {
        for (const crate of roomObj.crates) {
            if (crate.isBroken || !crate.rect) continue;
            barriers.push({
                x: crate.rect.x,
                y: crate.rect.y,
                w: crate.rect.w,
                h: crate.rect.h,
                rect: crate.rect
            });
        }
    }

    if ((GameState.phase === PHASE.EXPLORATION || GameState.phase === PHASE.STATE_PUZZLE) && roomObj.traps) {
        for (const trap of roomObj.traps) {
            if (trap.isSprung || !trap.rect) continue;   // sprung → walk through freely
            barriers.push({
                x: trap.rect.x,
                y: trap.rect.y,
                w: trap.rect.w,
                h: trap.rect.h,
                rect: trap.rect
            });
        }
    }

    if (roomObj.NPCs) {
        for (const npc of roomObj.NPCs) {
            if (!npc || npc.active !== true) continue;
            const blocker = npc.getBlockerShape ? npc.getBlockerShape() : null;
            if (blocker) barriers.push(blocker);
        }
    }

    return barriers;
}

function resolveWallPass(plyr, barriers, movement) {
    const collisionResult = resolvePlayerCollisions(plyr, barriers, movement);
    plyr.velocity = collisionResult.collided ? collisionResult.slideVelocity : movement;
}

function resolvePeerPass(plyr, peerCircles) {
    const peerResult = resolvePlayerCircleCollisions(plyr, peerCircles, plyr.velocity);
    if (!peerResult.collided) return;

    plyr.velocity = peerResult.slideVelocity;

    // Conditional peer shove when impact speed clears threshold
    const deepest = peerResult.collisions[0];
    if (deepest && deepest.obstacle.vx !== undefined) {
        const relVx = plyr.velocity.x - deepest.obstacle.vx;
        const relVy = plyr.velocity.y - deepest.obstacle.vy;
        const relSpeed = getDistance(0, 0, relVx, relVy);
        if (relSpeed > KNOCKBACK.PEER_MIN_IMPACT_SPEED) {
            applyKnockback(plyr, deepest.obstacle.x, deepest.obstacle.y, KNOCKBACK.PEER_SHOVE_POWER);
        }
    }
}

/*
function checkPlayerCollision(movement) {
    const roomObj = getCurrentRoom();
    const plyr = GameState.player;
    const barriers = buildActiveBarriers(roomObj, plyr.state);

    // 1. Primary wall & crate pass
    resolveWallPass(plyr, barriers, movement);

    // 2. Peer actor pass + explicit second wall pass (prevents peer push-through into walls)
    //const peerCircles = collectPeerPlayerCircles(plyr, roomObj);
    const peerCircles = collectPeerPlayerCircles(plyr, roomObj).concat(collectPeerActorCircles(plyr, roomObj, getAwakeNPCActors(roomObj)));

    if (peerCircles.length > 0) {
        resolvePeerPass(plyr, peerCircles);
        resolveWallPass(plyr, barriers, plyr.velocity);
    }
}
*/     

/**
 * 2.2: Scans room transition zones and returns the first passable overlap, or null.
 */
function detectTransitionOverlap(roomObj, plyr) {
    const pCirc = playerCircle(plyr);
    const interactArr = roomObj.interactors;

    for (let i = 0; i < interactArr.length; i++) {
        const interactor = interactArr[i];
        if (interactor.type !== 'transition' && interactor.type !== 'galleryExit') continue;

        const dir = interactor.dir;
        const nextRoomIndex = roomObj.neighbors[dir];
        const rect = createRect(interactor.x, interactor.y, interactor.w, interactor.h);

        if (circleRectOverlap(pCirc, rect)) {
            const nextState = passTable[roomObj.byteVal][dir][plyr.state];
            if (nextState !== 0) {
                return { nextRoomIndex, dir, nextState };
            }
        }
    }
    return null;
}



function checkPlayerTransition() {
    const prevRoomIndex = GameState.currentRoomIndex;
    const roomObj = getCurrentRoom();
    const plyr = GameState.player;
    if (!roomObj || !plyr || plyr.isDying) return;

    const hit = detectTransitionOverlap(roomObj, plyr);
    if (hit) {
        if (typeof triggerGalleryExitIfHit === 'function' && triggerGalleryExitIfHit(hit)) {
            return;
        }
        handleRoomTransition(prevRoomIndex, hit.nextRoomIndex, hit.dir, hit.nextState);
    }

}




function cleanupRoomCombatEntities(roomObj) {
    if (!roomObj) return;
    if (isNetworkReady() && Array.isArray(roomObj.projectiles)) {
        for (const p of roomObj.projectiles) {
            if (p && p.active && p.projId && p.ownerID === 'local') {
                const projRef = firebase.database().ref(PATHS.roomProjectile(roomObj.roomId, p.projId));
                cancelDisconnect(projRef);
                projRef.remove()
                    .catch(err => console.error("Failed to reclaim projectile on room exit:", err));
            }
        }
    }
    roomObj.projectiles = [];  // Clear LOCAL references only
    roomObj.deathFX = [];      // Clear room-local death bursts on room exit
    // Host keeps shields in memory so headless NPC projectile collisions still respect them

    if (!isHostClient()) {
        roomObj.shields = [];
    }
}



function handleRoomTransition(prevRoomIndex, nextRoomIndex, dir, nextState) {
    const plyr = GameState.player;
    const nextRoomObj = GameState.roomObjArr[nextRoomIndex];
    if (!nextRoomObj) return;


    const nextRoomId = nextRoomObj.roomId;
    
    // Zero local occupancy publish caches and push clean 0s on room exit
    if (typeof clearLocalOccupancyOnRoomExit === 'function') {
        clearLocalOccupancyOnRoomExit();
    }
    
    // State changes for terminal rooms
    if (isTerminalRoom(nextRoomId)) {
        plyr.state = 3;
    } else {
        plyr.state = nextState;
    }

    // Player position shift across the doorway
    if (dir === 0) plyr.y += ROOM_WARP_TILES * TILE_SIZE;
    if (dir === 1) plyr.x -= ROOM_WARP_TILES * TILE_SIZE;
    if (dir === 2) plyr.y -= ROOM_WARP_TILES * TILE_SIZE;
    if (dir === 3) plyr.x += ROOM_WARP_TILES * TILE_SIZE;


    GameState.currentRoomIndex = nextRoomIndex;
    plyr.roomId = nextRoomId;

    // Immediately publish new room ID to Firebase before subscribing
    if (typeof checkNetworkVectorTransmission === 'function') {
        checkNetworkVectorTransmission();
    }

    subscribeToCurrentRoomVectors();

    // Cleanup old room's projectiles (memory hygiene + RTDB reclaim)
    cleanupRoomCombatEntities(GameState.roomObjArr[prevRoomIndex]);

    updateAutoMapVisit(nextRoomIndex);

    nextRoomObj.colliders = assembleStaticColliders(nextRoomObj, GameState.phase);
}





//Phase Interactors


// ✅ FIXED ENGINE LAYER INTERACTION SCANNER:
function checkPhaseInteractions(dtSeconds = 0) {
    if (!GameState.player || !GameState.roomObjArr[GameState.currentRoomIndex]) return;

    const roomObj = getCurrentRoom();
    const player = GameState.player;

    // Monitor both Switches and Map Buttons frame-by-frame during exploration
    if (GameState.phase === PHASE.EXPLORATION) {
        forEachInteractor(roomObj, 'switch', int => int.checkPlayer(player));
        forEachInteractor(roomObj, 'button', int => {
            if (typeof int.update === 'function') int.update(dtSeconds);
            int.checkPlayer(player);
        });
    } else if (GameState.phase === PHASE.STATE_PUZZLE) {

        forEachInteractor(roomObj, 'lock', int => int.checkPlayer(player));
    } else if (GameState.phase === PHASE.BOSS) {
        forEachInteractor(roomObj, 'bbeg_switch', int => {
            if (typeof int.update === 'function') int.update(dtSeconds);
            int.checkPlayer(player);
        });
    }


    // 🔥 PHASE 1 PICKUPS (maps + crate food drops)
    if (GameState.phase === PHASE.EXPLORATION) {
        for (let pickup of roomObj.pickups) {
            if (!pickup.active) continue;
            if (pickup.type === 'map' || pickup.type === 'food') {
                pickup.checkPlayer(player);
            }
        }
        // ⚠️ Do NOT filter here — drawPhase1MapGrates() needs the 
        // inactive map objects to keep drawing the open hole/grate!
    }

    
       // Pickups system handler
    if (GameState.phase === PHASE.STATE_PUZZLE) {
        for (let pickup of roomObj.pickups) {
            if (!pickup.active) continue;
            
            if (pickup.type === 'key') {
                pickup.checkPlayer(player);
            }
            else if (pickup.type === 'food') {
                pickup.checkPlayer(player);  
            }
        }
        roomObj.pickups = roomObj.pickups.filter(p => p.active || p.type === 'key');
    }

    if (GameState.phase === PHASE.BOSS) {
        for (let pickup of roomObj.pickups) {
            if (!pickup.active) continue;
            if (pickup.type === 'wand') {
                pickup.checkPlayer(player);
            }
        }
        roomObj.pickups = roomObj.pickups.filter(p => p.active || p.type === 'wand');
    }
}



//FOUNTAINS
function processFountainPhysics(dtSeconds) {
    const activeRoom = getCurrentRoom();
    const p = GameState.player;
    if (!activeRoom || !p) return;

    forEachFountainCollider(activeRoom, function (cx, cy, colliderRadius, item) {
        // --- PART A: PERMANENT SOLID CIRCLE WALL COLLIDER (0.875 TILE) ---
        pushOutOfCircle(p, cx, cy, colliderRadius);

        // --- PART B: PHASE 2+ HEALING ZONE TRIGGER (1.0 TILE) ---
        if (GameState.phase >= 2) {
            const distance = getDistance(p.x, p.y, cx, cy);
            const minHealDistance = item.interactorRadius + p.radius;

            if (distance <= minHealDistance) {
                if (p.hp === undefined) p.hp = 100;
                if (p.hp < 100) {
                    p.hp = Math.min(100, p.hp + FOUNTAIN_HEAL_RATE_HP_PER_SEC * dtSeconds);
                }
                //(SHD) - may have player object property to regen mana/magic. Fountain will double the rate or be instant
                if (p.mp === undefined) p.mp = 100;
                if (p.mp < 100) {
                    p.mp = Math.min(100, p.mp + FOUNTAIN_REGEN_MP_RATE_PER_SEC * dtSeconds);
                }
            }
        }
    });
}



// BBEG outer shield ring: solid circular barrier (OUTER_RADIUS = 128px).
// Blocks entry even at full sprint — same sub-stepped frame as movement,
// so tunneling is handled by the existing per-frame cadence.
function processBBEGShieldPushout() {
    if (GameState.phase !== PHASE.BOSS) return;

    const activeRoom = getCurrentRoom();
    const p = GameState.player;
    if (!activeRoom || !p) return;

    const shield = activeRoom.bbegShield;
    if (!shield || shield.isDead()) return;
    const center = shield.getCenter();
    if (p.isTrapped) {
        const trapSpeed = MOVEMENT.SPEED * BUBBLE.SPEED_MULT;
        if (resolveTrappedCircleBounce(p, center.x, center.y, BBEG_SHIELD.OUTER_RADIUS)) {
            p.velocity.x = p.trapDir.x * trapSpeed;
            p.velocity.y = p.trapDir.y * trapSpeed;
        }
        return;
    }
    pushOutOfCircle(p, center.x, center.y, BBEG_SHIELD.OUTER_RADIUS);
}




let fireCooldownTimer = 0;
let chargedCooldownTimer = 0;
const FIRE_COOLDOWN_SECONDS = 0.25;  // 4 shots/sec max

/**
 * Resolves aim vector, spawn offset, and constructs a local Projectile instance.
 */
function computeAimAndSpawnProjectile(roomIdx, variantKey) {
    const variant = PROJECTILE_VARIANTS[variantKey] || PROJECTILE_VARIANTS.standard;
    const p = GameState.player;

    const dir = getNormalizedVector(p.x, p.y, InputState.mouse.x, InputState.mouse.y);
    const vx = dir.x * variant.speed;
    const vy = dir.y * variant.speed;

    const spawnOffset = 2;
    const spawnX = p.x + dir.x * (p.radius + spawnOffset);
    const spawnY = p.y + dir.y * (p.radius + spawnOffset);

    const proj = new Projectile(roomIdx, spawnX, spawnY, vx, vy, 'local', 'PC', variant, variantKey);
    proj.state = p.state;
    return proj;
}

function fireTrapSpread(roomObj, trap) {
    const rng = new SeededRandom(hashStringToSeed(trap.uid));
    const vKey = (trap.trapVariant && PROJECTILE_VARIANTS[trap.trapVariant]) ? trap.trapVariant : 'trap';
    const variant = PROJECTILE_VARIANTS[vKey];
    const count = (vKey === 'bubble') ? TRAP.BUBBLE_SPREAD_COUNT : TRAP.SPREAD_COUNT;
    const speed = variant.speed || TRAP.SPREAD_SPEED;
    const baseAngle = rng.next() * TAU;

    for (let i = 0; i < count; i++) {
        const ang = baseAngle + (TAU / count) * i;
        const proj = new Projectile(
            roomObj.index,
            trap.cx,
            trap.cy,
            Math.cos(ang) * speed,
            Math.sin(ang) * speed,
            'trap:' + trap.uid,
            'TRAP',
            variant,
            vKey
        );
        roomObj.projectiles.push(proj);
    }
}



function tryFireProjectile(variantKey = 'standard') {
    if (!GameState.player || !GameState.inputAllowed || GameState.player.isSilenced) return false;

    const isStandardShot = (variantKey === 'standard' || variantKey === 'starRadiant');
    const isChargedShot  = (variantKey === 'charged'  || variantKey === 'starTrail');
    if (isStandardShot && fireCooldownTimer > 0) return false;

    const roomIdx = GameState.currentRoomIndex;
    const roomObj = GameState.roomObjArr[roomIdx];
    if (!roomObj) return false;

    const proj = computeAimAndSpawnProjectile(roomIdx, variantKey);
    roomObj.projectiles.push(proj);

    broadcastProjectileSpawn(proj, roomObj.roomId, roomIdx);
    if (isStandardShot) {
        fireCooldownTimer = FIRE_COOLDOWN_SECONDS;
    }
    playProjectileFireSound(variantKey, null, roomObj.roomId);
    return true;
}




/**
 * Deploys a static annular-sector shield anchored at the player's current position.
 * Design decision: Shields are room-scoped records—if a player hops rooms, the shield
 * stays behind in the old room until its TTL expires.
 */
function deployShield() {
    if (!GameState.player || !GameState.inputAllowed) return false;

    const roomObj = getCurrentRoom();
    if (!roomObj) return false;
    if (!roomObj.shields) roomObj.shields = [];

    const p = GameState.player;
    const dir = getNormalizedVector(p.x, p.y, InputState.mouse.x, InputState.mouse.y);
    // Fallback to facing right (0 rad) if cursor sits dead-center on player
    const facingAngle = (dir.x === 0 && dir.y === 0) ? 0 : Math.atan2(dir.y, dir.x);

    // Enforce single active shield per owner (D14: redeploy replaces existing shield)
    const hadExisting = roomObj.shields.some(s => s.ownerUid === p.uid);
    roomObj.shields = roomObj.shields.filter(s => s.ownerUid !== p.uid);

    const shield = {
        ownerUid: p.uid,
        cx: p.x,
        cy: p.y,
        facingAngle: facingAngle,
        innerR: SHIELD.INNER_RADIUS,
        outerR: SHIELD.OUTER_RADIUS,
        arcRadians: SHIELD.ARC_RADIANS,
        deployedAt: serverNow(),
        duration: SHIELD.DURATION_SECONDS,
        replacement: hadExisting,
        fxTimer: hadExisting ? SHIELD.REPLACEMENT_FLASH_SECONDS : 0
    };

    roomObj.shields.push(shield);
    broadcastShieldDeploy(shield, roomObj.roomId);
    playShieldSound(roomObj.roomId);
    return true;
}


function updateShields(dt) {
    const currentRoom = getCurrentRoom();
    const trueServerNow = serverNow();

    for (let i = 0; i < GameState.roomObjArr.length; i++) {
        const roomObj = GameState.roomObjArr[i];
        if (!roomObj || !Array.isArray(roomObj.shields) || roomObj.shields.length === 0) continue;
        if (roomObj !== currentRoom && !isHostClient()) continue;

        for (let shield of roomObj.shields) {
            if (shield.fxTimer && shield.fxTimer > 0) {
                shield.fxTimer = Math.max(0, shield.fxTimer - dt);
            }
        }

        roomObj.shields = roomObj.shields.filter(shield => {
            if (typeof shield.deployedAt !== 'number') return true;
            return (trueServerNow - shield.deployedAt) / 1000 <= shield.duration;
        });
    }
}




function updateProjectilesForRoom(roomObj, dt) {
    if (!roomObj) return;

    for (let proj of roomObj.projectiles) {
        if (!proj.active) continue;
        proj.update(dt);
    }

    // Reclaim RTDB nodes for dead projectiles this client is ALLOWED to delete:
    //  - own ('local') projectiles, at any age
    //  - npc-authored projectiles, host/room-authority clients only
    roomObj.projectiles = roomObj.projectiles.filter(p => {
        if (!p.active && p.projId && isNetworkReady()) {
            const isMine = (p.ownerID === 'local');
            const isNpcShot = (typeof p.ownerID === 'string' && p.ownerID.indexOf('npc:') === 0);
            if (isMine || (isNpcShot && isHostClient())) {
                const projRef = firebase.database().ref(PATHS.roomProjectile(roomObj.roomId, p.projId));
                cancelDisconnect(projRef);
                projRef.remove().catch(err => console.warn("Failed to reclaim projectile node:", err));
            }
        }
        return p.active;
    });

}

function updateProjectiles(dt) {
    updateProjectilesForRoom(getCurrentRoom(), dt);
}



// BBEG rotating sector shield — swept segment test per blocking sector.
// Runs on EVERY client for EVERY projectile in the boss room (local + remote
// mirrors), so all clients agree with zero extra network traffic.
function checkProjVsBBEGShield(proj, roomObj) {
    if (GameState.phase !== PHASE.BOSS) return;
    const shield = roomObj.bbegShield;
    if (!shield || shield.isDead()) return;
    if (proj.ownerID === ('npc:' + shield.boss.uid)) return;   // BBEG's own shots pass through

    const mask = shield.getBlockingSectorMask();
    if (mask === 0) return;   // fully disabled — everything passes

    const rot = shield.getShieldRotation();
    const halfArc = BBEG_SHIELD.SECTOR_RADIANS / 2;
    const center = shield.getCenter();

    for (let s = 0; s < BBEG_SHIELD.SECTOR_COUNT; s++) {
        if (!(mask & (1 << s))) continue;   // open sector — invisible & permeable
        const sectorCenter = normalizeAngle(rot + (s + 0.5) * BBEG_SHIELD.SECTOR_RADIANS);
        const res = segmentInAnnularSector(
            proj.prevX, proj.prevY, proj.x, proj.y,
            center.x, center.y,
            BBEG_SHIELD.INNER_RADIUS, BBEG_SHIELD.OUTER_RADIUS,
            sectorCenter, halfArc
        );
        if (res.hit) {
            proj.active = false;
            triggerAudioFx('menuSelect2', 0.35, roomObj.roomId);   // same deny cue as player shields
            return;
        }
    }
}



/**
 * 2.3: Sub-routines for projectile collision pipeline.
 */
function checkProjVsBarriers(proj, projCircle, roomObj) {
    for (const b of roomObj.barriers) {
        if (circleRectOverlap(projCircle, b)) {
            proj.active = false;
            return;
        }
    }
}

function checkProjVsShields(proj, shooterUid, roomObj) {
    if (!Array.isArray(roomObj.shields) || roomObj.shields.length === 0) return;

    for (const shield of roomObj.shields) {
        if (shooterUid === shield.ownerUid) continue;
        if (proj.ownerType === 'NPC' && proj.ownerID === shield.ownerUid) continue;


        const halfArcRad = (shield.arcRadians || SHIELD.ARC_RADIANS) / 2;
        const hitRes = segmentInAnnularSector(
            proj.prevX, proj.prevY, proj.x, proj.y,
            shield.cx, shield.cy, shield.innerR, shield.outerR,
            shield.facingAngle, halfArcRad
        );
        if (hitRes.hit) {
            proj.active = false;
            triggerAudioFx('menuSelect2', 0.35, roomObj.roomId);
            return;
        }
    }
}


function checkProjVsCrates(proj, projCircle, roomObj) {
    if ((GameState.phase !== PHASE.EXPLORATION && GameState.phase !== PHASE.STATE_PUZZLE) || !roomObj.crates) return;
    if (proj.ownerType !== 'PC' && proj.ownerType !== 'Remote') return;

    for (const crate of roomObj.crates) {
        if (crate.isBroken) continue;

        if (circleRectOverlap(projCircle, crate.rect)) {
            proj.active = false;
            crate.isBroken = true;
            spawnCrateDropItem(roomObj, crate);
            triggerAudioFx('woodBreak', 0.6, roomObj.roomId);

            if (proj.ownerID === 'local') {
                broadcastCrateBreak(roomObj, crate);
            }
            return;
        }
    }
}


function checkProjVsTraps(proj, projCircle, roomObj) {
    if ((GameState.phase !== PHASE.EXPLORATION && GameState.phase !== PHASE.STATE_PUZZLE) || !roomObj.traps || roomObj.traps.length === 0) return;
    if (proj.ownerType !== 'PC' && proj.ownerType !== 'Remote') return;

    for (const trap of roomObj.traps) {
        if (trap.isSprung) continue;                    // sprung = inert scenery
        if (!circleRectOverlap(projCircle, trap.rect)) continue;

        proj.active = false;                            // trigger consumes the PC shot
        trap.isSprung = true;
        fireTrapSpread(roomObj, trap);
        triggerAudioFx('woodBreak', 0.6, roomObj.roomId);

        if (proj.ownerID === 'local') {
            broadcastTrapSpring(roomObj, trap);
        }
        return;
    }
}


function checkProjVsPlayers(proj, projCircle, shooterUid, roomObj) {
    for (const peer of GameState.playerArr) {
        if (!peer || peer.uid === shooterUid) continue;

        if (peer.roomId !== roomObj.roomId) continue;

        const isMe = (peer.uid === GameState.player.uid);
        if (!isMe && peer.active !== true) continue;
        if (peer.isDying) continue;

        const peerCircle = playerCircle(peer);

        if (!circCircCollision(projCircle, peerCircle)) continue;

        // Petrified PCs are immovable stone: ALL projectiles stop on them with 0 damage & 0 knockback.
        if (peer.isPetrified) {
            proj.active = false;
            triggerAudioFx('menuSelect2', 0.35, roomObj.roomId);
            return;
        }

        // Frozen PCs are pushable ice blocks: projectiles deal 0 damage, but apply knockback shove.
        if (peer.isFrozen) {
            proj.active = false;
            if (isMe) {
                const kbPower = (proj.variant && typeof proj.variant.kbPower === 'number')
                    ? proj.variant.kbPower : 220;
                if (kbPower > 0) {
                    applyKnockback(GameState.player, proj.prevX, proj.prevY, kbPower);
                }
            }
            triggerAudioFx('menuSelect2', 0.35, roomObj.roomId);
            return;
        }


        // Trapped PCs: any PC projectile (any state) pops the bubble with 0 dmg;
        // NPC/TRAP projectiles (including another bubble) are absorbed with 0 dmg.
        if (peer.isTrapped) {
            proj.active = false;
            const isPcShot = (proj.ownerType === 'PC' || proj.ownerType === 'Remote');
            if (isPcShot) {
                if (isMe) {
                    clearPlayerCondition(GameState.player, 'isTrapped');
                } else if (proj.ownerID === 'local' && isNetworkReady()) {
                    // My own shot popped a REMOTE trapped peer. Their client may
                    // miss the reconstructed copy of this hit — guarantee the pop
                    // reaches them via the bubble_pops event. The victim remains
                    // the sole authority for clearing their own condition.
                    broadcastBubblePop(roomObj.roomId, peer.uid);
                }
                triggerAudioFx('bubblePop', 0.55, roomObj.roomId);
            } else {
                triggerAudioFx('menuSelect2', 0.35, roomObj.roomId);
            }
            return;
        }

        //const isHostile = (proj.ownerType === 'TRAP') || areStatesOpposing(proj.state, peer.state);


        //const isHostile = (proj.ownerType === 'TRAP') || areStatesOpposing(proj.state, peer.state);
        const isHostile = (proj.ownerType === 'TRAP' || proj.ownerType === 'NPC') || areStatesOpposing(proj.state, peer.state);


        if (!proj.hitLog) proj.hitLog = {};
        if (proj.hitLog[peer.uid]) continue;
        proj.hitLog[peer.uid] = true;

        if (!isHostile) {
            if (isMe) console.log(`🛡️ [FRIENDLY-PASS] Allied/neutral projectile (state ${proj.state}) ignored`);
            continue;
        }

        if (isMe) {
            const dmg = (typeof proj.damage === 'number') ? proj.damage : 1;
            if (GameState.player.hp === undefined) GameState.player.hp = 100;
            GameState.player.hp = Math.max(0, GameState.player.hp - dmg);
            GameState.player.triggerHitFlash();
            proj.active = false;


            const kbPower = (proj.variant && typeof proj.variant.kbPower === 'number')
                ? proj.variant.kbPower : 0;
            if (kbPower > 0) {
                applyKnockback(GameState.player, proj.prevX, proj.prevY, kbPower);
            }

            const variant = proj.variant || {};
            const COND_MAP = [
                ['blindSec',     'isBlind'],
                ['exhaustSec',   'isExhausted'],
                ['vertigoSec',   'isVertigo'],
                ['frozenSec',    'isFrozen'],
                ['petrifiedSec', 'isPetrified'],
                ['trappedSec',   'isTrapped']
            ];
            for (const [field, cond] of COND_MAP) {
                const secs = (typeof variant[field] === 'number') ? variant[field] : 0;
                if (secs > 0 && GameState.player.hp > 0) {
                    setPlayerCondition(GameState.player, cond, secs);
                    if (cond === 'isTrapped') {
                        const len = Math.hypot(proj.vx, proj.vy);
                        GameState.player.trapDir = (len > 0)
                            ? { x: proj.vx / len, y: proj.vy / len }
                            : { x: 1, y: 0 };
                        GameState.player.knockback = { x: 0, y: 0 };
                        GameState.player.knockbackTimer = 0;
                    }
                }
            }



            console.log(`💥 [HIT-AUTH] Hostile projectile (state ${proj.state}) struck ME (state ${peer.state}) for ${dmg} dmg (HP: ${GameState.player.hp})`);

            if (GameState.player.hp <= 0) {
                GameState.player.handleDeath();
            }
        } else {
            if (typeof peer.triggerHitFlash === 'function') peer.triggerHitFlash();
            proj.active = false;
            console.log(`✨ [HIT-PREDICT] Hostile projectile clipped ${peer.uid}`);
        }

        return;
    }
}

function checkProjectileCollisions(roomObj) {
    for (const proj of roomObj.projectiles) {
        if (!proj.active) continue;

        const shooterUid = (proj.ownerID === 'local') ? GameState.player.uid : proj.ownerID;
        const projCircle = createCircle(proj.x, proj.y, proj.radius);

        checkProjVsBarriers(proj, projCircle, roomObj);
        if (!proj.active) continue;

        checkProjVsShields(proj, shooterUid, roomObj);
        if (!proj.active) continue;

        checkProjVsBBEGShield(proj, roomObj);
        if (!proj.active) continue;

        checkProjVsCrates(proj, projCircle, roomObj);
        if (!proj.active) continue;

        checkProjVsTraps(proj, projCircle, roomObj);
        if (!proj.active) continue;

        checkProjVsNPCs(proj, projCircle, roomObj);
        if (!proj.active) continue;

        checkProjVsPlayers(proj, projCircle, shooterUid, roomObj);

    }
}







function spawnCrateDropItem(roomObj, crate) {
    const dropObj = crate.drop;
    
    if (!dropObj) {
        console.warn(`[DROP] Crate ${crate.uid} had no drop object`);
        return;
    }
    
    if (roomObj.pickups.indexOf(dropObj) !== -1) return;

    
    // Activate pickup and position it where crate was standing
    dropObj.active = true;
    dropObj.cx = crate.cx;
    dropObj.cy = crate.cy;
    
    // Add to room pickups array
    roomObj.pickups.push(dropObj);
    
    console.log(`[DROP] ${dropObj.label || dropObj.value} spawned from crate ${crate.uid}`);
}


// ==============================================================================
// GRATE ANIMATION SYSTEM (Phase 1 - Map/Grate)
// ==============================================================================
let grateAnimations = {
    1: { active: false, currentProgress: 0, lastState: false, startPosition: { tx: 0, ty: 0 }, endPosition: { tx: 0, ty: 0 } },
    2: { active: false, currentProgress: 0, lastState: false, startPosition: { tx: 0, ty: 0 }, endPosition: { tx: 0, ty: 0 } },
    3: { active: false, currentProgress: 0, lastState: false, startPosition: { tx: 0, ty: 0 }, endPosition: { tx: 0, ty: 0 } },
    4: { active: false, currentProgress: 0, lastState: false, startPosition: { tx: 0, ty: 0 }, endPosition: { tx: 0, ty: 0 } }
};

const GRATE_SLIDE_DURATION = 1.0; // 1.0 second slider track length metric

// ==============================================================================
// GRATE ANIMATION UPDATE (Call each frame)
// ==============================================================================

function updateGrateAnimations(dtSeconds) {
    if (GameState.phase !== PHASE.EXPLORATION) return;
    const pzl = GameState.currentParsedPuzzle;

    for (let mapId = 1; mapId <= 4; mapId++) {
        const config = PHASE_1_MAP_BUTTON_CONFIG[mapId];
        const anim = grateAnimations[mapId];
        const buttonIsOn = isMapButtonOn(mapId);

        // 🔥 EDGE-TRIGGER STATE CHECK (fires ONCE when state changes)
        if (buttonIsOn !== anim.lastState) {
            anim.lastState = buttonIsOn;
            anim.active = true;
            
            // 🔥 AUDIO CUE (once per transition) — only if the grate's room is MY room
            const grateRoomIdx = (pzl && typeof getMapSystemRoomIdx === 'function')
                ? getMapSystemRoomIdx(mapId, pzl.width, pzl.height)
                : GameState.currentRoomIndex;
            if (grateRoomIdx === GameState.currentRoomIndex) {
                triggerAudioFx('stoneSlide', 0.6, getCurrentRoom().roomId);
            }
        }


        // 🔥 PROGRESS INTERPOLATION (only when active)
        if (anim.active) {
            if (buttonIsOn) {
                // Opening: 0 → 1
                anim.currentProgress = Math.min(1, anim.currentProgress + dtSeconds / GRATE_SLIDE_DURATION);
                if (anim.currentProgress >= 1) {
                    anim.currentProgress = 1;
                    anim.active = false;
                }
            } else {
                // Closing: 1 → 0
                anim.currentProgress = Math.max(0, anim.currentProgress - dtSeconds / GRATE_SLIDE_DURATION);
                if (anim.currentProgress <= 0) {
                    anim.currentProgress = 0;
                    anim.active = false;
                }
            }
        }
    }
}



function updateRoomNPCs(dtSeconds) {
    const roomObj = getCurrentRoom();
    if (!roomObj || !roomObj.NPCs || roomObj.NPCs.length === 0) return;
    if (adoptingRooms[roomObj.roomId]) return;

    if (isRoomNpcAuthority(roomObj.roomId)) {
        // HOST: adopt once per session, then simulate at full frame rate.
        if (!headlessAdoptedRooms[roomObj.roomId]) {
            headlessAdoptedRooms[roomObj.roomId] = true;
            resyncRoomNPCs(roomObj.roomId).then(function() {
                forcePublishAllNpcPoses(roomObj);
            });
            return;
        }

        for (let i = 0; i < roomObj.NPCs.length; i++) {
            const npc = roomObj.NPCs[i];
            if (!npc || !npc.active) continue;
            npc.update(dtSeconds, roomObj);
        }
        broadcastNpcPoses(roomObj);
    } else {
        // GUESTS: mirror only — never simulate.
        for (let i = 0; i < roomObj.NPCs.length; i++) {
            const npc = roomObj.NPCs[i];
            if (!npc || !npc.active) continue;
            npc.tickTimers(dtSeconds);
            npc.updateRemoteVisuals(dtSeconds, roomObj);
            if (npc.aiState !== 'idle' && (npc.npcType === 'bbeg' || isRemoteNpcPoseFresh(npc.uid))) {
                npc.checkContact(roomObj);
            }
        }
    }
}





function checkProjVsNPCs(proj, projCircle, roomObj) {
    if (!roomObj.NPCs || roomObj.NPCs.length === 0) return;
    if (proj.ownerType === 'TRAP' || proj.ownerType === 'NPC') return;
    if (proj.ownerID !== 'local') return;

    const canDealDamage = isRoomNpcAuthority(roomObj.roomId);

    for (let i = 0; i < roomObj.NPCs.length; i++) {
        const npc = roomObj.NPCs[i];
        if (!npc || npc.active !== true) continue;
        if (typeof npc.isTargetable === 'function' && !npc.isTargetable()) continue;
        if (!circCircCollision(projCircle, npc.toCircle())) continue;
        const result = npc.onProjectileHit(proj, canDealDamage);
        if (result && result.consumed) {
            proj.active = false;
            return;
        }
    }
}

function getRoomObjByNpcUid(npcUid) {
    for (let i = 0; i < GameState.roomObjArr.length; i++) {
        const roomObj = GameState.roomObjArr[i];
        if (roomObj && roomObj.NPCs) {
            for (let j = 0; j < roomObj.NPCs.length; j++) {
                if (roomObj.NPCs[j] && roomObj.NPCs[j].uid === npcUid) {
                    return roomObj;
                }
            }
        }
    }
    return null;
}

function getAwakeNPCActors(roomObj) {
    const awake = [];
    if (!roomObj || !roomObj.NPCs) return awake;
    for (let i = 0; i < roomObj.NPCs.length; i++) {
        const npc = roomObj.NPCs[i];
        if (!npc || !npc.active || npc.aiState === 'dead') continue;
        if (npc.aiState !== 'idle' || npc.npcType === 'blueKnight') {
            awake.push(npc);
        }
    }
    return awake;
}


// ==============================================================================
// DEATH BURST FX SYSTEM (NPC & PC)
// ==============================================================================
function spawnDeathBurst(roomObj, x, y, color = "#ffffff", radius = 32, particleCount = 12, duration = 1.0, opts = {}) {
    if (!roomObj) return;
    if (!Array.isArray(roomObj.deathFX)) roomObj.deathFX = [];

    const particles = [];
    for (let i = 0; i < particleCount; i++) {
        const angle = (TAU / particleCount) * i + (Math.random() * 0.35);
        const speed = 75 + Math.random() * 120;
        particles.push({
            x: x,
            y: y,
            vx: Math.cos(angle) * speed,
            vy: Math.sin(angle) * speed,
            size: 3 + Math.random() * 3.5
        });
    }

    roomObj.deathFX.push({
        x: x,
        y: y,
        radius: radius,
        color: color,
        delay: opts.delay || 0,
        elapsed: 0,
        duration: duration,
        spriteFadeDur: opts.spriteFadeDur || 0.4,
        visual: opts.visual || null,
        particles: particles
    });
}

function spawnNpcDeathFX(roomObj, npc) {
    if (!roomObj || !npc) return;
    const visual = (typeof npc.getDeathVisual === 'function') ? npc.getDeathVisual() : null;
    if (!visual) return;

    if (visual.isBoss) {
        const offsets = [
            { dx: -22, dy: -18, delay: 0,    color: "#39d353", keepSprite: true  },
            { dx:  24, dy: -14, delay: 0.14, color: "#31c8e8", keepSprite: true  },
            { dx: -16, dy:  22, delay: 0.28, color: "#e8d431", keepSprite: true  },
            { dx:   0, dy:   0, delay: 0.42, color: "#e14dda", big: true }
        ];
        for (let i = 0; i < offsets.length; i++) {
            const o = offsets[i];
            spawnDeathBurst(
                roomObj,
                npc.x + o.dx,
                npc.y + o.dy,
                o.color,
                o.big ? npc.radius * 1.25 : npc.radius * 0.65,
                o.big ? 20 : 10,
                o.big ? 0.65 : 0.4,
                {
                    delay: o.delay,
                    spriteFadeDur: o.big ? 0.45 : 0.2,
                    visual: o.big ? visual : null
                }
            );
        }
    } else {
        spawnDeathBurst(roomObj, npc.x, npc.y, visual.color, npc.radius, 12, 1.0, {
            spriteFadeDur: 0.4,
            visual: visual
        });
    }
}


function spawnPlayerDeathFX(roomObj, player, overrideAtlasKey = null) {
    if (!roomObj || !player) return;
    const atlasKey = overrideAtlasKey || player.character || 'Bayul';
    const info = GENERAL_SPRITE_ATLAS[atlasKey] || GENERAL_SPRITE_ATLAS.Bayul;
    const palette = SHIELD_PALETTES[player.character] || SHIELD_PALETTES.Fenix;
    const scale = (2 * player.radius) / TILE_SIZE;

    spawnDeathBurst(roomObj, player.x, player.y, palette.border, player.radius, 12, 1.0, {
        spriteFadeDur: 0.4,
        visual: {
            color: palette.border,
            atlasKey: atlasKey,
            spriteInfo: info,
            renderW: info ? info.dw * scale * TILE_SIZE : player.radius * 2,
            renderH: info ? info.dh * scale * TILE_SIZE : player.radius * 2,
            rotation: 0
        }
    });
}

function updateDeathFX(roomObj, dt) {

    if (!roomObj || !Array.isArray(roomObj.deathFX) || roomObj.deathFX.length === 0) return;

    for (let i = 0; i < roomObj.deathFX.length; i++) {
        const fx = roomObj.deathFX[i];
        if (fx.delay > 0) {
            fx.delay = Math.max(0, fx.delay - dt);
            continue;
        }
        fx.elapsed += dt;
        const drag = Math.pow(0.08, dt);
        for (let j = 0; j < fx.particles.length; j++) {
            const pt = fx.particles[j];
            pt.x += pt.vx * dt;
            pt.y += pt.vy * dt;
            pt.vx *= drag;
            pt.vy *= drag;
        }
    }

    roomObj.deathFX = roomObj.deathFX.filter(fx => fx.elapsed < fx.duration);
}

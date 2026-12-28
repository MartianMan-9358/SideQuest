//utils_Gen.js
"use strict"


// Coordinate converters

function txToPx(tx) {
    return OFFSET_PLAY_X + (tx * TILE_SIZE);
}

function tyToPx(ty) {
    return OFFSET_PLAY_Y + (ty * TILE_SIZE);
}


function pxToTx(px, boolInt = true) {
    let tx = (px - OFFSET_PLAY_X) / TILE_SIZE
    if(boolInt){tx = Math.floor(tx)}
    return tx
}

function pyToTy(py, boolInt = true) {
    let ty = (py - OFFSET_PLAY_Y) / TILE_SIZE
    if(boolInt){ty = Math.floor(ty)}
    return ty
}

function tileGridToPx(tileCol, tileRow) {
    return {
        x: txToPx(tileCol),
        y: tyToPx(tileRow)
    };
}

function getTileCenterPx(tx, ty) {
    return {
        x: txToPx(tx) + (TILE_SIZE / 2),
        y: tyToPx(ty) + (TILE_SIZE / 2)
    };
}

function deriveBoxFromCenter(cx, cy, width, height) {
    return {
        x: cx - width / 2,
        y: cy - height / 2,
        w: width,
        h: height
    };
}

function deriveCenterFromBox(x, y, width, height) {
    return {
        cx: x + width / 2,
        cy: y + height / 2
    };
}


function flatToRC(flatIndex, width) {
    return {
        col: flatIndex % width,        // column = x
        row: Math.floor(flatIndex / width)  // row = y
    }
}

function rcToFlat(col, row, width) {
    return row * width + col
}



// Basic shapes
function createRect(x, y, w, h) {
    return { x, y, w, h };
}

function createCircle(x, y, radius) {
    return { x, y, radius };
}


// Collision convenience: wraps a movable actor's bounds into a circle payload
function playerCircle(actor) {
    return createCircle(actor.x, actor.y, actor.radius);
}

// Single source of truth for gate traversal rules
function canPlayerPass(roomObj, dir, state) {
    return passTable[roomObj.byteVal][dir][state] !== 0;
}

// Parses a hex-underscore barrier string into tile indices
function parseBarrierTiles(barrierString) {
    if (!barrierString) return [];
    return barrierString.split("_").map(function(hex) {
        return parseInt(hex, 16);
    });
}

// Direction (0-3) to radians, matching DIR_N/E/S/W ordering
function dirToAngle(dir) {
    return dir * PIhalf;
}


// Positions a box of (width x height) flush against one wall of a tile.
// dir: DIR_N/E/S/W. tileTopLeft = { x, y } in pixels. Returns { x, y, w, h, cx, cy }.
function mountAgainstWall(tileTopLeft, dir, width, height) {
    const cx0 = tileTopLeft.x + TILE_SIZE / 2;
    const cy0 = tileTopLeft.y + TILE_SIZE / 2;
    let cx, cy;
    if (dir === DIR_N)      { cx = cx0;                                   cy = tileTopLeft.y + height / 2; }
    else if (dir === DIR_E) { cx = tileTopLeft.x + TILE_SIZE - width / 2; cy = cy0; }
    else if (dir === DIR_S) { cx = cx0;                                   cy = tileTopLeft.y + TILE_SIZE - height / 2; }
    else                    { cx = tileTopLeft.x + width / 2;             cy = cy0; }
    const box = deriveBoxFromCenter(cx, cy, width, height);
    return { x: box.x, y: box.y, w: box.w, h: box.h, cx, cy };
}



function polygonToRect(vertexArray) {
    if (!vertexArray || vertexArray.length < 3) {
        return null; // Invalid polygon
    }
    
    let minX = Infinity, minY = Infinity;
    let maxX = -Infinity, maxY = -Infinity;
    
    for (const [x, y] of vertexArray) {
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
    }
    
    return createRect(minX, minY, maxX - minX, maxY - minY)
}


function rgbaToString(arr) {
    if (!Array.isArray(arr)) return arr;
    return `rgba(${arr.join(',')})`;
}

function getCurrentRoom() {
    return GameState.roomObjArr[GameState.currentRoomIndex] || null;
}

function getCurrentRoomId() {
    const room = getCurrentRoom();
    return (room && room.roomId) ? room.roomId : "UnknownRoom";
}



function getRoomNameByIndex(roomIdx) {
    let targetRoom = GameState.roomObjArr[roomIdx];
    return (targetRoom && targetRoom.roomId) ? targetRoom.roomId : "UnknownRoom";
}

function getRoomIndexByRoomName(searchName) {
    if (!GameState.roomObjArr || GameState.roomObjArr.length === 0) {
        return -1;
    }
    for (let i = 0; i < GameState.roomObjArr.length; i++) {
        let room = GameState.roomObjArr[i];
        if (room && room.roomId === searchName) {
            return i;
        }
    }
    return -1;
}


/**
 * Single source of truth for Phase 2 Lock/Key room flat indices.
 * Keeps width and height separate to support non-square grids (e.g., W04H05).
 * Note: Room indices returned here are in puzzle-grid space (pzlWidth × pzlHeight).
 * In-room key tile positions (debug_tx/debug_ty, crate flatHexToken) are in 14×14 TILE_COUNT space.
 * @param {number} lid - Lock/Key ID (1..4)
 * @param {number} pzlWidth - Puzzle grid width
 * @param {number} pzlHeight - Puzzle grid height
 * @returns {number} Flat room index, or -1 if invalid ID
 */
function getPhase2RoomIdx(lid, pzlWidth, pzlHeight) {
    switch (lid) {
        case 1: return rcToFlat(1, 1, pzlWidth);
        case 2: return rcToFlat(pzlWidth - 2, pzlHeight - 2, pzlWidth);
        case 3: return rcToFlat(1, pzlHeight - 2, pzlWidth);
        case 4: return rcToFlat(pzlWidth - 2, 1, pzlWidth);
        default:
            console.warn(`[getPhase2RoomIdx] Invalid lock/key ID: ${lid}`);
            return -1;
    }
}

/**
 * Single source of truth for Phase 1 Map/Button/Grate room flat indices.
 * Reads PHASE_1_MAP_BUTTON_CONFIG for isMinRow/isMinCol flags so build and draw sides stay locked.
 * @param {number} mapId - Map system ID (1..4)
 * @param {number} pzlWidth - Puzzle grid width
 * @param {number} pzlHeight - Puzzle grid height
 * @returns {number} Flat room index, or -1 if invalid ID
 */
function getMapSystemRoomIdx(mapId, pzlWidth, pzlHeight) {
    const config = PHASE_1_MAP_BUTTON_CONFIG[mapId];
    if (!config) {
        console.warn(`[getMapSystemRoomIdx] Missing config for mapId: ${mapId}`);
        return -1;
    }

    const targetRow = config.isMinRow ? 0 : pzlHeight - 1;
    const targetCol = config.isMinCol ? 0 : pzlWidth - 1;
    return rcToFlat(targetCol, targetRow, pzlWidth);
}


// utils_Gen.js — refactor getRoomByRoomName to delegate
function getRoomByRoomName(searchName) {
    const idx = getRoomIndexByRoomName(searchName);
    return (idx !== -1) ? GameState.roomObjArr[idx] : null;
}

function bitsToBinary(mask, padding = 4) {
    return (mask >>> 0).toString(2).padStart(padding, '0');
}


function getGridDimensionsFromRoomIds() {//(SHD) may not need this function since information is in GameState.currentParsedPuzzle
    let maxRow = 0;
    let maxCol = 0;

    const activeRooms = GameState.roomObjArr || [];
    for (let i = 0; i < activeRooms.length; i++) {
    //for (let i = 0; i < roomObjsArr.length; i++) {
    
        const room = activeRooms[i];
        
        // Skip special rooms
        /*
        if (room.roomId === 'Entrance' || room.roomId === 'Glyph' || room.roomId === 'BBEG') {
                continue;
        }
        */
        if (isTerminalRoom(room.roomId)) continue;
    
        
        // Parse "RXX_CYY" format
        const match = room.roomId.match(/R(\d+)_C(\d+)/);
        if (match) {
            const row = parseInt(match[1], 10);
            const col = parseInt(match[2], 10);
            
            maxRow = Math.max(maxRow, row);
            maxCol = Math.max(maxCol, col);
        }
    }
    
    return { maxRow, maxCol };
}


/**
 * Retrieves all active player entities across the session.
 * Safely handles the transition from single-player dev-testing to multi-player rosters.
 * @returns {Player[]} Array of active player instances
 */
function getAllActivePlayers() {
    if (GameState.playerArr && GameState.playerArr.length > 0) {
        return GameState.playerArr.filter(p => p.active);
    }
    return GameState.player ? [GameState.player] : [];
}


function isLocalPlayer(player) {
    return player && GameState.player && player.uid === GameState.player.uid;
}




function areStatesOpposing(stateA, stateB) {
    return (stateA === 1 && stateB === 2) || (stateA === 2 && stateB === 1);
}


/**
 * Returns the calibrated current epoch timestamp in milliseconds,
 * accounting for Firebase serverTimeOffset when connected.
 * @returns {number}
 */
function serverNow() {
    const offset = (typeof serverTimeOffset === 'number') ? serverTimeOffset : 0;
    return Date.now() + offset;
}



/**
 * Records a room as discovered on the automap.
 * Silently no-ops if the player doesn't have the map.
 * @param {number} roomIndex - Index into GameState.roomObjArr
 * @param {boolean} [resetFirst=false] - Wipe all prior discovery before recording
 */
function updateAutoMapVisit(roomIndex, resetFirst = false) {
    // Guard: automap only exists for players holding a map
    if (!GameState.player || !GameState.player.hasMap) return;

    // Optionally wipe retroactive history (used at pickup moment)
    if (resetFirst) {
        visitedRooms = {};
    }

    const roomObj = GameState.roomObjArr[roomIndex];
    if (!roomObj) return;

    visitedRooms[roomIndex] = {
        byteVal: roomObj.byteVal,
        discoveredPhase: GameState.phase === PHASE.EXPLORATION ? 1 : 2
    };

    console.log(`🗺️  [AUTOMAP] Room ${roomObj.roomId} discovered (Phase ${visitedRooms[roomIndex].discoveredPhase})`);
}

// Typed-filter loop for room interactors. fn receives each matching interactor.
// NOTE: callbacks must use `return` for early-exit of the callback only —
// they cannot break or return out of the CALLING function.
function forEachInteractor(roomObj, type, fn) {
    if (!roomObj || !roomObj.interactors) return;
    for (let i = 0; i < roomObj.interactors.length; i++) {
        if (roomObj.interactors[i].type === type) fn(roomObj.interactors[i]);
    }
}

// Shared guard + distance check for pickup collisions.
// Type-specific guards (state match, heldKey, button-on) stay at the call site.
function isLocalPlayerNearPickup(player, pickup) {
    if (!pickup.active || !isLocalPlayer(player) || player.isIncapacitated()) return false;
    const dist = getDistance(player.x, player.y, pickup.cx, pickup.cy);
    return dist <= (player.radius + pickup.radius);
}


// Deterministic item uid: <roomId>_<kind>_<token>
function makeItemUid(roomIdx, kind, token) {
    return `${getRoomNameByIndex(roomIdx)}_${kind}_${token}`;
}


// ADD AT BOTTOM OF utils_Gen.js:

// Safari-safe null/undefined predicate for remote payload validation
function isMissing(v) {
    return v === null || v === undefined;
}

// Looks up an active or inactive pickup instance by room name and item uid
function findPickupInRoom(roomId, itemUid) {
    const roomObj = getRoomByRoomName(roomId);
    if (!roomObj || !roomObj.pickups) return null;
    return roomObj.pickups.find(function(p) { return p.uid === itemUid; }) || null;
}

// Standardized tagged telemetry logger
function logEvent(tag, msg, data) {
    if (data !== undefined) {
        console.log(`[${tag}] ${msg}`, data);
    } else {
        console.log(`[${tag}] ${msg}`);
    }
}


// ==============================================================================
// NPC & ROOM INDEX UTILITIES (Rev 3.0 §9 Phase 1.3)
// ==============================================================================

/**
 * Iterates over every active NPC in roomObj.
 * @param {Room} roomObj
 * @param {Function} fn - Callback receiving (npc, index)
 */
function eachLiveNpc(roomObj, fn) {
    if (!roomObj || !Array.isArray(roomObj.NPCs)) return;
    for (let i = 0; i < roomObj.NPCs.length; i++) {
        const npc = roomObj.NPCs[i];
        if (npc && npc.active === true && npc.aiState !== 'dead') {
            fn(npc, i);
        }
    }
}

/**
 * Looks up an NPC instance in roomObj by its unique UID.
 * @param {Room} roomObj
 * @param {string} uid
 * @returns {NPC|null}
 */
function getNpcByUid(roomObj, uid) {
    if (!roomObj || !Array.isArray(roomObj.NPCs) || !uid) return null;
    for (let i = 0; i < roomObj.NPCs.length; i++) {
        const npc = roomObj.NPCs[i];
        if (npc && npc.uid === uid) return npc;
    }
    return null;
}

/**
 * Safely reads a field from an NPC or config object with a fallback default.
 * @param {Object} obj
 * @param {string} key
 * @param {*} fallback
 * @returns {*}
 */
function safeNpcField(obj, key, fallback) {
    return (obj && obj[key] !== undefined && obj[key] !== null) ? obj[key] : fallback;
}

/**
 * Single source of truth for Phase 1 Switch room flat indices.
 * Shared by getPhase1_SwitchInteractors() and getCrimicExclusionTiles().
 * @param {number} pzlWidth
 * @param {number} pzlHeight
 * @returns {{1: number, 2: number, 3: number, 4: number}}
 */
function getSwitchRoomIndices(pzlWidth, pzlHeight) {
    return {
        1: rcToFlat(Math.floor(pzlWidth / 2), 0, pzlWidth),
        2: rcToFlat(0, Math.floor((pzlHeight - 1) / 2), pzlWidth),
        3: rcToFlat(Math.ceil(pzlWidth / 2) - 1, pzlHeight - 1, pzlWidth),
        4: rcToFlat(pzlWidth - 1, Math.floor(pzlHeight / 2), pzlWidth)
    };
}

// Rotates an array so the element at `at` becomes index 0. Non-mutating.
function rotateArrayFrom(array, at) {
    if (at <= 0 || at >= array.length) return array.slice();
    return array.slice(at).concat(array.slice(0, at));
}
//pathfinder.js
"use strict";


const WALL = 0 
const BLUE = 1
const RED = 2
const OPEN = 3






function testPthFinder() {
    if (typeof DEBUG_MODE === 'undefined' || !DEBUG_MODE) return; ///debug mode
    //initializeBase4Table();
    initializeLookupTables();
    
    const pzlObj = parsePuzzleString(testPzl_2);
    
    console.log("Testing findPath...");
    // Use the actual states from the puzzle, not hardcoded 3
    const path1 = findPath(pzlObj.fullGraph, pzlObj.start.index, pzlObj.goal.index, 
                          pzlObj.start.state, pzlObj.goal.state);
    console.log("Result:", path1 ? `✅ Path (${path1.length} nodes)` : "❌ No path");
    
    console.log("\nTesting findPathAnyEndState...");
    const path2 = findPathAnyEndState(pzlObj.fullGraph, pzlObj.start.index, pzlObj.goal.index, 
                                      pzlObj.start.state);
    console.log("Result:", path2 ? `✅ Path (${path2.length} nodes)` : "❌ No path");


    isValidGraph(pzlObj.grid)
    
}


    



// =====================
// HELPERS
// =====================
function getNextState(byteVal, dir, currentState) {
    if (!lookupTablesInitialized ) initializeLookupTables();
    
    // State 0 = "no key" (starting state)
    if (currentState === 0) return 0;  // blocked
    
    const next = passTable[byteVal][dir][currentState];
    return next === 0 ? null : next;  // null = blocked
}

function canMoveThrough(byteVal, dir, currentState) {
    const next = getNextState(byteVal, dir, currentState);
    return next !== null;
}

function findPath(graph, startIdx, endIdx, initialState = 3, endState = 3) {
    if (!lookupTablesInitialized ) initializeLookupTables();
    
    //const { fullGraph } = parsedPuzzle;
    
    // Validate inputs
    if (startIdx >= graph.length || endIdx >= graph.length) {
        console.error(`[PATHFINDER] Invalid indices: start=${startIdx}, end=${endIdx}, graphSize=${graph.length}`);
        return null;
    }
    
    // BFS queue: each entry has position AND state
    const queue = [{ nodeIdx: startIdx, state: initialState, path: [startIdx] }];
    
    // Track visited (position, state) pairs - prevents revisiting same state at same tile
    const visited = new Set([`${startIdx}:${initialState}`]);
    
    while (queue.length > 0) {
        const { nodeIdx, state, path } = queue.shift();
        
        // Check if we reached goal (both position AND state match)
        if (nodeIdx === endIdx && state === endState) {
            console.log(`[PATHFINDER] Found path! Length: ${path.length}, States: ${initialState}→${endState}`);
            return path;
        }
        
        const currentNode = graph[nodeIdx];
        
        // Try all 4 directions
        for (let dir = 0; dir < 4; dir++) {
            const nextIdx = currentNode.neighbors[dir];
            
            // Skip if no neighbor in this direction
            if (nextIdx === null || nextIdx >= graph.length) continue;
            
            // Get gate value in this direction
            const gateVal = base4lookup[currentNode.byteVal][dir];
            
            // Skip if wall
            if (gateVal === 0) continue;
            
            // Calculate resulting state after passing through this gate
            const nextState = getNextState(currentNode.byteVal, dir, state);
            if (nextState === null) continue;  // Can't pass with current state
            
            // Check if we've been at this position with this state before
            const visitKey = `${nextIdx}:${nextState}`;
            if (visited.has(visitKey)) continue;
            
            // Mark as visited and add to queue
            visited.add(visitKey);
            queue.push({
                nodeIdx: nextIdx,
                state: nextState,
                path: [...path, nextIdx]
            });
        }
    }
    
    // No path found
    console.warn(`[PATHFINDER] No path found from ${startIdx}(state:${initialState}) to ${endIdx}(state:${endState})`);
    return null;
}

// If no specific end state required (any state works at destination)
// pathfinder.js — Safe, backward-compatible upgrade
function findPathAnyEndState(graph, startIdx, endIdx, initialState = 3, returnDetails = false) {
    if (!lookupTablesInitialized) initializeLookupTables();
    
    const queue = [{ nodeIdx: startIdx, state: initialState, path: [startIdx] }];
    const visited = new Set([`${startIdx}:${initialState}`]);
    
    while (queue.length > 0) {
        const { nodeIdx, state, path } = queue.shift();
        
        if (nodeIdx === endIdx) {
            // 🌟 BACKWARD COMPATIBILITY SHIELD:
            // If returnDetails is true, return the object wrapper.
            // Otherwise, return just the plain path array like it always did!
            return returnDetails ? { path: path, endState: state } : path;
        }
        
        const currentNode = graph[nodeIdx];
        for (let dir = 0; dir < 4; dir++) {
            const nextIdx = currentNode.neighbors[dir];
            if (nextIdx === null || nextIdx >= graph.length) continue;
            if (base4lookup[currentNode.byteVal][dir] === 0) continue;
            
            const nextState = getNextState(currentNode.byteVal, dir, state);
            if (nextState === null) continue;
            
            const visitKey = `${nextIdx}:${nextState}`;
            if (visited.has(visitKey)) continue;
            
            visited.add(visitKey);
            queue.push({ nodeIdx: nextIdx, state: nextState, path: [...path, nextIdx] });
        }
    }
    return null;
}



/**
 * Traces a path from the Entrance to a target room to determine the player's 
 * naturally resulting color state based on gate transitions.
 * @param {number} targetRoomIdx - The destination room's flat index
 * @returns {number} The derived ending state (1, 2, or 3). Returns 3 if no path found.
 */

function deriveStateAtRoom(targetRoomIdx) {
    const puzzle = GameState.currentParsedPuzzle;
    if (!puzzle || !puzzle.fullGraph) return 3;

    const entranceIdx = puzzle.fullGraph.findIndex(function(n) { return n.name === 'Entrance'; });
    if (entranceIdx === -1) return 3;

    // Run the existing pathfinder with the 5th argument set to true
    const result = findPathAnyEndState(puzzle.fullGraph, entranceIdx, targetRoomIdx, 3, true);
    
    // Return the state directly from the object, falling back to 3 if no path exists
    return result ? result.endState : 3;
}



/**
 * Validates strong connectivity and bidirectional state-flip reachability across the grid.
 * ⚠️ PERFORMANCE: O(n² · BFS) worst-case complexity — debug and offline puzzle-generation
 * validator ONLY. Never call this inside the runtime game loop or room transitions.
 * @param {Array} grid - 1D array of grid node objects
 * @returns {boolean} True if every node can reach every other node and flip states 1 ↔ 2
 */
function isValidGraph(grid){

    if (!lookupTablesInitialized ) initializeLookupTables();
    let pth = null
    
    //Starting at each node in state 1, can the node be revisited in state 2
    for(let i = 0 ; i < grid.length; i++){
        
        
        pth = findPath(grid, i, i, 1, 2) 
        if (pth === null ){return false}

        pth = findPath(grid, i, i, 2, 1) 
        if (pth === null ){return false}
    }

    //Can we traverse from any node at any state to any other node, regardless of state arrival
    for(let i = 0 ; i < grid.length; i++){
        for(let j = 0 ; j < grid.length; j++){
            if(j === i)   {continue}

            pth = findPathAnyEndState(grid, i, j, 1)
            if (pth === null ){return false}
            pth = findPathAnyEndState(grid, i, j, 2)
            if (pth === null ){return false}
        }
    }
    return true
}


// ==============================================================================
// 14x14 ROOM TILE PATHFINDER & LINE-OF-SIGHT (NPCs #2-#9)
// ==============================================================================

/**
 * 4-directional (or 8-directional when opts.allowDiagonal is true) BFS across
 * the 14x14 room tile grid using isNpcTileOpen().
 * Returns the full tile array [{tx, ty}, ...] from start (exclusive) to goal (inclusive),
 * or null if no path exists.
 *
 * Usage:
 *   const path = findTilePath(roomObj, npc.tx, npc.ty, targetTx, targetTy, npc, opts);
 *   const nextStep = (path && path.length > 0) ? path[0] : null;
 */
function findTilePath(roomObj, fromTx, fromTy, toTx, toTy, self, opts) {
    if (!roomObj) return null;
    if (fromTx === toTx && fromTy === toTy) return [];

    const size = TILE_COUNT; // 14
    if (fromTx < 0 || fromTx >= size || fromTy < 0 || fromTy >= size) return null;
    if (toTx < 0 || toTx >= size || toTy < 0 || toTy >= size) return null;

    const total = size * size;
    const visited = new Uint8Array(total);
    const parent = new Int16Array(total);
    parent.fill(-1);

    const startFlat = fromTy * size + fromTx;
    const goalFlat = toTy * size + toTx;

    const queue = [startFlat];
    visited[startFlat] = 1;

    const dirs = [
        { dx: 0, dy: -1 }, // N
        { dx: 1, dy: 0 },  // E
        { dx: 0, dy: 1 },  // S
        { dx: -1, dy: 0 }  // W
    ];

    if (opts && opts.allowDiagonal) {
        dirs.push(
            { dx: 1, dy: -1 },  // NE
            { dx: 1, dy: 1 },   // SE
            { dx: -1, dy: 1 },  // SW
            { dx: -1, dy: -1 }  // NW
        );
    }

    let head = 0;
    while (head < queue.length) {
        const curFlat = queue[head++];
        if (curFlat === goalFlat) {
            const path = [];
            let trace = goalFlat;
            while (trace !== startFlat && trace !== -1) {
                path.push({ tx: trace % size, ty: Math.floor(trace / size) });
                trace = parent[trace];
            }
            path.reverse();
            return path;
        }

        const cx = curFlat % size;
        const cy = Math.floor(curFlat / size);

        for (let d = 0; d < dirs.length; d++) {
            const dx = dirs[d].dx;
            const dy = dirs[d].dy;
            const nx = cx + dx;
            const ny = cy + dy;
            if (nx < 0 || nx >= size || ny < 0 || ny >= size) continue;

            const nFlat = ny * size + nx;
            if (visited[nFlat]) continue;

            // Prevent diagonal corner-cutting between two orthogonal obstacles
            if (dx !== 0 && dy !== 0) {
                if (!isNpcTileOpen(roomObj, cx + dx, cy, self, opts) ||
                    !isNpcTileOpen(roomObj, cx, cy + dy, self, opts)) {
                    continue;
                }
            }

            // Allow stepping onto the target's tile even if occupied by the player
            const isGoal = (nFlat === goalFlat);
            if (!isGoal && !isNpcTileOpen(roomObj, nx, ny, self, opts)) continue;

            visited[nFlat] = 1;
            parent[nFlat] = curFlat;
            queue.push(nFlat);
        }
    }

    return null;
}


/**
 * Bresenham grid raycast checking clear line-of-sight between two tiles.
 * Evaluates intermediate tiles via isNpcTileOpen() (ignoring dynamic NPCs by default).
 */
function hasTileLOS(roomObj, fromTx, fromTy, toTx, toTy, self, opts) {
    if (!roomObj) return false;

    let x0 = fromTx | 0;
    let y0 = fromTy | 0;
    const x1 = toTx | 0;
    const y1 = toTy | 0;

    const dx = Math.abs(x1 - x0);
    const dy = Math.abs(y1 - y0);
    const sx = (x0 < x1) ? 1 : -1;
    const sy = (y0 < y1) ? 1 : -1;
    let err = dx - dy;

    while (true) {
        if (x0 === x1 && y0 === y1) return true;

        // Skip the origin tile itself; check every tile along the ray before the target
        if (!(x0 === (fromTx | 0) && y0 === (fromTy | 0))) {
            if (!isNpcTileOpen(roomObj, x0, y0, self, opts)) {
                return false;
            }
        }

        const e2 = 2 * err;
        if (e2 > -dy) {
            err -= dy;
            x0 += sx;
        }
        if (e2 < dx) {
            err += dx;
            y0 += sy;
        }
    }
}


/**
 * Searches concentric Chebyshev tile rings around (cx, cy) and returns an open
 * tile from the lowest-radius non-empty ring.
 *   - Without `opts.rng`: returns the closest tile in that ring by squared pixel distance.
 *   - With `opts.rng`: picks a seeded-random candidate from that ring via `rng.choice()`.
 * Pure spatial query — does not mutate any actor or entity.
 *
 * @param {Room} roomObj - Active room object
 * @param {number} cx - Query pixel X
 * @param {number} cy - Query pixel Y
 * @param {Object} [opts]
 * @param {number} [opts.maxRadius=2] - Max Chebyshev tile ring radius to search
 * @param {boolean} [opts.includeCenter=false] - Whether to consider the origin tile (0,0)
 * @param {NPC} [opts.ignoreNpc=null] - Self NPC to exclude from tile occupancy checks
 * @param {Object} [opts.tileOpts={}] - Options forwarded to isNpcTileOpen()
 * @param {SeededRandom} [opts.rng=null] - Optional seeded PRNG for varied placement within the ring
 * @returns {{ tx: number, ty: number, cx: number, cy: number, distSq: number }|null}
 */
function findNearestOpenTile(roomObj, cx, cy, opts = {}) {
    if (!roomObj) return null;

    const maxRadius = (opts.maxRadius !== undefined) ? opts.maxRadius : 2;
    const includeCenter = (opts.includeCenter === true);
    const ignoreNpc = opts.ignoreNpc || null;
    const tileOpts = opts.tileOpts || {};
    const rng = opts.rng || null;

    const startTx = pxToTx(cx);
    const startTy = pyToTy(cy);

    for (let r = (includeCenter ? 0 : 1); r <= maxRadius; r++) {
        const candidates = [];

        for (let dy = -r; dy <= r; dy++) {
            for (let dx = -r; dx <= r; dx++) {
                if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;

                const tx = startTx + dx;
                const ty = startTy + dy;
                if (!isNpcTileOpen(roomObj, tx, ty, ignoreNpc, tileOpts)) continue;

                const center = getTileCenterPx(tx, ty);
                const distSq = getSquaredDistance(cx, cy, center.x, center.y);
                candidates.push({ tx, ty, cx: center.x, cy: center.y, distSq });
            }
        }

        if (candidates.length === 0) continue;

        if (rng && typeof rng.choice === 'function') {
            return rng.choice(candidates);
        }

        let best = candidates[0];
        for (let i = 1; i < candidates.length; i++) {
            if (candidates[i].distSq < best.distSq) {
                best = candidates[i];
            }
        }
        return best;
    }

    return null;
}

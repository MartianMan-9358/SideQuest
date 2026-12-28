//nodes.js
'use strict';




// =====================
// HELPER FUNCTIONS (Row/Col)
// =====================
function hexToBinary(hex) {
    const len = Math.floor(hex.length / 2)
    const bytes = new Uint8Array(len)
    for (let i = 0; i < len; i++) {
        bytes[i] = parseInt(hex.substr(i * 2, 2), 16)
    }
    return bytes
}

function binaryToHex(bytes) {
    let hex = '';
    for (let i = 0; i < bytes.length; i++) {
        hex += bytes[i].toString(16).toUpperCase().padStart(2, '0');
    }
    return hex;
}



function nameNode(row, col) { // Example 'R02_C15'
    return `R${row.toString().padStart(2, '0')}_C${col.toString().padStart(2, '0')}`;
}


/**
 * Deterministically generates a zero-dead-end Phase 1 maze seeded from `pzlStr`.
 * Preserves the source puzzle's perimeter exit gates for Entrance & Glyph.
 */
function generatePhase1ZeroDeadEndBytes(pzlStr, width, height, start, goal, rawData, newestWeight = 0) {
    const total = width * height;
    const bytes = new Uint8Array(total);
    const visited = new Uint8Array(total);
    const rng = new SeededRandom(hashStringToSeed(pzlStr));

    function carvePassage(idxA, dir, idxB) {
        bytes[idxA] += base4Vals[dir] * 3;
        bytes[idxB] += base4Vals[OPP_DIR[dir]] * 3;
    }

    function countOpenExits(idx) {
        const gates = base4lookup[bytes[idx]];
        let count = 0;
        for (let d = 0; d < 4; d++) {
            if (gates[d] > 0) count++;
        }
        return count;
    }

    // 1. Growing Tree Spanning Tree Carving (anti-rivering)
    const active = [start.index];
    visited[start.index] = 1;

    while (active.length > 0) {
        const activeIdx = (rng.next() < newestWeight)
            ? active.length - 1
            : rng.range(0, active.length - 1);

        const curr = active[activeIdx];
        const col = curr % width;
        const row = Math.floor(curr / width);

        const candidates = [];
        if (row > 0          && !visited[curr - width]) candidates.push({ dir: DIR_N, next: curr - width });
        if (col < width - 1  && !visited[curr + 1])     candidates.push({ dir: DIR_E, next: curr + 1 });
        if (row < height - 1 && !visited[curr + width]) candidates.push({ dir: DIR_S, next: curr + width });
        if (col > 0          && !visited[curr - 1])     candidates.push({ dir: DIR_W, next: curr - 1 });

        if (candidates.length === 0) {
            active.splice(activeIdx, 1);
            continue;
        }

        const pick = candidates[rng.range(0, candidates.length - 1)];
        carvePassage(curr, pick.dir, pick.next);
        visited[pick.next] = 1;
        active.push(pick.next);
    }

    // 2. Preserve perimeter exit gates BEFORE degree check so start/goal count their terminal doors
    const startEdge = findEdgeGate(start.index, width, height, rawData[start.index]);
    if (startEdge !== -1) bytes[start.index] += base4Vals[startEdge] * 3;

    const goalEdge = findEdgeGate(goal.index, width, height, rawData[goal.index]);
    if (goalEdge !== -1) bytes[goal.index] += base4Vals[goalEdge] * 3;

    // 3. Zero-Dead-End Pass (eliminate all degree-1 rooms, pairing dead ends first)
    const dirOffsets = [
        { dir: DIR_N, dCol: 0,  dRow: -1 },
        { dir: DIR_E, dCol: 1,  dRow: 0  },
        { dir: DIR_S, dCol: 0,  dRow: 1  },
        { dir: DIR_W, dCol: -1, dRow: 0  }
    ];

    for (let idx = 0; idx < total; idx++) {
        if (countOpenExits(idx) !== 1) continue;

        const col = idx % width;
        const row = Math.floor(idx / width);
        const gates = base4lookup[bytes[idx]];

        let candidates = [];
        let foundDeadNeighbor = false;

        for (let i = 0; i < 4; i++) {
            const { dir, dCol, dRow } = dirOffsets[i];
            if (gates[dir] !== 0) continue; // Already open

            const nCol = col + dCol;
            const nRow = row + dRow;
            if (nCol < 0 || nCol >= width || nRow < 0 || nRow >= height) continue;

            const nIdx = nRow * width + nCol;
            const nDeg = countOpenExits(nIdx);

            if (nDeg === 1) {
                if (!foundDeadNeighbor) {
                    candidates = [];
                    foundDeadNeighbor = true;
                }
                candidates.push({ dir, next: nIdx });
            } else if (!foundDeadNeighbor) {
                candidates.push({ dir, next: nIdx });
            }
        }

        if (candidates.length > 0) {
            const pick = candidates[rng.range(0, candidates.length - 1)];
            carvePassage(idx, pick.dir, pick.next);
        }
    }

    return bytes;
}

// =====================
// PARSER (assumes valid input)
// =====================
function parsePuzzleString(pzlStr) {
    const parts = pzlStr.split(':')
    let pzlMeta = parts[0]
    let pzlData = parts[1]
    
    // Parse dimensions WxH
    const whMatch = pzlMeta.match(/W(\d+)H(\d+)/)
    const width = parseInt(whMatch[1], 10)
    const height = parseInt(whMatch[2], 10)

    // Parse solution depth [xxx]
    const depthMatch = pzlMeta.match(/\[(\d+)\]/)
    const solutionDepth = parseInt(depthMatch[1], 10)
    
    // Parse solution count (xxx)
    const countMatch = pzlMeta.match(/\((\d+)\)/)
    const solutionCount = parseInt(countMatch[1], 10)
    
    // Parse start s{index}-{state}
    const startMatch = pzlMeta.match(/s(\d+)-(\d+)/)
    const startFlat = parseInt(startMatch[1], 10)
    const startRc = flatToRC(startFlat, width)
    const start = {
        index: startFlat,
        row: startRc.row,
        col: startRc.col,
        state: parseInt(startMatch[2], 10)
    }
    
    // Parse goal g{index}-{state}
    const goalMatch = pzlMeta.match(/g(\d+)-(\d+)/)
    const goalFlat = parseInt(goalMatch[1], 10)
    const goalRc = flatToRC(goalFlat, width)
    const goal = {
        index: goalFlat,
        row: goalRc.row,
        col: goalRc.col,
        state: parseInt(goalMatch[2], 10)
    }
    
    // Convert hex data to bytes
    const rawData = hexToBinary(pzlData);
    const phase1Data = generatePhase1ZeroDeadEndBytes(pzlStr, width, height, start, goal, rawData);
    const phase1Hex = binaryToHex(phase1Data);
    console.log(`[NODES] Phase 1 Puzzle String: ${pzlMeta}:${phase1Hex}`);

    
    // Decode graph into 1D array (rows × cols derived from flat index values)
    let grid = buildNodeGraph(rawData, width, height)
    let fullGraph = [...grid];  
    // (SHD Note - function needed here to append Entrance, Goal, and BBEG)
    fullGraph = appendEntranceNode (fullGraph, startFlat, width, height)
    fullGraph = appendGlyphNode(fullGraph, goalFlat, width, height)
    fullGraph = appendBBEGNode(fullGraph, goalFlat, width, height)
    
    return {
        width,
        height,
        solutionDepth,
        solutionCount,
        start,
        goal,
        rawData,
        phase1Data,
        grid,
        fullGraph  //flat index array of nodes
    }

}

function buildNodeGraph(rawData, width, height) {
    if (!lookupTablesInitialized) {
       initializeLookupTables()
    }
    let nodeArr = [], ubndRow = height -1, ubndCol = width  -1
    for(let i = 0; i < rawData.length; i++){
        let idx = i 
        let rowcol = flatToRC(i, width), row = rowcol.row, col = rowcol.col
        let byteVal = rawData[i]
        let neighbors = [null, null, null, null]

        if (row > 0){neighbors[DIR_N] = (i - width)}        //north
        if (col < ubndCol){neighbors[DIR_E] =(i + 1)}       //east
        if (row < ubndRow){neighbors[DIR_S] =(i + width)}   //south
        if (col > 0){neighbors[DIR_W] =(i - 1)}             //west

        let node = {
            index: idx,
            row: row,
            col: col,
            byteVal: byteVal,
            name: nameNode(row, col),
            neighbors: neighbors
        }
        nodeArr.push(node)
    }

    
    return nodeArr
}

function connectEdgeNode(graph, anchorIdx, width, height, name, computeByteVal, connectIdx = anchorIdx) {
    const byteVal = graph[anchorIdx].byteVal;
    const edgeDir = findEdgeGate(anchorIdx, width, height, byteVal);

    if (edgeDir === -1) {
        throw new Error(`${name} anchor index ${anchorIdx} has no gate on the puzzle edge`);
    }

    const newIdx = graph.length;
    const gateVal = base4lookup[byteVal][edgeDir];
    const oppDir = OPP_DIR[edgeDir];

    const node = {
        index: newIdx,
        row: null,
        col: null,
        byteVal: computeByteVal(gateVal, edgeDir, oppDir),
        name: name,
        neighbors: [null, null, null, null]
    };

    node.neighbors[oppDir] = connectIdx;
    graph[connectIdx].neighbors[edgeDir] = newIdx;

    graph.push(node);
    return graph;
}

function appendEntranceNode(graph, startIndex, width, height) {
    return connectEdgeNode(graph, startIndex, width, height, 'Entrance',
        (gateVal, edgeDir, oppDir) => base4Vals[oppDir] * gateVal
    );
}

function appendGlyphNode(graph, goalIndex, width, height) {
    return connectEdgeNode(graph, goalIndex, width, height, 'Glyph',
        (gateVal, edgeDir, oppDir) => base4Vals[oppDir] * gateVal + base4Vals[edgeDir] * 3
    );
}

function appendBBEGNode(graph, goalIndex, width, height) {
    return connectEdgeNode(graph, goalIndex, width, height, 'BBEG',
        (gateVal, edgeDir, oppDir) => base4Vals[oppDir] * 3,
        graph.length - 1
    );
}



function findEdgeGate(index, width, height, byteVal){
    let rtrnVal = -1
    let n = base4lookup[byteVal][DIR_N]
    let e = base4lookup[byteVal][DIR_E]
    let s = base4lookup[byteVal][DIR_S]
    let w = base4lookup[byteVal][DIR_W]
    let ubndRow = height - 1, ubndCol = width - 1
    let rc = flatToRC(index, width), row = rc.row, col = rc.col

    if((row == 0) && (n > 0)){ rtrnVal = DIR_N}
    if((col == ubndCol) && (e > 0)){ rtrnVal = DIR_E}
    if((row == ubndRow) && (s > 0)){ rtrnVal = DIR_S}
    if((col == 0) && (w > 0)){ rtrnVal = DIR_W}
    return rtrnVal   
}

// =====================
// TEST
// =====================
if (DEBUG_MODE){
   initializeLookupTables()
    function show(puz, name) {
        console.log(`\n[${name}]`);
        console.log(`Size: ${puz.width}×${puz.height}, Depth: ${puz.solutionDepth}, Solutions: ${puz.solutionCount}`);
        console.log(`Start: idx=${puz.start.index} (${puz.start.state}), Goal: idx=${puz.goal.index} (${puz.goal.state})`);
        console.log(`Nodes: ${puz.fullGraph.length}`);
        console.log(puz)
    }
    
    // =====================
    // RUN
    // =====================
    show(parsePuzzleString(testPzl_1), 'Puzzle 1');
    show(parsePuzzleString(testPzl_2), 'Puzzle 2');
}



// ==============================================================================
// BFS GRID BOUNDS RESOLVER (Converts FullGraph to Grid Matrix)
// ==============================================================================
function getFullGraphGridDimensions(puzzle) {
    const { fullGraph } = puzzle;
    
    // Find our tree root initialization point
    const entranceNode = fullGraph.find(n => n.name === 'Entrance');
    if (!entranceNode) return null;

    // Queue tracks: { node, col, row }
    const queue = [{ node: entranceNode, col: 0, row: 0 }];
    
    // Visited trackers
    const visited = new Set([entranceNode.index]);
    const gridCoordinates = new Map();
    gridCoordinates.set(entranceNode.index, { col: 0, row: 0 });

    // Extremes tracking variables
    let minCol = 0, maxCol = 0;
    let minRow = 0, maxRow = 0;

    // Direct translation of your relational neighbor iteration algorithm
    while (queue.length > 0) {
        const { node, col, row } = queue.shift();

        // Decode door configurations to parse open connection paths
        const gates = base4lookup[node.byteVal];

        for (let dir = 0; dir < 4; dir++) {
            const neighborIdx = node.neighbors[dir];

            if (neighborIdx === null || neighborIdx === undefined) continue;
            if (gates[dir] === 0) continue; // Walled off boundary edge
            if (visited.has(neighborIdx)) continue; // Already processed
            if (!fullGraph[neighborIdx]) continue;

            // Relational layout matrix scaling offsets (Relies strictly on connection angle)
            let nextCol = col;
            let nextRow = row;

            if (dir === DIR_N) nextRow -= 1;
            if (dir === DIR_E) nextCol += 1;
            if (dir === DIR_S) nextRow += 1;
            if (dir === DIR_W) nextCol -= 1;

            // Update absolute minimum/maximum grid boundary values dynamically
            if (nextCol < minCol) minCol = nextCol;
            if (nextCol > maxCol) maxCol = nextCol;
            if (nextRow < minRow) minRow = nextRow;
            if (nextRow > maxRow) maxRow = nextRow;

            visited.add(neighborIdx);
            gridCoordinates.set(neighborIdx, { col: nextCol, row: nextRow });
            queue.push({ node: fullGraph[neighborIdx], col: nextCol, row: nextRow });
        }
    }

    // Mathematical grid evaluation computations
    const totalCols = (maxCol - minCol) + 1;
    const totalRows = (maxRow - minRow) + 1;

    // Output pure layout blueprint mapping data
    return {
        totalCols: totalCols, // Number of columns needed to clear fullGraph bounds
        totalRows: totalRows, // Number of rows needed to clear fullGraph bounds
        minCol: minCol,
        maxCol: maxCol,
        minRow: minRow,
        maxRow: maxRow,
        
        // Map lookup database to resolve specific tile slots in your draw function:
        // Pass a flat room index to read its absolute grid cell positions instanty
        roomGridMap: gridCoordinates 
    };
}

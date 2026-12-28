//zDebug.js
"use strict"
// =====================
// GRAPH VISUALIZATION (TEST MODE)
// =====================
//let showGraphDebug = true;
const showGraphDebug = typeof DEBUG_MODE !== 'undefined' && DEBUG_MODE;

const COLOR_WALL = "#000000";
const COLOR_BLUE = "#0088ff";
const COLOR_RED = "#ff4444";
const COLOR_OPEN = "#ffffff";
const COLOR_GREY = "#666666";


function testdrawGraphDebug(){
    //let parsePzl = parsePuzzleString("W04H04[020](004)s15-2g00-1:26647CF0266AAFF31ABEEAB30DCFCAA3")
    let parsePzl = parsePuzzleString("W04H05[025](004)s19-1g00-2:199CE890299DFAB11EF57BA32DE767720EC64653")
    drawGraphDebug (parsePzl)
}


// =====================
// FUNCTION 2: Neighbor XY calculator
// =====================
// Calculates the draw position of a neighbor based on the
// previous node's XY and the travel direction.
function calcNeighborXY(x, y, dir) {
    switch (dir) {
        case DIR_N: return { x: x,             y: y - TILE_SIZE };
        case DIR_E: return { x: x + TILE_SIZE,  y: y             };
        case DIR_S: return { x: x,             y: y + TILE_SIZE };
        case DIR_W: return { x: x - TILE_SIZE,  y: y             };
    }
}

// =====================
// FUNCTION 1: Node renderer (byteVal + XY)
// =====================
// Draws a grid tile based purely on its byte value and XY position.
function drawNodeAt(node, x, y) {
    // Grey background + name
    ctx.fillStyle = COLOR_GREY;
    ctx.fillRect(x, y, TILE_SIZE, TILE_SIZE);
    ctx.fillStyle = "#000000";
    ctx.font = "bold 11px monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(node.name, x + TILE_SIZE/2, y + TILE_SIZE/2);

    // Gate strips decoded from byteVal
    const [n, e, s, w] = base4lookup[node.byteVal];

    ctx.fillStyle = getGateColor(n);
    ctx.fillRect(x, y, TILE_SIZE, 4);                    // North

    ctx.fillStyle = getGateColor(e);
    ctx.fillRect(x + TILE_SIZE - 4, y, 4, TILE_SIZE);    // East

    ctx.fillStyle = getGateColor(s);
    ctx.fillRect(x, y + TILE_SIZE - 4, TILE_SIZE, 4);    // South

    ctx.fillStyle = getGateColor(w);
    ctx.fillRect(x, y, 4, TILE_SIZE);                    // West
}

// Special node variant (Entrance / Glyph / BBEG) - also pure XY based
function drawSpecialNodeAt(node, x, y) {
    // Draw gate strips FIRST (same as grid tiles)
    const [n, e, s, w] = base4lookup[node.byteVal];

    ctx.fillStyle = getGateColor(n);
    ctx.fillRect(x, y, TILE_SIZE, 4);                    // North

    ctx.fillStyle = getGateColor(e);
    ctx.fillRect(x + TILE_SIZE - 4, y, 4, TILE_SIZE);    // East

    ctx.fillStyle = getGateColor(s);
    ctx.fillRect(x, y + TILE_SIZE - 4, TILE_SIZE, 4);    // South

    ctx.fillStyle = getGateColor(w);
    ctx.fillRect(x, y, 4, TILE_SIZE);                    // West

    // THEN draw the colored box on top
    ctx.fillStyle = node.name === 'Entrance' ? COLOR_BLUE :
                    node.name === 'BBEG'     ? COLOR_RED  : COLOR_OPEN;
    ctx.fillRect(x + 10, y + 10, TILE_SIZE - 20, TILE_SIZE - 20);
    
    ctx.strokeStyle = "#000000";
    ctx.lineWidth = 2;
    ctx.strokeRect(x + 10, y + 10, TILE_SIZE - 20, TILE_SIZE - 20);

    ctx.fillStyle = "#000000";
    ctx.font = "bold 12px monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(node.name.substring(0, 2), x + TILE_SIZE/2, y + TILE_SIZE/2);
}

// =====================
// FUNCTION 3: BFS queue renderer
// =====================
// Starts at a node with a given XY. Draws the node, collects neighbors
// in the queue (with their calculated positions), repeats.
function runRenderBFS(graph, startNode, startX, startY) {
    const drawn = new Set();          // visited indexes
    const posMap = new Map();         // node index -> {x, y} for overlays

    const queue = [{ node: startNode, x: startX, y: startY }];
    drawn.add(startNode.index);
    posMap.set(startNode.index, { x: startX, y: startY });

    while (queue.length > 0) {
        const { node, x, y } = queue.shift();

        if (node.row === null) {
            drawSpecialNodeAt(node, x, y);   // Entrance / Glyph / BBEG
        } else {
            drawNodeAt(node, x, y);          // Grid tile
        }

        const gates = base4lookup[node.byteVal];

        for (let dir = 0; dir < 4; dir++) {
            const neighborIdx = node.neighbors[dir];

            if (neighborIdx === null) continue;         // no node that way
            if (gates[dir] === 0) continue;             // walled off
            if (drawn.has(neighborIdx)) continue;       // already placed
            if (!graph[neighborIdx]) continue;           // bad index guard

            const pos = calcNeighborXY(x, y, dir);
            queue.push({ node: graph[neighborIdx], x: pos.x, y: pos.y });
            drawn.add(neighborIdx);
            posMap.set(neighborIdx, pos);
        }
    }

    return posMap;
}

// =====================
// ENTRY POINT
// =====================
function drawGraphDebug(parsedPuzzle, startIndex = null) {
    if (!parsedPuzzle || !showGraphDebug) return;

    const { fullGraph, width, height, start, goal } = parsedPuzzle;

    // --- STEP 0: Set the XY render value of the FIRST node ---
    let startNode;
    if (startIndex !== null && fullGraph[startIndex]) {
        startNode = fullGraph[startIndex];
    } else {
        const entrance = fullGraph.find(n => n.name === 'Entrance');
        if (entrance) {
            startNode = fullGraph[getFirstValidNeighbor(entrance.neighbors)];
        } else {
            startNode = fullGraph[0];
        }
    }

    // Root the first node at its TRUE grid slot, with the graph centered
    const offsetX = OFFSET_PLAY_X + (PLAY_WIDTH  - width  * TILE_SIZE) / 2;
    const offsetY = OFFSET_PLAY_Y + (PLAY_HEIGHT - height * TILE_SIZE) / 2;
    const startX = offsetX + startNode.col * TILE_SIZE;
    const startY = offsetY + startNode.row * TILE_SIZE;

    console.log("[DEBUG] BFS drawing from:", startNode.name, "at", startX, startY);

    // --- BFS ---
    const posMap = runRenderBFS(fullGraph, startNode, startX, startY);

    console.log(`[DEBUG] BFS complete: ${posMap.size}/${fullGraph.length} nodes drawn`);
    if (posMap.size < fullGraph.length) {
        const missing = fullGraph.filter(n => !posMap.has(n.index)).map(n => n.name);
        console.warn("[DEBUG] Unreached nodes:", missing);
    }

    // --- Overlays (positions taken from posMap, no recomputation) ---
    if (start) highlightPos(posMap.get(start.index), "#00ffff");
    if (goal)  highlightPos(posMap.get(goal.index),  "#ff00ff");

    drawLegend();
}

// =====================
// OVERLAYS / LEGEND
// =====================
function highlightPos(pos, color) {
    if (!pos) return;   // node was never drawn - don't crash
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.strokeRect(pos.x - 2, pos.y - 2, TILE_SIZE + 4, TILE_SIZE + 4);
}

function drawLegend() {
    const LX = 10;
    const LY = 10;
    
    ctx.font = "14px monospace";
    ctx.textAlign = "left";
    
    // Title
    ctx.fillStyle = "#ffffff";
    ctx.fillText("Gate Legend:", LX, LY);
    
    // Gate entries
    let yPos = LY + 24;
    
    // BLACK = Wall
    ctx.fillStyle = COLOR_WALL;
    ctx.fillRect(LX, yPos - 12, 24, 16);
    ctx.fillStyle = "#ffffff";
    ctx.fillText("■ BLACK = Wall (blocked)", LX + 35, yPos);
    yPos += 25;
    
    // BLUE = Gate 1
    ctx.fillStyle = COLOR_BLUE;
    ctx.fillRect(LX, yPos - 12, 24, 16);
    ctx.fillStyle = "#ffffff";
    ctx.fillText("■ BLUE = Gate 1", LX + 35, yPos);
    yPos += 25;
    
    // RED = Gate 2
    ctx.fillStyle = COLOR_RED;
    ctx.fillRect(LX, yPos - 12, 24, 16);
    ctx.fillStyle = "#ffffff";
    ctx.fillText("■ RED = Gate 2", LX + 35, yPos);
    yPos += 25;
    
    // WHITE = Open
    ctx.fillStyle = COLOR_OPEN;
    ctx.fillRect(LX, yPos - 12, 24, 16);
    ctx.fillStyle = "#cccccc";
    ctx.fillText("■ WHITE = Open (passable)", LX + 35, yPos);
    yPos += 35;  // Extra spacing before new section
    
    // START / GOAL highlights
    ctx.fillStyle = "#ffffff";
    ctx.fillText("Position Markers:", LX, yPos);
    yPos += 20;
    
    // Cyan = Start
    ctx.strokeStyle = "#00ffff";
    ctx.lineWidth = 3;
    ctx.strokeRect(LX, yPos - 12, 24, 16);
    ctx.fillStyle = "#ffffff";
    ctx.fillText("■ CYAN = Start position", LX + 35, yPos);
    yPos += 25;
    
    // Magenta = Goal
    ctx.strokeStyle = "#ff00ff";
    ctx.fillStyle = "transparent";  // No fill, just border
    ctx.strokeRect(LX, yPos - 12, 24, 16);
    ctx.fillStyle = "#ffffff";
    ctx.fillText("■ MAGENTA = Goal position", LX + 35, yPos);
}

// =====================
// HELPERS
// =====================
function getGateColor(val) {
    if (val === 0) return COLOR_WALL;
    if (val === 1) return COLOR_BLUE;
    if (val === 2) return COLOR_RED;
    if (val === 3) return COLOR_OPEN;
    return "#666666";
}

function getFirstValidNeighbor(neighborsArray) {
    for (let i = 0; i < 4; i++) {
        if (neighborsArray[i] !== null && neighborsArray[i] !== undefined) {
            return neighborsArray[i];
        }
    }
    return undefined;
}



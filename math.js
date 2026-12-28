//math.js
"use strict";


//Math Constants
const TAU = Math.PI * 2
const PIconst = Math.PI
const PIhalf = Math.PI / 2
const Sqrt2 = 1.4142135623731 //Square root of 2
const InvSqrt2 = 0.707106781186547  // 1 / Sqrt2 



const HEAP_PERMUTATIONS = [
    [0, 1, 2, 3],   [1, 0, 2, 3],   [2, 0, 1, 3],   [0, 2, 1, 3],
    [1, 2, 0, 3],   [2, 1, 0, 3],   [3, 1, 0, 2],   [1, 3, 0, 2],
    [0, 3, 1, 2],   [3, 0, 1, 2],   [1, 0, 3, 2],   [0, 1, 3, 2],
    [0, 2, 3, 1],   [2, 0, 3, 1],   [3, 0, 2, 1],   [0, 3, 2, 1],
    [2, 3, 0, 1],   [3, 2, 0, 1],   [3, 2, 1, 0],   [2, 3, 1, 0],
    [1, 3, 2, 0],   [3, 1, 2, 0],   [2, 1, 3, 0],   [1, 2, 3, 0]
]; // 24 total permutations of [0,1,2,3]


let base4lookup = []
//let base4Initialized = false
let base4Vals = [1, 4, 16, 64]

let passTable = [];
//let passTableInitialized = false;

let lookupTablesInitialized = false
function initializeLookupTables(){
    if(lookupTablesInitialized){return}
    initializeBase4Table()
    initializePassTable()
    
    lookupTablesInitialized = true
}




function initializeBase4Table() {
    //if(lookupTablesInitialized){return}
    base4lookup.length = 256
    for (let i = 0; i < 256; i++){
        base4lookup[i] = [
            (i >> 0) & 3,   // North (bits 0-1)
            (i >> 2) & 3,   // East  (bits 2-3)
            (i >> 4) & 3,   // South (bits 4-5)
            (i >> 6) & 3    // West  (bits 6-7)
        ]
    }
    //base4Initialized = true
    console.log(`[BASE4] Lookup ready:`, base4lookup[255]) // [3,3,3,3]
}


function initializePassTable() {
    //if (lookupTablesInitialized ) return;
    
    passTable = new Array(256);
    
    for (let v = 0; v < 256; v++) {
        passTable[v] = [[], [], [], []];
        
        for (let d = 0; d < 4; d++) {
            let dg = base4lookup[v][d];
            
            for (let s = 1; s <= 3; s++) {
                let nextState = 0;
                
                switch (dg) {
                    case 0:  // Wall - blocked for all states
                        nextState = 0;
                        break;
                    case 1:  // Gate 1 - requires state 2 OR 3
                        if (s === 2 || s === 3) nextState = 1;  // ✅ Added s === 3
                        break;
                    case 2:  // Gate 2 - requires state 1 OR 3
                        if (s === 1 || s === 3) nextState = 2;  // ✅ Added s === 3
                        break;
                    case 3:  // Open - all states pass, state unchanged
                        nextState = s;
                        break;
                }
                
                passTable[v][d][s] = nextState;
            }
        }
    }
    
    console.log("[PASS] Table initialized:", passTable[255]);
   //passTableInitialized = true;
}



function getSquaredDistance(x1, y1, x2, y2) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    return dx * dx + dy * dy;
}

function getDistance(x1, y1, x2, y2) {
    return Math.pow(getSquaredDistance(x1, y1, x2, y2), 0.5)
}

function getVectorBetween(x1, y1, x2, y2) {
    return {
        x: x2 - x1,
        y: y2 - y1
    };
}

// Unit vector (normalized direction)
function getNormalizedVector(x1, y1, x2, y2) {
    const dist = getDistance(x1, y1, x2, y2);
    if (dist === 0) return { x: 0, y: 0 };
    return {
        x: (x2 - x1) / dist,
        y: (y2 - y1) / dist
    };
}



// Polar coordinates
function polarToCartesian(radius, angle) {
    return {
        x: radius * Math.cos(angle),
        y: radius * Math.sin(angle)
    };
}



// Rotates a point around a pivot by a given angle (in radians)
function rotatePoint(x, y, cx, cy, angle) {
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const dx = x - cx;
    const dy = y - cy;
    
    return {
        x: cx + (dx * cos - dy * sin),
        y: cy + (dx * sin + dy * cos)
    };
}

function unrotatePoint(x, y, cx, cy, angle) {
    return rotatePoint(x, y, cx, cy, -angle);
}

// Clamp value between min/max
function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
}

// Dot product
function dotProduct(v1x, v1y, v2x, v2y) {
    return v1x * v2x + v1y * v2y;
}

// Angle between two vectors (radians)
function angleBetweenVectors(x1, y1, x2, y2) {
    const dist = getDistance(0, 0, x1, y1) * getDistance(0, 0, x2, y2);
    if (dist === 0) return 0;
    return Math.acos(clamp((x1*x2 + y1*y2) / dist, -1, 1));
}

// Linear interpolation
function lerp(start, end, alpha) {
    return start + (end - start) * alpha;
}

/**
 * Dead-reckoning linear extrapolation, shared by the TX drift check
 * (net00_core.js) and RX peer interpolation (net02_sync.js) so both sides
 * always use the exact same prediction formula.
 */
function predictExtrapolatedPosition(originX, originY, vx, vy, elapsedSec) {
    return {
        x: originX + vx * elapsedSec,
        y: originY + vy * elapsedSec
    };
}



/**
 * Computes the tangential velocity component perpendicular to a surface normal
 * Effectively "slides" velocity along a barrier by removing the normal component
 * @param {number} vx - Velocity X
 * @param {number} vy - Velocity Y
 * @param {number} nx - Normal X (should be normalized/unit length)
 * @param {number} ny - Normal Y
 * @returns {{x: number, y: number}} Tangential velocity (no normal component)
 */
function slideVelocity(vx, vy, nx, ny) {
    const dot = vx * nx + vy * ny;
    return {
        x: vx - dot * nx,
        y: vy - dot * ny
    };
}


// ==============================================================================
// ANNULAR SECTOR COLLISION MATH (Shield Sweep Geometry)
// ==============================================================================

/**
 * Wraps an angle in radians to [0, 2*PI).
 */
function normalizeAngle(a) {
    a = a % TAU;
    return (a < 0) ? a + TAU : a;
}

// Shortest signed angular distance from a to b (-PI..PI]
function shortestAngleDelta(a, b) {
    let d = (b - a) % TAU;
    if (d >  Math.PI) d -= TAU;
    if (d < -Math.PI) d += TAU;
    return d;
}



/**
 * Checks whether a heading angle lies within centerAngle +- halfArcRad.
 * Handles the 0 / 2*PI wrap seam cleanly.
 */
function angleWithinSector(angle, centerAngle, halfArcRad) {
    let diff = normalizeAngle(angle - centerAngle);
    if (diff > Math.PI) diff -= TAU;
    return Math.abs(diff) <= halfArcRad;
}

/**
 * Finds all t-values in [0, 1] where segment (x1, y1) -> (x2, y2)
 * intersects the circle of radius r centered at (cx, cy).
 * Returns sorted ascending array of t values.
 */
function segmentCircleIntersection(x1, y1, x2, y2, cx, cy, r) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const fx = x1 - cx;
    const fy = y1 - cy;

    const a = dx * dx + dy * dy;
    if (a === 0) return []; // zero-length segment guard

    const b = 2 * (fx * dx + fy * dy);
    const c = fx * fx + fy * fy - r * r;
    const disc = b * b - 4 * a * c;

    if (disc < 0) return [];
    const sq = Math.sqrt(disc);

    return [(-b - sq) / (2 * a), (-b + sq) / (2 * a)]
        .filter(t => t >= 0 && t <= 1)
        .sort((u, v) => u - v);
}

/**
 * Swept segment vs. annular sector test.
 * Evaluates all radial crossing intervals against both innerR/outerR and halfArcRad.
 */
function segmentInAnnularSector(x1, y1, x2, y2, cx, cy, innerR, outerR, centerAngle, halfArcRad) {
    const ts = [
        0,
        1,
        ...segmentCircleIntersection(x1, y1, x2, y2, cx, cy, innerR),
        ...segmentCircleIntersection(x1, y1, x2, y2, cx, cy, outerR)
    ].sort((a, b) => a - b);

    const innerSq = innerR * innerR;
    const outerSq = outerR * outerR;
    const dx = x2 - x1;
    const dy = y2 - y1;

    // Test midpoint of every sub-interval (covers crossing segments)
    for (let i = 0; i < ts.length - 1; i++) {
        const mid = (ts[i] + ts[i + 1]) / 2;
        const px = x1 + mid * dx;
        const py = y1 + mid * dy;
        const rx = px - cx;
        const ry = py - cy;
        const distSq = rx * rx + ry * ry;

        if (distSq >= innerSq && distSq <= outerSq) {
            if (angleWithinSector(Math.atan2(ry, rx), centerAngle, halfArcRad)) {
                const hitT = ts[i];
                return { hit: true, t: hitT, x: x1 + hitT * dx, y: y1 + hitT * dy };

            }
        }
    }

    // Zero-length segment fallback (shield deployed directly on top of a stationary point)
    if (dx === 0 && dy === 0) {
        const rx = x1 - cx;
        const ry = y1 - cy;
        const distSq = rx * rx + ry * ry;
        if (distSq >= innerSq && distSq <= outerSq) {
            if (angleWithinSector(Math.atan2(ry, rx), centerAngle, halfArcRad)) {
                return { hit: true, t: 0, x: x1, y: y1 };
            }
        }
    }

    return { hit: false };
}




// PRNG 
// Mulberry32 seeded PRNG
function mulberry32(seed) {
    let t = seed += 0x6D2B79F5;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
}

class SeededRandom {
    constructor(seed) {
        this.seed = seed;
    }
    next() {
        this.seed++;
        return mulberry32(this.seed);
    }
    range(min, max) {
        return Math.floor(this.next() * (max - min + 1)) + min;
    }
    choice(array) {
        return array[this.range(0, array.length - 1)];
    }
    shuffle(array) {
        //(SHD) review this shuffle function and see if it's overkill
        if (!array || array.length <= 1) return [...array];
        
        // 1. Generate an array of pure numerical indices [0, 1, 2, ... length-1]
        let indices = [];
        for (let i = 0; i < array.length; i++) {
            indices.push(i);
        }
        
        // 2. Shuffle ONLY the lightweight numbers using your Fisher-Yates loop
        for (let i = indices.length - 1; i > 0; i--) {
            let j = Math.floor(this.next() * (i + 1));
            let temp = indices[i];
            indices[i] = indices[j];
            indices[j] = temp;
        }
        
        // 3. Build the final output array by pulling the items in their new shuffled order
        let result = [];
        for (let i = 0; i < indices.length; i++) {
            let originalIndex = indices[i];
            let item = array[originalIndex];
            
            // Choose the correct cloning depth pass based on your item structure:
            if (typeof item === 'object' && item !== null) {
                // If it's a pure data configuration object, spread it into a clean clone
                result.push({ ...item }); 
                
                // NOTE: If item is an active class instance (like new Room/Crate), 
                // you would re-instantiate it here: result.push(new Crate(item.roomIndex, ...))
            } else {
                result.push(item); // Primitives are safely copied by value
            }
        }
        
        return result;
    }

}

// FNV-1a string hash → 32-bit seed for SeededRandom (trap spread determinism)
function hashStringToSeed(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
        h ^= str.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return h >>> 0;
}

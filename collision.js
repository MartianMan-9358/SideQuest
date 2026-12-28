// collision.js
"use strict"

/**
 * 2026-10-13
 * KNOWN ISSUE: Shared edge vibration between adjacent barriers
 * Players may experience micro-jitter when aligned exactly on boundary.
 * Future Workaround: Add 1px gaps between barriers in level design, or accept the "divot" feel.
 */


//For each room
function assembleStaticInteractors(roomObj, gamePhase){
    initializeLookupTables()
    let interactors = []
    let rmByte = roomObj.byteVal
    let gateDirs = [DIR_N, DIR_E, DIR_S, DIR_W]
    
    for(let i = 0; i < ROOM_TRANSITION_ZONES.length; i++){
        let zone = ROOM_TRANSITION_ZONES[i]
        let dir = gateDirs[i]
        let rect = createRect(txToPx(zone.tx), tyToPx(zone.ty), zone.tw * TILE_SIZE, zone.th * TILE_SIZE)
        
        interactors.push({
            roomId: roomObj.roomId, 
            shape: 'rect', 
            type: 'transition', 
            dir: dir,
            state: base4lookup[rmByte][dir],
            rect: rect, 
            x: rect.x, y: rect.y, w: rect.w, h: rect.h
        })
    }

    //more static interactors go below (switches, fountains, lock...etc)
    
    return interactors  
}


function assembleStaticColliders(roomObj, gamePhase){
    initializeLookupTables()
    let colliders = []
    
    // Static walls — always present
    for(let i = 0; i < WALL_DATA.length; i++){
        let wall = WALL_DATA[i]
        let rect = createRect(txToPx(wall.tx), tyToPx(wall.ty), wall.tw * TILE_SIZE, wall.th * TILE_SIZE)
        colliders.push({
            roomId: roomObj.roomId,
            shape: 'rect',
            type: 'wall',
            static: true,
            x: rect.x,
            y: rect.y,
            w: rect.w,
            h: rect.h, 
            rect: rect
        })
    }

    // (SHD) Major refactor: Store ALL gate metadata unconditionally.
    //        Filter traversal at runtime via passTable per-player state.
    //        Currently filters gates at build-time (breaks multiplayer).
    // Gates — checked against passTable
    
    let rmByte = roomObj.byteVal
    let gateDefs = [
        {dir: DIR_N, ...GATE_WALL_DATA.n}, 
        {dir: DIR_E, ...GATE_WALL_DATA.e}, 
        {dir: DIR_S, ...GATE_WALL_DATA.s}, 
        {dir: DIR_W, ...GATE_WALL_DATA.w}
    ]
        
    for(let i = 0; i < gateDefs.length; i++){
        let gate = gateDefs[i]
        let dir = gate.dir
        let rect = createRect(txToPx(gate.tx), tyToPx(gate.ty), gate.tw * TILE_SIZE, gate.th * TILE_SIZE)
        colliders.push({
            roomId: roomObj.roomId,
            shape: 'rect',
            type: 'gate',
            static: true,
            dir: dir,
            state: base4lookup[rmByte][dir],
            x: rect.x,
            y: rect.y,
            w: rect.w,
            h: rect.h,
            rect: rect
        })
    }

    // Room barriers - rect object already created in roomObj.js
    for(let b of roomObj.barriers){
        b.roomId = roomObj.roomId  // Only roomId added at this stage
        colliders.push(b)
    }

    return colliders  // Don't forget this!
}


/**
 * COLLISION DETECTION UTILITIES
 * Dependencies:
 *   math.js: getSquaredDistance(), getDistance(), getNormalizedVector()
 *   utils_Gen.js: createRect(), createCircle(), txToPx(), tyToPx()
 */

// ============================================
// CIRCLE vs RECTANGLE
// ============================================

const COLLISION_FUNCS = {//(SHD) is this worth developing further?
    'circle-circle': circCircCollisionDetails,
    'circle-rect': circRectCollisionDetails,
    'rect-rect': rectRectOverlap,
    // etc...need to finish this
}


// ========== NEW HELPER =========

/**
 * Finds the closest point on a rectangle to a given circle center
 * Extracts the shared "closest point" calculation so it only runs once
 * @param {{x, y}} circle - Circle with x, y coordinates
 * @param {{x, y, w, h}} rect - Rectangle with x, y, width, height
 * @returns {{x, y}} Closest point coordinates
 */
function closestPointOnRect(circle, rect) {
    return {
        x: Math.max(rect.x, Math.min(circle.x, rect.x + rect.w)),
        y: Math.max(rect.y, Math.min(circle.y, rect.y + rect.h))
    };
}

function circleRectOverlap(circle, rect) {
    if (!circle || !rect) return false;
    
    const cp = closestPointOnRect(circle, rect);  // ← Use the new helper
    const distSq = getSquaredDistance(circle.x, circle.y, cp.x, cp.y);
    return distSq < (circle.radius * circle.radius);
}

function circRectCollisionDetails(circle, rect) {
    if (!circle || !rect) return { colliding: false, penetration: 0, normal: {x: 0, y: 0} };
    
    const cp = closestPointOnRect(circle, rect);  // ← Use the new helper
    const distSq = getSquaredDistance(circle.x, circle.y, cp.x, cp.y);
    const radiusSq = circle.radius * circle.radius;
    
    if (distSq >= radiusSq) {
        return { colliding: false, penetration: 0, normal: {x: 0, y: 0} };
    }
    
    const distance = getDistance(circle.x, circle.y, cp.x, cp.y);
    const penetration = circle.radius - distance;
    const norm = getNormalizedVector(cp.x, cp.y, circle.x, circle.y);  // ← Order swapped for clarity
    
    return { colliding: true, penetration, normal: {x: norm.x, y: norm.y} };
}


//
// POINT vs CIRCLE
//

// ============================================
// POINT vs CIRCLE
// ============================================

function pointCircleCollision(point, circle) {
    if (!point || !circle) return false;
    
    const distSq = getSquaredDistance(point.x, point.y, circle.x, circle.y);
    return distSq < (circle.radius * circle.radius);
}

/**
 * Returns collision details matching your other *Details functions
 * Normal points from circle center TOWARD the point (consistent with circCirc convention)
 * @param {{x, y}} point - Query point (typically mouse or cursor)
 * @param {{x, y, radius}} circle - Circle object (obstacle/trigger)
 * @returns {{colliding: boolean, penetration: number, distance: number, normal: {x, y}}}
 */
function pointCircleCollisionDetails(point, circle) {
    if (!point || !circle) return { colliding: false, penetration: 0, distance: Infinity, normal: {x: 0, y: 0} };
    
    const dist = getDistance(point.x, point.y, circle.x, circle.y);
    
    if (dist === 0) {
        // Dead center edge case - prevent NaN in normal calculation
        // Fallback: normal points up (arbitrary but deterministic)
        return {
            colliding: true,
            penetration: circle.radius,
            distance: 0,
            normal: { x: 0, y: -1 }
        };
    }
    
    const colliding = dist < circle.radius;
    
    if (!colliding) {
        return { colliding: false, penetration: 0, distance: dist, normal: {x: 0, y: 0} };
    }
    
    // Normal points FROM circle center TOWARD the point
    // This matches circCircConvention: "push direction from obstacle to mover"
    const normal = { 
        x: (point.x - circle.x) / dist,
        y: (point.y - circle.y) / dist 
    };
    
    return {
        colliding: true,
        penetration: circle.radius - dist,
        distance: dist,
        normal: normal
    };
}

function pointCircleQuadrantCollision(point, circle) {
    const MISS = {
        colliding: false, quadrant: null, penetration: 0,
        localX: 0, localY: 0, normal: { x: 0, y: 0 }
    };
    if (!point || !circle) return MISS;

    // --- GUARD: squared distance, no sqrt, no trig ---
    if (!pointCircleCollision(point, circle)) return MISS;

    // --- Local coordinates (relative to shield center) ---
    const dx = point.x - circle.x;
    const dy = point.y - circle.y;

    // --- Quadrant from sign pair (deterministic on axis hits) ---
    let quadrant;
    if (dx >= 0 && dy >= 0)      quadrant = 0; // right-down
    else if (dx < 0 && dy >= 0)  quadrant = 1; // left-down
    else if (dx < 0 && dy < 0)   quadrant = 2; // left-up
    else                         quadrant = 3; // right-up

    const dist = getDistance(point.x, point.y, circle.x, circle.y);
    const normal = (dist === 0) ? { x: 0, y: -1 } : { 
        x: dx / dist, 
        y: dy / dist 
    };

    return {
        colliding: true,
        quadrant: quadrant,
        penetration: circle.radius - dist,
        localX: dx,
        localY: dy,
        normal: normal
    };
}

// ============================================
// CIRCLE vs CIRCLE
// ============================================

function circCircCollision(circle1, circle2) {
    if (!circle1 || !circle2) return false;
    
    const distSq = getSquaredDistance(circle1.x, circle1.y, circle2.x, circle2.y);
    const radiusSum = circle1.radius + circle2.radius;
    
    return distSq < (radiusSum * radiusSum);
}

function circCircCollisionDetails(circle1, circle2) {
    if (!circle1 || !circle2) return { colliding: false, penetration: 0, normal: {x: 0, y: 0} };
    
    const distSq = getSquaredDistance(circle1.x, circle1.y, circle2.x, circle2.y);
    const radiusSum = circle1.radius + circle2.radius;
    const radiusSumSq = radiusSum * radiusSum;
    
    if (distSq >= radiusSumSq) {
        return { colliding: false, penetration: 0, normal: {x: 0, y: 0} };
    }
    
    const distance = getDistance(circle1.x, circle1.y, circle2.x, circle2.y);
    const penetration = radiusSum - distance;
    const norm = getNormalizedVector(circle2.x, circle2.y, circle1.x, circle1.y);
    
    return { colliding: true, penetration, normal: {x: norm.x, y: norm.y} };
}

// ============================================
// RECTANGLE vs RECTANGLE
// ============================================

function rectRectOverlap(rect1, rect2) {
    if (!rect1 || !rect2) return false;
    
    return !(
        rect1.x + rect1.w <= rect2.x ||
        rect2.x + rect2.w <= rect1.x ||
        rect1.y + rect1.h <= rect2.y ||
        rect2.y + rect2.h <= rect1.y
    );
}

// ============================================
// POINT vs RECTANGLE
// ============================================

function pointRectCollision(point, rect) {
    if (!point || !rect) return false;
    
    return (
        point.x >= rect.x &&
        point.x <= rect.x + rect.w &&
        point.y >= rect.y &&
        point.y <= rect.y + rect.h
    );
}

// ============================================
// DISTANCE UTILITIES
// ============================================

function getObjectDistance(obj1, obj2) {
    if (!obj1 || !obj2) return Infinity;
    
    const x1 = coalescePosition(obj1, 'x', 'tx');
    const y1 = coalescePosition(obj1, 'y', 'ty');
    const x2 = coalescePosition(obj2, 'x', 'tx');
    const y2 = coalescePosition(obj2, 'y', 'ty');

    return getDistance(x1, y1, x2, y2);
}

function getObjectDistanceSquared(p1, p2) {
    if (!p1 || !p2) return Infinity;
    
    const x1 = coalescePosition(p1, 'x', 'tx');
    const y1 = coalescePosition(p1, 'y', 'ty');
    const x2 = coalescePosition(p2, 'x', 'tx');
    const y2 = coalescePosition(p2, 'y', 'ty');
    
    return getSquaredDistance(x1, y1, x2, y2);
}

function coalescePosition(obj, key, altKey) { //(SHD) helper function to assist with older browswers
    if (obj[key] != null) return obj[key];
    if (obj[altKey] != null) return obj[altKey];
    return 0;
}



// ============================================
// CIRCLE vs CIRCLE RESOLUTION
// ============================================

/**
 * Resolves a single circle-circle collision by separating both objects
 * @param {{x, y, radius}} circle1 - First circle (typically player)
 * @param {{x, y, radius}} circle2 - Second circle (enemy, projectile, etc.)
 * @param {boolean} resolveCircle1 - Should circle1 be moved? (default: true)
 * @returns {{resolved: boolean, penetration: number}}
 */
function resolveCircleCircleCollision(circle1, circle2, resolveCircle1 = true) {
    const collision = circCircCollisionDetails(circle1, circle2);
    
    if (!collision.colliding) {
        return { resolved: false, penetration: 0 };
    }
    
    // Distribute penetration based on which object should move
    if (resolveCircle1) {
        // Only move circle1 (e.g., player hitting static enemy)
        circle1.x += collision.normal.x * collision.penetration;
        circle1.y += collision.normal.y * collision.penetration;
    } else {
        // Split movement (e.g., two players bumping into each other)
        const halfPenetration = collision.penetration / 2;
        circle1.x -= collision.normal.x * halfPenetration;
        circle1.y -= collision.normal.y * halfPenetration;
        circle2.x += collision.normal.x * halfPenetration;
        circle2.y += collision.normal.y * halfPenetration;
    }
    
    return { resolved: true, penetration: collision.penetration };
}

/**
 * Pushes a player out of an immovable circular collider and cancels only the
 * velocity component driving into the surface (preserving tangential slide),
 * matching the wall-pass contract so the network change-detector sees stops.
 * Mutates plyr.velocity in place so aliases stay consistent.
 */
function pushOutOfCircle(plyr, cx, cy, radius) {
    const col = circCircCollisionDetails(playerCircle(plyr), createCircle(cx, cy, radius));
    if (!col.colliding) return false;

    plyr.x += col.normal.x * col.penetration;
    plyr.y += col.normal.y * col.penetration;

    const v = plyr.velocity;
    if (v) {
        const dot = v.x * col.normal.x + v.y * col.normal.y;
        if (dot < 0) {
            v.x -= dot * col.normal.x;
            v.y -= dot * col.normal.y;
        }
    }
    return true;
}

/**
 * Resolve all circle-circle collisions for player against objects

 * @param {{x, y, radius}} player - Player object (modified in place)
 * @param {{x, y, radius}[]} circles - Array of circular obstacles
 * @param {{x, y}} velocity - Current velocity (for sliding along curved surfaces)
 * @returns {{collided: boolean, slideVelocity: {x, y}, collisions: Array}}
 */
function resolvePlayerCircleCollisions(player, circles, initialVelocity = {x: 0, y: 0}) {
    if (!player || !circles || circles.length === 0) {
        return { collided: false, slideVelocity: {x: 0, y: 0}, collisions: [] };
    }
    
    const results = [];
    let collided = false;
    
    // First pass: detect all collisions
    for (const obstacle of circles) {
        const collision = circCircCollisionDetails(player, obstacle);
        
        if (collision.colliding) {
            results.push({ obstacle, collision });
            collided = true;
        }
    }
    
    if (!collided) {
        return { collided: false, slideVelocity: {x: 0, y: 0}, collisions: [] };
    }
    
    // Sort by penetration depth (deepest first)
    results.sort((a, b) => b.collision.penetration - a.collision.penetration);
    
    // Second pass: resolve collisions
    let remainingVelocity = { ...initialVelocity };
    
    for (const { obstacle, collision } of results) {
        // Push player out
        player.x += collision.normal.x * collision.penetration;
        player.y += collision.normal.y * collision.penetration;
        
        // Slide along curved surface (tangential velocity)
        const slide = slideVelocity(remainingVelocity.x, remainingVelocity.y, collision.normal.x, collision.normal.y);
        remainingVelocity = slide
    }
    
    return {
        collided: true,
        slideVelocity: remainingVelocity,
        collisions: results
    };
}


// ============================================
// PEER PLAYER COLLECTION (Distributed Sim)
// ============================================
const PEER_COLLISION_SCALE = 1.0;

/**
 * Gathers nearby actor collision circles (PCs, NPCs — anything extending Actor).
 * Reads an actor LIST instead of reaching into GameState.playerArr directly.
 * NPCs without .uid skip the self-check safely via object identity.
 */
function collectPeerActorCircles(localActor, roomObj, actors) {
    let circles = [];
    const source = (actors !== undefined && actors !== null) ? actors : (GameState.playerArr || []);
    if (!localActor || !roomObj) return circles;

    const localRoomId = roomObj.roomId;

    for (let i = 0; i < source.length; i++) {
        let peer = source[i];
        if (!peer || peer === localActor) continue;          // identity check covers uid-less NPCs
        if (peer.uid && localActor.uid && peer.uid === localActor.uid) continue;
        if (peer.active !== true) continue;                   // stale / disconnected / despawned
        if (peer.isDying) continue;                           // dying animation in progress
        if (peer.roomId !== localRoomId) continue;            // room isolation


        circles.push(Object.assign(
            createCircle(peer.x, peer.y, peer.radius * PEER_COLLISION_SCALE),
            {
                vx: peer.velocity ? peer.velocity.x : 0,
                vy: peer.velocity ? peer.velocity.y : 0
            }
        ));
    }
    return circles;
}

// Back-compat shim — existing callers keep working until you migrate them
function collectPeerPlayerCircles(localPlayer, roomObj) {
    return collectPeerActorCircles(localPlayer, roomObj, GameState.playerArr);
}


/**
 * Resolve circle-circle with bouncing (elastic collision)
 * Good for projectiles hitting enemies or balls bouncing
 * @param {{x, y, radius, mass}} circle1 
 * @param {{x, y, radius, mass}} circle2 
 * @param {{x, y}} v1 - Velocity of circle1 (modified in place)
 * @param {{x, y}} v2 - Velocity of circle2 (modified in place)
 * @param {number} restitution - Bounciness (0 = no bounce, 1 = perfect elastic)
 */
function resolveCircleCircleBounce(circle1, circle2, v1, v2, restitution = 0.5) {
    const collision = circCircCollisionDetails(circle1, circle2);
    
    if (!collision.colliding) {
        return;
    }
    
    // Separate circles first
    resolveCircleCircleCollision(circle1, circle2, true);
    
    const normal = collision.normal;
    
    // Relative velocity
    const dvx = v1.x - v2.x;
    const dvy = v1.y - v2.y;
    
    // Velocity along normal
    const dvn = dvx * normal.x + dvy * normal.y;
    
    // Don't resolve if moving apart already
    if (dvn > 0) return;
    
    // Mass (defaults to 1 if not specified)
    const m1 = (circle1.mass != null) ? circle1.mass : 1;
    const m2 = (circle2.mass != null) ? circle2.mass : 1;

    
    // Impulse scalar
    const impulse = -(1 + restitution) * dvn / (1/m1 + 1/m2);
    
    // Apply impulse
    v1.x += impulse / m1 * normal.x;
    v1.y += impulse / m1 * normal.y;
    v2.x -= impulse / m2 * normal.x;
    v2.y -= impulse / m2 * normal.y;
}

/**
 * Reflects a vector across a unit normal: v' = v - 2 * dot(v, n) * n
 */
function reflectVector(vx, vy, nx, ny) {
    const dot = vx * nx + vy * ny;
    return {
        x: vx - 2 * dot * nx,
        y: vy - 2 * dot * ny
    };
}

/**
 * Resolves trapped-bubble collisions against rectangular barriers using
 * pool-ball reflection off the collision normal while preserving constant speed.
 */
function resolveTrappedRectBounce(plyr, barriers) {
    if (!plyr || !barriers) return false;
    const pCirc = playerCircle(plyr);
    let bounced = false;

    for (const barrier of barriers) {
        const col = circRectCollisionDetails(pCirc, barrier);
        if (!col.colliding) continue;

        plyr.x += col.normal.x * col.penetration;
        plyr.y += col.normal.y * col.penetration;
        pCirc.x = plyr.x;
        pCirc.y = plyr.y;

        const dot = plyr.trapDir.x * col.normal.x + plyr.trapDir.y * col.normal.y;
        if (dot < 0) {
            const ref = reflectVector(plyr.trapDir.x, plyr.trapDir.y, col.normal.x, col.normal.y);
            const len = Math.hypot(ref.x, ref.y) || 1;
            plyr.trapDir.x = ref.x / len;
            plyr.trapDir.y = ref.y / len;
            bounced = true;
        }
    }
    return bounced;
}

/**
 * Resolves trapped-bubble collisions against circular obstacles (fountains,
 * BBEG shield, peers, awake NPCs) as fixed bumpers with full speed preserved.
 */
function resolveTrappedCircleBounce(plyr, cx, cy, radius) {
    const col = circCircCollisionDetails(playerCircle(plyr), createCircle(cx, cy, radius));
    if (!col.colliding) return false;

    plyr.x += col.normal.x * col.penetration;
    plyr.y += col.normal.y * col.penetration;

    const dot = plyr.trapDir.x * col.normal.x + plyr.trapDir.y * col.normal.y;
    if (dot < 0) {
        const ref = reflectVector(plyr.trapDir.x, plyr.trapDir.y, col.normal.x, col.normal.y);
        const len = Math.hypot(ref.x, ref.y) || 1;
        plyr.trapDir.x = ref.x / len;
        plyr.trapDir.y = ref.y / len;
    }
    return true;
}



// ============================================
// COLLISION RESOLUTION
// ============================================

/**
 * Resolves a single circle-rectangle collision with sliding
 * @param {{x, y, radius}} circle - The moving object (player)
 * @param {{x, y, w, h}} rect - The obstacle
 * @param {{x, y}} velocity - Current velocity (will be modified if sliding)
 * @returns {{resolved: boolean, slideVelocity: {x, y}, penetration: number}}
 */
function resolveSingleCollision(circle, rect, velocity) {
    const collision = circRectCollisionDetails(circle, rect);
    
    if (!collision.colliding) {
        return { resolved: false, slideVelocity: {x: 0, y: 0}, penetration: 0 };
    }
    
    // Push out along normal
    circle.x += collision.normal.x * collision.penetration;
    circle.y += collision.normal.y * collision.penetration;
    
    // ✅ Uses math.js dotProduct helper - cleaner code!
    const slide = slideVelocity(velocity.x, velocity.y, collision.normal.x, collision.normal.y);
    const slideX = slide.x;
    const slideY = slide.y;
    return { resolved: true, slideVelocity: {x: slideX, y: slideY}, penetration: collision.penetration };
}

/**
 * Resolve all collisions for player against room barriers
 * Handles sliding along walls
 * @param {{x, y, radius}} player - Player object (modifies in place)
 * @param {{x, y, w, h}[]} barriers - Array of barrier rectangles
 * @param {{x, y}} initialVelocity - Velocity before collision (for sliding)
 * @returns {{collided: boolean, slideVelocity: {x, y}, collisions: Array}}
 */
function resolvePlayerCollisions(player, barriers, initialVelocity = {x: 0, y: 0}) {
    if (!player || !barriers) {
        return { collided: false, slideVelocity: {x: 0, y: 0}, collisions: [] };
    }
    
    const pCirc = playerCircle(player);
    const results = [];
    let collided = false;
    
    // First pass: detect all collisions
    for (const barrier of barriers) {
        const collision = circRectCollisionDetails(pCirc, barrier);
        
        if (collision.colliding) {
            results.push({ barrier, collision });
            collided = true;
        }
    }
    
    if (!collided) {
        return { collided: false, slideVelocity: {x: 0, y: 0}, collisions: [] };
    }
    
    // Sort by penetration depth (deepest first)
    results.sort((a, b) => b.collision.penetration - a.collision.penetration);
    
    // Second pass: resolve collisions (handle multiple)
    let remainingVelocity = { ...initialVelocity };
    
    for (const { barrier, collision } of results) {
        
        // Push player out
        player.x += collision.normal.x * collision.penetration;
        player.y += collision.normal.y * collision.penetration;
        
        // Slide along this barrier
        const slide = slideVelocity(remainingVelocity.x, remainingVelocity.y, collision.normal.x, collision.normal.y);
        remainingVelocity = slide;
    }
    return {
        collided: true,
        slideVelocity: remainingVelocity,
        collisions: results
    };
}

/**
 * Advanced resolver: tries to slide around corners
 * If blocked on multiple sides, stops movement
 * @param {{x, y, radius}} player 
 * @param {{x, y, w, h}} rect 
 * @param {{x, y}} velocity 
 * @param {{x, y}} originalPosition 
 * @returns {{finalPosition: {x, y}, allowedMovement: {x, y}, hitWall: boolean}}
 */
function resolveWithCornerSliding(player, rect, velocity, originalPosition) {//<--(SHD) is this function called or needed?
    const playerCircle = createCircle(player.x, player.y, player.radius);
    const collision = circRectCollisionDetails(playerCircle, rect);
    
    if (!collision.colliding) {
        return {
            finalPosition: { x: player.x, y: player.y },
            allowedMovement: { ...velocity },
            hitWall: false
        };
    }
    
    // Calculate tangent direction (perpendicular to normal)
    const tangentX = -collision.normal.y;
    const tangentY = collision.normal.x;
    
    // Project velocity onto tangent
    const dotProduct = velocity.x * tangentX + velocity.y * tangentY;
    const slideX = tangentX * dotProduct;
    const slideY = tangentY * dotProduct;
    
    // Push out along normal
    player.x += collision.normal.x * collision.penetration;
    player.y += collision.normal.y * collision.penetration;
    
    // Calculate how much movement was allowed vs blocked
    const blockedX = velocity.x - slideX;
    const blockedY = velocity.y - slideY;
    
    return {
        finalPosition: { x: player.x, y: player.y },
        allowedMovement: { x: slideX, y: slideY },
        hitWall: true
    };
}

/**
 * Batch collision resolver for multiple obstacles
 * Uses iterative resolution to prevent tunneling through corners
 * @param {{x, y, radius}} player 
 * @param {{x, y, w, h}[]} obstacles 
 * @param {{x, y}} velocity 
 * @param {number} maxIterations - Max times to re-check (prevent infinite loops)
 * @returns {{finalPosition: {x, y}, remainingVelocity: {x, y}, collisionCount: number}}
 */
function resolveMultipleCollisions(player, obstacles, velocity, maxIterations = 3) {//<--(SHD) is this function called or needed?
    let currentPosition = { x: player.x, y: player.y };
    let remainingVelocity = { ...velocity };
    let collisionCount = 0;
    
    for (let iteration = 0; iteration < maxIterations; iteration++) {
        // Create temporary player at proposed position
        const testPlayer = {
            x: currentPosition.x + remainingVelocity.x,
            y: currentPosition.y + remainingVelocity.y,
            radius: player.radius
        };
        
        let deepestCollision = null;
        let deepestObstacle = null;
        let maxPenetration = 0;
        
        // Find deepest penetration
        for (const obstacle of obstacles) {
            const obsRect = createRect(obstacle.x, obstacle.y, obstacle.w, obstacle.h);
            const collision = circRectCollisionDetails(testPlayer, obsRect);
            
            if (collision.colliding && collision.penetration > maxPenetration) {
                maxPenetration = collision.penetration;
                deepestCollision = collision;
                deepestObstacle = obsRect;
            }
        }
        
        // No more collisions found
        if (!deepestCollision) {
            break;
        }
        
        collisionCount++;
        
        // Slide along the obstacle
        const tangentX = -deepestCollision.normal.y;
        const tangentY = deepestCollision.normal.x;
        const dotProduct = remainingVelocity.x * tangentX + remainingVelocity.y * tangentY;
        
        remainingVelocity.x = tangentX * dotProduct;
        remainingVelocity.y = tangentY * dotProduct;
        
        // Don't slide more than the original velocity magnitude
        const originalSpeed = getDistance(0, 0, velocity.x, velocity.y);
        const newSpeed = getDistance(0, 0, remainingVelocity.x, remainingVelocity.y);
        
        if (newSpeed > originalSpeed) {
            const scale = originalSpeed / newSpeed;
            remainingVelocity.x *= scale;
            remainingVelocity.y *= scale;
        }
    }
    
    // Update player to final resolved position
    player.x = currentPosition.x;
    player.y = currentPosition.y;
    
    return {
        finalPosition: { x: player.x, y: player.y },
        remainingVelocity: remainingVelocity,
        collisionCount: collisionCount
    };
}

// ============================================
// HELPER: Check if barrier is blocking specific direction
// ============================================

/**
 * Determines if a barrier blocks movement in a given direction
 * Useful for gate/door collision with state-based opening
 * @param {{x, y, w, h}} barrier 
 * @param {number} dx - Movement X
 * @param {number} dy - Movement Y
 * @returns {{blocked: boolean, slidePossible: boolean, sideBlocked: string}}
 */
function checkDirectionBlockade(barrier, dx, dy) {
    if (!barrier || (dx === 0 && dy === 0)) {
        return { blocked: false, slidePossible: true, sideBlocked: 'none' };
    }
    
    // Determine which side of barrier player would hit
    let sideBlocked = 'none';
    
    if (dy < 0) sideBlocked = 'top';      // Moving up
    else if (dy > 0) sideBlocked = 'bottom'; // Moving down
    else if (dx < 0) sideBlocked = 'left';  // Moving left
    else if (dx > 0) sideBlocked = 'right'; // Moving right
    
    // Check if diagonal movement can slide
    const isDiagonal = dx !== 0 && dy !== 0;
    const slidePossible = isDiagonal;  // Diagonal = can slide on one axis
    
    return {
        blocked: true,
        slidePossible: slidePossible,
        sideBlocked: sideBlocked
    };
}
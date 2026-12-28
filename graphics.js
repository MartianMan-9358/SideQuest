//graphics.js
"use strict"

// Current-room floor cache (single slot — memory stays constant regardless of room count)
let floorCanvasRegistry = null;


function getMarbleSourceX(gamePhase = GameState.phase) {
    return (gamePhase === PHASE.EXPLORATION) ? 300 : 0;
}



function verifyMarbleContext() {
    if (!lookupTablesInitialized) { initializeLookupTables(); }
    return !!(ctx && Assets && Assets.images && Assets.images.marble);
}


// --- FIRST TIME (Create Cache) ---

// Called every frame from drawScene(). Cache-hit path is a three-field compare;
// the 196-tile floor + mask are re-baked only when the active room, its seed,
// or the game phase changes (~2ms hitch on doorway/phase transitions).
function createRoomFloorCache(roomObj, gamePhase) {
    if (!roomObj) return null;

    const phase = (typeof gamePhase === 'number') ? gamePhase : GameState.phase;

    if (floorCanvasRegistry &&
        floorCanvasRegistry.roomId  === roomObj.roomId &&
        floorCanvasRegistry.seedVal === roomObj.seedVal &&
        floorCanvasRegistry.phase   === phase) {
        return floorCanvasRegistry;
    }

    const cnvs = cacheRoomFloor(roomObj.seedVal, phase, roomObj.roomId);
    cnvs.index = roomObj.index;
    floorCanvasRegistry = cnvs;   // single slot: old room canvas is dropped for GC
    return cnvs;
}

function cacheRoomFloor(seedVal, phase, roomId) {
    let floorCanvas = createOffscreenCanvas(PLAY_WIDTH, PLAY_HEIGHT);
    let floorCtx = floorCanvas.getContext('2d');

    floorCanvas.roomId  = roomId;
    floorCanvas.seedVal = seedVal;
    floorCanvas.phase   = phase;
    
    // Draw to OFFSCREEN context (not main canvas)
    drawFloorTexture(seedVal, phase, floorCtx);
    drawFloorMask(floorCtx);
    
    return floorCanvas;  // Return for storage
}

// --- EACH FRAME (Use Cache) ---
function displayCachedFloor(cachedCanvas) {
    if (!cachedCanvas || !ctx) return;
    ctx.drawImage(cachedCanvas, OFFSET_PLAY_X, OFFSET_PLAY_Y);
}

//Create and offscreen canvas
function createOffscreenCanvas(width, height) {
    if (typeof OffscreenCanvas !== 'undefined') {
        return new OffscreenCanvas(width, height);
    } else {
        
        // Fallback: detached in-memory <canvas>. An unattached canvas still renders
        // and blits fine — appending it to the DOM would leak hidden elements
        // across cache rebuilds on older browsers.
        let offScrnCanvas = document.createElement('canvas');
        offScrnCanvas.width = width;
        offScrnCanvas.height = height;
        return offScrnCanvas;
    }
}


//SpriteSheetGeneral7.png
const GENERAL_SPRITE_ATLAS = {
    // --- PLAYABLE CHARACTERS (PC) ---
    "Bayul":              { sx: 0,   sy: 0,   sw: 165, sh: 165, dw: 1,    dh: 1    },
    "Fenix":              { sx: 165, sy: 0,   sw: 165, sh: 165, dw: 1,    dh: 1    },
    "Furn":               { sx: 330, sy: 0,   sw: 165, sh: 165, dw: 1,    dh: 1    },
    "SixBit":             { sx: 495, sy: 0,   sw: 165, sh: 165, dw: 1,    dh: 1    },

    // --- ENEMY ENTIITES (NPC) ---
    "Boollusion":         { sx: 0,   sy: 165, sw: 165, sh: 165, dw: 1,    dh: 1    },
    "Crimic":             { sx: 165, sy: 165, sw: 165, sh: 165, dw: 1,    dh: 1    },
    "BlueKnight":         { sx: 330, sy: 165, sw: 165, sh: 165, dw: 1,    dh: 1    },
    "Bubble-Blight":      { sx: 495, sy: 165, sw: 165, sh: 165, dw: 1,    dh: 1    },
    "Bubble-BlightAlt1":  { sx: 660, sy: 165, sw: 165, sh: 165, dw: 1,    dh: 1    },
    "Grotesque":          { sx: 825, sy: 165, sw: 165, sh: 165, dw: 1,    dh: 1    },

    // --- CONSUMABLE LOOT ITEMS (Item) ---
    "Chicken":            { sx: 0,   sy: 330, sw: 165, sh: 165, dw: 1,    dh: 1    },
    "Ham":                { sx: 165, sy: 330, sw: 165, sh: 165, dw: 1,    dh: 1    },
    "Apple":              { sx: 330, sy: 330, sw: 165, sh: 165, dw: 1,    dh: 1    },
    "Banana":             { sx: 495, sy: 330, sw: 165, sh: 165, dw: 1,    dh: 1    },
    "Cupcake":            { sx: 660, sy: 330, sw: 165, sh: 165, dw: 1,    dh: 1    },
    "Crayons":            { sx: 825, sy: 330, sw: 165, sh: 165, dw: 1,    dh: 1    },
    "MagicWand":          { sx: 990, sy: 330, sw: 165, sh: 165, dw: 1,    dh: 1    },
    "Crate":              { sx: 0,   sy: 495, sw: 165, sh: 165, dw: 1,    dh: 1    },

    // --- ENVIRONMENT & MISC OVERLAYS (Misc) ---
    "CrateDestroyed":     { sx: 165, sy: 495, sw: 165, sh: 165, dw: 1,    dh: 1    },
    "Hole":               { sx: 330, sy: 495, sw: 165, sh: 165, dw: 1,    dh: 1    },
    "GrateCover":         { sx: 495, sy: 495, sw: 165, sh: 165, dw: 1,    dh: 1    },
    "BarrierBackground":  { sx: 660, sy: 495, sw: 165, sh: 165, dw: 1,    dh: 1    },
    "BarrierForeground":  { sx: 825, sy: 495, sw: 165, sh: 165, dw: 1,    dh: 1    },

    // --- HEALING FOUNTAIN SYSTEM (AnimateFrame / Setting) ---
    "FountainWtr0":       { sx: 0,   sy: 660, sw: 165, sh: 165, dw: 1.5,  dh: 1.5  },
    "FountainWtr1":       { sx: 165, sy: 660, sw: 165, sh: 165, dw: 1.5,  dh: 1.5  },
    "FountainWtr2":       { sx: 330, sy: 660, sw: 165, sh: 165, dw: 1.5,  dh: 1.5  },
    "FountainWtr3":       { sx: 495, sy: 660, sw: 165, sh: 165, dw: 1.5,  dh: 1.5  },
    "FountainWtr4":       { sx: 660, sy: 660, sw: 165, sh: 165, dw: 1.5,  dh: 1.5  },
    "FountainBottom":     { sx: 825, sy: 660, sw: 165, sh: 165, dw: 1.5,  dh: 1.5  },
    "FountainBase":       { sx: 990, sy: 660, sw: 165, sh: 165, dw: 1.75, dh: 1.75 },

    // --- INTERACTIVE MECHANICS & DEBUFFS (Interactive / Condition) ---
    "SwitchOFF":          { sx: 0,   sy: 825, sw: 165, sh: 165, dw: 1,    dh: 1    },
    "SwitchON":           { sx: 165, sy: 825, sw: 165, sh: 165, dw: 1,    dh: 1    },
    //"BubbleTrap":         { sx: 330, sy: 825, sw: 165, sh: 165, dw: 1,    dh: 1    },
    "BubbleTrap":         { sx: 330, sy: 825, sw: 165, sh: 165, dw: 1.25, dh: 1.25 },
    "Petrified":          { sx: 495, sy: 825, sw: 165, sh: 165, dw: 1,    dh: 1    },
    "SlimeGrey":          { sx: 660, sy: 825, sw: 165, sh: 165, dw: 1,    dh: 1    },

    // --- PLINTHS & STATUES (Setting) ---
    "PlinthSqr":          { sx: 825, sy: 825, sw: 165, sh: 165, dw: 1,    dh: 1    },
    "PlinthCir":          { sx: 990, sy: 825, sw: 165, sh: 165, dw: 1,    dh: 1    },
   
    // --- PHASE 3 BOSS ENTIITES (NPC) ---
    //(SHD) happy accident with dw and dh that gives the BBEG and minions a unique football shape.
    "BBEG":               { sx: 0,   sy: 990, sw: 165, sh: 165, dw: 1.75, dh: 1.50 },
    "Minon":              { sx: 165, sy: 990, sw: 165, sh: 165, dw: 0.75, dh: 0.50 }, 
    "colorMinionGrn":     { sx: 330, sy: 990, sw: 165, sh: 165, dw: 0.75, dh: 0.50 },
    "colorMinionMag":     { sx: 495, sy: 990, sw: 165, sh: 165, dw: 0.75, dh: 0.50 },
    "colorMinionCyn":     { sx: 660, sy: 990, sw: 165, sh: 165, dw: 0.75, dh: 0.50 },
    "colorMinionYel":     { sx: 825, sy: 990, sw: 165, sh: 165, dw: 0.75, dh: 0.50 }
};


//LocksAndKeys2ReSize.png
const LOCKS_KEYS_SPRITE_ATLAS = {
    // --- COLLECTABLE PHASE INTEGRATION KEY ARRAYS (Item) ---
    "KeyTriangleGrey":     { sheet: "keys", sx: 0,   sy: 0,   sw: 256, sh: 256, dw: 1, dh: 1 },
    "KeyDiamondGrey":      { sheet: "keys", sx: 256, sy: 0,   sw: 256, sh: 256, dw: 1, dh: 1 },
    "KeyStarGrey":         { sheet: "keys", sx: 512, sy: 0,   sw: 256, sh: 256, dw: 1, dh: 1 },
    "KeyCircleGrey":       { sheet: "keys", sx: 768, sy: 0,   sw: 256, sh: 256, dw: 1, dh: 1 },

    // --- LOCKED WALL BOUNDARY INTERACTIONS (Interactive) ---
    "LockTriangleGrey":    { sheet: "keys", sx: 0,   sy: 256, sw: 256, sh: 256, dw: 1, dh: 1 },
    "LockDiamondGrey":     { sheet: "keys", sx: 256, sy: 256, sw: 256, sh: 256, dw: 1, dh: 1 },
    "LockStarGrey":        { sheet: "keys", sx: 512, sy: 256, sw: 256, sh: 256, dw: 1, dh: 1 },
    "LockCircleGrey":      { sheet: "keys", sx: 768, sy: 256, sw: 256, sh: 256, dw: 1, dh: 1 },

    // --- UNLOCKED WALL TRANSITION HOOKS (Setting) ---
    "UnLockTriangle":  { sheet: "keys", sx: 0,   sy: 512, sw: 256, sh: 256, dw: 1, dh: 1 },
    "UnLockDiamond":   { sheet: "keys", sx: 256, sy: 512, sw: 256, sh: 256, dw: 1, dh: 1 },
    "UnLockStar":      { sheet: "keys", sx: 512, sy: 512, sw: 256, sh: 256, dw: 1, dh: 1 },
    "UnLockCircle":    { sheet: "keys", sx: 768, sy: 512, sw: 256, sh: 256, dw: 1, dh: 1 },

    // --- GLYPH CHIP ACTIVATION CHAMBER SLOTS (Setting ON) ---
    "GlyphTriangleON":     { sheet: "keys", sx: 0,   sy: 768, sw: 256, sh: 256, dw: 4, dh: 4 },
    "GlyphDiamondON":      { sheet: "keys", sx: 256, sy: 768, sw: 256, sh: 256, dw: 4, dh: 4 },
    "GlyphStarON":         { sheet: "keys", sx: 512, sy: 768, sw: 256, sh: 256, dw: 4, dh: 4 },
    "GlyphCircleON":       { sheet: "keys", sx: 768, sy: 768, sw: 256, sh: 256, dw: 4, dh: 4 },

    // --- GLYPH CHIP INACTIVE PORTAL SLOTS (Setting OFF) ---
// Change dw: 4, dh: 4 for all GlyphON and GlyphOFF entries inside globalVars.js:
    "GlyphTriangleOFF": { sheet: "keys", sx: 0,   sy: 1024, sw: 256, sh: 256, dw: 4, dh: 4 },
    "GlyphDiamondOFF":  { sheet: "keys", sx: 256, sy: 1024, sw: 256, sh: 256, dw: 4, dh: 4 },
    "GlyphStarOFF":     { sheet: "keys", sx: 512, sy: 1024, sw: 256, sh: 256, dw: 4, dh: 4 },
    "GlyphCircleOFF":   { sheet: "keys", sx: 768, sy: 1024, sw: 256, sh: 256, dw: 4, dh: 4 },

};

const SHAPES = {
    standard: [[0, 0], [14, 0], [13, 1], [1, 1], [0, 0]],
    trapezoidWithCutout: [[0, 0], [14, 0], [13, 1], [8, 1], [9, 0.25], [5, 0.25], [6, 1], [1, 1], [0, 0]],
    cutoutTrapezoid: [[5, 0.25], [9, 0.25], [8, 1], [6, 1], [5, 0.25]],
    recessedTrapezoid: [[5.5, 0.25], [8.5, 0.25], [8, 0.75], [6, 0.75], [5.5, 0.25]],
    frame: [[6, 1], [5, 0.25], [9, 0.25], [8, 1]],
    closedDoorFrame: [[6, 1], [5, 0.25], [7, 0.25], [7, 1], [7, 0.25], [9, 0.25], [8, 1]],
    handDrawnFrame: [[6, 2], [5.7, 1.69], [5.52, 1.38], [5.3, 1.06], [4.98, 0.75], [5, 0.5], [5.25, 0.58], [5.5, 0.42], [5.75, 0.42], [6, 0.56], [6.25, 0.5], [6.5, 0.48], [6.75, 0.42], [7, 0.42], [7.25, 0.44], [7.5, 0.42], [7.75, 0.5], [8, 0.5], [8.25, 0.42], [8.5, 0.47], [8.75, 0.5], [9, 0.5], [8.78, 0.81], [8.58, 1.13], [8.33, 1.44], [8.13, 1.75], [8, 2]],
    diamond: [[7, 2.5], [11.5, 7], [7, 11.5], [2.5, 7], [7, 2.5]]
    
};

const transform = {
    toBottom: (pts) => pts.map(p => [p[0], -p[1] + TILE_COUNT]),
    toLeft:   (pts) => pts.map(p => [p[1], p[0]]),
    toRight:  (pts) => pts.map(p => [-p[1] + TILE_COUNT, p[0]])
};

function getTransform(dir) {
    if (dir === DIR_S) return transform.toBottom;
    if (dir === DIR_W) return transform.toLeft;
    if (dir === DIR_E) return transform.toRight;
    return (pts) => pts; // Default North
}



// ========== HELPER FUNCTIONS ==========

/**
 * Builds a canvas path from shape points array
 * @param {Array} pts - Array of [x, y] coordinates (already transformed)
 * @param {boolean} close - Whether to close the path (for fill/clip)
 */
function buildPathFromPoints(pts, close = true) {
    ctx.beginPath();
    ctx.moveTo(txToPx(pts[0][0]), tyToPx(pts[0][1]));
    for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(txToPx(pts[i][0]), tyToPx(pts[i][1]));
    }
    if (close) ctx.closePath();
}

/**
 * Draws a texture-filled wall layer with border stroke
 * @param {Array} pts - Shape points
 * @param {string} imageSrc - Asset key
 * @param {number} sourceX - X offset in sprite sheet
 */
function drawWallTextureLayer(pts, imageSrc, sourceX) {
    buildPathFromPoints(pts, true);
    
    ctx.strokeStyle = "black";
    ctx.lineWidth = 4;
    
    ctx.save();
    ctx.clip();
    ctx.drawImage(Assets.images[imageSrc], sourceX, 0, 300, 300, 
                  OFFSET_PLAY_X, OFFSET_PLAY_Y, PLAY_WIDTH, PLAY_HEIGHT);
    ctx.restore();
    ctx.stroke();
}

/**
 * Draws a solid color fill layer with optional border stroke
 * @param {Array} pts - Shape points
 * @param {string} fillString - CSS rgba color
 * @param {boolean} stroke - Whether to stroke border
 */
function drawFillLayer(pts, fillString, stroke = false) {
    buildPathFromPoints(pts, true);
    ctx.fillStyle = fillString;
    ctx.fill();
    
    if (stroke) {
        ctx.strokeStyle = "black";
        ctx.lineWidth = 3;
        ctx.stroke();
    }
}

/**
 * Draws a stroke-only outline layer (NO fill/clip)
 * @param {Array} pts - Shape points
 * @param {string} strokeColor - Border color
 * @param {number} lineWidth - Thickness in pixels
 */
function drawStrokeOnlyLayer(pts, strokeColor = "black", lineWidth = 3) {
    buildPathFromPoints(pts, false); // ❌ DON'T close for open frames
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
}


// ========== MAIN FUNCTION ==========

function drawStateDiamond(){
    if (!GameState.player) return;
    //(SHD) draw the state diamond (needs player state conditional parameter)
    if (GameState.player.state === 3){
        drawFloorDiamond([0,0,0,.25])
    }else if (GameState.player.state === 2){
        drawFloorDiamond([255,0,0,.25])
    }else if (GameState.player.state === 1){
        drawFloorDiamond([0,128,255,.25])
    }
}

function drawFloorDiamond(colorRGBA) {
    if (!ctx) return;

    const diamondPts = SHAPES.diamond; // No transform needed for center-aligned

    // --- LAYER: Fill Diamond ---
    let fillString = rgbaToString(colorRGBA);
    
    drawFillLayer(diamondPts, fillString, false); // stroke=false for clean fill
}

function drawRoomBarriers(barrierString){
    const tileVals = parseBarrierTiles(barrierString);

    for(let i = 0; i < tileVals.length; i++){
        let rc = flatToRC(tileVals[i], TILE_COUNT)
        let tx = rc.col, ty = rc.row
        drawSprite("BarrierBackground", tx, ty);
        drawSprite("BarrierForeground", tx, ty);
    }    
}

function drawDecorativeGrate(roomObj) {
    if (!roomObj) return;

    // 1. Single open slime grate (Hole at first slime's spawn tile, rotated GrateCover kicked aside)
    if (roomObj.slimeGrate) {
        const g = roomObj.slimeGrate;
        const holeRC = flatToRC(g.holeTile, TILE_COUNT);
        const coverRC = flatToRC(g.coverTile, TILE_COUNT);
        const rad = (g.angleDeg * Math.PI) / 180;

        drawSprite("Hole", holeRC.col, holeRC.row);
        drawSpritePx(
            Assets.images.sprites,
            "GrateCover",
            txToPx(coverRC.col),
            tyToPx(coverRC.row),
            1, 1,
            { rotation: rad }
        );
        return;
    }

    // 2. Closed decorative grate for standard non-slime rooms
    if (!roomObj.hasDecorativeGrate) return;

    const prng = new SeededRandom(roomObj.seedVal);
    const tileIdx = prng.choice(DECORATIVE_GRATE_TILES);
    const rc = flatToRC(tileIdx, TILE_COUNT);

    drawSprite("Hole", rc.col, rc.row);
    drawSprite("GrateCover", rc.col, rc.row);
}





function drawPlainWall(dirNESW, gamePhase){
    if (!verifyMarbleContext()) return;
    let sourceX = getMarbleSourceX(gamePhase);

    const transformer = getTransform(dirNESW);

    const wallPts = transformer(SHAPES.standard);

    drawWallTextureLayer(wallPts, 'marble', sourceX);
}

function drawPlainOpening(dirNESW, gamePhase){
    if (!verifyMarbleContext()) return;
    let sourceX = getMarbleSourceX(gamePhase);

    const transformer = getTransform(dirNESW);

    const wallPts = transformer(SHAPES.trapezoidWithCutout);

    drawWallTextureLayer(wallPts, 'marble', sourceX);
}

function drawOpenGate(dirNESW, gamePhase, colorRGBA, hasSpectralFrame = false) {
    if (!verifyMarbleContext()) return;

     ctx.save();
    
    let sourceX = getMarbleSourceX(gamePhase);
    
    const transformer = getTransform(dirNESW);
    const wallPts = transformer(SHAPES.trapezoidWithCutout);
    const coverPts = transformer(SHAPES.recessedTrapezoid);
    const framePts = transformer(SHAPES.frame);
    
    // ALWAYS DRAW LAYER 1: Wall (Marble Texture remains visible in all modes)
    drawWallTextureLayer(wallPts, 'marble', sourceX);

    //ALWAYS DRAW LAYER 2: Cover (Solid Color forcefield overlay)
    let fillString = rgbaToString(colorRGBA);
    
    drawFillLayer(coverPts, fillString);

    // LAYER 3: Choose between a flat black frame line or a pulsing energy shield
    /*
    if (hasSpectralFrame) {
        // Unpacks your array input or matches hex markers cleanly
        let isRedGate = colorRGBA === 255 || (Array.isArray(colorRGBA) && colorRGBA[0] === 255);
        let baseColor = isRedGate ? "#ff0000" : "#0055ff";
        let glowColor = isRedGate ? "#ff3333" : "#00ffff";
        
        // Draws your flickering neon overlay squarely on top of the door frame
        drawSpectralFrame(framePts, baseColor, glowColor);
    } else {
        // Fallback: standard solid black outline pass
        drawStrokeOnlyLayer(framePts, "black", 3);
    }
    */
    // LAYER 3: Choose between a flat black frame line or a pulsing energy shield
    if (hasSpectralFrame) {
        // Default Blue values
        let baseColor = "#0055ff";
        let glowColor = "#00ffff";

        // ✅ Streamlined Color Preset Extractor (100% Safari-Safe)
        if (Array.isArray(colorRGBA)) {
            if (colorRGBA[0] === 255 && colorRGBA[1] === 200) {
                // Gallery golden portal ([255, 200, 0, 0.5]) — MUST precede red check
                baseColor = "#ffcc00";
                glowColor = "#ffe066";
            } else if (colorRGBA[0] === 255) {
                // Red Gate
                baseColor = "#ff0000";
                glowColor = "#ff3333";
            } else if (colorRGBA[1] === 220) {
                // BBEG Green Gate ([0, 220, 100, 0.5])
                baseColor = "#00cc44"; // Dense emerald filament hot core
                glowColor = "#00ff66"; // Pulsing radioactive neon outer glow radius
            }
        } else if (colorRGBA === 255) {
            // Fallback primitive check for Red
            baseColor = "#ff0000";
            glowColor = "#ff3333";
        }
        
        // Draws your flickering neon overlay squarely on top of the door frame
        drawSpectralFrame(framePts, baseColor, glowColor);
    } else {
        // Fallback: standard solid black outline pass
        drawStrokeOnlyLayer(framePts, "black", 3);
    }
    ctx.restore();
}


function drawClosedGate(dirNESW, gamePhase, colorRGBA) {
    if (!verifyMarbleContext()) return;
    let sourceX = getMarbleSourceX(gamePhase)  
    
    const transformer = getTransform(dirNESW);

    const wallPts = transformer(SHAPES.standard);
    const coverPts = transformer(SHAPES.cutoutTrapezoid);
    const framePts = transformer(SHAPES.closedDoorFrame);

    // --- LAYER 1: Wall (Marble Texture) ---
    drawWallTextureLayer(wallPts, 'marble', sourceX);

    // --- LAYER 2: Cover (Solid Color) ---
    let fillString = rgbaToString(colorRGBA);
    drawFillLayer(coverPts, fillString);

    // --- LAYER 3: Frame (Outline) ---
    drawStrokeOnlyLayer(framePts, "black", 3);
}

//====================================
// DRAW BARRIERS
//====================================

/**
 * Draws a sprite from GENERAL_SPRITE_ATLAS
 * @param {string} atlasName - Key from GENERAL_SPRITE_ATLAS
 * @param {number} tx - Target tile X position
 * @param {number} ty - Target tile Y position
 * @param {CanvasRenderingContext2D} targetCtx - Context to draw to
 */
function drawSprite(atlasName, tx, ty, targetCtx = null) {
    let renderCtx = targetCtx || ctx;
    
    if (!renderCtx || !Assets || !Assets.images || !Assets.images.sprites) return;
    
    const spriteInfo = GENERAL_SPRITE_ATLAS[atlasName];
    if (!spriteInfo) {
        console.warn(`Sprite "${atlasName}" not found in atlas`);
        return;
    }

    // Source rectangle (pixels)
    const srcX = spriteInfo.sx;
    const srcY = spriteInfo.sy;
    const srcW = spriteInfo.sw;
    const srcH = spriteInfo.sh;

    // Destination size (tiles → pixels)
    const dstW = spriteInfo.dw * TILE_SIZE;
    const dstH = spriteInfo.dh * TILE_SIZE;

    // Destination position - USE YOUR HELPERS! ✅
    const dstX = txToPx(tx);
    const dstY = tyToPx(ty);

    // Draw!
    renderCtx.drawImage(
        Assets.images.sprites,
        srcX, srcY, srcW, srcH,
        dstX, dstY, dstW, dstH
    );
}





//====================================
// BOTTOM LAYER - MASK AND FLOOR TILES
//====================================
function drawFloorMask(targetCtx = null) {
    let renderCtx = targetCtx || ctx;
   
    // 🔧 DETECT: Am I drawing to offscreen or main canvas?
    let isOffscreen = targetCtx !== null && targetCtx !== ctx;
    let baseOffsetX = isOffscreen ? 0 : OFFSET_PLAY_X;
    let baseOffsetY = isOffscreen ? 0 : OFFSET_PLAY_Y;
    
    renderCtx.save();
    renderCtx.beginPath();
    
    let startX = baseOffsetX
    let startY = baseOffsetY
    let roomSize = PLAY_WIDTH;

    // Step A: Trace full outer cover boundary box
   renderCtx.moveTo(startX, startY);
   renderCtx.lineTo(startX + roomSize, startY);
   renderCtx.lineTo(startX + roomSize, startY + roomSize);
   renderCtx.lineTo(startX, startY + roomSize);
   renderCtx.closePath();

    // Step B: Trace inner aperture opening matching your 20 explicit layout metrics
    const holePoints = [
        [6, 0.5], [8, 0.5], [8, 1], [13, 1], [13, 6], [13.5, 6], [13.5, 8],
        [13, 8], [13, 13], [8, 13], [8, 13.5], [6, 13.5], [6, 13], [1, 13], 
        [1, 8], [0.5, 8], [0.5, 6], [1, 6], [1, 1], [6, 1]
    ];

   renderCtx.moveTo(startX + (holePoints[0][0] * TILE_SIZE), startY + (holePoints[0][1] * TILE_SIZE));
    for (let i = 1; i < holePoints.length; i++) {
       renderCtx.lineTo(startX + (holePoints[i][0] * TILE_SIZE), startY + (holePoints[i][1] * TILE_SIZE));
    }
   renderCtx.closePath();

   renderCtx.fillStyle = "black";
   renderCtx.fill("evenodd");
   renderCtx.restore();
}


function drawFloorTexture(seedVal, gamePhase = 1, targetCtx = null) {
    let renderCtx = targetCtx || ctx;
    
    if (!renderCtx) return;

    // 🔧 DETECT: Am I drawing to offscreen or main canvas?
    let isOffscreen = targetCtx !== null && targetCtx !== ctx;
    let baseOffsetX = isOffscreen ? 0 : OFFSET_PLAY_X;
    let baseOffsetY = isOffscreen ? 0 : OFFSET_PLAY_Y;
    
    let stoneImg = (typeof Assets !== 'undefined' && Assets.images) ? Assets.images.stone : null;
    
    if (!stoneImg) {
        renderCtx.fillStyle = "#222222";
        renderCtx.fillRect(baseOffsetX, baseOffsetY, PLAY_WIDTH, PLAY_HEIGHT);
        return;
    }

    //let baseSourceX = (typeof gamePhase !== 'undefined' && gamePhase === 1) ? 300 : 0;
    let baseSourceX = (gamePhase === PHASE.EXPLORATION) ? 300 : 0;
    const srcTileSize = 75; 

    let roomSeed = seedVal || 0xDEADC0DE;
    let prngObj = new SeededRandom(roomSeed);

    for (let ty = 0; ty < TILE_COUNT; ty++) {
        for (let tx = 0; tx < TILE_COUNT; tx++) {
            let randTileChoice = prngObj.next();
            let randOrientation = prngObj.next();

            let sheetCol = Math.floor(randTileChoice * 4);
            let sheetRow = Math.floor((randTileChoice * 16) % 4);
            let finalSrcX = baseSourceX + (sheetCol * srcTileSize);
            let finalSrcY = sheetRow * srcTileSize;

            let rotationAngle = Math.floor(randOrientation * 4) * (Math.PI / 2);
            let flipHorizontal = (randOrientation * 8 % 2) >= 1 ? -1 : 1;
            let flipVertical = (randOrientation * 16 % 2) >= 1 ? -1 : 1;

            //const tileCenter = getTileCenterPx(tx, ty);
            let tileCenterX = baseOffsetX + (tx * TILE_SIZE) + (TILE_SIZE / 2);
            let tileCenterY = baseOffsetY + (ty * TILE_SIZE) + (TILE_SIZE / 2);
            renderCtx.save();
            renderCtx.translate(tileCenterX, tileCenterY);
            renderCtx.rotate(rotationAngle);
            renderCtx.scale(flipHorizontal, flipVertical);

            renderCtx.drawImage(
                stoneImg,
                finalSrcX, finalSrcY, srcTileSize, srcTileSize,
                -TILE_SIZE / 2, -TILE_SIZE / 2, TILE_SIZE, TILE_SIZE
            );

            renderCtx.restore();
        }
    }
}


function drawSpectralFrame(pts, baseColor, glowColor) {
    if (!ctx || !pts || pts.length === 0) return;

    // Smoothly calculate the pulse radius size over time using our engine clock anchor
    const pulse = (Math.sin(gameTime * 4.0) * 8) + 12; // Adjusted multipliers for a cleaner breathing cycle
    const flicker = Math.random() > 0.97 ? 0.3 : 1.0;  // High-frequency voltage flicker emulation pass

    ctx.save();
    
    // Set line smoothing joints
    ctx.lineJoin = "round";
    ctx.lineCap = "round";

    // Trace the structural 2.5D gate frame geometry path exactly ONCE
    ctx.beginPath();
    ctx.moveTo(txToPx(pts[0][0]), tyToPx(pts[0][1]));
    for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(txToPx(pts[i][0]), tyToPx(pts[i][1]));
    }

    // ==========================================================================
    // PASS 1: AMBIENT OUTER NEON VOLTAGE BLUR (Lighter Blend Mode)
    // ==========================================================================
    ctx.globalCompositeOperation = "lighter";
    ctx.shadowBlur = pulse * 2.5;
    ctx.shadowColor = glowColor;
    ctx.strokeStyle = glowColor;
    ctx.lineWidth = 16;
    ctx.globalAlpha = 0.4 * flicker;
    ctx.stroke();

    // ==========================================================================
    // PASS 2: CONCENTRATED MID-ENERGY GLOW FILAMENT
    // ==========================================================================
    ctx.shadowBlur = pulse * 1.2;
    ctx.lineWidth = 8;
    ctx.globalAlpha = 0.7 * flicker;
    ctx.stroke();

    // ==========================================================================
    // PASS 3: SOLID HOT FILAMENT CORE (Source-Over Solid Color)
    // ==========================================================================
    ctx.globalCompositeOperation = "source-over";
    ctx.shadowBlur = 4;
    ctx.shadowColor = "#ffffff"; // White filament center hot core
    ctx.strokeStyle = baseColor;
    ctx.lineWidth = 3;
    ctx.globalAlpha = 1.0;
    ctx.stroke();

    ctx.restore();
}


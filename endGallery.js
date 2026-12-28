// endGallery.js — PHASE 4: The Gallery & Credits
"use strict";

// =====================
// CONFIG
// =====================
const GALLERY_PUZZLE_STRING =
    'W05H03[005](099)s05-3g09-3:3CFCFCFCF0FFFFFFFFFF0FCFCFCFC3';

// Frames every grid room (rows 3–10 / cols 3–10), leaving the interior free
// for the 4x4-tile portrait (corner tiles 75 and 120).
const GALLERY_ROOM_BARRIERS =
    "2D_2E_2F_30_31_32_33_34_3B_42_49_50_57_5E_65_6C_73_7A_81_88_8F_90_91_92_93_94_95_96";

const GALLERY_EXIT_NAME         = 'Exit';
const GALLERY_TRANSITION_DELAY_MS = 3500;   // spec: 2s after BBEG death animation
const GALLERY_EXIT_DOOR_COLOR   = [255, 200, 0, 0.5];

const GALLERY_ART_SIZE_PX       = 4 * TILE_SIZE;   // portrait corners: tiles 75 → 120
const GALLERY_ART_TX            = 5;
const GALLERY_ART_TY            = 5;

const GALLERY_CREDITS_SPEED     = 28;    // px per second, bottom → top
const GALLERY_CREDITS_LINE_H    = 16;
const GALLERY_CREDITS_HOLD_SEC  = 4;     // pause at the end before looping

// GallerySmall.png atlas (from Gallery Documentation)
const GALLERY_SPRITE_ATLAS = {
    Furn_Portrait:   { sx: 0,   sy: 0,   sw: 198, sh: 198, dw: 5, dh: 5 },
    Bayul_Portrait:  { sx: 0,   sy: 198, sw: 198, sh: 198, dw: 5, dh: 5 },
    Six_Portrait:    { sx: 0,   sy: 396, sw: 198, sh: 198, dw: 5, dh: 5 },
    Berret:          { sx: 198, sy: 0,   sw: 198, sh: 198, dw: 5, dh: 5 },
    Cappy:           { sx: 198, sy: 198, sw: 198, sh: 198, dw: 5, dh: 5 },
    Tad_dood:        { sx: 198, sy: 396, sw: 198, sh: 198, dw: 5, dh: 5 },
    Mermaid1:        { sx: 396, sy: 0,   sw: 198, sh: 198, dw: 5, dh: 5 },
    EleSpirit:       { sx: 396, sy: 198, sw: 198, sh: 198, dw: 5, dh: 5 },
    Mermaid2:        { sx: 396, sy: 396, sw: 198, sh: 198, dw: 5, dh: 5 },
    CompOrg:         { sx: 594, sy: 0,   sw: 198, sh: 198, dw: 5, dh: 5 },
    BBQ_heat:        { sx: 594, sy: 198, sw: 198, sh: 198, dw: 5, dh: 5 },
    BnnyWtrClr:      { sx: 594, sy: 396, sw: 198, sh: 198, dw: 5, dh: 5 },
    Scuttles:        { sx: 792, sy: 0,   sw: 198, sh: 198, dw: 5, dh: 5 },
    Disclaimer:      { sx: 792, sy: 198, sw: 198, sh: 198, dw: 5, dh: 5 },
    MySig:           { sx: 2846, sy: 1188, sw: 426, sh: 102, dw: 2.1, dh: 0.5 },
    TadCookie:       { sx: 792, sy: 396, sw: 198, sh: 198, dw: 5, dh: 5 }
};

// One artwork per grid room, keyed by node.index (0–14).
// Entrance (15) and Exit (16) get none.
const GALLERY_ROOM_IMAGES = {
    0: 'Furn_Portrait',  1: 'Mermaid1',  2: 'Berret',    3: 'CompOrg',
    4: 'Scuttles',       5: 'Disclaimer',6: 'Bayul_Portrait', 7: 'Cappy',
    8: 'EleSpirit',      9: 'BBQ_heat', 10: 'Six_Portrait', 11: 'Tad_dood',
    12: 'Mermaid2',     13: 'BnnyWtrClr', 14: 'TadCookie'
};

// =====================
// CREDITS TEXT (pre-wrapped, ≤ ~49 chars per line for the 352px panel)
// =====================
const GALLERY_CREDITS_LINES = [
    
    "SIDEQUEST MULTIPLAYER",
    "",
    "Created, Designed & Programmed by",
    "S.H.D.",
    "",
    "Game Art, Sprites & Visual Effects",
    "S.H.D.",
    "",
    "Audio Editing & Sound Design",
    "S.H.D.",
    "",

    "ORIGINAL GAME ART & CODE",
    "Copyright (c) 2026 S.H.D. All Rights Reserved.",
    "",
    "All original sprites, UI, and game assets",
    "(SpriteSheetGeneral7.png, LocksAndKeys2ReSize.png)",
    "are the exclusive property of S.H.D. and may NOT",
    "be copied, redistributed, modified, or used",
    "for AI training without written permission.",
    "",

    "GALLERY ARTWORK",
    "(All Rights Reserved - Anonymous Contributors)",

    "",
    "The gallery portraits in GallerySmall.png",
    "were created exclusively for this project by",
    "private contributing artists who wish to remain",
    "anonymous. All rights are reserved by the",
    "respective artists - these images may NOT be",
    "copied, redistributed, modified, or used for",
    "AI training.",
    "",
    "GRAPHICS",
    "",
    "Stone & Marble Textures by PamNawi",
    "(Pamela de Assis Beltrani)",
    "opengameart.org/users/pamnawi",
    "",
    "SOUNDS",
    "",
    "\"Laser Shot\" by Mobeyee Sounds (mobeyee.com)",
    "CC BY 4.0 (modified)",
    "opengameart.org/content/laser-shot-0",
    "creativecommons.org/licenses/by/4.0/",
    "",
    "\"Stone Door\" by bonebrah - CC0",
    "opengameart.org/content/stone-door",
    "",
    "\"Moving Boulder\" by themightyglider - CC0",
    "opengameart.org/content/moving-boulder",
    "",
    "\"Slime ultimate the best\" by RandomUser - CC0",
    "opengameart.org/content/",
    "    slime-ultimate-the-best",
    "",
    "\"Space Creature SFX Pack\" by Vinrax",
    "CC BY 3.0 (modified)",
    "opengameart.org/content/",
    "    space-creature-sfx-pack",
    "creativecommons.org/licenses/by/3.0/",
    "",
    "\"75 CC0 breaking / falling / hit sfx\"",
    "by rubberduck - CC0",
    "opengameart.org/content/",
    "    75-cc0-breaking-falling-hit-sfx",
    "",
    "\"8bit Menu Highlight\" by Fupi - CC0",
    "opengameart.org/content/8bit-menu-highlight",
    "",
    "\"Door Open, Door Close Set\" by qubodup - CC0",
    "opengameart.org/content/door-open-door-close-set",
    "",
    "Sounds by Michel Baradari (apollo-music.de)",
    "Licensed under CC BY 3.0",
    "creativecommons.org/licenses/by/3.0/",
    "opengameart.org/content/4-projectile-launches",
    "",
    "\"Swishes Sound Pack\" by artisticdude - CC0",
    "opengameart.org/content/swishes-sound-pack",
    "",
    "\"Various Sound Effects\" by laleksic",
    "CC0 (modified)",
    "opengameart.org/content/various-sound-effects",
    "",
    "MUSIC",

    "",
    "\"Crystal Cavern\" by Joseph Gilbert / Kistol",
    "Licensed under CC BY 3.0",
    "creativecommons.org/licenses/by/3.0/",
    "opengameart.org/content/crystal-cavern",
    "",
    "TOOLS",

    "",
    "Audio Editing: Audacity (audacityteam.org)",
    "",
    "AI tools were used in the making of this project:",
    "Lumo by Proton (lumo.proton.me)",
    "Google AI (google.com/ai)",
    "",
    "Thanks for playing."
];

// =====================
// MODULE STATE
// =====================
let galleryTransitionTimer  = null;
let galleryCreditsScrollY   = 0;
let galleryBgmAudio         = null;

function startGalleryMusic() {
    if (galleryBgmAudio) return;
    if (typeof Assets === 'undefined' || !Assets.sounds || !Assets.sounds.CrystalCavern) return;
    galleryBgmAudio = Assets.sounds.CrystalCavern.cloneNode(true);
    galleryBgmAudio.loop = true;
    galleryBgmAudio.volume = 0.35;
    galleryBgmAudio.play().catch(() => { galleryBgmAudio = null; });
}


function stopGalleryMusic() {
    if (!galleryBgmAudio) return;
    galleryBgmAudio.pause();
    galleryBgmAudio.currentTime = 0;
    galleryBgmAudio = null;
}

function syncGalleryMusicPause() {
    if (!galleryBgmAudio) return;
    if (GameState.isGlobalPaused) {
        if (!galleryBgmAudio.paused) galleryBgmAudio.pause();
    } else if (galleryBgmAudio.paused) {
        galleryBgmAudio.play().catch(() => {});
    }
}


// =====================
// PUZZLE / GRAPH CONSTRUCTION
// =====================

/**
 * Builds the Gallery graph. parsePuzzleString() appends Entrance + Glyph +
 * BBEG; the Gallery spec has NO Glyph and NO BBEG room, so we re-use the
 * parsed grid/meta but append our own Exit node instead of those two.
 *
 * Result: 15 grid rooms + Entrance (index 15) + Exit (index 16) = 17 nodes.
 *   - Entrance attaches West of room 5  (byteVal 0x03: opens East)
 *   - Exit attaches East of room 9      (byteVal 0xC3: N=3 golden portal, W=3 link)
 */
function buildGalleryGraph() {
    const parsed = parsePuzzleString(GALLERY_PUZZLE_STRING);
    const graph = parsed.grid.slice();   // copy: connectEdgeNode mutates the array

    appendEntranceNode(graph, parsed.start.index, parsed.width, parsed.height);

    connectEdgeNode(graph, parsed.goal.index, parsed.width, parsed.height,
        GALLERY_EXIT_NAME,
        (gateVal, edgeDir, oppDir) =>
            base4Vals[oppDir] * gateVal + base4Vals[DIR_N] * 3);

    parsed.fullGraph = graph;
    return parsed;
}

function isGalleryExitRoom(roomId) {
    return roomId === GALLERY_EXIT_NAME;
}

// =====================
// WORLD BUILDING
// =====================

/**
 * Builds all 17 gallery rooms. Deterministic, so host and guests produce
 * identical graphs without any network traffic.
 */
function buildGalleryRooms() {
    const pzl = GameState.galleryPuzzle || (GameState.galleryPuzzle = buildGalleryGraph());
    const rooms = [];

    for (let i = 0; i < pzl.fullGraph.length; i++) {
        const node = pzl.fullGraph[i];
        const roomObj = new Room(node, PHASE.GALLERY);   // PHASE 4 keeps raw gate values
        roomObj.hasDecorativeGrate = false;

        roomObj.barrier_string = (node.index <= 14) ? GALLERY_ROOM_BARRIERS : "";
        roomObj.setBarriers();

        roomObj.colliders   = assembleStaticColliders(roomObj, PHASE.GALLERY);
        roomObj.interactors = assembleStaticInteractors(roomObj, PHASE.GALLERY);

        if (isGalleryExitRoom(roomObj.roomId)) applyGalleryExitInteractors(roomObj);

        rooms.push(roomObj);
    }

    resetGalleryCreditsScroll();   // fresh scroll every time the Gallery is rebuilt
    console.log(`[Gallery] Built ${rooms.length} rooms (15 grid + Entrance + Exit).`);
    return rooms;
}

/**
 * Marks the Exit room's north transition zone as the golden portal so other
 * systems can recognize it (state stays 3 = open, so the player can reach it).
 */
function applyGalleryExitInteractors(roomObj) {
    if (!Array.isArray(roomObj.interactors)) return;
    for (let i = 0; i < roomObj.interactors.length; i++) {
        const it = roomObj.interactors[i];
        if (it && it.type === 'transition' && it.dir === DIR_N) it.type = 'galleryExit';
    }
}

/** Called from setupPhase() via the phaseManager hook. */
function setupPhase4Gallery() {
    resetPhaseVariables();
    visitedRooms = {};                       // clear/disable the automap trace
    galleryExitTriggered = false;
    if (typeof resetGalleryCreditsScroll === 'function') resetGalleryCreditsScroll();
    if (galleryTransitionTimer !== null) {   // safety: never carry a stale timer
        clearTimeout(galleryTransitionTimer);
        galleryTransitionTimer = null;
    }
    startGalleryMusic();
}


/**
 * Repositions every player at the Gallery Entrance. Runs inside
 * processPhaseStateSwap() BEFORE rendering, so the stale Phase 3 room index
 * is gone before the first gallery frame.
 */
function repositionPlayersForGallery() {
    if (!Array.isArray(GameState.playerArr)) return;

    for (let i = 0; i < GameState.playerArr.length; i++) {
        const p = GameState.playerArr[i];
        if (!p) continue;

        const spawn = getEntranceSpawnPosition(p.uid);
        p.state   = 3;
        p.hasMap  = false;
        p.roomId  = spawn.roomId;
        p.roomIdx = spawn.roomIdx;
        p.x = spawn.x;
        p.y = spawn.y;
        if (p.velocity) { p.velocity.x = 0; p.velocity.y = 0; }

        if (typeof isLocalPlayer === 'function' && isLocalPlayer(p)) {
            GameState.currentRoomIndex = spawn.roomIdx;
        }
    }

    visitedRooms = {};
    console.log('[Gallery] Players repositioned at the Gallery Entrance.');
}

// =====================
// PHASE TRANSITION TRIGGER (host-authoritative)
// =====================

/**
 * Called from BBEG.onDeath() — HOST ONLY. Guests learn of Phase 4 through
 * the RTDB phase listener, same as every other phase change.
 */
function scheduleGalleryTransition(delayMs = GALLERY_TRANSITION_DELAY_MS) {
    if (typeof isHostClient === 'function' && !isHostClient()) return;
    if (GameState.phase !== PHASE.BOSS) return;
    if (galleryTransitionTimer !== null) return;   // idempotent

    galleryTransitionTimer = setTimeout(() => {
        galleryTransitionTimer = null;
        if (GameState.phase !== PHASE.BOSS) return;
        if (typeof initiatePhaseTransition === 'function') {
            initiatePhaseTransition(PHASE.BOSS, PHASE.GALLERY);
        }
    }, delayMs);
}

// =====================
// GOLDEN EXIT DOOR (drawn by the draw.js gate hook)
// =====================

function drawGalleryExitDoor(dirNESW) {
    if (typeof drawOpenGate === 'function') {
        drawOpenGate(dirNESW, GameState.phase, GALLERY_EXIT_DOOR_COLOR, true);
    }
    if (!ctx) return;

    // Golden spectral flame dancing in the north aperture (tiles 6–8, wall row 0)
    const t = gameTime;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 3; i++) {
        const phase = t * (5 + i) + i * 2.1;
        const fx = txToPx(7) + Math.sin(phase) * 10;
        const fy = tyToPx(0.9) - ((t * (30 + i * 8)) % 40);
        const r  = 10 + 4 * Math.sin(t * 7 + i * 1.7);

        const grd = ctx.createRadialGradient(fx, fy, 2, fx, fy, r + 8);
        grd.addColorStop(0,   'rgba(255, 240, 160, 0.85)');
        grd.addColorStop(0.5, 'rgba(255, 200, 0, 0.45)');
        grd.addColorStop(1,   'rgba(255, 160, 0, 0)');
        ctx.fillStyle = grd;
        ctx.beginPath();
        ctx.arc(fx, fy, r + 8, 0, Math.PI * 2);
        ctx.fill();
    }
    ctx.restore();
}

/**
 * Zone-intercept for engine.js: returns true (and refreshes) when the local
 * player touches the Exit room's NORTH transition zone. Runs before
 * handleRoomTransition, which would otherwise chase a null neighbor.
 */
let galleryExitTriggered = false;

function triggerGalleryExitIfHit(zone) {
    if (!zone || zone.dir !== DIR_N) return false;
    if (GameState.phase !== PHASE.GALLERY) return false;

    const roomObj = getCurrentRoom();
    if (!roomObj || !isGalleryExitRoom(roomObj.roomId)) return false;

    if (galleryExitTriggered) return true;
    galleryExitTriggered = true;

    console.log('[Gallery] Exit portal entered — soft refresh to Lobby.');
    stopGalleryMusic();
    //triggerAudioFx('doorSlam', 0.4);
    //setTimeout(() => location.reload(), 1000);   // per-player: only this client reloads
    location.reload();   // per-player: only this client reloads
    return true;
}


// =====================
// ARTWORK (drawn by the draw.js drawScene hook)
// =====================
function drawGalleryArtwork(roomObj) {
    const img = Assets && Assets.images && Assets.images.gallery;
    if (!roomObj || !ctx || !img) return;

    const idx = roomObj.index;
    if (idx < 0 || idx > 14) return;              // Entrance(15)/Exit(16): no artwork

    const spriteName = GALLERY_ROOM_IMAGES[idx];
    const spriteInfo = GALLERY_SPRITE_ATLAS[spriteName];
    if (!spriteInfo) return;

    // Scale source rect if GallerySmall.png differs from the 990x594 (5x3 @ 198px) reference
    const scaleX = img.naturalWidth / 990;
    const scaleY = img.naturalHeight / 594;
    const sx = spriteInfo.sx * scaleX;
    const sy = spriteInfo.sy * scaleY;
    const sw = spriteInfo.sw * scaleX;
    const sh = spriteInfo.sh * scaleY;

    // Black mat rectangle covering corner tiles 60 (4,4) to 135 (9,9) = 6x6 tiles
    drawRect(txToPx(4), tyToPx(4), 6 * TILE_SIZE, 6 * TILE_SIZE, { fill: "#000000" });

    // Center the dw x dh portrait inside the 6x6 frame (centered at tile 7, 7)
    const dw = spriteInfo.dw || 5;
    const dh = spriteInfo.dh || 5;
    const dstW = dw * TILE_SIZE;
    const dstH = dh * TILE_SIZE;
    const dstX = txToPx(7) - (dstW / 2);
    const dstY = tyToPx(7) - (dstH / 2);

    ctx.drawImage(img, sx, sy, sw, sh, dstX, dstY, dstW, dstH);
}


// =====================
// CREDITS PANEL (replaces the automap in the left sidebar)
// =====================

function resetGalleryCreditsScroll() {
    galleryCreditsScrollY = 0;
}

function updateGalleryCredits(dtSeconds) {
    if (GameState.phase !== PHASE.GALLERY) return;
    if (!galleryBgmAudio && !galleryExitTriggered) startGalleryMusic();
    syncGalleryMusicPause();
    if (GameState.isGlobalPaused) return;   // frozen during pause — accepted design



    galleryCreditsScrollY += GALLERY_CREDITS_SPEED * Math.max(0, dtSeconds);

    const topInfo = GALLERY_SPRITE_ATLAS.Scuttles;
    const topBlockH = topInfo ? ((topInfo.dh / 5) * TILE_SIZE + GALLERY_CREDITS_LINE_H) : 0;
    const sigInfo = GALLERY_SPRITE_ATLAS.MySig;
    const sigBlockH = sigInfo ? (sigInfo.dh * TILE_SIZE + GALLERY_CREDITS_LINE_H * 2) : 0;
    const totalTravel = OFFSET_AUTOMAP_HEIGHT + topBlockH +
        GALLERY_CREDITS_LINES.length * GALLERY_CREDITS_LINE_H + sigBlockH;


    if (galleryCreditsScrollY >
        totalTravel + GALLERY_CREDITS_HOLD_SEC * GALLERY_CREDITS_SPEED) {
        resetGalleryCreditsScroll();   // loop
    }

}

/**
 * Drawn in place of the automap. The draw.js hook calls this at the very TOP
 * of drawAutoMapOverview(), ABOVE the hasMap early-out, so clearing hasMap
 * cannot suppress the credits.
 */
function drawGalleryCreditsPanel() {
    if (!ctx) return;

    const px = OFFSET_AUTOMAP_X, py = OFFSET_AUTOMAP_Y;
    const pw = OFFSET_AUTOMAP_WIDTH, ph = OFFSET_AUTOMAP_HEIGHT;

    // Backdrop (matches HUD panel styling)
    ctx.fillStyle   = "#15151c";
    ctx.fillRect(px, py, pw, ph);
    ctx.strokeStyle = "#2a2a35";
    ctx.lineWidth   = 3;
    ctx.strokeRect(px, py, pw, ph);

    // Clip the scrolling region
    const padX = 12, padY = 16;
    ctx.save();
    ctx.beginPath();
    ctx.rect(px + padX, py + padY, pw - padX * 2, ph - padY * 2);
    ctx.clip();

    ctx.font       = "11px monospace";
    ctx.textAlign  = "center";
    ctx.fillStyle  = "#cfcfe6";

    const centerX    = px + pw / 2;
    const lineH      = GALLERY_CREDITS_LINE_H;
    const bottomY    = py + ph - padY;
    const topY       = py + padY;
    const galleryImg = Assets && Assets.images && Assets.images.gallery;

    // 1. Scuttles portrait at 1/5 scale (dw/5, dh/5 -> 64x64px) centered above title
    const topInfo = GALLERY_SPRITE_ATLAS.Scuttles;
    let topBlockH = 0;
    if (topInfo && galleryImg) {
        const topW = (topInfo.dw / 5) * TILE_SIZE;
        const topH = (topInfo.dh / 5) * TILE_SIZE;
        topBlockH = topH + lineH;
        const topImgY = (bottomY + lineH) - galleryCreditsScrollY;
        if (topImgY <= bottomY + lineH && topImgY + topH >= topY - lineH) {
            const scaleX = galleryImg.naturalWidth / 990;
            const scaleY = galleryImg.naturalHeight / 594;
            const scaledFrame = {
                sx: topInfo.sx * scaleX,
                sy: topInfo.sy * scaleY,
                sw: topInfo.sw * scaleX,
                sh: topInfo.sh * scaleY
            };
            drawSpriteCentered(galleryImg, scaledFrame, centerX, topImgY + topH / 2, topW, topH);
        }
    }

    // 2. Credit lines (with underline under "SIDEQUEST MULTIPLAYER")
    const textStartY = (bottomY + lineH) + topBlockH;
    for (let i = 0; i < GALLERY_CREDITS_LINES.length; i++) {
        const line = GALLERY_CREDITS_LINES[i];
        const y = textStartY + i * lineH - galleryCreditsScrollY;
        if (y > bottomY + lineH || y < topY - lineH) continue;   // off-screen culling
        ctx.fillText(line, centerX, y);

        if (line === "SIDEQUEST MULTIPLAYER") {
            const textW = ctx.measureText(line).width;
            ctx.strokeStyle = "#cfcfe6";
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(centerX - textW / 2, y + 3);
            ctx.lineTo(centerX + textW / 2, y + 3);
            ctx.stroke();
        }
    }

    // 3. Centered, color-inverted signature sprite below the final credit line
    const sigInfo = GALLERY_SPRITE_ATLAS.MySig;
    if (sigInfo && galleryImg && typeof getNegativeSprite === 'function') {
        const negSig = getNegativeSprite('MySig', GALLERY_SPRITE_ATLAS, galleryImg);
        if (negSig) {
            const sigW = sigInfo.dw * TILE_SIZE; // ~134px (fits comfortably in 352px panel)
            const sigH = sigInfo.dh * TILE_SIZE; // 32px
            const sigTopY = textStartY + (GALLERY_CREDITS_LINES.length + 1) * lineH - galleryCreditsScrollY;
            if (sigTopY <= bottomY + lineH && sigTopY + sigH >= topY - lineH) {
                drawSpriteCentered(negSig, null, centerX, sigTopY + sigH / 2, sigW, sigH);
            }
        }
    }

    ctx.restore();
}

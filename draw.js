//draw.js
"use strict"


// =====================
// RENDER SYSTEM
// =====================
function drawBackground() {//(SHD) - Is this function even used in the project
    // Clear entire canvas
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, CV_WIDTH, CV_HEIGHT);
}


// draw.js — Update drawUI to dock strictly inside the Right Sidebar boundary space
function drawUI() {
    const marginX = OFFSET_HUD_X + 24;

    drawRect(OFFSET_HUD_X, OFFSET_HUD_Y, HUD_WIDTH, HUD_HEIGHT, {
        fill: "#15151c",          //(SHD) make this darker
        stroke: "#2a2a35",
        lineWidth: 3
    });

    drawLabel(`PHASE INDICATOR: ${GameState.phase}`, marginX, OFFSET_HUD_Y + 40,
        { font: "bold 16px monospace", color: "#00ff00", align: "left", pixel: true });

    if (GameState.player && GameState.player.isHost) {
        const crown = String.fromCodePoint(0x0001F451);
        drawLabel(`${crown} ROLE: HOST ${crown}`, marginX, OFFSET_HUD_Y + 65,
            { font: "bold 14px monospace", color: "#ffd700", align: "left", pixel: true });
    }

    const dimOpts = { font: "14px monospace", color: "#cccccc", align: "left", pixel: true };
    drawLabel(`Active Node: ${GameState.currentRoomIndex}`, marginX, OFFSET_HUD_Y + 95, dimOpts);
    drawLabel(`Engine Clock: ${Math.floor(gameTime)}s`, marginX, OFFSET_HUD_Y + 125, dimOpts);
    drawLabel(`Frame Rate: ${fps}`, marginX, OFFSET_HUD_Y + 155, dimOpts);


    if (GameState.player) {
        const playerHp = (GameState.player.hp != null) ? GameState.player.hp : 100;
        //const playerMp = (GameState.player.mp != null) ? GameState.player.mp : 100;

        drawLabel("--- VITAL METRICS ---", marginX, OFFSET_HUD_Y + 200,
            { font: "bold 14px monospace", color: "#ffffff", align: "left", pixel: true });
        /*
        drawLabel(`COLOR STATE: [State ${GameState.player.state}]`, marginX, OFFSET_HUD_Y + 230,
            { font: "bold 14px monospace", pixel: true, align: "left",
              color: GameState.player.state === 1 ? "#0088ff" : GameState.player.state === 2 ? "#ff4444" : "#ffffff" });
        */
        // --- HEALTH BAR + WHITE TEXT INSIDE ---
        const barW = HUD_WIDTH - 48;
        const barH = 24;
        const hpBarY = OFFSET_HUD_Y + 250;
        const hpPct = clamp(playerHp / 100, 0, 1);

        drawRect(marginX, hpBarY, barW, barH, {
            fill: "#331111",
            stroke: "#ff3333",
            lineWidth: 2
        });
        if (hpPct > 0) {
            drawRect(marginX + 2, hpBarY + 2, (barW - 4) * hpPct, barH - 4, {
                fill: "#cc2222"
            });
        }
        drawLabel(`${Math.floor(playerHp)} / 100`, marginX + barW / 2, hpBarY + barH / 2,
            { font: "bold 13px monospace", color: "#ffffff", align: "center", pixel: true });

        //drawLabel(`MANA POINT: ${Math.floor(playerMp)}/100`, marginX, OFFSET_HUD_Y + 300,
        //    { font: "bold 14px monospace", color: "#3388ff", align: "left", pixel: true });

         drawLabel("MAP:", marginX, OFFSET_HUD_Y + 305,
            { font: "bold 14px monospace", color: "#ffff00", align: "left", pixel: true });
        if (GameState.player.hasMap && Assets && Assets.images && Assets.images.sprites) {
            drawSpriteCentered(Assets.images.sprites, "Crayons", marginX + 85, OFFSET_HUD_Y + 305, 48, 48);
        } else {
            drawLabel("NONE", marginX + 65, OFFSET_HUD_Y + 305, dimOpts);
        }

        // --- INVENTORY ICONS (PHASE-SPECIFIC: KEY IN PHASE 2, WAND IN PHASE 3) ---
        if (GameState.phase === PHASE.STATE_PUZZLE || GameState.phase === PHASE.BOSS) {
            drawLabel("--- INVENTORY ---", marginX, OFFSET_HUD_Y + 360,
                { font: "bold 14px monospace", color: "#ffffff", align: "left", pixel: true });

            const iconSize = 48;
            const iconCenterY = OFFSET_HUD_Y + 405;



            // Held Key Sprite (Phase 2 only)
            if (GameState.phase === PHASE.STATE_PUZZLE) {
                drawLabel("KEY:", marginX, iconCenterY,
                    { font: "bold 14px monospace", color: "#ffff00", align: "left", pixel: true });
                if (GameState.player.heldKey != null && GameState.player.heldKey.name) {
                    const rawName = GameState.player.heldKey.name;
                    const capName = rawName.charAt(0).toUpperCase() + rawName.slice(1);
                    const atlasKey = `Key${capName}Grey`;
                    const lockCfg = PHASE_2_LOCK_CONFIG[GameState.player.heldKey.lid];
                    const tintHex = (lockCfg && lockCfg.requiredState === 1) ? "#0088ff" : "#ff4444";
                    const tintedKey = getTintedSprite(atlasKey, tintHex);
                    if (tintedKey) {
                        drawSpriteCentered(tintedKey, null, marginX + 85, iconCenterY, iconSize, iconSize);
                    }
                } else {
                    drawLabel("NONE", marginX + 65, iconCenterY, dimOpts);
                }
            }

            // Magic Wand Sprite (Phase 3 only)
            if (GameState.phase === PHASE.BOSS) {
                drawLabel("WAND:", marginX, iconCenterY,
                    { font: "bold 14px monospace", color: "#00ffff", align: "left", pixel: true });
                if (GameState.player.hasWand && Assets && Assets.images && Assets.images.sprites) {
                    drawSpriteCentered(Assets.images.sprites, "MagicWand", marginX + 85, iconCenterY, iconSize, iconSize);
                } else {
                    drawLabel("NONE", marginX + 65, iconCenterY, dimOpts);
                }
            }
        }
    }
}


// Lazy-populated monochrome status sprites; bounded by nature to
// (~4 characters + "Petrified") × palette combos — no LRU cap needed.
const statusSpriteCache = new Map();

/**
 * 3-step offscreen composite: 'screen' shadow lift → 'color' monochrome tint
 * → 'destination-in' alpha re-mask. Returns a tinted copy of the atlas region.
 */
function getStatusMonochromeSprite(atlasKey, shadowHex, tintHex, atlasObj = GENERAL_SPRITE_ATLAS, img = null) {
    const info = atlasObj[atlasKey];
    if (!info) {
        console.warn(`[STATUS-TINT] Unknown atlas key "${atlasKey}"`);
        return null;
    }

    const sourceImg = img || (typeof Assets !== 'undefined' && Assets.images && Assets.images.sprites);
    if (!sourceImg) return null;

    const cacheKey = atlasKey + "_" + shadowHex + "_" + tintHex;
    if (statusSpriteCache.has(cacheKey)) return statusSpriteCache.get(cacheKey);

    const cnv = createOffscreenCanvas(info.sw, info.sh);
    const c = cnv.getContext('2d');

    // Step 1: draw sprite, then 'screen'-lift shadows
    c.globalCompositeOperation = 'source-over';
    c.drawImage(sourceImg, info.sx, info.sy, info.sw, info.sh, 0, 0, info.sw, info.sh);
    c.globalCompositeOperation = 'screen';
    c.fillStyle = shadowHex;
    c.fillRect(0, 0, info.sw, info.sh);

    // Step 2: 'color' monochrome tint (light-to-dark gradient)
    c.globalCompositeOperation = 'color';
    const grad = c.createLinearGradient(0, 0, 0, info.sh);
    grad.addColorStop(0, tintHex);
    grad.addColorStop(1, shadowHex);
    c.fillStyle = grad;
    c.fillRect(0, 0, info.sw, info.sh);

    // Step 3: restore original alpha silhouette
    c.globalCompositeOperation = 'destination-in';
    c.drawImage(sourceImg, info.sx, info.sy, info.sw, info.sh, 0, 0, info.sw, info.sh);
    c.globalCompositeOperation = 'source-over';

    statusSpriteCache.set(cacheKey, cnv);
    return cnv;
}

/**
 * Draws condition overlays for a player.
 * @param {Player} p          the player being drawn
 * @param {string} [atlasKey] the RESOLVED sprite key used by drawPlayer() —
 *   pass it through so a state-disguised ("Boollusion") peer renders as a
 *   monochrome Boollusion instead of leaking their real character sprite.
 */
function drawPlayerStatusOverlay(p, atlasKey) {
    const isPetrified = !!p.isPetrified;
    const isFrozen = !!p.isFrozen;

    if (isPetrified || isFrozen) {
        const shadowHex = isPetrified ? "#2b2b2b" : "#155c8a";
        const tintHex   = isPetrified ? "#888888" : "#48b5e8";
        // Use the caller's resolved key — an opposing-state peer stays disguised.
        const charKey   = atlasKey || p.character || "Bayul";
        const charInfo  = GENERAL_SPRITE_ATLAS[charKey];

        // 1. Character sprite redrawn as a monochrome statue/ice block
        if (charInfo) {
            const charSprite = getStatusMonochromeSprite(charKey, shadowHex, tintHex);
            if (charSprite) {
                const scale = 2 * p.radius / TILE_SIZE;
                drawSpriteCentered(charSprite, null, p.x, p.y,
                    charInfo.dw * scale * TILE_SIZE, charInfo.dh * scale * TILE_SIZE);
            }
        }

        // 2. Overlay: raw "Petrified" glyph (petrified) or the same glyph
        //    tinted with the frozen cyan gradient (frozen)
        const overlayInfo = GENERAL_SPRITE_ATLAS["Petrified"];
        if (overlayInfo) {
            const ow = overlayInfo.dw * TILE_SIZE;
            const oh = overlayInfo.dh * TILE_SIZE;
            if (isPetrified) {
                drawSpriteCentered(Assets.images.sprites, overlayInfo, p.x, p.y, ow, oh);
            } else {
                const tintedOverlay = getStatusMonochromeSprite("Petrified", shadowHex, tintHex);
                if (tintedOverlay) {
                    drawSpriteCentered(tintedOverlay, null, p.x, p.y, ow, oh);
                }
            }
        }
        // NOTE: deliberately NO return here — a live Vertigo/Exhausted slime
        // debuff must still render its overlay while petrified/frozen.
    }

    if (p.isVertigo || p.isExhausted || p.isSilenced) {
        const variant = p.isVertigo
            ? SLIME.VARIANTS.magenta
            : (p.isExhausted ? SLIME.VARIANTS.green : SLIME.VARIANTS.orange);
        const overlay = getTintedSprite("SlimeGrey", variant.tint, GENERAL_SPRITE_ATLAS, Assets.images.sprites);
        if (overlay) {
            drawSpriteCentered(overlay, null, p.x, p.y, TILE_SIZE, TILE_SIZE);
        }
    }


    if (p.isTrapped) {
        const bubbleInfo = GENERAL_SPRITE_ATLAS["BubbleTrap"];
        if (bubbleInfo) {
            drawSpriteCentered(
                Assets.images.sprites,
                bubbleInfo,
                p.x,
                p.y,
                bubbleInfo.dw * TILE_SIZE,
                bubbleInfo.dh * TILE_SIZE
            );
        }
    }
}


function drawPlayer() {
    if (!GameState.playerArr || GameState.playerArr.length === 0) return;

    const currentRoom = getCurrentRoom();
    const localRoomName = (currentRoom && currentRoom.roomId) ? currentRoom.roomId : "UnknownRoom";
    const myState = GameState.player.state; // 🌟 Capture local player's state once

    GameState.playerArr.forEach(function(p) {
        if (!p) return;
        if (p.isDying) return;

        const isMe = (p.uid === GameState.player.uid);
        
        if (!isMe && !p.active) return;
        if (!isMe && p.roomId !== localRoomName) return;


        // 🌟 STATE MASK: Only state 1 vs 2 mismatch renders as Boollusion illusion
        // State 3 (neutral) sees everyone normally
        const isIllusion = (!isMe && 
                           myState !== 3 && 
                           p.state !== 3 && 
                           p.state !== myState);

        const atlasKey = isIllusion ? "Boollusion" : (p.character || "Bayul");

        const spriteInfo = GENERAL_SPRITE_ATLAS[atlasKey];
        if (!spriteInfo) return;

        if (!isMe && p.flashTimer > 0) {
            p.flashTimer = Math.max(0, p.flashTimer - (1 / (fps || 60)));
        }

        const scale = 2 * p.radius / TILE_SIZE;
        const renderW = spriteInfo.dw * scale * TILE_SIZE;
        const renderH = spriteInfo.dh * scale * TILE_SIZE;

        const dtFrame = GameState.isGlobalPaused ? 0 : (1 / (fps || 60));
        if (p.isTrapped) {
            const spinDir = (p.velocity && p.velocity.x < 0) ? -1 : 1;
            p.trapAngle = normalizeAngle((p.trapAngle || 0) + spinDir * BUBBLE.SPIN_RATE * dtFrame);
        } else if (p.trapAngle) {
            p.trapAngle = 0;
        }

        ctx.save();
        ctx.translate(p.x, p.y);
        if (p.isTrapped) ctx.rotate(p.trapAngle);

        if (npcHitFlashActive(p)) {
            const neg = getNegativeSprite(atlasKey);
            drawSpriteCentered(neg || Assets.images.sprites, neg ? null : spriteInfo, 0, 0, renderW, renderH);
        } else {
            drawSpriteCentered(Assets.images.sprites, spriteInfo, 0, 0, renderW, renderH);
        }
        ctx.restore();

        drawPlayerStatusOverlay(p, atlasKey);


    });
}


function drawArcaneChargeEffect(cx, cy, radius, isCharging, isCharged, progress = 0.5) {
    if (!ctx || (!isCharging && !isCharged)) return;

    const t = performance.now() / 1000;
    const r = radius * CHARGE.RING_RADIUS_MULT;
    const hue = (t * 240) % 360;
    const col = `hsl(${hue}, 100%, 62%)`;
    const shieldReady = isCharging && progress >= 0.5;

    ctx.save();

    if (isCharging) {
        for (let i = 0; i < 10; i++) {
            const phase = (t * 1.6 + i * 0.1) % 1;
            const dist = r * (2.1 - phase * 1.15);
            const ang = i * (TAU / 10) + t * 1.3;
            ctx.fillStyle = col;
            ctx.globalAlpha = Math.sin(phase * Math.PI) * 0.9;
            ctx.beginPath();
            ctx.arc(cx + Math.cos(ang) * dist, cy + Math.sin(ang) * dist, 2.5, 0, TAU);
            ctx.fill();
        }

        ctx.globalAlpha = 0.85;
        ctx.strokeStyle = shieldReady ? "#00ff88" : col;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(cx, cy, r, -PIhalf, -PIhalf + TAU * clamp(progress, 0, 1));
        ctx.stroke();
    }

    if (isCharged) {
        const pulse = 1 + Math.sin(t * 10) * 0.06;
        ctx.shadowBlur = 16;
        ctx.shadowColor = col;
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(cx, cy, r * pulse, 0, TAU);
        ctx.stroke();

        for (let i = 0; i < 4; i++) {
            const a = t * 4.5 + (i * TAU) / 4;
            ctx.fillStyle = col;
            ctx.beginPath();
            ctx.arc(cx + Math.cos(a) * r * pulse, cy + Math.sin(a) * r * pulse, 4.5, 0, TAU);
            ctx.fill();
        }
    }

    ctx.restore();
}

function drawChargeIndicator() {
    if (GameState.phase === PHASE.LOBBY || transitionState !== "none") return;
    if (!GameState.playerArr || GameState.playerArr.length === 0) return;

    const currentRoom = getCurrentRoom();
    const localRoomName = (currentRoom && currentRoom.roomId) ? currentRoom.roomId : "UnknownRoom";

    for (let i = 0; i < GameState.playerArr.length; i++) {
        const p = GameState.playerArr[i];
        if (!p) continue;
        const isMe = (p.uid === GameState.player.uid);
        if (!isMe && (!p.active || p.roomId !== localRoomName)) continue;

        if (p.isCharging || p.isCharged) {
            const prog = isMe ? (p.chargeProgress || 0) : 0.65;
            drawArcaneChargeEffect(p.x, p.y, p.radius, p.isCharging, p.isCharged, prog);
        }
    }
}


//(SHD) - Need to take into account turret style NPCs that are reanderd over the walls
function drawRoomNPCs(roomObj, layer = null) {
    if (!roomObj || !roomObj.NPCs) return;
    for (let i = 0; i < roomObj.NPCs.length; i++) {
        const npc = roomObj.NPCs[i];
        if (!npc || !npc.draw) continue;
        if (layer && typeof npc.getRenderLayer === 'function' && npc.getRenderLayer() !== layer) {
            continue;
        }
        npc.draw();
    }
}




const PHASE_FLOOR_PASSES = {
    [PHASE.EXPLORATION]: (roomObj) => {
        drawRoomCrates(roomObj);
        drawPhase1Buttons(roomObj);
        drawPhase1MapGrates(roomObj);
    },
    [PHASE.STATE_PUZZLE]: (roomObj) => {
        drawRoomCrates(roomObj);
        drawPhase2Keys(roomObj);
    }
};



const PHASE_WALL_PASSES = {
    [PHASE.EXPLORATION]: (roomObj) => {
        drawPhase1Switches(roomObj);
    },
    [PHASE.STATE_PUZZLE]: (roomObj) => {
        drawPhase2Locks(roomObj);
    },
    [PHASE.BOSS]: (roomObj) => {
        drawPhase3BBEGSwitches(roomObj);
    }
};

function drawScene() {
    drawBackground();

    if (GameState.phase === PHASE.LOBBY) {
        drawLobbyScreen();
        drawTransitionOverlay();
        return;
    }

    const gamePhase = GameState.phase;
    const roomObj = getCurrentRoom();
    if (!roomObj) return;

    // 1. Floor & static room geometry (baked once per room/phase, blitted each frame)
    const floorCache = createRoomFloorCache(roomObj, gamePhase);
    if (floorCache) {
        displayCachedFloor(floorCache);
    } else {
        drawFloorTexture(roomObj.seedVal, gamePhase);
        drawFloorMask();
    }
    
    drawStateDiamond();
    drawDecorativeGrate(roomObj);
    drawRoomBarriers(roomObj.barrier_string);
    if (GameState.phase === PHASE.GALLERY && typeof drawGalleryArtwork === 'function') {
        drawGalleryArtwork(roomObj);
    }


    // 2. Floor-level interactors & phase floor pass
    drawRoomFountains(roomObj);
    drawGlyphs();
    if (PHASE_FLOOR_PASSES[gamePhase]) {
        PHASE_FLOOR_PASSES[gamePhase](roomObj);
    }
    drawRoomNPCs(roomObj, 'floor');
    drawPickups(roomObj);

    // 3. Actors & charge indicators
    // 3. Actors & charge indicators
    drawPlayer();
    if (roomObj.bbegShield && typeof roomObj.bbegShield.draw === 'function') {
        roomObj.bbegShield.draw();
    }
    drawRoomNPCs(roomObj, 'actor');
    drawChargeIndicator();



    // 4. Walls, combat entities & phase wall pass
    drawRoomWalls();
    drawRoomNPCs(roomObj, 'wall');
    drawDeathFX(roomObj);
    drawProjectiles(roomObj);
    drawShields(roomObj);

    if (PHASE_WALL_PASSES[gamePhase]) {
        PHASE_WALL_PASSES[gamePhase](roomObj);
    }

    // 5. Overlays & HUD
    drawBlindnessOverlay();
    drawPauseOverlay();
    drawTransitionOverlay();
    drawAutoMapOverview();
    drawUI();
}






/**
 * 4.2: Checks whether a room wall direction borders the BBEG boss arena.
 */
function isGateFacingBBEG(roomObj, dir) {
    const neighborIdx = roomObj.neighbors[dir];
    if (neighborIdx === null || !GameState.roomObjArr[neighborIdx]) return false;

    const targetRoomName = GameState.roomObjArr[neighborIdx].roomId;
    return isBBEGRoom(roomObj.roomId) || isBBEGRoom(targetRoomName);
}

const GATE_RENDERERS = {
    0: (dir, gamePhase) => drawPlainWall(dir, gamePhase),
    1: (dir, gamePhase, isOpen) => isOpen
        ? drawOpenGate(dir, gamePhase, [0, 128, 255, 0.5], true)
        : drawClosedGate(dir, gamePhase, [0, 128, 255, 0.5]),
    2: (dir, gamePhase, isOpen) => isOpen
        ? drawOpenGate(dir, gamePhase, [255, 0, 0, 0.5], true)
        : drawClosedGate(dir, gamePhase, [255, 0, 0, 0.5]),
    3: (dir, gamePhase) => drawPlainOpening(dir, gamePhase)
};

function drawRoomWalls() {
    const roomObj = getCurrentRoom();
    if (!roomObj || !GameState.player) return;

    const playerState = GameState.player.state;
    const gamePhase = GameState.phase;
    const gates = roomObj.gates;
    const gateDirs = [DIR_N, DIR_E, DIR_S, DIR_W];

    const greenDoorColor = [0, 220, 100, 0.5];
    const isBossGateSealed = (gamePhase < PHASE.BOSS);

    for (let i = 0; i < gateDirs.length; i++) {
        const dir = gateDirs[i];

        if (GameState.phase === PHASE.GALLERY && typeof drawGalleryExitDoor === 'function' &&
            dir === DIR_N && typeof isGalleryExitRoom === 'function' &&
            isGalleryExitRoom(roomObj.roomId)) {
            drawGalleryExitDoor(dir);
            continue;
        }

        // Scenario A: BBEG Boss Portal overrides
        if (isGateFacingBBEG(roomObj, dir)) {
            if (isBossGateSealed) {
                drawClosedGate(dir, gamePhase, greenDoorColor);
            } else {
                drawOpenGate(dir, gamePhase, greenDoorColor, true);
            }
            continue;
        }

        // Scenario B: Standard color-state gate pipeline
        const gateState = gates[dir];

        // Phase 1 interior walls render as closed doors
        if (gamePhase === PHASE.EXPLORATION && gateState === 0 && roomObj.neighbors[dir] !== null) {
            drawClosedGate(dir, gamePhase, [60, 60, 70, 0.85]);
            continue;
        }

        const isOpen = canPlayerPass(roomObj, dir, playerState);
        const renderFn = GATE_RENDERERS[gateState];
        if (renderFn) {
            renderFn(dir, gamePhase, isOpen);
        }

    }
}

function drawPhase1Switches(roomObj) {
    if (GameState.phase !== 1) return;

    forEachInteractor(roomObj, 'switch', function(int) {
        const config = PHASE_1_SWITCH_CONFIG[int.sid];

        const atlasName = isSwitchOn(int.sid) ? "SwitchON" : "SwitchOFF";
        const angle = dirToAngle(config.direction); // 0, 0.5*Pi, Pi, 1.5*Pi

        // ==========================================
        // 1. RENDER ROTATED SWITCH SPRITE (SWS)
        // ==========================================
        const swsRC = flatToRC(config.sws, TILE_COUNT);
        const swsCenter = getTileCenterPx(swsRC.col, swsRC.row);
        
        drawSpritePx(Assets.images.sprites, atlasName,
            swsCenter.x - TILE_SIZE / 2, swsCenter.y - TILE_SIZE / 2,
            1, 1, { rotation: angle });

        // ==========================================
        // 2. RENDER ROTATED LIGHT PANEL (ALL 4 OVALS)
        // ==========================================
        const swlRC = flatToRC(config.swl, TILE_COUNT);
        const swlCenter = getTileCenterPx(swlRC.col, swlRC.row);
        
        for (let ovalSid = 1; ovalSid <= 4; ovalSid++) {
            let offsetX = 0, offsetY = 0;
            if (ovalSid === 1) { offsetX = -14; offsetY = -12; }
            if (ovalSid === 2) { offsetX = 14;  offsetY = -12; }
            if (ovalSid === 3) { offsetX = -14; offsetY = 12;  }
            if (ovalSid === 4) { offsetX = 14;  offsetY = 12;  }
        
            const rotated = rotatePoint(offsetX, offsetY, 0, 0, angle);
            const isSwitchActive = isSwitchOn(ovalSid);
        
            drawEllipse(swlCenter.x + rotated.x, swlCenter.y + rotated.y, 12, 8, angle, {
                fill: isSwitchActive ? "#00ff00" : "#ff0000",
                stroke: "#000000",
                lineWidth: 1.5
            });
        }
    });
}



// draw.js — Universal tinting system with auto-detection and cache management
const tintCache = new Map();
const MAX_CACHE_SIZE = 64;

function getTintedSprite(atlasKey, hexColor, atlasObj = LOCKS_KEYS_SPRITE_ATLAS, img = null) {
    // 1. Validate BEFORE touching the cache — invalid keys must not evict valid entries
    const info = atlasObj[atlasKey];
    if (!info) {
        console.warn(`[TINT] Unknown atlas key "${atlasKey}"`);
        return null;
    }

    // 2. Eager evaluation guard: resolve image safely without crashing on boot failures
    const sourceImg = img || (typeof Assets !== 'undefined' && Assets.images && Assets.images.locks);
    if (!sourceImg) return null;

    const sheetToken = info.sheet || 'default';
    const cacheKey = `${sheetToken}_${atlasKey}_${hexColor}`;

    // 3. Map Lookup with an insertion-order LRU update pass
    if (tintCache.has(cacheKey)) {
        const hit = tintCache.get(cacheKey);
        tintCache.delete(cacheKey);      // Pull item out
        tintCache.set(cacheKey, hit);    // Reinsert as newest element
        return hit;
    }

    // 4. Render and colorize sprite layer
    const cnv = createOffscreenCanvas(info.sw, info.sh);
    const c = cnv.getContext('2d');
    c.drawImage(sourceImg, info.sx, info.sy, info.sw, info.sh, 0, 0, info.sw, info.sh);
    c.globalCompositeOperation = 'source-atop';
    c.fillStyle = hexColor;
    c.fillRect(0, 0, info.sw, info.sh);
    c.globalCompositeOperation = 'multiply';
    c.drawImage(sourceImg, info.sx, info.sy, info.sw, info.sh, 0, 0, info.sw, info.sh);
    c.globalCompositeOperation = 'source-over';

    // 5. Safe order-preserved eviction pass
    if (tintCache.size >= MAX_CACHE_SIZE) {
        tintCache.delete(tintCache.keys().next().value); // Map preserves true insertion order
    }

    tintCache.set(cacheKey, cnv);
    return cnv;
}

/**
 * Console debugging utility to verify cache ceiling size
 */
function reportTintCache() {
    console.log(`[TINT] ${tintCache.size}/${MAX_CACHE_SIZE} entries`);
    for (const k of tintCache.keys()) console.log("  " + k);
}



const negativeCache = new Map();

function getNegativeSprite(atlasKey, atlasObj, sourceImg) {
    atlasObj = atlasObj || GENERAL_SPRITE_ATLAS;
    sourceImg = sourceImg || Assets.images.sprites;

    const info = atlasObj[atlasKey];
    if (!info || !sourceImg) return null;

    const cacheKey = atlasKey + "_neg";
    if (negativeCache.has(cacheKey)) return negativeCache.get(cacheKey);

    const cnv = createOffscreenCanvas(info.sw, info.sh);
    const c = cnv.getContext('2d');

    // 1. Draw the original sprite
    c.drawImage(sourceImg, info.sx, info.sy, info.sw, info.sh, 0, 0, info.sw, info.sh);

    // 2. Invert RGB using 'difference' against white (no getImageData needed)
    c.globalCompositeOperation = 'difference';
    c.fillStyle = '#ffffff';
    c.fillRect(0, 0, info.sw, info.sh);

    // 3. Re-mask with the sprite's original alpha channel so background stays transparent
    c.globalCompositeOperation = 'destination-in';
    c.drawImage(sourceImg, info.sx, info.sy, info.sw, info.sh, 0, 0, info.sw, info.sh);
    c.globalCompositeOperation = 'source-over';

    negativeCache.set(cacheKey, cnv);
    return cnv;
}




function drawPhase2Locks(roomObj) {
    if (GameState.phase !== 2) return;
    const player = GameState.player;

    forEachInteractor(roomObj, 'lock', function(int) { 

        const config = PHASE_2_LOCK_CONFIG[int.lid];
        
        // ✅ Single Source of Truth Pass: Read activation state straight from your derived view!
        const isUnlockedByBits = isGlyphOn(int.lid); 
        
        // Permanent World Fix: Only hide the lock based on state if it is STILL SEALED
        if (!isUnlockedByBits && player.state !== config.requiredState) return;  

        // Record local sighting in Phase2Found when player holds a map
        if (player && player.hasMap) {
            Phase2Found[int.lid] |= isUnlockedByBits ? 4 : 1;
        }


        const shapeCap = config.name.charAt(0).toUpperCase() + config.name.slice(1);

        
        const cx = txToPx(config.lks_tx) + TILE_SIZE / 2;
        const cy = tyToPx(config.lks_ty) + TILE_SIZE / 2;

        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(config.ang);

        if (isUnlockedByBits) {
            // Unlocked door: Renders raw asset frames directly from sheet for everyone to see
            drawSpriteCentered(Assets.images.locks, `UnLock${shapeCap}`, 0, 0, TILE_SIZE, TILE_SIZE);
        } else {
            // Locked door: Still bound to state visibility filters and tinting pipelines
            const atlasKey = `Lock${shapeCap}Grey`;
            let targetColor = config.requiredState === 1 ? "#0088ff" : "#ff4444";
            const tinted = getTintedSprite(atlasKey, targetColor);
            drawSpriteCentered(tinted, null, 0, 0, TILE_SIZE, TILE_SIZE);
        }

        ctx.restore();
    });
}




// draw.js — Completed Split-Coordinate Drawing Pass
function drawPhase2Keys(roomObj) {
    if (GameState.phase !== 2) return;
    const player = GameState.player;

    for (let key of roomObj.pickups) {
        if (key.type !== 'key' || !key.active) continue;
        if (player.state !== key.state) continue; // Visible only to matching state color

        // Record local sighting in Phase2Found when player holds a map
        if (player && player.hasMap) {
            Phase2Found[key.kid] |= 2;
        }


        const atlasKey = `Key${key.config.name.charAt(0).toUpperCase() + key.config.name.slice(1)}Grey`;

        const tinted = getTintedSprite(atlasKey, key.state === 1 ? "#ff4444" : "#0088ff");
        
        // 📐 FIXED: Shifts the top-left corner drawing target back by 32px
        // This ensures the image centers perfectly over the true physics midpoint!
        drawSpriteCentered(tinted, null, key.cx, key.cy, TILE_SIZE, TILE_SIZE);
    }
}



function drawGlyphs() {
    //const roomIdx = GameState.currentRoomIndex;
    //const roomObj = GameState.roomObjArr[roomIdx];
    const roomObj = getCurrentRoom() 
    //if (roomObj.roomId !== 'Glyph') return;
    if (!isGlyphRoom(roomObj.roomId)) return;

    for (let gid = 1; gid <= 4; gid++) {
        const config = GLYPH_CONFIG[gid];
        const isActive = isGlyphOn(gid);
        const atlasKey = isActive ? config.onSprite : config.offSprite;
        
        // 🟢 MIGRATED: Uses LOCKS_KEYS_SPRITE_ATLAS + custom size
        safeDrawSprite(ctx, LOCKS_KEYS_SPRITE_ATLAS, Assets.images.locks, atlasKey, config.tx, config.ty, config.tw, config.th);
    }
}

function drawPhase3BBEGSwitches(roomObj) {
    if (GameState.phase !== PHASE.BOSS) return;

    const BBEG_LIGHT_COLORS = {
        1: "#00ff00", // North = GREEN
        2: "#ff00ff", // East  = MAGENTA
        3: "#00ffff", // South = CYAN
        4: "#ffff00"  // West  = YELLOW
    };

    forEachInteractor(roomObj, 'bbeg_switch', function(int) {

        const config = PHASE_3_BBEG_SWITCH_CONFIG[int.sid];
        const isFlipped = isBBEGSwitchOn(int.sid);
        const atlasName = isFlipped ? "SwitchON" : "SwitchOFF";

        // 1. Render Rotated Switch Panel (SWS) — reads precomputed angle from config
        const switchAngle = (config.angle !== undefined) ? config.angle : config.direction * (Math.PI / 2);
        const swsRC = flatToRC(config.sws, TILE_COUNT);
        const swsCenter = getTileCenterPx(swsRC.col, swsRC.row);

        drawSpritePx(Assets.images.sprites, atlasName,
            swsCenter.x - TILE_SIZE / 2, swsCenter.y - TILE_SIZE / 2,
            1, 1, { rotation: switchAngle });

        // 2. Render Light Oval (SWL)
        const swlRC = flatToRC(config.swl, TILE_COUNT);
        const swlCenter = getTileCenterPx(swlRC.col, swlRC.row);
        const LIGHT_RX = 0.375 * TILE_SIZE;
        const LIGHT_RY = 0.25  * TILE_SIZE;

        const onVerticalWall = (swlRC.col === 0) || (swlRC.col === TILE_COUNT - 1);
        drawEllipse(swlCenter.x, swlCenter.y, LIGHT_RX, LIGHT_RY,
            onVerticalWall ? Math.PI / 2 : 0, {
            fill: isFlipped ? BBEG_LIGHT_COLORS[int.sid] : "#555555",
            stroke: "#000000",
            lineWidth: 2
        });
    });
}






// draw.js - Add as a standalone function

function drawRoomFountains(roomObj) {
    if (!ctx || !Assets || !Assets.images.sprites) return;

    for (let i = 0; i < roomObj.interactors.length; i++) {
        let item = roomObj.interactors[i];
        if (item.type !== "fountain") continue;

        // ✅ DISABLE FLOORING for sub-tile precision
        const centerX = pxToTx(item.cx, false);  // Returns decimal (e.g., 7.97)
        const centerY = pyToTy(item.cy, false);  // Returns decimal (e.g., 7.97)

        let phaseKey = (GameState.phase === 1) ? "FountainBottom" : null;
        
        if (GameState.phase >= 2) {
            let frameIdx = Math.floor(performance.now() / 120) % 5;
            phaseKey = `FountainWtr${frameIdx}`;
        }

        // 🟢 LAYER 1: Fluid/Pool Texture (Water)
        // Size: 1.5 × 1.5 tiles
        if (phaseKey) {
            const layerSize = 1.5;
            safeDrawSprite(
                ctx, 
                GENERAL_SPRITE_ATLAS, 
                Assets.images.sprites, 
                phaseKey, 
                centerX - layerSize/2,  // ← Uses fractional precision
                centerY - layerSize/2, 
                layerSize, layerSize
            );
        }

        // 🟢 LAYER 2: Plinth Rim (FountainBase)
        // Size: 1.75 × 1.75 tiles
        {
            const layerSize = 1.75;
            safeDrawSprite(
                ctx, 
                GENERAL_SPRITE_ATLAS, 
                Assets.images.sprites, 
                "FountainBase", 
                centerX - layerSize/2,  // ← Different offset, same center
                centerY - layerSize/2, 
                layerSize, layerSize
            );
        }
    }
}



function drawTransitionOverlay() {
    if (transitionState === "none" || transitionAlpha <= 0) return;
    drawRect(0, 0, CV_WIDTH, CV_HEIGHT, { fill: "#ffffff", alpha: transitionAlpha });
}



// ==============================================================================
// PROJECTILE STYLE RENDERING
// ==============================================================================
const PROJ_TRAIL_COLOR = 'rgba(0, 200, 255, 0.3)';

function getProjectileAngle(proj) {
    const speedSq = proj.vx * proj.vx + proj.vy * proj.vy;
    if (speedSq === 0) return 0;
    return Math.atan2(proj.vy, proj.vx);
}

function getProjectileStyle(proj) {
    const styleId = proj.variant && proj.variant.projectileStyle;
    return PROJECTILE_STYLES[styleId] || PROJECTILE_STYLES[PSTYLE.ORB];
}

function drawProjectileTrail(proj, style) {
    if (style.trail === 'none' || proj.trail.length < 2) return;
    const color = style.trailColor || 'rgba(0, 140, 255, 0.75)';
    const len = proj.trail.length;

    if (style.trail === 'dot') {
        for (let i = 0; i < len; i++) {
            const t = proj.trail[i];
            const ratio = (i + 1) / len;
            drawCircle(t.x, t.y, proj.radius * (0.4 + 0.6 * ratio), {
                fill: color,
                alpha: 0.35 + 0.65 * ratio
            });
        }
    } else if (style.trail === 'ribbon') {
        ctx.save();
        ctx.strokeStyle = color;
        ctx.lineCap = 'round';
        for (let i = 1; i < len; i++) {
            const ratio = i / len;
            ctx.globalAlpha = 0.25 + 0.75 * ratio;
            ctx.lineWidth = proj.radius * (0.4 + 1.1 * ratio);
            ctx.beginPath();
            ctx.moveTo(proj.trail[i - 1].x, proj.trail[i - 1].y);
            ctx.lineTo(proj.trail[i].x, proj.trail[i].y);
            ctx.stroke();
        }
        ctx.restore();
    } else if (style.trail === 'spark') {
        ctx.save();
        ctx.strokeStyle = color;
        ctx.lineWidth = 2.5;
        for (let i = 1; i < len; i++) {
            const t = proj.trail[i];
            const jitter = 5 + i;
            ctx.beginPath();
            ctx.moveTo(t.x - Math.random() * jitter, t.y - Math.random() * jitter);
            ctx.lineTo(t.x + Math.random() * jitter, t.y + Math.random() * jitter);
            ctx.stroke();
        }
        ctx.restore();
    } else if (style.trail === 'rainbow') {
        const bands = ['#ff2244', '#ff8800', '#ffee00', '#22dd55', '#00aaff', '#aa44ff'];
        const angle = getProjectileAngle(proj);
        const perpX = -Math.sin(angle);
        const perpY = Math.cos(angle);
        const totalWidth = 24;
        const bandWidth = totalWidth / bands.length;

        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineWidth = bandWidth * 1.15;

        for (let b = 0; b < bands.length; b++) {
            const offset = -totalWidth / 2 + bandWidth * (b + 0.5);
            ctx.strokeStyle = bands[b];
            for (let i = 1; i < len; i++) {
                const ratio = i / len;
                ctx.globalAlpha = 0.2 + 0.75 * ratio;
                ctx.beginPath();
                ctx.moveTo(proj.trail[i - 1].x + perpX * offset * ratio, proj.trail[i - 1].y + perpY * offset * ratio);
                ctx.lineTo(proj.trail[i].x + perpX * offset * ratio, proj.trail[i].y + perpY * offset * ratio);
                ctx.stroke();
            }
        }
        ctx.restore();
    }
}


const PROJECTILE_STYLE_DRAW = {};

// PSTYLE.ORB — current look, preserved as fallback
PROJECTILE_STYLE_DRAW[PSTYLE.ORB] = function(proj, pulse) {
    drawCircle(0, 0, proj.radius, { fill: "#00ddff", stroke: "#ffffff", lineWidth: 1.5 });
};

// PSTYLE.CHARGED
PROJECTILE_STYLE_DRAW[PSTYLE.CHARGED] = function(proj, pulse) {
    drawCircle(0, 0, proj.radius * pulse, { fill: "#00ddff", stroke: "#ffffff", lineWidth: 2.5 });
};

// PSTYLE.TRAP
PROJECTILE_STYLE_DRAW[PSTYLE.TRAP] = PROJECTILE_STYLE_DRAW[PSTYLE.ORB];

// PSTYLE.FIREBALL
PROJECTILE_STYLE_DRAW[PSTYLE.FIREBALL] = function(proj, pulse) {
    drawCircle(0, 0, proj.radius * pulse, { fill: "#ffcc00" });
    ctx.fillStyle = "#ff6600";
    ctx.beginPath();
    ctx.moveTo(proj.radius, 0);
    ctx.lineTo(-proj.radius * 1.5, -proj.radius * 0.7);
    ctx.lineTo(-proj.radius * 1.5, proj.radius * 0.7);
    ctx.closePath();
    ctx.fill();
};

// PSTYLE.LASER — beam stub oriented along travel
PROJECTILE_STYLE_DRAW[PSTYLE.LASER] = function(proj, pulse) {
    ctx.strokeStyle = "#ff00ff";
    ctx.lineWidth = 3 * pulse;
    ctx.beginPath();
    ctx.moveTo(-proj.radius * 3, 0);
    ctx.lineTo(proj.radius * 3, 0);
    ctx.stroke();
};

// PSTYLE.VOID — dispatcher applies spin
PROJECTILE_STYLE_DRAW[PSTYLE.VOID] = function(proj, pulse) {
    ctx.fillStyle = "#bc4fff";
    ctx.beginPath();
    ctx.moveTo(proj.radius * 2, 0);
    ctx.lineTo(-proj.radius, proj.radius);
    ctx.lineTo(-proj.radius * 0.4, 0);
    ctx.lineTo(-proj.radius, -proj.radius);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.moveTo(proj.radius * 1.2, 0);
    ctx.lineTo(-proj.radius * 0.4, proj.radius * 0.4);
    ctx.lineTo(-proj.radius * 0.1, 0);
    ctx.lineTo(-proj.radius * 0.4, -proj.radius * 0.4);
    ctx.closePath();
    ctx.fill();
};
function makeVoidShardDrawer(fillMain, fillCore) {
    return function(proj, pulse) {
        ctx.fillStyle = fillMain;
        ctx.beginPath();
        ctx.moveTo(proj.radius * 2, 0);
        ctx.lineTo(-proj.radius, proj.radius);
        ctx.lineTo(-proj.radius * 0.4, 0);
        ctx.lineTo(-proj.radius, -proj.radius);
        ctx.closePath();
        ctx.fill();

        ctx.fillStyle = fillCore;
        ctx.beginPath();
        ctx.moveTo(proj.radius * 1.2, 0);
        ctx.lineTo(-proj.radius * 0.4, proj.radius * 0.4);
        ctx.lineTo(-proj.radius * 0.1, 0);
        ctx.lineTo(-proj.radius * 0.4, -proj.radius * 0.4);
        ctx.closePath();
        ctx.fill();
    };
}
PROJECTILE_STYLE_DRAW[PSTYLE.VOID]     = makeVoidShardDrawer('#bc4fff', '#ffffff');
PROJECTILE_STYLE_DRAW[PSTYLE.VOID_GRN] = makeVoidShardDrawer('#39d353', '#e8ffe8');
PROJECTILE_STYLE_DRAW[PSTYLE.VOID_MAG] = makeVoidShardDrawer('#e14dda', '#ffe8ff');
PROJECTILE_STYLE_DRAW[PSTYLE.VOID_CYN] = makeVoidShardDrawer('#31c8e8', '#e8ffff');
PROJECTILE_STYLE_DRAW[PSTYLE.VOID_YEL] = makeVoidShardDrawer('#e8d431', '#fffbe0');



// PSTYLE.ICE
PROJECTILE_STYLE_DRAW[PSTYLE.ICE] = function(proj, pulse) {
    ctx.fillStyle = "#80e5ff";
    ctx.beginPath();
    ctx.moveTo(proj.radius * 1.6, 0);
    ctx.lineTo(-proj.radius * 0.4, proj.radius * 0.6);
    ctx.lineTo(-proj.radius * 1.4, 0);
    ctx.lineTo(-proj.radius * 0.4, -proj.radius * 0.6);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 1.5;
    ctx.stroke();
};

// PSTYLE.ARROW
PROJECTILE_STYLE_DRAW[PSTYLE.ARROW] = function(proj, pulse) {
    const r = proj.radius;
    ctx.fillStyle = "#dddddd";
    ctx.beginPath();
    ctx.moveTo(r * 3.5, 0);
    ctx.lineTo(r * 1.2, -r * 1.4);
    ctx.lineTo(r * 1.6, 0);
    ctx.lineTo(r * 1.2, r * 1.4);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = "#dddddd";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(r * 1.2, 0);
    ctx.lineTo(-r * 2.8, 0);
    ctx.moveTo(-r * 2.8, 0); ctx.lineTo(-r * 3.6, -r * 1.2);
    ctx.moveTo(-r * 2.8, 0); ctx.lineTo(-r * 3.6, r * 1.2);
    ctx.stroke();
};

// PSTYLE.SAWBLADE — dispatcher applies spin
PROJECTILE_STYLE_DRAW[PSTYLE.SAWBLADE] = function(proj, pulse) {
    ctx.fillStyle = "#cccccc";
    ctx.strokeStyle = "#222222";
    ctx.lineWidth = 1;
    ctx.beginPath();
    const teeth = 8;
    for (let i = 0; i < teeth * 2; i++) {
        const a = (i / (teeth * 2)) * Math.PI * 2;
        const r = (i % 2 === 0) ? proj.radius * 1.5 : proj.radius * 0.9;
        if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
        else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = "#222222";
    ctx.beginPath();
    ctx.arc(0, 0, proj.radius * 0.35, 0, Math.PI * 2);
    ctx.fill();
};

// PSTYLE.BUBBLE — 0.4 * dw (0.5 * TILE_SIZE = 32x32 px)
PROJECTILE_STYLE_DRAW[PSTYLE.BUBBLE] = function(proj, pulse) {
    const info = GENERAL_SPRITE_ATLAS["BubbleTrap"];
    const w = (info ? info.dw * 0.4 : 0.5) * TILE_SIZE;
    const h = (info ? info.dh * 0.4 : 0.5) * TILE_SIZE;
    drawSpriteCentered(Assets.images.sprites, "BubbleTrap", 0, 0, w, h);
};

// Shared 5-point star path helper
function traceFivePointStar(outerR, innerR) {
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
        const angle = (i * Math.PI) / 5 - Math.PI / 2;
        const r = (i % 2 === 0) ? outerR : innerR;
        const x = Math.cos(angle) * r;
        const y = Math.sin(angle) * r;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
    }
    ctx.closePath();
}

// PSTYLE.STAR_RADIANT — Fat 5-point star with radiating rainbow (12px visual radius, 5px hitbox)
PROJECTILE_STYLE_DRAW[PSTYLE.STAR_RADIANT] = function(proj, pulse) {
    const outerR = 12;
    const innerR = outerR * 0.58;

    const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, outerR);
    const rainbow = ['#ff0044', '#ff8800', '#ffee00', '#00dd55', '#00aaff', '#aa44ff'];
    const shift = (proj.lifetime * 2.5) % 1;

    for (let i = 0; i < rainbow.length; i++) {
        const stop = (i / rainbow.length + shift) % 1;
        grad.addColorStop(stop, rainbow[i]);
    }
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(1, rainbow[Math.floor(shift * rainbow.length) % rainbow.length]);

    traceFivePointStar(outerR, innerR);
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ctx.stroke();
};

// PSTYLE.STAR_TRAIL — Large 5-point star paired with rainbow ribbon trail (24px visual radius, 14px hitbox)
PROJECTILE_STYLE_DRAW[PSTYLE.STAR_TRAIL] = function(proj, pulse) {
    const outerR = 24;
    const innerR = outerR * 0.45;


    traceFivePointStar(outerR, innerR);
    ctx.fillStyle = '#ffee44';
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.stroke();
};


// PSTYLE.ORB — hot-core look + fallback
PROJECTILE_STYLE_DRAW[PSTYLE.ORB] = function(proj, pulse) {
    drawCircle(0, 0, proj.radius * pulse, { fill: "#00ddff", stroke: "#ffffff", lineWidth: 1.5 });
    drawCircle(0, 0, proj.radius * 0.45, { fill: "#ffffff" });
};



function drawProjectiles(roomObj) {
    for (let proj of roomObj.projectiles) {
        if (!proj.active) continue;

        const style = getProjectileStyle(proj);
        drawProjectileTrail(proj, style);

        ctx.save();
        ctx.translate(proj.x, proj.y);

        // Rotation mode (per-projectile phase)
        if (style.rotation === 'facing') ctx.rotate(getProjectileAngle(proj));
        else if (style.rotation === 'spin') ctx.rotate(proj.lifetime * 10);

        // Visual scale — beefs up shapes without touching physics radius
        const visScale = style.scale || 1.0;
        if (visScale !== 1.0) ctx.scale(visScale, visScale);

        // Colored glow, sized independent of projectile radius
        const pulse = 1 + Math.sin(proj.lifetime * 6) * (style.pulse || 0);
        if (style.glow) {
            ctx.shadowBlur = style.glow * (0.7 + 0.3 * pulse);
            ctx.shadowColor = style.glowColor || '#ffffff';
        }

        const styleId = proj.variant && proj.variant.projectileStyle;
        const drawFn = PROJECTILE_STYLE_DRAW[styleId] || PROJECTILE_STYLE_DRAW[PSTYLE.ORB];
        drawFn(proj, pulse);
        ctx.restore();
    }
}




function getShieldPalette(ownerUid) {
    if (typeof ownerUid === "string" && ownerUid.indexOf("npc:") === 0) return SHIELD_PALETTES.NPC_1;

    let charName = null;

    if (GameState.playerArr) {
        const owner = GameState.playerArr.find(function(p) { return p && p.uid === ownerUid; });
        if (owner && owner.character) charName = owner.character;
    }

    if (!charName && typeof LobbyState !== "undefined" && Array.isArray(LobbyState.cachedPlayerList)) {
        const entry = LobbyState.cachedPlayerList.find(function(p) { return p && p.uid === ownerUid; });
        if (entry && entry.character) charName = entry.character;
    }

    return SHIELD_PALETTES[charName] || SHIELD_PALETTES.Fenix;
}

function traceAnnularSectorPath(cx, cy, innerR, outerR, startAngle, endAngle) {
    ctx.beginPath();
    if (endAngle - startAngle >= TAU - 0.001) {
        ctx.arc(cx, cy, outerR, 0, TAU, false);
        if (innerR > 0) ctx.arc(cx, cy, innerR, TAU, 0, true);
    } else {
        ctx.arc(cx, cy, outerR, startAngle, endAngle, false);
        if (innerR > 0) ctx.arc(cx, cy, innerR, endAngle, startAngle, true);
        else ctx.lineTo(cx, cy);
    }
    ctx.closePath();
}

function drawAnnularShieldVisual(cx, cy, innerR, outerR,
                                 startAngle, endAngle,
                                 palette, ageSec, expiryAlpha, isFlashing) {
    if (!ctx || !palette) return;

    ctx.save();

    // 1. Base annular-sector fill (monochromatic radial spread)
    traceAnnularSectorPath(cx, cy, innerR, outerR, startAngle, endAngle);
    if (isFlashing) {
        ctx.fillStyle = "rgba(255, 255, 255, 0.45)";
    } else {
        const grad = ctx.createRadialGradient(cx, cy, innerR, cx, cy, outerR);
        grad.addColorStop(0, palette.inner);
        grad.addColorStop(1, palette.outer);
        ctx.fillStyle = grad;
    }
    ctx.globalAlpha = expiryAlpha;
    ctx.fill();

    // 2. Clipped outward-pulsing gradient tide waves inside the sector
    ctx.save();
    ctx.clip();
    ctx.globalCompositeOperation = "lighter";

    const WAVE_SPEED = 0.85;
    const WAVE_COUNT = 2;
    const bandWidth = outerR - innerR;
    const waveHalfThickness = bandWidth * 0.25;

    for (let i = 0; i < WAVE_COUNT; i++) {
        const phase = ((ageSec * WAVE_SPEED) + (i / WAVE_COUNT)) % 1.0;
        const waveR = innerR + (bandWidth * phase);
        const r0 = Math.max(0, waveR - waveHalfThickness);
        const r1 = waveR + waveHalfThickness;

        const waveGrad = ctx.createRadialGradient(cx, cy, r0, cx, cy, r1);
        waveGrad.addColorStop(0, "rgba(255, 255, 255, 0)");
        waveGrad.addColorStop(0.5, isFlashing ? "rgba(255, 255, 255, 0.65)" : palette.wave);
        waveGrad.addColorStop(1, "rgba(255, 255, 255, 0)");

        ctx.globalAlpha = Math.sin(phase * Math.PI) * expiryAlpha;
        ctx.fillStyle = waveGrad;
        traceAnnularSectorPath(cx, cy, r0, r1, startAngle, endAngle);
        ctx.fill();
    }
    ctx.restore();

    // 3. Re-trace full annular sector and stroke the outer outline
    traceAnnularSectorPath(cx, cy, innerR, outerR, startAngle, endAngle);
    ctx.strokeStyle = isFlashing ? "#ffffff" : palette.border;
    ctx.lineWidth = isFlashing ? 3.5 : 2;
    ctx.globalAlpha = expiryAlpha;
    ctx.stroke();

    ctx.restore();
}

function drawShields(roomObj) {
    if (!ctx || !roomObj || !Array.isArray(roomObj.shields) || roomObj.shields.length === 0) return;

    const trueServerNow = serverNow();
    const EXPIRY_FADE_WINDOW_SEC = 0.5;

    for (const shield of roomObj.shields) {
        const halfArcRad = (shield.arcRadians || SHIELD.ARC_RADIANS) / 2;
        const startAngle = shield.facingAngle - halfArcRad;
        const endAngle = shield.facingAngle + halfArcRad;

        const duration = shield.duration || SHIELD.DURATION_SECONDS;
        const ageSec = (typeof shield.deployedAt === 'number')
            ? Math.max(0, (trueServerNow - shield.deployedAt) / 1000)
            : 0;
        const remainingSec = Math.max(0, duration - ageSec);
        const expiryAlpha = (remainingSec < EXPIRY_FADE_WINDOW_SEC)
            ? (remainingSec / EXPIRY_FADE_WINDOW_SEC)
            : 1.0;

        const isFlashing = (shield.fxTimer && shield.fxTimer > 0) ||
                           (shield.replacement && ageSec < SHIELD.REPLACEMENT_FLASH_SECONDS);

        const palette = getShieldPalette(shield.ownerUid);
        drawAnnularShieldVisual(shield.cx, shield.cy, shield.innerR, shield.outerR,
                                startAngle, endAngle, palette, ageSec, expiryAlpha, isFlashing);
    }
}




function drawPickups(roomObj) {
    if (!ctx || !Assets || !Assets.images || !Assets.images.sprites) return;

    for (let pickup of roomObj.pickups) {
        if (!pickup.active) continue;
        
        if (pickup.type === 'food' || pickup.type === 'wand') {
            // Note: pickup.cx/cy are pixel coords, so convert back to tiles
            const tx = pxToTx(pickup.cx, false) - 0.5;
            const ty = pyToTy(pickup.cy, false) - 0.5;
            safeDrawSprite(ctx, GENERAL_SPRITE_ATLAS, Assets.images.sprites, pickup.value, tx, ty);
        }

    }
}


function drawRoomCrates(roomObj) {
    if ((GameState.phase !== PHASE.EXPLORATION && GameState.phase !== PHASE.STATE_PUZZLE) || !roomObj.crates) return;

    for (let crate of roomObj.crates) {
        let atlasKey = crate.isBroken ? "CrateDestroyed" : "Crate";
        safeDrawSprite(ctx, GENERAL_SPRITE_ATLAS, Assets.images.sprites, atlasKey, crate.tx, crate.ty);
    }

    for (let trap of roomObj.traps || []) {
        safeDrawSprite(ctx, GENERAL_SPRITE_ATLAS, Assets.images.sprites, trap.isSprung ? "CrateDestroyed" : "Crate", trap.tx, trap.ty);
    }
}


function drawPhase1Buttons(roomObj) {
    if (GameState.phase !== PHASE.EXPLORATION) return;

    forEachInteractor(roomObj, 'button', function(int) {

        const config = PHASE_1_MAP_BUTTON_CONFIG[int.mapId];
        const isOn = isMapButtonOn(int.mapId);

        const center = getTileCenterPx(config.btn_tx, config.btn_ty);
        const radius = 0.375 * TILE_SIZE;

        drawCircle(center.x, center.y, radius, {
            fill: isOn ? "#666666" : "#cccccc",
            stroke: "#000000",
            lineWidth: 2
        });
    });
}



function drawPhase1MapGrates(roomObj) {
    if (GameState.phase !== PHASE.EXPLORATION || !roomObj) return;

    const pzlWidth = GameState.currentParsedPuzzle.width;
    const pzlHeight = GameState.currentParsedPuzzle.height;

    for (let mapId = 1; mapId <= 4; mapId++) {
        // 🔒 ROOM ISOLATION FILTER (Single source of truth)
        if (roomObj.index !== getMapSystemRoomIdx(mapId, pzlWidth, pzlHeight)) continue;

        const config = PHASE_1_MAP_BUTTON_CONFIG[mapId];
        const isOn = isMapButtonOn(mapId);
        
        // ✅ Extract animation tracking data before rendering tiers
        const anim = typeof grateAnimations !== 'undefined' && grateAnimations[mapId];
        const progress = anim ? anim.currentProgress : (isOn ? 1 : 0);
        
        let mapPickup = null;
        if (roomObj.pickups) {
            mapPickup = roomObj.pickups.find(p => p.type === 'map' && p.mapId === mapId && p.active);
        }

        // RENDER ORDER: Hole → Crayons → GrateCover
        
        // 🟢 TIER 1: Hole (Static background opening)
        safeDrawSprite(ctx, GENERAL_SPRITE_ATLAS, Assets.images.sprites, "Hole", config.grt_tx, config.grt_ty);

        // 🟢 TIER 2: Crayons (Static item inside hole, if active)
        if (mapPickup) {
            safeDrawSprite(ctx, GENERAL_SPRITE_ATLAS, Assets.images.sprites, "Crayons", config.grt_tx, config.grt_ty);
        }

        // ⚠️ TIER 3: GrateCover (Slides smoothly using the progress tracker)
        // ⚠️ MUST STAY MANUAL: Uses interpolated pixel positions (currentX, currentY) — do not migrate to safeDrawSprite()
        const grateCoverInfo = GENERAL_SPRITE_ATLAS["GrateCover"];
        
        const startX = txToPx(config.grt_tx);
        const startY = tyToPx(config.grt_ty);
        const endX = txToPx(config.sld_tx);
        const endY = tyToPx(config.sld_ty);

        const currentX = lerp(startX, endX, progress);
        const currentY = lerp(startY, endY, progress);
        
        ctx.drawImage(
            Assets.images.sprites,
            grateCoverInfo.sx, grateCoverInfo.sy, grateCoverInfo.sw, grateCoverInfo.sh,
            currentX, currentY, // ← Interpolated pixel positions (not tile coords)
            TILE_SIZE, TILE_SIZE
        );
    }
}




function calculateMapLayout() {
    const MAP_WIDTH = 350;
    const MAX_HEIGHT = 700;

    const gridData = getFullGraphGridDimensions(GameState.currentParsedPuzzle);
    if (!gridData) return { cellWidth: 0, cellHeight: 0, cellSpacing: 0, offsetX: 0, offsetY: 0, gridData: null };

    const cellWidth = 50;
    const cellHeight = 50;
    const cellSpacing = 4;

    const totalMapWidth = (gridData.totalCols * cellWidth) + ((gridData.totalCols - 1) * cellSpacing);
    const totalMapHeight = (gridData.totalRows * cellHeight) + ((gridData.totalRows - 1) * cellSpacing);

    const offsetX = ((MAP_WIDTH - totalMapWidth) / 2) + (cellSpacing / 2) - (gridData.minCol * (cellWidth + cellSpacing));
    const offsetY = (((MAX_HEIGHT - totalMapHeight) / 2) + (cellSpacing / 2) - (gridData.minRow * (cellHeight + cellSpacing))) + 100;

    return {
        cellWidth,
        cellHeight,
        cellSpacing,
        offsetX,
        offsetY,
        gridData
    };
}


// draw.js — drawAutoMapOverview()

function drawAutoMapOverview() {
    if (GameState.phase === PHASE.GALLERY && typeof drawGalleryCreditsPanel === 'function') {
        drawGalleryCreditsPanel();
        return;
    }

    // 🔒 Primary shield: player must have the map
    if (!GameState.player || !GameState.player.hasMap) return;
   
    // Matching sidebar backpanel (mirrors drawUI() on the right)
    drawRect(OFFSET_AUTOMAP_X, OFFSET_AUTOMAP_Y, OFFSET_AUTOMAP_WIDTH, OFFSET_AUTOMAP_HEIGHT, {
        fill: "#15151c",
        stroke: "#2a2a35",
        lineWidth: 3
    });
    
    if (!GameState.currentParsedPuzzle || GameState.phase === PHASE.LOBBY) return;

    const { cellWidth, cellHeight, cellSpacing, offsetX, offsetY, gridData } = calculateMapLayout();
    if (!gridData) return;

    
    const puzzle = GameState.currentParsedPuzzle;
    const FOG_COLOR = "#222226";
    const PHASE1_COLOR = "#555555";
    const PHASE2_COLOR = "#9b82ff";
    const lineWidth = 3;

    // =====================
    // PASS 1: Draw ONLY discovered rooms
    // =====================
    for (let i = 0; i < puzzle.fullGraph.length; i++) {
        const coord = gridData.roomGridMap.get(i);
        if (!coord) continue;

        const snapshot = visitedRooms[i];
        if (!snapshot) continue;  // ← Undiscovered room: draw NOTHING

        const x = OFFSET_AUTOMAP_X + offsetX + (coord.col * (cellWidth + cellSpacing));
        const y = OFFSET_AUTOMAP_Y + offsetY + (coord.row * (cellHeight + cellSpacing));

        ctx.fillStyle = (snapshot.discoveredPhase >= 2) ? PHASE2_COLOR : PHASE1_COLOR;
        ctx.fillRect(x, y, cellWidth, cellHeight);
    }

    // =====================
    // PASS 2a: Draw Phase 1 gates
    // =====================
    drawAutoMapGatesByPhase(gridData, 1, cellWidth, cellHeight, cellSpacing, offsetX, offsetY);

    // =====================
    // PASS 2b: Draw Phase 2 gates (OVERWRITES Phase 1 in shared spaces)
    // =====================
    drawAutoMapGatesByPhase(gridData, 2, cellWidth, cellHeight, cellSpacing, offsetX, offsetY);

     // =====================
    // PASS 3: Draw CURRENT ROOM highlight
    // =====================
    const currentCoord = gridData.roomGridMap.get(GameState.currentRoomIndex);
    if (currentCoord) {
        const x = OFFSET_AUTOMAP_X + offsetX + (currentCoord.col * (cellWidth + cellSpacing));
        const y = OFFSET_AUTOMAP_Y + offsetY + (currentCoord.row * (cellHeight + cellSpacing));
        drawCurrentRoomHighlight(x, y, cellWidth, cellHeight);
    }

    // =====================
    // PASS 4: Draw Phase 2 local key & lock markers
    // =====================
    drawAutoMapPhase2Markers(gridData, cellWidth, cellHeight, cellSpacing, offsetX, offsetY);
}

function drawAutoMapPhase2Markers(gridData, cellWidth, cellHeight, cellSpacing, offsetX, offsetY) {
    if (GameState.phase !== PHASE.STATE_PUZZLE || !GameState.player || !GameState.player.hasMap) return;

    const iconW = cellWidth * 0.36;
    const iconH = cellHeight * 0.36;
    const myState = GameState.player.state;

    for (let i = 0; i < GameState.roomObjArr.length; i++) {
        if (!visitedRooms[i]) continue;

        const coord = gridData.roomGridMap.get(i);
        const roomObj = GameState.roomObjArr[i];
        if (!coord || !roomObj) continue;

        const rx = OFFSET_AUTOMAP_X + offsetX + (coord.col * (cellWidth + cellSpacing));
        const ry = OFFSET_AUTOMAP_Y + offsetY + (coord.row * (cellHeight + cellSpacing));

        // 1. Locked & Unlocked Locks
        if (Array.isArray(roomObj.interactors)) {
            for (let j = 0; j < roomObj.interactors.length; j++) {
                const int = roomObj.interactors[j];
                if (!int || int.type !== 'lock') continue;

                const cfg = PHASE_2_LOCK_CONFIG[int.lid];
                const shapeCap = cfg.name.charAt(0).toUpperCase() + cfg.name.slice(1);
                const foundBits = Phase2Found[int.lid] || 0;
                const isUnlocked = isGlyphOn(int.lid);

                if (isUnlocked && (foundBits & 4) && Assets && Assets.images && Assets.images.locks) {
                    const info = LOCKS_KEYS_SPRITE_ATLAS[`UnLock${shapeCap}`];
                    if (info) {
                        ctx.drawImage(
                            Assets.images.locks,
                            info.sx, info.sy, info.sw, info.sh,
                            rx + (cellWidth - iconW) / 2,
                            ry + (cellHeight - iconH) / 2,
                            iconW, iconH
                        );
                    }
                } else if (!isUnlocked && !(foundBits & 4) && (foundBits & 1) && myState === cfg.requiredState) {
                    const targetColor = cfg.requiredState === 1 ? "#0088ff" : "#ff4444";
                    const tintedLock = getTintedSprite(`Lock${shapeCap}Grey`, targetColor);
                    if (tintedLock) {
                        ctx.drawImage(tintedLock, rx, ry, iconW, iconH);
                    }
                }
            }
        }

        // 2. Active Keys (bit 2 set in Phase2Found)
        if (Array.isArray(roomObj.pickups)) {
            for (let k = 0; k < roomObj.pickups.length; k++) {
                const key = roomObj.pickups[k];
                if (!key || key.type !== 'key' || !key.active) continue;

                const foundBits = Phase2Found[key.kid] || 0;
                if (!(foundBits & 2) || myState !== key.state) continue;

                const shapeCap = key.config.name.charAt(0).toUpperCase() + key.config.name.slice(1);
                const tintedKey = getTintedSprite(`Key${shapeCap}Grey`, key.state === 1 ? "#ff4444" : "#0088ff");
                if (tintedKey) {
                    ctx.drawImage(tintedKey, rx + cellWidth - iconW, ry + cellHeight - iconH, iconW, iconH);
                }
            }
        }
    }
}





function drawAutoMapGatesByPhase(gridData, targetPhase, cellWidth, cellHeight, cellSpacing, offsetX, offsetY) {
    const puzzle = GameState.currentParsedPuzzle;
    
    for (let i = 0; i < puzzle.fullGraph.length; i++) {
        const coord = gridData.roomGridMap.get(i);
        if (!coord) continue;
        
        const snapshot = visitedRooms[i];
        if (!snapshot || snapshot.discoveredPhase !== targetPhase) continue;
        
        const x = OFFSET_AUTOMAP_X + offsetX + (coord.col * (cellWidth + cellSpacing));
        const y = OFFSET_AUTOMAP_Y + offsetY + (coord.row * (cellHeight + cellSpacing));
        const node = puzzle.fullGraph[i];
        
        // Draw all 4 gate directions using the reusable helper
        for (let dir = 0; dir < 4; dir++) {
            const neighborIdx = node.neighbors[dir];
            if (neighborIdx === null) continue;
            
            // Delegates to drawSingleGateLine() - eliminates duplicate gate drawing code
            drawSingleGateLine(x, y, cellWidth, cellHeight, cellSpacing, dir, snapshot.byteVal);
        }
    }
}


function drawBlindnessOverlay() {
    if (!GameState.player || !GameState.player.isBlind) return;

    const p = GameState.player;
    const outerRadius = 2.0 * TILE_SIZE;   // 100% opaque black at 1.5 tiles
    const innerRadius = outerRadius * 0.55; // 100% clear inner core (~0.825 tiles)

    ctx.save();

    // 1. Restrict fill strictly to the 14x14 play area (keeps HUD & Automap visible)
    ctx.beginPath();
    ctx.rect(OFFSET_PLAY_X, OFFSET_PLAY_Y, PLAY_WIDTH, PLAY_HEIGHT);
    ctx.clip();

    // 2. Radial feather from clear center to solid black at visionRadius
    const grad = ctx.createRadialGradient(p.x, p.y, innerRadius, p.x, p.y, outerRadius);
    grad.addColorStop(0, "rgba(0, 0, 0, 0)");
    grad.addColorStop(0.75, "rgba(0, 0, 0, 0.75)");
    grad.addColorStop(1.0, "rgba(0, 0, 0, 1)");

    ctx.fillStyle = grad;
    ctx.fillRect(OFFSET_PLAY_X, OFFSET_PLAY_Y, PLAY_WIDTH, PLAY_HEIGHT);

    ctx.restore();
}



/**
 * Drapes a dark translucent veil over the 14x14 play grid area and
 * renders a centered drop-shadow text announcement when the session is paused.
 */
function drawPauseOverlay() {
    if (!GameState.isGlobalPaused) return;

    drawRect(OFFSET_PLAY_X, OFFSET_PLAY_Y, PLAY_WIDTH, PLAY_HEIGHT, {
        fill: "rgba(0, 0, 0, 0.45)"
    });

    const centerX = OFFSET_PLAY_X + (PLAY_WIDTH / 2);
    const centerY = OFFSET_PLAY_Y + (PLAY_HEIGHT / 2);
    const textOpts = { font: "bold 42px monospace", pixel: true };

    drawLabel("╡ GAME PAUSED ╞", centerX + 3, centerY + 3, { ...textOpts, color: "#000000" });
    drawLabel("╡ GAME PAUSED ╞", centerX, centerY, { ...textOpts, color: "#ffffff" });
}



// ============================================================
// NEW: Single-direction gate drawer (for automap conflict prevention)
// ============================================================
function drawSingleGateLine(x, y, cw, ch, spacing, dir, byteVal) {
    const GATE_PALETTE = { 0: "#000000", 1: "#0088ff", 2: "#ff4444", 3: "#ffffff" };
    const horizontalLen = cw / 2;
    const verticalLen = ch / 2;
    const lineWidth = 3;
    const gateColors = base4lookup[byteVal];
    
    // Only draw this specific direction - skip if wall (0) or undefined
    if (gateColors[dir] === undefined || gateColors[dir] === 0) return;
    
    ctx.fillStyle = GATE_PALETTE[gateColors[dir]];
    
    if (dir === DIR_N) {
        // North gate - draws in gap ABOVE this room
        ctx.fillRect(
            x + (cw / 2) - (horizontalLen / 2), 
            y - (spacing / 2) - (lineWidth / 2), 
            horizontalLen, 
            lineWidth
        );
    } else if (dir === DIR_E) {
        // East gate - draws in gap RIGHT of this room
        ctx.fillRect(
            x + cw + (spacing / 2) - (lineWidth / 2), 
            y + (ch / 2) - (verticalLen / 2), 
            lineWidth, 
            verticalLen
        );
    } else if (dir === DIR_S) {
        // South gate - draws in gap BELOW this room
        ctx.fillRect(
            x + (cw / 2) - (horizontalLen / 2), 
            y + ch + (spacing / 2) - (lineWidth / 2), 
            horizontalLen, 
            lineWidth
        );
    } else if (dir === DIR_W) {
        // West gate - draws in gap LEFT of this room
        ctx.fillRect(
            x - (spacing / 2) - (lineWidth / 2), 
            y + (ch / 2) - (verticalLen / 2), 
            lineWidth, 
            verticalLen
        );
    }
}

function drawCurrentRoomHighlight(x, y, cellWidth, cellHeight) {
    const halfSize = cellWidth / 2;
    const offset = (cellWidth - halfSize) / 2;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(x + offset, y + offset, halfSize, halfSize);
}


function drawDeathFX(roomObj) {
    if (!ctx || !roomObj || !Array.isArray(roomObj.deathFX) || roomObj.deathFX.length === 0) return;

    for (let i = 0; i < roomObj.deathFX.length; i++) {
        const fx = roomObj.deathFX[i];
        if (fx.delay > 0) continue;

        const t = Math.min(1, fx.elapsed / fx.duration);
        const alpha = 1 - t;

        ctx.save();

        // 1. Fading / shrinking NPC sprite snapshot underneath the burst
        if (fx.visual && fx.elapsed < fx.spriteFadeDur) {
            const st = fx.elapsed / fx.spriteFadeDur;
            const sAlpha = 1 - st;
            const shrink = 1 - st * 0.25;

            ctx.save();
            ctx.translate(fx.x, fx.y);
            ctx.rotate(fx.visual.rotation || 0);
            ctx.scale(shrink, shrink);
            ctx.globalAlpha = sAlpha;

            if (fx.visual.spriteInfo && Assets && Assets.images && Assets.images.sprites) {
                const neg = fx.visual.atlasKey ? getNegativeSprite(fx.visual.atlasKey) : null;
                if (neg && st < 0.35) {
                    drawSpriteCentered(neg, null, 0, 0, fx.visual.renderW, fx.visual.renderH);
                } else {
                    drawSpriteCentered(Assets.images.sprites, fx.visual.spriteInfo, 0, 0, fx.visual.renderW, fx.visual.renderH);
                }
            } else if (fx.visual.slimeGrad) {
                const r = fx.radius;
                const grad = ctx.createRadialGradient(0, 0, r * 0.25, 0, 0, r);
                grad.addColorStop(0, fx.visual.slimeGrad[0]);
                grad.addColorStop(0.8, fx.visual.slimeGrad[1]);
                grad.addColorStop(1, fx.visual.slimeGrad[2]);
                ctx.beginPath();
                ctx.arc(0, 0, r, 0, TAU);
                ctx.fillStyle = grad;
                ctx.fill();
            }
            ctx.restore();
        }

        // 2. Expanding shockwave ring
        ctx.globalAlpha = alpha * 0.85;
        ctx.beginPath();
        ctx.arc(fx.x, fx.y, fx.radius * (0.5 + t * 1.4), 0, TAU);
        ctx.strokeStyle = fx.color;
        ctx.lineWidth = Math.max(0.5, 3 * alpha);
        ctx.stroke();

        // 3. White flash core
        if (t < 0.35) {
            ctx.globalAlpha = (1 - t / 0.35) * 0.8;
            ctx.beginPath();
            ctx.arc(fx.x, fx.y, fx.radius * (1 - t * 0.5), 0, TAU);
            ctx.fillStyle = "#ffffff";
            ctx.fill();
        }

        // 4. Radiating sparks
        ctx.globalAlpha = alpha;
        ctx.fillStyle = fx.color;
        for (let j = 0; j < fx.particles.length; j++) {
            const pt = fx.particles[j];
            ctx.beginPath();
            ctx.arc(pt.x, pt.y, Math.max(0.5, pt.size * alpha), 0, TAU);
            ctx.fill();
        }

        ctx.restore();
    }
}

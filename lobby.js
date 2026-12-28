// lobby.js
//(SHD)- ARCHITECTURE need to make the lobby stand alone and not dependent on GameState.player
"use strict";

// =====================
// CONSTANTS
// =====================

const CHARACTER_ROSTER = [
    { id: 1, name: "Bayul",  sprite: "Bayul",  sx: 0,   sy: 0,  color: "#888888" },
    { id: 2, name: "Fenix",  sprite: "Fenix",  sx: 165, sy: 0,  color: "#0088ff" },
    { id: 3, name: "Furn",   sprite: "Furn",   sx: 330, sy: 0,  color: "#ff0000" },
    { id: 4, name: "SixBit", sprite: "SixBit", sx: 495, sy: 0,  color: "#ffffff" }
];

// =====================
// STATE
// =====================



const LobbyState = {
    uid: null,//createUniqueId(),          // This value will get passed to the player class              
    myCharacter: null,              // What YOU have selected (null = none)
    reservedCharacters: [],         // Array of char names taken by ANYONE
    isHost: true,                   // Local client = host initially
    hostUid: null,
    isConfirmed: false,              // Track if player clicked CONFIRM
    joinedAt: null,
    mode: 'connecting',     // 'connecting' | 'online' | 'offline'
    cachedPlayerList: [],   // SORTED, shaped for spawnPlayersFromLobby()
    statusMessage: 'Connecting...',
    rejoinMode: false           // True when booting into a game already in progress
};



// =====================
// INITIALIZATION
// =====================


function isOnline()     { return LobbyState.mode === 'online'; }
function isLobbyReady() { return LobbyState.mode !== 'connecting'; }

function createLocalUniqueId() {
    return 'local_' + Date.now().toString(36) + Math.random().toString(36).substring(2, 7);
}

function initLobbyState() {
    LobbyState.uid = null;
    LobbyState.myCharacter = null;
    LobbyState.reservedCharacters = [];
    LobbyState.isHost = false;
    LobbyState.hostUid = null;
    LobbyState.isConfirmed = false;
    LobbyState.joinedAt = null;
    LobbyState.mode = 'connecting';
    LobbyState.cachedPlayerList = [];
    LobbyState.statusMessage = 'Connecting...';

    beginAuthFlow();   // defined in network.js
}

// =====================
// LOBBY LAYOUT PROVIDER
// =====================
// Single source of truth for ALL lobby geometry.
// Both processLobbyInput() and drawLobbyScreen() MUST read from this —
// never redeclare rects locally. (Fixes input/draw drift bug class.)

function getLobbyLayout() {
    const boxWidth = 200, boxHeight = 220, gap = 20;
    const startX = OFFSET_PLAY_X + (PLAY_WIDTH - (boxWidth * 4 + 40)) / 2;
    const startY = OFFSET_PLAY_Y + 140;
    const toggleY = startY + boxHeight + 40;

    const charRects = CHARACTER_ROSTER.map(function(c, i) {
        return createRect(startX + i * (boxWidth + gap), startY, boxWidth, boxHeight);
    });

    return {
        // Raw geometry values drawLobbyScreen() needs for interior sprite/text placement
        boxWidth: boxWidth,
        boxHeight: boxHeight,
        gap: gap,
        startX: startX,
        startY: startY,
        toggleY: toggleY,

        // Collision rects — one per interactive element
        charRects: charRects,
        confirmRect: createRect(OFFSET_PLAY_X + PLAY_WIDTH / 2 - 180 - 20, toggleY, 180, 50),

        releaseRect: createRect(OFFSET_PLAY_X + PLAY_WIDTH / 2 + 20, toggleY, 180, 50),
        startRect: createRect(OFFSET_PLAY_X + PLAY_WIDTH / 2 - 100, toggleY + 80, 200, 60),
        resetRect: createRect(OFFSET_PLAY_X + 20, toggleY + 85, 120, 45),
        exitRect: createRect(OFFSET_PLAY_X + PLAY_WIDTH - 120 - 20, toggleY + 85, 120, 45)
    };


}

// Single evaluator for the START/JOIN button — fixes the rejoin-mode drift.
// processLobbyInput() and drawLobbyScreen() BOTH call this. Neither side
// can ever render one condition while acting on another.
function getLobbyCanStart() {
    return LobbyState.rejoinMode ? evaluateJoinConditions() : evaluateStartConditions();
}

// Encodes the justClicked discipline into one named helper so future
// buttons can't forget the pattern. Generic enough to migrate to
// collision.js / input.js /utils_Gen.js later — keep it here until phase-transition UI exists.
function wasClicked(point, rect) {
    return pointRectCollision(point, rect) && InputState.mouse.justClicked;
}


// =====================
// INPUT HANDLING
// =====================

function processLobbyInput() {
    if (GameState.phase !== PHASE.LOBBY) return;
    if (!isLobbyReady()) {
        return; // Reject early click registrations until auth/offline modes land
    }

    const layout = getLobbyLayout();
    const mousePoint = { x: InputState.mouse.x, y: InputState.mouse.y };

    // ✓ Character cell detection (4 boxes, one row)
    for (let index = 0; index < layout.charRects.length; index++) {
        if (wasClicked(mousePoint, layout.charRects[index])) {
            handleCharacterClick(CHARACTER_ROSTER[index].name);
            return;
        }
    }

    // ✓ CONFIRM button
    if (wasClicked(mousePoint, layout.confirmRect)) {
        handleConfirm();
        return;
    }

    // ✓ RELEASE button
    if (wasClicked(mousePoint, layout.releaseRect)) {
        handleRelease();
        return;
    }

    // ✓ START / JOIN BUTTON
    if (wasClicked(mousePoint, layout.startRect) && getLobbyCanStart()) {
        if (LobbyState.rejoinMode) joinLiveGame();   // defined in network.js (Step 3)
        else startLobbyGame();
        return;
    }

    // ✓ HOST HARD RESET BUTTON (runs NukeRTDB)
    if (LobbyState.isHost && wasClicked(mousePoint, layout.resetRect)) {
        if (typeof NukeRTDB === 'function') NukeRTDB();
        return;
    }

    // ✓ EXIT BUTTON
    if (wasClicked(mousePoint, layout.exitRect)) {
        handleLobbyExit();
        return;
    }
}


/**
 * Centralized game launch dispatcher. Works identically in online/offline modes.
 */
function startLobbyGame() {
    console.log("[LOBBY] Starting game transition...");

    if (isOnline()) {
        // Authoritatively set the root hostUid and phase simultaneously
        firebase.database().ref(PATHS.hostUID()).set(LobbyState.uid);
        firebase.database().ref(PATHS.gamePhase()).set(PHASE.EXPLORATION);
    } else {
        console.log("[OFFLINE DEV] Launching local match directly.");
        initiatePhaseTransition(PHASE.LOBBY, PHASE.EXPLORATION);
    }
}


// =====================
// PLAYER ACTIONS
// =====================

function handleCharacterClick(charName) {
    if (LobbyState.isConfirmed) return;

    // Clicking your own pick toggles it off
    if (LobbyState.myCharacter === charName) {
        releaseCharacter();
        return;
    }

    // Blocked only if SOMEONE ELSE holds it
    if (LobbyState.reservedCharacters.indexOf(charName) !== -1) {
        triggerAudioFx('laser', 0.1);
        return;
    }

    claimCharacter(charName, false);
    triggerAudioFx('menuSelect1', 0.3);
}

function handleConfirm() {
    if (!LobbyState.myCharacter || LobbyState.isConfirmed) return;
    confirmCharacter();
}

function handleRelease() {
    if (!LobbyState.myCharacter) return;
    releaseCharacter();
}

/**
 * Unified claim path. Works identically in all three modes:
 *  - connecting / offline : local state only
 *  - online               : transactional lock + profile write
 */
function claimCharacter(charName, confirmed) {
    if (isOnline()) {
        // optimistic local write FIRST
        LobbyState.myCharacter = charName;
        LobbyState.isConfirmed = confirmed === true;
        if (!confirmed) return
        commitSelectionToServer(charName, confirmed === true);
        return;
        
    }
    LobbyState.myCharacter = charName;
    LobbyState.isConfirmed = confirmed === true;
    LobbyState.reservedCharacters = [charName];
}

function confirmCharacter() {
    if (!LobbyState.myCharacter) return;     // ← ADDED: must have a character selected
    LobbyState.isConfirmed = true;
    if (isOnline()) {
        commitSelectionToServer(LobbyState.myCharacter, true);  // ← character + confirmed
    }
    triggerAudioFx('menuSelect1', 0.5);
}

function releaseCharacter() {
    if (isOnline()) {
        releaseCharacterOnServer(LobbyState.myCharacter);
    }
    LobbyState.myCharacter = null;
    LobbyState.isConfirmed = false;
    if (!isOnline()) LobbyState.reservedCharacters = [];
    triggerAudioFx('menuSelect2', 0.2);
}



// =====================
// HELPER FUNCTIONS
// =====================

function evaluateJoinConditions() {
    return (LobbyState.myCharacter !== null && LobbyState.isConfirmed);
}

function evaluateStartConditions() {
    // ---- OFFLINE: solo launch ----
    if (!isOnline()) {
        return evaluateJoinConditions();
    }

    // ---- ONLINE: server truth only ----
    if (!LobbyState.isHost) return false;
    if (!LobbyState.isConfirmed) return false;   // host must be ready to play

    const roster = LobbyState.cachedPlayerList;
    if (!roster || roster.length === 0) return false;

    const seen = new Set();
    let readyCount = 0;
    for (let i = 0; i < roster.length; i++) {
        const p = roster[i];
        if (!p.character || p.confirmed !== true) continue;   // unconfirmed = left behind, not blocking
        if (seen.has(p.character)) return false;              // duplicate char = genuine conflict
        seen.add(p.character);
        readyCount++;
    }
    return readyCount >= 1;
}













function handleLobbyExit() {
    console.log("[LOBBY] Exit clicked - reloading page");
    window.location.reload();
}

/*
function getLobbyStatusText() {
    const charName = LobbyState.myCharacter || "None";
    const totalReserved = LobbyState.reservedCharacters.length;
    const status = LobbyState.isHost ? "HOST" : "CLIENT";
    return `${status} • ${charName} | ${totalReserved}/4 Characters Taken`;
}
*/
// =====================
// DRAWING
// =====================

function drawLobbyScreen() {
    const offsetX = OFFSET_PLAY_X;
    const offsetY = OFFSET_PLAY_Y;
    const layout = getLobbyLayout();
    const boxWidth = layout.boxWidth;
    const boxHeight = layout.boxHeight;
    const startY = layout.startY;

    // HEADER
    drawLabel("SIDEQUEST MULTIPLAYER", offsetX + PLAY_WIDTH / 2, offsetY + 60, { font: "bold 28px monospace", pixel: true });
    drawLabel("Select Your Character", offsetX + PLAY_WIDTH / 2, offsetY + 95, { font: "16px monospace", pixel: true });

    // CHARACTER BOXES (4 columns, one row)
    for (let index = 0; index < layout.charRects.length; index++) {
        const char = CHARACTER_ROSTER[index];
        const x = layout.charRects[index].x;

        const isTaken = LobbyState.reservedCharacters.includes(char.name);
        const isMine = (LobbyState.myCharacter === char.name);

        // Box background
        drawRect(x, startY, boxWidth, boxHeight, { fill: "#222222" });

        if (isTaken && !isMine) {
            // TAKEN by someone else
            drawRect(x + 5, startY + 5, boxWidth - 10, boxHeight - 10, { stroke: "#666666", lineWidth: 2, lineDash: [5, 5] });
            drawLabel("TAKEN", x + boxWidth / 2, startY + boxHeight / 2, { font: "bold 24px monospace", color: "#888888", pixel: true });
            drawLabel(char.name, x + boxWidth / 2, startY + boxHeight / 2 + 30, { font: "14px monospace", color: "#666666", pixel: true });

        } else if (isMine) {
            // SELECTED by you
            drawRect(x + 5, startY + 5, boxWidth - 10, boxHeight - 10, { stroke: "#ffff00", lineWidth: 3 });

            // Character preview sprite from atlas sheet
            const spriteInfo = GENERAL_SPRITE_ATLAS[char.sprite];
            if (spriteInfo && Assets.images.sprites) {
                const renderX = (x + boxWidth / 2) - (100 / 2);
                const renderY = (startY + 100) - (100 / 2);
                drawSpritePx(Assets.images.sprites, char.sprite, renderX, renderY, 100 / TILE_SIZE, 100 / TILE_SIZE);
            }
            drawLabel(char.name, x + boxWidth / 2, startY + 40, { font: "bold 16px monospace", pixel: true });
            drawLabel("YOUR CHOICE", x + boxWidth / 2, startY + 170, { font: "bold 16px monospace", pixel: true });

        } else {
            // AVAILABLE
            drawRect(x + 5, startY + 5, boxWidth - 10, boxHeight - 10, { stroke: "#555555", lineWidth: 2 });

            // Character preview sprite from atlas sheet
            const spriteInfo = GENERAL_SPRITE_ATLAS[char.sprite];
            if (spriteInfo && Assets.images.sprites) {
                const renderX = (x + boxWidth / 2) - (100 / 2);
                const renderY = (startY + 100) - (100 / 2);
                drawSpritePx(Assets.images.sprites, char.sprite, renderX, renderY, 100 / TILE_SIZE, 100 / TILE_SIZE);
            }
            drawLabel(char.name, x + boxWidth / 2, startY + 40, { font: "bold 16px monospace", pixel: true });
        }
    }

    // CONFIRM / RELEASE buttons
    const toggleY = layout.toggleY;
    const btnW = 180;
    const btnH = 50;

    // CONFIRM (TRUE)
    const trueBtnX = layout.confirmRect.x;
    const hasSelection = (LobbyState.myCharacter !== null);
    const confirmColor = hasSelection ? "#00aa00" : "#333333";

    drawRect(trueBtnX, toggleY, btnW, btnH, { fill: confirmColor, stroke: hasSelection ? "#00ff00" : null, lineWidth: hasSelection ? 2 : 1 });
    drawLabel("CONFIRM", trueBtnX + btnW / 2, toggleY + 30, { font: "bold 18px monospace", pixel: true });

    if (hasSelection) {
        drawRect(trueBtnX + 2, toggleY + 2, btnW - 4, btnH - 4, { stroke: "#00ff00", lineWidth: 2 });
    }

    // RELEASE (FALSE)
    const falseBtnX = layout.releaseRect.x;
    const releaseColor = hasSelection ? "#aa0000" : "#333333";

    drawRect(falseBtnX, toggleY, btnW, btnH, { fill: releaseColor, stroke: hasSelection ? "#ff0000" : null, lineWidth: hasSelection ? 2 : 1 });
    drawLabel("RELEASE", falseBtnX + btnW / 2, toggleY + 30, { font: "bold 18px monospace", pixel: true });

    if (hasSelection) {
        drawRect(falseBtnX + 2, toggleY + 2, btnW - 4, btnH - 4, { stroke: "#ff0000", lineWidth: 2 });
    }

    // START / JOIN BUTTON — same evaluator as the input side
    const startBtnW = 200;
    const startBtnH = 60;
    const startBtnX = layout.startRect.x;
    const startBtnY = layout.startRect.y;
    const canStart = getLobbyCanStart();

    drawRect(startBtnX, startBtnY, startBtnW, startBtnH, { fill: canStart ? "#00aa00" : "#444444" });
    drawLabel(LobbyState.rejoinMode ? "JOIN GAME" : "START GAME", startBtnX + startBtnW / 2, startBtnY + 36, { font: "bold 20px monospace", color: canStart ? "#ffffff" : "#888888", pixel: true });

    if (canStart) {
        drawRect(startBtnX + 2, startBtnY + 2, startBtnW - 4, startBtnH - 4, { stroke: "#ffff00", lineWidth: 3 });
    }


    // HOST RESET BUTTON (mirrored left of START GAME)
    if (LobbyState.isHost) {
        const resetBtnW = layout.resetRect.w;
        const resetBtnH = layout.resetRect.h;
        const resetBtnX = layout.resetRect.x;
        const resetBtnY = layout.resetRect.y;

        drawRect(resetBtnX, resetBtnY, resetBtnW, resetBtnH, { fill: "#cc0000" });
        drawLabel("RESET", resetBtnX + resetBtnW / 2, resetBtnY + 28, { font: "16px monospace", pixel: true });
        drawRect(resetBtnX + 2, resetBtnY + 2, resetBtnW - 4, resetBtnH - 4, { stroke: "#ffffff", lineWidth: 1 });
    }

    // EXIT BUTTON
    const exitBtnW = 120;
    const exitBtnH = 45;
    const exitBtnX = layout.exitRect.x;
    const exitBtnY = layout.exitRect.y;

    drawRect(exitBtnX, exitBtnY, exitBtnW, exitBtnH, { fill: "#cc0000" });
    drawLabel("EXIT", exitBtnX + exitBtnW / 2, exitBtnY + 28, { font: "16px monospace", pixel: true });
    drawRect(exitBtnX + 2, exitBtnY + 2, exitBtnW - 4, exitBtnH - 4, { stroke: "#ffffff", lineWidth: 1 });


    // INSTRUCTIONS & CONTROLS LEGEND
    const infoX = offsetX + PLAY_WIDTH / 2;
    const baseY = startBtnY + startBtnH + 90;

    drawLabel("HOW TO PLAY", infoX, baseY, { font: "bold 16px monospace", color: "#ffff00", pixel: true });
    drawLabel("MOVE: WASD / Arrows   •   PAUSE: P or Esc", infoX, baseY + 28, { font: "14px monospace", color: "#cccccc", pixel: true });
    drawLabel("TAP CLICK: Fire   •   HOLD 1s: Shield   •   HOLD 2s: Charged Shot", infoX, baseY + 52, { font: "14px monospace", color: "#cccccc", pixel: true });
    //drawLabel("GOAL: Work together across rooms, match color gates, and defeat the Boss", infoX, baseY + 80, { font: "14px monospace", color: "#88ccff", pixel: true });
    drawLabel("Click character to select • CONFIRM locks choice • Host clicks START GAME", infoX, offsetY + 855, { font: "13px monospace", color: "#888888", pixel: true });

}

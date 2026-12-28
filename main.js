//main.js
"use strict";

let gameCanvas;
let ctx;


// =====================
// INITIALIZATION
// =====================
function initCanvas() {
    gameCanvas = document.getElementById("gameCanvas");
    if (!gameCanvas) {
        console.error("[MAIN] Canvas element not found!");
        return false;
    }
    ctx = gameCanvas.getContext("2d");
    console.log("[MAIN] Canvas initialized");
    return true;
}

async function initGameState() {
    
    //GameState.phase = PHASE.EXPLORATION;
    //GameState.phase = PHASE.STATE_PUZZLE
    //GameState.phase = PHASE.LOBBY

    //(SHD) Iniital spawn point need to be revised
    const centerX = OFFSET_PLAY_X + (PLAY_WIDTH / 2);
    const centerY = OFFSET_PLAY_Y + (PLAY_HEIGHT / 2);
    
    //(SHD) will need to revise to use playerObj.js and 
    GameState.player = null
    GameState.playerArr = [];
    
    //(SHD) .currentParsedPuzzle should be added to GameState global variable instead of appended at setup
    /*
    try {
        
        GameState.currentParsedPuzzle = parsePuzzleString(testPzl_1);
        console.log("[MAIN] Puzzle loaded:", GameState.currentParsedPuzzle.width, "×", GameState.currentParsedPuzzle.height);
    } catch (err) {
        console.error("[MAIN] Failed to load puzzle:", err.message);
    }
    */
}



// =====================
// PUBLIC INITIALIZATION
// =====================
async function initGame() {
    console.log("%c[MAIN] Starting initialization...", "color: #00ff00; font-weight: bold;");

    // 1. Canvas setup
    if (!initCanvas()) return;

    // 2. Load assets (NEW - added before game state & parsing)
    try {
        await loadAssets();
        console.log("%c[MAIN] Assets loaded successfully!", "color: #00ff00;");
    } catch (assetLoadError) {
        console.error("[MAIN] Fatal: Failed to load assets. Cannot continue.");
        return;  // Abort initialization
    }

    // 3. Game state & puzzle parsing (was 2, shifted down)
    await initGameState();
    
    // 4. Bind input handlers
    bindInputEvents();  // Connect keyboard/mouse handlers
    
    // 5. Initilzie lookup tables and global colliders
    initializeLookupTables()
    
    // 6. Start network connection
    
    
   
    // 7. Start game loop
    initiateGameLoop();

    // 8. Flush final NPC poses on tab close / page unload
    window.addEventListener('pagehide', function() {
        if (GameState.player && GameState.player.roomId && typeof persistFinalNpcPoses === 'function') {
            persistFinalNpcPoses(GameState.player.roomId);
        }
    });
    
    console.log("%c[MAIN] Game ready!", "color: #00ff00; font-weight: bold;");

}

// Run when page loads
window.addEventListener("load", initGame);
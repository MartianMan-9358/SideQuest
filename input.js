//input.js
"use strict";



// =====================
// KEYBOARD & MOUSE
// =====================
// In input.js — Keep DOM event collection pure

function bindInputEvents() {
    window.addEventListener('keydown', e => {
        const key = e.key.toLowerCase();
        InputState.keys[key] = true;
        if (['w','a','s','d','arrowup','arrowleft','arrowdown','arrowright'].includes(key)) {
            e.preventDefault();
        }

        // ⏸️ Pause toggle — e.repeat guards against OS key auto-repeat
        if (!e.repeat && (key === 'p' || key === 'escape')) {
            requestToggleGlobalPause();
        }
    });

    window.addEventListener('keyup', e => {
        InputState.keys[e.key.toLowerCase()] = false;
    });

    window.addEventListener('mousemove', e => {
        const rect = gameCanvas.getBoundingClientRect();
        const scaleX = CV_WIDTH / rect.width;
        const scaleY = CV_HEIGHT / rect.height;
        
        InputState.mouse.x = (e.clientX - rect.left) * scaleX;
        InputState.mouse.y = (e.clientY - rect.top) * scaleY;
    });

    window.addEventListener('mousedown', e => {
        if (e.button === 0) { // Left click
            // 🌟 Only trip if it wasn't already held down
            if (!InputState.mouse.leftDown) {
                InputState.mouse.justClicked = true; 
            }
            InputState.mouse.leftDown = true;
        }
    });

    window.addEventListener('mouseup', e => {
        if (e.button === 0) {
            InputState.mouse.leftDown = false;
            InputState.mouse.justReleased = true;
        }
    });


    window.addEventListener('contextmenu', e => e.preventDefault());
    console.log("[INPUT] Keyboard and mouse bound cleanly");
}


// =====================
// GET PLAYER MOVEMENT VECTOR
// =====================
// input.js — Derived magnitude (never stored on Player)
function calculateEffectiveSpeed(player) {
    let multiplier = 1.0;

    // Status debuffs stack multiplicatively
    if (player.isExhausted) multiplier *= 0.50;
    if (player.isPetrified || player.isFrozen) multiplier = 0;   // Hard stop wins over all

    // Future buffs go here (speed potions, dash, etc.)
    // if (player.hasSpeedBoost) multiplier *= 1.5;

    // Safety clamp — shields against bad future modifiers
    multiplier = Math.max(0, multiplier);

    return MOVEMENT.SPEED * multiplier;
}


function getPlayerMovementVector() {
    if (!GameState.inputAllowed || GameState.isGlobalPaused || !GameState.player || GameState.player.isIncapacitated()) {
        return { x: 0, y: 0 };
    }


    let dx = 0;
    let dy = 0;

    // Read active input tracking states
    if (InputState.keys['w'] || InputState.keys['arrowup']) dy -= 1;
    if (InputState.keys['s'] || InputState.keys['arrowdown']) dy += 1;
    if (InputState.keys['a'] || InputState.keys['arrowleft']) dx -= 1;
    if (InputState.keys['d'] || InputState.keys['arrowright']) dx += 1;

    
    // STEP 1: Direction — invert if vertigo
    if (GameState.player.isVertigo) {
        dx = -dx;
        dy = -dy;
    }

    // STEP 2: Direction — normalize diagonals
    if (dx !== 0 && dy !== 0) {
        dx *= InvSqrt2;
        dy *= InvSqrt2;
    }

    // STEP 3: Magnitude — derived fresh each frame
    const targetSpeed = calculateEffectiveSpeed(GameState.player);

    return { x: dx * targetSpeed, y: dy * targetSpeed };
    
}


// ============================================================
// TAB VISIBILITY HANDLER — local suspension + focus recovery
// ============================================================

document.addEventListener('visibilitychange', function() {
    if (document.hidden) {
        // Safety valve: wipe held keys/buttons so the local avatar
        // doesn't resume walking into a wall when the loop returns.
        InputState.keys = {};
        if (InputState.mouse) {
            InputState.mouse.leftDown = false;
            InputState.cancelMouseHold();
        }
        console.log("🎮 [FOCUS] Tab hidden. Input flags cleared.");
    } else {
        if (typeof resyncAfterBackgroundReturn === 'function') {
            resyncAfterBackgroundReturn();
        }
    }
});


//export { bindInputEvents, getPlayerMovementVector };
//actor.js
"use strict";

/**
 * actor.js - Shared mover contract for Players and NPCs.
 * Anything that moves through the collision/network plumbing extends Actor.
 * Knockback (Part 4A) writes to .velocity — same contract peers already mirror.
 */
class Actor {
    constructor(startX, startY, radius) {
        this.x = startX;
        this.y = startY;
        this.radius = radius;
        this.velocity = { x: 0, y: 0 };
        this.roomId = null;
        this.roomIdx = -1;
        this.active = true;

        // Knockback impulse (Part 4A) — decays via knockback.js each frame
        this.knockback = { x: 0, y: 0 };
        this.knockbackTimer = 0;
    }
}
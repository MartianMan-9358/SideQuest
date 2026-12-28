//physics.js
"use strict";

/**
 * physics.js — Impulse + decay layer on the shared Actor mover contract.
 * Writes ONLY to actor.knockback; existing resolvers (resolvePlayerCollisions /
 * resolvePlayerCircleCollisions) enforce geometry for free.
 */

/**
 * Applies an outward impulse from (sourceX, sourceY) onto the actor.
 * Adds to any knockback already in flight rather than overwriting it.
 */
function applyKnockback(actor, sourceX, sourceY, power) {
    if (!actor || !power) return;

    power *= KNOCKBACK.GLOBAL_SCALE;
    if (!power) return;   // scale can zero it out entirely

    const n = getNormalizedVector(sourceX, sourceY, actor.x, actor.y);
    // Degenerate guard: source dead-center on actor — punt straight back along aim
    if (n.x === 0 && n.y === 0) { n.x = 1; }

    if (!actor.knockback) actor.knockback = { x: 0, y: 0 };  // defensive: non-Actor mocks
    actor.knockback.x += n.x * power;
    actor.knockback.y += n.y * power;

    const maxKb = KNOCKBACK.MAX_SPEED || 420;
    const kbMag = Math.hypot(actor.knockback.x, actor.knockback.y);
    if (kbMag > 0 && kbMag > maxKb) {
        const scale = maxKb / kbMag;
        actor.knockback.x *= scale;
        actor.knockback.y *= scale;
    }

    actor.knockbackTimer = KNOCKBACK.DECAY_SECONDS;
}



/**
 * Per-frame exponential decay. Frame-rate independent.
 * Call once per simulated actor in update().
 */
function updateKnockback(actor, dtSeconds) {
    if (!actor || !actor.knockback) return;

    if (actor.knockbackTimer > 0) {
        actor.knockbackTimer = Math.max(0, actor.knockbackTimer - dtSeconds);
        const decay = Math.exp(-dtSeconds / KNOCKBACK.DECAY_SECONDS);
        actor.knockback.x *= decay;
        actor.knockback.y *= decay;
    }

    if (actor.knockbackTimer <= 0 ||
        getSquaredDistance(0, 0, actor.knockback.x, actor.knockback.y) <
        KNOCKBACK.MIN_SPEED * KNOCKBACK.MIN_SPEED) {
        actor.knockback.x = 0;
        actor.knockback.y = 0;
        actor.knockbackTimer = 0;
    }
}

/**
 * Returns the actor's knockback contribution to fold into this frame's
 * movement vector. Petrified actors are rigid — knockback cannot move them.
 */
function getKnockbackContribution(actor) {
    if (!actor || !actor.knockback || actor.isPetrified) return { x: 0, y: 0 };
    return { x: actor.knockback.x, y: actor.knockback.y };
}


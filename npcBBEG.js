"use strict";

/**
 * npcBBEG.js — Phase 3 Boss (BBEG): stationary reactionary turret.
 *
 * Spec §1: never moves along X/Y; only rotates (this.facing) and fires.
 * Spec §3: does nothing until damaged; every damaging hit flips the shield
 *          and interrupts + retargets any in-flight turn based on post-hit HP.
 * Spec §5: host is the only authority; guests replay turns deterministically
 *          from (fs, da, fv, ft0) with zero per-frame traffic.
 */

const BBEG_TURN_RATE         = (3 * TAU) / 2;   // rad/s (spec §1)
const BBEG_HP_PCT_TIER_HIGH  = 0.75;            // >= 75% maxHp -> Response #0
const BBEG_HP_PCT_TIER_LOW   = 0.25;            // 25%..75%     -> Response #1; < 25% -> #2
const BBEG_BOLT_SPAWN_R   = 0.875 * TILE_SIZE + 2; // 58px   (just outside 56px body)
const BBEG_NOVA_COUNT     = 12;
const BBEG_NOVA_SPAWN_R   = TILE_SIZE;             // 64px   (outside 56px body)
const BBEG_SWEEP_STEP_RAD = TAU / 16;        // fire 1 bolt every 22.5 deg traveled
const BBEG_OVERSHOOT_RAD  = TAU / 16;

class BBEG extends NPC {
    constructor(roomObj) {
        const cx = OFFSET_PLAY_X + PLAY_WIDTH / 2;    // 800 — arena center
        const cy = OFFSET_PLAY_Y + PLAY_HEIGHT / 2;   // 450
        super(roomObj, cx, cy, 'bbeg', null);

        this.uid = makeItemUid(roomObj.index, 'bbeg', 'BOSS');
        this.maxHp = this.hp;
        this.tx = 7;
        this.ty = 7;
        this.aiState = 'awake';       // never idles/wanders
        this.useDescriptor = true;

        // Spec §2: face the single open door (gate value !== 0)
        this.facing = this.computeSpawnFacing(roomObj);

        // Turn state — identical shape on host & guests (synced once per turn)
        this.turnFs = this.facing;   // facing at turn start
        this.turnDa = 0;             // signed total arc
        this.turnFv = 0;             // signed angular velocity (= sign(da) * TURN_RATE)
        this.turnFt0 = 0;            // server-ms turn start
        this.pendingAttack = null;   // 'counter' | 'sweep'
        this.nextSweepAngle = 0;     // angular travel threshold (rad) for next sweep bolt

    }

    computeSpawnFacing(roomObj) {
        for (let dir = 0; dir < 4; dir++) {
            if (roomObj.gates[dir] !== 0) {
                if (dir === DIR_N) return 0.75 * TAU;
                if (dir === DIR_E) return 0;
                if (dir === DIR_S) return 0.25 * TAU;
                if (dir === DIR_W) return 0.50 * TAU;
            }
        }
        return 0;   // defensive fallback: East
    }

    // ---- Body hitbox: radius TILE_SIZE (64px), NOT the 96–128px ring (spec §1)
    //toCircle() { return createCircle(this.x, this.y, TILE_SIZE); }
    toCircle() { return createCircle(this.x, this.y, this.radius); }

    // Stationary — never emits a movement descriptor
    describeMove() { return null; }

    // =====================================================================
    // TURN MATH — single source of truth; host and guests run identical code
    // =====================================================================
    computeFacingAt(nowMs) {
        if (!this.turnDa) return normalizeAngle(this.turnFs);
        const elapsedSec = Math.max(0, (nowMs - this.turnFt0) / 1000);
        const travel = this.turnFv * elapsedSec;
        if (Math.abs(travel) >= Math.abs(this.turnDa)) {
            return normalizeAngle(this.turnFs + this.turnDa);   // arrived
        }
        return normalizeAngle(this.turnFs + travel);
    }

    isTurnComplete(nowMs) {
        if (!this.turnDa) return true;
        const elapsedSec = Math.max(0, (nowMs - this.turnFt0) / 1000);
        return Math.abs(this.turnFv * elapsedSec) >= Math.abs(this.turnDa);
    }

    cancelTurn() {
        this.turnFs = this.facing;
        this.turnDa = 0;
        this.turnFv = 0;
        this.turnFt0 = 0;
        this.pendingAttack = null;
    }

    startTurn(signedArc, pendingAttack, nowMs) {
        this.turnFs = this.facing;   // caller froze this.facing at the interrupt point
        this.turnDa = signedArc;
        this.turnFv = (signedArc >= 0 ? 1 : -1) * BBEG_TURN_RATE;
        this.turnFt0 = nowMs;
        this.pendingAttack = pendingAttack;
        publishNpcDescriptor(this, this.roomId);   // ships fs/da/fv/ft0 + aa/ad
    }

    // =====================================================================
    // DAMAGE -> shield flip -> interrupt -> HP-tier response (spec §3)
    // =====================================================================
    applyDamage(amount, byUid) {
        if (this.aiState === 'dead' || !this.active) return;
        super.applyDamage(amount);
        if (this.aiState === 'dead') return;   // die() already cascaded (spec §5)

        const roomObj = getRoomByRoomName(this.roomId) || this.roomObjRef;

        // BBEG-MINION P2: room-wide group-defense alert (wall-clock expiry so leaving the room doesn't freeze it)
        if (roomObj) {
            roomObj.minionAlertUntil = serverNow() + (BBEG_MINION.ALERT_SEC * 1000);
            roomObj.minionAlertTarget = byUid || null;
        }



        // Spec §3: EVERY damaging hit reverses the shield — mid-turn and
        // below-75 included. (flipRotation re-anchors aa/ad and republishes.)
        if (roomObj && roomObj.bbegShield) roomObj.bbegShield.flipRotation();


        // Spec §3: interrupt current action, retarget from post-hit HP.
        // Freezing facing HERE is what makes mid-turn re-hits seamless:
        // startTurn() re-anchors from the frozen interrupt angle.
        const now = serverNow();
        this.facing = this.computeFacingAt(now);

        const attacker = this.resolveAttacker(byUid, roomObj);
        if (!attacker) return;   // nobody left to answer — hold position

        const targetAngle = Math.atan2(attacker.y - this.y, attacker.x - this.x);
        const hpRatio = (this.maxHp > 0) ? (this.hp / this.maxHp) : 0;

        if (hpRatio >= BBEG_HP_PCT_TIER_HIGH) {
            // ---- Response #0: single counter-shot at the attacker
            const delta = shortestAngleDelta(this.facing, targetAngle);
            if (Math.abs(delta) < 0.01) {
                this.fireVoidBolt(roomObj, this.facing);   // already on target
            } else {
                this.startTurn(delta, 'counter', now);
            }
        } else if (hpRatio >= BBEG_HP_PCT_TIER_LOW) {
            // ---- Response #1: overshoot sweep

            // Fires 1 bolt every TAU/16 rad traveled until reaching goal angle
            const delta = shortestAngleDelta(this.facing, targetAngle);
            const sign = (delta >= 0) ? 1 : -1;
            this.startTurn(delta + sign * BBEG_OVERSHOOT_RAD, 'sweep', now);
            this.nextSweepAngle = 0;   // fire at 0, TAU/16, 2*(TAU/16), ...
        } else {

            // ---- Response #2: fire 12-shot radial nova immediately, then turn toward attacker
            this.fireNova(roomObj);
            const delta = shortestAngleDelta(this.facing, targetAngle);
            if (Math.abs(delta) < 0.01) {
                this.cancelTurn();
                publishNpcDescriptor(this, this.roomId);
            } else {
                this.startTurn(delta, null, now);
            }
        }

    }

    resolveAttacker(byUid, roomObj) {
        if (byUid && GameState.playerArr) {
            for (let i = 0; i < GameState.playerArr.length; i++) {
                const p = GameState.playerArr[i];
                if (p && p.uid === byUid && p.active !== false) return p;
            }
        }
        return this.findNearestPC(roomObj);   // attacker ghosted/left — retarget nearest
    }

    // =====================================================================
    // HOST SIMULATION
    // =====================================================================
    update(dt, roomObj) {
        this.tickTimers(dt);
        this.checkContact(roomObj);   // body is unreachable while the ring stands; kept for shield-down play

        const now = serverNow();
        this.facing = this.computeFacingAt(now);
        const arrived = this.isTurnComplete(now);

        // Response #1: fire 1 bolt every TAU/16 rad traveled along the sweep
        if (this.pendingAttack === 'sweep' && this.turnDa) {
            const totalArc = Math.abs(this.turnDa);
            const traveled = Math.min(totalArc, Math.abs(this.turnFv) * Math.max(0, (now - this.turnFt0) / 1000));
            const sign = (this.turnDa >= 0) ? 1 : -1;

            while (this.nextSweepAngle <= traveled + 0.0001 && this.nextSweepAngle <= totalArc + 0.0001) {
                const fireAngle = normalizeAngle(this.turnFs + sign * this.nextSweepAngle);
                this.fireVoidBolt(roomObj, fireAngle);
                this.nextSweepAngle += BBEG_SWEEP_STEP_RAD;
            }
        }

        // Turn completion: fire Response #0 counter-shot on arrival, then reset
        if (arrived && this.turnDa) {
            if (this.pendingAttack === 'counter') {
                this.fireVoidBolt(roomObj, this.facing);
            }
            this.cancelTurn();
            publishNpcDescriptor(this, this.roomId);   // rest pose
        }

    }

    fireVoidBolt(roomObj, angle) {
        if (isNetworkReady() && !isHostClient()) return;
        const variant = PROJECTILE_VARIANTS.voidBBEG;
        const sx = this.x + Math.cos(angle) * BBEG_BOLT_SPAWN_R;
        const sy = this.y + Math.sin(angle) * BBEG_BOLT_SPAWN_R;
        const proj = new Projectile(roomObj.index, sx, sy,
            Math.cos(angle) * variant.speed, Math.sin(angle) * variant.speed,
            'npc:' + this.uid, 'NPC', variant, 'voidBBEG');
        proj.state = 3;
        roomObj.projectiles.push(proj);
        broadcastProjectileSpawn(proj, roomObj.roomId, roomObj.index);
        triggerAudioFx('laser', 0.5, roomObj.roomId);
    }

    fireNova(roomObj) {
        if (isNetworkReady() && !isHostClient()) return;
        const variant = PROJECTILE_VARIANTS.voidBBEG;
        for (let i = 0; i < BBEG_NOVA_COUNT; i++) {
            const fa = (i * TAU / BBEG_NOVA_COUNT) + this.facing;
            const sx = this.x + Math.cos(fa) * BBEG_NOVA_SPAWN_R;   // br = 72 (spec §4)
            const sy = this.y + Math.sin(fa) * BBEG_NOVA_SPAWN_R;
            const proj = new Projectile(roomObj.index, sx, sy,
                Math.cos(fa) * variant.speed, Math.sin(fa) * variant.speed,
                'npc:' + this.uid, 'NPC', variant, 'voidBBEG');
            proj.state = 3;
            roomObj.projectiles.push(proj);
            broadcastProjectileSpawn(proj, roomObj.roomId, roomObj.index);
        }
        triggerAudioFx('laser', 0.5, roomObj.roomId);
    }


    // ---- Projectile body hits: requires Magic Wand ('starRadiant' / 'starTrail') ----
    onProjectileHit(proj, canDealDamage) {
        if (this.aiState === 'dead' || !this.active) return { consumed: false };
    
        const isWandShot = (proj.variantKey === 'starRadiant' || proj.variantKey === 'starTrail');
        if (!isWandShot) {
            triggerAudioFx('bbegAbsorb', null, this.roomId);
            return { consumed: true }; // Blocked: Magic Wand required to damage BBEG
        }

        const dmg = (typeof proj.damage === 'number') ? proj.damage : 10;
        if (canDealDamage) {
            this.applyDamage(dmg, proj.ownerID === 'local' ? GameState.player.uid : proj.ownerID);
        } else {
            this.flashTimer = this.hitFlashDuration;    // guest local prediction only
            if (proj.ownerID === 'local') {
                reportNpcHitToAuthority(this.roomId, this.uid, dmg);
            }
        }
        return { consumed: true };   // body (64px) is solid — never pass through
    }

    getDeathVisual() {
        const base = super.getDeathVisual();
        base.isBoss = true;
        base.color = '#e14dda';
        return base;
    }

    // ---- HOST death path: shield + minion cascade. Guests go through applyRemoteNpcDeath. ----
    onDeath(roomObj) {
        if (roomObj && roomObj.bbegShield) roomObj.bbegShield.remove();
        if (roomObj && Array.isArray(roomObj.NPCs)) {
            for (let i = 0; i < roomObj.NPCs.length; i++) {
                const n = roomObj.NPCs[i];
                if (n && n.npcType === 'bbegMinion' && n.active && n.aiState !== 'dead') {
                    if (n.cancelMove) n.cancelMove();
                    n.die();
                }
            }
        }
        if (typeof scheduleGalleryTransition === 'function') {
            scheduleGalleryTransition();
        }
    }



    // =====================================================================
    // POSE SYNC — turn descriptors only; they change once per turn
    // =====================================================================
    getNpcPoseExtras() {
        // FIX (review #1): aa/ad MUST be included here — publishNpcDescriptor()
        // .set(d)s the RTDB node, so omitting them would wipe the shield's
        // rotation anchor on every turn start/end publish.
        const roomObj = getRoomByRoomName(this.roomId) || this.roomObjRef;
        const shield = (roomObj && roomObj.bbegShield) ? roomObj.bbegShield : null;
        return {
            fs:  this.turnFs,
            da:  this.turnDa,
            fv:  this.turnFv,
            ft0: this.turnFt0,
            aa:  shield ? shield.anchorAngle : 0,
            ad:  shield ? shield.rotDir : 1
        };
    }

    applyPoseExtras(d) {
        if (typeof d.fs === 'number')  this.turnFs  = d.fs;
        if (typeof d.da === 'number')  this.turnDa  = d.da;
        if (typeof d.fv === 'number')  this.turnFv  = d.fv;
        if (typeof d.ft0 === 'number') this.turnFt0 = d.ft0;
    }

    // =====================================================================
    // GUEST REPLAY (spec §5: deterministic, zero per-frame traffic)
    // =====================================================================
    applyNpcDescriptor(d) {
        if (!d || typeof d.ts !== 'number') return;
        if (d.ts < (this.lastAdoptTs || 0)) return;
        this.lastAdoptTs = d.ts;

        if (typeof d.hp === 'number') {
            if (d.hp < this.hp) this.flashTimer = this.hitFlashDuration;
            this.hp = d.hp;
            if (d.hp <= 0 && this.aiState !== 'dead') {
                this.aiState = 'dead';
                this.active = false;   // host broadcasts a formal death event too
                return;
            }
        }
        if (d.s && d.s !== 'dead') this.aiState = d.s;
        this.applyPoseExtras(d);

        // Shield anchor (change-detected on the shield itself)
        const roomObj = getRoomByRoomName(this.roomId) || this.roomObjRef;
        if (roomObj && roomObj.bbegShield &&
            typeof roomObj.bbegShield.applyAnchor === 'function') {
            roomObj.bbegShield.applyAnchor(d.aa, d.ad, d.ts);
        }
    }

    updateRemoteVisuals(dt, roomObj) {
        super.updateRemoteVisuals(dt, roomObj);
        this.tickTimers(dt);
        this.facing = this.computeFacingAt(serverNow());   // smooth per-frame replay
    }

    // =====================================================================
    // RENDER — sprite faces East (0 rad) by default; rotate by this.facing
    // =====================================================================
    draw() {
        if (this.aiState === 'dead' || !this.active) return;

        const spriteInfo = GENERAL_SPRITE_ATLAS.BBEG;
        const w = spriteInfo.dw * TILE_SIZE;
        const h = spriteInfo.dh * TILE_SIZE;

        ctx.save();
        ctx.translate(this.x, this.y);
        ctx.rotate(this.facing);
        if (npcHitFlashActive(this)) {
            const neg = getNegativeSprite('BBEG');
            if (neg) drawSpriteCentered(neg, null, 0, 0, w, h);
            else drawSpriteCentered(Assets.images.sprites, spriteInfo, 0, 0, w, h);
        } else {
            drawSpriteCentered(Assets.images.sprites, spriteInfo, 0, 0, w, h);
        }
        ctx.restore();
    }
}

// ==============================================================================
// DEPLOYMENT
// ==============================================================================
function deployPhase3BBEG(rooms) {
    for (let i = 0; i < rooms.length; i++) {
        const roomObj = rooms[i];
        if (!roomObj || !isBBEGRoom(roomObj.roomId)) continue;
        if (!roomObj.NPCs) roomObj.NPCs = [];
        if (roomObj.NPCs.some(n => n && n.npcType === 'bbeg')) return;  // no double-spawn
        const boss = new BBEG(roomObj);
        roomObj.NPCs.push(boss);
        roomObj.bbegShield = new BBEGShield(boss, roomObj);
        for (let sid = 1; sid <= BBEG_MINION.COUNT; sid++) {
            roomObj.NPCs.push(new BBEGMinion(roomObj, sid));
        }
        console.log('[BBEG] Boss turret + 4 color minions deployed');
        return;

    }
}
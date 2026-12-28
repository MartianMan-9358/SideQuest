// class NPC extends Actor {
//     gets: x, y, radius, velocity, roomId, roomIdx, active from Actor
//     adds: npcType, aiState, hp/mp, despawn handling
//     this.knockback, blended pre-resolution.
// }

//(SHD) for NPCs once developed:
// Inside a future NPC melee/charge attack, when the attack connects:
/*
if (npc.attackConfig.kbPower) {
    applyKnockback(victim, npc.x, npc.y, npc.attackConfig.kbPower);
}
*/

/*
    (SHD) - need to add somethign for drop Objects. When some NPCs die, they drop something.
*/

/*
    SEE TRAP DOCUMENTATION
    until function like checkProjVsNPCs is implmented for NPCs, 
    trap projectiles will hurt NPCs, unless a guard line such as 
    hostility logic consideration: the ownerType === 'TRAP' || areStatesOpposing(...) 
    is added. 
*/



// npcObjs.js
"use strict";

/**
 * npcObjs.js — Generic NPC contract + species implementations (Rev 3.0 §5).
 *
 * ENGINE CONTRACT — every species implements:
 *   npc.update(dt, roomObj)                  — species-owned FSM & movement
 *   npc.describeMove()                       — {fx,fy,toTx,toTy,durationMs,windupMs?,tp?} or null; networking is inherited
 *   npc.onProjectileHit(proj, canDealDamage) — returns { consumed: bool }
 *   npc.draw()                               — species owns disguise/render logic
 *   npc.active                               — shared Actor field; false = gone
 *   npc.useDescriptor                        — set true in species constructor to enable descriptor sync
 *
 * OPTIONAL HOOKS:
 *   npc.getBlockerShape()                    — rect for buildActiveBarriers, or null
 *   npc.getNpcPoseExtras()                   — extra synced fields for descriptor TX (prefix keys like 'fa'; never collide with fx/fy/tx/ty/t0/dur/s/hp/ts/wu/tp)
 *   npc.applyPoseExtras(d)                   — ingest extra synced fields on descriptor RX
 *   npc.updateRemoteVisuals(dt, roomObj)     — guest-side replay/animation ticks (if overridden, must call super when useDescriptor is true)
 *   npc.onDeath(roomObj)                     — species-specific death side effects
 *   npc.isTargetVisible(roomObj, pc)         — override for LOS / stealth checks
 *   npc.isContainerOpened()                  — true when container loot can spill
 *   npc.getReservedTile()                    — { tx, ty } if reserving a grid tile
 *   npc.getRenderLayer()                     — 'floor' | 'actor' | 'wall'
 *   npc.applyCycleAnchor(wrapAt)             — optional: sync self-timed cycle clock from absolute server timestamp


 *
 * REMOTE-CLIENT CONTRACT:
 *   Non-authority clients do NOT run npc.update(). They replay descriptors via
 *   npc.applyNpcDescriptor(d) and npc.updateRemoteVisuals(dt, roomObj), tick
 *   timers via npc.tickTimers(dt), and run checkContact() when aiState !== 'idle'
 *   and isRemoteNpcPoseFresh(npc.uid) is true.
 */

class NPC extends Actor {
    constructor(roomObj, startX, startY, npcType = 'generic', radiusOverride = null) {
        const cfg = (typeof NPC_CONFIG !== 'undefined' && NPC_CONFIG[npcType]) ? NPC_CONFIG[npcType] : {};
        const resolvedRadius = (radiusOverride !== null) ? radiusOverride : safeNpcField(cfg, 'radius', 32);

        super(startX, startY, resolvedRadius);

        this.npcType = npcType;
        this.aiState = 'idle';
        this.uid = null;
        this.roomIdx = roomObj.index;
        this.roomId = roomObj.roomId;
        this.cx = startX;
        this.cy = startY;

        // Shared combat & lifecycle config
        this.hp = safeNpcField(cfg, 'hp', 1);
        this.maxHp = this.hp;
        this.hitFlashDuration = safeNpcField(cfg, 'hitFlashSec', 0.12);
        this.contactDamage = safeNpcField(cfg, 'contactDamage', 0);
        this.contactKbPower = safeNpcField(cfg, 'contactKbPower', 0);
        this.contactCooldownSec = safeNpcField(cfg, 'contactCooldownSec', 1.0);
        this.contactSkinPx = safeNpcField(cfg, 'contactSkinPx', 4);
        this.deathSound = safeNpcField(cfg, 'deathSound', null);
        this.deathVolume = safeNpcField(cfg, 'deathVolume', 0.6);
        this.deathColor = safeNpcField(cfg, 'deathColor', '#ffffff');

        // Shared FSM perception & attack config
        this.aggroRadius = safeNpcField(cfg, 'aggroRadius', 220);
        this.leashRadius = safeNpcField(cfg, 'leashRadius', 480);
        this.attackRange = safeNpcField(cfg, 'attackRange', 28);
        this.attackCooldownSec = safeNpcField(cfg, 'attackCooldownSec', 1.0);

        // Runtime timers
        this.flashTimer = 0;
        this.attackCooldownTimer = 0;
        this.contactCooldowns = {};
        this.drop = null;
        
        this.remoteHop = null;
        this.lastAdoptTs = 0;
        this.lastDescMoveKey = null;
        this.pendingColdStartDesc = null;
        this.useDescriptor = false;
        this.facing = 0;

    }

    getRoomObj() {
        return GameState.roomObjArr[this.roomIdx] ||
               this.roomObjRef ||
               (typeof getRoomByRoomName === 'function' ? getRoomByRoomName(this.roomId) : null) ||
               (typeof getRoomObjByNpcUid === 'function' ? getRoomObjByNpcUid(this.uid) : null);
    }
    toCircle()   { return createCircle(this.x, this.y, this.radius); }


    // --------------------------------------------------------------------------
    // 5.2 Shared Combat & Timers
    // --------------------------------------------------------------------------
    tickTimers(dt) {
        if (this.flashTimer > 0) {
            this.flashTimer = Math.max(0, this.flashTimer - dt);
        }
        if (this.attackCooldownTimer > 0) {
            this.attackCooldownTimer = Math.max(0, this.attackCooldownTimer - dt);
        }
        for (const uid in this.contactCooldowns) {
            if (this.contactCooldowns[uid] > 0) {
                this.contactCooldowns[uid] = Math.max(0, this.contactCooldowns[uid] - dt);
            }
        }
    }

    applyDamage(amount) {
        if (this.aiState === 'dead') return;
        if (this.aiState === 'idle') this.wake();
        this.hp = Math.max(0, this.hp - amount);
        this.flashTimer = this.hitFlashDuration;
        if (this.hp <= 0) this.die();
    }

    die() {
        if (this.aiState === 'dead') return;
        this.aiState = 'dead';
        this.active = false;
        this.hop = null;
        this.glide = null;

        const roomObj = this.getRoomObj();

        if (roomObj && typeof spawnNpcDeathFX === 'function') {
            spawnNpcDeathFX(roomObj, this);
        }

        if (typeof this.onDeath === 'function') {
            this.onDeath(roomObj);
        }

        if (this.deathSound) {
            triggerAudioFx(this.deathSound, this.deathVolume, this.roomId);
        }

        if (roomObj) {
            if (typeof broadcastNpcDeath === 'function') {
                broadcastNpcDeath(roomObj, this);
            } else if (typeof broadcastCrimicDeath === 'function') {
                broadcastCrimicDeath(roomObj, this);
            }

            if (this.drop) {
                spawnCrateDropItem(roomObj, this);
            }
        }



        console.log(`[NPC:${this.npcType}] ${this.uid} died${this.drop ? ' — drop spilled' : ''}`);
    }

    findNearestPC(roomObj) {
        let best = null;
        let bestD = Infinity;
        forEachPlayerInRoom(roomObj.roomId, (p) => {
            if (p.isDying || p.isPetrified || p.isFrozen || p.isTrapped) return; // incapacitated PCs: never aggro/aim targets
            const d = getSquaredDistance(this.x, this.y, p.x, p.y);
            if (d < bestD) { bestD = d; best = p; }
        });
        return best;
    }

    // Shared idle-wander step when all players in the room are incapacitated.
    // Avoids bouncing back to (lastTx, lastTy) unless trapped in a dead end.
    pickRandomOpenNeighbor(roomObj) {
        const dirs = [
            { dx: 0, dy: -1 }, { dx: 1, dy: 0 },
            { dx: 0, dy: 1 },  { dx: -1, dy: 0 }
        ];
        const open = [];
        for (let i = 0; i < dirs.length; i++) {
            const nx = this.tx + dirs[i].dx;
            const ny = this.ty + dirs[i].dy;
            if (isNpcTileOpen(roomObj, nx, ny, this)) {
                open.push({ tx: nx, ty: ny });
            }
        }
        if (open.length === 0) return null;

        // Filter out the previous tile when other directions are available
        const forward = open.filter(t => !(t.tx === this.lastTx && t.ty === this.lastTy));
        const pool = (forward.length > 0) ? forward : open;

        return pool[Math.floor(Math.random() * pool.length)];
    }




    checkContact(roomObj) {
        if (this.isTeleporting()) return;

        if (this.contactDamage <= 0 && this.contactKbPower <= 0) return;

        for (let i = 0; i < GameState.playerArr.length; i++) {
            const pc = GameState.playerArr[i];
            if (!pc || !pc.active || pc.roomId !== roomObj.roomId) continue;
            if ((this.contactCooldowns[pc.uid] || 0) > 0) continue;
            if (!this.canContactVictim(pc)) continue;

            const touchDist = this.radius + pc.radius + this.contactSkinPx;
            if (getDistance(this.x, this.y, pc.x, pc.y) > touchDist) continue;

            if (this.contactKbPower > 0) {
                applyKnockback(pc, this.x, this.y, this.contactKbPower);
            }
            this.contactCooldowns[pc.uid] = this.contactCooldownSec;

            const isLethal = isLocalPlayer(pc) && this.contactDamage > 0 && (pc.hp - this.contactDamage) <= 0;

            if (typeof this.onContactVictim === 'function') this.onContactVictim(pc);

            if (this.contactDamage > 0 && typeof pc.triggerHitFlash === 'function') {
                pc.triggerHitFlash();
            }

            if (isLocalPlayer(pc) && this.contactDamage > 0) {
                pc.hp = Math.max(0, pc.hp - this.contactDamage);
                console.log(`[NPC:${this.npcType}] Contact hit on ${pc.name} (HP: ${pc.hp})`);
                if (isLethal) pc.handleDeath();
            }


        }
    }


    // --------------------------------------------------------------------------
    // 5.3 FSM Plumbing
    // --------------------------------------------------------------------------
    transitionTo(nextState) {
        if (this.aiState === 'dead' || this.aiState === nextState) return;
        const prevState = this.aiState;
        this.aiState = nextState;
        if (typeof DEBUG_MODE !== 'undefined' && DEBUG_MODE) {
            console.log(`[FSM:${this.npcType}] ${this.uid}: ${prevState} → ${nextState}`);
        }
    }

    isTargetVisible(roomObj, pc) {
        if (!pc) return false;
        const dist = getDistance(this.x, this.y, pc.x, pc.y);
        return dist <= (this.radius + pc.radius + this.aggroRadius);
    }

    wake() {
        if (this.aiState !== 'idle') return;
        this.transitionTo('awake');
        this.repathTimer = 0;
        //triggerAudioFx('bubblePop', 0.35);
    }

    

    // --------------------------------------------------------------------------
    // 5.4 Pose Extensibility Hooks
    // --------------------------------------------------------------------------
    getNpcPoseExtras() { return null; }
    applyPoseExtras(d) {}
    applyCycleAnchor(wrapAt) {}



    applyNpcDescriptor(d, evalAt) {
        if (this.useDescriptor === false) return;
        if (!d || typeof d.fx !== 'number' || typeof d.t0 !== 'number') return;
        if (d.ts < (this.lastAdoptTs || 0)) return;
        this.lastAdoptTs = d.ts;
    
        const dur = clamp(d.dur, 80, 5000);
        const wu  = Math.min((d.wu || 0), dur - 1);
    
        const moveKey = [d.fx, d.fy, d.tx, d.ty, d.t0, dur].join('|');
        if (this.lastDescMoveKey === moveKey) {
            if (typeof d.hp === 'number') {
                if (d.hp < this.hp) this.flashTimer = this.hitFlashDuration;
                this.hp = d.hp;
            }
            if (d.s && d.s !== 'dead') this.aiState = d.s;
            if (typeof evalAt === 'number' && this.remoteHop &&
                this.remoteHop.toTx === d.tx && this.remoteHop.toTy === d.ty) {
                this.remoteHop.t = clamp((evalAt - d.t0) / dur, 0, 1);
                this.remoteHop.holdUntilStart = (evalAt < d.t0);
            }
            this.applyPoseExtras(d);
            return;
        }

        this.lastDescMoveKey = moveKey;
    
        if (!serverTimeOffsetResolved) {
            const c0 = getTileCenterPx(d.fx, d.fy);
            this.x = c0.x; this.y = c0.y; this.cx = c0.x; this.cy = c0.y;
            this.lastDescMoveKey = null;
            this.pendingColdStartDesc = d;
            this.applyPoseExtras(d);
            return;
        }
    
        this.pendingColdStartDesc = null;
        if (d.fx === d.tx && d.fy === d.ty) {
            this.tx = d.tx; this.ty = d.ty;
            const c = getTileCenterPx(d.tx, d.ty);
            this.x = c.x; this.y = c.y; this.cx = c.x; this.cy = c.y;
            this.remoteHop = null;
            if (d.s && d.s !== 'dead') this.aiState = d.s;
            this.applyPoseExtras(d);
            return;
        }
        
        const evalTime = evalAt || serverNow();
        const p = clamp((evalTime - d.t0) / dur, 0, 1);


        if (typeof d.hp === 'number') {
            if (d.hp < this.hp) this.flashTimer = this.hitFlashDuration;
            this.hp = d.hp;
        }
    
        if (p >= 1) {
            this.tx = d.tx; this.ty = d.ty;
            const c = getTileCenterPx(d.tx, d.ty);
            this.x = c.x; this.y = c.y; this.cx = c.x; this.cy = c.y;
            this.remoteHop = null;
            if (d.s && d.s !== 'dead') this.aiState = d.s;
            this.applyPoseExtras(d);
            return;
        }
    
        const from = getTileCenterPx(d.fx, d.fy), to = getTileCenterPx(d.tx, d.ty);
        this.remoteHop = {
            t: p, duration: dur / 1000,
            fromX: from.x, fromY: from.y, toX: to.x, toY: to.y,
            toTx: d.tx, toTy: d.ty,
            wu: wu / 1000, tp: !!d.tp, ln: !!d.ln
        };
        if (d.s && d.s !== 'dead') this.aiState = d.s;
        this.applyPoseExtras(d);
    }

    updateRemoteVisuals(dt, roomObj) {
        if (this.useDescriptor === false) return;
        this.hop = null;
        if (typeof this.animClock === 'number') this.animClock += dt;

        if (typeof sampleBufferedNpcPose === 'function') {
            sampleBufferedNpcPose(this);
        }

        const rh = this.remoteHop;
        if (!rh) return;

        if (rh.holdUntilStart) {
            this.x = rh.fromX; this.y = rh.fromY;
            this.cx = this.x; this.cy = this.y;
            return;
        }

        rh.t = Math.min(1, rh.t + dt / rh.duration);

        const elapsed = rh.t * rh.duration;
        const wu = rh.wu || 0;
        if (elapsed < wu) {
            this.x = rh.fromX; this.y = rh.fromY;
            this.cx = this.x; this.cy = this.y;
            return;
        }
    
        const span = rh.duration - wu;
        const p2 = (span > 0) ? clamp((elapsed - wu) / span, 0, 1) : 1;
        const eased = rh.ln ? p2 : smoothstep01(p2);
        this.x = lerp(rh.fromX, rh.toX, eased);
        this.y = lerp(rh.fromY, rh.toY, eased);
        this.cx = this.x; this.cy = this.y;
    
        if (rh.t >= 1) {
            this.tx = rh.toTx; this.ty = rh.toTy;
            this.remoteHop = null;
        }
    }

    isTeleporting() {
        return !!((this.hop && this.hop.tp) || (this.remoteHop && this.remoteHop.tp));
    }

    // Returns visual snapshot data so deathFX can fade the sprite after NPC deactivation
    getDeathVisual() {
        const keyMap = {
            crimic: 'Crimic',
            grotesque: 'Grotesque',
            blueKnight: 'BlueKnight',
            bbeg: 'BBEG',
            boollusion: 'Boollusion'
        };
        const atlasKey = (typeof this.resolveDisguiseAtlasKey === 'function')
            ? this.resolveDisguiseAtlasKey()
            : keyMap[this.npcType];
        const info = atlasKey ? GENERAL_SPRITE_ATLAS[atlasKey] : null;
        return {
            color: this.deathColor || '#ffffff',
            atlasKey: atlasKey || null,
            spriteInfo: info,
            renderW: info ? info.dw * TILE_SIZE : this.radius * 2,
            renderH: info ? info.dh * TILE_SIZE : this.radius * 2,
            rotation: this.facing || 0
        };
    }

    // --------------------------------------------------------------------------
    // 5.5 Container, Tile & Render Layer Hooks
    // --------------------------------------------------------------------------

    isContainerOpened() { return this.aiState === 'dead'; }
    getReservedTile()   { return null; }
    getRenderLayer()    { return 'actor'; }

    // --------------------------------------------------------------------------
    // Subclass Overrides
    // --------------------------------------------------------------------------
    update(dt, roomObj) {}
    onProjectileHit(proj, canDealDamage) { return { consumed: false }; }
    canContactVictim(pc) { return !pc.isDying && !pc.isPetrified && !pc.isFrozen && !pc.isTrapped; }
    onContactVictim(pc) {}
    getBlockerShape() { return null; }
    describeMove() { return null; }
    draw() {
        if (this.isTeleporting()) return;
    }

    // ---- Shared Pixel-to-Pixel Glide & Wide-Corridor LOS Helpers ----
    isPixelGlideClear(roomObj, x0, y0, x1, y1) {
        const dx = x1 - x0;
        const dy = y1 - y0;
        const dist = Math.hypot(dx, dy);
        if (dist < 1) return true;

        const ux = dx / dist;
        const uy = dy / dist;
        const px = -uy;
        const py = ux;
        const bodyR = this.bodyRadius || this.radius;
        const r = Math.max(0, bodyR - 2);
        const shield = roomObj.bbegShield;
        const sc = shield ? shield.getCenter() : null;
        const minShieldDist = (typeof BBEG_SHIELD !== 'undefined' ? BBEG_SHIELD.OUTER_RADIUS : 128) + bodyR + 4;


        const stepPx = TILE_SIZE * 0.25;
        const steps = Math.max(1, Math.ceil(dist / stepPx));
        for (let i = 1; i <= steps; i++) {
            const t = Math.min(i * stepPx, dist);
            const cx = x0 + ux * t;
            const cy = y0 + uy * t;

            if (sc && getDistance(cx, cy, sc.x, sc.y) < minShieldDist) return false;
            if (!isNpcTileOpen(roomObj, pxToTx(cx), pyToTy(cy), this, { ignoreFountains: true })) return false;
            if (!isNpcTileOpen(roomObj, pxToTx(cx + px * r), pyToTy(cy + py * r), this, { ignoreFountains: true })) return false;
            if (!isNpcTileOpen(roomObj, pxToTx(cx - px * r), pyToTy(cy - py * r), this, { ignoreFountains: true })) return false;
        }
        return true;
    }

    tileHasClearShot(roomObj, fromTx, fromTy, pc) {
        const fromC = getTileCenterPx(fromTx, fromTy);
        const dx = pc.x - fromC.x;
        const dy = pc.y - fromC.y;
        const dist = Math.hypot(dx, dy);
        if (dist < 1) return true;
        const ux = dx / dist;
        const uy = dy / dist;
        const px = -uy * 24;
        const py = ux * 24;

        const rayClear = (x0, y0, x1, y1) => hasTileLOS(
            roomObj,
            pxToTx(x0), pyToTy(y0),
            pxToTx(x1), pyToTy(y1),
            this,
            { ignoreFountains: true }
        );
        return rayClear(fromC.x, fromC.y, pc.x, pc.y) &&
               rayClear(fromC.x + px, fromC.y + py, pc.x + px, pc.y + py) &&
               rayClear(fromC.x - px, fromC.y - py, pc.x - px, pc.y - py);
    }

    resolveAttackerUid(byUid, roomObj) {
        if (byUid && roomObj) {
            let matched = null;
            forEachPlayerInRoom(roomObj.roomId, (p) => {
                if (!matched && p && p.uid === byUid && p.active !== false && !p.isPetrified && !p.isFrozen && !p.isTrapped) {
                    matched = p;
                }
            });
            if (matched) return matched;
        }
        return this.findNearestPC(roomObj) || null;
    }


    fireShot(roomObj, pc, variantKey) {
        const variant = PROJECTILE_VARIANTS[variantKey] || PROJECTILE_VARIANTS.standard;

        const dir = getNormalizedVector(this.x, this.y, pc.x, pc.y);
        if (dir.x === 0 && dir.y === 0) dir.x = 1;

        const spawnOffset = 2;
        const originX = this.x + dir.x * (this.radius + spawnOffset);
        const originY = this.y + dir.y * (this.radius + spawnOffset);

        const v = Object.assign({}, variant);
        if (variantKey === 'charged') v.speed = 950;

        const proj = new Projectile(
            roomObj.index,
            originX,
            originY,
            dir.x * v.speed,
            dir.y * v.speed,
            'npc:' + this.uid,
            'NPC',
            v,
            variantKey
        );

        proj.state = 3;
        roomObj.projectiles.push(proj);

        if (typeof broadcastProjectileSpawn === 'function') {
            broadcastProjectileSpawn(proj, roomObj.roomId, roomObj.index);
        }
        playProjectileFireSound(variantKey, null, roomObj.roomId);
    }
    
}




// ==============================================================================
// CRIMIC SUBCLASS (Species #1)
// ==============================================================================
class Crimic extends NPC {
    constructor(roomObj, flatHexToken, dropObject) {
        const flatIndex = parseInt(flatHexToken, 16);
        const rc = flatToRC(flatIndex, TILE_COUNT);
        const center = getTileCenterPx(rc.col, rc.row);

        super(roomObj, center.x, center.y, 'crimic');
        this.useDescriptor = true;

        this.uid = makeItemUid(roomObj.index, 'crimic', flatHexToken);
        this.flatHexToken = flatHexToken;
        this.tx = rc.col;
        this.ty = rc.row;
        this.rect = createRect(txToPx(rc.col), tyToPx(rc.row), TILE_SIZE, TILE_SIZE);

        this.drop = dropObject || null;
        this.repathTimer = 0;
        this.hop = null;
        this.isLunging = false;
    }

    update(dt, roomObj) {

        if (this.aiState === 'dead') return;
        this.tickTimers(dt);

        if (this.aiState === 'idle') {
            this.checkProximityWake(roomObj);
            return;
        }
        if (this.aiState === 'awake') {
            if (!this.hop) {
                this.repathTimer -= dt;
                if (this.repathTimer <= 0) {
                    this.repathTimer = CRIMIC.REPATH_SECONDS;
                    this.beginHop(roomObj);
                }
            }
        }
        this.advanceHop(dt);
        this.checkContact(roomObj);
    }

    wake() {
        if (this.aiState !== 'idle') return;
        this.transitionTo('awake');
        this.repathTimer = 0;
        this.isLunging = true;
        triggerAudioFx('crimicAwake', 0.45, this.roomId);
    }

    checkProximityWake(roomObj) {
        const pc = this.findNearestPC(roomObj);
        if (pc && this.isTargetVisible(roomObj, pc)) {
            this.wake();
        }
    }

    beginHop(roomObj) {
        if (this.hop) return;
        const lunging = !!this.isLunging;
        const pc = this.findNearestPC(roomObj);
        if (!pc) {
            this.isLunging = false;
            const wander = this.pickRandomOpenNeighbor(roomObj);
            if (wander) {
                const target = getTileCenterPx(wander.tx, wander.ty);
                this.hop = {
                    phase: 'anticipation',
                    t: 0,
                    anticipationDur: CRIMIC.HOP_ANTICIPATION_SECONDS,
                    moveDur: CRIMIC.HOP_DURATION_SECONDS,
                    fromX: this.x, fromY: this.y,
                    toX: target.x, toY: target.y,
                    toTx: wander.tx, toTy: wander.ty
                };
            }
            return;
        }

        const targetTx = pxToTx(pc.x);
        const targetTy = pyToTy(pc.y);
        if (this.tx === targetTx && this.ty === targetTy) {
            this.isLunging = false;
            return;
        }

        let best = null;

        // 1. Primary: 14x14 BFS path around barriers, crates, fountains, and other NPCs
        if (typeof findTilePath === 'function') {
            const path = findTilePath(roomObj, this.tx, this.ty, targetTx, targetTy, this);
            if (path && path.length > 0) {
                best = path[0];
                // On wake lunge, leap 2 tiles if the second step is open and has a clear lane
                if (lunging && path.length > 1) {
                    const step2 = path[1];
                    const step2Center = getTileCenterPx(step2.tx, step2.ty);
                    if (isNpcTileOpen(roomObj, step2.tx, step2.ty, this) &&
                        this.isPixelGlideClear(roomObj, this.x, this.y, step2Center.x, step2Center.y)) {
                        best = step2;
                    }
                }
            }
        }

        // 2. Fallback: greedy single-step if target tile is completely sealed off
        if (!best) {
            const curDistSq = getSquaredDistance(this.x, this.y, pc.x, pc.y);
            const steps = [{ dx: 0, dy: -1 }, { dx: 1, dy: 0 }, { dx: 0, dy: 1 }, { dx: -1, dy: 0 }];
            let bestScore = Infinity;

            for (let i = 0; i < steps.length; i++) {
                const nx = this.tx + steps[i].dx;
                const ny = this.ty + steps[i].dy;
                if (!isNpcTileOpen(roomObj, nx, ny, this)) continue;
                const center = getTileCenterPx(nx, ny);
                const score = getSquaredDistance(center.x, center.y, pc.x, pc.y);
                if (score < bestScore) { bestScore = score; best = { tx: nx, ty: ny }; }
            }

            if (!best || bestScore >= curDistSq) {
                this.isLunging = false;
                this.repathTimer = CRIMIC.REPATH_SECONDS;
                return;
            }
        }

        const target = getTileCenterPx(best.tx, best.ty);
        this.hop = {
            phase: 'anticipation',
            t: 0,
            anticipationDur: lunging ? CRIMIC.LUNGE_ANTICIPATION_SECONDS : CRIMIC.HOP_ANTICIPATION_SECONDS,
            moveDur: lunging ? CRIMIC.LUNGE_DURATION_SECONDS : CRIMIC.HOP_DURATION_SECONDS,
            fromX: this.x, fromY: this.y,
            toX: target.x, toY: target.y,
            toTx: best.tx, toTy: best.ty
        };
        this.isLunging = false;
    }

    advanceHop(dt) {
        const hop = this.hop;
        if (!hop) { this.aiState = 'awake'; return; }

        if (hop.phase === 'anticipation') {
            hop.t += dt;
            if (hop.t >= hop.anticipationDur) {
                hop.phase = 'move';
                hop.t = 0;
            }
            return;
        }

        hop.t = Math.min(1, hop.t + dt / hop.moveDur);
        const eased = hop.t * hop.t * (3 - 2 * hop.t);
        this.x = lerp(hop.fromX, hop.toX, eased);
        this.y = lerp(hop.fromY, hop.toY, eased);
        this.cx = this.x;
        this.cy = this.y;

        if (hop.t >= 1) {
            this.lastTx = this.tx;
            this.lastTy = this.ty;
            this.tx = hop.toTx;
            this.ty = hop.toTy;
            this.rect = createRect(txToPx(this.tx), tyToPx(this.ty), TILE_SIZE, TILE_SIZE);
            this.hop = null;
            this.aiState = 'awake';
            this.repathTimer = 0;
        }
    }


    onProjectileHit(proj, canDealDamage) {
        if (this.aiState === 'dead') return { consumed: false };

        const vKey = proj.variantKey || (proj.variant === PROJECTILE_VARIANTS.charged ? 'charged' : null);
        const isChargedOrWand = (vKey === 'charged' || vKey === 'starTrail');
        const dmg = isChargedOrWand
            ? ((typeof proj.damage === 'number') ? proj.damage : 1)
            : 0;


        if (canDealDamage) {
            if (this.aiState === 'idle') this.wake();
            if (dmg > 0) {
                this.applyDamage(dmg);
            }
        } else {
            if (dmg > 0 && this.aiState !== 'idle') {
                this.flashTimer = this.hitFlashDuration;
            }
            if (proj.ownerID === 'local' && typeof reportNpcHitToAuthority === 'function') {
                reportNpcHitToAuthority(this.roomId, this.uid, dmg);
            }
        }

        return { consumed: true };
    }

    
    describeMove() {
        if (!this.hop) return null;
        return {
            fx: this.tx,
            fy: this.ty,
            toTx: this.hop.toTx,
            toTy: this.hop.toTy,
            durationMs: Math.round((this.hop.anticipationDur + this.hop.moveDur) * 1000),
            windupMs: Math.round(this.hop.anticipationDur * 1000)
        };
    }


    getReservedTile() {
        return this.hop ? { tx: this.hop.toTx, ty: this.hop.toTy } : null;
    }

    getRenderLayer() {
        return (this.aiState === 'idle') ? 'floor' : 'actor';
    }

    // Guest-side wake cue — the authority plays it locally in wake();
    // non-authority clients hear it only when a FRESH descriptor flips the
    // FSM out of idle (mirrors Doppelganger's booAppear path).
    applyNpcDescriptor(d, evalAt) {
        const wasIdle = (this.aiState === 'idle');
        super.applyNpcDescriptor(d, evalAt);
        if (wasIdle && this.aiState !== 'idle' && this.aiState !== 'dead') {
            const isFresh = (typeof d.ts === 'number') && (serverNow() - d.ts) < 800 &&
                            (typeof transitionState === 'undefined' || transitionState === 'none');
            if (isFresh && !isRoomNpcAuthority(this.roomId)) {
                triggerAudioFx('crimicAwake', 0.45, this.roomId);
            }
        }
    }


    getBlockerShape() {
        if (this.aiState !== 'idle') return null;
        return this.rect;
    }

    draw() {
        if (this.isTeleporting()) return
        if (this.aiState === 'dead' || !this.active) return;
        if (this.aiState === 'idle') {
            safeDrawSprite(ctx, GENERAL_SPRITE_ATLAS, Assets.images.sprites, "Crate", this.tx, this.ty);
            return;
        }
        const flashing = this.flashTimer > 0 && Math.floor(performance.now() / 60) % 2 === 0;
        const size = 2 * this.radius;
        if (flashing) {
            drawSpriteCentered(getNegativeSprite("Crimic"), null, this.x, this.y, size, size);
        } else {
            drawSpriteCentered(Assets.images.sprites, GENERAL_SPRITE_ATLAS["Crimic"], this.x, this.y, size, size);
        }
    }
}



// True on alternating ~60ms frames while the hit-flash timer is live.
function npcHitFlashActive(npc) {
    return npc.flashTimer > 0 && Math.floor(performance.now() / 60) % 2 === 0;
}


function smoothstep01(t) {
    return t * t * (3 - 2 * t);
}


// ==============================================================================
// SLIME SUBCLASS (Species #2) — hit-and-run hexer
// Movement: 4-dir tile-hop via findTilePath() BFS (fallback: greedy pickStep).
// FSM: idle (heap-permutation patrol) / awake (pursuit) / retreat (flee 2 tiles).
// Rendering is procedural (Step 5) — no sprite atlas dependency for the body.
// ==============================================================================
class Slime extends NPC {

    constructor(roomObj, flatHexToken, variantOverride = null) {
        const flatIndex = parseInt(flatHexToken, 16);
        const rc = flatToRC(flatIndex, TILE_COUNT);
        const center = getTileCenterPx(rc.col, rc.row);
        super(roomObj, center.x, center.y, 'slime');
        this.useDescriptor = true;

        this.uid = makeItemUid(roomObj.index, 'slime', flatHexToken);
        this.flatHexToken = flatHexToken;
        this.tx = rc.col;
        this.ty = rc.row;

        // Deterministic variant + patrol order — derived identically on EVERY
        // client at world-build time, so authority handoff never resyncs a
        // different route or color. Nothing extra rides the pose.
        const rng = new SeededRandom(hashStringToSeed(this.uid));
        const baseKeys = ['green', 'magenta'];
        this.variant = (variantOverride && SLIME.VARIANTS[variantOverride])
            ? variantOverride
            : baseKeys[rng.range(0, baseKeys.length - 1)];
        
        const perm = HEAP_PERMUTATIONS[rng.range(0, HEAP_PERMUTATIONS.length - 1)];
        const at = SLIME.SPAWN_TILES.indexOf(flatIndex);
        const rotated = rotateArrayFrom(SLIME.SPAWN_TILES, at);

        this.patrolRoute = perm.map(j => {
            const prc = flatToRC(rotated[j], TILE_COUNT);
            return { tx: prc.col, ty: prc.row };
        });
        this.routeIdx = 0;
        this.hop = null;          // movement tween (NOT an FSM state)
        this.retreatSteps = 0;

        // Procedural-render state (see draw())
        this.animClock = rng.next() * 100; // seeded; LAST rng draw in constructor
        this.lastDrawX = this.x; this.lastDrawY = this.y;
        this.drawVX = 0; this.drawVY = 0;  // smoothed per-frame velocity (px/frame)
        this.impactTime = 100;    // landing jiggle spring, dormant by default
        this.wasMovingDraw = false;
        

    }

    update(dt, roomObj) {
        if (this.aiState === 'dead') return;
        this.tickTimers(dt);
        this.remoteHop = null; // authority owns this.hop — never consume the pose mirror
        this.animClock += dt; // authority-side breathing clock
        if (this.aiState === 'idle') this.updateIdlePatrol(roomObj);
        else if (this.aiState === 'awake') this.updatePursuit(roomObj);
        else if (this.aiState === 'retreat') this.updateRetreat(roomObj);
        this.advanceMove(dt);
        this.checkContact(roomObj); // damage + knockback + onContactVictim hook
    }

    wake() {
        if (this.aiState !== 'idle') return;
        this.transitionTo('awake');
        this.repathTimer = 0;
        triggerAudioFx('slimeStep', 0.45, this.roomId);
    }

    // ---- IDLE: BFS patrol between the four spawn tiles ----
    updateIdlePatrol(roomObj) {
        const pc = this.findNearestEligiblePC(roomObj);
        if (pc && this.isTargetVisible(roomObj, pc)) { this.wake(); return; }

        if (this.hop) return;
        const wp = this.patrolRoute[this.routeIdx];
        if (this.tx === wp.tx && this.ty === wp.ty) {
            this.routeIdx = (this.routeIdx + 1) % this.patrolRoute.length;
            return;
        }
        const path = findTilePath(roomObj, this.tx, this.ty, wp.tx, wp.ty, this);
        if (path && path.length > 0) {
            this.beginMove(path[0].tx, path[0].ty);
        } else {
            this.routeIdx = (this.routeIdx + 1) % this.patrolRoute.length; // leg sealed → skip
        }
    }

    // ---- PURSUIT: BFS toward nearest eligible (unconditioned) PC ----
    updatePursuit(roomObj) {
        const pc = this.findNearestEligiblePC(roomObj);
        if (!pc || getDistance(this.x, this.y, pc.x, pc.y) >
                   this.radius + pc.radius + this.leashRadius) {
            this.transitionTo('idle');
            return;
        }
        if (this.hop) return;
        const targetTx = pxToTx(pc.x), targetTy = pyToTy(pc.y);
        if (this.tx === targetTx && this.ty === targetTy) return; // in bite range
        const path = findTilePath(roomObj, this.tx, this.ty, targetTx, targetTy, this);
        if (path && path.length > 0) {
            this.beginMove(path[0].tx, path[0].ty);
            return;
        }
        // Fallback: sealed pocket — greedy single step
        const step = this.pickStep(roomObj, pc.x, pc.y, 'approach');
        if (step) this.beginMove(step.tx, step.ty);
    }

    // ---- RETREAT: RETREAT_TILES greedy steps away, then back to pursuit ----
    updateRetreat(roomObj) {
        if (this.hop) return;
        if (this.retreatSteps <= 0) { this.transitionTo('awake'); return; }
        const pc = this.findNearestPC(roomObj); // flee from anyone, no eligibility filter
        const step = pc ? this.pickStep(roomObj, pc.x, pc.y, 'flee') : null;
        if (step) { this.beginMove(step.tx, step.ty); this.retreatSteps--; }
        else this.transitionTo('awake'); // boxed in → resume pursuit
    }

    // ---- contact hooks (base class calls these from checkContact) ----
    canContactVictim(pc) { return !this.isPlayerAfflicted(pc); }

    onContactVictim(pc) {
        if (!pc) return;
        if (isLocalPlayer(pc)) {
            const vCfg = SLIME.VARIANTS[this.variant];
            const cond = vCfg.condition;
            const dur = vCfg.durationSec || SLIME.CONDITION_SECONDS;
            setPlayerCondition(pc, cond, dur);
        }
        // Retreat runs regardless of which client owns the victim — in
        // multiplayer the room leader must retreat from GUEST bites too.
        this.retreatSteps = SLIME.RETREAT_TILES;
        this.transitionTo('retreat');
    }


    // ---- helpers ----
    isPlayerAfflicted(pc) {
        return !!(pc.isBlind || pc.isTrapped || pc.isPetrified || pc.isFrozen || pc.isVertigo || pc.isExhausted || pc.isSilenced);
    }



    findNearestEligiblePC(roomObj) {
        let best = null, bestD = Infinity;
        forEachPlayerInRoom(roomObj.roomId, (p) => {
            if (this.isPlayerAfflicted(p)) return; // ghosts carry no flags → eligible (known edge case)
            const d = getSquaredDistance(this.x, this.y, p.x, p.y);
            if (d < bestD) { bestD = d; best = p; }
        });
        return best;
    }

    // Distance AND clear line of sight — aggro cannot trigger through walls
    isTargetVisible(roomObj, pc) {
        if (!pc || this.isPlayerAfflicted(pc)) return false;
        if (getDistance(this.x, this.y, pc.x, pc.y) >
            this.radius + pc.radius + this.aggroRadius) return false;
        return hasTileLOS(roomObj, this.tx, this.ty, pxToTx(pc.x), pyToTy(pc.y), this);
    }

    // Greedy 4-dir step chooser (retreat + sealed-pocket fallback only)
    pickStep(roomObj, targetX, targetY, mode) {
        const DIRS4 = [
            { dx: 0, dy: -1 }, { dx: 1, dy: 0 }, { dx: 0, dy: 1 }, { dx: -1, dy: 0 }
        ];
        let best = null;
        let bestScore = (mode === 'flee') ? -Infinity : Infinity;
        for (let i = 0; i < DIRS4.length; i++) {
            const nx = this.tx + DIRS4[i].dx, ny = this.ty + DIRS4[i].dy;
            if (!isNpcTileOpen(roomObj, nx, ny, this)) continue;
            const c = getTileCenterPx(nx, ny);
            const score = getSquaredDistance(c.x, c.y, targetX, targetY);
            if (mode === 'flee' ? score > bestScore : score < bestScore) {
                bestScore = score; best = { tx: nx, ty: ny };
            }
        }
        return best;
    }

    beginMove(toTx, toTy, tp = false) {
        const target = getTileCenterPx(toTx, toTy);
        const duration = (this.aiState === 'awake' || this.aiState === 'retreat')
            ? SLIME.PURSUIT_MOVE_DURATION_SECONDS
            : SLIME.MOVE_DURATION_SECONDS;
    
        this.hop = {
            t: 0,
            duration: duration,
            fromX: this.x, fromY: this.y,
            toX: target.x, toY: target.y,
            toTx: toTx, toTy: toTy,
            tp: tp
        };
    }

    describeMove() {
        if (!this.hop) return null;
        return {
            fx: this.tx,
            fy: this.ty,
            toTx: this.hop.toTx,
            toTy: this.hop.toTy,
            durationMs: Math.round(this.hop.duration * 1000),
            tp: !!this.hop.tp
        };
    }


    advanceMove(dt) {
        const m = this.hop;
        if (!m) return;
        m.t = Math.min(1, m.t + dt / (m.duration || SLIME.MOVE_DURATION_SECONDS));
        const eased = m.t * m.t * (3 - 2 * m.t); // smoothstep, same feel as Crimic
        this.x = lerp(m.fromX, m.toX, eased);
        this.y = lerp(m.fromY, m.toY, eased);
        this.cx = this.x;
        this.cy = this.y;
        if (m.t >= 1) {
            this.tx = m.toTx;
            this.ty = m.toTy;
            this.hop = null;
        }
    }

    getDeathVisual() {
        const pal = SLIME.VARIANTS[this.variant];
        return {
            color: pal ? pal.grad[0] : '#39ff14',
            atlasKey: null,
            spriteInfo: null,
            slimeGrad: pal ? pal.grad : null,
            slimeStroke: pal ? pal.stroke : null,
            renderW: this.radius * 2,
            renderH: this.radius * 2,
            rotation: 0
        };
    }
    
    // Guest-side breathing clock (pose interpolation drives stretch; see draw())
    getReservedTile() { return this.hop ? { tx: this.hop.toTx, ty: this.hop.toTy } : null; }

    getRenderLayer() { return 'actor'; }   // never disguised, always over floor

    // Guest-side wake cue — same freshness-gated descriptor pattern as
    // Doppelganger. The 0.45 volume matches the authority-side wake() cue.
    applyNpcDescriptor(d, evalAt) {
        const wasIdle = (this.aiState === 'idle');
        super.applyNpcDescriptor(d, evalAt);
        if (wasIdle && this.aiState !== 'idle' && this.aiState !== 'dead') {
            const isFresh = (typeof d.ts === 'number') && (serverNow() - d.ts) < 800 &&
                            (typeof transitionState === 'undefined' || transitionState === 'none');
            if (isFresh && !isRoomNpcAuthority(this.roomId)) {
                triggerAudioFx('slimeStep', 0.45, this.roomId);
            }
        }
    }

    getBlockerShape() { return null; }     // bumpable actor, not a barrier

    onProjectileHit(proj, canDealDamage) {
        if (this.aiState === 'dead') return { consumed: false };

        const dmg = (typeof proj.damage === 'number') ? proj.damage : 10;

        if (canDealDamage) {
            if (this.aiState === 'idle') this.wake();
            if (dmg > 0) this.applyDamage(dmg);
        } else {
            if (this.aiState !== 'idle') this.flashTimer = this.hitFlashDuration;
            if (proj.ownerID === 'local' && typeof reportNpcHitToAuthority === 'function') {
                reportNpcHitToAuthority(this.roomId, this.uid, dmg);
            }
        }
        return { consumed: true };
    }

    draw() {
        if (this.isTeleporting()) return;
        if (this.aiState === 'dead' || !this.active) return;


        // ── Resolve hop progress and travel vector (host & guest compatible) ──
        const rawVX = this.x - this.lastDrawX;
        const rawVY = this.y - this.lastDrawY;
        const activeHop = this.hop || this.remoteHop;
        let prog = 1.0, dirX = 0, dirY = 0;
        if (activeHop) {
            prog = activeHop.t;
            dirX = activeHop.toX - activeHop.fromX;
            dirY = activeHop.toY - activeHop.fromY;
        } else {
            const tc = getTileCenterPx(this.tx, this.ty);
            const rem = Math.hypot(tc.x - this.x, tc.y - this.y);
            prog = 1 - Math.min(1, rem / TILE_SIZE);
            dirX = rawVX;
            dirY = rawVY;
        }

        const movingNow = prog < 0.96 && (dirX !== 0 || dirY !== 0);

        // Landing detection: was moving, now settled -> fire the jiggle spring + step audio
        if (this.wasMovingDraw && !movingNow) {
            this.impactTime = 0.0;
            if (!GameState.isGlobalPaused && (typeof transitionState === 'undefined' || transitionState === 'none')) {
                triggerAudioFx('slimeStep', 0.025, this.roomId);
            }
        }
        this.wasMovingDraw = movingNow;

        if (this.impactTime < Math.PI * 3) this.impactTime += 0.22;
        this.lastDrawX = this.x;
        this.lastDrawY = this.y;

        const flashing = npcHitFlashActive(this);
        const pal = SLIME.VARIANTS[this.variant];
        const r = this.radius;

        let drawX = this.x;
        let drawY = this.y;
        let stretchX = 1.0;
        let stretchY = 1.0;
        let angle = 0;

        if (movingNow) {
            const stepLen = Math.hypot(dirX, dirY) || TILE_SIZE;
            const ux = dirX / stepLen;
            const uy = dirY / stepLen;
            angle = Math.atan2(uy, ux) - Math.PI / 2;

            // Single stretch pulse along the travel axis — peaks mid-hop, settles at landing.
            // Draws at (this.x, this.y): body == collision circle, identical on host & guest.
            const stretchFactor = Math.sin(Math.min(1, Math.max(0, prog)) * Math.PI) * 0.9;
            stretchY = 1.0 + stretchFactor * 1.2;
            stretchX = clamp(1.0 / Math.sqrt(stretchY), 0.6, 1.15);
        } else {
            let jiggle = 0;
            if (this.impactTime < Math.PI * 3) {
                const decay = Math.exp(-this.impactTime * 0.5);
                jiggle = Math.sin(this.impactTime * 2.8) * 0.25 * decay;
            }
            const breathWave = Math.sin(this.animClock * 2.5) * 0.1;
            stretchX = 1.0 + jiggle + breathWave;
            stretchY = 1.0 - jiggle - breathWave;
        }

        ctx.save();
        ctx.translate(drawX, drawY);
        ctx.rotate(angle);
        ctx.scale(stretchX, stretchY);

        const bodyGrad = ctx.createRadialGradient(0, 0, r * 0.25, 0, 0, r);
        if (flashing) {
            bodyGrad.addColorStop(0, '#ffffff');
            bodyGrad.addColorStop(0.8, '#dddddd');
            bodyGrad.addColorStop(1, '#999999');
            ctx.strokeStyle = '#555555';
        } else {
            bodyGrad.addColorStop(0, pal.grad[0]);
            bodyGrad.addColorStop(0.8, pal.grad[1]);
            bodyGrad.addColorStop(1, pal.grad[2]);
            ctx.strokeStyle = pal.stroke;
        }

        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.fillStyle = bodyGrad;
        ctx.fill();
        ctx.lineWidth = 4;
        ctx.stroke();
        ctx.restore();
    }
}


// ==============================================================================
// GROTESQUE SUBCLASS (Species #3) — Wall-mounted teleporting turret (TOUGH)
// ==============================================================================
class Grotesque extends NPC {
    constructor(roomObj, groupKey, variant = 'standard') {
        const groupCfg = GROTESQUE.GROUPS[groupKey];
        const uid = makeItemUid(roomObj.index, 'grotesque', groupKey);
        const rng = new SeededRandom(hashStringToSeed(uid));
        const perm = HEAP_PERMUTATIONS[rng.range(0, HEAP_PERMUTATIONS.length - 1)];

        const route = perm.map(idx => {
            const tile = groupCfg.tiles[idx];
            const rc = flatToRC(tile, TILE_COUNT);
            return {
                tile: tile,
                tx: rc.col,
                ty: rc.row,
                angle: dirToAngle(groupCfg.dirs[idx]),
                aimTiles: groupCfg.aims[idx]
            };
        });

        const first = route[0];
        const startCenter = getTileCenterPx(first.tx, first.ty);
        super(roomObj, startCenter.x, startCenter.y, 'grotesque');

        this.useDescriptor = true;
        this.uid = uid;
        this.groupKey = groupKey;
        this.variant = variant;
        if (this.variant === 'teal') {
            this.deathColor = '#20d6c7';
        }

        this.route = route;
        this.routeIdx = 0;
        this.tx = first.tx;
        this.ty = first.ty;
        this.facing = first.angle;

        this.aiState = 'awake';
        this.cycleTimer = (groupKey === 'B') ? GROTESQUE.STAGGER_OFFSET_B : 0;
        this.firedThisCycle = (groupKey === 'B');
        this.relocatedThisCycle = false;
        this.pendingMove = null;
        this.anchorSeeded = false;
        this.pendingWrapAt = null;
    }



    getAlpha() {
        const t = this.cycleTimer;
        if (t < GROTESQUE.FADE_IN_START || t >= GROTESQUE.FADE_OUT_END) return 0;
        if (t < GROTESQUE.FADE_IN_END) {
            return (t - GROTESQUE.FADE_IN_START) / (GROTESQUE.FADE_IN_END - GROTESQUE.FADE_IN_START);
        }
        if (t <= GROTESQUE.FADE_OUT_START) return 1;
        return 1 - ((t - GROTESQUE.FADE_OUT_START) / (GROTESQUE.FADE_OUT_END - GROTESQUE.FADE_OUT_START));
    }

    isTargetable() {
        return this.aiState !== 'dead' && this.active && this.getAlpha() > 0.15;
    }

    getRenderLayer()  { return 'wall'; }
    getBlockerShape() { return null; }
    getReservedTile() { return null; }

    getNpcPoseExtras() {
        return { fa: this.facing };
    }


    applyPoseExtras(d) {
        if (typeof d.fa === 'number') this.facing = d.fa;
    }

    applyCycleAnchor(wrapAt) {
        if (typeof wrapAt !== 'number') return;
        if (!serverTimeOffsetResolved) {
            this.pendingWrapAt = wrapAt;
            return;
        }
        this.pendingWrapAt = null;
        const C = GROTESQUE.CYCLE_DURATION;
        const raw = ((serverNow() - wrapAt) / 1000) % C;
        this.cycleTimer = (raw + C) % C;
    }

    applyNpcDescriptor(d) {
        if (!d || typeof d.tx !== 'number' || typeof d.ty !== 'number') return;
        if (d.ts < (this.lastAdoptTs || 0)) return;
        this.lastAdoptTs = d.ts;

        if (typeof d.hp === 'number') {
            if (d.hp < this.hp) this.flashTimer = this.hitFlashDuration;
            this.hp = d.hp;
        }
        if (d.s && d.s !== 'dead') this.aiState = d.s;

        this.tx = d.tx;
        this.ty = d.ty;
        const c = getTileCenterPx(d.tx, d.ty);
        this.x = c.x;
        this.y = c.y;
        this.cx = c.x;
        this.cy = c.y;
        this.remoteHop = null;
        this.applyPoseExtras(d);

        const idx = this.route.findIndex(s => s.tx === this.tx && s.ty === this.ty);
        if (idx !== -1) this.routeIdx = idx;
    }


    describeMove() {
        return this.pendingMove;
    }

    advanceCycle(dt) {
        this.cycleTimer += dt;
        while (this.cycleTimer >= GROTESQUE.CYCLE_DURATION) {
            this.cycleTimer -= GROTESQUE.CYCLE_DURATION;
            this.firedThisCycle = false;
            this.relocatedThisCycle = false;
        }
    }

    update(dt, roomObj) {
        if (this.aiState === 'dead') return;
        this.tickTimers(dt);
        this.pendingMove = null;

        if (!this.anchorSeeded) {
            this.anchorSeeded = true;
            if (typeof publishNpcCycleAnchor === 'function') {
                publishNpcCycleAnchor(
                    roomObj.roomId,
                    this.uid,
                    serverNow() + (GROTESQUE.CYCLE_DURATION - this.cycleTimer) * 1000
                );
            }
        }

        this.advanceCycle(dt);


        // 1.00s: Fire 3 projectiles at designated Tile Centerpoint Aim
        if (!this.firedThisCycle && this.cycleTimer >= GROTESQUE.FIRE_AT) {
            this.firedThisCycle = true;
            this.fireVolley(roomObj);
        }

        // 1.75s: Relocate to next tile while 100% transparent
        if (!this.relocatedThisCycle && this.cycleTimer >= GROTESQUE.FADE_OUT_END) {
            this.relocatedThisCycle = true;

            if (typeof publishNpcCycleAnchor === 'function') {
                publishNpcCycleAnchor(
                    roomObj.roomId,
                    this.uid,
                    serverNow() + (GROTESQUE.CYCLE_DURATION - this.cycleTimer) * 1000
                );
            }

            const prevTx = this.tx;
            const prevTy = this.ty;
            this.routeIdx = (this.routeIdx + 1) % this.route.length;
            const nextSlot = this.route[this.routeIdx];
            if (nextSlot) {
                this.tx = nextSlot.tx;
                this.ty = nextSlot.ty;
                const center = getTileCenterPx(this.tx, this.ty);
                this.x = center.x;
                this.y = center.y;
                this.cx = center.x;
                this.cy = center.y;
                this.facing = nextSlot.angle;

                this.pendingMove = {
                    fx: prevTx,
                    fy: prevTy,
                    toTx: this.tx,
                    toTy: this.ty,
                    durationMs: 100,
                    tp: false
                };
            }
        }
    }

    updateRemoteVisuals(dt, roomObj) {
        super.updateRemoteVisuals(dt, roomObj);
        if (this.pendingWrapAt !== null && serverTimeOffsetResolved) {
            this.applyCycleAnchor(this.pendingWrapAt);
        }
        this.advanceCycle(dt);
    }

    fireVolley(roomObj) {

        const slot = this.route[this.routeIdx];
        if (!slot) return;

        // Default sprite faces South (+PIhalf); spawn muzzle just inside the room wall
        const inwardAngle = this.facing + PIhalf;
        const muzzleDist = TILE_SIZE * 0.55;
        const originX = this.x + Math.cos(inwardAngle) * muzzleDist;
        const originY = this.y + Math.sin(inwardAngle) * muzzleDist;

        const vKey = (this.variant === 'teal') ? 'bubble' : 'grotesque';
        const variant = PROJECTILE_VARIANTS[vKey] || PROJECTILE_VARIANTS.fireball;

        for (let i = 0; i < slot.aimTiles.length; i++) {
            const aimRC = flatToRC(slot.aimTiles[i], TILE_COUNT);
            const targetPx = getTileCenterPx(aimRC.col, aimRC.row);
            const dir = getNormalizedVector(originX, originY, targetPx.x, targetPx.y);

            const proj = new Projectile(
                roomObj.index,
                originX,
                originY,
                dir.x * variant.speed,
                dir.y * variant.speed,
                'npc:' + this.uid,
                'NPC',
                variant,
                vKey
            );
            proj.state = 3;

            roomObj.projectiles.push(proj);

            if (typeof broadcastProjectileSpawn === 'function') {
                broadcastProjectileSpawn(proj, roomObj.roomId, roomObj.index);
            }
        }
    }

    // TOUGH: requires charged shots (matches Crimic's charged-shot discipline)
    onProjectileHit(proj, canDealDamage) {
        if (!this.isTargetable()) return { consumed: false };

        const vKey = proj.variantKey || (proj.variant === PROJECTILE_VARIANTS.charged ? 'charged' : null);
        const isChargedOrWand = (vKey === 'charged' || vKey === 'starTrail');
        const dmg = isChargedOrWand
            ? ((typeof proj.damage === 'number') ? proj.damage : 1)
            : 0;


        if (canDealDamage) {
            if (dmg > 0) this.applyDamage(dmg);
        } else {
            if (dmg > 0) this.flashTimer = this.hitFlashDuration;
            if (proj.ownerID === 'local' && typeof reportNpcHitToAuthority === 'function') {
                reportNpcHitToAuthority(this.roomId, this.uid, dmg);
            }
        }

        return { consumed: true };
    }

    draw() {
        if (this.aiState === 'dead' || !this.active) return;
        const alpha = this.getAlpha();
        if (alpha <= 0) return;


        const flashing = npcHitFlashActive(this);
        const px = txToPx(this.tx);
        const py = tyToPx(this.ty);

        if (flashing) {
            const neg = getNegativeSprite("Grotesque");
            if (neg) {
                drawSpritePx(neg, { sx: 0, sy: 0, sw: neg.width, sh: neg.height }, px, py, 1, 1, {
                    alpha: alpha,
                    rotation: this.facing
                });
                return;
            }
        }

        if (this.variant === 'teal') {
            const tealSprite = getStatusMonochromeSprite("Grotesque", "#0b4f4a", "#26e6d5");
            if (tealSprite) {
                drawSpritePx(tealSprite, { sx: 0, sy: 0, sw: tealSprite.width, sh: tealSprite.height }, px, py, 1, 1, {
                    alpha: alpha,
                    rotation: this.facing
                });
                return;
            }
        }

        drawSpritePx(Assets.images.sprites, "Grotesque", px, py, 1, 1, {
            alpha: alpha,
            rotation: this.facing
        });
    }
}




// ==============================================================================
// DOPPELGANGER SUBCLASS (Species #4) — PC-speed mimic kiter
// Spawns dormant on switch-room doorway thresholds. Wakes when EXACTLY one
// player is in the room, all adjacent rooms are unobserved, and that player
// is at least DOPPELGANGER.WAKE_MIN_DIST_TILES from the spawn point. Copies
// the triggering player's sprite (single-player) or shows a per-view disguise
// (multiplayer). Moves at exact PC speed with LINEAR interpolation (no
// smoothstep), maximizing distance while holding line of sight.
// ==============================================================================


const DOPPELGANGER_CHAR_CASE = {
    bayul: 'Bayul',
    fenix: 'Fenix',
    furn: 'Furn',
    sixbit: 'SixBit'
};

function normalizeDoppelgangerChar(rawChar) {
    if (!rawChar) return 'Bayul';
    return DOPPELGANGER_CHAR_CASE[String(rawChar).toLowerCase()] || 'Bayul';
}

class Doppelganger extends NPC {
    constructor(roomObj, flatTileIndex) {
        const rc = flatToRC(flatTileIndex, TILE_COUNT);
        const center = getTileCenterPx(rc.col, rc.row);
        const flatHexToken = flatTileIndex.toString(16).toUpperCase().padStart(2, '0');

        super(roomObj, center.x, center.y, 'doppelganger');
        this.useDescriptor = true;

        this.uid = makeItemUid(roomObj.index, 'doppelganger', flatHexToken);
        this.flatHexToken = flatHexToken;
        this.spawnTx = rc.col;
        this.spawnTy = rc.row;
        this.tx = rc.col;
        this.ty = rc.row;
      
        this.lastTx = rc.col;          // used by pickGreedyEvadeStep anti-oscillation
        this.lastTy = rc.row;

        // Attack cycle: 'burst' -> 'evade' -> 'shield'/'charged' -> 'evade' -> repeat
        this.combatPhase = 'burst';
        this.afterGlide = null;                // phase entered when the active glide lands
        this.burstShotsRemaining = DOPPELGANGER.BURST_COUNT;
        this.burstCooldownTimer = 0;           // BURST_INTERVAL_SEC spacing between burst shots
        this.chargeWindupTimer = 0;            // host-side charged windup ticker
        this.actionPauseTimer = 0;             // hit-stagger: no decisions while > 0
        this.retryTimer = 0;                   // re-decide cadence when all corridors blocked
        this.wanderCooldownTimer = 0;          // dwell time between wander glides
        this.poolIdx = 0;                      // position on the EVADE_POOL CCW circle

        // Glide movement — one continuous segment per decision (NOT tile hops)
        this.glide = null;

        // Pose-extras fields MUST exist before the first publish so RTDB .set()
        // does not reject the payload with `undefined`.
        this.targetUid = null;
        this.targetCharacter = 'Bayul';

    }


    onDeath(roomObj) {
        const ownerUid = 'npc:' + this.uid;
        if (roomObj && Array.isArray(roomObj.shields)) {
            roomObj.shields = roomObj.shields.filter(s => s.ownerUid !== ownerUid);
        }
        if (roomObj && typeof isNetworkReady === 'function' && isNetworkReady() &&
            typeof isHostClient === 'function' && isHostClient() &&
            typeof PATHS !== 'undefined' && PATHS.roomShield) {
            const ref = firebase.database().ref(PATHS.roomShield(roomObj.roomId, ownerUid));
            cancelDisconnect(ref);
            ref.remove().catch(function() {});
        }
    }

    getEvadePool() {
        return DOPPELGANGER.EVADE_POOL;
    }

    isTargetable() {
        return this.aiState !== 'idle' && this.aiState !== 'dead' && this.active;
    }


    getRenderLayer()   { return 'actor'; }
    getBlockerShape()  { return null; }   // never seals a room
    getReservedTile()  { return this.glide ? { tx: this.glide.toTx, ty: this.glide.toTy } : null; }

    // Synced disguise & combat-phase telegraph fields (`tu`, `tc`, `cw`)
    getNpcPoseExtras() {
        return {
            tu: this.targetUid,
            tc: this.targetCharacter,
            cw: this.combatPhase
        };
    }

    applyPoseExtras(d) {
        if (d.tu) this.targetUid = d.tu;
        if (d.tc) this.targetCharacter = d.tc;
        if (typeof d.cw === 'string' && d.cw !== this.combatPhase) {
            this.combatPhase = d.cw;
            const freshEnough = (typeof d.ts === 'number') && (serverNow() - d.ts) < 800 &&
                                (typeof transitionState !== 'undefined' && transitionState === "none");
            if (d.cw === 'charged' && freshEnough &&
                !isRoomNpcAuthority(this.roomId)) {
                triggerAudioFx('menuSelect1', 0.45, this.roomId);
            }
        }
    }

    applyNpcDescriptor(d, evalAt) {
        const wasIdle = (this.aiState === 'idle');
        super.applyNpcDescriptor(d, evalAt);
        if (wasIdle && this.aiState !== 'idle' && this.aiState !== 'dead') {
            const isFresh = (typeof d.ts === 'number') && (serverNow() - d.ts) < 800 &&
                            (typeof transitionState === 'undefined' || transitionState === 'none');
            if (isFresh && !isRoomNpcAuthority(this.roomId)) {
                triggerAudioFx('booAppear', 0.5, this.roomId);
            }
        }
    }

    wake() {
        if (this.aiState !== 'idle') return;
        this.transitionTo('awake');
        this.repathTimer = 0;
        triggerAudioFx('booAppear', 0.5, this.roomId);
    }



    // Wake-count and disguise source. Includes validated ghost players: when a
    // guest is solo in a switch room and the host is elsewhere, forEachPlayerInRoom
    // yields that guest ONLY as a ghost (playerArr peers are deactivated outside
    // the host's room). Discarding ghosts entirely would deadlock the wake.
    // Stale ghosts (already departed) are rejected via the roster's currentRoom.
    getRoomPlayers(roomObj) {
        const players = [];
        forEachPlayerInRoom(roomObj.roomId, (p) => {
            if (!p || !p.active) return;
            if (p.isGhost) {
                const prof = (typeof GAME_PLAYERS_LIST !== 'undefined') ? GAME_PLAYERS_LIST[p.uid] : null;
                if (!prof || prof.active === false || prof.currentRoom !== roomObj.roomId) return;
                p.character = prof.character || 'Bayul';   // ghosts carry no character field
            }
            players.push(p);
        });
        return players;
    }

    // Spawn rule: adjacent rooms must have zero players, so nobody watches
    // the mimic materialize on a doorway threshold from the next room over.
    areAdjacentRoomsEmpty(roomObj) {
        if (!roomObj || !Array.isArray(roomObj.neighbors)) return true;
        for (let dir = 0; dir < 4; dir++) {
            const neighborIdx = roomObj.neighbors[dir];
            if (neighborIdx === null || neighborIdx === undefined) continue;
            const neighborRoom = GameState.roomObjArr[neighborIdx];
            if (!neighborRoom) continue;
            if (isRoomObservedByAnyPlayer(neighborRoom.roomId)) {
                return false;
            }
        }
        return true;
    }

    update(dt, roomObj) {
        if (this.aiState === 'dead') return;
        this.tickTimers(dt);
        this.remoteHop = null; // authority owns motion — never consume the pose mirror

        if (this.aiState === 'idle') { this.tryWake(roomObj); return; }
        this.burstCooldownTimer = Math.max(0, this.burstCooldownTimer - dt);
        this.wanderCooldownTimer = Math.max(0, this.wanderCooldownTimer - dt);
        this.advanceGlide(dt);

        const pc = this.findNearestPC(roomObj);
        if (!pc) {
            if (!this.glide && this.wanderCooldownTimer <= 0) {
                const wander = this.pickRandomOpenNeighbor(roomObj);
                if (wander) {
                    this.afterGlide = null;
                    this.wanderCooldownTimer = 1.5 + Math.random() * 2.0;
                    this.startGlide(wander.tx, wander.ty);
                }
            }
            return;
        }


        // No decisions mid-glide. The hit-stagger pause is served AFTER
        // landing, not consumed silently during the glide.
        if (this.glide) return;
        this.actionPauseTimer = Math.max(0, this.actionPauseTimer - dt);
        if (this.actionPauseTimer > 0) return;
        this.updateCombatCycle(dt, roomObj, pc);
    }


    tryWake(roomObj) {
        const players = this.getRoomPlayers(roomObj);
        if (players.length !== 1 || !this.areAdjacentRoomsEmpty(roomObj)) return;

        const lone = players[0];
        const spawnC = getTileCenterPx(this.spawnTx, this.spawnTy);
        if (getDistance(lone.x, lone.y, spawnC.x, spawnC.y) < DOPPELGANGER.WAKE_MIN_DIST_TILES * TILE_SIZE) {
            return;
        }

        this.targetUid = lone.uid || null;
        this.targetCharacter = lone.character || 'Bayul';
        
        this.combatPhase = 'burst';
        this.afterGlide = null;
        this.burstShotsRemaining = DOPPELGANGER.BURST_COUNT;
        this.burstCooldownTimer = 0;
        this.chargeWindupTimer = 0;
        this.actionPauseTimer = 0;
        this.glide = null;
        this.poolIdx = 0;
        
        this.transitionTo('awake');
        triggerAudioFx('booAppear', 0.5, this.roomId);
    }

    updateCombatCycle(dt, roomObj, pc) {
        if (this.combatPhase === 'burst') {
            if (this.burstShotsRemaining <= 0) {
                this.beginEvadeGlide(roomObj, pc, 'shield');   // BURST done → EVADE, one glide write
                return;
            }
            if (!this.hasClearShot(roomObj, pc)) {
                this.beginBurstGlide(roomObj, pc);             // reposition to the clearest pool tile
                return;
            }
            if (this.burstCooldownTimer > 0) return;           // planted; waiting for next shot slot
            this.fireShot(roomObj, pc, 'standard');            // ONE projectile spawn event per call
            this.burstShotsRemaining--;
            this.burstCooldownTimer = DOPPELGANGER.BURST_INTERVAL_SEC;
        }
        else if (this.combatPhase === 'evade') {
            // Stranded (every corridor was blocked): re-decide on a fixed cadence
            this.retryTimer -= dt;
            if (this.retryTimer <= 0) {
                this.retryTimer = DOPPELGANGER.EVADE_RETRY_SEC;
                this.beginEvadeGlide(roomObj, pc, this.afterGlide);
            }
        }
        else if (this.combatPhase === 'shield') {
            // PLANT + SHIELD: halted (settled write already published), deploy facing
            // the player, then flip to 'charged' — one cw phase write; guests hear the
            // cue via the existing 800ms freshness gate in applyPoseExtras.
            this.deployNpcShield(roomObj, pc);
            this.combatPhase = 'charged';
            this.chargeWindupTimer = DOPPELGANGER.CHARGED_WINDUP_SEC;
        }
        else if (this.combatPhase === 'charged') {
            this.chargeWindupTimer -= dt;                      // windup ticks host-side
            if (this.chargeWindupTimer <= 0) {
                // One charged projectile event — flies straight through its OWN shield
                // arc (engine.js checkProjVsShields skips shooterUid === ownerUid).
                this.fireShot(roomObj, pc, 'charged');
                this.beginEvadeGlide(roomObj, pc, 'burst');    // EVADE → back to BURST, looping
            }
        }
    }


    tileHasClearShot(roomObj, fromTx, fromTy, pc) {
        const fromC = getTileCenterPx(fromTx, fromTy);
        if (!hasTileLOS(roomObj, fromTx, fromTy, pxToTx(pc.x), pyToTy(pc.y), this, { ignoreFountains: true })) return false;
        const off = DOPPELGANGER.CLEAR_SHOT_OFFSET_PX
        const dx = pc.x - fromC.x, dy = pc.y - fromC.y;
        const len = Math.hypot(dx, dy) || 1;
        const ox = (-dy / len) * off;
        const oy = (dx / len) * off;
        return hasTileLOS(roomObj,
                   pxToTx(fromC.x + ox), pyToTy(fromC.y + oy),
                   pxToTx(pc.x + ox), pyToTy(pc.y + oy),
                   this, { ignoreFountains: true })
            && hasTileLOS(roomObj,
                   pxToTx(fromC.x - ox), pyToTy(fromC.y - oy),
                   pxToTx(pc.x - ox), pyToTy(pc.y - oy),
                   this, { ignoreFountains: true });
    }

    hasClearShot(roomObj, pc) {
        return this.tileHasClearShot(roomObj, this.tx, this.ty, pc);
    }


    deployNpcShield(roomObj, pc) {
        if (!roomObj) return;
        if (!roomObj.shields) roomObj.shields = [];
        const ownerUid = 'npc:' + this.uid;
        const dir = getNormalizedVector(this.x, this.y, pc.x, pc.y);
        const facingAngle = (dir.x === 0 && dir.y === 0) ? 0 : Math.atan2(dir.y, dir.x);
        const hadExisting = roomObj.shields.some(s => s.ownerUid === ownerUid);
        roomObj.shields = roomObj.shields.filter(s => s.ownerUid !== ownerUid);
        const shield = {
            ownerUid: ownerUid,
            cx: this.x,
            cy: this.y,
            facingAngle: facingAngle,
            innerR: SHIELD.INNER_RADIUS,
            outerR: SHIELD.OUTER_RADIUS,
            arcRadians: SHIELD.ARC_RADIANS,
            deployedAt: serverNow(),
            duration: SHIELD.DURATION_SECONDS,
            replacement: hadExisting,
            fxTimer: hadExisting ? SHIELD.REPLACEMENT_FLASH_SECONDS : 0
        };
        roomObj.shields.push(shield);
        if (typeof broadcastShieldDeploy === 'function') {
            broadcastShieldDeploy(shield, roomObj.roomId);
        }
        playShieldSound(roomObj.roomId);
    }

    fireShot(roomObj, pc, variantKey) {

        const variant = PROJECTILE_VARIANTS[variantKey] || PROJECTILE_VARIANTS.standard;

        const dir = getNormalizedVector(this.x, this.y, pc.x, pc.y);
        if (dir.x === 0 && dir.y === 0) dir.x = 1;

        const spawnOffset = 2;
        const originX = this.x + dir.x * (this.radius + spawnOffset);
        const originY = this.y + dir.y * (this.radius + spawnOffset);

        const v = Object.assign({}, variant);
        if (variantKey === 'charged') v.speed = 950;

        const proj = new Projectile(
            roomObj.index,
            originX,
            originY,
            dir.x * v.speed,
            dir.y * v.speed,
            'npc:' + this.uid,
            'NPC',
            v,
            variantKey
        );

        proj.state = 3;

        roomObj.projectiles.push(proj);

        if (typeof broadcastProjectileSpawn === 'function') {
            broadcastProjectileSpawn(proj, roomObj.roomId, roomObj.index);
        }
        playProjectileFireSound(variantKey, null, roomObj.roomId);
    }


    // 8-dir walkability with anti-corner-cutting, plus a border exemption so
    // the NPC can step OFF its doorway-threshold spawn tile (row/col 0 or 13),
    // which lies outside the 1..12 walkable grid that isNpcTileOpen enforces.
    isNeighborWalkable(roomObj, fromTx, fromTy, nx, ny) {
        if (!isNpcTileOpen(roomObj, nx, ny, this)) return false;
        const dx = nx - fromTx;
        const dy = ny - fromTy;
        if (dx !== 0 && dy !== 0) {
            const fromOnBorder = (fromTx < 1 || fromTy < 1 || fromTx > 12 || fromTy > 12);
            if (!fromOnBorder) {
                if (!isNpcTileOpen(roomObj, fromTx + dx, fromTy, this) ||
                    !isNpcTileOpen(roomObj, fromTx, fromTy + dy, this)) {
                    return false;
                }
            }
        }
        return true;
    }

    isAttackPhase() {
        return this.combatPhase === 'burst' ||
               this.combatPhase === 'shield' ||
               this.combatPhase === 'charged';
    }


    pickGreedyEvadeStep(roomObj, pc) {
        const DIRS8 = [
            { dx: 0, dy: -1 }, { dx: 1, dy: 0 }, { dx: 0, dy: 1 }, { dx: -1, dy: 0 },
            { dx: 1, dy: -1 }, { dx: 1, dy: 1 }, { dx: -1, dy: 1 }, { dx: -1, dy: -1 }
        ];

        let bestStep = null;
        let bestScore = -Infinity;

        for (let i = 0; i < DIRS8.length; i++) {
            const nx = this.tx + DIRS8[i].dx;
            const ny = this.ty + DIRS8[i].dy;
            if (!this.isNeighborWalkable(roomObj, this.tx, this.ty, nx, ny)) continue;
            if (nx === this.lastTx && ny === this.lastTy) continue;

            const nc = getTileCenterPx(nx, ny);
            const score = getSquaredDistance(nc.x, nc.y, pc.x, pc.y);
            if (score > bestScore) {
                bestScore = score;
                bestStep = { tx: nx, ty: ny };
            }
        }
        return bestStep;
    }

    // Corridor walkability check for multi-tile glides. Tests a swept CAPSULE,
    // not just the centerline: quarter-tile steps, and at each step the tiles
    // under the body's leading edges (offset perpendicular by the sprite
    // radius) must also be open. This catches both corner-clipped barrier
    // tiles the old point sampler skipped and body-overlap on tight diagonals.
    isGlidePathClear(roomObj, toTx, toTy) {
        const to = getTileCenterPx(toTx, toTy);
        const dx = to.x - this.x, dy = to.y - this.y;
        const dist = Math.hypot(dx, dy);
        if (dist < 1) return true;

        const ux = dx / dist, uy = dy / dist;   // unit travel vector
        const px = -uy,  py = ux;              // perpendicular to travel
        const r = Math.max(0, this.radius - 2); // body sweep margin

        const tileOpenAt = (x, y) =>
            isNpcTileOpen(roomObj, pxToTx(x), pyToTy(y), this, { ignoreFountains: true });

        const stepLen = TILE_SIZE * 0.25;      // quarter-tile resolution
        const steps = Math.max(1, Math.ceil(dist / stepLen));
        for (let i = 1; i <= steps; i++) {
            const t = Math.min(i * stepLen, dist);
            const cx = this.x + ux * t;
            const cy = this.y + uy * t;
            if (!tileOpenAt(cx, cy)) return false;
            if (r > 0) {
                if (!tileOpenAt(cx + px * r, cy + py * r)) return false;
                if (!tileOpenAt(cx - px * r, cy - py * r)) return false;
            }
        }
        return true;
    }

    startGlide(toTx, toTy) {
        const to = getTileCenterPx(toTx, toTy);
        const dist = getDistance(this.x, this.y, to.x, to.y) || TILE_SIZE;
        const baseSpeed = (typeof MOVEMENT !== 'undefined' && MOVEMENT.SPEED) ? MOVEMENT.SPEED : 512;
        const speed = baseSpeed * DOPPELGANGER.MOVE_SPEED_MULT;
        this.glide = {
            t: 0,
            startTs: serverNow(),
            duration: dist / speed,
            fromTx: this.tx, fromTy: this.ty,
            fromX: this.x, fromY: this.y,
            toX: to.x, toY: to.y,
            toTx: toTx, toTy: toTy
        };

    }

    advanceGlide(dt) {
        const g = this.glide;
        if (!g) return;
        g.t = Math.min(1, g.t + dt / g.duration);
        this.x = lerp(g.fromX, g.toX, g.t);
        this.y = lerp(g.fromY, g.toY, g.t);
        this.cx = this.x;
        this.cy = this.y;
        if (g.t >= 1) {
            this.lastTx = this.tx;
            this.lastTy = this.ty;
            this.tx = g.toTx;
            this.ty = g.toTy;
            this.glide = null;
            if (this.afterGlide) {
                this.combatPhase = this.afterGlide;
                this.afterGlide = null;
                if (this.combatPhase === 'burst') {
                    this.burstShotsRemaining = DOPPELGANGER.BURST_COUNT;
                    this.burstCooldownTimer = 0;
                }
            }
        }
    }

    // BURST repositioning: pick the EVADE_POOL tile with the clearest shot,
    // breaking ties by distance from the player. Falls back to greedy 8-dir.
    beginBurstGlide(roomObj, pc) {
        const pool = this.getEvadePool();
        let best = null, bestLevel = -1, bestDist = -Infinity;
        for (let i = 0; i < pool.length; i++) {
            const rc = flatToRC(pool[i], TILE_COUNT);
            if (rc.col === this.tx && rc.row === this.ty) continue;
            if (!isNpcTileOpen(roomObj, rc.col, rc.row, this, { ignoreFountains: true })) continue;
            if (!this.isGlidePathClear(roomObj, rc.col, rc.row)) continue;

            const level = this.tileHasClearShot(roomObj, rc.col, rc.row, pc) ? 2 :
                          hasTileLOS(roomObj, rc.col, rc.row, pxToTx(pc.x), pyToTy(pc.y), this, { ignoreFountains: true }) ? 1 : 0;
            const c = getTileCenterPx(rc.col, rc.row);
            const d = getDistance(c.x, c.y, pc.x, pc.y);
            if (level > bestLevel || (level === bestLevel && d > bestDist)) {
                bestLevel = level; bestDist = d;
                best = { idx: i, tx: rc.col, ty: rc.row };
            }
        }
        this.combatPhase = 'evade';
        this.afterGlide = 'burst';
        if (best) {
            this.poolIdx = best.idx;
            this.startGlide(best.tx, best.ty);
            return;
        }
        const step = this.pickGreedyEvadeStep(roomObj, pc);
        if (step) this.startGlide(step.tx, step.ty);
        else this.retryTimer = DOPPELGANGER.EVADE_RETRY_SEC;
    }

    // EVADE: advance counterclockwise around EVADE_POOL (single glide write);
    // fall back to a greedy 8-dir 1-tile glide if every pool corridor is blocked.
    beginEvadeGlide(roomObj, pc, nextPhase) {
        const pool = this.getEvadePool();
        this.combatPhase = 'evade';
        this.afterGlide = nextPhase;
        for (let step = 1; step <= pool.length; step++) {
            const idx = (this.poolIdx + step) % pool.length;
            const rc = flatToRC(pool[idx], TILE_COUNT);
            if (rc.col === this.tx && rc.row === this.ty) continue;
            if (!isNpcTileOpen(roomObj, rc.col, rc.row, this, { ignoreFountains: true })) continue;
            if (!this.isGlidePathClear(roomObj, rc.col, rc.row)) continue;
            this.poolIdx = idx;
            this.startGlide(rc.col, rc.row);
            return;
        }
        const fallback = this.pickGreedyEvadeStep(roomObj, pc);
        if (fallback) this.startGlide(fallback.tx, fallback.ty);
        else this.retryTimer = DOPPELGANGER.EVADE_RETRY_SEC;
    }

    describeMove() {
        const g = this.glide;
        if (!g) return null;                  // planted → one settled stop write
        return {
            fx: g.fromTx,
            fy: g.fromTy,
            toTx: g.toTx,
            toTy: g.toTy,
            startTs: g.startTs,
            durationMs: Math.round(g.duration * 1000),
            linear: true
        };
    }



    // Unlike Crimic/Grotesque (charged-only discipline): takes damage from
    // BOTH standard and charged shots, per spec (60 HP).
    onProjectileHit(proj, canDealDamage) {
        if (!this.isTargetable()) return { consumed: false };

        const dmg = (typeof proj.damage === 'number') ? proj.damage : 10;

        if (canDealDamage) {
            if (dmg > 0) {
                this.applyDamage(dmg);
                // Never interrupt or snap an in-flight glide — the settled
                // descriptor after landing is the truthful position for BOTH
                // host and guests. Just redirect the landing phase.
                this.burstShotsRemaining = DOPPELGANGER.BURST_COUNT;
                this.burstCooldownTimer = 0;
                if (this.glide) {
                    if (this.afterGlide === null) {
                        this.afterGlide = 'burst';   // finish the glide, then reset on landing
                    }
                } else {
                    this.combatPhase = 'burst';
                }
                this.actionPauseTimer = Math.max(this.actionPauseTimer, DOPPELGANGER.HIT_STAGGER_SEC);

            }

        } else {
            if (dmg > 0) this.flashTimer = this.hitFlashDuration;
            if (proj.ownerID === 'local' && typeof reportNpcHitToAuthority === 'function') {
                reportNpcHitToAuthority(this.roomId, this.uid, dmg);
            }
        }
        return { consumed: true };
    }


    getActiveRosterCharacters() {
        const activeChars = [];
        const addChar = (raw) => {
            if (!raw) return;
            const norm = normalizeDoppelgangerChar(raw);
            if (activeChars.indexOf(norm) === -1) activeChars.push(norm);
        };

        // 1. Live online roster
        if (typeof GAME_PLAYERS_LIST !== 'undefined' && GAME_PLAYERS_LIST) {
            for (const uid in GAME_PLAYERS_LIST) {
                const prof = GAME_PLAYERS_LIST[uid];
                if (prof && prof.active !== false && prof.character) {
                    addChar(prof.character);
                }
            }
        }

        // 2. Local / active player array
        if (Array.isArray(GameState.playerArr)) {
            for (let i = 0; i < GameState.playerArr.length; i++) {
                const p = GameState.playerArr[i];
                if (p && p.character) addChar(p.character);
            }
        }

        // 3. Fallback to lobby cached roster
        if (activeChars.length === 0 && typeof LobbyState !== 'undefined' && Array.isArray(LobbyState.cachedPlayerList)) {
            for (let i = 0; i < LobbyState.cachedPlayerList.length; i++) {
                const entry = LobbyState.cachedPlayerList[i];
                if (entry && entry.character) addChar(entry.character);
            }
        }

        return activeChars;
    }

    resolveDisguiseAtlasKey() {
        const mimicked = normalizeDoppelgangerChar(this.targetCharacter);
        const activeChars = this.getActiveRosterCharacters();

        // Single-player (or only 1 distinct character in session): wear the triggering player's sprite
        const isMultiplayer = (typeof getSessionPlayerCount === 'function' && getSessionPlayerCount() > 1) ||
                              (GameState.playerArr && GameState.playerArr.length > 1);
        if (!isMultiplayer || activeChars.length <= 1) {
            return mimicked;
        }

        // Multiplayer: to the triggering player, disguise as one of the OTHER active players in the session;
        // to everyone else, appear as the triggering player.
        const myUid = GameState.player ? GameState.player.uid : null;
        if (myUid && this.targetUid && myUid === this.targetUid) {
            const others = activeChars.filter(k => k !== mimicked);
            if (others.length > 0) {
                const idx = hashStringToSeed(this.uid) % others.length;
                return others[idx];
            }
        }

        return mimicked;
    }


    draw() {
        if (this.aiState === 'idle' || this.aiState === 'dead' || !this.active) return;

        const atlasKey = this.resolveDisguiseAtlasKey();
        const spriteInfo = GENERAL_SPRITE_ATLAS[atlasKey] || GENERAL_SPRITE_ATLAS["Bayul"];
        if (!spriteInfo) return;

        const scale = 2 * this.radius / TILE_SIZE;
        const renderW = spriteInfo.dw * scale * TILE_SIZE;
        const renderH = spriteInfo.dh * scale * TILE_SIZE;

        const flashing = npcHitFlashActive(this);
        if (flashing) {
            const neg = getNegativeSprite(atlasKey);
            if (neg) {
                drawSpriteCentered(neg, null, this.x, this.y, renderW, renderH);
                return;
            }
        }
        drawSpriteCentered(Assets.images.sprites, spriteInfo, this.x, this.y, renderW, renderH);
    }
}


// ==============================================================================
// BOOLLUSION SUBCLASS (Species #5) — Phase 2 Lock-Room Kiter
// ==============================================================================
class Boollusion extends Doppelganger {
    constructor(roomObj, flatTileIndex) {
        super(roomObj, flatTileIndex);
        this.npcType = 'boollusion';
        this.uid = makeItemUid(roomObj.index, 'boollusion', this.flatHexToken);
        this.fadeInTimer = BOOLLUSION.FADE_IN_SEC;
    }

    getEvadePool() {
        return BOOLLUSION.EVADE_POOL;
    }

    // Wake rule: only ONE player in the room required; adjacent rooms ignored
    areAdjacentRoomsEmpty(roomObj) {
        return true;
    }

    getAlpha() {
        if (this.aiState === 'idle' || this.aiState === 'dead') return 0;
        return clamp(this.fadeInTimer / BOOLLUSION.FADE_IN_SEC, 0, 1);
    }

    isTargetable() {
        return this.aiState !== 'idle' && this.aiState !== 'dead' && this.active && this.fadeInTimer >= BOOLLUSION.FADE_IN_SEC;
    }

    wake() {
        if (this.aiState !== 'idle') return;
        this.fadeInTimer = 0;
        super.wake();
    }

    tryWake(roomObj) {
        const prevState = this.aiState;
        super.tryWake(roomObj);
        if (prevState === 'idle' && this.aiState === 'awake') {
            this.fadeInTimer = 0;
        }
    }

    update(dt, roomObj) {
        if (this.aiState === 'dead') return;
        if (this.aiState !== 'idle' && this.fadeInTimer < BOOLLUSION.FADE_IN_SEC) {
            this.tickTimers(dt);
            this.remoteHop = null;
            this.fadeInTimer = Math.min(BOOLLUSION.FADE_IN_SEC, this.fadeInTimer + dt);
            return; // Stand still through the 1.0s fade-in before moving or firing
        }
        super.update(dt, roomObj);
    }

    applyNpcDescriptor(d, evalAt) {
        const wasIdle = (this.aiState === 'idle');
        super.applyNpcDescriptor(d, evalAt);
        if (wasIdle && this.aiState !== 'idle' && this.aiState !== 'dead') {
            this.fadeInTimer = 0;   // guest: start local fade when host's wake descriptor arrives
        }
    }

    updateRemoteVisuals(dt, roomObj) {
        super.updateRemoteVisuals(dt, roomObj);
        if (this.aiState !== 'idle' && this.aiState !== 'dead' && this.fadeInTimer < BOOLLUSION.FADE_IN_SEC) {
            this.fadeInTimer = Math.min(BOOLLUSION.FADE_IN_SEC, this.fadeInTimer + dt);
        }
    }

    draw() {
        if (this.aiState === 'idle' || this.aiState === 'dead' || !this.active) return;
        const alpha = this.getAlpha();
        if (alpha <= 0) return;

        const spriteInfo = GENERAL_SPRITE_ATLAS["Boollusion"];
        if (!spriteInfo) return;

        const scale = 2 * this.radius / TILE_SIZE;
        const renderW = spriteInfo.dw * scale * TILE_SIZE;
        const renderH = spriteInfo.dh * scale * TILE_SIZE;

        ctx.save();
        ctx.globalAlpha = alpha;

        if (npcHitFlashActive(this)) {
            const neg = getNegativeSprite("Boollusion");
            if (neg) {
                drawSpriteCentered(neg, null, this.x, this.y, renderW, renderH);
                ctx.restore();
                return;
            }
        }

        drawSpriteCentered(Assets.images.sprites, spriteInfo, this.x, this.y, renderW, renderH);
        ctx.restore();
    }
}


// ==============================================================================
// GENERALIZED TILE WALKABILITY CHECK (Rev 3.0 §5.5)
// ==============================================================================
function isNpcTileOpen(roomObj, tx, ty, self, options = {}) {
    if (tx < 1 || ty < 1 || tx > 12 || ty > 12) return false;

    const tileRect = createRect(txToPx(tx), tyToPx(ty), TILE_SIZE, TILE_SIZE);

    if (!options.ignoreBarriers && roomObj.barriers) {
        for (let i = 0; i < roomObj.barriers.length; i++) {
            if (rectRectOverlap(tileRect, roomObj.barriers[i])) return false;
        }
    }
    if (roomObj.crates) {
        for (let i = 0; i < roomObj.crates.length; i++) {
            const c = roomObj.crates[i];
            if (c && !c.isBroken && rectRectOverlap(tileRect, c.rect)) return false;
        }
    }
    if (roomObj.traps) {
        for (let i = 0; i < roomObj.traps.length; i++) {
            const t = roomObj.traps[i];
            if (t && !t.isSprung && rectRectOverlap(tileRect, t.rect)) return false;
        }
    }
    if (!options.ignoreFountains && roomObj.interactors) {
        for (let i = 0; i < roomObj.interactors.length; i++) {
            const it = roomObj.interactors[i];
            if (!it || it.type !== 'fountain') continue;
            const fc = createCircle(it.cx, it.cy, it.colliderRadius);
            if (circleRectOverlap(fc, tileRect)) return false;
        }
    }

    let blockedByNpc = false;
    eachLiveNpc(roomObj, function(n) {
        if (blockedByNpc || n === self) return;
        if (self && self.npcType === 'bbegMinion' && n.npcType === 'bbegMinion') return;
        const reserved = n.getReservedTile();
        if (reserved) {
            if (reserved.tx === tx && reserved.ty === ty) {
                blockedByNpc = true;
                return;
            }
        }
        if (n.tx === tx && n.ty === ty) {
            blockedByNpc = true;
        }
    });


    return !blockedByNpc;
}

// Back-compat alias until all callers migrate
function isCrimicTileOpen(roomObj, tx, ty, self) {
    return isNpcTileOpen(roomObj, tx, ty, self);
}
